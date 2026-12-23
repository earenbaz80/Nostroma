/**
 * P3.3: compaction for the own loop. Old tool output is pruned first without a model call; older
 * turns are summarized with one auxiliary call (language rule kept), the newest messages and
 * tool-call/result pairs stay whole, and a stalled or too-large summary falls back to a short
 * deterministic recap. `/compact` on the own runtime reports measured before/after figures or
 * "nothing older", and the summary is used on the next turn.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createOwnRuntime } from '../server/agent/own-loop.mjs';
import { createAgentBridge } from '../server/agent/agent-bridge.mjs';
import {
  TOOL_PRUNE_PLACEHOLDER, applyCompactionState, compactOwnMessages, deterministicSummary,
  estimateOwnTokens, markerOf, summaryMessage,
} from '../server/agent/own-compaction.mjs';
import { FIT_TEXT } from '../server/agent/context-fit.mjs';
import { SUMMARY_LANGUAGE_RULE } from '../server/agent/context-budget.mjs';

const tempDir = t => {
  const dir = mkdtempSync(join(tmpdir(), 'nostroma-own-compact-'));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* best effort */ } });
  return dir;
};
const localFor = (context, baseUrl = 'http://127.0.0.1:1/v1') => [
  { id: 'local-1', label: 'Compact', modelId: 'compact-model', baseUrl, key: '', context },
];
const envOwn = () => ({ ...process.env, NOSTROMA_AGENT: 'own' });
const toolCall = (id, name = 'read') => ({ role: 'assistant', content: '', tool_calls: [{ id, type: 'function', function: { name, arguments: '{}' } }] });
const toolResult = (id, content) => ({ role: 'tool', tool_call_id: id, content });
const assertPairsIntact = messages => {
  for (let i = 0; i < messages.length; i++) {
    const message = messages[i];
    if (message?.role !== 'assistant' || !Array.isArray(message.tool_calls) || !message.tool_calls.length) continue;
    const ids = message.tool_calls.map(call => call.id);
    const after = messages.slice(i + 1, i + 1 + ids.length);
    assert.equal(after.length, ids.length, 'every tool call keeps its tool result messages');
    for (const id of ids) assert.ok(after.some(row => row.role === 'tool' && row.tool_call_id === id), `pair ${id} is not split`);
  }
};

async function countServer(t) {
  const calls = [];
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    calls.push({ path: req.url, body: raw });
    let text = '';
    try {
      const sent = JSON.parse(raw);
      text = (sent.messages ?? []).map(message => (typeof message.content === 'string' ? message.content : '')).join('');
    } catch { /* not a count request */ }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ input_tokens: Math.ceil(text.length / 4) + 12 }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  return { baseUrl: `http://127.0.0.1:${server.address().port}/v1`, calls };
}

test('own compaction: old tool output is pruned before summarising and the newest pair stays whole', async () => {
  const oldOutput = 'OLD-TOOL-OUTPUT '.repeat(500);
  const messages = [
    { role: 'system', content: 'system prompt' },
    { role: 'user', content: 'old question' },
    toolCall('c1'),
    toolResult('c1', oldOutput),
    { role: 'assistant', content: 'old answer' },
    { role: 'user', content: 'newest question' },
    { role: 'assistant', content: 'working' },
    toolCall('c2'),
    toolResult('c2', 'newest tool output'),
  ];
  const seen = [];
  const stream = async input => { seen.push(input); return { content: 'Short older summary.' }; };
  const result = await compactOwnMessages({
    messages, target: { kind: 'local', baseUrl: 'http://127.0.0.1:1/v1', modelId: 'm', contextMax: 32768 },
    window: 32768, stream, count: async () => 100,
  });
  assert.equal(result.changed, true);
  assert.equal(result.summarized, true);
  assert.equal(result.fallback, false);
  assert.equal(result.pruned, 1, 'the old tool result is pruned first');
  assert.equal(seen.length, 1, 'one auxiliary summary call');
  const summaryText = seen[0].messages.map(message => String(message.content ?? '')).join('\n');
  assert.equal(summaryText.includes('OLD-TOOL-OUTPUT'), false, 'the summary request carries the pruned placeholder, not the old output');
  assert.ok(summaryText.includes(TOOL_PRUNE_PLACEHOLDER));
  assert.ok(summaryText.includes('old question') && summaryText.includes('old answer'));
  assert.ok(seen[0].messages.at(-1).content.includes(SUMMARY_LANGUAGE_RULE), 'the summary request keeps the language rule');
  assert.deepEqual(result.messages.slice(0, 3), [
    { role: 'system', content: 'system prompt' },
    { role: 'assistant', content: 'Summary of the earlier conversation:\nShort older summary.' },
    { role: 'user', content: 'newest question' },
  ]);
  assert.equal(result.messages.some(message => message.role === 'tool' && message.content === 'newest tool output'), true);
  assert.equal(result.messages.some(message => String(message.content ?? '').includes('old question')), false);
  assertPairsIntact(result.messages);
  assert.ok(result.after < result.before);
  assert.equal(result.marker, markerOf(messages[4]));
});

