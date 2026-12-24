# Nostra1 data and license register

**Status:** P1.2 of [OWN_MODEL.md](OWN_MODEL.md). Draft 24 December 2026 against Nostroma 0.2.17.
**Purpose:** one row per training data source, with its license, size, SHA-256 and use. This page is the list the
training code may read from. A source without a row here is not used.

Nothing here is downloaded yet except the project's own repository. A row with `to record` in the size or SHA-256
column is a proposal, not data in hand. Do not train on it until the row is complete.

## Policy (D4 default)

The owner set this default on 24 December 2026; the owner may change it in the Decision log of
[OWN_MODEL.md](OWN_MODEL.md).

- **Allowed code licenses:** MIT, BSD-2-Clause, BSD-3-Clause, ISC, 0BSD, Apache-2.0, PSF-2.0, Unlicense, CC0-1.0,
  and project-owned code.
- **Allowed data licenses** (for text that is not code): CC0-1.0, CC BY 4.0, ODC-By 1.0, and project-owned text.
  Attribute as the license asks, in `docs/MODELS.md` and the release notes (P6.2, P6.5).
- **Refused by default:** GPL, AGPL, LGPL, CC BY-SA, CC BY-NC, "all rights reserved", and any source without a
  license. Share-alike and non-commercial licenses do not fit the Apache-2.0 weights (D4). A refusal needs an
  owner decision in the Decision log, not a note here.
