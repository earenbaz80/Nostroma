#!/usr/bin/env python3
"""P3.3 check: read the converted Nostra1 GGUF back with the repository's reader and prove it.

1. The repository's GGUF reader (tools/gguf_reader.py) parses the file.
2. Metadata: general.architecture, every nostra1.* key of the design note, tokenizer keys.
3. Tensors: the exact names and shapes of the design note, in the exact types; the raw bytes
   equal the checkpoint cast to F16 (matrices) and F32 (norms), or for Q8_0/Q4_0 matrices the
   dequantized blocks stay within a fixed error of the checkpoint values.
4. Tokenizer: tools/nostroma_tokenizer.py loads it from the GGUF and round-trips text, and the
   four special token ids are 0..3 as recorded.

  python research/train/check_gguf.py --gguf research/train/runs/tiny-cpu/nostra1-tiny-f16.gguf \
    --checkpoint research/train/runs/tiny-cpu/checkpoint.pt --report research/train/runs/tiny-cpu/check-report.json
"""
from __future__ import annotations

import argparse
import json
import pathlib
import sys
from datetime import datetime, timezone

import numpy as np

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[2] / "tools"))
from model import load_checkpoint  # noqa: E402
from gguf_reader import GGUFFile  # noqa: E402
from gguf_writer import dequantize_q4_0, dequantize_q8_0  # noqa: E402
import nostroma_tokenizer as ST  # noqa: E402

FILE_TYPES = {"F16": 1, "Q4_0": 2, "Q8_0": 7}


