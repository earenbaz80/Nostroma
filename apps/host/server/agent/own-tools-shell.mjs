/**
 * Shell tool for Nostroma's own agent loop.
 *
 * The tool name follows the configured platform: `pwsh` on Windows (powershell.exe with
 * -NoProfile -NonInteractive) and `bash` elsewhere (bash -lc when present, else /bin/sh -c). The
 * command always runs in the chat workspace, with the cleaned allow-list environment from
 * safe-env.mjs. Direct Node scripts run in Node's permission sandbox; direct Python scripts and
 * canonical project checks run in the real kernel sandbox (bubblewrap on Linux, WSL2 + bubblewrap
 * on Windows). Unsupported ecosystems (Go, Rust, Make and similar) fail closed with
 * sandbox_unsupported. Other shell commands are governed by the workspace shell policy. Foreground output is capped;
 * a timeout or an abort signal kills the whole
 * child tree, and a timed-out foreground command never moves to a background job. A background
 * command returns a job id immediately, streams stdout and stderr into the job registry, has no
 * time limit, and is killed with its whole child tree by job_kill, Stop or session end.
 */
import { spawn, spawnSync } from 'node:child_process';
import { realpathSync, statSync } from 'node:fs';
import { shellEnvironment } from './safe-env.mjs';
import { secretShellReference } from './secret-paths.mjs';
import { prepareSandbox, isSandboxedCommand, isUnsupportedEcosystemCommand, SANDBOX_UNSUPPORTED } from './own-sandbox.mjs';

export const SHELL_OUTPUT_LIMIT = 64_000;
export const SHELL_DEFAULT_TIMEOUT_MS = 120_000;
export const SHELL_MAX_TIMEOUT_MS = 600_000;
const MIN_TIMEOUT_MS = 100;
const TRUNCATION_MARKER = '\n[output truncated]';

function workspaceOf(context) {
  const raw = String(context?.workspace ?? context?.workspacePath ?? context?.cwd ?? '').trim();
  if (!raw) return { error: { code: 'no_workspace', message: 'This chat has no folder to work in.' } };
  let st;
  try { st = statSync(raw); } catch { return { error: { code: 'no_workspace', message: 'The chat folder does not exist.' } }; }
  if (!st.isDirectory()) return { error: { code: 'no_workspace', message: 'The chat folder is not a folder.' } };
  try { return { cwd: realpathSync(raw) }; } catch { return { error: { code: 'no_workspace', message: 'The chat folder could not be opened.' } }; }
}

function bashPresent(env) {
  const probe = spawnSync('bash', ['-lc', 'exit 0'], { stdio: 'ignore', windowsHide: true, env });
  return !probe.error && probe.status === 0;
}

function shellFor(platform, command, env) {
  if (platform === 'win32') {
    // -ExecutionPolicy Bypass lets npm/npx/pnpm .ps1 shims run on Windows machines that block local scripts.
    return { name: 'pwsh', file: 'powershell.exe', args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', command] };
  }
  if (bashPresent(env)) return { name: 'bash', file: 'bash', args: ['-lc', command] };
  return { name: 'bash', file: '/bin/sh', args: ['-c', command] };
}

/** Kill the shell and every child process it started. */
function killTree(child) {
  if (!child?.pid) return;
  if (process.platform === 'win32') {
    try { spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: 5000 }); } catch { /* fall through */ }
    try { child.kill(); } catch { /* already gone */ }
  } else {
    try { process.kill(-child.pid, 'SIGKILL'); } catch { /* no group or already gone */ }
    try { child.kill('SIGKILL'); } catch { /* already gone */ }
  }
}

const toText = chunk => (typeof chunk === 'string' ? chunk : chunk.toString('utf8'));

function spawnOptions(cwd, clean) {
  return {
    cwd,
    env: clean,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    detached: process.platform !== 'win32',
  };
}

