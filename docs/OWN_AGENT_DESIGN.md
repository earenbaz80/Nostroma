# Design: Nostroma's own agent loop

**Status:** agreed for P0.1 on 22 December 2026; the own loop became the default in P5.3 on 23 December 2026. This note fixes the contracts for the own loop.
**Plan:** [AGENT_ROADMAP.md](AGENT_ROADMAP.md).
**Compatibility rule:** the own loop is the default since P5.3. It sits behind the existing agent
bridge and emits the same NDJSON frames to the same routes. The DeepSeek Harness is an explicit option
(`NOSTROMA_AGENT=harness`).

## Decision summary

| Decision | Choice |
| --- | --- |
| Runtime switch | `NOSTROMA_AGENT`. Unset, empty and `own` select the own loop for new chats (the default). Exact value `harness` selects the Harness; the existing `off` value stays recognised (the route keeps the agent-off behaviour for `off`). Any other value logs one warning and uses the own loop. Read once through `envVar('AGENT')` when the bridge is built; a change needs a host restart. The selected runtime is reported in `status().selectedRuntime` (`harness` or `own`). |
| Runtime per chat | One runtime for the life of a chat. A new chat takes the runtime from the switch. An existing Harness chat stays on the Harness and resumes there, or fails with the plain component-missing message when the Harness is unavailable; it never switches silently to the own loop. An existing own chat stays on the own loop. A turn never switches runtime halfway. |
| Canonical tool names | `read`, `write`, `edit`, `glob`, `grep`, and the platform shell: `pwsh` on Windows, `bash` elsewhere. Arguments use `file_path`, `old_string`, `new_string` and `content`, matching the existing cards and gate previews. |
| Tool rounds | At most 64 model rounds per user turn, followed by one final model call with no tools. The final call must produce a text answer; any tool call in it is discarded. |
| Result budgets | 100,000 characters per tool result and 200,000 per turn. Larger results spill to disk and return a 4,000-character preview (40% head, 60% tail) plus the spill path. |
| Spill directory | `<dataDir>/agent/own/spill/<sessionId>/<callId>.txt`, private to the user's account. Files older than 7 days are removed when the bridge starts; a chat's spill folder is removed when its session is forgotten. |
| Own session store | `<dataDir>/agent/own/sessions.json`, separate from the Harness `sessions.json`, written with a temporary file and rename. Phase 1 stores metadata only; transcript and resume arrive in P2.5. |
| Shared gate | Pure decisions and the look-only shell table move to `apps/host/server/agent/gate-policy.mjs`. The Harness plugin imports them and keeps its approvals, snapshots, helpers and web handling. The own loop calls the same decisions directly. |
| Phase 1 model routes | Local ready instances and saved `openai-chat` API connections. Other protocols return a plain error until an adapter exists; there is no silent fallback to the Harness or to the direct chat path. |
| Search implementation | Dependency-free Node file walker (`own-repo.mjs`) and matcher for `glob` and `grep`; since P6.1 the walk follows root and nested `.gitignore` rules and skips `.git`, `.hg`, `.svn` and `node_modules`. No `ripgrep` requirement. |
| Project checks after edits | On by default through Settings -> Tools -> Project checks (`checksAfterEdit`); an explicit saved `false` turns it off. `own-verify.mjs` reads `package.json` scripts `check` and `test` (deduped, in that order), runs them after a successful round with a code edit (`isCodePath`: docs, images, archives and lockfiles do not trigger it) through the same gate and card as a shell call (Manual asks; Bypass runs; Plan cannot reach it because edits are refused), keeps up to 20 failure lines and 2,000 characters, adds the turn's changed-file summary plus `git diff --stat` in a work tree, and appends the result as a user message for the next model round. `passed` is true only after a real exit code 0; a missing script, denial, cancellation, timeout or spawn failure is never a pass. After two nudges without a fresh passing check the turn closes as `verification-blocked`, never as a normal success; the trace `tool` event records `exitCode`. The prompt gets one checks line only when the switch is on. |
| Shell workspace boundary | `own-shell-policy.mjs` runs inside the own loop before a model-issued shell call, including helper calls. It allows a canonical project check only when this turn did not write or edit `package.json`, check config, test files or the script the check runs; it allows a direct workspace script only when the file was not written or edited in this turn; and it allows read-only look commands whose path operands stay inside the workspace. Every other command is refused, and `.env`/key references are also caught after joining concatenated string literals (`'.e'+'nv'`). The low-level shell tool still fixes the workspace as `cwd` and keeps the cleaned environment. `git worktree list [--porcelain]` is an allowed read-only look command; `add`, `remove`, `prune`, `move`, `lock` and `unlock` stay refused. In the kernel bubblewrap sandbox, look commands, project checks and direct scripts mount a read-only git metadata view with a sanitized config (no remotes, submodules, include files, aliases, hooks or url/credential/token keys); a linked worktree mounts its gitdir and common dir there too. The AppContainer mirror has no `.git`. This blocks the model from running code it authored in the turn; it is not a kernel sandbox for the project's own unchanged checks. |
| Native plans | In the own runtime, a planning turn (`/plan` or `planTask`) parses the numbered reply with `parsePlan`, saves it in the shared `PlanStore` (`<dataDir>/agent/plans.json`) and emits a `plan` frame (`event: proposed`). Starting a plan (`planRun`) emits `plan-step` frames, marks each step running/done with a short summary, persists states in the same store and emits `plan` updates; `once: true` stops after the first step. The bridge and own runtime share one `PlanStore` instance. |
| Rollback | Set `NOSTROMA_AGENT=harness` and restart. New chats use the Harness. Existing own chats keep the own runtime so no live chat changes halfway. Remove `NOSTROMA_AGENT` (or set it to `own`) and restart to return new chats to the own loop; existing Harness chats keep the Harness. |

