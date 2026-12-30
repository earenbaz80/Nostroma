/**
 * Opt-in editor diagnostics (LSP plan, step 1) for Nostroma's own agent loop.
 *
 * When Settings -> Tools -> Editor diagnostics (`lspDiagnostics`) is on, the loop asks the
 * project's language server for errors and warnings in the files a round changed and sends a
 * bounded summary back to the model in the next round. Every query runs in a read-only sandbox
 * and cannot change the project or open a network connection:
 * - TypeScript and JavaScript use the project's own TypeScript package (`node_modules/typescript`,
 *   found from the folder upwards) or the app's package in a short-lived Node process under
 *   Node's permission sandbox (`--permission` with read-only paths, no write permission, no
 *   child processes, no addons and, on Node 25+, no network), or in the read-only kernel sandbox
 *   when Node cannot gate the network. The project files are read from a disposable mirror
 *   without secret files, `.git` or `node_modules`.
 * - Python uses `pylsp` or `pyright` inside the read-only kernel sandbox (bubblewrap on Linux,
 *   WSL2 + bubblewrap on Windows): a disposable mirror of the workspace mounted read-only, no
 *   network, no capabilities and a private `/tmp`; the server is found inside the sandbox (a
 *   Linux project `.venv`, `node_modules/pyright`, or `pylsp`/`pyright` on the Linux side). On
 *   Windows without WSL2 + bubblewrap, Python uses a read-only AppContainer mirror when
 *   AppContainer is available: the network is absent, the mirror is read-only, a project
 *   `.venv\Lib\site-packages` is granted read-only and mapped as `PYTHONPATH`, and a project
 *   `node_modules/pyright` package is copied into the mirror read-only. A small Node preload
 *   redirects pyright's Python search-path call to files so Node never needs named pipes that
 *   AppContainer denies.
 * Without a sandbox, or with no language server, it reports `ran: false` with a reason and the
 * turn goes on without blocking. The 15 s limit only stops a query that runs too long.
 */
import { spawn } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { watchProcess } from './own-process.mjs';
import {
  kernelNodeAvailable, kernelSandboxBackend, nativeWindowsRequested, nodePermissionGatesNetwork,
  prepareReadOnlyAppContainerSandbox, prepareReadOnlyKernelSandbox, prepareReadOnlyNodeSandbox,
} from './own-sandbox.mjs';

export const LSP_TIMEOUT_MS = 15_000;
export const LSP_LINE_LIMIT = 20;
export const LSP_CHARS_LIMIT = 2_000;
export const NO_SANDBOX_REASON = 'Editor diagnostics did not run: no read-only sandbox is available on this machine.';
export const NO_SANDBOXED_PYTHON_SERVER_REASON = 'No Python language server was found inside the read-only sandbox. Install pylsp (python-lsp-server) or pyright in the project .venv or node_modules/pyright, or on the sandbox PATH.';
const OUTPUT_LIMIT = 256_000;
const WORKER = fileURLToPath(new URL('./own-lsp-ts-worker.mjs', import.meta.url));
const PY_WORKER = fileURLToPath(new URL('./own-lsp-py-worker.mjs', import.meta.url));
const PY_WORKER_NATIVE = fileURLToPath(new URL('./own-lsp-py-worker.py', import.meta.url));
const PY_PRELOAD_NATIVE = fileURLToPath(new URL('./own-lsp-appcontainer-preload.cjs', import.meta.url));
const PROCESS_HELPER = fileURLToPath(new URL('./own-process.mjs', import.meta.url));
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
    diagnostics: [], errors: 0, warnings: 0, files: [], durationMs: 0, sandbox: null,
    cancelled: false, timedOut: false,
    ...overrides,
  };
}

const limitFor = timeoutMs => Number.isFinite(timeoutMs) && timeoutMs > 0 ? Math.trunc(timeoutMs) : LSP_TIMEOUT_MS;

