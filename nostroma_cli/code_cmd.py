"""`nostroma code`: the pinned DeepSeek Harness, the app's coding agent, from the terminal.

The agent is already there: `apps/host/server/agent/harness-runtime.mjs` finds the component and starts it, and
`profile.mjs` writes the profile it runs with. This command is a wrapper around those two, not a second agent: it
takes a folder, the model serving now and the mode, asks the bridge (`code_bridge.mjs`) what it would do, and starts
it. Nothing is downloaded or installed, `--plan` starts nothing, and every other command keeps its path unchanged.

Exit codes: 2 for a folder or a model that is not there, 3 when the agent does not start, 5 when the component is
missing (the same sentence the app's `/api/agent/status` gives).
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

from nostroma_control.childenv import quiet_crash_env

#: The app's own words for a missing component (`apps/host/server/agent/agent-bridge.mjs`, `/api/agent/status`).
MISSING = "The coding assistant isn’t installed on this computer yet. Chat works without it."
MODES = ("manual", "plan", "bypass")
MODE_WORDS = {
    "manual": "asks before changing anything",
    "plan": "read only; nothing is changed",
    "bypass": "full access; nothing is asked",
}


def add_parser(subparsers) -> argparse.ArgumentParser:
    code = subparsers.add_parser(
        "code",
        help="start the coding agent (the DeepSeek Harness the app ships) in a folder",
        description="Start the pinned DeepSeek Harness in a folder, with the model serving now. --plan prints what "
                    "it would do and starts nothing.",
    )
    code.add_argument("folder", nargs="?", help="the folder to work in (default: this one)")
    code.add_argument("--plan", action="store_true", help="print what it would do and start nothing")
    code.add_argument("--model", metavar="MODEL", help="the model to use (default: the one serving now)")
    code.add_argument("--mode", choices=MODES, default="manual",
                      help="manual asks before changing anything (default); plan changes nothing; bypass asks nothing")
    code.add_argument("--output", choices=("human", "json"), default="human")
    code.add_argument("--json", action="store_true", help="alias for --output json")
    code.add_argument("--quiet", action="store_true", help="suppress human informational output")
    return code


def _machine(a: argparse.Namespace) -> bool:
    return getattr(a, "output", "human") == "json"


def _error(message: str, code: int, machine: bool, detail: str | None = None) -> int:
    if machine:
        body = {"schema_version": 1, "ok": False, "error": {"code": code, "message": message}}
        if detail:
            body["error"]["detail"] = detail
        print(json.dumps(body, ensure_ascii=False))
    else:
        print(f"nostroma: {message}", file=sys.stderr)
        if detail:
            print(f"  {detail}", file=sys.stderr)
    return code


def _runtime_dir() -> Path | None:
    """The folder that holds harness-runtime.mjs and profile.mjs: named, or the checkout this file lives in."""
    named = os.environ.get("NOSTROMA_CODE_RUNTIME")
    roots = [Path(named)] if named else []
    roots.append(Path(__file__).resolve().parents[1] / "apps" / "host" / "server" / "agent")
    for root in roots:
        if (root / "harness-runtime.mjs").is_file() and (root / "profile.mjs").is_file():
            return root
    return None


def _node() -> str | None:
    return shutil.which("node") or os.environ.get("NOSTROMA_NODE") or None


def _serving() -> dict | None:
    """The launch serving now, as `nostroma launch --status` knows it, or None. Imported here so the command costs
    nothing when it is not used."""
    try:
        from nostroma_cli.launch.cmd import launch_info
    except ImportError:
        return None
    try:
        return launch_info()
    except Exception:                     # noqa: BLE001 - a damaged launch record is the same as nothing serving
        return None


def _local_route(info: dict | None) -> list[dict]:
    if not info or not info.get("url"):
        return []
    url = str(info["url"]).rstrip("/")
    return [{
        "id": "launch",
        "baseUrl": url if url.endswith("/v1") else url + "/v1",
        "modelId": str(info.get("model") or "nostroma"),
        "key": info.get("key"),
        "context": int(info.get("context") or 32768),
    }]


def _config(a: argparse.Namespace, folder: Path, local: list[dict]) -> dict:
    return {
        "folder": str(folder),
        "mode": a.mode,
        "model": a.model,
        "local": local,
        "componentsDir": os.environ.get("NOSTROMA_COMPONENTS_DIR") or None,
        "devHarness": os.environ.get("NOSTROMA_CODE_DEV_HARNESS", "1").lower() not in ("0", "false", "off", "no"),
    }


def _bridge(node: str, runtime: Path, action: str, config: dict, **popen) -> subprocess.Popen:
    # The bridge is our program too: whatever it starts inherits this, like the entry point sets it.
    env = quiet_crash_env({**os.environ, "NOSTROMA_CODE_RUNTIME": str(runtime)})
    return subprocess.Popen(
        [node, str(Path(__file__).with_name("code_bridge.mjs")), action, json.dumps(config)],
        env=env, text=True, encoding="utf-8", errors="replace", **popen,
    )


def _answer(proc: subprocess.CompletedProcess) -> dict:
    for line in reversed((proc.stdout or "").strip().splitlines()):
        try:
            return json.loads(line)
        except ValueError:
            continue
    return {}


def _human_plan(plan: dict, folder: Path) -> str:
    version = plan.get("harness", {}).get("version") or "installed"
    model = plan.get("model") or "none"
    if plan.get("model"):
        model += f" (serving at {str(plan.get('serving') or '').removesuffix('/v1')})"
    else:
        model += " (nothing is serving; start one with nostroma launch)"
    lines = [
        f"nostroma code · {folder}",
        f"  agent   DeepSeek Harness {version} at {plan.get('harness', {}).get('dir')}",
        f"  model   {model}",
        f"  mode    {plan.get('mode')} — {MODE_WORDS.get(str(plan.get('mode')), '')}",
        f"  starts  {' '.join(str(part) for part in plan.get('command') or [])}",
        "Nothing is started by --plan.",
    ]
    return "\n".join(lines)


def run(a: argparse.Namespace) -> int:
    machine = _machine(a)
    folder = Path(a.folder or os.getcwd()).expanduser()
    try:
        folder = folder.resolve()
    except OSError:
        pass
    if not folder.exists():
        return _error("That folder doesn't exist.", 2, machine)
    if not folder.is_dir():
        return _error("That's a file, not a folder.", 2, machine)

    runtime = _runtime_dir()
    if runtime is None:
        return _error(MISSING, 5, machine,
                      "The Terminal cannot find the app's agent runtime (apps/host/server/agent).")
    node = _node()
    if node is None:
        return _error("Node 20 or newer is needed to run the coding agent.", 2, machine)

    local = _local_route(_serving())
    config = _config(a, folder, local)
    if a.model and local and local[0]["modelId"] != a.model:
        return _error(f"The server is serving {local[0]['modelId']}, not {a.model}.", 2, machine,
                      "Stop it and start the model you want, then run this again.")
    if not a.plan and not local:
        return _error("No model is serving on this computer. Start one with `nostroma launch`, then run this again.",
                      2, machine)

    try:
        proc = _bridge(node, runtime, "plan" if a.plan else "run", config,
                       stdout=subprocess.PIPE, stderr=subprocess.PIPE, stdin=None if a.plan else subprocess.PIPE)
    except OSError as error:
        return _error("The coding agent could not be started.", 3, machine, str(error))

    if a.plan:
        out, err = proc.communicate(timeout=180)
        answer = _answer(subprocess.CompletedProcess(proc.args, proc.returncode, out, err))
        if proc.returncode != 0 or not answer.get("ok"):
            return _error(str(answer.get("message") or MISSING), int(answer.get("code") or 5), machine,
                          answer.get("detail"))
        plan = answer["plan"]
        if machine:
            print(json.dumps({"schema_version": 1, "ok": True, "plan": plan}, ensure_ascii=False))
        else:
            print(_human_plan(plan, folder))
        return 0

    line = proc.stdout.readline()
    try:
        answer = json.loads(line) if line.strip() else {}
    except ValueError:
        answer = {}
    if not answer.get("ok"):
        detail = (proc.stderr.read() or "").strip().splitlines()
        proc.wait()
        return _error(str(answer.get("message") or "The coding agent could not be started."),
                      int(answer.get("code") or 3), machine,
                      answer.get("detail") or (detail[-1] if detail else None))

    if machine:
        print(json.dumps({"schema_version": 1, "ok": True, "agent": {
            "url": answer.get("url"), "token": answer.get("token"), "model": answer.get("model"),
            "mode": answer.get("mode"), "folder": answer.get("folder")}}, ensure_ascii=False), flush=True)
    else:
        print(f"nostroma code · {folder}")
        print(f"  agent   DeepSeek Harness {answer.get('harness', {}).get('version') or 'installed'}")
        print(f"  model   {answer.get('model')}")
        print(f"  mode    {answer.get('mode')} — {MODE_WORDS.get(str(answer.get('mode')), '')}")
        print(f"The agent is running: {answer.get('url')}/?token={answer.get('token')}")
        print("Press Ctrl+C to stop it.", flush=True)

    code = 0
    try:
        for more in proc.stdout:
            if more.lstrip().startswith("{"):       # the bridge's own last word (the agent exited): not for the reader
                continue
            sys.stdout.write(more)
        code = proc.wait()
    except KeyboardInterrupt:
        try:
            proc.stdin.write("stop\n")
            proc.stdin.flush()
        except (OSError, ValueError):
            pass
        try:
            proc.wait(timeout=15)
        except subprocess.TimeoutExpired:
            proc.kill()
        code = 0
    finally:
        if proc.poll() is None:
            proc.kill()
    return code
