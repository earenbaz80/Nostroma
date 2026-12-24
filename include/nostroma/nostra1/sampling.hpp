// include/nostroma/nostra1/sampling.hpp - token sampling for the Nostra1 engine path (P3.4): greedy at temperature 0,
// temperature sampling with a std::mt19937 seed at temperature > 0, with optional top_k, top_p, min_p and repetition
// penalties (the keys serve/server.py forwards on a GEN line).  Host-only and header-only, so the engine and the
// parity test (research/train/test_engine.py) can follow the same algorithm.
//
// Sampling at temperature > 0 (no truncation: top_k 0, top_p 1, min_p 0):
//   weights[i] = exp((double(logits[i]) - max_logit) / temperature)
//   u = next 32-bit draw of std::mt19937(seed) / 2^32, in [0, 1)
//   the first token whose running sum of weights is greater than u * sum(weights); the last token if none is.
// With truncation the candidates are the top_k by weight, then min_p (weight below min_p x the largest is dropped),
// then top_p (keep while the running share of all weights is below top_p); at least one token stays.
#pragma once

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <random>
#include <vector>

namespace nostroma::nostra1 {

struct SamplingParams {
    double temperature = 0.0;   // <= 0: greedy
    double top_p = 1.0;
    double min_p = 0.0;
    int top_k = 0;              // 0: off
    uint32_t seed = 0;
    double repeat = 1.0, freq = 0.0, present = 0.0;
    int last_n = 64;            // < 0: the whole history
};

class Sampler {
public:
    /// temperature <= 0 is greedy; seed is the std::mt19937 seed used when temperature > 0.
    void configure(double temperature, uint32_t seed) {
        SamplingParams p;
        p.temperature = temperature;
        p.seed = seed;
        configure(p);
    }

    void configure(const SamplingParams& p) {
        p_ = p;
        rng_.seed(p.seed);
        weights_.clear();
        order_.clear();
        counts_.clear();
    }

    bool greedy() const { return p_.temperature <= 0.0; }

    /// The next token from a logit row, without history penalties.
    int pick(const float* logits, int n) { return pick_impl(const_cast<float*>(logits), n, nullptr); }

    /// The next token from a mutable logit row; applies the repetition/frequency/presence penalties over `history`.
    int pick(float* logits, int n, const std::vector<int>& history) { return pick_impl(logits, n, &history); }

private:
    int pick_impl(float* lg, int n, const std::vector<int>* history) {
        if (n <= 0) return 0;
        if (history && (p_.repeat != 1.0 || p_.freq != 0.0 || p_.present != 0.0)) {
            const size_t h = history->size();
            const size_t from = p_.last_n < 0 || (size_t) p_.last_n >= h ? 0 : h - (size_t) p_.last_n;
            if ((int) counts_.size() != n) counts_.assign((size_t) n, 0);
            for (size_t i = from; i < h; ++i) {
                const int id = (*history)[i];
                if (id >= 0 && id < n) ++counts_[(size_t) id];
            }
            for (int i = 0; i < n; ++i) {
                if (!counts_[(size_t) i]) continue;
                float& v = lg[i];
                if (p_.repeat != 1.0) v = v > 0 ? (float) ((double) v / p_.repeat) : (float) ((double) v * p_.repeat);
                v -= (float) ((double) counts_[(size_t) i] * p_.freq + p_.present);
                counts_[(size_t) i] = 0;
            }
        }
        if (p_.temperature <= 0.0) {
            int best = 0;
            float best_value = lg[0];
            for (int i = 1; i < n; ++i)
                if (lg[i] > best_value) {
                    best_value = lg[i];
                    best = i;
                }
            return best;
        }
        double mx = (double) lg[0];
        for (int i = 1; i < n; ++i) {
            const double v = (double) lg[i];
            if (v > mx) mx = v;
        }
        if ((int) weights_.size() != n) weights_.resize((size_t) n);
        double total = 0.0;
        for (int i = 0; i < n; ++i) {
            const double w = std::exp(((double) lg[i] - mx) / p_.temperature);
            weights_[(size_t) i] = w;
            total += w;
        }
        const double u = (double) rng_() / 4294967296.0;
        const bool truncate = (p_.top_k > 0 && p_.top_k < n) || p_.top_p < 1.0 || p_.min_p > 0.0;
        if (!truncate) {
            const double target = u * total;
            double acc = 0.0;
            for (int i = 0; i < n; ++i) {
                acc += weights_[(size_t) i];
                if (acc > target) return i;
            }
            return n - 1;
        }
        order_.resize((size_t) n);
        for (int i = 0; i < n; ++i) order_[(size_t) i] = i;
        std::stable_sort(order_.begin(), order_.end(),
                         [&](int a, int b) { return weights_[(size_t) a] > weights_[(size_t) b]; });
        const int k = p_.top_k > 0 ? std::min(p_.top_k, n) : n;
        const double max_w = weights_[(size_t) order_[0]];
        double cum = 0.0, kept = 0.0;
        int keep = 0;
        for (int j = 0; j < k; ++j) {
            const int id = order_[(size_t) j];
            const double w = weights_[(size_t) id];
            if (j > 0 && p_.min_p > 0.0 && w < p_.min_p * max_w) break;
            if (j > 0 && p_.top_p < 1.0 && cum >= p_.top_p * total) break;
            cum += w;
            kept += w;
            ++keep;
        }
        if (keep == 0) {
            keep = 1;
            kept = max_w;
        }
        const double target = u * kept;
        double acc = 0.0;
        for (int j = 0; j < keep; ++j) {
            acc += weights_[(size_t) order_[(size_t) j]];
            if (acc > target) return order_[(size_t) j];
        }
        return order_[(size_t) keep - 1];
    }

    SamplingParams p_;
    std::mt19937 rng_{0};
    std::vector<double> weights_;
    std::vector<int> order_;
    std::vector<int> counts_;
};

}  // namespace nostroma::nostra1
