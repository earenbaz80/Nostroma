// include/nostroma/core/mtp_shape.hpp - which draft layer belongs to this model.
//
// The draft layer is a small MTP head whose projections have the target model's width.  A runtime built for another
// model (Qwen4-35B-A3B's 2048-wide head on Qwen3.8's 2560-wide one) still loads and runs, but its drafts are noise:
// measured 0 of 69 accepted on Qwen4, for 510 MiB of VRAM and 11 ms a round.  Check every tensor the layer reads
// before it allocates anything, and say the same words the start path matches to serve without a drafter.
#pragma once

#include <cstdint>
#include <string>
#include <vector>

namespace nostroma::core {

/// The first words of every shape error: generate.cpp matches it to clear --mtp and serve without a drafter.
inline constexpr char kMtpShapeMismatch[] = "mtp: this draft layer does not match this model";

/// The target model's sizes, as the draft layer must have them.
struct MtpModelShape {
    int64_t n_embd = 0;     ///< fc_embedding, fc_hidden and every projection's inner width
    int64_t n_q = 0;        ///< q_proj rows (the attention's query times both streams)
    int64_t n_kv = 0;       ///< k_proj and v_proj rows
    int64_t n_vo = 0;       ///< o_proj cols (one stream's query)
    int64_t n_ff = 0;       ///< the shared expert's width
    int64_t n_expert = 0;   ///< the router's rows
};

/// "" when `tensors` is this model's draft layer, else the first tensor that is missing or has another shape.
/// `Tensor` needs `name`, `rows` and `cols` (MtpDrafter::Tensor has them; a test needs no GPU).
template <class Tensor>
std::string mtp_shape_mismatch(const std::vector<Tensor>& tensors, const MtpModelShape& model) {
    struct Want { const char* name; int64_t rows, cols; };
    const Want wants[] = {
        {"fc_embedding.weight", model.n_embd, model.n_embd},
        {"fc_hidden.weight", model.n_embd, model.n_embd},
        {"self_attn.q_proj.weight", model.n_q, model.n_embd},
        {"self_attn.k_proj.weight", model.n_kv, model.n_embd},
        {"self_attn.v_proj.weight", model.n_kv, model.n_embd},
        {"self_attn.o_proj.weight", model.n_embd, model.n_vo},
        {"mlp.shared_expert.gate_proj.weight", model.n_ff, model.n_embd},
        {"mlp.shared_expert.up_proj.weight", model.n_ff, model.n_embd},
        {"mlp.shared_expert.down_proj.weight", model.n_embd, model.n_ff},
        {"mlp.gate.weight", model.n_expert, model.n_embd},
    };
    for (const Want& want : wants) {
        const Tensor* found = nullptr;
        for (const Tensor& t : tensors) {
            if (t.name == want.name) {
                found = &t;
                break;
            }
        }
        if (found == nullptr) return std::string(kMtpShapeMismatch) + ": " + want.name + " is missing.";
        if (found->rows != want.rows || found->cols != want.cols)
            return std::string(kMtpShapeMismatch) + ": " + want.name + " is " + std::to_string(found->rows) + "x" +
                   std::to_string(found->cols) + ", and this model needs " + std::to_string(want.rows) + "x" +
                   std::to_string(want.cols) + " (the draft layer of another model).";
    }
    return {};
}

}  // namespace nostroma::core
