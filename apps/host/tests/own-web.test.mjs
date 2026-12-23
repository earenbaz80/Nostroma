/**
 * P4.1: web search and web fetch on the own runtime. Pure tests drive the tools with a
 * pretend web and prove the existing sources, keys, pacing/cache, safe fetch and plain
 * errors; runtime tests prove Manual asks once per chat, deny gives WEB_REFUSAL, Plan
 * refuses, Bypass and the Settings switch run without a question, the search key never
 * reaches a frame, and a limited search stops the model through the real guard.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createWebTools, fetchPublicPage, pinnedDnsLookup } from '../server/agent/own-tools-web.mjs';
import { createOwnTools } from '../server/agent/own-tools.mjs';
import { createOwnRuntime } from '../server/agent/own-loop.mjs';
import { createAgentBridge } from '../server/agent/agent-bridge.mjs';
import { adjudicate, PLAN_REFUSAL, WEB_REFUSAL } from '../server/agent/gate-policy.mjs';
import { BLOCKED_MESSAGE, UNREACHABLE_MESSAGE } from '../server/web-search-ddg.mjs';
import { plainToolError } from '../server/agent/events.mjs';
import { GUARD_NOTES } from '../server/agent/turn-guard.mjs';
import { startScriptedWorker } from './helpers/scripted-worker.mjs';

const HTML = `<div class="result"><h2 class="result__title"><a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fa">Example <b>Domain</b></a></h2><a class="result__snippet">A <b>short</b> snippet.</a></div>`;
const tempDir = (t, prefix = 'nostroma-own-web-') => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* best effort */ } });
  return dir;
};
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const waitFor = async (check, ms = 4000) => {
  const until = Date.now() + ms;
  while (!check()) {
    if (Date.now() > until) throw new Error('condition was not met in time');
    await delay(5);
  }
};
const LOCAL = [{ id: 'local-1', label: 'Scripted', modelId: 'scripted-model', baseUrl: 'http://127.0.0.1:9/v1', key: '', context: 32768 }];
const envOwn = () => ({ ...process.env, NOSTROMA_AGENT: 'own' });
const toolView = (over = {}) => ({
  off: new Set(), scope: { groups: {}, tools: {} },
  search: { provider: 'builtin', key: '' }, webWithoutAsking: false, browserEnabled: false, ...over,
});
const runJson = async (registry, name, args) => JSON.parse(await registry.runTool(name, args));

test('own web: web_search reuses DuckDuckGo with its pacing and cache through the own tool', async () => {
  let clock = 1_000_000;
  let calls = 0;
  const waits = [];
  const fetchImpl = async (url, init) => {
    calls += 1;
    assert.equal(init.method, 'POST');
    assert.match(String(url), /duckduckgo\.com/);
    return new Response(HTML, { status: 200 });
  };
  const view = toolView();
  const definitions = createWebTools({
    tools: () => view, fetch: fetchImpl, now: () => clock,
    sleep: async ms => { waits.push(ms); clock += ms; }, random: () => 0.5,
  });
  const registry = createOwnTools({ definitions, tools: () => view });
  const first = await runJson(registry, 'web_search', { queries: ['nostroma engine'] });
  assert.equal(first.ok, true);
  assert.deepEqual(first.sources, [{ url: 'https://example.com/a', title: 'Example Domain', snippet: 'A short snippet.' }]);
  assert.equal(first.truncated, false);
  await runJson(registry, 'web_search', { query: 'NOSTROMA ENGINE' });
  assert.equal(calls, 1, 'the same question is answered from the search cache');
  const second = await runJson(registry, 'web_search', { queries: ['another one'] });
  assert.equal(second.ok, true);
  assert.equal(calls, 2);
  assert.ok(waits.some(ms => ms >= 1400), 'the next request waited for the polite gap');
  assert.equal((await runJson(registry, 'web_search', { query: '' })).error.message, 'The tool "web_search" expects "query" to be at least 1 characters.');

  const offView = toolView({ off: new Set(['search', 'fetch']) });
  const offRegistry = createOwnTools({ definitions: createWebTools({ tools: () => offView }), tools: () => offView });
  assert.deepEqual(offRegistry.names(), [], 'switched-off web groups are not offered');
});

