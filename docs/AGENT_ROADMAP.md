# Roadmap: Nostroma's own coding agent

**Status:** living plan. Last reviewed 23 December 2026 against Nostroma 0.2.17 (engine 0.1.62).
**Area:** app host agent (`apps/host/server/agent`).
**Current step:** Phase 4 in progress — P4.1 passed: web search and web fetch work on the own runtime with the existing search sources and keys. Next task: P4.2 — to-do, questions, present and skills on the own runtime.
**Default today:** DeepSeek Harness. **Target:** Nostroma's own loop, with the Harness optional.

This is the single plan for moving the app's coding agent from the pinned DeepSeek Harness to a loop that
Nostroma owns. The Harness stays the default until the own loop passes the parity gate in Phase 5. The own
loop is added beside it, behind an opt-in switch, so no working chat breaks while the work is in progress.

The plan is intentionally larger than one pull request. Each task names its files, its acceptance check and
its status. No date is promised. This page describes the current tree; it does not claim that a future task
is implemented.

## Progress

| Phase | Outcome | Done | State |
| --- | --- | --- | --- |
| 0. Contracts and guardrails | Agreed contracts, unchanged default path, shared gate rules | 4/4 | done |
| 1. Minimal own loop | Text turn, file/search/shell tools, approvals, budgets | 7/7 | done |
| 2. Daily-driver quality | Project rules, recovery, resume, reasoning, pictures | 6/6 | done |
| 3. Context | Fit check, measured pressure, compaction | 4/4 | done |
| 4. Feature parity | Web, skills, custom tools, helpers, goals, tasks, jobs | 1/8 | doing |
| 5. Switch the default | Parity matrix, coding evals, rollback, docs | 0/4 | todo |
| 6. Beyond parity | Repo understanding, verification loops, local-model tuning | 0/4 | todo |
| **Total** | | **22/37** | **doing** |

**Next task:** P4.2. **Blocked tasks:** none. P4.1 passed with pure and runtime tests: `own-tools-web.mjs` adds `web_search` and `web_fetch` with the existing DuckDuckGo/Bing, Exa, Perplexity and DeepSeek sources, per-chat Manual approval, Plan refusal, a plain limited-search refusal and the shared turn guard; the search key never reaches a frame or a profile. **Open decisions for P0.1:** resolved in
[OWN_AGENT_DESIGN.md](OWN_AGENT_DESIGN.md) (flag name, tool names and arguments, iteration cap, spill
directory and cleanup, shared gate interface, Phase 1 model routes and rollback).

## How this page stays current

This page is the single source of truth for the own-agent work. Every change that completes, starts,
blocks or drops a task updates this page in the same change as the code or document it describes.

- **Status values:** `todo`, `doing`, `done`, `blocked`, `dropped`. Only one task is `doing` at a time
  unless parallel work is explicitly recorded in the Decision log.
- **Starting a task:** change its row to `doing`, set **Current step** at the top, and note what could
  block it. A new agent session starts by reading the Progress table, **Current step** and the phase gate.
- **Finishing a task:** run the acceptance check, change the row to `done`, update the Phase counter and
  **Total**, add the exact command and observed result to the Evidence log, and move **Current step** to
  the next `todo` task. Never mark a task `done` from reading code alone. If a check was not run, say so.
- **Blocking a task:** change the row to `blocked`, name the blocking task or external condition, and add
  what would unblock it. Continue with the next independent task only if the phase gate allows it.
- **Changing the plan:** add a new task or mark one `dropped`; do not rewrite the outcome of a finished
  task. Record a design decision in the Decision log with its date and reason.
- **Phase gate:** do not start a phase's tasks until the previous phase's gate is `done` in the Evidence
  log, except for read-only investigation explicitly listed as the next task.
- **Default-path rule:** no task changes the default agent path before P5.3. Every intermediate change is
  opt-in and leaves a host without the flag on the Harness path, unchanged (see `AGENTS.md`).

## What exists today (baseline)

- The app relies on a pinned DeepSeek Harness component (`DSH 0.2.1-alpha.3`, commit `57190202`, MIT).
  `harness-runtime.mjs` finds and starts it; `agent-bridge.mjs` owns sessions, turns, approvals, Stop and
  status.
- `POST /api/chat/stream` calls the agent bridge when the Harness is available. Without it, the host
  emits an `agent-unavailable` notice and the chat falls back to the direct model path.
- The chat UI consumes NDJSON frames from the host: `start`, `delta`, `reasoning`, `agent-tool` (upserts
  a card by call id with `running | proposed | done | denied | error`), `done`, `error` and `notice`.
  Tool cards, approval cards, helper rows, the plan card, queue and draft previews already exist.
- Modes are real behaviour: **Manual** asks before changes through `plugins/nostroma-gate.mjs`, **Plan**
  blocks changes without asking, and **Bypass** runs without prompts. The gate's read-only shell table
  and decisions are currently inside the Harness plugin.
- Settings → Tools has groups for shell, files, find, jobs, fetch, search, helpers, goals, questions,
  to-do, skills and present (`tools-catalog.mjs`). `preset.mjs` lists the Harness plugins behind them.
- Context handling lives in the host around the Harness: `context-budget.mjs` measures pressure,
  `context-fit.mjs` checks a message before sending, and `plugins/nostroma-context.mjs` shapes summaries.
  `turn-guard.mjs` stops repeated failures. `reply-cut.mjs` announces a cut reply and asks for a smaller
  continuation; large file writes stream as `agent-tool-draft` frames.
- The other entry points share the bridge: scheduled tasks (`task-run.mjs`), the paired phone bridge
  (`/remote/agent/*`), `/goal`, turn events, pending approvals and Stop.
- Tests: pure agent tests include `agent-events.test.mjs`, `agent-tools.test.mjs` and
  `agent-turn-guard.test.mjs`; Harness-backed tests need `NOSTROMA_HARNESS_DIR=<checkout>` and otherwise
  skip. The settings tests and the pure chat frame tests do not need the Harness.

## Target shape (proposed)

Keep one public surface and put the runtime behind it:

- `agent-bridge.mjs` becomes a facade with the methods the host already uses (`runTurn`, `stop`,
  `approve`, `pendingFor`, `status`, and the task/phone/goal helpers). It selects the Harness runtime or
  the own runtime; it must emit the same frames and keep one runtime per chat for the life of that chat.
- New host modules, fixed in [OWN_AGENT_DESIGN.md](OWN_AGENT_DESIGN.md): `own-loop.mjs`,
  `own-model.mjs`, `own-sessions.mjs`, `own-tools.mjs`, `own-tools-fs.mjs`, `own-tools-shell.mjs`,
  `own-budget.mjs`, `safe-env.mjs`, and `gate-policy.mjs` shared with the Harness gate plugin.
- The UI, routes and SSE event names stay as they are. A control whose capability is not ported yet
  either stays out of the own-mode tool list or says plainly that it is not available in this mode.
- The own loop starts stricter than the Harness gate: reads and proven look-only commands run; every
  other change asks in Manual, is refused in Plan, and fails closed when nobody can answer.

The design note fixes the Phase 0–1 module names, public contracts and test plan. Later phases may add
modules without changing the facade, frames or gate policy.

## Parity matrix

Every row must pass before P5.3 changes the default. **Harness today** records what the app offers now.
**Own target** names the phase that must reproduce it.

| Capability | Harness today | Own target |
| --- | --- | --- |
| Chat streaming, tool cards, Stop, approvals, resume | Yes (bridge + Harness session) | 0–1, 2 (resume) |
| Manual / Plan / Bypass modes | Yes (`nostroma-gate.mjs` + presets) | 1 |
| Read, write, edit and find files | Yes (`tool-fs`, `tool-fs-search`) | 1 |
| Foreground shell | Yes (`tool-pwsh` / `tool-bash`) | 1 |
| Result limits, spill and repeated-call guard | Harness compaction/pruner; host `turn-guard` | 1–2 |
| Project instructions (`AGENTS.md`, `CLAUDE.md`) | Yes, opt-in plugin | 2 |
| Large-write draft frames and cut recovery | Yes (host + Harness patch) | 2 |
| Reasoning menu and picture input | Yes (host route + Harness) | 2 |
| Turn guard and plain-language failures | Yes (host) | 2 |
| Scheduled tasks, phone bridge, closed-tab resume | Yes (shared bridge) | 2 |
| Context fit, pressure meter and `/compact` | Yes (host + Harness) | 3 |
| Web search and web fetch | Yes (`tool-web`, host search code) | 4 |
| To-do, questions, present, skills | Yes (preset plugins) | 4 |
| Person's own tools and MCP servers | Yes (Harness MCP + host servers) | 4 |
| Browser tools | Yes (Playwright MCP + gate decisions) | 4 |
| Helper agents and helper model choice | Yes (`delegation`, `nostroma-models`) | 4 |
| `/goal` and scheduled task runs | Yes (Harness + `task-run.mjs`) | 4 |
| Background jobs and process checks | Yes (`tool-jobs`) | 4 |
| Turn review, memory and skill proposals | Yes (review turn + MCP tools) | 4 |
| Own loop as default | No | 5 |
| Harness optional or removed | No | 5–6 |

