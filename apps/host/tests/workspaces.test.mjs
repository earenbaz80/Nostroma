/**
 * The first workspace is never the app's own folder, and any workspace can be renamed (a display name; the path stays).
 * A real host process with a scratch user profile; no NOSTROMA_WORKSPACE, started inside the host folder like the installed app.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { waitForHost } from './helpers/host-ready.mjs';
import { createWorkspaces } from '../server/workspaces.mjs';

const HOST_DIR = resolve(import.meta.dirname, '..');
const freePort = () => new Promise(r => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function start(t, { user, home, dir }) {
  const port = await freePort();
  /* The scratch folders may sit inside the checkout; git is told not to look above
     them, so "this folder is not a repository yet" is what the test means by it. */
  const env = { ...process.env, NOSTROMA_HOME: home, NOSTROMA_PORT: String(port), NOSTROMA_PHONE_BIND: '127.0.0.1', USERPROFILE: user, HOME: user, NOSTROMA_REAL_ENGINE: '0', NOSTROMA_COMPONENTS_DIR: join(home, 'components'), GIT_CEILING_DIRECTORIES: join(home, '..') }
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
  // The chats routes answer only the app's own pages, so they carry the client header every page sends.
  const headers = { 'content-type': 'application/json', 'x-nostroma-client': 'workspaces-test' };
  const call = async (method, path, body) => { const r = await fetch(base + path, { method, headers, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: await r.json().catch(() => null) }; };
  return { call };
}

const scratch = () => { const dir = mkdtempSync(join(tmpdir(), 'nostroma-ws-')); const user = join(dir, 'user'); const home = join(dir, 'home'); mkdirSync(user, { recursive: true }); mkdirSync(home, { recursive: true }); return { dir, user, home }; };
/** Removing the scratch folder is housekeeping, not a question the test asks: a lock left by the OS is not a failure. */
const removeScratch = dir => {
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* left to the OS */ }
};

test('item 6: with nothing chosen the first workspace is Documents\\Nostroma, never the app folder', async t => {
  const s = scratch();
  const host = await start(t, s);
  const { body } = await host.call('GET', '/api/workspaces');
  const first = body.workspaces[0];
  assert.equal(first.id, 'root');
  assert.equal(resolve(first.path), join(s.user, 'Documents', 'Nostroma', 'Workspace'));
  assert.equal(first.name, 'Nostroma');
  assert.ok(existsSync(first.path), 'the folder is created');
  assert.notEqual(resolve(first.path), HOST_DIR);
});

test('item 6: a saved first workspace that is the app folder moves to the default; its chats follow through an alias', async t => {
  const s = scratch();
  mkdirSync(join(s.home, 'data'), { recursive: true });
  writeFileSync(join(s.home, 'data', 'workspaces.json'), JSON.stringify([{ id: 'root', name: 'host', path: HOST_DIR }, { id: 'ws_a', name: 'Mine', path: s.user }]));
  const host = await start(t, s);
  const { body } = await host.call('GET', '/api/workspaces');
  assert.equal(resolve(body.workspaces[0].path), join(s.user, 'Documents', 'Nostroma', 'Workspace'));
  assert.equal(body.workspaces[0].name, 'Nostroma');
  assert.deepEqual(body.workspaces[0].aliases, [HOST_DIR]);
  assert.equal(body.workspaces[1].path, s.user, 'a folder the person added is left alone');
});

test('item 6: renaming changes the display name only', async t => {
  const s = scratch();
  const host = await start(t, s);
  const before = (await host.call('GET', '/api/workspaces')).body.workspaces[0];
  const done = await host.call('PATCH', '/api/workspaces/root', { name: '  My projects  ' });
  assert.equal(done.status, 200);
  assert.equal(done.body.name, 'My projects'); assert.equal(done.body.path, before.path);
  assert.equal((await host.call('GET', '/api/workspaces')).body.workspaces[0].name, 'My projects', 'it is saved');
  assert.equal((await host.call('PATCH', '/api/workspaces/root', { name: '   ' })).status, 400);
  assert.equal((await host.call('PATCH', '/api/workspaces/nope', { name: 'x' })).status, 404);
});

