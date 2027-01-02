/**
 * Nono's diagnosis with context: when a reply fails again, Nono looks at the
 * project's own chats, the last check run and the local web lookup log to say
 * "this happened before, the cause was X, what worked was Y", naming where every
 * part came from.
 *
 * Everything here is pure and local: no request leaves the window, and no source
 * is invented. A failure is matched by a short public signature (error name and
 * a few ordinary words), never by private text alone; a failure with no such
 * words left gets no diagnosis, so the plain failure cue stays as it was.
 */
import type { ProjectMemory } from './nono-memory';

export type DiagnosisSource =
  | { kind: 'history'; count: number; chat?: string }
  | { kind: 'checks'; command: string; ok: boolean; at: number }
  | { kind: 'web'; query: string };

/* What worked after the same failure: a passing check run, or a later reply that finished cleanly. */
export type DiagnosisSolution = { kind: 'checks'; command: string } | { kind: 'reply' };

export type Diagnosis = {
  signature: string;
  seenBefore: number;
  cause: string;
  solution: DiagnosisSolution | null;
  sources: DiagnosisSource[];
  /* A web lookup is still possible through the lookup offer; no web source exists yet. */
  webPossible: boolean;
};

type DiagnosisTool = { name?: string; scope?: string; target?: string; state?: string; result?: string };
type DiagnosisMessage = {
  id?: string;
  role?: string;
  at?: string;
  streaming?: boolean;
  error?: string;
  errorDetail?: string;
  tools?: DiagnosisTool[];
};
export type DiagnosisSession = { id?: string; title?: string; workspace?: string; messages?: DiagnosisMessage[] };
export type DiagnosisWorkspace = { path?: string; aliases?: string[] };
export type DiagnosisCheckRun = { command: string; ok: boolean; at: number; root?: string };
export type DiagnosisWebLogEntry = { at: number; kind: string; query: string; used: boolean };

export type DiagnosisInput = {
  /* What failed now: the engine's error sentence for the failed reply. */
  failure?: string | null;
  /* When the failed reply was written; 'now' when the caller has no time. */
  at?: number;
  sessions?: DiagnosisSession[] | null;
  workspace?: DiagnosisWorkspace | null;
  memory?: ProjectMemory | null;
  checkRun?: DiagnosisCheckRun | null;
  /* The project folder the check run belongs to, when the chat has one. */
  checkRoot?: string | null;
  webLog?: DiagnosisWebLogEntry[] | null;
  webLookupOn?: boolean;
};

const CAUSE_MAX = 200;
const CHAT_MAX = 80;
const SIGNATURE_WORDS = 4;

const STOP = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'these', 'those', 'was', 'were', 'are', 'not', 'but',
  'you', 'your', 'his', 'her', 'its', 'their', 'our', 'have', 'has', 'had', 'can', 'could', 'should', 'would',
  'will', 'may', 'might', 'into', 'onto', 'over', 'under', 'after', 'before', 'while', 'when', 'where', 'why',
  'how', 'what', 'which', 'who', 'did', 'does', 'done', 'been', 'being',
  'error', 'errors', 'failed', 'failing', 'failure', 'fail', 'exc', 'exception', 'step', 'exit', 'code',
]);

const fold = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const short = (value: unknown, max: number) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max).trim();

const ERROR_NAME = /\b([A-Z][A-Za-z]*(?:Error|Exception)|[A-Z]{2,}[A-Z0-9_]*\d*[A-Z0-9_]*)\b/;
const WORD = /^[a-z][a-z0-9-]*$/;

/**
 * The public signature of a failure: its error name, when it has one, and the
 * first few ordinary words. Code blocks, inline code, links, addresses, paths,
 * quoted words, identifiers with underscores or camelCase and numbers are
 * dropped before any word can be used, so the signature names the kind of
 * failure and never carries private code. Returns an empty string when nothing
 * public is left; such a failure is never matched against anything.
 */
