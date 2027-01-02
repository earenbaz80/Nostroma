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
  const nonoDoc = doc('NONO.md');
  assert.match(nonoDoc, /## Screen readers/);
  assert.match(nonoDoc, /live region/);
  assert.match(nonoDoc, /Remove animations[\s\S]*TalkBack/);
});