test('item 6: a workspace takes a colour and can be archived; anything else is refused', async t => {
  const s = scratch();
  const host = await start(t, s);
  const painted = await host.call('PATCH', '/api/workspaces/root', { color: '#4C7FE0', archived: true });
  assert.equal(painted.status, 200);
  assert.equal(painted.body.color, '#4c7fe0');
  assert.equal(painted.body.archived, true);
  assert.equal(painted.body.name, 'Nostroma', 'a colour and the flag leave the name alone');
  const listed = (await host.call('GET', '/api/workspaces')).body.workspaces[0];
  assert.equal(listed.color, '#4c7fe0');
  assert.equal(listed.archived, true, 'both are saved');
  const renamed = await host.call('PATCH', '/api/workspaces/root', { name: 'Mine' });
  assert.equal(renamed.body.name, 'Mine');
  assert.equal(renamed.body.color, '#4c7fe0', 'a rename keeps the colour');
  assert.equal((await host.call('PATCH', '/api/workspaces/root', { color: 'red' })).status, 400);
  const cleared = await host.call('PATCH', '/api/workspaces/root', { color: null, archived: false });
  assert.equal(cleared.status, 200);
  assert.equal('color' in cleared.body, false, 'no colour means none, not an empty one');
  assert.equal('archived' in cleared.body, false);
  assert.equal((await host.call('GET', '/api/workspaces')).body.workspaces[0].color, undefined, 'clearing is saved too');
});

test('item 16: a project names the mode and the tools its chats start with', async t => {
  const s = scratch();
  const host = await start(t, s);
  const saved = await host.call('PATCH', '/api/workspaces/root', { defaults: { mode: 'plan', useTools: true } });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.body.defaults, { mode: 'plan', useTools: true });
  assert.deepEqual((await host.call('GET', '/api/workspaces')).body.workspaces[0].defaults, saved.body.defaults, 'both are saved');
  const renamed = await host.call('PATCH', '/api/workspaces/root', { name: 'Mine' });
  assert.deepEqual(renamed.body.defaults, saved.body.defaults, 'a rename keeps them');
  assert.equal((await host.call('PATCH', '/api/workspaces/root', { defaults: { mode: 'nope' } })).status, 400);
  const extra = await host.call('PATCH', '/api/workspaces/root', { defaults: { mode: 'plan', tipps: 1 } });
  assert.equal(extra.status, 400);
  assert.match(JSON.stringify(extra.body), /tipps/, 'a key it does not read is named');
  assert.equal((await host.call('PATCH', '/api/workspaces/root', { defaults: { model: { connectionId: 'c1' } } })).status, 400);
  const cleared = await host.call('PATCH', '/api/workspaces/root', { defaults: null });
  assert.equal(cleared.status, 200);
  assert.equal('defaults' in cleared.body, false, 'nothing chosen means nothing, not an empty object');
  assert.equal('defaults' in (await host.call('GET', '/api/workspaces')).body.workspaces[0], false, 'clearing is saved too');
});

test('item 16: saved defaults drop a model whose connection is gone and tools next to an API model', async t => {
  const s = scratch();
  const host = await start(t, s);
  const draft = { kind: 'custom', provider: null, name: 'Test API', baseUrl: 'https://example.com/v1', protocol: 'openai-chat', apiKey: 'x', models: [{ id: 'test-model', name: 'Test Model' }] };
  const created = await host.call('POST', '/api/model-providers', draft);
  assert.equal(created.status, 200);
  const connection = created.body.connections.find(c => c.name === 'Test API');
  assert.ok(connection, 'the connection is listed');
  const model = { connectionId: connection.id, modelId: 'test-model' };
  const saved = await host.call('PATCH', '/api/workspaces/root', { defaults: { mode: 'plan', useTools: true, model } });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.body.defaults, { mode: 'plan', model }, 'an API model takes no tools choice');
  assert.deepEqual((await host.call('GET', '/api/workspaces')).body.workspaces[0].defaults, { mode: 'plan', model }, 'the cleaned settings are what is saved');
  const gone = await host.call('DELETE', `/api/model-providers/${connection.id}`);
  assert.equal(gone.status, 200);
  assert.deepEqual((await host.call('GET', '/api/workspaces')).body.workspaces[0].defaults, { mode: 'plan' }, 'the model whose connection is gone is dropped in the host');
});

