"""Stateless OpenAI Responses translation for Other GGUF models (Phase 5.2)."""
from __future__ import annotations

import time
import uuid

from serve import gguf_kind
from serve.gguf_kind import GGUFConfigError


def _content_text(content) -> str:
    if isinstance(content, str):
        return content
    if content is None:
        return ""
    if not isinstance(content, list):
        raise GGUFConfigError("content must be a string or a list of content parts")
    parts = []
    for part in content:
        if isinstance(part, str):
            parts.append(part)
            continue
        if not isinstance(part, dict):
            continue
        kind = str(part.get("type") or "").lower()
        if kind in ("input_text", "output_text", "text"):
            parts.append(str(part.get("text") or ""))
        elif kind in ("input_audio", "audio"):
            raise GGUFConfigError("audio input is not supported for Other GGUF models in this version")
        elif kind in ("input_image", "image_url", "image", "input_file"):
            raise GGUFConfigError("images are not supported for Other GGUF models in this version")
        elif kind == "refusal":
            parts.append(str(part.get("refusal") or ""))
        else:
            raise GGUFConfigError(f"unsupported Responses content part {kind!r} for Other GGUF models in this version")
    return "".join(parts)


def _message_content(content, *, vision: bool, role: str):
    if isinstance(content, str):
        return content
    if content is None:
        return ""
    if not isinstance(content, list):
        raise GGUFConfigError("content must be a string or a list of content parts")
    parts, texts = [], []
    has_image = False
    for part in content:
        if isinstance(part, str):
            texts.append(part)
            parts.append({"type": "text", "text": part})
            continue
        if not isinstance(part, dict):
            continue
        kind = str(part.get("type") or "").lower()
        if kind in ("input_text", "output_text", "text"):
            text = str(part.get("text") or "")
            texts.append(text)
            parts.append({"type": "text", "text": text})
        elif kind in ("input_audio", "audio"):
            raise GGUFConfigError("audio input is not supported for Other GGUF models in this version")
        elif kind in ("input_image", "image_url", "image"):
            if not vision:
                raise GGUFConfigError(gguf_kind._NO_VISION_IMAGES)
            if role != "user":
                raise GGUFConfigError("images are only supported in user messages for Other GGUF models")
            url = gguf_kind.responses_image_url(part)
            has_image = True
            parts.append({"type": "image_url", "image_url": {"url": url}})
        elif kind == "input_file":
            raise GGUFConfigError("images are not supported for Other GGUF models in this version")
        elif kind == "refusal":
            text = str(part.get("refusal") or "")
            texts.append(text)
            parts.append({"type": "text", "text": text})
        else:
            raise GGUFConfigError(f"unsupported Responses content part {kind!r} for Other GGUF models in this version")
    return parts if has_image else "".join(texts)


