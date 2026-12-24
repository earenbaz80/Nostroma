package ai.nostroma.android

import android.app.Application
import android.content.Intent
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.OpenableColumns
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
import ai.nostroma.android.data.LocalProjectFiles
import ai.nostroma.android.data.LocalPromptFormat
import ai.nostroma.android.data.LocalToolCall
import ai.nostroma.android.data.LocalToolResult
import ai.nostroma.android.data.LocalTools
import ai.nostroma.android.data.ModelCatalog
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
import ai.nostroma.android.data.UiTool
import ai.nostroma.android.data.WorkspaceInfo
import ai.nostroma.android.local.LocalEngine
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.collect
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.time.Instant
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

enum class AppMode { REMOTE, LOCAL }

private const val LOCAL_ROOT_WORKSPACE = "local_root"

data class ActiveChat(
    val id: String,
    val title: String,
    val baseRev: Long,
    val isNew: Boolean,
    val messages: List<UiMessage>,
    val session: JSONObject,
    val chatMode: String = "manual"
)

private data class ImportedFile(val file: File, val size: Long)

class AppViewModel(application: Application) : AndroidViewModel(application) {
    private val store = Store(application)
    private val remote = RemoteClient(store)
    private val localStore = LocalChatStore(application)
    private val engine = LocalEngine()
    private val localApprovals = ConcurrentHashMap<String, CompletableDeferred<Boolean>>()
    private val mainHandler = Handler(Looper.getMainLooper())
    private val modelsDir = File(application.getExternalFilesDir(null) ?: application.filesDir, "models").apply { mkdirs() }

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
    var localWorkspaces by mutableStateOf<List<WorkspaceInfo>>(emptyList())
        private set
    var activeLocalWorkspaceId by mutableStateOf(LOCAL_ROOT_WORKSPACE)
        private set
    var activeRemoteWorkspaceId by mutableStateOf("")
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
    var loadingLocalModelId by mutableStateOf<String?>(null)
        private set
    var localLoaded by mutableStateOf(false)
        private set
    var localBackend by mutableStateOf("CPU")
        private set
    var darkTheme by mutableStateOf(store.darkTheme)
        private set
    var crtEffect by mutableStateOf(store.crtEffect)
        private set
    var sidebarRail by mutableStateOf(store.sidebarRail)
        private set
    var compactMode by mutableStateOf(store.compactMode)
        private set
    var workbenchWidth by mutableStateOf(store.workbenchWidth)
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
    private var monitorError = false
    private var chatsSyncing = false
    private var tasksSyncing = false
    private var pendingRemoteSave = false
    // Streaming text stays outside the message list so each tick does not copy the list.
    var streamingChatId by mutableStateOf<String?>(null)
        private set
    var streamingMessageId by mutableStateOf<String?>(null)
        private set
    var streamingText by mutableStateOf("")
        private set

    // Local models
    var selectedLocalModel by mutableStateOf(store.selectedLocalModel)
        private set
    var downloads by mutableStateOf<Map<String, DownloadState>>(emptyMap())
        private set
    var localRevision by mutableStateOf(0)
        private set
    var importedModels by mutableStateOf(loadImportedModels())
        private set
    var importing by mutableStateOf(false)
        private set
    var importProgress by mutableStateOf<Float?>(null)
        private set
    var localContext by mutableStateOf(store.localContext)
        private set
    var localThreads by mutableStateOf(store.localThreads)
        private set
    var localSystemPrompt by mutableStateOf(store.localSystemPrompt)
        private set

