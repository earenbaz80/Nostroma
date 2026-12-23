import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { prepareFirstRunRoute } from '../server/agent/first-run-route.mjs';
import { createAgentBridge } from '../server/agent/agent-bridge.mjs';
import { resolveHarness } from '../server/agent/harness-runtime.mjs';
import { startScriptedWorker } from './helpers/scripted-worker.mjs';

const HARNESS = process.env.NOSTROMA_HARNESS_DIR;
const skipHarness = !HARNESS || !resolveHarness({ env: process.env }).ok ? 'NOSTROMA_HARNESS_DIR is not set to a built Harness' : false;

function setup(t, status) {
  const dataDir = mkdtempSync(join(tmpdir(), 'nostroma-first-run-route-'));
  t.after(() => { try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* best effort */ } });
  return { dataDir, agent: { status: () => status } };
}

test('first run prepares a named chat and the example file', t => {
  const { dataDir, agent } = setup(t, { state: 'ready', routes: [{ kind: 'local', instanceId: 'fake-instance' }] });
  const result = prepareFirstRunRoute({ dataDir, agent });
  assert.equal(result.status, 200);
  assert.match(result.body.sessionId, /^first-run-/);
  assert.match(result.body.prompt, /hello\.txt/);
  assert.equal(result.body.before, 'Nothing has changed yet.\n');
  assert.equal(readFileSync(join(result.body.folder, 'hello.txt'), 'utf8'), 'Nothing has changed yet.\n');
});

test('first run makes a fresh example every time', t => {
  const { dataDir, agent } = setup(t, { state: 'ready', routes: [{ kind: 'local' }] });
  const first = prepareFirstRunRoute({ dataDir, agent });
  const second = prepareFirstRunRoute({ dataDir, agent });
  assert.equal(first.body.folder, second.body.folder);
  assert.equal(second.body.before, 'Nothing has changed yet.\n');
  assert.equal(readFileSync(join(second.body.folder, 'hello.txt'), 'utf8'), 'Nothing has changed yet.\n');
});

test('first run refuses an API-only setup instead of spending credits', t => {
  const { dataDir, agent } = setup(t, { state: 'ready', routes: [{ kind: 'api', connectionId: 'fake-connection' }] });
  const result = prepareFirstRunRoute({ dataDir, agent });
  assert.equal(result.status, 409);
  assert.match(result.body.error, /does not use an API model/);
});

test('first run says plainly when the component is missing', t => {
  const { dataDir, agent } = setup(t, { state: 'unavailable' });
  const result = prepareFirstRunRoute({ dataDir, agent });
  assert.equal(result.status, 409);
  assert.match(result.body.error, /isn’t installed/);
});

test('real Harness: the first-run prompt writes through the chat approval', { skip: skipHarness }, async t => {
  const home = mkdtempSync(join(tmpdir(), 'nostroma-first-run-chat-'));
  const worker = await startScriptedWorker({ model: 'scripted-model' });
  const bridge = createAgentBridge({
    dataDir: home,
    gate: true,
    localInstances: () => [{ id: 'first-run-local', label: 'Scripted local', baseUrl: worker.url, modelId: 'scripted-model', context: 64000, key: 'first-run-test' }],
    connections: () => [],
    env: { ...process.env, NOSTROMA_AGENT: 'harness' },
    defaultLocalId: () => 'first-run-local',
    log: () => {},
  });
  t.after(async () => {
    await bridge.close().catch(() => {});
    await worker.close().catch(() => {});
    try { rmSync(home, { recursive: true, force: true }); } catch { /* best effort */ }
  });
  const prepared = prepareFirstRunRoute({ dataDir: home, agent: bridge });
  assert.equal(prepared.status, 200);
  let asked = false;
  const result = await bridge.runTurn({
    chatId: prepared.body.sessionId,
    message: prepared.body.prompt,
    workspacePath: prepared.body.folder,
    mode: 'manual',
    thinking: 'low',
    history: [],
    onFrame: async frame => {
      if (frame.type !== 'agent-tool' || frame.tool.state !== 'proposed' || asked) return;
      asked = true;
      const answer = await bridge.approve({ chatId: prepared.body.sessionId, callId: frame.tool.id, decision: 'approve' });
      assert.equal(answer.ok, true);
    },
  });
  assert.ok(!result.error, JSON.stringify(result));
  assert.ok(asked, 'the chat approval card must have been asked');
  const after = readFileSync(join(prepared.body.folder, 'hello.txt'), 'utf8');
  assert.equal(prepared.body.before, 'Nothing has changed yet.\n');
  assert.equal(after, 'The agent changed this file.\n');
});

test('real Harness: denying the first-run edit leaves hello.txt intact', { skip: skipHarness }, async t => {
  const home = mkdtempSync(join(tmpdir(), 'nostroma-first-run-chat-'));
  const worker = await startScriptedWorker({ model: 'scripted-model' });
  const bridge = createAgentBridge({
    dataDir: home,
    gate: true,
    localInstances: () => [{ id: 'first-run-local', label: 'Scripted local', baseUrl: worker.url, modelId: 'scripted-model', context: 64000, key: 'first-run-test' }],
    connections: () => [],
    env: { ...process.env, NOSTROMA_AGENT: 'harness' },
    defaultLocalId: () => 'first-run-local',
    log: () => {},
  });
  t.after(async () => {
    await bridge.close().catch(() => {});
    await worker.close().catch(() => {});
    try { rmSync(home, { recursive: true, force: true }); } catch { /* best effort */ }
  });
  const prepared = prepareFirstRunRoute({ dataDir: home, agent: bridge });
  assert.equal(prepared.status, 200);
  let proposal = null;
  let deniedId = '';
  await bridge.runTurn({
    chatId: prepared.body.sessionId,
    message: prepared.body.prompt,
    workspacePath: prepared.body.folder,
    mode: 'manual',
    thinking: 'low',
    history: [],
    onFrame: async frame => {
      if (frame.type !== 'agent-tool') return;
      if (frame.tool.state === 'proposed' && !proposal) {
        proposal = { id: frame.tool.id, name: frame.tool.name, effect: frame.tool.effect };
        assert.equal(proposal.name, 'edit');
        assert.match(proposal.effect, /hello\.txt/);
        const answer = await bridge.approve({ chatId: prepared.body.sessionId, callId: frame.tool.id, decision: 'deny' });
        assert.equal(answer.ok, true);
      }
      if (frame.tool.state === 'denied') deniedId = frame.tool.id;
    },
  });
  assert.ok(proposal, 'the chat approval card must have been asked');
  assert.equal(proposal.name, 'edit');
  assert.match(proposal.effect, /hello\.txt/);
  assert.equal(deniedId, proposal.id, 'the denied tool must be the proposed edit');
  assert.equal(prepared.body.before, 'Nothing has changed yet.\n');
  assert.equal(readFileSync(join(prepared.body.folder, 'hello.txt'), 'utf8'), prepared.body.before);
});

test('first run says plainly when no local model is ready', t => {
  const { dataDir, agent } = setup(t, { state: 'ready', routes: [] });
  const result = prepareFirstRunRoute({ dataDir, agent });
  assert.equal(result.status, 409);
  assert.match(result.body.error, /No local model is ready/);
});
