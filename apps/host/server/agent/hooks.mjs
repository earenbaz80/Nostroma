/**
 * PreToolUse / PostToolUse hooks for Nostroma's own agent loop.
 *
 * The configuration lives in <dataDir>/agent/hooks.json and is read on every call, so an edit
 * applies to the next tool call without a restart. Both shapes are accepted:
 *
 *   { "PreToolUse": [ { "matcher": "write|edit", "command": "node", "args": ["hook.mjs"], "timeoutMs": 5000 } ] }
 *   { "hooks": { "PostToolUse": [ "echo done" ] } }
 *
 * A hook gets one JSON object on stdin: { event, tool: { name, args, callId }, sessionId, chatId,
 * workspace, mode, ...(PostToolUse: result) }. `command` plus `args` runs without a shell; a string
 * entry (or "shell": true) runs through the platform shell. `matcher` is optional: a tool name,
 * `*`, or a `|`/`,` list with `*` wildcards.
 *
 * PreToolUse fails closed: a non-zero exit, a timeout or a command that cannot start blocks the
 * tool call and its stderr (or stdout, or a plain sentence) becomes the reason. PostToolUse runs
 * after the tool and never changes or undoes its result; a failing post hook is reported and
 * logged. A hooks.json that cannot be parsed blocks PreToolUse calls until it is fixed.
 *
 * Hooks run inside the same disposable-mirror sandbox as shell tools, with a clean environment
 * (allow-listed variables plus the hook's explicit `env`), no network and no access to the real
 * workspace or host files. A Node/Python script outside the workspace is copied into the mirror
 * and its path is rewritten; mirror writes are discarded. Hooks are policy/observation hooks:
 * report through the exit code, stdout and stderr. Timeouts kill the whole process tree. A shell
 * string or any other command that cannot run in the sandbox fails closed. Cleanup removes the
 * mirror after every hook.
 */
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { cleanEnvironment } from './safe-env.mjs';
import { killTree } from './own-process.mjs';
import { prepareSandbox } from './own-sandbox.mjs';
import { WIN_APP_CONTAINER } from './own-win-appcontainer.mjs';

export const HOOK_EVENTS = ['PreToolUse', 'PostToolUse'];
export const HOOK_DEFAULT_TIMEOUT_MS = 5000;
export const HOOK_MAX_TIMEOUT_MS = 120_000;
const HOOK_OUTPUT_LIMIT = 32_000;
const HOOK_RESULT_LIMIT = 8000;

export function hooksFile(dataDir) {
  return join(String(dataDir ?? ''), 'agent', 'hooks.json');
}

function matcherMatches(matcher, name) {
  const tool = String(name ?? '');
  if (matcher === undefined || matcher === null || matcher === '' || matcher === '*') return true;
  const parts = Array.isArray(matcher) ? matcher : String(matcher).split(/[|,]/);
  for (const raw of parts) {
    const part = String(raw ?? '').trim();
    if (!part) continue;
    if (part === '*') return true;
    if (part.includes('*')) {
      const pattern = new RegExp(`^${part.split('*').map(piece => piece.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`);
      if (pattern.test(tool)) return true;
    } else if (part === tool) return true;
  }
  return false;
}

/** Read and validate hooks.json. Returns { ok, hooks, error }. A missing file is ok with no hooks. */
export function readHooksConfig(dataDir) {
  const file = hooksFile(dataDir);
  if (!existsSync(file)) return { ok: true, hooks: { PreToolUse: [], PostToolUse: [] }, error: null };
  let parsed;
  try { parsed = JSON.parse(readFileSync(file, 'utf8')); }
  catch (e) { return { ok: false, hooks: { PreToolUse: [], PostToolUse: [] }, error: `hooks.json could not be read: ${e?.message ?? e}` }; }
  const source = parsed && typeof parsed === 'object' && !Array.isArray(parsed)
    ? (parsed.hooks && typeof parsed.hooks === 'object' ? parsed.hooks : parsed)
    : null;
  if (!source) return { ok: false, hooks: { PreToolUse: [], PostToolUse: [] }, error: 'hooks.json must be an object with PreToolUse and/or PostToolUse lists.' };
  const hooks = { PreToolUse: [], PostToolUse: [] };
  for (const event of HOOK_EVENTS) {
    const list = source[event];
    if (list === undefined) continue;
    if (!Array.isArray(list)) return { ok: false, hooks: { PreToolUse: [], PostToolUse: [] }, error: `hooks.json: ${event} must be a list.` };
    hooks[event] = list;
  }
  return { ok: true, hooks, error: null };
}

