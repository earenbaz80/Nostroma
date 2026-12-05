# Nostroma 0.2.16: every name is Nostroma

This is a **pre-release for Windows x86_64 on an NVIDIA card**. It carries the app, the Terminal and the two Windows
CUDA engine packages (CUDA 13 and CUDA 12), and nothing else.

Linux, AMD (HIP), Intel Arc (SYCL) and ARM64 (DGX Spark) are **not** in this release. They come in **0.2.17**, built and
signed on their own boxes. Until then the feed in this release names no package for those systems, so a Linux, AMD,
Intel Arc or ARM64 machine gets nothing from 0.2.16: no installer, no Terminal, no engine.

The app and the Terminal are 0.2.16. Control is 0.1.62 and the engine version is 0.1.62. The two Windows CUDA engine
packages are rebuilt at 0.1.62 because the names the engine reads for its own settings changed.

## What you will notice

- **Every setting is read as `NOSTROMA_<NAME>`.** The previous prefix is no longer read: update launch scripts,
  systemd units, presets and saved command lines before upgrading.
- **The rename is complete.** The binary, packages, data paths, environment variables, C++ namespace and CMake
  options all use Nostroma now; no compatibility alias remains.
- **Nothing else changes.** Defaults, output names, model and pack files, the API and the compile-time switches
  (`NOSTROMA_METAL`, `NOSTROMA_USE_HIP`, …) are untouched. This rename changes names, not behaviour, and no speed or
  quality claim is made for it.
- **A fresh 0.2.16 install on Windows starts with Control 0.1.62.** The engine for the card comes from the signed feed
  on first start.
- **The Windows HIP build script works from a path with spaces.** `tools/hip/build_windows.bat` no longer passes
  `--rocm-path`, which TheRock's SDK rejected there; the tree that carries the rename built and packaged end to end
  with it. That is a build-script fix in the tree, not a HIP package in this release.

## Who this pre-release is for

