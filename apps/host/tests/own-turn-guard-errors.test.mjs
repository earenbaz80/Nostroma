/**
 * P2.3: turn guard, retries and plain failure mapping for the own loop. Scripted worker cases
 * prove failed-search/context/empty stops and guard sentences; injected streams and HTTP servers
 * prove transient retries with backoff and permanent failures that keep details under plain text.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createOwnRuntime, MAX_MODEL_RETRIES, classifyModelError, retryDelayMs } from '../server/agent/own-loop.mjs';
import { RETRY_BASE_MS } from '../server/agent/own-errors.mjs';
import { GUARD_NOTES } from '../server/agent/turn-guard.mjs';
import { FIT_TEXT } from '../server/agent/context-fit.mjs';
import { OwnModelError } from '../server/agent/own-model.mjs';
import { startScriptedWorker } from './helpers/scripted-worker.mjs';

const tempDir = (t, prefix = 'nostroma-own-guard-') => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* best effort */ } });
  return dir;
};
const localFor = (context, url = 'http://127.0.0.1:9/v1') => [{ id: 'local-1', label: 'Scripted', modelId: 'scripted-model', baseUrl: url, key: '', context }];
const LIMITED = 'Web search is limited right now. Try again in a minute, or add a search key (Exa, Perplexity or DeepSeek) in Settings → Tools → Web search. Do not retry this search';
const webSearch = {
  name: 'web_search', group: 'search', description: 'Search the web.',
  parameters: { type: 'object', properties: { queries: { type: 'array', items: { type: 'string' } } }, required: ['queries'] },
  execute: async () => ({ ok: false, error: { code: 'WEB_RATE_LIMITED', message: LIMITED } }),
};
const readTool = {
  name: 'read', group: 'files', description: 'Read one test file.',
  parameters: { type: 'object', properties: { file_path: { type: 'string' } }, required: ['file_path'] },
  execute: async () => ({ ok: true, content: 'ok' }),
};

test('own errors: context, credentials and bad requests are permanent with plain words; busy, server and network failures retry', () => {
  const contextRaw = '400: {"error":{"message":"request exceeds the context window: prompt leaves no room to answer"}}';
  const context = classifyModelError(new Error(contextRaw));
  assert.equal(context.message, FIT_TEXT.full);
  assert.equal(context.code, 'CONTEXT_WINDOW_EXCEEDED');
  assert.equal(context.retryable, false);
  assert.ok(context.details.includes('request exceeds the context window'));

  const auth = classifyModelError(Object.assign(new Error('The model request failed (HTTP 401). bad key'), { status: 401, code: 'own-model-http', details: 'bad key' }));
  assert.equal(auth.message, 'The model rejected the credentials. Check the connection in Settings.');
  assert.equal(auth.retryable, false);
  assert.ok(auth.details.includes('bad key'));

  const bad = classifyModelError(Object.assign(new Error('The model request failed (HTTP 400). bad setting'), { status: 400, code: 'own-model-http', details: 'bad setting' }));
  assert.equal(bad.retryable, false);
  assert.doesNotMatch(bad.message, /HTTP 400|bad setting/);
  assert.match(bad.message, /rejected this request/);
  assert.ok(bad.details.includes('bad setting'));

  const busy = classifyModelError(Object.assign(new Error('The model request failed (HTTP 429). slow down'), { status: 429, code: 'own-model-http', retryAfterMs: 500 }));
  assert.equal(busy.retryable, true);
  assert.doesNotMatch(busy.message, /HTTP 429|slow down/);
  assert.ok(busy.details.includes('slow down'));

  const server = classifyModelError(Object.assign(new Error('The model request failed (HTTP 503). busy'), { status: 503, code: 'own-model-http' }));
  assert.equal(server.retryable, true);
  assert.equal(server.status, 503);

  const down = classifyModelError(new OwnModelError('The model server could not be reached. Check that the model is loaded and try again.', 'own-model-unreachable', 'fetch failed'));
  assert.equal(down.retryable, true);
  assert.equal(down.message, 'The model server could not be reached. Check that the model is loaded and try again.');
  assert.ok(down.details.includes('fetch failed'));
  assert.equal(classifyModelError(Object.assign(new Error('busy'), { status: 429, retryAfterMs: 1000 })).retryable, true);

  assert.equal(retryDelayMs(1), RETRY_BASE_MS);
  assert.equal(retryDelayMs(2), RETRY_BASE_MS * 2);
  assert.equal(retryDelayMs(3), RETRY_BASE_MS * 4);
  assert.equal(retryDelayMs(1, busy), 500, 'Retry-After wins when it is larger');
  assert.equal(retryDelayMs(2, { retryAfterMs: 500 }), 500);
  assert.equal(retryDelayMs(1, { retryAfterMs: 0 }, 0), 0);
});

