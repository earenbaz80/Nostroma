package ai.nostroma.android.data

import org.json.JSONObject

/** One tool call the phone's local model asked for. */
data class LocalToolCall(val name: String, val args: JSONObject)

/**
 * Tool protocol for the phone's local model: a short prompt plus JSON tool blocks.
 *
 * The desktop uses the Harness agent; on the phone the app runs a small loop and the project file
 * tools inside the folder the person picked with the phone's folder picker.
 */
object LocalTools {
    val KNOWN = setOf("list_files", "read_file", "search_files", "write_file", "edit_file")
    val MUTATING = setOf("write_file", "edit_file")

    fun systemPrompt(toolsEnabled: Boolean, projectName: String?, mode: String): String {
        if (!toolsEnabled) {
            return "No project folder is open in this chat, so you have no tools right now. If the user asks you to read, search or change project files, tell them to add the folder with + -> Add project or folder on this phone. Do not claim to have read or changed anything."
        }
        val folder = projectName?.takeIf { it.isNotBlank() } ?: "Project"
        val modeRule = when (mode) {
            "plan" -> "You are in Plan mode: do not use write_file or edit_file. Only list, read and search files, then explain your plan in text."
            "bypass" -> "Bypass permissions is on: write_file and edit_file run without asking the user."
            else -> "Before write_file or edit_file runs, the phone asks the user to Approve or Deny it. If the user denies it, do not claim the change happened."
        }
        return """You are working on the project folder "$folder" stored on this phone. You can use these tools:
- list_files {"path": ""} - lists a folder ("" is the project root)
- read_file {"path": "file.txt"} - reads a text file; optional "start_line" and "end_line" (1-based)
- search_files {"query": "text", "path": ""} - finds text inside files
- write_file {"path": "file.txt", "content": "..."} - creates or replaces a text file
- edit_file {"path": "file.txt", "old_text": "...", "new_text": "..."} - replaces text that appears once

Rules:
- All paths are relative to the project root and use forward slashes, for example "src/main.py". Never use ".." or an absolute path.
- To call a tool, reply ONLY with one tool block and nothing else:
```tool
{"tool": "read_file", "args": {"path": "README.md"}}
```
- When the user asks to list, read, search, create, write, change or edit project files, you MUST call the right tool first. Never answer from memory.
- Never say that a file was read, found, created or changed unless a tool result in this conversation says so.
- Always read a file with read_file before you edit it.

Examples of tool blocks:
List files: ```tool
{"tool": "list_files", "args": {"path": ""}}
```
Search inside files: ```tool
{"tool": "search_files", "args": {"query": "word", "path": ""}}
```
Create or replace a file: ```tool
{"tool": "write_file", "args": {"path": "notes.txt", "content": "Hello"}}
```
Change a file: ```tool
{"tool": "edit_file", "args": {"path": "notes.txt", "old_text": "Hello", "new_text": "Bye"}}
```
After a tool runs, its result is sent to you. Then call another tool if you need it, or answer the user in text. $modeRule"""
    }

    private val ACTION_WORDS = Regex("\\b(lista|listar|list|lists|lee|leer|read|muestra|muestrame|mostra|mostrame|show|busca|buscar|search|find|encuentra|crea|crear|create|escribe|escribir|write|edita|editar|edit|cambia|cambiar|change|modifica|modificar|modify|actualiza|actualizar|update|reemplaza|reemplazar|replace|guarda|guardar|save|agrega|agregar|añade|añadir|add|borra|borrar|elimina|eliminar|delete|remove|renombra|renombrar|rename|mueve|mover|move)\\b", RegexOption.IGNORE_CASE)
    private val FILE_WORDS = Regex("\\b(archivo|archivos|file|files|carpeta|carpetas|folder|folders|directorio|directory|proyecto|project|codigo|código|readme|texto|contenido|nota|notas|script|programa|clase|funcion|función)\\b|\\.(md|txt|py|kt|kts|js|ts|tsx|jsx|json|html|css|xml|yaml|yml|csv|java|c|cpp|h|go|rs|sh|sql|toml|ini|gradle|swift|dart|lua)\\b", RegexOption.IGNORE_CASE)
    private val CLAIM_WORDS = Regex("\\b(creado|creada|creé|creó|escrito|escrita|editado|editada|modificado|modificada|actualizado|actualizada|guardado|guardada|añadido|añadida|agregado|agregada|eliminado|eliminada|borrado|borrada|renombrado|renombrada|created|written|edited|modified|updated|saved|added|deleted|removed|renamed)\\b", RegexOption.IGNORE_CASE)

    /** True when the message looks like a request to act on project files. */
    fun looksLikeFileRequest(text: String): Boolean = ACTION_WORDS.containsMatchIn(text) && FILE_WORDS.containsMatchIn(text)

    /** True when an answer says that a file was created or changed. */
    fun claimsFileAction(text: String): Boolean = CLAIM_WORDS.containsMatchIn(text)

    /** Sent back to the model when it answered a file request without calling a tool. */
    fun nudgePrompt(mode: String): String {
        val modeRule = if (mode == "plan") " Plan mode is active: do not call write_file or edit_file." else ""
        return "You did not call a tool. If the user asked you to list, read, search, create, write or change files in the project, call the right tool now. Reply ONLY with one tool block and nothing else, for example:\n```tool\n{\"tool\": \"list_files\", \"args\": {\"path\": \"\"}}\n```\nDo not say a file was read, found, created or changed unless a tool result says so. If the request is not about project files, answer the user in text without a tool block.$modeRule"
    }

