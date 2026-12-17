# Nostroma for Android

Native Android companion for a Nostroma desktop on the same local network. Pair once by scanning the desktop's QR code, or by entering its address and the 6-digit code. The phone can then use the desktop's loaded model and read and write its chats.

## Build

You need the Android SDK (platform 36, build-tools 36), JDK 17–21, and network access for the first Gradle dependency download. If Gradle cannot find the SDK, set `ANDROID_HOME` or create an untracked `local.properties` with `sdk.dir=C:/Users/You/AppData/Local/Android/Sdk` (use forward slashes).

```sh
cd apps/android
./gradlew assembleDebug
```

On Windows:

```bat
cd apps\android
gradlew.bat assembleDebug
```

The debug APK is written to:

```
apps/android/app/build/outputs/apk/debug/app-debug.apk
```

Gradle 8.13 needs JDK 17–21. If the build fails with `Unsupported class file major version 69` (JDK 25 or newer), set `JAVA_HOME` to JDK 21 or add `org.gradle.java.home` to `gradle.properties`.

## Install

With a phone connected over USB or wireless debugging:

```sh
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

## Pair and use

1. On the computer, open Nostroma → Settings → Phone and press **Start pairing**.
2. Keep the phone and the computer on the same local network.
3. Open Nostroma on the phone, press **Scan QR**, and scan the code on the desktop. If the camera cannot scan, type the desktop address and the 6-digit code shown under the QR code.
4. The chat list shows the conversations saved on the desktop. Open one to continue it, or start a new chat. Replies come from the model loaded on the desktop and are saved back to the desktop chat.

The session uses HTTP on the local network and a random pairing token. The token is stored only in the phone's private app storage. **Unpair** removes it from the phone; the desktop can also revoke a paired device from the same panel.
