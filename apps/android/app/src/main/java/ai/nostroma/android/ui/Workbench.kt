package ai.nostroma.android.ui

import android.annotation.SuppressLint
import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.webkit.ConsoleMessage
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredHeight
import androidx.compose.foundation.layout.requiredWidth
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import ai.nostroma.android.AppMode
import ai.nostroma.android.AppViewModel
import ai.nostroma.android.R
import ai.nostroma.android.data.DeviceInfo
import ai.nostroma.android.data.formatBytes
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.math.roundToInt

private data class WorkbenchTabDef(val id: String, val label: Int, val icon: String)
private data class ConsoleRow(val kind: String, val level: String = "", val text: String = "", val time: String = "")
private data class TermLine(val kind: String, val text: String)

private sealed interface FilePreview {
    data class Text(val text: String) : FilePreview
    object TooLarge : FilePreview
    object Unsupported : FilePreview
    object Error : FilePreview
}

private const val MaxTokensCeiling = 1048576

private val Tabs = listOf(
    WorkbenchTabDef("live", R.string.workbench_live, "play"),
    WorkbenchTabDef("terminal", R.string.workbench_terminal, "computer"),
    WorkbenchTabDef("browser", R.string.workbench_browser, "link"),
    WorkbenchTabDef("files", R.string.workbench_files, "folder"),
    WorkbenchTabDef("run", R.string.workbench_run, "sliders")
)

@Composable
fun WorkbenchPanel(
    vm: AppViewModel,
    tab: String,
    docked: Boolean,
    onTabChange: (String) -> Unit,
    onClose: () -> Unit,
    modifier: Modifier = Modifier
) {
    Surface(
        shape = RectangleShape,
        color = NostromaColors.Surface,
        modifier = modifier.clickable(
            interactionSource = remember { MutableInteractionSource() },
            indication = null,
            onClick = {}
        )
    ) {
        Column(Modifier.fillMaxSize()) {
            if (docked) {
                // instrument-shell.css (min-width 1024px): one 36px head, 52px rail, 52px tabs.
                Row(
                    Modifier
                        .fillMaxWidth()
                        .height(36.dp)
                        .background(NostromaColors.PaperDark)
                        .drawBehind {
                            drawLine(NostromaColors.Line, Offset(0f, size.height), Offset(size.width, size.height), 1.dp.toPx())
                        }
                        .padding(start = 14.dp, end = 10.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        stringResource(R.string.workbench).uppercase(),
                        color = NostromaColors.InkMuted,
                        fontSize = 9.sp,
                        fontWeight = FontWeight.SemiBold,
                        letterSpacing = 1.62.sp,
                        modifier = Modifier.weight(1f)
                    )
                    WbCloseButton(onClose, 28.dp, 15.dp, NostromaColors.InkMuted)
                }
                Row(Modifier.weight(1f).fillMaxWidth()) {
                    Column(Modifier.width(52.dp).fillMaxHeight()) {
                        Tabs.forEachIndexed { index, item ->
                            val active = item.id == tab
                            val bg = if (active) NostromaColors.Surface else Color.Transparent
                            Box(
                                Modifier
                                    .fillMaxWidth()
                                    .height(52.dp)
                                    .background(bg)
                                    .drawBehind {
                                        drawLine(NostromaColors.LineSoft, Offset(0f, size.height), Offset(size.width, size.height), 1.dp.toPx())
                                    }
                                    .clickable { onTabChange(item.id) }
                            ) {
                                if (active) {
                                    Box(
                                        Modifier
                                            .align(Alignment.CenterStart)
                                            .fillMaxHeight()
                                            .width(2.dp)
                                            .background(NostromaColors.AmberDark)
                                    )
                                }
                                Column(
                                    Modifier.align(Alignment.Center),
                                    horizontalAlignment = Alignment.CenterHorizontally,
                                    verticalArrangement = Arrangement.spacedBy(2.dp)
                                ) {
                                    WbIcon(item.icon, if (active) NostromaColors.AmberDark else NostromaColors.InkMuted, 16.dp)
                                    Text(
                                        stringResource(item.label).uppercase(),
                                        color = if (active) NostromaColors.AmberDark else NostromaColors.InkMuted,
                                        fontSize = 8.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        letterSpacing = 0.sp,
                                        maxLines = 1
                                    )
                                }
                            }
                        }
                    }
                    Box(Modifier.width(1.dp).fillMaxHeight().background(NostromaColors.Line))
                    Box(Modifier.weight(1f).fillMaxHeight()) {
                        WorkbenchBody(vm, tab)
                    }
                }
            } else {
                // Drawer: workbench.css head (64px), brand mark, VT323 title, 47px horizontal tabs.
                Row(
                    Modifier
                        .fillMaxWidth()
                        .height(64.dp)
                        .background(NostromaColors.Surface)
                        .drawBehind {
                            drawLine(NostromaColors.Line, Offset(0f, size.height), Offset(size.width, size.height), 1.dp.toPx())
                        }
                        .padding(start = 16.dp, end = 12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Box(
                        Modifier.size(21.dp).background(NostromaColors.Amber),
                        contentAlignment = Alignment.Center
                    ) {
                        Text(
                            "N",
                            color = NostromaColors.OnAmber,
                            fontFamily = NostromaDisplay,
                            fontSize = 22.sp,
                            lineHeight = 22.sp
                        )
                    }
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(
                            stringResource(R.string.workbench).uppercase(),
                            color = NostromaColors.AmberDark,
                            fontFamily = NostromaDisplay,
                            fontSize = 24.sp,
                            lineHeight = 22.sp,
                            letterSpacing = 2.64.sp,
                            maxLines = 1,
                            style = TextStyle(shadow = Shadow(NostromaColors.Amber.copy(alpha = 0.35f), Offset.Zero, 14f))
                        )
                        Text(
                            stringResource(R.string.workbench_local_tools).uppercase(),
                            color = NostromaColors.InkMuted,
                            fontSize = 11.sp,
                            fontWeight = FontWeight.SemiBold,
                            letterSpacing = 1.76.sp,
                            lineHeight = 11.sp,
                            maxLines = 1
                        )
                    }
                    WbCloseButton(onClose, 36.dp, 18.dp, NostromaColors.Ink)
                }
                Row(
                    Modifier
                        .fillMaxWidth()
                        .height(47.dp)
                        .background(NostromaColors.PaperDark)
                        .drawBehind {
                            drawLine(NostromaColors.Line, Offset(0f, size.height), Offset(size.width, size.height), 1.dp.toPx())
                        }
                ) {
                    Tabs.forEachIndexed { index, item ->
                        val active = item.id == tab
                        Box(
                            Modifier
                                .weight(1f)
                                .fillMaxHeight()
                                .background(if (active) NostromaColors.AmberTint else Color.Transparent)
                                .drawBehind {
                                    if (index < Tabs.lastIndex) {
                                        drawLine(NostromaColors.LineSoft, Offset(size.width, 0f), Offset(size.width, size.height), 1.dp.toPx())
                                    }
                                    if (active) {
                                        drawRect(NostromaColors.Amber, Offset(0f, size.height - 2.dp.toPx()), Size(size.width, 2.dp.toPx()))
                                    }
                                }
                                .clickable { onTabChange(item.id) },
                            contentAlignment = Alignment.Center
                        ) {
                            Column(
                                horizontalAlignment = Alignment.CenterHorizontally,
                                verticalArrangement = Arrangement.spacedBy(5.dp)
                            ) {
                                WbIcon(item.icon, if (active) NostromaColors.AmberDark else NostromaColors.InkMuted, 15.dp)
                                Text(
                                    stringResource(item.label).uppercase(),
                                    color = if (active) NostromaColors.AmberDark else NostromaColors.InkMuted,
                                    fontSize = 11.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    letterSpacing = 1.1.sp,
                                    lineHeight = 11.sp,
                                    maxLines = 1
                                )
                            }
                        }
                    }
                }
                Box(Modifier.weight(1f).fillMaxWidth()) {
                    WorkbenchBody(vm, tab)
                }
            }
        }
    }
}

