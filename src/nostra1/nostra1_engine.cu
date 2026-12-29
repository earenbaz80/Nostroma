// src/nostra1/nostra1_engine.cu - the Nostra1 engine path (P3.4): GGUF load with the repository reader, the forward
// pass of docs/OWN_MODEL_DESIGN.md on CUDA with small kernels of its own, and generation from token IDs (greedy, or
// temperature sampling with a seed through include/nostroma/nostra1/sampling.hpp).
//
//   * One dense layer kind (Nostra1-Tiny: 8 layers, 512 wide, 8/2 heads x 64, SwiGLU 1408, RoPE 64, context 4096).
//   * Weights: matrices in F16, Q8_0 or Q4_0 and norms in F32, as research/train/convert.py writes them, dequantized
//     to float on load.  Other tensor types are refused by name.  Q8_0: 32-element blocks of fp16 scale + int8;
//     Q4_0: 32-element blocks of fp16 scale + 16 packed nibbles (element j low, j+16 high, value d*(q-8)).
//   * No kernel of the Qwen engine is reused: the Qwen kernels pin Qwen dimensions.  The small kernels below take
//     their sizes from the compiled geometry (nostra1_tiny.hpp) and the file's own shapes.
//   * CLI: nostroma [--native|--model FILE] --tokens a,b,c [--gen N] [--temp T] [--seed S]; T 0 (the default) is
//     greedy, T > 0 samples with seed S (default 0); the generated ids go out as one JSON line.  --version,
//     --geometry and --families work without a model, as the shape packaging needs.
//   * --serve: the stdin/stdout protocol of serve/server.py (NostromaEngine): prints INFO and `READY <ctx> stop`,
//     then reads GEN / STOP / QUIT lines and writes T <id> and DONE lines.  The prompt is read one token at a time
//     on the same forward pass as the CLI; KV state is rebuilt for each request.
#include "nostroma/nostra1/engine.hpp"
#include "nostroma/nostra1/sampling.hpp"

#include "nostroma/artifact/gguf_reader.hpp"
#include "nostroma/core/family_layout.hpp"

#include <cuda_fp16.h>
#include <cuda_runtime.h>

#include <atomic>
#include <chrono>
#include <cmath>
#include <condition_variable>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <deque>
#include <iostream>
#include <mutex>
#include <stdexcept>
#include <string>
#include <thread>
#include <vector>

#ifndef NOSTROMA_VERSION
#define NOSTROMA_VERSION "dev"
#endif

