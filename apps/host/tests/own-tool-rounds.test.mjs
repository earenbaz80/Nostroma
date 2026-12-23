/**
 * P1.5: tool rounds in the own loop. A scripted worker proves real file tools through the bridge;
 * injected models prove ordered parallel look-only calls, duplicate reuse, sequential changing
 * calls, malformed-call error results, the 64-round cap with one no-tools call, cut calls, and Stop
 * between phases.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAgentBridge } from '../server/agent/agent-bridge.mjs';
import { createOwnRuntime, MAX_TOOL_ROUNDS, MAX_CUT_RETRIES, TOOL_LIMIT_NOTE } from '../server/agent/own-loop.mjs';
import { streamChat } from '../server/agent/own-model.mjs';
import { startScriptedWorker } from './helpers/scripted-worker.mjs';

const tempDir = (t, prefix = 'nostroma-own-tools-') => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* best effort */ } });
  return dir;
};
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const envOwn = () => {
  const { NOSTROMA_AGENT: _ignored, ...env } = process.env;
  return { ...env, NOSTROMA_AGENT: 'own' };
};
const localScripted = worker => [{ id: 'local-1', label: 'Scripted', modelId: 'scripted-model', baseUrl: worker.url, key: '', context: 32768 }];
const LOCAL = [{ id: 'local-1', label: 'Scripted', modelId: 'scripted-model', baseUrl: 'http://127.0.0.1:9/v1', key: '', context: 32768 }];

const readDefinition = execute => ({
  name: 'read', group: 'files', description: 'Read one test file.',
  parameters: {
    type: 'object',
    properties: { file_path: { type: 'string' }, limit: { type: 'integer', minimum: 1 } },
    required: ['file_path'],
  },
  execute,
});

const writeDefinition = execute => ({
  name: 'write', group: 'files', description: 'Write one test file.',
  parameters: {
    type: 'object',
    properties: { file_path: { type: 'string' }, content: { type: 'string' } },
    required: ['file_path', 'content'],
  },
  execute,
});

function ownRuntime(t, { stream, definitions } = {}) {
  const dataDir = tempDir(t);
  const frames = [];
  const runtime = createOwnRuntime({
    dataDir,
    localInstances: () => LOCAL,
    ...(stream ? { stream } : {}),
    ...(definitions ? { toolDefinitions: definitions } : {}),
  });
  t.after(() => runtime.close());
  return { runtime, frames, dataDir };
}

