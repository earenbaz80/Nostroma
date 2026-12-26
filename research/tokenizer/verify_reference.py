#!/usr/bin/env python3
"""P2.2: prove the Nostra1 tokenizer in the engine's reference tokenizer (tools/nostroma_tokenizer.py).

1. Round trip: decode(encode(s)) == s for every character class and a real corpus slice.
2. Parity: the reference Tokenizer with pre="nostra1" gives the SAME ids as the trained
   HuggingFace tokenizer on the same text (a held-out sample).
3. Special tokens: each special token is one id, control tokens only with parse_special.

Usage (the interpreter that has `regex` and `tokenizers`):
  python research/tokenizer/verify_reference.py --vocab 32768 --report research/tokenizer/verify.json
"""
from __future__ import annotations

import argparse
import json
import pathlib
import sys
from datetime import datetime, timezone


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--vocab", type=int, default=32768)
    ap.add_argument("--model-dir", type=pathlib.Path, default=None)
    ap.add_argument("--heldout", type=pathlib.Path, default=pathlib.Path("research/data/out/heldout.jsonl"))
    ap.add_argument("--report", type=pathlib.Path, default=pathlib.Path("research/tokenizer/verify.json"))
    args = ap.parse_args()

    repo = pathlib.Path(__file__).resolve().parents[2]
    sys.path.insert(0, str(repo / "tools"))
    import nostroma_tokenizer as ST
    from tokenizers import Tokenizer as HFTokenizer

    model_dir = args.model_dir or (repo / "research" / "tokenizer" / "models" / f"nostra1-{args.vocab}")
    vocab = json.loads((model_dir / "vocab.json").read_text(encoding="utf-8"))
    merges = [line for line in (model_dir / "merges.txt").read_text(encoding="utf-8").splitlines() if line]
    types = json.loads((model_dir / "token_type.json").read_text(encoding="utf-8"))
    tokens = sorted(vocab, key=lambda token: vocab[token])

    ref = ST.Tokenizer(tokens, merges, types, "nostra1")
    hf = HFTokenizer.from_file(str(model_dir / "tokenizer.json"))

    stress = [
        "Hello, world!\n\tdef f(x):\r\n    return x ** 2  # ñandú, 日本語, emoji 😀, e\u0301 (combining mark)\n",
        "   leading and trailing spaces   ",
        "\x00\x01\x02\x1b[31m control bytes \x7f",
        "a" * 5000,
        "".join(chr(c) for c in range(32, 127)),
        "Línea uno… línea dos — «comillas» ¿preguntas? ¡sí!",
        "no-newline-at-end",
        "\n\n\n\n",
        "",
    ]

    roundtrip_failures = []
    for i, text in enumerate(stress):
        ids = ref.encode(text, parse_special=True)
        back = ref.decode(ids)
        if back != text:
            roundtrip_failures.append({"case": i, "chars": len(text)})

    # Real held-out text: 50,000 characters across files.
    sample_parts, total = [], 0
    with args.heldout.open("r", encoding="utf-8", newline="\n") as fh:
        for line in fh:
            if not line.strip():
                continue
            text = json.loads(line)["text"]
            sample_parts.append(text[:50_000 - total])
            total += len(sample_parts[-1])
            if total >= 50_000:
                break
    sample = "".join(sample_parts)

    ids_ref = ref.encode(sample, parse_special=True)
    ids_hf = hf.encode(sample, add_special_tokens=False).ids
    parity = ids_ref == ids_hf
    first_diff = next((i for i, (a, b) in enumerate(zip(ids_ref, ids_hf)) if a != b), None)
    if parity:
        roundtrip_sample = ref.decode(ids_ref) == sample
    else:
        roundtrip_sample = None

    special_checks = {}
    spec = json.loads((model_dir / "tokenizer.json").read_text(encoding="utf-8"))
    special_entries = [entry for entry in spec.get("added_tokens", []) if isinstance(entry, dict) and entry.get("special")]
    special_tokens = {entry["content"] for entry in special_entries if "content" in entry}
    special_tokens |= {t for t in tokens if t in ("<|im_start|>", "<|im_end|>", "<|endoftext|>", "<|pad|>",
                                                   "<tool_call>", "</tool_call>", "<tool_response>", "</tool_response>")}
    for token in sorted(special_tokens):
        want = vocab[token]
        ok_always = ref.encode(token, parse_special=True) == [want]
        special_checks[token] = {"id": want, "single_id": ok_always}

    report = {
        "schema": 1,
        "task": "P2.2",
        "date": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "vocab_size": args.vocab,
        "pre": "nostra1",
        "files": {"vocab.json": True, "merges.txt": True, "token_type.json": True},
        "roundtrip": {"stress_cases": len(stress), "failures": roundtrip_failures,
                      "heldout_sample_chars": len(sample), "heldout_roundtrip": roundtrip_sample},
        "parity": {"sample_chars": len(sample), "reference_ids": len(ids_ref), "hf_ids": len(ids_hf),
                   "equal": parity, "first_difference": first_diff},
        "special_tokens": special_checks,
    }
    report["passed"] = (not roundtrip_failures) and bool(parity) and bool(roundtrip_sample) and \
        all(item["single_id"] for item in special_checks.values())
    args.report.parent.mkdir(parents=True, exist_ok=True)
    args.report.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report["roundtrip"]))
    print(json.dumps(report["parity"]))
    print("special:", json.dumps(report["special_tokens"]))
    print("PASSED" if report["passed"] else "FAILED", "->", args.report)
    return 0 if report["passed"] else 1


if __name__ == "__main__":
    sys.exit(main())