namespace nostroma::nostra1 {
namespace {

void cuda_check(cudaError_t e, const char* what) {
    if (e != cudaSuccess) throw std::runtime_error(std::string("CUDA: ") + what + ": " + cudaGetErrorString(e));
}

// ---- device kernels.  All math in float32, the same formulas as research/train/model.py.

// y = w * x * rsqrt(mean(x^2) + eps), one block per vector of length n; the same w for every vector in the grid
// (grid 1 for a full-width norm, grid n_head / n_head_kv for the per-head query / key norms).
__global__ void rmsnorm_kernel(float* y, const float* x, const float* w, int n, float eps) {
    extern __shared__ float red[];
    const float* xv = x + (size_t) blockIdx.x * n;
    float* yv = y + (size_t) blockIdx.x * n;
    float sum = 0.0f;
    for (int i = threadIdx.x; i < n; i += blockDim.x) {
        const float v = xv[i];
        sum += v * v;
    }
    red[threadIdx.x] = sum;
    __syncthreads();
    for (int off = blockDim.x >> 1; off > 0; off >>= 1) {
        if (threadIdx.x < off) red[threadIdx.x] += red[threadIdx.x + off];
        __syncthreads();
    }
    const float scale = rsqrtf(red[0] / (float) n + eps);
    for (int i = threadIdx.x; i < n; i += blockDim.x) yv[i] = w[i] * xv[i] * scale;
}

// y[r] = dot(W row r, x), W row-major [rows][cols]; one block per row.  GGUF shape [cols, rows] with dim 0 fastest
// is exactly this row-major layout.
__global__ void matvec_kernel(float* y, const float* x, const float* W, int rows, int cols) {
    extern __shared__ float red[];
    const int r = blockIdx.x;
    if (r >= rows) return;
    const float* w = W + (size_t) r * cols;
    float sum = 0.0f;
    for (int i = threadIdx.x; i < cols; i += blockDim.x) sum += w[i] * x[i];
    red[threadIdx.x] = sum;
    __syncthreads();
    for (int off = blockDim.x >> 1; off > 0; off >>= 1) {
        if (threadIdx.x < off) red[threadIdx.x] += red[threadIdx.x + off];
        __syncthreads();
    }
    if (threadIdx.x == 0) y[r] = red[0];
}

__global__ void embed_kernel(float* x, const float* table, int tok, int n) {
    for (int i = blockIdx.x * blockDim.x + threadIdx.x; i < n; i += blockDim.x * gridDim.x)
        x[i] = table[(size_t) tok * n + i];
}

__global__ void add_kernel(float* x, const float* y, int n) {
    for (int i = blockIdx.x * blockDim.x + threadIdx.x; i < n; i += blockDim.x * gridDim.x) x[i] += y[i];
}

// out[i] = silu(gate[i]) * up[i]
__global__ void swiglu_kernel(float* out, const float* gate, const float* up, int n) {
    for (int i = blockIdx.x * blockDim.x + threadIdx.x; i < n; i += blockDim.x * gridDim.x) {
        const float g = gate[i];
        out[i] = (g / (1.0f + expf(-g))) * up[i];
    }
}

// RoPE in place, rotate-half pairs (i, i + n_rot/2), only the first n_rot dims; grid = heads, block = n_rot/2.
__global__ void rope_kernel(float* x, int head_dim, int n_rot, int pos, float base) {
    const int h = blockIdx.x;
    const int i = threadIdx.x;
    const int half = n_rot / 2;
    if (i >= half) return;
    const float freq = 1.0f / powf(base, (float) (2 * i) / (float) n_rot);
    const float ang = (float) pos * freq;
    const float c = cosf(ang), s = sinf(ang);
    float* v = x + (size_t) h * head_dim;
    const float x1 = v[i], x2 = v[i + half];
    v[i] = x1 * c - x2 * s;
    v[i + half] = x1 * s + x2 * c;
}

// cache[h][pos][:] = v[h][:]
__global__ void kv_write_kernel(float* cache, const float* v, int head_dim, int pos, int ctx) {
    const int h = blockIdx.x;
    if ((int) threadIdx.x >= head_dim) return;
    cache[((size_t) h * ctx + pos) * head_dim + threadIdx.x] = v[(size_t) h * head_dim + threadIdx.x];
}

// Causal grouped-query attention for one query position: grid = n_head blocks, blockDim = head_dim threads.
// Shared: probs[seq] (context cells) + red[head_dim].  Causal: keys 0..pos only.
__global__ void gqa_attn_kernel(float* out, const float* q, const float* kcache, const float* vcache, int n_head,
                                int n_head_kv, int head_dim, int pos, int ctx, int max_seq) {
    extern __shared__ float smem[];
    float* probs = smem;              // up to max_seq scores
    float* red = smem + max_seq;      // blockDim scratch
    const int h = blockIdx.x;
    const int d = threadIdx.x;
    const int rep = n_head / n_head_kv;
    const int kv = h / rep;
    const int seq = pos + 1;
    const float* kk = kcache + (size_t) kv * ctx * head_dim;
    const float* vv = vcache + (size_t) kv * ctx * head_dim;
    const float* qh = q + (size_t) h * head_dim;
    const float scale = rsqrtf((float) head_dim);
    for (int j = 0; j < seq; ++j) {
        const float* kj = kk + (size_t) j * head_dim;
        if (d < head_dim) red[d] = qh[d] * kj[d];
        __syncthreads();
        if (d == 0) {
            float s = 0.0f;
            for (int i = 0; i < head_dim; ++i) s += red[i];
            probs[j] = s * scale;
        }
        __syncthreads();
    }
    if (d == 0) {
        float mx = probs[0];
        for (int j = 1; j < seq; ++j) mx = fmaxf(mx, probs[j]);
        float sum = 0.0f;
        for (int j = 0; j < seq; ++j) {
            probs[j] = expf(probs[j] - mx);
            sum += probs[j];
        }
        const float inv = 1.0f / sum;
        for (int j = 0; j < seq; ++j) probs[j] *= inv;
    }
    __syncthreads();
    if (d < head_dim) {
        float acc = 0.0f;
        for (int j = 0; j < seq; ++j) acc += probs[j] * vv[(size_t) j * head_dim + d];
        out[(size_t) h * head_dim + d] = acc;
    }
}

// ---- weights on the device

struct Weight {
    float* d = nullptr;
    size_t n = 0;
};

struct LayerW {
    Weight attn_norm, post_attn_norm, wq, wk, wv, wo, q_norm, k_norm, gate, up, down;
};

class Engine {
public:
    int N = 0, NL = 0, NH = 0, NKV = 0, HD = 0, FF = 0, NROT = 0, CTX = 0, VOCAB = 0;
    float eps = 0.0f, rope_base = 0.0f;
    std::string path;

