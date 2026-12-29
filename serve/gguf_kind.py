"""Engine kind adapter for Other GGUF models (`arch: "gguf"`, component `nostroma-gguf`).

Recognizes a generic GGUF run config, resolves ONLY the signed generic
component, builds the llama-server argument list and refuses v1-unsupported
request features with one plain sentence. Existing engines never come here.
"""
from __future__ import annotations

import json
import os
import re
from pathlib import Path

from nostroma_control import engine_component as ec
from nostroma_control import gguf_engine, user_args

ARCH = "gguf"
DISPLAY_NAME = "Otros modelos GGUF"
REFERENCE = "component:nostroma-gguf"
BACKENDS = ("cuda", "cpu", "hip", "metal", "sycl")

#: Flags this adapter owns; extra/user flags may not override them.
OWNED_FLAGS = frozenset({
    "--model", "-m", "--host", "--port", "--api-key", "--alias", "--jinja", "--metrics",
    "-np", "--parallel", "--ctx-size", "-c", "--n-gpu-layers", "-ngl",
    "--mmproj", "-mm", "--mmproj-url", "-mmu", "--mmproj-auto", "--no-mmproj", "--no-mmproj-auto",
    "--mmproj-offload", "--no-mmproj-offload", "--mmproj-device", "-mmdev",
})
_TWO_VALUE_FLAGS = frozenset({
    "--model", "-m", "--host", "--port", "--api-key", "--alias", "-np", "--parallel",
    "--ctx-size", "-c", "--n-gpu-layers", "-ngl", "--cache-type-k", "--cache-type-v",
    "--reasoning-format", "--chat-template", "--chat-template-file",
    "--mmproj", "-mm", "--mmproj-url", "-mmu", "--mmproj-device", "-mmdev",
})
_IMAGE_TYPES = frozenset({"image", "image_url", "input_image", "image_file"})
_DATA_IMAGE = re.compile(r"^data:image/[A-Za-z0-9.+-]+;base64,([A-Za-z0-9+/=\s]+)\Z")
_NO_VISION_IMAGES = ("images are not supported for Other GGUF models without a loaded vision projector (mmproj)")


class GGUFConfigError(ValueError):
    """A generic run config or request that cannot be served as asked."""


def is_gguf(cfg: dict | None) -> bool:
    return isinstance(cfg, dict) and str(cfg.get("arch") or "").strip().lower() == ARCH


def model_path(cfg: dict) -> Path:
    value = cfg.get("model_path") or cfg.get("tokenizer")
    if not value:
        args = [str(x) for x in cfg.get("args") or []]
        for flag in ("--model", "-m"):
            if flag in args and args.index(flag) + 1 < len(args):
                value = args[args.index(flag) + 1]
                break
    if not isinstance(value, str) or not value.strip():
        raise GGUFConfigError("the Other GGUF model has no model_path in its run config")
    path = Path(value)
    if not path.is_file():
        raise GGUFConfigError(f"the model file does not exist: {path}")
    if path.suffix.lower() != ".gguf":
        raise GGUFConfigError(f"not a GGUF model file: {path.name}")
    return path


def projector_path(cfg: dict) -> Path | None:
    value = cfg.get("mmproj")
    if value is None or value == "":
        return None
    if not isinstance(value, str) or not value.strip() or "\0" in value or len(value) > 4096:
        raise GGUFConfigError("the Other GGUF projector path (mmproj) is invalid")
    path = Path(value.strip())
    if not path.is_absolute():
        raise GGUFConfigError("the Other GGUF projector path (mmproj) must be absolute")
    if path.suffix.lower() != ".gguf":
        raise GGUFConfigError(f"not a GGUF projector file: {path.name}")
    if not path.is_file():
        raise GGUFConfigError(f"the vision projector file does not exist: {path}")
    return path


