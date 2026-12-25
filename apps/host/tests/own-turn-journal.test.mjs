/**
 * state-1: durable turn journal and resume. The journal is atomic; a turn killed by SIGKILL in
 * the middle of a tool call resumes in a new runtime without running that tool again; a pending
 * round with some saved results keeps them and answers only the unfinished calls as interrupted.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createTurnJournal } from '../server/agent/own-turn-journal.mjs';
import { createOwnRuntime } from '../server/agent/own-loop.mjs';
import { startScriptedWorker } from './helpers/scripted-worker.mjs';

const tempDir = (t, prefix = 'nostroma-own-journal-') => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* best effort */ } });
  return dir;
};
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const waitFor = async (check, ms = 10_000) => {
  const until = Date.now() + ms;
  while (!check()) {
    if (Date.now() > until) throw new Error('condition was not met in time');
    await delay(20);
  }
};
const LOCAL = [{ id: 'local-1', label: 'Scripted', modelId: 'scripted-model', baseUrl: 'http://127.0.0.1:9/v1', key: '', context: 32768 }];

test('turn journal: saves atomically per chat, loads, lists and removes, including unusual chat ids', t => {
  const dataDir = tempDir(t);
  const journal = createTurnJournal({ dataDir });
  const saved = journal.save('chat-a', { status: 'running', messages: [{ role: 'user', content: 'hi' }] });
  assert.equal(saved.chatId, 'chat-a');
  assert.equal(journal.load('chat-a').status, 'running');
  assert.deepEqual(journal.load('chat-a').messages, [{ role: 'user', content: 'hi' }]);

  journal.save('chat/with:odd id', { status: 'done' });
  const odd = journal.load('chat/with:odd id');
  assert.equal(odd.status, 'done');
  assert.equal(odd.chatId, 'chat/with:odd id');
  assert.ok(odd.updatedAt);

  const list = journal.list();
  assert.equal(list.length, 2);
  assert.deepEqual(list.map(entry => entry.chatId).sort(), ['chat-a', 'chat/with:odd id']);
  journal.remove('chat-a');
  assert.equal(journal.load('chat-a'), null);
  assert.equal(journal.list().length, 1);
});

test('turn journal: a frozen pending round keeps saved results and marks only unfinished calls as interrupted', async t => {
  const dataDir = tempDir(t);
  const workspace = tempDir(t);
  const journal = createTurnJournal({ dataDir });
  journal.save('chat-seed', {
    status: 'running', requestId: 'req-seed', sessionId: 'sess-seed', message: 'go',
    workspacePath: workspace, choice: null, mode: 'bypass',
    messages: [{ role: 'system', content: 'sys' }, { role: 'user', content: 'go' }],
    pendingRound: {
      content: '',
      calls: [
        { id: 'call_a', name: 'read', argsText: '{"file_path":"a.txt"}' },
        { id: 'call_b', name: 'write', argsText: '{"file_path":"b.txt","content":"x"}' },
      ],
      results: { call_a: '{"ok":true,"saved":true}' },
    },
  });
  const executed = [];
  const requests = [];
  const stream = async ({ messages }) => {
    requests.push(messages);
    return { content: 'Recovered.', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] };
  };
  const runtime = createOwnRuntime({
    dataDir, stream,
    localInstances: () => LOCAL,
    toolDefinitions: [
      { name: 'read', group: 'files', description: 'read', parameters: { type: 'object', properties: { file_path: { type: 'string' } }, required: ['file_path'] }, execute: async args => { executed.push(args); return { ok: true }; } },
      { name: 'write', group: 'files', description: 'write', parameters: { type: 'object', properties: { file_path: { type: 'string' }, content: { type: 'string' } }, required: ['file_path', 'content'] }, execute: async args => { executed.push(args); return { ok: true }; } },
    ],
  });
  t.after(() => runtime.close());
  assert.equal(runtime.hasInterruptedTurns(), true);
  const results = await runtime.resumeInterrupted();
  assert.equal(results.length, 1);
  assert.equal(results[0].chatId, 'chat-seed');
  assert.equal(results[0].status, 'done');
  assert.equal(executed.length, 0, 'no tool from the saved round runs again');
  assert.equal(requests.length, 1);
  const toolMessages = requests[0].filter(message => message.role === 'tool');
  assert.equal(toolMessages.length, 2);
  assert.equal(toolMessages.find(message => message.tool_call_id === 'call_a').content, '{"ok":true,"saved":true}');
  assert.match(toolMessages.find(message => message.tool_call_id === 'call_b').content, /"code":"interrupted"/);
  const saved = journal.load('chat-seed');
  assert.equal(saved.status, 'done');
  assert.equal(saved.content, 'Recovered.');
  assert.equal(runtime.hasInterruptedTurns(), false);
});