export function failureSignature(raw: string): string {
  const text = String(raw ?? '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`\n]*`/g, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\b(?:https?|ftp|file):\/\/\S+/gi, ' ')
    .replace(/\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/g, ' ')
    .replace(/(?:[A-Za-z]:)?(?:[\\/][^\s"'`]+)+/g, ' ');
  const firstLine = text.split(/\r?\n/).find((line) => line.trim()) ?? '';
  const name = ERROR_NAME.exec(firstLine)?.[1] ?? '';
  const words: string[] = [];
  if (name) words.push(fold(name));
  for (const piece of firstLine.replace(ERROR_NAME, ' ').split(/\s+/)) {
    if (/["'`]/.test(piece)) continue;
    const token = piece.replace(/^[("'[{]+|[)"'\]}.,;:!?]+$/g, '');
    if (token.length < 3 || token.length > 24) continue;
    if (/[^A-Za-z\u00c0-\u024f-]/.test(token)) continue; // numbers, paths, assignments, brackets
    if (/[a-z\u00e0-\u00f6\u00f8-\u00ff][A-Z]/.test(token)) continue; // camelCase identifier
    const word = fold(token);
    if (!WORD.test(word) || STOP.has(word) || words.includes(word)) continue;
    words.push(word);
    if (words.length >= SIGNATURE_WORDS + (name ? 1 : 0)) break;
  }
  return words.slice(0, SIGNATURE_WORDS + 1).join(' ');
}

/**
 * Whether two signatures name the same kind of failure: the same signature, two
 * or more shared words, or a one-word signature whose word the other one has.
 * Two failures with no shared public word are different failures.
 */
export function sameFailure(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  const left = a.split(' ');
  const right = new Set(b.split(' '));
  const shared = left.filter((word) => right.has(word));
  if (!shared.length) return false;
  return shared.length >= 2 || Math.min(left.length, right.size) === 1;
}

const sameFolder = (a?: string | null, b?: string | null) => {
  if (!a || !b) return true;
  const norm = (value: string) => value.replace(/[\\/]+$/, '').replace(/\\/g, '/').toLowerCase();
  return norm(a) === norm(b);
};

const failureOf = (message: DiagnosisMessage): { text: string; cause: string; tool?: DiagnosisTool } | null => {
  if (message.role !== 'assistant' || message.streaming) return null;
  const tools = Array.isArray(message.tools) ? message.tools : [];
  const failedTool = tools.find((tool) => tool && tool.state === 'error');
  const error = short(message.error, CAUSE_MAX);
  if (!error && !failedTool) return null;
  const text = error || `The step ${failedTool?.name || 'tool'} failed`;
  const cause = short(message.errorDetail, CAUSE_MAX) || short(failedTool?.result, CAUSE_MAX);
  return { text, cause, ...(failedTool ? { tool: failedTool } : {}) };
};

/**
 * The diagnosis for a failure that happened now, or null when this project has
 * no earlier failure of the same kind. Sources only name what was really read:
 * the project's earlier chats and how many matched, the last check run for the
 * folder, and used web lookups whose query names the same failure. A solution is
 * reported only when a check passed after an earlier match or a later reply
 * finished cleanly after it; otherwise it is null and the bubble says so.
 */
export function diagnoseFailure(input: DiagnosisInput): Diagnosis | null {
  const signature = failureSignature(String(input.failure ?? ''));
  if (!signature) return null;
  const at = Number.isFinite(input.at) && (input.at as number) > 0 ? (input.at as number) : Date.now();
  const path = input.workspace?.path;
  const aliases = Array.isArray(input.workspace?.aliases) ? input.workspace!.aliases! : [];
  const sessions = (input.sessions ?? []).filter((session) => {
    if (!session) return false;
    if (!path) return !session.workspace;
    return session.workspace === path || aliases.includes(session.workspace ?? '');
  });

  const matches: { at: number; cause: string; title?: string }[] = [];
  for (const session of sessions) {
    for (const message of session.messages ?? []) {
      if (!message) continue;
      const parsed = Date.parse(message.at ?? '');
      const when = Number.isFinite(parsed) ? parsed : at;
      const failure = failureOf(message);
      if (!failure || when >= at) continue;
      if (sameFailure(failureSignature(failure.text), signature)) {
        matches.push({ at: when, cause: failure.cause, ...(session.title ? { title: short(session.title, CHAT_MAX) } : {}) });
      }
    }
  }
  /* A reply that finished cleanly after the last earlier match, and before this failure, is a solution. */
  const latestBeforeMemory = matches.length ? Math.max(...matches.map((match) => match.at)) : -1;
  const cleanAfterMatch = matches.length > 0 && sessions.some((session) => (session.messages ?? []).some((message) => {
    if (!message || message.role !== 'assistant' || message.streaming || failureOf(message)) return false;
    const parsed = Date.parse(message.at ?? '');
    return Number.isFinite(parsed) && parsed > latestBeforeMemory && parsed < at;
  }));
  let latestMatchAt = latestBeforeMemory;

  /* The stored last failure counts when it is not one of the chats read above. */
  const memoryFailure = input.memory?.lastFailure;
  const memoryMatches = !!memoryFailure && Number.isFinite(memoryFailure.at) && memoryFailure.at < at
    && sameFailure(failureSignature([memoryFailure.summary, memoryFailure.cause ?? ''].join(' ')), signature);
  if (memoryMatches && !matches.some((match) => Math.abs(match.at - memoryFailure!.at) < 1500)) {
    matches.push({ at: memoryFailure!.at, cause: short(memoryFailure!.cause, CAUSE_MAX) });
    if (memoryFailure!.at > latestMatchAt) latestMatchAt = memoryFailure!.at;
  }

  if (!matches.length) return null;
  matches.sort((a, b) => a.at - b.at);
  const latest = matches[matches.length - 1];
  const cause = latest.cause || short(input.failure, CAUSE_MAX);

  const run = input.checkRun;
  const runApplies = !!run && sameFolder(run.root, input.checkRoot);
  const solution: DiagnosisSolution | null = runApplies && run!.ok && run!.at > latestMatchAt
    ? { kind: 'checks', command: short(run!.command, CAUSE_MAX) }
    : cleanAfterMatch ? { kind: 'reply' } : null;

  const sources: DiagnosisSource[] = [{ kind: 'history', count: matches.length, ...(latest.title ? { chat: latest.title } : {}) }];
  if (runApplies) sources.push({ kind: 'checks', command: short(run!.command, CAUSE_MAX), ok: run!.ok, at: run!.at });
  const webMatch = [...(input.webLog ?? [])].reverse().find((entry) =>
    entry && entry.used === true && typeof entry.query === 'string'
    && sameFailure(failureSignature(entry.query), signature));
  if (webMatch) sources.push({ kind: 'web', query: short(webMatch.query, CAUSE_MAX) });

  return {
    signature,
    seenBefore: matches.length,
    cause,
    solution,
    sources,
    webPossible: !!input.webLookupOn && !webMatch,
  };
}
