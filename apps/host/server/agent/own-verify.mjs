/**
 * Opt-in project verification after edits for Nostroma's own agent loop.
 *
 * When Settings -> Tools -> Project checks (`checksAfterEdit`) is on, the loop calls this module
 * after a round that changed a file with `write` or `edit`. It reads the project's own scripts
 * from `package.json` (`check`, then `test`), runs them in the chat workspace with the cleaned
 * shell environment, keeps a bounded list of failure lines, and summarises the files changed in
 * the turn. `passed` is true only when a real child process exited with code 0; a timeout,
 * missing command, cancellation or any other exit code is never reported as a pass.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { shellEnvironment } from './safe-env.mjs';
import { prepareSandbox, sandboxableScript, SANDBOX_UNSUPPORTED } from './own-sandbox.mjs';
import { watchProcess } from './own-process.mjs';

/** Next source file to fix after a failed check, derived from the failing line's import. */
export function nextFailingSourceHint(workspace, output) {
  if (!workspace) return '';
  try {
    const text = String(output ?? '').replace(/\\/g, '/');
    const failingTest = /test\/[A-Za-z0-9_./-]+\.test\.[cm]?[jt]sx?/.exec(text)?.[0];
    if (!failingTest) return '';
    const testPath = join(workspace, ...failingTest.split('/'));
    if (!existsSync(testPath)) return '';
    const source = readFileSync(testPath, 'utf8');
    const root = String(resolve(workspace)).replace(/\\/g, '/');
    const candidates = [];
    const importRe = /\bimport\s+(?:type\s+)?([\s\S]*?)\s+from\s+['"](\.{1,2}\/[^'"]+)['"]/g;
    let match;
    while ((match = importRe.exec(source))) {
      const clause = match[1].trim();
      const spec = match[2];
      const candidate = resolve(workspace, failingTest.split('/').slice(0, -1).join('/'), spec);
      if (!existsSync(candidate)) continue;
      const rel = candidate.replace(/\\/g, '/').slice(root.length + 1);
      if (!rel || rel.startsWith('test/')) continue;
      const bindings = new Set();
      const named = /\{([\s\S]*?)\}/.exec(clause);
      if (named) {
        for (const part of named[1].split(',')) {
          const item = part.trim();
          if (!item) continue;
          const pieces = item.split(/\s+as\s+/).map(piece => piece.trim());
          if (pieces[0]) bindings.add(pieces[0]);
          if (pieces[1]) bindings.add(pieces[1]);
        }
      }
      const namespace = /\*\s+as\s+([A-Za-z_$][\w$]*)/.exec(clause);
      if (namespace) bindings.add(namespace[1]);
      const defaultBinding = clause.replace(/\{[\s\S]*?\}/, '').replace(/\*\s+as\s+[A-Za-z_$][\w$]*/, '').replace(/,/g, '').trim();
      if (/^[A-Za-z_$][\w$]*$/.test(defaultBinding)) bindings.add(defaultBinding);
      candidates.push({ rel, bindings });
    }
    if (!candidates.length) return '';
    const hintFor = rel => `Next failing test: ${failingTest}. Its imported source file is ${rel}. Read only ${rel}, fix its bug with edit, then run the check again. Do not read files you already changed.`;
    const escapedTest = failingTest.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const lineMatch = new RegExp(`Failing line \\(${escapedTest}:(\\d+)\\)`).exec(text)
      ?? new RegExp(`${escapedTest}:(\\d+)`).exec(text);
    const lineText = lineMatch ? (source.split(/\r?\n/)[Number(lineMatch[1]) - 1] ?? '') : '';
    if (lineText) {
      const called = [];
      for (const call of lineText.matchAll(/([A-Za-z_$][\w$]*)\s*(?:\.\s*([A-Za-z_$][\w$]*))?\s*\(/g)) {
        if (call[2]) called.push(call[2]);
        called.push(call[1]);
      }
      const hit = called.map(name => candidates.find(candidate => candidate.bindings.has(name))).find(Boolean);
      if (hit) return hintFor(hit.rel);
    }
    return hintFor(candidates[0].rel);
  } catch { /* hint is optional */ }
  return '';
}

/** Script names read from package.json, in priority order. */
export const PROJECT_CHECK_SCRIPTS = Object.freeze(['check', 'test']);
export const PROJECT_CHECK_FALLBACKS = Object.freeze(['typecheck', 'type-check', 'lint']);
export const PROJECT_CHECK_TIMEOUT_MS = 120_000;
export const FAILURE_LINE_LIMIT = 20;
export const FAILURE_CHARS_LIMIT = 2_000;
const OUTPUT_LIMIT = 64_000;
const DIFF_CHARS_LIMIT = 2_000;
const GIT_TIMEOUT_MS = 10_000;
const DIFF_FILE_LIMIT = 50;
const TRUNCATION_MARKER = '\n[output truncated]';
const FAILURE_PATTERN = /(?:error|fail|assert|expected|actual|not ok|cannot|missing|wrong|invalid|exception|traceback|unable|denied|✖|×)/i;
const ANSI = /\u001b\[[0-9;]*[A-Za-z]/g;

const clip = (value, max) => {
  const text = String(value ?? '');
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};

function readProjectFile(root, name) {
  try { return readFileSync(join(root, name), 'utf8'); } catch { return null; }
}

function packageManager(root) {
  if (existsSync(join(root, 'pnpm-lock.yaml'))) return { name: 'pnpm', run: name => `pnpm run --silent ${name}` };
  if (existsSync(join(root, 'yarn.lock'))) return { name: 'yarn', run: name => `yarn run --silent ${name}` };
  if (existsSync(join(root, 'bun.lock')) || existsSync(join(root, 'bun.lockb'))) {
    return { name: 'bun', run: name => `bun run ${name}` };
  }
  return { name: 'npm', run: name => `npm run --silent ${name}` };
}

function pythonPytestConfigured(root) {
  const ini = readProjectFile(root, 'pytest.ini');
  if (ini != null && ini.trim()) return true;
  const pyproject = readProjectFile(root, 'pyproject.toml');
  if (pyproject != null && /\[tool\.pytest(?:\.ini_options)?\]/.test(pyproject)) return true;
  const setup = readProjectFile(root, 'setup.cfg');
  if (setup != null && /\[tool:pytest\]/.test(setup)) return true;
  return existsSync(join(root, 'tests'))
    && [pyproject, setup, readProjectFile(root, 'setup.py')].some(value => value != null);
}

/** True when tests/ holds standard-library Python test files. */
function hasPythonTestFiles(root) {
  const start = join(root, 'tests');
  if (!existsSync(start)) return false;
  const stack = [start];
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      if (entry.isDirectory()) { stack.push(join(dir, entry.name)); continue; }
      if (entry.isFile() && /^(?:test_.+|.+_test)\.py$/i.test(entry.name)) return true;
    }
  }
  return false;
}

