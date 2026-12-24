# Install Nostroma

This page is for anyone installing or updating Nostroma (version 0.2.17). Use the **desktop app** for a graphical
interface, or the **Terminal** for `nostroma launch` and coding tools. Both use released engine packages. A normal
install does not need a source checkout or a startup `.bat` file. The **Android app** is in the source tree and built
with Gradle; the signed `arm64-v8a` APK is published in the release assets ([Android app guide](ANDROID.md)).

## Quick start

| I want | Do this |
| --- | --- |
| A window with chat | Download the installer from the [latest release](https://github.com/earenbaz80/Nostroma/releases/latest) ([steps](#the-app)) |
| The terminal, or my coding tool | Run the one-line install, then `nostroma launch` ([steps](#the-terminal)) |
| The phone app | Download the Android APK from the [latest release](https://github.com/earenbaz80/Nostroma/releases/latest) ([steps and limits](ANDROID.md)) |

The Android app runs only small models locally on the phone. The large desktop models (Qwen3.8-Flash-Next,
Qwen3.6-35B-A3B and Qwen4-35B-A3B) run on the computer and are available from the Android app only remotely in Remote
mode ([ANDROID.md](ANDROID.md)).

[Requirements](#what-you-need) · [Desktop app](#the-app) · [Terminal](#the-terminal) ·
[Update](#updating) · [Files and folders](#where-things-are-stored) · [Build from source](SOURCE_INSTALL.md)

## What you need

| Computer | Guide |
| --- | --- |
| Windows 10/11 or Linux x86-64 with an NVIDIA RTX GPU | Use the app or the Terminal. The engine for your card is downloaded for you. [Older NVIDIA cards](OLDER_GPUS.md) use the CUDA 12 engine. |
| Windows or Linux x86-64 with a supported AMD Radeon | [AMD guide](AMD_HIP.md), including the card-to-package table. |
| Linux x86-64 with Intel Arc | [Intel Arc guide](INTEL_ARC.md); install the driver/compute runtime and check model preparation requirements |
| AMD Ryzen AI Max / Strix Halo | [Strix Halo guide](STRIX_HALO.md) |
| NVIDIA DGX Spark (Linux ARM64) | [DGX Spark guide](DGX_SPARK_LINUX.md). Use the Terminal; there is no desktop app for ARM64 Linux. |

Memory and disk needs depend on the **model, quantization, context and enabled features**. Check
[which model fits](MODELS.md#pick-by-memory); download size is not the same as RAM use. Unified memory counts once.
Use an SSD and leave room for helper files and model preparation. The Terminal's `--plan` prints what is missing.

Install a graphics driver that supports the package you choose. CUDA 13 packages require NVIDIA driver 580 or newer;
older NVIDIA cards use CUDA 12. AMD and Intel requirements are in their guides. Packaged GPU runtimes do not replace
hardware drivers. Models and updates need an internet connection to download.

## The app

1. Open the [latest release](https://github.com/earenbaz80/Nostroma/releases/latest).
2. Download the one installer for your system. There is one per system, not one per graphics card:
   - **Windows:** run `Nostroma-0.2.17-windows-x64-setup.exe`. It installs for your user and needs no administrator rights.
   - **Linux:** make `Nostroma-0.2.17-linux-x86_64.AppImage` executable, then open it. If FUSE is unavailable, run the
     downloaded file with `--appimage-extract-and-run`. [Linux help](TROUBLESHOOTING.md).
3. The installer has no engine inside. On first start the app shows the engine for your graphics card with its size
   and one **Download** button, with progress and resume. If you already downloaded the engine file, choose **I
   already have the file** and it installs without internet. A computer with no internet can also take a prepared
   folder with the engine and the model ([offline install](OFFLINE.md)).
4. Choose a model and its storage folder, let it download, then chat.

The `nostroma-engine-…` and `nostroma-control-…` archives on the release page are components, not installers. The
installer is the same file for a first install and for an update. There is no Intel desktop installer yet; Intel Arc
runs on Linux only, through the [Terminal](INTEL_ARC.md).

The first launch can take time to check and prepare large model files. Watch its progress and logs; there is no fixed
startup time for every model or computer. Closing the desktop app stops its managed engine.

The provider order recommended here is **ISTA-DASLab, Unsloth, Gyro, then others**, when a compatible pack fits.
Current app recommendations can differ; choose the model explicitly when you want a particular provider.

## The Terminal

Install once, then use `nostroma launch`. The Terminal includes Python and downloads the engine for your computer.

**Linux**

```sh
curl -fsSL --connect-timeout 15 --max-time 120 https://github.com/earenbaz80/Nostroma/releases/latest/download/install.sh -o install.sh && sh install.sh
```

**Windows PowerShell**

```powershell
irm -TimeoutSec 120 https://github.com/earenbaz80/Nostroma/releases/latest/download/install.ps1 | iex
```

Nostroma 0.2.17 is published on GitHub as the latest release, so `releases/latest` serves it. To pin that release,
replace `latest` with `download/v0.2.17` in both commands.

To install a named release later (an older one that worked), keep `install.ps1` and run `.\install.ps1 -Version 0.2.17`;
with the pipe, which cannot pass a parameter, set `$env:NOSTROMA_VERSION = '0.2.17'` before the line. The Terminal and
the engine come from that release's folder, and `nostroma launch` keeps using it. On Linux, point `NOSTROMA_FEED` at
the release folder, as above.

On Windows, open a **new terminal** afterwards. On Linux, if `nostroma` is not found, use the full path printed
by the installer (normally `~/.local/bin/nostroma`) or add that folder to your shell's PATH.

```sh
nostroma launch
```

Follow the screens to choose a model, context, storage folder and access settings. The monitor opens after startup.
Use the address printed by Nostroma; the default local endpoint is `http://127.0.0.1:8080`.
The Terminal opens a browser only when you add `--open`.

For a script or AI agent, inspect a plan before downloading. This example selects ISTA-DASLab Q2_0 explicitly:

```sh
nostroma launch --family qwen --model q2_0 --plan
nostroma launch --family qwen --model q2_0 --yes --no-tui
```

`--no-tui` leaves the server running in the background. Check it, connect a tool, or stop it:

```sh
nostroma launch --status
nostroma connect
nostroma launch --stop
```

If a model is already running with different settings, add `--restart` to replace that run; `--yes` alone does not
restart it. A restart interrupts current answers. See [all launch options](TERMINAL_LAUNCH.md),
[advanced Terminal commands](TERMINAL.md), and [agent setup](AI_SETUP.md).

## Updating

**Desktop app:** open **Settings → About** and press **Check for updates**. The check asks GitHub for the latest
published release and offers a **Download** link for this system's installer when a newer version exists. Engine
updates are separate, in **Settings → Engine**, which checks only when you press its button. Opening either panel
shows the last check kept on this computer. Unload running models before replacing the engine; if a model is loaded
when you start an engine update, the app asks before stopping it and offers to start it again afterwards. Your
model files and settings are kept.

**Terminal:**

```sh
nostroma update --check
nostroma update
nostroma --version
```

With a model loaded, `nostroma update` says which model, asks before it stops it, downloads the new engine while the model keeps
serving, stops it cleanly, updates, and asks whether to start it again with the same settings (answer no and it stays stopped;
the start line is printed). If the update fails the old engine stays in use and the model can be started again. The launch
monitor and the start screen show one quiet line when a newer engine is available; press `u` in the monitor to update.
In a script nothing is asked: `--yes` alone never stops a model (exit 7, nothing changed); `--stop-model` lets the update stop it
and `--start-again` starts it again afterwards (exit 8 if it did not start again). The next Terminal command uses the updated
Control component. The app, Control and engine have separate version numbers, so they can differ.

Use `nostroma components rollback` to return to the previous engine. See [update details](../packaging/UPDATES.md).
Source checkouts have a [separate update workflow](SOURCE_INSTALL.md#updating).

## Where things are stored

| Item | Default location |
| --- | --- |
| Desktop chats and host state | `~/.nostroma` (or `NOSTROMA_HOME`) |
| Engine components, Windows | `%LOCALAPPDATA%\Nostroma\components` |
| Engine components, Linux | `$XDG_DATA_HOME/nostroma/components`, normally `~/.local/share/nostroma/components` |
| Terminal files | The `terminal` folder beside `components`; the installer prints the exact path |
| Models | The folder chosen in the app or launch screens; an existing model library is reused |

The desktop app normally proposes `Documents/Nostroma/Models` for a new library. In **Settings → Storage** you can
move the library with **Change directory** or pick a folder with **Choose folder**; moving copies first and switches
over when the copy is complete. The Terminal discovers saved folders from earlier installs. Use the path shown by
the app or `nostroma models list`, not an assumed folder name.
`--data-dir` changes where new downloads go; it does not move existing models unless you add `--move-data`.
See [model discovery](TERMINAL_LAUNCH.md#models-you-already-have).

## More options

- [Docker](DOCKER.md)
- [Offline install: the engine and the model in one folder](OFFLINE.md)
- [Build or run from a source checkout](SOURCE_INSTALL.md)
- [Multiple GPUs](MULTI_GPU.md)
- [Troubleshooting and logs](TROUBLESHOOTING.md)
- [Model compatibility](MODELS.md)
