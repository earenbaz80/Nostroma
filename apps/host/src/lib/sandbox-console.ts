import { useSyncExternalStore } from 'react';
import { withSandboxConsole } from '../../shared/sandbox-bridge.mjs';

export { withSandboxConsole };

/**
 * The sandbox's console: the messages the bridge posts, and the reader that
 * tells them apart from anything else the page may post.
 *
 * The bridge itself lives in shared/sandbox-bridge.mjs, because the host injects
 * the same text into the HTML it serves for a followed project; the preview
 * frame has no same-origin right, so neither side can read its console.
 *
 * A page that reloads is a new run, not a new conversation: the strip keeps the
 * run before it under a separator, folds a line a page repeats into one with a
 * count, and remembers the errors while nobody is looking at them, so the dock
 * can say so when it comes back.
 */

export type SandboxLogLevel = 'log' | 'info' | 'warn' | 'error';
export type SandboxLog = { source: 'nostroma-sandbox'; level: SandboxLogLevel; text: string };
/** What the bridge posts when a document starts: one run of the page. */
export type SandboxRun = { source: 'nostroma-sandbox'; kind: 'run'; page: string; at: number };

export function isSandboxLog(value: unknown): value is SandboxLog {
  if (!value || typeof value !== 'object') return false;
  const log = value as Partial<SandboxLog>;
  return log.source === 'nostroma-sandbox'
    && typeof log.text === 'string'
    && (log.level === 'log' || log.level === 'info' || log.level === 'warn' || log.level === 'error');
}

export function isSandboxRun(value: unknown): value is SandboxRun {
  if (!value || typeof value !== 'object') return false;
  const run = value as Partial<SandboxRun>;
  return run.source === 'nostroma-sandbox'
    && run.kind === 'run'
    && typeof run.page === 'string'
    && typeof run.at === 'number' && Number.isFinite(run.at);
}

/** One entry in the strip: a line, or the separator between two runs. */
export type ConsoleEntry =
  | { kind: 'run'; id: number; page: string; at: number }
  | { kind: 'line'; id: number; level: SandboxLogLevel; text: string; count: number };

/** A line keeps its first id while it repeats, so the strip does not flicker. */
export type ConsoleLine = Extract<ConsoleEntry, { kind: 'line' }>;

/** The strip is a window, not a log file: the oldest lines fall off the top. */
export const CONSOLE_LIMIT = 200;

/** A line the page logs the same way again and again is one line with a count. */
export function addLog(entries: ConsoleEntry[], log: SandboxLog, id: number): ConsoleEntry[] {
  const last = entries[entries.length - 1];
  if (last && last.kind === 'line' && last.level === log.level && last.text === log.text) {
    return [...entries.slice(0, -1), { ...last, count: last.count + 1 }];
  }
  return [...entries, { kind: 'line' as const, id, level: log.level, text: log.text, count: 1 }].slice(-CONSOLE_LIMIT);
}

/**
 * A new document starts a new run. The first run of a strip has nothing above
 * it to separate, so it adds no separator; the bridge announcing the same
 * document twice (it posts once at boot and once on load) changes nothing.
 */
export function addRun(entries: ConsoleEntry[], run: SandboxRun, id: number): ConsoleEntry[] {
  if (!entries.length) return entries;
  const last = entries[entries.length - 1];
  if (last.kind === 'run' && last.at === run.at) return entries;
  return [...entries, { kind: 'run' as const, id, page: run.page, at: run.at }].slice(-CONSOLE_LIMIT);
}

/** Every line the strip holds, counting the repeats a folded line stands for. */
export function lineCount(entries: ConsoleEntry[]): number {
  return entries.reduce((total, entry) => total + (entry.kind === 'line' ? entry.count : 0), 0);
}

/** How many errors the strip holds, repeats included. */
export function consoleErrors(entries: ConsoleEntry[]): number {
  return entries.reduce((total, entry) => total + (entry.kind === 'line' && entry.level === 'error' ? entry.count : 0), 0);
}

/** The last error the page logged, for a one-line notice. */
export function lastError(entries: ConsoleEntry[]): string | null {
  for (let index = entries.length - 1; index >= 0; index--) {
    const entry = entries[index];
    if (entry.kind === 'line' && entry.level === 'error') return entry.text;
  }
  return null;
}

/**
 * The live page's console, held outside the component that draws it: the dock
 * unmounts the pane when it is closed, and what the last run logged is what the
 * dock has to show when it comes back. `unseen` counts the errors logged while
 * the strip was not in view, which is what the notice asks the person to look at.
 */
export type LiveConsole = { entries: ConsoleEntry[]; unseen: number };

let live: LiveConsole = { entries: [], unseen: 0 };
let serial = 0;
const watchers = new Set<() => void>();

const publish = (next: LiveConsole) => {
  live = next;
  for (const watcher of watchers) watcher();
};

export const liveConsoleOf = (): LiveConsole => live;

export function subscribeLiveConsole(watcher: () => void): () => void {
  watchers.add(watcher);
  return () => { watchers.delete(watcher); };
}

export function recordLog(log: SandboxLog): void {
  publish({
    entries: addLog(live.entries, log, ++serial),
    unseen: live.unseen + (log.level === 'error' ? 1 : 0),
  });
}

export function recordRun(run: SandboxRun): void {
  const entries = addRun(live.entries, run, ++serial);
  if (entries === live.entries) return;
  publish({ ...live, entries });
}

/** Clear takes the whole strip, the runs it remembers and the count with it. */
export function clearLiveConsole(): void {
  if (!live.entries.length && !live.unseen) return;
  publish({ entries: [], unseen: 0 });
}

/** The strip is in view: its errors have been seen. */
export function markConsoleSeen(): void {
  if (!live.unseen) return;
  publish({ ...live, unseen: 0 });
}

export function useLiveConsole(): LiveConsole {
  return useSyncExternalStore(subscribeLiveConsole, liveConsoleOf, liveConsoleOf);
}
