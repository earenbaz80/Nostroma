# Agent bridge (Nostroma chats and the coding agent runtime)

This page is for developers who work on the app host's agent code. It lists the files, the frames and routes, and the rules the
bridge enforces. Tests are listed at the end. The living plan to replace the Harness with Nostroma's own loop is in
[docs/AGENT_ROADMAP.md](../../../../docs/AGENT_ROADMAP.md).

Since P5.3 the bridge uses Nostroma's own loop by default for new chats. Set `NOSTROMA_AGENT=harness` and restart to select
the Harness explicitly for new chats; existing own chats stay on the own loop. Existing Harness chats keep the Harness from
their session record, so no live chat switches runtime halfway. Remove `NOSTROMA_AGENT` (or set it to `own`) and restart to
return new chats to the own loop. `NOSTROMA_AGENT=off` still turns the agent off at the route layer. A change of runtime
needs a host restart.

The Harness is an optional, separate, pinned component (`DSH 0.2.1-alpha.3`, commit `57190202`, MIT). The normal
installer carries no Harness folder; stack `tauri.with-harness.conf.json` to include it, or install it separately. The host
finds it through `NOSTROMA_HARNESS_DIR`, `<install>/harness`, the staged checkout, or `<NOSTROMA_COMPONENTS_DIR>/harness`,
starts one `dsh --profile web` process on a loopback port, and talks to its Gateway. Nothing here downloads or builds anything.

## Windows AppContainer toolchain cache

On Windows without WSL2 + bubblewrap the own agent selects the AppContainer backend (`own-win-appcontainer.mjs`;
see `docs/AGENT_ROADMAP.md`). Before the first sandboxed command it copies Node and, when present, Python into a
container read-only cache:

- **Path:** `%PUBLIC%\NostromaSandbox\nostroma-win-sandbox-cache` (normally
  `C:\Users\Public\NostromaSandbox\nostroma-win-sandbox-cache`), with `node/` and `python/` and a
  `.nostroma-stage.json` marker in each. The copies are rebuilt when the installed Node or Python changes.
- **Size measured 2026-12-27 (Windows 10.0.26200, Node v26.13.0, Python 3.15.2):** 402.2 MB in 10,861 files:
  Node 112.7 MB (1,936 files), Python 289.5 MB (8,923 files), and the two markers.
- **Clear on demand:** in Windows, Settings → Storage shows **AppContainer toolchain cache** with its path, size and
  file count. **Check cache** reads it again; **Clear cache** asks for confirmation, then deletes it. The same action is
  available from `apps/host`: `npm run clear:win-sandbox-cache` (or `node scripts/clear-win-sandbox-cache.mjs`). Add
  `-- --status` to print path, size and file count without deleting. Both wait for staging locks, report when the cache
  is busy or a running command holds files, and leave the cache ready to rebuild on the next sandboxed command.
  Tests: `tests/storage-sandbox-cache.test.mjs` (card, confirmation, route and locales).
- **Manual deletion:** wait for running agent commands and jobs to finish, then run in PowerShell
  `Remove-Item -Recurse -Force "$env:PUBLIC\NostromaSandbox\nostroma-win-sandbox-cache"` (or
  `rmdir /s /q "%PUBLIC%\NostromaSandbox\nostroma-win-sandbox-cache"` in cmd). It is recreated on the next sandboxed
  command. Do not delete `%PUBLIC%\NostromaSandbox` itself while runs are active: its `.locked` marker and ACL stay;
  only the cache folder goes.
- **Separate mirrors and helper:** each run uses `%PUBLIC%\NostromaSandbox\run-*`, removed when the run ends; clearing
  the cache does not touch active mirrors. Helper scripts and locks live under `%TEMP%\nostroma-win-sandbox-helper`.

| File | Job |
| --- | --- |
| `harness-runtime.mjs` | locate the component, start/stop the process, scrub its environment, clean up a leftover process from a dead host |
| `gateway-client.mjs` | HTTP RPC plus the `remote.mux` WebSocket (`$events`, `session/follow`) |
| `profile.mjs` | generate the Harness profile: one route per ready local instance and per saved API connection; credential names only |
| `task-run.mjs` | a scheduled task as the agent |
| `events.mjs` | pure projection of Harness session events into the chat's NDJSON frames |
| `children.mjs` | pure projection of one helper agent's events into its row and its approval card |
| `preset.mjs` | the agent preset (which tools the chat has) |
| `gate-policy.mjs` | pure approval policy shared by the Harness gate plugin and the own loop: Manual/Plan decisions, look-only shell table, workspace scope |
| `redact.mjs` | secret-free text for logs, cards and pending reasons, shared by the own loop and the bridge; also redacts common secret value shapes through `secret-paths.mjs` |
| `secret-paths.mjs` | secret file rules shared by the file tools, shell tool and gate: `.env*` (except examples), private keys, keystores, credentials files and `.ssh`/`.aws`/cloud folders are refused in every mode; shell commands that name them (including joined string literals such as `'.e'+'nv'`) are refused before spawning |
| `own-shell-policy.mjs` | workspace shell boundary used by the own loop before a model-issued shell call: canonical project checks, direct scripts inside the folder, or read-only commands whose path operands stay inside the folder; everything else is denied. Tests: `tests/own-secrets.test.mjs` |
| `own-github.mjs` | the own loop's six native GitHub tools while GitHub is connected (`github_list_issues`, `github_get_issue`, `github_push_branch`, `github_get_pull_request`, `github_create_pull_request`, `github_comment_pull_request`): reads stay look-only; pushes, new pull requests and comments ask in Manual, with the branch, title or comment text. Uses the same saved token as the agent MCP server; tests: `tests/own-github.test.mjs` |
| `../github-pr-checklist.mjs`, `../github-pr-text.mjs` | CONTRIBUTING.md title/body checklist (area prefix, validation labels with real content, no placeholders) enforced before any pull request request by the own loop and the MCP server; plain-text view of a pull request with its reviews and comments. Tests: `tests/github-api.test.mjs`, `tests/own-github.test.mjs` |
| `eval-github.mjs` | local fake GitHub REST server for the `github-cycle` roadmap task: one pull request with a seeded review and inline comment, read tracking, comments and review replies persisted in `.github-state.json` inside the workspace. Tests: `tests/own-github.test.mjs`, `tests/own-coding-eval.test.mjs` |
| `hooks.mjs` | PreToolUse/PostToolUse hooks from `<dataDir>/agent/hooks.json` (command + args, or a shell string), JSON payload on stdin, matcher, timeout with process-tree kill; only Node and Python commands run, inside a disposable sandbox mirror with a clean environment, explicit hook env only, no `.env`, no host files outside the mirror and no network; shell strings and unsupported commands fail closed; `outputs` reports stdout, stderr, exit code and signal. PreToolUse fails closed, PostToolUse only reports |
| `own-anthropic.mjs` | Anthropic Messages adapter: converts the loop's OpenAI-shaped history to a separate `system` plus content blocks (`tool_use`/`tool_result`, base64 pictures), builds `/v1/messages` requests with `input_schema` tools and reads the SSE stream (text, thinking, tool calls, usage) |
| `own-turn-journal.mjs` | atomic per-chat turn journal under `<dataDir>/agent/own/turns`; supports resuming an interrupted turn without repeating side effects |
| `own-observability.mjs` | JSONL traces under `<dataDir>/agent/own/traces/<sessionId>.jsonl`: model, retry, tool and turn events with latency, tokens, retries and cost from configured prices (local = 0, no price = null) |
| `plugins/nostroma-gate.mjs` | the Manual-mode approval gate (a Harness plugin, loaded by path; it imports and re-exports `gate-policy.mjs`) |
| `plugins/nostroma-search.mjs`, `plugins/nostroma-models.mjs` | the app's web search registered with the Harness; helper agents on a named model |
| `plugins/nostroma-context.mjs`, `context-budget.mjs`, `context-fit.mjs` | measured context pressure, summaries that fit the window, the check before a message goes out |
| `agent-bridge.mjs` | the chat-to-session map, turns, approvals, Stop, status |

