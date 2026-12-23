/**
 * The agent runtime switch (NOSTROMA_AGENT). Pure tests, no Harness process: the flag is read
 * once when the bridge is built, defaults to the own loop, selects the Harness with the exact
 * value `harness`, reports the selected runtime in status, and logs one warning for an unknown
 * value. Existing chats keep the runtime of their own session record.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAgentBridge, selectAgentRuntime } from '../server/agent/agent-bridge.mjs';
import { createOwnSessions } from '../server/agent/own-sessions.mjs';

const envWithoutRuntime = (flag, extra = {}) => {
  const { NOSTROMA_AGENT: _ignored, ...env } = process.env;
  return { ...env, ...(flag === undefined ? {} : { NOSTROMA_AGENT: flag }), ...extra };
};

function bridgeFor(t, { flag, ownRuntime = null, log = () => {}, localInstances = () => [], seed = null } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'nostroma-runtime-switch-'));
  // A Harness candidate with a bin and no dependencies: status fails at the Harness path, so an
  // own status that returns a ready state proves the Harness path was not used.
  const harness = join(dir, 'harness');
  mkdirSync(join(harness, 'lib'), { recursive: true });
  writeFileSync(join(harness, 'lib', 'bin.js'), '');
  const dataDir = join(dir, 'data');
  seed?.(dataDir);
  const calls = { local: 0, connections: 0 };
  const bridge = createAgentBridge({
    dataDir,
    componentsDir: null,
    bundledDir: null,
    localInstances: () => { calls.local += 1; return localInstances(); },
    connections: () => { calls.connections += 1; return []; },
    env: envWithoutRuntime(flag, { NOSTROMA_HARNESS_DIR: harness }),
    ownRuntime,
    log,
  });
  t.after(async () => {
    await bridge.close().catch(() => {});
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* best effort */ }
  });
  return { bridge, calls, dir, dataDir };
}

test('runtime switch: unset, empty and own select the own loop; harness selects the Harness; off stays recognised', () => {
  for (const value of [undefined, null, '', 'own', 'off']) {
    const warnings = [];
    assert.equal(selectAgentRuntime(value, line => warnings.push(line)), 'own', String(value));
    assert.deepEqual(warnings, [], `${String(value)} is recognised and does not warn`);
  }
  const warnings = [];
  assert.equal(selectAgentRuntime('harness', line => warnings.push(line)), 'harness');
  assert.deepEqual(warnings, []);
});

test('runtime switch: an unknown value selects the own loop and logs one warning', () => {
  for (const value of ['Own', 'own ', 'harness2', 'yes']) {
    const warnings = [];
    assert.equal(selectAgentRuntime(value, line => warnings.push(line)), 'own', value);
    assert.equal(warnings.length, 1, value);
    assert.match(warnings[0], /NOSTROMA_AGENT/);
    assert.ok(warnings[0].includes(value), 'the warning names the value');
    assert.match(warnings[0], /own loop/);
  }
});

test('runtime switch: unset defaults to the own loop, reports it, and never consults the Harness', async t => {
  let ownCalls = 0;
  const warnings = [];
  const routes = [{ route: 'own-local', kind: 'local', modelId: 'm', contextWindow: 32768 }];
  const skippedServers = [{ name: 'bad name', why: 'name' }];
  const ownRuntime = {
    status: () => {
      ownCalls += 1;
      return { state: 'idle', reason: null, detail: null, routes, skippedServers };
    },
  };
  const { bridge, calls } = bridgeFor(t, { ownRuntime, log: line => warnings.push(line) });
  const status = bridge.status();
  assert.equal(status.selectedRuntime, 'own');
  assert.equal(status.state, 'idle');
  assert.equal(status.reason, null);
  assert.deepEqual(status.routes, routes);
  assert.deepEqual(status.skippedServers, skippedServers);
  assert.equal(status.harness, null);
  assert.equal(status.runtime, null);
  assert.equal(status.activeTurns, 0);
  assert.equal(status.pendingApprovals, 0);
  assert.equal(ownCalls, 1);
  assert.deepEqual(warnings, []);
  assert.equal(calls.local, 0, 'the Harness profile is not built');
  assert.equal(calls.connections, 0);
  assert.equal(bridge._debug().rt, null, 'no Harness process is started');
});

