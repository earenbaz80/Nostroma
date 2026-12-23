/**
 * P3.2: measured context pressure for the own loop. Every model request emits the existing
 * `context` frame with the real prompt + reply size from the model's usage report. Pressure
 * never drops below the measured prompt size, and the turn guard stops before the window is
 * exhausted using those measured fields.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createOwnRuntime } from '../server/agent/own-loop.mjs';
import { measureOwnUsage } from '../server/agent/own-fit.mjs';
import { GUARD_NOTES } from '../server/agent/turn-guard.mjs';

const tempDir = t => {
  const dir = mkdtempSync(join(tmpdir(), 'nostroma-own-pressure-'));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* best effort */ } });
  return dir;
};
const localFor = (context, baseUrl = 'http://127.0.0.1:1/v1') => [
  { id: 'local-1', label: 'Measured', modelId: 'measured-model', baseUrl, key: '', context },
];

test('own pressure: usage reports give prompt and reply separately and context never falls below the prompt', () => {
  assert.deepEqual(measureOwnUsage({ prompt_tokens: 59000, completion_tokens: 1048, total_tokens: 60048 }), {
    prompt: 59000, completion: 1048, total: 60048, context: 60048,
  });
  assert.equal(measureOwnUsage({ prompt_tokens: 5000, completion_tokens: 100, total_tokens: 12 }).context, 5100,
    'a total below the prompt cannot pull pressure down');
  assert.equal(measureOwnUsage({ prompt_tokens: 5000 }).context, 5000);
  assert.equal(measureOwnUsage({ prompt_tokens: 5000, total_tokens: 50 }).context, 5000);
  assert.equal(measureOwnUsage({ inputTokens: 400, cacheReadTokens: 300, cacheWriteTokens: 100, outputTokens: 50 }).context, 850);
  assert.equal(measureOwnUsage({}), null);
  assert.equal(measureOwnUsage(null), null);
});

test('own runtime: a context frame follows every model request, including each tool round', async t => {
  const dir = tempDir(t);
  const project = join(dir, 'project');
  mkdirSync(project, { recursive: true });
  writeFileSync(join(project, 'note.txt'), 'measured file\n', 'utf8');
  const calls = [];
  const stream = async ({ onDelta }) => {
    calls.push(calls.length + 1);
    if (calls.length === 1) {
      return {
        content: '', finishReason: 'tool_calls', incompleteToolCalls: 0,
        toolCalls: [{ id: 'call-read-1', name: 'read', arguments: JSON.stringify({ file_path: 'note.txt' }) }],
        usage: { prompt_tokens: 15000, completion_tokens: 300, total_tokens: 15300 },
      };
    }
    onDelta('Done.');
    return {
      content: 'Done.', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [],
      usage: { prompt_tokens: 15800, completion_tokens: 20, total_tokens: 15820 },
    };
  };
  const runtime = createOwnRuntime({
    dataDir: join(dir, 'data'), localInstances: () => localFor(32768), stream,
  });
  t.after(() => runtime.close());

  const frames = [];
  const result = await runtime.runTurn({
    chatId: 'chat-pressure-rounds', message: 'read the note', workspacePath: project,
    onFrame: frame => frames.push(frame),
  });
  assert.equal(result.error, undefined);
  assert.equal(calls.length, 2, 'one tool round and one final answer');
  const contexts = frames.filter(frame => frame.type === 'context');
  assert.deepEqual(contexts, [
    { type: 'context', contextTokens: 15300, contextMax: 32768 },
    { type: 'context', contextTokens: 15820, contextMax: 32768 },
  ]);
  for (const frame of contexts) assert.ok(frame.contextTokens >= 15000, 'pressure stays at or above the measured prompt');

  const firstTool = frames.findIndex(frame => frame.type === 'agent-tool');
  const firstContext = frames.findIndex(frame => frame.type === 'context');
  const secondContext = frames.findIndex((frame, index) => index > firstContext && frame.type === 'context');
  const done = frames.findIndex(frame => frame.type === 'done');
  assert.ok(firstContext > 0 && firstContext < firstTool, 'the first context frame follows the first model request');
  assert.ok(secondContext > firstTool && secondContext < done, 'the second context frame follows the second model request');

  const lastDone = frames.at(-1);
  assert.equal(lastDone.type, 'done');
  assert.equal(lastDone.contextTokens, 15820);
  assert.equal(lastDone.tokensIn, 15000 + 15800);
  assert.equal(lastDone.tokensOut, 300 + 20);
});

test('own runtime: the pressure guard stops on measured prompt + reply before running more work', async t => {
  const project = tempDir(t);
  writeFileSync(join(project, 'note.txt'), 'never read by the model\n', 'utf8');
  let requests = 0;
  const stream = async () => {
    requests += 1;
    return {
      content: '', finishReason: 'tool_calls', incompleteToolCalls: 0,
      toolCalls: [{ id: 'call-read-hot', name: 'read', arguments: JSON.stringify({ file_path: 'note.txt' }) }],
      // 9000 prompt alone is 90%, but the 350 reply makes 9350 / 10000 = 93.5%. The reported
      // total is deliberately too small: pressure must never drop below the prompt + reply.
      usage: { prompt_tokens: 9000, completion_tokens: 350, total_tokens: 1 },
    };
  };
  const runtime = createOwnRuntime({
    dataDir: join(project, 'data'), localInstances: () => localFor(10000), stream,
  });
  t.after(() => runtime.close());

  const frames = [];
  const result = await runtime.runTurn({
    chatId: 'chat-pressure-hot', message: 'read the note', workspacePath: project,
    onFrame: frame => frames.push(frame),
  });
  assert.equal(result.error, undefined);
  assert.equal(requests, 1, 'no second model request is made after the guard fires');
  assert.equal(frames.filter(frame => frame.type === 'agent-tool').length, 0, 'the tool card never starts');
  const context = frames.find(frame => frame.type === 'context');
  assert.deepEqual(context, { type: 'context', contextTokens: 9350, contextMax: 10000 });
  const note = frames.filter(frame => frame.type === 'delta' && frame.key === GUARD_NOTES.context).at(-1);
  assert.ok(note, 'the plain out-of-room sentence is sent');
  assert.equal(note.noteReason, 'context');
  assert.equal(frames.filter(frame => frame.type === 'done').at(-1).finishReason, 'stop');
  assert.equal(frames.filter(frame => frame.type === 'done').at(-1).contextTokens, 9350);
});
