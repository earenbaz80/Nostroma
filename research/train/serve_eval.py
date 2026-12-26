"""P3.6 evaluation bridge: serve nostra1_tiny with the OpenAI-compatible endpoints the own evaluations call.

The Nostra1 engine has no server protocol yet (P3.4/P6.1), so this small script serves the reference model of
research/train/model.py (checkpoint.pt, matrices rounded to F16 as convert.py writes them, the same weights as
nostra1-tiny-f16.gguf) on CPU.  Prompt: research/tokenizer/chat_template.jinja rendered with jinja2 and tokenized
with tools/nostroma_tokenizer.py from the GGUF.  Generation: greedy, KV cache, stop at <|im_end|>, <|endoftext|>
or <|pad|>, context 4096, and a prompt longer than the context is refused with HTTP 400, never truncated (the rule
of serve/server.py).

Endpoints: GET /health, /props, /v1/models; POST /v1/chat/completions (stream true or false).
Usage: python research/train/serve_eval.py [--port 8099]
"""
from __future__ import annotations

import argparse
import json
import math
import pathlib
import random
import sys
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import jinja2
import torch
import torch.nn.functional as F
from jinja2.sandbox import ImmutableSandboxedEnvironment

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(ROOT / "tools"))
from model import apply_rope, load_checkpoint, rope_tables  # noqa: E402
import nostroma_tokenizer  # noqa: E402

MODEL_ID = "nostra1-tiny-f16"
CHECKPOINT = ROOT / "research/train/runs/tiny-cpu/checkpoint.pt"
GGUF = ROOT / "research/train/runs/tiny-cpu/nostra1-tiny-f16.gguf"
TEMPLATE = ROOT / "research/tokenizer/chat_template.jinja"
CONTEXT = 4096
STOP_IDS = frozenset((1, 2, 3))  # <|im_end|>, <|endoftext|>, <|pad|>


class Runner:
    """Greedy generation with a KV cache, the math of model.py's forward."""

    def __init__(self, model):
        self.model = model
        self.cfg = model.cfg
        self.w = model.w
        self.cos, self.sin = rope_tables(self.cfg.n_rot, self.cfg.rope_freq_base, self.cfg.context_length,
                                         "cpu", torch.float32)

    @torch.no_grad()
    def _step(self, x: torch.Tensor, pos0: int, kbuf: list, vbuf: list) -> torch.Tensor:
        cfg, w = self.cfg, self.w
        t = x.shape[0]
        rep = cfg.n_head // cfg.n_head_kv
        for i in range(cfg.n_layers):
            h = w.attn_norm[i] * (x * torch.rsqrt(x.pow(2).mean(-1, keepdim=True) + cfg.rms_eps))
            q = (h @ w.attn_q[i].T).view(t, cfg.n_head, cfg.head_dim)
            k = (h @ w.attn_k[i].T).view(t, cfg.n_head_kv, cfg.head_dim)
            v = (h @ w.attn_v[i].T).view(t, cfg.n_head_kv, cfg.head_dim)
            q = w.attn_q_norm[i] * (q * torch.rsqrt(q.pow(2).mean(-1, keepdim=True) + cfg.rms_eps))
            k = w.attn_k_norm[i] * (k * torch.rsqrt(k.pow(2).mean(-1, keepdim=True) + cfg.rms_eps))
            cos, sin = self.cos[pos0:pos0 + t], self.sin[pos0:pos0 + t]
            q = apply_rope(q.unsqueeze(0), cos, sin, cfg.n_rot).squeeze(0)
            k = apply_rope(k.unsqueeze(0), cos, sin, cfg.n_rot).squeeze(0)
            kbuf[i][:, pos0:pos0 + t, :] = k.permute(1, 0, 2)
            vbuf[i][:, pos0:pos0 + t, :] = v.permute(1, 0, 2)
            seq = pos0 + t
            kh = kbuf[i][:, :seq, :].repeat_interleave(rep, dim=0)
            vh = vbuf[i][:, :seq, :].repeat_interleave(rep, dim=0)
            scores = (q.permute(1, 0, 2) @ kh.transpose(-1, -2)) / math.sqrt(cfg.head_dim)
            if t > 1:
                mask = torch.triu(torch.full((t, seq), float("-inf")), diagonal=pos0 + 1)
                scores = scores + mask
            probs = torch.softmax(scores, dim=-1)
            o = (probs @ vh).permute(1, 0, 2).reshape(t, cfg.n_head * cfg.head_dim)
            x = x + o @ w.attn_output[i].T
            h2 = w.post_attention_norm[i] * (x * torch.rsqrt(x.pow(2).mean(-1, keepdim=True) + cfg.rms_eps))
            mlp = F.silu(h2 @ w.ffn_gate[i].T) * (h2 @ w.ffn_up[i].T)
            x = x + mlp @ w.ffn_down[i].T
        x = w.output_norm.weight * (x * torch.rsqrt(x.pow(2).mean(-1, keepdim=True) + cfg.rms_eps))
        return (x @ w.output.T)[-1]

    @torch.no_grad()
    def generate(self, prompt_ids: list[int], max_new: int) -> tuple[list[int], str]:
        cfg = self.cfg
        max_new = min(max_new, cfg.context_length - len(prompt_ids))
        kbuf = [torch.zeros(cfg.n_head_kv, cfg.context_length, cfg.head_dim) for _ in range(cfg.n_layers)]
        vbuf = [torch.zeros(cfg.n_head_kv, cfg.context_length, cfg.head_dim) for _ in range(cfg.n_layers)]
        x = self.w.token_embd[torch.tensor(prompt_ids, dtype=torch.long)]
        logits = self._step(x, 0, kbuf, vbuf)
        pos = len(prompt_ids)
        generated: list[int] = []
        while len(generated) < max_new and pos < cfg.context_length:
            nxt = int(torch.argmax(logits))
            if nxt in STOP_IDS:
                return generated, "stop"
            generated.append(nxt)
            if len(generated) >= max_new:
                return generated, "length"
            logits = self._step(self.w.token_embd[torch.tensor([nxt], dtype=torch.long)], pos, kbuf, vbuf)
            pos += 1
        return generated, "length"


