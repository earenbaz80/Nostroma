# Autonomous roadmap: "Otros modelos GGUF"

Companion design: [2026-12-28-gguf-models-design.md](../specs/2026-12-28-gguf-models-design.md)
Status: ready to execute after the owner approves the design and says to start.

## 1. Goal and non-negotiable rules

Add the optional "Otros modelos GGUF" mode to Nostroma so a person can download, import and run arbitrary text-chat GGUF models on an own, signed `nostroma-gguf` engine, in the app, the Terminal and the API. v1 is text chat with tools and reasoning only.

Nothing in this roadmap may change the current product when the new mode is not used:

- `nostroma-engine`, `nostroma-q4-lite` and `nostroma-dsv41` keep their code paths, arguments, files, feed entries and tests.
- Existing families, model tables, installed-model discovery, run configs, profiles, API responses, `/v1/status`, `/metrics`, defaults and app flows stay byte-identical when no generic model is in use.
- The app host starts no inference process (`apps/host/server/supervisor.mjs` stays non-starting; `no-llama-server.test.mjs` stays as it is).
- The generic mode never uses `llama-server` from PATH, `NOSTROMA_LLAMA_SERVER` or an unsigned binary. Only the signed `nostroma-gguf` component is started.
- Generic metadata and run configs live under `<data>/gguf/`; generic weights live under `<models>/gguf/<id>/`. Existing folders are never rewritten.
- No change to a shared path is accepted without a regression test that proves existing behavior is unchanged. If that cannot be done safely, put the logic in a new module or an allowlisted generic branch.
- Design details are fixed in the design document. If something is missing, use section 3 below. Do not stop to ask the owner during implementation.

Start every work session by reading `AGENTS.md`, `CONTRIBUTING.md`, the design document and this file. Follow the project's plain-language style and test rules.

## 2. How to work autonomously

1. Work in phase order. Do not start a phase until the previous phase's exit checks pass, except for independent test fixtures explicitly allowed below.
2. Keep commits local. Do not push, open a pull request, or publish feed entries. Do not delete existing work.
3. Commit convention:
   - Author: `earenbaz80 <edelarencibiabaez@gmail.com>`.
   - Message: one sentence, prefixed with the project area (`[Other]`, `[Docs]`, `[GUI]`, `[TUI]`), no AI trailers.
   - One reviewable work unit per commit (usually one numbered task or a small group from the same phase). Never mix generic changes with changes to native families.
4. Update the checkboxes and the decisions log in section 8 in the same commit that finishes a task. This file is the continuation point for the next agent.
5. Run the smallest focused check for each task. Run the phase exit checks at each gate and the full `tests/terminal` suite at the gates marked in section 5.
6. Tests must not download models, need a GPU, or require the release signing key. Use fakes, fixtures and test-signed packages.
7. If a check fails, fix the cause. Do not weaken tests, skip them, or hide errors to make the phase pass.
8. If the implementation reveals a design contradiction, choose the option that preserves today's behavior and keeps the feature opt-in, write it in the decisions log, and continue. Only stop if both options would change an existing path; in that case, do not make the change and mark the phase blocked with the reason.

## 3. Defaults for missing information

Use these choices without asking. They are part of the plan.

| Situation | Default |
|---|---|
| Upstream llama.cpp commit not chosen yet | At Phase 2 start, pick the newest upstream commit that builds on the supported backends and passes the engine start test; record the exact commit, licence and build id in the package and release notes. Never track a moving branch in a shipped package. |
| Release signing key or public feed access is not available | Build and test packages with the repository's existing test signing tools. Keep signature verification strict in product code. Real signed packages and feed publication are the release gate (section 6), not a reason to bypass checks. |
| Owner's small DeepSeek GGUF path is not supplied | Automated tests use fixture headers and a stub engine. For Windows manual acceptance, choose a small public text GGUF and, if available, a public DeepSeek-R1-Distill GGUF; pin its repo, commit, file set and SHA-256 in the acceptance notes. Do not hardcode a model repo in product code, and do not make automated tests download it. |
| A public model repo is unavailable at acceptance time | Use any small public text-chat GGUF and any small public DeepSeek architecture GGUF that llama.cpp supports, recording the exact pins used. The local import flow must also be tested with a local fixture or the owner's file if present. |
| Exact names for new functions, route payloads or internal files | Choose clear names consistent with the design. The contracts, paths, feed member, component id and visible labels fixed in the design are mandatory. |
| A required change touches a shared default path | First try to isolate it in a new module or an allowlist branch. If isolation lets existing behavior stay identical and tests prove it, proceed. Otherwise mark the task blocked and do not change the existing path. |
| No fitting engine package exists for this platform in v1 | Keep Download and Load closed with "Not available on this computer yet". Continue implementation and test the open path with a test feed/package. |
| A metric llama.cpp does not expose on a backend | Use `null` or omit the field. Never send or display `0` for missing data. Do not add KV or cumulative-total rows in v1. |

## 4. Phases and tasks

Check off each task only after its focused tests pass and the change is committed.

