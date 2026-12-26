# Nostroma packaging: targets, recipes and locks

This page is for developers who build the desktop app, the Terminal archive and the engine packages. To install Nostroma, use
[docs/INSTALL.md](../docs/INSTALL.md). It describes the current release (app and Terminal 0.2.17, Control 0.1.62, engines 0.1.62).
How packages are signed and published is in [UPDATES.md](UPDATES.md), and the package format is in [ENGINE-COMPONENT.md](ENGINE-COMPONENT.md).

Release assets show what was published; the platform guides and retained reports show what was tested. A published package does not
qualify every GPU, model or feature on its platform.

## Quick start

| I want to | See |
| --- | --- |
| Build the desktop app | [Desktop app](#desktop-app) |
| Build an installer with the optional Harness | [The installer and the optional Harness](#the-installer-and-the-optional-harness) |
| Build an engine package | [ENGINE-COMPONENT.md](ENGINE-COMPONENT.md#building-a-package) |
| Check the Windows build toolchain (Visual Studio, CUDA, CMake, Ninja) | [The Windows build toolchain](#the-windows-build-toolchain) |
| Carry an engine and a model to a PC with no internet | [docs/OFFLINE.md](../docs/OFFLINE.md) |
| Build the Terminal archive | [The Terminal archive](#the-terminal-archive) |
| Sign and publish a release | [UPDATES.md](UPDATES.md#releasing) |
| Test an update against a local feed | [UPDATES.md](UPDATES.md#testing-locally) |

## The target matrix

Each row is an OS, CPU ABI and backend. A row is `qualified` only after the acceptance checklist
([below](#what-a-platform-must-produce-before-it-is-qualified)) has run on it.

| Target | App artifact | Engine package recipe | Status |
| --- | --- | --- | --- |
| `windows-x86_64-cuda` | NSIS `.exe` (Tauri) | `cuda13` and `cuda12` | Built and tested on a Windows PC with an NVIDIA card: silent install with a System32-only PATH, a real model, an agent chat. |
| `windows-x86_64-hip` | NSIS `.exe` (Tauri) | `tools/hip/build_windows.bat` | Published. Strix Halo inference is recorded in [STRIX_HALO.md](../docs/STRIX_HALO.md). This does not qualify every discrete Radeon card ([AMD_HIP.md](../docs/AMD_HIP.md)). |
| `linux-x86_64-cuda` | AppImage (Tauri) | `packaging/build_cuda_linux.sh`, built in a glibc 2.35 chroot | `cuda13` built and tested on RTX 3060 and RTX A4000 (app in the browser, a real model, a picture). `cuda12` built. |
| `linux-x86_64-hip` | AppImage (Tauri) | `packaging/build_hip_linux.sh` | `rx9070` (gfx1200 / gfx1201) built and tested on a Radeon AI PRO R9700. `rx7900` (gfx1100 / 1101 / 1102) built, not run on an RX 7000 card. `rx6000` (gfx1030 / 1031) built, not tested on a real RX 6000 card. |
| `linux-aarch64-cuda` | none (no AppImage for arm64) | `packaging/build_cuda_linux_aarch64.sh`, built on the DGX Spark (`cuda13`, `sm_121`) | The engine package and the Terminal archive built and tested on one DGX Spark ([DGX_SPARK_LINUX.md](../docs/DGX_SPARK_LINUX.md)). Not tried on any other arm64 machine. |
| `linux-x86_64-sycl` | none | `packaging/build_sycl_linux.sh` (one JIT package for Alchemist and Battlemage) | Engine package built and tested on an Arc A750. Battlemage is supported and untested by us. |
| `windows-x86_64-sycl` | none | none | Gated. No native Windows SYCL path exists upstream. |

**CUDA on RTX 50.** Engines built with CUDA 12.8 crashed in the prompt path on sm_120 (#220, #224). Use CUDA
13.0 or newer for an RTX 50 card.

Cross-compilation is not attempted for the desktop app. Tauri bundles are per OS, and the Windows installer is built on Windows.
The Python contracts, the owner transport, the checks and the engine build recipes are portable.

## The private Node runtime

The desktop bundle ships a pinned standalone Node beside the App Host, so an end user supplies no runtime. It is not committed
(about 117 MB, an input rather than source). Fetch and verify it:

```sh
apps/desktop/scripts/fetch-node.sh                 # host platform
apps/desktop/scripts/fetch-node.sh --target linux-x64
apps/desktop/scripts/fetch-node.sh --check         # verify what is installed
```

The script refuses an archive whose SHA-256 differs from the digest recorded for that target. The digests come from nodejs.org's
`SHASUMS256.txt` for the pinned version. To bump the version, change `NOSTROMA_NODE_VERSION`, add the new digests and run `--check`.
`fetch-node.ps1` is the Windows equivalent.

## Desktop app

```sh
cd apps/desktop
./scripts/fetch-node.sh                                                      # the sidecar (once)
npm install --prefix ../host && npm --prefix ../host run build                # the UI
python scripts/stage-control.py --check                                      # the staged Control folder, before the installer
cargo tauri build --bundles nsis                                             # Windows, on Windows: per-user NSIS installer
cargo tauri build --bundles appimage deb                                     # Linux, on Linux
```

The Windows installer is per-user and needs no elevation (`installMode: currentUser` in `tauri.conf.json`). Models, profiles and
sessions live outside the install directory (`~/.nostroma` and the platform state directories), so uninstalling the app does not remove them.

Build boxes build without a signing key: the default `tauri.conf.json` has `createUpdaterArtifacts: false`. Signing happens on the
release PC ([UPDATES.md](UPDATES.md#releasing)).

### The installer and the optional Harness

The own loop is the default for new chats since P5.3. The normal `tauri.conf.json` leaves `resources/harness` out, so
the normal installer starts with the own loop and carries no `harness/` folder. To build an installer that also carries
the optional DeepSeek Harness (the rollback `NOSTROMA_AGENT=harness` works out of the box there), stage the Harness and
stack `tauri.with-harness.conf.json` after the release overlay:

```sh
cd apps/desktop
./scripts/fetch-node.sh
npm install --prefix ../host && npm --prefix ../host run build
python scripts/stage-control.py --check
node scripts/stage-harness.mjs --src <built Harness checkout>   # stages resources/harness and resources/browser-mcp
cargo tauri build --bundles nsis --config src-tauri/tauri.update.conf.json --config src-tauri/tauri.with-harness.conf.json
# Linux:
cargo tauri build --bundles appimage deb --config src-tauri/tauri.update.conf.json --config src-tauri/tauri.with-harness.conf.json
```

On the normal installer `NOSTROMA_AGENT=harness` works only when the Harness component is installed separately
(`<install>/harness`, `NOSTROMA_HARNESS_DIR`, or `<components>/harness`); an existing Harness chat without it ends with
the plain component-missing message.

The browser tool server (Playwright's MCP server and its two libraries) lives in its own `resources/browser-mcp`
folder, staged by `apps/desktop/scripts/stage-browser.mjs` (or by `stage-harness.mjs`, which runs it too). The
normal installer always keeps that folder, so the assistant's browser tools work without the Harness. A source checkout
stages it from an installed `node_modules` or a Harness checkout:

```sh
node apps/desktop/scripts/stage-browser.mjs --src <built Harness checkout>
```

> **Measured on:** Windows x86_64, local NSIS build, 24 December 2026, from this tree with
> `src-tauri/tauri.update.conf.json`. Default installer (no Harness): 78,326,293 bytes (74.70 MiB), with 158
> `browser-mcp/` files in 7-Zip and 0 root `harness/` files. The same build stacked with
> `src-tauri/tauri.with-harness.conf.json`: 113,231,635 bytes (107.99 MiB), with 23,415 `harness/` files and 158
> `browser-mcp/` files. The default is 34,905,342 bytes (30.8%) smaller. The staged `resources/harness` folder is
> 240,254,670 bytes in 23,415 files (229.12 MiB). Earlier measurement (23 December 2026, before the browser server
> moved out of `resources/harness`): 113,242,781 bytes with Harness and 75,889,005 bytes without it. Linux package
> sizes and runtime speed were not measured. Draft notes for the next build are in
> [docs/release-notes-0.2.18.md](../docs/release-notes-0.2.18.md).

### An installer that carries the engine (per card)

The release installer carries no engine: one installer serves every graphics card, and the engine comes from the feed. A *variant*
installer is one per card instead, so that install starts a model with nothing downloaded:

```sh
python apps/desktop/scripts/stage-engine-bundle.py stage --engine <package folder> [--engine <package folder> ...]
cargo tauri build --bundles nsis                     # the default config: tauri.update.conf.json maps no engine-bundle
python apps/desktop/scripts/stage-engine-bundle.py check
python apps/desktop/scripts/stage-engine-bundle.py finish --artifact src-tauri/target/release/bundle/nsis/Nostroma_<version>_x64-setup.exe
```

One installer can carry a **set** of packages, for a PC whose card cannot be known in advance: `cuda13` and `cuda12` (the driver
decides which one runs: the two CUDA builds LM Studio shows), or one package per make of card (`--engine cuda13 --engine hip`).
The first start unpacks the ones that fit and skips the rest. `--max-size` (default `8G`, `0` for no cap) is the room the set may
take inside the installer; `stage` and `check` refuse a set over it, and `check` takes the same flag when it was raised.

`stage` verifies every file of every package, requires its signature (`--allow-unsigned` only for a locally built engine), and
refuses one built for another platform, a model shape's engine, or two packages the first start cannot tell apart (the same
platform, backend and driver floor: it would install the newest and the other would be dead weight). It replaces whatever was
staged before: the staged set is exactly what this installer carries. `check` repeats those checks on the staged tree and prints
the installer names (`Nostroma-<product version>-windows-x64-cuda12+cuda13-setup.exe`: the packages' tags joined with `+`, or
`--tag`). `finish` copies the built installer to that name and writes `<name>.engine.json` with the installer's digests and one
entry per engine (schema 2; `engine` repeats the first entry, so a one-engine reader still works), for the release notes. `clean`
puts the tree back, so the next build is the normal one.

The installer does not unpack the engines; the app's first start does (`apps/host/server/bundled-engine.mjs`): it checks each
copy against its manifest, unpacks only what fits this PC (one package per platform, backend and driver floor; a package for
another make of card is left alone and the PC is told which download to get), puts it in the components folder, and removes the
left-over copies once those same engines are complete in the store. Settings > Engine (`nostroma_control/engine_library.py`)
then lists what was installed and switches between them, with no new download. App updates stay engine-less and one size for
every card.

## The Windows build toolchain

An engine build on Windows needs Visual Studio with the C++ x64 tools, the CUDA toolkit of each variant, CMake 3.24 or
newer and Ninja. `packaging/toolchain_windows.py` answers whether this machine has them, and installs the ones it can:

```sh
py -3 packaging\toolchain_windows.py --check
py -3 packaging\toolchain_windows.py --check --tools D:\cuda-installers\tools --output json
py -3 packaging\toolchain_windows.py --install --installers D:\cuda-installers     # administrator for VS and CUDA
```

The engine build runs the same check itself before it configures anything, and stops with the fixes when
something is missing. It also uses the `vcvars64.bat` of the instance the check chose, and the portable CMake
and Ninja it finds. `NOSTROMA_TOOLCHAIN_CHECK=off` skips that preflight, for a machine that is set up some other
way.

What it reads, and the four things it was written for:

- **Visual Studio.** `vswhere.exe` is asked for every instance with
  `Microsoft.VisualStudio.Component.VC.Tools.x86.x64`, and each one is confirmed on disk
  (`VC\Auxiliary\Build\vcvars64.bat` and `VC\Tools\MSVC\*\bin\Hostx64\x64\cl.exe`). It does not take `-latest`: on
  the 0.2.16 box that answered the Visual Studio 2026 Build Tools while the release's toolchain is 2022
  (`C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools`, 17.14.37906.3). The 2022 instance is preferred,
  another usable one is accepted with a note, and `--require-2022` refuses it.
- **CUDA, one line per version** (default: the versions `build_cuda_windows.py` builds). Only a toolkit whose
  `nvcc --version` names that release passes, so a 13.5 on `CUDA_PATH` does not stand in for 13.0. An `nvcc` without
  `nvvm\bin\cicc.exe` fails with the subpackage named: CUDA 13 ships the compiler's back end as `nvvm_13.0`, and a build
  that installed only `nvcc_13.0` stopped at the first compile with `The system cannot find the path specified`.
- **CMake and Ninja** from `PATH`, then a portable folder (`--tools`, `%NOSTROMA_TOOLCHAIN_DIR%`,
  `%LOCALAPPDATA%\Nostroma\toolchain`). CMake must be 3.24 or newer, which is the floor in `CMakeLists.txt`.
- **`--install`** runs `vs_BuildTools.exe` and the version's CUDA installer from `--installers`, and unpacks a
  `cmake*.zip` or `ninja*.zip` into the portable folder (the two zips need no administrator). A CUDA 13.x is installed
  in full; a 12.x from a component list without `Display.Driver`, so an installed driver is never replaced. When a
  bundle refuses to start (measured: exit `0xE0E00064`, an empty log), it extracts the bundle with 7-Zip and runs the
  inner `setup.exe`.

The exit code is 0 when every check passes, 1 when something is missing, 3 when an install ran and something is still
missing, and 4 when the step needs administrator.

## Nostroma Control and the engine in the installed app

The installer carries Control. It does not fetch anything when it runs.

**Control** (`<install>/control`, built by `apps/desktop/scripts/stage-control.py`) is the same bundle as the Terminal archive:
the pinned CPython 3.12.15, the hash-locked wheels, `nostroma_control`, `nostroma_cli` and `serve`, plus a `BUNDLE.json` with the
interpreter and lock digests. The host finds it beside itself or through `NOSTROMA_CONTROL_DIR`, runs it on its own interpreter
(`PYTHONNOUSERSITE=1`, no `PYTHONHOME` or `PYTHONPATH`) and starts a model with `nostroma profile create|use-config` and
`nostroma runtime start`. The engine then runs under the owner runtime (loopback TCP and a 256-bit token on Windows, a private
socket elsewhere; a Job Object or process group; leases), and a second client such as the Terminal can attach to the same instance.

The app starts each engine with `runtime start --die-with-pid <host>`, so the engine ends with the host. The host ends with the shell
(a kill-on-close Job Object on Windows; the host watches its parent everywhere). The app is a single instance: a second launch focuses
the open window. One app can run several engines (profiles `app-1`, `app-2`, ...). Every close path is in [docs/CLOSING.md](../docs/CLOSING.md).

**The engine.** The Windows and Linux installers carry no engine. On the first start the app shows the engine for the card with its size
and one Download button (with progress and resume), or installs an engine file the person already has ("I already have the file").
The engine ends up in the per-user
component folder, after the package is checked against its manifest (`%LOCALAPPDATA%\Nostroma\components`, `$XDG_DATA_HOME/nostroma/components`, or `NOSTROMA_COMPONENTS_DIR`),
where Control finds it like any engine that `nostroma update` installed:

    components/engine/<version>-<platform>-<backend>[-<variant>]/
        engine-component.json     the manifest (see ENGINE-COMPONENT.md)
        nostroma[.exe]  *.dll | *.so   the binary and the GPU runtime libraries beside it

A run config names it as `"exe": "component:nostroma-engine"`. At start, `nostroma_control/engine_component.py` picks the package for this PC
(platform, then the backend its GPU needs, found with nvidia-smi, rocminfo or sycl-ls, or `NOSTROMA_ENGINE_BACKEND`), checks every
file's size and SHA-256 and puts the package folder first on the library path. A mismatch is `EngineIntegrityError` and nothing starts.

When no package matches, `nostroma serve` ends with exit 5 and "No engine for this PC was found". It never fetches. Before that point
everything is a warning: `nostroma launch` says it could not find an engine, asks whether to go on, downloads the model and ends with
the next step (exit 0, nothing started). The app shows the same warning with an "Update engine" button in Settings.
`packaging/package_engine.py` makes a local package from a build folder. `packaging/offline_bundle.py` puts one package
and one model into a folder, checks every file of both, and installs the package where Control reads it; that is the path
for a computer with no internet ([docs/OFFLINE.md](../docs/OFFLINE.md)).

**No acquisition at run time.** `NOSTROMA_NO_ACQUIRE=1` (set by the Tauri shell for the host, and by the host for Control) makes
`nostroma_control/acquisition.py` refuse pip, downloads and compiles. On the host side `server/acquisition.mjs` refuses the llama.cpp
and cloudflared fetches (a connector placed in `components/cloudflared/` is used as it is). Models the user chooses to download are a
separate, explicit action. `apps/host/tests/no-acquire.test.mjs` fails on any outbound request or installer process.
`apps/desktop/scripts/installed-flow.mjs` drives an installed app end to end.

## The Terminal archive

The Terminal bundles a private Python and its dependencies for `windows-x86_64`, `linux-x86_64` and `linux-aarch64` (DGX Spark)
(`package_terminal.py --target ...`, built on the target OS).

- The interpreter is python-build-standalone CPython 3.12.15, digest-checked at build time.
- Packages come from `packaging/locks/runtime-<target>-cp312.txt` and are installed with
  `pip install --require-hashes --no-deps --only-binary=:all:` at build time only. `lock_wheels.py` makes the lock; review its diff when a pin changes.
- Wrappers: `bin/nostroma.cmd` and `bin/nostroma.ps1` on Windows, `bin/nostroma` on POSIX. `START-HERE.bat`, `SETUP.bat`, `UPDATE.bat`, `setup.sh`
  and `update.sh` use a `python/` folder beside them when there is one.
- `smoke_terminal.py <archive>` extracts an archive into a clean environment (a path with a space, a PATH with no Python) and runs
  `--version`, `doctor`, `profile list`, `install` and `serve --engine mock`.
- Check each archive's `BUNDLE.json` and lock digests. An old archive is not upgraded when the source lock changes.

## What a platform must produce before it is qualified

1. The app launches and the window serves the supplied UI from the host's origin.
2. The owner transport works: one owner per installation, a second client attaches, a stale owner can be recovered, and no client can stop a process it does not own.
3. Real inference on a supported pack, with the engine build hash and the model hashes recorded.
4. A qualification run on that platform, with raw evidence kept. The first qualification run in October 2026 is the earlier example: [history/docs/work/QUALIFICATION-KIT.md](../history/docs/work/QUALIFICATION-KIT.md).

## Release checks and gaps

- CI covers scripts, Terminal checks, Metal builds and Docker images ([.github/workflows](../.github/workflows)). It does not replace native desktop
  packaging, signing or real-GPU acceptance on every target. Some recipes still run by hand.
- Signing needs the owner's credentials, which are never in this tree. The feed and every engine package are signed with the feed key
  (`feed_tool.py`); the app installers with the Tauri updater key ([UPDATES.md](UPDATES.md)). No Windows code-signing certificate is configured,
  so Windows may warn about the installer.
- Check the licenses and provenance of bundled fonts and assets when packaging. The early D05 checklist lacked redistribution evidence;
  treat that as an open checklist finding, not an audit of every release asset.

## History / older measurements

- **Tauri config:** an early draft used `perMachine`, `oneClick` and `deleteAppDataOnUninstall`. The Tauri schema rejects them; the
  current config uses `installMode: currentUser`.
- **Repository size:** `apps/desktop/src-tauri/target` and the Node sidecar were briefly committed, which left about 324 MB in the git object
  store. They are untracked and ignored now. History was not rewritten.
- **Intel Arc:** official since 0.1.40.2. The 2026-10 B70 tests used the source build, not the engine package. `sycl/setup_intel.py` (Docker) remains the source-build route.
