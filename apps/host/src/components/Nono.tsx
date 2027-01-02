import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { tr } from '../lib/i18n';
import { answerAgentAsk, getState, useStore, workspaceEntries, workspaceGit, workspaceText } from '../lib/store';
import { sameFolder } from '../lib/paths';
import { useSandboxAlert } from '../lib/sandbox-alerts';
import { clearCheckRun, useCheckRun } from '../lib/check-run';
import { isNonoSilent, isTipMuted, nextSilenceChange, setNonoCue, setNonoPrefs, useNonoPrefs } from '../lib/nono-prefs';
import { useQueue } from '../lib/plan';
import { runningAgents } from '../lib/agents';
import { Icon } from './ui';
import { NonoTwist } from './NonoTwist';
import { playRetroSound, type RetroSound } from '../lib/retro-sound';
import { addWebLog, markWebLogUsed, proposeWebLookup, readWebLog, WEB_LOG_KEY, type WebLookupKind } from '../lib/nono-web';
import { MEMORY_KEY, NONO_MEMORY, pendingMemory, readMemory, recordProjectMemory, memorySnapshot, type MemoryBook, type MemoryNotice } from '../lib/nono-memory';
import { diagnoseFailure, type Diagnosis, type DiagnosisSolution, type DiagnosisSource } from '../lib/nono-diagnosis';
import { api } from '../lib/client';
import { ADVISORY_CACHE_KEY, abandonedWait, advisoryKey, advisoryQuery, checkAdvisories, contextPressure, dependencyVersions, type AbandonedWait, type Advisory, type AdvisoryHit } from '../lib/nono-anticipation';
import { LEDGER_KEY, noticeResting, noticeWeight, readLedger, recordNotice, type NoticeLedger } from '../lib/nono-ledger';

/**
 * Nono, the assistant: two narrow rectangles that say what the app is doing and
 * hand over one tip at a time — and, when a reply failed, two red crosses,
 * squared out of those slits so the two bars can cross each other.
 *
 * Each eye is its own pupil: it travels up, down and to the sides towards what
 * is worth looking at, and drifts to a new corner now and then when nothing is,
 * while the pair leans towards the pointer and towards the conversation while
 * someone types. It shows curiosity, a twisting grid of dots while it thinks, a
 * happy squint, an "oops" or a wink as things happen. The button is the help:
 * each click moves to the next tip. The blink is irregular rather than a
 * metronome: one lid most of the time, a pair now and then, a slow one once in a
 * while, and the wait between them drifting from short to long. It
 * can be dragged off its corner, and the
 * place it is left is remembered. When nothing has been said, answered or
 * touched for a while the lids rest and three z's drift up from the corner, so
 * a quiet screen says why the face is quiet. With motion reduced the eyes stop
 * travelling and the lid blinks as a fade instead of a squash — a face that
 * never blinks reads as broken — and only the person's own Quiet switch stops
 * the blink.
 */
/**
 * One tip and the one thing it can do. The sentence says what to do and the
 * button beside it does it, so a tip is not only read: a tip with no action is
 * advice the person has to carry out by hand.
 */
export type Tip = {
  /* The sentence in English. It never changes with the language, so it is the
     key a hidden tip and its ignored count are stored under: switching to
     Spanish must not bring back a tip the person already put away. */
  key: string;
  text: string;
  action?: CueAction;
  detail?: string;
  /* Why this tip came now, when something in the chat caused it. */
  why?: string;
};

/** One tip: the English sentence keys it, `tr` says it in the person's language. */
const tipFor = (key: string, action?: CueAction, extra: Partial<Tip> = {}): Tip => ({ key, text: tr(key), action, ...extra });

/** The screens beside the chat that carry the same face: each has its own
 *  advice, and the chat's tips stay in the chat. */
export type NonoSurface = 'chat' | 'tasks' | 'models' | 'workbench';

export const tips = (): Tip[] => [
  tipFor('Run a shell block from an answer in the Workbench terminal, instead of copying it.', 'shell'),
  tipFor('An HTML or JavaScript block opens in the sandbox from its Sandbox button.', 'workbench'),
  tipFor('Type /plan to agree on the approach before any file changes.', 'plan'),
  tipFor('Type /goal to start a Mission that keeps working until it is done.', 'goal'),
  tipFor('The console under a preview says why a page is blank.', 'explain'),
  tipFor('Drag the Workbench edge to widen it, or press Home on it to reset.', 'workbench'),
  /* The code moves, beside the interface ones: what a programmer does with an
     answer — quote it, branch it, review it. */
  tipFor('Select part of an answer to quote it in your next message.', 'ask'),
  tipFor('Branch from a message to try another direction and keep this one.', 'jump'),
  tipFor('Run the general audit to check the whole project and fix its errors.', 'audit'),
  tipFor('Drop a file on the message box to attach it.', 'ask'),
  tipFor('Type /research to search the web before the answer.', 'research'),
  tipFor('Type /time-skip to try another way and keep this one.', 'ask'),
  tipFor('Ask for a helper: a subagent works beside this chat.', 'ask'),
];

/** Advice for the screens that are not the chat. It has no button: the screen
 *  itself is the place it talks about, and a tip that jumped elsewhere would
 *  take the person away from what they were reading. */
export const SURFACE_TIPS: Record<Exclude<NonoSurface, 'chat'>, Tip[]> = {
  tasks: [
    tipFor('A scheduled task runs while Nostroma’s host is open, even when its chat is closed.'),
    tipFor('A card in Needs attention waits until you deal with it or dismiss it.'),
  ],
  models: [
    tipFor('A model’s context is shared by the chats that use it.'),
    tipFor('The same model can answer several chats at once.'),
  ],
  workbench: [
    tipFor('The Workbench stays open while the chat works, so you can watch the page change.'),
    tipFor('The terminal in the Workbench starts in the project folder.'),
  ],
};

export const surfaceTips = (surface: Exclude<NonoSurface, 'chat'>): Tip[] => SURFACE_TIPS[surface];

/** Every tip the person can meet, the chat's and the other screens': the
 *  settings list uses this so no tip is beyond its switch. */
export const allTips = (): Tip[] => [...tips(), ...Object.values(SURFACE_TIPS).flat()];

/**
 * A tip about what just happened, said ahead of the rotation: the window almost
 * full. A failed step is not one of these: it already has its own cue, with the
 * jump back to it, and a cue is always said before a tip, so a tip about it
 * would never be reached. The caller remembers what was said, so the same
 * situation is said once and the general tips go on where they were.
 */
export function situationalTip(state: { tight: boolean; full?: boolean; messages?: number; busy?: boolean }): Tip | null {
  if (state.full) return tipFor('The context is nearly full. Summarise the older messages.', 'compact', { why: tr('The window is above 90% full.') });
  if (state.tight) return tipFor('The context is almost full. /compact summarises the older messages.', 'compact', { why: tr('The window is above 75% full.') });
  /* A reply still arriving keeps its chat: a new one would take the answer away
     while it is being written. The offer waits for the click after it ends. */
  if (!state.busy && (state.messages ?? 0) >= 40) return tipFor('This chat is long. A new chat starts with a clean context.', 'newchat', { why: tr('This chat has {0} messages.', [state.messages ?? 0]) });
  return null;
}

/**
 * What git says about the project the chat belongs to: the branch and how many
 * files are changed and not committed. Only a repository has these, so a folder
 * that is not one has none.
 */
export type RepoFacts = { branch: string | null; changed: number; /* The changed paths git reported, when it did. */ files?: string[] };

/**
 * What Nono says about the project itself, once the conversation has nothing
 * more urgent: the branch and the work that is not committed yet. The sentence
 * is the reason for the offer beside it, and a clean tree has nothing to say.
 */
export function repoLine(facts: RepoFacts | null): string | null {
  if (!facts || facts.changed <= 0) return null;
  const branch = facts.branch?.trim();
  if (!branch) return facts.changed === 1
    ? tr('One file is changed and not committed. Review it?')
    : tr('{0} files are changed and not committed. Review them?', [facts.changed]);
  return facts.changed === 1
    ? tr('On {0}, one file is changed and not committed. Review it?', [branch])
    : tr('On {0}, {1} files are changed and not committed. Review them?', [branch, facts.changed]);
}

/**
 * The words the offer writes into the message box: a request about the work
 * that is really there, not a tip. It is never sent by Nono — the person reads
 * it, changes it, and sends it when they mean it.
 */
export function reviewPrompt(facts: RepoFacts): string {
  const branch = facts.branch?.trim();
  const files = facts.changed === 1 ? tr('one uncommitted file') : tr('{0} uncommitted files', [facts.changed]);
  /* The names make the request specific, and save a turn spent asking git again.
     Eight is a sentence, not a listing; the count already says how many there are. */
  const named = (facts.files ?? []).filter(Boolean).slice(0, 8).join(', ');
  if (named) {
    return branch
      ? tr('Review the {0} on {1}: {2}. Tell me what changed, anything risky, and the smallest next step. Then wait for my go-ahead before changing anything.', [files, branch, named])
      : tr('Review the {0} in this project: {1}. Tell me what changed, anything risky, and the smallest next step. Then wait for my go-ahead before changing anything.', [files, named]);
  }
  return branch
    ? tr('Review the {0} on {1}. Tell me what changed, anything risky, and the smallest next step. Then wait for my go-ahead before changing anything.', [files, branch])
    : tr('Review the {0} in this project. Tell me what changed, anything risky, and the smallest next step. Then wait for my go-ahead before changing anything.', [files]);
}

/** The step that failed or was refused, and the reply that holds it. */
export type Fault = { messageId: string; state: 'error' | 'denied' };

/**
 * The newest fault in the conversation: the last assistant reply that used a
 * tool decides, and a reply that came after it without one clears it. A message
 * of the person's own is skipped, so writing again does not hide what failed —
 * only a new answer does, which is the only thing that can have fixed it.
 */
export function lastFault(messages: { id: string; role: string; tools?: { state: string }[] }[] | undefined | null): Fault | null {
  for (let i = (messages?.length ?? 0) - 1; i >= 0; i -= 1) {
    const message = messages![i];
    if (message.role !== 'assistant') continue;
    const bad = message.tools?.find((tool) => tool.state === 'error' || tool.state === 'denied');
    return bad ? { messageId: message.id, state: bad.state as Fault['state'] } : null;
  }
  return null;
}

/** What a finished answer left behind: the files it changed and the steps that
 *  failed. The words of the reply are not in it — a summary of them is a second
 *  answer, and the person can read the first one. */
export type Digest = { files: number; failed: number };

export function digestOf(message: { id: string; at: string; role: string; streaming?: boolean; deliverables?: unknown[]; tools?: { state: string }[] } | undefined | null): Digest | null {
  if (!message || message.role !== 'assistant' || message.streaming) return null;
  const files = message.deliverables?.length ?? 0;
  const failed = message.tools?.filter((tool) => tool.state === 'error' || tool.state === 'denied').length ?? 0;
  return files || failed ? { files, failed } : null;
}

/**
 * The one line Nono says when the person comes back to a window that was away:
 * what the answer that finished meanwhile left, never a summary of its words.
 */
export function digestLine(digest: Digest | null): string | null {
  if (!digest) return null;
  const parts: string[] = [];
  if (digest.files) parts.push(digest.files === 1 ? tr('one file changed') : tr('{0} files changed', [digest.files]));
  if (digest.failed) parts.push(digest.failed === 1 ? tr('one step failed') : tr('{0} steps failed', [digest.failed]));
  return parts.length ? tr('While you were away: {0}', [parts.join(' · ')]) : null;
}

/**
 * How many chats other than this one finished an answer while the page was
 * hidden. Reading them all is not the point; knowing there are some is.
 */
export function finishedElsewhere(
  sessions: { id: string; messages: { role: string; at: string; streaming?: boolean }[] }[] | undefined,
  activeId: string | null,
  since: number,
): number {
  return (sessions ?? []).filter((session) => {
    if (session.id === activeId) return false;
    const last = session.messages.at(-1);
    return !!last && last.role === 'assistant' && !last.streaming && Date.parse(last.at) >= since;
  }).length;
}

/** The line for the chats that finished out of sight: none says nothing. */
export function elsewhereDigestLine(count: number): string | null {
  if (!count) return null;
  return count === 1 ? tr('A chat finished while you were away.') : tr('{0} chats finished while you were away.', [count]);
}

/**
 * Whether the chat on screen waits for the person: a proposed card, or a
 * question a helper left. Neither is answered by waiting, so the face says so
 * before anything else and the bubble keeps the turn.
 */
export function waitsHere(
  messages: { tools?: { state: string }[] }[] | undefined,
  asks: { callId: string }[] | undefined,
): boolean {
  const last = messages?.at(-1);
  return !!last?.tools?.some((tool) => tool.state === 'proposed') || (asks?.length ?? 0) > 0;
}

/** A chat that waits for an answer, out of sight: which one, what to call it, and how many there are. */
export type Elsewhere = { id: string; title: string; count: number };

/** The last scan, kept per store snapshot: the three selectors and the count all ask the same question. */
let scan: { sessions: unknown; activeId: string | null; asks: unknown; now: number; value: Elsewhere | null } | null = null;

/**
 * The chat the person is not looking at that waits for an answer, or null. An
 * answer is waited for by a proposed card, and by the questions a helper left:
 * both are things only the person can settle, and neither is visible here. An
 * archived chat is left out — its card is in a conversation the sidebar hides,
 * and a cue that opens one of those teaches the person to ignore the cue. When
 * several wait, the one waiting longest is the one the button opens.
 */
/** A card nobody has touched in this long is left over, not waiting: a run
 *  that old is gone, and counting it would keep the cue up for good. */
export const STALE_WAIT = 24 * 60 * 60 * 1000;

export function waitingElsewhere(
  sessions: { id: string; title?: string; updatedAt?: string | number; archived?: boolean; messages: { tools?: { state: string }[] }[] }[] | undefined,
  activeId: string | null,
  asks?: Record<string, { callId: string }[]> | undefined,
  /* The moment to judge their age by, so a test can place it. */
  now: number = 0,
): Elsewhere | null {
  /* Several selectors ask this on every store change, and during a reply that is
     many times a second: the archive is walked once per snapshot, not once per
     question. A test passes its own moment, which is its own key. */
  if (scan && scan.sessions === sessions && scan.activeId === activeId && scan.asks === asks && scan.now === now) return scan.value;
  const at = now || Date.now();
  const when = (session: { updatedAt?: string | number }) =>
    typeof session.updatedAt === 'number' ? session.updatedAt : Date.parse(session.updatedAt ?? '') || 0;
  const waiting = (sessions ?? []).filter((session) => {
    if (session.id === activeId || session.archived) return false;
    /* No timestamp is no proof of age, so it still counts. */
    if (session.updatedAt !== undefined && at - when(session) > STALE_WAIT) return false;
    const last = session.messages.at(-1);
    return !!last?.tools?.some((tool) => tool.state === 'proposed') || (asks?.[session.id]?.length ?? 0) > 0;
  });
  if (!waiting.length) { scan = { sessions, activeId, asks, now, value: null }; return null; }
  const oldest = waiting.reduce((a, b) => (when(a) <= when(b) ? a : b));
  const value = { id: oldest.id, title: (oldest.title ?? '').trim() || oldest.id, count: waiting.length };
  scan = { sessions, activeId, asks, now, value };
  return value;
}

/** The one question a waiting helper left, when the bubble can answer it in one tap. */
export type SpeechAsk = { callId: string; questionId: string; question: string; options: { label: string }[] };

/**
 * A question the bubble can answer on its own: one question, a few offered
 * choices, nothing typed. Anything else is left to the card, where the whole
 * question and the person's own words have room.
 */
export function answerable(ask: { callId: string; questions: { id: string; question: string; options: { label: string }[] }[] } | undefined): SpeechAsk | null {
  const question = ask?.questions[0];
  if (!ask || ask.questions.length !== 1 || !question || !question.question.trim()) return null;
  if (!question.options.length || question.options.length > 4) return null;
  return { callId: ask.callId, questionId: question.id, question: question.question, options: question.options.map((option) => ({ label: option.label })) };
}

/** The manifests a project's root can carry, as read; which one speaks for it is this function's business. */
export type Manifests = {
  packageJson?: string | null;
  deno?: string | null;
  pyproject?: string | null;
  cargo?: string | null;
  makefile?: string | null;
  justfile?: string | null;
};

const HAS = (text: string | null | undefined, pattern: RegExp) => typeof text === 'string' && pattern.test(text);

/** The name of the first named script in a package.json: what a manager runs. */
function scriptName(pkg: string | null | undefined, names: string[]): string | null {
  if (!pkg) return null;
  try {
    const scripts = JSON.parse(pkg)?.scripts;
    if (!scripts || typeof scripts !== 'object') return null;
    for (const name of names) {
      const value = (scripts as Record<string, unknown>)[name];
      if (typeof value === 'string' && value.trim()) return name;
    }
  } catch { /* A manifest that does not parse says nothing. */ }
  return null;
}

export type PackageManager = 'npm' | 'pnpm' | 'yarn' | 'bun';

/**
 * The manager a project's root names by its lockfile. A script has to run
 * through it: the manager puts the folder's own binaries — tsc, vitest, eslint —
 * on the PATH for that script, and the script's body typed into a shell finds
 * none of them when they live only in node_modules/.bin. With no lockfile, npm
 * is the manager the ecosystem assumes.
 */
export function packageManager(files: Iterable<string>): PackageManager {
  const names = new Set(files);
  if (names.has('pnpm-lock.yaml')) return 'pnpm';
  if (names.has('yarn.lock')) return 'yarn';
  if (names.has('bun.lock') || names.has('bun.lockb')) return 'bun';
  return 'npm';
}

