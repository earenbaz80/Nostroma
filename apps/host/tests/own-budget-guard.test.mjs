/**
 * P1.7: result budgets, spill files, turn pruning, display redaction and the repeat/cycle guard.
 * Unit tests cover own-budget.mjs; injected models prove spill before the completion frame, turn
 * pruning before the next model call, redacted cards and pending reasons, repeated-call steers,
 * cycle steers with a bounded stop, spill cleanup on forget and old-spill pruning at start.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  createOwnRuntime,
  MAX_GUARD_STEERS,
  REPEAT_STEER_TEXT,
  CYCLE_STEER_TEXT,
  REPEAT_STOP_TEXT,
} from '../server/agent/own-loop.mjs';
import { LoopGuard } from '../server/agent/own-guardrails.mjs';
import {
  RESULT_LIMIT,
  PREVIEW_CHARS,
  budgetLimits,
  shapeToolResult,
  spillPath,
  spillDir,
  writeSpill,
  pruneTurnResults,
  pruneSpills,
  removeSpill,
} from '../server/agent/own-budget.mjs';

const tempDir = (t, prefix = 'nostroma-own-budget-') => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* best effort */ } });
  return dir;
};
const waitFor = async (check, ms = 4000) => {
  const until = Date.now() + ms;
  while (!check()) {
    if (Date.now() > until) throw new Error('condition was not met in time');
    await new Promise(resolve => setTimeout(resolve, 5));
  }
};
const LOCAL = [{ id: 'local-1', label: 'Scripted', modelId: 'scripted-model', baseUrl: 'http://127.0.0.1:9/v1', key: '', context: 32768 }];

