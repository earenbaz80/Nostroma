import { useSyncExternalStore } from 'react';

/**
 * The screens the person opened, newest first.
 *
 * The palette's Recent group is built from this, so it starts where people
 * actually go instead of at the first screen in the list. It is this window's
 * history, kept in memory: a reload starts it again, and nothing is written to
 * the computer or sent anywhere.
 */
export const RECENTS_MAX = 5;

const EMPTY: readonly string[] = [];
const listeners = new Set<() => void>();

/** Newest first, no repeats, and no more than `max`: a screen that is opened
 *  again moves to the top instead of being listed twice. */
export function pushRecent(list: readonly string[], id: string, max = RECENTS_MAX): readonly string[] {
  if (!id) return list;
  const next = [id, ...list.filter(entry => entry !== id)].slice(0, max);
  return next.length === list.length && next.every((entry, index) => entry === list[index]) ? list : next;
}

let current: readonly string[] = EMPTY;

const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };

export const recentsOf = (): readonly string[] => current;

/** Called by `go()`: a screen that is opened, whatever opened it. */
export function noteRecent(route: string): void {
  const next = pushRecent(current, route);
  if (next === current) return;
  current = next;
  for (const fn of listeners) fn();
}

export function useRecents(): readonly string[] {
  return useSyncExternalStore(subscribe, recentsOf, () => EMPTY);
}