/** Run one prepared sandboxed worker: JSON request on stdin, one JSON answer on stdout. */
function collectWorker(prepared, request, { signal, timeoutMs, platform, started }) {
  const limit = limitFor(timeoutMs);
  return new Promise(resolvePromise => {
    let child = null;
    let settled = false;
    let spawnFailed = false;
    let output = '';
    let stderr = '';
    let truncated = false;
    let watcher = null;
    const finish = outcome => {
      if (settled) return;
      settled = true;
      watcher?.stop();
      try { prepared.cleanup?.(); } catch { /* the mirror is best effort after the result */ }
      const durationMs = Date.now() - started;
      if (outcome === 'timeout' || watcher?.timedOut) {
        resolvePromise({ outcome: 'timeout', durationMs, timeoutMs: limit });
        return;
      }
      if (outcome === 'cancelled' || watcher?.cancelled) {
        resolvePromise({ outcome: 'cancelled', durationMs });
        return;
      }
      if (spawnFailed) {
        resolvePromise({ outcome: 'spawn-failed', durationMs });
        return;
      }
      let parsed = null;
      try { parsed = JSON.parse(output.trim()); } catch { /* reported by the caller */ }
      resolvePromise({ outcome: 'answered', parsed, stderr, durationMs });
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
      onAbort: () => finish('cancelled'),
      onTimeout: () => finish('timeout'),
    });
    try {
      child = spawn(prepared.launch.file, prepared.launch.args, {
        cwd: prepared.cwd,
        env: prepared.env,
        stdio: [prepared.noStdin ? 'ignore' : 'pipe', 'pipe', 'pipe'],
        windowsHide: true,
        detached: platform !== 'win32',
      });
    } catch {
      spawnFailed = true;
      finish('spawn-failed');
      return;
    }
    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', collect);
    child.stderr?.on('data', collectErr);
    child.on('error', () => { spawnFailed = true; finish('spawn-failed'); });
    child.on('close', () => finish('answered'));
    watcher.attach(child);
    if (!prepared.noStdin) {
      try {
        child.stdin?.on('error', () => { /* the close handler reports it */ });
        child.stdin?.end(JSON.stringify(request));
      } catch { /* the close handler reports it */ }
    }
  });
}

