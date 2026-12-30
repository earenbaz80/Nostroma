/**
 * Short-lived Python diagnostics worker for the own loop's editor diagnostics.
 *
 * Reads one JSON request on stdin: `{ workspace, files, server }` where `server` is
 * `{ kind: 'pyright' | 'pylsp', command, args }` (files are paths relative to the workspace).
 * For `pyright` it runs the CLI with `--outputjson` on those files and reads its JSON report.
 * For `pylsp` it speaks the Language Server Protocol over stdio: initialize, didOpen for each
 * file, wait for `textDocument/publishDiagnostics`, then exit. It writes one JSON answer on
 * stdout: `{ ok: true, server, version, diagnostics }` or `{ ok: false, error }`. The host runs
 * this worker inside the read-only kernel sandbox: the workspace is a disposable mirror mounted
 * read-only, there is no network and `/tmp` is private. With `sandboxed: true` it finds a Python
 * language server inside the sandbox (a Linux project `.venv` mounted read-only at
 * `/toolchain/venv`, `node_modules/pyright`, or `pylsp`/`pyright` on the Linux side) and returns
 * `noServer: true` when none is installed. It
 * keeps only errors and warnings of the changed files.
 */
import { spawn } from 'node:child_process';
import { accessSync, constants, existsSync, readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { killTree } from './own-process.mjs';

const writeAnswer = value => {
  process.stdout.write(JSON.stringify(value), () => { try { process.exit(0); } catch { /* done */ } });
};

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

const capText = (current, chunk, limit = 2_000_000) => {
  if (current.length >= limit) return current;
  return current + String(chunk).slice(0, limit - current.length);
};

const cleanError = text => String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 300) || 'no answer';
const keyPath = file => {
  const value = resolve(file).replace(/\\/g, '/');
  return process.platform === 'win32' ? value.toLowerCase() : value;
};

function parseJsonObject(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { /* try the outer braces */ }
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try { return JSON.parse(raw.slice(start, end + 1)); } catch { return null; }
}

function launchChild(server, extraArgs, workspace) {
  const args = [...(Array.isArray(server.args) ? server.args : []), ...extraArgs];
  const command = String(server.command);
  if (process.platform === 'win32' && /\.(?:cmd|bat)$/i.test(command)) {
    const line = [command, ...args].map(value => `"${String(value)}"`).join(' ');
    const systemRoot = process.env.SystemRoot || process.env.SYSTEMROOT || process.env.windir || process.env.WINDIR || 'C:\\Windows';
    const comspec = [process.env.ComSpec, process.env.COMSPEC, `${systemRoot}\\System32\\cmd.exe`, 'cmd.exe']
      .find(candidate => candidate && (existsSync(candidate) || candidate === 'cmd.exe')) || 'cmd.exe';
    return spawn(comspec, ['/d', '/s', '/c', `"${line}"`], {
      cwd: workspace, env: process.env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, windowsVerbatimArguments: true,
    });
  }
  return spawn(command, args, {
    cwd: workspace, env: process.env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
  });
}

function sortDiagnostics(diagnostics) {
  return diagnostics.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.column - b.column);
}

