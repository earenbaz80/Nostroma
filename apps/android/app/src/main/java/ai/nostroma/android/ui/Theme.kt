package ai.nostroma.android.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

object NostromaColors {
    val Paper = Color(0xFFF3ECDD)
    val PaperDark = Color(0xFFE7DDC9)
    val Surface = Color(0xFFFFF9EE)
    val Ink = Color(0xFF17130D)
    val InkMuted = Color(0xFF6B6252)
    val Amber = Color(0xFFF2B233)
    val AmberDark = Color(0xFFD99A1E)
    val Line = Color(0xFFC9BEA8)
    val Error = Color(0xFF9B2C1B)
    val Green = Color(0xFF2E8B57)
    val White = Color(0xFFFFFFFF)
}

private val NostromaScheme = lightColorScheme(
    primary = NostromaColors.Amber,
    onPrimary = NostromaColors.Ink,
    primaryContainer = NostromaColors.Amber,
    onPrimaryContainer = NostromaColors.Ink,
    secondary = NostromaColors.InkMuted,
    onSecondary = NostromaColors.White,
    secondaryContainer = NostromaColors.PaperDark,
    onSecondaryContainer = NostromaColors.Ink,
    background = NostromaColors.Paper,
    onBackground = NostromaColors.Ink,
    surface = NostromaColors.Surface,
    onSurface = NostromaColors.Ink,
    surfaceVariant = NostromaColors.PaperDark,
    onSurfaceVariant = NostromaColors.InkMuted,
    outline = NostromaColors.Line,
    error = NostromaColors.Error,
    onError = NostromaColors.White
)

@Composable
fun NostromaTheme(content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = NostromaScheme, content = content)
}