async function runTypeScriptDiagnostics({ workspace, files, signal, timeoutMs, platform, env, networkPermission }) {
  const started = Date.now();
  const typescriptLib = findTypeScriptLibrary(workspace, { env });
  if (!typescriptLib) {
    return emptyResult({ files, reason: 'No TypeScript package was found for this project or the app.' });
  }
  if (signal?.aborted) return emptyResult({ files, cancelled: true, reason: 'cancelled', durationMs: Date.now() - started });
  const nodeSandbox = networkPermission === true;
  const kernelSandbox = !nodeSandbox && kernelSandboxBackend(platform).ok && kernelNodeAvailable(platform);
  if (!nodeSandbox && !kernelSandbox) {
    return emptyResult({ files, reason: NO_SANDBOX_REASON, durationMs: Date.now() - started });
  }
  let prepared;
  let request;
  if (nodeSandbox) {
    prepared = prepareReadOnlyNodeSandbox(workspace, {
      args: [WORKER, typescriptLib],
      readPaths: [WORKER, dirname(typescriptLib)],
      env, platform, networkPermission,
    });
    if (prepared.ok) request = { workspace: prepared.mirror, files };
  } else {
    const root = resolve(workspace);
    const modulesRoot = join(root, 'node_modules');
    const insideModules = typescriptLib === modulesRoot || typescriptLib.startsWith(modulesRoot + sep);
    let sandboxLib;
    let binds = [];
    if (insideModules) {
      sandboxLib = `/workspace/node_modules/${relative(modulesRoot, typescriptLib).split(sep).join('/')}`;
    } else {
      // Mount the whole package, not only lib/: its package.json marks it as CommonJS, and
      // without it a project package.json with "type": "module" makes require() return {}
      // on Node releases that allow requiring ES modules.
      const packageRoot = resolve(dirname(typescriptLib), '..');
      binds = [{ source: packageRoot, target: '/workspace/.nostroma-lsp/typescript' }];
      sandboxLib = '/workspace/.nostroma-lsp/typescript/lib/typescript.js';
    }
    prepared = prepareReadOnlyKernelSandbox(workspace, {
      inner: ['node', '/workspace/.nostroma-lsp/own-lsp-ts-worker.mjs', sandboxLib],
      stageFiles: [{ source: WORKER, name: 'own-lsp-ts-worker.mjs' }],
      env, platform, extraReadOnlyBinds: binds,
    });
    if (prepared.ok) request = { workspace: '/workspace', files };
  }
  if (!prepared.ok) {
    return emptyResult({ files, reason: NO_SANDBOX_REASON, durationMs: Date.now() - started });
  }
  const run = await collectWorker(prepared, request, { signal, timeoutMs, platform, started });
  if (run.outcome === 'timeout') {
    return emptyResult({
      files, durationMs: run.durationMs, timedOut: true, sandbox: prepared.backend,
      reason: `TypeScript diagnostics timed out after ${run.timeoutMs} ms.`,
    });
  }
  if (run.outcome === 'cancelled') {
    return emptyResult({ files, durationMs: run.durationMs, cancelled: true, reason: 'cancelled', sandbox: prepared.backend });
  }
  if (run.outcome === 'spawn-failed') {
    return emptyResult({ files, durationMs: run.durationMs, reason: 'The TypeScript diagnostics process could not start.', sandbox: prepared.backend });
  }
  const parsed = run.parsed;
  if (!parsed || parsed.ok !== true) {
    const detail = clip(String(parsed?.error ?? run.stderr.trim() ?? '').replace(/\s+/g, ' ').trim() || 'no answer', 300);
    return emptyResult({ files, durationMs: run.durationMs, reason: `TypeScript diagnostics failed: ${detail}`, sandbox: prepared.backend });
  }
  const diagnostics = (Array.isArray(parsed.diagnostics) ? parsed.diagnostics : []).map(normalizeDiagnostic);
  const errors = diagnostics.filter(item => item.severity === 'error').length;
  const warnings = diagnostics.filter(item => item.severity === 'warning').length;
  const typescriptVersion = typeof parsed.typescript === 'string' ? parsed.typescript : null;
  return emptyResult({
    ran: true, passed: errors === 0, server: 'typescript', typescriptVersion,
    diagnostics, errors, warnings, files, durationMs: run.durationMs, sandbox: prepared.backend,
    output: formatLspOutput(diagnostics, { errors, warnings, files, typescriptVersion, server: 'typescript' }),
  });
}

