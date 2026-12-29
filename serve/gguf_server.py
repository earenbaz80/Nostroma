"""Nostroma server for Other GGUF models (``arch: "gguf"``).

A separate, opt-in room: the normal Nostroma server keeps its native engine
paths byte-for-byte. This server has the same public URLs, auth, ready file,
``/v1/status`` and ``/metrics`` contracts, but starts only the signed
``nostroma-gguf`` llama-server child on loopback and translates its OpenAI
chat endpoint to Nostroma's two v1 dialects.
"""
from __future__ import annotations

import collections
import contextlib
import hmac
import http.client
import json
import os
import re
import subprocess
import sys
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from nostroma_control import engine_component as ec
from serve import gguf_backend, gguf_kind, gguf_responses, ready as ready_file
from serve import telemetry as telemetry_mod

ROOT = Path(__file__).resolve().parents[1]
LOOPBACK_NAMES = {"127.0.0.1", "localhost", "::1"}


class GgufRequestError(RuntimeError):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = int(status)


def _key_list(value) -> list[str]:
    if value is None or value == "":
        return []
    if isinstance(value, (list, tuple)):
        return [str(k) for k in value if str(k)]
    return [k.strip() for k in str(value).split(",") if k.strip()]


def _api_key_of(value) -> str:
    if isinstance(value, (list, tuple)):
        return ",".join(str(k).strip() for k in value)
    return str(value or "").strip()


def _explicit_no_key(value) -> bool:
    return isinstance(value, str) and value.strip().lower() == "none"


def _key_matches(given: str, key) -> bool:
    raw = str(given).encode("latin-1", "replace")
    ok = False
    for item in _key_list(key):
        ok |= hmac.compare_digest(raw, item.encode())
    return ok


def _host_name(value: str) -> str:
    host = (value or "").strip()
    if host.startswith("["):
        return host[1:].split("]", 1)[0].lower()
    return host.rsplit(":", 1)[0].lower() if host.count(":") == 1 else host.lower()


def _normalize_chunk(chunk: dict) -> dict:
    if not isinstance(chunk, dict):
        return chunk
    for choice in chunk.get("choices") or []:
        if not isinstance(choice, dict):
            continue
        delta = choice.get("delta")
        if isinstance(delta, dict) and "reasoning" in delta and "reasoning_content" not in delta:
            delta["reasoning_content"] = delta.pop("reasoning")
        message = choice.get("message")
        if isinstance(message, dict) and "reasoning" in message and "reasoning_content" not in message:
            message["reasoning_content"] = message.pop("reasoning")
    return chunk


def _usage_of(obj: dict) -> tuple[int | None, int | None, int | None]:
    usage = obj.get("usage") if isinstance(obj, dict) else None
    if not isinstance(usage, dict):
        return None, None, None
    prompt = usage.get("prompt_tokens")
    completion = usage.get("completion_tokens")
    details = usage.get("prompt_tokens_details") if isinstance(usage.get("prompt_tokens_details"), dict) else {}
    reused = details.get("cached_tokens")
    return (prompt if type(prompt) is int else None,
            completion if type(completion) is int else None,
            reused if type(reused) is int else None)


def _delta_piece(delta: dict) -> bool:
    if not isinstance(delta, dict):
        return False
    if delta.get("content") or delta.get("reasoning_content"):
        return True
    calls = delta.get("tool_calls")
    return isinstance(calls, list) and any(
        isinstance(call, dict) and isinstance(call.get("function"), dict) and call["function"].get("arguments")
        for call in calls)


def _iter_sse(response) -> list[str]:
    """Read one SSE event at a time from llama-server's OpenAI stream."""
    data_lines: list[str] = []
    while True:
        raw = response.readline()
        if not raw:
            break
        line = raw.decode("utf-8", "replace").rstrip("\r\n")
        if not line:
            if data_lines:
                yield "\n".join(data_lines)
                data_lines = []
            continue
        if line.startswith(":"):
            continue
        if line.startswith("data:"):
            data_lines.append(line[5:].lstrip())
    if data_lines:
        yield "\n".join(data_lines)


