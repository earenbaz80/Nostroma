// First run (plan 09, shortfall 6): the download step states, where the download happens, that the files stay in the
// folder on this computer and nothing is uploaded. The folder itself is shown by the row just above it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// a Windows checkout with core.autocrlf (GitHub's runners) has CRLF line ends: the source checks below match LF
const src = name => readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

const SENTENCE = 'The model files go into that folder on this computer; nothing is uploaded.';

test('the download step says the model files stay in that folder and nothing is uploaded', () => {
  const setup = src('components/GuidedSetup.tsx');
  assert.match(setup, /onboard-local-note" data-onboard="local"/);
  assert.match(setup, /<Icon name="shield" size=\{16\}/);
  assert.ok(setup.includes(`{tr(${JSON.stringify(SENTENCE)})}`), 'the sentence is the catalog key, not a literal only');
  // Inside the download card of step 3, beside the row that names the folder, not on the welcome step.
  const card = setup.slice(setup.indexOf('<section className="onboard-download">'));
  assert.ok(card.indexOf('data-onboard="local"') > 0 && card.indexOf('data-onboard="local"') < card.indexOf('<OnboardingTour'), 'the note is inside the download card');
  assert.equal((setup.match(/data-onboard="local"/g) ?? []).length, 1);
});

test('the sentence exists in every language, translated', () => {
  const read = language => JSON.parse(readFileSync(new URL(`../src/locales/${language}.json`, import.meta.url), 'utf8'));
  for (const language of ['en', 'zh', 'ja', 'de', 'es', 'ru', 'pt', 'ko', 'fr']) {
    const text = read(language).s9273;
    assert.equal(typeof text, 'string', language);
    assert.ok(text.trim(), `${language} is empty`);
    if (language === 'en') assert.equal(text, SENTENCE);
    else assert.notEqual(text, SENTENCE, `${language} is still English`);
  }
});