test('own compaction: in one long turn old tool output is pruned with no model call and every pair stays intact', async () => {
  const messages = [
    { role: 'system', content: 'system' },
    { role: 'user', content: 'do a long task' },
    toolCall('c1'), toolResult('c1', 'first '.repeat(400)),
    toolCall('c2'), toolResult('c2', 'second '.repeat(400)),
    toolCall('c3'), toolResult('c3', 'newest result'),
  ];
  let calls = 0;
  const result = await compactOwnMessages({
    messages, target: { kind: 'local', baseUrl: 'http://127.0.0.1:1/v1', modelId: 'm', contextMax: 32768 },
    window: 32768, stream: async () => { calls += 1; return { content: 'never' }; },
  });
  assert.equal(result.changed, true);
  assert.equal(result.summarized, false);
  assert.equal(result.pruned, 2);
  assert.equal(calls, 0, 'pruning alone needs no model call');
  assert.equal(result.messages.find(message => message.tool_call_id === 'c1').content, TOOL_PRUNE_PLACEHOLDER);
  assert.equal(result.messages.find(message => message.tool_call_id === 'c2').content, TOOL_PRUNE_PLACEHOLDER);
  assert.equal(result.messages.find(message => message.tool_call_id === 'c3').content, 'newest result');
  assertPairsIntact(result.messages);
});

test('own compaction: a stalled or too-large summary falls back to a deterministic recap', async () => {
  const messages = [
    { role: 'system', content: 'system' },
    { role: 'user', content: 'keep the exact path C:/work/file.txt in mind' },
    { role: 'assistant', content: 'noted' },
    { role: 'user', content: 'newest question' },
  ];
  const started = Date.now();
  const stalled = await compactOwnMessages({
    messages, target: { kind: 'local', baseUrl: 'http://127.0.0.1:1/v1', modelId: 'm', contextMax: 32768 },
    window: 32768, stream: () => new Promise(() => {}), summaryTimeoutMs: 30,
  });
  assert.ok(Date.now() - started < 1000, 'the stalled call is bounded');
  assert.equal(stalled.changed, true);
  assert.equal(stalled.fallback, true);
  assert.match(stalled.summary, /automatic fallback/i);
  assert.match(stalled.summary, /C:\/work\/file\.txt/);
  assert.deepEqual(stalled.messages.at(-1), { role: 'user', content: 'newest question' });
  assert.equal(stalled.messages.some(message => message.role === 'assistant' && message.content.startsWith('Summary of the earlier conversation:')), true);

  let calls = 0;
  const tooBig = await compactOwnMessages({
    messages: [
      { role: 'user', content: 'huge '.repeat(8000) },
      { role: 'assistant', content: 'answer '.repeat(8000) },
      { role: 'user', content: 'newest' },
    ],
    target: { kind: 'local', baseUrl: 'http://127.0.0.1:1/v1', modelId: 'm', contextMax: 2000 },
    window: 2000, stream: async () => { calls += 1; return { content: 'never' }; },
  });
  assert.equal(calls, 0, 'a summary request that cannot fit the window is not sent');
  assert.equal(tooBig.fallback, true);
  assert.equal(tooBig.changed, true);
  assert.equal(tooBig.summary, deterministicSummary([{ role: 'user', content: 'huge '.repeat(8000) }, { role: 'assistant', content: 'answer '.repeat(8000) }]));
});

