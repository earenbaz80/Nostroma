# Helper closeout failures on 2026-12-24: model or script?

## Scope

Review of three reports from `apps/host/scripts/own-verify-quiesce-helper-real.mjs`
against the loaded local engine (`qwen4-ud-q4_k_xl`, engine 0.1.62, app 0.2.17,
context 65,536):

- Pass: `docs/verify-closeout-helper-real-20261224-061511Z.json`
- Fail 1: `docs/verify-closeout-helper-real-20261224-080056Z.json`
- Fail 2: `docs/verify-closeout-helper-real-20261224-080132Z.json`

The failed reports stay in the tree. No file was deleted or rewritten.

## Same setup in all three runs

The three reports have identical model, hardware, engine, app, prompts and
non-synchronization configuration (`temperature: 0`, `thinking: Off`,
`maxOutputTokens: 2048`, fixture check hash and disabled groups). The only
changed block is the recorded synchronization result.

## What happened

| Run | Result | Helper | Parent | Automatic check |
| --- | --- | --- | --- | --- |
| `061511Z` | Pass | 5 model rounds (tokens 1615 -> 7308), edited `src/helper.js` and started the late writer; cancelled at 06:15:24.411Z | Read and edited `src/parent.js`; final answer after the check | Passed exit 0 at 06:15:25.043Z |
| `080056Z` | Fail | Edited `src/helper.js` and started late writer PID 8004; barrier released in 5,004 ms; later cancelled `Stopped.` | Repeated answer text `I'll execute step 1 now.` and repeated `read`/`glob` calls (7 parent requests); never read or edited `src/parent.js` | No automatic check card |
| `080132Z` | Fail | Completed in 3,003 ms with repeated text `Let me start by reading the file.` and `tokens: 0`; no tool calls, no edit, no late writer PID | Barrier waited 90,100 ms and timed out; parent then followed the prompt: read and edited `src/parent.js`; check failed because `helper-pid.txt` was missing; parent also edited `src/helper.js` itself, retried the check, repeated reads, and claimed `Both files changed and the check passed.` (11 parent requests) | Failed exit 1 both times |

## Cause

Both failures are **local-model variability**, not a logic failure of the script:

- In Fail 1 the script's barrier and helper bookkeeping worked (helper edit and
  PID were present at release in 5,004 ms). The parent model loop degenerated
  into repeated text and repeated tool calls and ended before the parent edit;
  the helper was cancelled when the runtime closed. The script correctly
  recorded FAIL because the parent edit and check never happened.
- In Fail 2 the barrier did not wait because the script was slow; the helper
  model request itself returned no tool calls and finished after 3 seconds
  without editing or starting the late writer. The parent then tried to repair
  the task after the 90-second barrier timeout, contrary to its prompt. The
  script correctly recorded FAIL because the helper never edited or cancelled
  and the check never passed.

No report shows a lost frame, a wrong ordering of the check and `done`, a late
writer file, or a file hash change during the observation window. All three
reports passed those safety checks.

## Diagnostic wording defects found in the script

These wording defects did not cause either failure, but they make the report
look like a different failure:

1. `checks.helperEditedFile` only checks the final content of `src/helper.js`.
   In Fail 2 it is `true` because the parent later edited that file, even
   though the helper never edited it. The helper failure is still listed in
   `failures` and in the helper timeline.
2. The failure text `src/parent.js changed after the final answer` is emitted
   when the final hash is not the expected edited hash. In Fail 1 the parent
   file was never edited, and its hash was identical after the turn and after
   the observation window (`4bef7fb0...`); it did not change late. The same
   combined condition is used for the helper hash.

No script change was made in this review.