## Phase 0 — Contracts and guardrails

**Goal:** agree the shape, lock the frame contract and share the gate rules before writing the loop.
**Gate:** P0.1–P0.4 are `done`; the Harness path is still the default and all existing agent tests keep
their expected behaviour.

| ID | Task | Likely files | Done when | Status |
| --- | --- | --- | --- | --- |
| P0.1 | Write the short design note: facade methods, session record, frame map, tool contract, gate interface, opt-in flag, rollback and canonical tool names. | `docs/OWN_AGENT_DESIGN.md` (new) | The note answers all open decisions listed above and gives P1.1–P1.7 a file map and test plan. | done |
| P0.2 | Characterise the existing NDJSON frame contract with pure tests so the own runtime cannot drift. | `server/agent/events.mjs`; existing frame tests; new own-frame test if needed | Tests cover `start`, `delta`, `reasoning`, `agent-tool` upserts, `notice`, `done`, `error` and the existing frame tests pass unchanged. | done |
| P0.3 | Add an opt-in runtime switch that defaults to the Harness and reports the selected runtime in agent status. | `server/index.mjs`, `server/agent/agent-bridge.mjs`, status tests | With the switch unset the behaviour is identical; with the own value selected and a stub runtime, status reports it and the Harness path is untouched. | done |
| P0.4 | Move the gate's pure decisions and look-only shell table into a shared module without changing the Harness plugin. | `server/agent/plugins/nostroma-gate.mjs`; new `server/agent/gate-policy.mjs`; gate tests | The Harness plugin imports the shared module; existing Manual/Plan tests pass; direct tests exercise the shared decisions. | done |

## Phase 1 — Minimal own loop

**Goal:** an opt-in own loop can read a repository, change a file, run a command, ask for approval and
stream the existing frames. This is the first usable slice.
**Gate:** on a sample repository, the own loop reads, edits and runs a test; denials happen before side
effects; Stop ends the turn; every frame the UI needs is emitted; the Harness default is unchanged.
Canonical tools: `read`, `write`, `edit`, `glob`, `grep`, and the platform shell (`pwsh` on Windows,
`bash` elsewhere). These names and their arguments match the existing card vocabulary in `events.mjs`
and `status.mjs`, as fixed in `OWN_AGENT_DESIGN.md`.

| ID | Task | Likely files | Done when | Status |
| --- | --- | --- | --- | --- |
| P1.1 | Add the own runtime skeleton and facade selection: a text-only turn with streaming deltas, Stop and one session record. | `server/agent/agent-bridge.mjs`; new `own-loop.mjs`, `own-sessions.mjs`; `server/index.mjs` | With the opt-in flag, a scripted model streams a text answer with the same start/delta/done frames; without it the Harness path is unchanged. | done |
| P1.2 | Build the tool registry: schema, availability, argument validation/coercion, JSON-string result and caught-error wrapping. | new tool registry module; tests | Unknown tools and bad arguments return a readable JSON tool error; unavailable tools never enter the model schema; no new dependency is needed. | done |
| P1.3 | Add file tools: paginated read, write with read-before-overwrite and atomic replace, unique edit, and dependency-free Node search, all confined to the chat workspace. | new `own-tools-fs.mjs`; reuse `server/workspaces.mjs` | Tests cover line/character pagination, overwrite refusal without a prior read/version match, unique edit, content/name search with caps, and traversal/symlink/device-name escape refusal. | done |
| P1.4 | Add the foreground shell tool: platform shell, working folder, timeout, environment scrubbing, output cap and child-tree kill on Stop. | new shell module; reuse or extract env cleaning from `harness-runtime.mjs` | Tests on Windows PowerShell and a POSIX shell prove working folder, timeout, output cap, no credential env and child cleanup; background jobs are Phase 4. | done |
| P1.5 | Run the tool rounds: call model, validate and deduplicate calls, run tools, append results, repeat; enforce an iteration cap with one grace call, run independent look-only calls in parallel, keep result order, and cancel between phases. | `own-loop.mjs`; tests | Scripted turns prove tool-to-model continuation, ordered parallel results, iteration stop, malformed-call error result and Stop between phases. | done |
| P1.6 | Wire approvals and the three modes to the shared gate: approve/deny cards and pending routes, fail closed without an answerer, Plan refuses without a card, Bypass runs when chosen. | `gate-policy.mjs`, `own-loop.mjs`, `server/index.mjs`; tests; Settings → Tools if unsupported groups must say so | Manual asks before changes and runs look-only reads; Plan makes no change; Bypass runs; pending/approve/deny and Stop work through the existing routes; unsupported tool groups are not silently shown as working; App guide updated if a visible control changes. | done |
| P1.7 | Add result budgets, spill files and loop guardrails: cap one result and one turn, save the full output with a preview and path, redact display arguments, and steer repeated or cyclic calls. | new result-budget module; `own-loop.mjs`; tests | Oversized output is saved and replaced by preview plus path; repeated identical calls and simple call cycles get a steer and a bounded stop; a tool result is persisted before its completion frame; `npm run typecheck` and the agent tests pass. | done |

## Phase 2 — Daily-driver coding quality

**Goal:** the own loop is safe and predictable for a full working session, not only a demo.
**Gate:** a long chat on a real project folder keeps its rules, resumes, shows cuts and guard stops in
plain words, and matches the Harness behaviour listed in the parity matrix.

| ID | Task | Likely files | Done when | Status |
| --- | --- | --- | --- | --- |
| P2.1 | Add opt-in project instructions and a stable prompt: read `AGENTS.md` / `CLAUDE.md` from the chat folder only, add the OS/shell sentence, and keep the prompt byte-stable across turns. | reuse `project-instructions.mjs`; new prompt module; own loop | With the switch off nothing is read; with it on, the folder's instruction file reaches the prompt up to the existing 64 KB cap; a chat outside a project gets nothing; the system prompt does not change mid-chat. | done |
| P2.2 | Stream large file writes as draft frames and recover from a cut reply the way the app does now: announce, ask for a smaller continuation at most twice, never lose a file silently. | `reply-cut.mjs`, `events.mjs`, `own-loop.mjs`; tests | A cut write is detected, announced, retried at most twice and streamed as draft frames; the stored file matches the final write. | done |
| P2.3 | Match the turn guard, retry and plain-failure behaviour: repeated failed searches, plan-list loops, no answer at 85%+ context, context at 93%, retry/backoff for transient model errors. | `turn-guard.mjs`, new own error mapper; `own-loop.mjs`; tests | Scripted worker cases produce the same stop reasons and plain sentences as today; retryable failures retry and permanent failures keep details under the plain message. | done |
| P2.4 | Carry reasoning and pictures through the own route: send the chosen effort in the format the local server reads, drop unsupported levels, and respect `pictures.ts` for image input. | own request builder; reuse `pictures.ts` and route data | Tests prove `chat_template_kwargs` reaches a local route, API routes keep their default, unsupported levels drop silently, and a model with pictures off receives no image. | done |
| P2.5 | Make sessions durable and cover every entry point: reopen resumes without replay, a closed tab does not stop the turn, pending approvals survive a reconnect, and tasks, phone and turn events use the facade. | `own-sessions.mjs`, `agent-bridge.mjs`, `task-run.mjs`, `phone-bridge.mjs`; tests | Reopen/turn-event/Stop/task/phone tests pass on the own runtime; a chat never changes runtime halfway. | done |
| P2.6 | Confirm edits on disk and expose changed files: return the verified hash for write/edit results, refuse stale writes, and give the UI or tests a changed-file summary. | own file tools; reuse `deliverables.mjs` / workspace helpers | Tests prove an on-disk hash match, a stale-version refusal leaves the file untouched, and the changed-file list matches the edited files. | done |

