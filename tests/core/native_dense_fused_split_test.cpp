// tests/core/native_dense_fused_split_test.cpp - a pack with attn_qkv_gate split into attn_qkv + attn_gate:
// NativeDense::load must serve both parts from the fused GGUF tensor, with the right row ranges and bytes.
//
// The pack's index alone proving the rows is not enough: this drives the loader the engine uses.  The synthetic
// GGUF carries one blk.0.attn_qkv_gate.weight [256, 12] Q8_0; the canonical table carries attn_qkv [256, 8] and
// attn_gate [256, 4], the shapes the splitter writes.  load() must attach native_data to both refs; the bytes
// copied back from the device must equal the fused tensor's first 8 rows and last 4 rows, in order.
// Needs a CUDA device for the arena (exits 77 without one).
#include "gguf_fixture.hpp"

#include "nostroma/core/geometry.hpp"
#include "nostroma/core/native_dense.hpp"
#include "nostroma/core/weights.hpp"

#include <cuda_runtime.h>

#include <chrono>
#include <cstdio>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <set>
#include <string>
#include <vector>

namespace fs = std::filesystem;
using nostroma::core::NativeDense;
using nostroma::core::WeightTable;

namespace {
int g_fail = 0;
void check(bool ok, const std::string& what) {
    std::printf("  %-96s %s\n", what.c_str(), ok ? "ok" : "FAIL");
    if (!ok) ++g_fail;
}

struct TempDir {
    fs::path path;
    TempDir() {
        path = fs::temp_directory_path() /
               ("nostroma-dense-fused-test-" + std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()));
        fs::create_directories(path);
    }
    ~TempDir() {
        std::error_code ignored;
        fs::remove_all(path, ignored);
    }
};

// kept small: the loader never compares these to the compiled geometry, only the metadata must match it
constexpr uint64_t NE0 = 256, QKV_ROWS = 8, GATE_ROWS = 4, FUSED_ROWS = QKV_ROWS + GATE_ROWS;
constexpr uint64_t ROW_BYTES = NE0 / 32 * 34;                 // Q8_0: 8 blocks of 34 B
constexpr uint64_t PART_BYTES = ROW_BYTES * QKV_ROWS;         // the qkv part's device copy
constexpr uint64_t GATE_BYTES = ROW_BYTES * GATE_ROWS;
constexpr uint8_t FUSED_SEED = 7;

// qwen4exp metadata from the geometry this build compiled, so the test runs in a shape build (q4_lite) too
std::vector<fixture::Kv> arch_keys() {
    const auto& g = nostroma::core::kCompiledGeometry;
    auto key = [](const char* k) { return std::string("qwen4exp.") + k; };
    std::vector<fixture::Kv> kv = {
        fixture::str("general.architecture", "qwen4exp"),
        fixture::u32(key("block_count"), (uint64_t) (g.n_layers + g.n_mtp_layers)),
        fixture::u32(key("embedding_length"), (uint64_t) g.n_embd),
        fixture::u32(key("expert_count"), (uint64_t) g.n_expert),
        fixture::u32(key("expert_used_count"), (uint64_t) g.n_expert_used),
        fixture::u32(key("expert_feed_forward_length"), (uint64_t) g.n_ff),
        fixture::u32(key("expert_shared_feed_forward_length"), (uint64_t) g.n_ff_shexp),
        fixture::u32(key("attention.head_count"), (uint64_t) g.n_head),
        fixture::u32(key("attention.head_count_kv"), (uint64_t) g.n_head_kv),
        fixture::u32(key("attention.key_length"), (uint64_t) g.head_dim),
        fixture::u32(key("attention.value_length"), (uint64_t) g.head_dim),
        fixture::u32(key("rope.dimension_count"), (uint64_t) g.n_rot),
        fixture::u32(key("full_attention_interval"), (uint64_t) g.qsa_interval),
        fixture::u32(key("ssm.state_size"), (uint64_t) g.ssm_state_size),
        fixture::u32(key("ssm.group_count"), (uint64_t) g.ssm_k_heads),
        fixture::u32(key("ssm.time_step_rank"), (uint64_t) g.ssm_v_heads),
        fixture::u32(key("ssm.conv_kernel"), (uint64_t) g.ssm_d_conv),
        fixture::u32(key("ssm.inner_size"), (uint64_t) g.ssm_value_dim),
        fixture::u32(key("hyper_connection.count"), (uint64_t) g.hc),
        fixture::u32(key("hyper_connection.low_rank"), (uint64_t) g.hc_lr),
        fixture::u32(key("attention.indexer.head_count"), (uint64_t) g.idx_q_heads),
        fixture::u32(key("attention.indexer.key_length"), (uint64_t) g.idx_key_dim),
        fixture::u32(key("attention.indexer.top_k"), (uint64_t) g.idx_top_k),
        fixture::f32(key("attention.layer_norm_rms_epsilon"), (float) g.rms_eps),
    };
    if (g.n_mtp_layers > 0) kv.push_back(fixture::u32(key("nextn_predict_layers"), (uint64_t) g.n_mtp_layers));
    return kv;
}

// the shape-only rows iq_pack writes for a projection the GGUF serves natively
void write_pack(const fs::path& dir) {
    fs::create_directories(dir);
    std::string idx = "# align 64 pool 16 tensors 2\n";
    idx += "blk.0.attn_qkv.weight 0 0 0 0 0 0 256 8 8 0 32 0 0 0 0 0 0 0\n";
    idx += "blk.0.attn_gate.weight 0 0 0 0 0 0 256 4 8 0 32 0 0 0 0 0 0 0\n";
    std::ofstream(dir / "index.txt", std::ios::binary) << idx;
    const char empty[16] = {};
    std::ofstream(dir / "dense.bin", std::ios::binary).write(empty, sizeof empty);
}

