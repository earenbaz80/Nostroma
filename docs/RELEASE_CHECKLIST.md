# Release checklist: 0.2.17

This page is the record of the published 0.2.17 release and the checklist for the two missing Linux ARM64 files.
Nothing here builds, signs or uploads anything by itself.

The 0.2.16 record is [release-notes-0.2.16-checklist.md](release-notes-0.2.16-checklist.md).

The Linux build steps for the missing files are in [packaging/HANDOFF-LINUX-0.2.17.md](../packaging/HANDOFF-LINUX-0.2.17.md).

## Scope of 0.2.17

0.2.17 is published on GitHub as the latest release: https://github.com/earenbaz80/Nostroma/releases/tag/v0.2.17.
The release has 30 of the 32 planned release files plus the signed Android APK (31 published assets); the Linux ARM64 Control package and engine are still to build.

- the app and the Terminal are 0.2.17;
- Control and the engine packages are 0.1.62;
- Windows x86_64 and Linux x86_64 have installers, Control packages and engines;
- Linux aarch64 has a Control package and a CUDA engine;
- the Windows and Linux CUDA, HIP and SYCL engines are in the release;
- the two DFlash2 drafter packs are in the release.

The block below is the release state for the Control packages and the installers: it is the only place with their
bytes, hashes and signatures. Do not repeat them in another block. All 12 engine packages and both `q4_lite` shape
packages are built from `9dd725c4`; the upload table has their bytes. The tag `v0.2.17`
names `fd6f6c10`, not `9dd725c4`; the moved tag is recorded in
[docs/data/release-exceptions.json](data/release-exceptions.json). The two tuned DFlash2 drafters
were rebuilt on 2026-12-10 (the earlier bytes exist in no release), with new sizes and SHA-256; see the asset table.
The 0.2.16 installer in the build output is a different local build.

## The Control packages and the installers

These are the bytes the rest of the page refers to.

| Item | Bytes | SHA-256 | Signature | State |
| --- | --- | --- | --- | --- |
| `nostroma-control-0.1.62-windows-x86_64.zip` | 72,579,943 | `d3e88c514d62d8a83576f64e100eb8788bab415e54a7ff996cc95855374da92d` | — | pins `0c0d563b…`/`4a187d5b…`; rebuilt from the current tree; matches the Control embedded in the installer; in `RELEASE/control` and `RELEASE/0.2.17/control` |
| `nostroma-control-0.1.62-linux-x86_64.tar.gz` | 97,639,466 | `b5a6f76c4751dcc071858e89259adc9c02b48bfc1279d38c1bc40c0b30f892d9` | — | pins PASS; rebuilt from the current tree; in `RELEASE/control` and `RELEASE/0.2.17/control` |
| `nostroma-control-0.1.62-linux-aarch64.tar.gz` | — | — | — | not built |
| `Nostroma-0.2.17-windows-x64-setup.exe` | 113,113,303 | `4b2836cf893ae27958abd039dccc28c2d1907fe72a63fc6a8738a4e079483907` | `0e8d41a6ea932e1e41ef6da2037d7e141ae8e6e99880b5ad06b8807794d75d80` | verified; embeds the Control; entry in `RELEASE/tauri-latest.json` |
| `Nostroma-0.2.17-linux-x86_64.AppImage` | 242,125,304 | `01fb50e062c2b333ede84e0ab653c0d059bee0568177a4f40db477306f9d9e10` | `68c15ca09b0974ab91a9946f9a5c499585919233e4944a8124f1690f1ea9a59c` | verified; entry in `RELEASE/tauri-latest.json` |
| `Nostroma-0.2.17-windows-x64-cuda13-setup.exe` | 656,928,826 | `475455704e1f54db715e3a6816fa565e2777965c5576184e67ff67ff85e3f0e0` | `073bfcc3b135f3a98f1c3e4838069d48d9f139e7a1f9218e320f24bbb1c30be5` | not an asset; still carries the old Control; rebuild only if published |

## The engine packages

