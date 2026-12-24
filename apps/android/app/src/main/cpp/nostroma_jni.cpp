// JNI bridge between the Android app and the vendored llama.cpp engine (Vulkan with CPU fallback).
#include <jni.h>
#include <android/log.h>

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <exception>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

#include "llama.h"
#include "ggml-backend.h"

#define TAG "NostromaLlama"
#define LOGI(...) __android_log_print(ANDROID_LOG_INFO, TAG, __VA_ARGS__)
#define LOGE(...) __android_log_print(ANDROID_LOG_ERROR, TAG, __VA_ARGS__)

// Implemented in the vendored Vulkan backend (ggml-vulkan.cpp).
void ggml_backend_vk_shutdown();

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
    bool flash_attn = true;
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

// Set once the Vulkan device is lost or torn down. After that Vulkan stays out of this
// process, so every later load uses the CPU only.
std::atomic<bool> g_vulkan_lost{false};

// NULL-terminated empty device list. With it llama.cpp keeps the Vulkan device out of the
// model and out of the context scheduler, even though the backend is still registered.
ggml_backend_dev_t g_cpu_only_devices[] = { nullptr };

constexpr const char * kGpuLostMessage =
    "The graphics driver stopped responding. The model was unloaded to free memory. "
    "Send the message again to load it on CPU.";

llama_model_params cpu_only_model_params() {
    llama_model_params mparams = llama_model_default_params();
    mparams.n_gpu_layers = 0;
    mparams.devices = g_cpu_only_devices;
    return mparams;
}

bool engine_ready(const Engine * engine) {
    return engine && engine->model && engine->ctx && engine->vocab;
}

