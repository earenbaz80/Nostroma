/**
 * P6.3: local-model tuning. Pure cases for argument repair, inline reasoning format, context
 * clamping, scripted stream cases for malformed and cut tool calls, and scripted recovery in the
 * own loop (a broken call returns an error and the next attempt succeeds; a cut call never runs).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { streamChat } from '../server/agent/own-model.mjs';
import { ThinkTagFilter, clampOutputTokens, repairToolArguments } from '../server/agent/own-local.mjs';
import { createOwnRuntime } from '../server/agent/own-loop.mjs';
import { createOwnTools } from '../server/agent/own-tools.mjs';
import { startScriptedWorker } from './helpers/scripted-worker.mjs';

const tempDir = (t, prefix = 'nostroma-own-local-') => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* best effort */ } });
  return dir;
};
const localTarget = baseUrl => ({ kind: 'local', name: 'Scripted', modelId: 'scripted-model', baseUrl, contextMax: 32768 });
const LOCAL = [{ id: 'local-1', label: 'Scripted', modelId: 'scripted-model', baseUrl: 'http://127.0.0.1:9/v1', key: '', context: 32768 }];

test('local repair: fenced prose, comments, raw newlines and trailing commas become one valid object', () => {
  const raw = 'Here is the call:\n```json\n{\n  // the file to read\n  "file_path": "src/a.js",\n  "note": "line one\nline two\tend", /* trailing */\n}\n```';
  const repaired = repairToolArguments(raw, { local: true });
  assert.equal(repaired.ok, true);
  assert.equal(repaired.repaired, true);
  assert.deepEqual(repaired.args, { file_path: 'src/a.js', note: 'line one\nline two\tend' });
  assert.deepEqual(JSON.parse(repaired.text), repaired.args);
  assert.ok(repaired.changes.includes('code-fence'));
  assert.ok(repaired.changes.includes('json-syntax'));
  // Strict JSON and non-local targets stay untouched.
  assert.equal(repairToolArguments('{"file_path":"a.js"}', { local: true }).repaired, false);
  assert.equal(repairToolArguments(raw, { local: false }).ok, false);
});

test('local repair: a missing closing brace is never invented, and strict JSON preserves strings', () => {
  assert.equal(repairToolArguments('{"file_path":"a.js","content":"half', { local: true }).ok, false);
  assert.equal(repairToolArguments('{"file_path":"a.js"', { local: true }).ok, false);
  assert.equal(repairToolArguments('not json at all', { local: true }).ok, false);
  const double = repairToolArguments(JSON.stringify('{"file_path":"b.js",}'), { local: true });
  assert.equal(double.ok, true);
  assert.deepEqual(double.args, { file_path: 'b.js' });
  const url = repairToolArguments('{"command":"curl http://example.com/a // keep the rest"}', { local: true });
  assert.equal(url.repaired, false);
  assert.equal(url.args.command, 'curl http://example.com/a // keep the rest');
});

test('local repair: Qwen XML tool markup left at the end of an argument is removed', () => {
  const raw = JSON.stringify({ file_path: 'test/stats.test.mjs\n</parameter>\nF0' });
  const repaired = repairToolArguments(raw, { local: true });
  assert.equal(repaired.ok, true);
  assert.equal(repaired.repaired, true);
  assert.deepEqual(repaired.args, { file_path: 'test/stats.test.mjs' });
  assert.ok(repaired.changes.includes('local-markup'));
  const legacy = repairToolArguments('{"file_path":"a.js","content":"x\\n</parameter>\\n', { local: true });
  assert.equal(legacy.ok, false, 'broken JSON is still broken');
  const nested = repairToolArguments(JSON.stringify({ questions: [{ question: 'Pick\n</parameter>\nF0', options: [{ label: 'A' }] }] }), { local: true });
  assert.equal(nested.repaired, true);
  assert.equal(nested.args.questions[0].question, 'Pick');
  const api = repairToolArguments(raw, { local: false });
  assert.equal(api.repaired, false);
  assert.equal(api.args.file_path, 'test/stats.test.mjs\n</parameter>\nF0');
});

test('local tools: common argument spellings map to the canonical schema names', () => {
  const calls = [];
  const registry = createOwnTools({
    definitions: [{
      name: 'write', group: 'files', description: 'Write.', parameters: {
        type: 'object',
        properties: {
          file_path: { type: 'string' }, content: { type: 'string' },
        },
        required: ['file_path', 'content'],
      },
      execute: async args => { calls.push(args); return { ok: true }; },
    }],
  });
  const prepared = registry.prepare('write', JSON.stringify({ filePath: 'a.txt', text: 'hello' }), {});
  assert.equal(prepared.ok, true);
  assert.deepEqual(prepared.args, { file_path: 'a.txt', content: 'hello' });
  assert.equal(calls.length, 0, 'prepare never runs the handler');
});

