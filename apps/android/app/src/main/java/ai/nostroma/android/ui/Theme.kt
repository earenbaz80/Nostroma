package ai.nostroma.android.ui

import android.os.SystemClock
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.platform.LocalDensity
import ai.nostroma.android.R
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive

/** Desktop CRT base palette: amber paper in light, amber phosphor in dark. */
object NostromaColors {
    var dark by mutableStateOf(false)

    val Paper get() = if (dark) Color(0xFF0B0803) else Color(0xFFF3E8D2)
    val PaperDark get() = if (dark) Color(0xFF1D1710) else Color(0xFFEEE0C1)
    val Surface get() = if (dark) Color(0xFF14100A) else Color(0xFFFBF4E3)
    val Ink get() = if (dark) Color(0xFFFFE7C2) else Color(0xFF2B1E0A)
    val InkSoft get() = if (dark) Color(0xFFF2CF9C) else Color(0xFF48351A)
    val InkMuted get() = if (dark) Color(0xFFBF9555) else Color(0xFF6B5228)
    val Amber get() = if (dark) Color(0xFFFFB000) else Color(0xFF8F5200)
    val AmberDark get() = if (dark) Color(0xFFFFC34D) else Color(0xFF7A4400)
    val AccentText get() = AmberDark
    val Icon get() = if (dark) Color(0xFFE6C193) else Color(0xFF4A3618)
    val CodeMuted get() = Color(0xFFBF9555)
    val CodeAccent get() = Color(0xFFFFC34D)
    val CodeWarn = Color(0xFFFFE98F)
    val CodeDanger = Color(0xFFFF9A9A)
    val DialogLine get() = if (dark) Color(0xFF66502F) else Color(0xFFA38B62)
    val AmberHover get() = if (dark) Color(0xFFFFC338) else Color(0xFF6D3E00)
    val OnAmber get() = if (dark) Color(0xFF1A1200) else Color(0xFFFFF6E2)
    val AmberTint get() = if (dark) Color(0x21FFB000) else Color(0xFFF6E4BD)
    val Line get() = if (dark) Color(0xFF3D2F19) else Color(0xFFD7C39B)
    val LineSoft get() = if (dark) Color(0xFF261E12) else Color(0xFFE6D7B4)
    val Error get() = if (dark) Color(0xFFFF5A5A) else Color(0xFF9C2230)
    val ErrorTint get() = if (dark) Color(0x21FF5A5A) else Color(0xFFF7DCD9)
    val Green get() = if (dark) Color(0xFF34D399) else Color(0xFF12854A)
    val Info get() = if (dark) Color(0xFF5AD7FF) else Color(0xFF0A5B6B)
    val Focus get() = if (dark) Color(0xFF6FE9FF) else Color(0xFF0A5563)
    val CodeBg get() = if (dark) Color(0xFF060402) else Color(0xFF14100A)
    val CodeInk get() = if (dark) Color(0xFFFFCF8F) else Color(0xFFFFCF8F)
    val White = Color(0xFFFFFFFF)
}

val NostromaMono: FontFamily = FontFamily(
    Font(R.font.ibm_plex_mono_regular, FontWeight.Normal),
    Font(R.font.ibm_plex_mono_regular, FontWeight.Medium),
    Font(R.font.ibm_plex_mono_semibold, FontWeight.SemiBold),
    Font(R.font.ibm_plex_mono_semibold, FontWeight.Bold),
    Font(R.font.ibm_plex_mono_semibold, FontWeight.Black)
)

val NostromaDisplay: FontFamily = FontFamily(
    Font(R.font.vt323_regular, FontWeight.Normal)
)

private fun mono(size: Int, weight: FontWeight = FontWeight.Normal, lineHeight: Int = size + 5) = TextStyle(
    fontFamily = NostromaMono,
    fontWeight = weight,
    fontSize = size.sp,
    lineHeight = lineHeight.sp
)

private fun display(size: Int, lineHeight: Int = size) = TextStyle(
    fontFamily = NostromaDisplay,
    fontWeight = FontWeight.Normal,
    fontSize = size.sp,
    lineHeight = lineHeight.sp,
    letterSpacing = 1.sp
)

val NostromaTypography = Typography(
    displayLarge = display(48, 50),
    displayMedium = display(40, 42),
    displaySmall = display(34, 36),
    headlineLarge = display(32, 34),
    headlineMedium = display(30, 32),
    headlineSmall = display(28, 30),
    titleLarge = mono(17, FontWeight.SemiBold, 22),
    titleMedium = mono(14, FontWeight.SemiBold, 19),
    titleSmall = mono(13, FontWeight.SemiBold, 18),
    bodyLarge = mono(15, FontWeight.Normal, 22),
    bodyMedium = mono(14, FontWeight.Normal, 21),
    bodySmall = mono(12, FontWeight.Normal, 18),
    labelLarge = mono(13, FontWeight.SemiBold, 16),
    labelMedium = mono(12, FontWeight.SemiBold, 15),
    labelSmall = mono(11, FontWeight.Medium, 14)
)

