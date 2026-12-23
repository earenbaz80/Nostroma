/**
 * Web search and web page tools for Nostroma's own agent loop.
 *
 * `web_search` reuses the app's search providers (DuckDuckGo with Bing as the second
 * source, or Exa / Perplexity / DeepSeek with the person's saved key). `web_fetch`
 * opens a public http/https page, refusing localhost and private network addresses,
 * follows a bounded number of redirects, caps the response size and returns readable
 * text. Failures are plain sentences with the technical text behind `Details:`, and
 * the search key is never included in a result or a message.
 */
import { lookup as dnsLookup } from 'node:dns/promises';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import { Readable } from 'node:stream';
import { createDuckDuckGoSearch } from '../web-search-ddg.mjs';
import { createExaSearch, createPerplexitySearch, createDeepSeekSearch } from '../web-search-keyed.mjs';
import { plainToolError } from './events.mjs';

export const WEB_FETCH_TIMEOUT_MS = 15_000;
export const WEB_FETCH_MAX_BYTES = 512_000;
export const WEB_FETCH_MAX_REDIRECTS = 5;
export const SEARCH_MAX_RESULTS = 10;
export const SEARCH_MAX_QUERIES = 4;

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const PAGE_HEADERS = {
  'user-agent': USER_AGENT,
  accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,text/plain;q=0.8,application/json;q=0.7,*/*;q=0.1',
  'accept-language': 'en-US,en;q=0.9',
};

export class WebFetchError extends Error {
  constructor(message, code = 'WEB_FETCH_FAILED', status = null) {
    super(message);
    this.name = 'WebFetchError';
    this.code = code;
    this.status = status;
  }
}

const V4_BLOCKS = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24],
  ['224.0.0.0', 4], ['240.0.0.0', 4],
];
const ipv4Number = ip => ip.split('.').reduce((value, part) => ((value << 8) | Number(part)) >>> 0, 0);
const V4_BLOCK_NUMBERS = V4_BLOCKS.map(([base, bits]) => [ipv4Number(base), bits]);

function isPublicIPv4(ip) {
  const parts = ip.split('.');
  if (parts.length !== 4 || parts.some(part => !/^\d{1,3}$/.test(part) || Number(part) > 255)) return false;
  const value = ipv4Number(ip);
  for (const [base, bits] of V4_BLOCK_NUMBERS) {
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    if ((value & mask) === (base & mask)) return false;
  }
  return true;
}

function ipv6Groups(raw) {
  let value = String(raw ?? '').toLowerCase();
  if (value.startsWith('[') && value.endsWith(']')) value = value.slice(1, -1);
  const zone = value.indexOf('%');
  if (zone >= 0) value = value.slice(0, zone);
  const lastColon = value.lastIndexOf(':');
  if (lastColon >= 0 && value.slice(lastColon + 1).includes('.')) {
    const v4 = value.slice(lastColon + 1).split('.').map(Number);
    if (v4.length !== 4 || v4.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return null;
    value = `${value.slice(0, lastColon + 1)}${((v4[0] << 8) | v4[1]).toString(16)}:${((v4[2] << 8) | v4[3]).toString(16)}`;
  }
  let parts;
  if (value.includes('::')) {
    if (value.indexOf('::') !== value.lastIndexOf('::')) return null;
    const [left, right] = value.split('::');
    const l = left ? left.split(':') : [];
    const r = right ? right.split(':') : [];
    if (l.length + r.length > 7) return null;
    parts = [...l, ...Array(8 - l.length - r.length).fill('0'), ...r];
  } else {
    parts = value.split(':');
  }
  if (parts.length !== 8) return null;
  const groups = parts.map(part => parseInt(part, 16));
  return groups.some(n => !Number.isInteger(n) || n < 0 || n > 0xffff) ? null : groups;
}

function isPublicIPv6(ip) {
  const g = ipv6Groups(ip);
  if (!g) return false;
  const firstFiveZero = g.slice(0, 5).every(v => v === 0);
  if (firstFiveZero && g[5] === 0 && (g[6] === 0 || g[6] === 1)) return false;          // :: and ::1
  if (firstFiveZero && g[5] === 0xffff) {                                                 // ::ffff:a.b.c.d
    return isPublicIPv4(`${g[6] >> 8}.${g[6] & 255}.${g[7] >> 8}.${g[7] & 255}`);
  }
  if (g.slice(0, 6).every(v => v === 0)) return false;                                    // deprecated IPv4-compatible
  if ((g[0] & 0xfe00) === 0xfc00) return false;                                           // fc00::/7 unique local
  if ((g[0] & 0xffc0) === 0xfe80) return false;                                           // fe80::/10 link local
  if ((g[0] & 0xff00) === 0xff00) return false;                                           // multicast
  if (g[0] === 0x2001 && g[1] === 0x0db8) return false;                                   // documentation
  if (g[0] === 0x0100 && g[1] === 0 && g[2] === 0 && g[3] === 0) return false;            // discard-only
  if (g[0] === 0x0064 && g[1] === 0xff9b) return false;                                   // NAT64
  if (g[0] === 0x2002) return isPublicIPv4(`${g[1] >> 8}.${g[1] & 255}.${g[2] >> 8}.${g[2] & 255}`); // 6to4
  return (g[0] & 0xe000) === 0x2000;                                                      // global unicast 2000::/3
}

/** Whether an IP address is on the public internet (not localhost, a private network or a reserved range). */
export function isPublicAddress(ip) {
  const family = isIP(String(ip ?? ''));
  if (family === 4) return isPublicIPv4(String(ip));
  if (family === 6) return isPublicIPv6(String(ip));
  return false;
}

const defaultLookup = (hostname, options) => dnsLookup(hostname, options);

/**
 * Parse a URL, refuse anything but a public http/https address, and return the validated
 * address to connect to. The connection layer must use this address instead of resolving
 * the host name again, so a second DNS answer cannot point at a private address.
 */
export async function resolvePublicUrl(raw, { lookup = defaultLookup, signal } = {}) {
  let url;
  try {
    url = new URL(String(raw ?? '').trim());
  } catch {
    throw new WebFetchError(`web fetch failed: invalid URL ${JSON.stringify(String(raw ?? '').slice(0, 200))}`);
  }
  if (signal?.aborted) throw new WebFetchError('The web page request was cancelled.', 'WEB_ABORTED');
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new WebFetchError(`web fetch failed: only http and https pages can be opened (not ${url.protocol.replace(':', '')})`);
  }
  let host = url.hostname;
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
  if (!host) throw new WebFetchError('web fetch failed: the address has no host name');
  if (/^localhost$/i.test(host) || /\.localhost$/i.test(host)) {
    throw new WebFetchError(`URL hostname "${host}" resolves to a non-public IP address.`);
  }
  const literalFamily = isIP(host);
  if (literalFamily) {
    if (!isPublicAddress(host)) throw new WebFetchError(`URL hostname "${host}" resolves to a non-public IP address.`);
    return { url, address: host, family: literalFamily };
  }
  let found;
  try {
    found = await lookup(host, { all: true, verbatim: true });
  } catch (error) {
    throw new WebFetchError(`getaddrinfo ${error?.code ?? 'ENOTFOUND'} ${host}: ${error?.message ?? 'lookup failed'}`);
  }
  if (signal?.aborted) throw new WebFetchError('The web page request was cancelled.', 'WEB_ABORTED');
  const rows = Array.isArray(found) ? found : [found];
  const addresses = rows.map(row => {
    const address = typeof row === 'string' ? row : row?.address;
    const family = typeof row === 'object' && row?.family ? Number(row.family) : (isIP(address) === 6 ? 6 : 4);
    return address ? { address, family } : null;
  }).filter(Boolean);
  if (!addresses.length) throw new WebFetchError(`getaddrinfo ENOTFOUND ${host}`);
  if (addresses.some(entry => !isPublicAddress(entry.address))) {
    throw new WebFetchError(`URL hostname "${host}" resolves to a non-public IP address.`);
  }
  return { url, address: addresses[0].address, family: addresses[0].family };
}