## Own loop: restore points, hooks, journal and traces

- **Restore points are fail-closed for edits (state-2):** before a `write` or `edit`, `prepareCheckpoint` (`server/checkpoints.mjs`) must succeed: a missing session, a file over 8 MB, more than 64 MB total, more than 2000 files, a symlink, an unreadable folder or a failed copy returns `{ ok: false, reason }`, the partial folder is removed, the tool is denied with `checkpoint_failed` and it never runs. Shell calls keep their best-effort `snapshotBeforeCall` snapshot. Points live under the chat's own session id in `<dataDir>/checkpoints`, then prune with the shared limit. `/api/checkpoints*` passes `[agent/sessions.json, agent/own/sessions.json]`, so own chats list and restore their points like Harness chats. Tests: `tests/own-checkpoints.test.mjs`.
- **Accept or reject a hunk (step 4 of the roadmap, no new switch):** `server/turn-hunks.mjs` diffs a turn's text files line by line (3 lines of context, blocks split at 6 unchanged lines, CRLF/LF, BOM and final newline kept, 8 MB per file and 64 MB per turn) and `applyAccepted` rebuilds the final text from the earlier text plus the kept blocks. `listTurnHunks` and `applyTurnHunks` (`server/checkpoints.mjs`) take the earlier state from the oldest restore point of each file and the current state from disk, recompute the diff on the server, refuse with 409 when a file changed after the view, make one undo copy first and write through a temporary file and rename. `GET /api/checkpoints/turn-hunks` and `POST /api/checkpoints/apply-hunks` serve the dialog; `TurnDiffDialog.tsx` opens from Review changes on a turn in Restore files. Binary, too large or uncopied files list the reason and cannot be split; an incomplete turn cannot be applied. Tests: `tests/turn-hunks.test.mjs`, `tests/checkpoint-hunks.test.mjs`, `tests/checkpoint-hunks-dialog.test.mjs`.
- **Helpers in worktrees (step 5 of the roadmap, switch `helperWorktrees` off by default):** `server/agent/own-worktrees.mjs` gives each own helper its own `git worktree` and branch (`nostroma/helper-…`) under `<dataDir>/agent/own/worktrees/<chat>/` with a `meta.json` per chat, never inside the project. It starts only inside a git repository with a clean main tree and at least one commit; with uncommitted changes, a missing commit or an existing folder or branch the helper does not start and says why. Outside git or with the switch off the helper works in the chat folder as before. The helper runs with its own folder as workspace (gate and restore points follow it); if the chat folder is inside a git repository, the main tree is the repository root. With the switch on and the chat folder in a git repository, only one helper runs at a time: a second `subagent` call while the first is active is refused with a message the model reads (end the turn and wait for the report), so the parent cannot pile up worktrees and run out of time before they report. The coding eval turns the switch on with `--helper-worktrees`. Diffs are read against the base commit with `diffFile` from `server/turn-hunks.mjs` (new and removed files included, 8 MB per file, 64 MB total, binary files carry a reason). `GET /api/checkpoints/helper-diffs` lists each helper's diff; `POST /api/checkpoints/apply-helper-diff` copies the chosen helper's files into the main tree through `applyFileChanges` in `server/checkpoints.mjs` (one undo copy first, 409 when the main tree changed since the helper started) and removes the chosen worktree when its branch has no commits of its own; `POST /api/checkpoints/remove-helper-worktree` removes a worktree only after `force` when it still has changes, and a branch with commits is kept. Deleting a chat removes its clean worktrees. `HelperDiffDialog.tsx` opens from Chat options → Helper changes and shows each helper's diff, Keep with Undo in the notice, and Remove worktree with a confirmation. Switch in Settings → Tools (`tools-settings.mjs`), texts in nine languages, guide row in nine languages. Edits a helper makes in its own worktree do not mark the parent turn as having an unverified code edit to check or roll back. Restore points made inside a helper worktree (`<dataDir>/agent/own/worktrees/`) never join the parent turn, so a parent rollback leaves the helper's worktree change untouched. `git worktree list [--porcelain]` is allowed as a read-only look command; `add`, `move`, `remove`, `prune`, `lock` and `unlock` stay refused. In the kernel bubblewrap sandbox, look commands, project checks and direct scripts mount a staged read-only git metadata view with a sanitized config (no remotes, submodules, url/credential/http keys, includes or aliases; hooks and secrets stay out), for a main repository and for a linked worktree (`.git` file with gitdir and common dir), so `git status`, `git branch`, `git log`, `git diff`, `git show` and `git worktree list` work inside checks too. Without a kernel sandbox (Windows AppContainer mirror) the workspace has no `.git` view. Tests: `tests/own-worktrees.test.mjs`, `tests/own-helpers.test.mjs`, `tests/helper-diffs-route.test.mjs`, `tests/helper-diff-dialog.test.mjs`, `tests/own-sandbox-kernel.test.mjs`, `tests/gate-policy.test.mjs`, `tests/own-verify.test.mjs`.
- **Hooks are policy and observation (sec-3):** `<dataDir>/agent/hooks.json` is re-read on every call. Payload on stdin: `{ event, tool: { name, args, callId }, sessionId, chatId, workspace, mode, result? }`. PreToolUse exits non-zero to block with its stderr/stdout as the reason; a broken config, missing command or timeout also blocks (fail closed). PostToolUse gets the tool result and never changes it. Each hook runs in a disposable sandbox mirror with a clean environment: inherited secrets and `.env` are absent, the workspace's other files and host paths outside the mirror are not readable, the network is blocked, and only explicit `env` entries are added. Only Node/Python commands with arguments inside the workspace are accepted; scripts outside the workspace are staged inside the mirror and shell strings or other commands fail closed. A timeout kills the whole tree (the inner process group through `timeout(1)` in the kernel sandbox, with a host kill and per-run token cleanup fallback). `outputs` reports stdout, stderr, exit code and signal; helpers through `own-helpers.mjs` use the same hooks and restore points. Tests: `tests/own-hooks.test.mjs`.
- **Compaction keeps critical constraints verbatim:** `own-compaction.mjs` always puts a `Critical constraints (verbatim):` block at the top of the summary, both for the model summary and the deterministic fallback (`- (none stated in the earlier messages)` when there are none). Constraint sentences in English, Spanish, French, German, Italian, Portuguese and Russian are copied word for word, duplicates are stored once, the block stops at 3000 characters and the fallback stays under 6000; `own-fit.mjs` (`summarizeOwnHistory`) applies the same block and cap. Tests: `tests/own-compaction.test.mjs`, `tests/own-message-fit.test.mjs`.
- **Anthropic Messages connections:** saved connections with protocol `anthropic` are listed by `listOwnRoutes` and resolved by `resolveOwnRoute` as API routes. `own-anthropic.mjs` sends `system` separately, converts assistant `tool_calls` to `tool_use` blocks and tool results to `tool_result` user blocks (with `is_error` for failed results), sends base64 pictures only to vision models, and uses `POST <baseUrl>/v1/messages` (`/messages` when the base ends in `/v1`) with `x-api-key` and `anthropic-version: 2023-06-01`. The SSE reader returns the same result shape as the OpenAI client (text, thinking, tool calls, usage, finish reason); HTTP errors keep status and `retry-after`. Tests: `tests/own-anthropic.test.mjs`, `tests/own-provider-contract.test.mjs`, `tests/own-loop.test.mjs`.
- **AppContainer and Node pipes:** no official Node release includes libuv 1.53 yet. `appContainerNodeOptions` in `own-win-appcontainer.mjs` therefore always adds `--test-isolation=none` (or the older spelling the runtime supports) to `NODE_OPTIONS`, so `node --test` stays in one process inside AppContainer; other commands ignore it. Tests: `tests/own-sandbox.test.mjs`.
- **Turn journal and resume (state-1):** `own-turn-journal.mjs` saves the messages and the tool round in flight; each result is written under its call id. `resumeInterrupted()` (called by the bridge when the host starts and on a 5 s retry until a model route is ready) resumes turns marked `running`; a call without a saved result gets an `interrupted` tool result instead of running twice, and the final answer is saved to the chat through `onResume`. Tests: `tests/own-turn-journal.test.mjs` (includes a real SIGKILL of a child host mid-tool).
- **Observability (obs-1):** `own-observability.mjs` appends a JSONL event per model request (`model`), retry (`retry`, with delay and code), tool card (`tool`) and turn end (`turn`) to `<dataDir>/agent/own/traces/<sessionId>.jsonl`. Prices come from `pricing: { inputPerM, outputPerM }` on the connection/model or the runtime's optional `prices` table keyed by model id or route; local models report 0, missing prices null. The `done` frame adds `retries` and `costUsd`. Helper runs record the same events with `helper: true`, `helperId`, `agentName`, tool `exitCode` and per-call latency. Tests: `tests/own-observability.test.mjs`, `tests/own-helpers.test.mjs`.
- **Secret files (sec-1):** `own-tools-fs.mjs` refuses read/write/edit of secret paths with `secret_blocked` and filters them out of glob/grep; `own-tools-shell.mjs` refuses commands that name them before starting a shell, including concatenated literals; `gate-policy.mjs` (`hardFloorDecision`) denies them in every mode, including Bypass and Plan. The own loop also applies `workspaceShellPolicy` to every shell call, including helper calls, so a command that reads outside the workspace or uses arbitrary inline code is denied before execution. A direct script written or edited in the turn is refused, and a canonical project check is refused when the turn changed `package.json`, check config, test files or the script the check runs. Tests: `tests/own-secrets.test.mjs`.
- **Editor diagnostics (step 1 of the roadmap, opt-in):** with Settings -> Tools -> Editor diagnostics on (`lspDiagnostics`, off by default), `own-lsp.mjs` asks the project's language server for errors and warnings of the files a round changed with `write` or `edit`, and every query runs in a read-only sandbox with a 15 s limit. TypeScript and JavaScript use the project's TypeScript language service (the project's `node_modules/typescript`, else the app's package) in a short-lived Node process under Node's permission sandbox (`--permission` with read-only paths, no write permission, no child processes, no addons; with no network on Node 25+, else the read-only kernel sandbox when Node cannot gate the network). Python uses `pylsp` or `pyright` inside the read-only kernel sandbox (bubblewrap on Linux, WSL2 + bubblewrap on Windows): `pylsp` over LSP stdio, `pyright` CLI `--outputjson`, found inside the sandbox in a Linux project `.venv`, `node_modules/pyright`, or `pylsp`/`pyright` on the Linux side; `pylsp` needs its lint plugins such as `pyflakes` and `pycodestyle` to report errors. The sandbox reads a disposable mirror without secret files, `.git` or `node_modules`, mounted read-only in the kernel sandbox, with no network, no capabilities and a private `/tmp`; the real workspace is never mounted and the process cannot write the mirror or the project. On native Windows without WSL2 + bubblewrap, Python uses a read-only AppContainer mirror when AppContainer is available (`prepareReadOnlyAppContainerSandbox` in `own-sandbox.mjs`, `own-win-appcontainer.mjs`, `own-lsp-py-worker.py`): the mirror excludes secret files, `.git`, `node_modules` and `.venv` and is granted read-only to the container, the network is absent, and a Job Object kills the tree. The worker uses the staged Windows Python; a project `.venv\Lib\site-packages` is granted read-only through NTFS inheritance and mapped to a temporary subst drive as `PYTHONPATH`, and a project `node_modules\pyright` is granted read-only and mapped to a subst drive. `own-lsp-appcontainer-preload.cjs` makes Node's `child_process.execFileSync` use private temp files instead of AppContainer-denied named pipes, so pyright can ask Python for its search paths; `pylsp` talks LSP over Python's anonymous pipes. Without a read-only sandbox (for example native Windows without WSL2 + bubblewrap or AppContainer for Python, or Node before v25 without the kernel sandbox for TypeScript), with no language server or with no changed source file, the query reports `ran: false` with a reason and the turn goes on without blocking; no query runs unsandboxed. The bounded summary (20 lines, 2,000 characters) goes to the model in the next round, with an `lsp` card, gate, hooks and trace. The coding eval turns it on with `--lsp-diagnostics` and reports `lspChecks`, `lspErrors` and `lspDurationMs`; the eval stages the app's TypeScript package in the `type-error` and `silent-type-error` workspaces (`packages` in `copyTaskFixture`) so the sandboxed project check and the agent's own check find `tsc`. `silent-type-error` has a behavior test (`npm test`) that passes after the behavior fix while a TS2345 error remains; `--lsp-diagnostics` catches it after the edit. Tests: `tests/own-lsp.test.mjs`, `tests/own-coding-eval.test.mjs`, `tests/own-sandbox-kernel.test.mjs`.
- **GitHub cycle (step 2 of the roadmap):** the own loop offers six native GitHub tools while GitHub is connected (`github_list_issues`, `github_get_issue`, `github_push_branch`, `github_get_pull_request`, `github_create_pull_request`, `github_comment_pull_request`), with the same names and saved token as the agent MCP server (`agent-bridge.mjs` passes `github` and `workspaces` to `createOwnRuntime`). `github_get_pull_request` reads the pull request with its reviews, conversation comments and inline review comments; `github_comment_pull_request` comments or replies to a review comment (`reply_to`). `github_create_pull_request` refuses a title without its area or a body without the CONTRIBUTING.md validation template before any request, for both the own loop and the MCP server. Reads stay look-only in Plan and Manual; pushes, new pull requests and comments ask in Manual with the branch, title or comment text. No new switch. The `github-cycle` task in the `roadmap` suite uses a local fake GitHub REST server (`apiBase`) to open a pull request from `fix/greet`, read its seeded review and answer it, then checks the result with `node test/verify.mjs`. Tests: `tests/own-github.test.mjs`, `tests/github-api.test.mjs`, `tests/agent-mcp-tools.test.mjs`, `tests/own-coding-eval.test.mjs`.
- **Automatic visual check (step 3 of the roadmap, opt-in):** with Settings -> Tools -> Automatic visual check on (`visualCheck`, off by default), `own-visual.mjs` takes a before and an after picture of a UI change in the controlled browser, headless, with a 15 s limit. Before the first `write` or `edit` of a UI file (`.css`, `.scss`, `.sass`, `.less`, `.html`, `.htm`, `.tsx`, `.jsx`, `.vue`, `.svelte`, `.svg`) in a turn, the loop takes one `before` picture; when the turn closes after a UI edit, it takes one `after` picture. A capture opens the project's local `index.html` at the workspace root in the browser (it uses `browserPath`/`browserCli` even when the browser tool is off; the isolated headless capture server gets `--allow-unrestricted-file-access` so Playwright MCP can open the local `file://` page, and `--output-dir` pointing to the turn folder so Playwright's own output stays there too, while the browser tool keeps Playwright's default restriction and output folder) and saves a PNG under `<dataDir>/agent/own/visual/<chat>/turn-<n>/{before,after}.png`, never in the user's project. Both go through the same gate, hooks and trace as the other automatic checks and show as `visual` cards (`visualSide`, `visualRan`, `visualReason`, `visualFile`, `visualBytes`, `visualDurationMs`); a missing browser, missing tool server, missing page, browser error or timeout comes back as `ran: false` with a plain reason, the turn goes on, and the `own-visual-capture` notice says which picture is missing and why. With the switch off no picture is taken and no card or notice is added. The coding eval turns it on with `--visual-check` and counts `visualCaptures`, `visualBefore`, `visualAfter` and `visualDurationMs` per task and per run; in the `visual-capture` task the fixed check accepts the turn's automatic captures through `NOSTROMA_EVAL_VISUAL` (real browser PNGs, with the PNG signature and different bytes) or the project's `captures/` files; the evaluation sets that variable on its final check (empty when the turn took no pictures), while a check run inside the turn checks the contrast only, so the automatic after capture at close can satisfy the final check. Limits: v1 only captures an `index.html` at the project root (a dev server or another page is not captured), and it does not judge whether the design looks good. Tests: `tests/own-visual.test.mjs`, `tests/own-coding-eval.test.mjs`.
- **Verified closeout and plans:** `checksAfterEdit` is on by default (`tools-settings.mjs`); a code edit needs a fresh `exitCode === 0` check, and after two nudges the turn ends with `finishReason: 'verification-blocked'`. Tool traces include `exitCode`. Planning turns persist and emit `plan` (shared `PlanStore` at `<dataDir>/agent/plans.json`); running a plan emits `plan-step` and updates step states. The automatic check after an edit runs only after code edits (`isCodePath`: docs, images, archives and lockfiles do not trigger it). Tests: `tests/own-verify.test.mjs`, `tests/own-plan.test.mjs`, `tests/settings-tools-checks.test.mjs`.

