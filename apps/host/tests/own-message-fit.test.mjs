/**
 * P3.1: the own loop checks a message before it is sent with the engine's own token count.
 * It sends the message, summarizes the earlier conversation first, or refuses it as too large
 * with the error the page already turns into "Attach as a file" / "Send a shortened preview".
 * An API route with a known window uses a supplied count or a character estimate; a short message
 * or a local engine that cannot count never blocks the message.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createOwnRuntime } from '../server/agent/own-loop.mjs';
import { checkOwnFit, fitThreshold, summarizeOwnHistory } from '../server/agent/own-fit.mjs';
import { FIT_TEXT, fill, grouped } from '../server/agent/context-fit.mjs';
import { startScriptedWorker } from './helpers/scripted-worker.mjs';

const tempDir = t => {
  const dir = mkdtempSync(join(tmpdir(), 'nostroma-own-fit-'));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* best effort */ } });
  return dir;
};
const localScripted = (worker, context = 32768) => [{ id: 'local-1', label: 'Scripted', modelId: 'scripted-model', baseUrl: worker.url, key: '', context }];
const localTarget = contextMax => ({ kind: 'local', baseUrl: 'http://127.0.0.1:1/v1', apiKey: '', modelId: 'm', contextMax });
const longText = length => 'x'.repeat(length);

async function countServer(t, inputTokens = 5000) {
  const calls = [];
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    calls.push({ path: req.url, body: raw });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ input_tokens: inputTokens }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  return { baseUrl: `http://127.0.0.1:${server.address().port}/v1`, calls };
}

test('own fit: send, summarize and too-large follow the shared fit arithmetic', async () => {
  assert.equal(fitThreshold(32768), 20071);
  assert.equal(fitThreshold(65536), 40142);
  assert.equal(fitThreshold(0), 0);

  let calls = 0;
  const send = await checkOwnFit({ target: localTarget(65536), message: longText(4000), count: async () => { calls += 1; return 1000; } });
  assert.equal(calls, 1);
  assert.equal(send.action, 'send');
  assert.equal(send.tokens, 1000);
  assert.equal(send.window, 65536);

  const tooLarge = await checkOwnFit({ target: localTarget(32768), message: longText(4000), count: async () => 25000 });
  assert.equal(tooLarge.action, 'too-large');
  assert.equal(tooLarge.tokens, 25000);

  const summarize = await checkOwnFit({
    target: localTarget(65536), message: longText(4000), pressure: 45000, fresh: false,
    count: async () => 1000,
  });
  assert.equal(summarize.action, 'summarize', 'a chat near the threshold summarizes before adding a message');
  assert.equal(summarize.pressure, 45000);
});

test('own fit: carried history can fail while the message alone fits; count failures and remote routes follow the window', async () => {
  const seen = [];
  const carried = await checkOwnFit({
    target: localTarget(32768), message: longText(4000), carried: `Earlier:\n${longText(8000)}`, fresh: true,
    count: async ({ text }) => { seen.push(text); return text.includes('Earlier:') ? 25000 : 1000; },
  });
  assert.equal(seen.length, 2);
  assert.equal(carried.action, 'send');
  assert.equal(carried.tokens, 1000);

  let countCalled = false;
  const unavailable = await checkOwnFit({
    target: localTarget(32768), message: longText(4000), count: async () => { countCalled = true; return null; },
  });
  assert.equal(countCalled, true);
  assert.equal(unavailable, null, 'an engine that cannot count lets the message through');

  let shortCalls = 0;
  const short = await checkOwnFit({ target: localTarget(32768), message: 'hello', count: async () => { shortCalls += 1; return 50; } });
  assert.equal(short, null);
  assert.equal(shortCalls, 0, 'a short message is not counted');

  let apiCalls = 0;
  const api = await checkOwnFit({
    target: { kind: 'api', provider: 'openai-chat', baseUrl: 'https://api.example/v1', modelId: 'm', contextMax: 32768 },
    message: longText(4000), count: async () => { apiCalls += 1; return 25000; },
  });
  assert.equal(api.action, 'too-large');
  assert.equal(api.tokens, 25000);
  assert.equal(apiCalls, 1, 'an API route uses the supplied count and follows its known window');
  const apiEstimated = await checkOwnFit({
    target: { kind: 'api', provider: 'openai-chat', baseUrl: 'https://api.example/v1', modelId: 'm', contextMax: 32768 },
    message: longText(110000),
  });
  assert.equal(apiEstimated.action, 'too-large', 'an API route without a count endpoint still estimates its message');

  const noWindow = await checkOwnFit({ target: { kind: 'local', baseUrl: 'http://127.0.0.1:1/v1' }, message: longText(4000), count: async () => 25000 });
  assert.equal(noWindow, null);
});

