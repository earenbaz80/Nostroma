/**
 * P4.5: helper agents and helper model choice on the own runtime.
 * Pure tests cover the route table, the slot-based cap, the tool descriptions and the
 * model problem wording. Runtime tests use scripted workers and the real own loop:
 * concurrent rows, the cap, shared Manual approval, chat isolation, Stop fan-out, exact
 * model selection and ambiguous models that start nothing.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startScriptedWorker } from './helpers/scripted-worker.mjs';
import { createOwnRuntime } from '../server/agent/own-loop.mjs';
import { createHelperTools, createOwnHelpers, helperRoutes, helperLimit } from '../server/agent/own-helpers.mjs';
import { modelProblem, resolveModel } from '../server/agent/model-routes.mjs';
import { createOwnTools } from '../server/agent/own-tools.mjs';
import { applyHelperDiff, listHelperDiffs } from '../server/agent/own-worktrees.mjs';

const cleanup = dir => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch { /* best effort */ } };
const fwd = p => p.replaceAll('\\', '/');
const waitFor = async (check, ms = 15_000) => { const end = Date.now() + ms; while (Date.now() < end) { if (check()) return true; await new Promise(res => setTimeout(res, 20)); } return check(); };

const localOptions = slots => ({
  localInstances: [{ id: 'inst-1', label: 'Scripted', baseUrl: 'http://127.0.0.1:9/v1', modelId: 'scripted-model', context: 32768, slots }],
  connections: [{
    id: 'conn-1', name: 'OpenRouter', baseUrl: 'http://127.0.0.1:9/v1', protocol: 'openai-chat', apiKey: 'k',
    models: [
      { id: 'deepseek/deepseek-v3.2', name: 'DeepSeek V3.2', contextMax: 32768 },
      { id: 'deepseek-chat', name: 'DeepSeek Chat', contextMax: 32768 },
    ],
  }],
});

test('own helpers: route table and slot cap follow model-routes and the local engine slots', () => {
  const routes = helperRoutes(localOptions(3));
  assert.equal(routes.length, 3);
  assert.deepEqual(
    routes.map(r => [r.provider, r.model, r.name, r.connection, r.local]),
    [
      ['own-local', 'scripted-model', 'Scripted', 'this computer', true],
      ['own-api-conn-1', 'deepseek/deepseek-v3.2', 'DeepSeek V3.2', 'OpenRouter', false],
      ['own-api-conn-1', 'deepseek-chat', 'DeepSeek Chat', 'OpenRouter', false],
    ],
  );
  assert.deepEqual(routes[0].target, { instanceId: 'inst-1' });
  assert.deepEqual(routes[1].target, { connectionId: 'conn-1', modelId: 'deepseek/deepseek-v3.2' });
  assert.equal(helperLimit(localOptions(1)), 4);
  assert.equal(helperLimit(localOptions(6)), 6);
  assert.equal(helperLimit({ localInstances: [] }), 8);

  const exact = resolveModel(routes, { model: 'DeepSeek V3.2' });
  assert.equal(exact.status, 'exact'); assert.equal(exact.route.model, 'deepseek/deepseek-v3.2');
  assert.equal(resolveModel(routes, { model: 'local' }).route.model, 'scripted-model');
  assert.equal(resolveModel(routes, {}).status, 'inherit');
  assert.match(modelProblem(routes, { model: 'deepseek v3' }), /Did you mean DeepSeek V3\.2/);
  const several = modelProblem(routes, { model: 'deepseek' });
  assert.match(several, /More than one model fits "deepseek"/);
  assert.match(several, /Nothing was started/);
  assert.match(modelProblem(routes, { model: 'llama banana' }), /No model is called "llama banana"/);
});

test('own helpers: tools carry the subagent guidance, the model list and the helpers Settings group', async () => {
  const routes = helperRoutes(localOptions(2));
  const tools = createHelperTools({ routes: () => routes, spawn: async () => 'ok' });
  const registry = createOwnTools({ definitions: tools, tools: () => ({ off: new Set() }) });
  const schemas = registry.openAiSchemas();
  const sub = schemas.find(s => s.function.name === 'subagent')?.function;
  assert.ok(sub, 'subagent is offered');
  assert.match(sub.description, /ask a subagent/);
  assert.match(sub.description, /do not look for the model yourself/);
  assert.match(sub.parameters.properties.model.description, /"local"/);
  assert.ok(schemas.some(s => s.function.name === 'list_subagent_models'));
  const list = await registry.runTool('list_subagent_models', {}, {});
  assert.match(list, /Models a helper can use/);
  assert.match(list, /DeepSeek V3\.2/);
  assert.match(list, /running on this computer/);
  const off = createOwnTools({ definitions: tools, tools: () => ({ off: new Set(['helpers']) }) });
  assert.deepEqual(off.openAiSchemas().map(s => s.function.name), [], 'switching helpers off removes both tools');
});

