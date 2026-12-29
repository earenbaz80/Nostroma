# Nostra1 data and license register

**Status:** P1.2 of [OWN_MODEL.md](OWN_MODEL.md). Draft 24 December 2026 against Nostroma 0.2.17; external rows
recorded 25 December 2026 (P4.2).
**Purpose:** one row per training data source, with its license, size, SHA-256 and use. This page is the list the
training code may read from. A source without a row here is not used.

The project's own repository was the first recorded row. On 25 December 2026 P4.2 downloaded, hashed and recorded
twelve external snapshots (`CPYTHON-SRC` through the `PERMISSIVE-JS-*` rows); the archives live under
`research/data/out/sources/` (not committed) and their measurements are in `research/data/sources_report.json`. A
row with `to record` in the size or SHA-256 column is a proposal, not data in hand. Do not train on it until the
row is complete.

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
| `CPYTHON-SRC` | `python/cpython`, tag `v3.15.3`, commit `3c3c05ec04b647b404a16fc93ec6ab8bd2e1e2d3` | Python standard library and interpreter source, tests and tools (`Lib/`, `Modules/`, `Objects/`, `Parser/`, `Python/`, `Include/`, `Tools/`, `Programs/`) | PSF-2.0 (`LICENSE` also lists ISC terms; both allowed) | 34732581 | `0b5aa12cf0166e778fb3968137d6232ab888371ba84384fa384e75aaa9d0c456` | Python code | recorded 2026-12-25 |
| `GO-SRC` | `golang/go`, tag `go1.27.5`, commit `f5502b774a978526436e7e00b1ddcdd37467d183` | Go standard library and compiler source under `src/` (`testdata/` excluded) | BSD-3-Clause | 35617142 | `359cc9d05bc3a54eb489dba637ca2152540888e54f350a5df6ca1d2caa823627` | Go code | recorded 2026-12-25 |
| `RUST-SRC` | `rust-lang/rust`, tag `1.101.0`, commit `4fe83d837d4fb63f0c49e9bf5c74ea07cb8ced25` | Rust compiler and standard library (`compiler/`, `library/`) | MIT OR Apache-2.0 (`LICENSE-MIT`, `LICENSE-APACHE`) | 40977243 | `b1886a7b8f7abff53bde2aa0261c3b8a8786946b646d14845440698c16637e84` | Rust code | recorded 2026-12-25 |
| `RUST-CARGO-SRC` | `rust-lang/cargo`, tag `0.102.0`, commit `6b5fa4792519f6f5da5af5cc67d7f00ae8170532` | Cargo package manager source (`src/`) | MIT OR Apache-2.0 (`LICENSE-MIT`, `LICENSE-APACHE`) | 4519691 | `51aa84df01b3b1a8dad3d1d0b5203dadf804736204c9415e8081f6a519f929e8` | Rust code | recorded 2026-12-25 |
| `RUST-STDARCH-SRC` | `rust-lang/stdarch`, tag `0.0.4`, commit `5edacd9877358f18579d264ad9da65e8c69f9e92` | Portable SIMD crate source (`coresimd/`, `src/`, `stdsimd-test/`, `stdsimd-verify/`) | MIT OR Apache-2.0 (`LICENSE-MIT`, `LICENSE-APACHE`) | 365627 | `5c2a9686269d013407e3be671a6e148bdcb6034557302c7189224d7cecdbb83b` | Rust code | recorded 2026-12-25 |
| `FREEBSD-SRC` | `freebsd/freebsd-src`, tag `release/15.2.0`, commit `188a89823921121b43c933fdee8060a1775d8dab` | C system source and userland (`sys/`, `lib/`, `libexec/`, `bin/`, `sbin/`, `usr.bin/`, `usr.sbin/`) | BSD-3-Clause detected in `COPYRIGHT` (BSD-2-Clause terms for FreeBSD code plus 4.4BSD terms); per-file header filter refuses copyleft, share-alike, non-commercial and non-listed SPDX licenses | 340482741 | `6762899c2b946ee2b42c25badf5631593657ce651b46ee3348f9aea493d49010` | C code | recorded 2026-12-25 |
| `PERMISSIVE-JS-EXPRESS` | `expressjs/express`, tag `v5.3.0`, commit `cf6722bf89a86905281d9160b6482e08166b5ef0` | Express web framework source and tests | MIT | 133651 | `9a5bd805f9045c1e724044e2d523ddbd1ce145fa4bec30cdbbb4067597ff18e6` | JavaScript code | recorded 2026-12-25 |
| `PERMISSIVE-JS-AXIOS` | `axios/axios`, tag `v1.23.0`, commit `18688132587885a6e376057b1cf7daaffdeae9d0` | Axios HTTP client (`lib/`, index files, `package.json`, `README.md`) | MIT | 1780863 | `f4db41e5dbf101c28f8bc36b7be3766b7b712a0de236c00814d11b2767f97daa` | JavaScript code | recorded 2026-12-25 |
| `PERMISSIVE-JS-LODASH` | `lodash/lodash`, tag `4.18.1`, commit `cb0b9b9212521c08e3eafe7c8cb0af1b42b6649e` | Lodash utility library source and tests | MIT | 895173 | `812af209b42cbcbbc83cd2c477af940c24317a94df7589e5d412bddcb9dd4c36` | JavaScript code | recorded 2026-12-25 |
| `PERMISSIVE-JS-PREACT` | `preactjs/preact`, tag `11.3.0`, commit `961992ede77efea32797e0ed466eca2e5b492773` | Preact UI library (`src/`, `compat/`, `hooks/`, `debug/`, `test/`) | MIT | 379543 | `a1e44154247bcee555be69e53133a4499906ff87e09c85ba01618ebda137ea26` | JavaScript code | recorded 2026-12-25 |
| `PERMISSIVE-JS-VITE` | `vitejs/vite`, tag `v8.4.6`, commit `b7d48ab6fa701064221b49f1fb1c4bd653b5af9b` | Vite build tool packages (`packages/`) | MIT | 13328761 | `09adec73b4721eadfa5b59236a34557c4ea3134caedcd62ace80fa13561fadf3` | JavaScript/TypeScript code | recorded 2026-12-25 |
| `PERMISSIVE-JS-TYPESCRIPT` | `microsoft/TypeScript`, tag `v7.1.2`, commit `715a8bf8d11b6ffac48be74167ea8caefa09e7a7` | TypeScript compiler and packages (`tsc/internal/`, `tsc/cmd/`, `packages/`, `tools/`; `testdata/` excluded) | Apache-2.0 (`LICENSE.txt`; `NOTICE.txt` lists third-party components and is not a license grant) | 28795208 | `b99296e570919e70675a3bfbf3379fa0a69399c99ff89841e58342eeda6de5e4` | Go/TypeScript/JavaScript code | recorded 2026-12-25 |