All 12 engine packages are built from `9dd725c4`, signed and in `RELEASE/engine`: the two Windows CUDA packages, the
three Windows HIP packages (`rdna2`, `rdna3`, `rx9070`) and the seven Linux x86_64 packages (`cuda13`, `cuda12`,
`hip-rx9070`, `hip-rx7900`, `hip-rx6000`, `hip-halo`, `sycl`). Both CUDA 13 `q4_lite` shape packages (Windows and
Linux) are built from `9dd725c4`, signed and in `RELEASE/shapes`. `packaging/package_engine.py --verify`,
`packaging/binary_deps.py` and the Ed25519 signature check pass for all of them, and every `BUILD.json` names commit
`9dd725c44760`. Each Linux engine carries its `nostroma-vision` reader; the SYCL package bundles `libz.so.1` beside the
oneAPI runtime. The Linux engines were built and verified only, not started on real GPUs (`hip-rx6000` is built and not
tested on a real card). The CUDA 13 Windows package carries `nostroma-vision.exe` built from commit `9dd725c4`. The tag
`v0.2.17` names `fd6f6c10`, and the moved tag is recorded in
[docs/data/release-exceptions.json](data/release-exceptions.json), so `check_release_hygiene.py` passes with that
known record. `RELEASE/upload` holds the 30 release files and the release also carries the signed Android APK; 2 are still missing (the Linux ARM64 Control and engine); the signed
feed is sequence 2 and passes `verify-feed`.

`packaging/sha256sums.py` and `tools/release_page.py --write` fill the upload table from `RELEASE/upload/` after the
rest of the assets are built and signed.

## Before you start

- **The two private keys**, on the release PC only: `feed-key.json` (ed25519, for the feed and the engine packages) and
  `tauri-updater.key` (minisign, for the app updater). Their public halves are in the tree:
  `nostroma_control/update_keys.json` and `apps/desktop/src-tauri/tauri.conf.json`. No private key belongs in this
  repository.
- **A build box for each target.** A Windows box builds the Windows engines and Control package. A Linux x86_64 box
  builds the Linux x86_64 engines and Control package. A Linux aarch64 box builds the ARM64 engine and Control package.
- **Release notes.** The 0.2.17 notes are at [release-notes-0.2.17.md](release-notes-0.2.17.md). Their file table is
  filled after the upload exists. The 0.2.16 notes are archived at [release-notes-0.2.16.md](release-notes-0.2.16.md).
- **The signing key must sign the app version.** Use `--app-version 0.2.17` with `tauri signer sign`; the app refuses
  a signature that does not carry the version it was signed for.

## The assets

Every name below is flat in the release. The last column is the release answer. The Control packages and the
installers take their bytes, hashes and signatures from the block above.

| Asset | Made by | Notes | In 0.2.17 |
| --- | --- | --- | --- |
| `nostroma-feed.json`, `nostroma-feed.json.sig` | `packaging/feed_tool.py build-feed` | The signed feed every client reads | yes |
| `nostroma-feed-linux-aarch64.json`, `.sig` | A second `build-feed` with only the `linux-aarch64` entries, plus `--drafters` | Its own `sequence`, which must never go down; the Spark (`sm_121`) is a tuned set | yes |
| `install-manifest.txt` | `build-feed`, from `RELEASE/control/*.entry.json` | One line per Control package | yes |
| `install.sh`, `install.ps1` | Copies of `packaging/install.sh` and `packaging/install.ps1` | Their built-in address is the release folder | yes |
| `nostroma-control-<control version>-<platform>.tar.gz`, `nostroma-control-<control version>-<platform>.zip` | `apps/desktop/scripts/stage-control.py`, then `feed_tool.py pack-control` | `--format zip` for `windows-x86_64`; the archive must hold `bin/nostroma` | yes |
| `nostroma-engine-<engine version>-<platform>-<backend>[-<variant>].tar.gz` | The build script for the box, then `packaging/package_engine.py`, `feed_tool.py sign-package` and `feed_tool.py pack-engine` | One package per target and backend | yes |
| `nostroma-q4-lite-<engine version>-<platform>-<backend>[-<variant>].tar.gz` | The release workflow's Qwen4 shape jobs, then `feed_tool.py sign-package` and `feed_tool.py pack-engine` | The `q4_lite` engine for Qwen4-35B-A3B (Windows and Linux CUDA 13); listed in the feed's `shape_engines` member | yes |
| `Nostroma-<product version>-windows-x64-setup.exe` (+ `.sig`) | `npx tauri build --bundles nsis --config src-tauri/tauri.update.conf.json`, then `npx tauri signer sign --app-version <product version>` | No engine inside; it embeds Control | yes |
| `Nostroma-<product version>-linux-x86_64.AppImage` (+ `.sig`) | `npx tauri build --bundles appimage --config src-tauri/tauri.update.conf.json`, then `npx tauri signer sign --app-version <product version>` | No engine inside | yes |
| `qwen3.8-flash-next-dflash2.nostroma1.q4_0-selq4.pack` | `tools/dflash2_pack.py --q4_0 --q4_0-selector`, then `feed_tool.py pack-drafter` | `--backends metal,cuda,hip`; 339,694,592 bytes, SHA-256 `0c0d563b…f0e5` | yes |
| `qwen3.8-flash-next-dflash2.nostroma1.q4_0-bf16sel.pack` | `tools/dflash2_pack.py --q4_0`, then `feed_tool.py pack-drafter` | `--backends sycl`; 522,458,112 bytes, SHA-256 `4a187d5b…fb56` | yes |
| `SHA256SUMS.txt` | `packaging/sha256sums.py` | Run it last: it lists every file in the folder | yes |

