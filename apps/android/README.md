# Nostroma for Android

Native Android app in Kotlin and Jetpack Compose. It works in two modes:

- **Remote:** pair with a Nostroma desktop on the same local network (QR code, or address and 6-digit code). The phone uses the desktop model and reads and writes the desktop chats through `/mirror/chats` and `/v1/chat/completions`.
- **This phone:** download a small GGUF model (Qwen2.5 0.5B, 1.5B or 3B, Q4_K_M) and chat locally. The model runs on the phone CPU through the vendored llama.cpp engine (`third_party/nostroma-llama`) built with the Android NDK and a JNI bridge.

The interface adapts to the screen width: on a folded phone it shows one pane with bottom navigation; on an unfolded phone (for example a Samsung Galaxy Z Fold) it shows a side rail and a two-pane chat layout with the chat list beside the conversation. The UI follows the Nostroma palette and includes the Nono face (twist dots while thinking, green nod when an answer ends).

In Remote mode the app also shows desktop screens for the engine state, models, skills, tasks, workspaces and live monitor. On a narrow screen they sit under **Remote** in the bottom bar. The phone can unload the desktop model, switch a skill on or off, run or stop a task and pause a task schedule; it cannot load models, create tasks or edit workspaces from these screens.

## Build

You need the Android SDK (platform 36, build-tools 36), the NDK (27.0.12077973), CMake 3.31.6, JDK 17–21, and network access for the first Gradle dependency download. Only `arm64-v8a` is built.

Set `ANDROID_HOME` if Gradle cannot find the SDK, and point `JAVA_HOME` to JDK 21 when the default JDK is 25 or newer. On Windows with little free space on `C:`, set `GRADLE_USER_HOME` and `TMP`/`TEMP` to a folder on another drive.

```sh
cd apps/android
./gradlew assembleDebug
```

On Windows (Git Bash):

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

Open **Models**, download one of the Qwen2.5 GGUF models from Hugging Face, select **Use**, then switch to **This phone**. Local chats are saved on the phone in the app's private storage. Model files are stored in the app's external files folder (`Android/data/ai.nostroma.android/files/models`).

Downloads are resumable through HTTP Range requests on a `.part` file. A download runs while the app is open; if it is cancelled or the app closes, press Download again to continue. Inference runs on CPU only in this version (no GPU offload), with a 4096-token context; temperature, top-p and the output token limit can be changed under **Response settings** in the chat. Qwen4-35B-A3B does not fit on a phone; use the desktop for large models.

## Not yet covered

- The local engine has no GPU backend in this build.
- Replies render Markdown and code, but there are no message attachments, photos, voice input or LaTeX rendering yet.
- A download does not keep running in the background after the app is closed.
- Remote screens are read-mostly: loading models, creating or editing tasks and changing workspaces stay on the desktop.
