/**
 * P7.3: context fit, pressure and automatic compaction for OpenAI-compatible API routes.
 * A remote mock proves refusal before send, summary-based fit, automatic compaction with the
 * system prompt and newest tool pair kept, empty-summary fallback, pressure guard and usage
 * recording (tokens, cache and cost). The local route keeps its engine count and small history cap.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createOwnRuntime } from '../server/agent/own-loop.mjs';
import { cleanOwnHistory } from '../server/agent/own-request.mjs';
import { FIT_TEXT } from '../server/agent/context-fit.mjs';
import { GUARD_NOTES } from '../server/agent/turn-guard.mjs';

const tempDir = (t, prefix = 'nostroma-own-remote-') => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* best effort */ } });
  return dir;
};
const remoteConnections = (contextMax = 32768) => [{
  id: 'api-1', name: 'Mock API', protocol: 'openai-chat', baseUrl: 'https://api.example/v1', apiKey: 'secret-key',
  pricing: { inputPerM: 1, outputPerM: 2 },
  models: [{ id: 'remote-model', name: 'Remote model', contextMax }],
}];
const CHOICE = { connectionId: 'api-1', modelId: 'remote-model' };
const toolsOff = (structuredPlan = false) => () => ({ off: new Set(), checksAfterEdit: false, structuredPlan });

test('own remote context: API history keeps more messages and text, while the local cap stays unchanged', () => {
  const rows = Array.from({ length: 14 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `message ${i}` }));
  const api = { kind: 'api', provider: 'openai-chat', contextMax: 32768 };
  const local = { kind: 'local', provider: 'nostroma-local', contextMax: 32768 };
  assert.equal(cleanOwnHistory(rows, api).length, 14, 'a windowed API route keeps history past the 12-message cap');
  assert.equal(cleanOwnHistory(rows, local).length, 12, 'the local route keeps its 12-message cap');
  const long = 'x'.repeat(9000);
  assert.equal(cleanOwnHistory([{ role: 'user', content: long }], api)[0].content.length, 9000);
  assert.ok(cleanOwnHistory([{ role: 'user', content: long }], local)[0].content.length <= 8000);
});

test('own remote context: a remote message too large for the window is refused before any model request', async t => {
  const dataDir = tempDir(t);
  const frames = [];
  let calls = 0;
  const runtime = createOwnRuntime({
    dataDir, localInstances: () => [], connections: () => remoteConnections(32768), tools: toolsOff(),
    stream: async () => { calls += 1; return { content: 'never', finishReason: 'stop', toolCalls: [] }; },
  });
  t.after(() => runtime.close());
  const result = await runtime.runTurn({
    chatId: 'remote-fit-refusal', choice: CHOICE, message: 'x'.repeat(110000), workspacePath: dataDir,
    onFrame: frame => frames.push(frame),
  });
  assert.ok(result.error);
  const error = frames.find(frame => frame.type === 'error');
  assert.equal(error.code, 'CONTEXT_MESSAGE_TOO_LARGE');
  assert.equal(error.key, FIT_TEXT.tooLarge);
  assert.equal(error.window, 32768);
  assert.ok(error.tokens > 12000);
  assert.equal(calls, 0, 'no remote request is sent');
});