## Scope of the first slice

Phase 1 delivered a usable opt-in coding turn: text streaming, six tool names covering five coding
capabilities, Manual/Plan/Bypass approvals, Stop, result budgets and spill, and the existing frames.

Deferred on purpose: project instructions and prompt files (P2.1), large-write draft frames and cut
recovery (P2.2), retries and turn guard (P2.3), reasoning and pictures (P2.4), durable resume and
reattachment (P2.5), context fit and compaction (P3), web, skills, to-do, questions, MCP/custom tools,
browser, helpers, goals, tasks, background jobs and turn review (P4).

In Phase 1, `/goal`, `/plan`, `/research`, `/learn` and `/compact` do not run on an own chat. The
bridge emits one plain `notice` saying the command is not available yet with the own agent, and does
nothing else. Pictures attached to an own-chat message are refused with a plain `error`; they are never
silently dropped. Enabled-but-unported tool groups (web, MCP, browser, helpers, and so on) are left out
of the own model schema, and the first own turn names them in one `notice` frame.

## Architecture and facade

`agent-bridge.mjs` stays the public surface used by routes, tasks and the phone bridge. It selects a
runtime per chat and keeps the existing state it already owns (active turns, pending approvals, Stop,
status). The own runtime is built by `own-loop.mjs`; it does not know about HTTP requests, NDJSON
sockets or chat storage.

Facade methods used by routes keep their signatures:

- **Phase 1 own support:** `runTurn`, `stop`, `approve`, `pendingFor`, `status`, `isRunning`,
  `workingFolder`, `sessionOf`, `turnOf`, `forget`, `close`. `status()` keeps its current fields and
  adds `selectedRuntime` (`harness` or `own`).
- **Running turn state:** shared bridge code still reports turns through `onTurn`, answers
  `approve({ chatId, callId, decision })`, and lists waits through `pendingFor`/`pendingAll`.
- **Not ported yet:** `attach` (live takeover), queue messages, questions, goals, plans, helpers,
  compact/research/learn commands, tasks and phone entry points return a typed
  `own-unsupported` error or notice on an own chat. They do not call the Harness behind the facade's
  back.

P0.3 exposes an optional `ownRuntime` argument to `createAgentBridge`; tests pass a status stub there,
and P1.1 replaces that stub with the real own runtime. `NOSTROMA_AGENT` is read when
`createAgentBridge` builds its runtime selection. The selection checks the own session store first: a chat with an own record uses the own loop, a chat with a Harness record
uses the Harness. Only a chat with neither record consults the switch. If corrupt state leaves records in
both stores, the Harness record wins and the conflict is logged; the own runtime never adopts a
Harness chat.