@Composable
private fun WorkbenchBody(vm: AppViewModel, tab: String) {
    Box(Modifier.fillMaxSize()) {
        Tabs.forEach { item ->
            key(item.id) {
                Box(
                    Modifier.then(
                        if (item.id == tab) Modifier.fillMaxSize() else Modifier.size(0.dp).clipToBounds()
                    )
                ) {
                    when (item.id) {
                        "live" -> WorkbenchLivePane()
                        "terminal" -> WorkbenchTerminalPane()
                        "browser" -> WorkbenchBrowserPane()
                        "files" -> WorkbenchFilesPane()
                        else -> WorkbenchRunPane(vm)
                    }
                }
            }
        }
    }
}

// ---------------------------------------------------------------- shared chrome

@Composable
private fun WbCloseButton(onClose: () -> Unit, size: Dp, iconSize: Dp, tint: Color) {
    val closeLabel = stringResource(R.string.close)
    Box(
        Modifier
            .size(size)
            .semantics {
                contentDescription = closeLabel
                role = Role.Button
            }
            .clickable(onClick = onClose),
        contentAlignment = Alignment.Center
    ) {
        WbIcon("close", tint, iconSize)
    }
}

@Composable
private fun WorkbenchBar(
    icon: String,
    label: String,
    actions: @Composable RowScope.() -> Unit = {}
) {
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 36.dp)
            .background(NostromaColors.PaperDark)
            .drawBehind {
                drawLine(NostromaColors.Line, Offset(0f, size.height), Offset(size.width, size.height), 1.dp.toPx())
            }
            .padding(horizontal = 10.dp, vertical = 5.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        Box(Modifier.size(6.dp).background(NostromaColors.AmberDark))
        Row(
            Modifier.weight(1f),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp)
        ) {
            WbIcon(icon, NostromaColors.InkSoft, 14.dp)
            Text(
                label.uppercase(),
                color = NostromaColors.InkSoft,
                fontSize = 9.sp,
                fontWeight = FontWeight.SemiBold,
                letterSpacing = 0.72.sp,
                lineHeight = 11.sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
        }
        actions()
    }
}

@Composable
private fun WbRunButton(label: String, onClick: () -> Unit) {
    Row(
        Modifier
            .height(28.dp)
            .background(NostromaColors.Amber, RectangleShape)
            .border(1.dp, NostromaColors.Amber, RectangleShape)
            .clickable(onClick = onClick)
            .padding(horizontal = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(5.dp)
    ) {
        WbIcon("play", NostromaColors.OnAmber, 14.dp)
        Text(
            label.uppercase(),
            color = NostromaColors.OnAmber,
            fontSize = 11.sp,
            fontWeight = FontWeight.SemiBold,
            letterSpacing = 0.66.sp,
            maxLines = 1
        )
    }
}

private fun Modifier.dashedBorder(color: Color): Modifier = drawBehind {
    val stroke = 1.dp.toPx()
    drawRect(
        color,
        style = Stroke(width = stroke, pathEffect = PathEffect.dashPathEffect(floatArrayOf(4.dp.toPx(), 3.dp.toPx())))
    )
}

@Composable
private fun WbTextLink(
    icon: String,
    label: String,
    enabled: Boolean,
    onClick: () -> Unit,
    height: Dp = 28.dp
) {
    Box(
        Modifier
            .height(height)
            .semantics {
                contentDescription = label
                role = Role.Button
            }
            .background(if (enabled) Color.Transparent else NostromaColors.PaperDark, RectangleShape)
            .then(if (enabled) Modifier.border(1.dp, Color.Transparent, RectangleShape) else Modifier.dashedBorder(NostromaColors.InkMuted))
            .clickable(enabled = enabled, onClick = onClick)
            .padding(horizontal = 5.dp),
        contentAlignment = Alignment.Center
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(5.dp)
        ) {
            WbIcon(icon, NostromaColors.InkMuted, 14.dp)
            Text(
                label,
                color = NostromaColors.InkMuted,
                fontSize = 11.sp,
                fontWeight = FontWeight.SemiBold,
                letterSpacing = 0.66.sp,
                maxLines = 1
            )
        }
    }
}

@Composable
private fun WbIconButton(
    icon: String,
    description: String,
    enabled: Boolean,
    onClick: () -> Unit,
    size: Dp = 26.dp,
    rotation: Float = 0f,
    tint: Color = NostromaColors.InkMuted
) {
    Box(
        Modifier
            .size(size)
            .semantics {
                contentDescription = description
                role = Role.Button
            }
            .background(if (enabled) Color.Transparent else NostromaColors.PaperDark, RectangleShape)
            .then(if (enabled) Modifier.border(1.dp, NostromaColors.Line, RectangleShape) else Modifier.dashedBorder(NostromaColors.InkMuted))
            .clickable(enabled = enabled, onClick = onClick),
        contentAlignment = Alignment.Center
    ) {
        WbIcon(icon, if (enabled) tint else NostromaColors.InkMuted, 15.dp, Modifier.rotate(rotation))
    }
}

@Composable
private fun WbFoldButton(expanded: Boolean, onClick: () -> Unit) {
    val foldLabel = stringResource(if (expanded) R.string.hide_code else R.string.show_code)
    Box(
        Modifier
            .size(22.dp)
            .semantics {
                contentDescription = foldLabel
                role = Role.Button
            }
            .background(Color.Transparent, RectangleShape)
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center
    ) {
        WbIcon("chevron", NostromaColors.InkMuted, 13.dp, Modifier.rotate(if (expanded) 0f else 180f))
    }
}

@Composable
private fun WbToolButton(icon: String, active: Boolean, onClick: () -> Unit, description: String) {
    Box(
        Modifier
            .size(width = 24.dp, height = 22.dp)
            .semantics {
                contentDescription = description
                role = Role.Button
            }
            .background(Color.Transparent, RectangleShape)
            .border(1.dp, if (active) NostromaColors.AmberDark else Color.Transparent, RectangleShape)
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center
    ) {
        WbIcon(icon, if (active) NostromaColors.AmberDark else NostromaColors.InkMuted, 14.dp)
    }
}

