<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="apps/host/public/brand/nostroma-lockup-dark.svg">
    <img src="apps/host/public/brand/nostroma-lockup-light.svg" alt="Nostroma" width="340">
  </picture>
</p>

<h3 align="center">手持ちのコンピューターで動く 3 つの Qwen ファミリー。</h3>
<p align="center">Qwen3.8-Flash-Next、Qwen3.6-35B-A3B、Qwen4-35B-A3B を、デスクトップアプリ、ターミナル、コーディングツールに。Android アプリは、ペアにしたコンピューターからリモートでのみ利用し、スマートフォン自体では小さなモデルだけを動かします。</p>

<p align="center">
  <a href="#what-it-is">概要</a> · <a href="#models">モデル</a> · <a href="#install"><b>インストール</b></a> ·
  <a href="#hardware">ハードウェア</a> · <a href="#after-it-starts">起動後</a> · <a href="#help">ヘルプ</a>
</p>

<p align="center">
  <a href="https://github.com/earenbaz80/Nostroma/releases/latest"><img src="https://img.shields.io/github/v/release/earenbaz80/Nostroma?include_prereleases&label=download&color=0ab887" alt="Nostroma をダウンロード"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/earenbaz80/Nostroma" alt="MIT ライセンス"></a>
</p>

<p align="center"><sub><a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <b>日本語</b> · <a href="README.de.md">Deutsch</a> · <a href="README.fr.md">Français</a> · <a href="README.es.md">Español</a> · <a href="README.ru.md">Русский</a> · <a href="README.pt-BR.md">Português</a> · <a href="README.ko.md">한국어</a></sub></p>

<p align="center"><a href="https://earenbaz80.github.io/Nostroma/"><b>https://earenbaz80.github.io/Nostroma/</b></a></p>

<a id="what-it-is"></a>

## 概要

Nostroma は大きな Qwen モデルを自分のパソコンで動かします。3つのモデルファミリー、それらのために作られた1つのエンジン、そして3つの使い方：アプリ、ターミナル、API。MIT ライセンス、アカウント不要、トークン課金なし。より広く公開しない限り `127.0.0.1` で応答します。

| 構成 | 得られるもの |
| --- | --- |
| **アプリ** | チャット、ファイル、ライブプレビューを1つのウィンドウに並べた画面。OS ごとにインストーラー1つ、ターミナル不要。[デスクトップアプリガイド](docs/APP.md) に全機能があります。 |
| **ターミナル** | `nostroma` コマンド：モデルを導入し、提供し、監視します。スクリプトとエージェントはこちらを使います。 |
| **エンジン** | モデルエンジンの CUDA・HIP・SYCL・Metal ビルドと、OpenAI と Anthropic の API を話すサーバー。 |
| **Android アプリ** | ペアにしたコンピューターの大きなモデルとチャットを Remote モードで使うか、「このスマートフォン」モードでスマートフォン自体の小さなモデルを動かす2モードのアプリ。デスクトップのモデルはスマートフォン上でローカルには動きません。[Android アプリガイド](docs/ANDROID.md) を参照。 |

デスクトップアプリには **Nono** がいます。メッセージ欄のそばでチャットを追い、一度に 1 つのヒントを渡す小さな相棒です。[docs/NONO.md](docs/NONO.md) に説明があります。

モデルは Mixture-of-Experts です。1つのトークンに関わる専門家はごく一部です。エンジンは使用中の専門家をメモリに置き、残りはディスクから読むので、37.6 GB の重みがカード1枚で動きます。アプリとサーバーは同じマシンから応答します。

<a id="models"></a>

## モデル

3 つのファミリー、1 つのエンジン。このページは Qwen3.8-Flash-Next を説明します。Qwen3.6-35B-A3B と Qwen4-35B-A3B には専用ガイドがあります：[QWEN36](docs/QWEN36.md)、[QWEN4](docs/QWEN4.md)。すべてのパックは [MODELS](docs/MODELS.md) にあります。

<img src="docs/media/models/qwen.svg" width="22" alt="" align="middle"> &nbsp;**Qwen3.8-Flash-Next** が主役です。表の数値は RAM と VRAM に載る重みの合計です。システムと他のプログラム用にメモリを残してください。

