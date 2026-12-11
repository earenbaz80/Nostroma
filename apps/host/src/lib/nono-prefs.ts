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
};

export const NONO_PREFS_KEY = 'nostroma.nono.prefs.v1';

/** Visible, and moving: the assistant as it has always been. */
export const NONO_DEFAULTS: NonoPrefs = { hidden: false, quiet: false, muted: [], silentUntil: 0 };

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
    return { hidden: value?.hidden === true, quiet: value?.quiet === true, muted, silentUntil };
  } catch { /* Private mode, or a value someone edited by hand. */ }
  return { ...NONO_DEFAULTS, muted: [] };
}

const sameMuted = (a: string[], b: string[]) => a.length === b.length && a.every((one, i) => one === b[i]);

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
  if (next.hidden === current.hidden && next.quiet === current.quiet && next.silentUntil === current.silentUntil
    && sameMuted(next.muted, current.muted)) return;
  current = next;
  try { localStorage.setItem(NONO_PREFS_KEY, JSON.stringify(current)); } catch { /* Private mode: it still applies to this window. */ }
  for (const fn of listeners) fn();
}

/** Whether the tip sentence is one the person put away for good. */
export function isTipMuted(prefs: Pick<NonoPrefs, 'muted'>, text: string): boolean {
  return prefs.muted.includes(text);
}

/** Whether Nono was asked to keep quiet until the given moment. */
export function isNonoSilent(prefs: Pick<NonoPrefs, 'silentUntil'>, now = Date.now()): boolean {
  return prefs.silentUntil > now;
}

/** The server snapshot is the default: the page that is drawn before the browser reads its key is the one everybody else gets. */
export function useNonoPrefs(): NonoPrefs {
  return useSyncExternalStore(subscribeNonoPrefs, nonoPrefsOf, () => NONO_DEFAULTS);
}