## Frames sent on `/api/chat/stream` for an agent turn

`queued`, `start` (`agent:true`), `reasoning`, `delta`, `agent-tool` (upserts a tool card by call id with
`running | proposed | done | denied | error`), `done` (usage, `finishReason`, `cancelled`), `error`, and `notice`
(why a chat is not using the agent). The chat UI renders them with its existing components.

## Events sent on `/api/events`

`/api/events` is the host's event stream (SSE). The page listens for `monitor`, `engine`, `engine-install`, `models`,
`native`, `image-models`, `runtime`, `providers`, `serving`, `download`, `log`, `setup`, `skills`, `task`, `goal`,
`timeskip`, `plan`, `queue`, `chats` and `turn`.

`turn` says which chats are answering, so another window does not have to ask:

```
event: turn
data: {"chatId":"<chat id>","state":"running"}
```

- `chatId`: the chat, with the same id the chat routes use.
- `state`: `running` when the request is accepted, `ended` when it dies.
- `startedAt`: milliseconds since the epoch, the moment the turn was born. It is in the `running` frames and in each record
  of `GET /api/chat/active`, so a window that opens in the middle of a turn can say how long that turn has been running.
- `running` is sent as soon as a turn is accepted, before the assistant or the model is started, because that start can
  take seconds and another window should not wait for it. It is sent once more when the turn is born (`c.turn = turn`),
  so a page that opened in between learns it too; a page ignores a state it already has.
