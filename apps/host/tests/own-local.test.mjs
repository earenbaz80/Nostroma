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
import { LocalMarkupFilter, RunawayGuard, ThinkTagFilter, clampOutputTokens, countLocalMarkup, findRepeatedTail, repairToolArguments } from '../server/agent/own-local.mjs';
import { CYCLE_STEER_TEXT, LOOP_NUDGE_TEXT, MAX_LOOP_RETRIES, REPEAT_STEER_TEXT, createOwnRuntime } from '../server/agent/own-loop.mjs';
import { createOwnTools } from '../server/agent/own-tools.mjs';
import { startScriptedWorker } from './helpers/scripted-worker.mjs';

const tempDir = (t, prefix = 'nostroma-own-local-') => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* best effort */ } });
  return dir;
};
const localTarget = baseUrl => ({ kind: 'local', name: 'Scripted', modelId: 'scripted-model', baseUrl, contextMax: 32768 });
const LOCAL = [{ id: 'local-1', label: 'Scripted', modelId: 'scripted-model', baseUrl: 'http://127.0.0.1:9/v1', key: '', context: 32768 }];
const simpleTool = (name, group, properties = {}) => ({
  name, group, description: name, parameters: { type: 'object', properties },
  execute: async () => ({ ok: true, output: name }),
});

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

test('local repair: a normal local call missing only closing brackets is completed without closing half-written text', () => {
  const read = repairToolArguments('{"file_path":"src/money.js"', { local: true, complete: true });
  assert.equal(read.ok, true);
  assert.deepEqual(read.args, { file_path: 'src/money.js' });
  assert.ok(read.changes.includes('closing-brackets'));
  assert.equal(repairToolArguments('{"file_path":"src/money.js"', { local: true }).ok, false, 'completion stays opt-in for normal replies');
  const nested = repairToolArguments('{"questions":[{"question":"Pick"', { local: true, complete: true });
  assert.equal(nested.ok, true);
  assert.deepEqual(nested.args, { questions: [{ question: 'Pick' }] });
  assert.equal(repairToolArguments('{"file_path":"a.js","content":"half', { local: true, complete: true }).ok, false, 'an open string is never closed');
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
  const leading = repairToolArguments(JSON.stringify({ file_path: '<parameter=file_path>\ntest/cart.test.mjs' }), { local: true });
  assert.deepEqual(leading.args, { file_path: 'test/cart.test.mjs' });
  const repeated = repairToolArguments(JSON.stringify({ file_path: 'test/cart.test.mjs\n</parameter>\n<parameter=file_path>\ntest/cart.test.mjs' }), { local: true });
  assert.deepEqual(repeated.args, { file_path: 'test/cart.test.mjs' });
  const tagsOnly = repairToolArguments(JSON.stringify({ file_path: '</function>\n</function>\n</tool_call>' }), { local: true });
  assert.deepEqual(tagsOnly.args, { file_path: '' }, 'a value made only of closing tags is emptied, not kept');
  const legacy = repairToolArguments('{"file_path":"a.js","content":"x\\n</parameter>\\n', { local: true });
  assert.equal(legacy.ok, false, 'broken JSON is still broken');
  const nested = repairToolArguments(JSON.stringify({ questions: [{ question: 'Pick\n</parameter>\nF0', options: [{ label: 'A' }] }] }), { local: true });
  assert.equal(nested.repaired, true);
  assert.equal(nested.args.questions[0].question, 'Pick');
  const api = repairToolArguments(raw, { local: false });
  assert.equal(api.repaired, false);
  assert.equal(api.args.file_path, 'test/stats.test.mjs\n</parameter>\nF0');
});

