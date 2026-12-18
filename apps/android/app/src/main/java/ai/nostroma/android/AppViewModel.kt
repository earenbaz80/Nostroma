package ai.nostroma.android

import android.app.Application
import android.os.Handler
import android.os.Looper
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import ai.nostroma.android.data.ApiException
import ai.nostroma.android.data.ChatSummary
import ai.nostroma.android.data.DownloadState
import ai.nostroma.android.data.LocalChatStore
import ai.nostroma.android.data.LocalModel
import ai.nostroma.android.data.ModelCatalog
import ai.nostroma.android.data.ModelDownloader
import ai.nostroma.android.data.ModelOption
import ai.nostroma.android.data.RemoteClient
import ai.nostroma.android.data.RemoteEngineInfo
import ai.nostroma.android.data.RemoteMonitorInfo
import ai.nostroma.android.data.RemoteModelsInfo
import ai.nostroma.android.data.RemoteSkill
import ai.nostroma.android.data.RemoteTask
import ai.nostroma.android.data.RemoteWorkspace
import ai.nostroma.android.data.Store
import ai.nostroma.android.data.UiMessage
import ai.nostroma.android.local.LocalEngine
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.time.Instant
import java.util.UUID

enum class AppMode { REMOTE, LOCAL }

data class ActiveChat(
    val id: String,
    val title: String,
    val baseRev: Long,
    val isNew: Boolean,
    val messages: List<UiMessage>,
    val session: JSONObject
)

class AppViewModel(application: Application) : AndroidViewModel(application) {
    private val store = Store(application)
    private val remote = RemoteClient(store)
    private val localStore = LocalChatStore(application)
    private val engine = LocalEngine()
    private val mainHandler = Handler(Looper.getMainLooper())
    private val modelsDir = File(application.getExternalFilesDir(null) ?: application.filesDir, "models").apply { mkdirs() }
    private val downloadJobs = HashMap<String, Job>()

    // Pairing / remote state
    var paired by mutableStateOf(store.isPaired)
        private set
    var desktopName by mutableStateOf(store.desktopName)
        private set
    var desktopUrl by mutableStateOf(store.baseUrl)
        private set
    var desktopVersion by mutableStateOf(store.version)
        private set
    var remoteModels by mutableStateOf<List<ModelOption>>(emptyList())
        private set
    var selectedRemoteModel by mutableStateOf(store.selectedRemoteModel)
        private set

    // Shared UI state
    var mode by mutableStateOf(initialMode())
        private set
    var chats by mutableStateOf<List<ChatSummary>>(emptyList())
        private set
    var loadingChats by mutableStateOf(false)
        private set
    var activeChat by mutableStateOf<ActiveChat?>(null)
        private set
    var loadingChat by mutableStateOf(false)
        private set
    var error by mutableStateOf<String?>(null)
        private set
    var info by mutableStateOf<String?>(null)
        private set
    var generating by mutableStateOf(false)
        private set
    var modelLoading by mutableStateOf(false)
        private set
    var localLoaded by mutableStateOf(false)
        private set
    var darkTheme by mutableStateOf(store.darkTheme)
        private set
    var temperature by mutableStateOf(store.temperature)
        private set
    var topP by mutableStateOf(store.topP)
        private set
    var maxTokens by mutableStateOf(store.maxTokens)
        private set

    // Remote desktop screens
    var remoteEngine by mutableStateOf<RemoteEngineInfo?>(null)
        private set
    var remoteModelsInfo by mutableStateOf<RemoteModelsInfo?>(null)
        private set
    var remoteSkills by mutableStateOf<List<RemoteSkill>>(emptyList())
        private set
    var remoteTasks by mutableStateOf<List<RemoteTask>>(emptyList())
        private set
    var remoteWorkspaces by mutableStateOf<List<RemoteWorkspace>>(emptyList())
        private set
    var remoteMonitor by mutableStateOf<RemoteMonitorInfo?>(null)
        private set
    var remoteLoading by mutableStateOf(false)
        private set
    var remoteError by mutableStateOf<String?>(null)
        private set
    var remoteWorkingId by mutableStateOf<String?>(null)
        private set
    private var remoteActive = 0
    private var monitorActive = false

    // Local models
    var selectedLocalModel by mutableStateOf(store.selectedLocalModel)
        private set
    var downloads by mutableStateOf<Map<String, DownloadState>>(emptyMap())
        private set
    var localRevision by mutableStateOf(0)
        private set

    @Volatile
    private var loadedLocalPath: String? = null
    @Volatile
    private var userCancelled = false

    private fun initialMode(): AppMode {
        return when (store.mode) {
            "remote" -> if (store.isPaired) AppMode.REMOTE else AppMode.LOCAL
            "local" -> AppMode.LOCAL
            else -> if (store.isPaired) AppMode.REMOTE else AppMode.LOCAL
        }
    }