/** Safe non-Node recipes: Go, Rust, Python pytest/unittest and Make, each with a real exit code. */
function discoverNonNodeChecks(root) {
  if (existsSync(join(root, 'go.mod'))) {
    return [{ name: 'test', script: 'go test ./...', command: 'go test ./...' }];
  }
  if (existsSync(join(root, 'Cargo.toml'))) {
    return [{ name: 'test', script: 'cargo test', command: 'cargo test' }];
  }
  if (pythonPytestConfigured(root)) {
    const command = existsSync(join(root, 'uv.lock')) ? 'uv run pytest'
      : existsSync(join(root, 'poetry.lock')) ? 'poetry run pytest'
        : process.platform === 'win32' ? 'python -m pytest' : 'python3 -m pytest';
    return [{ name: 'test', script: command, command }];
  }
  if (hasPythonTestFiles(root)) {
    const python = process.platform === 'win32' ? 'python' : 'python3';
    const command = `${python} -m unittest discover -s tests`;
    return [{ name: 'test', script: command, command }];
  }
  const makefile = readProjectFile(root, 'Makefile');
  if (makefile != null) {
    const target = ['test', 'check'].find(name => new RegExp(`^${name}\\s*:(?!=)`, 'm').test(makefile));
    if (target) return [{ name: target, script: `make ${target}`, command: `make ${target}` }];
  }
  return [];
}

