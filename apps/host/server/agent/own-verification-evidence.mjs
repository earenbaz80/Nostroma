/**
 * Verification evidence for the own loop.
 *
 * A passing check only counts when the tool result carries a real exit code 0, the command is a
 * canonical project check (no pipes, `||`, `;`, redirection or command substitution that could
 * hide the real exit code), and no code file changed after that run. Documentation-only edits do
 * not invalidate evidence. Callers stop and wait for helper agents and background jobs before a
 * verification check and before accepting a verified closeout; a helper edit bumps the revision,
 * and a pass recorded while a background job could still write is dropped with invalidateVerification.
 */

export const MAX_VERIFY_STOP_NUDGES = 2;

const SHELL_META = /[|&;<>`$()\r\n]/;
const SCRIPT_KINDS = Object.freeze({
  test: 'test',
  check: 'check',
  typecheck: 'typecheck',
  'type-check': 'typecheck',
  lint: 'lint',
  build: 'build',
});
const PYTHON_BINS = new Set(['python', 'python3', 'py']);
const MANAGER_BINS = new Set(['npm', 'pnpm', 'yarn', 'bun']);
const SUSPECT_FLAG = /^--?(?:help|h|\?|version|v|pass-?with-?no-?tests?|watch(?:-all)?|watchall|list-?tests?|show-?config|dry-?run|test-name-pattern|test-skip-pattern|test-only|grep|filter|k|t)(?:=|$)/i;

const DOC_EXTS = new Set([
  '.md', '.mdx', '.markdown', '.txt', '.rst', '.adoc',
  '.pdf', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.ico', '.bmp',
  '.mp4', '.mov', '.mp3', '.wav', '.zip', '.gz', '.lock',
]);
const DOC_BASE = /^(readme|license|licence|changelog|changes|history|authors|contributors|notice|copying)(\.|$)/i;

/** True when the path is a file whose edit should be covered by a project check. */
export function isCodePath(path) {
  const value = String(path ?? '').replace(/\\/g, '/').trim();
  if (!value) return false;
  const base = value.split('/').pop().toLowerCase();
  if (DOC_BASE.test(base)) return false;
  const dot = base.lastIndexOf('.');
  const ext = dot > 0 ? base.slice(dot) : '';
  return !DOC_EXTS.has(ext);
}

function scriptResult(manager, script) {
  if (script === 'test' || script === 't') {
    return { canonical: `${manager} test`, kind: 'test' };
  }
  const kind = SCRIPT_KINDS[script];
  if (!kind) return null;
  return { canonical: `${manager} run ${script}`, kind };
}

function managerResult(manager, parts) {
  let i = 1;
  while (i < parts.length && parts[i].startsWith('-')) i += 1;
  const action = parts[i];
  if (!action) return null;
  if (action === 'run' || action === 'run-script') {
    i += 1;
    while (i < parts.length && parts[i].startsWith('-')) i += 1;
    if (!parts[i] || i + 1 < parts.length) return null;
    return scriptResult(manager, parts[i]);
  }
  if (i + 1 < parts.length) return null;
  if (action === 'test' || action === 't') return scriptResult(manager, 'test');
  return scriptResult(manager, action);
}

function directResult(parts) {
  if (!parts.length) return null;
  const binary = parts[0].toLowerCase().split(/[\\/]/).pop().replace(/\.(?:cmd|exe|bat)$/, '');
  if (MANAGER_BINS.has(binary)) return managerResult(binary, parts);
  if (binary === 'npx' || binary === 'bunx' || binary === 'pnpx') {
    let i = 1;
    while (i < parts.length && parts[i].startsWith('-')) i += 1;
    return i < parts.length ? directResult(parts.slice(i)) : null;
  }
  if (binary === 'pytest') return { canonical: 'pytest', kind: 'test' };
  if (PYTHON_BINS.has(binary)) {
    if (parts[1] === '-m' && parts[2] === 'pytest') return { canonical: 'pytest', kind: 'test' };
    if (parts[1] === '-m' && parts[2] === 'unittest') return { canonical: 'unittest', kind: 'test' };
    if (parts[1] === '-m' && ['mypy', 'pyright'].includes(parts[2])) return { canonical: parts[2], kind: 'typecheck' };
    if (parts[1] === '-m' && parts[2] === 'ruff' && parts[3] === 'check') return { canonical: 'ruff check', kind: 'lint' };
    return null;
  }
  if (['uv', 'poetry', 'pipenv'].includes(binary)) {
    if (parts[1] === 'run') return directResult(parts.slice(2));
    return null;
  }
  if (binary === 'go') {
    const action = parts[1];
    if (action === 'test') return { canonical: 'go test', kind: 'test' };
    if (action === 'vet') return { canonical: 'go vet', kind: 'lint' };
    if (action === 'build') return { canonical: 'go build', kind: 'build' };
    return null;
  }
  if (binary === 'cargo') {
    const action = parts.slice(1).find(part => !part.startsWith('-'));
    const kinds = { test: 'test', check: 'check', clippy: 'lint', build: 'build' };
    return action && kinds[action] ? { canonical: `cargo ${action}`, kind: kinds[action] } : null;
  }
  if (binary === 'make' || binary === 'gmake') {
    const action = parts.slice(1).find(part => !part.startsWith('-') && !part.includes('='));
    if (action && SCRIPT_KINDS[action]) return { canonical: `make ${action}`, kind: SCRIPT_KINDS[action] };
    return null;
  }
  if (binary === 'mvn' || binary === 'gradle' || binary === 'gradlew') {
    const action = parts.slice(1).find(part => !part.startsWith('-'));
    const kinds = { test: 'test', verify: 'check', package: 'build', build: 'build', compile: 'build' };
    return action && kinds[action] ? { canonical: `${binary} ${action}`, kind: kinds[action] } : null;
  }
  if (binary === 'node' && parts.includes('--test')) return { canonical: 'node --test', kind: 'test' };
  if (binary === 'tsc') return parts.includes('--noEmit') ? { canonical: 'tsc --noEmit', kind: 'typecheck' } : null;
  if (binary === 'mypy' || binary === 'pyright') return { canonical: binary, kind: 'typecheck' };
  if (binary === 'ruff' && parts[1] === 'check') return { canonical: 'ruff check', kind: 'lint' };
  if (binary === 'eslint') return { canonical: 'eslint', kind: 'lint' };
  if (binary === 'jest') return { canonical: 'jest', kind: 'test' };
  if (binary === 'mocha') return { canonical: 'mocha', kind: 'test' };
  if (binary === 'vitest' && parts.includes('run')) return { canonical: 'vitest run', kind: 'test' };
  return null;
}

/**
 * Classify a shell command as a canonical verification run. Returns `{ canonical, kind }` or
 * null for anything else, including commands that could mask the exit code.
 */
export function classifyVerificationCommand(command) {
  const raw = String(command ?? '').trim();
  if (!raw || SHELL_META.test(raw)) return null;
  const parts = raw.split(/\s+/);
  if (parts.some(part => /["'`]/.test(part))) return null;
  if (parts.some(part => SUSPECT_FLAG.test(part))) return null;
  return directResult(parts);
}

