/**
 * A LAN bridge for the Android app.
 *
 * The bridge has its own listener and a short-lived pairing code. A phone
 * exchanges the code for a token, then uses the token for the desktop's model
 * API (`/v1/*`), the chat mirror (`/mirror/chats`) and a small read-mostly
 * set of remote screens (`/remote/*`: engine, models, skills, tasks,
 * workspaces, monitor and the coding assistant's turns). It never serves the app UI or the host controls.
 */
import http from 'node:http';
import os from 'node:os';
import { createHash, randomBytes, randomInt } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { error, json, readBody, readRaw, requestUrl, sameSecret, badRequest, uid } from './util.mjs';
import { qrSvg } from './qr.mjs';

export const CODE_TTL_MS = 5 * 60_000;
const MAX_ATTEMPTS = 5;
const ATTEMPT_WINDOW_MS = 60_000;

const hashToken = token => createHash('sha256').update(String(token)).digest('hex');

function lanAddress() {
  try {
    for (const list of Object.values(os.networkInterfaces())) {
      for (const net of list ?? []) {
        if (net.family === 'IPv4' && !net.internal) return net.address;
      }
    }
  } catch { /* fall through */ }
  return null;
}

export function createPhoneBridge({
  chatStore,
  openai,
  hub,
  dataDir,
  getApiKey = () => null,
  getModels = () => ({ models: [], defaultModel: null }),
  desktopName = `Nostroma on ${os.hostname()}`,
  version = '0.2.17',
  host = '0.0.0.0',
  port = 8793,
  address = null,
  changed = () => {},
  privateFile = () => {},
  apiKeySet = () => false,
  getEngine = () => null,
  getModelsInfo = () => null,
  unloadModel = null,
  getSkills = () => [],
  setSkillEnabled = null,
  getTasks = () => [],
  taskAction = null,
  getWorkspaces = () => [],
  addWorkspace = null,
  updateWorkspace = null,
  removeWorkspace = null,
  getMonitor = () => null,
  agentTurn = null,
  agentApprove = null,
  agentStop = null,
  agentStatus = () => ({ state: 'unavailable' }),
}) {
  const devicesFile = join(dataDir, 'phone-devices.json');
  let devices = [];
  let listener = null;
  let active = false;
  let code = null;
  let expiresAt = 0;
  let attempts = new Map();
  let boundPort = port;

  function load() {
    try {
      if (!existsSync(devicesFile)) return;
      const parsed = JSON.parse(readFileSync(devicesFile, 'utf8'));
      if (parsed?.v !== 1 || !Array.isArray(parsed.devices)) return;
      devices = parsed.devices.filter(d => d && typeof d.id === 'string' && typeof d.tokenHash === 'string' && typeof d.name === 'string')
        .map(d => ({
          id: d.id,
          name: d.name.slice(0, 80),
          tokenHash: d.tokenHash,
          createdAt: typeof d.createdAt === 'string' ? d.createdAt : new Date().toISOString(),
          lastSeenAt: typeof d.lastSeenAt === 'string' ? d.lastSeenAt : null,
        }));
    } catch { /* a damaged list starts empty */ }
  }
  function save() {
    try {
      mkdirSync(dataDir, { recursive: true });
      writeFileSync(devicesFile, JSON.stringify({ v: 1, devices }, null, 2), { mode: 0o600 });
      try { privateFile(devicesFile); } catch { /* best effort */ }
    } catch { /* pairing keeps working for this run */ }
  }
  load();

  const publicDevices = () => devices.map(({ tokenHash, ...device }) => device);
  const newCode = () => {
    code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    expiresAt = Date.now() + CODE_TTL_MS;
    return code;
  };
  const baseUrl = () => {
    const loopback = host === '127.0.0.1' || host === 'localhost' || host === '::1';
    const hostPart = address ?? (loopback ? host : lanAddress()) ?? '127.0.0.1';
    return `http://${hostPart}:${boundPort}`;
  };
  const pairingPayload = () => code ? `nostroma://pair?url=${encodeURIComponent(baseUrl())}&code=${code}` : null;

  function state() {
    const live = active && code && Date.now() < expiresAt;
    const payload = active && code ? pairingPayload() : null;
    const warn = active && host !== '127.0.0.1' && host !== 'localhost' && host !== '::1' && !lanAddress() && !address ? 'This computer has no local network address. Connect it to the same Wi-Fi as the phone.' : null;
    return {
      active,
      url: active ? baseUrl() : null,
      port: active ? boundPort : null,
      code: live ? code : null,
      expiresAt: active ? expiresAt : null,
      payload: live ? payload : null,
      qrSvg: live ? qrSvg(payload) : null,
      devices: publicDevices(),
      desktopName,
      warning: warn,
    };
  }
  const emit = () => { try { changed(state()); } catch { /* listeners must not break the bridge */ } };

  function attemptAllowed(ip) {
    const now = Date.now();
    const row = attempts.get(ip);
    if (!row || row.resetAt <= now) { attempts.set(ip, { count: 1, resetAt: now + ATTEMPT_WINDOW_MS }); return true; }
    row.count++;
    return row.count <= MAX_ATTEMPTS;
  }
  function attemptFailed(ip) {
    const now = Date.now();
    const row = attempts.get(ip);
    if (!row || row.resetAt <= now) attempts.set(ip, { count: 1, resetAt: now + ATTEMPT_WINDOW_MS });
  }
  function attemptSucceeded(ip) { attempts.delete(ip); }

  function authenticate(req) {
    const header = req.headers?.authorization;
    const token = typeof header === 'string' && header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (!token) return null;
    const hash = hashToken(token);
    const device = devices.find(d => sameSecret(hash, d.tokenHash));
    if (!device) return null;
    device.lastSeenAt = new Date().toISOString();
    return device;
  }

  function pairInfo(device) {
    const models = getModels() ?? { models: [], defaultModel: null };
    return {
      desktopName,
      baseUrl: baseUrl(),
      version,
      apiKeySet: !!apiKeySet(),
      models: models.models ?? [],
      defaultModel: models.defaultModel ?? null,
      device: { id: device.id, name: device.name },
    };
  }

  async function claim(req, res, _url) {
    const ip = String(req.socket?.remoteAddress ?? 'unknown');
    if (!attemptAllowed(ip)) return error(res, 429, 'Too many attempts. Wait a minute and try again.');
    let body;
    try { body = await readBody(req, 16 * 1024); }
    catch { attemptFailed(ip); return error(res, 400, 'The pairing request must be JSON.'); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) { attemptFailed(ip); return error(res, 400, 'The pairing request must be JSON.'); }
    const given = typeof body.code === 'string' ? body.code.trim() : '';
    if (!/^\d{6}$/.test(given)) { attemptFailed(ip); return error(res, 400, 'Enter the 6-digit code.'); }
    if (!active || !code || Date.now() >= expiresAt) { attemptFailed(ip); return error(res, 401, 'That code is wrong or expired. Ask the desktop for a new code.'); }
    if (!sameSecret(given, code)) { attemptFailed(ip); return error(res, 401, 'That code is wrong or expired. Ask the desktop for a new code.'); }
    const token = randomBytes(32).toString('hex');
    const requestedId = typeof body.deviceId === 'string' && /^[A-Za-z0-9_.-]{1,64}$/.test(body.deviceId) ? body.deviceId : null;
    const device = {
      id: requestedId ?? uid('dev'),
      name: (typeof body.deviceName === 'string' && body.deviceName.trim() ? body.deviceName.trim() : 'Android device').slice(0, 80),
      tokenHash: hashToken(token),
      createdAt: new Date().toISOString(),
      lastSeenAt: new Date().toISOString(),
    };
    devices = devices.filter(d => d.id !== device.id);
    devices.push(device);
    code = null;
    expiresAt = 0;
    attemptSucceeded(ip);
    save();
    emit();
    return json(res, 200, { token, ...pairInfo(device) });
  }

  async function handle(req, res) {
    const url = requestUrl(req);
    if (!url) return badRequest(res);
    const path = url.pathname;
    const method = req.method ?? 'GET';
    res.setHeader('cache-control', 'no-store');
    if (req.headers.origin) return error(res, 403, 'This bridge is for the Android app.');
    if (method === 'OPTIONS') { res.writeHead(204); return res.end(); }
    try {
      if (path === '/pair/claim' && method === 'POST') return await claim(req, res, url);
      if (path === '/pair/claim') return error(res, 405, 'Method not allowed.');

      const device = authenticate(req);
      if (!device) return error(res, 401, 'Pair with the desktop first.');
      if (path === '/pair/me' && method === 'GET') return json(res, 200, pairInfo(device));

      if (path === '/remote/agent/turn' && method === 'POST') {
        if (!agentTurn) return error(res, 501, 'The coding assistant is not available on this desktop.');
        let body;
        try { body = await readBody(req, 1024 * 1024); }
        catch { return error(res, 400, 'The turn request must be JSON.'); }
        if (!body || typeof body !== 'object' || Array.isArray(body)) return error(res, 400, 'The turn request must be JSON.');
        const chatId = typeof body.chatId === 'string' ? body.chatId.trim() : '';
        const message = typeof body.message === 'string' ? body.message.trim() : '';
        if (!chatId || chatId.length > 200) return error(res, 400, 'Name the chat for this message.');
        if (!message) return error(res, 400, 'Type a message.');
        const capability = agentStatus() ?? {};
        res.writeHead(200, {
          'content-type': 'application/x-ndjson; charset=utf-8',
          'cache-control': 'no-cache, no-transform',
          connection: 'keep-alive',
        });
        const write = frame => { if (!res.writableEnded && !res.destroyed) res.write(`${JSON.stringify(frame)}\n`); };
        if (capability.state === 'unavailable') {
          write({ type: 'error', message: capability.reason || 'The coding assistant is not available on this desktop.', code: 'agent-unavailable' });
          res.end();
          return undefined;
        }
        const controller = new AbortController();
        res.on('close', () => { if (!res.writableEnded) controller.abort(); });
        const list = (await getWorkspaces()) ?? [];
        const requestedPath = typeof body.workspacePath === 'string' && body.workspacePath ? body.workspacePath : null;
        const workspace = requestedPath ? list.find(w => w.path === requestedPath)
          : typeof body.workspaceId === 'string' && body.workspaceId ? list.find(w => w.id === body.workspaceId) : null;
        const requestedMode = body.mode === 'mission' ? 'bypass' : body.mode;
        const mode = ['manual', 'plan', 'bypass'].includes(requestedMode) ? requestedMode : 'manual';
        const history = Array.isArray(body.history)
          ? body.history.filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
            .slice(-12).map(m => ({ role: m.role, content: m.content.slice(0, 8000) }))
          : [];
        const turnBody = {
          mode,
          thinking: typeof body.thinking === 'string' ? body.thinking : null,
          history,
          ...(typeof body.model === 'string' && body.model ? { nativeModelId: body.model } : {}),
        };
        try {
          await agentTurn({
            res, controller, chatId, body: turnBody, message, images: [],
            workspaceId: workspace?.id ?? null, workspacePath: workspace?.path ?? null,
          });
        } catch (err) {
          write({ type: 'error', message: err?.message ?? 'The bridge could not answer.' });
        }
        if (!res.writableEnded) res.end();
        return undefined;
      }
      if (path === '/remote/agent/approve' && method === 'POST') {
        if (!agentApprove) return error(res, 501, 'The coding assistant is not available on this desktop.');
        let body;
        try { body = await readBody(req, 16 * 1024); }
        catch { return error(res, 400, 'Send the answer as JSON.'); }
        if (!body || typeof body !== 'object' || Array.isArray(body)) return error(res, 400, 'Send the answer as JSON.');
        const chatId = typeof body.chatId === 'string' ? body.chatId : '';
        const callId = typeof body.callId === 'string' ? body.callId : '';
        const decision = body.decision === 'approve' || body.decision === 'deny' ? body.decision : '';
        if (!chatId || !callId || !decision) return error(res, 400, 'Send the chat, the tool and approve or deny.');
        try { return json(res, 200, (await agentApprove({ chatId, callId, decision })) ?? { ok: true }); }
        catch (err) { return error(res, err?.code === 'approval-gone' ? 409 : 400, err?.message ?? 'The answer could not be delivered.'); }
      }
      if (path === '/remote/agent/stop' && method === 'POST') {
        if (!agentStop) return error(res, 501, 'The coding assistant is not available on this desktop.');
        let body;
        try { body = await readBody(req, 16 * 1024); }
        catch { return error(res, 400, 'Send the chat as JSON.'); }
        if (!body || typeof body !== 'object' || Array.isArray(body) || typeof body.chatId !== 'string' || !body.chatId) {
          return error(res, 400, 'Name the chat to stop.');
        }
        try { return json(res, 200, (await agentStop(body.chatId)) ?? {}); }
        catch (err) { return error(res, 502, err?.message ?? 'The turn could not be stopped.'); }
      }
      if (path === '/remote/engine') {
        if (method !== 'GET') return error(res, 405, 'Method not allowed.');
        return json(res, 200, (await getEngine()) ?? {});
      }
      if (path === '/remote/models') {
        if (method !== 'GET') return error(res, 405, 'Method not allowed.');
        return json(res, 200, (await getModelsInfo()) ?? {});
      }
      if (path === '/remote/models/unload') {
        if (method !== 'POST') return error(res, 405, 'Method not allowed.');
        if (!unloadModel) return error(res, 501, 'Unloading a model is not available on this desktop.');
        try { return json(res, 200, (await unloadModel()) ?? {}); }
        catch (err) { return error(res, err?.status ?? 409, err?.message ?? 'The model could not be unloaded.'); }
      }
      if (path === '/remote/skills') {
        if (method !== 'GET') return error(res, 405, 'Method not allowed.');
        return json(res, 200, { skills: (await getSkills()) ?? [] });
      }
      const remoteSkill = /^\/remote\/skills\/([^/]+)$/.exec(path);
      if (remoteSkill) {
        if (method !== 'PATCH') return error(res, 405, 'Method not allowed.');
        if (!setSkillEnabled) return error(res, 501, 'Changing a skill is not available on this desktop.');
        let id;
        try { id = decodeURIComponent(remoteSkill[1]); } catch { return error(res, 400, 'That is not a skill id.'); }
        const body = await readBody(req, 16 * 1024);
        if (!body || typeof body !== 'object' || Array.isArray(body) || typeof body.enabled !== 'boolean') {
          return error(res, 400, 'Send whether the skill is on.');
        }
        try { return json(res, 200, { skills: (await setSkillEnabled(id, body.enabled)) ?? [] }); }
        catch (err) { return error(res, err?.status ?? 400, err?.message ?? 'The skill could not be changed.'); }
      }
      if (path === '/remote/tasks') {
        if (method !== 'GET') return error(res, 405, 'Method not allowed.');
        return json(res, 200, { tasks: (await getTasks()) ?? [] });
      }
      const remoteTask = /^\/remote\/tasks\/([^/]+)\/(run|stop|toggle)$/.exec(path);
      if (remoteTask) {
        if (method !== 'POST') return error(res, 405, 'Method not allowed.');
        if (!taskAction) return error(res, 501, 'Changing a task is not available on this desktop.');
        let id;
        try { id = decodeURIComponent(remoteTask[1]); } catch { return error(res, 400, 'That is not a task id.'); }
        try { return json(res, 200, (await taskAction(id, remoteTask[2])) ?? {}); }
        catch (err) { return error(res, err?.status ?? 400, err?.message ?? 'The task could not be changed.'); }
      }
      if (path === '/remote/workspaces') {
        if (method === 'GET') return json(res, 200, { workspaces: (await getWorkspaces()) ?? [] });
        if (method === 'POST') {
          if (!addWorkspace) return error(res, 501, 'Adding a workspace is not available on this desktop.');
          let body;
          try { body = await readBody(req, 16 * 1024); }
          catch { return error(res, 400, 'Send the folder path.'); }
          if (!body || typeof body !== 'object' || Array.isArray(body) || typeof body.path !== 'string') {
            return error(res, 400, 'Send the folder path.');
          }
          try {
            const workspace = await addWorkspace(body.path);
            return json(res, 200, { workspace, workspaces: (await getWorkspaces()) ?? [] });
          } catch (err) { return error(res, err?.status ?? 400, err?.message ?? 'The workspace could not be added.'); }
        }
        return error(res, 405, 'Method not allowed.');
      }
      const remoteWorkspace = /^\/remote\/workspaces\/([^/]+)$/.exec(path);
      if (remoteWorkspace) {
        let id;
        try { id = decodeURIComponent(remoteWorkspace[1]); } catch { return error(res, 400, 'That is not a workspace id.'); }
        if (method === 'PATCH') {
          if (!updateWorkspace) return error(res, 501, 'Changing a workspace is not available on this desktop.');
          let body;
          try { body = await readBody(req, 16 * 1024); }
          catch { return error(res, 400, 'Send the workspace changes.'); }
          if (!body || typeof body !== 'object' || Array.isArray(body)) return error(res, 400, 'Send the workspace changes.');
          try {
            const workspace = await updateWorkspace(id, body);
            return json(res, 200, { workspace, workspaces: (await getWorkspaces()) ?? [] });
          } catch (err) { return error(res, err?.status ?? 400, err?.message ?? 'The workspace could not be changed.'); }
        }
        if (method === 'DELETE') {
          if (!removeWorkspace) return error(res, 501, 'Removing a workspace is not available on this desktop.');
          try {
            await removeWorkspace(id);
            return json(res, 200, { ok: true, workspaces: (await getWorkspaces()) ?? [] });
          } catch (err) { return error(res, err?.status ?? 400, err?.message ?? 'The workspace could not be removed.'); }
        }
        return error(res, 405, 'Method not allowed.');
      }
      if (path === '/remote/monitor') {
        if (method !== 'GET') return error(res, 405, 'Method not allowed.');
        return json(res, 200, (await getMonitor()) ?? {});
      }

      if (/^\/v1\/(models|chat\/completions|messages|responses)$/.test(path)) {
        const allowed = path === '/v1/responses' ? method === 'POST' : ['GET', 'POST'].includes(method);
        if (!allowed) return error(res, 405, 'Method not allowed.');
        const key = getApiKey();
        const previous = req.headers.authorization;
        if (key) req.headers.authorization = `Bearer ${key}`;
        try { await openai(req, res, path, method); }
        finally { if (key) { if (previous === undefined) delete req.headers.authorization; else req.headers.authorization = previous; } }
        return undefined;
      }

      if (path === '/mirror/chats' && method === 'GET') return json(res, 200, chatStore.list());
      if (path === '/mirror/chats') return error(res, 405, 'Method not allowed.');
      const match = /^\/mirror\/chats\/([^/]+)$/.exec(path);
      if (match) {
        let id;
        try { id = decodeURIComponent(match[1]); } catch { return error(res, 400, 'That is not a chat id.', { code: 'bad-id' }); }
        if (method === 'GET') {
          const text = await chatStore.read(id);
          if (text === null) return error(res, 404, 'No such chat.', { code: 'not-found' });
          res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(text), 'cache-control': 'no-store' });
          res.end(text);
          return undefined;
        }
        if (method === 'PUT') {
          const text = (await readRaw(req, 256 * 1024 * 1024)).toString('utf8');
          let session;
          try { session = JSON.parse(text); } catch { return error(res, 400, 'The chat must be JSON.', { code: 'bad-json' }); }
          if (!session || typeof session !== 'object' || Array.isArray(session) || session.id !== id) return error(res, 400, 'The chat does not match its id.', { code: 'bad-chat' });
          const baseHeader = req.headers['x-nostroma-base-rev'];
          const base = typeof baseHeader === 'string' && /^\d+$/.test(baseHeader) ? Number(baseHeader) : null;
          const current = chatStore.rev(id);
          if (current > 0 && base !== current) {
            return error(res, 409, 'This chat changed on the desktop. Reopen it to get the latest copy.', { code: 'conflict', rev: current });
          }
          if (current === 0 && base !== null && base !== 0) {
            return error(res, 409, 'This chat changed on the desktop. Reopen it to get the latest copy.', { code: 'conflict', rev: current });
          }
          let saved;
          try { saved = await chatStore.save(id, text, { baseRev: current, strict: true }); }
          catch (err) {
            if (err?.status === 409) return error(res, 409, err.message, { code: 'conflict', rev: chatStore.rev(id) });
            throw err;
          }
          hub?.send?.('chats', { id, rev: saved.rev, from: 'phone' });
          return json(res, 200, saved);
        }
        if (method === 'DELETE') {
          const removed = await chatStore.remove(id);
          hub?.send?.('chats', { id, deleted: true, from: 'phone' });
          return json(res, 200, removed);
        }
        return error(res, 405, 'Method not allowed.');
      }
      return error(res, 404, 'No route for this bridge.');
    } catch (err) {
      if (res.headersSent) { try { res.end(); } catch { /* closed */ } return undefined; }
      return error(res, err?.status ?? 500, err?.message ?? 'The bridge could not answer.', err?.code ? { code: err.code } : {});
    }
  }

  async function start() {
    if (active) return state();
    if (listener) throw new Error('Pairing is already starting.');
    const server = http.createServer((req, res) => { void handle(req, res); });
    listener = server;
    const listen = listenPort => new Promise((resolve, reject) => {
      const onError = error => { server.removeListener('listening', onListening); reject(error); };
      const onListening = () => { server.removeListener('error', onError); resolve(); };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(listenPort, host);
    });
    try {
      try {
        await listen(port);
      } catch (err) {
        // The port picked at startup can be taken before pairing starts: take any free port instead.
        if (err?.code !== 'EADDRINUSE' || port === 0) throw err;
        await listen(0);
      }
    } catch (err) {
      listener = null;
      throw err;
    }
    active = true;
    boundPort = listener.address().port;
    newCode();
    emit();
    return state();
  }
  async function stop() {
    if (!listener) { active = false; code = null; expiresAt = 0; return state(); }
    const current = listener;
    listener = null;
    active = false;
    code = null;
    expiresAt = 0;
    current.closeAllConnections?.();
    await new Promise(resolve => current.close(resolve));
    emit();
    return state();
  }
  function refreshCode() {
    if (!active) throw new Error('Start pairing first.');
    newCode();
    emit();
    return state();
  }
  function revoke(deviceId) {
    const before = devices.length;
    devices = devices.filter(d => d.id !== deviceId);
    if (devices.length !== before) { save(); emit(); }
    return state();
  }
  return { state, start, stop, refreshCode, revoke, devicesFile };
}
