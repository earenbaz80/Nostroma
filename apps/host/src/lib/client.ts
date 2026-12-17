import { userError } from './format';
/** Thin HTTP client for the Nostroma host. Zero deps, works in browser and Electron renderer. */

const BASE = (globalThis as { __NOSTROMA_HOST__?: string }).__NOSTROMA_HOST__ ?? '';

/**
 * What a failed answer says. The body's own `error` wins. A 502 or 503 with none
 * is what one proxy or another says when the process behind it is not running —
 * `npm run dev:web` without `npm run dev:host` is the everyday case — so that
 * one is named with the command that starts it.
 */
export const HOST_DOWN = 'The Node host is not running. Start it with npm run dev:host.';

function failure(status: number, statusText: string, data: unknown): string {
  const said = (data as { error?: string } | undefined)?.error;
  if (said) return said;
  if (status === 502 || status === 503) return HOST_DOWN;
  return `Request failed (${status} ${statusText})`;
}

/** A body that is not JSON (an HTML error page, an empty answer) reads as no body. */
function readBody(text: string): unknown {
  if (!text) return undefined;
  try { return JSON.parse(text) as unknown; } catch { return undefined; }
}

/** The bytes of an answer that is not JSON: a download, such as a project archive. */
export async function getBytes(path: string): Promise<Blob> {
  const res = await fetch(`${BASE}${path}`);
  if (!res.ok) {
    const data = readBody(await res.text().catch(() => ''));
    throw new ApiError(failure(res.status, res.statusText, data), res.status, data);
  }
  return res.blob();
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body?: unknown,
  ) {
    super(userError(message));
    this.name = 'ApiError';
  }
}

async function request<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method,
    signal,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  const data = readBody(text);
  if (!res.ok) throw new ApiError(failure(res.status, res.statusText, data), res.status, data);
  return data as T;
}

/**
 * POST a request whose answer arrives as newline-delimited JSON events, so a
 * long command can be followed while it runs instead of waited on. Returns when
 * the stream closes; a failed request throws the same ApiError as the rest.
 */
export async function postStream(
  path: string,
  body: unknown,
  onEvent: (event: Record<string, unknown>) => void,
  signal?: AbortSignal,
): Promise<void> {
  const res = await fetch(`${BASE}${path}`, {
    method: 'POST',
    signal,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const data = readBody(await res.text());
    throw new ApiError(failure(res.status, res.statusText, data), res.status, data);
  }
  if (!res.body) throw new ApiError('The answer could not be read.', res.status, undefined);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  /* A chunk can end mid-line, so only complete lines are read as events. */
  const take = (text: string) => {
    buffer += text;
    let end = buffer.indexOf('\n');
    while (end !== -1) {
      const line = buffer.slice(0, end).trim();
      buffer = buffer.slice(end + 1);
      if (line) onEvent(JSON.parse(line) as Record<string, unknown>);
      end = buffer.indexOf('\n');
    }
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    take(decoder.decode(value, { stream: true }));
  }
  take(decoder.decode());
  const last = buffer.trim();
  if (last) onEvent(JSON.parse(last) as Record<string, unknown>);
}

export const api = {
  get: <T>(path: string, signal?: AbortSignal) => request<T>('GET', path, undefined, signal),
  post: <T>(path: string, body?: unknown) => request<T>('POST', path, body),
  patch: <T>(path: string, body?: unknown) => request<T>('PATCH', path, body),
  put: <T>(path: string, body?: unknown) => request<T>('PUT', path, body),
  del: <T>(path: string) => request<T>('DELETE', path),
  /** Raw bytes, for a picture the host keeps in a folder (the wallpaper chooser). */
  upload: async <T>(path: string, body: Blob, name: string): Promise<T> => {
    const res = await fetch(`${BASE}${path}?name=${encodeURIComponent(name)}`, {
      method: 'POST',
      headers: { 'content-type': body.type || 'application/octet-stream' },
      body,
    });
    const data = readBody(await res.text());
    if (!res.ok) throw new ApiError(failure(res.status, res.statusText, data), res.status, data);
    return data as T;
  },
};

export interface StreamEvent {
  event: string;
  data: Record<string, unknown>;
}

/** Subscribe to the host event stream. Returns an unsubscribe function. */
export function onEvent(handler: (e: StreamEvent) => void, onStatus?: (s: 'live' | 'offline') => void) {
  let source: EventSource;
  let seenAt = Date.now();
  const names = ['engine', 'engine-install', 'monitor', 'models', 'native', 'image-models', 'runtime', 'providers', 'serving', 'phone', 'download', 'log', 'setup', 'skills', 'task', 'goal', 'timeskip', 'plan', 'queue', 'chats', 'turn'];
  const connect = () => {
    source?.close();
    seenAt = Date.now();
    source = new EventSource(`${BASE}/api/events`);
    for (const name of names) {
      source.addEventListener(name, ((ev: MessageEvent) => {
        seenAt = Date.now();
        try { handler({ event: name, data: JSON.parse(ev.data) as Record<string, unknown> }); }
        catch { /* Ignore malformed frames without losing valid state. */ }
      }) as EventListener);
    }
    source.addEventListener('open', () => { seenAt = Date.now(); onStatus?.('live'); });
    source.addEventListener('error', () => onStatus?.('offline'));
    source.addEventListener('message', ev => {
      seenAt = Date.now();
      try { handler({ event: 'message', data: JSON.parse((ev as MessageEvent).data) as Record<string, unknown> }); }
      catch { /* Ignore malformed frames. */ }
    });
  };
  connect();
  // The host sends monitor frames each second. Some proxies leave a dead SSE
  // socket open, so silence must also invalidate readings and retry the stream.
  const watchdog = setInterval(() => {
    if (Date.now() - seenAt <= 10000) return;
    onStatus?.('offline');
    connect();
  }, 5000);
  return () => { clearInterval(watchdog); source.close(); };
}

/** POST a JSON body and consume an NDJSON/SSE-ish stream of JSON frames. */
export async function streamPost(
  path: string,
  body: unknown,
  onFrame: (frame: Record<string, unknown>) => void,
  signal?: AbortSignal,
): Promise<void> {
  const res = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok || !res.body) {
    const data = readBody(await res.text().catch(() => ''));
    throw new ApiError(failure(res.status, res.statusText, data), res.status, data);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx: number;
    while ((idx = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      if (!line) continue;
      try {
        onFrame(JSON.parse(line) as Record<string, unknown>);
      } catch {
        /* ignore partial frame */
      }
    }
  }
  if (buffer.trim()) {
    try {
      onFrame(JSON.parse(buffer.trim()) as Record<string, unknown>);
    } catch {
      /* ignore */
    }
  }
}
