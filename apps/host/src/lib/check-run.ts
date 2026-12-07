import { useSyncExternalStore } from 'react';

/**
 * How the last run of the project's checks ended: the command, whether it passed,
 * and the code it left. The run happens in the Workbench terminal, so the answer
 * is read there and published here; Nono subscribes for the cue, and the chat
 * opens the output. This is the one line the conversation needs, not a copy of
 * the terminal's buffer.
 */
export type CheckRun = { command: string; ok: boolean; exitCode: number | null; at: number };

let run: CheckRun | null = null;
const listeners = new Set<() => void>();
const emit = () => { for (const fn of listeners) fn(); };

export const checkRunOf = (): CheckRun | null => run;

export function subscribeCheckRun(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** The terminal calls this once a run the check offer started ends. A newer run replaces the older one. */
export function publishCheckRun(next: CheckRun): void {
  if (run && run.command === next.command && run.ok === next.ok && run.exitCode === next.exitCode && run.at === next.at) return;
  run = next;
  emit();
}

/** Said, and taken away: the person has the outcome in front of them now. */
export function clearCheckRun(): void {
  if (!run) return;
  run = null;
  emit();
}

export function useCheckRun(): CheckRun | null {
  return useSyncExternalStore(subscribeCheckRun, checkRunOf, () => null);
}
