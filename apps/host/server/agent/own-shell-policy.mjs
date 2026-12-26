/**
 * Workspace shell policy for the own agent loop.
 *
 * The shell tool itself is a low-level primitive: it runs a command in the chat folder with a
 * clean environment. The own loop adds this policy before any model-issued shell call so the
 * command boundary belongs to the workspace:
 *   - canonical project checks are allowed when the check harness was not written or edited in
 *     this turn (no changed package.json, test files, check config or script target);
 *   - a direct script inside the workspace (node/python on a relative file) is allowed only when
 *     the file was not written or edited in this turn;
 *   - read-only look commands are allowed only when every path operand stays in the workspace;
 *   - every other command is denied.
 * Secret references are refused before the command grammar is considered. This boundary blocks
 * the model from executing code it authored in the turn; it is syntactic and portable, and it
 * fails closed.
 */
import { readFileSync, realpathSync } from 'node:fs';
import { basename, isAbsolute, relative, resolve, sep } from 'node:path';
import { isReadOnlyShell } from './gate-policy.mjs';
import { classifyVerificationCommand } from './own-verification-evidence.mjs';
import { secretShellReference } from './secret-paths.mjs';

const DOC_SCRIPT = /\.(?:[cm]?js)$/i;
const PY_SCRIPT = /\.py$/i;
const URL_TOKEN = /^[a-z][a-z0-9+.-]*:\/\//i;
const TEST_DIR = /(^|\/)(?:tests?|__tests__|specs?)(\/|$)/i;
const TEST_FILE = /(^|\/)(?:test_[^/]+|test-[^/]+\.[cm]?js|test\.[cm]?js|[^/]+[-_]test\.[cm]?js|[^/]+\.(?:test|spec)\.[cm]?[jt]sx?|conftest\.py|[^/]+_test\.(?:py|go|rs|rb)|[^/]+\.(?:test|spec)\.(?:py|rb|php))$/i;
const HARNESS_CONFIG_FILES = new Set([
  'package.json', 'makefile', 'gnumakefile', 'pyproject.toml', 'pytest.ini', 'tox.ini',
  'setup.cfg', 'cargo.toml', 'go.mod', 'pom.xml', 'build.gradle', 'build.gradle.kts',
  'composer.json', 'tsconfig.json', 'jsconfig.json', 'conftest.py',
]);
const HARNESS_CONFIG_PATTERN = /^(?:jest\.config\.[^/]+|vitest\.config\.[^/]+|playwright\.config\.[^/]+|babel\.config\.[^/]+|\.mocharc(?:\.[^/]+)?|requirements[^/]*\.txt)$/i;

export const SHELL_WORKSPACE_REFUSAL = 'The shell in this agent is limited to the workspace: only a project check with an unchanged check harness, an existing script inside this folder that this turn did not write or edit, or a read-only look command with paths inside the folder may run. Use the file tools, or run the command yourself.';

/** Refusal when the model tries to run a script or check harness it wrote or edited in this turn. */
export const MODEL_CODE_REFUSAL = 'The shell will not execute code this turn wrote or edited. Use the project check only with an unchanged harness, or ask the user to run the check.';

function within(root, full) {
  const rel = relative(root, full);
  if (rel === '') return true;
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !rel.startsWith('../') && !isAbsolute(rel);
}

function isInside(workspace, target) {
  const root = resolve(workspace);
  const full = resolve(root, target);
  if (!within(root, full)) return false;
  // A link inside the folder might point outside it: judge the real path when it exists.
  try {
    const realRoot = realpathSync(root);
    const realFull = realpathSync(full);
    return within(realRoot, realFull);
  } catch { return true; }
}

/** A case-insensitive full path key on Windows, so a touched file cannot be renamed by case alone. */
function pathKey(workspace, value) {
  const root = resolve(workspace);
  let full = resolve(root, String(value ?? ''));
  try { full = realpathSync(full); } catch { /* keep the resolved path for a missing file */ }
  return process.platform === 'win32' ? full.toLowerCase() : full;
}

function touchedKeys(workspace, touchedPaths) {
  const values = touchedPaths instanceof Set ? [...touchedPaths] : Array.isArray(touchedPaths) ? touchedPaths : [];
  const keys = new Set();
  for (const value of values) {
    const raw = String(value ?? '').trim();
    if (raw) keys.add(pathKey(workspace, raw));
  }
  return keys;
}

