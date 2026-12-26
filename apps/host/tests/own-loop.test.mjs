/**
 * P1.1: the own runtime's first slice. It stores own session records, resolves OpenAI-compatible
 * routes, streams a text turn through the bridge facade with the frames the chat renders, and
 * lets Stop finish the turn with one cancelled done frame. The model is the scripted worker.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAgentBridge } from '../server/agent/agent-bridge.mjs';
import { createOwnSessions } from '../server/agent/own-sessions.mjs';
import { listOwnRoutes, resolveOwnRoute, streamChat } from '../server/agent/own-model.mjs';
import { createOwnRuntime, systemPrompt } from '../server/agent/own-loop.mjs';
import { startScriptedWorker } from './helpers/scripted-worker.mjs';

const envWithoutRuntime = (flag, extra = {}) => {
  const { NOSTROMA_AGENT: _ignored, ...env } = process.env;
  return { ...env, ...(flag === undefined ? {} : { NOSTROMA_AGENT: flag }), ...extra };
};
const tempDir = (t, prefix = 'nostroma-own-') => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* best effort */ } });
  return dir;
};
const localScripted = worker => [{ id: 'local-1', label: 'Scripted', modelId: 'scripted-model', baseUrl: worker.url, key: '', context: 32768 }];
const waitFor = async (check, ms = 4000) => {
  const until = Date.now() + ms;
  while (!check()) {
    if (Date.now() > until) throw new Error('condition was not met in time');
    await new Promise(resolve => setTimeout(resolve, 10));
  }
};

test('own sessions: records use the documented shape, persist atomically and can be forgotten', t => {
  const dir = tempDir(t);
  const sessions = createOwnSessions(dir);
  const chatDir = join(dir, 'project');
  const record = sessions.ensure('chat-1', chatDir);
  assert.equal(record.version, 1);
  assert.equal(record.runtime, 'own');
  assert.match(record.sessionId, /^[0-9a-f-]{36}$/);
  assert.equal(record.cwd, chatDir);
  assert.equal(record.createdAt, record.updatedAt);
  const file = join(dir, 'sessions.json');
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { 'chat-1': record });

  const other = join(dir, 'other');
  const moved = sessions.ensure('chat-1', other);
  assert.equal(moved.sessionId, record.sessionId, 'the session id is kept when the folder changes');
  assert.equal(moved.cwd, other);
  assert.equal(sessions.ensure('chat-1', other).sessionId, record.sessionId);
  assert.equal(sessions.has('chat-1'), true);
  assert.equal(sessions.get('nope'), null);
  assert.equal(sessions.forget('chat-1'), true);
  assert.equal(sessions.forget('chat-1'), false);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), {});
});

test('own model: routes list local, openai-chat and anthropic connections; unsupported protocols are refused plainly', () => {
  const local = [{ id: 'loc-1', label: 'Local One', modelId: 'llama', baseUrl: 'http://127.0.0.1:9999/v1', key: 'secret-local', context: 8192 }];
  const connections = [
    { id: 'conn-chat', name: 'Provider', protocol: 'openai-chat', baseUrl: 'https://api.example/v1', apiKey: 'secret-key', models: [{ id: 'gpt-x', name: 'GPT X', contextMax: 64000 }] },
    { id: 'conn-anth', name: 'Anthropic', protocol: 'anthropic', baseUrl: 'https://api.anthropic.com/v1', apiKey: 'k', models: [{ id: 'claude', name: 'Claude' }] },
    { id: 'conn-resp', name: 'Responses', protocol: 'openai-responses', baseUrl: 'https://api.example/v1', apiKey: 'r', models: [{ id: 'resp-model', name: 'Responses Model' }] },
  ];
  const routes = listOwnRoutes({ localInstances: local, connections });
  assert.deepEqual(routes.map(r => r.route).sort(), ['own-api-conn-anth', 'own-api-conn-chat', 'own-local']);
  assert.equal(routes.find(r => r.kind === 'local').contextWindow, 8192);
  assert.equal(routes.find(r => r.kind === 'api' && r.provider === 'openai-chat').contextWindow, 64000);
  assert.equal(routes.find(r => r.provider === 'anthropic').protocol, 'anthropic');

  const localTarget = resolveOwnRoute({ instanceId: 'loc-1' }, { localInstances: local, connections });
  assert.equal(localTarget.modelId, 'llama');
  assert.equal(localTarget.baseUrl, 'http://127.0.0.1:9999/v1');
  assert.equal(localTarget.apiKey, 'secret-local');
  assert.equal(resolveOwnRoute(null, { localInstances: local, connections }).instanceId, 'loc-1');

  const apiTarget = resolveOwnRoute({ connectionId: 'conn-chat', modelId: 'gpt-x' }, { localInstances: [], connections });
  assert.equal(apiTarget.modelId, 'gpt-x');
  assert.equal(apiTarget.contextMax, 64000);
  assert.equal(apiTarget.apiKey, 'secret-key');

  const anthTarget = resolveOwnRoute({ connectionId: 'conn-anth', modelId: 'claude' }, { localInstances: local, connections });
  assert.equal(anthTarget.protocol, 'anthropic');
  assert.equal(anthTarget.provider, 'anthropic');
  assert.equal(anthTarget.contextMax, 128000);
  assert.equal(anthTarget.apiKey, 'k');

  assert.throws(
    () => resolveOwnRoute({ connectionId: 'conn-resp', modelId: 'resp-model' }, { localInstances: local, connections }),
    err => err.code === 'own-route-unsupported' && /protocol/.test(err.message),
  );
  assert.throws(() => resolveOwnRoute({ instanceId: 'gone' }, { localInstances: local, connections }), err => err.code === 'model-unavailable');
  assert.throws(() => resolveOwnRoute(null, { localInstances: [], connections }), err => err.code === 'model-unavailable');
});

