<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="apps/host/public/brand/nostroma-lockup-dark.svg">
    <img src="apps/host/public/brand/nostroma-lockup-light.svg" alt="Nostroma" width="340">
  </picture>
</p>

<h3 align="center">Drei Qwen-Familien auf dem Computer, den du schon hast.</h3>
<p align="center">Qwen3.8-Flash-Next, Qwen3.6-35B-A3B und Qwen4-35B-A3B — für die Desktop-App, das Terminal und deine Coding-Tools. Die Android-App nutzt sie nur remote von einem gekoppelten Computer und führt auf dem Telefon nur kleine Modelle aus.</p>

<p align="center">
  <a href="#what-it-is">Was es ist</a> · <a href="#models">Modelle</a> · <a href="#install"><b>Installation</b></a> ·
  <a href="#hardware">Hardware</a> · <a href="#after-it-starts">Nach dem Start</a> · <a href="#help">Hilfe</a>
</p>

<p align="center">
  <a href="https://github.com/earenbaz80/Nostroma/releases/latest"><img src="https://img.shields.io/github/v/release/earenbaz80/Nostroma?include_prereleases&label=download&color=0ab887" alt="Nostroma herunterladen"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/earenbaz80/Nostroma" alt="MIT-Lizenz"></a>
</p>

<p align="center"><sub><a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.ja.md">日本語</a> · <b>Deutsch</b> · <a href="README.fr.md">Français</a> · <a href="README.es.md">Español</a> · <a href="README.ru.md">Русский</a> · <a href="README.pt-BR.md">Português</a> · <a href="README.ko.md">한국어</a></sub></p>

<p align="center"><a href="https://earenbaz80.github.io/Nostroma/"><b>https://earenbaz80.github.io/Nostroma/</b></a></p>

<a id="what-it-is"></a>

## Was es ist

Nostroma betreibt ein großes Qwen-Modell auf deinem eigenen Computer. Drei Modellfamilien, eine eigens dafür gebaute Engine und drei Wege, sie zu nutzen: die App, das Terminal und eine API. MIT-Lizenz, kein Konto, keine Abrechnung pro Token. Es antwortet auf `127.0.0.1`, solange du nicht mehr verlangst.

| Teil | Was du bekommst |
| --- | --- |
| **Die App** | Ein Fenster mit dem Chat, deinen Dateien und einer Live-Vorschau nebeneinander. Ein Installer pro System, kein Terminal. Die [Anleitung für die Desktop-App](docs/APP.md) erklärt alle Funktionen. |
| **Das Terminal** | Der Befehl `nostroma`: er installiert ein Modell, stellt es bereit und überwacht es. Skripte und Agenten nutzen diesen Teil. |
| **Die Engine** | CUDA-, HIP-, SYCL- und Metal-Builds der Modell-Engine und ein Server, der die OpenAI- und die Anthropic-API spricht. |
| **Die Android-App** | Eine Telefon-App mit zwei Modi: das große Modell und die Chats eines gekoppelten Computers im Remote-Modus nutzen oder im Modus „Dieses Telefon“ kleine Modelle auf dem Telefon selbst ausführen. Die Desktop-Modelle laufen nicht lokal auf dem Telefon. Siehe [Anleitung für die Android-App](docs/ANDROID.md). |

Die Desktop-App enthält **Nono**, einen kleinen Begleiter neben dem Eingabefeld, der den Chat verfolgt und immer einen Tipp weitergibt. Beschrieben in [docs/NONO.md](docs/NONO.md).

Das Modell ist ein Mixture of Experts: an einem Token arbeiten nur wenige Experten. Die Engine hält die gerade genutzten Experten im Speicher und liest den Rest von der Platte, deshalb läuft eine Gewichtsmenge von 37,6 GB auf einer Karte. App und Server antworten von derselben Maschine.

<a id="models"></a>

## Modelle

Drei Familien, eine Engine. Diese Seite beschreibt Qwen3.8-Flash-Next; Qwen3.6-35B-A3B und Qwen4-35B-A3B haben eigene Anleitungen: [QWEN36](docs/QWEN36.md), [QWEN4](docs/QWEN4.md), und alle Pakete stehen in [MODELS](docs/MODELS.md).

<img src="docs/media/models/qwen.svg" width="22" alt="" align="middle"> &nbsp;**Qwen3.8-Flash-Next** ist das wichtigste Modell. Die Zahlen umfassen die Gewichte in RAM und VRAM zusammen; lass Speicher für das System und andere Programme frei.

