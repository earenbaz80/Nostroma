package ai.nostroma.android.ui

import android.animation.ValueAnimator
import android.database.ContentObserver
import android.os.Handler
import android.os.Looper
import android.provider.Settings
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
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import ai.nostroma.android.R
import kotlin.math.PI
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.sin

enum class NonoMood { IDLE, THINKING, DONE, OOPS }

/** Nono keeps the bright face art from the desktop even on the amber CRT palette. */
private val NonoFaceColor = Color(0xFFF2B233)

/**
 * Whether the system lets Nono move. Android's accessibility setting "Remove animations" sets the
 * animator duration scale to zero, and ValueAnimator.areAnimatorsEnabled() reads that scale. The
 * observer wakes the face when the setting changes while the app is open; a resolver that refuses
 * the query leaves the last answer in place rather than crashing the chat.
 */
@Composable
private fun rememberNonoMotion(): Boolean {
    val resolver = LocalContext.current.contentResolver
    var enabled by remember { mutableStateOf(ValueAnimator.areAnimatorsEnabled()) }
    DisposableEffect(resolver) {
        val observer = object : ContentObserver(Handler(Looper.getMainLooper())) {
            override fun onChange(selfChange: Boolean) {
                enabled = ValueAnimator.areAnimatorsEnabled()
            }
        }
        var registered = false
        try {
            resolver.registerContentObserver(
                Settings.Global.getUriFor(Settings.Global.ANIMATOR_DURATION_SCALE),
                false,
                observer
            )
            registered = true
        } catch (_: Throwable) {
            /* No permission or no resolver: the value read at composition is the answer. */
        }
        onDispose {
            if (registered) {
                try { resolver.unregisterContentObserver(observer) } catch (_: Throwable) { }
            }
        }
    }
    return enabled
}

/**
 * The Nostroma face: amber box with dark eyes, amber twist dots while thinking, green nod when
 * done, and red crosses when a reply failed.
 *
 * With the system's Remove animations setting on, the face keeps its current pose and stops
 * moving: no twist, no nod. The state is still drawn, so a still face says what a moving one says.
 *
 * `described` gives the face its own screen-reader name ("Nono, thinking"). Call sites that
 * already show a visible label naming the state pass false, so TalkBack reads the label once
 * instead of reading the face and the label twice.
 */
@Composable
fun NonoFace(
    size: Dp = 40.dp,
    mood: NonoMood = NonoMood.IDLE,
    modifier: Modifier = Modifier,
    described: Boolean = true
) {
    val motion = rememberNonoMotion()
    val phase = if (motion) {
        val infinite = rememberInfiniteTransition(label = "nono")
        val value by infinite.animateFloat(
            initialValue = 0f,
            targetValue = 1f,
            animationSpec = infiniteRepeatable(tween(1900, easing = LinearEasing), RepeatMode.Restart),
            label = "twist"
        )
        value
    } else 0f
    val nod = remember { Animatable(0f) }
    val nodLift = with(LocalDensity.current) { size.toPx() * 0.08f }
    LaunchedEffect(mood, motion) {
        if (motion && mood == NonoMood.DONE) {
            repeat(2) {
                nod.animateTo(1f, tween(150))
                nod.animateTo(0f, tween(170))
            }
        } else {
            nod.snapTo(0f)
        }
    }
    val label = if (described) stringResource(
        when (mood) {
            NonoMood.IDLE -> R.string.nono_state_idle
            NonoMood.THINKING -> R.string.nono_state_thinking
            NonoMood.DONE -> R.string.nono_state_done
            NonoMood.OOPS -> R.string.nono_state_oops
        }
    ) else null

    val named = label?.let { text -> Modifier.semantics { contentDescription = text } } ?: Modifier
    Canvas(
        modifier = modifier
            .size(size)
            .then(named)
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

            NonoMood.OOPS -> {
                drawRoundRect(color = NonoFaceColor, cornerRadius = corner)
                /* Two red crosses, squared, where the two eyes sit; the same warning the desktop
                   face draws when a reply failed. */
                val arm = w * 0.06f
                val stroke = w * 0.10f
                val midY = h * 0.50f
                for (side in floatArrayOf(0.36f, 0.64f)) {
                    val ex = w * side
                    drawLine(
                        color = NostromaColors.Error,
                        start = Offset(ex - arm, midY - arm),
                        end = Offset(ex + arm, midY + arm),
                        strokeWidth = stroke
                    )
                    drawLine(
                        color = NostromaColors.Error,
                        start = Offset(ex - arm, midY + arm),
                        end = Offset(ex + arm, midY - arm),
                        strokeWidth = stroke
                    )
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
