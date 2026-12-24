package ai.nostroma.android.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

private val HeadingRegex = Regex("^(#{1,6})\\s+(.*)$")
private val HorizontalRuleRegex = Regex("^(\\*\\*\\*|---|___)\\s*$")
private val TableSeparatorRegex = Regex("^\\s*\\|?\\s*:?-{2,}:?\\s*(\\|\\s*:?-{2,}:?\\s*)*\\|?\\s*$")
private val BulletRegex = Regex("^\\s*([-*+])\\s+")
private val BulletItemRegex = Regex("^\\s*([-*+])\\s+(.*)$")
private val NumberedRegex = Regex("^\\s*\\d+[.)]\\s+")
private val NumberedItemRegex = Regex("^\\s*(\\d+)[.)]\\s+(.*)$")

@Composable
fun MarkdownText(
    source: String,
    modifier: Modifier = Modifier,
    fontSize: TextUnit = 15.sp,
    lineHeight: TextUnit = 22.sp,
    baseColor: Color = NostromaColors.Ink
) {
    Column(modifier = modifier, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        RenderBlocks(source, fontSize, lineHeight, baseColor)
    }
}

@Composable
private fun RenderBlocks(source: String, fontSize: TextUnit, lineHeight: TextUnit, baseColor: Color) {
    val lines = source.replace("\r\n", "\n").split("\n")
    var i = 0
    while (i < lines.size) {
        val line = lines[i]
        val trimmed = line.trimStart()
        when {
            trimmed.isEmpty() -> i++
            trimmed.startsWith("```") -> {
                val language = trimmed.removePrefix("```").trim()
                val code = StringBuilder()
                i++
                while (i < lines.size && !lines[i].trimStart().startsWith("```")) {
                    if (code.isNotEmpty()) code.append("\n")
                    code.append(lines[i])
                    i++
                }
                if (i < lines.size) i++
                CodeBlock(language, code.toString())
            }
            trimmed.startsWith("#") -> {
                val match = HeadingRegex.find(trimmed)
                if (match != null) {
                    val level = match.groupValues[1].length
                    val text = match.groupValues[2]
                    val size = when (level) {
                        1 -> (fontSize.value + 7f).sp
                        2 -> (fontSize.value + 4f).sp
                        3 -> (fontSize.value + 2f).sp
                        else -> fontSize
                    }
                    Text(
                        InlineText(text, baseColor, bold = true),
                        fontSize = size,
                        lineHeight = (size.value + 7f).sp,
                        fontWeight = FontWeight.Bold,
                        color = baseColor
                    )
                    i++
                } else {
                    Text(InlineText(line, baseColor), fontSize = fontSize, lineHeight = lineHeight, color = baseColor)
                    i++
                }
            }
            HorizontalRuleRegex.matches(trimmed) -> {
                HorizontalDivider(color = NostromaColors.Line)
                i++
            }
            trimmed.startsWith(">") -> {
                val quote = ArrayList<String>()
                while (i < lines.size && lines[i].trimStart().startsWith(">")) {
                    quote.add(lines[i].trimStart().removePrefix(">").trimStart())
                    i++
                }
                Row(Modifier.fillMaxWidth()) {
                    Box(
                        Modifier
                            .width(3.dp)
                            .height(20.dp)
                            .background(NostromaColors.Amber, RectangleShape)
                    )
                    Spacer(Modifier.width(8.dp))
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        RenderBlocks(quote.joinToString("\n"), fontSize, lineHeight, NostromaColors.InkMuted)
                    }
                }
            }
            trimmed.startsWith("|") && i + 1 < lines.size &&
                TableSeparatorRegex.matches(lines[i + 1]) -> {
                val header = splitTableRow(lines[i])
                val rows = ArrayList<List<String>>()
                i += 2
                while (i < lines.size && lines[i].contains("|") && lines[i].isNotBlank()) {
                    rows.add(splitTableRow(lines[i]))
                    i++
                }
                MarkdownTable(header, rows, fontSize, baseColor)
            }
            BulletRegex.containsMatchIn(line) -> {
                while (i < lines.size) {
                    val item = BulletItemRegex.find(lines[i])?.groupValues?.get(2) ?: break
                    Row(Modifier.fillMaxWidth()) {
                        Text("•", color = baseColor, fontSize = fontSize, lineHeight = lineHeight, modifier = Modifier.width(16.dp))
                        Text(
                            InlineText(item, baseColor),
                            color = baseColor,
                            fontSize = fontSize,
                            lineHeight = lineHeight,
                            modifier = Modifier.weight(1f)
                        )
                    }
                    i++
                }
            }
            NumberedRegex.containsMatchIn(line) -> {
                while (i < lines.size) {
                    val match = NumberedItemRegex.find(lines[i]) ?: break
                    Row(Modifier.fillMaxWidth()) {
                        Text("${match.groupValues[1]}.", color = baseColor, fontSize = fontSize, lineHeight = lineHeight, modifier = Modifier.width(26.dp))
                        Text(
                            InlineText(match.groupValues[2], baseColor),
                            color = baseColor,
                            fontSize = fontSize,
                            lineHeight = lineHeight,
                            modifier = Modifier.weight(1f)
                        )
                    }
                    i++
                }
            }
            else -> {
                val paragraph = ArrayList<String>()
                while (i < lines.size) {
                    val current = lines[i]
                    if (isParagraphBreak(current)) break
                    paragraph.add(current)
                    i++
                }
                Text(
                    InlineText(paragraph.joinToString("\n"), baseColor),
                    color = baseColor,
                    fontSize = fontSize,
                    lineHeight = lineHeight
                )
            }
        }
    }
}

