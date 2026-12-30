"""Short-lived Python diagnostics worker for the Windows AppContainer sandbox.

Reads one JSON request from the file passed as argv[1] (or stdin): `{ files, servers, preload }`.
`files` are paths relative to the workspace (the process cwd). `servers` lists candidates such
as `{ kind: 'pylsp', command: 'python', args: ['-m', 'pylsp'] }`. For `pyright` it runs the CLI
with `--outputjson` and reads its JSON report; for `pylsp` it speaks the Language Server
Protocol over stdio (initialize, didOpen, publishDiagnostics). It writes one JSON answer on
stdout: `{ ok: true, server, version, diagnostics }` or `{ ok: false, error, noServer }`.

The outer AppContainer job kills this process and its children on timeout. Child processes are
spawned from Python with anonymous pipes, which AppContainer permits; Node children receive
NODE_OPTIONS with the file-stdio preload staged by the host so Node never creates the global
named pipes that AppContainer denies.
"""
import json
import os
import queue
import re
import subprocess
import sys
import threading
import time
from pathlib import Path
from urllib.parse import unquote, urlparse

MISSING_SERVER = re.compile(
    r"ENOENT|not found|No module named|Cannot find module|Modulenotfounderror|"
    r"cannot find the file|WinError 2|No such file or directory|not recognized",
    re.I,
)
CREATE_NO_WINDOW = 0x08000000 if os.name == "nt" else 0


def write_answer(value):
    data = json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    sys.stdout.buffer.write(data)
    sys.stdout.buffer.flush()


def clean_error(value):
    text = re.sub(r"\s+", " ", str(value or "")).strip()[:300]
    return text or "no answer"


def cap_text(current, chunk, limit):
    if len(current) >= limit:
        return current
    return current + chunk[: max(0, limit - len(current))]


def child_env(request):
    env = os.environ.copy()
    env["PYTHONDONTWRITEBYTECODE"] = "1"
    env["PYTHONNOUSERSITE"] = "1"
    env["PYTHONIOENCODING"] = "utf-8"
    env["PYTHONUTF8"] = "1"
    preload = request.get("preload")
    if isinstance(preload, str) and preload:
        path = preload if os.path.isabs(preload) else os.path.join(os.getcwd(), preload)
        if os.path.isfile(path):
            path = os.path.abspath(path).replace("\\", "/")
            existing = env.get("NODE_OPTIONS", "").strip()
            require = "--require " + json.dumps(path)
            env["NODE_OPTIONS"] = (existing + " " + require).strip()
    return env


def key_path(value):
    return os.path.normcase(os.path.abspath(value))


def path_to_uri(path):
    try:
        return Path(os.path.abspath(path)).as_uri()
    except ValueError:
        return "file:///" + os.path.abspath(path).replace("\\", "/")


def uri_to_path(uri):
    parsed = urlparse(uri)
    if parsed.scheme != "file":
        return uri
    path = unquote(parsed.path)
    if parsed.netloc:
        path = "//" + parsed.netloc + path
    if re.match(r"^/[A-Za-z]:", path):
        path = path[1:]
    return path


def sort_diagnostics(diagnostics):
    return sorted(diagnostics, key=lambda item: (item["file"], item["line"], item["column"]))


def parse_json_object(text):
    raw = str(text or "").lstrip("\ufeff").strip()
    if not raw:
        return None
    try:
        return json.loads(raw)
    except Exception:
        pass
    start = raw.find("{")
    end = raw.rfind("}")
    if start == -1 or end <= start:
        return None
    try:
        return json.loads(raw[start : end + 1])
    except Exception:
        return None


def decode(data):
    if isinstance(data, bytes):
        return data.decode("utf-8", errors="replace")
    return str(data or "")


def spawn_kwargs(env, workspace):
    return {
        "cwd": workspace,
        "env": env,
        "creationflags": CREATE_NO_WINDOW,
    }


