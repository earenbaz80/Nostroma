// include/nostroma/core/geometries/nostra1_tiny.hpp - Nostra1-Tiny (nostra1), the first shape of the Nostra family.
// The values are the table of docs/OWN_MODEL_DESIGN.md ("First shape: nostra1_tiny"): a dense decoder with 8 layers,
// 512 wide, 8 query heads and 2 KV heads of 64, a 1408-wide SwiGLU FFN, RoPE on the whole head width, 4096 context
// and the 32,768-token byte-level BPE of research/tokenizer.  No MoE, GDN, indexer, hyper-connections or MTP block.
#pragma once

namespace nostroma::core {

inline constexpr const char* kGeometryName = "nostra1_tiny";

inline constexpr ModelGeometry kCompiledGeometry = [] {
    ModelGeometry g{};
    g.family = ModelFamily::Nostra1;
    g.n_embd = 512;
    g.n_layers = 8;
    g.qsa_interval = 1;   // every layer is full attention (the dense shape has one layer kind)
    g.n_vocab = 32768;
    g.rms_eps = 1e-6;
    g.rope_freq_base = 10000.0;
    g.context_length = 4096;
    // no GDN
    g.ssm_state_size = 0;
    g.ssm_k_heads = 0;
    g.ssm_v_heads = 0;
    g.ssm_d_conv = 0;
    g.ssm_conv_channels = 0;
    g.ssm_value_dim = 0;
    // attention: 8 query heads x 64 = 512, 2 KV heads x 64 = 128
    g.n_head = 8;
    g.n_head_kv = 2;
    g.head_dim = 64;
    g.n_rot = 64;
    // no indexer
    g.idx_q_heads = 0;
    g.idx_key_dim = 0;
    g.idx_block = 0;
    g.idx_top_k = 0;
    // plain pre-norm residual
    g.hc = 0;
    g.hc_lr = 0;
    // dense FFN, no MoE, no MTP block
    g.n_expert = 0;
    g.n_expert_used = 0;
    g.n_ff = 1408;
    g.n_ff_shexp = 0;
    g.n_mtp_layers = 0;
    return g;
}();

}  // namespace nostroma::core