test('own web: Exa, Perplexity and DeepSeek use the saved key, and a missing key falls back to DuckDuckGo', async () => {
  const realFetch = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url, init) => {
    const address = String(url);
    seen.push({ url: address, authorization: init.headers.authorization });
    if (address.includes('api.exa.ai')) return new Response(JSON.stringify({ results: [{ url: 'https://e.example', title: 'E', highlights: ['hl'] }] }));
    if (address.includes('api.perplexity.ai')) return new Response(JSON.stringify({ choices: [{ message: { content: 'Answer.' } }], search_results: [{ url: 'https://p.example', title: 'P', snippet: 's' }] }));
    if (address.includes('api.deepseek.com')) return new Response(JSON.stringify({ results: [{ url: 'https://d.example', title: 'D', snippet: 'sn', summary: 'sum' }] }));
    throw new Error(`unexpected fetch ${address}`);
  };
  try {
    for (const [provider, url] of [['exa', 'https://e.example'], ['perplexity', 'https://p.example'], ['deepseek', 'https://d.example']]) {
      const view = toolView({ search: { provider, key: 'exa-secret-key-123' } });
      const registry = createOwnTools({ definitions: createWebTools({ tools: () => view }), tools: () => view });
      const result = await runJson(registry, 'web_search', { queries: ['q'] });
      assert.equal(result.ok, true, provider);
      assert.equal(result.sources[0].url, url, provider);
      assert.equal(JSON.stringify(result).includes('exa-secret-key-123'), false, `${provider}: the key is not in the result`);
      assert.equal(seen.at(-1).authorization, 'Bearer exa-secret-key-123');
      if (provider === 'perplexity') assert.equal(result.content, 'Answer.');
    }
    assert.match(seen.find(item => item.url.includes('api.deepseek.com')).url, /\/v1\/tools\/search$/);
  } finally { globalThis.fetch = realFetch; }

  let fallbackCalled = 0;
  const fallbackView = toolView({ search: { provider: 'exa', key: '' } });
  const fallback = createOwnTools({
    definitions: createWebTools({
      tools: () => fallbackView,
      fetch: async () => { fallbackCalled += 1; return new Response(HTML, { status: 200 }); },
    }),
    tools: () => fallbackView,
  });
  const result = await runJson(fallback, 'web_search', { queries: ['fallback'] });
  assert.equal(result.ok, true);
  assert.equal(fallbackCalled, 1, 'a keyed service without its key uses DuckDuckGo');
});

test('own web: limited and offline search results are plain and tell the model not to retry', async () => {
  let clock = 5_000_000;
  const tick = { now: () => clock, sleep: async ms => { clock += ms; } };
  const limitedRegistry = createOwnTools({
    definitions: createWebTools({ tools: () => toolView(), searchMock: 'limited', ...tick }),
    tools: () => toolView(),
  });
  const limited = await runJson(limitedRegistry, 'web_search', { queries: ['x'] });
  assert.equal(limited.ok, false);
  assert.equal(limited.error.code, 'WEB_RATE_LIMITED');
  assert.equal(limited.error.message, BLOCKED_MESSAGE);
  assert.match(limited.error.message, /Do not retry this search/);

  const offlineRegistry = createOwnTools({
    definitions: createWebTools({ tools: () => toolView(), searchMock: 'offline', ...tick }),
    tools: () => toolView(),
  });
  const offline = await runJson(offlineRegistry, 'web_search', { queries: ['x'] });
  assert.equal(offline.ok, false);
  assert.equal(offline.error.code, 'WEB_PROVIDER_ERROR');
  assert.equal(offline.error.message, UNREACHABLE_MESSAGE);
  assert.match(offline.error.message, /Do not retry this search now/);
});

