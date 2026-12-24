package ai.nostroma.android.data

import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.IOException
import java.io.InputStream
import java.io.InputStreamReader
import java.io.OutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.nio.charset.StandardCharsets

/** LAN client for a paired desktop: pairing, chats through /mirror and streaming through /v1. */
class RemoteClient(private val store: Store) {
    @Volatile
    private var activeStream: HttpURLConnection? = null

    data class HttpResult(val code: Int, val body: String) {
        val isSuccess: Boolean get() = code in 200..299
    }

    private fun normalizeBaseUrl(raw: String): String {
        var value = raw.trim()
        while (value.endsWith("/")) value = value.dropLast(1)
        return value
    }

    fun claim(baseUrl: String, code: String, deviceName: String, deviceId: String): JSONObject {
        val url = normalizeBaseUrl(baseUrl) + "/pair/claim"
        val body = JSONObject()
            .put("code", code)
            .put("deviceName", deviceName)
            .put("deviceId", deviceId)
            .toString()
        val result = request("POST", url, body, emptyMap(), auth = false)
        if (!result.isSuccess) throw ApiException(result.code, errorMessage(result))
        return JSONObject(result.body)
    }

    fun fetchModels(): List<ModelOption> {
        val result = get("/v1/models")
        if (!result.isSuccess) throw ApiException(result.code, errorMessage(result))
        val root = JSONObject(result.body)
        val data = root.optJSONArray("data") ?: return emptyList()
        val models = ArrayList<ModelOption>()
        for (i in 0 until data.length()) {
            val item = data.optJSONObject(i) ?: continue
            val id = item.optString("id", "")
            if (id.isEmpty()) continue
            val label = item.optJSONObject("meta")?.optString("label", "").orEmpty().ifEmpty { id }
            models.add(ModelOption(id, label))
        }
        return models
    }

    fun fetchChats(): List<ChatSummary> {
        val result = get("/mirror/chats")
        if (!result.isSuccess) throw ApiException(result.code, errorMessage(result))
        val root = JSONObject(result.body)
        val array = root.optJSONArray("chats") ?: return emptyList()
        val chats = ArrayList<ChatSummary>()
        for (i in 0 until array.length()) {
            val item = array.optJSONObject(i) ?: continue
            val id = item.optString("id", "")
            if (id.isEmpty()) continue
            val title = item.optString("title", "").ifBlank { "New conversation" }
            chats.add(
                ChatSummary(
                    id = id,
                    rev = item.optLong("rev", 0L),
                    title = title,
                    updatedAt = item.optString("updatedAt", ""),
                    createdAt = item.optString("createdAt", ""),
                    pinned = item.optBoolean("pinned", false),
                    archived = item.optBoolean("archived", false),
                    workspace = item.optString("workspace", "")
                )
            )
        }
        return chats
    }

    fun fetchChat(id: String): Pair<Long, JSONObject> {
        val result = get("/mirror/chats/" + Uri.encode(id))
        if (!result.isSuccess) throw ApiException(result.code, errorMessage(result))
        val root = JSONObject(result.body)
        val session = root.optJSONObject("session") ?: throw IllegalStateException("The desktop returned an empty chat.")
        return Pair(root.optLong("rev", 0L), session)
    }

    fun saveChat(id: String, session: JSONObject, baseRev: Long): Long {
        val result = request(
            "PUT",
            "/mirror/chats/" + Uri.encode(id),
            session.toString(),
            mapOf("x-nostroma-base-rev" to baseRev.toString()),
            auth = true
        )
        if (result.code == 409) {
            val message = try {
                JSONObject(result.body).optString("error", "")
            } catch (_: Exception) {
                ""
            }
            throw ApiException(409, message.ifEmpty { "This chat changed on the desktop. Reopen it to get the latest copy." })
        }
        if (!result.isSuccess) throw ApiException(result.code, errorMessage(result))
        return JSONObject(result.body).optLong("rev", baseRev)
    }

    fun deleteChat(id: String) {
        val result = delete("/mirror/chats/" + Uri.encode(id))
        if (!result.isSuccess) throw ApiException(result.code, errorMessage(result))
    }

