package ai.nostroma.android.data

import android.content.Context
import android.net.Uri
import android.provider.DocumentsContract
import java.io.ByteArrayOutputStream
import java.nio.charset.StandardCharsets
import java.util.Locale

class LocalProjectException(message: String) : Exception(message)

data class LocalToolResult(val ok: Boolean, val text: String)

/**
 * File tools for the local model. They only see the project folder the person picked with the
 * phone's folder picker (a Storage Access Framework tree). Paths are relative to that folder.
 */
class LocalProjectFiles(context: Context, private val treeUri: Uri) {
    private val resolver = context.applicationContext.contentResolver
    private val rootId: String? = try { DocumentsContract.getTreeDocumentId(treeUri) } catch (_: Exception) { null }
    val available: Boolean
        get() = rootId != null && try {
            resolver.persistedUriPermissions.any { it.uri == treeUri && it.isReadPermission }
        } catch (_: Exception) {
            false
        }

    private data class Doc(val id: String, val name: String, val mime: String, val size: Long, val dir: Boolean)

    private fun checkAvailable() {
        if (rootId == null) throw LocalProjectException("The project folder is not available. Add it again from + -> Add project or folder.")
    }

    private fun pathOf(raw: String): String {
        val path = LocalTools.normalizePath(raw)
            ?: throw LocalProjectException("Use a path inside the project folder, without '..' or a leading slash: \"$raw\".")
        return path
    }

    private fun docUri(id: String): Uri = DocumentsContract.buildDocumentUriUsingTree(treeUri, id)