private fun scheme(dark: Boolean) = if (dark) {
    darkColorScheme(
        primary = NostromaColors.Amber,
        onPrimary = NostromaColors.OnAmber,
        primaryContainer = NostromaColors.AmberTint,
        onPrimaryContainer = NostromaColors.Ink,
        secondary = NostromaColors.InkMuted,
        onSecondary = NostromaColors.OnAmber,
        secondaryContainer = NostromaColors.PaperDark,
        onSecondaryContainer = NostromaColors.Ink,
        background = NostromaColors.Paper,
        onBackground = NostromaColors.Ink,
        surface = NostromaColors.Surface,
        onSurface = NostromaColors.Ink,
        surfaceVariant = NostromaColors.PaperDark,
        onSurfaceVariant = NostromaColors.InkMuted,
        outline = NostromaColors.Line,
        outlineVariant = NostromaColors.LineSoft,
        error = NostromaColors.Error,
        onError = NostromaColors.White
    )
} else {
    lightColorScheme(
        primary = NostromaColors.Amber,
        onPrimary = NostromaColors.OnAmber,
        primaryContainer = NostromaColors.AmberTint,
        onPrimaryContainer = NostromaColors.Ink,
        secondary = NostromaColors.InkMuted,
        onSecondary = NostromaColors.OnAmber,
        secondaryContainer = NostromaColors.PaperDark,
        onSecondaryContainer = NostromaColors.Ink,
        background = NostromaColors.Paper,
        onBackground = NostromaColors.Ink,
        surface = NostromaColors.Surface,
        onSurface = NostromaColors.Ink,
        surfaceVariant = NostromaColors.PaperDark,
        onSurfaceVariant = NostromaColors.InkMuted,
        outline = NostromaColors.Line,
        outlineVariant = NostromaColors.LineSoft,
        error = NostromaColors.Error,
        onError = NostromaColors.White
    )
}

@Composable
fun NostromaTheme(dark: Boolean = false, compact: Boolean = false, content: @Composable () -> Unit) {
    NostromaColors.dark = dark
    val density = LocalDensity.current
    CompositionLocalProvider(
        LocalDensity provides if (compact) {
            Density(density = density.density * 0.93f, fontScale = density.fontScale)
        } else {
            density
        }
    ) {
        MaterialTheme(
            colorScheme = scheme(dark),
            typography = NostromaTypography,
            content = content
        )
    }
}

/** Square-cornered panel used across screens, matching the desktop card. */
@Composable
fun NostromaCard(
    modifier: Modifier = Modifier,
    selected: Boolean = false,
    content: @Composable ColumnScope.() -> Unit
) {
    Surface(
        shape = RectangleShape,
        color = NostromaColors.Surface,
        border = BorderStroke(1.dp, if (selected) NostromaColors.Amber else NostromaColors.Line),
        shadowElevation = if (NostromaColors.dark) 0.dp else 1.dp,
        modifier = modifier
    ) {
        Column(Modifier.fillMaxWidth(), content = content)
    }
}

/** Small uppercase mono label, like the desktop sidebar groups. */
@Composable
fun SectionLabel(text: String, modifier: Modifier = Modifier) {
    Text(
        text.uppercase(),
        modifier = modifier,
        color = NostromaColors.InkMuted,
        fontSize = 10.sp,
        fontWeight = FontWeight.SemiBold,
        letterSpacing = 1.4.sp
    )
}

@Composable
fun NostromaBadge(text: String, color: Color = NostromaColors.AmberDark) {
    Surface(
        shape = RectangleShape,
        color = color.copy(alpha = 0.14f),
        border = BorderStroke(1.dp, color.copy(alpha = 0.45f))
    ) {
        Text(
            text.uppercase(),
            color = color,
            fontSize = 10.sp,
            fontWeight = FontWeight.SemiBold,
            letterSpacing = 0.8.sp,
            modifier = Modifier.padding(horizontal = 7.dp, vertical = 3.dp)
        )
    }
}

private const val BrandWord = "ostroma"

/** Cipher pool for the scramble: A-Z without the N (the mark is the N) plus digits and signs. */
private const val CipherGlyphs = "ABCDEFGHIJKLMOPQRSTUVWXYZ0123456789#$%&@!?<>/\\|=+*"

/**
 * Looping cipher-letters effect for the wordmark: each cycle starts scrambled, settles left to
 * right, holds, then starts again. Returns how many leading letters are settled and the glyphs.
 */