    fun extractCall(text: String): LocalToolCall? {
        val sources = ArrayList<String>()
        Regex("<tool_call>\\s*([\\s\\S]*?)\\s*</tool_call>", RegexOption.IGNORE_CASE).findAll(text).forEach { sources.add(it.groupValues[1]) }
        Regex("```(?:tool|tool_call|json)?[ \\t]*\\r?\\n?([\\s\\S]*?)```", RegexOption.IGNORE_CASE).findAll(text).forEach { sources.add(it.groupValues[1]) }
        val trimmed = text.trim()
        if (trimmed.startsWith("{")) sources.add(trimmed)
        for (source in sources) {
            parseObject(source)?.let { return it }
        }
        return null
    }

    private fun parseObject(raw: String): LocalToolCall? {
        val text = raw.trim().removePrefix("```").removeSuffix("```").trim()
        val obj = try {
            JSONObject(text)
        } catch (_: Exception) {
            return null
        }
        val named = obj.optString("tool", "").trim()
        val alt = obj.optString("name", "").trim()
        val name = (if (named.isNotEmpty()) named else alt).lowercase()
        if (name !in KNOWN) return null
        if (named.isEmpty() && !obj.has("args") && !obj.has("arguments")) return null
        val args = obj.optJSONObject("args") ?: obj.optJSONObject("arguments") ?: JSONObject()
        return LocalToolCall(name, args)
    }

    /** Text a person should see: tool blocks are removed, normal prose and code blocks stay. */
    fun visibleText(text: String): String {
        var out = Regex("<tool_call>[\\s\\S]*?</tool_call>", RegexOption.IGNORE_CASE).replace(text) { match ->
            if (extractCall(match.value) != null) "" else match.value
        }
        out = Regex("</?tool_call>\\s*", RegexOption.IGNORE_CASE).replace(out, "")
        out = Regex("```(?:tool|tool_call|json)?[ \\t]*\\r?\\n?[\\s\\S]*?```", RegexOption.IGNORE_CASE).replace(out) { match ->
            if (extractCall(match.value) != null) "" else match.value
        }
        val trimmed = out.trim()
        if (trimmed.startsWith("{") && extractCall(trimmed) != null) return ""
        return out.trim()
    }

    /** Streaming text so far, cut before a tool block that is starting or not closed yet. */
    fun partialVisibleText(text: String): String {
        val tagAt = text.indexOf("<tool_call>", ignoreCase = true)
        var cut = if (tagAt >= 0) tagAt else text.length
        val fence = Regex("```").findAll(text).map { it.range.first }.toList()
        var i = 0
        while (i < fence.size) {
            val start = fence[i]
            if (i + 1 >= fence.size) {
                if (start < cut) cut = start
                break
            }
            val end = minOf(text.length, fence[i + 1] + 3)
            val block = text.substring(start, end)
            if (extractCall(block) != null && start < cut) cut = start
            i += 2
        }
        val first = text.indexOfFirst { !it.isWhitespace() }
        if (first >= 0 && text[first] == '{') {
            val rest = text.substring(first)
            if (rest.contains("\"tool\"") && (rest.contains("\"args\"") || rest.contains("\"arguments\""))) {
                if (first < cut) cut = first
            }
        }
        return text.substring(0, cut).trimEnd()
    }

    fun looksCompleteToolCall(text: String): Boolean {
        if (Regex("<tool_call>[\\s\\S]*?</tool_call>", RegexOption.IGNORE_CASE).containsMatchIn(text)) return true
        Regex("```(?:tool|tool_call|json)?[ \\t]*\\r?\\n?[\\s\\S]*?```", RegexOption.IGNORE_CASE).findAll(text).forEach {
            if (extractCall(it.value) != null) return true
        }
        val trimmed = text.trim()
        if (trimmed.startsWith("{") && trimmed.endsWith("}") && extractCall(trimmed) != null) return true
        return false
    }

    /** A relative path inside the project folder, or null when it tries to leave the folder. */
    fun normalizePath(raw: String): String? {
        val value = raw.trim().replace('\\', '/')
        if (value.length > 400) return null
        if (value.startsWith("/") || Regex("^[A-Za-z]:").containsMatchIn(value)) return null
        val parts = value.split('/').filter { it.isNotEmpty() && it != "." }
        if (parts.any { it == ".." }) return null
        if (parts.size > 20) return null
        return parts.joinToString("/")
    }

    fun argString(args: JSONObject, vararg keys: String): String {
        for (key in keys) {
            if (!args.has(key) || args.isNull(key)) continue
            val value = args.opt(key)
            return when (value) {
                is String -> value
                null -> ""
                else -> value.toString()
            }
        }
        return ""
    }

    fun argInt(args: JSONObject, vararg keys: String): Int? {
        for (key in keys) {
            if (!args.has(key) || args.isNull(key)) continue
            val parsed = when (val value = args.opt(key)) {
                is Number -> value.toInt()
                is String -> value.trim().toIntOrNull()
                else -> null
            }
            if (parsed != null) return parsed
        }
        return null
    }
}
