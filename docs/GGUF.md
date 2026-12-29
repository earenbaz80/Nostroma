# Other GGUF models (Otros modelos GGUF)

Other GGUF models are an optional, separate mode. They run on their own
`nostroma-gguf` engine (a signed `llama-server` package) and never change the
default Nostroma engine, models, settings or profiles. When the mode is not
used, existing models and paths are unchanged.

## Limits in this version

- **Vision is opt-in.** Other GGUF models use text only unless a vision
  projector (`mmproj`) is downloaded with them or found beside a local model.
  With a projector, images are accepted as base64 data URLs in OpenAI chat,
  Anthropic Messages and stateless Responses; remote image URLs and
  `count_tokens` with images are refused, and structured output stays
  unavailable. Without a projector, image requests keep the text-only refusal.
- **Dialects.** `/v1/chat/completions`, `/v1/messages` (stream and non-stream),
  stateless `/v1/responses`, and `/v1/messages/count_tokens` (counted by the
  loaded engine's tokenizer). Stateful Responses, disk sessions, `/slots`
  controls, embeddings, rerank, audio, structured output (`response_format` /
  JSON schema) and server-side MCP tools are refused with a plain 4xx error.
- **One request at a time.** Other requests queue.
- **No automatic engine updates.** Choosing, loading or running a model never
  replaces an installed engine. Updates happen only with `nostroma update` or
  the explicit engine update action in the app.

## Where models come from

- **Curated catalog:** Nostroma keeps a short list of recommended GGUF models
  in `nostroma_control/gguf_curated.json`. Each entry pins one repository, one
  commit and one complete model group (files, exact sizes and SHA-256), plus
  the licence, an optional vision projector and a short note. The app shows it
  as **Recommended** above the Hugging Face search; the note is shown in the
  interface language when one of the nine interface catalogs translates it (a
  new note that arrives through the feed stays in English until translated).
  Downloading an entry uses
  that commit, so the bytes are the ones the list checked.   Maintain the list
  with `python packaging/gguf_catalog_tool.py add REPO --group Q4_K_M` (adds or
  refreshes one entry from Hugging Face) and check it with
  `python packaging/gguf_catalog_tool.py verify` (asks Hugging Face and reports
  a changed commit, file, size, SHA-256, licence or projector). `verify`
  retries a request that fails because Hugging Face does not answer, and
  reports those entries apart from a real difference: it exits 0 when
  everything matches, 1 when an entry differs and 2 when Hugging Face did not
  answer for some entry. `verify --feed URL|DIR` also checks the `gguf_models`
  member of a signed update feed when the feed carries one; a feed that
  cannot be read or has no such member is a warning, never a catalog failure.
  `verify --offline` checks the file's format without the network. `updates`
  lists the entries whose repository has a newer commit than the pinned one
  and says whether `main` keeps the same files or changed them. `refresh`
  brings the catalog back in line: an entry that no longer matches is read
  again from its repository's `main` (title, note, tags and projector are
  kept; commit, files, sizes and licence come from Hugging Face), and an
  entry whose `main` only moved the commit with the same files gets the new
  commit; an entry whose `main` has different files is left for review. A
  daily GitHub Actions workflow (`.github/workflows/gguf-catalog.yml`) runs
  `verify` against Hugging Face with the published feed; a real difference
  fails the job and opens (or updates) an issue titled
  `[Other] Curated GGUF catalog differs from Hugging Face` with the output,
  uploads the output as the `gguf-catalog-verify` artifact, and opens a pull
  request with the catalog refreshed by `refresh` when every changed entry
  can be updated. That pull request step needs the repository setting
  **Allow GitHub Actions to create and approve pull requests**
  (Settings → Actions → General → Workflow permissions) turned on; with it
  off, the step fails because the workflow token cannot create pull
  requests. A real test on 2026-12-29 found the setting off and the step
  failing until it was turned on. An outage of Hugging Face fails the job
  without touching the issue. The issue closes by itself when a later run
  finds every entry matching. A non-blocking step adds to the run summary the repositories
  with a newer commit than the pinned one.
  `nostroma gguf catalog` lists the curated entries in the Terminal, each with
  its title, size, licence, note and whether that verified revision is
  **Installed** or available to **Download**; `--output json` gives the same
  data the app uses, including `installed: {id, ready}` when it is in the
  library.
  The signed update feed can carry a `gguf_models` member with the same
  entries (`{"models": [...]}`), so models are added or withdrawn without a
  new app version. When the feed has that member, its list replaces the
  embedded catalog; a feed without it (or one that cannot be read) keeps the
  embedded catalog. An empty list withdraws the catalog. Each feed entry is
  validated like the embedded ones; a malformed entry is left out with one
  log line and the rest work. The last verified feed is kept in
  `<components>/.updates/feed-models.json` (signature checked again when
  read), so an offline PC still sees the feed's list. Pass the feed with
  `nostroma gguf catalog --feed /path/to/feed` or set
  `NOSTROMA_UPDATE_FEED`; the app host passes `NOSTROMA_UPDATE_FEED` and reads
  the feed or its cache (`NOSTROMA_NO_ACQUIRE`, set by the app host, never
  downloads). The release tool publishes it with
  `python packaging/feed_tool.py build-feed ... --gguf-models FOLDER` (the
  folder holds one `<name>.entry.json` per entry; an invalid one stops the
  build) and `verify-feed` lists the count and exits 3 if Control would drop
  an entry. The release workflow (`.github/workflows/release.yml`) writes that
  folder from the shipped catalog with
  `python packaging/gguf_catalog_tool.py export-feed release/gguf-models` and
  passes `--gguf-models release/gguf-models` to `build-feed`, so the published
  feed carries the same entries as the embedded catalog.
