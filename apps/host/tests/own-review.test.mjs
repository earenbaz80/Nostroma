/**
 * P4.8: turn review and memory/skill proposals on the own runtime.
 * Pure tests cover the review prompt and propose tool contract; runtime tests cover the
 * Settings switch, scripted review turns, cards with proposals, no writes before Save,
 * validation, duplicates, Manual/Plan behaviour, and tools returning without a restart.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createOwnRuntime } from '../server/agent/own-loop.mjs';
import { baseSystemPrompt, systemPrompt } from '../server/agent/own-prompt.mjs';
import { createReviewTools } from '../server/agent/own-review.mjs';
import { createOwnTools } from '../server/agent/own-tools.mjs';
import { PROPOSE_MEMORY, PROPOSE_SKILL, TURN_REVIEW_PROMPT, proposalReply } from '../server/agent/turn-review.mjs';
import { memoryPrompt } from '../server/memory.mjs';
import { createAgentBridge } from '../server/agent/agent-bridge.mjs';
import { startScriptedWorker } from './helpers/scripted-worker.mjs';

const LOCAL = [{ id: 'local-1', label: 'Scripted', modelId: 'scripted-model', baseUrl: 'http://127.0.0.1:9/v1', key: '', context: 32768 }];
const MEMORY_NOTE = 'Prefers short answers.';
const SKILL_ARGS = { name: 'Weekly review', description: 'Summarises the week', instructions: '1. Read the notes.\n2. Write five lines.' };

const tempDir = (t, prefix = 'nostroma-own-review-') => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch { /* best effort */ } });
  return dir;
};
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const envOwn = () => {
  const { NOSTROMA_AGENT: _ignored, ...env } = process.env;
  return { ...env, NOSTROMA_AGENT: 'own' };
};
const writeMemoryFile = (file, text) => {
  writeFileSync(file, JSON.stringify({ v: 1, entries: [{ id: 'n1', text, createdAt: null, updatedAt: null }] }));
};

function makeRig(t, { queue = [], toolsView = { reviewTurn: true }, canAsk = true, memoryFile = null, createdSkillsDir = null } = {}) {
  const dataDir = tempDir(t);
  const workspace = tempDir(t, 'nostroma-own-review-ws-');
  const requests = [];
  const frames = [];
  const stream = async payload => {
    requests.push({ messages: structuredClone(payload.messages ?? []), tools: (payload.tools ?? []).map(tool => tool.function.name) });
    const send = ({ content = 'Done.', tool = null } = {}) => {
      if (content && typeof payload.onDelta === 'function') payload.onDelta(content);
      if (tool) {
        const calls = (Array.isArray(tool) ? tool : [tool]).map((call, index) => ({
          id: call.id ?? `call-${requests.length}-${index}`,
          name: call.name,
          arguments: JSON.stringify(call.args ?? {}),
        }));
        return { content: '', finishReason: 'tool_calls', incompleteToolCalls: 0, toolCalls: calls };
      }
      return { content, finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] };
    };
    const step = queue.shift();
    if (!step) return send({ content: 'Done.' });
    if (step.tool) return send({ tool: { name: step.tool, args: step.args, id: step.id } });
    return send({ content: step.content ?? 'Done.' });
  };
  const runtime = createOwnRuntime({
    dataDir,
    localInstances: () => LOCAL,
    stream,
    canAsk,
    tools: () => toolsView,
    ...(memoryFile ? { memoryFile } : {}),
    ...(createdSkillsDir ? { createdSkillsDir } : {}),
  });
  t.after(async () => { await runtime.close().catch(() => {}); });
  const turn = async (chatId, { mode = 'manual', message = 'go' } = {}) => {
    const out = [];
    const result = await runtime.runTurn({
      chatId, message, workspacePath: workspace, mode,
      onFrame: frame => { out.push(frame); frames.push(frame); },
    });
    return { result, frames: out };
  };
  const lastTool = (out, name) => out.filter(frame => frame.type === 'agent-tool' && frame.tool.name === name).at(-1)?.tool;
  const lastToolResult = () => {
    const messages = requests.at(-1)?.messages ?? [];
    const toolMessage = [...messages].reverse().find(message => message.role === 'tool');
    if (!toolMessage) throw new Error('no tool result in the last model request');
    return JSON.parse(toolMessage.content);
  };
  return { runtime, dataDir, workspace, requests, frames, queue, toolsView, turn, lastTool, lastToolResult };
}

