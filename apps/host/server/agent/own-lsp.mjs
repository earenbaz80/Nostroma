/**
 * Opt-in editor diagnostics (LSP plan, step 1) for Nostroma's own agent loop.
 *
 * When Settings -> Tools -> Editor diagnostics (`lspDiagnostics`) is on, the loop asks the
 * project's TypeScript language service for errors and warnings in the files a round changed
 * and sends a bounded summary back to the model in the next round. The project's own TypeScript
 * package is used when it has one (`node_modules/typescript`, found from the folder upwards),
 * otherwise the TypeScript package that ships with the app. The query runs in a short-lived
 * child process with a time limit, reads files only and writes nothing. With no TypeScript
 * package and for files that are not TypeScript or JavaScript, it reports `ran: false` with a
 * reason and the turn goes on without blocking. A Python language server is not wired yet.
 */
import { spawn } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { shellEnvironment } from './safe-env.mjs';
import { watchProcess } from './own-process.mjs';

export const LSP_TIMEOUT_MS = 15_000;
export const LSP_LINE_LIMIT = 20;
export const LSP_CHARS_LIMIT = 2_000;
const OUTPUT_LIMIT = 256_000;
const WORKER = fileURLToPath(new URL('./own-lsp-ts-worker.mjs', import.meta.url));
const HOST_TYPESCRIPT_LIB = fileURLToPath(new URL('../../node_modules/typescript/lib/typescript.js', import.meta.url));
const SOURCE_EXTENSION = /\.(?:[cm]?[jt]sx?)$/i;

const clip = (value, max) => {
  const text = String(value ?? '');
  return text.length > max ? `${text.slice(0, Math.max(0, max - 1))}…` : text;
};

/** True for a TypeScript or JavaScript file path that the TypeScript language service can check. */
export function isLspSource(path) {
  const value = String(path ?? '').replace(/\\/g, '/').trim();
  if (!value) return false;
  const base = value.split('/').pop() ?? '';
  if (!SOURCE_EXTENSION.test(base)) return false;
  return !value.split('/').includes('node_modules');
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
export function formatLspOutput(diagnostics = [], { errors = 0, warnings = 0, files = [], typescriptVersion = null } = {}) {
  const list = Array.isArray(diagnostics) ? diagnostics : [];
  const head = `TypeScript${typescriptVersion ? ` ${typescriptVersion}` : ''} diagnostics: ${errors} error${errors === 1 ? '' : 's'}, ${warnings} warning${warnings === 1 ? '' : 's'} in ${files.length} file${files.length === 1 ? '' : 's'}`;
  if (!list.length) return head;
  const lines = [];
  let used = head.length + 1;
  for (const item of list) {
    if (lines.length >= LSP_LINE_LIMIT) break;
    const where = item.file ? `${item.file}(${item.line},${item.column})` : 'tsconfig.json';
    const line = `${where}: ${item.severity} TS${item.code}: ${clip(item.message, 300)}`;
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
  const code = Number.isFinite(Number(raw?.code)) ? Number(raw.code) : 0;
  const message = String(raw?.message ?? '').replace(/\s+/g, ' ').trim();
  return { file, line, column, severity, code, message };
}

/**
 * Ask the TypeScript language service for the diagnostics of the changed files. Never throws:
 * a missing folder, no changed source file, no TypeScript package, a spawn error or a timeout
 * comes back as `ran: false` with a reason.
 */
export function runLspDiagnostics({
  workspace,
  changedFiles = [],
  signal = null,
  timeoutMs = LSP_TIMEOUT_MS,
  platform = process.platform,
  env = process.env,
} = {}) {
  const started = Date.now();
  const base = {
    ok: true, ran: false, passed: null, server: null, typescriptVersion: null,
    diagnostics: [], errors: 0, warnings: 0, files: [], durationMs: 0,
    cancelled: false, timedOut: false,
  };
  const root = String(workspace ?? '').trim();
  if (!root) return { ...base, reason: 'This chat has no folder to check.' };
  let realRoot;
  try {
    if (!statSync(root).isDirectory()) return { ...base, reason: 'The chat folder does not exist.' };
    realRoot = resolve(root);
  } catch { return { ...base, reason: 'The chat folder does not exist.' }; }
  const files = [...new Set((Array.isArray(changedFiles) ? changedFiles : [])
    .map(entry => String(typeof entry === 'string' ? entry : entry?.path ?? entry?.file ?? '').replace(/\\/g, '/').trim())
    .filter(Boolean))]
    .filter(isLspSource)
    .map(file => relative(realRoot, isAbsolute(file) ? file : resolve(realRoot, file)).replace(/\\/g, '/'))
    .filter(file => file && !file.startsWith('..') && !isAbsolute(file) && existsSync(resolve(realRoot, file)));
  if (!files.length) return { ...base, reason: 'No changed TypeScript or JavaScript file to check.' };
  const typescriptLib = findTypeScriptLibrary(realRoot, { env });
  if (!typescriptLib) {
    return { ...base, files, reason: 'No TypeScript package was found for this project or the app.' };
  }
  if (signal?.aborted) return { ...base, files, cancelled: true, reason: 'cancelled', durationMs: Date.now() - started };
  const limit = Number.isFinite(timeoutMs) && timeoutMs > 0 ? Math.trunc(timeoutMs) : LSP_TIMEOUT_MS;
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
        resolvePromise({ ...base, files, durationMs, timedOut: true, reason: `TypeScript diagnostics timed out after ${limit} ms.` });
        return;
      }
      if (watcher?.cancelled) {
        resolvePromise({ ...base, files, durationMs, cancelled: true, reason: 'cancelled' });
        return;
      }
      if (spawnFailed) {
        resolvePromise({ ...base, files, durationMs, reason: 'The TypeScript diagnostics process could not start.' });
        return;
      }
      let parsed = null;
      try { parsed = JSON.parse(output.trim()); } catch { /* reported below */ }
      if (!parsed || parsed.ok !== true) {
        const detail = clip(String(parsed?.error ?? stderr.trim() ?? '').replace(/\s+/g, ' ').trim() || 'no answer', 300);
        resolvePromise({ ...base, files, durationMs, reason: `TypeScript diagnostics failed: ${detail}` });
        return;
      }
      const diagnostics = (Array.isArray(parsed.diagnostics) ? parsed.diagnostics : []).map(normalizeDiagnostic);
      const errors = diagnostics.filter(item => item.severity === 'error').length;
      const warnings = diagnostics.filter(item => item.severity === 'warning').length;
      const typescriptVersion = typeof parsed.typescript === 'string' ? parsed.typescript : null;
      resolvePromise({
        ok: true, ran: true, passed: errors === 0, server: 'typescript', typescriptVersion,
        diagnostics, errors, warnings, files, durationMs, cancelled: false, timedOut: false,
        output: formatLspOutput(diagnostics, { errors, warnings, files, typescriptVersion }),
      });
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
        cwd: realRoot,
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
      child.stdin?.end(JSON.stringify({ workspace: realRoot, files }));
    } catch { /* the close handler reports it */ }
  });
}
