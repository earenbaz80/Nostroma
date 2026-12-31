/**
 * MCP client adapter for Nostroma's own agent loop.
 *
 * The own runtime speaks the Model Context Protocol to two kinds of servers:
 *   - the app's own stdio server (`custom-tools-mcp.mjs`) for the person's instruction and command tools;
 *   - the tool servers set up for the default model and in Settings -> Tools (stdio programs or streamable HTTP addresses).
 *
 * Only Node built-ins are used. A server's tools appear under the same names the Harness gives them:
 * `mcp__<server>__<tool>`. A server that is switched off or removed is closed and its tools disappear on the
 * next refresh, without restarting the host.
 */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { childEnv, envVar } from '../env-compat.mjs';
import { validMcpName } from '../mcp-names.mjs';
import { endTree, ownGroup } from '../process-tree.mjs';

export const CUSTOM_TOOLS_SCRIPT = fileURLToPath(new URL('./custom-tools-mcp.mjs', import.meta.url));
export const MCP_TIMEOUT_MS = 15_000;
/** A real browser can take longer to start and open its first page than the other tool servers. */
const BROWSER_TIMEOUT_MS = 60_000;
export const MCP_PROTOCOL_VERSION = '2024-11-05';
export const BROWSER_SERVER_NAME = 'browser';
/** The plain sentences Settings -> Tools already shows when the browser switch cannot be used. */
export const BROWSER_MISSING_TEXT = Object.freeze({
  browser: 'Chrome or Edge was not found on this computer. Install one, then come back and turn this on.',
  component: 'The browser tool is not part of this installation.',
});

const slug = value => String(value).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'x';
const clean = value => String(value ?? '').trim();

/** The server entries the app itself starts for the person's instruction and command tools. */
export function customToolServers(view, { nodePath = process.execPath, scriptPath = CUSTOM_TOOLS_SCRIPT } = {}) {
  const toolFile = typeof view?.toolFile === 'string' ? view.toolFile : '';
  if (!toolFile) return [];
  const servers = [];
  if (view.hasInstructionTools) {
    servers.push({
      name: 'nostroma-instructions', transport: 'stdio', command: nodePath,
      args: [scriptPath, 'instructions', toolFile], reread: true,
    });
  }
  if (view.hasCommandTools) {
    servers.push({
      name: 'nostroma-commands', transport: 'stdio', command: nodePath,
      args: [scriptPath, 'commands', toolFile], reread: true,
    });
  }
  return servers;
}

/**
 * The browser tool server: Playwright's MCP server on the person's own Chrome, Edge or Chromium,
 * in a separate empty profile. The arguments match `profile.mjs` for the Harness. Returns null
 * when the switch is off or either the browser or the tool server is missing.
 */
export function browserToolServer(view, { nodePath = process.execPath, headless = envVar('BROWSER_HEADLESS') === '1', allowFileAccess = false, outputDir = '' } = {}) {
  const browserPath = typeof view?.browserPath === 'string' ? view.browserPath.trim() : '';
  const browserCli = typeof view?.browserCli === 'string' ? view.browserCli.trim() : '';
  if (view?.browserEnabled !== true || !browserPath || !browserCli) return null;
  return {
    name: BROWSER_SERVER_NAME,
    transport: 'stdio',
    command: nodePath,
    // Playwright MCP blocks file:// URLs unless this flag is passed. Only the automatic capture
    // server asks for it, so it can open the project's own local index.html; the browser tool
    // keeps Playwright's default restriction.
    args: [
      browserCli, '--browser', 'chromium', '--isolated', ...(headless ? ['--headless'] : []),
      ...(allowFileAccess ? ['--allow-unrestricted-file-access'] : []),
      ...(outputDir ? ['--output-dir', outputDir] : []),
      '--executable-path', browserPath,
    ],
  };
}

