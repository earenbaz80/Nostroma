# Roadmap: GGUF download fix and curated catalog (2026-12-29)

Companion: [2026-12-28-gguf-models-roadmap.md](2026-12-28-gguf-models-roadmap.md) and
[2026-12-28-gguf-models-design.md](../specs/2026-12-28-gguf-models-design.md).
This file is the continuation point for the work done on 2026-12-29.

## 1. Done and verified

### 1.1 Large GGUF downloads no longer stop near 4 GB
- `apps/host/server/control-runtime.mjs`: `runCli` in `onLine` mode keeps only the latest
  JSON record and never kills the child at 4 MB; the 4 MB cap stays for calls without
  `onLine`. The final line without a newline is processed on close.
- Test in `apps/host/tests/component-updates.test.mjs` feeds more than 4 MB of progress
  lines and checks the child stays alive and the final record is returned.
- Committed as `ccd54763` and pushed to `github/main` (together with the 52 earlier local
  commits on `main`; `main` and `github/main` are in sync).
- Real UI download of `unsloth/Qwen3-8B-GGUF · Q5_K_M` (5,851 MB) in the isolated host
  (port 8892): POST 200, job `done`, file size exact, library entry `ready`, no new lines in
  `host.log`. The test files were later removed (see section 4).

### 1.2 Curated GGUF catalog (not committed yet)
- **Data:** `nostroma_control/gguf_curated.json` (schema 1, 9 entries; LF newlines).
  Each entry pins repo, 40-char commit, group_key, quant, title, licence, note, vision +
  optional projector, tags, total_bytes and files with size and SHA-256.
  Initial entries: Qwen3-8B / 4B / 14B, Qwen2.5-Coder-7B-Instruct, Mistral-7B-Instruct-v0.3,
  DeepSeek-R1-Distill-Qwen-7B, Llama-3.2-3B-Instruct, Gemma-2-9B-It (all Q4_K_M), and
  SmolVLM-256M-Instruct Q8_0 with `mmproj-SmolVLM-256M-Instruct-Q8_0.gguf`.
- **Reader:** `nostroma_control/gguf_curated.py`: `load_catalog`, `validate_entry`,
  `verify_entry`, `catalog_entries` (adds `installed: {id, ready} | null` when the local
  library has the same repo, commit and group_key), `dump_catalog`.
- **Tool:** `packaging/gguf_catalog_tool.py`:
  - `add REPO --group Q4_K_M [--title] [--note] [--projector] [--tag] [--license] [--require-license] [--catalog]`
  - `verify [--offline] [--catalog]` — checks commit, group, files, sizes, SHA-256, licence and projector against Hugging Face; exit 1 on any difference.
  - `list [--catalog]`
- **Control entry:** `nostroma_control/gguf_control.py` subcommand `catalog`.
- **Endpoint:** `GET /api/gguf/catalog` in `apps/host/server/index.mjs` through
  `native-control.mjs` (`ggufCatalog`) and `control-runtime.mjs` (`ggufCatalog`, boot `gguf`,
  command `['catalog']`).
- **UI:** `apps/host/src/components/GgufModels.tsx` shows **Recommended** above the search
  with title, size, licence and note per row; **Download** posts `{repo, revision: commit,
  group: group_key, projector}` to `/api/gguf/download`; **Installed** replaces the button when
  the entry is in the library. CSS rows for `[data-gguf-catalog]` in
  `apps/host/src/styles/app.css`. One new string in the 9 locale files; App guide row
  `Otros modelos GGUF` updated in 9 files; `docs/GGUF.md` updated.
- **Tests:** `tests/terminal/test_gguf_curated.py` (8 tests); 2 new tests in
  `apps/host/tests/gguf-bridge.test.mjs`.
- **Checks run:** `verify` against Hugging Face: all 9 entries OK. Python focused tests:
  36 passed (`test_gguf_curated`, `test_gguf_catalog`, `test_gguf_cli`, `test_gguf_library`).
  `apps/host`: `gguf-bridge`, component-updates, locale and guide tests 75/75; `tsc` and
  `eslint` OK; `npm run build` OK. Isolated host: `GET /api/gguf/catalog` HTTP 200 with 9
  entries; Qwen3-8B Q4_K_M shows `installed` with `gguf-qwen3-8b-q4-k-m-5b63af41`, `ready`.
  Playwright on the built UI: 9 rows, 3 Installed, 6 Download buttons enabled, no console
  errors; screenshot reviewed.

## 2. Next steps (in order)