/** The first named task in a deno.json, which is the name to run, not its body. */
function taskName(deno: string | null | undefined, names: string[]): string | null {
  if (!deno) return null;
  try {
    const tasks = JSON.parse(deno)?.tasks;
    if (!tasks || typeof tasks !== 'object') return null;
    for (const name of names) {
      const value = (tasks as Record<string, unknown>)[name];
      if (typeof value === 'string' && value.trim()) return name;
    }
  } catch { /* A manifest that does not parse says nothing. */ }
  return null;
}

/**
 * Whether a check run is older than the files the last answer changed: a green
 * from before the change does not cover it. A reply with no timestamp says
 * nothing about its age, so it does not ask for another run.
 */
export function checksRanBefore(run: { at: number } | null, at: string, files: number): boolean {
  if (!run || files <= 0) return false;
  const when = Date.parse(at || '');
  return Number.isFinite(when) && when > run.at;
}

/** How long a cue the person put off stays off: it comes back by itself. */
export const SNOOZE_MS = 10 * 60 * 1000;

const SNOOZED_KEY = 'nostroma.nono.snoozed.v1';

/** The cues that were put off, by when they may come back. A wait that has
 *  passed is dropped on the next read, so a closed window never holds one. */
export function readSnoozed(store: Pick<Storage, 'getItem'> | null = typeof localStorage === 'undefined' ? null : localStorage): Partial<Record<CueId, number>> {
  try {
    const value = JSON.parse(store?.getItem(SNOOZED_KEY) ?? 'null');
    if (!value || typeof value !== 'object') return {};
    const now = Date.now();
    return Object.fromEntries(Object.entries(value).filter(([, at]) => typeof at === 'number' && at > now)) as Partial<Record<CueId, number>>;
  } catch { /* Private mode, or a value someone edited by hand. */ }
  return {};
}

export function writeSnoozed(state: Partial<Record<CueId, number>>, store: Pick<Storage, 'setItem'> | null = typeof localStorage === 'undefined' ? null : localStorage): void {
  try { store?.setItem(SNOOZED_KEY, JSON.stringify(state)); } catch { /* Private mode: it still holds in this window. */ }
}

/** Whether a cue's wait is still running at `now`. A missing wait is no wait. */
export function heldBack(until: number | undefined, now: number): boolean {
  return (until ?? 0) > now;
}

/**
 * The project's own check command, from whichever manifest it has. The npm
 * scripts come first and run through the project's own manager, so the tools
 * they name resolve; then the others in the order the app names them — pyproject,
 * Cargo, Make, just, and Deno last — each in its own convention, so a Python,
 * Rust, Make-based or Deno project gets an offer instead of none.
 */
export function checkCommand(files: Manifests | string | null, manager: PackageManager = 'npm'): string | null {
  /* A package.json on its own is what the first version took, and the tests
     still hand one over that way. */
  const script = (pkg: string | null | undefined) => {
    const name = scriptName(pkg, ['check', 'test', 'lint']);
    return name ? `${manager} run ${name}` : null;
  };
  if (typeof files === 'string' || files === null) return script(files);
  const npm = script(files.packageJson);
  if (npm) return npm;
  if (HAS(files.pyproject, /^\s*\[tool\.pytest/m)) return 'python -m pytest';
  if (HAS(files.cargo, /^\s*\[package\]/m)) return 'cargo test';
  if (HAS(files.makefile, /^check\s*:/m)) return 'make check';
  if (HAS(files.makefile, /^test\s*:/m)) return 'make test';
  if (HAS(files.justfile, /^check\b[^:]*:/m)) return 'just check';
  if (HAS(files.justfile, /^test\b[^:]*:/m)) return 'just test';
  const task = taskName(files.deno, ['check', 'test']);
  if (task) return `deno task ${task}`;
  return null;
}

/**
 * What Nono has to say about the conversation itself, in the order it matters: a
 * reply that failed, being above the latest reply, a long answer, and a copy that
 * files the answer changed, and a copy that just happened. When none of those is
 * true it falls back to the general tips, so the button never answers with nothing.
 */
export type CueId = 'problem' | 'diagnosis' | 'waiting' | 'other' | 'checks' | 'rerun' | 'tool' | 'model' | 'away' | 'long' | 'finished' | 'console' | 'queued' | 'copied' | 'changes' | 'lookup' | 'unrun' | 'contextfull' | 'advisory' | 'stale';
export type CueAction = 'retry' | 'jump' | 'step' | 'copy' | 'ask' | 'explain' | 'show' | 'review' | 'checks' | 'terminal' | 'chat' | 'answer' | 'checkerror'
  /* A tip writes a command, opens a place or starts the next step, so it does
     not leave the person to carry its advice out by hand. */
  | 'plan' | 'goal' | 'compact' | 'research' | 'send' | 'newchat' | 'workbench' | 'audit' | 'shell'
  /* A failed reply, handed to the chat as the question that explains it. */
  | 'explainfail'
  /* Nono's offer to look something up: writes `/research <query>` into the box. */
  | 'websearch'
  /* Nono's project memory notice: writes the remembered failure into the box as a question. */
  | 'memory'
  /* Nono's diagnosis of a repeated failure: writes the finding and its sources as a question. */
  | 'diagnose';
export type Cue = { id: CueId; action?: CueAction; /* How many files, for the one cue that counts. */ count?: number; /* What the action needs, for the run that is older than the code. */ detail?: string; /* What Nono found about a repeated failure, for the diagnosis cue. */ diagnosis?: Diagnosis };

/** Everything a cue can be drawn from, in one object so it can be kept in one ref. */
export type CueSignals = {
  problem: boolean;
  /* Something waits for the person: an approval or a question. */
  waiting: boolean;
  /* A question in another chat, which this one cannot show. */
  other: boolean;
  /* The checks the person asked to run have ended, and the code says how. */
  checks: boolean;
  /* They passed before the answer on screen changed files, and that green does
     not cover them. */
  rerun?: boolean;
  /* The command that run ran, so the same button runs it again. */
  rerunCommand?: string;
  /* A tool in the last message failed or was refused. The reply itself carried
     on, so its own error says nothing about it. */
  tool: boolean;
  /* The engine is downloading a model, or loading one. */
  model: boolean;
  /* The sandbox under the Workbench's preview logged an error. */
  console: boolean;
  away: boolean;
  long: boolean;
  /* The last answer just ended. */
  finished: boolean;
  /* Files the last answer made or changed. */
  changes: number;
  /* Messages are waiting behind the assistant's answer. */
  queued: boolean;
  copied: boolean;
  /* A web search Nono may propose for the last message or failure. */
  lookup?: { kind: WebLookupKind; query: string } | null;
  /* What this project says about a failure that happened again. */
  diagnosis?: Diagnosis | null;
  /* Anticipation, only with the person's own switch (src/lib/nono-anticipation.ts):
     how full the window is, the check command never run since the change, a
     dependency with a public security notice, and the oldest wait left behind. */
  contextfull?: number | null;
  unrun?: string | null;
  advisory?: AdvisoryHit | null;
  stale?: AbandonedWait | null;
};

/**
 * Every cue the conversation is asking for, in the order one of them is said:
 * a failure, a waiting answer, another chat, the checks, and the rest. The face
 * says one at a time and the bubble counts the others; the order is the same
 * one `cueFor` picks, so the first is never a surprise.
 */
export function liveCues(state: CueSignals): Cue[] {
  /* `cueFor` already knows the order. Ask it again with the cue just taken out,
     so this list can never disagree with the one the face says first. */
  const rest = { ...state };
  const out: Cue[] = [];
  for (let cue = cueFor(rest); cue; cue = cueFor(rest)) {
    out.push(cue);
    switch (cue.id) {
      case 'changes': rest.changes = 0; break;
      case 'rerun': rest.rerun = false; break;
      case 'lookup': rest.lookup = null; break;
      case 'diagnosis': rest.diagnosis = null; break;
      case 'contextfull': rest.contextfull = null; break;
      case 'unrun': rest.unrun = null; break;
      case 'advisory': rest.advisory = null; break;
      case 'stale': rest.stale = null; break;
      default: rest[cue.id] = false;
    }
  }
  return out;
}

export function cueFor(state: CueSignals): Cue | null {
  if (state.problem) return { id: 'problem', action: 'retry' };
  /* The richer failure line goes right after the plain one: a diagnosis only
     exists while the reply is still failed, so the plain retry cue stays first
     and Next walks on to what the history and the checks say. */
  if (state.diagnosis) return { id: 'diagnosis', action: 'diagnose', diagnosis: state.diagnosis };
  /* The card is in the dock above the composer: the cue takes the person to it
     rather than to the end of the transcript, and leaves the focus there. */
  if (state.waiting) return { id: 'waiting', action: 'answer' };
  /* A question in another chat holds a run up there and is invisible here, so it
     comes right after this chat's own: the person is the only one who can free it. */
  if (state.other) return { id: 'other', action: 'chat' };
  /* The outcome of what the person just asked for: it is the answer to their own
     step, so it comes before a step that failed on its own. */
  if (state.checks) return { id: 'checks', action: 'terminal' };
  /* A green older than the change is the person's own step too, and it outranks
     the files that changed it: it is the one that can still be acted on with a
     button. */
  if (state.rerun) return { id: 'rerun', action: 'checks', detail: state.rerunCommand };
  /* A step that failed or was refused is worth saying, but not above a question
     the person has to answer right now. */
  if (state.tool) return { id: 'tool', action: 'step' };
  /* An offer to look something up waits below a failed step: the step is a state
     the person can go to, the lookup is optional advice about the question. It
     carries the exact query so the bubble shows the words before anything is sent. */
  if (state.lookup) return { id: 'lookup', action: 'websearch', detail: state.lookup.query };
  if (state.model) return { id: 'model' };
  /* An error in the sandbox is a fault the person can act on, so it comes before
     being scrolled away from the end: that one can wait for the next scroll. */
  if (state.console) return { id: 'console', action: 'explain' };
  /* A message of theirs is waiting, and that outranks being scrolled away from
     the end: queueing adds to the conversation, so the end moves out from under
     the reader and the away cue would take the turn every time, leaving the
     queue — the one thing they cannot see — unsaid. The scroll position is
     already on screen; the queue is not. */
  if (state.queued) return { id: 'queued', action: 'jump' };
  if (state.away) return { id: 'away', action: 'jump' };
  /* A reply that touched files says so before it says it is long: what changed
     in the code is the thing a programmer came for. */
  if (state.changes > 0) return { id: 'changes', action: 'show', count: state.changes };
  /* Anticipation comes after what the answer did and before a long answer: each
     one has its own button, none of them is about the reply's length, and none
     opens by itself — the person clicks the face to hear it. Checks never run
     since the change come before a context about to fill, because running them
     is the cheaper thing to do first; a dependency notice and a wait left in
     another chat are the least urgent of the four. */
  if (state.unrun) return { id: 'unrun', action: 'checks', detail: state.unrun };
  if (state.contextfull) return { id: 'contextfull', action: 'compact', detail: String(state.contextfull) };
  if (state.advisory) return { id: 'advisory', action: 'websearch', detail: advisoryQuery(state.advisory) };
  if (state.stale) return { id: 'stale', action: 'chat', detail: state.stale.id };
  if (state.long) return { id: 'long', action: 'copy' };
  if (state.finished) return { id: 'finished' };
  if (state.copied) return { id: 'copied', action: 'ask' };
  return null;
}

/* The line each cue says and the one thing it asks for. English is the key of
   every string (src/lib/i18n.ts), so these are written once and translated in
   the catalogue. */
const CUE_TEXT: Record<Exclude<CueId, 'model' | 'other' | 'checks' | 'diagnosis'>, string> = {
  problem: 'That reply failed. Ask again?',
  waiting: 'Nostroma needs your answer',
  tool: 'A step failed or was refused. Go back to it?',
  away: 'You are above the latest reply. Go back to the end?',
  long: 'That answer is long. Copy it?',
  finished: 'Done',
  console: 'The console under a preview says why a page is blank.',
  queued: 'The assistant is still answering',
  copied: 'Copied. Anything else?',
  changes: 'Changed files: {0}.',
  rerun: 'The checks ran before these changes. Run them again?',
  lookup: 'Look this up on the web: {0}',
  unrun: 'Files changed and the checks have not run. Run them?',
  contextfull: 'The context is {0}% full. Summarise the older messages?',
  advisory: 'Security notice for a dependency.',
  stale: 'A question in another chat has waited over a day.',
};

const ACTION_TEXT: Record<CueAction, string> = {
  retry: 'Ask again',
  jump: 'Go to the last message',
  copy: 'Copy',
  ask: 'Write a message',
  explain: 'Sandbox',
  show: 'Show',
  /* The step that went wrong is a place in the reply, not the end of it: the
     chat goes to that line and opens it. */
  step: 'Go to the step',
  review: 'Review changes',
  checks: 'Run the checks',
  terminal: 'Show the output',
  chat: 'Go to that chat',
  /* The card is in the dock above the composer: the cue takes the person there
     and leaves the focus on it, so a keyboard can answer it. */
  answer: 'Answer it',
  /* A failed run can be handed to the chat: what it printed becomes the ask. */
  checkerror: 'Look into it',
  plan: 'Write /plan',
  goal: 'Write /goal',
  compact: 'Write /compact',
  research: 'Write /research',
  send: 'Send it',
  newchat: 'Start a new chat',
  workbench: 'Open the Workbench',
  audit: 'Run the audit',
  shell: 'Open the terminal',
  explainfail: 'Explain it',
  websearch: 'Search the web',
  memory: 'Ask about it',
  diagnose: 'Ask about it',
};

/** How long an answer has to be for the face to let itself down once it has
 *  come: short of a screenful it is an answer, past it the face is sad. */
export const LONG_ANSWER = 1400;

/** The face, in the order it matters. Pure, so the order is testable on its own. */
export type Mood = 'oops' | 'annoyed' | 'waiting' | 'done' | 'thinking' | 'sad' | 'curious' | 'happy' | 'idle';

/**
 * The sound a change of expression makes, when it is one worth hearing. The
 * ambient moods stay quiet: `curious` follows the pointer and the typing,
 * `happy` a hover, and `thinking` a reply that is already saying it; a chirp on
 * every one of those would be noise. The rest are moments: a failed reply, a
 * refused step, a question for the person, an answer that just ended, and a
 * long one that let the face down.
 */
const MOOD_SOUND: Partial<Record<Mood, RetroSound>> = {
  oops: 'error',
  annoyed: 'warn',
  waiting: 'info',
  done: 'success',
  sad: 'stop',
};

/** The sound for a mood, or null when that expression is quiet. */
export function soundForMood(mood: Mood): RetroSound | null {
  return MOOD_SOUND[mood] ?? null;
}

export function moodFor(state: {
  /* A reply failed. */
  problem: boolean;
  /* Something waits for the person. */
  waiting: boolean;
  /* A tool in the last message failed or was refused. */
  tool: boolean;
  /* A shell step ran and did not pass: the checks came back wrong. */
  check?: boolean;
  /* The last answer just ended. */
  done: boolean;
  /* A reply is arriving. */
  streaming: boolean;
  /* The last answer has come and it is long. */
  long: boolean;
  /* Typing, or a new message: the pair leans in. */
  attentive: boolean;
  /* The pointer is on it, or the bubble is open. */
  content: boolean;
}): Mood {
  if (state.problem) return 'oops';
  if (state.waiting) return 'waiting';
  /* A check that failed is an answer the person asked for and did not get; a
     refused step is only cross, because the person chose it. */
  if (state.check) return 'oops';
  /* A step that failed or was refused, after a question that is still the
     person's to answer: a question comes first, a refused step next. */
  if (state.tool) return 'annoyed';
  if (state.done) return 'done';
  if (state.streaming) return 'thinking';
  if (state.long) return 'sad';
  if (state.attentive) return 'curious';
  if (state.content) return 'happy';
  return 'idle';
}

/**
 * What stands beside the face, on its own, when the expression alone would not
 * say it: a question mark while something waits for the person — an approval or
 * a question, the same two `waiting` means for the mood — and a bulb while the
 * bubble has something to say, a tip that is open or a cue that can be acted on.
 * Nothing otherwise, because a face with nothing to add is the quiet one, and
 * the mood already carries the rest. The question wins when both are true: the
 * answer the person owes is the thing to see first, and the order is the mood's
 * own (`waiting` before `content`).
 */
export function markFor(state: { waiting: boolean; open: boolean; offer: boolean }): 'ask' | 'say' | null {
  if (state.waiting) return 'ask';
  if (state.open || state.offer) return 'say';
  return null;
}

/**
 * What the bubble is showing: a cue about the conversation, or one of the tips.
 * A cue keeps the sentence it opened with — a line that rewrites itself under
 * the reader is worse than one that stays — but it also remembers which cue it
 * is, because a bubble about a reason has to close when that reason is gone
 * (someone retried and it worked) or when another takes its turn.
 */
type Speech =
  | { kind: 'cue'; cueId: CueId; text: string; action?: CueAction; /* The chat the cue points at. */ detail?: string; /* A question the bubble answers in place. */ ask?: SpeechAsk; /* The words a failed run goes to the chat with. */ error?: string; /* The engine's own sentence, kept for the one button that explains it. */ failure?: string; /* Why the cue came now. */ why?: string; /* A command was written into the box: the bubble waits for the one click that sends it. */ sentReady?: boolean }
  | { kind: 'tip'; /* The English sentence that keys the tip, stable across languages. */ key?: string; text: string; action?: CueAction; /* What the action needs: the words the offer writes, or the command it runs. */ detail?: string; /* Why the tip came now. */ why?: string; /* A command was written into the box: the bubble waits for the one click that sends it. */ sentReady?: boolean; /* A tip was just hidden: the bubble offers to bring it back. */ undo?: boolean };

/**
 * Whether the bubble's reason is over: the cue it was opened for is not among
 * the ones still waiting. Next walks those, and walking to one must not close
 * the bubble as if its reason had ended. A tip has no reason of this kind and
 * is never on this rule, and the closing is never a clock — see `closesItself`.
 */
export function cueEnded(shown: CueId | null, live: readonly CueId[]): boolean {
  return shown !== null && !live.includes(shown);
}

/** How long a tip stays on screen before it closes itself. */
export const TIP_LIFETIME = 9000;

/**
 * A tip says itself and goes. A cue is about the conversation — a failed reply, a
 * model still downloading, an error in the sandbox — and its reason outlives any
 * countdown, so it waits for the person to close it (Esc, a click elsewhere, or
 * the X).
 */
export function closesItself(kind: Speech['kind']): boolean {
  return kind === 'tip';
}

/**
 * How much of a tip's countdown is left after it was held for `elapsed` ms. The
 * clock only ever loses time: an elapsed that is longer than what was left lands
 * on zero instead of going negative, and one that is negative — a system clock
 * stepped backwards — gives the time back rather than taking it away. Pure, so
 * the arithmetic of pausing and resuming is testable on its own.
 */
export function whatIsLeft(left: number, elapsed: number): number {
  return Math.max(0, left - Math.max(0, elapsed));
}

/**
 * How long the tip on screen waits before closing itself, or null when nothing is
 * on the clock: no tip at all (a cue is never on this clock), or somebody is
 * reading it, which holds the countdown where it is until they leave.
 */
export function tipWait(tipShown: string | number | null, reading: boolean, left: number): number | null {
  if (tipShown === null || reading) return null;
  return Math.max(0, left);
}

/** Where the pupils sit inside their sockets for a gaze from (0,0) towards (dx,dy). */
export function gaze(dx: number, dy: number, maxX = 3, maxY = 5) {
  const length = Math.hypot(dx, dy);
  if (!length) return { x: 0, y: 0 };
  const reach = Math.min(1, length / 90);
  return { x: Number(((dx / length) * maxX * reach).toFixed(2)), y: Number(((dy / length) * maxY * reach).toFixed(2)) };
}

/**
 * How far each eye travels for a gaze from `gaze()`: the eye is its own pupil,
 * so the movement is the look. `weight` is how much of it is taken (typing leans
 * all the way, the pointer a little less), and the reach is a little longer
 * downwards, where the eyes are taller than wide.
 */
export function eyeShift(gx: number, gy: number, weight = 1) {
  const clamp = (value: number, max: number) => Number(Math.max(-max, Math.min(max, value)).toFixed(2));
  return { x: clamp((gx / 3) * 5.2 * weight, 5.2), y: clamp((gy / 5) * 6.4 * weight, 6.4) };
}

/**
 * How the pair leans for a look from `gaze()`, in degrees of CSS `rotate`: the
 * eye on the side of what it looks at rises, so the face tips towards it. A
 * point on the right is a negative angle (the right eye up), a point on the left
 * a positive one; `weight` takes as much of it as the travel does.
 */
export function leanTilt(lookX: number, weight = 1) {
  const clamp = (value: number) => Math.max(-16, Math.min(16, value));
  return Number(clamp((lookX / 3) * -16 * weight).toFixed(2));
}

/**
 * How the pair tips for the pointer, in degrees of CSS `rotate`: towards the
 * corner it is in, so the eye on its side goes down when the pointer is below
 * and up when it is above. A pointer straight sideways or straight up and down
 * has no roll, and the tip grows towards the diagonal, where the corner is. A
 * positive angle is clockwise, so the right side comes down.
 */
export function pointerLean(lookX: number, lookY: number, weight = 1) {
  const clamp = (value: number) => Math.max(-16, Math.min(16, value));
  return Number(clamp(((lookX / 3) * (lookY / 5)) * 32 * weight).toFixed(2));
}

/**
 * The eye's travel, turned back by the pair's own lean. The lean rotates the
 * whole pair, so a travel written inside it is painted rotated too: with the
 * pair at 13deg, an eye asked to go straight left was drawn 13deg above the
 * pointer (measured on the stage). The pair keeps its pose, and the eye is
 * written where the lean will paint it, so the look points at what it is
 * looking at. A lean of zero leaves the travel exactly as it was.
 */
export function aimedLook(shift: { x: number; y: number }, tilt: number) {
  if (!tilt) return shift;
  const radians = (tilt * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const x = shift.x * cos + shift.y * sin;
  const y = -shift.x * sin + shift.y * cos;
  return { x: Number(x.toFixed(2)), y: Number(y.toFixed(2)) };
}

/** The eight ways a glance can go, so up, down and both sides all happen. */
const GLANCES: [number, number][] = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]];
const GLANCE_MAX = GLANCES.length - 1;

