# Release checklist: 0.2.17

This page is for the person with the release PC and the signing keys. It prepares the next full release. Nothing here
builds, signs or uploads anything by itself.

The 0.2.16 record is [release-notes-0.2.16-checklist.md](release-notes-0.2.16-checklist.md).

## Scope of 0.2.17

0.2.17 is the next full release:

- the app and the Terminal are 0.2.17;
- Control and the engine packages are 0.1.62;
- Windows x86_64 and Linux x86_64 have installers, Control packages and engines;
- Linux aarch64 has a Control package and a CUDA engine;
- the Windows and Linux CUDA, HIP and SYCL engines are in the release;
- the two DFlash2 drafter packs are in the release.

No 0.2.17 asset is built or signed yet. The 0.2.16 installer in the build output is a different, unsigned local build.

## What the upload holds

No 0.2.17 upload folder exists yet. `packaging/sha256sums.py` and `tools/release_page.py --write` fill this section
from the files in `RELEASE/upload/` after the assets are built and signed.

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

Every name below is flat in the release. The last column is the release answer. No asset is built yet.

| Asset | Made by | Notes | In 0.2.17 |
| --- | --- | --- | --- |
| `nostroma-feed.json`, `nostroma-feed.json.sig` | `packaging/feed_tool.py build-feed` | The signed feed every client reads | not built |
| `nostroma-feed-linux-aarch64.json`, `.sig` | A second `build-feed` with only the `linux-aarch64` entries | Its own `sequence`, which must never go down | not built |
| `install-manifest.txt` | `build-feed`, from `RELEASE/control/*.entry.json` | One line per Control package | not built |
| `install.sh`, `install.ps1` | Copies of `packaging/install.sh` and `packaging/install.ps1` | Their built-in address is the release folder | not built |
| `nostroma-control-<control version>-<platform>.tar.gz` | `apps/desktop/scripts/stage-control.py`, then `feed_tool.py pack-control` | `--format zip` for `windows-x86_64`; the archive must hold `bin/nostroma` | not built |
| `nostroma-engine-<engine version>-<platform>-<backend>[-<variant>].tar.gz` | The build script for the box, then `packaging/package_engine.py`, `feed_tool.py sign-package` and `feed_tool.py pack-engine` | One package per target and backend | not built |
| `Nostroma-<product version>-windows-x64-setup.exe` (+ `.sig`) | `npx tauri build --bundles nsis --config src-tauri/tauri.update.conf.json`, then `npx tauri signer sign --app-version <product version>` | No engine inside | not built |
| `Nostroma-<product version>-linux-x86_64.AppImage` (+ `.sig`) | `npx tauri build --bundles appimage --config src-tauri/tauri.update.conf.json`, then `npx tauri signer sign --app-version <product version>` | No engine inside | not built |
| `qwen3.8-flash-next-dflash2.nostroma1.q4_0-selq4.pack` | `tools/dflash2_pack.py --q4_0 --q4_0-selector`, then `feed_tool.py pack-drafter` | `--backends metal,cuda,hip` | not built |
| `qwen3.8-flash-next-dflash2.nostroma1.q4_0-bf16sel.pack` | `tools/dflash2_pack.py --q4_0`, then `feed_tool.py pack-drafter` | `--backends sycl` | not built |
| `nostroma-dsv41-<version>-<platform>-<backend>[-<variant>].tar.gz` | `build-feed --carry-dsv41 <previous feed> --carry-dsv41-base <URL>` | Only for 0.2.13 and earlier clients | not built |
| `SHA256SUMS.txt` | `packaging/sha256sums.py` | Run it last: it lists every file in the folder | not built |

An installer that carries the engine is built per card or per set, never for every card. It is not an asset of this
release. See [packaging/README.md](../packaging/README.md#an-installer-that-carries-the-engine-per-card).

## Order

1. **Build and sign the engines.** Build each target on its own box. Run `packaging/package_engine.py --verify` and
   `packaging/binary_deps.py`, then `feed_tool.py sign-package` and `feed_tool.py pack-engine` into `RELEASE/engine`.
2. **Build, stage and pack Control for all three platforms.** Run `apps/desktop/scripts/stage-control.py` and
   `stage-control.py --check` on each target. Pack each folder with `feed_tool.py pack-control --version 0.1.62` into
   `RELEASE/control`.
3. **Build and sign the two installers.** Use `npx tauri build --bundles nsis` on Windows and `--bundles appimage` on
   Linux, both with `src-tauri/tauri.update.conf.json`. Sign with `tauri signer sign --app-version 0.2.17`. Add each
   installer to the app JSON with `feed_tool.py set-app-platform`.
4. **Build and pack the two drafters.** Use `tools/dflash2_pack.py`, then `feed_tool.py pack-drafter` into
   `RELEASE/drafters`.
5. **Build the feed.** Use a `sequence` above the last published feed. Pass `--engine`, `--control`, `--app-json` and
   `--drafters`. Carry the `dsv41` packages from the previous feed only if an older client still needs them.
6. **Verify.** Run `python packaging/feed_tool.py verify-feed RELEASE --pub nostroma_control/update_keys.json` and
   `python tools/release_manifest.py --check`. Check that the app entry points at `v0.2.17`, not `latest`.
7. **Assemble and upload.** Copy the installers, Control packages, engines, drafters, feed, signatures, install scripts
   and `install-manifest.txt` into one upload folder. Run `packaging/check_assets.py` and `packaging/sha256sums.py`.
   Upload as a draft, then download it again and verify `SHA256SUMS.txt`.
8. **Publish as Latest.** 0.2.17 is the release that resolves the plain `latest/download` addresses. Upload the feed
   and its signature last, then publish it as the latest release.

## What is missing before signing

- `feed-key.json` and `tauri-updater.key` are outside this tree, in `nostroma-keys/`. Keep them out of git.
- No 0.2.17 installer, Control package, engine package or drafter pack is built.
- No `RELEASE/upload/` folder or `SHA256SUMS.txt` exists for 0.2.17.
- The 0.2.17 feed has no `sequence` yet. It must be higher than the last published feed; the Linux aarch64 feed has its own sequence.
- No fixed build commit or `v0.2.17` tag exists. `python tools/check_release_hygiene.py --tag v0.2.17 --built-commit <sha>` must pass before signing.
- Until the upload exists and the notes' file table is filled, `python tools/release_page.py --check` cannot pass.
