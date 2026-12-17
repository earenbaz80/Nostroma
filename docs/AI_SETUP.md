# Set up Nostroma for a user

Use this guide when a user asks an AI agent to install Nostroma (version 0.2.17). There are three release routes. Pick
one; do not start from a source checkout.

- **The Terminal and `nostroma launch`** (below). This is the route for an agent that has a shell.
- **The desktop app.** One installer per system: `Nostroma-0.2.17-windows-x64-setup.exe`,
  `Nostroma-0.2.17-linux-x86_64.AppImage`, from the
  [latest release](https://github.com/earenbaz80/Nostroma/releases/latest). The installers carry no
  engine: on first start the app shows the engine for the user's graphics card and downloads it, or installs a file the
  user already has ("I already have the file"). Details: [INSTALL.md](INSTALL.md).
- **A computer with no internet.** One folder can carry the engine package and the model's files, checked and
  installed from there ([OFFLINE.md](OFFLINE.md)). The other two routes download, so neither finishes on that machine.

Model availability, provider preference and API details are in [AI_REFERENCE.md](AI_REFERENCE.md).

## 1. Check the computer and the requested model

- Check OS, CPU architecture, graphics cards, driver, available RAM/VRAM and free disk space.
- Use the [hardware guides](INSTALL.md#what-you-need). Linux and Windows packages are x86-64. Older GPUs, Intel Arc and low-memory machines have specific limits.
- Qwen4-35B-A3B is the third family. It is measured on Windows with NVIDIA (RTX 5060 Ti 16 GB, 64 GB RAM) up to 128K context, text only with no draft layer; other hardware is untested ([QWEN4.md](QWEN4.md)).
- Model support is separate from hardware support. <!-- cap:summary:qwen36 -->Qwen3.6-35B-A3B runs in the desktop app and in the Terminal. Hardware: NVIDIA on Windows; NVIDIA on Linux; AMD on Windows; AMD on Linux. Package present but not tested: NVIDIA DGX Spark. Does not run on: Intel Arc on Linux, Apple silicon. Per-hardware limits and measurements: [CAPABILITIES.md](CAPABILITIES.md#qwen36).<!-- /cap -->
- Check the **chosen pack's** memory and disk needs. Do not reuse a Flash-Next estimate for every family.
  Unified memory is one pool, not RAM plus VRAM. A completed download does not establish that a model can run.
- Keep the default local-only access. Share the server over a network only when the user asks; recommend an API key
  beyond localhost and explain any deliberate use of `--no-api-key`.
- Explain substantial downloads and follow the user's existing authorization and network/storage constraints.
  Do not install drivers or system build tools as an unannounced side effect of a normal Terminal install.

## No internet on the target computer: use an offline bundle

The other two routes download the engine and the model, so neither finishes on a machine that is never online. Prepare an
**offline bundle** where the files already are, then copy one folder over: the engine package for the target machine's
graphics card, one model's GGUF files, a manifest with every file's SHA-256, and a check that needs only Python. Making a
bundle needs a source checkout; the target computer does not.

```sh
python packaging/offline_bundle.py build --engine <components>/engine/<package> --model <the model folder> --out <bundle>
python packaging/offline_bundle.py verify <bundle>     # also reads the engine package's own manifest
python packaging/offline_bundle.py install <bundle>    # or copy <bundle>/engine/<package> into <components>/engine/
```

On the target computer, run `<bundle>/verify_bundle.py` first (Python 3.8 or newer, nothing else), then install the engine
and point Nostroma at `<bundle>/model/<name>`: **Models → "Use a local GGUF…"** in the app, or
`nostroma launch --model-path` in the Terminal. Nothing is downloaded, and the model files stay in the bundle.

Say these limits plainly: a bundle carries **one engine package (one card) and one model**; it installs no graphics
driver; and its manifest is a transfer check, not a signature. The signature that the app's "I already have the file"
button and `nostroma update` require is the one inside the engine package's `engine-component.json`, which Control also
checks at every start. Full flow, paths and the Docker form: [OFFLINE.md](OFFLINE.md).

## 2. Install the Terminal

The installer downloads a private Python runtime and Control, verifies the release checksums and signed feed, and
installs into the user's home folder. The engine and model are acquired during launch.

**Linux:**

```sh
curl -fsSL --connect-timeout 15 --max-time 120 https://github.com/earenbaz80/Nostroma/releases/latest/download/install.sh -o install.sh && sh install.sh
```

**Windows PowerShell:**

```powershell
irm -TimeoutSec 120 https://github.com/earenbaz80/Nostroma/releases/latest/download/install.ps1 | iex
```

Open a new terminal on Windows. On Linux, use the full executable path printed by the installer if
`~/.local/bin` is not on PATH. Confirm with `nostroma --version` and `nostroma launch --help`.
Do not search for `START-HERE.bat` in the installed app or Terminal: it is not part of them.

## 3. Select a compatible pack and inspect the plan

Keep the user's model and provider choice. Otherwise prefer **ISTA-DASLab → Unsloth → Gyro → others**, when a pack
fits the selected model and computer. This is the maintainer's recommendation policy; current executable defaults
can differ. Gyro is a memory-saving fallback, currently slower, not a general speed recommendation.

| Choice | Explicit launch selection |
| --- | --- |
| ISTA-DASLab Flash-Next | `--family qwen --model q2_0` (or a compatible IQ2_XS / IQ3_XXS / IQ3_S pack) |
| ISTA-DASLab Coder | `--family coder --model IQ1_M` |
| Unsloth Flash-Next | `--family unsloth --model UD-Q4_K_XL` (check the pack's backend limits) |
| Gyro Flash-Next | `--family gyro --model Gyro-S` |
| Unsloth Qwen3.6 | `--family qwen36 --model UD-Q4_K_XL` |
| Unsloth Qwen4 (prepared pack) | `--model-path "<models>/Qwen4-35B-A3B/UD-Q4_K_XL" --context 128k --vision off` (see [QWEN4.md](QWEN4.md)) |

These are choices, not an instruction to install every row. The full list and memory estimates are in
[MODELS.md](MODELS.md). For example, inspect the ISTA-DASLab Q2_0 plan:

```sh
nostroma launch --family qwen --model q2_0 --context 32k --plan --output json
```

Check the resolved family, model, storage folder, context, picture reader and missing downloads. If the plan names
an unavailable backend, do not continue as though compatibility were confirmed. Intel Arc has a released Linux
engine, but model preparation still has special requirements: [INTEL_ARC.md](INTEL_ARC.md).

## 4. Start it

After the plan matches the user's computer and requested setup:

```sh
nostroma launch --family qwen --model q2_0 --context 32k --yes --no-tui
```

`--no-tui` prints the address and returns after startup while the server continues in the background. Keep the
launch process alive during model acquisition; large downloads and preparation can take a long time. Poll progress
and logs rather than promising a universal startup time. Repeating an interrupted launch resumes completed work.

Useful options:

| Option | Meaning |
| --- | --- |
| `--model-path PATH` | Use existing supported model files; a matching filename alone does not prove compatibility |
| `--data-dir PATH` | Folder for new downloads; existing files stay put unless `--move-data` is also given |
| `--vision on\|off\|gpu\|cpu` | Picture reading, subject to model and packaged-reader support |
| `--gpu 0,1` | Selected GPUs; do not use source setup's `--gpus` spelling here |
| `--parallel N` | Requested concurrent slots, 1–8; check what actually fits and starts |
| `--save-preset NAME` | Keep these launch choices for later |
| `--open` | Open the server's browser page after it starts |
| `--restart` | Replace an already running launch with different settings; interrupts active answers |

`--yes` does not authorize a restart by itself. When a model is already running, inspect its state before using
`--restart` or `--stop`. Use `nostroma launch --help` for the installed release's full list.

## 5. Verify the running service

```sh
nostroma launch --status
nostroma doctor --live
```

Check the printed address and model, then query `/health` and `/v1/models` at that address. With the default port:

**Linux:**

```sh
curl -fsS http://127.0.0.1:8080/health
curl -fsS http://127.0.0.1:8080/v1/models
```

**Windows PowerShell:**

```powershell
Invoke-RestMethod http://127.0.0.1:8080/health
Invoke-RestMethod http://127.0.0.1:8080/v1/models
```

Use the configured credential for protected endpoints. Confirm the model is loaded, then send a real request or
run the relevant tool check below. **Exit code 0 alone is insufficient:** launch can finish after downloading a model
without starting it when no usable engine is available. Report that as downloaded, not installed and verified.

## 6. Connect a tool

```sh
nostroma connect
nostroma connect opencode
nostroma connect opencode --check --output json
```

The first command lists adapters; the second prints settings; the third sends a prompt and tool-call check. Use the
adapter the user actually needs. `--write` changes that tool's configuration and keeps a backup; use it within the
user's authorization. Printed configuration and a previous vendor test are not a successful current-server check.

- OpenAI-compatible clients: use the printed server address plus `/v1`.
- Anthropic-compatible clients: use the server root; the client adds `/v1/messages`.
- Use the actual API key when enabled. Tool identifiers and limits: [connection guide](TERMINAL_LAUNCH.md#connect-your-apps-nostroma-connect).
- Flash-Next's template defaults to thinking on with `xhigh` effort; `high` maps to `xhigh`. Requests, shared Chat
  settings and run-config settings can override defaults. Do not assert a sampling configuration without inspecting it.

## 7. Handoff, update or stop

Tell the user which model is running, where its files are, its address, how the tool check went, and any limitations.

```sh
nostroma launch --preset NAME
nostroma launch --status
nostroma launch --stop
nostroma update --check
```

Stop active models before `nostroma update`. Very old Terminals require rerunning the installer; see
[updating](INSTALL.md#updating). Show credentials only to the intended user; redact them from shared logs and reports.

## 8. Source-only and unsupported setups

A source build is a separate workflow: [SOURCE_INSTALL.md](SOURCE_INSTALL.md). `START-HERE.bat`, `SETUP.bat`,
`UPDATE.bat`, `setup.sh` and generated `run-<model>` scripts belong to that workflow. Do not pass their flags to
`nostroma launch`, promise a source build will support an unknown model, or describe a source-only command as an
installed-app command. If a required backend or artifact is missing, say exactly what is missing.
