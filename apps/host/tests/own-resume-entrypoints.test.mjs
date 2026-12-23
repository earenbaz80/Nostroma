/**
 * P2.5: durable sessions and every entry point on the own runtime. A reloaded page takes a
 * running turn over without replay; a closed tab leaves the turn running and a later attach gets
 * its end once; pending approvals survive the closed stream and attach resends the waiting card;
 * scheduled tasks and the phone bridge use the same facade; an own chat keeps its runtime and
 * session id across a bridge restart.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAgentBridge } from '../server/agent/agent-bridge.mjs';
import { createAgentTaskRunner } from '../server/agent/task-run.mjs';
import { createChatStore } from '../server/chat-store.mjs';
import { createPhoneBridge } from '../server/phone-bridge.mjs';
import { startScriptedWorker } from './helpers/scripted-worker.mjs';

const tempDir = (t, prefix = 'nostroma-own-resume-') => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* best effort */ } });
  return dir;
};
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const waitFor = async (check, ms = 5000) => {
  const until = Date.now() + ms;
  while (!check()) {
    if (Date.now() > until) throw new Error('condition was not met in time');
    await delay(10);
  }
};
const envOwn = () => {
  const { NOSTROMA_AGENT: _ignored, ...env } = process.env;
  return { ...env, NOSTROMA_AGENT: 'own' };
};
const envDefault = () => {
  const { NOSTROMA_AGENT: _ignored, ...env } = process.env;
  return env;
};
const localScripted = worker => [{ id: 'local-1', label: 'Scripted', modelId: 'scripted-model', baseUrl: worker.url, key: '', context: 32768 }];
const slowText = n => Array.from({ length: n }, (_, i) => `w${i} `).join('');

test('own resume: attach takes over a running turn with a resync and live frames, without replay', async t => {
  const dir = tempDir(t);
  const project = join(dir, 'project');
  mkdirSync(project, { recursive: true });
  const worker = await startScriptedWorker({ chunkDelayMs: 25 });
  const bridge = createAgentBridge({
    dataDir: join(dir, 'data'),
    localInstances: () => localScripted(worker),
    connections: () => [],
    env: envOwn(),
  });
  t.after(async () => { await bridge.close().catch(() => {}); await worker.close(); });

  const first = [];
  let requestId = null;
  const running = bridge.runTurn({
    chatId: 'chat-live', message: 'SCRIPT:slow 20', workspacePath: project,
    onFrame: frame => {
      first.push(frame);
      if (frame.type === 'queued') requestId = frame.requestId;
    },
  });
  await waitFor(() => first.filter(frame => frame.type === 'delta').length >= 1);
  assert.equal(bridge.isRunning('chat-live'), true);
  assert.ok(bridge.runningTurns().some(turn => turn.chatId === 'chat-live' && turn.requestId === requestId));

  const again = new AbortController();
  const reattached = [];
  const attached = bridge.attach({
    chatId: 'chat-live', requestId, onFrame: frame => reattached.push(frame), signal: again.signal,
  });
  assert.equal(attached.live, true);
  assert.equal(typeof attached.ended?.then, 'function');
  const firstBefore = first.length;

  const result = await running;
  await attached.ended;
  assert.equal(result.error, undefined);
  assert.equal(result.detached, undefined);
  assert.equal(first.length, firstBefore, 'the old page stops receiving frames once another page takes over');

  assert.equal(reattached[0].type, 'start');
  assert.equal(reattached[0].resumed, true);
  assert.equal(reattached[0].agent, true);
  assert.equal(reattached[0].requestId, requestId);
  assert.equal(reattached[0].model, 'Scripted');
  assert.equal(reattached[1].type, 'resync');
  assert.ok(reattached[1].content.length > 0, 'the text written before attach is in the resync');
  const deltas = reattached.filter(frame => frame.type === 'delta');
  assert.ok(reattached.indexOf(deltas[0]) > 1, 'no delta is sent before the resync');
  assert.equal(reattached[1].content + deltas.map(frame => frame.text).join(''), slowText(20));
  assert.equal(reattached.filter(frame => frame.type === 'done').length, 1);
  assert.equal(first.filter(frame => frame.type === 'done').length, 0, 'the old stream never saw the end');
  assert.equal(bridge.attach({ chatId: 'chat-live', requestId: 'another-request', onFrame: () => {} }), null);
});