/** Parse a URL and refuse anything but a public http/https address. */
export async function validatePublicUrl(raw, options = {}) {
  return (await resolvePublicUrl(raw, options)).url;
}

/** DNS callback for the connection layer: it always returns the address already validated for this hop. */
export function pinnedDnsLookup(address, family) {
  const pin = { address, family: Number(family) === 6 ? 6 : 4 };
  return (hostname, options, callback) => {
    if (typeof options === 'function') { callback = options; options = {}; }
    if (options?.all) callback(null, [{ address: pin.address, family: pin.family }]);
    else callback(null, pin.address, pin.family);
  };
}

/**
 * One HTTP/HTTPS GET whose connection is pinned to an address that was already validated.
 * The host name stays in the URL, so the Host header and TLS SNI/certificate checks keep
 * using it, but no DNS lookup happens at connect time.
 */
export function requestPinnedPage(urlInput, { address, family, headers = PAGE_HEADERS, signal } = {}) {
  const url = urlInput instanceof URL ? urlInput : new URL(String(urlInput));
  return new Promise((resolve, reject) => {
    if (!address || !isPublicAddress(address)) {
      reject(new WebFetchError(`URL hostname "${url.hostname}" resolves to a non-public IP address.`));
      return;
    }
    let host = url.hostname;
    if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
    const literal = isIP(host) !== 0;
    const lookup = literal ? undefined : pinnedDnsLookup(address, family);
    const ask = url.protocol === 'https:' ? httpsRequest : httpRequest;
    let req;
    try {
      req = ask(url, {
        method: 'GET', headers, agent: false, signal,
        ...(lookup ? { lookup } : {}),
      }, response => {
        const status = Number(response.statusCode) || 0;
        const outHeaders = new Headers();
        for (const [name, value] of Object.entries(response.headers)) {
          if (value === undefined) continue;
          if (Array.isArray(value)) for (const item of value) outHeaders.append(name, String(item));
          else outHeaders.set(name, String(value));
        }
        const body = status >= 200 && status < 300 ? Readable.toWeb(response) : null;
        if (!body) response.resume?.();
        resolve(new Response(body, { status, headers: outHeaders }));
      });
    } catch (error) {
      reject(error);
      return;
    }
    req.on('error', reject);
    req.end();
  });
}