// the part's bytes as NativeDense uploaded them, compared with the fused tensor's rows [first, first + rows)
bool part_matches(const nostroma::core::WeightRef& ref, uint64_t first_rows, uint64_t rows, const char* what) {
    if (ref.native_data == nullptr) {
        std::printf("  %s: native_data is null\n", what);
        return false;
    }
    if (ref.native_type != 8) {
        std::printf("  %s: native_type is %d, not Q8_0 (8)\n", what, ref.native_type);
        return false;
    }
    const uint64_t bytes = ROW_BYTES * rows;
    if (ref.ne0 != (int64_t) NE0 || ref.ne1 != (int64_t) rows) {
        std::printf("  %s: shape is %lld x %lld, not 256 x %llu\n", what, (long long) ref.ne0, (long long) ref.ne1,
                    (unsigned long long) rows);
        return false;
    }
    std::vector<uint8_t> got((size_t) bytes);
    if (cudaMemcpy(got.data(), ref.native_data, bytes, cudaMemcpyDeviceToHost) != cudaSuccess) {
        std::printf("  %s: cudaMemcpy from native_data failed\n", what);
        return false;
    }
    for (uint64_t i = 0; i < bytes; ++i) {
        const uint8_t want = fixture::pattern(FUSED_SEED, first_rows * ROW_BYTES + i);
        if (got[(size_t) i] != want) {
            std::printf("  %s: byte %llu is 0x%02x, the fused tensor's is 0x%02x\n", what, (unsigned long long) i,
                        got[(size_t) i], want);
            return false;
        }
    }
    return true;
}
}  // namespace

int main() {
    int devices = 0;
    if (cudaGetDeviceCount(&devices) != cudaSuccess || devices == 0) {
        std::printf("native_dense_fused_split_test: no CUDA device, skipped\n");
        return 77;
    }
    TempDir tmp;
    const fs::path pack = tmp.path / "pack";
    write_pack(pack);
    const fs::path shard = tmp.path / "fused.gguf";
    fixture::write(shard.string(), arch_keys(),
                   {{"blk.0.attn_qkv_gate.weight", {NE0, FUSED_ROWS}, 8, FUSED_SEED}});

    const std::vector<std::string> shards{shard.string()};
    std::string err;
    std::printf("1. served_names marks both parts of the fused tensor as served\n");
    std::set<std::string> served;
    check(NativeDense::served_names(shards, true, served, err), "served_names: " + (err.empty() ? "ok" : err));
    check(served.count("blk.0.attn_qkv.weight") == 1, "blk.0.attn_qkv.weight is served natively");
    check(served.count("blk.0.attn_gate.weight") == 1, "blk.0.attn_gate.weight is served natively");

    std::printf("2. the canonical pack rows are skipped, so the loader is the only source for both parts\n");
    uint64_t pool = 0;
    check(WeightTable::pool_bytes(pack.string(), pool, err, &served), "pool_bytes: " + err);
    void* arena = nullptr;
    if (cudaMalloc(&arena, pool ? pool : 256) != cudaSuccess) {
        std::printf("native_dense_fused_split_test: cudaMalloc failed\n");
        return 1;
    }
    WeightTable table;
    check(table.load(pack.string(), arena, pool ? pool : 256, err, &served), "WeightTable::load: " + err);

    std::printf("3. load attaches attn_qkv and attn_gate from the fused tensor's row ranges\n");
    NativeDense dense;
    check(dense.load(shards, table, err, true), "NativeDense::load: " + err);
    const auto* qkv = table.find("blk.0.attn_qkv.weight");
    const auto* gate = table.find("blk.0.attn_gate.weight");
    check(qkv != nullptr, "blk.0.attn_qkv.weight is in the canonical table");
    check(gate != nullptr, "blk.0.attn_gate.weight is in the canonical table");
    if (qkv != nullptr && gate != nullptr) {
        check(part_matches(*qkv, 0, QKV_ROWS, "attn_qkv"), "attn_qkv holds the fused rows 0..7, byte for byte");
        check(part_matches(*gate, QKV_ROWS, GATE_ROWS, "attn_gate"),
              "attn_gate holds the fused rows 8..11, byte for byte");
        check(qkv->native_q8_1 != nullptr && gate->native_q8_1 != nullptr,
              "both parts have the Q8_1 scratch the native GEMV needs");
    }

    std::printf("4. the layer-split price counts both parts, as load does\n");
    uint64_t priced = 0;
    err.clear();
    check(NativeDense::weight_bytes_for(shards, table, true, 0, 1, priced, err), "weight_bytes_for: " + err);
    check(priced == PART_BYTES + GATE_BYTES,
          "price is qkv + gate (" + std::to_string(priced) + " / " + std::to_string(PART_BYTES + GATE_BYTES) + ")");
    check(dense.weight_bytes() == PART_BYTES + GATE_BYTES,
          "weight_bytes() is qkv + gate (" + std::to_string(dense.weight_bytes()) + ")");

    dense.release();
    cudaFree(arena);
    std::printf(g_fail ? "native_dense_fused_split_test: %d FAILED\n" : "native_dense_fused_split_test: all passed\n",
                g_fail);
    return g_fail ? 1 : 0;
}
