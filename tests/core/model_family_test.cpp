// tests/core/model_family_test.cpp - the model families (NEW-MODELS-PLAN.md T0) on synthetic GGUFs: no model, no GPU.
//
//   * the architecture guard accepts qwen4exp and qwen35moe and refuses anything else; the engine's guard refuses
//     qwen35moe with "not ... yet" (no engine path for Qwen3.6 before T1);
//   * geometry_from_gguf reads Qwen3.6-35B-A3B's real metadata values (hidden 2048, 40 + 1 MTP layers, 32 GDN V
//     heads, conv 8192, no hyper-connections, no indexer) and Flash-Next's as exactly the compiled defaults;
//   * the layout tables, on tiny files of either family: a complete file passes, a wrong shape, a missing tensor
//     and (qwen35moe) a tensor the table does not name are refused, naming the tensor.
//
// `model_family_test --real SHARD`: the same view of a real model (headers only): family, geometry, the kernels'
// verdict and the layout check over every shard.
#include "gguf_fixture.hpp"

#include "nostroma/core/family_layout.hpp"

#include <chrono>
#include <cstdio>
#include <filesystem>
#include <string>
#include <vector>

namespace fs = std::filesystem;

namespace {
int g_fail = 0;
void check(bool ok, const std::string& what) {
    std::printf("  %-90s %s\n", what.c_str(), ok ? "ok" : "FAIL");
    if (!ok) ++g_fail;
}

struct TempDir {
    fs::path path;
    TempDir() {
        path = fs::temp_directory_path() /
               ("nostroma-model-family-test-" + std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()));
        fs::create_directories(path);
    }
    ~TempDir() {
        std::error_code ignored;
        fs::remove_all(path, ignored);
    }
};

using fixture::Kv;
using fixture::Tensor;
const uint32_t F32 = 0;

struct Dims {
    uint64_t block_count, embd, heads, heads_kv, key_len, experts, used, ff, ff_sh, conv, state, groups, v_heads,
        inner, interval, nextn, hc, hc_lr, idx_heads, idx_key;
};
// Qwen3.6-35B-A3B (unsloth/Qwen3.6-35B-A3B-MTP-GGUF, every quant) and Qwen3.8-Flash-Next, as their files say
const Dims kQwen36 = {41, 2048, 16, 2, 256, 256, 8, 512, 512, 4, 128, 16, 32, 4096, 4, 1, 0, 0, 0, 0};
const Dims kFlashNext = {48, 2560, 24, 2, 256, 512, 10, 640, 640, 4, 128, 16, 48, 6144, 4, 0, 4, 320, 4, 128};
// tiny models of each family for the layout checks (every tensor F32, a few KB)
const Dims kTiny36 = {5, 64, 2, 1, 16, 4, 2, 32, 32, 4, 8, 2, 4, 32, 4, 1, 0, 0, 0, 0};
const Dims kTinyFlash = {8, 64, 2, 1, 16, 4, 2, 32, 32, 4, 8, 2, 4, 32, 4, 0, 2, 8, 2, 8};
// a tiny dense Nostra1 model for the layout checks: 2 layers, width 64, 2 query heads x 32 = 64, 1 KV head, FFN 128
const Dims kTinyNostra = {2, 64, 2, 1, 32, 0, 0, 128, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0};