private fun isParagraphBreak(line: String): Boolean {
    val trimmed = line.trimStart()
    return trimmed.isEmpty() ||
        trimmed.startsWith("```") ||
        trimmed.startsWith("#") ||
        trimmed.startsWith(">") ||
        HorizontalRuleRegex.matches(trimmed) ||
        BulletRegex.containsMatchIn(line) ||
        NumberedRegex.containsMatchIn(line)
}

private fun splitTableRow(line: String): List<String> {
    return line.trim().trim('|').split('|').map { it.trim() }
}

@Composable
private fun MarkdownTable(header: List<String>, rows: List<List<String>>, fontSize: TextUnit, baseColor: Color) {
    val columns = maxOf(header.size, rows.maxOfOrNull { it.size } ?: 0)
    if (columns == 0) return
    Surface(
        shape = RectangleShape,
        color = NostromaColors.PaperDark,
        border = androidx.compose.foundation.BorderStroke(1.dp, NostromaColors.Line),
        modifier = Modifier.fillMaxWidth()
    ) {
        Column(Modifier.fillMaxWidth().padding(6.dp)) {
            Row(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
                for (c in 0 until columns) {
                    Text(
                        InlineText(header.getOrElse(c) { "" }, baseColor, bold = true),
                        color = baseColor,
                        fontSize = (fontSize.value - 2f).sp,
                        fontWeight = FontWeight.Bold,
                        modifier = Modifier.weight(1f).padding(horizontal = 4.dp)
                    )
                }
            }
            HorizontalDivider(color = NostromaColors.Line)
            for (row in rows) {
                Row(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
                    for (c in 0 until columns) {
                        Text(
                            InlineText(row.getOrElse(c) { "" }, baseColor),
                            color = baseColor,
                            fontSize = (fontSize.value - 2f).sp,
                            modifier = Modifier.weight(1f).padding(horizontal = 4.dp)
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun CodeBlock(language: String, code: String) {
    val clipboard = LocalClipboardManager.current
    var copied by remember(code) { mutableStateOf(false) }
    val background = NostromaColors.CodeBg
    val codeInk = NostromaColors.CodeInk
    val muted = Color(0xFFBF9555)
    val accent = Color(0xFFFFC34D)
    Column(
        Modifier
            .fillMaxWidth()
            .background(background, RectangleShape)
            .border(1.dp, NostromaColors.Line, RectangleShape)
    ) {
        Row(
            Modifier.fillMaxWidth().padding(start = 10.dp, end = 2.dp, top = 2.dp),
            verticalAlignment = androidx.compose.ui.Alignment.CenterVertically
        ) {
            Text(
                language.ifBlank { "code" }.uppercase(),
                color = muted,
                fontSize = 10.sp,
                letterSpacing = 0.8.sp,
                modifier = Modifier.weight(1f)
            )
            TextButton(
                onClick = {
                    clipboard.setText(AnnotatedString(code))
                    copied = true
                },
                colors = ButtonDefaults.textButtonColors(contentColor = accent)
            ) {
                Text(
                    if (copied) androidx.compose.ui.res.stringResource(ai.nostroma.android.R.string.copied)
                    else androidx.compose.ui.res.stringResource(ai.nostroma.android.R.string.copy),
                    fontSize = 10.sp,
                    letterSpacing = 0.5.sp
                )
            }
        }
        Box(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(start = 10.dp, end = 10.dp, bottom = 10.dp)) {
            Text(
                code,
                color = codeInk,
                fontFamily = NostromaMono,
                fontSize = 13.sp,
                lineHeight = 19.sp,
                softWrap = false
            )
        }
    }
}

@Composable
private fun InlineText(
    text: String,
    baseColor: Color,
    bold: Boolean = false,
    italic: Boolean = false
): AnnotatedString {
    val linkColor = if (baseColor == NostromaColors.OnAmber) NostromaColors.OnAmber else NostromaColors.AmberDark
    return remember(text, baseColor, bold, italic, linkColor) {
        buildAnnotatedString {
            appendInline(this, text, baseColor, linkColor, bold, italic)
        }
    }
}

private fun appendInline(
    builder: androidx.compose.ui.text.AnnotatedString.Builder,
    text: String,
    baseColor: Color,
    linkColor: Color,
    bold: Boolean,
    italic: Boolean
) {
    val style = SpanStyle(
        color = baseColor,
        fontWeight = if (bold) FontWeight.Bold else null,
        fontStyle = if (italic) FontStyle.Italic else null
    )
    var i = 0
    while (i < text.length) {
        when {
            text.startsWith("**", i) -> {
                val end = text.indexOf("**", i + 2)
                if (end > i + 2) {
                    builder.withStyle(style) {
                        appendInline(this, text.substring(i + 2, end), baseColor, linkColor, true, italic)
                    }
                    i = end + 2
                } else {
                    builder.withStyle(style) { append("**") }
                    i += 2
                }
            }
            text[i] == '*' && i + 1 < text.length && text[i + 1] != ' ' -> {
                val end = text.indexOf('*', i + 1)
                if (end > i + 1) {
                    builder.withStyle(style) {
                        appendInline(this, text.substring(i + 1, end), baseColor, linkColor, bold, true)
                    }
                    i = end + 1
                } else {
                    builder.withStyle(style) { append('*') }
                    i++
                }
            }
            text[i] == '`' -> {
                val end = text.indexOf('`', i + 1)
                if (end > i + 1) {
                    builder.withStyle(
                        style.merge(
                            SpanStyle(
                                fontFamily = NostromaMono,
                                color = NostromaColors.CodeInk,
                                background = NostromaColors.CodeBg,
                                fontSize = 13.sp
                            )
                        )
                    ) { append(text.substring(i + 1, end)) }
                    i = end + 1
                } else {
                    builder.withStyle(style) { append('`') }
                    i++
                }
            }
            text[i] == '[' -> {
                val close = text.indexOf("](", i + 1)
                val end = if (close > 0) text.indexOf(')', close + 2) else -1
                if (close > 0 && end > close + 2) {
                    val label = text.substring(i + 1, close)
                    val url = text.substring(close + 2, end)
                    val linkStyle = TextLinkStyles(
                        style = SpanStyle(color = linkColor, textDecoration = TextDecoration.Underline)
                    )
                    builder.withLink(LinkAnnotation.Url(url, linkStyle)) { append(label) }
                    i = end + 1
                } else {
                    builder.withStyle(style) { append('[') }
                    i++
                }
            }
            text.startsWith("http://", i) || text.startsWith("https://", i) -> {
                var end = i
                while (end < text.length && !text[end].isWhitespace() && text[end] != ')' && text[end] != ']') end++
                val url = text.substring(i, end)
                val linkStyle = TextLinkStyles(
                    style = SpanStyle(color = linkColor, textDecoration = TextDecoration.Underline)
                )
                builder.withLink(LinkAnnotation.Url(url, linkStyle)) { append(url) }
                i = end
            }
            else -> {
                val next = text.indexOfFirstFrom(i) { c -> c == '*' || c == '`' || c == '[' || c == 'h' }
                val end = if (next <= i) i + 1 else next
                builder.withStyle(style) { append(text.substring(i, end)) }
                i = end
            }
        }
    }
}

private inline fun String.indexOfFirstFrom(start: Int, predicate: (Char) -> Boolean): Int {
    for (i in start until length) if (predicate(this[i])) return i
    return length
}
