/**
 * P2.2: large file writes stream as draft frames and a length-cut reply is announced, nudged
 * at most twice, and never loses a file silently or executes a half-written call.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAgentBridge } from '../server/agent/agent-bridge.mjs';
import { createOwnRuntime, MAX_CUT_RETRIES } from '../server/agent/own-loop.mjs';
import { streamChat } from '../server/agent/own-model.mjs';
import { startScriptedWorker } from './helpers/scripted-worker.mjs';

const tempDir = (t, prefix = 'nostroma-own-cut-') => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* best effort */ } });
  return dir;
};
const envOwn = () => {
  const { NOSTROMA_AGENT: _ignored, ...env } = process.env;
  return { ...env, NOSTROMA_AGENT: 'own' };
};
const localScripted = worker => [{ id: 'local-1', label: 'Scripted', modelId: 'scripted-model', baseUrl: worker.url, key: '', context: 32768 }];
const LOCAL = [{ id: 'local-1', label: 'Scripted', modelId: 'scripted-model', baseUrl: 'http://127.0.0.1:9/v1', key: '', context: 32768 }];

test('own model: tool-call deltas are forwarded for draft previews and length cuts stay incomplete', async t => {
  const worker = await startScriptedWorker({ chunkDelayMs: 1 });
  t.after(() => worker.close());
  const target = { baseUrl: worker.url, modelId: 'scripted-model' };
  const pieces = [];
  const cut = await streamChat({
    target, messages: [{ role: 'user', content: 'SCRIPT:cutwrite big.txt' }],
    onToolCallDelta: piece => pieces.push(piece),
  });
  assert.equal(cut.finishReason, 'length');
  assert.deepEqual(cut.toolCalls, []);
  assert.equal(cut.incompleteToolCalls, 1);
  assert.equal(cut.usage.completion_tokens, 19660);
  assert.ok(pieces.length > 3);
  assert.equal(pieces[0].id, 'call_1');
  assert.equal(pieces[0].name, 'write');
  assert.equal(pieces[0].argsDelta, '');
  assert.ok(pieces.map(piece => piece.argsDelta).join('').includes('"file_path":"big.txt"'));
  assert.ok(pieces.every(piece => piece.argumentsDelta === piece.argsDelta));
});

test('own draft: a large write streams growing draft frames and the stored file matches the final write', async t => {
  const workspace = tempDir(t);
  const dataDir = tempDir(t);
  const content = `${Array.from({ length: 80 }, (_, i) => `line ${i + 1}: alpha beta gamma delta`).join('\n')}\nEND-MARKER`;
  const argsJson = JSON.stringify({ file_path: 'big.txt', content });
  const chunks = argsJson.match(/[\s\S]{1,40}/g);
  let clock = 1000;
  let calls = 0;
  const frames = [];
  const stream = async ({ onToolCallDelta }) => {
    calls += 1;
    if (calls === 1) {
      onToolCallDelta({ index: 0, id: 'w1', name: 'write', argsDelta: '' });
      for (const chunk of chunks) {
        clock += 250;
        onToolCallDelta({ index: 0, id: 'w1', name: 'write', argsDelta: chunk });
      }
      return {
        content: '', finishReason: 'tool_calls', incompleteToolCalls: 0,
        toolCalls: [{ id: 'w1', name: 'write', arguments: argsJson }],
      };
    }
    return { content: 'Done.', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] };
  };
  const runtime = createOwnRuntime({
    dataDir, localInstances: () => LOCAL, stream, now: () => clock,
  });
  t.after(() => runtime.close());
  const result = await runtime.runTurn({
    chatId: 'chat-draft', message: 'write it', workspacePath: workspace, mode: 'bypass',
    onFrame: frame => frames.push(frame),
  });
  assert.equal(result.error, undefined);
  assert.equal(calls, 2);
  assert.equal(readFileSync(join(workspace, 'big.txt'), 'utf8'), content, 'the stored file matches the final write');

  const drafts = frames.filter(frame => frame.type === 'agent-tool-draft').map(frame => frame.draft);
  const live = drafts.filter(draft => !draft.done);
  assert.ok(live.length >= 3, `a growing write showed ${live.length} live draft frames`);
  assert.equal(live[0].name, 'write');
  assert.equal(live[0].scope, 'write');
  assert.equal(live[0].verb, 'Writing a file');
  const lastLive = live.at(-1);
  assert.equal(lastLive.target, 'big.txt');
  assert.ok(lastLive.bytes > 1000);
  assert.ok(lastLive.lines > 50);
  assert.ok(lastLive.preview.includes('END-MARKER'), 'the tail of the text is previewed');
  assert.ok(live.every((draft, index) => index === 0 || draft.bytes > live[index - 1].bytes), 'the draft grows as text arrives');
  const closed = drafts.find(draft => draft.done && !draft.lost);
  assert.ok(closed, 'the draft closes when the call is complete');
  assert.equal(closed.bytes, argsJson.length);
  assert.equal(closed.preview, '');
  assert.equal(drafts.filter(draft => draft.lost).length, 0);
  const cards = frames.filter(frame => frame.type === 'agent-tool');
  assert.ok(cards.length >= 2);
  assert.equal(cards.at(-1).tool.state, 'done');
  assert.equal(cards.at(-1).tool.name, 'write');
  assert.equal(frames.filter(frame => frame.type === 'done').length, 1);
});

