package ai.nostroma.android.data

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class LocalToolsTest {
    @Test
    fun readsToolCallFromFenceTagAndJson() {
        val fenced = "```tool\n{\"tool\":\"read_file\",\"args\":{\"path\":\"README.md\"}}\n```"
        assertEquals("read_file", LocalTools.extractCall(fenced)?.name)
        assertEquals("README.md", LocalTools.extractCall(fenced)?.args?.optString("path"))

        val tagged = "<tool_call>{\"name\":\"write_file\",\"arguments\":{\"path\":\"a.txt\",\"content\":\"hola\"}}</tool_call>"
        assertEquals("write_file", LocalTools.extractCall(tagged)?.name)
        assertEquals("hola", LocalTools.extractCall(tagged)?.args?.optString("content"))

        val bare = "{\"tool\":\"list_files\",\"args\":{\"path\":\"src\"}}"
        assertEquals("list_files", LocalTools.extractCall(bare)?.name)
    }

    @Test
    fun ignoresNormalJsonThatIsNotATool() {
        assertNull(LocalTools.extractCall("```json\n{\"name\":\"Ada\",\"age\":36}\n```"))
        assertNull(LocalTools.extractCall("{\"tool\":\"shell\",\"args\":{\"cmd\":\"ls\"}}"))
        assertNull(LocalTools.extractCall("Solo texto"))
    }

    @Test
    fun visibleTextKeepsProseAndStripsToolBlock() {
        val text = "Voy a leerlo.\n```tool\n{\"tool\":\"read_file\",\"args\":{\"path\":\"a.txt\"}}\n```"
        assertEquals("Voy a leerlo.", LocalTools.visibleText(text))
        assertEquals("", LocalTools.visibleText("```tool\n{\"tool\":\"list_files\",\"args\":{}}\n```"))
        val code = "```python\nprint(1)\n```"
        assertEquals(code, LocalTools.visibleText(code))
    }

    @Test
    fun partialVisibleHidesOpenToolBlock() {
        assertEquals("Mirando", LocalTools.partialVisibleText("Mirando ```tool\n{\"tool\":\"read_file\"") )
        assertEquals("Listo", LocalTools.partialVisibleText("Listo"))
        assertEquals("", LocalTools.partialVisibleText("{\"tool\":\"read_file\",\"args\":{"))
    }

    @Test
    fun detectsCompleteToolCall() {
        assertTrue(LocalTools.looksCompleteToolCall("```tool\n{\"tool\":\"list_files\",\"args\":{}}\n```"))
        assertFalse(LocalTools.looksCompleteToolCall("```tool\n{\"tool\":\"list_files\""))
        assertFalse(LocalTools.looksCompleteToolCall("Hola"))
    }

    @Test
    fun pathsStayInsideTheProject() {
        assertEquals("src/main.py", LocalTools.normalizePath("src\\main.py"))
        assertEquals("README.md", LocalTools.normalizePath("./README.md"))
        assertEquals("", LocalTools.normalizePath(""))
        assertNull(LocalTools.normalizePath("../secret.txt"))
        assertNull(LocalTools.normalizePath("src/../../secret.txt"))
        assertNull(LocalTools.normalizePath("/etc/passwd"))
        assertNull(LocalTools.normalizePath("C:\\Users\\me\\file.txt"))
    }

    @Test
    fun promptsDescribeToolsAndModes() {
        val build = LocalTools.systemPrompt(true, "Demo", "manual")
        assertTrue(build.contains("write_file"))
        assertTrue(build.contains("Approve"))
        val plan = LocalTools.systemPrompt(true, "Demo", "plan")
        assertTrue(plan.contains("Plan mode"))
        val none = LocalTools.systemPrompt(false, null, "manual")
        assertTrue(none.contains("no tools"))
        assertTrue(build.contains("MUST call"))
    }

    @Test
    fun spotsFileRequestsAndClaims() {
        assertTrue(LocalTools.looksLikeFileRequest("Lista los archivos del proyecto."))
        assertTrue(LocalTools.looksLikeFileRequest("Crea el archivo saludo.txt con hola"))
        assertTrue(LocalTools.looksLikeFileRequest("Busca la palabra foca en el proyecto"))
        assertTrue(LocalTools.looksLikeFileRequest("Edit README.md please"))
        assertFalse(LocalTools.looksLikeFileRequest("Hola, ¿cómo estás?"))
        assertFalse(LocalTools.looksLikeFileRequest("Explica qué es una función"))
        assertTrue(LocalTools.claimsFileAction("El archivo saludo.txt ha sido creado."))
        assertTrue(LocalTools.claimsFileAction("I have updated the file"))
        assertFalse(LocalTools.claimsFileAction("No entiendo la pregunta"))
        assertTrue(LocalTools.nudgePrompt("plan").contains("Plan mode"))
    }

    @Test
    fun readsArgumentsFromStringsAndNumbers() {
        val args = JSONObject("{\"path\":\"a.txt\",\"start_line\":\"3\",\"end_line\":5}")
        assertEquals("a.txt", LocalTools.argString(args, "path", "file"))
        assertEquals(3, LocalTools.argInt(args, "start_line"))
        assertEquals(5, LocalTools.argInt(args, "end_line"))
        assertNotNull(LocalTools.extractCall("```tool\n{\"tool\":\"read_file\",\"args\":{\"path\":\"a.txt\"}}\n```"))
    }
}