function runPyright({ workspace, files, server }) {
  return new Promise(resolvePromise => {
    let child;
    try {
      child = launchChild(server, ['--outputjson', ...files], workspace);
    } catch (error) {
      resolvePromise({ ok: false, error: String(error?.message ?? error) });
      return;
    }
    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = payload => {
      if (settled) return;
      settled = true;
      try { killTree(child, process.platform); } catch { /* already gone */ }
      resolvePromise(payload);
    };
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => { stdout = capText(stdout, chunk); });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', chunk => { stderr = capText(stderr, chunk, 20_000); });
    child.on('error', error => finish({ ok: false, error: cleanError(error?.message ?? error) }));
    child.on('close', () => {
      if (settled) return;
      const parsed = parseJsonObject(stdout);
      if (!parsed) {
        finish({ ok: false, error: cleanError(stderr || stdout) });
        return;
      }
      const expected = new Map(files.map(file => [keyPath(resolve(workspace, file)), file]));
      const diagnostics = [];
      const seen = new Set();
      for (const item of Array.isArray(parsed.generalDiagnostics) ? parsed.generalDiagnostics : []) {
        const rawFile = typeof item?.file === 'string' ? item.file : '';
        if (!rawFile) continue;
        const matched = expected.get(keyPath(resolve(workspace, rawFile)));
        if (!matched) continue;
        const severity = item.severity === 'error' ? 'error' : item.severity === 'warning' ? 'warning' : null;
        if (!severity) continue;
        const start = item?.range?.start ?? {};
        const line = Number.isInteger(Number(start.line)) ? Math.max(0, Number(start.line)) + 1 : 1;
        const column = Number.isInteger(Number(start.character)) ? Math.max(0, Number(start.character)) + 1 : 1;
        const rule = typeof item.rule === 'string' ? item.rule.trim() : '';
        const message = String(item.message ?? '').replace(/\s+/g, ' ').trim();
        const key = `${matched}\0${line}\0${column}\0${rule}\0${message}`;
        if (seen.has(key)) continue;
        seen.add(key);
        diagnostics.push({ file: matched, line, column, severity, code: 0, rule, message });
      }
      finish({
        ok: true, server: 'pyright',
        version: typeof parsed.version === 'string' && parsed.version ? parsed.version : null,
        diagnostics: sortDiagnostics(diagnostics),
      });
    });
  });
}