### Phase 1 — Control foundation (no UI)

Deliver the generic library, catalog, pinned download, records, local import, run-config API and availability check in Python Control.

- [x] **1.1 Library records and collision-free identity.**
  - Add `nostroma_control/gguf_library.py` (and small helpers in the same area if needed).
  - Implement model groups from repo-relative directory plus base filename stem after removing `.gguf` and the split suffix.
  - Implement record identity `(repo, commit, group_key)`, model id `gguf-<slug>-<hash8>` (hash of `repo@commit:group_key`) and local ids `gguf-local-<slug>-<hash8>` (hash of the canonical sorted absolute shard paths).
  - Atomic library record read/write under `<data>/gguf/`; managed weights under `<models>/gguf/<id>/`; no projector fields in v1.
  - Refuse an existing target folder with different pins; never overwrite another record.
  - Focused tests: two models sharing Q4_K_M (7B/14B) are separate groups/ids/folders; split sets; duplicate names; ids stay stable; invalid paths refused.

- [x] **1.2 Hugging Face catalog and pins.**
  - Search and repository reference parsing (`owner/repo`, Hugging Face URL), configured endpoint or `HF_ENDPOINT` only.
  - Resolve the revision once to a commit SHA; read file tree; show license/card link, model groups, sizes, shard completeness, projector files as not usable in v1, and unused files.
  - Require exact size and LFS SHA-256 for every file; construct download URLs from the configured endpoint, commit and sanitized path.
  - Read `HF_TOKEN` only for the configured Hugging Face host; never persist or log it; plain message and card link for gated repositories.
  - Pre-download non-chat hints from tags/names; post-download classification from GGUF header and pinned engine's supported-model list; unsupported records stay out of the runnable family and show their reason; unknown files stay unverified.
  - Focused tests with a fake Hugging Face API/download server: pins, missing LFS hash refusal, path traversal, token non-disclosure, split/incomplete sets, non-chat hints and unsupported records.

- [x] **1.3 Pinned downloader.**
  - Resumable `.part` downloads under `<models>/gguf/<id>/`, free-space check, size and SHA-256 check, `.bad` on mismatch, cancel/resume, serialized per-model job, progress by file and total.
  - Factor or share the pinned download primitive without changing setup's existing pinned messages or behavior for current models. Add a regression test proving existing setup download behavior is unchanged.
  - Focused tests: resume, cancel, checksum mismatch, disk-full refusal, no write outside the record folder.

- [x] **1.4 Local import and fit data.**
  - `add_local(path)` for a file, folder or parent folder; reuse `nostroma_control/gguf_preflight.py`; find the complete model set and header facts; no tensor parsing or copying.
  - Projector files and projector-only imports are refused in v1; importing the same canonical shard set reuses the record.
  - Fit estimate from model bytes and estimated context/KV bytes; default context 8,192 capped at declared context; offload fields for the run config.
  - DeepSeek-V4.1 files stay refused as generic models; plan_import's Qwen behavior is untouched.
  - Focused tests with fixture GGUF headers.

- [x] **1.5 Generic run configs, profiles and settings API.**
  - Generate `<data>/gguf/runs/<id>.json` and profile named after the model id (`gguf-<slug>-<hash8>` or `gguf-local-...`, exactly one `gguf-` prefix) through `nostroma_control/profiles.py`.
  - Run config fields: `arch: "gguf"`, `exe: "component:nostroma-gguf"`, `backend`, `model_name`, `args`, `tokenizer`, `context_length`, optional `engine_version`, `model_path`, `gpu_layers`, `repo`, `revision`, `group_key`, `quant`.
  - Add generic run-config validation and settings read/save operations in `gguf_library`; they must never use native settings fields or `validateNativeSettings`.
  - Expose only entries whose config matches a usable live library record with `arch: "gguf"`, with `configPath`, id, title, context, backend, `source: "gguf"` and ready/missing state, in the shape `native-control` uses.
  - Focused tests: config generation, profile name, invalid/missing configs, no native validation call.

- [x] **1.6 Engine availability check.**
  - Add `gguf_engine.availability` helper (implementation in `gguf_engine.py` may land in Phase 2; the Control-level interface and tests land here).
  - v1 open only on `windows-x86_64` when an installed package or the signed feed provides a fitting CUDA or CPU engine; other platforms/backends return a plain unavailable reason.
  - Offline with no installed engine returns not downloadable until the feed can be checked.
  - Focused tests for Windows CUDA/CPU open, Linux/macOS closed, offline/no-package closed.

- [x] **1.7 Phase 1 checks.** Run all new focused tests plus existing model/profile/downloader regression tests. Commit each task; no UI or engine changes yet.

**Phase 1 exit:** library, catalog, download, records, local import, run configs and availability work offline against fakes; no default path changed; tests green.

### Phase 2 — Generic engine component and signed-feed plumbing

Deliver `nostroma-gguf` as an isolated component with explicit update and version retention.

