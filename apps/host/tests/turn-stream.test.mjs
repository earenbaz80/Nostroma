/**
 * The `turn` event, as the host sends it: a page opens /api/events, a real turn runs over /api/chat/stream, and the stream
 * says `running` while the answer is still coming and `ended` when the turn is finished. This is the link between the
 * bridge (which reports the turn) and the host (which puts it on the stream); the pages that read it are covered by
 * turn-frames.test.mjs.
 *
 * Needs NOSTROMA_HARNESS_DIR (a built Harness): without it this file skips, loudly. The model is scripted
 * (tests/helpers/scripted-worker.mjs); the Harness, the host and the stream are real.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { startScriptedWorker } from './helpers/scripted-worker.mjs';
import { resolveHarness } from '../server/agent/harness-runtime.mjs';
import { waitFor, waitForHost } from './helpers/host-ready.mjs';

const HARNESS = process.env.NOSTROMA_HARNESS_DIR;
const skip = !HARNESS || !resolveHarness({ env: process.env }).ok ? 'NOSTROMA_HARNESS_DIR is not set to a built Harness' : false;
const HOST = resolve(import.meta.dirname, '..', 'server', 'index.mjs');

const freePort = () => new Promise(r => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });

/** Every complete `event: turn` block written so far, in order. A half-written block at the end is left alone. */
function turnFrames(text) {
  return text.split('\n\n').filter(block => block.startsWith('event: turn\n')).map(block => {
    const line = block.split('\n').find(line => line.startsWith('data: '));
    return line ? JSON.parse(line.slice(6)) : null;
  }).filter(Boolean);
}

test('a turn is announced on /api/events as running, then as ended, while the chat streams over HTTP', { skip }, async t => {
  const worker = await startScriptedWorker({ chunkDelayMs: 15 });
  const home = mkdtempSync(join(tmpdir(), 'nostroma-turn-stream-'));
  const ws = join(home, 'workspace');
  mkdirSync(ws, { recursive: true });
  const port = await freePort();
  const env = {
    ...process.env, NOSTROMA_HOME: home, NOSTROMA_PORT: String(port), NOSTROMA_WORKSPACE: ws,
    NOSTROMA_REAL_ENGINE: '0', NOSTROMA_COMPONENTS_DIR: join(home, 'components'), NOSTROMA_HARNESS_DIR: HARNESS, NOSTROMA_AGENT: 'harness',
  };
  const child = spawn(process.execPath, [HOST], { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let log = '';
  child.stdout.on('data', d => { log += d; });
  child.stderr.on('data', d => { log += d; });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
      else child.kill('SIGTERM');
      await new Promise(r => child.once('exit', r));
    }
    await worker.close().catch(() => {});
    try { rmSync(home, { recursive: true, force: true, maxRetries: 3 }); } catch { /* best effort */ }
  });
  const base = `http://127.0.0.1:${port}`;
  await waitForHost({ probe: async () => (await fetch(`${base}/api/health`)).ok, child, log: () => log, intervalMs: 200, what: `${base}/api/health` });

  const saved = await (await fetch(`${base}/api/model-providers`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ kind: 'custom', name: 'Scripted API', baseUrl: worker.url, protocol: 'openai-chat', apiKey: 'sk-turn-stream-0123456789', models: [{ id: 'scripted-model', name: 'Scripted', contextMax: 32768 }] }),
  })).json();
  const remoteModel = { connectionId: saved.connections[0].id, modelId: 'scripted-model' };

  // The page opens the stream first, as another window does.
  const controller = new AbortController();
  const events = await fetch(`${base}/api/events`, { signal: controller.signal });
  assert.equal(events.status, 200);
  const reader = events.body.getReader();
  const eventDecoder = new TextDecoder();
  const chatDecoder = new TextDecoder();
  let text = '';
  let runningAt = null;
  const reading = (async () => {
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return;
        text += eventDecoder.decode(value, { stream: true });
        if (runningAt === null && turnFrames(text).some(f => f.state === 'running')) runningAt = Date.now();
      }
    } catch { /* the test closed the stream */ }
  })();
  // Wait for the host's own line on the stream (hub.add writes `: connected` before it adds the client), not a fixed 300 ms.
  for (let i = 0; i < 200 && !text.includes(': connected'); i++) await new Promise(r => setTimeout(r, 10));
  assert.ok(text.includes(': connected'), 'the events stream is connected');

  // The turn itself, over HTTP: a slow answer, so the running frame has time to arrive first.
  const res = await fetch(`${base}/api/chat/stream`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionId: 'chat-h-turn', message: 'SCRIPT:slow 120', remoteModel, workspaceId: null, history: [] }) });
  assert.equal(res.status, 200, `chat/stream: ${res.status}`);
  let lastDeltaAt = 0;
  const frames = [];
  let buffer = '';
  for await (const chunk of res.body) {
    buffer += chatDecoder.decode(chunk, { stream: true });
    let i;
    while ((i = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, i).trim();
      buffer = buffer.slice(i + 1);
      if (!line) continue;
      const frame = JSON.parse(line);
      frames.push(frame);
      if (frame.type === 'delta') lastDeltaAt = Date.now();
    }
  }
  assert.equal(frames.at(-1)?.type, 'done', 'the turn finished');

  await waitFor({ probe: () => turnFrames(text), done: seen => seen.some(f => f.state === 'ended'), what: 'the turn event that says the turn ended', timeoutMs: 10_000, intervalMs: 50 });
  controller.abort();
  await reading;

  const turns = turnFrames(text);
  /* `running` comes when the request is accepted and again when the turn is born; a page ignores the repeat, so the states
     are compared with consecutive duplicates folded. */
  assert.deepEqual(turns.map(f => f.state).filter((state, at, all) => state !== all[at - 1]), ['running', 'ended'],
    'running before the answer is done, then one ended');
  assert.deepEqual([...new Set(turns.map(f => f.chatId))], ['chat-h-turn'], 'and every frame is for that chat');
  assert.ok(Number.isFinite(turns[0].startedAt), 'the running frame says when the turn was born: ' + turns[0].startedAt);
  assert.ok(Math.abs(Date.now() - turns[0].startedAt) < 10 * 60_000, 'and that time is this turn, not an old one');
  assert.ok(runningAt !== null, 'the running frame arrived while the chat was still streaming');
  assert.ok(runningAt <= lastDeltaAt, `the running frame came before the last delta (${runningAt - lastDeltaAt} ms)`);
  assert.ok(!text.includes('sk-turn-stream'), 'the stream carries no key');
});