## Phase 3 — Context

**Goal:** local models keep working in long chats without losing files or looping on 400 errors.
**Gate:** a long session with large tool results and a small local window (32K and 64K) finishes with a
fitting summary and no repeated context-refusal loop; figures come from the engine's tokenizer.

| ID | Task | Likely files | Done when | Status |
| --- | --- | --- | --- | --- |
| P3.1 | Check a message before it is sent with the engine's token count: send, summarise first, or refuse as too large, with the existing attach-as-file / shortened-preview options. | reuse `context-fit.mjs`; own request path | The three decisions match the host today; an engine that cannot count lets the message through; tests cover each branch. | done |
| P3.2 | Measure context pressure after each model call and show the existing context frame; stop before the context is exhausted using measured usage, not only estimates. | reuse `context-budget.mjs`; `own-loop.mjs` | The context frame follows every model request; pressure never drops below the measured prompt size; a pressure-guard test uses the real usage fields. | done |
| P3.3 | Add compaction: prune old tool results first without a model call, then summarise older turns with an auxiliary call when it fits, keep the newest messages and tool-call/result pairs together, add a deterministic fallback and `/compact`. | new own context/compaction module; tests | Old outputs are pruned before summarising; pairs are never split; a stalled summary falls back; `/compact` reports measured before/after figures or "nothing older"; the summary request language rule is kept. | done |
| P3.4 | Prove long-context behaviour with the scripted worker and a real local engine on supported hardware. | new integration test or script; existing test helpers | A long chat at 32K and 64K completes without a 400 loop; record model, quantization, hardware and version with any measurement, and do not write a speed claim. | done |

## Phase 4 — Feature parity

**Goal:** every capability the app offers through the Harness today has an own-loop path, or an explicit,
plain statement that it is unavailable in own mode.
**Gate:** every parity-matrix row from web through turn review passes on the own runtime; Settings →
Tools switches still control the matching capability.

| ID | Task | Likely files | Done when | Status |
| --- | --- | --- | --- | --- |
| P4.1 | Add web search and web fetch with the existing search sources and keys, per-chat Manual approval, Plan refusal, and no retry after a limited-search refusal. | `web-search-*.mjs`, gate policy, own tools; tests | Existing search-provider and pacing tests pass through the own path; a limited result tells the model to stop and the guard stops repeats; a key never reaches a profile or the screen. | done |
| P4.2 | Add to-do, questions, present and skills, with their existing cards, answer flow, skills folder and Settings switches. | own tools; reuse existing skill and question modules; `tools-catalog.mjs` | Each tool's pure and UI-facing tests pass in both modes; switched-off groups are not offered. | todo |
| P4.3 | Add the person's own tools and MCP servers (`instructions`, `command`, `server`) with the same Manual/Plan rules and no new dependency beyond what the host already uses. | `custom-tools-mcp.mjs`, `tools-settings.mjs`, new MCP client adapter; tests | The three tool kinds work, the custom command cannot inject text into its command line, Manual asks and Plan refuses, and disabling a switch takes effect without a restart. | todo |
| P4.4 | Add browser tools through Playwright's MCP server: look-only calls run, actions ask in Manual, Plan refuses, and a missing browser/server gives the plain message. | `browser-probe.mjs`, gate policy, MCP adapter; browser tests (with a browser present) | Tests that need a browser pass where one is installed; without one the message names what is missing; tool cards match today's shape. | todo |
| P4.5 | Add helper agents and helper model choice: same child rows, same approval card, Stop fan-out, concurrency cap based on request slots, and exact model selection with "Did you mean …?". | `children.mjs`, `model-routes.mjs`, new own helper runtime; tests | Child rows, shared approval, Stop and model-selection tests pass for the own runtime; an ambiguous model starts nothing. | todo |
| P4.6 | Add `/goal` and scheduled task runs on the own runtime, including the one-active-goal rule, pause/resume/clear/edit, plan-default tasks and no-approver refusal. | goal modules, `task-run.mjs`; tests | `/goal` verbs and endings match today; a scheduled task cannot wait on a human; task result events and the reported "nothing changed" path work. | todo |
| P4.7 | Add long-running background jobs and process checks with the same cards/tools and Stop/cleanup rules. | own job module; tests | A command can run in the background, be checked, be stopped, and leaves no child running after Stop or session end. | todo |
| P4.8 | Port the turn-review flow and its memory/skill proposals so review works after a coding turn in both runtimes. | `turn-review.mjs`, own tool wiring; tests | A scripted review turn proposes a memory or skill through the existing proposal flow; nothing is written without the person's approval. | todo |

## Phase 5 — Switch the default

**Goal:** the own loop becomes the default because it passed the matrix and coding evaluations, while the
Harness remains available as an optional runtime with a tested rollback.
**Gate:** every parity row is green; the default-on change is a single opt-out switch; rollback is
documented and tested; release notes state what was and was not measured.

| ID | Task | Likely files | Done when | Status |
| --- | --- | --- | --- | --- |
| P5.1 | Run the full parity matrix against the own runtime and, where the Harness is available, the Harness runtime as the reference. | host tests, new parity test; scripted worker; real Harness where installed | Every matrix row has a passing test or a recorded, justified exception; skipped environment-dependent rows are named as skipped. | todo |
| P5.2 | Build a small coding evaluation suite: fixed sample repositories and tasks that require reading, editing, running checks and fixing a failure; report pass rate, turns, tool errors and context use per model. | new eval script and sample fixtures; record results under a dated document or results folder | Results name model, quantization, hardware, version and command; no speed or quality claim goes beyond the measured set. | todo |
| P5.3 | Switch the default to the own loop and keep the Harness as an explicit option; migrate or hand off existing Harness chats without silently switching a live chat. | runtime selection, status, session handoff; docs and tests | A fresh install uses the own loop; selecting Harness still works; rollback is one documented switch; an old chat resumes or clearly starts with its chosen runtime. | todo |
| P5.4 | Update packaging, App guide and release notes: keep the Harness component optional in this release and describe only what the build actually changed. | `apps/desktop/scripts/stage-harness.mjs`, packaging manifest and docs; release notes | The installer path that keeps Harness optional builds; package size change is measured before it is written; docs explain which runtime is active and how to switch. | todo |

## Phase 6 — Beyond parity

**Goal:** make the own agent better than the current baseline for coding, especially with Nostroma's
local models, with evidence rather than slogans.
**Gate:** each item has a before/after measurement on the same task set and hardware; anything not
measured stays marked unconfirmed.

| ID | Task | Likely files | Done when | Status |
| --- | --- | --- | --- | --- |
| P6.1 | Improve repository understanding: ignore-aware search, clear file/line reads, project hints for nested instruction files, and bounded tool output that points to the next read. | own search/file tools, prompt module | The evaluation set measures fewer wrong or repeated reads and equal or better task pass rate; added prompt/context cost is measured. | todo |
| P6.2 | Add opt-in verification after edits: run the project's defined checks, keep the failure lines, and summarise the diff; never claim a check passed without its exit code. | own loop/tools, workspace/git helpers; tests | A test turn with a failing project check reports the failure and the next attempt; a passing check is reported only after a real exit code 0. | todo |
| P6.3 | Tune local-model tool use on the supported families and hardware: argument repair, reasoning format, output-cut recovery and context-window clamping, tested with scripted cases and a real engine where hardware exists. | own loop/request builder; scripted worker; tests | Scripted cases cover malformed arguments and cut replies; real runs are recorded with model, quantization, hardware and version; unsupported hardware stays explicitly untested. | todo |
| P6.4 | Decide the Harness's long-term place from measured use, install size and maintenance cost: keep it optional or remove its host code, tests and docs. | agent modules, tests, packaging, docs | Maintainer decision is recorded in the Decision log; if removal is chosen, no host route or test still requires the Harness and the app's default path is unchanged; if optional, its tests remain and are labelled. | todo |

## Reference notes from Hermes Agent

