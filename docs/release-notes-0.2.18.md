# Nostroma 0.2.18 (draft)

Draft notes for the next build, 23 December 2026. 0.2.18 is not published; the tree still reports 0.2.17. This
page describes only the coding-agent packaging change measured in this task. The published 0.2.17 record is
[release-notes-0.2.17.md](release-notes-0.2.17.md).

## Coding agent runtime

- New chats use Nostroma's own coding loop. The DeepSeek Harness stays available as an optional runtime.
- To use the Harness for new chats, set `NOSTROMA_AGENT=harness` and restart the host. Remove the variable (or set
  `NOSTROMA_AGENT=own`) and restart to return new chats to the own loop. Existing chats keep the runtime recorded
  for them, and `NOSTROMA_AGENT=off` keeps the route agent-off behaviour.
- **Settings → App guide** has a `Coding agent runtime` row in all nine languages with the same switch.
- On Windows, the own shell tool and the project checks run PowerShell with `-ExecutionPolicy Bypass`, so `npm test`
  and other `.ps1` shims work when script execution is disabled.
- The own file tools refuse an edit or write of an existing JavaScript file that breaks its syntax (the file stays
  unchanged), and a missing `old_string` error shows the closest current text as a hint.
- A prompt wording for the `edit` tool that asks for an exact `old_string` copy and closed delimiters was measured
  and reverted: five runs gave 8 of 25 (32.0%, range 1-3 of 5), the same as before, with reports in
  `docs/coding-eval-own-edit-prompt-*.json`. The default edit prompt is unchanged.
- The repeat guard now steers only the repeated calls in a round: edits, writes and fresh calls in the same round
  still run instead of being turned into steering notices. Five runs with the fix gave 7 of 25 task passes (28.0%,
  range 0-2 of 5), reports in `docs/coding-eval-own-guard-fix-*.json`: not a measurable pass-rate gain over the
  20 of 50 (40.0%) before the fix, while `cart-total` and `project-check` still end with check exit 1 (wrong
  formulas or number formatting).
- The own file tools now show the edited text in a JavaScript syntax-error refusal, and a failed project check shows
  the exact assertion source line from the failing test file. Five runs with this feedback gave 12 of 25 task
  passes (48.0%, range 1-3 of 5, mean 2.4, standard deviation 0.89) against 7 of 25 (28.0%) in the five runs before;
  `cart-total` passed once and `project-check` still failed in all five. Reports in
  `docs/coding-eval-own-error-hint-*.json`; the sample is small and the gain is not settled.
- After a failed `write` or `edit`, the next `read` of that file now returns its real content once instead of a
  cycle steering notice, then repeats are steered again. This came from tracing `project-check`: the model
  simplifies `(Number(cents) / 100).toFixed(2)` and loses `)`/`}`, even in plain chat, and the error itself asks
  it to read the file again. Five runs with the change gave 10 of 25 task passes (40.0%, range 1-3 of 5, mean 2.0,
  standard deviation 0.71) against 12 of 25 (48.0%) before; `project-check` still failed in all five. Reports in
  `docs/coding-eval-own-reread-*.json`; no measurable pass-rate gain, and the guard fix stays as a tested recovery
  fix.
- The same five-task evaluation and flags on another installed model, Qwen3.8-Flash-Next IQ3_XXS (65,536 context),
  passed 5 of 5 in all five runs (25/25, 100%) against 10 of 25 (40.0%) for Qwen4-35B-A3B UD-Q4_K_XL in the five
  runs before; `project-check` and `cart-total` passed 5/5 each, and every task passed in turn 1 with 0 tool errors.
  Reports in `docs/coding-eval-own-iq3_xxs-*.json`. The model family and size differ as well as the quantization,
  so this shows the own loop is not the limit on `project-check`, but not which model property causes the difference.
  The other installed quantization, IQ3_S, gave the same 25/25 in five runs (`docs/coding-eval-own-iq3_s-*.json`),
  with `project-check` and `cart-total` 5/5 each. With IQ3_S, the Harness runtime also gave 25/25 in five runs
  (`docs/coding-eval-harness-iq3_s-*.json`), with `project-check` 5/5 on both runtimes; the Harness used its own
  prompt, tools and output budget, took 26 turns in total (one 2-turn task) and 2 tool errors. The Harness path
  does not record automatic project checks, so those counts stay own-loop only.