def run_pyright(server, files, workspace, env):
    command = [str(server.get("command") or "")]
    command.extend(str(arg) for arg in (server.get("args") or []))
    command.extend(["--outputjson", *files])
    try:
        result = subprocess.run(
            command,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            **spawn_kwargs(env, workspace),
        )
    except FileNotFoundError as error:
        return {"ok": False, "error": clean_error(error)}
    except OSError as error:
        return {"ok": False, "error": clean_error(error)}
    stdout = decode(result.stdout)
    stderr = decode(result.stderr)
    parsed = parse_json_object(stdout)
    if not isinstance(parsed, dict):
        return {"ok": False, "error": clean_error(stderr or stdout)}
    expected = {key_path(os.path.join(workspace, file)): file for file in files}
    diagnostics = []
    seen = set()
    for item in parsed.get("generalDiagnostics") or []:
        if not isinstance(item, dict):
            continue
        raw_file = item.get("file")
        if not isinstance(raw_file, str) or not raw_file:
            continue
        absolute = raw_file if os.path.isabs(raw_file) else os.path.join(workspace, raw_file)
        matched = expected.get(key_path(absolute))
        if not matched:
            continue
        severity = "error" if item.get("severity") == "error" else "warning" if item.get("severity") == "warning" else None
        if not severity:
            continue
        start = (item.get("range") or {}).get("start") or {}
        try:
            line = max(0, int(start.get("line", 0))) + 1
        except (TypeError, ValueError):
            line = 1
        try:
            column = max(0, int(start.get("character", 0))) + 1
        except (TypeError, ValueError):
            column = 1
        rule = item.get("rule").strip() if isinstance(item.get("rule"), str) else ""
        message = re.sub(r"\s+", " ", str(item.get("message") or "")).strip()
        key = (matched, line, column, rule, message)
        if key in seen:
            continue
        seen.add(key)
        diagnostics.append(
            {
                "file": matched,
                "line": line,
                "column": column,
                "severity": severity,
                "code": 0,
                "rule": rule,
                "message": message,
            }
        )
    version = parsed.get("version")
    return {
        "ok": True,
        "server": "pyright",
        "version": version if isinstance(version, str) and version else None,
        "diagnostics": sort_diagnostics(diagnostics),
    }


def _stdout_reader(stream, messages):
    buffer = b""
    try:
        while True:
            chunk = os.read(stream.fileno(), 4096)
            if not chunk:
                break
            buffer += chunk
            while True:
                header_end = buffer.find(b"\r\n\r\n")
                separator = 4
                if header_end == -1:
                    header_end = buffer.find(b"\n\n")
                    separator = 2
                if header_end == -1:
                    break
                header = buffer[:header_end].decode("utf-8", errors="replace")
                match = re.search(r"content-length\s*:\s*(\d+)", header, re.I)
                if not match:
                    buffer = buffer[header_end + separator :]
                    continue
                try:
                    length = int(match.group(1))
                except ValueError:
                    buffer = buffer[header_end + separator :]
                    continue
                if length <= 0:
                    buffer = buffer[header_end + separator :]
                    continue
                start = header_end + separator
                if len(buffer) < start + length:
                    break
                body = buffer[start : start + length].decode("utf-8", errors="replace")
                buffer = buffer[start + length :]
                try:
                    messages.put(json.loads(body))
                except Exception:
                    continue
    finally:
        messages.put(None)


def _stderr_reader(stream, holder):
    try:
        while True:
            chunk = os.read(stream.fileno(), 4096)
            if not chunk:
                break
            holder["text"] = cap_text(holder["text"], decode(chunk), 20_000)
    except OSError:
        pass