/** The browser's state for one Settings view: whether it is wanted, ready, or which part is missing. */
export function browserState(view, options = {}) {
  const wanted = !!view && typeof view === 'object' && (view.browserEnabled === true || view.browserWanted === true);
  if (!wanted) return { wanted: false, ready: false, missing: null, message: null, server: null };
  const browserPath = typeof view.browserPath === 'string' ? view.browserPath.trim() : '';
  const browserCli = typeof view.browserCli === 'string' ? view.browserCli.trim() : '';
  const explicit = view.browserMissing === 'browser' || view.browserMissing === 'component' ? view.browserMissing : null;
  const missing = explicit ?? (!browserPath ? 'browser' : !browserCli ? 'component' : null);
  if (missing) return { wanted: true, ready: false, missing, message: BROWSER_MISSING_TEXT[missing], server: null };
  const server = browserToolServer({ ...view, browserEnabled: true }, options);
  return { wanted: true, ready: !!server, missing: null, message: null, server };
}

/**
 * Resolve the tool servers for the own runtime exactly as `profile.mjs` does for the Harness:
 * the default local model's own `mcpServers`, then Settings -> Tools `servers` (which win on a name clash).
 * Invalid names, missing addresses and near-duplicate names are reported in `skipped`, not silently dropped.
 */
export function resolveMcpServers({ localInstances = [], defaultLocalId = null, settingsServers = {} } = {}) {
  const local = Array.isArray(localInstances) ? localInstances : [];
  const defaultInstance = local.find(instance => instance && instance.id === defaultLocalId) ?? local[0] ?? null;
  const fromLocal = defaultInstance?.mcpServers && typeof defaultInstance.mcpServers === 'object' ? defaultInstance.mcpServers : {};
  const fromSettings = settingsServers && typeof settingsServers === 'object' ? settingsServers : {};
  const merged = { ...fromLocal, ...fromSettings };
  const servers = [];
  const skipped = [];
  const secrets = new Set();
  const ids = new Set();
  for (const [name, raw] of Object.entries(merged)) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || raw.disabled === true) continue;
    if (!validMcpName(name)) { skipped.push({ name, why: 'name' }); continue; }
    const command = raw.command ? String(raw.command) : '';
    const url = raw.url ? String(raw.url) : '';
    if (!command && !url) { skipped.push({ name, why: 'address' }); continue; }
    const id = `mcp-${slug(name)}`;
    if (ids.has(id)) { skipped.push({ name, why: 'duplicate' }); continue; }
    ids.add(id);
    const env = raw.env && typeof raw.env === 'object' && !Array.isArray(raw.env)
      ? Object.fromEntries(Object.entries(raw.env).map(([key, value]) => [String(key), String(value)])) : {};
    const headers = raw.headers && typeof raw.headers === 'object' && !Array.isArray(raw.headers)
      ? Object.fromEntries(Object.entries(raw.headers).map(([key, value]) => [String(key), String(value)])) : {};
    for (const value of [...Object.values(env), ...Object.values(headers)]) {
      if (typeof value === 'string' && value.length >= 6) secrets.add(value);
    }
    if (command) {
      servers.push({
        name, transport: 'stdio', command,
        args: Array.isArray(raw.args) ? raw.args.map(String) : [],
        ...(raw.cwd ? { cwd: String(raw.cwd) } : {}),
        ...(Object.keys(env).length ? { env } : {}),
      });
    } else {
      servers.push({ name, transport: 'http', url, ...(Object.keys(headers).length ? { headers } : {}) });
    }
  }
  return { servers, skipped, secrets: [...secrets] };
}

/** The model-facing name of one tool on a connected server, with unsupported characters made safe. */
export function mcpToolName(serverName, toolName) {
  const part = String(toolName ?? '').trim().replace(/[^A-Za-z0-9_-]/g, '_') || 'tool';
  return `mcp__${serverName}__${part}`;
}