def backend(cfg: dict) -> str:
    value = str(cfg.get("backend") or "cpu").strip().lower()
    if value not in BACKENDS:
        raise GGUFConfigError(f"unsupported backend {value!r} for Other GGUF models")
    return value


def context_length(cfg: dict) -> int:
    value = cfg.get("context_length")
    if isinstance(value, bool) or not isinstance(value, int) or not 1 <= value <= 16_777_216:
        raise GGUFConfigError("context_length must be a whole number between 1 and 16777216")
    return value


def gpu_layers(cfg: dict, chosen_backend: str) -> int:
    value = cfg.get("gpu_layers")
    if value is None:
        return 0 if chosen_backend == "cpu" else 99
    if isinstance(value, bool) or not isinstance(value, int) or not 0 <= value <= 100_000:
        raise GGUFConfigError("gpu_layers must be a whole number between 0 and 100000")
    if chosen_backend == "cpu" and value != 0:
        raise GGUFConfigError("CPU inference needs gpu_layers 0")
    return value


def resolve_engine(cfg: dict):
    """Resolve the signed install of `component:nostroma-gguf`; never PATH or another component."""
    exe = str(cfg.get("exe") or "").strip()
    if exe != REFERENCE:
        raise GGUFConfigError("Other GGUF models only start the signed nostroma-gguf component; "
                              "an external or edited engine path is refused")
    try:
        return gguf_engine.find(backend=backend(cfg), full=True, version=cfg.get("engine_version") or None)
    except ec.EngineMissing as exc:
        raise GGUFConfigError(str(exc)) from None


def _strip_owned(args: list[str]) -> list[str]:
    out, i = [], 0
    while i < len(args):
        item = args[i]
        if item in OWNED_FLAGS:
            i += 1
            if item in _TWO_VALUE_FLAGS and i < len(args) and not str(args[i]).startswith("-"):
                i += 1
            continue
        out.append(item)
        i += 1
    return out


def extra_args(cfg: dict) -> list[str]:
    args = [str(x) for x in (cfg.get("args") or [])]
    mine = user_args.capture(cfg)
    if mine:
        args = user_args.merge(args, mine)
    return _strip_owned(args)


def build_args(cfg: dict, exe: str, *, port: int, api_key: str) -> list[str]:
    """The complete llama-server command line: loopback only, one slot, metrics, template and user flags."""
    chosen = backend(cfg)
    model = model_path(cfg)
    context = context_length(cfg)
    layers = gpu_layers(cfg, chosen)
    name = str(cfg.get("model_name") or model.stem)
    args = [
        str(exe), "--model", str(model), "--host", "127.0.0.1", "--port", str(int(port)),
        "--api-key", str(api_key), "--alias", name, "--jinja", "--metrics", "-np", "1",
        "--ctx-size", str(context), "--n-gpu-layers", str(layers),
    ]
    threads = cfg.get("threads")
    if isinstance(threads, int) and not isinstance(threads, bool) and threads > 0:
        args += ["--threads", str(threads)]
    for key, flag in (("cache_type_k", "--cache-type-k"), ("cache_type_v", "--cache-type-v")):
        value = cfg.get(key)
        if isinstance(value, str) and value.strip():
            args += [flag, value.strip()]
    projector = projector_path(cfg)
    if projector is not None:
        args += ["--mmproj", str(projector)]
    args += extra_args(cfg)
    return args


def _image_data_url(url: str) -> str:
    if not isinstance(url, str) or not url.strip().startswith("data:image/"):
        raise GGUFConfigError("images must be sent as base64 data URLs (data:image/...;base64,...) for Other GGUF models")
    value = url.strip()
    if not _DATA_IMAGE.fullmatch(value) or not _DATA_IMAGE.fullmatch(value).group(1).strip():
        raise GGUFConfigError("images must be sent as base64 data URLs (data:image/...;base64,...) for Other GGUF models")
    return value


