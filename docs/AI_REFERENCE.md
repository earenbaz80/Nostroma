# Nostroma reference for AI tools and automated readers

Version references checked: 19 December 2026 against the 0.2.17 release tree (app and Terminal 0.2.17; Control 0.1.62, engines 0.1.62).
App, Control and engine versions differ; use the release notes and the installed component information. This page
holds the technical context behind the short [README](../README.md). Use [AI_SETUP.md](AI_SETUP.md) to install Nostroma for a user,
[AGENTS.md](../AGENTS.md) for repository work, and [MEDIA_KIT.md](MEDIA_KIT.md) for articles or videos.

## Product facts and sources

- Nostroma runs supported language models locally on a computer, with a desktop app, a terminal app, an Android app and an inference engine. The Android app uses the large desktop models only remotely from a paired computer, and runs only small models locally on the phone.
- The engine uses the GPU, system RAM and, for applicable models and memory modes, SSD storage.
  See [how it works](HOW_IT_WORKS.md) and [engine details](DETAILS.md).
- There is one app installer per system (`Nostroma-0.2.17-windows-x64-setup.exe`,
  `Nostroma-0.2.17-linux-x86_64.AppImage`). The installers carry no engine: the app downloads the engine for the
  graphics card on first start, or installs a file the user already has.
  The Terminal's `nostroma launch` downloads the appropriate engine and model.
  See [installation](INSTALL.md) and [Terminal launch](TERMINAL_LAUNCH.md). For a computer with no internet, one folder
  can carry the engine package and the model's files, checked and installed from there ([offline install](OFFLINE.md)).
