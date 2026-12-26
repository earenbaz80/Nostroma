# Design note: the Nostra1 model and its engine shape

**Status:** P0.2 of [OWN_MODEL.md](OWN_MODEL.md). Draft 24 December 2026 against Nostroma 0.2.17 (engine 0.1.62).
**Decisions:** D1 from scratch, D2 coding and tool use, D3 a new engine shape, D6 the family name `Nostra`.
**Scope:** this note fixes the family `nostra1` and its first shape, `nostra1_tiny`. Later sizes add their own
geometry header and their own shape component (P4.1), like `q4_lite`, `q4_mid`, `q4_deep` and `q4_big` do for Qwen4.

Nothing in this note is measured from a training run yet. Numbers are arithmetic from the chosen dimensions and say
so. The vocabulary size is fixed in P2.1; the tokens below that depend on it are marked.

## Model family

| Item | Value |
| --- | --- |
| Family name | `Nostra` |
| GGUF architecture (`general.architecture`) | `nostra1` |
| Model title in messages | `Nostra1` |
| Type | Dense decoder-only transformer, pre-norm RMSNorm, SwiGLU FFN, grouped-query attention, rotary position |
| Not used | No mixture of experts, no linear-attention (GDN) layers, no sparse indexer, no hyper-connections, no MTP block, no pictures |

Every layer has the same structure. There is one layer kind (`Nostra1`), unlike the Qwen families, which mix two
kinds. This is on purpose: the first engine path for a new shape stays small and checkable, and the
`layer_kind` switch in `family_layout.hpp` still decides by family.

## First shape: `nostra1_tiny`

The shape's name obeys `nostroma_control/shape_engine.py`'s `SHAPE_RE` (lower case, digits, `_`), like `q4_lite`.

| Key (`nostra1.` prefix) | Value | Notes |
| --- | --- | --- |
| `block_count` | 8 | every layer full attention |
| `embedding_length` | 512 | model width |
| `attention.head_count` | 8 | query heads |
| `attention.head_count_kv` | 2 | key/value heads: 4 query heads per KV head |
| `attention.key_length` | 64 | `value_length` equal to it |
| `attention.layer_norm_rms_epsilon` | 1e-6 | |
| `feed_forward_length` | 1408 | SwiGLU hidden width, 8/3 × 512 rounded up to a multiple of 64 |
| `context_length` | 4096 | trained first at 2048 and tested at 4096; longer context is Phase 4 with rope scaling |
| `rope.dimension_count` | 64 | the whole head width rotates |
| `rope.freq_base` | 10000.0 | `rope.scaling.*` absent in this shape |
| `vocab` | 32,768 | fixed by P2.1: byte-level BPE trained in `research/tokenizer/`, `tokenizer.ggml.pre = nostra1`; special ids 0–7 (`<|im_start|>`, `<|im_end|>`, `<|endoftext|>`, `<|pad|>`, `<tool_call>`, `</tool_call>`, `<tool_response>`, `</tool_response>`) |

Derived dimensions for the kernels: `q_dim = n_head × head_dim = 512` (equal to `n_embd`), `kv_dim = 128`,
`ffn = 1408`.

Size by arithmetic (SwiGLU, unsigned output head, vocabulary 32,768):

| Part | Parameters |
| --- | ---: |
| `token_embd.weight` | 16,777,216 |
| `output.weight` | 16,777,216 |
| 8 layers, about 2.82M each | 22,556,672 |
| `output_norm.weight` | 512 |
| **Total** | **about 56.1M** |

That is about 112 MB in F16 (arithmetic, not a measured file size). The KV cache at 4096 context in F16 is about
16 MiB by arithmetic (8 layers × 2 KV heads × 64 dim × 2 for key and value × 4096 × 2 bytes). The exact count moves
when P2.1 fixes the vocabulary.

## GGUF metadata and tensors

Shapes are in GGUF order (dim 0 contiguous), as the layout table in `include/nostroma/core/family_layout.hpp` writes
them. The names follow the names the engine already reads for the Qwen families, so the layout table and the tools
stay one vocabulary.

Global tensors:

| Tensor | Shape | Type in the first prototype |
| --- | --- | --- |
| `token_embd.weight` | `[512, vocab]` | F16 |
| `output_norm.weight` | `[512]` | F32 |
| `output.weight` | `[512, vocab]` | F16 |

Per layer `N` (0 to 7), prefix `blk.N.`:

| Tensor | Shape | What it is |
| --- | --- | --- |
| `attn_norm.weight` | `[512]` | pre-norm before attention |
| `post_attention_norm.weight` | `[512]` | pre-norm before the FFN |
| `attn_q.weight` | `[512, 512]` | query projection over all heads |
| `attn_k.weight` | `[512, 128]` | key projection over the 2 KV heads |
| `attn_v.weight` | `[512, 128]` | value projection |
| `attn_output.weight` | `[512, 512]` | output projection |
| `attn_q_norm.weight` | `[64]` | RMSNorm on each query head before RoPE |
| `attn_k_norm.weight` | `[64]` | RMSNorm on each key head before RoPE |
| `ffn_gate.weight` | `[512, 1408]` | SwiGLU gate |
| `ffn_up.weight` | `[512, 1408]` | SwiGLU up |
| `ffn_down.weight` | `[1408, 512]` | SwiGLU down |

Forward pass, one token:

1. `x = token_embd[tok]`
2. for each layer: `h = rmsnorm(x, attn_norm)`; `q = h·attn_q^T`, `k = h·attn_k^T`, `v = h·attn_v^T`; per-head RMSNorm
   on `q` and `k`; RoPE on `q` and `k` with `rotary_dim = 64`; grouped-query causal attention over 8 query heads to
   2 KV heads; `x = x + (q·attn_o^T)`; then `h2 = rmsnorm(x, post_attention_norm)`; `x = x + ffn_down(silu(gate(h2)) * up(h2))`.
3. `x = rmsnorm(x, output_norm)`; logits `= x·output^T`.

The first prototype writes F16 weights for the matrices and F32 for the norm vectors. Quantized types of the
matrices (for example Q8_0 and a 4-bit K-quant) are Phase 4 work and are not part of the first shape's contract.

Other metadata: `general.name = "Nostra1-Tiny"`, `general.file_type`, `general.architecture = "nostra1"`, the
tokenizer keys in the `gpt2` format the packs use (`tokenizer.ggml.model = "gpt2"`, `tokenizer.ggml.tokens`,
`tokenizer.ggml.scores`, `tokenizer.ggml.token_type`, `tokenizer.ggml.merges`), the special token IDs fixed by
P2.1, and `tokenizer.chat_template` fixed by P2.3.

## Engine files that read the new shape

Today the engine selects one geometry at configure time (`-DNOSTROMA_GEOMETRY=<name>` or a header through
`-DNOSTROMA_GEOMETRY_FILE=`), and a shape package is its own component (`packaging/shape_build.sh`,
`nostroma_control/shape_engine.py`, `packaging/ENGINE-COMPONENT.md`). Nostra1 follows that mechanism.

| File | Change | Task |
| --- | --- | --- |
| `include/nostroma/artifact/model_family.hpp` | Add `ModelFamily::Nostra1`, `arch "nostra1"`, title `"Nostra1"`, and `model_family_runs` for its own build | P3.4 |
| `include/nostroma/core/geometries/nostra1_tiny.hpp` (new) | `kGeometryName = "nostra1_tiny"` and `kCompiledGeometry` with the table above: family `Nostra1`, `n_embd 512`, `n_layers 8`, `n_head 8`, `n_head_kv 2`, `head_dim 64`, `n_rot 64`, `n_ff 1408` (the dense FFN width), `hc = 0`, `idx_q_heads = 0`, `n_expert = 0`, `qsa_interval` unused | P3.4 |
| `include/nostroma/core/geometry.hpp` | Add the fields the dense shape reads: dense `feed_forward_length`, `rope.freq_base`, context; keep Flash-Next's defaults, so the existing shapes are unchanged | P3.4 |
| `include/nostroma/core/geometry_checks.hpp` | Today the checks hold Qwen's fixed numbers (GDN 128, `head_dim 256`, `full_attention_interval 4`, hyper-connections 4, `n_embd` 1024..4096, `n_ff` 256..1100, and so on). Add a Nostra1 check set for the new family (width a multiple of 64, head count divides width, KV heads divide head count, head width a power of two) and keep the Qwen checks for the Qwen families | P3.4 |
| `include/nostroma/core/family_layout.hpp` | `geometry_from_gguf` reads the `nostra1.*` keys (all required, like `qwen35moe`); `layer_tensors` gains a dense branch (the per-layer tensors above) with no MoE, GDN, indexer or MTP rows; `global_tensors` the three global tensors; `layout_table_complete` true for `Nostra1`, so an unnamed `blk.*` tensor is an error | P3.4 |
| `include/nostroma/artifact/gguf_reader.hpp` | `check_architecture` accepts `nostra1` and requires every key of the table; `geometry_unsupported` names the first key that differs from the compiled `nostra1_tiny` shape (`nostra1.embedding_length = …, the kernels are compiled for 512`) | P3.4 |
| `src/nostra1/` (new) or `src/program/` | The forward pass: embedding gather, per layer the attention and FFN steps above, final norm and output head. Reuse the existing kernels only where a kernel has no dimension pinned to Qwen; small-shape kernels for the rest (attention with `head_dim 64`, SwiGLU with width 1408, matrix products through cuBLAS on CUDA first) | P3.4 |
| `cmake/nostroma_geometry.cmake` | Already selects a geometry header; no change expected. Checked in P3.4 | P3.4 |
| `packaging/shape_build.sh`, `packaging/package_engine.py` | `SHAPE=nostra1_tiny` builds the geometry and packages a component named `nostroma-nostra1-tiny` with `"shape": "nostra1_tiny"`; `nostroma --geometry` prints `nostra1_tiny` | P3.4 |
| `nostroma_control/shape_engine.py` | `FAMILY_PREFIX = "qwen4exp_"` today builds a feed family as `qwen4exp_<shape>`. A Nostra1 shape needs the family to come from the model's own family: `nostra1_nostra1_tiny`, or the shape name alone | P6.1 |
| `tests/core/model_family_test.cpp`, new layout test | Family recognition, the dense layout table, the refusal message for a wrong shape | P3.4 |
| `tests/terminal/test_shape_engine.py` (extend) | A `nostra1_tiny` feed entry and run config (`"exe": "component:nostroma-nostra1-tiny"`) | P6.1 |
| `metal/`, `sycl/`, HIP | The same shape in the other backends | P4.4 |