test('own resume: a closed tab does not stop the turn, and a late attach gets its end once', async t => {
  const dir = tempDir(t);
  const project = join(dir, 'project');
  mkdirSync(project, { recursive: true });
  const worker = await startScriptedWorker({ chunkDelayMs: 20 });
  const bridge = createAgentBridge({
    dataDir: join(dir, 'data'),
    localInstances: () => localScripted(worker),
    connections: () => [],
    env: envOwn(),
  });
  t.after(async () => { await bridge.close().catch(() => {}); await worker.close(); });

  const first = [];
  let requestId = null;
  const page = new AbortController();
  const running = bridge.runTurn({
    chatId: 'chat-closed', message: 'SCRIPT:slow 12', workspacePath: project, signal: page.signal,
    onFrame: frame => {
      first.push(frame);
      if (frame.type === 'queued') requestId = frame.requestId;
    },
  });
  await waitFor(() => first.some(frame => frame.type === 'delta'));
  page.abort();
  const result = await running;
  assert.equal(result.detached, true, 'the closed page returns at once');
  assert.equal(typeof result.ended?.then, 'function');
  assert.equal(bridge.isRunning('chat-closed'), true, 'the turn keeps running after the tab closes');
  assert.ok(bridge.runningTurns().some(turn => turn.chatId === 'chat-closed'));
  const ended = await result.ended;
  assert.equal(typeof ended.tokensOut, 'number');
  assert.equal(bridge.isRunning('chat-closed'), false);
  assert.equal(first.filter(frame => frame.type === 'done').length, 0, 'the closed tab never received the end');

  const snapshot = [];
  const attached = bridge.attach({ chatId: 'chat-closed', requestId, onFrame: frame => snapshot.push(frame) });
  assert.equal(attached.live, false);
  await attached.ended;
  assert.equal(snapshot[0].type, 'start');
  assert.equal(snapshot[0].resumed, true);
  assert.equal(snapshot[0].requestId, requestId);
  assert.equal(snapshot[1].type, 'resync');
  assert.equal(snapshot[1].content, slowText(12));
  assert.equal(snapshot.filter(frame => frame.type === 'delta').length, 0, 'the ended turn is not replayed as live deltas');
  assert.equal(snapshot.at(-1).type, 'done');
  assert.equal(snapshot.at(-1).finishReason, 'stop');
  assert.equal(bridge.attach({ chatId: 'chat-closed', requestId: 'wrong-request', onFrame: () => {} }), null);
  assert.equal(bridge.attach({ chatId: 'chat-closed', onFrame: () => {} }), null, 'a finished turn needs its requestId');
});

