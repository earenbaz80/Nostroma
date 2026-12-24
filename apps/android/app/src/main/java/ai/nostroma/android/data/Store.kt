package ai.nostroma.android.data

import android.content.Context
import java.util.UUID

/** Pairing state, selected models and app mode, kept in private preferences. */
class Store(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences("nostroma", Context.MODE_PRIVATE)

    var token: String
        get() = prefs.getString("token", "") ?: ""
        set(value) = prefs.edit().putString("token", value).apply()

    var baseUrl: String
        get() = prefs.getString("baseUrl", "") ?: ""
        set(value) = prefs.edit().putString("baseUrl", value).apply()

    var desktopName: String
        get() = prefs.getString("desktopName", "Nostroma") ?: "Nostroma"
        set(value) = prefs.edit().putString("desktopName", value).apply()

    var version: String
        get() = prefs.getString("version", "") ?: ""
        set(value) = prefs.edit().putString("version", value).apply()

    var remoteModelsJson: String
        get() = prefs.getString("remoteModelsJson", "[]") ?: "[]"
        set(value) = prefs.edit().putString("remoteModelsJson", value).apply()

    var selectedRemoteModel: String
        get() = prefs.getString("selectedRemoteModel", "") ?: ""
        set(value) = prefs.edit().putString("selectedRemoteModel", value).apply()

    var selectedLocalModel: String
        get() = prefs.getString("selectedLocalModel", "") ?: ""
        set(value) = prefs.edit().putString("selectedLocalModel", value).apply()

    var mode: String
        get() = prefs.getString("mode", "") ?: ""
        set(value) = prefs.edit().putString("mode", value).apply()

    var darkTheme: Boolean
        get() = prefs.getBoolean("darkTheme", true)
        set(value) = prefs.edit().putBoolean("darkTheme", value).apply()

    var crtEffect: Boolean
        get() = prefs.getBoolean("crtEffect", true)
        set(value) = prefs.edit().putBoolean("crtEffect", value).apply()

    var sidebarRail: Boolean
        get() = prefs.getBoolean("sidebarRail", false)
        set(value) = prefs.edit().putBoolean("sidebarRail", value).apply()

    var compactMode: Boolean
        get() = prefs.getBoolean("compactMode", false)
        set(value) = prefs.edit().putBoolean("compactMode", value).apply()

    var workbenchWidth: Int
        get() = prefs.getInt("workbenchWidth", 0)
        set(value) = prefs.edit().putInt("workbenchWidth", value).apply()

    var temperature: Float
        get() = prefs.getFloat("temperature", 0.6f)
        set(value) = prefs.edit().putFloat("temperature", value).apply()

    var topP: Float
        get() = prefs.getFloat("topP", 0.95f)
        set(value) = prefs.edit().putFloat("topP", value).apply()

    var maxTokens: Int
        get() = prefs.getInt("maxTokens", 0)
        set(value) = prefs.edit().putInt("maxTokens", value).apply()

    var importedModelsJson: String
        get() = prefs.getString("importedModelsJson", "[]") ?: "[]"
        set(value) = prefs.edit().putString("importedModelsJson", value).apply()

    var localContext: Int
        get() = prefs.getInt("localContext", 4096)
        set(value) = prefs.edit().putInt("localContext", value).apply()

    var localThreads: Int
        get() = prefs.getInt("localThreads", 0)
        set(value) = prefs.edit().putInt("localThreads", value).apply()

    var localSystemPrompt: String
        get() = prefs.getString("localSystemPrompt", DEFAULT_LOCAL_SYSTEM_PROMPT) ?: DEFAULT_LOCAL_SYSTEM_PROMPT
        set(value) = prefs.edit().putString("localSystemPrompt", value).apply()

    companion object {
        const val DEFAULT_LOCAL_SYSTEM_PROMPT = "You are Nono, the assistant inside Nostroma, running on the user's phone. When the chat has a project folder on this phone, you can list, read, search, write and edit files inside that folder with the tools you are given. You cannot run commands in the phone's shell or browse the web. Never claim to have read, changed or run anything unless a tool result says so. If no project folder is open or a task needs something you cannot do, say so clearly. Reply in the user's language, clearly and briefly."
    }

    val isPaired: Boolean
        get() = token.isNotEmpty() && baseUrl.isNotEmpty()

    val deviceId: String
        get() {
            var id = prefs.getString("deviceId", "") ?: ""
            if (id.isEmpty()) {
                id = "android-" + UUID.randomUUID().toString()
                prefs.edit().putString("deviceId", id).apply()
            }
            return id
        }

    fun savePairing(token: String, baseUrl: String, desktopName: String, version: String, modelsJson: String) {
        prefs.edit()
            .putString("token", token)
            .putString("baseUrl", baseUrl)
            .putString("desktopName", desktopName)
            .putString("version", version)
            .putString("remoteModelsJson", modelsJson)
            .apply()
    }

    fun clearPairing() {
        prefs.edit()
            .remove("token")
            .remove("baseUrl")
            .remove("desktopName")
            .remove("version")
            .remove("remoteModelsJson")
            .remove("selectedRemoteModel")
            .apply()
    }
}