With `NOSTROMA_AGENT=harness`, the Harness path stays byte-identical: no own runtime is constructed,
no own session or spill folder is created, and the existing Harness readiness and direct-chat fallback
rules do not change. When the own loop is selected (the default), no Harness process is started for new
chats and no Harness profile is built for them. An own turn that fails emits an `error` frame and leaves
the chat on the own runtime; it does not fall back to the Harness or to the tool-less direct chat path
mid-chat. An existing Harness chat under the default own loop, or an existing own chat under explicit
Harness, keeps its chosen runtime; if the Harness component is missing, the old Harness chat ends with
the existing plain component-missing message.

## Session record and storage

Own state lives under `<dataDir>/agent/own/` next to the Harness state, never inside it:

```text
<dataDir>/agent/own/
  sessions.json                         map: chatId -> own session record
  spill/<sessionId>/<callId>.txt        full tool output over budget
```

Each value in `sessions.json` is a small JSON record:

```json
{
  "version": 1,
  "runtime": "own",
  "sessionId": "uuid",
  "cwd": "C:/work/project",
  "createdAt": "2026-12-22T10:00:00.000Z",
  "updatedAt": "2026-12-22T10:05:00.000Z"
}
```

- Records hold identifiers and the working folder only, never message text, tool output or credentials.
- Writes use a temporary file in the same folder followed by rename, like the Harness `sessions.json`.
  A failed write leaves the previous file intact and fails the turn with a plain error.
- `cwd` is taken from the turn's `workspacePath` (resolved by the host). If the chat folder changes,
  the record is updated and the read-version cache is cleared, so edits must re-read files in the new
  folder.
- `forget(chatId)` removes the record and that chat's spill folder when no turn is active. Chat
  deletion calls it; a failure to remove spill files is logged, not fatal.
- The session record still holds identifiers and the folder only. The turn journal
  (`own-turn-journal.mjs`, `<dataDir>/agent/own/turns/<chat>.json`, atomic rename) keeps the
  messages, the turn state and the tool round in flight. Each tool result is saved under its call
  id before the round is committed. At host start (once a model route is ready)
  `resumeInterrupted()` resumes turns still marked `running`: saved results are kept, and a tool
  call that was in flight is answered to the model as `interrupted` instead of being run again.
  A finished resumed answer is saved into the chat by the host's `onResume` callback. Pending
  approval cards are not restored as cards; their call is answered as interrupted.

Spill files contain tool output, which may include local data. They use private file permissions and
are local only. The model receives a bounded preview and the path in the tool result; `read` stays
confined to the chat workspace, so the path is for the person, not a file the model can open. Cleanup
runs at bridge start (files older than 7 days) and on `forget`. A person may delete the spill folder at
any time; a missing spill file never breaks a turn.

## Model client and request shape

`own-model.mjs` is a small streaming OpenAI Chat Completions client for Phase 1. It reuses the bridge's
existing route data:

- **Local route (`choice.instanceId`):** the ready local instance from `localInstances()`, using its
  `baseUrl`, `modelId`, `key` (when present) and context size. No key is written to disk or logs.
- **API route (`choice.connectionId`, `choice.modelId`):** a saved connection whose protocol is
  `openai-chat`, using its saved base URL, key and model record. `anthropic` and `openai-responses`
  return a plain `error` (`own-route-unsupported`) that says to pick an OpenAI-compatible model or
  switch back to the Harness. P2.4 adds the remaining protocols and thinking settings.

The request is `POST <baseUrl>/chat/completions` with `stream: true`, `stream_options:
{ include_usage: true }`, `messages`, and `tools` (JSON schemas for the available tools only). The
client accumulates `delta.content`, `delta.reasoning_content`/`delta.reasoning`, and streamed
`tool_calls` (by index, id, name and argument fragments) until `finish_reason`. Only complete,
parseable tool arguments leave the client; a call cut by the length limit is never executed. P2.2
adds cut recovery; Phase 1 ends the turn with a plain error when a tool call cannot be completed.

Provider-specific behaviour lives behind the stable adapter contract in `own-providers.mjs`
(`providerFor`, `providerContract`): request extras such as local `chat_template_kwargs`, picture
input, tool-argument repair, output clamping, prompt-token hints, small-step guidance and token
counting are queried through the adapter instead of `target.kind` checks in the loop. Adding a
protocol means adding one adapter.

