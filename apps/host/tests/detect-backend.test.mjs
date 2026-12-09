/** detectBackend: a run that asked for the demo engine must not adopt another program's server. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { detectBackend } from '../server/inference.mjs';

const ENV = ['NOSTROMA_FORCE_DEMO', 'NOSTROMA_PACKAGED', 'NOSTROMA_REAL_ENGINE', 'NOSTROMA_SERVER_URL'];
const realFetch = globalThis.fetch;

/** Replace fetch for one test: a known URL answers with JSON, every other URL answers 404. Returns the URLs it saw. */
function stubFetch(routes) {
  const seen = [];
  globalThis.fetch = async (url) => {
    const text = String(url);
    seen.push(text);
    if (!routes[text]) return new Response('not found', { status: 404 });
    return new Response(JSON.stringify(routes[text]), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  return seen;
}

/** Set the four variables for one test; undefined removes a variable. */
function useEnv(values) {
  const saved = Object.fromEntries(ENV.map((name) => [name, process.env[name]]));
  for (const name of ENV) {
    if (values[name] === undefined) delete process.env[name];
    else process.env[name] = values[name];
  }
  return () => {
    for (const name of ENV) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
  };
}

test('NOSTROMA_FORCE_DEMO=1 does not adopt a server on port 1234 or 11434', async (t) => {
  const seen = stubFetch({
    'http://127.0.0.1:11434/v1/models': { data: [{ id: 'ollama-model' }] },
    'http://127.0.0.1:1234/v1/models': { data: [{ id: 'lm-studio-model' }] },
  });
  const restoreEnv = useEnv({ NOSTROMA_FORCE_DEMO: '1', NOSTROMA_PACKAGED: undefined, NOSTROMA_REAL_ENGINE: undefined, NOSTROMA_SERVER_URL: undefined });
  t.after(() => { globalThis.fetch = realFetch; restoreEnv(); });

  const backend = await detectBackend({ force: true });

  assert.equal(backend.kind, 'demo', 'the run keeps its labelled demo engine');
  assert.equal(backend.simulated, true);
  assert.equal(seen.length, 0, `no port was probed: ${seen.join(', ')}`);
});

test('without NOSTROMA_FORCE_DEMO, detectBackend still probes port 11434 and port 1234', async (t) => {
  const seen = stubFetch({
    'http://127.0.0.1:1234/v1/models': { data: [{ id: 'lm-studio-model' }] },
  });
  const restoreEnv = useEnv({ NOSTROMA_FORCE_DEMO: undefined, NOSTROMA_PACKAGED: undefined, NOSTROMA_REAL_ENGINE: undefined, NOSTROMA_SERVER_URL: undefined });
  t.after(() => { globalThis.fetch = realFetch; restoreEnv(); });

  const backend = await detectBackend({ force: true });

  assert.equal(backend.kind, 'openai-compatible');
  assert.equal(backend.name, 'LM Studio');
  assert.equal(backend.baseUrl, 'http://127.0.0.1:1234/v1');
  assert.deepEqual(backend.models, ['lm-studio-model']);
  assert.ok(seen.includes('http://127.0.0.1:11434/v1/models'), 'Ollama was probed first');
  assert.ok(seen.includes('http://127.0.0.1:1234/v1/models'), 'LM Studio was probed');
});
