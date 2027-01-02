/**
 * Nono's anticipation: what it reads ahead of trouble — a context window about
 * to fill, checks that have not run since files changed, a public security
 * notice for a dependency, and a wait left behind in another chat.
 *
 * Everything here is local: the only data that leaves the window is the public
 * package name and exact version sent to the host's advisory route, which asks
 * osv.dev. No path, file, project name or code goes with it, and nothing is
 * asked while the person's anticipation switch is off.
 */

export const ADVISORY_CACHE_KEY = 'nostroma.nono.advisory.v1';
export const ADVISORY_CACHE_MS = 24 * 60 * 60 * 1000;
export const ADVISORY_MAX_ENTRIES = 100;
export const ADVISORY_MAX_DEPS = 12;
export const ADVISORY_MAX_FETCHES = 8;
/** The share of the context window where Nono warns before the window fills. */
export const CONTEXT_WARN = 0.75;
/** A wait in another chat older than this is left behind rather than waiting. */
export const ABANDONED_WAIT_MS = 24 * 60 * 60 * 1000;

export type Advisory = { id: string; summary: string; url: string; severity?: string };
export type AdvisoryHit = { name: string; version: string; advisories: Advisory[]; at: number };
export type Dependency = { name: string; version: string };
export type AbandonedWait = { id: string; title: string; key: string };

type CacheStore = Pick<Storage, 'getItem' | 'setItem'> | null;
type CacheEntry = { at: number; advisories: Advisory[] };
type Cache = Record<string, CacheEntry>;

const defaultStore = (): CacheStore => (typeof localStorage === 'undefined' ? null : localStorage);
const PACKAGE_NAME = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
const EXACT_VERSION = /^(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?)$/;
const ADVISORY_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{2,}$/;

/** How full the window is, as a whole percent, or null until it reaches the warning line. */
export function contextPressure(used?: number | null, max?: number | null): number | null {
  const u = Number(used);
  const m = Number(max);
  if (!Number.isFinite(u) || !Number.isFinite(m) || u <= 0 || m <= 0) return null;
  const ratio = u / m;
  return ratio >= CONTEXT_WARN ? Math.min(100, Math.round(ratio * 100)) : null;
}

/** The concrete version a dependency spec pins, or null when it is a range, a link or a tag. */
function pinnedVersion(spec: unknown): string | null {
  if (typeof spec !== 'string') return null;
  const value = spec.trim().replace(/^[\^~=v\s]+/, '');
  const match = EXACT_VERSION.exec(value);
  return match ? match[1] : null;
}

