# Release checklist: 0.2.17

This page is for the person with the release PC and the signing keys. It prepares the next full release. Nothing here
builds, signs or uploads anything by itself.

The 0.2.16 record is [release-notes-0.2.16-checklist.md](release-notes-0.2.16-checklist.md).

The Linux build steps for the missing files are in [packaging/HANDOFF-LINUX-0.2.17.md](../packaging/HANDOFF-LINUX-0.2.17.md).

## Scope of 0.2.17

0.2.17 is the next full release:

- the app and the Terminal are 0.2.17;
- Control and the engine packages are 0.1.62;
- Windows x86_64 and Linux x86_64 have installers, Control packages and engines;
- Linux aarch64 has a Control package and a CUDA engine;
- the Windows and Linux CUDA, HIP and SYCL engines are in the release;
- the two DFlash2 drafter packs are in the release.

The block below is the release state for the Control packages and the installers: it is the only place with their
bytes, hashes and signatures. Do not repeat them in another block. The two Windows CUDA engine packages are rebuilt
from `9dd725c4`; the engine section has their bytes. The two tuned DFlash2 drafters
were rebuilt on 2026-12-10 (the earlier bytes exist in no release), with new sizes and SHA-256; see the asset table.
The 0.2.16 installer in the build output is a different local build.

## The Control packages and the installers

These are the bytes the rest of the page refers to.

| Item | Bytes | SHA-256 | Signature | State |
| --- | --- | --- | --- | --- |
| `nostroma-control-0.1.62-windows-x86_64.zip` | 72,507,254 | `0474481568417fc816727ef0d906f10071b0241b66a36bbb366646fcb47e3250` | — | pins `0c0d563b…`/`4a187d5b…`; in `RELEASE/control` and `RELEASE/0.2.17/control` |
| `nostroma-control-0.1.62-linux-x86_64.tar.gz` | 97,570,987 | `9558367f7d3bafcfbb0bcbce87192baba7b6745ea2f2015f40a54e3255978af9` | — | pins PASS; in `RELEASE/control` |
| `nostroma-control-0.1.62-linux-aarch64.tar.gz` | — | — | — | not built |
| `Nostroma-0.2.17-windows-x64-setup.exe` | 112,373,128 | `61dcb2e7a18cc356b0a4658222905e590968aa42ed1e7f97b86cb1fccf7e5880` | `e694f73ab9fa8eb368c22590fcefe69f1cd5c07a83f18245936d5af951ab030c` | verified; embeds the Control; entry in `RELEASE/tauri-latest.json` |
| `Nostroma-0.2.17-linux-x86_64.AppImage` | 241,183,224 | `c5220f5ddd2e10ea8b62fec44b6d55634dac2bf7ba5dfbddf4c293227f925292` | `678514e4645844afd22ac10eac98f93d225883564c95846bd90c189863f437a3` | verified; entry in `RELEASE/tauri-latest.json` |
| `Nostroma-0.2.17-windows-x64-cuda13-setup.exe` | 656,928,826 | `475455704e1f54db715e3a6816fa565e2777965c5576184e67ff67ff85e3f0e0` | `073bfcc3b135f3a98f1c3e4838069d48d9f139e7a1f9218e320f24bbb1c30be5` | not an asset; still carries the old Control; rebuild only if published |

## The engine packages

The two Windows CUDA engine packages are built, signed and in `RELEASE/engine`:

| Engine package | Bytes | SHA-256 |
| --- | --- | --- |
| `nostroma-engine-0.1.62-windows-x86_64-cuda-cuda12.tar.gz` | 847,894,658 | `18e86abbee5902a3a270bcefd1c5f4ec8c15f7a44bffc1cc0be8e01e3070a7b9` |
| `nostroma-engine-0.1.62-windows-x86_64-cuda-cuda13.tar.gz` | 578,118,951 | `5578476b1c5c89cde2c5876135ecff419f7edceed6f5a6e65cf921adfdbab349` |