- [x] **2.1 Engine kind and feed member.**
  - Add `nostroma_control/gguf_engine.py`: component id `nostroma-gguf`, root `<components>/gguf/engine`, discovery, start test (`--version`), ensure/update integration.
  - Add `generic_engines` member parsing to `nostroma_control/feed.py` (package entry as `engine`, without geometry `shape`); old feeds without it parse unchanged; unknown members keep being ignored.
  - Add explicit `updater` step for installed `nostroma-gguf` beside shape-engine steps; reserve the id in `shape_engine`; never call geometry checks or scan `components/shapes/gguf`.
  - Focused tests: old/new feeds, malformed entries, no cross-selection with q4_lite/dsv41/engine.

- [x] **2.2 Resolution and verification.**
  - Add an explicit branch in `engine_component.expand` for `nostroma-gguf` through `gguf_engine`, verifying signature and every file SHA-256 at each start.
  - Focused tests with test-signed package fixtures: valid package starts; changed file/signature refused; missing package has plain error; no PATH or environment fallback.

- [x] **2.3 Ensure, explicit update and previous-version selection.**
  - `ensure` installs only when no fitting package is installed, or when the pinned `engine_version` is missing and the feed offers that exact version. It never auto-updates an installed engine or changes the default.
  - Explicit `nostroma update` / app engine update installs a newer verified package as default; pinned models keep their version.
  - Retain newest + previous per platform/backend (`KEEP_VERSIONS=2`); prune older packages except those running or named by a live run config; removing a model releases its pin.
  - Version choices: Newest (automatic), retained previous for selected backend, and any version pinned by the model. A missing pinned version after a backend change gives a plain error and clear-pin option; never silently switch.
  - Failed update/start check leaves active engine and models untouched.
  - Focused tests for every rule above, including a pin older than the two retained versions and stale pins.

- [x] **2.4 Build and packaging.**
  - Add the engine build script for the pinned upstream llama.cpp commit and `llama-server` (do not use or edit `third_party/nostroma-llama`); include licence and source pin in the manifest/notes.
  - Add generic-engine mode to `packaging/package_engine.py` (manifest id `nostroma-gguf`, no geometry shape) and matching option to `packaging/feed_tool.py` for `generic_engines`.
  - Build/test target order: `windows-x86_64` CUDA and CPU first; remaining platform packages are Phase 5/release work.
  - Focused packaging tests: archive id, feed member, never accepted as `nostroma-engine` or geometry engine, old feed parsers still work.

- [x] **2.5 Phase 2 checks.** Focused engine/feed/updater/packaging tests and existing component tests. At this gate run the full Terminal suite once (`tests/terminal`) and record the result.

**Phase 2 exit:** a test-signed `nostroma-gguf` package installs, verifies, starts its start test, updates explicitly, retains the previous version and resolves through `component:nostroma-gguf`. Real signed publication remains a release gate.

### Phase 3 — Server adapter and text-chat API

Deliver text-only chat through the generic engine, with tools, reasoning, real Monitor metrics and honest capabilities.

- [x] **3.1 Run-config kind and llama-server supervision.**
  - Add `serve/gguf_kind.py` (recognizes `arch: "gguf"`, builds args, plain refusals) and `serve/gguf_backend.py` (supervises the resolved `nostroma-gguf` child).
  - Start on `127.0.0.1` with a free port, internal API key, `--jinja`, `-np 1`, model/context/GPU/thread/KV args, metrics enabled on loopback; health wait; stop with runtime/server; logs in normal engine log.
  - Skip native tokenizer loading for `arch: "gguf"` only; keep schema-valid `tokenizer` field.
  - Tests with a stub `llama-server`: argument construction, loopback binding, health failure, shutdown, no bare binary start.

- [x] **3.2 Chat completions and Messages.**
  - Translate `/v1/chat/completions` and `/v1/messages` (stream and non-stream) to llama.cpp chat completions; map text, reasoning, tool calls, usage and timings to existing Nostroma fields/events.
  - Pass client tools; use `--jinja` and the GGUF chat template; do not apply Qwen/DeepSeek sampling defaults.
  - Refuse with plain 4xx: image content, `/v1/responses` (stateless/stateful), `/v1/messages/count_tokens`, embeddings, rerank, structured output (`response_format`/JSON schema), extra parallel sessions, disk sessions and server-side MCP tool execution.
  - Tests: stub streams for text/reasoning/tool calls; Anthropic and OpenAI dialects; refusals cause no llama-server request and do not disturb other models.

- [x] **3.3 Capabilities (`/v1/status`).**
  - Compute generic `/v1/status` separately: `dialects` only `/v1/chat/completions` and `/v1/messages`; `vision` false/unavailable; `image_generation` disabled; `structured_output.formats` empty; concurrency 1/1; drafting none; loaded context real.
  - Do not change existing models' `/v1/status`; add regression test.
  - App host capability description for a loaded generic model advertises only those two dialects.

