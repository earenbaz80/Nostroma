# Plan: Nostroma's own language model

**Status:** living plan. First draft 24 December 2026 against Nostroma 0.2.17 (engine 0.1.62). Revised the same
day after the owner answered D1, D2 and D3.
**Area:** model research and training (`research/`, `tools/`, `docs/`); the new engine shape in `src/` (and later
`metal/`, `sycl/`).
**Current step:** Phase 0 gate met (5/5). Next task is P1.1, the fixed general evaluation set beside the coding
tasks. The evaluation baseline is saved: `docs/coding-eval-own-baseline-20261224.json` (2 of 5 tasks passed, 40 %).
The design note is written: [OWN_MODEL_DESIGN.md](OWN_MODEL_DESIGN.md) fixes the family `nostra1` and the first
shape `nostra1_tiny`. The data register has its first recorded row: [OWN_MODEL_DATA.md](OWN_MODEL_DATA.md)
(P1.2, the project's own repository; proposals for the code corpus are listed there). Answers fixed: from
scratch, coding and tool use, a new engine shape, family name `Nostra`. D4 and D5 use the defaults written below
until the owner changes them. Nothing is trained. No model file, dataset, tokenizer, training script or engine
shape for an own model exists in this checkout.

This is the single plan for giving Nostroma a language model of its own. It is a plan, not a promise: no date is
attached, and a number is written only where it was measured. Each task names what done looks like. The first
deliverables are decisions and an evaluation baseline, not training runs.

## What is true today (baseline)

These facts come from the 0.2.17 tree and its guides:

- The engine runs three model families (Qwen3.8-Flash-Next, Qwen3.6-35B-A3B, Qwen4-35B-A3B). Each family has its own
  compiled shape, and the `q4_lite` engine refuses a model of another shape ([QWEN4.md](QWEN4.md)). A new shape means
  new loader code and new kernels on every backend it targets (CUDA, HIP, SYCL, Metal).
- Model packs carry a tokenizer in the `gpt2` format (`vocab.json`, `merges.txt`, `token_type.json`) and a chat
  template. The engine reads these files today for the supported families.
- There is a small coding evaluation: five tasks, with saved before/after reports under `docs/coding-eval-*.json`.
  > **Measured on:** Windows 11 x64, NVIDIA RTX 5060 Ti 16 GB, 64 GB RAM, engine 0.1.62, `qwen4-ud-q4_k_xl`
  > (UD-Q4_K_XL), max output tokens 1,024, 23 December 2026: 3 of 5 tasks passed after P6.3, from 0 of 5 before it
  > ([AGENT_ROADMAP.md](AGENT_ROADMAP.md)).
- The hardware on record for this project is one RTX 5060 Ti with 16 GB of video memory and 64 GB of system RAM.
- The repository has no training code, no training dataset, no tokenizer trainer and no engine shape for a new model.
  All of that is new work.

## Decisions

The owner answered D1, D2 and D3 on 24 December 2026. D4 and D5 have a default in this plan; the owner may change
them at any time, and a change goes in the Decision log.

| # | Decision | Answer | State |
| --- | --- | --- | --- |
| D1 | What "own model" means | From scratch: own data, own tokenizer, own architecture, own weights. | answered |
| D2 | Purpose and first size | Coding and tool use. As large as the allowed compute permits. | answered |
| D3 | Architecture | A new engine shape, not a shape the engine already runs. | answered |
| D4 | License and data policy | **Default:** code stays MIT; model weights Apache-2.0; data only with a clear license or project-owned data; a source without a license is not used. | default, owner may change |
| D5 | Compute | **Default rule:** this machine only until Phase 3 has measured throughput. A run that needs more than this machine waits for a budget answer from the owner before it starts. | default, owner may change |
| D6 | Model name | Family `Nostra`, one version number, size and variant: `Nostra1-7B`, `Nostra1-Coder-7B`, `Nostra1-30B-A3B`. Files in lowercase: `nostra1-coder-7b-...`. | answered |

Names that were considered and refused for D6:

- **Nono** is already the app's companion face, and [NONO.md](NONO.md#what-nono-is-not) says Nono is not a model. Do not use it for a model.
- **Nostroma** as the model family puts the app version numbers (0.2.17) next to model versions (1, 2). The model and the app would be easy to confuse.
- **Strata** is a retired name. `.github/scripts/check-retired-names.sh` fails a tracked file that brings it back. Do not use it.
- `Nostra` is not used anywhere in the tracked files today (checked 24 December 2026).

### What "as large as possible" means

Size is set by compute and by data, not by the wish. Two common estimates (rules of thumb, not measurements from
this project):

- Pretraining usually needs about 20 tokens of training text per parameter. A 1B-parameter model needs about 20B
  tokens. A 7B-parameter model needs about 140B tokens.
- Training cost grows with parameters times tokens: about 6 operations per token per parameter. So 10 times the
  parameters is about 10 times the compute, and 10 times the tokens is about 10 times the compute again.

On one 16 GB card the trainable size is small. A model of tens of billions of parameters needs a cluster or rented
compute for weeks. The plan does not guess those numbers: Phase 3 measures tokens per second on this card, and
P4.1 picks the largest size that fits the allowed compute from that measurement. "As large as possible" is therefore
answered at P4.1, with numbers. A new engine shape adds a hard limit of its own: every backend needs kernels for the
new shape before the model runs there.

## Progress

| Phase | Outcome | Done | State |
| --- | --- | --- | --- |
| 0. Decisions and baseline | Scope, architecture, license, compute rule, evaluation baseline | 5/5 | done |
| 1. Evaluation and data groundwork | Fixed eval set, license register, cleaned corpus | 1/4 | doing |
| 2. Tokenizer | Own tokenizer proven in the engine | 0/3 | todo |
| 3. Tiny prototype on the new shape | Train, convert, new engine shape, load, evaluate | 0/6 | todo |
| 4. Scale step | The largest usable model the allowed compute pays for | 0/5 | todo |
| 5. Post-training | Coding and tool use on the own agent's tools | 0/4 | todo |
| 6. Ship it | Feed entry, engine packages, docs, release | 0/5 | todo |
| **Total** | | **6/32** | |

The work is ordered so that cheap checks come before expensive ones. Phase 3 proves the whole path (data, tokenizer,
training, conversion to a pack, engine shape, evaluation) at a cost one card can pay. A failure there is found before
any large run.

## Phase 0 — Decisions and baseline

**Goal:** settle the decisions, write down the rules, and record what the reference models score so an own model has
something to be compared with.
**Gate:** D1 to D5 are answered or defaulted in the Decision log; an evaluation baseline report exists for at least
one supported model on this machine.

| ID | Task | Likely files | Done when | Status |
| --- | --- | --- | --- | --- |
| P0.1 | Record the scope decision (D1, D2, D3). | `docs/OWN_MODEL.md` | D1, D2 and D3 are answered in the Decision log with the date. | done |
| P0.2 | Write the design note for the new shape: layer types, width, depth, attention, expert or dense, position encoding, vocabulary size, tensor names, and the engine files that will load it. | `docs/OWN_MODEL_DESIGN.md` (new) | The note names every tensor, the file layout and the engine entry point that will read it. | done |
| P0.3 | Write the license and data policy (D4): allowed licenses, the provenance record per source, how a name is used. | `docs/OWN_MODEL.md`; `LICENSE` notes | The default is written down and the owner can change it in one line of the Decision log. | done |
| P0.4 | Run the existing coding evaluation on one supported model and save the report as the baseline. | `docs/coding-eval-own-baseline-20261224.json`; script `apps/host/scripts/own-coding-eval.mjs` | A dated report exists that names model, quantization, hardware and engine version. | done |
| P0.5 | Write down the compute rule (D5): what is allowed to run on this machine and what needs a budget answer. | `docs/OWN_MODEL.md` | The default rule is in the Decision log. | done |

## Phase 1 — Evaluation and data groundwork

**Goal:** a fixed scoreboard and a clean, licensed corpus. Both are needed before any training result can mean
something.
**Gate:** one command writes an evaluation report from a fixed prompt set, and one command writes a corpus report
with counts and licenses; nothing in either report is typed by hand.

| ID | Task | Likely files | Done when | Status |
| --- | --- | --- | --- | --- |
| P1.1 | Extend the evaluation from coding to a small general set: fixed prompts, fixed scoring, JSON output, and the existing coding tasks. | new `research/tools/` script; report folder | One command runs the fixed set against a local model and writes a report with model, quantization, hardware, version and scores. | todo |
| P1.2 | Build the license register: source, license, size, SHA-256, date, what it is used for. | `docs/OWN_MODEL_DATA.md` (new) | Every source has a register row; a source without a license is refused by the policy. | done |
| P1.3 | Add the cleaning and deduplication pipeline (text extraction, language and quality filters, exact and near-duplicate removal) and a held-out set kept apart. | new `research/data/` | The pipeline turns registered sources into one corpus and reports counts before and after each step. | todo |
| P1.4 | Report tokens per document class and the share held out, counted with the Phase 2 tokenizer. | corpus report | Counts are measured, not estimated from byte size; the held-out set is named and never used for training. | todo |

## Phase 2 — Tokenizer

**Goal:** an own tokenizer for the from-scratch model, proven in the engine.
**Gate:** the tokenizer runs in the engine: it tokenizes and detokenizes a test text exactly, and its comparison
against the existing Qwen tokenizer is recorded with numbers.

| ID | Task | Likely files | Done when | Status |
| --- | --- | --- | --- | --- |
| P2.1 | Train a byte-level BPE tokenizer on the corpus at two or three vocabulary sizes; measure tokens per character and vocabulary coverage on a fixed sample against the existing Qwen tokenizer. | new `research/tokenizer/` | A table reports the comparison on the same sample; the vocabulary size is in the Decision log. | todo |
| P2.2 | Export the tokenizer in the `gpt2` format the packs use and prove a round trip in the engine. | tokenizer files; a test | A test proves tokenize-then-detokenize returns the input, and the engine reads the files. | todo |
| P2.3 | Record the chat template, including the tool-call format used by the own agent. | template file | The template and its SHA-256 are recorded like the existing packs. | todo |

## Phase 3 — Tiny prototype on the new shape

**Goal:** prove the whole path end to end with a model small enough for one 16 GB card, including the new engine
shape. This is a pipeline proof, not a quality claim.
**Gate:** a tiny model trains, converts to a GGUF of the new shape, loads in a new engine shape on a supported card,
answers one prompt with tokens equal to the reference implementation, and has an evaluation report from Phase 1.

| ID | Task | Likely files | Done when | Status |
| --- | --- | --- | --- | --- |
| P3.1 | Write the training code: dataset loader, the `nostra1_tiny` shape as in the design note, checkpoint save and resume, and a plain log. PyTorch only, in a separate requirements file so the app is untouched. | new `research/train/` | A short run on a tiny slice finishes, saves a checkpoint and resumes from it. | todo |
| P3.2 | Train `nostra1_tiny` (about 56M parameters at a 32,768 vocabulary, see the design note) on the Phase 1 corpus on the 16 GB card; record loss, tokens seen, time and the card. | run report under `research/runs/` | Loss goes down and the model generates text; all numbers are from the run log. | todo |
| P3.3 | Convert the checkpoint to GGUF in the `nostra1` shape and pack it: metadata `nostra1.*`, the tensors and shapes of the design note. | `research/train/convert.py`; pack | A GGUF file exists with the new shape's metadata and tensors; a reader test parses it. | todo |
| P3.4 | Add the new shape to the engine: shape config, file loader and forward pass on one backend (CUDA), behind an opt-in; the default path stays byte-identical. | new shape in `src/`; engine build | The new shape builds for CUDA and refuses a file of another shape with a plain message; no existing model path changes. | todo |
| P3.5 | Load the tiny model in the engine and compare its output with the training code's reference forward pass. | engine test; run report | Tokens match the reference on a fixed prompt, or the difference is measured and explained. | todo |
| P3.6 | Evaluate the tiny model with the Phase 1 harness; write down tokens trained per second, time per 1M parameters and memory; decide Phase 4 from those numbers. | report; Decision log | Scores sit next to the baseline; low scores are stated as such; the next size, token target and compute choice come from the measured throughput. | todo |

## Phase 4 — Scale step

**Goal:** the largest model the allowed compute pays for, judged by the fixed evaluation.
**Gate:** a model of the agreed size beats the tiny prototype on the fixed evaluation and runs in the app.

| ID | Task | Likely files | Done when | Status |
| --- | --- | --- | --- | --- |
| P4.1 | Choose the target size from the Phase 3 throughput numbers and the compute rule D5. If the size needs rented compute, the owner answers the budget first. | Decision log | Size, token target, hardware and budget answer are recorded before the run starts. | todo |
| P4.2 | Prepare the corpus at the needed size and keep the held-out set apart. | corpus report | The corpus is larger than the token target, and the report shows it. | todo |
| P4.3 | Train with checkpoints, a resumable log and a recorded stop budget. | run report | The run finishes or stops at the recorded budget; checkpoints exist and one of them is evaluated. | todo |
| P4.4 | Add the new shape to the other backends: HIP, SYCL and Metal; build every backend touched, as CONTRIBUTING asks. | `src/`, `metal/`, `sycl/` | Each backend builds with the new shape, or the guide says plainly which backend has no shape yet. | todo |
| P4.5 | Evaluate, quantize to the packs the engine uses (for example Q4_K-style and a smaller one) and measure memory and speed on the 16 GB card. | evaluation and speed report | Numbers name model, quantization, hardware and engine version; anything not measured says so. | todo |

## Phase 5 — Post-training

**Goal:** the model behaves as a Nostroma assistant: answers in chat, calls the own agent's tools, and writes code
well enough for the coding evaluation.
**Gate:** each step has a before/after score on the fixed evaluation, measured on the same hardware.

| ID | Task | Likely files | Done when | Status |
| --- | --- | --- | --- | --- |
| P5.1 | Build an instruction dataset with clear license and its own held-out part. | data register and report | Every example traces to a registered source; the held-out part is never trained on. | todo |
| P5.2 | Fine-tune for instruction following and chat. | run report | Instruction scores go up against Phase 4 on the same set. | todo |
| P5.3 | Train tool use with the own agent's canonical tools (`read`, `write`, `edit`, `glob`, `grep`, shell) and the Phase 2 template. | run report; eval | The model emits parseable tool calls at the rate the report shows; the existing local-model tuning still applies. | todo |
| P5.4 | Optional preference or reasoning step, opt-in and measured. | Decision log | Kept only if the measured score improves; otherwise recorded as dropped. | todo |

## Phase 6 — Ship it

**Goal:** the model is a normal Nostroma model: installable, documented, licensed and measured.

| ID | Task | Likely files | Done when | Status |
| --- | --- | --- | --- | --- |
| P6.1 | Add the model entry to the feed and the model catalog with its engine package. | `packaging/`, `setup.py`, model guide | The desktop app and `nostroma launch` offer the model, or the guide states plainly which platform it does not cover. | todo |
| P6.2 | Write the model guide with measured limits: context, memory, speed, hardware. | new `docs/MODELS.md` section or page | Every number names what it was measured on; untested hardware says untested. | todo |
| P6.3 | Publish the weights, the tokenizer, the license and the base model notice where the license requires one. | release assets | The license text and notices are in the release and in the model folder. | todo |
| P6.4 | Update the App guide if a control or a model name changes on screen. | `apps/host/src/components/AppGuide.tsx` | The App guide uses the words the screen shows. | todo |
| P6.5 | Record the result in the release notes with passed, failed and not run kept apart. | release notes | The notes say what was measured and what was not. | todo |

## Risks and limits

- **Compute is the main limit.** One 16 GB card can prove the pipeline at tiny scale. A from-scratch model that
  competes with the supported Qwen families needs far more data and compute than this project has today. Phase 3
  measures what this machine gives, and P4.1 chooses the size from that number.
- **The new shape costs engine work.** A new engine shape needs a loader and kernels, and CONTRIBUTING asks that
  every backend a file touches is built before review. P3.4 does CUDA first; P4.4 adds HIP, SYCL and Metal.
- **Data provenance.** No source without a license. A model trained on unclear data cannot be released.
- **Default-path rule.** The new shape is opt-in. Every change keeps the existing models and the default install
  byte-identical, as CONTRIBUTING and `AGENTS.md` require.
- **No claim without a measurement.** Every score, speed and memory figure in this plan carries what it was measured
  on. A result from reading code is marked unconfirmed.
- **The app is not changed by research code.** Training scripts live under `research/` with their own requirements
  file; the default install and the default path stay as they are.

## Decision log

| Date | Decision | Why |
| --- | --- | --- |
| 2026-12-24 | Start with a written plan and Phase 0 decisions; the plan recommends no model shape before Phase 0. | Scope, architecture, license and compute decide the whole path; cheap decisions come before expensive runs. |
| 2026-12-24 | The first model scales toward small models and is judged by the existing coding evaluation plus a small general set. | The project's cards are 16 GB class, the phone runs small GGUF models, and the evaluation already exists. |
| 2026-12-24 | Research and training code lives under `research/` with a separate requirements file. | The app, the engine and the default install stay unchanged while the model work is unproven. |
| 2026-12-24 | **D1 answered:** from scratch. Own data, own tokenizer, own architecture, own weights. | Owner's choice. |
| 2026-12-24 | **D2 answered:** coding and tool use; as large as the allowed compute permits. | Owner's choice. The size is chosen at P4.1 from Phase 3 measured throughput. |
| 2026-12-24 | **D3 answered:** a new engine shape. | Owner's choice. Engine work moves into the plan: P3.4 (CUDA) and P4.4 (HIP, SYCL, Metal). |
| 2026-12-24 | **D4 default:** code MIT (as today), weights Apache-2.0, data only with a clear license or project-owned. | Permissive license fits the project's MIT code and the supported Apache-2.0 families; the owner can change it. |
| 2026-12-24 | **D5 default rule:** this machine only until Phase 3 has measured throughput; any larger run waits for an owner budget answer. | A size or a rented run costs money and time; the answer needs the measured numbers first. |
| 2026-12-24 | **D6 answered:** the model family is `Nostra`; names like `Nostra1-7B` and `Nostra1-Coder-7B`; no use of Nono or Nostroma as a model name, and no Strata. | Owner's choice. Nono is the companion face, Nostroma names the product and app, Strata is retired and fails CI. |
| 2026-12-24 | P0.2 design note accepted as the base of P3.4: family `nostra1`, first shape `nostra1_tiny`, a dense 8-layer transformer (512 wide, 8 query heads, 2 KV heads, SwiGLU 1408, RoPE 64, context 4096), about 56M parameters at a 32,768 vocabulary. | A single layer kind keeps the first new-shape engine path small and checkable; see [OWN_MODEL_DESIGN.md](OWN_MODEL_DESIGN.md). |
| 2026-12-24 | P1.2: the data policy and register live in [OWN_MODEL_DATA.md](OWN_MODEL_DATA.md); allowed licenses are the permissive list, share-alike and copyleft are refused by default, and a mixed per-file dump needs the P1.3 filter and the dataset terms kept beside the row. First recorded row: the project's own repository at commit `a7bde6cf4c66d3ecd34ab800871afee85d94bbe7` (tar 205,998,080 bytes, SHA-256 `b35168c0…c9a11`). | Gives P1.3 a rule to filter by and a first source already in hand; proposed external sources stay `to record` until fetched and hashed. |
| 2026-12-24 | P0.4 baseline measured: `docs/coding-eval-own-baseline-20261224.json`, 2 of 5 tasks passed (40 %: `average-bug`, `config-parse`), 13 user turns, 21 tool errors, 8 project checks (2 passed, 6 failed), context peak 4,426 of 65,536. Run on NVIDIA GeForce RTX 5060 Ti 16,311 MiB (driver 621.47), Intel i7-11700F, 63.9 GiB RAM, Windows 11 x64, app 0.2.17, engine 0.1.62, `qwen4-ud-q4_k_xl` (UD-Q4_K_XL, 65,536 context), own runtime, max output tokens 1,024, checks after edit on. The early run of 23 December gave 3 of 5 (60 %); the two results differ across runs, and this report is the baseline for Nostra. | The baseline must be one saved report with model, quantization, hardware and engine version; the result covers only these five tasks, this model and this hardware. |
| 2026-12-24 | Open: vocabulary size and token IDs (P2.1); chat template and tool format (P2.3); size after the prototype (P4.1); any change to D4 or D5. | These need design work, the owner's word or measured numbers. |

## How this page stays current

This page is the single source of truth for the own-model plan.

- **Status values:** `todo`, `doing`, `done`, `blocked`, `dropped`. Only one task is `doing` at a time unless the
  Decision log records parallel work.
- **Starting a task:** set the row to `doing` and update **Current step** at the top.
- **Finishing a task:** run its check, set the row to `done`, update the phase counter and **Total**, and add the
  command and the observed result. Never mark a task `done` from reading code alone.
- **Changing the plan:** add a task or mark one `dropped`; record a decision in the Decision log with its date and
  reason.
- **Phase gate:** do not start a phase's tasks until the previous phase's gate is met, except for read-only work
  named as the next task.
- **Numbers:** a score, speed or size goes in with model, quantization, hardware, engine version and date, or it
  does not go in.