@Composable
private fun rememberCipherWord(
    word: String,
    stepMs: Long = 55L,
    scrambleMs: Long = 1500L,
    holdMs: Long = 2600L
): Pair<Int, String> {
    var frame by remember(word) { mutableStateOf(word.length to word) }
    LaunchedEffect(word) {
        val cycleMs = scrambleMs + holdMs
        val start = SystemClock.uptimeMillis()
        while (isActive) {
            val t = (SystemClock.uptimeMillis() - start) % cycleMs
            val settled = if (t >= scrambleMs) {
                word.length
            } else {
                var count = 0
                while (count < word.length && t >= scrambleMs * (count + 1) / word.length) count++
                count
            }
            val tick = t / stepMs
            val glyphs = buildString(word.length) {
                for (i in word.indices) {
                    if (i < settled) {
                        append(word[i])
                    } else {
                        var hash = (tick + 1) * 0x9E3779B1L + (i + 1) * 0x85EBCA77L
                        hash = (hash xor (hash ushr 15)) * 0x2545F491L
                        val index = (((hash ushr 16) and 0x7FFFFFFFL).toInt()) % CipherGlyphs.length
                        append(CipherGlyphs[index])
                    }
                }
            }
            frame = settled to glyphs
            delay(stepMs)
        }
    }
    return frame
}

/** Brand lockup: the N mark artwork plus the wordmark "ostroma", which loops a cipher scramble. */
@Composable
fun NostromaBrand(modifier: Modifier = Modifier, markSize: Dp = 30.dp) {
    val (settled, glyphs) = rememberCipherWord(BrandWord)
    Row(
        modifier = modifier.clearAndSetSemantics { contentDescription = "Nostroma" },
        verticalAlignment = Alignment.CenterVertically
    ) {
        Image(
            painter = painterResource(
                if (NostromaColors.dark) R.drawable.nostroma_mark_dark else R.drawable.nostroma_mark_light
            ),
            contentDescription = null,
            contentScale = ContentScale.Fit,
            modifier = Modifier.height(markSize)
        )
        Spacer(Modifier.width(markSize * 0.56f))
        val fontSize = (markSize.value * 1.3f).sp
        Text(
            text = buildAnnotatedString {
                for (i in glyphs.indices) {
                    withStyle(SpanStyle(color = if (i < settled) NostromaColors.Ink else NostromaColors.Amber)) {
                        append(glyphs[i])
                    }
                }
            },
            fontFamily = NostromaDisplay,
            fontSize = fontSize,
            lineHeight = fontSize,
            letterSpacing = (markSize.value * 0.04f).sp
        )
    }
}

/** Desktop-style page header: surface bar, display title, muted subtitle. */
@Composable
fun ScreenHeader(
    title: String,
    subtitle: String? = null,
    actions: @Composable () -> Unit = {}
) {
    Column(Modifier.fillMaxWidth().background(NostromaColors.Surface)) {
        Row(
            Modifier
                .fillMaxWidth()
                .height(60.dp)
                .padding(horizontal = 16.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Column(Modifier.weight(1f)) {
                Text(
                    title.uppercase(),
                    fontFamily = NostromaDisplay,
                    fontSize = 30.sp,
                    lineHeight = 30.sp,
                    letterSpacing = 1.5.sp,
                    color = NostromaColors.Ink
                )
                if (!subtitle.isNullOrBlank()) {
                    Text(
                        subtitle,
                        color = NostromaColors.InkMuted,
                        fontSize = 11.sp,
                        maxLines = 1
                    )
                }
            }
            actions()
        }
        HorizontalDivider(color = NostromaColors.Line)
    }
}

/** Square toggle matching the desktop CRT geometry. */
@Composable
fun SquareSwitch(
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true
) {
    Box(
        modifier
            .size(width = 42.dp, height = 24.dp)
            .background(if (checked) NostromaColors.Amber else NostromaColors.PaperDark, RectangleShape)
            .border(1.dp, if (checked) NostromaColors.Amber else NostromaColors.Line, RectangleShape)
            .clickable(enabled = enabled) { onCheckedChange(!checked) }
            .padding(3.dp),
        contentAlignment = if (checked) Alignment.CenterEnd else Alignment.CenterStart
    ) {
        Box(
            Modifier
                .size(16.dp)
                .background(if (checked) NostromaColors.OnAmber else NostromaColors.InkMuted, RectangleShape)
        )
    }
}

/** Subtle desktop CRT texture: scanlines and a soft edge vignette. */
@Composable
fun CrtTexture(modifier: Modifier = Modifier) {
    val lineColor = if (NostromaColors.dark) Color(0x26000000) else Color(0x0A2B1E0A)
    val vignette = if (NostromaColors.dark) Color(0x4D000000) else Color(0x122B1E0A)
    Canvas(modifier) {
        val step = 3.dp.toPx()
        var y = 0f
        while (y < size.height) {
            drawLine(
                color = lineColor,
                start = Offset(0f, y),
                end = Offset(size.width, y),
                strokeWidth = 1f
            )
            y += step
        }
        drawRect(
            brush = Brush.radialGradient(
                colors = listOf(Color.Transparent, vignette),
                center = Offset(size.width / 2f, size.height / 2f),
                radius = maxOf(size.width, size.height) * 0.72f
            )
        )
    }
}