- **A dataset with mixed per-file licenses** (for example a code dump that keeps each file's own license) is used
  only after P1.3 filters it to the allowed list and the filter records the license of every kept file. The
  dataset's own terms of use are read and kept beside the row.
- **One row per snapshot.** A new fetch of the same source is a new row with its own date, size and SHA-256.
- **The hashes are measured.** Size and SHA-256 come from the downloaded file or archive. No number is copied from
  a web page or typed from memory.

## Register: recorded sources

| ID | Source | What it is | License | Size (bytes) | SHA-256 | Use | State |
| --- | --- | --- | --- | ---: | --- | --- | --- |
| `NOSTROMA-SRC-2026-12-24` | Nostroma repository, commit `a7bde6cf4c66d3ecd34ab800871afee85d94bbe7` | `git archive --format=tar HEAD` of the tracked tree: 8,433 files, code, docs, tests and vendored third-party folders | MIT for the project's own code (`LICENSE`); vendored folders keep their own licenses and are excluded from training code (see the row note) | 205,998,080 | `b35168c07c81bc25d390b778eedb883c63d8c185702e8add90769a82d29c9a11` | Project-owned code and docs for the coding corpus; the text subset is chosen in P1.3 | recorded |

Notes on this row:

- The archive is the whole tracked tree, not the training subset. It holds `third_party/`, `data/`, model packs and
  other files that are not training text and have other licenses. P1.3 selects files to keep (for example
  `src/`, `include/`, `serve/`, `nostroma_cli/`, `nostroma_control/`, `apps/host/server/`, `tools/`, the tests and
  the docs) and refuses `third_party/`.
- This row was measured on the working copy on 24 December 2026 with `git archive --format=tar HEAD | wc -c` and
  `git archive --format=tar HEAD | sha256sum`. The uncommitted plan docs of this day are not in the archive, because
  it is taken from the commit.
- **P1.3 corpus from this row** (`research/data/build_corpus.py`, report `research/data/report.json`): 3,296 files
  kept of 8,433 in the tar; 3,129 train files (35,022,096 characters) and 167 held-out files (1,676,658
  characters); `third_party/` and vendored folders are never read. With the 32,768 tokenizer (`P1.4`,
  `research/data/token_report.json`): 10,283,499 train tokens and 506,915 held-out tokens (4.7 % of tokens). The
  train and held-out splits live in `research/data/out/`, which is not committed.

## Proposals for the code corpus

These rows are proposals. The license column is the license each project publishes; check it against the
`LICENSE` file in the fetched snapshot before the row moves to "recorded". The size and SHA-256 columns stay
`to record` until the snapshot is downloaded and hashed.

### P1. Proposals with a single clear license

| ID | Source | What it is | License (verify on fetch) | Size (bytes) | SHA-256 | Use | State |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `CPYTHON-SRC` | The CPython repository (`python/cpython`), a pinned release tag | Python standard library and interpreter source, plus its tests and docs | PSF-2.0 | to record | to record | Python code | proposed |
| `GO-SRC` | The Go repository (`golang/go`), a pinned release tag | Go standard library and compiler source | BSD-3-Clause | to record | to record | Go code | proposed |
| `RUST-SRC` | The Rust repository (`rust-lang/rust`) and `rust-lang/cargo` and `rust-lang/stdarch`, pinned tags | Rust compiler, standard library, package manager | MIT OR Apache-2.0 (dual) | to record | to record | Rust code | proposed |
| `FREEBSD-SRC` | The FreeBSD source tree (`freebsd/freebsd-src`), a pinned release tag | C system source and userland | BSD-2-Clause (some files other BSD or permissive licenses; filtered in P1.3) | to record | to record | C code | proposed |
| `PERMISSIVE-JS` | A pinned set of Apache-2.0 and MIT JavaScript and TypeScript projects (the list is fixed in P1.3) | Web code: Node servers, libraries, tests | MIT / Apache-2.0 per selected project | to record | to record | JavaScript and TypeScript code | proposed |

### P1.2. Project-owned and first-party data

| ID | Source | What it is | License | Size (bytes) | SHA-256 | Use | State |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `NOSTROMA-TOOL-EXAMPLES` | Tool-call examples written for Nostra1 (Phase 5, P5.3) | Prompts and answers in the own agent's tool format | project-owned (Apache-2.0 weights; examples under the repository license) | to record | to record | Tool-use training (P5.3) | proposed |

### P1.3. Mixed per-file license dumps (allowed only after filtering)

| ID | Source | What it is | License | Size (bytes) | SHA-256 | Use | State |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `STACK-V2-PERMISSIVE` | The Stack v2 permissive subset (BigCode), gated download | Source code files whose own license is permissive; the dataset keeps each file's license | per-file original licenses; the dataset terms of use apply and are kept beside the row | to record | to record | Code across many languages, after P1.3 keeps only the allowed list | proposed, gated |
| `STACK-SMOL` | `bigcode/the-stack-smol`, a small The Stack sample | A small sample in the same per-file format | per-file original licenses | to record | to record | Pipeline tests and the tiny prototype (P1.3, P3.2), not the full run | proposed, gated |

The two Stack rows are proposals for when more code is needed than the single-license sources give. They are not
used before the terms of use are read and the per-file filter of P1.3 exists.

### Proposed order

1. `NOSTROMA-SRC-2026-12-24` first: it is in hand, it is owned by the project, and it is enough to test the
   pipeline end to end.
2. `STACK-SMOL` or the single-license sources next, for language variety in the tiny prototype.
3. The larger single-license sources and `STACK-V2-PERMISSIVE` at Phase 4, when P4.1 fixes the token target.

## How to record a row

1. Download the source at a pinned tag, revision or commit. Never a moving branch. Write the tag or revision and
   the date in the row.
2. Hash the downloaded file or archive, not the files inside a folder:
   - Linux: `sha256sum <file>`
   - Windows PowerShell: `Get-FileHash <file> -Algorithm SHA256`
   - Git tree: `git archive --format=tar <commit> | sha256sum` and `git archive --format=tar <commit> | wc -c`
3. Read the `LICENSE` file in the snapshot. If it is not on the allowed list, mark the row `refused` and say why.
4. Add the row to the right table with every column filled. Change `to record` to the measured number.
5. A dataset with terms of use keeps a copy of the terms beside the row (path and SHA-256 in the row's note).

## Refused examples (not used)

These are named so nobody adds them by mistake:

| Source | Why refused |
| --- | --- |
| The Linux kernel | GPL-2.0 (copyleft). |
| Any repository with no `LICENSE` file | No license means no grant to use it. |
| Stack Overflow posts | CC BY-SA (share-alike). |
| MDN and Wikipedia text | CC BY-SA (share-alike). |
| Common Crawl pages, raw web text | No per-page license; a page cannot be cleared. |
| A source removed by its author (opt-out list of a code dataset) | The author asked for removal; P1.3 honours the dataset's opt-out list. |
