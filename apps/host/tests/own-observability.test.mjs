/**
 * obs-1: per-session JSONL traces with model, retry, tool and turn events, latency, tokens,
 * retry counts and cost from a configured price. Local models cost 0; an API model without a
 * configured price reports null; the done frame carries retries and costUsd.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { costUsdFor, createOwnObservability, priceFor } from '../server/agent/own-observability.mjs';
import { createOwnRuntime } from '../server/agent/own-loop.mjs';

const tempDir = (t, prefix = 'nostroma-own-observability-') => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* best effort */ } });
  return dir;
};
const LOCAL = [{ id: 'local-1', label: 'Scripted', modelId: 'scripted-model', baseUrl: 'http://127.0.0.1:9/v1', key: '', context: 32768 }];

test('observability: price and cost follow the target pricing, the prices table and local = free', () => {
  assert.deepEqual(priceFor({ kind: 'local' }), { inputPerM: 0, outputPerM: 0 });
  assert.equal(costUsdFor({ target: { kind: 'local' }, tokensIn: 0, tokensOut: 0 }), 0);
  const priced = { kind: 'api', modelId: 'm1', route: 'own-api-x', pricing: { inputPerM: 2, outputPerM: 8 } };
  assert.deepEqual(priceFor(priced), { inputPerM: 2, outputPerM: 8 });
  assert.equal(costUsdFor({ target: priced, tokensIn: 1_000_000, tokensOut: 500_000 }), 6);
  assert.equal(costUsdFor({ target: { kind: 'api', modelId: 'm2' }, tokensIn: 100, tokensOut: 20, prices: { m2: { inputPerM: 1, outputPerM: 2 } } }), 0.00014);
  assert.equal(costUsdFor({ target: { kind: 'api', modelId: 'unknown' }, tokensIn: 100, tokensOut: 20 }), null);
  assert.equal(costUsdFor({ target: { kind: 'api', modelId: 'm1' }, tokensIn: null, tokensOut: null, prices: { m1: { inputPerM: 1, outputPerM: 1 } } }), null);
});

test('observability: traces record retry, model, tool and turn events with tokens, latency and cost', async t => {
  const dataDir = tempDir(t);
  const workspace = tempDir(t);
  const frames = [];
  let attempts = 0;
  const stream = async () => {
    attempts += 1;
    if (attempts === 1) {
      const error = new Error('model is busy');
      error.status = 429;
      error.code = 'own-model-http';
      throw error;
    }
    if (attempts === 2) {
      return {
        content: '', finishReason: 'tool_calls', incompleteToolCalls: 0,
        toolCalls: [{ id: 'obs_1', name: 'read', arguments: JSON.stringify({ file_path: 'a.txt' }) }],
      };
    }
    return {
      content: 'Done with the trace.',
      finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [],
      usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
    };
  };
  const connections = [{
    id: 'conn-1', name: 'API', protocol: 'openai-chat', baseUrl: 'http://127.0.0.1:9/v1', apiKey: '',
    models: [{ id: 'm1', name: 'M1', contextMax: 64000, pricing: { inputPerM: 2, outputPerM: 8 } }],
  }];
  const runtime = createOwnRuntime({
    dataDir, stream,
    localInstances: () => [],
    connections: () => connections,
    toolDefinitions: [{
      name: 'read', group: 'files', description: 'read', parameters: { type: 'object', properties: { file_path: { type: 'string' } }, required: ['file_path'] },
      execute: async () => ({ ok: true, content: 'a' }),
    }],
    retryBaseMs: 1,
    sleep: async () => {},
  });
  t.after(() => runtime.close());

  const result = await runtime.runTurn({
    chatId: 'trace-chat', message: 'read a.txt', workspacePath: workspace, mode: 'bypass',
    choice: { connectionId: 'conn-1', modelId: 'm1' },
    onFrame: frame => frames.push(frame),
  });
  assert.equal(result.error, undefined);
  const done = frames.find(frame => frame.type === 'done');
  assert.ok(done);
  assert.equal(done.retries, 1);
  assert.equal(done.costUsd, 0.00036, '100 input tokens at $2/M plus 20 output tokens at $8/M');
  assert.equal(done.tokensIn, 100);
  assert.equal(done.tokensOut, 20);

  const sessionId = runtime.sessionOf('trace-chat');
  const traceFile = join(dataDir, 'agent', 'own', 'traces', `${sessionId}.jsonl`);
  assert.ok(existsSync(traceFile));
  const events = createOwnObservability({ dataDir }).read(sessionId);
  const retry = events.find(event => event.kind === 'retry');
  assert.ok(retry);
  assert.equal(retry.attempt, 1);
  assert.equal(retry.delayMs, 1);
  assert.equal(retry.code, 'own-model-http');
  assert.equal(retry.status, 429);
  assert.equal(typeof retry.message, 'string');
  const models = events.filter(event => event.kind === 'model');
  assert.equal(models.length, 2);
  assert.equal(models[0].retries, 1);
  assert.equal(models[0].costUsd, null);
  assert.equal(models[1].retries, 0);
  assert.equal(models[1].tokensIn, 100);
  assert.equal(models[1].tokensOut, 20);
  assert.equal(models[1].costUsd, 0.00036);
  assert.equal(models[1].model, 'M1');
  assert.equal(models[1].local, false);
  assert.ok(Number.isFinite(models[1].latencyMs) && models[1].latencyMs >= 0);
  const toolEvents = events.filter(event => event.kind === 'tool');
  assert.equal(toolEvents.length, 1);
  assert.equal(toolEvents[0].name, 'read');
  assert.equal(toolEvents[0].state, 'done');
  assert.equal(toolEvents[0].callId, 'obs_1');
  const turn = events.find(event => event.kind === 'turn');
  assert.ok(turn);
  assert.equal(turn.status, 'done');
  assert.equal(turn.retries, 1);
  assert.equal(turn.tokensIn, 100);
  assert.equal(turn.tokensOut, 20);
  assert.equal(turn.costUsd, 0.00036);
  assert.ok(turn.durationMs >= 0);
});

