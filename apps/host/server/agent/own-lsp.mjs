/**
 * Opt-in editor diagnostics (LSP plan, step 1) for Nostroma's own agent loop.
 *
 * When Settings -> Tools -> Editor diagnostics (`lspDiagnostics`) is on, the loop asks the
 * project's language server for errors and warnings in the files a round changed and sends a
 * bounded summary back to the model in the next round. For TypeScript and JavaScript it uses the
 * project's own TypeScript package (`node_modules/typescript`, found from the folder upwards),
 * else the TypeScript package that ships with the app, in a short-lived child process outside
 * the OS sandbox. For Python it uses `pylsp` or `pyright` when one is found in the project
 * (`.venv`, `node_modules`) or on PATH, in a short-lived child process outside the OS sandbox
 * with the same time limit. These child processes are not sandboxed and are not guaranteed
 * read-only: the TypeScript package (which may be the project's own), the installed `pylsp`
 * executable with its plugins, and `pyright` run with the user's permissions and may read or
 * write files or run code. The switch is opt-in; use it with trusted projects and tools. With
 * no language server and for files that are not TypeScript, JavaScript or Python, it reports
 * `ran: false` with a reason and the turn goes on without blocking.
 */
import { spawn } from 'node:child_process';
import { accessSync, constants, existsSync, statSync } from 'node:fs';
import { delimiter, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { shellEnvironment } from './safe-env.mjs';
import { watchProcess } from './own-process.mjs';

export const LSP_TIMEOUT_MS = 15_000;
export const LSP_LINE_LIMIT = 20;
export const LSP_CHARS_LIMIT = 2_000;
export const NO_PYTHON_SERVER_REASON = 'No Python language server was found. Install pylsp (python-lsp-server) or pyright.';
const OUTPUT_LIMIT = 256_000;
const WORKER = fileURLToPath(new URL('./own-lsp-ts-worker.mjs', import.meta.url));
const PY_WORKER = fileURLToPath(new URL('./own-lsp-py-worker.mjs', import.meta.url));
const HOST_TYPESCRIPT_LIB = fileURLToPath(new URL('../../node_modules/typescript/lib/typescript.js', import.meta.url));
const TS_SOURCE_EXTENSION = /\.(?:[cm]?[jt]sx?)$/i;
const PY_SOURCE_EXTENSION = /\.py$/i;

const clip = (value, max) => {
  const text = String(value ?? '');
  return text.length > max ? `${text.slice(0, Math.max(0, max - 1))}…` : text;
};

const sourceInfo = path => {
  const value = String(path ?? '').replace(/\\/g, '/').trim();
  if (!value) return null;
  const base = value.split('/').pop() ?? '';
  if (!base || value.split('/').includes('node_modules')) return null;
  return { value, base };
};

/** True for a TypeScript or JavaScript file path that the TypeScript language service can check. */
export function isTypeScriptSource(path) {
  const info = sourceInfo(path);
  return info ? TS_SOURCE_EXTENSION.test(info.base) : false;
}

/** True for a Python file path that a Python language server can check. */
export function isPythonSource(path) {
  const info = sourceInfo(path);
  return info ? PY_SOURCE_EXTENSION.test(info.base) : false;
}

/** True for a file path that an editor diagnostics server can check (TypeScript, JavaScript or Python). */
export function isLspSource(path) {
  return isTypeScriptSource(path) || isPythonSource(path);
}

/** The project's own TypeScript package, or the app's copy when the project has none. */
export function findTypeScriptLibrary(workspace, { env = process.env } = {}) {
  const candidates = [];
  let dir;
  try { dir = resolve(String(workspace ?? '')); } catch { return null; }
  for (let i = 0; i < 12; i++) {
    candidates.push(join(dir, 'node_modules', 'typescript', 'lib', 'typescript.js'));
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  const evalTsc = String(env?.NOSTROMA_EVAL_TSC ?? '').trim();
  if (evalTsc) candidates.push(resolve(dirname(evalTsc), '..', 'lib', 'typescript.js'));
  candidates.push(HOST_TYPESCRIPT_LIB);
  for (const candidate of candidates) {
    try { if (statSync(candidate).isFile()) return candidate; } catch { /* try the next one */ }
  }
  return null;
}

const isFile = path => {
  try { return statSync(path).isFile(); } catch { return false; }
};

const isExecutable = path => {
  try {
    accessSync(path, process.platform === 'win32' ? constants.F_OK : constants.X_OK);
    return isFile(path);
  } catch { return false; }
};

function resolveOnPath(name, { env = process.env, platform = process.platform } = {}) {
  const rawPath = env?.PATH ?? env?.Path ?? env?.path ?? '';
  const segments = String(rawPath).split(platform === 'win32' ? ';' : delimiter);
  const extensions = platform === 'win32' ? ['.exe', '.cmd', '.bat', '.com'] : [''];
  for (const segment of segments) {
    const dir = segment.trim().replace(/^"(.*)"$/, '$1');
    if (!dir) continue;
    for (const extension of extensions) {
      const candidate = join(dir, `${name}${extension}`);
      if (platform === 'win32' ? isFile(candidate) : isExecutable(candidate)) return candidate;
    }
  }
  return null;
}

/**
 * Python language servers found for this project, in the order they are tried: the project's
 * `.venv` (`pylsp` first, then `pyright`), its `node_modules/pyright`, then `pylsp` and `pyright`
 * on PATH. Each entry is `{ kind, command, args }` ready for the short-lived worker.
 */
export function findPythonServers(workspace, { env = process.env, platform = process.platform } = {}) {
  const found = [];
  const seen = new Set();
  const add = (kind, command, args = []) => {
    const key = `${kind}\0${command}\0${args.join('\0')}`;
    if (seen.has(key)) return;
    seen.add(key);
    found.push({ kind, command, args });
  };
  let dir;
  try { dir = resolve(String(workspace ?? '')); } catch { return found; }
  for (let i = 0; i < 12; i++) {
    const venv = join(dir, '.venv');
    const venvBins = platform === 'win32'
      ? { pylsp: [join(venv, 'Scripts', 'pylsp.exe'), join(venv, 'Scripts', 'pylsp.cmd')], pyright: [join(venv, 'Scripts', 'pyright.exe'), join(venv, 'Scripts', 'pyright.cmd')] }
      : { pylsp: [join(venv, 'bin', 'pylsp')], pyright: [join(venv, 'bin', 'pyright')] };
    for (const bin of venvBins.pylsp) if (isFile(bin)) add('pylsp', bin);
    for (const bin of venvBins.pyright) if (isFile(bin)) add('pyright', bin);
    const pyrightBin = join(dir, 'node_modules', 'pyright', 'bin', 'pyright');
    if (isFile(pyrightBin)) add('pyright', process.execPath, [pyrightBin]);
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  for (const name of ['pylsp', 'pyright']) {
    const bin = resolveOnPath(name, { env, platform });
    if (bin) add(name, bin);
  }
  return found;
}

/** Bounded one-line-per-diagnostic summary, in the same shape as the project check summary. */
export function formatLspOutput(diagnostics = [], { errors = 0, warnings = 0, files = [], typescriptVersion = null, server = 'typescript', version = null } = {}) {
  const list = Array.isArray(diagnostics) ? diagnostics : [];
  const label = server === 'typescript'
    ? `TypeScript${typescriptVersion ? ` ${typescriptVersion}` : ''}`
    : `Python (${server}${version ? ` ${version}` : ''})`;
  const head = `${label} diagnostics: ${errors} error${errors === 1 ? '' : 's'}, ${warnings} warning${warnings === 1 ? '' : 's'} in ${files.length} file${files.length === 1 ? '' : 's'}`;
  if (!list.length) return head;
  const lines = [];
  let used = head.length + 1;
  for (const item of list) {
    if (lines.length >= LSP_LINE_LIMIT) break;
    const where = item.file ? `${item.file}(${item.line},${item.column})` : server === 'typescript' ? 'tsconfig.json' : 'project';
    const code = item.rule ? ` ${item.rule}` : Number(item.code) > 0 ? ` TS${item.code}` : '';
    const line = `${where}: ${item.severity}${code}: ${clip(item.message, 300)}`;
    if (used + line.length + 1 > LSP_CHARS_LIMIT) {
      if (!lines.length) lines.push(clip(line, LSP_CHARS_LIMIT));
      break;
    }
    lines.push(line);
    used += line.length + 1;
  }
  const hidden = list.length - lines.length;
  return clip([head, ...lines, ...(hidden > 0 ? [`[${hidden} more diagnostic(s) not shown]`] : [])].join('\n'), LSP_CHARS_LIMIT);
}

function normalizeDiagnostic(raw) {
  const file = String(raw?.file ?? '').replace(/\\/g, '/').replace(/^\.\//, '');
  const line = Number.isInteger(Number(raw?.line)) ? Math.max(0, Number(raw.line)) : 0;
  const column = Number.isInteger(Number(raw?.column)) ? Math.max(0, Number(raw.column)) : 0;
  const severity = raw?.severity === 'warning' ? 'warning' : 'error';
  const rawCode = raw?.code;
  const numericCode = Number(rawCode);
  const code = rawCode != null && rawCode !== '' && Number.isFinite(numericCode) ? numericCode : 0;
  const rule = typeof raw?.rule === 'string' && raw.rule.trim()
    ? raw.rule.trim()
    : typeof rawCode === 'string' && rawCode.trim() && !Number.isFinite(numericCode) ? rawCode.trim() : '';
  const message = String(raw?.message ?? '').replace(/\s+/g, ' ').trim();
  return { file, line, column, severity, code, rule, message };
}

function emptyResult(overrides = {}) {
  return {
    ok: true, ran: false, passed: null, server: null, typescriptVersion: null, version: null,
    diagnostics: [], errors: 0, warnings: 0, files: [], durationMs: 0,
    cancelled: false, timedOut: false,
    ...overrides,
  };
}

const limitFor = timeoutMs => Number.isFinite(timeoutMs) && timeoutMs > 0 ? Math.trunc(timeoutMs) : LSP_TIMEOUT_MS;

function runTypeScriptDiagnostics({ workspace, files, signal, timeoutMs, platform, env }) {
  const started = Date.now();
  const typescriptLib = findTypeScriptLibrary(workspace, { env });
  if (!typescriptLib) {
    return Promise.resolve(emptyResult({ files, reason: 'No TypeScript package was found for this project or the app.' }));
  }
  if (signal?.aborted) return Promise.resolve(emptyResult({ files, cancelled: true, reason: 'cancelled', durationMs: Date.now() - started }));
  const limit = limitFor(timeoutMs);
  return new Promise(resolvePromise => {
    let child = null;
    let settled = false;
    let spawnFailed = false;
    let output = '';
    let stderr = '';
    let truncated = false;
    let watcher = null;
    const finish = () => {
      if (settled) return;
      settled = true;
      watcher?.stop();
      const durationMs = Date.now() - started;
      if (watcher?.timedOut) {
        resolvePromise(emptyResult({ files, durationMs, timedOut: true, reason: `TypeScript diagnostics timed out after ${limit} ms.` }));
        return;
      }
      if (watcher?.cancelled) {
        resolvePromise(emptyResult({ files, durationMs, cancelled: true, reason: 'cancelled' }));
        return;
      }
      if (spawnFailed) {
        resolvePromise(emptyResult({ files, durationMs, reason: 'The TypeScript diagnostics process could not start.' }));
        return;
      }
      let parsed = null;
      try { parsed = JSON.parse(output.trim()); } catch { /* reported below */ }
      if (!parsed || parsed.ok !== true) {
        const detail = clip(String(parsed?.error ?? stderr.trim() ?? '').replace(/\s+/g, ' ').trim() || 'no answer', 300);
        resolvePromise(emptyResult({ files, durationMs, reason: `TypeScript diagnostics failed: ${detail}` }));
        return;
      }
      const diagnostics = (Array.isArray(parsed.diagnostics) ? parsed.diagnostics : []).map(normalizeDiagnostic);
      const errors = diagnostics.filter(item => item.severity === 'error').length;
      const warnings = diagnostics.filter(item => item.severity === 'warning').length;
      const typescriptVersion = typeof parsed.typescript === 'string' ? parsed.typescript : null;
      resolvePromise(emptyResult({
        ran: true, passed: errors === 0, server: 'typescript', typescriptVersion,
        diagnostics, errors, warnings, files, durationMs,
        output: formatLspOutput(diagnostics, { errors, warnings, files, typescriptVersion, server: 'typescript' }),
      }));
    };
    const collect = chunk => {
      if (truncated) return;
      const text = String(chunk);
      const room = OUTPUT_LIMIT - output.length;
      if (text.length > room) { output += text.slice(0, Math.max(0, room)); truncated = true; }
      else output += text;
    };
    const collectErr = chunk => {
      if (stderr.length >= 8_000) return;
      stderr += String(chunk).slice(0, 8_000 - stderr.length);
    };
    watcher = watchProcess({
      signal, timeoutMs: limit, platform,
      onAbort: () => finish(),
      onTimeout: () => finish(),
    });
    try {
      child = spawn(process.execPath, [WORKER, typescriptLib], {
        cwd: workspace,
        env: shellEnvironment(env),
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
        detached: platform !== 'win32',
      });
    } catch {
      spawnFailed = true;
      finish();
      return;
    }
    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', collect);
    child.stderr?.on('data', collectErr);
    child.on('error', () => { spawnFailed = true; finish(); });
    child.on('close', () => finish());
    watcher.attach(child);
    try {
      child.stdin?.on('error', () => { /* the close handler reports it */ });
      child.stdin?.end(JSON.stringify({ workspace, files }));
    } catch { /* the close handler reports it */ }
  });
}

function runPythonServer({ workspace, files, server, signal, timeoutMs, platform, env }) {
  const started = Date.now();
  if (signal?.aborted) return Promise.resolve(emptyResult({ files, cancelled: true, reason: 'cancelled', durationMs: Date.now() - started }));
  const limit = limitFor(timeoutMs);
  return new Promise(resolvePromise => {
    let child = null;
    let settled = false;
    let spawnFailed = false;
    let output = '';
    let stderr = '';
    let truncated = false;
    let watcher = null;
    const finish = () => {
      if (settled) return;
      settled = true;
      watcher?.stop();
      const durationMs = Date.now() - started;
      if (watcher?.timedOut) {
        resolvePromise(emptyResult({ files, durationMs, timedOut: true, reason: `Python diagnostics timed out after ${limit} ms.` }));
        return;
      }
      if (watcher?.cancelled) {
        resolvePromise(emptyResult({ files, durationMs, cancelled: true, reason: 'cancelled' }));
        return;
      }
      if (spawnFailed) {
        resolvePromise(emptyResult({ files, durationMs, reason: 'The Python diagnostics process could not start.' }));
        return;
      }
      let parsed = null;
      try { parsed = JSON.parse(output.trim()); } catch { /* reported below */ }
      if (!parsed || parsed.ok !== true) {
        const detail = clip(String(parsed?.error ?? stderr.trim() ?? '').replace(/\s+/g, ' ').trim() || 'no answer', 300);
        resolvePromise(emptyResult({ files, durationMs, reason: `Python diagnostics failed: ${detail}` }));
        return;
      }
      const diagnostics = (Array.isArray(parsed.diagnostics) ? parsed.diagnostics : []).map(normalizeDiagnostic);
      const errors = diagnostics.filter(item => item.severity === 'error').length;
      const warnings = diagnostics.filter(item => item.severity === 'warning').length;
      const serverName = typeof parsed.server === 'string' && parsed.server ? parsed.server : server.kind;
      const version = typeof parsed.version === 'string' && parsed.version ? parsed.version : null;
      resolvePromise(emptyResult({
        ran: true, passed: errors === 0, server: serverName, version,
        diagnostics, errors, warnings, files, durationMs,
        output: formatLspOutput(diagnostics, { errors, warnings, files, server: serverName, version }),
      }));
    };
    const collect = chunk => {
      if (truncated) return;
      const text = String(chunk);
      const room = OUTPUT_LIMIT - output.length;
      if (text.length > room) { output += text.slice(0, Math.max(0, room)); truncated = true; }
      else output += text;
    };
    const collectErr = chunk => {
      if (stderr.length >= 8_000) return;
      stderr += String(chunk).slice(0, 8_000 - stderr.length);
    };
    watcher = watchProcess({
      signal, timeoutMs: limit, platform,
      onAbort: () => finish(),
      onTimeout: () => finish(),
    });
    try {
      child = spawn(process.execPath, [PY_WORKER], {
        cwd: workspace,
        env: shellEnvironment(env),
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
        detached: platform !== 'win32',
      });
    } catch {
      spawnFailed = true;
      finish();
      return;
    }
    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', collect);
    child.stderr?.on('data', collectErr);
    child.on('error', () => { spawnFailed = true; finish(); });
    child.on('close', () => finish());
    watcher.attach(child);
    try {
      child.stdin?.on('error', () => { /* the close handler reports it */ });
      child.stdin?.end(JSON.stringify({ workspace, files, server }));
    } catch { /* the close handler reports it */ }
  });
}

async function runPythonDiagnostics({ workspace, files, signal, timeoutMs, platform, env }) {
  const servers = findPythonServers(workspace, { env, platform });
  if (!servers.length) return emptyResult({ files, reason: NO_PYTHON_SERVER_REASON });
  let lastFailure = null;
  for (const server of servers) {
    const result = await runPythonServer({ workspace, files, server, signal, timeoutMs, platform, env });
    if (result.cancelled || result.timedOut) return result;
    if (result.ran === true) return result;
    lastFailure = result;
  }
  return lastFailure ?? emptyResult({ files, reason: NO_PYTHON_SERVER_REASON });
}

/**
 * Ask the project's language server for the diagnostics of the changed files. Never throws:
 * a missing folder, no changed source file, no language server, a spawn error or a timeout
 * comes back as `ran: false` with a reason.
 */
export async function runLspDiagnostics({
  workspace,
  changedFiles = [],
  signal = null,
  timeoutMs = LSP_TIMEOUT_MS,
  platform = process.platform,
  env = process.env,
} = {}) {
  const started = Date.now();
  const root = String(workspace ?? '').trim();
  if (!root) return emptyResult({ reason: 'This chat has no folder to check.' });
  let realRoot;
  try {
    if (!statSync(root).isDirectory()) return emptyResult({ reason: 'The chat folder does not exist.' });
    realRoot = resolve(root);
  } catch { return emptyResult({ reason: 'The chat folder does not exist.' }); }
  const files = [...new Set((Array.isArray(changedFiles) ? changedFiles : [])
    .map(entry => String(typeof entry === 'string' ? entry : entry?.path ?? entry?.file ?? '').replace(/\\/g, '/').trim())
    .filter(Boolean))]
    .filter(isLspSource)
    .map(file => relative(realRoot, isAbsolute(file) ? file : resolve(realRoot, file)).replace(/\\/g, '/'))
    .filter(file => file && !file.startsWith('..') && !isAbsolute(file) && existsSync(resolve(realRoot, file)));
  if (!files.length) return emptyResult({ reason: 'No changed TypeScript, JavaScript or Python file to check.' });
  const tsFiles = files.filter(isTypeScriptSource);
  const pyFiles = files.filter(isPythonSource);
  const tsResult = tsFiles.length
    ? await runTypeScriptDiagnostics({ workspace: realRoot, files: tsFiles, signal, timeoutMs, platform, env })
    : null;
  const pyResult = pyFiles.length
    ? await runPythonDiagnostics({ workspace: realRoot, files: pyFiles, signal, timeoutMs, platform, env })
    : null;
  if (tsResult && !pyResult) return tsResult;
  if (pyResult && !tsResult) return pyResult;
  const blocks = [tsResult, pyResult].filter(Boolean);
  if (blocks.some(block => block.cancelled)) {
    return emptyResult({ files, cancelled: true, reason: 'cancelled', durationMs: Date.now() - started });
  }
  const ranBlocks = blocks.filter(block => block.ran === true);
  if (!ranBlocks.length) {
    const timedOut = blocks.find(block => block.timedOut === true);
    if (timedOut) return { ...timedOut, files, durationMs: Date.now() - started };
    const reason = blocks.map(block => block.reason).filter(Boolean).join(' ');
    return emptyResult({ files, reason, durationMs: Date.now() - started });
  }
  const diagnostics = ranBlocks.flatMap(block => block.diagnostics)
    .sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.column - b.column);
  const errors = ranBlocks.reduce((sum, block) => sum + block.errors, 0);
  const warnings = ranBlocks.reduce((sum, block) => sum + block.warnings, 0);
  const server = [...new Set(ranBlocks.map(block => block.server).filter(Boolean))].join('+') || null;
  const output = clip(blocks.map(block => (block.ran === true
    ? block.output
    : `${block.server ? `Python (${block.server})` : 'Editor'} diagnostics: not run (${block.reason ?? 'no usable server'})`)).join('\n'), LSP_CHARS_LIMIT);
  return emptyResult({
    ran: true, passed: errors === 0, server,
    typescriptVersion: tsResult?.typescriptVersion ?? null,
    version: pyResult?.version ?? null,
    diagnostics, errors, warnings, files,
    durationMs: Date.now() - started,
    output,
  });
}
