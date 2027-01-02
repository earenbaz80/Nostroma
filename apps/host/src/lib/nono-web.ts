/**
 * Nono's web lookup proposal. When the chat asks for something this app cannot
 * answer by itself — an unknown error, a newer version, a how-to or docs question —
 * Nono offers one search. Everything here is local and pure: no request leaves the
 * window until the person clicks the offer and sends the `/research` message.
 *
 * The query is built from public words only. Code blocks, paths, addresses,
 * identifiers and hashes are dropped before a word can reach it, so private code
 * never goes into a search engine, not even inside a proposed query.
 */

export type WebLookupKind = 'error' | 'version' | 'docs';
export type WebLookup = { kind: WebLookupKind; query: string };
export type WebLogEntry = { at: number; kind: WebLookupKind; query: string; used: boolean };
type LogStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;

export const WEB_LOG_KEY = 'nostroma.nono.weblog.v1';
export const WEB_LOG_MAX = 50;
export const WEB_QUERY_MAX_WORDS = 10;
export const WEB_QUERY_MAX_CHARS = 100;

/** Standard error names that are public words, so they stay in a query. */
const ERROR_NAMES = new Set([
  'typeerror', 'referenceerror', 'syntaxerror', 'rangeerror', 'evalerror', 'urierror', 'aggregateerror',
  'keyerror', 'valueerror', 'importerror', 'modulenotfounderror', 'permissionerror', 'filenotfounderror',
  'runtimeerror', 'memoryerror', 'indexerror', 'attributeerror', 'nameerror', 'zerodivisionerror',
  'oserror', 'overflowerror', 'recursionerror', 'timeouterror', 'connectionerror', 'stopiteration',
]);

/** Words that carry no topic: articles, pronouns, question words, and the names of the question itself. */
const STOP = new Set([
  'a', 'an', 'the', 'of', 'to', 'in', 'on', 'at', 'for', 'with', 'and', 'or', 'but', 'is', 'are', 'was', 'were',
  'be', 'been', 'being', 'it', 'its', 'this', 'that', 'these', 'those', 'i', 'im', 'my', 'me', 'we', 'our',
  'you', 'your', 'he', 'she', 'they', 'them', 'his', 'her', 'their', 'how', 'what', 'why', 'when', 'where',
  'which', 'who', 'do', 'does', 'did', 'done', 'can', 'could', 'should', 'would', 'will', 'shall', 'please',
  'help', 'about', 'from', 'as', 'by', 'not', 'no', 'yes', 'so', 'if', 'then', 'than', 'there', 'here', 'have',
  'has', 'had', 'just', 'also', 'very', 'into', 'over', 'out', 'off', 'after', 'before', 'again', 'any', 'some',
  'all', 'one', 'error', 'errors', 'problem', 'unknown', 'failed', 'failing', 'failure',
  'new', 'latest', 'newer', 'update', 'updates', 'updated', 'release', 'releases', 'notes', 'changelog',
  'version', 'versions', 'documentation', 'documentacion', 'docs', 'doc', 'guide', 'manual', 'reference',
  'referencia', 'guia', 'el', 'la', 'los', 'las', 'un', 'una', 'unos', 'unas', 'y', 'o', 'u', 'que', 'en', 'de',
  'por', 'para', 'con',
  'sin', 'se', 'su', 'sus', 'mi', 'mis', 'tu', 'tus', 'es', 'son', 'fue', 'ser', 'esta', 'este', 'esto',
  'cuando', 'donde', 'hay', 'tengo', 'tiene', 'tienen', 'te', 'le', 'les', 'lo', 'al', 'del', 'ya', 'pero',
  'mas', 'muy', 'si', 'hola', 'favor', 'ayuda', 'sobre', 'entre', 'hasta', 'desde', 'nueva', 'nuevo', 'nuevas',
  'nuevos', 'ultima', 'ultimo', 'actualizacion', 'actualizar', 'novedades', 'version', 'problema', 'errores',
  'uso', 'usar', 'usa', 'hago', 'hacer', 'funciona', 'funcionar', 'configuro', 'configurar',
]);