test('tool rounds: real read and write tools continue the conversation through the bridge', async t => {
  const worker = await startScriptedWorker({ chunkDelayMs: 2 });
  t.after(() => worker.close());
  const dataDir = tempDir(t);
  const project = join(dataDir, 'project');
  mkdirSync(project);
  writeFileSync(join(project, 'note.txt'), 'hello tool\n', 'utf8');
  const bridge = createAgentBridge({
    dataDir,
    localInstances: () => localScripted(worker),
    connections: () => [],
    env: envOwn(),
    tools: () => ({ off: new Set(['shell']) }),
  });
  t.after(() => bridge.close());

  const frames = [];
  const result = await bridge.runTurn({
    chatId: 'chat-tools', message: 'SCRIPT:call read {"file_path":"note.txt"}', workspacePath: project,
    onFrame: frame => frames.push(frame),
  });
  assert.equal(result.cancelled, undefined);
  assert.equal(result.error, undefined);
  assert.equal(worker.requests.length, 2, 'the model is called again after the tool result');
  assert.deepEqual(worker.requests[0].toolNames, ['read', 'write', 'edit', 'glob', 'grep', 'web_search', 'web_fetch', 'todo_write', 'ask_user_question', 'present', 'skill', 'subagent', 'list_subagent_models', 'get_goal', 'create_goal', 'update_goal', 'job_list', 'job_output', 'job_kill'], 'the shell group is switched off in Settings');
  assert.equal(worker.requests[1].lastRole, 'tool');
  assert.ok(worker.requests[1].raw.includes('hello tool'), 'the result goes back to the model as a tool message');

  const cards = frames.filter(frame => frame.type === 'agent-tool');
  assert.equal(cards.length, 2);
  assert.equal(cards[0].tool.id, 'call_1');
  assert.equal(cards[0].tool.name, 'read');
  assert.equal(cards[0].tool.scope, 'read');
  assert.equal(cards[0].tool.state, 'running');
  assert.equal(cards[1].tool.state, 'done');
  assert.ok(cards[1].tool.result.includes('hello tool'));
  assert.equal(typeof cards[1].tool.durationMs, 'number');
  assert.match(frames.filter(frame => frame.type === 'delta').map(frame => frame.text).join(''), /Tool finished\./);
  const dones = frames.filter(frame => frame.type === 'done');
  assert.equal(dones.length, 1);
  assert.equal(dones[0].finishReason, 'stop');
  assert.ok(dones[0].tokensIn > 0 && dones[0].tokensOut > 0);

  const written = [];
  await bridge.runTurn({
    chatId: 'chat-tools', message: 'SCRIPT:call write {"file_path":"made.txt","content":"made by tool"}', workspacePath: project, mode: 'bypass',
    onFrame: frame => written.push(frame),
  });
  assert.equal(readFileSync(join(project, 'made.txt'), 'utf8'), 'made by tool');
  assert.equal(worker.requests.length, 4);
  assert.equal(worker.requests[3].lastRole, 'tool');
  assert.ok(worker.requests[3].raw.includes('made.txt'));
  assert.equal(written.filter(frame => frame.type === 'agent-tool' && frame.tool.state === 'done').length, 1);
  assert.equal(written.filter(frame => frame.type === 'done').length, 1);
});

test('tool rounds: duplicate look-only calls run once, concurrently, and keep call order', async t => {
  const handlerCalls = [];
  let active = 0;
  let maxActive = 0;
  const waitByFile = { 'slow.txt': 70, 'fast.txt': 5, 'c.txt': 30, 'd.txt': 30, 'e.txt': 30 };
  const definitions = [readDefinition(async args => {
    handlerCalls.push(args.file_path);
    active += 1;
    maxActive = Math.max(maxActive, active);
    await delay(waitByFile[args.file_path] ?? 5);
    active -= 1;
    return { ok: true, content: `file:${args.file_path}` };
  })];
  const requests = [];
  const stream = async ({ messages, tools, onDelta, onUsage }) => {
    requests.push({ messages, tools });
    if (requests.length === 1) {
      return {
        content: '', finishReason: 'tool_calls', incompleteToolCalls: 0,
        usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 },
        toolCalls: [
          { id: 'r1', name: 'read', arguments: JSON.stringify({ file_path: 'slow.txt' }) },
          { id: 'r2', name: 'read', arguments: JSON.stringify({ file_path: 'fast.txt' }) },
          { id: 'r3', name: 'read', arguments: JSON.stringify({ path: 'slow.txt' }) },
          { id: 'r4', name: 'read', arguments: JSON.stringify({ file_path: 'c.txt' }) },
          { id: 'r5', name: 'read', arguments: JSON.stringify({ file_path: 'd.txt' }) },
          { id: 'r6', name: 'read', arguments: JSON.stringify({ file_path: 'e.txt' }) },
        ],
      };
    }
    onUsage?.({ prompt_tokens: 150, completion_tokens: 5, total_tokens: 155 });
    onDelta?.('All done.');
    return {
      content: 'All done.', finishReason: 'stop', incompleteToolCalls: 0,
      usage: { prompt_tokens: 150, completion_tokens: 5, total_tokens: 155 }, toolCalls: [],
    };
  };
  const { runtime, frames, dataDir } = ownRuntime(t, { stream, definitions });
  const result = await runtime.runTurn({
    chatId: 'chat-parallel', message: 'go', workspacePath: dataDir,
    onFrame: frame => frames.push(frame),
  });
  assert.equal(result.cancelled, undefined);
  assert.equal(requests.length, 2);
  assert.equal(handlerCalls.length, 5, 'the duplicate call executes once');
  assert.equal(handlerCalls.filter(name => name === 'slow.txt').length, 1);
  assert.deepEqual(handlerCalls.slice().sort(), ['c.txt', 'd.txt', 'e.txt', 'fast.txt', 'slow.txt']);
  assert.ok(maxActive <= 4, `at most four look-only calls at once (saw ${maxActive})`);
  assert.ok(maxActive >= 2, `look-only calls run concurrently (saw ${maxActive})`);

  const second = requests[1].messages;
  const assistant = second.find(message => message.role === 'assistant');
  const toolMessages = second.filter(message => message.role === 'tool');
  assert.equal(assistant.tool_calls.length, 6);
  assert.equal(toolMessages.length, 6);
  assert.deepEqual(toolMessages.map(message => message.tool_call_id), ['r1', 'r2', 'r3', 'r4', 'r5', 'r6']);
  assert.deepEqual(
    toolMessages.map(message => JSON.parse(message.content).content),
    ['file:slow.txt', 'file:fast.txt', 'file:slow.txt', 'file:c.txt', 'file:d.txt', 'file:e.txt'],
    'results stay in original call order',
  );
  assert.equal(toolMessages[2].content, toolMessages[0].content, 'the duplicate reuses the first result');
  assert.equal(requests[1].tools.length, 1);
  assert.equal(requests[1].tools[0].function.name, 'read');

  const cards = frames.filter(frame => frame.type === 'agent-tool');
  assert.equal(cards.filter(frame => frame.tool.state === 'running').length, 6);
  assert.equal(cards.filter(frame => frame.tool.state === 'done').length, 6);
  const dones = frames.filter(frame => frame.type === 'done');
  assert.equal(dones.length, 1);
  assert.equal(dones[0].tokensIn, 250);
  assert.equal(dones[0].tokensOut, 15);
  assert.equal(dones[0].contextTokens, 155);
});