test('own review: the review prompt is opt-in and remembered notes join the own prompt', t => {
  const dir = tempDir(t);
  writeFileSync(join(dir, 'AGENTS.md'), 'PROJECT-WORD\n');
  assert.equal(systemPrompt(dir), baseSystemPrompt(dir));
  assert.equal(systemPrompt(dir, { reviewTurn: false }), baseSystemPrompt(dir));
  const review = systemPrompt(dir, { reviewTurn: true });
  assert.ok(review.includes(TURN_REVIEW_PROMPT));
  assert.match(review, /propose_memory/);
  assert.match(review, /propose_skill/);
  assert.equal(review.includes('PROJECT-WORD'), false, 'review does not read project files by itself');
  const both = systemPrompt(dir, { projectInstructions: true, reviewTurn: true, memory: 'What you remember:\n- Prefers short answers.' });
  assert.ok(both.includes('PROJECT-WORD'));
  assert.ok(both.includes(TURN_REVIEW_PROMPT));
  assert.ok(both.includes('Prefers short answers.'));
});

test('own review: propose tools follow reviewTurn, validate arguments, reject duplicates and write nothing', async t => {
  const dir = tempDir(t);
  const memoryFile = join(dir, 'memory.json');
  const createdSkillsDir = join(dir, 'skills');
  let view = { reviewTurn: false };
  const registry = createOwnTools({
    definitions: createReviewTools({ memoryFile, createdSkillsDir, tools: () => view }),
    tools: () => view,
  });
  const offNames = registry.openAiSchemas().map(schema => schema.function.name);
  assert.equal(offNames.includes(PROPOSE_MEMORY), false);
  assert.equal(offNames.includes(PROPOSE_SKILL), false);
  const refused = JSON.parse(await registry.runTool(PROPOSE_MEMORY, { text: MEMORY_NOTE }));
  assert.equal(refused.ok, false);
  assert.equal(refused.error.code, 'tool_unavailable');

  view = { reviewTurn: true };
  const names = registry.openAiSchemas().map(schema => schema.function.name);
  assert.ok(names.includes(PROPOSE_MEMORY));
  assert.ok(names.includes(PROPOSE_SKILL));
  const memorySchema = registry.openAiSchemas().find(schema => schema.function.name === PROPOSE_MEMORY).function.parameters;
  assert.deepEqual(memorySchema.required, ['text']);
  assert.equal(memorySchema.additionalProperties, false);
  const skillSchema = registry.openAiSchemas().find(schema => schema.function.name === PROPOSE_SKILL).function.parameters;
  assert.deepEqual(skillSchema.required, ['name', 'description', 'instructions']);
  assert.equal(skillSchema.additionalProperties, false);

  const note = JSON.parse(await registry.runTool(PROPOSE_MEMORY, { text: MEMORY_NOTE }));
  assert.equal(note.ok, true);
  assert.equal(note.output, proposalReply({ kind: 'memory', text: MEMORY_NOTE }));
  assert.match(note.output, /Nothing was saved/);
  assert.equal(existsSync(memoryFile), false, 'propose_memory writes no memory file');

  const skill = JSON.parse(await registry.runTool(PROPOSE_SKILL, SKILL_ARGS));
  assert.equal(skill.ok, true);
  assert.equal(skill.output, proposalReply({ kind: 'skill', name: 'Weekly review' }));
  assert.equal(existsSync(createdSkillsDir), false, 'propose_skill writes no skill folder');

  const blank = JSON.parse(await registry.runTool(PROPOSE_MEMORY, { text: '   ' }));
  assert.equal(blank.ok, false);
  assert.equal(blank.error.code, 'invalid_arguments');
  assert.match(blank.error.message, /Write one short note/);
  const missing = JSON.parse(await registry.runTool(PROPOSE_SKILL, { name: 'Only a name' }));
  assert.equal(missing.ok, false);
  assert.equal(missing.error.code, 'invalid_arguments');
  const symbolName = JSON.parse(await registry.runTool(PROPOSE_SKILL, { ...SKILL_ARGS, name: '!!!' }));
  assert.equal(symbolName.ok, false);
  assert.equal(symbolName.error.code, 'invalid_arguments');
  assert.match(symbolName.error.message, /name with letters/);

  writeMemoryFile(memoryFile, MEMORY_NOTE);
  const duplicateNote = JSON.parse(await registry.runTool(PROPOSE_MEMORY, { text: MEMORY_NOTE.toLowerCase() }));
  assert.equal(duplicateNote.output, 'That note is already remembered, so there is nothing to suggest.');
  mkdirSync(join(createdSkillsDir, 'weekly-review'), { recursive: true });
  const duplicateSkill = JSON.parse(await registry.runTool(PROPOSE_SKILL, SKILL_ARGS));
  assert.equal(duplicateSkill.output, 'A skill with that name is already saved, so there is nothing to suggest.');
});