    Weight tok, out_norm, out_head;
    std::vector<LayerW> layers;

    float *kcache = nullptr, *vcache = nullptr;
    float *d_x = nullptr, *d_h = nullptr, *d_q = nullptr, *d_k = nullptr, *d_v = nullptr, *d_attn = nullptr;
    float *d_proj = nullptr, *d_gate = nullptr, *d_up = nullptr, *d_mlp = nullptr, *d_logits = nullptr;
    std::vector<float> logits_host;

    ~Engine() { release(); }

    void load(const std::string& model_path) {
        path = model_path;
        const nostroma::GgufModel m = nostroma::GgufModel::open(model_path);
        core::ModelGeometry g;
        int64_t top_k = 0;
        std::string err;
        if (!core::geometry_from_gguf(m.meta(), g, top_k, err)) throw std::runtime_error(err);
        const std::string mismatch = core::compiled_geometry_mismatch(g);
        if (!mismatch.empty()) throw std::runtime_error(mismatch);
        if (!core::check_gguf_layout(m, g, err))
            throw std::runtime_error("GGUF layout: " + err);
        const core::ModelGeometry& c = core::kCompiledGeometry;
        N = (int) c.n_embd;
        NL = (int) c.n_layers;
        NH = (int) c.n_head;
        NKV = (int) c.n_head_kv;
        HD = (int) c.head_dim;
        FF = (int) c.n_ff;
        NROT = (int) c.n_rot;
        CTX = (int) c.context_length;
        VOCAB = (int) g.n_vocab;
        eps = (float) c.rms_eps;
        rope_base = (float) c.rope_freq_base;

        tok = weight(m, "token_embd.weight");
        out_norm = weight(m, "output_norm.weight");
        out_head = weight(m, "output.weight");
        layers.resize((size_t) NL);
        for (int l = 0; l < NL; ++l) {
            const std::string p = "blk." + std::to_string(l) + ".";
            LayerW& w = layers[(size_t) l];
            w.attn_norm = weight(m, p + "attn_norm.weight");
            w.post_attn_norm = weight(m, p + "post_attention_norm.weight");
            w.wq = weight(m, p + "attn_q.weight");
            w.wk = weight(m, p + "attn_k.weight");
            w.wv = weight(m, p + "attn_v.weight");
            w.wo = weight(m, p + "attn_output.weight");
            w.q_norm = weight(m, p + "attn_q_norm.weight");
            w.k_norm = weight(m, p + "attn_k_norm.weight");
            w.gate = weight(m, p + "ffn_gate.weight");
            w.up = weight(m, p + "ffn_up.weight");
            w.down = weight(m, p + "ffn_down.weight");
        }

        const size_t q_dim = (size_t) NH * HD, kv_dim = (size_t) NKV * HD;
        alloc(d_x, (size_t) N);
        alloc(d_h, (size_t) N);
        alloc(d_q, q_dim);
        alloc(d_k, kv_dim);
        alloc(d_v, kv_dim);
        alloc(d_attn, q_dim);
        alloc(d_proj, (size_t) (FF > N ? FF : N));
        alloc(d_gate, (size_t) FF);
        alloc(d_up, (size_t) FF);
        alloc(d_mlp, (size_t) FF);
        alloc(d_logits, (size_t) VOCAB);
        alloc(kcache, (size_t) NL * NKV * CTX * HD);
        alloc(vcache, (size_t) NL * NKV * CTX * HD);
        logits_host.assign((size_t) VOCAB, 0.0f);
    }

