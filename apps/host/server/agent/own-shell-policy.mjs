/**
 * Workspace shell policy for the own agent loop.
 *
 * The shell tool itself is a low-level primitive: it runs a command in the chat folder with a
 * clean environment. The own loop adds this policy before any model-issued shell call so the
 * command boundary belongs to the workspace:
 *   - canonical project checks are allowed (they are classified, no shell metacharacters);
 *   - a direct script inside the workspace (node/python on a relative file) is allowed;
 *   - read-only look commands are allowed only when every path operand stays in the workspace;
 *   - every other command is denied.
 * Secret references are refused before the command grammar is considered. This boundary is
 * syntactic and portable: it does not need a kernel sandbox, and it fails closed.
 */
import { realpathSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { isReadOnlyShell } from './gate-policy.mjs';
import { classifyVerificationCommand } from './own-verification-evidence.mjs';
import { secretShellReference } from './secret-paths.mjs';

const DOC_SCRIPT = /\.(?:[cm]?js)$/i;
const PY_SCRIPT = /\.py$/i;
const URL_TOKEN = /^[a-z][a-z0-9+.-]*:\/\//i;

export const SHELL_WORKSPACE_REFUSAL = 'The shell in this agent is limited to the workspace: only a project check, a script inside this folder, or a read-only look command with paths inside the folder may run. Use the file tools, or run the command yourself.';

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

/** A simple direct script run (`node test/stats.test.mjs`) with no shell indirection. */
function directScriptAllowed(command, workspace) {
  const raw = command.trim();
  if (/[|&;<>`$(){}[\]"'\r\n]/.test(raw)) return false;
  const parts = raw.split(/\s+/);
  if (parts.length < 2) return false;
  const bin = parts[0].toLowerCase().replace(/\.(?:exe|cmd|bat)$/, '');
  const script = parts[1];
  if (script.startsWith('-')) return false;
  if (bin === 'node') { if (!DOC_SCRIPT.test(script)) return false; }
  else if (['python', 'python3', 'py'].includes(bin)) { if (!PY_SCRIPT.test(script)) return false; }
  else return false;
  if (!isInside(workspace, script) || /^[~$%`]/.test(script)) return false;
  for (const arg of parts.slice(2)) {
    if (pathEscapeReason(workspace, arg)) return false;
  }
  return true;
}

/**
 * Decide whether a model-issued shell call may run under the workspace policy.
 * Returns null when allowed, or `{ reason }` when refused. Unknown tools return null.
 * @param {{ name?: string, args?: object, arguments?: object }} call
 * @param {string|null|undefined} workspace
 * @returns {{reason: string}|null}
 */
export function workspaceShellPolicy(call, workspace) {
  const name = String(call?.name ?? '');
  if (!['bash', 'pwsh', 'powershell', 'shell'].includes(name)) return null;
  const args = call?.args ?? call?.arguments ?? call?.prepared?.args ?? {};
  const command = String(args?.command ?? '');
  const secret = secretShellReference(command);
  if (secret) return { reason: `The command refers to a secret file (${secret}) and was not run. Secret files cannot be used by the assistant.` };
  if (!command.trim()) return null;
  const root = String(workspace ?? '').trim();
  if (!root) return { reason: 'This chat has no folder, so shell commands are not available.' };
  if (classifyVerificationCommand(command) || directScriptAllowed(command, root)) return null;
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