export function createVerificationState() {
  return { revision: 0, last: null };
}

/** A round of edits bumps the revision only when at least one code file changed. */
export function noteCodeEditPaths(state, paths) {
  const list = Array.isArray(paths) ? paths : [paths];
  if (list.some(isCodePath)) {
    state.revision += 1;
    return true;
  }
  return false;
}

/** Record a classified shell run. Returns the stored event, or null when it is not a check. */
export function noteVerificationCommand(state, command, exitCode) {
  const info = classifyVerificationCommand(command);
  if (!info) return null;
  state.last = {
    canonical: info.canonical,
    kind: info.kind,
    status: exitCode === 0 ? 'passed' : 'failed',
    revision: state.revision,
    exitCode: Number.isInteger(exitCode) ? exitCode : null,
  };
  return state.last;
}

/** Record the automatic project check, which runs canonical scripts directly. */
export function noteDirectVerification(state, command, passed, exitCode = null) {
  state.last = {
    canonical: String(command ?? 'project check'),
    kind: 'check',
    status: passed === true && exitCode === 0 ? 'passed' : 'failed',
    revision: state.revision,
    exitCode: Number.isInteger(exitCode) ? exitCode : null,
  };
  return state.last;
}

export function hasFreshPass(state) {
  return Boolean(state && state.revision > 0 && state.last
    && state.last.status === 'passed' && state.last.revision === state.revision
    && state.last.exitCode === 0);
}

/** Drop the stored result (pass or failure); the next check must run again. */
export function invalidateVerification(state) {
  if (state) state.last = null;
}

/** Build the stop-gate nudge with the concrete command(s) discovered in the workspace. */
export function buildVerifyStopNudge({ changedPaths = [], commands = [] } = {}) {
  const paths = [...new Set(changedPaths.filter(isCodePath))].slice(0, 8);
  const cmds = [...new Set(commands.filter(Boolean))].slice(0, 3);
  const lines = [
    'System: You edited code in this turn, but there is no fresh passing verification result after the last edit.',
  ];
  if (paths.length) {
    lines.push('Changed code paths:');
    for (const path of paths) lines.push(`- ${path}`);
  }
  if (cmds.length) {
    lines.push(`Run the project check now: ${cmds.map(cmd => `\`${cmd}\``).join(', ')}.`);
  } else {
    lines.push('Run the project check now.');
  }
  lines.push('Read any failure, repair it, and only then give the final answer.');
  lines.push('If the check cannot run, say plainly what blocked it. Never claim a check passed unless a tool result shows exit code 0.');
  return lines.join('\n');
}