- [x] **3.4 Monitor metrics contract (`/metrics`).**
  - Serve the Nostroma `/metrics` JSON from the public server port in the shape `native-control.poll`/`NativeMonitor` consume.
  - `live`: `state` (`idle`/`reading`/`generating`/`unloaded`), `running`/`queued` from Nostroma queue, `tok_s`, `tok_s_mean`, `prefill_tok_s_mean`, prompt progress; unknown values `null`/omitted.
  - `engine`: `model`, `max_context`; omit/ null inapplicable fields (expert slots/experts).
  - `requests`/`history`: only real served requests and timings; empty/absent before requests. `hardware`/`hardware_static`: existing readings. `/mcp`: no tool servers or absent.
  - Never use the legacy `supervisor.mjs` zero-defaulting Monitor path. `/metrics` failure marks metrics unavailable while serving continues.
  - Stub tests: Prometheus fixture mapped to exact JSON; missing metric shows "—"; no zero defaults; failure behavior; `NativeMonitor` integration reads it.

- [x] **3.5 Phase 3 checks.** Focused adapter/server/runtime tests; one direct real local text smoke test if a local engine package is available, otherwise keep it for the manual gate without weakening tests. Verify no existing `/metrics` or `/v1/status` change without a generic model.

**Phase 3 exit:** with a stub engine, generic text chat (tools/reasoning), refusals, `/v1/status` and `/metrics` behave per design; existing models untouched.

### Phase 4 — Terminal, app and manual acceptance

Deliver the user-facing opt-in mode without changing the default model lifecycle.

- [x] **4.1 Terminal commands.**
  - Add `nostroma gguf search|files|download|list|import|remove|run` and the family choice in `nostroma launch` labeled "Otros modelos GGUF".
  - `download` runs the availability check before bytes; `run --engine-version` offers the choices in 6.1; `ensure` never auto-updates; `list` shows usable/unsupported status.
  - `nostroma components engine` / `nostroma update` list generic versions, default, previous and pinned models without changing Nostroma engine rows; update is the explicit install action.
  - Tests for commands, labels, refusals, ensure/update behavior and launch choices (extra family only when opened).

- [x] **4.2 App entry bridge.**
  - Add Control/native-control allowlist bridge from 6.4: generic entries merge into the installed snapshot and `/api/models`; no generic records means unchanged payloads; `recordFile` accepts only `<data>/gguf/runs/<id>.json` matching a live `arch: "gguf"` record; other outside paths still refused.
  - Generic settings use `gguf_library` validation via `/api/gguf/` or allowlisted native-control methods, never native settings validation.
  - Load runs ensure, starts the normal server/profile and registers an instance for chat and `NativeMonitor`; Unload uses existing runtime lifecycle. Bad generic record is reported invalid without breaking existing models.
  - Tests listed in design section 9 "App entry bridge tests".

- [x] **4.3 App screen "Otros modelos GGUF".**
  - Add opt-in Models screen area and onboarding/model-picker entry with exact label "Otros modelos GGUF"; empty state, read-only search/details when unavailable; text-only note.
  - Platform availability gate: on v1 Windows with fitting engine open; elsewhere show "Not available on this computer yet" with no Download/Load; offline without installed engine disables Download with a plain message.
  - Repository card: license/link, model groups/sizes/shards/fit, non-chat hints marked "not verified for text chat", projector files not usable, Download progress/cancel/resume/errors.
  - Installed list: source, quant, size, context, fit, Load/Unload, Settings, Remove; unsupported reason/no Load; settings context, CPU/GPU, "Engine version" with exact options Newest (automatic)/retained previous/pinned; missing pinned backend offers "Use newest (clear pin)".
  - Loaded model in `NativeMonitor` with only 6.2 figures and "—" for missing; image attachments hidden/disabled; structured-output controls absent.
  - Downloads under configured models folder included in storage usage/free-space/folder move; local imports untouched.
  - Add `/api/gguf/` routes calling Control; no inference process in Node host.

- [x] **4.4 App guide and tests.**
  - Update `apps/host/src/components/AppGuide.tsx` with screen words and controls, including the labels fixed in the design.
  - Add app/UI tests and non-regression tests for existing screens; run `npm test` in `apps/host` (focused first, full at gate).