/**
 * Where the eyes wander when nothing asks for them: a reach in one of the eight
 * directions, never the very edge. `random` is injectable for the test.
 */
export function idleGlance(random: () => number = Math.random) {
  const [dx, dy] = GLANCES[Math.min(GLANCE_MAX, Math.floor(random() * GLANCES.length))];
  const reach = 0.5 + random() * 0.5;
  return { x: Number((dx * 5 * reach).toFixed(2)), y: Number((dy * 6.2 * reach).toFixed(2)) };
}

/**
 * How long the eyes wait before an idle blink: short most of the time, medium
 * now and then, and a longer rest once in a while. An even band between one low
 * and one high value ticks like a metronome; a pause that sometimes runs long is
 * what makes the next blink read as a person rather than as a timer. `random` is
 * injectable for the test.
 */
export function nextBlinkDelay(random: () => number = Math.random) {
  const draw = random();
  if (draw < 0.7) return Math.round(2200 + random() * 2600);
  if (draw < 0.9) return Math.round(5000 + random() * 3000);
  return Math.round(9000 + random() * 5500);
}

/**
 * How long Nono waits with no message, no answer and no pointer before the lids
 * rest: a face that keeps looking and blinking as if someone were there, with
 * nobody there, is a face that lies about the room.
 */
export const SLEEP_AFTER = 75_000;

/** How much slower the idle blink runs while asleep: the same drawn blink, stretched. */
export const SLEEP_SLOW = 2.5;

/** Whether the quiet since `lastTouch` is long enough to let the lids down. */
export function sleepsAt(lastTouch: number, at: number, after = SLEEP_AFTER) {
  return at - lastTouch >= after;
}

/** The idle wait, stretched while asleep; awake, it is the drawn one untouched. */
export function sleepyDelay(delay: number, asleep: boolean) {
  return asleep ? Math.round(delay * SLEEP_SLOW) : delay;
}

/** One idle blink: how many lids it closes, how long each one takes, the pause between them. */
export type IdleBlink = { lids: 1 | 2; first: number; second: number; gap: number };

/**
 * An idle blink, drawn whole. Most are a single lid; about one in three comes as
 * a pair, with the pause measured from the first lid the way `blinkPattern` does
 * it; and one in ten is slow, the half-lidded one that reads as tired. `random`
 * is injectable for the test.
 */
export function idleBlink(random: () => number = Math.random): IdleBlink {
  const kind = random();
  const slow = kind > 0.9;
  const pair = !slow && kind > 0.62;
  const first = slow ? Math.round(170 + random() * 60) : Math.round(85 + random() * 55);
  const second = Math.round(90 + random() * 50);
  return { lids: pair ? 2 : 1, first, second, gap: first + Math.round(35 + random() * 55) };
}

/**
 * The two blinks of a double, in milliseconds: the first lid, the pause with the
 * eyes open again, then the second lid. A lid opens in the time its own blink was
 * given, so the pause is measured from the first blink's length, never from a
 * range of its own: a pause shorter than that lid would catch it half open and
 * read as one long blink. The pair is drawn again for every double, so no two
 * look the same; `random` is injectable for the test.
 */
export function blinkPattern(random: () => number = Math.random) {
  const first = Math.round(80 + random() * 70);
  return {
    first,
    gap: first + Math.round(30 + random() * 50),
    second: Math.round(90 + random() * 60),
  };
}

/**
 * How long an event's pair gives way to a blink the face drew on its own: longer
 * than the longest one it draws (a slow lid of 230 ms, a pair of about 370), so
 * an event right after one never lands as a third and fourth lid on top of two.
 */
export const PAIR_SETTLE = 500;

/**
 * How long the read turn lasts: one breath, the length the stylesheet draws with
 * --ns-t-choreo. The face owns the clock, so the chat only says a file was read.
 * The same length is handed to the stylesheet as --nono-read, because the one
 * case that draws the turn without travelling — less motion, where the pair
 * fades instead of looking down — cannot take it from --ns-t-choreo: that token
 * collapses to a single frame when motion is reduced.
 */
const READ_TURN = 460;

/**
 * Whether an event's pair should give way to the autonomous blink that started at
 * `lastIdleAt`: the lids have just come down and a pair now reads as a stutter,
 * so the event lets the one that happened speak for it.
 */
export function pairSettles(lastIdleAt: number, at: number, settle = PAIR_SETTLE) {
  const since = at - lastIdleAt;
  /* A clock that stepped backwards says nothing about a blink having just
     happened, so the event draws its own pair rather than lose the word. */
  return lastIdleAt > 0 && since >= 0 && since < settle;
}

/**
 * Which side of the conversation Nono is on, from `gap` = the chat's centre minus
 * its own: "right" when the chat lies to its left (the usual corner), and
 * "left" when it is placed the other side. The curious expression mirrors
 * with it: the eye on the conversation's side is the one that narrows, and
 * the pair leans that way too.
 */
export function sideOf(gap: number): 'left' | 'right' {
  return gap < 0 ? 'right' : 'left';
}

/** What Nono looks at, in order: the composer while typing, a new message, the project, then the pointer. */
export type GazeTarget = 'typing' | 'message' | 'project' | 'pointer' | null;
export function gazePriority(state: { typing: boolean; message: boolean; project: boolean; pointer: boolean }): GazeTarget {
  if (state.typing) return 'typing';
  if (state.message) return 'message';
  if (state.project) return 'project';
  if (state.pointer) return 'pointer';
  return null;
}

/**
 * Whether a message holds a tool that failed or was refused. The reply's own
 * error says nothing about it: the assistant can carry on after one step goes
 * wrong, and a refusal is a decision, not a failure.
 */
export function toolWentWrong(message: { tools?: { state: string }[] } | undefined | null): boolean {
  return !!message?.tools?.some((tool) => tool.state === 'error' || tool.state === 'denied');
}

/**
 * Whether the checks ran and did not pass: a shell step that errored. A refused
 * step is the person's decision, not a failure, so it stays with `annoyed`; a
 * check that failed is the one the face answers with `oops`, because the step
 * did run and came back with the wrong answer.
 */
export function checkFailed(message: { tools?: { scope: string; state: string }[] } | undefined | null): boolean {
  return !!message?.tools?.some((tool) => tool.scope === 'shell' && tool.state === 'error');
}

/**
 * Whether a step is writing a file: the model is still writing the call for one
 * (a draft whose scope is `write`), or the call the person approved is running.
 * A proposed call is the question, not the writing, so it is not here; neither
 * is a read or a shell step, which have no file to type into.
 */
export function writesFiles(message: { drafts?: { scope?: string }[]; tools?: { scope: string; state: string }[] } | undefined | null): boolean {
  return !!message && (message.drafts?.some((draft) => draft.scope === 'write')
    || message.tools?.some((tool) => tool.scope === 'write' && tool.state === 'running')
    || false);
}

/**
 * How far the checking arc has filled, in its two steps: half when a shell step
 * starts to run and full once its result is in, where it stays while the reply
 * goes on. The arc belongs to the reply in flight, so a reply that has ended
 * leaves it empty. A step that waits for its answer is the question, not the
 * check — the face already says so — unless a check already came back: that
 * result keeps the arc full while the next command is asked about, instead of
 * emptying and filling again. Bypass, where nobody is asked, walks the same two
 * steps. A step that failed or was refused comes down with its result; the face
 * is the one that says `oops`.
 */
export function checkSteps(message: { streaming?: boolean; tools?: { scope: string; state: string }[] } | undefined | null): 0 | 1 | 2 {
  if (!message?.streaming) return 0;
  const shells = message.tools?.filter((tool) => tool.scope === 'shell') ?? [];
  /* The wrong result is the result too: the face says `oops` and the arc comes
     down, whatever ran before it. */
  if (shells.some((tool) => tool.state === 'error' || tool.state === 'denied')) return 0;
  /* A result already in outranks a new question: approving the next command
     must not take away what the last one proved. */
  if (shells.some((tool) => tool.state === 'done')) return 2;
  /* A step that waits for its answer is the question, not the check: it keeps
     the arc down even while another step runs, because the face already says it. */
  if (shells.some((tool) => tool.state === 'proposed')) return 0;
  return shells.some((tool) => tool.state === 'running') ? 1 : 0;
}

/** The tools whose work is a search: the pair sweeps the page once when one
 *  runs. A call that is only being written, or that was refused, is not the
 *  search yet; the count rises with each one that did run, so the gesture is
 *  asked again by the next search and not by a re-render. */
const SEARCH_TOOLS = new Set(['glob', 'grep', 'web_search']);
export function searchSteps(message: { tools?: { name: string; state: string }[] } | undefined | null): number {
  return message?.tools?.filter((tool) => SEARCH_TOOLS.has(tool.name)
    && tool.state !== 'proposed' && tool.state !== 'denied').length ?? 0;
}

/**
 * How long the pair lifts its look to the card that just appeared: one breath,
 * the length of a control change, and then the waiting pose holds. The gesture
 * points at the card; it is not a second state, so it is not repeated.
 */
export const WAITING_LOOK = 300;

/**
 * Whether the pair should raise its look at the approval card now: only on the
 * arrival of something waiting, never again while the same card waits. The
 * caller keeps the last answer, so a dock that stays open is the state and not
 * a gesture repeated on every render.
 */
export function raisesForCard(waiting: boolean, raised: boolean): boolean {
  return waiting && !raised;
}

/** The active workspace row, or the Workbench button when the sidebar is collapsed (that row is not rendered then). */
export function projectAnchor(doc: Pick<Document, 'querySelector'> = document): Element | null {
  return doc.querySelector('.ws__row.is-active') ?? doc.querySelector('.chat-workbench-toggle');
}

const SHIFT_KEY = 'nostroma.nono.shift.v1';
/** The corner the saved shift belongs to: a drag in one corner says nothing about the other. */
const SHIFT_CORNER_KEY = 'nostroma.nono.shift.corner.v1';
const TIPS_KEY = 'nostroma.nono.tips.v1';
const SAID_KEY = 'nostroma.nono.said.v1';
const SAID_SITUATIONS = 20;

/** The event the Nono settings dialog sends when it wants the face back at the
 *  edge of the chat: the shift is a place the face keeps, so the one who clears
 *  it is the one that can also tell the mounted face to forget it. */
export const NONO_RESET = 'nostroma:nono:reset';
export function resetNonoPlace(): void {
  try { localStorage.removeItem(SHIFT_KEY); localStorage.removeItem(SHIFT_CORNER_KEY); } catch { /* Private mode: nothing was kept. */ }
  window.dispatchEvent(new Event(NONO_RESET));
}

/** Put everything Nono learned back to the start: the tips it hid or used, what
 *  it already said, its place and its silence. Settings asks for this when the
 *  person wants the assistant they met on the first day. */
export function resetNono(): void {
  try {
    for (const key of [SHIFT_KEY, SHIFT_CORNER_KEY, TIPS_KEY, SAID_KEY, SNOOZED_KEY, WEB_LOG_KEY, MEMORY_KEY, ADVISORY_CACHE_KEY, LEDGER_KEY]) localStorage.removeItem(key);
  } catch { /* Private mode: nothing was kept. */ }
  setNonoPrefs({ hidden: false, quiet: false, muted: [], silentUntil: 0, quietFrom: -1, quietTo: -1, corner: 'bottom', anticipation: false, webLookup: false, projectMemory: false, diagnosis: false, noticeLog: false });
  window.dispatchEvent(new Event(NONO_RESET));
}

/** A reply is long when it takes more than this many screens, whatever its length in characters. */
export const LONG_SCREENS = 1.5;

/**
 * Whether the reply is long, read from the page rather than from its character
 * count: 700 characters of code and 700 of prose fill very different amounts of
 * the screen. `viewport` is the height the reader has, in pixels.
 */
export function isLongReply(element: Pick<Element, 'scrollHeight'> | null, viewport: number): boolean {
  return !!element && viewport > 0 && element.scrollHeight > viewport * LONG_SCREENS;
}

/** Which tip was shown last and which ones were already seen; it survives a reload. */
export type TipState = { last: number; seen: number[]; ignored?: Record<string, number>; /* When the tip's own button was used: a used tip rests. */ used?: Record<string, number> };

/** How many times a tip may be shown without its button being used before it stops coming back. */
export const TIP_TIRED = 3;

/** How long a tip whose button was used stays out of the rotation. */
export const TIP_REST = 30 * 24 * 60 * 60 * 1000;

/** Whether the tip was used recently: advice that was taken is not advice to repeat. */
export function tipResting(state: TipState, key: string, now = Date.now()): boolean {
  const used = state.used?.[key] ?? 0;
  return used > 0 && now - used < TIP_REST;
}

export function readTipState(store: Pick<Storage, 'getItem'> | null = typeof localStorage === 'undefined' ? null : localStorage): TipState {
  try {
    const value = JSON.parse(store?.getItem(TIPS_KEY) ?? 'null');
    const seen = Array.isArray(value?.seen) ? value.seen.filter((i: unknown) => Number.isInteger(i)) : [];
    const last = Number.isInteger(value?.last) ? value.last : -1;
    const ignored = value?.ignored && typeof value.ignored === 'object'
      ? Object.fromEntries(Object.entries(value.ignored).filter(([, n]) => Number.isFinite(n) && (n as number) > 0) as [string, number][])
      : {};
    const used = value?.used && typeof value.used === 'object'
      ? Object.fromEntries(Object.entries(value.used).filter(([, n]) => Number.isFinite(n) && (n as number) > 0) as [string, number][])
      : {};
    return { last, seen, ignored, used };
  } catch { /* Private mode, or a value someone edited by hand. */ }
  return { last: -1, seen: [], ignored: {}, used: {} };
}

