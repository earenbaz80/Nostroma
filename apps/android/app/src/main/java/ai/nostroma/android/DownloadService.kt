package ai.nostroma.android

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import ai.nostroma.android.data.DownloadState
import ai.nostroma.android.data.ModelCatalog
import ai.nostroma.android.data.ModelDownloader
import ai.nostroma.android.data.formatBytes
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.io.File
import java.util.concurrent.ConcurrentHashMap

/**
 * Keeps model downloads running while the app is in the background or closed.
 * Progress is exposed through [states] so the UI follows the service.
 */
class DownloadService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val jobs = ConcurrentHashMap<String, Job>()
    private val prefs by lazy { getSharedPreferences("nostroma_downloads", MODE_PRIVATE) }
    private val modelsDir: File by lazy {
        File(getExternalFilesDir(null) ?: filesDir, "models").apply { mkdirs() }
    }
    private var lastNotifyAt = 0L

    override fun onCreate() {
        super.onCreate()
        instance = this
        createChannel()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_START -> {
                val id = intent.getStringExtra(EXTRA_ID)
                if (id != null) startDownload(id)
            }
            ACTION_CANCEL -> {
                val id = intent.getStringExtra(EXTRA_ID)
                if (id != null) cancelDownload(id)
            }
            ACTION_PAUSE_ALL -> {
                for (id in jobs.keys.toList()) cancelDownload(id)
            }
            null -> {
                // The system restarted the service: resume the downloads that were active.
                val active = prefs.getStringSet(KEY_ACTIVE, emptySet())?.toList().orEmpty()
                for (id in active) startDownload(id)
            }
        }
        if (jobs.isEmpty()) {
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
            return START_NOT_STICKY
        }
        startForegroundWithNotification()
        return START_STICKY
    }

    private fun startDownload(id: String) {
        val model = ModelCatalog.byId(id) ?: return
        if (cancelled.remove(id)) return
        if (jobs[id]?.isActive == true) return
        val part = File(modelsDir, model.fileName + ".part")
        states.update { current ->
            current + (id to DownloadState(id, part.length(), model.sizeBytes, active = true))
        }
        val job = scope.launch(start = CoroutineStart.LAZY) {
            val self = coroutineContext[Job]
            try {
                ModelDownloader.download(model, modelsDir) { done, total ->
                    states.update { current ->
                        val previous = current[id]
                        if (previous == null) current
                        else current + (id to previous.copy(downloaded = done, total = total, active = true))
                    }
                    val now = System.currentTimeMillis()
                    if (now - lastNotifyAt >= 700L) {
                        lastNotifyAt = now
                        updateNotification()
                    }
                }
                states.update { current -> if (jobs[id] === self) current - id else current }
            } catch (e: CancellationException) {
                states.update { current -> if (jobs[id] === self) current - id else current }
                throw e
            } catch (e: Exception) {
                if (jobs[id] === self) {
                    val downloaded = File(modelsDir, model.fileName + ".part").length()
                    states.update {
                        it + (id to DownloadState(
                            modelId = id,
                            downloaded = downloaded,
                            total = model.sizeBytes,
                            active = false,
                            error = e.message ?: getString(R.string.download_failed)
                        ))
                    }
                }
            } finally {
                if (self != null) jobs.remove(id, self) else jobs.remove(id)
                if (cancelled.remove(id)) {
                    File(modelsDir, model.fileName + ".part").delete()
                }
                persistActive()
                if (jobs.isEmpty()) {
                    stopForeground(STOP_FOREGROUND_REMOVE)
                    stopSelf()
                } else {
                    updateNotification()
                }
            }
        }
        jobs[id] = job
        persistActive()
        startForegroundWithNotification()
        job.start()
    }

    private fun cancelDownload(id: String) {
        val job = jobs.remove(id)
        job?.cancel()
        states.update { it - id }
        persistActive()
        if (jobs.isEmpty()) {
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
        } else {
            updateNotification()
        }
    }

    private fun persistActive() {
        prefs.edit().putStringSet(KEY_ACTIVE, jobs.keys.toSet()).apply()
    }

    private fun createChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val manager = getSystemService(NotificationManager::class.java) ?: return
        if (manager.getNotificationChannel(CHANNEL_ID) != null) return
        val channel = NotificationChannel(
            CHANNEL_ID,
            getString(R.string.download_channel),
            NotificationManager.IMPORTANCE_LOW
        ).apply {
            description = getString(R.string.download_channel_desc)
            setShowBadge(false)
        }
        manager.createNotificationChannel(channel)
    }

    private fun buildNotification(): android.app.Notification {
        val active = states.value.values.filter { it.active }
        val downloaded = active.sumOf { it.downloaded }
        val total = active.sumOf { it.total }
        val percent = if (total > 0L) ((downloaded * 100L) / total).toInt().coerceIn(0, 100) else 0
        val open = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val pause = PendingIntent.getService(
            this,
            1,
            Intent(this, DownloadService::class.java).setAction(ACTION_PAUSE_ALL),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val title = if (active.size == 1) {
            ModelCatalog.byId(active.first().modelId)?.name ?: getString(R.string.download_notification_title)
        } else {
            getString(R.string.download_notification_title)
        }
        val text = getString(
            R.string.download_notification_text,
            percent,
            formatBytes(downloaded),
            formatBytes(total)
        )
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_sys_download)
            .setContentTitle(title)
            .setContentText(text)
            .setProgress(100, percent, total <= 0L)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(open)
            .addAction(android.R.drawable.ic_media_pause, getString(R.string.pause_all), pause)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .build()
    }

    private fun startForegroundWithNotification() {
        if (states.value.values.none { it.active }) return
        val notification = buildNotification()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ServiceCompat.startForeground(
                this,
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    private fun updateNotification() {
        if (states.value.values.none { it.active }) return
        val manager = getSystemService(NotificationManager::class.java) ?: return
        manager.notify(NOTIFICATION_ID, buildNotification())
    }

    override fun onDestroy() {
        if (instance === this) instance = null
        scope.cancel()
        super.onDestroy()
    }

    companion object {
        private const val CHANNEL_ID = "model_downloads"
        private const val NOTIFICATION_ID = 4101
        private const val KEY_ACTIVE = "active"
        private const val ACTION_START = "ai.nostroma.android.action.START_DOWNLOAD"
        private const val ACTION_CANCEL = "ai.nostroma.android.action.CANCEL_DOWNLOAD"
        private const val ACTION_PAUSE_ALL = "ai.nostroma.android.action.PAUSE_ALL"
        private const val EXTRA_ID = "model_id"

        val states = MutableStateFlow<Map<String, DownloadState>>(emptyMap())
        private val cancelled = ConcurrentHashMap.newKeySet<String>()
        @Volatile
        private var instance: DownloadService? = null

        fun start(context: Context, modelId: String) {
            cancelled.remove(modelId)
            val intent = Intent(context, DownloadService::class.java)
                .setAction(ACTION_START)
                .putExtra(EXTRA_ID, modelId)
            ContextCompat.startForegroundService(context, intent)
        }

        /** Cancels the job in this process before the caller deletes the model files. */
        fun cancelNow(modelId: String) {
            cancelled.add(modelId)
            instance?.cancelDownload(modelId)
        }

        fun cancel(context: Context, modelId: String) {
            val intent = Intent(context, DownloadService::class.java)
                .setAction(ACTION_CANCEL)
                .putExtra(EXTRA_ID, modelId)
            try {
                context.startService(intent)
            } catch (_: Exception) {
                // The service is not running: nothing to cancel.
            }
        }

        fun clearState(modelId: String) {
            states.update { it - modelId }
        }
    }
}
