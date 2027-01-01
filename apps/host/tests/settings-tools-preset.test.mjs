// Settings -> Tools: one opt-in preset turns on the switches the coding eval showed to help, in every language.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createAgentTools } from '../server/agent/tools-settings.mjs';

const root = resolve(import.meta.dirname, '..');
const LANGUAGES = ['en', 'zh', 'ja', 'de', 'fr', 'es', 'ru', 'pt', 'ko'];
const read = language => JSON.parse(readFileSync(join(root, 'src', 'locales', `${language}.json`), 'utf8'));
const removeScratch = dir => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* left to the OS */ } };

test('recommended coding preset turns on the measured switches, keeps checks on, and leaves the other switches alone', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nostroma-preset-'));
  try {
    let saved = {};
    const tools = createAgentTools({ read: () => saved, write: value => { saved = value; }, dataDir: dir });
    const before = tools.view();
    for (const name of ['lspDiagnostics', 'visualCheck', 'helperWorktrees', 'helperCommits', 'reviewTurn', 'structuredPlan', 'webWithoutAsking'])
      assert.equal(before[name], false, `${name} is off by default`);
    assert.equal(before.checksAfterEdit, true);
    tools.update({ webWithoutAsking: true });
    tools.update({ checksAfterEdit: false });
    assert.equal(tools.view().checksAfterEdit, false, 'project checks can be off before the preset');
    tools.update({ checksAfterEdit: true, lspDiagnostics: true, visualCheck: true, helperWorktrees: true, helperCommits: true });
    const after = tools.view();
    for (const name of ['checksAfterEdit', 'lspDiagnostics', 'visualCheck', 'helperWorktrees', 'helperCommits'])
      assert.equal(after[name], true, `${name} is on after the preset`);
    assert.equal(after.webWithoutAsking, true, 'a switch outside the preset keeps its value');
    assert.equal(after.reviewTurn, false);
    assert.equal(after.structuredPlan, false);
    assert.equal(after.groups.filter(group => !group.enabled).length, 0, 'the preset does not change tool groups');
    assert.equal(tools.profileView().helperCommits, true);
  } finally { removeScratch(dir); }
});

test('the panel offers the preset and its words are translated in the nine languages', () => {
  const panel = readFileSync(join(root, 'src', 'components', 'SettingsTools.tsx'), 'utf8');
  assert.match(panel, /const RECOMMENDED_CODING = \{ checksAfterEdit: true, lspDiagnostics: true, visualCheck: true, helperWorktrees: true, helperCommits: true \};/);
  assert.match(panel, /label=\{tr\('Recommended coding tools'\)\}/);
  assert.match(panel, /onClick=\{\(\) => void save\(RECOMMENDED_CODING\)\}/);
  assert.match(panel, /recommendedCoding\s+\? <span className="small muted">\{tr\('On'\)\}<\/span>/);
  const guide = readFileSync(join(root, 'src', 'components', 'AppGuide.tsx'), 'utf8');
  assert.match(guide, /name: 'Recommended coding tools'/);
  const english = read('en');
  for (const id of ['s10005', 's10006', 's10007']) assert.ok(english[id]?.trim(), `en:${id}`);
  for (const language of LANGUAGES) {
    const catalog = read(language);
    for (const id of ['s10005', 's10006', 's10007']) {
      assert.ok(catalog[id]?.trim(), `${language}:${id} is empty`);
      if (language !== 'en') assert.notEqual(catalog[id], english[id], `${language}:${id} is still English`);
    }
    const old = catalog.s10000;
    assert.ok(old?.trim(), `${language}:s10000 is empty`);
    if (language !== 'en') assert.notEqual(old, english.s10000, `${language}:s10000 is still English`);
  }
});