test('own web: web_fetch refuses local and private addresses, follows a checked public page and reports plain errors', async () => {
  let fetched = 0;
  const view = toolView();
  const fakeFetch = async (url, init) => {
    fetched += 1;
    assert.equal(init.method, 'GET');
    assert.equal(init.redirect, 'manual');
    if (String(url).startsWith('https://redirect.test/')) {
      return new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/admin' } });
    }
    if (String(url).startsWith('https://offline.test/')) throw new TypeError('fetch failed');
    if (String(url).startsWith('https://pdf.test/')) {
      return new Response('%PDF-1.4', { status: 200, headers: { 'content-type': 'application/pdf' } });
    }
    return new Response('<!doctype html><html><head><title>Example &amp; Test</title><style>body{color:red}</style></head><body><h1>Hello</h1><script>alert(1)</script><p>Plain <b>text</b>.</p></body></html>', {
      status: 200, headers: { 'content-type': 'text/html; charset=utf-8' },
    });
  };
  const lookup = async host => {
    if (['example.test', 'redirect.test', 'pdf.test', 'offline.test'].includes(host)) return [{ address: '93.184.216.34', family: 4 }];
    if (host === 'private.test') return [{ address: '192.168.1.10', family: 4 }];
    throw Object.assign(new Error('not found'), { code: 'ENOTFOUND' });
  };
  const definitions = createWebTools({ tools: () => view, fetch: fakeFetch, lookup, maxBytes: 4096 });
  const registry = createOwnTools({ definitions, tools: () => view });
  for (const url of ['http://127.0.0.1:9/', 'http://localhost/', 'http://[::1]/', 'http://10.0.0.1/', 'http://169.254.169.254/', 'http://[::ffff:127.0.0.1]/', 'https://private.test/']) {
    const blocked = await runJson(registry, 'web_fetch', { url });
    assert.equal(blocked.ok, false, url);
    assert.equal(blocked.error.code, 'WEB_FETCH_FAILED', url);
    assert.match(blocked.error.message, /^That web page could not be opened\./, url);
    assert.match(blocked.error.message, /non-public IP address/, url);
    assert.match(plainToolError(blocked.error.message), /web page could not be opened/, url);
  }
  assert.equal(fetched, 0, 'a local or private address never reached the network');

  const page = await runJson(registry, 'web_fetch', { url: 'https://example.test/page' });
  assert.equal(page.ok, true);
  assert.equal(page.url, 'https://example.test/page');
  assert.equal(page.title, 'Example & Test');
  assert.match(page.content, /Hello/);
  assert.match(page.content, /Plain text\./);
  assert.doesNotMatch(page.content, /alert\(1\)|color:red/);
  assert.equal(page.truncated, false);

  const beforeRedirect = fetched;
  const redirected = await runJson(registry, 'web_fetch', { url: 'https://redirect.test/' });
  assert.equal(redirected.ok, false);
  assert.match(redirected.error.message, /non-public IP address/);
  assert.equal(fetched, beforeRedirect + 1, 'the private redirect target was refused before any second request');

  const offline = await runJson(registry, 'web_fetch', { url: 'https://offline.test/' });
  assert.equal(offline.ok, false);
  assert.match(offline.error.message, /^That web page could not be opened\./);
  assert.match(offline.error.message, /Details: web fetch failed: fetch failed/);

  const pdf = await runJson(registry, 'web_fetch', { url: 'https://pdf.test/doc' });
  assert.equal(pdf.ok, false);
  assert.match(pdf.error.message, /^That web page could not be opened\./);
  assert.match(pdf.error.message, /not a text page/);

  const truncated = await fetchPublicPage('https://example.test/truncated', {
    fetch: async () => new Response('<html><body><p>' + 'a'.repeat(200) + '</p></body></html>', { status: 200, headers: { 'content-type': 'text/html' } }),
    lookup, timeoutMs: 1000, maxBytes: 60,
  });
  assert.equal(truncated.truncated, true);
  assert.ok(truncated.content.length <= 60);
});