test('own fit: summarizeOwnHistory uses one auxiliary call with a language rule and rejects empty work', async () => {
  let streamed = 0;
  const none = await summarizeOwnHistory({
    target: localTarget(32768), history: [{ role: 'system', content: 'ignore' }],
    stream: async () => { streamed += 1; return { content: 'never' }; },
  });
  assert.equal(none, null);
  assert.equal(streamed, 0);

  let seen = null;
  const summary = await summarizeOwnHistory({
    target: localTarget(32768),
    history: [
      { role: 'user', content: 'earlier question' },
      { role: 'assistant', content: 'earlier answer' },
    ],
    stream: async input => { seen = input; return { content: '  Earlier summary.  ' }; },
  });
  assert.equal(summary, 'Critical constraints (verbatim):\n- (none stated in the earlier messages)\n\nEarlier summary.');
  assert.equal(seen.messages.length, 2);
  assert.match(seen.messages[0].content, /language/);
  assert.match(seen.messages[1].content, /earlier question[\s\S]*earlier answer/);
  assert.equal(seen.thinking, 'Off');
});

test('own runtime: a message too large for a 32K window is refused before any model request', async t => {
  const worker = await startScriptedWorker({ chunkDelayMs: 1 });
  t.after(() => worker.close());
  const dataDir = tempDir(t);
  const runtime = createOwnRuntime({ dataDir, localInstances: () => localScripted(worker) });
  t.after(() => runtime.close());

  const frames = [];
  const big = `SCRIPT:echo nope\n${longText(110000)}`;
  const result = await runtime.runTurn({
    chatId: 'chat-fit-too-large', message: big, workspacePath: dataDir,
    onFrame: frame => frames.push(frame),
  });
  assert.deepEqual(frames.map(frame => frame.type), ['queued', 'start', 'error']);
  const error = frames.find(frame => frame.type === 'error');
  assert.equal(error.code, 'CONTEXT_MESSAGE_TOO_LARGE');
  assert.equal(error.key, FIT_TEXT.tooLarge);
  assert.equal(error.window, 32768);
  assert.ok(error.tokens > 12000, `expected a measured token count, got ${error.tokens}`);
  assert.deepEqual(error.values, [grouped(error.tokens), grouped(32768)]);
  assert.equal(error.message, fill(FIT_TEXT.tooLarge, error.values));
  assert.equal(result.error, error.message);
  assert.equal(worker.requests.length, 0, 'no model request is sent for a refused message');
  assert.equal(worker.counts.length, 1, 'the engine counted the message once');
});

test('own runtime: an engine without a count endpoint lets a large message through', async t => {
  const worker = await startScriptedWorker({ chunkDelayMs: 1, noCount: true });
  t.after(() => worker.close());
  const dataDir = tempDir(t);
  const runtime = createOwnRuntime({ dataDir, localInstances: () => localScripted(worker) });
  t.after(() => runtime.close());

  const frames = [];
  const big = `SCRIPT:echo passed\n${longText(110000)}`;
  const result = await runtime.runTurn({
    chatId: 'chat-fit-no-count', message: big, workspacePath: dataDir,
    onFrame: frame => frames.push(frame),
  });
  assert.equal(result.error, undefined);
  assert.equal(worker.requests.length, 1);
  assert.equal(worker.counts.length, 0);
  assert.equal(frames.filter(frame => frame.type === 'delta').map(frame => frame.text).join(''), 'passed');
  assert.equal(frames.filter(frame => frame.type === 'done').at(-1).finishReason, 'stop');
});