    init {
        loadStoredRemoteModels()
        if (selectedRemoteModel.isBlank()) normalizeRemoteModel()
        val savedLocal = selectedLocalModel
        if (savedLocal.isBlank() || !isLocalInstalled(savedLocal)) {
            val installed = ModelCatalog.models.firstOrNull { isLocalInstalled(it.id) }
            selectedLocalModel = installed?.id ?: ""
            store.selectedLocalModel = selectedLocalModel
        }
        refreshChats()
        if (mode == AppMode.REMOTE && paired) refreshRemoteModels()
    }

    private fun loadStoredRemoteModels() {
        remoteModels = jsonToModels(store.remoteModelsJson)
    }

    private fun jsonToModels(json: String): List<ModelOption> {
        val out = ArrayList<ModelOption>()
        try {
            val array = JSONArray(json)
            for (i in 0 until array.length()) {
                val item = array.optJSONObject(i) ?: continue
                val id = item.optString("id", "")
                if (id.isNotEmpty()) out.add(ModelOption(id, item.optString("name", id).ifEmpty { id }))
            }
        } catch (_: Exception) {
        }
        return out
    }

    private fun modelsToJson(models: List<ModelOption>): String {
        val array = JSONArray()
        for (model in models) {
            array.put(JSONObject().put("id", model.id).put("name", model.name))
        }
        return array.toString()
    }

    private fun normalizeRemoteModel() {
        val ids = remoteModels.map { it.id }
        if (selectedRemoteModel !in ids) {
            selectedRemoteModel = ids.firstOrNull() ?: ""
            store.selectedRemoteModel = selectedRemoteModel
        }
    }

    fun clearMessages() {
        error = null
        info = null
    }

    // ---- Remote desktop screens ----

    fun clearRemoteError() {
        remoteError = null
    }

    private fun remoteWork(id: String? = null, work: suspend () -> Unit) {
        viewModelScope.launch {
            remoteActive++
            remoteLoading = true
            remoteError = null
            if (id != null) remoteWorkingId = id
            try {
                work()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                remoteError = messageFor(e)
            } finally {
                if (id != null) remoteWorkingId = null
                remoteActive = (remoteActive - 1).coerceAtLeast(0)
                remoteLoading = remoteActive > 0
            }
        }
    }

    fun refreshRemoteEngine() {
        if (mode != AppMode.REMOTE) return
        remoteWork {
            remoteEngine = withContext(Dispatchers.IO) { remote.fetchEngine() }
        }
    }

    fun refreshRemoteModelsInfo() {
        if (mode != AppMode.REMOTE) return
        remoteWork {
            remoteModelsInfo = withContext(Dispatchers.IO) { remote.fetchRemoteModels() }
        }
    }

    fun unloadRemoteModel() {
        if (mode != AppMode.REMOTE || remoteWorkingId != null) return
        remoteWork("unload") {
            remoteModelsInfo = withContext(Dispatchers.IO) { remote.unloadRemoteModel() }
            refreshRemoteModels()
            remoteEngine = withContext(Dispatchers.IO) { remote.fetchEngine() }
        }
    }

    fun refreshRemoteSkills() {
        if (mode != AppMode.REMOTE) return
        remoteWork {
            remoteSkills = withContext(Dispatchers.IO) { remote.fetchSkills() }
        }
    }

    fun toggleRemoteSkill(skill: RemoteSkill) {
        if (mode != AppMode.REMOTE || remoteWorkingId != null) return
        remoteWork(skill.id) {
            remoteSkills = withContext(Dispatchers.IO) { remote.setSkillEnabled(skill.id, !skill.enabled) }
        }
    }

    fun refreshRemoteTasks() {
        if (mode != AppMode.REMOTE) return
        remoteWork {
            remoteTasks = withContext(Dispatchers.IO) { remote.fetchTasks() }
        }
    }

    fun remoteTaskAction(task: RemoteTask, action: String) {
        if (mode != AppMode.REMOTE || remoteWorkingId != null) return
        remoteWork(task.id) {
            val updated = withContext(Dispatchers.IO) { remote.taskAction(task.id, action) }
            if (updated != null) remoteTasks = updated else refreshRemoteTasks()
            if (action != "run") {
                // The list comes from the host; a running task updates on the next refresh.
            }
        }
    }

    fun refreshRemoteWorkspaces() {
        if (mode != AppMode.REMOTE) return
        remoteWork {
            remoteWorkspaces = withContext(Dispatchers.IO) { remote.fetchWorkspaces() }
        }
    }

    fun refreshRemoteMonitor() {
        if (mode != AppMode.REMOTE) return
        if (monitorActive) return
        monitorActive = true
        viewModelScope.launch {
            try {
                remoteMonitor = withContext(Dispatchers.IO) { remote.fetchMonitor() }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                remoteError = messageFor(e)
            } finally {
                monitorActive = false
            }
        }
    }

    fun switchMode(next: AppMode) {
        if (next == mode) return
        if (generating) stopGeneration()
        activeChat = null
        error = null
        info = null
        mode = next
        store.mode = if (next == AppMode.REMOTE) "remote" else "local"
        refreshChats()
        if (next == AppMode.REMOTE && paired) refreshRemoteModels()
    }

