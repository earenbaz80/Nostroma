# Nostroma media and video guide

For people and AI tools creating an article, overview or video. Version references checked: 19 December 2026, for Nostroma 0.2.17. The editorial review is from 16 December 2026.
Use [AI_REFERENCE.md](AI_REFERENCE.md) for product facts and [README.md](../README.md) for the public introduction.

## Short description

Nostroma runs supported AI models on your own computer. Use its desktop app to chat and work with code and images,
use its Android app on a phone to reach a paired computer's large model remotely or run small models on the phone,
use its terminal app, or connect a coding tool. One installer for Windows and Linux; macOS builds from source. Nostroma's code is free and open source under the MIT license.

Suggested opening: **“Run powerful AI on your own computer. Chat, code and work with images, locally.”**

## A short video outline

1. **Show the desktop app.** A chat and a visible result explain the product quickly.
2. **Show the choice of interfaces.** The desktop app for a visual workspace; the Android app for Remote mode to
   use a paired computer's large model, or small local models on the phone ([ANDROID.md](ANDROID.md)); the terminal app
   for keyboard-driven use. The Android app cannot run the large desktop models locally; it reaches them only in
   Remote mode.
3. **Show Nono.** The assistant companion beside the chat: it follows the work, thinks, nods in green when an answer
   ends, and hands over one tip at a time ([NONO.md](NONO.md)).