/** Read the project's check and test scripts, with lockfile managers and safe fallbacks. */
export function discoverProjectCheck(workspace) {
  const rawWorkspace = String(workspace ?? '').trim();
  if (!rawWorkspace) {
    return { found: false, checks: [], reason: 'This chat has no folder to check.' };
  }
  let info;
  try { info = statSync(rawWorkspace); } catch { return { found: false, checks: [], reason: 'The chat folder does not exist.' }; }
  if (!info.isDirectory()) return { found: false, checks: [], reason: 'The chat folder is not a folder.' };
  const raw = readProjectFile(rawWorkspace, 'package.json');
  let packageReason = null;
  if (raw != null) {
    let pkg;
    try { pkg = JSON.parse(raw); } catch { return { found: false, checks: [], reason: 'package.json is not valid JSON.' }; }
    const scripts = pkg && typeof pkg === 'object' && pkg.scripts && typeof pkg.scripts === 'object' && !Array.isArray(pkg.scripts)
      ? pkg.scripts : null;
    if (scripts) {
      const manager = packageManager(rawWorkspace);
      const checks = [];
      const seenScripts = new Set();
      const addScripts = names => {
        for (const name of names) {
          const script = scripts[name];
          if (typeof script !== 'string' || !script.trim()) continue;
          const trimmed = script.trim();
          if (seenScripts.has(trimmed)) continue;
          seenScripts.add(trimmed);
          checks.push({ name, script: trimmed, command: manager.run(name), package: true });
        }
      };
      addScripts(PROJECT_CHECK_SCRIPTS);
      if (!checks.length) addScripts(PROJECT_CHECK_FALLBACKS);
      if (checks.length) return { found: true, checks, reason: null };
    }
    packageReason = 'package.json defines no check or test script.';
  }
  const recipeChecks = discoverNonNodeChecks(rawWorkspace);
  if (recipeChecks.length) return { found: true, checks: recipeChecks, reason: null };
  if (packageReason) return { found: false, checks: [], reason: packageReason };
  return { found: false, checks: [], reason: 'No package.json is in the chat folder.' };
}