test('own web: web_fetch connects to the validated IP and revalidates every redirect (no DNS rebinding)', async () => {
  const view = toolView();
  const requests = [];
  const lookups = [];
  const answers = {
    'rebind.test': [
      [{ address: '93.184.216.34', family: 4 }],
      [{ address: '127.0.0.1', family: 4 }],
    ],
    'redirect.test': [{ address: '93.184.216.35', family: 4 }],
  };
  const lookup = async host => {
    lookups.push(host);
    const list = answers[host] ?? [];
    return list.length > 1 ? list.shift() : (list[0] ?? []);
  };
  const request = async (url, options) => {
    requests.push({ url: String(url), address: options.address, family: options.family });
    if (String(url) === 'https://rebind.test/start') {
      return new Response(null, { status: 302, headers: { location: 'https://redirect.test/next' } });
    }
    return new Response('<html><head><title>Pinned</title></head><body>Safe page</body></html>', {
      status: 200, headers: { 'content-type': 'text/html' },
    });
  };
  const registry = createOwnTools({
    definitions: createWebTools({ tools: () => view, lookup, request }),
    tools: () => view,
  });
  const result = await runJson(registry, 'web_fetch', { url: 'https://rebind.test/start' });
  assert.equal(result.ok, true);
  assert.equal(result.url, 'https://redirect.test/next');
  assert.equal(result.title, 'Pinned');
  assert.deepEqual(requests, [
    { url: 'https://rebind.test/start', address: '93.184.216.34', family: 4 },
    { url: 'https://redirect.test/next', address: '93.184.216.35', family: 4 },
  ], 'each request used the IP validated for that hop');
  assert.deepEqual(lookups, ['rebind.test', 'redirect.test'], 'the host was resolved once per target; no second DNS answer was used');

  await new Promise((resolve, reject) => {
    pinnedDnsLookup('93.184.216.34', 4)('rebind.test', {}, (error, address, family) => {
      try {
        assert.equal(error, null);
        assert.equal(address, '93.184.216.34');
        assert.equal(family, 4);
        resolve();
      } catch (failure) { reject(failure); }
    });
  });
  await new Promise(resolve => {
    pinnedDnsLookup('93.184.216.34', 4)('rebind.test', { all: true }, (error, rows) => {
      assert.equal(error, null);
      assert.deepEqual(rows, [{ address: '93.184.216.34', family: 4 }]);
      resolve();
    });
  });

  const before = requests.length;
  const privateLookups = [];
  const blockedRegistry = createOwnTools({
    definitions: createWebTools({
      tools: () => view,
      lookup: async host => {
        privateLookups.push(host);
        return host === 'first.test'
          ? [{ address: '93.184.216.34', family: 4 }]
          : [{ address: '10.0.0.5', family: 4 }];
      },
      request: async url => {
        requests.push({ url: String(url) });
        return new Response(null, { status: 302, headers: { location: 'https://inner.test/secret' } });
      },
    }),
    tools: () => view,
  });
  const blocked = await runJson(blockedRegistry, 'web_fetch', { url: 'https://first.test/' });
  assert.equal(blocked.ok, false);
  assert.match(blocked.error.message, /non-public IP address/);
  assert.equal(requests.length, before + 1, 'the private redirect target was never requested');
  assert.deepEqual(privateLookups, ['first.test', 'inner.test'], 'the redirect target was validated again');
});

