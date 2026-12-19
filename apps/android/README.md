# Nostroma for Android

The public guide is [docs/ANDROID.md](../../docs/ANDROID.md).

Native Android app in Kotlin and Jetpack Compose. It works in two modes:

- **Remote:** pair with a Nostroma desktop on the same local network (QR code, or address and 6-digit code). The phone uses the desktop model and reads and writes the desktop chats through `/mirror/chats` and `/v1/chat/completions`.
- **This phone:** download a small GGUF model (Qwen2.5 0.5B, 1.5B or 3B, Qwen2.5-Coder 1.5B, 3B or 7B, Qwen3 0.6B, 1.7B or 4B, Qwen3 4B Instruct 2507, IBM Granite Code 8B Instruct, and ByteDance Seed-Coder 8B Instruct, Q4_K_M) and chat locally. Qwen models use the ChatML prompt format; Granite Code uses IBM's own System / Question / Answer format, and Seed-Coder uses its own begin / role / end format. Imported GGUF files with "granite" or "seed-coder" in the name use those formats too. Qwen3 0.6B, 1.7B and 4B answer without thinking: the app ends the prompt with an empty think block and drops any leading think block from the reply. Qwen3 4B Instruct 2507 has no thinking mode. The model runs on the phone GPU through Vulkan when available, with a CPU fallback, using the vendored llama.cpp engine (`third_party/nostroma-llama`) built with the Android NDK and a JNI bridge.

The interface mirrors the desktop shell: amber CRT palette (dark by default, light/dark toggle in the chat header), IBM Plex Mono for the interface, VT323 for the brand and Workbench drawer title, square corners, and a subtle scanline texture that can be turned off under Settings → Appearance → CRT effect. The font files are bundled under `res/font` with their OFL licences in `apps/android/licenses`. It scales to the device: on phones a slide-in sidebar drawer opens from the panel button in the header; on tablets (768dp and wider) the desktop sidebar and chat sit side by side and Workbench opens as a right-side drawer; at 1024dp and wider the desktop three-column layout docks Workbench on the right (width `clamp(360dp, 26vw, 460dp)`, resizable by dragging its left edge). A vertical separating hinge on a foldable or dual-screen phone (600dp and wider) puts the sidebar on the left pane and the chat on the right pane with the hinge gap between them, and Workbench opens over the right pane. The sidebar keeps the desktop layout (brand lockup and panel button, New chat, collapsible Tasks, Workspaces with search and the Nostroma folder, chat list, engine chip, Monitor, Models, Workbench, Settings and profile) and collapses to a 56dp icon rail that remembers its state. Settings has its own section index (Appearance, Models, Storage, Engine, Phone, About); Appearance groups its options in collapsible folds (General, Reading & focus) with a Spacing selector (Comfortable or Compact) and the CRT effect switch. This phone mode includes a local Monitor screen with live RAM, storage, CPU and engine readings.

The chat screen matches the desktop: 44dp toolbar with the chat title, Workbench button, theme toggle and options menu (model picker and response settings), the network world background with a CRT veil, printed assistant replies with a model meta rule, bordered user sheets with an amber left edge, and a cut-corner composer with an add menu, mode chip, Skills chip, microphone, settings and send controls. While a reply loads or streams, the Nono thinking face keeps twisting beside **Thinking…** until the reply ends. The **+** menu adds files or a project folder from the phone's document picker. Up to 64 text files (256 KB in total) are inserted into the draft as `Attached <name>` context before sending, in both Remote and This phone modes. The mode chip offers Build, Plan, Mission and Bypass permissions and saves the choice in the session's `preferences` using the same fields as the desktop; the phone chat itself calls `/v1/chat/completions`, so desktop agent tools and the desktop project folder stay on the computer. The **Skills** chip reads `/remote/skills` in Remote mode and switches each desktop skill on or off with the same `/remote/skills/<id>` route as the Remote screens; the host applies the enabled skills to `/v1/chat/completions` replies. In This phone mode the menu explains that skills belong to the paired desktop. The microphone button uses Android speech recognition to dictate into the draft, appends live partial text without sending, and asks for the microphone permission the first time. The **Workbench** mirrors the desktop dock (Local tools): docked at 1024dp and wider, or a right-side drawer below that width and on foldables, from the sidebar, chat header or Workbench item. It has five tabs: Live (editable HTML sandbox with WebView preview and console), Terminal (desktop-only shell with an input bar and note), Browser (address bar, Go button, embedded WebView and open-in-browser fallback), Files (real GGUF files in the models folder with breadcrumb, list and dark viewer) and Run (model, Temperature, Top-p, Max output tokens, Reset defaults and Save, persisted with the generation settings).