P6.3 adds local-model tuning in `own-local.mjs`, applied only to local targets. Local argument
text in a code fence, with surrounding prose, comments, a double-encoded JSON string, raw
newlines/tabs in strings or trailing commas is repaired to a strict object; Qwen XML tool markup
left at the end of a string argument is stripped. Qwen-style `<tool_call><function=...>` blocks
emitted inside visible content are parsed back into real tool calls (`parseLocalXmlToolCalls`), so
valid local XML calls no longer trigger the markup runaway guard. A missing brace or quote is never invented, and
a reply cut by the length limit is still never executed. A local reply that ends normally with
empty arguments uses `{}` for a no-argument tool; one whose arguments still cannot be parsed goes
back to the model as an `invalid_arguments` tool error so the next round can retry. Inline think
tags in streamed content are split into `reasoning` frames and answer text, `reasoning_details` is
accepted, and local `max_tokens` is clamped in `streamChat` to the room the reported context window
has left after the prompt estimate (or the previous measured pressure) and a small reserve. P6.3
additionally widens the argument alias table in `own-tools.mjs` (`filePath`, `old_str`, `text`,
`cmd` and similar names only when the schema defines the canonical argument).

Messages are assembled per turn:

1. A stable system prompt: the assistant is Nostroma working in the given folder on the given OS and
   shell, uses tools to inspect or change files, and never claims an action without a tool result.
   The prompt is byte-stable across rounds and turns in Phase 1; P2.1 adds project instructions and
   P6.1 lists nested `AGENTS.md`/`CLAUDE.md` paths only (never their contents) when the switch is on.
2. Cleaned host `history` (`user` and `assistant` text only, bounded) and the current user message.
3. For each tool round: the assistant message with `tool_calls`, followed by one `role: "tool"`
   message per call in original call order, with a JSON-string result.

Thinking, pictures, retries and token fitting follow in Phases 2–3. Phase 1 still echoes usage and
context figures when the server reports them.

## Tool contract and canonical tools

`own-tools.mjs` is the registry. A tool definition has a canonical name, description, JSON Schema
parameters, an availability check, and an `execute(args, context)` handler. `openAiSchemas(context)`
contains only tools that are enabled in Settings → Tools and available for the current folder. The
shell tool only appears for the current platform.

`runTool(name, rawArgs, context)` validates and coerces arguments before any side effect:

- Unknown tools and undeclared properties return a readable JSON error.
- Common aliases are normalised before validation (`path` for `file_path` when `file_path` is absent;
  `filePath`, `old_str`, `new_str`, `text` for `content`, `cmd` and similar local spellings when the
  canonical argument is in the schema; numeric strings for line and limit fields). The model sees
  only the canonical schema.
- Handlers return a JSON value; the registry serialises it to one JSON string. A thrown error or a
  validation failure becomes `{ "ok": false, "error": { "code", "message" } }`; tool exceptions never
  escape into the loop.

| Tool | Arguments | Contract |
| --- | --- | --- |
| `read` | `file_path`, optional `offset` (1-based line), `limit` (lines) | Default 200 lines, at most 2,000 lines and 32,000 characters per call. Returns numbered lines with `startLine`/`endLine`, total lines, `nextOffset` and a final footer naming the next `offset` when more remains. With project instructions on, a nested `AGENTS.md`/`CLAUDE.md` hint (`projectHint` and `instructionFile`) points to the nearest folder instructions. |
| `write` | `file_path`, `content` | Replaces or creates a file. An existing file needs a successful prior read in the session and an unchanged content hash; otherwise the write is refused. Atomic temporary file + rename in the same folder. Returns the verified hash. |
| `edit` | `file_path`, `old_string`, `new_string`, optional `replace_all` | Same read and version checks as `write`. `old_string` must match exactly once unless `replace_all` is true; zero or several matches change nothing. Returns the verified hash. |
| `glob` | `pattern`, optional `path` | Dependency-free, `.gitignore`-aware walk under the workspace; returns sorted relative paths, capped at 1,000 entries with a narrowing `hint` when capped. |
| `grep` | `pattern`, optional `path`, `glob`, `ignore_case`, `max_results` | Node regular-expression search over text files, `.gitignore`-aware for folders; returns `path:line: text`, capped at 200 matches or 60,000 characters with a narrowing `hint` when capped. Invalid patterns are tool errors. |
| `pwsh` / `bash` | `command`, optional `description`, `timeout_ms` | Runs in the chat workspace; default 120 s, maximum 600 s. On Windows: `powershell.exe -NoProfile -NonInteractive`; elsewhere `bash -lc` when present, else `/bin/sh -c`. The tool name follows the platform and the UI vocabulary. |