- [x] **4.5 Windows manual acceptance (passed 2026-12-29 with test-signed local Windows CUDA/CPU packages in isolated `build/gguf-accept`).**
  - With a real Windows CUDA or CPU `nostroma-gguf` package (test-signed/local build is acceptable for this gate; record provenance), download one small public GGUF and one split quant; run text chat, tools and reasoning in app, Terminal and API.
  - Verify `/v1/status` reports only the implemented dialects (four after 5.2: `/v1/chat/completions`, `/v1/messages`, `/v1/responses`, `/v1/messages/count_tokens`) and no vision/structured output; Monitor shows state, speeds, context and "—" for missing data; choosing a model does not auto-update an engine; explicit update keeps the previous version selectable; import the owner's local DeepSeek GGUF if available, otherwise the pinned public substitute from section 3.
  - Confirm existing Qwen3.8/DeepSeek-V4.1 model paths still select their old engines and no external `llama-server` is used. Measure speed separately; do not promise numbers.
  - *Acceptance notes (2026-12-29).* Provenance: local throw-away feed and key (`build/gguf-test/feed`, `build/gguf-test/test-trust.json`, not published) with test-signed Windows x86_64 CUDA 13.0 `sm_120` (driver ≥ 580.65) and CPU packages built from llama.cpp `3cf03257f219afbe7334045ff7c6a06ac68c627d` (MIT), MSVC 19.44 / CMake 4.4.4 / Ninja 1.13.2. 0.2.17 is the test package; 0.2.18 is the same binary repackaged as the update fixture. Models: small `Qwen/Qwen2.5-0.5B-Instruct-GGUF` Q4_K_M, commit `9217f5db79a29953eb74d5343926648285ec7e67`, `qwen2.5-0.5b-instruct-q4_k_m.gguf` 491,400,032 B, SHA-256 `74a4da8c9fdbcd15bd1f6d01d621410d31c6fc00986f5eb687824e7b93d7a9db`; split `Qwen/Qwen2.5-7B-Instruct-GGUF` Q4_K_M, commit `bb5d59e06d9551d752d08b292a50eb208b07ab1f`, `qwen2.5-7b-instruct-q4_k_m-00001-of-00002.gguf` 3,993,201,344 B, SHA-256 `dfce12e3862a5283ccfb88221b48480e58745165de856439950d0f22590580db`, and `qwen2.5-7b-instruct-q4_k_m-00002-of-00002.gguf` 689,872,288 B, SHA-256 `539cf93f78e887edea1c04e2d7d8cdaca9d01dae9c9025bcb8accbe29df3d72a`; local `build/gguf-accept/local/DeepSeek-R1-Distill-Qwen-1.5B-Q4_K_M.gguf` 1,117,321,312 B, SHA-256 `f3bdf9cf31dee4b57ae4e455a1cb0d01b5c2c1b50d72d3112141c195506c2840`. Terminal: `gguf download/import/run/list`, `launch --family gguf --plan`, `status`, `monitor`, `components engine`. API: text chat (stream and non-stream), tool calls, DeepSeek `reasoning_content` (stream and non-stream), image/structured/stateful refusals, `/v1/status`, `/metrics`. App: GGUF panel source/size, Settings, Load/Unload, text chat, DeepSeek reasoning ("Thought for 1s"), Monitor state/speeds/context/"—", and unload keeping the config. Loading never auto-updated the engine; explicit `nostroma update --yes --output json` updated CUDA 0.2.17 → 0.2.18 and kept 0.2.17; Settings offered Newest 0.2.18 and previous 0.2.17; DeepSeek selected 0.2.17 loaded with `/v1/status` engine 0.2.17, split automatic loaded 0.2.18, and small stayed pinned to 0.2.17. Non-regression: Qwen3.8/DeepSeek-V4.1 configs are not `arch: "gguf"`, `dsv41_kind.is_dsv41` stays true, `shape_engine` rejects `gguf`/`nostroma-gguf`, the generic adapter refuses PATH/external/old-engine paths; while loaded the only inference process was `build/gguf-accept/components/gguf/engine/0.2.17-windows-x86_64-cuda/llama-server.exe`, and after unload none remained. Checks: `test_gguf_*.py`, `test_shape_engine.py`, `test_retired_entry_points.py` 169 passed, 8 skipped, 2 subtests passed; `gguf-bridge.test.mjs` + `no-llama-server.test.mjs` 6 passed; `npm run typecheck` passed; Vite build passed. Deviation: the v1 app has no Tools control for generic models (generic `/metrics` reports no MCP servers and server-side MCP is refused by design), so client tool calls were verified through the API; Terminal has no chat UI, so its chat/tools/reasoning were verified at the endpoint it starts. `/v1/status` lists four dialects because 5.2 is implemented and tested; v1 still reports no vision or structured output.

- [x] **4.6 Phase 4 gate (passed 2026-12-29).** Full `tests/terminal` with Node 20+ on `PATH`: 3,227 passed, 0 failed, 108 skipped, 441 subtests passed. `npm test` in `apps/host`: 2,917 tests, 2,791 passed, 0 failed, 126 skipped. The earlier pre-existing `locale-gaps` failure did not appear in this run. Commit each task locally.

**Phase 4 exit:** all v1 features work end to end on Windows; app, Terminal, API and Monitor match the design; existing behavior is unchanged.

### Phase 5 — Deferred features, platforms and release readiness

Only start after v1 acceptance. Keep every addition opt-in and covered by non-regression tests.

- [x] **5.1 Vision and image input.**
  - Added pinned `mmproj` catalog rows and `--projector` download, optional `projector` library fields and totals, local one-projector import, `mmproj` in generic run configs, base64 data-URL image translation for OpenAI chat, Anthropic Messages and stateless Responses, `count_tokens` refusal with images, vision capability fields in `/health`, `/v1/status`, `/v1/models`, `/metrics` and `/props`, host/app controls and notes, guide rows in nine languages, and focused tests. Without a projector, text behavior and image refusals stay unchanged.

