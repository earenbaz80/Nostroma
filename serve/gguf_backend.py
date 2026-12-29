"""Supervises the signed llama-server child for Other GGUF models.

The child is started only from the already resolved, signature-verified
`nostroma-gguf` executable on loopback, with an ephemeral internal API key.
It never runs a bare binary name, never takes a path from PATH or
NOSTROMA_LLAMA_SERVER, and never downloads anything.
"""
from __future__ import annotations

import contextlib
import http.client
import json
import os
import re
import secrets
import socket
import subprocess
import time
from pathlib import Path

from nostroma_control import childenv, engine_component as ec
from serve import gguf_kind

DEFAULT_START_TIMEOUT_S = 900.0
HEALTH_POLL_S = 0.25


class GgufBackendError(RuntimeError):
    """llama-server could not start, answer or finish a request."""


class LlamaServer:
    """One llama-server child process on 127.0.0.1 with its own port and key."""

    def __init__(self, cfg: dict, exe: str | Path, *, log_path: str | os.PathLike | None = None,
                 start_timeout: float | None = None):
        self.cfg = dict(cfg)
        self.exe = Path(exe)
        self.api_key = secrets.token_urlsafe(32)
        self.port = self._free_port()
        self.log_path = str(log_path) if log_path else None
        self.start_timeout = DEFAULT_START_TIMEOUT_S if start_timeout is None else float(start_timeout)
        self.proc: subprocess.Popen | None = None
        self._log_fh = None
        self.args: list[str] = []
        self.started_at: float | None = None

    @staticmethod
    def _free_port() -> int:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
            probe.bind(("127.0.0.1", 0))
            return int(probe.getsockname()[1])

    def _env(self) -> dict:
        env = childenv.quiet_crash_env(dict(os.environ))
        env["NOSTROMA_NO_ACQUIRE"] = "1"
        var = "PATH" if os.name == "nt" else "LD_LIBRARY_PATH"
        dirs = [str(d) for d in ec.package_lib_dirs(self.exe.parent) if Path(d).is_dir()]
        if dirs:
            env[var] = os.pathsep.join(dirs + ([env[var]] if env.get(var) else []))
        return env

    def _log_tail(self, limit: int = 1200) -> str:
        if not self.log_path:
            return ""
        try:
            data = Path(self.log_path).read_bytes()
        except OSError:
            return ""
        text = data[-limit:].decode("utf-8", "replace").strip()
        return " | ".join(line.strip() for line in text.splitlines()[-3:] if line.strip())

    def start(self) -> None:
        if self.alive():
            return
        self.args = gguf_kind.build_args(self.cfg, str(self.exe), port=self.port, api_key=self.api_key)
        if self.log_path:
            Path(self.log_path).parent.mkdir(parents=True, exist_ok=True)
            self._log_fh = open(self.log_path, "a", encoding="utf-8", errors="replace")
        creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0) if os.name == "nt" else 0
        try:
            self.proc = subprocess.Popen(
                self.args, cwd=str(self.exe.parent), env=self._env(),
                stdin=subprocess.DEVNULL, stdout=self._log_fh or None, stderr=subprocess.STDOUT,
                creationflags=creationflags, close_fds=True,
            )
        except OSError as exc:
            self.close_log()
            raise GgufBackendError(f"the Other GGUF engine could not be started: {exc}") from None
        self.started_at = time.time()
        deadline = time.monotonic() + max(0.1, self.start_timeout)
        while time.monotonic() < deadline:
            if self.proc.poll() is not None:
                tail = self._log_tail()
                self.proc = None
                self.close_log()
                raise GgufBackendError("the Other GGUF engine stopped before it was ready"
                                       + (f": {tail}" if tail else ""))
            if self.health():
                return
            time.sleep(HEALTH_POLL_S)
        self.stop()
        raise GgufBackendError("the Other GGUF engine did not become ready in time")

    def close_log(self) -> None:
        try:
            if self._log_fh is not None:
                self._log_fh.close()
        except OSError:
            pass
        self._log_fh = None

    def alive(self) -> bool:
        return self.proc is not None and self.proc.poll() is None

    def health(self) -> bool:
        if not self.alive():
            return False
        try:
            code, _body = self.request("GET", "/health", timeout=2.0)
            return code == 200
        except (OSError, http.client.HTTPException, GgufBackendError):
            return False

    def _connection(self, timeout: float) -> http.client.HTTPConnection:
        return http.client.HTTPConnection("127.0.0.1", self.port, timeout=max(0.1, timeout))

    def _headers(self) -> dict:
        return {"Authorization": "Bearer " + self.api_key, "Accept": "application/json"}

    def request(self, method: str, path: str, *, payload: dict | None = None,
                timeout: float = 120.0) -> tuple[int, dict | bytes]:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8") if payload is not None else None
        headers = self._headers()
        if body is not None:
            headers["Content-Type"] = "application/json"
        conn = self._connection(timeout)
        try:
            conn.request(method, path, body=body, headers=headers)
            response = conn.getresponse()
            raw = response.read()
            ctype = response.getheader("Content-Type") or ""
            if "json" in ctype or raw.startswith((b"{", b"[")):
                try:
                    return response.status, json.loads(raw.decode("utf-8"))
                except (UnicodeError, ValueError):
                    pass
            return response.status, raw
        except (OSError, http.client.HTTPException) as exc:
            raise GgufBackendError(f"the Other GGUF engine did not answer: {exc}") from None
        finally:
            conn.close()

    @contextlib.contextmanager
    def stream(self, path: str, payload: dict, *, timeout: float = 3600.0):
        """Yield (status, content_type, response) for a streaming child request; the connection closes on exit."""
        conn = self._connection(timeout)
        try:
            body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            headers = self._headers()
            headers["Content-Type"] = "application/json"
            headers["Accept"] = "text/event-stream"
            conn.request("POST", path, body=body, headers=headers)
            response = conn.getresponse()
            yield response.status, response.getheader("Content-Type") or "", response
        except (OSError, http.client.HTTPException) as exc:
            raise GgufBackendError(f"the Other GGUF engine did not answer: {exc}") from None
        finally:
            conn.close()

    def prometheus_text(self, timeout: float = 2.0) -> str:
        code, body = self.request("GET", "/metrics", timeout=timeout)
        if code != 200:
            raise GgufBackendError(f"llama-server /metrics answered HTTP {code}")
        if isinstance(body, bytes):
            return body.decode("utf-8", "replace")
        return json.dumps(body)

    def stop(self) -> None:
        proc = self.proc
        self.proc = None
        if proc is not None and proc.poll() is None:
            try:
                proc.terminate()
            except OSError:
                pass
            try:
                proc.wait(timeout=8)
            except subprocess.TimeoutExpired:
                try:
                    proc.kill()
                except OSError:
                    pass
                try:
                    proc.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    pass
        self.close_log()