function startBackground({ shell, workspace, clean, command, context, jobs, sandbox = null }) {
  const job = jobs.admit(context?.chatId, { kind: shell.name, label: command });
  const id = job.id;
  const launchFile = sandbox ? sandbox.launch.file : shell.file;
  const launchArgs = sandbox ? sandbox.launch.args : shell.args;
  const cwd = sandbox ? sandbox.cwd : workspace.cwd;
  const env = sandbox ? sandbox.env : clean;
  let child;
  try {
    child = spawn(launchFile, launchArgs, spawnOptions(cwd, env));
  } catch (error) {
    sandbox?.cleanup?.();
    jobs.fail(id, error);
    return { ok: true, jobId: id, output: `started background job ${id}` };
  }
  const finishSandbox = () => { try { sandbox?.cleanup?.(); } catch { /* best effort */ } };
  jobs.bind(id, { cancel: () => { killTree(child); finishSandbox(); } });
  let settled = false;
  child.on('error', error => {
    if (settled) return;
    settled = true;
    finishSandbox();
    jobs.fail(id, error);
  });
  child.on('close', (code, signal) => {
    if (settled) return;
    settled = true;
    finishSandbox();
    jobs.finish(id, { code, signal });
  });
  if (!child?.pid) {
    settled = true;
    finishSandbox();
    jobs.fail(id, new Error('The shell could not be started.'));
    return { ok: true, jobId: id, output: `started background job ${id}` };
  }
  child.stdout?.setEncoding('utf8');
  child.stderr?.setEncoding('utf8');
  child.stdout?.on('data', chunk => jobs.append(id, toText(chunk), 'stdout'));
  child.stderr?.on('data', chunk => jobs.append(id, toText(chunk), 'stderr'));
  return { ok: true, jobId: id, output: `started background job ${id}` };
}

async function runShell(args, context, { platform, env, jobs, jobsEnabled }) {
  const workspace = workspaceOf(context);
  if (workspace.error) return { ok: false, error: workspace.error };
  const baseEnv = typeof env === 'function' ? env() : env;
  const clean = shellEnvironment(baseEnv && typeof baseEnv === 'object' ? baseEnv : process.env);
  const command = String(args.command ?? '');
  if (!command.trim()) return { ok: false, error: { code: 'invalid_arguments', message: 'The command is empty.' } };
  const secretReason = secretShellReference(command);
  if (secretReason) {
    return {
      ok: false, exitCode: null, output: '', truncated: false, durationMs: 0, timedOut: false, cancelled: false,
      error: { code: 'secret_blocked', message: `The command refers to a secret file (${secretReason}) and was not run. Secret files cannot be used by the assistant.` },
    };
  }
  const shell = shellFor(platform, command, clean);
  const backgroundEnabled = () => !!(jobs && jobsEnabled());
  if (isUnsupportedEcosystemCommand(command)) {
    return {
      ok: false, exitCode: null, output: '', truncated: false, durationMs: 0, timedOut: false, cancelled: false,
      error: { code: SANDBOX_UNSUPPORTED, message: 'This command uses an ecosystem without a real kernel sandbox here (Go, Rust, Make or similar). Nothing ran.' },
    };
  }
  const sandboxCommand = isSandboxedCommand(command);
  let sandbox = null;
  if (sandboxCommand) {
    sandbox = prepareSandbox(workspace.cwd, { command, env: clean, platform });
    if (!sandbox.ok) {
      const code = sandbox.error === SANDBOX_UNSUPPORTED ? SANDBOX_UNSUPPORTED : 'sandbox_failed';
      return {
        ok: false, exitCode: null, output: '', truncated: false, durationMs: 0, timedOut: false, cancelled: false,
        error: { code, message: `The command could not start in the sandbox (${sandbox.error}). Nothing ran.` },
      };
    }
  }

  if (args.run_in_background === true) {
    if (!backgroundEnabled()) { sandbox?.cleanup?.(); return { ok: false, error: { code: 'invalid_arguments', message: 'Background jobs are turned off.' } }; }
    return startBackground({ shell, workspace, clean, command, context, jobs, sandbox });
  }

  const requested = Number.isFinite(args.timeout_ms) ? Math.trunc(args.timeout_ms) : SHELL_DEFAULT_TIMEOUT_MS;
  const timeoutMs = Math.min(SHELL_MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, requested));
  const signal = context?.signal;
  if (signal?.aborted) {
    try { sandbox?.cleanup?.(); } catch { /* best effort */ }
    return { ok: false, exitCode: null, output: '', truncated: false, durationMs: 0, timedOut: false, cancelled: true, error: { code: 'cancelled', message: 'The command was stopped.' } };
  }

  const started = Date.now();

  return await new Promise(resolve => {
    let child = null;
    let settled = false;
    let timedOut = false;
    let cancelled = false;
    let spawnFailed = null;
    let output = '';
    let chars = 0;
    let truncated = false;
    let timer = null;

    const cleanup = () => {
      if (timer) clearTimeout(timer);
      signal?.removeEventListener?.('abort', onAbort);
      try { sandbox?.cleanup?.(); } catch { /* best effort */ }
    };

    function finish(code) {
      if (settled) return;
      settled = true;
      cleanup();
      let text = output;
      if (truncated) text = `${text.slice(0, Math.max(0, SHELL_OUTPUT_LIMIT - TRUNCATION_MARKER.length))}${TRUNCATION_MARKER}`;
      const base = { exitCode: code ?? null, output: text, truncated, durationMs: Date.now() - started };
      if (spawnFailed) {
        resolve({ ok: false, error: { code: 'shell_unavailable', message: 'The shell could not be started.' }, ...base, timedOut: false, cancelled: false });
      } else if (cancelled) {
        resolve({ ok: false, error: { code: 'cancelled', message: 'The command was stopped.' }, ...base, timedOut: false, cancelled: true });
      } else if (timedOut) {
        resolve({ ok: false, error: { code: 'timeout', message: 'The command ran longer than the time allowed and was stopped.' }, ...base, timedOut: true, cancelled: false });
      } else {
        resolve({ ok: code === 0, ...base, timedOut: false, cancelled: false });
      }
    }

    function onAbort() {
      if (settled || cancelled) return;
      cancelled = true;
      killTree(child);
      finish(null);
    }

    const collect = text => {
      if (truncated || chars >= SHELL_OUTPUT_LIMIT) return;
      const room = SHELL_OUTPUT_LIMIT - chars;
      if (text.length > room) {
        output += text.slice(0, room);
        chars += room;
        truncated = true;
      } else {
        output += text;
        chars += text.length;
      }
    };

    try {
      child = spawn(
        sandbox ? sandbox.launch.file : shell.file,
        sandbox ? sandbox.launch.args : shell.args,
        spawnOptions(sandbox ? sandbox.cwd : workspace.cwd, sandbox ? sandbox.env : clean),
      );
    } catch (e) {
      spawnFailed = e;
      finish(null);
      return;
    }

    const onOutput = channel => chunk => collect(toText(chunk));
    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', onOutput('stdout'));
    child.stderr?.on('data', onOutput('stderr'));
    child.on('error', e => {
      spawnFailed = e;
      finish(null);
    });
    child.on('close', (code, closeSignal) => {
      finish(code);
    });

    if (signal) {
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }
    timer = setTimeout(() => {
      if (settled) return;
      timedOut = true;
      killTree(child);
      finish(null);
    }, timeoutMs);
    timer.unref?.();
  });
}