function runPylsp({ workspace, files, server }) {
  return new Promise(resolvePromise => {
    let child;
    try {
      child = launchChild(server, [], workspace);
    } catch (error) {
      resolvePromise({ ok: false, error: String(error?.message ?? error) });
      return;
    }
    let settled = false;
    let buffer = Buffer.alloc(0);
    let stderr = '';
    let idleTimer = null;
    let opened = false;
    const expected = new Map(files.map(file => [keyPath(resolve(workspace, file)), file]));
    const reports = new Map();
    const finish = payload => {
      if (settled) return;
      settled = true;
      if (idleTimer) clearTimeout(idleTimer);
      try { killTree(child, process.platform); } catch { /* already gone */ }
      resolvePromise(payload);
    };
    const fail = message => finish({ ok: false, error: cleanError(message) });
    const send = message => {
      if (settled || !child.stdin || child.stdin.destroyed) return;
      const body = JSON.stringify({ jsonrpc: '2.0', ...message });
      try { child.stdin.write(`Content-Length: ${Buffer.byteLength(body, 'utf8')}\r\n\r\n${body}`); } catch { /* close reports it */ }
    };
    const result = () => {
      const diagnostics = [];
      for (const file of files) diagnostics.push(...(reports.get(file) ?? []));
      finish({
        ok: true, server: 'pylsp', version: null,
        diagnostics: sortDiagnostics(diagnostics),
      });
    };
    const maybeIdle = () => {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => { if (!settled) result(); }, 1_500);
      idleTimer.unref?.();
    };
    const handleMessage = message => {
      if (!message || typeof message !== 'object') return;
      if (message.id !== undefined && message.method === undefined) {
        if (message.error) {
          fail(`pylsp error: ${message.error.message ?? 'request failed'}`);
          return;
        }
        if (message.id === 1) {
          send({ method: 'initialized', params: {} });
          for (const file of files) {
            let text = '';
            try { text = readFileSync(resolve(workspace, file), 'utf8'); } catch { continue; }
            const absolute = resolve(workspace, file);
            send({
              method: 'textDocument/didOpen',
              params: { textDocument: { uri: pathToFileURL(absolute).href, languageId: 'python', version: 1, text } },
            });
          }
          opened = true;
          if ([...expected.values()].every(file => reports.has(file))) result();
          else if (reports.size) maybeIdle();
        }
        return;
      }
      if (message.id !== undefined && typeof message.method === 'string') {
        if (message.method === 'workspace/configuration') {
          const items = Array.isArray(message.params?.items) ? message.params.items : [];
          send({ id: message.id, result: items.map(() => null) });
        } else if (message.method === 'workspace/workspaceFolders') {
          send({ id: message.id, result: [{ uri: pathToFileURL(workspace).href, name: basename(workspace) || 'workspace' }] });
        } else {
          send({ id: message.id, result: null });
        }
        return;
      }
      if (message.method !== 'textDocument/publishDiagnostics') return;
      const params = message.params ?? {};
      const uri = typeof params.uri === 'string' ? params.uri : '';
      let absolute = '';
      try { absolute = uri.startsWith('file:') ? fileURLToPath(uri) : uri; } catch { absolute = ''; }
      if (!absolute) return;
      const file = expected.get(keyPath(resolve(workspace, absolute)));
      if (!file) return;
      const list = [];
      for (const item of Array.isArray(params.diagnostics) ? params.diagnostics : []) {
        const severity = item?.severity === 1 ? 'error' : item?.severity === 2 ? 'warning' : null;
        if (!severity) continue;
        const start = item?.range?.start ?? {};
        const line = Number.isInteger(Number(start.line)) ? Math.max(0, Number(start.line)) + 1 : 1;
        const column = Number.isInteger(Number(start.character)) ? Math.max(0, Number(start.character)) + 1 : 1;
        const rawCode = item?.code;
        const numericCode = Number(rawCode);
        const code = rawCode != null && rawCode !== '' && Number.isFinite(numericCode) ? numericCode : 0;
        const rule = typeof rawCode === 'string' && rawCode.trim() && !Number.isFinite(numericCode) ? rawCode.trim() : '';
        const messageText = String(item?.message ?? '').replace(/\s+/g, ' ').trim();
        list.push({ file, line, column, severity, code, rule, message: messageText });
      }
      reports.set(file, list);
      if (opened && [...expected.values()].every(name => reports.has(name))) {
        result();
        return;
      }
      if (opened) maybeIdle();
    };
    const feed = chunk => {
      buffer = Buffer.concat([buffer, Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8')]);
      for (;;) {
        let headerEnd = buffer.indexOf('\r\n\r\n');
        let separatorLength = 4;
        if (headerEnd === -1) {
          headerEnd = buffer.indexOf('\n\n');
          separatorLength = 2;
        }
        if (headerEnd === -1) break;
        const header = buffer.subarray(0, headerEnd).toString('utf8');
        const match = /content-length\s*:\s*(\d+)/i.exec(header);
        if (!match) {
          buffer = buffer.subarray(headerEnd + separatorLength);
          continue;
        }
        const length = Number(match[1]);
        if (!Number.isFinite(length) || length <= 0) {
          buffer = buffer.subarray(headerEnd + separatorLength);
          continue;
        }
        if (buffer.length < headerEnd + separatorLength + length) break;
        const body = buffer.subarray(headerEnd + separatorLength, headerEnd + separatorLength + length).toString('utf8');
        buffer = buffer.subarray(headerEnd + separatorLength + length);
        let parsed;
        try { parsed = JSON.parse(body); } catch { continue; }
        handleMessage(parsed);
        if (settled) return;
      }
    };
    child.stdout.on('data', feed);
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', chunk => { stderr = capText(stderr, chunk, 20_000); });
    child.on('error', error => fail(error?.message ?? error));
    child.on('close', code => {
      if (settled) return;
      fail(`pylsp stopped before diagnostics: ${stderr.trim() ? stderr.trim().slice(0, 300) : `exit code ${code ?? 'none'}`}`);
    });
    send({
      id: 1,
      method: 'initialize',
      params: {
        processId: process.pid,
        clientInfo: { name: 'nostroma-lsp' },
        rootUri: pathToFileURL(workspace).href,
        rootPath: workspace,
        workspaceFolders: [{ uri: pathToFileURL(workspace).href, name: basename(workspace) || 'workspace' }],
        capabilities: {
          textDocument: {
            synchronization: { dynamicRegistration: false, willSave: false, willSaveWaitUntil: false, didSave: false },
            publishDiagnostics: { relatedInformation: false, versionSupport: false },
          },
          workspace: { configuration: false, workspaceFolders: false },
        },
      },
    });
  });
}

const VENV_DIR = '/toolchain/venv';
const SYSTEM_BIN_DIRS = ['/usr/local/bin', '/usr/bin', '/bin'];
const MISSING_SERVER = /ENOENT|not found|No module named|Cannot find module|Modulenotfounderror/i;

const isExecutable = path => {
  try { accessSync(path, constants.X_OK); return true; } catch { return false; }
};

/** Python language servers available inside the read-only sandbox, in the order they are tried. */
function sandboxServers(workspace) {
  const servers = [];
  const seen = new Set();
  const add = (kind, command, args = []) => {
    const key = `${kind}\0${command}\0${args.join('\0')}`;
    if (seen.has(key)) return;
    seen.add(key);
    servers.push({ kind, command, args });
  };
  if (isExecutable(`${VENV_DIR}/bin/pylsp`)) add('pylsp', `${VENV_DIR}/bin/pylsp`);
  if (isExecutable(`${VENV_DIR}/bin/pyright`)) add('pyright', `${VENV_DIR}/bin/pyright`);
  if (existsSync(`${VENV_DIR}/bin/python`)) {
    add('pylsp', `${VENV_DIR}/bin/python`, ['-m', 'pylsp']);
    add('pyright', `${VENV_DIR}/bin/python`, ['-m', 'pyright']);
  }
  const nodePyright = join(workspace, 'node_modules', 'pyright');
  for (const file of [join(nodePyright, 'bin', 'pyright'), join(nodePyright, 'index.js')]) {
    if (existsSync(file)) { add('pyright', 'node', [file]); break; }
  }
  for (const dir of SYSTEM_BIN_DIRS) {
    if (isExecutable(`${dir}/pylsp`)) add('pylsp', `${dir}/pylsp`);
    if (isExecutable(`${dir}/pyright`)) add('pyright', `${dir}/pyright`);
  }
  add('pylsp', 'python3', ['-m', 'pylsp']);
  add('pyright', 'python3', ['-m', 'pyright']);
  return servers;
}

async function main() {
  const request = JSON.parse((await readStdin()) || '{}');
  const workspace = resolve(String(request.workspace ?? '.'));
  const files = (Array.isArray(request.files) ? request.files : []).map(String).filter(Boolean);
  const requested = request.server && typeof request.server === 'object' ? request.server : null;
  const servers = requested ? [requested] : request.sandboxed === true ? sandboxServers(workspace) : [];
  if (!servers.length) {
    writeAnswer({ ok: false, noServer: true, error: 'no Python language server was found in the sandbox' });
    return;
  }
  let answer = null;
  let missing = 0;
  let tried = 0;
  for (const server of servers) {
    if (!server || typeof server.command !== 'string' || !server.command) continue;
    tried += 1;
    if (server.kind === 'pyright') answer = await runPyright({ workspace, files, server });
    else if (server.kind === 'pylsp') answer = await runPylsp({ workspace, files, server });
    else answer = { ok: false, error: `unsupported Python language server: ${String(server.kind)}` };
    if (answer.ok === true) break;
    if (MISSING_SERVER.test(String(answer.error ?? ''))) missing += 1;
  }
  if (answer && answer.ok !== true && tried > 0 && missing === tried) {
    answer = { ok: false, noServer: true, error: answer.error };
  }
  writeAnswer(answer ?? { ok: false, noServer: true, error: 'no Python language server was found in the sandbox' });
}

main().catch(error => writeAnswer({ ok: false, error: String(error?.message ?? error) }));