Project checks are not a model tool. When Settings -> Tools -> Project checks is on, `own-verify.mjs`
runs the `check`/`test` script from `package.json` after a successful round with a code edit (`isCodePath`), through
the shell card and shared gate, and sends the exit code, up to 20 failure lines and the changed-file/diff
summary back to the model as a user message. `passed` is true only for a real exit code 0.

All file tools resolve real paths and refuse traversal, symlink escapes, paths outside the chat
workspace, and Windows device names. `glob` and `grep` do not follow symlinks and skip `.git`, `.hg`,
`.svn`, `node_modules`, and paths matched by root or nested `.gitignore` files (comments, blank lines,
`/` anchoring, trailing `/` directory patterns, `**`, `*`, `?`, simple classes and `!` negations).
Shell output is capped and scrubbed: the child environment comes from the cleaned
allow-list extracted from `harness-runtime.mjs` (no credentials, no provider keys), and Stop or timeout
kills the whole child tree. Phase 1 does not accept a model-supplied working folder; the chat workspace
is always the shell's working folder.

Settings → Tools remains the source of truth for the `files`, `find` and `shell` groups. A switched-off
group removes its tools from the model schema. A tool narrowed to a workspace is refused outside it in
every mode by the shared gate.

## Loop, approvals and modes

One turn in `own-loop.mjs` runs this sequence:

1. Resolve the chat workspace and session record. Prepare the system prompt, history and tool schemas.
2. Check Stop, then call the model and stream `delta`/`reasoning` frames as they arrive. On a final
   text answer (no tool calls), emit `done`.
3. Validate every tool call. Duplicate calls (same name and canonical arguments) in one assistant
   message execute once and reuse the result for the duplicates. Malformed calls get an error result
   for the model; they do not run.
4. Split execution: if the message has any changing call, run all calls sequentially in model order;
   if all calls are look-only (`read`, `glob`, `grep`), run them concurrently, at most four at a time.
   Results stay in original call order. Shell calls are sequential even when the gate proves them
   read-only.
5. For each call, check Stop and the shared gate before any side effect. Emit the tool card
   (`running`), request approval when needed, execute, persist any spill file and result, then emit the
   completed card. Append the JSON result to the conversation. When Project checks is on and the round
   changed a file with `write` or `edit`, run the project's defined checks from `package.json` through
   the same gate and card as a shell call, keep the failure lines and diff summary, and append the
   result as a user message; a pass is claimed only after a real exit code 0.
6. Repeat from step 2. After round 64, make one final call with no tools and a short instruction to
   answer with what is known. Emit `done` after that answer. Stop between any two phases ends the turn
   with the cancelled `done` frame; running children are killed and waiting approvals are cancelled.

### Shared gate interface

`gate-policy.mjs` exports the pure policy; `plugins/nostroma-gate.mjs` imports and re-exports the
names existing tests use, and keeps its Harness-only `apply` behaviour. The shared exports are:

- `READ_ONLY_TOOLS`, `SHELL_TOOLS`, `WEB_TOOLS`, `WEB_REFUSAL`
- `isReadOnlyShell(command)`, `isReadOnlyGit(...)`, `manualDecision(exec, options)`,
  `planDecision(exec)`, `scopedDecision(exec, options)`, `changePreview(tool, args)`
- `isLookOnly(exec)`: a read-only tool, or a shell tool whose command passes `isReadOnlyShell`.
- `adjudicate({ mode, exec, scope, workspace, provider, canAsk })`: the single decision used by the
  own loop. It returns `{ action: 'allow' | 'ask' | 'deny', reason? }`.

`adjudicate` applies in this order:

1. Normalise the mode; an unknown mode is treated as Manual (fail closed).
2. Run `scopedDecision`. A narrowed tool outside its workspace is denied in every mode.
3. **Plan:** allow only when `isLookOnly(exec)`; deny every other tool with the Plan sentence and no
   approval card.
4. **Bypass:** allow. Workspace confinement in the file tools still applies, and the own loop's
   `workspaceShellPolicy` still limits model-issued shell calls to unchanged project checks,
   unchanged workspace scripts or workspace-bounded read-only commands; other commands are denied
   before they run.