def run_pylsp(server, files, workspace, env):
    command = [str(server.get("command") or "")]
    command.extend(str(arg) for arg in (server.get("args") or []))
    try:
        proc = subprocess.Popen(
            command,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            **spawn_kwargs(env, workspace),
        )
    except FileNotFoundError as error:
        return {"ok": False, "error": clean_error(error)}
    except OSError as error:
        return {"ok": False, "error": clean_error(error)}
    messages = queue.Queue()
    stderr = {"text": ""}
    threads = [
        threading.Thread(target=_stdout_reader, args=(proc.stdout, messages), daemon=True),
        threading.Thread(target=_stderr_reader, args=(proc.stderr, stderr), daemon=True),
    ]
    for thread in threads:
        thread.start()

    expected = {key_path(os.path.join(workspace, file)): file for file in files}
    reports = {}
    opened = False
    idle_deadline = None
    settled = False

    def send(message):
        if settled or proc.stdin is None:
            return
        body = json.dumps({"jsonrpc": "2.0", **message}, ensure_ascii=False).encode("utf-8")
        try:
            proc.stdin.write(
                ("Content-Length: %d\r\n\r\n" % len(body)).encode("ascii") + body
            )
            proc.stdin.flush()
        except (OSError, ValueError):
            pass

    def finish(payload):
        nonlocal settled
        if settled:
            return payload
        settled = True
        try:
            if proc.stdin:
                proc.stdin.close()
        except OSError:
            pass
        try:
            proc.kill()
        except OSError:
            pass
        try:
            proc.wait(timeout=2)
        except Exception:
            pass
        return payload

    def result_payload():
        diagnostics = []
        for file in files:
            diagnostics.extend(reports.get(file) or [])
        return {
            "ok": True,
            "server": "pylsp",
            "version": None,
            "diagnostics": sort_diagnostics(diagnostics),
        }

    def fail(message):
        return finish({"ok": False, "error": clean_error(message)})

    def handle_server_request(message):
        method = message.get("method")
        if method == "workspace/configuration":
            items = (message.get("params") or {}).get("items") or []
            send({"id": message.get("id"), "result": [None] * len(items)})
        elif method == "workspace/workspaceFolders":
            send(
                {
                    "id": message.get("id"),
                    "result": [
                        {
                            "uri": path_to_uri(workspace),
                            "name": os.path.basename(workspace.rstrip("\\/")) or "workspace",
                        }
                    ],
                }
            )
        else:
            send({"id": message.get("id"), "result": None})

    try:
        send(
            {
                "id": 1,
                "method": "initialize",
                "params": {
                    "processId": os.getpid(),
                    "clientInfo": {"name": "nostroma-lsp"},
                    "rootUri": path_to_uri(workspace),
                    "rootPath": workspace,
                    "workspaceFolders": [
                        {
                            "uri": path_to_uri(workspace),
                            "name": os.path.basename(workspace.rstrip("\\/")) or "workspace",
                        }
                    ],
                    "capabilities": {
                        "textDocument": {
                            "synchronization": {
                                "dynamicRegistration": False,
                                "willSave": False,
                                "willSaveWaitUntil": False,
                                "didSave": False,
                            },
                            "publishDiagnostics": {
                                "relatedInformation": False,
                                "versionSupport": False,
                            },
                        },
                        "workspace": {
                            "configuration": False,
                            "workspaceFolders": False,
                        },
                    },
                },
            }
        )
        while True:
            timeout = None
            if idle_deadline is not None:
                timeout = max(0.0, idle_deadline - time.monotonic())
            try:
                if timeout is None:
                    message = messages.get()
                else:
                    message = messages.get(timeout=timeout)
            except queue.Empty:
                return finish(result_payload())
            if message is None:
                if settled:
                    break
                return fail(
                    "pylsp stopped before diagnostics: "
                    + (stderr["text"].strip()[:300] or "no answer")
                )
            if not isinstance(message, dict):
                continue
            if message.get("id") is not None and isinstance(message.get("method"), str):
                handle_server_request(message)
                continue
            if message.get("id") is not None and message.get("method") is None:
                if message.get("error"):
                    return fail(
                        "pylsp error: "
                        + str((message.get("error") or {}).get("message") or "request failed")
                    )
                if message.get("id") == 1:
                    send({"method": "initialized", "params": {}})
                    for file in files:
                        try:
                            text = Path(os.path.join(workspace, file)).read_text(encoding="utf-8")
                        except OSError:
                            continue
                        absolute = os.path.abspath(os.path.join(workspace, file))
                        send(
                            {
                                "method": "textDocument/didOpen",
                                "params": {
                                    "textDocument": {
                                        "uri": path_to_uri(absolute),
                                        "languageId": "python",
                                        "version": 1,
                                        "text": text,
                                    }
                                },
                            }
                        )
                    opened = True
                    if all(file in reports for file in expected.values()):
                        return finish(result_payload())
                    if reports:
                        idle_deadline = time.monotonic() + 1.5
                continue
            if message.get("method") != "textDocument/publishDiagnostics":
                continue
            params = message.get("params") or {}
            uri = params.get("uri") if isinstance(params.get("uri"), str) else ""
            absolute = uri_to_path(uri) if uri else ""
            if not absolute:
                continue
            file = expected.get(key_path(absolute))
            if not file:
                continue
            items = []
            for item in params.get("diagnostics") or []:
                if not isinstance(item, dict):
                    continue
                severity = "error" if item.get("severity") == 1 else "warning" if item.get("severity") == 2 else None
                if not severity:
                    continue
                start = (item.get("range") or {}).get("start") or {}
                try:
                    line = max(0, int(start.get("line", 0))) + 1
                except (TypeError, ValueError):
                    line = 1
                try:
                    column = max(0, int(start.get("character", 0))) + 1
                except (TypeError, ValueError):
                    column = 1
                raw_code = item.get("code")
                numeric = 0
                rule = ""
                try:
                    if raw_code is not None and raw_code != "":
                        numeric = int(float(raw_code))
                        if not float(raw_code).is_integer():
                            numeric = 0
                except (TypeError, ValueError):
                    numeric = 0
                if not numeric and isinstance(raw_code, str) and raw_code.strip():
                    rule = raw_code.strip()
                message_text = re.sub(r"\s+", " ", str(item.get("message") or "")).strip()
                items.append(
                    {
                        "file": file,
                        "line": line,
                        "column": column,
                        "severity": severity,
                        "code": numeric,
                        "rule": rule,
                        "message": message_text,
                    }
                )
            reports[file] = items
            if opened and all(name in reports for name in expected.values()):
                return finish(result_payload())
            if opened:
                idle_deadline = time.monotonic() + 1.5
    finally:
        finish({"ok": False, "error": "pylsp ended without an answer"})