async function rig(t, { slots = 4, serial = false, remote = true, tools = null } = {}) {
  const local = await startScriptedWorker({ serial });
  const remoteWorker = remote ? await startScriptedWorker({ model: 'deepseek/deepseek-v3.2' }) : null;
  const dir = mkdtempSync(join(tmpdir(), 'nostroma-own-helpers-'));
  const ws = join(dir, 'ws'); mkdirSync(ws, { recursive: true });
  const localList = [{ id: 'inst-1', label: 'Local Scripted', baseUrl: local.url, modelId: 'scripted-model', context: 32768, slots }];
  const connections = remoteWorker ? [{
    id: 'conn-1', name: 'OpenRouter', baseUrl: remoteWorker.url, protocol: 'openai-chat', apiKey: 'k',
    models: [
      { id: 'deepseek/deepseek-v3.2', name: 'DeepSeek V3.2', contextMax: 32768 },
      { id: 'deepseek-chat', name: 'DeepSeek Chat', contextMax: 32768 },
    ],
  }] : [];
  const runtime = createOwnRuntime({
    dataDir: dir,
    localInstances: () => localList,
    connections: () => connections,
    ...(tools ? { tools: () => tools } : {}),
  });
  t.after(async () => { await runtime.close(); await local.close(); if (remoteWorker) await remoteWorker.close(); cleanup(dir); });
  const run = async (chatId, message, { mode = 'bypass', answer = null, onFrame = null } = {}) => {
    const frames = [];
    const result = await runtime.runTurn({
      chatId, message, workspacePath: ws, mode,
      onFrame: f => {
        const stamped = { ...f, at: Date.now() };
        frames.push(stamped);
        onFrame?.(f);
        if (answer && f.type === 'agent-tool' && f.tool.state === 'proposed') {
          void runtime.approve({ chatId, callId: f.tool.id, decision: answer }).catch(e => frames.push({ type: 'test-error', message: e.message }));
        }
      },
    });
    return { frames, result };
  };
  return { runtime, local, remote: remoteWorker, dir, ws, run };
}
const rows = frames => { const m = new Map(); for (const f of frames.filter(x => x.type === 'agent')) m.set(f.agent.id, [...(m.get(f.agent.id) ?? []), f.agent]); return m; };
const text = frames => frames.filter(f => f.type === 'delta').map(f => f.text).join('');

test('own helpers: two helpers run as two rows, report back, and the delegation tool has no card', async t => {
  const r = await rig(t);
  const { frames, result } = await r.run('kids', 'SCRIPT:spawn 2 slow 30');
  assert.equal(result.error, undefined);
  const byId = rows(frames);
  assert.equal(byId.size, 2);
  assert.deepEqual([...byId.values()].map(h => h.at(-1).name).sort(), ['Helper 1', 'Helper 2']);
  for (const history of byId.values()) {
    assert.ok(history.some(a => a.status === 'working'), 'it worked');
    assert.equal(history.at(-1).status, 'completed');
    assert.ok(history.at(-1).tokens > 0 && history.at(-1).durationMs > 0);
    assert.match(history[1]?.description ?? history[0].description, /SCRIPT:slow 30/, 'the row names its task');
  }
  const agentFrames = frames.filter(f => f.type === 'agent');
  const firstDone = agentFrames.findIndex(f => f.agent.status === 'completed');
  for (const id of byId.keys()) {
    const working = agentFrames.findIndex(f => f.agent.id === id && f.agent.status === 'working');
    assert.ok(working >= 0 && working < firstDone, `helper ${id} was working before the first helper finished`);
  }
  assert.equal(frames.filter(f => f.type === 'agent-tool').length, 0, 'no card for the delegation tool itself');
  assert.ok(!frames.some(f => f.type === 'notice' && f.code === 'own-unported-tools' && /Helper assistants/.test(f.message)));
  assert.match(text(frames), /Noted/, 'the parent answered after the helpers reported back');
  assert.equal(frames.at(-1).type, 'done');
  const completedAt = Math.max(...frames.filter(f => f.type === 'agent' && f.agent.status === 'completed').map(f => f.at));
  assert.ok(frames.at(-1).at >= completedAt, 'done comes after the last helper');
  assert.equal(r.runtime.isRunning('kids'), false);
  assert.equal(r.local.requests.filter(q => q.directive === 'slow').length, 2);
});

test('own helpers: the fifth helper is refused at the slot-based cap and starts no row', async t => {
  const r = await rig(t, { slots: 2 });
  const { frames } = await r.run('few', 'SCRIPT:spawn 5 slow 20');
  assert.equal(rows(frames).size, 4);
});

test('own helpers: Manual shows one approval card named by the helper and honours approve and deny', async t => {
  const r = await rig(t);
  const approved = join(r.ws, 'from-helper.txt');
  const denied = join(r.ws, 'denied.txt');
  const ok = await r.run('kid-ok', `SCRIPT:spawn 1 call write ${JSON.stringify({ file_path: fwd(approved), content: 'by helper' })}`, { mode: 'manual', answer: 'approve' });
  const okCards = ok.frames.filter(f => f.type === 'agent-tool').map(f => f.tool);
  assert.deepEqual([...new Set(okCards.map(c => c.state))], ['proposed', 'running', 'done']);
  assert.equal(new Set(okCards.map(c => c.id)).size, 1);
  assert.match(okCards[0].id, /^[0-9a-f-]{36}:/);
  assert.match(okCards[0].effect, /^Helper 1 asks: Create or replace the file/);
  assert.equal(readFileSync(approved, 'utf8').trim(), 'by helper');

  const no = await r.run('kid-no', `SCRIPT:spawn 1 call write ${JSON.stringify({ file_path: fwd(denied), content: 'x' })}`, { mode: 'manual', answer: 'deny' });
  assert.equal(existsSync(denied), false);
  const lastNo = no.frames.filter(f => f.type === 'agent-tool').at(-1).tool;
  assert.equal(lastNo.state, 'denied');
  assert.equal(lastNo.result, 'Denied. Nothing ran.');
  assert.equal(rows(no.frames).size, 1);
});