    /// One token at `pos` (0-based) through every layer; the logits of the next token land in logits_host.
    void forward(int token, int pos) {
        embed_kernel<<<1, 256>>>(d_x, tok.d, token, N);
        const size_t q_dim = (size_t) NH * HD, kv_dim = (size_t) NKV * HD;
        for (int l = 0; l < NL; ++l) {
            const LayerW& w = layers[(size_t) l];
            norm(d_h, d_x, w.attn_norm, 1, N);
            matvec(d_q, d_h, w.wq, (int) q_dim, N);
            matvec(d_k, d_h, w.wk, (int) kv_dim, N);
            matvec(d_v, d_h, w.wv, (int) kv_dim, N);
            norm(d_q, d_q, w.q_norm, NH, HD);
            norm(d_k, d_k, w.k_norm, NKV, HD);
            rope_kernel<<<NH, (unsigned) (NROT / 2)>>>(d_q, HD, NROT, pos, rope_base);
            rope_kernel<<<NKV, (unsigned) (NROT / 2)>>>(d_k, HD, NROT, pos, rope_base);
            float* kc = kcache + (size_t) l * NKV * CTX * HD;
            float* vc = vcache + (size_t) l * NKV * CTX * HD;
            kv_write_kernel<<<NKV, (unsigned) HD>>>(kc, d_k, HD, pos, CTX);
            kv_write_kernel<<<NKV, (unsigned) HD>>>(vc, d_v, HD, pos, CTX);
            gqa_attn_kernel<<<NH, (unsigned) HD, (size_t) (CTX + HD) * sizeof(float)>>>(
                d_attn, d_q, kc, vc, NH, NKV, HD, pos, CTX, CTX);
            matvec(d_proj, d_attn, w.wo, N, (int) q_dim);
            add_kernel<<<1, 256>>>(d_x, d_proj, N);
            norm(d_h, d_x, w.post_attn_norm, 1, N);
            matvec(d_gate, d_h, w.gate, FF, N);
            matvec(d_up, d_h, w.up, FF, N);
            swiglu_kernel<<<(FF + 255) / 256, 256>>>(d_mlp, d_gate, d_up, FF);
            matvec(d_proj, d_mlp, w.down, N, FF);
            add_kernel<<<1, 256>>>(d_x, d_proj, N);
        }
        norm(d_h, d_x, out_norm, 1, N);
        matvec(d_logits, d_h, out_head, VOCAB, N);
        cuda_check(cudaGetLastError(), "forward kernels");
        cuda_check(cudaMemcpy(logits_host.data(), d_logits, (size_t) VOCAB * sizeof(float), cudaMemcpyDeviceToHost),
                   "logits download");
    }

    /// The next token id from the logits of the last forward call.
    int pick(Sampler& sampler) const { return sampler.pick(logits_host.data(), VOCAB); }

private:
    void alloc(float*& p, size_t n) {
        cuda_check(cudaMalloc(&p, n * sizeof(float)), "cudaMalloc");
    }

    void release() {
        auto free_w = [](Weight& w) {
            if (w.d) cudaFree(w.d);
            w.d = nullptr;
        };
        free_w(tok);
        free_w(out_norm);
        free_w(out_head);
        for (LayerW& w : layers) {
            free_w(w.attn_norm);
            free_w(w.post_attn_norm);
            free_w(w.wq);
            free_w(w.wk);
            free_w(w.wv);
            free_w(w.wo);
            free_w(w.q_norm);
            free_w(w.k_norm);
            free_w(w.gate);
            free_w(w.up);
            free_w(w.down);
        }
        layers.clear();
        for (float* p : {kcache, vcache, d_x, d_h, d_q, d_k, d_v, d_attn, d_proj, d_gate, d_up, d_mlp, d_logits})
            if (p) cudaFree(p);
        kcache = vcache = d_x = d_h = d_q = d_k = d_v = d_attn = d_proj = d_gate = d_up = d_mlp = d_logits = nullptr;
    }

    void norm(float* y, const float* x, const Weight& w, int vectors, int n) {
        rmsnorm_kernel<<<vectors, (unsigned) (n < 256 ? n : 256), (size_t) (n < 256 ? n : 256) * sizeof(float)>>>(
            y, x, w.d, n, eps);
    }

    void matvec(float* y, const float* x, const Weight& w, int rows, int cols) {
        matvec_kernel<<<rows, 256, 256 * sizeof(float)>>>(y, x, w.d, rows, cols);
    }