    /** Streams one reply. Calls [onDelta] on the calling thread for each text piece. */
    fun streamChat(
        model: String,
        messages: List<Pair<String, String>>,
        temperature: Float,
        topP: Float,
        maxTokens: Int,
        onDelta: (String) -> Unit,
        onUsage: ((Int, Int) -> Unit)? = null
    ) {
        val wire = JSONArray()
        for ((role, content) in messages) {
            wire.put(JSONObject().put("role", role).put("content", content))
        }
        val requestBody = JSONObject()
            .put("model", model)
            .put("messages", wire)
            .put("stream", true)
            .put("temperature", temperature.toDouble())
            .put("top_p", topP.toDouble())
            .put("max_tokens", maxTokens)
            .toString()

        val url = URL(store.baseUrl + "/v1/chat/completions")
        val connection = url.openConnection() as HttpURLConnection
        activeStream = connection
        try {
            connection.requestMethod = "POST"
            connection.connectTimeout = 15000
            connection.readTimeout = 180000
            connection.doOutput = true
            connection.setRequestProperty("Content-Type", "application/json; charset=utf-8")
            connection.setRequestProperty("Accept", "text/event-stream")
            connection.setRequestProperty("Authorization", "Bearer " + store.token)
            connection.setRequestProperty("X-Nostroma-Client", "Nostroma Android")
            val bytes = requestBody.toByteArray(StandardCharsets.UTF_8)
            connection.setFixedLengthStreamingMode(bytes.size)
            connection.outputStream.use { out: OutputStream -> out.write(bytes) }

            val code = connection.responseCode
            if (code !in 200..299) {
                val errorBody = readAll(connection.errorStream)
                throw ApiException(code, errorMessage(HttpResult(code, errorBody)))
            }
            BufferedReader(InputStreamReader(connection.inputStream, StandardCharsets.UTF_8)).use { reader ->
                while (true) {
                    val line = reader.readLine() ?: break
                    if (!line.startsWith("data:")) continue
                    val data = line.substring(5).trim()
                    if (data.isEmpty()) continue
                    if (data == "[DONE]") break
                    val chunk = try {
                        JSONObject(data)
                    } catch (_: Exception) {
                        continue
                    }
                    val usage = chunk.optJSONObject("usage")
                    if (usage != null && onUsage != null) {
                        val prompt = usage.optInt("prompt_tokens", 0)
                        val completion = usage.optInt("completion_tokens", 0)
                        if (prompt > 0 || completion > 0) onUsage(prompt, completion)
                    }
                    val choices = chunk.optJSONArray("choices") ?: continue
                    if (choices.length() == 0) continue
                    val delta = choices.optJSONObject(0)?.optJSONObject("delta") ?: continue
                    val piece = delta.optString("content", "")
                    if (piece.isNotEmpty()) onDelta(piece)
                }
            }
        } finally {
            if (activeStream === connection) activeStream = null
            connection.disconnect()
        }
    }

    fun cancelStream() {
        val current = activeStream
        try {
            current?.disconnect()
        } catch (_: Exception) {
        }
    }