test("own helpers: another chat cannot answer a helper's approval", async t => {
  const r = await rig(t);
  let asked = null;
  const file = join(r.ws, 'x.txt');
  const running = r.run('owner', `SCRIPT:spawn 1 call write ${JSON.stringify({ file_path: fwd(file), content: 'x' })}`, {
    mode: 'manual',
    onFrame: f => { if (f.type === 'agent-tool' && f.tool.state === 'proposed') asked = f.tool; },
  });
  assert.ok(await waitFor(() => asked), 'the question reached the person');
  await assert.rejects(r.runtime.approve({ chatId: 'someone-else', callId: asked.id, decision: 'approve' }), /no longer waiting/);
  assert.equal(r.runtime.pendingFor('owner').length, 1);
  await r.runtime.approve({ chatId: 'owner', callId: asked.id, decision: 'deny' });
  await running;
  assert.equal(existsSync(file), false);
});

test('own helpers: Stop on the chat cancels every helper and wakes no parent turn', async t => {
  const r = await rig(t);
  let stopped = null;
  const { frames } = await r.run('stopper', 'SCRIPT:spawn 2 slow 2000', {
    onFrame: f => {
      if (f.type === 'agent' && f.agent.status === 'working' && !stopped) {
        stopped = new Promise(res => setTimeout(res, 120)).then(() => r.runtime.stop('stopper'));
      }
    },
  });
  const result = await stopped;
  assert.equal(result.stopped, true);
  assert.deepEqual([...rows(frames).values()].map(h => h.at(-1).status), ['cancelled', 'cancelled']);
  const done = frames.at(-1);
  assert.equal(done.type, 'done'); assert.equal(done.cancelled, true);
  assert.equal(r.runtime.isRunning('stopper'), false);
  assert.ok(!/Noted/.test(text(frames)), 'the parent was not woken for stopped helpers');
});

test('own helpers: one request slot shows the second helper waiting, then both complete', async t => {
  const r = await rig(t, { slots: 1, serial: true });
  const { frames } = await r.run('queue', 'SCRIPT:spawn 2 slow 6');
  const byId = rows(frames);
  assert.equal(byId.size, 2);
  let overlap = null;
  const now = new Map();
  for (const f of frames.filter(x => x.type === 'agent')) {
    now.set(f.agent.id, f.agent);
    const all = [...now.values()];
    const waiting = all.find(a => a.status === 'queued' && a.description.startsWith('Waiting for its turn.'));
    if (waiting && all.some(a => a.status === 'working')) overlap ??= waiting;
  }
  assert.ok(overlap, 'one helper visibly waited while the other worked');
  for (const history of byId.values()) assert.equal(history.at(-1).status, 'completed');
  assert.equal(frames.at(-1).type, 'done');
});

test('own helpers: exact names run on the chosen model, while ambiguous or unknown models start nothing', async t => {
  const r = await rig(t);
  const exact = await r.run('m-exact', `SCRIPT:call subagent ${JSON.stringify({ description: 'Weather', prompt: 'SCRIPT:echo grey', model: 'DeepSeek V3.2' })}`);
  assert.equal(exact.result.error, undefined);
  assert.ok(await waitFor(() => r.remote.requests.length >= 1), 'the helper reached the remote model');
  assert.match(exact.frames.filter(f => f.type === 'agent').at(-1).agent.description, /grey/);

  const guess = await r.run('m-guess', `SCRIPT:call subagent ${JSON.stringify({ description: 'Weather', prompt: 'SCRIPT:echo grey', model: 'deepseek v3' })}`);
  assert.match(guess.frames.filter(f => f.type === 'delta').map(f => f.text).join(''), /Did you mean DeepSeek V3\.2/);
  assert.equal(rows(guess.frames).size, 0);

  const ambiguous = await r.run('m-ambiguous', `SCRIPT:call subagent ${JSON.stringify({ description: 'Weather', prompt: 'SCRIPT:echo grey', model: 'deepseek' })}`);
  assert.match(ambiguous.frames.filter(f => f.type === 'delta').map(f => f.text).join(''), /More than one model fits "deepseek"/);
  assert.equal(rows(ambiguous.frames).size, 0);

  const beforeLocal = r.local.requests.length;
  const unknown = await r.run('m-unknown', `SCRIPT:call subagent ${JSON.stringify({ description: 'Weather', prompt: 'SCRIPT:echo grey', model: 'llama banana' })}`);
  assert.match(unknown.frames.filter(f => f.type === 'delta').map(f => f.text).join(''), /No model is called "llama banana"/);
  assert.equal(rows(unknown.frames).size, 0);
  const seen = [...r.local.requests].reverse().find(q => q.lastRole === 'tool')?.raw ?? '';
  assert.match(seen, /DeepSeek V3\.2/, 'the tool result lists the models the assistant can use');
  assert.ok(r.local.requests.length > beforeLocal);
  assert.equal(r.remote.requests.length, 1, 'no ambiguous or unknown model started a helper');

  const local = await r.run('m-local', `SCRIPT:call subagent ${JSON.stringify({ description: 'Local', prompt: 'SCRIPT:echo hi', model: 'the local model' })}`);
  assert.equal(local.result.error, undefined);
  assert.ok(await waitFor(() => r.local.requests.filter(q => q.directive === 'echo').length >= 1));
  const plain = await r.run('m-plain', `SCRIPT:call subagent ${JSON.stringify({ description: 'Plain', prompt: 'SCRIPT:echo ho' })}`);
  assert.equal(plain.result.error, undefined);
  assert.ok(await waitFor(() => r.local.requests.filter(q => q.directive === 'echo').length >= 2));
  assert.equal(r.remote.requests.length, 1);
});