_PROM_LINE = re.compile(r"^([a-zA-Z_:][a-zA-Z0-9_:]*)(?:\{[^}]*\})?\s+(\S+)\s*$")


def parse_prometheus(text: str) -> dict:
    """Parse llama-server's Prometheus text into {name: float}. Missing or invalid values are left out."""
    found: dict[str, float] = {}
    for raw in str(text or "").splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        match = _PROM_LINE.match(line)
        if not match:
            continue
        try:
            value = float(match.group(2))
        except ValueError:
            continue
        if value != value or value in (float("inf"), float("-inf")):
            continue
        found[match.group(1)] = value
    return found


def prometheus_view(parsed: dict) -> dict:
    """Map llama-server's metric names to the real figures the generic adapter reports."""
    def first(*names):
        for name in names:
            if name in parsed:
                return parsed[name]
        return None
    return {
        "predicted_tokens": first("llamacpp:tokens_predicted_total", "llamacpp:tokens_predicted"),
        "predicted_seconds": first("llamacpp:tokens_predicted_seconds_total"),
        "predicted_tok_s": first("llamacpp:predicted_tokens_seconds"),
        "prompt_tokens": first("llamacpp:prompt_tokens_total", "llamacpp:tokens_evaluated_total"),
        "prompt_seconds": first("llamacpp:prompt_seconds_total", "llamacpp:tokens_evaluated_seconds_total"),
        "prompt_tok_s": first("llamacpp:prompt_tokens_seconds"),
        "processing": first("llamacpp:requests_processing"),
        "deferred": first("llamacpp:requests_deferred"),
    }