test('own review: a scripted Manual turn offers proposals only with review on and saves nothing', async t => {
  const rig = makeRig(t);
  rig.queue.push({ tool: PROPOSE_MEMORY, args: { text: 'Prefers short answers.' } }, { content: 'Done.' });
  const first = await rig.turn('chat-review', { mode: 'manual' });
  const memoryCard = rig.lastTool(first.frames, PROPOSE_MEMORY);
  assert.equal(memoryCard.state, 'done');
  assert.equal(memoryCard.scope, 'read');
  assert.equal(memoryCard.proposal.kind, 'memory');
  assert.equal(memoryCard.proposal.text, 'Prefers short answers.');
  assert.match(memoryCard.result, /Nothing was saved/);
  assert.equal(memoryCard.args.text, 'Prefers short answers.');
  assert.equal(rig.lastToolResult().ok, true);
  assert.match(rig.lastToolResult().output, /Nothing was saved/);
  assert.equal(first.frames.some(frame => frame.type === 'agent-tool' && frame.tool.state === 'proposed'), false, 'Manual does not ask for a read-only suggestion');
  assert.ok(rig.requests[0].tools.includes(PROPOSE_MEMORY));
  assert.ok(rig.requests[0].tools.includes(PROPOSE_SKILL));
  assert.ok(rig.requests[0].messages[0].content.includes(TURN_REVIEW_PROMPT));
  assert.equal(existsSync(join(rig.dataDir, 'memory.json')), false, 'the memory proposal wrote no file');
  assert.equal(existsSync(join(rig.dataDir, 'skills')), false, 'the skill proposal wrote no folder');

  rig.queue.push({ tool: PROPOSE_SKILL, args: SKILL_ARGS }, { content: 'Done.' });
  const second = await rig.turn('chat-review', { mode: 'manual' });
  const skillCard = rig.lastTool(second.frames, PROPOSE_SKILL);
  assert.equal(skillCard.state, 'done');
  assert.equal(skillCard.proposal.kind, 'skill');
  assert.equal(skillCard.proposal.name, 'Weekly review');
  assert.equal(skillCard.proposal.description, 'Summarises the week');
  assert.equal(skillCard.proposal.instructions, SKILL_ARGS.instructions);
  assert.match(skillCard.result, /Nothing was saved/);
  assert.equal(existsSync(join(rig.dataDir, 'skills')), false, 'the skill proposal still writes nothing');
  assert.equal(rig.runtime.pendingFor('chat-review').length, 0);

  rig.queue.push({ tool: PROPOSE_MEMORY, args: { text: 'Prefers short answers.' } }, { content: 'Done.' });
  const third = await rig.turn('chat-review', { mode: 'manual' });
  assert.equal(rig.lastTool(third.frames, PROPOSE_MEMORY).state, 'done');
  assert.equal(existsSync(join(rig.dataDir, 'memory.json')), false, 'even repeated suggestions write nothing');
});

