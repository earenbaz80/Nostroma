/**
 * The opt-in agent runtime switch (NOSTROMA_AGENT). Pure tests, no Harness process: the flag is
 * read once when the bridge is built, defaults to the Harness, reports the selected runtime in
 * status, and logs one warning for an unknown value.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAgentBridge, selectAgentRuntime } from '../server/agent/agent-bridge.mjs';

const envWithoutRuntime = (flag, extra = {}) => {
  const { NOSTROMA_AGENT: _ignored, ...env } = process.env;
  return { ...env, ...(flag === undefined ? {} : { NOSTROMA_AGENT: flag }), ...extra };
};

function bridgeFor(t, { flag, ownRuntime = null, log = () => {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'nostroma-runtime-switch-'));
  // A Harness candidate with a bin and no dependencies: status fails at the Harness path, so an
  // own status that returns a ready state proves the Harness path was not used.
  const harness = join(dir, 'harness');
  mkdirSync(join(harness, 'lib'), { recursive: true });
  writeFileSync(join(harness, 'lib', 'bin.js'), '');
  const calls = { local: 0, connections: 0 };
  const bridge = createAgentBridge({
    dataDir: join(dir, 'data'),
    componentsDir: null,
    bundledDir: null,
    localInstances: () => { calls.local += 1; return []; },
    connections: () => { calls.connections += 1; return []; },
    env: envWithoutRuntime(flag, { NOSTROMA_HARNESS_DIR: harness }),
    ownRuntime,
    log,
  });
  t.after(async () => {
    await bridge.close().catch(() => {});
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* best effort */ }
  });
  return { bridge, calls };
}

test('runtime switch: only the exact value own opts in; unset, empty, harness and off stay on the Harness', () => {
  for (const value of [undefined, null, '', 'harness', 'off']) {
    const warnings = [];
    assert.equal(selectAgentRuntime(value, line => warnings.push(line)), 'harness', String(value));
    assert.deepEqual(warnings, [], `${String(value)} is recognised and does not warn`);
  }
  const warnings = [];
  assert.equal(selectAgentRuntime('own', line => warnings.push(line)), 'own');
  assert.deepEqual(warnings, []);
});

test('runtime switch: an unknown value selects the Harness and logs one warning', () => {
  for (const value of ['Own', 'own ', 'harness2', 'yes']) {
    const warnings = [];
    assert.equal(selectAgentRuntime(value, line => warnings.push(line)), 'harness', value);
    assert.equal(warnings.length, 1, value);
    assert.match(warnings[0], /NOSTROMA_AGENT/);
    assert.ok(warnings[0].includes(value), 'the warning names the value');
    assert.match(warnings[0], /Harness/);
  }
});

test('runtime switch: unset uses the Harness path, reports it, and never consults an own runtime', async t => {
  let ownCalls = 0;
  const warnings = [];
  const ownRuntime = { status: () => { ownCalls += 1; return { state: 'idle', routes: [] }; } };
  const { bridge } = bridgeFor(t, { ownRuntime, log: line => warnings.push(line) });
  const status = bridge.status();
  assert.equal(status.selectedRuntime, 'harness');
  assert.equal(status.state, 'unavailable');
  assert.equal(status.code, 'component-missing');
  assert.match(status.detail, /no installed dependencies/);
  assert.deepEqual(Object.keys(status).sort(), ['code', 'detail', 'reason', 'selectedRuntime', 'state'], 'the existing Harness unavailable shape is kept, plus the selected runtime');
  assert.deepEqual(warnings, []);
  assert.equal(ownCalls, 0, 'the own runtime is not consulted');
  assert.equal(bridge.status().selectedRuntime, 'harness');
});

test('runtime switch: NOSTROMA_AGENT=own reports the own status and leaves the Harness path untouched', async t => {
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
  const { bridge, calls } = bridgeFor(t, { flag: 'own', ownRuntime, log: line => warnings.push(line) });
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

test('runtime switch: an own chat delegates to its stub runtime instead of falling into the Harness path', async t => {
  const seen = [];
  const ownRuntime = {
    status: () => ({ state: 'idle', routes: [] }),
    runTurn: async options => { seen.push(options); return { runtime: 'own', chatId: options.chatId }; },
  };
  const { bridge, calls } = bridgeFor(t, { flag: 'own', ownRuntime });
  const result = await bridge.runTurn({ chatId: 'own-chat', message: 'hello', onFrame: () => {} });
  assert.deepEqual(result, { runtime: 'own', chatId: 'own-chat' });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].chatId, 'own-chat');
  assert.equal(calls.local, 0);
  assert.equal(bridge._debug().rt, null);
});

test('runtime switch: an own chat without an injected runtime builds the real own runtime and never starts the Harness', async t => {
  const { bridge } = bridgeFor(t, { flag: 'own' });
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

test('runtime switch: an unknown value uses the Harness, logs once at build time, and ignores later env changes', async t => {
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
  assert.match(warnings[0], /Harness/);
  env.NOSTROMA_AGENT = 'own';
  assert.equal(bridge.status().selectedRuntime, 'harness', 'the switch is read once');
  assert.equal(bridge.status().selectedRuntime, 'harness', 'a later status does not re-read it');
  assert.equal(warnings.length, 1, 'status does not log again');
  assert.equal(ownCalls, 0);
});
