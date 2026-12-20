# Hand-off: the rest of 0.2.17 on Linux boxes

This page is for the person who builds the 0.2.17 files that are still missing: only the Linux ARM64 Control package
and the Linux ARM64 engine are left (they need an arm64 box). The 12 engine packages (eight built on Linux x86_64,
three on Windows, the arm64 one pending), both `q4_lite` packages, the x86_64 Control packages, the AppImage and the
Windows installer are built, signed and in `RELEASE/`. Nostroma 0.2.17 is published on GitHub as the latest release
(https://github.com/earenbaz80/Nostroma/releases/tag/v0.2.17), with 30 of the 32 planned release files and the signed Android APK. Signing and uploading of the
two remaining files stay on the release PC (`RELEASE_CHECKLIST.md`).

The engines do not all build on one Linux box. Eight build on Linux x86_64, three build on a Windows box, and the
arm64 engine builds on an arm64 box. The table below says which box builds each one.

## The fixed commit

Build the remaining Linux ARM64 artifacts from this commit:

```
9dd725c44760ef8a7549a818c083f904e8ce6cd6     [Other] check the drafters feed against the rebuilt packs
```

It includes `10ce359c` (the rebuilt tuned packs and their new pins) and `9dd725c4` (the feed that lists them). Do not
build from `addfe9de7ae7405490ece2dac971b70aa8e8c31e`: it is earlier, and its Control carries the old pins
(`4df2e5ab…`/`34ca17fe…`), so it refuses the 0.2.17 packs and setup falls back to the stock drafter without a word.

The tag `v0.2.17` names `fd6f6c1081baa35a5cbc94fd931de1c4c38da640` (it adds the Qwen4 shape feed work), not
`9dd725c4`. The engines are built from `9dd725c4`; the Control packages are rebuilt from the current tree (`640a54a8`);
the AppImage and the Windows installer were rebuilt from `main` (`c3c5766d`) with the clean UI for the published
release. The moved tag is recorded in `docs/data/release-exceptions.json` with `built_commit` `9dd725c44760`. Do not
move the tag again. On the build box:

```sh
git fetch origin --tags
git checkout 9dd725c44760ef8a7549a818c083f904e8ce6cd6
python tools/check_release_hygiene.py --tag v0.2.17 --built-commit 9dd725c44760ef8a7549a818c083f904e8ce6cd6
```

`check_release_hygiene.py` must print the `KNOWN` line for the recorded moved tag and pass before any file of this
release is signed.

## What is already built

The two Windows CUDA engine packages are rebuilt from `9dd725c4` too, not kept as they were: `check_release_hygiene.py`
fails while their build id names another commit. They are built, signed and packed in `RELEASE/engine`:

| Engine package | Bytes | SHA-256 |
| --- | --- | --- |
| `nostroma-engine-0.1.62-windows-x86_64-cuda-cuda12.tar.gz` | 847,894,658 | `18e86abbee5902a3a270bcefd1c5f4ec8c15f7a44bffc1cc0be8e01e3070a7b9` |
| `nostroma-engine-0.1.62-windows-x86_64-cuda-cuda13.tar.gz` | 578,118,951 | `5578476b1c5c89cde2c5876135ecff419f7edceed6f5a6e65cf921adfdbab349` |

Both are signed, with build id `9dd725c44760+cuda12.9` and `9dd725c44760+cuda13.0`.

The other ten engine packages were built later and are in `RELEASE/engine` too, each with `commit: 9dd725c44760` in
its `BUILD.json`, `--verify` and `packaging/binary_deps.py` passing, and its `.entry.json` beside it: the Windows HIP
`rdna2`, `rdna3` and `rx9070`; and the Linux x86_64 `cuda13`, `cuda12`, `hip-rx9070`, `hip-rx7900`, `hip-rx6000`,
`hip-halo` and `sycl` packages. Their bytes and SHA-256 are in the upload table of `docs/release-notes-0.2.17.md`.
Linux `cuda13`/`cuda12`/`q4_lite` bundles `nostroma-vision` built for the engine's architectures. `hip-rx6000` is
built and not tested on a real card. The Linux engines were built and verified only, not started on real GPUs.

The Windows CUDA 13 `q4_lite` shape package is built from `9dd725c4` too, signed and packed in `RELEASE/shapes` and
`RELEASE/upload`: `nostroma-q4-lite-0.1.62-windows-x86_64-cuda-cuda13.tar.gz`, 485,504,939 bytes, SHA-256
`4f3fdd75d22b8a5d46b670e51f72a18f0dcf4e893c1efe62105ddeb5f66ca582`. It is text-only (`BUILD_VISION=0`); Qwen4 does
not use pictures. The Linux CUDA 13 `q4_lite` package, `nostroma-q4-lite-0.1.62-linux-x86_64-cuda-cuda13.tar.gz`, is
built from `9dd725c4` (`BUILD_VISION=0`), signed and in `RELEASE/shapes` and `RELEASE/upload`.

The Windows Control is rebuilt from the current tree (`640a54a8`). The Control is
`RELEASE/control/nostroma-control-0.1.62-windows-x86_64.zip`: 72,579,943 bytes, SHA-256
`d3e88c514d62d8a83576f64e100eb8788bab415e54a7ff996cc95855374da92d`, with `TUNED_SHA256 = 0c0d563b…` inside;
`RELEASE/0.2.17/control` holds the same file. The general installer was rebuilt from `main` (`c3c5766d`) with the
clean UI and signed: `RELEASE/0.2.17/Nostroma-0.2.17-windows-x64-setup.exe`, 113,113,303 bytes, SHA-256
`4b2836cf893ae27958abd039dccc28c2d1907fe72a63fc6a8738a4e079483907`, signature SHA-256
`0e8d41a6ea932e1e41ef6da2037d7e141ae8e6e99880b5ad06b8807794d75d80`, signed with `--app-version 0.2.17`. The
Control embedded in the installer matches the packaged Control file for file. The CUDA 13 variant still embeds the
old Control; it is not an asset of this release, and it needs the same rebuild only if it is published.

## The boxes

| Box | Builds |
| --- | --- |
| Linux x86_64, glibc 2.35 chroot, CUDA 12.9 toolkit | `cuda12` (engine 2) |
| The same box with the CUDA 13.0 toolkit | `cuda13` (engine 1) |
| The same box with ROCm (TheRock wheels are enough) | the four HIP packages (engines 4 to 7) |
| The same box with Intel oneAPI DPC++ 2026.1 and `patchelf` | the SYCL package (engine 8) |
| DGX Spark or another arm64 Linux box, CUDA 13, glibc 2.39 | the aarch64 package (engine 3) |
| Windows box with Visual Studio 2022 C++ tools, Python 3.10+ | the three Windows HIP packages (engines 9 to 11) |
| Linux x86_64 and Linux arm64, one box each | the Linux ARM64 Control package (the x86_64 one is built) |

Each engine build needs a Python 3 venv with `requirements.txt` and `requirements-build.txt`. `ggml` comes from
`third_party/nostroma-ggml`; nothing is downloaded.

## The engine packages

| # | Package name | Recipe | GPU code | Driver floor in the package |
| --- | --- | --- | --- | --- |
| 1 | `nostroma-engine-0.1.62-linux-x86_64-cuda-cuda13.tar.gz` | `VARIANT=cuda13 packaging/build_cuda_linux.sh` | `sm_75`, `sm_86`, `sm_89`, `sm_120` (+ `compute_120`) | NVIDIA `580.65` |
| 2 | `nostroma-engine-0.1.62-linux-x86_64-cuda-cuda12.tar.gz` | `VARIANT=cuda12 packaging/build_cuda_linux.sh` | `sm_60`, `sm_61`, `sm_70`, `sm_75`, `sm_80`, `sm_86`, `sm_89` (+ `compute_89`) | NVIDIA `575.51` |
| 3 | `nostroma-engine-0.1.62-linux-aarch64-cuda-cuda13.tar.gz` | `COMMIT=<sha> packaging/build_cuda_linux_aarch64.sh` | `sm_121` (+ `compute_121`) | NVIDIA `580.65`, glibc 2.39 |
| 4 | `nostroma-engine-0.1.62-linux-x86_64-hip-rx9070.tar.gz` | `VARIANT=rx9070 packaging/build_hip_linux.sh` | `gfx1200`, `gfx1201` | none declared; AMD graphics driver only |
| 5 | `nostroma-engine-0.1.62-linux-x86_64-hip-rx7900.tar.gz` | `VARIANT=rx7900 …` | `gfx1100`, `gfx1101`, `gfx1102` | same |
| 6 | `nostroma-engine-0.1.62-linux-x86_64-hip-rx6000.tar.gz` | `VARIANT=rx6000 …` | `gfx1030`, `gfx1031` | same |
| 7 | `nostroma-engine-0.1.62-linux-x86_64-hip-halo.tar.gz` | `VARIANT=halo …` | `gfx1151` | same |
| 8 | `nostroma-engine-0.1.62-linux-x86_64-sycl.tar.gz` | `packaging/build_sycl_linux.sh` | `intel-arc` (JIT from SPIR-V) | none declared; needs level-zero and the Intel compute runtime on the PC |
| 9 | `nostroma-engine-0.1.62-windows-x86_64-hip-rdna2.tar.gz` | `tools\hip\build_windows.bat` with `NOSTROMA_HIP_ARCHS=gfx1030;gfx1031`, then `package_engine.py --variant rdna2` | `gfx1030`, `gfx1031` | none declared; AMD graphics driver only |
| 10 | `nostroma-engine-0.1.62-windows-x86_64-hip-rdna3.tar.gz` | same script, `gfx1100;gfx1101;gfx1102;gfx1151`, `--variant rdna3` | `gfx1100`, `gfx1101`, `gfx1102`, `gfx1151` | same |
| 11 | `nostroma-engine-0.1.62-windows-x86_64-hip-rx9070.tar.gz` | same script, `gfx1200;gfx1201`, `--variant rx9070` | `gfx1200`, `gfx1201` | same |

The HIP packages carry the ROCm runtime and the tuning tables. On Linux only the kernel `amdgpu` driver is needed; no
ROCm install. The SYCL package bundles the oneAPI runtime (and `libz.so.1`, which `libur_loader.so.0` needs:
`packaging/build_sycl_linux.sh` passes `--bundle-system 'libz.so.1'` to `collect_libs.py`, with its notice in
`packaging/notices/libz.txt`) but not the Intel driver or the level-zero loader: that PC installs `libze1` and
`intel-opencl-icd`.

`rx6000` is built and not tested on a real card. Say that in its notes, as `docs/AMD_HIP.md` does.

## Steps on the Linux x86_64 box

Every engine build ends with the same four commands. `packaging/package_engine.py` and `packaging/binary_deps.py` must pass before signing.

```sh
# 1. CUDA 13, then CUDA 12.9 in a second checkout of the same commit with the other toolkit
VARIANT=cuda13 packaging/build_cuda_linux.sh          # -> out-engine-cuda13/0.1.62-linux-x86_64-cuda-cuda13
VARIANT=cuda12 packaging/build_cuda_linux.sh          # -> out-engine-cuda12/0.1.62-linux-x86_64-cuda-cuda12

# 2. the four HIP packages, each with its ROCm roots (HP= devel, CORE=, LIBW=; TheRock layouts differ)
for v in rx9070 rx7900 rx6000 halo; do
  VARIANT=$v HP=<rocm-devel> CORE=<rocm-core> LIBW=<rocm-libraries> \
    PKGVER=0.1.62 COMMIT=9dd725c44760ef8a7549a818c083f904e8ce6cd6 \
    OUT=$PWD/out-hip-$v packaging/build_hip_linux.sh
done                                   # -> out-hip-<v>/components/engine/0.1.62-linux-x86_64-hip-<v>

# 3. the SYCL package
packaging/build_sycl_linux.sh          # -> out-engine-sycl/0.1.62-linux-x86_64-sycl

# 4. sign and pack each package folder (the folder holds engine-component.json)
for d in out-engine-cuda13/0.1.62-* out-engine-cuda12/0.1.62-* out-hip-*/components/engine/0.1.62-* out-engine-sycl/0.1.62-*; do
  python3 packaging/feed_tool.py sign-package "$d" --key <feed-key.json>
  python3 packaging/feed_tool.py pack-engine  "$d" --out RELEASE/engine --url-prefix=
done
```

`--url-prefix=` must be written with the `=`: PowerShell 5.1 drops an empty argument. The Linux `build_cuda_linux.sh`
in the release commit wrote no `commit` into `BUILD.json`; the packages built on the chroot here were repackaged from
their output folder with `commit: "9dd725c44760"` added to `BUILD.json` before `--verify`, signing and `pack-engine`.

The arm64 box runs one command:

```sh
COMMIT=9dd725c44760ef8a7549a818c083f904e8ce6cd6 PYTHON=<venv>/bin/python packaging/build_cuda_linux_aarch64.sh
# -> out-engine-cuda13-aarch64/0.1.62-linux-aarch64-cuda-cuda13
```

The Windows box builds the three HIP packages. The script makes `dist\nostroma-windows-x64-hip.zip`; unpack it, then run
`packaging\package_engine.py --backend hip --version 0.1.62 --platform windows-x86_64 --variant <name>` on the unpacked
folder, check it, sign it and pack it with the same two `feed_tool.py` commands.

## The two Control packages

Control is 0.1.62, not 0.2.17. Build each package on its own OS: `stage-control.py` packs the terminal bundle for the host
platform.

The Linux x86_64 package is rebuilt from the current tree (`640a54a8`, built in WSL Ubuntu x86_64):
`RELEASE/control/nostroma-control-0.1.62-linux-x86_64.tar.gz`, 97,639,466 bytes, SHA-256
`b5a6f76c4751dcc071858e89259adc9c02b48bfc1279d38c1bc40c0b30f892d9`. `stage-control.py --check`
ran (`nostroma 0.2.17`, `installer ok: 22 models, 6 families`), the archive holds `bin/nostroma`, and
`check_control_pins.py` reports both pins PASS. `RELEASE/0.2.17/control` holds the same file. The arm64 package is still to build on an arm64 box: qemu-user on
x86_64 does not get past `package_terminal.py`'s own check ("linux-aarch64 must be built on linux-aarch64").

```sh
# on Linux x86_64
python3 apps/desktop/scripts/stage-control.py            # builds the bundle into src-tauri/resources/control
python3 apps/desktop/scripts/stage-control.py --check
python3 packaging/feed_tool.py pack-control src-tauri/resources/control \
    --version 0.1.62 --platform linux-x86_64 --out RELEASE/control --url-prefix=

# on Linux arm64
python3 apps/desktop/scripts/stage-control.py
python3 apps/desktop/scripts/stage-control.py --check
python3 packaging/feed_tool.py pack-control src-tauri/resources/control \
    --version 0.1.62 --platform linux-aarch64 --out RELEASE/control --url-prefix=
```

Pack them as `tar.gz` (the Windows one is the only `zip`). The archive must hold `bin/nostroma`; `build-feed` leaves a
package in the wrong format out of `install-manifest.txt` and says so.

## The AppImage

The AppImage carries no engine, like the Windows installers. It was rebuilt from `main` (`c3c5766d`) with the clean
UI for the published release: `RELEASE/0.2.17/Nostroma-0.2.17-linux-x86_64.AppImage`, 242,125,304 bytes, SHA-256
`01fb50e062c2b333ede84e0ab653c0d059bee0568177a4f40db477306f9d9e10`, signature SHA-256
`68c15ca09b0974ab91a9946f9a5c499585919233e4944a8124f1690f1ea9a59c`, signed with `--app-version 0.2.17` and in the
app JSON. It was not started (WSL has no display or FUSE).

```sh
cd apps/desktop
./scripts/fetch-node.sh --target linux-x64 --check      # run without --check to fetch the pinned Node
npm install --prefix ../host && npm --prefix ../host run build
npx tauri build --bundles appimage --config src-tauri/tauri.update.conf.json
# -> src-tauri/target/release/bundle/appimage/Nostroma_0.2.17_amd64.AppImage
mv src-tauri/target/release/bundle/appimage/Nostroma_0.2.17_amd64.AppImage \
   Nostroma-0.2.17-linux-x86_64.AppImage
```

Signing is a release-PC step:

```sh
npx tauri signer sign -f <tauri-updater.key> --app-version 0.2.17 Nostroma-0.2.17-linux-x86_64.AppImage
python packaging/feed_tool.py set-app-platform --app-json RELEASE/tauri-latest.json \
    --target linux-x86_64 --version 0.2.17 \
    --archive Nostroma-0.2.17-linux-x86_64.AppImage \
    --sig Nostroma-0.2.17-linux-x86_64.AppImage.sig
```

`--app-version 0.2.17` is required: the app refuses a signature that does not carry its version. `set-app-platform`
checks the `.sig` against the public key before it writes the entry.

## Driver floors, in one place

| Package group | Floor |
| --- | --- |
| `cuda13`, Linux x86_64 and arm64 | NVIDIA `580.65` (`docs/INSTALL.md` says 580 or newer; the packages declare 580.65) |
| `cuda12`, Linux x86_64 | NVIDIA `575.51` |
| `cuda12`, Windows (built from `9dd725c4`) | NVIDIA `576.02` |
| `cuda13`, Windows (built from `9dd725c4`) | NVIDIA `580.65` |
| every `hip` package | no number in the package: the AMD graphics driver, plus the kernel `amdgpu` module on Linux |
| `sycl` | no number in the package: the Intel graphics driver, `libze1` and `intel-opencl-icd` on the PC |

CUDA 12.8 and older crashed on `sm_120` (#220, #224). An RTX 50 card needs a `cuda13` package.

## After the builds

```sh
python packaging/feed_tool.py build-feed --out RELEASE --sequence 3 --key <feed-key.json> \
    --engine RELEASE/engine --control RELEASE/control --app-json RELEASE/tauri-latest.json \
    --drafters RELEASE/drafters --shapes RELEASE/shapes --models packaging --no-dsv41-carry
python packaging/feed_tool.py verify-feed RELEASE --pub <feed-key.pub.json>
python packaging/check_assets.py RELEASE/upload
python packaging/sha256sums.py RELEASE/upload
python tools/check_release_hygiene.py --tag v0.2.17 --built-commit 9dd725c44760ef8a7549a818c083f904e8ce6cd6
```

The published feeds are `sequence` 2. If the two ARM64 packages are added and a feed is rebuilt, it must use
`sequence` 3: a feed never goes down, and a client may already have accepted sequence 2. The aarch64 feed is a second
`build-feed` with only the `linux-aarch64` entries and its own sequence, which must never go down either. Both feeds
take `--drafters RELEASE/drafters`: the aarch64 box is the DGX Spark (`sm_121`), one of the sets that run the tuned
drafter, and a second feed that leaves the member out makes it fall back to the stock pack without a word.

## Not in this hand-off

- The two DFlash2 drafter packs (`tools/dflash2_pack.py`, then `feed_tool.py pack-drafter`).
- `RELEASE/upload/` holds the 30 release files, including `install.sh`, `install.ps1`, `install-manifest.txt`,
  `SHA256SUMS.txt`, both `q4_lite` packages, the 12 engines and the signed sequence 2 feed. These 2 are still missing
  from the release: the Linux ARM64 Control (`nostroma-control-0.1.62-linux-aarch64.tar.gz`) and the Linux ARM64
  engine (`nostroma-engine-0.1.62-linux-aarch64-cuda-cuda13.tar.gz`); `check_assets.py` reports exactly those 2
  missing and 0 extra. 0.2.17 does not carry the five `dsv41` packages: the last published feed has no `dsv41`
  member, so there is nothing to copy.
- The `v0.2.17` publication is done: https://github.com/earenbaz80/Nostroma/releases/tag/v0.2.17 (latest, 30 release files plus the signed Android APK).
  Adding the two missing ARM64 files and rebuilding the feed at sequence 3 is still pending.
- The Windows HIP packages are built; the Linux ARM64 Control package and engine still need an arm64 box.