    fun refreshChats() {
        viewModelScope.launch {
            loadingChats = true
            try {
                val next = if (mode == AppMode.REMOTE) {
                    if (!paired) emptyList() else withContext(Dispatchers.IO) { remote.fetchChats() }
                } else {
                    withContext(Dispatchers.IO) { localStore.summaries() }
                }
                chats = next
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                error = messageFor(e)
            } finally {
                loadingChats = false
            }
        }
    }

    private fun refreshLocalChats() {
        viewModelScope.launch {
            try {
                chats = withContext(Dispatchers.IO) { localStore.summaries() }
            } catch (_: Exception) {
            }
        }
    }

    fun pair(rawUrl: String, rawCode: String, onResult: (String?) -> Unit) {
        val url = rawUrl.trim().trimEnd('/')
        val code = rawCode.trim()
        if (!url.startsWith("http://") && !url.startsWith("https://")) {
            onResult("Enter the desktop address, starting with http://")
            return
        }
        if (!Regex("\\d{6}").matches(code)) {
            onResult("Enter the 6-digit code shown on the desktop.")
            return
        }
        viewModelScope.launch {
            try {
                val result = withContext(Dispatchers.IO) {
                    val response = remote.claim(url, code, "Android phone", store.deviceId)
                    val token = response.optString("token", "")
                    if (token.isEmpty()) throw IllegalStateException("The desktop did not return a pairing token.")
                    val base = response.optString("baseUrl", url).trimEnd('/')
                    val modelsJson = response.optJSONArray("models")?.toString() ?: store.remoteModelsJson
                    store.savePairing(
                        token = token,
                        baseUrl = base,
                        desktopName = response.optString("desktopName", "Nostroma"),
                        version = response.optString("version", ""),
                        modelsJson = modelsJson
                    )
                    modelsJson
                }
                paired = true
                desktopUrl = store.baseUrl
                desktopName = store.desktopName
                desktopVersion = store.version
                remoteModels = jsonToModels(result)
                if (remoteModels.isEmpty()) remoteModels = jsonToModels(store.remoteModelsJson)
                selectedRemoteModel = ""
                normalizeRemoteModel()
                mode = AppMode.REMOTE
                store.mode = "remote"
                activeChat = null
                error = null
                info = null
                onResult(null)
                refreshChats()
                refreshRemoteModels()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                onResult(messageFor(e))
            }
        }
    }

    fun unpair() {
        if (generating) stopGeneration()
        store.clearPairing()
        paired = false
        desktopName = "Nostroma"
        desktopUrl = ""
        desktopVersion = ""
        remoteModels = emptyList()
        selectedRemoteModel = ""
        activeChat = null
        error = null
        info = null
        if (mode == AppMode.REMOTE) {
            mode = AppMode.LOCAL
            store.mode = "local"
        }
        refreshChats()
    }

    fun refreshRemoteModels() {
        if (!paired) return
        viewModelScope.launch {
            try {
                val fresh = withContext(Dispatchers.IO) { remote.fetchModels() }
                if (fresh.isNotEmpty()) {
                    remoteModels = fresh
                    store.remoteModelsJson = modelsToJson(fresh)
                    normalizeRemoteModel()
                } else {
                    remoteModels = emptyList()
                    selectedRemoteModel = ""
                    store.selectedRemoteModel = ""
                }
            } catch (_: Exception) {
                // Keep the models saved from pairing if the desktop is momentarily unreachable.
            }
        }
    }

    fun selectRemoteModel(id: String) {
        selectedRemoteModel = id
        store.selectedRemoteModel = id
    }

    // ---- Local models ----

    fun localModelFile(model: LocalModel): File = File(modelsDir, model.fileName)

    fun isLocalInstalled(id: String): Boolean {
        val model = ModelCatalog.byId(id) ?: return false
        val file = localModelFile(model)
        return file.exists() && file.length() > 0L
    }

    fun selectLocalModel(id: String) {
        if (!isLocalInstalled(id)) {
            error = "Download the model first."
            return
        }
        selectedLocalModel = id
        store.selectedLocalModel = id
        error = null
    }

    fun downloadModel(id: String) {
        val model = ModelCatalog.byId(id) ?: return
        if (downloadJobs[id]?.isActive == true) return
        val part = File(modelsDir, model.fileName + ".part")
        downloads = downloads + (id to DownloadState(id, part.length(), model.sizeBytes, active = true))
        val job = viewModelScope.launch {
            try {
                withContext(Dispatchers.IO) {
                    ModelDownloader.download(model, modelsDir) { done, total ->
                        mainHandler.post {
                            val current = downloads[id]
                            if (current != null) {
                                downloads = downloads + (id to current.copy(downloaded = done, total = total))
                            }
                        }
                    }
                }
                downloads = downloads - id
                downloadJobs.remove(id)
                localRevision++
                if (selectedLocalModel.isBlank() || !isLocalInstalled(selectedLocalModel)) {
                    selectedLocalModel = id
                    store.selectedLocalModel = id
                }
                info = "${model.name} is ready."
            } catch (e: CancellationException) {
                downloads = downloads - id
                downloadJobs.remove(id)
                localRevision++
                info = "Download paused. Press download to continue."
                throw e
            } catch (e: Exception) {
                downloadJobs.remove(id)
                downloads = downloads + (id to DownloadState(
                    modelId = id,
                    downloaded = downloads[id]?.downloaded ?: 0L,
                    total = model.sizeBytes,
                    active = false,
                    error = messageFor(e)
                ))
                localRevision++
            }
        }
        downloadJobs[id] = job
    }