test('tool rounds: a changing call makes every call sequential in model order', async t => {
  let active = 0;
  let maxActive = 0;
  const order = [];
  const track = async name => {
    order.push(name);
    active += 1;
    maxActive = Math.max(maxActive, active);
    await delay(15);
    active -= 1;
    return { ok: true, name };
  };
  const definitions = [
    readDefinition(() => track('read')),
    writeDefinition(() => track('write')),
  ];
  const requests = [];
  const stream = async ({ messages }) => {
    requests.push(messages);
    if (requests.length === 1) {
      return {
        content: '', finishReason: 'tool_calls', incompleteToolCalls: 0,
        toolCalls: [
          { id: 's1', name: 'read', arguments: JSON.stringify({ file_path: 'a.txt' }) },
          { id: 's2', name: 'write', arguments: JSON.stringify({ file_path: 'b.txt', content: 'x' }) },
          { id: 's3', name: 'read', arguments: JSON.stringify({ file_path: 'c.txt' }) },
        ],
      };
    }
    return { content: 'Done.', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] };
  };
  const { runtime, frames, dataDir } = ownRuntime(t, { stream, definitions });
  await runtime.runTurn({ chatId: 'chat-sequence', message: 'go', workspacePath: dataDir, mode: 'bypass', onFrame: frame => frames.push(frame) });
  assert.equal(maxActive, 1, 'no changing call overlaps another call');
  assert.deepEqual(order, ['read', 'write', 'read']);
  const toolMessages = requests[1].filter(message => message.role === 'tool');
  assert.deepEqual(toolMessages.map(message => JSON.parse(message.content).name), ['read', 'write', 'read']);
  assert.equal(frames.filter(frame => frame.type === 'done').length, 1);
});

