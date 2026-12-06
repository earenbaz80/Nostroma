/**
 * Test a connection before it is used (Settings -> Tools): an MCP server's handshake, or a search key.
 *
 * The server test speaks the Model Context Protocol itself: `initialize`, then `tools/list` over stdio, or
 * `initialize` over streamable HTTP. It never saves the connection; the person only learns whether it works.
 * The search key test makes the smallest search each service allows, so a key that is pasted wrong fails here
 * rather than in the middle of a chat.
 */
import { spawn } from 'node:child_process';
import { createExaSearch, createPerplexitySearch } from '../web-search-keyed.mjs';

const TIMEOUT_MS = 15_000;
const PROTOCOL_VERSION = '2024-11-05';
const clean = value => String(value ?? '').trim();

/** Windows: quote every part so cmd.exe starts a path with spaces (`C:\\Program Files\\…`) and its arguments. */
const windowsLine = (command, args) => `"${[command, ...args].map(value => `"${String(value).replace(/"/g, '""')}"`).join(' ')}"`;

const detail = text => {
  const body = String(text ?? '').trim();
  if (!body) return '';
  try {
    const parsed = JSON.parse(body);
    const said = parsed.error?.message ?? parsed.error ?? parsed.message;
    if (typeof said === 'string' && said.trim()) return ` ${said.trim().slice(0, 240)}`;
  } catch { /* not JSON: the text is the detail */ }
  return ` ${body.slice(0, 240)}`;
};

function parseMessage(text) {
  const body = String(text ?? '').trim();
  if (!body) throw new Error('The server sent an empty answer.');
  try {
    const parsed = JSON.parse(body);
    if (parsed && typeof parsed === 'object') return parsed;
  } catch { /* a stream of events, read below */ }
  for (const line of body.split(/\r?\n/)) {
    if (!line.startsWith('data:')) continue;
    const data = line.slice(5).trim();
    if (!data || data === '[DONE]') continue;
    try {
      const parsed = JSON.parse(data);
      if (parsed && typeof parsed === 'object' && (parsed.id !== undefined || parsed.result || parsed.error)) return parsed;
    } catch { /* another event */ }
  }
  throw new Error('The server answered in a form that could not be read.');
}

function serverName(init) {
  const name = init?.serverInfo?.name;
  return typeof name === 'string' && name.trim() ? name.trim().slice(0, 80) : 'The server';
}

/** An MCP server started as a program: its first two answers, then it is stopped. */
function probeStdio(command, args) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      // Windows starts `npx` and other command wrappers through cmd.exe. Nothing is passed through a shell elsewhere.
      child = process.platform === 'win32'
        ? spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', windowsLine(command, args)], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, windowsVerbatimArguments: true })
        : spawn(command, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    } catch (error) {
      reject(new Error(`The server could not start.${detail(error?.message ?? error)}`));
      return;
    }
    let buffer = '';
    let stderr = '';
    let settled = false;
    const pending = new Map();
    const fail = error => {
      if (settled) return;
      settled = true;
      for (const entry of pending.values()) { clearTimeout(entry.timer); entry.reject(error); }
      pending.clear();
      try { child.kill(); } catch { /* gone */ }
      const tail = stderr.trim().split(/\r?\n/).filter(Boolean).slice(-3).join(' ');
      reject(new Error(`${error instanceof Error ? error.message : String(error)}${tail ? ` ${tail.slice(0, 500)}` : ''}`));
    };
    const finish = value => {
      if (settled) return;
      settled = true;
      for (const entry of pending.values()) { clearTimeout(entry.timer); entry.reject(new Error('The test finished.')); }
      pending.clear();
      try { child.kill(); } catch { /* gone */ }
      resolve(value);
    };
    const request = (id, method, params) => new Promise((res, rej) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        rej(new Error(`The server did not answer ${method} in ${TIMEOUT_MS / 1000} seconds.`));
      }, TIMEOUT_MS);
      pending.set(id, { resolve: res, reject: rej, timer });
      try {
        child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`, error => {
          if (!error) return;
          clearTimeout(timer);
          pending.delete(id);
          rej(new Error(`The server could not be asked.${detail(error.message)}`));
        });
      } catch (error) {
        clearTimeout(timer);
        pending.delete(id);
        rej(new Error(`The server could not be asked.${detail(error?.message ?? error)}`));
      }
    });

    child.stdin.on('error', () => { /* the close below says what happened */ });
    child.stderr.on('data', chunk => { stderr = (stderr + chunk.toString()).slice(-3000); });
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      buffer += chunk;
      let end;
      while ((end = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, end).trim();
        buffer = buffer.slice(end + 1);
        if (!line) continue;
        let message;
        try { message = JSON.parse(line); } catch { continue; }
        const entry = pending.get(message.id);
        if (!entry) continue;
        clearTimeout(entry.timer);
        pending.delete(message.id);
        if (message.error) entry.reject(new Error(String(message.error.message ?? 'The server refused the request.')));
        else entry.resolve(message.result ?? {});
      }
    });
    child.on('error', error => fail(new Error(`The server could not start.${detail(error.message)}`)));
    child.on('close', code => {
      if (!settled) fail(new Error(`The server stopped before answering (exit ${code}).`));
    });

    void (async () => {
      try {
        const init = await request(1, 'initialize', { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 'Nostroma', version: '0.1.0' } });
        child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
        const list = await request(2, 'tools/list', {});
        const tools = (Array.isArray(list?.tools) ? list.tools : []).map(tool => clean(tool?.name)).filter(Boolean).slice(0, 100);
        const name = serverName(init);
        finish({ summary: tools.length ? `${name} answered; ${tools.length} tool${tools.length === 1 ? '' : 's'}.` : `${name} answered; it lists no tools.`, tools });
      } catch (error) {
        fail(error);
      }
    })();
  });
}

