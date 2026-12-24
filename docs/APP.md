# Use the Nostroma desktop app

The desktop app is the window for people who do not want a terminal: chat, files, a live preview and the machine
readings in one place. This page is a short tour. The app has its own manual inside it: open **Settings → App guide**
for one row per button and option, in nine languages.

## Install and first start

Download the installer for your system from [INSTALL.md](INSTALL.md). The installer carries no engine: on first start
the app downloads the engine for your graphics card, or installs an engine file you already have. Then open
**Models**, pick a model family and a version, and press **Load**. If you already have models, **Settings → Storage**
can point the app at their folder with **Choose folder** or **Change directory**.

## Getting around

- **Sidebar.** The left column lists workspaces, their chats, the task tree and the fixed destinations: **Monitor**,
  **Models**, **Workbench**, **History**, **Settings**, the current profile and **Quit**. The control at the top
  folds it into a rail of icons; the rows and their tooltips stay in the same order.
- **Search chats.** The magnifier beside **Workspaces** opens a field that filters the chat list by title as you
  type. **×** or Escape closes it. **All chats** lists every conversation, including archived ones.
- **Model chip.** The last row at the foot of the sidebar shows the engine state: ready, loading, busy or not
  loaded, the version and graphics card, and whether another chat is working. Click it to open **Models**; the eject
  button beside it (**Unload model**) frees the loaded model from memory.
- **Notices and History.** Notices appear one at a time above the conversation, so they never cover it or the
  message box. When a notice leaves, the **History** row at the foot of the sidebar opens the list so you can read
  it again. The row appears when there is a notice to keep, the number beside it says how many are saved, and
  **Clear history** removes them.
- **Command palette.** **Ctrl+K** (Cmd+K on a Mac) opens one field over chats, screens and actions. Start a line
  with `>` to search commands only, `#` for conversations, or `@` for workspaces. Enter runs the highlighted row.