class GgufService:
    """State and request translation for one loaded generic GGUF model."""

    def __init__(self, cfg: dict, *, backend: gguf_backend.LlamaServer | None = None,
                 telemetry=None, api_key: str | list | None = None, launch_attestation: str | None = None,
                 log_path: str | os.PathLike | None = None, start_timeout: float | None = None,
                 lazy: bool = False):
        self.cfg = dict(cfg)
        self.model = str(cfg.get("model_name") or Path(gguf_kind.model_path(cfg)).stem)
        self.projector = gguf_kind.projector_path(cfg)
        self.vision = self.projector is not None
        self.backend = backend
        self._owns_backend = backend is None
        resolved = None if backend is not None else gguf_kind.resolve_engine(cfg)
        if backend is None:
            exe = resolved.root / resolved.entrypoint
            self.backend = gguf_backend.LlamaServer(cfg, exe, log_path=log_path, start_timeout=start_timeout)
            self.resolved_engine = resolved
        else:
            self.resolved_engine = None
        self.context = gguf_kind.context_length(cfg)
        self.backend_kind = gguf_kind.backend(cfg)
        self.instance_id = uuid.uuid4().hex
        self.launch_attestation = launch_attestation
        self.started_at = time.time()
        raw_key = api_key if api_key is not None else cfg.get("api_key", os.environ.get("NOSTROMA_API_KEY", ""))
        if _explicit_no_key(raw_key):
            self.api_key = ""
        else:
            self.api_key = _api_key_of(raw_key)
        self.telemetry = telemetry if telemetry is not None else telemetry_mod.Telemetry()
        self._owns_telemetry = telemetry is None
        self.aliases = [str(x) for x in (cfg.get("aliases") or []) if isinstance(x, str) and x.strip()]
        self.cors_origins = [str(x) for x in (cfg.get("cors_origins") or []) if isinstance(x, str)]
        self.trusted_origins = [str(x) for x in (cfg.get("trusted_origins") or []) if isinstance(x, str)]
        self.allowed_hosts = [str(x) for x in (cfg.get("allowed_hosts") or []) if isinstance(x, str)]
        self.host_names = set(LOOPBACK_NAMES)
        self.shared: dict = {}
        self.loaded = False
        self.lazy = bool(lazy or cfg.get("lazy_load") is True)
        self.status_lock = threading.Lock()
        self.cond = threading.Condition(self.status_lock)
        self.active: dict | None = None
        self.waiting = 0
        self.history = collections.deque(maxlen=500)
        self.totals = {"since": self.started_at, "requests": 0, "prompt_tokens": 0, "reused": 0,
                       "output_tokens": 0, "prompt_ms": 0.0, "decode_ms": 0.0}
        self.last_timings = None
        self.last_request_at = None
        self.closed = False

    # ---- lifecycle
    def start(self) -> None:
        if self.loaded and self.backend.alive():
            return
        self.backend.start()
        self.loaded = True
        print(f"[nostroma] Other GGUF model {self.model} is loaded on the signed nostroma-gguf engine "
              f"({self.backend_kind}) at 127.0.0.1:{self.backend.port}", flush=True)

    def ensure_loaded(self) -> None:
        if not self.loaded or not self.backend.alive():
            self.start()

    def unload(self) -> None:
        self.backend.stop()
        self.loaded = False

    def close(self) -> None:
        if self.closed:
            return
        self.closed = True
        try:
            self.unload()
        finally:
            if self._owns_telemetry:
                try:
                    self.telemetry.close()
                except Exception:                            # noqa: BLE001 - stopping never fails on a sampler
                    pass

    # ---- request accounting
    @contextlib.contextmanager
    def request_slot(self, path: str, *, stream: bool, model_name: str | None = None):
        with self.cond:
            self.waiting += 1
            while self.active is not None:
                self.cond.wait(0.25)
            self.waiting -= 1
            ticket = {"id": uuid.uuid4().hex[:12], "path": path, "model": model_name or self.model,
                      "stream": bool(stream), "started": time.time(), "start_perf": time.perf_counter(),
                      "first_token_perf": None, "finish_perf": None, "first_token": None,
                      "prompt_tokens": None, "output_tokens": None, "reused": None,
                      "observed_pieces": 0, "finish_reason": None, "error": None, "http_status": 200,
                      "timings": None}
            self.active = ticket
            self.last_request_at = ticket["started"]
        try:
            yield ticket
        finally:
            with self.cond:
                self._record_locked(ticket)
                if self.active is ticket:
                    self.active = None
                self.cond.notify_all()

    def _observe_chunk(self, ticket: dict, chunk: dict) -> None:
        prompt, completion, reused = _usage_of(chunk)
        choices = chunk.get("choices") if isinstance(chunk, dict) else None
        delta = None
        if isinstance(choices, list) and choices and isinstance(choices[0], dict):
            delta = choices[0].get("delta")
            if choices[0].get("finish_reason"):
                ticket["finish_reason"] = choices[0]["finish_reason"]
        piece = _delta_piece(delta)
        now = time.perf_counter()
        with self.status_lock:
            if prompt is not None:
                ticket["prompt_tokens"] = prompt
            if completion is not None:
                ticket["output_tokens"] = completion
            if reused is not None:
                ticket["reused"] = reused
            if piece:
                ticket["observed_pieces"] += 1
                if ticket["first_token_perf"] is None:
                    ticket["first_token_perf"] = now
                    ticket["first_token"] = time.time()
            if isinstance(chunk, dict) and isinstance(chunk.get("timings"), dict):
                ticket["timings"] = chunk["timings"]

    def _observe_result(self, ticket: dict, result: dict) -> None:
        prompt, completion, reused = _usage_of(result)
        choices = result.get("choices") if isinstance(result, dict) else None
        if isinstance(choices, list) and choices and isinstance(choices[0], dict):
            ticket["finish_reason"] = choices[0].get("finish_reason")
            message = choices[0].get("message") if isinstance(choices[0].get("message"), dict) else {}
            if (message.get("content") or message.get("reasoning_content") or message.get("tool_calls")):
                ticket["observed_pieces"] = 1
                ticket["first_token_perf"] = time.perf_counter()
                ticket["first_token"] = time.time()
        with self.status_lock:
            if prompt is not None:
                ticket["prompt_tokens"] = prompt
            if completion is not None:
                ticket["output_tokens"] = completion
            if reused is not None:
                ticket["reused"] = reused
            if isinstance(result, dict) and isinstance(result.get("timings"), dict):
                ticket["timings"] = result["timings"]

    def _record_locked(self, ticket: dict) -> None:
        finish_perf = time.perf_counter()
        ticket["finish_perf"] = finish_perf
        prompt_tokens = ticket["prompt_tokens"]
        output_tokens = ticket["output_tokens"]
        if output_tokens is None and ticket["observed_pieces"]:
            output_tokens = ticket["observed_pieces"]
        first = ticket["first_token_perf"]
        duration = max(0.0, finish_perf - ticket["start_perf"])
        prompt_ms = None
        decode_ms = None
        decode_tok_s = None
        timings = ticket.get("timings") or {}
        if isinstance(timings.get("prompt_ms"), (int, float)):
            prompt_ms = float(timings["prompt_ms"])
        if isinstance(timings.get("predicted_ms"), (int, float)):
            decode_ms = float(timings["predicted_ms"])
        if isinstance(timings.get("cache_n"), int):
            ticket["reused"] = timings["cache_n"]
        if first is not None:
            if prompt_ms is None:
                prompt_ms = max(0.0, (first - ticket["start_perf"]) * 1000.0)
            if decode_ms is None:
                decode_ms = max(0.0, (finish_perf - first) * 1000.0)
        elif decode_ms is None and output_tokens:
            decode_ms = duration * 1000.0
        if output_tokens and decode_ms and decode_ms > 0:
            decode_tok_s = round(output_tokens / (decode_ms / 1000.0), 1)
        elif isinstance(timings.get("predicted_per_second"), (int, float)):
            decode_tok_s = round(float(timings["predicted_per_second"]), 1)
        finish = ticket["finish_reason"] or ("error" if ticket["error"] else "stop")
        finish = {"stop": "stop", "length": "length", "tool_calls": "tool_calls", "content_filter": "content_filter"}.get(finish, finish)
        record = {
            "id": ticket["id"], "time": ticket["started"], "duration_s": round(duration, 2),
            "finish": finish, "stream": ticket["stream"], "endpoint": ticket["path"],
            "prompt_tokens": prompt_tokens, "output_tokens": output_tokens,
            "reused": ticket.get("reused"), "prompt_total": prompt_tokens,
            "prompt_read": prompt_tokens if prompt_tokens is not None else None,
            "prompt_ms": round(prompt_ms, 1) if prompt_ms is not None else None,
            "decode_ms": round(decode_ms, 1) if decode_ms is not None else None,
            "decode_tok_s": decode_tok_s, "http_status": ticket["http_status"],
        }
        if ticket["error"]:
            record["error"] = ticket["error"]
        self.history.append(record)
        if not ticket["error"] and ticket["http_status"] < 400:
            self.totals["requests"] += 1
            if prompt_tokens is not None:
                self.totals["prompt_tokens"] += prompt_tokens
            if ticket.get("reused") is not None:
                self.totals["reused"] += ticket["reused"]
            if output_tokens is not None:
                self.totals["output_tokens"] += output_tokens
            if prompt_ms is not None:
                self.totals["prompt_ms"] += prompt_ms
            if decode_ms is not None:
                self.totals["decode_ms"] += decode_ms
            t = {}
            if prompt_tokens is not None:
                t["prompt_n"] = prompt_tokens
            if output_tokens is not None:
                t["predicted_n"] = output_tokens
            if prompt_ms is not None:
                t["prompt_ms"] = round(prompt_ms, 1)
                if prompt_tokens and prompt_ms > 0:
                    t["prompt_per_second"] = round(prompt_tokens / (prompt_ms / 1000.0), 1)
            if decode_ms is not None:
                t["predicted_ms"] = round(decode_ms, 1)
                if output_tokens and decode_ms > 0:
                    t["predicted_per_second"] = round(output_tokens / (decode_ms / 1000.0), 1)
            if ticket.get("reused") is not None:
                t["cache_n"] = ticket["reused"]
            t["at"] = int(time.time())
            self.last_timings = t or None

    def _upstream_error(self, status: int, body) -> GgufRequestError:
        message = None
        if isinstance(body, dict):
            error = body.get("error")
            if isinstance(error, dict):
                message = error.get("message")
            elif isinstance(error, str):
                message = error
            message = message or body.get("message")
        elif isinstance(body, bytes):
            text = body.decode("utf-8", "replace").strip()
            try:
                parsed = json.loads(text)
                return self._upstream_error(status, parsed)
            except ValueError:
                message = text[:500] or None
        code = status if 400 <= status < 500 else 502
        raise GgufRequestError(code, message or f"the Other GGUF engine answered HTTP {status}")

    # ---- OpenAI chat completions
    def complete_openai(self, payload: dict, *, path: str = "/v1/chat/completions") -> dict:
        with self.request_slot(path, stream=bool(payload.get("stream")), model_name=payload.get("model")) as ticket:
            try:
                self.ensure_loaded()
            except Exception as exc:
                ticket["error"] = str(exc)
                raise
            status, body = self.backend.request("POST", "/v1/chat/completions", payload=payload, timeout=3600.0)
            if status != 200:
                ticket["http_status"] = status
                ticket["error"] = "upstream"
                self._upstream_error(status, body)
            if not isinstance(body, dict):
                raise GgufRequestError(502, "the Other GGUF engine returned an invalid response")
            result = _normalize_chunk(body)
            self._observe_result(ticket, result)
            if not result.get("timings") and ticket.get("timings") is None:
                pass
            result.setdefault("model", ticket["model"] or self.model)
            return result

    def stream_openai(self, payload: dict, *, path: str = "/v1/chat/completions"):
        with self.request_slot(path, stream=True, model_name=payload.get("model")) as ticket:
            try:
                self.ensure_loaded()
            except Exception as exc:
                ticket["error"] = str(exc)
                raise
            upstream = dict(payload)
            upstream["stream"] = True
            options = dict(upstream.get("stream_options") or {}) if isinstance(upstream.get("stream_options"), dict) else {}
            options["include_usage"] = True
            upstream["stream_options"] = options
            with self.backend.stream("/v1/chat/completions", upstream) as (status, _ctype, response):
                if status != 200:
                    raw = response.read()
                    ticket["http_status"] = status
                    ticket["error"] = "upstream"
                    self._upstream_error(status, raw)
                for data in _iter_sse(response):
                    if data.strip() == "[DONE]":
                        break
                    try:
                        chunk = json.loads(data)
                    except ValueError:
                        continue
                    if not isinstance(chunk, dict):
                        continue
                    chunk = _normalize_chunk(chunk)
                    self._observe_chunk(ticket, chunk)
                    yield chunk
            if ticket["first_token_perf"] is not None and ticket["finish_reason"] is None:
                ticket["finish_reason"] = "stop"

    def openai_events(self, payload: dict):
        """Anthropic Messages SSE events translated live from the upstream OpenAI chunk stream."""
        message_id = "msg_" + uuid.uuid4().hex[:20]
        started = False
        blocks: dict = {"thinking": None, "text": None, "tools": {}}
        next_index = 0
        prompt_tokens = None
        output_tokens = None
        finish_reason = None

        def close_block(kind):
            if kind == "tools":
                for info in blocks["tools"].values():
                    if info.get("open"):
                        yield ("content_block_stop", {"type": "content_block_stop", "index": info["index"]})
                        info["open"] = False
                return
            idx = blocks.get(kind)
            if idx is not None:
                yield ("content_block_stop", {"type": "content_block_stop", "index": idx})
                blocks[kind] = None

        def start_message():
            nonlocal started
            if started:
                return None
            started = True
            message = {
                "id": message_id, "type": "message", "role": "assistant", "model": self.model, "content": [],
                "stop_reason": None, "stop_sequence": None, "usage": {"input_tokens": 0, "output_tokens": 0},
            }
            return ("message_start", {"type": "message_start", "message": message})

        def ensure_block(kind):
            nonlocal next_index
            closed = []
            if blocks.get(kind) is None:
                for other in ("thinking", "text"):
                    if blocks.get(other) is not None:
                        closed.extend(close_block(other))
                closed.extend(close_block("tools"))
                blocks[kind] = next_index
                next_index += 1
                block = {"type": "thinking", "thinking": ""} if kind == "thinking" else {"type": "text", "text": ""}
                closed.append(("content_block_start", {"type": "content_block_start", "index": blocks[kind],
                                                       "content_block": block}))
            return closed

        for chunk in self.stream_openai(payload, path="/v1/messages"):
            prompt, completion, _reused = _usage_of(chunk)
            if prompt is not None:
                prompt_tokens = prompt
            if completion is not None:
                output_tokens = completion
            choices = chunk.get("choices") if isinstance(chunk, dict) else None
            if not isinstance(choices, list) or not choices or not isinstance(choices[0], dict):
                continue
            choice = choices[0]
            if choice.get("finish_reason"):
                finish_reason = choice["finish_reason"]
            delta = choice.get("delta") if isinstance(choice.get("delta"), dict) else {}
            if delta.get("reasoning_content"):
                first = start_message()
                if first:
                    yield first
                for event in ensure_block("thinking"):
                    yield event
                yield ("content_block_delta", {"type": "content_block_delta", "index": blocks["thinking"],
                                                "delta": {"type": "thinking_delta", "thinking": delta["reasoning_content"]}})
            if delta.get("content"):
                first = start_message()
                if first:
                    yield first
                for event in ensure_block("text"):
                    yield event
                yield ("content_block_delta", {"type": "content_block_delta", "index": blocks["text"],
                                                "delta": {"type": "text_delta", "text": delta["content"]}})
            for call in delta.get("tool_calls") or []:
                if not isinstance(call, dict):
                    continue
                pos = call.get("index", 0)
                if not isinstance(pos, int):
                    pos = 0
                first = start_message()
                if first:
                    yield first
                if pos not in blocks["tools"]:
                    for other in ("thinking", "text"):
                        yield from close_block(other)
                    yield from close_block("tools")
                    idx = next_index
                    next_index += 1
                    call_id = str(call.get("id") or f"toolu_{uuid.uuid4().hex[:16]}")
                    fn = call.get("function") if isinstance(call.get("function"), dict) else {}
                    blocks["tools"][pos] = {"index": idx, "id": call_id, "open": True}
                    yield ("content_block_start", {"type": "content_block_start", "index": idx,
                                                    "content_block": {"type": "tool_use", "id": call_id,
                                                                      "name": str(fn.get("name") or ""), "input": {}}})
                fn = call.get("function") if isinstance(call.get("function"), dict) else {}
                if fn.get("arguments"):
                    info = blocks["tools"][pos]
                    yield ("content_block_delta", {"type": "content_block_delta", "index": info["index"],
                                                    "delta": {"type": "input_json_delta", "partial_json": str(fn["arguments"])}})
        first = start_message()
        if first:
            yield first
        yield from close_block("thinking")
        yield from close_block("text")
        yield from close_block("tools")
        stop = gguf_kind.stop_reason_anthropic(finish_reason or ("tool_calls" if blocks["tools"] else "stop"))
        usage = {}
        if prompt_tokens is not None:
            usage["input_tokens"] = prompt_tokens
        if output_tokens is not None:
            usage["output_tokens"] = output_tokens
        yield ("message_delta", {"type": "message_delta", "delta": {"stop_reason": stop, "stop_sequence": None},
                                 "usage": usage})
        yield ("message_stop", {"type": "message_stop"})

    def complete_anthropic(self, payload: dict) -> dict:
        translated = gguf_kind.anthropic_to_openai(payload, vision=self.vision)
        result = self.complete_openai(translated, path="/v1/messages")
        return gguf_kind.openai_to_anthropic(result, self.model)

    def count_tokens(self, payload: dict) -> dict:
        """Count input tokens with the child engine's own tokenizer; no state is kept."""
        gguf_kind.refuse("/v1/messages/count_tokens", payload, vision=self.vision)
        parts = []
        system = payload.get("system")
        if system:
            parts.append(gguf_kind._content_text(system))
        raw = payload.get("messages")
        if not isinstance(raw, list) or not raw:
            raise gguf_kind.GGUFConfigError("messages must be a non-empty list")
        for message in raw:
            if not isinstance(message, dict):
                raise gguf_kind.GGUFConfigError("every message must be an object")
            content = message.get("content")
            if isinstance(content, list):
                for block in content:
                    if isinstance(block, dict):
                        kind = str(block.get("type") or "")
                        if kind == "text":
                            parts.append(str(block.get("text") or ""))
                        elif kind == "tool_use":
                            parts.append(str(block.get("name") or "") + json.dumps(block.get("input") or {}, ensure_ascii=False))
                        elif kind == "tool_result":
                            parts.append(gguf_kind._content_text(block.get("content")))
            else:
                parts.append(gguf_kind._content_text(content))
        if payload.get("tools"):
            parts.append(json.dumps(payload["tools"], ensure_ascii=False))
        text = "\n".join(p for p in parts if p)
        with self.request_slot("/v1/messages/count_tokens", stream=False, model_name=payload.get("model")):
            try:
                self.ensure_loaded()
            except Exception as exc:
                raise
            status, body = self.backend.request("POST", "/tokenize", payload={"content": text}, timeout=60.0)
            if status != 200:
                self._upstream_error(status, body)
            if isinstance(body, dict):
                tokens = body.get("tokens")
                if isinstance(tokens, list):
                    return {"input_tokens": len(tokens)}
                if isinstance(body.get("count"), int):
                    return {"input_tokens": body["count"]}
            if isinstance(body, list):
                return {"input_tokens": len(body)}
            raise GgufRequestError(502, "the Other GGUF engine returned invalid token counts")

    def complete_responses(self, payload: dict) -> dict:
        translated = gguf_responses.responses_to_openai(payload, vision=self.vision)
        result = self.complete_openai(translated, path="/v1/responses")
        return gguf_responses.responses_from_chat(result, self.model)

    def responses_events(self, payload: dict):
        """Stateless Responses SSE events translated from the chat chunk stream."""
        translated = gguf_responses.responses_to_openai(payload, vision=self.vision)
        translated["stream"] = True
        rid = "resp_" + uuid.uuid4().hex[:24]
        mid = "msg_" + rid[-16:]
        gen = self.stream_openai(translated, path="/v1/responses")
        first = next(gen, None)
        text, reasoning, calls, usage = [], [], {}, None
        seq = 0

        def event(name, payload):
            nonlocal seq
            seq += 1
            return (name, {"type": name, "sequence_number": seq, **payload})

        def snapshot(status):
            message = {"role": "assistant", "content": "".join(text)}
            if reasoning:
                message["reasoning_content"] = "".join(reasoning)
            if calls:
                message["tool_calls"] = [
                    {"id": c.get("id") or f"call_{rid[-12:]}_{i}", "type": "function",
                     "function": {"name": c.get("name") or "", "arguments": "".join(c.get("arguments") or [])}}
                    for i, c in sorted(calls.items())
                ]
            response = gguf_responses.responses_from_chat(
                {"choices": [{"message": message}], "usage": usage or {}}, self.model, response_id=rid)
            response["status"] = status
            return response

        try:
            yield event("response.created", {"response": snapshot("in_progress")})
            yield event("response.output_item.added", {"output_index": 0,
                  "item": {"id": mid, "type": "message", "status": "in_progress", "role": "assistant", "content": []}})

            def handle(chunk):
                nonlocal usage
                if isinstance(chunk.get("usage"), dict) and chunk["usage"]:
                    usage = chunk["usage"]
                choices = chunk.get("choices") or []
                if not choices or not isinstance(choices[0], dict):
                    return []
                delta = choices[0].get("delta") or {}
                out = []
                piece = delta.get("reasoning_content") or delta.get("reasoning")
                if isinstance(piece, str) and piece:
                    reasoning.append(piece)
                    out.append(event("response.reasoning_summary_text.delta",
                                     {"output_index": 0, "summary_index": 0, "delta": piece}))
                content = delta.get("content")
                if isinstance(content, str) and content:
                    text.append(content)
                    out.append(event("response.output_text.delta",
                                     {"output_index": 0, "content_index": 0, "item_id": mid, "delta": content}))
                for tc in delta.get("tool_calls") or []:
                    if not isinstance(tc, dict):
                        continue
                    idx = tc.get("index", len(calls))
                    info = calls.setdefault(idx, {"id": "", "name": "", "arguments": []})
                    if tc.get("id"):
                        info["id"] = str(tc["id"])
                    fn = tc.get("function") if isinstance(tc.get("function"), dict) else {}
                    if fn.get("name"):
                        info["name"] += str(fn["name"])
                    if fn.get("arguments"):
                        info["arguments"].append(str(fn["arguments"]))
                        out.append(event("response.function_call_arguments.delta",
                                         {"output_index": idx + 1, "item_id": info["id"] or f"fc_{rid[-12:]}_{idx}",
                                          "delta": str(fn["arguments"])}))
                return out

            if first is not None:
                for ev in handle(first):
                    yield ev
            for chunk in gen:
                for ev in handle(chunk):
                    yield ev
            final = snapshot("completed")
            for idx, item in enumerate(final["output"]):
                yield event("response.output_item.done", {"output_index": idx, "item": item})
            yield event("response.completed", {"response": final})
        finally:
            gen.close()

    # ---- read-only / monitor views
    def prometheus_view(self) -> dict:
        try:
            return gguf_backend.prometheus_view(gguf_backend.parse_prometheus(self.backend.prometheus_text(timeout=1.5)))
        except Exception:                                    # noqa: BLE001 - a metrics read never stops serving
            return {}

    def metrics(self, all_requests: bool = False) -> dict:
        prom = self.prometheus_view() if self.loaded and self.backend.alive() else {}
        with self.status_lock:
            ticket = dict(self.active) if self.active is not None else None
            waiting = self.waiting
            hist = list(self.history)
            totals = dict(self.totals)
        now = time.time()
        perf = time.perf_counter()
        if ticket is not None:
            first = ticket.get("first_token_perf")
            state = "generating" if first is not None else "reading"
            generated = ticket.get("output_tokens") if ticket.get("output_tokens") is not None else ticket.get("observed_pieces") or None
            last_piece = ticket.get("last_piece_perf") or first
            elapsed_generation = max(0.0, perf - first) if first is not None else None
            local_tok_s = (round(ticket["observed_pieces"] / elapsed_generation, 1)
                           if first is not None and elapsed_generation and elapsed_generation > 0 and ticket.get("observed_pieces") else None)
            prompt_ms = ((first - ticket["start_perf"]) * 1000.0) if first is not None else None
            prompt_total = ticket.get("prompt_tokens")
            local_prefill = (round(prompt_total / (prompt_ms / 1000.0), 1)
                             if prompt_total and prompt_ms and prompt_ms > 0 else None)
            tok_s = prom.get("predicted_tok_s") if prom.get("predicted_tok_s") is not None else local_tok_s
            if state == "generating" and tok_s is None:
                tok_s = local_tok_s
            prefill = prom.get("prompt_tok_s") if prom.get("prompt_tok_s") is not None else local_prefill
            live = {
                "state": state, "running": 1, "queued": waiting, "phase": state,
                "prompt_tokens": prompt_total,
                "prompt_read": None, "prompt_total": prompt_total,
                "generated": generated if state == "generating" else None,
                "max_tokens": None,
                "elapsed_s": round(now - ticket["started"], 1),
                "tok_s": round(tok_s, 1) if (state == "generating" and isinstance(tok_s, (int, float))) else None,
                "tok_s_mean": round(local_tok_s, 1) if (state == "generating" and local_tok_s is not None) else None,
                "prefill_tok_s_mean": round(prefill, 1) if isinstance(prefill, (int, float)) else None,
                "tok_s_window_s": None,
            }
            if state == "reading":
                live["tok_s"] = None
                live["tok_s_mean"] = None
        elif not self.loaded or not self.backend.alive():
            live = {"state": "unloaded", "running": 0, "queued": waiting, "phase": None,
                    "prompt_tokens": None, "prompt_read": None, "prompt_total": None,
                    "generated": None, "max_tokens": None, "elapsed_s": None,
                    "tok_s": None, "tok_s_mean": None, "prefill_tok_s_mean": None, "tok_s_window_s": None}
        else:
            live = {"state": "idle", "running": 0, "queued": waiting, "phase": None,
                    "prompt_tokens": None, "prompt_read": None, "prompt_total": None,
                    "generated": None, "max_tokens": None, "elapsed_s": None,
                    "tok_s": None, "tok_s_mean": None, "prefill_tok_s_mean": None, "tok_s_window_s": None}
        tel = self.telemetry.snapshot() if self.telemetry is not None else {"now": {}, "history": {}, "static": {}}
        engine = {"model": self.model, "max_context": self.context, "images": self.vision}
        requests = hist[::-1] if all_requests else hist[::-1][:12]
        return {
            "engine": engine, "live": live, "requests": requests, "requests_kept": len(hist),
            "totals": totals,
            "cache_hints": {"requests": 0, "marks_total": 0, "boundary": "off", "last": None},
            "hardware": tel.get("now") or {}, "hardware_static": tel.get("static") or {},
            "history": tel.get("history") or {}, "time": now,
        }

    def v1_status(self) -> dict:
        with self.status_lock:
            ticket = self.active is not None
            running = 1 if ticket else 0
            hist = list(self.history)
            totals = dict(self.totals)
        tel = self.telemetry.snapshot() if self.telemetry is not None else {"now": {}, "static": {}}
        hw, static = tel.get("now") or {}, tel.get("static") or {}

        def scaled(v, unit, digits=0):
            return round(v / unit, digits) if isinstance(v, (int, float)) else None
        loaded = bool(self.loaded and self.backend.alive())
        return {
            "service": "nostroma", "model": self.model,
            "loaded": loaded, "auto_load": True,
            "structured_output": {"formats": [], "method": None, "constrained_decoding": False, "stream_buffered": False},
            "engine": getattr(self.resolved_engine, "version", None) if self.resolved_engine is not None else None,
            "drafting": {"mode": None, "note": None},
            "started": int(self.started_at), "uptime_s": int(time.time() - self.started_at),
            "cache_max_tokens": self.context,
            "context": {"native": self.context, "max_positions": self.context},
            "concurrency": {"serving": 1, "requested": 1},
            "dialects": ["/v1/chat/completions", "/v1/messages", "/v1/responses", "/v1/messages/count_tokens"],
            "vision": {"enabled": self.vision, "available": self.vision, "error": None},
            "image_generation": {"enabled": False},
            "activity": {"requests": totals["requests"] + running,
                         "in_flight": running + self.waiting,
                         "last_request_at": int(self.last_request_at) if self.last_request_at else None},
            "last_timings": dict(self.last_timings) if self.last_timings else None,
            "vram": {},
            "machine": {
                "at": int(time.time()),
                "gpu": {"name": static.get("gpu_name"), "used_mib": scaled(hw.get("gpu_mem_used"), 2 ** 20),
                        "total_mib": scaled(hw.get("gpu_mem_total"), 2 ** 20), "util_pct": hw.get("gpu_util"),
                        "temp_c": hw.get("gpu_temp"), "power_w": hw.get("gpu_power")} if static.get("gpu_name") else None,
                "ram": {"used_gib": scaled(hw.get("ram_used"), 2 ** 30, 1),
                        "total_gib": scaled(hw.get("ram_total"), 2 ** 30, 1)} if hw.get("ram_total") else None,
            },
        }