test('own retry: transient failures retry with backoff and the successful answer finishes', async t => {
  const dataDir = tempDir(t);
  const logs = [];
  const delays = [];
  const frames = [];
  let calls = 0;
  const stream = async ({ onDelta }) => {
    calls += 1;
    if (calls <= 2) {
      throw Object.assign(new Error(`The model request failed (HTTP 503). overload ${calls}`), {
        status: 503, code: 'own-model-http', details: `overload ${calls}`,
      });
    }
    onDelta('Recovered.');
    return { content: 'Recovered.', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] };
  };
  const runtime = createOwnRuntime({
    dataDir, localInstances: () => localFor(32768), stream, log: line => logs.push(line),
    sleep: async ms => { delays.push(ms); },
  });
  t.after(() => runtime.close());
  const result = await runtime.runTurn({ chatId: 'chat-retry', message: 'go', workspacePath: dataDir, onFrame: frame => frames.push(frame) });
  assert.equal(result.error, undefined);
  assert.equal(calls, 3, 'two transient failures then the successful try');
  assert.deepEqual(delays, [RETRY_BASE_MS, RETRY_BASE_MS * 2], 'exponential backoff between tries');
  assert.ok(logs.some(line => /retry 1\/2 in 100 ms/.test(line)));
  assert.ok(logs.some(line => /retry 2\/2 in 200 ms/.test(line)));
  assert.equal(frames.filter(frame => frame.type === 'error').length, 0);
  assert.equal(frames.filter(frame => frame.type === 'done').length, 1);
  assert.equal(frames.filter(frame => frame.type === 'done')[0].finishReason, 'stop');
  assert.match(frames.filter(frame => frame.type === 'delta').map(frame => frame.text).join(''), /Recovered\./);
});

test('own retry: a real HTTP 503 response retries and then streams the answer; permanent 400 keeps details and does not retry', async t => {
  const dataDir = tempDir(t);
  let statusCalls = 0;
  const flaky = createServer((req, res) => {
    statusCalls += 1;
    if (statusCalls === 1) {
      res.writeHead(503, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'engine is busy loading' } }));
      return;
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const chunk = delta => res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: null }] })}\n\n`);
    chunk({ role: 'assistant', content: 'Back again.' });
    res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\n`);
    res.write(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 10, completion_tokens: 3, total_tokens: 13 } })}\n\n`);
    res.write('data: [DONE]\n\n');
    res.end();
  });
  await new Promise(resolve => flaky.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => flaky.close(resolve)));
  const delays = [];
  const runtime = createOwnRuntime({
    dataDir, localInstances: () => localFor(32768, `http://127.0.0.1:${flaky.address().port}/v1`),
    sleep: async ms => { delays.push(ms); },
  });
  t.after(() => runtime.close());
  const frames = [];
  await runtime.runTurn({ chatId: 'chat-http-retry', message: 'go', workspacePath: dataDir, onFrame: frame => frames.push(frame) });
  assert.equal(statusCalls, 2);
  assert.deepEqual(delays, [RETRY_BASE_MS]);
  assert.equal(frames.filter(frame => frame.type === 'error').length, 0);
  assert.equal(frames.filter(frame => frame.type === 'done').length, 1);
  assert.match(frames.filter(frame => frame.type === 'delta').map(frame => frame.text).join(''), /Back again\./);

  const permanentData = tempDir(t);
  let permanentCalls = 0;
  const frames2 = [];
  const delays2 = [];
  const permanent = createOwnRuntime({
    dataDir: permanentData, localInstances: () => localFor(32768),
    stream: async () => {
      permanentCalls += 1;
      throw Object.assign(new Error('The model request failed (HTTP 400). bad model setting'), {
        status: 400, code: 'own-model-http', details: 'bad model setting',
      });
    },
    sleep: async ms => { delays2.push(ms); },
  });
  t.after(() => permanent.close());
  const result = await permanent.runTurn({ chatId: 'chat-400', message: 'go', workspacePath: permanentData, onFrame: frame => frames2.push(frame) });
  assert.equal(permanentCalls, 1, 'a permanent error is never retried');
  assert.equal(delays2.length, 0);
  const errors = frames2.filter(frame => frame.type === 'error');
  assert.equal(errors.length, 1);
  assert.doesNotMatch(errors[0].message, /bad model setting|HTTP 400/);
  assert.match(errors[0].message, /rejected this request/);
  assert.match(errors[0].details, /bad model setting/);
  assert.equal(errors[0].code, 'own-model-http');
  assert.equal(result.error, errors[0].message);
  assert.equal(frames2.filter(frame => frame.type === 'done').length, 0);
});

