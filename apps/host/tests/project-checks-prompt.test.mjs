// Settings -> Tools -> Project checks: the switch has to reach the agent, not only the settings file. Turned on, the
// generated profile carries the line that asks the agent to run the project's own checks after it changes a file; turned
// off, the line is not there, because a prompt that always carried it would run a project's checks in a chat that never
// asked for them. The run goes through the shell tool, so the Manual gate still asks for it like any other command.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CHECKS_AFTER_EDIT, standardPreset } from '../server/agent/preset.mjs';
import { buildProfile } from '../server/agent/profile.mjs';
import { createAgentTools } from '../server/agent/tools-settings.mjs';
import { manualDecision } from '../server/agent/plugins/nostroma-gate.mjs';

/** Removing the scratch folder is housekeeping, not a question the test asks: a lock left by the OS is not a failure. */
const removeScratch = dir => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* left to the OS */ } };
const persona = preset => preset.plugins.find(p => p.id === 'persona').config.prefix;

test('the project checks reach the agent prompt only when the switch is on', () => {
  const off = persona(standardPreset());
  const on = persona(standardPreset({ checksAfterEdit: true }));
  assert.doesNotMatch(off, /After you change a file/, 'off says nothing about checks');
  assert.ok(on.includes(CHECKS_AFTER_EDIT), 'on carries the line whole');
  assert.match(on, /the check or test script in its package\.json, or the command its instructions name/, 'the project names its own command');
  assert.match(on, /Report the exit code and the first lines/, 'and the card is what the person reads');
  assert.match(on.split('\n')[0], /helpful assistant/, 'the line is added after the prompt, never in place of it');
});

test('the saved switch is what the generated profile carries', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nostroma-checks-prompt-'));
  try {
    let saved = {};
    const tools = createAgentTools({ read: () => saved, write: value => { saved = value; }, dataDir: dir });
    const prefix = () => {
      const entries = JSON.parse(buildProfile({ local: [], tools: tools.profileView() }).patch.split('\n').slice(1).join('\n'));
      return entries.find(e => e.id === 'preset-standard').config.plugins.find(p => p.id === 'persona').config.prefix;
    };
    assert.match(prefix(), /After you change a file/, 'on by default, as the App guide says');
    tools.update({ checksAfterEdit: false });
    assert.doesNotMatch(prefix(), /After you change a file/, 'turning it off takes the line out of the profile');
    tools.update({ checksAfterEdit: true });
    assert.match(prefix(), /After you change a file/, 'and turning it back on puts the line in the profile');
  } finally { removeScratch(dir); }
});

test('a check command still passes through the Manual gate', () => {
  /* The switch says what to run, never that it may run unasked: the check is a
     shell command like any other, and Manual asks before it runs. */
  for (const name of ['pwsh', 'bash']) {
    const asked = manualDecision({ name, arguments: { command: 'npm test' } });
    assert.equal(asked?.kind, 'ask', `${name} npm test asks in Manual`);
    assert.match(asked.reason, /npm test/);
  }
});