An installer that carries the engine is built per card or per set, never for every card. The CUDA 13 variant is built
and signed locally, with engine 0.1.62, but it is not an asset of this release; its bytes are in the block above. See
[packaging/README.md](../packaging/README.md#an-installer-that-carries-the-engine-per-card).

0.2.17 does not carry the five frozen `dsv41` packages: the last published feed (`v0.2.16`) has no `dsv41` member, so
there is nothing to copy. They were for Nostroma 0.2.13 and earlier.

## Order

Steps 1-8 were completed for the 30 release files on 2026-12-20, and the signed Android APK was uploaded separately. Steps 1, 2 and 5 remain for the Linux ARM64
files if they are added to the release.

1. **Build and sign the engines.** Build each target on its own box. Run `packaging/package_engine.py --verify` and
   `packaging/binary_deps.py`, then `feed_tool.py sign-package` and `feed_tool.py pack-engine` into `RELEASE/engine`.
   All 12 engine packages are in `RELEASE/engine` and both `q4_lite` packages are in `RELEASE/shapes`, all built from
   `9dd725c4`. Only the Linux ARM64 engine is still to build, on an arm64 box.
2. **Build, stage and pack Control for all three platforms.** Windows and Linux x86_64 are in the block above; build
   the Linux ARM64 package. Run `apps/desktop/scripts/stage-control.py` and `stage-control.py --check` on each target.
   Pack each folder with `feed_tool.py pack-control --version 0.1.62` into `RELEASE/control`.
3. **Build and sign the installers.** The general Windows installer and the AppImage are in the block above and in the
   app JSON; the CUDA 13 variant is built and signed but not an asset. Rebuild the AppImage with
   `npx tauri build --bundles appimage --config src-tauri/tauri.update.conf.json`, then add it with
   `feed_tool.py set-app-platform`.
4. **Build and pack the two drafters.** Use `tools/dflash2_pack.py`, then `feed_tool.py pack-drafter` into
   `RELEASE/drafters`. The two tuned packs are built and in `RELEASE/upload`; check them against
   `data/dflash2-tuned/NOTICE.md`. The feed lists them.
5. **Build the feed.** Use a `sequence` above the last published feed. Pass `--engine`, `--control`, `--shapes`,
   `--models packaging`, `--app-json` and `--drafters`. Do not carry the `dsv41` packages: the last published feed has no `dsv41` member. The
   second `build-feed` for aarch64 (the file `nostroma-feed-linux-aarch64.json`) takes the same `--drafters`
   folder, or the DGX Spark, which runs the tuned drafter, never gets it.
6. **Verify.** Run `python packaging/feed_tool.py verify-feed RELEASE --pub nostroma_control/update_keys.json` and
   `python tools/release_manifest.py --check`. Check that the app entry points at `v0.2.17`, not `latest`.
7. **Assemble and upload.** Copy the installers, Control packages, engines, drafters, feed, signatures, install scripts
   and `install-manifest.txt` into one upload folder. Run `python packaging/check_assets.py RELEASE/upload` and
   `python packaging/sha256sums.py RELEASE/upload`.
   Upload as a draft, then download it again and verify `SHA256SUMS.txt`.
8. **Publish as Latest.** Done: `v0.2.17` is the latest release and the plain `latest/download` addresses resolve.
   The feed and its signature went last. The two drafter packs, the two feeds, the sequence and the HTTPS check are in
   [PUBLISH-0.2.17.md](PUBLISH-0.2.17.md).

   The tag-pinned addresses also work:

   ```sh
   https://github.com/earenbaz80/Nostroma/releases/download/v0.2.17/install.sh
   https://github.com/earenbaz80/Nostroma/releases/download/v0.2.17/install.ps1
   https://github.com/earenbaz80/Nostroma/releases/download/v0.2.17/nostroma-feed.json
   ```

   The plain addresses also resolve:

   ```sh
   https://github.com/earenbaz80/Nostroma/releases/latest/download/install.sh
   https://github.com/earenbaz80/Nostroma/releases/latest/download/install.ps1
   https://github.com/earenbaz80/Nostroma/releases/latest/download/nostroma-feed.json
   ```

   Check them all at once: `python tools/check_release_urls.py` fetches every address this checklist names and exits
   1 when one is missing or its size does not match the release; `--plan` prints the list without fetching.

## What the upload holds

The 30 files in `RELEASE/upload/`, with their sizes and SHA-256. `SHA256SUMS.txt` is the last one. The Android APK is published separately as `Nostroma-0.2.17-android-arm64.apk`.

<!-- release:files -->
| Asset | Bytes | SHA-256 |
| --- | --- | --- |
| `Nostroma-0.2.17-linux-x86_64.AppImage` | 242,125,304 | `01fb50e062c2b333ede84e0ab653c0d059bee0568177a4f40db477306f9d9e10` |
| `Nostroma-0.2.17-linux-x86_64.AppImage.sig` | 452 | `68c15ca09b0974ab91a9946f9a5c499585919233e4944a8124f1690f1ea9a59c` |
| `Nostroma-0.2.17-windows-x64-setup.exe` | 113,113,303 | `4b2836cf893ae27958abd039dccc28c2d1907fe72a63fc6a8738a4e079483907` |
| `Nostroma-0.2.17-windows-x64-setup.exe.sig` | 452 | `0e8d41a6ea932e1e41ef6da2037d7e141ae8e6e99880b5ad06b8807794d75d80` |
| `SHA256SUMS.txt` | 3,191 | `6ce5f136e8cda78e5eb6328eb88d082d265c5a38f822e065b42cd1c4362ad856` |
| `install-manifest.txt` | 277 | `2ea9622ad4da152b53c24e9098eb2e1b5532d4dcb614fbd55c0d483f7d349ccd` |
| `install.ps1` | 16,442 | `091a8dff48fd691f62bc57f2a876d2e03ab2cbed4fa194e9c00404737157c0e5` |
| `install.sh` | 11,937 | `9cbf5d70beff3f4179ac30748e0affb0c626a6e4a6d566a166ba3bf92fa0cbc5` |
| `nostroma-control-0.1.62-linux-x86_64.tar.gz` | 97,639,466 | `b5a6f76c4751dcc071858e89259adc9c02b48bfc1279d38c1bc40c0b30f892d9` |
| `nostroma-control-0.1.62-windows-x86_64.zip` | 72,579,943 | `d3e88c514d62d8a83576f64e100eb8788bab415e54a7ff996cc95855374da92d` |
| `nostroma-engine-0.1.62-linux-x86_64-cuda-cuda12.tar.gz` | 879,961,209 | `5f97ebe3c247b0cd4ff0d9382fcd1fc4072823ee3a07f1e6642f641fa960266b` |
| `nostroma-engine-0.1.62-linux-x86_64-cuda-cuda13.tar.gz` | 605,260,138 | `337dbfb63b698b55dcc2413641d122b09ad13e147adeedc16c10eb5da49fe844` |
| `nostroma-engine-0.1.62-linux-x86_64-hip-halo.tar.gz` | 176,170,679 | `0dd18d3c1fcd421ccf70beb5194d19d4e9e19b12842e9f2069fdc5fcda4d9590` |
| `nostroma-engine-0.1.62-linux-x86_64-hip-rx6000.tar.gz` | 205,896,674 | `7487f47c10e96fe041d5c093122c009fd7a67cc83267f81cc1d19889d7363488` |
| `nostroma-engine-0.1.62-linux-x86_64-hip-rx7900.tar.gz` | 253,366,698 | `e1cf2c525e52472136978982fa5f7a6b978810842674765c9896bf28c3fe61f9` |
| `nostroma-engine-0.1.62-linux-x86_64-hip-rx9070.tar.gz` | 412,137,097 | `2efb904ad9befc633775b125b39e1ca3000787373882715001cd82fc0d251f6f` |
| `nostroma-engine-0.1.62-linux-x86_64-sycl.tar.gz` | 192,713,886 | `d2bcc5e536381d1ff37becf268c93c36c741ee86a3b8a5bbef57fca017cafa62` |
| `nostroma-engine-0.1.62-windows-x86_64-cuda-cuda12.tar.gz` | 847,894,658 | `18e86abbee5902a3a270bcefd1c5f4ec8c15f7a44bffc1cc0be8e01e3070a7b9` |
| `nostroma-engine-0.1.62-windows-x86_64-cuda-cuda13.tar.gz` | 578,118,951 | `5578476b1c5c89cde2c5876135ecff419f7edceed6f5a6e65cf921adfdbab349` |
| `nostroma-engine-0.1.62-windows-x86_64-hip-rdna2.tar.gz` | 174,858,655 | `7eea3096b75c741d1b085b1a48df8ddbc06fde15978a31936d2923d9e62e24ed` |
| `nostroma-engine-0.1.62-windows-x86_64-hip-rdna3.tar.gz` | 281,464,952 | `1873dc7759aa82a9a6c99db206992bedb3d7081a4cd09de9a816c31bbcd84a59` |
| `nostroma-engine-0.1.62-windows-x86_64-hip-rx9070.tar.gz` | 572,101,851 | `7a5a8ddc8013647115dfd35f084578b9d457b43b9c335b5c43a93a99d19530cd` |
| `nostroma-feed-linux-aarch64.json` | 1,160 | `19a8a540ffb0fc4c920216aef2fb52ff404603f33adb193f588db2672592dcdd` |
| `nostroma-feed-linux-aarch64.json.sig` | 151 | `dcbc0d3b24e9ae0c627b4bcb0a1350d34482d84d4310c39ab13d5e84fa93951e` |
| `nostroma-feed.json` | 14,341 | `bc9fd64399e70910f895b9b6b44832b476552b060d1d45821278138368ffa8a5` |
| `nostroma-feed.json.sig` | 151 | `b1d1466bb43303735a4af9de2c7398aa9d6a7c72d23847e4b8a213b6fb9c1d86` |
| `nostroma-q4-lite-0.1.62-linux-x86_64-cuda-cuda13.tar.gz` | 510,019,644 | `c656f6e8a0be4d9d3c3cfa95cba1b36c83ec9001f6f2cb86e9a53e482e0f917a` |
| `nostroma-q4-lite-0.1.62-windows-x86_64-cuda-cuda13.tar.gz` | 485,504,939 | `4f3fdd75d22b8a5d46b670e51f72a18f0dcf4e893c1efe62105ddeb5f66ca582` |
| `qwen3.8-flash-next-dflash2.nostroma1.q4_0-bf16sel.pack` | 522,458,112 | `4a187d5b37a2d606b4ccbe74c1938389704a5ac7805918ae8f5859dffb4afb56` |
| `qwen3.8-flash-next-dflash2.nostroma1.q4_0-selq4.pack` | 339,694,592 | `0c0d563b23172bc12b2a6cde1d9432cdc077bafe9a4a8b34096cc2707283f0e5` |
<!-- /release:files -->

## What remains

- The Linux ARM64 Control package and the Linux ARM64 engine are not built: both need an arm64 box.
- `RELEASE/upload/` holds 30 release files, including `install.sh`, `install.ps1`, `install-manifest.txt` and
  `SHA256SUMS.txt` (30 files); the signed Android APK is a separate asset of the same release. `check_assets.py` reports 2 missing and 0 extra. The 2 missing assets are:
  - `nostroma-control-0.1.62-linux-aarch64.tar.gz`
  - `nostroma-engine-0.1.62-linux-aarch64-cuda-cuda13.tar.gz`

  The two tuned DFlash2 packs are in `RELEASE/upload` and the shared feed lists them. The Linux engines were built and
  verified only, not started on real GPUs (`hip-rx6000` is built and not tested on a real card).
- The two 0.2.17 feeds use sequence 2, above the published feed. The aarch64 feed lists the drafters only until its
  engine and Control exist.
- The fixed build commit is `9dd725c4` (it includes `10ce359c` and the feed work). The tag `v0.2.17` names
  `fd6f6c10`, not `9dd725c4`; the moved tag is recorded in `docs/data/release-exceptions.json`.
  `python tools/check_release_hygiene.py --tag v0.2.17` passes with that known record.
- `python tools/release_page.py --check`, `python tools/release_manifest.py --check` and
  `python packaging/feed_tool.py verify-feed RELEASE --pub nostroma_control/update_keys.json` pass with the tables filled.