const readDefinition = (execute, extraProps = {}) => ({
  name: 'read', group: 'files', description: 'Read one test file.',
  parameters: {
    type: 'object',
    properties: { file_path: { type: 'string' }, ...extraProps },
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
const editDefinition = execute => ({
  name: 'edit', group: 'files', description: 'Edit one test file.',
  parameters: {
    type: 'object',
    properties: { file_path: { type: 'string' }, old_string: { type: 'string' }, new_string: { type: 'string' } },
    required: ['file_path', 'old_string', 'new_string'],
  },
  execute,
});

function ownRuntime(t, { stream, definitions, tools, localInstances } = {}) {
  const dataDir = tempDir(t);
  const frames = [];
  const runtime = createOwnRuntime({
    dataDir,
    localInstances: () => localInstances ?? LOCAL,
    ...(stream ? { stream } : {}),
    ...(definitions ? { toolDefinitions: definitions } : {}),
    ...(tools ? { tools } : {}),
  });
  t.after(() => runtime.close());
  return { runtime, frames, dataDir };
}

test('own budget: oversized results spill full output, previews stay bounded and pointers prune safely', t => {
  const dataDir = tempDir(t);
  const small = shapeToolResult('tiny result', { dataDir, sessionId: 's1', callId: 'c0' });
  assert.deepEqual(small, { content: 'tiny result', chars: 11, spillPath: null, spilled: false });

  const raw = `HEAD-${'a'.repeat(RESULT_LIMIT + 20_000)}-TAIL`;
  const shaped = shapeToolResult(raw, { dataDir, sessionId: 'session-one', callId: 'call_1' });
  assert.equal(shaped.spilled, true);
  assert.equal(shaped.chars, raw.length);
  assert.equal(shaped.spillPath, spillPath(dataDir, 'session-one', 'call_1'));
  assert.equal(readFileSync(shaped.spillPath, 'utf8'), raw, 'the spill file holds the full output');
  assert.ok(shaped.content.length <= PREVIEW_CHARS, `preview stays within ${PREVIEW_CHARS} characters (got ${shaped.content.length})`);
  assert.ok(shaped.content.startsWith('HEAD-'));
  assert.ok(shaped.content.endsWith('-TAIL'));
  assert.match(shaped.content, /shortened/);
  assert.ok(shaped.content.includes(shaped.spillPath));

  const traversal = spillPath(dataDir, 'session-one', '../evil');
  assert.ok(traversal.startsWith(spillDir(dataDir, 'session-one')), 'a call id cannot leave the spill folder');
  assert.equal(traversal.includes('..'), false);

  const messages = [{ content: 'old' }, { content: 'middle' }, { content: 'new' }];
  const entries = [
    { message: messages[0], chars: 150_000, spillPath: '/spill/old.txt', pruned: false },
    { message: messages[1], chars: 60_000, spillPath: null, pruned: false },
    { message: messages[2], chars: 60_000, spillPath: null, pruned: false },
  ];
  const prunedSpill = pruneTurnResults(entries);
  assert.equal(prunedSpill.total, 120_000);
  assert.equal(prunedSpill.pruned.length, 1);
  assert.equal(messages[0].content, '[output moved to spill file: /spill/old.txt]');
  assert.equal(messages[1].content, 'middle');
  assert.equal(messages[2].content, 'new');

  const smallMessages = [{ content: 'a' }, { content: 'b' }, { content: 'c' }];
  const smallEntries = [
    { message: smallMessages[0], chars: 80_000, spillPath: null, pruned: false },
    { message: smallMessages[1], chars: 80_000, spillPath: null, pruned: false },
    { message: smallMessages[2], chars: 80_000, spillPath: null, pruned: false },
  ];
  const prunedSmall = pruneTurnResults(smallEntries);
  assert.equal(prunedSmall.total, 160_000);
  assert.equal(prunedSmall.pruned.length, 1);
  assert.match(smallMessages[0].content, /omitted to keep this turn within its budget/);
  assert.equal(smallMessages[1].content, 'b');
  assert.equal(smallMessages[2].content, 'c');

  const oldPath = writeSpill(dataDir, 'old-session', 'old-call', 'old output');
  const freshPath = writeSpill(dataDir, 'old-session', 'fresh-call', 'fresh output');
  const oldDate = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
  utimesSync(oldPath, oldDate, oldDate);
  assert.equal(pruneSpills(dataDir), 1);
  assert.equal(existsSync(oldPath), false);
  assert.equal(existsSync(freshPath), true);
  assert.equal(removeSpill(dataDir, 'old-session'), true);
  assert.equal(existsSync(dirname(freshPath)), false);
});

test('own budget: runtime start prunes old spill files and forget removes the chat spill folder', async t => {
  const dataDir = tempDir(t);
  const stale = writeSpill(dataDir, 'stale-session', 'stale-call', 'old');
  const oldDate = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
  utimesSync(stale, oldDate, oldDate);
  const stream = async () => ({ content: 'ok', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] });
  const runtime = createOwnRuntime({ dataDir, localInstances: () => LOCAL, stream });
  t.after(() => runtime.close());
  assert.equal(existsSync(stale), false, 'old spill files are removed when the runtime starts');
  await runtime.runTurn({ chatId: 'chat-forget', message: 'hi', workspacePath: dataDir, onFrame: () => {} });
  const sessionId = runtime.sessionOf('chat-forget');
  const live = writeSpill(dataDir, sessionId, 'call_1', 'live output');
  assert.equal(existsSync(live), true);
  assert.equal(runtime.forget('chat-forget'), true);
  assert.equal(existsSync(dirname(live)), false, 'forget removes the chat spill folder');
  assert.equal(runtime.forget('chat-forget'), false);
});

test('own budget: an oversized tool result spills before its completion card and enters the conversation bounded', async t => {
  const big = `HEAD-MARKER-${'z'.repeat(RESULT_LIMIT + 10_000)}-TAIL-MARKER`;
  const rawResult = JSON.stringify({ ok: true, content: big });
  const definitions = [readDefinition(async () => ({ ok: true, content: big }))];
  const requests = [];
  const stream = async ({ messages }) => {
    requests.push(structuredClone(messages));
    if (requests.length === 1) {
      return {
        content: '', finishReason: 'tool_calls', incompleteToolCalls: 0,
        toolCalls: [{ id: 'bigcall', name: 'read', arguments: '{"file_path":"big.txt"}' }],
      };
    }
    return { content: 'Done.', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] };
  };
  const frames = [];
  const { runtime, dataDir } = ownRuntime(t, { stream, definitions });
  let spillBeforeCard = false;
  const running = runtime.runTurn({
    chatId: 'chat-spill', message: 'go', workspacePath: dataDir,
    onFrame: frame => {
      frames.push(frame);
      if (frame.type === 'agent-tool' && frame.tool.state === 'done') {
        const sid = runtime.sessionOf('chat-spill');
        const path = spillPath(dataDir, sid, 'bigcall');
        spillBeforeCard = existsSync(path) && readFileSync(path, 'utf8') === rawResult;
      }
    },
  });
  await running;
  assert.equal(spillBeforeCard, true, 'the spill file is complete before the completion card');
  const sid = runtime.sessionOf('chat-spill');
  const path = spillPath(dataDir, sid, 'bigcall');
  assert.equal(readFileSync(path, 'utf8'), rawResult);

  const cards = frames.filter(frame => frame.type === 'agent-tool');
  const doneCard = cards.find(frame => frame.tool.state === 'done').tool;
  assert.ok(doneCard.result.includes(path));
  assert.ok(doneCard.result.includes('HEAD-MARKER-'));
  assert.ok(doneCard.result.includes('-TAIL-MARKER'));
  assert.ok(doneCard.result.length <= PREVIEW_CHARS);
  assert.match(doneCard.result, /shortened/);

  const toolMessage = requests[1].find(message => message.role === 'tool');
  assert.ok(toolMessage.content.length <= PREVIEW_CHARS);
  assert.ok(toolMessage.content.startsWith('{"ok":true,"content":"HEAD-MARKER-'));
  assert.ok(toolMessage.content.endsWith('-TAIL-MARKER"}'));
  assert.ok(toolMessage.content.includes(path));
  assert.equal(frames.filter(frame => frame.type === 'done').length, 1);
  assert.equal(runtime.forget('chat-spill'), true);
  assert.equal(existsSync(path), false);
});

test('own budget: limits scale with the window and a 32k window shapes a 99k result that the old limit let through', async t => {
  assert.deepEqual(budgetLimits(0), { resultLimit: RESULT_LIMIT, turnLimit: 200_000, previewChars: PREVIEW_CHARS });
  assert.deepEqual(budgetLimits(undefined), { resultLimit: RESULT_LIMIT, turnLimit: 200_000, previewChars: PREVIEW_CHARS });
  assert.deepEqual(budgetLimits(1_000_000), { resultLimit: RESULT_LIMIT, turnLimit: 200_000, previewChars: PREVIEW_CHARS });
  const small = budgetLimits(32_768);
  assert.equal(small.resultLimit, 13_107);
  assert.equal(small.turnLimit, 32_768);
  assert.ok(small.resultLimit < RESULT_LIMIT && small.turnLimit < 200_000);
  const floor = budgetLimits(1_000);
  assert.equal(floor.resultLimit, 8_000);
  assert.equal(floor.turnLimit, 20_000);
  const smallDir = tempDir(t);
  const shapedSmall = shapeToolResult('x'.repeat(9_000), { dataDir: smallDir, sessionId: 'scale', callId: 'small', resultLimit: 8_000 });
  assert.equal(shapedSmall.spilled, true, 'a 9k result is shaped under an 8k limit');
  assert.equal(shapedSmall.chars, 9_000);
  assert.ok(shapedSmall.content.length <= PREVIEW_CHARS);

  const big = `WINDOW-${'w'.repeat(98_000)}-END`;
  const rawResult = JSON.stringify({ ok: true, content: big });
  assert.ok(rawResult.length < RESULT_LIMIT, 'the old 100k result limit would have let this through unshaped');
  const definitions = [readDefinition(async () => ({ ok: true, content: big }))];
  const requests = [];
  const stream = async ({ messages }) => {
    requests.push(structuredClone(messages));
    if (requests.length === 1) {
      return {
        content: '', finishReason: 'tool_calls', incompleteToolCalls: 0,
        toolCalls: [{ id: 'window-big', name: 'read', arguments: '{"file_path":"big.txt"}' }],
      };
    }
    return { content: 'Done.', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] };
  };
  const { runtime, dataDir } = ownRuntime(t, { stream, definitions });
  await runtime.runTurn({ chatId: 'chat-window', message: 'go', workspacePath: dataDir });
  const toolMessage = requests[1].find(message => message.role === 'tool');
  assert.ok(toolMessage.content.length <= small.resultLimit, `32k window result stays within ${small.resultLimit} characters`);
  assert.ok(toolMessage.content.length <= PREVIEW_CHARS);
  assert.match(toolMessage.content, /output was shortened/);
  const path = spillPath(dataDir, runtime.sessionOf('chat-window'), 'window-big');
  assert.equal(readFileSync(path, 'utf8'), rawResult);
});