    /// Reads a tensor as float32 on the device: F32 copied as is, F16 upcast, Q8_0 and Q4_0 dequantized.
    Weight weight(const nostroma::GgufModel& m, const std::string& name) {
        size_t s = 0;
        const nostroma::TensorInfo* t = m.find(name, &s);
        if (!t) throw std::runtime_error("missing tensor " + name);
        const nostroma::GgufFile& f = m.shard(s);
        const size_t n = (size_t) t->elements();
        std::vector<float> host(n);
        const uint8_t* p = f.tensor_data(*t);
        if (t->type == 0) {
            std::memcpy(host.data(), p, n * sizeof(float));
        } else if (t->type == 1) {
            for (size_t i = 0; i < n; ++i) {
                uint16_t bits = 0;
                std::memcpy(&bits, p + 2 * i, 2);
                host[i] = __half2float(__ushort_as_half(bits));
            }
        } else if (t->type == 2) {
            if (n % 32) throw std::runtime_error("tensor " + name + " is Q4_0 with " + std::to_string(n) +
                                                 " elements, not a multiple of 32");
            for (size_t b = 0; b < n / 32; ++b) {
                const uint8_t* blk = p + b * 18;
                uint16_t bits = 0;
                std::memcpy(&bits, blk, 2);
                const float d = __half2float(__ushort_as_half(bits));
                const uint8_t* qs = blk + 2;
                for (int j = 0; j < 16; ++j) {
                    host[b * 32 + j] = d * (float) ((int) (qs[j] & 0x0F) - 8);
                    host[b * 32 + j + 16] = d * (float) ((int) (qs[j] >> 4) - 8);
                }
            }
        } else if (t->type == 8) {
            if (n % 32) throw std::runtime_error("tensor " + name + " is Q8_0 with " + std::to_string(n) +
                                                 " elements, not a multiple of 32");
            for (size_t b = 0; b < n / 32; ++b) {
                const uint8_t* blk = p + b * 34;
                uint16_t bits = 0;
                std::memcpy(&bits, blk, 2);
                const float d = __half2float(__ushort_as_half(bits));
                const int8_t* q = reinterpret_cast<const int8_t*>(blk + 2);
                for (int j = 0; j < 32; ++j) host[b * 32 + j] = d * (float) q[j];
            }
        } else {
            throw std::runtime_error("tensor " + name + " is " + t->type_name() +
                                     "; the nostra1 engine reads F16, Q8_0 or Q4_0 matrices and F32 norms only");
        }
        Weight w;
        w.n = n;
        alloc(w.d, n);
        cuda_check(cudaMemcpy(w.d, host.data(), n * sizeof(float), cudaMemcpyHostToDevice), "weight upload");
        return w;
    }
};

void usage() {
    std::printf("nostroma %s - Nostra1 engine path (%s, architecture nostra1)\n"
                "  nostroma [--native|--model FILE] --tokens a,b,c [--gen N] [--temp T] [--seed S]\n"
                "  nostroma --geometry | --families | --version | --help\n"
                "  --tokens  prompt token ids (comma separated); --gen  tokens to generate (default 8);\n"
                "  --temp    temperature >= 0 (default 0: greedy); > 0 samples\n"
                "  --seed    seed of the sampler (default 0, used when --temp > 0)\n"
                "  the generated ids are printed as one JSON line\n",
                NOSTROMA_VERSION, core::kGeometryName);
}

bool parse_ids(const std::string& s, std::vector<int>& out) {
    out.clear();
    size_t i = 0;
    while (i < s.size()) {
        size_t j = s.find(',', i);
        if (j == std::string::npos) j = s.size();
        if (j == i) return false;
        const std::string part = s.substr(i, j - i);
        char* end = nullptr;
        const long v = std::strtol(part.c_str(), &end, 10);
        if (!end || *end != '\0' || v < 0) return false;
        out.push_back((int) v);
        i = (j < s.size()) ? j + 1 : j;
    }
            return !out.empty();
}

// ---- serve mode (the protocol of serve/server.py's NostromaEngine)

double now_ms() {
    using clock = std::chrono::steady_clock;
    return std::chrono::duration<double, std::milli>(clock::now().time_since_epoch()).count();
}

std::vector<std::string> split_ws(const std::string& s) {
    std::vector<std::string> out;
    size_t i = 0;
    while (i < s.size()) {
        while (i < s.size() && (s[i] == ' ' || s[i] == '\t')) ++i;
        const size_t b = i;
        while (i < s.size() && s[i] != ' ' && s[i] != '\t') ++i;
        if (i > b) out.push_back(s.substr(b, i - b));
    }
    return out;
}

struct LineQueue {
    std::mutex m;
    std::condition_variable cv;
    std::deque<std::string> q;
    bool eof = false;
    std::atomic<bool> stop{false};