export function createShellTools({ platform = process.platform, env = () => process.env, jobs = null, jobsAvailable = null } = {}) {
  const name = platform === 'win32' ? 'pwsh' : 'bash';
  const shellLabel = platform === 'win32' ? 'PowerShell' : 'bash';
  const enabled = context => {
    if (!jobs) return false;
    try {
      return typeof jobsAvailable === 'function'
        ? jobsAvailable(context) !== false
        : jobsAvailable !== false;
    } catch { return false; }
  };
  return [
    {
      name,
      group: 'shell',
      description: `Run a ${shellLabel} command in the chat folder. Returns the exit code and output. Default time limit 120 s, maximum 600 s.`,
      parameters: context => {
        const properties = {
          command: { type: 'string', minLength: 1, description: `The ${shellLabel} command to run.` },
          description: { type: 'string', description: 'A short description of what the command does.' },
          timeout_ms: { type: 'integer', minimum: MIN_TIMEOUT_MS, maximum: SHELL_MAX_TIMEOUT_MS, description: 'Time limit in milliseconds. Default 120000, maximum 600000. A foreground command that passes the limit is stopped with its child tree; use run_in_background for long jobs.' },
        };
        if (enabled(context)) {
          properties.run_in_background = {
            type: 'boolean',
            description: 'Run the command in the background and return a job id immediately. There is no time limit; check it with job_output and stop it with job_kill.',
          };
        }
        return { type: 'object', properties, required: ['command'] };
      },
      execute: async (args, context) => {
        try {
          return await runShell(args, context, { platform, env, jobs, jobsEnabled: () => enabled(context) });
        } catch (e) {
          return { ok: false, error: { code: 'tool_error', message: e?.message ? String(e.message) : 'The shell tool failed.' } };
        }
      },
    },
  ];
}