test('own model: streamChat parses SSE text, reasoning and usage, and turns HTTP failures into plain errors', async t => {
  const worker = await startScriptedWorker({ chunkDelayMs: 2 });
  t.after(() => worker.close());
  const deltas = [];
  const result = await streamChat({
    target: { baseUrl: worker.url, modelId: 'scripted-model', apiKey: 'sk-test-secret' },
    messages: [{ role: 'user', content: 'SCRIPT:hello' }],
    onDelta: text => deltas.push(text),
  });
  assert.equal(result.content, 'Hello from the scripted worker.');
  assert.equal(deltas.join(''), result.content);
  assert.equal(result.reasoning, 'Considering a greeting.');
  assert.equal(result.finishReason, 'stop');
  assert.deepEqual(result.usage, { prompt_tokens: 101, completion_tokens: 5, total_tokens: 106 });
  assert.equal(worker.requests[0].stream, true);
  assert.equal(worker.requests[0].authorization, 'present');

  const failing = createServer((req, res) => {
    res.writeHead(500, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: { message: 'model exploded' } }));
  });
  await new Promise(resolve => failing.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => failing.close(resolve)));
  await assert.rejects(
    () => streamChat({ target: { baseUrl: `http://127.0.0.1:${failing.address().port}/v1`, modelId: 'm' }, messages: [] }),
    err => err.code === 'own-model-http' && err.message.includes('HTTP 500') && err.message.includes('model exploded'),
  );
});

