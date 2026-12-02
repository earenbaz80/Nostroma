# First release: the checklist

What a first release of `earenbaz80/Nostroma` needs, which file of `packaging/` makes each asset, and the order to build
and publish them. This page is for the person with the release PC and the signing keys. Nothing here builds, signs or
uploads anything by itself.

## The scope of 0.2.16

0.2.16 is published as a **pre-release** and covers **Windows x86_64 with an NVIDIA card**, CUDA 13 and CUDA 12. That
is one installer, one Control package and two engine packages. Everything else waits for **0.2.17**: Linux x86_64 and
ARM64, the AMD (HIP) and Intel Arc (SYCL) engines, the Linux installers and Control packages, and the two DFlash2
drafter packs. A page that offers a Linux, AMD, Intel Arc or ARM64 download for 0.2.16 is wrong.

Where this release stands today:

- **Built and signed, the app and the Terminal:** `Nostroma-0.2.16-windows-x64-setup.exe` (112,064,846 bytes) and its `.sig`, and
  `nostroma-control-0.1.62-windows-x86_64.zip` (72,499,229 bytes). `RELEASE/tauri-latest.json` carries the Windows
  entry and `set-app-platform` printed `signature verified`.
- **Built and signed:** the two Windows CUDA engine packages, `nostroma-engine-0.1.62-windows-x86_64-cuda-cuda13.tar.gz`
  (578,117,981 bytes, sha256 `ac3237d6a4704797d519871f41260eb86bc1d1ca16352b7f9291de67e65e725b`) and
  `nostroma-engine-0.1.62-windows-x86_64-cuda-cuda12.tar.gz` (847,894,950 bytes, sha256
  `e646087202694c608642796119cc2d5b9675c5f2b791802ecfdeec59c6c099aa`), both in `RELEASE/engine/`. Each passed
  `package_engine.py --verify` and `binary_deps.py`, and `verify-feed` reads the feed built from them as `ok: sequence
  1, channel stable, signed by b8b0027a10da6fb6, 2 engine packages, control 1, app yes`. Both name build id
  `8153ce5ef476` with `+cuda13.0` and `+cuda12.9`, the tree they were packaged from. Both started on an RTX 5060 Ti
  and exited 0: CUDA 13 wrote 128 tokens at 37.89 (IQ3_XXS) and 28.95 (IQ3_S) tokens a second, CUDA 12 at 30.17 and
  22.92. The notes carry the flags and what is still not measured.
- **Assembled:** `RELEASE/upload/` holds the nine files of this release plus `SHA256SUMS.txt`; `check_assets.py`
  prints 25 missing, which is the Linux, AMD, Intel Arc, ARM64 and drafter list of 0.2.17, and 0 extra. Nothing is
  missing for this pre-release.
- **Not carried:** the frozen `dsv41` packages. This is the first release, so there is no earlier feed to carry them
  from: build with `--no-dsv41-carry`.

## What the upload holds

Sizes and SHA-256 of the files the upload holds are written from the release's own files by
`python tools/release_page.py --write` (`RELEASE/upload/SHA256SUMS.txt` and the signed feed); `--check` fails
when this table, the asset table's last column and the release disagree.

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

## Before you start

- **The two private keys**, on the release PC only: `feed-key.json` (ed25519, for the update feed and the engine
  packages) and `tauri-updater.key` (minisign, for the app updater). Their public halves are already in the tree:
  `nostroma_control/update_keys.json` (key id `b8b0027a10da6fb6`) and `apps/desktop/src-tauri/tauri.conf.json`. No key
  belongs in this repository.
- **The build box for this release.** One Windows x86_64 machine for the CUDA engines, with Visual Studio 2022 Build
  Tools (the C++ workload), CMake and Ninja, Python 3.10 or newer, and the CUDA 13.0 and CUDA 12.9 toolkits, installed in
  full: the script reads `CUDA_PATH_V13_0` / `CUDA_PATH_V12_9` and accepts only those releases, so a 13.5 toolkit on the
  PATH does not stand in for 13.0. An install made from a short subpackage list can leave out the `nvvm`
  subpackage (`nvvm\bin\cicc.exe`), and `nvcc` then stops at the first compile with `The system cannot find the path
  specified`; a plain `-s` install of 13.0 adds it, and a test kernel then compiles. `packaging/build_cuda_windows.py` builds both variants from the same box. 0.2.17 adds the Linux x86_64 box (CUDA, one HIP package per card family,
  SYCL), the Linux aarch64 box (DGX Spark) and the Windows HIP box; a Control package is built on its target OS too.
