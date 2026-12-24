#!/usr/bin/env python3
"""P2.3: record the Nostra1 chat template: its SHA-256, the tool form the server detects,
and a render check with jinja2 when it is installed.

  python research/tokenizer/template_check.py --out research/tokenizer/template.json
"""
from __future__ import annotations

import argparse
import hashlib
import json
import pathlib
import sys
from datetime import datetime, timezone


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--template", type=pathlib.Path, default=pathlib.Path("research/tokenizer/chat_template.jinja"))
    ap.add_argument("--out", type=pathlib.Path, default=pathlib.Path("research/tokenizer/template.json"))
    args = ap.parse_args()

    repo = pathlib.Path(__file__).resolve().parents[2]
    sys.path.insert(0, str(repo / "serve"))
    from toolformat import tool_format, thinking_tags

    source = args.template.read_text(encoding="utf-8")
    report = {
        "schema": 1,
        "task": "P2.3",
        "date": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "template": str(args.template),
        "sha256": hashlib.sha256(source.encode("utf-8")).hexdigest(),
        "bytes": len(source.encode("utf-8")),
        "tool_format": tool_format(source),
        "thinking": thinking_tags(source),
        "special_tokens_used": ["<|im_start|>", "<|im_end|>", "<tool_call>", "</tool_call>", "<tool_response>", "</tool_response>"],
    }
    try:
        import jinja2
        env = jinja2.Environment()
        tmpl = env.from_string(source)
        rendered = tmpl.render(
            messages=[{"role": "system", "content": "You are Nostra1."},
                      {"role": "user", "content": "List the files."},
                      {"role": "assistant", "content": "", "tool_calls": [
                          {"type": "function", "function": {"name": "glob", "arguments": {"pattern": "*.py"}}}]},
                      {"role": "tool", "content": "{\"ok\": true}"}],
            tools=[{"type": "function", "function": {"name": "glob", "parameters": {"type": "object"}}}],
            add_generation_prompt=True,
        )
        report["render"] = {"available": True, "chars": len(rendered),
                            "has_tool_call": "<tool_call>" in rendered, "has_generation_prompt": rendered.endswith("<|im_start|>assistant\n")}
    except Exception as error:  # jinja2 absent or render error
        report["render"] = {"available": False, "note": str(error)}
    args.out.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
