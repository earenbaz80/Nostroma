<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="apps/host/public/brand/nostroma-lockup-dark.svg">
    <img src="apps/host/public/brand/nostroma-lockup-light.svg" alt="Nostroma" width="340">
  </picture>
</p>

<h3 align="center">Three Qwen families on the computer you already own.</h3>
<p align="center">Qwen3.8-Flash-Next, Qwen3.6-35B-A3B and Qwen4-35B-A3B, served to the desktop app, the Terminal and your coding tools. The Android app uses them remotely from a paired desktop and runs only small models on the phone.</p>

<p align="center">
  <a href="#what-it-is">What it is</a> · <a href="#models">Models</a> · <a href="#install"><b>Install</b></a> ·
  <a href="#hardware">Hardware</a> · <a href="#after-it-starts">After it starts</a> · <a href="#help">Help</a>
</p>

<p align="center">
  <a href="https://github.com/earenbaz80/Nostroma/releases/latest"><img src="https://img.shields.io/github/v/release/earenbaz80/Nostroma?include_prereleases&label=download&color=0ab887" alt="Download Nostroma"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/earenbaz80/Nostroma" alt="MIT license"></a>
</p>

<p align="center"><sub><b>English</b> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.ja.md">日本語</a> · <a href="README.de.md">Deutsch</a> · <a href="README.fr.md">Français</a> · <a href="README.es.md">Español</a> · <a href="README.ru.md">Русский</a> · <a href="README.pt-BR.md">Português</a> · <a href="README.ko.md">한국어</a></sub></p>

<p align="center"><a href="https://earenbaz80.github.io/Nostroma/"><b>https://earenbaz80.github.io/Nostroma/</b></a></p>

## What it is

Nostroma runs a large Qwen model on your own computer. Three model families, an engine built for them, and three ways to use
it: the app, the Terminal and an API. MIT licensed, no account, no per-token bill. It answers on `127.0.0.1` unless you
ask for more.

| Part | What you get |
| --- | --- |
| **The app** | A window with the chat, your files and a live preview side by side. One installer per system, no terminal. The [desktop app guide](docs/APP.md) covers every feature. |
| **The Android app** | A phone app with two modes: use the large model and chats of a paired computer in Remote mode, or run small models on the phone itself in This phone mode. The desktop models do not run locally on the phone. See the [Android app guide](docs/ANDROID.md). |
| **The Terminal** | The `nostroma` command: it installs a model, serves it and watches it. Scripts and agents use this part. |
| **The engine** | CUDA, HIP, SYCL and Metal builds of the model engine, and a server that speaks the OpenAI and Anthropic APIs. |

The desktop app includes **Nono**, a small companion beside the message box that follows the chat and hands over one tip at
a time. It is described in [docs/NONO.md](docs/NONO.md).

The model is a mixture of experts: only a few experts work on any one token. The engine keeps the experts in use in memory
and reads the rest from disk, so a set of weights that needs 37.6 GB runs on one card. The app and the server answer from
the same machine.

## Models

Three families, one engine. This page describes Qwen3.8-Flash-Next; Qwen3.6-35B-A3B and Qwen4-35B-A3B have their own guides: [QWEN36](docs/QWEN36.md), [QWEN4](docs/QWEN4.md), and all packs are in [MODELS](docs/MODELS.md).

<img src="docs/media/models/qwen.svg" width="22" alt="" align="middle"> &nbsp;**Qwen3.8-Flash-Next** is the main one. The
figures count the weights in RAM and VRAM together; leave memory for the system and for other
programs.

| Size | RAM + VRAM | Speed | Quality |
| --- | ---: | --- | --- |
| Q2_0 | 37.6 GB | fastest | good |
| IQ2_XS | 39.2 GB | fast | better |
| IQ3_XXS | 47.0 GB | slower | great |
| IQ3_S | 54.8 GB | slowest | best; matches the full model on the published tests |

### Measured speed

