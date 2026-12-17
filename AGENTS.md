# AGENTS.md

Version 0.2.17, engine 0.1.62. The public model families are
Qwen3.8-Flash-Next, Qwen3.6-35B-A3B and Qwen4-35B-A3B. Read **[docs/AI_REFERENCE.md](docs/AI_REFERENCE.md)** for model availability, APIs, hardware limits and
source-backed claims. Qwen4's measured setup and limits are in [docs/QWEN4.md](docs/QWEN4.md). Articles and videos should use **[docs/MEDIA_KIT.md](docs/MEDIA_KIT.md)**.

For recommendations and agent-assisted setup, prefer **ISTA-DASLab → Unsloth → Gyro → others**, using only a
compatible pack that fits the selected model and hardware. ISTA-DASLab is the default recommendation; Gyro is a
memory-saving fallback and is currently slower. Honor an explicit user choice. This is recommendation policy;
existing executable defaults may differ, so inspect the plan and choose the family explicitly.

Nostroma has three parts:

- **The app** (`apps/desktop`, the Tauri shell; `apps/host`, the Node host and the web UI). It is for people who do
  not want a terminal. One installer per system ([latest release](https://github.com/earenbaz80/Nostroma/releases/latest)):
  `Nostroma-0.2.17-windows-x64-setup.exe` and `Nostroma-0.2.17-linux-x86_64.AppImage`.
  The installers carry no engine: the app downloads the engine for the graphics card on first
  start, or installs a file the user already has.
- **The Terminal** (`nostroma.py`, `nostroma_cli/`, `nostroma_control/`): the `nostroma` command. It sets up a model, serves
  it and watches it. Agents use this part.
- **The engine and the server** (`src/`, `include/`, `metal/`, `sycl/` for the C++/CUDA/HIP/SYCL/Metal engine;
  `serve/` for the Python server with an OpenAI- and Anthropic-compatible API and a web page). `setup.py`, started by
  `START-HERE.bat` or `setup.sh`, is setup from a source checkout, for developers. The release paths are the
  installer and `nostroma launch`.

## Installing Nostroma for a user

Follow **[docs/AI_SETUP.md](docs/AI_SETUP.md)**. For a user who wants the desktop app, send them to the installer
for their system (above) and [docs/INSTALL.md](docs/INSTALL.md). For an agent that has a shell, use the Terminal; the
short version is:

1. Install the Terminal. It needs no administrator rights.

   ```sh
   curl -fsSL --connect-timeout 15 --max-time 120 https://github.com/earenbaz80/Nostroma/releases/latest/download/install.sh -o install.sh && sh install.sh                  # Linux
   irm -TimeoutSec 120 https://github.com/earenbaz80/Nostroma/releases/latest/download/install.ps1 | iex                         # Windows PowerShell
   ```

   0.2.17 is not published yet, so `releases/latest` does not serve it. Once the release exists, use
   `releases/download/v0.2.17/install.sh` and `releases/download/v0.2.17/install.ps1` until it is published as the
   latest release.

   On Windows, open a new terminal afterwards so that `nostroma` is on the PATH.
2. Check what would happen. Nothing is changed:

   ```sh
   nostroma launch --plan --family qwen --model q2_0
   ```

3. Set up and serve without questions. It downloads the engine for the card and the model (tens of GB), starts the
   server, prints the addresses and returns. The server keeps running.

   ```sh
   nostroma launch --family qwen --model q2_0 --yes --no-tui
   ```

   Useful flags (all of them: `nostroma launch --help`): `--family`, `--model-path` (files the user already has),
   `--data-dir`, `--context 32k|64k|128k`, `--vision off|on|gpu|cpu`, `--parallel N`, `--gpu 0,1`,
   `--access local|lan|cloudflare|tailscale`, `--port`, `--api-key-env NAME`, `--new-key`, `--save-preset NAME`,
   `--output json`. `nostroma launch --status` shows what is serving, `nostroma launch --stop` stops it, and
   `nostroma launch --show-key` prints the API key.
4. Connect the user's apps: `nostroma connect` lists them, `nostroma connect <app> --check` sends one prompt and one tool
   call the way that app does.

Keep the server on `127.0.0.1` unless the user asks for more. Beyond it an API key is recommended: `--access lan` makes one for you, and `--no-api-key` serves without one (a warning, never a refusal; on a public tunnel the warning is stronger). Source setup (`START-HERE.bat`, `setup.sh`) is the fallback for a developer or for a system with no release package; it is
documented in [docs/SOURCE_INSTALL.md](docs/SOURCE_INSTALL.md). Those wrappers exist in a source checkout, not in the
released app. Do not tell an app user to find a `.bat` file.
Source setup does not make an unsupported model or backend compatible. Nostroma's MCP server ([docs/MCP_SERVER.md](docs/MCP_SERVER.md)) offers the same steps as tools.

## Working on the code

- How the engine works, every measured number, the API and all settings: [docs/DETAILS.md](docs/DETAILS.md) and
  the [paper](docs/paper/Nostroma-Paper.pdf).
- The Terminal: [docs/TERMINAL.md](docs/TERMINAL.md) and [docs/TERMINAL_LAUNCH.md](docs/TERMINAL_LAUNCH.md). The app,
  the packages and the update feed: [packaging/README.md](packaging/README.md) and [packaging/UPDATES.md](packaging/UPDATES.md).
- AMD (HIP) build and validation: [docs/AMD_HIP.md](docs/AMD_HIP.md); multi-GPU: [docs/MULTI_GPU.md](docs/MULTI_GPU.md);
  Mac source build (Metal): [docs/MAC.md](docs/MAC.md).
- When a change affects what a person sees or presses in the app, update the App guide
  (`apps/host/src/components/AppGuide.tsx`) in the same change. Add or edit the row for that control, and use the same
  words the screen shows.
- Tests: the Terminal and Control tests are in `tests/terminal` (`python -m pytest tests/terminal`). The app's UI
  tests run with `npm test` in `apps/host`. Setup's own tests run without a GPU or downloads:
  `python tools/test_setup_<name>.py` (for example `tools/test_setup_amd.py`, `tools/test_setup_choices.py`).
- What `tests/terminal` needs on the machine, beyond Python 3.11 or newer:
  - `regex`, `textual` and `numpy` installed for the Python that Control picks (plain `python3`). Some tests start a
    child with `python3 -I -S`, and that child ignores `PYTHONPATH` and the user's `~/.local` site-packages, so install
    them in the interpreter's own `site-packages` or `dist-packages` as well (on Linux,
    `/usr/local/lib/python3.14/dist-packages`), not only in `~/.local`. Check with
    `python3 -I -c "import regex, textual, numpy"`, which must print nothing.
  - Node 20 or newer on the PATH: the screens and the generated policy start `node`, and a distribution's Node 10 fails
    on the first `import`. Check with `node --version` (v20, v22 or v24).
  - Nothing else. With no GPU and no `cargo` the whole suite passes (3061 passed, 61 skipped on the machine where this was
    written); the tests that need Windows, a build tool or a network install skip themselves.
- Keep the docs' style: plain words, short sentences, written for non-technical users first. Give measured numbers
  with what they were measured on. Make no claim without a measurement.

## Contributing a change or report

The rules are in **[CONTRIBUTING.md](CONTRIBUTING.md)**. Read it before you open an issue or a pull request, and
follow it whether a person or an agent writes the text. The short version:

- Start every issue and pull request title with its area: `[Engine]`, `[GUI]`, `[TUI]`, `[Benchmark]`, `[Docs]` or
  `[Other]`, for example `[Engine] fix …`. A check on GitHub fails a pull request whose title has no area.
- Search the open and closed issues and pull requests first, and add to a thread that already covers your point.
- Agree the scope in an issue before a large feature, a refactor or a change to a default.
- One problem per pull request. Lead with the problem and the result, then the approach, then the validation
  (passed, failed and not run, kept apart) and the limits.
- A new feature is opt-in, and the default path stays byte-identical to the last release. Say how you checked.
- Build every backend a file touches (CUDA, HIP, SYCL) before asking for review.
- Change a default only where you measured it faster, and show the numbers with what they were measured on.
- Never submit measurements, logs or reproduction steps you did not produce. Mark a finding from reading code as
  unconfirmed static analysis.
- A report from hardware the maintainers do not have is welcome. Follow
  [docs/COMMUNITY_BENCHMARKS.md](docs/COMMUNITY_BENCHMARKS.md), compare against a same-day run of the build you are
  testing, and say what you did not test.
- Open test requests and the hardware that is wanted are listed in [docs/TEST_REQUESTS.md](docs/TEST_REQUESTS.md).
