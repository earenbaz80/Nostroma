package ai.nostroma.android.data

import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL

/** Small GGUF models that fit on a phone. Files come from the official Qwen Hugging Face repos. */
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
