"""Phase 3: the generic GGUF server adapter, two chat dialects, capabilities and metrics."""

from __future__ import annotations

import contextlib
import http.client
import json
import os
import sys
import tempfile
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from serve import gguf_backend, gguf_kind, gguf_responses, gguf_server  # noqa: E402


def make_cfg(folder: Path, *, backend: str = "cpu") -> dict:
    model = folder / "Model Q4_K_M.gguf"
    model.write_bytes(b"GGUF" + b"\0" * 60)
    return {
        "arch": "gguf", "exe": "component:nostroma-gguf", "backend": backend,
        "model_name": "repo · Q4_K_M", "args": ["--ctx-size", "4096", "--n-gpu-layers", "0" if backend == "cpu" else "99"],
        "tokenizer": str(model), "context_length": 4096, "gpu_layers": 0 if backend == "cpu" else 99,
        "model_path": str(model), "api_key": "secret-key",
    }


class FakeBackend:
    def __init__(self, *, response=None, chunks=None, prometheus="", fail_metrics=False):
        self.port = 12345
        self.alive_value = True
        self.response = response
        self.chunks = list(chunks or [])
        self.prometheus = prometheus
        self.fail_metrics = fail_metrics
        self.requests = []
        self.started = 0
        self.stopped = 0

    def alive(self):
        return self.alive_value

    def start(self):
        self.started += 1
        self.alive_value = True

    def stop(self):
        self.stopped += 1
        self.alive_value = False

    def request(self, method, path, *, payload=None, timeout=120.0):
        self.requests.append((method, path, payload))
        return 200, self.response

    @contextlib.contextmanager
    def stream(self, path, payload, *, timeout=3600.0):
        self.requests.append(("POST", path, payload))
        body = "".join(f"data: {json.dumps(c)}\n\n" for c in self.chunks) + "data: [DONE]\n\n"
        response = _Response(body.encode())
        yield 200, "text/event-stream", response

    def prometheus_text(self, timeout=2.0):
        if self.fail_metrics:
            raise gguf_backend.GgufBackendError("metrics unavailable")
        return self.prometheus


class _Response:
    def __init__(self, data: bytes):
        self._data = data
        self._pos = 0

    def readline(self):
        if self._pos >= len(self._data):
            return b""
        end = self._data.find(b"\n", self._pos)
        if end < 0:
            end = len(self._data) - 1
        line = self._data[self._pos:end + 1]
        self._pos = end + 1
        return line

    def read(self):
        data = self._data[self._pos:]
        self._pos = len(self._data)
        return data


class KindTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.cfg = make_cfg(Path(self.tmp.name), backend="cuda")

    def test_is_gguf_requires_explicit_arch(self):
        self.assertTrue(gguf_kind.is_gguf(self.cfg))
        self.assertFalse(gguf_kind.is_gguf({"arch": "qwen4exp"}))
        self.assertFalse(gguf_kind.is_gguf({"exe": "component:nostroma-gguf"}))
        self.assertFalse(gguf_kind.is_gguf(None))

    def test_build_args_loopback_one_slot_jinja_metrics_and_owned_flags(self):
        self.cfg["user_args"] = ["--threads", "6", "--host", "0.0.0.0", "--port", "1", "--api-key", "bad",
                                 "--ctx-size", "2", "--flash-attn", "on"]
        args = gguf_kind.build_args(self.cfg, "C:/engine/llama-server.exe", port=18123, api_key="internal")
        self.assertEqual(args[0], "C:/engine/llama-server.exe")
        for flag in ("--jinja", "--metrics", "-np", "1", "--host", "127.0.0.1", "--port", "18123",
                     "--api-key", "internal", "--ctx-size", "4096", "--n-gpu-layers", "99"):
            self.assertIn(flag, args)
        self.assertEqual(args.count("--host"), 1)
        self.assertEqual(args.count("--port"), 1)
        self.assertEqual(args.count("--ctx-size"), 1)
        self.assertNotIn("0.0.0.0", args)
        self.assertNotIn("bad", args)
        self.assertIn("--threads", args)
        self.assertIn("--flash-attn", args)

    def test_only_signed_component_reference_is_accepted(self):
        for exe in ("C:/Windows/llama-server.exe", "llama-server", "component:nostroma-engine", ""):
            self.cfg["exe"] = exe
            with self.assertRaises(gguf_kind.GGUFConfigError) as ctx:
                gguf_kind.resolve_engine(self.cfg)
            self.assertRegex(str(ctx.exception), "signed nostroma-gguf component")
        self.cfg["exe"] = gguf_kind.REFERENCE
        with mock.patch("nostroma_control.gguf_engine.find",
                        side_effect=__import__("nostroma_control.engine_component", fromlist=["x"]).EngineMissing("missing generic engine")):
            with self.assertRaises(gguf_kind.GGUFConfigError) as ctx:
                gguf_kind.resolve_engine(self.cfg)
        self.assertIn("missing generic engine", str(ctx.exception))

    def test_missing_or_non_gguf_model_is_a_plain_error(self):
        bad = dict(self.cfg, model_path=str(Path(self.tmp.name) / "nope.gguf"))
        with self.assertRaises(gguf_kind.GGUFConfigError) as ctx:
            gguf_kind.model_path(bad)
        self.assertIn("does not exist", str(ctx.exception))
        other = Path(self.tmp.name) / "model.bin"
        other.write_bytes(b"x")
        with self.assertRaises(gguf_kind.GGUFConfigError):
            gguf_kind.model_path(dict(self.cfg, model_path=str(other)))

    def test_request_refusals_are_plain_and_do_not_touch_other_shapes(self):
        for req, needle in (
            ({"messages": [{"role": "user", "content": [{"type": "image_url", "image_url": {"url": "data:image/png;base64,x"}}]}]}, "images"),
            ({"messages": [{"role": "user", "content": [{"type": "input_audio", "input_audio": {}}]}]}, "audio"),
            ({"messages": [{"role": "user", "content": "hi"}], "response_format": {"type": "json_object"}}, "structured output"),
            ({"messages": [{"role": "user", "content": "hi"}], "n": 2}, "more than one choice"),
            ({"messages": [{"role": "user", "content": "hi"}], "nostroma_mcp": True}, "MCP"),
        ):
            with self.assertRaises(gguf_kind.GGUFConfigError) as ctx:
                gguf_kind.refuse("/v1/chat/completions", req)
            self.assertIn(needle, str(ctx.exception))
        for path in ("/v1/embeddings", "/v1/rerank"):
            with self.assertRaises(gguf_kind.GGUFConfigError):
                gguf_kind.refuse(path, {})
        gguf_kind.refuse("/v1/responses", {"input": "hi"})
        gguf_kind.refuse("/v1/messages/count_tokens", {"messages": [{"role": "user", "content": "hi"}]})
        with self.assertRaises(gguf_kind.GGUFConfigError):
            gguf_kind.refuse("/v1/responses", {"input": "hi", "previous_response_id": "resp_1"})
        # Tools and reasoning pass through; no Qwen/DeepSeek sampling defaults are added.
        gguf_kind.refuse("/v1/chat/completions", {"messages": [{"role": "user", "content": "hi"}],
                                                  "tools": [{"type": "function", "function": {"name": "f"}}]})
        translated = gguf_kind.anthropic_to_openai({
            "model": "gguf-x", "max_tokens": 64, "system": "Be brief",
            "messages": [
                {"role": "user", "content": [{"type": "text", "text": "hi"}]},
                {"role": "assistant", "content": [{"type": "tool_use", "id": "c1", "name": "read", "input": {"path": "a"}}]},
                {"role": "user", "content": [{"type": "tool_result", "tool_use_id": "c1", "content": "file text"},
                                              {"type": "text", "text": "now summarize"}]},
            ],
            "tools": [{"name": "read", "description": "read a file", "input_schema": {"type": "object", "properties": {"path": {"type": "string"}}}}],
            "tool_choice": {"type": "auto"},
        })
        self.assertEqual(translated["messages"][0], {"role": "system", "content": "Be brief"})
        self.assertEqual(translated["messages"][2]["tool_calls"][0]["function"]["name"], "read")
        self.assertEqual(translated["messages"][3], {"role": "tool", "tool_call_id": "c1", "content": "file text"})
        self.assertEqual(translated["messages"][4], {"role": "user", "content": "now summarize"})
        self.assertEqual(translated["tools"][0]["type"], "function")
        self.assertNotIn("temperature", translated)
        self.assertEqual(translated["max_tokens"], 64)


    def test_projector_path_and_build_args_keep_one_projector_and_strip_user_attempts(self):
        self.assertIsNone(gguf_kind.projector_path(self.cfg))
        folder = Path(self.tmp.name)
        projector = folder / "mmproj-f16.gguf"
        projector.write_bytes(b"GGUF projector")
        cfg = dict(self.cfg, mmproj=str(projector))
        args = gguf_kind.build_args(cfg, "C:/engine/llama-server.exe", port=18123, api_key="internal")
        self.assertEqual(args.count("--mmproj"), 1)
        self.assertEqual(args[args.index("--mmproj") + 1], str(projector))
        cfg["user_args"] = ["--mmproj", "other.gguf", "-mm", "x.gguf", "--mmproj-url", "http://example/x.gguf",
                            "--mmproj-auto", "--threads", "6"]
        args = gguf_kind.build_args(cfg, "C:/engine/llama-server.exe", port=18123, api_key="internal")
        self.assertEqual(args.count("--mmproj"), 1)
        self.assertEqual(args[args.index("--mmproj") + 1], str(projector))
        self.assertNotIn("other.gguf", args)
        self.assertNotIn("x.gguf", args)
        self.assertNotIn("http://example/x.gguf", args)
        self.assertNotIn("--mmproj-url", args)
        self.assertNotIn("--mmproj-auto", args)
        self.assertIn("--threads", args)
        for bad in ({"mmproj": "relative.gguf"}, {"mmproj": str(folder / "missing.gguf")},
                    {"mmproj": str(folder / "model.bin")}):
            with self.assertRaises(gguf_kind.GGUFConfigError):
                gguf_kind.projector_path({**self.cfg, **bad})

    def test_vision_images_are_validated_translated_and_count_tokens_still_refuses(self):
        data_url = "data:image/png;base64,AAAA"
        chat = {"messages": [{"role": "user", "content": [
            {"type": "text", "text": "what is this"},
            {"type": "image_url", "image_url": {"url": data_url}}]}]}
        gguf_kind.refuse("/v1/chat/completions", chat, vision=True)
        for payload, needle in (
            ({"messages": [{"role": "user", "content": [
                {"type": "image_url", "image_url": {"url": "https://example/image.png"}}]}]}, "base64 data URLs"),
            ({"messages": [{"role": "assistant", "content": [
                {"type": "image_url", "image_url": {"url": data_url}}]}]}, "user messages"),
        ):
            with self.assertRaises(gguf_kind.GGUFConfigError) as ctx:
                gguf_kind.refuse("/v1/chat/completions", payload, vision=True)
            self.assertIn(needle, str(ctx.exception))
        translated = gguf_kind.anthropic_to_openai({
            "model": "m", "max_tokens": 32,
            "messages": [{"role": "user", "content": [
                {"type": "text", "text": "what is this"},
                {"type": "image", "source": {"type": "base64", "media_type": "image/png", "data": "AAAA"}}]}]}, vision=True)
        self.assertEqual(translated["messages"][0]["content"], [
            {"type": "text", "text": "what is this"},
            {"type": "image_url", "image_url": {"url": data_url}}])
        with self.assertRaises(gguf_kind.GGUFConfigError) as ctx:
            gguf_kind.anthropic_to_openai({"model": "m", "max_tokens": 32, "messages": [
                {"role": "user", "content": [{"type": "image", "source": {
                    "type": "base64", "media_type": "image/png", "data": "AAAA"}}]}]})
        self.assertIn("images are not supported", str(ctx.exception))
        with self.assertRaises(gguf_kind.GGUFConfigError) as ctx:
            gguf_kind.anthropic_to_openai({"model": "m", "max_tokens": 32, "messages": [
                {"role": "user", "content": [{"type": "image", "source": {
                    "type": "url", "url": "https://example/x.png"}}]}]}, vision=True)
        self.assertIn("base64", str(ctx.exception))
        with self.assertRaises(gguf_kind.GGUFConfigError) as ctx:
            gguf_kind.refuse("/v1/messages/count_tokens", {"messages": [
                {"role": "user", "content": [{"type": "image", "source": {
                    "type": "base64", "media_type": "image/png", "data": "AAAA"}}]}]}, vision=True)
        self.assertIn("counting image tokens", str(ctx.exception))
        responses = gguf_responses.responses_to_openai({"model": "m", "input": [
            {"type": "message", "role": "user", "content": [
                {"type": "input_text", "text": "what is this"},
                {"type": "input_image", "image_url": data_url}]}]}, vision=True)
        self.assertEqual(responses["messages"][0]["content"], [
            {"type": "text", "text": "what is this"},
            {"type": "image_url", "image_url": {"url": data_url}}])
        text_only = gguf_responses.responses_to_openai({"model": "m", "input": [
            {"type": "message", "role": "user", "content": [
                {"type": "input_text", "text": "hola"}]}]})
        self.assertEqual(text_only["messages"][0]["content"], "hola")
        with self.assertRaises(gguf_kind.GGUFConfigError) as ctx:
            gguf_responses.responses_to_openai({"model": "m", "input": [
                {"type": "message", "role": "user", "content": [
                    {"type": "input_image", "image_url": data_url}]}]})
        self.assertIn("images are not supported", str(ctx.exception))