function hookEntry(entry) {
  if (typeof entry === 'string' && entry.trim()) return { command: entry.trim(), args: [], shell: true, timeoutMs: HOOK_DEFAULT_TIMEOUT_MS };
  if (!entry || typeof entry !== 'object') return null;
  if (entry.enabled === false) return null;
  const command = typeof entry.command === 'string' ? entry.command.trim() : '';
  if (!command) return null;
  const args = Array.isArray(entry.args) ? entry.args.map(String) : [];
  const requested = Number(entry.timeoutMs ?? entry.timeout_ms);
  const timeoutMs = Number.isFinite(requested) && requested > 0
    ? Math.min(HOOK_MAX_TIMEOUT_MS, Math.max(50, Math.trunc(requested)))
    : HOOK_DEFAULT_TIMEOUT_MS;
  return { command, args, shell: entry.shell === true || args.length === 0 && /\s/.test(command), timeoutMs, env: entry.env, cwd: entry.cwd };
}

const insideRoot = (root, candidate) => {
  const rel = relative(resolve(root), resolve(candidate));
  return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel));
};

const quoteArg = value => {
  const text = String(value);
  return /^[A-Za-z0-9_./:=@+-]+$/.test(text) ? text : `"${text.replace(/(["\\])/g, '\\$1')}"`;
};

/** Turn a hook entry into a sandboxable node/python command with staged script files. */
function sandboxCommand(hook, root) {
  const rawCommand = String(hook.command ?? '').trim();
  if (!rawCommand) return { ok: false, sandboxError: 'the hook has no command.' };
  if (hook.shell) {
    return { ok: false, sandboxError: 'shell string hooks cannot run in the hook sandbox; use command + args with node or python.' };
  }
  const base = basename(rawCommand).toLowerCase();
  const isPathCommand = isAbsolute(rawCommand) || /[\\/]/.test(rawCommand);
  if (isPathCommand && !existsSync(rawCommand)) {
    return { ok: false, spawnError: `The hook command "${rawCommand}" was not found.` };
  }
  let kind = null;
  if (rawCommand === process.execPath || base === 'node' || base === 'node.exe') kind = 'node';
  else if (['python', 'python.exe', 'python3', 'python3.exe', 'py', 'py.exe'].includes(base)) kind = 'python';
  if (!kind) {
    return { ok: false, sandboxError: `only Node and Python commands can run in the hook sandbox (got "${rawCommand}").` };
  }
  let hostCwd = resolve(root);
  if (typeof hook.cwd === 'string' && hook.cwd) {
    const candidate = isAbsolute(hook.cwd) ? resolve(hook.cwd) : resolve(root, hook.cwd);
    if (!insideRoot(root, candidate) || !existsSync(candidate)) {
      return { ok: false, sandboxError: 'the hook cwd is outside the workspace mirror.' };
    }
    hostCwd = candidate;
  }
  const rawArgs = Array.isArray(hook.args) ? hook.args.map(String) : [];
  if (rawArgs.some(arg => /[\0\r\n]/.test(arg))) {
    return { ok: false, sandboxError: 'a hook argument contains a newline or NUL byte.' };
  }
  const extraFiles = [];
  let scriptSeen = false;
  let inlineCode = false;
  const stagedScript = absolute => {
    const source = resolve(absolute);
    const safeName = basename(source).replace(/[\\/\0]/g, '_');
    const name = `${extraFiles.length}-${safeName}`;
    extraFiles.push({ source, name: safeName });
    return `.nostroma-hooks/${name}`;
  };
  const args = [];
  for (const arg of rawArgs) {
    if (arg.startsWith('-')) {
      if (['-e', '--eval', '-p', '--print', '-c', '-m'].includes(arg)) inlineCode = true;
      args.push(arg);
      continue;
    }
    if (kind === 'node' && !scriptSeen && !inlineCode) {
      scriptSeen = true;
      const abs = isAbsolute(arg) ? resolve(arg) : resolve(hostCwd, arg);
      if (insideRoot(root, abs)) { args.push(relative(root, abs).split(sep).join('/')); continue; }
      if (existsSync(abs) && statSync(abs).isFile()) { args.push(stagedScript(abs)); continue; }
      args.push(arg);
      continue;
    }
    if (kind === 'python' && !scriptSeen && !inlineCode) {
      if (/\.py$/i.test(arg)) {
        scriptSeen = true;
        const abs = isAbsolute(arg) ? resolve(arg) : resolve(hostCwd, arg);
        if (insideRoot(root, abs)) { args.push(relative(root, abs).split(sep).join('/')); continue; }
        if (existsSync(abs) && statSync(abs).isFile()) { args.push(stagedScript(abs)); continue; }
        args.push(arg);
        continue;
      }
    }
    if (inlineCode && !/[\\/]/.test(arg) && !isAbsolute(arg)) { args.push(arg); continue; }
    const looksPath = isAbsolute(arg) || /[\\/]/.test(arg) || arg.startsWith('.');
    if (looksPath) {
      const abs = isAbsolute(arg) ? resolve(arg) : resolve(hostCwd, arg);
      if (insideRoot(root, abs)) { args.push(relative(root, abs).split(sep).join('/')); continue; }
      if (existsSync(abs) && statSync(abs).isFile()) return { ok: false, sandboxError: `the hook argument "${arg}" is outside the workspace mirror.` };
      if (isAbsolute(arg)) return { ok: false, sandboxError: `the hook argument "${arg}" is outside the workspace mirror.` };
    }
    args.push(arg);
  }
  const bin = kind === 'node' ? 'node' : (process.platform === 'win32' ? 'python' : 'python3');
  return { ok: true, command: `${bin}${args.length ? ` ${args.map(quoteArg).join(' ')}` : ''}`, extraFiles };
}