/** Write the tip state, and say nothing when the browser will not keep it. */
export function writeTipState(state: TipState, store: Pick<Storage, 'setItem'> | null = typeof localStorage === 'undefined' ? null : localStorage): void {
  try { store?.setItem(TIPS_KEY, JSON.stringify(state)); } catch { /* Private mode: the tips still rotate, they just start over next time. */ }
}

/**
 * The offers already made, and the situations already named. Both outlive the
 * mount: the same advice twice is what turns a companion into noise.
 */
export type SaidState = { repo: string | null; checks: string | null; situations: string[]; memory: string | null; advisory: string | null; stale: string | null };

export function readSaid(store: Pick<Storage, 'getItem'> | null = typeof localStorage === 'undefined' ? null : localStorage): SaidState {
  try {
    const value = JSON.parse(store?.getItem(SAID_KEY) ?? 'null');
    return {
      repo: typeof value?.repo === 'string' ? value.repo : null,
      checks: typeof value?.checks === 'string' ? value.checks : null,
      situations: Array.isArray(value?.situations)
        ? value.situations.filter((one: unknown) => typeof one === 'string').slice(-SAID_SITUATIONS)
        : [],
      memory: typeof value?.memory === 'string' ? value.memory : null,
      advisory: typeof value?.advisory === 'string' ? value.advisory : null,
      stale: typeof value?.stale === 'string' ? value.stale : null,
    };
  } catch { /* Private mode, or a value someone edited by hand. */ }
  return { repo: null, checks: null, situations: [], memory: null, advisory: null, stale: null };
}

export function writeSaid(state: SaidState, store: Pick<Storage, 'setItem'> | null = typeof localStorage === 'undefined' ? null : localStorage): void {
  try { store?.setItem(SAID_KEY, JSON.stringify({ ...state, situations: state.situations.slice(-SAID_SITUATIONS) })); } catch { /* Private mode: it still holds in this window. */ }
}

/**
 * The next tip: one never shown yet, and never the one on screen. Once every tip
 * has been seen the pool is all of them but the last, so it stays a shuffle
 * rather than going back to the same order. `random` is injectable for the test.
 */
export function nextTipIndex(total: number, state: TipState, random: () => number = Math.random, skip: (i: number) => boolean = () => false, prefer?: (i: number) => number): { index: number; state: TipState } {
  const seen = state.seen.filter(i => i >= 0 && i < total);
  const all = Array.from({ length: total }, (_, i) => i);
  const usable = all.filter(i => i !== state.last && !skip(i));
  /* Every tip tired: the rotation comes back rather than going dumb. */
  const pool0 = usable.length ? usable : all.filter(i => i !== state.last);
  const unseen = pool0.filter(i => !seen.includes(i));
  const pool = unseen.length ? unseen : pool0;
  let index = pool[pool.length - 1] ?? 0;
  if (prefer) {
    /* The notice ledger weighs the draw: advice that was acted on comes sooner,
       advice that keeps being put off comes later. Equal weights are the same
       draw as no ledger at all. */
    const weights = pool.map((i) => { const weight = prefer(i); return Number.isFinite(weight) && weight > 0 ? weight : 0; });
    const sum = weights.reduce((a, b) => a + b, 0);
    if (sum > 0) {
      let draw = Math.min(0.999999, Math.max(0, random())) * sum;
      for (let k = 0; k < pool.length; k += 1) { draw -= weights[k]; if (draw < 0) { index = pool[k]; break; } }
    } else index = pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))] ?? 0;
  } else {
    index = pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))] ?? 0;
  }
  const nextSeen = seen.includes(index) ? seen : [...seen, index].slice(-total);
  return { index, state: { last: index, seen: nextSeen } };
}

/** Add a timeout to the set and take its id out when it fires, so the set holds only timers still waiting. */
export function trackTimeout(timers: Set<number>, fn: () => void, ms: number,
  set: (fn: () => void, ms: number) => number = (run, wait) => window.setTimeout(run, wait)): number {
  const id = set(() => {
    timers.delete(id);
    fn();
  }, ms);
  timers.add(id);
  return id;
}

/**
 * Schedule work only while the component is mounted. The callback may already be
 * in the event loop when React runs the cleanup: clearing its timer cannot take
 * it back, so the guard runs again when the callback fires. A skipped callback
 * must not update state or schedule anything else.
 */
export function scheduleLater(isLive: () => boolean, timers: Set<number>, fn: () => void, ms: number,
  set: (fn: () => void, ms: number) => number = (run, wait) => window.setTimeout(run, wait)): number {
  if (!isLive()) return 0;
  return trackTimeout(timers, () => { if (isLive()) fn(); }, ms, set);
}

/** Where the person left Nono, relative to its corner; the corner is the default. */
function readShift() {
  try {
    if (typeof localStorage === 'undefined') return { x: 0, y: 0 };
    const raw = localStorage.getItem(SHIFT_KEY);
    const value = raw ? JSON.parse(raw) : null;
    if (value && Number.isFinite(value.x) && Number.isFinite(value.y)) return { x: value.x, y: value.y };
  } catch { /* Private mode, or a value someone edited by hand. */ }
  return { x: 0, y: 0 };
}

type Drag = {
  id: number;
  startX: number;
  startY: number;
  left: number;
  top: number;
  shiftX: number;
  shiftY: number;
  moved: boolean;
  next: { x: number; y: number };
};