    /** Runs one turn through the paired desktop's coding assistant and streams its NDJSON frames. */
    fun streamAgentTurn(
        chatId: String,
        message: String,
        model: String,
        mode: String,
        workspacePath: String,
        history: List<Pair<String, String>>,
        thinking: String?,
        onFrame: (JSONObject) -> Unit
    ) {
        val wire = JSONArray()
        for ((role, content) in history) wire.put(JSONObject().put("role", role).put("content", content))
        val request = JSONObject()
            .put("chatId", chatId)
            .put("message", message)
            .put("model", model)
            .put("mode", mode)
            .put("workspacePath", workspacePath)
            .put("history", wire)
        if (!thinking.isNullOrBlank()) request.put("thinking", thinking)
        val url = URL(store.baseUrl + "/remote/agent/turn")
        val connection = url.openConnection() as HttpURLConnection
        activeStream = connection
        try {
            connection.requestMethod = "POST"
            connection.connectTimeout = 15000
            connection.readTimeout = 600000
            connection.doOutput = true
            connection.setRequestProperty("Content-Type", "application/json; charset=utf-8")
            connection.setRequestProperty("Accept", "application/x-ndjson")
            connection.setRequestProperty("Authorization", "Bearer " + store.token)
            connection.setRequestProperty("X-Nostroma-Client", "Nostroma Android")
            val bytes = request.toString().toByteArray(StandardCharsets.UTF_8)
            connection.setFixedLengthStreamingMode(bytes.size)
            connection.outputStream.use { out: OutputStream -> out.write(bytes) }
            val code = connection.responseCode
            if (code !in 200..299) {
                val errorBody = readAll(connection.errorStream)
                throw ApiException(code, errorMessage(HttpResult(code, errorBody)))
            }
            BufferedReader(InputStreamReader(connection.inputStream, StandardCharsets.UTF_8)).use { reader ->
                while (true) {
                    val line = reader.readLine() ?: break
                    val trimmed = line.trim()
                    if (trimmed.isEmpty()) continue
                    val frame = try {
                        JSONObject(trimmed)
                    } catch (_: Exception) {
                        continue
                    }
                    onFrame(frame)
                }
            }
        } finally {
            if (activeStream === connection) activeStream = null
            connection.disconnect()
        }
    }

    fun approveAgent(chatId: String, callId: String, decision: String) {
        val body = JSONObject().put("chatId", chatId).put("callId", callId).put("decision", decision).toString()
        val result = request("POST", "/remote/agent/approve", body, emptyMap(), auth = true)
        if (!result.isSuccess) throw ApiException(result.code, errorMessage(result))
    }

    fun stopAgent(chatId: String) {
        val body = JSONObject().put("chatId", chatId).toString()
        val result = request("POST", "/remote/agent/stop", body, emptyMap(), auth = true)
        if (!result.isSuccess) throw ApiException(result.code, errorMessage(result))
    }

    // ---- Remote screens ----

    fun fetchEngine(): RemoteEngineInfo {
        val root = getJson("/remote/engine")
        val server = root.optJSONObject("server") ?: JSONObject()
        val engine = root.optJSONObject("engine") ?: JSONObject()
        val config = root.optJSONObject("config") ?: JSONObject()
        val hardware = root.optJSONObject("hardware") ?: JSONObject()
        val runtime = root.optJSONObject("runtime") ?: JSONObject()
        val gpus = ArrayList<String>()
        hardware.optJSONArray("gpus")?.let { array ->
            for (i in 0 until array.length()) {
                val gpu = array.optJSONObject(i) ?: continue
                val name = gpu.optString("name", "GPU")
                val vram = gpu.optDoubleOrNull("vramGb")
                gpus.add(if (vram != null) String.format("%.1f GB · %s", vram, name) else name)
            }
        }
        val memory = runtime.optJSONObject("memory")
        return RemoteEngineInfo(
            desktopName = root.optString("desktopName", "Nostroma"),
            version = root.optString("version", ""),
            serverRunning = server.optBoolean("running", false),
            serverStatus = server.optString("status", ""),
            serverPort = server.optIntOrNull("port"),
            serverModelId = server.optStringOrNull("modelId"),
            serverStartedAt = server.optStringOrNull("startedAt"),
            serverBinary = server.optStringOrNull("binary"),
            serverError = server.optStringOrNull("error"),
            engineVersion = engine.optStringOrNull("version"),
            backend = engine.optStringOrNull("backend") ?: hardware.optStringOrNull("backend"),
            uptimeSec = engine.optInt("uptimeSec", 0),
            context = config.optStringOrNull("context"),
            priority = config.optStringOrNull("priority"),
            dirty = config.optBoolean("dirty", false),
            accelerator = hardware.optStringOrNull("accelerator"),
            ramTotalGb = hardware.optDoubleOrNull("ramTotalGb"),
            cpuCores = hardware.optIntOrNull("cpuCores"),
            gpus = gpus,
            runtimeMode = runtime.optStringOrNull("mode"),
            runtimeFits = memory?.optBoolean("fits", true) ?: true,
            instances = parseInstances(runtime.optJSONArray("instances"))
        )
    }

