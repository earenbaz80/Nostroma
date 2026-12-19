# Use the Nostroma desktop app

The desktop app is the window for people who do not want a terminal: chat, files, a live preview and the machine
readings in one place. This page is a short tour. The app has its own manual inside it: open **Settings → App guide**
for one row per button and option, in nine languages.

## Install and first start

Download the installer for your system from [INSTALL.md](INSTALL.md). The installer carries no engine: on first start
the app downloads the engine for your graphics card, or installs an engine file you already have. Then open
**Models**, pick a model family and a version, and press **Load**.

## Chat

- Type in the message box; Enter sends and Shift+Enter starts a new line. **+** attaches files or photos, adds a
  folder as the project, opens a preview or lists slash commands. The microphone dictates into the box.
- **Mode** chooses how much the assistant may do: **Build** runs the tools it needs, **Plan** writes a plan first and
  waits for approval, **Mission** sets a goal and keeps working until it is done, and **Bypass permissions** runs
  connected tools without asking at each step. In Manual mode, every changing call waits for **Approve** or **Deny**.
- **Skills** shows which skills are on for automatic use. A skill is an instruction the assistant applies by itself
  when your message matches; you manage them in Settings → Skills.
- Each reply names the model that wrote it. The model picker names and changes the active model, and **Unload model**
  frees its memory without deleting the file.
- Message actions: copy, ask again, continue, quote, branch from here, and edit and ask again. Tool cards and plan
  cards show what ran, what came back and the steps to start.
- The readings under the box show how full the context is and where the time went. When the window is mostly full, the
  app offers **Compact conversation**.
- **Nono**, the small companion beside the message box, follows the chat and hands over one tip at a time. It has its
  own settings; see [NONO.md](NONO.md).
- **Ctrl+K** (Cmd+K on a Mac) opens the command palette; **Ctrl+Shift+F** is focus mode; **Ctrl+/** lists the
  keyboard shortcuts.

## Workbench

The dock on the right holds the local tools: **Live** (the page or site the conversation is building), **Run** (the
sampling settings), a **Terminal** that starts in the project folder, a **Browser** inside the window, and **Files**
(the workspace tree, with changed files marked). The project bar reloads the preview, shows or hides its code, exports
the project as a ZIP and publishes it to GitHub. The preview can lay out as Desktop, Tablet or Phone.

## Models

The **Model family** menu at the top of Models lists the families: Qwen3.8-Flash-Next, Qwen3.6-35B-A3B and
Qwen4-35B-A3B. Qwen4-35B-A3B comes from the update feed with its own `q4_lite` engine, which the app downloads when you
choose it; see [QWEN4.md](QWEN4.md).

The version table shows the size, memory and fit of each version. Downloads can be paused and resumed and are checked
when they finish. **Load** reads a model into the graphics card; **Unload** frees it. A model that is too large is
shown with its warning instead of hidden. API models you add under **Settings → Models provider** appear in the same
picker. The model folder can move to another drive in **Settings → Storage**.

## Tasks, Skills and Monitor

- **Tasks** run on a schedule: once, hourly, daily or on chosen days. Write the prompt, pick the folder and the
  schedule, and use **Run now** to test it. Each run keeps its own result.
- **Skills** live in Settings → Skills. You can write a skill, add one from a file or folder, install a community
  skill, and limit it to one workspace.
- **Monitor** shows what the machine is doing: generation and input speed, graphics card load, memory, temperature,
  power, context and cache, expert routing, recent requests and this computer's own readings. Set an electricity price
  in Settings to see what the card has cost since the app started.

## Settings

Settings opens as a full page with an index on the left:

| Panel | What it decides |
| --- | --- |
| Appearance | Language, theme, reading and interface sizes, background, motion, transparency, CRT effect, focus reading, Nono settings, keyboard shortcuts and the sounds. |
| Models provider | API connections and their keys. |
| Tools | Local programs and HTTP tool servers the assistant may call. |
| GitHub | The GitHub account for issues, pull requests and publishing; one per profile. |
| Storage | Where models, chats and downloaded files live, and how to move them. |
| Engine | Installed engines, backends, engine updates, tuning and saved engine settings. |
| Server | The OpenAI- and Anthropic-compatible local address, API key and tunnel. |
| Phone | Pairing with the Android app: QR code, 6-digit code and the list of connected phones. |
| Profiles | Separate chats, workspaces, settings and models for each person or way of working; a profile can have a password. |
| About | Version, app update check and the privacy blocks. |

**Settings → App guide** opens the manual: every screen, button and option, with search and foldable sections.
**Tour with Nono** plays the first-run tour again.

## Limits and separate parts

- The app runs on Windows x64 and Linux x86_64 in the 0.2.17 tree; macOS builds from source ([MAC.md](MAC.md)). The
  release assets for 0.2.17 are not published yet.
- The installer carries no engine and no model. The app downloads the engine for the graphics card on first start.
- Local inference does not mean every feature is offline: downloads, updates, API models, tunnels and network tools are
  separate. See [SAFETY.md](SAFETY.md).
- The Android app is separate and has its own guide: [ANDROID.md](ANDROID.md).
- The Terminal and the local API are described in [TERMINAL_LAUNCH.md](TERMINAL_LAUNCH.md) and [DETAILS.md](DETAILS.md).