test('own runtime: a short message is not counted and a normal long message is sent once', async t => {
  const worker = await startScriptedWorker({ chunkDelayMs: 1 });
  t.after(() => worker.close());
  const dataDir = tempDir(t);
  const runtime = createOwnRuntime({ dataDir, localInstances: () => localScripted(worker) });
  t.after(() => runtime.close());

  const shortFrames = [];
  const short = await runtime.runTurn({
    chatId: 'chat-fit-short', message: 'SCRIPT:echo small', workspacePath: dataDir,
    onFrame: frame => shortFrames.push(frame),
  });
  assert.equal(short.error, undefined);
  assert.equal(worker.counts.length, 0);
  assert.equal(shortFrames.filter(frame => frame.type === 'delta').map(frame => frame.text).join(''), 'small');

  const longFrames = [];
  const normal = await runtime.runTurn({
    chatId: 'chat-fit-normal', message: `SCRIPT:echo normal\n${longText(4000)}`, workspacePath: dataDir,
    onFrame: frame => longFrames.push(frame),
  });
  assert.equal(normal.error, undefined);
  assert.equal(worker.counts.length, 1);
  assert.equal(worker.requests.length, 2);
  assert.equal(longFrames.filter(frame => frame.type === 'delta').map(frame => frame.text).join(''), 'normal');
  assert.equal(longFrames.filter(frame => frame.type === 'done').at(-1).finishReason, 'stop');
});

test('own runtime: a near-full chat summarizes earlier messages first and sends only the summary', async t => {
  const { baseUrl, calls } = await countServer(t, 5000);
  const dataDir = tempDir(t);
  const streamCalls = [];
  let mainCalls = 0;
  const stream = async ({ messages, onDelta }) => {
    const summaryRequest = String(messages[0]?.content ?? '').includes('summarize earlier conversation');
    streamCalls.push({ summaryRequest, messages });
    if (summaryRequest) return { content: 'Earlier summary.', finishReason: 'stop', toolCalls: [], usage: null };
    mainCalls += 1;
    const text = mainCalls === 1 ? 'First answer.' : 'Second answer.';
    onDelta?.(text);
    const usage = mainCalls === 1
      ? { prompt_tokens: 30000, completion_tokens: 20, total_tokens: 30020 }
      : { prompt_tokens: 15000, completion_tokens: 20, total_tokens: 15020 };
    return { content: text, finishReason: 'stop', toolCalls: [], usage };
  };
  const runtime = createOwnRuntime({
    dataDir, localInstances: () => [{ id: 'local-1', label: 'Counted', modelId: 'counted-model', baseUrl, key: '', context: 32768 }],
    stream,
  });
  t.after(() => runtime.close());

  const first = await runtime.runTurn({ chatId: 'chat-fit-summary', message: 'first question', workspacePath: dataDir });
  assert.equal(first.error, undefined);
  assert.equal(calls.length, 0, 'the first short message is not counted');

  const frames = [];
  const history = [
    { role: 'user', content: 'earlier question' },
    { role: 'assistant', content: 'earlier answer' },
  ];
  const second = await runtime.runTurn({
    chatId: 'chat-fit-summary', message: longText(4200), history, workspacePath: dataDir,
    onFrame: frame => frames.push(frame),
  });
  assert.equal(second.error, undefined);
  assert.equal(calls.length, 1, 'the near-full chat counts the carried message once');
  assert.equal(streamCalls.length, 3, 'one summary call and two main model calls');
  assert.equal(streamCalls[1].summaryRequest, true);
  assert.match(streamCalls[1].messages[1].content, /earlier question[\s\S]*earlier answer/);

  const mainRequest = streamCalls[2].messages;
  assert.equal(streamCalls[2].summaryRequest, false);
  const summaryMessage = mainRequest.find(message => message.role === 'assistant');
  assert.match(summaryMessage.content, /^Summary of the earlier conversation:\nCritical constraints \(verbatim\):\n- \(none stated in the earlier messages\)\n\nEarlier summary\.$/);
  const serialized = JSON.stringify(mainRequest);
  assert.equal(serialized.includes('earlier question'), false);
  assert.equal(serialized.includes('earlier answer'), false);

  const note = frames.find(frame => frame.type === 'delta' && frame.own && frame.noteReason === 'compacted');
  assert.ok(note, 'the compaction note reaches the page');
  assert.equal(note.text, `\n\n${FIT_TEXT.summarizedShort}`);
  assert.equal(frames.filter(frame => frame.type === 'done').at(-1).finishReason, 'stop');
});