async function readBody(response, maxBytes) {
  const limit = Number.isFinite(maxBytes) && maxBytes > 0 ? Math.floor(maxBytes) : WEB_FETCH_MAX_BYTES;
  if (response?.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const chunks = [];
    let bytes = 0;
    let truncated = false;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = value instanceof Uint8Array ? value : new TextEncoder().encode(String(value));
      if (bytes + chunk.length > limit) {
        if (limit > bytes) chunks.push(chunk.slice(0, limit - bytes));
        bytes = limit;
        truncated = true;
        try { await reader.cancel(); } catch { /* body already closed */ }
        break;
      }
      chunks.push(chunk);
      bytes += chunk.length;
    }
    const merged = new Uint8Array(bytes);
    let offset = 0;
    for (const chunk of chunks) { merged.set(chunk, offset); offset += chunk.length; }
    return { text: new TextDecoder().decode(merged), truncated };
  }
  if (typeof response?.arrayBuffer === 'function') {
    const buffer = new Uint8Array(await response.arrayBuffer());
    const slice = buffer.length > limit ? buffer.slice(0, limit) : buffer;
    return { text: new TextDecoder().decode(slice), truncated: buffer.length > limit };
  }
  const text = typeof response?.text === 'function' ? await response.text() : '';
  if (text.length <= limit) return { text, truncated: false };
  return { text: text.slice(0, limit), truncated: true };
}