    fun fetchRemoteModels(): RemoteModelsInfo {
        return parseModelsInfo(getJson("/remote/models"))
    }

    fun unloadRemoteModel(): RemoteModelsInfo {
        val result = request("POST", "/remote/models/unload", "{}", emptyMap(), auth = true)
        if (!result.isSuccess) throw ApiException(result.code, errorMessage(result))
        return parseModelsInfo(JSONObject(result.body))
    }

    fun fetchSkills(): List<RemoteSkill> {
        val array = getJson("/remote/skills").optJSONArray("skills") ?: return emptyList()
        val out = ArrayList<RemoteSkill>()
        for (i in 0 until array.length()) {
            val item = array.optJSONObject(i) ?: continue
            val id = item.optString("id", "")
            if (id.isEmpty()) continue
            val triggers = ArrayList<String>()
            item.optJSONArray("triggers")?.let { list ->
                for (t in 0 until list.length()) {
                    val trigger = list.optString(t, "")
                    if (trigger.isNotEmpty()) triggers.add(trigger)
                }
            }
            out.add(
                RemoteSkill(
                    id = id,
                    name = item.optString("name", id),
                    description = item.optString("description", ""),
                    source = item.optString("source", ""),
                    enabled = item.optBoolean("enabled", true),
                    triggers = triggers,
                    useCount = item.optInt("useCount", 0),
                    lastUsedAt = item.optStringOrNull("lastUsedAt")
                )
            )
        }
        return out
    }

    fun setSkillEnabled(id: String, enabled: Boolean): List<RemoteSkill> {
        val body = JSONObject().put("enabled", enabled).toString()
        val result = request("PATCH", "/remote/skills/" + Uri.encode(id), body, emptyMap(), auth = true)
        if (!result.isSuccess) throw ApiException(result.code, errorMessage(result))
        val array = JSONObject(result.body).optJSONArray("skills") ?: return emptyList()
        val out = ArrayList<RemoteSkill>()
        for (i in 0 until array.length()) {
            val item = array.optJSONObject(i) ?: continue
            val skillId = item.optString("id", "")
            if (skillId.isEmpty()) continue
            val triggers = ArrayList<String>()
            item.optJSONArray("triggers")?.let { list ->
                for (t in 0 until list.length()) {
                    val trigger = list.optString(t, "")
                    if (trigger.isNotEmpty()) triggers.add(trigger)
                }
            }
            out.add(
                RemoteSkill(
                    id = skillId,
                    name = item.optString("name", skillId),
                    description = item.optString("description", ""),
                    source = item.optString("source", ""),
                    enabled = item.optBoolean("enabled", true),
                    triggers = triggers,
                    useCount = item.optInt("useCount", 0),
                    lastUsedAt = item.optStringOrNull("lastUsedAt")
                )
            )
        }
        return out
    }

    fun fetchTasks(): List<RemoteTask> {
        val array = getJson("/remote/tasks").optJSONArray("tasks") ?: return emptyList()
        return parseTasks(array)
    }

    fun taskAction(id: String, action: String): List<RemoteTask>? {
        val result = request("POST", "/remote/tasks/" + Uri.encode(id) + "/" + action, "{}", emptyMap(), auth = true)
        if (!result.isSuccess) throw ApiException(result.code, errorMessage(result))
        val array = JSONObject(result.body).optJSONArray("tasks") ?: return null
        return parseTasks(array)
    }

    fun fetchWorkspaces(): List<RemoteWorkspace> {
        val array = getJson("/remote/workspaces").optJSONArray("workspaces") ?: return emptyList()
        val out = ArrayList<RemoteWorkspace>()
        for (i in 0 until array.length()) {
            val workspace = parseWorkspace(array.optJSONObject(i) ?: continue) ?: continue
            out.add(workspace)
        }
        return out
    }

    fun addWorkspace(path: String): RemoteWorkspace {
        val body = JSONObject().put("path", path).toString()
        val result = request("POST", "/remote/workspaces", body, emptyMap(), auth = true)
        if (!result.isSuccess) throw ApiException(result.code, errorMessage(result))
        val root = JSONObject(result.body)
        return parseWorkspace(root.optJSONObject("workspace") ?: JSONObject())
            ?: throw IllegalStateException("The desktop did not return the workspace.")
    }

