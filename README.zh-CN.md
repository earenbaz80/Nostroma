<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="apps/host/public/brand/nostroma-lockup-dark.svg">
    <img src="apps/host/public/brand/nostroma-lockup-light.svg" alt="Nostroma" width="340">
  </picture>
</p>

<h3 align="center">三个 Qwen 系列，运行在你已经拥有的电脑上。</h3>
<p align="center">Qwen3.8-Flash-Next、Qwen3.6-35B-A3B 和 Qwen4-35B-A3B，为桌面应用、终端和你的编程工具服务。Android 应用只能远程使用已配对电脑上的这些模型，手机上只运行小型模型。</p>

<p align="center">
  <a href="#what-it-is">简介</a> · <a href="#models">模型</a> · <a href="#install"><b>安装</b></a> ·
  <a href="#hardware">硬件</a> · <a href="#after-it-starts">启动之后</a> · <a href="#help">帮助</a>
</p>

<p align="center">
  <a href="https://github.com/earenbaz80/Nostroma/releases/latest"><img src="https://img.shields.io/github/v/release/earenbaz80/Nostroma?include_prereleases&label=download&color=0ab887" alt="下载 Nostroma"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/earenbaz80/Nostroma" alt="MIT 许可证"></a>
</p>

<p align="center"><sub><a href="README.md">English</a> · <b>简体中文</b> · <a href="README.ja.md">日本語</a> · <a href="README.de.md">Deutsch</a> · <a href="README.fr.md">Français</a> · <a href="README.es.md">Español</a> · <a href="README.ru.md">Русский</a> · <a href="README.pt-BR.md">Português</a> · <a href="README.ko.md">한국어</a></sub></p>

<p align="center"><a href="https://earenbaz80.github.io/Nostroma/"><b>https://earenbaz80.github.io/Nostroma/</b></a></p>

<a id="what-it-is"></a>

## 简介

Nostroma 在你自己的电脑上运行一个大 Qwen 模型。三个模型家族、一个为它们打造的引擎，三种用法：应用、终端和 API。MIT 许可，无需账号，没有按 token 计费。除非你要求更多，它只在 `127.0.0.1` 上应答。

| 组成 | 你能得到什么 |
| --- | --- |
| **应用** | 一个窗口，聊天、你的文件和实时预览并排。每个系统一个安装包，不用终端。[桌面应用指南](docs/APP.md) 介绍了全部功能。 |
| **终端** | `nostroma` 命令：安装模型、提供服务并监控它。脚本和智能体用这一部分。 |
| **引擎** | 模型引擎的 CUDA、HIP、SYCL 和 Metal 版本，以及支持 OpenAI 与 Anthropic API 的服务器。 |
| **Android 应用** | 手机应用，两种模式：在 Remote 模式下使用已配对电脑的大模型和聊天，或在“此手机”模式下直接在手机上运行小型模型。桌面模型不会在手机上本地运行。参见 [Android 应用指南](docs/ANDROID.md)。 |

桌面应用包含 **Nono**：消息框旁边的小伙伴，跟随聊天并一次递出一条提示。详见 [docs/NONO.md](docs/NONO.md)。

模型是混合专家：每个 token 只有少数专家参与计算。引擎把正在用的专家留在内存里，其余从磁盘读取，所以需要 37.6 GB 的权重能跑在一张卡上。应用和服务器在同一台机器上应答。

<a id="models"></a>

## 模型

三个系列，一个引擎。本页介绍 Qwen3.8-Flash-Next；Qwen3.6-35B-A3B 和 Qwen4-35B-A3B 各有自己的指南：[QWEN36](docs/QWEN36.md)、[QWEN4](docs/QWEN4.md)，全部包见 [MODELS](docs/MODELS.md)。

<img src="docs/media/models/qwen.svg" width="22" alt="" align="middle"> &nbsp;**Qwen3.8-Flash-Next** 是主要的那个。表中的数字是内存与显存合计的权重；给系统和其它程序留出内存。

