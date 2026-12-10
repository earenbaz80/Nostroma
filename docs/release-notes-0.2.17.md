# Nostroma 0.2.17: the full platform release

These notes describe the planned 0.2.17 release. The general Windows installer and the CUDA 13 variant are built
and signed. No 0.2.17 asset is published yet.

The app and the Terminal are 0.2.17. Control and the engine packages are 0.1.62. 0.2.17 extends 0.2.16 from
Windows on NVIDIA to Windows and Linux, with Linux ARM64 for Control and the engine. It also adds the AMD (HIP) and
Intel Arc (SYCL) engines and the two DFlash2 drafter packs.

## What you will notice

- **More systems are covered.** The release adds the Linux x86_64 app and Control package, the Linux ARM64 Control
  package and engine, the AMD and Intel Arc engines, and the two drafter packs.
- **The general app installers still carry no engine.** The app downloads the engine for the card on first start, or
  installs a file the user already has. The separate CUDA 13 variant carries the engine for NVIDIA cards.
- **The app is only for Windows x86_64 and Linux x86_64.** Linux ARM64 gets Control and the engine, not the app.
- **The app and Terminal move to 0.2.17.** Control and the engines stay at 0.1.62. The version numbers differ on
  purpose.
- **This is a coverage release.** No behaviour, speed or quality change is claimed here. Those claims need a
  measurement on the package that ships.

## Who this release is for

- Windows 10 or 11, 64-bit, with an NVIDIA or AMD card.
- Linux x86_64 with an NVIDIA, AMD or Intel Arc card.
- Linux ARM64 with an NVIDIA DGX Spark or another supported CUDA system.

macOS and Metal are not part of this release.

## What was built and signed

Two Windows installers are built and signed locally. They are not in an upload folder.

| Installer | Bytes | SHA-256 | Signature SHA-256 |
| --- | --- | --- | --- |
| `Nostroma-0.2.17-windows-x64-setup.exe` | 112,380,939 | `887e6742ef58eccab9bca2bec8cb0f500f855ff7d19b0b35bd1eae78ac549d7d` | `5b4a2d1edad6406c4f83492197d4e26055a0d9f9534f4d493e5052a3f6174151` |
| `Nostroma-0.2.17-windows-x64-cuda13-setup.exe` | 656,924,894 | `dea9800721cf9543db14515fa033c39a54205190976fd3035280817a2331c40b` | `13ee3be967fa72e307dfa684ec3c4b4deec2c37a63be76031c7a20d67b1b837b` |

The general installer carries the app and Control, without an engine. The CUDA 13 variant carries engine 0.1.62 for
Windows x86_64. Both signatures were verified against the key in `tauri.conf.json` with `feed_tool.py
set-app-platform`.

No speed, quality or first-token number is measured for 0.2.17. The 0.2.16 measurements stay with the
[0.2.16 notes](release-notes-0.2.16.md). They do not describe 0.2.17.

## What is not built yet

The rest of the release is not built and is not in an upload folder:

| Asset | Status |
| --- | --- |
| `Nostroma-0.2.17-linux-x86_64.AppImage` and `.sig` | not built |
| `nostroma-control-0.1.62-windows-x86_64.zip` | not built |
| `nostroma-control-0.1.62-linux-x86_64.tar.gz` | not built |
| `nostroma-control-0.1.62-linux-aarch64.tar.gz` | not built |
| `nostroma-engine-0.1.62-linux-aarch64-cuda-cuda13.tar.gz` | not built |
| `nostroma-engine-0.1.62-linux-x86_64-cuda-cuda12.tar.gz` | not built |
| `nostroma-engine-0.1.62-linux-x86_64-cuda-cuda13.tar.gz` | not built |
| `nostroma-engine-0.1.62-linux-x86_64-hip-halo.tar.gz` | not built |
| `nostroma-engine-0.1.62-linux-x86_64-hip-rx6000.tar.gz` | not built |
| `nostroma-engine-0.1.62-linux-x86_64-hip-rx7900.tar.gz` | not built |
| `nostroma-engine-0.1.62-linux-x86_64-hip-rx9070.tar.gz` | not built |
| `nostroma-engine-0.1.62-linux-x86_64-sycl.tar.gz` | not built |
| `nostroma-engine-0.1.62-windows-x86_64-cuda-cuda12.tar.gz` | not built |
| `nostroma-engine-0.1.62-windows-x86_64-cuda-cuda13.tar.gz` | not built |
| `nostroma-engine-0.1.62-windows-x86_64-hip-rdna2.tar.gz` | not built |
| `nostroma-engine-0.1.62-windows-x86_64-hip-rdna3.tar.gz` | not built |
| `nostroma-engine-0.1.62-windows-x86_64-hip-rx9070.tar.gz` | not built |
| `qwen3.8-flash-next-dflash2.nostroma1.q4_0-selq4.pack` | not built |
| `qwen3.8-flash-next-dflash2.nostroma1.q4_0-bf16sel.pack` | not built |
| `nostroma-feed.json` and `.sig` | not built |
| `nostroma-feed-linux-aarch64.json` and `.sig` | not built |
| `install-manifest.txt` | not built |
| `install.sh` | not built |
| `install.ps1` | not built |
| `SHA256SUMS.txt` | not built |

The five frozen `dsv41` packages are carried from the previous release, not rebuilt:

- `nostroma-dsv41-0.1.59-linux-aarch64-cuda-cuda13.tar.gz`
- `nostroma-dsv41-0.1.59-linux-x86_64-cuda-cuda13.tar.gz`
- `nostroma-dsv41-0.1.59-linux-x86_64-hip-rx9070.tar.gz`
- `nostroma-dsv41-0.1.59-windows-x86_64-cuda-cuda13.tar.gz`
- `nostroma-dsv41-0.1.59-windows-x86_64-hip-rdna3.tar.gz`

## What this release contains

The release is the app and Terminal 0.2.17, Control and the engines at 0.1.62, the five frozen `dsv41` packages at
0.1.59, the two DFlash2 drafter packs, and the feed. The general Windows installer is one of its assets. The CUDA 13
variant is built separately and is not an upload asset.

When `RELEASE/upload/` exists, `python tools/release_page.py --write` writes the file table here from
`SHA256SUMS.txt` and the signed feed. Until then, this section has no files to list.

## Updating and signing

No 0.2.17 file is published. The two local installers are not downloadable.

The two private keys are on the release PC, outside this repository: `feed-key.json` and `tauri-updater.key` in
`nostroma-keys/`. Do not add them to git.

The release can be published only after these exist:

- the Linux installer, the Control packages, the remaining engine packages, the drafters, the feeds and the support files;
- a fixed build commit and the `v0.2.17` tag;
- the next feed `sequence`, higher than the published one;
- this notes page with its file table filled from `SHA256SUMS.txt`.

The checklist for the build and signing order is [RELEASE_CHECKLIST.md](RELEASE_CHECKLIST.md).
