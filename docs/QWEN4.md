# Qwen4-35B-A3B: measured context, speed and limits

This page covers [Qwen4-35B-A3B](https://huggingface.co/Qwen/Qwen4-35B-A3B) (35B parameters, 3B active per token,
40 trunk layers, 256 experts, Apache 2.0). It is the third Qwen model family supported by Nostroma, beside
Qwen3.8-Flash-Next and Qwen3.6-35B-A3B. For sizes and installation, see [MODELS.md](MODELS.md#qwen4-35b-a3b).

## What runs today

Qwen4-35B-A3B runs from Unsloth's `UD-Q4_K_XL` files (36.2 GB download) or `Q8_0` files (60.0 GB download) on its own
`q4_lite` engine. The feed entry is
[packaging/qwen4-35b-a3b.entry.json](../packaging/qwen4-35b-a3b.entry.json). The signed feed lists the model and its
`nostroma-q4-lite` engine packages for Windows and Linux CUDA 13, so the desktop app's Models page and `nostroma launch`
offer Qwen4-35B-A3B and fetch the engine when it is chosen. The integration starts with:

- **Text only:** pictures are off. An `mmproj` file can be present, but the engine does not use it for Qwen4.
- **No draft layer:** it uses the in-file MTP block only as counted metadata. Do not attach the Qwen3.8 MTP or Flash-Next
  draft layer.
- **Up to 128K context:** tested with `--kv int8`.
- **Separate model-shape engine:** the run config points to `component:nostroma-q4-lite`; the engine is compiled for the
  `q4_lite` geometry and refuses another model shape.

For a prepared pack on this computer:

```sh
nostroma launch --model-path "G:/Nostroma Models/models/Qwen4-35B-A3B/UD-Q4_K_XL" --context 128k --vision off
```

For the `Q8_0` set with its own `qwen4-q8_0` pack:

```sh
nostroma launch --model-path "G:/Nostroma Models/models/Qwen4-35B-A3B-GGUF/Qwen4-35B-A3B-Q8_0-00001-of-00002.gguf" --context 64k --vision off
```

The packs can be rebuilt from the pinned files:

```sh
python tools/fetch_qwen4.py --rev 3260a77d6f04ad2a5b227b1915b6a1d148140fad --quant UD-Q4_K_XL --no-mmproj --dir "G:/Nostroma Models/models/Qwen4-35B-A3B" --yes
python tools/iq_pack.py --gguf "G:/Nostroma Models/models/Qwen4-35B-A3B/UD-Q4_K_XL/Qwen4-35B-A3B-UD-Q4_K_XL-00001-of-00002.gguf" --out "G:/Nostroma Models/packs/qwen4-ud-q4_k_xl" --compat-bf16
python tools/fetch_qwen4.py --rev 3260a77d6f04ad2a5b227b1915b6a1d148140fad --quant Q8_0 --no-mmproj --dir "G:/Nostroma Models/models/Qwen4-35B-A3B-GGUF" --yes
python tools/iq_pack.py --gguf "G:/Nostroma Models/models/Qwen4-35B-A3B-GGUF/Q8_0/Qwen4-35B-A3B-Q8_0-00001-of-00002.gguf" --out "G:/Nostroma Models/packs/qwen4-q8_0" --compat-bf16
```

## Measured results

> **Measured on:** Windows 11 x64, NVIDIA GeForce RTX 5060 Ti 16 GB (driver 621.47), 64 GB RAM, CPU pool of 7 workers,
> Nostroma engine 0.1.62, CUDA, Unsloth `UD-Q4_K_XL`, `--kv int8`, text only, no draft layer, temperature 0, reasoning
> off. One machine and one run per context size; these are local results, not a hardware-wide claim.

- **Short answer:** a 33-token prompt with 128 generated tokens, three runs after warm-up.
- **Long prompt:** a repeated filler text with the same access code at the start and near the end, and a request for the
  code. The code was returned at every context size.

| Context (`--context`) | Short decode (tok/s) | Long prompt tokens | Prompt read (tok/s) | Long decode (tok/s) | Expert cache (MiB) | Free VRAM (MiB) | Access code returned |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | --- |
| 32,768 | 56.5 / 56.6 / 65.8 | 31,207 | 1,668.1 | 24.5 | 10,735 | 716 | yes |
| 65,536 | 56.1 / 63.4 / 61.8 | 63,142 | 2,423.9 | 49.9 | 10,354 | 582 | yes |
| 131,072 | 62.1 / 68.9 / 64.3 | 130,252 | 2,104.9 | 56.8 | 9,601 | 583 | yes |

Engine startup reached the answering state in about 45–60 seconds at 64K and 128K on this machine. The engine log is
`ud-q4_k_xl-<context>.engine.log` under the launch folder.

### Q8_0

> **Measured on:** Windows 11 x64, NVIDIA GeForce RTX 5060 Ti 16 GB (driver 621.47), 64 GB RAM, engine 0.1.62, CUDA,
> Unsloth `Q8_0` (60.0 GB), `--kv int8`, text only, no draft layer, 65,536 context.

The Q8_0 set loaded on the `q4_lite` engine at 65,536 context on the same machine. Its native experts are 34,225,520,640
bytes; the prepared pack is `qwen4-q8_0`. Five fixed-suite own-loop coding runs passed 8 of 25 tasks, against 7 of 25 for
`UD-Q4_K_XL` the same day; the larger quantization did not fix the two failing tasks, and five runs each do not settle a
quality difference. No speed or 128K-context measurement is recorded for Q8_0. Reports are
`docs/coding-eval-own-q8_0-fixed-qwen4-*.json` and `docs/coding-eval-own-close-q8_0-fixed-qwen4-*.json`.

## Limits and untested paths

- **Hardware coverage:** measured only on the Windows NVIDIA RTX 5060 Ti 16 GB configuration above. NVIDIA Linux, AMD
  HIP, Intel Arc, Apple silicon and NVIDIA DGX Spark have no Qwen4 measurement in this repository.
- **Memory:** 64 GB of system RAM was present in the measurement. A smaller system was not tested. The 19.9 GiB expert
  arena streams experts through the 9.6–10.7 GiB GPU cache; the model files are 36.2 GB on disk.
- **Context:** 128K is the largest measured context for `UD-Q4_K_XL`; `Q8_0` was measured at 65,536. 256K and beyond were
  not tested.
- **Features:** pictures, parallel slots beyond one request, tuning presets and draft acceleration are not measured for
  Qwen4. Keep `--parallel 1`, `--vision off` and no draft layer.
- **Packaging:** the signed feed carries the `qwen4-35b-a3b` model entry and the `nostroma-q4-lite` engine packages for
  Windows and Linux CUDA 13. Other platforms and backends have no Qwen4 engine package yet.

## Testing

The engine and pack checks are in `tools/test_iq_pack.py`, `tools/test_qwen4_intake.py`,
`tools/test_fused_split.py`, `tools/test_nostroma_tokenizer.py`, `tools/test_setup_shape.py`,
`tests/terminal/test_shape_engine.py` and `apps/host/tests/engine-tab-shapes.test.mjs`.