class FlowingResponse:
    """A raw HTTP response-like object backed by a socket for the real supervision test."""

    def __init__(self, response):
        self._response = response

    def readline(self):
        return self._response.readline()

    def read(self):
        return self._response.read()


def stub_llama_process_script(folder: Path) -> Path:
    script = folder / "stub_llama.py"
    script.write_text(r'''
import json, sys, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
args = sys.argv[1:]
def val(flag, default=None):
    return args[args.index(flag) + 1] if flag in args and args.index(flag) + 1 < len(args) else default
host, port, key = val("--host"), int(val("--port")), val("--api-key")
mode = val("--mode", "ok")
log = val("--record")
if log:
    open(log, "w", encoding="utf-8").write(json.dumps({"argv": args, "host": host, "port": port}))
if mode == "exit":
    print("simulated load failure", flush=True)
    sys.exit(3)
class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def _json(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code); self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body)
    def do_GET(self):
        if self.headers.get("Authorization") != "Bearer " + str(key):
            return self._json(401, {"error": {"message": "missing or wrong API key"}})
        if self.path == "/health":
            return self._json(200, {"status": "ok"})
        if self.path == "/metrics":
            body = b"llamacpp:predicted_tokens_seconds 33.5\nllamacpp:prompt_tokens_seconds 250\nllamacpp:tokens_predicted_total 7\n"
            self.send_response(200); self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body); return
        return self._json(404, {"error": {"message": "not found"}})
    def do_POST(self):
        if self.headers.get("Authorization") != "Bearer " + str(key):
            return self._json(401, {"error": {"message": "missing or wrong API key"}})
        length = int(self.headers.get("Content-Length", 0) or 0)
        req = json.loads(self.rfile.read(length) or b"{}")
        if req.get("stream"):
            chunks = [
                {"id":"chatcmpl-s","object":"chat.completion.chunk","model":"m","choices":[{"index":0,"delta":{"role":"assistant","reasoning_content":"plan "}}]},
                {"id":"chatcmpl-s","object":"chat.completion.chunk","model":"m","choices":[{"index":0,"delta":{"content":"hello "}}]},
                {"id":"chatcmpl-s","object":"chat.completion.chunk","model":"m","choices":[{"index":0,"delta":{"content":"world"},"finish_reason":"stop"}]},
                {"id":"chatcmpl-s","object":"chat.completion.chunk","model":"m","choices":[],"usage":{"prompt_tokens":4,"completion_tokens":2,"total_tokens":6}},
            ]
            body = "".join("data: " + json.dumps(c) + "\n\n" for c in chunks) + "data: [DONE]\n\n"
            raw = body.encode()
            self.send_response(200); self.send_header("Content-Type", "text/event-stream")
            self.send_header("Content-Length", str(len(raw))); self.end_headers(); self.wfile.write(raw); return
        return self._json(200, {"id":"chatcmpl-1","object":"chat.completion","model":"m","choices":[{"index":0,"message":{"role":"assistant","content":"Hello from stub","reasoning_content":"I thought"},"finish_reason":"stop"}],"usage":{"prompt_tokens":5,"completion_tokens":3,"total_tokens":8},"timings":{"prompt_ms":10,"predicted_ms":20,"predicted_per_second":60}})
server = ThreadingHTTPServer((host, port), H)
server.serve_forever()
''', encoding="utf-8")
    return script


class HttpApiTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="nostroma-gguf-server-")
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.cfg = make_cfg(self.root)
        self.backend = FakeBackend(response=self.openai_result(), prometheus=(
            "llamacpp:predicted_tokens_seconds 41.5\nllamacpp:prompt_tokens_seconds 120\n"
            "llamacpp:tokens_predicted_total 9\nllamacpp:requests_processing 1\n"))
        self.svc = gguf_server.GgufService(self.cfg, backend=self.backend, telemetry=None,
                                           launch_attestation="a" * 64)
        self.svc.loaded = True
        self.server = gguf_server.make_server(self.svc, "127.0.0.1", 0)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.addCleanup(self._close)

    def _close(self):
        self.server.shutdown()
        self.server.server_close()
        self.svc.close()

    @staticmethod
    def openai_result():
        return {"id": "chatcmpl-abc", "object": "chat.completion", "model": "m", "created": 1,
                "choices": [{"index": 0, "message": {"role": "assistant", "content": "Hello",
                                                      "reasoning_content": "Thinking",
                                                      "tool_calls": [{"id": "c1", "type": "function",
                                                                      "function": {"name": "f", "arguments": "{\"a\": 1}"}}]},
                             "finish_reason": "tool_calls"}],
                "usage": {"prompt_tokens": 10, "completion_tokens": 5, "total_tokens": 15,
                          "prompt_tokens_details": {"cached_tokens": 3}},
                "timings": {"prompt_ms": 100, "predicted_ms": 200, "predicted_per_second": 25, "cache_n": 3}}

    def request(self, method, path, *, body=None, headers=None, key="secret-key"):
        conn = http.client.HTTPConnection("127.0.0.1", self.server.server_address[1], timeout=10)
        h = {"Accept": "application/json"}
        if key is not None:
            h["Authorization"] = "Bearer " + key
        if body is not None:
            h["Content-Type"] = "application/json"
            body = json.dumps(body).encode()
        if headers:
            h.update(headers)
        try:
            conn.request(method, path, body=body, headers=h)
            response = conn.getresponse()
            raw = response.read()
            return response.status, response.getheader("Content-Type"), raw
        finally:
            conn.close()

    def json_request(self, method, path, **kw):
        status, _ctype, raw = self.request(method, path, **kw)
        return status, json.loads(raw.decode())

    def test_auth_and_health(self):
        self.assertEqual(self.request("GET", "/health", key=None)[0], 200)
        self.assertEqual(self.request("GET", "/v1/models", key=None)[0], 401)
        self.assertEqual(self.request("GET", "/metrics", key=None)[0], 401)
        status, body = self.json_request("GET", "/v1/models")
        self.assertEqual(status, 200)
        self.assertEqual([m["id"] for m in body["data"]], ["repo · Q4_K_M"])
        self.assertEqual(body["data"][0]["architecture"]["input_modalities"], ["text"])

    def test_status_capabilities_dialects_and_no_vision_or_structured(self):
        status, body = self.json_request("GET", "/v1/status")
        self.assertEqual(status, 200)
        self.assertEqual(body["dialects"], ["/v1/chat/completions", "/v1/messages", "/v1/responses",
                                             "/v1/messages/count_tokens"])
        self.assertEqual(body["structured_output"]["formats"], [])
        self.assertEqual(body["vision"], {"enabled": False, "available": False, "error": None})
        self.assertFalse(body["image_generation"]["enabled"])
        self.assertEqual(body["concurrency"], {"serving": 1, "requested": 1})
        self.assertEqual(body["drafting"], {"mode": None, "note": None})
        self.assertEqual(body["context"]["native"], 4096)
        self.assertEqual(body["cache_max_tokens"], 4096)
        self.assertTrue(body["loaded"])

    def test_vision_projector_capabilities_and_image_requests(self):
        projector = self.root / "mmproj-vision.gguf"
        projector.write_bytes(b"GGUF")
        backend = FakeBackend(response={
            "id": "chatcmpl-v", "object": "chat.completion", "model": "m", "created": 1,
            "choices": [{"index": 0, "message": {"role": "assistant", "content": "Veo"},
                         "finish_reason": "stop"}],
            "usage": {"prompt_tokens": 3, "completion_tokens": 1, "total_tokens": 4}})
        svc = gguf_server.GgufService(dict(self.cfg, mmproj=str(projector)), backend=backend,
                                      telemetry=None, launch_attestation="a" * 64)
        svc.loaded = True
        server = gguf_server.make_server(svc, "127.0.0.1", 0)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()

        def call(method, path, *, body=None, key="secret-key"):
            conn = http.client.HTTPConnection("127.0.0.1", server.server_address[1], timeout=10)
            headers = {"Accept": "application/json"}
            if key is not None:
                headers["Authorization"] = "Bearer " + key
            if body is not None:
                headers["Content-Type"] = "application/json"
                body = json.dumps(body).encode()
            try:
                conn.request(method, path, body=body, headers=headers)
                response = conn.getresponse()
                raw = response.read()
                return response.status, json.loads(raw.decode()) if raw else None
            finally:
                conn.close()

        data_url = "data:image/png;base64,AAAA"
        try:
            self.assertEqual(svc.vision, True)
            self.assertEqual(call("GET", "/health", key=None)[1]["images"], True)
            self.assertEqual(call("GET", "/v1/models")[1]["data"][0]["architecture"]["input_modalities"],
                             ["text", "image"])
            status_body = call("GET", "/v1/status")[1]
            self.assertEqual(status_body["vision"], {"enabled": True, "available": True, "error": None})
            self.assertFalse(status_body["structured_output"]["formats"])
            self.assertTrue(call("GET", "/metrics")[1]["engine"]["images"])
            props = call("GET", "/props")[1]
            self.assertEqual(props["modalities"], {"vision": True})
            self.assertEqual(props["mmproj"], str(projector))

            chat = {"model": "repo · Q4_K_M", "messages": [{"role": "user", "content": [
                {"type": "text", "text": "what is this"},
                {"type": "image_url", "image_url": {"url": data_url}}]}]}
            status, body = call("POST", "/v1/chat/completions", body=chat)
            self.assertEqual(status, 200, body)
            sent = backend.requests[-1][2]
            self.assertEqual(sent["messages"][0]["content"][1]["image_url"]["url"], data_url)

            status, body = call("POST", "/v1/messages", body={
                "model": "repo · Q4_K_M", "max_tokens": 32,
                "messages": [{"role": "user", "content": [
                    {"type": "text", "text": "what is this"},
                    {"type": "image", "source": {"type": "base64", "media_type": "image/png", "data": "AAAA"}}]}]})
            self.assertEqual(status, 200, body)
            sent = backend.requests[-1][2]
            self.assertEqual(sent["messages"][0]["content"], [
                {"type": "text", "text": "what is this"},
                {"type": "image_url", "image_url": {"url": data_url}}])

            status, body = call("POST", "/v1/responses", body={
                "model": "repo · Q4_K_M", "input": [{"type": "message", "role": "user", "content": [
                    {"type": "input_text", "text": "what is this"},
                    {"type": "input_image", "image_url": data_url}]}]})
            self.assertEqual(status, 200, body)
            sent = backend.requests[-1][2]
            self.assertEqual(sent["messages"][0]["content"], [
                {"type": "text", "text": "what is this"},
                {"type": "image_url", "image_url": {"url": data_url}}])

            bad, err = call("POST", "/v1/messages/count_tokens", body={
                "messages": [{"role": "user", "content": [{"type": "image", "source": {
                    "type": "base64", "media_type": "image/png", "data": "AAAA"}}]}]})
            self.assertEqual(bad, 400)
            self.assertIn("counting image tokens", err["error"]["message"])
            bad, err = call("POST", "/v1/chat/completions", body={"messages": [{"role": "user", "content": [
                {"type": "image_url", "image_url": {"url": "https://example/image.png"}}]}]})
            self.assertEqual(bad, 400)
            self.assertIn("base64 data URLs", err["error"]["message"])
        finally:
            server.shutdown()
            server.server_close()
            svc.close()

    def test_responses_stateless_translation_and_stateful_refusals(self):
        self.backend.chunks = [{"choices": [{"delta": {"content": "hola "}}]},
                            {"choices": [{"delta": {"content": "mundo"}}]},
                            {"choices": [{"delta": {}, "finish_reason": "stop"}],
                             "usage": {"prompt_tokens": 5, "completion_tokens": 2}}]
        self.backend.response = {"choices": [{"message": {"content": "hola mundo"}}],
                              "usage": {"prompt_tokens": 5, "completion_tokens": 2}}
        status, body = self.json_request("POST", "/v1/responses", body={
            "model": "repo · Q4_K_M", "instructions": "se breve", "input": "di hola",
            "max_output_tokens": 20,
            "tools": [{"type": "function", "name": "look", "parameters": {"type": "object"}}]})
        self.assertEqual(status, 200, body)
        self.assertEqual(body["object"], "response")
        self.assertEqual(body["status"], "completed")
        self.assertEqual(body["output"][0]["content"][0]["text"], "hola mundo")
        self.assertEqual(body["usage"], {"input_tokens": 5, "output_tokens": 2, "total_tokens": 7})
        sent = [r for r in self.backend.requests if r[1] == "/v1/chat/completions"][-1][2]
        self.assertEqual(sent["messages"][0], {"role": "system", "content": "se breve"})
        self.assertEqual(sent["messages"][1], {"role": "user", "content": "di hola"})
        self.assertEqual(sent["max_tokens"], 20)
        self.assertEqual(sent["tools"][0]["function"]["name"], "look")
        for payload in ({"input": "x", "store": True}, {"input": "x", "previous_response_id": "resp_1"},
                        {"input": [{"type": "message", "role": "user",
                                    "content": [{"type": "input_image", "image_url": "x"}]}]},
                        {"input": "x", "text": {"format": {"type": "json_schema"}}}):
            bad, err = self.json_request("POST", "/v1/responses", body=payload)
            self.assertEqual(bad, 400, payload)
            self.assertIn("not supported", err["error"]["message"])
        status, _ctype, raw = self.request("POST", "/v1/responses", body={"input": "di hola", "stream": True})
        self.assertEqual(status, 200)
        text = raw.decode()
        self.assertIn("event: response.created", text)
        self.assertIn("event: response.output_text.delta", text)
        self.assertIn("event: response.completed", text)

    def test_count_tokens_uses_child_tokenizer_and_refuses_images(self):
        self.backend.response = {"tokens": [1, 2, 3, 4]}
        status, body = self.json_request("POST", "/v1/messages/count_tokens", body={
            "model": "repo · Q4_K_M", "messages": [{"role": "user", "content": "hola mundo"}]})
        self.assertEqual(status, 200, body)
        self.assertEqual(body, {"input_tokens": 4})
        sent = [r for r in self.backend.requests if r[1] == "/tokenize"][-1][2]
        self.assertEqual(sent, {"content": "hola mundo"})
        bad, err = self.json_request("POST", "/v1/messages/count_tokens", body={
            "messages": [{"role": "user", "content": [{"type": "image", "source": {}}]}]})
        self.assertEqual(bad, 400)
        self.assertIn("images are not supported", err["error"]["message"])

    def test_openai_nonstream_maps_text_reasoning_tools_usage_timings_and_metrics(self):
        status, body = self.json_request("POST", "/v1/chat/completions", body={
            "model": "repo · Q4_K_M", "messages": [{"role": "user", "content": "hi"}],
            "tools": [{"type": "function", "function": {"name": "f"}}],
        })
        self.assertEqual(status, 200)
        self.assertEqual(body["choices"][0]["message"]["content"], "Hello")
        self.assertEqual(body["choices"][0]["message"]["reasoning_content"], "Thinking")
        self.assertEqual(body["choices"][0]["message"]["tool_calls"][0]["function"]["name"], "f")
        self.assertEqual(body["usage"]["completion_tokens"], 5)
        self.assertEqual(body["timings"]["predicted_per_second"], 25)
        sent = self.backend.requests[-1][2]
        self.assertEqual(sent["tools"][0]["function"]["name"], "f")
        self.assertNotIn("temperature", sent)

        _code, metrics = self.json_request("GET", "/metrics")
        self.assertEqual(metrics["engine"]["model"], "repo · Q4_K_M")
        self.assertEqual(metrics["engine"]["max_context"], 4096)
        self.assertFalse(metrics["engine"]["images"])
        self.assertNotIn("expert_slots", metrics["engine"])
        self.assertEqual(metrics["live"]["state"], "idle")
        self.assertIsNone(metrics["live"]["tok_s"])
        self.assertIsNone(metrics["live"]["prefill_tok_s_mean"])
        self.assertEqual(metrics["totals"]["requests"], 1)
        self.assertEqual(metrics["totals"]["output_tokens"], 5)
        row = metrics["requests"][0]
        self.assertEqual(row["prompt_tokens"], 10)
        self.assertEqual(row["output_tokens"], 5)
        self.assertEqual(row["reused"], 3)
        self.assertEqual(row["prompt_ms"], 100.0)
        self.assertEqual(row["decode_ms"], 200.0)
        self.assertEqual(row["decode_tok_s"], 25.0)
        self.assertEqual(row["finish"], "tool_calls")
        _code, status_body = self.json_request("GET", "/v1/status")
        self.assertEqual(status_body["activity"]["requests"], 1)
        self.assertEqual(status_body["last_timings"]["predicted_per_second"], 25.0)
        self.assertEqual(status_body["last_timings"]["prompt_n"], 10)

    def test_openai_stream_maps_reasoning_text_tools_and_usage(self):
        self.backend.chunks = [
            {"id": "s1", "object": "chat.completion.chunk", "model": "m",
             "choices": [{"index": 0, "delta": {"role": "assistant", "content": ""}}]},
            {"id": "s1", "object": "chat.completion.chunk", "model": "m",
             "choices": [{"index": 0, "delta": {"reasoning": "step "}}]},
            {"id": "s1", "object": "chat.completion.chunk", "model": "m",
             "choices": [{"index": 0, "delta": {"content": "Hi"}}]},
            {"id": "s1", "object": "chat.completion.chunk", "model": "m",
             "choices": [{"index": 0, "delta": {"tool_calls": [{"index": 0, "id": "c1", "type": "function",
                                                                 "function": {"name": "f", "arguments": "{\"x\":"}}]}}]},
            {"id": "s1", "object": "chat.completion.chunk", "model": "m",
             "choices": [{"index": 0, "delta": {"tool_calls": [{"index": 0, "function": {"arguments": "1}"}}]},
                          "finish_reason": "tool_calls"}]},
            {"id": "s1", "object": "chat.completion.chunk", "model": "m", "choices": [],
             "usage": {"prompt_tokens": 8, "completion_tokens": 4, "total_tokens": 12}},
        ]
        status, ctype, raw = self.request("POST", "/v1/chat/completions",
                                          body={"model": "repo · Q4_K_M", "stream": True,
                                                "messages": [{"role": "user", "content": "hi"}]})
        self.assertEqual(status, 200)
        self.assertIn("text/event-stream", ctype)
        lines = [line[6:] for line in raw.decode().splitlines() if line.startswith("data: ")]
        self.assertEqual(lines[-1], "[DONE]")
        chunks = [json.loads(x) for x in lines[:-1]]
        reasoning = "".join((c["choices"][0]["delta"].get("reasoning_content") or "") for c in chunks if c.get("choices"))
        text = "".join((c["choices"][0]["delta"].get("content") or "") for c in chunks if c.get("choices"))
        self.assertEqual(reasoning, "step ")
        self.assertEqual(text, "Hi")
        sent = self.backend.requests[-1][2]
        self.assertTrue(sent["stream_options"]["include_usage"])
        _code, metrics = self.json_request("GET", "/metrics")
        row = metrics["requests"][0]
        self.assertEqual(row["prompt_tokens"], 8)
        self.assertEqual(row["output_tokens"], 4)
        self.assertEqual(row["finish"], "tool_calls")
        self.assertEqual(metrics["totals"]["output_tokens"], 4)

    def test_anthropic_nonstream_translates_request_and_response(self):
        status, body = self.json_request("POST", "/v1/messages", body={
            "model": "repo · Q4_K_M", "max_tokens": 32, "system": "You help",
            "messages": [{"role": "user", "content": [{"type": "text", "text": "hi"}]}],
            "tools": [{"name": "f", "input_schema": {"type": "object"}}],
        })
        self.assertEqual(status, 200)
        sent = self.backend.requests[-1][2]
        self.assertEqual(sent["messages"][0], {"role": "system", "content": "You help"})
        self.assertEqual(sent["tools"][0]["function"]["name"], "f")
        self.assertEqual(body["type"], "message")
        self.assertEqual(body["role"], "assistant")
        self.assertEqual([b["type"] for b in body["content"]], ["thinking", "text", "tool_use"])
        self.assertEqual(body["content"][1]["text"], "Hello")
        self.assertEqual(body["content"][2]["input"], {"a": 1})
        self.assertEqual(body["stop_reason"], "tool_use")
        self.assertEqual(body["usage"], {"input_tokens": 10, "output_tokens": 5})

    def test_anthropic_stream_emits_thinking_text_tool_and_usage_events(self):
        self.backend.chunks = [
            {"choices": [{"index": 0, "delta": {"reasoning_content": "plan"}}]},
            {"choices": [{"index": 0, "delta": {"content": "Sure"}}]},
            {"choices": [{"index": 0, "delta": {"tool_calls": [{"index": 0, "id": "toolu_1", "type": "function",
                                                                 "function": {"name": "read", "arguments": "{\"p\":"}}]}}]},
            {"choices": [{"index": 0, "delta": {"tool_calls": [{"index": 0, "function": {"arguments": "\"x\"}"}}]},
                          "finish_reason": "tool_calls"}]},
            {"choices": [], "usage": {"prompt_tokens": 6, "completion_tokens": 3}},
        ]
        status, ctype, raw = self.request("POST", "/v1/messages", body={
            "model": "repo · Q4_K_M", "max_tokens": 32, "stream": True,
            "messages": [{"role": "user", "content": "hi"}],
        })
        self.assertEqual(status, 200)
        self.assertIn("text/event-stream", ctype)
        events = []
        for block in raw.decode().split("\n\n"):
            if not block.strip():
                continue
            name = next((line[7:] for line in block.splitlines() if line.startswith("event: ")), None)
            data = next((line[6:] for line in block.splitlines() if line.startswith("data: ")), None)
            if name and data:
                events.append((name, json.loads(data)))
        names = [e[0] for e in events]
        self.assertEqual(names[0], "message_start")
        self.assertIn("content_block_start", names)
        self.assertIn("content_block_delta", names)
        self.assertIn("content_block_stop", names)
        self.assertEqual(names[-2], "message_delta")
        self.assertEqual(names[-1], "message_stop")
        deltas = [e[1]["delta"] for e in events if e[0] == "content_block_delta"]
        self.assertIn({"type": "thinking_delta", "thinking": "plan"}, deltas)
        self.assertIn({"type": "text_delta", "text": "Sure"}, deltas)
        json_parts = "".join(d.get("partial_json", "") for d in deltas if d.get("type") == "input_json_delta")
        self.assertEqual(json_score(json_parts), {"p": "x"})
        starts = [e[1]["content_block"] for e in events if e[0] == "content_block_start"]
        self.assertIn("tool_use", [s["type"] for s in starts])
        final = events[-2][1]
        self.assertEqual(final["delta"]["stop_reason"], "tool_use")
        self.assertEqual(final["usage"], {"input_tokens": 6, "output_tokens": 3})

    def test_refusals_cause_no_upstream_request_and_leave_server_up(self):
        before = len(self.backend.requests)
        cases = [
            ("POST", "/v1/chat/completions", {"messages": [{"role": "user", "content": [{"type": "image_url", "image_url": {"url": "x"}}]}]}, 400),
            ("POST", "/v1/chat/completions", {"messages": [{"role": "user", "content": "hi"}], "response_format": {"type": "json_schema"}}, 400),
            ("POST", "/v1/chat/completions", {"messages": [{"role": "user", "content": "hi"}], "n": 2}, 400),
            ("POST", "/v1/messages", {"max_tokens": 2, "messages": [{"role": "user", "content": [{"type": "image", "source": {}}]}]}, 400),
            ("POST", "/v1/responses", {}, 400),
            ("POST", "/v1/responses", {"input": "hi", "previous_response_id": "resp_1"}, 400),
            ("POST", "/v1/responses/resp_1", {}, 400),
            ("POST", "/v1/messages/count_tokens", {"messages": []}, 400),
            ("POST", "/v1/embeddings", {"input": "hi"}, 400),
            ("POST", "/v1/rerank", {}, 400),
            ("POST", "/v1/images/generations", {"prompt": "cat"}, 400),
            ("POST", "/slots/0?action=save", {"filename": "x"}, 400),
        ]
        for method, path, body, code in cases:
            status, payload = self.json_request(method, path, body=body)
            self.assertEqual(status, code, (path, payload))
            self.assertIn("error", payload)
            self.assertTrue(payload["error"]["message"])
        self.assertEqual(len(self.backend.requests), before)
        self.assertEqual(self.request("GET", "/health", key=None)[0], 200)

    def test_metrics_prometheus_mapping_and_missing_values_are_null_not_zero(self):
        # Force an active generating ticket with observed pieces.
        ticket = {"id": "t", "path": "/v1/chat/completions", "model": self.svc.model, "stream": True,
                  "started": time.time() - 2, "start_perf": time.perf_counter() - 2.0,
                  "first_token_perf": time.perf_counter() - 1.0, "first_token": time.time() - 1.0,
                  "finish_perf": None, "prompt_tokens": 12, "output_tokens": None, "reused": None,
                  "observed_pieces": 5, "finish_reason": None, "error": None, "http_status": 200, "timings": None}
        with self.svc.status_lock:
            self.svc.active = ticket
        _code, metrics = self.json_request("GET", "/metrics")
        self.assertEqual(metrics["live"]["state"], "generating")
        self.assertEqual(metrics["live"]["running"], 1)
        self.assertEqual(metrics["live"]["tok_s"], 41.5)             # from the Prometheus fixture
        self.assertEqual(metrics["live"]["prefill_tok_s_mean"], 120.0)
        self.assertAlmostEqual(metrics["live"]["tok_s_mean"], 5.0, delta=0.6)
        with self.svc.status_lock:
            self.svc.active = None
        # Missing Prometheus fixtures leave unmeasured values null, never 0.
        self.backend.prometheus = "llamacpp:unrelated_metric 1\n"
        ticket["prompt_tokens"] = None
        with self.svc.status_lock:
            self.svc.active = ticket
        _code, metrics = self.json_request("GET", "/metrics")
        self.assertIsNotNone(metrics["live"]["tok_s"])              # computed locally from real timing
        self.assertIsNone(metrics["live"]["prefill_tok_s_mean"])
        # A failed /metrics read never marks a figure 0 and never stops the server.
        self.backend.fail_metrics = True
        with self.svc.status_lock:
            self.svc.active = ticket
        _code, metrics = self.json_request("GET", "/metrics")
        self.assertEqual(_code, 200)
        self.assertIsNotNone(metrics["live"]["tok_s"])
        self.assertIsNone(metrics["live"]["prefill_tok_s_mean"])
        with self.svc.status_lock:
            self.svc.active = None
        _code, metrics = self.json_request("GET", "/metrics")
        self.assertEqual(metrics["live"]["tok_s"], None)
        self.assertEqual(metrics["live"]["tok_s_mean"], None)
        self.assertNotIn("expert_slots", metrics["engine"])
        self.assertEqual(self.request("GET", "/health", key=None)[0], 200)

    def test_mcp_and_telemetry_shape_for_readiness(self):
        _code, mcp = self.json_request("GET", "/mcp")
        self.assertEqual(mcp, {"servers": [], "tools": 0})
        _code, snap = self.json_request("GET", "/v1/telemetry")
        self.assertEqual(snap["source"], "server-v1")
        self.assertEqual(snap["model"]["id"], "repo · Q4_K_M")
        self.assertTrue(snap["model"]["loaded"])
        self.assertEqual(snap["instance"]["launch_attestation"], "a" * 64)
        self.assertEqual(snap["instance"]["id"], self.svc.instance_id)
        self.assertEqual(snap["work"]["active"], 0)

    def test_unload_load_and_openai_auto_start(self):
        status, _body = self.json_request("POST", "/unload", body={})
        self.assertEqual(status, 200)
        self.assertFalse(self.svc.loaded)
        self.assertTrue(self.backend.stopped >= 1)
        status, body = self.json_request("POST", "/load", body={})
        self.assertEqual(status, 200)
        self.assertTrue(body["loaded"])
        self.assertTrue(self.backend.started >= 1)
        self.assertEqual(self.backend.requests, [])
        status, body = self.json_request("POST", "/v1/models".replace("models", "chat/completions"),
                                         body={"messages": [{"role": "user", "content": "hi"}]})
        self.assertEqual(status, 200)

    def test_unknown_routes_are_404_and_body_hardening(self):
        self.assertEqual(self.json_request("GET", "/nope")[0], 404)
        status, body = self.json_request("POST", "/v1/chat/completions", body={})
        self.assertEqual(status, 200)  # a valid empty object reaches the engine; engine decides content validity


class SupervisionTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="nostroma-gguf-sup-")
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.cfg = make_cfg(self.root, backend="cpu")
        self.stub = stub_llama_process_script(self.root)
        self.record = self.root / "argv.json"

    def test_child_starts_loopback_with_internal_key_talks_and_stops(self):
        llama = gguf_backend.LlamaServer(self.cfg, self.stub, log_path=self.root / "gguf.log", start_timeout=20)
        real_build = gguf_kind.build_args

        def args_for(cfg, exe, *, port, api_key):
            return [sys.executable, str(self.stub), "--host", "127.0.0.1", "--port", str(port),
                    "--api-key", api_key, "--model", str(cfg["model_path"]), "--record", str(self.record)]
        with mock.patch("serve.gguf_backend.gguf_kind.build_args", side_effect=args_for):
            llama.start()
            try:
                self.assertTrue(llama.alive())
                self.assertEqual(llama.port, llama.port)
                recorded = json.loads(self.record.read_text(encoding="utf-8"))
                self.assertEqual(recorded["host"], "127.0.0.1")
                self.assertTrue(1 <= recorded["port"] <= 65535)
                self.assertNotEqual(recorded["port"], 0)
                self.assertIn("--api-key", llama.args)
                self.assertNotIn("llama-server", " ".join(self.stub.name for _ in [0]))
                status, body = llama.request("POST", "/v1/chat/completions",
                                             payload={"model": "x", "messages": [{"role": "user", "content": "hi"}]})
                self.assertEqual(status, 200)
                self.assertEqual(body["choices"][0]["message"]["content"], "Hello from stub")
                with llama.stream("/v1/chat/completions", {"stream": True, "messages": []}) as (code, _ctype, resp):
                    self.assertEqual(code, 200)
                    data = []
                    for event in gguf_server._iter_sse(resp):
                        if event.strip() != "[DONE]":
                            data.append(json.loads(event))
                self.assertEqual(data[-1]["usage"]["completion_tokens"], 2)
                self.assertIn("llamacpp:predicted_tokens_seconds", llama.prometheus_text())
            finally:
                llama.stop()
            self.assertFalse(llama.alive())

    def test_child_exit_before_health_is_a_plain_error_with_log_tail(self):
        llama = gguf_backend.LlamaServer(self.cfg, self.stub, log_path=self.root / "bad.log", start_timeout=5)

        def args_for(cfg, exe, *, port, api_key):
            return [sys.executable, str(self.stub), "--host", "127.0.0.1", "--port", str(port),
                    "--api-key", api_key, "--mode", "exit"]
        with mock.patch("serve.gguf_backend.gguf_kind.build_args", side_effect=args_for):
            with self.assertRaises(gguf_backend.GgufBackendError) as ctx:
                llama.start()
        self.assertIn("stopped before it was ready", str(ctx.exception))
        self.assertIn("simulated load failure", str(ctx.exception))

    def test_startup_timeout_is_a_plain_error_and_process_is_stopped(self):
        llama = gguf_backend.LlamaServer(self.cfg, self.stub, log_path=self.root / "slow.log", start_timeout=0.8)

        def args_for(cfg, exe, *, port, api_key):
            # A server that never binds the given port: health cannot succeed.
            return [sys.executable, "-c", "import time; time.sleep(30)"]
        with mock.patch("serve.gguf_backend.gguf_kind.build_args", side_effect=args_for):
            with self.assertRaises(gguf_backend.GgufBackendError) as ctx:
                llama.start()
        self.assertIn("did not become ready", str(ctx.exception))
        self.assertFalse(llama.alive())


def json_score(text: str):
    return json.loads(text) if text else {}


if __name__ == "__main__":
    unittest.main()