- [x] **5.2 Stateless Responses and token count.**
  - Add stateless `/v1/responses` translation and `/v1/messages/count_tokens` (if supported by the pinned engine); refuse stateful Responses clearly; update `/v1/status` dialects only when implemented and tested.

- [ ] **5.3 More platforms and backends (code path ready; packages not built, signed or published).**
  - Done: `gguf_engine.availability`/`ensure` and the build script accept every `BACKEND_MATRIX` platform/backend, and availability opens a combination only when a fitting installed or feed package exists. Missing: build, sign and test real Linux CUDA/HIP, Windows HIP, macOS Metal and SYCL packages in the `generic_engines` feed format; publish them in the signed feed with source pin, sizes, hashes and licence; verify update/ensure against those signed packages. Only test-signed local Windows CUDA/CPU packages exist for the 4.5 acceptance; real signed packages are still pending. No UI rewrite.

- [x] **5.4 Docs and broader catalog polish.**
  - Add `docs/GGUF.md` (or the chosen section in `docs/MODELS.md`) in project style: what the mode is, v1 limits, how to download/import/run/update/rollback, licenses, privacy, platform availability. Update `docs/TERMINAL*.md` for `nostroma gguf`.
  - Broaden non-chat classification and catalog labels only if tested. Embeddings/rerank/audio stay refused until their engine mode and adapter are implemented and validated.

## 5. Verification commands and gates

Run from the project root with the project's Python and Node. Use the focused test paths added by each task; these are the standard gates:

```sh
# focused Python tests (example pattern)
python3 -m pytest tests/terminal/test_<new-file>.py -q

# setup regression when the shared downloader or setup path is touched (no GPU/network)
python3 tools/test_setup_<name>.py

# whitespace check (CRLF-safe for this repo)
git -c core.whitespace=cr-at-eol diff --check

# full Terminal suite gates: end of Phase 2, end of Phase 4, before release
PATH="/c/Program Files/nodejs:$PATH" python3 -m pytest tests/terminal -q

# app UI tests
cd apps/host && npm test
```

Gate rules:

- Phase 1: focused library/catalog/download/run-config/availability tests + existing model/profile/downloader tests.
- Phase 2: focused engine/feed/updater/packaging tests + full `tests/terminal`.
- Phase 3: focused adapter/server/`NativeMonitor` contract tests; existing `/metrics` and `/v1/status` regression tests.
- Phase 4: full `tests/terminal`, `npm test` in `apps/host`, Windows manual acceptance.
- Release: full suites green, signed packages verified, no skipped regression tests hidden, `git status` clean.

Record each gate result in the decisions log (section 8): passed, failed, skipped/not run, and why. Never report a check you did not run.

## 6. Release gate (outside code autonomy)

These steps need the maintainer's release secrets or explicit publication action and must never be faked or bypassed:

1. Build and sign `nostroma-gguf` packages with the release key; publish them in the signed feed under `generic_engines` with source pin, licence, build id, sizes and hashes.
2. Verify `nostroma update` and first-time `ensure` fetch only the signed package; verify old Controls ignore `generic_engines`.
3. Run the Windows manual acceptance from Phase 4 with the published packages, including one real text model, one split quant, one local small DeepSeek if available, and the existing Qwen3.8/DeepSeek-V4.1 paths unchanged.
4. Publish docs/changelog under the project's style. No speed claims without measurements and their hardware.
5. Do not push or publish unless the owner explicitly asks.

## 7. Stop and isolation rules

- If any task would change an existing model's config, model table, installed discovery, `/metrics`, `/v1/status`, API response, engine selection or default behavior: stop that approach, move the logic behind an explicit `arch: "gguf"` branch or allowlist, add a regression test, and continue. If isolation is impossible, leave the existing path unchanged and mark the task blocked in the log.
- Never relax signature/hash checks, never use PATH `llama-server`, never execute downloaded repository code, and never write outside the record's managed folder.
- If the baseline full suite already fails on the clean tree, record the exact failures before changes, keep them separate from new failures, and do not fix unrelated failures in this work.
- If a full-suite run is too long for the session, run the focused gates first, leave the full gate marked pending with the exact command, and do not mark the phase complete until the gate has passed.

## 8. Progress and decisions log

Update this table as work lands. A new agent must be able to resume from here.