def _base_handler(svc: GgufService):
    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.0"

        def log_message(self, fmt, *args):
            pass

        def end_headers(self):
            self.send_header("Connection", "close")
            super().end_headers()

        def _cors(self):
            if not svc.cors_origins or not self.path.split("?")[0].startswith("/v1/"):
                return
            origin = (self.headers.get("Origin") or "").rstrip("/")
            if "*" in svc.cors_origins:
                allow = "*"
            elif origin and origin in svc.cors_origins:
                allow = origin
                self.send_header("Vary", "Origin")
            else:
                return
            self.send_header("Access-Control-Allow-Origin", allow)
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            asked = self.headers.get("Access-Control-Request-Headers")
            self.send_header("Access-Control-Allow-Headers",
                             asked or "Authorization, Content-Type, x-api-key, anthropic-version, anthropic-beta")
            self.send_header("Access-Control-Max-Age", "600")

        def do_OPTIONS(self):
            self.send_response(204)
            self._cors()
            self.send_header("Content-Length", "0")
            self.end_headers()

        def _json(self, code: int, obj, headers=None):
            body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            for k, v in (headers or {}).items():
                self.send_header(k, str(v))
            self._cors()
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def _authorized(self) -> bool:
            if not svc.api_key:
                return True
            auth = self.headers.get("Authorization", "")
            given = auth[7:].strip() if auth.lower().startswith("bearer ") else self.headers.get("x-api-key", "")
            if _key_matches(given, svc.api_key):
                return True
            self._json(401, {"error": {"type": "authentication_error", "message": "missing or wrong API key"}})
            return False

        def _body(self) -> bytes:
            limit = int(os.environ.get("NOSTROMA_MAX_BODY_MIB", "64")) << 20
            te = self.headers.get("Transfer-Encoding", "") or ""
            if te.split(",")[-1].strip().lower() == "chunked":
                parts, total = [], 0
                while True:
                    line = self.rfile.readline(1025)
                    if not line:
                        break
                    size = int(line.split(b";", 1)[0].strip(), 16)
                    if size == 0:
                        self.rfile.readline()
                        break
                    total += size
                    if total > limit:
                        raise ValueError("the request body is too large")
                    parts.append(self.rfile.read(size))
                    self.rfile.read(2)
                return b"".join(parts)
            length = int(self.headers.get("Content-Length", 0) or 0)
            if length < 0 or length > limit:
                raise ValueError("the request body is too large")
            return self.rfile.read(length)

        def _parse_json(self) -> dict:
            raw = self._body()
            try:
                data = json.loads(raw.decode("utf-8") or "{}")
            except (UnicodeError, ValueError):
                raise ValueError("the request body is not valid JSON") from None
            if not isinstance(data, dict):
                raise ValueError("the request body must be a JSON object")
            return data

        def _sse(self):
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.send_header("Cache-Control", "no-cache")
            self._cors()
            self.end_headers()

        def _host_ok(self) -> bool:
            host = self.headers.get("Host")
            if svc.api_key or host in (None, ""):
                return True
            name = _host_name(host)
            if name in svc.host_names or (svc.allowed_hosts and ("*" in svc.allowed_hosts or name in svc.allowed_hosts)):
                return True
            self._json(403, {"error": {"type": "forbidden", "message":
                           f"Host {host!r} is not allowed (DNS rebinding protection). Add it to allowed_hosts or set an API key"}})
            return False

        def _telemetry(self) -> dict:
            from nostroma_cli.client import normalize_legacy
            snapshot = normalize_legacy(svc.metrics(), svc.v1_status())
            snapshot["source"] = "server-v1"
            snapshot["instance"]["id"] = svc.instance_id
            snapshot["instance"]["state"] = "ready"
            if svc.launch_attestation is not None:
                snapshot["instance"]["launch_attestation"] = svc.launch_attestation
            return snapshot

        def do_GET(self):
            if not self._host_ok():
                return
            path = self.path.split("?")[0].rstrip("/")
            query = parse_qs(urlsplit(self.path).query)
            if path == "/metrics":
                if not self._authorized():
                    return
                accept = self.headers.get("Accept", "")
                if "text/plain" in accept or "prometheus" in self.path:
                    try:
                        body = svc.backend.prometheus_text(timeout=2.0).encode("utf-8")
                    except Exception:                        # noqa: BLE001
                        body = b""
                    self.send_response(200)
                    self.send_header("Content-Type", "text/plain; version=0.0.4; charset=utf-8")
                    self.send_header("Content-Length", str(len(body)))
                    self.end_headers()
                    self.wfile.write(body)
                    return
                self._json(200, svc.metrics(all_requests="requests=all" in self.path))
                return
            if path == "/metrics/prometheus":
                if self._authorized():
                    try:
                        body = svc.backend.prometheus_text(timeout=2.0).encode("utf-8")
                    except Exception:                        # noqa: BLE001
                        self._json(502, {"error": {"message": "engine metrics unavailable"}})
                        return
                    self.send_response(200)
                    self.send_header("Content-Type", "text/plain; version=0.0.4; charset=utf-8")
                    self.send_header("Content-Length", str(len(body)))
                    self.end_headers()
                    self.wfile.write(body)
                return
            if path == "/v1/telemetry":
                if self._authorized():
                    self._json(200, self._telemetry())
                return
            if path in ("/health", "/api/health"):
                self._json(200, {"status": "ok", "max_context": svc.context, "model": svc.model,
                                 "images": svc.vision, "api_key": bool(svc.api_key), "image_generation": False,
                                 "loaded": bool(svc.loaded and svc.backend.alive()), "service": "nostroma"})
                return
            if path == "/v1/status":
                if self._authorized():
                    self._json(200, svc.v1_status())
                return
            if path in ("/v1/models", "/models"):
                if not self._authorized():
                    return
                loaded = bool(svc.loaded and svc.backend.alive())
                model = {"id": svc.model, "object": "model", "status": {"value": "loaded" if loaded else "unloaded"},
                         "meta": {"n_ctx": svc.context, "drafting": None, "drafting_note": None},
                         "architecture": {"input_modalities": ["text", "image"] if svc.vision else ["text"],
                                          "output_modalities": ["text"]}}
                if svc.aliases:
                    model["aliases"] = list(svc.aliases)
                data = [model, *({**model, "id": x, "alias_of": svc.model} for x in svc.aliases)] if loaded else []
                self._json(200, {"object": "list", "data": data})
                return
            if path == "/mcp":
                if self._authorized():
                    self._json(200, {"servers": [], "tools": 0})
                return
            if path == "/status":
                if not self._authorized():
                    return
                live_state = svc.metrics()["live"].get("state")
                self._json(200, {"busy": live_state in ("reading", "generating"), "queued": svc.waiting,
                                 "state": live_state, "loaded": bool(svc.loaded and svc.backend.alive())})
                return
            if path == "/props":
                if self._authorized():
                    self._json(200, {"model_path": str(gguf_kind.model_path(svc.cfg)), "n_ctx": svc.context,
                                     "default_generation_settings": {"n_ctx": svc.context}, "total_slots": 1,
                                     "modalities": {"vision": svc.vision},
                                     "mmproj": str(svc.projector) if svc.projector is not None else None})
                return
            if path == "/slots":
                if self._authorized():
                    state = svc.metrics()["live"]["state"]
                    self._json(200, [{"id": 0, "n_ctx": svc.context, "is_processing": state in ("reading", "generating"),
                                      "n_past": 0}])
                return
            if path == "/config":
                if self._authorized():
                    self._json(200, {"file": None, "keys": [],
                                     "note": "Other GGUF models use their generic settings, not the native Settings view."})
                return
            if path == "/settings":
                if self._authorized():
                    self._json(200, dict(svc.shared))
                return
            if path == "/api-monitor" or path == "":
                body = b"<!doctype html><meta charset='utf-8'><title>Nostroma</title><p>Other GGUF models are served by the Nostroma API.</p>"
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return
            self._json(404, {"error": {"message": "not found"}})

        def do_POST(self):
            if not self._host_ok():
                return
            path = self.path.split("?")[0].rstrip("/")
            if path.startswith("/v1/") and not self._authorized():
                return
            if path == "/settings":
                if not self._authorized():
                    return
                try:
                    req = self._parse_json()
                except ValueError as exc:
                    self._json(400, {"error": {"message": str(exc)}})
                    return
                svc.shared = req
                self._json(200, {"ok": True, "shared": dict(svc.shared)})
                return
            if path in ("/unload", "/v1/unload"):
                if not self._authorized():
                    return
                svc.unload()
                self._json(200, {"ok": True, "loaded": False})
                return
            if path == "/load":
                if not self._authorized():
                    return
                try:
                    svc.start()
                except Exception as exc:                     # noqa: BLE001
                    self._json(503, {"error": {"type": "server_error", "message": str(exc)}})
                    return
                self._json(200, {"ok": True, "loaded": True})
                return
            if path.startswith("/slots/"):
                self._json(400, {"error": {"type": "invalid_request_error",
                                           "message": "disk sessions are not supported for Other GGUF models in this version"}})
                return
            if path in ("/v1/vram", "/v1/images/generations", "/v1/images/edits") or path.startswith("/v1/responses/"):
                self._json(400, {"error": {"type": "invalid_request_error",
                                           "message": f"{path} is not supported for Other GGUF models in this version"}})
                return
            if path not in ("/v1/chat/completions", "/v1/messages", "/v1/responses", "/v1/messages/count_tokens",
                            "/v1/embeddings", "/v1/embedding", "/v1/rerank", "/v1/reranking",
                            "/v1/audio/transcriptions", "/v1/audio/translations", "/tokenize", "/detokenize",
                            "/v1/tokenize", "/v1/detokenize"):
                self._json(404, {"error": {"message": "not found"}})
                return
            try:
                req = self._parse_json()
                gguf_kind.refuse(path, req, vision=svc.vision)
                if path == "/v1/chat/completions":
                    self._openai(req)
                elif path == "/v1/messages":
                    self._anthropic(req)
                elif path == "/v1/responses":
                    self._responses(req)
                elif path == "/v1/messages/count_tokens":
                    self._json(200, svc.count_tokens(req))
                else:
                    self._json(400, {"error": {"type": "invalid_request_error",
                                               "message": f"{path} is not supported for Other GGUF models in this version"}})
            except gguf_kind.GGUFConfigError as exc:
                self._json(400, {"error": {"type": "invalid_request_error", "message": str(exc)}})
            except GgufRequestError as exc:
                self._json(exc.status, {"error": {"type": "server_error" if exc.status >= 500 else "invalid_request_error",
                                                   "message": str(exc)}})
            except Exception as exc:                         # noqa: BLE001 - plain 502, the server stays up
                self._json(502, {"error": {"type": "server_error", "message": str(exc)}})

        def _openai(self, req: dict):
            if not req.get("stream"):
                try:
                    result = svc.complete_openai(req)
                except gguf_kind.GGUFConfigError as exc:
                    self._json(400, {"error": {"type": "invalid_request_error", "message": str(exc)}})
                    return
                self._json(200, result)
                return
            gen = svc.stream_openai(req)
            try:
                first = next(gen, None)
            except gguf_kind.GGUFConfigError as exc:
                self._json(400, {"error": {"type": "invalid_request_error", "message": str(exc)}})
                return
            except GgufRequestError as exc:
                self._json(exc.status, {"error": {"type": "server_error" if exc.status >= 500 else "invalid_request_error",
                                                   "message": str(exc)}})
                return
            self._sse()
            chunks = [first] if first is not None else []
            try:
                for chunk in chunks:
                    self.wfile.write(b"data: " + json.dumps(chunk, ensure_ascii=False).encode("utf-8") + b"\n\n")
                for chunk in gen:
                    self.wfile.write(b"data: " + json.dumps(chunk, ensure_ascii=False).encode("utf-8") + b"\n\n")
                    self.wfile.flush()
                self.wfile.write(b"data: [DONE]\n\n")
                self.wfile.flush()
            except (OSError, gguf_backend.GgufBackendError):
                pass
            finally:
                gen.close()

        def _anthropic(self, req: dict):
            if not req.get("stream"):
                try:
                    result = svc.complete_anthropic(req)
                except gguf_kind.GGUFConfigError as exc:
                    self._json(400, {"error": {"type": "invalid_request_error", "message": str(exc)}})
                    return
                self._json(200, result)
                return
            try:
                openai_req = gguf_kind.anthropic_to_openai(req, vision=svc.vision)
                events = svc.openai_events(openai_req)
                first = next(events, None)
            except gguf_kind.GGUFConfigError as exc:
                self._json(400, {"error": {"type": "invalid_request_error", "message": str(exc)}})
                return
            except GgufRequestError as exc:
                self._json(exc.status, {"error": {"type": "server_error" if exc.status >= 500 else "invalid_request_error",
                                                   "message": str(exc)}})
                return
            except Exception as exc:                         # noqa: BLE001 - before SSE headers
                self._json(502, {"error": {"type": "server_error", "message": str(exc)}})
                return
            self._sse()

            def write_event(item):
                name, payload = item
                self.wfile.write(f"event: {name}\n".encode("utf-8")
                                 + b"data: " + json.dumps(payload, ensure_ascii=False).encode("utf-8") + b"\n\n")
                self.wfile.flush()

            try:
                if first is not None:
                    write_event(first)
                for item in events:
                    write_event(item)
            except (OSError, gguf_backend.GgufBackendError):
                pass
            except GgufRequestError as exc:
                try:
                    self.wfile.write(b"event: error\n" + b"data: " + json.dumps(
                        {"type": "error", "error": {"type": "api_error", "message": str(exc)}}).encode() + b"\n\n")
                    self.wfile.flush()
                except OSError:
                    pass
            finally:
                events.close()

        def _responses(self, req: dict):
            if not req.get("stream"):
                try:
                    result = svc.complete_responses(req)
                except gguf_kind.GGUFConfigError as exc:
                    self._json(400, {"error": {"type": "invalid_request_error", "message": str(exc)}})
                    return
                self._json(200, result)
                return
            try:
                events = svc.responses_events(req)
                first = next(events, None)
            except gguf_kind.GGUFConfigError as exc:
                self._json(400, {"error": {"type": "invalid_request_error", "message": str(exc)}})
                return
            except GgufRequestError as exc:
                self._json(exc.status, {"error": {"type": "server_error" if exc.status >= 500 else "invalid_request_error",
                                                   "message": str(exc)}})
                return
            except Exception as exc:                         # noqa: BLE001 - before SSE headers
                self._json(502, {"error": {"type": "server_error", "message": str(exc)}})
                return
            self._sse()

            def write_event(item):
                name, payload = item
                self.wfile.write(f"event: {name}\n".encode("utf-8")
                                 + b"data: " + json.dumps(payload, ensure_ascii=False).encode("utf-8") + b"\n\n")
                self.wfile.flush()

            try:
                if first is not None:
                    write_event(first)
                for item in events:
                    write_event(item)
            except (OSError, gguf_backend.GgufBackendError):
                pass
            except GgufRequestError as exc:
                try:
                    self.wfile.write(b"event: error\n" + b"data: " + json.dumps(
                        {"type": "error", "error": {"type": "api_error", "message": str(exc)}}).encode() + b"\n\n")
                    self.wfile.flush()
                except OSError:
                    pass
            finally:
                events.close()

    return Handler