test('item 16: defaults already saved with a model that no longer exists are cleaned when the host starts', async t => {
  const s = scratch();
  mkdirSync(join(s.home, 'data'), { recursive: true });
  const stored = [{ id: 'root', name: 'Nostroma', path: join(s.user, 'Documents', 'Nostroma', 'Workspace'), defaults: { mode: 'plan', useTools: true, model: { connectionId: 'gone', modelId: 'm1' } } }];
  writeFileSync(join(s.home, 'data', 'workspaces.json'), JSON.stringify(stored));
  const host = await start(t, s);
  assert.deepEqual((await host.call('GET', '/api/workspaces')).body.workspaces[0].defaults, { mode: 'plan' }, 'the stored copy is cleaned, not only the seed of a new chat');
  assert.deepEqual(JSON.parse(readFileSync(join(s.home, 'data', 'workspaces.json'), 'utf8'))[0].defaults, { mode: 'plan' }, 'the file on disk is written back cleaned');
});

test('item 6: sharing writes the project chats into one file, and Git can be linked to the folder', async t => {
  const s = scratch();
  const host = await start(t, s);
  const workspacePath = (await host.call('GET', '/api/workspaces')).body.workspaces[0].path;
  const now = new Date().toISOString();
  const session = {
    id: 's_share1', title: 'Share me', createdAt: now, updatedAt: now, workspace: workspacePath,
    messages: [
      { id: 'm1', role: 'user', content: 'Hola' },
      { id: 'm2', role: 'assistant', content: 'Buenas' },
    ],
  };
  assert.equal((await host.call('PUT', '/api/chats/s_share1', session)).status, 200, 'the chat is saved');
  const shared = await host.call('POST', '/api/workspaces/root/share', {});
  assert.equal(shared.status, 200);
  assert.equal(shared.body.chats, 1, 'the project finds its own chat');
  const text = readFileSync(shared.body.path, 'utf8');
  assert.match(text, /## Share me/);
  assert.match(text, /\*\*You\*\*/);
  assert.match(text, /\*\*Nostroma\*\*/);
  assert.match(text, /Hola/);

  if (spawnSync('git', ['--version'], { windowsHide: true }).status !== 0) {
    t.diagnostic('git is not installed here: the repository half of this test was not run');
    return;
  }
  const before = (await host.call('GET', '/api/workspaces/root/git')).body;
  assert.equal(before.repo, false, 'the folder starts outside git');
  const linked = await host.call('POST', '/api/workspaces/root/git', { remote: 'octo/demo' });
  assert.equal(linked.status, 200);
  assert.equal(linked.body.remote, 'https://github.com/octo/demo.git');
  const state = (await host.call('GET', '/api/workspaces/root/git')).body;
  assert.equal(state.repo, true);
  assert.equal(state.remote, 'https://github.com/octo/demo.git');
  const moved = await host.call('POST', '/api/workspaces/root/git', { remote: 'https://gitlab.com/octo/other.git' });
  assert.equal(moved.status, 200);
  assert.equal((await host.call('GET', '/api/workspaces/root/git')).body.remote, 'https://gitlab.com/octo/other.git', 'a second address replaces the first');
    assert.equal((await host.call('POST', '/api/workspaces/root/git', { remote: '' })).status, 400);
});

test('item 6: the live view follows the page being worked on in the project', async t => {
  const s = scratch();
  const host = await start(t, s);
  const folder = (await host.call('GET', '/api/workspaces')).body.workspaces[0].path;
  const empty = await host.call('GET', '/api/workspace/source?root=root');
  assert.equal(empty.status, 200);
  assert.equal(empty.body.path, null, 'a folder with no page says so instead of inventing one');
  writeFileSync(join(folder, 'app.html'), '<h1>app</h1>');
  const first = await host.call('GET', '/api/workspace/source?root=root');
  assert.equal(first.body.path, 'app.html', 'the page that is there is the one followed');
  assert.ok(first.body.mtimeMs > 0, 'the page carries its stamp');
  writeFileSync(join(folder, 'index.html'), '<h1>main</h1>');
  const main = await host.call('GET', '/api/workspace/source?root=root');
  assert.equal(main.body.path, 'index.html', 'index.html wins over a newer page');
  const before = main.body.mtimeMs;
  await sleep(25);
  writeFileSync(join(folder, 'index.html'), '<h1>main, changed</h1>');
  const changed = await host.call('GET', '/api/workspace/source?root=root');
  assert.ok(changed.body.mtimeMs > before, 'the stamp moves when the page is written again');
  rmSync(join(folder, 'index.html'));
  const fallback = await host.call('GET', '/api/workspace/source?root=root');
  assert.equal(fallback.body.path, 'app.html', 'without it the newest page is followed instead');
});

test('item 6: the phone bridge uses the real workspace helpers to add, rename, archive and remove', async t => {
  const s = scratch();
  const host = await start(t, s);
  const folder = join(s.dir, 'phone-project');
  const notFolder = join(s.dir, 'not-a-folder.txt');
  mkdirSync(folder, { recursive: true });
  writeFileSync(notFolder, 'x');

  const started = await host.call('POST', '/api/phone/start', {});
  assert.equal(started.status, 200);
  assert.match(started.body.code, /^\d{6}$/);
  const bridgeUrl = started.body.url;
  const claim = await fetch(`${bridgeUrl}/pair/claim`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code: started.body.code, deviceName: 'Test phone', deviceId: 'test-phone' }),
  });
  assert.equal(claim.status, 200);
  const { token } = await claim.json();
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const remote = async (method, path, body) => {
    const r = await fetch(bridgeUrl + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => null) };
  };

  const initial = await remote('GET', '/remote/workspaces');
  assert.equal(initial.status, 200);
  assert.ok(Array.isArray(initial.body.workspaces[0].aliases), 'the bridge lists workspace aliases');

  assert.equal((await remote('POST', '/remote/workspaces', {})).status, 400);
  assert.equal((await remote('POST', '/remote/workspaces', { path: '   ' })).status, 400);
  assert.equal((await remote('POST', '/remote/workspaces', { path: join(s.dir, 'missing') })).status, 400);
  assert.equal((await remote('POST', '/remote/workspaces', { path: notFolder })).status, 400);

  const added = await remote('POST', '/remote/workspaces', { path: folder });
  assert.equal(added.status, 200);
  const id = added.body.workspace.id;
  assert.match(id, /^ws_/);
  assert.equal(added.body.workspace.path, resolve(folder));
  assert.equal(added.body.workspace.name, 'phone-project');
  assert.equal(added.body.workspaces.length, 2);
  assert.equal((await remote('POST', '/remote/workspaces', { path: folder })).status, 400, 'the same folder is not added twice');
  assert.ok((await host.call('GET', '/api/workspaces')).body.workspaces.some((w) => w.id === id), 'the desktop sees the added workspace');
  assert.deepEqual((await remote('GET', '/remote/workspaces')).body.workspaces.find((w) => w.id === id).aliases, []);

  assert.equal((await remote('PATCH', `/remote/workspaces/${id}`, { name: '   ' })).status, 400);
  assert.equal((await remote('PATCH', `/remote/workspaces/${id}`, { color: 'red' })).status, 400);
  assert.equal((await remote('PATCH', '/remote/workspaces/nope', { name: 'Nope' })).status, 404);
  const changed = await remote('PATCH', `/remote/workspaces/${id}`, { name: '  Phone project  ', color: '#AABBCC', archived: true });
  assert.equal(changed.status, 200);
  assert.equal(changed.body.workspace.name, 'Phone project');
  assert.equal(changed.body.workspace.color, '#aabbcc');
  assert.equal(changed.body.workspace.archived, true);
  assert.equal(changed.body.workspace.path, resolve(folder), 'a rename keeps the folder');
  const desktopChanged = (await host.call('GET', '/api/workspaces')).body.workspaces.find((w) => w.id === id);
  assert.equal(desktopChanged.name, 'Phone project', 'the desktop sees the new name');
  assert.equal(desktopChanged.color, '#aabbcc');
  assert.equal(desktopChanged.archived, true);
  const saved = JSON.parse(readFileSync(join(s.home, 'data', 'workspaces.json'), 'utf8')).find((w) => w.id === id);
  assert.equal(saved.name, 'Phone project', 'the change is saved to disk');
  const cleared = await remote('PATCH', `/remote/workspaces/${id}`, { color: null, archived: false });
  assert.equal(cleared.status, 200);
  assert.equal('color' in cleared.body.workspace, false);
  assert.equal('archived' in cleared.body.workspace, false);

  const rootRemoved = await remote('DELETE', '/remote/workspaces/root');
  assert.equal(rootRemoved.status, 200, 'the default workspace can be removed like any other');
  assert.equal(rootRemoved.body.workspaces.some((w) => w.id === 'root'), false);
  const removed = await remote('DELETE', `/remote/workspaces/${id}`);
  assert.equal(removed.status, 200);
  assert.equal(removed.body.ok, true);
  assert.equal(removed.body.workspaces.some((w) => w.id === id), false);
  assert.ok(existsSync(folder), 'removing a workspace leaves its folder');
  assert.equal((await host.call('GET', '/api/workspaces')).body.workspaces.some((w) => w.id === id), false, 'the desktop sees the removal');
  const savedDefault = process.env.NOSTROMA_WORKSPACE;
  process.env.NOSTROMA_WORKSPACE = join(s.dir, 'default-folder');
  try {
    assert.equal(createWorkspaces({ root: HOST_DIR, dataDir: join(s.home, 'data') }).workspaces.length, 0, 'with every workspace removed, the default does not come back on the next start');
  } finally {
    if (savedDefault === undefined) delete process.env.NOSTROMA_WORKSPACE; else process.env.NOSTROMA_WORKSPACE = savedDefault;
  }
});

