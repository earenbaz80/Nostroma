# Release notes: Nostra1-Tiny 0.1.0 (preview, not published)

Date: 29 December 2026. App 0.2.17, engine 0.1.62, shape `nostra1_tiny`. This draft records what was measured and
what was not; the weights and feed entry are not published yet (P6.3).

## Passed

- Corpus: 13 recorded snapshots, per-file license filter; 165,777,681 train tokens and 9,313,003 held-out tokens
  (`nostra1-32768`); train split 2.0 times the P4.1 target.
- Tokenizer and chat template verified (9 stress round trips, 50,000-char held-out round trip exact; 8 special ids).
- Pretraining `tiny-corpus2-gpu`: 10,120 steps, 165,806,080 tokens, 4,373.7 s, 37,910 tokens/s, peak 14,482.4 MiB;
  held-out loss 10.5074 → 3.0816.
- Instruction tuning `sft-corpus2-gpu`: 600 steps, 1,161,320 tokens, 46.5 s, 24,996 tokens/s, peak 3,999 MiB;
  held-out assistant loss 5.6847 → 0.5222.
- Packs: F16 113,540,864 bytes, Q8_0 60,948,224 bytes, Q4_0 32,898,816 bytes; all pass `check_gguf.py` (91/91
  tensors). Q8_0 and Q4_0 greedy ids match the Python reference with dequantized weights (8/8).
- Engine: `build-nostra1` CUDA 13.5 sm_120 builds; `test_engine.py` 34/34; F16/Q8_0/Q4_0 decode 527–547 tok/s
  (128 tokens, 3 runs, RTX 5060 Ti, driver 621.47, engine 0.1.62); 391 MiB GPU above baseline.
- Shape and feed support: `nostra1_tiny` maps to component `nostroma-nostra1-tiny`, family `nostra1_nostra1_tiny`;
  `tests/terminal/test_shape_engine.py` 56 passed, 7 skipped (2 subtests passed), including a signed local feed
  round-trip with a shape engine and a model entry.
- Local signed feed test (throw-away key), Windows 11 x64, RTX 5060 Ti 15.9 GB, driver 621.47, engine 0.1.62 CUDA,
  29 December 2026: `setup.py` fetched the shape engine, downloaded and checked Nostra1-Tiny F16 (113,540,864
  bytes), extracted the tokenizer (32,768 tokens) and wrote a `--native` config at context 4,096; `nostroma launch`
  offered F16, Q8_0-nostra1-tiny and Q4_0, installed the model on a clean profile, started it and answered a chat
  request (`finish_reason` `stop`, 3 completion tokens).
- General evaluation: 2 of 12 on `nostra1-general-set` (tool-format 2/2), against 0 of 12 for the `tiny-gpu`
  prototype and 12 of 12 for Qwen3.8-Flash-Next.
- Tool calls: 25 of 25 held-out prompts produced a parseable XML `<tool_call>` with the expected tool name.

## Failed

- General evaluation: 10 of 12 items fail (arithmetic 0/3, following 0/4, code-reading 0/2, general 0/1).
- Coding evaluation: 0 of 5 tasks; all five stopped before a tool call because the 4,096-token window filled
  (peak 3,969 of 4,096).
- The first SFT data version wrote a leading newline before `<tool_call>`; its tool-call rate was 0 of 25. Fixed in
  the dataset (the call is assistant content) and re-measured at 25 of 25.

## Not run

- HIP, SYCL and Metal builds: no toolchain or hardware on this machine; those backends have no Nostra1 shape yet
  (P4.4 states this plainly in `docs/MODELS.md`).
- Other GPUs, operating systems, CPUs, or context sizes above 4,096.
- App install / `nostroma launch` from the public feed: the weights and feed entry are not published (P6.1, P6.3).
  The launch screens and the app UI were not viewed; only the `nostroma launch` catalog and command line were tested
  against the local signed feed (RTX 5060 Ti, Windows 11, engine 0.1.62 CUDA, F16).

## Publication package (prepared, not uploaded)

- Model folder: the three GGUF packs, tokenizer, chat template, `README.md` (model card with license metadata),
  `NOTICE.md`, both license texts and the corpus source license texts under `licenses/data/`.
- Feed entry draft `models/nostra1-tiny.entry.json`: family `nostra1_nostra1_tiny`, context 4,096, `min_engine`
  0.1.62, three quants with real file sizes and SHA-256; `repo` and `revision` wait for the Hugging Face upload.
- Engine package of shape `nostra1_tiny`: 0.1.62, `windows-x86_64-cuda-cuda13`, `sm_120`, unsigned, text only.
  A throw-away test key confirmed that `build-feed` + `verify-feed` accept it and the model entry; the real feed
  is not signed or uploaded.

## License and data

Code MIT, weights Apache-2.0, data per [OWN_MODEL_DATA.md](OWN_MODEL_DATA.md) (permissive code licenses and
project-owned synthetic instructions); the release folder carries the full source license texts in `NOTICE.md`
and `licenses/data/`.