const isTextContentType = type => !type
  || type.startsWith('text/')
  || type === 'application/json'
  || type === 'application/xml'
  || type === 'application/xhtml+xml'
  || type.endsWith('+xml')
  || type.endsWith('+json');

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'", '#x27': "'" };
const decodeEntities = text => String(text).replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (whole, key) => {
  if (key[0] === '#') {
    const code = key[1].toLowerCase() === 'x' ? parseInt(key.slice(2), 16) : parseInt(key.slice(1), 10);
    return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : whole;
  }
  return ENTITIES[key.toLowerCase()] ?? whole;
});

function titleOf(html) {
  const match = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(String(html));
  if (!match) return '';
  return decodeEntities(match[1].replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim().slice(0, 300);
}

/** Readable text from a page: scripts, styles and tags removed, block elements kept as lines. */
export function htmlToText(html) {
  let text = String(html ?? '')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|template|svg|head)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ');
  text = text
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\/\s*(p|div|li|tr|td|th|h[1-6]|section|article|header|footer|table|ul|ol|pre|blockquote|dt|dd)\s*>/gi, '\n')
    .replace(/<[^>]*>/g, '');
  return decodeEntities(text)
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t\f\v\u00a0]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Fetch one public page pinned to the validated address, revalidating every redirect and capping the body. Throws WebFetchError. */
export async function fetchPublicPage(input, {
  fetch: fetchImpl = null,
  request: requestImpl = null,
  lookup = defaultLookup,
  timeoutMs = WEB_FETCH_TIMEOUT_MS,
  maxBytes = WEB_FETCH_MAX_BYTES,
  maxRedirects = WEB_FETCH_MAX_REDIRECTS,
  signal = null,
} = {}) {
  if (requestImpl === null && fetchImpl === null && typeof httpRequest !== 'function') {
    throw new WebFetchError('web fetch failed: network access is not available');
  }
  let target = await resolvePublicUrl(input, { lookup, signal });
  const timeout = Number.isFinite(timeoutMs) && timeoutMs > 0 ? AbortSignal.timeout(timeoutMs) : null;
  const combined = signal && timeout ? AbortSignal.any([signal, timeout]) : timeout ?? signal ?? undefined;
  const failure = error => {
    if (signal?.aborted) return new WebFetchError('The web page request was cancelled.', 'WEB_ABORTED');
    if (timeout?.aborted) return new WebFetchError('web fetch failed: timed out');
    return new WebFetchError(`web fetch failed: ${error?.message || 'network error'}`);
  };
  const open = async current => {
    if (typeof requestImpl === 'function') {
      return requestImpl(current.url, { address: current.address, family: current.family, headers: PAGE_HEADERS, signal: combined });
    }
    if (typeof fetchImpl === 'function') {
      return fetchImpl(current.url.href, { method: 'GET', redirect: 'manual', headers: PAGE_HEADERS, signal: combined });
    }
    return requestPinnedPage(current.url, { address: current.address, family: current.family, headers: PAGE_HEADERS, signal: combined });
  };
  let redirects = 0;
  for (;;) {
    if (signal?.aborted) throw new WebFetchError('The web page request was cancelled.', 'WEB_ABORTED');
    let response;
    try {
      response = await open(target);
    } catch (error) {
      throw failure(error);
    }
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers?.get?.('location');
      try { await response.body?.cancel?.(); } catch { /* body already closed */ }
      if (!location) throw new WebFetchError(`web fetch failed: HTTP ${response.status} without a location`);
      redirects += 1;
      if (redirects > maxRedirects) throw new WebFetchError('web fetch failed: too many redirects');
      let next;
      try { next = new URL(location, target.url).href; } catch { throw new WebFetchError('web fetch failed: invalid redirect address'); }
      target = await resolvePublicUrl(next, { lookup, signal });
      continue;
    }
    if (response.status < 200 || response.status >= 300) {
      throw new WebFetchError(`web fetch failed: the page answered HTTP ${response.status}`, 'WEB_FETCH_FAILED', response.status);
    }
    const contentType = String(response.headers?.get?.('content-type') ?? '').split(';')[0].trim().toLowerCase();
    if (!isTextContentType(contentType)) {
      throw new WebFetchError(`web fetch failed: ${contentType} is not a text page`);
    }
    let body;
    try {
      body = await readBody(response, maxBytes);
    } catch (error) {
      throw failure(error);
    }
    const { text, truncated } = body;
    const html = contentType === 'text/html' || contentType === 'application/xhtml+xml' || /<html\b|<body\b|<title\b/i.test(text);
    const title = html ? titleOf(text) : '';
    const content = html ? htmlToText(text) : text.trim();
    return { url: target.url.href, ...(title ? { title } : {}), ...(contentType ? { contentType } : {}), content, truncated };
  }
}

