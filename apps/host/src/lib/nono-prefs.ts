import { useSyncExternalStore } from 'react';

/**
 * What the person asked of Nono: whether it is on the screen at all, whether it
 * stays still, which tips were put away for good, and until when it is silent.
 *
 * Kept in the browser under its own key, beside the corner it was dragged to
 * (src/components/Nono.tsx), rather than in the app's preferences: Nono is the
 * chat's companion, and every one of these flags has to leave the default path
 * exactly as it was — visible, blinking, following the work — for anyone who
 * never touches it.
 *
 * The switches are in Settings → Reading & focus, so hiding Nono cannot be a
 * one-way trip.
 */
export type NonoPrefs = {
  hidden: boolean;
  quiet: boolean;
  /* The tips the person never wants again, by their English sentence. */
  muted: string[];
  /* A time in milliseconds until which Nono says nothing: 0 is not silent. */
  silentUntil: number;
  /* A quiet window in minutes of the day: -1 turns it off. The window may cross
     midnight, so 22:00 to 08:00 is quiet all night. */
  quietFrom: number;
  quietTo: number;
  /* The corner of the chat Nono sits in: the bottom one, above the composer, or
     the top one, under the toolbar. */
  corner: 'bottom' | 'top';
  /* Whether Nono may propose a web search for an unknown error, a newer version
     or a documentation question. Off until the person turns it on: Nono still
     never searches by itself, the proposal writes the request and the person sends it. */
  webLookup: boolean;
  /* Whether Nono remembers this project in the browser: the last failure and its
     cause, decisions, hot files and the model used. Off until the person turns it
     on: nothing is remembered and no notice comes without it. */
  projectMemory: boolean;
  /* Whether Nono explains a failure from the project's history, the last check
     run and the local web lookup log. Off until the person turns it on: with
     the switch off the plain failure cue is the one that says it. */
  diagnosis: boolean;
  /* Whether Nono anticipates trouble: a context window about to fill, changed
     files with no check run since, a public security notice for a dependency,
     or a wait left behind in another chat. Off until the person turns it on;
     the advisory lookup sends a public package name and version only. */
  anticipation: boolean;
  /* Whether Nono keeps a local notice log: which notices were used, put off or
     closed, and how often, so it can order and prune them. Kept in this browser
     only, with no telemetry. Off until the person turns it on: with the switch
     off nothing is recorded and the rotation works as it always did. */
  noticeLog: boolean;
};

export const NONO_PREFS_KEY = 'nostroma.nono.prefs.v1';

/** Visible, and moving: the assistant as it has always been. */
export const NONO_DEFAULTS: NonoPrefs = { hidden: false, quiet: false, muted: [], silentUntil: 0, quietFrom: -1, quietTo: -1, corner: 'bottom', anticipation: false, webLookup: false, projectMemory: false, diagnosis: false, noticeLog: false };

/** A minute of the day a quiet window may start or end at, or -1 for none. */
const quietMinute = (value: unknown): number =>
  Number.isInteger(value) && (value as number) >= 0 && (value as number) < 24 * 60 ? value as number : -1;

/**
 * What was saved, and nothing else: the two flags as booleans, the tips as
 * sentences, the silence as a time. A blob edited by hand, or one written by a
 * later version, leaves the defaults in place rather than turning the assistant
 * off for a typo.
 */
export function readNonoPrefs(
  store: Pick<Storage, 'getItem'> | null = typeof localStorage === 'undefined' ? null : localStorage,
): NonoPrefs {
  try {
    const value = JSON.parse(store?.getItem(NONO_PREFS_KEY) ?? 'null');
    const muted = Array.isArray(value?.muted)
      ? value.muted.filter((one: unknown): one is string => typeof one === 'string' && one.length > 0 && one.length <= 240).slice(-80)
      : [];
    const silentUntil = Number.isFinite(value?.silentUntil) && value.silentUntil > 0 ? value.silentUntil : 0;
    return { hidden: value?.hidden === true, quiet: value?.quiet === true, muted, silentUntil, quietFrom: quietMinute(value?.quietFrom), quietTo: quietMinute(value?.quietTo), corner: value?.corner === 'top' ? 'top' : 'bottom', anticipation: value?.anticipation === true, webLookup: value?.webLookup === true, projectMemory: value?.projectMemory === true, diagnosis: value?.diagnosis === true, noticeLog: value?.noticeLog === true };
  } catch { /* Private mode, or a value someone edited by hand. */ }
  return { ...NONO_DEFAULTS, muted: [] };
}