/** A connected tool's JSON schema, kept as the server wrote it and made safe for the own registry. */
export function normalizeMcpToolSchema(schema) {
  const base = schema && typeof schema === 'object' && !Array.isArray(schema) ? schema : {};
  return {
    ...base,
    type: 'object',
    properties: base.properties && typeof base.properties === 'object' && !Array.isArray(base.properties) ? base.properties : {},
    ...(Object.hasOwn(base, 'additionalProperties') ? {} : { additionalProperties: true }),
  };
}

const detail = text => {
  const body = String(text ?? '').trim();
  if (!body) return '';
  try {
    const parsed = JSON.parse(body);
    const said = parsed.error?.message ?? parsed.error ?? parsed.message;
    if (typeof said === 'string' && said.trim()) return ` ${said.trim().slice(0, 240)}`;
  } catch { /* plain text */ }
  return ` ${body.slice(0, 240)}`;
};

/** Windows: quote every part so cmd.exe starts a path with spaces and its arguments. */
const windowsLine = (command, args) => `"${[command, ...args].map(value => `"${String(value).replace(/"/g, '""')}"`).join(' ')}"`;

function envKeyOf(server) {
  const sorted = value => Object.fromEntries(Object.entries(value && typeof value === 'object' ? value : {}).sort(([a], [b]) => a.localeCompare(b)));
  return JSON.stringify([
    server.transport,
    server.command ?? '',
    Array.isArray(server.args) ? server.args.map(String) : [],
    server.cwd ?? '',
    sorted(server.env),
    server.url ?? '',
    sorted(server.headers),
  ]);
}

/** One MCP server started as a program, speaking newline-delimited JSON-RPC over stdio. */
class StdioMcpClient {
  constructor(server, { timeoutMs = MCP_TIMEOUT_MS } = {}) {
    this.server = server;
    this.timeoutMs = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : MCP_TIMEOUT_MS;
    this.child = null;
    this.buffer = '';
    this.stderr = '';
    this.pending = new Map();
    this.nextId = 1;
    this.closed = false;
    this.exitError = null;
  }

  isAlive() { return !this.closed && !!this.child; }

  async connect(signal) {
    if (this.closed) throw new Error('The tool server is not connected.');
    const command = clean(this.server.command);
    if (!command) throw new Error('The tool server has no program to start.');
    const args = Array.isArray(this.server.args) ? this.server.args.map(String) : [];
    const env = childEnv({ ...process.env, ...(this.server.env && typeof this.server.env === 'object' ? this.server.env : {}) });
    const options = {
      stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, detached: ownGroup(), env,
      ...(this.server.cwd ? { cwd: String(this.server.cwd) } : {}),
    };
    try {
      this.child = process.platform === 'win32'
        ? spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', windowsLine(command, args)], { ...options, windowsVerbatimArguments: true })
        : spawn(command, args, options);
    } catch (error) {
      this.closed = true;
      throw new Error(`The tool server could not start.${detail(error?.message ?? error)}`);
    }
    const child = this.child;
    child.stdin.on('error', () => { /* the close or error handler reports it */ });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', chunk => { this.stderr = `${this.stderr}${chunk}`.slice(-3000); });
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => this.#onData(chunk));
    child.on('error', error => this.#fail(new Error(`The tool server could not start.${detail(error?.message ?? error)}`)));
    child.on('close', code => {
      if (this.closed) return;
      const tail = this.stderr.trim().split(/\r?\n/).filter(Boolean).slice(-3).join(' ');
      this.#fail(new Error(`The tool server stopped before answering (exit ${code}).${tail ? ` ${tail.slice(0, 400)}` : ''}`));
    });
    await this.request('initialize', {
      protocolVersion: MCP_PROTOCOL_VERSION, capabilities: {},
      clientInfo: { name: 'Nostroma', version: '0.2.17' },
    }, signal);
    this.notify('notifications/initialized');
  }

  #onData(chunk) {
    this.buffer += chunk;
    let end;
    while ((end = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, end).trim();
      this.buffer = this.buffer.slice(end + 1);
      if (!line) continue;
      let message;
      try { message = JSON.parse(line); } catch { continue; }
      if (!message || message.id === undefined) continue;
      const entry = this.pending.get(message.id);
      if (!entry) continue;
      if (message.error) this.#settle(message.id, new Error(String(message.error.message ?? 'The tool server refused the request.')));
      else this.#settle(message.id, null, message.result ?? {});
    }
  }

  #settle(id, error, value) {
    const entry = this.pending.get(id);
    if (!entry) return false;
    this.pending.delete(id);
    clearTimeout(entry.timer);
    entry.cleanup?.();
    if (error) entry.reject(error); else entry.resolve(value);
    return true;
  }

  #fail(error) {
    if (this.closed) return;
    this.closed = true;
    this.exitError = error;
    for (const id of [...this.pending.keys()]) this.#settle(id, error);
    try { this.child?.stdin?.destroy?.(); } catch { /* already closed */ }
  }

  notify(method, params) {
    if (this.closed || !this.child) return;
    try {
      this.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, ...(params !== undefined ? { params } : {}) })}\n`);
    } catch { /* the close handler reports a dead server */ }
  }

  request(method, params, signal) {
    if (this.closed || !this.child) return Promise.reject(this.exitError ?? new Error('The tool server is not connected.'));
    if (signal?.aborted) return Promise.reject(new Error('The tool request was cancelled.'));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#settle(id, new Error(`The tool server did not answer ${method} in ${this.timeoutMs / 1000} seconds.`));
      }, this.timeoutMs);
      timer.unref?.();
      const onAbort = () => { this.#settle(id, new Error('The tool request was cancelled.')); };
      signal?.addEventListener?.('abort', onAbort, { once: true });
      const cleanup = () => signal?.removeEventListener?.('abort', onAbort);
      this.pending.set(id, { resolve, reject, timer, cleanup });
      try {
        this.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`, error => {
          if (error) this.#settle(id, new Error(`The tool server could not be asked.${detail(error.message)}`));
        });
      } catch (error) {
        this.#settle(id, new Error(`The tool server could not be asked.${detail(error?.message ?? error)}`));
      }
    });
  }

  async listTools(signal) {
    const result = await this.request('tools/list', {}, signal);
    return Array.isArray(result?.tools) ? result.tools : [];
  }

  callTool(name, args, signal) {
    return this.request('tools/call', { name, arguments: args && typeof args === 'object' ? args : {} }, signal);
  }

  async close() {
    if (this.closed && !this.child) return;
    this.closed = true;
    const error = new Error('The tool server was closed.');
    for (const id of [...this.pending.keys()]) this.#settle(id, error);
    try { this.child?.stdin?.destroy?.(); } catch { /* already closed */ }
    if (this.child) endTree(this.child, 'SIGKILL');
    this.child = null;
  }
}

function parseSseMessages(text) {
  const messages = [];
  let data = [];
  const flush = () => {
    if (!data.length) return;
    const raw = data.join('\n').trim();
    data = [];
    if (!raw || raw === '[DONE]') return;
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) messages.push(...parsed.filter(item => item && typeof item === 'object'));
      else if (parsed && typeof parsed === 'object') messages.push(parsed);
    } catch { /* another event kind */ }
  };
  for (const line of String(text ?? '').split(/\r?\n/)) {
    if (!line.trim()) { flush(); continue; }
    if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
  }
  flush();
  return messages;
}

function pickMessage(messages, id) {
  if (Array.isArray(messages)) {
    const exact = messages.find(message => message && message.id === id);
    if (exact) return exact;
    return messages.find(message => message && (message.result !== undefined || message.error !== undefined)) ?? null;
  }
  return messages && typeof messages === 'object' ? messages : null;
}

/** One MCP server reached by streamable HTTP. */
class HttpMcpClient {
  constructor(server, { timeoutMs = MCP_TIMEOUT_MS } = {}) {
    this.url = String(server.url ?? '');
    this.headers = server.headers && typeof server.headers === 'object' ? server.headers : {};
    this.timeoutMs = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : MCP_TIMEOUT_MS;
    this.sessionId = null;
    this.nextId = 1;
    this.closed = false;
  }

  isAlive() { return !this.closed; }

  async #post(payload, { signal = null, notification = false } = {}) {
    if (this.closed) throw new Error('The tool server is not connected.');
    const headers = new Headers();
    headers.set('content-type', 'application/json');
    headers.set('accept', 'application/json, text/event-stream');
    for (const [key, value] of Object.entries(this.headers)) headers.set(key, String(value));
    if (this.sessionId) headers.set('mcp-session-id', this.sessionId);
    const timeout = AbortSignal.timeout(this.timeoutMs);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
    let response;
    try {
      response = await fetch(this.url, {
        method: 'POST', headers, body: JSON.stringify(payload), redirect: 'error', signal: combined,
      });
    } catch (error) {
      if (signal?.aborted) throw new Error('The tool request was cancelled.');
      if (timeout.aborted) throw new Error(`The tool server did not answer in ${this.timeoutMs / 1000} seconds.`);
      throw new Error(`The tool server could not be reached.${detail(error?.message ?? error)}`);
    }
    const session = response.headers.get('mcp-session-id');
    if (session) this.sessionId = session;
    const text = await response.text().catch(() => '');
    if (notification) return { response, text, contentType: String(response.headers.get('content-type') ?? '').toLowerCase() };
    if (!response.ok) throw new Error(`The tool server answered ${response.status}.${detail(text)}`);
    const contentType = String(response.headers.get('content-type') ?? '').toLowerCase();
    let message;
    if (contentType.includes('text/event-stream')) {
      message = pickMessage(parseSseMessages(text), payload.id);
    } else {
      try { message = pickMessage(JSON.parse(text), payload.id); } catch { message = pickMessage(parseSseMessages(text), payload.id); }
    }
    if (!message) throw new Error('The tool server answered in a form that could not be read.');
    if (message.error) throw new Error(`The tool server refused the request.${detail(JSON.stringify(message.error))}`);
    return message.result ?? {};
  }

  async connect(signal) {
    await this.#post({
      jsonrpc: '2.0', id: this.nextId++, method: 'initialize',
      params: { protocolVersion: MCP_PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 'Nostroma', version: '0.2.17' } },
    }, { signal });
    // A notification has no answer the client waits for. Some simple servers answer 202, others ignore it.
    try {
      await this.#post({ jsonrpc: '2.0', method: 'notifications/initialized' }, { signal, notification: true });
    } catch { /* tools/list below is the real handshake check */ }
  }

  async listTools(signal) {
    const result = await this.#post({ jsonrpc: '2.0', id: this.nextId++, method: 'tools/list', params: {} }, { signal });
    return Array.isArray(result?.tools) ? result.tools : [];
  }

  callTool(name, args, signal) {
    return this.#post({
      jsonrpc: '2.0', id: this.nextId++, method: 'tools/call',
      params: { name, arguments: args && typeof args === 'object' ? args : {} },
    }, { signal });
  }

  async close() { this.closed = true; }
}

export function createMcpClient(server, { timeoutMs = MCP_TIMEOUT_MS } = {}) {
  if (!server || typeof server !== 'object') throw new Error('The tool server is not configured.');
  if (server.transport === 'http' || server.url) {
    if (!server.url) throw new Error('The tool server has no web address.');
    return new HttpMcpClient(server, { timeoutMs });
  }
  return new StdioMcpClient(server, { timeoutMs });
}

/** One MCP tools/call result as the own registry's plain result shape. */
export function shapeMcpResult(result) {
  const parts = Array.isArray(result?.content) ? result.content : [];
  const text = parts.map(part => typeof part?.text === 'string' ? part.text : part?.type ? `[${part.type}]` : '').filter(Boolean).join('\n');
  if (result?.isError) {
    return { ok: false, error: { code: 'tool_error', message: text || 'The tool failed.' } };
  }
  const output = text || (result?.structuredContent !== undefined ? JSON.stringify(result.structuredContent) : '(no output)');
  return {
    ok: true, output,
    ...(result?.structuredContent !== undefined ? { structuredContent: result.structuredContent } : {}),
  };
}

/**
 * Keeps one live client per active tool server. `sync()` is called before each model round with the
 * current server list: removed or changed servers are closed, new ones connect and list their tools.
 * The app's own instruction/command servers re-list their tools on every sync, so a Settings change
 * takes effect without a restart.
 */
export function createMcpPool({ timeoutMs = MCP_TIMEOUT_MS, log = () => {} } = {}) {
  const entries = new Map(); // server name -> { key, client, tools, reread }
  const logged = new Set();
  let chain = Promise.resolve();
  const serial = run => {
    const next = chain.then(run, run);
    chain = next.then(() => {}, () => {});
    return next;
  };

  async function closeEntry(name, entry) {
    try { await entry?.client?.close?.(); } catch { /* already gone */ }
    entries.delete(name);
  }

  function sync(servers, { signal = null } = {}) {
    return serial(async () => {
      const list = Array.isArray(servers) ? servers.filter(server => server && typeof server.name === 'string') : [];
      const wanted = new Map(list.map(server => [server.name, server]));
      for (const [name, entry] of [...entries]) {
        const want = wanted.get(name);
        if (!want || envKeyOf(want) !== entry.key) await closeEntry(name, entry);
      }
      const active = [];
      for (const [name, server] of wanted) {
        if (signal?.aborted) break;
        const key = envKeyOf(server);
        let entry = entries.get(name);
        try {
          if (entry && (entry.client?.closed || !entry.client?.isAlive?.())) {
            await closeEntry(name, entry);
            entry = null;
          }
          if (!entry) {
            const client = createMcpClient(server, { timeoutMs: server.name === BROWSER_SERVER_NAME ? Math.max(timeoutMs, BROWSER_TIMEOUT_MS) : timeoutMs });
            await client.connect(signal);
            const tools = await client.listTools(signal);
            entry = { key, client, tools, reread: server.reread === true };
            entries.set(name, entry);
          } else if (server.reread === true || entry.reread) {
            entry.tools = await entry.client.listTools(signal);
            entry.reread = server.reread === true || entry.reread;
          }
          active.push({ server, client: entry.client, tools: Array.isArray(entry.tools) ? entry.tools : [] });
        } catch (error) {
          if (entry) await closeEntry(name, entry);
          if (signal?.aborted) break;
          const logKey = `${name}:${key}`;
          if (!logged.has(logKey)) {
            logged.add(logKey);
            log(`own · tool server ${name} could not be used: ${clean(error?.message ?? error).slice(0, 500)}`);
          }
        }
      }
      return active;
    });
  }

  async function callTool(serverName, toolName, args, { signal = null } = {}) {
    const entry = entries.get(serverName);
    if (!entry || entry.client?.closed) {
      return { ok: false, error: { code: 'tool_unavailable', message: 'That tool server is no longer available.' } };
    }
    try {
      const result = await entry.client.callTool(toolName, args, signal);
      return shapeMcpResult(result);
    } catch (error) {
      return { ok: false, error: { code: 'tool_error', message: clean(error?.message ?? error) || 'The tool failed.' } };
    }
  }

  function close() {
    return serial(async () => {
      for (const [name, entry] of [...entries]) await closeEntry(name, entry);
      entries.clear();
    });
  }

  return { sync, callTool, close, activeServerNames: () => [...entries.keys()] };
}