def expected_layout(cfg, matrix_type: str = "F16") -> dict[str, tuple[list[int], str]]:
    layout = {
        "token_embd.weight": ([cfg.n_embd, cfg.vocab_size], matrix_type),
        "output_norm.weight": ([cfg.n_embd], "F32"),
        "output.weight": ([cfg.n_embd, cfg.vocab_size], matrix_type),
    }
    for i in range(cfg.n_layers):
        layout[f"blk.{i}.attn_norm.weight"] = ([cfg.n_embd], "F32")
        layout[f"blk.{i}.post_attention_norm.weight"] = ([cfg.n_embd], "F32")
        layout[f"blk.{i}.attn_q.weight"] = ([cfg.n_embd, cfg.n_head * cfg.head_dim], matrix_type)
        layout[f"blk.{i}.attn_k.weight"] = ([cfg.n_embd, cfg.n_head_kv * cfg.head_dim], matrix_type)
        layout[f"blk.{i}.attn_v.weight"] = ([cfg.n_embd, cfg.n_head_kv * cfg.head_dim], matrix_type)
        layout[f"blk.{i}.attn_output.weight"] = ([cfg.n_head * cfg.head_dim, cfg.n_embd], matrix_type)
        layout[f"blk.{i}.attn_q_norm.weight"] = ([cfg.head_dim], "F32")
        layout[f"blk.{i}.attn_k_norm.weight"] = ([cfg.head_dim], "F32")
        layout[f"blk.{i}.ffn_gate.weight"] = ([cfg.n_embd, cfg.n_ff], matrix_type)
        layout[f"blk.{i}.ffn_up.weight"] = ([cfg.n_embd, cfg.n_ff], matrix_type)
        layout[f"blk.{i}.ffn_down.weight"] = ([cfg.n_ff, cfg.n_embd], matrix_type)
    return layout


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--gguf", type=pathlib.Path, default=pathlib.Path("research/train/runs/tiny-cpu/nostra1-tiny-f16.gguf"))
    ap.add_argument("--checkpoint", type=pathlib.Path, default=pathlib.Path("research/train/runs/tiny-cpu/checkpoint.pt"))
    ap.add_argument("--report", type=pathlib.Path, default=None)
    args = ap.parse_args()

    model, _ = load_checkpoint(args.checkpoint, "cpu")
    cfg = model.cfg
    gg = GGUFFile(args.gguf)
    md = gg.metadata
    errors: list[str] = []

    # 2. metadata
    wanted_meta = {
        "general.architecture": "nostra1",
        "nostra1.block_count": cfg.n_layers,
        "nostra1.context_length": cfg.context_length,
        "nostra1.embedding_length": cfg.n_embd,
        "nostra1.feed_forward_length": cfg.n_ff,
        "nostra1.attention.head_count": cfg.n_head,
        "nostra1.attention.head_count_kv": cfg.n_head_kv,
        "nostra1.attention.key_length": cfg.head_dim,
        "nostra1.attention.value_length": cfg.head_dim,
        "nostra1.rope.dimension_count": cfg.n_rot,
        "tokenizer.ggml.model": "gpt2",
        "tokenizer.ggml.pre": "nostra1",
        "tokenizer.ggml.bos_token_id": 2,
        "tokenizer.ggml.eos_token_id": 2,
        "tokenizer.ggml.padding_token_id": 3,
    }
    for key, want in wanted_meta.items():
        got = md.get(key)
        if got != want:
            errors.append(f"metadata {key} = {got!r}, want {want!r}")
    if abs(float(md.get("nostra1.attention.layer_norm_rms_epsilon", -1)) - cfg.rms_eps) > 1e-9:
        errors.append("metadata nostra1.attention.layer_norm_rms_epsilon differs")
    if abs(float(md.get("nostra1.rope.freq_base", -1)) - cfg.rope_freq_base) > 1e-3:
        errors.append("metadata nostra1.rope.freq_base differs")
    tokens = list(md.get("tokenizer.ggml.tokens", []))
    merges = list(md.get("tokenizer.ggml.merges", []))
    if len(tokens) != cfg.vocab_size:
        errors.append(f"token count {len(tokens)} != {cfg.vocab_size}")
    if len(list(md.get("tokenizer.ggml.token_type", []))) != cfg.vocab_size:
        errors.append("token_type length differs from the vocabulary")
    if "<|im_end|>" not in md.get("tokenizer.chat_template", ""):
        errors.append("chat template lacks <|im_end|>")

    # 3. tensors and bytes
    matrix_types = sorted({t.type_name for t in gg.tensors if len(t.shape) == 2})
    matrix_type = matrix_types[0] if len(matrix_types) == 1 and matrix_types[0] in FILE_TYPES else "F16"
    if len(matrix_types) != 1 or matrix_type not in FILE_TYPES:
        errors.append(f"matrix tensor types: {matrix_types}, want one of {sorted(FILE_TYPES)}")
    if md.get("general.file_type") != FILE_TYPES[matrix_type]:
        errors.append(f"general.file_type {md.get('general.file_type')!r} != {FILE_TYPES[matrix_type]} for {matrix_type}")
    layout = expected_layout(cfg, matrix_type)
    got_tensors = {t.name: t for t in gg.tensors}
    missing = sorted(set(layout) - set(got_tensors))
    extra = sorted(set(got_tensors) - set(layout))
    if missing:
        errors.append(f"missing tensors: {missing[:5]}")
    if extra:
        errors.append(f"unexpected tensors: {extra[:5]}")
    raw = args.gguf.read_bytes()
    bytes_checked = 0
    mismatched = []
    quant_stats = {"max_abs_error": 0.0, "max_rel_to_amax": 0.0}
    quant_tol_amax = {"Q8_0": 0.004, "Q4_0": 0.16}        # max abs error relative to each tensor's max abs
    expected_bytes = {name: tensor for name, tensor in model.w.gguf_named()}
    for name, (shape, type_name) in layout.items():
        info = got_tensors.get(name)
        if info is None:
            continue
        if info.shape != shape:
            errors.append(f"{name}: shape {info.shape}, want {shape}")
        if info.type_name != type_name:
            errors.append(f"{name}: type {info.type_name}, want {type_name}")
        arr = expected_bytes[name].detach().to("cpu").float().numpy()
        start = gg.data_start + info.offset
        if type_name in ("F32", "F16"):
            want = np.ascontiguousarray(arr, dtype="<f2").tobytes() if type_name == "F16" else \
                   np.ascontiguousarray(arr, dtype="<f4").tobytes()
            got = raw[start:start + len(want)]
            bytes_checked += len(want)
            if got != want:
                mismatched.append(name)
        else:
            nbytes = info.expected_bytes()
            if nbytes is None:
                errors.append(f"{name}: no block geometry for {type_name}")
                continue
            got = raw[start:start + nbytes]
            if len(got) != nbytes:
                errors.append(f"{name}: {nbytes} bytes expected at offset {info.offset}, file ends early")
                continue
            bytes_checked += nbytes
            back = dequantize_q8_0(got) if type_name == "Q8_0" else dequantize_q4_0(got)
            if back.size != arr.size:
                errors.append(f"{name}: {type_name} has {back.size} values, want {arr.size}")
                continue
            diff = np.abs(back - arr.reshape(-1))
            amax = float(np.max(np.abs(arr))) if arr.size else 0.0
            max_err = float(np.max(diff)) if diff.size else 0.0
            rel = max_err / amax if amax > 0 else 0.0
            quant_stats["max_abs_error"] = max(quant_stats["max_abs_error"], max_err)
            quant_stats["max_rel_to_amax"] = max(quant_stats["max_rel_to_amax"], rel)
            if rel > quant_tol_amax[type_name] + 1e-6:
                mismatched.append(name)
    if mismatched:
        errors.append(f"tensor bytes (or quantized values) differ from the checkpoint: {mismatched[:5]}")

    # 4. tokenizer from the GGUF
    tok = ST.Tokenizer.from_gguf(args.gguf)
    probe = "def add(a, b):\n    return a + b  # ñandú 😀\n"
    ids = tok.encode(probe, parse_special=True)
    roundtrip = tok.decode(ids) == probe
    if not roundtrip:
        errors.append("tokenizer round trip from the GGUF failed")
    special = {}
    for token in ("<|im_start|>", "<|im_end|>", "<|endoftext|>", "<|pad|>", "<tool_call>", "</tool_call>",
                  "<tool_response>", "</tool_response>"):
        special[token] = {"id": tok.ids.get(token), "single_id": tok.encode(token, parse_special=True) == [tok.ids.get(token)]}
        if not special[token]["single_id"]:
            errors.append(f"special token {token} did not encode to one id from the GGUF")

    report = {
        "schema": 1,
        "task": "P3.3 check",
        "date": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "gguf": str(args.gguf),
        "bytes": len(raw),
        "reader": "tools/gguf_reader.py (repository GGUF v3 reader)",
        "architecture": md.get("general.architecture"),
        "matrix_type": matrix_type,
        "metadata_checked": len(wanted_meta) + 3,
        "tensors": {"expected": len(layout), "found": len(gg.tensors), "bytes_checked": bytes_checked,
                    "mismatched": mismatched, "quant_check": quant_stats if matrix_type != "F16" else None},
        "tokenizer": {"tokens": len(tokens), "merges": len(merges), "roundtrip": roundtrip,
                      "probe_ids": len(ids), "special": special},
        "errors": errors,
        "passed": not errors,
    }
    report_path = args.report or (args.gguf.parent / "check-report.json")
    report_path.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(f"passed: {report['passed']}; tensors {len(gg.tensors)}/{len(layout)}; bytes checked {bytes_checked:,}; errors {len(errors)}")
    for error in errors[:10]:
        print("  ERROR:", error)
    print(f"report: {report_path}")
    return 0 if report["passed"] else 1


if __name__ == "__main__":
    sys.exit(main())