test('own compaction state: summarized history is rebuilt on the next turn and an already-summarized chat has nothing older', async () => {
  const history = [
    { role: 'user', content: 'older question' },
    { role: 'assistant', content: 'older answer' },
    { role: 'user', content: 'latest question' },
    { role: 'assistant', content: 'latest answer' },
  ];
  const state = { summary: 'Short older summary.', marker: markerOf(history[1]) };
  const next = applyCompactionState([...history, { role: 'user', content: '/compact' }, { role: 'assistant', content: 'Older messages were summarized to make room.' }, { role: 'user', content: 'follow-up' }], state);
  assert.deepEqual(next[0], summaryMessage('Short older summary.'));
  assert.equal(next.some(message => message.content === 'older question'), false);
  assert.equal(next.some(message => message.content === 'latest question'), true);
  assert.equal(next.at(-1).content, 'follow-up');
  assert.equal(applyCompactionState(history, { summary: 'x', marker: markerOf({ role: 'user', content: 'missing' }) }), history, 'an absent marker leaves history unchanged');

  let calls = 0;
  const second = await compactOwnMessages({
    messages: [summaryMessage('Short older summary.'), history[2], history[3]],
    target: { kind: 'local', baseUrl: 'http://127.0.0.1:1/v1', modelId: 'm', contextMax: 10000 },
    window: 10000, stream: async () => { calls += 1; return { content: 'again' }; },
  });
  assert.equal(second.changed, false, 'the summary itself is not summarized again');
  assert.equal(calls, 0);
});

test('own runtime "/compact" reports measured before/after figures and reuses the summary on the next turn', async t => {
  const { baseUrl } = await countServer(t);
  const dir = tempDir(t);
  const project = join(dir, 'project');
  mkdirSync(project, { recursive: true });
  const dataDir = join(dir, 'data');
  const streamCalls = [];
  const stream = async ({ messages, onDelta }) => {
    const summaryRequest = String(messages[0]?.content ?? '').includes('summarize earlier conversation');
    streamCalls.push({ summaryRequest, messages });
    if (summaryRequest) {
      assert.ok(messages.at(-1).content.includes(SUMMARY_LANGUAGE_RULE), 'the summary call keeps the language rule');
      return { content: 'Short older summary.', finishReason: 'stop', toolCalls: [], usage: null };
    }
    onDelta('Next answer.');
    return { content: 'Next answer.', finishReason: 'stop', toolCalls: [], usage: null };
  };
  const runtime = createOwnRuntime({ dataDir, localInstances: () => localFor(8000, baseUrl), stream, summaryTimeoutMs: 500 });
  t.after(() => runtime.close());
  runtime.sessions.ensure('chat-compact', project);
  const oldQuestion = 'q'.repeat(4500);
  const oldAnswer = 'a'.repeat(4500);
  const latestQuestion = 'latest question '.repeat(20).trim();
  const latestAnswer = 'latest answer '.repeat(20).trim();
  const history = [
    { role: 'user', content: oldQuestion },
    { role: 'assistant', content: oldAnswer },
    { role: 'user', content: latestQuestion },
    { role: 'assistant', content: latestAnswer },
  ];

  const frames = [];
  const result = await runtime.compactCommand({
    chatId: 'chat-compact', choice: { instanceId: 'local-1' }, mode: 'manual', workspacePath: project,
    history, onFrame: frame => frames.push(frame),
  });
  assert.deepEqual(result, { compact: true });
  assert.deepEqual(frames.map(frame => frame.type), ['queued', 'start', 'delta', 'done']);
  const note = frames.find(frame => frame.type === 'delta');
  assert.equal(note.key, FIT_TEXT.summarized);
  assert.equal(note.values.length, 2);
  const [beforePct, afterPct] = note.values;
  assert.ok(beforePct > afterPct && afterPct > 0 && beforePct <= 100, `expected measured percentages, got ${note.values}`);
  assert.equal(streamCalls.filter(call => call.summaryRequest).length, 1);
  assert.equal(streamCalls[0].messages.some(message => String(message.content).includes(oldQuestion)), true, 'the summary request saw the older messages');

  const secondFrames = [];
  const second = await runtime.compactCommand({
    chatId: 'chat-compact', choice: { instanceId: 'local-1' }, mode: 'manual', workspacePath: project,
    history, onFrame: frame => secondFrames.push(frame),
  });
  assert.deepEqual(second, { compact: true });
  const secondNote = secondFrames.find(frame => frame.type === 'delta');
  assert.ok([FIT_TEXT.nothingToSummarize, FIT_TEXT.nothingFull].includes(secondNote.key), `expected nothing older, got ${secondNote.key}`);
  assert.equal(streamCalls.length, 1, 'a second /compact makes no summary call');

  streamCalls.length = 0;
  // A new turn gets the resolved history: summary plus the newest messages, not the old huge text.
  const nextFrames = [];
  const nextTurn = await runtime.runTurn({
    chatId: 'chat-compact',
    message: 'follow-up question',
    workspacePath: project,
    history: [...history, { role: 'user', content: '/compact' }, { role: 'assistant', content: 'Older messages were summarized to make room.' }],
    onFrame: frame => nextFrames.push(frame),
  });
  assert.equal(nextTurn.error, undefined);
  assert.equal(streamCalls.length, 1);
  const sent = streamCalls[0].messages;
  const sentText = JSON.stringify(sent);
  assert.equal(sentText.includes(oldQuestion), false, 'the next turn does not resend the summarized older message');
  assert.equal(sentText.includes(oldAnswer), false);
  assert.ok(sent.some(message => message.role === 'assistant' && message.content === 'Summary of the earlier conversation:\nShort older summary.'));
  assert.ok(sent.some(message => message.role === 'user' && message.content === latestQuestion));
  assert.ok(sent.some(message => message.role === 'user' && message.content === 'follow-up question'));
  assert.ok(nextFrames.some(frame => frame.type === 'done'));
});

