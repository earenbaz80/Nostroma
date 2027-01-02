/**
 * Nono's local notice ledger: which notices were shown, used, put off or closed,
 * and how often. Kept in this browser only, with no telemetry of any kind: the
 * only thing written is a notice's own key (a tip's English sentence, a cue id or
 * `offer:<kind>`) and its counts.
 *
 * The ledger has two jobs. It orders the tip rotation so advice that was acted on
 * comes before advice that keeps being put off, and it prunes notices that have
 * not changed for a long time, so a tip the person has moved past starts fresh.
 * Every rule here is pure and reads only the ledger it is given.
 */

export const LEDGER_KEY = 'nostroma.nono.ledger.v1';
/** Most notices one ledger keeps: the oldest by last change are dropped. */
export const LEDGER_MAX = 200;
/** A notice that has not changed in this long is pruned, like a fresh one. */
export const LEDGER_MAX_AGE = 90 * 24 * 60 * 60 * 1000;
/** Times a notice may be put off or closed, without being used, before it rests. */
export const LEDGER_TIRED = 2;
/** How long a notice rests once it was put off or closed too often. */
export const LEDGER_REST = 14 * 24 * 60 * 60 * 1000;
/** A single counter never grows past this, so a stored blob stays small. */
const COUNT_MAX = 999;

export type NoticeKind = 'tip' | 'cue' | 'offer';
export type NoticeAction = 'shown' | 'used' | 'snoozed' | 'hidden' | 'dismissed';
export type NoticeEntry = {
  key: string;
  kind: NoticeKind;
  shown: number;
  used: number;
  snoozed: number;
  hidden: number;
  dismissed: number;
  lastAt: number;
  lastAction: NoticeAction;
};
export type NoticeLedger = Record<string, NoticeEntry>;
type LedgerStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;

const KINDS: readonly NoticeKind[] = ['tip', 'cue', 'offer'];
const ACTIONS: readonly NoticeAction[] = ['shown', 'used', 'snoozed', 'hidden', 'dismissed'];

const defaultStore = (): LedgerStore => {
  try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
};

const whole = (value: unknown): number => (Number.isFinite(value) && (value as number) > 0 ? Math.min(COUNT_MAX, Math.floor(value as number)) : 0);

/** The ledger as stored, and nothing else: real keys, real kinds, whole counts. */
export function readLedger(store: LedgerStore = defaultStore()): NoticeLedger {
  try {
    const value = JSON.parse(store?.getItem(LEDGER_KEY) ?? '{}');
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    const out: NoticeLedger = {};
    for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
      const one = raw as Partial<NoticeEntry> | null;
      if (!key || key.length > 240 || !one || typeof one !== 'object') continue;
      if (!KINDS.includes(one.kind as NoticeKind) || !ACTIONS.includes(one.lastAction as NoticeAction)) continue;
      if (!Number.isFinite(one.lastAt)) continue;
      out[key] = {
        key,
        kind: one.kind as NoticeKind,
        shown: whole(one.shown),
        used: whole(one.used),
        snoozed: whole(one.snoozed),
        hidden: whole(one.hidden),
        dismissed: whole(one.dismissed),
        lastAt: one.lastAt as number,
        lastAction: one.lastAction as NoticeAction,
      };
    }
    return out;
  } catch { /* Private mode, or a value edited by hand. */ }
  return {};
}

function saveLedger(ledger: NoticeLedger, store: LedgerStore): void {
  try { store?.setItem(LEDGER_KEY, JSON.stringify(ledger)); } catch { /* Private mode: it still holds in this window. */ }
}

/**
 * Drop entries whose last change is older than `maxAge`, and, past the cap, the
 * oldest entries. Returns the kept ledger and the keys that were pruned, so the
 * caller can forget them in the tip state too.
 */
export function pruneLedger(ledger: NoticeLedger, now = Date.now(), maxAge = LEDGER_MAX_AGE): { ledger: NoticeLedger; pruned: string[] } {
  const pruned: string[] = [];
  const kept: NoticeLedger = {};
  for (const [key, entry] of Object.entries(ledger)) {
    if (now - entry.lastAt > maxAge) pruned.push(key);
    else kept[key] = entry;
  }
  const sorted = Object.values(kept).sort((a, b) => b.lastAt - a.lastAt);
  for (const entry of sorted.slice(LEDGER_MAX)) {
    pruned.push(entry.key);
    delete kept[entry.key];
  }
  return { ledger: kept, pruned };
}

/**
 * Record one thing that happened to a notice. Nothing is written when the entry
 * did not change, and a blob with no real entry leaves a clean ledger.
 */
export function recordNotice(
  event: { key: string; kind: NoticeKind; action: NoticeAction; at?: number },
  store: LedgerStore = defaultStore(),
  now = Date.now(),
): { ledger: NoticeLedger; pruned: string[] } {
  const at = Number.isFinite(event.at) ? (event.at as number) : now;
  const key = String(event.key ?? '');
  if (!key || key.length > 240 || !KINDS.includes(event.kind) || !ACTIONS.includes(event.action)) return { ledger: readLedger(store), pruned: [] };
  const { ledger, pruned } = pruneLedger(readLedger(store), now);
  const before = ledger[key];
  const entry: NoticeEntry = before ? { ...before } : { key, kind: event.kind, shown: 0, used: 0, snoozed: 0, hidden: 0, dismissed: 0, lastAt: at, lastAction: event.action };
  entry.kind = event.kind;
  entry.lastAt = at;
  entry.lastAction = event.action;
  entry[event.action] = whole(entry[event.action] + 1);
  ledger[key] = entry;
  saveLedger(ledger, store);
  return { ledger, pruned };
}

/** Forget every recorded notice: the Clear button and Reset Nono both call this. */
export function clearLedger(store: LedgerStore = defaultStore()): void {
  try { store?.removeItem(LEDGER_KEY); } catch { /* Private mode: nothing was kept. */ }
}

/**
 * How much a notice has earned: acted on raises it, put off or closed lowers it.
 * Zero is a notice with no history, so nothing changes for anyone who never
 * turns the log on.
 */
export function noticeRank(entry?: NoticeEntry | null): number {
  if (!entry) return 0;
  return entry.used * 2 - entry.snoozed - entry.dismissed - entry.hidden;
}

/** Weight for the tip rotation: a used tip comes sooner, a put-off one later. */
export function noticeWeight(entry?: NoticeEntry | null): number {
  return Math.max(0.25, 1 + noticeRank(entry) * 0.5);
}

/** Whether a notice was put off or closed too often, without ever being used, and still rests. */
export function noticeResting(entry: NoticeEntry | undefined | null, now = Date.now()): boolean {
  if (!entry || entry.used > 0) return false;
  if (entry.snoozed + entry.dismissed + entry.hidden < LEDGER_TIRED) return false;
  return now - entry.lastAt >= 0 && now - entry.lastAt < LEDGER_REST;
}