test('own model: Anthropic streams tool calls and text with explicit cache breakpoints', async t => {
  const requests = [];
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    requests.push({ url: req.url, headers: req.headers, body: JSON.parse(raw) });
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const send = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
    send('message_start', { message: { usage: { input_tokens: 20, cache_read_input_tokens: 80, cache_creation_input_tokens: 5, output_tokens: 1 } } });
    send('content_block_start', { index: 0, content_block: { type: 'thinking', thinking: '' } });
    send('content_block_delta', { index: 0, delta: { type: 'thinking_delta', thinking: 'Plan.' } });
    send('content_block_start', { index: 1, content_block: { type: 'text', text: '' } });
    send('content_block_delta', { index: 1, delta: { type: 'text_delta', text: 'Working.' } });
    send('content_block_start', { index: 2, content_block: { type: 'tool_use', id: 'toolu_1', name: 'read', input: {} } });
    send('content_block_delta', { index: 2, delta: { type: 'input_json_delta', partial_json: '{"file_path":' } });
    send('content_block_delta', { index: 2, delta: { type: 'input_json_delta', partial_json: '"src/a.js"}' } });
    send('message_delta', { delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 7 } });
    send('message_stop', {});
    res.end();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const deltas = [];
  const reasoning = [];
  const toolDeltas = [];
  const usage = [];
  const target = {
    baseUrl: `http://127.0.0.1:${server.address().port}/v1`, modelId: 'claude-test', protocol: 'anthropic', provider: 'anthropic', apiKey: 'sk-ant-test', contextMax: 128000,
  };
  const result = await streamChat({
    target,
    messages: [{ role: 'system', content: 'stable system' }, { role: 'user', content: 'read it' }],
    tools: [{ type: 'function', function: { name: 'read', description: 'Read', parameters: { type: 'object', properties: { file_path: { type: 'string' } } } } }],
    maxTokens: 2048,
    onDelta: text => deltas.push(text),
    onReasoning: text => reasoning.push(text),
    onUsage: value => usage.push(value),
    onToolCallDelta: piece => toolDeltas.push(piece),
  });
  assert.equal(requests[0].url, '/v1/messages');
  assert.equal(requests[0].headers['x-api-key'], 'sk-ant-test');
  assert.equal(requests[0].headers['anthropic-version'], '2023-06-01');
  assert.equal(requests[0].body.system[0].cache_control.type, 'ephemeral');
  assert.equal(requests[0].body.tools[0].cache_control.type, 'ephemeral');
  assert.equal(requests[0].body.max_tokens, 2048);
  assert.equal(result.content, 'Working.');
  assert.equal(deltas.join(''), 'Working.');
  assert.equal(result.reasoning, 'Plan.');
  assert.equal(reasoning.join(''), 'Plan.');
  assert.equal(result.finishReason, 'tool_calls');
  assert.deepEqual(result.toolCalls, [{ id: 'toolu_1', name: 'read', arguments: '{"file_path":"src/a.js"}' }]);
  assert.equal(result.incompleteToolCalls, 0);
  assert.ok(toolDeltas.length >= 2);
  assert.equal(result.usage.input_tokens, 20);
  assert.equal(result.usage.output_tokens, 7);
  assert.equal(result.usage.cache_read_input_tokens, 80);
  assert.ok(usage.length >= 1);
});

test('own model: Anthropic HTTP failures stay plain and unnamed tool calls are incomplete', async t => {
  const failing = createServer((req, res) => {
    res.writeHead(500, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: { message: 'anthropic exploded' } }));
  });
  await new Promise(resolve => failing.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => failing.close(resolve)));
  await assert.rejects(
    () => streamChat({
      target: { baseUrl: `http://127.0.0.1:${failing.address().port}/v1`, modelId: 'claude-test', protocol: 'anthropic', provider: 'anthropic' },
      messages: [{ role: 'user', content: 'hi' }],
    }),
    err => err.code === 'own-model-http' && err.message.includes('HTTP 500') && err.message.includes('anthropic exploded'),
  );

  const malformed = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write(`data: ${JSON.stringify({ type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'toolu_bad', name: '', input: {} } })}\n\n`);
    res.write(`data: ${JSON.stringify({ type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 1 } })}\n\n`);
    res.end();
  });
  await new Promise(resolve => malformed.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => malformed.close(resolve)));
  const result = await streamChat({
    target: { baseUrl: `http://127.0.0.1:${malformed.address().port}/v1`, modelId: 'claude-test', protocol: 'anthropic', provider: 'anthropic' },
    messages: [{ role: 'user', content: 'hi' }],
  });
  assert.deepEqual(result.toolCalls, []);
  assert.equal(result.incompleteToolCalls, 1);
});