On 22 December 2026 the Hermes Agent source tree (MIT, Copyright Nous Research) was read as a design
reference. Its packaged Windows desktop folder held only the Electron UI; the agent loop is in the
Python source tree. No Hermes code has been copied into Nostroma, and these are starting points, not
requirements. File sizes below are line counts measured from that checkout, not Nostroma measurements.

- **Loop shape:** one model call per round; validate, deduplicate and persist tool calls before any side
  effect; execute; append JSON tool results; repeat. An iteration budget and a one-call grace period
  bound the loop; multiple calls run concurrently only when safe, with results appended in call order.
  Hermes splits this across `agent/conversation_loop.py` (~2,000 lines) and `agent/tool_executor.py`
  (~2,000 lines), which is more machinery than Nostroma's first slice needs.
- **Tool contract:** self-registering tools with a JSON schema, availability check, handler, JSON-string
  result, argument coercion/validation, pre/post hooks and caught-error wrapping. Start with the small
  registry in P1.2; do not port the plugin and connector machinery.
- **Approvals:** Hermes has non-bypassable floors (catastrophic commands, user deny rules, runtime
  self-deletion), session and permanent allowlists, once/session/always/deny answers, fail-closed
  behaviour when no human is present, timeout-caused denial, and a denial breaker. Its
  `approval/gate.py` is ~1,600 lines plus a detection package. The lesson for Nostroma is to combine
  its existing Manual/Plan/Bypass policy with a strict floor and fail-closed pending states, not to
  trust a small regular-expression list.
- **Files:** paginated reads with a character budget, read-before-overwrite checks, atomic writes with
  hash verification, unique-match edits with fuzzy fallback, and search backed by ripgrep. Protect
  instruction files (`AGENTS.md`, `CLAUDE.md`, `SOUL.md`, `.cursorrules`), security configuration, SSH
  configuration and shell startup files. Resolve real paths before matching and treat Windows device
  names specially. Phase 1 uses the simpler part: read, write, unique edit, search and path confinement.
- **Output budget:** Hermes starts at 100,000 characters per result and 200,000 per turn, spills larger
  output to a file and returns a short preview plus the path, truncates with a 40% head / 60% tail rule,
  and redacts displayed arguments. Use these as configurable starting values in P1.7, not as universal
  constants; measure against Nostroma's local windows.
- **Context:** Hermes prunes old tool results before summarising, keeps recent turns and tool-call/result
  pairs together, uses an auxiliary model for the summary, keeps the system prompt stable for cache
  safety, and has a deterministic fallback when a summary stalls. Phase 3 mirrors these ideas, not
  Hermes's ~5,000-line compressor.
- **Not for the first slice:** Hermes's provider adapters, subagents, MCP client, memory, cron, browser,
  voice, channel gateways and the Python packaging. Nostroma reimplements the concepts it needs in the
  Node host and keeps the existing UI contract.

## Decision log

