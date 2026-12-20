package ai.nostroma.android.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.InetAddress
import java.net.ServerSocket

class UpdateCheckerTest {
    @Test
    fun numericVersionComparisonIgnoresLeadingV() {
        assertTrue(UpdateChecker.isNewer("0.2.18", "0.2.17"))
        assertTrue(UpdateChecker.isNewer("v0.2.18", "0.2.17"))
        assertTrue(UpdateChecker.isNewer("0.2.18", "v0.2.17"))
        assertTrue(UpdateChecker.isNewer("v0.2.18", "v0.2.17"))
        assertTrue(UpdateChecker.isNewer("0.10.0", "0.9.9"))
        assertFalse(UpdateChecker.isNewer("0.2.17", "0.2.17"))
        assertFalse(UpdateChecker.isNewer("0.2.17", "0.2.18"))
    }

    @Test
    fun betaSuffixDoesNotMakeVersionNewer() {
        assertTrue(UpdateChecker.isNewer("0.2.18-beta", "0.2.17"))
        assertTrue(UpdateChecker.isNewer("v0.2.18-beta", "v0.2.17"))
        assertFalse(UpdateChecker.isNewer("0.2.17-beta", "0.2.17"))
        assertFalse(UpdateChecker.isNewer("0.2.17", "0.2.17-beta"))
    }

    @Test
    fun missingReleaseIsNoRelease() {
        withServer(404, """{"message":"Not Found"}""") { url ->
            assertEquals(UpdateCheck.NoRelease, UpdateChecker.check("0.2.17", url))
        }
    }

    @Test
    fun networkErrorIsFailed() {
        val port = ServerSocket(0).use { it.localPort }
        assertEquals(UpdateCheck.Failed, UpdateChecker.check("0.2.17", "http://127.0.0.1:$port/latest"))
    }

    @Test
    fun releaseWithApkUsesApkLink() {
        val body = """
            {
              "tag_name": "v0.2.18",
              "html_url": "https://github.com/earenbaz80/Nostroma/releases/tag/v0.2.18",
              "assets": [
                {"name": "notes.txt", "browser_download_url": "https://example.test/notes.txt"},
                {"name": "Nostroma-0.2.18.apk", "browser_download_url": "https://example.test/Nostroma-0.2.18.apk"}
              ]
            }
        """.trimIndent()
        withServer(200, body) { url ->
            assertEquals(
                UpdateCheck.Available("0.2.18", "https://example.test/Nostroma-0.2.18.apk"),
                UpdateChecker.check("0.2.17", url),
            )
        }
    }

    @Test
    fun releaseWithoutApkUsesReleasePage() {
        val page = "https://github.com/earenbaz80/Nostroma/releases/tag/v0.2.18"
        val body = """
            {
              "tag_name": "v0.2.18",
              "html_url": "$page",
              "assets": [
                {"name": "Nostroma-0.2.18-linux.AppImage", "browser_download_url": "https://example.test/Nostroma-0.2.18-linux.AppImage"}
              ]
            }
        """.trimIndent()
        withServer(200, body) { url ->
            assertEquals(UpdateCheck.Available("0.2.18", page), UpdateChecker.check("0.2.17", url))
        }
    }

    private fun withServer(status: Int, body: String, block: (String) -> Unit) {
        val server = ServerSocket(0, 1, InetAddress.getByName("127.0.0.1"))
        val worker = Thread {
            try {
                server.accept().use { socket ->
                    val reader = socket.getInputStream().bufferedReader(Charsets.UTF_8)
                    while (true) {
                        val line = reader.readLine() ?: break
                        if (line.isEmpty()) break
                    }
                    val bytes = body.toByteArray(Charsets.UTF_8)
                    val reason = if (status == 200) "OK" else "Not Found"
                    val head = "HTTP/1.1 $status $reason\r\nContent-Type: application/json\r\n" +
                        "Content-Length: ${bytes.size}\r\nConnection: close\r\n\r\n"
                    socket.getOutputStream().apply {
                        write(head.toByteArray(Charsets.UTF_8))
                        write(bytes)
                        flush()
                    }
                }
            } catch (_: Exception) {
            }
        }
        worker.isDaemon = true
        worker.start()
        try {
            block("http://127.0.0.1:${server.localPort}/latest")
        } finally {
            server.close()
            worker.join(1000)
        }
    }
}
