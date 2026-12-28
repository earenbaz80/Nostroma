# GGUF models on Nostroma: opt-in generic engine

Date: 2026-12-28
Status: Draft for owner approval

## 1. Intent

Nostroma should let a person download and run the GGUF models they choose, in the quantizations and sizes they choose, like LM Studio does. The models must work in the app, in the Terminal and through the Nostroma API, and they must fit Nostroma's own system: signed components, verified downloads, profiles, profiles/runtime ownership, fit information and its API.

The existing engines and models are the default and must not change: the Nostroma engine for Qwen3.8-Flash-Next, the `nostroma-q4-lite` shape engine, and `nostroma-dsv41` for DeepSeek-V4.1. The generic mode is a separate, opt-in room in the house. If nobody opens it, Nostroma behaves as it does today.

The owner chose approach B below: an own generic engine based on llama.cpp, shipped and signed as its own component, not an external `llama-server` found on PATH and not a widening of the existing native engine.

## 2. What success looks like

- A person can search Hugging Face for a GGUF repository, or paste a repository URL, and see the model's quantizations with their total sizes. For example, a repository with Q4_K_M, Q5_K_M and Q8_0 shows three choices, and a split Q4_K_M counts all its shards as one file set.
- The person can download that choice with the model card's license visible, a progress display, pause/cancel and resume, verification of every file, and a plain error when anything does not match.
- An installed model appears under a new optional place, "GGUF models", in the app and in `nostroma launch`. It can be loaded, stopped and removed there. Local `.gguf` files and folders can be added by reference without copying them.
- A loaded GGUF model answers through the normal Nostroma server endpoints (OpenAI-compatible chat and Anthropic Messages, streaming and non-streaming), and in the app's chat and through the API. Tools and reasoning go through the model's own chat template; a vision projector (`mmproj`) can be added for image input.
- The engine is a signed `nostroma-gguf` component fetched from the existing signed feed, verified on install and at every start. No model start or engine start uses `llama-server` from PATH, `NOSTROMA_LLAMA_SERVER`, or any unsigned binary.
- With no generic model installed or chosen, existing model tables, run configs, profiles, API responses and engine processes are identical to today. No default changes, no extra downloads, no new offer in the model table.

## 3. Scope and non-goals for v1

In scope for the first usable version:

- Text chat and instruct GGUF models supported by the pinned llama.cpp build, including MoE, reasoning and tool-calling templates.
- Multiple quantizations and split shard sets, optional `mmproj` vision projectors, any context size the model declares (within its trained limit).
- Download from Hugging Face, pinned to a commit; local import by reference; removal of managed downloads.
- Windows x86_64 first (CUDA and CPU fallback), because that is the owner's machine. Linux x86_64 CUDA/HIP and macOS arm64 Metal packages follow in the same component format.

Later, not in v1:

- Embedding, reranker, audio, OCR and other non-chat GGUF uses. The catalog may show such files, but the model screen marks them as not supported until the engine build and adapter support them.
- Multi-user parallel slots, disk sessions, batch slots, MTP/DFlash drafting, server-side MCP tool execution, and the native engine's own session file format. The generic mode uses one active request at a time in v1 and queues the rest.
- Fine-tuning, model conversion, quantizing, and hosting model files.
- Running DeepSeek-V4.1 through the generic engine. `nostroma-dsv41` stays its engine and its families stay with it.

## 4. Hard rules