test('local repair: Qwen parameter tags embedded in one argument are split into their own keys', () => {
  const raw = JSON.stringify({
    file_path: 'src/cart.js\n</parameter>\n>\n<parameter=old_string>\n  return price * quantity + (quantity > 0 ? 1 : 0);\n}\n\nexport function cartTotal({ items, discountRate = 0) {\n  const subtotal = items.reduce((sum, item) => sum + lineTotal(item), 0);\n  return subtotal - discountRate;\n}',
    new_string: '  return price * quantity;\n}\n\nexport function cartTotal(items, discountRate = 0) {\n  const subtotal = items.reduce((sum, item) => sum + lineTotal(item), 0);\n  return subtotal - (subtotal * discountRate;\n}',
  });
  const repaired = repairToolArguments(raw, { local: true });
  assert.equal(repaired.ok, true);
  assert.equal(repaired.repaired, true);
  assert.equal(repaired.args.file_path, 'src/cart.js');
  assert.match(repaired.args.old_string, /^ {2}return price \* quantity/);
  assert.match(repaired.args.old_string, /export function cartTotal\(\{ items/);
  assert.match(repaired.args.new_string, /discountRate/);
  assert.ok(repaired.changes.includes('local-markup'));
  const existing = repairToolArguments(JSON.stringify({ file_path: 'a.js\n</parameter>\n<parameter=file_path>\na.js' }), { local: true });
  assert.deepEqual(existing.args, { file_path: 'a.js' }, 'an existing non-empty key is not overwritten');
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
  const stray = new ThinkTagFilter();
  const strayText = [...stray.push('Hello </think> world'), ...stray.flush()].filter(piece => piece.type === 'content').map(piece => piece.text).join('');
  assert.equal(strayText, 'Hello  world', 'a stray closing tag never reaches the answer');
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

test('local markup filter: drifted Qwen tags with = are removed and counted', () => {
  const filter = new LocalMarkupFilter();
  const part = filter.push('Explorando <=tool_calls> {"name":"read"} </=tool> <=/tool>');
  const tail = filter.flush();
  assert.equal(part.text + tail.text, 'Explorando  {"name":"read"}  ');
  assert.equal(part.markers + tail.markers, 3);
  assert.equal(countLocalMarkup('<=tool_calls> <=function_calls> <=invoke name="read"> <=parameter name="file_path">x</=parameter>'), 5);
});

test('local markup filter: repeated Qwen tags are removed across chunks, plain HTML stays', () => {
  const filter = new LocalMarkupFilter();
  const seen = [];
  let markers = 0;
  for (const chunk of ['Hi <di', 'v>ok</div> ', '</fun', 'ction> ', '<parameter=path>', 'x.txt</parameter>', ' </function>']) {
    const part = filter.push(chunk);
    seen.push(part.text);
    markers += part.markers;
  }
  const tail = filter.flush();
  seen.push(tail.text);
  markers += tail.markers;
  assert.equal(seen.join(''), 'Hi <div>ok</div>  x.txt ');
  assert.equal(markers, 4);

  const guard = new RunawayGuard();
  assert.equal(guard.push('normal text'), null);
  assert.equal(guard.push('</function> </function>', 2), null);
  assert.equal(guard.push('</function>', 1), null);
  assert.equal(guard.markers, 3);
  assert.equal(guard.push('more', 1)?.markers, 4, 'the limit trips on the fourth marker');

  const repeat = new RunawayGuard();
  assert.equal(repeat.push('normal answer text'), null);
  assert.equal(repeat.push('▁'.repeat(40))?.kind, 'repeat');
  assert.equal(findRepeatedTail('hello world '.repeat(4)), null);
  assert.deepEqual(findRepeatedTail('abc '.repeat(10))?.kind, 'block');
  assert.equal(findRepeatedTail('a'.repeat(40))?.kind, 'char');
  const drifting = 'Now let me check the project. Now let me see the project folder. Now let me inspect the project. Now let me look at the project. Now let me view the project. Now let me list the project.';
  assert.equal(findRepeatedTail(drifting)?.kind, 'ngram');
  assert.equal(findRepeatedTail(drifting)?.sample, 'now let me');
  const varied = new RunawayGuard();
  assert.equal(varied.push('The project has three files and a test. '), null);
  assert.equal(varied.push(drifting)?.kind, 'repeat');

  const calls = new RunawayGuard();
  const call = (name, args) => ({ name, arguments: JSON.stringify(args) });
  assert.equal(calls.observeToolCalls([call('read', { file_path: 'a.txt' }), call('read', { file_path: 'b.txt' })]), null);
  assert.equal(calls.observeToolCalls([call('todo_write', { todos: [] }), call('todo_write', { todos: [] }), call('todo_write', { todos: [] })])?.kind, 'calls');
  const tooMany = new RunawayGuard();
  const many = Array.from({ length: 12 }, (_, i) => call('read', { file_path: `f${i}.txt` }));
  assert.equal(tooMany.observeToolCalls(many)?.kind, 'calls');
});

test('local stream: a reply that repeats raw tool markup is cancelled early and flagged as runaway', async t => {
  let served = 0;
  const server = createServer(async (req, res) => {
    for await (const _chunk of req) { /* drain */ }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const send = (content) => { served += 1; res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content } }] })}\n\n`); };
    send('Let me check. ');
    for (let i = 0; i < 40; i += 1) send('</function> ');
    res.end('data: [DONE]\n\n');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.closeAllConnections?.(); server.close(resolve); }));
  const deltas = [];
  const result = await streamChat({
    target: localTarget(`http://127.0.0.1:${server.address().port}/v1`),
    messages: [{ role: 'user', content: 'go' }],
    onDelta: text => deltas.push(text),
  });
  assert.ok(result.runaway, 'the runaway flag is returned');
  assert.ok(result.runaway.markers >= 4);
  assert.equal(result.toolCalls.length, 0);
  assert.equal(result.incompleteToolCalls, 0);
  assert.ok(deltas.join('').startsWith('Let me check.'));
  assert.equal(deltas.join('').includes('</function>'), false, 'raw tags never reach visible content');
});