export function Nono({ streaming = false, problem = false, failure = '', away = false, done = false, progress = 0, read = 0, writing = false, check = 0, modelNotice = null, canAsk = true, surface = 'chat', onCue }: {
  streaming?: boolean;
  /* How far the reply has come, 0 to 1: the thinking ring fills with it, so the
     face says how much of the answer is already here rather than only that one
     is arriving. */
  progress?: number;
  /* How many files have been read: each new number asks the pair to look down
     its lines once, and the face ends the turn on its own clock. */
  read?: number;
  /* A step is writing a file: the pair narrows and the far eye ticks twice,
     like a cursor, for as long as the step writes. The chat says it, because
     the drafts and the running calls live in the store. */
  writing?: boolean;
  /* How far the checking arc around the pair has filled: half when a shell
     step starts to run, full once its result is in. The chat says it, because
     the calls live in the store. */
  check?: 0 | 1 | 2;
  problem?: boolean;
  /* What the engine said when the reply failed: the bubble can hand it to the
     chat as the ask that explains it. */
  failure?: string;
  /* The engine's own sentence while a model downloads or loads, or null. It is a
     prop because `useNative` is client-only (a fetch to the host, no server
     snapshot), and the chat already holds that state. */
  modelNotice?: string | null;
  /* The last answer just ended. The chat knows when that was; the transcript
     alone cannot tell a reply that finished a second ago from an old one. */
  done?: boolean;
  /* The reader is above the newest message, which the chat already knows. */
  away?: boolean;
  /* Whether an answer can still be asked for: while a reply is streaming, an
     offer would write into a box whose send the chat refuses. */
  canAsk?: boolean;
  /* Which screen the face is on. Every screen but the chat says its own tips and
     nothing about a conversation: a failure in another chat is not news here. */
  surface?: NonoSurface;
  /* Runs the one thing the cue asked for, and carries the detail it needs: the
     words an offer writes into the message box, or the chat a cue points at. The
     parent owns the conversation, so it is the one that can ask again, go to the
     step that failed or start the review. */
  onCue?: (action: CueAction, detail?: string) => void;
}) {
  const [speech, setSpeech] = useState<Speech | null>(null);
  /* The bubble that was open before a hide, kept for the Undo that follows. */
  const lastHidden = useRef<Speech | null>(null);
  const [cue, setCue] = useState<Cue | null>(null);
  /* A cue the person put off for a while is not the cue any more until the wait
     is over: it keeps its place in the order, so it comes back as itself rather
     than as a tip. */
  const [snoozed, setSnoozed] = useState<Partial<Record<CueId, number>>>(readSnoozed);
  /* Read by `syncCue` from listeners that outlive the render that set it. */
  const snoozedNow = useRef(snoozed);
  useEffect(() => { snoozedNow.current = snoozed; }, [snoozed]);
  /* Only the chat has a conversation to report on. The other screens keep the
     face and its tips, and nothing that would send the person to another chat. */
  const screen = surface !== 'chat';
  const liveCue = !screen && cue && !heldBack(snoozed[cue.id], Date.now()) ? cue : null;
  const [blink, setBlink] = useState(false);
  const [wink, setWink] = useState(false);
  /* The read turn the face is drawing: the attribute is on while it lasts, and
     it comes down by itself, so the next file asks again. */
  const [readTurn, setReadTurn] = useState(false);
  /* The search turn and the helper turn, drawn the same way: the attribute is
     on while the gesture lasts and comes down by itself. */
  const [scanTurn, setScanTurn] = useState(false);
  const [helperTurn, setHelperTurn] = useState(false);
  const [near, setNear] = useState(false);
  /* The pointer is on the bubble and the keyboard is on the face or in the bubble:
     while either is true the tip's countdown holds, because the person is reading. */
  const [over, setOver] = useState(false);
  const [focused, setFocused] = useState(false);
  const [typingActive, setTypingActive] = useState(false);
  const [curious, setCurious] = useState(false);
  /* Nothing has happened for a while: the lids rest and the blink slows until
     the first gesture or the next message. */
  const [asleep, setAsleep] = useState(false);
  /* The screens' face belongs at its own corner. A place kept for the draggable
     chat face must not push it out over a header control: only travel to the
     left is taken, which never covers the dock's close button. */
  const [shift, setShift] = useState(() => {
    const kept = readShift();
    return surface === 'chat' ? kept : { ...kept, x: Math.min(0, kept.x) };
  });
  /* The place React last committed. A fit reads it rather than a value already
     queued, so running twice before the first update lands computes the same
     target both times instead of adding the correction twice. */
  const shiftCommitted = useRef(shift);
  useEffect(() => { shiftCommitted.current = shift; }, [shift]);
  const root = useRef<HTMLDivElement>(null);
  /* The idle blink's own wait, reachable from the event blinks: a double blink
     for an event restarts it, so the two rhythms never land on top of each
     other. */
  const restartIdle = useRef<(() => void) | null>(null);
  /* When the face last blinked on its own, so an event's pair can give way to it. */
  const lastIdleAt = useRef(0);
  /* The read turn's own timer, so a new file restarts what the last one left. */
  const readClock = useRef<number | null>(null);
  const scanClock = useRef<number | null>(null);
  const helperClock = useRef<number | null>(null);
  const face = useRef<HTMLButtonElement>(null);
  /* The count's own chip, so the edges of a drag can leave it room: it hangs
     outside the face on the side the face is on. */
  const badge = useRef<HTMLSpanElement>(null);
  const drag = useRef<Drag | null>(null);
  const dragged = useRef(false);
  const tipState = useRef<TipState>(readTipState());
  const hide = useRef<number | null>(null);
  /* What the tip has left to live; a pause takes the running time out of it. */
  const left = useRef(TIP_LIFETIME);
  const curiousTimer = useRef<number | null>(null);
  const timers = useRef(new Set<number>());
  const live = useRef(true);
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const typing = useRef(false);
  const hold = useRef<number | null>(null);
  const held = useRef<'message' | 'project' | null>(null);
  const holdPoint = useRef<{ x: number; y: number } | null>(null);

  const sideNow = useRef<'left' | 'right' | null>(null);
  const lastPointerAt = useRef(0);
  /* The last time the person was here, in any way: a gesture, a message, an answer. */
  const lastTouch = useRef(Date.now());
  const asleepNow = useRef(false);
  /* Bumped whenever something aims the eyes, so a glance that is over does not
     pull them back to the middle after a pointer took them somewhere else. */
  const aimToken = useRef(0);
  const aimAt = useRef<(x: number, y: number) => void>(() => { });
  const lookAt = useRef<(element: Element | null, ms?: number, kind?: 'message' | 'project') => void>(() => { });

  /* Whether the person wants Nono at all, and whether it may move. Both default
     to what the assistant always was: visible, blinking, following the work. */
  const prefs = useNonoPrefs();
  const { hidden, quiet } = prefs;
  /* The local notice ledger is written only when the person turned its switch on:
     with the switch off nothing is recorded and the rotation works as it always did. */
  const logNotice = (key: string, kind: 'tip' | 'cue' | 'offer', action: 'shown' | 'used' | 'snoozed' | 'hidden' | 'dismissed') => {
    if (!prefs.noticeLog) return;
    const { pruned } = recordNotice({ key, kind, action });
    /* A notice the ledger pruned by age starts fresh: its old counts in the tip
       state go too, so it rotates like a new one. */
    if (pruned.length && pruned.some((one) => one in (tipState.current.ignored ?? {}) || one in (tipState.current.used ?? {}))) {
      const ignored = { ...(tipState.current.ignored ?? {}) };
      const used = { ...(tipState.current.used ?? {}) };
      for (const old of pruned) { delete ignored[old]; delete used[old]; }
      tipState.current = { ...tipState.current, ignored, used };
      writeTipState(tipState.current);
    }
  };
  /* Silent until a time the person chose: the face stays, and nothing is said.
     The end of that hour is a moment the screen has to reach on its own, so one
     timer wakes the face at it; a reload is not part of the contract. */
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const at = nextSilenceChange(prefs, Date.now());
    if (at === null) return;
    const id = window.setTimeout(() => setNow(Date.now()), Math.max(20, at - Date.now() + 20));
    return () => window.clearTimeout(id);
  }, [prefs.silentUntil, prefs.quietFrom, prefs.quietTo, now]);
  const silent = isNonoSilent(prefs, now);
  /* A shift saved in the other corner is not this corner's place: a drag at the
     bottom would put the top face over the transcript. Read on mount and when
     the corner changes; a shift from before the corner was kept counts as the
     bottom one, which is where it was saved. */
  useEffect(() => {
    let kept: string | null = null;
    try { kept = localStorage.getItem(SHIFT_CORNER_KEY); } catch { /* Private mode. */ }
    if ((kept ?? 'bottom') !== prefs.corner) {
      shiftCommitted.current = { x: 0, y: 0 };
      setShift({ x: 0, y: 0 });
      try { localStorage.removeItem(SHIFT_KEY); } catch { /* Private mode. */ }
    }
    try { localStorage.setItem(SHIFT_CORNER_KEY, prefs.corner); } catch { /* Private mode. */ }
  }, [prefs.corner]);

  /* The chat and the project are read here rather than passed down: Nono is the
     companion of the whole conversation, not of the composer alone. */
  const lastMessage = useStore((s) => s.sessions.find((x) => x.id === s.activeSession)?.messages.at(-1)?.id ?? null);
  const workspace = useStore((s) => s.activeWorkspace);
  const seenMessage = useRef(lastMessage);
  /* The project the chat sits in, as git sees it: the branch and the files that
     are changed and not committed. A folder that is not a repository, or a host
     that cannot answer, simply has none. */
  const [repo, setRepo] = useState<RepoFacts | null>(null);
  /* The last arrival of a waiting card, so its look is asked for once. */
  const raisedFor = useRef(false);
  /* The project's check command, from its package.json: the one thing the
     project says about how it is checked, so the offer can name it. */
  const [checks, setChecks] = useState<string | null>(null);
  /* The offers already said, so clicking again moves on to the pool. State, not
     a ref: the bulb beside the face has to go out when one is said. Written to
     the browser, so the same words do not come back on the next reload. */
  const [said, setSaid] = useState<SaidState>(readSaid);
  const remember = (patch: Partial<SaidState>) => setSaid((was) => {
    const next = { ...was, ...patch };
    writeSaid(next);
    return next;
  });
  const seenWorkspace = useRef(workspace);
  const wasStreaming = useRef(streaming);
  /* The reply in flight, read by the sleep watch a second at a time: a face that
     is working is awake, whatever the pointer has been doing. */
  const streamingNow = useRef(streaming);
  streamingNow.current = streaming;

  /* Everything a cue is drawn from, read where it lives: the store for the
     conversation, the queue and the engine, the sandbox bridge for the Workbench
     console, and the page itself for the picked text and the scroll. The ref
     holds all of it so `syncCue` can be called from listeners that outlive the
     render that set them; the derived flags are rewritten on every render. */
  const activeSession = useStore((s) => s.activeSession);
  const waiting = useStore((s) => waitsHere(
    s.sessions.find((x) => x.id === s.activeSession)?.messages,
    s.activeSession ? s.agentAsks[s.activeSession] : undefined,
  ));
  /* A tool that failed or was refused, read from the message's own tools because
     the reply has no error of its own when only one step went wrong. */
  const toolFault = useStore((s) => !!lastFault(s.sessions.find((x) => x.id === s.activeSession)?.messages));
  /* A question in another chat holds a run up there, and this chat cannot show
     it: the chat it is in, so the cue can open it. The selectors hand back
     primitives, because the store compares what it gets with `Object.is`. */
  const otherId = useStore((s) => waitingElsewhere(s.sessions, s.activeSession, s.agentAsks)?.id ?? null);
  const otherCount = useStore((s) => waitingElsewhere(s.sessions, s.activeSession, s.agentAsks)?.count ?? 0);
  const otherTitle = useStore((s) => (otherId ? s.sessions.find((x) => x.id === otherId)?.title ?? '' : ''));
  const otherWaiting: Elsewhere | null = otherId ? { id: otherId, title: otherTitle, count: otherCount } : null;
  /* The question a helper left here, when the bubble can answer it without the card. */
  const firstAsk = useStore((s) => (s.activeSession ? s.agentAsks[s.activeSession]?.[0] : undefined));
  const checkFault = useStore((s) => checkFailed(s.sessions.find((x) => x.id === s.activeSession)?.messages.at(-1)));
  /* A search that ran, and the helpers at work: the face sweeps once for the
     first and nods twice for the second, each on its own rise. */
  const searches = useStore((s) => searchSteps(s.sessions.find((x) => x.id === s.activeSession)?.messages.at(-1)));
  const helpers = useStore((s) => runningAgents(s.sessions.find((x) => x.id === s.activeSession)?.agents ?? []));
  const queued = useQueue(activeSession).length > 0;
  const sandbox = useSandboxAlert();
  /* The run belongs to the folder it started in: a red left in another project is
     not news here, and its output is in that project's terminal. A run
     published without a folder — an older page, the development stage — is
     taken as this one's, which is how it read before folders were kept. */
  const lastRun = useCheckRun();
  const activePath = useStore((s) => s.workspaces?.find((w) => w.id === s.activeWorkspace)?.path ?? null);
  const checkRun = lastRun && (!lastRun.root || !activePath || sameFolder(lastRun.root, activePath)) ? lastRun : null;
  /* The files the answer left behind, counted once it is no longer being
     written: halfway through the count only grows, and a cue about it would be
     a number that changes under the person's eyes. */
  const changedFiles = useStore((s) => {
    const last = s.sessions.find((x) => x.id === s.activeSession)?.messages.at(-1);
    return last?.streaming ? 0 : last?.deliverables?.length ?? 0;
  });
  /* The window almost full, said by the last reply's own numbers: the same
     measure the context chip shows, so the tip agrees with what is on screen. */
  const tight = useStore((s) => {
    const last = s.sessions.find((x) => x.id === s.activeSession)?.messages.at(-1);
    return !!(last?.contextUsed && last?.contextMax && last.contextUsed / last.contextMax >= 0.75);
  });
  /* The same numbers, read at the edge: a window this full has to be summarised
     now, not after the next answer. */
  const full = useStore((s) => {
    const last = s.sessions.find((x) => x.id === s.activeSession)?.messages.at(-1);
    return !!(last?.contextUsed && last?.contextMax && last.contextUsed / last.contextMax >= 0.9);
  });
  /* How many messages the chat holds: a long one is worth starting again, and
     the face is the only place that says so when nothing is wrong. */
  const messageCount = useStore((s) => s.sessions.find((x) => x.id === s.activeSession)?.messages.length ?? 0);

  /* The last answer's own clock, and the files it changed: together they say
     whether a green is older than the code it was meant to cover. */
  const lastReplyAt = useStore((s) => {
    const last = s.sessions.find((x) => x.id === s.activeSession)?.messages.at(-1);
    return last?.role === 'assistant' ? last.at : '';
  });
  const lastReplyFiles = useStore((s) => {
    const last = s.sessions.find((x) => x.id === s.activeSession)?.messages.at(-1);
    return last?.role === 'assistant' && !last.streaming ? last.deliverables?.length ?? 0 : 0;
  });

  /* The lookup Nono may propose: an unknown error, a newer version or a docs
     question, read from the last message of the person and the failure on
     screen. Only with the person's own switch, never while a reply is arriving
     and never during silence. The cue is the proposal; nothing is searched
     until the person clicks it and sends the `/research` message. */
  const lastUserText = useStore((s) => {
    const messages = s.sessions.find((x) => x.id === s.activeSession)?.messages ?? [];
    for (let i = messages.length - 1; i >= 0; i -= 1) if (messages[i].role === 'user') return messages[i].content;
    return '';
  });
  const runningVersion = useStore((s) => s.setup?.app?.version ?? '');
  const lookup = !screen && !silent && prefs.webLookup && !streaming
    ? proposeWebLookup({ text: lastUserText, failure: problem ? failure : '', version: runningVersion })
    : null;
  /* What Nono remembers of this project, when the person keeps the switch on:
     one snapshot of the project's chats, written into the local book. Nothing
     is written while a reply is streaming, nor when the snapshot is unchanged.
     Turning the switch off keeps the stored memory until Clear or Forget. */
  const memoryWorkspace = useStore((s) => s.workspaces?.find((w) => w.id === s.activeWorkspace) ?? null);
  const memorySessions = useStore((s) => s.sessions);
  const [memoryBook, setMemoryBook] = useState<MemoryBook>(() => readMemory());
  const memoryRecorded = useRef('');
  const memorySnapshotNow = useMemo(
    () => (prefs.projectMemory && !streaming ? memorySnapshot(memorySessions, memoryWorkspace) : null),
    [prefs.projectMemory, streaming, memorySessions, memoryWorkspace],
  );
  useEffect(() => {
    if (!prefs.projectMemory || !memoryWorkspace || !memorySnapshotNow) return;
    const key = `${memoryWorkspace.id}|${JSON.stringify(memorySnapshotNow)}`;
    if (key === memoryRecorded.current) return;
    memoryRecorded.current = key;
    setMemoryBook(recordProjectMemory({ workspace: memoryWorkspace, snapshot: memorySnapshotNow }));
  }, [prefs.projectMemory, memoryWorkspace, memorySnapshotNow]);
  /* The settings dialog forgot a project or the whole memory: the face reads the
     book again and the next snapshot may write it again while the switch is on. */
  useEffect(() => {
    const refresh = () => {
      memoryRecorded.current = '';
      setMemoryBook(readMemory());
    };
    window.addEventListener(NONO_MEMORY, refresh);
    return () => window.removeEventListener(NONO_MEMORY, refresh);
  }, []);
  /* The diagnosis of a failure that happened before: only with the person's own
     switch, while the reply is failed and no new one is streaming. It reads the
     project's chats, the stored memory, the last check run and the local web
     lookup log; nothing here sends a request. */
  const diagnosis = useMemo(() => {
    if (screen || silent || !prefs.diagnosis || !problem || !failure || streaming) return null;
    const workspaceMemory = memoryWorkspace ? memoryBook.projects[memoryWorkspace.id] : null;
    return diagnoseFailure({
      failure,
      at: Date.parse(lastReplyAt) || Date.now(),
      sessions: memorySessions,
      workspace: memoryWorkspace,
      memory: workspaceMemory,
      checkRun,
      checkRoot: activePath,
      webLog: readWebLog(),
      webLookupOn: prefs.webLookup,
    });
  }, [screen, silent, prefs.diagnosis, problem, failure, streaming, lastReplyAt, memorySessions, memoryWorkspace, memoryBook, checkRun, activePath, prefs.webLookup]);
  /* Anticipation, only with the person's own switch: the three local signals
     and the one public lookup. Nothing is read or fetched while the switch is
     off, on another screen or during silence. */
  const contextNear = useStore((s) => {
    if (screen || silent || !prefs.anticipation) return null;
    const last = s.sessions.find((x) => x.id === s.activeSession)?.messages.at(-1);
    return contextPressure(last?.contextUsed, last?.contextMax);
  });
  /* Files changed and no check run for this folder yet: the existing `rerun`
     cue covers a run that is older than the change, so this one takes only the
     case no run exists to repeat. */
  const unrun = !screen && !silent && prefs.anticipation && !streaming && checks && lastReplyFiles > 0 && !checkRun ? checks : null;
  const staleId = useStore((s) => (screen || silent || !prefs.anticipation ? null : abandonedWait(s.sessions, s.activeSession, s.agentAsks)?.id ?? null));
  const staleKey = useStore((s) => (screen || silent || !prefs.anticipation ? null : abandonedWait(s.sessions, s.activeSession, s.agentAsks)?.key ?? null));
  const staleTitle = useStore((s) => (staleId ? (s.sessions.find((x) => x.id === staleId)?.title ?? '').trim() || staleId : ''));
  const stale: AbandonedWait | null = staleId && staleKey && staleKey !== said.stale ? { id: staleId, title: staleTitle, key: staleKey } : null;
  const advisoryOn = !screen && !silent && prefs.anticipation;
  const [advisoryHit, setAdvisoryHit] = useState<AdvisoryHit | null>(null);
  useEffect(() => {
    if (!advisoryOn || !workspace) { setAdvisoryHit(null); return; }
    let stop = false;
    const read = async () => {
      const text = await workspaceText(workspace, 'package.json');
      if (stop) return;
      const deps = dependencyVersions(text);
      if (!deps.length) { setAdvisoryHit(null); return; }
      const hits = await checkAdvisories({
        deps,
        fetchAdvisory: async (name, version) => {
          const answer = await api.get<{ advisories?: Advisory[] }>(`/api/nono/advisory?name=${encodeURIComponent(name)}&version=${encodeURIComponent(version)}`);
          return Array.isArray(answer?.advisories) ? answer.advisories : null;
        },
      });
      if (!stop) setAdvisoryHit(hits[0] ?? null);
    };
    void read().catch(() => { /* no host or no usable package.json: Nono says nothing */ });
    return () => { stop = true; };
  }, [advisoryOn, workspace]);
  const advisory = advisoryOn && advisoryHit && advisoryKey(advisoryHit) !== said.advisory ? advisoryHit : null;
  const signals = useRef<CueSignals>({
    problem: false, waiting: false, other: false, checks: false, tool: false, model: false, console: false,
    away: false, long: false, finished: false, changes: 0, queued: false, copied: false, lookup: null, diagnosis: null,
    contextfull: null, unrun: null, advisory: null, stale: null,
  });
  signals.current = {
    ...signals.current,
    problem, waiting, other: !!otherWaiting, checks: !!checkRun && !checkRun.acknowledged, rerun: !!checkRun && !streaming && checksRanBefore(checkRun, lastReplyAt, lastReplyFiles), rerunCommand: checkRun?.command, tool: toolFault, model: !!modelNotice, console: !!sandbox, away, finished: done, changes: changedFiles, queued, lookup, diagnosis, contextfull: streaming ? null : contextNear, unrun, advisory, stale,
  };
  /* The first cue that is not put off: snoozing the one on screen must hand
     the turn to the next one, not leave the face with nothing to say. */
  const firstCue = (putOff: Partial<Record<CueId, number>>) =>
    liveCues(signals.current).find((one) => !heldBack(putOff[one.id], Date.now())) ?? null;
  const syncCue = () => setCue(firstCue(snoozedNow.current));
  const lastAnswer = useStore((s) => {
    const last = s.sessions.find((x) => x.id === s.activeSession)?.messages.at(-1);
    return last?.role === 'assistant' ? last.content.length : 0;
  });

  /* Still means three things say so: the person's own quiet switch, the system's
     reduced motion, and the app's Motion setting. Full is the person's own
     answer for the app, and it wins over the system's — the same words
     src/lib/responsive.ts gives the scroll — so only Reduced silences it, and
     the journeys the stylesheet draws follow the same rule (nono.css, app.css). */
  const still = () =>
    quiet ||
    document.documentElement.dataset.motion === 'reduced' ||
    (document.documentElement.dataset.motion !== 'full' && matchMedia('(prefers-reduced-motion: reduce)').matches);

  const later = (fn: () => void, ms: number) =>
    scheduleLater(() => live.current, timers.current, fn, ms);

  /* The project's facts, read when the chat opens and again when the face is
     asked: a tip about the branch is only worth saying while it is still true.
     The read is quiet, because nobody asked for it: a folder with no repository
     is not a failure to announce. */
  /* The checks the project can offer, read from the manifests it has at its
     root. The listing says which ones exist, so a folder is never probed with a
     request per manifest; the answer is kept per folder, because a check command
     does not change between two clicks on the face. */
  const checkFor = useRef<{ folder: string; command: string | null } | null>(null);
  const readChecks = (folder: string) => {
    if (checkFor.current?.folder === folder) { setChecks(checkFor.current.command); return; }
    void workspaceEntries(folder).then((entries) => {
      if (!live.current || getState().activeWorkspace !== folder) return;
      const present = (name: string) => entries.some((entry) => entry.path === name);
      /* Read in the order the command is chosen from, Deno last: the same
         preference `checkCommand` applies, so the first name is the one that
         speaks when a folder carries more than one manifest. */
      const names = ['package.json', 'pyproject.toml', 'Cargo.toml', 'Makefile', 'makefile', 'justfile', 'deno.json', 'deno.jsonc'].filter(present);
      if (!names.length) { checkFor.current = { folder, command: null }; setChecks(null); return; }
      /* A lockfile is never read as text: its name alone picks the manager the
         npm script runs through, so the tools the script names resolve. */
      const lockfiles = ['package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb'].filter(present);
      void Promise.all(names.map((name) => workspaceText(folder, name).then((text) => [name, text] as const)))
        .then((pairs) => {
          if (!live.current || getState().activeWorkspace !== folder) return;
          const read = (name: string) => pairs.find(([one]) => one === name)?.[1] ?? null;
          const command = checkCommand({
            packageJson: read('package.json'),
            deno: read('deno.json') ?? read('deno.jsonc'),
            pyproject: read('pyproject.toml'),
            cargo: read('Cargo.toml'),
            makefile: read('Makefile') ?? read('makefile'),
            justfile: read('justfile'),
          }, packageManager(lockfiles));
          checkFor.current = { folder, command };
          setChecks(command);
        });
    });
  };

  const readRepo = useCallback(() => {
    const folder = workspace;
    if (!folder) { setRepo(null); setChecks(null); return; }
    void workspaceGit(folder, true).then((info) => {
      /* The answer belongs to the folder that asked: a switch reads again, and
         the old answer arriving late must not bring its branch back. */
      if (!live.current || getState().activeWorkspace !== folder) return;
      setRepo(info?.repo ? { branch: info.branch, changed: info.changed ?? 0, files: info.files ?? [] } : null);
      /* Only a repository has a manifest worth asking for, and a plain folder
         would answer that probe with a 404 in the console for nothing. */
      if (!info?.repo) { setChecks(null); return; }
      readChecks(folder);
    }, () => { /* No host to answer: the conversation still has the floor. */ });
  }, [workspace]);
  useEffect(() => { readRepo(); }, [readRepo]);

  /* The person comes back to the window: if an answer finished while the page
     was hidden, one line says what it left. Only when nothing more urgent is
     already asking for them, and only once per answer. */
  const hiddenSince = useRef(0);
  const saidDigest = useRef<string | null>(null);
  /* The waiting chat, as the window's own listener sees it: a ref, because that
     listener outlives the render that set it. */
  const otherNow = useRef<Elsewhere | null>(null);
  otherNow.current = otherWaiting;
  /* The bubble that was open when the person left: a digest never talks over it. */
  const shownNow = useRef<Speech | null>(null);
  shownNow.current = speech;
  useEffect(() => {
    const onVisibility = () => {
      /* A screen beside the chat does not report on the chat: its tips are
         about what is in front of the person. */
      if (screen) return;
      if (document.visibilityState === 'hidden') { hiddenSince.current = Date.now(); return; }
      const since = hiddenSince.current;
      hiddenSince.current = 0;
      if (!since) return;
      const state = getState();
      const last = state.sessions.find((x) => x.id === state.activeSession)?.messages.at(-1);
      /* What the chat on screen left, and what the others finished: coming back
         to one chat is the usual case, and the rest would stay invisible. */
      const line = digestLine(digestOf(last));
      const fresh = !!last && Date.parse(last.at) >= since;
      const away = finishedElsewhere(state.sessions, state.activeSession, since);
      const text = [fresh ? line : null, elsewhereDigestLine(away)].filter(Boolean).join(' ');
      const key = `${fresh ? last?.id ?? '' : ''}:${away}`;
      if (!text || key === saidDigest.current) return;
      saidDigest.current = key;
      /* A failed reply, a card to answer or a question in another chat outranks
         the summary as the subject, so the line is added to it rather than
         replacing it: those are things only the person can settle, and the
         summary is the only place what finished meantime is said. A failure's
         bubble is already open — the failure opened it — and it is extended.
         A tip that is already open keeps the turn: it was asked for. */
      const current = cueFor(signals.current);
      if (current && (current.id === 'problem' || current.id === 'waiting' || current.id === 'other' || current.id === 'checks')) {
        const base = current.id === 'other' ? elsewhereLine(otherNow.current) : cueText(current.id, current.count);
        setSpeech({ kind: 'cue', cueId: current.id, text: `${base} ${text}`, action: current.action, detail: current.id === 'other' ? otherNow.current?.id : undefined, error: current.id === 'checks' ? checkErrorPrompt() ?? undefined : undefined });
        return;
      }
      if (shownNow.current) return;
      setSpeech({ kind: 'tip', text });
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  /* The person is here again: the lids come up and the idle wait starts over from
     now, so a pause drawn while asleep does not keep it dozing. */
  const wake = () => {
    lastTouch.current = Date.now();
    if (!asleepNow.current) return;
    asleepNow.current = false;
    setAsleep(false);
    restartIdle.current?.();
  };

  /* The eyes move by writing two lengths; the stylesheet does the travelling.
     The corner reads a third pair: the direction the look is going, at one
     length in every direction. The travel is longer downwards, so on its own a
     45deg pointer would round the top of the eye twice as much as the side. */
  const setLook = (x: number, y: number, dirX = x, dirY = y) => {
    const el = root.current;
    if (!el) return;
    el.style.setProperty('--nono-look-x', `${x.toFixed(2)}px`);
    el.style.setProperty('--nono-look-y', `${y.toFixed(2)}px`);
    const reach = Math.hypot(dirX, dirY);
    const unit = reach ? 6.4 / reach : 0;
    el.style.setProperty('--nono-point-x', `${(dirX * unit).toFixed(2)}px`);
    el.style.setProperty('--nono-point-y', `${(dirY * unit).toFixed(2)}px`);
  };

  /* A new message and a project change share one expression: the latest event extends it instead of an older timer ending it early. */
  const curiousFor = (ms = 1200) => {
    if (!live.current) return;
    setCurious(true);
    if (curiousTimer.current !== null) {
      window.clearTimeout(curiousTimer.current);
      timers.current.delete(curiousTimer.current);
    }
    curiousTimer.current = later(() => {
      curiousTimer.current = null;
      setCurious(false);
    }, ms);
  };

  function blinkOnce(duration = 120) {
    if (!live.current) return;
    /* The lids close and open in the time this blink was given, not in a fixed
       one: the stylesheet reads this for the scale transition. */
    root.current?.style.setProperty('--nono-blink', `${duration}ms`);
    setBlink(true);
    later(() => setBlink(false), duration);
  }

  function blinkTwice() {
    /* The face blinked on its own a moment ago: its pair covers the event too, and
       a pair of its own now would read as three and four lids in a row. The idle
       wait starts over, so the next blink of its own is a full wait away rather
       than standing in for the acknowledgement. */
    if (pairSettles(lastIdleAt.current, Date.now())) {
      restartIdle.current?.();
      return;
    }
    const pattern = blinkPattern();
    blinkOnce(pattern.first);
    later(() => blinkOnce(pattern.second), pattern.first + pattern.gap);
    /* The event's pair takes the turn. Starting the idle wait again from here is
       what keeps a blink of its own off the heels of the second lid: without it
       the idle timer kept running through the pair and a blink could land a few
       hundred milliseconds later, which reads as four lids in a row. */
    restartIdle.current?.();
  }

  function winkOnce() {
    if (!live.current) return;
    setWink(true);
    later(() => setWink(false), 300);
  }

  /* A file was read: the pair looks down its lines once. The turn is the face's
     own clock, one breath (the length --ns-t-choreo draws), so the chat only
     says a file was read — the next number asks again by itself. */
  useEffect(() => {
    if (!read || !live.current) return;
    setReadTurn(true);
    if (readClock.current) window.clearTimeout(readClock.current);
    readClock.current = later(() => {
      readClock.current = null;
      if (live.current) setReadTurn(false);
    }, READ_TURN);
    return () => {
      if (readClock.current) { window.clearTimeout(readClock.current); readClock.current = null; }
    };
  }, [read]);

  /* A search ran, and helpers started: each is one gesture, not a state. The
     count that rises asks for it; a chat that loads with old searches or helpers
     already there does not, because the first value only sets the mark. */
  const searchesMark = useRef(searches);
  const searchesSession = useRef(activeSession);
  useEffect(() => {
    const rose = searches > searchesMark.current;
    const switched = activeSession !== searchesSession.current;
    searchesMark.current = searches;
    searchesSession.current = activeSession;
    if (!live.current) {
      if (scanClock.current) { window.clearTimeout(scanClock.current); scanClock.current = null; }
      return;
    }
    /* The count went down, or the chat changed, inside the turn: the sweep this
       face started belongs to the old rise, so it is taken back rather than left
       running with no timer to end it. */
    if (!rose || switched) {
      if (scanClock.current) { window.clearTimeout(scanClock.current); scanClock.current = null; }
      setScanTurn(false);
      return;
    }
    setScanTurn(true);
    if (scanClock.current) window.clearTimeout(scanClock.current);
    scanClock.current = later(() => {
      scanClock.current = null;
      if (live.current) setScanTurn(false);
    }, READ_TURN);
    return () => {
      if (scanClock.current) { window.clearTimeout(scanClock.current); scanClock.current = null; }
    };
  }, [searches, activeSession]);
  const helpersMark = useRef(helpers);
  const helpersSession = useRef(activeSession);
  useEffect(() => {
    const rose = helpers > helpersMark.current;
    const switched = activeSession !== helpersSession.current;
    helpersMark.current = helpers;
    helpersSession.current = activeSession;
    if (!live.current) {
      if (helperClock.current) { window.clearTimeout(helperClock.current); helperClock.current = null; }
      return;
    }
    /* A helper that finished, or another chat, is not the rise this nod answers. */
    if (!rose || switched) {
      if (helperClock.current) { window.clearTimeout(helperClock.current); helperClock.current = null; }
      setHelperTurn(false);
      return;
    }
    setHelperTurn(true);
    if (helperClock.current) window.clearTimeout(helperClock.current);
    helperClock.current = later(() => {
      helperClock.current = null;
      if (live.current) setHelperTurn(false);
    }, READ_TURN);
    return () => {
      if (helperClock.current) { window.clearTimeout(helperClock.current); helperClock.current = null; }
    };
  }, [helpers, activeSession]);

  /* Settings → Nono settings can put the face back. The dialog clears the saved
     place and sends this event; the face returns to its own corner without a
     reload, and the next fit or drag starts from there. The side is read from
     where the face lands, so it waits for the new place the way fitToChat does. */
  useEffect(() => {
    const back = () => {
      shiftCommitted.current = { x: 0, y: 0 };
      setShift({ x: 0, y: 0 });
      /* The reset in Settings also forgets what was learned and said: the face
         starts over without a reload. */
      tipState.current = readTipState();
      setSaid(readSaid());
      memoryRecorded.current = '';
      setMemoryBook(readMemory());
      setSpeech(null);
      setSnoozed(readSnoozed());
      later(() => readSide(), 0);
    };
    window.addEventListener(NONO_RESET, back);
    return () => window.removeEventListener(NONO_RESET, back);
  }, []);

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      for (const id of timers.current) window.clearTimeout(id);
      timers.current.clear();
      curiousTimer.current = null;
    };
  }, []);

  /* The blink keeps going when the system asks for less motion: the lid still
     comes down, as a fade in the stylesheet instead of a squash, so the eyes go
     on saying they are awake without anything travelling. Only the person's own
     Quiet switch stops it, because that one is about Nono, not about motion. */
  useEffect(() => {
    if (quiet) return;
    let stopped = false;
    let pending = 0;
    const schedule = () => {
      pending = later(() => {
        if (stopped) return;
        /* One blink, drawn whole: a single lid most of the time, a pair now and
           then, a slow one once in a while. Nothing about it repeats, so the
           rhythm never settles into a tick. */
        const episode = idleBlink();
        lastIdleAt.current = Date.now();
        blinkOnce(episode.first);
        if (episode.lids === 2) later(() => { if (!stopped) blinkOnce(episode.second); }, episode.first + episode.gap);
        schedule();
      }, sleepyDelay(nextBlinkDelay(), asleepNow.current));
    };
    /* The wait, from now: an event double blink calls this so its pair is not
       followed straight away by the idle one. */
    restartIdle.current = () => {
      if (stopped) return;
      window.clearTimeout(pending);
      timers.current.delete(pending);
      schedule();
    };
    schedule();
    return () => {
      stopped = true;
      restartIdle.current = null;
      window.clearTimeout(pending);
      timers.current.delete(pending);
    };
  }, [quiet]);

  /* Sleep: after SLEEP_AFTER with no message, no answer and no gesture, the lids
     rest half way down and the idle blink stretches. Any gesture wakes it, and so
     does the conversation. The watch is a chain of ticks on the component's own
     timers, so it goes with them and never outlives the face. */
  useEffect(() => {
    if (quiet) {
      asleepNow.current = false;
      setAsleep(false);
      return;
    }
    let stopped = false;
    const gestures: (keyof WindowEventMap)[] = ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart'];
    const here = () => wake();
    for (const name of gestures) window.addEventListener(name, here, { passive: true });
    const watch = () => {
      if (stopped || !live.current) return;
      const sleep = !streamingNow.current && sleepsAt(lastTouch.current, Date.now());
      if (sleep !== asleepNow.current) {
        asleepNow.current = sleep;
        setAsleep(sleep);
        restartIdle.current?.();
        /* The lid comes down slowly as it goes and lifts again as it wakes. */
        blinkOnce(sleep ? 260 : 160);
      }
      later(watch, 1000);
    };
    watch();
    return () => {
      stopped = true;
      for (const name of gestures) window.removeEventListener(name, here);
    };
  }, [quiet]);

  useEffect(() => () => { if (hide.current) window.clearTimeout(hide.current); }, []);

  /* The signals the cue is drawn from. They are listeners rather than props:
     the selection and the scroll are the page's, not the chat's state. */
  useEffect(() => {
    /* Words picked in the transcript: the eyes go there and the pair shows
       curiosity, the way it does at a new message. */
    const onSelect = () => {
      const selection = window.getSelection();
      if (!selection || selection.isCollapsed || selection.toString().trim().length < 4) return;
      const box = selection.getRangeAt(0).getBoundingClientRect();
      if (!box.width && !box.height) return;
      curiousFor(900);
      aimAt.current(box.left + box.width / 2, box.top + box.height / 2);
    };
    const onCopy = () => {
      signals.current.copied = true;
      syncCue();
      winkOnce();
      later(() => { signals.current.copied = false; syncCue(); }, 4000);
    };
    document.addEventListener('selectionchange', onSelect);
    document.addEventListener('copy', onCopy);
    return () => {
      document.removeEventListener('selectionchange', onSelect);
      document.removeEventListener('copy', onCopy);
    };
  }, []);

  useEffect(() => { syncCue(); }, [problem, away, waiting, toolFault, done, modelNotice, queued, sandbox?.errors, checkRun?.at, checkRun?.acknowledged, lastReplyAt, lastReplyFiles, lookup?.query ?? '', lookup?.kind ?? '', prefs.webLookup, diagnosis?.signature ?? '', prefs.diagnosis, contextNear ?? '', unrun ?? '', advisory ? advisoryKey(advisory) : '', stale ? stale.key : '', prefs.anticipation]);

  /* A long answer only matters while it is the last thing said, and "long" is
     measured on the page: more than a screen and a half, whatever it holds. */
  useEffect(() => {
    const long = isLongReply(document.querySelector('.chat__inner')?.lastElementChild ?? null, window.innerHeight);
    wake();
    if (long === signals.current.long) return;
    signals.current.long = long;
    syncCue();
  }, [lastAnswer, lastMessage]);

  /* A reply fails: this is the one thing Nono says without being asked. The cue
     stays until the person closes it; only tips close themselves. With a
     diagnosis of the same kind of failure it opens that first, once per
     signature, and the plain failure cue stays behind it in the queue. */
  const openedDiagnosis = useRef('');
  useEffect(() => {
    if (!problem) { openedDiagnosis.current = ''; return; }
    if (!live.current) return;
    if (diagnosis && openedDiagnosis.current !== diagnosis.signature) {
      openedDiagnosis.current = diagnosis.signature;
      setSpeech(cueSpeechOf({ id: 'diagnosis', action: 'diagnose', diagnosis }));
      return;
    }
    /* Silence does not hide a failure: it is the one thing that needs a person. */
    setSpeech(cueSpeechOf({ id: 'problem', action: 'retry' }));
  }, [problem, failure, diagnosis?.signature]);

  /* Nothing is asking for the eyes, so they wander: up, down or to a side, a
     glance now and then, coming back to the middle in between, rather than a
     stare fixed on nothing. The pointer, the composer or a held target stop it
     at once, and the glance is drawn again every time. */
  useEffect(() => {
    if (still()) return;
    let stopped = false;
    let pending = 0;
    const queue = (fn: () => void, ms: number) => { pending = later(fn, ms); };
    const wander = () => {
      if (stopped) return;
      const quiet = !typing.current && !held.current && Date.now() - lastPointerAt.current > 1200;
      if (quiet) {
        const glance = idleGlance();
        const token = aimToken.current + 1;
        aimToken.current = token;
        setLook(glance.x, glance.y);
        queue(() => {
          if (!stopped && aimToken.current === token && !typing.current && !held.current) setLook(0, 0);
        }, 620 + Math.random() * 900);
      }
      queue(wander, 1500 + Math.random() * 2200);
    };
    queue(wander, 1600);
    return () => {
      stopped = true;
      window.clearTimeout(pending);
      timers.current.delete(pending);
    };
  }, [quiet]);

  /* Quiet was just asked for: the eyes come back to the middle, and the guards in
     the gaze effect below keep them there. */
  useEffect(() => {
    if (!quiet) return;
    setLook(0, 0);
    root.current?.style.setProperty('--nono-tilt', '0deg');
    root.current?.style.setProperty('--nono-rise', '0px');
  }, [quiet]);

  /* The gaze, in priority order: the composer while someone types, a held
     target (a new message, the project), then the pointer. A hold expires on its
     own and gives the eyes back to wherever the pointer is. */
  useEffect(() => {
    /* Where the face sits is read once here, on mount, and again when a drag
       ends: a look from the pointer says nothing about the side, so it does not
       query the chat on every move. */
    readSide();
    /* The conversation and the work are leaned at the old way, the eye on their
       side rising. The pointer asks for a tip of its own: towards the corner it
       is in, so its near eye goes down when it is below and up when it is above
       instead of always rising, and the lean reads with the travel. */
    const aim = (x: number, y: number, source: 'target' | 'pointer' = 'target') => {
      const el = face.current;
      if (!el || quiet) return;
      const box = el.getBoundingClientRect();
      const centerX = box.left + box.width / 2;
      const look = gaze(x - centerX, y - (box.top + box.height / 2));
      /* The eye is its own pupil: it travels inside the place it holds, and the
         pair leans a little towards what it is looking at. Typing leans further. */
      const weight = typing.current ? 1 : 0.82;
      const shift = eyeShift(look.x, look.y, weight);
      aimToken.current += 1;
      /* The lean is written twice, the same amount: `--nono-tilt` keeps its
         sign, for the moods that lean with the look, and `--nono-lean` is the
         amount alone, because the curious expression leans with the side the
         narrowed eye already follows (see nono.css). The travel is written
         turned back by the lean, because the lean is painted on the pair the
         eye sits in: without it the gaze misses the pointer by the lean's own
         angle. */
      const tilt = source === 'pointer' ? pointerLean(look.x, look.y, weight) : leanTilt(look.x, weight);
      const aimed = aimedLook(shift, tilt);
      const dir = aimedLook({ x: x - centerX, y: y - (box.top + box.height / 2) }, tilt);
      setLook(aimed.x, aimed.y, dir.x, dir.y);
      root.current?.style.setProperty('--nono-tilt', `${tilt}deg`);
      root.current?.style.setProperty('--nono-lean', `${Math.abs(tilt)}deg`);
      root.current?.style.setProperty('--nono-rise', `${((look.y / 5) * 2.2 * weight).toFixed(2)}px`);
    };
    const atChat = () => {
      const chat = document.querySelector('.chat');
      if (!chat) return;
      const box = chat.getBoundingClientRect();
      aim(box.left + box.width / 2, box.top + box.height / 2);
    };
    const aimFocus = () => {
      const focus = gazePriority({
        typing: typing.current,
        message: held.current === 'message',
        project: held.current === 'project',
        pointer: !!pointer.current,
      });
      if (focus === 'typing') atChat();
      else if ((focus === 'message' || focus === 'project') && holdPoint.current) aim(holdPoint.current.x, holdPoint.current.y);
      else if (focus === 'pointer' && pointer.current) aim(pointer.current.x, pointer.current.y, 'pointer');
    };
    aimAt.current = aim;
    lookAt.current = (element, ms = 1100, kind = 'message') => {
      if (!element) return;
      const box = element.getBoundingClientRect();
      held.current = kind;
      holdPoint.current = { x: box.left + box.width / 2, y: box.top + Math.min(box.height / 2, 150) };
      if (hold.current) window.clearTimeout(hold.current);
      aimFocus();
      hold.current = window.setTimeout(() => {
        if (!live.current) return;
        hold.current = null;
        held.current = null;
        holdPoint.current = null;
        aimFocus();
      }, ms);
    };
    const onPointer = (event: PointerEvent) => {
      pointer.current = { x: event.clientX, y: event.clientY };
      lastPointerAt.current = Date.now();
      if (gazePriority({ typing: typing.current, message: held.current === 'message', project: held.current === 'project', pointer: true }) === 'pointer') aim(event.clientX, event.clientY, 'pointer');
    };
    const onFocusIn = (event: FocusEvent) => {
      if (!(event.target instanceof Element) || !event.target.closest('.composer')) return;
      typing.current = true;
      setTypingActive(true);
      aimFocus();
    };
    const onFocusOut = (event: FocusEvent) => {
      if (!(event.target instanceof Element) || !event.target.closest('.composer')) return;
      typing.current = false;
      setTypingActive(false);
      aimFocus();
      if (!pointer.current) {
        /* Nothing to look at any more: back to the middle, until something asks. */
        setLook(0, 0);
        root.current?.style.setProperty('--nono-tilt', '0deg');
        root.current?.style.setProperty('--nono-rise', '0px');
      }
    };
    window.addEventListener('pointermove', onPointer, { passive: true });
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);
    return () => {
      window.removeEventListener('pointermove', onPointer);
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
      if (hold.current) window.clearTimeout(hold.current);
      hold.current = null;
      held.current = null;
      holdPoint.current = null;
    };
  }, [quiet]);

  /* The chat's width changes without the window: the artifact panel takes a
     column beside it, and the face's corner moves with the column. The saved
     place is fitted back between the new edges and the side is read again, so
     the pose still agrees with the chat it now sits in. */
  useEffect(() => {
    const column = root.current?.closest('.chatcol');
    if (!column) return;
    const refit = () => { fitToChat(); readSide(); };
    refit();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(refit);
    observer?.observe(column);
    window.addEventListener('resize', refit);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', refit);
    };
  }, []);

  /* A message lands: look at it. The conversation is the thing being discussed,
     so the eyes go there before they go back to the pointer. */
  useEffect(() => {
    if (!lastMessage || lastMessage === seenMessage.current) return;
    seenMessage.current = lastMessage;
    wake();
    curiousFor();
    lookAt.current(document.querySelector('.chat__inner')?.lastElementChild ?? null, 1100);
  }, [lastMessage]);

  /* The project changes: look at the workspace, and acknowledge it with a blink. */
  useEffect(() => {
    if (workspace === seenWorkspace.current) return;
    seenWorkspace.current = workspace;
    wake();
    const row = projectAnchor();
    curiousFor();
    lookAt.current(row, 1200, 'project');
    blinkTwice();
  }, [workspace]);

  /* A reply starts or ends: follow the transcript, then blink twice when it is done. */
  useEffect(() => {
    if (streaming === wasStreaming.current) return;
    wasStreaming.current = streaming;
    wake();
    const last = document.querySelector('.chat__inner')?.lastElementChild ?? document.querySelector('.chat');
    if (streaming) lookAt.current(last, 1500);
    else blinkTwice();
  }, [streaming]);

  /* An approval card appears: the pair lifts its look to it once, for a breath,
     and then the waiting pose holds. The card is the reason for the look, so the
     eyes point at it rather than at the pointer, and a dock that stays open is
     the state, not a second gesture. */
  useEffect(() => {
    const raise = raisesForCard(waiting, raisedFor.current);
    raisedFor.current = waiting;
    if (!raise || !live.current) return;
    wake();
    lookAt.current(document.querySelector('.approvaldock'), WAITING_LOOK, 'message');
  }, [waiting]);

  /* The sentence a cue says: the engine's own words for a model, the catalogue's
     for the rest, so the bubble can hold on to it once it is open. */
  const cueText = (id: Exclude<CueId, 'other' | 'diagnosis'>, count?: number, detail?: string) => {
    /* The code the run left is the news, not that it ended. */
    if (id === 'checks') return checkRun && !checkRun.ok
      ? tr('The checks failed (exit {0}).', [checkRun.exitCode ?? '?'])
      : tr('The checks passed.');
    /* The offer shows the exact words that would be searched. */
    if (id === 'lookup') return tr('Look this up on the web: {0}', [detail ?? '']);
    /* Anticipation shows its own number: how full the window is, as the chip says it. */
    if (id === 'unrun') return tr('Files changed and the checks have not run. Run them?');
    if (id === 'contextfull') return tr('The context is {0}% full. Summarise the older messages?', [detail ?? '']);
    return tr(id === 'model' ? modelNotice || 'A model is downloading' : CUE_TEXT[id], id === 'changes' ? [count ?? 0] : undefined);
  };

  /* What a diagnosis says: what happened before, the cause, what worked then and
     where each part came from. The sources are named with their own data, never
     invented: an earlier chat count, the check run with its command and result,
     and a web lookup's query. */
  const diagnosisSourceText = (source: DiagnosisSource) => source.kind === 'history'
    ? (source.chat ? tr('history ({0}, {1}x)', [source.chat, String(source.count)]) : tr('history ({0}x)', [String(source.count)]))
    : source.kind === 'checks'
      ? (source.ok ? tr('checks ({0}, passed)', [source.command]) : tr('checks ({0}, failed)', [source.command]))
      : tr('web lookup: {0}', [source.query]);
  const diagnosisSolutionText = (solution: DiagnosisSolution | null) => solution === null
    ? tr('No fix recorded here yet.')
    : solution.kind === 'checks'
      ? tr('What worked then: the checks passed ({0}).', [solution.command])
      : tr('What worked then: a later reply finished without errors.');
  const diagnosisText = (found: Diagnosis) =>
    `${tr('This happened before ({0}x). Cause: {1}.', [String(found.seenBefore), found.cause])} ${diagnosisSolutionText(found.solution)} ${tr('Sources: {0}', [found.sources.map(diagnosisSourceText).join(' · ')])}`;
  const diagnosisAsk = (found: Diagnosis) => `${diagnosisText(found)} ${tr('What should I try next?')}`;

  /* Why Nono offers the lookup, in the bubble's own line. */
  const lookupWhy = (kind?: WebLookupKind) => kind === 'version'
    ? tr('A newer version was mentioned.')
    : kind === 'docs'
      ? tr('The question asks how something works.')
      : tr('An error this chat does not know.');

  /* What to say about an answer waiting out of sight: one chat is named, several
     are counted, and the button opens the one waiting longest. */
  const elsewhereLine = (wait: Elsewhere | null) =>
    wait && wait.count > 1
      ? tr('{0} chats are waiting for your answer', [wait.count])
      : tr('Another chat is waiting for your answer: {0}', [wait?.title ?? '']);

  /* What a failed run printed, as the request the chat can start from. Only a
     failure has a tail; a pass has nothing to look into. */
  const checkErrorPrompt = () =>
    checkRun && !checkRun.ok && checkRun.tail
      ? tr('The checks failed with exit {0}. This is the end of what they printed:\n\n{1}\n\nFind the cause and fix it.', [checkRun.exitCode ?? '?', checkRun.tail])
      : null;

  /* What a dependency's public notice says: package, version, notice id and its
     public address, so the source is named in the bubble and not only behind
     the button. */
  const advisoryText = (hit: AdvisoryHit) => {
    const first = hit.advisories[0];
    return tr('Security notice for {0}@{1}: {2} ({3})', [hit.name, hit.version, first.id, first.url]);
  };

  /* Everything a cue has to say, with its why and the detail its button needs:
     the click and the failure that opens by itself say the same thing. */
  const cueSpeechOf = (which: Cue): Speech => {
    const base = which.id === 'other'
      ? elsewhereLine(otherWaiting)
      : which.id === 'diagnosis' && which.diagnosis ? diagnosisText(which.diagnosis)
        : which.id === 'advisory' && signals.current.advisory ? advisoryText(signals.current.advisory)
          : which.id === 'stale' && signals.current.stale ? tr('A question in {0} has waited over a day.', [signals.current.stale.title])
            : cueText(which.id as Exclude<CueId, 'other' | 'diagnosis'>, which.count, which.detail);
    /* The proposal is written down once, when it is shown: the log is what the
       person reviews and clears, and what says the offer was taken. */
    if (which.id === 'lookup' && which.detail) addWebLog({ kind: signals.current.lookup?.kind ?? 'error', query: which.detail });
    logNotice(which.id, 'cue', 'shown');
    return {
      kind: 'cue',
      cueId: which.id,
      /* A failed reply is worth more than its own line: the chat blocked out of
         sight is added beside it, since nothing else will say it. */
      text: which.id === 'problem' && otherWaiting ? `${base} ${elsewhereLine(otherWaiting)}` : base,
      action: which.action,
      detail: which.id === 'other' ? otherWaiting?.id ?? undefined
        : which.id === 'diagnosis' && which.diagnosis ? diagnosisAsk(which.diagnosis)
          : which.id === 'advisory' && signals.current.advisory ? advisoryQuery(signals.current.advisory)
            : which.id === 'stale' && signals.current.stale ? signals.current.stale.id
              : which.id === 'rerun' || which.id === 'lookup' || which.id === 'unrun' || which.id === 'contextfull' ? which.detail : undefined,
      ask: which.id === 'waiting' ? answerable(firstAsk) ?? undefined : undefined,
      error: which.id === 'checks' ? checkErrorPrompt() ?? undefined : undefined,
      failure: which.id === 'problem' && failure ? failure : undefined,
      why: which.id === 'problem'
        ? tr('The last reply failed.')
        : which.id === 'waiting'
          ? tr('It is waiting above the composer.')
          : which.id === 'lookup'
            ? lookupWhy(signals.current.lookup?.kind)
            : which.id === 'diagnosis'
              ? `${tr('The same failure happened before in this project.')}${signals.current.diagnosis?.webPossible ? ` ${tr('A web lookup from the lookup offer may still help.')}` : ''}`
              : which.id === 'unrun'
                ? tr('No check has run since the last answer changed files.')
                : which.id === 'contextfull'
                  ? tr('The context window is nearly full.')
                  : which.id === 'advisory' && signals.current.advisory
                    ? tr('Public advisory from OSV: {0}', [signals.current.advisory.advisories[0].summary])
                    : which.id === 'stale'
                      ? tr('That wait has been open for more than a day.')
                      : undefined,
    };
  };

  /* The cues on offer right now, in the order one is said, with the ones put off
     left out. The first is the cue the face carries; the rest are counted. */
  const cueList = () => liveCues(signals.current).filter((one) => !heldBack(snoozed[one.id], Date.now()));

  /* Put a cue off for a while: it comes back as itself, with the same button. */
  function snoozeFor(id: CueId) {
    logNotice(id, 'cue', 'snoozed');
    const next = { ...snoozed, [id]: Date.now() + SNOOZE_MS };
    setSnoozed(next);
    /* The wait outlives the page: a reload must not bring back what was put off. */
    writeSnoozed(next);
    setCue(firstCue(next));
    later(() => {
      setSnoozed((was) => {
        const back = { ...was };
        writeSnoozed(back);
        return back;
      });
      /* The wait is over: a cue that was put off can have the turn again. */
      syncCue();
    }, SNOOZE_MS + 50);
  }

  /* A cue about the conversation when there is one, a general tip otherwise. */
  function speak() {
    /* Silence holds every word but a failure and a question to answer: those two
       are the reason silence can be safe, so they still break it. */
    const urgent = !!liveCue && (liveCue.id === 'problem' || liveCue.id === 'waiting');
    if (!live.current || (silent && !urgent)) return;
    left.current = TIP_LIFETIME;
    /* One rotation for the chat and the other screens: the pool changes, the
       way a tip is chosen, counted and put away does not. */
    const sayTip = (pool: Tip[]) => {
      const open = pool.filter((one) => !isTipMuted(prefs, one.key));
      const usable = open.length ? open : pool;
      const ignored = tipState.current.ignored ?? {};
      const ledger: NoticeLedger = prefs.noticeLog ? readLedger() : {};
      const at = Date.now();
      const step = nextTipIndex(
        usable.length, tipState.current, Math.random,
        (i) => (ignored[usable[i].key] ?? 0) >= TIP_TIRED || tipResting(tipState.current, usable[i].key)
          || (prefs.noticeLog && noticeResting(ledger[usable[i].key], at)),
        prefs.noticeLog ? (i) => noticeWeight(ledger[usable[i].key]) : undefined,
      );
      const next = usable[step.index];
      tipState.current = { ...step.state, ignored: { ...ignored, [next.key]: (ignored[next.key] ?? 0) + 1 } };
      writeTipState(tipState.current);
      setSpeech({ kind: 'tip', key: next.key, text: next.text, action: next.action, detail: next.detail, why: next.why });
      logNotice(next.key, 'tip', 'shown');
    };
    if (liveCue) {
      setSpeech(cueSpeechOf(liveCue));
    } else if (screen) {
      /* The other screens rotate their own advice: the chat's tips would point
         at a composer that is not here. */
      sayTip(surfaceTips(surface));
    } else {
      /* What just happened comes first — a failed step, a window almost full —
         once, so the same situation does not repeat itself on every click. */
      const situational = situationalTip({ tight, full, messages: messageCount, busy: streaming });
      if (situational && !isTipMuted(prefs, situational.key) && !said.situations.includes(situational.key)) {
        remember({ situations: [...said.situations, situational.key].slice(-SAID_SITUATIONS) });
        setSpeech({ kind: 'tip', key: situational.key, text: situational.text, action: situational.action, detail: situational.detail, why: situational.why });
        logNotice(situational.key, 'tip', 'shown');
      } else if (offer) {
        /* The project itself: the branch and the work that is not committed, the
           command that checks it, or a failure its memory still owes. The offer
           writes the request, so the next step starts from what is really there. */
        remember(offer.kind === 'repo' ? { repo: offer.text } : offer.kind === 'checks' ? { checks: offer.text } : { memory: offer.saidKey ?? offer.text });
        setSpeech({ kind: 'tip', key: offer.kind, text: offer.text, action: offer.action, detail: offer.detail, ...(offer.kind === 'memory' ? { why: tr('Remembered in this browser only.') } : {}) });
        logNotice(`offer:${offer.kind}`, 'offer', 'shown');
      } else {
        /* A tip the person put away, or ignored three times, is not said again:
           the rotation reads what is left, and comes back only if nothing is. */
        sayTip(tips());
      }
    }
    readRepo();
    winkOnce();
  }

  /* The transcript inside Nono's own column. A page can hold more than one
     chat screen, so the face follows the column it sits in rather than the
     first `.chat` in the document. */
  function chatOf() {
    return root.current?.closest('.chatcol')?.querySelector<HTMLElement>('.chat') ?? null;
  }

  /* Which side of the conversation Nono is on, from the chat's centre and its
     own. The attribute is written only when the side changes, so a look that
     repeats the same side writes nothing. */
  function readSide() {
    const el = face.current;
    const pane = chatOf();
    if (!el || !pane || !root.current) return;
    const box = el.getBoundingClientRect();
    const chat = pane.getBoundingClientRect();
    const side = sideOf(chat.left + chat.width / 2 - (box.left + box.width / 2));
    if (side === sideNow.current) return;
    sideNow.current = side;
    root.current.dataset.side = side;
  }

  /**
   * Where the face may sit between the chat's edges, leaving the count's chip
   * its room on the side the face is on.
   *
   * The chip hangs outside the face (`inset-inline-*: calc(100% + 1px)` in
   * nono.css), so an edge that stopped at the face's own border left the badge
   * past the window: at 320 px the `9+` chip read −19 px. The room is reserved
   * on the side the face is heading to, and nothing when no chat waits, since
   * the chip is what takes it.
   */
  function edges(left: number, width: number, chat: DOMRect | null): { min: number; max: number } {
    const base = chat
      ? { min: chat.left + 4, max: chat.right - width - 4 }
      : { min: 8, max: window.innerWidth - width - 8 };
    const chip = badge.current?.getBoundingClientRect().width ?? 0;
    if (!chip) return base;
    const room = chip + 1;
    const middle = (chat ? chat.left + chat.width / 2 : window.innerWidth / 2) - (left + width / 2);
    return sideOf(middle) === 'left'
      ? { min: base.min + room, max: base.max }
      : { min: base.min, max: base.max - room };
  }

  /* The saved shift is relative to the face's corner, so a chat that has got
     narrower since it was written — a window resize, the artifact panel taking
     its column — can leave the face outside it. This pulls it back between the
     chat's edges with the same clamp a drag uses, keeps that as the place it
     will return to, and asks for the side once the new place is on screen. */
  function fitToChat() {
    const el = face.current;
    const pane = chatOf();
    if (!el || !pane) return;
    const box = el.getBoundingClientRect();
    const chat = pane.getBoundingClientRect();
    if (!chat.width) return;
    /* The correction is painted, but the shift is written in the page's own
       units: a scaled page paints the face at scale × shift, so the delta is
       turned back before it is added. The base is the place React last
       committed, so a second fit in the same turn lands on the same place
       instead of adding the correction twice. */
    const scale = el.offsetWidth ? box.width / el.offsetWidth : 1;
    const current = shiftCommitted.current;
    /* Two passes: the side, and so the edge that loses the chip's room, depends
       on where the face lands. */
    const first = edges(box.left, box.width, chat);
    const settled = edges(Math.min(Math.max(first.min, box.left), first.max), box.width, chat);
    const left = Math.min(Math.max(settled.min, box.left), settled.max);
    const delta = left - box.left;
    if (Math.abs(delta) < 0.5) return;
    const next = { x: current.x + delta / scale, y: current.y };
    setShift(next);
    try { localStorage.setItem(SHIFT_KEY, JSON.stringify(next)); localStorage.setItem(SHIFT_CORNER_KEY, prefs.corner); } catch { /* Private mode: it is still fitted, it just is not remembered. */ }
    /* Where the face ends up decides the side, and React puts it there after
       this turn: the read waits for the committed place, not this one. */
    later(() => readSide(), 0);
  }

  function startDrag(event: React.PointerEvent<HTMLButtonElement>) {
    if (event.button !== 0) return;
    const el = face.current;
    if (!el) return;
    const box = el.getBoundingClientRect();
    drag.current = {
      id: event.pointerId, startX: event.clientX, startY: event.clientY,
      left: box.left, top: box.top, shiftX: shift.x, shiftY: shift.y,
      moved: false, next: shift,
    };
    el.setPointerCapture(event.pointerId);
  }

  function moveDrag(event: React.PointerEvent<HTMLButtonElement>) {
    const current = drag.current;
    const el = face.current;
    if (!current || current.id !== event.pointerId || !el) return;
    const dx = event.clientX - current.startX, dy = event.clientY - current.startY;
    if (!current.moved && Math.hypot(dx, dy) < 4) return;
    current.moved = true;
    const width = el.offsetWidth, height = el.offsetHeight;
    /* Sideways the face stays between the conversation's own edges: it belongs
       to the chat, so a drag never leaves it out over the sidebar or the page.
       Up and down it keeps the window's margin, as it always did. */
    const chat = chatOf()?.getBoundingClientRect() ?? null;
    /* Once for the edge it is heading to, once for the side it then sits on: the
       chip's room is taken from the side that ends up holding it. */
    const wanted = current.left + dx;
    const first = edges(wanted, width, chat);
    const settled = edges(Math.min(Math.max(first.min, wanted), first.max), width, chat);
    const left = Math.min(Math.max(settled.min, wanted), settled.max);
    const top = Math.min(Math.max(8, current.top + dy), window.innerHeight - height - 8);
    current.next = { x: current.shiftX + left - current.left, y: current.shiftY + top - current.top };
    setShift(current.next);
  }

  function endDrag(event: React.PointerEvent<HTMLButtonElement>) {
    const current = drag.current;
    if (!current || current.id !== event.pointerId) return;
    drag.current = null;
    face.current?.releasePointerCapture?.(event.pointerId);
    /* The drag moved the face: the side it now sits on is read again. */
    readSide();
    if (!current.moved) return;
    dragged.current = true;
    blinkTwice();
    try { localStorage.setItem(SHIFT_KEY, JSON.stringify(current.next)); localStorage.setItem(SHIFT_CORNER_KEY, prefs.corner); } catch { /* Private mode: it still moves, it just is not remembered. */ }
  }

  const list = tips();

  /* Before the keys were fixed, a hidden tip was saved as the sentence the
     language showed. Those words are turned back into the key, so the same
     advice stays hidden in every language and not only in that one. */
  useEffect(() => {
    const keys = [...list.map((one) => one.key), 'repo', 'checks', 'memory'];
    const fixed = prefs.muted.map((value) => keys.includes(value) ? value : keys.find((key) => tr(key) === value) ?? value);
    if (fixed.some((value, i) => value !== prefs.muted[i])) setNonoPrefs({ muted: [...new Set(fixed)] });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* Alt+N is the face's own key: it opens the next thing to say, and closes what
     is open. The face is a button, but the person should not have to find it. */
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.key.toLowerCase() !== 'n') return;
      event.preventDefault();
      if (speech) { setSpeech(null); return; }
      speak();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [speech, silent, liveCue?.id]);

  const shown = speech;
  const open = shown !== null;
  /* The cues queued behind the one on screen: the bubble says how many, and the
     Next button walks them without closing and asking the face again. */
  const waitingCues = cueList();
  const cueMore = Math.max(0, waitingCues.length - 1);
  const nextCue = () => {
    if (!waitingCues.length) return;
    const at = shown?.kind === 'cue' ? waitingCues.findIndex((one) => one.id === shown.cueId) : -1;
    const next = waitingCues[(at + 1) % waitingCues.length];
    setSpeech(cueSpeechOf(next));
  };
  const liveIds = waitingCues.map((one) => one.id);

  /* The reason the bubble was opened for. When it ends — the reply is retried
     and succeeds, the download finishes, the sandbox error is dismissed — the
     bubble closes: a tip says itself and goes on its own clock, but a cue is
     about a state, and a stale one is a lie. A cue still waiting behind the one
     on screen keeps its own turn. This is the only thing that closes a cue;
     there is no lifetime for it. */
  const reason = shown?.kind === 'cue' ? shown.cueId : null;
  useEffect(() => {
    if (cueEnded(reason, liveIds)) setSpeech(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reason, liveIds.join('|')]);

  /* A tip closes itself only while nobody is reading it: the countdown holds
     while the pointer is on the bubble (or on the face it sits on) and while the
     keyboard is inside, and picks up what was left when they leave. A cue is
     never on this clock — it goes away when the person says so. */
  /* Focus counts inside the bubble only: the face keeps the keyboard after a click
     (or an Enter), and pausing on that would hold every tip forever. */
  const reading = over || focused;
  /* The tip on screen, by index: a cue gives null here and so never gets a clock. */
  const tipShown = shown?.kind === 'tip' ? shown.text : null;
  /* The wait is decided in one pure place; this effect only arms and disarms it.
     Coming back from a pause re-arms what the last one left behind. */
  const wait = tipWait(tipShown, reading, left.current);
  useEffect(() => {
    if (wait === null) return;
    const started = Date.now();
    hide.current = window.setTimeout(() => setSpeech(null), wait);
    return () => {
      if (hide.current !== null) window.clearTimeout(hide.current);
      hide.current = null;
      left.current = whatIsLeft(wait, Date.now() - started);
    };
  }, [wait, reading, tipShown]);

  /* The bubble went away: the pointer and the keyboard flags belonged to it, and
     a bubble that unmounts under them leaves no event to clear them. */
  useEffect(() => {
    if (!open) {
      setOver(false);
      setFocused(false);
    }
  }, [open]);

  /* Esc, or a click anywhere else, puts the bubble away the way every other
     panel closes: the X is no longer the only way out. */
  useEffect(() => {
    if (!open) return;
    /* Esc closes it and hands the keyboard back to the face: a bubble that
       vanishes under the focus leaves the person nowhere. */
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setSpeech(null);
      face.current?.focus();
    };
    const onDown = (event: PointerEvent) => {
      const el = root.current;
      if (el && event.target instanceof Node && el.contains(event.target)) return;
      setSpeech(null);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown, true);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onDown, true);
    };
  }, [open]);

  /* The project's offer, if it has one to make: the branch and the work that is
     not committed, or the check command. It is the sentence and the words it
     writes, so the bulb beside the face and the tip agree on whether it exists. */
  const repoText = repoLine(repo);
  const checksText = checks ? tr('The checks are {0}. Run them?', [checks]) : null;
  /* A failure still pending in this project: the one notice its memory earns on
     this opening. Said once per failure, and silent when the person hid it. */
  const remembered = !screen && prefs.projectMemory && workspace ? pendingMemory(memoryBook.projects[workspace]) : null;
  const memoryAsk = (notice: MemoryNotice) => notice.cause
    ? tr('Earlier in this project a step failed: {0} The cause was: {1}. Is it still there, and what is the next step?', [notice.summary, notice.cause])
    : tr('Earlier in this project a step failed: {0} Is it still there, and what is the next step?', [notice.summary]);
  /* The last answer's own clock, and the files it changed: together they say
     whether a green is older than the code it was meant to cover. */
  const offer: { kind: 'repo' | 'checks' | 'memory'; text: string; action: CueAction; detail: string; saidKey?: string } | null =
    canAsk && !streaming && repo && repoText && repoText !== said.repo
        ? { kind: 'repo', text: repoText, action: 'review', detail: reviewPrompt(repo) }
        /* The check offer carries the command itself: the button runs it in the
           terminal, where the output can be watched and stopped, and no turn of the
           model is spent on what the machine can answer. */
        /* A check runs in the terminal and asks nothing of the model, so it is
           offered even when no model is loaded: it is the one answer the machine
           can still give. */
        : !streaming && checks && checksText && checksText !== said.checks
          ? { kind: 'checks', text: checksText, action: 'checks', detail: checks }
          /* The memory notice is the project's own history, so it waits below the
             work that is on disk now; the person decides whether to ask about it. */
          : !streaming && remembered && remembered.key !== said.memory && !isTipMuted(prefs, 'memory')
            ? { kind: 'memory', text: tr('Last failure in this project: {0}. Ask about it?', [remembered.summary]), action: 'memory', detail: memoryAsk(remembered), saidKey: remembered.key }
            : null;

  /* Silent until the chosen time: the face stays, and every word is held back.
     A tip that was open is kept, not thrown away: when the hour ends it comes
     back by itself, so silence is a pause and not a dismissal. */
  const heldSpeech = useRef<Speech | null>(null);
  useEffect(() => {
    /* A failure or a question keeps its bubble through the silence: the person is
       the only one who can settle it. Everything else is held, and a held tip
       comes back as soon as the silence ends and the bubble is free. */
    const urgent = speech?.kind === 'cue' && (speech.cueId === 'problem' || speech.cueId === 'waiting');
    if (silent) {
      if (speech && !urgent) {
        heldSpeech.current = speech;
        setSpeech(null);
      }
      return;
    }
    if (heldSpeech.current && !speech) {
      const back = heldSpeech.current;
      heldSpeech.current = null;
      setSpeech(back);
    }
  }, [silent, speech]);

  /* Hidden, with something waiting: a dot on the header's switch says so, so
     hiding the face hides the tips and not a failed reply or a waiting answer.
     The stylesheet draws it; the attribute is the only state it needs. */
  useEffect(() => {
    const element = document.documentElement;
    if (hidden && liveCue) element.dataset.nonoCue = liveCue.id;
    else delete element.dataset.nonoCue;
    /* The header's switch reads this too: a label that says something waits is
       the only thing a hidden face can offer besides its dot. */
    setNonoCue(hidden && liveCue ? liveCue.id : null);
    return () => { delete element.dataset.nonoCue; setNonoCue(null); };
  }, [hidden, liveCue?.id]);

  const mood = moodFor({ problem: !screen && problem, waiting: !screen && waiting, done, streaming, tool: toolFault, check: checkFault, long: lastAnswer >= LONG_ANSWER, attentive: typingActive || curious, content: open || near });
  /* A change of expression is a moment, not a loop: one sound when the face turns
     to a mood that has something to say. The first render is silent, and so are a
     hidden face and a silence the person asked for; a hidden face forgets the one
     it had, so coming back is not a change it announces. */
  const lastMood = useRef<Mood | null>(null);
  useEffect(() => {
    if (hidden) { lastMood.current = null; return; }
    if (silent) { lastMood.current = mood; return; }
    const before = lastMood.current;
    lastMood.current = mood;
    if (before === null || before === mood) return;
    const sound = soundForMood(mood);
    if (sound) playRetroSound(sound);
  }, [mood, hidden, silent]);

  /* Hidden: the person asked for the corner back. Nothing is drawn, and with it
     no bubble, no cue and no drag target; the switches in Settings bring it back. */
  if (hidden) return null;

  const top = prefs.corner === 'top';
  const line = shown?.text ?? '';
  /* A cue asks for what it says; a tip asks for something only when the project
     gave it an offer, and the same button serves both. */
  const act = shown?.action ?? null;
  /* The question the bubble answers in place, when it is one it can answer. */
  const inline = shown && shown.kind === 'cue' ? shown.ask ?? null : null;
  /* The mark beside the face, drawn by the stylesheet from this attribute: a
     question mark for an answer that waits, a bulb for something to say. */
  const mark = markFor({ waiting: !screen && waiting, open, offer: !screen && (!!liveCue?.action || !!offer) });

  return <div
    className="nono"
    data-mood={mood}
    data-surface={surface}
    data-corner={prefs.corner}
    data-quiet={quiet || undefined}
    data-blink={blink || undefined}
    data-asleep={asleep || undefined}
    data-wink={wink || undefined}
    data-read={readTurn || undefined}
    data-scan={scanTurn || undefined}
    data-helper={helperTurn || undefined}
    data-typing={writing || undefined}
    data-check={check || undefined}
    data-offer={!screen && !shown && (liveCue?.action || offer) ? true : undefined}
    data-mark={mark ?? undefined}
    ref={root}
    style={{ '--nono-progress': String(Math.min(1, Math.max(0, progress))), '--nono-check': String(Math.min(1, Math.max(0, check / 2))), '--nono-read': `${READ_TURN}ms`, transform: screen || top ? `translate(${shift.x}px, ${shift.y}px)` : `translate(${shift.x}px, calc(-50% + ${shift.y}px))` } as CSSProperties}
  >
    {asleep && !streaming && shown === null ? <span className="nono__zzz" aria-hidden="true">
      <span>z</span><span>z</span><span>z</span>
    </span> : null}
    <button
      type="button"
      ref={face}
      className="nono__face"
      aria-label={!screen && !open && otherCount > 0
        ? `${tr('Nono, the assistant')} · ${elsewhereLine(otherWaiting)}`
        : !screen && !open && (liveCue?.action || offer)
          ? `${tr('Nono, the assistant')} · ${tr('Needs attention')}`
          : tr('Nono, the assistant')}
      aria-expanded={shown !== null}
      aria-controls={shown !== null ? 'nono-tip' : undefined}
      title={tr('Nono, the assistant: click for a tip, drag to move, right-click to hide')}
      onClick={() => {
        if (dragged.current) { dragged.current = false; return; }
        speak();
      }}
      /* A right-click puts the face away without a trip to Settings: the header's
         button and the switch in Settings both bring it back. */
      onContextMenu={(event) => { event.preventDefault(); setSpeech(null); setNonoPrefs({ hidden: true }); }}
      onPointerDown={startDrag}
      onPointerMove={moveDrag}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onPointerEnter={() => setNear(true)}
      onPointerLeave={() => setNear(false)}
      onBlur={() => setNear(false)}
    >
      <span className="nono__eyes">
        <span className="nono__eye" />
        <span className="nono__eye" />
      </span>
      {/* The working state: the 3 × 3 × 3 lattice of dots that twists and
          turns inside the reply's ring while an answer arrives. It sits beside
          the pair so the two eyes keep their own box and their first/last-child
          rules. */}
      <NonoTwist />
    </button>
    {!screen && otherCount > 0 ? <span className="nono__count" ref={badge} aria-hidden="true">{otherCount > 9 ? '9+' : otherCount}</span> : null}
    {/* Drawn by the stylesheet, never by the type: the mark is beside the
        button, so the face stays the only thing to click. */}
    <span className="nono__mark" aria-hidden="true" />
    {shown !== null ? <div
      className="nono__tip"
      tabIndex={-1}
      onKeyDown={(event) => { if (event.key === 'Escape') setSpeech(null); }}
      data-kind={shown.kind}
      data-urgent={shown.kind === 'cue' && (shown.cueId === 'problem' || shown.cueId === 'waiting') ? true : undefined}
      id="nono-tip"
      /* A failure is said at once; a tip can wait for a pause in the reading. */
      role={shown.kind === 'cue' && shown.cueId === 'problem' ? 'alert' : 'status'}
      onPointerEnter={() => setOver(true)}
      onPointerLeave={() => setOver(false)}
      onFocus={() => setFocused(true)}
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(false); }}
    >
      <span>{line}</span>
      {shown.why ? <small className="nono__why">{shown.why}</small> : null}
      {shown.kind === 'cue' && cueMore > 0 ? <small className="nono__why">{tr('{0} more waiting', [cueMore])}</small> : null}
      {inline ? <div className="nono__asks">
        {inline.options.map((option) => <button
          key={option.label}
          type="button"
          className="nono__act"
          onClick={() => {
            const choice = inline;
            setSpeech(null);
            if (!activeSession) return;
            void answerAgentAsk(activeSession, choice.callId, [{ id: choice.questionId, selected: [option.label] }])
              .catch(() => { /* the card is still there to answer again */ });
          }}
        >{option.label}</button>)}
      </div> : null}
      <div className={act ? 'nono__foot is-action' : 'nono__foot'}>
        {act ? <button
          type="button"
          className="nono__act"
          onClick={() => {
            /* The button was used: the tip is not one of the tired ones, whatever
               its count said when it was drawn. */
            if (shown.kind === 'tip') {
              const key = shown.key ?? shown.text;
              const rest = { ...(tipState.current.ignored ?? {}) };
              delete rest[key];
              /* Advice that was taken is not repeated for a month: it is the one
                 sign that the tip did its job. */
              tipState.current = { ...tipState.current, ignored: rest, used: { ...(tipState.current.used ?? {}), [key]: Date.now() } };
              writeTipState(tipState.current);
              if (key === 'repo' || key === 'checks' || key === 'memory') logNotice(`offer:${key}`, 'offer', 'used');
              else logNotice(key, 'tip', 'used');
            }
            if (shown.kind === 'cue') logNotice(shown.cueId, 'cue', 'used');
            /* A command writer leaves its work half-done: the bubble stays with
               the one click that finishes it. The lookup offer writes `/research`
               with its own query, so it also waits for Send it, and the log
               remembers the person took the offer. */
            /* A dependency notice is told once per package and version, and a
               wait left behind once per wait: acting on the cue counts as told,
               so neither comes back after the person has seen it. */
            if (shown.kind === 'cue' && shown.cueId === 'advisory' && signals.current.advisory) remember({ advisory: advisoryKey(signals.current.advisory) });
            if (shown.kind === 'cue' && shown.cueId === 'stale' && signals.current.stale) remember({ stale: signals.current.stale.key });
            if ((shown.kind === 'tip' && (act === 'plan' || act === 'goal' || act === 'compact' || act === 'research' || act === 'memory'))
              || (shown.kind === 'cue' && (shown.cueId === 'lookup' || shown.cueId === 'diagnosis'))
              || (shown.kind === 'cue' && shown.cueId === 'advisory')) {
              if (shown.kind === 'cue' && shown.cueId === 'lookup') markWebLogUsed(shown.detail ?? '');
              setSpeech({ ...shown, sentReady: true });
              left.current = TIP_LIFETIME;
            } else setSpeech(null);
            /* The outcome has been read and acted on: the cue does not come back. */
            if (shown.kind === 'cue' && shown.cueId === 'checks') clearCheckRun();
            onCue?.(act, shown.detail);
          }}
        >{tr(ACTION_TEXT[act])}</button> : null}
        {shown.kind === 'cue' && shown.error ? <button
          type="button"
          className="nono__later"
          onClick={() => { const words = shown.error as string; setSpeech(null); onCue?.('checkerror', words); }}
        >{tr('Look into it')}</button> : null}
        {shown.kind === 'cue' && shown.cueId === 'problem' && shown.failure ? <button
          type="button"
          className="nono__later"
          onClick={() => { const words = shown.failure as string; setSpeech(null); onCue?.('explainfail', words); }}
        >{tr('Explain it')}</button> : null}
        {(shown.kind === 'tip' || shown.kind === 'cue') && shown.sentReady ? <button
          type="button"
          className="nono__act"
          onClick={() => { setSpeech(null); onCue?.('send'); }}
        >{tr('Send it')}</button> : null}
        {shown.kind === 'tip' && shown.undo ? <button
          type="button"
          className="nono__act"
          onClick={() => {
            const back = lastHidden.current;
            if (back) setSpeech(back);
            else setSpeech(null);
            if (back?.kind === 'tip') setNonoPrefs({ muted: prefs.muted.filter((one) => one !== (back.key ?? back.text)) });
            lastHidden.current = null;
          }}
        >{tr('Undo')}</button> : null}
        {shown.kind === 'tip' && !shown.undo ? <button
          type="button"
          className="nono__later"
          onClick={() => {
            lastHidden.current = shown;
            setNonoPrefs({ muted: [...prefs.muted, shown.key ?? shown.text] });
            logNotice(shown.key ?? shown.text, 'tip', 'hidden');
            left.current = TIP_LIFETIME;
            /* Hiding is one click; the bubble that replaces it is the one that
               can take it back, so a wrong click is not a lost tip. */
            setSpeech({ kind: 'tip', key: shown.key, text: tr('Tip hidden'), undo: true });
          }}
        >{tr('Hide this tip')}</button> : null}
        {shown.kind === 'cue' && waitingCues.length > 1 ? <button
          type="button"
          className="nono__later"
          onClick={nextCue}
        >{tr('Next')}</button> : null}
        {shown.kind === 'cue' ? <button
          type="button"
          className="nono__later"
          onClick={() => { snoozeFor(shown.cueId); setSpeech(null); }}
        >{tr('Later')}</button> : null}
        <button type="button" className="nono__close" aria-label={tr('Close tip')} title={tr('Close tip')} onClick={() => {
          if (shown.kind === 'cue') logNotice(shown.cueId, 'cue', 'dismissed');
          else if (shown.kind === 'tip' && !shown.undo) logNotice(shown.key ?? shown.text, 'tip', 'dismissed');
          setSpeech(null);
        }}><Icon name="x" size={12} /></button>
      </div>
    </div> : null}
  </div>;
}
