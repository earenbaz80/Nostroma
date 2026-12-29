#!/usr/bin/env python3
"""P3.3: convert a Nostra1-Tiny checkpoint to one GGUF file of the nostra1 shape.

Writes the metadata keys, tokenizer and tensors exactly as docs/OWN_MODEL_DESIGN.md lists them:
matrices as F16 with GGUF shape [dim0, dim1] (dim0 contiguous), norm vectors as F32.

  python research/train/convert.py \
    --checkpoint research/train/runs/tiny-cpu/checkpoint.pt \
    --tokenizer-dir research/tokenizer/models/nostra1-32768 \
    --template research/tokenizer/chat_template.jinja \
    --out research/train/runs/tiny-cpu/nostra1-tiny-f16.gguf
"""
from __future__ import annotations

import argparse
import hashlib
import json
import pathlib
import sys
from datetime import datetime, timezone

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[2] / "tools"))
from model import load_checkpoint  # noqa: E402
from gguf_writer import GGUFWriter  # noqa: E402

CONTROL_IDS = {"<|im_start|>": 0, "<|im_end|>": 1, "<|endoftext|>": 2, "<|pad|>": 3}


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--checkpoint", type=pathlib.Path, default=pathlib.Path("research/train/runs/tiny-cpu/checkpoint.pt"))
    ap.add_argument("--tokenizer-dir", type=pathlib.Path, default=pathlib.Path("research/tokenizer/models/nostra1-32768"))
    ap.add_argument("--template", type=pathlib.Path, default=pathlib.Path("research/tokenizer/chat_template.jinja"))
    ap.add_argument("--out", type=pathlib.Path, default=pathlib.Path("research/train/runs/tiny-cpu/nostra1-tiny-f16.gguf"))
    ap.add_argument("--report", type=pathlib.Path, default=None)
    ap.add_argument("--quant", choices=("f16", "q8_0", "q4_0"), default="f16",
                    help="matrix type: f16 (default), q8_0 (ggml Q8_0 blocks) or q4_0 (ggml Q4_0 blocks); norms stay F32")
    args = ap.parse_args()

    model, blob = load_checkpoint(args.checkpoint, "cpu")
    cfg = model.cfg

    vocab: dict[str, int] = json.loads((args.tokenizer_dir / "vocab.json").read_text(encoding="utf-8"))
    tokens = sorted(vocab, key=lambda token: vocab[token])
    merges = [line for line in (args.tokenizer_dir / "merges.txt").read_text(encoding="utf-8").splitlines() if line]
    token_types = json.loads((args.tokenizer_dir / "token_type.json").read_text(encoding="utf-8"))
    template = args.template.read_text(encoding="utf-8")

    writer = GGUFWriter()
    # general
    writer.add("general.architecture", "nostra1")
    writer.add("general.type", "model")
    writer.add("general.name", "Nostra1-Tiny")
    file_types = {"f16": 1, "q4_0": 2, "q8_0": 7}
    tensor_type = {"f16": "F16", "q8_0": "Q8_0", "q4_0": "Q4_0"}[args.quant]
    writer.add("general.file_type", file_types[args.quant], "u32")
    writer.add("general.quantization_version", 2, "u32")
    # nostra1.*: the keys the design note lists
    writer.add("nostra1.block_count", cfg.n_layers, "u32")
    writer.add("nostra1.context_length", cfg.context_length, "u32")
    writer.add("nostra1.embedding_length", cfg.n_embd, "u32")
    writer.add("nostra1.feed_forward_length", cfg.n_ff, "u32")
    writer.add("nostra1.attention.head_count", cfg.n_head, "u32")
    writer.add("nostra1.attention.head_count_kv", cfg.n_head_kv, "u32")
    writer.add("nostra1.attention.key_length", cfg.head_dim, "u32")
    writer.add("nostra1.attention.value_length", cfg.head_dim, "u32")
    writer.add("nostra1.attention.layer_norm_rms_epsilon", float(cfg.rms_eps), "f32")
    writer.add("nostra1.rope.dimension_count", cfg.n_rot, "u32")
    writer.add("nostra1.rope.freq_base", float(cfg.rope_freq_base), "f32")
    # tokenizer (gpt2 format, the one the packs use)
    writer.add("tokenizer.ggml.model", "gpt2")
    writer.add("tokenizer.ggml.pre", "nostra1")
    writer.add("tokenizer.ggml.tokens", tokens, "array:string")
    writer.add("tokenizer.ggml.scores", [0.0] * len(tokens), "array:f32")
    writer.add("tokenizer.ggml.token_type", token_types, "array:i32")
    writer.add("tokenizer.ggml.merges", merges, "array:string")
    writer.add("tokenizer.ggml.bos_token_id", CONTROL_IDS["<|endoftext|>"], "u32")
    writer.add("tokenizer.ggml.eos_token_id", CONTROL_IDS["<|endoftext|>"], "u32")
    writer.add("tokenizer.ggml.padding_token_id", CONTROL_IDS["<|pad|>"], "u32")
    writer.add("tokenizer.chat_template", template)

    # tensors: the names and shapes of the design note
    written = []
    for name, tensor in model.w.gguf_named():
        arr = tensor.detach().to("cpu").float().numpy()
        gguf_shape = list(reversed(arr.shape))          # PyTorch [out, in] -> GGUF [in, out]
        if arr.ndim == 1:
            writer.add_f32(name, arr)                    # norms: F32, shape [dim]
            written.append({"name": name, "type": "F32", "shape": list(arr.shape)})
        elif args.quant == "f16":
            writer.add_f16(name, arr, gguf_shape)        # matrices: F16
            written.append({"name": name, "type": "F16", "shape": gguf_shape})
        elif args.quant == "q8_0":
            writer.add_q8_0(name, arr, gguf_shape)
            written.append({"name": name, "type": "Q8_0", "shape": gguf_shape})
        else:
            writer.add_q4_0(name, arr, gguf_shape)
            written.append({"name": name, "type": "Q4_0", "shape": gguf_shape})
    args.out.parent.mkdir(parents=True, exist_ok=True)
    writer.write(args.out)

    raw = args.out.read_bytes()
    report = {
        "schema": 1,
        "task": "P3.3",
        "date": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "checkpoint": str(args.checkpoint),
        "checkpoint_step": blob.get("step"),
        "out": str(args.out),
        "bytes": len(raw),
        "sha256": hashlib.sha256(raw).hexdigest(),
        "architecture": "nostra1",
        "quant": args.quant,
        "file_type": file_types[args.quant],
        "tensors": written,
        "tensor_count": len(written),
        "tokenizer": {"tokens": len(tokens), "merges": len(merges), "pre": "nostra1"},
    }
    report_path = args.report or (args.out.parent / "convert-report.json")
    report_path.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(f"wrote {args.out} ({len(raw)} bytes, {len(written)} tensors), sha256 {report['sha256']}")
    print(f"report: {report_path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