test('own cut: a cut write is announced, nudged once, then the small write lands on disk', async t => {
  const worker = await startScriptedWorker({ chunkDelayMs: 2 });
  t.after(() => worker.close());
  const dataDir = tempDir(t);
  const ws = join(dataDir, 'ws');
  mkdirSync(ws);
  const bridge = createAgentBridge({
    dataDir, localInstances: () => localScripted(worker), connections: () => [], env: envOwn(),
  });
  t.after(() => bridge.close());
  const frames = [];
  const result = await bridge.runTurn({
    chatId: 'chat-cutwrite', message: 'SCRIPT:cutwrite big.txt', workspacePath: ws, mode: 'bypass',
    onFrame: frame => frames.push(frame),
  });
  assert.equal(result.error, undefined);
  assert.equal(result.cancelled, undefined);
  assert.equal(frames.filter(frame => frame.type === 'error').length, 0);
  const notes = frames.filter(frame => frame.type === 'delta' && frame.noteReason === 'cut');
  assert.equal(notes.length, 1);
  assert.match(notes[0].text, /reached its length limit \(19,660 tokens\) while writing big\.txt/);
  assert.match(notes[0].text, /that write did not happen\. I asked the assistant to look at what is on disk and write the rest in smaller parts/);
  assert.equal(worker.requests.length, 3, 'the cut reply, the nudged write and the closing words');
  assert.ok(worker.requests[1].raw.includes('cut off by the output limit'), 'the retry carries the smaller-parts nudge');
  assert.equal(worker.requests[2].lastRole, 'tool');
  assert.equal(existsSync(join(ws, 'big.txt')), true);
  assert.equal(readFileSync(join(ws, 'big.txt'), 'utf8'), 'entry 0001\nentry 0002\n');
  const text = frames.filter(frame => frame.type === 'delta').map(frame => frame.text).join('');
  assert.match(text, /Written in parts/);
  const done = frames.filter(frame => frame.type === 'done').at(-1);
  assert.equal(done.finishReason, 'stop');
  const drafts = frames.filter(frame => frame.type === 'agent-tool-draft').map(frame => frame.draft);
  assert.ok(drafts.some(draft => !draft.done && draft.name === 'write'), 'a write draft opens while the model names the call');
  const lost = drafts.find(draft => draft.done && draft.lost);
  assert.ok(lost, 'the cut draft is taken down');
  assert.equal(lost.name, 'write');
  assert.equal(lost.target, 'big.txt');
  assert.ok(lost.bytes > 1000);
  assert.equal(drafts.some(draft => draft.done && !draft.lost && draft.target === 'big.txt' && draft.bytes > 1000), false, 'the cut call itself never completes');
  const card = frames.filter(frame => frame.type === 'agent-tool' && frame.tool.name === 'write').at(-1);
  assert.equal(card.tool.state, 'done');
});