std::vector<Kv> metadata(const char* arch, const Dims& d, uint64_t vocab) {
    const std::string p = std::string(arch) + ".";
    std::vector<Kv> kv = {fixture::str("general.architecture", arch),
                          fixture::u32(p + "block_count", d.block_count),
                          fixture::u32(p + "embedding_length", d.embd),
                          fixture::u32(p + "attention.head_count", d.heads),
                          fixture::u32(p + "attention.head_count_kv", d.heads_kv),
                          fixture::u32(p + "attention.key_length", d.key_len),
                          fixture::u32(p + "attention.value_length", d.key_len),
                          fixture::u32(p + "expert_count", d.experts),
                          fixture::u32(p + "expert_used_count", d.used),
                          fixture::u32(p + "expert_feed_forward_length", d.ff),
                          fixture::u32(p + "expert_shared_feed_forward_length", d.ff_sh),
                          fixture::u32(p + "ssm.conv_kernel", d.conv),
                          fixture::u32(p + "ssm.state_size", d.state),
                          fixture::u32(p + "ssm.group_count", d.groups),
                          fixture::u32(p + "ssm.time_step_rank", d.v_heads),
                          fixture::u32(p + "ssm.inner_size", d.inner),
                          fixture::u32(p + "full_attention_interval", d.interval)};
    if (std::string(arch) == "qwen35moe") {
        kv.push_back(fixture::u32(p + "nextn_predict_layers", d.nextn));
    } else {
        kv.push_back(fixture::u32(p + "hyper_connection.count", d.hc));
        kv.push_back(fixture::u32(p + "hyper_connection.low_rank", d.hc_lr));
        kv.push_back(fixture::u32(p + "attention.indexer.head_count", d.idx_heads));
        kv.push_back(fixture::u32(p + "attention.indexer.key_length", d.idx_key));
        if (d.nextn) kv.push_back(fixture::u32(p + "nextn_predict_layers", d.nextn));
    }
    if (std::string(arch) == "nostra1") {
        // the dense shape's own keys (docs/OWN_MODEL_DESIGN.md); the Qwen-only keys above are extra and ignored
        kv.push_back(fixture::u32(p + "feed_forward_length", d.ff));
        kv.push_back(fixture::u32(p + "context_length", 4096));
        kv.push_back(fixture::u32(p + "rope.dimension_count", d.key_len));
        kv.push_back(fixture::f32(p + "rope.freq_base", 10000.0f));
        kv.push_back(fixture::f32(p + "attention.layer_norm_rms_epsilon", 1e-6f));
    }
    std::vector<std::string> tokens;
    for (uint64_t i = 0; i < vocab; ++i) tokens.push_back("t" + std::to_string(i));
    kv.push_back(fixture::str_array("tokenizer.ggml.tokens", tokens));
    return kv;
}

/// The tensors the layout table of `g` names, as F32 fixtures.
std::vector<Tensor> tensors_of(const nostroma::core::ModelGeometry& g) {
    std::vector<Tensor> ts;
    uint8_t seed = 1;
    auto add = [&](const std::string& name, const std::vector<int64_t>& shape) {
        std::vector<uint64_t> s(shape.begin(), shape.end());
        ts.push_back({name, s, F32, seed++});
    };
    for (const auto& w : nostroma::core::global_tensors(g)) add(w.name, w.shape);
    for (int64_t l = 0; l < g.n_layers + g.n_mtp_layers; ++l)
        for (const auto& w : nostroma::core::layer_tensors(g, l)) add("blk." + std::to_string(l) + "." + w.name, w.shape);
    return ts;
}

bool geometry_of(const fs::path& p, nostroma::core::ModelGeometry& g, int64_t& k, std::string& err) {
    const nostroma::GgufFile f(p.string());
    return nostroma::core::geometry_from_gguf(f, g, k, err);
}

std::string layout_error(const fs::path& dir, const char* arch, const Dims& d, uint64_t vocab,
                         void (*mutate)(std::vector<Tensor>&)) {
    const fs::path meta = dir / "meta.gguf";
    fixture::write(meta, metadata(arch, d, vocab), {});
    nostroma::core::ModelGeometry g;
    int64_t k = 0;
    std::string err;
    if (std::string(arch) == "qwen35moe" || std::string(arch) == "nostra1") {
        if (!geometry_of(meta, g, k, err)) return "geometry: " + err;
    } else {
        // the qwen4exp guard pins Flash-Next's own block count and widths, so the tiny model's geometry is set here
        g.n_mtp_layers = (int64_t) d.nextn;
        g.n_layers = (int64_t) d.block_count - (int64_t) d.nextn;
        g.n_embd = (int64_t) d.embd;
        g.n_head = (int64_t) d.heads;
        g.n_head_kv = (int64_t) d.heads_kv;
        g.head_dim = (int64_t) d.key_len;
        g.n_expert = (int64_t) d.experts;
        g.n_ff = (int64_t) d.ff;
        g.n_ff_shexp = (int64_t) d.ff_sh;
        g.ssm_d_conv = (int64_t) d.conv;
        g.ssm_state_size = (int64_t) d.state;
        g.ssm_k_heads = (int64_t) d.groups;
        g.ssm_v_heads = (int64_t) d.v_heads;
        g.ssm_value_dim = (int64_t) d.inner;
        g.ssm_conv_channels = 2 * g.ssm_state_size * g.ssm_k_heads + g.ssm_value_dim;
        g.hc = (int64_t) d.hc;
        g.hc_lr = (int64_t) d.hc_lr;
        g.idx_q_heads = (int64_t) d.idx_heads;
        g.idx_key_dim = (int64_t) d.idx_key;
        g.n_vocab = (int64_t) vocab;
    }
    std::vector<Tensor> ts = tensors_of(g);
    if (mutate) mutate(ts);
    const fs::path model = dir / (std::string(arch) + "-tiny.gguf");
    fixture::write(model, metadata(arch, d, vocab), ts);
    const nostroma::GgufModel m({model.string()});
    size_t n = 0;
    if (!nostroma::core::check_gguf_layout(m, g, err, &n)) return err;
    return {};
}