    fun cancelDownload(id: String) {
        downloadJobs.remove(id)?.cancel()
        downloads = downloads - id
        localRevision++
    }

    fun deleteLocalModel(id: String) {
        val model = ModelCatalog.byId(id) ?: return
        val file = localModelFile(model)
        if (loadedLocalPath == file.absolutePath || engine.isLoaded) {
            try {
                engine.close()
            } catch (_: Exception) {
            }
            loadedLocalPath = null
            localLoaded = false
        }
        file.delete()
        File(modelsDir, model.fileName + ".part").delete()
        downloads = downloads - id
        if (selectedLocalModel == id) {
            selectedLocalModel = ""
            store.selectedLocalModel = ""
        }
        if (selectedLocalModel.isBlank()) {
            val installed = ModelCatalog.models.firstOrNull { isLocalInstalled(it.id) }
            if (installed != null) {
                selectedLocalModel = installed.id
                store.selectedLocalModel = installed.id
            }
        }
        localRevision++
        info = "${model.name} deleted."
    }

    // ---- Preferences and engine ----

    fun toggleTheme() {
        darkTheme = !darkTheme
        store.darkTheme = darkTheme
    }

    fun updateGenerationSettings(temperature: Float, topP: Float, maxTokens: Int) {
        this.temperature = temperature.coerceIn(0f, 2f)
        this.topP = topP.coerceIn(0.05f, 1f)
        this.maxTokens = maxTokens.coerceIn(32, 8192)
        store.temperature = this.temperature
        store.topP = this.topP
        store.maxTokens = this.maxTokens
    }

    fun unloadLocalModel() {
        if (generating) return
        try {
            engine.close()
        } catch (_: Exception) {
        }
        loadedLocalPath = null
        localLoaded = false
        info = "Model unloaded."
    }

    // ---- Chats ----

    fun newChat() {
        if (generating) stopGeneration()
        error = null
        info = null
        val id = if (mode == AppMode.LOCAL) {
            "loc_" + System.currentTimeMillis() + "_" + UUID.randomUUID().toString().replace("-", "").take(8)
        } else {
            "and_" + System.currentTimeMillis() + "_" + UUID.randomUUID().toString().replace("-", "").take(8)
        }
        val session = createSession(id)
        activeChat = ActiveChat(id, "New chat", 0L, true, emptyList(), session)
    }

    fun closeChat() {
        if (generating) stopGeneration()
        activeChat = null
        error = null
        info = null
    }

