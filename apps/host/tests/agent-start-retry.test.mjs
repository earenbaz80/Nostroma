/**
 * A start that prints no address is tried once more, inside one budget.
 *
 * The first chat of a session failed with "the agent did not print its address within 120s" when the first child
 * stalled. The next child started in seconds, so the bridge starts it again, and the two attempts share the same
 * time: 72 s for the first and 48 s for the retry by default. These tests drive the retry with a start that fails on
 * purpose, so they need no Harness and no model.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAgentBridge, startBudgets, startWithRetry } from '../server/agent/agent-bridge.mjs';

const noAddress = ms => new Error(`the agent did not print its address within ${Math.round(ms / 1000)}s`);

test('the two attempts share one 120 s budget: 72 s for the first, 48 s for the retry', () => {
  assert.deepEqual(startBudgets(), [72_000, 48_000]);
  assert.equal(startBudgets().reduce((a, b) => a + b, 0), 120_000, 'the person waits one budget, never two');
  assert.deepEqual(startBudgets(90_000), [54_000, 36_000]);
  assert.deepEqual(startBudgets(20_000), [12_000, 15_000], 'the retry never gets less than 15 s');
});

test('a start with no address is started again, and the second one is the runtime', async () => {
  const asked = [], logged = [];
  const answers = [noAddress(72_000), { hp: 'second', info: { port: 1, token: 't' } }];
  const result = await startWithRetry(async (timeoutMs, attempt) => {
    asked.push({ timeoutMs, attempt });
    const answer = answers.shift();
    if (answer instanceof Error) throw answer;
    return answer;
  }, { log: line => logged.push(line) });
  assert.deepEqual(result, { hp: 'second', info: { port: 1, token: 't' } });
  assert.deepEqual(asked, [{ timeoutMs: 72_000, attempt: 1 }, { timeoutMs: 48_000, attempt: 2 }]);
  assert.equal(logged.length, 1);
  assert.match(logged[0], /printed no address in 72 s; starting it again \(48 s at most\)/);
});

test('two starts with no address say it took too long, not that it is broken', async () => {
  const asked = [];
  await assert.rejects(
    startWithRetry(async timeoutMs => { asked.push(timeoutMs); throw noAddress(timeoutMs); }),
    error => {
      assert.equal(error.name, 'AgentUnavailable');
      assert.equal(error.message, 'The coding assistant took too long to start. Try again in a moment.');
      assert.equal(error.code, 'agent-timeout');
      assert.match(error.details, /did not print its address within 48s/, 'Details keeps what really happened');
      return true;
    },
  );
  assert.deepEqual(asked, [72_000, 48_000], 'exactly two attempts, no more');
});

/**
 * A Harness folder the bridge can start: `lib/bin.js` plus `node_modules`, the shape resolveHarness looks for. The
 * script counts its starts in a file next to it. The first start prints nothing and stays alive (a child that stalled
 * while the disk was busy); every later start prints the address of the fake gateway.
 */
function fakeHarness(root, gatewayPort) {
  const dir = join(root, 'harness');
  mkdirSync(join(dir, 'lib'), { recursive: true });
  mkdirSync(join(dir, 'node_modules'), { recursive: true });
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'fake-harness', version: '0.0.0-fake' }));
  const state = join(root, 'starts.txt');
  writeFileSync(join(dir, 'lib', 'bin.js'), [
    "const fs = require('node:fs');",
    `const state = ${JSON.stringify(state)};`,
    "let n = 0; try { n = Number(fs.readFileSync(state, 'utf8')) || 0; } catch { n = 0; }",
    "fs.writeFileSync(state, String(n + 1));",
    'if (n === 0) {',
    '  // the first start never prints an address: the child stalled before its own start',
    '  setInterval(() => {}, 1000);',
    '} else {',
    `  console.log('http://127.0.0.1:${gatewayPort}/?token=fake-token');`,
    '  setInterval(() => {}, 1000);',
    '}',
    '',
  ].join('\n'));
  return dir;
}

/** The one part of the Harness Gateway a start needs: the launch token becomes the API cookie. */
async function fakeGateway() {
  const seen = [];
  const server = createServer((req, res) => {
    seen.push(req.url);
    if (req.url.startsWith('/?token=fake-token')) { res.setHeader('set-cookie', 'dsh-auth-fake=1; Path=/; HttpOnly'); res.end('ok'); return; }
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ result: { ok: false, error: { message: 'the fake Harness has no sessions', code: 'fake' } } }));
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  return { server, seen, port: server.address().port, close: () => new Promise(done => server.close(done)) };
}

test('a real fake Harness that prints no address is started again, and the second one is the runtime', { timeout: 60_000 }, async t => {
  const root = mkdtempSync(join(tmpdir(), 'nostroma-fake-start-'));
  const gateway = await fakeGateway();
  const harnessDir = fakeHarness(root, gateway.port);
  const dataDir = join(root, 'data');
  const ws = join(root, 'ws'); mkdirSync(ws, { recursive: true });
  const logged = [], frames = [];
  // 2 s per start is enough for a "short budget" test: 1.2 s for the first attempt, and the retry answers at once.
  const bridge = createAgentBridge({
    dataDir, bundledDir: harnessDir, env: { NOSTROMA_AGENT: 'harness' }, startTimeoutMs: 2_000, sessionReadyMs: 400, sessionRetryMs: 50,
    localInstances: () => [{ id: 'fake-local', label: 'Fake', baseUrl: 'http://127.0.0.1:1', modelId: 'fake-model', context: 32768 }],
    connections: () => [], log: line => logged.push(line),
  });
  // One hook, in this order: the start must be stopped before its folder can go (a running child holds its files).
  t.after(async () => {
    await bridge.close().catch(() => {});
    await gateway.close().catch(() => {});
    try { rmSync(root, { recursive: true, force: true, maxRetries: 3 }); } catch { /* best effort */ }
  });

  // The fake gateway is only a start: it has no session, so the turn ends there. The start itself is what this test covers.
  await assert.rejects(
    bridge.runTurn({ chatId: 'fake-start', message: 'hello', workspacePath: ws, mode: 'manual', thinking: 'low', history: [], onFrame: frame => frames.push(frame) }),
    /the fake Harness has no sessions/,
  );
  const lines = logged.join('\n');
  assert.equal(readFileSync(join(root, 'starts.txt'), 'utf8'), '2', 'the Harness must have been started exactly twice');
  assert.match(lines, /printed no address in 1 s; starting it again \(15 s at most\)/, lines);
  assert.match(lines, /Harness 0\.0\.0-fake ready/, lines);
  const booting = frames.filter(f => f.type === 'status' && f.code === 'assistant-booting');
  assert.ok(booting.length >= 1, 'the page must hear that the assistant is starting');
  assert.equal(booting[0].text, 'Starting the coding assistant… The first start can take a minute.');
  // The retry must not repeat the first words: they would hide that the first start failed.
  const again = frames.filter(f => f.type === 'status' && f.code === 'assistant-booting-again');
  assert.equal(again.length, 1, 'the page must hear that the assistant is starting again');
  assert.equal(again[0].text, 'Starting the coding assistant again… This can take a minute.');
  assert.ok(frames.indexOf(again[0]) > frames.indexOf(booting[0]));
});

test('a start that fails for another reason is not started again', async () => {
  let calls = 0;
  const broken = new Error('the agent exited during start (code 1): no such file');
  await assert.rejects(
    startWithRetry(async () => { calls++; throw broken; }),
    error => error === broken,
  );
  assert.equal(calls, 1, 'a missing component or an exit will not do better a second time');
});