- A start that fails before the turn is born sends `ended` with no birth, so no window keeps a mark for a turn that never
  ran. Sent from `agent-bridge.mjs`: in `runTurn` (accepted, and the `ended` of a failed start), right after
  `c.turn = turn` (born), and right after `c.turn = null` in `finishTurn` (ended). `index.mjs` hands that callback to the
  bridge as `onTurn: (chatId, state) => hub.send('turn', { chatId, state })`.
- Once a turn is born, every way it can end goes through `finishTurn`: an answer that finished, a Stop, a failure, a
  context cut, or a turn the page walked away from. So after the birth's `running` there is exactly one `ended`, and it
  is sent after the chat's last frame of that turn. A start that never gave birth has its own single `ended`.
- It is per change, not the whole list: `GET /api/chat/active` still answers the records on demand
  (`{turns: [...], turnEvents: true}`), and the page reads it when it opens, when the window comes back and after the
  stream reconnects — the moments frames can be missed. A frame that repeats a state the page already has changes
  nothing.
- `turnEvents: true` is the host saying it sends this event. A host older than the event answers `{turns: [...]}` with no
  flag; a page that reads that asks again on a slow timer (5 s, only while the window is visible), so a turn started in
  another window still shows while it runs. A host that sends the event is never asked on a timer.