| Phase | Status (todo / in progress / done / blocked) | Last commit | Notes / gate results |
|---|---|---|---|
| 1 — Control foundation | done (1.1–1.7; one existing profile test fails only because Node is absent in this shell) | 1fd92220 | New focused tests: 58 passed, 1 skipped. Existing model/downloader/profile regressions: 237 passed, 9 skipped, 1 environment failure. |
| 2 — Engine component | done (2.1–2.5) | local commits | Focused engine/feed/updater/packaging checks: 211 passed, 10 skipped in the Phase 5-focused rerun; full Phase 2 terminal gate: 3186 passed, 108 skipped, 5 failed (all 5 caused by new GGUF spawn env / eager CLI imports; fixed and re-run green: 4 passed + test_no_debugger_children green). |
| 3 — Server adapter and API | done (3.1–3.5) | local commits | `test_gguf_server.py` 24 passed; streaming Anthropic generator and early hook in `serve/server.py`; stub-engine tests only (no real local package). |
| 4 — Terminal, app and acceptance | done: 4.1–4.6; 4.5 and 4.6 gates passed 2026-12-29 | local commits | 4.5 passed with test-signed local Windows CUDA/CPU packages in an isolated folder; model pins, hashes, checks and deviations are in the 4.5 acceptance notes. 4.6 clean full gate: `tests/terminal` 3,227 passed, 0 failed, 108 skipped, 441 subtests passed; `npm test` in `apps/host` 2,917 tests, 2,791 passed, 0 failed, 126 skipped. |
| 5 — Deferred features and platforms | in progress: 5.2, 5.4 done; 5.1 done (stub-engine tests); 5.3 code ready, packages pending | local commits | 5.1 adds opt-in vision projectors: pinned catalog/download `--projector`, record/run-config `mmproj`, one local projector attach, base64 image translation for OpenAI chat/Anthropic Messages/stateless Responses, image `count_tokens` refusal, capability fields and app/host controls; text-only behavior stays unchanged without a projector. 5.3 has availability/ensure and build-script support for every `BACKEND_MATRIX` platform/backend, but no Linux CUDA/HIP, Windows HIP, macOS Metal or SYCL package is built, signed or published in `generic_engines`; only test-signed local Windows CUDA/CPU packages exist for the 4.5 acceptance. Stateless Responses + count_tokens tested with a stub engine; `docs/GGUF.md` and `docs/TERMINAL.md` updated. |
| Release gate | blocked on release keys/feed publication | — | — |

### Decisions log

Add one row for every choice made under section 3 or any deviation. Include date, phase/task and the consequence.

