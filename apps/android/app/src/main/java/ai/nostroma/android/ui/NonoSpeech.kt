package ai.nostroma.android.ui

import android.content.Context
import android.media.AudioManager
import android.os.Bundle
import android.speech.tts.TextToSpeech
import android.speech.tts.Voice
import android.view.accessibility.AccessibilityManager
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import java.util.Locale

/** The lighter names the desktop prefers, used here to pick a younger local voice when the phone has one. */
internal val NONO_YOUNG_VOICE = Regex(
    "\\b(child|kid|girl|female|woman|zira|hazel|susan|aria|jenny|samantha|victoria|karen|moira|tessa|fiona|sonia|libby|maisie|natasha|sara|helena|laura|sabina|katja|hedda|paulina|monica)\\b",
    RegexOption.IGNORE_CASE
)

/**
 * Picks a voice installed on the phone that needs no network. The phone's own language wins, then an
 * exact country, then a lighter name, then the engine's quality. Null when the phone has only voices
 * that need the network: Nono never speaks with one of those.
 */
internal fun pickLocalAndroidVoice(voices: List<Voice>?, locale: Locale): Voice? {
    val local = voices.orEmpty().filter { !it.isNetworkConnectionRequired }
    if (local.isEmpty()) return null
    return local
        .filter { it.locale.language.equals(locale.language, ignoreCase = true) }
        .sortedWith(
            compareByDescending<Voice> { it.locale.country.equals(locale.country, ignoreCase = true) }
                .thenByDescending { NONO_YOUNG_VOICE.containsMatchIn(it.name) }
                .thenByDescending { it.quality }
        )
        .firstOrNull()
}

/**
 * Nono's short voice on the phone. Slower than the desktop notices are not: it uses a local Android
 * TextToSpeech voice with the childlike pitch and rate, queues a notice while the engine starts, and
 * stays silent whenever the phone is in silent or vibrate mode or TalkBack (touch exploration) is on,
 * because TalkBack already reads the live regions. No microphone is used and no network voice is
 * chosen. Every call is best-effort: a phone without a local voice stays silent.
 */
class NonoSpeaker(context: Context) {
    private val app = context.applicationContext
    private val audio = app.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
    private val accessibility = app.getSystemService(Context.ACCESSIBILITY_SERVICE) as? AccessibilityManager
    private var tts: TextToSpeech? = null
    private var ready = false
    private var initialized = false
    private var pending: CharSequence? = null
    private var localVoice: Voice? = null

    init {
        tts = TextToSpeech(app) { status -> onInit(status) }
    }

    private fun onInit(status: Int) {
        initialized = true
        val engine = tts
        if (status != TextToSpeech.SUCCESS || engine == null) {
            ready = false
            pending = null
            return
        }
        val voice = pickLocalAndroidVoice(engine.voices?.toList(), Locale.getDefault())
        if (voice == null || engine.setVoice(voice) != TextToSpeech.SUCCESS) {
            ready = false
            localVoice = null
            pending = null
            return
        }
        localVoice = voice
        engine.setPitch(NONO_VOICE_PITCH)
        engine.setSpeechRate(NONO_VOICE_RATE)
        ready = true
        val queued = pending
        pending = null
        if (queued != null) speakNow(queued)
    }

    /** False while the phone is silent/vibrating or TalkBack is reading the screen. */
    fun canSpeakNow(): Boolean {
        if (accessibility?.isTouchExplorationEnabled == true) return false
        if (audio != null && audio.ringerMode != AudioManager.RINGER_MODE_NORMAL) return false
        return true
    }

    /** Says one short notice now, or queues it while the engine starts. Never throws. */
    fun speak(text: CharSequence) {
        if (text.isBlank() || !canSpeakNow()) return
        if (!ready) {
            if (!initialized) pending = text
            return
        }
        speakNow(text)
    }

    private fun speakNow(text: CharSequence) {
        val engine = tts ?: return
        if (!ready || localVoice == null || !canSpeakNow()) return
        val params = Bundle().apply {
            putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, NONO_VOICE_VOLUME)
            putInt(TextToSpeech.Engine.KEY_PARAM_STREAM, AudioManager.STREAM_MUSIC)
        }
        try {
            engine.speak(text, TextToSpeech.QUEUE_FLUSH, params, "nono-" + System.nanoTime())
        } catch (_: Throwable) {
            /* A broken speech engine must not stop the chat. */
        }
    }

    /** Stops what is being said and releases the engine with the screen. */
    fun shutdown() {
        ready = false
        localVoice = null
        pending = null
        val engine = tts
        tts = null
        try { engine?.stop() } catch (_: Throwable) { }
        try { engine?.shutdown() } catch (_: Throwable) { }
    }

    companion object {
        const val NONO_VOICE_PITCH = 1.75f
        const val NONO_VOICE_RATE = 0.95f
        const val NONO_VOICE_VOLUME = 0.8f
    }
}

@Composable
fun rememberNonoSpeaker(): NonoSpeaker {
    val context = LocalContext.current
    val speaker = remember { NonoSpeaker(context) }
    DisposableEffect(speaker) { onDispose { speaker.shutdown() } }
    return speaker
}