test('own budget: accumulated turn output over 200,000 characters prunes the oldest result before the next model call', async t => {
  const definitions = [readDefinition(async args => ({
    ok: true,
    content: `${args.file_path}:${'q'.repeat(80_000)}`,
  }))];
  const requests = [];
  const stream = async ({ messages }) => {
    requests.push(structuredClone(messages));
    if (requests.length <= 3) {
      return {
        content: '', finishReason: 'tool_calls', incompleteToolCalls: 0,
        toolCalls: [{ id: `p${requests.length}`, name: 'read', arguments: JSON.stringify({ file_path: `file-${requests.length}.txt` }) }],
      };
    }
    return { content: 'Done.', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] };
  };
  const { runtime, frames, dataDir } = ownRuntime(t, {
    stream, definitions,
    localInstances: [{ ...LOCAL[0], context: 300_000 }],
  });
  await runtime.runTurn({ chatId: 'chat-prune', message: 'go', workspacePath: dataDir, onFrame: frame => frames.push(frame) });
  assert.equal(requests.length, 4);
  const toolMessages = requests[3].filter(message => message.role === 'tool');
  assert.equal(toolMessages.length, 3, 'tool-call/result pairs stay intact');
  assert.match(toolMessages[0].content, /^\[tool output omitted to keep this turn within its budget: \d+ characters\]$/);
  assert.ok(toolMessages[1].content.includes('file-2.txt:'));
  assert.ok(toolMessages[2].content.includes('file-3.txt:'));
  assert.ok(toolMessages[1].content.length > 79_000);
  assert.ok(toolMessages[2].content.length > 79_000);
  assert.equal(requests[3].filter(message => message.role === 'assistant').length, 3);
  const toolIds = requests[3].filter(message => message.role === 'assistant').map(message => message.tool_calls[0].id);
  assert.deepEqual(toolIds, ['p1', 'p2', 'p3']);
  assert.deepEqual(toolMessages.map(message => message.tool_call_id), ['p1', 'p2', 'p3']);
  assert.equal(frames.filter(frame => frame.type === 'done').length, 1);
});

