// src/core/mtp_shape_test.cpp - a draft layer built for another model is refused before it takes VRAM (mtp_shape.hpp).
//
// The real case: Qwen4-35B-A3B's MTP head is 2048 wide, and the shipped Qwen3.8 runtime is 2560 wide.  Before this
// guard the engine loaded it and drafted noise (0 of 69 drafts accepted).  The three projections the first guard
// missed (o_proj, up_proj, down_proj) and a missing tensor are checked here too.
#include "nostroma/core/mtp_shape.hpp"

#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <string>
#include <vector>

using nostroma::core::kMtpShapeMismatch;
using nostroma::core::MtpModelShape;
using nostroma::core::mtp_shape_mismatch;

namespace {
int g_fail = 0;
void check(bool ok, const std::string& what) {
    std::printf("  %-78s %s\n", what.c_str(), ok ? "ok" : "FAIL");
    if (!ok) ++g_fail;
}

struct Tensor {
    std::string name;
    int64_t rows, cols;
};

std::vector<Tensor> shapes_of(const MtpModelShape& s) {
    return {
        {"fc_embedding.weight", s.n_embd, s.n_embd},
        {"fc_hidden.weight", s.n_embd, s.n_embd},
        {"self_attn.q_proj.weight", s.n_q, s.n_embd},
        {"self_attn.k_proj.weight", s.n_kv, s.n_embd},
        {"self_attn.v_proj.weight", s.n_kv, s.n_embd},
        {"self_attn.o_proj.weight", s.n_embd, s.n_vo},
        {"mlp.shared_expert.gate_proj.weight", s.n_ff, s.n_embd},
        {"mlp.shared_expert.up_proj.weight", s.n_ff, s.n_embd},
        {"mlp.shared_expert.down_proj.weight", s.n_embd, s.n_ff},
        {"mlp.gate.weight", s.n_expert, s.n_embd},
    };
}

std::vector<Tensor> qwen38() { return shapes_of({2560, 12288, 512, 6144, 640, 512}); }
}  // namespace

int main() {
    std::printf("mtp_shape_test\n");
    const MtpModelShape shape{2560, 12288, 512, 6144, 640, 512};

    check(mtp_shape_mismatch(qwen38(), shape).empty(), "the Qwen3.8 head passes");
    check(mtp_shape_mismatch(shapes_of({2048, 8192, 512, 4096, 512, 256}), {2048, 8192, 512, 4096, 512, 256}).empty(),
          "the q4_lite geometry (2048 wide) passes too, not only the default");
    {
        auto with_extra = qwen38();
        with_extra.push_back({"pre_fc_norm_hidden.weight", 1, 10240});
        check(mtp_shape_mismatch(with_extra, shape).empty(), "tensors the guard does not name are left alone");
    }
    {
        auto qwen4 = qwen38();
        for (Tensor& t : qwen4) if (t.name == "fc_embedding.weight") { t.rows = t.cols = 2048; }
        const std::string why = mtp_shape_mismatch(qwen4, shape);
        check(why.rfind(kMtpShapeMismatch, 0) == 0 && why.find("2048x2048") != std::string::npos,
              "the measured Qwen4 head (2048 wide) is refused");
    }
    for (const char* name : {"fc_embedding.weight", "fc_hidden.weight", "self_attn.q_proj.weight",
                             "self_attn.k_proj.weight", "self_attn.v_proj.weight", "self_attn.o_proj.weight",
                             "mlp.shared_expert.gate_proj.weight", "mlp.shared_expert.up_proj.weight",
                             "mlp.shared_expert.down_proj.weight", "mlp.gate.weight"}) {
        auto bad = qwen38();
        for (Tensor& t : bad) if (t.name == name) { ++t.rows; break; }
        const std::string why = mtp_shape_mismatch(bad, shape);
        check(why.rfind(kMtpShapeMismatch, 0) == 0 && why.find(name) != std::string::npos,
              std::string("a wrong shape is refused: ") + name);
    }
    {
        auto missing = qwen38();
        for (size_t i = 0; i < missing.size(); ++i) {
            if (missing[i].name == "self_attn.o_proj.weight") {
                missing.erase(missing.begin() + (std::ptrdiff_t) i);
                break;
            }
        }
        const std::string why = mtp_shape_mismatch(missing, shape);
        check(why.rfind(kMtpShapeMismatch, 0) == 0 && why.find("self_attn.o_proj.weight is missing") != std::string::npos,
              "a missing tensor is refused as another model's layer");
    }
    std::printf("%s\n", g_fail == 0 ? "mtp_shape_test: ok" : "mtp_shape_test: FAILED");
    return g_fail == 0 ? 0 : 1;
}