def make_template() -> jinja2.Template:
    def tojson(x, ensure_ascii=False, indent=None, separators=None, sort_keys=False):
        return json.dumps(x, ensure_ascii=ensure_ascii, indent=indent, separators=separators, sort_keys=sort_keys)

    env = ImmutableSandboxedEnvironment(trim_blocks=True, lstrip_blocks=True, extensions=["jinja2.ext.loopcontrols"])
    env.filters["tojson"] = tojson
    env.filters["fromjson"] = lambda text: json.loads(text)
    return env.from_string(TEMPLATE.read_text(encoding="utf-8"))


def _text_of(content) -> str:
    if content is None:
        return ""
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "".join(part.get("text", "") for part in content if isinstance(part, dict))
    return str(content)


def normalize_messages(messages: list[dict]) -> list[dict]:
    out = []
    for message in messages:
        if not isinstance(message, dict):
            continue
        item = dict(message)
        item["content"] = _text_of(message.get("content"))
        calls = message.get("tool_calls")
        if isinstance(calls, list):
            norm_calls = []
            for call in calls:
                if not isinstance(call, dict):
                    continue
                fn = call.get("function") if isinstance(call.get("function"), dict) else call
                args = fn.get("arguments", {})
                if isinstance(args, str):
                    try:
                        args = json.loads(args)
                    except ValueError:
                        args = {}
                norm_calls.append({"function": {"name": fn.get("name", ""), "arguments": args}})
            item["tool_calls"] = norm_calls
        out.append(item)
    return out


class State:
    def __init__(self, model, runner, tokenizer, template):
        self.model = model
        self.runner = runner
        self.tok = tokenizer
        self.template = template
        self.lock = threading.Lock()


def completion(state: State, body: dict) -> tuple[int, dict | None, dict | None]:
    """Returns (http_status, completion dict with content/finish/usage, None) or (400, None, error body)."""
    messages = normalize_messages(body.get("messages") or [])
    tools = body.get("tools") or None
    if not messages:
        return 400, None, {"error": {"message": "messages is empty", "type": "invalid_request_error"}}
    try:
        prompt = state.template.render(messages=messages, tools=tools, add_generation_prompt=True,
                                       enable_thinking=False)
    except Exception as error:  # noqa: BLE001 - template error is a client error
        return 400, None, {"error": {"message": f"chat template: {error}", "type": "invalid_request_error"}}
    ids = state.tok.encode(prompt, parse_special=True)
    if len(ids) >= CONTEXT:
        return 400, None, {"error": {
            "message": (f"the prompt ({len(ids)} tokens) exceeds the context window ({CONTEXT}); "
                        "requests are never truncated"),
            "type": "invalid_request_error", "code": "context_length_exceeded"}}
    try:
        max_new = int(body.get("max_tokens") or body.get("max_completion_tokens") or 256)
    except (TypeError, ValueError):
        max_new = 256
    max_new = max(1, max_new)
    started = time.perf_counter()
    with state.lock:
        generated, finish = state.runner.generate(ids, max_new)
    elapsed = time.perf_counter() - started
    text = state.tok.decode(generated, errors="replace")
    stops = body.get("stop")
    if isinstance(stops, str):
        stops = [stops]
    if isinstance(stops, list) and stops:
        cuts = [text.find(str(s)) for s in stops if isinstance(s, str) and s]
        cuts = [c for c in cuts if c >= 0]
        if cuts:
            text = text[:min(cuts)]
            finish = "stop"
    usage = {"prompt_tokens": len(ids), "completion_tokens": len(generated),
             "total_tokens": len(ids) + len(generated)}
    print(f"request prompt={len(ids)} gen={len(generated)} finish={finish} seconds={elapsed:.2f} "
          f"tokens_per_second={len(generated) / elapsed if elapsed > 0 else 0:.1f}", flush=True)
    return 200, {"content": text, "finish": finish, "usage": usage}, None


