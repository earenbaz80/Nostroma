// Settings -> Tools: the project checks switch is off until the person turns it on, and the host keeps the answer.
// A switch that started on would run a project's checks in a chat that never asked for them, and a panel that drew it
// on while the host held it off would say something the assistant does not do.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createAgentTools } from '../server/agent/tools-settings.mjs';

const root = resolve(import.meta.dirname, '..');
/** Removing the scratch folder is housekeeping, not a question the test asks: a lock left by the OS is not a failure. */
const removeScratch = dir => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* left to the OS */ } };
const make = (dir, saved = {}) => {
  let state = saved;
  return { tools: createAgentTools({ read: () => state, write: value => { state = value; }, dataDir: dir }), saved: () => state };
};

test('the project checks switch is off by default, and its answer survives', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nostroma-checks-'));
  try {
    const { tools, saved } = make(dir);
    assert.equal(tools.view().checksAfterEdit, false, 'a fresh install runs no checks after an edit');
    assert.equal(tools.profileView().checksAfterEdit, false, 'and the agent is told the same');
    tools.update({ checksAfterEdit: true });
    assert.equal(saved().checksAfterEdit, true, 'the host saved the person\u2019s answer');
    assert.equal(tools.view().checksAfterEdit, true);
    assert.equal(tools.profileView().checksAfterEdit, true);
    tools.update({ checksAfterEdit: false });
    assert.equal(saved().checksAfterEdit, false, 'turning it off is saved too');
    tools.update({ checksAfterEdit: 'yes' });
    assert.equal(saved().checksAfterEdit, false, 'only a real yes turns it on');
  } finally { removeScratch(dir); }
});

test('a saved answer that is not a yes reads as off', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nostroma-checks-'));
  try {
    for (const stored of [1, 'true', 'on', {}, null]) {
      const { tools } = make(dir, { checksAfterEdit: stored });
      assert.equal(tools.view().checksAfterEdit, false, `a stored ${JSON.stringify(stored)} is off`);
    }
  } finally { removeScratch(dir); }
});

test('the panel draws the switch from the host, off until asked', () => {
  const panel = readFileSync(join(root, 'src', 'components', 'SettingsTools.tsx'), 'utf8');
  assert.match(panel, /checksAfterEdit: boolean;/, 'the panel knows the switch');
  assert.match(panel, /<Collapse id="project-checks" title="Project checks" summary=\{tr\(state\.checksAfterEdit \? 'On' : 'Off'\)\}>/, 'its fold says On or Off from the host');
  assert.match(panel, /role="switch" aria-checked=\{state\.checksAfterEdit\}[\s\S]*?save\(\{ checksAfterEdit: !state\.checksAfterEdit \}\)/, 'and the switch saves the opposite');
  const host = readFileSync(join(root, 'server', 'agent', 'tools-settings.mjs'), 'utf8');
  assert.match(host, /checksAfterEdit: r\.checksAfterEdit === true/, 'the host reads only a real yes as on');
});

test('the coding guide switch is off by default, and its answer survives', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nostroma-guide-'));
  try {
    const { tools, saved } = make(dir);
    assert.equal(tools.view().codingGuide, false, 'a fresh install adds no guide or snapshot');
    assert.equal(tools.profileView().codingGuide, false, 'and the agent is told the same');
    tools.update({ codingGuide: true });
    assert.equal(saved().codingGuide, true, 'the host saved the person\u2019s answer');
    assert.equal(tools.view().codingGuide, true);
    assert.equal(tools.profileView().codingGuide, true);
    tools.update({ codingGuide: 'yes' });
    assert.equal(saved().codingGuide, true, 'a non-boolean update leaves the saved answer alone');
    tools.update({ codingGuide: false });
    assert.equal(saved().codingGuide, false, 'turning it off is saved too');
    for (const stored of [1, 'true', 'on', {}, null]) {
      const { tools: offTools } = make(dir, { codingGuide: stored });
      assert.equal(offTools.view().codingGuide, false, `a stored ${JSON.stringify(stored)} is off`);
    }
  } finally { removeScratch(dir); }
});

test('the panel draws the coding guide switch from the host, off until asked', () => {
  const panel = readFileSync(join(root, 'src', 'components', 'SettingsTools.tsx'), 'utf8');
  assert.match(panel, /codingGuide: boolean;/, 'the panel knows the switch');
  assert.match(panel, /<Collapse id="coding-guide" title="Coding guide" summary=\{tr\(state\.codingGuide \? 'On' : 'Off'\)\}>/, 'its fold says On or Off from the host');
  assert.match(panel, /role="switch" aria-checked=\{state\.codingGuide\}[\s\S]*?save\(\{ codingGuide: !state\.codingGuide \}\)/, 'and the switch saves the opposite');
  const host = readFileSync(join(root, 'server', 'agent', 'tools-settings.mjs'), 'utf8');
  assert.match(host, /codingGuide: r\.codingGuide === true/, 'the host reads only a real yes as on');
});