int real_model(const std::string& any) {
    try {
        const nostroma::GgufModel m = nostroma::GgufModel::open(any);
        const std::string arch = nostroma::check_architecture(m.meta());
        std::printf("  %zu shard(s); architecture guard: %s; engine guard: %s\n", m.size(),
                    arch.empty() ? "ok" : arch.c_str(),
                    nostroma::check_engine_architecture(m.meta()).empty() ? "runs"
                                                                         : nostroma::check_engine_architecture(m.meta()).c_str());
        if (!arch.empty()) return 1;
        nostroma::core::ModelGeometry g;
        int64_t k = 0;
        std::string err;
        if (!nostroma::core::geometry_from_gguf(m.meta(), g, k, err)) {
            std::printf("  geometry: %s\n", err.c_str());
            return 1;
        }
        std::printf("  family %s: layers %lld (+%lld MTP), hidden %lld, attention %lld/%lld x %lld every %lld, GDN K %lld"
                    " V %lld x %lld conv %lld (%lld), MoE %lld experts top-%lld FF %lld shared %lld, hc %lld, indexer"
                    " %lld, vocab %lld\n",
                    nostroma::model_family_title(g.family), (long long) g.n_layers, (long long) g.n_mtp_layers,
                    (long long) g.n_embd, (long long) g.n_head, (long long) g.n_head_kv, (long long) g.head_dim,
                    (long long) g.qsa_interval, (long long) g.ssm_k_heads, (long long) g.ssm_v_heads,
                    (long long) g.ssm_state_size, (long long) g.ssm_conv_channels, (long long) g.ssm_d_conv,
                    (long long) g.n_expert, (long long) k, (long long) g.n_ff, (long long) g.n_ff_shexp,
                    (long long) g.hc, (long long) g.idx_q_heads, (long long) g.n_vocab);
        const std::string mm = nostroma::core::compiled_geometry_mismatch(g);
        std::printf("  compiled kernels: %s\n", mm.empty() ? "match" : mm.c_str());
        size_t n = 0;
        const bool ok = nostroma::core::check_gguf_layout(m, g, err, &n);
        std::printf("  layout: %s (%zu tensors checked)\n", ok ? "ok" : err.c_str(), n);
        return ok ? 0 : 1;
    } catch (const std::exception& e) {
        std::printf("  refused: %s\n", e.what());
        return 1;
    }
}
}  // namespace

