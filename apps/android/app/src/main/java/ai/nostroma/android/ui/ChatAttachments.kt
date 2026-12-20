package ai.nostroma.android.ui

import android.content.Context
import android.net.Uri
import android.provider.DocumentsContract
import android.provider.OpenableColumns
import java.io.ByteArrayOutputStream
import java.nio.charset.StandardCharsets

data class ChatAttachment(
    val label: String,
    val text: String,
    val skipped: Int
)

private val TEXT_FILE = Regex(
    "\\.(txt|md|markdown|csv|tsx?|jsx?|py|json|css|rs|go|sh|html?|ya?ml|toml|xml|log)$",
    RegexOption.IGNORE_CASE
)
private const val MAX_FILES = 64
private const val MAX_BYTES = 256 * 1024

private class TextCollector(private val context: Context) {
    val parts = ArrayList<String>()
    var files = 0
    var bytes = 0
    var skipped = 0

    fun add(uri: Uri, name: String, path: String, sizeHint: Long?) {
        if (files >= MAX_FILES || !TEXT_FILE.containsMatchIn(name)) {
            skipped++
            return
        }
        if (sizeHint != null && sizeHint > (MAX_BYTES - bytes)) {
            skipped++
            return
        }
        val data = readBytes(uri, MAX_BYTES - bytes)
        if (data == null || data.any { it == 0.toByte() }) {
            skipped++
            return
        }
        files++
        bytes += data.size
        parts.add("File: $path\n\n" + String(data, StandardCharsets.UTF_8))
    }

    private fun readBytes(uri: Uri, limit: Int): ByteArray? {
        if (limit <= 0) return null
        return try {
            context.contentResolver.openInputStream(uri)?.use { input ->
                val out = ByteArrayOutputStream()
                val buffer = ByteArray(8192)
                var total = 0
                while (true) {
                    val read = input.read(buffer)
                    if (read < 0) break
                    if (total + read > limit) return null
                    out.write(buffer, 0, read)
                    total += read
                }
                out.toByteArray()
            }
        } catch (_: Exception) {
            null
        }
    }
}

fun folderName(context: Context, treeUri: Uri): String {
    return try {
        val rootId = DocumentsContract.getTreeDocumentId(treeUri)
        val rootDocUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, rootId)
        val (queriedName, _) = fileInfo(context, rootDocUri)
        queriedName?.takeIf { it.isNotBlank() }
            ?: treeUri.lastPathSegment?.substringAfterLast('/')?.substringAfterLast(':')?.ifBlank { null }
            ?: "Project"
    } catch (_: Exception) {
        treeUri.lastPathSegment?.substringAfterLast('/')?.ifBlank { null } ?: "Project"
    }
}

fun readAttachmentFiles(context: Context, uris: List<Uri>): ChatAttachment {
    val collector = TextCollector(context)
    val names = ArrayList<String>()
    for ((index, uri) in uris.withIndex()) {
        if (index >= MAX_FILES) {
            collector.skipped++
            continue
        }
        val (name, size) = fileInfo(context, uri)
        val display = name?.takeIf { it.isNotBlank() } ?: uri.lastPathSegment?.substringAfterLast('/') ?: "File"
        val before = collector.files
        collector.add(uri, display, display, size)
        if (collector.files > before) names.add(display)
    }
    return ChatAttachment(
        label = names.joinToString(", ").ifBlank { "Files" },
        text = collector.parts.joinToString("\n\n"),
        skipped = collector.skipped
    )
}

private fun fileInfo(context: Context, uri: Uri): Pair<String?, Long?> {
    return try {
        context.contentResolver.query(
            uri,
            arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE),
            null,
            null,
            null
        )?.use { cursor ->
            if (!cursor.moveToFirst()) return@use null to null
            val name = if (cursor.isNull(0)) null else cursor.getString(0)
            val size = if (cursor.isNull(1)) null else cursor.getLong(1)
            name to size
        } ?: (null to null)
    } catch (_: Exception) {
        null to null
    }
}