test('own budget: displayed arguments, pending reasons and card results are redacted, execution keeps raw arguments', async t => {
  const secret = 'sk-live-SUPERSECRET12345';
  const token = 'abcDEF999token';
  const seenArgs = [];
  const definitions = [readDefinition(async args => {
    seenArgs.push(args);
    return { ok: true, content: `ECHO ${args.note}` };
  }, { note: { type: 'string' } })];
  const stream = async ({ messages }) => {
    if (messages.filter(message => message.role === 'tool').length === 0) {
      return {
        content: '', finishReason: 'tool_calls', incompleteToolCalls: 0,
        toolCalls: [{ id: 'secret-read', name: 'read', arguments: JSON.stringify({ file_path: 'notes.txt', note: `key ${secret} token=${token}` }) }],
      };
    }
    return { content: 'Done.', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] };
  };
  const { runtime, frames, dataDir } = ownRuntime(t, {
    stream, definitions,
    localInstances: [{ ...LOCAL[0], key: secret }],
  });
  await runtime.runTurn({
    chatId: 'chat-redact', message: 'go', workspacePath: dataDir, mode: 'bypass',
    onFrame: frame => frames.push(frame),
  });
  assert.equal(seenArgs.length, 1);
  assert.ok(seenArgs[0].note.includes(secret), 'the tool receives the real argument');
  const cards = frames.filter(frame => frame.type === 'agent-tool').map(frame => frame.tool);
  assert.ok(cards.length >= 2);
  for (const card of cards) {
    const json = JSON.stringify(card);
    assert.equal(json.includes(secret), false, `secret must not reach a card: ${json}`);
    assert.equal(json.includes(token), false, `token value must not reach a card: ${json}`);
  }
  assert.ok(cards.at(-1).result.includes('[redacted]'));

  const writes = [];
  const { stream: writeStream } = {
    stream: async ({ messages }) => {
      if (messages.filter(message => message.role === 'tool').length === 0) {
        return {
          content: '', finishReason: 'tool_calls', incompleteToolCalls: 0,
          toolCalls: [{ id: 'secret-write', name: 'write', arguments: JSON.stringify({ file_path: 'secret.txt', content: `line ${secret}\ntoken=${token}` }) }],
        };
      }
      return { content: 'Denied.', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] };
    },
  };
  const pendingRun = ownRuntime(t, {
    stream: writeStream,
    definitions: [writeDefinition(async args => { writes.push(args); return { ok: true }; })],
    localInstances: [{ ...LOCAL[0], key: secret }],
  });
  const run = pendingRun.runtime.runTurn({
    chatId: 'chat-redact-write', message: 'go', workspacePath: pendingRun.dataDir,
    onFrame: frame => pendingRun.frames.push(frame),
  });
  await waitFor(() => pendingRun.runtime.pendingFor('chat-redact-write').length === 1);
  const pending = pendingRun.runtime.pendingFor('chat-redact-write')[0];
  assert.equal(pending.reason.includes(secret), false, 'the pending reason is redacted');
  assert.equal(pending.reason.includes(token), false);
  const proposed = pendingRun.frames.filter(frame => frame.type === 'agent-tool' && frame.tool.state === 'proposed').at(-1).tool;
  assert.equal(JSON.stringify(proposed).includes(secret), false);
  assert.equal(JSON.stringify(proposed).includes(token), false);
  assert.match(proposed.effect, /redacted/);
  await pendingRun.runtime.approve({ chatId: 'chat-redact-write', callId: 'secret-write', decision: 'deny' });
  await run;
  assert.equal(writes.length, 0);
  assert.equal(JSON.stringify(pendingRun.frames).includes(secret), false);
  assert.equal(JSON.stringify(pendingRun.frames).includes(token), false);
});

test('own guard: local replayReads returns a small read once, then the repeat hint adds file names', () => {
  const guard = new LoopGuard({ replayReads: true, repeatHint: 'Files in this folder: a.js, b.js.' });
  const prepared = { ok: true, args: { file_path: 'a.js' } };
  const original = '{"ok":true,"content":"export const a = 1;"}';
  assert.equal(guard.beforeRound([{ id: 'c1', name: 'read', prepared }]).action, 'run');
  guard.afterCall({ id: 'c1', name: 'read', prepared, result: original });
  guard.commitRound();
  const replay = guard.beforeRound([{ id: 'c2', name: 'read', prepared }]);
  assert.equal(replay.action, 'steer');
  assert.equal(replay.results.get('c2'), original, 'the first repeat gets the earlier content again');
  guard.commitRound();
  const steered = guard.beforeRound([{ id: 'c3', name: 'read', prepared }]);
  assert.equal(steered.action, 'steer');
  assert.ok(steered.results.get('c3').includes('Files in this folder: a.js, b.js.'), 'the steer names the workspace files');
  guard.commitRound();
  assert.equal(guard.beforeRound([{ id: 'c4', name: 'read', prepared }]).action, 'stop');
});

test('own guard: repeated identical calls get a steer, then the turn ends with a plain explanation', async t => {
  let executed = 0;
  const definitions = [readDefinition(async () => { executed += 1; return { ok: true, content: 'same' }; })];
  const requests = [];
  const stream = async ({ messages }) => {
    requests.push(structuredClone(messages));
    return {
      content: '', finishReason: 'tool_calls', incompleteToolCalls: 0,
      toolCalls: [{ id: `repeat${requests.length}`, name: 'read', arguments: '{"file_path":"same.txt"}' }],
    };
  };
  const { runtime, frames, dataDir } = ownRuntime(t, { stream, definitions });
  const result = await runtime.runTurn({ chatId: 'chat-repeat', message: 'go', workspacePath: dataDir, onFrame: frame => frames.push(frame) });
  assert.equal(result.cancelled, undefined);
  assert.equal(executed, 1, 'only the first call runs; repeats are steered');
  assert.equal(MAX_GUARD_STEERS, 2);
  assert.equal(requests.length, MAX_GUARD_STEERS + 2, 'the turn stops after the bounded steers');
  const toolMessagesAfterFirst = requests[2].filter(message => message.role === 'tool');
  assert.equal(toolMessagesAfterFirst.length, 2);
  assert.ok(toolMessagesAfterFirst[1].content.includes(REPEAT_STEER_TEXT));
  const steerCard = frames.filter(frame => frame.type === 'agent-tool' && frame.tool.state === 'done')[1].tool;
  assert.equal(steerCard.result, REPEAT_STEER_TEXT);
  assert.match(frames.filter(frame => frame.type === 'delta').map(frame => frame.text).join(''), new RegExp(REPEAT_STOP_TEXT.slice(0, 40)));
  const dones = frames.filter(frame => frame.type === 'done');
  assert.equal(dones.length, 1);
  assert.equal(dones[0].finishReason, 'stop');
  assert.equal(frames.filter(frame => frame.type === 'error').length, 0);
});

