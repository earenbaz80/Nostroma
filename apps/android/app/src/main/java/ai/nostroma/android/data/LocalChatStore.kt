package ai.nostroma.android.data

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/** Chats saved on the phone for the local engine. Same session shape as the desktop. */
class LocalChatStore(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences("nostroma_local", Context.MODE_PRIVATE)

    @Synchronized
    fun summaries(): List<ChatSummary> {
        val list = ArrayList<ChatSummary>()
        for (session in sessions()) {
            val id = session.optString("id", "")
            if (id.isEmpty()) continue
            val title = session.optString("title", "").ifBlank { "New chat" }
            list.add(
                ChatSummary(
                    id = id,
                    rev = 0L,
                    title = title,
                    updatedAt = session.optString("updatedAt", ""),
                    createdAt = session.optString("createdAt", ""),
                    pinned = session.optBoolean("pinned", false),
                    archived = session.optBoolean("archived", false)
                )
            )
        }
        return list.sortedWith(
            compareByDescending<ChatSummary> { it.pinned }.thenByDescending { it.updatedAt }
        )
    }

    @Synchronized
    fun update(id: String, change: (JSONObject) -> Unit) {
        val session = get(id) ?: return
        change(session)
        save(session)
    }

    @Synchronized
    fun get(id: String): JSONObject? {
        for (session in sessions()) {
            if (session.optString("id", "") == id) return session
        }
        return null
    }

    @Synchronized
    fun save(session: JSONObject) {
        val id = session.optString("id", "")
        if (id.isEmpty()) return
        val array = JSONArray()
        var replaced = false
        for (session in sessions()) {
            if (session.optString("id", "") == id) {
                array.put(session)
                replaced = true
            } else {
                array.put(session)
            }
        }
        if (!replaced) array.put(session)
        prefs.edit().putString("chats", array.toString()).apply()
    }

    @Synchronized
    fun delete(id: String) {
        val array = JSONArray()
        for (session in sessions()) {
            if (session.optString("id", "") != id) array.put(session)
        }
        prefs.edit().putString("chats", array.toString()).apply()
    }

    private fun sessions(): List<JSONObject> {
        val raw = prefs.getString("chats", "[]") ?: "[]"
        val array = try {
            JSONArray(raw)
        } catch (_: Exception) {
            JSONArray()
        }
        val list = ArrayList<JSONObject>()
        for (i in 0 until array.length()) {
            val item = array.optJSONObject(i) ?: continue
            list.add(item)
        }
        return list
    }
}
