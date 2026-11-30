/**
 * What the Live pane can and cannot know about its own frame.
 *
 * The frame runs with `sandbox="allow-scripts"` and no same-origin right, so the
 * pane cannot read its address, its scroll or its fields; the bridge injected
 * into the served page (shared/sandbox-bridge.mjs) posts them out instead. This
 * file is the parent's half: the address it builds, the project path it reads
 * back, and the validation of what comes in, because a page inside the frame is
 * untrusted and may post anything with the right shape.
 */

/** One field the person changed, as the bridge describes it. */
export type LiveField = {
  key: string;
  tag: string;
  id: string;
  name: string;
  type: string;
  value: string;
  checked?: boolean;
};

/** Where a document was scrolled and what was put into it. */
export type LiveState = { path: string; scrollX: number; scrollY: number; fields: LiveField[] };

export const LIVE_LIMIT = 2000;

/**
 * The address that runs one file of a project at the project's own origin. That
 * origin serves the project's folder as its root, so an absolute `/style.css` is
 * the project's stylesheet and the page has storage of its own.
 */
export function previewAddress(origin: string, path: string, stamp: number): string {
  const base = String(origin ?? '').replace(/\/+$/, '');
  const clean = String(path).replace(/\\/g, '/').replace(/^\/+/, '');
  const segments = clean.split('/').filter(Boolean).map(encodeURIComponent).join('/');
  return `${base}/${segments}?v=${Math.round(stamp) || 0}`;
}

/**
 * The project path a preview address names, or null when it is not one. A folder
 * address is served as its index, so it reads back as that file rather than as a
 * path that would never equal the page the pane asked for.
 */
export function projectPath(address: unknown): string | null {
  if (typeof address !== 'string' || !address) return null;
  let pathname = address;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(address)) {
    try {
      pathname = new URL(address).pathname;
    } catch {
      return null;
    }
  } else {
    const stop = pathname.search(/[?#]/);
    if (stop !== -1) pathname = pathname.slice(0, stop);
  }
  let rel;
  try {
    rel = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  rel = rel.replace(/^\/+/, '');
  /* Addresses that named the project inside the path still read, so a pane saved
     before the preview got an origin of its own keeps working. */
  if (rel.startsWith('api/preview/')) {
    const rest = rel.slice('api/preview/'.length);
    const cut = rest.indexOf('/');
    if (cut === -1) return null;
    rel = rest.slice(cut + 1);
  }
  if (!rel || rel.endsWith('/')) rel += 'index.html';
  return rel;
}

/** Whether two project paths name the same document. */
export function sameDocument(a: unknown, b: unknown): boolean {
  const left = typeof a === 'string' ? a.replace(/^\/+/, '') : null;
  const right = typeof b === 'string' ? b.replace(/^\/+/, '') : null;
  return !!left && left === right;
}

/** The frame saying which document it is showing now. */
export function isLivePlace(value: unknown): value is { kind: 'place'; path: string } {
  if (!value || typeof value !== 'object') return false;
  const data = value as { source?: unknown; kind?: unknown; path?: unknown };
  return data.source === 'nostroma-sandbox' && data.kind === 'place' && typeof data.path === 'string';
}

/** The answer to one capture, and only to the question that was asked. */
export function isLiveAnswer(value: unknown, token: number): value is { kind: 'state'; token: number; state: unknown } {
  if (!value || typeof value !== 'object') return false;
  const data = value as { source?: unknown; kind?: unknown; token?: unknown };
  return data.source === 'nostroma-sandbox' && data.kind === 'state' && data.token === token;
}

/**
 * A captured state, or null. Everything in it came from the page, so every part
 * is checked and the list is bounded; a page that posts a thousand fields or a
 * negative scroll is simply not restored.
 */
export function liveState(value: unknown): LiveState | null {
  if (!value || typeof value !== 'object') return null;
  const state = value as Partial<LiveState>;
  if (typeof state.path !== 'string' || !projectPath(state.path)) return null;
  const count = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) && n >= 0 ? Math.round(n) : 0);
  const fields = Array.isArray(state.fields) ? state.fields : [];
  return {
    path: state.path,
    scrollX: count(state.scrollX),
    scrollY: count(state.scrollY),
    fields: fields
      .filter((field): field is LiveField => !!field && typeof field === 'object' && typeof (field as LiveField).tag === 'string')
      .slice(0, LIVE_LIMIT)
      .map((field) => ({
        key: String(field.key ?? ''),
        tag: String(field.tag ?? ''),
        id: String(field.id ?? ''),
        name: String(field.name ?? ''),
        type: String(field.type ?? ''),
        value: typeof field.value === 'string' ? field.value : '',
        checked: field.checked === true,
      })),
  };
}