function plainFetchFailure(error) {
  const code = error instanceof WebFetchError ? error.code : 'WEB_FETCH_FAILED';
  const raw = String(error?.message ?? error ?? 'web fetch failed');
  const plain = plainToolError(raw) ?? 'That web page could not be opened. Check the address and your internet connection.';
  return { ok: false, error: { code, message: `${plain}\n\nDetails: ${raw}` } };
}

function searchFailure(error, key) {
  const raw = String(error?.message ?? error ?? 'The search failed.');
  const message = key && key.length >= 4 ? raw.replaceAll(key, '[redacted]') : raw;
  const code = typeof error?.code === 'string' && error.code ? error.code : 'WEB_PROVIDER_ERROR';
  return { ok: false, error: { code, message } };
}

function mockSearch(searchMock) {
  if (searchMock === 'offline') return { fetch: async () => { throw new TypeError('fetch failed'); } };
  if (searchMock === 'limited') {
    return {
      fetch: async url => new Response('<html>please verify you are human: captcha</html>', {
        status: /duckduckgo/i.test(String(url)) ? 202 : 429,
      }),
    };
  }
  return null;
}

const cleanSource = source => {
  if (!source || typeof source.url !== 'string' || !source.url) return null;
  const out = { url: source.url };
  if (typeof source.title === 'string' && source.title) out.title = source.title;
  if (typeof source.snippet === 'string' && source.snippet) out.snippet = source.snippet;
  if (typeof source.publishedAt === 'string' && source.publishedAt) out.publishedAt = source.publishedAt;
  return out;
};

/**
 * Build the `web_search` and `web_fetch` tool definitions. Options are injectable for tests:
 * `tools` returns the Settings view, `searchProvider` overrides every search backend, and
 * `fetch` / `lookup` / `now` / `sleep` / `random` replace network and clock functions.
 */