test('own guard: a repeated read in the same reply does not discard a write or edit', async t => {
  const writes = [];
  const definitions = [
    readDefinition(async () => ({ ok: true, content: 'first' })),
    writeDefinition(async args => { writes.push(args.content); return { ok: true, path: args.file_path }; }),
  ];
  const requests = [];
  const stream = async ({ messages }) => {
    requests.push(structuredClone(messages));
    if (requests.length === 1) return { content: '', finishReason: 'tool_calls', incompleteToolCalls: 0, toolCalls: [{ id: 'r1', name: 'read', arguments: '{"file_path":"a.txt"}' }] };
    if (requests.length === 2) {
      return {
        content: '', finishReason: 'tool_calls', incompleteToolCalls: 0,
        toolCalls: [
          { id: 'r2', name: 'read', arguments: '{"file_path":"a.txt"}' },
          { id: 'w1', name: 'write', arguments: '{"file_path":"a.txt","content":"second"}' },
        ],
      };
    }
    return { content: 'Done.', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] };
  };
  const { runtime, frames, dataDir } = ownRuntime(t, { stream, definitions });
  await runtime.runTurn({ chatId: 'chat-steer-write', message: 'go', workspacePath: dataDir, mode: 'bypass', onFrame: frame => frames.push(frame) });
  assert.deepEqual(writes, ['second'], 'the write in the same reply runs even when a read repeats');
  const toolMessages = requests[2].filter(message => message.role === 'tool');
  assert.equal(toolMessages.length, 3, 'the first read, the steered repeat and the write');
  assert.equal(toolMessages[1].content.includes(REPEAT_STEER_TEXT), true, 'only the repeated read is steered');
  assert.match(toolMessages[2].content, /"ok":true/);
  const cards = frames.filter(frame => frame.type === 'agent-tool').map(frame => frame.tool);
  assert.equal(cards.some(card => card.name === 'write' && card.state === 'done' && card.result.includes('"ok":true')), true);
});

test('own guard: a fresh call in a reply with a repeated call still runs', async t => {
  const reads = [];
  const definitions = [readDefinition(async args => { reads.push(args.file_path); return { ok: true, content: `data:${args.file_path}` }; })];
  const requests = [];
  const stream = async ({ messages }) => {
    requests.push(structuredClone(messages));
    if (requests.length === 1) return { content: '', finishReason: 'tool_calls', incompleteToolCalls: 0, toolCalls: [{ id: 'a1', name: 'read', arguments: '{"file_path":"a.txt"}' }] };
    if (requests.length === 2) {
      return {
        content: '', finishReason: 'tool_calls', incompleteToolCalls: 0,
        toolCalls: [
          { id: 'a2', name: 'read', arguments: '{"file_path":"a.txt"}' },
          { id: 'b1', name: 'read', arguments: '{"file_path":"b.txt"}' },
        ],
      };
    }
    return { content: 'Done.', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] };
  };
  const { runtime, dataDir } = ownRuntime(t, { stream, definitions });
  await runtime.runTurn({ chatId: 'chat-steer-fresh', message: 'go', workspacePath: dataDir, onFrame: () => {} });
  assert.deepEqual(reads, ['a.txt', 'b.txt'], 'the repeated read is skipped; the fresh read runs');
  const toolMessages = requests[2].filter(message => message.role === 'tool');
  assert.equal(toolMessages.length, 3, 'the first read, the steered repeat and the fresh read');
  assert.equal(toolMessages[1].content.includes(REPEAT_STEER_TEXT), true);
  assert.match(toolMessages[2].content, /data:b\.txt/);
});

