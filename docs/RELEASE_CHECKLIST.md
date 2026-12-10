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

The general Windows installer is rebuilt with the new Control and signed again. The CUDA 13 variant is built and
signed but is not an asset of this release; it still carries the old Control. The Windows Control package is rebuilt
from `9dd725c4` (72,507,254 bytes, SHA-256 `04744815…`, pins `0c0d563b…`/`4a187d5b…`). The two Windows CUDA engine
packages are built, signed and in `RELEASE/engine`. The Linux installer, the Linux Control packages, the other
11 engine packages and the feed are not built. The two tuned DFlash2 drafters were rebuilt
on 2026-12-10 (the earlier bytes exist in no release), with new sizes and SHA-256; see the asset table. The 0.2.16 installer
in the build output is a different local build.

## What the upload holds

The general Windows installer is built and signed and is the asset of this release. The CUDA 13 variant is built and
signed locally, but it is not an asset:

| Installer | Bytes | SHA-256 | Signature SHA-256 |
| --- | --- | --- | --- |
| `Nostroma-0.2.17-windows-x64-setup.exe` | 112,379,844 | `73e9e1036a9ca269aca0c18323135ba7ba6c47f07e32a9377a66c5d066ad8c90` | `0cb833b29d7f0b3c87d1269b89bedc26d98be8991d1172ecf38cca7ae6d0c4f3` |
| `Nostroma-0.2.17-windows-x64-cuda13-setup.exe` (not an asset) | 656,928,826 | `475455704e1f54db715e3a6816fa565e2777965c5576184e67ff67ff85e3f0e0` | `073bfcc3b135f3a98f1c3e4838069d48d9f139e7a1f9218e320f24bbb1c30be5` |

Both signatures were verified with `feed_tool.py set-app-platform`. The Windows Control package is rebuilt from
`9dd725c4`: `nostroma-control-0.1.62-windows-x86_64.zip`, 72,507,254 bytes, SHA-256
`0474481568417fc816727ef0d906f10071b0241b66a36bbb366646fcb47e3250`, with `TUNED_SHA256 = 0c0d563b…` and
`TUNED_BF16_SHA256 = 4a187d5b…` inside. The two Windows CUDA engine packages are built, signed and in
`RELEASE/engine`:

| Engine package | Bytes | SHA-256 |
| --- | --- | --- |
| `nostroma-engine-0.1.62-windows-x86_64-cuda-cuda12.tar.gz` | 847,894,658 | `1d03cb54ac8fdd68639ce19c2757ad2497014eb74cc27c5898bc5b1429928831` |
| `nostroma-engine-0.1.62-windows-x86_64-cuda-cuda13.tar.gz` | 578,118,886 | `a148057cc3a6b9b1bf3410aef22e03c610f1859d63a70fc95236f16f02c009b1` |

`package_engine.py --verify`, `binary_deps.py` and the Ed25519 signature check pass for both. The CUDA 13 package
carries `nostroma-vision.exe` built from commit `addfe9de7ae7` for the package's architectures. No 0.2.17 upload
folder exists yet.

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

Every name below is flat in the release. The last column is the release answer. The general Windows installer is
rebuilt with the new Control and signed; the CUDA 13 variant is built and signed but not an asset; the Windows Control
package is rebuilt and verified; the two Windows CUDA engine packages are built and signed; the other rows are not built.