/** An MCP server reached by streamable HTTP: one initialize request, without a session to keep. */
async function probeHttp(address) {
  let response;
  try {
    response = await fetch(address, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 'Nostroma', version: '0.1.0' } } }),
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    throw new Error(`The server could not be reached.${detail(error?.message ?? error)}`);
  }
  const text = await response.text().catch(() => '');
  if (!response.ok) throw new Error(`The server answered ${response.status}.${detail(text)}`);
  const message = parseMessage(text);
  if (message.error) throw new Error(`The server refused the request.${detail(JSON.stringify(message.error))}`);
  const name = serverName(message.result);
  return { summary: `${name} answered.` };
}

/** The server's program (stdio) or web address (streamable HTTP). */
export async function probeMcpServer({ address, args = [] } = {}) {
  const server = clean(address);
  if (!server) throw new Error('Enter the server’s web address, or the program that starts it.');
  const argv = (Array.isArray(args) ? args : []).map(clean).filter(Boolean);
  if (/^https?:\/\//i.test(server)) {
    let url;
    try { url = new URL(server); } catch { throw new Error('That web address is not valid.'); }
    if (url.username || url.password) throw new Error('Use a web address without a user name or password in it.');
    return probeHttp(url.href);
  }
  return probeStdio(server, argv);
}

/** A small request with the key, so a wrong key is found here instead of during a chat. */
export async function probeSearchKey({ provider, key } = {}) {
  const service = clean(provider);
  const apiKey = clean(key);
  if (!apiKey) throw new Error('Paste the key first, then test it.');
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  if (service === 'exa') {
    await createExaSearch({ key: apiKey }).search({ query: 'Nostroma', maxResults: 1 }, signal);
    return { summary: 'Exa accepted the key.' };
  }
  if (service === 'perplexity') {
    await createPerplexitySearch({ key: apiKey }).search({ query: 'What is 2 + 2?', maxResults: 1 }, signal);
    return { summary: 'Perplexity accepted the key.' };
  }
  if (service === 'deepseek') {
    let response;
    try {
      response = await fetch('https://api.deepseek.com/models', {
        headers: { authorization: `Bearer ${apiKey}`, accept: 'application/json' },
        signal,
      });
    } catch (error) {
      throw new Error(`DeepSeek could not be reached.${detail(error?.message ?? error)}`);
    }
    if (response.status === 401 || response.status === 403) throw new Error('DeepSeek did not accept the key. Check it and paste it again.');
    if (!response.ok) throw new Error(`DeepSeek answered ${response.status}.${detail(await response.text().catch(() => ''))}`);
    return { summary: 'DeepSeek accepted the key.' };
  }
  throw new Error('That search service does not use a key.');
}