    @Volatile
    private var loadedLocalPath: String? = null
    @Volatile
    private var localReloadPending = false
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
            val installed = allLocalModels().firstOrNull { isLocalInstalled(it.id) }
            selectedLocalModel = installed?.id ?: ""
            store.selectedLocalModel = selectedLocalModel
        }
        if (mode == AppMode.LOCAL) clampMaxTokensToLocalContext()
        val storedWorkspaces = localStore.workspaces()
        localWorkspaces = if (!localStore.hasWorkspaces()) {
            val seed = listOf(WorkspaceInfo(LOCAL_ROOT_WORKSPACE, "Nostroma", "", local = true))
            localStore.saveWorkspaces(seed)
            seed
        } else {
            storedWorkspaces
        }
        if (localWorkspaces.none { it.id == activeLocalWorkspaceId }) {
            activeLocalWorkspaceId = localWorkspaces.firstOrNull()?.id ?: ""
        }
        viewModelScope.launch {
            DownloadService.states.collect { map ->
                val previous = downloads
                downloads = map
                for ((id, old) in previous) {
                    if (!old.active || map[id] != null) continue
                    val model = localModelById(id) ?: continue
                    localRevision++
                    if (isLocalInstalled(id)) {
                        if (selectedLocalModel.isBlank() || !isLocalInstalled(selectedLocalModel)) {
                            selectedLocalModel = id
                            store.selectedLocalModel = id
                        }
                        info = getApplication<Application>().getString(R.string.download_ready, model.name)
                    } else {
                        info = getApplication<Application>().getString(R.string.download_paused)
                    }
                }
                for ((id, state) in map) {
                    if (state.error != null && previous[id]?.error != state.error) localRevision++
                }
            }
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

    fun setChatMode(choice: String) {
        val chat = activeChat ?: return
        if (choice != "manual" && choice != "plan" && choice != "mission" && choice != "bypass") return
        val session = chat.session
        val preferences = session.optJSONObject("preferences") ?: JSONObject().also { session.put("preferences", it) }
        if (choice == "mission") {
            preferences.put("mode", "bypass")
            preferences.put("mission", true)
        } else {
            preferences.put("mode", choice)
            preferences.put("mission", false)
        }
        val updated = chat.copy(chatMode = choice)
        activeChat = updated
        if (!chat.isNew) persistActiveChat(updated)
    }

    // ---- Workspaces / projects ----

    val workspaces: List<WorkspaceInfo>
        get() = if (mode == AppMode.REMOTE) {
            remoteWorkspaces.map {
                WorkspaceInfo(it.id, it.name, it.path, it.color, it.archived, it.aliases, local = false)
            }
        } else {
            localWorkspaces
        }

    val activeWorkspaceId: String
        get() = if (mode == AppMode.REMOTE) activeRemoteWorkspaceId else activeLocalWorkspaceId

    private fun applyRemoteWorkspaces(next: List<RemoteWorkspace>) {
        if (remoteWorkspaces != next) remoteWorkspaces = next
        if (next.none { it.id == activeRemoteWorkspaceId }) {
            activeRemoteWorkspaceId = next.firstOrNull()?.id ?: ""
        }
    }

    fun selectWorkspace(id: String) {
        if (mode == AppMode.REMOTE) {
            if (remoteWorkspaces.any { it.id == id }) activeRemoteWorkspaceId = id
        } else if (localWorkspaces.any { it.id == id }) {
            activeLocalWorkspaceId = id
        }
    }

    fun workspaceForPath(folder: String): WorkspaceInfo? =
        workspaces.firstOrNull { it.matches(folder) }

    /** Adds a folder chosen with the phone picker as a local project on the phone. */
    fun addLocalWorkspace(uri: Uri, displayName: String): WorkspaceInfo? {
        error = null
        val path = uri.toString()
        try {
            getApplication<Application>().contentResolver.takePersistableUriPermission(
                uri,
                Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
            )
        } catch (_: Exception) {
            try {
                getApplication<Application>().contentResolver.takePersistableUriPermission(
                    uri,
                    Intent.FLAG_GRANT_READ_URI_PERMISSION
                )
            } catch (_: Exception) {
            }
        }
        val existing = localWorkspaces.firstOrNull { it.path == path }
        if (existing != null) {
            activeLocalWorkspaceId = existing.id
            info = getApplication<Application>().getString(R.string.workspace_added, existing.name)
            return existing
        }
        val name = displayName.trim().ifBlank {
            getApplication<Application>().getString(R.string.project)
        }.take(80)
        val ws = WorkspaceInfo(
            id = "locws_" + System.currentTimeMillis() + "_" + UUID.randomUUID().toString().replace("-", "").take(8),
            name = name,
            path = path,
            local = true
        )
        localWorkspaces = localWorkspaces + ws
        localStore.saveWorkspaces(localWorkspaces)
        activeLocalWorkspaceId = ws.id
        info = getApplication<Application>().getString(R.string.workspace_added, ws.name)
        return ws
    }

    fun renameWorkspace(ws: WorkspaceInfo, rawName: String, onDone: (String?) -> Unit = {}) {
        val name = rawName.trim().take(80)
        if (name.isEmpty()) return
        error = null
        if (mode == AppMode.LOCAL) {
            localWorkspaces = localWorkspaces.map { if (it.id == ws.id) it.copy(name = name) else it }
            localStore.saveWorkspaces(localWorkspaces)
            info = getApplication<Application>().getString(R.string.workspace_renamed, name)
            onDone(null)
            return
        }
        viewModelScope.launch {
            try {
                val updated = withContext(Dispatchers.IO) { remote.updateWorkspace(ws.id, name = name) }
                val next = withContext(Dispatchers.IO) { remote.fetchWorkspaces() }
                applyRemoteWorkspaces(next)
                info = getApplication<Application>().getString(R.string.workspace_renamed, updated.name)
                onDone(null)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                val message = messageFor(e)
                error = message
                onDone(message)
            }
        }
    }

    fun toggleWorkspaceArchive(ws: WorkspaceInfo, onDone: (String?) -> Unit = {}) {
        error = null
        val archived = !ws.archived
        if (mode == AppMode.LOCAL) {
            localWorkspaces = localWorkspaces.map { if (it.id == ws.id) it.copy(archived = archived) else it }
            localStore.saveWorkspaces(localWorkspaces)
            if (archived && activeLocalWorkspaceId == ws.id) {
                activeLocalWorkspaceId = localWorkspaces.firstOrNull { !it.archived }?.id
                    ?: localWorkspaces.firstOrNull()?.id ?: ""
            }
            onDone(null)
            return
        }
        viewModelScope.launch {
            try {
                withContext(Dispatchers.IO) { remote.updateWorkspace(ws.id, archived = archived) }
                applyRemoteWorkspaces(withContext(Dispatchers.IO) { remote.fetchWorkspaces() })
                if (archived && activeRemoteWorkspaceId == ws.id) {
                    activeRemoteWorkspaceId = remoteWorkspaces.firstOrNull { !it.archived }?.id
                        ?: remoteWorkspaces.firstOrNull()?.id ?: ""
                }
                onDone(null)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                val message = messageFor(e)
                error = message
                onDone(message)
            }
        }
    }

    fun removeWorkspace(ws: WorkspaceInfo, onDone: (String?) -> Unit = {}) {
        error = null
        if (mode == AppMode.LOCAL) {
            localWorkspaces = localWorkspaces.filterNot { it.id == ws.id }
            localStore.saveWorkspaces(localWorkspaces)
            if (activeLocalWorkspaceId == ws.id) {
                activeLocalWorkspaceId = localWorkspaces.firstOrNull { !it.archived }?.id
                    ?: localWorkspaces.firstOrNull()?.id ?: ""
            }
            try {
                if (ws.path.isNotEmpty()) {
                    val uri = Uri.parse(ws.path)
                    try {
                        getApplication<Application>().contentResolver.releasePersistableUriPermission(
                            uri,
                            Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                        )
                    } catch (_: Exception) {
                        getApplication<Application>().contentResolver.releasePersistableUriPermission(
                            uri,
                            Intent.FLAG_GRANT_READ_URI_PERMISSION
                        )
                    }
                }
            } catch (_: Exception) {
            }
            info = getApplication<Application>().getString(R.string.workspace_removed, ws.name)
            onDone(null)
            return
        }
        viewModelScope.launch {
            try {
                withContext(Dispatchers.IO) { remote.deleteWorkspace(ws.id) }
                applyRemoteWorkspaces(withContext(Dispatchers.IO) { remote.fetchWorkspaces() })
                info = getApplication<Application>().getString(R.string.workspace_removed, ws.name)
                refreshChats()
                onDone(null)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                val message = messageFor(e)
                error = message
                onDone(message)
            }
        }
    }

    fun addRemoteWorkspace(rawPath: String, onDone: (String?) -> Unit = {}) {
        if (mode != AppMode.REMOTE) return
        val path = rawPath.trim()
        if (path.isEmpty()) return
        error = null
        viewModelScope.launch {
            try {
                val created = withContext(Dispatchers.IO) { remote.addWorkspace(path) }
                applyRemoteWorkspaces(withContext(Dispatchers.IO) { remote.fetchWorkspaces() })
                remoteWorkspaces.firstOrNull { it.id == created.id }?.let { activeRemoteWorkspaceId = it.id }
                info = getApplication<Application>().getString(R.string.workspace_added, created.name)
                onDone(null)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                val message = messageFor(e)
                error = message
                onDone(message)
            }
        }
    }

    /** Sets which project the open chat belongs to, without touching its messages. */
    fun setActiveChatWorkspace(workspacePath: String, onDone: (String?) -> Unit = {}) {
        val chat = activeChat ?: return
        val currentPath = chat.session.optString("workspace", "")
        if (currentPath == workspacePath) {
            onDone(null)
            return
        }
        error = null
        val projectName = workspaceForPath(workspacePath)?.name
        if (chat.isNew && chat.baseRev == 0L) {
            chat.session.put("workspace", workspacePath)
            val copy = JSONObject(chat.session.toString())
            activeChat = chat.copy(session = copy)
            info = projectName?.let { getApplication<Application>().getString(R.string.chat_moved_project, it) }
            onDone(null)
            return
        }
        if (mode == AppMode.REMOTE) {
            viewModelScope.launch {
                try {
                    val newRev = withContext(Dispatchers.IO) {
                        val (rev, session) = remote.fetchChat(chat.id)
                        session.put("workspace", workspacePath)
                        session.put("updatedAt", Instant.now().toString())
                        val saved = remote.saveChat(chat.id, session, rev)
                        session to saved
                    }
                    val session = newRev.first
                    val rev = newRev.second
                    val current = activeChat
                    if (current != null && current.id == chat.id) {
                        val title = session.optString("title", "").ifBlank { current.title }
                        activeChat = current.copy(
                            title = title,
                            baseRev = rev,
                            messages = rebuildMessages(session),
                            session = session,
                            chatMode = chatModeFrom(session, mode == AppMode.LOCAL)
                        )
                    }
                    info = projectName?.let { getApplication<Application>().getString(R.string.chat_moved_project, it) }
                    refreshChats()
                    onDone(null)
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    val message = messageFor(e)
                    error = message
                    onDone(message)
                }
            }
            return
        }
        chat.session.put("workspace", workspacePath)
        chat.session.put("updatedAt", Instant.now().toString())
        val copy = JSONObject(chat.session.toString())
        activeChat = chat.copy(session = copy)
        viewModelScope.launch {
            try {
                withContext(Dispatchers.IO) { localStore.save(copy) }
                info = projectName?.let { getApplication<Application>().getString(R.string.chat_moved_project, it) }
                localRevision++
                refreshLocalChats()
                onDone(null)
            } catch (e: Exception) {
                val message = messageFor(e)
                error = message
                onDone(message)
            }
        }
    }

    // ---- Remote desktop screens ----

    fun clearRemoteError() {
        remoteError = null
        monitorError = false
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

    fun refreshRemoteTasks(silent: Boolean = false) {
        if (mode != AppMode.REMOTE) return
        if (silent) {
            if (tasksSyncing) return
            tasksSyncing = true
            viewModelScope.launch {
                try {
                    val tasks = withContext(Dispatchers.IO) { remote.fetchTasks() }
                    if (tasks != remoteTasks) remoteTasks = tasks
                } catch (e: CancellationException) {
                    throw e
                } catch (_: Exception) {
                    // Background refresh stays quiet; the Refresh button shows errors.
                } finally {
                    tasksSyncing = false
                }
            }
            return
        }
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
            applyRemoteWorkspaces(withContext(Dispatchers.IO) { remote.fetchWorkspaces() })
        }
    }

    fun refreshRemoteMonitor() {
        if (mode != AppMode.REMOTE) return
        if (monitorActive) return
        monitorActive = true
        viewModelScope.launch {
            try {
                remoteMonitor = withContext(Dispatchers.IO) { remote.fetchMonitor() }
                if (monitorError) {
                    remoteError = null
                    monitorError = false
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                remoteError = messageFor(e)
                monitorError = true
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
        if (next == AppMode.LOCAL) clampMaxTokensToLocalContext()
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
                if (next != chats) chats = next
                if (mode == AppMode.REMOTE && paired) {
                    try {
                        applyRemoteWorkspaces(withContext(Dispatchers.IO) { remote.fetchWorkspaces() })
                    } catch (e: CancellationException) {
                        throw e
                    } catch (_: Exception) {
                        // Chats still load when the workspace list is unavailable.
                    }
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                error = messageFor(e)
            } finally {
                loadingChats = false
            }
        }
    }

    /**
     * Quiet background refresh while the phone is in Remote mode and visible.
     * Pulls chats saved on the desktop and reloads the open chat when its revision moved.
     */
    fun syncRemote(
        includeChats: Boolean = true,
        includeTasks: Boolean = true,
        includeWorkspaces: Boolean = true
    ) {
        if (mode != AppMode.REMOTE || !paired || chatsSyncing) return
        if (!includeChats && !includeTasks && !includeWorkspaces) return
        chatsSyncing = true
        viewModelScope.launch {
            try {
                var next: List<ChatSummary>? = null
                if (includeChats) {
                    val fetched = withContext(Dispatchers.IO) { remote.fetchChats() }
                    if (mode != AppMode.REMOTE || !paired) return@launch
                    next = fetched
                    if (fetched != chats) chats = fetched
                }
                if (includeTasks && !tasksSyncing) {
                    tasksSyncing = true
                    try {
                        val tasks = withContext(Dispatchers.IO) { remote.fetchTasks() }
                        if (mode == AppMode.REMOTE && paired && tasks != remoteTasks) remoteTasks = tasks
                    } catch (e: CancellationException) {
                        throw e
                    } catch (_: Exception) {
                        // The chat list still refreshes when tasks are unavailable.
                    } finally {
                        tasksSyncing = false
                    }
                }
                if (includeWorkspaces) {
                    try {
                        val ws = withContext(Dispatchers.IO) { remote.fetchWorkspaces() }
                        if (mode == AppMode.REMOTE && paired) applyRemoteWorkspaces(ws)
                    } catch (e: CancellationException) {
                        throw e
                    } catch (_: Exception) {
                        // Workspaces refresh with the next explicit call.
                    }
                }
                if (!includeChats) return@launch
                val list = next ?: return@launch
                val active = activeChat ?: return@launch
                if (active.isNew || generating || loadingChat || pendingRemoteSave) return@launch
                val summary = list.firstOrNull { it.id == active.id }
                if (summary == null) {
                    activeChat = null
                    info = getApplication<Application>().getString(R.string.chat_removed_remote)
                    return@launch
                }
                if (summary.rev <= active.baseRev) return@launch
                val (rev, session) = withContext(Dispatchers.IO) { remote.fetchChat(active.id) }
                val current = activeChat
                if (current != null && current.id == active.id && !generating && !pendingRemoteSave) {
                    val title = session.optString("title", "").ifBlank { summary.title }
                    activeChat = ActiveChat(active.id, title, rev, false, rebuildMessages(session), session, chatModeFrom(session, mode == AppMode.LOCAL))
                }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                // Background sync stays quiet; explicit actions show their own error.
            } finally {
                chatsSyncing = false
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
        remoteWorkspaces = emptyList()
        activeRemoteWorkspaceId = ""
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

    fun allLocalModels(): List<LocalModel> = ModelCatalog.models + importedModels

    fun localModelById(id: String): LocalModel? = allLocalModels().firstOrNull { it.id == id }

    fun localModelName(id: String): String? = localModelById(id)?.name

    fun localModelFile(model: LocalModel): File = File(modelsDir, model.fileName)

    fun isLocalInstalled(id: String): Boolean {
        val model = localModelById(id) ?: return false
        val file = localModelFile(model)
        return file.exists() && file.length() > 0L
    }

    fun isLocalModelLoaded(id: String): Boolean {
        if (!localLoaded) return false
        val model = localModelById(id) ?: return false
        return loadedLocalPath == localModelFile(model).absolutePath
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
        val part = File(modelsDir, model.fileName + ".part")
        downloads = downloads + (id to DownloadState(id, part.length(), model.sizeBytes, active = true))
        error = null
        info = null
        DownloadService.start(getApplication(), id)
    }

    fun cancelDownload(id: String) {
        DownloadService.cancel(getApplication(), id)
        downloads = downloads - id
        localRevision++
    }

    fun importLocalModel(uri: Uri) {
        if (importing) return
        importing = true
        importProgress = null
        error = null
        info = null
        viewModelScope.launch {
            var temp: File? = null
            try {
                val result = withContext(Dispatchers.IO) {
                    val resolver = getApplication<Application>().contentResolver
                    var display = "imported.gguf"
                    var declaredSize = -1L
                    resolver.query(
                        uri,
                        arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE),
                        null,
                        null,
                        null
                    )?.use { cursor ->
                        if (cursor.moveToFirst()) {
                            val nameIndex = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                            if (nameIndex >= 0) {
                                cursor.getString(nameIndex)?.takeIf { it.isNotBlank() }?.let { display = it }
                            }
                            val sizeIndex = cursor.getColumnIndex(OpenableColumns.SIZE)
                            if (sizeIndex >= 0 && !cursor.isNull(sizeIndex)) declaredSize = cursor.getLong(sizeIndex)
                        }
                    }
                    val target = uniqueTarget(sanitizeFileName(display))
                    val tmp = File(modelsDir, target.name + ".importing")
                    temp = tmp
                    val input = resolver.openInputStream(uri)
                        ?: throw IllegalStateException(getApplication<Application>().getString(R.string.import_failed))
                    var copied = 4L
                    input.use { ins ->
                        FileOutputStream(tmp).use { out ->
                            val header = ByteArray(4)
                            val first = ins.read(header)
                            if (first < 4 || String(header, 0, 4, Charsets.US_ASCII) != "GGUF") {
                                throw IllegalStateException(getApplication<Application>().getString(R.string.import_invalid))
                            }
                            out.write(header, 0, 4)
                            val buffer = ByteArray(1024 * 1024)
                            var lastProgress = 0f
                            while (true) {
                                val read = ins.read(buffer)
                                if (read == -1) break
                                out.write(buffer, 0, read)
                                copied += read
                                if (declaredSize > 0L) {
                                    val progress = (copied.toFloat() / declaredSize.toFloat()).coerceIn(0f, 1f)
                                    if (progress - lastProgress >= 0.01f) {
                                        lastProgress = progress
                                        mainHandler.post { importProgress = progress }
                                    }
                                }
                            }
                            out.fd.sync()
                        }
                    }
                    if (!tmp.renameTo(target)) {
                        tmp.copyTo(target, overwrite = true)
                        tmp.delete()
                    }
                    temp = null
                    ImportedFile(target, copied)
                }
                val id = "imported_" + System.currentTimeMillis()
                val model = LocalModel(
                    id = id,
                    name = result.file.name.removeSuffix(".gguf"),
                    fileName = result.file.name,
                    url = "",
                    sizeBytes = result.size,
                    summary = getApplication<Application>().getString(R.string.imported_from_phone),
                    imported = true
                )
                importedModels = importedModels + model
                saveImportedModels(importedModels)
                selectedLocalModel = id
                store.selectedLocalModel = id
                localRevision++
                info = getApplication<Application>().getString(R.string.imported_ready, model.name)
            } catch (e: CancellationException) {
                temp?.delete()
                throw e
            } catch (e: Exception) {
                temp?.delete()
                error = e.message ?: getApplication<Application>().getString(R.string.import_failed)
            } finally {
                importing = false
                importProgress = null
            }
        }
    }

    private fun sanitizeFileName(raw: String): String {
        var name = raw.substringAfterLast('/').substringAfterLast('\\').trim()
        if (name.isEmpty()) name = "imported.gguf"
        val base = if (name.endsWith(".gguf", ignoreCase = true)) name.substring(0, name.length - 5) else name
        val clean = base.replace(Regex("[^A-Za-z0-9._-]"), "_").trim('.').ifEmpty { "imported" }.take(80)
        return "$clean.gguf"
    }

    private fun uniqueTarget(fileName: String): File {
        var target = File(modelsDir, fileName)
        if (!target.exists()) return target
        val base = fileName.removeSuffix(".gguf")
        var n = 2
        while (target.exists()) {
            target = File(modelsDir, "$base-$n.gguf")
            n++
        }
        return target
    }

    private fun loadImportedModels(): List<LocalModel> {
        val out = ArrayList<LocalModel>()
        try {
            val array = JSONArray(store.importedModelsJson)
            for (i in 0 until array.length()) {
                val item = array.optJSONObject(i) ?: continue
                val id = item.optString("id", "")
                val fileName = item.optString("fileName", "")
                if (id.isEmpty() || fileName.isEmpty()) continue
                val file = File(modelsDir, fileName)
                val exists = file.exists() && file.length() > 0L
                out.add(LocalModel(
                    id = id,
                    name = item.optString("name", fileName.removeSuffix(".gguf")),
                    fileName = fileName,
                    url = "",
                    sizeBytes = if (exists) file.length() else item.optLong("sizeBytes", 0L),
                    summary = getApplication<Application>().getString(R.string.imported_from_phone),
                    imported = true
                ))
            }
        } catch (_: Exception) {
        }
        return out
    }

    private fun saveImportedModels(models: List<LocalModel>) {
        val array = JSONArray()
        for (model in models) {
            array.put(JSONObject()
                .put("id", model.id)
                .put("name", model.name)
                .put("fileName", model.fileName)
                .put("sizeBytes", model.sizeBytes))
        }
        store.importedModelsJson = array.toString()
    }

    fun deleteLocalModel(id: String) {
        val model = localModelById(id) ?: return
        val file = localModelFile(model)
        if (modelLoading && loadingLocalModelId == id) return
        if (generating && loadedLocalPath == file.absolutePath) {
            error = getApplication<Application>().getString(R.string.delete_loaded_generating)
            return
        }
        DownloadService.cancelNow(id)
        if (loadedLocalPath == file.absolutePath) {
            try {
                engine.close()
            } catch (_: Exception) {
            }
            loadedLocalPath = null
            localLoaded = false
            localReloadPending = false
            localBackend = "CPU"
        }
        file.delete()
        File(modelsDir, model.fileName + ".part").delete()
        DownloadService.clearState(id)
        downloads = downloads - id
        if (model.imported) {
            importedModels = importedModels.filterNot { it.id == id }
            saveImportedModels(importedModels)
        }
        if (selectedLocalModel == id) {
            selectedLocalModel = ""
            store.selectedLocalModel = ""
        }
        if (selectedLocalModel.isBlank()) {
            val installed = allLocalModels().firstOrNull { isLocalInstalled(it.id) }
            if (installed != null) {
                selectedLocalModel = installed.id
                store.selectedLocalModel = installed.id
            }
        }
        localRevision++
        info = getApplication<Application>().getString(R.string.model_deleted, model.name)
    }

    // ---- Preferences and engine ----

    fun toggleTheme() {
        darkTheme = !darkTheme
        store.darkTheme = darkTheme
    }

    fun toggleCrtEffect() {
        crtEffect = !crtEffect
        store.crtEffect = crtEffect
    }

    fun toggleSidebarRail() {
        sidebarRail = !sidebarRail
        store.sidebarRail = sidebarRail
    }

    fun toggleCompactMode() {
        compactMode = !compactMode
        store.compactMode = compactMode
    }

    fun saveWorkbenchWidth(width: Int) {
        workbenchWidth = width.coerceIn(200, 1600)
        store.workbenchWidth = workbenchWidth
    }

    private fun clampMaxTokensToLocalContext() {
        val clamped = maxTokens.coerceAtMost(localContext)
        if (clamped != maxTokens) {
            maxTokens = clamped
            store.maxTokens = clamped
        }
    }

    fun updateGenerationSettings(temperature: Float, topP: Float, maxTokens: Int) {
        this.temperature = temperature.coerceIn(0f, 2f)
        this.topP = topP.coerceIn(0f, 1f)
        val limit = if (mode == AppMode.LOCAL) localContext else 1048576
        this.maxTokens = maxTokens.coerceIn(0, limit)
        store.temperature = this.temperature
        store.topP = this.topP
        store.maxTokens = this.maxTokens
    }

    fun updateLocalEngineSettings(contextSize: Int, threads: Int, systemPrompt: String) {
        val newContext = contextSize.coerceIn(1024, 32768)
        val newThreads = threads.coerceIn(0, 16)
        val newPrompt = systemPrompt.trim().ifEmpty { Store.DEFAULT_LOCAL_SYSTEM_PROMPT }
        val reload = localLoaded && (newContext != localContext || newThreads != localThreads)
        localContext = newContext
        localThreads = newThreads
        localSystemPrompt = newPrompt
        store.localContext = newContext
        store.localThreads = newThreads
        store.localSystemPrompt = newPrompt
        val clampedTokens = maxTokens.coerceAtMost(newContext)
        if (clampedTokens != maxTokens) {
            maxTokens = clampedTokens
            store.maxTokens = clampedTokens
        }
        if (reload) {
            if (generating) {
                localReloadPending = true
                info = getApplication<Application>().getString(R.string.engine_settings_reload)
            } else {
                try {
                    engine.close()
                } catch (_: Exception) {
                }
                loadedLocalPath = null
                localLoaded = false
                localReloadPending = false
                localBackend = "CPU"
                info = getApplication<Application>().getString(R.string.engine_settings_reload)
            }
        } else {
            info = getApplication<Application>().getString(R.string.engine_settings_saved)
        }
    }

    fun unloadLocalModel() {
        if (generating || modelLoading) return
        try {
            engine.close()
        } catch (_: Exception) {
        }
        loadedLocalPath = null
        localLoaded = false
        localReloadPending = false
        localBackend = "CPU"
        info = "Model unloaded."
    }

    fun loadLocalModel(id: String) {
        if (generating || modelLoading) return
        val model = localModelById(id) ?: return
        val file = localModelFile(model)
        if (!file.exists() || file.length() <= 0L) {
            error = "Download the model first."
            return
        }
        selectLocalModel(id)
        if (isLocalModelLoaded(id) && !localReloadPending) return
        error = null
        info = getApplication<Application>().getString(R.string.loading_model)
        modelLoading = true
        loadingLocalModelId = id
        localLoaded = false
        loadedLocalPath = null
        viewModelScope.launch {
            try {
                withContext(Dispatchers.IO) {
                    engine.close()
                    val threads = if (localThreads > 0) localThreads else Runtime.getRuntime().availableProcessors().coerceIn(2, 4)
                    engine.load(file.absolutePath, localContext, threads)
                    loadedLocalPath = file.absolutePath
                    localReloadPending = false
                    val backend = engine.backendInfo()
                    mainHandler.post {
                        localBackend = backend
                        localLoaded = true
                    }
                }
                mainHandler.post { info = null }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                try {
                    engine.close()
                } catch (_: Exception) {
                }
                loadedLocalPath = null
                localReloadPending = false
                localLoaded = false
                localBackend = "CPU"
                error = messageFor(e)
            } finally {
                loadingLocalModelId = null
                modelLoading = false
            }
        }
    }

    // ---- Chats ----

    fun newChat(workspacePath: String? = null) {
        if (generating) stopGeneration()
        error = null
        info = null
        val id = if (mode == AppMode.LOCAL) {
            "loc_" + System.currentTimeMillis() + "_" + UUID.randomUUID().toString().replace("-", "").take(8)
        } else {
            "and_" + System.currentTimeMillis() + "_" + UUID.randomUUID().toString().replace("-", "").take(8)
        }
        val folder = workspacePath
            ?: workspaces.firstOrNull { it.id == activeWorkspaceId }?.path
            ?: ""
        val session = createSession(id, folder)
        activeChat = ActiveChat(id, "New chat", 0L, true, emptyList(), session, chatModeFrom(session, mode == AppMode.LOCAL))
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
                    activeChat = ActiveChat(summary.id, title, rev, false, rebuildMessages(session), session, chatModeFrom(session, mode == AppMode.LOCAL))
                } else {
                    val loaded = withContext(Dispatchers.IO) { localStore.get(summary.id) }
                    if (loaded == null) throw IllegalStateException("The chat is no longer on this phone.")
                    val title = loaded.optString("title", "").ifBlank { summary.title }
                    activeChat = ActiveChat(summary.id, title, 0L, false, rebuildMessages(loaded), loaded, chatModeFrom(loaded, mode == AppMode.LOCAL))
                }
                val folder = activeChat?.session?.optString("workspace", "") ?: ""
                workspaces.firstOrNull { it.matches(folder) }?.let { selectWorkspace(it.id) }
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
                    activeChat = ActiveChat(id, session.optString("title", chat.title), rev, false, rebuildMessages(session), session, chatModeFrom(session, mode == AppMode.LOCAL))
                } else {
                    val loaded = withContext(Dispatchers.IO) { localStore.get(id) }
                        ?: throw IllegalStateException("The chat is no longer on this phone.")
                    activeChat = ActiveChat(id, loaded.optString("title", chat.title), 0L, false, rebuildMessages(loaded), loaded, chatModeFrom(loaded, mode == AppMode.LOCAL))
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
                        val copy = JSONObject(current.session.toString())
                        copy.put("title", title)
                        copy.put("defaultTitle", false)
                        activeChat = current.copy(title = title, session = copy)
                    }
                    localRevision++
                    refreshLocalChats()
                } catch (e: Exception) {
                    error = messageFor(e)
                }
            }
        } else {
            viewModelScope.launch {
                val active = activeChat
                if (generating && active != null && active.id == summary.id) {
                    active.session.put("title", title)
                    active.session.put("defaultTitle", false)
                    activeChat = active.copy(title = title)
                    return@launch
                }
                try {
                    val saved = withContext(Dispatchers.IO) {
                        val (rev, session) = remote.fetchChat(summary.id)
                        session.put("title", title)
                        session.put("defaultTitle", false)
                        session.put("updatedAt", Instant.now().toString())
                        remote.saveChat(summary.id, session, rev) to session
                    }
                    val newRev = saved.first
                    val session = saved.second
                    val current = activeChat
                    if (current != null && current.id == summary.id) {
                        activeChat = current.copy(title = title, baseRev = newRev, session = session)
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

    private fun updateChatFields(
        summary: ChatSummary,
        clearActiveWhenArchived: Boolean = false,
        change: (JSONObject) -> Unit
    ) {
        error = null
        viewModelScope.launch {
            try {
                if (mode == AppMode.REMOTE) {
                    val active = activeChat
                    if (generating && active != null && active.id == summary.id) {
                        change(active.session)
                        return@launch
                    }
                    val saved = withContext(Dispatchers.IO) {
                        val (rev, session) = remote.fetchChat(summary.id)
                        change(session)
                        val newRev = remote.saveChat(summary.id, session, rev)
                        newRev to session
                    }
                    val current = activeChat
                    if (current != null && current.id == summary.id) {
                        if (clearActiveWhenArchived) activeChat = null
                        else activeChat = current.copy(baseRev = saved.first, session = saved.second)
                    }
                    refreshChats()
                } else {
                    withContext(Dispatchers.IO) {
                        localStore.update(summary.id) { change(it) }
                    }
                    val current = activeChat
                    if (current != null && current.id == summary.id) {
                        if (clearActiveWhenArchived) activeChat = null
                        else {
                            val copy = JSONObject(current.session.toString())
                            change(copy)
                            activeChat = current.copy(session = copy)
                        }
                    }
                    localRevision++
                    refreshLocalChats()
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                error = messageFor(e)
            }
        }
    }

    fun togglePin(summary: ChatSummary) {
        updateChatFields(summary) { it.put("pinned", !summary.pinned) }
    }

    fun toggleArchive(summary: ChatSummary) {
        updateChatFields(summary, clearActiveWhenArchived = !summary.archived) {
            it.put("archived", !summary.archived)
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
        streamingChatId = null
        streamingMessageId = null
        streamingText = ""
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
        val session = createSession(id, chat.session.optString("workspace", ""))
        val baseTitle = chat.title.ifBlank { "Chat" }
        val title = (baseTitle.take(50) + " (branch)")
        session.put("title", title)
        session.put("defaultTitle", false)
        val messages = JSONArray()
        for (message in picked) {
            messages.put(newMessage(message.role, message.content, null))
        }
        session.put("messages", messages)
        val parentPreferences = chat.session.optJSONObject("preferences")
        if (parentPreferences != null) session.put("preferences", JSONObject(parentPreferences.toString()))
        val fresh = ActiveChat(id, title, 0L, true, picked, session, chat.chatMode)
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

    private fun chatModeFrom(session: JSONObject, local: Boolean = false): String {
        val preferences = session.optJSONObject("preferences") ?: return "manual"
        if (preferences.optBoolean("mission", false)) return if (local) "bypass" else "mission"
        return when (val saved = preferences.optString("mode", "manual")) {
            "plan", "bypass" -> saved
            else -> "manual"
        }
    }

    private fun createSession(id: String, workspace: String = ""): JSONObject {
        val now = Instant.now().toString()
        return JSONObject()
            .put("id", id)
            .put("title", "New chat")
            .put("defaultTitle", true)
            .put("updatedAt", now)
            .put("createdAt", now)
            .put("messages", JSONArray())
            .put("workspace", workspace)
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
            val tools = parseTools(raw.optJSONArray("tools"))
            if (content.isEmpty() && tools.isEmpty()) continue
            out.add(UiMessage(raw.optString("id", "msg_$i"), role, content, tools = tools))
        }
        return out
    }

    private fun parseTools(array: JSONArray?): List<UiTool> {
        if (array == null) return emptyList()
        val out = ArrayList<UiTool>()
        for (i in 0 until array.length()) {
            val item = array.optJSONObject(i) ?: continue
            val id = item.optString("id", "")
            if (id.isEmpty()) continue
            out.add(
                UiTool(
                    id = id,
                    name = item.optString("name", ""),
                    state = item.optString("state", ""),
                    verb = item.optString("verb", ""),
                    target = item.optString("target", ""),
                    effect = item.optString("effect", ""),
                    preview = item.optString("preview", ""),
                    result = item.optString("result", "")
                )
            )
        }
        return out
    }

    private fun toolsToJson(tools: List<UiTool>): JSONArray {
        val array = JSONArray()
        for (tool in tools) {
            array.put(
                JSONObject()
                    .put("id", tool.id)
                    .put("name", tool.name)
                    .put("state", tool.state)
                    .put("verb", tool.verb)
                    .put("target", tool.target)
                    .put("effect", tool.effect)
                    .put("preview", tool.preview)
                    .put("result", tool.result)
            )
        }
        return array
    }

    private fun syncTools(chat: ActiveChat) {
        val array = chat.session.optJSONArray("messages") ?: return
        for (i in 0 until array.length()) {
            val item = array.optJSONObject(i) ?: continue
            val message = chat.messages.firstOrNull { it.id == item.optString("id", "") } ?: continue
            if (message.tools.isEmpty()) continue
            try {
                item.put("tools", toolsToJson(message.tools))
            } catch (_: Exception) {
            }
        }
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
        if (text.isEmpty() || generating || modelLoading) return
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
        streamingChatId = null
        streamingMessageId = null
        streamingText = ""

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

    private fun agentModeFor(choice: String): String = when (choice) {
        "plan" -> "plan"
        "bypass", "mission" -> "bypass"
        else -> "manual"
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
            var lastPosted = ""
            var lastPostAt = 0L
            var failure: String? = null
            var toolsSeen = false
            try {
                val newMessage = requestMessages.lastOrNull()?.second ?: ""
                val history = requestMessages.dropLast(1)
                val workspacePath = chat.session.optString("workspace", "")
                withContext(Dispatchers.IO) {
                    remote.streamAgentTurn(
                        chatId = chat.id,
                        message = newMessage,
                        model = modelId,
                        mode = agentModeFor(chat.chatMode),
                        workspacePath = workspacePath,
                        history = history,
                        thinking = null,
                        onFrame = { frame ->
                            when (frame.optString("type", "")) {
                                "delta" -> {
                                    val piece = frame.optString("text", "")
                                    if (piece.isNotEmpty()) {
                                        sb.append(piece)
                                        val snapshot = sb.toString()
                                        val now = SystemClock.uptimeMillis()
                                        if (snapshot != lastPosted && now - lastPostAt >= 80L) {
                                            lastPosted = snapshot
                                            lastPostAt = now
                                            mainHandler.post { applyStreaming(chat.id, assistantId, snapshot) }
                                        }
                                    }
                                }
                                "resync" -> {
                                    sb.setLength(0)
                                    sb.append(frame.optString("content", ""))
                                    val snapshot = sb.toString()
                                    mainHandler.post { applyStreaming(chat.id, assistantId, snapshot) }
                                }
                                "agent-tool" -> {
                                    val tool = parseToolFrame(frame.optJSONObject("tool")) ?: return@streamAgentTurn
                                    toolsSeen = true
                                    mainHandler.post { upsertAgentTool(chat.id, assistantId, tool) }
                                }
                                "notice" -> {
                                    val text = frame.optString("message", "")
                                    if (text.isNotEmpty()) mainHandler.post { info = text }
                                }
                                "done" -> {
                                    val pin = frame.optInt("tokensIn", 0)
                                    val pout = frame.optInt("tokensOut", 0)
                                    if (pin > 0) tokensIn = pin
                                    if (pout > 0) tokensOut = pout
                                }
                                "error" -> {
                                    val text = frame.optString("message", "")
                                    failure = text.ifEmpty { "The desktop could not answer." }
                                }
                            }
                        }
                    )
                }
                val finalText = sb.toString().trim()
                if (failure != null && finalText.isEmpty() && !toolsSeen) {
                    removePlaceholder(chat.id, assistantId)
                    if (!userCancelled) error = failure
                    return@launch
                }
                if (finalText.isEmpty() && !toolsSeen) {
                    removePlaceholder(chat.id, assistantId)
                    if (!userCancelled) error = "The model returned no answer."
                    return@launch
                }
                settleProposedTools(
                    chat.id, assistantId,
                    if (userCancelled) "The user stopped the reply. No change was made."
                    else "The reply ended before you answered. No change was made."
                )
                finishAssistant(chat.id, assistantId, finalText, modelId, tokensIn, tokensOut)
                persistActiveChat(chat)
                if (failure != null && !userCancelled) error = failure
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                val partial = sb.toString().trim()
                if (partial.isNotEmpty() || toolsSeen) {
                    settleProposedTools(
                        chat.id, assistantId,
                        if (userCancelled) "The user stopped the reply. No change was made."
                        else "The reply ended before you answered. No change was made."
                    )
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

    private fun parseToolFrame(item: JSONObject?): UiTool? {
        if (item == null) return null
        val id = item.optString("id", "")
        if (id.isEmpty()) return null
        return UiTool(
            id = id,
            name = item.optString("name", ""),
            state = item.optString("state", ""),
            verb = item.optString("verb", ""),
            target = item.optString("target", ""),
            effect = item.optString("effect", ""),
            preview = item.optString("preview", ""),
            result = item.optString("result", "")
        )
    }

    private fun upsertAgentTool(chatId: String, messageId: String, tool: UiTool) {
        val chat = activeChat ?: return
        if (chat.id != chatId) return
        val messages = chat.messages.map { message ->
            if (message.id != messageId) message
            else {
                val next = message.tools.toMutableList()
                val at = next.indexOfFirst { it.id == tool.id }
                if (at >= 0) next[at] = tool else next.add(tool)
                message.copy(tools = next)
            }
        }
        val updated = chat.copy(messages = messages)
        activeChat = updated
        syncTools(updated)
    }

    /** Approve or deny one tool that is waiting on the phone or the desktop assistant. */
    fun answerAgentTool(callId: String, approve: Boolean) {
        val chat = activeChat ?: return
        if (mode == AppMode.LOCAL) {
            val gate = localApprovals[callId] ?: return
            val optimistic = if (approve) "running" else "denied"
            val localUpdated = chat.copy(messages = chat.messages.map { message ->
                message.copy(tools = message.tools.map { tool ->
                    if (tool.id == callId) tool.copy(state = optimistic) else tool
                })
            })
            activeChat = localUpdated
            syncTools(localUpdated)
            gate.complete(approve)
            return
        }
        val decision = if (approve) "approve" else "deny"
        val optimistic = if (approve) "running" else "denied"
        val messages = chat.messages.map { message ->
            message.copy(tools = message.tools.map { tool ->
                if (tool.id == callId && tool.proposed) tool.copy(state = optimistic) else tool
            })
        }
        val updated = chat.copy(messages = messages)
        activeChat = updated
        syncTools(updated)
        viewModelScope.launch {
            try {
                withContext(Dispatchers.IO) { remote.approveAgent(chat.id, callId, decision) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                val current = activeChat
                if (current != null && current.id == chat.id) {
                    val reverted = current.copy(messages = current.messages.map { message ->
                        message.copy(tools = message.tools.map { tool ->
                            if (tool.id == callId && tool.state == optimistic && tool.result.isEmpty()) tool.copy(state = "proposed") else tool
                        })
                    })
                    activeChat = reverted
                    syncTools(reverted)
                }
                error = messageFor(e)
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
            val answer = StringBuilder()
            var lastPosted = ""
            var lastPostAt = 0L
            try {
                val model = localModelById(modelId) ?: throw IllegalStateException("Unknown model.")
                val file = localModelFile(model)
                if (!file.exists()) throw IllegalStateException("Download the model first.")
                val workspacePath = chat.session.optString("workspace", "")
                val project = if (workspacePath.startsWith("content://")) {
                    LocalProjectFiles(getApplication(), Uri.parse(workspacePath))
                } else null
                val toolsEnabled = project != null && project.available
                val projectName = workspaceForPath(workspacePath)?.name
                val modeName = agentModeFor(chat.chatMode)
                val system = buildLocalSystemPrompt(model, toolsEnabled, projectName, modeName)
                val scratch = requestMessages.toMutableList()
                val userText = requestMessages.lastOrNull { it.first == "user" }?.second ?: ""
                val maxRounds = if (toolsEnabled) 8 else 1
                var round = 0
                var toolsRan = 0
                var mutatingAttempted = false
                var mutatingSucceeded = false
                var nudges = 0
                while (round < maxRounds) {
                    if (userCancelled) break
                    val prompt = buildLocalPrompt(scratch, model, system)
                    val raw = StringBuilder()
                    val base = answer.toString()
                    val basePrefix = if (base.isEmpty()) "" else "$base\n\n"
                    withContext(Dispatchers.IO) {
                        ensureLocalModelLoaded(model, file)
                        val outputTokens = (if (maxTokens > 0) maxTokens else 512).coerceAtMost(localContext)
                        try {
                            engine.generate(prompt, outputTokens, temperature, topP, LocalEngine.TokenSink { piece ->
                                raw.append(piece)
                                val text = raw.toString()
                                if (toolsEnabled && LocalTools.looksCompleteToolCall(text)) {
                                    try {
                                        engine.stop()
                                    } catch (_: Exception) {
                                    }
                                }
                                val visible = if (toolsEnabled) LocalTools.partialVisibleText(visibleLocalText(text)) else visibleLocalText(text)
                                val snapshot = if (visible.isEmpty()) base else basePrefix + visible
                                val now = SystemClock.uptimeMillis()
                                if (snapshot != lastPosted && now - lastPostAt >= 80L) {
                                    lastPosted = snapshot
                                    lastPostAt = now
                                    mainHandler.post { applyStreaming(chat.id, assistantId, snapshot) }
                                }
                            })
                        } finally {
                            val backend = try {
                                engine.backendInfo()
                            } catch (_: Exception) {
                                localBackend
                            }
                            val ready = try {
                                engine.isLoaded
                            } catch (_: Exception) {
                                false
                            }
                            mainHandler.post {
                                if (ready && backend == "CPU" && localBackend == "Vulkan") {
                                    info = "The graphics driver stopped responding. The model continues on CPU."
                                }
                                localBackend = backend
                                if (!ready) localLoaded = false
                            }
                        }
                    }
                    if (userCancelled) break
                    val full = visibleLocalText(raw.toString())
                    val call = if (toolsEnabled) LocalTools.extractCall(full) else null
                    if (call == null) {
                        val piece = if (toolsEnabled) LocalTools.visibleText(full) else full
                        val claims = toolsEnabled && LocalTools.claimsFileAction(piece)
                        val wantsFiles = toolsEnabled && LocalTools.looksLikeFileRequest(userText)
                        val shouldNudge = toolsEnabled && !userCancelled && round + 1 < maxRounds && (
                            (claims && !mutatingSucceeded && !mutatingAttempted && nudges < 2) ||
                                (toolsRan == 0 && nudges == 0 && wantsFiles)
                            )
                        if (shouldNudge) {
                            nudges++
                            applyStreaming(chat.id, assistantId, answer.toString())
                            lastPosted = answer.toString()
                            scratch.add("assistant" to full.trim())
                            scratch.add("user" to LocalTools.nudgePrompt(modeName))
                            round++
                            continue
                        }
                        appendAnswer(answer, piece)
                        break
                    }
                    if (toolsEnabled) appendAnswer(answer, LocalTools.visibleText(full))
                    applyStreaming(chat.id, assistantId, answer.toString())
                    lastPosted = answer.toString()
                    val callId = "loc_" + UUID.randomUUID().toString().replace("-", "").take(10)
                    val meta = localToolMeta(call)
                    val mutating = call.name in LocalTools.MUTATING
                    toolsRan++
                    if (mutating) mutatingAttempted = true
                    var ok: Boolean
                    var resultText: String
                    if (mutating && modeName == "plan") {
                        ok = false
                        resultText = "Plan mode is active. No file was changed. Only list_files, read_file and search_files are allowed."
                        upsertAgentTool(chat.id, assistantId, UiTool(callId, call.name, "denied", meta.runVerb, meta.target, meta.effect, meta.preview, resultText))
                    } else {
                        val needsApproval = mutating && modeName == "manual"
                        upsertAgentTool(chat.id, assistantId, UiTool(callId, call.name, if (needsApproval) "proposed" else "running", meta.runVerb, meta.target, meta.effect, meta.preview, ""))
                        var approved = true
                        if (needsApproval) {
                            val gate = CompletableDeferred<Boolean>()
                            localApprovals[callId] = gate
                            try {
                                approved = gate.await()
                            } finally {
                                localApprovals.remove(callId)
                            }
                        }
                        if (!approved || userCancelled) {
                            ok = false
                            resultText = if (userCancelled) "The user stopped the reply. No change was made." else "The user denied this tool. No change was made."
                            upsertAgentTool(chat.id, assistantId, UiTool(callId, call.name, "denied", meta.runVerb, meta.target, meta.effect, meta.preview, resultText))
                        } else {
                            upsertAgentTool(chat.id, assistantId, UiTool(callId, call.name, "running", meta.runVerb, meta.target, meta.effect, meta.preview, ""))
                            val result = withContext(Dispatchers.IO) { runLocalTool(project!!, call) }
                            ok = result.ok
                            resultText = result.text
                            if (ok && mutating) mutatingSucceeded = true
                            upsertAgentTool(chat.id, assistantId, UiTool(callId, call.name, if (ok) "done" else "error", if (ok) meta.doneVerb else meta.failVerb, meta.target, meta.effect, meta.preview, resultText.take(1500)))
                        }
                    }
                    scratch.add("assistant" to full.trim())
                    scratch.add("user" to if (ok) {
                        "Tool result for ${call.name}:\n${resultText.take(6000)}\n\nCall another tool if you need it, or give your final answer to the user without a tool block."
                    } else {
                        "Tool error for ${call.name}: $resultText\n\nDo not claim it worked. Try a different tool call or tell the user clearly what failed."
                    })
                    round++
                }
                val finalText = answer.toString().trim()
                val toolsSeen = activeChat?.messages?.firstOrNull { it.id == assistantId }?.tools?.isNotEmpty() == true
                if (finalText.isEmpty() && !toolsSeen) {
                    removePlaceholder(chat.id, assistantId)
                    if (!userCancelled) error = "The model returned no answer."
                    persistActiveChat(chat)
                    return@launch
                }
                finishAssistant(chat.id, assistantId, finalText, modelId, 0, 0)
                persistActiveChat(chat)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                val partial = answer.toString().trim()
                val toolsSeen = activeChat?.messages?.firstOrNull { it.id == assistantId }?.tools?.isNotEmpty() == true
                if (partial.isNotEmpty() || toolsSeen) {
                    finishAssistant(chat.id, assistantId, partial, modelId, 0, 0)
                    persistActiveChat(chat)
                    if (!userCancelled) error = messageFor(e)
                } else {
                    removePlaceholder(chat.id, assistantId)
                    if (!userCancelled) error = messageFor(e)
                    persistActiveChat(chat)
                }
            } finally {
                localApprovals.clear()
                modelLoading = false
                generating = false
            }
        }
    }

    private suspend fun ensureLocalModelLoaded(model: LocalModel, file: File) {
        if (loadedLocalPath == file.absolutePath && engine.isLoaded && !localReloadPending) return
        withContext(Dispatchers.Main) {
            modelLoading = true
            info = "Loading ${model.name}…"
        }
        try {
            engine.close()
            val threads = if (localThreads > 0) localThreads else Runtime.getRuntime().availableProcessors().coerceIn(2, 4)
            engine.load(file.absolutePath, localContext, threads)
            loadedLocalPath = file.absolutePath
            localReloadPending = false
            val backend = engine.backendInfo()
            withContext(Dispatchers.Main) {
                localBackend = backend
                localLoaded = true
                modelLoading = false
                info = null
            }
        } catch (e: Exception) {
            withContext(Dispatchers.Main) {
                modelLoading = false
                info = null
            }
            throw e
        }
    }

    private data class LocalToolMeta(
        val target: String,
        val effect: String,
        val preview: String,
        val runVerb: String,
        val doneVerb: String,
        val failVerb: String
    )

    private fun localToolMeta(call: LocalToolCall): LocalToolMeta {
        val args = call.args
        val path = LocalTools.argString(args, "path", "file_path", "file").trim()
        return when (call.name) {
            "list_files" -> LocalToolMeta(path.ifEmpty { "project root" }, "Lists the files in the project folder.", path, "Searching for files", "Searched for files", "Couldn't search for files")
            "read_file" -> LocalToolMeta(path.ifEmpty { "file" }, "Reads a file from the project folder.", path, "Reading a file", "Read a file", "Couldn't read the file")
            "search_files" -> {
                val query = LocalTools.argString(args, "query", "pattern", "text")
                LocalToolMeta(query.ifEmpty { "project" }, "Searches inside the project files.", query, "Searching inside files", "Searched inside files", "Couldn't search inside files")
            }
            "write_file" -> LocalToolMeta(path.ifEmpty { "file" }, "Creates or replaces this file in the project folder.", path, "Writing a file", "Wrote a file", "Couldn't write the file")
            "edit_file" -> LocalToolMeta(path.ifEmpty { "file" }, "Changes this file in the project folder.", path, "Changing a file", "Changed a file", "Couldn't change the file")
            else -> LocalToolMeta(call.name.take(60), "Uses a tool.", "", "Using a tool", "Used a tool", "The tool failed")
        }
    }

    private fun runLocalTool(project: LocalProjectFiles, call: LocalToolCall): LocalToolResult {
        return try {
            val args = call.args
            val text = when (call.name) {
                "list_files" -> project.list(LocalTools.argString(args, "path", "folder", "dir"))
                "read_file" -> project.read(
                    LocalTools.argString(args, "path", "file_path", "file"),
                    LocalTools.argInt(args, "start_line", "from_line"),
                    LocalTools.argInt(args, "end_line", "to_line")
                )
                "search_files" -> project.search(
                    LocalTools.argString(args, "query", "pattern", "text"),
                    LocalTools.argString(args, "path", "folder", "dir")
                )
                "write_file" -> project.write(
                    LocalTools.argString(args, "path", "file_path", "file"),
                    LocalTools.argString(args, "content", "text")
                )
                "edit_file" -> project.edit(
                    LocalTools.argString(args, "path", "file_path", "file"),
                    LocalTools.argString(args, "old_text", "old", "search"),
                    LocalTools.argString(args, "new_text", "new", "replace")
                )
                else -> throw IllegalStateException("Unknown tool \"${call.name}\". Use list_files, read_file, search_files, write_file or edit_file.")
            }
            LocalToolResult(true, text)
        } catch (e: Exception) {
            LocalToolResult(false, e.message ?: "The tool failed.")
        }
    }

    private fun appendAnswer(answer: StringBuilder, piece: String) {
        val clean = piece.trim()
        if (clean.isEmpty()) return
        if (answer.isNotEmpty()) answer.append("\n\n")
        answer.append(clean)
    }

    private fun buildLocalSystemPrompt(model: LocalModel, toolsEnabled: Boolean, projectName: String?, modeName: String): String {
        val base = localSystemPrompt.ifBlank { Store.DEFAULT_LOCAL_SYSTEM_PROMPT }
        val extra = LocalTools.systemPrompt(toolsEnabled, projectName, modeName)
        return if (extra.isBlank()) base else base + "\n\n" + extra
    }

    fun stopGeneration() {
        if (!generating) return
        userCancelled = true
        if (mode == AppMode.REMOTE) {
            val chatId = streamingChatId ?: activeChat?.id
            if (!chatId.isNullOrEmpty()) {
                viewModelScope.launch {
                    try {
                        withContext(Dispatchers.IO) { remote.stopAgent(chatId) }
                    } catch (_: Exception) {
                    }
                }
            }
            remote.cancelStream()
        } else {
            for ((_, gate) in localApprovals) {
                try {
                    gate.complete(false)
                } catch (_: Exception) {
                }
            }
            try {
                engine.stop()
            } catch (_: Exception) {
            }
        }
    }

    private fun disablesThinking(model: LocalModel): Boolean =
        model.thinking || (model.imported && model.fileName.contains("qwen3", ignoreCase = true) &&
            !model.fileName.contains("2507", ignoreCase = true) &&
            !model.fileName.contains("coder", ignoreCase = true))

    /** Drops a leading Qwen3 think block from streamed or final local output. */
    private fun visibleLocalText(raw: String): String {
        val start = raw.indexOfFirst { !it.isWhitespace() }
        if (start < 0) return ""
        val text = raw.substring(start)
        if (text.startsWith("<think>", ignoreCase = true)) {
            val end = text.indexOf("</think>", startIndex = 7, ignoreCase = true)
            return if (end < 0) "" else text.substring(end + 8).trimStart()
        }
        if (text.length < 7 && "<think>".startsWith(text, ignoreCase = true)) return ""
        return raw
    }

    private fun buildLocalPrompt(messages: List<Pair<String, String>>, model: LocalModel, system: String): String {
        val recent = ArrayList<Pair<String, String>>()
        val outputTokens = (if (maxTokens > 0) maxTokens else 512).coerceAtMost(localContext)
        val historyTokens = (localContext - outputTokens).coerceAtLeast(512)
        var budget = historyTokens * 3
        for (i in messages.indices.reversed()) {
            val (role, content) = messages[i]
            if (recent.isNotEmpty() && content.length > budget) break
            recent.add(0, role to content)
            budget -= content.length
            if (budget <= 0) break
        }
        val sb = StringBuilder()
        when (promptFormatFor(model)) {
            LocalPromptFormat.GRANITE -> {
                // IBM Granite Code chat template: System / Question / Answer blocks.
                sb.append("System:\n").append(system).append("\n\n")
                for ((role, content) in recent) {
                    val label = if (role == "assistant") "Answer:" else "Question:"
                    sb.append(label).append("\n").append(content).append("\n\n")
                }
                sb.append("Answer:\n")
            }
            LocalPromptFormat.SEED_CODER -> {
                // Seed-Coder chat template: begin token, role, newline, content, end token for each message.
                val bos = "<[begin\u2581of\u2581sentence]>"
                val eos = "<[end\u2581of\u2581sentence]>"
                sb.append(bos).append("system\n").append(system.trim()).append(eos)
                for ((role, content) in recent) {
                    sb.append(bos).append(role).append("\n").append(content.trim()).append(eos)
                }
                sb.append(bos).append("assistant\n")
            }
            LocalPromptFormat.CHAT_ML -> {
                sb.append("<|im_start|>system\n").append(system).append("<|im_end|>\n")
                for ((role, content) in recent) {
                    sb.append("<|im_start|>").append(role).append("\n").append(content).append("<|im_end|>\n")
                }
                sb.append("<|im_start|>assistant\n")
                // Qwen3 thinks by default. An empty think block turns thinking off (hard switch).
                if (disablesThinking(model)) sb.append("<think>\n\n</think>\n\n")
            }
        }
        return sb.toString()
    }

    private fun promptFormatFor(model: LocalModel): LocalPromptFormat =
        if (model.promptFormat != LocalPromptFormat.CHAT_ML) model.promptFormat
        else if (model.imported && model.fileName.contains("granite", ignoreCase = true)) LocalPromptFormat.GRANITE
        else if (model.imported && model.fileName.contains("seed-coder", ignoreCase = true)) LocalPromptFormat.SEED_CODER
        else LocalPromptFormat.CHAT_ML

    private fun applyStreaming(chatId: String, messageId: String, snapshot: String) {
        val chat = activeChat ?: return
        if (chat.id != chatId) return
        streamingChatId = chatId
        streamingMessageId = messageId
        streamingText = snapshot
    }

    private fun clearStreaming(chatId: String, messageId: String) {
        if (streamingChatId == chatId && streamingMessageId == messageId) {
            streamingChatId = null
            streamingMessageId = null
            streamingText = ""
        }
    }

    private fun removePlaceholder(chatId: String, messageId: String) {
        val chat = activeChat ?: return
        if (chat.id != chatId) return
        clearStreaming(chatId, messageId)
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

    /** A remote turn that ends or is stopped leaves no approval card behind: a tool still waiting for an answer is closed. */
    private fun settleProposedTools(chatId: String, messageId: String, result: String) {
        val chat = activeChat ?: return
        if (chat.id != chatId) return
        var changed = false
        val messages = chat.messages.map { message ->
            if (message.id != messageId || message.tools.none { it.proposed }) message
            else {
                changed = true
                message.copy(tools = message.tools.map { tool ->
                    if (tool.proposed) tool.copy(state = "denied", result = result) else tool
                })
            }
        }
        if (!changed) return
        val updated = chat.copy(messages = messages)
        activeChat = updated
        syncTools(updated)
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
        clearStreaming(chatId, messageId)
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
                pendingRemoteSave = true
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
                } finally {
                    pendingRemoteSave = false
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
        try {
            engine.close()
        } catch (_: Exception) {
        }
        super.onCleared()
    }
}