test('own remote context: a near-full API chat summarizes older history and records tokens, cache and cost', async t => {
  const dataDir = tempDir(t);
  const streamCalls = [];
  let mainCalls = 0;
  const stream = async ({ messages, onDelta }) => {
    const summaryRequest = String(messages[0]?.content ?? '').includes('summarize earlier conversation');
    streamCalls.push({ summaryRequest, messages });
    if (summaryRequest) return { content: 'Remote earlier summary.', finishReason: 'stop', toolCalls: [], usage: null };
    mainCalls += 1;
    const text = mainCalls === 1 ? 'First answer.' : 'Second answer.';
    onDelta?.(text);
    const usage = mainCalls === 1
      ? { prompt_tokens: 30000, completion_tokens: 20, total_tokens: 30020 }
      : { prompt_tokens: 15000, completion_tokens: 20, total_tokens: 15020, prompt_tokens_details: { cached_tokens: 10000 } };
    return { content: text, finishReason: 'stop', toolCalls: [], usage };
  };
  const runtime = createOwnRuntime({
    dataDir, localInstances: () => [], connections: () => remoteConnections(32768), tools: toolsOff(), stream,
  });
  t.after(() => runtime.close());

  const firstFrames = [];
  const first = await runtime.runTurn({
    chatId: 'remote-summary', choice: CHOICE, message: 'first question', workspacePath: dataDir,
    onFrame: frame => firstFrames.push(frame),
  });
  assert.equal(first.error, undefined);
  assert.equal(firstFrames.filter(frame => frame.type === 'done').at(-1).costUsd, 0.03004);

  const frames = [];
  const second = await runtime.runTurn({
    chatId: 'remote-summary', choice: CHOICE, message: 'y'.repeat(4200), workspacePath: dataDir,
    history: [{ role: 'user', content: 'earlier question' }, { role: 'assistant', content: 'earlier answer' }],
    onFrame: frame => frames.push(frame),
  });
  assert.equal(second.error, undefined);
  assert.equal(streamCalls.length, 3, 'one first main call, one summary call and one second main call');
  assert.equal(streamCalls[1].summaryRequest, true);
  assert.match(streamCalls[1].messages[1].content, /earlier question[\s\S]*earlier answer/);
  const mainRequest = streamCalls[2].messages;
  assert.equal(mainRequest[0].role, 'system', 'the system prompt stays first');
  assert.ok(mainRequest[0].content.length > 0);
  const summary = mainRequest.find(message => message.role === 'assistant');
  assert.match(summary.content, /^Summary of the earlier conversation:\nCritical constraints \(verbatim\):\n- \(none stated in the earlier messages\)\n\nRemote earlier summary\.$/);
  const serialized = JSON.stringify(mainRequest);
  assert.equal(serialized.includes('earlier question'), false, 'old history is replaced by the summary');
  assert.equal(serialized.includes('earlier answer'), false);
  assert.ok(frames.some(frame => frame.type === 'delta' && frame.own && frame.noteReason === 'compacted'));
  const done = frames.filter(frame => frame.type === 'done').at(-1);
  assert.equal(done.usageSource, 'reported');
  assert.equal(done.tokensIn, 15000, 'the second turn reports its own prompt tokens');
  assert.equal(done.tokensOut, 20);
  assert.equal(done.contextTokens, 15020);
  assert.equal(done.cachedTokens, 10000);
  assert.equal(done.cacheHitRate, 0.6667);
  assert.equal(done.costUsd, 0.01504);
});

test('own remote context: an empty summary keeps the original remote history and sends no compaction note', async t => {
  const dataDir = tempDir(t);
  let summaryCalls = 0;
  let mainCalls = 0;
  const streamCalls = [];
  const stream = async ({ messages, onDelta }) => {
    const summaryRequest = String(messages[0]?.content ?? '').includes('summarize earlier conversation');
    streamCalls.push({ summaryRequest, messages });
    if (summaryRequest) { summaryCalls += 1; return { content: '   ', finishReason: 'stop', toolCalls: [], usage: null }; }
    mainCalls += 1;
    onDelta?.('Answer.');
    return {
      content: 'Answer.', finishReason: 'stop', toolCalls: [],
      usage: { prompt_tokens: 30000, completion_tokens: 20, total_tokens: 30020 },
    };
  };
  const runtime = createOwnRuntime({
    dataDir, localInstances: () => [], connections: () => remoteConnections(32768), tools: toolsOff(), stream,
  });
  t.after(() => runtime.close());
  await runtime.runTurn({ chatId: 'remote-fallback', choice: CHOICE, message: 'first question', workspacePath: dataDir });
  const frames = [];
  const second = await runtime.runTurn({
    chatId: 'remote-fallback', choice: CHOICE, message: 'y'.repeat(4200), workspacePath: dataDir,
    history: [{ role: 'user', content: 'earlier question' }, { role: 'assistant', content: 'earlier answer' }],
    onFrame: frame => frames.push(frame),
  });
  assert.equal(second.error, undefined);
  assert.equal(summaryCalls, 1);
  assert.equal(mainCalls, 2);
  const lastMain = streamCalls.filter(call => !call.summaryRequest).at(-1).messages;
  const serialized = JSON.stringify(lastMain);
  assert.equal(serialized.includes('earlier question'), true, 'the original history is kept when the summary is empty');
  assert.equal(serialized.includes('earlier answer'), true);
  assert.equal(frames.some(frame => frame.type === 'delta' && frame.noteReason === 'compacted'), false);
  assert.equal(frames.filter(frame => frame.type === 'done').at(-1).finishReason, 'stop');
});

