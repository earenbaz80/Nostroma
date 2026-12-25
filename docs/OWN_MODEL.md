# Plan: Nostroma's own language model

**Status:** living plan. First draft 24 December 2026 against Nostroma 0.2.17 (engine 0.1.62). Revised the same
day after the owner answered D1, D2 and D3.
**Area:** model research and training (`research/`, `tools/`, `docs/`); the new engine shape in `src/` (and later
`metal/`, `sycl/`).
**Current step:** Phase 4 is started and blocked at its gate. The owner freed the RTX 5060 Ti on 24 December 2026 and asked for a GPU run. Measured CUDA training with `research/train/train.py`: 4,350 tokens/s in float32 (60 steps, batch 32, sequence 512) and 32,975 tokens/s in bf16 autocast (40 steps, batch 32, sequence 512) on the RTX 5060 Ti, against 596.8 tokens/s on CPU. Run `research/train/runs/tiny-gpu` trained the same `nostra1_tiny` shape for 5,022 steps (batch 32, sequence 512, 82,280,448 tokens, about 8 passes over the 10,286,628-token train split) in 1,987.9 s at 41,390.58 tokens/s with 14,482.4 MiB peak GPU memory; held-out loss 10.5074 → 2.45 and train loss (first ten logged windows → last ten) 6.32 → 1.17. The converted `nostra1-tiny-gpu-f16.gguf` (113,540,864 bytes, 91 tensors, SHA-256 `ead1b806…3722`) passed `research/train/check_gguf.py` (91/91 tensors, 112,236,544 bytes, 0 errors) and ran behind `serve/` with the CUDA engine. Evaluations with the own harnesses: general set 0/12 (`research/runs/general-eval-nostra1-tiny-gpu-20261224.json`; answers now look like code, for example `"""` and `import json`, instead of `//` repeats) and coding set 0/5 (`docs/coding-eval-own-nostra1-tiny-gpu-20261224.json`, all five stopped in turn 1 by the looping guard): the Phase 4 gate is not met, because the model does not beat the tiny prototype on the fixed evaluation (0/12 and 0/5 against 0/12 and 0/5) and does not run in the app (no feed entry, P6.1). Phase 4 task states: P4.1 done, P4.2 done (the corpus now has 165,777,681 train tokens and 9,313,003 held-out tokens from 13 recorded snapshots; the tiny-gpu run used 8 passes of the earlier 10,286,628-token project corpus), P4.3 done, P4.4 blocked (no HIP, SYCL or Metal toolchain or hardware on this machine), P4.5 blocked (quantized types are not in the nostra1 engine; F16 was evaluated and measured). P3.4 and P3.5 are done: a build with
`-DNOSTROMA_GEOMETRY=nostra1_tiny` (`build-nostra1/nostroma`, CUDA sm_120) answers `--geometry nostra1_tiny` and
`--families nostra1`, runs `nostra1-tiny-f16.gguf` on its own CUDA kernels, refuses another architecture and another
shape with plain messages, and its greedy output matches the PyTorch oracle on a fixed 5-token prompt (8 of 8
ids, `research/train/runs/tiny-cpu/engine-verify.json`). It also samples with `--temp T --seed S` (seeded
std::mt19937, temperature <= 0 is greedy), and `research/train/test_engine.py` builds the CUDA engine, compares it
with `research/train/model.py` on long prompts (64, 512, 1024 tokens), edge cases and seeded sampling (34 of 34
cases, `research/train/runs/tiny-cpu/engine-test.json`), and builds the default Flash-Next `nostroma` target
(`build-nostroma/nostroma.exe`, `--geometry flash_next`). The engine also speaks the `serve/` protocol
(`nostroma --serve`: INFO/READY, GEN/STOP/QUIT, T/DONE; temperature, top_p, top_k, min_p, seed and penalties):
`python -m serve.server --engine nostroma --config ...` served it on port 8098, the general set gave 0/12 with
all 12 answers equal to the CPU bridge (`research/runs/general-eval-nostra1-tiny-serve-20261224.json`), and the
coding set gave 0/5 with the same looping-guard reason (`docs/coding-eval-own-nostra1-tiny-serve-20261224.json`).
Limits of this first engine path: F16/F32 weights only, no prompt chunks (the prompt is read one token at a time),
no VRAM or session commands, CUDA only (HIP, SYCL and Metal are P4.4). P3.6 measured the tiny model with the own harnesses: first through `research/train/serve_eval.py` (a CPU bridge that serves `research/train/model.py`, F16 weights, context 4096, greedy), and then through `serve/` with the CUDA engine: general set 0/12 (0 %; Qwen4 baseline 4/12, 33 %), coding set 0/5 (0 %; baseline 2/5, 40 %), every coding task stopped in turn 1 by the agent's looping guard. The measured CPU training rate for those 600 steps is 596.8 tokens/s and 9.17 s per 1M parameters. Phases 0, 1, 2 and 3 are done: the tiny model trained on
CPU for 600 steps (307,200 tokens, held-out loss 10.52 → 5.79, `research/train/runs/tiny-cpu/report.json`), and
the converted GGUF passed the repository reader and the tokenizer-from-GGUF check
(`research/train/runs/tiny-cpu/check-report.json`). The fixed general set and the coding baseline are measured on Qwen3.8-Flash-Next IQ3_S
(`research/runs/general-eval-baseline-qwen38-20261225.json`, 12 of 12; `docs/coding-eval-own-baseline-qwen38-20261225.json`,
5 of 5); the earlier Qwen4 baseline (`research/runs/general-eval-baseline-20261224.json`, 4 of 12;
`docs/coding-eval-own-baseline-20261224.json`, 2 of 5) stays for history. The corpus
(`research/data/token_report.json`, P4.2: 45,161 files kept from 13 snapshots, 42,863 train files with 165,777,681
tokens and 2,298 held-out files with 9,313,003 tokens, 5.32 %; 2.0 times the P4.1 token target), the
tokenizer (`research/tokenizer/models/nostra1-32768`, verified) and the chat template
(`research/tokenizer/template.json`, XML tool form) are in place. Run folders under `research/train/runs/` and
`research/data/out/` are not committed.
The design note is written: [OWN_MODEL_DESIGN.md](OWN_MODEL_DESIGN.md) fixes the family `nostra1` and the first
shape `nostra1_tiny`. The data register has its first recorded row: [OWN_MODEL_DATA.md](OWN_MODEL_DATA.md)
(P1.2, the project's own repository; proposals for the code corpus are listed there). Answers fixed: from
scratch, coding and tool use, a new engine shape, family name `Nostra`. D4 and D5 use the defaults written below
until the owner changes them. The tiny prototype exists: the corpus is in `research/data/`, the tokenizer in
`research/tokenizer/`, the training code in `research/train/`, and the new engine shape in `src/nostra1/` and
`include/nostroma/nostra1/`. Its run produced `checkpoint.pt` and `nostra1-tiny-f16.gguf` under
`research/train/runs/tiny-cpu/` (not committed).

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
| 1. Evaluation and data groundwork | Fixed eval set, license register, cleaned corpus | 4/4 | done |
| 2. Tokenizer | Own tokenizer proven in the engine | 3/3 | done |
| 3. Tiny prototype on the new shape | Train, convert, new engine shape, load, evaluate | 6/6 | done |
| 4. Scale step | The largest usable model the allowed compute pays for | 3/5 | blocked |
| 5. Post-training | Coding and tool use on the own agent's tools | 0/4 | todo |
| 6. Ship it | Feed entry, engine packages, docs, release | 0/5 | todo |
| **Total** | | **21/32** | |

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
| P0.4 | Run the existing coding evaluation on one supported model and save the report as the baseline. | `docs/coding-eval-own-baseline-20261224.json` (Qwen4); `docs/coding-eval-own-baseline-qwen38-20261225.json` (Qwen3.8, current baseline); script `apps/host/scripts/own-coding-eval.mjs` | A dated report exists that names model, quantization, hardware and engine version. | done |
| P0.5 | Write down the compute rule (D5): what is allowed to run on this machine and what needs a budget answer. | `docs/OWN_MODEL.md` | The default rule is in the Decision log. | done |

## Phase 1 — Evaluation and data groundwork

**Goal:** a fixed scoreboard and a clean, licensed corpus. Both are needed before any training result can mean
something.
**Gate:** one command writes an evaluation report from a fixed prompt set, and one command writes a corpus report
with counts and licenses; nothing in either report is typed by hand.

| ID | Task | Likely files | Done when | Status |
| --- | --- | --- | --- | --- |
| P1.1 | Extend the evaluation from coding to a small general set: fixed prompts, fixed scoring, JSON output, and the existing coding tasks. | `research/general-eval/set.json`; `research/tools/general-eval.mjs`; reports in `research/runs/` | One command runs the fixed set against a local model and writes a report with model, quantization, hardware, version and scores. | done |
| P1.2 | Build the license register: source, license, size, SHA-256, date, what it is used for. | `docs/OWN_MODEL_DATA.md` (new) | Every source has a register row; a source without a license is refused by the policy. | done |
| P1.3 | Add the cleaning and deduplication pipeline (text extraction, language and quality filters, exact and near-duplicate removal) and a held-out set kept apart. | `research/data/build_corpus.py`; `research/data/report.json`; corpus in `research/data/out/` | The pipeline turns registered sources into one corpus and reports counts before and after each step. | done |
| P1.4 | Report tokens per document class and the share held out, counted with the Phase 2 tokenizer. | `research/data/token_report.py`; `research/data/token_report.json` | Counts are measured, not estimated from byte size; the held-out set is named and never used for training. | done |

## Phase 2 — Tokenizer

**Goal:** an own tokenizer for the from-scratch model, proven in the engine.
**Gate:** the tokenizer runs in the engine: it tokenizes and detokenizes a test text exactly, and its comparison
against the existing Qwen tokenizer is recorded with numbers.

| ID | Task | Likely files | Done when | Status |
| --- | --- | --- | --- | --- |
| P2.1 | Train a byte-level BPE tokenizer on the corpus at two or three vocabulary sizes; measure tokens per character and vocabulary coverage on a fixed sample against the existing Qwen tokenizer. | `research/tokenizer/train_bpe.py`; `research/tokenizer/comparison.json`; models in `research/tokenizer/models/` | A table reports the comparison on the same sample; the vocabulary size is in the Decision log. | done |
| P2.2 | Export the tokenizer in the `gpt2` format the packs use and prove a round trip in the engine. | `research/tokenizer/verify_reference.py`; `research/tokenizer/verify.json`; `pre = nostra1` in `tools/nostroma_tokenizer.py` | A test proves tokenize-then-detokenize returns the input, and the engine reads the files. | done |
| P2.3 | Record the chat template, including the tool-call format used by the own agent. | `research/tokenizer/chat_template.jinja`; `research/tokenizer/template.json` | The template and its SHA-256 are recorded like the existing packs. | done |

## Phase 3 — Tiny prototype on the new shape

**Goal:** prove the whole path end to end with a model small enough for one 16 GB card, including the new engine
shape. This is a pipeline proof, not a quality claim.
**Gate:** a tiny model trains, converts to a GGUF of the new shape, loads in a new engine shape on a supported card,
answers one prompt with tokens equal to the reference implementation, and has an evaluation report from Phase 1.

| ID | Task | Likely files | Done when | Status |
| --- | --- | --- | --- | --- |
| P3.1 | Write the training code: dataset loader, the `nostra1_tiny` shape as in the design note, checkpoint save and resume, and a plain log. PyTorch only, in a separate requirements file so the app is untouched. | `research/train/model.py`, `research/train/train.py`, `research/train/requirements.txt` | A short run on a tiny slice finishes, saves a checkpoint and resumes from it. | done |
| P3.2 | Train `nostra1_tiny` (about 56M parameters at a 32,768 vocabulary, see the design note) on the Phase 1 corpus on the 16 GB card; record loss, tokens seen, time and the card. | run report `research/train/runs/tiny-cpu/report.json` (not committed) | Loss goes down and the model generates text; all numbers are from the run log. | done |
| P3.3 | Convert the checkpoint to GGUF in the `nostra1` shape and pack it: metadata `nostra1.*`, the tensors and shapes of the design note. | `research/train/convert.py`, `research/train/check_gguf.py`; `tools/gguf_writer.py` gains `add_f16` | A GGUF file exists with the new shape's metadata and tensors; a reader test parses it. | done |
| P3.4 | Add the new shape to the engine: shape config, file loader and forward pass on one backend (CUDA), behind an opt-in; the default path stays byte-identical. | `src/nostra1/{nostra1_main.cpp,nostra1_engine.cu}`, `include/nostroma/nostra1/engine.hpp`; CMake branch for a Nostra1 geometry | The new shape builds for CUDA and refuses a file of another shape with a plain message; no existing model path changes. | done |
| P3.5 | Load the tiny model in the engine and compare its output with the training code's reference forward pass. | `research/train/verify_engine.py`; run report `research/train/runs/tiny-cpu/engine-verify.json` (not committed) | Tokens match the reference on a fixed prompt, or the difference is measured and explained. | done |
| P3.6 | Evaluate the tiny model with the Phase 1 harness; write down tokens trained per second, time per 1M parameters and memory; decide Phase 4 from those numbers. | report; Decision log | Scores sit next to the baseline; low scores are stated as such; the next size, token target and compute choice come from the measured throughput. | done |

## Phase 4 — Scale step

**Goal:** the largest model the allowed compute pays for, judged by the fixed evaluation.
**Gate:** a model of the agreed size beats the tiny prototype on the fixed evaluation and runs in the app.

| ID | Task | Likely files | Done when | Status |
| --- | --- | --- | --- | --- |
| P4.1 | Choose the target size from the Phase 3 throughput numbers and the compute rule D5. If the size needs rented compute, the owner answers the budget first. | Decision log | Size, token target, hardware and budget answer are recorded before the run starts. | done |
| P4.2 | Prepare the corpus at the needed size and keep the held-out set apart. | `research/data/sources_manifest.py`, `fetch_sources.py`, `build_corpus_sources.py`; `research/data/report.json`, `token_report.json` | The corpus is larger than the token target, and the report shows it. | done |
| P4.3 | Train with checkpoints, a resumable log and a recorded stop budget. | run report | The run finishes or stops at the recorded budget; checkpoints exist and one of them is evaluated. | done |
| P4.4 | Add the new shape to the other backends: HIP, SYCL and Metal; build every backend touched, as CONTRIBUTING asks. | `src/`, `metal/`, `sycl/` | Each backend builds with the new shape, or the guide says plainly which backend has no shape yet. | blocked |
| P4.5 | Evaluate, quantize to the packs the engine uses (for example Q4_K-style and a smaller one) and measure memory and speed on the 16 GB card. | evaluation and speed report | Numbers name model, quantization, hardware and engine version; anything not measured says so. | blocked |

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
| 2026-12-24 | P1.1: the fixed general set is `research/general-eval/set.json` (12 items in 5 categories: arithmetic 3, following 4, code-reading 2, tool-format 2, general 1) with objective checks (`equals` and `json`) and no timing fields. The command is `node research/tools/general-eval.mjs`; `--coding-report PATH` adds the summary of an existing coding report to the same JSON. First run: `research/runs/general-eval-baseline-20261224.json`, 4 of 12 items passed (33 %): arithmetic 1/3, following 2/4, code-reading 1/2, tool-format 0/2, general 0/1; coding summary 2/5 from the P0.4 report. Run on NVIDIA GeForce RTX 5060 Ti 16,311 MiB (driver 621.47), Intel i7-11700F, 63.9 GiB RAM, Windows 11 x64, app 0.2.17, engine 0.1.62, `qwen4-ud-q4_k_xl` (UD-Q4_K_XL, 65,536 context), temperature 0, thinking Off, max output tokens 192. | One command gives a repeatable general scoreboard before any Nostra model exists; the result covers only these 12 items, this model and this hardware. |
| 2026-12-24 | P1.3/P1.4: corpus from the project snapshot only: 3,296 files kept of 8,433 (3,129 train, 167 held out), 35.0 M train chars; 10,283,499 train tokens and 506,915 held-out tokens (4.7 %) with the 32,768 tokenizer. Exact dedup dropped 1 file, near-dup check dropped 0. | Measured by `research/data/build_corpus.py` and `token_report.py`; third_party/ never read. |
| 2026-12-24 | P2.1 tokenizer: byte-level BPE, vocab 32,768 chosen; tokens per char on a 200,000-char held-out sample: 0.2840 (16,384), 0.2745 (32,768), 0.2694 (65,536); Qwen4 pack tokenizer 0.2789 on the same sample. Special ids: `<|im_start|>` 0, `<|im_end|>` 1, `<|endoftext|>` 2, `<|pad|>` 3, `<tool_call>` 4, `</tool_call>` 5, `<tool_response>` 6, `</tool_response>` 7. Trainer `tokenizers==0.23.3` (1.0.1 has no trainers). | 32,768 is better than the Qwen tokenizer on this sample at half its vocabulary; larger saves 0.005 per char and doubles the head. |
| 2026-12-24 | P2.2: `tools/nostroma_tokenizer.py` learns `pre = nostra1` (GPT-2 ByteLevel pattern). Verified: 9 stress round trips and a 50,000-char held-out round trip exact; 14,368 ids equal to the trained tokenizer; 8 special tokens map to one id. Existing `tools.test_nostroma_tokenizer` still passes (19 tests, 3 skipped). | The engine's reference tokenizer must split text the same way the model was trained; parity is exact. |
| 2026-12-24 | P2.3: chat template `research/tokenizer/chat_template.jinja`, SHA-256 `d1b555cd…cb02`; ChatML roles, XML tool calls (`serve/toolformat.py` reports `xml`); a tool result renders as the `tool` role with `<tool_response>` … `</tool_response>` inside, so the two tool tokens of the tokenizer are used; no think block; renders with jinja2. | One parser in `serve/` and the own agent already reads the XML tool form; the template and the tokenizer share the same tool tokens. |
| 2026-12-24 | P3.1–P3.2: `research/train/` (PyTorch; `model.py`, `train.py`) trains `nostra1_tiny` (56,108,544 parameters). Run `research/train/runs/tiny-cpu`: CPU (torch 2.16.0+cpu, i7-11700F), 600 steps, batch 4, sequence 128, 307,200 tokens, 514.7 s (596.8 tokens/s), seed 0. Train loss (first ten logged windows → last ten) 7.64 → 5.63; held-out loss 10.52 → 5.79; the sample is repeated tokens, as expected after 3 % of one pass. Resume tested at step 600 (+2 steps, same held-out loss 5.79). No GPU run: the RTX 5060 Ti was serving the Qwen4 model and its free memory was too small for the run. | P3.1 done-when met; the numbers are a pipeline proof, not a quality claim; the GPU was not used, so the run is CPU-only. |
| 2026-12-24 | P3.3: `research/train/convert.py` wrote `nostra1-tiny-f16.gguf`: 113,540,864 bytes, 91 tensors, SHA-256 `41971c54…b937f` (re-converted after the P2.3 template aligned its tool tokens with the tokenizer); `research/train/check_gguf.py` passed with the repository reader: metadata `nostra1.*` and tokenizer keys equal, all 91 tensors with the design-note shapes and types, 112,236,544 tensor bytes equal to the checkpoint, tokenizer loaded from the GGUF round-trips and the 8 special ids are single ids. | The converter and the file are proven only by the Python reader and reference tokenizer; the engine does not read the shape yet (P3.4). |
| 2026-12-24 | P3.4 started (shape side): `ModelFamily::Nostra1` in `model_family.hpp` (arch `nostra1`, title `Nostra1`, refused by the Flash-Next engine guard with a message that names its own shape build); `geometries/nostra1_tiny.hpp` (8 layers, 512 wide, 8/2 heads x 64, RoPE 64 base 10000, FFN 1408, context 4096, vocab 32768, eps 1e-6, dense); `geometry.hpp` gains `rope_freq_base`, `context_length` and `is_dense()` with unchanged Qwen defaults; `geometry_checks.hpp` keeps the Qwen checks for the Qwen families and adds the dense Nostra1 set; `family_layout.hpp` reads all `nostra1.*` keys, has the dense 11-row layer table and 3 global tensors, and treats the table as complete; `gguf_reader.hpp` accepts `nostra1` when its 11 keys are present and pins the compiled `nostra1_tiny` shape in `geometry_unsupported`. Measured: `model_family_test` 39 checks pass (new Nostra1 cases included), `gguf_geometry_test` passes; a temporary build with `-DNOSTROMA_GEOMETRY=nostra1_tiny` reports `engine guard: runs`, `compiled mismatch: none`, `layout: ok (91 tensors checked)` on `nostra1-tiny-f16.gguf`. | P3.4 is not done: its done-when needs the CUDA build. Left: forward pass, small-shape CUDA kernels (attention head_dim 64, SwiGLU 1408, cuBLAS projections), the engine path and package component, and a full engine rebuild (no existing model path was touched; the default build was not rebuilt beyond the two test targets). |
| 2026-12-24 | P3.4 done: `src/nostra1/nostra1_engine.cu` loads a Nostra1 GGUF with the repository reader (family guard, geometry, layout), upcasts the F16 matrices and F32 norms to float, and runs the design note's forward pass on CUDA with its own small kernels (RMSNorm, per-head query/key norm, RoPE, grouped-query causal attention over a float32 KV cache, SwiGLU) plus greedy argmax. `cmake/nostroma_geometry.cmake` reads the selected geometry header's family; a Nostra1 geometry build makes `nostroma` from `src/nostra1/nostra1_main.cpp` only and the Qwen engine is not configured, so every existing build keeps its targets and sources. Measured: `build-nostra1/nostroma.exe` (CUDA 13.5, sm_120) built in one nvcc compile; `--geometry` printed `nostra1_tiny`, `--families` `nostra1`, `--version` `nostroma 0.1.62`; on `nostra1-tiny-f16.gguf` with `--tokens 0,121,45,2,999 --gen 8 --temp 0` it printed `[21,206,206,206,206,206,206,206]` in 0.6 s wall (first run, includes load); a synthetic llama-architecture file was refused (exit 1, "this build runs Nostra1 … only") and a nostra1 file whose width does not equal head_count x key_length was refused with `embedding_length != attention.head_count x attention.key_length`. | Done-when met for P3.4's first sentence: it builds for CUDA and refuses other shapes/files with plain messages. Limits: greedy only (`--temp 0`), F16/F32 only, no serve protocol or prompt chunks, CUDA only, not packaged as a shape component (P6.1); the default Flash-Next engine was not rebuilt, and its CMake path was not re-run on this machine (the branch is skipped when the geometry family is not Nostra1; `model_family_test` and `gguf_geometry_test` built and passed after the header changes). |
| 2026-12-24 | P3.5 done: `research/train/verify_engine.py` compared the engine with `research/train/model.py` (matrices rounded to F16 as convert.py writes them, norms F32, greedy) on prompt `[0,121,45,2,999]`, 8 tokens: both gave `[21,206,206,206,206,206,206,206]`, 8 of 8 ids equal. | One fixed prompt, greedy; sampling, longer prompts and the serve path are later work. |
| 2026-12-24 | P3.4 sampling and engine check: `include/nostroma/nostra1/sampling.hpp` adds temperature sampling with a std::mt19937 seed (`--temp T`, `--seed S` in `src/nostra1/nostra1_engine.cu`; default `--temp 0` stays greedy with the same JSON output; temperature <= 0 is greedy, negative or non-finite values and bad seeds exit 2). `research/train/test_engine.py` configures and builds `build-nostra1` (CUDA, sm_120), compares the engine with `model.py` (F16-rounded matrices), and builds the default flash_next target. Measured: 34 of 34 cases pass — greedy ids equal on prompts of 1, 5, 8, 64, 512 and 1024 tokens, the 8 special ids and vocab edge ids 32765..32767; seeded sampling ids equal on 4 cases (`temp 0.8 seed 0`, `temp 1.0 seed 12345`, `temp 0.5 seed 4294967295`, `temp 0.05 seed 7`), same seed repeated gives the same ids; a 4096-token prompt generates one token then stops at the context limit, 4097 tokens, id 32768, `-1`, malformed or empty tokens, missing tokens, bad temp or seed and unknown options exit 2; `build-nostroma/nostroma.exe` (flash_next, 66,757,120 bytes, built 18:11) passes `--geometry flash_next` and `--version` (0.1.62). Report `research/train/runs/tiny-cpu/engine-test.json` (not committed). |
| 2026-12-24 | P3.6 done: `research/train/serve_eval.py` served `nostra1_tiny` (F16 weights of `model.py`, CPU, context 4096, greedy) on the OpenAI-compatible routes the own evaluations call; the Nostra1 engine has no serve protocol yet (P6.1). General set `research/runs/general-eval-nostra1-tiny-20261224.json`: 0 of 12 (0 %: arithmetic 0/3, following 0/4, code-reading 0/2, tool-format 0/2, general 0/1) against the Qwen4 baseline 4 of 12 (33 %); answers repeat `//` or whitespace and all 12 hit the 192-token cap. Coding set `docs/coding-eval-own-nostra1-tiny-20261224.json`: 0 of 5 (0 %) against the Qwen4 baseline 2 of 5 (40 %); all five tasks stopped in turn 1 by the agent's looping guard, with 0 tool calls and no context peak recorded. Run on the same machine (Windows 11 x64, i7-11700F, 63.9 GiB RAM, app 0.2.17, engine version 0.1.62 in both reports), temperature 0, thinking Off; inference ran on CPU. Training rate from `research/train/runs/tiny-cpu/report.json`: 596.8 tokens/s (CPU, i7-11700F, 600 steps, 307,200 tokens, 514.73 s), 9.17 s per 1M parameters (514.73 s / 56.108544M). Memory: GGUF 113,540,864 bytes (108.3 MiB), checkpoint 673,405,757 bytes (642.2 MiB, includes optimizer), float32 parameters 214.0 MiB and float32 KV cache at 4096 32.0 MiB (arithmetic, not measured separately); training peak memory was not recorded. Bridge inference: 67–104 tokens/s for 192-token answers, 45–63 tokens/s for 1,024-token answers. | The tiny model is a pipeline proof: the scores are far below the baseline and it loops in chat; that is stated, not hidden. |
| 2026-12-24 | **Phase 4 decision (P4.1): do not start a larger run now.** The measured CPU rate (596.8 tokens/s) would need about 39 days for a 100M-parameter run at the 20-tokens-per-parameter rule (2B tokens; arithmetic from the measured rate). The RTX 5060 Ti had 15,208 of 16,311 MiB in use by the Qwen4 server (~1.1 GB free). Under D5, P4.1 and any larger run wait for the owner's budget answer or a free GPU window; the size, token target and compute are recorded in the Decision log before the run starts. | Measured throughput does not support a larger run on CPU, and D5 needs the owner's answer before a bigger run or rented compute. Quality is Phase 4 and Phase 5 work. |
| 2026-12-24 | Nostra1 engine serve path: `src/nostra1/nostra1_engine.cu` accepts `--serve` and speaks the protocol of `serve/server.py`'s NostromaEngine: prints `INFO engine=0.1.62 architecture=nostra1 context=4096` and `READY 4096 stop`, reads `GEN <max_new> [key=value ...] <ids>` lines, writes `T <id>` per token and `DONE <generated> <prompt> <prompt_ms> <decode_ms> <finish> 0 0 0`, honours `STOP` (finish `cancel`) and `QUIT`, stops at ids 1, 2 or 3 (finish `stop`), and answers `VRAM` and `SAVE`/`RESTORE` with `ERR`. `include/nostroma/nostra1/sampling.hpp` adds top_k, top_p, min_p and repetition penalties for the keys serve forwards; the CLI and its default path are unchanged. `tools/nostroma_tokenizer.py` `extract()` now writes `NOSTRA1_PATTERN` as `pre_pattern` for `pre = nostra1` (other types keep `QWEN35_PATTERN`). Measured: `research/train/test_engine.py` 34 of 34 cases pass after the change; `python -m unittest tools.test_nostroma_tokenizer` 19 tests OK (3 skipped); `python tools/nostroma_tokenizer.py --gguf ... --out research/train/runs/tiny-cpu/pack` wrote `pre nostra1`; `python -m serve.server --engine nostroma --config research/train/runs/tiny-cpu/nostroma1-tiny.json --port 8098 --no-api-key` reported `ready: http://127.0.0.1:8098/v1 ... context 4096 tokens` and `/health` returned `max_context: 4096`; general set 0/12 with all 12 answers equal to the bridge run; coding set 0/5, all five stopped in turn 1 by the looping guard. | The Nostra1 engine now runs behind the real server and the own agent client without the CPU bridge; feeds, shape packages and release files (P6.1, P6.3) are not done. |
| 2026-12-24 | GPU training measured (P4.1 input): `research/train/train.py` on the RTX 5060 Ti 16,311 MiB (torch 2.14.1+cu130 in `G:/Nostroma Models/train-env`), Windows 11 x64, i7-11700F: float32 4,350 tokens/s (60 steps, batch 32, sequence 512, 983,040 tokens, 226.0 s, `research/train/runs/gpu-bench-fp32`) and bf16 autocast 32,974.75 tokens/s (40 steps, batch 32, sequence 512, 655,360 tokens, 19.87 s, `research/train/runs/gpu-bench-bf16-b32s512`), against 596.8 tokens/s on CPU. A batch-64 bench was cut by a command timeout and gives no number. `--dtype bf16` (opt-in; default float32) runs the forward, loss and backward in CUDA bfloat16 autocast with float32 weights and optimizer; `--time-budget-seconds` stops before the next step once the budget passes; `--report-task` names the report; `model.generate` now builds its window on the model's device (GPU bug fix). The float32 default path and the CPU math are unchanged. | A GPU run is viable; bf16 is 7.6 times faster than float32 here and 55 times faster than CPU. |
| 2026-12-24 | **P4.1 decision:** the owner freed the GPU and asked for a GPU run of Phase 4 ("La RTX 5060 Ti ya está libre. Arrancá la Fase 4 de docs/OWN_MODEL.md en GPU…"), which is the D5 answer for a run on this machine; no rented compute. Size: `nostra1_tiny` (56,108,544 parameters), the only shape with a verified CUDA engine path (P3.4/P3.5). Token target: the registered corpus has 10,286,628 train tokens; the run uses 8 passes over it = 82,280,448 tokens (5,022 steps × 32 × 512). Hardware: RTX 5060 Ti 16,311 MiB, CUDA, bf16 autocast. Budget: local card, no cost; time budget 2,700 s written in the command (`--time-budget-seconds 2700`). Learning rate 6e-4 to 6e-5 cosine, warmup 100 steps, weight decay 0.01, clip 1.0, seed 0, checkpoint every 500 steps. | Size and tokens are set by the measured bf16 rate, the corpus in hand and the free local GPU. |
| 2026-12-24 | **P4.3 run `research/train/runs/tiny-gpu` (not committed):** 5,022 of 5,022 steps, batch 32, sequence 512, bf16 autocast, 82,280,448 tokens, 1,987.9 s, 41,390.58 tokens/s, peak GPU memory 14,482.4 MiB, stopped by steps (time budget 2,700 s not reached), 0.198 s per step, 24.7 s per 1M parameters. Train loss (first ten logged windows → last ten) 6.3219 → 1.1662 (first logged 10.4985, last logged 1.1783); held-out loss 10.5074 → 2.45. Checkpoints written every 500 steps (`checkpoint.pt` 673,409,853 bytes). Sample: `def add(a, b):\n    return  # …` with Python-looking lines that are not correct code. `convert.py` wrote `nostra1-tiny-gpu-f16.gguf` (113,540,864 bytes, 91 tensors, SHA-256 `ead1b8061f2567e810c97ea2110d17e7c2c820c39f59d3064b8835b9375b3722`); `check_gguf.py` passed (91/91 tensors, 112,236,544 bytes, 0 errors). | The run finished at the step budget with checkpoints and a report; the loss is much lower than the CPU prototype (held-out 2.45 against 5.79), which is a fit to the small corpus, not a quality claim yet. |
| 2026-12-24 | **P4.5 partial / Phase 4 gate not met:** served `nostra1-tiny-gpu` (F16, context 4096, engine 0.1.62, CUDA build `build-nostra1/nostroma.exe`) through `serve/` with config `research/train/runs/tiny-gpu/nostroma1-tiny-gpu.json` on port 8098; `/health` answered `loaded: true, model nostra1-tiny-gpu, max_context 4096`. General set (`research/runs/general-eval-nostra1-tiny-gpu-20261224.json`): 0/12 (arithmetic 0/3, following 0/4, code-reading 0/2, tool-format 0/2, general 0/1); answers now look like code (for example `"""`, `import json`, `from pathlib import Path`), no longer `//` repeats, but none passes. Coding set (`docs/coding-eval-own-nostra1-tiny-gpu-20261224.json`): 0/5; all five tasks stopped in turn 1 by the looping guard, 0 tool calls. Serve log during the run showed answering rates of about 102–122 tokens/s for F16 weights on this card. The Phase 4 gate is not met: the model does not beat the tiny prototype on the fixed evaluation (0/12 against 0/12; 0/5 against 0/5) and does not run in the app (no feed entry, P6.1). F16 only: quantized types and a smaller pack are not in the nostra1 engine, so P4.5 stays blocked; HIP, SYCL and Metal (P4.4) are blocked too. | Measured result, stated as it is: loss went down, evaluation scores did not move yet; the loop guard still stops every coding turn. |
| 2026-12-25 | **Baseline re-measured on Qwen3.8-Flash-Next:** the owner switched the reference model from Qwen4 to Qwen3.8-Flash-Next (`qwen3.8-flash-next-iq3_s`, IQ3_S, 65,536 context, model path `G:/Nostroma Models/models/IQ3_S/Qwen3.8-Flash-Next-GSQ-RCO-IQ3_S-00001-of-00002.gguf`). General set `research/runs/general-eval-baseline-qwen38-20261225.json`: 12 of 12 items passed (100 %: arithmetic 3/3, following 4/4, code-reading 2/2, tool-format 2/2, general 1/1), 491 prompt tokens and 85 completion tokens; the report embeds the coding summary 5/5. Coding set `docs/coding-eval-own-baseline-qwen38-20261225.json`: 5 of 5 tasks passed (100 %: `average-bug`, `cart-total`, `config-parse`, `repo-hints`, `project-check`), 5 turns total (1 per task), 30 tool calls, 0 tool errors, 15 reads (1 wrong, 1 ignored, 0 repeated), 6 project checks (5 passed, 1 failed), context peak 3,539 of 65,536. Run on NVIDIA GeForce RTX 5060 Ti 16,311 MiB (driver 621.47), Intel i7-11700F, 63.9 GiB RAM, Windows 11 x64, app 0.2.17, engine 0.1.62, own runtime, max output tokens 1,024, turn timeout 90 s, checks after edit on, temperature 0, thinking Off; general max output tokens 192. The Qwen4 reports (`research/runs/general-eval-baseline-20261224.json`, 4 of 12; `docs/coding-eval-own-baseline-20261224.json`, 2 of 5) stay for history; the comparison target for Nostra is now 12/12 and 5/5. | The owner reported bad results with Qwen4 and asked to use Qwen3.8-Flash-Next. The baseline must be one saved report with model, quantization, hardware and engine version; the result covers only these 12 items and 5 tasks, this model and this hardware. |
| 2026-12-25 | **P4.2 done — corpus at size from recorded licensed sources:** downloaded and hashed 12 external snapshots (GitHub tarballs of pinned commits) with `research/data/fetch_sources.py`: `CPYTHON-SRC` v3.15.3 (34,732,581 bytes), `GO-SRC` go1.27.5 (35,617,142), `RUST-SRC` 1.101.0 (40,977,243), `RUST-CARGO-SRC` 0.102.0 (4,519,691), `RUST-STDARCH-SRC` 0.0.4 (365,627), `FREEBSD-SRC` release/15.2.0 (340,482,741), and the six `PERMISSIVE-JS-*` projects express v5.3.0, axios v1.23.0, lodash 4.18.1, preact 11.3.0, vite v8.4.6, TypeScript v7.1.2; total 502,008,224 bytes; rows with size, SHA-256, tag and commit in [OWN_MODEL_DATA.md](OWN_MODEL_DATA.md), report `research/data/sources_report.json`, all license checks passed. `research/data/build_corpus_sources.py` applied the per-file license filter (refused files: CPython 1, Go 1, FreeBSD 3,279, Vite 0; all others 0), cleaning (size 100–200,000 chars, UTF-8, generated/minified/long-line and empty rules), exact dedup (278 dropped), near dedup (5-line shingles, Jaccard >= 0.8, MinHash 16 minima and 4 bands of 4 candidates, then exact check: 157 dropped) and a deterministic 5 % held-out split: 45,161 files kept (13 snapshots), 42,863 train files with 445,871,674 characters and 2,298 held-out files with 24,735,747 characters; tokens with `nostra1-32768` (`research/data/token_report.json`): 165,777,681 train and 9,313,003 held-out (5.32 %). Largest train languages: C 96,112,917 tokens, Go 22,486,234, Rust 17,354,509, Python 12,979,920, C++ 3,869,691. The train split is 2.0 times the 82,280,448-token P4.1 target. `STACK-V2-PERMISSIVE` and `STACK-SMOL` stay proposed and gated (HuggingFace account and acceptance of terms not available). | P4.2 done-when met: the corpus is larger than the token target and the report shows it; every snapshot has a recorded row with measured size, SHA-256 and license; the held-out set stays apart. |
| 2026-12-25 | Open now: P4.4 other backends (HIP, SYCL, Metal; no toolchain on this machine); P4.5 quantized packs (the nostra1 engine reads F16/F32 only); P6.1 feed entry and shape package; any change to D4 or D5. | P4.2 is done; Phase 4 is still blocked at its gate: the tiny-gpu scores are 0/12 and 0/5, and the app does not offer the model. |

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