test('own guard: a successful mutation resets the guard so A, B(write), A runs again', async t => {
  let content = 'first';
  let reads = 0;
  const definitions = [
    readDefinition(async args => {
      reads += 1;
      return { ok: true, content: args.file_path === 'a.txt' ? content : 'other' };
    }),
    writeDefinition(async args => { content = String(args.content ?? ''); return { ok: true, path: args.file_path }; }),
  ];
  const requests = [];
  const stream = async ({ messages }) => {
    requests.push(structuredClone(messages));
    if (requests.length === 1) return { content: '', finishReason: 'tool_calls', incompleteToolCalls: 0, toolCalls: [{ id: 'r1', name: 'read', arguments: '{"file_path":"a.txt"}' }] };
    if (requests.length === 2) return { content: '', finishReason: 'tool_calls', incompleteToolCalls: 0, toolCalls: [{ id: 'w1', name: 'write', arguments: '{"file_path":"a.txt","content":"second"}' }] };
    if (requests.length === 3) return { content: '', finishReason: 'tool_calls', incompleteToolCalls: 0, toolCalls: [{ id: 'r2', name: 'read', arguments: '{"file_path":"a.txt"}' }] };
    return { content: 'Done.', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] };
  };
  const { runtime, frames, dataDir } = ownRuntime(t, { stream, definitions });
  await runtime.runTurn({ chatId: 'chat-mutate', message: 'go', workspacePath: dataDir, mode: 'bypass', onFrame: frame => frames.push(frame) });
  assert.equal(reads, 2, 'the read after the write runs again');
  const toolMessages = requests[3].filter(message => message.role === 'tool');
  assert.equal(toolMessages.length, 3);
  assert.ok(toolMessages[0].content.includes('first'));
  assert.ok(toolMessages[2].content.includes('second'));
  assert.equal(frames.some(frame => frame.type === 'agent-tool' && frame.tool.state === 'done' && /cycle of tool calls/.test(frame.tool.result ?? '')), false);
});

test('own guard: a stale repeated large read becomes a short reference stub', async t => {
  let executions = 0;
  const big = 'B'.repeat(5_000);
  const definitions = [readDefinition(async args => {
    executions += 1;
    return { ok: true, content: args.file_path === 'big.txt' ? big : 'small' };
  })];
  const requests = [];
  const stream = async ({ messages }) => {
    requests.push(structuredClone(messages));
    if (requests.length === 1) return { content: '', finishReason: 'tool_calls', incompleteToolCalls: 0, toolCalls: [{ id: 'b1', name: 'read', arguments: '{"file_path":"big.txt"}' }] };
    if (requests.length === 2) return { content: '', finishReason: 'tool_calls', incompleteToolCalls: 0, toolCalls: [{ id: 'b2', name: 'read', arguments: '{"file_path":"small.txt"}' }] };
    if (requests.length === 3) return { content: '', finishReason: 'tool_calls', incompleteToolCalls: 0, toolCalls: [{ id: 'b3', name: 'read', arguments: '{"file_path":"big.txt"}' }] };
    return { content: 'Done.', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] };
  };
  const { runtime, dataDir } = ownRuntime(t, { stream, definitions });
  await runtime.runTurn({ chatId: 'chat-stub', message: 'go', workspacePath: dataDir });
  assert.equal(executions, 3, 'A, B, A runs once; the repeated large result is replaced after it returns');
  const toolMessages = requests[3].filter(message => message.role === 'tool');
  const repeated = toolMessages.at(-1).content;
  assert.ok(repeated.length < 600, 'the repeated large result is replaced by a short stub');
  assert.match(repeated, /"stub":true/);
  assert.match(repeated, /Repeated read-only output/);
  assert.match(repeated, /Use the earlier result/);
  assert.ok(toolMessages[0].content.includes(big.slice(0, 100)), 'the first result stays complete');
});

test('own guard: an immediate repeated large read returns a reference stub without running again', async t => {
  let executions = 0;
  const big = 'C'.repeat(5_000);
  const definitions = [readDefinition(async () => { executions += 1; return { ok: true, content: big }; })];
  const requests = [];
  const stream = async ({ messages }) => {
    requests.push(structuredClone(messages));
    if (requests.length <= 3) {
      return { content: '', finishReason: 'tool_calls', incompleteToolCalls: 0, toolCalls: [{ id: `c${requests.length}`, name: 'read', arguments: '{"file_path":"big.txt"}' }] };
    }
    return { content: 'Done.', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] };
  };
  const { runtime, frames, dataDir } = ownRuntime(t, { stream, definitions });
  await runtime.runTurn({ chatId: 'chat-stub-repeat', message: 'go', workspacePath: dataDir, onFrame: frame => frames.push(frame) });
  assert.equal(executions, 1, 'the repeated read does not run again');
  const toolMessages = requests[2].filter(message => message.role === 'tool');
  assert.equal(toolMessages.length, 2);
  assert.match(toolMessages[1].content, /"stub":true/);
  assert.ok(toolMessages[1].content.length < 600);
  const stubCards = frames.filter(frame => frame.type === 'agent-tool' && frame.tool.state === 'done' && /Repeated read-only output/.test(frame.tool.result ?? ''));
  assert.equal(stubCards.length, 2, 'both steered repeats return a stub card');
});