test('own helpers: changing Manual to Bypass settles the helper approval and runs it', async t => {
  const r = await rig(t);
  const file = join(r.ws, 'before.txt');
  let asked = null;
  const running = r.run('mid', `SCRIPT:spawn 1 call write ${JSON.stringify({ file_path: fwd(file), content: 'one' })}`, {
    mode: 'manual',
    onFrame: f => { if (f.type === 'agent-tool' && f.tool.state === 'proposed') asked = f.tool; },
  });
  assert.ok(await waitFor(() => asked), 'Manual asked first');
  const switched = r.runtime.setMode('mid', 'bypass');
  assert.deepEqual({ applied: switched.applied, mode: switched.mode }, { applied: true, mode: 'bypass' });
  assert.equal(switched.settled, 1);
  await running;
  assert.equal(readFileSync(file, 'utf8').trim(), 'one');
  assert.equal(r.runtime.pendingFor('mid').length, 0);
});

function directHelperRig({ target, stream, registry, checkpoint = null, traces = null, sessionId = 'sess-helper-traces', worktrees = null, workspace = tmpdir() }) {
  const sleeps = [];
  const frames = [];
  const turn = { mode: 'bypass', controller: new AbortController(), stopping: false };
  const helpers = createOwnHelpers({
    chatId: 'helper-direct', turn, parentTarget: target, routeOptions: () => ({}), registry, stream,
    emit: frame => frames.push(frame), askApproval: async () => 'rejected', gateFor: () => ({ action: 'allow' }),
    hooks: null, checkpoint, worktrees, allowWeb: () => {}, onEdit: null, canAskNow: () => true,
    redactText: value => String(value ?? ''), redactCard: card => card, systemPrompt: 'Helper system.',
    toolContext: { workspace }, now: Date.now, log: () => {},
    traces, sessionId, requestId: 'req-helper', prices: null,
    sleep: async ms => { sleeps.push(ms); }, summaryTimeoutMs: 500,
  });
  return { helpers, sleeps, frames, turn };
}

test('own helpers: retries, LoopGuard repetition steering and model/tool/turn traces are recorded', async t => {
  const target = { kind: 'local', provider: 'nostroma-local', modelId: 'helper-model', baseUrl: 'http://127.0.0.1:1/v1', contextMax: 32768 };
  const executed = [];
  const events = [];
  let streamCalls = 0;
  const stream = async () => {
    streamCalls += 1;
    if (streamCalls === 1) { const error = new Error('busy'); error.status = 503; throw error; }
    if (streamCalls === 2 || streamCalls === 3) {
      return {
        content: '', finishReason: 'tool_calls', incompleteToolCalls: 0,
        toolCalls: [{ id: `r${streamCalls}`, name: 'read', arguments: JSON.stringify({ file_path: 'a.txt' }) }],
        usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
      };
    }
    return {
      content: 'Finished reading.', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [],
      usage: { prompt_tokens: 12, completion_tokens: 3, total_tokens: 15 },
    };
  };
  const registry = {
    openAiSchemas: () => [{ type: 'function', function: { name: 'read', description: 'Read a file.', parameters: { type: 'object', properties: { file_path: { type: 'string' } } } } }],
    prepare: (name, argsText) => {
      if (name !== 'read') return { ok: false, code: 'unknown_tool', message: 'unknown tool' };
      try { return { ok: true, args: JSON.parse(argsText), key: 'read:a.txt' }; }
      catch { return { ok: false, code: 'invalid_arguments', message: 'bad arguments' }; }
    },
    runTool: async (name, argsText) => {
      executed.push({ name, args: JSON.parse(argsText) });
      return JSON.stringify({ ok: true, output: 'file body', exitCode: 0 });
    },
  };
  const traces = { record: (sid, event) => events.push({ sid, ...event }) };
  const { helpers, sleeps } = directHelperRig({ target, stream, registry, traces });
  t.after(() => { helpers.dispose(); helpers.stopAll(); });
  const started = await helpers.spawn({ description: 'Reader', prompt: 'Read a.txt.' });
  assert.match(started, /^started subagent /);
  assert.equal(await waitFor(() => helpers.activeCount() === 0), true, 'the helper finished');
  assert.equal(executed.length, 1, 'the repeated read is steered and never runs twice');
  assert.equal(sleeps.length, 1, 'one retry delay was used');
  assert.match(helpers.takeReports(), /Finished reading\./);

  for (const event of events) {
    assert.equal(event.sid, 'sess-helper-traces');
    assert.equal(event.helper, true);
    assert.equal(event.helperId.length > 0, true);
    assert.equal(event.agentName, 'Reader');
    assert.equal(event.chatId, 'helper-direct');
    assert.equal(event.requestId, 'req-helper');
  }
  const retry = events.find(event => event.kind === 'retry');
  assert.ok(retry, 'a retry trace is recorded');
  assert.equal(retry.attempt, 1);
  assert.ok(retry.delayMs > 0);
  assert.equal(retry.status, 503);
  const models = events.filter(event => event.kind === 'model');
  assert.equal(models.length, 3);
  assert.equal(models[0].retries, 1);
  assert.equal(models[0].tokensIn, 10);
  assert.equal(models[0].tokensOut, 2);
  assert.equal(models[0].costUsd, 0, 'a local helper model is free');
  assert.equal(models[0].ok, true);
  assert.equal(models.every(event => Number.isFinite(event.latencyMs)), true);
  const tools = events.filter(event => event.kind === 'tool');
  assert.equal(tools.length, 2);
  assert.equal(tools[0].state, 'done');
  assert.equal(tools[0].exitCode, 0);
  assert.equal(tools[1].state, 'denied');
  assert.equal(tools[1].name, 'read');
  const turn = events.find(event => event.kind === 'turn');
  assert.equal(turn.status, 'completed');
  assert.equal(turn.tokensIn, 32);
  assert.equal(turn.tokensOut, 7);
  assert.equal(turn.retries, 1);
  assert.equal(turn.costUsd, 0);
  assert.equal(Number.isFinite(turn.durationMs), true);
});