/** Public dependencies of a package.json with a concrete version: name and version only. */
export function dependencyVersions(packageJson: string | null | undefined): Dependency[] {
  if (!packageJson) return [];
  let parsed: unknown;
  try { parsed = JSON.parse(packageJson); } catch { return []; }
  if (!parsed || typeof parsed !== 'object') return [];
  const out: Dependency[] = [];
  const seen = new Set<string>();
  for (const field of ['dependencies', 'devDependencies']) {
    const table = (parsed as Record<string, unknown>)[field];
    if (!table || typeof table !== 'object') continue;
    for (const [rawName, spec] of Object.entries(table as Record<string, unknown>)) {
      const name = rawName.trim().toLowerCase();
      const version = pinnedVersion(spec);
      if (!version || !PACKAGE_NAME.test(name) || name.length > 214) continue;
      const key = `${name}@${version}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ name, version });
      if (out.length >= ADVISORY_MAX_DEPS) return out;
    }
  }
  return out;
}

const cleanAdvisory = (raw: unknown): Advisory | null => {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  const id = typeof item.id === 'string' ? item.id.trim().slice(0, 80) : '';
  const url = typeof item.url === 'string' ? item.url.trim() : '';
  if (!ADVISORY_ID.test(id) || url !== `https://osv.dev/vulnerability/${encodeURIComponent(id)}`) return null;
  const summary = typeof item.summary === 'string' ? item.summary.replace(/\s+/g, ' ').trim().slice(0, 160) : '';
  const severity = typeof item.severity === 'string' ? item.severity.trim().slice(0, 24) : '';
  return { id, summary: summary || id, url, ...(severity ? { severity } : {}) };
};

const cacheKey = (dep: Dependency) => `${dep.name}@${dep.version}`;

/** The caches saved in this browser, and nothing else: a hand-edited blob keeps only real entries. */
export function readAdvisoryCache(store: CacheStore = defaultStore()): Cache {
  try {
    const value = JSON.parse(store?.getItem(ADVISORY_CACHE_KEY) ?? 'null');
    if (!value || typeof value !== 'object') return {};
    const cache: Cache = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (Object.keys(cache).length >= ADVISORY_MAX_ENTRIES) break;
      if (!entry || typeof entry !== 'object') continue;
      const raw = entry as Record<string, unknown>;
      if (typeof raw.at !== 'number' || !Number.isFinite(raw.at) || !Array.isArray(raw.advisories)) continue;
      cache[key.slice(0, 240)] = {
        at: raw.at,
        advisories: raw.advisories.map(cleanAdvisory).filter((one): one is Advisory => one !== null).slice(0, 5),
      };
    }
    return cache;
  } catch { /* Private mode, or a value edited by hand. */ }
  return {};
}

export function writeAdvisoryCache(cache: Cache, store: CacheStore = defaultStore()): void {
  try {
    const kept = Object.fromEntries(Object.entries(cache).sort((a, b) => b[1].at - a[1].at).slice(0, ADVISORY_MAX_ENTRIES));
    store?.setItem(ADVISORY_CACHE_KEY, JSON.stringify(kept));
  } catch { /* Private mode: the cache still holds in this window. */ }
}

/**
 * Ask for each dependency, from the cache when fresh, and return the ones with a
 * notice. `fetchAdvisory` goes to the host route and returns the advisories or
 * null when it could not ask; a failure is not cached and never shown.
 */
export async function checkAdvisories({
  deps, fetchAdvisory, now = Date.now(), store = defaultStore(), maxFetches = ADVISORY_MAX_FETCHES, cacheMs = ADVISORY_CACHE_MS,
}: {
  deps: Dependency[];
  fetchAdvisory: (name: string, version: string) => Promise<Advisory[] | null>;
  now?: number;
  store?: CacheStore;
  maxFetches?: number;
  cacheMs?: number;
}): Promise<AdvisoryHit[]> {
  const cache = readAdvisoryCache(store);
  const hits: AdvisoryHit[] = [];
  let fetched = 0;
  let dirty = false;
  for (const dep of deps.slice(0, ADVISORY_MAX_DEPS)) {
    const key = cacheKey(dep);
    let entry = cache[key];
    if (!entry || now - entry.at >= cacheMs || entry.at > now) {
      if (fetched >= maxFetches) continue;
      fetched += 1;
      let advisories: Advisory[] | null = null;
      try { advisories = await fetchAdvisory(dep.name, dep.version); } catch { advisories = null; }
      if (!Array.isArray(advisories)) continue;
      entry = { at: now, advisories: advisories.map(cleanAdvisory).filter((one): one is Advisory => one !== null).slice(0, 5) };
      cache[key] = entry;
      dirty = true;
    }
    if (entry.advisories.length) hits.push({ name: dep.name, version: dep.version, advisories: entry.advisories, at: entry.at });
  }
  if (dirty) writeAdvisoryCache(cache, store);
  return hits;
}

/** The public question about an advisory: package name, version and advisory id, nothing else. */
export function advisoryQuery(hit: AdvisoryHit): string {
  return `${hit.name} ${hit.version} security advisory ${hit.advisories[0]?.id ?? ''}`.trim();
}

/** What the notice is remembered by: one package and version are told once. */
export function advisoryKey(hit: AdvisoryHit): string {
  return `${hit.name}@${hit.version}`;
}

type WaitSession = { id: string; title?: string; updatedAt?: string | number; archived?: boolean; messages?: { tools?: { state?: string }[] }[] };

/**
 * The oldest wait left behind in another chat: a proposed card or helper
 * question nobody settled for more than a day. waitingElsewhere drops those on
 * purpose; this is the one place that names the oldest so Nono can offer to go
 * and look. Archived chats and the chat on screen are left out.
 */
export function abandonedWait(
  sessions: WaitSession[] | undefined,
  activeId: string | null,
  asks?: Record<string, { callId: string }[]> | undefined,
  now: number = Date.now(),
  staleMs: number = ABANDONED_WAIT_MS,
): AbandonedWait | null {
  const when = (session: WaitSession) => typeof session.updatedAt === 'number' ? session.updatedAt : Date.parse(session.updatedAt ?? '') || 0;
  const waiting = (sessions ?? []).filter((session) => {
    if (session.id === activeId || session.archived) return false;
    const last = session.messages?.at(-1);
    const waits = !!last?.tools?.some((tool) => tool.state === 'proposed') || (asks?.[session.id]?.length ?? 0) > 0;
    if (!waits) return false;
    const at = when(session);
    return at > 0 && now - at > staleMs;
  });
  if (!waiting.length) return null;
  const oldest = waiting.reduce((a, b) => (when(a) <= when(b) ? a : b));
  const title = (oldest.title ?? '').trim() || oldest.id;
  return { id: oldest.id, title, key: `${oldest.id}:${when(oldest)}` };
}