| Date | Decision | Why |
| --- | --- | --- |
| 2026-12-22 | Keep the DeepSeek Harness as the default while the own loop is built behind an opt-in switch. | No working chat breaks; the Harness remains the reference until Phase 5. |
| 2026-12-22 | Put the own runtime behind the existing agent bridge facade and keep the NDJSON frames, routes and UI. | The UI already renders cards, approvals, helpers and plans; replacing only the runtime limits risk. |
| 2026-12-22 | Share the gate's pure decisions with the Harness plugin and start the own loop stricter. | One policy for both runtimes; no weak shell regex as a security boundary. |
| 2026-12-22 | Use Hermes Agent (MIT) as a design reference only; write the runtime in Node. | The loop is Python and tied to Hermes's plugin stack; no code is copied and no license notice is needed for ideas. |
| 2026-12-22 | Start with file tools and a foreground shell. | This is the smallest slice that can read code, edit it and run its checks. |
| 2026-12-22 | Opt-in switch is `NOSTROMA_AGENT=own`; unset, empty or `harness` uses the Harness, and any invalid value falls back to the Harness with one log line. | One exact opt-in value keeps the default path unchanged and makes a typo safe. |
| 2026-12-22 | Canonical tool names are `read`, `write`, `edit`, `glob`, `grep`, and platform shell `pwsh`/`bash`, with existing card argument names (`file_path`, `old_string`, `new_string`, `content`). | The UI vocabulary and gate previews already use these names; no UI frame change is needed. |
| 2026-12-22 | Cap a turn at 64 tool rounds plus one final no-tools call; result limits are 100k characters per result and 200k per turn. | Bounds loops and local context use; the final call gives the model a way to answer with what it has. |
| 2026-12-22 | Spill full tool output under `<dataDir>/agent/own/spill/<sessionId>/<callId>.txt`, removed after 7 days at bridge start and when a chat session is forgotten. | Keeps large output out of context and away from the Harness session store; local private files have a clear owner and cleanup. |
| 2026-12-22 | Phase 1 search is a dependency-free Node walker and matcher; no ripgrep requirement. | Avoids a new runtime dependency while covering name and content search within the workspace. |
| 2026-12-22 | Phase 1 own model routes are local ready instances and saved `openai-chat` API connections; other protocols return a plain error until an adapter exists. | Covers the local-first path and most saved connections without silently falling back or changing chats mid-turn. |
| 2026-12-22 | Own chats use `<dataDir>/agent/own/sessions.json`, separate from Harness `sessions.json`; runtime is fixed per chat. | No Harness session is shared, adopted or migrated by accident; flipping the flag affects only new chats. |
| 2026-12-22 | Own-runtime frame builders `startFrame` and `noticeFrame` live in `server/agent/events.mjs`; the pure frame contract test pins all UI frames. | Keeps start and notice shapes testable without a Harness; delta, reasoning, tool cards, done and error come from `TurnProjector`. |
| 2026-12-22 | Selected runtime is reported as `status().selectedRuntime` (`harness` or `own`); existing `runtime` keeps the Harness process info. `NOSTROMA_AGENT=off` stays a recognised Harness-path value without a warning. | Avoids breaking existing status consumers and keeps the existing agent-off route; the own runtime is injected as `ownRuntime` for P0.3 tests. |
| 2026-12-22 | Shared gate policy lives in `server/agent/gate-policy.mjs`; `plugins/nostroma-gate.mjs` imports and re-exports it, and the policy adds `isLookOnly` and `adjudicate` for the own loop. | The Harness plugin keeps its `apply` behaviour and export surface; direct tests cover every mode and the workspace scope without a Harness. |
| 2026-12-22 | P1.1 builds the real own runtime lazily (flag `own` or an existing own chat record) and selects the runtime per chat: an own record wins, a Harness record wins over it with one conflict log, and the flag only decides new chats. | The Harness path stays untouched without the flag; flipping the flag affects only new chats; both stores share one own session store so records written by a turn are visible to the facade. |
| 2026-12-22 | `own-tools.mjs` is a registry factory (`createOwnTools`) with definition-based tools, Settings group filtering, context/platform availability checks, canonical schema output and JSON-string results; handler exceptions become `{ ok: false, error: { code: 'tool_error', message } }`. | Keeps Phase 1 tool modules independent and testable without a Harness; unavailable or switched-off tools can never reach the model schema or execute. |
| 2026-12-22 | `own-tools-fs.mjs` exports `createFileTools()` with the `read`, `write`, `edit`, `glob` and `grep` definitions. Read state is kept per session and canonical path; writes and edits renew it after a verified atomic replace. Direct paths resolve through `realpath`; search walks skip symlinks, `.git` and `node_modules`. | Keeps file safety checks and read-before-overwrite close to the tools; no dependency is needed for search and every handler returns plain coded errors instead of throwing. |
| 2026-12-22 | `safe-env.mjs` holds the allow-list and credential filtering shared by `harness-runtime.mjs` (which re-exports `agentEnvironment`) and `own-tools-shell.mjs`. The shell tool is `pwsh` on Windows and `bash` (or `/bin/sh`) elsewhere, caps output at 64,000 characters, and kills the whole child tree on timeout or abort (`taskkill /T /F` on Windows, process-group `SIGKILL` on POSIX). | Keeps the Harness environment byte-identical while giving the own shell the same clean allow-list without Harness defaults; one code path for child cleanup on timeout and Stop. |
| 2026-12-22 | `own-loop.mjs` registers the file and shell definitions through `createOwnTools` with the bridge's Settings provider and runs tool rounds until a final answer. `own-model.mjs` returns only complete, parseable tool calls and reports incomplete/cut calls; `own-tools.mjs` exposes `prepare` for stable duplicate keys. Duplicates in one assistant message execute once and reuse the result; all non-shell look-only calls run concurrently at most four at a time, otherwise calls run sequentially in model order. After 64 tool rounds, one no-tools call carries `TOOL_LIMIT_NOTE`; Stop is checked between every phase. | Keeps validation and deduplication before any side effect, bounds the turn, and leaves approvals/modes to P1.6 without changing the Harness path. |
| 2026-12-22 | The own loop calls `adjudicate()` from `gate-policy.mjs` before every valid tool call, with the Settings scope, workspace and an optional `canAsk` answerer switch. Manual emits `running -> proposed`, waits on the runtime's pending map, and continues with `approved: true` on yes or `denied` on no; Plan emits the denied card with `PLAN_REFUSAL` and no `proposed`; Bypass runs; no answerer denies at once. Stop and mode changes settle waiting approvals (bypass allows, plan refuses). The bridge forwards `pendingFor`, `pendingAll`, `status`, `turnOf`, `approve` and `setMode` for own chats; the first own turn names enabled but unported Settings tool groups in one `notice` frame. | The existing approval/pending routes work unchanged because the bridge facade already exposes them for own chats; fail-closed approvals and shared workspace scope need no duplicate policy, and unsupported groups are never silently presented as working. |
| 2026-12-22 | `own-budget.mjs` holds `RESULT_LIMIT` 100,000, `TURN_LIMIT` 200,000 and the 4,000-character 40/60 preview; oversized results spill to `<dataDir>/agent/own/spill/<sessionId>/<callId>.txt` before the completion card and turn accounting prunes the oldest full results before the next model call. Display arguments, pending reasons and card results pass through the shared `redact` helper; stored results and spill files keep raw output where tools need it. Repeated identical rounds and cycles (a signature seen again after a different round) get two steers, then a plain stop sentence; guard state resets each turn. | Bounds local context and repeated local-model loops without splitting tool-call/result pairs, keeps secrets off cards and pending prompts, and gives the model a bounded chance to change course before an explanatory stop. |
| 2026-12-22 | `own-prompt.mjs` builds the base prompt (chat folder, OS, shell) and, only when `tools().projectInstructions` is true, reads `AGENTS.md` then `CLAUDE.md` directly from the chat folder with the existing 64 KB per-file cap. The own loop freezes the built prompt per chat on the first turn and clears it on `forget`, so later file or switch changes do not alter the system prompt mid-chat. | Reuses the existing Settings opt-in and instruction names, never walks parent folders, keeps the prompt byte-stable for local prompt caches, and leaves a folder without instruction files on the unchanged base prompt. |
| 2026-12-22 | `own-model.mjs` forwards `onToolCallDelta` pieces; the own loop turns `write`/`edit` deltas into throttled `agent-tool-draft` frames via `ToolDraft` and closes them with `done` (or `done` + `lost` on a cut). `finishReason: 'length'` emits a `cutNotice` delta (`noteReason: 'cut'`), drops drafts, adds the partial assistant text and `cutNudge` user message, and retries at most `MAX_CUT_RETRIES = 2`; after that it emits the plain final cut sentence and a `done` frame with `finishReason: 'length'` and `cut: { tokens, calls }`. Malformed non-length calls keep the `tool-call-incomplete` error. | Mirrors the Harness reply-cut behaviour so a cut write is visible while it streams, never executes half a call, and gets a bounded chance to rewrite in smaller parts. |
| 2026-12-22 | `own-errors.mjs` maps model failures to one plain sentence with the technical text kept in `details`: context overflow uses `FIT_TEXT.full` and code `CONTEXT_WINDOW_EXCEEDED`; credentials use the Settings sentence; 408/425/429/5xx, unreachable-server and dropped-stream failures retry at most `MAX_MODEL_RETRIES = 2` with a 100 ms base backoff (doubling, honouring `Retry-After`); permanent 4xx failures never retry. The own loop uses the shared `TurnGuard` for failed searches, plan rewrites, context at 85–93% and empty answers, emits its `guardNote` before a normal stop, and retries only inside a model round with no emitted text; Stop wins over retries. | Matches the Harness guard reasons and plain sentences without duplicating guard policy, and keeps transient local-server failures recoverable while hiding technical detail from the main message. |
| 2026-12-22 | `own-request.mjs` builds the own chat-completions body: local routes receive the menu's effort as `chat_template_kwargs` (`enable_thinking` plus `reasoning_effort`, using the shared `localEfforts` table and dropping unknown levels silently); API connections keep their provider default. Pictures follow `pictures.ts` through route data (`vision`/`reads` and `input` in route listings): local models read pictures only with `vision`, API models unless off, and a model with pictures off receives no image part in the current message or history. | One request shape for effort and pictures, matching the Harness route’s local thinking format without changing API defaults or leaking image parts to models that cannot read them. |
| 2026-12-22 | The own runtime tracks the running turn's text, thinking and latest tool cards, keeps the last ended snapshot per chat, and exposes `attach` through the bridge: a live attach sends `start(resumed)` + `resync` + current cards then live frames; an ended turn attaches once by `requestId`; a client close only detaches the page, and `runTurn` returns `{ detached: true, ended }` while the turn continues. Approvals are registered before the `proposed` card is emitted; `pending` remains across a closed stream. The bridge delegates own `attach` and `resetSession` and reports own live counts in Harness-mode status; scheduled tasks through the runner drop Plan-refused cards from the "needed a yes" list. | Matches the Harness resume contract without replaying deltas, lets a reload or reconnect approve the same pending call, fixes the task runner's immediate auto-deny race, and keeps each chat on its own session record and runtime across restarts. |
| 2026-12-22 | The own loop uses the shared `DeliverableTracker` and `FolderClaims` (bridge passes its folder exclusions and claims) to emit a `deliverable` frame after each successful `write`/`edit` card and to sweep shell-created files at the end of a turn, before the closing frame. Normal turn results carry `changedFiles`; file tool results keep their verified on-disk `hash`, and a stale read still leaves the file untouched. | Gives the UI the same changed-file cards as the Harness, lets tests check the edited files and hashes, and keeps several chats in one folder from claiming each other's files. |
| 2026-12-22 | `own-fit.mjs` reuses `context-fit.mjs` (`countTokens`, `decideFit`, `FIT_TEXT`) and the profile's local output/compaction figures to check a local message above 3,000 characters before the turn is built. `too-large` emits the existing `CONTEXT_MESSAGE_TOO_LARGE` error with `key`, `values`, `tokens` and `window` and makes no model request, so the page offers attach-as-file and shortened preview; `summarize` condenses earlier user/assistant messages with one auxiliary call and replaces them with one assistant summary message (falling back to the original history when the summary is empty or fails). API routes, short messages, unknown windows and engines that cannot count pass through. The runtime remembers the last measured `contextTokens` per chat as pressure and clears it on `forget` and `resetSession`. | Matches the host's fit decisions without a second tokenizer or a new UI frame; a refused message never reaches the engine and a near-full chat gets room before the next request. |
| 2026-12-22 | `measureOwnUsage` in `own-fit.mjs` turns each model usage report into measured pressure: OpenAI `prompt_tokens` / `completion_tokens` / `total_tokens` (and Anthropic input/cache fields) give `context` = the prompt plus the reply, never below the prompt or a reported total. The own loop emits the existing `{ type: 'context', contextTokens, contextMax }` frame after every model request, updates the cached chart pressure, and feeds the turn guard the measured value; at 93% of a local window the guard fires before the response's tool calls run, so no further request or card starts. | Reuses the page's context meter with real engine figures instead of the old character estimate, keeps the guard from continuing on a nearly full window, and gives P3.3 a measured pressure baseline. |
| 2026-12-22 | New `own-compaction.mjs` compacts OpenAI-format own messages: old tool results outside the newest tool-call/result group become a short placeholder without a model call, then the older messages before the newest user message are condensed by one auxiliary call (or a bounded deterministic recap when the request would not fit the window, the call stalls past `summaryTimeoutMs`, fails or returns empty). The newest user message and every tool-call/result pair stay whole; the summary request carries `SUMMARY_LANGUAGE_RULE`. The own loop runs this between tool rounds when measured pressure reaches `fitThreshold` (emitting a compacted note); `/compact` is delegated by the bridge to the own runtime, reports engine-counted before/after percentages (estimate when the count is unavailable) or "nothing older", and keeps the summary marker for later turns until `forget`/`resetSession`. P3.1's pre-send summary now also saves the same marker, so the next turn sends the summary plus later messages instead of repeating the old history. | Gives long local chats room without a refusal loop or split tool pairs, keeps `/compact` and its measured figures on the own runtime, and makes a stalled or over-budget summary deterministic instead of hanging; the saved marker keeps multi-turn chats from regrowing the same full history after each summary. |
| 2026-12-23 | P3.4's real-engine run is a standalone script, `apps/host/scripts/own-p34-long-context.mjs`. It reads an already loaded engine on `127.0.0.1:8080` (or `--base-url`), requires a loaded model with at least 64K, sizes dense turns from the engine count endpoint, drives the own runtime with tools off at 32K and 64K, and writes a JSON report with model, quantization, hardware, app version and engine version. It never starts, stops or loads a model, records no timing or tokens-per-second fields, and states that it makes no speed claim. | Makes the blocked real run repeatable without changing the user's engine or inventing a speed number; the script cannot mark P3.4 done until it is run against a real loaded model. |
| 2026-12-23 | `own-request.mjs` and `own-model.mjs` accept optional `temperature` and `stop` fields (absent by default; the own loop passes neither). The P3.4 script asks each normal turn for one short confirmation sentence with `temperature: 0` and `stop: ['\n', 'Context-window check']`; summary turns keep no stop sequence. | The local model sometimes continued the patterned transcript after its short reply (writing the next round and copying the reference text) until the token cap. Greedy decoding plus a line/round stop makes the long-context proof repeatable without changing production requests or the app's default path. |
| 2026-12-23 | P4.1 adds `own-tools-web.mjs` with `web_search` (group `search`) and `web_fetch` (group `fetch`). Search reuses `createDuckDuckGoSearch` (DuckDuckGo with Bing as the second source, its pacing, cache and cooldown) and the keyed Exa/Perplexity providers, plus `createDeepSeekSearch` in `web-search-keyed.mjs` for the DeepSeek Search API (`/v1/tools/search`); a keyed service without its key falls back to DuckDuckGo. Fetch accepts only public http/https URLs: literal IPs and every DNS answer are checked against localhost, private, loopback, link-local, documentation, multicast and reserved ranges; the connection is pinned to the validated public IP with a fixed DNS callback (`requestPinnedPage`/`pinnedDnsLookup`) so a second answer cannot move the socket (no DNS rebinding), while the host name stays for the Host header and TLS; each redirect is validated and pinned again to its own target; timeout 15 s, body cap 512 KB, text pages only. Failures are plain sentences with the technical text behind `Details:` and keep codes such as `WEB_RATE_LIMITED`. `adjudicate` takes `skipAsk` and `webAllowed`: Manual asks once per chat in memory (`webAllowed` cleared on reset/forget), a yes covers `web_search` and `web_fetch`, deny or no answerer returns `WEB_REFUSAL` (`web-refused`), Plan refuses with `PLAN_REFUSAL`, Bypass and the Settings `webWithoutAsking` switch allow. The search key joins the turn's redaction secrets and is never written to a profile, card or frame; the bridge forwards `searchMock` to the own runtime for tests. | Gives the own loop the same search sources, politeness and web approval behaviour as the Harness without changing the default path; the safe fetch refuses local/private targets and reports network failures in plain words. |

