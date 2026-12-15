// The optional end-of-turn review: the prompt line is off until asked for, and its two tools only suggest.
// Nothing may be written before the person presses Save in the chat card.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildProfile } from '../server/agent/profile.mjs';
import { standardPreset } from '../server/agent/preset.mjs';
import { presentTool, toolScope } from '../server/agent/events.mjs';
import { manualDecision, READ_ONLY_TOOLS } from '../server/agent/plugins/nostroma-gate.mjs';
import { createAgentTools } from '../server/agent/tools-settings.mjs';
import { PROPOSE_MEMORY, PROPOSE_SKILL, TURN_REVIEW_PROMPT, proposalFor } from '../server/agent/turn-review.mjs';

const persona = preset => preset.plugins.find(p => p.id === 'persona').config.prefix;
const clean = dir => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* left to the OS */ } };

test('the review line is absent by default and whole when the person turns it on', () => {
  assert.doesNotMatch(persona(standardPreset()), /review what you did/);
  assert.ok(persona(standardPreset({ reviewTurn: true })).includes(TURN_REVIEW_PROMPT));
  assert.match(TURN_REVIEW_PROMPT, /propose_memory/);
  assert.match(TURN_REVIEW_PROMPT, /propose_skill/);
  assert.match(TURN_REVIEW_PROMPT, /save nothing/);
});

test('the switch is off by default, survives, and reaches the agent profile', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nostroma-review-'));
  try {
    let saved = {};
    const tools = createAgentTools({ read: () => saved, write: value => { saved = value; }, dataDir: dir });
    assert.equal(tools.view().reviewTurn, false);
    assert.equal(tools.profileView().reviewTurn, false);
    tools.update({ reviewTurn: true });
    assert.equal(saved.reviewTurn, true);
    assert.equal(tools.view().reviewTurn, true);
    assert.equal(tools.profileView().reviewTurn, true);
    const entries = JSON.parse(buildProfile({ local: [], tools: tools.profileView() }).patch.split('\n').slice(1).join('\n'));
    const prefix = entries.find(e => e.id === 'preset-standard').config.plugins.find(p => p.id === 'persona').config.prefix;
    assert.match(prefix, /review what you did/);
    tools.update({ reviewTurn: false });
    assert.equal(saved.reviewTurn, false);
    assert.equal(tools.profileView().reviewTurn, false);
  } finally { clean(dir); }
});

test('a suggestion is a card, not a write, and Manual never asks before it', () => {
  const memory = proposalFor(PROPOSE_MEMORY, { text: '  Prefers short answers.  ' });
  assert.deepEqual(memory, { kind: 'memory', text: 'Prefers short answers.' });
  const skill = proposalFor(PROPOSE_SKILL, { name: ' Release check ', description: ' Checks a release ', instructions: '1. Run tests.\n2. Read the log.' });
  assert.deepEqual(skill, { kind: 'skill', name: 'Release check', description: 'Checks a release', instructions: '1. Run tests.\n2. Read the log.' });
  assert.equal(proposalFor(PROPOSE_MEMORY, { text: '   ' }), null);
  assert.equal(proposalFor(PROPOSE_SKILL, { name: 'x', description: '', instructions: 'Do it.' }), null);
  assert.equal(proposalFor(PROPOSE_SKILL, { name: 'x', description: 'When needed', instructions: '' }), null);

  for (const [name, args] of [[PROPOSE_MEMORY, { text: 'A note.' }], [PROPOSE_SKILL, { name: 'Skill', description: 'When needed', instructions: 'Do it.' }]]) {
    const card = presentTool({ callId: 'c1', name, args });
    assert.equal(card.proposal.kind, name === PROPOSE_MEMORY ? 'memory' : 'skill');
    assert.equal(card.scope, 'read');
    assert.equal(toolScope(name), 'read');
    assert.ok(READ_ONLY_TOOLS.has(name));
    assert.equal(manualDecision({ name, arguments: args }), null, 'a suggestion changes nothing, so it needs no approval');
  }
});