test('own resume: a pending approval survives the closed stream and attach resends the waiting card', async t => {
  const dir = tempDir(t);
  const project = join(dir, 'project');
  mkdirSync(project, { recursive: true });
  const worker = await startScriptedWorker({ chunkDelayMs: 2 });
  const bridge = createAgentBridge({
    dataDir: join(dir, 'data'),
    localInstances: () => localScripted(worker),
    connections: () => [],
    env: envOwn(),
  });
  t.after(async () => { await bridge.close().catch(() => {}); await worker.close(); });

  const first = [];
  const page = new AbortController();
  const running = bridge.runTurn({
    chatId: 'chat-pending', message: 'SCRIPT:call write {"file_path":"resumed.txt","content":"yes"}',
    workspacePath: project, mode: 'manual', signal: page.signal,
    onFrame: frame => first.push(frame),
  });
  await waitFor(() => bridge.pendingFor('chat-pending').length === 1);
  const pending = bridge.pendingFor('chat-pending')[0];
  const file = join(project, 'resumed.txt');
  page.abort();
  const detached = await running;
  assert.equal(detached.detached, true);
  assert.equal(existsSync(file), false, 'nothing ran while waiting for the answer');
  assert.equal(bridge.pendingFor('chat-pending').length, 1, 'the pending question survives the closed stream');
  assert.equal(bridge.status().pendingApprovals, 1);

  const reattached = [];
  const again = new AbortController();
  const attached = bridge.attach({
    chatId: 'chat-pending', onFrame: frame => reattached.push(frame), signal: again.signal,
  });
  assert.equal(attached.live, true);
  assert.equal(reattached[0].type, 'start');
  assert.equal(reattached[0].resumed, true);
  assert.equal(reattached[1].type, 'resync');
  const proposed = reattached.filter(frame => frame.type === 'agent-tool' && frame.tool.id === pending.callId).at(-1);
  assert.ok(proposed, 'attach resends the waiting tool card');
  assert.equal(proposed.tool.state, 'proposed');
  assert.equal(proposed.tool.name, 'write');

  assert.deepEqual(await bridge.approve({ chatId: 'chat-pending', callId: pending.callId, decision: 'approve' }), { ok: true });
  await attached.ended;
  assert.equal(readFileSync(file, 'utf8'), 'yes');
  assert.equal(reattached.filter(frame => frame.type === 'agent-tool').at(-1).tool.state, 'done');
  assert.equal(reattached.filter(frame => frame.type === 'done').length, 1);
  assert.equal(bridge.pendingFor('chat-pending').length, 0);
  assert.equal(bridge.status().pendingApprovals, 0);
});

test('own entry points: scheduled task runs, refuses, forgets its chat, and stops on the own runtime', async t => {
  const dir = tempDir(t);
  const project = join(dir, 'project');
  mkdirSync(project, { recursive: true });
  const dataDir = join(dir, 'data');
  const worker = await startScriptedWorker({ chunkDelayMs: 5 });
  const bridge = createAgentBridge({
    dataDir,
    localInstances: () => localScripted(worker),
    connections: () => [],
    env: envOwn(),
  });
  t.after(async () => { await bridge.close().catch(() => {}); await worker.close(); });

  const runner = createAgentTaskRunner({ agent: bridge, workspace: project, choice: () => ({ instanceId: 'local-1' }) });
  const prompt = 'SCRIPT:call write {"file_path":"task-made.txt","content":"task"}';
  const file = join(project, 'task-made.txt');
  const sessionFile = join(dataDir, 'agent', 'own', 'sessions.json');

  const plan = await runner({ id: 'own-plan', prompt, mode: 'plan' });
  assert.equal(existsSync(file), false);
  assert.equal(plan.attention, null, 'Plan refuses without asking anybody');
  assert.equal(bridge.sessionOf('task:own-plan'), null, 'the task chat is forgotten after the run');
  assert.equal(Object.hasOwn(JSON.parse(readFileSync(sessionFile, 'utf8')), 'task:own-plan'), false);

  const manual = await runner({ id: 'own-manual', prompt, mode: 'manual' });
  assert.equal(existsSync(file), false, 'nobody is there to approve the write');
  assert.match(manual.attention, /needed a yes/);
  assert.match(manual.text, /Create or replace the file/);
  assert.equal(bridge.status().pendingApprovals, 0);
  assert.equal(bridge.sessionOf('task:own-manual'), null);

  const bypass = await runner({ id: 'own-bypass', prompt, mode: 'bypass' });
  assert.equal(readFileSync(file, 'utf8'), 'task');
  assert.equal(bypass.attention, null);
  assert.match(bypass.text, /What it did/);
  assert.equal(bridge.sessionOf('task:own-bypass'), null);
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(sessionFile, 'utf8'))).filter(key => key.startsWith('task:')), []);

  const controller = new AbortController();
  const slow = runner({ id: 'own-stop', prompt: 'SCRIPT:slow 200', mode: 'plan' }, controller.signal);
  await waitFor(() => bridge.isRunning('task:own-stop'));
  controller.abort();
  await assert.rejects(slow);
  await waitFor(() => !bridge.isRunning('task:own-stop'));
  assert.equal(bridge.status().activeTurns, 0);
  assert.equal(bridge.sessionOf('task:own-stop'), null);
});