test('inline reasoning filter splits think tags across chunks and flushes an open block', () => {
  const filter = new ThinkTagFilter();
  const pieces = [];
  for (const chunk of ['Hi <thi', 'nk>plan ', 'more</thi', 'nk>Answer <', 'now']) pieces.push(...filter.push(chunk));
  pieces.push(...filter.flush());
  assert.equal(pieces.filter(piece => piece.type === 'reasoning').map(piece => piece.text).join(''), 'plan more');
  assert.equal(pieces.filter(piece => piece.type === 'content').map(piece => piece.text).join(''), 'Hi Answer <now');
  const open = new ThinkTagFilter();
  const openTag = `${String.fromCharCode(60)}think>`;
  assert.deepEqual(open.push(`${openTag}only thinking`), [{ type: 'reasoning', text: 'only thinking' }]);
  assert.deepEqual(open.flush(), []);
});

test('local model client: inline think tags, reasoning_details and Qwen markup are parsed; max_tokens is clamped', async t => {
  const bodies = [];
  let request = 0;
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    bodies.push(JSON.parse(raw));
    request += 1;
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const send = (delta, finish = null) => res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
    if (request === 1) {
      send({ content: 'Let me ' });
      send({ content: `${String.fromCharCode(60)}think>check the file`, reasoning_details: [] });
      send({ content: ' first.</think>' });
      send({ content: 'Reading now.' });
      send({ tool_calls: [{ index: 0, id: 'call_1', function: { name: ' read', arguments: '```json\n{"file_path":"a.txt\n</parameter>\nF0",}\n```' } }] });
      send({}, 'tool_calls');
      res.write(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } })}\n\n`);
    } else {
      send({ reasoning_content: 'Done reasoning.' });
      send({ content: 'Finished.' });
      send({}, 'stop');
    }
    res.end('data: [DONE]\n\n');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.closeAllConnections?.(); server.close(resolve); }));
  const baseUrl = `http://127.0.0.1:${server.address().port}/v1`;
  const deltas = [];
  const thoughts = [];
  const first = await streamChat({
    target: localTarget(baseUrl),
    messages: [{ role: 'user', content: 'read it' }],
    tools: [{ type: 'function', function: { name: 'read', parameters: { type: 'object', properties: { file_path: { type: 'string' } } } } }],
    maxTokens: 900,
    promptTokens: 500,
    onDelta: text => deltas.push(text),
    onReasoning: text => thoughts.push(text),
  });
  assert.equal(first.content, 'Let me Reading now.');
  assert.equal(deltas.join(''), first.content);
  assert.equal(first.reasoning, 'check the file first.');
  assert.equal(thoughts.join(''), 'check the file first.');
  assert.equal(first.finishReason, 'tool_calls');
  assert.equal(first.toolCalls.length, 1);
  assert.equal(first.toolCalls[0].name, 'read');
  assert.equal(first.repairedToolCalls, 1);
  assert.deepEqual(JSON.parse(first.toolCalls[0].arguments), { file_path: 'a.txt' });
  assert.equal(first.invalidToolCalls, 0);
  const expectedCap = clampOutputTokens({ window: 32768, promptTokens: 500, requested: 900 });
  assert.equal(bodies[0].max_tokens, expectedCap);
  assert.ok(bodies[0].max_tokens <= 900, 'the requested cap is kept when the window has room');

  const second = await streamChat({
    target: localTarget(baseUrl), messages: [{ role: 'user', content: 'again' }], maxTokens: 900,
  });
  assert.equal(second.reasoning, 'Done reasoning.');
  assert.equal(second.content, 'Finished.');

  // API targets keep their provider defaults and send no clamped max_tokens of their own.
  const api = await streamChat({
    target: { kind: 'api', modelId: 'api-model', baseUrl }, messages: [{ role: 'user', content: 'again' }],
  });
  assert.equal(api.content, 'Finished.');
  assert.equal(Object.hasOwn(bodies.at(-1), 'max_tokens'), false);
});

test('context clamp: default budget and remaining room bound max_tokens', () => {
  assert.equal(clampOutputTokens({ window: 32768, promptTokens: 1000 }), 9830);
  assert.equal(clampOutputTokens({ window: 65536, promptTokens: 1000 }), 19660);
  assert.equal(clampOutputTokens({ window: 32768, promptTokens: 25000, requested: 9830 }), 32768 - 25000 - 512);
  assert.equal(clampOutputTokens({ window: 1000, promptTokens: 990, requested: 4096 }), 1);
  assert.equal(clampOutputTokens({ window: 0, promptTokens: 10 }), null);
  assert.equal(clampOutputTokens({ window: 4096, promptTokens: 0, requested: 64 }), 64);
});

