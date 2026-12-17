// Plan 08, items 4 and 6: Reading & focus is grouped into labelled blocks, the fields away from their shipped value
// are marked, Reading & focus and General each offer one reset, and Settings offers a global one that says what it
// restores and what it leaves alone.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = name => readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

test('the blocks, the marks and the section resets', () => {
  const page = src('screens/Settings.tsx');
  assert.match(page, /const FIELD_GROUPS: Record<string, string> = \{/);
  for (const group of ['Reading', 'Appearance', 'Motion & materials']) assert.ok(page.includes(`: '${group}'`), group);
  assert.match(page, /const groupedFields = \(section: string\) =>/);
  assert.match(page, /<h3 className="h4 settings-subgroup">\{tr\(group\)\}<\/h3>/);
  assert.match(page, /const isChanged = \(label: string\) =>/);
  assert.match(page, /label=\{isChanged\(f\.label\) \? <>\{tr\(f\.label\)\} <span className="xs muted">\{tr\("Changed"\)\}<\/span><\/> : tr\(f\.label\)\}/);
  // One `changed` and one `resetSection` per section, instead of the same
  // query written at each reset: the row marks and the reset offer share them.
  assert.match(page, /const changed = fields\.some\(f => f\.section === section && isChanged\(f\.label\)\);/);
  assert.match(page, /const resetSection = section === 'General' \? \(\) => void resetGeneral\(\)\n\s+: section === 'Reading & focus' \? resetReading\n\s+: null;/);
  assert.match(page, /function resetReading\(\) \{\n        resetAppearance\(\);\n        setFocus\(false\);\n        setNonoPrefs\(\{ hidden: false, quiet: false \}\);\n    \}/, 'and the section reset also brings the companion back');
  assert.match(page, /action=\{changed && resetSection \? <Btn size="sm" onClick=\{resetSection\}>\{tr\("Reset defaults"\)\}<\/Btn> : null\}/, 'the fold title holds the reset');
  assert.match(page, /\{changed && resetSection \? <Btn size="sm" onClick=\{resetSection\}>\{tr\("Reset defaults"\)\}<\/Btn> : null\}<\/div><div className="ns-card ns-card--flush">/, 'and the other panels hold it in the toolbar');
  const css = src('styles/app.css');
  assert.match(css, /\.settings-subgroup \{ padding: 16px 18px 0;/);
});

test('General resets every row it shows, shell rows included, and says when one could not be saved', () => {
  const page = src('screens/Settings.tsx');
  for (const call of ["setLanguage('en')", "setWhileBusy('wait')", "setDoneSound(false)", "setApprovalNotify(false)", "setElectricity(0, '')", 'resetBindings()', 'saveShell({ tray: false, port: null })'])
    assert.ok(page.includes(call), call);
  assert.match(page, /if \(problem\)\n\s+setResetProblem\(problem\);/);
  assert.match(page, /section === 'General' && resetProblem \? <p className="xs" role="alert">\{tr\(resetProblem\)\}<\/p>/);
});

test('the General rows are marked when they differ, too', () => {
  const page = src('screens/Settings.tsx');
  for (const clause of [
    "label === 'Font' ? !!prefs.fontFamily",
    "label === 'Background' ? prefs.wallpaper !== 'default'",
    "label === 'Show Nono' ? nono.hidden",
    "label === 'Quiet Nono' ? nono.quiet",
    "label === 'Sound when work finishes' ? prefs.doneSound",
    "label === 'Notify me when Nostroma needs an answer' ? prefs.approvalNotify",
    "label === 'Minimise to tray' ? !!shell?.minimizeToTray",
    "label === 'App port' ? !!shell?.pinnedPort",
    "label === 'Electricity price' ? prefs.electricityPrice > 0 || !!prefs.electricityCurrency",
    "label === 'Keyboard shortcuts' ? Object.keys(bindings).length > 0",
  ]) assert.ok(page.includes(clause), clause);
});

test('the global reset runs both halves and says what it leaves alone', () => {
  const page = src('screens/Settings.tsx');
  assert.match(page, /async function resetAll\(\) \{\n        resetReading\(\);\n        await resetGeneral\(\);/);
  assert.match(page, /onClick=\{\(\) => setResetAllOpen\(true\)\}>\{tr\("Reset all settings"\)\}/);
  assert.match(page, /title=\{tr\("Reset every setting\?"\)\}/);
  assert.ok(page.includes('Chats, models and API keys are not touched, and your privacy choice is kept.'));
});

test('the words exist in every language, translated', () => {
  const read = language => JSON.parse(readFileSync(new URL(`../src/locales/${language}.json`, import.meta.url), 'utf8'));
  const words = { s9276: 'Motion & materials', s9277: 'Reset all settings', s9278: 'Reset every setting?' };
  for (const language of ['en', 'zh', 'ja', 'de', 'es', 'ru', 'pt', 'ko', 'fr']) {
    const catalog = read(language);
    for (const [id, english] of Object.entries(words)) {
      const text = catalog[id];
      assert.equal(typeof text, 'string', `${language}:${id}`);
      assert.ok(text.trim(), `${language}:${id} is empty`);
      if (language === 'en') assert.equal(text, english);
      else assert.notEqual(text, english, `${language}:${id} is still English`);
    }
    const body = catalog.s9279;
    assert.ok(body?.includes(language === 'en' ? 'Chats, models and API keys' : body.slice(0)), `${language}:s9279 exists`);
    if (language !== 'en') assert.notEqual(body, read('en').s9279, `${language}:s9279 is still English`);
    // "Changed" already lives in the fix catalog (fx27), which is why this screen reuses it instead of a second id.
    const changed = JSON.parse(readFileSync(new URL(`../src/locales/fix-${language}.json`, import.meta.url), 'utf8')).fx27;
    assert.ok(changed?.trim(), `${language} has no word for Changed`);
    if (language !== 'en') assert.notEqual(changed, 'Changed', `${language}'s Changed is still English`);
  }
});
