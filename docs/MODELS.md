# Which model? Sizes, versions and what fits

This page helps you choose a model and check that your computer can run it. It covers
Qwen3.8-Flash-Next (and its variants), Qwen3.6-35B-A3B, and Qwen4-35B-A3B. For installing, see [INSTALL.md](INSTALL.md).

> **On this page:** [Quick start](#quick-start) · [Pick by memory](#pick-by-memory) ·
> [Qwen3.8-Flash-Next](#qwen38-flash-next) ·
> [Qwen3.6-35B-A3B](#qwen36-35b-a3b) · [Qwen4-35B-A3B](#qwen4-35b-a3b) ·
> [Adding or switching models](#adding-or-switching-models) ·
> [History](#history--older-measurements)

## Quick start

1. Find your memory in [Pick by memory](#pick-by-memory) and choose the first provider that fits.
2. Print the plan. Nothing is downloaded or changed:

   ```sh
   nostroma launch --plan --family qwen --model iq2_xs
   ```

3. Start it with `nostroma launch` (guided), or run the same command without `--plan` and add `--yes --no-tui`.

**Provider order:** ISTA-DASLab, then Unsloth, then Gyro, then others, using the first compatible pack that fits the
model and your hardware. ISTA-DASLab is the default recommendation. Gyro saves memory and is slower. Swift 1.5, NVFP4
and OrcaRouter are other options. An explicit choice by the user always wins. The order applies within a model family:
Qwen3.6 has Unsloth packs only. The order is a recommendation. It says nothing about which
provider wins a given quality or speed comparison.

Setup may preselect something else: a Swift or Gyro size at a low memory tier, or Unsloth on Strix Halo. Read the plan
and pass `--family` and `--model` when you want a particular provider.

## Pick by memory

Figures are the model's weights in RAM plus VRAM. Leave memory for the OS and other apps. Unified memory counts once.
They are estimates; a given context may still not fit.

**Qwen3.8-Flash-Next, ISTA-DASLab original packs**

<!-- mem:table:qwen38 -->| Size | RAM + VRAM for the model | Speed | Quality |
| --- | ---: | --- | --- |
| Q2_0 | 37.6 GB | fastest | good |
| IQ2_XS | 39.2 GB | fast | better |
| IQ3_XXS | 47 GB | slower | great |
| IQ3_S | 54.8 GB | slowest | best; matches the full model on the published tests |<!-- /mem -->

- **Less memory, coding only:** [Coder](#coder) runs around 32 GB of RAM with a suitable GPU.
- **Less memory, general use:** compare Unsloth, then [Gyro](#gyro-s-and-gyro-m-agentionai), which uses the least memory and is slower.
- **More memory:** [Unsloth's 4 to 8 bit files](#unsloths-files-ud-iq4_xs-to-q8_0) need 72 to 136 GB for all experts in RAM.
- **A smaller model:** [Qwen3.6-35B-A3B](#qwen36-35b-a3b), 32 to 52 GB of RAM.

If RAM is short, setup can read experts from the SSD instead ([below](#will-it-fit)). That works and is much slower.

<a id="the-versions"></a><a id="the-sizes"></a>

## Qwen3.8-Flash-Next

Four ISTA-DASLab sizes are the original model; the versions below are variants or other providers' packs of it.
Every version in setup's menu reads pictures. [Picture rules](#pictures).

### Will it fit?

Shard 1 is loaded at start: its experts go into **RAM**, the rest onto the graphics card. The second shard (a 29 GB
lookup table) stays on the SSD. The model fits when **RAM is at least the experts plus about 10 GB** for the OS and
other programs.

| Size | Experts in shard 1 |
| --- | ---: |
| Q2_0 | 34 GB |
| IQ2_XS | 35.5 GB |
| IQ3_XXS | 43 GB |
| IQ3_S | 50 GB |
| Coder | 23 GB |

With 64 GB of RAM every size fits (IQ3_S with little else open). With 48 GB, Q2_0 and IQ2_XS fit. A bigger graphics
card makes it faster and does not lower the RAM needed, except in low-RAM mode.

<a id="a-big-graphics-card-and-little-ram"></a>

**Big graphics card, little RAM.** When RAM cannot hold the experts beside the system, setup maps them from the model
files and keeps in RAM only what the card does not hold. A 32 GB PC with a 24 GB GPU runs Q2_0, IQ2_XS and the Coder
this way, and a 32 GB PC with a 12 to 16 GB GPU runs the Coder. With a small card most experts come from the SSD and it
is much slower; setup says so. A source checkout can force the mode with `--low-ram on|off`
([SOURCE_INSTALL.md](SOURCE_INSTALL.md)), and `nostroma launch --low-ram auto|on|off` passes the same choice
to setup (`resident` and `mmap` force one of the two ways on mode uses; the app has the same choice under
Expert settings).

The download is 66 to 76 GB for the three smaller sizes ([details](DETAILS.md#which-model)). The first start also
fetches the MTP draft layer (about 6 GB, 1 GB more with pictures).

### Pictures

Pictures are on by default wherever a model can read them. The reader runs on the CPU when the card has less than
24 GB (a few seconds per picture, no VRAM used) and on the card from 24 GB (about 1 to 1.4 GB of VRAM, 0.1 to 0.5 s per
picture). The rule is the same on NVIDIA and AMD.

| Setting | Effect |
| --- | --- |
| `--vision off` | no pictures (also "No" in the app and in `nostroma launch`) |
| `--vision cpu` / `--vision gpu` | choose the reader |

- **AMD:** `nostroma-vision-hip` is the card's reader. If it cannot start, Nostroma uses the CPU reader ([AMD_HIP.md](AMD_HIP.md)).
- **Mac:** pictures run on the GPU ([MAC.md](MAC.md)).
- **Intel Arc:** an Arc with 24 GB or more keeps the CPU reader unless you pass `--vision gpu`. A Battlemage card (B580, B70) has pictures off until you pass `--vision on` ([INTEL.md](INTEL.md)).

More: [Images](DETAILS.md#images-vision).

### Coder

**[Coder](https://huggingface.co/ISTA-DASLab/Qwen3.8-Flash-Next-GSQ-RCO-Coder-GGUF)** is ISTA-DASLab's coding version.
It keeps 256 of each layer's 512 experts, chosen on code (with agentic and image data), and drops the rest. Its authors
report 91% of the full model's SWE-bench Verified score and 99% of LiveCodeBench. There is one size, IQ1_M (experts
stored like IQ3_S); shard 1 is **29.6 GB**. A 32 GB RAM computer also needs enough GPU memory and room for buffers;
read the launch plan.

It is weaker outside code and in languages other than English, Chinese and other CJK text included. For general use,
or whenever RAM allows, take a size that keeps every expert. More: [details](DETAILS.md#or-the-coder-half-the-experts-for-code).

```sh
nostroma launch --family coder --model IQ1_M
```

### Swift 1.5

**[Swift 1.5](https://huggingface.co/ukisai/Swift-1.5-Qwen3.8-Flash-Next-GSQ-RCO-GGUF)** is a fine-tune by UkisAI that
thinks much shorter before answering, with about the same quality. Speed per token and RAM match the same size of the
original. Its own license applies. More: [details](DETAILS.md#or-swift-15-a-fine-tune-that-thinks-shorter).

```sh
nostroma launch --family swift --model IQ2_XS
```

<a id="unsloth-ud-iq4_xs"></a><a id="unsloth-ud-q4_k_xl-experimental"></a>

### Unsloth's files: UD-IQ4_XS to Q8_0

`--family unsloth` is Unsloth's 4 to 8 bit quantizations of the same model. They keep the experts at more bits than
the sizes above, so they need more RAM. Setup keeps every expert in RAM when they fit with 16 GB to spare. With less RAM
it keeps as many as fit and reads the rest from the SSD (much slower), and for the bigger files it asks first.

| Size | Download | Experts | RAM for all experts | Same top token as Q8_0 |
| --- | ---: | ---: | ---: | ---: |
| **UD-IQ4_XS** (setup's first) | 94 GB | 55 GiB | ~72 GB | 88.9% |
| **UD-Q4_K_XL** | 111 GB | 72 GiB | ~88 GB | 93.1% |
| **UD-Q5_K_XL** | 158 GB | 92 GiB | ~108 GB | 94.6% |
| **UD-Q6_K_XL** | 169 GB | 102 GiB | ~118 GB | 94.6% |
| **Q8_0** | 188 GB | 120 GiB | ~136 GB | 100% (the reference) |

For comparison, IQ3_S matches the top token of Q8_0 87.7% of the time. Quality numbers, the speed bound and
NVIDIA, AMD and Intel details are in [QUANTS.md](QUANTS.md); the files are described in [UD-Q4_K_XL](UNSLOTH_Q4.md) and
[UD-Q6_K_XL](UNSLOTH_Q6.md). Older AMD speeds are in [History](#history--older-measurements).

```sh
nostroma launch --family unsloth --model UD-Q5_K_XL
```

<a id="gyro"></a>

### Gyro-S and Gyro-M (agentionai)

`--family gyro` is agentionai's Gyro quantization: trellis-coded experts in a rotated basis. They are the smallest
options and never setup's default. The download includes the 28 GB n-gram table. The memory figure is VRAM and RAM together.

| Size | Download | Memory (VRAM + RAM) | In plain words |
| --- | ---: | ---: | --- |
| **Gyro-S** | 58.5 GB | 27.6 GB | the smallest option, for PCs with little memory; lower quality |
| **Gyro-M** | 92.0 GB | 35 GB | about IQ3_XXS quality with about 20% less GPU memory |

Gyro runs on NVIDIA and AMD (experimental), on Intel Arc under Linux, and on Apple Silicon Macs. It reads pictures.
On an RTX 3060 12 GB and an R9700, Gyro-M decodes 16 to 21% slower than Q2_0. Details, measurements and credit:
[GYRO.md](GYRO.md). Intel Arc: [INTEL_ARC.md](INTEL_ARC.md). Mac: [MAC.md](MAC.md#gyro-s-and-gyro-m-agentionais-trellis-experts).

```sh
nostroma launch --family gyro --model Gyro-S
```

<a id="nvfp4"></a><a id="nvfp4-qad"></a>

### NVFP4 (NVIDIA cards)

`--family nvfp4` keeps the experts in NVIDIA's 4-bit NVFP4 format. There are three versions:

| App name | `--model` | What it is | Download |
| --- | --- | --- | ---: |
| **NVFP4 (Nostroma's version)** | `NVFP4` | Nostroma's own conversion (GPTQ; the ready pack is sergqwer's nostroma-nvfp4). Best quality of the three | 128 GB |
| **NVFP4 (NVIDIA's version)** | `NVFP4-NVIDIA` | NVIDIA's own checkpoint (plain rounding), converted for Nostroma. Same size and speed as the first | 128 GB |
| **NVFP4 (NVIDIA, trained for FP4)** | `NVFP4-QAD` | NVIDIA's retrained model, slightly faster on short prompts | 102 GB (+110 GB of disk to prepare) |

All three need about 80 GB of RAM to keep every expert in RAM, run on NVIDIA cards only and read pictures. RTX 50 cards
have FP4 tensor cores; other NVIDIA cards run NVFP4 at 8-bit precision. Details and measurements: [NVFP4.md](NVFP4.md).

**NVFP4-QAD** is NVIDIA's [Qwen3.8-Flash-Next-FP4-Local](https://huggingface.co/nvidia/Qwen3.8-Flash-Next-FP4-Local),
retrained for 4-bit experts (quantization-aware distillation). Setup downloads NVIDIA's files as they are (102 GB) and
turns them into a Nostroma pack on your PC once (20 to 40 minutes, about 110 GB more disk while it runs; the 102 GB can be
deleted afterwards). Nostroma does not redistribute NVIDIA's weights. Pictures use the original model's reader file, which
setup downloads with it. Licenses: NVIDIA Open Model Agreement and Qwen's Community License.
More: [NVFP4.md](NVFP4.md#nvidias-fp4-local-checkpoint).

```sh
nostroma launch --family nvfp4 --model NVFP4
```

### OrcaRouter Uncensored IQ3_XXS

For **OrcaRouter's Flash-Next Uncensored IQ3_XXS**, see the [manual compatibility setup](ORCA.md). It needs an explicit
packing conversion and is not an installer menu option.

## Qwen3.6-35B-A3B

A smaller model from the same maker: [Qwen3.6-35B-A3B](https://huggingface.co/Qwen/Qwen3.6-35B-A3B) (35 billion
parameters, 3 billion active per token, 256 experts, Apache 2.0). Nostroma runs
[Unsloth's GGUFs with the MTP draft layer](https://huggingface.co/unsloth/Qwen3.6-35B-A3B-MTP-GGUF) on its own engine
path, chosen by the file. It is in the app's model list and in setup (`--family qwen36`). It runs on NVIDIA and AMD
cards; the Intel Arc engine and the Mac engine do not run it. It reads pictures and serves several requests at once.

<!-- mem:table:qwen36 -->| Size | File | RAM setup plans for | In plain words |
| --- | ---: | ---: | --- |
| **UD-Q4_K_XL** | 22.9 GB | 32 GB | 4-bit (Unsloth Dynamic), the smallest |
| **UD-Q6_K_XL** | 32.6 GB | 44 GB | 6-bit, closer to the full model |
| **Q8_0** | 37.8 GB | 52 GB | 8-bit, the closest to the full model |<!-- /mem -->

The picture reader file adds 0.9 GB. The engine keeps every expert it can on the graphics card and computes the rest on
the CPU.

**Measured on:** UD-Q4_K_XL, decode only.

| Hardware | Decode |
| --- | ---: |
| Radeon AI PRO R9700 (32 GB) | 117.8 tokens/s |
| RTX 3060 (12 GB), most experts on the CPU | 59.7 tokens/s |

Pictures, parallel requests, full measurements and limits: [QWEN36.md](QWEN36.md).

```sh
nostroma launch --family qwen36 --model UD-Q4_K_XL
```

## Qwen4-35B-A3B

[Qwen4-35B-A3B](https://huggingface.co/Qwen/Qwen4-35B-A3B) has 35 billion parameters and 3 billion active per token
(40 layers, 256 experts, Apache 2.0). It runs on its own `q4_lite` engine with no draft layer and text only; do not use
the Qwen3.8 MTP draft layer with it. The app and setup offer all 22 Unsloth quantizations, from `UD-IQ1_S` (21.3 GB) to
`UD-Q8_K_XL` (62.3 GB); the built-in catalog and pins are in
[nostroma_control/qwen4_catalog.py](../nostroma_control/qwen4_catalog.py). `UD-Q4_K_XL` (36.2 GB) and `Q8_0` (60.0 GB)
are the measured sizes.

With `UD-Q4_K_XL`, measurements on an RTX 5060 Ti (16 GB) with 64 GB of RAM on Windows loaded the pack and answered at
32K, 64K and 128K context: prompt read 1,668 / 2,424 / 2,105 tok/s and short-answer decode 56–69 tok/s. On the same
machine at 65,536 context, `Q8_0` reached 49.1 tok/s short decode, 1,214.9 tok/s at a 4K prompt and 3,534.5 tok/s at a
32K prompt (3-run medians). That is one machine and one speed suite per size, not a hardware-wide claim. Other sizes
and hardware are untested. [QWEN4.md](QWEN4.md) lists the numbers, settings and limits.

For a pack you already prepared:

```sh
nostroma launch --model-path "G:/Nostroma Models/models/Qwen4-35B-A3B/UD-Q4_K_XL" --context 128k --vision off
nostroma launch --model-path "G:/Nostroma Models/models/Qwen4-35B-A3B-GGUF/Qwen4-35B-A3B-Q8_0-00001-of-00002.gguf" --context 64k --vision off
```

The feed entry is [packaging/qwen4-35b-a3b.entry.json](../packaging/qwen4-35b-a3b.entry.json); it pins revision
`3260a77d6f04ad2a5b227b1915b6a1d148140fad`, both shard SHA-256 values of each size, `drafter: none` and a 131072-token
context. The signed feed lists the model with its `q4_lite` engine for Windows and Linux CUDA 13, so the app's Models
page fetches the engine when Qwen4 is chosen. In the app, open Models → Qwen4 35B A3B → Version and pick any listed size
(including the already downloaded `Q8_0`); the same sizes are available in `nostroma launch` and setup
(`--family qwen4-35b-a3b --model qwen4-<quant>`).

For more detail on pack preparation, testing and limits, see [QWEN4.md](QWEN4.md).

## Nostra1-Tiny (own model, preview)

[Nostra1-Tiny](../docs/OWN_MODEL.md) is Nostroma's own small model, built from scratch for the own-model plan. It has
56,108,544 parameters in a dense 8-layer shape 512 wide, with 8 query heads, 2 key/value heads, a 1,408-wide
SwiGLU, rotary position over 64 dims, a 4,096-token context and a 32,768-token `nostra1-32768` byte-level BPE
tokenizer. It is a preview, not a replacement for Qwen3.8-Flash-Next: it is small and most answers are wrong. Code
is MIT; the weights are Apache-2.0. The data sources and licenses are in [OWN_MODEL_DATA.md](OWN_MODEL_DATA.md).

Measured on Windows 11 x64, NVIDIA GeForce RTX 5060 Ti 16,311 MiB (driver 621.47), Intel i7-11700F, 63.9 GiB RAM,
engine 0.1.62 (`build-nostra1`, CUDA 13.5, sm_120), 28–29 December 2026. Other GPUs, operating systems and CPUs are
untested. The Nostra1 shape runs on the CUDA engine only: **HIP, SYCL and Metal have no Nostra1 shape or kernels yet**
(P4.4), and the default `nostroma` build (Flash-Next) does not load it. It needs the shape engine built with
`-DNOSTROMA_GEOMETRY=nostra1_tiny`.

Thirteen recorded snapshots (the project and twelve permissive code sources) made the training corpus (165,777,681 train tokens and 9,313,003 held-out tokens,
`research/data/token_report.json`). One 10,120-step pretraining run on the RTX 5060 Ti (bf16 autocast, batch 32,
sequence 512, 165,806,080 tokens, 4,373.7 s, 37,910 tokens/s, 14,482.4 MiB peak GPU memory) moved held-out loss from
10.5074 to 3.0816. A 600-step instruction fine-tune on the project-owned synthetic set (2,450,888 bytes, train
289,787 tokens, held-out 15,221 tokens) took 46.5 s and moved held-out assistant loss from 5.6847 to 0.5222.

Measured files of the instruction-tuned model (GGUF, 91 tensors; each passes `research/train/check_gguf.py`):

| File | Size | SHA-256 (start) |
| --- | ---: | --- |
| `nostra1-tiny-sft-f16.gguf` | 113,540,864 bytes (108.3 MiB) | `222dbd171ba38d53…` |
| `nostra1-tiny-sft-q8_0.gguf` | 60,948,224 bytes (58.1 MiB) | `9be8166a50415622…` |
| `nostra1-tiny-sft-q4_0.gguf` | 32,898,816 bytes (31.4 MiB) | `63f28d0b93dcbf58…` |

Speed and memory were measured on the pretraining-only `tiny-gpu` checkpoint with the same shape and engine, 128
tokens generated from a 5-token prompt, 3 runs, peak of `/health`/serve sampling (`research/train/runs/tiny-gpu/quant-report.json`):

| Pack | Decode | Load | GPU memory used during serve |
| --- | --- | --- | ---: |
| F16 | 535.4–547.2 tok/s | 0.33 s | 655 MiB (391 MiB above the 264 MiB before start) |
| Q8_0 | 528.1–544.8 tok/s | 0.23 s | 655 MiB (391 MiB above start) |
| Q4_0 | 527.0–541.1 tok/s | 0.21 s | 655 MiB (391 MiB above start) |

The engine dequantizes every matrix to float32 when it loads it, so memory in VRAM is about the same for F16, Q8_0
and Q4_0 (about 214 MiB of float32 weights plus the 4096-token KV cache); the quantized types save file size and
download size only. Greedy output of Q8_0 and Q4_0 matches the Python reference with the same dequantized weights
(8 of 8 ids); Q4_0 changes the 8 greedy ids of the F16 pack, as expected from 4-bit rounding.

Scores with the repository evaluations, same machine, F16 pack, engine 0.1.62, temperature 0, max 192 tokens (general)
and the own agent runtime (`research/runs/general-eval-nostra1-tiny-sft-20261229.json`,
`docs/coding-eval-own-nostra1-tiny-sft-20261229.json`):

- General set: **2 of 12** (17 %): arithmetic 0/3, following 0/4, code-reading 0/2, tool-format 2/2, general 0/1. The
  earlier `tiny-gpu` model scored 0 of 12 and the Qwen3.8-Flash-Next reference 12 of 12 on the same set.
- Coding set: **0 of 5**. All five tasks stopped with the 4096-token context full before a tool call (peak 3,969 of
  4,096); the Qwen3.8 reference scored 5 of 5 on the same tasks with its 65,536 context.
- Tool calls: asked only the user request and the first tool schema of each held-out tool-use example, followed by the
  model reply, **25 of 25 replies parse as XML `<tool_call>` with the expected tool name** (`research/sft/toolcall_report.json`, max 192 tokens).

Limits: 4,096-token context (the own agent's full system prompt plus tools nearly fills it, so the coding tasks run
out of window before a call); 56 M parameters cannot code or reason reliably; no picture input; no Mixture of
Experts, MTP drafting or other-context sizes. The model is not yet in the public update feed or app catalog (P6.1,
P6.3: the weights are not published).

Local signed feed test (throw-away Ed25519 key, not the public feed): Windows 11 x64, NVIDIA GeForce RTX 5060 Ti
15.9 GB (driver 621.47), engine 0.1.62 (`build-nostra1`, CUDA 13.5, sm_120), Nostra1-Tiny F16 (113,540,864 bytes),
29 December 2026, measured on this machine. `setup.py` fetched and checked the `nostra1_tiny` shape engine,
downloaded and SHA-256 checked the F16 GGUF, extracted the tokenizer from it (32,768 tokens) and wrote the run
config with `--native` and `--max-context 4096`. `nostroma launch --feed <local feed>` offered Nostra1-Tiny F16,
Q8_0 and Q4_0 at context 4,096 (the Q8_0 size's catalog key is `Q8_0-nostra1-tiny` because `Q8_0` is a built-in
size; the launch screens show it as `Nostra1-Tiny Q8_0`, and so do `setup.py` and the app's model list, while the
key stays for its files, folder and run config). On empty profiles, `nostroma launch --feed` installed the shape
engine and the model from the feed for Q8_0 (60,948,224 bytes, 16 s) and Q4_0 (32,898,816 bytes, 30 s), started the
server with `--native <file> --max-context 4096`, loaded it at `n_ctx` 4096, and `/v1/chat/completions` returned
`finish_reason` `stop` (7 and 4 completion tokens with `max_tokens` 8; the model used its thinking budget, so the
visible reply was empty). The launch screens were viewed with Textual's pilot at 110x40 and 80x24: the model list
showed Nostra1-Tiny F16, Q8_0 and Q4_0, and the Context step offered 4K (4,096 tokens) only. The desktop app was not
viewed; other systems, quants and GPUs are not measured. The local feed is outside git under
`research/train/runs/sft-corpus2-gpu/release/local-feed-test/`.

To run it from this checkout, start it behind `serve/` with the CUDA shape engine:

```sh
python -m serve.server --engine nostroma --config research/train/runs/sft-corpus2-gpu/nostroma1-tiny-sft.json --port 8098 --no-api-key
```

## Adding or switching models

- **In the app:** the Models page lists every model with its size and whether it fits your computer. Pick one and press the install button.
- **In the Terminal:** `nostroma launch` has a Model step with the same list and "Use model files I already have".
  `nostroma models list` shows what is installed. `nostroma models import <folder or .gguf> --plan` shows what a set of
  files you already have would become, without changing anything.
- **From a source checkout only:** `SETUP.bat` or `./setup.sh --setup` adds another model ([SOURCE_INSTALL.md](SOURCE_INSTALL.md)).

Shared files are reused. In the Terminal, choose a model in `nostroma launch`, pass an explicit family and model, or use a
saved `--preset`. Add `--restart` when replacing a running launch. Generated `run-<model>` scripts belong to a source
checkout, not to the installed app.

## Speed on your own PC

`--tune quick` and `--tune thorough` measure settings for the selected model, and the app offers tuning too. Results
depend on the backend and machine. All speed measurements, long-context numbers and estimates for other cards are in
[DETAILS.md](DETAILS.md#speed-measured). AMD measurements per card are in [AMD_HIP.md](AMD_HIP.md#rdna4-gfx1201).
Measured Nostroma on your own PC? See [Community benchmark results](COMMUNITY_BENCHMARKS.md).

<a id="how-fast-is-each-size"></a>

## History / older measurements

These numbers compare the sizes with each other. Newer engines are faster on some cards, and the tables were not
re-measured in full for the current release.

**Measured on:** RTX 5070 (12 GB), Ryzen 5 7600, 64 GB RAM; ISTA-DASLab sizes; engine 0.1.26 (Q2_0 row: engine 0.1.36).

| Size | Writes answers (short chat) | Writes answers (128K context) | Reads your prompt (32K) |
| --- | ---: | ---: | ---: |
| **Q2_0** | 94 tokens/s | 76 tokens/s | 2,650 tokens/s |
| **IQ2_XS** | 79 tokens/s | 63 tokens/s | 2,090 tokens/s |
| **IQ3_XXS** | 62 tokens/s | 49 tokens/s | 1,750 tokens/s |
| **IQ3_S** | 53 tokens/s | 46 tokens/s | 1,620 tokens/s |
| **Coder** (IQ1_M) | 55 tokens/s | 43 tokens/s | 2,180 tokens/s |

**Measured on:** AMD RX 9070 XT (16 GB), Ryzen 9 3900X, 47 GB RAM, Linux; engine before 0.1.40, 2026-10-02. Q2_0 is
above setup's RAM estimate for 47 GB and was installed with `--model Q2_0 --yes`.

| Size | Writes answers (short chat) | Writes answers (128K context) | Reads your prompt (32K) |
| --- | ---: | ---: | ---: |
| **Q2_0** | 60 tokens/s | 48 tokens/s | 1,160 tokens/s |
| **IQ2_XS** | 52 tokens/s | 36 tokens/s | 1,110 tokens/s |
| **Coder** (IQ1_M) | 44 tokens/s | 33 tokens/s | 1,420 tokens/s |

- A token is about three quarters of a word. A 4K prompt reads at 910 to 1,580 tokens/s on the RTX 5070; a 32K prompt takes about 15 seconds with Q2_0.
- The older NVIDIA `--calibrate` run on the RTX 5070 PC raised Coder speed by 7%.

**Measured on:** AMD Radeon AI PRO R9700 (32 GB), Unsloth files, engines before 0.1.45.3 (conditions in [QUANTS.md](QUANTS.md)).

| Size | Story | Code | 32K prompt |
| --- | ---: | ---: | ---: |
| **UD-Q4_K_XL** | 63 tokens/s | 87 tokens/s | 1,110 to 1,320 tokens/s |
| **UD-Q5_K_XL** | 57 to 60 | 82 | 810 to 1,260 |
| **UD-Q6_K_XL** | 54 | 76 | 1,020 |
| **Q8_0** | 53 to 57 | 66 to 74 | 1,230 to 1,300 |
| *IQ3_S, same card* | 75 | 95 | - |

