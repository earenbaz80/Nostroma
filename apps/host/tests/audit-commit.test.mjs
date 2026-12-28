/**
 * The audit's save button (`POST /api/audit/commit`): one folder, one message, and only what that folder has
 * uncommitted. A real host process with a scratch user profile and a real git repository, because the route runs git
 * and nothing else; the repository is made here so no test depends on the machine's git identity.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { waitForHost } from './helpers/host-ready.mjs';

const HOST_DIR = resolve(import.meta.dirname, '..');
const freePort = () => new Promise(r => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });

async function start(t, { user, home, dir }) {
  const port = await freePort();
  const env = {
    ...process.env, NOSTROMA_HOME: home, NOSTROMA_PORT: String(port), USERPROFILE: user, HOME: user,
    NOSTROMA_REAL_ENGINE: '0', NOSTROMA_COMPONENTS_DIR: join(home, 'components'), GIT_CEILING_DIRECTORIES: join(home, '..'),
  };
  delete env.NOSTROMA_WORKSPACE;
  const child = spawn(process.execPath, [join(HOST_DIR, 'server', 'index.mjs')], { cwd: HOST_DIR, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let log = ''; child.stdout.on('data', d => { log += d; }); child.stderr.on('data', d => { log += d; });
  t.after(async () => {
    // A host killed by a signal has exitCode null and signalCode set: looking only at exitCode waits for an exit that
    // already happened, and the hook hangs the whole file. Both mean it is gone.
    if (child.exitCode !== null || child.signalCode !== null) return;
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }); else child.kill('SIGTERM');
    await new Promise(r => child.once('exit', r));
  });
  // Registered after the kill, because hooks run in the order they were registered: the host has to be gone before its
  // scratch folder is removed, and a file still locked on Windows must not throw here and leave that host holding the
  // whole test file open.
  t.after(() => removeScratch(dir));
  const base = `http://127.0.0.1:${port}`;
  await waitForHost({ probe: async () => (await fetch(`${base}/api/workspaces`)).ok, child, log: () => log, intervalMs: 200, what: `${base}/api/workspaces` });
  const send = async (method, path, body, headers) => {
    const r = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const headers = { 'content-type': 'application/json', 'x-nostroma-client': 'audit-test' };
  return { call: (method, path, body) => send(method, path, body, headers), bare: (method, path, body) => send(method, path, body, { 'content-type': 'application/json' }) };
}

const scratch = () => {
  const dir = mkdtempSync(join(tmpdir(), 'nostroma-audit-'));
  const user = join(dir, 'user'); const home = join(dir, 'home');
  mkdirSync(user, { recursive: true }); mkdirSync(home, { recursive: true });
  return { dir, user, home };
};

/** Removing the scratch folder is housekeeping, not a question the test asks: a lock left by the OS is not a failure. */
const removeScratch = dir => {
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* left to the OS */ }
};