| サイズ | メモリ + VRAM | 速度 | 品質 |
| --- | ---: | --- | --- |
| Q2_0 | 37.6 GB | 最速 | 良い |
| IQ2_XS | 39.2 GB | 速い | より良い |
| IQ3_XXS | 47.0 GB | 遅め | とても良い |
| IQ3_S | 54.8 GB | 最も遅い | 最良。公開テストではフルモデルと同等 |

### 実測速度

エンジン自体の速度は RTX 5070 での値です。他のカードや CPU では異なります。完全な条件とすべての長さは
[実測の速度](docs/DETAILS.md#speed-measured) にあります。

<!-- speed:readme:begin -->
| サイズ | 32K プロンプトを読む (tokens/s) | 128K プロンプトを読む (tokens/s) | 短い回答を書く (tokens/s) | 128K で書く (tokens/s) |
| --- | ---: | ---: | ---: | ---: |
| Q2_0 | 2,171 | 2,107 | 87.3 | 73.7 |
| IQ2_XS | 2,092 | 1,752 | 79.6 | 62.7 |
| IQ3_XXS | 1,745 | 1,602 | 61.9 | 49.0 |
| IQ3_S | 1,624 | 1,443 | 52.4 | 45.5 |
| Coder | 2,177 | 2,208 | 58.9 | 43.0 |
<!-- speed:readme:end -->

**ファイルの提供元。** まず ISTA-DASLab、次に Unsloth、その次にその他。メモリが少ないとセットアップが別のサイズを勧めることがあるので、同意する前に計画を読んでください。

| 提供元 | 選択肢 |
| --- | --- |
| **ISTA-DASLab · 推奨** | Q2_0、IQ2_XS、IQ3_XXS、IQ3_S。[Coder: IQ1_M](docs/MODELS.md#coder)、約 32 GB、コード向け。 |
| **Unsloth** | UD-IQ4_XS、UD-Q4_K_XL、UD-Q5_K_XL、UD-Q6_K_XL、Q8_0。すべての専門家をメモリに載せるには 72〜136 GB。 |
| **Gyro · agentionai** | [Gyro-S、Gyro-M](https://huggingface.co/agentionai/Qwen3.8-Flash-Next-Gyro-GGUF)。メモリは少なくて済みますが遅くなります。 |
| **その他の選択肢** | [Swift 1.5](docs/MODELS.md#swift-15)、[NVFP4](docs/NVFP4.md)、[OrcaRouter](docs/ORCA.md) |

[サイズ・必要メモリ・互換性を比較](docs/MODELS.md) · [メモリから選ぶ](docs/MODELS.md#pick-by-memory)

<img src="docs/media/models/qwen.svg" width="22" alt="" align="middle"> &nbsp;**Qwen3.6-35B-A3B** は Unsloth の UD-Q4_K_XL、UD-Q6_K_XL、Q8_0 で提供されます。このモデルの文書化されたパックです。[モデルガイド](docs/QWEN36.md)。

**Qwen4-35B-A3B** は 3 つ目のファミリーです。Windows と NVIDIA RTX 5060 Ti 16 GB・64 GB RAM での初回測定：テキスト専用、ドラフト層なし、最大 128K コンテキスト。[モデルガイド](docs/QWEN4.md)。

<a id="install"></a>

## インストール

### デスクトップアプリ

**[Windows または Linux 版 Nostroma をダウンロード →](https://github.com/earenbaz80/Nostroma/releases/latest)**

<sub>`Nostroma-0.2.17-windows-x64-setup.exe` · `Nostroma-0.2.17-linux-x86_64.AppImage`</sub>

アプリを入れてモデルを選べば、すぐにチャットできます。インストーラーにエンジンは入っていません。初回起動時に、グラフィックカードに合うエンジンをダウンロードします。 [インストーラーのヘルプ](docs/INSTALL.md#the-app) · [デスクトップアプリガイド](docs/APP.md) · [Nono](docs/NONO.md) · [Android アプリ](docs/ANDROID.md)

<p align="center">
  <img src="docs/media/app-chat.png" width="900" alt="インストール後の Nostroma アプリ：左がチャット一覧、中央が最初の手順を表示した新しい会話、下がメッセージ入力欄">
  <br><sub>モデルを選ぶ前のアプリ。</sub>
</p>

### ターミナルアプリ

ターミナルのほうが好みですか。ターミナルを入れて **`nostroma launch`** を実行します。**`nostroma launch --plan`** は何をするかだけを表示し、何も変更しません。

**Linux**

```sh
curl -fsSL --connect-timeout 15 --max-time 120 https://github.com/earenbaz80/Nostroma/releases/latest/download/install.sh -o install.sh && sh install.sh
```

**Windows PowerShell（その後、新しいターミナルを開く）**

```powershell
irm -TimeoutSec 120 https://github.com/earenbaz80/Nostroma/releases/latest/download/install.ps1 | iex
```

Nostroma 0.2.17 は GitHub で最新リリースとして公開されているため、`releases/latest` から取得できます。このリリースに
固定するには、両方のコマンドで `latest` を `download/v0.2.17` に置き換えてください。

```sh
nostroma launch
```

案内に従ってモデルをダウンロードし、起動します。**`--yes --no-tui`** を付けると何も尋ねず、サーバーを起動してアドレスを表示し、戻ります。 [ターミナルガイド](docs/TERMINAL_LAUNCH.md)

[ソースからビルド](docs/SOURCE_INSTALL.md) · [Docker](docs/DOCKER.md) · [インストールの詳細](docs/INSTALL.md)

<a id="what-you-need"></a>
<a id="hardware"></a>

## ハードウェア

アプリは初回起動時にエンジンをダウンロードし、ターミナルでは `nostroma launch` が同じことをします。どちらも見つけたカードに合うものを選びます。必要なものは各ガイドに書かれています。

| 対応ハードウェア | ガイド |
| --- | --- |
| **NVIDIA GeForce RTX 20 / 30 / 40 / 50 シリーズ** | [NVIDIA の設定](docs/INSTALL.md#what-you-need) |
| **AMD Radeon RX 7700 XT / 7800 XT / 7900 XT · XTX、RX 9060 XT、RX 9070 / 9070 XT、AI PRO R9700** | [AMD の設定](docs/AMD_HIP.md) |
| **AMD Radeon RX 6700 XT / 6800 / 6900 · 実験的** | [RX 6000 の設定](docs/AMD_HIP.md#rdna2-gfx1030) |
| **Intel Arc · Linux** | [Intel の設定](docs/INTEL_ARC.md) |
| **AMD Ryzen AI Max · Strix Halo** | [Strix Halo の設定](docs/STRIX_HALO.md) |
| **NVIDIA DGX Spark · Linux · ターミナル** | [DGX Spark の設定](docs/DGX_SPARK_LINUX.md) |

<a id="after-it-starts"></a>

## 起動後

サーバーは `http://127.0.0.1:8080/v1` で OpenAI と Anthropic の API に応答します。普段使っているプログラムを、任意の API キーでここに向けられます。

- **`nostroma launch --status`** はいま何が動いているかを表示します。
- **`nostroma launch --stop`** は `launch` が起動したものを止めます。
- **`nostroma launch --show-key`** は API キーがあれば表示します。
- **`nostroma launch --vision on`** は画像を読ませます。グラフィックカードでも CPU でも動きます。

<a id="using-it"></a>

## ツール

**Claude Code · Codex CLI · OpenCode · oh-my-pi · pi.dev · Hermes Agent · OpenClaw**、および OpenAI または Anthropic の API を話す任意のプログラム。

**`nostroma connect`** を実行すると、使うツールの設定が表示されます。**`nostroma connect <app> --check`** はそのアプリと同じやり方でプロンプト1つとツール呼び出し1つを送ります。 [接続ガイド](docs/TERMINAL_LAUNCH.md#connect-your-apps-nostroma-connect)

<a id="how-does-it-work"></a>
<a id="help"></a>

## ヘルプ

**うまく動かないとき:** [トラブルシューティング](docs/TROUBLESHOOTING.md) · [不具合を報告](https://github.com/earenbaz80/Nostroma/issues/new/choose)

**数値について:** [実測の速度](docs/DETAILS.md#speed-measured) · [コミュニティのベンチマーク](docs/COMMUNITY_BENCHMARKS.md) · [仕組み](docs/HOW_IT_WORKS.md)

**参加する:** [CONTRIBUTING.md](CONTRIBUTING.md) · [クレジットとモデルのライセンス](docs/HOW_IT_WORKS.md#credits) · [プライバシー](docs/SAFETY.md) · [MIT ライセンス](LICENSE)

<sub>すべてのガイド：[docs](docs) · AI ツールと自動読み取り向け：<a href="AGENTS.md">技術リファレンス</a> · <a href="docs/AI_SETUP.md">セットアップ手順</a>。</sub>
