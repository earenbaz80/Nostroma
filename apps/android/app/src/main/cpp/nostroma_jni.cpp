// JNI bridge between the Android app and the vendored llama.cpp engine (Vulkan with CPU fallback).
#include <jni.h>
#include <android/log.h>

#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

#include "llama.h"
#include "ggml-backend.h"

#define TAG "NostromaLlama"
#define LOGI(...) __android_log_print(ANDROID_LOG_INFO, TAG, __VA_ARGS__)
#define LOGE(...) __android_log_print(ANDROID_LOG_ERROR, TAG, __VA_ARGS__)

namespace {

struct Engine {
    llama_model * model = nullptr;
    llama_context * ctx = nullptr;
    const llama_vocab * vocab = nullptr;
    int32_t n_ctx = 0;
    int32_t n_batch = 512;
    int32_t n_threads = 4;
    std::string model_path;
    std::mutex backend_mutex;
    std::string backend = "CPU";
    std::atomic<bool> using_gpu{false};
    std::atomic<bool> stop{false};
    std::atomic<bool> busy{false};
};

std::once_flag g_backend_once;

void log_callback(ggml_log_level level, const char * text, void * /*user_data*/) {
    if (!text || !*text) return;
    int prio = ANDROID_LOG_DEBUG;
    if (level == GGML_LOG_LEVEL_ERROR) prio = ANDROID_LOG_ERROR;
    else if (level == GGML_LOG_LEVEL_WARN) prio = ANDROID_LOG_WARN;
    else if (level == GGML_LOG_LEVEL_INFO) prio = ANDROID_LOG_INFO;
    __android_log_print(prio, TAG, "%s", text);
}

void ensure_backend() {
    std::call_once(g_backend_once, []() {
        llama_log_set(log_callback, nullptr);
        llama_backend_init();
    });
}

bool engine_ready(const Engine * engine) {
    return engine && engine->model && engine->ctx && engine->vocab;
}

bool logits_valid(llama_context * ctx, const llama_vocab * vocab) {
    const float * logits = llama_get_logits_ith(ctx, -1);
    if (!logits) return false;
    const int n_vocab = llama_vocab_n_tokens(vocab);
    if (n_vocab <= 0) return false;
    for (int i = 0; i < n_vocab; ++i) {
        if (!std::isfinite(logits[i])) return false;
    }
    return true;
}

bool replay_context(Engine * engine, std::vector<llama_token> & prompt_tokens,
                    std::vector<llama_token> & generated_tokens) {
    llama_memory_clear(llama_get_memory(engine->ctx), true);
    const int32_t n_prompt = static_cast<int32_t>(prompt_tokens.size());
    for (int32_t offset = 0; offset < n_prompt; offset += engine->n_batch) {
        const int32_t chunk = std::min(engine->n_batch, n_prompt - offset);
        llama_batch batch = llama_batch_get_one(prompt_tokens.data() + offset, chunk);
        if (llama_decode(engine->ctx, batch) != 0) return false;
    }
    for (size_t i = 0; i < generated_tokens.size(); ++i) {
        llama_batch batch = llama_batch_get_one(&generated_tokens[i], 1);
        if (llama_decode(engine->ctx, batch) != 0) return false;
    }
    return true;
}

bool switch_to_cpu(Engine * engine) {
    LOGE("Vulkan inference failed, switching to CPU");
    if (engine->ctx) llama_free(engine->ctx);
    if (engine->model) llama_model_free(engine->model);
    engine->ctx = nullptr;
    engine->model = nullptr;
    engine->vocab = nullptr;
    engine->using_gpu.store(false);
    {
        std::lock_guard<std::mutex> lock(engine->backend_mutex);
        engine->backend = "CPU";
    }

    llama_model_params mparams = llama_model_default_params();
    mparams.n_gpu_layers = 0;
    llama_model * model = llama_model_load_from_file(engine->model_path.c_str(), mparams);
    if (!model) {
        LOGE("CPU fallback model load failed; reload is required");
        return false;
    }

    llama_context_params cparams = llama_context_default_params();
    cparams.n_ctx = static_cast<uint32_t>(engine->n_ctx);
    cparams.n_batch = engine->n_batch;
    cparams.n_ubatch = engine->n_batch;
    cparams.n_threads = engine->n_threads;
    cparams.n_threads_batch = engine->n_threads;
    llama_context * ctx = llama_init_from_model(model, cparams);
    if (!ctx) {
        LOGE("CPU fallback context init failed; reload is required");
        llama_model_free(model);
        return false;
    }

    engine->model = model;
    engine->ctx = ctx;
    engine->vocab = llama_model_get_vocab(model);
    LOGI("model switched to CPU backend");
    return true;
}

std::string jstring_to_utf8(JNIEnv * env, jstring value) {
    if (!value) return {};
    const jsize len = env->GetStringLength(value);
    const jchar * chars = env->GetStringChars(value, nullptr);
    if (!chars) return {};
    std::string out;
    out.reserve(static_cast<size_t>(len));
    for (jsize i = 0; i < len; ++i) {
        uint32_t cp = chars[i];
        if (cp >= 0xD800 && cp <= 0xDBFF && i + 1 < len) {
            const uint32_t lo = chars[i + 1];
            if (lo >= 0xDC00 && lo <= 0xDFFF) {
                cp = 0x10000 + ((cp - 0xD800) << 10) + (lo - 0xDC00);
                ++i;
            }
        }
        if (cp < 0x80) {
            out.push_back(static_cast<char>(cp));
        } else if (cp < 0x800) {
            out.push_back(static_cast<char>(0xC0 | (cp >> 6)));
            out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
        } else if (cp < 0x10000) {
            out.push_back(static_cast<char>(0xE0 | (cp >> 12)));
            out.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F)));
            out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
        } else {
            out.push_back(static_cast<char>(0xF0 | (cp >> 18)));
            out.push_back(static_cast<char>(0x80 | ((cp >> 12) & 0x3F)));
            out.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F)));
            out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
        }
    }
    env->ReleaseStringChars(value, chars);
    return out;
}