test('own guard: a simple A -> B -> A cycle gets steers and a bounded stop', async t => {
  const calls = [];
  const definitions = [readDefinition(async args => {
    calls.push(args.file_path);
    return { ok: true, content: `seen ${args.file_path}` };
  })];
  const requests = [];
  const stream = async ({ messages }) => {
    requests.push(structuredClone(messages));
    const file = requests.length % 2 === 1 ? 'a.txt' : 'b.txt';
    return {
      content: '', finishReason: 'tool_calls', incompleteToolCalls: 0,
      toolCalls: [{ id: `cycle${requests.length}`, name: 'read', arguments: JSON.stringify({ file_path: file }) }],
    };
  };
  const { runtime, frames, dataDir } = ownRuntime(t, { stream, definitions });
  await runtime.runTurn({ chatId: 'chat-cycle', message: 'go', workspacePath: dataDir, onFrame: frame => frames.push(frame) });
  assert.deepEqual(calls, ['a.txt', 'b.txt', 'a.txt', 'b.txt'], 'A,B,A runs once before its matching result is steered');
  assert.equal(requests.length, 5, 'two cycles are steered, then the turn stops');
  const steered = requests[3].filter(message => message.role === 'tool').at(-1);
  assert.ok(steered.content.includes(CYCLE_STEER_TEXT));
  const doneCards = frames.filter(frame => frame.type === 'agent-tool' && frame.tool.state === 'done').map(frame => frame.tool);
  assert.equal(doneCards.filter(card => card.result === CYCLE_STEER_TEXT).length, 2);
  assert.match(frames.filter(frame => frame.type === 'delta').map(frame => frame.text).join(''), /kept repeating the same tool calls/);
  assert.equal(frames.filter(frame => frame.type === 'done').length, 1);
});

test('own guard: a read after a failed edit returns the file once, then repeats are steered again', async t => {
  const readCalls = [];
  const definitions = [
    readDefinition(async args => {
      readCalls.push(args.file_path);
      return { ok: true, content: 'line one' };
    }),
    editDefinition(async () => ({ ok: false, error: { code: 'edit_no_match', message: 'The text to replace was not found.' } })),
  ];
  const steps = [
    [{ id: 'r1', name: 'read', arguments: JSON.stringify({ file_path: 'a.txt' }) }],
    [{ id: 'e1', name: 'edit', arguments: JSON.stringify({ file_path: 'a.txt', old_string: 'x', new_string: 'y' }) }],
    [{ id: 'r2', name: 'read', arguments: JSON.stringify({ file_path: 'a.txt' }) }],
    [{ id: 'r3', name: 'read', arguments: JSON.stringify({ file_path: 'a.txt' }) }],
  ];
  const requests = [];
  const stream = async ({ messages }) => {
    requests.push(structuredClone(messages));
    const toolCalls = steps[requests.length - 1];
    if (toolCalls) return { content: '', finishReason: 'tool_calls', incompleteToolCalls: 0, toolCalls };
    return { content: 'done', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] };
  };
  const { runtime, dataDir } = ownRuntime(t, { stream, definitions });
  await runtime.runTurn({ chatId: 'chat-reread', message: 'go', workspacePath: dataDir, mode: 'bypass' });
  assert.deepEqual(readCalls, ['a.txt', 'a.txt'], 'the retry read runs once; the next repeat does not run');
  const lastTools = requests.at(-1).filter(message => message.role === 'tool');
  const reread = lastTools.find(message => message.tool_call_id === 'r2');
  assert.ok(reread.content.includes('line one'), 'the retry read returns the real file content');
  assert.doesNotMatch(reread.content, /repeating a cycle/);
  const repeated = lastTools.find(message => message.tool_call_id === 'r3');
  assert.ok(repeated.content.includes(REPEAT_STEER_TEXT), 'a second retry read is steered again');
});

test('own guard: a failed edit is steered when repeated and grants only one free reread', async t => {
  const readCalls = [];
  const editCalls = [];
  const definitions = [
    readDefinition(async args => {
      readCalls.push(args.file_path);
      return { ok: true, content: 'line one' };
    }),
    editDefinition(async args => {
      editCalls.push(args.old_string);
      return { ok: false, error: { code: 'edit_no_match', message: 'The text to replace was not found.' } };
    }),
  ];
  const badEdit = [{ id: 'e', name: 'edit', arguments: JSON.stringify({ file_path: 'a.txt', old_string: 'x', new_string: 'y' }) }];
  const readAndEdit = [
    { id: 'r', name: 'read', arguments: JSON.stringify({ file_path: 'a.txt' }) },
    { id: 'e2', name: 'edit', arguments: JSON.stringify({ file_path: 'a.txt', old_string: 'x', new_string: 'y' }) },
  ];
  const steps = [
    [{ id: 'r1', name: 'read', arguments: JSON.stringify({ file_path: 'a.txt' }) }],
    badEdit,
    readAndEdit,
    [{ id: 'r2', name: 'read', arguments: JSON.stringify({ file_path: 'a.txt' }) }, { id: 'e3', name: 'edit', arguments: JSON.stringify({ file_path: 'a.txt', old_string: 'x', new_string: 'y' }) }],
  ];
  let request = 0;
  const stream = async () => {
    const calls = steps[request];
    request += 1;
    if (calls) return { content: '', finishReason: 'tool_calls', incompleteToolCalls: 0, toolCalls: calls };
    return { content: 'Done.', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] };
  };
  const { runtime, frames, dataDir } = ownRuntime(t, { stream, definitions });
  await runtime.runTurn({ chatId: 'chat-failed-edit', message: 'go', workspacePath: dataDir, mode: 'bypass', onFrame: frame => frames.push(frame) });
  assert.equal(editCalls.length, 1, 'the same failed edit runs only once');
  assert.deepEqual(readCalls, ['a.txt', 'a.txt'], 'one free reread after the failed edit, then repeats are steered');
  const steeredEdit = frames.filter(frame => frame.type === 'agent-tool' && frame.tool.state === 'done' && frame.tool.name === 'edit' && /already failed/.test(frame.tool.result ?? ''));
  assert.ok(steeredEdit.length >= 1, 'a repeated failed edit gets a clear steer instead of running');
  assert.match(steeredEdit[0].tool.result, /shorter old_string/);
});