test('own runtime: automatic compaction runs between tool rounds when measured pressure passes the local threshold', async t => {
  const dir = tempDir(t);
  const project = join(dir, 'project');
  mkdirSync(project, { recursive: true });
  writeFileSync(join(project, 'note.txt'), 'file body\n', 'utf8');
  let mainCalls = 0;
  const streamCalls = [];
  const stream = async ({ messages, onDelta }) => {
    const summaryRequest = String(messages[0]?.content ?? '').includes('summarize earlier conversation');
    streamCalls.push({ summaryRequest, messages });
    if (summaryRequest) return { content: 'Auto summary.', finishReason: 'stop', toolCalls: [], usage: null };
    mainCalls += 1;
    if (mainCalls === 1) {
      return {
        content: '', finishReason: 'tool_calls', incompleteToolCalls: 0,
        toolCalls: [{ id: 'call-auto-read', name: 'read', arguments: JSON.stringify({ file_path: 'note.txt' }) }],
        usage: { prompt_tokens: 6000, completion_tokens: 100, total_tokens: 6100 },
      };
    }
    onDelta('All done.');
    return {
      content: 'All done.', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [],
      usage: { prompt_tokens: 7000, completion_tokens: 20, total_tokens: 7020 },
    };
  };
  const runtime = createOwnRuntime({
    dataDir: join(dir, 'data'), localInstances: () => localFor(10000), stream, summaryTimeoutMs: 500,
  });
  t.after(() => runtime.close());
  const frames = [];
  const oldHuge = 'OLD-HISTORY '.repeat(800);
  const result = await runtime.runTurn({
    chatId: 'chat-auto-compact',
    message: 'read the note',
    workspacePath: project,
    history: [
      { role: 'user', content: oldHuge },
      { role: 'assistant', content: 'older reply' },
    ],
    onFrame: frame => frames.push(frame),
  });
  assert.equal(result.error, undefined);
  assert.equal(mainCalls, 2);
  assert.equal(streamCalls.filter(call => call.summaryRequest).length, 1, 'one auxiliary summary between the tool round and the final answer');
  const finalRequest = streamCalls.filter(call => !call.summaryRequest).at(-1).messages;
  const serialized = JSON.stringify(finalRequest);
  assert.equal(serialized.includes('OLD-HISTORY'), false, 'older history is replaced before the next model request');
  assert.ok(finalRequest.some(message => message.role === 'assistant' && message.content === 'Summary of the earlier conversation:\nAuto summary.'));
  assertPairsIntact(finalRequest);
  const note = frames.find(frame => frame.type === 'delta' && frame.noteReason === 'compacted');
  assert.ok(note, 'the chat is told the older messages were summarized');
  assert.equal(frames.filter(frame => frame.type === 'done').at(-1).finishReason, 'stop');
});

test('agent bridge: /compact delegates to the own runtime', async t => {
  const dir = tempDir(t);
  const calls = [];
  const stub = {
    status: () => ({ state: 'ready', routes: [] }),
    compactCommand: async options => {
      calls.push(options);
      options.onFrame({ type: 'delta', text: FIT_TEXT.summarizedShort, key: FIT_TEXT.summarizedShort, values: [] });
      return { compact: true };
    },
  };
  const bridge = createAgentBridge({
    dataDir: dir, localInstances: () => [], connections: () => [], env: envOwn(), ownRuntime: stub,
  });
  t.after(() => bridge.close());
  const frames = [];
  const result = await bridge.compactCommand({
    chatId: 'own-chat', message: '/compact', history: [{ role: 'user', content: 'hi' }],
    onFrame: frame => frames.push(frame),
  });
  assert.deepEqual(result, { compact: true });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].chatId, 'own-chat');
  assert.deepEqual(frames.map(frame => frame.type), ['delta']);
});
