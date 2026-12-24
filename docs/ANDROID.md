# Nostroma for Android

The Android app is in `apps/android` (Kotlin and Jetpack Compose). It uses the same amber CRT shell as the desktop app
and works in two modes: **Remote** and **This phone**. This page describes what it does and its limits.

The Android app cannot run the large desktop models locally on the phone. It can use the large desktop models
(Qwen3.8-Flash-Next, Qwen3.6-35B-A3B and Qwen4-35B-A3B) only in **Remote** mode, from a paired computer that runs
them. **This phone** mode runs only the small models listed below.

## Download

The signed release APK is published in the GitHub release assets:
[Nostroma-0.2.17-android-arm64.apk](https://github.com/earenbaz80/Nostroma/releases/download/v0.2.17/Nostroma-0.2.17-android-arm64.apk)
(44 MB, `arm64-v8a`, Android 8.0 or newer). Open the link on the phone and allow installs from the browser or file
manager, or install it with `adb install`. A debug build signed with another key cannot be installed over it;
uninstall the debug build first. To build the APK from `apps/android` with Gradle, see
[apps/android/README.md](../apps/android/README.md).

## Remote mode

Remote mode pairs the phone with a Nostroma desktop on the same local network. The desktop runs the model; the phone
uses the large model loaded on the desktop and reads and writes the desktop chats.

1. On the computer, open **Settings → Phone** and press **Start pairing**. The panel shows a QR code and a 6-digit code.
2. Keep the phone and the computer on the same local network.
3. On the phone, press **Scan QR** and scan the code. If the camera cannot scan, type the desktop address and the
   6-digit code.
4. The chat list shows the conversations saved on the desktop and refreshes while the app is visible. An open chat
   reloads when the desktop saves a newer revision; a chat deleted on the desktop closes on the phone. Open one or
   start a new chat. Replies come from the desktop assistant (`/remote/agent/turn`), so they can use the desktop model,
   the chat's project folder, skills and tools, and tool activity shows as cards in the reply. In Build mode the
   assistant asks before a change or command: the phone shows the request with **Approve** and **Deny** buttons above
   the message box. Plan mode is read-only, Mission starts a goal and Bypass skips prompts. Stop also stops the turn
   on the desktop. Replies and cards are saved back to the desktop chat; a conflict reloads the chat instead of
   overwriting it.
5. The **Remote** screens show the desktop engine, models, skills, tasks, workspaces and live monitor. Tasks and the
   monitor refresh every few seconds while visible, and running tasks also appear under **Tasks** in the sidebar.

The session uses HTTP on the local network and a random pairing token, stored only in the phone's private app storage.
**Unpair** removes it from the phone; the desktop can also revoke a paired device from the Phone panel.

The Remote screens can unload the desktop model, switch a skill on or off, run or stop a task and pause a task
schedule. From the sidebar you can also add a desktop folder as a workspace by typing its path on the computer, and
rename, archive or remove workspaces. Loading models and creating or editing tasks stay on the desktop.

## This phone mode

This phone mode runs a small model on the phone itself. Open **Models**, download a model, press **Load** (or **Use**),
then switch to **This phone**.

The catalog holds Q4_K_M GGUF models:

| Model | Notes |
| --- | --- |
| Qwen2.5 0.5B, 1.5B, 3B | Small chat models. |
| Qwen2.5-Coder 1.5B, 3B, 7B | Coding models. 7B needs a phone with a lot of RAM. |
| Qwen3 0.6B, 1.7B, 4B | Qwen3 answers without a long think block; the app ends the prompt with an empty think block and drops a leading one from the reply. |
| Qwen3 4B Instruct 2507 | No thinking mode. |
| IBM Granite Code 8B Instruct | Uses IBM's own System / Question / Answer prompt format. Needs a phone with a lot of RAM. |
| ByteDance Seed-Coder 8B Instruct | Uses the Seed-Coder begin / role / end prompt format. Needs a phone with a lot of RAM. |

Qwen models use ChatML. Imported GGUF files with `granite` or `seed-coder` in the name use those formats too.

The local chat sends the system prompt and the conversation to the model. The default system prompt says the model runs on the
phone and must say so when a task needs something it cannot do; change it under **Settings → Engine → Engine settings**.

**Local tools and projects:** when the open chat has a local project (a folder added in This phone mode), the app runs an
agent loop around the phone model with file tools inside that folder: `list_files`, `read_file`, `search_files`,
`write_file` and `edit_file`. The model replies with a JSON tool block, the app runs it and sends the result back, up to 8
rounds per message. Files stay on the phone; the folder permission is persisted for reading and writing from the Android
folder picker. The Build / Plan / Bypass chip is shown in This phone mode (Mission is not offered there): **Build** asks
**Approve** or **Deny** above the message box before `write_file` or `edit_file`, **Plan** only lists, reads and searches,
and **Bypass permissions** changes files without asking. The tools cannot run phone commands, browse the web or touch files
outside the chosen folder (paths with `..` or absolute paths are rejected, and files over 300 KB or binary files are not
edited). Without a local project the local model has no tools and says so.
The large desktop models (Qwen3.8-Flash-Next, Qwen3.6-35B-A3B and Qwen4-35B-A3B) cannot run locally on the phone.
To use them from the Android app, switch to **Remote** mode with a paired desktop that runs them; run them on the
computer with the desktop app or the Terminal.

The model runs on the phone GPU through Vulkan when the phone has a Vulkan GPU, with all layers offloaded. On an Adreno
GPU (Qualcomm) the local context runs with flash attention turned off: the Adreno Vulkan driver loses the device
while it runs the fused flash-attention shader on long prompts and repeated rounds. If the GPU
load fails, the app retries on the CPU. If Vulkan fails while it generates an answer (device lost), the app frees the
GPU model and context, destroys the Vulkan device so the graphics driver releases its memory, loads the model on the
CPU in the same chat and repeats the prompt. The context scheduler uses the CPU only, and later loads skip Vulkan for
the rest of the app process. If the CPU reload fails, the model is unloaded to free memory, the app shows an error
that asks to send the message again to load it on the CPU, and the next message reloads it on the CPU instead of
closing the app. **Settings → Engine** and **Monitor** show the active backend (**Vulkan** or
**CPU**) and live readings: GPU load, RAM and storage. OpenCL is not enabled.

### Downloads and files

- Downloads are resumable through HTTP Range requests on a `.part` file. They run in a foreground service with a
  progress notification, so they continue when the app is in the background or closed. Pause a download from its card
  or all downloads from the notification; press **Download** again to resume. On Android 13 and newer the app asks for
  notification permission before the first download.
- **Import GGUF…** in Models picks a `.gguf` file with the system file picker, checks the header, copies it into the
  models folder and lists it with the catalog models. Imported models can be selected, used and deleted like the
  downloaded ones.
- Model files are stored in the app's external files folder (`Android/data/ai.nostroma.android/files/models`). Local
  chats are saved in the app's private storage.

### Load, Eject and engine settings

- The card of an installed model that is not in memory shows **Load**. Load selects the model and loads it without
  sending a message; while it loads, the card shows a progress bar and **Loading model…**. Then the badge reads **In
  use** and the button changes to **Eject**. Eject frees memory without deleting the file; the model loads again with
  **Load** or on the next message.
- The sidebar model chip reads **No model loaded**, **Selected**, **Loading model** or **Loaded** with the backend and
  model name.
- Under **Settings → Engine → Engine settings** you can change the context size (2048, 4096 or 8192 tokens), CPU threads
  (Auto, 2, 4, 6 or 8), the maximum output tokens and the system prompt. Context and thread changes apply the next time
  the model loads. Temperature and top-p stay under **Response settings** in the chat.

## The interface

The app follows the desktop shell: amber CRT palette (dark by default, light/dark toggle in the chat header), IBM Plex
Mono for the interface, VT323 for the brand and the Workbench title, square corners, and a scanline texture that can be
turned off under **Settings → Appearance → CRT effect**. It scales to the device:

- Phones: a slide-in sidebar drawer opens from the header button.
- Tablets (768dp and wider): the sidebar and chat sit side by side, and Workbench opens as a right-side drawer.
- 1024dp and wider: the desktop three-column layout with Workbench docked on the right; drag its left edge to resize.
- Foldables and dual-screen phones: the sidebar and chat sit on separate sides of the hinge.

The sidebar keeps New chat, Tasks, Workspaces and the chat list at the top. Its bottom area stays compact: the engine
chip and a **Tools** menu hold Monitor, Models, the Remote screens in Remote mode, Workbench, Settings and the profile,
so chats and projects have room on short screens. The sidebar can collapse to a 56dp icon rail. **Settings** has its own
sections: Appearance, Guide, Models, Storage, Engine, Phone and About. **Guide** (App guide) is the Android app's own
manual: it explains each screen, button and option of the phone app, with search, a section index and collapsible sections.

Workspaces are real projects that group their chats. The folder button beside **Workspaces** adds one: in This phone
mode it opens the Android folder picker and keeps read and write access to that folder for the local tools; in Remote mode
it asks for a folder path on the paired computer. Tap a workspace to make it active and fold or unfold its chats; **New chat** then starts in
that project. The **⋯** beside a workspace starts a chat there, renames it, archives it or removes it from the sidebar
(files stay on disk). Chats without a matching workspace appear under **No project**. Every chat row has a **⋯** menu
with Rename, Pin or Unpin, Archive or Unarchive and Delete in both modes, and the archived workspaces and chats can be
shown with the toggles under the list.

### Chat

- While a reply loads or streams, the Nono thinking face twists beside **Thinking…** until the reply ends.
- The **+** menu has two different actions. **Add files** picks files and adds up to 64 text files (256 KB in total) to
  the draft as `Attached <name>` context before sending. **Add project or folder** adds a project instead of pasting
  code: in This phone mode it opens the folder picker, adds the folder to **Workspaces** and moves the open chat to
  that workspace; in Remote mode it opens the list of desktop projects so the chat can be moved to one (or to **No
  project**). A small project label above the draft shows the current project and opens the same chooser. Local
  projects keep the folder permission, and the local model uses the tools described under This phone mode to list, read,
  search, write and edit files inside that folder.
- The composer shows the current app mode in a chip: **Remote** or **Local**. Tap it to switch between the paired
  desktop and this phone without leaving the chat; the choice is saved and switching stops a reply in progress.
- The mode chip offers Build, Plan, Mission and Bypass permissions and saves the choice in the session's preferences.
  In Remote mode it has all four options and the chat calls the desktop agent (`/remote/agent/turn`), so desktop tools,
  audits and the desktop project folder run on the computer. In This phone mode it offers Build, Plan and Bypass
  permissions (Mission is hidden) and controls the local file tools: Build asks before writing or editing, Plan only
  reads and searches, and Bypass permissions changes files without asking.
- The **Skills** chip reads the desktop skills in Remote mode and switches each one on or off. In This phone mode it
  explains that skills belong to the paired desktop.
- The microphone button uses Android speech recognition to dictate into the draft and asks for the microphone
  permission the first time.
- Replies render Markdown and code. **Monitor** in This phone mode shows live RAM, storage, CPU and engine readings.

### Workbench

Workbench mirrors the desktop dock. It opens docked at 1024dp and wider or as a right-side drawer below that width and
on foldables, from the sidebar, the chat header or the Workbench item. It has five tabs:

- **Live**: editable HTML sandbox with WebView preview and console.
- **Terminal**: a desktop-only shell with an input bar and a note.
- **Browser**: address bar, Go button, embedded WebView and an open-in-browser fallback.
- **Files**: the GGUF files in the models folder, with a breadcrumb, a list and a viewer.
- **Run**: model, Temperature, Top-p, Max output tokens, Reset defaults and Save, saved with the generation settings.

## Limits

- Only `arm64-v8a` is built; the signed APK is published in the GitHub release assets.
- The large desktop models (Qwen3.8-Flash-Next, Qwen3.6-35B-A3B and Qwen4-35B-A3B) do not run locally on the
  phone. The Android app can use them only remotely in Remote mode from a paired desktop.
- Photos, PDF uploads and LaTeX rendering are not covered yet.
- Remote screens are read-mostly: loading models and creating or editing tasks stay on the desktop. Workspaces can be
  added, renamed, archived and removed from the phone sidebar.
- Skills stay on the paired computer; in This phone mode the Skills chip explains that skills belong to the desktop. In
  This phone mode, with a local project folder, the phone's local model can list, read, search, write and edit files
  inside that folder according to the chosen permission mode (Build asks before writing or editing, Plan only reads and
  searches, Bypass permissions changes files without asking); it does not run shell commands or desktop audits. In
  Remote mode the chat runs through the paired desktop assistant, so desktop project tools, skills and audits run on
  the computer.

The developer notes, build steps and backend details are in [apps/android/README.md](../apps/android/README.md).