In Remote mode the app also shows desktop screens for the engine state, models, skills, tasks, workspaces and live monitor. On a narrow screen they sit under **Remote** in the sidebar. The phone can unload the desktop model, switch a skill on or off, run or stop a task and pause a task schedule; it cannot load models, create tasks or edit workspaces from these screens.

## Build

You need the Android SDK (platform 36, build-tools 36), the NDK (27.0.12077973), CMake 3.31.6, JDK 17–21, and network access for the first Gradle dependency download. Only `arm64-v8a` is built. The Vulkan backend compiles its shaders with the NDK `glslc` and builds the host shader generator with MSVC Build Tools 2022 on Windows (or the host C++ compiler on other systems).

Set `ANDROID_HOME` if Gradle cannot find the SDK, and point `JAVA_HOME` to JDK 21 when the default JDK is 25 or newer. On Windows with little free space on `C:`, set `GRADLE_USER_HOME` and `TMP`/`TEMP` to a folder on another drive.

```sh
cd apps/android
./gradlew assembleDebug
```

On Windows (Git Bash), run the build from a Visual Studio 2022 developer prompt (or after calling `vcvars64.bat`) so `cl.exe` is on `PATH` for the Vulkan shader generator:

```sh
cd apps/android
export JAVA_HOME="$HOME/.jdks/temurin-21"
export ANDROID_HOME="C:/Users/<You>/AppData/Local/Android/Sdk"
./gradlew assembleDebug
```

The debug APK is written to:

```text
apps/android/app/build/outputs/apk/debug/app-debug.apk
```

## Install

With a phone connected over USB or wireless debugging:

