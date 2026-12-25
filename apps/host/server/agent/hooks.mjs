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
 */
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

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

function runOneHook(hook, payload, { workspace, dataDir }) {
  return new Promise(resolve => {
    const env = { ...process.env };
    if (hook.env && typeof hook.env === 'object') {
      for (const [key, value] of Object.entries(hook.env)) if (value !== undefined && value !== null) env[key] = String(value);
    }
    const cwd = typeof hook.cwd === 'string' && hook.cwd
      ? hook.cwd
      : (workspace && existsSync(workspace) ? workspace : (existsSync(dataDir) ? dataDir : undefined));
    let child;
    let settled = false;
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let spawnError = null;
    let timer = null;
    const finish = (code, signal) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve({ code, signal, timedOut, spawnError, stdout, stderr });
    };
    try {
      if (hook.shell) {
        child = spawn(hook.command, [], { cwd, env, shell: true, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
      } else {
        child = spawn(hook.command, hook.args, { cwd, env, shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
      }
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
    child.on('close', (code, signal) => finish(code, signal));
    timer = setTimeout(() => {
      if (settled) return;
      timedOut = true;
      try { child.kill('SIGKILL'); } catch { /* already gone */ }
      // If the process does not close right away (a shell on Windows), do not hang the turn.
      setTimeout(() => finish(null, 'SIGKILL'), 250).unref?.();
    }, hook.timeoutMs);
    timer.unref?.();
    try {
      child.stdin?.on('error', () => {});
      child.stdin?.end(JSON.stringify(payload));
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
    let ran = 0;
    for (const entry of entries) {
      const spec = hookEntry(entry);
      const outcome = await runOneHook(spec, payload, { workspace, dataDir });
      ran += 1;
      const label = typeof entry === 'object' && entry !== null && typeof entry.name === 'string' && entry.name
        ? entry.name : `${spec.command}${spec.args.length ? ` ${spec.args.join(' ')}` : ''}`;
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
    return event === 'PreToolUse' ? { allow: true, ran } : { allow: true, ran, errors };
  }
  return {
    file: hooksFile(dataDir),
    readConfig: () => readHooksConfig(dataDir),
    preToolUse: input => runEvent('PreToolUse', input),
    postToolUse: input => runEvent('PostToolUse', input),
  };
}