test('own web: Manual asks once per chat, a yes covers search and fetch, deny gives WEB_REFUSAL, Plan refuses', async t => {
  const dataDir = tempDir(t);
  const requests = [];
  const allFrames = [];
  let searchCalls = 0;
  let fetchCalls = 0;
  const fakeSearch = {
    search: async request => {
      searchCalls += 1;
      return { sources: [{ url: 'https://example.com/a', title: 'Example', snippet: request.query }], truncated: false };
    },
  };
  const fakeFetch = async url => {
    fetchCalls += 1;
    assert.equal(url, 'https://example.test/page');
    return new Response('<html><head><title>Page</title></head><body><p>Hello page</p></body></html>', { status: 200, headers: { 'content-type': 'text/html' } });
  };
  const lookup = async () => [{ address: '93.184.216.34', family: 4 }];
  let webWithoutAsking = false;
  const view = () => toolView({
    search: { provider: 'exa', key: 'exa-secret-key-123' },
    webWithoutAsking,
  });
  const final = { content: 'Done.', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] };
  const stream = async ({ messages }) => {
    requests.push(messages);
    const last = messages.at(-1);
    if (last?.role === 'tool') return final;
    const prompt = typeof last?.content === 'string' ? last.content : '';
    let calls;
    if (prompt.includes('plan-both')) {
      calls = [
        { id: 'p1', name: 'web_search', args: { queries: ['x'] } },
        { id: 'p2', name: 'web_fetch', args: { url: 'https://example.test/page' } },
      ];
    } else if (prompt.includes('fetch-page')) {
      calls = [{ id: 'f1', name: 'web_fetch', args: { url: 'https://example.test/page' } }];
    } else {
      calls = [{ id: 's1', name: 'web_search', args: { queries: [prompt.includes('second') ? 'second query' : 'heat pumps'] } }];
    }
    return {
      content: '', finishReason: 'tool_calls', incompleteToolCalls: 0,
      toolCalls: calls.map(call => ({ id: call.id, name: call.name, arguments: JSON.stringify(call.args) })),
    };
  };
  const runtime = createOwnRuntime({
    dataDir, localInstances: () => LOCAL, tools: view, stream,
    web: { searchProvider: fakeSearch, fetch: fakeFetch, lookup },
  });
  t.after(() => runtime.close());
  const go = (chatId, message, options = {}) => {
    const frames = [];
    const running = runtime.runTurn({
      chatId, message, workspacePath: dataDir, mode: options.mode ?? 'manual',
      ...(options.canAsk !== undefined ? { canAsk: options.canAsk } : {}),
      onFrame: frame => { frames.push(frame); allFrames.push(frame); },
    });
    return { running, frames };
  };
  const cards = frames => frames.filter(frame => frame.type === 'agent-tool').map(frame => frame.tool);
  const lastToolResult = () => {
    const message = requests.at(-1)?.find(item => item.role === 'tool');
    return message ? JSON.parse(message.content) : null;
  };

  // Chat A: first web search asks, Approve lets it run and covers the rest of the chat, including web_fetch.
  const a1 = go('chat-a', 'search heat pumps');
  await waitFor(() => runtime.pendingFor('chat-a').length === 1);
  const pendingA = runtime.pendingFor('chat-a');
  assert.equal(pendingA[0].reason, 'The assistant wants to search the web for: heat pumps. Search words go to Exa.');
  assert.equal(JSON.stringify(pendingA).includes('exa-secret-key-123'), false);
  assert.deepEqual(await runtime.approve({ chatId: 'chat-a', callId: pendingA[0].callId, decision: 'approve' }), { ok: true });
  await a1.running;
  assert.equal(searchCalls, 1);
  assert.deepEqual(cards(a1.frames).map(card => card.state), ['running', 'proposed', 'running', 'done']);
  assert.match(cards(a1.frames).at(-1).result, /example\.com/);
  assert.equal(a1.frames.some(frame => frame.type === 'error'), false);

  const a2 = go('chat-a', 'second search');
  await a2.running;
  assert.equal(searchCalls, 2);
  assert.equal(cards(a2.frames).some(card => card.state === 'proposed'), false, 'no second question in the same chat');

  const a3 = go('chat-a', 'fetch-page');
  await a3.running;
  assert.equal(fetchCalls, 1);
  assert.equal(cards(a3.frames).some(card => card.state === 'proposed'), false, 'the yes also covers web_fetch');
  assert.match(cards(a3.frames).at(-1).result, /Hello page/);

  // Chat B: Deny gives the model WEB_REFUSAL, runs nothing, and asks again on the next try.
  const b1 = go('chat-b', 'search heat pumps');
  await waitFor(() => runtime.pendingFor('chat-b').length === 1);
  await runtime.approve({ chatId: 'chat-b', callId: runtime.pendingFor('chat-b')[0].callId, decision: 'deny' });
  await b1.running;
  assert.equal(searchCalls, 2, 'denied search ran nothing');
  assert.deepEqual(cards(b1.frames).map(card => card.state), ['running', 'proposed', 'denied']);
  assert.equal(cards(b1.frames).at(-1).result, 'Denied. Nothing ran.');
  const deniedResult = lastToolResult();
  assert.equal(deniedResult.ok, false);
  assert.equal(deniedResult.error.code, 'web-refused');
  assert.equal(deniedResult.error.message, WEB_REFUSAL);

  const b2 = go('chat-b', 'search second');
  await waitFor(() => runtime.pendingFor('chat-b').length === 1);
  assert.equal(runtime.pendingFor('chat-b').length, 1, 'a no is not remembered: the next try asks again');
  await runtime.approve({ chatId: 'chat-b', callId: runtime.pendingFor('chat-b')[0].callId, decision: 'approve' });
  await b2.running;
  assert.equal(searchCalls, 3);

  // Plan refuses both web tools without a card and runs nothing.
  const beforePlan = [searchCalls, fetchCalls];
  const plan = go('chat-plan', 'plan-both', { mode: 'plan' });
  await plan.running;
  const planCards = cards(plan.frames);
  assert.equal(planCards.some(card => card.state === 'proposed'), false);
  assert.deepEqual(planCards.map(card => [card.id, card.state, card.result]), [
    ['p1', 'running', undefined], ['p1', 'denied', PLAN_REFUSAL],
    ['p2', 'running', undefined], ['p2', 'denied', PLAN_REFUSAL],
  ]);
  assert.deepEqual([searchCalls, fetchCalls], beforePlan, 'Plan changed nothing and opened nothing');

  // Bypass and the Settings switch run Manual without a question.
  const bypass = go('chat-bypass', 'search second', { mode: 'bypass' });
  await bypass.running;
  assert.equal(cards(bypass.frames).some(card => card.state === 'proposed'), false);
  assert.equal(searchCalls, beforePlan[0] + 1);

  webWithoutAsking = true;
  const switched = go('chat-switch', 'search second');
  await switched.running;
  assert.equal(cards(switched.frames).some(card => card.state === 'proposed'), false);
  assert.equal(searchCalls, beforePlan[0] + 2);
  webWithoutAsking = false;

  // No answerer in Manual is a web refusal, not a run.
  const beforeNoAnswer = searchCalls;
  const noAnswer = go('chat-no-answer', 'search second', { canAsk: false });
  await noAnswer.running;
  assert.equal(searchCalls, beforeNoAnswer);
  assert.deepEqual(cards(noAnswer.frames).map(card => card.state), ['running', 'denied']);
  assert.equal(cards(noAnswer.frames).at(-1).result, WEB_REFUSAL);
  const noAnswerResult = lastToolResult();
  assert.equal(noAnswerResult.error.code, 'web-refused');
  assert.equal(noAnswerResult.error.message, WEB_REFUSAL);

  // The key never reaches a frame, a pending card or a model message.
  assert.equal(JSON.stringify(allFrames).includes('exa-secret-key-123'), false);
  assert.equal(JSON.stringify(requests).includes('exa-secret-key-123'), false);
});