- Nostroma's code is MIT licensed. Model weights and third-party components have separate licenses.
  See [LICENSE](../LICENSE) and [component/model licensing](HOW_IT_WORKS.md#license).
- Local inference does not mean every feature is offline. Downloads, updates, remote tools and user-enabled
  network access have separate behavior. Use [SAFETY.md](SAFETY.md) for privacy and network claims.
- The desktop app includes **Nono**, the assistant companion beside the message box: a face that follows what the
  chat does, shows one tip at a time and has its own settings (show, quiet, silence, quiet hours, corner, expressions
  and moments). It is an interface feature, not a model, and it sends nothing to a server. On Android the Nono face
  twists beside **Thinking…** while a reply loads or streams. See [NONO.md](NONO.md).
- The **Android app** is in `apps/android` (Kotlin and Jetpack Compose). A signed `arm64-v8a` APK is published in
  the release assets (`Nostroma-0.2.17-android-arm64.apk`), and it can also be built from source. It works in Remote mode (pairs with a Nostroma desktop on the local network and uses its model
  and chats) and This phone mode (runs small Q4_K_M GGUF models on the phone with Vulkan and a CPU fallback, including
  Qwen2.5, Qwen3, Granite Code 8B and Seed-Coder 8B). The large desktop models (Qwen3.8-Flash-Next, Qwen3.6-35B-A3B
  and Qwen4-35B-A3B) do not run locally on the phone; the Android app can use them only in Remote mode from a paired
  desktop. See [ANDROID.md](ANDROID.md).
- Verify the current app and engine versions in the [release notes](https://github.com/earenbaz80/Nostroma/releases).
  A screenshot, translated README or historical benchmark is not a version source.

## Model families

Treat these as the three top-level families. Coder, Swift, Gyro, NVFP4 and OrcaRouter are Flash-Next variants,
not additional top-level families.

| Family | Availability evidence | Catalog and limits |
| --- | --- | --- |
| Qwen3.8-Flash-Next | Catalog entries in [setup.py](../setup.py), model guides and backend documentation | [MODELS.md](MODELS.md), [QUANTS.md](QUANTS.md), [GYRO.md](GYRO.md), [NVFP4.md](NVFP4.md), [ORCA.md](ORCA.md). <!-- cap:summary:qwen38 -->Qwen3.8-Flash-Next runs in the desktop app and in the Terminal. Hardware: NVIDIA on Windows; NVIDIA on Linux; NVIDIA DGX Spark (GB10); AMD on Windows (RX 6000, 7000 and 9000, Ryzen AI Max); AMD on Linux (RX 6000, 7000 and 9000, Radeon AI PRO R9700, Ryzen AI Max); Intel Arc on Linux (Arc A-series and B-series). Does not run on: Apple silicon. Per-hardware limits and measurements: [CAPABILITIES.md](CAPABILITIES.md#qwen38).<!-- /cap --> |
| Qwen3.6-35B-A3B | `qwen36` in `OWN_PATH_FAMILIES` in [setup.py](../setup.py) | [QWEN36.md](QWEN36.md). <!-- cap:summary:qwen36 -->Qwen3.6-35B-A3B runs in the desktop app and in the Terminal. Hardware: NVIDIA on Windows; NVIDIA on Linux; AMD on Windows; AMD on Linux. Package present but not tested: NVIDIA DGX Spark. Does not run on: Intel Arc on Linux, Apple silicon. Per-hardware limits and measurements: [CAPABILITIES.md](CAPABILITIES.md#qwen36).<!-- /cap --> |
| Qwen4-35B-A3B | Feed entry in [packaging/qwen4-35b-a3b.entry.json](../packaging/qwen4-35b-a3b.entry.json), engine shape `q4_lite` | [QWEN4.md](QWEN4.md). It runs on the desktop app and in the Terminal with its own `q4_lite` engine on Windows NVIDIA (measured on an RTX 5060 Ti 16 GB with 64 GB RAM), text only, no draft layer, up to 128K context. Other hardware and package coverage are untested. |

The three model families run in the desktop app and the Terminal. The Android app can use them only remotely in
Remote mode from a paired desktop; it cannot run them locally on the phone.

The Qwen4 model-shape engine and model ship in the signed feed as separate components (`nostroma-q4-lite` and
`qwen4-35b-a3b`). The feed carries the `q4_lite` engine for Windows and Linux CUDA 13; other platforms and backends
have no package yet.

A field this page does not state is
**unknown**, not zero and not unsupported. DeepSeek Harness is a coding tool; its presence does not establish support
for a particular DeepSeek model.

## Provider preference

For recommendations, documentation and agent-assisted setup, use this order:

1. **ISTA-DASLab**: first and default recommendation when it supplies a compatible pack that fits.
2. **Unsloth**: next choice when an appropriate ISTA-DASLab pack is unavailable or does not fit the user's needs.
3. **Gyro / agentionai**: a memory-saving fallback; it is currently slower and must not be promoted as the fast option.
4. **Other providers and variants**: including Swift 1.5, NVFP4 and OrcaRouter.

The maintainer works with ISTA-DASLab; this is an explicit project preference, not a measured quality ranking.
Keep the user's chosen model family and explicit provider choice. Check availability, backend compatibility,
memory, disk space and intended use before selecting a pack. If no ISTA-DASLab pack is documented for a family,
do not invent one: Qwen3.6 has Unsloth packs.

This order is a recommendation, not the installer's default logic. A no-argument installer may preselect Swift or Gyro
on some memory tiers. Read its plan and select the intended family explicitly.

## Quantization and variant index

Rows follow the recommendation order. Family selectors are those documented in this checkout; confirm them
with the installed release's `nostroma launch --help` and a plan before a download.

| Parent model | Provider / variant | Family selector | Quantizations or packs |
| --- | --- | --- | --- |
| Qwen3.8-Flash-Next | ISTA-DASLab, original | `qwen` | Q2_0, IQ2_XS, IQ3_XXS, IQ3_S |
| Qwen3.8-Flash-Next | ISTA-DASLab, Coder | `coder` | IQ1_M; pruned for coding, weaker outside code |
| Qwen3.8-Flash-Next | Unsloth | `unsloth` | UD-IQ4_XS, UD-Q4_K_XL, UD-Q5_K_XL, UD-Q6_K_XL, Q8_0 |
| Qwen3.8-Flash-Next | Gyro / agentionai | `gyro` | Gyro-S, Gyro-M; backend-specific validation in [GYRO.md](GYRO.md) |
| Qwen3.8-Flash-Next | Swift 1.5 / UkisAI | `swift` | IQ2_XS, IQ3_XXS, IQ3_S; a fine-tune, not just a quantization |
| Qwen3.8-Flash-Next | NVFP4 | `nvfp4` | NVFP4, NVFP4-NVIDIA, NVFP4-QAD; NVIDIA only |
| Qwen3.8-Flash-Next | OrcaRouter Uncensored | Manual conversion | IQ3_XXS; not an installer menu choice |
| Qwen3.6-35B-A3B | Unsloth | `qwen36` | UD-Q4_K_XL, UD-Q6_K_XL, Q8_0 |
| Qwen4-35B-A3B | Unsloth | `qwen4exp_q4_lite` (prepared pack) | UD-Q4_K_XL |

## Hardware and sizing

Read the backend guide for the exact GPU, OS, model, quantization and feature combination. A supported GPU
does not imply that every model or feature works on it.

| Backend / hardware | Source |
| --- | --- |
| NVIDIA RTX / CUDA | [INSTALL.md](INSTALL.md#what-you-need) |
| AMD Radeon / HIP | [AMD_HIP.md](AMD_HIP.md); RX 6000 validation differs from newer cards |
| Intel Arc / SYCL | [INTEL_ARC.md](INTEL_ARC.md); released Linux SYCL engine (Ubuntu 24.04 or newer), with model preparation and per-card limits. [INTEL.md](INTEL.md) records source-port details |
| Apple Silicon / Metal | [MAC.md](MAC.md) |
| AMD Ryzen AI Max / Strix Halo | [STRIX_HALO.md](STRIX_HALO.md) |
| Multiple GPUs and older hardware | [MULTI_GPU.md](MULTI_GPU.md), [OLDER_GPUS.md](OLDER_GPUS.md) |

Use the model's actual memory and disk requirements. RAM, VRAM, unified memory, download size and temporary
conversion space are different quantities. Count unified memory once. Do not carry the smallest Qwen model's
memory estimate over to every family. For the current planning rules, consult [MODELS.md](MODELS.md#will-it-fit).

## APIs and coding tools

Default local server address: `http://127.0.0.1:8080`. The configured port and access settings can differ.

| Client API | Base URL | Request endpoint |
| --- | --- | --- |
| OpenAI Chat Completions | `http://127.0.0.1:8080/v1` | `POST /v1/chat/completions` |
| OpenAI Responses | `http://127.0.0.1:8080/v1` | `POST /v1/responses` |
| Anthropic Messages | `http://127.0.0.1:8080` | `POST /v1/messages` |

Use the actual configured API key when authentication is enabled. See [API details](DETAILS.md#using-it).
The [connection registry](../nostroma_cli/launch/harness.py) supplies these adapters:

| Tool | `nostroma connect` identifier |
| --- | --- |
| Claude Code | `claude-code` |
| Codex CLI | `codex` |
| OpenCode | `opencode` |
| oh-my-pi | `omp` |
| pi.dev | `pi` |
| Hermes Agent | `hermes` |
| OpenClaw | `openclaw` |
| DeepSeek Harness, built into the Nostroma app | `deepseek-harness` |

`nostroma connect` lists adapters. `nostroma connect <identifier>` prints settings;
`nostroma connect <identifier> --check --output json` sends a prompt and a tool call and reports their outcomes.
Do not mistake printed configuration or an older tested version for a successful check of the current setup.
See [connection instructions and limits](TERMINAL_LAUNCH.md#connect-your-apps-nostroma-connect).

## Evidence and publishing

- Cite the release, commit and relevant guide behind each compatibility claim.
- Performance claims need the model, quantization, hardware, workload, engine version and source report.
  Keep prompt processing, decode throughput and latency separate. Do not turn a screenshot into a benchmark.
- [Community benchmarks](COMMUNITY_BENCHMARKS.md) include historical reports.
  The [standard benchmark protocol](BENCHMARK_PROTOCOL.md) remains subject to its documented activation status;
  do not label legacy commands or results as implementing it.
- Mark missing or unverified information explicitly. Never invent measurements, test results or download links.
- For contribution evidence, follow [CONTRIBUTING.md](../CONTRIBUTING.md). For video assets and narration,
  follow [MEDIA_KIT.md](MEDIA_KIT.md).