test('own entry points: the phone bridge runs, approves and stops turns through the facade on the own runtime', async t => {
  const dir = tempDir(t);
  const project = join(dir, 'project');
  mkdirSync(project, { recursive: true });
  const dataDir = join(dir, 'data');
  const worker = await startScriptedWorker({ chunkDelayMs: 5 });
  const agent = createAgentBridge({
    dataDir,
    localInstances: () => localScripted(worker),
    connections: () => [],
    env: envOwn(),
  });
  const chatStore = createChatStore({ dir: dataDir });
  const phone = createPhoneBridge({
    chatStore, dataDir, host: '127.0.0.1', port: 0, address: '127.0.0.1',
    desktopName: 'Nostroma test', version: '0.2.17', apiKeySet: () => true,
    hub: { send: () => {} },
    openai: async (_req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{}'); },
    getModels: () => ({ models: [], defaultModel: null }),
    getWorkspaces: () => [{ id: 'root', name: 'Project', path: project }],
    agentStatus: () => agent.status(),
    agentTurn: async ({ res, controller, chatId, body, message, workspacePath }) => {
      const write = frame => { if (!res.writableEnded && !res.destroyed) res.write(`${JSON.stringify(frame)}\n`); };
      try {
        const result = await agent.runTurn({
          chatId, message, workspacePath: workspacePath ?? project, choice: { instanceId: 'local-1' },
          mode: body.mode, thinking: body.thinking, history: body.history,
          onFrame: write, signal: controller.signal,
        });
        if (result?.detached) await result.ended;
      } catch (err) {
        write({ type: 'error', message: err?.message ?? 'The turn failed.' });
      }
    },
    agentApprove: args => agent.approve(args),
    agentStop: chatId => agent.stop(chatId),
  });
  t.after(async () => { await phone.stop().catch(() => {}); await agent.close().catch(() => {}); await worker.close(); });

  const started = await phone.start();
  const claimed = await (await fetch(`${started.url}/pair/claim`, {
    method: 'POST', body: JSON.stringify({ code: started.code, deviceName: 'Pixel', deviceId: 'phone-1' }),
  })).json();
  const headers = { authorization: `Bearer ${claimed.token}`, 'content-type': 'application/json' };

  const file = join(project, 'phone.txt');
  const turn = await fetch(`${started.url}/remote/agent/turn`, {
    method: 'POST', headers,
    body: JSON.stringify({
      chatId: 'phone-own', message: 'SCRIPT:call write {"file_path":"phone.txt","content":"phone"}',
      mode: 'manual', workspacePath: project,
    }),
  });
  assert.equal(turn.status, 200);
  await waitFor(() => agent.pendingFor('phone-own').length === 1);
  const pending = agent.pendingFor('phone-own')[0];
  assert.equal(agent.turnOf('phone-own').pending.length, 1);
  const approved = await fetch(`${started.url}/remote/agent/approve`, {
    method: 'POST', headers, body: JSON.stringify({ chatId: 'phone-own', callId: pending.callId, decision: 'approve' }),
  });
  assert.equal(approved.status, 200);
  assert.deepEqual(await approved.json(), { ok: true });
  const frames = (await turn.text()).trim().split('\n').map(line => JSON.parse(line));
  const start = frames.find(frame => frame.type === 'start');
  assert.ok(start, 'the turn starts');
  assert.equal(start.agent, true);
  assert.equal(start.mode, 'manual');
  assert.equal(frames.some(frame => frame.type === 'agent-tool' && frame.tool.state === 'proposed'), true);
  assert.equal(frames.filter(frame => frame.type === 'agent-tool').at(-1).tool.state, 'done');
  assert.equal(frames.filter(frame => frame.type === 'done').length, 1);
  assert.equal(readFileSync(file, 'utf8'), 'phone');
  assert.equal(agent.workingFolder('phone-own'), project);
  assert.equal(agent.pendingFor('phone-own').length, 0);

  const slow = await fetch(`${started.url}/remote/agent/turn`, {
    method: 'POST', headers,
    body: JSON.stringify({ chatId: 'phone-stop', message: 'SCRIPT:slow 200', mode: 'plan', workspacePath: project }),
  });
  assert.equal(slow.status, 200);
  await waitFor(() => agent.isRunning('phone-stop'));
  const stopped = await fetch(`${started.url}/remote/agent/stop`, {
    method: 'POST', headers, body: JSON.stringify({ chatId: 'phone-stop' }),
  });
  assert.equal(stopped.status, 200);
  const stopResult = await stopped.json();
  assert.equal(stopResult.stopped, true);
  assert.equal(stopResult.ended, 'aborted');
  const slowFrames = (await slow.text()).trim().split('\n').map(line => JSON.parse(line));
  const done = slowFrames.filter(frame => frame.type === 'done').at(-1);
  assert.equal(done.cancelled, true);
  assert.equal(done.finishReason, 'aborted');
  assert.equal(agent.isRunning('phone-stop'), false);
});

test('own sessions: an own chat keeps its runtime and session id across a bridge restart', async t => {
  const dir = tempDir(t);
  const project = join(dir, 'project');
  mkdirSync(project, { recursive: true });
  const dataDir = join(dir, 'data');
  const worker = await startScriptedWorker({ chunkDelayMs: 2 });

  const first = createAgentBridge({
    dataDir, localInstances: () => localScripted(worker), connections: () => [], env: envOwn(),
  });
  const firstFrames = [];
  await first.runTurn({
    chatId: 'chat-durable', message: 'SCRIPT:echo first', workspacePath: project,
    onFrame: frame => firstFrames.push(frame),
  });
  const sessionId = firstFrames.find(frame => frame.type === 'start').sessionId;
  await first.close();

  const turns = [];
  const second = createAgentBridge({
    dataDir, localInstances: () => localScripted(worker), connections: () => [], env: envDefault(),
    onTurn: (chatId, state, at) => turns.push({ chatId, state, at }),
  });
  t.after(async () => { await second.close().catch(() => {}); await worker.close(); });
  assert.equal(second.sessionOf('chat-durable'), sessionId);
  assert.equal(second.workingFolder('chat-durable'), project);

  const secondFrames = [];
  const result = await second.runTurn({
    chatId: 'chat-durable', message: 'SCRIPT:echo second', workspacePath: project,
    onFrame: frame => secondFrames.push(frame),
  });
  assert.equal(result.error, undefined);
  assert.equal(secondFrames.find(frame => frame.type === 'start').sessionId, sessionId, 'the same own session continues');
  assert.equal(secondFrames.filter(frame => frame.type === 'delta').map(frame => frame.text).join(''), 'second');
  assert.equal(worker.requests.length, 2, 'both turns used the own runtime');
  const saved = JSON.parse(readFileSync(join(dataDir, 'agent', 'own', 'sessions.json'), 'utf8'));
  assert.equal(saved['chat-durable'].sessionId, sessionId);
  assert.equal(saved['chat-durable'].cwd, project);
  assert.equal(second._debug().ownSessions.has('chat-durable'), true);
  assert.equal(second._debug().sessionMap['chat-durable'], undefined, 'no Harness record appears for the own chat');
  assert.deepEqual(turns.map(turn => [turn.chatId, turn.state]), [['chat-durable', 'running'], ['chat-durable', 'ended']]);
});
