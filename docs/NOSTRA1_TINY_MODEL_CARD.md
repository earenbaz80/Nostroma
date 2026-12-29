# Nostra1-Tiny 0.1.0 — model card (preview)

**Family:** `Nostra` (`nostra1` GGUF architecture), shape `nostra1_tiny`.
**Status:** preview; not yet published in the update feed or the app catalog (P6.3).
**Prepared:** 29 December 2026, against Nostroma 0.2.17, engine 0.1.62.

## What it is

A dense decoder-only transformer trained from scratch for the own-model plan in [OWN_MODEL.md](OWN_MODEL.md):

- 8 layers, width 512, 8 query heads, 2 key/value heads (head width 64), SwiGLU width 1,408, RoPE over 64 dims
  (base 10,000), context 4,096, RMS epsilon 1e-6.
- 56,108,544 parameters, untied output head.
- Tokenizer `nostra1-32768`: byte-level BPE, 32,768 tokens, special ids 0–7, `pre = nostra1`.
- Chat template: ChatML roles with XML tool calls (`research/tokenizer/chat_template.jinja`, SHA-256 recorded in
  `research/tokenizer/template.json`).
- It is a pipeline and data proof, not a strong assistant. Most general answers are wrong.

## Files

| File | Bytes | SHA-256 |
| --- | ---: | --- |
| `nostra1-tiny-sft-f16.gguf` | 113,540,864 | `222dbd171ba38d5350f7d26106233f9fb096290e99d26af6a5e583ae2923a5b2` |
| `nostra1-tiny-sft-q8_0.gguf` | 60,948,224 | `9be8166a5041562256ed5d12153acd9ce49fa5c06f088c46db63687e700078b7` |
| `nostra1-tiny-sft-q4_0.gguf` | 32,898,816 | `63f28d0b93dcbf583aaa29ec488f5056d9547d8bdefa5363d97062d1bef6e3fb` |

All three are 91-tensor GGUFs and pass `research/train/check_gguf.py`. The tokenizer files, chat template, both
license texts, `NOTICE.md` and the corpus license texts under `licenses/data/` sit beside the weights.

## Training

- Pretraining data: 13 recorded snapshots (Nostroma repository + 12 permissive source snapshots: CPython, Go, Rust,
  Cargo, stdarch, FreeBSD, Express, Axios, Lodash, Preact, Vite, TypeScript), per-file license filter, 45,161 files,
  165,777,681 train tokens and 9,313,003 held-out tokens (`research/data/token_report.json`, register
  [OWN_MODEL_DATA.md](OWN_MODEL_DATA.md)).
- Pretraining run `research/train/runs/tiny-corpus2-gpu` (not committed): 10,120 steps, batch 32, sequence 512,
  bf16 autocast, 165,806,080 tokens, 4,373.7 s, 37,910 tokens/s, peak 14,482.4 MiB GPU memory; held-out loss
  10.5074 → 3.0816.
- Instruction tuning run `research/train/runs/sft-corpus2-gpu` (not committed): 600 steps, batch 8, sequence 512,
  bf16, 1,161,320 tokens, 46.5 s, 24,996 tokens/s, peak 3,999 MiB; held-out assistant loss 5.6847 → 0.5222 on the
  project-owned synthetic set (`NOSTROMA-SFT-SYNTH-2026-12-28`, 3,325 train and 175 held-out examples, 289,787
  train tokens, 15,221 held-out tokens, zero collisions with the fixed evaluation prompts).

## Measured results

Windows 11 x64, NVIDIA GeForce RTX 5060 Ti 16,311 MiB (driver 621.47), Intel i7-11700F, 63.9 GiB RAM, app 0.2.17,
engine 0.1.62 (CUDA 13.5, sm_120), 28–29 December 2026:

- General set (`research/runs/general-eval-nostra1-tiny-sft-20261229.json`): 2 of 12 (tool-format 2/2; the rest 0).
  The `tiny-gpu` prototype scored 0 of 12; Qwen3.8-Flash-Next scored 12 of 12.
- Coding set (`docs/coding-eval-own-nostra1-tiny-sft-20261229.json`): 0 of 5; all five stopped because the 4,096-token
  context filled before a tool call (peak 3,969).
- Tool-call emission (`research/sft/toolcall_report.json`): 25 of 25 held-out prompts produced a parseable XML
  `<tool_call>` with the expected tool name (max 192 tokens, temperature 0).
- Quantized packs (pretraining `tiny-gpu` weights, 3 runs, 128 generated tokens): decode 535–547 tok/s (F16),
  528–545 tok/s (Q8_0), 527–541 tok/s (Q4_0); load 0.21–0.33 s; 391 MiB GPU memory above the pre-start baseline
  for every pack (weights are dequantized to float32 at load). Q8_0 and Q4_0 greedy ids match the Python reference
  with dequantized weights; Q4_0 changes the 8 greedy ids of F16.
- Host RAM of one engine process (`nostroma.exe --native <pack>`, 512 generated tokens, this machine, 29 December
  2026, 2 runs): peak working set 258.3–258.5 MiB (F16), 228.3 MiB (Q8_0), 212.1–212.3 MiB (Q4_0).

## Limits

- CUDA only. HIP, SYCL and Metal have no Nostra1 kernels yet (P4.4); the default Flash-Next engine refuses the
  model. The shape needs `-DNOSTROMA_GEOMETRY=nostra1_tiny`.
- 4,096-token context; the own agent's full prompt plus tools nearly fills it.
- No picture input, no MTP drafting, no Mixture of Experts, no longer context.
- Only one GPU and one operating system were measured.
- Not yet in the feed or app catalog: weights and feed entry wait for publication (P6.3).

## License

Code in this repository is MIT (`LICENSE-MIT.txt`). The weights are Apache-2.0 (`LICENSE-APACHE-2.0.txt`). The data
sources and their licenses are listed in [OWN_MODEL_DATA.md](OWN_MODEL_DATA.md); the synthetic instruction set is
project-owned. Attribution and notices for the source data are in `NOTICE.md` in the release folder.