int main(int argc, char** argv) {
    if (argc == 3 && std::string(argv[1]) == "--real") return real_model(argv[2]);
    std::printf("model_family_test\n");
    TempDir d;
    {
        // the guards
        const fs::path q36 = d.path / "q36.gguf", fn = d.path / "fn.gguf", other = d.path / "other.gguf";
        fixture::write(q36, metadata("qwen35moe", kQwen36, 8), {});
        fixture::write(fn, metadata("qwen4exp", kFlashNext, 8), {});
        fixture::write(other, {fixture::str("general.architecture", "llama")}, {});
        const nostroma::GgufFile a(q36.string()), b(fn.string()), c(other.string());
        check(nostroma::model_family(a) == nostroma::ModelFamily::Qwen35Moe &&
                  nostroma::model_family(b) == nostroma::ModelFamily::Qwen4Exp &&
                  nostroma::model_family(c) == nostroma::ModelFamily::Unknown,
              "model_family: qwen35moe, qwen4exp, unknown");
        check(nostroma::check_architecture(a).empty(), "the architecture guard accepts qwen35moe");
        check(nostroma::check_architecture(b).empty(), "the architecture guard accepts qwen4exp");
        check(nostroma::check_architecture(c).find("'llama'") != std::string::npos, "and refuses llama, naming it");
        const std::string e = nostroma::check_engine_architecture(a);
        check(e.find("Qwen3.6-35B-A3B") != std::string::npos && e.find("does not run it yet") != std::string::npos,
              "the engine guard refuses Qwen3.6: recognised, not supported yet");
        check(nostroma::check_engine_architecture(b).empty(), "the engine guard runs qwen4exp");
        std::vector<Kv> kv = metadata("qwen35moe", kQwen36, 8);
        for (auto it = kv.begin(); it != kv.end(); ++it)
            if (it->key == "qwen35moe.ssm.time_step_rank") { kv.erase(it); break; }
        const fs::path miss = d.path / "miss.gguf";
        fixture::write(miss, kv, {});
        check(nostroma::check_architecture(nostroma::GgufFile(miss.string())).find("ssm.time_step_rank") != std::string::npos,
              "a qwen35moe file without ssm.time_step_rank is refused, naming the key");
    }
    {
        // the geometry of the real models, from their metadata values
        const fs::path q36 = d.path / "q36g.gguf", fn = d.path / "fng.gguf";
        fixture::write(q36, metadata("qwen35moe", kQwen36, 248320), {});
        fixture::write(fn, metadata("qwen4exp", kFlashNext, 248320), {});
        nostroma::core::ModelGeometry g;
        int64_t k = 0;
        std::string err;
        const bool ok = geometry_of(q36, g, k, err);
        check(ok, "Qwen3.6 geometry reads" + (ok ? std::string() : ": " + err));
        check(g.family == nostroma::ModelFamily::Qwen35Moe && g.n_layers == 40 && g.n_mtp_layers == 1 && g.n_embd == 2048,
              "Qwen3.6: 40 trunk layers + 1 MTP block, hidden 2048");
        check(g.n_qsa_layers() == 10 && g.n_gdn_layers() == 30 && nostroma::core::layer_kind(g, 3) ==
                  nostroma::core::LayerKind::Attention && nostroma::core::layer_kind(g, 40) == nostroma::core::LayerKind::Mtp,
              "Qwen3.6: 10 attention / 30 GDN layers, layer 40 is the MTP block");
        check(g.ssm_k_heads == 16 && g.ssm_v_heads == 32 && g.ssm_conv_channels == 8192 && g.ssm_value_dim == 4096,
              "Qwen3.6 GDN: 16 K groups, 32 V heads, conv 8192, inner 4096");
        check(g.n_head == 16 && g.n_head_kv == 2 && g.head_dim == 256 && !g.has_indexer() && !g.has_hyper_connections(),
              "Qwen3.6 attention: 16 Q / 2 KV x 256, no indexer, no hyper-connections");
        check(g.n_expert == 256 && k == 8 && g.n_ff == 512 && g.n_ff_shexp == 512 && g.n_vocab == 248320,
              "Qwen3.6 MoE: 256 experts top-8, FF 512, shared 512; vocab 248320");
        check(!nostroma::core::compiled_geometry_mismatch(g).empty(), "Qwen3.6 does not match the compiled kernels");
        nostroma::core::ModelGeometry f;
        const bool okf = geometry_of(fn, f, k, err);
        const nostroma::core::ModelGeometry c;
        check(okf && nostroma::core::compiled_geometry_mismatch(f).empty() && k == 10 && f.n_expert == c.n_expert &&
                  f.ssm_conv_channels == c.ssm_conv_channels && f.n_vocab == c.n_vocab && f.hc_dim() == c.hc_dim(),
              "Flash-Next's metadata gives exactly the compiled geometry");
        Dims coder = kFlashNext;
        coder.experts = 256;
        const fs::path cp = d.path / "coder.gguf";
        fixture::write(cp, metadata("qwen4exp", coder, 8), {});
        check(geometry_of(cp, f, k, err) && f.n_expert == 256 && nostroma::core::compiled_geometry_mismatch(f).empty(),
              "the Coder's 256 experts are a run-time size, not a kernel mismatch");
        // a Qwen4 file with its MTP draft block inside the file (Qwen4-35B-A3B: 41 blocks, 40 of them the trunk)
        Dims q4mtp = kFlashNext;
        q4mtp.block_count = 49;
        q4mtp.nextn = 1;
        const fs::path mtpp = d.path / "q4mtp.gguf";
        fixture::write(mtpp, metadata("qwen4exp", q4mtp, 8), {});
        nostroma::core::ModelGeometry m;
        const std::string mtperr = nostroma::read_geometry(nostroma::GgufFile(mtpp.string()), m);
        check(mtperr.empty() && m.n_layers == 48 && m.n_mtp_layers == 1,
              "a qwen4exp file with nextn_predict_layers 1 of 49 blocks reads as 48 trunk layers + 1 MTP block" +
                  (mtperr.empty() ? std::string() : ": " + mtperr));
        check(nostroma::check_architecture(nostroma::GgufFile(mtpp.string())).find("nextn_predict_layers = 1") !=
                  std::string::npos,
              "  and the engine guard refuses the in-file MTP block by name");
        Dims wrong = kQwen36;
        wrong.inner = 4000;
        const fs::path wp = d.path / "wrong.gguf";
        fixture::write(wp, metadata("qwen35moe", wrong, 8), {});
        check(!geometry_of(wp, f, k, err) && err.find("ssm.inner_size") != std::string::npos,
              "an inconsistent ssm.inner_size is refused");
    }
    {
        // the layout tables
        check(layout_error(d.path, "qwen35moe", kTiny36, 16, nullptr).empty(),
              "a complete qwen35moe file passes its layout (incl. the nextn MTP block)");
        const std::string ef = layout_error(d.path, "qwen4exp", kTinyFlash, 16, nullptr);
        check(ef.empty(), "a complete qwen4exp file passes its layout (hyper-connections, indexer)" +
                              (ef.empty() ? std::string() : ": " + ef));
        Dims tiny_mtp = kTinyFlash;
        tiny_mtp.block_count = 9;                 // 8 trunk layers + the MTP block
        tiny_mtp.nextn = 1;
        const std::string em = layout_error(d.path, "qwen4exp", tiny_mtp, 16, nullptr);
        check(em.empty(), "a qwen4exp file with an in-file MTP block passes its layout" +
                              (em.empty() ? std::string() : ": " + em));
        std::string e = layout_error(d.path, "qwen35moe", kTiny36, 16, [](std::vector<Tensor>& ts) {
            for (auto& t : ts)
                if (t.name == "blk.1.ssm_conv1d.weight") t.shape[1] += 1;
        });
        check(e.find("blk.1.ssm_conv1d.weight") != std::string::npos && e.find("wants") != std::string::npos,
              "a wrong shape is refused, naming the tensor and both shapes");
        e = layout_error(d.path, "qwen35moe", kTiny36, 16, [](std::vector<Tensor>& ts) {
            for (auto it = ts.begin(); it != ts.end(); ++it)
                if (it->name == "blk.4.nextn.eh_proj.weight") { ts.erase(it); break; }
        });
        check(e == "missing blk.4.nextn.eh_proj.weight", "a missing MTP tensor is refused");
        e = layout_error(d.path, "qwen35moe", kTiny36, 16, [](std::vector<Tensor>& ts) {
            ts.push_back({"blk.0.hc_attn_norm.weight", {64}, F32, 99});
        });
        check(e.find("blk.0.hc_attn_norm.weight") != std::string::npos && e.find("not in the") != std::string::npos,
              "a tensor the qwen35moe table does not name is refused");
        e = layout_error(d.path, "qwen4exp", kTinyFlash, 16, [](std::vector<Tensor>& ts) {
            for (auto it = ts.begin(); it != ts.end(); ++it)
                if (it->name == "blk.3.indexer.k_proj.weight") { ts.erase(it); break; }
        });
        check(e == "missing blk.3.indexer.k_proj.weight", "Flash-Next: a missing indexer tensor is refused (" + e + ")");
    }
    {
        // Nostra1 (docs/OWN_MODEL_DESIGN.md): the architecture guard, the dense geometry and its layout table
        const fs::path np = d.path / "nostra1.gguf";
        fixture::write(np, metadata("nostra1", kTinyNostra, 16), {});
        const nostroma::GgufFile nf(np.string());
        check(nostroma::model_family(nf) == nostroma::ModelFamily::Nostra1,
              "model_family: nostra1 (title Nostra1)");
        check(nostroma::check_architecture(nf).empty(), "the architecture guard accepts nostra1");
        const std::string ne = nostroma::check_engine_architecture(nf);
        check(ne.find("Nostra1") != std::string::npos && ne.find("nostra1_tiny") != std::string::npos,
              "the Flash-Next engine guard refuses Nostra1: its own shape build only");
        std::vector<Kv> nkv = metadata("nostra1", kTinyNostra, 16);
        for (auto it = nkv.begin(); it != nkv.end(); ++it)
            if (it->key == "nostra1.feed_forward_length") { nkv.erase(it); break; }
        const fs::path nmiss = d.path / "nostra1-miss.gguf";
        fixture::write(nmiss, nkv, {});
        check(nostroma::check_architecture(nostroma::GgufFile(nmiss.string())).find("feed_forward_length") !=
                  std::string::npos,
              "a nostra1 file without feed_forward_length is refused, naming the key");
        nostroma::core::ModelGeometry ng;
        int64_t nk = 0;
        std::string nerr;
        const bool nok = geometry_of(np, ng, nk, nerr);
        check(nok, "Nostra1 geometry reads" + (nok ? std::string() : ": " + nerr));
        check(ng.family == nostroma::ModelFamily::Nostra1 && ng.n_layers == 2 && ng.n_embd == 64 &&
                  ng.n_head == 2 && ng.n_head_kv == 1 && ng.head_dim == 32 && ng.n_ff == 128 && ng.n_rot == 32 &&
                  ng.context_length == 4096 && ng.rope_freq_base == 10000.0 && ng.rms_eps == 1e-6f,
              "Nostra1: dense geometry read from the nostra1.* keys (2 layers, 64 wide, 2/1 x 32, FFN 128, ctx 4096)");
        check(ng.is_dense() && ng.n_expert == 0 && ng.hc == 0 && !ng.has_indexer() && ng.qsa_interval == 1 &&
                  nostroma::core::layer_kind(ng, 0) == nostroma::core::LayerKind::Attention &&
                  nostroma::core::layer_kind(ng, 1) == nostroma::core::LayerKind::Attention,
              "Nostra1: one dense layer kind, no experts, no hyper-connections, no indexer");
        check(nostroma::core::global_tensors(ng).size() == 3 && nostroma::core::layer_tensors(ng, 0).size() == 11 &&
                  nostroma::core::layout_table_complete(ng),
              "Nostra1 layout: 3 global tensors, 11 tensors per layer, table complete");
        check(nostroma::core::compiled_geometry_mismatch(ng).find("Nostra1") != std::string::npos,
              "Nostra1 does not match the compiled Flash-Next kernels (refused by family)");
        Dims nwrong = kTinyNostra;
        nwrong.embd = 72;
        const fs::path nwp = d.path / "nostra1-wrong.gguf";
        fixture::write(nwp, metadata("nostra1", nwrong, 16), {});
        nostroma::core::ModelGeometry wg;
        const std::string nwerr = geometry_of(nwp, wg, nk, nerr) ? std::string() : nerr;
        check(!nwerr.empty() && nwerr.find("embedding_length") != std::string::npos,
              "a nostra1 file whose width is not head_count x key_length is refused");
        const std::string le = layout_error(d.path, "nostra1", kTinyNostra, 16, nullptr);
        check(le.empty(), "a complete nostra1 file passes its dense layout" + (le.empty() ? std::string() : ": " + le));
        std::string e;
        e = layout_error(d.path, "nostra1", kTinyNostra, 16, [](std::vector<Tensor>& ts) {
            for (auto& t : ts)
                if (t.name == "blk.1.attn_k.weight") t.shape[1] += 1;
        });
        check(e.find("blk.1.attn_k.weight") != std::string::npos && e.find("wants") != std::string::npos,
              "Nostra1: a wrong attn_k shape is refused, naming the tensor and both shapes");
        e = layout_error(d.path, "nostra1", kTinyNostra, 16, [](std::vector<Tensor>& ts) {
            for (auto it = ts.begin(); it != ts.end(); ++it)
                if (it->name == "blk.0.ffn_down.weight") { ts.erase(it); break; }
        });
        check(e == "missing blk.0.ffn_down.weight", "Nostra1: a missing ffn_down tensor is refused");
        e = layout_error(d.path, "nostra1", kTinyNostra, 16, [](std::vector<Tensor>& ts) {
            ts.push_back({"blk.0.ffn_gate_inp.weight", {64, 4}, F32, 99});
        });
        check(e.find("blk.0.ffn_gate_inp.weight") != std::string::npos && e.find("not in the Nostra1 layout") != std::string::npos,
              "Nostra1: a MoE tensor is refused: not in the dense layout");
    }
    std::printf(g_fail ? "FAILED (%d)\n" : "ALL PASSED\n", g_fail);
    return g_fail ? 1 : 0;
}