## Evidence log

P1.1 is the first own-loop implementation task marked done. The roadmap itself is a plan, not evidence of
a working own loop; add rows here as tasks finish:

| Date | Task | Command or check | Observed result |
| --- | --- | --- | --- |
| 2026-12-22 | Roadmap written | — | Plan only; no own-loop code exists yet. |
| 2026-12-22 | P0.1 | Link, LF and trailing-whitespace check with Node on both docs; `git diff --check -- docs/AGENT_ROADMAP.md` | Design note written; links resolve; both docs are LF with no trailing whitespace; diff check exit 0; 37 tasks, 1 done. Docs only; no app tests run. |
| 2026-12-22 | P0.2 | From `apps/host`: `node --test tests/agent-frame-contract.test.mjs tests/agent-events.test.mjs tests/turn-frames.test.mjs tests/live-frame.test.mjs tests/turn-stream.test.mjs tests/stream-framing.test.mjs`; roadmap LF and trailing-whitespace check; `git diff --check` | New pure test covers `start`, `delta`, `reasoning`, `agent-tool` upserts (running, proposed, approved, denied, Plan-refused, error, done), `notice`, `done` and `error`; existing frame tests passed unchanged. Combined run: 39 tests, 38 passed, 1 skipped (Harness-backed, `NOSTROMA_HARNESS_DIR` unset), 0 failed. Roadmap LF, no trailing whitespace; `events.mjs` CRLF preserved; diff check exit 0. |
| 2026-12-22 | P0.3 | From `apps/host`: `node --test tests/agent-runtime-switch.test.mjs tests/agent-status.test.mjs && npm run typecheck`; docs LF/links/trailing-whitespace check; `git diff --check` | Pure tests cover the exact `own` opt-in, unset/empty/`harness`/`off`, invalid values logging once, Harness status preserved with `selectedRuntime: 'harness'`, own stub status reported as `own` with the Harness path untouched, and own turn delegation/fail-closed. 22 tests: 21 passed, 1 skipped (Harness-backed, `NOSTROMA_HARNESS_DIR` unset), 0 failed; typecheck exit 0. `agent-bridge.mjs` CRLF preserved; docs LF with valid links and no trailing whitespace; diff check exit 0. |
| 2026-12-22 | P0.4 | From `apps/host`: `node --test tests/gate-policy.test.mjs tests/gate-readonly.test.mjs tests/gate-fail-closed.test.mjs tests/gate-diff-preview.test.mjs tests/agent-tools-settings.test.mjs tests/agent-tools.test.mjs tests/checkpoint-shell.test.mjs tests/web-ask.test.mjs tests/project-checks-prompt.test.mjs tests/turn-review.test.mjs && npm run typecheck`; `git diff --check` | `gate-policy.mjs` holds the pure decisions, look-only shell table, `isLookOnly` and `adjudicate`; the Harness plugin imports and re-exports them and its `apply` section is unchanged. New direct tests cover look-only commands, Manual asks, Plan refusals, Bypass, scoped workspace denial and fail-closed mode handling. 93 tests: 78 passed, 15 skipped (Harness-backed, `NOSTROMA_HARNESS_DIR` unset), 0 failed; typecheck exit 0; plugin CRLF preserved. |
| 2026-12-22 | P1.1 | From `apps/host`: `node --test tests/own-loop.test.mjs tests/agent-runtime-switch.test.mjs tests/agent-frame-contract.test.mjs && npm run typecheck`; `git diff --check` | New `own-sessions.mjs`, `own-model.mjs` and `own-loop.mjs`; the bridge selects the runtime per chat and builds the real own runtime lazily. Scripted-worker tests cover SSE text/reasoning/usage and HTTP errors, `queued`/`start`/`delta`/`done` frames, session record shape and stable system prompt, Stop -> one cancelled `done`, own-record selection with the flag unset, and Harness winning a two-store conflict with one log line. 22 tests: 22 passed, 0 failed, 0 skipped; typecheck exit 0; diff check exit 0; `agent-bridge.mjs` CRLF preserved. |
| 2026-12-22 | P1.2 | From `apps/host`: `node --test tests/own-tools.test.mjs && npm run typecheck`; `git diff --check` | New `own-tools.mjs` registry with canonical OpenAI schemas, Settings group and platform/context availability filtering, `path` -> `file_path` alias and numeric-string coercion, readable validation errors (`unknown_tool`, `tool_unavailable`, `invalid_arguments`), JSON-string handler results and caught `tool_error` failures. Registry tests cover every case. 6 tests: 6 passed, 0 failed, 0 skipped; typecheck exit 0; diff check exit 0. |
| 2026-12-22 | P1.3 | From `apps/host`: `node --test tests/own-file-tools.test.mjs && npm run typecheck`; `git diff --check` | New `own-tools-fs.mjs` with `read`, `write`, `edit`, `glob` and `grep`; tests cover line and character pagination with `nextOffset`, nested atomic writes with verified hashes, read-before-overwrite and stale-hash refusal, unique and `replace_all` edits, glob/grep sorting, filters and 1,000/200/60,000 caps, binary and skipped-folder handling, traversal/outside/symlink/device-name refusal, and missing-workspace errors. 12 tests: 12 passed, 0 failed, 0 skipped; typecheck exit 0; diff check exit 0. |
| 2026-12-22 | P1.4 | From `apps/host`: `node --test tests/own-shell.test.mjs tests/agent-events.test.mjs tests/external-env.test.mjs tests/system-ca.test.mjs && npm run typecheck`; `git diff --check` | New `safe-env.mjs` shared with `harness-runtime.mjs` and `own-tools-shell.mjs` with platform shell naming, clean environment allow-list, exit codes, 64,000-character cap with truncation marker, timeout and abort child-tree cleanup. PowerShell and POSIX branches both ran on this Windows machine; environment tests stayed green. 34 tests: 34 passed, 0 failed, 0 skipped; typecheck exit 0; `harness-runtime.mjs` CRLF preserved; diff check exit 0. |
| 2026-12-22 | P1.5 | From `apps/host`: `node --test tests/own-tool-rounds.test.mjs tests/own-loop.test.mjs tests/own-tools.test.mjs tests/own-file-tools.test.mjs && npm run typecheck`; `git diff --check` | New `own-tool-rounds.test.mjs` proves real read/write through the scripted worker and bridge, duplicate look-only reuse with at most four concurrent and ordered results, sequential changing calls, malformed/unknown error results, the 64-round cap with one no-tools call, cut calls ending in a plain error, the model client filtering cut tool calls, and Stop between phases. 33 tests: 33 passed, 0 failed, 0 skipped; typecheck exit 0; diff check exit 0. |
| 2026-12-22 | P1.6 | From `apps/host`: `node --test tests/own-approvals.test.mjs tests/own-tool-rounds.test.mjs tests/own-loop.test.mjs tests/own-tools.test.mjs tests/own-file-tools.test.mjs tests/gate-policy.test.mjs && npm run typecheck`; `git diff --check` | New `own-approvals.test.mjs` proves Manual `running/proposed/running/done`, nothing runs before yes, deny and Stop leave no side effect, Plan refuses without `proposed` and still runs reads, Bypass runs, no answerer denies, mode changes settle pending approvals, workspace scope holds in Bypass, the first-turn unsupported-groups notice appears once, and bridge pending/pendingAll/status/approve/deny work for an own chat. 54 tests: 54 passed, 0 failed, 0 skipped; typecheck exit 0; `agent-bridge.mjs` CRLF preserved; diff check exit 0. |
| 2026-12-22 | P1.7 | From `apps/host`: `node --test tests/own-budget-guard.test.mjs tests/own-approvals.test.mjs tests/own-tool-rounds.test.mjs tests/own-loop.test.mjs tests/own-tools.test.mjs tests/own-file-tools.test.mjs tests/gate-policy.test.mjs && npm run typecheck`; `git diff --check` | New `own-budget.mjs` and `own-budget-guard.test.mjs` prove full output spilled before the completion card, bounded 4,000-character preview with path and note, turn pruning with spill pointers and truncation notes before the next model call, redacted displayed arguments/pending reasons/card results, two steers then a plain stop for repeated calls and A/B/A cycles, spill cleanup on `forget` and old-spill pruning at runtime start. 61 tests: 61 passed, 0 failed, 0 skipped; typecheck exit 0; diff check exit 0. |
| 2026-12-22 | P2.1 | From `apps/host`: `node --test tests/own-prompt.test.mjs tests/own-loop.test.mjs tests/own-budget-guard.test.mjs tests/own-approvals.test.mjs tests/own-tool-rounds.test.mjs tests/own-tools.test.mjs tests/own-file-tools.test.mjs tests/gate-policy.test.mjs tests/project-instructions.test.mjs && npm run typecheck`; `git diff --check` | New `own-prompt.mjs` and `own-prompt.test.mjs` prove the switch-off base prompt reads nothing, switch-on sends `AGENTS.md` and `CLAUDE.md` from the chat folder only (never parent or outside folders), the 64 KB cap keeps the first 64 KB and drops the rest, a chat without instruction files gets the base prompt, and the system prompt stays byte-identical across turns after file edits and switch changes until `forget`. 69 tests: 69 passed, 0 failed, 0 skipped; typecheck exit 0; diff check exit 0. |
| 2026-12-22 | P2.2 | From `apps/host`: `node --test tests/own-cut-draft.test.mjs tests/own-tool-rounds.test.mjs tests/own-loop.test.mjs tests/own-prompt.test.mjs tests/own-budget-guard.test.mjs tests/own-approvals.test.mjs tests/own-tools.test.mjs tests/own-file-tools.test.mjs tests/gate-policy.test.mjs tests/project-instructions.test.mjs && npm run typecheck`; `git diff --check` | New `own-cut-draft.test.mjs` proves tool-call deltas reach the draft builder, a large write streams growing draft frames and stores the exact final file, a cut write is announced once and retried into a small write on disk, a reply cut every time is retried twice then ends with `finishReason: 'length'` and `cut` info while no half-written file exists, and a cut text reply is nudged once and finishes normally. 74 tests: 74 passed, 0 failed, 0 skipped; typecheck exit 0; diff check exit 0. |
| 2026-12-22 | P2.3 | From `apps/host`: `node --test tests/own-turn-guard-errors.test.mjs tests/own-cut-draft.test.mjs tests/own-tool-rounds.test.mjs tests/own-loop.test.mjs tests/own-prompt.test.mjs tests/own-budget-guard.test.mjs tests/own-approvals.test.mjs tests/own-tools.test.mjs tests/own-file-tools.test.mjs tests/gate-policy.test.mjs tests/project-instructions.test.mjs && npm run typecheck`; `git diff --check` | New `own-errors.mjs` and `own-turn-guard-errors.test.mjs` prove context/credentials/4xx failures are plain and permanent with raw details, transient failures retry twice with 100/200 ms backoff and real HTTP 503 recovery, exhausted retries end in one plain error, context overflow keeps `FIT_TEXT.full` with code `CONTEXT_WINDOW_EXCEEDED`, three failed searches stop with the shared searches-failed note, a plan rewritten four times stops before its fourth tool, context at 93% and no answer at 90% emit the context note, and a quiet answer emits the empty note. 82 tests: 82 passed, 0 failed, 0 skipped; typecheck exit 0; diff check exit 0. |
| 2026-12-22 | P2.4 | From `apps/host`: `node --test tests/own-reasoning-pictures.test.mjs tests/own-turn-guard-errors.test.mjs tests/own-cut-draft.test.mjs tests/own-tool-rounds.test.mjs tests/own-loop.test.mjs tests/own-prompt.test.mjs tests/own-budget-guard.test.mjs tests/own-approvals.test.mjs tests/own-tools.test.mjs tests/own-file-tools.test.mjs tests/gate-policy.test.mjs tests/project-instructions.test.mjs && npm run typecheck`; `git diff --check` | New `own-request.mjs` and `own-reasoning-pictures.test.mjs` prove local requests carry `chat_template_kwargs` (`enable_thinking`, `reasoning_effort`, Off false, Medium default, Max high, no-medium table), API connections keep their default, unknown or unavailable levels drop silently, route data declares picture input, pictures reach a vision local model and a vision-on API model, and a model with pictures off receives no image part or image bytes in current or historical messages. 88 tests: 88 passed, 0 failed, 0 skipped; typecheck exit 0; diff check exit 0. |
| 2026-12-22 | P2.5 | From `apps/host`: `node --test tests/own-*.test.mjs tests/phone-bridge.test.mjs && npm run typecheck`; `git diff --check` | New `own-resume-entrypoints.test.mjs` (6 tests) proves live attach sends one resumed start, resync and current frames without replaying deltas and stops the old page; a closed tab leaves the turn running, returns the detached result and lets a late attach receive its end once by `requestId`; a pending approval survives the closed stream, attach resends the `proposed` card and approve completes the write; the scheduled task runner runs Plan/Manual/Bypass and Stop on the own runtime and forgets each task chat; the paired phone bridge runs, approves and stops turns through the facade on the own runtime; and an own chat keeps its runtime, session id and folder across a bridge restart with the flag unset. 100 tests: 100 passed, 0 failed, 0 skipped; typecheck exit 0; diff check exit 0. |
| 2026-12-22 | P2.6 | From `apps/host`: `node --test tests/own-*.test.mjs tests/phone-bridge.test.mjs && npm run typecheck`; `git diff --check` | New `own-changed-files.test.mjs` (2 tests) proves `write` and `edit` return the hash of the bytes read back from disk and stale edits/writes fail with `stale_read` leaving the file untouched and no temporary file behind; a scripted own turn with read, edit and write emits `deliverable` frames (changed/created) before the closing `done`, returns the same list in `changedFiles`, writes the expected files on disk, and every write/edit card result carries the on-disk SHA-256 hash. 102 tests: 102 passed, 0 failed, 0 skipped; typecheck exit 0; diff check exit 0. |
| 2026-12-22 | P3.1 | From `apps/host`: `node --test tests/own-message-fit.test.mjs`; `node --test tests/own-*.test.mjs tests/phone-bridge.test.mjs && npm run typecheck`; `git diff --check` | New `own-fit.mjs` and `own-message-fit.test.mjs` (8 tests) prove send/summarize/too-large follow the shared arithmetic, carried history can fail while the message alone fits, count failures, API routes, short messages and unknown windows pass through, and the summary helper sends one auxiliary call with the language rule and rejects empty work; a 110 KB message in a 32K window emits `CONTEXT_MESSAGE_TOO_LARGE` with key/values/tokens/window and zero model requests, an engine without `count_tokens` lets the same message through, a short message is not counted and a normal long message is sent once, a near-full chat sends a summary instead of earlier history with the compacted note, and an empty summary falls back to the original history without the note. 110 tests: 110 passed, 0 failed, 0 skipped; typecheck exit 0; diff check exit 0. |
| 2026-12-22 | P3.2 | From `apps/host`: `node --test tests/own-context-pressure.test.mjs tests/own-loop.test.mjs tests/own-message-fit.test.mjs`; `node --test tests/own-*.test.mjs tests/phone-bridge.test.mjs && npm run typecheck`; `git diff --check` | New `own-context-pressure.test.mjs` (3 tests) proves usage parsing gives prompt and reply separately with context never below the prompt (even with a smaller reported total), a scripted tool round emits one `context` frame after each of the two model requests with measured values and a closing done carrying the same figures, and a guard test with real usage fields stops at 9350/10000 (90% prompt + 350 reply), emits the out-of-room sentence, starts no tool card and makes no second request. Updated `own-loop.test.mjs` expects the new context frame. 113 tests: 113 passed, 0 failed, 0 skipped; typecheck exit 0; diff check exit 0. |
| 2026-12-22 | P3.3 | From `apps/host`: `node --test tests/own-compaction.test.mjs tests/own-message-fit.test.mjs`; `node --test tests/own-*.test.mjs tests/phone-bridge.test.mjs && npm run typecheck`; `git diff --check` | New `own-compaction.mjs` and `own-compaction.test.mjs` (7 tests) prove old tool output is pruned before the auxiliary summary (placeholder, not full output), a single long turn prunes old results with zero model calls, pairs stay intact across compaction, a stalled or over-budget summary falls back to a deterministic recap, the summary request carries `SUMMARY_LANGUAGE_RULE`, `/compact` on the own runtime emits measured before/after percentages (28% -> 2%), a second `/compact` says nothing older without a model call, the saved summary replaces old history on the next turn, automatic compaction runs between tool rounds at the local threshold, and the bridge delegates `/compact` to the own runtime. 120 tests: 120 passed, 0 failed, 0 skipped; typecheck exit 0; diff check exit 0; `agent-bridge.mjs` CRLF preserved. |
| 2026-12-22 | P3.4 (scripted part) | From `apps/host`: `node --test tests/own-long-context.test.mjs`; `node --test tests/own-*.test.mjs tests/phone-bridge.test.mjs && npm run typecheck`; `git diff --check` | New `own-long-context.test.mjs` (2 tests) runs nine dense rounds against the scripted worker with a real 32K window and again with a real 64K window (`window` refusal plus `charsPerToken: 2`): every round ends with `done` and no error, no request is refused, older history is summarized before the window fills and the chat gets a compaction note. 122 tests: 122 passed, 0 failed, 0 skipped; typecheck exit 0; diff check exit 0. Real local engine run: NOT RUN. No model was loaded or launched in this session; no model, quantization, hardware or version measurement was taken and no speed claim is made. This machine has an NVIDIA GeForce RTX 5060 Ti (16,311 MiB) visible to `nvidia-smi`. P3.4 stays blocked until a loaded Nostroma engine and model are available for the 32K/64K run. |
| 2026-12-23 | P3.4 (real engine) | From `apps/host`: `node scripts/own-p34-long-context.mjs`; `node --check scripts/own-p34-long-context.mjs`; `node --test tests/own-model.test.mjs tests/own-reasoning-pictures.test.mjs tests/own-message-fit.test.mjs`; `npm run typecheck`; `git diff --check` | Real run passed: 32K 9/9 rounds (normal requests 9, summary requests 1, summary replies 1, compaction notes 1, peak 15706/32768); 64K 9/9 rounds (normal requests 9, summary requests 2, summary replies 2, compaction notes 2, peak 23341/65536); zero errors; report `docs/p34-long-context-real-20261223-072708Z.json`. Model `qwen4-ud-q4_k_xl`, quantization `UD-Q4_K_XL`, loaded context 65536, engine 0.1.62, app 0.2.17; NVIDIA GeForce RTX 5060 Ti 16311 MiB driver 621.47, CPU Intel i7-11700F, 63.9 GiB RAM, win32 10.0.26200 (x64). No speed claim. 14 focused tests passed; typecheck and diff check exit 0. |
| 2026-12-23 | P4.1 | From `apps/host`: `node --test tests/own-web.test.mjs tests/own-approvals.test.mjs tests/own-turn-guard-errors.test.mjs tests/gate-policy.test.mjs tests/web-search.test.mjs`; `node --test tests/own-*.test.mjs tests/phone-bridge.test.mjs && npm run typecheck && git diff --check` | New `own-web.test.mjs` (8 tests) proves the own `web_search` reuses DuckDuckGo pacing/cache and Exa/Perplexity/DeepSeek keys (key absent from results), fallback without a key, plain `WEB_RATE_LIMITED`/`WEB_PROVIDER_ERROR` messages, safe `web_fetch` refusing localhost/private IPv4/IPv6/DNS/redirects, public page text extraction, redirect/offline/PDF errors, `web_fetch` connecting to the validated public IP with one DNS answer per target, redirect targets validated and pinned again, and a private redirect target never requested (no DNS rebinding; `pinnedDnsLookup` returns only the validated address), Manual once-per-chat approval covering both web tools, deny/no-answerer `WEB_REFUSAL`, Plan denial, Bypass and `webWithoutAsking`, and a real limited `web_search` stopped by the guard after three failures (3 requests). `own-approvals.test.mjs` and `own-tool-rounds.test.mjs` expect the new web tools and no web notice. Focused run: 48 tests passed, 0 failed; own/phone run: 130 tests passed, 0 failed; typecheck exit 0; diff check exit 0. Pretend web only; no live network test and no real-model run. |

## Useful checks

Run these from `apps/host` unless a task says otherwise. Focused names are forwarded to `node --test`;
Harness-backed tests need `NOSTROMA_HARNESS_DIR=<checkout>` and report skipped tests when it is absent.

- Type check: `npm run typecheck`
- Pure frame and event tests: `npm test -- --test-name-pattern "agent-frame-contract|agent-events|turn-frames|turn-stream|stream-framing"`
- Runtime switch and status tests: `npm test -- --test-name-pattern "agent-runtime-switch|agent-status"`
- Gate and mode tests: `npm test -- --test-name-pattern "agent-modes|agent-tools|gate-policy|gate-readonly|gate-fail-closed|gate-diff-preview"`
- Context, guard and cut tests: `npm test -- --test-name-pattern "agent-context|agent-turn-guard|reply-cut|oversize"`
- Host agent tests (Harness built): `NOSTROMA_HARNESS_DIR=<checkout> npm test -- --test-name-pattern "agent-bridge|agent-host|agent-plan|agent-tasks"`
- Full host suite: `npm test` (slow; use the focused checks while a task is in progress)
