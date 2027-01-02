// Nono on Android: state parity with the desktop face, the spoken names and live regions a screen
// reader needs, and the system's Remove animations setting. Kotlin cannot be compiled here (no
// Android SDK), so these tests read the sources and string files the app ships, the way the other
// source tests in this folder do. Desktop live-region and reduced-motion behaviour is tested in
// nono.test.mjs and nono-gestures.test.mjs against the real component and stylesheet.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..', '..', '..');
const android = resolve(root, 'apps/android/app/src/main');
const ui = name => readFileSync(resolve(android, 'java/ai/nostroma/android/ui', name), 'utf8');
const res = name => readFileSync(resolve(android, 'res', name, 'strings.xml'), 'utf8');
const kotlin = name => readFileSync(resolve(android, 'java/ai/nostroma/android', name), 'utf8');
const doc = name => readFileSync(resolve(root, 'docs', name), 'utf8');

const NONO_KEYS = ['nono_done', 'nono_state_idle', 'nono_state_thinking', 'nono_state_done', 'nono_state_oops'];

test('Nono on Android keeps its state still when Remove animations is on, and wakes when the setting changes', () => {
  const kt = ui('Nono.kt');
  assert.match(kt, /ValueAnimator\.areAnimatorsEnabled\(\)/, 'the system animator scale is the source of truth');
  assert.match(kt, /Settings\.Global\.getUriFor\(Settings\.Global\.ANIMATOR_DURATION_SCALE\)/, 'the face watches the setting while open');
  assert.match(kt, /ContentObserver/, 'so toggling the setting moves the face without a restart');
  assert.match(kt, /val phase = if \(motion\) \{/, 'the twist only runs when motion is allowed');
  assert.match(kt, /else 0f/, 'and the dots sit at their starting positions otherwise');
  assert.match(kt, /LaunchedEffect\(mood, motion\) \{\s*if \(motion && mood == NonoMood\.DONE\)/, 'the nod is skipped when motion is off');
  assert.match(kt, /try \{\s*resolver\.unregisterContentObserver\(observer\)/, 'the observer is released with the face');
});

test('Nono on Android draws the desktop states the phone has data for', () => {
  const kt = ui('Nono.kt');
  assert.match(kt, /enum class NonoMood \{ IDLE, THINKING, DONE, OOPS \}/);
  assert.match(kt, /NonoMood\.OOPS -> \{[\s\S]*NostromaColors\.Error/, 'the failed state draws red crosses');
  const chat = ui('ChatScreen.kt');
  assert.match(chat, /NonoMood\.OOPS, described = false/, 'a failed reply carries the oops face on its error line');
  assert.match(chat, /mood = NonoMood\.DONE, described = false/, 'a reply that just ended shows the done face');
  assert.match(chat, /delay\(2400\)/, 'for a moment, not for the rest of the session');
  assert.match(chat, /LaunchedEffect\(message\.streaming, celebrate\)/, 'a reply opened from the history does not claim to have just finished');
});

test('Nono on Android names its state and does not repeat a visible label to TalkBack', () => {
  const kt = ui('Nono.kt');
  assert.match(kt, /described: Boolean = true/, 'the face is named by default');
  for (const key of ['nono_state_idle', 'nono_state_thinking', 'nono_state_done', 'nono_state_oops'])
    assert.match(kt, new RegExp(`R\\.string\\.${key}`), `the face asks R.string.${key}`);
  assert.match(kt, /label\?\.let \{ text -> Modifier\.semantics \{ contentDescription = text \} \} \?: Modifier/, 'the name reaches the accessibility tree');
  assert.match(kt, /if \(described\) stringResource\(/, 'and is dropped when a visible label already says it');
  for (const [name, count] of [['ChatScreen.kt', 3], ['RemoteScreens.kt', 2]]) {
    const calls = ui(name).split('NonoFace(').slice(1);
    assert.equal(calls.length, count, `${name} carries ${count} faces`);
    for (const call of calls)
      assert.match(call.slice(0, 320), /described\s*=\s*false/, `every face in ${name} sits beside a visible label that names the state`);
  }
});

test('the Android strings name Nono in English and Spanish', () => {
  const en = res('values');
  const es = res('values-es');
  for (const key of NONO_KEYS) {
    const tag = key.replaceAll('_', '[_-]');
    const one = new RegExp(`<string name="${key}">([^<]+)</string>`);
    const a = one.exec(en);
    const b = one.exec(es);
    assert.ok(a, `values/strings.xml has ${key}`);
    assert.ok(b, `values-es/strings.xml has ${key}`);
    assert.notEqual(a[1], b[1], `${key} is translated, not copied`);
    assert.ok(tag);
  }
});

test('Nono on Android announces what appears on its own', () => {
  const chat = ui('ChatScreen.kt');
  assert.match(chat, /\.semantics \{ liveRegion = LiveRegionMode\.Assertive \}[\s\S]{0,200}NonoFace\(size = 20\.dp, mood = NonoMood\.OOPS/, 'a failed reply is announced at once');
  assert.match(chat, /Row\(\s*Modifier\.semantics \{ liveRegion = LiveRegionMode\.Polite \},\s*verticalAlignment = Alignment\.CenterVertically\s*\) \{\s*NonoFace\(size = 26\.dp, mood = NonoMood\.THINKING/, 'Thinking… is announced politely');
  assert.match(chat, /Row\(\s*Modifier\.semantics \{ liveRegion = LiveRegionMode\.Polite \},\s*verticalAlignment = Alignment\.CenterVertically\s*\) \{\s*NonoFace\(size = 26\.dp, mood = NonoMood\.DONE/, 'Done is announced politely');
});

test('the guides say what the phone face does, what it does not have and how it reads', () => {
  const androidDoc = doc('ANDROID.md');
  assert.match(androidDoc, /Remove animations/);
  assert.match(androidDoc, /live regions/);
  assert.match(androidDoc, /Nono, thinking/);
  assert.match(androidDoc, /no waiting face/);
  assert.match(androidDoc, /Voice notices/);
  assert.match(androidDoc, /local Android text-to-speech voice/);
  assert.match(androidDoc, /silent or vibrate mode[\s\S]*TalkBack/);
  const nonoDoc = doc('NONO.md');
  assert.match(nonoDoc, /## Screen readers/);
  assert.match(nonoDoc, /live region/);
  assert.match(nonoDoc, /Remove animations[\s\S]*TalkBack/);
  assert.match(nonoDoc, /Voice notices[\s\S]*Settings → Appearance/);
  assert.match(nonoDoc, /local Android text-to-speech voice/);
});

test('Nono on Android uses only a local speech engine voice and respects silent mode and TalkBack', () => {
  const speech = kotlin('ui/NonoSpeech.kt');
  assert.match(speech, /TextToSpeech\(app\)/, 'the phone\'s own speech engine is used');
  assert.match(speech, /!it\.isNetworkConnectionRequired/, 'a voice that needs the network is never chosen');
  assert.match(speech, /pickLocalAndroidVoice\(engine\.voices\?\.toList\(\), Locale\.getDefault\(\)\)/, 'a local voice is picked for the phone language');
  assert.match(speech, /engine\.setVoice\(voice\)/, 'the local voice is handed to the engine');
  assert.match(speech, /isTouchExplorationEnabled == true/, 'TalkBack stops the voice so it does not speak over the screen reader');
  assert.match(speech, /audio\.ringerMode != AudioManager\.RINGER_MODE_NORMAL/, 'silent and vibrate mode stop the voice');
  assert.match(speech, /KEY_PARAM_VOLUME, NONO_VOICE_VOLUME/, 'speaks at the stored moderate volume');
  assert.match(speech, /engine\.setPitch\(NONO_VOICE_PITCH\)/, 'uses the childlike pitch');
  assert.match(speech, /engine\.setSpeechRate\(NONO_VOICE_RATE\)/, 'uses the slightly quick rate');
  assert.match(speech, /fun shutdown\(\)/, 'releases the speech engine with the screen');
  const manifest = readFileSync(resolve(android, 'AndroidManifest.xml'), 'utf8');
  assert.match(manifest, /android\.intent\.action\.TTS_SERVICE/, 'Android 11+ can see the speech engine');
});

test('Nono on Android keeps the voice switch off by default and speaks done and failed when it is on', () => {
  const store = kotlin('data/Store.kt');
  assert.match(store, /getBoolean\("nonoVoice", false\)/, 'off until the person turns it on');
  const viewModel = kotlin('AppViewModel.kt');
  assert.match(viewModel, /var nonoVoice by mutableStateOf\(store\.nonoVoice\)/);
  assert.match(viewModel, /fun saveNonoVoice\(on: Boolean\) \{[\s\S]*?store\.nonoVoice = on/, 'saves the switch on the phone');
  const chat = ui('ChatScreen.kt');
  assert.match(chat, /val nonoSpeaker = rememberNonoSpeaker\(\)/, 'the chat holds the speaker');
  assert.match(chat, /if \(before && !vm\.generating && vm\.nonoVoice && vm\.error == null\)/, 'done only when voice is on and no error came');
  assert.match(chat, /nonoSpeaker\.speak\(context\.getString\(R\.string\.nono_voice_done\)\)/, 'says All done when a reply ends');
  assert.match(chat, /if \(current != null && current != nonoSeenError && vm\.nonoVoice\)/, 'a new failure says its notice');
  assert.match(chat, /nonoSpeaker\.speak\(context\.getString\(R\.string\.nono_voice_failed\)\)/, 'says That did not work');
  const panels = ui('Panels.kt');
  assert.match(panels, /label = stringResource\(R\.string\.nono_voice_notices\),\s*checked = vm\.nonoVoice,\s*onCheckedChange = \{ vm\.saveNonoVoice\(it\) \}/, 'Settings → Appearance has the voice switch');
  assert.match(panels, /nonoSpeaker\.speak\(context\.getString\(R\.string\.nono_voice_done\)\)/, 'and a sample button that uses the same local speaker');
});

test('the Android voice strings are translated in English and Spanish', () => {
  const en = res('values');
  const es = res('values-es');
  for (const key of ['nono_voice_notices', 'nono_voice_notices_hint', 'nono_voice_sample', 'nono_voice_done', 'nono_voice_failed', 'nono_voice_waiting', 'nono_voice_checkfailed']) {
    const one = new RegExp(`<string name="${key}">([^<]+)</string>`);
    const a = one.exec(en);
    const b = one.exec(es);
    assert.ok(a, `values/strings.xml has ${key}`);
    assert.ok(b, `values-es/strings.xml has ${key}`);
    assert.notEqual(a[1], b[1], `${key} is translated, not copied`);
  }
});