@Composable
private fun WbIcon(kind: String, tint: Color, size: Dp = 16.dp, modifier: Modifier = Modifier) {
    Canvas(modifier.size(size)) {
        val w = this.size.width
        val h = this.size.height
        val u = w / 24f
        val sw = 1.8f * u
        val stroke = Stroke(width = sw, cap = StrokeCap.Square)
        when (kind) {
            "play" -> {
                val path = Path().apply {
                    moveTo(8f * u, 5f * u)
                    lineTo(19f * u, 12f * u)
                    lineTo(8f * u, 19f * u)
                    close()
                }
                drawPath(path, tint)
            }
            "computer" -> {
                drawRect(tint, Offset(3f * u, 4f * u), Size(18f * u, 12f * u), style = stroke)
                drawLine(tint, Offset(8f * u, 20f * u), Offset(16f * u, 20f * u), sw, StrokeCap.Square)
                drawLine(tint, Offset(12f * u, 16f * u), Offset(12f * u, 20f * u), sw, StrokeCap.Square)
            }
            "link" -> {
                withTransform({ rotate(-45f, center) }) {
                    drawRoundRect(
                        tint,
                        topLeft = Offset(center.x - 9f * u, center.y - 3.5f * u),
                        size = Size(10f * u, 7f * u),
                        cornerRadius = CornerRadius(3.5f * u),
                        style = Stroke(sw)
                    )
                    drawRoundRect(
                        tint,
                        topLeft = Offset(center.x - 1f * u, center.y - 3.5f * u),
                        size = Size(10f * u, 7f * u),
                        cornerRadius = CornerRadius(3.5f * u),
                        style = Stroke(sw)
                    )
                }
            }
            "folder" -> {
                val path = Path().apply {
                    moveTo(3f * u, 6f * u)
                    lineTo(9f * u, 6f * u)
                    lineTo(11f * u, 8f * u)
                    lineTo(21f * u, 8f * u)
                    lineTo(21f * u, 19f * u)
                    lineTo(3f * u, 19f * u)
                    close()
                }
                drawPath(path, tint, style = stroke)
            }
            "file" -> {
                val path = Path().apply {
                    moveTo(6f * u, 3f * u)
                    lineTo(14f * u, 3f * u)
                    lineTo(19f * u, 8f * u)
                    lineTo(19f * u, 21f * u)
                    lineTo(6f * u, 21f * u)
                    close()
                }
                drawPath(path, tint, style = stroke)
                drawLine(tint, Offset(14f * u, 3f * u), Offset(14f * u, 8f * u), sw, StrokeCap.Square)
                drawLine(tint, Offset(14f * u, 8f * u), Offset(19f * u, 8f * u), sw, StrokeCap.Square)
            }
            "sliders" -> {
                drawLine(tint, Offset(4f * u, 7f * u), Offset(13f * u, 7f * u), sw, StrokeCap.Square)
                drawLine(tint, Offset(19f * u, 7f * u), Offset(20f * u, 7f * u), sw, StrokeCap.Square)
                drawCircle(tint, radius = 2f * u, center = Offset(16f * u, 7f * u), style = stroke)
                drawLine(tint, Offset(4f * u, 17f * u), Offset(5f * u, 17f * u), sw, StrokeCap.Square)
                drawLine(tint, Offset(11f * u, 17f * u), Offset(20f * u, 17f * u), sw, StrokeCap.Square)
                drawCircle(tint, radius = 2f * u, center = Offset(8f * u, 17f * u), style = stroke)
            }
            "refresh" -> {
                drawArc(
                    tint,
                    startAngle = -55f,
                    sweepAngle = 290f,
                    useCenter = false,
                    topLeft = Offset(4f * u, 4f * u),
                    size = Size(16f * u, 16f * u),
                    style = Stroke(sw, cap = StrokeCap.Square)
                )
                drawLine(tint, Offset(17f * u, 2.5f * u), Offset(18.5f * u, 7.5f * u), sw, StrokeCap.Square)
                drawLine(tint, Offset(18.5f * u, 7.5f * u), Offset(13.5f * u, 6.3f * u), sw, StrokeCap.Square)
            }
            "chevron" -> {
                val path = Path().apply {
                    moveTo(6f * u, 9f * u)
                    lineTo(12f * u, 15f * u)
                    lineTo(18f * u, 9f * u)
                }
                drawPath(path, tint, style = stroke)
            }
            "close" -> {
                drawLine(tint, Offset(6f * u, 6f * u), Offset(18f * u, 18f * u), sw, StrokeCap.Square)
                drawLine(tint, Offset(18f * u, 6f * u), Offset(6f * u, 18f * u), sw, StrokeCap.Square)
            }
            "send" -> {
                val path = Path().apply {
                    moveTo(3f * u, 11.5f * u)
                    lineTo(21f * u, 4f * u)
                    lineTo(14.5f * u, 20f * u)
                    lineTo(11f * u, 13f * u)
                    close()
                }
                drawPath(path, tint, style = stroke)
            }
            "trash" -> {
                drawLine(tint, Offset(4f * u, 6f * u), Offset(20f * u, 6f * u), sw, StrokeCap.Square)
                drawLine(tint, Offset(9f * u, 6f * u), Offset(9f * u, 4f * u), sw, StrokeCap.Square)
                drawLine(tint, Offset(9f * u, 4f * u), Offset(15f * u, 4f * u), sw, StrokeCap.Square)
                drawLine(tint, Offset(15f * u, 4f * u), Offset(15f * u, 6f * u), sw, StrokeCap.Square)
                drawLine(tint, Offset(6f * u, 6f * u), Offset(7f * u, 20f * u), sw, StrokeCap.Square)
                drawLine(tint, Offset(18f * u, 6f * u), Offset(17f * u, 20f * u), sw, StrokeCap.Square)
                drawLine(tint, Offset(7f * u, 20f * u), Offset(17f * u, 20f * u), sw, StrokeCap.Square)
                drawLine(tint, Offset(10f * u, 10f * u), Offset(10.5f * u, 17f * u), sw * 0.8f, StrokeCap.Square)
                drawLine(tint, Offset(14f * u, 10f * u), Offset(13.5f * u, 17f * u), sw * 0.8f, StrokeCap.Square)
            }
        }
    }
}

private fun Modifier.fieldBottomLine(): Modifier = drawBehind {
    drawLine(NostromaColors.LineSoft, Offset(0f, size.height), Offset(size.width, size.height), 1.dp.toPx())
}

// ---------------------------------------------------------------------- Live

private const val DefaultLiveHtml = """<!doctype html>
<html>
<head>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  html, body { margin: 0; height: 100%; display: grid; place-items: center; background: #11100d; color: #efe7d6; font-family: ui-monospace, monospace; }
  .card { text-align: center; padding: 24px; }
  h1 { font-size: 18px; letter-spacing: .18em; color: #f0a52e; margin: 0 0 8px; }
  p { font-size: 12px; opacity: .7; margin: 0; }
</style>
</head>
<body>
  <div class="card">
    <h1>NOSTROMA LIVE</h1>
    <p>Edit HTML on the left, preview on the right.</p>
  </div>
  <script>console.log('Sandbox ready');</script>
</body>
</html>"""

