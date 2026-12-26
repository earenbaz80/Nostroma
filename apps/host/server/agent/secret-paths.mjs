/**
 * Secret file paths and secret value redaction shared by the own loop, the gate and the file tools.
 *
 * A secret file (an environment file, a private key, a credentials store, an SSH/AWS/cloud folder)
 * is refused in every mode, by the file tools, the shell tool and the gate. The checks are
 * fail-closed: a path that looks like a secret is refused even when it does not exist, so the
 * assistant cannot probe for it either. Public examples (.env.example, *.pub) stay allowed.
 * Redaction removes common secret value shapes from tool output, cards and logs.
 */

const SECRET_DIRS = new Set(['.ssh', '.aws', '.gnupg', '.kube', '.azure', '.docker']);
const SECRET_NAMES = new Set([
  '.npmrc', '.pypirc', '.netrc', '.git-credentials', '.htpasswd', '.envrc', '.secrets',
  'authorized_keys', 'credentials', 'credentials.json', 'secrets.json', 'secrets.yml', 'secrets.yaml',
  'service-account.json', '.dockercfg',
]);
const SECRET_EXTENSIONS = ['.pem', '.key', '.p12', '.pfx', '.jks', '.keystore', '.kdbx', '.ppk'];
const ENV_EXAMPLES = new Set(['.env.example', '.env.sample', '.env.template', '.env.dist', '.env.defaults']);
const PRIVATE_KEY_NAME = /^(?:id_(?:rsa|dsa|ecdsa|ed25519)|ssh_host_[a-z0-9]+_key)(?:\.[^.]+)?$/i;

/**
 * Why a path is a secret file, or null when it is not. Works on relative and absolute paths,
 * with either slash, so it can check a file tool argument, a resolved relative path or a shell token.
 * @param {unknown} value
 * @returns {string|null}
 */
export function secretPathReason(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  const parts = raw.split(/[\\/]+/).filter(Boolean);
  if (!parts.length) return null;
  for (const part of parts) {
    const lower = part.toLowerCase().replace(/[ .]+$/g, '');
    if (SECRET_DIRS.has(lower)) return `it is inside a credentials folder (${part})`;
  }
  const base = (parts.at(-1) ?? '').toLowerCase().replace(/[ .]+$/g, '');
  if (!base) return null;
  if (ENV_EXAMPLES.has(base)) return null;
  if (base === '.env' || base.startsWith('.env.')) return `"${base}" is an environment secret file`;
  if (SECRET_NAMES.has(base)) return `"${base}" is a credentials file`;
  if (PRIVATE_KEY_NAME.test(base) && !base.endsWith('.pub')) return `"${base}" is a private key`;
  for (const ext of SECRET_EXTENSIONS) {
    if (base.endsWith(ext)) return `"${base}" is a key or certificate store file`;
  }
  if (/^service[-_]?account.*\.json$/.test(base)) return `"${base}" is a service-account credentials file`;
  if (/^secrets?\.(?:json|ya?ml|toml|ini)$/.test(base)) return `"${base}" is a secrets file`;
  return null;
}

/** True when a path or token names a secret file. */
export function isSecretPath(value) {
  return secretPathReason(value) !== null;
}

/**
 * Why a shell command refers to a secret file, or null when it does not. The command is split into
 * tokens (whitespace, quotes and shell punctuation), so `cat .env`, `Get-Content .ssh/id_rsa`,
 * `--file=.env.local` and `$HOME/.aws/credentials` are all refused. `process.env` and `.env.example`
 * are not secret references.
 * @param {unknown} command
 * @returns {string|null}
 */
function secretFromTokens(text) {
  for (const chunk of text.split(/[\s"'`=;,|&<>(){}[\]]+/)) {
    const token = chunk.replace(/^-+/, '').replace(/[.:]+$/g, '');
    if (!token || token.length < 3) continue;
    if (/^process\.env$/i.test(token)) continue;
    const reason = secretPathReason(token);
    if (reason) return reason;
  }
  return null;
}

/** Join adjacent quoted literals joined with shell concatenation (`'.e'+'nv'`) and unescape backticks. */
function joinedShellText(text) {
  let out = text;
  for (let i = 0; i < 4; i += 1) {
    const next = out
      .replace(/(['"`])\s*\+\s*(['"`])/g, '')
      .replace(/`([\s\S])/g, '$1');
    if (next === out) break;
    out = next;
  }
  return out;
}

export function secretShellReference(command) {
  const text = String(command ?? '');
  if (!text.trim()) return null;
  const direct = secretFromTokens(text);
  if (direct) return direct;
  // A constructed path such as Get-Content ('.e'+'nv') is the same secret reference.
  const joined = joinedShellText(text);
  return joined === text ? null : secretFromTokens(joined);
}

const SECRET_VALUE_PATTERNS = [
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g, '[redacted private key]'],
  [/\b(?:sk|rk)-[A-Za-z0-9_-]{16,}\b/g, '[redacted key]'],
  [/\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, '[redacted token]'],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, '[redacted token]'],
  [/\bAKIA[0-9A-Z]{16}\b/g, '[redacted key]'],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g, '[redacted token]'],
  [/\bAIza[0-9A-Za-z_-]{30,}\b/g, '[redacted key]'],
  [/\b(Bearer)\s+[A-Za-z0-9._~+/-]{16,}=*/g, '$1 [redacted]'],
];

/** Remove common secret value shapes from text bound for a log, a card or a trace. */
export function redactSecretPatterns(text) {
  let out = String(text ?? '');
  for (const [pattern, replacement] of SECRET_VALUE_PATTERNS) out = out.replace(pattern, replacement);
  return out;
}
