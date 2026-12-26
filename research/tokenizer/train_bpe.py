#!/usr/bin/env python3
"""P2.1: train the Nostra1 byte-level BPE tokenizer on the Phase 1 corpus.

Trains one byte-level BPE model per vocabulary size on the TRAIN split only (the held-out
split is never read), saves vocab.json and merges.txt in the gpt2 format the packs use,
and measures tokens per character on a fixed sample against each size and, when a Qwen
tokenizer folder is given, against the existing Qwen tokenizer.

Usage:
  python research/tokenizer/train_bpe.py --sizes 16384 32768 65536 \
      --qwen-tokenizer "G:/Nostroma Models/packs/qwen4-ud-q4_k_xl/tokenizer"
"""
from __future__ import annotations

import argparse
import json
import pathlib
import sys
from datetime import datetime, timezone

from tokenizers import Tokenizer, decoders, models, pre_tokenizers, trainers

# The special tokens and their ids are fixed here; P2.2 and P2.3 use the same list.
CONTROL_TOKENS = ["<|im_start|>", "<|im_end|>", "<|endoftext|>", "<|pad|>"]      # GGUF type 3
TOOL_TOKENS = ["<tool_call>", "</tool_call>", "<tool_response>", "</tool_response>"]  # GGUF type 4
SPECIAL_TOKENS = CONTROL_TOKENS + TOOL_TOKENS
SAMPLE_CHARS = 200_000


def build_tokenizer(texts: list[str], vocab_size: int) -> Tokenizer:
    tok = Tokenizer(models.BPE())
    tok.pre_tokenizer = pre_tokenizers.ByteLevel(add_prefix_space=False)
    tok.decoder = decoders.ByteLevel()
    trainer = trainers.BpeTrainer(
        vocab_size=vocab_size,
        special_tokens=SPECIAL_TOKENS,
        initial_alphabet=pre_tokenizers.ByteLevel.alphabet(),
        min_frequency=2,
        show_progress=False,
    )
    tok.train_from_iterator(texts, trainer=trainer, length=len(texts))
    return tok


def export_gpt2_files(tok: Tokenizer, model_dir: pathlib.Path) -> dict:
    """Writes vocab.json, merges.txt and token_type.json in the format the packs use."""
    vocab = tok.get_vocab()
    tokens = sorted(vocab, key=lambda token: vocab[token])
    types = [1] * len(tokens)                     # GGUF type 1 = NORMAL
    for token in CONTROL_TOKENS:
        types[vocab[token]] = 3                   # CONTROL: matched only with parse_special
    for token in TOOL_TOKENS:
        types[vocab[token]] = 4                   # USER_DEFINED: matched always
    spec = json.loads(tok.to_str())
    raw_merges = spec["model"]["merges"]
    merges = [m if isinstance(m, str) else " ".join(m) for m in raw_merges]
    (model_dir / "vocab.json").write_text(json.dumps(vocab, ensure_ascii=False) + "\n", encoding="utf-8")
    (model_dir / "merges.txt").write_text("\n".join(merges) + "\n", encoding="utf-8")
    (model_dir / "token_type.json").write_text(json.dumps(types) + "\n", encoding="utf-8")
    return {"vocab_size": len(tokens), "merges": len(merges),
            "special_ids": {t: vocab[t] for t in SPECIAL_TOKENS}}


def load_qwen_reference(tokenizer_dir: pathlib.Path):
    """The repository's reference Tokenizer (tools/nostroma_tokenizer.py) over a pack folder."""
    repo = pathlib.Path(__file__).resolve().parents[2]
    sys.path.insert(0, str(repo / "tools"))
    import nostroma_tokenizer as nt
    vocab = json.loads((tokenizer_dir / "vocab.json").read_text(encoding="utf-8"))
    merges = [line for line in (tokenizer_dir / "merges.txt").read_text(encoding="utf-8").splitlines() if line and not line.startswith("#")]
    types = json.loads((tokenizer_dir / "token_type.json").read_text(encoding="utf-8"))
    tokens = sorted(vocab, key=lambda token: vocab[token])
    pre = "qwen4" if (tokenizer_dir / "tokenizer.json").exists() else "qwen35"
    return nt.Tokenizer(tokens, merges, types, pre)


def encode_ids(tokenizer, text: str) -> list[int]:
    out = tokenizer.encode(text)
    return out.ids if hasattr(out, "ids") else out


