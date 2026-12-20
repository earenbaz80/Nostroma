package ai.nostroma.android.data

import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/** Result of checking the latest published GitHub release of Nostroma. */
sealed class UpdateCheck {
    /** A newer release exists; [url] is the APK asset when the release has one, else the release page. */
    data class Available(val version: String, val url: String) : UpdateCheck()
    object UpToDate : UpdateCheck()
    /** The repository has no published release yet (GitHub answers 404). */
    object NoRelease : UpdateCheck()
    object Failed : UpdateCheck()
}

/** Reads the latest published GitHub release and compares it with the installed version. */
object UpdateChecker {
    private const val LATEST_RELEASE = "https://api.github.com/repos/earenbaz80/Nostroma/releases/latest"
    private const val RELEASES_PAGE = "https://github.com/earenbaz80/Nostroma/releases/latest"

    fun check(currentVersion: String): UpdateCheck = check(currentVersion, LATEST_RELEASE)

    internal fun check(currentVersion: String, latestReleaseUrl: String): UpdateCheck {
        val response = try {
            fetch(latestReleaseUrl)
        } catch (_: Exception) {
            return UpdateCheck.Failed
        }
        if (response.code == HttpURLConnection.HTTP_NOT_FOUND) return UpdateCheck.NoRelease
        if (response.code !in 200..299) return UpdateCheck.Failed
        val root = try {
            JSONObject(response.body)
        } catch (_: Exception) {
            return UpdateCheck.Failed
        }
        val latest = root.optString("tag_name", "").trim().removePrefix("v").removePrefix("V")
        if (latest.isEmpty()) return UpdateCheck.Failed
        val url = firstApkUrl(root)
            ?: root.optString("html_url", "").ifBlank { RELEASES_PAGE }
        return if (isNewer(latest, currentVersion)) UpdateCheck.Available(latest, url) else UpdateCheck.UpToDate
    }

    /** Numeric compare: "0.2.18" is newer than "0.2.17"; a "-beta" suffix does not make a release newer. */
    fun isNewer(latest: String, current: String): Boolean {
        val left = numbers(latest)
        val right = numbers(current)
        for (i in 0 until maxOf(left.size, right.size)) {
            val a = left.getOrElse(i) { 0 }
            val b = right.getOrElse(i) { 0 }
            if (a != b) return a > b
        }
        return false
    }

    private fun numbers(version: String): List<Int> =
        version.trim().removePrefix("v").removePrefix("V")
            .substringBefore('-').substringBefore('+')
            .split('.')
            .mapNotNull { part -> part.toIntOrNull() }

    private fun firstApkUrl(release: JSONObject): String? {
        val assets = release.optJSONArray("assets") ?: return null
        for (i in 0 until assets.length()) {
            val asset = assets.optJSONObject(i) ?: continue
            if (!asset.optString("name", "").endsWith(".apk", ignoreCase = true)) continue
            val url = asset.optString("browser_download_url", "")
            if (url.isNotBlank()) return url
        }
        return null
    }

    private data class Response(val code: Int, val body: String)

    private fun fetch(url: String): Response {
        val connection = (URL(url).openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            connectTimeout = 6000
            readTimeout = 6000
            setRequestProperty("Accept", "application/vnd.github+json")
            setRequestProperty("User-Agent", "Nostroma-Android")
        }
        try {
            val code = connection.responseCode
            val stream = if (code in 200..299) connection.inputStream else connection.errorStream
            val body = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
            return Response(code, body)
        } finally {
            connection.disconnect()
        }
    }
}