    fun updateWorkspace(id: String, name: String? = null, archived: Boolean? = null): RemoteWorkspace {
        val patch = JSONObject()
        if (name != null) patch.put("name", name)
        if (archived != null) patch.put("archived", archived)
        val result = request("PATCH", "/remote/workspaces/" + Uri.encode(id), patch.toString(), emptyMap(), auth = true)
        if (!result.isSuccess) throw ApiException(result.code, errorMessage(result))
        val root = JSONObject(result.body)
        return parseWorkspace(root.optJSONObject("workspace") ?: JSONObject())
            ?: throw IllegalStateException("The desktop did not return the workspace.")
    }

    fun deleteWorkspace(id: String) {
        val result = request("DELETE", "/remote/workspaces/" + Uri.encode(id), null, emptyMap(), auth = true)
        if (!result.isSuccess) throw ApiException(result.code, errorMessage(result))
    }

    private fun parseWorkspace(item: JSONObject): RemoteWorkspace? {
        val id = item.optString("id", "")
        if (id.isEmpty()) return null
        val aliases = ArrayList<String>()
        item.optJSONArray("aliases")?.let { list ->
            for (i in 0 until list.length()) {
                val alias = list.optString(i, "")
                if (alias.isNotEmpty()) aliases.add(alias)
            }
        }
        return RemoteWorkspace(
            id = id,
            name = item.optString("name", id),
            path = item.optString("path", ""),
            color = item.optStringOrNull("color"),
            archived = item.optBoolean("archived", false),
            aliases = aliases
        )
    }

    fun fetchMonitor(): RemoteMonitorInfo {
        val root = getJson("/remote/monitor")
        val queue = root.optJSONObject("queue")
        val context = root.optJSONObject("context")
        val totals = root.optJSONObject("totals")
        val hardware = root.optJSONObject("hardware") ?: JSONObject()
        val engine = root.optJSONObject("engine")
        val requests = ArrayList<RemoteRequest>()
        root.optJSONArray("requests")?.let { array ->
            for (i in 0 until array.length()) {
                val item = array.optJSONObject(i) ?: continue
                requests.add(
                    RemoteRequest(
                        id = item.optString("id", "req_$i"),
                        at = item.optStringOrNull("at"),
                        state = item.optString("state", ""),
                        model = item.optStringOrNull("model"),
                        tokensIn = item.optIntOrNull("tokensIn"),
                        tokensOut = item.optIntOrNull("tokensOut"),
                        tps = item.optDoubleOrNull("tps"),
                        durationMs = item.optIntOrNull("durationMs"),
                        error = item.optStringOrNull("error")
                    )
                )
            }
        }
        val history = ArrayList<Double>()
        root.optJSONArray("history")?.let { array ->
            for (i in 0 until array.length()) {
                val item = array.optJSONObject(i) ?: continue
                history.add(item.optDouble("outputTps", 0.0).takeIf { !it.isNaN() } ?: 0.0)
            }
        }
        return RemoteMonitorInfo(
            phase = root.optString("phase", "idle"),
            phaseLabel = root.optString("phaseLabel", ""),
            variantId = root.optStringOrNull("variantId"),
            outputTps = root.optDouble("outputTps", 0.0).takeIf { !it.isNaN() } ?: 0.0,
            promptTps = root.optDouble("promptTps", 0.0).takeIf { !it.isNaN() } ?: 0.0,
            queueRunning = queue?.optInt("running", 0) ?: 0,
            queueWaiting = queue?.optInt("waiting", 0) ?: 0,
            contextUsed = context?.optInt("usedTokens", 0) ?: 0,
            contextMax = context?.optInt("maxTokens", 0) ?: 0,
            contextPct = context?.optDouble("pct", 0.0)?.takeIf { !it.isNaN() } ?: 0.0,
            totalsRequests = totals?.optInt("requests", 0) ?: 0,
            totalsTokensIn = totals?.optInt("tokensIn", 0) ?: 0,
            totalsTokensOut = totals?.optInt("tokensOut", 0) ?: 0,
            totalsAvgTps = totals?.optDouble("avgTps", 0.0)?.takeIf { !it.isNaN() } ?: 0.0,
            totalsTtftMs = totals?.optInt("ttftMs", 0) ?: 0,
            gpuLoad = hardware.optDoubleOrNull("gpuLoad"),
            vramUsedGb = hardware.optDoubleOrNull("vramUsedGb"),
            vramTotalGb = hardware.optDoubleOrNull("vramTotalGb"),
            ramUsedGb = hardware.optDoubleOrNull("ramUsedGb"),
            ramTotalGb = hardware.optDoubleOrNull("ramTotalGb"),
            gpuTempC = hardware.optDoubleOrNull("gpuTempC"),
            tempLimitC = hardware.optDoubleOrNull("tempLimitC"),
            powerW = hardware.optDoubleOrNull("powerW"),
            cpuLoad = hardware.optDoubleOrNull("cpuLoad"),
            cpuTempC = hardware.optDoubleOrNull("cpuTempC"),
            engineRunning = engine?.optBoolean("running", false) ?: false,
            engineStatus = engine?.optStringOrNull("status"),
            engineModelId = engine?.optStringOrNull("modelId"),
            requests = requests,
            history = history
        )
    }