Windows 10 or 11, 64-bit, with an NVIDIA card whose driver runs CUDA 12 or CUDA 13. It is a pre-release: it is not the latest release, and its files sit under their tag, not under
`releases/latest/download` (see [Updating](#updating)).

## What stays the same

Models, packs, tuning results, presets and API keys. Saved tuning presets get the usual `engine_changed` recheck
offer (about two minutes); no preset is opened or changed by the update.

## What was measured

- The Windows installer built from the tree that carries the rename: 112,064,846 bytes, sha256
  `b58b908859a4cc7b612cdf79bd865ac989a0cc97a9baab2292de168b8e0db644`. Signing it wrote a 452-byte `.sig`, and the
  release tool checked that signature against the key in `tauri.conf.json` and printed `signature verified`.
- The Windows Control package at 0.1.62: 72,499,229 bytes, sha256
  `be622dc025c7ac5e5eaf92eeeb341b9ae0d7bd9382dd27983933a7c8ca94533e`, from a folder `stage-control.py --check`
  accepted.
- `python tools/release_manifest.py --check` prints `ok (0.2.16, engine 0.1.62)`.
- Both Windows CUDA engine packages of 0.1.62, built and signed on this box: CUDA 13 is 578,117,981 bytes, sha256
  `ac3237d6a4704797d519871f41260eb86bc1d1ca16352b7f9291de67e65e725b`; CUDA 12 is 847,894,950 bytes, sha256
  `e646087202694c608642796119cc2d5b9675c5f2b791802ecfdeec59c6c099aa`. `packaging/package_engine.py --verify` printed `ok` on
  each one and `packaging/binary_deps.py` found every imported library either bundled or part of the OS or the driver.
- **The CUDA 13 package ran on a card.** The `nostroma.exe` inside
  `nostroma-engine-0.1.62-windows-x86_64-cuda-cuda13.tar.gz` generated on an RTX 5060 Ti (compute capability 12.0)
  and exited 0 on each run: the IQ3_XXS pack wrote 128 tokens at 37.89 tokens a second, first token in 3.4 seconds,
  and the IQ3_S pack wrote 128 tokens at 28.95, first token in 4.9 seconds after reading 46.84 GiB from the SSD.
  Both runs read weights the earlier tree run had already left in the file cache, so their first token came sooner
  than a cold start does.
- **The CUDA 12 package ran on a card too.** The `nostroma.exe` inside
  `nostroma-engine-0.1.62-windows-x86_64-cuda-cuda12.tar.gz` generated on the same RTX 5060 Ti (compute capability
  12.0) and exited 0 on each run: the IQ3_XXS pack wrote 128 tokens at 30.17 tokens a second after reading 39.97 GiB
  at 3.02 GiB/s, and IQ3_S wrote 128 tokens at 22.92 after 46.84 GiB at 2.97 GiB/s; the first token came 20.3 and
  20.2 seconds in, from a cold file cache. That package's `BUILD.json` lists archs 60 to 89 and PTX, so it carries
  no sm_120 code. The CUDA 13 runs drafted windows of up to 4 tokens and the CUDA 12 runs up to 8, so the two sets
  of numbers are not a like-for-like comparison.
- An earlier run used the tree build, not the package. `engine/nostroma.exe`, 48,905,216 bytes, sha256
  `2bf700d3d0dd0fc2e185a27dcac78c24b3d3fdeec1b44303831f6b252f69ff89`, also reports engine 0.1.62 and wrote on the same
  card: IQ3_XXS 32 tokens at 20.67 tokens a second and 128 at 36.57, IQ3_S 128 at 32.13, with the first token 21.4
  seconds into the 32-token run and 20.6 seconds into the IQ3_S run.
- The engine's own tests on the Windows CUDA build of that tree: 4/4, the arch defaults, the NUMA pool, the pool tasks
  and KVA, plus the parity binaries. That build reports engine **0.1.61**.
- The C++20 settings probe on MSVC: 6/6. `NOSTROMA_*` is read and the previous prefix is rejected.
- The Windows HIP build of that tree compiles, links, packages, and the engine in the archive reports 0.1.61.
- The Terminal reaches the engine: presets load, and a launch passes the `NOSTROMA_*` value.
- `NOSTROMA_VERIFY_TRACE`, `NOSTROMA_IO_THREADS` and `NOSTROMA_LOGPOS` keep their documented effects.

## What was not measured

- **The CUDA 12 package ran twice, on one card.** One greedy run of 128 tokens per pack with `--spec 6`, on an RTX
  5060 Ti (compute capability 12.0): no card from the archs its `BUILD.json` lists (60 to 89) ran it, it was not
  started a second time, and no quality check was made. The engine tests, the settings probe and the HIP build listed
  above come from 0.1.61 builds of the same tree.
- **Nothing ran on Linux, AMD, Intel Arc or ARM64.** No package for those systems is in this release, so there is
  nothing to measure for them here; they are built for 0.2.17.
- **No install from the published page.** The installer was built and signed on disk, not downloaded back from the
  pre-release and run.
- Answer quality: the rename changes no engine behaviour, so no quality comparison was made. The run above reports
  tokens a second, not whether an answer is better.

## Updating

- **This is a pre-release, so `releases/latest/download` does not see it.** GitHub resolves `latest` to the newest
  release that is not a pre-release, so the addresses built into `install.ps1` and `nostroma update` would answer 404.
  Point both at the tag once:

  ```powershell
  $env:NOSTROMA_FEED = 'https://github.com/earenbaz80/Nostroma/releases/download/v0.2.16'
  irm -TimeoutSec 120 "$env:NOSTROMA_FEED/install.ps1" | iex
  ```

  and for the Terminal's own updater, `$env:NOSTROMA_UPDATE_FEED` takes the full address of the feed file
  (`…/v0.2.16/nostroma-feed.json`). The plain addresses start working when 0.2.17 is published as Latest.
- **Terminal and app:** `nostroma update` will download the engine package for the card. `nostroma components
  rollback` returns to the engine that was installed before.
- **Older scripts:** update them to the `NOSTROMA_*` names; no alias is read any more.
- **Pinned versions:** if a script pins an engine or Control version, move it to engine 0.1.62 and Control 0.1.62.

## What this pre-release contains

- **The app for Windows x86_64:** `Nostroma-0.2.16-windows-x64-setup.exe` and its `.sig`. The installer carries no
  engine. There is no Linux x86_64 AppImage in this release.
- **The Terminal for Windows x86_64:** Control 0.1.62, as `nostroma-control-0.1.62-windows-x86_64.zip`, the package
  `install.ps1` unpacks as `nostroma`. There is no Control package for Linux x86_64 or Linux ARM64 in this release.
- **Two engine packages at 0.1.62:** Windows x86_64 CUDA 13 and Windows x86_64 CUDA 12.
- **The feed:** `nostroma-feed.json` and its `.sig`, plus `install-manifest.txt`, `install.ps1` and `SHA256SUMS.txt`.
- **Not in this release:** the Linux, AMD, Intel Arc and ARM64 engines, the Linux installers, the Linux Control
  packages, the two DFlash2 drafter packs (they are built for 0.2.17), and the five frozen `dsv41` packages.
  This is the first release, so there is no earlier feed and nothing to carry: the feed is built with
  `--no-dsv41-carry`.

Sizes and SHA-256 are written from the release's own files by `python tools/release_page.py --write`
(`RELEASE/upload/SHA256SUMS.txt` and the signed feed); `--check` fails when this table and the release disagree.

<!-- release:files -->
| Asset | Bytes | SHA-256 |
| --- | --- | --- |
| `Nostroma-0.2.16-windows-x64-setup.exe` | 112,064,846 | `b58b908859a4cc7b612cdf79bd865ac989a0cc97a9baab2292de168b8e0db644` |
| `Nostroma-0.2.16-windows-x64-setup.exe.sig` | 452 | `4c4a0259c7268e626ce176636b5a537b3551f574e5d4dbd4ff5df017a5876ad3` |
| `SHA256SUMS.txt` | 906 | `c1eca01d41b7cbe85a7bd62b7c07d844e73eb4a232f6f50b93e1e60635975b97` |
| `install-manifest.txt` | 139 | `628d1ee12db5af51adbfb7f623ec1b1281117a4e7c92f3218f5451f2ad24e05d` |
| `install.ps1` | 14,651 | `039dbbb3a0425a9e6e73e30bce6d786528986f94a0b4eabf2dffdd31eeb2ed0a` |
| `nostroma-control-0.1.62-windows-x86_64.zip` | 72,499,229 | `be622dc025c7ac5e5eaf92eeeb341b9ae0d7bd9382dd27983933a7c8ca94533e` |
| `nostroma-engine-0.1.62-windows-x86_64-cuda-cuda12.tar.gz` | 847,894,950 | `e646087202694c608642796119cc2d5b9675c5f2b791802ecfdeec59c6c099aa` |
| `nostroma-engine-0.1.62-windows-x86_64-cuda-cuda13.tar.gz` | 578,117,981 | `ac3237d6a4704797d519871f41260eb86bc1d1ca16352b7f9291de67e65e725b` |
| `nostroma-feed.json` | 2,760 | `b7f575736667b76f0803a8da438ae619453ff61e5143958ec30781d589d0fe85` |
| `nostroma-feed.json.sig` | 151 | `a9b6ebe9cc9af647f585e0ac6ec9b40200f303b260d06a13302e731812a1d561` |
<!-- /release:files -->