| Asset | Made by | Notes | In 0.2.17 |
| --- | --- | --- | --- |
| `nostroma-feed.json`, `nostroma-feed.json.sig` | `packaging/feed_tool.py build-feed` | The signed feed every client reads | not built |
| `nostroma-feed-linux-aarch64.json`, `.sig` | A second `build-feed` with only the `linux-aarch64` entries, plus `--drafters` | Its own `sequence`, which must never go down; the Spark (`sm_121`) is a tuned set | not built |
| `install-manifest.txt` | `build-feed`, from `RELEASE/control/*.entry.json` | One line per Control package | not built |
| `install.sh`, `install.ps1` | Copies of `packaging/install.sh` and `packaging/install.ps1` | Their built-in address is the release folder | not built |
| `nostroma-control-<control version>-<platform>.zip` / `.tar.gz` | `apps/desktop/scripts/stage-control.py`, then `feed_tool.py pack-control` | `--format zip` for `windows-x86_64`; the archive must hold `bin/nostroma` | Windows rebuilt and verified (72,507,254 bytes, `04744815…`, pins `0c0d563b…`/`4a187d5b…`); Linux not built |
| `nostroma-engine-<engine version>-<platform>-<backend>[-<variant>].tar.gz` | The build script for the box, then `packaging/package_engine.py`, `feed_tool.py sign-package` and `feed_tool.py pack-engine` | One package per target and backend | Windows CUDA 12 and 13 built and signed; the other 11 not built |
| `Nostroma-<product version>-windows-x64-setup.exe` (+ `.sig`) | `npx tauri build --bundles nsis --config src-tauri/tauri.update.conf.json`, then `npx tauri signer sign --app-version <product version>` | No engine inside; it embeds Control | rebuilt with the new Control and signed (112,379,844 bytes, `73e9e103…`); the CUDA 13 variant is not an asset |
| `Nostroma-<product version>-linux-x86_64.AppImage` (+ `.sig`) | `npx tauri build --bundles appimage --config src-tauri/tauri.update.conf.json`, then `npx tauri signer sign --app-version <product version>` | No engine inside | not built |
| `qwen3.8-flash-next-dflash2.nostroma1.q4_0-selq4.pack` | `tools/dflash2_pack.py --q4_0 --q4_0-selector`, then `feed_tool.py pack-drafter` | `--backends metal,cuda,hip`; 339,694,592 bytes, SHA-256 `0c0d563b…f0e5` | built locally |
| `qwen3.8-flash-next-dflash2.nostroma1.q4_0-bf16sel.pack` | `tools/dflash2_pack.py --q4_0`, then `feed_tool.py pack-drafter` | `--backends sycl`; 522,458,112 bytes, SHA-256 `4a187d5b…fb56` | built locally |
| `nostroma-dsv41-<version>-<platform>-<backend>[-<variant>].tar.gz` | `build-feed --carry-dsv41 <previous feed> --carry-dsv41-base <URL>` | Only for 0.2.13 and earlier clients | carry from previous |
| `SHA256SUMS.txt` | `packaging/sha256sums.py` | Run it last: it lists every file in the folder | not built |

An installer that carries the engine is built per card or per set, never for every card. The CUDA 13 variant is built
and signed locally, with engine 0.1.62, but it is not an asset of this release. See
[packaging/README.md](../packaging/README.md#an-installer-that-carries-the-engine-per-card).

The five frozen `dsv41` packages are carried from the previous release, not rebuilt.

## Order

1. **Build and sign the engines.** Build each target on its own box. Run `packaging/package_engine.py --verify` and
   `packaging/binary_deps.py`, then `feed_tool.py sign-package` and `feed_tool.py pack-engine` into `RELEASE/engine`.
   The two Windows CUDA packages are done and in `RELEASE/engine`. The 11 remaining packages are the Linux x86_64 and
   aarch64 CUDA ones, the four Linux HIP ones, the Linux SYCL one and the three Windows HIP ones.
2. **Build, stage and pack Control for all three platforms.** The Windows package is rebuilt from `9dd725c4`:
   72,507,254 bytes, SHA-256 `04744815…`, pins `0c0d563b…`/`4a187d5b…`. Build the Linux x86_64 and Linux ARM64
   packages. Run `apps/desktop/scripts/stage-control.py` and `stage-control.py --check` on each target. Pack each folder
   with `feed_tool.py pack-control --version 0.1.62` into `RELEASE/control`.
3. **Build and sign the installers.** The general Windows installer is rebuilt with the new Control, signed and already
   in the app JSON; the CUDA 13 variant is built and signed but not an asset. Build and sign the Linux AppImage with
   `npx tauri build --bundles appimage --config src-tauri/tauri.update.conf.json`, then add it to the app JSON with
   `feed_tool.py set-app-platform`.
4. **Build and pack the two drafters.** Use `tools/dflash2_pack.py`, then `feed_tool.py pack-drafter` into
   `RELEASE/drafters`. The two tuned packs are in no release: no asset, tag or folder holds them, so they cannot be
   downloaded. Bring the bytes, check them against `data/dflash2-tuned/NOTICE.md`, and put them in `RELEASE/drafters`
   before step 5, because the feed lists them.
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

- The general Windows installer (112,379,844 bytes, `73e9e103…`) and the Windows Control (72,507,254 bytes,
  `04744815…`) are rebuilt from `9dd725c4` and verified. The CUDA 13 variant still carries the old Control, is not an
  asset, and needs a rebuild only if it is published. The two Windows CUDA engine packages are built and signed in
  `RELEASE/engine`. The Linux installer, the Linux Control packages, the other 11 engine packages, the feeds and the
  support files are not built.
- The two tuned DFlash2 packs are built locally but are in no release. Put them in `RELEASE/drafters` and upload them
  before the feed is built.
- No `RELEASE/upload/` folder or `SHA256SUMS.txt` exists for 0.2.17.
- The 0.2.17 feed has no `sequence` yet. It must be higher than the last published feed; the Linux aarch64 feed has its own sequence.
- The fixed build commit is `9dd725c4` (it includes `10ce359c` and the feed work); the `v0.2.17` tag does not exist
  yet. `python tools/check_release_hygiene.py --tag v0.2.17 --built-commit 9dd725c4…` must pass before signing.
- Until the upload exists and the notes' file table is filled, `python tools/release_page.py --check` cannot pass.
