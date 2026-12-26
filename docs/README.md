# Nostroma guides

**New here? Start with [Install Nostroma](INSTALL.md).** Download the installer for Windows or Linux (macOS builds from source), or install the Terminal with one line. Both use released engine packages. This documentation is for version 0.2.17.

## Use Nostroma

| I want to… | Guide |
| --- | --- |
| Install or update | [Desktop app and Terminal](INSTALL.md) |
| Use the desktop app | [Desktop app guide](APP.md) |
| Use the Android app | [Android app guide](ANDROID.md) |
| Meet Nono, the assistant beside the chat | [Nono](NONO.md) |
| Choose a model and check memory | [Models and quantizations](MODELS.md) |
| Run Qwen4-35B-A3B on its own engine | [Qwen4](QWEN4.md) |
| See which model runs on which hardware | [Model and hardware table](CAPABILITIES.md) |
| Start from the command line | [Terminal launch](TERMINAL_LAUNCH.md) |
| Connect a coding tool | [Tool connections](TERMINAL_LAUNCH.md#connect-your-apps-nostroma-connect) |
| Share one computer with other people | [Profiles](PROFILES.md) |
| Choose an API provider | [Providers](PROVIDERS.md) |
| Add your own tools and MCP servers | [Tools](TOOLS.md) |
| Fix an install or startup problem | [Troubleshooting](TROUBLESHOOTING.md) |
| Check privacy, downloads and network access | [Safety and privacy](SAFETY.md) |

## Hardware

Use the guide for your GPU and operating system. Model and feature support can differ between backends.

| Hardware | Guide |
| --- | --- |
| NVIDIA RTX 20 / 30 / 40 / 50 | [Install](INSTALL.md#what-you-need) |
| AMD Radeon (RX and AI PRO R9700) | [AMD / HIP](AMD_HIP.md) |
| AMD Ryzen AI Max / Strix Halo | [Strix Halo](STRIX_HALO.md), [on Windows](STRIX_HALO_WINDOWS.md) |
| Intel Arc on Linux | [Intel Arc](INTEL_ARC.md) |
| Apple Silicon | [Mac / Metal](MAC.md) |
| More than one GPU | [Multiple GPUs](MULTI_GPU.md) |
| Two cards: one reads the prompt, one makes the answer (opt-in) | [Split serving](SPLIT_SERVE.md) |
| Older GPUs | [Experimental hardware](OLDER_GPUS.md) |

## Developers and contributors

- [Build or run from a source checkout](SOURCE_INSTALL.md)
- [Docker](DOCKER.md)
- [Contribution rules](../CONTRIBUTING.md)
- [Community benchmarks](COMMUNITY_BENCHMARKS.md) and the [standard benchmark protocol](BENCHMARK_PROTOCOL.md)
- [How the engine works](HOW_IT_WORKS.md), [technical reference](DETAILS.md) and [Terminal reference](TERMINAL.md)
- [KVA: approximate prompt processing for the late layers (experimental, opt-in)](KVA.md)
- [App development](../apps/host/README.md) and [packaging](../packaging/README.md)
- [Audit roadmap](AUDIT_ROADMAP.md): what the security scan and the UI backlog still have open, and the command that
  proves each item
- [Roadmap after 0.2.16](ROADMAP.md): the 18 ideas that follow this release, 16 of them done, in the order they were
  proposed, with what is true today and what done looks like
- [Own coding agent roadmap](AGENT_ROADMAP.md): the living plan to replace the Harness with Nostroma's own loop, with
  status, parity matrix, gates and the next step
- [Own language model plan](OWN_MODEL.md): the living plan for a Nostroma model of its own, with the open decisions,
  phases, gates and limits (nothing trained yet)
- [Releasing a version](RELEASE_CHECKLIST.md): the assets, the script that builds each one and the order

## AI tools and media

- [Install for a user](AI_SETUP.md)
- [Verified facts, model availability and API reference](AI_REFERENCE.md)
- [Articles and videos](MEDIA_KIT.md)
- [Repository instructions for agents](../AGENTS.md)

## Which instructions apply?

`nostroma launch` belongs to the installed Terminal. `START-HERE.bat`, `SETUP.bat`, `UPDATE.bat` and `setup.sh`
belong to a **source checkout**. Raw engine commands are a third interface. Their flags are not interchangeable:
Terminal launch uses `--gpu` and `--vision on|off`; source setup uses `--gpus` and `--vision yes|no`.

Release notes, design proposals and benchmark reports describe their named versions and machines. They remain
available as historical evidence; use the guides above for a new installation. A published result on one GPU
does not establish support or speed on every GPU.

## Writing a guide page

- Installation steps live in [INSTALL.md](INSTALL.md), source steps in [SOURCE_INSTALL.md](SOURCE_INSTALL.md). The public READMEs stay short.
- Check command examples against the parser and filenames against the release assets.
- A guide describes the current release. Version history, fixed bugs and superseded settings go in a closing
  **History / older measurements** section, in `bench/results`, or in the release notes. Do not mix them into instructions.

Every guide page has this shape:

| Part | Content |
| --- | --- |
| Title | `# Name of the task or topic` |
| Purpose | One to three lines: what the page is for and who it is for |
| Quick start or Steps | The shortest working path, commands in code blocks |
| Details | `##` sections; option and flag lists as tables; short paragraphs |
| History / older measurements | Optional, last. Dated numbers only |

Label every measurement the same way, directly above the number or table:

> **Measured on:** hardware (GPU, CPU, RAM), model or set, Nostroma version, workload.