test('observability: shell tool traces record the command exit code', async t => {
  const dataDir = tempDir(t);
  const workspace = tempDir(t);
  let calls = 0;
  const stream = async () => {
    calls += 1;
    if (calls === 1) {
      return {
        content: '', finishReason: 'tool_calls', incompleteToolCalls: 0,
        toolCalls: [{ id: 'shell_1', name: 'pwsh', arguments: JSON.stringify({ command: 'git status' }) }],
      };
    }
    return { content: 'Saw the failing check.', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] };
  };
  const runtime = createOwnRuntime({
    dataDir, stream, localInstances: () => LOCAL, tools: () => ({ off: new Set(), checksAfterEdit: false }),
    toolDefinitions: [{
      name: 'pwsh', group: 'shell', description: 'shell', parameters: { type: 'object', properties: { command: { type: 'string' } }, required: ['command'] },
      execute: async () => ({ ok: false, exitCode: 7, output: 'failed' }),
    }],
  });
  t.after(() => runtime.close());
  await runtime.runTurn({ chatId: 'trace-exit', message: 'check', workspacePath: workspace, mode: 'bypass', onFrame: () => {} });
  const events = createOwnObservability({ dataDir }).read(runtime.sessionOf('trace-exit'));
  const shellEvent = events.find(event => event.kind === 'tool' && event.name === 'pwsh');
  assert.ok(shellEvent);
  assert.equal(shellEvent.exitCode, 7);
  assert.equal(shellEvent.state, 'error');
});

test('observability: a local turn costs 0 and an API turn without a price reports null', async t => {
  const stream = async () => ({
    content: 'Hello.', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [],
    usage: { prompt_tokens: 50, completion_tokens: 10, total_tokens: 60 },
  });
  const dataDirLocal = tempDir(t);
  const local = createOwnRuntime({ dataDir: dataDirLocal, stream, localInstances: () => LOCAL });
  t.after(() => local.close());
  const localFrames = [];
  await local.runTurn({ chatId: 'c-local', message: 'hi', mode: 'bypass', onFrame: frame => localFrames.push(frame) });
  const localDone = localFrames.find(frame => frame.type === 'done');
  assert.equal(localDone.costUsd, 0);
  assert.equal(localDone.retries, 0);
  const localEvents = createOwnObservability({ dataDir: dataDirLocal }).read(local.sessionOf('c-local'));
  assert.equal(localEvents.find(event => event.kind === 'turn').costUsd, 0);
  assert.equal(localEvents.find(event => event.kind === 'model').local, true);

  const dataDirApi = tempDir(t);
  const connections = [{
    id: 'conn-2', name: 'API', protocol: 'openai-chat', baseUrl: 'http://127.0.0.1:9/v1', apiKey: '',
    models: [{ id: 'm2', name: 'M2', contextMax: 64000 }],
  }];
  const api = createOwnRuntime({ dataDir: dataDirApi, stream, localInstances: () => [], connections: () => connections });
  t.after(() => api.close());
  const apiFrames = [];
  await api.runTurn({ chatId: 'c-api', message: 'hi', mode: 'bypass', choice: { connectionId: 'conn-2', modelId: 'm2' }, onFrame: frame => apiFrames.push(frame) });
  const apiDone = apiFrames.find(frame => frame.type === 'done');
  assert.equal(apiDone.costUsd, null);
  const apiEvents = createOwnObservability({ dataDir: dataDirApi }).read(api.sessionOf('c-api'));
  assert.equal(apiEvents.find(event => event.kind === 'model').costUsd, null);
  assert.equal(apiEvents.find(event => event.kind === 'turn').costUsd, null);
});