    fun openChat(summary: ChatSummary) {
        if (generating) stopGeneration()
        error = null
        info = null
        loadingChat = true
        viewModelScope.launch {
            try {
                if (mode == AppMode.REMOTE) {
                    val (rev, session) = withContext(Dispatchers.IO) { remote.fetchChat(summary.id) }
                    val title = session.optString("title", "").ifBlank { summary.title }
                    activeChat = ActiveChat(summary.id, title, rev, false, rebuildMessages(session), session)
                } else {
                    val loaded = withContext(Dispatchers.IO) { localStore.get(summary.id) }
                    if (loaded == null) throw IllegalStateException("The chat is no longer on this phone.")
                    val title = loaded.optString("title", "").ifBlank { summary.title }
                    activeChat = ActiveChat(summary.id, title, 0L, false, rebuildMessages(loaded), loaded)
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                error = messageFor(e)
            } finally {
                loadingChat = false
            }
        }
    }

    fun reloadChat() {
        val chat = activeChat ?: return
        if (chat.isNew) return
        if (generating) stopGeneration()
        error = null
        val id = chat.id
        loadingChat = true
        viewModelScope.launch {
            try {
                if (mode == AppMode.REMOTE) {
                    val (rev, session) = withContext(Dispatchers.IO) { remote.fetchChat(id) }
                    activeChat = ActiveChat(id, session.optString("title", chat.title), rev, false, rebuildMessages(session), session)
                } else {
                    val loaded = withContext(Dispatchers.IO) { localStore.get(id) }
                        ?: throw IllegalStateException("The chat is no longer on this phone.")
                    activeChat = ActiveChat(id, loaded.optString("title", chat.title), 0L, false, rebuildMessages(loaded), loaded)
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                error = messageFor(e)
            } finally {
                loadingChat = false
            }
        }
    }

    fun deleteChat() {
        val chat = activeChat ?: return
        if (generating) stopGeneration()
        error = null
        if (mode == AppMode.LOCAL || (chat.isNew && chat.baseRev == 0L)) {
            viewModelScope.launch {
                if (mode == AppMode.LOCAL && !chat.isNew) {
                    try {
                        withContext(Dispatchers.IO) { localStore.delete(chat.id) }
                    } catch (e: Exception) {
                        error = messageFor(e)
                        return@launch
                    }
                }
                activeChat = null
                localRevision++
                refreshChats()
            }
            return
        }
        viewModelScope.launch {
            try {
                withContext(Dispatchers.IO) { remote.deleteChat(chat.id) }
                activeChat = null
                refreshChats()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                error = messageFor(e)
            }
        }
    }

    fun deleteChatById(summary: ChatSummary) {
        if (generating && activeChat?.id == summary.id) stopGeneration()
        error = null
        viewModelScope.launch {
            try {
                if (mode == AppMode.REMOTE) {
                    withContext(Dispatchers.IO) { remote.deleteChat(summary.id) }
                } else {
                    withContext(Dispatchers.IO) { localStore.delete(summary.id) }
                }
                if (activeChat?.id == summary.id) activeChat = null
                localRevision++
                refreshChats()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                error = messageFor(e)
            }
        }
    }

    fun renameChat(summary: ChatSummary, rawTitle: String) {
        val title = rawTitle.trim().take(120)
        if (title.isEmpty()) return
        error = null
        if (mode == AppMode.LOCAL) {
            viewModelScope.launch {
                try {
                    withContext(Dispatchers.IO) {
                        localStore.update(summary.id) { session ->
                            session.put("title", title)
                            session.put("defaultTitle", false)
                            session.put("updatedAt", Instant.now().toString())
                        }
                    }
                    val current = activeChat
                    if (current != null && current.id == summary.id) {
                        activeChat = current.copy(title = title)
                    }
                    localRevision++
                    refreshLocalChats()
                } catch (e: Exception) {
                    error = messageFor(e)
                }
            }
        } else {
            viewModelScope.launch {
                try {
                    val newRev = withContext(Dispatchers.IO) {
                        val (rev, session) = remote.fetchChat(summary.id)
                        session.put("title", title)
                        session.put("defaultTitle", false)
                        session.put("updatedAt", Instant.now().toString())
                        remote.saveChat(summary.id, session, rev)
                    }
                    val current = activeChat
                    if (current != null && current.id == summary.id) {
                        activeChat = current.copy(title = title, baseRev = newRev)
                    }
                    refreshChats()
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    error = messageFor(e)
                }
            }
        }
    }

    fun togglePin(summary: ChatSummary) {
        if (mode != AppMode.LOCAL) return
        viewModelScope.launch {
            try {
                withContext(Dispatchers.IO) {
                    localStore.update(summary.id) { it.put("pinned", !summary.pinned) }
                }
                localRevision++
                refreshLocalChats()
            } catch (e: Exception) {
                error = messageFor(e)
            }
        }
    }

    fun toggleArchive(summary: ChatSummary) {
        if (mode != AppMode.LOCAL) return
        viewModelScope.launch {
            try {
                withContext(Dispatchers.IO) {
                    localStore.update(summary.id) { it.put("archived", !summary.archived) }
                }
                if (!summary.archived && activeChat?.id == summary.id) activeChat = null
                localRevision++
                refreshLocalChats()
            } catch (e: Exception) {
                error = messageFor(e)
            }
        }
    }

    fun editAndResend(messageId: String) {
        val chat = activeChat ?: return
        if (generating) return
        val index = chat.messages.indexOfFirst { it.id == messageId }
        if (index < 0 || chat.messages[index].role != "user") return
        val content = chat.messages[index].content
        val session = chat.session
        val raw = session.optJSONArray("messages") ?: return
        val next = JSONArray()
        var dropped = false
        for (i in 0 until raw.length()) {
            val item = raw.optJSONObject(i) ?: continue
            if (item.optString("id", "") == messageId) dropped = true
            if (!dropped) next.put(item)
        }
        session.put("messages", next)
        activeChat = chat.copy(messages = chat.messages.take(index))
        send(content)
    }

    fun regenerateLast() {
        val chat = activeChat ?: return
        if (generating) return
        val index = chat.messages.indexOfLast { it.role == "assistant" }
        if (index < 0 || chat.messages[index].streaming) return
        val old = chat.messages[index]
        val remoteMode = mode == AppMode.REMOTE
        val modelId = if (remoteMode) selectedRemoteModel else selectedLocalModel
        if (modelId.isEmpty()) {
            error = if (remoteMode) "No model is loaded on the desktop." else "Download and select a model in Models."
            return
        }
        if (!remoteMode && !isLocalInstalled(modelId)) {
            error = "Download the local model first."
            return
        }
        error = null
        info = null
        userCancelled = false
        val session = chat.session
        val raw = session.optJSONArray("messages") ?: JSONArray().also { session.put("messages", it) }
        val kept = JSONArray()
        for (i in 0 until raw.length()) {
            val item = raw.optJSONObject(i) ?: continue
            if (item.optString("id", "") != old.id) kept.put(item)
        }
        val assistantRaw = newMessage("assistant", "", modelId)
        kept.put(assistantRaw)
        session.put("messages", kept)
        session.put("updatedAt", Instant.now().toString())
        val assistantId = assistantRaw.optString("id", "")
        val updated = chat.copy(
            isNew = false,
            messages = chat.messages.take(index) + UiMessage(assistantId, "assistant", "", streaming = true)
        )
        activeChat = updated
        generating = true
        val requestMessages = requestMessagesFrom(kept)
        if (remoteMode) {
            generateRemote(updated, assistantId, modelId, requestMessages)
        } else {
            generateLocal(updated, assistantId, modelId, requestMessages)
        }
    }

    fun branchChat(messageId: String) {
        val chat = activeChat ?: return
        if (generating) return
        val index = chat.messages.indexOfFirst { it.id == messageId }
        if (index < 0) return
        error = null
        val picked = chat.messages.take(index + 1)
        val id = if (mode == AppMode.LOCAL) {
            "loc_" + System.currentTimeMillis() + "_" + UUID.randomUUID().toString().replace("-", "").take(8)
        } else {
            "and_" + System.currentTimeMillis() + "_" + UUID.randomUUID().toString().replace("-", "").take(8)
        }
        val session = createSession(id)
        val baseTitle = chat.title.ifBlank { "Chat" }
        val title = (baseTitle.take(50) + " (branch)")
        session.put("title", title)
        session.put("defaultTitle", false)
        val messages = JSONArray()
        for (message in picked) {
            messages.put(newMessage(message.role, message.content, null))
        }
        session.put("messages", messages)
        val fresh = ActiveChat(id, title, 0L, true, picked, session)
        activeChat = fresh
        if (mode == AppMode.REMOTE) {
            viewModelScope.launch {
                try {
                    val newRev = withContext(Dispatchers.IO) { remote.saveChat(id, session, 0L) }
                    val current = activeChat
                    if (current != null && current.id == id) {
                        activeChat = current.copy(baseRev = newRev, isNew = false)
                    }
                    refreshChats()
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    error = messageFor(e)
                }
            }
        } else {
            viewModelScope.launch {
                try {
                    withContext(Dispatchers.IO) { localStore.save(session) }
                    val current = activeChat
                    if (current != null && current.id == id) {
                        activeChat = current.copy(isNew = false)
                    }
                    localRevision++
                    refreshLocalChats()
                } catch (e: Exception) {
                    error = messageFor(e)
                }
            }
        }
    }

    fun exportChatText(): String {
        val chat = activeChat ?: return ""
        val sb = StringBuilder()
        sb.append("# ").append(chat.title).append("\n\n")
        for (message in chat.messages) {
            if (message.content.isBlank()) continue
            sb.append(if (message.role == "user") "**You:**" else "**Nostroma:**")
                .append("\n\n").append(message.content).append("\n\n")
        }
        return sb.toString()
    }

    private fun createSession(id: String): JSONObject {
        val now = Instant.now().toString()
        return JSONObject()
            .put("id", id)
            .put("title", "New chat")
            .put("defaultTitle", true)
            .put("updatedAt", now)
            .put("createdAt", now)
            .put("messages", JSONArray())
            .put("workspace", "")
            .put("tokensIn", 0)
            .put("tokensOut", 0)
    }

    private fun rebuildMessages(session: JSONObject): List<UiMessage> {
        val out = ArrayList<UiMessage>()
        val array = session.optJSONArray("messages") ?: return out
        for (i in 0 until array.length()) {
            val raw = array.optJSONObject(i) ?: continue
            val role = raw.optString("role", "")
            if (role != "user" && role != "assistant") continue
            val content = raw.optString("content", "")
            if (content.isEmpty()) continue
            out.add(UiMessage(raw.optString("id", "msg_$i"), role, content))
        }
        return out
    }

    private fun newMessage(role: String, content: String, model: String?): JSONObject {
        val item = JSONObject()
            .put("id", "msg_" + UUID.randomUUID())
            .put("role", role)
            .put("content", content)
            .put("at", Instant.now().toString())
        if (!model.isNullOrEmpty()) item.put("model", model)
        return item
    }

    private fun requestMessagesFrom(messagesJson: JSONArray): List<Pair<String, String>> {
        val out = ArrayList<Pair<String, String>>()
        for (i in 0 until messagesJson.length()) {
            val item = messagesJson.optJSONObject(i) ?: continue
            val role = item.optString("role", "")
            val content = item.optString("content", "")
            if ((role == "user" || role == "assistant") && content.isNotEmpty()) {
                out.add(role to content)
            }
        }
        return out
    }

    fun send(rawText: String) {
        val text = rawText.trim()
        if (text.isEmpty() || generating) return
        val chat = activeChat ?: return
        val remoteMode = mode == AppMode.REMOTE
        val modelId = if (remoteMode) selectedRemoteModel else selectedLocalModel
        if (modelId.isEmpty()) {
            error = if (remoteMode) "No model is loaded on the desktop." else "Download and select a model in Models."
            return
        }
        if (!remoteMode && !isLocalInstalled(modelId)) {
            error = "Download the local model first."
            return
        }
        error = null
        info = null
        userCancelled = false

        val session = chat.session
        val messagesJson = session.optJSONArray("messages") ?: JSONArray().also { session.put("messages", it) }

        var nextTitle = chat.title
        val title = session.optString("title", "")
        val shouldName = chat.isNew || title.isBlank() || title == "New chat" ||
            title == "New conversation" || session.optBoolean("defaultTitle", false)
        if (shouldName) {
            nextTitle = text.replace('\n', ' ').trim()
            if (nextTitle.length > 60) nextTitle = nextTitle.take(60).trim() + "…"
            if (nextTitle.isEmpty()) nextTitle = "Chat"
            session.put("title", nextTitle)
            session.put("defaultTitle", false)
        }
        session.put("updatedAt", Instant.now().toString())

        val userRaw = newMessage("user", text, null)
        messagesJson.put(userRaw)
        val assistantRaw = newMessage("assistant", "", modelId)
        messagesJson.put(assistantRaw)

        val assistantId = assistantRaw.optString("id", "")
        val updated = chat.copy(
            title = nextTitle,
            isNew = false,
            messages = chat.messages +
                UiMessage(userRaw.optString("id", ""), "user", text) +
                UiMessage(assistantId, "assistant", "", streaming = true)
        )
        activeChat = updated
        generating = true
        val requestMessages = requestMessagesFrom(messagesJson)

        if (remoteMode) {
            generateRemote(updated, assistantId, modelId, requestMessages)
        } else {
            generateLocal(updated, assistantId, modelId, requestMessages)
        }
    }

    private fun generateRemote(
        chat: ActiveChat,
        assistantId: String,
        modelId: String,
        requestMessages: List<Pair<String, String>>
    ) {
        viewModelScope.launch {
            val sb = StringBuilder()
            var tokensIn = 0
            var tokensOut = 0
            try {
                withContext(Dispatchers.IO) {
                    remote.streamChat(
                        model = modelId,
                        messages = requestMessages,
                        temperature = temperature,
                        topP = topP,
                        maxTokens = maxTokens,
                        onDelta = { piece ->
                            sb.append(piece)
                            val snapshot = sb.toString()
                            mainHandler.post { applyStreaming(chat.id, assistantId, snapshot) }
                        },
                        onUsage = { pin, pout ->
                            if (pin > 0) tokensIn = pin
                            if (pout > 0) tokensOut = pout
                        }
                    )
                }
                val finalText = sb.toString()
                if (finalText.isEmpty()) {
                    removePlaceholder(chat.id, assistantId)
                    if (!userCancelled) error = "The model returned no answer."
                    return@launch
                }
                finishAssistant(chat.id, assistantId, finalText, modelId, tokensIn, tokensOut)
                persistActiveChat(chat)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                val partial = sb.toString()
                if (partial.isNotEmpty()) {
                    finishAssistant(chat.id, assistantId, partial, modelId, tokensIn, tokensOut)
                    persistActiveChat(chat)
                    if (!userCancelled) error = messageFor(e)
                } else {
                    removePlaceholder(chat.id, assistantId)
                    if (!userCancelled) error = messageFor(e)
                }
            } finally {
                generating = false
            }
        }
    }

    private fun generateLocal(
        chat: ActiveChat,
        assistantId: String,
        modelId: String,
        requestMessages: List<Pair<String, String>>
    ) {
        viewModelScope.launch {
            val sb = StringBuilder()
            try {
                val model = ModelCatalog.byId(modelId) ?: throw IllegalStateException("Unknown model.")
                val file = localModelFile(model)
                if (!file.exists()) throw IllegalStateException("Download the model first.")
                val prompt = buildLocalPrompt(requestMessages)

                withContext(Dispatchers.IO) {
                    if (loadedLocalPath != file.absolutePath || !engine.isLoaded) {
                        mainHandler.post {
                            modelLoading = true
                            info = "Loading ${model.name}…"
                        }
                        engine.close()
                        val threads = Runtime.getRuntime().availableProcessors().coerceIn(2, 4)
                        engine.load(file.absolutePath, 4096, threads)
                        loadedLocalPath = file.absolutePath
                        mainHandler.post { localLoaded = true }
                        mainHandler.post {
                            modelLoading = false
                            info = null
                        }
                    }
                    engine.generate(prompt, maxTokens, temperature, topP, LocalEngine.TokenSink { piece ->
                        sb.append(piece)
                        val snapshot = sb.toString()
                        mainHandler.post { applyStreaming(chat.id, assistantId, snapshot) }
                    })
                }
                val finalText = sb.toString().trim()
                if (finalText.isEmpty()) {
                    removePlaceholder(chat.id, assistantId)
                    if (!userCancelled) error = "The model returned no answer."
                    return@launch
                }
                finishAssistant(chat.id, assistantId, finalText, modelId, 0, 0)
                persistActiveChat(chat)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                val partial = sb.toString().trim()
                if (partial.isNotEmpty()) {
                    finishAssistant(chat.id, assistantId, partial, modelId, 0, 0)
                    persistActiveChat(chat)
                    if (!userCancelled) error = messageFor(e)
                } else {
                    removePlaceholder(chat.id, assistantId)
                    if (!userCancelled) error = messageFor(e)
                }
            } finally {
                modelLoading = false
                generating = false
            }
        }
    }

    fun stopGeneration() {
        if (!generating) return
        userCancelled = true
        if (mode == AppMode.REMOTE) {
            remote.cancelStream()
        } else {
            try {
                engine.stop()
            } catch (_: Exception) {
            }
        }
    }

    private fun buildLocalPrompt(messages: List<Pair<String, String>>): String {
        val system = "You are Nono, the friendly assistant inside Nostroma. Answer clearly and briefly."
        val recent = ArrayList<Pair<String, String>>()
        var budget = 8000
        for (i in messages.indices.reversed()) {
            val (role, content) = messages[i]
            if (recent.isNotEmpty() && content.length > budget) break
            recent.add(0, role to content)
            budget -= content.length
            if (budget <= 0) break
        }
        val sb = StringBuilder()
        sb.append("<|im_start|>system\n").append(system).append("<|im_end|>\n")
        for ((role, content) in recent) {
            sb.append("<|im_start|>").append(role).append("\n").append(content).append("<|im_end|>\n")
        }
        sb.append("<|im_start|>assistant\n")
        return sb.toString()
    }

    private fun applyStreaming(chatId: String, messageId: String, snapshot: String) {
        val chat = activeChat ?: return
        if (chat.id != chatId) return
        val next = chat.messages.map { msg ->
            if (msg.id == messageId && msg.streaming) msg.copy(content = snapshot) else msg
        }
        activeChat = chat.copy(messages = next)
    }

    private fun removePlaceholder(chatId: String, messageId: String) {
        val chat = activeChat ?: return
        if (chat.id != chatId) return
        activeChat = chat.copy(messages = chat.messages.filterNot { it.id == messageId })
        removeRawMessage(chat.session, messageId)
    }

    private fun removeRawMessage(session: JSONObject, messageId: String) {
        val array = session.optJSONArray("messages") ?: return
        val next = JSONArray()
        for (i in 0 until array.length()) {
            val item = array.optJSONObject(i) ?: continue
            if (item.optString("id", "") != messageId) next.put(item)
        }
        session.put("messages", next)
    }

    private fun finishAssistant(
        chatId: String,
        messageId: String,
        content: String,
        modelId: String,
        tokensIn: Int,
        tokensOut: Int
    ) {
        val chat = activeChat
        var session = chat?.session
        if (chat != null && chat.id == chatId) {
            activeChat = chat.copy(messages = chat.messages.map { msg ->
                if (msg.id == messageId) msg.copy(content = content, streaming = false) else msg
            })
        } else {
            val stored = activeChat?.session ?: return
            session = stored
        }
        val target = session ?: return
        val array = target.optJSONArray("messages")
        if (array != null) {
            for (i in 0 until array.length()) {
                val item = array.optJSONObject(i) ?: continue
                if (item.optString("id", "") != messageId) continue
                try {
                    item.put("content", content)
                    item.put("at", Instant.now().toString())
                    item.put("model", modelId)
                    item.remove("streaming")
                } catch (_: Exception) {
                }
            }
        }
        try {
            target.put("updatedAt", Instant.now().toString())
            if (tokensIn > 0) target.put("tokensIn", target.optInt("tokensIn", 0) + tokensIn)
            if (tokensOut > 0) target.put("tokensOut", target.optInt("tokensOut", 0) + tokensOut)
        } catch (_: Exception) {
        }
    }

    private fun persistActiveChat(fallback: ActiveChat) {
        val chat = activeChat ?: fallback
        viewModelScope.launch {
            if (mode == AppMode.REMOTE) {
                try {
                    val newRev = withContext(Dispatchers.IO) {
                        remote.saveChat(chat.id, chat.session, chat.baseRev)
                    }
                    val current = activeChat
                    if (current != null && current.id == chat.id) {
                        activeChat = current.copy(baseRev = newRev)
                    }
                    refreshChats()
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    error = messageFor(e)
                    if (e is ApiException && e.status == 409) {
                        reloadChat()
                    }
                }
            } else {
                try {
                    withContext(Dispatchers.IO) { localStore.save(chat.session) }
                    localRevision++
                    refreshLocalChats()
                } catch (e: Exception) {
                    error = messageFor(e)
                }
            }
        }
    }

    private fun messageFor(e: Exception): String {
        return when (e) {
            is ApiException -> e.message ?: "Error ${e.status}"
            is IOException -> "Couldn't reach the desktop. Check the address and that both devices are on the same Wi-Fi."
            else -> e.message ?: "Something went wrong."
        }
    }

    override fun onCleared() {
        remote.cancelStream()
        for (job in downloadJobs.values) job.cancel()
        downloadJobs.clear()
        try {
            engine.close()
        } catch (_: Exception) {
        }
        super.onCleared()
    }
}