// Timeout of a kernel-sandboxed hook: the host launcher is killed AND any process left in the
// WSL/bwrap namespace is found by the per-run token in its environment and killed inside.
function killSandboxedProcesses(prepared, token) {
  if (!token) return;
  const file = basename(String(prepared?.launch?.file ?? '')).toLowerCase();
  if (file !== 'wsl.exe' && file !== 'bwrap') return;
  const marker = `NOSTROMA_HOOK_TOKEN=${token}`;
  const script = `for p in /proc/[0-9]*; do if tr '\\0' '\\n' < "$p/environ" 2>/dev/null | grep -Fqx '${marker}'; then kill -9 "\${p#/proc/}" 2>/dev/null || true; fi; done`;
  try {
    if (file === 'wsl.exe' && process.platform === 'win32') {
      spawnSync('wsl.exe', ['-e', 'sh', '-c', script], { stdio: 'ignore', windowsHide: true, timeout: 8000 });
    } else if (file === 'bwrap') {
      spawnSync('sh', ['-c', script], { stdio: 'ignore', timeout: 5000 });
    }
  } catch { /* best effort; the host tree was already killed */ }
}

function runOneHook(hook, payload, { workspace, dataDir }) {
  return new Promise(done => {
    const hookToken = randomUUID();
    let child = null;
    let startedAt = 0;
    let kernelSandbox = false;
    let settled = false;
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let spawnError = null;
    let timer = null;
    let forceTimer = null;
    let cleanup = null;
    const finish = (code, signal, extra = {}) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (forceTimer) clearTimeout(forceTimer);
      try { cleanup?.(); } catch { /* the mirror is best effort after the result */ }
      done({ code, signal, timedOut, spawnError, stdout, stderr, ...extra });
    };
    const root = workspace && existsSync(workspace) ? resolve(workspace)
      : (dataDir && existsSync(dataDir) ? resolve(dataDir) : null);
    if (!root) {
      finish(null, null, { sandboxError: 'there is no workspace or data folder to sandbox the hook in.' });
      return;
    }
    const spec = sandboxCommand(hook, root);
    if (!spec.ok) {
      finish(null, null, spec.spawnError ? { spawnError: new Error(spec.spawnError) } : { sandboxError: spec.sandboxError });
      return;
    }
    const explicitEnv = {};
    if (hook.env && typeof hook.env === 'object') {
      for (const [key, value] of Object.entries(hook.env)) if (value !== undefined && value !== null) explicitEnv[key] = String(value);
    }
    const env = cleanEnvironment(process.env, explicitEnv);
    const prepared = prepareSandbox(root, {
      command: spec.command, env, timeoutMs: hook.timeoutMs, extraFiles: spec.extraFiles,
      extraEnv: { ...explicitEnv, NOSTROMA_HOOK_TOKEN: hookToken }, innerTimeoutMs: hook.timeoutMs,
    });
    if (!prepared.ok) {
      finish(null, null, { sandboxError: `the hook sandbox could not start (${prepared.error ?? 'sandbox_unsupported'}).` });
      return;
    }
    cleanup = prepared.cleanup;
    if (prepared.stdinPath) {
      try {
        writeFileSync(prepared.stdinPath, JSON.stringify(payload));
      } catch (e) {
        spawnError = e;
        finish(null, null);
        return;
      }
    }
    kernelSandbox = prepared.backend === 'wsl-bwrap' || prepared.backend === 'bwrap';
    startedAt = Date.now();
    try {
      child = spawn(prepared.launch.file, prepared.launch.args, {
        cwd: prepared.cwd, env: prepared.env, shell: false, windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'], detached: process.platform !== 'win32',
      });
    } catch (e) {
      spawnError = e;
      finish(null, null);
      return;
    }
    const collect = channel => chunk => {
      const text = chunk.toString('utf8');
      if (channel === 'stdout') { if (stdout.length < HOOK_OUTPUT_LIMIT) stdout += text.slice(0, HOOK_OUTPUT_LIMIT - stdout.length); }
      else if (stderr.length < HOOK_OUTPUT_LIMIT) stderr += text.slice(0, HOOK_OUTPUT_LIMIT - stderr.length);
    };
    child.stdout?.on('data', collect('stdout'));
    child.stderr?.on('data', collect('stderr'));
    child.on('error', error => { spawnError = error; finish(null, null); });
    child.on('close', (code, signal) => {
      // In the kernel sandbox, timeout(1) kills the inner process group and exits 124/137.
      if (!timedOut && kernelSandbox && hook.timeoutMs > 0
        && Date.now() - startedAt >= hook.timeoutMs * 0.75
        && (code === 124 || code === 137)) timedOut = true;
      finish(code, signal);
    });
    // Kernel hooks get their timeout inside the sandbox; the host timer is the fallback for a
    // launcher that does not exit, a detached child or a missing timeout(1).
    timer = setTimeout(() => {
      if (settled) return;
      timedOut = true;
      // Kill the whole tree: the sandbox launcher, bwrap/wsl, the hook and any child it started.
      // An AppContainer helper owns a Job Object with kill-on-close: terminating it kills the whole tree now.
      if (child) prepared.backend === WIN_APP_CONTAINER ? child.kill() : killTree(child, process.platform);
      killSandboxedProcesses(prepared, hookToken);
      forceTimer = setTimeout(() => finish(null, 'SIGKILL'), 500);
      forceTimer.unref?.();
    }, hook.timeoutMs + (kernelSandbox ? 3000 : 0));
    timer.unref?.();
    try {
      child.stdin?.on('error', () => {});
      child.stdin?.end(prepared.stdinPath ? undefined : JSON.stringify(payload));
    } catch { /* a hook that does not read stdin still runs */ }
  });
}