test('own helpers: old tool outputs are pruned for room and a failed restore point denies the edit', async t => {
  const target = { kind: 'api', provider: 'openai-chat', protocol: 'openai-chat', modelId: 'helper-compact', baseUrl: 'http://127.0.0.1:1/v1', contextMax: 4000 };
  const executed = [];
  const events = [];
  const mainRequests = [];
  let mainCalls = 0;
  let checkpointCalls = 0;
  const stream = async ({ messages }) => {
    mainCalls += 1;
    mainRequests.push([...messages]);
    if (mainCalls === 1) {
      return { content: '', finishReason: 'tool_calls', incompleteToolCalls: 0,
        toolCalls: [{ id: 'big1', name: 'read', arguments: JSON.stringify({ file_path: 'big.txt' }) }],
        usage: { prompt_tokens: 100, completion_tokens: 5, total_tokens: 105 } };
    }
    if (mainCalls === 2) {
      return { content: '', finishReason: 'tool_calls', incompleteToolCalls: 0,
        toolCalls: [{ id: 'big2', name: 'read', arguments: JSON.stringify({ file_path: 'big2.txt' }) }],
        usage: { prompt_tokens: 6000, completion_tokens: 5, total_tokens: 6005 } };
    }
    if (mainCalls === 3) {
      return { content: '', finishReason: 'tool_calls', incompleteToolCalls: 0,
        toolCalls: [{ id: 'write1', name: 'write', arguments: JSON.stringify({ file_path: 'x.txt', content: 'new' }) }],
        usage: { prompt_tokens: 6000, completion_tokens: 5, total_tokens: 6005 } };
    }
    return { content: 'Stopped after the blocked write.', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [],
      usage: { prompt_tokens: 100, completion_tokens: 4, total_tokens: 104 } };
  };
  const registry = {
    openAiSchemas: () => [
      { type: 'function', function: { name: 'read', parameters: { type: 'object' } } },
      { type: 'function', function: { name: 'write', parameters: { type: 'object' } } },
    ],
    prepare: (name, argsText) => { const args = JSON.parse(argsText); return { ok: true, args, key: `${name}:${args.file_path ?? ''}` }; },
    runTool: async (name, argsText) => {
      const args = JSON.parse(argsText);
      executed.push({ name, args });
      return JSON.stringify({ ok: true, output: `${'x'.repeat(40000)}:${args.file_path}`, exitCode: 0 });
    },
  };
  const traces = { record: (sid, event) => events.push({ sid, ...event }) };
  const checkpoint = ({ name }) => {
    if (name === 'write' || name === 'edit') { checkpointCalls += 1; return { ok: false, reason: 'disk full' }; }
    return { ok: true, id: 'cp-none' };
  };
  const { helpers } = directHelperRig({ target, stream, registry, checkpoint, traces, sessionId: 'sess-helper-compact' });
  t.after(() => { helpers.dispose(); helpers.stopAll(); });
  const started = await helpers.spawn({ description: 'Editor', prompt: 'Never change the public API. Read big.txt.' });
  assert.match(started, /^started subagent /);
  assert.equal(await waitFor(() => helpers.activeCount() === 0), true, 'the helper finished');
  assert.equal(mainCalls, 4);
  assert.equal(executed.length, 2, 'only the two reads ran; the write was blocked before execution');
  assert.deepEqual(executed.map(call => call.args.file_path), ['big.txt', 'big2.txt']);
  assert.equal(checkpointCalls, 1, 'the write asked for a restore point');
  const round3 = mainRequests[2];
  const pruned = round3.find(message => message.role === 'tool' && message.tool_call_id === 'big1');
  assert.match(pruned.content, /^\[older read output removed:/, 'the oldest tool output is pruned for room');
  assert.ok(pruned.content.length < 1000);
  const kept = round3.find(message => message.role === 'tool' && message.tool_call_id === 'big2');
  assert.ok(kept.content.length > 40000, 'the newest tool pair stays whole');
  const round4 = mainRequests[3];
  const writeResult = round4.find(message => message.role === 'tool' && message.tool_call_id === 'write1');
  assert.ok(writeResult, 'the blocked write result is sent back to the model');
  assert.match(writeResult.content, /checkpoint_failed/);
  assert.match(writeResult.content, /disk full/);
  const serialized = JSON.stringify(round4);
  assert.equal(serialized.includes('Never change the public API.'), true, 'the critical constraint stays verbatim in the helper history');
  const deniedTool = events.find(event => event.kind === 'tool' && event.state === 'denied');
  assert.ok(deniedTool);
  assert.equal(deniedTool.name, 'write');
  assert.equal(events.some(event => event.kind === 'turn' && event.status === 'completed'), true);
});
test('own helpers: with helper worktrees on, a second helper is refused while the first is still running', { skip: spawnSync('git', ['--version'], { windowsHide: true }).status !== 0 && 'no git here' }, async t => {
  const git = (cwd, args) => {
    const done = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', windowsHide: true });
    assert.equal(done.status, 0, `git ${args.join(' ')}: ${done.stderr || done.stdout}`);
  };
  const r = await rig(t, { tools: { helperWorktrees: true } });
  writeFileSync(join(r.ws, 'app.txt'), 'one\ntwo\n');
  git(r.ws, ['init', '-q']);
  git(r.ws, ['config', 'user.email', 'test@example.com']);
  git(r.ws, ['config', 'user.name', 'Test']);
  git(r.ws, ['add', '-A']);
  git(r.ws, ['commit', '-q', '-m', 'Base']);
  const { frames, result } = await r.run('wt-one', 'SCRIPT:spawn 2 slow 30');
  assert.equal(result.error, undefined);
  assert.equal(rows(frames).size, 1, 'only the first helper starts');
  assert.equal(r.local.requests.filter(q => q.directive === 'slow').length, 1, 'only one helper ran');
  assert.ok(r.local.requests.some(q => /only one helper can run at a time/.test(q.raw ?? '')), 'the parent reads why the second helper did not start');
  assert.match(text(frames), /Noted/, 'the parent answered after the first helper reported back');
  assert.equal(listHelperDiffs({ dataDir: r.dir, chatId: 'wt-one' }).worktrees.length, 1, 'only one worktree was made');
});

test('own helpers: with helper commits on, a helper that changes files leaves one commit and a clean worktree', { skip: spawnSync('git', ['--version'], { windowsHide: true }).status !== 0 && 'no git here' }, async t => {
  const git = (cwd, args) => {
    const done = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', windowsHide: true });
    assert.equal(done.status, 0, `git ${args.join(' ')}: ${done.stderr || done.stdout}`);
    return String(done.stdout ?? '').trim();
  };
  const initRepo = ws => {
    git(ws, ['init', '-q']);
    git(ws, ['config', 'user.email', 'test@example.com']);
    git(ws, ['config', 'user.name', 'Test']);
    writeFileSync(join(ws, 'app.txt'), 'one\ntwo\n');
    git(ws, ['add', '-A']);
    git(ws, ['commit', '-q', '-m', 'Base']);
    return git(ws, ['rev-parse', 'HEAD']);
  };

  // Both switches on: the helper edits its own copy and the host commits it on its branch.
  const both = await rig(t, { tools: { helperWorktrees: true, helperCommits: true } });
  const base = initRepo(both.ws);
  const worked = await both.run('wt-commit', 'SCRIPT:spawn 1 call write {"file_path":"from-helper.txt","content":"committed from helper\\n"}');
  assert.equal(worked.result.error, undefined);
  const listed = listHelperDiffs({ dataDir: both.dir, chatId: 'wt-commit' }).worktrees;
  assert.equal(listed.length, 1, 'the helper has a worktree of its own');
  assert.equal(git(both.ws, ['rev-list', '--count', `${base}..${listed[0].branch}`]), '1', 'one commit lands on the helper branch');
  assert.equal(git(listed[0].path, ['status', '--porcelain']), '', 'the helper worktree is clean after the commit');
  assert.match(git(listed[0].path, ['log', '-1', '--format=%s']), /^Helper: /, 'the commit message names the helper task');
  assert.equal(existsSync(join(both.ws, 'from-helper.txt')), false, 'the main tree stays untouched');
  // A helper with no changes makes no commit.
  const idle = await both.run('wt-idle', 'SCRIPT:spawn 1 slow 5');
  assert.equal(idle.result.error, undefined);
  const idleListed = listHelperDiffs({ dataDir: both.dir, chatId: 'wt-idle' }).worktrees;
  assert.equal(idleListed.length, 1);
  assert.equal(git(both.ws, ['rev-list', '--count', `${base}..${idleListed[0].branch}`]), '0', 'a helper with no changes makes no commit');
  assert.equal(git(idleListed[0].path, ['status', '--porcelain']), '');

  // Helper worktrees on and helper commits off: the worktree stays uncommitted, as before.
  const noCommit = await rig(t, { tools: { helperWorktrees: true } });
  const noCommitBase = initRepo(noCommit.ws);
  const plain = await noCommit.run('wt-off', 'SCRIPT:spawn 1 call write {"file_path":"from-helper.txt","content":"uncommitted\\n"}');
  assert.equal(plain.result.error, undefined);
  const plainListed = listHelperDiffs({ dataDir: noCommit.dir, chatId: 'wt-off' }).worktrees;
  assert.equal(plainListed.length, 1);
  assert.equal(git(noCommit.ws, ['rev-list', '--count', `${noCommitBase}..${plainListed[0].branch}`]), '0', 'with the commit switch off no commit is made');
  assert.notEqual(git(plainListed[0].path, ['status', '--porcelain']), '', 'the helper files stay uncommitted');

  // Helper commits on and helper worktrees off: the helper writes in the chat folder and makes no commit.
  const noTree = await rig(t, { tools: { helperWorktrees: false, helperCommits: true } });
  const noTreeBase = initRepo(noTree.ws);
  const direct = await noTree.run('wt-plain', 'SCRIPT:spawn 1 call write {"file_path":"from-helper.txt","content":"in chat folder\\n"}');
  assert.equal(direct.result.error, undefined);
  assert.equal(readFileSync(join(noTree.ws, 'from-helper.txt'), 'utf8'), 'in chat folder\n', 'without worktrees the helper writes in the chat folder');
  assert.equal(listHelperDiffs({ dataDir: noTree.dir, chatId: 'wt-plain' }).worktrees.length, 0, 'no worktree is made');
  assert.equal(git(noTree.ws, ['rev-parse', 'HEAD']), noTreeBase, 'no commit is made without a worktree');
  assert.notEqual(git(noTree.ws, ['status', '--porcelain']), '', 'the file stays uncommitted');
});

test('own helpers: a failed, aborted or locked helper commit keeps the report and leaves no commit', { skip: spawnSync('git', ['--version'], { windowsHide: true }).status !== 0 && 'no git here' }, async t => {
  const git = (cwd, args) => {
    const done = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', windowsHide: true });
    assert.equal(done.status, 0, `git ${args.join(' ')}: ${done.stderr || done.stdout}`);
    return String(done.stdout ?? '').trim();
  };
  const dir = mkdtempSync(join(tmpdir(), 'nostroma-own-helper-commit-'));
  const ws = join(dir, 'ws'); mkdirSync(ws, { recursive: true });
  const dataDir = join(dir, 'data');
  const chatId = 'helper-direct'; // the chat id directHelperRig gives createOwnHelpers
  git(ws, ['init', '-q']);
  git(ws, ['config', 'user.email', 'test@example.com']);
  git(ws, ['config', 'user.name', 'Test']);
  writeFileSync(join(ws, 'app.txt'), 'one\n');
  git(ws, ['add', '-A']);
  git(ws, ['commit', '-q', '-m', 'Base']);
  const base = git(ws, ['rev-parse', 'HEAD']);
  const target = { kind: 'local', provider: 'nostroma-local', modelId: 'helper-model', baseUrl: 'http://127.0.0.1:1/v1', contextMax: 32768 };
  let mode = 'commit';
  let helperWorkspace = null;
  let toolRuns = 0;
  const stream = async payload => {
    const toolCount = (payload.messages ?? []).filter(message => message?.role === 'tool').length;
    if (toolCount === 0) {
      return { content: '', finishReason: 'tool_calls', incompleteToolCalls: 0,
        toolCalls: [{ id: 'w1', name: 'write', arguments: JSON.stringify({ file_path: 'made.txt', content: 'made by helper\n' }) }],
        usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 } };
    }
    if (mode === 'failed') {
      return { content: '', finishReason: 'tool_calls', incompleteToolCalls: 1, toolCalls: [],
        usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 } };
    }
    if (mode === 'aborted') {
      await new Promise((_, reject) => {
        const stop = () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
        if (payload.signal?.aborted) stop();
        else payload.signal?.addEventListener('abort', stop, { once: true });
      });
    }
    return { content: 'Done.', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [],
      usage: { prompt_tokens: 12, completion_tokens: 3, total_tokens: 15 } };
  };
  const registry = {
    openAiSchemas: () => [{ type: 'function', function: { name: 'write', parameters: { type: 'object' } } }],
    prepare: (name, argsText) => {
      if (name !== 'write') return { ok: false, code: 'unknown_tool', message: 'unknown tool' };
      const args = JSON.parse(argsText);
      return { ok: true, args, key: `write:${args.file_path}` };
    },
    runTool: async (name, argsText, context) => {
      const args = JSON.parse(argsText);
      toolRuns += 1;
      helperWorkspace = context.workspace;
      assert.notEqual(helperWorkspace, ws, 'the helper writes in its own worktree');
      writeFileSync(join(helperWorkspace, args.file_path), args.content);
      if (mode === 'locked') {
        const gitDir = git(helperWorkspace, ['rev-parse', '--absolute-git-dir']);
        writeFileSync(join(gitDir, 'index.lock'), 'locked');
      }
      return JSON.stringify({ ok: true, output: 'written', exitCode: 0 });
    },
  };
  const worktrees = { dataDir, enabled: () => true, commitEnabled: () => true };
  t.after(() => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch { /* best effort */ } });
  const startAndWait = async (description) => {
    const rig = directHelperRig({ target, stream, registry, worktrees, workspace: ws, sessionId: 'sess-helper-commit' });
    t.after(() => { rig.helpers.dispose(); });
    const started = await rig.helpers.spawn({ description, prompt: 'Do the task.' });
    assert.match(started, /^started subagent /);
    const helperId = started.slice('started subagent '.length).trim();
    return { rig, helperId };
  };
  const recordOf = helperId => listHelperDiffs({ dataDir, chatId }).worktrees.find(item => item.helperId === helperId);

  // Completed helper with changes: one commit on its branch and the report arrives.
  mode = 'commit';
  const worked = await startAndWait('Commit me');
  assert.equal(await waitFor(() => worked.rig.helpers.activeCount() === 0), true);
  const workedRecord = recordOf(worked.helperId);
  assert.ok(workedRecord);
  assert.equal(git(ws, ['rev-list', '--count', `${base}..${workedRecord.branch}`]), '1');
  assert.equal(git(workedRecord.path, ['status', '--porcelain']), '');
  assert.equal(git(workedRecord.path, ['log', '-1', '--format=%s']), 'Helper: Commit me');
  assert.match(worked.rig.helpers.takeReports(), /Done\./);

  // Failed helper: no commit and the failure report still arrives.
  mode = 'failed';
  const failed = await startAndWait('Will fail');
  assert.equal(await waitFor(() => failed.rig.helpers.activeCount() === 0), true);
  const failedRecord = recordOf(failed.helperId);
  assert.equal(git(ws, ['rev-list', '--count', `${base}..${failedRecord.branch}`]), '0', 'a failed helper makes no commit');
  assert.notEqual(git(failedRecord.path, ['status', '--porcelain']), '', 'its files stay uncommitted');
  assert.match(failed.rig.helpers.takeReports(), /failed/);

  // Commit failure (a lock in the git folder): the report arrives and the files stay uncommitted.
  mode = 'locked';
  const locked = await startAndWait('Commit fails');
  assert.equal(await waitFor(() => locked.rig.helpers.activeCount() === 0), true);
  const lockedRecord = recordOf(locked.helperId);
  assert.equal(git(ws, ['rev-list', '--count', `${base}..${lockedRecord.branch}`]), '0', 'a failed commit makes no commit');
  assert.notEqual(git(lockedRecord.path, ['status', '--porcelain']), '', 'the helper files stay uncommitted');
  assert.match(locked.rig.helpers.takeReports(), /Done\./, 'the helper report still arrives');

  // Aborted helper: no commit.
  mode = 'aborted';
  const beforeAbortRuns = toolRuns;
  const aborted = await startAndWait('Will abort');
  assert.equal(await waitFor(() => toolRuns > beforeAbortRuns), true, 'the helper wrote its file before the abort');
  await aborted.rig.helpers.stopAll();
  const abortedRecord = recordOf(aborted.helperId);
  assert.equal(git(ws, ['rev-list', '--count', `${base}..${abortedRecord.branch}`]), '0', 'an aborted helper makes no commit');
  assert.notEqual(git(abortedRecord.path, ['status', '--porcelain']), '', 'its files stay uncommitted');
  assert.equal(aborted.rig.helpers.takeReports(), '', 'an aborted helper sends no report');
});