test('own review: Plan allows proposals, the switch removes and returns them without a restart, and the prompt freezes per chat', async t => {
  const rig = makeRig(t, { toolsView: { reviewTurn: false } });
  rig.queue.push({ tool: PROPOSE_MEMORY, args: { text: 'Prefers short answers.' } }, { content: 'Done.' });
  const off = await rig.turn('chat-off', { mode: 'manual' });
  assert.equal(rig.requests[0].tools.includes(PROPOSE_MEMORY), false, 'review off: no propose tools');
  assert.equal(rig.requests[0].messages[0].content, baseSystemPrompt(rig.workspace));
  const refusedCard = rig.lastTool(off.frames, PROPOSE_MEMORY);
  assert.equal(refusedCard.state, 'error');
  assert.match(refusedCard.result, /not available/);
  assert.equal(existsSync(join(rig.dataDir, 'memory.json')), false);

  rig.toolsView.reviewTurn = true;
  rig.queue.push({ tool: PROPOSE_MEMORY, args: { text: 'Prefers short answers.' } }, { content: 'Done.' });
  const on = await rig.turn('chat-on', { mode: 'plan' });
  assert.ok(rig.requests.at(-2).tools.includes(PROPOSE_MEMORY));
  assert.ok(rig.requests.at(-2).messages[0].content.includes(TURN_REVIEW_PROMPT));
  const planCard = rig.lastTool(on.frames, PROPOSE_MEMORY);
  assert.equal(planCard.state, 'done', 'Plan allows the read-only proposal');
  assert.equal(planCard.proposal.kind, 'memory');
  assert.equal(on.frames.some(frame => frame.type === 'agent-tool' && frame.tool.state === 'proposed'), false);
  assert.equal(existsSync(join(rig.dataDir, 'memory.json')), false);

  rig.toolsView.reviewTurn = false;
  rig.queue.push({ tool: PROPOSE_MEMORY, args: { text: 'Prefers short answers.' } }, { content: 'Done.' });
  const offAgain = await rig.turn('chat-off-2', { mode: 'manual' });
  assert.equal(rig.requests.at(-2).tools.includes(PROPOSE_MEMORY), false, 'review off again: tools are gone');
  assert.equal(rig.requests.at(-2).tools.includes(PROPOSE_SKILL), false);
  assert.equal(rig.requests.at(-2).messages[0].content, baseSystemPrompt(rig.workspace));
  assert.equal(rig.lastTool(offAgain.frames, PROPOSE_MEMORY).state, 'error');
});

test('own review: saved notes reach the own prompt, and a scripted bridge turn shows the proposal card without writing', async t => {
  const worker = await startScriptedWorker({ chunkDelayMs: 2 });
  t.after(() => worker.close());
  const dataDir = tempDir(t);
  const project = join(dataDir, 'project');
  mkdirSync(project);
  writeMemoryFile(join(dataDir, 'memory.json'), MEMORY_NOTE);
  const bridge = createAgentBridge({
    dataDir,
    localInstances: () => [{ id: 'local-1', label: 'Scripted', modelId: 'scripted-model', baseUrl: worker.url, key: '', context: 32768 }],
    connections: () => [],
    env: envOwn(),
    tools: () => ({ reviewTurn: true }),
    skillsDir: () => null,
  });
  t.after(() => bridge.close());
  const frames = [];
  const result = await bridge.runTurn({
    chatId: 'chat-bridge-review',
    message: `SCRIPT:call ${PROPOSE_MEMORY} {"text":"Uses tabs."}`,
    workspacePath: project,
    mode: 'manual',
    onFrame: frame => frames.push(frame),
  });
  assert.equal(result.cancelled, undefined);
  assert.equal(result.error, undefined);
  assert.ok(worker.requests[0].toolNames.includes(PROPOSE_MEMORY));
  assert.ok(worker.requests[0].toolNames.includes(PROPOSE_SKILL));
  assert.ok(worker.requests[0].raw.includes(TURN_REVIEW_PROMPT));
  assert.ok(worker.requests[0].raw.includes(MEMORY_NOTE), 'remembered notes are in the own prompt');
  const doneCard = frames.filter(frame => frame.type === 'agent-tool' && frame.tool.name === PROPOSE_MEMORY && frame.tool.state === 'done').at(-1)?.tool;
  assert.ok(doneCard, 'a done proposal card was emitted');
  assert.equal(doneCard.scope, 'read');
  assert.deepEqual(doneCard.proposal, { kind: 'memory', text: 'Uses tabs.' });
  assert.match(doneCard.result, /Nothing was saved/);
  assert.equal(readFileSync(join(dataDir, 'memory.json'), 'utf8').includes('Uses tabs.'), false, 'the proposal was not saved');
  assert.equal(existsSync(join(dataDir, 'skills')), false, 'no skill folder exists');
});