    private fun children(parentId: String): List<Doc> {
        val childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, parentId)
        val out = ArrayList<Doc>()
        resolver.query(
            childrenUri,
            arrayOf(
                DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                DocumentsContract.Document.COLUMN_MIME_TYPE,
                DocumentsContract.Document.COLUMN_SIZE
            ),
            null,
            null,
            null
        )?.use { cursor ->
            while (cursor.moveToNext()) {
                val id = cursor.getString(0) ?: continue
                val name = cursor.getString(1) ?: ""
                val mime = cursor.getString(2) ?: ""
                val size = if (cursor.isNull(3)) 0L else cursor.getLong(3)
                out.add(Doc(name = name, id = id, mime = mime, size = size, dir = mime == DocumentsContract.Document.MIME_TYPE_DIR))
            }
        }
        return out.sortedWith(compareByDescending<Doc> { it.dir }.thenBy { it.name.lowercase() })
    }

    private fun find(path: String): Doc? {
        checkAvailable()
        val root = rootId!!
        if (path.isEmpty()) return Doc(root, "", DocumentsContract.Document.MIME_TYPE_DIR, 0L, true)
        var currentId = root
        val parts = path.split('/')
        for ((index, part) in parts.withIndex()) {
            val child = children(currentId).firstOrNull { it.name == part } ?: return null
            if (index < parts.size - 1 && !child.dir) return null
            currentId = child.id
            if (index == parts.size - 1) return child
        }
        return null
    }

    private fun readBytes(uri: Uri, limit: Int): ByteArray {
        val input = resolver.openInputStream(uri) ?: throw LocalProjectException("The file could not be opened.")
        input.use { stream ->
            val out = ByteArrayOutputStream()
            val buffer = ByteArray(8192)
            var total = 0
            while (true) {
                val read = stream.read(buffer)
                if (read < 0) break
                total += read
                if (total > limit) throw LocalProjectException("The file is too large to read here. Use search_files or read a smaller file.")
                out.write(buffer, 0, read)
            }
            return out.toByteArray()
        }
    }

    private fun decodeText(bytes: ByteArray, what: String): String {
        if (bytes.any { it == 0.toByte() }) throw LocalProjectException("$what is a binary file, not text.")
        return String(bytes, StandardCharsets.UTF_8)
    }

    private fun writable(): Boolean {
        return try {
            resolver.persistedUriPermissions.any { it.uri == treeUri && it.isWritePermission }
        } catch (_: Exception) {
            false
        }
    }

    private fun requireWritable() {
        if (!writable()) throw LocalProjectException("This project folder is open read-only for the app. Add it again from + -> Add project or folder and allow changes to files.")
    }

    private fun formatSize(bytes: Long): String = when {
        bytes < 1024 -> "$bytes B"
        bytes < 1024 * 1024 -> "${bytes / 1024} KB"
        else -> String.format(Locale.US, "%.1f MB", bytes / (1024.0 * 1024.0))
    }

    private fun mimeFor(name: String): String {
        return when (name.substringAfterLast('.', "").lowercase()) {
            "txt", "log", "md", "markdown", "kt", "kts", "java", "py", "rb", "go", "rs", "c", "h", "cpp", "hpp", "cs", "php", "sh", "sql", "yaml", "yml", "toml", "ini", "gradle", "swift", "dart", "lua", "ts", "tsx", "jsx" -> "text/plain"
            "html", "htm" -> "text/html"
            "css" -> "text/css"
            "csv" -> "text/csv"
            "json" -> "application/json"
            "xml" -> "text/xml"
            "js", "mjs", "cjs" -> "application/javascript"
            else -> "application/octet-stream"
        }
    }

    fun list(rawPath: String): String {
        val path = pathOf(rawPath)
        val doc = find(path) ?: throw LocalProjectException("No folder \"${path.ifEmpty { "." }}\" in the project.")
        if (!doc.dir) throw LocalProjectException("\"$path\" is a file, not a folder. Use read_file for it.")
        val items = children(doc.id)
        if (items.isEmpty()) return "Folder \"${path.ifEmpty { "." }}\" is empty."
        val out = StringBuilder("Folder \"${path.ifEmpty { "." }}\":\n")
        var shown = 0
        for (item in items) {
            if (shown >= 250) {
                out.append("... (${items.size - shown} more entries)\n")
                break
            }
            shown++
            if (item.dir) out.append(item.name).append("/\n")
            else out.append(item.name).append(" (").append(formatSize(item.size)).append(")\n")
        }
        return out.toString().trimEnd().take(6000)
    }

    fun read(rawPath: String, startLine: Int? = null, endLine: Int? = null): String {
        val path = pathOf(rawPath)
        if (path.isEmpty()) throw LocalProjectException("Name the file to read, for example \"README.md\".")
        val doc = find(path) ?: throw LocalProjectException("No file \"$path\" in the project. Use list_files to see the files.")
        if (doc.dir) throw LocalProjectException("\"$path\" is a folder. Use list_files for it.")
        if (doc.size > MAX_BYTES) throw LocalProjectException("\"$path\" is too large to read whole. Use search_files or read a smaller file.")
        val text = decodeText(readBytes(docUri(doc.id), MAX_BYTES), "\"$path\"")
        val lines = text.split(Regex("\\r?\\n"))
        val from = (startLine ?: 1).coerceAtLeast(1)
        val defaultEnd = if (startLine == null) minOf(lines.size, MAX_LINES) else minOf(lines.size, from + MAX_LINES - 1)
        val to = (endLine ?: defaultEnd).coerceAtMost(lines.size)
        if (from > lines.size) return "File \"$path\" has ${lines.size} lines; line $from is past the end."
        val out = StringBuilder("File \"$path\" (${lines.size} lines)\n")
        for (n in from..to) {
            out.append(n).append(": ").append(lines[n - 1]).append('\n')
            if (out.length > MAX_OUTPUT_CHARS) {
                out.append("... (truncated; use start_line and end_line to read more)\n")
                break
            }
        }
        return out.toString().trimEnd()
    }

    private fun readWhole(path: String, doc: Doc): String {
        if (doc.size > MAX_BYTES) throw LocalProjectException("\"$path\" is too large to change here.")
        return decodeText(readBytes(docUri(doc.id), MAX_BYTES), "\"$path\"")
    }

    private fun openWrite(uri: Uri): java.io.OutputStream {
        val stream = try {
            resolver.openOutputStream(uri, "rwt")
        } catch (_: Exception) {
            null
        } ?: try {
            resolver.openOutputStream(uri, "wt")
        } catch (_: Exception) {
            null
        } ?: try {
            resolver.openOutputStream(uri, "w")
        } catch (_: Exception) {
            null
        }
        return stream ?: throw LocalProjectException("The file could not be opened to write.")
    }

    fun write(rawPath: String, content: String): String {
        checkAvailable()
        val path = pathOf(rawPath)
        if (path.isEmpty()) throw LocalProjectException("Name the file to write, for example \"notes.txt\".")
        requireWritable()
        val bytes = content.toByteArray(StandardCharsets.UTF_8)
        if (bytes.size > MAX_BYTES) throw LocalProjectException("The content is too large (${formatSize(bytes.size.toLong())}); the limit is ${formatSize(MAX_BYTES.toLong())}.")
        if (content.indexOf('\u0000') >= 0) throw LocalProjectException("The content must be text, not binary.")
        val parts = path.split('/')
        var parentId = rootId!!
        var parentPath = ""
        for (part in parts.dropLast(1)) {
            val nextPath = if (parentPath.isEmpty()) part else "$parentPath/$part"
            val existing = children(parentId).firstOrNull { it.name == part }
            if (existing != null) {
                if (!existing.dir) throw LocalProjectException("\"$nextPath\" is a file, so it cannot be a folder.")
                parentId = existing.id
            } else {
                val created = DocumentsContract.createDocument(resolver, docUri(parentId), DocumentsContract.Document.MIME_TYPE_DIR, part)
                    ?: throw LocalProjectException("The folder \"$nextPath\" could not be created.")
                parentId = DocumentsContract.getDocumentId(created)
            }
            parentPath = nextPath
        }
        val name = parts.last()
        val existing = children(parentId).firstOrNull { it.name == name }
        if (existing != null) {
            if (existing.dir) throw LocalProjectException("\"$path\" is a folder, not a file.")
            openWrite(docUri(existing.id)).use { it.write(bytes) }
        } else {
            val created = DocumentsContract.createDocument(resolver, docUri(parentId), mimeFor(name), name)
                ?: throw LocalProjectException("\"$path\" could not be created.")
            openWrite(created).use { it.write(bytes) }
        }
        return "Wrote \"$path\" (${bytes.size} bytes)."
    }

    fun edit(rawPath: String, oldText: String, newText: String): String {
        checkAvailable()
        val path = pathOf(rawPath)
        if (path.isEmpty()) throw LocalProjectException("Name the file to change.")
        if (oldText.isEmpty()) throw LocalProjectException("old_text must not be empty.")
        requireWritable()
        val doc = find(path) ?: throw LocalProjectException("No file \"$path\" in the project.")
        if (doc.dir) throw LocalProjectException("\"$path\" is a folder, not a file.")
        val current = readWhole(path, doc)
        var count = 0
        var at = current.indexOf(oldText)
        while (at >= 0) {
            count++
            at = current.indexOf(oldText, at + oldText.length)
        }
        if (count == 0) throw LocalProjectException("old_text was not found in \"$path\". Read the file again and copy the exact text.")
        if (count > 1) throw LocalProjectException("old_text appears $count times in \"$path\". Include more surrounding text so it matches once.")
        val next = current.replace(oldText, newText)
        val bytes = next.toByteArray(StandardCharsets.UTF_8)
        if (bytes.size > MAX_BYTES) throw LocalProjectException("The changed file would be too large.")
        if (next.indexOf('\u0000') >= 0) throw LocalProjectException("The new text must be text, not binary.")
        openWrite(docUri(doc.id)).use { it.write(bytes) }
        return "Edited \"$path\": replaced 1 occurrence."
    }

    fun search(query: String, rawPath: String = ""): String {
        val needle = query.trim()
        if (needle.isEmpty()) throw LocalProjectException("Give a word or text to search for.")
        val path = pathOf(rawPath)
        val start = find(path) ?: throw LocalProjectException("No folder \"${path.ifEmpty { "." }}\" in the project.")
        if (!start.dir) throw LocalProjectException("\"$path\" is a file, not a folder. Use read_file for it.")
        val lower = needle.lowercase()
        val matches = ArrayList<String>()
        val queue = ArrayDeque<Pair<Doc, String>>()
        queue.add(start to path)
        var scanned = 0
        var output = 0
        while (queue.isNotEmpty() && matches.size < MAX_MATCHES && output < MAX_OUTPUT_CHARS) {
            val (doc, dirPath) = queue.removeFirst()
            for (child in children(doc.id)) {
                if (scanned >= MAX_SEARCH_DOCS || matches.size >= MAX_MATCHES || output >= MAX_OUTPUT_CHARS) break
                val childPath = if (dirPath.isEmpty()) child.name else "$dirPath/${child.name}"
                if (child.dir) {
                    if (child.name in SKIP_DIRS) continue
                    queue.add(child to childPath)
                    continue
                }
                scanned++
                if (child.size > MAX_BYTES || isBinaryName(child.name)) continue
                val text = try {
                    decodeText(readBytes(docUri(child.id), MAX_BYTES), "\"$childPath\"")
                } catch (_: Exception) {
                    continue
                }
                var lineNo = 0
                for (line in text.split(Regex("\\r?\\n"))) {
                    lineNo++
                    if (line.lowercase().contains(lower)) {
                        val entry = "$childPath:$lineNo: ${line.trim().take(200)}"
                        matches.add(entry)
                        output += entry.length + 1
                        if (matches.size >= MAX_MATCHES || output >= MAX_OUTPUT_CHARS) break
                    }
                }
            }
        }
        val where = path.ifEmpty { "." }
        if (matches.isEmpty()) return "No matches for \"$needle\" in \"$where\"."
        val more = if (matches.size >= MAX_MATCHES || output >= MAX_OUTPUT_CHARS) "\n... (more matches may exist; narrow the search)" else ""
        return ("Matches for \"$needle\" in \"$where\":\n" + matches.joinToString("\n") + more).take(MAX_OUTPUT_CHARS + 300)
    }

    private fun isBinaryName(name: String): Boolean {
        val ext = name.substringAfterLast('.', "").lowercase()
        return ext in BINARY_EXT
    }

    companion object {
        private const val MAX_BYTES = 300_000
        private const val MAX_LINES = 300
        private const val MAX_OUTPUT_CHARS = 9000
        private const val MAX_MATCHES = 60
        private const val MAX_SEARCH_DOCS = 300
        private val SKIP_DIRS = setOf(".git", "node_modules", "build", ".gradle", ".idea", "dist", "target", "__pycache__", ".dart_tool", "Pods", ".venv", "venv", "vendor")
        private val BINARY_EXT = setOf(
            "png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "pdf", "zip", "gz", "tar", "7z", "rar",
            "jar", "apk", "so", "dll", "exe", "bin", "gguf", "mp3", "mp4", "mov", "avi", "mkv", "wav", "ogg", "flac",
            "woff", "woff2", "ttf", "otf", "class", "dex", "o", "a", "lib", "db", "sqlite"
        )
    }
}