test('item 6: the general audit answers with the checks it ran, and does not change anything', async t => {
  const s = scratch();
  const host = await start(t, s);
  const audit = await host.call('GET', '/api/audit');
  assert.equal(audit.status, 200);
  const ids = audit.body.checks.map(one => one.id);
  for (const id of ['data', 'space-data', 'space-models', 'engine', 'model', 'workspaces', 'chats', 'git', 'gpus']) assert.ok(ids.includes(id), `the audit covers ${id}`);
  const statuses = ['ok', 'warn', 'fail', 'unknown'];
  assert.ok(audit.body.checks.every(one => statuses.includes(one.status) && typeof one.detail === 'string'), 'every check says what it found');
  assert.equal(audit.body.checks.find(one => one.id === 'data').status, 'ok', 'the profile folder can be written');
  assert.equal(audit.body.checks.find(one => one.id === 'workspaces').status, 'ok', 'the project folder exists');
  assert.equal(statuses.reduce((total, one) => total + audit.body.counts[one], 0), audit.body.checks.length);

  // Opened from a chat, the audit is the audit of that chat's project: its folder
  // and its git state come first, and a folder that is gone is a failure.
  assert.ok(!ids.includes('project'), 'with no project the audit has no project rows');
  const project = (await host.call('GET', '/api/workspaces')).body.workspaces[0].path;
  const scoped = await host.call('GET', `/api/audit?project=${encodeURIComponent(project)}`);
  assert.equal(scoped.status, 200);
  assert.equal(scoped.body.checks[0].id, 'project', 'the project is the first thing looked at');
  assert.equal(scoped.body.checks[0].status, 'ok', 'the project folder is there');
  assert.equal(scoped.body.checks[0].detail, project, 'the row names the folder it looked at');
  const versions = scoped.body.checks.find(one => one.id === 'project-git');
  assert.ok(versions, 'the project says whether git keeps its versions');
  assert.ok(['ok', 'warn', 'unknown'].includes(versions.status), 'and answers with a status the page knows');
  const gone = await host.call('GET', `/api/audit?project=${encodeURIComponent(join(s.dir, 'not-there'))}`);
  assert.equal(gone.body.checks.find(one => one.id === 'project').status, 'fail', 'a folder that is gone is a failure');
});