- An opt-in hard suite (`--suite hard`) adds five multi-file, three-step tasks without changing the fixed five-task
  suite. With IQ3_S, five paired runs gave 25/25 for both the own loop and the Harness again; every hard task passed
  5/5 on both. The measured difference was overhead: the own loop used 167 model requests against 229 and averaged
  3,731 peak context tokens against 6,286 (average initial context 1,528 against 3,675), with fewer requests and
  lower peak context in all five paired runs; the Harness had 0 tool errors against 11. Reports in
  `docs/coding-eval-own-hard-iq3_s-*.json` and `docs/coding-eval-harness-hard-iq3_s-*.json`. Results cover this
  model, machine and hard set only; no speed claim.
- With Qwen4 UD-Q4_K_XL, five paired runs of the opt-in hard suite passed 0/25 on both runtimes (0/5 in every run),
  so the suite exposes failures but still does not separate the pass rate. The own loop used all 3 turns and failed
  the final check on every task (75 turns, 619 model requests, 139 tool errors, average peak context 3,588 tokens);
  the Harness hit the 90 s turn timeout on every task (26 turns, 721 model requests, 2,643 tool calls, 1,376 tool
  errors, average peak context 12,560 tokens). Reports in `docs/coding-eval-own-hard-qwen4-*.json` and
  `docs/coding-eval-harness-hard-qwen4-*.json`. Results cover this model, machine and hard set only; no speed claim.
- Tried three own-loop fixes for local models with Qwen4 UD-Q4_K_XL: closing only missing brackets on complete
  local tool arguments, steering a repeated failed edit and allowing one free reread after it, and a small-steps
  guide for local chats with Project checks on. Five fixed runs passed 9/25 (36%) against 19/50 (38%) in the two
  previous five-run batches; five hard runs stayed 0/25. On the hard suite the fixes lowered model requests
  (568 vs 619), tool errors (107 vs 139) and repeated reads (157 vs 180), but did not improve pass rates.
  Reports in `docs/coding-eval-own-fix-fixed-qwen4-*.json` and `docs/coding-eval-own-fix-hard-qwen4-*.json`.
  Results cover this model, machine and task sets only; no speed claim.
- Hardened the own loop for Qwen4 on 25 December 2026: string arguments drop repeated or leading Qwen XML
  parameter tags, optional flags accept `"true"`/`"false"`/empty, stray closing tags stay out of visible text,
  missing-`file_path` errors and repeated-read steers list the workspace files, one small repeated read per call
  is replayed for local chats with Project checks on, and local prompts/errors steer edits to `edit`/`write`
  with minimal `old_string`/`new_string` instead of shell `Set-Content`. Five fixed runs passed 2, 2, 1, 1 and 1
  = 7/25 (28%) against 9/25 (36%) in the previous batch; five hard runs stayed 0/25. `average-bug` passed 5/5,
  `config-parse` 1/5, `repo-hints` 1/5, `cart-total` 0/5 and `project-check` 0/5. The changes did not stop the
  model's corrupted edits (missing parentheses/backticks in generated code) and hard-suite cost rose (621 model
  requests vs 568, 169 tool errors vs 107). Reports in `docs/coding-eval-own-best-fixed-qwen4-*.json` and
  `docs/coding-eval-own-best-hard-qwen4-*.json`. Results cover this model, machine and task sets only; no speed
  or general quality claim.
- Compared the same five-task own-loop evaluation (same flags) on Unsloth Qwen4-35B-A3B Q8_0 (`qwen4-q8_0`, 60.0
  GB, 65,536 context, engine 0.1.62, RTX 5060 Ti 16,311 MiB): five runs passed 1, 3, 1, 1 and 2 = 8/25 (32%)
  against 7/25 (28%) on UD-Q4_K_XL the same day. Per task: `average-bug` 5/5, `config-parse` 2/5, `repo-hints` 1/5,
  `cart-total` 0/5, `project-check` 0/5. Cost was close: 406 model requests against 438, 124 tool errors against
  111, 133 repeated reads against 147, 65 turns against 66, peak context 4,559 against 4,647 tokens. The larger
  quantization did not fix `cart-total` or `project-check`; five runs each do not settle a difference. Reports in
  `docs/coding-eval-own-q8_0-fixed-qwen4-*.json`. Results cover these models, machine and task set only; no speed
  or general quality claim.