5. **Manual:** allow when `manualDecision` returns null; otherwise ask. If `canAsk` is false, deny
   immediately with "No one could answer this request, so nothing ran." An ask waits on the bridge's
   existing pending-approval map and `approve` route. A rejection or cancellation ends as denied and no
   side effect runs.

`adjudicate` remains the shared permission layer. On top of it, the own loop always applies
`workspaceShellPolicy` to shell calls in every mode, including Bypass and Manual after an approval.
Secret references are refused by `secretShellReference` (including joined concatenated literals), and
only unchanged canonical checks, unchanged direct workspace scripts or read-only commands with
workspace-contained paths may run. Code written or edited in the turn is never executed by the
shell or by the automatic project check. Manual asks one card per change; Plan emits the denied card
directly, never a `proposed` card.

## Frame and status map

The own loop emits the same NDJSON frames and uses the existing pure helpers in `events.mjs` and
`status.mjs` (`presentTool`, `toolVerb`, `withPlain`, `outcomeText`, `NOT_IN_MODE`, `toolUpdate`,
`StatusReporter`) so words and card shapes match the Harness path.

| Frame | When the own loop emits it |
| --- | --- |
| `start` | Once at the start of the turn, with `model`, `contextMax` when known, `agent: true`, `mode`, `sessionId`, and the request id the bridge already assigns. |
| `delta` | Each streamed text piece from a model round. Tool-call JSON is never sent as text. |
| `reasoning` | Each streamed reasoning piece, when the local server reports it. |
| `status` | `StatusReporter` updates through the existing phases: starting, reading, thinking, answering, preparing a tool, tool, waiting for approval, idle. |
| `agent-tool` | Upserts one card by call id: `running` before execution; `proposed` while Manual waits; `running` with `approved: true` after a yes; `done` or `error` after the result is persisted; `denied` with `Denied. Nothing ran.` / `Cancelled. Nothing ran.` / the Plan or no-answerer sentence. |
| `context` | After a model response when the server reports usage, with context tokens and window when known. Phase 3 refines measurement. |
| `notice` | Capability gaps that the person should see once: unported enabled tool groups, and an unported slash command in an own chat. Not for normal tool flow. |
| `plan` | A planning turn emits `event: proposed` with the parsed title and steps; a plan run emits `step`, `done` or `paused` updates from the shared `PlanStore`. |
| `plan-step` | When a plan runs: the current step's `index`, `total`, `state` (`running`, `done`, `pending`), `text`, `summary` and display `line`. |
| `done` | Exactly once per turn: completed (`stop`), aborted/stopped (`finishReason: "aborted"`, `cancelled: true`), length-limited (`finishReason: "length"`), or unverified code edit after the verification nudges (`finishReason: "verification-blocked"`). Includes usage totals, duration, model and finish reason. |
| `error` | Fatal turn failure with a plain message and a code; use `friendlyFailure` where it fits. No `done` follows an `error`. |

`agent-tool-draft` frames, helper rows, question cards, queue frames and compaction frames stay out
of Phase 1; their phases add them with the same shape as the Harness path. The frame contract is
locked by P0.2 tests before the loop changes it.

## Result budgets, spill and loop guard

`own-budget.mjs` owns the caps and spill helper:

- One tool result over 100,000 characters is written in full to
  `<dataDir>/agent/own/spill/<sessionId>/<callId>.txt` before the tool card's completion frame and
  before the result enters the conversation. The model and card see a 4,000-character preview: the
  first 40% and last 60%, a note that output was shortened, and the path.
- If the turn's accumulated tool-output characters exceed 200,000, the oldest full results in the
  conversation are replaced by a one-line pointer to their spill file (or a truncation note if they
  were small) before the next model call. Tool-call/result pairs are never split.
- Displayed arguments are redacted with the shared redaction helper so secrets never reach a card, a
  log line or a spill note. Stored tool results and spill files keep the raw output only where the tool
  needs it; the cleaned child environment keeps credentials out in the first place.
- Repeated identical calls in consecutive rounds get a steer in the tool result instead of another
  blind execution; simple call cycles (A → B → A) get the same bounded steer. A repeat limit ends the
  turn with a plain explanation rather than looping to the 64-round cap. P2.3 aligns the exact stop
  reasons and sentences with the existing `turn-guard.mjs` behaviour.

