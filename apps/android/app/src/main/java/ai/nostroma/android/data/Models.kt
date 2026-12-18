package ai.nostroma.android.data

data class ChatSummary(
    val id: String,
    val rev: Long,
    val title: String,
    val updatedAt: String,
    val createdAt: String,
    val pinned: Boolean = false,
    val archived: Boolean = false
)

data class ModelOption(
    val id: String,
    val name: String
)

data class LocalModel(
    val id: String,
    val name: String,
    val fileName: String,
    val url: String,
    val sizeBytes: Long,
    val summary: String
)

data class DownloadState(
    val modelId: String,
    val downloaded: Long = 0L,
    val total: Long = 0L,
    val active: Boolean = true,
    val error: String? = null
) {
    val fraction: Float
        get() = if (total > 0L) (downloaded.toFloat() / total.toFloat()).coerceIn(0f, 1f) else 0f
}

data class UiMessage(
    val id: String,
    val role: String,
    val content: String,
    val streaming: Boolean = false
)

class ApiException(val status: Int, message: String) : Exception(message)

fun formatBytes(bytes: Long): String {
    if (bytes <= 0L) return "0 MB"
    val mb = bytes / (1024.0 * 1024.0)
    if (mb >= 1024.0) return String.format("%.1f GB", mb / 1024.0)
    return String.format("%.0f MB", mb)
}
