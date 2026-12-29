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

### 1.2 Curated GGUF catalog (committed as bba9a221, 7d873ff5 and 6fda6c7d)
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

### 1.3 Feed member, CLI, CI, real downloads and optional work (same day, later)

- `nostroma gguf catalog [--feed]`: the Terminal command. The signed feed's `gguf_models`
  member replaces the embedded list (`feed.py`, `feed_models.py`, `gguf_curated.py`,
  `gguf_control.py`, `control-runtime.mjs`, `feed_tool.py --gguf-models`); the last verified
  feed is cached. Tests: `FeedCatalogTests` in `tests/terminal/test_gguf_curated.py`.
  Committed as `4807d587`.
- Daily CI `.github/workflows/gguf-catalog.yml`: `verify` against Hugging Face; a mismatch
  fails the run and opens or updates an `[Other]` issue, and a later matching run comments
  and closes it. Committed as `f5d918bc`; pushed to `github/main` with the next commit.
- Docs `docs/GGUF.md`, `docs/TERMINAL.md` and this roadmap. Committed as `5f3042ec`; pushed
  to `github/main` (`6fda6c7d..5f3042ec`).
- Real downloads from Recommended in the isolated host (port 8892):
  - Llama-3.2-3B-Instruct Q4_K_M: POST 200, job `done`, 2,019,377,600 bytes, row changed to
    **Installed**.
  - SmolVLM-256M-Instruct Q8_0 with `mmproj-SmolVLM-256M-Instruct-Q8_0.gguf` (removed first,
    downloaded again): POST 200, job `done`, 278,824,384 bytes in total (model 175,054,528 +
    projector 103,769,856), SHA-256 equal to Hugging Face at the pinned commit and to the
    library record, row changed to **Installed**. Evidence:
    `build/gguf-vision/ui-gguf-smolvlm-download.json`, `smolvlm-download-ui.log`,
    `smolvlm-expected.json`, `shots/13-smolvlm-recommended-download.png` and
    `shots/14-smolvlm-recommended-installed.png`.
- Optional work:
  - The catalog notes are translated in the nine interface catalogs; the app reads them with
    `tr(entry.note)`, and a note with no translation stays in English.
  - Recommended has a **Tag** filter (All tags, chat, code, small, vision, reasoning) and an
    **Order** selector (Recommended, Fits this PC first, Smallest first); with a RAM figure
    from the hardware report each row says **Fits in memory** or **Needs more memory**
    (`src/lib/gguf-catalog.ts`, test `gguf-catalog-order.test.mjs`, App guide row in nine
    languages). Committed as `5cfe8ceb`; two unused variables in
    `apps/host/tests/gguf-bridge.test.mjs` that eslint reported were removed in `1ff0c148`.

## 2. Next steps (in order)

Nothing from this plan is pending: steps 1 to 4 and both optional items are done and pushed.
Possible later work, not requested: add more curated entries to the catalog file, and translate
a feed-only note in the nine interface catalogs when it is added.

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

- Removed from `build/gguf-vision` after the tests: the Q5_K_M model folder (earlier), then
  the four model folders (Llama-3.2-3B, Qwen2.5-Coder-7B, Qwen3-8B, SmolVLM-256M) with their
  library records, jobs and locks, the 0.2.17 engines (CUDA and CPU) and the `control/` copy.
  The folder went from 12,886 MB to 598 MB.
- Kept as evidence (all git-ignored): `shots/` (35 pictures, 19 MB), the logs, JSON and
  scripts in the root (`ui-gguf-smolvlm-download.json`, `smolvlm-expected.json`,
  `ui-gguf-*.mjs`, `run-host.sh`, the Qwen3/Coder JSON and logs), `home/`, the small
  workspaces, `profiles/`, `runtime/` and `runtime-0218/`.
- Also left (not evidence): the 0.2.18 CUDA engine (576 MB, only for more isolated model
  loads), `components/.updates` (1 MB, feed cache), `data/gguf/runs/` (4 run configs, 3 KB)
  and `data/gguf/library/.lock` (1 byte). `build/gguf-test/test-trust.json` stays for
  `run-host.sh`.

## 5. Files touched on 2026-12-29 (all committed and pushed)

- Curated catalog: `nostroma_control/gguf_curated.py` (new), `nostroma_control/gguf_curated.json`
  (new), `nostroma_control/gguf_control.py`, `packaging/gguf_catalog_tool.py` (new),
  `tests/terminal/test_gguf_curated.py` (new), `apps/host/server/control-runtime.mjs`,
  `native-control.mjs`, `index.mjs`, `apps/host/src/components/GgufModels.tsx`, `AppGuide.tsx`
  and `AppGuide.{zh,ja,de,fr,es,ru,pt,ko}.ts`, `apps/host/src/locales/{en,zh,ja,de,fr,es,ru,pt,ko}.json`,
  `apps/host/src/styles/app.css`, `apps/host/tests/gguf-bridge.test.mjs`, `docs/GGUF.md`.
- Feed and CI: `nostroma_control/feed.py`, `feed_models.py`, `gguf_curated.py`, `gguf_control.py`,
  `nostroma_cli/gguf_cmd.py`, `apps/host/server/control-runtime.mjs`, `packaging/feed_tool.py`,
  `tests/terminal/test_gguf_curated.py`, `tests/terminal/test_gguf_cli.py`,
  `.github/workflows/gguf-catalog.yml` (new), `docs/GGUF.md`, `docs/TERMINAL.md`.
- Optional work: `apps/host/src/lib/gguf-catalog.ts` (new),
  `apps/host/tests/gguf-catalog-order.test.mjs` (new), `apps/host/src/components/GgufModels.tsx`,
  the nine `AppGuide` files, the nine `src/locales/*.json` files and `docs/GGUF.md`.
- Commits: `bba9a221`, `7d873ff5`, `6fda6c7d` (catalog, UI, docs); `4807d587`, `f5d918bc`,
  `5f3042ec` (feed/CLI, CI, docs); `5cfe8ceb` (notes, tag filter, order and fit); `1ff0c148`
  (two unused variables in the GGUF bridge test); and this docs commit.