test('local stream scripted: a length-cut call stays incomplete even when its arguments look repairable', async t => {
  const worker = await startScriptedWorker({ chunkDelayMs: 1 });
  t.after(() => worker.close());
  const cut = await streamChat({
    target: localTarget(worker.url),
    messages: [{ role: 'user', content: 'SCRIPT:cutwrite big.txt' }],
  });
  assert.equal(cut.finishReason, 'length');
  assert.deepEqual(cut.toolCalls, []);
  assert.equal(cut.incompleteToolCalls, 1);
  assert.equal(cut.repairedToolCalls, 0);
});

test('local loop: malformed arguments are repaired before a tool runs; unrepairable ones go back as an error and the next attempt succeeds', async t => {
  const workspace = tempDir(t);
  const dataDir = tempDir(t);
  writeFileSync(join(workspace, 'note.txt'), 'hello\n', 'utf8');
  let calls = 0;
  const requests = [];
  const stream = async ({ messages }) => {
    requests.push(structuredClone(messages));
    calls += 1;
    if (calls === 1) {
      return {
        content: '', finishReason: 'tool_calls', incompleteToolCalls: 0,
        toolCalls: [
          { id: 'bad1', name: 'read', arguments: '{"file_path":' },
          { id: 'bad2', name: 'read', arguments: 'not json' },
        ],
      };
    }
    if (calls === 2) {
      return {
        content: '', finishReason: 'tool_calls', incompleteToolCalls: 0,
        toolCalls: [{ id: 'fix1', name: 'read', arguments: '```json\n{"filePath":"note.txt",}\n```' }],
      };
    }
    assert.ok(requests.at(-1).some(message => message.role === 'tool' && message.content.includes('read note.txt')));
    return { content: 'Recovered and read.', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] };
  };
  const runtime = createOwnRuntime({
    dataDir, localInstances: () => LOCAL, stream,
    toolDefinitions: [{
      name: 'read', group: 'files', description: 'Read.', parameters: {
        type: 'object', properties: { file_path: { type: 'string' } }, required: ['file_path'],
      },
      execute: async args => ({ ok: true, content: `read ${args.file_path}` }),
    }],
  });
  t.after(() => runtime.close());
  const frames = [];
  const result = await runtime.runTurn({ chatId: 'chat-local-repair', message: 'go', workspacePath: workspace, onFrame: frame => frames.push(frame) });
  assert.equal(result.error, undefined);
  assert.equal(frames.filter(frame => frame.type === 'error').length, 0);
  assert.equal(calls, 3);
  const firstErrors = requests[1].filter(message => message.role === 'tool').map(message => JSON.parse(message.content));
  assert.deepEqual(firstErrors.map(entry => entry.error.code), ['invalid_arguments', 'invalid_arguments']);
  const repairedAssistant = requests[2].findLast(message => message.role === 'assistant');
  assert.deepEqual(JSON.parse(repairedAssistant.tool_calls[0].function.arguments), { filePath: 'note.txt' });
  const card = frames.filter(frame => frame.type === 'agent-tool').at(-1);
  assert.equal(card.tool.state, 'done');
  assert.ok(card.tool.result.includes('read note.txt'));
});

test('local loop: a no-argument tool with empty arguments and a clamped request both work', async t => {
  const workspace = tempDir(t);
  const dataDir = tempDir(t);
  const requests = [];
  const stream = async ({ maxTokens, promptTokens, messages }) => {
    requests.push({ maxTokens, promptTokens, count: messages.length });
    if (requests.length === 1) {
      return {
        content: '', finishReason: 'tool_calls', incompleteToolCalls: 0,
        toolCalls: [{ id: 'empty1', name: 'ping', arguments: '' }],
      };
    }
    return { content: 'Pong.', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] };
  };
  const runtime = createOwnRuntime({
    dataDir,
    localInstances: () => [{ id: 'local-1', label: 'Scripted', modelId: 'scripted-model', baseUrl: 'http://127.0.0.1:9/v1', key: '', context: 4096 }],
    stream,
    toolDefinitions: [{
      name: 'ping', group: 'files', description: 'Ping.', parameters: { type: 'object', properties: {} },
      execute: async () => ({ ok: true, pong: true }),
    }],
  });
  t.after(() => runtime.close());
  const frames = [];
  const result = await runtime.runTurn({ chatId: 'chat-noargs', message: 'go', workspacePath: workspace, mode: 'bypass', onFrame: frame => frames.push(frame) });
  assert.equal(result.error, undefined);
  assert.equal(frames.filter(frame => frame.type === 'error').length, 0);
  assert.equal(requests.length, 2);
  assert.equal(requests[0].promptTokens, undefined, 'the first request has no measured prompt yet');
  const card = frames.filter(frame => frame.type === 'agent-tool').at(-1);
  assert.equal(card.tool.state, 'done');
  assert.ok(card.tool.result.includes('"pong":true'));
});
