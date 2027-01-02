// Nono's offline voice: short notices said with the speech voices installed on this computer.
// No network voice is ever chosen, nothing is spoken with the switch off, hidden or during a silence,
// and the first render after load is quiet. The browser can report its voices late, so the sample
// waits for them. The tests inject a fake speech synthesis, so no audio plays.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { build } from 'esbuild';

const root = resolve(import.meta.dirname, '..');
const LANGUAGES = ['en', 'zh', 'ja', 'de', 'es', 'fr', 'ru', 'pt', 'ko'];
const src = name => readFileSync(resolve(root, 'src', name), 'utf8');

const bundle = await build({
  stdin: {
    contents: [
      "export * from './src/lib/nono-voice';",
      "export { setTranslationLanguage, loadCatalog } from './src/lib/i18n';",
      "export { NONO_DEFAULTS, readNonoPrefs, NONO_PREFS_KEY } from './src/lib/nono-prefs';",
    ].join('\n'),
    resolveDir: root,
  },
  bundle: true, write: false, format: 'esm', platform: 'node', loader: { '.json': 'json' },
});
const mod = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`);
const {
  CORE_VOICE_NOTICES, VOICE_NOTICES, noticePhrase, VOICE_TUNE, VOICE_LIMITS, normalizeVoiceTune, LONG_TASK_MS,
  voiceKey, localVoiceList, pickLocalVoice, shouldSpeak, voiceNoticeFor, waitForVoices, subscribeVoices, createVoiceSpeaker,
  setTranslationLanguage, loadCatalog, NONO_DEFAULTS, readNonoPrefs, NONO_PREFS_KEY,
} = mod;

const LOCAL_EN = { name: 'Local English', lang: 'en-US', localService: true, default: false };
const LOCAL_EN_GB = { name: 'Local British', lang: 'en-GB', localService: true, default: false, voiceURI: 'local-en-gb' };
const LOCAL_EN_DEFAULT = { name: 'Default English', lang: 'en-GB', localService: true, default: true };
const LOCAL_ES = { name: 'Local Spanish', lang: 'es-ES', localService: true, default: false };
const LOCAL_EN_MALE = { name: 'Microsoft George - English (United Kingdom)', lang: 'en-GB', localService: true, default: false };
const LOCAL_EN_YOUNG = { name: 'Microsoft Hazel - English (United Kingdom)', lang: 'en-GB', localService: true, default: false };
const LOCAL_EN_DEFAULT_MALE = { name: 'Microsoft David - English (United States)', lang: 'en-US', localService: true, default: true };
const LOCAL_EN_YOUNG_US = { name: 'Microsoft Zira - English (United States)', lang: 'en-US', localService: true, default: false };
const REMOTE_EN = { name: 'Cloud English', lang: 'en-US', localService: false, default: true };

function fakeSynth(voices) {
  const events = new Map();
  return {
    voices,
    spoken: [],
    cancelled: 0,
    resumed: 0,
    speak(utterance) { this.spoken.push(utterance); },
    cancel() { this.cancelled += 1; },
    resume() { this.resumed += 1; },
    getVoices() { return this.voices; },
    addEventListener(type, fn) { if (!events.has(type)) events.set(type, new Set()); events.get(type).add(fn); },
    removeEventListener(type, fn) { events.get(type)?.delete(fn); },
    emit(type) { for (const fn of [...(events.get(type) ?? [])]) fn(); },
    listenerCount(type) { return events.get(type)?.size ?? 0; },
  };
}
class FakeUtterance {
  constructor(text) { this.text = text; this.lang = ''; this.pitch = 1; this.rate = 1; this.volume = 1; this.voice = null; }
}

test('voice notices are six short phrases, the first four core, all translated in the nine languages', async () => {
  assert.deepEqual([...CORE_VOICE_NOTICES], ['done', 'failed', 'waiting', 'checkfailed']);
  assert.deepEqual([...VOICE_NOTICES], ['done', 'failed', 'waiting', 'checkfailed', 'longdone', 'offline']);
  const english = {
    done: 'All done', failed: 'That did not work', waiting: 'Waiting for you', checkfailed: 'Checks failed',
    longdone: 'Long task finished', offline: 'Connection lost',
  };
  for (const notice of VOICE_NOTICES) {
    const phrase = noticePhrase(notice);
    assert.equal(phrase, english[notice], `${notice} says its short English phrase`);
    assert.ok(phrase.split(/\s+/).length <= 4, `${notice} is at most four words`);
  }
  const catalog = JSON.parse(src('locales/en.json'));
  for (const [notice, phrase] of Object.entries(english)) {
    const ids = Object.entries(catalog).filter(([, value]) => value === phrase).map(([id]) => id);
    assert.ok(ids.length >= 1, `${notice} has a key in the English catalog`);
    for (const language of LANGUAGES) {
      const other = JSON.parse(src(`locales/${language}.json`));
      assert.ok(ids.some(id => typeof other[id] === 'string' && other[id].trim()), `${notice} is translated in ${language}`);
    }
  }
  for (const language of LANGUAGES.filter(l => l !== 'en')) await loadCatalog(language);
  await setTranslationLanguage('es');
  assert.equal(noticePhrase('done'), 'Listo', 'the notice comes in the person’s language');
  assert.equal(noticePhrase('checkfailed'), 'Fallaron las comprobaciones');
  assert.equal(noticePhrase('longdone'), 'Tarea larga lista');
  assert.equal(noticePhrase('offline'), 'Conexión perdida');
  await setTranslationLanguage('en');
});

test('the voice is a clearly higher pitch and slightly quicker rate, still clear, and the tune stays in range', () => {
  assert.ok(VOICE_TUNE.pitch >= 1.75 && VOICE_TUNE.pitch <= 1.95, `pitch ${VOICE_TUNE.pitch} is clearly higher, still under the top of the range`);
  assert.ok(VOICE_TUNE.rate >= 0.9 && VOICE_TUNE.rate <= 1.05, `rate ${VOICE_TUNE.rate} is lively but clear`);
  assert.ok(VOICE_TUNE.volume > 0 && VOICE_TUNE.volume <= 1, 'moderate volume');
  assert.deepEqual(normalizeVoiceTune({ pitch: 1.6, rate: 1.05, volume: 0.5 }), { pitch: 1.6, rate: 1.05, volume: 0.5 });
  assert.deepEqual(normalizeVoiceTune({ pitch: 9, rate: -2, volume: 4 }), {
    pitch: VOICE_LIMITS.pitch.max, rate: VOICE_LIMITS.rate.min, volume: VOICE_LIMITS.volume.max,
  }, 'hand-edited values are held inside the sliders’ ranges');
  assert.deepEqual(normalizeVoiceTune({ pitch: 'high', rate: NaN }), VOICE_TUNE, 'missing or broken values fall back to the defaults');
  assert.equal(LONG_TASK_MS, 15_000, 'a reply of fifteen seconds is a long task');
});

test('pickLocalVoice chooses only voices installed on this computer, for the language, and honors a saved choice', () => {
  assert.equal(pickLocalVoice([REMOTE_EN], 'en'), null, 'a network voice is never chosen, not even alone');
  assert.equal(pickLocalVoice([], 'en'), null);
  assert.equal(pickLocalVoice(null, 'en'), null);
  assert.equal(pickLocalVoice([REMOTE_EN, LOCAL_EN], 'en'), LOCAL_EN, 'the local voice for the language wins over a remote default');
  assert.equal(pickLocalVoice([LOCAL_ES, LOCAL_EN], 'en'), LOCAL_EN, 'another language is not picked when the language is there');
  assert.equal(pickLocalVoice([LOCAL_EN, LOCAL_EN_GB], 'en-GB'), LOCAL_EN_GB, 'the exact language beats the family');
  assert.equal(pickLocalVoice([LOCAL_EN_GB, LOCAL_EN_DEFAULT], 'en-GB'), LOCAL_EN_DEFAULT, 'the system default wins inside the same language');
  assert.equal(pickLocalVoice([LOCAL_EN, LOCAL_EN_GB], 'en'), LOCAL_EN, 'and the order alone decides when nothing else does');
  assert.equal(pickLocalVoice([LOCAL_ES], 'es-MX'), LOCAL_ES, 'the language family covers a missing region');
  assert.equal(pickLocalVoice([{ lang: 'en-US' }], 'en'), null, 'a voice without localService true is not local');
  assert.equal(pickLocalVoice([LOCAL_EN_MALE, LOCAL_EN_YOUNG], 'en'), LOCAL_EN_YOUNG, 'a lighter voice wins over a male voice when both fit');
  assert.equal(pickLocalVoice([LOCAL_EN_DEFAULT_MALE, LOCAL_EN_YOUNG_US], 'en-US'), LOCAL_EN_YOUNG_US, 'a childlike voice beats the system default in the same language');
  assert.equal(pickLocalVoice([LOCAL_EN_GB, LOCAL_EN_YOUNG], 'en', voiceKey(LOCAL_EN_GB)), LOCAL_EN_GB, 'a saved local voice is used even over the lighter one');
  assert.equal(pickLocalVoice([LOCAL_EN_GB, LOCAL_EN_YOUNG], 'en', voiceKey(REMOTE_EN)), LOCAL_EN_YOUNG, 'a saved network voice is ignored');
  assert.equal(voiceKey(LOCAL_EN_GB), 'local-en-gb', 'voiceURI keys the choice when present');
  assert.equal(voiceKey(LOCAL_EN), 'Local English|en-US', 'name and language key it otherwise');
});

test('localVoiceList offers every local voice, language first and lighter names earlier', () => {
  const list = localVoiceList([REMOTE_EN, LOCAL_ES, LOCAL_EN_MALE, LOCAL_EN_YOUNG, LOCAL_EN_DEFAULT_MALE], 'en');
  assert.deepEqual(list, [LOCAL_EN_YOUNG, LOCAL_EN_DEFAULT_MALE, LOCAL_EN_MALE, LOCAL_ES], 'no network voice, matching language and lighter name first');
  assert.equal(localVoiceList([REMOTE_EN, LOCAL_ES, LOCAL_EN_MALE, LOCAL_EN_YOUNG, LOCAL_EN_DEFAULT_MALE], 'en-US')[0], LOCAL_EN_DEFAULT_MALE, 'an exact region comes before another region of the language');
  assert.deepEqual(localVoiceList([], 'en'), []);
  assert.deepEqual(localVoiceList(null, 'en'), []);
});

test('shouldSpeak is true only with the switch on, face shown, not silent and a local voice', () => {
  const base = { voiceOn: true, hidden: false, silent: false, available: true, phrase: 'All done' };
  assert.equal(shouldSpeak(base), true);
  assert.equal(shouldSpeak({ ...base, voiceOn: false }), false, 'off until turned on');
  assert.equal(shouldSpeak({ ...base, hidden: true }), false, 'a hidden face says nothing');
  assert.equal(shouldSpeak({ ...base, silent: true }), false, 'silence holds the voice');
  assert.equal(shouldSpeak({ ...base, available: false }), false, 'no local voice, no sound');
  assert.equal(shouldSpeak({ ...base, phrase: '   ' }), false, 'no phrase, nothing to say');
});

test('one notice at a time, the urgent one first, with the two newer moments included', () => {
  assert.equal(voiceNoticeFor({}), null);
  assert.equal(voiceNoticeFor({ done: true }), 'done');
  assert.equal(voiceNoticeFor({ long: true, done: true }), 'longdone', 'a long task has its own ending');
  assert.equal(voiceNoticeFor({ check: true, long: true, done: true }), 'checkfailed');
  assert.equal(voiceNoticeFor({ waiting: true, check: true, done: true }), 'waiting');
  assert.equal(voiceNoticeFor({ problem: true, waiting: true, check: true, done: true }), 'failed');
  assert.equal(voiceNoticeFor({ offline: true, problem: true, waiting: true, check: true, done: true }), 'offline', 'a lost connection comes first');
});

test('waitForVoices waits for voiceschanged and the poll, then cleans up its listeners', async () => {
  const synth = fakeSynth([]);
  let resolved = false;
  const pending = waitForVoices(synth, { timeoutMs: 1000, intervalMs: 20 }).then(list => { resolved = true; return list; });
  await new Promise(done => setTimeout(done, 10));
  assert.equal(resolved, false, 'no voice yet, no answer yet');
  synth.voices = [LOCAL_EN];
  synth.emit('voiceschanged');
  assert.deepEqual(await pending, [LOCAL_EN]);
  assert.equal(synth.listenerCount('voiceschanged'), 0, 'the listener is removed after the event resolves the wait');

  const polled = fakeSynth([]);
  const later = waitForVoices(polled, { timeoutMs: 1000, intervalMs: 10 });
  setTimeout(() => { polled.voices = [LOCAL_EN_YOUNG]; }, 25);
  assert.deepEqual(await later, [LOCAL_EN_YOUNG], 'a missed event is answered by asking again');
  assert.equal(polled.listenerCount('voiceschanged'), 0);

  const empty = fakeSynth([]);
  assert.deepEqual(await waitForVoices(empty, { timeoutMs: 25, intervalMs: 5 }), [], 'a timeout resolves with the empty list');
  assert.equal(empty.listenerCount('voiceschanged'), 0);
  assert.deepEqual(await waitForVoices(null, { timeoutMs: 5 }), [], 'no synth: no wait');
});

test('subscribeVoices listens and removes its listener', () => {
  const synth = fakeSynth([]);
  let calls = 0;
  const stop = subscribeVoices(() => { calls += 1; }, synth);
  synth.emit('voiceschanged');
  assert.equal(calls, 1);
  stop();
  synth.emit('voiceschanged');
  assert.equal(calls, 1);
  assert.doesNotThrow(() => subscribeVoices(() => {}, null)(), 'a missing synth is harmless');
});

test('the speaker cancels the last phrase, sets the tune, honors kinds and the saved local voice', () => {
  const synth = fakeSynth([REMOTE_EN, LOCAL_EN_GB, LOCAL_EN_YOUNG]);
  const speaker = createVoiceSpeaker({ synth, voices: () => synth.voices, lang: () => 'en', Utterance: FakeUtterance });
  assert.equal(speaker.speak('done', { voiceOn: true }), true);
  assert.equal(synth.cancelled, 1, 'anything still being said is cancelled first');
  assert.equal(synth.resumed, 1, 'a paused engine is resumed before speaking');
  assert.equal(synth.spoken.length, 1);
  const first = synth.spoken[0];
  assert.equal(first.text, 'All done');
  assert.equal(first.pitch, VOICE_TUNE.pitch);
  assert.equal(first.rate, VOICE_TUNE.rate);
  assert.equal(first.volume, VOICE_TUNE.volume);
  assert.equal(first.voice, LOCAL_EN_YOUNG, 'a lighter local voice is handed to the synthesizer');
  assert.equal(first.lang, 'en-GB');

  assert.equal(speaker.speak('done', { voiceOn: true }), false, 'the same state is not said twice');
  assert.equal(synth.spoken.length, 1);

  assert.equal(speaker.speak('failed', { voiceOn: true }), true, 'a new state is said');
  assert.equal(synth.cancelled, 2, 'and cancels the phrase before it');
  assert.equal(synth.spoken[1].text, 'That did not work');

  assert.equal(speaker.speak('waiting', { voiceOn: true, hidden: true }), false, 'hidden: nothing is said');
  assert.equal(speaker.speak('waiting', { voiceOn: true, silent: true }), false, 'silent: nothing is said');
  assert.equal(speaker.speak('waiting', { voiceOn: false }), false, 'off: nothing is said');
  assert.equal(synth.spoken.length, 2);

  speaker.clear();
  assert.equal(speaker.speak('failed', { voiceOn: true, kinds: ['done'] }), false, 'a moment turned off is not said');
  assert.equal(speaker.speak('failed', { voiceOn: true, kinds: [] }), false, 'no moment on: nothing is said');
  assert.equal(speaker.speak('failed', { voiceOn: true, kinds: ['failed'], tune: { pitch: 1.5, rate: 1.1, volume: 0.35 }, preferred: voiceKey(LOCAL_EN_GB) }), true, 'an enabled moment is said');
  assert.equal(synth.spoken[2].voice, LOCAL_EN_GB, 'the saved voice is used');
  assert.equal(synth.spoken[2].pitch, 1.5);
  assert.equal(synth.spoken[2].rate, 1.1);
  assert.equal(synth.spoken[2].volume, 0.35);
  assert.equal(speaker.speak('offline', { voiceOn: true, kinds: ['failed', 'offline'] }), true, 'the connection notice speaks when its switch is on');
  assert.equal(synth.spoken[3].text, 'Connection lost');

  speaker.cancel();
  assert.equal(synth.cancelled, 5, 'cancel stops what is being said');
});

test('the speaker does nothing with no local voice or no speech synthesis', () => {
  const remoteOnly = fakeSynth([REMOTE_EN]);
  const speaker = createVoiceSpeaker({ synth: remoteOnly, voices: () => [REMOTE_EN], lang: () => 'en', Utterance: FakeUtterance });
  assert.equal(speaker.speak('done', { voiceOn: true }), false, 'a remote voice is never used');
  assert.equal(remoteOnly.spoken.length, 0);
  assert.equal(remoteOnly.cancelled, 0);
  assert.equal(speaker.hasLocalVoice(), false);
  const none = createVoiceSpeaker({ synth: null, voices: () => [], lang: () => 'en', Utterance: FakeUtterance });
  assert.equal(none.speak('done', { voiceOn: true }), false, 'no speech synthesis: silence');
  const speaker2 = createVoiceSpeaker({ synth: fakeSynth([LOCAL_EN]), voices: () => [LOCAL_EN], lang: () => 'en', Utterance: null });
  assert.equal(speaker2.speak('done', { voiceOn: true }), false, 'no utterance constructor: silence');
  const sampleSynth = fakeSynth([LOCAL_EN]);
  const sample = createVoiceSpeaker({ synth: sampleSynth, voices: () => [LOCAL_EN], lang: () => 'en', Utterance: FakeUtterance });
  assert.equal(sample.sample(), true, 'the settings sample plays on a click');
  assert.equal(sampleSynth.spoken[0].text, 'All done');
  assert.equal(sample.hasLocalVoice(), true);
});

test('a sample clicked before the voices arrive waits, plays with them, and reports what it used', async () => {
  const synth = fakeSynth([]);
  const speaker = createVoiceSpeaker({ synth, voices: () => synth.voices, lang: () => 'en', Utterance: FakeUtterance, pollMs: 10 });
  const pending = speaker.sampleReady('waiting', { timeoutMs: 800, tune: { pitch: 1.7, rate: 1, volume: 0.6 } });
  assert.equal(synth.spoken.length, 0, 'nothing is said before the voices arrive');
  synth.voices = [REMOTE_EN, LOCAL_EN];
  synth.emit('voiceschanged');
  const result = await pending;
  assert.deepEqual(result, { played: true, voice: LOCAL_EN, reason: 'played' });
  assert.equal(synth.spoken[0].text, 'Waiting for you');
  assert.equal(synth.spoken[0].pitch, 1.7);
  assert.equal(synth.spoken[0].rate, 1);
  assert.equal(synth.spoken[0].volume, 0.6);

  const remote = fakeSynth([REMOTE_EN]);
  const noLocal = createVoiceSpeaker({ synth: remote, voices: () => [REMOTE_EN], lang: () => 'en', Utterance: FakeUtterance });
  assert.deepEqual(await noLocal.sampleReady('done', { timeoutMs: 30 }), { played: false, voice: null, reason: 'no-voice' });
  assert.equal(remote.spoken.length, 0, 'no local voice: the sample does not play');

  const noSynth = createVoiceSpeaker({ synth: null, voices: () => [], lang: () => 'en', Utterance: FakeUtterance });
  assert.deepEqual(await noSynth.sampleReady(), { played: false, voice: null, reason: 'no-synth' });

  const noUtterance = createVoiceSpeaker({ synth: fakeSynth([LOCAL_EN]), voices: () => [LOCAL_EN], lang: () => 'en', Utterance: null });
  assert.equal((await noUtterance.sampleReady()).reason, 'no-utterance');
});

test('voice preferences are off by default, keep old saves working and hold the new fields in range', () => {
  assert.equal(NONO_DEFAULTS.voice, false, 'off until the person turns it on');
  assert.deepEqual(NONO_DEFAULTS.voiceKinds, ['done', 'failed', 'waiting', 'checkfailed'], 'only the first four moments start on');
  assert.equal(NONO_DEFAULTS.voicePitch, VOICE_TUNE.pitch);
  assert.equal(NONO_DEFAULTS.voiceRate, VOICE_TUNE.rate);
  assert.equal(NONO_DEFAULTS.voiceVolume, VOICE_TUNE.volume);
  assert.equal(NONO_DEFAULTS.voiceVoice, '', 'automatic by default');
  const store = value => ({ getItem: key => key === NONO_PREFS_KEY ? JSON.stringify(value) : null });
  assert.equal(readNonoPrefs(store({ voice: true })).voice, true);
  assert.equal(readNonoPrefs(store({})).voice, false);
  assert.equal(readNonoPrefs(store({ voice: 'yes' })).voice, false, 'only a real true turns it on');
  assert.equal(readNonoPrefs(null).voice, false);
  const old = readNonoPrefs(store({ voice: true }));
  assert.deepEqual(old.voiceKinds, ['done', 'failed', 'waiting', 'checkfailed'], 'a save from before the new fields keeps the original four');
  assert.equal(old.voicePitch, VOICE_TUNE.pitch, 'and the childlike default pitch');
  const saved = readNonoPrefs(store({
    voiceKinds: ['offline', 'nope', 'done', 'done', 'longdone'], voicePitch: 4, voiceRate: 0.1, voiceVolume: 0.4, voiceVoice: 'local-en-gb',
  }));
  assert.deepEqual(saved.voiceKinds, ['done', 'longdone', 'offline'], 'unknown and duplicate moments are dropped and the order is fixed');
  assert.equal(saved.voicePitch, VOICE_LIMITS.pitch.max);
  assert.equal(saved.voiceRate, VOICE_LIMITS.rate.min);
  assert.equal(saved.voiceVolume, 0.4);
  assert.equal(saved.voiceVoice, 'local-en-gb');
  assert.deepEqual(readNonoPrefs(store({ voiceKinds: [] })).voiceKinds, [], 'turning every moment off is kept');
  assert.equal(readNonoPrefs(store({ voiceVoice: 'x'.repeat(300) })).voiceVoice, '', 'an oversized voice key is ignored');
});

test('Nono speaks on state changes only, and stays silent off, hidden, silent or on the first render', () => {
  const component = src('components/Nono.tsx');
  assert.match(component, /import \{[^}]*createVoiceSpeaker[^}]*voiceNoticeFor[^}]*\} from '\.\.\/lib\/nono-voice';/);
  assert.match(component, /import \{[^}]*NONO_DEFAULTS[^}]*\} from '\.\.\/lib\/nono-prefs';/);
  assert.match(component, /const voiceOn = prefs\.voice === true;/);
  assert.match(component, /const voiceKinds = prefs\.voiceKinds \?\? CORE_VOICE_NOTICES;/);
  assert.match(component, /const rawNotice = voiceNoticeFor\(\{ offline, problem: !screen && problem, waiting: !screen && waiting, check: checkFault, long: done && longTask, done \}\);/);
  assert.match(component, /const spokenNotice = rawNotice && voiceKinds\.includes\(rawNotice\) \? rawNotice : null;/, 'a moment turned off is dropped');
  assert.match(component, /if \(!voiceOn\) \{ speaker\.current\?\.cancel\(\); return; \}/, 'off cancels what is being said');
  assert.match(component, /if \(!voicePrimed\.current\) \{ voicePrimed\.current = true; speaker\.current\.clear\(\); return; \}/, 'the first render after load is quiet');
  assert.match(component, /if \(hidden \|\| silent \|\| spokenNotice === null\) \{ speaker\.current\.clear\(\); return; \}/, 'hidden and silence hold the voice');
  assert.match(component, /speaker\.current\.speak\(spokenNotice, \{\s*voiceOn, hidden, silent, kinds: voiceKinds,\s*tune: \{ pitch: voicePitch, rate: voiceRate, volume: voiceVolume \}, preferred: voiceChoice,/, 'the speaker gets the saved tune, voice and moments');
  assert.match(component, /useEffect\(\(\) => \(\) => speaker\.current\?\.cancel\(\), \[\]\);/, 'unmounting stops the voice');
  assert.match(component, /window\.addEventListener\('offline', wentOffline\)/, 'the browser going offline asks for the connection notice');
  assert.match(component, /window\.addEventListener\('online', cameOnline\)/, 'and coming back clears it');
  assert.match(component, /setNonoPrefs\(\{ \.\.\.NONO_DEFAULTS, voiceKinds: \[\.\.\.NONO_DEFAULTS\.voiceKinds\], muted: \[\] \}\);/, 'Reset Nono puts every voice preference back and turns the voice off');
  assert.match(component, /longTask\?: boolean;/, 'the chat tells Nono when the answer that ended was a long task');
  assert.doesNotMatch(component, /speechSynthesis|SpeechSynthesisUtterance/, 'only nono-voice.ts touches speech synthesis');
});

test('the chat marks a long answer and hands its ending to Nono', () => {
  const chat = src('screens/Chat.tsx');
  assert.match(chat, /import \{ LONG_TASK_MS \} from '\.\.\/lib\/nono-voice';/);
  assert.match(chat, /setLongTaskFinished\(started !== null && Date\.now\(\) - started >= LONG_TASK_MS\);/);
  assert.match(chat, /done=\{justFinished\} longTask=\{justFinished && longTaskFinished\}/);
});

test('the settings dialog has the voice switch, the picker, the tune, the moments and samples that wait for voices', () => {
  const dialog = src('components/NonoSettings.tsx');
  assert.match(dialog, /aria-checked=\{prefs\.voice\} aria-label=\{tr\('Voice notices'\)\}/, 'the switch reads the preference');
  assert.match(dialog, /onClick=\{\(\) => setNonoPrefs\(\{ voice: !prefs\.voice \}\)\}/, 'and writes it');
  assert.match(dialog, /subscribeVoices\(\(\) => \{ show\(\); \}\)/, 'the dialog listens for the browser’s voices arriving');
  assert.match(dialog, /voice\.ensureVoice\(prefs\.voiceVoice, 3000\)/, 'and waits once before saying no voice exists');
  assert.match(dialog, /sampleReady\(notice, \{/, 'a sample awaits the voice list and the tune');
  assert.match(dialog, /preferred: prefs\.voiceVoice/, 'the sample uses the chosen local voice');
  assert.match(dialog, /onClick=\{\(\) => void playVoice\('done'\)\}/, 'Play voice sample plays the done notice');
  assert.match(dialog, /<select className="ns-input" aria-label=\{tr\('Voice'\)\}/, 'the local voice picker is labelled');
  assert.match(dialog, /<option value="">\{tr\('Automatic'\)\}<\/option>/, 'automatic is one choice');
  assert.match(dialog, /VOICE_NOTICES\.map\(\(notice\) => <Btn key=\{notice\} size="sm" onClick=\{\(\) => void playVoice\(notice\)\}>/, 'every notice has its own sample button');
  assert.match(dialog, /aria-label=\{tr\('Voice volume'\)\}/);
  assert.match(dialog, /aria-label=\{tr\('Voice tone'\)\}/);
  assert.match(dialog, /aria-label=\{tr\('Voice speed'\)\}/);
  assert.match(dialog, /role="switch" aria-checked=\{on\} aria-label=\{tr\(noticePhrase\(notice\)\)\}/, 'each moment has its own switch');
  assert.match(dialog, /No voice from this computer is available\./, 'no local voice is said in words');
  assert.match(dialog, /No voice from this computer speaks this language\./, 'no voice for the language is said in words');
  assert.match(dialog, /Looking for voices on this computer…/, 'the loading state is said in words');
  assert.match(dialog, /Using \{0\}\./, 'the chosen voice is named');
  assert.doesNotMatch(dialog, /speechSynthesis|SpeechSynthesisUtterance/, 'only nono-voice.ts touches speech synthesis');
});

test('every voice string in the settings dialog and the guide is translated in the nine languages', () => {
  const texts = [
    'Voice notices',
    'Nono says a few short notices out loud, like All done or Waiting for you. It uses only the voices installed on this computer, never the internet or the microphone, and stays quiet in quiet hours and while silenced. Off until you turn it on.',
    'Play voice sample',
    'Plays one short notice with the voice installed on this computer.',
    'No voice from this computer is available. Install a speech voice in the system settings, or turn on another language voice.',
    'All done',
    'That did not work',
    'Waiting for you',
    'Checks failed',
    'Long task finished',
    'Connection lost',
    'Voice',
    'Choose a voice installed on this computer, or let Nono pick a light voice for the language.',
    'Looking for voices on this computer…',
    'Using {0}.',
    'No voice from this computer speaks this language. Pick another voice, or turn on that language in the system settings.',
    'Voice tune',
    'Set how loud, high and fast Nono speaks.',
    'Voice volume',
    'Voice tone',
    'Voice speed',
    'Spoken notices',
    'Choose which moments Nono says out loud. New ones stay off until you turn them on. If a screen reader reads Nono, keep them off so you do not hear things twice.',
  ];
  const english = JSON.parse(src('locales/en.json'));
  for (const text of texts) {
    const ids = Object.entries(english).filter(([, value]) => value === text).map(([id]) => id);
    assert.equal(ids.length, 1, `"${text}" has one key`);
    for (const language of LANGUAGES) {
      const catalog = JSON.parse(src(`locales/${language}.json`));
      const translated = catalog[ids[0]];
      assert.ok(typeof translated === 'string' && translated.trim(), `"${text}" is translated in ${language}`);
      if (language !== 'en') assert.notEqual(translated, text, `"${text}" is not left in English in ${language}`);
    }
  }
});