/** Remove terminal colours and split output into clean lines. */
function cleanLines(output) {
  return String(output ?? '')
    .replace(ANSI, '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map(line => line.replace(/[ \t]+$/g, ''))
    .filter(line => line.trim());
}

/**
 * Keep the useful failure lines from a failed check: lines with error words and a little context
 * around them, capped by line count and characters. Falls back to the first non-empty lines.
 */
export function extractFailureLines(output, { maxLines = FAILURE_LINE_LIMIT, maxChars = FAILURE_CHARS_LIMIT } = {}) {
  const lines = cleanLines(output);
  if (!lines.length) return [];
  const indexes = [];
  for (let i = 0; i < lines.length; i++) {
    if (FAILURE_PATTERN.test(lines[i])) {
      for (let j = Math.max(0, i - 1); j <= Math.min(lines.length - 1, i + 2); j++) indexes.push(j);
    }
  }
  const picked = [];
  const seen = new Set();
  for (const index of (indexes.length ? indexes : lines.map((_, i) => i))) {
    if (seen.has(index)) continue;
    seen.add(index);
    picked.push(lines[index]);
    if (picked.length >= maxLines) break;
  }
  const kept = [];
  let used = 0;
  for (const line of picked) {
    const separator = kept.length ? 1 : 0;
    if (used + separator + line.length > maxChars) {
      if (!kept.length) kept.push(clip(line, maxChars));
      break;
    }
    kept.push(line);
    used += separator + line.length;
  }
  return kept;
}

/** Run one project script inside a disposable OS sandbox and return its real exit code and bounded output. */
function runScript(workspace, check, { platform = process.platform, timeoutMs = PROJECT_CHECK_TIMEOUT_MS, signal = null } = {}) {
  const limit = Number.isFinite(timeoutMs) && timeoutMs > 0 ? Math.trunc(timeoutMs) : PROJECT_CHECK_TIMEOUT_MS;
  return new Promise(resolve => {
    const started = Date.now();
    const base = {
      name: check.name, command: check.command, sandboxed: true,
    };
    if (signal?.aborted) {
      resolve({
        ...base, exitCode: null, passed: false,
        signal: null, error: 'cancelled', timedOut: false, cancelled: true,
        durationMs: 0, failureLines: [], output: '',
      });
      return;
    }
    if (!sandboxableScript(check.script, { packageScript: check.package === true })) {
      resolve({
        ...base, exitCode: null, passed: false, signal: null,
        error: SANDBOX_UNSUPPORTED, timedOut: false, cancelled: false,
        durationMs: Date.now() - started, failureLines: [],
        output: `The check script has no real sandbox on this platform or uses an unsupported ecosystem, so the automatic check did not run it: ${check.script}`,
      });
      return;
    }
    const cleanEnv = shellEnvironment(process.env);
    const prepared = prepareSandbox(workspace, { command: check.script, env: cleanEnv, platform, packageScript: check.package === true });
    if (!prepared.ok) {
      resolve({
        ...base, exitCode: null, passed: false, signal: null,
        error: prepared.error === SANDBOX_UNSUPPORTED ? SANDBOX_UNSUPPORTED : 'sandbox_failed', timedOut: false, cancelled: false,
        durationMs: Date.now() - started, failureLines: [],
        output: `The project check could not start its sandbox: ${prepared.error}`,
      });
      return;
    }
    let child = null;
    let settled = false;
    let spawnFailed = false;
    let output = '';
    let truncated = false;
    let watcher = null;
    const finish = (code, closeSignal = null) => {
      if (settled) return;
      settled = true;
      watcher?.stop();
      prepared.cleanup();
      const exitCode = Number.isInteger(code) ? code : null;
      const cancelled = watcher?.cancelled ?? false;
      const timedOut = watcher?.timedOut ?? false;
      const passed = !spawnFailed && !timedOut && !cancelled && exitCode === 0;
      const mirrorForward = prepared.mirror.replace(/\\/g, '/');
      const workspaceForward = String(workspace).replace(/\\/g, '/');
      let text = output
        .split(prepared.mirror).join(workspace)
        .split(mirrorForward).join(workspaceForward);
      if (prepared.backend) {
        const prefix = workspaceForward.endsWith('/') ? workspaceForward : `${workspaceForward}/`;
        text = text.split('/workspace/').join(prefix);
        const cwdForward = String(prepared.cwd ?? '').split(String.fromCharCode(92)).join('/');
        if (/^[A-Za-z]:\/$/.test(cwdForward)) {
          // Native Windows AppContainer runs from a subst drive root (Q:\\). Map stack frames
          // and error paths back to the real workspace so failure lines stay bounded to it.
          text = text.split(cwdForward).join(prefix);
          text = text.split(cwdForward.slice(0, 2) + String.fromCharCode(92)).join(prefix);
        }
      }
      if (truncated) text = `${text.slice(0, Math.max(0, OUTPUT_LIMIT - TRUNCATION_MARKER.length))}${TRUNCATION_MARKER}`;
      resolve({
        ...base,
        exitCode,
        passed,
        signal: closeSignal ?? null,
        ...(spawnFailed ? { error: 'spawn_failed' } : cancelled ? { error: 'cancelled' } : timedOut ? { error: 'timeout' } : {}),
        timedOut,
        cancelled,
        durationMs: Date.now() - started,
        failureLines: passed ? [] : extractFailureLines(text),
        output: passed ? '' : clip(text, OUTPUT_LIMIT),
      });
    };
    watcher = watchProcess({
      signal,
      timeoutMs: limit,
      platform,
      onAbort: () => finish(null),
      onTimeout: () => finish(null),
    });
    const collect = chunk => {
      if (truncated) return;
      const text = String(chunk);
      const room = OUTPUT_LIMIT - output.length;
      if (text.length > room) {
        output += text.slice(0, Math.max(0, room));
        truncated = true;
      } else output += text;
    };
    try {
      child = spawn(prepared.launch.file, prepared.launch.args, {
        cwd: prepared.cwd,
        env: prepared.env,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        detached: platform !== 'win32',
      });
    } catch {
      spawnFailed = true;
      finish(null);
      return;
    }
    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', collect);
    child.stderr?.on('data', collect);
    child.on('error', () => { spawnFailed = true; finish(null); });
    child.on('close', (code, closeSignal) => finish(code, closeSignal));
    watcher.attach(child);
  });
}

/** Summarise the turn's changed files; add `git diff --stat` when the folder is a git work tree. */
export function summarizeDiff(workspace, changedFiles = []) {
  const byPath = new Map();
  for (const entry of Array.isArray(changedFiles) ? changedFiles : []) {
    const path = typeof entry === 'string' ? entry : (entry?.path ?? entry?.file ?? '');
    if (typeof path !== 'string' || !path.trim()) continue;
    byPath.set(path.replace(/\\/g, '/'), {
      path: path.replace(/\\/g, '/'),
      status: typeof entry === 'object' && entry ? (entry.status ?? 'changed') : 'changed',
      added: typeof entry === 'object' && entry && Number.isFinite(entry.added) ? entry.added : null,
      removed: typeof entry === 'object' && entry && Number.isFinite(entry.removed) ? entry.removed : null,
    });
  }
  const files = [...byPath.values()];
  const totals = files.reduce((sum, file) => ({
    added: sum.added + (file.added ?? 0),
    removed: sum.removed + (file.removed ?? 0),
  }), { added: 0, removed: 0 });
  const parts = files.map(file => {
    const delta = file.added == null && file.removed == null ? '' : `, +${file.added ?? 0} -${file.removed ?? 0}`;
    return `${file.path} (${file.status}${delta})`;
  });
  const summary = files.length
    ? `${files.length} file${files.length === 1 ? '' : 's'} changed: ${parts.join('; ')}`
    : 'No changed files were recorded for this turn.';
  let gitStat = '';
  const rawWorkspace = String(workspace ?? '').trim();
  if (rawWorkspace && files.length) {
    const prepared = spawnSync('git', ['diff', '--no-color', '--stat', '--', ...files.slice(0, DIFF_FILE_LIMIT).map(file => file.path)], {
      cwd: rawWorkspace,
      encoding: 'utf8',
      timeout: GIT_TIMEOUT_MS,
      windowsHide: true,
      env: { ...shellEnvironment(process.env), GIT_TERMINAL_PROMPT: '0' },
    });
    if (!prepared.error && prepared.status === 0) gitStat = clip(String(prepared.stdout ?? '').trim(), DIFF_CHARS_LIMIT);
  }
  return {
    fileCount: files.length,
    added: totals.added,
    removed: totals.removed,
    files,
    summary: clip(summary, DIFF_CHARS_LIMIT),
    ...(gitStat ? { gitStat } : {}),
  };
}

/**
 * Find the first test source line named by a stack frame inside the workspace and return it,
 * so a failed check shows the exact assertion beside the error. Read-only and workspace-bounded.
 */
export function failingSourceLine(output, workspace, { maxChars = 300 } = {}) {
  const root = String(workspace ?? '').trim();
  if (!root) return null;
  let realRoot;
  try { realRoot = resolve(root); } catch { return null; }
  for (const line of cleanLines(output)) {
    const match = /(?:file:\/\/)?([A-Za-z]:[\\/][^:\n]+|\/[^:\n]+):(\d+):(\d+)/.exec(line);
    if (!match) continue;
    let filePath = match[1];
    try { filePath = decodeURIComponent(filePath); } catch { /* keep raw path */ }
    const absolute = resolve(filePath);
    const rel = relative(realRoot, absolute);
    if (!rel || rel.startsWith('..') || isAbsolute(rel) || rel.split(/[\\/]/).includes('node_modules')) continue;
    const lineNumber = Number(match[2]);
    try {
      const text = readFileSync(absolute, 'utf8').replace(/\r\n?/g, '\n').split('\n')[lineNumber - 1];
      const snippet = String(text ?? '').trim();
      if (!snippet) continue;
      return { path: rel.replace(/\\/g, '/'), line: lineNumber, text: clip(snippet, maxChars) };
    } catch { /* keep scanning other frames */ }
  }
  return null;
}

/**
 * Run the project's defined checks after an edit. Never throws: a missing script, spawn error or
 * timeout is reported in the result, and only a real exit code 0 sets `passed: true`.
 */
export async function runProjectVerification({
  workspace,
  changedFiles = [],
  signal = null,
  timeoutMs = PROJECT_CHECK_TIMEOUT_MS,
  platform = process.platform,
} = {}) {
  const discovered = discoverProjectCheck(workspace);
  const diff = summarizeDiff(workspace, changedFiles, { platform });
  if (!discovered.found) {
    return {
      ok: true,
      ran: false,
      passed: null,
      exitCode: null,
      command: null,
      checks: [],
      failureLines: [],
      diff,
      reason: discovered.reason,
      output: `Project checks are on, but no check ran: ${discovered.reason}`,
    };
  }
  const command = discovered.checks.map(check => check.command).join(' && ');
  const checks = [];
  let cancelled = false;
  for (const check of discovered.checks) {
    if (cancelled) break;
    if (signal?.aborted) { cancelled = true; break; }
    const result = await runScript(workspace, check, { platform, timeoutMs, signal });
    if (result.cancelled) { cancelled = true; checks.push(result); break; }
    checks.push(result);
    if (!result.passed) break;
  }
  const failed = checks.find(check => !check.passed) ?? null;
  const passed = !cancelled && checks.length > 0 && checks.every(check => check.passed === true && check.exitCode === 0);
  const exitCode = passed ? 0 : failed?.exitCode ?? null;
  const failureLines = failed?.failureLines ?? [];
  const failingLine = !passed && !cancelled ? failingSourceLine(failed?.output ?? '', workspace) : null;
  const failingLineBlocks = failingLine
    ? [`Failing line (${failingLine.path}:${failingLine.line}):`, failingLine.text]
    : [];
  const diffLines = [`Diff summary: ${diff.summary}`, ...(diff.gitStat ? ['Git diff --stat:', diff.gitStat] : [])];
  let head;
  if (cancelled) {
    head = `Project check cancelled (no exit code): ${command}`;
  } else if (passed) {
    head = `Project check passed (exit code 0): ${command}`;
  } else if (failed?.timedOut) {
    head = `Project check timed out after ${timeoutMs} ms (no exit code): ${command}`;
  } else if (failed?.error) {
    head = `Project check could not run (${failed.error}; no exit code): ${command}`;
  } else {
    head = `Project check failed (exit code ${exitCode ?? 'none'}): ${command}`;
  }
  const output = clip([
    head,
    ...(failureLines.length ? ['Failure lines:', ...failureLines] : []),
    ...failingLineBlocks,
    ...diffLines,
  ].join('\n'), 8_000);
  return {
    ok: true,
    ran: !cancelled && checks.some(check => !['spawn_failed', 'cancelled', 'sandbox_unsupported', 'sandbox_failed'].includes(check.error)),
    passed: passed && !cancelled,
    exitCode,
    command,
    checks: checks.map(check => ({
      name: check.name, command: check.command, exitCode: check.exitCode, passed: check.passed,
      sandboxed: check.sandboxed === true,
      timedOut: check.timedOut, cancelled: check.cancelled, durationMs: check.durationMs,
      ...(check.signal ? { signal: check.signal } : {}),
      ...(check.error ? { error: check.error } : {}),
      failureLines: check.failureLines,
    })),
    failureLines,
    diff,
    ...(cancelled ? { cancelled: true } : {}),
    ...(failed?.error ? { reason: failed.output || failed.error } : {}),
    output,
  };
}
