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
- Own-loop local-model fixes: an `edit` or `write` that would break a JavaScript file that parsed before is refused, edit errors show the edited text and failing line, a read after a failed edit returns the real file once, identical failed edits are steered while fresh calls keep running, and local targets with Project checks on get a short small-steps guide. Local tool arguments are repaired (fences, comments, newlines, trailing commas, empty arguments, Qwen XML markup and aliases), embedded Qwen `<parameter=name>` blocks become their own argument keys, and a local edit may add one missing closing delimiter only when the whole file still passes `node --check`. For local models only, boolean arguments sent as text (`"true"`, `"false"` or an empty optional flag) are accepted, and a stray closing thinking tag in a streamed answer is hidden; other targets keep strict JSON types and the existing stream handling.
- **Measured on:** Windows x64, Qwen4 35B-A3B UD-Q4_K_XL and Q8_0, and Qwen3.8-Flash-Next IQ3_S, engine 0.1.62, app 0.2.17, 65,536 context, five fixed coding-eval runs each with `--runtime own --suite fixed --max-output-tokens 1024 --turn-timeout 90 --checks-after-edit`. Five more runs per model with the same flags gave UD-Q4_K_XL 7/25 and Q8_0 9/25, so ten runs per model on this branch total UD-Q4_K_XL 19/50 (38.0%) and Q8_0 14/50 (28.0%), or 33/100 (33.0%) together, against 16/50 (32.0%) for the five parent-branch runs per model after the last two fixes. The run-to-run spread and overlapping intervals do not settle a difference. The same flags on Qwen3.8-Flash-Next IQ3_S (83.6 GB, drafting off, same machine, engine and context) gave 25/25 (100%) in five runs on this branch (reports on branch `reports/own-loop-eval-20261225`), the same 25/25 as the parent-branch reference: the model already passes every fixed task, so no gain is measurable there either. The JSON reports are not in this tree; they are on branch `reports/own-loop-eval-20261225` under `docs/` (`coding-eval-own-loop-pr-*.json`, `coding-eval-own-loop-pr-more-*.json`, `coding-eval-own-close-*.json`, `coding-eval-own-best-fixed-*.json` and `coding-eval-own-q8_0-fixed-*.json`). Results cover only these models, this hardware and five tasks; no speed or general-quality claim.


## Packaging

- The normal installer still carries the Harness, so the explicit switch works on a fresh install. Stacking
  `apps/desktop/src-tauri/tauri.no-harness.conf.json` after `tauri.update.conf.json` builds an installer without it;
  that installer uses the own loop, and a Harness chat needs the component installed separately.
- **Measured on:** Windows x86_64, local NSIS build, 23 December 2026, from the current tree with
  `src-tauri/tauri.update.conf.json` for both builds (`./node_modules/.bin/tauri build --bundles nsis ...`).
  Installer with Harness: 113,242,781 bytes; without Harness: 75,889,005 bytes; difference: 37,353,776 bytes
  (33.0% smaller). The staged `resources/harness` folder is 240,254,670 bytes in 23,415 files (229.12 MiB). 7-Zip
  lists 23,415 `harness/` files in the first installer and none in the second; both list 5,676 `control/` files.
- **Not measured:** Linux AppImage/DEB sizes, signed or published installers, runtime speed, model quality, and
  live-model or real-Harness runs in this task.
