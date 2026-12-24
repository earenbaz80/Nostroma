<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="apps/host/public/brand/nostroma-lockup-dark.svg">
    <img src="apps/host/public/brand/nostroma-lockup-light.svg" alt="Nostroma" width="340">
  </picture>
</p>

<h3 align="center">이미 가지고 있는 컴퓨터에서 실행하는 세 가지 Qwen 패밀리.</h3>
<p align="center">Qwen3.8-Flash-Next, Qwen3.6-35B-A3B, Qwen4-35B-A3B를 데스크톱 앱, 터미널, 코딩 도구에 제공합니다. Android 앱은 페어링한 컴퓨터에서 원격으로만 사용하며 휴대폰에서는 작은 모델만 실행합니다.</p>

<p align="center">
  <a href="#what-it-is">소개</a> · <a href="#models">모델</a> · <a href="#install"><b>설치</b></a> ·
  <a href="#hardware">하드웨어</a> · <a href="#after-it-starts">실행 후</a> · <a href="#help">도움말</a>
</p>

<p align="center">
  <a href="https://github.com/earenbaz80/Nostroma/releases/latest"><img src="https://img.shields.io/github/v/release/earenbaz80/Nostroma?include_prereleases&label=download&color=0ab887" alt="Nostroma 다운로드"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/earenbaz80/Nostroma" alt="MIT 라이선스"></a>
</p>

<p align="center"><sub><a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.ja.md">日本語</a> · <a href="README.de.md">Deutsch</a> · <a href="README.fr.md">Français</a> · <a href="README.es.md">Español</a> · <a href="README.ru.md">Русский</a> · <a href="README.pt-BR.md">Português</a> · <b>한국어</b></sub></p>

<p align="center"><a href="https://earenbaz80.github.io/Nostroma/"><b>https://earenbaz80.github.io/Nostroma/</b></a></p>

<a id="what-it-is"></a>

## 소개

Nostroma는 여러분의 컴퓨터에서 큰 Qwen 모델을 실행합니다. 모델 패밀리는 세 가지이며, 이 셋을 위해 만든 엔진 하나와 앱·터미널·API라는 세 가지 사용 방법이 있습니다. MIT 라이선스이며 계정도 없고 토큰당 요금도 없습니다. 따로 요청하지 않는 한 `127.0.0.1`에서 응답합니다.

| 구성 요소 | 제공하는 것 |
| --- | --- |
| **앱** | 채팅, 파일, 실시간 미리보기가 나란히 있는 창. 운영체제마다 설치 파일이 하나이며 터미널이 필요 없습니다. [데스크톱 앱 안내](docs/APP.md)에 모든 기능이 있습니다. |
| **터미널** | `nostroma` 명령: 모델을 설치하고 실행하며 상태를 지켜봅니다. 스크립트와 에이전트가 이 부분을 사용합니다. |
| **엔진** | 모델 엔진의 CUDA, HIP, SYCL, Metal 빌드, 그리고 OpenAI 및 Anthropic API를 지원하는 서버. |
| **Android 앱** | 페어링한 컴퓨터의 큰 모델과 채팅을 Remote 모드에서 쓰거나, 이 휴대폰 모드에서 휴대폰 자체의 작은 모델을 실행하는 두 가지 모드의 앱. 데스크톱 모델은 휴대폰에서 로컬로 실행되지 않습니다. [Android 앱 안내](docs/ANDROID.md)를 보세요. |

데스크톱 앱에는 **Nono**가 있습니다. 메시지 상자 옆에서 채팅을 따라가며 한 번에 팁 하나를 건네는 작은 동반자입니다. [docs/NONO.md](docs/NONO.md)에 설명이 있습니다.

이 모델은 전문가 혼합 방식입니다. 토큰마다 소수의 전문가만 활성화됩니다. 엔진은 사용 중인 전문가는 메모리에 유지하고 나머지는 디스크에서 읽으므로, 37.6 GB가 필요한 가중치 묶음이 그래픽 카드 한 장에서 실행됩니다. 앱과 서버는 같은 컴퓨터에서 응답합니다.

<a id="models"></a>

## 모델

세 가지 패밀리, 하나의 엔진. 이 페이지는 Qwen3.8-Flash-Next를 설명합니다. Qwen3.6-35B-A3B와 Qwen4-35B-A3B에는 각자의 안내가 있습니다: [QWEN36](docs/QWEN36.md), [QWEN4](docs/QWEN4.md). 모든 팩은 [MODELS](docs/MODELS.md)에 있습니다.

<img src="docs/media/models/qwen.svg" width="22" alt="" align="middle"> &nbsp;**Qwen3.8-Flash-Next**가 주력 모델입니다. 수치는 RAM과 VRAM의 가중치를 합친 크기이며, 시스템과 다른 프로그램이 사용할 메모리는 남겨 두세요.

