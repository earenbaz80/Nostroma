// Nono's offline voice: a few short notices said with the speech voices installed on this computer.
// No network voice is ever chosen, nothing is spoken with the switch off, hidden or during a silence,
// and the first render after load is quiet. The tests inject a fake speech synthesis, so no audio plays.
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
  VOICE_NOTICES, noticePhrase, VOICE_TUNE, pickLocalVoice, shouldSpeak, voiceNoticeFor, createVoiceSpeaker,
  setTranslationLanguage, loadCatalog, NONO_DEFAULTS, readNonoPrefs, NONO_PREFS_KEY,
} = mod;

const LOCAL_EN = { name: 'Local English', lang: 'en-US', localService: true, default: false };
const LOCAL_EN_GB = { name: 'Local British', lang: 'en-GB', localService: true, default: false };
const LOCAL_EN_DEFAULT = { name: 'Default English', lang: 'en-GB', localService: true, default: true };
const LOCAL_ES = { name: 'Local Spanish', lang: 'es-ES', localService: true, default: false };
const LOCAL_EN_MALE = { name: 'Microsoft George - English (United Kingdom)', lang: 'en-GB', localService: true, default: false };
const LOCAL_EN_YOUNG = { name: 'Microsoft Hazel - English (United Kingdom)', lang: 'en-GB', localService: true, default: false };
const LOCAL_EN_DEFAULT_MALE = { name: 'Microsoft David - English (United States)', lang: 'en-US', localService: true, default: true };
const LOCAL_EN_YOUNG_US = { name: 'Microsoft Zira - English (United States)', lang: 'en-US', localService: true, default: false };
const REMOTE_EN = { name: 'Cloud English', lang: 'en-US', localService: false, default: true };

function fakeSynth(voices) {
  return {
    spoken: [],
    cancelled: 0,
    speak(utterance) { this.spoken.push(utterance); },
    cancel() { this.cancelled += 1; },
    getVoices() { return voices; },
  };
}
class FakeUtterance {
  constructor(text) { this.text = text; this.lang = ''; this.pitch = 1; this.rate = 1; this.volume = 1; this.voice = null; }
}

test('voice notices are four short phrases, translated in the nine languages', async () => {
  assert.deepEqual([...VOICE_NOTICES], ['done', 'failed', 'waiting', 'checkfailed']);
  const english = { done: 'All done', failed: 'That did not work', waiting: 'Waiting for you', checkfailed: 'Checks failed' };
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
  await setTranslationLanguage('en');
});

test('the voice is a clearly higher pitch and slightly quicker rate, still clear', () => {
  assert.ok(VOICE_TUNE.pitch >= 1.75 && VOICE_TUNE.pitch <= 1.95, `pitch ${VOICE_TUNE.pitch} is clearly higher, still under the top of the range`);
  assert.ok(VOICE_TUNE.rate >= 0.9 && VOICE_TUNE.rate <= 1.05, `rate ${VOICE_TUNE.rate} is lively but clear`);
  assert.ok(VOICE_TUNE.volume > 0 && VOICE_TUNE.volume <= 1, 'moderate volume');
});