test('own runtime: an Anthropic connection runs a tool round and the final answer through the loop', async t => {
  const dir = tempDir(t);
  const project = join(dir, 'project');
  mkdirSync(project, { recursive: true });
  writeFileSync(join(project, 'note.txt'), 'note from disk\n', 'utf8');
  const requests = [];
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    requests.push(JSON.parse(raw));
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const send = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
    send('message_start', { message: { usage: { input_tokens: 30, output_tokens: 1 } } });
    if (requests.length === 1) {
      send('content_block_start', { index: 0, content_block: { type: 'tool_use', id: 'toolu_read', name: 'read', input: {} } });
      send('content_block_delta', { index: 0, delta: { type: 'input_json_delta', partial_json: '{"file_path":"note.txt"}' } });
      send('message_delta', { delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 5 } });
    } else {
      send('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
      send('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'Read note.txt.' } });
      send('message_delta', { delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 4 } });
    }
    send('message_stop', {});
    res.end();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const connection = {
    id: 'conn-anth', name: 'Anthropic', protocol: 'anthropic', baseUrl: `http://127.0.0.1:${server.address().port}/v1`, apiKey: 'k',
    models: [{ id: 'claude-test', name: 'Claude Test', contextMax: 128000 }],
  };
  const runtime = createOwnRuntime({
    dataDir: join(dir, 'data'), localInstances: () => [], connections: () => [connection], log: () => {},
  });
  t.after(() => runtime.close());
  const frames = [];
  const result = await runtime.runTurn({
    chatId: 'chat-anth', message: 'read note.txt', workspacePath: project, mode: 'bypass',
    choice: { connectionId: 'conn-anth', modelId: 'claude-test' }, onFrame: frame => frames.push(frame),
  });
  assert.equal(result.error, undefined);
  assert.equal(requests.length, 2);
  assert.equal(requests[1].messages.at(-1).role, 'user', 'the tool result is sent back in a user message');
  assert.equal(requests[1].messages.at(-1).content[0].type, 'tool_result');
  assert.equal(requests[1].messages.at(-1).content[0].tool_use_id, 'toolu_read');
  assert.match(requests[1].messages.at(-1).content[0].content, /note from disk/);
  const card = frames.filter(frame => frame.type === 'agent-tool' && frame.tool.name === 'read').at(-1);
  assert.equal(card.tool.state, 'done');
  assert.ok(frames.some(frame => frame.type === 'delta' && frame.text.includes('Read note.txt.')));
  assert.equal(frames.filter(frame => frame.type === 'done').length, 1);
});

test('own runtime: a text turn streams queued/start/delta/done through the bridge and records the session', async t => {
  const dir = tempDir(t);
  const project = join(dir, 'project');
  mkdirSync(project, { recursive: true });
  const dataDir = join(dir, 'data');
  const worker = await startScriptedWorker({ chunkDelayMs: 2 });
  const turns = [];
  const bridge = createAgentBridge({
    dataDir,
    localInstances: () => localScripted(worker),
    connections: () => [],
    env: envWithoutRuntime('own'),
    onTurn: (chatId, state, at) => turns.push({ chatId, state, at }),
  });
  t.after(async () => { await bridge.close().catch(() => {}); await worker.close(); });

  const status = bridge.status();
  assert.equal(status.selectedRuntime, 'own');
  assert.equal(status.state, 'ready');
  assert.equal(status.routes.length, 1);
  assert.equal(status.routes[0].route, 'own-local');
  assert.equal(status.activeTurns, 0);

  const frames = [];
  const result = await bridge.runTurn({
    chatId: 'chat-text',
    message: 'SCRIPT:echo hello own',
    workspacePath: project,
    history: [
      { role: 'user', content: 'earlier question' },
      { role: 'assistant', content: 'earlier answer' },
      { role: 'tool', content: 'secret tool output' },
      { role: 'system', content: 'host injected instruction' },
    ],
    onFrame: frame => frames.push(frame),
  });
  assert.equal(result.error, undefined);
  assert.deepEqual(frames.map(f => f.type), ['queued', 'start', 'delta', 'context', 'done']);
  const context = frames.find(f => f.type === 'context');
  assert.equal(context.contextTokens, 105);
  assert.equal(context.contextMax, 32768);

  const start = frames.find(f => f.type === 'start');
  assert.equal(start.agent, true);
  assert.equal(start.model, 'Scripted');
  assert.equal(start.contextMax, 32768);
  assert.equal(start.mode, 'manual');
  assert.equal(start.requestId, frames[0].requestId);
  assert.match(start.sessionId, /^[0-9a-f-]{36}$/);
  assert.equal(frames.filter(f => f.type === 'delta').map(f => f.text).join(''), 'hello own');

  const done = frames.find(f => f.type === 'done');
  assert.equal(done.finishReason, 'stop');
  assert.equal(done.usageSource, 'reported');
  assert.equal(done.model, 'Scripted');
  assert.equal(done.contextMax, 32768);
  assert.equal(done.tokensIn, 104);
  assert.equal(done.tokensOut, 1);
  assert.equal(done.contextTokens, 105);
  assert.equal(typeof done.durationMs, 'number');
  assert.equal(typeof done.tps, 'number');
  assert.equal(typeof done.ttftMs, 'number');

  assert.equal(worker.requests.length, 1);
  const body = JSON.parse(worker.requests[0].raw);
  assert.equal(worker.requests[0].stream, true);
  assert.equal(body.model, 'scripted-model');
  assert.equal(body.stream, true);
  assert.deepEqual(body.stream_options, { include_usage: true });
  assert.equal(body.messages[0].role, 'system');
  assert.equal(body.messages[0].content, systemPrompt(project));
  assert.deepEqual(body.messages.slice(1), [
    { role: 'user', content: 'earlier question' },
    { role: 'assistant', content: 'earlier answer' },
    { role: 'user', content: 'SCRIPT:echo hello own' },
  ]);
  assert.equal(worker.requests[0].raw.includes('secret tool output'), false, 'tool history never reaches the model');
  assert.equal(worker.requests[0].raw.includes('host injected instruction'), false, 'system history is not accepted from the host');

  const sessionsFile = join(dataDir, 'agent', 'own', 'sessions.json');
  const saved = JSON.parse(readFileSync(sessionsFile, 'utf8'));
  assert.deepEqual(Object.keys(saved), ['chat-text']);
  assert.equal(saved['chat-text'].version, 1);
  assert.equal(saved['chat-text'].runtime, 'own');
  assert.equal(saved['chat-text'].sessionId, start.sessionId);
  assert.equal(saved['chat-text'].cwd, project);
  assert.equal(bridge.sessionOf('chat-text'), start.sessionId);
  assert.equal(bridge.workingFolder('chat-text'), project);
  assert.deepEqual(turns.map(t => [t.chatId, t.state]), [['chat-text', 'running'], ['chat-text', 'ended']]);
  assert.equal(typeof turns[0].at, 'number');
  assert.equal(bridge.status().activeTurns, 0);

  // A second turn keeps the session and sends the same stable system prompt.
  const secondFrames = [];
  const second = await bridge.runTurn({ chatId: 'chat-text', message: 'SCRIPT:echo second own', workspacePath: project, onFrame: frame => secondFrames.push(frame) });
  assert.equal(second.error, undefined);
  assert.equal(secondFrames.find(f => f.type === 'start').sessionId, start.sessionId);
  assert.equal(worker.requests.length, 2);
  assert.equal(JSON.parse(worker.requests[1].raw).messages[0].content, body.messages[0].content, 'the system prompt is byte-stable across turns');
  assert.equal(JSON.parse(readFileSync(sessionsFile, 'utf8'))['chat-text'].sessionId, start.sessionId);

  bridge.forget('chat-text');
  assert.equal(JSON.parse(readFileSync(sessionsFile, 'utf8'))['chat-text'], undefined);
  assert.equal(bridge.sessionOf('chat-text'), null);
  assert.equal(bridge.workingFolder('chat-text'), null);
});