def measure(tokenizer, text: str) -> dict:
    ids = encode_ids(tokenizer, text)
    n = len(ids)
    chars = len(text)
    return {"chars": chars, "tokens": n, "tokens_per_char": round(n / chars, 4),
            "chars_per_token": round(chars / n, 3) if n else None}


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--corpus", type=pathlib.Path, default=pathlib.Path("research/data/out/train.jsonl"))
    ap.add_argument("--heldout", type=pathlib.Path, default=pathlib.Path("research/data/out/heldout.jsonl"))
    ap.add_argument("--out-dir", type=pathlib.Path, default=pathlib.Path("research/tokenizer/models"))
    ap.add_argument("--sizes", type=int, nargs="+", default=[16384, 32768, 65536])
    ap.add_argument("--qwen-tokenizer", type=pathlib.Path, default=None)
    ap.add_argument("--report", type=pathlib.Path, default=pathlib.Path("research/tokenizer/comparison.json"))
    ap.add_argument("--keep-all", action="store_true", help="keep every size (default: keep all sizes trained)")
    args = ap.parse_args()

    # Iterate the file object: a JSON line can hold U+2028 or U+0085, which str.splitlines would split.
    texts = []
    with args.corpus.open("r", encoding="utf-8", newline="\n") as fh:
        for line in fh:
            if line.strip():
                texts.append(json.loads(line)["text"])

    # The fixed comparison sample comes from the held-out split: it was never trained on.
    sample_parts = []
    total = 0
    with args.heldout.open("r", encoding="utf-8", newline="\n") as fh:
        for line in fh:
            if not line.strip():
                continue
            text = json.loads(line)["text"]
            sample_parts.append(text[:SAMPLE_CHARS - total])
            total += len(sample_parts[-1])
            if total >= SAMPLE_CHARS:
                break
    sample = "".join(sample_parts)

    results = {"schema": 1, "task": "P2.1", "date": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
               "train_chars": sum(len(t) for t in texts), "train_files": len(texts),
               "sample": {"source": "held-out split", "chars": len(sample)},
               "special_tokens": {"control": CONTROL_TOKENS, "tool": TOOL_TOKENS},
               "models": {}, "comparison": []}

    args.out_dir.mkdir(parents=True, exist_ok=True)
    for size in args.sizes:
        tok = build_tokenizer(texts, size)
        model_dir = args.out_dir / f"nostra1-{size}"
        model_dir.mkdir(parents=True, exist_ok=True)
        tok.save(str(model_dir / "tokenizer.json"))
        exported = export_gpt2_files(tok, model_dir)
        actual = exported["vocab_size"]
        metrics = measure(tok, sample)
        results["models"][str(size)] = {"requested_vocab": size, **exported, **metrics,
                                         "files": [str(model_dir / "vocab.json"), str(model_dir / "merges.txt"),
                                                   str(model_dir / "token_type.json"), str(model_dir / "tokenizer.json")]}
        print(f"vocab {size}: actual {actual}; sample tokens {metrics['tokens']} "
              f"({metrics['tokens_per_char']} per char, {metrics['chars_per_token']} chars per token)")

    best_size = str(args.sizes[len(args.sizes) // 2]) if len(args.sizes) > 1 else str(args.sizes[0])
    results["proposed_default"] = int(best_size)

    if args.qwen_tokenizer is not None and (args.qwen_tokenizer / "vocab.json").exists():
        qwen = load_qwen_reference(args.qwen_tokenizer)
        q_ids = qwen.encode(sample, parse_special=True)
        results["comparison"].append({"name": "Qwen4 pack tokenizer", "vocab_size": len(qwen.tokens),
                                      "chars": len(sample), "tokens": len(q_ids),
                                      "tokens_per_char": round(len(q_ids) / len(sample), 4),
                                      "chars_per_token": round(len(sample) / len(q_ids), 3)})
        print(f"qwen pack tokenizer: sample tokens {len(q_ids)} ({results['comparison'][-1]['tokens_per_char']} per char)")
    else:
        results["comparison_note"] = "no Qwen tokenizer folder given or found; the Qwen comparison was not measured"

    args.report.parent.mkdir(parents=True, exist_ok=True)
    args.report.write_text(json.dumps(results, indent=2) + "\n", encoding="utf-8")
    print(f"report: {args.report}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