def openai_image_url(block: dict) -> str:
    value = block.get("image_url")
    url = value.get("url") if isinstance(value, dict) else value
    if not isinstance(url, str) or not url.strip():
        raise GGUFConfigError("each image_url part needs an image_url.url value")
    return _image_data_url(url)


def responses_image_url(block: dict) -> str:
    value = block.get("image_url")
    if isinstance(value, dict):
        value = value.get("url")
    if not isinstance(value, str):
        value = block.get("url")
    if not isinstance(value, str) or not value.strip():
        raise GGUFConfigError("each input_image part needs an image_url data URL")
    return _image_data_url(value)


def anthropic_image_url(block: dict) -> str:
    source = block.get("source")
    if not isinstance(source, dict) or str(source.get("type") or "").lower() != "base64":
        raise GGUFConfigError("Anthropic image blocks must use base64 image data for Other GGUF models")
    media = source.get("media_type")
    data = source.get("data")
    if not isinstance(media, str) or not re.fullmatch(r"image/[A-Za-z0-9.+-]+", media.strip(), re.IGNORECASE):
        raise GGUFConfigError("Anthropic image blocks need an image media_type")
    if not isinstance(data, str) or not data.strip():
        raise GGUFConfigError("Anthropic image blocks need base64 image data")
    return _image_data_url(f"data:{media.strip()};base64,{data.strip()}")


def refuse(path: str, req: dict, *, vision: bool = False) -> None:
    """Refuse v1-unsupported request features before anything is sent to llama-server."""
    if not isinstance(req, dict):
        raise GGUFConfigError("the request body must be a JSON object")
    if path in ("/v1/embeddings", "/v1/embeddings/models",
                "/v1/rerank", "/v1/reranking", "/v1/audio/transcriptions", "/v1/audio/translations"):
        raise GGUFConfigError(f"{path} is not supported for Other GGUF models in this version")
    if path == "/v1/responses":
        for key in ("previous_response_id", "conversation", "prompt"):
            if req.get(key):
                raise GGUFConfigError(f"stateful Responses ({key}) is not supported for Other GGUF models; send a stateless request without {key}")
        if req.get("background") is True or req.get("store") is True:
            raise GGUFConfigError("stateful Responses (store/background) is not supported for Other GGUF models in this version")
        text = req.get("text")
        if isinstance(text, dict) and text.get("format") and (text["format"].get("type") not in (None, "text")):
            raise GGUFConfigError("structured output (text.format / JSON schema) is not supported for Other GGUF models in this version")
    if req.get("response_format"):
        raise GGUFConfigError("structured output (response_format / JSON schema) is not supported for "
                              "Other GGUF models in this version")
    n = req.get("n")
    if n is not None and (isinstance(n, bool) or not isinstance(n, int) or n != 1):
        raise GGUFConfigError("more than one choice per request is not supported for Other GGUF models in this version")
    messages = req.get("messages")
    if isinstance(messages, list):
        for message in messages:
            if not isinstance(message, dict):
                continue
            role = str(message.get("role") or "").lower()
            content = message.get("content")
            if isinstance(content, list):
                for block in content:
                    if not isinstance(block, dict):
                        continue
                    kind = str(block.get("type") or "").lower()
                    if kind in _IMAGE_TYPES:
                        if not vision:
                            raise GGUFConfigError(_NO_VISION_IMAGES)
                        if role == "assistant":
                            raise GGUFConfigError("images are only supported in user messages for Other GGUF models")
                        if path == "/v1/messages/count_tokens":
                            raise GGUFConfigError("counting image tokens is not supported for Other GGUF models in this version")
                        if path == "/v1/chat/completions":
                            if kind != "image_url":
                                raise GGUFConfigError(f"image content part {kind!r} is not supported in OpenAI chat requests for Other GGUF models")
                            openai_image_url(block)
                        elif path == "/v1/messages":
                            if kind != "image":
                                raise GGUFConfigError(f"image content part {kind!r} is not supported in Anthropic requests for Other GGUF models")
                            anthropic_image_url(block)
                        elif path == "/v1/responses":
                            if kind not in ("input_image", "image_url"):
                                raise GGUFConfigError(f"image content part {kind!r} is not supported in Responses requests for Other GGUF models")
                            responses_image_url(block)
                    if kind in ("audio", "input_audio"):
                        raise GGUFConfigError("audio input is not supported for Other GGUF models in this version")
    if req.get("nostroma_mcp") or req.get("mcp_servers"):
        raise GGUFConfigError("server-side MCP tools are not supported for Other GGUF models in this version")


