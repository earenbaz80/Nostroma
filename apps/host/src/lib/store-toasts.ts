export interface Toast {
  id: string;
  tone: 'info' | 'success' | 'warn' | 'error';
  title: string;
  body?: string;
  leaving?: boolean;
  /** A button under the text. A toast with one stays until it is dismissed. */
  action?: { label: string; run: () => void };
}

/** A notice that has already left the screen, kept so it can be read again. */
export interface ToastHistoryEntry {
  id: string;
  tone: Toast['tone'];
  title: string;
  body?: string;
  at: number;
}

/** The part of the store the toasts read: the pending queue and the history. */
export interface ToastHost {
  toasts: Toast[];
  toastHistory: ToastHistoryEntry[];
}

export type ToastPatch = Partial<Pick<ToastHost, 'toasts' | 'toastHistory'>>;
export type ToastSet = (update: ToastPatch | ((s: ToastHost) => ToastPatch)) => void;

export interface ToastDeps {
  get: () => ToastHost;
  set: ToastSet;
  makeId: (prefix?: string) => string;
}

const TOAST_MS = 5200;
/** About 200 words a minute, which is 17 characters a second: a long notice needs more than the 5.2 s a short one stands. */
const TOAST_CHARS_PER_SECOND = 17;
const HISTORY_LIMIT = 50;
const LEAVE_MS = 340;

/**
 * How long a notice stands: the 5.2 s floor, or the time its own text takes to read when that is longer, so a long
 * notice is not taken away mid-sentence. A notice that carries an action has no window at all: it waits for the reader.
 */
export function toastWindowMs(title: string, body?: string): number {
  const characters = `${title ?? ''} ${body ?? ''}`.trim().length;
  return Math.max(TOAST_MS, Math.round((characters / TOAST_CHARS_PER_SECOND) * 1000));
}

/**
 * The notice queue. One notice is on screen at a time; the rest wait in order and each gets its own full window once
 * it is shown. A notice that carries an action waits for the reader. Pointing at, focusing or touching the notice
 * stops its clock, and letting go gives it a full window again. Every notice that leaves the screen goes to the
 * history, newest first.
 */
export function createToasts({ get, set, makeId }: ToastDeps) {
  /** Dismissal timers, held so a hovered toast can be paused rather than lost. */
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  /** How long each toast stands once its clock runs, so one paused by a pointer resumes with its own window. */
  const windows = new Map<string, number>();
  /** Notices a pointer or the keyboard is on: they keep their clock stopped while they are being read. */
  const held = new Set<string>();
  /** The short exit animation of the notice on screen, before the next one takes its place. */
  const exits = new Map<string, ReturnType<typeof setTimeout>>();

  function clearTimer(id: string) {
    const timer = timers.get(id);
    if (timer) clearTimeout(timer);
    timers.delete(id);
  }

  function startTimer(id: string) {
    if (held.has(id) || timers.has(id)) return;
    const ms = windows.get(id);
    if (!ms) return;
    timers.set(id, setTimeout(() => dismissToast(id), ms));
  }

  function remember(toast: Toast, history: ToastHistoryEntry[]): ToastHistoryEntry[] {
    const entry: ToastHistoryEntry = {
      id: toast.id,
      tone: toast.tone,
      title: toast.title,
      ...(toast.body ? { body: toast.body } : {}),
      at: Date.now(),
    };
    return [entry, ...history].slice(0, HISTORY_LIMIT);
  }

  function promoteNext() {
    const next = get().toasts[0];
    if (next && !next.leaving) startTimer(next.id);
  }

  /**
   * Adds a notice to the queue. When nothing is on screen it starts at once; otherwise it waits its turn and its
   * clock starts only when it reaches the front.
   */
  function pushToast(tone: Toast['tone'], title: string, body?: string, action?: Toast['action'], ms = action ? 0 : toastWindowMs(title, body)): string {
    const id = makeId('toast');
    const toast: Toast = { id, tone, title, ...(body ? { body } : {}), ...(action ? { action } : {}) };
    const wasEmpty = get().toasts.length === 0;
    set((s) => ({ toasts: [...s.toasts, toast] }));
    if (ms > 0) {
      windows.set(id, ms);
      if (wasEmpty) startTimer(id);
    }
    return id;
  }

  /**
   * Stops a toast's clock while the pointer is over it, so reading one does not
   * race its own dismissal. Restarting gives a full window rather than the
   * remainder — the intent is "I am reading this", and a resumed half-second is
   * not enough to act on.
   */
  function holdToast(id: string) {
    held.add(id);
    clearTimer(id);
  }

  function releaseToast(id: string) {
    held.delete(id);
    if (timers.has(id)) return;
    const active = get().toasts[0];
    if (!active || active.id !== id || active.leaving) return;
    startTimer(id);
  }

  function finishDismiss(id: string) {
    exits.delete(id);
    const current = get().toasts.find((t) => t.id === id);
    if (!current) {
      windows.delete(id);
      return;
    }
    windows.delete(id);
    set((s) => ({
      toasts: s.toasts.filter((t) => t.id !== id),
      toastHistory: remember(current, s.toastHistory),
    }));
    promoteNext();
  }

  function dismissToast(id: string) {
    const queue = get().toasts;
    const target = queue.find((t) => t.id === id);
    if (!target || target.leaving) return;
    held.delete(id);
    clearTimer(id);
    if (queue[0]?.id !== id) {
      // A queued notice has no exit animation: take it out and keep it in the history.
      windows.delete(id);
      set((s) => ({
        toasts: s.toasts.filter((t) => t.id !== id),
        toastHistory: remember(target, s.toastHistory),
      }));
      return;
    }
    set((s) => ({ toasts: s.toasts.map((t) => (t.id === id ? { ...t, leaving: true } : t)) }));
    exits.set(id, setTimeout(() => finishDismiss(id), LEAVE_MS));
  }

  function clearToastHistory() {
    set({ toastHistory: [] });
  }

  return { pushToast, holdToast, releaseToast, dismissToast, clearToastHistory };
}