def responses_to_openai(req: dict, *, vision: bool = False) -> dict:
    """Translate a stateless OpenAI Responses request to a chat completions body."""
    gguf_kind.refuse("/v1/responses", req, vision=vision)
    messages: list[dict] = []
    instructions = req.get("instructions")
    if instructions:
        messages.append({"role": "system", "content": _content_text(instructions)})
    raw = req.get("input")
    if isinstance(raw, str):
        messages.append({"role": "user", "content": raw})
    elif isinstance(raw, list):
        for item in raw:
            if isinstance(item, str):
                messages.append({"role": "user", "content": item})
                continue
            if not isinstance(item, dict):
                raise GGUFConfigError("every Responses input item must be an object or a string")
            kind = str(item.get("type") or "message")
            if kind == "message":
                role = str(item.get("role") or "user")
                if role not in ("user", "assistant", "system", "developer"):
                    raise GGUFConfigError(f"unsupported Responses message role {role!r}")
                if role == "developer":
                    role = "system"
                messages.append({"role": role, "content": _message_content(item.get("content"), vision=vision, role=role)})
            elif kind == "function_call_output":
                output = item.get("output")
                messages.append({"role": "tool", "tool_call_id": str(item.get("call_id") or ""),
                                 "content": output if isinstance(output, str) else _content_text(output)})
            elif kind == "function_call":
                call = {"id": str(item.get("call_id") or item.get("id") or "call_0"), "type": "function",
                        "function": {"name": str(item.get("name") or ""),
                                     "arguments": str(item.get("arguments") or "{}")}}
                if messages and messages[-1].get("role") == "assistant" and isinstance(messages[-1].get("tool_calls"), list):
                    messages[-1]["tool_calls"].append(call)
                else:
                    messages.append({"role": "assistant", "content": "", "tool_calls": [call]})
            elif kind == "reasoning":
                continue
            else:
                raise GGUFConfigError(f"unsupported Responses input item {kind!r} for Other GGUF models in this version")
    elif raw is not None:
        raise GGUFConfigError("input must be a string or a list of items")
    if not messages:
        raise GGUFConfigError("input must contain at least one message or item")
    body: dict = {"messages": messages, "stream": bool(req.get("stream"))}
    if isinstance(req.get("model"), str) and req["model"].strip():
        body["model"] = req["model"].strip()
    if req.get("max_output_tokens") is not None:
        body["max_tokens"] = req["max_output_tokens"]
    for key in ("temperature", "top_p", "parallel_tool_calls"):
        if req.get(key) is not None:
            body[key] = req[key]
    if isinstance(req.get("reasoning"), dict) and req["reasoning"].get("effort"):
        body["reasoning_effort"] = req["reasoning"]["effort"]
    tools = []
    for tool in req.get("tools") or []:
        if not isinstance(tool, dict):
            continue
        if str(tool.get("type") or "") != "function":
            raise GGUFConfigError("only function tools are supported for Other GGUF models in this version")
        fn = tool.get("function") if isinstance(tool.get("function"), dict) else tool
        tools.append({"type": "function", "function": {
            "name": str(fn.get("name") or ""), "description": str(fn.get("description") or ""),
            "parameters": fn.get("parameters") or {"type": "object", "properties": {}}}})
    if tools:
        body["tools"] = tools
    return body


def responses_from_chat(result: dict, model: str, *, response_id: str | None = None) -> dict:
    """Build a stateless Response object from a chat completion result."""
    rid = response_id or "resp_" + uuid.uuid4().hex[:24]
    choices = result.get("choices") if isinstance(result.get("choices"), list) else []
    choice = choices[0] if choices and isinstance(choices[0], dict) else {}
    msg = choice.get("message") if isinstance(choice.get("message"), dict) else {}
    output = []
    text = msg.get("content")
    if isinstance(text, str) and text:
        output.append({"id": "msg_" + rid[-16:], "type": "message", "status": "completed", "role": "assistant",
                       "content": [{"type": "output_text", "text": text, "annotations": []}]})
    reasoning = msg.get("reasoning_content") or msg.get("reasoning")
    if isinstance(reasoning, str) and reasoning:
        output.append({"id": "rs_" + rid[-16:], "type": "reasoning", "status": "completed",
                       "summary": [{"type": "summary_text", "text": reasoning}]})
    for i, call in enumerate(msg.get("tool_calls") or []):
        if not isinstance(call, dict):
            continue
        fn = call.get("function") if isinstance(call.get("function"), dict) else {}
        output.append({"id": str(call.get("id") or f"fc_{rid[-12:]}_{i}"), "type": "function_call",
                       "status": "completed", "call_id": str(call.get("id") or f"call_{rid[-12:]}_{i}"),
                       "name": str(fn.get("name") or ""), "arguments": str(fn.get("arguments") or "{}")})
    if not output:
        output.append({"id": "msg_" + rid[-16:], "type": "message", "status": "completed", "role": "assistant",
                       "content": [{"type": "output_text", "text": "", "annotations": []}]})
    usage_in = (result.get("usage") or {}).get("prompt_tokens")
    usage_out = (result.get("usage") or {}).get("completion_tokens")
    usage = {"input_tokens": usage_in if isinstance(usage_in, int) else None,
             "output_tokens": usage_out if isinstance(usage_out, int) else None}
    if usage_in is not None or usage_out is not None:
        usage["total_tokens"] = (usage_in or 0) + (usage_out or 0)
    else:
        usage["total_tokens"] = None
    return {"id": rid, "object": "response", "created_at": int(time.time()), "status": "completed",
            "model": model, "output": output, "usage": usage, "error": None, "incomplete_details": None}
