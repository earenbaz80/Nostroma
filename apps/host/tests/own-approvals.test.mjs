/**
 * P1.6: approvals and modes in the own loop. Injected models prove Manual asks before a change
 * and runs nothing before yes, deny and Stop leave no side effect, Plan refuses without proposing,
 * Bypass runs, no answerer denies, and workspace scope applies in every mode. A scripted worker
 * proves pending/turn/status/approve through the bridge facade, and a first-turn notice names
 * enabled tool groups the own loop does not run yet.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAgentBridge } from '../server/agent/agent-bridge.mjs';
import { createOwnRuntime } from '../server/agent/own-loop.mjs';
import { PLAN_REFUSAL } from '../server/agent/gate-policy.mjs';
import { startScriptedWorker } from './helpers/scripted-worker.mjs';

const tempDir = (t, prefix = 'nostroma-own-approvals-') => {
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
const envOwn = () => {
  const { NOSTROMA_AGENT: _ignored, ...env } = process.env;
  return { ...env, NOSTROMA_AGENT: 'own' };
};
const localScripted = worker => [{ id: 'local-1', label: 'Scripted', modelId: 'scripted-model', baseUrl: worker.url, key: '', context: 32768 }];
const LOCAL = [{ id: 'local-1', label: 'Scripted', modelId: 'scripted-model', baseUrl: 'http://127.0.0.1:9/v1', key: '', context: 32768 }];

const readDefinition = execute => ({
  name: 'read', group: 'files', description: 'Read one test file.',
  parameters: {
    type: 'object',
    properties: { file_path: { type: 'string' } },
    required: ['file_path'],
  },
  execute,
});
const writeDefinition = execute => ({
  name: 'write', group: 'files', description: 'Write one test file.',
  parameters: {
    type: 'object',
    properties: { file_path: { type: 'string' }, content: { type: 'string' } },
    required: ['file_path', 'content'],
  },
  execute,
});

function ownRuntime(t, { stream, definitions, tools, canAsk } = {}) {
  const dataDir = tempDir(t);
  const frames = [];
  const runtime = createOwnRuntime({
    dataDir,
    localInstances: () => LOCAL,
    ...(stream ? { stream } : {}),
    ...(definitions ? { toolDefinitions: definitions } : {}),
    ...(tools ? { tools } : {}),
    ...(canAsk !== undefined ? { canAsk } : {}),
  });
  t.after(() => runtime.close());
  return { runtime, frames, dataDir };
}

function callModel(call, text = 'Done.') {
  const requests = [];
  const stream = async ({ messages, tools }) => {
    requests.push({ messages, tools });
    if (requests.length === 1) {
      return {
        content: '', finishReason: 'tool_calls', incompleteToolCalls: 0,
        toolCalls: [{
          id: call.id ?? 'c1', name: call.name,
          arguments: JSON.stringify(call.args ?? {}),
        }],
      };
    }
    return { content: text, finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] };
  };
  return { stream, requests };
}

const cardStates = frames => frames.filter(frame => frame.type === 'agent-tool').map(frame => frame.tool.state);

test('own approvals: Manual proposes a write, runs nothing before yes, then runs and finishes', async t => {
  const executed = [];
  const definitions = [writeDefinition(async args => { executed.push(args); return { ok: true, wrote: args.file_path }; })];
  const { stream, requests } = callModel({ id: 'w1', name: 'write', args: { file_path: 'a.txt', content: 'new' } });
  const { runtime, frames, dataDir } = ownRuntime(t, { stream, definitions });
  const running = runtime.runTurn({
    chatId: 'chat-approve', message: 'go', workspacePath: dataDir,
    onFrame: frame => frames.push(frame),
  });
  await waitFor(() => runtime.pendingFor('chat-approve').length === 1);
  assert.equal(executed.length, 0, 'nothing ran before the answer');
  assert.deepEqual(cardStates(frames), ['running', 'proposed']);
  const proposed = frames.filter(frame => frame.type === 'agent-tool').at(-1).tool;
  assert.equal(proposed.id, 'w1');
  assert.match(proposed.effect, /Create or replace the file a\.txt/);
  const pending = runtime.pendingFor('chat-approve');
  assert.deepEqual(pending.map(item => ({ callId: item.callId, tool: item.tool })), [{ callId: 'w1', tool: 'write' }]);
  assert.equal(typeof pending[0].reason, 'string');
  assert.equal(typeof pending[0].at, 'number');
  assert.equal(runtime.status().pendingApprovals, 1);
  assert.deepEqual(runtime.turnOf('chat-approve').pending, pending);
  assert.deepEqual(runtime.pendingAll(), [{ chatId: 'chat-approve', folder: dataDir, pending }]);

  assert.deepEqual(await runtime.approve({ chatId: 'chat-approve', callId: 'w1', decision: 'approve' }), { ok: true });
  const result = await running;
  assert.equal(result.cancelled, undefined);
  assert.equal(result.error, undefined);
  assert.equal(executed.length, 1);
  assert.deepEqual(executed[0], { file_path: 'a.txt', content: 'new' });
  assert.deepEqual(cardStates(frames), ['running', 'proposed', 'running', 'done']);
  const cards = frames.filter(frame => frame.type === 'agent-tool');
  assert.equal(cards[2].tool.approved, true);
  assert.equal(cards[3].tool.approved, true);
  assert.match(cards[3].tool.result, /"wrote":"a\.txt"/);
  assert.equal(requests.length, 2);
  assert.equal(JSON.parse(requests[1].messages.find(message => message.role === 'tool').content).wrote, 'a.txt');
  assert.equal(frames.filter(frame => frame.type === 'done').length, 1);
  assert.equal(runtime.status().pendingApprovals, 0);
  assert.deepEqual(runtime.pendingFor('chat-approve'), []);
  await assert.rejects(
    () => runtime.approve({ chatId: 'chat-approve', callId: 'w1', decision: 'approve' }),
    error => error.code === 'approval-gone',
  );
});

test('own approvals: Manual deny leaves no side effect and tells the model nothing ran', async t => {
  const executed = [];
  const definitions = [writeDefinition(async args => { executed.push(args); return { ok: true }; })];
  const { stream, requests } = callModel({ id: 'w2', name: 'write', args: { file_path: 'b.txt', content: 'no' } });
  const { runtime, frames, dataDir } = ownRuntime(t, { stream, definitions });
  const running = runtime.runTurn({
    chatId: 'chat-deny', message: 'go', workspacePath: dataDir,
    onFrame: frame => frames.push(frame),
  });
  await waitFor(() => runtime.pendingFor('chat-deny').length === 1);
  assert.deepEqual(await runtime.approve({ chatId: 'chat-deny', callId: 'w2', decision: 'deny' }), { ok: true });
  const result = await running;
  assert.equal(result.cancelled, undefined);
  assert.equal(executed.length, 0);
  assert.deepEqual(cardStates(frames), ['running', 'proposed', 'denied']);
  assert.equal(frames.filter(frame => frame.type === 'agent-tool').at(-1).tool.result, 'Denied. Nothing ran.');
  const toolResult = JSON.parse(requests[1].messages.find(message => message.role === 'tool').content);
  assert.equal(toolResult.ok, false);
  assert.equal(toolResult.error.code, 'approval-denied');
  assert.equal(frames.filter(frame => frame.type === 'done').length, 1);
  assert.equal(runtime.pendingFor('chat-deny').length, 0);
});

test('own approvals: Stop while waiting denies the card as cancelled and never calls the model again', async t => {
  const executed = [];
  const definitions = [writeDefinition(async args => { executed.push(args); return { ok: true }; })];
  const { stream, requests } = callModel({ id: 'w3', name: 'write', args: { file_path: 'c.txt', content: 'late' } });
  const { runtime, frames, dataDir } = ownRuntime(t, { stream, definitions });
  const running = runtime.runTurn({
    chatId: 'chat-cancel', message: 'go', workspacePath: dataDir,
    onFrame: frame => frames.push(frame),
  });
  await waitFor(() => runtime.pendingFor('chat-cancel').length === 1);
  const stopped = await runtime.stop('chat-cancel');
  const result = await running;
  assert.equal(stopped.stopped, true);
  assert.deepEqual(result, { cancelled: true });
  assert.equal(executed.length, 0);
  assert.equal(requests.length, 1, 'no model call after Stop');
  assert.deepEqual(cardStates(frames), ['running', 'proposed', 'denied']);
  assert.equal(frames.filter(frame => frame.type === 'agent-tool').at(-1).tool.result, 'Cancelled. Nothing ran.');
  const dones = frames.filter(frame => frame.type === 'done');
  assert.equal(dones.length, 1);
  assert.equal(dones[0].cancelled, true);
  assert.equal(dones[0].finishReason, 'aborted');
  assert.equal(runtime.pendingFor('chat-cancel').length, 0);
});

test('own approvals: Plan refuses a write without proposing, while a read still runs', async t => {
  const writes = [];
  const reads = [];
  const definitions = [
    readDefinition(async args => { reads.push(args); return { ok: true, content: 'read it' }; }),
    writeDefinition(async args => { writes.push(args); return { ok: true }; }),
  ];
  const stream = async ({ messages }) => {
    if (messages.filter(message => message.role === 'tool').length === 0) {
      return {
        content: '', finishReason: 'tool_calls', incompleteToolCalls: 0,
        toolCalls: [
          { id: 'pw', name: 'write', arguments: JSON.stringify({ file_path: 'd.txt', content: 'x' }) },
          { id: 'pr', name: 'read', arguments: JSON.stringify({ file_path: 'note.txt' }) },
        ],
      };
    }
    return { content: 'Plan answered.', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] };
  };
  const { runtime, frames, dataDir } = ownRuntime(t, { stream, definitions });
  const result = await runtime.runTurn({
    chatId: 'chat-plan', message: 'go', workspacePath: dataDir, mode: 'plan',
    onFrame: frame => frames.push(frame),
  });
  assert.equal(result.cancelled, undefined);
  assert.equal(writes.length, 0, 'Plan changes nothing');
  assert.equal(reads.length, 1);
  const cards = frames.filter(frame => frame.type === 'agent-tool');
  assert.equal(cards.some(frame => frame.tool.state === 'proposed'), false, 'Plan never emits proposed');
  assert.deepEqual(cards.map(frame => [frame.tool.id, frame.tool.state]), [
    ['pw', 'running'], ['pw', 'denied'], ['pr', 'running'], ['pr', 'done'],
  ]);
  assert.equal(cards[1].tool.result, PLAN_REFUSAL);
  const done = frames.filter(frame => frame.type === 'done');
  assert.equal(done.length, 1);
  assert.equal(done[0].finishReason, 'stop');
});

test('own approvals: Plan gives the model the refusal and the read result in call order', async t => {
  const reads = [];
  const writes = [];
  const definitions = [
    readDefinition(async args => { reads.push(args); return { ok: true, content: 'read it' }; }),
    writeDefinition(async args => { writes.push(args); return { ok: true }; }),
  ];
  const requests = [];
  const stream = async ({ messages }) => {
    requests.push(messages);
    if (requests.length === 1) {
      return {
        content: '', finishReason: 'tool_calls', incompleteToolCalls: 0,
        toolCalls: [
          { id: 'pw', name: 'write', arguments: JSON.stringify({ file_path: 'd.txt', content: 'x' }) },
          { id: 'pr', name: 'read', arguments: JSON.stringify({ file_path: 'note.txt' }) },
        ],
      };
    }
    return { content: 'Plan answered.', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] };
  };
  const { runtime, frames, dataDir } = ownRuntime(t, { stream, definitions });
  await runtime.runTurn({ chatId: 'chat-plan-results', message: 'go', workspacePath: dataDir, mode: 'plan', onFrame: frame => frames.push(frame) });
  assert.equal(reads.length, 1);
  assert.equal(writes.length, 0);
  const toolMessages = requests[1].filter(message => message.role === 'tool');
  assert.deepEqual(toolMessages.map(message => message.tool_call_id), ['pw', 'pr']);
  const refused = JSON.parse(toolMessages[0].content);
  assert.equal(refused.ok, false);
  assert.equal(refused.error.code, 'plan-refused');
  assert.equal(refused.error.message, PLAN_REFUSAL);
  assert.equal(JSON.parse(toolMessages[1].content).content, 'read it');
});

test('own approvals: Bypass runs a write without asking', async t => {
  const executed = [];
  const definitions = [writeDefinition(async args => { executed.push(args); return { ok: true }; })];
  const { stream, requests } = callModel({ id: 'b1', name: 'write', args: { file_path: 'bypass.txt', content: 'yes' } });
  const { runtime, frames, dataDir } = ownRuntime(t, { stream, definitions });
  const result = await runtime.runTurn({
    chatId: 'chat-bypass', message: 'go', workspacePath: dataDir, mode: 'bypass',
    onFrame: frame => frames.push(frame),
  });
  assert.equal(result.cancelled, undefined);
  assert.equal(executed.length, 1);
  assert.deepEqual(cardStates(frames), ['running', 'done']);
  assert.equal(requests.length, 2);
  assert.equal(runtime.pendingFor('chat-bypass').length, 0);
});

test('own approvals: without an answerer Manual denies a change and runs nothing', async t => {
  const executed = [];
  const definitions = [writeDefinition(async args => { executed.push(args); return { ok: true }; })];
  const { stream, requests } = callModel({ id: 'n1', name: 'write', args: { file_path: 'no-answer.txt', content: 'x' } });
  const { runtime, frames, dataDir } = ownRuntime(t, { stream, definitions, canAsk: false });
  const result = await runtime.runTurn({
    chatId: 'chat-no-answer', message: 'go', workspacePath: dataDir,
    onFrame: frame => frames.push(frame),
  });
  assert.equal(result.cancelled, undefined);
  assert.equal(executed.length, 0);
  assert.deepEqual(cardStates(frames), ['running', 'denied'], 'no proposed card without an answerer');
  assert.equal(frames.filter(frame => frame.type === 'agent-tool').at(-1).tool.result, 'No one could answer this request, so nothing ran.');
  const toolResult = JSON.parse(requests[1].messages.find(message => message.role === 'tool').content);
  assert.equal(toolResult.ok, false);
  assert.equal(toolResult.error.code, 'no-answerer');
  assert.equal(runtime.pendingFor('chat-no-answer').length, 0);
  assert.equal(frames.filter(frame => frame.type === 'done').length, 1);
});

test('own approvals: changing the mode while waiting settles the pending question', async t => {
  const executed = [];
  const definitions = [writeDefinition(async args => { executed.push(args); return { ok: true }; })];
  const { stream: bypassStream } = callModel({ id: 'm1', name: 'write', args: { file_path: 'switch.txt', content: 'yes' } });
  const bypass = ownRuntime(t, { stream: bypassStream, definitions });
  const bypassRun = bypass.runtime.runTurn({
    chatId: 'chat-mode-bypass', message: 'go', workspacePath: bypass.dataDir,
    onFrame: frame => bypass.frames.push(frame),
  });
  await waitFor(() => bypass.runtime.pendingFor('chat-mode-bypass').length === 1);
  assert.deepEqual(bypass.runtime.setMode('chat-mode-bypass', 'bypass'), { applied: true, mode: 'bypass', settled: 1 });
  await bypassRun;
  assert.equal(executed.length, 1);
  assert.deepEqual(cardStates(bypass.frames), ['running', 'proposed', 'running', 'done']);
  assert.equal(bypass.frames.filter(frame => frame.type === 'agent-tool').at(-1).tool.approved, true);

  const refusedWrites = [];
  const refusedDefs = [writeDefinition(async args => { refusedWrites.push(args); return { ok: true }; })];
  const { stream: planStream } = callModel({ id: 'm2', name: 'write', args: { file_path: 'refused.txt', content: 'no' } });
  const plan = ownRuntime(t, { stream: planStream, definitions: refusedDefs });
  const planRun = plan.runtime.runTurn({
    chatId: 'chat-mode-plan', message: 'go', workspacePath: plan.dataDir,
    onFrame: frame => plan.frames.push(frame),
  });
  await waitFor(() => plan.runtime.pendingFor('chat-mode-plan').length === 1);
  assert.deepEqual(plan.runtime.setMode('chat-mode-plan', 'plan'), { applied: true, mode: 'plan', settled: 1 });
  await planRun;
  assert.equal(refusedWrites.length, 0);
  assert.deepEqual(cardStates(plan.frames), ['running', 'proposed', 'denied']);
  assert.equal(plan.frames.filter(frame => frame.type === 'agent-tool').at(-1).tool.result, PLAN_REFUSAL);
});

test('own approvals: a workspace-narrowed tool is refused even in Bypass', async t => {
  const reads = [];
  const definitions = [readDefinition(async args => { reads.push(args); return { ok: true }; })];
  const { stream, requests } = callModel({ id: 's1', name: 'read', args: { file_path: 'a.txt' } });
  const { runtime, frames, dataDir } = ownRuntime(t, {
    stream, definitions,
    tools: () => ({ off: new Set(), scope: { groups: { files: { name: 'Other project', path: join(dataDir, 'other') } }, tools: {} }, search: { provider: 'builtin' } }),
  });
  const result = await runtime.runTurn({
    chatId: 'chat-scope', message: 'go', workspacePath: dataDir, mode: 'bypass',
    onFrame: frame => frames.push(frame),
  });
  assert.equal(result.cancelled, undefined);
  assert.equal(reads.length, 0);
  assert.deepEqual(cardStates(frames), ['running', 'denied']);
  assert.match(frames.filter(frame => frame.type === 'agent-tool').at(-1).tool.result, /only available in the workspace/);
  const toolResult = JSON.parse(requests[1].messages.find(message => message.role === 'tool').content);
  assert.equal(toolResult.ok, false);
  assert.equal(toolResult.error.code, 'tool-denied');
});

test('own approvals: the first own turn names enabled tool groups it cannot use yet, once', async t => {
  const requests = [];
  const stream = async ({ tools }) => {
    requests.push(tools ?? null);
    return { content: 'Hello.', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] };
  };
  const { runtime, frames, dataDir } = ownRuntime(t, {
    stream,
    tools: () => ({
      off: new Set(['shell']),
      scope: { groups: {}, tools: {} },
      search: { provider: 'builtin', key: '' },
      browserEnabled: false,
    }),
  });
  await runtime.runTurn({ chatId: 'chat-notice', message: 'one', workspacePath: dataDir, onFrame: frame => frames.push(frame) });
  const notices = frames.filter(frame => frame.type === 'notice');
  assert.equal(notices.length, 1);
  assert.equal(notices[0].code, 'own-unported-tools');
  assert.doesNotMatch(notices[0].message, /Search the web/);
  assert.doesNotMatch(notices[0].message, /Open web pages/);
  assert.match(notices[0].message, /Long-running jobs/);
  assert.doesNotMatch(notices[0].message, /Run commands/);
  assert.doesNotMatch(notices[0].message, /Read and change files/);
  assert.doesNotMatch(notices[0].message, /Find files and text/);
  assert.deepEqual(requests[0].map(tool => tool.function.name).sort(), ['ask_user_question', 'create_goal', 'edit', 'get_goal', 'glob', 'grep', 'list_subagent_models', 'present', 'read', 'skill', 'subagent', 'todo_write', 'update_goal', 'web_fetch', 'web_search', 'write']);

  const secondFrames = [];
  await runtime.runTurn({ chatId: 'chat-notice', message: 'two', workspacePath: dataDir, onFrame: frame => secondFrames.push(frame) });
  assert.equal(secondFrames.filter(frame => frame.type === 'notice').length, 0, 'the notice is only on the first own turn');
  assert.equal(requests.length, 2);
});

test('own approvals: pending, pendingAll, status, deny and approve work through the bridge facade', async t => {
  const worker = await startScriptedWorker({ chunkDelayMs: 2 });
  t.after(() => worker.close());
  const dataDir = tempDir(t);
  const project = join(dataDir, 'project');
  mkdirSync(project);
  const bridge = createAgentBridge({
    dataDir,
    localInstances: () => localScripted(worker),
    connections: () => [],
    env: envOwn(),
  });
  t.after(() => bridge.close());

  const deniedFrames = [];
  const deniedRun = bridge.runTurn({
    chatId: 'chat-bridge-approval', message: 'SCRIPT:call write {"file_path":"deny.txt","content":"no"}', workspacePath: project,
    onFrame: frame => deniedFrames.push(frame),
  });
  await waitFor(() => bridge.pendingFor('chat-bridge-approval').length === 1);
  assert.equal(existsSync(join(project, 'deny.txt')), false, 'nothing was written while Manual waits');
  const pending = bridge.pendingFor('chat-bridge-approval');
  assert.equal(pending[0].callId, 'call_1');
  assert.equal(pending[0].tool, 'write');
  assert.match(pending[0].reason, /Create or replace the file deny\.txt/);
  assert.equal(bridge.turnOf('chat-bridge-approval').pending.length, 1);
  assert.equal(bridge.status().pendingApprovals, 1);
  assert.deepEqual(bridge.pendingAll(), [{ chatId: 'chat-bridge-approval', folder: project, pending }]);
  assert.deepEqual(await bridge.approve({ chatId: 'chat-bridge-approval', callId: 'call_1', decision: 'deny' }), { ok: true });
  await deniedRun;
  assert.equal(existsSync(join(project, 'deny.txt')), false);
  assert.equal(deniedFrames.filter(frame => frame.type === 'agent-tool').at(-1).tool.state, 'denied');
  assert.equal(deniedFrames.filter(frame => frame.type === 'agent-tool').at(-1).tool.result, 'Denied. Nothing ran.');
  assert.equal(deniedFrames.filter(frame => frame.type === 'done').length, 1);
  assert.equal(bridge.pendingFor('chat-bridge-approval').length, 0);

  const approvedFrames = [];
  const approvedRun = bridge.runTurn({
    chatId: 'chat-bridge-approval', message: 'SCRIPT:call write {"file_path":"yes.txt","content":"yes"}', workspacePath: project,
    onFrame: frame => approvedFrames.push(frame),
  });
  await waitFor(() => bridge.pendingFor('chat-bridge-approval').length === 1);
  const next = bridge.pendingFor('chat-bridge-approval')[0];
  assert.equal(next.tool, 'write');
  assert.deepEqual(await bridge.approve({ chatId: 'chat-bridge-approval', callId: next.callId, decision: 'approve' }), { ok: true });
  await approvedRun;
  assert.equal(readFileSync(join(project, 'yes.txt'), 'utf8'), 'yes');
  assert.equal(approvedFrames.filter(frame => frame.type === 'agent-tool').some(frame => frame.tool.state === 'proposed'), true);
  assert.equal(approvedFrames.filter(frame => frame.type === 'agent-tool').at(-1).tool.state, 'done');
  assert.equal(approvedFrames.filter(frame => frame.type === 'done').length, 1);
  assert.equal(bridge.status().pendingApprovals, 0);
});
