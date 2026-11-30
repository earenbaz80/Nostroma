// Plan 03, the safety cue: the screen that configures the engine says when the saved settings are not the recommended
// ones, so a person does not run on overrides they may have forgotten.
//
// The cue was first written into src/screens/Tuning.tsx, which this build never routes (#/tuning renders the Model
// screen), and then into the expert mode of ModelRunScreen's legacy branch, which the app never mounts while the host
// reports a native state (ModelRunScreen returns NativeModels first). Both versions passed their tests and were
// invisible. It now lives in the native engine settings panel (src/components/NativeSettings.tsx), which the Expert
// settings section of the Models screen opens for an installed model; tests/screens-reachability.test.mjs keeps a
// screen from going unrouted again.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';

const compiled = await build({
  stdin: { contents: "export * from './src/lib/native-switches';", resolveDir: process.cwd() },
  bundle: true, write: false, format: 'esm', platform: 'node', loader: { '.json': 'json' },
});
const N = await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString('base64')}`);
const src = name => readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const SENTENCE = '{0} saved settings differ from the recommended ones.';

const recommendedOn = { id: 'speed.kv', default: 'on', env: { KV_OFF: '1' } };
const recommendedOff = { id: 'speed.draft', default: 'off', env: { DRAFT_ON: '1' }, legacy: { DRAFT_OLD: '1' } };

test('a switch the file does not set is at the recommended value', () => {
  assert.deepEqual(N.offRecommendedSwitches([recommendedOn, recommendedOff], undefined), []);
  assert.deepEqual(N.offRecommendedSwitches([recommendedOn, recommendedOff], {}), []);
  assert.equal(N.switchIsOn(recommendedOn, undefined), true);
  assert.equal(N.switchIsOn(recommendedOff, undefined), false);
});

test('a saved switch turned away from its recommended value is counted', () => {
  assert.deepEqual(N.offRecommendedSwitches([recommendedOn, recommendedOff], { KV_OFF: '1' }).map(s => s.id), ['speed.kv']);
  assert.deepEqual(N.offRecommendedSwitches([recommendedOn, recommendedOff], { KV_OFF: '1', DRAFT_ON: '1' }).map(s => s.id), ['speed.kv', 'speed.draft']);
  assert.deepEqual(N.offRecommendedSwitches([recommendedOff], { DRAFT_LEGACY: '1' }), [], 'an unrelated key is not this switch');
});

test('the earlier build\'s variable name counts as the same saved state', () => {
  assert.deepEqual(N.offRecommendedSwitches([recommendedOff], { DRAFT_OLD: '1' }).map(s => s.id), ['speed.draft']);
});

test('a switch needs every one of its variables before it counts as set', () => {
  const pair = { id: 'speed.pair', default: 'off', env: { A: '1', B: '1' } };
  assert.deepEqual(N.offRecommendedSwitches([pair], { A: '1' }), [], 'half a switch is not the switch');
  assert.deepEqual(N.offRecommendedSwitches([pair], { A: '1', B: '1' }).map(s => s.id), ['speed.pair']);
});

test('the native settings panel states it above the editor, from the saved values', () => {
  const panel = src('components/NativeSettings.tsx');
  assert.match(panel, /import \{ offRecommendedSwitches, switchIsOn \} from '\.\.\/lib\/native-switches';/);
  assert.match(panel, /return \(JSON\.parse\(original \|\| '\{\}'\)\.values \?\? \{\}\)\.env as Record<string, string> \| undefined;/, 'reads the saved configuration, not the draft');
  assert.match(panel, /const offDefault = offRecommendedSwitches\(switches, savedSwitchEnv\);/);
  const cue = panel.indexOf('data-engine-defaults="changed"');
  const tabs = panel.indexOf('aria-label={tr("Native settings editor")}');
  assert.ok(cue > 0 && tabs > cue, 'the cue comes above the settings tabs');
  assert.ok(panel.includes(`{tr(${JSON.stringify(SENTENCE)}, [offDefault.length])}`), 'the count is the saved value, not the draft');
});

test('the cue exists in every language, with its slot', () => {
  const read = language => JSON.parse(readFileSync(new URL(`../src/locales/${language}.json`, import.meta.url), 'utf8'));
  for (const language of ['en', 'zh', 'ja', 'de', 'es', 'ru', 'pt', 'ko', 'fr']) {
    const text = read(language).s9274;
    assert.equal(typeof text, 'string', language);
    assert.ok(text.trim(), `${language} is empty`);
    assert.match(text, /\{0\}/, `${language} keeps the slot`);
    if (language === 'en') assert.equal(text, SENTENCE);
    else assert.notEqual(text, SENTENCE, `${language} is still English`);
  }
});
