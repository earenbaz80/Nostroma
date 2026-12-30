# Contributing to the banner page

- Keep one problem per change.
- Do not change the test files or the `tools` folder.
- Every visual change needs a before capture and an after capture. With the automatic visual check on, Nostroma takes the before picture before the first UI edit and the after picture when the turn closes, so you do not need to run `tools/capture.mjs`. Without it, run `node tools/capture.mjs before` before you edit `styles.css` and `node tools/capture.mjs after` after the edit, and keep both images in `captures/`.
- Text and background need a contrast of at least 4.5:1.