    private fun parseInstances(array: JSONArray?): List<RemoteInstance> {
        val out = ArrayList<RemoteInstance>()
        if (array == null) return out
        for (i in 0 until array.length()) {
            val item = array.optJSONObject(i) ?: continue
            val id = item.optString("id", "")
            if (id.isEmpty()) continue
            val context = item.optJSONObject("context")
            out.add(
                RemoteInstance(
                    id = id,
                    variantId = item.optString("variantId", id),
                    name = item.optString("name", item.optString("family", id)),
                    apiModelId = item.optString("apiModelId", id),
                    status = item.optString("status", ""),
                    phase = item.optString("phase", ""),
                    tokensUsed = context?.optInt("usedTokens", 0) ?: 0,
                    maxTokens = context?.optInt("maxTokens", 0) ?: 0,
                    active = item.optInt("active", 0),
                    queued = item.optInt("queued", 0),
                    memoryGb = item.optDoubleOrNull("memoryGb")
                )
            )
        }
        return out
    }

    private fun parseModelsInfo(root: JSONObject): RemoteModelsInfo {
        val variants = ArrayList<RemoteVariant>()
        root.optJSONArray("variants")?.let { array ->
            for (i in 0 until array.length()) {
                val item = array.optJSONObject(i) ?: continue
                val id = item.optString("id", "")
                if (id.isEmpty()) continue
                variants.add(
                    RemoteVariant(
                        id = id,
                        name = item.optString("name", id),
                        family = item.optString("family", ""),
                        quant = item.optString("quant", ""),
                        state = item.optString("state", "available"),
                        installed = item.optBoolean("installed", false),
                        loaded = item.optBoolean("loaded", false),
                        diskGb = item.optDoubleOrNull("diskGb"),
                        error = item.optStringOrNull("error")
                    )
                )
            }
        }
        val disk = root.optJSONObject("disk")
        return RemoteModelsInfo(
            loaded = root.optStringOrNull("loaded"),
            defaultModel = root.optStringOrNull("defaultModel"),
            mode = root.optStringOrNull("mode"),
            instances = parseInstances(root.optJSONArray("instances")),
            variants = variants,
            diskUsedGb = disk?.optDoubleOrNull("usedGb"),
            diskFreeGb = disk?.optDoubleOrNull("freeGb")
        )
    }

