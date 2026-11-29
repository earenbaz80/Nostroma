import { useSyncExternalStore } from 'react';

/**
 * What the person asked of Nono: whether it is on the screen at all, and whether
 * it stays still.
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
export type NonoPrefs = { hidden: boolean; quiet: boolean };

export const NONO_PREFS_KEY = 'nostroma.nono.prefs.v1';

/** Visible, and moving: the assistant as it has always been. */
export const NONO_DEFAULTS: NonoPrefs = { hidden: false, quiet: false };

/**
 * What was saved, and nothing else: only the two flags, only as booleans. A blob
 * edited by hand, or one written by a later version, leaves the defaults in place
 * rather than turning the assistant off for a typo.
 */
export function readNonoPrefs(
  store: Pick<Storage, 'getItem'> | null = typeof localStorage === 'undefined' ? null : localStorage,
): NonoPrefs {
  try {
    const value = JSON.parse(store?.getItem(NONO_PREFS_KEY) ?? 'null');
    return { hidden: value?.hidden === true, quiet: value?.quiet === true };
  } catch { /* Private mode, or a value someone edited by hand. */ }
  return { ...NONO_DEFAULTS };
}

let current = readNonoPrefs();
const listeners = new Set<() => void>();

export const nonoPrefsOf = (): NonoPrefs => current;

export function subscribeNonoPrefs(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** Set one or both flags, and say nothing when the browser will not keep them. */
export function setNonoPrefs(patch: Partial<NonoPrefs>): void {
  const next = { ...current, ...patch };
  if (next.hidden === current.hidden && next.quiet === current.quiet) return;
  current = next;
  try { localStorage.setItem(NONO_PREFS_KEY, JSON.stringify(current)); } catch { /* Private mode: it still applies to this window. */ }
  for (const fn of listeners) fn();
}

/** The server snapshot is the default: the page that is drawn before the browser reads its key is the one everybody else gets. */
export function useNonoPrefs(): NonoPrefs {
  return useSyncExternalStore(subscribeNonoPrefs, nonoPrefsOf, () => NONO_DEFAULTS);
}