1. **Opt-in.** Only a model whose run config has `"arch": "gguf"` uses the new path. No existing family, default, run config or model selection changes. The new engine is never selected by `shape_engine` for a Qwen4 or DeepSeek-V4.1 model.
2. **Existing paths stay intact.** `nostroma-engine`, `nostroma-q4-lite` and `nostroma-dsv41` keep their code paths, arguments, files and tests. `nostroma_control/models.py` (`plan_import`, `SUPPORTED_SELECTIONS`) and `apps/host/server/local-models.mjs` keep their Qwen behavior. Generic import is a new function in its own module; the existing "Use a local GGUF" flow may link to it, but does not change what it does for Qwen files.
3. **No external llama-server.** The app host's `supervisor.mjs` keeps starting no inference process, and `apps/host/tests/no-llama-server.test.mjs` stays as it is. Only `nostroma_control/engine_component.py` resolves `component:nostroma-gguf` from the signed component folder. The generic adapter starts that resolved executable, never a path from an environment variable or PATH.
4. **Fail closed on downloads and packages.** Every engine package is signed and verified by the existing component checks. Every model file is downloaded only from a commit-pinned URL with the exact size and SHA-256 published by Hugging Face LFS metadata. A file without both values is refused before any bytes are written. No repository code is executed; no `auto_map` or remote Python is loaded.
5. **Separate storage.** Generic metadata and run configs live under `<data>/gguf/`; generic weights live under `<models>/gguf/`, where `<models>` is the models directory the person configured for Nostroma (`NOSTROMA_MODELS_DIR`, the app's models folder; `<data>/models` by default). Existing model folders, fingerprints and run configs are not rewritten. When the configured models folder moves, managed `<models>/gguf/` moves with it; local imports stay where they are. Removing a generic model deletes only its own managed folder and record, never a local import's files.
6. **One source of truth.** Search, pinning, download, verification, registry and run-config creation live in Python Control (`nostroma_control`). The app host calls those operations; it does not duplicate the downloader or the pin rules in JavaScript. Terminal uses the same module.
7. **Plain compatibility limits.** Unsupported endpoints, architectures, quantizations, vision projectors, context sizes or memory shortages return one plain message naming what failed. They never make an existing server or model fail, and they do not silently fall back to another engine.

## 5. Approaches considered

- **A. Widen the native engine and its catalog.** Teach the geometry-compiled native engine every architecture and quant type, and add all GGUF families to the signed feed. Rejected: a large, risky change to the engine that is optimized for specific geometries, with a new engine build for every architecture, and it would put the default engine at risk.
- **B. Own generic engine component, based on llama.cpp (chosen).** Ship a separate signed `nostroma-gguf` component that runs arbitrary GGUF models that its pinned llama.cpp build supports. Add a separate GGUF library and adapter. Existing engines are untouched; the generic engine can be updated or fail without touching them.
- **C. Use an external llama-server or local provider.** Keep only Ollama/vLLM/external `llama-server` providers. Rejected: it does not give verified downloads or single-click startup inside Nostroma, depends on whatever binary the PC has, and conflicts with the rule that packaged Nostroma starts no external `llama-server`.

## 6. Architecture

The new mode has four parts, joined by the existing run config and component contracts:

```
app / Terminal / API
        |
        v
nostroma_control/gguf_library.py  --  catalog, pinned download, registry, run configs
        |                                      |
        v                                      v
nostroma server  -- serve/gguf_kind.py -->  llama-server (signed component nostroma-gguf)
        |
        +--> normal Nostroma API, auth, profiles, runtime lease
```

### 6.1 Generic engine component `nostroma-gguf`

The package contains `llama-server` and its shared libraries, built from a pinned upstream llama.cpp commit. It does not use `third_party/nostroma-llama` (the frozen vision/mtmd tree), does not alter it, and does not reuse the native engine. The llama.cpp licence and source pin go in the package manifest and release notes.

- **Identity and feed.** Component id `nostroma-gguf`. It is carried in a new signed feed member `generic_engines` (the same package entry as `engine`, without a geometry `shape`). Feed parsing ignores unknown top-level members, so older Controls never see, install, update or test this component; existing feed members are unchanged. `gguf` is an engine kind, not a model geometry: the start check runs the packaged executable's `--version` (or the version of a packaged wrapper that identifies `nostroma-gguf`), never `nostroma --geometry`.
- **Placement and resolution.** Packages live under `<components>/gguf/engine/<version>-<platform>-<backend>[-<variant>]/`, a folder no older Control scans. A run config selects it with `"exe": "component:nostroma-gguf"`. `engine_component.expand` gets one explicit branch: `nostroma-gguf` resolves through the new `gguf_engine` module and verifies the signature and every file's SHA-256 at each start, like every component. `nostroma-gguf` is reserved in `shape_engine`, so no geometry can claim it.
- **New Control module.** `nostroma_control/gguf_engine.py` owns the `gguf` kind: component/display names, discovery, ensure/update, root `<components>/gguf/engine`, and its start test. `nostroma_control/feed.py` parses `generic_engines` into a matching `Feed` tuple; `updater` gets an explicit update step for an installed `nostroma-gguf` beside the shape-engine steps and never treats it as a geometry. Nothing in the `q4_lite`/`dsv41` paths changes.
- **Building and packaging.** A separate build script fetches the pinned llama.cpp commit and builds `llama-server` with the same backend names as Nostroma (`cuda`, `hip`, `metal`, `sycl`, `cpu`, as supported by the target OS). `packaging/package_engine.py` gets a generic-engine mode that writes manifest id `nostroma-gguf` with no geometry shape; `packaging/feed_tool.py` gets the matching option to publish those `.entry.json` files under `generic_engines`. The pin, build id, target archs and minimum driver are recorded like existing engine packages. The server start never downloads anything; `nostroma update` updates an installed generic engine from the signed feed.
- **Fetching at launch.** Choosing a generic model in `nostroma launch`, `nostroma gguf run` or the app's Load action ensures the engine before the server starts, using the same visible engine step as shape engines (`gguf_engine.ensure`): if no fitting engine is installed, it fetches the signed package from the feed with progress; if the feed is offline or has none, it stops with a plain message. This is the launch/ensure layer, not the server start or a background timer; an engine fetch downloads no model files. A generic model never starts on a missing, unsigned or PATH binary.
- **Backend choice.** At launch, the engine ensure step prefers the GPU package that matches the detected backend, driver and GPU arch. If no fitting GPU package exists for this PC (no GPU, unsupported backend, or no feed entry), it uses an available fitting `cpu` package for this platform and says in one plain line that the model will run on CPU. The run config records the concrete backend chosen (`cuda`, `cpu`, ...). Ensure installs/uses only that selected package; an explicit "Run on CPU" setting writes `cpu` and does not fetch another backend. A start does not dynamically switch backend: if an installed CUDA package fails to load, the error is shown and the person can switch the setting to CPU. This fallback rule belongs only to `nostroma-gguf`; existing engines are unchanged.
- **Backend order for v1.** `windows-x86_64` `cuda` and `cpu`; then `linux-x86_64` `cuda`/`hip` and `windows-x86_64` `hip`; then `macos-arm64` `metal`; `sycl` when built.

### 6.2 Server adapter for the generic engine

`serve/gguf_kind.py` is the counterpart of `serve/dsv41_kind.py`: it recognizes a run config with `"arch": "gguf"`, builds the llama-server arguments, and refuses unsupported requests with plain messages. A small companion (`serve/gguf_backend.py`) supervises the llama-server child.

- **Start.** The Nostroma server starts the resolved `nostroma-gguf` executable on `127.0.0.1` with a free local port, an ephemeral internal API key, `--jinja`, one slot (`-np 1`), the model path, context, GPU layers, thread count, optional `--mmproj`, and KV-cache options. It waits for `/health`, writes the normal engine log, and stops the child when the runtime stops or the server exits. It never exposes the child port as the public server and never starts a binary by bare name.
- **Requests.** `/v1/models` keeps Nostroma's shape and names the loaded model. The server keeps its normal URLs, auth and response shapes for three chat dialects: OpenAI-compatible `/v1/chat/completions`, Anthropic-style `/v1/messages`, and stateless `/v1/responses` (message, image and tool inputs; streamed and non-streamed outputs). The adapter translates each to llama.cpp chat completions and maps text, reasoning, tool calls, usage and timings where available back into Nostroma's existing API fields and stream events. Stateful Responses features (`previous_response_id`, stored responses, background mode, Conversations) are refused in v1 with a plain message. Tools and reasoning use the model's GGUF chat template with `--jinja`; the client's tools pass through. Images are sent through OpenAI-style content parts when an `mmproj` is loaded; Anthropic and Responses image blocks translate to the same form.
- **Settings.** Defaults are the request's values, then llama.cpp's template/model defaults; Nostroma does not apply Qwen or DeepSeek sampling defaults to a generic model. The generic run config holds the model path, context, GPU-layer choice, optional mmproj, backend, model title and `arch: "gguf"`. Its `args` are informational/settings for the adapter, not the native engine's line protocol. Existing `user_args` merging applies to extra llama-server flags, with the same rules as other engines.
- **Limits in v1.** Single active request (the rest queue); no disk sessions, `/slots` controls, embedding/rerank endpoints, `/v1/messages/count_tokens`, stateful Responses or server-side MCP tool execution. A request for an unsupported endpoint or feature is answered with a plain 4xx message and does not disturb other models or the server. Context overflow and loading errors are reported as ordinary request/engine errors with the engine's own last line. The app host's capability description for a loaded generic model advertises only the three chat dialects above, not embeddings or stateful Responses.
- **No tokenizer work in Python.** The GGUF's embedded tokenizer is used by llama-server. `serve/server.py` skips loading the native tokenizer when the config kind is `gguf`; a valid run config still has the required `tokenizer` field pointing at the GGUF for schema compatibility. This branch is taken only for `arch: "gguf"`.

### 6.3 GGUF library, catalog and downloader

A new `nostroma_control/gguf_library.py` (with small helpers beside it if needed) owns the generic model lifecycle. Nothing here is imported by the default launch path unless the person chooses the generic family or imports/opens a generic model.

**Catalog**

- Input is a Hugging Face query or a repository reference (`owner/repo` or a `https://huggingface.co/owner/repo` URL). Only the configured Hugging Face endpoint (`https://huggingface.co`, or `HF_ENDPOINT` when set) is used. Arbitrary download URLs are refused. Search shows repository name, downloads/likes when available and license when available; searching is optional — a pasted repository works without search.
- Opening a repository resolves its chosen revision (`main` by default) once to a commit SHA and reads the file tree at that commit. The screen shows the license, the model card link, each quantization (filename/quant label, total bytes across shards, shard completeness), optional `mmproj` files, and any files it cannot use. Files that are not GGUF are ignored, except that their license/readme metadata is shown.
- A quantization is one file or a complete split set matched by the standard `-00001-of-0000N.gguf` suffix. An incomplete set is not downloadable. `mmproj*.gguf` files are listed separately as an optional vision projector; they are never offered as the text model. Filenames are shown as published; quant labels are parsed where possible but the filename is always visible.

**Pins and download**

- The pin for every selected file is `{commit, path, size, sha256}`. The size and SHA-256 come from Hugging Face's LFS metadata for that file at that commit. If either is missing, or the path is not a plain relative path, that set is refused before creating a file, with a plain reason. The Hugging Face API itself is only the source of metadata; the download URL is constructed from the configured Hugging Face endpoint, the pinned commit and the sanitized path.
- Downloads go to `<models>/gguf/<owner>--<repo>/<commit>/<quant>/` with the original filenames, using `.part` files for resume; `<models>` is the configured models directory. The downloader checks free space before starting, writes resumable chunks, verifies every file's size and SHA-256 as it completes, rejects a mismatch (keeps it aside as `.bad` for diagnosis and stops; the person can retry), and never writes outside the record's folder. A single download job is serialized per model; progress reports per-file and total bytes. The shared download primitive is extracted from or shared with setup's existing downloader with an explicit pin argument; setup's current pinned behavior and messages stay the same for existing models.
- A downloaded record is identified by `(repo, commit, quant)`. Its optional vision projector belongs to that same record and folder; choosing or changing `mmproj` later downloads the projector into that folder and updates the record's `mmproj` field, keeping the record id stable. No two records share a managed folder; switching projectors may remove an old managed `mmproj` only when nothing in that record uses it. The model id is `gguf-<repo-quant-slug>-<commit8>`; local imports use `gguf-local-<name-slug>-<hash8>`, so a different revision is a different record.
- On success, atomically write the library record: id, source (`download` or `local`), repo, revision/commit, quant, files with sizes/SHA-256, optional mmproj, license, title, total bytes, created time. A newer revision is a separate explicit download; the old revision stays until the person removes it. There is no automatic model-file update. A downloaded record stores its managed paths relative to `<models>/gguf/`, so moving the configured models folder relocates it; a local record keeps absolute paths.
- `HF_TOKEN` is read from the environment for gated or private repositories. It is never written to disk or logs and is not sent to a host other than the configured Hugging Face endpoint. A gated repository the token cannot access gives a plain message and a link to its model card for accepting the license; Nostroma never accepts a license for the person.

**Local files**

- `add_local(path)` accepts a `.gguf` file (any shard of a split set), the folder containing it, or a parent folder, reusing the safe header reader in `nostroma_control/gguf_preflight.py`. It finds a complete model set, optional mmproj files and header facts (architecture, layers, context length, file type) but does not parse tensors or copy bytes. A local import is a registry record with absolute paths and no SHA-256 requirement beyond what the header reader needs; every start checks the files still exist. Importing the same canonical model file set again updates the same local record (including adding or changing its projector) instead of making a second record for the same weights. Removing a local import removes only the record.
- This function is separate from `nostroma_control/models.py::plan_import`. Including a small DeepSeek-R1-Distill (for example a `qwen2` or `llama` GGUF) or a `deepseek2` model in it does not change how Qwen4 files are inspected or set up. DeepSeek-V4.1 files keep their existing dedicated path and are not accepted as generic models.

**Fit info**

- After import/download, header metadata and file sizes feed a fit estimate for the current hardware: model bytes, optional mmproj bytes, estimated context/KV bytes, and whether the whole model fits in GPU memory, in GPU+system memory or not at all. The screen shows the estimate in plain words, like existing model fit labels. It is an estimate, never a promise; an out-of-memory start is reported by the engine and never affects other models.
- A generic model's default context is 8,192 tokens capped at the model's declared context, and the default offload uses all layers that fit in available GPU memory with CPU fallback where the backend supports it. The person can lower/raise context or choose CPU/partial offload; settings are saved in the run config.

### 6.4 Models, run configs and profiles

Generic records become a synthetic family `gguf` (display name "GGUF models"), built by `gguf_library` when the app, Terminal or Control asks for models. Existing families are generated exactly as before before this family is added.

- The family supplies one model entry per installed/downloaded record: a stable safe id prefixed `gguf-` (see 6.3), title `repo · quant` (or local filename), context limit, size, quant, vision flag, source and fit state. IDs never collide with existing family/model ids and stay stable across launches and projector changes for the same record. Local imports use `gguf-local-...` ids.
- Choosing/starting one writes or updates `<data>/gguf/runs/<id>.json` and a normal profile `gguf-<id>` through `nostroma_control/profiles.py`. The run config has `arch: "gguf"`, `exe: "component:nostroma-gguf"`, `backend`, `model_name`, `args`, `tokenizer` (the model path, as the schema requires), `context_length`, and generic-specific fields (`model_path`, `mmproj`, `gpu_layers`, `repo`, `revision`, `quant`). Launch ensures the signed engine before starting, with the visible engine step and backend rule in 6.1; it never downloads a model, and the server start itself downloads nothing. `nostroma runtime` and the app's ownership/locking stay unchanged, so the generic model is stopped/unloaded like every other model.
- The model table only includes `gguf` rows that exist locally. If no generic model is installed, the table and library payloads are exactly what they are today. No generic model becomes default automatically.

### 6.5 App

A new opt-in area, "GGUF models", is added to the Models screen (and a matching entry in onboarding/model picker where the app lists model families). It uses existing visual patterns, not a second app shell.

- Empty state: a search field, "Use a local GGUF file…" and a note that these models run on their own optional engine.
- Search/paste repo: repository results, then a repository card with license/link, quant list (size, shards, fit label), optional mmproj selector, total size and a Download button. A download shows progress, cancel/resume state and plain errors. The logged-out/offline state explains that search needs the network and installed models still work offline.
- Installed list: each model shows source, quant, size, context, vision availability, fit estimate, and actions Load/Unload, Settings, Remove. A loaded model shows its status like existing loaded models. Loaded requests go through the app's existing chat/model machinery, so chat, attachments and API clients work against the generic server path. Removing a downloaded model asks first and deletes only managed files; removing a local import says the original file is kept. The loaded model must be unloaded before deletion, the same rule as existing local models.
- The app host exposes the library through its existing native-control/model payload rather than adding a parallel inference path. New host routes under `/api/gguf/` (search, repository, download/status/cancel, library, local import, remove) call Control operations; model load/unload keeps the existing `/api/models` lifecycle and queue, and Load runs the engine ensure step before start (showing the engine phase, never downloading in the background). No route starts an inference process in the Node host. Generic downloads are under the configured models folder, so the app's storage usage, free-space display and folder-move operation include `<models>/gguf/`; moving that folder moves the managed downloads and never touches local imports.
- `apps/host/src/components/AppGuide.tsx` is updated for the new screen and controls, as the project rules require. Existing "Use a local GGUF" UI keeps its Qwen preview behavior; when its preview rejects a non-Qwen file, it offers the new "GGUF models" area instead of changing the old preview logic.

### 6.6 Terminal and API

- **Terminal.** A new `nostroma gguf` group gives the same operations as the app without the UI:
  - `search <query>` — list matching Hugging Face GGUF repositories.
  - `files <repo>` — show license, revision and quantization/mmproj choices with sizes.
  - `download <repo> [--quant NAME] [--mmproj NAME] [--revision REF]` — pinned download, progress, resume and verification.
  - `list` — installed/downloaded generic models with size, source and fit.
  - `import <path>` — add a local file/folder by reference.
  - `remove <id>` — remove a record/managed download with confirmation; refuses a loaded model.
  - `run <id> [--context N] ...` — start through the existing launch/runtime path, or the same choices through `nostroma launch`, where "GGUF models" appears as an extra family only when the person opens the family chooser. Exact flag spellings beyond these verbs are left to the builder; `--family gguf --model <id>` is the non-interactive launch spelling.
  - `nostroma components engine` and `nostroma update` include the installed `nostroma-gguf` component next to shape engines, naming it as the generic engine, without changing the Nostroma engine rows.
- **API.** Once a generic model is loaded by the app or Terminal runtime, it is served by the normal Nostroma server on the normal local endpoints with the normal auth and profile ownership: `/v1/chat/completions`, `/v1/messages` and stateless `/v1/responses`, streamed and non-streamed, as described in 6.2. Standard chat, tools and reasoning work; images work when the model has an mmproj; stateful Responses features and `/v1/messages/count_tokens` are refused in v1. `GET /v1/models` lists the loaded model. Management (search/download/remove) is not added to the public inference API in v1; the API's job is to run the loaded generic model like any other. Requests for unsupported endpoints/features get a plain 4xx response, not a server failure.

## 7. Failure handling

- **Hugging Face unreachable or rate-limited.** Catalog shows a plain offline/retry message; installed and local models still load and run. A failed metadata request changes no library records.
- **Download interrupted or cancelled.** `.part` files stay for resume; no record is written until every selected file verifies. Starting a download again resumes when the server honors ranges, otherwise restarts the affected file with a plain note.
- **Checksum/size mismatch.** The bad file is moved aside as `.bad`, the record is not created, and the message gives the filename. No automatic infinite retry; a later explicit retry starts clean.
- **Disk full.** Checked before download and reported before bytes are written; an error during download leaves the record absent and the `.part` for cleanup/resume. The app never silently frees space or deletes another model.
- **Unsupported model, quantization or missing shard.** The library/engine refuses with the model or file named. A model that downloaded but fails to load remains installed so the person can see the reason and remove it; other models and engines keep working.
- **Engine missing or not installed.** Launch/ensure says the generic engine is needed and fetches it from the signed feed with a visible engine step. The server start itself downloads nothing. Offline or a feed without a fitting package gives a plain message, and there is no fallback to an external binary. If a GPU engine package loads and fails, the error names the engine; the person can switch the model to CPU in its settings.
- **Model running / process busy.** Remove and revision changes refuse while the model is loaded or serving requests; the person unloads first. Engine updates use the existing in-use checks and never stop another model.
- **Older Controls reading the feed.** The generic engine is a new top-level feed member `generic_engines`, and generic models are generated locally, so older Controls ignore both by the feed format's rule that unknown members are ignored. They never scan `<components>/gguf/engine` or choose `nostroma-gguf` for an existing model. No existing component id, family, feed member, pin or manifest changes.

## 8. Security, privacy and licensing

- Engine trust is the existing signed-component trust: the feed signature, manifest hash and every file hash are checked before install and at each start. Model files are never executed as code; only the signed engine parses them.
- Model download trust is the pinned revision, exact size and LFS SHA-256; paths are relative, sanitized and confined to the record folder. URL construction and redirects never send the Hugging Face token to untrusted hosts. Tokens are read from `HF_TOKEN`, never persisted, printed or put in metadata.
- Model licenses belong to their publishers: show the license and card link, require the person to accept gated terms on Hugging Face, and do not redistribute model weights through Nostroma's feed. Engine licences and llama.cpp attribution ship in the component package.
- Removing a downloaded model resolves the record's managed folder under the current `<models>/gguf/` and refuses anything outside it; local imports are never deleted. Symlinks inside a managed download are rejected or not followed on removal.

## 9. Tests and checks

- **No default regression.** Existing model/engine tests stay unchanged and pass. New focused tests assert that with no generic models, the model table, family payloads, run-config validation of existing families, `nostroma launch` choices (apart from the extra family entry) and engine resolution return the same results; `nostroma-engine`, `nostroma-q4-lite` and `nostroma-dsv41` selection never returns `nostroma-gguf`. `tests/terminal` stays green and `no-llama-server.test.mjs` is unmodified and passes. A feed without `generic_engines`, and a feed with it, both parse and leave shape-engine/update behavior unchanged; `nostroma-gguf` is never installed or scanned under `components/engine` or `components/shapes`.
- **Offline unit tests** use a local fake Hugging Face API/download server or `file://` mirrors and fixture GGUF headers: search and repo parsing, license display, quant grouping, split shards, incomplete sets, mmproj separation and projector changes on one record/id, pin refusal, path traversal, token non-disclosure, resume/cancel, checksum mismatch, disk-space refusal, atomic records, configured models-folder resolution and move, local import and remove rules, fit estimates, backend selection (GPU fit, no-GPU/CPU fallback, explicit CPU), config/profile id stability. No test downloads a real model.
- **Engine component and adapter tests** use a stub `llama-server` that answers `--version`, `/health`, chat streaming and an error (never a real inference backend): signed component staging/start/update through the existing component tests, `generic_engines` install/update, the `gguf` start test, argument construction, loopback binding and shutdown, unsupported feature refusals, translation of text/reasoning/tool/usage streams and the three chat dialects including stateless Responses, stateful Responses/count_tokens refusals, capability flags, and auth/public endpoint smoke. A real engine-package signature test uses the normal tooling.
- **Packaging tests** check that a generic engine archive gets id `nostroma-gguf`, is listed under `generic_engines`, is never accepted as `nostroma-engine` or a geometry engine, and that older feed parsing key sets still work without the new member; the existing feed/package tests continue to cover Qwen shapes and DeepSeek.
- **Manual acceptance on Windows** (not part of the automated suite): install the signed `nostroma-gguf` Windows CUDA or CPU package; download one small public GGUF and one split quant; run text chat through the app, Terminal and API; run a vision model with mmproj; import the owner's local small DeepSeek GGUF; then confirm an existing Qwen3.8/DeepSeek-V4.1 path still selects its old engine and no external `llama-server` is used. Real speed is measured and reported separately, not promised here.

## 10. Delivery phases

1. **Control foundation (no UI change yet).** `gguf_library.py` with catalog parsing, pinned download, registry/records, configured models-folder resolution, local import, fit metadata, run-config/profile generation and unit tests against fakes. The shared pinned download primitive is factored without changing setup behavior for existing models.
2. **Generic engine component.** `gguf_engine.py`, `generic_engines` feed member and parser, `updater` step, reserved id in `shape_engine`, build script for the pinned llama.cpp commit, packaging mode, signed Windows CUDA+CPU packages, install/update/start/verification tests. No existing component paths or folders change.
3. **Server adapter and API.** `serve/gguf_kind.py` + backend, native-tokenizer skip for `arch: "gguf"`, stream/tool/reasoning/image translation for chat completions, Messages and stateless Responses, refusals, capability flags, runtime ownership tests with the stub engine; one real local smoke test on Windows.
4. **Terminal and app integration.** `nostroma gguf` commands, `nostroma launch` family choice, app host native routes and "GGUF models" screen, loaded-model lifecycle, `AppGuide.tsx`, model table/fit integration, non-regression checks for existing screens and defaults.
5. **Coverage and platforms.** mmproj UI polish, remaining Linux CUDA/HIP, Windows HIP, macOS Metal, SYCL packages as built by the release pipeline, broader catalog/quant handling, docs (`docs/MODELS.md` or a new `docs/GGUF.md`), and real acceptance with the owner's small DeepSeek model. Embedding/reranker/audio support can follow only after v1 is approved and validated with llama.cpp's corresponding server mode.

Each phase is a separate reviewable change. Phase 1 can land without offering the feature in the app; the "GGUF models" screen/command appears only when its control, engine and adapter are usable, so a person never sees a half-working download button.

## 11. What is left to the builder

- Exact Python function/dataclass names and route payload schemas; the module boundaries, feed member, component folder and component identity above are fixed.
- Whether the generic engine executable is the built `llama-server` directly or a thin same-package wrapper with the `nostroma-gguf` name, as long as `--version` identifies the component and no external binary is used.
- The exact llama.cpp flag set and the request/stream translation details, within the features and refusals in 6.2.
- The pinned upstream llama.cpp commit and per-backend build details; the source pin and licence must be recorded in the package manifest/release notes.
- Test fixture shapes, stub engine implementation, and the wording of app/CLI messages in the project's existing plain style.
- The exact DeepSeek small GGUF used for manual acceptance; the owner can provide the already-downloaded file when the feature reaches the acceptance step.
