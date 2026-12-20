# Nostroma 0.2.17

The general Windows installer and the Linux AppImage are rebuilt from the current `main` tree (`c3c5766d`) with the
clean UI and signed again. All 12 engine packages (Windows and Linux x86_64 CUDA, HIP and SYCL) and both CUDA 13
`q4_lite` shape packages (Windows and Linux) are built and signed locally. The release is published on GitHub as
v0.2.17 (latest) with the signed feed (sequence 2), the 30 release files and the signed Android APK (31 published assets). The two Linux ARM64 packages (Control
and engine) are still missing; they need an arm64 box.

The app and Terminal are 0.2.17. Control and the engines are 0.1.62. The release covers Windows x86_64, Linux x86_64,
Linux ARM64 for Control and the engine, the AMD and Intel Arc engines, and the two DFlash2 drafter packs. macOS is not
part of it.

## Built and signed

| Installer | Bytes | SHA-256 | Signature SHA-256 |
| --- | --- | --- | --- |
| `Nostroma-0.2.17-windows-x64-setup.exe` | 113,113,303 | `4b2836cf893ae27958abd039dccc28c2d1907fe72a63fc6a8738a4e079483907` | `0e8d41a6ea932e1e41ef6da2037d7e141ae8e6e99880b5ad06b8807794d75d80` |
| `Nostroma-0.2.17-windows-x64-cuda13-setup.exe` | 656,928,826 | `475455704e1f54db715e3a6816fa565e2777965c5576184e67ff67ff85e3f0e0` | `073bfcc3b135f3a98f1c3e4838069d48d9f139e7a1f9218e320f24bbb1c30be5` |
| `Nostroma-0.2.17-linux-x86_64.AppImage` | 242,125,304 | `01fb50e062c2b333ede84e0ab653c0d059bee0568177a4f40db477306f9d9e10` | `68c15ca09b0974ab91a9946f9a5c499585919233e4944a8124f1690f1ea9a59c` |

The general installer and the AppImage carry the app and Control, without an engine. The CUDA 13 variant carries
engine 0.1.62 with its own `nostroma-vision.exe`. All three signatures were verified with `feed_tool.py
set-app-platform`. No speed or quality measurement is published for 0.2.17.

The Android app is published as `Nostroma-0.2.17-android-arm64.apk` (44,204,019 bytes, SHA-256
`0832f27839b4437799378bb11b1a0c9ea89f225ecd66cea221e849edb5af3e12`): package `ai.nostroma.android`, version 0.2.17
(`versionCode 1`), `arm64-v8a`, Android 8.0 or newer, signed with APK Signature Scheme v2 and v3. It sits outside
`RELEASE/upload/` and is not in `SHA256SUMS.txt`; see [ANDROID.md](ANDROID.md).

The CUDA 13 installer was installed end to end on the Windows PC with the RTX 5060 Ti. 7-Zip shows all six files in
its `engine-bundle` match the signed package byte for byte, including `nostroma-vision.exe`
(`51951f42aaca9c7a9123ce0ceb6bb6fee11106325913587797ba753b7e132872`). The silent install (`/S`) to
`%LOCALAPPDATA%\Programs\Nostroma` exits 0, and the first start unpacks that engine into the component store
(`engine-component.json` `6d1399edb0486360b1dd7de205d9c95b4e7e9e7534d5afd8add933572073a541`, six files) and opens
the app window.

That unpacked engine then served a model. The app loaded Qwen3.8-Flash-Next IQ3_XXS at a 32k context with int8 KV and
answered "What is 17 times 3?" with `51` (`finish_reason: stop`) on the same PC. The serving process was
`%LOCALAPPDATA%\Nostroma\components\engine\0.1.62-windows-x86_64-cuda-cuda13\nostroma.exe`, the copy the installer
unpacked. Decoding ran at 46.0 tokens a second (34 tokens in 739.7 ms), the prompt at 59.6 (67 tokens in 1,124.1 ms),
17 of 23 drafted words were accepted and the expert cache hit 66.9%. The request took 2.13 s.

The same unpacked engine read a picture. Vision was on and the app sent a 720x220 PNG with the text
"NOSTROMA 4242". The app answered `NOSTROMA 4242`, exactly the text in the picture. The serving process was
`%LOCALAPPDATA%\Nostroma\components\engine\0.1.62-windows-x86_64-cuda-cuda13\nostroma-vision.exe`, the same copy the
installer unpacked (`51951f42aaca9c7a9123ce0ceb6bb6fee11106325913587797ba753b7e132872`). The prompt was 228 tokens in
2,151.3 ms (106.0 tokens a second), the answer 59 tokens in 1,632.8 ms (36.1 tokens a second), and the expert cache hit
62.9%. The request took 6.05 s.

The Windows Control package is rebuilt from the current tree (`640a54a8`) and verified:
`nostroma-control-0.1.62-windows-x86_64.zip`, 72,579,943 bytes, SHA-256
`d3e88c514d62d8a83576f64e100eb8788bab415e54a7ff996cc95855374da92d` (`TUNED_SHA256 = 0c0d563b…`,
`TUNED_BF16_SHA256 = 4a187d5b…`). It matches the Control embedded in the rebuilt installation program. The Linux
x86_64 package is rebuilt from the current tree too: `nostroma-control-0.1.62-linux-x86_64.tar.gz`, 97,639,466 bytes,
SHA-256 `b5a6f76c4751dcc071858e89259adc9c02b48bfc1279d38c1bc40c0b30f892d9`.