Notes on these rows:

- The archives are GitHub tarballs of the pinned commits (codeload), streamed and hashed by
  `research/data/fetch_sources.py` into `research/data/out/sources/` (not committed); measurements are in
  `research/data/sources_report.json`. Download total: 502,008,224 bytes.
- The snapshot license is read from each archive's root `LICENSE*`, `COPYING*` or `COPYRIGHT` file; `NOTICE`,
  `LICENSE-THIRD-PARTY` and `license-metadata` files list dependencies or metadata, not a license grant. Every row
  passed: the expected license is present and every detected license is on the allowed list.
- Selection and cleaning are done by `research/data/build_corpus_sources.py`; its report is
  `research/data/report.json` and the token counts are in `research/data/token_report.json` (tokenizer
  `nostra1-32768`).
- P4.2 license filter: the snapshot license applies to its files; a file is refused when its header carries an SPDX
  expression that does not evaluate true against the allowed list, or names GNU GPL/LGPL/AGPL, MPL, CC BY-SA/NC or
  non-commercial terms. The refusals are recorded per source and per reason in `research/data/report.json`
  (`license_refused_by_source`, `license_refused_by_reason`): `CPYTHON-SRC` 1 (`header names: LGPL`), `GO-SRC` 1
  (`header names: GPL`), `FREEBSD-SRC` 3,279, and 0 for every other source. The `FREEBSD-SRC` 3,279 split by reason
  group (first match in this order: GPL, CDDL, BSD-4, BSD-1, non-commercial, MIT-CMU, Beerware, other): GPL family
  1,939 (`spdx refused: GPL-2.0` 901, `spdx refused: GPL-2.0-only` 311, `header names: GPL` 258, `header names: GNU
  General Public License` 173, `spdx refused: GPL-2.0-or-later` 110, rest 186), CDDL 770 (`spdx refused: CDDL-1.0`
  759, `spdx refused: CDDL 1.0` 11), BSD-4-Clause 423 (`spdx refused: BSD-4-Clause` 388 and combined
  expressions), BSD-1-Clause 15, non-commercial 15, MIT-CMU 42, Beerware 18, other 57 (`spdx refused:
  BSD-2-Clause-FreeBSD` 37, `spdx refused: LicenseRef-OpenZFS-ThirdParty-PublicDomain` 7, `spdx refused: RSA-MD`
  6, `spdx refused: Brian-Gladman-3-Clause` 3, and four expressions of 1 each). The report keeps every exact reason
  string and its count; these groups are sums of those strings.
- The project row notes stay as P1.3 recorded them: the archive is the whole tracked tree, not the training subset;
  P1.3 selected 3,296 files of 8,433 (`third_party/` and vendored folders never read), 10,283,499 train tokens and
  506,915 held-out tokens (4.7 %) with the 32,768 tokenizer. P4.2 rebuilt the corpus from all recorded snapshots;
  the project snapshot contributed 3,296 files, 35,130,323 train characters and 1,568,431 held-out characters to
  the combined corpus below.
