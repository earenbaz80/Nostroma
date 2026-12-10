# Nostroma 0.2.17

The general Windows installer and the Linux AppImage are rebuilt with the new drafter pins and signed; the CUDA 13
variant and the two Windows CUDA engine packages are built and signed locally. No 0.2.17 asset is published.

The app and Terminal are 0.2.17. Control and the engines are 0.1.62. The release covers Windows x86_64, Linux x86_64,
Linux ARM64 for Control and the engine, the AMD and Intel Arc engines, and the two DFlash2 drafter packs. macOS is not
part of it.

## Built and signed

| Installer | Bytes | SHA-256 | Signature SHA-256 |
| --- | --- | --- | --- |
| `Nostroma-0.2.17-windows-x64-setup.exe` | 112,373,128 | `61dcb2e7a18cc356b0a4658222905e590968aa42ed1e7f97b86cb1fccf7e5880` | `e694f73ab9fa8eb368c22590fcefe69f1cd5c07a83f18245936d5af951ab030c` |
| `Nostroma-0.2.17-windows-x64-cuda13-setup.exe` | 656,928,826 | `475455704e1f54db715e3a6816fa565e2777965c5576184e67ff67ff85e3f0e0` | `073bfcc3b135f3a98f1c3e4838069d48d9f139e7a1f9218e320f24bbb1c30be5` |
| `Nostroma-0.2.17-linux-x86_64.AppImage` | 241,183,224 | `c5220f5ddd2e10ea8b62fec44b6d55634dac2bf7ba5dfbddf4c293227f925292` | `678514e4645844afd22ac10eac98f93d225883564c95846bd90c189863f437a3` |

The general installer and the AppImage carry the app and Control, without an engine. The CUDA 13 variant carries
engine 0.1.62 with its own `nostroma-vision.exe`. All three signatures were verified with `feed_tool.py
set-app-platform`. No speed or quality measurement is published for 0.2.17.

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

The Windows Control package is rebuilt from `9dd725c4` with the new drafter pins and verified:
`nostroma-control-0.1.62-windows-x86_64.zip`, 72,507,254 bytes, SHA-256
`0474481568417fc816727ef0d906f10071b0241b66a36bbb366646fcb47e3250` (`TUNED_SHA256 = 0c0d563b…`,
`TUNED_BF16_SHA256 = 4a187d5b…`).

The two Windows CUDA engine packages are built, signed and in `RELEASE/engine`:

| Engine package | Bytes | SHA-256 | Build id | Architectures |
| --- | --- | --- | --- | --- |
| `nostroma-engine-0.1.62-windows-x86_64-cuda-cuda12.tar.gz` | 847,894,658 | `18e86abbee5902a3a270bcefd1c5f4ec8c15f7a44bffc1cc0be8e01e3070a7b9` | `9dd725c44760+cuda12.9` | `sm_60`, `sm_61`, `sm_70`, `sm_75`, `sm_80`, `sm_86`, `sm_89` |
| `nostroma-engine-0.1.62-windows-x86_64-cuda-cuda13.tar.gz` | 578,118,951 | `5578476b1c5c89cde2c5876135ecff419f7edceed6f5a6e65cf921adfdbab349` | `9dd725c44760+cuda13.0` | `sm_75`, `sm_86`, `sm_89`, `sm_120` |

Each `.tar.gz` has its `.entry.json` next to it. `package_engine.py --verify`, `binary_deps.py` and the Ed25519
signature check pass for both. The CUDA 13 package carries its own image reader, `nostroma-vision.exe`, built from
commit `9dd725c4` for `sm_75`, `sm_86`, `sm_89` and `sm_120`. Both packages start on Windows with no model
loaded: `nostroma.exe --version` prints `nostroma 0.1.62` and `--help` prints the usage, each with exit 0, and the two
picture readers also start and answer (RTX 5060 Ti, driver 621.47; this did not run a GPU kernel).

## Still to build

These 17 files are not built for the release and are not in `RELEASE/upload/`:

| Asset | Status |
| --- | --- |
| `nostroma-control-0.1.62-linux-aarch64.tar.gz` | not built |
| `nostroma-engine-0.1.62-linux-aarch64-cuda-cuda13.tar.gz` | not built |
| `nostroma-engine-0.1.62-linux-x86_64-cuda-cuda12.tar.gz` | not built |
| `nostroma-engine-0.1.62-linux-x86_64-cuda-cuda13.tar.gz` | not built |
| `nostroma-engine-0.1.62-linux-x86_64-hip-halo.tar.gz` | not built |
| `nostroma-engine-0.1.62-linux-x86_64-hip-rx6000.tar.gz` | not built |
| `nostroma-engine-0.1.62-linux-x86_64-hip-rx7900.tar.gz` | not built |
| `nostroma-engine-0.1.62-linux-x86_64-hip-rx9070.tar.gz` | not built |
| `nostroma-engine-0.1.62-linux-x86_64-sycl.tar.gz` | not built |
| `nostroma-engine-0.1.62-windows-x86_64-hip-rdna2.tar.gz` | not built |
| `nostroma-engine-0.1.62-windows-x86_64-hip-rdna3.tar.gz` | not built |
| `nostroma-engine-0.1.62-windows-x86_64-hip-rx9070.tar.gz` | not built |
| `nostroma-dsv41-0.1.59-linux-aarch64-cuda-cuda13.tar.gz` | carry from the previous release |
| `nostroma-dsv41-0.1.59-linux-x86_64-cuda-cuda13.tar.gz` | carry from the previous release |
| `nostroma-dsv41-0.1.59-linux-x86_64-hip-rx9070.tar.gz` | carry from the previous release |
| `nostroma-dsv41-0.1.59-windows-x86_64-cuda-cuda13.tar.gz` | carry from the previous release |
| `nostroma-dsv41-0.1.59-windows-x86_64-hip-rdna3.tar.gz` | carry from the previous release |

`RELEASE/upload-0.2.17-test/` is an earlier test folder with a test feed (`sequence 999999`); `RELEASE/upload/` is the
real one. Nothing in either folder is published.

The five frozen `dsv41` packages are carried from the previous release, not rebuilt:

- `nostroma-dsv41-0.1.59-linux-aarch64-cuda-cuda13.tar.gz`
- `nostroma-dsv41-0.1.59-linux-x86_64-cuda-cuda13.tar.gz`
- `nostroma-dsv41-0.1.59-linux-x86_64-hip-rx9070.tar.gz`
- `nostroma-dsv41-0.1.59-windows-x86_64-cuda-cuda13.tar.gz`
- `nostroma-dsv41-0.1.59-windows-x86_64-hip-rdna3.tar.gz`

## What this release contains

`RELEASE/upload/` holds 17 files: the two installers, the two Control packages, the two Windows CUDA engines, the two
drafters, the two feeds, `install.sh`, `install.ps1`, `install-manifest.txt` and `SHA256SUMS.txt`. The Linux ARM64
Control, the other 11 engine packages and the five `dsv41` packages are still missing. The CUDA 13 variant is separate
and is not an upload asset.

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

## Publishing

No 0.2.17 file is published. The two private keys are outside this repository, in `nostroma-keys/`; do not add them to
git. The tag `v0.2.17` names `9dd725c4`, and `RELEASE/upload/` holds 17 files with `SHA256SUMS.txt`. Publishing also
needs the 17 missing assets. See [RELEASE_CHECKLIST.md](RELEASE_CHECKLIST.md).
