import { useSyncExternalStore } from 'react';

/**
 * How the last run of the project's checks ended: the command, whether it passed,
 * and the code it left. The run happens in the Workbench terminal, so the answer
 * is read there and published here; Nono subscribes for the cue, and the chat
 * opens the output. This is the one line the conversation needs, not a copy of
 * the terminal's buffer — except for a failure, where the end of the output is
 * what the next turn has to start from.
 */
export type CheckRun = {
  command: string;
  ok: boolean;
  exitCode: number | null;
  at: number;
  /* The folder the run happened in. Two projects share this one record, so a
     run that does not say where it ran could be read in the wrong one; a run
     published without it (an older page, the development stage) is taken as
     the active folder's, which is how it read before. */
  root?: string;
  /* The end of what a failed run printed, when the terminal had it to give. */
  tail?: string;
  /* The person has the outcome in front of them now: the cue goes, the run
     stays, because a green is still worth comparing with what changed since. */
  acknowledged?: boolean;
};

export const TAIL_LINES = 40;
export const TAIL_CHARS = 4000;

/** The end of a run's output: the last lines that said something, bounded. */
export function runTail(printed: string[], lines = TAIL_LINES, chars = TAIL_CHARS): string {
  const all = printed.join('\n').replace(/\r\n/g, '\n').split('\n')
    .map((line) => line.replace(/\r$/, '').trimEnd())
    .filter((line) => line.trim().length > 0);
  return all.slice(-lines).join('\n').slice(-chars);
}

/**
 * How a run ended, read once where it ends. A run that was stopped, or that ran
 * out of time, did not pass; a run that never reported is not a pass either. The
 * tail is kept only for a failure, which is the only case that asks for it.
 */
export function checkOutcome(
  command: string,
  done: { ok?: boolean; stopped?: boolean; timedOut?: boolean; exitCode?: number | null } | undefined,
  at: number,
  printed: string[] = [],
  root?: string,
): CheckRun {
  const ok = !!done && done.ok !== false && !done.stopped && !done.timedOut;
  const exitCode = done?.exitCode ?? null;
  const tail = ok ? '' : runTail(printed);
  return { command, ok, exitCode, at, ...(root ? { root } : {}), ...(tail ? { tail } : {}) };
}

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
  if (run && run.command === next.command && run.root === next.root && run.ok === next.ok && run.exitCode === next.exitCode && run.at === next.at) return;
  run = next;
  emit();
}

/** Said, and taken away: the person has the outcome in front of them now. The
 *  run stays acknowledged, so the offer can tell a green is older than the code. */
export function clearCheckRun(): void {
  if (!run || run.acknowledged) return;
  run = { ...run, acknowledged: true };
  emit();
}

export function useCheckRun(): CheckRun | null {
  return useSyncExternalStore(subscribeCheckRun, checkRunOf, () => null);
}