def make_handler(state: State):
    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.0"

        def log_message(self, *_args):  # one line per request comes from completion()
            pass

        def _json(self, status: int, payload: dict) -> None:
            data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self):  # noqa: N802
            path = self.path.split("?", 1)[0]
            if path == "/health":
                self._json(200, {"status": "ok", "loaded": True, "max_context": CONTEXT})
            elif path == "/props":
                self._json(200, {
                    "model_path": str(GGUF),
                    "build_info": f"nostroma 0.1.62 nostra1_tiny eval bridge (research/train/model.py, CPU, "
                                  f"torch {torch.__version__})",
                })
            elif path == "/v1/models":
                self._json(200, {"object": "list", "data": [{
                    "id": MODEL_ID, "object": "model", "status": {"value": "loaded"},
                    "meta": {"n_ctx": CONTEXT}}]})
            else:
                self._json(404, {"error": {"message": f"unknown route {path}"}})

        def do_POST(self):  # noqa: N802
            if self.path.split("?", 1)[0] != "/v1/chat/completions":
                self._json(404, {"error": {"message": f"unknown route {self.path}"}})
                return
            try:
                length = int(self.headers.get("Content-Length") or 0)
                body = json.loads(self.rfile.read(length) or b"{}")
            except ValueError as error:
                self._json(400, {"error": {"message": f"bad JSON: {error}", "type": "invalid_request_error"}})
                return
            status, done, error = completion(state, body)
            if status != 200:
                self._json(status, error)
                return
            cid = f"chatcmpl-{uuid.uuid4().hex[:24]}"
            created = int(time.time())
            if body.get("stream"):
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream; charset=utf-8")
                self.send_header("Cache-Control", "no-cache")
                self.end_headers()

                def send(chunk: dict) -> None:
                    self.wfile.write(f"data: {json.dumps(chunk, ensure_ascii=False)}\n\n".encode("utf-8"))
                    self.wfile.flush()

                base = {"id": cid, "object": "chat.completion.chunk", "created": created, "model": MODEL_ID}
                send({**base, "choices": [{"index": 0, "delta": {"role": "assistant", "content": ""},
                                           "finish_reason": None}]})
                text = done["content"]
                for i in range(0, len(text), 200):
                    send({**base, "choices": [{"index": 0, "delta": {"content": text[i:i + 200]},
                                               "finish_reason": None}]})
                send({**base, "choices": [{"index": 0, "delta": {}, "finish_reason": done["finish"]}],
                      "usage": done["usage"]})
                self.wfile.write(b"data: [DONE]\n\n")
                self.wfile.flush()
            else:
                self._json(200, {
                    "id": cid, "object": "chat.completion", "created": created, "model": MODEL_ID,
                    "choices": [{"index": 0, "message": {"role": "assistant", "content": done["content"]},
                                 "finish_reason": done["finish"]}],
                    "usage": done["usage"],
                })
    return Handler


def self_check(model, runner: Runner) -> None:
    cases = [([0, 121, 45, 2, 999], 8)]
    rng = random.Random(0)
    cases.append(([rng.randrange(model.cfg.vocab_size) for _ in range(64)], 4))
    for prompt, gen in cases:
        ref = model.generate(prompt, gen, temperature=0.0)[len(prompt):]
        got, _ = runner.generate(prompt, gen)
        if got != ref:
            raise SystemExit(f"self-check failed: cached {got} != reference {ref}")
    print(f"self-check ok: {len(cases)} prompts, KV-cache greedy equals model.generate", flush=True)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--port", type=int, default=8099)
    ap.add_argument("--host", default="127.0.0.1")
    args = ap.parse_args()

    torch.set_grad_enabled(False)
    model, _ = load_checkpoint(CHECKPOINT)
    model.eval()
    with torch.no_grad():
        for _, p in model.w.named_parameters():
            if p.dim() >= 2:                              # the GGUF stores matrices in F16; norms stay F32
                p.copy_(p.to(torch.float16).to(torch.float32))
    tok = nostroma_tokenizer.Tokenizer.from_gguf(GGUF)
    template = make_template()
    runner = Runner(model)
    self_check(model, runner)
    state = State(model, runner, tok, template)
    httpd = ThreadingHTTPServer((args.host, args.port), make_handler(state))
    print(f"serving {MODEL_ID} on http://{args.host}:{args.port} (context {CONTEXT}, greedy, CPU)", flush=True)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