function touchedRelative(workspace, keys) {
  const rootKey = pathKey(workspace, '.');
  const list = [];
  for (const key of keys) {
    const rel = relative(rootKey, key);
    if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) continue;
    list.push(rel.split(sep).join('/').toLowerCase());
  }
  return list;
}

/** A touched path that belongs to the project's check harness (tests, check config or package.json). */
function touchedHarness(workspace, keys) {
  for (const rel of touchedRelative(workspace, keys)) {
    const base = basename(rel);
    if (HARNESS_CONFIG_FILES.has(base) || HARNESS_CONFIG_PATTERN.test(rel) || TEST_DIR.test(rel) || TEST_FILE.test(rel)) return rel;
  }
  return null;
}

/** A touched path named by a package script, such as the file behind `npm test`. */
function touchedPackageScriptTarget(workspace, keys) {
  if (!keys.size) return null;
  let pkg;
  try { pkg = JSON.parse(readFileSync(resolve(workspace, 'package.json'), 'utf8')); } catch { return null; }
  const scripts = pkg?.scripts;
  if (!scripts || typeof scripts !== 'object') return null;
  for (const value of Object.values(scripts)) {
    if (typeof value !== 'string') continue;
    for (const raw of value.split(/[\s"'`;|&()]+/)) {
      const token = raw.replace(/^[^\w./\\-]+|[^\w./\\-]+$/g, '');
      if (!token || token.startsWith('-') || URL_TOKEN.test(token)) continue;
      if (!/[./\\]/.test(token) && !/\.[a-z0-9]+$/i.test(token)) continue;
      if (keys.has(pathKey(workspace, token))) return token;
    }
  }
  return null;
}

function commandTouchedToken(command, workspace, keys) {
  for (const raw of command.trim().split(/\s+/)) {
    let token = raw;
    if (token.startsWith('-')) {
      const eq = token.indexOf('=');
      if (eq > 0) token = token.slice(eq + 1);
      else continue;
    }
    if (!token || URL_TOKEN.test(token)) continue;
    if (keys.has(pathKey(workspace, token))) return token;
  }
  return null;
}

/** Why a canonical project check cannot run this turn, or null when its harness is unchanged. */
function canonicalCheckBlocked(command, workspace, keys) {
  if (!keys.size) return null;
  const token = commandTouchedToken(command, workspace, keys);
  if (token) return `"${token}" was written or edited in this turn`;
  const harness = touchedHarness(workspace, keys);
  if (harness) return `"${harness}" is part of the project check harness and was written or edited in this turn`;
  const target = touchedPackageScriptTarget(workspace, keys);
  if (target) return `"${target}" is run by a project script and was written or edited in this turn`;
  return null;
}

/** Split a shell line into words and separators, keeping quoted chunks whole. */
function shellTokens(command) {
  const tokens = [];
  const re = /"((?:[^"\\]|\\.)*)"|'([^']*)'|([^\s]+)/g;
  let m;
  while ((m = re.exec(command))) {
    const token = m[1] ?? m[2] ?? m[3] ?? '';
    if (!token) continue;
    if (/^[|&;<>]+$/.test(token)) { tokens.push({ separator: true }); continue; }
    tokens.push({ token });
  }
  return tokens;
}

/** Why a path operand is outside the workspace, or null when it stays inside. */
function pathEscapeReason(workspace, rawToken) {
  let token = String(rawToken ?? '').trim();
  if (!token) return null;
  const eq = token.indexOf('=');
  if (eq > 0) token = token.slice(eq + 1);
  if (!token || token.startsWith('-')) return null;
  if (URL_TOKEN.test(token)) return null;
  if (/^[~$%`]/.test(token) || /[$`]/.test(token)) return 'it uses a home, environment or expanded path';
  // Command names and ordinary words resolve inside the workspace; path-like tokens that leave it are refused.
  if (!isInside(workspace, token)) return `"${token}" is outside the chat folder`;
  // A Windows drive-relative path ("D:file") can leave the workspace on another drive.
  if (process.platform === 'win32' && /^[a-zA-Z]:(?:[^\\/]|$)/.test(token)) return `"${token}" uses another drive`;
  return null;
}

