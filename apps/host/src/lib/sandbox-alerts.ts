import { useSyncExternalStore } from 'react';

/**
 * What the Workbench's sandbox console last reported, and the one thing Nono can
 * do about it: bring that strip into view.
 *
 * The console lives inside the Workbench (a sandboxed frame that posts its logs
 * out), so it cannot be read from the chat. Workbench publishes the errors here
 * after every log and registers the button that opens the strip; Nono subscribes
 * for the cue, and the chat calls `openSandboxConsole()`. Both are the minimum
 * the conversation needs, not a second copy of the console's state.
 */
export type SandboxAlert = { errors: number; last: string };

let alert: SandboxAlert | null = null;
let opener: (() => void) | null = null;
const listeners = new Set<() => void>();
const emit = () => { for (const fn of listeners) fn(); };

export const sandboxAlertOf = (): SandboxAlert | null => alert;

export function subscribeSandboxAlert(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** Workbench calls this after each log: only errors are worth a cue, and clearing them takes the cue away. */
export function publishSandboxAlert(messages: { level: string; text: string }[]): void {
  const errors = messages.filter(message => message.level === 'error');
  const next = errors.length ? { errors: errors.length, last: errors[errors.length - 1].text } : null;
  if (next?.errors === alert?.errors && next?.last === alert?.last) return;
  alert = next;
  emit();
}

/** Workbench registers how to open the strip; the returned function takes it back on unmount. */
export function setSandboxOpener(fn: (() => void) | null): () => void {
  opener = fn;
  return () => { if (opener === fn) opener = null; };
}

/**
 * Open the console, and stop offering it: the person is looking at it now. The
 * next error the page logs brings the cue back.
 */
export function openSandboxConsole(): boolean {
  if (!opener) return false;
  opener();
  if (alert) {
    alert = null;
    emit();
  }
  return true;
}

export function useSandboxAlert(): SandboxAlert | null {
  return useSyncExternalStore(subscribeSandboxAlert, sandboxAlertOf, () => null);
}