`packaging/package_engine.py --verify`, `packaging/binary_deps.py` and the Ed25519 signature check pass for both. The CUDA 13 package
carries `nostroma-vision.exe` built from commit `9dd725c4`. Both were rebuilt from `9dd725c4` and signed, and
`check_release_hygiene.py` passes. `RELEASE/upload` holds 18 assets; 12 are still missing.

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
| `nostroma-q4-lite-<engine version>-<platform>-<backend>[-<variant>].tar.gz` | The release workflow's Qwen4 shape jobs, then `feed_tool.py sign-package` and `feed_tool.py pack-engine` | The `q4_lite` engine for Qwen4-35B-A3B (Windows and Linux CUDA 13); listed in the feed's `shape_engines` member | no |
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

1. **Build and sign the engines.** Build each target on its own box. Run `packaging/package_engine.py --verify` and
   `packaging/binary_deps.py`, then `feed_tool.py sign-package` and `feed_tool.py pack-engine` into `RELEASE/engine`.
   The two Windows CUDA packages are in `RELEASE/engine`, rebuilt from `9dd725c4`. The 11 remaining packages are the
   Linux x86_64 and aarch64 CUDA ones, the four Linux HIP ones, the Linux SYCL one and the three Windows HIP ones.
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
   and `install-manifest.txt` into one upload folder. Run `packaging/check_assets.py` and `packaging/sha256sums.py`.
   Upload as a draft, then download it again and verify `SHA256SUMS.txt`.
8. **Publish as Latest.** 0.2.17 is the release that resolves the plain `latest/download` addresses. Upload the feed
   and its signature last, then publish it as the latest release. The two drafter packs, the two feeds, the sequence
   and the HTTPS check are in [PUBLISH-0.2.17.md](PUBLISH-0.2.17.md).

   The tag-pinned addresses are the ones that work before the release is Latest:

   ```sh
   https://github.com/earenbaz80/Nostroma/releases/download/v0.2.17/install.sh
   https://github.com/earenbaz80/Nostroma/releases/download/v0.2.17/install.ps1
   https://github.com/earenbaz80/Nostroma/releases/download/v0.2.17/nostroma-feed.json
   ```

   After publishing as Latest, the plain addresses resolve:

   ```sh
   https://github.com/earenbaz80/Nostroma/releases/latest/download/install.sh
   https://github.com/earenbaz80/Nostroma/releases/latest/download/install.ps1
   https://github.com/earenbaz80/Nostroma/releases/latest/download/nostroma-feed.json
   ```

   Check them all at once: `python tools/check_release_urls.py` fetches every address this checklist names and exits
   1 when one is missing or its size does not match the release; `--plan` prints the list without fetching.

## What the upload holds

The 18 files in `RELEASE/upload/`, with their sizes and SHA-256. `SHA256SUMS.txt` is the last one.