test('pickLocalVoice chooses only voices installed on this computer, for the language', () => {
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

test('one notice at a time, the urgent one first', () => {
  assert.equal(voiceNoticeFor({}), null);
  assert.equal(voiceNoticeFor({ done: true }), 'done');
  assert.equal(voiceNoticeFor({ check: true, done: true }), 'checkfailed');
  assert.equal(voiceNoticeFor({ waiting: true, check: true, done: true }), 'waiting');
  assert.equal(voiceNoticeFor({ problem: true, waiting: true, check: true, done: true }), 'failed');
});

test('the speaker cancels the last phrase, sets the childlike tune and never repeats the same notice', () => {
  const synth = fakeSynth([REMOTE_EN, LOCAL_EN]);
  const speaker = createVoiceSpeaker({ synth, voices: () => [REMOTE_EN, LOCAL_EN], lang: () => 'en', Utterance: FakeUtterance });
  assert.equal(speaker.speak('done', { voiceOn: true }), true);
  assert.equal(synth.cancelled, 1, 'anything still being said is cancelled first');
  assert.equal(synth.spoken.length, 1);
  const first = synth.spoken[0];
  assert.equal(first.text, 'All done');
  assert.equal(first.pitch, VOICE_TUNE.pitch);
  assert.equal(first.rate, VOICE_TUNE.rate);
  assert.equal(first.volume, VOICE_TUNE.volume);
  assert.equal(first.voice, LOCAL_EN, 'only the local voice is handed to the synthesizer');
  assert.equal(first.lang, 'en-US');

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
  assert.equal(speaker.speak('failed', { voiceOn: true }), true, 'after the state is left, the next failure is said again');
  speaker.cancel();
  assert.equal(synth.cancelled, 4, 'cancel stops what is being said');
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

test('the voice preference is off by default and stored with Nono’s preferences', () => {
  assert.equal(NONO_DEFAULTS.voice, false, 'off until the person turns it on');
  const store = value => ({ getItem: key => key === NONO_PREFS_KEY ? JSON.stringify(value) : null });
  assert.equal(readNonoPrefs(store({ voice: true })).voice, true);
  assert.equal(readNonoPrefs(store({})).voice, false);
  assert.equal(readNonoPrefs(store({ voice: 'yes' })).voice, false, 'only a real true turns it on');
  assert.equal(readNonoPrefs(null).voice, false);
});

test('Nono speaks on state changes only, and stays silent off, hidden, silent or on the first render', () => {
  const component = src('components/Nono.tsx');
  assert.match(component, /import \{ createVoiceSpeaker, voiceNoticeFor \} from '\.\.\/lib\/nono-voice';/);
  assert.match(component, /const voiceOn = prefs\.voice === true;/);
  assert.match(component, /const spokenNotice = voiceNoticeFor\(\{ problem: !screen && problem, waiting: !screen && waiting, check: checkFault, done \}\);/);
  assert.match(component, /if \(!voiceOn\) \{ speaker\.current\?\.cancel\(\); return; \}/, 'off cancels what is being said');
  assert.match(component, /if \(!voicePrimed\.current\) \{ voicePrimed\.current = true; speaker\.current\.clear\(\); return; \}/, 'the first render after load is quiet');
  assert.match(component, /if \(hidden \|\| silent \|\| spokenNotice === null\) \{ speaker\.current\.clear\(\); return; \}/, 'hidden and silence hold the voice');
  assert.match(component, /speaker\.current\.speak\(spokenNotice, \{ voiceOn, hidden, silent \}\);/);
  assert.match(component, /useEffect\(\(\) => \(\) => speaker\.current\?\.cancel\(\), \[\]\);/, 'unmounting stops the voice');
  assert.match(component, /setNonoPrefs\(\{ hidden: false, quiet: false, voice: false,/, 'Reset Nono turns the voice off');
  assert.doesNotMatch(component, /speechSynthesis|SpeechSynthesisUtterance/, 'only nono-voice.ts touches speech synthesis');
});

test('the settings dialog has the voice switch and a sample button that says when no local voice exists', () => {
  const dialog = src('components/NonoSettings.tsx');
  assert.match(dialog, /aria-checked=\{prefs\.voice\} aria-label=\{tr\('Voice notices'\)\}/, 'the switch reads the preference');
  assert.match(dialog, /onClick=\{\(\) => setNonoPrefs\(\{ voice: !prefs\.voice \}\)\}/, 'and writes it');
  assert.match(dialog, /createVoiceSpeaker\(\)\.sample\('done'\)/, 'the sample uses the local voice');
  assert.match(dialog, /No voice from this computer is available\./, 'no local voice is said in words');
});

test('every voice string in the settings dialog is translated in the nine languages', () => {
  const texts = [
    'Voice notices',
    'Nono says a few short notices out loud, like All done or Waiting for you. It uses only the voices installed on this computer, never the internet or the microphone, and stays quiet in quiet hours and while silenced. Off until you turn it on.',
    'Play voice sample',
    'Plays one short notice with the voice installed on this computer.',
    'No voice from this computer is available. Install a speech voice in the system settings, or turn on another language voice.',
  ];
  const english = JSON.parse(src('locales/en.json'));
  for (const text of texts) {
    const id = Object.entries(english).find(([, value]) => value === text)?.[0];
    assert.ok(id, `"${text}" has a key`);
    for (const language of LANGUAGES) {
      const catalog = JSON.parse(src(`locales/${language}.json`));
      assert.ok(typeof catalog[id] === 'string' && catalog[id].trim(), `"${text}" is translated in ${language}`);
    }
  }
});