const sameMuted = (a: string[], b: string[]) => a.length === b.length && a.every((one, i) => one === b[i]);

/** Every field compared in one place: a new flag is saved without another condition. */
const samePrefs = (a: NonoPrefs, b: NonoPrefs) => (Object.keys(a) as (keyof NonoPrefs)[])
  .every((key) => key === 'muted' ? sameMuted(a.muted, b.muted) : a[key] === b[key]);

let current = readNonoPrefs();
const listeners = new Set<() => void>();

export const nonoPrefsOf = (): NonoPrefs => current;

export function subscribeNonoPrefs(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** Set one or more flags, and say nothing when the browser will not keep them. */
export function setNonoPrefs(patch: Partial<NonoPrefs>): void {
  const next = { ...current, ...patch };
  if (samePrefs(next, current)) return;
  current = next;
  try { localStorage.setItem(NONO_PREFS_KEY, JSON.stringify(current)); } catch { /* Private mode: it still applies to this window. */ }
  for (const fn of listeners) fn();
}

/** Whether the tip sentence is one the person put away for good. */
export function isTipMuted(prefs: Pick<NonoPrefs, 'muted'>, text: string): boolean {
  return prefs.muted.includes(text);
}

/** Whether the clock is inside the quiet window, midnight or not. */
export function inQuietHours(prefs: Pick<NonoPrefs, 'quietFrom' | 'quietTo'>, now = Date.now()): boolean {
  const from = prefs.quietFrom;
  const to = prefs.quietTo;
  if (from < 0 || to < 0 || from === to) return false;
  const date = new Date(now);
  const minute = date.getHours() * 60 + date.getMinutes();
  return from < to ? minute >= from && minute < to : minute >= from || minute < to;
}

/** Whether Nono was asked to keep quiet until the given moment, or right now by the quiet window. */
export function isNonoSilent(prefs: Pick<NonoPrefs, 'silentUntil' | 'quietFrom' | 'quietTo'>, now = Date.now()): boolean {
  return prefs.silentUntil > now || inQuietHours(prefs, now);
}

/** The moment a quiet window opens or closes next, from a moment it does not. */
function nextQuietEdge(prefs: Pick<NonoPrefs, 'quietFrom' | 'quietTo'>, now: number): number | null {
  const from = prefs.quietFrom;
  const to = prefs.quietTo;
  if (from < 0 || to < 0 || from === to) return null;
  let best = Infinity;
  for (const minute of [from, to]) {
    const date = new Date(now);
    date.setHours(0, 0, 0, 0);
    let at = date.getTime() + minute * 60_000;
    if (at <= now) at += 24 * 60 * 60_000;
    best = Math.min(best, at);
  }
  return Number.isFinite(best) ? best : null;
}

/** The next moment silence starts or ends, so the face can wake at it. */
export function nextSilenceChange(prefs: Pick<NonoPrefs, 'silentUntil' | 'quietFrom' | 'quietTo'>, now = Date.now()): number | null {
  const quiet = nextQuietEdge(prefs, now);
  const until = prefs.silentUntil > now ? prefs.silentUntil : Infinity;
  const best = Math.min(until, quiet ?? Infinity);
  return Number.isFinite(best) ? best : null;
}

/** The server snapshot is the default: the page that is drawn before the browser reads its key is the one everybody else gets. */
export function useNonoPrefs(): NonoPrefs {
  return useSyncExternalStore(subscribeNonoPrefs, nonoPrefsOf, () => NONO_DEFAULTS);
}

/* The cue the hidden face is carrying, for the switch in the header: the dot is
   drawn by the stylesheet, and this is what its label says besides "Show". */
let cueNow: string | null = null;
const cueListeners = new Set<() => void>();

export function setNonoCue(id: string | null): void {
  if (id === cueNow) return;
  cueNow = id;
  for (const fn of cueListeners) fn();
}

export function useNonoCue(): string | null {
  return useSyncExternalStore(
    (fn) => { cueListeners.add(fn); return () => { cueListeners.delete(fn); }; },
    () => cueNow,
    () => null,
  );
}