@Composable
private fun WorkbenchLivePane() {
    var html by rememberSaveable { mutableStateOf(DefaultLiveHtml) }
    var split by rememberSaveable { mutableStateOf(0.43f) }
    var codeFolded by rememberSaveable { mutableStateOf(false) }
    var previewFolded by rememberSaveable { mutableStateOf(false) }
    var device by rememberSaveable { mutableStateOf("desktop") }
    var runKey by remember { mutableStateOf(0) }
    var runNumber by remember { mutableStateOf(0) }
    var firstHtml by remember { mutableStateOf(true) }
    val entries = remember { mutableStateListOf<ConsoleRow>() }
    val timeFormat = remember { SimpleDateFormat("HH:mm:ss", Locale.US) }
    val context = LocalContext.current
    val webView = remember {
        WebView(context).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            setBackgroundColor(NostromaColors.CodeBg.toArgb())
            webViewClient = WebViewClient()
            webChromeClient = object : WebChromeClient() {
                override fun onConsoleMessage(message: ConsoleMessage): Boolean {
                    val level = when (message.messageLevel()) {
                        ConsoleMessage.MessageLevel.WARNING -> "warn"
                        ConsoleMessage.MessageLevel.ERROR -> "error"
                        else -> "log"
                    }
                    entries.add(ConsoleRow(kind = "line", level = level, text = message.message() ?: ""))
                    if (entries.size > 200) entries.removeAt(0)
                    return true
                }
            }
        }
    }
    DisposableEffect(webView) {
        onDispose { runCatching { webView.destroy() } }
    }
    LaunchedEffect(runKey) {
        runNumber += 1
        entries.add(ConsoleRow(kind = "run", text = "RUN $runNumber", time = timeFormat.format(Date())))
        if (entries.size > 200) entries.removeAt(0)
        webView.loadDataWithBaseURL("https://live.nostroma.local/", html, "text/html", "utf-8", null)
    }
    LaunchedEffect(html) {
        if (firstHtml) {
            firstHtml = false
        } else {
            kotlinx.coroutines.delay(650)
            runKey += 1
        }
    }
    val consoleCount = entries.count { it.kind == "line" }

    Column(Modifier.fillMaxSize().background(NostromaColors.Surface)) {
        WorkbenchBar(
            icon = "file",
            label = stringResource(R.string.sandbox),
            actions = {
                WbRunButton(stringResource(R.string.run_command)) { runKey += 1 }
            }
        )
        // The project tools strip above the preview (instrument-shell.css).
        Row(
            Modifier
                .fillMaxWidth()
                .background(NostromaColors.PaperDark)
                .drawBehind {
                    drawLine(NostromaColors.Line, Offset(0f, size.height), Offset(size.width, size.height), 1.dp.toPx())
                }
                .padding(horizontal = 8.dp, vertical = 3.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp)
        ) {
            Text(
                stringResource(R.string.project).uppercase(),
                color = NostromaColors.InkMuted,
                fontSize = 8.sp,
                fontWeight = FontWeight.SemiBold,
                letterSpacing = 1.12.sp,
                modifier = Modifier.weight(1f)
            )
            WbToolButton("refresh", false, { runKey += 1 }, stringResource(R.string.reload))
            WbToolButton(
                "file",
                !codeFolded,
                { codeFolded = !codeFolded },
                stringResource(if (codeFolded) R.string.show_code else R.string.hide_code)
            )
        }
        BoxWithConstraints(Modifier.weight(1f).fillMaxWidth()) {
            val totalHeight = constraints.maxHeight.toFloat().coerceAtLeast(1f)
            Column(Modifier.fillMaxSize()) {
                if (codeFolded) {
                    LiveCodeHeader(expanded = false) { codeFolded = false }
                } else {
                    Column(
                        Modifier
                            .weight(if (previewFolded) 1f else split)
                            .fillMaxWidth()
                            .background(NostromaColors.CodeBg)
                    ) {
                        LiveCodeHeader(expanded = true) { codeFolded = true }
                        BasicTextField(
                            value = html,
                            onValueChange = { html = it },
                            textStyle = TextStyle(
                                color = NostromaColors.CodeInk,
                                fontSize = 12.sp,
                                lineHeight = 18.6.sp,
                                fontFamily = NostromaMono
                            ),
                            cursorBrush = SolidColor(NostromaColors.Amber),
                            modifier = Modifier
                                .fillMaxSize()
                                .verticalScroll(rememberScrollState())
                                .padding(12.dp)
                        )
                    }
                }
                if (!codeFolded && !previewFolded) {
                    Box(
                        Modifier
                            .fillMaxWidth()
                            .height(7.dp)
                            .background(NostromaColors.Line)
                            .pointerInput(totalHeight) {
                                detectVerticalDragGestures { change, dragAmount ->
                                    change.consume()
                                    split = (split + dragAmount / totalHeight).coerceIn(0.18f, 0.82f)
                                }
                            }
                    )
                }
                if (previewFolded) {
                    LivePreviewHeader(device, { device = it }, expanded = false) { previewFolded = false }
                } else {
                    Column(
                        Modifier
                            .weight(if (codeFolded) 1f else (1f - split))
                            .fillMaxWidth()
                            .background(NostromaColors.Surface)
                    ) {
                        LivePreviewHeader(device, { device = it }, expanded = true) { previewFolded = true }
                        BoxWithConstraints(
                            Modifier
                                .weight(1f)
                                .fillMaxWidth()
                                .background(NostromaColors.CodeBg)
                                .clipToBounds()
                        ) {
                            val scale = when (device) {
                                "tablet" -> 0.36f
                                "phone" -> 0.7f
                                else -> 1f
                            }
                            val previewModifier = if (scale == 1f) {
                                Modifier.fillMaxSize()
                            } else {
                                val frameWidth = if (device == "tablet") 768.dp else 390.dp
                                Modifier
                                    .requiredWidth(frameWidth)
                                    .requiredHeight(maxHeight / scale)
                                    .graphicsLayer(scaleX = scale, scaleY = scale, transformOrigin = TransformOrigin(0f, 0f))
                            }
                            AndroidView(factory = { webView }, modifier = previewModifier)
                        }
                        SandboxConsole(
                            entries = entries,
                            count = consoleCount,
                            onClear = { entries.clear() }
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun LiveCodeHeader(expanded: Boolean, onFold: () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .height(32.dp)
            .background(NostromaColors.PaperDark)
            .drawBehind {
                drawLine(NostromaColors.Line, Offset(0f, size.height), Offset(size.width, size.height), 1.dp.toPx())
            }
            .padding(start = 10.dp, end = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp)
    ) {
        WbIcon("file", NostromaColors.InkMuted, 13.dp)
        Text(
            stringResource(R.string.sandbox).uppercase(),
            color = NostromaColors.InkMuted,
            fontSize = 11.sp,
            fontWeight = FontWeight.SemiBold,
            letterSpacing = 1.32.sp,
            modifier = Modifier.weight(1f)
        )
        WbFoldButton(expanded = expanded, onClick = onFold)
    }
}

@Composable
private fun LivePreviewHeader(device: String, onDevice: (String) -> Unit, expanded: Boolean, onFold: () -> Unit) {
    BoxWithConstraints(Modifier.fillMaxWidth().height(32.dp)) {
        val showTitle = maxWidth >= 360.dp
        Row(
            Modifier
                .fillMaxSize()
                .background(NostromaColors.PaperDark)
                .drawBehind {
                    drawLine(NostromaColors.Line, Offset(0f, size.height), Offset(size.width, size.height), 1.dp.toPx())
                }
                .padding(start = 10.dp, end = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp)
        ) {
            WbIcon("play", NostromaColors.InkMuted, 13.dp)
            if (showTitle) {
                Text(
                    stringResource(R.string.preview).uppercase(),
                    color = NostromaColors.InkMuted,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.SemiBold,
                    letterSpacing = 1.32.sp,
                    maxLines = 1
                )
            }
            Row(horizontalArrangement = Arrangement.spacedBy(0.dp)) {
                DeviceButton("desktop", device, stringResource(R.string.workbench_device_desktop)) { onDevice("desktop") }
                DeviceButton("tablet", device, stringResource(R.string.workbench_device_tablet)) { onDevice("tablet") }
                DeviceButton("phone", device, stringResource(R.string.workbench_device_phone)) { onDevice("phone") }
            }
            Spacer(Modifier.weight(1f))
            WbFoldButton(expanded = expanded, onClick = onFold)
        }
    }
}

@Composable
private fun DeviceButton(id: String, current: String, label: String, onClick: () -> Unit) {
    val active = id == current
    Box(
        Modifier
            .height(22.dp)
            .semantics {
                contentDescription = label
                role = Role.Button
            }
            .background(if (active) NostromaColors.AmberTint else Color.Transparent, RectangleShape)
            .border(1.dp, if (active) NostromaColors.Amber else Color.Transparent, RectangleShape)
            .clickable(onClick = onClick)
            .padding(horizontal = 5.dp),
        contentAlignment = Alignment.Center
    ) {
        Text(
            label.uppercase(),
            color = if (active) NostromaColors.AmberDark else NostromaColors.InkMuted,
            fontSize = 11.sp,
            fontWeight = FontWeight.SemiBold,
            letterSpacing = 0.88.sp,
            lineHeight = 11.sp,
            maxLines = 1
        )
    }
}

@Composable
private fun SandboxConsole(entries: List<ConsoleRow>, count: Int, onClear: () -> Unit) {
    val scroll = rememberScrollState()
    LaunchedEffect(entries.size) {
        kotlinx.coroutines.delay(30)
        runCatching { scroll.scrollTo(scroll.maxValue) }
    }
    Column(
        Modifier
            .fillMaxWidth()
            .height(124.dp)
            .background(NostromaColors.CodeBg)
            .drawBehind {
                drawLine(NostromaColors.Line, Offset(0f, 0f), Offset(size.width, 0f), 2.dp.toPx())
            }
    ) {
        Row(
            Modifier
                .fillMaxWidth()
                .height(26.dp)
                .background(NostromaColors.PaperDark)
                .drawBehind {
                    drawLine(NostromaColors.Line, Offset(0f, size.height), Offset(size.width, size.height), 1.dp.toPx())
                }
                .padding(start = 10.dp, end = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(7.dp)
        ) {
            Text(
                stringResource(R.string.console).uppercase(),
                color = NostromaColors.InkMuted,
                fontSize = 11.sp,
                fontWeight = FontWeight.SemiBold,
                letterSpacing = 0.88.sp,
                lineHeight = 11.sp
            )
            Box(
                Modifier.background(NostromaColors.Surface, RectangleShape).padding(horizontal = 5.dp, vertical = 2.dp)
            ) {
                Text(count.toString(), color = NostromaColors.InkMuted, fontSize = 11.sp, lineHeight = 11.sp)
            }
            Spacer(Modifier.weight(1f))
            WbTextLink(
                icon = "trash",
                label = stringResource(R.string.clear),
                enabled = count > 0,
                onClick = onClear,
                height = 20.dp
            )
        }
        Column(
            Modifier
                .fillMaxSize()
                .verticalScroll(scroll)
                .padding(start = 10.dp, end = 10.dp, top = 5.dp, bottom = 7.dp)
        ) {
            entries.forEachIndexed { index, row ->
                if (row.kind == "run") {
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .then(
                                if (index > 0) Modifier.drawBehind {
                                    drawLine(
                                        NostromaColors.Line,
                                        Offset(0f, 0f),
                                        Offset(size.width, 0f),
                                        1.dp.toPx(),
                                        pathEffect = PathEffect.dashPathEffect(floatArrayOf(4.dp.toPx(), 3.dp.toPx()))
                                    )
                                } else Modifier
                            )
                            .padding(top = if (index > 0) 10.dp else 0.dp, bottom = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(7.dp)
                    ) {
                        Text(row.text, color = NostromaColors.CodeMuted, fontSize = 11.sp, letterSpacing = 0.66.sp)
                        Text("index.html", color = NostromaColors.CodeMuted, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                        Text(row.time, color = NostromaColors.CodeMuted, fontSize = 11.sp)
                    }
                } else {
                    Row(
                        Modifier.fillMaxWidth().padding(vertical = 1.dp),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Text(
                            row.level.uppercase(),
                            color = NostromaColors.CodeMuted,
                            fontSize = 11.sp,
                            fontWeight = FontWeight.SemiBold,
                            letterSpacing = 0.66.sp,
                            lineHeight = 17.6.sp,
                            modifier = Modifier.width(38.dp)
                        )
                        Text(
                            row.text,
                            color = when (row.level) {
                                "warn" -> NostromaColors.CodeWarn
                                "error" -> NostromaColors.CodeDanger
                                else -> NostromaColors.CodeInk
                            },
                            fontSize = 11.sp,
                            lineHeight = 17.6.sp,
                            fontFamily = NostromaMono
                        )
                    }
                }
            }
        }
    }
}

// ------------------------------------------------------------------ Terminal

@Composable
private fun WorkbenchTerminalPane() {
    var command by rememberSaveable { mutableStateOf("") }
    val lines = remember { mutableStateListOf<TermLine>() }
    val scroll = rememberScrollState()
    val unavailable = stringResource(R.string.terminal_unavailable)
    LaunchedEffect(lines.size) {
        kotlinx.coroutines.delay(20)
        runCatching { scroll.scrollTo(scroll.maxValue) }
    }
    fun submit() {
        val text = command.trim()
        if (text.isEmpty()) return
        lines.add(TermLine("command", text))
        lines.add(TermLine("output", unavailable))
        command = ""
    }
    Column(Modifier.fillMaxSize().background(NostromaColors.Surface)) {
        WorkbenchBar(
            icon = "computer",
            label = stringResource(R.string.working_folder),
            actions = {
                WbTextLink(
                    icon = "trash",
                    label = stringResource(R.string.clear),
                    enabled = lines.isNotEmpty(),
                    onClick = { lines.clear() }
                )
            }
        )
        Column(
            Modifier
                .weight(1f)
                .fillMaxWidth()
                .background(NostromaColors.CodeBg)
                .verticalScroll(scroll)
                .padding(horizontal = 16.dp, vertical = 14.dp)
        ) {
            if (lines.isEmpty()) {
                Text(
                    stringResource(R.string.terminal_placeholder),
                    color = NostromaColors.CodeMuted,
                    fontSize = 12.sp,
                    lineHeight = 18.6.sp,
                    fontFamily = NostromaMono
                )
                Text(
                    stringResource(R.string.workbench_terminal_note),
                    color = NostromaColors.CodeMuted.copy(alpha = 0.7f),
                    fontSize = 12.sp,
                    lineHeight = 18.6.sp,
                    fontFamily = NostromaMono
                )
            } else {
                for (line in lines) {
                    if (line.kind == "command") {
                        Row(Modifier.fillMaxWidth()) {
                            Text("❯ ", color = NostromaColors.CodeAccent, fontSize = 12.sp, lineHeight = 18.6.sp, fontWeight = FontWeight.SemiBold, fontFamily = NostromaMono)
                            Text(line.text, color = NostromaColors.CodeAccent, fontSize = 12.sp, lineHeight = 18.6.sp, fontWeight = FontWeight.SemiBold, fontFamily = NostromaMono)
                        }
                    } else {
                        Text(line.text, color = NostromaColors.CodeMuted, fontSize = 12.sp, lineHeight = 18.6.sp, fontFamily = NostromaMono, modifier = Modifier.fillMaxWidth())
                    }
                }
            }
        }
        Row(
            Modifier
                .fillMaxWidth()
                .background(NostromaColors.PaperDark)
                .drawBehind {
                    drawLine(NostromaColors.Line, Offset(0f, 0f), Offset(size.width, 0f), 1.dp.toPx())
                }
                .padding(horizontal = 12.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(7.dp)
        ) {
            Text(
                "❯",
                color = NostromaColors.Amber,
                fontSize = 12.sp,
                fontWeight = FontWeight.Bold,
                fontFamily = NostromaMono
            )
            Box(Modifier.weight(1f).height(28.dp), contentAlignment = Alignment.CenterStart) {
                if (command.isEmpty()) {
                    Text(
                        stringResource(R.string.terminal_placeholder),
                        color = NostromaColors.InkMuted,
                        fontSize = 12.sp,
                        fontFamily = NostromaMono,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
                BasicTextField(
                    value = command,
                    onValueChange = { command = it },
                    singleLine = true,
                    textStyle = TextStyle(color = NostromaColors.Ink, fontSize = 12.sp, fontFamily = NostromaMono),
                    cursorBrush = SolidColor(NostromaColors.Amber),
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
                    keyboardActions = KeyboardActions(onSend = { submit() }),
                    modifier = Modifier.fillMaxWidth()
                )
            }
            WbIconButton(
                icon = "send",
                description = stringResource(R.string.run_command),
                enabled = command.isNotBlank(),
                onClick = { submit() },
                size = 28.dp,
                tint = NostromaColors.AmberDark
            )
        }
    }
}

// ------------------------------------------------------------------- Browser

private fun normalizeUrl(input: String): String? {
    val trimmed = input.trim()
    if (trimmed.isEmpty()) return null
    return if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) trimmed else "https://$trimmed"
}

@SuppressLint("SetJavaScriptEnabled")
@Composable
private fun WorkbenchBrowserPane() {
    val context = LocalContext.current
    var address by rememberSaveable { mutableStateOf("") }
    var loadedUrl by rememberSaveable { mutableStateOf("") }
    var currentUrl by rememberSaveable { mutableStateOf("") }
    var revision by rememberSaveable { mutableStateOf(0) }
    var canBack by remember { mutableStateOf(false) }
    var canForward by remember { mutableStateOf(false) }
    var loadError by remember { mutableStateOf("") }
    var focused by remember { mutableStateOf(false) }
    val shownUrl = currentUrl.ifBlank { loadedUrl }

    fun go() {
        val next = normalizeUrl(address) ?: return
        address = next
        loadedUrl = next
        currentUrl = next
        loadError = ""
        revision += 1
    }

    val webView = remember {
        WebView(context).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            setBackgroundColor(NostromaColors.Surface.toArgb())
            webViewClient = object : WebViewClient() {
                override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                    super.onPageStarted(view, url, favicon)
                    if (!url.isNullOrBlank() && url != "about:blank") {
                        address = url
                        currentUrl = url
                    }
                    canBack = view?.canGoBack() == true
                    canForward = view?.canGoForward() == true
                    loadError = ""
                }

                override fun doUpdateVisitedHistory(view: WebView?, url: String?, isReload: Boolean) {
                    super.doUpdateVisitedHistory(view, url, isReload)
                    if (!url.isNullOrBlank() && url != "about:blank") {
                        address = url
                        currentUrl = url
                    }
                    canBack = view?.canGoBack() == true
                    canForward = view?.canGoForward() == true
                }

                override fun onReceivedError(view: WebView?, request: WebResourceRequest?, error: WebResourceError?) {
                    super.onReceivedError(view, request, error)
                    if (request?.isForMainFrame == true) {
                        loadError = error?.description?.toString().orEmpty()
                        canBack = view?.canGoBack() == true
                        canForward = view?.canGoForward() == true
                    }
                }
            }
        }
    }
    DisposableEffect(webView) {
        onDispose { runCatching { webView.destroy() } }
    }
    LaunchedEffect(loadedUrl, revision) {
        if (loadedUrl.isNotBlank() && revision > 0) {
            loadError = ""
            webView.loadUrl(loadedUrl)
        }
    }

    Column(Modifier.fillMaxSize().background(NostromaColors.Surface)) {
        Row(
            Modifier
                .fillMaxWidth()
                .background(NostromaColors.PaperDark)
                .drawBehind {
                    drawLine(NostromaColors.Line, Offset(0f, size.height), Offset(size.width, size.height), 1.dp.toPx())
                }
                .padding(horizontal = 10.dp, vertical = 5.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp)
        ) {
            WbIconButton(
                icon = "chevron",
                description = stringResource(R.string.back),
                enabled = canBack,
                onClick = { if (webView.canGoBack()) webView.goBack() },
                size = 28.dp,
                rotation = 90f
            )
            WbIconButton(
                icon = "chevron",
                description = stringResource(R.string.forward),
                enabled = canForward,
                onClick = { if (webView.canGoForward()) webView.goForward() },
                size = 28.dp,
                rotation = -90f
            )
            Box(
                Modifier
                    .weight(1f)
                    .height(28.dp)
                    .background(NostromaColors.Paper, RectangleShape)
                    .border(1.dp, if (focused) NostromaColors.Amber else NostromaColors.Line, RectangleShape)
                    .padding(horizontal = 8.dp),
                contentAlignment = Alignment.CenterStart
            ) {
                if (address.isEmpty()) {
                    Text(
                        stringResource(R.string.workbench_url_hint),
                        color = NostromaColors.InkMuted,
                        fontSize = 11.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
                BasicTextField(
                    value = address,
                    onValueChange = { address = it },
                    singleLine = true,
                    textStyle = TextStyle(color = NostromaColors.Ink, fontSize = 11.sp, fontFamily = NostromaMono),
                    cursorBrush = SolidColor(NostromaColors.Amber),
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Go),
                    keyboardActions = KeyboardActions(onGo = { go() }),
                    modifier = Modifier
                        .fillMaxWidth()
                        .onFocusChanged { focused = it.isFocused }
                )
            }
            WbIconButton(
                icon = "chevron",
                description = stringResource(R.string.workbench_go),
                enabled = address.isNotBlank(),
                onClick = { go() },
                size = 28.dp,
                rotation = -90f,
                tint = NostromaColors.AmberDark
            )
        }
        Box(Modifier.weight(1f).fillMaxWidth().background(NostromaColors.CodeBg)) {
            if (loadedUrl.isEmpty() && currentUrl.isEmpty()) {
                Column(
                    Modifier
                        .padding(12.dp)
                        .background(NostromaColors.PaperDark, RectangleShape)
                        .border(1.dp, NostromaColors.Line, RectangleShape)
                        .drawBehind {
                            drawRect(NostromaColors.AmberDark, Offset(0f, 0f), Size(2.dp.toPx(), size.height))
                        }
                        .padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    Text(
                        stringResource(R.string.workbench_browser).uppercase(),
                        color = NostromaColors.Ink,
                        fontFamily = NostromaDisplay,
                        fontSize = 18.sp,
                        lineHeight = 18.sp,
                        letterSpacing = 1.44.sp
                    )
                    Text(
                        stringResource(R.string.browser_empty_body),
                        color = NostromaColors.InkMuted,
                        fontSize = 11.sp,
                        lineHeight = 17.sp,
                        modifier = Modifier.widthIn(max = 280.dp)
                    )
                }
            } else {
                AndroidView(factory = { webView }, modifier = Modifier.fillMaxSize())
                if (loadError.isNotBlank()) {
                    Box(
                        Modifier.fillMaxSize().background(NostromaColors.CodeBg).padding(12.dp)
                    ) {
                        Column(
                            Modifier
                                .background(NostromaColors.PaperDark, RectangleShape)
                                .border(1.dp, NostromaColors.Line, RectangleShape)
                                .drawBehind {
                                    drawRect(NostromaColors.AmberDark, Offset(0f, 0f), Size(2.dp.toPx(), size.height))
                                }
                                .padding(16.dp),
                            verticalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            Text(
                                stringResource(R.string.browser_load_error),
                                color = NostromaColors.Ink,
                                fontSize = 12.sp,
                                fontWeight = FontWeight.Bold
                            )
                            Text(
                                loadError,
                                color = NostromaColors.InkMuted,
                                fontSize = 11.sp,
                                lineHeight = 17.sp,
                                modifier = Modifier.widthIn(max = 280.dp)
                            )
                        }
                    }
                }
            }
        }
        Row(
            Modifier
                .fillMaxWidth()
                .background(NostromaColors.PaperDark)
                .drawBehind {
                    drawLine(NostromaColors.Line, Offset(0f, 0f), Offset(size.width, 0f), 1.dp.toPx())
                }
                .padding(horizontal = 10.dp, vertical = 7.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Text(
                stringResource(R.string.browser_embed_note).uppercase(),
                color = NostromaColors.InkMuted,
                fontSize = 9.sp,
                fontWeight = FontWeight.SemiBold,
                letterSpacing = 0.36.sp,
                lineHeight = 11.7.sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f)
            )
            WbTextLink(
                icon = "link",
                label = stringResource(R.string.open_in_browser),
                enabled = shownUrl.isNotBlank(),
                onClick = {
                    if (shownUrl.isNotBlank()) {
                        runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(shownUrl))) }
                    }
                },
                height = 24.dp
            )
            WbTextLink(
                icon = "refresh",
                label = stringResource(R.string.reload),
                enabled = shownUrl.isNotBlank(),
                onClick = {
                    if (webView.url != null) webView.reload() else if (loadedUrl.isNotBlank()) revision += 1
                },
                height = 24.dp
            )
        }
    }
}

// --------------------------------------------------------------------- Files

@Composable
private fun WorkbenchFilesPane() {
    val context = LocalContext.current
    var reload by remember { mutableStateOf(0) }
    val files = remember(reload) {
        DeviceInfo.modelsDir(context).listFiles()
            ?.filter { it.isFile }
            ?.sortedByDescending { it.length() }
            ?: emptyList<File>()
    }
    var selected by remember { mutableStateOf<File?>(null) }
    LaunchedEffect(files) {
        val current = selected
        if (current != null && files.none { it.absolutePath == current.absolutePath }) selected = null
    }
    Column(Modifier.fillMaxSize().background(NostromaColors.Surface)) {
        WorkbenchBar(
            icon = "folder",
            label = stringResource(R.string.tab_models),
            actions = {
                WbIconButton(
                    icon = "refresh",
                    description = stringResource(R.string.reload),
                    enabled = true,
                    onClick = { reload += 1 }
                )
            }
        )
        Row(
            Modifier
                .fillMaxWidth()
                .background(NostromaColors.PaperDark)
                .drawBehind {
                    drawLine(NostromaColors.Line, Offset(0f, size.height), Offset(size.width, size.height), 1.dp.toPx())
                }
                .padding(horizontal = 10.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                stringResource(R.string.tab_models).uppercase(),
                color = NostromaColors.InkMuted,
                fontSize = 9.sp,
                fontWeight = FontWeight.SemiBold,
                letterSpacing = 0.54.sp,
                lineHeight = 11.7.sp
            )
        }
        BoxWithConstraints(Modifier.weight(1f).fillMaxWidth()) {
            val listHeight = (maxHeight * 0.38f).coerceAtLeast(92.dp)
            Column(Modifier.fillMaxSize()) {
                Box(
                    Modifier
                        .fillMaxWidth()
                        .height(listHeight)
                        .background(NostromaColors.Surface)
                        .drawBehind {
                            drawLine(NostromaColors.Line, Offset(0f, size.height), Offset(size.width, size.height), 1.dp.toPx())
                        }
                ) {
                    if (files.isEmpty()) {
                        Column(
                            Modifier.align(Alignment.Center).padding(14.dp),
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            WbIcon("folder", NostromaColors.InkMuted, 24.dp)
                            Text(
                                stringResource(R.string.tab_models).uppercase(),
                                color = NostromaColors.Ink,
                                fontFamily = NostromaDisplay,
                                fontSize = 18.sp,
                                lineHeight = 18.sp,
                                letterSpacing = 1.44.sp
                            )
                            Text(
                                stringResource(R.string.workbench_files_empty),
                                color = NostromaColors.InkMuted,
                                fontSize = 11.sp,
                                lineHeight = 17.sp,
                                textAlign = TextAlign.Center
                            )
                        }
                    } else {
                        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(vertical = 3.dp)) {
                            for (file in files) {
                                val on = file == selected
                                Row(
                                    Modifier
                                        .fillMaxWidth()
                                        .heightIn(min = 30.dp)
                                        .background(if (on) NostromaColors.AmberTint else Color.Transparent)
                                        .drawBehind {
                                            drawLine(NostromaColors.LineSoft, Offset(0f, size.height), Offset(size.width, size.height), 1.dp.toPx())
                                        }
                                        .clickable { selected = file }
                                        .padding(horizontal = 10.dp, vertical = 5.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(7.dp)
                                ) {
                                    WbIcon("file", if (on) NostromaColors.AmberDark else NostromaColors.InkSoft, 15.dp)
                                    Text(
                                        file.name,
                                        color = if (on) NostromaColors.AmberDark else NostromaColors.InkSoft,
                                        fontSize = 11.sp,
                                        fontFamily = NostromaMono,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                        modifier = Modifier.weight(1f)
                                    )
                                    Text(formatBytes(file.length()), color = NostromaColors.InkMuted, fontSize = 11.sp)
                                }
                            }
                        }
                    }
                }
                Box(Modifier.weight(1f).fillMaxWidth().padding(start = 12.dp, end = 12.dp, top = 10.dp, bottom = 12.dp)) {
                    val file = selected
                    if (file == null) {
                        Column(
                            Modifier
                                .padding(12.dp)
                                .background(NostromaColors.PaperDark, RectangleShape)
                                .border(1.dp, NostromaColors.Line, RectangleShape)
                                .drawBehind {
                                    drawRect(NostromaColors.AmberDark, Offset(0f, 0f), Size(2.dp.toPx(), size.height))
                                }
                                .padding(16.dp),
                            verticalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            WbIcon("file", NostromaColors.InkMuted, 24.dp)
                            Text(
                                stringResource(R.string.no_file_selected).uppercase(),
                                color = NostromaColors.Ink,
                                fontFamily = NostromaDisplay,
                                fontSize = 18.sp,
                                lineHeight = 18.sp,
                                letterSpacing = 1.44.sp
                            )
                            Text(
                                stringResource(R.string.choose_file_hint),
                                color = NostromaColors.InkMuted,
                                fontSize = 11.sp,
                                lineHeight = 17.sp,
                                modifier = Modifier.widthIn(max = 280.dp)
                            )
                        }
                    } else {
                        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
                            Row(
                                Modifier
                                    .fillMaxWidth()
                                    .drawBehind {
                                        drawLine(NostromaColors.LineSoft, Offset(0f, size.height), Offset(size.width, size.height), 1.dp.toPx())
                                    }
                                    .padding(bottom = 6.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(8.dp)
                            ) {
                                Text(
                                    file.name,
                                    color = NostromaColors.InkMuted,
                                    fontSize = 9.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    letterSpacing = 0.72.sp,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                    modifier = Modifier.weight(1f)
                                )
                                Text(
                                    formatBytes(file.length()),
                                    color = NostromaColors.InkMuted,
                                    fontSize = 9.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    letterSpacing = 0.72.sp
                                )
                            }
                            Spacer(Modifier.height(10.dp))
                            val preview = remember(file) {
                                val ext = file.extension.lowercase(Locale.US)
                                when {
                                    file.length() > 128L * 1024L -> FilePreview.TooLarge
                                    ext !in setOf("txt", "json", "md", "html", "htm", "css", "js", "ts", "xml", "csv", "log", "yml", "yaml") -> FilePreview.Unsupported
                                    else -> runCatching { file.readText() }.fold(
                                        onSuccess = { FilePreview.Text(it) },
                                        onFailure = { FilePreview.Error }
                                    )
                                }
                            }
                            when (preview) {
                                is FilePreview.Text -> {
                                    Box(
                                        Modifier
                                            .fillMaxWidth()
                                            .background(NostromaColors.CodeBg, RectangleShape)
                                            .border(1.dp, NostromaColors.Line, RectangleShape)
                                            .padding(12.dp)
                                    ) {
                                        Text(
                                            preview.text,
                                            color = NostromaColors.CodeInk,
                                            fontSize = 11.sp,
                                            lineHeight = 17.sp,
                                            fontFamily = NostromaMono
                                        )
                                    }
                                }
                                else -> {
                                    val message = when (preview) {
                                        FilePreview.TooLarge -> R.string.file_too_large
                                        FilePreview.Unsupported -> R.string.file_no_preview
                                        else -> R.string.file_read_error
                                    }
                                    Text(
                                        stringResource(message),
                                        color = NostromaColors.InkMuted,
                                        fontSize = 11.sp,
                                        lineHeight = 16.5.sp,
                                        modifier = Modifier.padding(12.dp)
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

// ----------------------------------------------------------------------- Run

@Composable
private fun WorkbenchRunPane(vm: AppViewModel) {
    var temperature by remember { mutableStateOf(vm.temperature) }
    var topP by remember { mutableStateOf(vm.topP) }
    var maxTokensText by remember { mutableStateOf(vm.maxTokens.toString()) }
    var saved by remember { mutableStateOf(false) }
    LaunchedEffect(vm.temperature, vm.topP, vm.maxTokens) {
        val shownMax = maxTokensText.toIntOrNull()
        val changedOutside = temperature != vm.temperature || topP != vm.topP || shownMax != vm.maxTokens
        if (changedOutside) {
            temperature = vm.temperature
            topP = vm.topP
            maxTokensText = vm.maxTokens.toString()
            saved = false
        }
    }
    val modelName = if (vm.mode == AppMode.REMOTE) {
        vm.remoteModels.firstOrNull { it.id == vm.selectedRemoteModel }?.name
            ?: stringResource(R.string.no_model_loaded)
    } else {
        vm.localModelName(vm.selectedLocalModel) ?: stringResource(R.string.no_model_loaded)
    }
    val limit = if (vm.mode == AppMode.LOCAL) vm.localContext else MaxTokensCeiling
    val parsedMax = maxTokensText.toIntOrNull()
    val maxValid = parsedMax != null && parsedMax in 0..limit
    val dirty = temperature != vm.temperature || topP != vm.topP || parsedMax != vm.maxTokens

    Column(Modifier.fillMaxSize().background(NostromaColors.Surface)) {
        WorkbenchBar(icon = "sliders", label = stringResource(R.string.workbench_run_settings))
        Column(
            Modifier
                .weight(1f)
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(start = 16.dp, end = 16.dp, top = 0.dp, bottom = 18.dp)
        ) {
            // .input-field: label 9px muted uppercase, 44px square input.
            Column(Modifier.fillMaxWidth().fieldBottomLine().padding(vertical = 13.dp)) {
                Text(
                    stringResource(R.string.model).uppercase(),
                    color = NostromaColors.InkMuted,
                    fontSize = 9.sp,
                    fontWeight = FontWeight.SemiBold,
                    letterSpacing = 0.9.sp,
                    lineHeight = 11.7.sp
                )
                Spacer(Modifier.height(8.dp))
                WbInput(value = modelName, onValueChange = {}, readOnly = true)
            }
            Column(
                Modifier.fillMaxWidth().fieldBottomLine().padding(vertical = 13.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
                    Text(stringResource(R.string.temperature), color = NostromaColors.Ink, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                    Text(String.format(Locale.US, "%.2f", temperature), color = NostromaColors.Ink, fontSize = 12.sp, fontFamily = NostromaMono)
                }
                WbSlider(value = temperature, range = 0f..2f, step = 0.05f) {
                    temperature = (it * 20f).roundToInt() / 20f
                    saved = false
                }
                Text(stringResource(R.string.temperature_hint), color = NostromaColors.InkMuted, fontSize = 12.sp, lineHeight = 17.sp, modifier = Modifier.padding(top = 1.dp))
            }
            Column(
                Modifier.fillMaxWidth().fieldBottomLine().padding(vertical = 13.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
                    Text(stringResource(R.string.top_p), color = NostromaColors.Ink, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                    Text(String.format(Locale.US, "%.2f", topP), color = NostromaColors.Ink, fontSize = 12.sp, fontFamily = NostromaMono)
                }
                WbSlider(value = topP, range = 0f..1f, step = 0.01f) {
                    topP = (it * 100f).roundToInt() / 100f
                    saved = false
                }
                Text(stringResource(R.string.top_p_hint), color = NostromaColors.InkMuted, fontSize = 12.sp, lineHeight = 17.sp, modifier = Modifier.padding(top = 1.dp))
            }
            Column(Modifier.fillMaxWidth().fieldBottomLine().padding(vertical = 13.dp)) {
                Text(
                    stringResource(R.string.max_tokens).uppercase(),
                    color = NostromaColors.InkMuted,
                    fontSize = 9.sp,
                    fontWeight = FontWeight.SemiBold,
                    letterSpacing = 0.9.sp,
                    lineHeight = 11.7.sp
                )
                Spacer(Modifier.height(8.dp))
                WbInput(
                    value = maxTokensText,
                    keyboardType = KeyboardType.Number,
                    onValueChange = { value ->
                        val digits = value.filter { it.isDigit() }.take(7)
                        maxTokensText = digits
                        saved = false
                    }
                )
                Spacer(Modifier.height(8.dp))
                Text(
                    if (parsedMax != null && parsedMax > limit) stringResource(R.string.max_tokens_note, limit) else stringResource(R.string.max_tokens_default_note),
                    color = NostromaColors.InkMuted,
                    fontSize = 12.sp,
                    lineHeight = 17.sp
                )
            }
            Row(
                Modifier.fillMaxWidth().padding(top = 14.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                OutlinedButton(
                    onClick = {
                        temperature = 0.6f
                        topP = 0.95f
                        maxTokensText = "0"
                        saved = false
                    },
                    shape = RectangleShape,
                    border = BorderStroke(1.5.dp, NostromaColors.Line),
                    contentPadding = PaddingValues(horizontal = 18.dp),
                    modifier = Modifier.height(42.dp),
                    colors = ButtonDefaults.outlinedButtonColors(
                        containerColor = Color.Transparent,
                        contentColor = NostromaColors.Ink
                    )
                ) {
                    Text(stringResource(R.string.reset_defaults), fontSize = 14.sp, fontWeight = FontWeight.Bold)
                }
                val saveBg = if (NostromaColors.dark) Color(0xFF4A3200) else NostromaColors.Amber
                val saveInk = if (NostromaColors.dark) NostromaColors.Ink else NostromaColors.OnAmber
                Button(
                    onClick = {
                        val max = parsedMax ?: return@Button
                        vm.updateGenerationSettings(temperature, topP, max)
                        temperature = vm.temperature
                        topP = vm.topP
                        maxTokensText = vm.maxTokens.toString()
                        saved = true
                    },
                    enabled = dirty && maxValid,
                    shape = RectangleShape,
                    border = if (NostromaColors.dark) BorderStroke(1.dp, Color(0xFF4A3200)) else null,
                    contentPadding = PaddingValues(horizontal = 18.dp),
                    modifier = Modifier.height(42.dp),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = saveBg,
                        contentColor = saveInk,
                        disabledContainerColor = if (NostromaColors.dark) Color(0xFF4A3200).copy(alpha = 0.45f) else NostromaColors.Amber.copy(alpha = 0.45f),
                        disabledContentColor = saveInk.copy(alpha = 0.45f)
                    )
                ) {
                    Text(stringResource(R.string.save), fontSize = 14.sp, fontWeight = FontWeight.Bold)
                }
            }
            if (saved) {
                Spacer(Modifier.height(10.dp))
                Text(
                    stringResource(R.string.saved_next_request),
                    color = NostromaColors.InkMuted,
                    fontSize = 12.sp,
                    lineHeight = 17.sp
                )
            }
        }
    }
}

@Composable
private fun WbInput(
    value: String,
    onValueChange: (String) -> Unit,
    readOnly: Boolean = false,
    keyboardType: KeyboardType = KeyboardType.Text
) {
    Box(
        Modifier
            .fillMaxWidth()
            .height(44.dp)
            .background(NostromaColors.Surface, RectangleShape)
            .border(1.5.dp, NostromaColors.Line, RectangleShape)
            .padding(horizontal = 14.dp),
        contentAlignment = Alignment.CenterStart
    ) {
        BasicTextField(
            value = value,
            onValueChange = onValueChange,
            readOnly = readOnly,
            singleLine = true,
            textStyle = TextStyle(color = NostromaColors.Ink, fontSize = 14.sp, fontFamily = NostromaMono),
            cursorBrush = SolidColor(NostromaColors.Amber),
            keyboardOptions = KeyboardOptions(keyboardType = keyboardType),
            modifier = Modifier.fillMaxWidth()
        )
    }
}

@Composable
private fun WbSlider(
    value: Float,
    range: ClosedFloatingPointRange<Float>,
    step: Float,
    onChange: (Float) -> Unit
) {
    val span = (range.endInclusive - range.start).coerceAtLeast(0.0001f)
    val fraction = ((value - range.start) / span).coerceIn(0f, 1f)
    fun update(x: Float, width: Int) {
        if (width <= 0) return
        val f = (x / width.toFloat()).coerceIn(0f, 1f)
        val raw = range.start + f * span
        val snapped = range.start + ((raw - range.start) / step).roundToInt() * step
        onChange(snapped.coerceIn(range.start, range.endInclusive))
    }
    Box(
        Modifier
            .fillMaxWidth()
            .height(24.dp)
            .pointerInput(range, step) {
                detectTapGestures { update(it.x, size.width) }
            }
            .pointerInput(range, step) {
                detectHorizontalDragGestures(
                    onDragStart = { update(it.x, size.width) },
                    onHorizontalDrag = { change, _ ->
                        change.consume()
                        update(change.position.x, size.width)
                    }
                )
            }
            .drawBehind {
                val cy = size.height / 2f
                val track = 4.dp.toPx()
                drawRect(NostromaColors.Line, Offset(0f, cy - track / 2f), Size(size.width, track))
                val thumb = 12.dp.toPx()
                val border = 1.dp.toPx()
                val outer = thumb + border * 2f
                val cx = outer / 2f + fraction * (size.width - outer)
                drawRect(NostromaColors.Surface, Offset(cx - outer / 2f, cy - outer / 2f), Size(outer, outer))
                drawRect(NostromaColors.Amber, Offset(cx - thumb / 2f, cy - thumb / 2f), Size(thumb, thumb))
            }
    )
}