test('local stream: a plain text reply that repeats a pattern is cancelled early and flagged as runaway', async t => {
  const server = createServer(async (req, res) => {
    for await (const _chunk of req) { /* drain */ }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const send = content => res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content } }] })}\n\n`);
    send('Let me check. ');
    for (let i = 0; i < 80; i += 1) send('A2B2C2D2E2F2');
    res.end('data: [DONE]\n\n');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.closeAllConnections?.(); server.close(resolve); }));
  const deltas = [];
  const result = await streamChat({
    target: localTarget(`http://127.0.0.1:${server.address().port}/v1`),
    messages: [{ role: 'user', content: 'go' }],
    onDelta: text => deltas.push(text),
  });
  assert.ok(result.runaway, 'the runaway flag is returned');
  assert.equal(result.runaway.kind, 'repeat');
  assert.equal(result.runaway.repeat.kind, 'block');
  assert.equal(result.toolCalls.length, 0);
  assert.ok(deltas.join('').length < 300, 'the repeated tail is cut early');
});

test('local stream: a second tool-call block that reuses index 0 stays two separate calls', async t => {
  const server = createServer(async (req, res) => {
    for await (const _chunk of req) { /* drain */ }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const send = delta => res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta }] })}\n\n`);
    send({ tool_calls: [{ index: 0, id: 'call_a', type: 'function', function: { name: 'read', arguments: '{"file_path":"a.js"}' } }] });
    send({ tool_calls: [{ index: 0, id: 'call_b', type: 'function', function: { name: 'read', arguments: '{"file_path":"b.js"}' } }] });
    res.end('data: [DONE]\n\n');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.closeAllConnections?.(); server.close(resolve); }));
  const result = await streamChat({
    target: localTarget(`http://127.0.0.1:${server.address().port}/v1`),
    messages: [{ role: 'user', content: 'go' }],
  });
  assert.equal(result.toolCalls.length, 2);
  assert.deepEqual(result.toolCalls.map(call => [call.id, call.name, call.arguments]), [
    ['call_a', 'read', '{"file_path":"a.js"}'],
    ['call_b', 'read', '{"file_path":"b.js"}'],
  ]);
});

