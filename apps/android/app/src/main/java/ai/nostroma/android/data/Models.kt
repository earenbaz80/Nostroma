package ai.nostroma.android.data

data class ChatSummary(
    val id: String,
    val rev: Long,
    val title: String,
    val updatedAt: String,
    val createdAt: String,
    val pinned: Boolean = false,
    val archived: Boolean = false,
    val workspace: String = ""
)

data class WorkspaceInfo(
    val id: String,
    val name: String,
    val path: String,
    val color: String? = null,
    val archived: Boolean = false,
    val aliases: List<String> = emptyList(),
    val local: Boolean = false
) {
    fun matches(folder: String): Boolean = path == folder || aliases.contains(folder)
}

data class ModelOption(
    val id: String,
    val name: String
)

enum class LocalPromptFormat { CHAT_ML, GRANITE, SEED_CODER }

data class LocalModel(
    val id: String,
    val name: String,
    val fileName: String,
    val url: String,
    val sizeBytes: Long,
    val summary: String,
    val imported: Boolean = false,
    val thinking: Boolean = false,
    val promptFormat: LocalPromptFormat = LocalPromptFormat.CHAT_ML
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

data class UiTool(
    val id: String,
    val name: String,
    val state: String,
    val verb: String = "",
    val target: String = "",
    val effect: String = "",
    val preview: String = "",
    val result: String = ""
) {
    val proposed: Boolean get() = state == "proposed"
}

data class UiMessage(
    val id: String,
    val role: String,
    val content: String,
    val streaming: Boolean = false,
    val tools: List<UiTool> = emptyList()
)

data class RemoteInstance(
    val id: String,
    val variantId: String,
    val name: String,
    val apiModelId: String,
    val status: String,
    val phase: String,
    val tokensUsed: Int,
    val maxTokens: Int,
    val active: Int,
    val queued: Int,
    val memoryGb: Double?
)

data class RemoteEngineInfo(
    val desktopName: String,
    val version: String,
    val serverRunning: Boolean,
    val serverStatus: String,
    val serverPort: Int?,
    val serverModelId: String?,
    val serverStartedAt: String?,
    val serverBinary: String?,
    val serverError: String?,
    val engineVersion: String?,
    val backend: String?,
    val uptimeSec: Int,
    val context: String?,
    val priority: String?,
    val dirty: Boolean,
    val accelerator: String?,
    val ramTotalGb: Double?,
    val cpuCores: Int?,
    val gpus: List<String>,
    val runtimeMode: String?,
    val runtimeFits: Boolean,
    val instances: List<RemoteInstance>
)

data class RemoteVariant(
    val id: String,
    val name: String,
    val family: String,
    val quant: String,
    val state: String,
    val installed: Boolean,
    val loaded: Boolean,
    val diskGb: Double?,
    val error: String?
)

data class RemoteModelsInfo(
    val loaded: String?,
    val defaultModel: String?,
    val mode: String?,
    val instances: List<RemoteInstance>,
    val variants: List<RemoteVariant>,
    val diskUsedGb: Double?,
    val diskFreeGb: Double?
)

data class RemoteSkill(
    val id: String,
    val name: String,
    val description: String,
    val source: String,
    val enabled: Boolean,
    val triggers: List<String>,
    val useCount: Int,
    val lastUsedAt: String?
)

data class RemoteTask(
    val id: String,
    val title: String,
    val prompt: String,
    val frequency: String,
    val at: String,
    val weekday: Int?,
    val timeZone: String,
    val mode: String,
    val enabled: Boolean,
    val archived: Boolean,
    val status: String,
    val nextRunAt: String?,
    val lastRunAt: String?,
    val finishedAt: String?,
    val output: String?,
    val error: String?,
    val attention: String?,
    val files: List<String>
)

data class RemoteWorkspace(
    val id: String,
    val name: String,
    val path: String,
    val color: String?,
    val archived: Boolean,
    val aliases: List<String> = emptyList()
)

data class RemoteRequest(
    val id: String,
    val at: String?,
    val state: String,
    val model: String?,
    val tokensIn: Int?,
    val tokensOut: Int?,
    val tps: Double?,
    val durationMs: Int?,
    val error: String?
)

data class RemoteMonitorInfo(
    val phase: String,
    val phaseLabel: String,
    val variantId: String?,
    val outputTps: Double,
    val promptTps: Double,
    val queueRunning: Int,
    val queueWaiting: Int,
    val contextUsed: Int,
    val contextMax: Int,
    val contextPct: Double,
    val totalsRequests: Int,
    val totalsTokensIn: Int,
    val totalsTokensOut: Int,
    val totalsAvgTps: Double,
    val totalsTtftMs: Int,
    val gpuLoad: Double?,
    val vramUsedGb: Double?,
    val vramTotalGb: Double?,
    val ramUsedGb: Double?,
    val ramTotalGb: Double?,
    val gpuTempC: Double?,
    val tempLimitC: Double?,
    val powerW: Double?,
    val cpuLoad: Double?,
    val cpuTempC: Double?,
    val engineRunning: Boolean,
    val engineStatus: String?,
    val engineModelId: String?,
    val requests: List<RemoteRequest>,
    val history: List<Double>
)

class ApiException(val status: Int, message: String) : Exception(message)

fun formatBytes(bytes: Long): String {
    if (bytes <= 0L) return "0 MB"
    val mb = bytes / (1024.0 * 1024.0)
    if (mb >= 1024.0) return String.format("%.1f GB", mb / 1024.0)
    return String.format("%.0f MB", mb)
}
