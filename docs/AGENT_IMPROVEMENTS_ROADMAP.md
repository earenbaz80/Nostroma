# Roadmap: seven improvements for the own agent

**Status:** plan, 29 December 2026, against Nostroma 0.2.17 (engine 0.1.62).
**Area:** app host agent (`apps/host/server/agent`) and the coding eval (`apps/host/scripts/own-coding-eval.mjs`).
**Relation to other plans:** the living plan of the own loop is [AGENT_ROADMAP.md](AGENT_ROADMAP.md); its last numbers are in [AGENT_AUDIT.md](AGENT_AUDIT.md).

This page sets the order of the seven improvement briefs of 29 December 2026. The order follows value for the stated gap: reliability of the local model first, then integration with the environment, then ecosystem. Every step is one PR and starts only when the step before it is merged and measured.

## What the code has today

Read from the code on 29 December 2026. These are facts of the repository, not a test run.

| Piece | State |
| --- | --- |
| Own loop | Default for new chats (`apps/host/server/agent/own-loop.mjs`). |
| Verification after an edit | `own-verify.mjs` with `checksAfterEdit`: project checks (tests, typecheck, lint) after `write`/`edit`, with gate, card and summary. No language server: no LSP diagnostics in the own loop. |
| Grammar-constrained tool calls | None. `serve/structured.py`: the native engine has no grammar decoder; structured output is prompt-and-validate and is refused together with tools. The own loop repairs tool arguments after the fact (`own-local.mjs`, `repairToolArguments`). |
| GitHub | Four agent tools with a saved token (`nostroma-agent-mcp.mjs`): `github_list_issues` (no pull requests), `github_get_issue`, `github_push_branch`, `github_create_pull_request` (asks in Manual). No tool reads pull request reviews or comments, or answers them. Branch and commit use git in the shell. |
| Helpers | Own helpers (`own-helpers.mjs`) and the Harness helpers work in the chat's workspace. No `git worktree` per helper. |
| Accept or reject a hunk | None (`apps/host/src` has no hunk). Restore points (`server/checkpoints.mjs`) and Restore files undo a turn, or some chosen files of it. |
| Visual check | The Playwright browser is a tool (screenshot, snapshot, console; looking does not ask, acting asks in Manual), in Settings -> Tools. `deliverables.mjs` lists the turn's files, PNG included. No automatic capture after a UI change. |
| VS Code | No extension. The host is local and Nostroma has an MCP server (`docs/MCP_SERVER.md`) any editor can call. |
| Coding eval | `own-coding-eval.mjs` has four suites: `fixed` (5 single-file tasks), `hard` (5 multi-file tasks), `extended` (2 larger tasks) and `roadmap` (9 tasks: three for step 1, `type-error`, `silent-type-error` and `python-type-error`, and one for each step 2-6: `malformed-tool-calls`, `pr-contributing`, `visual-capture`, `half-diff`, `worktree`, plus `github-cycle` for the own loop's GitHub cycle; one turn each, no automatic follow-up). The report counts malformed tool calls (arguments not valid JSON or not a JSON object) and repaired tool calls (malformed arguments fixed by `repairToolArguments` before the call) per task and per run. |

## Rules for every step

- One step at a time: the next starts only when the previous one is merged and measured.
- One problem per PR. The title starts with its area (`[GUI]`, `[TUI]`, `[Docs]`, `[Other]`, ...).
- A new function is opt-in, with a switch in Settings when it applies. The default path stays byte-identical to the last release; say how you checked.
- The PR separates what was run: passed, failed, not run, with commands and machine.
- Every change to the loop is measured in the coding eval before and after. No number, no change.
- A read-only review before the merge, and nothing is merged without Edel's OK.
- The repository rules apply: App guide row when a visible control changes, tests with the change, plain words.

## Order at a glance

| Step | Improvement | Cost | Gap it closes | Done when |
| --- | --- | --- | --- | --- |
| 0 | Eval baseline | Low | No "before" number | Every step 1-6 has a task in `own-coding-eval` and a "before" run: 8 roadmap tasks exist (including `github-cycle` for step 2); `roadmap` before runs 3/5 (29 Dec 2026), `worktree` FAIL by timeout (30 Dec 2026) and `github-cycle` FAIL (30 Dec 2026) |
| 1 | Editor diagnostics (LSP) in the own loop | Medium | Reliability of the local model | A type error the model introduced is fixed inside the same turn, shown in the eval |
| 2 | Finish the GitHub cycle | Low-medium | Integration with the environment | Nostroma opens a pull request of itself that passes the CONTRIBUTING checklist |
| 3 | Automatic visual check | Low-medium | Integration with the environment | A CSS change arrives with its before/after picture without asking |
| 4 | Accept or reject a hunk | Medium | Comfort in the app | Half a change kept without editing by hand, with a test |
| 5 | Helpers in worktrees | Medium-high | Parallel work | Two helpers on the same issue do not collide; the better diff is chosen |
| 6 | Grammar-constrained tool calls | High | Reliability at the source | Zero malformed tool calls in the eval runs; the routes that support it are named, no silent fallback |
| 7 | VS Code extension (or its cheaper substitute) | High (new surface) | Ecosystem | Select code, ask, the answer arrives with the right context |

## Steps

### Step 0: Eval baseline (transversal)

**Today:** the eval exists, with `fixed` (5), `hard` (5) and `extended` (2); none of the seven improvements has a task or a number.

**What changes:** add one task per step below (start with: a type error fixed in the same turn; malformed tool calls per run; a pull request body checked against CONTRIBUTING; a CSS change with a capture; half a diff kept) and record the "before" numbers of the three current suites with the model and engine already used in `AGENT_AUDIT.md`.

**Done when:** the extended suite runs in one command and every step 1-6 has its task and its "before" number.

**Progress (29 December 2026):** the `roadmap` suite has 5 one-turn tasks (`type-error`, `malformed-tool-calls`, `pr-contributing`, `visual-capture`, `half-diff`) and counts malformed tool calls per task and per run. The "before" run with `qwen3.8-flash-next-iq3_s` (IQ3_S, context 65536, engine 0.1.62, app 0.2.17; `--max-turns 1 --max-output-tokens 2048 --turn-timeout 300 --checks-after-edit`) is `docs/coding-eval-own-roadmap-qwen38-20261229-baseline.json`: 3/5 pass, 5 turns, 121 tool calls, 15 tool errors, 0 malformed tool calls (0 per run), context peak 16,459/65,536, no cost. `type-error` failed because the turn hit the 300 s timeout with the type error still present (check exit 2); `visual-capture` failed because `captures/before.png` was missing; `malformed-tool-calls`, `pr-contributing` and `half-diff` passed. Still missing: a task for step 5 (worktrees); step 7 stays out of 1-6. The step 6 condition is not shown in this run: 0 malformed tool calls after the current repair. Repeat: `type-error` with `--turn-timeout 600` (`docs/coding-eval-own-roadmap-qwen38-20261229-type-error-t600.json`) still fails (check exit 2, `verification-blocked`, no timeout) with the same TS2345 in `src/usage.js`, so the fail is not only the time limit. The eval now also counts `repairedToolCalls` (malformed arguments fixed by `repairToolArguments` before the call); the full suite rerun with that count (`docs/coding-eval-own-roadmap-qwen38-20261229-repaired.json`, 300 s) is 3/5 again with 114 tool calls, 16 tool errors, 0 malformed and 0 repaired tool calls. With 0 malformed and 0 repaired across today's three runs (288 tool calls), the step 6 condition is still not shown.

**Step 0 closed (30 December 2026):** the `roadmap` suite now has 6 tasks, one per step 1-6. The new `worktree` task uses a git fixture (one commit on `main`) and asks for the fix on branch `fix/slug` made in a git worktree, the main tree clean on `main`, no worktree left, and `worktree.md` with the branch and short commit. Before runs on 30 December 2026 with the same model, engine, app and options: `--turn-timeout 300` (`docs/coding-eval-own-roadmap-qwen38-20261230-worktree-baseline.json`) and `--turn-timeout 600` (`docs/coding-eval-own-roadmap-qwen38-20261230-worktree-t600.json`), both FAIL: the turn hits the timeout (64 requests, 68 tool calls at 300 s; 46 requests, 50 tool calls at 600 s), uses only `glob`, `pwsh` and `read`, and the check exits 1 because the branch `fix/slug` does not exist; the main tree stays intact; 0 malformed and 0 repaired tool calls. Without the improvement the agent does not finish the worktree task even with 600 s. With 6 of 6 tasks and a "before" run for each, the step 0 done condition is met; the `fixed`, `hard` and `extended` suites keep the numbers recorded in `AGENT_AUDIT.md` and were not rerun on 30 December 2026.

### Step 1: Editor diagnostics (LSP) in the own loop

**Today:** no language server in the own loop. `own-verify` runs project checks after an edit; `lsp` is only the Harness tool label and a read-only entry in `gate-policy.mjs`.

**What changes:** after every round with `write`/`edit`, ask the project's language server (TypeScript first, then Python) and give its errors and warnings to the model in the next round, with the same gate, card and bounded summary as `own-verify`. With no server, the turn goes on without blocking and the trace says so.

**Switch and gate:** Settings -> Tools (off by default while it is measured).

**Done when:** a type error the model introduced is fixed inside the same turn, before and after in the eval.

**Conditions:** the server is the project's own (TypeScript) or an installed Python server; the time it adds per round is measured.

**Progress (30 December 2026, branch `pr/own-lsp-diagnostics`):** the opt-in switch `lspDiagnostics` (Settings -> Tools -> Editor diagnostics, off by default; App guide row added) is wired in `own-lsp.mjs`. After a round with `write`/`edit` on a TypeScript or JavaScript file, a short-lived Node process in a read-only sandbox (15 s limit) runs the TypeScript language service from the project's own `node_modules/typescript`, or the app's package (5.9.3) when the project has none, over the changed files. It sends a bounded summary (20 lines, 2,000 characters) to the model in the next round, with an `lsp` card, the same gate and hooks as the project check, and a trace; with no changed TS/JS file or no TypeScript package it reports why and the turn goes on. For Python, an edit to a `.py` file asks `pylsp` or `pyright` found inside the read-only kernel sandbox (a Linux project `.venv`, `node_modules/pyright`, or the Linux side; pyright CLI `--outputjson`, pylsp over LSP stdio) with the same 15 s limit; with no Python server it says why and the turn goes on without blocking. Every query runs in a read-only sandbox: the TypeScript worker under Node's permission sandbox (read-only paths, no write permission, no child processes, no addons, and no network on Node 25+), or the read-only kernel sandbox when Node cannot gate the network; Python servers run inside the kernel sandbox (bubblewrap on Linux, WSL2 + bubblewrap on Windows) with a disposable mirror mounted read-only, no network, no capabilities and a private `/tmp`. Without a read-only sandbox the query reports why and does not run; the switch stays opt-in. This machine has no global `pylsp` or `pyright`: the Python paths were tested with pyright and pylsp stubs, plus real temporary installs. `pylsp` 1.15.0 (`python-lsp-server` + `pyflakes` 4.1.0 + `pycodestyle` 2.15.0) reported the `undefined name 'undefined_name'` error in a real `.py` file before the fix and 0 errors after it (about 3.8 s and 4.2 s). `pyright` 1.1.414 (pip `pyright` in a temporary Python 3.15 `.venv`, with its prebuilt Node 26.15.1) reported the `reportArgumentType` error in a real `.py` file (`src/app.py(9,19)`) before the fix and 0 errors after it (3,400 ms and 3,595 ms). The base `python-lsp-server` package without lint plugins reports no errors. The eval turns the switch on with `--lsp-diagnostics` and reports `lspChecks`, `lspErrors` and `lspDurationMs` per task and per run. Before, with the same model, engine, app and options: `docs/coding-eval-own-roadmap-qwen38-20261229-baseline.json` (300 s, FAIL: timeout) and `docs/coding-eval-own-roadmap-qwen38-20261229-type-error-t600.json` (600 s, FAIL: check exit 2, `verification-blocked`, same TS2345 in `src/usage.js`). The fixture now stages the app's `node_modules/typescript` in the `type-error` workspace (`packages: ['typescript']` in `copyTaskFixture`), because the project check runs in a sandbox that does not see the app's `node_modules` or keep `NOSTROMA_EVAL_TSC`. Clean before/after at 600 s with that fix: off (`docs/coding-eval-own-roadmap-qwen38-20261230-type-error-before-t600.json`): PASS, 1 turn, `stop`, 4 requests, 6 tool calls, 1 tool error, 0 malformed, 0 repaired, 0 editor checks, 1 of 1 project check passed, final check exit 0 (`behavior tests passed`), peak 5,007/65,536, 0 cost; on with `--lsp-diagnostics` (`docs/coding-eval-own-roadmap-qwen38-20261230-type-error-after-t600.json`): PASS, 1 turn, `stop`, 5 requests, 5 tool calls, 1 tool error, 0 malformed, 0 repaired, 1 editor check with 0 errors and 473 ms, 1 of 1 project check passed, final check exit 0 (`behavior tests passed`), peak 4,927/65,536, 0 cost. With the switch off the agent also sees the TS2345 from `node test/verify.mjs` and fixes the task, so this run does not show an accuracy gain from the LSP. The earlier after run with the switch on (`docs/coding-eval-own-roadmap-qwen38-20261230-type-error-lsp-t600.json`, 17 editor checks with 8 errors, 8,641 ms total, `verification-blocked` because the sandbox lacked `tsc`) is superseded by this clean pair. Tests: `apps/host/tests/own-lsp.test.mjs` (10 tests, including a turn that fixes a type error inside the same turn, the switch-off path, Python through pyright and pylsp stubs, and a Python edit with no server that keeps the turn going), the LSP counters in `apps/host/tests/own-coding-eval.test.mjs` and the sandboxed `type-error` check in `apps/host/tests/own-sandbox-kernel.test.mjs`. Limits: one measured before/after pair of one task; TypeScript and JavaScript use the TypeScript language service (not an external `typescript-language-server` process); Python uses `pylsp` or `pyright` when installed; `pylsp` was also checked against a real temporary install (1.15.0 with pyflakes and pycodestyle) and `pyright` was also checked against a real temporary install (1.1.414: 1 error before the fix and 0 after, about 3.4 s and 3.6 s). The `roadmap` suite now has 7 tasks: the 6 for steps 1-6 plus `silent-type-error` (fixture `apps/host/eval/coding/silent-type-error`). There the project test (`npm test`) only checks behavior and passes after fixing the `/ 1000` bug, while the project's type check (`test/verify.mjs` runs `tools/typecheck.mjs` and the behavior test) still reports TS2345 on `lineTotal(notebook)` because `Array.find` may return `undefined`. Same model, engine, app and options at 600 s: off (`docs/coding-eval-own-roadmap-qwen38-20261230-silent-type-error-before-t600.json`): FAIL (`check failed with exit 2`), 1 turn, `stop`, 10 requests, 16 tool calls, 0 tool errors, 0 malformed, 0 repaired, 4 project checks (1 passed, 3 failed), 0 editor checks, final check exit 2 (`src/usage.js(20,40): error TS2345`), peak 7,872/65,536, 0 cost; on with `--lsp-diagnostics` (`docs/coding-eval-own-roadmap-qwen38-20261230-silent-type-error-after-t600.json`): PASS, 1 turn, `stop`, 10 requests, 14 tool calls, 0 tool errors, 0 malformed, 0 repaired, 3 project checks (2 passed, 1 failed), 3 editor checks with 2 errors and 1,819 ms total (606.3 ms average), final check exit 0 (`behavior tests passed`), peak 7,286/65,536, 0 cost. With the switch off the agent stops after `npm test` passes and leaves TS2345; with the switch on, the editor diagnostics report it after the edit and the model fixes it in the same turn. Limits updated: two measured before/after pairs of one task each, one run per side; the `type-error` pair shows both PASS, while `silent-type-error` shows FAIL then PASS; in `silent-type-error` the project test checks behavior only and the final check also runs the type check, so the task depends on the prompt's requirement to keep the code type-safe under `tsconfig.json`.

**Progress (30 December 2026, branch `fix/lsp-readonly-claim`, PR #43):** editor diagnostics now run in a read-only sandbox instead of outside it. TypeScript runs under Node's permission sandbox (`--permission` with read-only paths, no write permission, no child processes, no addons; with no network on Node 25+), or in the read-only kernel sandbox when Node cannot gate the network. Python (`pylsp`/`pyright`) runs in the read-only kernel sandbox (bubblewrap on Linux, WSL2 + bubblewrap on Windows) with a disposable mirror without secret files, `.git` or `node_modules` mounted read-only, a Linux project `.venv` mounted read-only at `/toolchain/venv`, no network and a private `/tmp`; the server is found inside the sandbox. On native Windows without WSL2 + bubblewrap it uses a read-only AppContainer mirror instead: the mirror excludes secret files, `.git`, `node_modules` and `.venv` and is granted read-only, the network is absent and a Job Object kills the tree; a project `.venv\Lib\site-packages` and `node_modules\pyright` are granted read-only and mapped to subst drives, and a Node preload redirects `child_process.execFileSync` through private temp files because AppContainer denies Node named pipes. Without a sandbox the query reports `ran: false` and does not run. Measured on Windows x64 (Node v26.13.0, WSL2 Ubuntu with bubblewrap 0.11.1 and Node v22.22.1): the project's TypeScript 5.9.3 in the Node permission sandbox reported the TS2345 error at `src/index.ts(5,37)` in 554 ms and 0 errors after the fix in 542 ms (repeat 584 ms); real `pyright` 1.1.414 and `pylsp` 1.15.0 in Linux `.venv`s inside the kernel sandbox reported 1 error before the fix and 0 after it in 1.8 s and 2.9–5.3 s (first queries 5.9 s and 5.3 s); no `__pycache__` appeared in the workspace. Without a sandbox, measured by a child Node with no `wsl.exe` on PATH on Node 26, TypeScript still ran (699 ms, 1 error) and Python skipped in 0 ms with the no-sandbox reason before AppContainer Python support; with AppContainer available on Windows without WSL, Python uses the read-only AppContainer path. Real `pyright` 1.1.414 and `pylsp` 1.15.0 in Windows `.venv`s and a real npm `pyright` 1.1.414 in `node_modules\pyright` ran in AppContainer (`win-appcontainer`) with `windowsBackend: 'appcontainer'`: 1 error before the fix and 0 after it, 5.3–5.7 s first query and 2.1–4.0 s next queries; the fake-server AppContainer tests confirmed the mirror and `.venv` stay read-only and `.env` stays hidden. Tests: `tests/own-lsp.test.mjs` 21/21 with real `pyright` 1.1.414 installed in `apps/host/node_modules/pyright` or pointed to by `NOSTROMA_TEST_PYRIGHT` (19 pass and 2 skip without it), including read-only checks (write blocked in the mirror, `.env` hidden, real files untouched), the fail-closed no-sandbox report, the real-`pyright` error-before/0-after checks in the kernel sandbox and in Windows AppContainer (command in `server/agent/README.md`), four Windows AppContainer tests (pylsp, pyright stub, real pyright, no server; `node --test --test-name-pattern "Windows AppContainer" tests/own-lsp.test.mjs`) and TypeScript in the kernel sandbox with the project package (1 error TS2345 before the fix, 0 after). Measured in a full own-loop turn with the real model (30 December 2026, `type-error` of the `roadmap` suite, Qwen3.8-Flash-Next IQ3_S, 65536 context, engine 0.1.62, app 0.2.17): with `--lsp-diagnostics`, PASS in 1 turn, `finishReason: stop`, no timeout, 1 editor query of 616 ms (under the 15 s limit); without the switch, also PASS in 1 turn with 0 editor queries (`docs/coding-eval-own-roadmap-qwen38-20261230-type-error-sandbox-lsp-t600.json` and `docs/coding-eval-own-roadmap-qwen38-20261230-type-error-sandbox-off-t600.json`). The full turn exercises TypeScript diagnostics; Python AppContainer queries were measured separately (2.0–5.7 s).

**Progress (30 December 2026, rama `fix/lsp-readonly-claim`, tarea Python en AppContainer):** la suite `roadmap` tiene una novena tarea, `python-type-error` (fixture `apps/host/eval/coding/python-type-error`, `packages: ['pyright']`), con un bug de comportamiento (`/ 1000`) y un error de tipo de `pyright` en `src/usage.py`; `apps/host/package.json` declara `pyright` 1.1.414 para copiarlo al workspace. Medido con el modelo real `qwen3.8-flash-next-iq3_s` (IQ3_S, contexto 65536, motor 0.1.62, app 0.2.17, Node v26.13.0, Windows x64, RTX 5060 Ti) y `NOSTROMA_SANDBOX_BACKEND=appcontainer` para forzar AppContainer: sin `--lsp-diagnostics` (`docs/coding-eval-own-roadmap-qwen38-20261230-python-type-error-appcontainer-off-t600.json`): PASS, 1 turno, `stop`, check final exit 0 (`behavior tests passed`), archivos protegidos intactos, 12 peticiones, 12 tool calls, 1 tool error, 0 comprobaciones del editor, pico 7 318/65 536; con `--lsp-diagnostics` (`docs/coding-eval-own-roadmap-qwen38-20261230-python-type-error-appcontainer-lsp-t600.json`): PASS, 1 turno, `stop`, check final exit 0, archivos protegidos intactos, 7 peticiones, 7 tool calls, 1 tool error, 2 comprobaciones del editor con `pyright` 1.1.414 (1 error y luego 0), 5 085 ms en total (2 542,5 ms de promedio; ninguna supera los 15 s), pico 6 145/65 536. El resultado del turno no cambió (PASS en ambos lados). La consulta directa con la misma variable devolvió `sandbox: win-appcontainer`, `pyright` 1.1.414, 1 error y 5 295 ms; en una corrida de observación con la tarjeta del editor, las dos consultas de `pyright` 1.1.414 tardaron 2 704 ms y 2 269 ms (4 973 ms en total). Límites: una corrida por lado, un modelo y esta máquina; el fixture no tiene `package.json`, así que las comprobaciones automáticas tras editar no corrieron (0 en ambos lados) y el agente ejecutó `node test/verify.mjs` por su cuenta.

### Step 2: Finish the GitHub cycle

**Today:** four tools (`github_list_issues`, `github_get_issue`, `github_push_branch`, `github_create_pull_request`) with a saved token; opening a pull request asks in Manual; no pull request reviews, comments or answers; branch and commit use git in the shell (already inside the gate).

**What changes:** read pull request reviews and comments and answer them; the pull request body carries the repository's validation template (passed / failed / not run). Keep branch and commit in the shell.

**Switch and gate:** already behind the saved token and the Manual gate; no new switch.

**Done when:** Nostroma opens a pull request of itself that passes the CONTRIBUTING checklist.

**Progress (30 December 2026, branch `pr/github-cycle`):** the own loop now offers six native GitHub tools while GitHub is connected (`own-github.mjs`, same names and saved token as the agent MCP server; `agent-bridge.mjs` passes `github` and `workspaces` to `createOwnRuntime`). `github_get_pull_request` reads a pull request with its reviews, conversation comments and inline review comments; `github_comment_pull_request` comments or replies to a review comment (`reply_to`); `github_create_pull_request` validates the title area and the CONTRIBUTING.md template (Problem and result, Approach, Validation, Passed, Failed, Not run, Limits; real content, no placeholders) in `github-pr-checklist.mjs` before any request, for the own loop and the MCP server (`nostroma-agent-mcp.mjs`). Reads are look-only in Plan and Manual; pushes, new pull requests and comments ask in Manual (push branch, title or comment text). No new switch; branch and commit stay in the shell. The new `github-cycle` task (8th in `roadmap`) uses a git fixture on branch `fix/greet` and a local fake GitHub REST server (`server/agent/eval-github.mjs`, via `apiBase`) that seeds one review and one inline review comment on the new pull request and stores the state in `.github-state.json`. Before, with a temporary worktree of `main` (runtime without the GitHub tools) carrying only the eval task, fixture and fake-server helper (`docs/coding-eval-own-roadmap-qwen38-20261230-github-cycle-before-t600.json`): FAIL (`check failed with exit 1`, "no pull request was opened from branch fix/greet"), 1 turn, `finishReason: stop`, 17 requests, 16 tool calls, 3 tool errors, 0 malformed, 0 repaired, check exit 1, peak 10,724/65,536, cost 0. After, on the branch (`docs/coding-eval-own-roadmap-qwen38-20261230-github-cycle-after-t600.json`): PASS, 1 turn, `finishReason: stop`, 12 requests, 13 tool calls, 3 tool errors, 0 malformed, 0 repaired, check exit 0 ("the pull request follows CONTRIBUTING.md and its review was answered"), protected files intact, peak 12,464/65,536, cost 0. Tools used: `github_create_pull_request`, `github_get_pull_request`, `github_comment_pull_request`, `github_push_branch` (attempted, refused because the fixture has no origin), `read`, `glob`, `pwsh`. The checklist refused a first pull request body with `<name>` as a placeholder and the model corrected it; the answer was a reply to review comment 201. Same model, engine, app and options (600 s, 1 turn, `--max-output-tokens 2048 --checks-after-edit`). Not measured against the real GitHub network; the before run is `main`'s runtime with the new eval task, not a different prompt.

### Step 3: Automatic visual check

**Today:** the Playwright browser is a tool behind the gate; `deliverables.mjs` lists the turn's files; `scripts/agent-flow.mjs` is a developer script, not part of the loop.

**What changes:** after a turn that edits UI files, open the page or app in the controlled browser, take a capture and attach it to the turn, with before/after when there is a previous capture. Nothing leaves the machine.

**Switch and gate:** Settings -> Tools, a switch beside the browser group (off by default).

**Done when:** a CSS change arrives with its before/after picture without asking.

### Step 4: Accept or reject a hunk

**Today:** restore points and Restore files (a turn, or some chosen files); no hunk view.

**What changes:** accept or reject single hunks of a turn's diff in the app; rejected hunks revert cleanly with the existing checkpoints; the final file is exactly the sum of the accepted hunks.

**Switch and gate:** a control in the diff view; restoring stays where it is.

**Done when:** half a change is kept without editing by hand, with a test that shows it.

### Step 5: Helpers in worktrees

**Today:** own and Harness helpers share the chat's workspace; `worktree` is only a git subcommand allowed in the shell.

**What changes:** when the folder is a git repository, each helper works in its own `git worktree` on its own branch without touching the main tree; at the end the diffs are presented side by side so the person picks what stays; worktrees are cleaned when the session closes and unmerged work is never deleted without asking. Outside a git repository, the current behaviour stays.

**Switch and gate:** a switch in Settings -> Tools (off by default).

**Done when:** two helpers on the same issue do not collide; the better diff is chosen.

**Condition to start:** real demand for parallel work. With one local model all helpers share the same graphics card.

### Step 6: Grammar-constrained tool calls

**Today:** `serve/structured.py` says the native engine has no grammar decoder; with tools the structured `response_format` is refused; the own loop repairs arguments afterwards (`repairToolArguments`); the grammar C++ from llama.cpp sits in `third_party/nostroma-llama` unused by the server.

**What changes:** the sampler forces valid tool calls for each tool's schema (grammar or equivalent). The current repair stays as the safety net. The routes and models that support it are named; there is no silent fallback. Engine work builds CUDA, HIP and SYCL.

**Done when:** zero malformed tool calls in the eval runs; the routes that support it are listed.

**Condition to start:** Step 0 shows that malformed tool calls are a real cost after the current repair. This is the most expensive step and the only one that touches the engine.

### Step 7: VS Code extension (last, or not)

**Today:** no extension; the host is local and the MCP server (`docs/MCP_SERVER.md`) already connects outside agents.

**What changes (choice):** a thin extension (send the selection or the file with path, lines and language; show the proposed diff to accept or reject; talk only to the local host). The cheaper substitute: a short guide that connects VS Code to Nostroma through the MCP server and the local host, with no new code to keep.

**Done when (if built):** selecting code and asking returns the answer with the right context.

**Condition to start:** people ask for it. It adds a surface to maintain and does not close the reliability gap.

## What must not change

- Nothing new goes up, and no picture leaves the machine.
- The default path without the new switches behaves as the last release.
- A step that shows no number in the eval does not enter.
