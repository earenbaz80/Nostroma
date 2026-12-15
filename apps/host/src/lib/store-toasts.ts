export interface Toast {
  id: string;
  tone: 'info' | 'success' | 'warn' | 'error';
  title: string;
  body?: string;
  leaving?: boolean;
  /** A button under the text. A toast with one stays until it is dismissed. */
  action?: { label: string; run: () => void };
}

/** The part of the store the toasts read: one list, replaced as a whole. */
export interface ToastHost {
  toasts: Toast[];
}

export type ToastSet = (update: { toasts: Toast[] } | ((s: ToastHost) => { toasts: Toast[] })) => void;

export interface ToastDeps {
  get: () => ToastHost;
  set: ToastSet;
  makeId: (prefix?: string) => string;
}

const TOAST_MS = 5200;
/** About 200 words a minute, which is 17 characters a second: a long notice needs more than the 5.2 s a short one stands. */
const TOAST_CHARS_PER_SECOND = 17;

/**
 * How long a notice stands: the 5.2 s floor, or the time its own text takes to read when that is longer, so a long
 * notice is not taken away mid-sentence. A notice that carries an action has no window at all: it waits for the reader.
 */
export function toastWindowMs(title: string, body?: string): number {
  const characters = `${title ?? ''} ${body ?? ''}`.trim().length;
  return Math.max(TOAST_MS, Math.round((characters / TOAST_CHARS_PER_SECOND) * 1000));
}

/**
 * The notice stack. A notice stands for `ms` milliseconds (as long as its text takes to read, at least five seconds,
 * and never for one that carries an action: those wait for the reader). A notice that offers something to do can still
 * pass its own window, and is then held and resumed by the same clock as every other notice, so pointing at it,
 * focusing it or keeping a finger on it stops it going while it is being read.
 */
export function createToasts({ get, set, makeId }: ToastDeps) {
  /** Dismissal timers, held so a hovered toast can be paused rather than lost. */
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  /** How long each toast stands once its clock runs, so one paused by a pointer resumes with its own window. */
  const windows = new Map<string, number>();
  /** Notices a pointer or the keyboard is on: the stack cap leaves these alone, whatever arrives after them. */
  const held = new Set<string>();

  /**
   * Shows a notice. The stack cap: past three, the oldest notice that nobody is reading and that carries no action
   * collapses, rather than pushing the rest off-screen. A notice being read, or one whose action is the only way back
   * (the unsaved chats), stays even if that makes the stack taller: dropping it is the cut this cap exists to avoid,
   * and its id is remembered by its caller, so it would not come back.
   */
  function pushToast(tone: Toast['tone'], title: string, body?: string, action?: Toast['action'], ms = action ? 0 : toastWindowMs(title, body)): string {
    const id = makeId('toast');
    const next = [...get().toasts, { id, tone, title, body, ...(action ? { action } : {}) }];
    let kept = next;
    if (next.length > 3) {
      const removable = next.filter((t) => !t.action && !held.has(t.id));
      const drop = new Set(removable.slice(0, Math.min(next.length - 3, removable.length)).map((t) => t.id));
      for (const gone of next) {
        if (!drop.has(gone.id)) continue;
        const t = timers.get(gone.id);
        if (t) clearTimeout(t);
        timers.delete(gone.id);
        windows.delete(gone.id);
      }
      kept = next.filter((t) => !drop.has(t.id));
    }
    set({ toasts: kept });
    if (ms > 0) {
      windows.set(id, ms);
      timers.set(id, setTimeout(() => dismissToast(id), ms));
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
    const t = timers.get(id);
    if (t) clearTimeout(t);
    timers.delete(id);
  }

  function releaseToast(id: string) {
    held.delete(id);
    if (timers.has(id)) return;
    if (!get().toasts.some((t) => t.id === id && !t.leaving)) return;
    const ms = windows.get(id);
    if (!ms) return; // a notice with no window of its own waits for the reader
    timers.set(id, setTimeout(() => dismissToast(id), ms));
  }

  function dismissToast(id: string) {
    held.delete(id);
    const t = timers.get(id);
    if (t) clearTimeout(t);
    timers.delete(id);
    windows.delete(id);
    set((s) => ({ toasts: s.toasts.map((x) => (x.id === id ? { ...x, leaving: true } : x)) }));
    setTimeout(() => set((s) => ({ toasts: s.toasts.filter((x) => x.id !== id) })), 340);
  }

  return { pushToast, holdToast, releaseToast, dismissToast };
}