| 크기 | RAM + VRAM | 속도 | 품질 |
| --- | ---: | --- | --- |
| Q2_0 | 37.6 GB | 가장 빠름 | 좋음 |
| IQ2_XS | 39.2 GB | 빠름 | 더 좋음 |
| IQ3_XXS | 47.0 GB | 느림 | 매우 좋음 |
| IQ3_S | 54.8 GB | 가장 느림 | 최고; 공개된 테스트에서 전체 모델과 같은 성능 |

### 측정된 속도

RTX 5070 한 장에서 측정한 엔진 자체의 속도이며, 다른 카드와 CPU에서는 다릅니다. 전체 조건과 모든 컨텍스트 길이별 결과는
[측정된 속도](docs/DETAILS.md#speed-measured)에 있습니다.

<!-- speed:readme:begin -->
| 크기 | 32K 프롬프트 읽기 (토큰/초) | 128K 프롬프트 읽기 (토큰/초) | 짧은 답변 작성 (토큰/초) | 128K에서 답변 작성 (토큰/초) |
| --- | ---: | ---: | ---: | ---: |
| Q2_0 | 2,171 | 2,107 | 87.3 | 73.7 |
| IQ2_XS | 2,092 | 1,752 | 79.6 | 62.7 |
| IQ3_XXS | 1,745 | 1,602 | 61.9 | 49.0 |
| IQ3_S | 1,624 | 1,443 | 52.4 | 45.5 |
| Coder | 2,177 | 2,208 | 58.9 | 43.0 |
<!-- speed:readme:end -->

**파일 제공자.** 먼저 ISTA-DASLab, 그다음 Unsloth, 그다음 나머지 제공자 순입니다. 메모리가 적으면 설치 과정에서 다른 크기를
미리 선택할 수 있으므로, 동의하기 전에 계획을 확인하세요.

| 제공자 | 선택 |
| --- | --- |
| **ISTA-DASLab · 권장** | Q2_0, IQ2_XS, IQ3_XXS, IQ3_S. [Coder: IQ1_M](docs/MODELS.md#coder), 약 32 GB, 코드 작성용. |
| **Unsloth** | UD-IQ4_XS, UD-Q4_K_XL, UD-Q5_K_XL, UD-Q6_K_XL, Q8_0; 모든 전문가를 RAM에 올릴 때 72~136 GB. |
| **Gyro · agentionai** | [Gyro-S, Gyro-M](https://huggingface.co/agentionai/Qwen3.8-Flash-Next-Gyro-GGUF). 메모리를 덜 쓰지만 더 느립니다. |
| **기타 옵션** | [Swift 1.5](docs/MODELS.md#swift-15), [NVFP4](docs/NVFP4.md), [OrcaRouter](docs/ORCA.md) |

[크기, 메모리 요구 사항 및 호환성 비교](docs/MODELS.md) · [메모리별 선택](docs/MODELS.md#pick-by-memory)

<img src="docs/media/models/qwen.svg" width="22" alt="" align="middle"> &nbsp;**Qwen3.6-35B-A3B**는 Unsloth의 UD-Q4_K_XL,
UD-Q6_K_XL, Q8_0으로 제공됩니다. 이 모델에 대해 문서화된 팩입니다. [모델 안내](docs/QWEN36.md).

**Qwen4-35B-A3B**는 세 번째 패밀리입니다. Windows, NVIDIA RTX 5060 Ti 16 GB 및 64 GB RAM에서 첫 측정: 텍스트 전용, 드래프트 레이어 없음, 최대 128K 컨텍스트. [모델 안내](docs/QWEN4.md).

<a id="install"></a>

## 설치

### 데스크톱 앱

**[Windows 또는 Linux용 Nostroma 다운로드 →](https://github.com/earenbaz80/Nostroma/releases/latest)**

<sub>`Nostroma-0.2.17-windows-x64-setup.exe` · `Nostroma-0.2.17-linux-x86_64.AppImage`</sub>

앱을 설치하고 모델을 고른 다음 채팅을 시작하세요. 설치 파일에는 엔진이 없습니다. 첫 실행 시 앱이 그래픽 카드에 맞는
엔진을 다운로드합니다. [설치 파일 도움말](docs/INSTALL.md#the-app) · [데스크톱 앱 안내](docs/APP.md) · [Nono](docs/NONO.md) · [Android 앱](docs/ANDROID.md)

<p align="center">
  <img src="docs/media/app-chat.png" width="900" alt="설치 후 Nostroma 앱: 왼쪽의 채팅 목록, 가운데의 첫 단계가 표시된 새 대화, 아래쪽의 메시지 입력창">
  <br><sub>모델을 고르기 전의 앱.</sub>
</p>

### 터미널 앱

터미널을 선호하세요? 터미널을 설치한 다음 **`nostroma launch`**를 실행하세요. **`nostroma launch --plan`**은 수행할 작업을
보여 주기만 하고 아무것도 바꾸지 않습니다.

**Linux**

```sh
curl -fsSL --connect-timeout 15 --max-time 120 https://github.com/earenbaz80/Nostroma/releases/latest/download/install.sh -o install.sh && sh install.sh
```

**Windows PowerShell** (실행 후 새 터미널을 여세요)

```powershell
irm -TimeoutSec 120 https://github.com/earenbaz80/Nostroma/releases/latest/download/install.ps1 | iex
```

Nostroma 0.2.17은 GitHub에 최신 릴리스로 공개되어 `releases/latest`로 받을 수 있습니다. 해당 릴리스로 고정하려면
두 명령의 `latest`를 `download/v0.2.17`로 바꾸세요.

```sh
nostroma launch
```

프롬프트를 따라 모델을 다운로드하고 시작하세요. **`--yes --no-tui`**를 사용하면 아무것도 묻지 않고 서버를 시작한 뒤
주소를 출력하고 터미널로 돌아옵니다. [터미널 안내](docs/TERMINAL_LAUNCH.md)

[소스에서 빌드](docs/SOURCE_INSTALL.md) · [Docker](docs/DOCKER.md) · [전체 설치 안내](docs/INSTALL.md)

<a id="what-you-need"></a>
<a id="hardware"></a>

## 하드웨어

앱은 첫 실행 시 엔진을 다운로드하며, `nostroma launch`도 터미널에서 같은 작업을 합니다. 어느 쪽이든 감지한 그래픽 카드에
맞는 엔진을 선택합니다. 각 안내에는 해당 백엔드에 필요한 사항이 적혀 있습니다.

| 지원 하드웨어 | 안내 |
| --- | --- |
| **NVIDIA GeForce RTX 20 / 30 / 40 / 50 시리즈** | [NVIDIA 설정](docs/INSTALL.md#what-you-need) |
| **AMD Radeon RX 7700 XT / 7800 XT / 7900 XT · XTX, RX 9060 XT, RX 9070 / 9070 XT, AI PRO R9700** | [AMD 설정](docs/AMD_HIP.md) |
| **AMD Radeon RX 6700 XT / 6800 / 6900 · 실험적** | [RX 6000 설정](docs/AMD_HIP.md#rdna2-gfx1030) |
| **Intel Arc · Linux** | [Intel 설정](docs/INTEL_ARC.md) |
| **AMD Ryzen AI Max · Strix Halo** | [Strix Halo 설정](docs/STRIX_HALO.md) |
| **NVIDIA DGX Spark · Linux · 터미널** | [DGX Spark 설정](docs/DGX_SPARK_LINUX.md) |

<a id="after-it-starts"></a>

## 실행 후

서버는 `http://127.0.0.1:8080/v1`에서 OpenAI 및 Anthropic API로 응답하므로, 이미 사용 중인 프로그램에서 임의의 API 키로
이 주소를 지정할 수 있습니다.

- **`nostroma launch --status`**는 현재 무엇이 실행 중인지 보여 줍니다.
- **`nostroma launch --stop`**은 `launch`가 시작한 것을 중지합니다.
- **`nostroma launch --show-key`**는 생성된 API 키가 있으면 출력합니다.
- **`nostroma launch --vision on`**은 모델이 그래픽 카드 또는 CPU에서 이미지를 읽을 수 있게 합니다.

<a id="using-it"></a>

## 도구

**Claude Code · Codex CLI · OpenCode · oh-my-pi · pi.dev · Hermes Agent · OpenClaw**, 그리고 OpenAI 또는 Anthropic API를
지원하는 다른 모든 프로그램.

**`nostroma connect`**를 실행해 도구별 설정을 확인하세요. **`nostroma connect <app> --check`**는 프롬프트 하나와 도구 호출 하나를
해당 앱과 같은 방식으로 보냅니다.
[연결 안내](docs/TERMINAL_LAUNCH.md#connect-your-apps-nostroma-connect)

<a id="how-does-it-work"></a>
<a id="help"></a>

## 도움말

**문제가 있나요?** [문제 해결](docs/TROUBLESHOOTING.md) · [버그 신고](https://github.com/earenbaz80/Nostroma/issues/new/choose)

**수치:** [측정된 속도](docs/DETAILS.md#speed-measured) · [커뮤니티 벤치마크](docs/COMMUNITY_BENCHMARKS.md) · [작동 방식](docs/HOW_IT_WORKS.md)

**참여하기:** [CONTRIBUTING.md](CONTRIBUTING.md) · [크레딧 및 모델 라이선스](docs/HOW_IT_WORKS.md#credits) · [개인정보](docs/SAFETY.md) · [MIT 라이선스](LICENSE)

<sub>모든 안내: [docs](docs) · AI 도구 및 자동 판독기용: <a href="AGENTS.md">기술 참고서</a> · <a href="docs/AI_SETUP.md">설치 지침</a>.</sub>