std::string utf8_prefix(const std::string & text, size_t limit) {
    size_t i = 0;
    while (i < limit) {
        const unsigned char c = static_cast<unsigned char>(text[i]);
        size_t need = 1;
        if (c < 0x80) need = 1;
        else if ((c & 0xE0) == 0xC0) need = 2;
        else if ((c & 0xF0) == 0xE0) need = 3;
        else if ((c & 0xF8) == 0xF0) need = 4;
        if (i + need > limit) break;
        i += need;
    }
    return text.substr(0, i);
}

jstring utf8_to_jstring(JNIEnv * env, const std::string & text) {
    std::vector<jchar> out;
    out.reserve(text.size());
    size_t i = 0;
    const size_t n = text.size();
    while (i < n) {
        const unsigned char c = static_cast<unsigned char>(text[i]);
        uint32_t cp = 0;
        size_t need = 1;
        if (c < 0x80) {
            cp = c;
            need = 1;
        } else if ((c & 0xE0) == 0xC0) {
            cp = c & 0x1F;
            need = 2;
        } else if ((c & 0xF0) == 0xE0) {
            cp = c & 0x0F;
            need = 3;
        } else if ((c & 0xF8) == 0xF0) {
            cp = c & 0x07;
            need = 4;
        } else {
            cp = 0xFFFD;
            need = 1;
        }
        bool ok = i + need <= n;
        if (ok) {
            for (size_t k = 1; k < need; ++k) {
                const unsigned char cc = static_cast<unsigned char>(text[i + k]);
                if ((cc & 0xC0) != 0x80) { ok = false; break; }
                cp = (cp << 6) | (cc & 0x3F);
            }
        }
        if (!ok) {
            out.push_back(static_cast<jchar>(0xFFFD));
            i += 1;
            continue;
        }
        if (cp <= 0xFFFF) {
            out.push_back(static_cast<jchar>(cp));
        } else {
            cp -= 0x10000;
            out.push_back(static_cast<jchar>(0xD800 + (cp >> 10)));
            out.push_back(static_cast<jchar>(0xDC00 + (cp & 0x3FF)));
        }
        i += need;
    }
    return env->NewString(out.data(), static_cast<jsize>(out.size()));
}

