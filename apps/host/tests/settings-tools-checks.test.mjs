// Settings -> Tools: the project checks switch is on until the person turns it off, and the host keeps the answer.
// A fresh install runs the project's checks after an edit by default; a panel that drew the opposite would say
// something the assistant does not do.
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

test('the project checks switch is on by default, and its answer survives', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nostroma-checks-'));
  try {
    const { tools, saved } = make(dir);
    assert.equal(tools.view().checksAfterEdit, true, 'a fresh install runs checks after an edit');
    assert.equal(tools.profileView().checksAfterEdit, true, 'and the agent is told the same');
    tools.update({ checksAfterEdit: false });
    assert.equal(saved().checksAfterEdit, false, 'turning it off is saved');
    assert.equal(tools.view().checksAfterEdit, false);
    assert.equal(tools.profileView().checksAfterEdit, false);
    tools.update({ checksAfterEdit: true });
    assert.equal(saved().checksAfterEdit, true, 'turning it back on is saved too');
    tools.update({ checksAfterEdit: 'yes' });
    assert.equal(saved().checksAfterEdit, true, 'only a real boolean changes the switch');
  } finally { removeScratch(dir); }
});

test('a saved answer other than an explicit no reads as on', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nostroma-checks-'));
  try {
    for (const stored of [1, 'true', 'on', {}, null]) {
      const { tools } = make(dir, { checksAfterEdit: stored });
      assert.equal(tools.view().checksAfterEdit, true, `a stored ${JSON.stringify(stored)} stays on`);
    }
    const { tools } = make(dir, { checksAfterEdit: false });
    assert.equal(tools.view().checksAfterEdit, false, 'an explicit false stays off');
  } finally { removeScratch(dir); }
});

test('the panel draws the switch from the host, on until turned off', () => {
  const panel = readFileSync(join(root, 'src', 'components', 'SettingsTools.tsx'), 'utf8');
  assert.match(panel, /checksAfterEdit: boolean;/, 'the panel knows the switch');
  assert.match(panel, /<Collapse id="project-checks" title="Project checks" summary=\{tr\(state\.checksAfterEdit \? 'On' : 'Off'\)\}>/, 'its fold says On or Off from the host');
  assert.match(panel, /role="switch" aria-checked=\{state\.checksAfterEdit\}[\s\S]*?save\(\{ checksAfterEdit: !state\.checksAfterEdit \}\)/, 'and the switch saves the opposite');
  assert.match(panel, /On unless you turn it off/, 'the hint says the switch is on by default');
  const host = readFileSync(join(root, 'server', 'agent', 'tools-settings.mjs'), 'utf8');
  assert.match(host, /checksAfterEdit: r\.checksAfterEdit !== false/, 'the host reads only an explicit no as off');
});