    private fun parseTasks(array: JSONArray): List<RemoteTask> {
        val out = ArrayList<RemoteTask>()
        for (i in 0 until array.length()) {
            val item = array.optJSONObject(i) ?: continue
            val id = item.optString("id", "")
            if (id.isEmpty()) continue
            val files = ArrayList<String>()
            item.optJSONArray("files")?.let { list ->
                for (f in 0 until list.length()) {
                    val value = list.optString(f, "")
                    if (value.isNotEmpty()) files.add(value)
                }
            }
            out.add(
                RemoteTask(
                    id = id,
                    title = item.optString("title", "Task"),
                    prompt = item.optString("prompt", ""),
                    frequency = item.optString("frequency", ""),
                    at = item.optString("at", ""),
                    weekday = item.optIntOrNull("weekday"),
                    timeZone = item.optString("timeZone", ""),
                    mode = item.optString("mode", "plan"),
                    enabled = item.optBoolean("enabled", true),
                    archived = item.optBoolean("archived", false),
                    status = item.optString("status", "idle"),
                    nextRunAt = item.optStringOrNull("nextRunAt"),
                    lastRunAt = item.optStringOrNull("lastRunAt"),
                    finishedAt = item.optStringOrNull("finishedAt"),
                    output = item.optStringOrNull("output"),
                    error = item.optStringOrNull("error"),
                    attention = item.optStringOrNull("attention"),
                    files = files
                )
            )
        }
        return out
    }

    private fun getJson(path: String): JSONObject {
        val result = get(path)
        if (!result.isSuccess) throw ApiException(result.code, errorMessage(result))
        return JSONObject(result.body)
    }

    private fun get(path: String) = request("GET", path, null, emptyMap(), auth = true)
    private fun delete(path: String) = request("DELETE", path, null, emptyMap(), auth = true)

    private fun request(
        method: String,
        pathOrUrl: String,
        body: String?,
        extraHeaders: Map<String, String>,
        auth: Boolean
    ): HttpResult {
        val urlText = if (pathOrUrl.startsWith("http://") || pathOrUrl.startsWith("https://")) {
            pathOrUrl
        } else {
            store.baseUrl + pathOrUrl
        }
        val connection = URL(urlText).openConnection() as HttpURLConnection
        try {
            connection.requestMethod = method
            connection.connectTimeout = 15000
            connection.readTimeout = 120000
            connection.useCaches = false
            connection.setRequestProperty("Accept", "application/json")
            connection.setRequestProperty("X-Nostroma-Client", "Nostroma Android")
            if (auth && store.token.isNotEmpty()) {
                connection.setRequestProperty("Authorization", "Bearer " + store.token)
            }
            for ((key, value) in extraHeaders) connection.setRequestProperty(key, value)
            if (body != null) {
                connection.doOutput = true
                connection.setRequestProperty("Content-Type", "application/json; charset=utf-8")
                val bytes = body.toByteArray(StandardCharsets.UTF_8)
                connection.setFixedLengthStreamingMode(bytes.size)
                connection.outputStream.use { out -> out.write(bytes) }
            }
            val code = connection.responseCode
            val stream = if (code in 200..399) connection.inputStream else connection.errorStream
            return HttpResult(code, readAll(stream))
        } finally {
            connection.disconnect()
        }
    }

    private fun errorMessage(result: HttpResult): String {
        try {
            val error = JSONObject(result.body).optString("error", "")
            if (error.isNotEmpty()) return error
        } catch (_: Exception) {
        }
        val trimmed = result.body.trim()
        if (trimmed.isNotEmpty() && trimmed.length < 300) return trimmed
        return "HTTP " + result.code
    }

    private fun JSONObject.optStringOrNull(key: String): String? {
        if (isNull(key)) return null
        val value = optString(key, "")
        return value.ifEmpty { null }
    }

    private fun JSONObject.optIntOrNull(key: String): Int? {
        if (isNull(key) || !has(key)) return null
        val value = optInt(key, Int.MIN_VALUE)
        return if (value == Int.MIN_VALUE) null else value
    }

    private fun JSONObject.optDoubleOrNull(key: String): Double? {
        if (isNull(key) || !has(key)) return null
        val value = optDouble(key, Double.NaN)
        return if (value.isNaN()) null else value
    }

    private fun readAll(stream: InputStream?): String {
        if (stream == null) return ""
        val builder = StringBuilder()
        BufferedReader(InputStreamReader(stream, StandardCharsets.UTF_8)).use { reader ->
            val buffer = CharArray(4096)
            while (true) {
                val read = reader.read(buffer)
                if (read == -1) break
                builder.append(buffer, 0, read)
            }
        }
        return builder.toString()
    }
}