- **The release notes.** `docs/release-notes-0.2.16.md` is written for this scope; the release page copies it.

## What each entry point reads

| Entry point | Files it reads | When one is missing |
| --- | --- | --- |
| `install.sh` | `install-manifest.txt`; the line for `linux-x86_64` or `linux-aarch64`; that Control package; `nostroma-feed.json` and its `.sig` | "this release has no Terminal for <platform>", or the signature check refuses the release |
| `install.ps1` | The same for `windows-x86_64`, unpacked with `Expand-Archive` (a `.zip`) | The same |
| `nostroma update` | `nostroma-feed.json` and its `.sig` (`nostroma-feed-linux-aarch64.json` on Linux ARM64) | A 404, or a feed that does not verify |
| The app | Nothing: its own updater is off in this build (no endpoint in `tauri.conf.json`; the `pubkey` is there, the check is not) | The app never checks |
| `UPDATE.bat`, `update.sh` | Nothing of their own: they run `git pull` and `setup.py --update`, which asks the signed feed for this PC's engine (`engine_from_feed`) | Since 0.2 there are no flat `nostroma-windows-x64.zip` assets; these two need the signed feed |

## The assets

Every name below is flat in the release: GitHub release assets have no folders. The last column is written from the
release itself by `python tools/release_page.py --write`: `yes` (with the names, when a row stands for several) for
what it publishes, `no` for what it does not.

| Asset | Made by | Notes | In 0.2.16 |
| --- | --- | --- | --- |
| `nostroma-feed.json`, `nostroma-feed.json.sig` | `packaging/feed_tool.py build-feed` | The signed feed every client reads | yes |
| `nostroma-feed-linux-aarch64.json`, `.sig` | A second `build-feed` with only the `linux-aarch64` entries | Its own `sequence`, which must never go down | no |
| `install-manifest.txt` | `build-feed`, from `RELEASE/control/*.entry.json` | One line per Control package: `platform version url sha256 size` | yes |
| `install.sh`, `install.ps1` | Copies of `packaging/install.sh` and `packaging/install.ps1`, unchanged | Their built-in address is the release folder | yes: `install.ps1` |
| `nostroma-control-<control version>-<platform>.tar.gz` | `apps/desktop/scripts/stage-control.py` stages the folder, `feed_tool.py pack-control` packs it | `--format zip` for `windows-x86_64`; the archive must hold `bin/nostroma`. The folder is the same bundle `packaging/package_terminal.py` writes as `nostroma-terminal-<version>-<platform>.tar.gz`, which is not uploaded | yes |
| `nostroma-engine-<engine version>-<platform>-<backend>[-<variant>].tar.gz` | The build script for the box, then `packaging/package_engine.py`, `feed_tool.py sign-package`, `feed_tool.py pack-engine --url-prefix=` | See the per-platform list below. The settings rename is an engine change, so 0.2.16 ships engines at 0.1.62 | yes |
| `Nostroma-<product version>-windows-x64-setup.exe` (+ `.sig`) | `npx tauri build --bundles nsis --config src-tauri/tauri.update.conf.json`, then `npx tauri signer sign --app-version <product version>` | No engine inside; the version must be in the signature (see below) | yes |
| `Nostroma-<product version>-linux-x86_64.AppImage` (+ `.sig`) | `npx tauri build --bundles appimage --config src-tauri/tauri.update.conf.json`, then `npx tauri signer sign --app-version <product version>` | No engine inside; the version must be in the signature (see below) | no |
| `Nostroma-<product version>-windows-x64-<engine tags>-setup.exe` (+ `.engine.json`), optional, per card or per set | `apps/desktop/scripts/stage-engine-bundle.py stage --engine … [--engine …] [--max-size …]`, `npx tauri build --bundles nsis` (the default `tauri.conf.json`, never `tauri.update.conf.json`), `check`, `finish` | Carries one or more signed engines (tags joined with `+`, e.g. `cuda12+cuda13`); the app's first start installs the ones that fit this card and removes the copies once the store has them. Not an updater artifact: do not sign it for `latest.json` ([README](../packaging/README.md#an-installer-that-carries-the-engine-per-card)) | no |
| `qwen3.8-flash-next-dflash2.nostroma1.q4_0-selq4.pack` | `tools/dflash2_pack.py --q4_0 --q4_0-selector`, then `feed_tool.py pack-drafter` | 339,694,592 bytes; `--backends metal,cuda,hip` | no |
| `qwen3.8-flash-next-dflash2.nostroma1.q4_0-bf16sel.pack` | `tools/dflash2_pack.py --q4_0`, then `pack-drafter` | 522,458,112 bytes; `--backends sycl` | no |
| `nostroma-dsv41-<version>-<platform>-<backend>[-<variant>].tar.gz` | Nothing: `build-feed --carry-dsv41 <previous feed> --carry-dsv41-base <URL of the release that holds them>` | Only for 0.2.13 and earlier clients | no |
| `SHA256SUMS.txt` | `packaging/sha256sums.py` | Run it last: it lists every file in the folder | yes |