test('own retry: a permanent failure that persists after retries ends with one plain error and details', async t => {
  const dataDir = tempDir(t);
  const frames = [];
  const delays = [];
  let calls = 0;
  const runtime = createOwnRuntime({
    dataDir, localInstances: () => localFor(32768),
    stream: async () => {
      calls += 1;
      throw Object.assign(new Error('The model request failed (HTTP 503). engine exploded in detail'), {
        status: 503, code: 'own-model-http', details: 'engine exploded in detail',
      });
    },
    sleep: async ms => { delays.push(ms); },
  });
  t.after(() => runtime.close());
  const result = await runtime.runTurn({ chatId: 'chat-exhaust', message: 'go', workspacePath: dataDir, onFrame: frame => frames.push(frame) });
  assert.equal(calls, MAX_MODEL_RETRIES + 1);
  assert.deepEqual(delays, [RETRY_BASE_MS, RETRY_BASE_MS * 2]);
  const errors = frames.filter(frame => frame.type === 'error');
  assert.equal(errors.length, 1);
  assert.doesNotMatch(errors[0].message, /engine exploded|HTTP 503/);
  assert.match(errors[0].message, /model server had a problem/);
  assert.match(errors[0].details, /engine exploded in detail/);
  assert.equal(errors[0].code, 'own-model-http');
  assert.equal(result.error, errors[0].message);
  assert.equal(frames.filter(frame => frame.type === 'done').length, 0);
});

test('own retry: a context overflow keeps the plain fit sentence with the engine text in details', async t => {
  const dataDir = tempDir(t);
  const frames = [];
  const raw = '400: {"error":{"message":"request exceeds the context window: prompt (40000 tokens) leaves no room to answer in the context (32768)"}}';
  const runtime = createOwnRuntime({
    dataDir, localInstances: () => localFor(32768),
    stream: async () => { throw Object.assign(new Error(raw), { status: 400, code: 'own-model-http', details: raw }); },
  });
  t.after(() => runtime.close());
  await runtime.runTurn({ chatId: 'chat-context-error', message: 'go', workspacePath: dataDir, onFrame: frame => frames.push(frame) });
  const errors = frames.filter(frame => frame.type === 'error');
  assert.equal(errors.length, 1);
  assert.equal(errors[0].message, FIT_TEXT.full);
  assert.equal(errors[0].code, 'CONTEXT_WINDOW_EXCEEDED');
  assert.match(errors[0].details, /request exceeds the context window/);
});

test('own guard: three failed searches stop the turn with the same searches-failed sentence', async t => {
  const worker = await startScriptedWorker({ chunkDelayMs: 2 });
  t.after(() => worker.close());
  const dataDir = tempDir(t);
  const logs = [];
  const frames = [];
  const runtime = createOwnRuntime({
    dataDir, localInstances: () => localFor(32768, worker.url), toolDefinitions: [webSearch],
    log: line => logs.push(line),
  });
  t.after(() => runtime.close());
  const result = await runtime.runTurn({
    chatId: 'chat-searches', message: 'SCRIPT:searchloop', workspacePath: dataDir, mode: 'bypass',
    onFrame: frame => frames.push(frame),
  });
  assert.equal(result.error, undefined);
  assert.equal(frames.filter(frame => frame.type === 'error').length, 0);
  const done = frames.filter(frame => frame.type === 'done').at(-1);
  assert.equal(done.finishReason, 'stop');
  assert.equal(done.cancelled, undefined);
  const note = frames.filter(frame => frame.type === 'delta' && frame.noteReason === 'search-failed').at(-1)
    ?? frames.filter(frame => frame.type === 'delta' && frame.key === GUARD_NOTES['searches-failed']).at(-1);
  assert.ok(note, 'the guard note was sent');
  assert.equal(note.key, GUARD_NOTES['searches-failed']);
  assert.equal(note.noteReason, 'searches-failed');
  assert.match(note.text, /Web search is limited right now/);
  const cards = frames.filter(frame => frame.type === 'agent-tool' && frame.tool.name === 'web_search' && ['done', 'error'].includes(frame.tool.state));
  assert.equal(cards.length, 3, 'three failed searches in a row stopped the loop');
  assert.equal(worker.requests.length, 3, 'the model was not asked again after the third failure');
  assert.ok(logs.some(line => /turn guard: searches-failed/.test(line)));
});

