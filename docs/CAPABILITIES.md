# Which model runs on which hardware

This page is built by `tools/capability_table.py` from [docs/data/capabilities.json](data/capabilities.json) and the package names of release v0.2.16 ([docs/data/release.json](data/release.json)). Do not edit it by hand.

- **Packaged**: the engine packages in the release for that hardware. Read from the release's file names.
- **Supported**: what these docs commit to. *untested* means a package exists and nothing is claimed.
- **Measured**: where numbers for that combination are published. Empty means none are published; it does not mean the combination fails.

App and Terminal 0.2.16, Control and engines 0.1.62; these packages stay at 0.1.59: DeepSeek engines linux-aarch64-cuda-cuda13, linux-x86_64-cuda-cuda13, linux-x86_64-hip-rx9070, windows-x86_64-cuda-cuda13, windows-x86_64-hip-rdna3. App, Control and engine versions differ on purpose.

## At a glance

| Model | NVIDIA on Windows | NVIDIA on Linux | NVIDIA DGX Spark | AMD on Windows | AMD on Linux | Intel Arc on Linux | Apple silicon |
| --- | --- | --- | --- | --- | --- | --- | --- |
| [Qwen3.8-Flash-Next](#qwen38) | yes | yes | yes | yes | yes | yes | no |
| [Qwen3.6-35B-A3B](#qwen36) | yes | yes | untested | yes | yes | no | no |

## What fits on the card in front of you

The rows are the graphics card's memory. A cell lists the sizes that fit when the card and the system memory together hold at least the model's published figure plus 10 GB for the OS (for a family published as RAM setup plans, that figure is the plan itself). These are estimates from the published numbers, not a new measurement: a context and buffers may still not fit. Source: [MODELS.md](MODELS.md#pick-by-memory).

### With 32 GB of system memory

| Card memory | Qwen3.8-Flash-Next | Qwen3.6-35B-A3B |
| ---: | --- | --- |
| 8 GB | none | UD-Q4_K_XL |
| 12 GB | none | UD-Q4_K_XL, UD-Q6_K_XL |
| 16 GB | Q2_0 | UD-Q4_K_XL, UD-Q6_K_XL |
| 24 GB | Q2_0, IQ2_XS | all |
| 32 GB | Q2_0, IQ2_XS, IQ3_XXS | all |
| 48 GB | all | all |
| 64 GB | all | all |
| 96 GB | all | all |

### With 48 GB of system memory

| Card memory | Qwen3.8-Flash-Next | Qwen3.6-35B-A3B |
| ---: | --- | --- |
| 8 GB | Q2_0, IQ2_XS | all |
| 12 GB | Q2_0, IQ2_XS, IQ3_XXS | all |
| 16 GB | Q2_0, IQ2_XS, IQ3_XXS | all |
| 24 GB | all | all |
| 32 GB | all | all |
| 48 GB | all | all |
| 64 GB | all | all |
| 96 GB | all | all |

### With 64 GB of system memory

| Card memory | Qwen3.8-Flash-Next | Qwen3.6-35B-A3B |
| ---: | --- | --- |
| 8 GB | all | all |
| 12 GB | all | all |
| 16 GB | all | all |
| 24 GB | all | all |
| 32 GB | all | all |
| 48 GB | all | all |
| 64 GB | all | all |
| 96 GB | all | all |


<a id="qwen38"></a>

## Qwen3.8-Flash-Next

Model guide: [MODELS.md](MODELS.md#qwen38-flash-next).

| Hardware | Packaged | Supported | Limits | Measured |
| --- | --- | --- | --- | --- |
| NVIDIA on Windows | `cuda-cuda12`, `cuda-cuda13` | supported | - | [README](../README.md) speed table; [DETAILS.md](DETAILS.md) |
| NVIDIA on Linux | `cuda-cuda12`, `cuda-cuda13` | supported | - | [DETAILS.md](DETAILS.md) |
| NVIDIA DGX Spark | `cuda-cuda13` | supported: GB10 | - | [DGX_SPARK_LINUX.md](DGX_SPARK_LINUX.md) |
| AMD on Windows | `hip-rdna2`, `hip-rdna3`, `hip-rx9070` | supported: RX 6000, 7000 and 9000, Ryzen AI Max | - | [STRIX_HALO_WINDOWS.md](STRIX_HALO_WINDOWS.md); [AMD_HIP.md](AMD_HIP.md) |
| AMD on Linux | `hip-halo`, `hip-rx6000`, `hip-rx7900`, `hip-rx9070` | supported: RX 6000, 7000 and 9000, Radeon AI PRO R9700, Ryzen AI Max | RX 6000 is validated differently from the newer cards ([AMD_HIP.md](AMD_HIP.md)). | [AMD_HIP.md](AMD_HIP.md); [STRIX_HALO.md](STRIX_HALO.md) |
| Intel Arc on Linux | `sycl` | supported: Arc A-series and B-series | Linux only (Ubuntu 24.04 or newer); the model is prepared for the card first, with per-card limits ([INTEL_ARC.md](INTEL_ARC.md)). | [INTEL_ARC.md](INTEL_ARC.md) |
| Apple silicon | none | does not run | No macOS package is built. | - |

<a id="qwen36"></a>

## Qwen3.6-35B-A3B

Model guide: [QWEN36.md](QWEN36.md).

| Hardware | Packaged | Supported | Limits | Measured |
| --- | --- | --- | --- | --- |
| NVIDIA on Windows | `cuda-cuda12`, `cuda-cuda13` | supported | - | [QWEN36.md](QWEN36.md) |
| NVIDIA on Linux | `cuda-cuda12`, `cuda-cuda13` | supported | - | [QWEN36.md](QWEN36.md) |
| NVIDIA DGX Spark | `cuda-cuda13` | package present, untested | The engine package is the same one; no page states a Qwen3.6 run on the Spark. | - |
| AMD on Windows | `hip-rdna2`, `hip-rdna3`, `hip-rx9070` | supported | - | [QWEN36.md](QWEN36.md) |
| AMD on Linux | `hip-halo`, `hip-rx6000`, `hip-rx7900`, `hip-rx9070` | supported | - | [QWEN36.md](QWEN36.md) |
| Intel Arc on Linux | none | does not run | The Intel Arc engine does not run this family ([QWEN36.md](QWEN36.md)). | - |
| Apple silicon | none | does not run | The Mac engine does not run this family ([QWEN36.md](QWEN36.md)). | - |