- **Download:** a Hugging Face repository is resolved to a commit SHA once;
  the complete split set of one model group is downloaded into the configured
  models folder. Files are verified (size and SHA-256), and the library record
  keeps the repository, commit, group, files, projector when chosen, licence
  and title. A different revision is a separate explicit download. The
  projector is opt-in: pass `--projector NAME` with a pinned `mmproj*.gguf`
  file from `nostroma gguf files`. Without it the download stays text only.
- **Local import:** `nostroma gguf import PATH` adds GGUF files that stay where
  they are; only the library record is written under the data folder. One
  `mmproj*.gguf` file in the model folder is attached automatically; more than
  one is refused, and a projector file alone is refused.

## Terminal

```sh
nostroma gguf catalog
nostroma gguf catalog --output json
nostroma gguf search "qwen gguf" --output json
nostroma gguf files REPO --revision main --output json
nostroma gguf download REPO --group Q4_K_M --feed /path/to/feed
nostroma gguf download REPO --group Q4_K_M --projector mmproj-Model-f16.gguf
nostroma gguf import /absolute/path/to/Model-Q4_K_M.gguf
nostroma gguf list --output json
nostroma gguf run MODEL_ID --plan
nostroma gguf run MODEL_ID --backend cpu --context 8192
nostroma gguf run --path /absolute/path/to/Model-Q4_K_M.gguf
nostroma gguf remove MODEL_ID
```

`nostroma launch --family gguf --model MODEL_ID` is the same run path.
`run --plan` and `download` check availability without starting or changing
anything. The `download` command checks engine availability before it touches
the network.

Run choices (backend, context, GPU layers, engine version) are saved per model
in the GGUF settings record and validated only by the generic settings code,
never by the native engine validation. Engine version choices are
`Newest (automatic)`, the retained previous version for the selected backend,
and any version pinned by the model. A pin that is missing for a newly selected
backend gives a plain error and offers `Use newest (clear pin)`; it is never
silently switched.

## App and API

The app shows **Otros modelos GGUF** in Modelos. At the top, **Recommended**
lists the curated catalog: each row shows the title, quant, size, licence and
note (in the interface language), with **Download** (or **Installed** when that
revision is already in the library); the Hugging Face search and the repository
box stay below it. Above the list, a **Tag** selector filters by one model tag
(chat, code, small, vision, reasoning; **All tags** by default) and an **Order**
selector sorts by **Recommended**, **Fits this PC first** or **Smallest first**.
When the hardware report gives a RAM figure, each row also says **Fits in
memory** or **Needs more memory**: the fit compares the model files' total size
with the RAM minus the 10 GB the system keeps plus the graphics memory of the
largest usable card (a UMA chip counts only its own carve-out), minus 1 GB
kept for the context and the runtime buffers; the projector is not estimated. Search
or paste a repository, see licence and files, choose **Vision projector
(optional)** or **Text only** before download, download, import a local file,
and for each installed model Load/Unload, Settings and Remove. If no compatible engine is available, the
area says **Not available on this computer yet** and offers no download or
load. A loaded model appears in Monitor with only its real engine readings;
missing values show as `—`. `/health`, `/v1/status`, `/v1/models`, `/metrics`
and `/props` report the vision capability and the loaded projector; chat
pictures stay subject to the app's own model vision check.

The Python host exposes `/api/gguf/availability`, `/api/gguf/library`,
`/api/gguf/catalog`, `/api/gguf/search`, `/api/gguf/files`, `/api/gguf/download` (optional `projector`),
`/api/gguf/import`, `/api/gguf/remove` and `/api/gguf/settings/:id`; `/api/models`
adds a `gguf` key only when generic entries exist.

## Platforms and engines

Packages use the `nostroma-gguf` component id in the signed feed's
`generic_engines` member. Availability opens a platform/backend only when a
fitting package is installed or offered by the feed:

- Windows x86-64: CUDA, CPU, HIP
- Linux x86-64: CUDA, HIP, SYCL, CPU
- Linux ARM64: CUDA (DGX Spark)
- macOS ARM64: Metal, CPU
- macOS x86-64: CPU

Unsupported combinations are refused with a plain reason and are never
attempted. Packages are produced and signed by the release pipeline.

## Licences and privacy

Model files stay on the computer; each model's licence comes from its
repository and is shown before download. The engine package carries the
llama.cpp licence and pinned upstream commit/source in its manifest and release
notes. A generic server binds only to `127.0.0.1`, uses its own internal key,
starts only the verified package binary (never a binary from `PATH`), and sends
no model data anywhere.

## Updating and rollback

`nostroma update` installs a newer verified `nostroma-gguf` package as the
default while keeping the previous version available per platform/backend for
rollback. Pinned models keep their version. Removing a model releases its pin.
A failed update or start check leaves the active engine and models unchanged.