test('tool rounds: malformed and unknown calls return error results and never run', async t => {
  const executed = [];
  const definitions = [readDefinition(async args => { executed.push(args); return { ok: true, content: 'ok' }; })];
  const requests = [];
  const stream = async ({ messages, tools }) => {
    requests.push({ messages, tools });
    if (requests.length === 1) {
      return {
        content: '', finishReason: 'tool_calls', incompleteToolCalls: 0,
        toolCalls: [
          { id: 'm1', name: 'read', arguments: 'not json' },
          { id: 'm2', name: 'read', arguments: JSON.stringify({ limit: 4 }) },
          { id: 'm3', name: 'ghost', arguments: '{}' },
          { id: 'm4', name: 'read', arguments: JSON.stringify({ file_path: 'good.txt' }) },
        ],
      };
    }
    return { content: 'Recovered.', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] };
  };
  const { runtime, frames, dataDir } = ownRuntime(t, { stream, definitions });
  const result = await runtime.runTurn({ chatId: 'chat-malformed', message: 'go', workspacePath: dataDir, onFrame: frame => frames.push(frame) });
  assert.equal(result.cancelled, undefined);
  assert.equal(executed.length, 1, 'only the valid call runs');
  assert.equal(executed[0].file_path, 'good.txt');
  assert.equal(requests.length, 2);
  const toolMessages = requests[1].messages.filter(message => message.role === 'tool');
  assert.deepEqual(toolMessages.map(message => message.tool_call_id), ['m1', 'm2', 'm3', 'm4']);
  const errors = toolMessages.slice(0, 3).map(message => JSON.parse(message.content));
  assert.ok(errors.every(entry => entry.ok === false));
  assert.equal(errors[0].error.code, 'invalid_arguments');
  assert.equal(errors[1].error.code, 'invalid_arguments');
  assert.equal(errors[2].error.code, 'unknown_tool');
  assert.equal(JSON.parse(toolMessages[3].content).content, 'ok');
  assert.equal(requests[0].tools[0].function.name, 'read');
  const cards = frames.filter(frame => frame.type === 'agent-tool');
  assert.equal(cards.filter(frame => frame.tool.state === 'error').length, 3);
  assert.equal(cards.filter(frame => frame.tool.state === 'done').length, 1);
  assert.equal(frames.filter(frame => frame.type === 'done').length, 1);
});

test('tool rounds: the 64-round cap ends with one no-tools call and a short instruction', async t => {
  let executed = 0;
  const definitions = [readDefinition(async () => { executed += 1; return { ok: true, content: 'x' }; })];
  const requests = [];
  const stream = async ({ messages, tools }) => {
    requests.push({ messages, tools: tools ?? null });
    if (requests.length <= MAX_TOOL_ROUNDS) {
      return {
        content: '', finishReason: 'tool_calls', incompleteToolCalls: 0,
        toolCalls: [{ id: `cap${requests.length}`, name: 'read', arguments: JSON.stringify({ file_path: `file-${requests.length}.txt` }) }],
      };
    }
    return { content: 'Answer at limit.', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] };
  };
  const { runtime, frames, dataDir } = ownRuntime(t, { stream, definitions });
  await runtime.runTurn({ chatId: 'chat-cap', message: 'go', workspacePath: dataDir, onFrame: frame => frames.push(frame) });
  assert.equal(MAX_TOOL_ROUNDS, 64);
  assert.equal(requests.length, MAX_TOOL_ROUNDS + 1);
  assert.equal(executed, MAX_TOOL_ROUNDS);
  assert.ok(requests.slice(0, MAX_TOOL_ROUNDS).every(request => Array.isArray(request.tools) && request.tools.some(tool => tool.function.name === 'read')));
  assert.equal(requests.at(-1).tools, null, 'the grace call sends no tools');
  const lastMessages = requests.at(-1).messages;
  assert.equal(lastMessages.at(-1).role, 'user');
  assert.equal(lastMessages.at(-1).content, TOOL_LIMIT_NOTE);
  const dones = frames.filter(frame => frame.type === 'done');
  assert.equal(dones.length, 1);
  assert.equal(dones[0].finishReason, 'stop');
  assert.equal(frames.filter(frame => frame.type === 'agent-tool' && frame.tool.state === 'done').length, MAX_TOOL_ROUNDS);
});