test('item 6: deleting a workspace clears the scope of a tool and a group limited to it, over HTTP', async t => {
  const s = scratch();
  const host = await start(t, s);
  const folder = join(s.dir, 'scoped-project');
  mkdirSync(folder, { recursive: true });
  const made = await host.call('POST', '/api/workspaces', { path: folder });
  assert.equal(made.status, 200);
  const workspace = made.body;
  /* forgetWorkspace clears two shapes: the group scopes in `onlyIn` and the custom tools' own `onlyIn`. */
  const group = await host.call('PUT', '/api/agent/tools', { onlyIn: { shell: workspace.id } });
  assert.equal(group.status, 200);
  assert.equal(group.body.groups.find(one => one.id === 'shell').onlyIn, workspace.id, 'the group starts limited to that workspace');
  const scoped = await host.call('POST', '/api/agent/tools/custom', {
    name: 'Scoped check', about: 'Checks the scoped tool.', kind: 'command', command: 'echo scoped', onlyIn: workspace.id,
  });
  assert.equal(scoped.status, 200);
  assert.equal(scoped.body.custom.find(tool => tool.id === 'scoped_check').onlyIn, workspace.id, 'the tool starts limited to that workspace');
  const gone = await host.call('DELETE', `/api/workspaces/${encodeURIComponent(workspace.id)}`);
  assert.equal(gone.status, 200);
  const after = await host.call('GET', '/api/agent/tools');
  assert.equal(after.status, 200);
  assert.equal(after.body.groups.find(one => one.id === 'shell').onlyIn, null, 'the deleted workspace no longer limits the group');
  assert.equal(after.body.custom.find(tool => tool.id === 'scoped_check').onlyIn, null, 'the deleted workspace no longer limits the tool');
  const saved = JSON.parse(readFileSync(join(s.home, 'data', 'state.json'), 'utf8'));
  assert.equal(saved.agentTools.onlyIn.shell, undefined, 'the cleared group scope is saved, not only in memory');
  assert.equal(saved.agentTools.custom.find(tool => tool.id === 'scoped_check').onlyIn, null, 'the cleared tool scope is saved too');
});