test('own guard: a plan turn that rewrites its numbered plan four times stops with the rewrites sentence', async t => {
  const dataDir = tempDir(t);
  const frames = [];
  const logs = [];
  let rounds = 0;
  let executed = 0;
  const stream = async ({ onDelta }) => {
    rounds += 1;
    const plan = `## Plan\n\n1. Step one\n2. Step two\n3. Step three\n\n`;
    onDelta(plan);
    return {
      content: plan, finishReason: 'tool_calls', incompleteToolCalls: 0,
      toolCalls: [{ id: `r${rounds}`, name: 'read', arguments: JSON.stringify({ file_path: `file-${rounds}.txt` }) }],
    };
  };
  const definitions = [{ ...readTool, execute: async () => { executed += 1; return { ok: true, content: 'ok' }; } }];
  const runtime = createOwnRuntime({
    dataDir, localInstances: () => localFor(32768), stream, toolDefinitions: definitions,
    log: line => logs.push(line),
  });
  t.after(() => runtime.close());
  await runtime.runTurn({
    chatId: 'chat-plan-loop', message: 'go', workspacePath: dataDir, mode: 'bypass', planTask: { id: 'plan-1' },
    onFrame: frame => frames.push(frame),
  });
  assert.equal(rounds, 4, 'the fourth rewritten plan trips the guard');
  assert.equal(executed, 3, 'the fourth round never ran its tool');
  assert.equal(frames.filter(frame => frame.type === 'error').length, 0);
  const done = frames.filter(frame => frame.type === 'done').at(-1);
  assert.equal(done.finishReason, 'stop');
  const note = frames.filter(frame => frame.type === 'delta' && frame.key === GUARD_NOTES.rewrites).at(-1);
  assert.ok(note);
  assert.equal(note.noteReason, 'rewrites');
  assert.match(note.text, /kept rewriting the plan/);
  assert.ok(logs.some(line => /turn guard: rewrites/.test(line)));
});

test('own guard: context at 93% stops the turn; no answer at 85%+ says out of room; plenty of room and no answer says empty', async t => {
  const worker = await startScriptedWorker({ chunkDelayMs: 1 });
  t.after(() => worker.close());
  const run = async (chatId, context, script) => {
    const dataDir = tempDir(t);
    const frames = [];
    const logs = [];
    const runtime = createOwnRuntime({
      dataDir, localInstances: () => localFor(context, worker.url), log: line => logs.push(line),
    });
    t.after(() => runtime.close());
    await runtime.runTurn({ chatId, message: `SCRIPT:${script}`, workspacePath: dataDir, onFrame: frame => frames.push(frame) });
    return { frames, logs };
  };

  const hot = await run('chat-hot', 10000, 'bloat 9300');
  assert.equal(hot.frames.filter(frame => frame.type === 'error').length, 0);
  const hotNote = hot.frames.filter(frame => frame.type === 'delta' && frame.key).at(-1);
  assert.equal(hotNote.key, GUARD_NOTES.context);
  assert.equal(hotNote.noteReason, 'context');
  assert.match(hotNote.text, /ran out of room/);
  assert.equal(hot.frames.filter(frame => frame.type === 'done').at(-1).finishReason, 'stop');
  assert.ok(hot.logs.some(line => /turn guard: context/.test(line)));

  const nearly = await run('chat-nearly', 10000, 'bloat 9000');
  assert.equal(nearly.frames.filter(frame => frame.type === 'error').length, 0);
  const nearlyNote = nearly.frames.filter(frame => frame.type === 'delta' && frame.key).at(-1);
  assert.equal(nearlyNote.key, GUARD_NOTES.context, '90% with no answer is out of room, not empty');
  assert.equal(nearlyNote.noteReason, 'context');
  assert.equal(nearly.frames.filter(frame => frame.type === 'done').at(-1).finishReason, 'stop');

  const quiet = await run('chat-empty', 32768, 'bloat 3000');
  const emptyNote = quiet.frames.filter(frame => frame.type === 'delta' && frame.key).at(-1);
  assert.equal(emptyNote.key, GUARD_NOTES.empty);
  assert.equal(emptyNote.noteReason, 'empty');
  assert.equal(quiet.frames.filter(frame => frame.type === 'error').length, 0);
  assert.equal(quiet.frames.filter(frame => frame.type === 'done').at(-1).finishReason, 'stop');
});