test('local loop: a runaway reply is discarded, retried with a nudge, and the next attempt succeeds', async t => {
  const workspace = tempDir(t);
  const dataDir = tempDir(t);
  const requests = [];
  const tuning = [];
  let calls = 0;
  const stream = async ({ messages, onDelta, temperature, thinking }) => {
    requests.push(structuredClone(messages));
    tuning.push({ temperature, thinking });
    calls += 1;
    if (calls === 1) {
      return { content: 'Let me check. ', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [], runaway: { markers: 4, chars: 100 } };
    }
    if (calls === 2) {
      return {
        content: '', finishReason: 'tool_calls', incompleteToolCalls: 0,
        toolCalls: [{ id: 'write1', name: 'write', arguments: JSON.stringify({ file_path: 'note.txt', content: 'fixed' }) }],
      };
    }
    onDelta?.('Fixed and checked.');
    return { content: 'Fixed and checked.', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] };
  };
  const runtime = createOwnRuntime({
    dataDir, localInstances: () => LOCAL, stream,
    toolDefinitions: [{
      name: 'write', group: 'files', description: 'Write.', parameters: {
        type: 'object', properties: { file_path: { type: 'string' }, content: { type: 'string' } }, required: ['file_path', 'content'],
      },
      execute: async args => ({ ok: true, path: args.file_path }),
    }],
  });
  t.after(() => runtime.close());
  const frames = [];
  const result = await runtime.runTurn({ chatId: 'chat-runaway', message: 'fix it', workspacePath: workspace, mode: 'bypass', onFrame: frame => frames.push(frame) });
  assert.equal(result.error, undefined);
  assert.equal(frames.filter(frame => frame.type === 'error').length, 0);
  assert.equal(calls, 3);
  assert.equal(tuning[0].temperature, 0, 'local replies use deterministic sampling');
  assert.equal(tuning[1].temperature, 0);
  assert.equal(tuning[1].thinking, 'Off', 'loop retries turn reasoning off');
  assert.equal(requests[1].at(-1).role, 'user');
  assert.equal(requests[1].at(-1).content, LOOP_NUDGE_TEXT);
  assert.equal(requests[1].some(message => message.role === 'assistant' && String(message.content).includes('</function>')), false, 'garbage never goes back into the prompt');
  assert.equal(frames.filter(frame => frame.type === 'agent-tool' && frame.tool.state === 'done').length, 1);
  assert.match(frames.filter(frame => frame.type === 'delta' && !frame.own).map(frame => frame.text).join(''), /Fixed and checked\./);
});

test('local loop: a valid tool round resets the loop retry budget for the next model round', async t => {
  const workspace = tempDir(t);
  const dataDir = tempDir(t);
  let calls = 0;
  const stream = async ({ onDelta }) => {
    calls += 1;
    if (calls <= 3 || calls === 5) {
      return { content: '', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [], runaway: { markers: 0, chars: 50, kind: 'repeat' } };
    }
    if (calls === 4) {
      return {
        content: '', finishReason: 'tool_calls', incompleteToolCalls: 0,
        toolCalls: [{ id: 'write1', name: 'write', arguments: JSON.stringify({ file_path: 'note.txt', content: 'fixed' }) }],
      };
    }
    onDelta?.('Fixed and checked.');
    return { content: 'Fixed and checked.', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] };
  };
  const runtime = createOwnRuntime({
    dataDir, localInstances: () => LOCAL, stream,
    toolDefinitions: [{
      name: 'write', group: 'files', description: 'Write.', parameters: {
        type: 'object', properties: { file_path: { type: 'string' }, content: { type: 'string' } }, required: ['file_path', 'content'],
      },
      execute: async args => ({ ok: true, path: args.file_path }),
    }],
  });
  t.after(() => runtime.close());
  const result = await runtime.runTurn({ chatId: 'chat-runaway-reset', message: 'fix it', workspacePath: workspace, mode: 'bypass' });
  assert.equal(result.error, undefined);
  assert.equal(calls, 6, 'the second failing round gets its own retries after the valid tool round');
});

test('local loop: after a loop the retry narrows to file tools and keeps them', async t => {
  const workspace = tempDir(t);
  const dataDir = tempDir(t);
  const offered = [];
  let calls = 0;
  const stream = async ({ tools, onDelta }) => {
    calls += 1;
    offered.push((tools ?? []).map(tool => tool.function.name));
    if (calls === 1) {
      return { content: '', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [], runaway: { markers: 0, chars: 50, kind: 'repeat' } };
    }
    if (calls === 2) {
      return {
        content: '', finishReason: 'tool_calls', incompleteToolCalls: 0,
        toolCalls: [{ id: 'read1', name: 'read', arguments: JSON.stringify({ file_path: 'note.txt' }) }],
      };
    }
    onDelta?.('Done.');
    return { content: 'Done.', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] };
  };
  const runtime = createOwnRuntime({
    dataDir, localInstances: () => LOCAL, stream,
    toolDefinitions: [
      simpleTool('read', 'files', { file_path: { type: 'string' } }),
      simpleTool('write', 'files', { file_path: { type: 'string' }, content: { type: 'string' } }),
      simpleTool('edit', 'files', { file_path: { type: 'string' }, old_string: { type: 'string' }, new_string: { type: 'string' } }),
      simpleTool('web_search', 'search', { query: { type: 'string' } }),
      simpleTool('pwsh', 'shell', { command: { type: 'string' } }),
    ],
  });
  t.after(() => runtime.close());
  const result = await runtime.runTurn({ chatId: 'chat-recovery-files', message: 'fix it', workspacePath: workspace, mode: 'bypass' });
  assert.equal(result.error, undefined);
  assert.equal(calls, 3);
  assert.deepEqual(offered[0].sort(), ['edit', 'pwsh', 'read', 'web_search', 'write']);
  assert.deepEqual(offered[1].sort(), ['edit', 'read', 'write'], 'the retry offers only file tools');
  assert.deepEqual(offered[2].sort(), ['edit', 'read', 'write'], 'the narrowed set stays after a valid tool round');
});

