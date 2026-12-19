package ai.nostroma.android.data

import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL

/** Small GGUF models that fit on a phone. Files come from the official Qwen, Unsloth, IBM Granite and ByteDance Seed Hugging Face repos. */
object ModelCatalog {
    val models = listOf(
        LocalModel(
            id = "qwen25-05b",
            name = "Qwen2.5 0.5B · Q4_K_M",
            fileName = "qwen2.5-0.5b-instruct-q4_k_m.gguf",
            url = "https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/main/qwen2.5-0.5b-instruct-q4_k_m.gguf",
            sizeBytes = 491400032L,
            summary = "Fast and light. Good for short answers."
        ),
        LocalModel(
            id = "qwen25-15b",
            name = "Qwen2.5 1.5B · Q4_K_M",
            fileName = "qwen2.5-1.5b-instruct-q4_k_m.gguf",
            url = "https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/qwen2.5-1.5b-instruct-q4_k_m.gguf",
            sizeBytes = 1117320736L,
            summary = "Balanced quality and speed."
        ),
        LocalModel(
            id = "qwen25-3b",
            name = "Qwen2.5 3B · Q4_K_M",
            fileName = "qwen2.5-3b-instruct-q4_k_m.gguf",
            url = "https://huggingface.co/Qwen/Qwen2.5-3B-Instruct-GGUF/resolve/main/qwen2.5-3b-instruct-q4_k_m.gguf",
            sizeBytes = 2104932768L,
            summary = "Better answers. Needs a phone with more RAM."
        ),
        LocalModel(
            id = "qwen25-coder-15b",
            name = "Qwen2.5-Coder 1.5B · Q4_K_M",
            fileName = "qwen2.5-coder-1.5b-instruct-q4_k_m.gguf",
            url = "https://huggingface.co/Qwen/Qwen2.5-Coder-1.5B-Instruct-GGUF/resolve/main/qwen2.5-coder-1.5b-instruct-q4_k_m.gguf",
            sizeBytes = 1117320768L,
            summary = "Coding model. Balanced speed and quality."
        ),
        LocalModel(
            id = "qwen25-coder-3b",
            name = "Qwen2.5-Coder 3B · Q4_K_M",
            fileName = "qwen2.5-coder-3b-instruct-q4_k_m.gguf",
            url = "https://huggingface.co/Qwen/Qwen2.5-Coder-3B-Instruct-GGUF/resolve/main/qwen2.5-coder-3b-instruct-q4_k_m.gguf",
            sizeBytes = 2104932800L,
            summary = "Coding model. Better code answers. Needs a phone with more RAM."
        ),
        LocalModel(
            id = "qwen25-coder-7b",
            name = "Qwen2.5-Coder 7B · Q4_K_M",
            fileName = "qwen2.5-coder-7b-instruct-q4_k_m.gguf",
            url = "https://huggingface.co/Qwen/Qwen2.5-Coder-7B-Instruct-GGUF/resolve/main/qwen2.5-coder-7b-instruct-q4_k_m.gguf",
            sizeBytes = 4683073536L,
            summary = "Best code quality here. Needs a phone with a lot of RAM."
        ),
        LocalModel(
            id = "qwen3-06b",
            name = "Qwen3 0.6B · Q4_K_M",
            fileName = "Qwen3-0.6B-Q4_K_M.gguf",
            url = "https://huggingface.co/unsloth/Qwen3-0.6B-GGUF/resolve/main/Qwen3-0.6B-Q4_K_M.gguf",
            sizeBytes = 396705472L,
            summary = "Very fast. Good for short answers.",
            thinking = true
        ),
        LocalModel(
            id = "qwen3-17b",
            name = "Qwen3 1.7B · Q4_K_M",
            fileName = "Qwen3-1.7B-Q4_K_M.gguf",
            url = "https://huggingface.co/unsloth/Qwen3-1.7B-GGUF/resolve/main/Qwen3-1.7B-Q4_K_M.gguf",
            sizeBytes = 1107409472L,
            summary = "Balanced quality and speed.",
            thinking = true
        ),
        LocalModel(
            id = "qwen3-4b",
            name = "Qwen3 4B · Q4_K_M",
            fileName = "Qwen3-4B-Q4_K_M.gguf",
            url = "https://huggingface.co/Qwen/Qwen3-4B-GGUF/resolve/main/Qwen3-4B-Q4_K_M.gguf",
            sizeBytes = 2497280256L,
            summary = "Better answers. Needs a phone with more RAM.",
            thinking = true
        ),
        LocalModel(
            id = "qwen3-4b-2507",
            name = "Qwen3 4B Instruct 2507 · Q4_K_M",
            fileName = "Qwen3-4B-Instruct-2507-Q4_K_M.gguf",
            url = "https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF/resolve/main/Qwen3-4B-Instruct-2507-Q4_K_M.gguf",
            sizeBytes = 2497281120L,
            summary = "Newer Qwen3 model. Good general answers and code. Needs a phone with more RAM."
        ),
        LocalModel(
            id = "granite-code-8b",
            name = "Granite Code 8B Instruct · Q4_K_M",
            fileName = "granite-8b-code-instruct.Q4_K_M.gguf",
            url = "https://huggingface.co/ibm-granite/granite-8b-code-instruct-4k-GGUF/resolve/main/granite-8b-code-instruct.Q4_K_M.gguf",
            sizeBytes = 4882857152L,
            summary = "Coding model from IBM. Uses its own IBM prompt format. Needs a phone with a lot of RAM.",
            promptFormat = LocalPromptFormat.GRANITE
        ),
        LocalModel(
            id = "seed-coder-8b",
            name = "Seed-Coder 8B Instruct · Q4_K_M",
            fileName = "Seed-Coder-8B-Instruct-Q4_K_M.gguf",
            url = "https://huggingface.co/unsloth/Seed-Coder-8B-Instruct-GGUF/resolve/main/Seed-Coder-8B-Instruct-Q4_K_M.gguf",
            sizeBytes = 5071410624L,
            summary = "Coding model from ByteDance. Uses its own Seed-Coder prompt format. Needs a phone with a lot of RAM.",
            promptFormat = LocalPromptFormat.SEED_CODER
        )
    )