export function createWebTools({
  tools = () => undefined,
  searchMock = null,
  searchProvider = null,
  fetch: fetchOption = null,
  request: requestOption = null,
  lookup = null,
  now = Date.now,
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
  random = Math.random,
  timeoutMs = WEB_FETCH_TIMEOUT_MS,
  maxBytes = WEB_FETCH_MAX_BYTES,
  maxRedirects = WEB_FETCH_MAX_REDIRECTS,
} = {}) {
  const viewOf = context => {
    try {
      const view = context?.tools ?? (typeof tools === 'function' ? tools() : tools);
      return view && typeof view === 'object' ? view : null;
    } catch { return null; }
  };
  let builtin = null;
  const builtinProvider = () => {
    if (!builtin) {
      const mock = searchMock ? mockSearch(searchMock) : null;
      builtin = mock
        ? createDuckDuckGoSearch({ ...mock, now, sleep, random })
        : createDuckDuckGoSearch({
          ...(typeof fetchOption === 'function' ? { fetch: fetchOption } : {}),
          now, sleep, random,
        });
    }
    return builtin;
  };
  const keyOf = view => (typeof view?.search?.key === 'string' ? view.search.key : '');
  const providerFor = view => {
    if (searchProvider) return searchProvider;
    if (searchMock) return builtinProvider();
    const provider = view?.search?.provider ?? 'builtin';
    const key = keyOf(view);
    if (provider === 'exa' && key) return createExaSearch({ key });
    if (provider === 'perplexity' && key) return createPerplexitySearch({ key });
    if (provider === 'deepseek' && key) return createDeepSeekSearch({ key });
    return builtinProvider();
  };
  const fetchImpl = typeof fetchOption === 'function' ? fetchOption : null;
  const requestImpl = typeof requestOption === 'function' ? requestOption : null;
  const lookupImpl = typeof lookup === 'function' ? lookup : defaultLookup;

  return [
    {
      name: 'web_search',
      group: 'search',
      description: 'Search the web with the search service chosen in Settings. Returns sources with titles, web addresses and snippets. Do not retry a search that says it is limited.',
      parameters: {
        type: 'object',
        properties: {
          queries: {
            type: 'array',
            items: { type: 'string', minLength: 1 },
            minItems: 1,
            maxItems: SEARCH_MAX_QUERIES,
            description: 'The search words, one to four queries.',
          },
          query: { type: 'string', minLength: 1, description: 'One search query, when queries is not used.' },
          max_results: { type: 'integer', minimum: 1, maximum: SEARCH_MAX_RESULTS, description: 'Most sources to return for each query. Default 10.' },
        },
      },
      execute: async (args, context) => {
        const view = viewOf(context);
        const queries = (Array.isArray(args.queries) ? args.queries : (args.query !== undefined ? [args.query] : []))
          .map(query => String(query ?? '').trim())
          .filter(Boolean)
          .slice(0, SEARCH_MAX_QUERIES);
        if (!queries.length) {
          return { ok: false, error: { code: 'WEB_PROVIDER_ERROR', message: 'Type what to search for.' } };
        }
        const maxResults = Number.isFinite(args.max_results) ? Math.min(SEARCH_MAX_RESULTS, Math.max(1, Math.trunc(args.max_results))) : SEARCH_MAX_RESULTS;
        const key = keyOf(view);
        const provider = providerFor(view);
        const sources = [];
        const seen = new Set();
        const contents = [];
        let truncated = false;
        for (const query of queries) {
          let result;
          try {
            result = await provider.search({ query, maxResults }, context?.signal);
          } catch (error) {
            return searchFailure(error, key);
          }
          if (result?.content && typeof result.content === 'string') contents.push(result.content);
          if (result?.truncated === true) truncated = true;
          for (const row of Array.isArray(result?.sources) ? result.sources : []) {
            const source = cleanSource(row);
            if (!source || seen.has(source.url)) continue;
            seen.add(source.url);
            sources.push(source);
          }
        }
        return {
          ok: true,
          ...(contents.length ? { content: contents.join('\n\n') } : {}),
          sources: sources.slice(0, maxResults * queries.length),
          truncated,
        };
      },
    },
    {
      name: 'web_fetch',
      group: 'fetch',
      description: 'Open a public web page over http or https and return its title and readable text. Local and private network addresses are refused. The page’s site sees the request.',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', minLength: 1, description: 'The http or https address of the page to open.' },
        },
        required: ['url'],
      },
      execute: async (args, context) => {
        try {
          const page = await fetchPublicPage(args.url, {
            ...(fetchImpl ? { fetch: fetchImpl } : {}),
            ...(requestImpl ? { request: requestImpl } : {}),
            lookup: lookupImpl,
            timeoutMs,
            maxBytes,
            maxRedirects,
            signal: context?.signal ?? null,
          });
          return { ok: true, ...page };
        } catch (error) {
          return plainFetchFailure(error);
        }
      },
    },
  ];
}