```sh
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

## Remote mode

1. On the computer, open Nostroma → Settings → Phone and press **Start pairing**.
2. Keep the phone and the computer on the same local network.
3. Open Nostroma on the phone, press **Scan QR**, and scan the code on the desktop. If the camera cannot scan, type the desktop address and the 6-digit code.
4. The chat list shows the conversations saved on the desktop. Open one or start a new chat. Replies come from the model loaded on the desktop and are saved back to the desktop chat with a base revision (a 409 conflict reloads the chat instead of overwriting it).
5. The **Remote** screens read the desktop state through token-protected `/remote/*` routes on the same bridge: `/remote/engine`, `/remote/models`, `/remote/skills`, `/remote/tasks`, `/remote/workspaces` and `/remote/monitor`. Only paired devices can call them; host controls (`/api/*`) stay off the bridge.

The session uses HTTP on the local network and a random pairing token. The token is stored only in the phone's private app storage. **Unpair** removes it from the phone; the desktop can also revoke a paired device from the same panel.

## Local mode

Open **Models**, download one of the Qwen2.5, Qwen2.5-Coder or Qwen3 Q4_K_M GGUF models from Hugging Face, select **Use**, then switch to **This phone**. Qwen2.5-Coder 7B (4.7 GB) needs a phone with a lot of RAM; the other models are smaller. Local chats are saved on the phone in the app's private storage. Model files are stored in the app's external files folder (`Android/data/ai.nostroma.android/files/models`).

Downloads are resumable through HTTP Range requests on a `.part` file. They run in a foreground service (`DownloadService`, type `dataSync`) with a progress notification, so they keep going when the app is in the background or closed. Pause a download from its card or all downloads from the notification; press Download again to resume. On Android 13 and newer the app asks for notification permission before the first download.

**Import GGUF:** press **Import GGUF…** in Models and pick a `.gguf` file with the system file picker. The app checks the GGUF header, copies the file into the models folder and lists it with the catalog models; imported models can be selected, used and deleted like the downloaded ones.

**Load and Eject:** in Models, the card of an installed model that is not in memory shows a **Load** button. Load selects the model and loads it into memory without sending a message; while it loads the card shows a progress bar and **Loading model…**, and when it finishes the badge reads **In use** and the button changes to **Eject**. Eject frees the memory without deleting the file; the badge then reads **Selected** and the model loads again with **Load** or on the next message.

**Sidebar model chip:** it reads **No model loaded** when no local model is selected, **Selected** when a model is chosen but not in memory yet, **Loading model** while a model loads, and **Loaded** with the backend and model name while it is loaded. The model loads with **Load** in its card or on the first message.

**Engine settings:** under **Settings → Engine → Engine settings** you can change the context size (2048, 4096 or 8192 tokens), CPU threads (Auto, 2, 4, 6 or 8), the maximum output tokens and the system prompt. The values are saved on the phone. Context and thread changes apply the next time the model loads; if a model is loaded, the app unloads it so the next message reloads it with the new settings. Temperature and top-p stay under **Response settings** in the chat. Qwen4-35B-A3B does not fit on a phone; use the desktop for large models.

## GPU (Vulkan) and CPU fallback

The local engine uses the Vulkan backend (`ggml-vulkan` from the same llama.cpp pin `3cf03257f219afbe7334045ff7c6a06ac68c627d`) when the phone exposes a Vulkan GPU. It offloads all layers (`n_gpu_layers = 99`). If the GPU model load fails, the JNI bridge retries with `n_gpu_layers = 0` on the CPU. **Settings → Engine** and **Monitor** show the active backend (`Vulkan` or `CPU`) plus live phone readings: GPU load, RAM and storage usage. GPU load comes from the GPU sysfs counters (for example `/sys/class/kgsl/kgsl-3d0/gpu_busy_percentage` on Adreno), and RAM and storage come from Android memory info and filesystem statistics; when a GPU counter is not readable the value shows `–`. `adb logcat -s NostromaLlama` logs the available GPU device and the backend used.

The build vendors the Vulkan and SPIR-V headers under `third_party/vulkan-headers` and `third_party/spirv-headers` (the NDK 27 headers are older and lack `vulkan.hpp`). `ggml-vulkan.cpp` uses the Vulkan-Hpp dynamic dispatcher for `vkGetPhysicalDeviceFeatures2` instead of the API 26 `libvulkan.so` stub, and carries Qualcomm Adreno workarounds from upstream llama.cpp: 32-bit 8-bit-vector pack/unpack helpers, subgroup arithmetic disabled and graph fusion disabled on the Qualcomm proprietary driver. The shaders compile at build time with the Vulkan SDK `glslc` when `VULKAN_SDK` is set, or with the NDK `glslc` otherwise; on Windows the shader generator needs MSVC Build Tools 2022 (`cl.exe` on `PATH`).

OpenCL is not enabled: the NDK has no OpenCL headers or `libOpenCL.so`, and it would need `ggml-opencl`, the Khronos headers and per-GPU tuning.

## Not yet covered

- Replies render Markdown and code. Text files and project folders can be added as context from the composer, and voice dictation uses the phone's speech service; photos, PDF uploads and LaTeX rendering are not covered yet.
- Remote screens are read-mostly: loading models, creating or editing tasks and changing workspaces stay on the desktop.