| 大小 | 内存 + 显存 | 速度 | 质量 |
| --- | ---: | --- | --- |
| Q2_0 | 37.6 GB | 最快 | 好 |
| IQ2_XS | 39.2 GB | 快 | 更好 |
| IQ3_XXS | 47.0 GB | 较慢 | 很好 |
| IQ3_S | 54.8 GB | 最慢 | 最好；在公开测试中与完整模型持平 |

### 实测速度

以下是引擎自身在一张 RTX 5070 上的速度；其他显卡和 CPU 会有所不同。完整条件和所有长度见
[实测速度](docs/DETAILS.md#speed-measured)。

<!-- speed:readme:begin -->
| 大小 | 读取 32K 提示（tokens/s） | 读取 128K 提示（tokens/s） | 写入简短回答（tokens/s） | 在 128K 下写入（tokens/s） |
| --- | ---: | ---: | ---: | ---: |
| Q2_0 | 2,171 | 2,107 | 87.3 | 73.7 |
| IQ2_XS | 2,092 | 1,752 | 79.6 | 62.7 |
| IQ3_XXS | 1,745 | 1,602 | 61.9 | 49.0 |
| IQ3_S | 1,624 | 1,443 | 52.4 | 45.5 |
| Coder | 2,177 | 2,208 | 58.9 | 43.0 |
<!-- speed:readme:end -->

**谁发布这些文件。** 先是 ISTA-DASLab，然后 Unsloth，再是其他。内存很少时安装程序可能预选另一个大小，同意之前先读计划。

| 提供方 | 可选 |
| --- | --- |
| **ISTA-DASLab · 推荐** | Q2_0、IQ2_XS、IQ3_XXS、IQ3_S。[代码版：IQ1_M](docs/MODELS.md#coder)，约 32 GB，用于写代码。 |
| **Unsloth** | UD-IQ4_XS、UD-Q4_K_XL、UD-Q5_K_XL、UD-Q6_K_XL、Q8_0；所有专家都放进内存需要 72 至 136 GB。 |
| **Gyro · agentionai** | [Gyro-S、Gyro-M](https://huggingface.co/agentionai/Qwen3.8-Flash-Next-Gyro-GGUF)。占用内存更少，但更慢。 |
| **其他选项** | [Swift 1.5](docs/MODELS.md#swift-15)、[NVFP4](docs/NVFP4.md)、[OrcaRouter](docs/ORCA.md) |

[比较大小、内存需求和兼容性](docs/MODELS.md) · [按内存选择](docs/MODELS.md#pick-by-memory)

<img src="docs/media/models/qwen.svg" width="22" alt="" align="middle"> &nbsp;**Qwen3.6-35B-A3B** 提供 Unsloth 的 UD-Q4_K_XL、UD-Q6_K_XL 和 Q8_0，这是该模型有文档的包。[模型指南](docs/QWEN36.md)。

**Qwen4-35B-A3B** 是第三个系列。首次在 Windows 上使用 NVIDIA RTX 5060 Ti 16 GB 和 64 GB 内存测得：仅文本，无草稿层，上下文最高 128K。[模型指南](docs/QWEN4.md)。

<a id="install"></a>

## 安装

### 桌面应用

**[下载 Windows 或 Linux 版 Nostroma →](https://github.com/earenbaz80/Nostroma/releases/latest)**

<sub>`Nostroma-0.2.17-windows-x64-setup.exe` · `Nostroma-0.2.17-linux-x86_64.AppImage`</sub>

安装应用、选择模型、开始聊天。安装包不含引擎：首次启动时应用会下载适合你显卡的引擎。 [安装帮助](docs/INSTALL.md#the-app) · [桌面应用指南](docs/APP.md) · [Nono](docs/NONO.md) · [Android 应用](docs/ANDROID.md)

<p align="center">
  <img src="docs/media/app-chat.png" width="900" alt="安装后的 Nostroma 应用：左侧是会话列表，中间是新会话及其最初的步骤，底部是消息输入框">
  <br><sub>尚未选择模型的应用。</sub>
</p>

### 终端应用

更喜欢终端？安装终端，然后运行 **`nostroma launch`**。**`nostroma launch --plan`** 只打印它将做什么，不做任何更改。

**Linux**

```sh
curl -fsSL --connect-timeout 15 --max-time 120 https://github.com/earenbaz80/Nostroma/releases/latest/download/install.sh -o install.sh && sh install.sh
```

**Windows PowerShell（然后打开新的终端）**

```powershell
irm -TimeoutSec 120 https://github.com/earenbaz80/Nostroma/releases/latest/download/install.ps1 | iex
```

Nostroma 0.2.17 已在 GitHub 上作为最新版本发布，因此 `releases/latest` 会提供它。要固定该版本，请在两条命令中把
`latest` 换成 `download/v0.2.17`。

```sh
nostroma launch
```

按提示下载并启动模型。加上 **`--yes --no-tui`** 时它不问任何问题，启动服务器、打印地址后返回。 [终端指南](docs/TERMINAL_LAUNCH.md)

[从源码构建](docs/SOURCE_INSTALL.md) · [Docker](docs/DOCKER.md) · [完整安装指南](docs/INSTALL.md)

<a id="what-you-need"></a>
<a id="hardware"></a>

## 硬件

应用在首次启动时下载引擎，终端里由 `nostroma launch` 做同样的事：两者都按找到的显卡来选择。每份指南说明该后端需要什么。

| 支持的硬件 | 指南 |
| --- | --- |
| **NVIDIA GeForce RTX 20 / 30 / 40 / 50 系列** | [NVIDIA 设置](docs/INSTALL.md#what-you-need) |
| **AMD Radeon RX 7700 XT / 7800 XT / 7900 XT · XTX、RX 9060 XT、RX 9070 / 9070 XT、AI PRO R9700** | [AMD 设置](docs/AMD_HIP.md) |
| **AMD Radeon RX 6700 XT / 6800 / 6900 · 实验性** | [RX 6000 设置](docs/AMD_HIP.md#rdna2-gfx1030) |
| **Intel Arc · Linux** | [Intel 设置](docs/INTEL_ARC.md) |
| **AMD Ryzen AI Max · Strix Halo** | [Strix Halo 设置](docs/STRIX_HALO.md) |
| **NVIDIA DGX Spark · Linux · 终端** | [DGX Spark 设置](docs/DGX_SPARK_LINUX.md) |

<a id="after-it-starts"></a>

## 启动之后

服务器在 `http://127.0.0.1:8080/v1` 上以 OpenAI 和 Anthropic API 应答，你已在用的程序填任意 API key 就能连上。

- **`nostroma launch --status`** 显示当前在提供什么。
- **`nostroma launch --stop`** 停止 `launch` 启动的东西。
- **`nostroma launch --show-key`** 打印 API key（如果生成过）。
- **`nostroma launch --vision on`** 让模型读图，在显卡或 CPU 上。

<a id="using-it"></a>

## 工具

**Claude Code · Codex CLI · OpenCode · oh-my-pi · pi.dev · Hermes Agent · OpenClaw**，以及任何支持 OpenAI 或 Anthropic API 的程序。

运行 **`nostroma connect`** 查看你的工具的设置。**`nostroma connect <app> --check`** 按该应用的方式发一条提示和一次工具调用。 [连接指南](docs/TERMINAL_LAUNCH.md#connect-your-apps-nostroma-connect)

<a id="how-does-it-work"></a>
<a id="help"></a>

## 帮助

**出问题时：** [故障排查](docs/TROUBLESHOOTING.md) · [报告问题](https://github.com/earenbaz80/Nostroma/issues/new/choose)

**数字：** [实测速度](docs/DETAILS.md#speed-measured) · [社区基准测试](docs/COMMUNITY_BENCHMARKS.md) · [工作原理](docs/HOW_IT_WORKS.md)

**参与：** [CONTRIBUTING.md](CONTRIBUTING.md) · [致谢和模型许可证](docs/HOW_IT_WORKS.md#credits) · [隐私](docs/SAFETY.md) · [MIT 许可证](LICENSE)

<sub>全部指南：[docs](docs) · 供 AI 工具和自动读取使用：<a href="AGENTS.md">技术参考</a> · <a href="docs/AI_SETUP.md">安装说明</a>。</sub>