test('own runtime: Stop aborts the model stream and emits one cancelled done frame', async t => {
  const dir = tempDir(t);
  const worker = await startScriptedWorker({ chunkDelayMs: 20 });
  const bridge = createAgentBridge({
    dataDir: join(dir, 'data'),
    localInstances: () => localScripted(worker),
    connections: () => [],
    env: envWithoutRuntime('own'),
  });
  t.after(async () => { await bridge.close().catch(() => {}); await worker.close(); });

  const frames = [];
  const running = bridge.runTurn({
    chatId: 'chat-stop', message: 'SCRIPT:slow 200', workspacePath: dir,
    onFrame: frame => frames.push(frame),
  });
  await waitFor(() => frames.some(f => f.type === 'delta'));
  assert.equal(bridge.isRunning('chat-stop'), true);
  const live = bridge.turnOf('chat-stop');
  assert.equal(live.chatId, 'chat-stop');
  assert.equal(live.mode, 'manual');

  const stopped = await bridge.stop('chat-stop', { waitMs: 5000 });
  assert.equal(stopped.stopped, true);
  assert.equal(stopped.ended, 'aborted');
  const result = await running;
  assert.equal(result.cancelled, true);
  const dones = frames.filter(f => f.type === 'done');
  assert.equal(dones.length, 1);
  assert.equal(dones[0].finishReason, 'aborted');
  assert.equal(dones[0].cancelled, true);
  assert.equal(frames.some(f => f.type === 'error'), false);
  assert.equal(bridge.isRunning('chat-stop'), false);
  assert.equal(bridge.turnOf('chat-stop'), null);
});