test('item 6: deleting a workspace returns its skills to All workspaces, over HTTP', async t => {
  const s = scratch();
  const host = await start(t, s);
  const folder = join(s.dir, 'skill-project');
  mkdirSync(folder, { recursive: true });
  const made = await host.call('POST', '/api/workspaces', { path: folder });
  assert.equal(made.status, 200);
  const workspace = made.body;
  const skills = await host.call('GET', '/api/skills');
  assert.equal(skills.status, 200);
  const skill = skills.body[0];
  assert.ok(skill, 'the host lists a skill to narrow');
  const scoped = await host.call('PATCH', `/api/skills/${encodeURIComponent(skill.id)}`, { onlyIn: workspace.id });
  assert.equal(scoped.status, 200);
  assert.equal(scoped.body.find(one => one.id === skill.id).onlyIn, workspace.id, 'the skill starts limited to that workspace');
  const gone = await host.call('DELETE', `/api/workspaces/${encodeURIComponent(workspace.id)}`);
  assert.equal(gone.status, 200);
  const after = await host.call('GET', '/api/skills');
  assert.equal(after.status, 200);
  assert.equal(after.body.find(one => one.id === skill.id).onlyIn, null, 'the deleted workspace no longer limits the skill');
  const saved = JSON.parse(readFileSync(join(s.home, 'data', 'state.json'), 'utf8'));
  assert.equal(saved.skillPreferences[skill.id].onlyIn, null, 'the cleared scope is saved, not only in memory');
});