<!-- release:files -->
| Asset | Bytes | SHA-256 |
| --- | --- | --- |
| `Nostroma-0.2.17-linux-x86_64.AppImage` | 241,183,224 | `c5220f5ddd2e10ea8b62fec44b6d55634dac2bf7ba5dfbddf4c293227f925292` |
| `Nostroma-0.2.17-linux-x86_64.AppImage.sig` | 452 | `678514e4645844afd22ac10eac98f93d225883564c95846bd90c189863f437a3` |
| `Nostroma-0.2.17-windows-x64-setup.exe` | 112,373,128 | `61dcb2e7a18cc356b0a4658222905e590968aa42ed1e7f97b86cb1fccf7e5880` |
| `Nostroma-0.2.17-windows-x64-setup.exe.sig` | 452 | `e694f73ab9fa8eb368c22590fcefe69f1cd5c07a83f18245936d5af951ab030c` |
| `SHA256SUMS.txt` | 1,747 | `3c313d9c06a98c5aac531688afff237a2c57b28eadc72693802946fc36debf7f` |
| `install-manifest.txt` | 277 | `74c2aae394ebfffe3d3466c156d90ee2f77c28a8b3198ca7eb73de901c6ff76f` |
| `install.ps1` | 16,217 | `e7b4aa7344440b70ca05a0fa405f39c272ff73d37f102cca77ea8a4d9aa91ed4` |
| `install.sh` | 11,937 | `9cbf5d70beff3f4179ac30748e0affb0c626a6e4a6d566a166ba3bf92fa0cbc5` |
| `nostroma-control-0.1.62-linux-x86_64.tar.gz` | 97,570,987 | `9558367f7d3bafcfbb0bcbce87192baba7b6745ea2f2015f40a54e3255978af9` |
| `nostroma-control-0.1.62-windows-x86_64.zip` | 72,507,254 | `0474481568417fc816727ef0d906f10071b0241b66a36bbb366646fcb47e3250` |
| `nostroma-engine-0.1.62-windows-x86_64-cuda-cuda12.tar.gz` | 847,894,658 | `18e86abbee5902a3a270bcefd1c5f4ec8c15f7a44bffc1cc0be8e01e3070a7b9` |
| `nostroma-engine-0.1.62-windows-x86_64-cuda-cuda13.tar.gz` | 578,118,951 | `5578476b1c5c89cde2c5876135ecff419f7edceed6f5a6e65cf921adfdbab349` |
| `nostroma-feed-linux-aarch64.json` | 1,160 | `19a8a540ffb0fc4c920216aef2fb52ff404603f33adb193f588db2672592dcdd` |
| `nostroma-feed-linux-aarch64.json.sig` | 151 | `dcbc0d3b24e9ae0c627b4bcb0a1350d34482d84d4310c39ab13d5e84fa93951e` |
| `nostroma-feed.json` | 4,757 | `d884fcf52d4ec1befb10ce4e9a4971855da889d881691c96488705e1aed12cd1` |
| `nostroma-feed.json.sig` | 151 | `2d79b0663584646d7542607b50e088e5190ce4685dd1eac747bc2475c2edaa03` |
| `qwen3.8-flash-next-dflash2.nostroma1.q4_0-bf16sel.pack` | 522,458,112 | `4a187d5b37a2d606b4ccbe74c1938389704a5ac7805918ae8f5859dffb4afb56` |
| `qwen3.8-flash-next-dflash2.nostroma1.q4_0-selq4.pack` | 339,694,592 | `0c0d563b23172bc12b2a6cde1d9432cdc077bafe9a4a8b34096cc2707283f0e5` |
<!-- /release:files -->

## What remains

- The Linux ARM64 Control package and the other 11 engine packages are not built.
- `RELEASE/upload/` holds 18 assets, including `install.sh`, `install.ps1`, `install-manifest.txt` and
  `SHA256SUMS.txt` (18 files). `check_assets.py` reports 12 missing and 0 extra. The 12 missing assets are:
  - `nostroma-control-0.1.62-linux-aarch64.tar.gz`
  - `nostroma-engine-0.1.62-linux-aarch64-cuda-cuda13.tar.gz`
  - `nostroma-engine-0.1.62-linux-x86_64-cuda-cuda12.tar.gz`
  - `nostroma-engine-0.1.62-linux-x86_64-cuda-cuda13.tar.gz`
  - `nostroma-engine-0.1.62-linux-x86_64-hip-halo.tar.gz`
  - `nostroma-engine-0.1.62-linux-x86_64-hip-rx6000.tar.gz`
  - `nostroma-engine-0.1.62-linux-x86_64-hip-rx7900.tar.gz`
  - `nostroma-engine-0.1.62-linux-x86_64-hip-rx9070.tar.gz`
  - `nostroma-engine-0.1.62-linux-x86_64-sycl.tar.gz`
  - `nostroma-engine-0.1.62-windows-x86_64-hip-rdna2.tar.gz`
  - `nostroma-engine-0.1.62-windows-x86_64-hip-rdna3.tar.gz`
  - `nostroma-engine-0.1.62-windows-x86_64-hip-rx9070.tar.gz`

  The two tuned DFlash2 packs are in `RELEASE/upload` and the shared feed lists them.
- The two 0.2.17 feeds use sequence 2, above the published feed. The aarch64 feed lists the drafters only until its
  engine and Control exist.
- The fixed build commit is `9dd725c4` (it includes `10ce359c` and the feed work). The annotated tag `v0.2.17`
  names it, and `python tools/check_release_hygiene.py --tag v0.2.17 --built-commit 9dd725c4…` passes.
- Until the notes' file table is filled, `python tools/release_page.py --check` cannot pass.