// The Adreno Vulkan driver on Qualcomm loses the device while it runs the fused
// flash-attention shader during long prompts and repeated rounds in the same process.
// A context on Adreno Vulkan therefore runs with flash attention turned off.
bool is_adreno_description(const std::string & description) {
    std::string lower = description;
    for (char & c : lower) {
        if (c >= 'A' && c <= 'Z') c = static_cast<char>(c - 'A' + 'a');
    }
    return lower.find("adreno") != std::string::npos || lower.find("qualcomm") != std::string::npos;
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

// llama_decode can throw C++ exceptions from the Vulkan backend (for example vk::DeviceLostError
// when the graphics driver resets). Turn them into an error code so the caller can fall back to the
// CPU instead of aborting the app.
int32_t decode_batch(Engine * engine, llama_batch batch) {
    try {
        return llama_decode(engine->ctx, batch);
    } catch (const std::exception & e) {
        LOGE("llama_decode failed with an exception: %s", e.what());
        return -1;
    } catch (...) {
        LOGE("llama_decode failed with an unknown exception");
        return -1;
    }
}

// Time spent on the prompt (prefill) and on replaying earlier generated tokens, for the speed log.
struct ReplayStats {
    int prompt_tokens = 0;
    double prompt_ms = 0;
    int history_tokens = 0;
    double history_ms = 0;
};

bool replay_context(Engine * engine, std::vector<llama_token> & prompt_tokens,
                    std::vector<llama_token> & generated_tokens, ReplayStats * stats = nullptr) {
    try {
        llama_memory_clear(llama_get_memory(engine->ctx), true);
        const int32_t n_prompt = static_cast<int32_t>(prompt_tokens.size());
        const auto prompt_start = std::chrono::steady_clock::now();
        for (int32_t offset = 0; offset < n_prompt; offset += engine->n_batch) {
            const int32_t chunk = std::min(engine->n_batch, n_prompt - offset);
            llama_batch batch = llama_batch_get_one(prompt_tokens.data() + offset, chunk);
            if (decode_batch(engine, batch) != 0) return false;
        }
        const auto history_start = std::chrono::steady_clock::now();
        for (size_t i = 0; i < generated_tokens.size(); ++i) {
            llama_batch batch = llama_batch_get_one(&generated_tokens[i], 1);
            if (decode_batch(engine, batch) != 0) return false;
        }
        const auto history_end = std::chrono::steady_clock::now();
        if (stats) {
            stats->prompt_tokens = n_prompt;
            stats->prompt_ms = std::chrono::duration<double, std::milli>(history_start - prompt_start).count();
            stats->history_tokens = static_cast<int>(generated_tokens.size());
            stats->history_ms = std::chrono::duration<double, std::milli>(history_end - history_start).count();
        }
        return true;
    } catch (const std::exception & e) {
        LOGE("prompt replay failed with an exception: %s", e.what());
        return false;
    } catch (...) {
        LOGE("prompt replay failed with an unknown exception");
        return false;
    }
}

// Frees the model and its context. A lost Vulkan device can throw from the frees, so both
// are guarded and the engine is left unloaded either way.
void release_model(Engine * engine) {
    if (engine->ctx) {
        try {
            llama_free(engine->ctx);
        } catch (const std::exception & e) {
            LOGE("failed to free the context cleanly: %s", e.what());
        } catch (...) {
            LOGE("failed to free the context cleanly");
        }
        engine->ctx = nullptr;
    }
    if (engine->model) {
        try {
            llama_model_free(engine->model);
        } catch (const std::exception & e) {
            LOGE("failed to free the model cleanly: %s", e.what());
        } catch (...) {
            LOGE("failed to free the model cleanly");
        }
        engine->model = nullptr;
    }
    engine->vocab = nullptr;
}

// Destroys the Vulkan logical device so the graphics driver releases every allocation it
// holds. After a device loss those allocations are not freed by llama_free/llama_model_free
// alone, because the Vulkan backend keeps the logical device for the whole process.
void shutdown_vulkan(bool lost) {
    if (lost) {
        g_vulkan_lost.store(true);
    }
    try {
        ggml_backend_vk_shutdown();
    } catch (const std::exception & e) {
        LOGE("failed to shut down the Vulkan device: %s", e.what());
    } catch (...) {
        LOGE("failed to shut down the Vulkan device");
    }
}

bool switch_to_cpu(Engine * engine) {
    LOGE("Vulkan inference failed, switching to CPU");
    // The logical device is gone for good: free the Vulkan model and context, destroy the
    // device to release the VRAM, and stay on the CPU for the rest of the process.
    release_model(engine);
    engine->using_gpu.store(false);
    {
        std::lock_guard<std::mutex> lock(engine->backend_mutex);
        engine->backend = "CPU";
    }
    shutdown_vulkan(true);

    llama_model * model = nullptr;
    try {
        model = llama_model_load_from_file(engine->model_path.c_str(), cpu_only_model_params());
    } catch (const std::exception & e) {
        LOGE("CPU fallback model load failed with an exception: %s", e.what());
    } catch (...) {
        LOGE("CPU fallback model load failed with an unknown exception");
    }
    if (!model) {
        LOGE("CPU fallback model load failed; the model is unloaded");
        return false;
    }

    llama_context_params cparams = llama_context_default_params();
    cparams.n_ctx = static_cast<uint32_t>(engine->n_ctx);
    cparams.n_batch = engine->n_batch;
    cparams.n_ubatch = engine->n_batch;
    cparams.n_threads = engine->n_threads;
    cparams.n_threads_batch = engine->n_threads;
    llama_context * ctx = nullptr;
    try {
        ctx = llama_init_from_model(model, cparams);
    } catch (const std::exception & e) {
        LOGE("CPU fallback context init failed with an exception: %s", e.what());
    } catch (...) {
        LOGE("CPU fallback context init failed with an unknown exception");
    }
    if (!ctx) {
        LOGE("CPU fallback context init failed; the model is unloaded");
        try {
            llama_model_free(model);
        } catch (const std::exception & e) {
            LOGE("failed to free the CPU fallback model cleanly: %s", e.what());
        } catch (...) {
            LOGE("failed to free the CPU fallback model cleanly");
        }
        return false;
    }

    engine->model = model;
    engine->ctx = ctx;
    engine->vocab = llama_model_get_vocab(model);
    engine->flash_attn = true;
    {
        std::lock_guard<std::mutex> lock(engine->backend_mutex);
        engine->backend = "CPU";
    }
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

    std::string gpu_name, gpu_description;
    if (!g_vulkan_lost.load()) {
        for (auto type : {GGML_BACKEND_DEVICE_TYPE_GPU, GGML_BACKEND_DEVICE_TYPE_IGPU}) {
            ggml_backend_dev_t dev = ggml_backend_dev_by_type(type);
            if (dev) {
                const char * name = ggml_backend_dev_name(dev);
                if (name && *name) {
                    const char * description = ggml_backend_dev_description(dev);
                    gpu_name = name;
                    gpu_description = description ? description : "";
                    break;
                }
            }
        }
    }
    const bool adreno_vulkan = is_adreno_description(gpu_description);
    LOGI("available GPU device: %s (%s)", gpu_name.empty() ? "none" : gpu_name.c_str(),
         gpu_description.empty() ? "no description" : gpu_description.c_str());

    const int32_t ctx_size = contextSize > 0 ? contextSize : 2048;
    const int32_t n_threads = threads > 0 ? threads : 4;

    bool used_gpu = false;
    bool context_failed = false;
    llama_model * model = nullptr;
    llama_context * ctx = nullptr;

    // Loads the model and its context. gpu = false uses an empty device list, so llama.cpp
    // creates no Vulkan backend for the model or for the context scheduler.
    auto load = [&](bool gpu) -> bool {
        llama_model_params mparams = gpu ? llama_model_default_params() : cpu_only_model_params();
        if (gpu) mparams.n_gpu_layers = 99;
        llama_model * loaded = nullptr;
        try {
            loaded = llama_model_load_from_file(path.c_str(), mparams);
        } catch (const std::exception & e) {
            LOGE("%s model load failed with an exception: %s", gpu ? "GPU" : "CPU", e.what());
        } catch (...) {
            LOGE("%s model load failed with an unknown exception", gpu ? "GPU" : "CPU");
        }
        if (!loaded) return false;

        llama_context_params load_cparams = llama_context_default_params();
        load_cparams.n_ctx = static_cast<uint32_t>(ctx_size);
        load_cparams.n_batch = 512;
        load_cparams.n_ubatch = 512;
        load_cparams.n_threads = n_threads;
        load_cparams.n_threads_batch = n_threads;
        if (gpu && adreno_vulkan) {
            load_cparams.flash_attn_type = LLAMA_FLASH_ATTN_TYPE_DISABLED;
            LOGI("Adreno Vulkan detected: flash attention will be disabled for the context");
        }
        llama_context * built = nullptr;
        try {
            built = llama_init_from_model(loaded, load_cparams);
        } catch (const std::exception & e) {
            LOGE("%s context init failed with an exception: %s", gpu ? "GPU" : "CPU", e.what());
        } catch (...) {
            LOGE("%s context init failed with an unknown exception", gpu ? "GPU" : "CPU");
        }
        if (!built) {
            context_failed = true;
            try {
                llama_model_free(loaded);
            } catch (const std::exception & e) {
                LOGE("failed to free the model cleanly: %s", e.what());
            } catch (...) {
                LOGE("failed to free the model cleanly");
            }
            return false;
        }
        model = loaded;
        ctx = built;
        return true;
    };

    if (!gpu_name.empty()) {
        used_gpu = load(true);
        if (!used_gpu) {
            LOGE("GPU model load failed, retrying on CPU");
            context_failed = false;
            // Release anything the failed attempt left on the graphics driver.
            shutdown_vulkan(false);
        }
    }
    if (!used_gpu && !load(false)) {
        LOGE("model load failed: %s", path.c_str());
        throw_illegal(env, context_failed ? "Could not create the model context." : "Could not load the model file.");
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
    engine->flash_attn = !(used_gpu && adreno_vulkan);
    LOGI("model ready (backend=%s, flash_attn=%s)", engine->backend.c_str(), engine->flash_attn ? "on" : "off");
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
    try {
        if (engine->ctx) llama_free(engine->ctx);
    } catch (const std::exception & e) {
        LOGE("failed to free the context cleanly: %s", e.what());
    } catch (...) {
        LOGE("failed to free the context cleanly");
    }
    try {
        if (engine->model) llama_model_free(engine->model);
    } catch (const std::exception & e) {
        LOGE("failed to free the model cleanly: %s", e.what());
    } catch (...) {
        LOGE("failed to free the model cleanly");
    }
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

    LOGI("generate start: prompt tokens=%d, ctx=%d, backend=%s", (int) got, (int) engine->n_ctx,
         engine->using_gpu.load() ? "Vulkan" : "CPU");

    std::vector<llama_token> generated;
    bool engine_unloaded = false;
    ReplayStats stats;
    bool prompt_ok = replay_context(engine, tokens, generated, &stats) &&
                     logits_valid(engine->ctx, engine->vocab);
    if (!prompt_ok && engine->using_gpu.load()) {
        LOGI("prompt processing failed on Vulkan, retrying on CPU");
        if (switch_to_cpu(engine)) {
            prompt_ok = replay_context(engine, tokens, generated, &stats) &&
                        logits_valid(engine->ctx, engine->vocab);
        } else {
            engine_unloaded = true;
        }
    }
    if (!prompt_ok) {
        LOGE("prompt inference failed%s", engine_unloaded ? " (graphics device lost, model unloaded)" : "");
        release();
        throw_illegal(env, engine_unloaded
            ? kGpuLostMessage
            : "The local model could not read the prompt.");
        return nullptr;
    }
    {
        const double prompt_s = stats.prompt_ms / 1000.0;
        LOGI("prefill: tokens=%d ms=%.0f tok_s=%.1f backend=%s flash_attn=%s", stats.prompt_tokens,
             stats.prompt_ms, prompt_s > 0 ? stats.prompt_tokens / prompt_s : 0.0,
             engine->using_gpu.load() ? "Vulkan" : "CPU", engine->flash_attn ? "on" : "off");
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
    const auto gen_start = std::chrono::steady_clock::now();
    double decode_ms = 0;
    int32_t decode_steps = 0;
    for (int32_t i = 0; i < remaining && !engine->stop.load(); ++i) {
        if (decode_failed || !logits_valid(engine->ctx, engine->vocab)) {
            decode_failed = false;
            bool recovered = false;
            if (engine->using_gpu.load()) {
                if (switch_to_cpu(engine)) {
                    recovered = replay_context(engine, tokens, generated) &&
                                logits_valid(engine->ctx, engine->vocab);
                    if (recovered) LOGI("generation continues on CPU after invalid GPU output");
                } else {
                    engine_unloaded = true;
                }
            }
            if (!recovered) {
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
            const auto decode_start = std::chrono::steady_clock::now();
            const int32_t rc = decode_batch(engine, next);
            decode_ms += std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - decode_start).count();
            if (rc != 0) {
                LOGE("decode failed (%d), retrying on CPU", rc);
                decode_failed = true;
            } else {
                ++decode_steps;
            }
        }
    }
    const double gen_ms = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - gen_start).count();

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
    {
        std::lock_guard<std::mutex> lock(engine->backend_mutex);
        const double gen_s = gen_ms / 1000.0, decode_s = decode_ms / 1000.0;
        LOGI("generate end: generated=%d tokens, gen_ms=%.0f gen_tok_s=%.1f decode_steps=%d decode_ms=%.0f decode_tok_s=%.1f backend=%s flash_attn=%s%s",
             (int) generated.size(), gen_ms, gen_s > 0 ? generated.size() / gen_s : 0.0, (int) decode_steps, decode_ms,
             decode_s > 0 ? decode_steps / decode_s : 0.0, engine->backend.c_str(), engine->flash_attn ? "on" : "off",
             failed ? " (failed)" : "");
    }
    release();
    if (failed) {
        throw_illegal(env, engine_unloaded
            ? kGpuLostMessage
            : "The local model could not generate a valid answer.");
        return nullptr;
    }
    return utf8_to_jstring(env, output);
}