## Routes

- `GET /api/agent/status`: component, routes, active turns, pending approvals (no tokens, no keys)
- `POST /api/chat/approval {sessionId, toolId, decision: approve|deny}`
- `POST /api/chat/stop {sessionId}`: cancels that chat's Harness session and answers once the turn has ended
- `GET /api/agent/pending?chatId=`
- Paired phone bridge (`/remote/agent/*`, token-protected): `POST /remote/agent/turn` streams the same frames for a phone chat through the agent, `POST /remote/agent/approve {chatId, callId, decision}` answers an approval, and `POST /remote/agent/stop {chatId}` stops the chat's turn.

## Behaviour worth knowing

- **Stop is per chat.** `session/cancel` is only an admission; the bridge waits for the durable `turn/end`. Stop before the
  prompt reached the Harness cancels the start. The process is never killed to implement Stop.
- **A closed tab is not Stop.** The turn keeps running; an approval it needs stays pending until someone answers.
- **Resume.** The chat id maps to a Harness session id (`<data>/agent/sessions.json`). Reopening prompts that session; the
  Harness resumes it from its own record, so nothing is replayed. (`session/create` with a started id returns a new
  session, so it is never used for resume.)
- **Models.** Each chat sends its choice; the bridge calls `session/selectModel` for that route before the prompt. A route
  that is gone is a typed `model-unavailable` error, never another model. Keys travel as environment variables named by
  `apiKeyEnv`; the agent's shell does not inherit them, and logs are redacted.
- **No answerer, no hang.** The agent's own questions (`ask_user_question`) are declared unanswerable until the app has a
  surface for them.
- **Fallback.** When the Harness is selected and the component is missing, the host says so (`/api/agent/status`, a `notice` frame) and the chat runs on the
  direct path with the model the user picked. Under the default own loop no Harness process is started.

## Modes (the Mode menu)

The chat's Mode menu is real Harness behaviour. Each turn the page sends the chat's mode (`mode` in the `/api/chat/stream` body); before the prompt reaches the Harness the bridge puts that chat's session into the matching permission preset with the Harness's own `/permission` command (`commands/execute`), reads the `permissions` projection back, and refuses to start the turn (typed error `mode-unavailable`) if it does not match. The preset table is ours (profile entry `permission`).

| Menu | Preset | Sandbox | Approval | What it means |
| --- | --- | --- | --- | --- |
| Manual (default) | `nostroma-manual` | open (`danger-full-access`) | `ask` | The Nostroma gate (`plugins/nostroma-gate.mjs`) asks BEFORE any change runs: one Approve/Deny card, nothing has happened when it appears, no blocked attempt, no sandbox or PowerShell error. Reads and read-only commands run without a question; anything the gate cannot prove read-only asks. |
| Plan | `nostroma-plan` | `read-only` | `never` | Nothing can change. A request is rejected without asking anyone, so no Approve card is shown; the card ends "Not allowed in this mode". |
| Bypass | `nostroma-bypass` | `danger-full-access` | `never` | Full access without prompts, as before. |

