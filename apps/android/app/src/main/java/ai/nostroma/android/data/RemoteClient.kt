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
                    archived = item.optBoolean("archived", false)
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