test(`own cut: a reply cut every time is retried ${MAX_CUT_RETRIES} times and ends on length with a plain sentence`, async t => {
  const worker = await startScriptedWorker({ chunkDelayMs: 2 });
  t.after(() => worker.close());
  const dataDir = tempDir(t);
  const ws = join(dataDir, 'ws');
  mkdirSync(ws);
  const bridge = createAgentBridge({
    dataDir, localInstances: () => localScripted(worker), connections: () => [], env: envOwn(),
  });
  t.after(() => bridge.close());
  const frames = [];
  await bridge.runTurn({
    chatId: 'chat-cutalways', message: 'SCRIPT:cutalways big.txt', workspacePath: ws, mode: 'bypass',
    onFrame: frame => frames.push(frame),
  });
  assert.equal(worker.requests.length, MAX_CUT_RETRIES + 1);
  assert.equal(frames.filter(frame => frame.type === 'error').length, 0);
  const notes = frames.filter(frame => frame.type === 'delta' && frame.noteReason === 'cut');
  assert.equal(notes.length, MAX_CUT_RETRIES + 1, 'one sentence per cut');
  assert.match(notes.at(-1).text, /that write did not happen\. Say “continue”/);
  const dones = frames.filter(frame => frame.type === 'done');
  assert.equal(dones.length, 1);
  assert.equal(dones[0].finishReason, 'length');
  assert.equal(dones[0].cut.tokens, 19660);
  assert.equal(dones[0].cut.calls[0].name, 'write');
  assert.equal(dones[0].cut.calls[0].target, 'big.txt');
  assert.ok(dones[0].cut.calls[0].bytes > 1000);
  assert.equal(existsSync(join(ws, 'big.txt')), false, 'nothing half-written is left behind');
  const lost = frames.filter(frame => frame.type === 'agent-tool-draft' && frame.draft.done && frame.draft.lost);
  assert.equal(lost.length, MAX_CUT_RETRIES + 1);
  assert.ok(lost.every(frame => frame.draft.target === 'big.txt' && frame.draft.bytes > 1000));
  assert.equal(frames.filter(frame => frame.type === 'agent-tool').length, 0, 'no tool call ran');
});

test('own cut: a cut text reply is nudged once and the continuing answer finishes normally', async t => {
  const dataDir = tempDir(t);
  const requests = [];
  let calls = 0;
  const stream = async ({ messages, onDelta }) => {
    requests.push(structuredClone(messages));
    calls += 1;
    if (calls === 1) {
      onDelta('Half an answer');
      return { content: 'Half an answer', finishReason: 'length', incompleteToolCalls: 0, toolCalls: [], usage: { completion_tokens: 500 } };
    }
    onDelta(' and the rest.');
    return { content: ' and the rest.', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] };
  };
  const runtime = createOwnRuntime({ dataDir, localInstances: () => LOCAL, stream });
  t.after(() => runtime.close());
  const frames = [];
  await runtime.runTurn({ chatId: 'chat-cut-text', message: 'go', workspacePath: dataDir, onFrame: frame => frames.push(frame) });
  assert.equal(calls, 2);
  assert.equal(requests[1].at(-2).role, 'assistant');
  assert.equal(requests[1].at(-2).content, 'Half an answer');
  assert.equal(requests[1].at(-1).role, 'user');
  assert.match(requests[1].at(-1).content, /cut off by the output limit/);
  const notes = frames.filter(frame => frame.type === 'delta' && frame.noteReason === 'cut');
  assert.equal(notes.length, 1);
  assert.match(notes[0].text, /I asked the assistant to carry on/);
  const text = frames.filter(frame => frame.type === 'delta' && !frame.noteReason).map(frame => frame.text).join('');
  assert.equal(text, 'Half an answer and the rest.');
  const done = frames.filter(frame => frame.type === 'done').at(-1);
  assert.equal(done.finishReason, 'stop');
  assert.equal(frames.filter(frame => frame.type === 'done').length, 1);
});