- Fixed two own-loop gaps found in Qwen4 `cart-total` and `project-check` transcripts on 25 December 2026.
  `own-local.mjs` now splits Qwen `<parameter=name>` blocks embedded inside one string argument (such as a
  `file_path` that carried `old_string`) into their own argument keys. Local edits (`own-file-edit.mjs`,
  `own-tools-fs.mjs`, with `local` in the loop's tool context) may add only a missing closing `)`, `}` or `]`, or
  the `}` of an unclosed `${`, when one completion makes the whole file pass the same JavaScript syntax check;
  otherwise the edit is refused as before. Tests in `own-local` and `own-file-edit`. Five fixed own-loop runs
  with UD-Q4_K_XL passed 2, 2, 2, 2 and 1 = 9/25 (36%) against 7/25 (28%) before the change; five with Q8_0 passed
  1, 2, 1, 2 and 1 = 7/25 (28%) against 8/25 (32%). `project-check` went from 0/5 to 2/5 (UD-Q4_K_XL) and from
  0/5 to 1/5 (Q8_0); `cart-total` stayed 0/5 with both. Reports in
  `docs/coding-eval-own-close-fixed-qwen4-*.json` and `docs/coding-eval-own-close-q8_0-fixed-qwen4-*.json`.
  Results cover these models, machine and task set only; no speed or general quality claim.
- **Measured on the fixed five-task coding evaluation** (24 December 2026, `qwen4-ud-q4_k_xl`, UD-Q4_K_XL, 65,536
  context, engine 0.1.62, RTX 5060 Ti 16,311 MiB, 90 s per turn, temperature 0, max output 1,024): with the syntax
  guard on, before the repeat-guard fix and error feedback, the own loop passed 20 of 50 task runs over ten runs
  (40.0%, 0-3 of 5 per run, mean 2.0, standard deviation 1.05); after the repeat-guard fix it passed 7 of 25,
  after the error feedback 12 of 25 (48.0%) and with the post-failure reread 10 of 25 (40.0%); across all 32
  same-flag own-loop runs, before and after the guard, it passed 60 of 160 (37.5%); the Harness passed 0 of 20
  over four runs (0%, 19 of 23 turns timed out). Reports are in
  `docs/coding-eval-own-*.json` and `docs/coding-eval-harness-*.json`. Results cover only this model, machine and
  fixed task set; no speed or general quality claim.

## Packaging

- The normal installer no longer carries the Harness: it starts with the own loop and leaves `resources/harness` out.
  Stacking `apps/desktop/src-tauri/tauri.with-harness.conf.json` after `tauri.update.conf.json` builds the optional
  installer that carries it, so the explicit `NOSTROMA_AGENT=harness` switch works out of the box there. On the
  normal installer a Harness chat needs the component installed separately.
- **Measured on:** Windows x86_64, local NSIS build, 24 December 2026, from this tree with
  `src-tauri/tauri.update.conf.json` (`./node_modules/.bin/tauri build --bundles nsis ...`). Default installer:
  78,326,293 bytes (74.70 MiB), 158 `browser-mcp/` files in 7-Zip, 0 root `harness/` files. With
  `src-tauri/tauri.with-harness.conf.json`: 113,231,635 bytes (107.99 MiB), 23,415 `harness/` files, 158
  `browser-mcp/` files. The default is 34,905,342 bytes (30.8%) smaller. The staged `resources/harness` folder is
  240,254,670 bytes in 23,415 files (229.12 MiB). Earlier measurement on 23 December 2026, before this split:
  113,242,781 bytes with Harness and 75,889,005 bytes without it.
- The browser tool server (Playwright's MCP server and its two libraries) is staged in its own `resources/browser-mcp`
  folder instead of inside `resources/harness`, so the normal installer keeps the assistant's browser tools.
  Staged here: `@playwright/mcp` 0.0.80, `playwright` and `playwright-core` 1.63.0-alpha-2026-08-31, 17.6 MiB in
  156 files. The installer measurements above include that folder.
- **Not measured:** Linux AppImage/DEB sizes, signed or published installers, runtime speed and general model quality.