/** git in a test folder; a failure that is not the test's question is a failed assertion, not a silent skip. */
const gitIn = (dir, ...args) => {
  const r = spawnSync('git', args, { cwd: dir, encoding: 'utf8', env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};

/** A folder that is a repository with one commit, and the identity it needs so the test does not read the machine's. */
function repository(dir) {
  mkdirSync(dir, { recursive: true });
  gitIn(dir, 'init', '-q');
  gitIn(dir, 'config', 'user.name', 'Nostroma test');
  gitIn(dir, 'config', 'user.email', 'test@example.invalid');
  writeFileSync(join(dir, 'readme.txt'), 'first\n');
  gitIn(dir, 'add', '-A');
  gitIn(dir, 'commit', '-q', '-m', 'first');
  return dir;
}

test('only the app\'s own pages save: the client header is required', async t => {
  const s = scratch();
  const host = await start(t, s);
  const project = repository(join(s.user, 'code'));
  writeFileSync(join(project, 'readme.txt'), 'changed\n');
  const refused = await host.bare('POST', '/api/audit/commit', { project, message: 'no header' });
  assert.equal(refused.status, 403);
  assert.equal(gitIn(project, 'log', '-1', '--format=%s'), 'first', 'nothing was committed');
});

test('a folder and a message are needed', async t => {
  const s = scratch();
  const host = await start(t, s);
  const project = repository(join(s.user, 'code'));
  assert.equal((await host.call('POST', '/api/audit/commit', {})).status, 400);
  assert.equal((await host.call('POST', '/api/audit/commit', { project })).status, 400);
  assert.equal((await host.call('POST', '/api/audit/commit', { message: 'x' })).status, 400);
  assert.equal((await host.call('POST', '/api/audit/commit', { project, message: '   ' })).status, 400);
});

test('a folder that is not there, or holds no git, is refused', async t => {
  const s = scratch();
  const host = await start(t, s);
  const missing = await host.call('POST', '/api/audit/commit', { project: join(s.user, 'not-there'), message: 'x' });
  assert.equal(missing.status, 404);
  assert.match(missing.body.error, /not found/);
  const plain = join(s.user, 'plain'); mkdirSync(plain, { recursive: true });
  const noGit = await host.call('POST', '/api/audit/commit', { project: plain, message: 'x' });
  assert.equal(noGit.status, 409);
  assert.match(noGit.body.error, /not a repository/);
});

test('a subfolder of a repository is refused, and the top folder is named', async t => {
  const s = scratch();
  const host = await start(t, s);
  const project = repository(join(s.user, 'code'));
  const inside = join(project, 'src'); mkdirSync(inside, { recursive: true });
  writeFileSync(join(inside, 'a.txt'), 'a\n');
  const answer = await host.call('POST', '/api/audit/commit', { project: inside, message: 'from a subfolder' });
  assert.equal(answer.status, 409);
  assert.ok(answer.body.error.includes(gitIn(project, 'rev-parse', '--show-toplevel')), 'the sentence names the folder to save from');
  assert.equal(gitIn(project, 'log', '-1', '--format=%s'), 'first', 'nothing was committed');
});

test('a change is saved with its message, and nothing is left uncommitted', async t => {
  const s = scratch();
  const host = await start(t, s);
  const project = repository(join(s.user, 'code'));
  writeFileSync(join(project, 'readme.txt'), 'changed\n');
  writeFileSync(join(project, 'new.txt'), 'new\n');
  const answer = await host.call('POST', '/api/audit/commit', { project, message: '  Save the two changes  ' });
  assert.equal(answer.status, 200);
  assert.match(answer.body.commit, /^[0-9a-f]{7,}$/, 'the short hash comes back to be shown');
  assert.equal(gitIn(project, 'log', '-1', '--format=%s'), 'Save the two changes', 'the message is trimmed and kept');
  assert.equal(gitIn(project, 'status', '--porcelain'), '', 'the folder is clean afterwards');
});

test('a repository with nothing to save answers with git\'s own words, not a commit', async t => {
  const s = scratch();
  const host = await start(t, s);
  const project = repository(join(s.user, 'code'));
  const answer = await host.call('POST', '/api/audit/commit', { project, message: 'nothing' });
  assert.equal(answer.status, 409);
  assert.ok(answer.body.error.length > 0, 'the reason is a sentence a person can read');
  assert.equal(gitIn(project, 'log', '-1', '--format=%s'), 'first');
});

/* -------------------------------------------------------------------------------- the changes, file by file */

test('the changes come back one file at a time, with what changed in each', async t => {
  const s = scratch();
  const host = await start(t, s);
  const project = repository(join(s.user, 'code'));
  writeFileSync(join(project, 'readme.txt'), 'changed\n');
  writeFileSync(join(project, 'new.txt'), 'new\n');
  const answer = await host.call('GET', `/api/audit/diff?project=${encodeURIComponent(project)}`);
  assert.equal(answer.status, 200);
  const byName = Object.fromEntries(answer.body.files.map(f => [f.path, f]));
  assert.equal(byName['readme.txt'].status, 'M');
  assert.match(byName['readme.txt'].text, /-first/);
  assert.match(byName['readme.txt'].text, /\+changed/);
  assert.equal(byName['new.txt'].status, '??', 'a file git does not know yet is listed too');
  assert.equal(byName['new.txt'].text, 'new\n', 'and its text is shown as it is');
  assert.equal(answer.body.truncated, false);
});

test('a file that is not text is named as binary, not dumped', async t => {
  const s = scratch();
  const host = await start(t, s);
  const project = repository(join(s.user, 'code'));
  writeFileSync(join(project, 'blob.bin'), Buffer.from([0, 1, 2, 3]));
  const answer = await host.call('GET', `/api/audit/diff?project=${encodeURIComponent(project)}`);
  const blob = answer.body.files.find(f => f.path === 'blob.bin');
  assert.ok(blob, 'it is listed');
  assert.equal(blob.binary, true);
  assert.equal(blob.text, '');
});

test('a renamed file is named by its new path, once, and its old name is not a second file', async t => {
  const s = scratch();
  const host = await start(t, s);
  const project = repository(join(s.user, 'code'));
  gitIn(project, 'mv', 'readme.txt', 'renamed.txt');
  const answer = await host.call('GET', `/api/audit/diff?project=${encodeURIComponent(project)}`);
  assert.equal(answer.status, 200);
  const renamed = answer.body.files.find(f => f.path === 'renamed.txt');
  assert.ok(renamed, 'the new path is what the screen shows');
  assert.equal(renamed.status, 'R');
  assert.match(renamed.text, /rename from readme\.txt/, 'and the change is the rename itself');
  assert.equal(answer.body.files.length, 1, 'one file, not the rename pair');
  for (const file of answer.body.files) assert.ok(existsSync(join(project, file.path)), `${file.path} is a path on disk`);
});

test('a rename saved by both of its paths goes in whole, and nothing is left staged', async t => {
  const s = scratch();
  const host = await start(t, s);
  const project = repository(join(s.user, 'code'));
  gitIn(project, 'mv', 'readme.txt', 'renamed.txt');
  const answer = await host.call('POST', '/api/audit/commit', { project, message: 'the rename only', paths: ['readme.txt', 'renamed.txt'] });
  assert.equal(answer.status, 200);
  assert.equal(gitIn(project, 'status', '--porcelain'), '', 'the old name is not left behind');
  assert.match(gitIn(project, 'log', '-1', '--name-status', '--format='), /^R100\treadme\.txt\trenamed\.txt$/m,
    'git recorded one rename, not a new file');
});

test('a file already removed is saved as its removal, with nothing left over', async t => {
  const s = scratch();
  const host = await start(t, s);
  const project = repository(join(s.user, 'code'));
  writeFileSync(join(project, 'otro.txt'), 'se queda\n');
  gitIn(project, 'add', '-A'); gitIn(project, 'commit', '-q', '-m', 'two files');
  gitIn(project, 'rm', '-q', 'readme.txt');
  writeFileSync(join(project, 'otro.txt'), 'cambiado\n');
  const answer = await host.call('POST', '/api/audit/commit', { project, message: 'the removal only', paths: ['readme.txt'] });
  assert.equal(answer.status, 200);
  assert.equal(gitIn(project, 'log', '-1', '--name-status', '--format='), 'D\treadme.txt', 'the commit is the removal');
  assert.equal(gitIn(project, 'diff', '--cached', '--name-only'), '', 'nothing else was staged');
  assert.equal(gitIn(project, 'diff', '--name-only'), 'otro.txt', 'the other change still waits in the working tree, as it was not ticked');
});

test('more changes than one answer carries are cut, and the answer says so', async t => {
  const s = scratch();
  const host = await start(t, s);
  const project = repository(join(s.user, 'code'));
  for (let i = 0; i < 65; i++) writeFileSync(join(project, `f${String(i).padStart(2, '0')}.txt`), `line ${i}\n`);
  const answer = await host.call('GET', `/api/audit/diff?project=${encodeURIComponent(project)}`);
  assert.equal(answer.status, 200);
  assert.equal(answer.body.files.length, 60, 'the answer stops at sixty files');
  assert.equal(answer.body.truncated, true, 'and says that it stopped');
  assert.ok(answer.body.files.every(f => !f.truncated), 'no single file was cut: the list was');
});

test('the diff asks who is calling, and which folder', async t => {
  const s = scratch();
  const host = await start(t, s);
  const project = repository(join(s.user, 'code'));
  assert.equal((await host.bare('GET', `/api/audit/diff?project=${encodeURIComponent(project)}`)).status, 403);
  assert.equal((await host.call('GET', '/api/audit/diff')).status, 400);
  const plain = join(s.user, 'plain'); mkdirSync(plain, { recursive: true });
  assert.equal((await host.call('GET', `/api/audit/diff?project=${encodeURIComponent(plain)}`)).status, 409);
  const inside = join(project, 'src'); mkdirSync(inside, { recursive: true });
  const sub = await host.call('GET', `/api/audit/diff?project=${encodeURIComponent(inside)}`);
  assert.equal(sub.status, 409);
  assert.match(sub.body.error, /part of the repository at/);
});

/* -------------------------------------------------------------------------------- saving the chosen files */

test('only the chosen file is saved, and the others are left as they were', async t => {
  const s = scratch();
  const host = await start(t, s);
  const project = repository(join(s.user, 'code'));
  writeFileSync(join(project, 'readme.txt'), 'changed\n');
  writeFileSync(join(project, 'new.txt'), 'new\n');
  const answer = await host.call('POST', '/api/audit/commit', { project, message: 'Only the readme', paths: ['readme.txt'] });
  assert.equal(answer.status, 200);
  assert.match(answer.body.commit, /^[0-9a-f]{7,}$/);
  assert.equal(gitIn(project, 'log', '-1', '--format=%s'), 'Only the readme');
  const left = gitIn(project, 'status', '--porcelain');
  assert.match(left, /^\?\? new\.txt$/m, 'the file that was not chosen is still untracked, exactly as it was');
  assert.doesNotMatch(left, /readme\.txt/, 'and the one that was chosen is committed');
});

test('an empty list is refused: it is not the same as leaving the list out', async t => {
  const s = scratch();
  const host = await start(t, s);
  const project = repository(join(s.user, 'code'));
  writeFileSync(join(project, 'readme.txt'), 'changed\n');
  const answer = await host.call('POST', '/api/audit/commit', { project, message: 'nothing chosen', paths: [] });
  assert.equal(answer.status, 400);
  assert.equal(gitIn(project, 'log', '-1', '--format=%s'), 'first', 'nothing was committed');
});

test('a path that climbs out, is absolute or is not there is refused', async t => {
  const s = scratch();
  const host = await start(t, s);
  const project = repository(join(s.user, 'code'));
  writeFileSync(join(project, 'readme.txt'), 'changed\n');
  for (const paths of [['../outside.txt'], [resolve(s.user, 'outside.txt')], ['no-such-file.txt']]) {
    const answer = await host.call('POST', '/api/audit/commit', { project, message: 'bad path', paths });
    assert.equal(answer.status, 400, `refused: ${paths[0]}`);
  }
  assert.equal(gitIn(project, 'log', '-1', '--format=%s'), 'first', 'nothing was committed');
  assert.match(gitIn(project, 'status', '--porcelain'), /readme\.txt/, 'and the change is still there');
});

/* -------------------------------------------------------------------------------- project actions: status and push */

/** A bare repository to stand in for origin, so the push stays on this computer. */
function bareRemote(dir) {
  mkdirSync(dir, { recursive: true });
  gitIn(dir, 'init', '--bare', '-q');
  return dir;
}

test('the project actions read the current branch, origin, pending changes and commits to push', async t => {
  const s = scratch();
  const host = await start(t, s);
  const plain = join(s.user, 'plain'); mkdirSync(plain, { recursive: true });
  assert.deepEqual((await host.call('GET', `/api/audit/git?project=${encodeURIComponent(plain)}`)).body, { repo: false }, 'a plain folder is not a repository');
  const project = repository(join(s.user, 'code'));
  const remote = bareRemote(join(s.dir, 'origin.git'));
  gitIn(project, 'remote', 'add', 'origin', remote);
  const branch = gitIn(project, 'symbolic-ref', '--short', 'HEAD');
  writeFileSync(join(project, 'readme.txt'), 'changed\n');
  writeFileSync(join(project, 'new.txt'), 'new\n');
  const before = await host.call('GET', `/api/audit/git?project=${encodeURIComponent(project)}`);
  assert.equal(before.status, 200);
  assert.equal(before.body.repo, true);
  assert.equal(before.body.ownFolder, true);
  assert.equal(before.body.branch, branch);
  assert.equal(before.body.remote, remote);
  assert.equal(before.body.changed, 2);
  assert.equal(before.body.upstream, null, 'nothing is tracked before the first push');
  assert.equal(before.body.ahead, null);
  assert.equal(before.body.hasCommits, true);
  gitIn(project, 'add', '-A');
  gitIn(project, 'commit', '-q', '-m', 'second');
  const pushed = await host.call('POST', '/api/audit/push', { project });
  assert.equal(pushed.status, 200);
  assert.equal(pushed.body.branch, branch);
  assert.equal(pushed.body.remote, remote);
  assert.equal(gitIn(remote, 'log', '-1', '--format=%s', `refs/heads/${branch}`), 'second', 'origin received the branch');
  const after = await host.call('GET', `/api/audit/git?project=${encodeURIComponent(project)}`);
  assert.equal(after.body.changed, 0);
  assert.equal(after.body.upstream, `origin/${branch}`);
  assert.equal(after.body.ahead, 0, 'the push left nothing waiting');
});

test('the project Git status needs the client header and names the repository that holds a subfolder', async t => {
  const s = scratch();
  const host = await start(t, s);
  const project = repository(join(s.user, 'code'));
  assert.equal((await host.bare('GET', `/api/audit/git?project=${encodeURIComponent(project)}`)).status, 403);
  assert.equal((await host.call('GET', '/api/audit/git')).status, 400);
  assert.equal((await host.call('GET', `/api/audit/git?project=${encodeURIComponent(join(s.user, 'missing'))}`)).status, 404);
  const inside = join(project, 'src'); mkdirSync(inside, { recursive: true });
  const sub = await host.call('GET', `/api/audit/git?project=${encodeURIComponent(inside)}`);
  assert.equal(sub.status, 200);
  assert.equal(sub.body.repo, true);
  assert.equal(sub.body.ownFolder, false);
  assert.equal(resolve(sub.body.top), resolve(project), 'the top folder is named so the screen can point there');
});

test('push is refused without the client header, without a repository, without origin and before the first commit', async t => {
  const s = scratch();
  const host = await start(t, s);
  const project = repository(join(s.user, 'code'));
  assert.equal((await host.bare('POST', '/api/audit/push', { project })).status, 403);
  assert.equal((await host.call('POST', '/api/audit/push', {})).status, 400);
  const plain = join(s.user, 'plain'); mkdirSync(plain, { recursive: true });
  assert.equal((await host.call('POST', '/api/audit/push', { project: plain })).status, 409);
  assert.equal((await host.call('POST', '/api/audit/push', { project: join(s.user, 'missing') })).status, 404);
  const noOrigin = await host.call('POST', '/api/audit/push', { project });
  assert.equal(noOrigin.status, 409);
  assert.match(noOrigin.body.error, /no origin remote/);
  const remote = bareRemote(join(s.dir, 'origin.git'));
  gitIn(project, 'remote', 'add', 'origin', remote);
  const fresh = join(s.user, 'fresh');
  mkdirSync(fresh, { recursive: true });
  gitIn(fresh, 'init', '-q');
  gitIn(fresh, 'config', 'user.name', 'Nostroma test');
  gitIn(fresh, 'config', 'user.email', 'test@example.invalid');
  gitIn(fresh, 'remote', 'add', 'origin', remote);
  const noCommits = await host.call('POST', '/api/audit/push', { project: fresh });
  assert.equal(noCommits.status, 409);
  assert.match(noCommits.body.error, /no commits yet/);
  const inside = join(project, 'src'); mkdirSync(inside, { recursive: true });
  const sub = await host.call('POST', '/api/audit/push', { project: inside });
  assert.equal(sub.status, 409);
  assert.match(sub.body.error, /part of the repository at/);
});