test('gate policy: web asks in Manual, is skipped by the switch, and is refused in Plan; skipAsk does not skip other changes', () => {
  const search = { name: 'web_search', arguments: { queries: ['heat pumps'] } };
  const fetch = { name: 'web_fetch', arguments: { url: 'https://example.com/a' } };
  const write = { name: 'write', arguments: { file_path: 'a.txt', content: 'x' } };
  const asked = adjudicate({ mode: 'manual', exec: search, provider: 'Exa' });
  assert.equal(asked.action, 'ask');
  assert.equal(asked.web, true);
  assert.equal(asked.reason, 'The assistant wants to search the web for: heat pumps. Search words go to Exa.');
  assert.equal(adjudicate({ mode: 'manual', exec: fetch }).action, 'ask');
  assert.equal(adjudicate({ mode: 'manual', exec: search, webAllowed: true }).action, 'allow');
  assert.equal(adjudicate({ mode: 'manual', exec: fetch, skipAsk: true }).action, 'allow');
  assert.equal(adjudicate({ mode: 'manual', exec: write, skipAsk: true }).action, 'ask', 'the web switch skips only web calls');
  assert.equal(adjudicate({ mode: 'manual', exec: search, canAsk: false }).reason, WEB_REFUSAL);
  assert.equal(adjudicate({ mode: 'manual', exec: search, canAsk: false }).action, 'deny');
  assert.deepEqual(adjudicate({ mode: 'plan', exec: search }), { action: 'deny', reason: PLAN_REFUSAL });
  assert.deepEqual(adjudicate({ mode: 'plan', exec: fetch }), { action: 'deny', reason: PLAN_REFUSAL });
  assert.deepEqual(adjudicate({ mode: 'bypass', exec: search }), { action: 'allow' });
});