test('runtime switch: NOSTROMA_AGENT=own still reports the own status', async t => {
  let ownCalls = 0;
  const ownRuntime = {
    status: () => {
      ownCalls += 1;
      return { state: 'idle', routes: [] };
    },
  };
  const { bridge } = bridgeFor(t, { flag: 'own', ownRuntime });
  assert.equal(bridge.status().selectedRuntime, 'own');
  assert.equal(ownCalls, 1);
  assert.equal(bridge._debug().rt, null);
});

test('runtime switch: a fresh chat with the default uses the own runtime and never falls back to the Harness', async t => {
  const seen = [];
  const ownRuntime = {
    status: () => ({ state: 'idle', routes: [] }),
    runTurn: async options => { seen.push(options); return { runtime: 'own', chatId: options.chatId }; },
  };
  const { bridge, calls } = bridgeFor(t, { ownRuntime });
  const result = await bridge.runTurn({ chatId: 'fresh-own', message: 'hello', onFrame: () => {} });
  assert.deepEqual(result, { runtime: 'own', chatId: 'fresh-own' });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].chatId, 'fresh-own');
  assert.equal(calls.local, 0);
  assert.equal(bridge._debug().rt, null);
});

test('runtime switch: the default builds the real own runtime without an injected one and never starts the Harness', async t => {
  const { bridge } = bridgeFor(t, {});
  const status = bridge.status();
  assert.equal(status.selectedRuntime, 'own');
  assert.equal(status.state, 'idle', 'no local model or API route is ready');
  assert.equal(status.reason, null);
  assert.deepEqual(status.routes, []);
  assert.equal(bridge._debug().rt, null, 'no Harness process is started');
  const frames = [];
  const result = await bridge.runTurn({ chatId: 'own-missing', message: 'hello', workspacePath: null, onFrame: frame => frames.push(frame) });
  assert.match(result.error, /No local model is ready/);
  assert.deepEqual(frames.map(frame => frame.type), ['queued', 'error']);
  assert.equal(frames[1].code, 'model-unavailable');
  assert.equal(bridge._debug().rt, null, 'a failed own turn does not fall back to the Harness');
});

test('runtime switch: NOSTROMA_AGENT=harness selects the Harness and never consults the own runtime', async t => {
  let ownCalls = 0;
  const warnings = [];
  const ownRuntime = { status: () => { ownCalls += 1; return { state: 'idle', routes: [] }; } };
  const { bridge, calls } = bridgeFor(t, { flag: 'harness', ownRuntime, log: line => warnings.push(line) });
  const status = bridge.status();
  assert.equal(status.selectedRuntime, 'harness');
  assert.equal(status.state, 'unavailable');
  assert.equal(status.code, 'component-missing');
  assert.match(status.detail, /no installed dependencies/);
  assert.deepEqual(Object.keys(status).sort(), ['code', 'detail', 'reason', 'selectedRuntime', 'state'], 'the existing Harness unavailable shape is kept, plus the selected runtime');
  assert.deepEqual(warnings, []);
  assert.equal(ownCalls, 0, 'the own runtime is not consulted');
  assert.equal(calls.local, 0, 'the Harness profile is not built without the component');
  assert.equal(bridge.status().selectedRuntime, 'harness');
});

test('runtime switch rollback: NOSTROMA_AGENT=harness sends new chats to the Harness while an existing own chat stays own', async t => {
  const turns = [];
  const ownRuntime = {
    status: () => ({ state: 'idle', routes: [] }),
    runTurn: async options => { turns.push(options.chatId); return { runtime: 'own', chatId: options.chatId }; },
  };
  const localInstances = () => [{ id: 'local-1', label: 'Scripted', baseUrl: 'http://127.0.0.1:1', modelId: 'scripted-model', context: 32768 }];
  const { bridge, dataDir } = bridgeFor(t, {
    flag: 'harness',
    ownRuntime,
    localInstances,
    seed: dir => {
      mkdirSync(join(dir, 'agent', 'own'), { recursive: true });
      createOwnSessions(join(dir, 'agent', 'own')).ensure('own-old', dir);
    },
  });
  assert.equal(bridge.status().selectedRuntime, 'harness');
  await assert.rejects(
    () => bridge.runTurn({ chatId: 'fresh-harness', message: 'hello', workspacePath: dataDir, onFrame: () => {} }),
    error => error?.code === 'component-missing',
    'a new chat goes to the Harness path instead of the own runtime',
  );
  assert.deepEqual(turns, [], 'the own runtime is not asked for a new Harness chat');
  const result = await bridge.runTurn({ chatId: 'own-old', message: 'hello', workspacePath: dataDir, onFrame: () => {} });
  assert.deepEqual(result, { runtime: 'own', chatId: 'own-old' });
  assert.deepEqual(turns, ['own-old'], 'the existing own chat keeps its runtime across the rollback');
  assert.equal(bridge.status().selectedRuntime, 'harness');
});