/** Node's test runner runs a written test file only inside the permission sandbox. */
function nodeTestDecision(command, workspace) {
  const raw = command.trim();
  if (/[|&;<>`$(){}[\]"'\r\n]/.test(raw)) return null;
  const parts = raw.split(/\s+/);
  if (parts.length < 2) return null;
  const bin = parts[0].toLowerCase().replace(/\.(?:exe|cmd|bat)$/, '');
  const args = parts.slice(1);
  if (bin !== 'node' || args[0] !== '--test') return null;
  for (const token of args.slice(1)) {
    // The exception is exactly `node --test` plus test file paths inside the workspace.
    // Extra Node flags such as --allow-fs-read, --allow-net or --allow-child-process could
    // widen the permission sandbox, so they are refused here.
    if (token.startsWith('-')) return { reason: SHELL_WORKSPACE_REFUSAL };
    if (pathEscapeReason(workspace, token)) return { reason: SHELL_WORKSPACE_REFUSAL };
  }
  // The mirror has no secrets, the real workspace and the network are denied, and child
  // processes are blocked, so a new test cannot escape even when the service call fails.
  return { allowed: true };
}

/**
 * Decide whether a direct script run (`node test/stats.test.mjs`) may run.
 * Returns null when the command is not a simple direct script run, `{ allowed: true }` when it
 * may run, or `{ reason }` when it is refused.
 */
function directScriptDecision(command, workspace, keys) {
  // workspaceShellPolicy already tried nodeTestDecision before this call.
  const raw = command.trim();
  if (/[|&;<>`$(){}[\]"'\r\n]/.test(raw)) return null;
  const parts = raw.split(/\s+/);
  if (parts.length < 2) return null;
  const bin = parts[0].toLowerCase().replace(/\.(?:exe|cmd|bat)$/, '');
  const script = parts[1];
  if (script.startsWith('-')) return null;
  if (bin === 'node') { if (!DOC_SCRIPT.test(script)) return null; }
  else if (['python', 'python3', 'py'].includes(bin)) { if (!PY_SCRIPT.test(script)) return null; }
  else return null;
  if (!isInside(workspace, script) || /^[~$%`]/.test(script)) return { reason: SHELL_WORKSPACE_REFUSAL };
  for (const arg of parts.slice(2)) {
    if (pathEscapeReason(workspace, arg)) return { reason: SHELL_WORKSPACE_REFUSAL };
  }
  if (keys.has(pathKey(workspace, script))) return { reason: MODEL_CODE_REFUSAL };
  return { allowed: true };
}

/**
 * Decide whether a model-issued shell call may run under the workspace policy.
 * Returns null when allowed, or `{ reason }` when refused. Unknown tools return null.
 * @param {{ name?: string, args?: object, arguments?: object }} call
 * @param {string|null|undefined} workspace
 * @param {{ touchedPaths?: Iterable<string> }} [context]
 * @returns {{reason: string}|null}
 */
export function workspaceShellPolicy(call, workspace, context = {}) {
  const name = String(call?.name ?? '');
  if (!['bash', 'pwsh', 'powershell', 'shell'].includes(name)) return null;
  const args = call?.args ?? call?.arguments ?? call?.prepared?.args ?? {};
  const command = String(args?.command ?? '');
  const secret = secretShellReference(command);
  if (secret) return { reason: `The command refers to a secret file (${secret}) and was not run. Secret files cannot be used by the assistant.` };
  if (!command.trim()) return null;
  const root = String(workspace ?? '').trim();
  if (!root) return { reason: 'This chat has no folder, so shell commands are not available.' };
  const keys = touchedKeys(root, context?.touchedPaths);
  const nodeTest = nodeTestDecision(command, root);
  if (nodeTest) return nodeTest.allowed ? null : nodeTest;
  if (classifyVerificationCommand(command)) {
    const blocked = canonicalCheckBlocked(command, root, keys);
    if (blocked) return { reason: `${MODEL_CODE_REFUSAL} The project check was not run: ${blocked}.` };
    return null;
  }
  const direct = directScriptDecision(command, root, keys);
  if (direct) return direct.allowed ? null : direct;
  if (isReadOnlyShell(command)) {
    for (const item of shellTokens(command)) {
      if (item.separator) return { reason: SHELL_WORKSPACE_REFUSAL };
      const escape = pathEscapeReason(root, item.token);
      if (escape) return { reason: `The shell command is limited to the chat folder: ${escape}. Nothing ran.` };
    }
    return null;
  }
  return { reason: SHELL_WORKSPACE_REFUSAL };
}