    fun byId(id: String): LocalModel? = models.firstOrNull { it.id == id }
}

/** Resumable HTTP download to app-private storage (HTTP Range on .part files). */
object ModelDownloader {
    suspend fun download(
        model: LocalModel,
        dir: File,
        onProgress: (downloaded: Long, total: Long) -> Unit
    ): File {
        dir.mkdirs()
        val target = File(dir, model.fileName)
        if (target.exists() && target.length() == model.sizeBytes) {
            onProgress(target.length(), target.length())
            return target
        }
        val part = File(dir, model.fileName + ".part")
        var existing = if (part.exists()) part.length() else 0L
        if (existing > model.sizeBytes) {
            part.delete()
            existing = 0L
        }

        val connection = URL(model.url).openConnection() as HttpURLConnection
        try {
            connection.instanceFollowRedirects = true
            connection.connectTimeout = 20000
            connection.readTimeout = 60000
            connection.setRequestProperty("User-Agent", "NostromaAndroid/0.2.17")
            if (existing > 0L) connection.setRequestProperty("Range", "bytes=$existing-")

            val code = connection.responseCode
            if (code == 416) {
                // Range not satisfiable: the part is already complete or corrupt.
                if (part.length() >= model.sizeBytes) {
                    if (!part.renameTo(target)) {
                        part.copyTo(target, overwrite = true)
                        part.delete()
                    }
                    onProgress(target.length(), target.length())
                    return target
                }
                part.delete()
                throw IllegalStateException("The partial download was rejected. Try again.")
            }
            if (code !in 200..299) {
                throw IllegalStateException("Download failed: HTTP $code")
            }
            val append = code == 206 && existing > 0L
            if (!append) existing = 0L
            val lengthHeader = connection.contentLengthLong
            val total = if (lengthHeader > 0L) existing + lengthHeader else model.sizeBytes

            connection.inputStream.use { input ->
                FileOutputStream(part, append).use { output ->
                    val buffer = ByteArray(128 * 1024)
                    var written = existing
                    var lastReported = 0L
                    while (true) {
                        currentCoroutineContext().ensureActive()
                        val read = input.read(buffer)
                        if (read == -1) break
                        output.write(buffer, 0, read)
                        written += read
                        if (written - lastReported >= 512 * 1024 || written >= total) {
                            lastReported = written
                            onProgress(written, total)
                        }
                    }
                    output.fd.sync()
                    onProgress(written, total)
                }
            }
            currentCoroutineContext().ensureActive()
            if (!part.renameTo(target)) {
                part.copyTo(target, overwrite = true)
                part.delete()
            }
            return target
        } finally {
            connection.disconnect()
        }
    }
}