class GgufHTTPServer(ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True


def make_server(svc: GgufService, host: str = "127.0.0.1", port: int = 8095) -> GgufHTTPServer:
    svc.host_names = set(LOOPBACK_NAMES)
    return GgufHTTPServer((host, port), _base_handler(svc))


def run(cfg: dict, args, *, ready_path: Path | None = None, launch_attestation: str | None = None,
        lifecycle=None) -> int:
    """Serve one generic GGUF profile until stopped. Never downloads anything."""
    def notify(kind, payload):
        if lifecycle is not None:
            try:
                lifecycle(kind, payload)
            except Exception:                                # noqa: BLE001
                pass
    try:
        gguf_kind.model_path(cfg)
        gguf_kind.projector_path(cfg)
        gguf_kind.context_length(cfg)
        gguf_kind.backend(cfg)
    except gguf_kind.GGUFConfigError as exc:
        print(f"[nostroma] error: {exc}", file=sys.stderr, flush=True)
        return 6
    raw_key = args.api_key if getattr(args, "api_key", "") else cfg.get("api_key", os.environ.get("NOSTROMA_API_KEY", ""))
    try:
        service = GgufService(cfg, api_key=raw_key, launch_attestation=launch_attestation,
                              log_path=cfg.get("log"), start_timeout=cfg.get("engine_ready_s"),
                              lazy=bool(getattr(args, "lazy", False) or cfg.get("lazy_load") is True))
    except (gguf_kind.GGUFConfigError, gguf_backend.GgufBackendError) as exc:
        print(f"[nostroma] error: {exc}", file=sys.stderr, flush=True)
        return 6
    server = None
    try:
        if not service.lazy:
            service.start()
        host = getattr(args, "host", None) or cfg.get("host") or "127.0.0.1"
        port = int(getattr(args, "port", 0) or cfg.get("port") or 8095)
        server = make_server(service, host, port)
        bound_port = server.server_address[1]
        threading.Thread(target=server.serve_forever, name="nostroma-gguf-api", daemon=True).start()
        if service.api_key == "" and host not in ("127.0.0.1", "localhost", "::1"):
            print(f"[nostroma] {gguf_kind.DISPLAY_NAME}: no API key: anyone who can reach port {bound_port} can use the model.",
                  flush=True)
        print(f"[nostroma] {gguf_kind.DISPLAY_NAME}: serving {service.model} at http://{host}:{bound_port} "
              f"(model state: {'unloaded' if service.lazy else 'ready'})", flush=True)
        if ready_path is not None or lifecycle is not None:
            ready_host = f"[{host}]" if ":" in host and not host.startswith("[") else host
            record = {"schema_version": 1, "instance_id": service.instance_id, "pid": os.getpid(),
                      "api_url": f"http://{ready_host}:{bound_port}", "bound_host": host, "bound_port": bound_port,
                      "model_id": service.model, "model_state": "unloaded" if service.lazy else "ready",
                      "api_state": "ready", "created_at": time.time()}
        if ready_path is not None:
            try:
                ready_file.publish(ready_path, record)
            except OSError as exc:
                print(f"[nostroma] could not write ready file ({type(exc).__name__})", file=sys.stderr, flush=True)
                return 6
        if lifecycle is not None:
            notify("ready", record)
        try:
            while True:
                time.sleep(0.5)
        except KeyboardInterrupt:
            print("[nostroma] stopping ...", flush=True)
        return 0
    except gguf_backend.GgufBackendError as exc:
        print(f"[nostroma] error: {exc}", file=sys.stderr, flush=True)
        return 6
    except gguf_kind.GGUFConfigError as exc:
        print(f"[nostroma] error: {exc}", file=sys.stderr, flush=True)
        return 6
    finally:
        if server is not None:
            try:
                server.shutdown()
                server.server_close()
            except Exception:                                # noqa: BLE001
                pass
        service.close()
        if ready_path is not None:
            ready_file.remove_if_owned(ready_path, service.instance_id)
        if lifecycle is not None:
            notify("stopped", {"instance_id": service.instance_id, "reason": "normal", "exit_code": 0})