function firstLine(value, limit = 400) {
  const line = String(value ?? '').split(/\r?\n/).map(item => item.trim()).find(Boolean) ?? '';
  return line.length > limit ? `${line.slice(0, limit - 1)}…` : line;
}

/** A redacted, bounded copy of a tool result for the PostToolUse payload. */
function boundedResult(result) {
  if (result === undefined || result === null) return null;
  const text = typeof result === 'string' ? result : JSON.stringify(result);
  if (text.length <= HOOK_RESULT_LIMIT) return text;
  return `${text.slice(0, HOOK_RESULT_LIMIT)}\n[truncated ${text.length - HOOK_RESULT_LIMIT} chars]`;
}

export function createHooks({ dataDir, log = () => {} }) {
  async function runEvent(event, { tool, sessionId = null, chatId = null, workspace = null, mode = null, result = undefined } = {}) {
    const config = readHooksConfig(dataDir);
    const toolName = String(tool?.name ?? '');
    const toolArgs = tool?.args && typeof tool.args === 'object' ? tool.args : {};
    if (!config.ok) {
      if (event === 'PreToolUse') return { allow: false, reason: `${config.error} Tool calls stay blocked until hooks.json is fixed.`, hook: null };
      log(`own · post hook skipped: ${config.error}`);
      return { allow: true, errors: [config.error] };
    }
    const entries = (config.hooks[event] ?? []).filter(entry => {
      const spec = hookEntry(entry);
      if (!spec) return false;
      const matcher = typeof entry === 'object' && entry !== null ? entry.matcher : undefined;
      return matcherMatches(matcher, toolName);
    });
    if (!entries.length) return event === 'PreToolUse' ? { allow: true, ran: 0 } : { allow: true, ran: 0, errors: [] };
    const payload = {
      event,
      tool: { name: toolName, args: toolArgs, callId: tool?.callId ?? null },
      sessionId, chatId, workspace, mode,
      ...(event === 'PostToolUse' ? { result: boundedResult(result) } : {}),
    };
    const errors = [];
    const outputs = [];
    let ran = 0;
    for (const entry of entries) {
      const spec = hookEntry(entry);
      const outcome = await runOneHook(spec, payload, { workspace, dataDir });
      ran += 1;
      const label = typeof entry === 'object' && entry !== null && typeof entry.name === 'string' && entry.name
        ? entry.name : `${spec.command}${spec.args.length ? ` ${spec.args.join(' ')}` : ''}`;
      outputs.push({
        label, code: outcome.code ?? null, signal: outcome.signal ?? null,
        stdout: String(outcome.stdout ?? '').slice(0, HOOK_RESULT_LIMIT),
        stderr: String(outcome.stderr ?? '').slice(0, HOOK_RESULT_LIMIT),
      });
      if (outcome.sandboxError) {
        const message = `hook "${label}" could not start in the sandbox: ${outcome.sandboxError}`;
        if (event === 'PreToolUse') return { allow: false, reason: message, hook: label, ran };
        errors.push(message);
        continue;
      }
      if (outcome.spawnError) {
        const message = `hook "${label}" could not start: ${outcome.spawnError?.message ?? outcome.spawnError}`;
        if (event === 'PreToolUse') return { allow: false, reason: message, hook: label, ran };
        errors.push(message);
        continue;
      }
      if (outcome.timedOut) {
        const message = `hook "${label}" timed out after ${spec.timeoutMs} ms`;
        if (event === 'PreToolUse') return { allow: false, reason: message, hook: label, ran };
        errors.push(message);
        continue;
      }
      if (outcome.code !== 0) {
        const detail = firstLine(outcome.stderr) || firstLine(outcome.stdout) || `exited with code ${outcome.code ?? 'unknown'}`;
        if (event === 'PreToolUse') return { allow: false, reason: detail, hook: label, ran };
        errors.push(`hook "${label}" failed: ${detail}`);
      }
    }
    if (errors.length) log(`own · post hooks reported: ${errors.join('; ')}`);
    return event === 'PreToolUse' ? { allow: true, ran, outputs } : { allow: true, ran, errors, outputs };
  }
  return {
    file: hooksFile(dataDir),
    readConfig: () => readHooksConfig(dataDir),
    preToolUse: input => runEvent('PreToolUse', input),
    postToolUse: input => runEvent('PostToolUse', input),
  };
}