The builder entry point: `SHAPE=nostra1_tiny packaging/build_cuda_linux.sh` (or the Windows script) configures
`-DNOSTROMA_GEOMETRY=nostra1_tiny` and checks `nostroma --geometry` prints `nostra1_tiny`.

## Reference implementation and conversion

- `research/train/model.py` (P3.1) is the reference: the same names, the same math, one PyTorch module. It is the
  oracle for P3.5, the way `src/qwen35/q36ref.cu` is for Qwen3.6. The engine's output must match it on a fixed
  prompt, or the difference is measured and explained.
- `research/train/convert.py` (P3.3) writes the GGUF: metadata `nostra1.*`, tokenizer files, the tensors above in
  F16/F32. `tools/gguf_writer.py` and `third_party/nostroma-gguf-py` already write GGUF files in this repository.
- `research/tokenizer/` (P2) trains the byte-level BPE tokenizer and exports `vocab.json`, `merges.txt` and
  `token_type.json` in the format the packs use. The vocabulary size and the special token IDs are recorded there.

## Scaling path

Each larger size is a new geometry header and a new shape component; the tiny shape keeps its own path:

- `nostra1_tiny` (this note): about 56M parameters, one 16 GB card, pipeline proof.
- `nostra1_<size>` (P4.1): chosen from the P3.6 measured throughput and the D5 compute rule. Candidate families
  keep the same layer structure, widen `embedding_length` and add layers; mixture of experts, if wanted, is a later
  family (`nostra2`) or a new shape with its own check set, because it changes the layer kind.
- Context beyond 4096 comes with rope scaling keys and a Phase 4 measurement, not in this shape.

## What this note does not fix

- The vocabulary size and the token IDs (P2.1).
- The chat template and the tool-call format (P2.3). P2.3 picks a format that `serve/toolformat.py` and the own
  agent already parse, so no new parser is needed.
- Quantized weight types (P4.5).
- The size of the model after the prototype (P4.1).

## Refused alternatives

- **Reusing a Qwen shape** would avoid the engine work, but D3 chose a new shape.
- **Mixture of experts in the first shape** doubles the layer kinds and the router work before the pipeline is
  proven. It is not in `nostra1_tiny`.
- **Linear-attention (GDN) layers** are Qwen's kernels with fixed widths (`ssm.state_size = 128`). They are not in
  the first shape; a later shape can add a second layer kind if the measurements ask for it.
- **Pictures and MTP drafting** are not in the first shape.

## Risks

- Every pinned kernel dimension in the existing engine belongs to the Qwen families. The gain from reuse is
  smaller than for an existing shape; P3.4 is the largest engine task.
- A 56M model will not code well. It proves the path from data to the engine. Quality is Phase 4 and Phase 5.
- `shape_engine.py`'s `qwen4exp_` family prefix is the one place where the model family is hard-coded in the
  packaging path; P6.1 fixes it before any release.
