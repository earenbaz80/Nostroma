package ai.nostroma.android.data

import android.app.ActivityManager
import android.content.Context
import android.os.Build
import android.os.StatFs
import java.io.File

data class DeviceSnapshot(
    val totalRamBytes: Long,
    val availRamBytes: Long,
    val totalStorageBytes: Long,
    val freeStorageBytes: Long,
    val modelsBytes: Long,
    val modelFiles: Int,
    val cpuCores: Int,
    val gpuLoadPercent: Float?,
    val gpuClockMhz: Int?,
    val gpuModel: String?,
    val androidRelease: String,
    val deviceModel: String
) {
    val usedRamBytes: Long get() = (totalRamBytes - availRamBytes).coerceAtLeast(0L)
    val usedStorageBytes: Long get() = (totalStorageBytes - freeStorageBytes).coerceAtLeast(0L)
    val ramFraction: Float
        get() = if (totalRamBytes > 0L) usedRamBytes.toFloat() / totalRamBytes.toFloat() else 0f
    val storageFraction: Float
        get() = if (totalStorageBytes > 0L) usedStorageBytes.toFloat() / totalStorageBytes.toFloat() else 0f
}

object DeviceInfo {
    private val gpuBusyPaths = listOf(
        "/sys/class/kgsl/kgsl-3d0/gpu_busy_percentage",
        "/sys/devices/platform/kgsl-3d0.0/kgsl/kgsl-3d0/gpu_busy_percentage",
        "/sys/class/drm/card0/device/gpu_busy_percent",
        "/sys/class/drm/card1/device/gpu_busy_percent"
    )

    fun modelsDir(context: Context): File =
        File(context.applicationContext.getExternalFilesDir(null) ?: context.applicationContext.filesDir, "models")
            .apply { mkdirs() }

    fun read(context: Context): DeviceSnapshot {
        val app = context.applicationContext
        val activityManager = app.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
        val memory = ActivityManager.MemoryInfo()
        activityManager?.getMemoryInfo(memory)
        val models = modelsDir(app)
        val files = models.listFiles()?.filter { it.isFile } ?: emptyList()
        val storage = runCatching { StatFs(models.path) }.getOrNull()
        val totalStorage = storage?.let { it.blockCountLong * it.blockSizeLong } ?: 0L
        val freeStorage = storage?.let { it.availableBlocksLong * it.blockSizeLong } ?: 0L
        return DeviceSnapshot(
            totalRamBytes = memory.totalMem,
            availRamBytes = memory.availMem,
            totalStorageBytes = totalStorage,
            freeStorageBytes = freeStorage,
            modelsBytes = files.sumOf { it.length() },
            modelFiles = files.count { it.name.endsWith(".gguf", ignoreCase = true) },
            cpuCores = Runtime.getRuntime().availableProcessors(),
            gpuLoadPercent = readGpuLoad(),
            gpuClockMhz = readText("/sys/class/kgsl/kgsl-3d0/clock_mhz")?.toIntOrNull(),
            gpuModel = readText("/sys/class/kgsl/kgsl-3d0/gpu_model"),
            androidRelease = Build.VERSION.RELEASE ?: "–",
            deviceModel = Build.MODEL ?: "–"
        )
    }

    private fun readText(path: String): String? =
        runCatching { File(path).takeIf { it.canRead() }?.readText()?.trim() }
            .getOrNull()
            ?.takeIf { it.isNotEmpty() }

    private fun readGpuLoad(): Float? {
        for (path in gpuBusyPaths) {
            val raw = readText(path) ?: continue
            val value = raw.substringBefore('%').trim().toFloatOrNull() ?: continue
            return value.coerceIn(0f, 100f)
        }
        val parts = readText("/sys/class/kgsl/kgsl-3d0/gpubusy")?.split(Regex("\\s+"))
        if (parts != null && parts.size >= 2) {
            val busy = parts[0].toLongOrNull() ?: return null
            val total = parts[1].toLongOrNull() ?: return null
            if (total > 0L) return (busy.toFloat() / total.toFloat() * 100f).coerceIn(0f, 100f)
        }
        return null
    }
}
