# Nostroma 0.2.17: the full platform release

These notes describe the planned 0.2.17 release. **No 0.2.17 asset is built, signed or published yet.**

The app and the Terminal are 0.2.17. Control and the engine packages are 0.1.62. 0.2.17 extends 0.2.16 from
Windows on NVIDIA to Windows and Linux, with Linux ARM64 for Control and the engine. It also adds the AMD (HIP) and
Intel Arc (SYCL) engines and the two DFlash2 drafter packs.

## What you will notice

- **More systems are covered.** The release adds the Linux x86_64 app and Control package, the Linux ARM64 Control
  package and engine, the AMD and Intel Arc engines, and the two drafter packs.
- **The app installers still carry no engine.** The app downloads the engine for the card on first start, or installs
  a file the user already has.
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

## What was measured

Nothing for 0.2.17. No 0.2.17 installer, Control package, engine package or drafter pack has been built or run.
There is no size, SHA-256, signature or speed number for them yet.

The 0.2.16 measurements stay with the [0.2.16 notes](release-notes-0.2.16.md). They do not describe 0.2.17.

## What is not built yet

None of these files is in an upload folder:

| Asset | Status |
| --- | --- |
| `Nostroma-0.2.17-windows-x64-setup.exe` and `.sig` | not built |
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
0.1.59, the two DFlash2 drafter packs, and the feed. The table and the list above are the complete asset set.

When `RELEASE/upload/` exists, `python tools/release_page.py --write` writes the file table here from
`SHA256SUMS.txt` and the signed feed. Until then, this section has no files to list.

## Updating and signing

Do not give a user a 0.2.17 file name yet. Nothing exists at that name.

The two private keys are on the release PC, outside this repository: `feed-key.json` and `tauri-updater.key` in
`nostroma-keys/`. Do not add them to git.

A release is signable only after these exist:

- every asset above, built and checked on its target;
- a fixed build commit and the `v0.2.17` tag;
- the next feed `sequence`, higher than the published one;
- this notes page with its file table filled from `SHA256SUMS.txt`.

The checklist for the build and signing order is [RELEASE_CHECKLIST.md](RELEASE_CHECKLIST.md).