test('turn journal: a host killed with SIGKILL mid-tool resumes without running the side effect twice', async t => {
  const worker = await startScriptedWorker({ chunkDelayMs: 5 });
  t.after(() => worker.close());
  const base = tempDir(t);
  const dataDir = join(base, 'data');
  const workspace = join(base, 'work');
  mkdirSync(workspace, { recursive: true });
  const marker = join(base, 'side-effects.txt');
  const scriptFile = join(base, 'child.mjs');
  const ownLoopUrl = pathToFileURL(join(import.meta.dirname, '..', 'server', 'agent', 'own-loop.mjs')).href;
  writeFileSync(scriptFile, `
import { appendFileSync } from 'node:fs';
import { createOwnRuntime } from ${JSON.stringify(ownLoopUrl)};
const runtime = createOwnRuntime({
  dataDir: process.env.DATA_DIR,
  localInstances: () => [{ id: 'local-1', label: 'Scripted', modelId: 'scripted-model', baseUrl: process.env.WORKER_URL, key: '', context: 32768 }],
  log: () => {},
  toolDefinitions: [{
    name: 'write', group: 'files', description: 'Write one test file.',
    parameters: { type: 'object', properties: { file_path: { type: 'string' }, content: { type: 'string' } }, required: ['file_path', 'content'] },
    execute: async () => { appendFileSync(process.env.MARKER, 'ran\\n'); await new Promise(resolve => setTimeout(resolve, 60000)); return { ok: true }; },
  }],
});
await runtime.runTurn({ chatId: 'chat-kill', message: 'SCRIPT:call write {"file_path":"x.txt","content":"hi"}', workspacePath: process.env.WORKSPACE, mode: 'bypass', onFrame: () => {} });
`);
  const child = spawn(process.execPath, [scriptFile], {
    cwd: base,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      DATA_DIR: dataDir,
      WORKSPACE: workspace,
      MARKER: marker,
      WORKER_URL: worker.url,
    },
  });
  let childErr = '';
  child.stderr.on('data', chunk => { childErr += chunk.toString('utf8'); });
  const exited = new Promise(resolve => child.on('exit', (code, signal) => resolve({ code, signal })));
  t.after(() => { try { child.kill('SIGKILL'); } catch { /* already gone */ } });

  const journalFile = join(dataDir, 'agent', 'own', 'turns', 'chat-kill.json');
  await waitFor(() => {
    if (!existsSync(journalFile) || !existsSync(marker)) return false;
    try {
      const entry = JSON.parse(readFileSync(journalFile, 'utf8'));
      return entry.status === 'running' && entry.pendingRound?.calls?.length === 1 && readFileSync(marker, 'utf8').includes('ran');
    } catch { return false; }
  });
  assert.equal(child.exitCode, null, `child should still be running: ${childErr}`);
  child.kill('SIGKILL');
  await exited;
  assert.equal(readFileSync(marker, 'utf8').trim().split('\n').length, 1, 'the tool ran once before the kill');

  const executedOnResume = [];
  const runtime = createOwnRuntime({
    dataDir,
    localInstances: () => [{ id: 'local-1', label: 'Scripted', modelId: 'scripted-model', baseUrl: worker.url, key: '', context: 32768 }],
    log: () => {},
    toolDefinitions: [{
      name: 'write', group: 'files', description: 'Write one test file.',
      parameters: { type: 'object', properties: { file_path: { type: 'string' }, content: { type: 'string' } }, required: ['file_path', 'content'] },
      execute: async args => { executedOnResume.push(args); return { ok: true }; },
    }],
  });
  t.after(() => runtime.close());
  assert.equal(runtime.hasInterruptedTurns(), true);
  const results = await runtime.resumeInterrupted();
  assert.equal(results.length, 1);
  assert.equal(results[0].status, 'done');
  assert.equal(executedOnResume.length, 0, 'the interrupted write is not executed a second time');
  assert.equal(readFileSync(marker, 'utf8').trim().split('\n').length, 1, 'still one side effect');
  const saved = JSON.parse(readFileSync(journalFile, 'utf8'));
  assert.equal(saved.status, 'done');
  assert.match(saved.content, /Tool finished/);
  assert.match(saved.content, /interrupted/);
  const request = worker.requests.find(item => item.lastRole === 'tool' || item.directive === 'call');
  assert.ok(request, 'the scripted worker received the resumed turn');
});