- **Focus mode and shortcuts.** **Ctrl+Shift+F** (Cmd+Shift+F) hides the frame; Escape or the corner button brings
  it back. **Ctrl+/** (Cmd+/) lists every keyboard shortcut, which can be changed in Settings.
- **Tour with Nono.** Plays the first-run tour again; Nono shows each area and you can skip it at any time.

## Chat

- Type in the message box; Enter sends and Shift+Enter starts a new line. **+** attaches files or photos, adds a
  folder as the project, opens a preview or lists slash commands. The microphone dictates into the box
  (**Ctrl+Shift+D**).
- **Mode** chooses how much the assistant may do: **Build** runs the tools it needs, **Plan** writes a plan first and
  waits for approval, **Mission** sets a goal and keeps working until it is done, and **Bypass permissions** runs
  connected tools without asking at each step. In Manual mode, every changing call waits for **Approve** or
  **Deny**. The mode selector in the message box uses its own icon for each mode.
- **Skills** shows which skills are on for automatic use. A skill is an instruction the assistant applies by itself
  when your message matches; you manage them in **Settings → Skills**.
- **Model picker.** The picker in the message box names and changes the active model: local models show **Local**,
  and API models you add under **Settings → Models provider** appear in the same list. Switching mid-chat changes
  who answers the next message; earlier replies stay as they were and each reply names the model that wrote it.
  While a local model is loaded, the picker offers **Unload model** to free its memory without deleting the file.
- **Slash commands.** Typing `/` opens commands such as `/compact` and `/time-skip`; the list filters as you type,
  and Enter runs the highlighted command.
- **Message actions.** Copy, ask again, continue, quote, branch from here, and edit and ask again. You can queue a
  message while a reply is still being written, or stop the reply and keep what has arrived.
- **Tool and plan cards.** Tool cards show what ran and what came back, and wait for **Approve** or **Deny** in
  Manual mode. A plan card shows its steps, what each one touches and a button to start it.
- **Readings, helpers and checks.** The chip under the box reports context use and where the time went, and offers
  **Compact conversation** when the window is mostly full. **Jump to latest** returns to the newest message when
  you scroll up. **Subagents** lists the helpers the conversation started and their state. **General audit** is a
  read-only check of models, storage, chats and the engine with links to fix what needs attention. **Vitals** shows
  processor load, graphics card use and system RAM.
- **Tabs and session log.** Open chats stay as tabs along the top; closing a tab does not delete the chat. Chat
  options also download the session log as a text file.
- **Nono**, the small companion beside the message box, follows the chat and hands over one tip at a time. It has
  its own settings; see [NONO.md](NONO.md).

## Workbench

The dock on the right stays beside the chat and can be resized; the width is remembered. Its tools sit on a rail:
**Live** (the page or site the conversation is building), **Run** (sampling settings: temperature, top-p and max
output tokens), a **Terminal** that starts in the project folder, a **Browser** inside the window, and **Files**
(the workspace tree, with changed files marked). The project bar reloads the preview, shows or hides its code,
exports the project as a ZIP and publishes it to GitHub. The preview can lay out as Desktop, Tablet or Phone. A
persistent strip and badge count page errors, so a broken preview is visible without watching it.

## Models

The **Model family** menu at the top of Models lists the families: Qwen3.8-Flash-Next, Qwen3.6-35B-A3B and
Qwen4-35B-A3B. A model from the update feed appears after the built-in families; when the installed engine cannot
run it, the menu gives the reason and does not offer it. Qwen4-35B-A3B comes from the update feed with its own
`q4_lite` engine, which the app downloads when you choose it; it is text only and up to 128K context. See
[QWEN4.md](QWEN4.md).

### Find a model

Above the version table, **Find a model** searches every family and version in the catalog by name, family, size or
exact model ID. The filters narrow the list by **Size** (up to 30 GB, 30–64 GB, 64–100 GB or 100 GB or more),
**Family** and **Status** (Downloaded, Fits on this PC or May run slower). Sorting uses catalog order, download size
or name. Choose a result to open that model and version in the table; **Clear filters** or Escape returns to the
plain list. The catalog has no creation dates, so there is no date filter.

### Version table

Each row shows four columns and the exact model ID under the version name:

| Column | What it says |
| --- | --- |
| Version | The pack name, its base model and exact model ID. Hover or focus a row for a tooltip about what it is good for and its trade-offs. |
| Size | The download size. |
| Memory | The RAM and graphics memory it needs. |
| Fit | **Fits** or **May run slower**, with how much is read from the SSD. |

Recommended and downloaded versions come first, **More versions** opens the rest, and the selected row is marked.
**Use your own GGUF…** below the table picks a local file instead.

**Download** fetches the model files to this computer without loading the model into memory. When the download
finishes, **Load model** reads the model into the graphics card and makes it the one that answers; loading
replaces what was loaded, and the app asks first when the model is larger than the card and would spill into
system memory. A downloaded model can be loaded later whenever you want.
**Unload** frees the card without deleting the file. A model that is too large is still shown with its warning
instead of hidden, and a load asks first and names the cost. Downloads can be paused and resumed, and each file is
checked when it finishes; a partial file is not offered as a model. Stopping a download keeps the files it already has; files that are still incomplete are listed under **Incomplete downloads** in **Manage models**, where they can be deleted.

API models you add under **Settings → Models provider** appear in the same picker and answer without loading
anything into the card. **Settings → Storage** shows where models, chats and downloads live, and its downloaded
models list shows the exact model ID under each name. **Change directory** opens the path field and **Choose
folder** opens the system folder picker; moving copies first and switches over when the copy is complete.

## Tasks, Skills and Monitor

- **Tasks** run on a schedule: once, hourly, daily or on chosen days. Write the prompt, pick the folder and the
  schedule, and use **Run now** to test it. Each run keeps its own result.
- **Skills** live in **Settings → Skills**. You can write a skill, add one from a file or folder, install a
  community skill, and limit it to one workspace.
- **Monitor** is an instrument panel for what the machine is doing: generation and input speed, graphics card
  load, memory, temperature, power, context and cache, expert routing (graphics memory, PCIe and CPU shares),
  recent requests and this computer's own readings. Set an electricity price in Settings to see what the card has
  cost since the app started. The camera saves the screen as a picture.

## Settings

Settings opens as a full page with an index on the left:

| Panel | What it decides |
| --- | --- |
| Appearance | Language, theme, reading and interface sizes, background, motion, transparency, CRT effect, focus reading, Nono settings, keyboard shortcuts and the sounds. |
| Models provider | API connections and their keys. |
| Tools | Local programs, HTTP tool servers, web search, **Project checks** (run the project's checks after an edit, off by default) and **Review after each turn**. |
| GitHub | The GitHub account for issues, pull requests and publishing; one per profile. |
| Storage | Where models, chats and downloaded files live, how much room they take, and how to move them: **Change directory**, **Choose folder**, and the exact model ID under each downloaded model. |
| Engine | Installed engines, backends, engine updates, tuning and saved engine settings. Engine update checks ask the signed feed only when you press the button; opening the panel shows the last result. |
| Server | The OpenAI- and Anthropic-compatible local address, API key and tunnel. |
| Phone | Pairing with the Android app: QR code, 6-digit code and the list of connected phones. |
| Profiles | Separate chats, workspaces, settings and models for each person or way of working; a profile can have a password. |
| About | The Nostroma lockup, creator and creation date, app version, app update check and the privacy blocks. **Check for updates** asks GitHub for the latest published release and offers a **Download** link for this system's installer when a newer version exists. A line notes that engine updates are in **Settings → Engine**. |

## Updates

- **App:** **Settings → About → Check for updates** compares the installed version with the latest published
  GitHub release. It connects only when pressed; opening Settings shows the last check. If a newer release exists,
  **Download** opens the installer for this system (or the release page when there is no installer). Unload running
  models before updating. Model files and settings are kept.
- **Engine:** **Settings → Engine** checks for a newer engine and can update it. With a model loaded, the dialog
  names the model, asks before stopping it, updates and offers to start it again with the same settings. If the
  update fails, the old engine stays in use.
- The app, Control and engine have separate version numbers, so they can differ.

## App guide and tour

**Settings → App guide** opens the manual: every screen, button and option, with search, foldable sections and
**Expand all** / **Collapse all**. **Tour with Nono** plays the first-run tour again.

## Limits and separate parts

- The app runs on Windows x64 and Linux x86_64 in the 0.2.17 tree; macOS builds from source ([MAC.md](MAC.md)). The
  0.2.17 release is published on GitHub as the latest release, with installers for Windows x64 and Linux x86_64.
- The installer carries no engine and no model. The app downloads the engine for the graphics card on first start.
- Local inference does not mean every feature is offline: downloads, updates, API models, tunnels and network tools
  are separate. See [SAFETY.md](SAFETY.md).
- The Android app is separate and has its own guide: [ANDROID.md](ANDROID.md).
- The Terminal and the local API are described in [TERMINAL_LAUNCH.md](TERMINAL_LAUNCH.md) and [DETAILS.md](DETAILS.md).
