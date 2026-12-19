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
private val SKIPPED_DIRS = setOf("node_modules", ".git", ".nostroma")
private const val MAX_FILES = 64
private const val MAX_BYTES = 256 * 1024
private const val MAX_DEPTH = 8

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

fun readProjectFolder(context: Context, treeUri: Uri): ChatAttachment {
    val rootId = try {
        DocumentsContract.getTreeDocumentId(treeUri)
    } catch (_: Exception) {
        return ChatAttachment("Folder", "", 0)
    }
    val rootDocUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, rootId)
    val (queriedName, _) = fileInfo(context, rootDocUri)
    val rootName = queriedName?.takeIf { it.isNotBlank() } ?: "Folder"
    val collector = TextCollector(context)
    val queue = ArrayDeque<Pair<String, String>>()
    queue.add(rootId to "")
    val seen = HashSet<String>()
    val projection = arrayOf(
        DocumentsContract.Document.COLUMN_DOCUMENT_ID,
        DocumentsContract.Document.COLUMN_DISPLAY_NAME,
        DocumentsContract.Document.COLUMN_MIME_TYPE,
        DocumentsContract.Document.COLUMN_SIZE
    )
    while (queue.isNotEmpty()) {
        val (parentId, relativeDir) = queue.removeFirst()
        if (!seen.add(parentId)) continue
        val childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, parentId)
        try {
            context.contentResolver.query(childrenUri, projection, null, null, null)?.use { cursor ->
                val rows = ArrayList<FolderEntry>()
                while (cursor.moveToNext()) {
                    val id = if (cursor.isNull(0)) "" else cursor.getString(0)
                    val name = if (cursor.isNull(1)) "" else cursor.getString(1)
                    if (id.isEmpty() || name.isEmpty()) continue
                    val mime = if (cursor.isNull(2)) "" else cursor.getString(2)
                    val size = if (cursor.isNull(3)) null else cursor.getLong(3)
                    rows.add(FolderEntry(id, name, mime, size))
                }
                rows.sortBy { it.name.lowercase() }
                for (row in rows) {
                    val relative = if (relativeDir.isEmpty()) "$rootName/${row.name}" else "$relativeDir/${row.name}"
                    if (row.mime == DocumentsContract.Document.MIME_TYPE_DIR) {
                        if (row.name in SKIPPED_DIRS) continue
                        if (relative.count { it == '/' } > MAX_DEPTH) continue
                        queue.add(row.id to relative)
                    } else {
                        val docUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, row.id)
                        collector.add(docUri, row.name, relative, row.size)
                    }
                }
            }
        } catch (_: Exception) {
            collector.skipped++
        }
    }
    return ChatAttachment(
        label = rootName,
        text = collector.parts.joinToString("\n\n"),
        skipped = collector.skipped
    )
}

private data class FolderEntry(
    val id: String,
    val name: String,
    val mime: String,
    val size: Long?
)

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