const fold = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const VERSION_TOKEN = /^v?\d+(?:\.\d+)+$/;
const WORD_TOKEN = /^[a-z\u00c0-\u024f][a-z0-9\u00c0-\u024f+-]*$/i;
const CAMEL_CASE = /[a-z\u00e0-\u00f6\u00f8-\u00ff][A-Z]/;

/**
 * Public words of a text, as the start of a search query. Code fences, inline
 * code, links, addresses, paths, file names, quoted identifiers, names with
 * underscores or camelCase, and hashes are dropped whole: a word that could name
 * something private never reaches the query. Everything is lowercased and
 * unaccented, deduplicated, and capped in words and characters.
 */
export function sanitizeWebQuery(raw: string, limit = WEB_QUERY_MAX_WORDS): string {
  const text = String(raw ?? '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`\n]*`/g, ' ')
    .replace(/<[^>\n]*>/g, ' ')
    .replace(/\b(?:https?|ftp|file):\/\/\S+/gi, ' ')
    .replace(/\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/g, ' ');
  const out: string[] = [];
  for (const piece of text.split(/\s+/)) {
    /* A quoted word is a name, a literal or a citation: never trusted into a query. */
    if (/["'`]/.test(piece)) continue;
    const token = piece.replace(/^["'`(\[{]+|["'`)\]}.,;:!?]+$/g, '');
    if (!token || token.length < 2 || token.length > 24) continue;
    /* Paths, links, addresses, assignments, brackets and quotes: never a query word. */
    if (/[\/\\@:=#<>()[\]{}"'`]/.test(token)) continue;
    if (token.includes('_') || token.includes('--')) continue;
    if (CAMEL_CASE.test(token) && !ERROR_NAMES.has(fold(token))) continue;
    if (/^[0-9a-f]{8,}$/i.test(token)) continue;
    if (/^\d+$/.test(token) && token.length > 4) continue;
    const version = VERSION_TOKEN.test(token);
    if (!version && !WORD_TOKEN.test(token)) continue;
    const word = fold(token);
    if (STOP.has(word) || out.includes(word)) continue;
    out.push(word);
    if (out.length >= limit) break;
  }
  return out.join(' ').slice(0, WEB_QUERY_MAX_CHARS).trim();
}

const VERSION_WORDS = /\b(?:new|newer|latest|update|updates|updated|upgrade|release|changelog|notes|version|nueva|nuevo|nuevas|nuevos|última|ultima|último|ultimo|actualización|actualizacion|actualizar|novedades|versión|version)\b/i;
const ERROR_WORDS = /\b(?:error|errores|exception|excepción|excepcion|traceback|crash|crashed|crashes|fallo|falló|falla|failed|failing|failure|no funciona|unknown|desconocido)\b/i;
const DOCS_WORDS = /\b(?:docs?|documentation|documentación|documentacion|api|reference|referencia|guide|guía|guia|manual|how\s+(?:do|to|can)\s+i|c[oó]mo\s+(?:se\s+)?(?:hago|hacer|uso|usar|funciona)|d[oó]nde\s+est[aá]\s+la\s+documentaci[oó]n)\b/i;

/** Whether a version string is newer than the running one. Unparsable versions never are. */
export function isNewerVersion(found: string, running: string): boolean {
  if (!String(running ?? '').trim() || /dev/i.test(running)) return false;
  const parse = (value: string) => String(value).trim().replace(/^v/i, '').split('.').map(Number);
  const a = parse(found);
  const b = parse(running);
  if (a.some((part) => !Number.isFinite(part)) || b.some((part) => !Number.isFinite(part))) return false;
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const left = a[i] ?? 0;
    const right = b[i] ?? 0;
    if (left !== right) return left > right;
  }
  return false;
}

const withSuffix = (words: string, suffix: string) => {
  const parts = words ? words.split(' ') : [];
  const added = suffix.split(' ').filter((word) => !parts.includes(word));
  return [...parts, ...added].join(' ').slice(0, WEB_QUERY_MAX_CHARS).trim();
};

/**
 * The one lookup Nono may propose for a message and a failed reply, or null.
 * The failure comes first: it is the most concrete unknown. Then a version that
 * is newer than the running one or a question about a new version, then an error
 * named in the message, then a how-to or documentation question. A query with no
 * public word left is never proposed.
 */
export function proposeWebLookup(input: { text?: string | null; failure?: string | null; version?: string | null } = {}): WebLookup | null {
  const said = String(input.text ?? '').trim();
  const broke = String(input.failure ?? '').trim();
  const running = String(input.version ?? '').trim();

  if (broke) {
    const words = sanitizeWebQuery(broke);
    if (words) return { kind: 'error', query: withSuffix(words, 'error') };
  }
  if (!said) return null;

  const versions = said.match(/\bv?\d+\.\d+(?:\.\d+)?\b/g) ?? [];
  const newer = versions.some((found) => isNewerVersion(found, running));
  if (versions.length && (newer || VERSION_WORDS.test(said))) {
    const words = sanitizeWebQuery(said);
    if (words || /nostroma/i.test(said)) return { kind: 'version', query: withSuffix(words || 'nostroma', 'release notes') };
  }
  if (ERROR_WORDS.test(said)) {
    const words = sanitizeWebQuery(said);
    if (words) return { kind: 'error', query: withSuffix(words, 'error') };
  }
  if (DOCS_WORDS.test(said)) {
    const words = sanitizeWebQuery(said);
    if (words) return { kind: 'docs', query: withSuffix(words, 'documentation') };
  }
  return null;
}

/** What the person agreed to, and when. Kept in this browser only; no telemetry leaves the window. */
const defaultStore = (): LogStore => {
  try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
};

export function readWebLog(store: LogStore = defaultStore()): WebLogEntry[] {
  try {
    const value = JSON.parse(store?.getItem(WEB_LOG_KEY) ?? '[]');
    if (!Array.isArray(value)) return [];
    return value
      .filter((one): one is WebLogEntry => !!one && typeof one === 'object'
        && typeof one.query === 'string' && one.query.length > 0 && one.query.length <= WEB_QUERY_MAX_CHARS
        && Number.isFinite(one.at) && (one.kind === 'error' || one.kind === 'version' || one.kind === 'docs'))
      .map((one) => ({ at: one.at, kind: one.kind, query: one.query, used: one.used === true }))
      .slice(-WEB_LOG_MAX);
  } catch { /* Private mode, or a value edited by hand. */ }
  return [];
}

function saveWebLog(entries: WebLogEntry[], store: LogStore): void {
  try { store?.setItem(WEB_LOG_KEY, JSON.stringify(entries.slice(-WEB_LOG_MAX))); } catch { /* Private mode: it still holds in this window. */ }
}

/** Record a proposal once per kind and query, so the same offer is not logged on every click. */
export function addWebLog(entry: { kind: WebLookupKind; query: string; at?: number }, store: LogStore = defaultStore()): WebLogEntry[] {
  const current = readWebLog(store);
  if (current.some((one) => one.kind === entry.kind && one.query === entry.query)) return current;
  const next = [...current, { at: entry.at ?? Date.now(), kind: entry.kind, query: entry.query, used: false }].slice(-WEB_LOG_MAX);
  saveWebLog(next, store);
  return next;
}

/** The person took the offer: the entry says so. */
export function markWebLogUsed(query: string, store: LogStore = defaultStore()): WebLogEntry[] {
  const current = readWebLog(store);
  let changed = false;
  const next = current.map((one) => {
    if (one.query !== query || one.used) return one;
    changed = true;
    return { ...one, used: true };
  });
  if (changed) saveWebLog(next, store);
  return next;
}

/** Forget every lookup: the Clear button and Reset Nono both call this. */
export function clearWebLog(store: LogStore = defaultStore()): void {
  try { store?.removeItem(WEB_LOG_KEY); } catch { /* Private mode: nothing was kept. */ }
}