test('own remote context: automatic compaction between tool rounds keeps the system prompt and newest tool pair', async t => {
  const dataDir = tempDir(t);
  const project = join(dataDir, 'project');
  mkdirSync(project, { recursive: true });
  writeFileSync(join(project, 'note.txt'), 'remote tool output\n', 'utf8');
  let summaryCalls = 0;
  let mainCalls = 0;
  const mainRequests = [];
  const stream = async ({ messages, onDelta }) => {
    const summaryRequest = String(messages[0]?.content ?? '').includes('summarize earlier conversation');
    if (summaryRequest) {
      summaryCalls += 1;
      return { content: 'Remote compacted summary.', finishReason: 'stop', toolCalls: [], usage: null };
    }
    mainCalls += 1;
    const copy = [...messages];
    if (mainCalls === 1) {
      return {
        content: '', finishReason: 'tool_calls', incompleteToolCalls: 0,
        toolCalls: [{ id: 'read-1', name: 'read', arguments: JSON.stringify({ file_path: 'note.txt' }) }],
        usage: { prompt_tokens: 30000, completion_tokens: 300, total_tokens: 30300 },
      };
    }
    mainRequests.push(copy);
    onDelta?.('All done.');
    return {
      content: 'All done.', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [],
      usage: { prompt_tokens: 14000, completion_tokens: 20, total_tokens: 14020 },
    };
  };
  const runtime = createOwnRuntime({
    dataDir, localInstances: () => [], connections: () => remoteConnections(32768), tools: toolsOff(), stream,
  });
  t.after(() => runtime.close());
  const frames = [];
  const result = await runtime.runTurn({
    chatId: 'remote-auto', choice: CHOICE, message: 'read the note', workspacePath: project,
    history: [{ role: 'user', content: 'old remote question' }, { role: 'assistant', content: 'old remote answer' }],
    onFrame: frame => frames.push(frame),
  });
  assert.equal(result.error, undefined);
  assert.equal(summaryCalls, 1, 'automatic compaction calls the summary model for the remote route');
  assert.equal(mainCalls, 2);
  const messages = mainRequests[0];
  assert.equal(messages[0].role, 'system');
  assert.ok(messages[0].content.length > 0, 'the system prompt is kept');
  assert.ok(messages.some(message => message.role === 'assistant' && message.content === 'Summary of the earlier conversation:\nCritical constraints (verbatim):\n- (none stated in the earlier messages)\n\nRemote compacted summary.'), 'the summary replaces older turns');
  assert.ok(messages.some(message => message.role === 'assistant' && Array.isArray(message.tool_calls) && message.tool_calls.some(call => call.id === 'read-1')), 'the newest tool call stays');
  assert.ok(messages.some(message => message.role === 'tool' && message.tool_call_id === 'read-1'), 'the newest tool result stays');
  const serialized = JSON.stringify(messages);
  assert.equal(serialized.includes('old remote question'), false);
  assert.equal(serialized.includes('old remote answer'), false);
  assert.ok(frames.some(frame => frame.type === 'delta' && frame.own && frame.noteReason === 'compacted'));
});

test('own remote context: the pressure guard stops a remote turn on measured prompt + reply', async t => {
  const dataDir = tempDir(t);
  const project = join(dataDir, 'project');
  mkdirSync(project, { recursive: true });
  writeFileSync(join(project, 'note.txt'), 'never read\n', 'utf8');
  let requests = 0;
  const stream = async () => {
    requests += 1;
    return {
      content: '', finishReason: 'tool_calls', incompleteToolCalls: 0,
      toolCalls: [{ id: 'read-hot', name: 'read', arguments: JSON.stringify({ file_path: 'note.txt' }) }],
      usage: { prompt_tokens: 9000, completion_tokens: 350, total_tokens: 1 },
    };
  };
  const runtime = createOwnRuntime({
    dataDir, localInstances: () => [], connections: () => remoteConnections(10000), tools: toolsOff(), stream,
  });
  t.after(() => runtime.close());
  const frames = [];
  const result = await runtime.runTurn({
    chatId: 'remote-pressure', choice: CHOICE, message: 'read the note', workspacePath: project,
    onFrame: frame => frames.push(frame),
  });
  assert.equal(result.error, undefined);
  assert.equal(requests, 1, 'no second remote request is made after the guard fires');
  assert.equal(frames.filter(frame => frame.type === 'agent-tool').length, 0, 'the tool card never starts');
  const context = frames.find(frame => frame.type === 'context');
  assert.deepEqual(context, { type: 'context', contextTokens: 9350, contextMax: 10000 });
  const note = frames.filter(frame => frame.type === 'delta' && frame.key === GUARD_NOTES.context).at(-1);
  assert.ok(note, 'the out-of-room sentence reaches the page');
  assert.equal(note.noteReason, 'context');
  assert.equal(frames.filter(frame => frame.type === 'done').at(-1).finishReason, 'stop');
});