async function runPythonDiagnostics({ workspace, files, signal, timeoutMs, platform, env, windowsBackend }) {
  const started = Date.now();
  if (signal?.aborted) return emptyResult({ files, cancelled: true, reason: 'cancelled', durationMs: 0 });
  const nativeWindows = nativeWindowsRequested(platform, windowsBackend);
  if (!nativeWindows && (!kernelSandboxBackend(platform).ok || !kernelNodeAvailable(platform))) {
    return emptyResult({ files, reason: NO_SANDBOX_REASON, durationMs: Date.now() - started });
  }
  let prepared;
  let request = null;
  if (nativeWindows) {
    prepared = prepareReadOnlyAppContainerSandbox(workspace, {
      files, workerFile: PY_WORKER_NATIVE, preloadFile: PY_PRELOAD_NATIVE,
      env, platform, timeoutMs: limitFor(timeoutMs) + 5_000,
    });
  } else {
    prepared = prepareReadOnlyKernelSandbox(workspace, {
      inner: ['node', '/workspace/.nostroma-lsp/own-lsp-py-worker.mjs'],
      stageFiles: [
        { source: PY_WORKER, name: 'own-lsp-py-worker.mjs' },
        { source: PROCESS_HELPER, name: 'own-process.mjs' },
      ],
      env, platform, useProjectVenv: true,
    });
    request = { workspace: '/workspace', files, sandboxed: true };
  }
  if (!prepared.ok) {
    return emptyResult({ files, reason: NO_SANDBOX_REASON, durationMs: Date.now() - started });
  }
  const run = await collectWorker(prepared, request, { signal, timeoutMs, platform, started });
  if (run.outcome === 'timeout') {
    return emptyResult({
      files, durationMs: run.durationMs, timedOut: true, sandbox: prepared.backend,
      reason: `Python diagnostics timed out after ${run.timeoutMs} ms.`,
    });
  }
  if (run.outcome === 'cancelled') {
    return emptyResult({ files, durationMs: run.durationMs, cancelled: true, reason: 'cancelled', sandbox: prepared.backend });
  }
  if (run.outcome === 'spawn-failed') {
    return emptyResult({ files, durationMs: run.durationMs, reason: 'The Python diagnostics process could not start.', sandbox: prepared.backend });
  }
  const parsed = run.parsed;
  if (!parsed || parsed.ok !== true) {
    if (parsed?.noServer === true) {
      return emptyResult({ files, durationMs: run.durationMs, reason: NO_SANDBOXED_PYTHON_SERVER_REASON, sandbox: prepared.backend });
    }
    const detail = clip(String(parsed?.error ?? run.stderr.trim() ?? '').replace(/\s+/g, ' ').trim() || 'no answer', 300);
    return emptyResult({ files, durationMs: run.durationMs, reason: `Python diagnostics failed: ${detail}`, sandbox: prepared.backend });
  }
  const diagnostics = (Array.isArray(parsed.diagnostics) ? parsed.diagnostics : []).map(normalizeDiagnostic);
  const errors = diagnostics.filter(item => item.severity === 'error').length;
  const warnings = diagnostics.filter(item => item.severity === 'warning').length;
  const serverName = typeof parsed.server === 'string' && parsed.server ? parsed.server : 'python';
  const version = typeof parsed.version === 'string' && parsed.version ? parsed.version : null;
  return emptyResult({
    ran: true, passed: errors === 0, server: serverName, version,
    diagnostics, errors, warnings, files, durationMs: run.durationMs, sandbox: prepared.backend,
    output: formatLspOutput(diagnostics, { errors, warnings, files, server: serverName, version }),
  });
}

/**
 * Ask the project's language server for the diagnostics of the changed files inside a read-only
 * sandbox. Never throws: a missing folder, no changed source file, no sandbox, no language
 * server, a spawn error or a timeout comes back as `ran: false` with a reason.
 */
export async function runLspDiagnostics({
  workspace,
  changedFiles = [],
  signal = null,
  timeoutMs = LSP_TIMEOUT_MS,
  platform = process.platform,
  env = process.env,
  networkPermission = nodePermissionGatesNetwork(),
  windowsBackend = null,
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
    ? await runTypeScriptDiagnostics({ workspace: realRoot, files: tsFiles, signal, timeoutMs, platform, env, networkPermission })
    : null;
  const pyResult = pyFiles.length
    ? await runPythonDiagnostics({ workspace: realRoot, files: pyFiles, signal, timeoutMs, platform, env, windowsBackend })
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
    const reason = [...new Set(blocks.map(block => block.reason).filter(Boolean))].join(' ');
    const sandbox = [...new Set(blocks.map(block => block.sandbox).filter(Boolean))].join('+') || null;
    return emptyResult({ files, reason, durationMs: Date.now() - started, sandbox });
  }
  const diagnostics = ranBlocks.flatMap(block => block.diagnostics)
    .sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.column - b.column);
  const errors = ranBlocks.reduce((sum, block) => sum + block.errors, 0);
  const warnings = ranBlocks.reduce((sum, block) => sum + block.warnings, 0);
  const server = [...new Set(ranBlocks.map(block => block.server).filter(Boolean))].join('+') || null;
  const sandbox = [...new Set(ranBlocks.map(block => block.sandbox).filter(Boolean))].join('+') || null;
  const output = clip(blocks.map(block => (block.ran === true
    ? block.output
    : `${block.server ? `Python (${block.server})` : 'Editor'} diagnostics: not run (${block.reason ?? 'no usable server'})`)).join('\n'), LSP_CHARS_LIMIT);
  return emptyResult({
    ran: true, passed: errors === 0, server, sandbox,
    typescriptVersion: tsResult?.typescriptVersion ?? null,
    version: pyResult?.version ?? null,
    diagnostics, errors, warnings, files,
    durationMs: Date.now() - started,
    output,
  });
}