    void push(std::string line) {
        if (line == "STOP") {
            stop.store(true);
            return;
        }
        {
            std::lock_guard<std::mutex> lock(m);
            q.push_back(std::move(line));
        }
        cv.notify_one();
    }

    void finish() {
        {
            std::lock_guard<std::mutex> lock(m);
            eof = true;
        }
        cv.notify_all();
    }

    bool pop(std::string& out) {
        std::unique_lock<std::mutex> lock(m);
        cv.wait(lock, [&] { return !q.empty() || eof; });
        if (q.empty()) return false;
        out = std::move(q.front());
        q.pop_front();
        return true;
    }
};

void serve_say(const char* text) {
    std::printf("%s\n", text);
    std::fflush(stdout);
}

int serve_loop(Engine& e) {
    LineQueue lines;
    std::thread reader([&lines]() {
        std::string line;
        while (std::getline(std::cin, line)) {
            while (!line.empty() && (line.back() == '\r' || line.back() == '\n')) line.pop_back();
            if (!line.empty()) lines.push(std::move(line));
        }
        lines.finish();
    });
    reader.detach();

    std::printf("INFO engine=%s architecture=nostra1 context=%d\n", NOSTROMA_VERSION, e.CTX);
    std::printf("READY %d stop\n", e.CTX);
    std::fflush(stdout);

    std::string line;
    while (lines.pop(line)) {
        const std::vector<std::string> t = split_ws(line);
        if (t.empty()) continue;
        if (t[0] == "QUIT") break;
        if (t[0] == "GEN") {
            if (t.size() < 2) {
                serve_say("ERR GEN needs max_new");
                continue;
            }
            const int max_new = std::atoi(t[1].c_str());
            SamplingParams sp;
            std::string ids_token;
            for (size_t i = 2; i < t.size(); ++i) {
                const size_t eq = t[i].find('=');
                if (eq == std::string::npos) {
                    ids_token = t[i];
                    continue;
                }
                const std::string key = t[i].substr(0, eq), value = t[i].substr(eq + 1);
                const double d = std::atof(value.c_str());
                const int iv = std::atoi(value.c_str());
                if (key == "temperature") sp.temperature = d;
                else if (key == "top_p") sp.top_p = d;
                else if (key == "top_k") sp.top_k = iv;
                else if (key == "min_p") sp.min_p = d;
                else if (key == "seed") sp.seed = (uint32_t) std::strtoll(value.c_str(), nullptr, 10);
                else if (key == "penalty_repeat") sp.repeat = d;
                else if (key == "penalty_freq") sp.freq = d;
                else if (key == "penalty_present") sp.present = d;
                else if (key == "penalty_last_n") sp.last_n = iv;
                // any other key is skipped, as the Qwen engine skips keys it does not know
            }
            std::vector<int> ids;
            if (ids_token.empty() || !parse_ids(ids_token, ids)) {
                serve_say("ERR GEN needs one or more comma separated token ids");
                continue;
            }
            for (int id : ids)
                if (id < 0 || id >= e.VOCAB) {
                    char msg[128];
                    std::snprintf(msg, sizeof(msg), "ERR token id %d is outside the vocabulary 0..%d", id, e.VOCAB - 1);
                    serve_say(msg);
                    ids.clear();
                    break;
                }
            if (ids.empty()) continue;
            if ((int) ids.size() >= e.CTX) {
                char msg[160];
                std::snprintf(msg, sizeof(msg), "ERR the prompt (%zu tokens) leaves no room in context_length %d",
                              ids.size(), e.CTX);
                serve_say(msg);
                continue;
            }
            lines.stop.store(false);
            int pos = 0;
            bool cancelled = false;
            const double p0 = now_ms();
            for (int id : ids) {
                if (lines.stop.exchange(false)) {
                    cancelled = true;
                    break;
                }
                e.forward(id, pos++);
            }
            const double prompt_ms = now_ms() - p0;
            std::vector<int> generated;
            const char* finish = cancelled ? "cancel" : "length";
            double decode_ms = 0.0;
            if (!cancelled) {
                Sampler sampler;
                sampler.configure(sp);
                std::vector<int> history = ids;
                const int want = std::min(max_new, e.CTX - pos);
                const double d0 = now_ms();
                for (int g = 0; g < want; ++g) {
                    if (g > 0) {
                        if (pos >= e.CTX) {
                            finish = "length";
                            break;
                        }
                        e.forward(generated.back(), pos++);
                    }
                    std::vector<float> scratch = e.logits_host;
                    const int next = sampler.pick(scratch.data(), e.VOCAB, history);
                    generated.push_back(next);
                    history.push_back(next);
                    std::printf("T %d\n", next);
                    std::fflush(stdout);
                    if (next == 1 || next == 2 || next == 3) {   // <|im_end|>, <|endoftext|>, <|pad|>
                        finish = "stop";
                        break;
                    }
                    if (lines.stop.exchange(false)) {
                        finish = "cancel";
                        break;
                    }
                    if (g + 1 >= want) {
                        finish = "length";
                        break;
                    }
                }
                decode_ms = now_ms() - d0;
            }
            std::printf("DONE %zu %zu %.1f %.1f %s 0 0 0\n", generated.size(), ids.size(), prompt_ms, decode_ms,
                        finish);
            std::fflush(stdout);
        } else if (t[0] == "VRAM") {
            serve_say("ERR the nostra1 engine has no elastic VRAM cache");
        } else if (t[0] == "SAVE" || t[0] == "RESTORE") {
            serve_say("ERR session files are not supported by the nostra1 engine");
        } else if (t[0] == "STOP") {
            continue;
        } else {
            const std::string msg = "ERR unknown command " + t[0];
            serve_say(msg.c_str());
        }
    }
    return 0;
}

}  // namespace

int run(int argc, char** argv) {
    // the switches the engine answers before any GPU or model work, like the Qwen path's main
    for (int i = 1; i < argc && i < 3; ++i) {
        if (std::strcmp(argv[i], "--version") == 0 || std::strcmp(argv[i], "-V") == 0) {
            std::printf("nostroma %s\n", NOSTROMA_VERSION);
            return 0;
        }
        if (std::strcmp(argv[i], "--geometry") == 0) {
            std::printf("%s\n", core::kGeometryName);
            return 0;
        }
        if (std::strcmp(argv[i], "--families") == 0) {
            std::printf("%s\n", model_family_arch(ModelFamily::Nostra1));
            return 0;
        }
    }
    for (int i = 1; i < argc; ++i)
        if (std::strcmp(argv[i], "--help") == 0 || std::strcmp(argv[i], "-h") == 0) {
            usage();
            return 0;
        }
    std::string model, tokens_s;
    int gen = 8;
    double temp = 0.0;
    unsigned long long seed = 0;
    bool serve = false;
    int max_context = 0;
    for (int i = 1; i < argc; ++i) {
        const char* a = argv[i];
        auto next = [&](const char* what) -> const char* {
            if (i + 1 >= argc) {
                std::fprintf(stderr, "nostroma: %s needs a value\n", what);
                std::exit(2);
            }
            return argv[++i];
        };
        if (std::strcmp(a, "--native") == 0 || std::strcmp(a, "--model") == 0 || std::strcmp(a, "--pack") == 0) {
            model = next(a);
        } else if (std::strcmp(a, "--tokens") == 0) {
            tokens_s = next(a);
        } else if (std::strcmp(a, "--gen") == 0 || std::strcmp(a, "--max-new") == 0 ||
                   std::strcmp(a, "--max-tokens") == 0) {
            gen = std::atoi(next(a));
        } else if (std::strcmp(a, "--temp") == 0 || std::strcmp(a, "--temperature") == 0) {
            const char* v = next(a);
            char* end = nullptr;
            temp = std::strtod(v, &end);
            if (end == v || !end || *end != '\0' || !(temp >= 0.0) || !std::isfinite(temp)) {
                std::fprintf(stderr, "nostroma: --temp needs a finite temperature >= 0, got %s\n", v);
                return 2;
            }
        } else if (std::strcmp(a, "--seed") == 0) {
            const char* v = next(a);
            char* end = nullptr;
            const long long s = std::strtoll(v, &end, 10);
            if (end == v || !end || *end != '\0' || v[0] == '-' || s < 0 || s > 4294967295LL) {
                std::fprintf(stderr, "nostroma: --seed needs an integer in 0..4294967295, got %s\n", v);
                return 2;
            }
            seed = (unsigned long long) s;
        } else if (std::strcmp(a, "--serve") == 0) {
            serve = true;
        } else if (std::strcmp(a, "--max-context") == 0) {
            max_context = std::atoi(next(a));
        } else if (std::strcmp(a, "--gpu") == 0) {
            (void) next(a);
        } else {
            std::fprintf(stderr, "nostroma: unknown option %s (see --help)\n", a);
            return 2;
        }
    }
    if (model.empty()) {
        std::fprintf(stderr, "nostroma: no model (--native FILE or --model FILE)\n");
        return 2;
    }
    std::vector<int> prompt;
    if (!serve && !parse_ids(tokens_s, prompt)) {
        std::fprintf(stderr, "nostroma: --tokens needs one or more comma separated non-negative ids\n");
        return 2;
    }
    if (serve && max_context != 0 && max_context != (int) core::kCompiledGeometry.context_length) {
        std::fprintf(stderr, "nostroma: --max-context %d does not match the compiled context_length %lld of %s\n",
                     max_context, (long long) core::kCompiledGeometry.context_length, core::kGeometryName);
        return 2;
    }
    try {
        // the family switch: the file's architecture decides; a non-Nostra1 file is refused with a plain message
        const nostroma::GgufModel m = nostroma::GgufModel::open(model);
        const ModelFamily fam = model_family(m.meta());
        if (fam != ModelFamily::Nostra1) {
            std::fprintf(stderr, "nostroma: this build runs Nostra1 (architecture 'nostra1') models only; the model is %s\n",
                         model_family_title(fam));
            return 1;
        }
        const std::string eng = nostroma::check_engine_architecture(m.meta());
        if (!eng.empty()) {
            std::fprintf(stderr, "nostroma: %s\n", eng.c_str());
            return 1;
        }
        const nostroma::GgufFile& meta = m.meta();
        if (const nostroma::MetaValue* v = meta.get("tokenizer.ggml.tokens"))
            if ((core::kCompiledGeometry.n_vocab != 0) && (int64_t) v->count != core::kCompiledGeometry.n_vocab) {
                std::fprintf(stderr, "nostroma: the model's vocabulary is %llu, this engine is compiled for %lld\n",
                             (unsigned long long) v->count, (long long) core::kCompiledGeometry.n_vocab);
                return 1;
            }

        cuda_check(cudaSetDevice(0), "cudaSetDevice");
        cuda_check(cudaFree(0), "CUDA init");
        Engine e;
        e.load(model);
        if (serve) return serve_loop(e);
        if ((int) prompt.size() > e.CTX) {
            std::fprintf(stderr, "nostroma: the prompt has %zu tokens, context_length is %d\n", prompt.size(), e.CTX);
            return 2;
        }
        for (int id : prompt)
            if (id < 0 || id >= e.VOCAB) {
                std::fprintf(stderr, "nostroma: token id %d is outside the vocabulary 0..%d\n", id, e.VOCAB - 1);
                return 2;
            }
        int pos = 0;
        for (int id : prompt) e.forward(id, pos++);
        Sampler sampler;
        sampler.configure(temp, (uint32_t) seed);
        std::vector<int> generated;
        for (int g = 0; g < gen; ++g) {
            const int next = e.pick(sampler);
            generated.push_back(next);
            if (g + 1 < gen) {
                if (pos >= e.CTX) {
                    std::fprintf(stderr, "nostroma: context_length %d reached after %zu generated tokens\n", e.CTX,
                                 generated.size());
                    break;
                }
                e.forward(next, pos++);
            }
        }
        std::printf("{\"architecture\":\"nostra1\",\"geometry\":\"%s\",\"prompt_tokens\":%zu,\"generated_tokens\":[",
                    core::kGeometryName, prompt.size());
        for (size_t i = 0; i < generated.size(); ++i) std::printf("%s%d", i ? "," : "", generated[i]);
        std::printf("]}\n");
        return 0;
    } catch (const std::exception& ex) {
        std::fprintf(stderr, "nostroma: %s\n", ex.what());
        return 1;
    }
}

}  // namespace nostroma::nostra1