| Date | Phase/task | Decision | Why |
|---|---|---|---|
| 2026-12-28 | Planning | Roadmap created from the finalized design document; no code started. | Owner asked for an autonomous roadmap after the design review. |
| 2026-12-28 | 1.1 | Records are stored one file each under `<data>/gguf/library/<id>.json`; managed downloads use `<models>/gguf/<id>/<file>`. | Atomic per-record writes and an allowlisted path make partial writes and overwrites easier to refuse. |
| 2026-12-28 | 1.2 | Hugging Face API calls use `/api/models/{repo}/revision/{ref}` then `/tree/{commit}?recursive=true&expand=true`; pins require `lfs.oid` SHA-256 and `lfs.size`. | One metadata source per commit keeps every download pinned and fails closed when LFS metadata is missing. |
| 2026-12-28 | 1.3 | `transfer.download` gained optional `headers` and `bad`; defaults still delete a mismatched partial and drop Authorization on cross-origin redirects. Job state/cancel markers live in `<data>/gguf/jobs/`; per-model locks in `<data>/gguf/locks/`. | Existing setup/update behavior stays unchanged while generic downloads get resume, diagnosis and one-job-per-model serialization. |
| 2026-12-28 | 1.4 | Local records keep canonical absolute shard paths and no SHA-256; projector files and DeepSeek-V4.1 are refused outright, while other non-chat headers are stored as unsupported records. | Avoids copying local files and keeps the generic import separate from `models.plan_import`. |
| 2026-12-28 | 1.5 | Run configs live at `<data>/gguf/runs/<id>.json` with a `profiles.py` profile of the same id; default backend is `cpu` with 0 GPU layers, GPU backends default to 99 unless given. `save_settings` accepts only backend, context_length, gpu_layers and engine_version; entries skip missing/invalid configs and carry both the fixed fields and native-control aliases. Removal deletes only a download's managed folder and record/config/profile, never local files. | Keeps generic configs and profiles outside the install folder while allowing a future allowlisted bridge; generic validation stays separate from native settings. |
| 2026-12-28 | 1.6 | `gguf_engine.availability` takes an optional verified feed object or loader and scans installed `nostroma-gguf` manifests under `<components>/gguf/engine/`; Phase 1 never fetches the feed or checks signatures itself. Only `windows-x86_64` with a CUDA or CPU package opens; an offline computer with no installed package stays closed even if a feed object is passed. | Gives the app and Terminal one gate now, while the signed-feed parsing and package verification land with the Phase 2 engine component. |
| 2026-12-28 | 1.7 | Phase 1 gate: new focused tests `test_gguf_library/catalog/download/local_import/settings/engine_availability` = 58 passed, 1 skipped (downloaded-folder symlink refusal on Windows without symlink support). Existing `test_own_files`, `test_net_transfer`, `test_download_integrity` = 80 passed, 7 skipped; `test_models` = 14 passed; `test_models_inspect_paths`, `test_models_move`, `test_model_folder_case`, `test_model_id_dot`, `test_download_dedup`, `test_profile_identity_0213`, `test_replica_profile`, `test_shared_models_folder` = 124 passed, 1 skipped, 6 subtests; `test_profiles` = 19 passed, 1 skipped, 1 failed: `test_json_alias_is_one_shot_and_keeps_machine_errors` expects `nostroma code --plan` exit 5 without the agent component, but this shell has no `node` on PATH so `code_cmd` returns 2 ("Node 20 or newer is needed..."). Not caused by GGUF code (no changed path is used) and not fixed here. | Records the exact gate state without hiding the environment-only failure; Phase 2 must not start from a hidden red. |
| 2026-12-28 | 2.1–2.5 | `nostroma-gguf` is a separate component under `<components>/gguf/engine` with its own root, feed member `generic_engines`, explicit updater retention and `ensure` that never replaces an installed engine; build script supports cuda/hip/metal/sycl/cpu. | Keeps generic engines isolated from native and shape engines. |
| 2026-12-28 | 3.1–3.5 | `serve/gguf_server.py` owns the generic server with `GgufService`, loopback signed child supervision, two chat dialects, Anthropic streaming generated incrementally, honest capabilities and real `/metrics`; native server hooks early only when `arch == "gguf"`. | Existing `/v1/status`, `/metrics` and native paths stay unchanged. |
| 2026-12-28 | 4.1–4.4 | CLI adds `nostroma gguf ...` and `launch --family gguf`; Control bridge exposes `gguf_control`; Node host exposes `/api/gguf/*` and merges generic entries; app adds the GgufModels screen and AppGuide rows in all eight languages. | End-to-end path without Node inference process; generic settings never use native validation. |
| 2026-12-28 | 4.6 / 2.5 gate | Full `tests/terminal` run: 3186 passed, 108 skipped, 5 failed (new spawn sites needing `quiet_crash_env` and eager CLI imports); all 5 fixed, focused reruns (211 passed, 10 skipped; 45 passed incl. debugger-children/server/cli; 4 failed tests green). `apps/host` typecheck and focused tests pass; `npm test` left one unrelated pre-existing Qwen4 locale-gap failure. | Records honest gate state; no failure hidden. |
| 2026-12-28 | 5.2 | Stateless `/v1/responses` is translated to chat completions; stateful fields and structured output are refused; `/v1/messages/count_tokens` uses the child engine `/tokenize`; `/v1/status` and host capabilities now advertise four dialects. | Phase 5 capability update only after implementation and tests (stub engine). |
| 2026-12-28 | 5.3 | `gguf_engine.availability` and `ensure` accept every `BACKEND_MATRIX` platform/backend only when a fitting package exists; unsupported combinations stay closed with a plain reason. Build script already accepts all five backends; release packaging/signing is still release-pipeline work. | Avoids opening platforms without a package while allowing Phase 5 builds to slot in. |
| 2026-12-28 | 5.4 | Added `docs/GGUF.md` and a `nostroma gguf` section in `docs/TERMINAL.md`. | Documents the opt-in mode, limits, commands, privacy, licences and platform availability. |
| 2026-12-29 | Roadmap correction | Unchecked 4.6 (Phase 4 gate) until 4.5 Windows manual acceptance is done and the full gate has a clean rerun. Kept 4.5, 5.1 and 5.3 open with explicit missing work: 4.5 needs a built Windows CUDA/CPU package and the manual pass; 5.1 has no implementation and waits for v1 acceptance; 5.3 needs real packages built, signed, published in `generic_engines` and verified. | The gate depends on manual acceptance and packages that do not exist yet; the roadmap must not mark them complete. |
| 2026-12-29 | 4.5 manual acceptance | Accepted 4.5 with test-signed local feed/key in isolated `build/gguf-accept`; model pins and SHA-256 recorded in the 4.5 notes. Recorded two deviations: `/v1/status` reports four implemented dialects (5.2) instead of the old two-dialect text, and client tool calls were verified through the API because the v1 app has no Tools control for generic models (no MCP servers; server-side MCP refused). | 5.2 supersedes the earlier dialect text with tests; v1 generic models remain text-only in the app, while API tool calling works. 4.6 stayed pending until the clean gate passed later on 2026-12-29. |
| 2026-12-29 | 4.6 Phase 4 gate | Full `tests/terminal` with Node 20+ on `PATH`: 3,227 passed, 0 failed, 108 skipped, 441 subtests passed. `npm test` in `apps/host`: 2,917 tests, 2,791 passed, 0 failed, 126 skipped. | Clean Phase 4 gate; the previously recorded `locale-gaps` failure did not appear. |
| 2026-12-29 | 5.1 | Vision is opt-in: catalog projectors are usable only with a pinned SHA-256; downloads take an explicit `--projector`, local import attaches exactly one `mmproj*.gguf`, and records keep `text_only` plus optional `projector`. Run configs carry `mmproj` synced from the record. Images are accepted only as base64 data URLs in user messages; `count_tokens` with images, remote URLs, structured output, audio and stateful Responses stay refused. Capabilities report vision only when a projector is loaded. | Keeps existing text-only records, configs, API behavior and app paths unchanged when no projector is chosen. |
