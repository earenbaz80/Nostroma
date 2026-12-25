/**
 * OS-level sandbox for project checks and direct Node scripts on the own runtime.
 *
 * Each run gets a temporary mirror of the chat workspace without secret files, .git or
 * node_modules. The mirror is executed by Node's permission model: reads and writes are allowed
 * only inside the mirror/temp folder (plus the real node_modules folder for read), and network,
 * child processes, workers, addons and FFI stay denied. A script therefore cannot read .env,
 * write the real workspace, open sockets or start a child process. The mirror is removed after
 * the run. Non-Node commands fail closed: runProjectVerification reports sandbox_unsupported
 * instead of running them without a sandbox.
 */
import { spawnSync } from 'node:child_process';
import {
  chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { isSecretPath } from './secret-paths.mjs';

export const SANDBOX_UNSUPPORTED = 'sandbox_unsupported';
const SKIP_TOP = new Set(['.git', 'node_modules']);
const NODE_FLAGS = ['--permission', '--no-addons'];

/** True for a command that starts with the Node binary (optionally with simple arguments). */
export function isNodeCommand(command) {
  const raw = String(command ?? '').trim();
  if (!raw) return false;
  if (/[\r\n]/.test(raw)) return false;
  return /^(?:node|node\.exe)(?:\s|$)/i.test(raw);
}

/** First shell-like word of a command, lowercased, quoted parts kept simple. */
export function isPnpmWorkspaceScript(script) {
  const raw = String(script ?? '').trim();
  return /^(?:pnpm|yarn|bun|npm)(?:\s|$)/i.test(raw);
}

/**
 * Check whether a package script can run under the Node permission sandbox. A script that starts
 * with `node` can. A package manager script is not run: it would execute arbitrary project tools
 * outside the Node permission model. The automatic project check uses the raw script, not
 * `npm run`, so normal Node checks stay available.
 */
export function sandboxableScript(script) {
  return isNodeCommand(script);
}

function realNodePath() {
  try { return realpathSync(process.execPath); } catch { return process.execPath; }
}

function copyMirror(workspace, mirror) {
  const root = resolve(workspace);
  cpSync(root, mirror, {
    recursive: true,
    force: true,
    dereference: false,
    filter(source) {
      const rel = resolve(source).slice(root.length).replace(/^[\\/]+/, '').replace(/\\/g, '/');
      if (!rel) return true;
      const parts = rel.split('/');
      if (parts.some(part => part === '.git' || part === 'node_modules')) return false;
      if (parts.length === 1 && SKIP_TOP.has(parts[0])) return false;
      if (isSecretPath(rel)) return false;
      try {
        const stat = lstatSync(source);
        if (stat.isSymbolicLink()) return false;
      } catch { return false; }
      return true;
    },
  });
}

function linkNodeModules(workspace, mirror) {
  const source = join(resolve(workspace), 'node_modules');
  if (!existsSync(source)) return null;
  const target = join(mirror, 'node_modules');
  try {
    symlinkSync(source, target, process.platform === 'win32' ? 'junction' : 'dir');
    return source;
  } catch { return null; }
}

function quoteSh(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

function writeShim(shimDir, nodePath, permissionArgs) {
  mkdirSync(shimDir, { recursive: true });
  if (process.platform === 'win32') {
    // Use a small Node script instead of node.cmd: batch files lose quoting for node -e.
    const quoted = permissionArgs.map(arg => JSON.stringify(String(arg))).join(', ');
    writeFileSync(join(shimDir, 'node.cjs'), [
      "const { spawnSync } = require('node:child_process');",
      `const args = [${quoted}, ...process.argv.slice(2)];`,
      `const r = spawnSync(${JSON.stringify(nodePath)}, args, { stdio: 'inherit' });`,
      'process.exit(r.status ?? 1);',
      '',
    ].join('\r\n'));
    writeFileSync(join(shimDir, 'node.cmd'), `@echo off\r\n"${nodePath}" "%~dp0node.cjs" %*\r\n`);
  } else {
    const quoted = permissionArgs.map(quoteSh).join(' ');
    const file = join(shimDir, 'node');
    writeFileSync(file, `#!/bin/sh\nexec ${quoteSh(nodePath)} ${quoted} "$@"\n`);
    try { chmodSync(file, 0o755); } catch { /* best effort */ }
  }
}

function permissionArgsFor(reads, writes) {
  const args = [...NODE_FLAGS];
  for (const path of reads) args.push(`--allow-fs-read=${path}`);
  for (const path of writes) args.push(`--allow-fs-write=${path}`);
  return args;
}

/** Split a simple Node command line into arguments; null when unquoted shell syntax is present. */
function directNodeArgs(command) {
  const body = String(command).replace(/^\s*(?:node|node\.exe)(?:\s+|$)/i, '');
  const args = [];
  let current = '';
  let quote = null;
  let token = false;
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    if (quote) {
      if (ch === quote) { quote = null; continue; }
      if (quote === '"' && ch === '\\' && i + 1 < body.length && ['"', '\\'].includes(body[i + 1])) {
        current += body[i + 1]; i += 1; continue;
      }
      current += ch;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; token = true; continue; }
    if (ch === '\\' && i + 1 < body.length && body[i + 1] === ' ') { current += ' '; i += 1; token = true; continue; }
    if (/\s/.test(ch)) {
      if (token) { args.push(current); current = ''; token = false; }
      continue;
    }
    if ('|&;<>()`^'.includes(ch) || ch === '\n' || ch === '\r') return null;
    if (ch === '%' && !token) return null;
    current += ch;
    token = true;
  }
  if (quote) return null;
  if (token) args.push(current);
  return args;
}

/**
 * Prepare a disposable mirror and the command to run inside it.
 * @returns {{ok:true, dir:string, mirror:string, cwd:string, env:NodeJS.ProcessEnv, cleanup:()=>void, launch:{file:string,args:string[]}}} | {ok:false, error:string}
 */
export function prepareSandbox(workspace, { command, env = process.env, platform = process.platform } = {}) {
  const root = String(workspace ?? '').trim();
  if (!root) return { ok: false, error: 'no_workspace' };
  if (!isNodeCommand(command)) return { ok: false, error: SANDBOX_UNSUPPORTED };
  // Node's test runner normally starts a child process for each file. Run it in-process
  // instead so the sandbox can keep --allow-child-process off.
  const sandboxCommand = String(command).replace(/^(\s*(?:node|node\.exe))\s+--test(?=\s|$)/i, '$1 --test --test-isolation=none')
    .replace(/^(\s*(?:node|node\.exe))\s+-e(?=\s|$)/i, '$1 --eval');
  let dir;
  try {
    dir = mkdtempSync(join(tmpdir(), 'nostroma-sandbox-'));
    const mirror = join(dir, 'workspace');
    mkdirSync(mirror, { recursive: true });
    copyMirror(root, mirror);
    const nodeModules = linkNodeModules(root, mirror);
    const temp = join(dir, 'tmp');
    mkdirSync(temp, { recursive: true });
    const shimDir = join(dir, 'bin');
    const nodePath = realNodePath();
    const reads = [mirror, dir, dirname(nodePath)];
    if (nodeModules) reads.push(nodeModules);
    const writes = [dir];
    const permissionArgs = permissionArgsFor(reads, writes);
    writeShim(shimDir, nodePath, permissionArgs);
    const pathValue = `${shimDir}${delimiter}${env.PATH ?? env.Path ?? process.env.PATH ?? ''}`;
    const cleanEnv = {
      ...env,
      PATH: pathValue,
      Path: pathValue,
      TMP: temp, TEMP: temp, TMPDIR: temp,
      NODE_OPTIONS: '',
    };
    const parsedArgs = directNodeArgs(sandboxCommand);
    const launch = parsedArgs
      ? { file: nodePath, args: [...permissionArgs, ...parsedArgs] }
      : platform === 'win32'
        ? { file: 'cmd.exe', args: ['/d', '/s', '/c', sandboxCommand] }
        : { file: '/bin/sh', args: ['-c', sandboxCommand] };
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      try { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch { /* best effort */ }
    };
    return { ok: true, dir, mirror, cwd: mirror, env: cleanEnv, cleanup, launch };
  } catch (error) {
    if (dir) { try { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch { /* best effort */ } }
    return { ok: false, error: error?.message ?? 'sandbox_failed' };
  }
}

/** Run a short Node command in a fresh sandbox and collect its result. Used by tests and probes. */
export function runSandboxedSync(workspace, command, { timeoutMs = 30_000, env = process.env, platform = process.platform } = {}) {
  const prepared = prepareSandbox(workspace, { command, env, platform });
  if (!prepared.ok) return { ok: false, error: prepared.error, exitCode: null, output: '' };
  try {
    const result = spawnSync(prepared.launch.file, prepared.launch.args, {
      cwd: prepared.cwd,
      env: prepared.env,
      encoding: 'utf8',
      timeout: timeoutMs,
      windowsHide: true,
      shell: false,
    });
    const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
    return {
      ok: !result.error && result.status === 0,
      exitCode: Number.isInteger(result.status) ? result.status : null,
      output,
      error: result.error?.code ?? null,
    };
  } finally {
    prepared.cleanup();
  }
}

/** Read a file from the mirror during a run, mostly for diagnostics. */
export function readMirrorFile(prepared, rel) {
  try { return readFileSync(join(prepared.mirror, rel), 'utf8'); } catch { return null; }
}
