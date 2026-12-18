package ai.nostroma.android.local

/** JNI wrapper over the vendored llama.cpp engine (Vulkan with CPU fallback). */
class LocalEngine {
    @Volatile
    private var handle: Long = 0L

    val isLoaded: Boolean
        get() {
            val current = handle
            return current != 0L && nativeReady(current)
        }

    @Synchronized
    fun load(modelPath: String, contextSize: Int = 4096, threads: Int = 4) {
        close()
        val next = nativeInit(modelPath, contextSize, threads)
        if (next == 0L) throw IllegalStateException("Could not load the model.")
        handle = next
    }

    @Synchronized
    fun close() {
        val current = handle
        handle = 0L
        if (current != 0L) nativeFree(current)
    }

    /** Blocks the calling thread and calls [sink] for each decoded text piece. */
    fun generate(
        prompt: String,
        maxTokens: Int,
        temperature: Float,
        topP: Float,
        sink: TokenSink
    ): String {
        val current = handle
        if (current == 0L) throw IllegalStateException("No model is loaded.")
        return nativeGenerate(current, prompt, maxTokens, temperature, topP, sink)
    }

    fun stop() {
        val current = handle
        if (current != 0L) nativeStop(current)
    }

    fun backendInfo(): String {
        val current = handle
        return if (current != 0L) nativeBackendInfo(current) else "CPU"
    }

    private external fun nativeInit(path: String, contextSize: Int, threads: Int): Long
    private external fun nativeFree(handle: Long)
    private external fun nativeReady(handle: Long): Boolean
    private external fun nativeStop(handle: Long)
    private external fun nativeBackendInfo(handle: Long): String
    private external fun nativeGenerate(
        handle: Long,
        prompt: String,
        maxTokens: Int,
        temperature: Float,
        topP: Float,
        sink: TokenSink
    ): String

    fun interface TokenSink {
        fun onToken(piece: String)
    }

    companion object {
        init {
            System.loadLibrary("nostroma_jni")
        }
    }
}