The 12 engine packages are built from `9dd725c4`, signed and in `RELEASE/engine`: the two Windows CUDA packages
(`9dd725c44760+cuda12.9` and `9dd725c44760+cuda13.0`), the Windows HIP packages `rdna2` (`gfx1030`, `gfx1031`),
`rdna3` (`gfx1100`, `gfx1101`, `gfx1102`, `gfx1151`) and `rx9070` (`gfx1200`, `gfx1201`), and the seven Linux x86_64
packages: `cuda13` (`sm_75`, `sm_86`, `sm_89`, `sm_120`, NVIDIA 580.65), `cuda12` (`sm_60` to `sm_89`, NVIDIA 575.51),
`hip-rx9070`, `hip-rx7900`, `hip-rx6000`, `hip-halo`, and `sycl` (`intel-arc`, JIT from SPIR-V). Each `.tar.gz` has its
`.entry.json` next to it. `packaging/package_engine.py --verify`, `packaging/binary_deps.py` and the Ed25519 signature
check pass for all 12, and each `BUILD.json` names commit `9dd725c44760`. Every Linux engine carries its
`nostroma-vision` reader, built for the same backends as the engine. The SYCL package bundles the oneAPI runtime and
`libz.so.1`, which `libur_loader.so.0` needs. The Linux engines were built and verified only: they were not started on
real GPUs, so no runtime result is claimed for them. `hip-rx6000` is built and not tested on a real card, as
[AMD_HIP.md](AMD_HIP.md) says.

The CUDA 13 Windows package carries its own image reader, `nostroma-vision.exe`, built from commit `9dd725c4` for
`sm_75`, `sm_86`, `sm_89` and `sm_120`. Both Windows CUDA packages start on Windows with no model loaded:
`nostroma.exe --version` prints `nostroma 0.1.62` and `--help` prints the usage, each with exit 0, and the two picture
readers also start and answer (RTX 5060 Ti, driver 621.47; this did not run a GPU kernel).

The two CUDA 13 `q4_lite` shape packages for Qwen4-35B-A3B are built from `9dd725c4`, signed and in `RELEASE/shapes`
and `RELEASE/upload`: `nostroma-q4-lite-0.1.62-windows-x86_64-cuda-cuda13.tar.gz` and
`nostroma-q4-lite-0.1.62-linux-x86_64-cuda-cuda13.tar.gz`. Both are text-only (`BUILD_VISION=0`); Qwen4 does not use
pictures. The Linux package was built and verified only, not started.

## Still to build

These 2 files are not built for the release and are not in `RELEASE/upload/` (no arm64 box):

| Asset | Status |
| --- | --- |
| `nostroma-control-0.1.62-linux-aarch64.tar.gz` | not built: needs an arm64 box |
| `nostroma-engine-0.1.62-linux-aarch64-cuda-cuda13.tar.gz` | not built: needs an arm64 box |

`RELEASE/upload-0.2.17-test/` is an earlier test folder with a test feed (`sequence 999999`); `RELEASE/upload/` is the
real one, with the 30 files published on v0.2.17 (the two ARM64 assets above are not included; the Android APK is a separate release asset).

0.2.17 does not carry the five frozen `dsv41` packages: the last published feed (`v0.2.16`) has no `dsv41` member, so
there is nothing to copy. They were for Nostroma 0.2.13 and earlier.

## What this release contains

`RELEASE/upload/` holds 30 files: the two installers and their signatures, the two x86_64 Control packages, the 12
engine packages, the two `q4_lite` shape packages, the two drafters, the two feeds and their signatures, `install.sh`,
`install.ps1`, `install-manifest.txt` and `SHA256SUMS.txt`. Only the Linux ARM64 Control and engine are missing. The
CUDA 13 variant installer is separate and is not an upload asset. `nostroma-feed.json` is sequence 2 and passes
`verify-feed` (12 engine packages, 2 Control, 2 drafters, 2 shape engines); `check_assets.py` reports the 2 ARM64
assets missing and no extra file. The release also carries the signed Android APK
(`Nostroma-0.2.17-android-arm64.apk`), outside `RELEASE/upload/` and `SHA256SUMS.txt`.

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

## Publishing

Nostroma 0.2.17 is published on GitHub as the latest release:
https://github.com/earenbaz80/Nostroma/releases/tag/v0.2.17. The two private keys are outside this repository, in
`nostroma-keys/`; do not add them to git. The tag `v0.2.17` names `fd6f6c10`, not `9dd725c4`; the moved tag is
recorded in `docs/data/release-exceptions.json` with `built_commit` `9dd725c44760`. `RELEASE/upload/` holds 30 files
with `SHA256SUMS.txt`; the 2 missing ARM64 assets still need an arm64 box. The signed Android APK is a separate asset of
the same release, so v0.2.17 has 31 published assets. See
[RELEASE_CHECKLIST.md](RELEASE_CHECKLIST.md).