test('local loop: raw tool markup without a tool call is retried', async t => {
  const workspace = tempDir(t);
  const dataDir = tempDir(t);
  const requests = [];
  let calls = 0;
  const stream = async ({ messages, onDelta }) => {
    calls += 1;
    requests.push(structuredClone(messages));
    if (calls === 1) {
      return { content: 'x {"name":"read"}', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [], markupMarkers: 3 };
    }
    onDelta?.('Listo.');
    return { content: 'Listo.', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] };
  };
  const runtime = createOwnRuntime({ dataDir, localInstances: () => LOCAL, stream });
  t.after(() => runtime.close());
  const result = await runtime.runTurn({ chatId: 'chat-markup-only', message: 'go', workspacePath: workspace, mode: 'bypass' });
  assert.equal(result.error, undefined);
  assert.equal(calls, 2);
  assert.equal(requests[1].at(-1).content, LOOP_NUDGE_TEXT);
});

test('local loop: recovery texts keep changes to files the task needs', () => {
  for (const text of [LOOP_NUDGE_TEXT, REPEAT_STEER_TEXT, CYCLE_STEER_TEXT]) {
    assert.doesNotMatch(text, /make the change now|fix the files now/i);
    assert.match(text, /only files|Only change a file/i);
    assert.match(text, /do not create new files|never create or edit a file just to make progress/i);
  }
});

test('local loop: a model that keeps looping stops after the retry cap with a plain error', async t => {
  const workspace = tempDir(t);
  const dataDir = tempDir(t);
  let calls = 0;
  const stream = async () => {
    calls += 1;
    return { content: '', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [], runaway: { markers: 4, chars: 80 } };
  };
  const runtime = createOwnRuntime({ dataDir, localInstances: () => LOCAL, stream });
  t.after(() => runtime.close());
  const frames = [];
  const result = await runtime.runTurn({ chatId: 'chat-runaway-cap', message: 'go', workspacePath: workspace, onFrame: frame => frames.push(frame) });
  assert.equal(calls, MAX_LOOP_RETRIES + 1);
  assert.match(result.error, /kept looping/);
  const errors = frames.filter(frame => frame.type === 'error');
  assert.equal(errors.length, 1);
  assert.equal(errors[0].code, 'model-loop');
});

test('local loop: a complete local reply missing only the closing argument brace is repaired before the tool runs', async t => {
  const workspace = tempDir(t);
  const dataDir = tempDir(t);
  const seen = [];
  const requests = [];
  const stream = async ({ messages }) => {
    requests.push(structuredClone(messages));
    if (requests.length === 1) {
      return {
        content: '', finishReason: 'tool_calls', incompleteToolCalls: 0,
        toolCalls: [{ id: 'edit1', name: 'edit', arguments: '{"file_path":"note.txt","old_string":"a","new_string":"b"' }],
      };
    }
    return { content: 'Done.', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] };
  };
  const runtime = createOwnRuntime({
    dataDir, localInstances: () => LOCAL, stream,
    toolDefinitions: [{
      name: 'edit', group: 'files', description: 'Edit.', parameters: {
        type: 'object', properties: { file_path: { type: 'string' }, old_string: { type: 'string' }, new_string: { type: 'string' } },
        required: ['file_path', 'old_string', 'new_string'],
      },
      execute: async args => { seen.push(args); return { ok: true }; },
    }],
  });
  t.after(() => runtime.close());
  const result = await runtime.runTurn({ chatId: 'chat-complete-edit', message: 'go', workspacePath: workspace, mode: 'bypass' });
  assert.equal(result.error, undefined);
  assert.deepEqual(seen, [{ file_path: 'note.txt', old_string: 'a', new_string: 'b' }]);
  const assistant = requests[1].findLast(message => message.role === 'assistant');
  assert.deepEqual(JSON.parse(assistant.tool_calls[0].function.arguments), { file_path: 'note.txt', old_string: 'a', new_string: 'b' });
});