void throw_illegal(JNIEnv * env, const char * message) {
    jclass cls = env->FindClass("java/lang/IllegalStateException");
    if (cls) env->ThrowNew(cls, message);
}

} // namespace

extern "C" JNIEXPORT jlong JNICALL
Java_ai_nostroma_android_local_LocalEngine_nativeInit(JNIEnv * env, jobject /*thiz*/,
                                                      jstring jpath, jint contextSize, jint threads) {
    ensure_backend();

    const std::string path = jstring_to_utf8(env, jpath);
    if (path.empty()) {
        throw_illegal(env, "Empty model path");
        return 0;
    }
    LOGI("loading model %s (ctx=%d, threads=%d)", path.c_str(), (int) contextSize, (int) threads);

    std::string gpu_name;
    for (auto type : {GGML_BACKEND_DEVICE_TYPE_GPU, GGML_BACKEND_DEVICE_TYPE_IGPU}) {
        ggml_backend_dev_t dev = ggml_backend_dev_by_type(type);
        if (dev) {
            const char * name = ggml_backend_dev_name(dev);
            if (name && *name) {
                gpu_name = name;
                break;
            }
        }
    }
    LOGI("available GPU device: %s", gpu_name.empty() ? "none" : gpu_name.c_str());

    llama_model_params mparams = llama_model_default_params();
    mparams.n_gpu_layers = gpu_name.empty() ? 0 : 99;

    bool used_gpu = !gpu_name.empty();
    llama_model * model = llama_model_load_from_file(path.c_str(), mparams);
    if (!model && used_gpu) {
        LOGE("GPU model load failed, retrying on CPU");
        mparams.n_gpu_layers = 0;
        model = llama_model_load_from_file(path.c_str(), mparams);
        used_gpu = false;
    }
    if (!model) {
        LOGE("model load failed: %s", path.c_str());
        throw_illegal(env, "Could not load the model file.");
        return 0;
    }

    const int32_t ctx_size = contextSize > 0 ? contextSize : 2048;
    const int32_t n_threads = threads > 0 ? threads : 4;

    llama_context_params cparams = llama_context_default_params();
    cparams.n_ctx = static_cast<uint32_t>(ctx_size);
    cparams.n_batch = 512;
    cparams.n_ubatch = 512;
    cparams.n_threads = n_threads;
    cparams.n_threads_batch = n_threads;
    llama_context * ctx = llama_init_from_model(model, cparams);
    if (!ctx) {
        LOGE("context init failed");
        llama_model_free(model);
        throw_illegal(env, "Could not create the model context.");
        return 0;
    }

    Engine * engine = new Engine();
    engine->model = model;
    engine->ctx = ctx;
    engine->vocab = llama_model_get_vocab(model);
    engine->n_ctx = ctx_size;
    engine->n_batch = 512;
    engine->n_threads = n_threads;
    engine->model_path = path;
    engine->using_gpu.store(used_gpu);
    engine->backend = used_gpu ? "Vulkan" : "CPU";
    LOGI("model ready (backend=%s)", engine->backend.c_str());
    return reinterpret_cast<jlong>(engine);
}

extern "C" JNIEXPORT void JNICALL
Java_ai_nostroma_android_local_LocalEngine_nativeFree(JNIEnv * /*env*/, jobject /*thiz*/, jlong handle) {
    if (handle == 0) return;
    Engine * engine = reinterpret_cast<Engine *>(handle);
    engine->stop.store(true);
    // Wait for an active generation to notice the stop flag.
    while (engine->busy.load()) {
        std::this_thread::yield();
    }
    if (engine->ctx) llama_free(engine->ctx);
    if (engine->model) llama_model_free(engine->model);
    delete engine;
}