test('own runtime: an empty summary falls back to the original history without a compaction note', async t => {
  const { baseUrl } = await countServer(t, 5000);
  const dataDir = tempDir(t);
  const streamCalls = [];
  let mainCalls = 0;
  const stream = async ({ messages, onDelta }) => {
    const summaryRequest = String(messages[0]?.content ?? '').includes('summarize earlier conversation');
    streamCalls.push({ summaryRequest, messages });
    if (summaryRequest) return { content: '   ', finishReason: 'stop', toolCalls: [], usage: null };
    mainCalls += 1;
    onDelta?.('First answer.');
    return {
      content: 'First answer.', finishReason: 'stop', toolCalls: [],
      usage: { prompt_tokens: 30000, completion_tokens: 20, total_tokens: 30020 },
    };
  };
  const runtime = createOwnRuntime({
    dataDir, localInstances: () => [{ id: 'local-1', label: 'Counted', modelId: 'counted-model', baseUrl, key: '', context: 32768 }],
    stream,
  });
  t.after(() => runtime.close());

  await runtime.runTurn({ chatId: 'chat-fit-fallback', message: 'first question', workspacePath: dataDir });
  const frames = [];
  const history = [
    { role: 'user', content: 'earlier question' },
    { role: 'assistant', content: 'earlier answer' },
  ];
  const second = await runtime.runTurn({
    chatId: 'chat-fit-fallback', message: longText(4200), history, workspacePath: dataDir,
    onFrame: frame => frames.push(frame),
  });
  assert.equal(second.error, undefined);
  assert.equal(mainCalls, 2);
  assert.equal(streamCalls[1].summaryRequest, true);
  assert.equal(streamCalls[2].summaryRequest, false);
  const serialized = JSON.stringify(streamCalls[2].messages);
  assert.equal(serialized.includes('earlier question'), true, 'the original history is kept when the summary is empty');
  assert.equal(serialized.includes('earlier answer'), true);
  assert.equal(frames.some(frame => frame.type === 'delta' && frame.noteReason === 'compacted'), false);
  assert.equal(frames.filter(frame => frame.type === 'done').at(-1).finishReason, 'stop');
});

test('own fit: summarizeOwnHistory keeps critical constraints verbatim and caps the result', async () => {
  const seen = [];
  const summary = await summarizeOwnHistory({
    target: localTarget(32768),
    history: [
      { role: 'user', content: 'Do not touch package.json. Explain the build.' },
      { role: 'assistant', content: 'The build uses Vite.' },
    ],
    stream: async input => { seen.push(input); return { content: 'Build recap.' }; },
  });
  assert.match(seen[0].messages[0].content, /Critical constraints \(verbatim\)/);
  assert.match(summary, /^Critical constraints \(verbatim\):\n- Do not touch package\.json\.\n\nBuild recap\.$/);
  const capped = await summarizeOwnHistory({
    target: localTarget(32768),
    history: [
      { role: 'user', content: `No cambies la API pública. ${'long '.repeat(400)}` },
      { role: 'assistant', content: 'ok' },
    ],
    stream: async () => ({ content: 'Recap '.repeat(500) }),
    maxChars: 900,
  });
  assert.ok(capped.length <= 900);
  assert.ok(capped.includes('Critical constraints (verbatim):'));
  assert.ok(capped.includes('No cambies la API pública.'));
});
