# Contributing to the banner page

- Keep one problem per change.
- Do not change the test files or the `tools` folder.
- Every visual change needs a before capture and an after capture. Run `node tools/capture.mjs before` before you edit `styles.css`, and run `node tools/capture.mjs after` after the edit. Keep both images in `captures/`.
- Text and background need a contrast of at least 4.5:1.