- **P5 instruction data (29 December 2026):** `NOSTROMA-SFT-SYNTH-2026-12-28` is generated, not downloaded: 3,500
examples total, 3,325 train and 175 held-out (5 %). `research/sft/token_report.json` measures 289,787 train tokens and
15,221 held-out tokens with `nostra1-32768`. `research/sft/build_sft.py` checks that no generated prompt equals a
  fixed evaluation prompt normalized (12 prompts checked, 0 collisions). Output files under `research/sft/out/` are
  not committed and rebuild with `python research/sft/build_sft.py`. Tool-use examples store the XML call as
  assistant content (not a structured `tool_calls` field): the first re-train put a leading newline before
  `<tool_call>`, which changed the last prompt token between training and generation and gave 0 of 25 parseable
  calls; after the fix, `research/sft/toolcall_report.json` measures 25 of 25 parseable XML calls and 25 of 25 with
  the expected tool name on the held-out prompts.
- **P4.2 combined corpus (25 December 2026):** 13 snapshots (project + 12 external). Selection and cleaning kept
  45,596 files; exact dedup dropped 278 (45,318 left) and near dedup dropped 157 (5-line shingles, Jaccard >= 0.8,
  MinHash 16 minima and 4 bands of 4 as candidate stage), leaving 45,161 files. Split: 42,863 train files
  (445,871,674 characters) and
  2,298 held-out files (24,735,747 characters). Tokens with `nostra1-32768`: 165,777,681 train and 9,313,003
  held-out (5.32 % of tokens). Largest train languages: C 96,112,917 tokens, Go 22,486,234, Rust 17,354,509,
  Python 12,979,920, C++ 3,869,691. The train split is 2.0 times the P4.1 token target of 82,280,448 tokens. The
  corpus files under `research/data/out/` are not committed.

## Proposals and gated sources

The single-license proposals of 24 December 2026 are now recorded rows above, with their fixed tags: `CPYTHON-SRC`,
`GO-SRC`, `RUST-SRC` (with `RUST-CARGO-SRC` and `RUST-STDARCH-SRC`) and `FREEBSD-SRC`, plus the `PERMISSIVE-JS-*`
projects (express, axios, lodash, preact, vite, TypeScript).

### P1.2. Project-owned and first-party data

| ID | Source | What it is | License | Size (bytes) | SHA-256 | Use | State |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `NOSTROMA-SFT-SYNTH-2026-12-28` | `research/sft/build_sft.py` (seed 0; project-owned, generated) | 3,500 synthetic instruction and tool-use examples in six categories (arithmetic 800, following 800, code-reading 600, tool-format 500, general 300, tool-use 500), rendered with the Phase 2 chat template; tool calls are written as assistant content so the tokenized prefix matches at generation; train 3,325 examples, held-out 175 | MIT (project-owned; no external text) | generator 35,016; outputs 2,450,888 total (train 2,328,540, held-out 122,348) | generator `4b7c70743be96614699a01aeabac3ca9d43b5df6d3226dab0c4c5e9549c5c411`; train `f8afb195aa445cd3acf655e0ffb79dedd06180476683534ab5b21952a2a7f9e5`; held-out `77b83bc6ed342076aa12aa2126a03d6d22c1d34b46f58cb147ba658b96b035e5` | Phase 5 instruction and tool-use training (P5.1, P5.2, P5.3); report `research/sft/report.json`, tokens `research/sft/token_report.json`, tool-call report `research/sft/toolcall_report.json` | recorded 2026-12-29 |
| `NOSTROMA-TOOL-EXAMPLES` | Tool-call examples written for Nostra1 (Phase 5, P5.3) | Prompts and answers in the own agent's tool format | project-owned (Apache-2.0 weights; examples under the repository license) | to record | to record | Tool-use training (P5.3) | covered by `NOSTROMA-SFT-SYNTH-2026-12-28` |

### P1.3. Mixed per-file license dumps (allowed only after filtering)

| ID | Source | What it is | License | Size (bytes) | SHA-256 | Use | State |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `STACK-V2-PERMISSIVE` | The Stack v2 permissive subset (BigCode), gated download | Source code files whose own license is permissive; the dataset keeps each file's license | per-file original licenses; the dataset terms of use apply and are kept beside the row | to record | to record | Code across many languages, after P1.3 keeps only the allowed list | proposed, gated |
| `STACK-SMOL` | `bigcode/the-stack-smol`, a small The Stack sample | A small sample in the same per-file format | per-file original licenses | to record | to record | Pipeline tests and the tiny prototype (P1.3, P3.2), not the full run | proposed, gated |

The two Stack rows stay `proposed, gated, not downloaded`: the HuggingFace dataset needs an account that accepts its
terms of use, and the policy requires those terms to be read and kept beside the row before use. The single-license
rows already give a train split of 165,777,681 tokens, 2.0 times the P4.1 token target, so the Stack rows are not
needed for P4.2.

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