test('runtime selection: an existing own record selects own even when NOSTROMA_AGENT is unset', async t => {
  const dir = tempDir(t);
  const project = join(dir, 'project');
  mkdirSync(project, { recursive: true });
  const dataDir = join(dir, 'data');
  const store = createOwnSessions(join(dataDir, 'agent', 'own'));
  const record = store.ensure('own-old', project);
  const worker = await startScriptedWorker({ chunkDelayMs: 2 });
  const bridge = createAgentBridge({
    dataDir,
    localInstances: () => localScripted(worker),
    connections: () => [],
    env: envWithoutRuntime(undefined),
  });
  t.after(async () => { await bridge.close().catch(() => {}); await worker.close(); });

  const frames = [];
  const result = await bridge.runTurn({ chatId: 'own-old', message: 'SCRIPT:echo selected own', workspacePath: project, onFrame: frame => frames.push(frame) });
  assert.equal(result.error, undefined);
  assert.equal(frames.filter(f => f.type === 'delta').map(f => f.text).join(''), 'selected own');
  assert.equal(frames.find(f => f.type === 'start').sessionId, record.sessionId);
  assert.equal(worker.requests.length, 1, 'the model call went to the own runtime');
  assert.equal(JSON.parse(readFileSync(store.file, 'utf8'))['own-old'].sessionId, record.sessionId);
  assert.equal(bridge.sessionOf('own-old'), record.sessionId);
  assert.equal(bridge.workingFolder('own-old'), project);
});

test('runtime selection: when both stores have a record the Harness wins and the conflict is logged', async t => {
  const dir = tempDir(t);
  const ownFolder = join(dir, 'own-folder');
  const harnessFolder = join(dir, 'harness-folder');
  mkdirSync(ownFolder, { recursive: true });
  mkdirSync(harnessFolder, { recursive: true });
  const dataDir = join(dir, 'data');
  createOwnSessions(join(dataDir, 'agent', 'own')).ensure('both', ownFolder);
  mkdirSync(join(dataDir, 'agent'), { recursive: true });
  writeFileSync(join(dataDir, 'agent', 'sessions.json'), JSON.stringify({
    both: { sessionId: 'harness-session', cwd: harnessFolder, createdAt: new Date().toISOString() },
  }));
  const harness = join(dir, 'harness');
  mkdirSync(join(harness, 'lib'), { recursive: true });
  writeFileSync(join(harness, 'lib', 'bin.js'), '');

  let ownCalls = 0;
  const ownRuntime = {
    status: () => { ownCalls += 1; return { state: 'idle', routes: [] }; },
    runTurn: async () => { ownCalls += 1; return { runtime: 'own' }; },
  };
  const logs = [];
  const bridge = createAgentBridge({
    dataDir,
    localInstances: () => [],
    connections: () => [],
    env: envWithoutRuntime('own', { NOSTROMA_HARNESS_DIR: harness }),
    ownRuntime,
    log: line => logs.push(line),
  });
  t.after(() => bridge.close().catch(() => {}));

  await assert.rejects(
    () => bridge.runTurn({ chatId: 'both', message: 'hello', workspacePath: harnessFolder, onFrame: () => {} }),
    err => err instanceof Error && err.code === 'model-unavailable',
  );
  assert.equal(ownCalls, 0, 'the own runtime is not called for a conflicted chat');
  assert.equal(logs.filter(line => /Harness record wins/.test(line)).length, 1);
  assert.equal(bridge.sessionOf('both'), 'harness-session');
  assert.equal(bridge.workingFolder('both'), harnessFolder);
  assert.equal(bridge._debug().rt, null);

  await assert.rejects(
    () => bridge.runTurn({ chatId: 'both', message: 'hello again', workspacePath: harnessFolder, onFrame: () => {} }),
    err => err instanceof Error && err.code === 'model-unavailable',
  );
  assert.equal(logs.filter(line => /Harness record wins/.test(line)).length, 1, 'the conflict is logged once per chat');
});

test('own runtime modules do not import the Harness runtime module', () => {
  const dir = join(import.meta.dirname, '..', 'server', 'agent');
  const ownFiles = readdirSync(dir).filter(name => /^own-.*\.mjs$/.test(name) || name === 'gate-policy.mjs');
  assert.ok(ownFiles.includes('own-loop.mjs'), 'found the own runtime files');
  for (const file of ownFiles) {
    const source = readFileSync(join(dir, file), 'utf8');
    assert.doesNotMatch(source, /harness-runtime\.mjs/, `${file} must not import the Harness runtime`);
  }
});