`build-feed` also writes `RELEASE/app/latest.json`. It is not an asset: the feed carries it as its `app` member, which
`nostroma update --app` reads, and the release does not publish the file.

### Engine packages, one per build box

| Package | Build box and script | In 0.2.16 |
| --- | --- | --- |
| `windows-x86_64` cuda `cuda13`, `cuda12` | A Windows box: `packaging/build_cuda_windows.py cuda13`, then `cuda12` | yes |
| `linux-x86_64` cuda, variant `cuda13` | A Linux box with CUDA 13: `packaging/build_cuda_linux.sh` | no: 0.2.17 |
| `linux-x86_64` cuda, variant `cuda12` | The same box with CUDA 12.9: `VARIANT=cuda12 packaging/build_cuda_linux.sh` | no: 0.2.17 |
| `linux-x86_64` hip `rx9070`, `rx7900`, `rx6000`, `halo` | `VARIANT=<family> packaging/build_hip_linux.sh` | no: 0.2.17 |
| `linux-x86_64` sycl | `packaging/build_sycl_linux.sh` | no: 0.2.17 |
| `linux-aarch64` cuda `cuda13` | A DGX Spark or another ARM box: `packaging/build_cuda_linux_aarch64.sh` | no: 0.2.17 |
| `windows-x86_64` hip `rdna2`, `rdna3`, `rx9070` | `tools/hip/build_windows.bat`, then `packaging/package_engine.py --backend hip` | no: 0.2.17 |

## Order

1. **Engines: the two Windows CUDA packages.** The rename is an engine change, so every package is rebuilt at 0.1.62
   eventually; this pre-release builds only the two Windows ones, on the Windows box:

   ```sh
   py -3 packaging/build_cuda_windows.py cuda13
   py -3 packaging/build_cuda_windows.py cuda12
   ```

   Each run configures, builds, builds the picture reader, and then runs `package_engine.py --verify` and
   `binary_deps.py` itself, so the package folder is made and checked when the script prints `built:`. They are
   `out-engine-win-cuda13/0.1.62-windows-x86_64-cuda-cuda13` and
   `out-engine-win-cuda12/0.1.62-windows-x86_64-cuda-cuda12`. Sign and pack those two folders; `package_engine.py` has
   already run on them:

   ```sh
   python packaging/feed_tool.py sign-package out-engine-win-cuda13/0.1.62-windows-x86_64-cuda-cuda13 --key feed-key.json
   python packaging/feed_tool.py pack-engine out-engine-win-cuda13/0.1.62-windows-x86_64-cuda-cuda13 --out RELEASE/engine --url-prefix=
   python packaging/feed_tool.py sign-package out-engine-win-cuda12/0.1.62-windows-x86_64-cuda-cuda12 --key feed-key.json
   python packaging/feed_tool.py pack-engine out-engine-win-cuda12/0.1.62-windows-x86_64-cuda-cuda12 --out RELEASE/engine --url-prefix=
   ```

   For a folder assembled by hand, which is what the other boxes do in 0.2.17, `package_engine.py` is the first step:
   `python packaging/package_engine.py --src <stage> --backend cuda --version 0.1.62 --out <package>`, and then those
   two commands on `<package>`.

   `--url-prefix=` (not `--url-prefix ""`): PowerShell 5.1 drops an empty argument. Both must be in `RELEASE/engine`
   before the feed is built: an NVIDIA card on Windows with no package in the feed gets
   `No engine for this PC was found` (exit 5) and nothing runs.