extern "C" JNIEXPORT void JNICALL
Java_ai_nostroma_android_local_LocalEngine_nativeStop(JNIEnv * /*env*/, jobject /*thiz*/, jlong handle) {
    if (handle == 0) return;
    Engine * engine = reinterpret_cast<Engine *>(handle);
    engine->stop.store(true);
}

extern "C" JNIEXPORT jboolean JNICALL
Java_ai_nostroma_android_local_LocalEngine_nativeReady(JNIEnv * /*env*/, jobject /*thiz*/, jlong handle) {
    if (handle == 0) return JNI_FALSE;
    Engine * engine = reinterpret_cast<Engine *>(handle);
    return engine_ready(engine) ? JNI_TRUE : JNI_FALSE;
}

extern "C" JNIEXPORT jstring JNICALL
Java_ai_nostroma_android_local_LocalEngine_nativeBackendInfo(JNIEnv * env, jobject /*thiz*/, jlong handle) {
    if (handle == 0) return env->NewStringUTF("CPU");
    Engine * engine = reinterpret_cast<Engine *>(handle);
    std::string backend;
    {
        std::lock_guard<std::mutex> lock(engine->backend_mutex);
        backend = engine->backend;
    }
    return env->NewStringUTF(backend.c_str());
}

extern "C" JNIEXPORT jstring JNICALL
Java_ai_nostroma_android_local_LocalEngine_nativeGenerate(JNIEnv * env, jobject /*thiz*/, jlong handle,
                                                           jstring jprompt, jint maxTokens, jfloat temperature,
                                                           jfloat topP, jobject sink) {
    if (handle == 0) {
        throw_illegal(env, "No model is loaded.");
        return nullptr;
    }
    Engine * engine = reinterpret_cast<Engine *>(handle);
    if (!engine_ready(engine)) {
        throw_illegal(env, "The local model is not loaded. Load it again.");
        return nullptr;
    }
    bool expected = false;
    if (!engine->busy.compare_exchange_strong(expected, true)) {
        throw_illegal(env, "The local model is already answering.");
        return nullptr;
    }
    engine->stop.store(false);

    auto release = [&]() { engine->busy.store(false); };

    const std::string prompt = jstring_to_utf8(env, jprompt);
    if (prompt.empty()) {
        release();
        throw_illegal(env, "Empty prompt");
        return nullptr;
    }

    // Tokenize. The first call returns the negative number of needed tokens.
    int32_t n = -llama_tokenize(engine->vocab, prompt.data(), static_cast<int32_t>(prompt.size()),
                                nullptr, 0, true, true);
    if (n <= 0) {
        release();
        throw_illegal(env, "Could not tokenize the prompt.");
        return nullptr;
    }
    std::vector<llama_token> tokens(static_cast<size_t>(n));
    const int32_t got = llama_tokenize(engine->vocab, prompt.data(), static_cast<int32_t>(prompt.size()),
                                       tokens.data(), n, true, true);
    if (got <= 0) {
        release();
        throw_illegal(env, "Could not tokenize the prompt.");
        return nullptr;
    }
    tokens.resize(static_cast<size_t>(got));

    if (got >= engine->n_ctx) {
        release();
        throw_illegal(env, "The conversation is too long for this phone context.");
        return nullptr;
    }

    std::vector<llama_token> generated;
    bool prompt_ok = replay_context(engine, tokens, generated) &&
                     logits_valid(engine->ctx, engine->vocab);
    if (!prompt_ok && engine->using_gpu.load()) {
        prompt_ok = switch_to_cpu(engine) &&
                    replay_context(engine, tokens, generated) &&
                    logits_valid(engine->ctx, engine->vocab);
    }
    if (!prompt_ok) {
        LOGE("prompt inference failed");
        release();
        throw_illegal(env, "The local model could not read the prompt.");
        return nullptr;
    }

    llama_sampler_chain_params sparams = llama_sampler_chain_default_params();
    llama_sampler * chain = llama_sampler_chain_init(sparams);
    if (temperature <= 0.01f) {
        llama_sampler_chain_add(chain, llama_sampler_init_greedy());
    } else {
        const float p = topP > 0.01f && topP <= 1.0f ? topP : 0.9f;
        llama_sampler_chain_add(chain, llama_sampler_init_top_k(40));
        llama_sampler_chain_add(chain, llama_sampler_init_top_p(p, 1));
        llama_sampler_chain_add(chain, llama_sampler_init_temp(temperature));
        llama_sampler_chain_add(chain, llama_sampler_init_dist(0xFFFFFFFFu));
    }

    jclass sink_class = sink ? env->GetObjectClass(sink) : nullptr;
    jmethodID on_token = sink_class ? env->GetMethodID(sink_class, "onToken", "(Ljava/lang/String;)V") : nullptr;

    int32_t remaining = maxTokens > 0 ? maxTokens : 512;
    const int32_t room = engine->n_ctx - got;
    if (remaining > room) remaining = room;
    if (remaining < 1) remaining = 1;

    std::string output;
    std::string pending;
    char buf[256];

    auto emit = [&](const std::string & bytes, bool force) {
        pending += bytes;
        if (!force) {
            const std::string ready = utf8_prefix(pending, pending.size());
            pending.erase(0, ready.size());
            if (ready.empty() || !sink || !on_token) {
                if (!ready.empty()) output += ready;
                return;
            }
            output += ready;
            jstring text = utf8_to_jstring(env, ready);
            if (text) {
                env->CallVoidMethod(sink, on_token, text);
                env->DeleteLocalRef(text);
                if (env->ExceptionCheck()) {
                    env->ExceptionClear();
                    engine->stop.store(true);
                }
            }
        }
    };

    bool failed = false;
    bool decode_failed = false;
    for (int32_t i = 0; i < remaining && !engine->stop.load(); ++i) {
        if (decode_failed || !logits_valid(engine->ctx, engine->vocab)) {
            decode_failed = false;
            if (engine->using_gpu.load() && switch_to_cpu(engine) &&
                replay_context(engine, tokens, generated) &&
                logits_valid(engine->ctx, engine->vocab)) {
                LOGI("generation continues on CPU after invalid GPU output");
            } else {
                LOGE("invalid logits without usable CPU fallback");
                failed = true;
                break;
            }
        }

        llama_token token = llama_sampler_sample(chain, engine->ctx, -1);
        if (llama_vocab_is_eog(engine->vocab, token)) break;
        generated.push_back(token);

        int32_t piece_len = llama_token_to_piece(engine->vocab, token, buf, sizeof(buf), 0, false);
        if (piece_len < 0) {
            std::vector<char> big(static_cast<size_t>(-piece_len));
            piece_len = llama_token_to_piece(engine->vocab, token, big.data(),
                                             static_cast<int32_t>(big.size()), 0, false);
            if (piece_len > 0) emit(std::string(big.data(), static_cast<size_t>(piece_len)), false);
        } else if (piece_len > 0) {
            emit(std::string(buf, static_cast<size_t>(piece_len)), false);
        }

        if (i + 1 < remaining && !engine->stop.load()) {
            llama_batch next = llama_batch_get_one(&token, 1);
            const int32_t rc = llama_decode(engine->ctx, next);
            if (rc != 0) {
                LOGE("decode failed (%d), retrying on CPU", rc);
                decode_failed = true;
            }
        }
    }

    if (!failed && !pending.empty()) {
        // Flush leftover bytes as a complete string (usually nothing).
        if (sink && on_token) {
            const std::string ready = utf8_prefix(pending, pending.size());
            output += ready;
            jstring text = utf8_to_jstring(env, ready);
            if (text) {
                env->CallVoidMethod(sink, on_token, text);
                env->DeleteLocalRef(text);
                if (env->ExceptionCheck()) env->ExceptionClear();
            }
        } else {
            output += pending;
        }
    }

    llama_sampler_free(chain);
    release();
    if (failed) {
        throw_illegal(env, "The local model could not generate a valid answer.");
        return nullptr;
    }
    return utf8_to_jstring(env, output);
}
