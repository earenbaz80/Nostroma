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

`package_engine.py --verify`, `binary_deps.py` and the Ed25519 signature check pass for both. The CUDA 13 package
carries `nostroma-vision.exe` built from commit `9dd725c4`. Both were rebuilt from `9dd725c4` and signed, and
`check_release_hygiene.py` passes. `RELEASE/upload` holds 17 assets; 17 are still missing.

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
| `nostroma-feed.json`, `nostroma-feed.json.sig` | `packaging/feed_tool.py build-feed` | The signed feed every client reads | built: sequence 2, 2 engines, 2 Control packages, app yes, 2 drafters; signature verified locally |
| `nostroma-feed-linux-aarch64.json`, `.sig` | A second `build-feed` with only the `linux-aarch64` entries, plus `--drafters` | Its own `sequence`, which must never go down; the Spark (`sm_121`) is a tuned set | built: sequence 2, 2 drafters; no engine or Control until the ARM64 builds exist; signature verified locally |
| `install-manifest.txt` | `build-feed`, from `RELEASE/control/*.entry.json` | One line per Control package | built: linux-x86_64 and windows-x86_64 Control |
| `install.sh`, `install.ps1` | Copies of `packaging/install.sh` and `packaging/install.ps1` | Their built-in address is the release folder | in `RELEASE/upload` |
| `nostroma-control-<control version>-<platform>.zip` / `.tar.gz` | `apps/desktop/scripts/stage-control.py`, then `feed_tool.py pack-control` | `--format zip` for `windows-x86_64`; the archive must hold `bin/nostroma` | Windows and Linux x86_64 built; see the block; Linux aarch64 not built |
| `nostroma-engine-<engine version>-<platform>-<backend>[-<variant>].tar.gz` | The build script for the box, then `packaging/package_engine.py`, `feed_tool.py sign-package` and `feed_tool.py pack-engine` | One package per target and backend | Windows CUDA 12 and 13 built and signed; the other 11 not built |
| `Nostroma-<product version>-windows-x64-setup.exe` (+ `.sig`) | `npx tauri build --bundles nsis --config src-tauri/tauri.update.conf.json`, then `npx tauri signer sign --app-version <product version>` | No engine inside; it embeds Control | built and signed; see the block; the CUDA 13 variant is not an asset |
| `Nostroma-<product version>-linux-x86_64.AppImage` (+ `.sig`) | `npx tauri build --bundles appimage --config src-tauri/tauri.update.conf.json`, then `npx tauri signer sign --app-version <product version>` | No engine inside | built and signed; see the block |
| `qwen3.8-flash-next-dflash2.nostroma1.q4_0-selq4.pack` | `tools/dflash2_pack.py --q4_0 --q4_0-selector`, then `feed_tool.py pack-drafter` | `--backends metal,cuda,hip`; 339,694,592 bytes, SHA-256 `0c0d563b…f0e5` | built; in `RELEASE/upload` |
| `qwen3.8-flash-next-dflash2.nostroma1.q4_0-bf16sel.pack` | `tools/dflash2_pack.py --q4_0`, then `feed_tool.py pack-drafter` | `--backends sycl`; 522,458,112 bytes, SHA-256 `4a187d5b…fb56` | built; in `RELEASE/upload` |
| `nostroma-dsv41-<version>-<platform>-<backend>[-<variant>].tar.gz` | `build-feed --carry-dsv41 <previous feed> --carry-dsv41-base <URL>` | Only for 0.2.13 and earlier clients | carry from previous |
| `SHA256SUMS.txt` | `packaging/sha256sums.py` | Run it last: it lists every file in the folder | written: 17 files |

An installer that carries the engine is built per card or per set, never for every card. The CUDA 13 variant is built
and signed locally, with engine 0.1.62, but it is not an asset of this release; its bytes are in the block above. See
[packaging/README.md](../packaging/README.md#an-installer-that-carries-the-engine-per-card).

The five frozen `dsv41` packages are carried from the previous release, not rebuilt.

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
5. **Build the feed.** Use a `sequence` above the last published feed. Pass `--engine`, `--control`, `--app-json` and
   `--drafters`. Carry the `dsv41` packages from the previous feed only if an older client still needs them. The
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

## What remains

- The Linux ARM64 Control package and the other 11 engine packages are not built.
- `RELEASE/upload/` holds 17 assets, including `install.sh`, `install.ps1`, `install-manifest.txt` and
  `SHA256SUMS.txt` (17 files). `check_assets.py` reports 17 missing and 0 extra. The 17 missing assets are:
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
  - `nostroma-dsv41-0.1.59-linux-aarch64-cuda-cuda13.tar.gz`
  - `nostroma-dsv41-0.1.59-linux-x86_64-cuda-cuda13.tar.gz`
  - `nostroma-dsv41-0.1.59-linux-x86_64-hip-rx9070.tar.gz`
  - `nostroma-dsv41-0.1.59-windows-x86_64-cuda-cuda13.tar.gz`
  - `nostroma-dsv41-0.1.59-windows-x86_64-hip-rdna3.tar.gz`

  The 12 are built; the five `dsv41` are carried from the previous release. The two tuned DFlash2 packs are in
  `RELEASE/upload` and the shared feed lists them.
- The two 0.2.17 feeds use sequence 2, above the published feed. The aarch64 feed lists the drafters only until its
  engine and Control exist.
- The fixed build commit is `9dd725c4` (it includes `10ce359c` and the feed work). The annotated tag `v0.2.17`
  names it, and `python tools/check_release_hygiene.py --tag v0.2.17 --built-commit 9dd725c4…` passes.
- Until the notes' file table is filled, `python tools/release_page.py --check` cannot pass.
