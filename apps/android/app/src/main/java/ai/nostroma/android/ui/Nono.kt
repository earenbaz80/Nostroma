package ai.nostroma.android.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlin.math.PI
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.sin

enum class NonoMood { IDLE, THINKING, DONE }

/** Nono keeps the bright face art from the desktop even on the amber CRT palette. */
private val NonoFaceColor = Color(0xFFF2B233)

/** The Nostroma face: amber box with dark eyes, amber twist dots while thinking, green nod when done. */
@Composable
fun NonoFace(size: Dp = 40.dp, mood: NonoMood = NonoMood.IDLE, modifier: Modifier = Modifier) {
    val infinite = rememberInfiniteTransition(label = "nono")
    val phase by infinite.animateFloat(
        initialValue = 0f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(tween(1900, easing = LinearEasing), RepeatMode.Restart),
        label = "twist"
    )
    val nod = remember { Animatable(0f) }
    val nodLift = with(LocalDensity.current) { size.toPx() * 0.08f }
    LaunchedEffect(mood) {
        if (mood == NonoMood.DONE) {
            repeat(2) {
                nod.animateTo(1f, tween(150))
                nod.animateTo(0f, tween(170))
            }
        } else {
            nod.snapTo(0f)
        }
    }

    Canvas(
        modifier = modifier
            .size(size)
            .graphicsLayer { translationY = nod.value * nodLift }
    ) {
        val w = this.size.width
        val h = this.size.height
        val corner = CornerRadius(w * 0.28f, w * 0.28f)

        when (mood) {
            NonoMood.THINKING -> {
                drawRoundRect(color = NostromaColors.Surface, cornerRadius = corner)
                val cell = w / 6f
                val cx = w / 2f
                val cy = h / 2f
                val straight = phase * (2f * PI.toFloat())
                val maxR = hypot(cell * 2f, cell * 2f)
                for (row in -2..2) {
                    for (col in -2..2) {
                        val x = col * cell
                        val y = row * cell
                        val r = hypot(x, y)
                        val base = atan2(y, x)
                        val angle = base + straight + (r / maxR) * 1.4f * sin(straight)
                        val px = cx + r * cos(angle)
                        val py = cy + r * sin(angle)
                        drawCircle(
                            color = NonoFaceColor,
                            radius = cell * 0.30f,
                            center = Offset(px, py)
                        )
                    }
                }
            }

            NonoMood.DONE -> {
                drawRoundRect(color = NonoFaceColor, cornerRadius = corner)
                val eyeW = w * 0.22f
                val eyeH = h * 0.24f
                val top = h * 0.38f
                for (side in floatArrayOf(0.33f, 0.67f)) {
                    val ex = w * side
                    val path = Path().apply {
                        moveTo(ex, top)
                        lineTo(ex + eyeW / 2f, top + eyeH)
                        lineTo(ex - eyeW / 2f, top + eyeH)
                        close()
                    }
                    drawPath(path, NostromaColors.Green)
                }
            }

            else -> {
                drawRoundRect(color = NonoFaceColor, cornerRadius = corner)
                val eyeW = w * 0.14f
                val eyeH = h * 0.24f
                val top = h * 0.38f
                val eyeCorner = CornerRadius(eyeW * 0.45f, eyeW * 0.45f)
                drawRoundRect(
                    color = NostromaColors.Ink,
                    topLeft = Offset(w * 0.29f, top),
                    size = Size(eyeW, eyeH),
                    cornerRadius = eyeCorner
                )
                drawRoundRect(
                    color = NostromaColors.Ink,
                    topLeft = Offset(w * 0.57f, top),
                    size = Size(eyeW, eyeH),
                    cornerRadius = eyeCorner
                )
            }
        }
    }
}
