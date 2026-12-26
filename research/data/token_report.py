#!/usr/bin/env python3
"""P1.4: token counts of the P1.3 corpus with the Phase 2 tokenizer.

Counts tokens per language for the train split and the held-out split and writes
research/data/token_report.json. Token counts are measured by encoding every file; nothing is
estimated from byte size.

  python research/data/token_report.py --vocab 32768 --out research/data/token_report.json
"""
from __future__ import annotations

import argparse
import json
import pathlib
import sys
from datetime import datetime, timezone


def count_split(path: pathlib.Path, hf) -> tuple[dict, int, int]:
    by_lang: dict[str, dict] = {}
    files = chars = total_tokens = 0
    with path.open("r", encoding="utf-8", newline="\n") as fh:
        for line in fh:
            if not line.strip():
                continue
            row = json.loads(line)
            ids = hf.encode(row["text"], add_special_tokens=False).ids
            bucket = by_lang.setdefault(row["lang"], {"files": 0, "chars": 0, "tokens": 0})
            bucket["files"] += 1
            bucket["chars"] += len(row["text"])
            bucket["tokens"] += len(ids)
            files += 1
            chars += len(row["text"])
            total_tokens += len(ids)
    return by_lang, files, total_tokens, chars


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--corpus-dir", type=pathlib.Path, default=pathlib.Path("research/data/out"))
    ap.add_argument("--vocab", type=int, default=32768)
    ap.add_argument("--out", type=pathlib.Path, default=pathlib.Path("research/data/token_report.json"))
    args = ap.parse_args()

    from tokenizers import Tokenizer
    model_dir = pathlib.Path(__file__).resolve().parents[1] / "tokenizer" / "models" / f"nostra1-{args.vocab}"
    hf = Tokenizer.from_file(str(model_dir / "tokenizer.json"))

    train_by_lang, train_files, train_tokens, train_chars = count_split(args.corpus_dir / "train.jsonl", hf)
    held_by_lang, held_files, held_tokens, held_chars = count_split(args.corpus_dir / "heldout.jsonl", hf)
    total = train_tokens + held_tokens
    report = {
        "schema": 1,
        "task": "P1.4",
        "date": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "tokenizer": {"name": f"nostra1-{args.vocab}", "vocab_size": args.vocab},
        "train": {"files": train_files, "chars": train_chars, "tokens": train_tokens, "by_language": train_by_lang},
        "heldout": {"files": held_files, "chars": held_chars, "tokens": held_tokens, "by_language": held_by_lang},
        "heldout_share": {"tokens_percent": round(100.0 * held_tokens / total, 2),
                          "chars_percent": round(100.0 * held_chars / (train_chars + held_chars), 2)},
        "note": "Counts are measured by encoding every file of each split with the named tokenizer; the held-out split is never used for training.",
    }
    args.out.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(f"train: {train_files} files, {train_chars} chars, {train_tokens} tokens")
    print(f"heldout: {held_files} files, {held_chars} chars, {held_tokens} tokens ({report['heldout_share']['tokens_percent']}% of tokens)")
    print(f"report: {args.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