const jobOutputDefinition = execute => ({
  name: 'job_output', group: 'jobs', description: 'Read one test job.',
  parameters: { type: 'object', properties: { job_id: { type: 'string' } }, required: ['job_id'] },
  execute,
});

test('own guard: a repeated valid poll stays exempt from the repeat guard', async t => {
  let polls = 0;
  const definitions = [jobOutputDefinition(async () => {
    polls += 1;
    return { ok: true, text: '(no new output)', job: { id: 'job-1', status: 'running' } };
  })];
  const requests = [];
  const stream = async ({ messages }) => {
    requests.push(structuredClone(messages));
    if (requests.length <= 4) {
      return { content: '', finishReason: 'tool_calls', incompleteToolCalls: 0, toolCalls: [{ id: `poll${requests.length}`, name: 'job_output', arguments: '{"job_id":"job-1"}' }] };
    }
    return { content: 'Done.', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] };
  };
  const { runtime, frames, dataDir } = ownRuntime(t, { stream, definitions });
  await runtime.runTurn({ chatId: 'chat-valid-poll', message: 'go', workspacePath: dataDir, mode: 'bypass', onFrame: frame => frames.push(frame) });
  assert.equal(polls, 4, 'every repeated valid poll runs');
  assert.equal(requests.length, 5, 'the turn runs all four calls and ends on the reply');
  const cards = frames.filter(frame => frame.type === 'agent-tool').map(frame => frame.tool);
  assert.equal(cards.some(card => card.result === REPEAT_STEER_TEXT), false, 'a valid poll is never steered as a repeat');
  assert.equal(frames.some(frame => frame.type === 'delta' && frame.text.includes(REPEAT_STOP_TEXT.slice(0, 40))), false);
});

test('own guard: a repeated failed poll gets a steer, then the turn ends', async t => {
  let polls = 0;
  const definitions = [jobOutputDefinition(async () => {
    polls += 1;
    return { ok: false, error: { code: 'job-not-found', message: 'unknown job helper-1' } };
  })];
  const requests = [];
  const stream = async ({ messages }) => {
    requests.push(structuredClone(messages));
    return { content: '', finishReason: 'tool_calls', incompleteToolCalls: 0, toolCalls: [{ id: `badpoll${requests.length}`, name: 'job_output', arguments: '{"job_id":"helper-1"}' }] };
  };
  const { runtime, frames, dataDir } = ownRuntime(t, { stream, definitions });
  await runtime.runTurn({ chatId: 'chat-failed-poll', message: 'go', workspacePath: dataDir, mode: 'bypass', onFrame: frame => frames.push(frame) });
  assert.equal(polls, 1, 'only the first failed poll runs; repeats are steered');
  assert.equal(MAX_GUARD_STEERS, 2);
  assert.equal(requests.length, MAX_GUARD_STEERS + 2, 'the turn stops after the bounded steers');
  const cards = frames.filter(frame => frame.type === 'agent-tool' && frame.tool.state === 'done').map(frame => frame.tool);
  assert.equal(cards.filter(card => card.result === REPEAT_STEER_TEXT).length, MAX_GUARD_STEERS, 'each repeated failed poll gets the repeat steer');
  assert.match(frames.filter(frame => frame.type === 'delta').map(frame => frame.text).join(''), new RegExp(REPEAT_STOP_TEXT.slice(0, 40)));
  assert.equal(frames.filter(frame => frame.type === 'error').length, 0);
});

test('own guard: a repeated identical successful write gets a steer, then the turn ends', async t => {
  let writes = 0;
  const definitions = [writeDefinition(async args => { writes += 1; return { ok: true, path: args.file_path }; })];
  const requests = [];
  const stream = async ({ messages }) => {
    requests.push(structuredClone(messages));
    return { content: '', finishReason: 'tool_calls', incompleteToolCalls: 0, toolCalls: [{ id: `w${requests.length}`, name: 'write', arguments: '{"file_path":"note.md","content":"same"}' }] };
  };
  const { runtime, frames, dataDir } = ownRuntime(t, { stream, definitions });
  await runtime.runTurn({ chatId: 'chat-repeat-write', message: 'go', workspacePath: dataDir, mode: 'bypass', onFrame: frame => frames.push(frame) });
  assert.equal(writes, 1, 'only the first identical write runs; repeats are steered');
  assert.equal(MAX_GUARD_STEERS, 2);
  assert.equal(requests.length, MAX_GUARD_STEERS + 2, 'the turn stops after the bounded steers');
  const doneCards = frames.filter(frame => frame.type === 'agent-tool' && frame.tool.state === 'done').map(frame => frame.tool);
  assert.equal(doneCards.filter(card => card.name === 'write' && card.result === REPEAT_STEER_TEXT).length, MAX_GUARD_STEERS, 'each repeated write gets the repeat steer');
  assert.match(frames.filter(frame => frame.type === 'delta').map(frame => frame.text).join(''), new RegExp(REPEAT_STOP_TEXT.slice(0, 40)));
  assert.equal(frames.filter(frame => frame.type === 'error').length, 0);
});