1. **Commit the curated catalog** (local, no push unless asked). Suggested split:
   - `[Other] Add curated GGUF catalog, its verification tool and the catalog endpoint`
     (module, JSON, script, `gguf_control.py`, server files, server-side test).
   - `[GUI] Show Recommended curated models in the Other GGUF panel` (component, CSS,
     locales, App guide, bridge tests).
   - `[Docs] Document the curated GGUF catalog and its maintenance tool` (`docs/GGUF.md`).
2. **Try one real download from Recommended** in the isolated host: pick a small entry not
   installed (Llama-3.2-3B-Instruct, 1.9 GB, or SmolVLM-256M with its projector after
   removing it), click **Download**, and check POST 200, job `done`, exact file size and the
   row changing to **Installed**. This was not tested yet.
3. **Push / PR** only if the owner asks. `main` is already up to date with `github/main` up to
   `ccd54763`.
4. **Done after the roadmap was written:**
   - `nostroma gguf catalog` in the Terminal CLI (with `--feed`).
   - The catalog moved to the signed feed's optional `gguf_models` member: `feed.py` parses
     and validates it (`gguf_models`, `gguf_models_dropped`), `feed_models.load_gguf_catalog`
     reads the feed or its signed cache, `gguf_curated.catalog_entries(feed=...)` uses the
     feed list when present and the embedded `gguf_curated.json` otherwise, the host passes
     `NOSTROMA_UPDATE_FEED` to `catalog`, and `feed_tool build-feed --gguf-models FOLDER` /
     `verify-feed` publish and check it. Tests in `tests/terminal/test_gguf_curated.py`
     (`FeedCatalogTests`).
   - Daily CI check (`.github/workflows/gguf-catalog.yml`): runs `verify` against Hugging Face,
     fails the run and opens or updates an `[Other]` issue when an entry stops matching;
     closes that issue when all match again.
5. **Optional later work:**
   - Translate the catalog `note` text (today it is English only, shown as-is in all languages).
   - Filter or sort Recommended by fit (VRAM/RAM) or tags.

## 3. Decisions

- Catalog data lives inside the `nostroma_control` package (`gguf_curated.json` beside the
  reader) so the packaged Control bundle copies it without a new list to maintain.
- One catalog row = one model group of one commit. Download uses `revision = commit`, so the
  bytes are exactly the verified ones.
- `installed` matches repo + commit + group_key in the local library; a different revision
  or another model group is not "Installed".
- `verify_entry` refuses a changed commit, incomplete group, text-chat hint, changed
  files/size, changed licence and a missing or non-downloadable projector.
- UI reuses existing locale keys `Recommended`, `Installed` and `Download`; only the intro
  sentence is new.
- The catalog row shows `title` (which already includes the quant) plus size, licence and
  note; the separate quant label was removed to avoid repeating it.

## 4. Cleaned up and open state of the test folder

- Removed from `build/gguf-vision`: the Q5_K_M model folder and its job, run, library,
  profile and lock files; the Q5_K_M entry in `library-after-q5.json` (the real library now
  has 3 entries; Coder, Qwen3-8B Q4_K_M and SmolVLM are still installed).
- Still in `build/gguf-vision` (all git-ignored): Qwen2.5-Coder-7B Q4_K_M (4.4 GB),
  Qwen3-8B Q4_K_M (4.7 GB), SmolVLM-256M (266 MB), old 0.2.17 engines, `control/` copy,
  logs, JSON snapshots and `shots/`. About 10 GB can be deleted if the isolated tests are no
  longer needed; evidence worth keeping is in `shots/`, the Qwen3/Coder JSON and logs, and
  the small workspaces.
- The isolated `control/` copy got `gguf_curated.py`, `gguf_curated.json` and the updated
  `gguf_control.py` for the endpoint check. `build/gguf-vision/ui-gguf-catalog.mjs` is the
  Playwright script used to check the Recommended section.

## 5. Files touched on 2026-12-29 (uncommitted)

- `nostroma_control/gguf_curated.py` (new), `nostroma_control/gguf_curated.json` (new)
- `nostroma_control/gguf_control.py`
- `packaging/gguf_catalog_tool.py` (new)
- `tests/terminal/test_gguf_curated.py` (new)
- `apps/host/server/control-runtime.mjs`, `native-control.mjs`, `index.mjs`
- `apps/host/src/components/GgufModels.tsx`, `AppGuide.tsx`, `AppGuide.{zh,ja,de,fr,es,ru,pt,ko}.ts`
- `apps/host/src/locales/{en,zh,ja,de,fr,es,ru,pt,ko}.json`
- `apps/host/src/styles/app.css`
- `apps/host/tests/gguf-bridge.test.mjs`
- `docs/GGUF.md`
