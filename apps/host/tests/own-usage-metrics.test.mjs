/**
 * Context, cache and cost metrics through the real streaming client and runtime loop.
 * A real local HTTP server streams OpenAI-style usage with cached prompt tokens; the loop
 * records the measured context frame, cache hit figures, zero local cost and trace events.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createOwnRuntime } from '../server/agent/own-loop.mjs';
import { streamChat } from '../server/agent/own-model.mjs';
import { createOwnObservability } from '../server/agent/own-observability.mjs';
import { measureOwnUsage } from '../server/agent/own-fit.mjs';

const tempDir = t => {
  const dir = mkdtempSync(join(tmpdir(), 'nostroma-usage-metrics-'));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* best effort */ } });
  return dir;
};

test('usage metrics: cached prompt tokens feed hit rate while context and local cost stay measured', () => {
  const measured = measureOwnUsage({
    prompt_tokens: 9000, completion_tokens: 50, total_tokens: 9050,
    prompt_tokens_details: { cached_tokens: 6300 },
  });
  assert.equal(measured.prompt, 9000);
  assert.equal(measured.context, 9050);
  assert.equal(measured.cached, 6300);
  assert.equal(measured.cacheRead, 6300);
  assert.equal(measured.cacheHitRate, 0.7);
  const anthropic = measureOwnUsage({ input_tokens: 400, cache_read_input_tokens: 300, cache_creation_input_tokens: 100, output_tokens: 50 });
  assert.equal(anthropic.cached, 300);
  assert.equal(anthropic.cacheWrite, 100);
  assert.equal(anthropic.context, 850);
  assert.equal(anthropic.cacheHitRate, 0.375);
  const plain = measureOwnUsage({ prompt_tokens: 100 });
  assert.deepEqual(plain, { prompt: 100, completion: null, total: null, context: 100 });
  assert.equal(Object.hasOwn(plain, 'cached'), false, 'no cache report keeps the old shape');
});

test('usage metrics: real SSE usage produces context, cache and cost in frames and traces', async t => {
  const dir = tempDir(t);
  const project = join(dir, 'project');
  mkdirSync(project, { recursive: true });
  const requests = [];
  const server = createServer((req, res) => {
    if (req.method !== 'POST' || !req.url.endsWith('/chat/completions')) {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end('{}');
      return;
    }
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      requests.push(JSON.parse(body));
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      const chunk = (choices, usage) => res.write(`data: ${JSON.stringify({ choices, ...(usage ? { usage } : {}) })}\n\n`);
      chunk([{ delta: { content: 'Done.' }, finish_reason: null }]);
      chunk([{ delta: {}, finish_reason: 'stop' }], {
        prompt_tokens: 9000, completion_tokens: 50, total_tokens: 9050,
        prompt_tokens_details: { cached_tokens: 6300 },
      });
      res.end('data: [DONE]\n\n');
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const baseUrl = `http://127.0.0.1:${server.address().port}/v1`;

  const runtime = createOwnRuntime({
    dataDir: join(dir, 'data'),
    localInstances: () => [{ id: 'local-1', label: 'Streamed', modelId: 'streamed-model', baseUrl, key: '', context: 10000 }],
    stream: options => streamChat({ ...options, temperature: 0 }),
  });
  t.after(() => runtime.close());

  const frames = [];
  const result = await runtime.runTurn({
    chatId: 'chat-usage-metrics', message: 'Say done.', workspacePath: project,
    onFrame: frame => frames.push(frame),
  });
  assert.equal(result.error, undefined);
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0].stream_options, { include_usage: true });
  const context = frames.find(frame => frame.type === 'context');
  assert.deepEqual(context, { type: 'context', contextTokens: 9050, contextMax: 10000 });
  const done = frames.find(frame => frame.type === 'done');
  assert.equal(done.tokensIn, 9000);
  assert.equal(done.tokensOut, 50);
  assert.equal(done.contextTokens, 9050);
  assert.equal(done.cachedTokens, 6300);
  assert.equal(done.cacheHitRate, 0.7);
  assert.equal(done.costUsd, 0);

  const sessionId = runtime.sessionOf('chat-usage-metrics');
  const events = createOwnObservability({ dataDir: join(dir, 'data') }).read(sessionId);
  const model = events.find(event => event.kind === 'model');
  assert.equal(model.tokensIn, 9000);
  assert.equal(model.tokensOut, 50);
  assert.equal(model.cachedTokens, 6300);
  assert.equal(model.cacheHitRate, 0.7);
  assert.equal(model.costUsd, 0);
  const turn = events.find(event => event.kind === 'turn');
  assert.equal(turn.cachedTokens, 6300);
  assert.equal(turn.cacheHitRate, 0.7);
  assert.equal(turn.costUsd, 0);
});
