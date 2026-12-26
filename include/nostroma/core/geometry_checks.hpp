// include/nostroma/core/geometry_checks.hpp - what every compiled shape must satisfy.
//
// The kernels are written for a family of shapes, not for one number each: some values are the same in every Qwen
// model of this layer design (the GDN state width, the attention head width, the conv width) and are held fixed
// here; the others have to be divisible or within a range the tiles, the shared-memory plans and the register
// arrays were written for.  A geometry header that breaks one of these fails the build with the line below that
// names the field, instead of compiling a kernel that mis-runs.  Included by geometry.hpp, after the header.
#pragma once

#include "nostroma/core/geometry.hpp"

namespace nostroma::core::geometry_checks {

inline constexpr const ModelGeometry& g = kCompiledGeometry;
inline constexpr bool kQwen = g.family != ModelFamily::Nostra1;   // Flash-Next's and Qwen3.6's checks
inline constexpr bool kNostra1 = g.family == ModelFamily::Nostra1;

// ---- Qwen families (qwen4exp, qwen35moe): held fixed: the same in every published Qwen3-Next / 3.5 / 3.6 config and
// in Flash-Next; the kernels unroll them
static_assert(!kQwen || g.ssm_state_size == 128, "geometry: ssm.state_size must be 128 (GDN kernels: 4 rows per lane, 128-thread blocks, 32x32 state tiles)");
static_assert(!kQwen || g.ssm_k_heads == 16, "geometry: ssm.group_count must be 16 (GDN key heads)");
static_assert(!kQwen || g.ssm_d_conv == 4, "geometry: ssm.conv_kernel must be 4 (3 history taps and 4 weights are unrolled)");
static_assert(!kQwen || g.head_dim == 256, "geometry: attention.key_length must be 256 (attention kernels: thread per dim, 4 warps x 64)");
static_assert(!kQwen || g.n_rot == 64, "geometry: rope.dimension_count must be 64");
static_assert(!kQwen || g.qsa_interval == 4, "geometry: full_attention_interval must be 4");
static_assert(!kQwen || g.hc == 4, "geometry: hyper_connection.count must be 4 (register and shared arrays hold 4 streams)");
static_assert(!kQwen || (g.idx_q_heads == 4 && g.idx_key_dim == 128),
              "geometry: the indexer must be 4 heads x 128 (one float4 per lane, one warp per head)");
static_assert(!kQwen || g.idx_block == 4, "geometry: the indexer pooling block must be 4 cells");

// ---- Qwen families: ranges and divisibility the tiles were written for
static_assert(!kQwen || (g.n_embd % 256 == 0 && g.n_embd >= 1024 && g.n_embd <= 4096),
              "geometry: embedding_length must be a multiple of 256 within 1024..4096 (K-quant rows, 8x512 partial sums, 4096-half shared staging)");
static_assert(!kQwen || (g.n_ff % 64 == 0 && g.n_ff >= 256 && g.n_ff <= 1100),
              "geometry: expert_feed_forward_length must be a multiple of 64 within 256..1100 (Q2 blobs, 64-wide act groups, 1024-byte act buffer)");
static_assert(!kQwen || g.n_ff_shexp == g.n_ff, "geometry: the shared expert must be as wide as the routed experts");
static_assert(!kQwen || (g.hc_lr % 64 == 0 && g.hc_lr / 8 >= 32 && g.hc_lr / 8 <= 64 && g.hc_lr % 8 == 0),
              "geometry: hyper_connection.low_rank must be a multiple of 64 with 32 <= low_rank/8 <= 64 (fused_gr lane rule)");
static_assert(!kQwen || (g.n_head_kv >= 1 && g.n_head % g.n_head_kv == 0 && g.n_head / g.n_head_kv <= 16),
              "geometry: attention.head_count / head_count_kv must be a whole number <= 16 (one M16 tile of query heads)");
static_assert(!kQwen || (g.ssm_v_heads % g.ssm_k_heads == 0 && g.ssm_v_heads / g.ssm_k_heads >= 1 && g.ssm_v_heads / g.ssm_k_heads <= 4),
              "geometry: ssm.time_step_rank must be 1..4 times ssm.group_count");
static_assert(!kQwen || (g.n_expert % 32 == 0 && g.n_expert >= 32 && g.n_expert <= 512),
              "geometry: expert_count must be a multiple of 32 up to 512 (router: one lane per 32 experts)");
static_assert(!kQwen || (g.n_expert_used >= 1 && g.n_expert_used <= 16 && g.n_expert_used <= g.n_expert),
              "geometry: expert_used_count must be 1..16");
static_assert(!kQwen || (g.n_layers % g.qsa_interval == 0 && g.n_layers >= g.qsa_interval),
              "geometry: block_count must be a multiple of full_attention_interval");

// ---- Qwen families: derived fields written out in the header must agree
static_assert(!kQwen || g.ssm_conv_channels == 2 * g.ssm_state_size * g.ssm_k_heads + g.ssm_state_size * g.ssm_v_heads,
              "geometry: ssm_conv_channels must be 2*state*k_heads + state*v_heads");
static_assert(!kQwen || g.ssm_value_dim == g.ssm_state_size * g.ssm_v_heads, "geometry: ssm_value_dim must be state*v_heads");

// ---- Nostra1 (docs/OWN_MODEL_DESIGN.md): one dense layer kind, no MoE, GDN, indexer, hyper-connections or MTP
static_assert(!kNostra1 || (g.n_expert == 0 && g.n_ff_shexp == 0 && g.ssm_k_heads == 0 && g.ssm_v_heads == 0 &&
                            g.ssm_state_size == 0 && g.hc == 0 && g.idx_q_heads == 0 && g.n_mtp_layers == 0),
              "geometry (nostra1): the dense shape has no experts, shared expert, GDN state, hyper-connections, indexer or MTP block");
static_assert(!kNostra1 || g.qsa_interval == 1, "geometry (nostra1): full_attention_interval must be 1 (every layer is full attention)");
static_assert(!kNostra1 || g.n_layers >= 1, "geometry (nostra1): block_count must be at least 1");
static_assert(!kNostra1 || (g.n_embd % 64 == 0 && g.n_embd > 0), "geometry (nostra1): embedding_length must be a positive multiple of 64");
static_assert(!kNostra1 || (g.n_head >= 1 && g.n_head_kv >= 1 && g.n_head % g.n_head_kv == 0),
              "geometry (nostra1): attention.head_count must be a whole multiple of attention.head_count_kv");
static_assert(!kNostra1 || g.n_embd == g.n_head * g.head_dim,
              "geometry (nostra1): embedding_length must equal attention.head_count x attention.key_length");
static_assert(!kNostra1 || (g.head_dim >= 16 && (g.head_dim & (g.head_dim - 1)) == 0),
              "geometry (nostra1): attention.key_length must be a power of two >= 16 (the small attention kernel)");
static_assert(!kNostra1 || (g.n_rot > 0 && g.n_rot <= g.head_dim && g.n_rot % 2 == 0),
              "geometry (nostra1): rope.dimension_count must be an even slice of attention.key_length");
static_assert(!kNostra1 || (g.n_ff % 64 == 0 && g.n_ff > 0),
              "geometry (nostra1): feed_forward_length must be a positive multiple of 64 (SwiGLU act groups)");
static_assert(!kNostra1 || g.context_length > 0, "geometry (nostra1): context_length must be positive");
static_assert(!kNostra1 || g.rope_freq_base > 0, "geometry (nostra1): rope.freq_base must be positive");

}  // namespace nostroma::core::geometry_checks