test('runtime switch: an existing Harness chat resumes on the Harness under the default own loop and never switches silently', async t => {
  const turns = [];
  const ownRuntime = {
    status: () => ({ state: 'idle', routes: [] }),
    runTurn: async options => { turns.push(options.chatId); return { runtime: 'own', chatId: options.chatId }; },
  };
  const localInstances = () => [{ id: 'local-1', label: 'Scripted', baseUrl: 'http://127.0.0.1:1', modelId: 'scripted-model', context: 32768 }];
  const { bridge, dataDir } = bridgeFor(t, {
    ownRuntime,
    localInstances,
    seed: dir => {
      mkdirSync(join(dir, 'agent'), { recursive: true });
      writeFileSync(join(dir, 'agent', 'sessions.json'), JSON.stringify({
        'harness-old': { sessionId: 'harness-session', cwd: dir, createdAt: new Date().toISOString() },
      }));
    },
  });
  assert.equal(bridge.status().selectedRuntime, 'own', 'new chats use the own loop');
  assert.equal(bridge.sessionOf('harness-old'), 'harness-session');
  assert.equal(bridge.workingFolder('harness-old'), dataDir);
  await assert.rejects(
    () => bridge.runTurn({ chatId: 'harness-old', message: 'hello', workspacePath: dataDir, onFrame: () => {} }),
    error => error?.code === 'component-missing',
    'the old Harness chat fails clearly instead of switching to the own loop',
  );
  assert.deepEqual(turns, [], 'the own runtime is not called for the old Harness chat');
  assert.equal(bridge.sessionOf('harness-old'), 'harness-session', 'its Harness session record is kept');
  assert.equal(createOwnSessions(join(dataDir, 'agent', 'own')).has('harness-old'), false, 'no own record is created for it');
  assert.equal(existsSync(join(dataDir, 'agent', 'own', 'sessions.json')), false, 'the own store stays untouched');
  const fresh = await bridge.runTurn({ chatId: 'fresh-own', message: 'hello', workspacePath: dataDir, onFrame: () => {} });
  assert.deepEqual(fresh, { runtime: 'own', chatId: 'fresh-own' });
  assert.deepEqual(turns, ['fresh-own'], 'only the new chat goes to the own runtime');
});

test('runtime switch: an unknown value uses the own loop, logs once at build time, and ignores later env changes', async t => {
  let ownCalls = 0;
  const warnings = [];
  const ownRuntime = { status: () => { ownCalls += 1; return { state: 'idle', routes: [] }; } };
  const dir = mkdtempSync(join(tmpdir(), 'nostroma-runtime-switch-'));
  const harness = join(dir, 'harness');
  mkdirSync(join(harness, 'lib'), { recursive: true });
  writeFileSync(join(harness, 'lib', 'bin.js'), '');
  const env = envWithoutRuntime('ownish', { NOSTROMA_HARNESS_DIR: harness });
  const bridge = createAgentBridge({
    dataDir: join(dir, 'data'), componentsDir: null, bundledDir: null,
    localInstances: () => [], connections: () => [],
    env, ownRuntime, log: line => warnings.push(line),
  });
  t.after(async () => {
    await bridge.close().catch(() => {});
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* best effort */ }
  });
  assert.equal(warnings.length, 1, 'one warning when the bridge is built');
  assert.match(warnings[0], /NOSTROMA_AGENT/);
  assert.match(warnings[0], /ownish/);
  assert.match(warnings[0], /own loop/);
  env.NOSTROMA_AGENT = 'harness';
  assert.equal(bridge.status().selectedRuntime, 'own', 'the switch is read once');
  assert.equal(bridge.status().selectedRuntime, 'own', 'a later status does not re-read it');
  assert.equal(warnings.length, 1, 'status does not log again');
  assert.equal(ownCalls, 2, 'the own runtime answered both status calls');
});