def _content_text(content) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts = []
        for block in content:
            if isinstance(block, dict) and str(block.get("type")) == "text":
                parts.append(str(block.get("text") or ""))
        return "".join(parts)
    if content is None:
        return ""
    return str(content)


def anthropic_to_openai(req: dict, *, vision: bool = False) -> dict:
    """Translate an Anthropic Messages request to llama.cpp's OpenAI chat completions body."""
    refuse("/v1/messages", req, vision=vision)
    messages: list[dict] = []
    system = req.get("system")
    if system:
        text = _content_text(system)
        if text:
            messages.append({"role": "system", "content": text})
    raw_messages = req.get("messages")
    if not isinstance(raw_messages, list) or not raw_messages:
        raise GGUFConfigError("messages must be a non-empty list")
    for message in raw_messages:
        if not isinstance(message, dict):
            raise GGUFConfigError("every message must be an object")
        role = str(message.get("role") or "user")
        if role not in ("user", "assistant"):
            raise GGUFConfigError(f"unsupported message role {role!r}")
        content = message.get("content")
        if isinstance(content, str):
            messages.append({"role": role, "content": content})
            continue
        if content is None:
            content = []
        if not isinstance(content, list):
            raise GGUFConfigError("message content must be a string or a list of content blocks")
        if role == "assistant":
            texts, thinking, calls = [], [], []
            for block in content:
                if not isinstance(block, dict):
                    continue
                kind = str(block.get("type") or "")
                if kind == "text":
                    texts.append(str(block.get("text") or ""))
                elif kind == "image":
                    raise GGUFConfigError("images are only supported in user messages for Other GGUF models")
                elif kind == "thinking":
                    thinking.append(str(block.get("thinking") or ""))
                elif kind == "tool_use":
                    calls.append({
                        "id": str(block.get("id") or f"call_{len(calls)}"), "type": "function",
                        "function": {"name": str(block.get("name") or ""),
                                     "arguments": json.dumps(block.get("input") or {}, ensure_ascii=False)},
                    })
            item: dict = {"role": "assistant", "content": "".join(texts)}
            if thinking and not texts:
                item["reasoning_content"] = "".join(thinking)
            if calls:
                item["tool_calls"] = calls
            messages.append(item)
        else:
            text_parts, content_parts, tool_messages = [], [], []
            has_image = False
            for block in content:
                if not isinstance(block, dict):
                    continue
                kind = str(block.get("type") or "")
                if kind == "text":
                    text = str(block.get("text") or "")
                    text_parts.append(text)
                    content_parts.append({"type": "text", "text": text})
                elif kind == "image":
                    has_image = True
                    content_parts.append({"type": "image_url",
                                          "image_url": {"url": anthropic_image_url(block)}})
                elif kind == "tool_result":
                    body = block.get("content")
                    if isinstance(body, list):
                        body = "".join(_content_text([part]) for part in body)
                    tool_messages.append({"role": "tool", "tool_call_id": str(block.get("tool_use_id") or ""),
                                          "content": _content_text(body)})
            messages.extend(tool_messages)
            if has_image:
                messages.append({"role": "user", "content": content_parts})
            elif text_parts:
                messages.append({"role": "user", "content": "".join(text_parts)})
            elif not tool_messages:
                messages.append({"role": "user", "content": ""})
    out: dict = {"model": req.get("model") or "", "messages": messages, "stream": bool(req.get("stream"))}
    if isinstance(req.get("max_tokens"), int) and not isinstance(req.get("max_tokens"), bool):
        out["max_tokens"] = req["max_tokens"]
    for key in ("temperature", "top_p", "top_k"):
        if key in req and req[key] is not None:
            out[key] = req[key]
    if req.get("stop_sequences"):
        out["stop"] = list(req["stop_sequences"])
    tools = req.get("tools")
    if isinstance(tools, list) and tools:
        out["tools"] = [{"type": "function", "function": {"name": t.get("name"), "description": t.get("description", ""),
                                                           "parameters": t.get("input_schema") or {"type": "object", "properties": {}}}}
                        for t in tools if isinstance(t, dict)]
    choice = req.get("tool_choice")
    if isinstance(choice, dict):
        kind = choice.get("type")
        if kind == "auto":
            out["tool_choice"] = "auto"
        elif kind == "any":
            out["tool_choice"] = "required"
        elif kind == "none":
            out["tool_choice"] = "none"
        elif kind == "tool" and choice.get("name"):
            out["tool_choice"] = {"type": "function", "function": {"name": choice["name"]}}
    if req.get("stream"):
        out["stream_options"] = {"include_usage": True}
    return out