test('tool rounds: a cut tool call is announced, retried twice with a nudge, never executes and ends on length', async t => {
  let executed = 0;
  const definitions = [readDefinition(async () => { executed += 1; return { ok: true }; })];
  const requests = [];
  const stream = async ({ messages }) => {
    requests.push(structuredClone(messages));
    return {
      content: 'Writing…', finishReason: 'length', incompleteToolCalls: 0,
      toolCalls: [{ id: 'cut1', name: 'read', arguments: '{"file_path":"a.txt"}' }],
    };
  };
  const { runtime, frames, dataDir } = ownRuntime(t, { stream, definitions });
  const result = await runtime.runTurn({ chatId: 'chat-cut', message: 'go', workspacePath: dataDir, onFrame: frame => frames.push(frame) });
  assert.equal(executed, 0, 'the cut call never runs');
  assert.equal(requests.length, MAX_CUT_RETRIES + 1, 'the cut reply and two nudged retries');
  assert.match(requests[1].at(-1).content, /cut off by the output limit/);
  assert.equal(result.finishReason, 'length');
  assert.equal(frames.filter(frame => frame.type === 'agent-tool').length, 0);
  assert.equal(frames.filter(frame => frame.type === 'error').length, 0);
  const notes = frames.filter(frame => frame.type === 'delta' && frame.noteReason === 'cut');
  assert.equal(notes.length, MAX_CUT_RETRIES + 1);
  assert.match(notes.at(-1).text, /Say “continue”/);
  const dones = frames.filter(frame => frame.type === 'done');
  assert.equal(dones.length, 1);
  assert.equal(dones[0].finishReason, 'length');
  assert.equal(dones[0].cut.calls[0].target, 'a.txt');
});

test('own model: only complete, parseable tool calls leave the client; length cuts are incomplete', async t => {
  const worker = await startScriptedWorker({ chunkDelayMs: 1 });
  t.after(() => worker.close());
  const target = { baseUrl: worker.url, modelId: 'scripted-model' };

  const complete = await streamChat({
    target, messages: [{ role: 'user', content: 'SCRIPT:call read {"file_path":"note.txt"}' }],
  });
  assert.equal(complete.finishReason, 'tool_calls');
  assert.equal(complete.incompleteToolCalls, 0);
  assert.equal(complete.toolCalls.length, 1);
  assert.equal(complete.toolCalls[0].name, 'read');
  assert.deepEqual(JSON.parse(complete.toolCalls[0].arguments), { file_path: 'note.txt' });

  const cut = await streamChat({
    target, messages: [{ role: 'user', content: 'SCRIPT:cutwrite big.txt' }],
  });
  assert.equal(cut.finishReason, 'length');
  assert.deepEqual(cut.toolCalls, []);
  assert.equal(cut.incompleteToolCalls, 1);
});

test('tool rounds: Stop between phases ends cancelled and never calls the model again', async t => {
  let startedResolve;
  const started = new Promise(resolve => { startedResolve = resolve; });
  const definitions = [readDefinition(async () => {
    startedResolve();
    await delay(30);
    return { ok: true, content: 'late' };
  })];
  let modelCalls = 0;
  const stream = async () => {
    modelCalls += 1;
    return {
      content: '', finishReason: 'tool_calls', incompleteToolCalls: 0,
      toolCalls: [{ id: 'stop1', name: 'read', arguments: '{"file_path":"a.txt"}' }],
    };
  };
  const { runtime, frames, dataDir } = ownRuntime(t, { stream, definitions });
  const running = runtime.runTurn({
    chatId: 'chat-stop-phases', message: 'go', workspacePath: dataDir,
    onFrame: frame => frames.push(frame),
  });
  await started;
  const stopped = await runtime.stop('chat-stop-phases');
  const result = await running;
  assert.equal(stopped.stopped, true);
  assert.deepEqual(result, { cancelled: true });
  assert.equal(modelCalls, 1, 'Stop between phases prevents the next model call');
  const dones = frames.filter(frame => frame.type === 'done');
  assert.equal(dones.length, 1);
  assert.equal(dones[0].finishReason, 'aborted');
  assert.equal(dones[0].cancelled, true);
  assert.equal(frames.filter(frame => frame.type === 'agent-tool' && frame.tool.state === 'running').length, 1);
});
