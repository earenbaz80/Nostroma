# DeepSeek-V4.1-Flash-1214

Nostroma supports DeepSeek-V4.1-Flash-1214 again (family `deepseek41`). Releases 0.2.14–0.2.38 did not run DeepSeek
models; this source tree restores the support that 0.2.13 had, updated for the 1214 release and its 5-shard GSQ-RCO
GGUF builds.

The engine is the separate signed component `nostroma-dsv41` (engine 0.1.94, shape `dsv41`, program `nostroma-dsv41` /
`nostroma-dsv41.exe`). Nostroma installs it beside the normal Nostroma engine under
`<components>/shapes/dsv41/engine/` when a DeepSeek model is set up or launched. Engine packages come from the signed
update feed; setup can install this engine once a signed `nostroma-dsv41` package is published there.

## Model files

Direct multi-shard GGUF (no pack step): [ISTA-DASLab/DeepSeek-V4.1-Flash-1214-GSQ-RCO-GGUF](https://huggingface.co/ISTA-DASLab/DeepSeek-V4.1-Flash-1214-GSQ-RCO-GGUF)

| Build | About | Size | Shards |
| --- | --- | --- | --- |
| `GSQ-RCO-IQ1_S` | default balanced build (1.50 bpw) | 96.71 GiB | 5 |
| `GSQ-RCO-IQ1_M` | high-precision build (1.75 bpw) | 112.73 GiB | 5 |
| `GSQ-RCO-IQ2_XXS` | daily-driver quality (2.00 bpw) | 129.27 GiB | 5 |

Each build is named `DeepSeek-V4.1-Flash-1214-GSQ-RCO-<build>-0000N-of-00005.gguf`.

Companion files (selected automatically when they sit beside the model or in `<data>/models/deepseek41`):

- **Engram table** (required for the full model): `DeepSeek-V4.1-Flash-1214-Engram-IQ4_NL.gguf` (103.0 GiB, default), or
  the official MXFP8 safetensors `model-00047-of-00048.safetensors` + `model-00048-of-00048.safetensors` (189.1 GiB).
  A locally supplied `DeepSeek-V4.1-Flash-1214-Engram-Q8_0.gguf` (100.8 GiB) is also recognized, but the pinned GSQ
  revision does not publish it, so Nostroma cannot download it.
- **DSpark-3 drafter** (optional, on by default): `dspark-DeepSeek-V4.1-Flash-1214-MXFP4.gguf` (7.92 GiB).
- **Vision** (optional): `mmproj-DeepSeek-V4.1-Flash-1214-Q8_0.gguf` (0.48 GiB) or
  `mmproj-DeepSeek-V4.1-Flash-1214-BF16.gguf` (0.91 GiB). Pictures run on the CPU below 22 GB of VRAM, on the GPU on
  24 GB cards and unified memory; `--vision cpu|gpu` overrides it.

## Run it

```sh
# Terminal (source checkout)
./setup.sh --setup --yes --family deepseek41 --model GSQ-RCO-IQ1_S

# or launch the installed model
nostroma launch --family deepseek41 --model GSQ-RCO-IQ1_S

# use files you already have
./setup.sh --setup --yes --family deepseek41 --gguf-dir /path/to/DeepSeek-V4.1-Flash-1214-GSQ-RCO-GGUF
```

The run config is `nostroma-deepseek-v4.1-flash-gsq-rco-iq1_s.json` (and the matching stems for the other builds) with
`"arch": "deepseek41"`, `"exe": "component:nostroma-dsv41"`, and `"sampling": {"temperature": 1.0, "top_p": 1.0}`.

## Capabilities and limits

- Context: 128K tokens by default (`131072`), up to 1M (`1048576`) by choice.
- Reasoning effort: `none` (thinking off), `low`, `medium`, `high` (`max`); a whole number 1–100 is also accepted.
  Thinking is on by default at `high`.
- Sampling: temperature 1.0, top_p 1.0 unless a request overrides them.
- Tool calls: the model's DSML form (`<｜DSML｜ calls>` with parallel `<｜DSML｜ invoke>` blocks), read by the server's
  DSML parser; the official 1214 chat template is in `serve/fixtures/deepseek41/chat_template.jinja`.
- Parallel requests: the engine accepts `--parallel 1..8`, but this server runs one conversation at a time with it
  and removes `--parallel` from the engine arguments (the engine's `rid=` multi-request protocol is not routed here).
- Not supported by the engine: `logprobs` / `top_logprobs` and `logit_bias` (the server refuses them with a plain
  message).
- GPU backends planned for the engine: NVIDIA CUDA 12/13, AMD HIP, Intel SYCL, Apple Metal. A backend needs a
  signed package in the update feed.
- The Qwen-only environment speed switches do not apply to this engine.

## What was verified here

An earlier 0.1.94 engine package for Windows CUDA 13 was checked for its signed manifest and started with
`--version` (`0.1.94 build 20026432573c`). A real answer was **not** run here: the 5 main
GSQ-RCO shards and the Engram table were not on this computer (only the DSpark drafter and vision mmproj were present).
The renamed `nostroma-dsv41` package has not been built, signed or tested yet.
