import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { waitForHost } from './helpers/host-ready.mjs';

const cwd = fileURLToPath(new URL('..', import.meta.url));
const freePort = () => new Promise(done => {
  const server = createServer();
  server.listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => done(port)); });
});

/** Ends the host and waits for it: the exit is part of the cleanup, not something to hope for. */
const stop = child => (child.exitCode !== null || child.signalCode !== null ? Promise.resolve()
  : new Promise(resolve => { child.once('exit', resolve); child.kill(); }));
/** Removing the scratch folder is housekeeping, not a question the test asks: a lock left by the OS is not a failure. */
const removeScratch = dir => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* left to the OS */ } };

test('the GitHub routes say what is saved, refuse an empty token, and refuse anything that is not a repository', async t => {
  const home = mkdtempSync(join(tmpdir(), 'nostroma-github-'));
  const port = await freePort();
  const host = spawn(process.execPath, ['server/index.mjs'], {
    cwd,
    env: { ...process.env, NOSTROMA_HOME: home, NOSTROMA_WORKSPACE: home, NOSTROMA_REAL_ENGINE: '0', NOSTROMA_PORT: String(port), NOSTROMA_BIND: '127.0.0.1' },
    stdio: 'ignore',
  });
  t.after(async () => { await stop(host); removeScratch(home); });
  const base = `http://127.0.0.1:${port}`;
  const call = async (method, path, body) => {
    const res = await fetch(base + path, {
      method,
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };
  await waitForHost({ probe: async () => (await call('GET', '/api/github')).status === 200, child: host, what: `${base}/api/github` });

  assert.deepEqual((await call('GET', '/api/github')).body, { connected: false, login: '' }, 'no token is the starting point');

  const empty = await call('POST', '/api/github', { token: '   ' });
  assert.equal(empty.status, 400);
  assert.match(empty.body.error, /Paste a GitHub token/);

  const noToken = await call('GET', '/api/github/repos');
  assert.equal(noToken.status, 400);
  assert.match(noToken.body.error, /Connect GitHub first/);
  const workspaces = (await call('GET', '/api/workspaces')).body.workspaces;
  const noTokenProject = await call('POST', '/api/github/projects', { workspaceId: workspaces[0].id, mode: 'create', name: 'notes' });
  assert.equal(noTokenProject.status, 400);
  assert.match(noTokenProject.body.error, /Connect GitHub first/);

  for (const repo of ['', 'Nostroma', 'https://gitlab.com/a/b', '../outside', 'owner/name/extra']) {
    const answer = await call('POST', '/api/workspaces/github', { repo });
    assert.equal(answer.status, 400, JSON.stringify(repo));
    assert.match(answer.body.error, /owner\/name/, JSON.stringify(repo));
  }

  const cleared = await call('DELETE', '/api/github');
  assert.equal(cleared.status, 200);
  assert.deepEqual(cleared.body, { connected: false, login: '' });
});