## File map for Phases 0–1

| Task | Files |
| --- | --- |
| P0.1 | `docs/OWN_AGENT_DESIGN.md`, `docs/AGENT_ROADMAP.md` |
| P0.2 | Existing `server/agent/events.mjs` and frame tests; new own-frame contract test only if needed |
| P0.3 | `server/agent/agent-bridge.mjs`, `server/index.mjs` (status wiring), status tests |
| P0.4 | New `server/agent/gate-policy.mjs`; `server/agent/plugins/nostroma-gate.mjs`; new gate policy tests |
| P1.1 | `server/agent/own-loop.mjs`, `server/agent/own-sessions.mjs`, `server/agent/agent-bridge.mjs`; session tests |
| P1.2 | `server/agent/own-tools.mjs`; tool registry tests |
| P1.3 | `server/agent/own-tools-fs.mjs`; file-tool tests; reuse `server/workspaces.mjs` |
| P1.4 | `server/agent/own-tools-shell.mjs`; new `server/agent/safe-env.mjs` extracted from `harness-runtime.mjs`; shell tests |
| P1.5 | `server/agent/own-loop.mjs`, `server/agent/own-model.mjs`; loop tests with an injected scripted model |
| P1.6 | `gate-policy.mjs`, `own-loop.mjs`, `agent-bridge.mjs`, `server/index.mjs`; approval and mode tests |
| P1.7 | `server/agent/own-budget.mjs`, `own-loop.mjs`; budget and guard tests |

Names are fixed for Phase 1. `own-model.mjs` is separate from the loop so the loop can be tested
without HTTP and the request client can be tested against a local stub. `safe-env.mjs` is shared with
`harness-runtime.mjs` without changing Harness environment behaviour.

## Test plan

All new tests are plain `node:test` tests and need no Harness checkout or new dependency. Run them
from `apps/host` with `npm test -- --test-name-pattern "<names>"`; run `npm run typecheck` after every
task, and run the existing Harness gate/frame tests when a shared module changes.

- **P0.2:** pure frame tests consume the same inputs the own loop will emit and assert the existing
  shapes for `start`, `delta`, `reasoning`, `agent-tool` upserts, `notice`, `done` and `error`.
- **P0.3 (updated in P5.3):** with the flag unset, status is `own` and a new chat uses the own runtime;
  with `harness` and a stub, `status().selectedRuntime` is `harness` and no own runtime runs; invalid
  values select the own loop and log once; existing chat records keep their runtime across a rollback.
- **P0.4:** direct tests of `gate-policy.mjs` cover look-only shell commands, Manual asks, Plan
  refusals, Bypass, scoped workspace denial and fail-closed mode handling; existing gate tests pass
  unchanged through the plugin's re-exports.
- **P1.1/P1.5:** a scripted model stub proves a text turn streams `start`/`delta`/`done`, tool rounds
  continue the conversation, results stay in call order, duplicate calls execute once, look-only calls
  run concurrently, malformed calls return error results, Stop ends between phases, and the 64-round
  cap ends with one no-tools call.
- **P1.2/P1.3:** registry tests cover unknown tools, bad arguments, coercion, caught errors and
  unavailable groups; file tests cover line and character pagination, read-before-overwrite, stale
  hash refusal, unique edit, `glob`/`grep` caps and traversal/symlink/device-name refusal.
- **P1.4:** shell tests run on Windows PowerShell and a POSIX shell and prove working folder, timeout,
  output cap, no credential environment variables and child-tree cleanup on Stop. Platform-specific
  cases skip with a loud reason when the shell is absent.
- **P1.6:** approval tests prove Manual shows `proposed` and runs nothing before yes, deny and
  cancellation leave no side effect, Plan never emits `proposed`, Bypass runs, and no answerer denies.
  Existing Manual/Plan tests pass unchanged when the Harness is available.
- **P1.7:** budget tests prove spill before completion, preview bounds, turn-budget pruning, redacted
  display arguments, repeated-call steer and cycle stop; a spill file's content matches the full
  output.

The Phase 1 gate was proved on the sample repository with the own runtime selected: read, edit and run
a test, stop a turn, see the frames, and confirm that with `NOSTROMA_AGENT=harness` the Harness path and
its tests are unchanged.
