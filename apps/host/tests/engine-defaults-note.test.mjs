// Plan 03, the safety cue: the Engine screen says when the saved settings are not the recommended ones, and offers
// the way back, instead of letting a person run on overrides they may have forgotten.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = name => readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const SENTENCE = '{0} saved settings differ from the recommended ones.';

test('the cue counts what was saved away from the recommendation, and is shown before the editor', () => {
  const tuning = src('screens/Tuning.tsx');
  assert.match(tuning, /const offDefaults = useMemo\(\(\) => params\.filter\(p => !!p\.applies && !p\.applies\.startsWith\('Preserved'\) && \(saved\?\.expert\[p\.id\] \?\? p\.recommended\) !== p\.recommended\), \[params, saved\]\);/);
  assert.match(tuning, /\{tr\(offDefaults\.length \? <div className="engine-warning" role="status" data-engine-defaults="changed">/);
  assert.ok(tuning.includes(`{tr(${JSON.stringify(SENTENCE)}, [offDefaults.length])}`), 'the count is the saved value, not the draft');
  const stack = tuning.indexOf('<div className="stack stack--lg tuning" data-mode={mode}>');
  assert.ok(offDefaultsAt(tuning) > stack && offDefaultsAt(tuning) < tuning.indexOf('instrument-layout'), 'the cue comes above both editors');
});

function offDefaultsAt(text) {
  return text.indexOf('data-engine-defaults="changed"');
}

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