test('item 6: deleting a workspace leaves skills limited to another workspace alone, over HTTP', async t => {
  const s = scratch();
  const host = await start(t, s);
  const deletedFolder = join(s.dir, 'skill-deleted-project');
  const keptFolder = join(s.dir, 'skill-kept-project');
  mkdirSync(deletedFolder, { recursive: true });
  mkdirSync(keptFolder, { recursive: true });
  const deleted = await host.call('POST', '/api/workspaces', { path: deletedFolder });
  const kept = await host.call('POST', '/api/workspaces', { path: keptFolder });
  assert.equal(deleted.status, 200);
  assert.equal(kept.status, 200);
  const skills = await host.call('GET', '/api/skills');
  assert.equal(skills.status, 200);
  const [deletedSkill, keptSkill] = skills.body;
  assert.ok(deletedSkill && keptSkill, 'the host lists two skills to narrow');
  const scopeDeleted = await host.call('PATCH', `/api/skills/${encodeURIComponent(deletedSkill.id)}`, { onlyIn: deleted.body.id });
  const scopeKept = await host.call('PATCH', `/api/skills/${encodeURIComponent(keptSkill.id)}`, { onlyIn: kept.body.id });
  assert.equal(scopeDeleted.status, 200);
  assert.equal(scopeKept.status, 200);
  assert.equal(scopeDeleted.body.find(one => one.id === deletedSkill.id).onlyIn, deleted.body.id, 'the first skill starts limited to the workspace being deleted');
  assert.equal(scopeKept.body.find(one => one.id === keptSkill.id).onlyIn, kept.body.id, 'the second skill starts limited to the workspace being kept');
  const gone = await host.call('DELETE', `/api/workspaces/${encodeURIComponent(deleted.body.id)}`);
  assert.equal(gone.status, 200);
  const after = await host.call('GET', '/api/skills');
  assert.equal(after.status, 200);
  assert.equal(after.body.find(one => one.id === deletedSkill.id).onlyIn, null, 'the deleted workspace no longer limits its skill');
  assert.equal(after.body.find(one => one.id === keptSkill.id).onlyIn, kept.body.id, 'the skill limited to the other workspace keeps its scope');
  const saved = JSON.parse(readFileSync(join(s.home, 'data', 'state.json'), 'utf8'));
  assert.equal(saved.skillPreferences[deletedSkill.id].onlyIn, null, 'the deleted scope is saved as cleared');
  assert.equal(saved.skillPreferences[keptSkill.id].onlyIn, kept.body.id, 'the other workspace\u2019s scope is saved unchanged');
});