2. **Control, for `windows-x86_64`.** It is packed in `RELEASE/control/` already, with its `.entry.json`; rerun this
   only if Control changed. Stage the folder on Windows, check it, then pack it:

   ```sh
   python apps/desktop/scripts/stage-control.py            # writes apps/desktop/src-tauri/resources/control
   python apps/desktop/scripts/stage-control.py --check    # structure, bundled interpreter, installer imports
   python packaging/feed_tool.py pack-control apps/desktop/src-tauri/resources/control --version 0.1.62 \
     --platform windows-x86_64 --format zip --out RELEASE/control --url-prefix=
   ```

   `--check` runs before the pack and before the installer of step 3. It fails with `missing <path>` when the folder
   lacks a file the app reads, and with the interpreter's own error when `nostroma.py --version` or the installer's
   imports do not run on the bundled Python; it prints `installer ok: <models> models, <families> families` when they
   do.

   It also compares the bundled page (`serve/web`) with the source, file by file in both directions: a page staged
   before a repaint fails with `stale <path> (serve/web/<file> in the source differs; run stage-control.py again)`, a
   file added to the source after the last staging fails with `missing <path>`, and one deleted from the source and
   left in the bundle fails with `stale <path> (… is not in the source any more)`. The `__pycache__`, `.DS_Store` and
   `.pyc` files the copy leaves out are not counted. Measured on 0.2.16, before this: one extra byte in the staged
   `serve/web/tokens.css` still printed `installer ok` and exited 0.

   The rest of what the bundle copies is compared the same way: `serve/` (the page included), `nostroma_control/`,
   `nostroma_cli/`, `nostroma.py`, `data/`, `setup.py`, `ref/load.py` and `third_party/nostroma-gguf-py`. The lists come
   from `packaging/package_terminal.py` (`INSTALLER_DATA`, `INSTALLER_FILES`, `INSTALLER_THIRD_PARTY`), so a file added
   to one of them is followed without editing the check.

   `tools/` is not walked (500+ files) and neither is `metal/tools`: the check asks `packaging/package_terminal.py` for
   the modules staging copies (`TOOLS_SUBSET`, `INSTALLER_TOOLS`, `INSTALLER_SCRIPTS`, `INSTALLER_METAL_TOOLS` and
   `setup.py`'s own imports, transitively, 28 tools files on 0.2.16), and a module the list dropped and the bundle
   kept fails as left behind.

   Not compared: the bundled interpreter and the wheels, which are pinned and lock-hashed when they are fetched.

   This release packs `windows-x86_64` only. 0.2.17 packs all three platforms, and every Control package in one feed
   must carry the same version.

3. **The installer.** It is built and signed in `RELEASE/upload/` already, so start at `set-app-platform` and rerun
   the build only if the app changed. Build it, sign it on the release PC, and add it to the app JSON with the
   tag-pinned address:

   ```sh
   npx tauri signer sign -f tauri-updater.key --app-version 0.2.16 Nostroma-0.2.16-windows-x64-setup.exe
   python packaging/feed_tool.py set-app-platform --app-json RELEASE/tauri-latest.json --target windows-x86_64 \
     --version 0.2.16 --archive Nostroma-0.2.16-windows-x64-setup.exe \
     --sig Nostroma-0.2.16-windows-x64-setup.exe.sig \
     --url https://github.com/earenbaz80/Nostroma/releases/download/v0.2.16/Nostroma-0.2.16-windows-x64-setup.exe
   ```

   `--url` is not optional here. Without it the entry points at `releases/latest/download`, which never resolves to a
   pre-release. `tauri.conf.json` names the key (`plugins.updater.pubkey`, the same value as `app_minisign_public` in
   `nostroma_control/update_keys.json`), so the command checks against it; pass `--pubkey` only to check against
   another key. Sign with `--app-version <product version>`: the app sets `requireSignedVersion`, which refuses a
   signature that does not carry the version it was signed for, and the CLI only warns when the flag is left out.

4. **Drafters.** Not in this release. 0.2.17 converts the pinned Hugging Face file, then packs it:

   ```sh
   python tools/dflash2_pack.py <model.safetensors> <config.json> <name>.pack --q4_0 --q4_0-selector
   python packaging/feed_tool.py pack-drafter <name>.pack --out RELEASE/drafters --version 1 --backends cuda,hip --url-prefix=
   ```

   The second file uses `--q4_0` alone and `--backends sycl`.

5. **Feed.** This is the first release, so nothing is carried:

   ```sh
   python packaging/feed_tool.py build-feed --out RELEASE --sequence 1 --key feed-key.json \
     --engine RELEASE/engine --control RELEASE/control --app-json RELEASE/tauri-latest.json \
     --no-dsv41-carry
   ```

   Pass `--drafters RELEASE/drafters` only once step 4 has run (0.2.17). `build-feed` writes the feed, its signature,
   `install-manifest.txt` and `app/latest.json`. Check that the feed names both Windows CUDA packages and the one
   Control package, and nothing else.

6. **Feed for Linux ARM64.** Not in this release: there is no `linux-aarch64` engine or Control entry to put in it, so
   there is nothing to publish. 0.2.17 publishes it again, with its own `sequence`, which must never go down.

7. **Verify.** Before uploading anything:

   ```sh
   python packaging/feed_tool.py verify-feed RELEASE --pub nostroma_control/update_keys.json
   python tools/release_manifest.py --check
   ```

   `verify-feed` reads the feed the way a client does: signature, channel, expiry, sequence, and that Control keeps every
   model entry. It exits 3 when Control would drop one. The key it takes is the public half the repository carries,
   `nostroma_control/update_keys.json`; the `feed-key.pub.json` that `keygen` writes sits next to the private key,
   offline, and is not in the repository.

   Check that the app entry points at the tag: `grep -o '"url": "[^"]*"' RELEASE/app/latest.json` must show
   `/releases/download/v0.2.16/`. An entry written without `--url` carries `/releases/latest/download/` instead, and
   that address does not resolve while 0.2.16 is a pre-release, so the app would never see the update.

8. **Assemble and upload.** Copy `packaging/install.ps1` into the folder (leave `install.sh` out this time), add the
   engine packages, the Control zip, the installer, the `.sig` files, the feed and `install-manifest.txt` — leave
   `RELEASE/app/latest.json` out — then check the folder against the manifest and write the sums:

   ```sh
   python packaging/check_assets.py <upload folder>
   python packaging/sha256sums.py <upload folder>
   ```

   Then write the pages from that folder: `python tools/release_page.py --write` puts its files, their sizes and
   their SHA-256 into the notes and into "What the upload holds" above; `--check` exits 1 when a page and the
   folder disagree.

   `check_assets.py` compares the folder with `docs/data/release.json`, which still lists the whole release: the Linux,
   AMD, Intel Arc and ARM64 packages and the two drafter packs are in it for 0.2.17. For this pre-release it therefore
   prints those as `missing`; that is the list of what is deliberately left out, and it must not print a single
   `extra`. The entry names `Nostroma-0.2.16-linux-x86_64.AppImage` stays in the manifest because
   `tools/release_manifest.py --check` requires both installer names, so the list is trimmed when 0.2.17 ships the
   rest.

   Create the release as a **draft**, tick **Set as a pre-release**, upload the files, then download them again and
   check them with `sha256sum -c SHA256SUMS.txt`.

9. **Publish as a pre-release.** When uploading, the feed and its signature go last. Then the release is published
   with **pre-release** still ticked; do not mark it Latest. GitHub resolves `latest` to the newest release that is not a pre-release, so
   while 0.2.16 is the only release, these addresses answer 404 by design:

   ```sh
   https://github.com/earenbaz80/Nostroma/releases/latest/download/install.ps1
   https://github.com/earenbaz80/Nostroma/releases/latest/download/nostroma-feed.json
   ```

   The tag-pinned ones are the ones that work, and the notes tell users to set `NOSTROMA_FEED` and
   `NOSTROMA_UPDATE_FEED` to them. Open each once:

   ```sh
   https://github.com/earenbaz80/Nostroma/releases/download/v0.2.16/install.ps1
   https://github.com/earenbaz80/Nostroma/releases/download/v0.2.16/nostroma-feed.json
   https://github.com/earenbaz80/Nostroma/releases/download/v0.2.16/Nostroma-0.2.16-windows-x64-setup.exe
   ```

   Or check all of them at once: `python tools/check_release_urls.py` fetches every address this checklist names and
   exits 1 when one is missing or its size does not match the release; `--plan` prints the list without fetching.

   0.2.17 is the release that goes out as Latest, with Linux, AMD, Intel Arc and ARM64, and from then on the plain
   `latest/download` addresses resolve again.

## What this tree does not have

- **The private keys.** Only the public halves are committed. Without `feed-key.json` and `tauri-updater.key` nothing
  can be signed.
- **The binaries.** The engine packages, the Control packages, the installers and the two drafter files are built on
  their own systems, and none of them is in the repository.
- **The two Windows CUDA engine packages** for 0.2.16: they need Visual Studio 2022 Build Tools and the CUDA 13.0 and
  12.9 toolkits on the Windows box (see "Before you start").
- **The assembly and upload scripts** that `packaging/make_model_release.py` names (`check_sums_rc1.py`,
  `check_feeds_rc1.py`, `phaseA-tests/rel0211/…`). Nothing in this tree uploads an asset.

## Names

`apps/desktop/src-tauri/tauri.conf.json` has `"productName": "Nostroma"`, so `tauri build` writes
`Nostroma-<version>-…`. The release manifest (`docs/data/release.json`) and the pages that
quote it use those names; `python tools/release_manifest.py --check` fails when a current page names an installer that
is not in the asset list.
