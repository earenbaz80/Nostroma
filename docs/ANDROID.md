# Nostroma for Android

The Android app is in `apps/android` (Kotlin and Jetpack Compose). It uses the same amber CRT shell as the desktop app
and works in two modes: **Remote** and **This phone**. This page describes what it does and its limits.

## Download

The signed release APK is published in the GitHub release assets:
[Nostroma-0.2.17-android-arm64.apk](https://github.com/earenbaz80/Nostroma/releases/download/v0.2.17/Nostroma-0.2.17-android-arm64.apk)
(44 MB, `arm64-v8a`, Android 8.0 or newer). Open the link on the phone and allow installs from the browser or file
manager, or install it with `adb install`. A debug build signed with another key cannot be installed over it;
uninstall the debug build first. To build the APK from `apps/android` with Gradle, see
[apps/android/README.md](../apps/android/README.md).

## Remote mode

Remote mode pairs the phone with a Nostroma desktop on the same local network. The phone uses the model loaded on the
desktop and reads and writes the desktop chats.

1. On the computer, open **Settings → Phone** and press **Start pairing**. The panel shows a QR code and a 6-digit code.
2. Keep the phone and the computer on the same local network.
3. On the phone, press **Scan QR** and scan the code. If the camera cannot scan, type the desktop address and the
   6-digit code.
4. The chat list shows the conversations saved on the desktop and refreshes while the app is visible. An open chat
   reloads when the desktop saves a newer revision; a chat deleted on the desktop closes on the phone. Open one or
   start a new chat. Replies come from the desktop model and are saved back to the desktop chat; a conflict reloads
   the chat instead of overwriting it.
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
Qwen4-35B-A3B does not fit on a phone; use the desktop or the Terminal for large models.

The model runs on the phone GPU through Vulkan when the phone has a Vulkan GPU, with all layers offloaded. If the GPU
load fails, the app retries on the CPU. **Settings → Engine** and **Monitor** show the active backend (**Vulkan** or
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
mode it opens the Android folder picker and keeps read access to that folder; in Remote mode it asks for a folder path
on the paired computer. Tap a workspace to make it active and fold or unfold its chats; **New chat** then starts in
that project. The **⋯** beside a workspace starts a chat there, renames it, archives it or removes it from the sidebar
(files stay on disk). Chats without a matching workspace appear under **No project**. Every chat row has a **⋯** menu
with Rename, Pin or Unpin, Archive or Unarchive and Delete in both modes, and the archived workspaces and chats can be
shown with the toggles under the list.

### Chat

- While a reply loads or streams, the Nono thinking face twists beside **Thinking…** until the reply ends. When the reply ends, the face shows its green check eyes beside **Done** for a moment; when a reply fails, the face with two red crosses sits on the error line.
- With Android's **Remove animations** accessibility setting on, the Nono face keeps its current pose and stops moving: no twist and no nod. It still shows the state it was drawing.
- For screen readers, **Thinking…**, **Done** and the error line are live regions: they are announced when they appear. The Nono face has its own spoken name (`Nono, thinking`, `Nono, done`, `Nono, something failed`, `Nono, idle`) wherever no visible text already says the state. The phone has no waiting face, because the phone chat has no approvals or helper questions.
- **Voice notices** in Settings → Appearance are off by default, with a **Play voice sample** button. They use only a local Android text-to-speech voice, never a network voice or the microphone, and say the phone's notices (**All done** and **That did not work**). They stay quiet in silent or vibrate mode and while TalkBack is on.
- The **+** menu has two different actions. **Add files** picks files and adds up to 64 text files (256 KB in total) to
  the draft as `Attached <name>` context before sending. **Add project or folder** adds a project instead of pasting
  code: in This phone mode it opens the folder picker, adds the folder to **Workspaces** and moves the open chat to
  that workspace; in Remote mode it opens the list of desktop projects so the chat can be moved to one (or to **No
  project**). A small project label above the draft shows the current project and opens the same chooser. Local
  projects group chats and keep the folder permission; the local model does not run tools or read the folder on its
  own.
- The composer shows the current app mode in a chip: **Remote** or **Local**. Tap it to switch between the paired
  desktop and this phone without leaving the chat; the choice is saved and switching stops a reply in progress.
- The mode chip offers Build, Plan, Mission and Bypass permissions and saves the choice in the session's preferences.
  The phone chat calls the desktop `/v1/chat/completions` endpoint in Remote mode, so desktop agent tools and the
  desktop project folder stay on the computer.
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
- Qwen4-35B-A3B and the large desktop families do not run on the phone.
- Photos, PDF uploads and LaTeX rendering are not covered yet.
- Remote screens are read-mostly: loading models and creating or editing tasks stay on the desktop. Workspaces can be
  added, renamed, archived and removed from the phone sidebar.
- Skills and the desktop project folder stay on the paired computer. In This phone mode a project folder is stored as
  a workspace for organization; the local model does not read its files.
- Nono on Android shows no tips, sounds, snooze or settings, and no waiting face: the phone chat has no approvals or
  helper questions. Those stay on the desktop.

The developer notes, build steps and backend details are in [apps/android/README.md](../apps/android/README.md).
