package ai.nostroma.android.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.Color

object NostromaColors {
    var dark by mutableStateOf(false)

    val Paper get() = if (dark) Color(0xFF17130D) else Color(0xFFF3ECDD)
    val PaperDark get() = if (dark) Color(0xFF221C14) else Color(0xFFE7DDC9)
    val Surface get() = if (dark) Color(0xFF262017) else Color(0xFFFFF9EE)
    val Ink get() = if (dark) Color(0xFFF3ECDD) else Color(0xFF17130D)
    val InkMuted get() = if (dark) Color(0xFFB8AC97) else Color(0xFF6B6252)
    val Amber get() = Color(0xFFF2B233)
    val AmberDark get() = if (dark) Color(0xFFF5C25A) else Color(0xFFD99A1E)
    val Line get() = if (dark) Color(0xFF3A3224) else Color(0xFFC9BEA8)
    val Error get() = if (dark) Color(0xFFE2705B) else Color(0xFF9B2C1B)
    val Green get() = if (dark) Color(0xFF6FCF97) else Color(0xFF2E8B57)
    val White = Color(0xFFFFFFFF)
}

private fun scheme(dark: Boolean) = if (dark) {
    darkColorScheme(
        primary = NostromaColors.Amber,
        onPrimary = Color(0xFF17130D),
        primaryContainer = Color(0xFF4A3A16),
        onPrimaryContainer = NostromaColors.Ink,
        secondary = NostromaColors.InkMuted,
        onSecondary = Color(0xFF17130D),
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
} else {
    lightColorScheme(
        primary = NostromaColors.Amber,
        onPrimary = Color(0xFF17130D),
        primaryContainer = NostromaColors.Amber,
        onPrimaryContainer = Color(0xFF17130D),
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
}

@Composable
fun NostromaTheme(dark: Boolean = false, content: @Composable () -> Unit) {
    NostromaColors.dark = dark
    MaterialTheme(colorScheme = scheme(dark), content = content)
}