- Manual relies on the gate, so a Manual turn does not start unless the bridge has confirmed the gate is loaded (`/nostroma-gate` command): without it Manual would be an open sandbox that nobody asks about.
- The gate listens to `tools/pre-execute` (the seam the Harness's own Auto-review layer uses) and returns an `ask` decision; the Harness's approval service then asks, runs the tool only after `allowed-once`, and records the answer. Read-only tools and a short allowlist of look-only shell commands (Get-ChildItem, git status, ...) run unasked, each only with the options listed for it in `gate-policy.mjs` (an unknown option, or one that writes, runs a program, sets something or never ends, asks); MCP and unknown tools ask.
- Web search and web pages (`web_search`, `web_fetch`) ask once per chat in Manual, not once per call. The gate asks through the approval service itself (`webDecision`: "The assistant wants to search the web for: ... Search words go to <service>." / "... open the web page ..."), remembers a yes for the chat (a helper agent shares its chat's answer, and two searches started together share one card), and on a no gives the model `WEB_REFUSAL` ("The person did not allow web access ... Go on without it and say so."). Plan and Bypass are unchanged. Settings -> Tools has a switch, "Let the assistant search the web without asking" (off by default, `webWithoutAsking` in `tools-settings.mjs`, passed to the gate as `config.web.skipAsk`), that skips the question in Manual. A scheduled task has nobody at the card, so its web call is answered no unless that switch is on. Tests: `tests/web-ask.test.mjs`.
- The mode is read once per turn; an unknown or missing value is Manual.

## Tools

`preset.mjs` is the agent preset: the Harness `standard` preset minus the scheduler (Tasks is the only one), the agent's own question tool (no place to answer) and the Harness's plan mode. `tests/agent-tools.test.mjs` compares the list with the pinned Harness's own file, so a Harness update that adds or renames a plugin fails a test instead of silently dropping a tool.

### Settings -> Tools

What the person chose is saved by `tools-settings.mjs` (inside the host's settings file) and shown by `src/components/SettingsTools.tsx` (`GET/PUT /api/agent/tools`, `POST/PATCH/DELETE /api/agent/tools/custom[/id]`). A change reaches the agent from the next message: the profile carries a `toolsSignature`, and the bridge restarts the Harness (after the running turns end) when it differs.

- Tool groups (`tools-catalog.mjs`): each is one switch in plain words and is one or more preset plugins (`withoutDisabled`); `fetch` and `search` are the two halves of the Harness's `tool-web` (both off drops it). Goals off: `/goal` answers that goals are turned off.
- Web search needs no account. The default is DuckDuckGo's HTML result page (`../web-search-ddg.mjs`), with Bing's plain result page (`../web-search-bing.mjs`) as the second source. Manners, because DuckDuckGo refuses a program that asks fast: a browser User-Agent and the page's own request shape (Referer, Origin, Sec-Fetch-*), one request at a time per source, 2.5 to 4 s apart (random), at most 8 a minute, a 30 minute session cache per question, a cooldown after a refusal that doubles (1, 2, 4 ... 10 minutes, `Retry-After` honoured) during which that source gets no request, no lite-page follow-up after a refusal, one retry for a timeout or a 5xx, a 15 s limit. When every source refuses, the tool answers one plain sentence (`LIMITED_SENTENCE`: "Web search is limited right now. Try again in a minute, or add a search key (Exa, Perplexity or DeepSeek) in Settings -> Tools -> Web search.") plus an instruction to the model not to retry; the turn guard in `agent-bridge.mjs` (see Turn guard) stops a model that retries anyway. **The results come from DuckDuckGo or Bing**; they are not ranked or filtered here. The person may switch to Exa, Perplexity or DeepSeek with their own key (`../web-search-keyed.mjs`; DeepSeek uses the Harness's own provider): the key is saved in the settings file, reaches the agent only as the environment variable `NOSTROMA_SEARCH_KEY`, never the profile file and never the screen (it only learns `keySet`). A keyed service without its key falls back to DuckDuckGo. The profile pins `web.searchProvider` to the chosen id so two usable backends cannot make the choice ambiguous.
- The browser: Playwright's MCP server (`@playwright/mcp`, staged in its own `resources/browser-mcp` folder by `apps/desktop/scripts/stage-browser.mjs`, which `stage-harness.mjs` also runs, so it works without the Harness) on the person's own Chrome, Edge or Chromium (`browser-probe.mjs`), `--isolated` so it never sees their profile. Tools appear as `mcp__browser__browser_*`. In Manual, opening a page, clicking, typing, uploading, running a script in the page and closing tabs ask (plain reasons: "Open the web page ...", "Click on the page: ..."); looking (snapshot, screenshot, console, network, waiting, listing tabs) does not. Plan refuses every connected tool. The screen says plainly when no browser, or no tool server, is found.
- The person's own tools: `instructions` (the tool returns their text; look-only, never asks), `command` (runs their command with the assistant's text in the `NOSTROMA_INPUT` environment variable, never spliced into the command line; asks in Manual, refused in Plan) and `server` (a web address or a program, added as `mcp__custom-<name>__*`; asks in Manual). Instruction and command tools are served by `custom-tools-mcp.mjs` (stdio MCP) from a JSON file the settings module rewrites on every change, so a switch in Settings is seen without a restart.
- `gate-policy.mjs` implements the Manual/Plan rules above (`planDecision`, `browserDecision`, the look-only instruction server); `plugins/nostroma-gate.mjs` adds the Harness approvals, snapshots, helpers and web handling and re-exports the shared decisions.

## Helper agents (subagents)

- A Harness `subagent/catalog` event on the chat's session creates a row; `children.mjs` folds the helper's `session/follow` (address `{kind:'subagent', parentSessionId, childSessionId}`) into `{type:'agent', agent:{id,name,description,status,durationMs,tokens,updatedAt}}`, the shape the Subagents popover already reads. The delegation tools have no card.
- A helper's request for approval is the same card (state `proposed`, id `<helper session>:<call>`), answered with the same `/api/chat/approval`; a chat can only answer its own helpers.
- The run (the chat's one NDJSON response) stays open until the parent is idle, every helper has finished and reported back, and no armed goal is waiting; `done` is sent then.
- Stop: pauses an active goal, interrupts every helper (`subagents/interruptByParent`; `session/cancel` on a helper session is refused by the Harness), cancels the parent, waits; a report that would wake the parent afterwards is cancelled too.
- The number of helpers at once is the engine's request slots, with a floor of 4 for a local model and 8 for an API model (`maxActiveSubagents` in the profile). The Harness refuses more with a message the model reads.
- Own helpers (`own-helpers.mjs`) retry model calls with backoff, compact their history at the fit threshold, steer or stop repeated tool calls with `LoopGuard`, deny edits whose restore point cannot be made (`checkpoint_failed`), and record `model`, `retry`, `tool` and `turn` traces with tokens, latency, cost and exit code. Tests: `tests/own-helpers.test.mjs`.

## /goal

`/goal` typed in a chat goes to `bridge.goalCommand`: nothing = show the goal, `clear`, `pause`, `resume`, `edit <text>`, `complete`, anything else = a new goal (one unfinished goal at a time). Create/resume use the Harness goal Remotes (`goals/create|get|resume|pause|edit|clear|complete`); the Harness's goal driver runs the rounds and they stream into the chat ("Working on the goal…", with no step counter); the run ends when the goal stops (complete, paused, blocked, round limit - the default cap is the Harness's 256, a run with `maxRounds` is capped) and says how in plain words. After a restart an active goal stays disarmed until `/goal resume`.

## Thinking and the output budget

The Harness staging script (`apps/desktop/scripts/stage-harness.mjs`) applies Nostroma's guarded pi-ai 1.1.0 patch to its staged copy
(`harness-budget.mjs`, #3684): below 64K the context safety room is at most `min(4096, floor(contextWindow / 16))` and never more
than half the estimated remaining room, so an 8K window keeps output room after a tool result instead of ending with a one-token
cap. The caller's output cap and the one-token floor remain; windows of 64K or more keep the previous calculation. `BUNDLE.json.patches`
records the patch identity, the dependency version and the before/after SHA-256. Unknown dependency bytes stop staging for review.
Source and already-installed Harness copies are not changed.

- A local route is reasoning-capable (`reasoning: true`) with `compat.thinkingFormat: 'chat-template'`: the request carries `chat_template_kwargs {enable_thinking, reasoning_effort}`, which the Nostroma server reads (a top-level `enable_thinking` is ignored by it, which is why pi-ai's `qwen` format left the model thinking). The chat's Reasoning menu travels as `thinking` in the stream body; the bridge sends it with `session/selectModel` (`reasoningEffort`) whenever the model or the level changed; a level a route does not have is dropped (never an error). API routes keep the provider default (the menu is disabled for them in the UI).
- `localOutputBudget(context)` is 30 percent of the window, at least 4096 and at most 32768 (9,830 tokens at 32K, 19,660 at 64K). The Harness's automatic compaction reads it as the room a reply reserves (the request header), and it is NOT the ceiling of a request: `plugins/nostroma-context.mjs` raises what the adapter sends to half the window, at most 64K tokens (`reply-cut.mjs` `replyCap`; pi-ai clamps it to the window minus the prompt), because a thinking model that writes a whole file in one call was cut inside the call at 19,660 and lost it (AGENT-LOST). A reply that is cut anyway is announced in the chat, the agent is asked to go on in smaller pieces (twice at most), and the file being written is streamed to the page as `agent-tool-draft` frames (name, size, lines, tail of the text). App-loaded models get `fit_max_tokens: true` so the engine clamps instead of answering 400. Sampling is not set here: the Harness sends none, so the server's own defaults apply.

## Tasks

`task-run.mjs` runs a scheduled task as the agent: a Harness session of its own (`task:<id>`, dropped after every run), the task's mode (`plan` default, `manual`, `bypass`), and a result built by `../task-report.mjs`. Nobody is at the screen: an approval request is answered "no" at once and reported ("Nothing was changed"). `server/tasks.mjs` stays the only scheduler; it sends a `task` event when a run ends (the page shows a toast).

## Plain words

Failures the person sees are plain sentences with a next step (`AgentUnavailable.message`); the technical text is in `.details` / the `details` field of error and notice frames, and in `/api/agent/status` `detail`. A failed tool's card result is a plain sentence followed by "Details: <original text>".

## Tests

`tests/agent-events.test.mjs` (pure), `tests/agent-tools-settings.test.mjs` (Settings -> Tools, web search, the browser and the person's own tools; the Harness-backed ones need NOSTROMA_HARNESS_DIR and the browser one also Chrome or Edge), `tests/own-sandbox-windows.test.mjs` (real AppContainer runs and the toolchain cache info/clear), `tests/agent-bridge.test.mjs`, `tests/agent-modes.test.mjs` and `tests/agent-host.test.mjs` (need a built Harness:
`NOSTROMA_HARNESS_DIR=<checkout>`, otherwise they skip and say so). The model in those tests is `tests/helpers/scripted-worker.mjs`.
`scripts/agent-flow.mjs` drives the real app in Chrome and takes screenshots.

The editor diagnostics tests in `tests/own-lsp.test.mjs` include real-`pyright` checks that are skipped when no real `pyright` is installed. They use `apps/host/node_modules/pyright` (the npm devDependency) or a folder named by `NOSTROMA_TEST_PYRIGHT` (a real `pyright` installed for the Linux sandbox on its PATH or as a Python module is used too); run `cd apps/host && node --test --test-name-pattern "real pyright" tests/own-lsp.test.mjs` (or `node --test tests/own-lsp.test.mjs` for the whole file). The kernel check also needs the read-only kernel sandbox (bubblewrap on Linux, WSL2 + bubblewrap on Windows); the AppContainer check needs Windows AppContainer and a Windows Python.

On Windows without WSL2 + bubblewrap, `tests/own-lsp.test.mjs` also runs four AppContainer tests (a project `.venv` with a `pylsp` module stub, a project `node_modules/pyright` stub, real `pyright` when installed, and the no-server report) when AppContainer and a Windows Python are available; force them with `cd apps/host && node --test --test-name-pattern "Windows AppContainer" tests/own-lsp.test.mjs`. Real servers were checked on this machine with a temporary Windows `.venv` (`python-lsp-server` 1.15.0 + `pyflakes` 4.1.0 + `pycodestyle` 2.15.0, and `pyright` 1.1.414 pip) and a real npm `pyright` 1.1.414 in `node_modules/pyright`: each reported 1 error before the fix and 0 after it inside AppContainer (`win-appcontainer`). The worker needs a Windows Python on `PATH` (staged into the AppContainer cache) and uses the project `.venv` site-packages with that staged interpreter, so compiled packages must match its Python version.

## Helper agents on a named model (`plugins/nostroma-models.mjs`, `model-routes.mjs`)

The Harness's `subagent` tool takes an exact `provider` route key and model id. The profile enables the Harness's `subagent-model-selection-settings` with every route the app can reach (local instances and saved API models), and the `nostroma-models` plugin wraps the two tool definitions the Harness registers for each chat (`subagent`, `list_subagent_models`) in place:

- the model is found from its id, `provider/id`, the name in the model picker, `connection name`, or "local" (any letters). A close guess is not started: the tool answers "Did you mean ...?" and nothing runs until the call is made again with that model. Several fits are listed; nothing fitting lists the models that can be used and says they can be added in Models.
- the tool's own text says when to use it ("ask a subagent", "ask model X"), not to look for the model with shell commands, and not to wait with sleep. The system prompt (`preset.mjs`) says the same, so it reaches every model, local or hosted.
- `list_subagent_models` lists the models by the names the person knows.

If a Harness update renames those tools the wrapping does nothing and `tests/agent-subagent-models.test.mjs` (real Harness) fails.

## Reasoning for API models

A model on OpenRouter whose model list names `reasoning` in `supported_parameters` gets `reasoning: true` and the efforts `{off: none, low, medium, high, max: xhigh}` and the `openrouter` thinking format, so the Reasoning menu works and the choice reaches OpenRouter as `reasoning: { effort }`. Other API models keep the provider's own default (the menu stays greyed).

## Pictures

Pictures are on by default for every model that can read them: an API model reads them unless the person switched it off (Settings > Models > "Read pictures with this model") or its server says it cannot; a local model reads them when it was loaded with Read pictures (on by default). `src/lib/pictures.ts` is the one answer used by the composer and by Send; the agent route declares image input from the same flag.

## Turn guard (`turn-guard.mjs`)

A turn that keeps failing the same way is stopped by the app, never left to the model.

- **Counted, from what the turn shows:** web searches that failed in a row (3), searches in one turn (10 in a plan turn, 25 otherwise), a plan turn that starts its numbered list from `1.` again (4 times), and a context of 93% or more (the Harness's own compaction did not keep up).
- **Stopped the way Stop stops** (`session/cancel`, helpers first) but ended as a normal turn (`done`, not cancelled, no error card), so the plan the model had written is still proposed. The plan card carries the reason (`plan.caution`); any other turn ends with one `delta` frame that has `own: true` and `key` (the English sentence, translated by the page; `GUARD_NOTES` are in the interface catalog in all eight languages). Each sentence says what happened and gives one next step.
- **Compaction:** after a guard stop (and after a turn the model server refused because the context was full) the bridge asks the Harness for `/compact` on that session, so the next message has room. Best effort and logged.
- **Never silent:** a turn that ends (`completed` or `max-tokens`) with no answer text gets "I ran out of room in this chat..." when the last request used 85% of the window or more, otherwise "I stopped without writing an answer..." (not when tool cards were shown, not after Stop, not after an error, which says why by itself). Goal runs have their own ending lines and are not guarded.
- Tests: `tests/agent-turn-guard.test.mjs` (counting, always; end to end with the real Harness, the scripted model's `searchloop` and `bloat` scripts and `searchMock: 'limited'` on the bridge, which runs the real search code on a pretend web that refuses, no network).

## Context: measured pressure, summaries that fit, the check before a message goes out

- **`plugins/nostroma-context.mjs`** (inserted by the profile, like the gate) wraps `tokenMeter.measure` and `llm.stream` in place, once each. Pressure = the last prompt size the model server reported for an answer, plus what changed since priced at the density that measurement showed (`context-budget.mjs`: `pressureNow`, `densityOf`); never lower than the Harness's own price. Node prices are scaled the same way, so the retained tail is in real tokens. A summary request (`purpose: 'compaction'`) that would not fit the window is asked for in pieces: a message bigger than a piece is cut for the request only, each piece builds on the summary before it, a piece the server refuses is halved and tried again. `/nostroma-context` (a Harness command, like `/nostroma-gate`) answers `{tokens, window}` for a session so the host can tell the person true figures.
- **`context-fit.mjs`**: before a message is sent the model server counts it (`POST /v1/messages/count_tokens`, its own tokenizer). `decideFit`: send; summarise first and then send (the message fits an otherwise empty chat); or never fits. The last one is not sent: the error frame has `code: 'CONTEXT_MESSAGE_TOO_LARGE'` and the page offers "Attach as a file" (`oversize.mjs`, `/api/chat/oversize`: the text is saved in the chat's folder, the assistant reads it in parts) or "Send a shortened preview". An engine that cannot count lets the message through; the Harness's own compact-and-retry is the net.
- **`/compact`** is handled by the host (`compactCommand`): the Harness's `/compact`, then a plain line with the measured figures ("The chat was 90% full and is now 38% full"), or "nothing older to summarize" when the newest message is what fills the chat.
- **Visible:** `compaction/start` shows "Summarizing earlier messages..." in the status line; `compaction/end` adds one plain line to the reply. The projector also sends a `context` frame after every model request, so the meter follows the running turn.
- **A refusal that is left** (`CONTEXT_WINDOW_EXCEEDED`) is a plain sentence with the engine's text under Details and the buttons "Summarize and continue" and "Start a new chat". "Try sending the message again" is for other errors only.
- Tests: `tests/agent-context.test.mjs` (arithmetic; the real Harness against the scripted worker with `window`, `charsPerToken` and `noCount`), `tests/oversize.test.mjs`, `tests/context-ui.test.mjs`. The run against a real engine is `scripts/context-e2e.mjs`.

## History / older measurements

- **Search refusals (2026-10):** on a real box two DuckDuckGo searches in 1.2 s answered, the third got HTTP 202, and every DuckDuckGo page refused for many minutes.
  The pacing, cooldown and cache rules above come from that test.
- **Search-heavy `/plan` (2026-10):** every web search was refused, the model searched again and rewrote its plan after each one until the context reached 100%.
  The turn ended with no answer and no message. The turn guard comes from that run.
- **Large log paste (2026-10-22, installed 0.2.1, Gyro-S, 64K):** a 118 KB log was 66,500 tokens to the engine and about 29,500 to the Harness
  (4 characters a token; logs and code are about 2). The engine refused it with a 400. The refusal stayed in the history, so neither the next message nor `/compact` could
  go through, because the summary request carried the same history. `/compact` was also not a command of the app yet: it went to the model as a question. This
  produced `nostroma-context.mjs`, `context-fit.mjs` and the host's own `/compact`.
- **Output budget:** an earlier local budget of a quarter of the window, capped at 8192, cut big answers off at exactly 8192 tokens.