The engine's own speed on one RTX 5070; other cards and CPUs differ. Full conditions and every length are in
[measured speed](docs/DETAILS.md#speed-measured).

<!-- speed:readme:begin -->
| Size | Reads a 32K prompt (tokens/s) | Reads a 128K prompt (tokens/s) | Writes a short answer (tokens/s) | Writes at 128K (tokens/s) |
| --- | ---: | ---: | ---: | ---: |
| Q2_0 | 2,171 | 2,107 | 87.3 | 73.7 |
| IQ2_XS | 2,092 | 1,752 | 79.6 | 62.7 |
| IQ3_XXS | 1,745 | 1,602 | 61.9 | 49.0 |
| IQ3_S | 1,624 | 1,443 | 52.4 | 45.5 |
| Coder | 2,177 | 2,208 | 58.9 | 43.0 |
<!-- speed:readme:end -->

**Who publishes the files.** ISTA-DASLab first, then Unsloth, then the others. Setup can preselect another size at a low
memory tier, so read the plan before you agree to it.

| Provider | Choices |
| --- | --- |
| **ISTA-DASLab · recommended** | Q2_0, IQ2_XS, IQ3_XXS, IQ3_S. [Coder: IQ1_M](docs/MODELS.md#coder), around 32 GB, for code. |
| **Unsloth** | UD-IQ4_XS, UD-Q4_K_XL, UD-Q5_K_XL, UD-Q6_K_XL, Q8_0; 72 to 136 GB for all experts in RAM. |
| **Gyro · agentionai** | [Gyro-S, Gyro-M](https://huggingface.co/agentionai/Qwen3.8-Flash-Next-Gyro-GGUF). Uses less memory and is slower. |
| **Other options** | [Swift 1.5](docs/MODELS.md#swift-15), [NVFP4](docs/NVFP4.md), [OrcaRouter](docs/ORCA.md) |

[Compare sizes, memory needs and compatibility](docs/MODELS.md) · [Choose by memory](docs/MODELS.md#pick-by-memory)

<img src="docs/media/models/qwen.svg" width="22" alt="" align="middle"> &nbsp;**Qwen3.6-35B-A3B** comes as Unsloth's
UD-Q4_K_XL, UD-Q6_K_XL and Q8_0, the documented packs for this model. [Model guide](docs/QWEN36.md).

**Qwen4-35B-A3B** is the third family. First measured on Windows with an NVIDIA RTX 5060 Ti 16 GB and 64 GB of RAM: text only, no draft layer, and up to 128K context. [Model guide](docs/QWEN4.md).

## Install

### Desktop app

**[Download Nostroma for Windows or Linux →](https://github.com/earenbaz80/Nostroma/releases/latest)**

<sub>`Nostroma-0.2.17-windows-x64-setup.exe` · `Nostroma-0.2.17-linux-x86_64.AppImage`</sub>

Install the app, choose a model, start chatting. The installer carries no engine: on first start the app downloads the one
for your graphics card. [Help with the installer](docs/INSTALL.md#the-app) · [Desktop app guide](docs/APP.md) · [Nono](docs/NONO.md) · [Android app](docs/ANDROID.md)

<p align="center">
  <img src="docs/media/app-chat.png" width="900" alt="Nostroma app after installing: the chat list on the left, a new conversation with its first steps in the middle, and the message box at the bottom">
  <br><sub>The app before a model is chosen.</sub>
</p>

### Terminal app

Prefer a terminal? Install the Terminal, then run **`nostroma launch`**. **`nostroma launch --plan`** prints what it would do
and changes nothing.

**Linux**

```sh
curl -fsSL --connect-timeout 15 --max-time 120 https://github.com/earenbaz80/Nostroma/releases/latest/download/install.sh -o install.sh && sh install.sh
```

**Windows PowerShell** (then open a new terminal)

```powershell
irm -TimeoutSec 120 https://github.com/earenbaz80/Nostroma/releases/latest/download/install.ps1 | iex
```

Nostroma 0.2.17 is published on GitHub as the latest release, so `releases/latest` serves it. To pin that release,
replace `latest` with `download/v0.2.17` in both commands.

```sh
nostroma launch
```

Follow the prompts to download and start a model. With **`--yes --no-tui`** it asks nothing, starts the server, prints the
address and returns. [Terminal guide](docs/TERMINAL_LAUNCH.md)

[Build from source](docs/SOURCE_INSTALL.md) · [Docker](docs/DOCKER.md) · [Full install guide](docs/INSTALL.md)

<a id="what-you-need"></a>

## Hardware

The app downloads the engine on first start, and `nostroma launch` does the same for the Terminal; either way it is chosen for the card it finds. Each guide says what that backend needs.

| Supported hardware | Guide |
| --- | --- |
| **NVIDIA GeForce RTX 20 / 30 / 40 / 50 series** | [NVIDIA setup](docs/INSTALL.md#what-you-need) |
| **AMD Radeon RX 7700 XT / 7800 XT / 7900 XT · XTX, RX 9060 XT, RX 9070 / 9070 XT, AI PRO R9700** | [AMD setup](docs/AMD_HIP.md) |
| **AMD Radeon RX 6700 XT / 6800 / 6900 · experimental** | [RX 6000 setup](docs/AMD_HIP.md#rdna2-gfx1030) |
| **Intel Arc · Linux** | [Intel setup](docs/INTEL_ARC.md) |
| **AMD Ryzen AI Max · Strix Halo** | [Strix Halo setup](docs/STRIX_HALO.md) |
| **NVIDIA DGX Spark · Linux · Terminal** | [DGX Spark setup](docs/DGX_SPARK_LINUX.md) |

## After it starts

The server answers on `http://127.0.0.1:8080/v1` with the OpenAI and Anthropic APIs, so a program you already use can
point at it with any API key.

- **`nostroma launch --status`** says what is serving now.
- **`nostroma launch --stop`** stops what `launch` started.
- **`nostroma launch --show-key`** prints the API key, when one was made.
- **`nostroma launch --vision on`** lets the model read pictures, on the graphics card or on the CPU.

<a id="using-it"></a>

## Tools

**Claude Code · Codex CLI · OpenCode · oh-my-pi · pi.dev · Hermes Agent · OpenClaw**, and any other program that speaks the
OpenAI or Anthropic API.

Run **`nostroma connect`** to see the setup for your tool. **`nostroma connect <app> --check`** sends one prompt and one
tool call the way that app does. [Connection guide](docs/TERMINAL_LAUNCH.md#connect-your-apps-nostroma-connect)

<a id="how-does-it-work"></a>

## Help

**Something does not work:** [Troubleshooting](docs/TROUBLESHOOTING.md) · [Report a bug](https://github.com/earenbaz80/Nostroma/issues/new/choose)

**The numbers:** [measured speed](docs/DETAILS.md#speed-measured) · [community benchmarks](docs/COMMUNITY_BENCHMARKS.md) · [how it works](docs/HOW_IT_WORKS.md)

**Taking part:** [CONTRIBUTING.md](CONTRIBUTING.md) · [credits and model licenses](docs/HOW_IT_WORKS.md#credits) · [privacy](docs/SAFETY.md) · [MIT license](LICENSE)

<sub>All guides: [docs](docs) · For AI tools and automated readers: <a href="AGENTS.md">technical reference</a> · <a href="docs/AI_SETUP.md">setup instructions</a>.</sub>
