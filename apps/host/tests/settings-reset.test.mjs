// Plan 08, items 4 and 6: Reading & focus is grouped into labelled blocks, the fields away from their shipped value
// are marked, and the section offers one reset. General's host-owned rows (sound, tray, port, price) are outside it,
// which is why only Reading & focus offers the control.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = name => readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

test('the blocks, the marks and the section reset', () => {
  const page = src('screens/Settings.tsx');
  assert.match(page, /const FIELD_GROUPS: Record<string, string> = \{/);
  for (const group of ['Reading', 'Appearance', 'Motion & materials']) assert.ok(page.includes(`: '${group}'`), group);
  assert.match(page, /const groupedFields = \(section: string\) =>/);
  assert.match(page, /<h3 className="h4 settings-subgroup">\{tr\(group\)\}<\/h3>/);
  assert.match(page, /const isChanged = \(label: string\) =>/);
  assert.match(page, /label=\{isChanged\(f\.label\) \? <>\{tr\(f\.label\)\} <span className="xs muted">\{tr\("Changed"\)\}<\/span><\/> : tr\(f\.label\)\}/);
  assert.match(page, /section === 'Reading & focus' && fields\.some\(f => f\.section === section && isChanged\(f\.label\)\)/, 'the reset appears only when something would change');
  assert.match(page, /onClick=\{\(\) => \{ resetAppearance\(\); setFocus\(false\); \}\}/);
  assert.match(page, /import \{ resetAppearance \} from '\.\.\/lib\/store';/);
  const css = src('styles/app.css');
  assert.match(css, /\.settings-subgroup \{ padding: 16px 18px 0;/);
});

test('the two words exist in every language, translated', () => {
  const read = language => JSON.parse(readFileSync(new URL(`../src/locales/${language}.json`, import.meta.url), 'utf8'));
  for (const language of ['en', 'zh', 'ja', 'de', 'es', 'ru', 'pt', 'ko', 'fr']) {
    const text = read(language).s9276;
    assert.equal(typeof text, 'string', language);
    assert.ok(text.trim(), `${language} is empty`);
    if (language === 'en') assert.equal(text, 'Motion & materials');
    else assert.notEqual(text, 'Motion & materials', `${language} is still English`);
    // "Changed" already lives in the fix catalog (fx27), which is why this screen reuses it instead of a second id.
    const changed = JSON.parse(readFileSync(new URL(`../src/locales/fix-${language}.json`, import.meta.url), 'utf8')).fx27;
    assert.ok(changed?.trim(), `${language} has no word for Changed`);
    if (language !== 'en') assert.notEqual(changed, 'Changed', `${language}'s Changed is still English`);
  }
});
