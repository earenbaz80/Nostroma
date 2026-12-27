/** The Android bridge: pairing with a one-use code, token auth, the chat mirror with conflicts, and the model API relay. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createChatStore } from '../server/chat-store.mjs';
import { createPhoneBridge } from '../server/phone-bridge.mjs';
import { qrMatrix, qrSvg } from '../server/qr.mjs';

const session = (id, title = 'Phone chat') => ({
  id, title, createdAt: '2026-12-17T10:00:00.000Z', updatedAt: '2026-12-17T10:00:01.000Z',
  messages: [{ id: 'm1', role: 'user', content: 'Hola', at: '2026-12-17T10:00:01.000Z' }],
  workspace: 'C:/Users/Someone/Projects/demo', tokensIn: 0, tokensOut: 0,
});

async function makeBridge(overrides = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'nostroma-phone-'));
  const chatStore = createChatStore({ dir: dataDir });
  const events = [];
  const hub = { send: (event, payload) => events.push({ event, payload }) };
  let lastAuth = null;
  const openai = async (req, res, path) => {
    lastAuth = req.headers.authorization ?? null;
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(path === '/v1/models' ? { object: 'list', data: [{ id: 'nostroma-test', object: 'model' }] } : { ok: true }));
  };
  const bridge = createPhoneBridge({
    chatStore, openai, hub, dataDir, host: '127.0.0.1', port: 0, address: '127.0.0.1',
    desktopName: 'Nostroma test', version: '0.2.17', apiKeySet: () => true,
    getModels: () => ({ models: [{ id: 'nostroma-test', name: 'Test model' }], defaultModel: 'nostroma-test' }),
    ...overrides,
  });
  return { bridge, chatStore, events, dataDir, lastAuth: () => lastAuth };
}

test('pairing: a one-use 6-digit code, a QR payload, and a stored device', async () => {
  const { bridge, dataDir } = await makeBridge();
  try {
    const initial = bridge.state();
    assert.equal(initial.active, false);
    assert.deepEqual(initial.devices, []);
    const started = await bridge.start();
    assert.equal(started.active, true);
    assert.match(started.code, /^\d{6}$/);
    assert.equal(started.url, `http://127.0.0.1:${started.port}`);
    assert.equal(started.payload, `nostroma://pair?url=${encodeURIComponent(started.url)}&code=${started.code}`);
    assert.match(started.qrSvg, /^<svg /);

    const wrong = await fetch(`${started.url}/pair/claim`, { method: 'POST', body: JSON.stringify({ code: '000000' }) });
    assert.equal(wrong.status, 401);
    assert.match((await wrong.json()).error, /wrong or expired/i);

    const claim = await fetch(`${started.url}/pair/claim`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: started.code, deviceName: 'Pixel', deviceId: 'phone-1' }),
    });
    assert.equal(claim.status, 200);
    const paired = await claim.json();
    assert.match(paired.token, /^[a-f0-9]{64}$/);
    assert.equal(paired.desktopName, 'Nostroma test');
    assert.equal(paired.baseUrl, started.url);
    assert.equal(paired.version, '0.2.17');
    assert.equal(paired.apiKeySet, true);
    assert.deepEqual(paired.models, [{ id: 'nostroma-test', name: 'Test model' }]);
    assert.equal(paired.defaultModel, 'nostroma-test');
    assert.deepEqual(paired.device, { id: 'phone-1', name: 'Pixel' });

    const again = await fetch(`${started.url}/pair/claim`, { method: 'POST', body: JSON.stringify({ code: started.code }) });
    assert.equal(again.status, 401, 'the code works once');
    const after = bridge.state();
    assert.equal(after.code, null);
    assert.equal(after.qrSvg, null);
    assert.equal(after.devices.length, 1);
    assert.equal(after.devices[0].name, 'Pixel');
    assert.equal(after.devices[0].tokenHash, undefined, 'the token hash is not sent to the page');

    const saved = JSON.parse(await readFile(join(dataDir, 'phone-devices.json'), 'utf8'));
    assert.equal(saved.v, 1);
    assert.equal(saved.devices.length, 1);
    assert.notEqual(saved.devices[0].tokenHash, paired.token, 'only a hash is stored');
    assert.match(saved.devices[0].tokenHash, /^[a-f0-9]{64}$/);
  } finally { await bridge.stop(); await rm(dataDir, { recursive: true, force: true }); }
});

test('pairing: a busy port is skipped so pairing can still start', async () => {
  const blocker = createServer();
  await new Promise((resolve, reject) => { blocker.once('error', reject); blocker.listen(0, '127.0.0.1', resolve); });
  const busy = blocker.address().port;
  const { bridge, dataDir } = await makeBridge({ port: busy });
  try {
    const started = await bridge.start();
    assert.equal(started.active, true);
    assert.notEqual(started.port, busy, 'the pair bridge moves to a free port when the startup port is taken');
    assert.equal(started.url, `http://127.0.0.1:${started.port}`);
  } finally {
    await bridge.stop();
    await new Promise(resolve => blocker.close(resolve));
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('token auth: a missing or revoked token is refused; refresh invalidates the old code; stop closes the listener', async () => {
  const { bridge, dataDir } = await makeBridge();
  try {
    const first = await bridge.start();
    const firstCode = first.code;
    const refreshed = bridge.refreshCode();
    assert.match(refreshed.code, /^\d{6}$/);
    if (firstCode !== refreshed.code) {
      const old = await fetch(`${first.url}/pair/claim`, { method: 'POST', body: JSON.stringify({ code: firstCode }) });
      assert.equal(old.status, 401, 'the old code is gone');
    }
    const claim = await fetch(`${first.url}/pair/claim`, { method: 'POST', body: JSON.stringify({ code: refreshed.code }) });
    assert.equal(claim.status, 200);
    const { token, device } = await claim.json();

    assert.equal((await fetch(`${first.url}/mirror/chats`)).status, 401);
    assert.equal((await fetch(`${first.url}/mirror/chats`, { headers: { authorization: 'Bearer nope' } })).status, 401);
    const me = await fetch(`${first.url}/pair/me`, { headers: { authorization: `Bearer ${token}` } });
    assert.equal(me.status, 200);
    assert.equal((await me.json()).device.id, device.id);

    bridge.revoke(device.id);
    assert.equal((await fetch(`${first.url}/mirror/chats`, { headers: { authorization: `Bearer ${token}` } })).status, 401);
    assert.equal(bridge.state().devices.length, 0);

    const stopped = await bridge.stop();
    assert.equal(stopped.active, false);
    await assert.rejects(fetch(`${first.url}/mirror/chats`, { headers: { authorization: `Bearer ${token}` } }));
  } finally { await bridge.stop(); await rm(dataDir, { recursive: true, force: true }); }
});

test('mirror: list, read, write with base revision, 409 without overwriting, delete, and events', async () => {
  const { bridge, chatStore, events, dataDir } = await makeBridge();
  try {
    const started = await bridge.start();
    const claimed = await (await fetch(`${started.url}/pair/claim`, { method: 'POST', body: JSON.stringify({ code: started.code }) })).json();
    const auth = { authorization: `Bearer ${claimed.token}`, 'content-type': 'application/json' };
    const base = started.url;

    const empty = await (await fetch(`${base}/mirror/chats`, { headers: auth })).json();
    assert.deepEqual([empty.v, empty.chats], [1, []]);

    const body = session('and_1');
    const put1 = await fetch(`${base}/mirror/chats/and_1`, { method: 'PUT', headers: { ...auth, 'x-nostroma-base-rev': '0' }, body: JSON.stringify(body) });
    assert.equal(put1.status, 200);
    const saved1 = await put1.json();
    assert.deepEqual({ id: saved1.id, rev: saved1.rev, conflict: saved1.conflict }, { id: 'and_1', rev: 1, conflict: false });
    assert.deepEqual(events.at(-1), { event: 'chats', payload: { id: 'and_1', rev: 1, from: 'phone' } });

    const read = await fetch(`${base}/mirror/chats/and_1`, { headers: auth });
    assert.equal(read.status, 200);
    const readJson = await read.json();
    assert.equal(readJson.rev, 1);
    assert.deepEqual(readJson.session, body);
    const list = await (await fetch(`${base}/mirror/chats`, { headers: auth })).json();
    assert.equal(list.chats[0].title, 'Phone chat');
    assert.equal(list.chats[0].workspace, body.workspace, 'the list carries the workspace for grouping');
    assert.equal(list.chats[0].pinned, false);

    // An older base (or none) cannot overwrite the desktop's newer copy.
    await chatStore.save('and_1', JSON.stringify(session('and_1', 'Desktop edit')), { baseRev: 1 });
    const stale = await fetch(`${base}/mirror/chats/and_1`, { method: 'PUT', headers: { ...auth, 'x-nostroma-base-rev': '0' }, body: JSON.stringify({ ...body, title: 'Stale phone edit' }) });
    assert.equal(stale.status, 409);
    const conflict = await stale.json();
    assert.equal(conflict.code, 'conflict');
    assert.equal(conflict.rev, 2);
    assert.equal(chatStore.rev('and_1'), 2);
    assert.equal(JSON.parse(await chatStore.read('and_1')).session.title, 'Desktop edit');

    const noBase = await fetch(`${base}/mirror/chats/and_1`, { method: 'PUT', headers: auth, body: JSON.stringify(body) });
    assert.equal(noBase.status, 409);

    const put3 = await fetch(`${base}/mirror/chats/and_1`, { method: 'PUT', headers: { ...auth, 'x-nostroma-base-rev': '2' }, body: JSON.stringify(session('and_1', 'Phone edit')) });
    assert.equal(put3.status, 200);
    assert.equal((await put3.json()).rev, 3);
    assert.equal(JSON.parse(await chatStore.read('and_1')).session.title, 'Phone edit');

    const badId = await fetch(`${base}/mirror/chats/and_1`, { method: 'PUT', headers: { ...auth, 'x-nostroma-base-rev': '3' }, body: JSON.stringify(session('other')) });
    assert.equal(badId.status, 400);

    // The strict save (used by the bridge) refuses a stale base even inside the store queue.
    await assert.rejects(chatStore.save('and_1', JSON.stringify(session('and_1', 'Race')), { baseRev: 1, strict: true }), error => error.status === 409 && error.code === 'conflict');
    assert.equal(JSON.parse(await chatStore.read('and_1')).session.title, 'Phone edit');

    assert.equal((await fetch(`${base}/mirror/chats/nope`, { headers: auth })).status, 404);
    const del = await fetch(`${base}/mirror/chats/and_1`, { method: 'DELETE', headers: auth });
    assert.equal(del.status, 200);
    assert.deepEqual(await del.json(), { id: 'and_1', removed: true });
    assert.deepEqual(events.at(-1), { event: 'chats', payload: { id: 'and_1', deleted: true, from: 'phone' } });
    assert.equal((await fetch(`${base}/mirror/chats/and_1`, { headers: auth })).status, 404);
  } finally { await bridge.stop(); await rm(dataDir, { recursive: true, force: true }); }
});

test('model API relay: only paired tokens pass, and the desktop API key is injected for the OpenAI handler', async () => {
  const { bridge, dataDir, lastAuth } = await makeBridge({ getApiKey: () => 'desktop-secret' });
  try {
    const started = await bridge.start();
    assert.equal((await fetch(`${started.url}/v1/models`)).status, 401);
    const claimed = await (await fetch(`${started.url}/pair/claim`, { method: 'POST', body: JSON.stringify({ code: started.code }) })).json();
    const auth = { authorization: `Bearer ${claimed.token}`, 'content-type': 'application/json' };

    const models = await fetch(`${started.url}/v1/models`, { headers: auth });
    assert.equal(models.status, 200);
    assert.equal((await models.json()).data[0].id, 'nostroma-test');
    assert.equal(lastAuth(), 'Bearer desktop-secret');

    const chat = await fetch(`${started.url}/v1/chat/completions`, { method: 'POST', headers: auth, body: JSON.stringify({ model: 'nostroma-test', messages: [{ role: 'user', content: 'Hola' }], stream: true }) });
    assert.equal(chat.status, 200);
    assert.deepEqual(await chat.json(), { ok: true });
    assert.equal(lastAuth(), 'Bearer desktop-secret');

    assert.equal((await fetch(`${started.url}/api/settings`, { headers: auth })).status, 404, 'host controls are not on the bridge');
    assert.equal((await fetch(`${started.url}/mirror/chats`, { headers: { ...auth, origin: 'https://example.com' } })).status, 403, 'a browser page cannot use the bridge');
  } finally { await bridge.stop(); await rm(dataDir, { recursive: true, force: true }); }
});

test('remote screens: engine, models, skills, tasks, workspaces and monitor need the paired token and use the host callbacks', async () => {
  let skills = [{ id: 'code-review', name: 'Code review', enabled: true }];
  const taskCalls = [];
  const tasks = [{ id: 'task-1', title: 'Nightly check', status: 'idle', enabled: true }];
  const { bridge, dataDir } = await makeBridge({
    getEngine: async () => ({ server: { running: true, status: 'running' }, engine: { backend: 'cuda' } }),
    getModelsInfo: () => ({ loaded: 'qwen', defaultModel: 'qwen', variants: [{ id: 'qwen', name: 'Qwen', installed: true, loaded: true }] }),
    unloadModel: async () => ({ loaded: null, defaultModel: null, variants: [] }),
    getSkills: () => skills,
    setSkillEnabled: (id, enabled) => {
      skills = skills.map(s => s.id === id ? { ...s, enabled } : s);
      return skills;
    },
    getTasks: () => tasks,
    taskAction: (id, action) => {
      if (id !== 'task-1') { const error = new Error('Task not found.'); error.status = 404; throw error; }
      taskCalls.push([id, action]);
      return { accepted: action === 'run', tasks };
    },
    getWorkspaces: () => [{ id: 'root', name: 'Nostroma', path: '/home/person/Nostroma/Workspace' }],
    getMonitor: () => ({ phase: 'idle', outputTps: 0, hardware: { gpuLoad: 3 } }),
  });
  try {
    const started = await bridge.start();
    const base = started.url;
    assert.equal((await fetch(`${base}/remote/engine`)).status, 401, 'remote screens need a paired token');
    const claimed = await (await fetch(`${base}/pair/claim`, { method: 'POST', body: JSON.stringify({ code: started.code }) })).json();
    const auth = { authorization: `Bearer ${claimed.token}`, 'content-type': 'application/json' };
    const read = async path => {
      const response = await fetch(`${base}${path}`, { headers: auth });
      assert.equal(response.status, 200, path);
      return response.json();
    };

    assert.equal((await read('/remote/engine')).server.running, true);
    const models = await read('/remote/models');
    assert.equal(models.variants[0].id, 'qwen');
    assert.equal(models.loaded, 'qwen');
    const unloaded = await fetch(`${base}/remote/models/unload`, { method: 'POST', headers: auth, body: '{}' });
    assert.equal(unloaded.status, 200);
    assert.equal((await unloaded.json()).loaded, null);

    const skillList = await read('/remote/skills');
    assert.equal(skillList.skills[0].enabled, true);
    const toggled = await fetch(`${base}/remote/skills/code-review`, { method: 'PATCH', headers: auth, body: JSON.stringify({ enabled: false }) });
    assert.equal(toggled.status, 200);
    assert.equal((await toggled.json()).skills[0].enabled, false);
    const badSkill = await fetch(`${base}/remote/skills/code-review`, { method: 'PATCH', headers: auth, body: JSON.stringify({ enabled: 'no' }) });
    assert.equal(badSkill.status, 400, 'the switch must be a boolean');

    assert.equal((await read('/remote/tasks')).tasks[0].id, 'task-1');
    const run = await fetch(`${base}/remote/tasks/task-1/run`, { method: 'POST', headers: auth, body: '{}' });
    assert.equal(run.status, 200);
    assert.equal((await run.json()).accepted, true);
    assert.deepEqual(taskCalls, [['task-1', 'run']]);
    assert.equal((await fetch(`${base}/remote/tasks/task-1/run`, { headers: auth })).status, 405);
    assert.equal((await fetch(`${base}/remote/tasks/task-9/run`, { method: 'POST', headers: auth, body: '{}' })).status, 404);

    assert.equal((await read('/remote/workspaces')).workspaces[0].name, 'Nostroma');
    assert.equal((await read('/remote/monitor')).phase, 'idle');
    assert.equal((await fetch(`${base}/remote/engine`, { method: 'POST', headers: auth })).status, 405);
    assert.equal((await fetch(`${base}/remote/unknown`, { headers: auth })).status, 404);
    assert.equal((await fetch(`${base}/api/settings`, { headers: auth })).status, 404, 'host controls stay off the bridge');
  } finally { await bridge.stop(); await rm(dataDir, { recursive: true, force: true }); }
});

test('remote screens: actions report unavailable when the host did not provide them', async () => {
  const { bridge, dataDir } = await makeBridge();
  try {
    const started = await bridge.start();
    const claimed = await (await fetch(`${started.url}/pair/claim`, { method: 'POST', body: JSON.stringify({ code: started.code }) })).json();
    const auth = { authorization: `Bearer ${claimed.token}`, 'content-type': 'application/json' };
    assert.equal((await fetch(`${started.url}/remote/models/unload`, { method: 'POST', headers: auth, body: '{}' })).status, 501);
    assert.equal((await fetch(`${started.url}/remote/tasks/t1/run`, { method: 'POST', headers: auth, body: '{}' })).status, 501);
    assert.equal((await fetch(`${started.url}/remote/workspaces`, { method: 'POST', headers: auth, body: JSON.stringify({ path: '/tmp' }) })).status, 501);
    assert.equal((await fetch(`${started.url}/remote/workspaces/root`, { method: 'PATCH', headers: auth, body: JSON.stringify({ name: 'Nope' }) })).status, 501);
    assert.equal((await fetch(`${started.url}/remote/workspaces/root`, { method: 'DELETE', headers: auth })).status, 501);
    assert.deepEqual(await (await fetch(`${started.url}/remote/skills`, { headers: auth })).json(), { skills: [] });
    assert.deepEqual(await (await fetch(`${started.url}/remote/tasks`, { headers: auth })).json(), { tasks: [] });
  } finally { await bridge.stop(); await rm(dataDir, { recursive: true, force: true }); }
});

test('remote workspaces: add, rename, archive and remove through the bridge callbacks', async () => {
  let workspaces = [{ id: 'root', name: 'Nostroma', path: '/work', aliases: [] }];
  const calls = [];
  const { bridge, dataDir } = await makeBridge({
    getWorkspaces: () => workspaces,
    addWorkspace: (path) => {
      calls.push(['add', path]);
      if (!path.trim()) { const error = new Error('Choose a folder first.'); error.status = 400; throw error; }
      const ws = { id: 'ws_demo', name: 'Demo', path, aliases: [] };
      workspaces.push(ws);
      return ws;
    },
    updateWorkspace: (id, patch) => {
      calls.push(['update', id, patch]);
      const at = workspaces.findIndex(w => w.id === id);
      if (at < 0) { const error = new Error('That workspace is not in your list.'); error.status = 404; throw error; }
      const next = { ...workspaces[at] };
      if ('name' in patch) next.name = patch.name;
      if ('archived' in patch) next.archived = patch.archived === true;
      workspaces[at] = next;
      return next;
    },
    removeWorkspace: (id) => {
      calls.push(['remove', id]);
      workspaces = workspaces.filter(w => w.id !== id);
      return { ok: true };
    },
  });
  try {
    const started = await bridge.start();
    const claimed = await (await fetch(`${started.url}/pair/claim`, { method: 'POST', body: JSON.stringify({ code: started.code }) })).json();
    const auth = { authorization: `Bearer ${claimed.token}`, 'content-type': 'application/json' };
    const base = started.url;

    const added = await fetch(`${base}/remote/workspaces`, { method: 'POST', headers: auth, body: JSON.stringify({ path: '/work/demo' }) });
    assert.equal(added.status, 200);
    const addedJson = await added.json();
    assert.equal(addedJson.workspace.id, 'ws_demo');
    assert.equal(addedJson.workspaces.length, 2);

    const bad = await fetch(`${base}/remote/workspaces`, { method: 'POST', headers: auth, body: JSON.stringify({}) });
    assert.equal(bad.status, 400);

    const changed = await fetch(`${base}/remote/workspaces/ws_demo`, { method: 'PATCH', headers: auth, body: JSON.stringify({ name: 'Renamed', archived: true }) });
    assert.equal(changed.status, 200);
    const changedJson = await changed.json();
    assert.equal(changedJson.workspace.name, 'Renamed');
    assert.equal(changedJson.workspace.archived, true);

    const missing = await fetch(`${base}/remote/workspaces/nope`, { method: 'PATCH', headers: auth, body: JSON.stringify({ name: 'X' }) });
    assert.equal(missing.status, 404);

    const removed = await fetch(`${base}/remote/workspaces/ws_demo`, { method: 'DELETE', headers: auth });
    assert.equal(removed.status, 200);
    assert.equal((await removed.json()).workspaces.length, 1);
    assert.deepEqual(calls, [
      ['add', '/work/demo'],
      ['update', 'ws_demo', { name: 'Renamed', archived: true }],
      ['update', 'nope', { name: 'X' }],
      ['remove', 'ws_demo'],
    ]);
  } finally { await bridge.stop(); await rm(dataDir, { recursive: true, force: true }); }
});

test('agent bridge: a paired phone runs a turn, approves or denies, stops, and only uses known workspaces', async () => {
  const turnCalls = [];
  const approveCalls = [];
  const stopCalls = [];
  const { bridge, dataDir } = await makeBridge({
    getWorkspaces: () => [{ id: 'root', name: 'Nostroma', path: '/work/demo' }],
    agentStatus: () => ({ state: 'idle', skippedServers: [] }),
    agentTurn: async ({ res, chatId, body, message, workspaceId, workspacePath }) => {
      turnCalls.push({ chatId, body, message, workspaceId, workspacePath });
      res.write(`${JSON.stringify({ type: 'start', agent: true, mode: body.mode })}\n`);
      res.write(`${JSON.stringify({ type: 'agent-tool', tool: { id: 'call-1', name: 'edit', state: 'proposed', verb: 'Changing a file', target: 'a.txt', effect: 'Changes a.txt', preview: 'a.txt' } })}\n`);
      res.write(`${JSON.stringify({ type: 'delta', text: 'Done.' })}\n`);
      res.write(`${JSON.stringify({ type: 'done', finishReason: 'stop', tokensIn: 3, tokensOut: 1 })}\n`);
    },
    agentApprove: async args => { approveCalls.push(args); return { ok: true }; },
    agentStop: async chatId => { stopCalls.push(chatId); return { stopped: true }; },
  });
  try {
    const started = await bridge.start();
    assert.equal((await fetch(`${started.url}/remote/agent/turn`, { method: 'POST', body: '{}' })).status, 401);
    const claimed = await (await fetch(`${started.url}/pair/claim`, { method: 'POST', body: JSON.stringify({ code: started.code }) })).json();
    const auth = { authorization: `Bearer ${claimed.token}`, 'content-type': 'application/json' };
    const base = started.url;

    assert.equal((await fetch(`${base}/remote/agent/turn`, { method: 'POST', headers: auth, body: JSON.stringify({ chatId: 'and_1' }) })).status, 400);
    const turn = await fetch(`${base}/remote/agent/turn`, { method: 'POST', headers: auth, body: JSON.stringify({
      chatId: 'and_1', message: 'Fix the file', model: 'nostroma-test', mode: 'mission', workspacePath: '/work/demo',
      history: [{ role: 'user', content: 'Hi' }, { role: 'tool', content: 'skip' }],
    }) });
    assert.equal(turn.status, 200);
    assert.match(turn.headers.get('content-type'), /ndjson/);
    const frames = (await turn.text()).trim().split('\n').map(line => JSON.parse(line));
    assert.deepEqual(frames.map(f => f.type), ['start', 'agent-tool', 'delta', 'done']);
    assert.equal(frames[0].mode, 'bypass', 'mission maps to bypass');
    assert.equal(frames[1].tool.state, 'proposed');
    assert.deepEqual(turnCalls[0], {
      chatId: 'and_1',
      body: { mode: 'bypass', thinking: null, history: [{ role: 'user', content: 'Hi' }], nativeModelId: 'nostroma-test' },
      message: 'Fix the file', workspaceId: 'root', workspacePath: '/work/demo',
    });

    const unknownWorkspace = await fetch(`${base}/remote/agent/turn`, { method: 'POST', headers: auth, body: JSON.stringify({ chatId: 'and_1', message: 'Hi', workspacePath: '/etc' }) });
    assert.equal(unknownWorkspace.status, 200);
    assert.equal(turnCalls[1].workspacePath, null, 'only known workspaces are passed');
    await unknownWorkspace.text();

    const approved = await fetch(`${base}/remote/agent/approve`, { method: 'POST', headers: auth, body: JSON.stringify({ chatId: 'and_1', callId: 'call-1', decision: 'approve' }) });
    assert.equal(approved.status, 200);
    assert.deepEqual(await approved.json(), { ok: true });
    assert.deepEqual(approveCalls, [{ chatId: 'and_1', callId: 'call-1', decision: 'approve' }]);
    assert.equal((await fetch(`${base}/remote/agent/approve`, { method: 'POST', headers: auth, body: JSON.stringify({ chatId: 'and_1', callId: 'call-1', decision: 'maybe' }) })).status, 400);

    const stopped = await fetch(`${base}/remote/agent/stop`, { method: 'POST', headers: auth, body: JSON.stringify({ chatId: 'and_1' }) });
    assert.equal(stopped.status, 200);
    assert.deepEqual(stopCalls, ['and_1']);
  } finally { await bridge.stop(); await rm(dataDir, { recursive: true, force: true }); }
});

test('QR: versions 1-9 produce valid square matrices and SVG for the longest payload', () => {
  const lengths = [1, 17, 32, 53, 78, 99, 122, 152, 180];
  const versions = lengths.map(len => {
    const { size, modules, version } = qrMatrix('a'.repeat(len));
    assert.equal(size, 17 + 4 * version);
    assert.equal(modules.length, size);
    assert.ok(modules.every(row => row.length === size));
    assert.ok(version >= 1 && version <= 9);
    return version;
  });
  assert.deepEqual(versions, [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.throws(() => qrMatrix('a'.repeat(181)), /too long/i);
  assert.match(qrSvg('nostroma://pair?url=http%3A%2F%2F192.168.1.2%3A8793&code=123456'), /^<svg /);
});