def discover_servers(workspace):
    servers = [
        {"kind": "pylsp", "command": sys.executable, "args": ["-m", "pylsp"]},
        {"kind": "pyright", "command": sys.executable, "args": ["-m", "pyright"]},
    ]
    for rel in (
        os.path.join("node_modules", "pyright", "bin", "pyright"),
        os.path.join("node_modules", "pyright", "index.js"),
    ):
        if os.path.isfile(os.path.join(workspace, rel)):
            servers.append({"kind": "pyright", "command": "node", "args": [rel.replace("\\", "/")]})
            break
    return servers


def main():
    if len(sys.argv) > 1:
        with open(sys.argv[1], "r", encoding="utf-8") as handle:
            request = json.load(handle)
    else:
        request = json.loads(sys.stdin.read() or "{}")
    workspace = os.path.abspath(os.getcwd())
    files = []
    for item in request.get("files") if isinstance(request.get("files"), list) else []:
        text = str(item or "").strip()
        if text:
            files.append(text)
    raw_servers = request.get("servers")
    servers = raw_servers if isinstance(raw_servers, list) else discover_servers(workspace)
    if not servers:
        write_answer({"ok": False, "noServer": True, "error": "no Python language server was found in the sandbox"})
        return
    env = child_env(request)
    answer = None
    missing = 0
    tried = 0
    seen = set()
    for server in servers:
        if not isinstance(server, dict):
            continue
        kind = server.get("kind")
        command = server.get("command")
        args = server.get("args") if isinstance(server.get("args"), list) else []
        if not isinstance(command, str) or not command:
            continue
        key = (kind, command, tuple(str(arg) for arg in args))
        if key in seen:
            continue
        seen.add(key)
        tried += 1
        if kind == "pyright":
            answer = run_pyright(server, files, workspace, env)
        elif kind == "pylsp":
            answer = run_pylsp(server, files, workspace, env)
        else:
            answer = {"ok": False, "error": "unsupported Python language server: " + str(kind)}
        if answer.get("ok") is True:
            break
        if MISSING_SERVER.search(str(answer.get("error") or "")):
            missing += 1
    if answer and answer.get("ok") is not True and tried > 0 and missing == tried:
        answer = {"ok": False, "noServer": True, "error": answer.get("error")}
    write_answer(
        answer
        or {"ok": False, "noServer": True, "error": "no Python language server was found in the sandbox"}
    )


if __name__ == "__main__":
    try:
        main()
    except Exception as error:  # keep the one-line JSON contract on any worker failure
        write_answer({"ok": False, "error": clean_error(error)})