test('own web: a limited real web_search tells the model to stop and the guard ends repeated searches', async t => {
  const worker = await startScriptedWorker({ chunkDelayMs: 1 });
  t.after(() => worker.close());
  const dataDir = tempDir(t);
  const frames = [];
  const logs = [];
  const bridge = createAgentBridge({
    dataDir,
    localInstances: () => [{ id: 'local-1', label: 'Scripted', modelId: 'scripted-model', baseUrl: worker.url, key: '', context: 32768 }],
    connections: () => [], env: envOwn(), searchMock: 'limited', log: line => logs.push(line),
  });
  t.after(() => bridge.close());
  const result = await bridge.runTurn({
    chatId: 'own-web-limited', message: 'SCRIPT:searchloop', workspacePath: dataDir, mode: 'bypass',
    onFrame: frame => frames.push(frame),
  });
  assert.equal(result.error, undefined);
  assert.equal(frames.filter(frame => frame.type === 'error').length, 0);
  const cards = frames.filter(frame => frame.type === 'agent-tool' && frame.tool.name === 'web_search' && ['done', 'error'].includes(frame.tool.state));
  assert.equal(cards.length, 3, 'three failed searches in a row stopped the loop');
  assert.ok(cards.every(card => card.tool.state === 'error'), 'limited search is an error card');
  assert.match(cards[0].tool.result, /Web search is limited right now/);
  assert.match(cards[0].tool.result, /Do not retry this search/);
  assert.equal(worker.requests.length, 3, 'the model was not asked again after the third failure');
  const note = frames.filter(frame => frame.type === 'delta' && frame.noteReason === 'search-failed').at(-1)
    ?? frames.filter(frame => frame.type === 'delta' && frame.key === GUARD_NOTES['searches-failed']).at(-1);
  assert.ok(note, 'the guard note was sent');
  assert.equal(note.key, GUARD_NOTES['searches-failed']);
  assert.ok(logs.some(line => /turn guard: searches-failed/.test(line)));
  assert.equal(frames.filter(frame => frame.type === 'done').length, 1);
});