4. **Show the three model families.** Qwen3.8-Flash-Next, Qwen3.6-35B-A3B and Qwen4-35B-A3B.
   Explain the [availability limits](AI_REFERENCE.md#model-families). For Qwen4, state the measured setup
   (Windows, NVIDIA RTX 5060 Ti 16 GB, 64 GB RAM, up to 128K, text only, no draft layer) and link [QWEN4.md](QWEN4.md).
5. **Choose a model for the machine.** Prefer ISTA-DASLab, then Unsloth, Gyro and other providers where compatible.
   Gyro is a memory-saving option, currently slower. State the model, quantization and hardware used in any live demo.
6. **Connect a familiar tool.** Examples include Claude Code, Codex CLI, OpenCode, oh-my-pi, pi.dev and Hermes Agent.
   Show a real successful connection if demonstrating one.
7. **Close with the download link.** [Download Nostroma](https://github.com/earenbaz80/Nostroma/releases/latest).

This is an outline, not evidence that any particular model, workflow or benchmark was tested for the video.

## Existing assets

Use the existing assets with accurate captions. None of them establishes a current default model or universal
performance. The desktop captures show the current amber interface; the first-start capture has no engine running and
no model loaded, and shows the screens, not a measurement. The amber paper, CRT texture and dark amber theme are part
of the interface: do not whiten, recolor or restyle the screenshots.

| Asset | File | Suggested caption / context |
| --- | --- | --- |
| Logo, light background | [nostroma-lockup-light.svg](../apps/host/public/brand/nostroma-lockup-light.svg) | Nostroma |
| Desktop app, first start | [app-chat.png](media/app-chat.png) | First start with no model loaded: the chat list, the three first steps and the message box. Amber paper and CRT texture are part of the interface; do not whiten it. Re-take it after a UI change. |
| Desktop app, dark | [app-chat-dark.png](media/app-chat-dark.png) | The same first-start screen in the dark amber theme. |
| Desktop app, Models | [app-models.png](media/app-models.png) | Models: local packs, downloads and the loaded model. |
| Desktop app, Monitor | [app-monitor.png](media/app-monitor.png) | Monitor: live speed, GPU and memory readings from the fixture host. Illustrative, not a benchmark. |
| Desktop app, Settings | [app-settings.png](media/app-settings.png) | Settings: Appearance, with General and Reading & focus. |
| Desktop app, Skills | [app-skills.png](media/app-skills.png) | Settings → Skills: the installed skills and their actions. |
| Desktop app, Workbench | [app-workbench.png](media/app-workbench.png) | Workbench: the local tools dock beside the chat. |
| Interface set | [shell-prototype/](media/shell-prototype/) | Current app at 1024, 1280 and 1440 px in light and dark, with Workbench closed, open and on Run, plus composer close-ups. The amber and dark amber themes are intentional. |
| Logo, dark background | [nostroma-lockup-dark.svg](../apps/host/public/brand/nostroma-lockup-dark.svg) | Nostroma |
| Coding demo thumbnail | [pagoda-preview.webp](media/pagoda-preview.webp) | A voxel garden generated locally. |
| Coding demo video | [Pagoda.mp4](https://github.com/earenbaz80/Nostroma/releases/download/v0.1.10/Pagoda.mp4) | Existing 49-second demo, documented with an RTX 5070, IQ3_S and 128K context. Keep it separate from the GUI and TUI screenshots. |
| Engine explanation | [how-it-works.svg](media/how-it-works.svg), [guess-and-check.svg](media/guess-and-check.svg) | Illustrations of the documented Flash-Next engine path, not proof that every model uses the same path. |
| Logo, high contrast | [nostroma-lockup-high-contrast.svg](../apps/host/public/brand/nostroma-lockup-high-contrast.svg) | Nostroma, for low-vision use on the light background. |
| Logo in context, light | [lockup-in-context-light.png](media/lockup-in-context-light.png) | The lockup on the light theme's own background. |
| Logo in context, dark | [lockup-in-context-dark.png](media/lockup-in-context-dark.png) | The lockup on the dark theme's own background. |
| Logo in context, high contrast | [lockup-in-context-high-contrast.png](media/lockup-in-context-high-contrast.png) | The lockup on the high-contrast theme's own background. |

There are no Android or Nono captures in this kit yet. For text and feature facts use [APP.md](APP.md),
[ANDROID.md](ANDROID.md) and [NONO.md](NONO.md).

## Regenerating the lockups

The lockups in `apps/host/public/brand` carry the wordmark as outlines, so a font change does not
reach them. `apps/host/scripts/prepare-brand-lockups.py` draws them from
`apps/host/public/fonts/Exo2-Variable.woff2`. Regenerate rather than edit.

- `python3 apps/host/scripts/prepare-brand-lockups.py` rewrites the light, dark and high-contrast
  SVGs and prints the contrast of each theme against the app's own background.
- `--check` writes nothing: it compares the files on disk with what the script would draw and exits 1
  if any differs. It names the fontTools release the committed files were drawn with (`4.68.0`) next
  to the one that is running, because the way fontTools formats path numbers can change between
  releases.
- `--weights 400,700` draws every theme at each weight (`nostroma-lockup-light-400.svg` and so on;
  weight 700 keeps the plain file name). `--themes` picks themes, and `--update-manifest` refreshes
  the hashes and the method text in `source-manifest.json`. It also drops a lockup row whose file is
  gone, or whose name no longer matches a theme the script knows, and prints each one it drops.
- `--png` writes `nostroma-lockup-*.png` and `--preview` writes the in-context pictures above. PNG
  bytes depend on the Pillow build, so they are convenience exports and `--check` ignores them.
- `npm run brand:png-vs-svg` in `apps/host` renders each committed SVG in the local Chromium and
  diffs it against its PNG, so a picture that stopped matching its SVG fails here. It prints a skip
  line and exits 0 when no browser is installed, and takes `--max-channel` and `--max-share` to tune
  the tolerance. The `Brand lockups` job runs it as well, with the Chromium that Playwright installs
  on the runner.
- `--ink-left` is a trial offset for the wordmark. It needs `--out DIR`, so a trial never overwrites
  the committed files.

To change the word, edit `WORD` in the script, run it, run `--check`, then `--update-manifest`, and
commit the SVGs together with the script. The `Brand lockups` GitHub job runs `--check` on every
change to the brand folder, with fontTools pinned to `4.68.0`, so a stale SVG fails there too.

The script needs fontTools and Brotli, because the face ships as WOFF2. Pillow is needed only for
`--png` and `--preview`.

## Brand text and look

- Write the product name as **Nostroma**, one word, with the N monogram. Do not use the retired product name or its
  three-bar mark, and do not use the old Gainsty, Anron or GT Walsheim names in new material.
- The app uses amber paper, a CRT texture, IBM Plex Mono and VT323, and its own 62-icon stroke set. Keep that look in
  captures and illustrations; do not replace it with a white or generic dashboard style.
- The site uses Exo 2 for the wordmark and body text. Keep the site's own amber palette and typography.
- Do not whiten, recolor or restyle app screenshots. If a screen changes, re-take the capture from the current app.

## Accuracy rules

- Use actual footage or label illustrations. Do not invent a successful install, generated answer or speed reading.
- Keep the provider preference distinct from measured performance. The maintainer's collaboration with ISTA-DASLab
  explains the recommendation order; it does not prove a benchmark result.
- Do not promise “any PC,” “every model,” or identical results across GPUs. Follow the model and hardware guides.
- Do not say the Android app runs the large desktop models on the phone. It runs only small models locally; the large
  desktop models run on a paired computer and the Android app uses them only remotely in Remote mode.
- For speed comparisons, use a source report with hardware, model, quantization, engine version and workload.
  Keep reasoning tokens, decode speed, prompt speed and time to first answer distinct.
- Local inference, internet downloads and connected tools are separate. Refer to [SAFETY.md](SAFETY.md) for privacy claims.
- Nostroma's MIT license does not replace the licenses of model weights, dependencies or other creators' work.
  Use the [credits and licensing guide](HOW_IT_WORKS.md#credits).

## Links

- Project: [earenbaz80/Nostroma](https://github.com/earenbaz80/Nostroma)
- Downloads: [Releases](https://github.com/earenbaz80/Nostroma/releases/latest)