def stop_reason_anthropic(reason) -> str:
    value = str(reason or "").lower()
    return {"length": "max_tokens", "max_tokens": "max_tokens", "tool_calls": "tool_use",
            "tool_use": "tool_use", "stop": "end_turn"}.get(value, "end_turn")


def openai_to_anthropic(result: dict, model: str, *, measured: dict | None = None) -> dict:
    """Translate a non-streamed llama.cpp chat completion to an Anthropic Message."""
    choices = result.get("choices") if isinstance(result, dict) else None
    choice = choices[0] if isinstance(choices, list) and choices and isinstance(choices[0], dict) else {}
    message = choice.get("message") if isinstance(choice.get("message"), dict) else {}
    content: list[dict] = []
    reasoning = message.get("reasoning_content") or message.get("reasoning")
    if isinstance(reasoning, str) and reasoning:
        content.append({"type": "thinking", "thinking": reasoning})
    text = message.get("content")
    if isinstance(text, list):
        text = _content_text(text)
    if isinstance(text, str) and text:
        content.append({"type": "text", "text": text})
    for call in message.get("tool_calls") or []:
        if not isinstance(call, dict):
            continue
        fn = call.get("function") if isinstance(call.get("function"), dict) else {}
        raw = fn.get("arguments")
        try:
            arguments = json.loads(raw) if isinstance(raw, str) and raw.strip() else (raw if isinstance(raw, dict) else {})
        except ValueError:
            arguments = {}
        content.append({"type": "tool_use", "id": str(call.get("id") or ""), "name": str(fn.get("name") or ""),
                        "input": arguments})
    usage = result.get("usage") if isinstance(result.get("usage"), dict) else {}
    prompt_tokens = usage.get("prompt_tokens")
    completion_tokens = usage.get("completion_tokens")
    if measured:
        if prompt_tokens is None:
            prompt_tokens = measured.get("prompt_tokens")
        if completion_tokens is None:
            completion_tokens = measured.get("output_tokens")
    return {
        "id": "msg_" + str(result.get("id") or "gguf").replace("chatcmpl-", ""),
        "type": "message", "role": "assistant", "model": model,
        "content": content,
        "stop_reason": stop_reason_anthropic(choice.get("finish_reason")),
        "stop_sequence": None,
        "usage": {"input_tokens": prompt_tokens if isinstance(prompt_tokens, int) else 0,
                  "output_tokens": completion_tokens if isinstance(completion_tokens, int) else 0},
    }