| Größe | RAM + VRAM | Tempo | Qualität |
| --- | ---: | --- | --- |
| Q2_0 | 37.6 GB | am schnellsten | gut |
| IQ2_XS | 39.2 GB | schnell | besser |
| IQ3_XXS | 47.0 GB | langsamer | sehr gut |
| IQ3_S | 54.8 GB | am langsamsten | am besten; in den veröffentlichten Tests gleichauf mit dem vollen Modell |

### Gemessene Geschwindigkeit

Die Geschwindigkeit der Engine selbst auf einer RTX 5070; andere Karten und CPUs unterscheiden sich. Vollständige Bedingungen und jede Länge stehen unter
[gemessene Geschwindigkeit](docs/DETAILS.md#speed-measured).

<!-- speed:readme:begin -->
| Größe | Liest einen 32K-Prompt (Tokens/s) | Liest einen 128K-Prompt (Tokens/s) | Schreibt eine kurze Antwort (Tokens/s) | Schreibt bei 128K (Tokens/s) |
| --- | ---: | ---: | ---: | ---: |
| Q2_0 | 2,171 | 2,107 | 87.3 | 73.7 |
| IQ2_XS | 2,092 | 1,752 | 79.6 | 62.7 |
| IQ3_XXS | 1,745 | 1,602 | 61.9 | 49.0 |
| IQ3_S | 1,624 | 1,443 | 52.4 | 45.5 |
| Coder | 2,177 | 2,208 | 58.9 | 43.0 |
<!-- speed:readme:end -->

**Wer die Dateien veröffentlicht.** Zuerst ISTA-DASLab, dann Unsloth, dann die anderen. Bei wenig Speicher kann die Einrichtung eine andere Größe vorschlagen; lies den Plan, bevor du zustimmst.

| Anbieter | Auswahl |
| --- | --- |
| **ISTA-DASLab · empfohlen** | Q2_0, IQ2_XS, IQ3_XXS, IQ3_S. [Coder: IQ1_M](docs/MODELS.md#coder), rund 32 GB, zum Programmieren. |
| **Unsloth** | UD-IQ4_XS, UD-Q4_K_XL, UD-Q5_K_XL, UD-Q6_K_XL, Q8_0; 72 bis 136 GB, wenn alle Experten im RAM liegen. |
| **Gyro · agentionai** | [Gyro-S, Gyro-M](https://huggingface.co/agentionai/Qwen3.8-Flash-Next-Gyro-GGUF). Braucht weniger Speicher und ist langsamer. |
| **Weitere Optionen** | [Swift 1.5](docs/MODELS.md#swift-15), [NVFP4](docs/NVFP4.md), [OrcaRouter](docs/ORCA.md) |

[Größen, Speicherbedarf und Kompatibilität vergleichen](docs/MODELS.md) · [Nach Speicher wählen](docs/MODELS.md#pick-by-memory)

<img src="docs/media/models/qwen.svg" width="22" alt="" align="middle"> &nbsp;**Qwen3.6-35B-A3B** gibt es als UD-Q4_K_XL, UD-Q6_K_XL und Q8_0 von Unsloth, die dokumentierten Pakete für dieses Modell. [Modell-Leitfaden](docs/QWEN36.md).

**Qwen4-35B-A3B** ist die dritte Familie. Erste Messung unter Windows mit einer NVIDIA RTX 5060 Ti 16 GB und 64 GB RAM: nur Text, keine Draft-Schicht und bis zu 128K Kontext. [Modell-Leitfaden](docs/QWEN4.md).

<a id="install"></a>

## Installation

### Desktop-App

**[Nostroma für Windows oder Linux herunterladen →](https://github.com/earenbaz80/Nostroma/releases/latest)**

<sub>`Nostroma-0.2.17-windows-x64-setup.exe` · `Nostroma-0.2.17-linux-x86_64.AppImage`</sub>

Installiere die App, wähle ein Modell und leg mit dem Chat los. Der Installer bringt keine Engine mit: beim ersten Start lädt die App die passende für deine Grafikkarte. [Hilfe zum Installer](docs/INSTALL.md#the-app) · [Anleitung für die Desktop-App](docs/APP.md) · [Nono](docs/NONO.md) · [Android-App](docs/ANDROID.md)

<p align="center">
  <img src="docs/media/app-chat.png" width="900" alt="Die Nostroma-App nach der Installation: links die Chatliste, in der Mitte eine neue Unterhaltung mit ihren ersten Schritten, unten das Eingabefeld">
  <br><sub>Die App, bevor ein Modell gewählt ist.</sub>
</p>

### Terminal-App

Lieber ein Terminal? Installiere das Terminal und führe **`nostroma launch`** aus. **`nostroma launch --plan`** zeigt, was es tun würde, und ändert nichts.

**Linux**

```sh
curl -fsSL --connect-timeout 15 --max-time 120 https://github.com/earenbaz80/Nostroma/releases/latest/download/install.sh -o install.sh && sh install.sh
```

**Windows PowerShell (danach ein neues Terminal öffnen)**

```powershell
irm -TimeoutSec 120 https://github.com/earenbaz80/Nostroma/releases/latest/download/install.ps1 | iex
```

Nostroma 0.2.17 ist auf GitHub als neueste Version veröffentlicht; `releases/latest` liefert sie aus. Um diese
Version festzupinnen, ersetze `latest` in beiden Befehlen durch `download/v0.2.17`.

```sh
nostroma launch
```

Folge den Hinweisen, um ein Modell herunterzuladen und zu starten. Mit **`--yes --no-tui`** fragt es nichts, startet den Server, druckt die Adresse und kehrt zurück. [Terminal-Leitfaden](docs/TERMINAL_LAUNCH.md)

[Aus dem Quellcode bauen](docs/SOURCE_INSTALL.md) · [Docker](docs/DOCKER.md) · [Vollständige Installationsanleitung](docs/INSTALL.md)

<a id="what-you-need"></a>
<a id="hardware"></a>

## Hardware

Die App lädt die Engine beim ersten Start, und `nostroma launch` tut dasselbe für das Terminal; in beiden Fällen wird sie für die gefundene Karte gewählt. Jeder Leitfaden sagt, was dieser Backend braucht.

| Unterstützte Hardware | Leitfaden |
| --- | --- |
| **NVIDIA GeForce RTX 20 / 30 / 40 / 50 Serie** | [NVIDIA-Setup](docs/INSTALL.md#what-you-need) |
| **AMD Radeon RX 7700 XT / 7800 XT / 7900 XT · XTX, RX 9060 XT, RX 9070 / 9070 XT, AI PRO R9700** | [AMD-Setup](docs/AMD_HIP.md) |
| **AMD Radeon RX 6700 XT / 6800 / 6900 · experimentell** | [RX-6000-Setup](docs/AMD_HIP.md#rdna2-gfx1030) |
| **Intel Arc · Linux** | [Intel-Setup](docs/INTEL_ARC.md) |
| **AMD Ryzen AI Max · Strix Halo** | [Strix-Halo-Setup](docs/STRIX_HALO.md) |
| **NVIDIA DGX Spark · Linux · Terminal** | [DGX-Spark-Setup](docs/DGX_SPARK_LINUX.md) |

<a id="after-it-starts"></a>

## Nach dem Start

Der Server antwortet auf `http://127.0.0.1:8080/v1` mit der OpenAI- und der Anthropic-API; ein Programm, das du schon nutzt, kann mit beliebigem API-Schlüssel darauf zeigen.

- **`nostroma launch --status`** sagt, was gerade dient.
- **`nostroma launch --stop`** stoppt, was `launch` gestartet hat.
- **`nostroma launch --show-key`** druckt den API-Schlüssel, wenn einer erzeugt wurde.
- **`nostroma launch --vision on`** lässt das Modell Bilder lesen, auf der Grafikkarte oder auf der CPU.

<a id="using-it"></a>

## Tools

**Claude Code · Codex CLI · OpenCode · oh-my-pi · pi.dev · Hermes Agent · OpenClaw** und jedes andere Programm, das die OpenAI- oder die Anthropic-API spricht.

Führe **`nostroma connect`** aus, um die Einrichtung für dein Tool zu sehen. **`nostroma connect <app> --check`** schickt einen Prompt und einen Tool-Aufruf so, wie diese App es tut. [Verbindungsleitfaden](docs/TERMINAL_LAUNCH.md#connect-your-apps-nostroma-connect)

<a id="how-does-it-work"></a>
<a id="help"></a>

## Hilfe

**Etwas funktioniert nicht:** [Fehlerbehebung](docs/TROUBLESHOOTING.md) · [Fehler melden](https://github.com/earenbaz80/Nostroma/issues/new/choose)

**Die Zahlen:** [gemessene Geschwindigkeit](docs/DETAILS.md#speed-measured) · [Community-Benchmarks](docs/COMMUNITY_BENCHMARKS.md) · [wie es funktioniert](docs/HOW_IT_WORKS.md)

**Mitmachen:** [CONTRIBUTING.md](CONTRIBUTING.md) · [Danksagungen und Modelllizenzen](docs/HOW_IT_WORKS.md#credits) · [Datenschutz](docs/SAFETY.md) · [MIT-Lizenz](LICENSE)

<sub>Alle Anleitungen: [docs](docs) · Für KI-Werkzeuge und automatisierte Leser: <a href="AGENTS.md">technische Referenz</a> · <a href="docs/AI_SETUP.md">Einrichtung</a>.</sub>