test('item: a project can be locked; Delete project clears its chats and, only when asked, its folder', async t => {
  const s = scratch();
  const host = await start(t, s);
  const folder = join(s.dir, 'project-delete');
  const other = join(s.dir, 'project-keep');
  mkdirSync(join(folder, 'nested'), { recursive: true });
  mkdirSync(other, { recursive: true });
  writeFileSync(join(folder, 'nested', 'notes.txt'), 'hola');
  writeFileSync(join(other, 'keep.txt'), 'hola');
  const ws = await host.call('POST', '/api/workspaces', { path: folder });
  const kept = await host.call('POST', '/api/workspaces', { path: other });
  assert.equal(ws.status, 200);
  assert.equal(kept.status, 200);
  const mkChat = (id, workspace) => ({ id, title: `Chat ${id}`, createdAt: '2026-11-04T10:00:00.000Z', updatedAt: '2026-11-04T10:00:01.000Z', workspace, messages: [{ id: `${id}-m`, role: 'user', content: 'hola', at: '2026-11-04T10:00:00.000Z' }], tokensIn: 0, tokensOut: 0 });
  assert.equal((await host.call('PUT', '/api/chats/s_proj1', mkChat('s_proj1', folder))).status, 200);
  assert.equal((await host.call('PUT', '/api/chats/s_proj2', mkChat('s_proj2', folder))).status, 200);
  assert.equal((await host.call('PUT', '/api/chats/s_keep', mkChat('s_keep', other))).status, 200);

  // The lock is saved and the project stays in the list, marked locked.
  const locked = await host.call('PATCH', `/api/workspaces/${ws.body.id}`, { locked: true });
  assert.equal(locked.status, 200);
  assert.equal(locked.body.locked, true);
  assert.ok((await host.call('GET', '/api/workspaces')).body.workspaces.some(w => w.id === ws.body.id && w.locked === true), 'the locked project stays in the list');

  // While locked, the project refuses to be deleted and nothing is touched.
  const refused = await host.call('POST', `/api/workspaces/${ws.body.id}/delete`, { deleteFolder: true });
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /locked/i);
  assert.ok(existsSync(join(folder, 'nested', 'notes.txt')), 'a refused delete touches nothing');
  assert.equal((await host.call('GET', '/api/chats/s_proj1')).status, 200, 'the chats are still there');

  // Unlocked: the chats go, and the folder stays unless it is asked for.
  const unlocked = await host.call('PATCH', `/api/workspaces/${ws.body.id}`, { locked: false });
  assert.equal(unlocked.status, 200);
  assert.equal('locked' in unlocked.body, false);
  const removed = await host.call('POST', `/api/workspaces/${ws.body.id}/delete`, {});
  assert.equal(removed.status, 200);
  assert.deepEqual(removed.body, { ok: true, chats: 2, folderDeleted: false });
  assert.equal((await host.call('GET', '/api/chats/s_proj1')).status, 404, 'the first chat file is gone');
  assert.equal((await host.call('GET', '/api/chats/s_proj2')).status, 404, 'the second chat file is gone');
  assert.equal((await host.call('GET', '/api/chats/s_keep')).status, 200, 'another project keeps its chats');
  assert.equal(existsSync(join(folder, 'nested', 'notes.txt')), true, 'the folder stays when its checkbox is off');
  assert.equal((await host.call('GET', '/api/workspaces')).body.workspaces.some(w => w.id === ws.body.id), false, 'the project leaves the list');

  // With the checkbox on, the folder and its files go too.
  const second = await host.call('POST', '/api/workspaces', { path: folder });
  assert.equal(second.status, 200);
  assert.equal((await host.call('PUT', '/api/chats/s_proj3', mkChat('s_proj3', folder))).status, 200);
  const wiped = await host.call('POST', `/api/workspaces/${second.body.id}/delete`, { deleteFolder: true });
  assert.equal(wiped.status, 200);
  assert.deepEqual(wiped.body, { ok: true, chats: 1, folderDeleted: true });
  assert.equal(existsSync(folder), false, 'the folder is deleted on disk');
  assert.equal(existsSync(other), true, 'the other project folder is untouched');

  // The computer's setup folders are never deleted on disk, even when asked.
  for (const guarded of [s.home, s.dir]) {
    const added = await host.call('POST', '/api/workspaces', { path: guarded });
    if (added.status !== 200)
      continue;
    const attempt = await host.call('POST', `/api/workspaces/${added.body.id}/delete`, { deleteFolder: true });
    assert.equal(attempt.status, 400, `refuses to delete ${guarded}`);
    assert.equal(existsSync(guarded), true, `${guarded} is still there`);
    await host.call('DELETE', `/api/workspaces/${added.body.id}`);
  }
});
