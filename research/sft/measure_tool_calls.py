#!/usr/bin/env python3
"""P5.3: measure how often Nostra1-Tiny-SFT writes a parseable XML tool call.

Sends the held-out tool-use examples' user request (with the example's tool schema) to a running
serve.server and counts answers that parse as `<tool_call><function=NAME><parameter=KEY>...`.

  python research/sft/measure_tool_calls.py --base-url http://127.0.0.1:8098 \
    --model nostra1-tiny-sft --report research/sft/toolcall_report.json
"""
from __future__ import annotations

import argparse
import json
import pathlib
import re
import sys
import time
from datetime import datetime, timezone

import urllib.request

CALL = re.compile(r"<tool_call>\s*<function=([A-Za-z0-9_]+)>\s*(.*?)</function>\s*</tool_call>", re.S)
PARAM = re.compile(r"<parameter=([A-Za-z0-9_]+)>\s*(.*?)\s*</parameter>", re.S)
SYSTEM = "You are the Nostroma coding agent. Use the tools to inspect and edit files in the workspace."


def parse_call(text: str):
    m = CALL.search(text or "")
    if not m:
        return None
    params = {k: v for k, v in PARAM.findall(m.group(2))}
    return {"name": m.group(1), "arguments": params}


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--base-url", default="http://127.0.0.1:8098")
    ap.add_argument("--model", default="nostra1-tiny-sft")
    ap.add_argument("--heldout", type=pathlib.Path, default=pathlib.Path("research/sft/out/heldout.jsonl"))
    ap.add_argument("--max-output-tokens", type=int, default=192)
    ap.add_argument("--report", type=pathlib.Path, default=pathlib.Path("research/sft/toolcall_report.json"))
    args = ap.parse_args()

    rows = [json.loads(line) for line in args.heldout.read_text(encoding="utf-8").splitlines() if line.strip()]
    cases = [r for r in rows if r.get("category") == "tool-use"]
    results = []
    for row in cases:
        want = (row["tools"][0].get("function") or {}).get("name")     # each tool-use example carries only the called tool
        prompt = row["messages"][1]["content"]
        messages = [{"role": "system", "content": SYSTEM}, {"role": "user", "content": prompt}]
        body = json.dumps({"model": args.model, "messages": messages, "tools": row["tools"],
                           "temperature": 0, "max_tokens": args.max_output_tokens}).encode()
        req = urllib.request.Request(args.base_url + "/v1/chat/completions", data=body,
                                     headers={"Content-Type": "application/json"})
        t0 = time.time()
        answer, call, source = "", None, None
        try:
            with urllib.request.urlopen(req, timeout=180) as resp:
                data = json.load(resp)
            message = data["choices"][0]["message"]
            answer = message.get("content") or ""
            call = parse_call(answer)
            if call is not None:
                source = "content"
            elif message.get("tool_calls"):
                # the server parsed the XML tool call out of the answer and moved it here
                fn = (message["tool_calls"][0].get("function") or {})
                call_args = fn.get("arguments")
                if isinstance(call_args, str):
                    try:
                        call_args = json.loads(call_args)
                    except ValueError:
                        call_args = {}
                call = {"name": fn.get("name"), "arguments": call_args or {}}
                source = "tool_calls"
        except Exception as exc:  # noqa: BLE001
            results.append({"prompt": prompt, "expected_tool": want, "error": repr(exc),
                            "seconds": round(time.time() - t0, 2)})
            continue
        results.append({"prompt": prompt, "expected_tool": want,
                        "parseable": call is not None, "tool": call["name"] if call else None,
                        "tool_matches": bool(call and call["name"] == want), "source": source,
                        "answer": answer[:400], "seconds": round(time.time() - t0, 2)})
    clean = [r for r in results if "error" not in r]
    report = {
        "schema": 1, "task": "P5.3",
        "date": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "model": args.model, "source": "held-out tool-use examples, user request and tool schema only",
        "cases": len(cases), "completed": len(clean),
        "parseable": sum(1 for r in clean if r["parseable"]),
        "tool_matches": sum(1 for r in clean if r["tool_matches"]),
        "max_output_tokens": args.max_output_tokens,
        "results": results,
    }
    args.report.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(f"parseable {report['parseable']}/{report['cases']}; same tool {report['tool_matches']}/{report['cases']}; report {args.report}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