test('own helpers: the worktree switch off keeps the chat folder, and on gives each helper its own copy', async t => {
  const git = (cwd, args) => {
    const done = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', windowsHide: true });
    assert.equal(done.status, 0, `git ${args.join(' ')}: ${done.stderr || done.stdout}`);
  };
  const hasGit = spawnSync('git', ['--version'], { windowsHide: true }).status === 0;

  // Switch off (default): the helper writes in the chat folder, as before.
  const off = await rig(t);
  writeFileSync(join(off.ws, 'app.txt'), 'one\ntwo\n');
  if (hasGit) { git(off.ws, ['init', '-q']); git(off.ws, ['config', 'user.email', 'test@example.com']); git(off.ws, ['config', 'user.name', 'Test']); git(off.ws, ['add', '-A']); git(off.ws, ['commit', '-q', '-m', 'Base']); }
  const plain = await off.run('plain', 'SCRIPT:spawn 1 call write {"file_path":"from-helper.txt","content":"changed in chat folder\\n"}');
  assert.equal(plain.result.error, undefined);
  assert.equal(readFileSync(join(off.ws, 'from-helper.txt'), 'utf8'), 'changed in chat folder\n', 'with the switch off the helper writes in the project folder');
  assert.equal(listHelperDiffs({ dataDir: off.dir, chatId: 'plain' }).worktrees.length, 0, 'no worktree is made with the switch off');

  // Switch on outside git: the helper works in the chat folder, as the roadmap says.
  const noGit = await rig(t, { tools: { helperWorktrees: true } });
  const outside = await noGit.run('plain-on', 'SCRIPT:spawn 1 call write {"file_path":"outside.txt","content":"worked outside git\\n"}');
  assert.equal(outside.result.error, undefined);
  assert.equal(rows(outside.frames).size, 1, 'the helper starts outside git with the switch on');
  assert.equal(readFileSync(join(noGit.ws, 'outside.txt'), 'utf8'), 'worked outside git\n', 'outside git the helper writes in the chat folder');
  assert.equal(listHelperDiffs({ dataDir: noGit.dir, chatId: 'plain-on' }).worktrees.length, 0, 'no worktree is made outside git');

  if (!hasGit) return;

  // Switch on: the helper gets a worktree and branch; the main tree stays untouched until the diff is kept.
  const on = await rig(t, { tools: { helperWorktrees: true } });
  git(on.ws, ['init', '-q']);
  git(on.ws, ['config', 'user.email', 'test@example.com']);
  git(on.ws, ['config', 'user.name', 'Test']);
  writeFileSync(join(on.ws, 'app.txt'), 'one\ntwo\n');
  git(on.ws, ['add', '-A']);
  git(on.ws, ['commit', '-q', '-m', 'Base']);
  const started = await on.run('wt', 'SCRIPT:spawn 1 call write {"file_path":"from-helper.txt","content":"from helper worktree\\n"}');
  assert.equal(started.result.error, undefined);
  assert.equal(rows(started.frames).size, 1);
  assert.equal(existsSync(join(on.ws, 'from-helper.txt')), false, 'the main tree is untouched while the helper works');
  assert.match(readFileSync(join(on.ws, 'app.txt'), 'utf8'), /^one\ntwo/);
  const listed = listHelperDiffs({ dataDir: on.dir, chatId: 'wt' }).worktrees;
  assert.equal(listed.length, 1, 'the helper has a worktree of its own');
  assert.match(listed[0].branch, /^nostroma\/helper-/);
  assert.equal(readFileSync(join(listed[0].path, 'from-helper.txt'), 'utf8'), 'from helper worktree\n', 'the helper wrote in its own copy');
  assert.deepEqual(listed[0].files.map(file => [file.rel, file.status]), [['from-helper.txt', 'added']]);

  const applied = applyHelperDiff({
    dataDir: on.dir, chatId: 'wt', sessionsFile: join(on.dir, 'agent', 'own', 'sessions.json'),
    checkpointsDir: join(on.dir, 'checkpoints'), helperId: listed[0].helperId,
  });
  assert.ok(applied.backupId);
  assert.equal(readFileSync(join(on.ws, 'from-helper.txt'), 'utf8'), 'from helper worktree\n', 'keeping the helper change copies it into the main tree');
  assert.equal(applied.worktreeRemoved, true);

  // A dirty main tree refuses a new helper instead of starting it in the project folder.
  writeFileSync(join(on.ws, 'dirty.txt'), 'not committed\n');
  const refused = await on.run('wt-dirty', 'SCRIPT:spawn 1 call write {"file_path":"app.txt","content":"x"}');
  assert.equal(rows(refused.frames).size, 0, 'no helper row starts when the main tree has uncommitted changes');
  assert.equal(listHelperDiffs({ dataDir: on.dir, chatId: 'wt-dirty' }).worktrees.length, 0);
});
