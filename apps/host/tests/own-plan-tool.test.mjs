/**
 * P7.4: the opt-in plan_write tool creates and updates the shared structured plan in a normal
 * turn, emits plan and plan-step frames, stays absent when its switch is off, asks in Manual and
 * is refused in Plan mode. The /plan and planTask paths stay as they are.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createOwnRuntime } from '../server/agent/own-loop.mjs';
import { PlanStore } from '../server/agent/plan.mjs';
import { adjudicate, PLAN_REFUSAL } from '../server/agent/gate-policy.mjs';
import { createAgentTools } from '../server/agent/tools-settings.mjs';

const LOCAL = [{ id: 'local-1', label: 'Scripted', modelId: 'scripted-model', baseUrl: 'http://127.0.0.1:9/v1', key: '', context: 32768 }];
const tempDir = (t, prefix = 'nostroma-own-plan-tool-') => {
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
const toolView = (structuredPlan = false) => ({ off: new Set(), checksAfterEdit: false, structuredPlan });

function scripted(calls, finalText = 'All set.') {
  const requests = [];
  const stream = async payload => {
    requests.push({ messages: payload.messages, tools: payload.tools ?? [] });
    const next = calls[requests.length - 1];
    if (next) {
      return {
        content: '', finishReason: 'tool_calls', incompleteToolCalls: 0,
        toolCalls: [{ id: next.id ?? `c${requests.length}`, name: next.name, arguments: JSON.stringify(next.args ?? {}) }],
      };
    }
    if (typeof payload.onDelta === 'function') payload.onDelta(finalText);
    return { content: finalText, finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] };
  };
  return { stream, requests };
}

test('own plan tool: the structured plan switch is off by default and its answer survives', () => {
  const dir = tempDir({ after: () => {} });
  try {
    let saved = {};
    const tools = createAgentTools({ read: () => saved, write: value => { saved = value; }, dataDir: dir });
    assert.equal(tools.view().structuredPlan, false, 'a fresh install does not offer the plan tool');
    assert.equal(tools.profileView().structuredPlan, false);
    tools.update({ structuredPlan: true });
    assert.equal(saved.structuredPlan, true, 'turning it on is saved');
    assert.equal(tools.view().structuredPlan, true);
    assert.equal(tools.profileView().structuredPlan, true);
    tools.update({ structuredPlan: false });
    assert.equal(saved.structuredPlan, false, 'turning it off is saved too');
    assert.equal(tools.view().structuredPlan, false);
  } finally {
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* best effort */ }
  }
});

test('own plan tool: Manual asks before the plan write and Plan mode refuses it', () => {
  const exec = { name: 'plan_write', arguments: { title: 'Fix it', steps: [{ text: 'Read the file', state: 'pending' }] } };
  const manual = adjudicate({ mode: 'manual', exec, canAsk: true });
  assert.equal(manual.action, 'ask');
  assert.match(manual.reason, /structured plan/);
  assert.match(manual.reason, /Fix it/);
  assert.equal(adjudicate({ mode: 'manual', exec, canAsk: false }).action, 'deny', 'no answerer means the write does not run');
  const plan = adjudicate({ mode: 'plan', exec, canAsk: true });
  assert.equal(plan.action, 'deny');
  assert.equal(plan.reason, PLAN_REFUSAL);
  assert.equal(adjudicate({ mode: 'bypass', exec, canAsk: false }).action, 'allow');
});

test('own plan tool: switch off adds no plan tool and changes no system prompt text', async t => {
  const dataDir = tempDir(t);
  const run = async structuredPlan => {
    const plans = new PlanStore(join(dataDir, 'agent', `plans-${structuredPlan}.json`));
    const { stream, requests } = scripted([], 'Answer.');
    const frames = [];
    const runtime = createOwnRuntime({
      dataDir, plans, localInstances: () => LOCAL, connections: () => [],
      tools: () => toolView(structuredPlan), stream,
    });
    t.after(() => runtime.close());
    const result = await runtime.runTurn({
      chatId: `switch-${structuredPlan}`, message: 'hello', workspacePath: dataDir, mode: 'bypass',
      onFrame: frame => frames.push(frame),
    });
    assert.equal(result.error, undefined);
    return {
      names: (requests[0].tools ?? []).map(schema => schema.function?.name),
      prompt: requests[0].messages[0].content,
      frames, plans,
    };
  };
  const off = await run(false);
  const on = await run(true);
  assert.equal(off.names.includes('plan_write'), false, 'the switch off offers no plan tool');
  assert.equal(off.prompt, on.prompt, 'the switch adds no prompt text');
  assert.equal(on.names.includes('plan_write'), true, 'the switch on offers the plan tool');
  assert.equal(on.frames.some(frame => frame.type === 'plan' || frame.type === 'plan-step'), false);
});

test('own plan tool: a normal turn creates and updates the shared plan and emits plan/plan-step frames', async t => {
  const dataDir = tempDir(t);
  const plans = new PlanStore(join(dataDir, 'agent', 'plans.json'));
  const calls = [
    { id: 'p1', name: 'plan_write', args: { title: 'Fix the value', steps: [{ text: 'Read src/value.js', state: 'pending' }, { text: 'Change the value', state: 'pending' }] } },
    { id: 'p2', name: 'plan_write', args: { steps: [{ id: 's1', text: 'Read src/value.js', state: 'done' }, { id: 's2', text: 'Change the value', state: 'running' }] } },
  ];
  const { stream, requests } = scripted(calls, 'Fixed.');
  const frames = [];
  const planEvents = [];
  const runtime = createOwnRuntime({
    dataDir, plans, localInstances: () => LOCAL, connections: () => [],
    tools: () => toolView(true), stream,
    onPlan: (chatId, event, plan) => planEvents.push({ chatId, event, plan }),
  });
  t.after(() => runtime.close());
  const result = await runtime.runTurn({
    chatId: 'model-plan', message: 'fix the value', workspacePath: dataDir, mode: 'bypass',
    onFrame: frame => frames.push(frame),
  });
  assert.equal(result.error, undefined);
  assert.equal(requests.length, 3, 'two plan tool rounds and the final answer');
  assert.ok(requests[0].tools.some(schema => schema.function?.name === 'plan_write'));
  const planFrames = frames.filter(frame => frame.type === 'plan');
  assert.deepEqual(planFrames.map(frame => frame.event), ['proposed', 'step']);
  assert.equal(planFrames[0].plan.title, 'Fix the value');
  assert.deepEqual(planFrames[0].plan.steps.map(step => step.state), ['pending', 'pending']);
  assert.deepEqual(planFrames[1].plan.steps.map(step => step.state), ['done', 'running']);
  const stepFrames = frames.filter(frame => frame.type === 'plan-step');
  assert.ok(stepFrames.some(frame => frame.index === 1 && frame.state === 'done' && frame.stepId === 's1'), 'updated step frame reaches the page');
  assert.ok(stepFrames.some(frame => frame.index === 2 && frame.state === 'running'), 'running step frame reaches the page');
  const plan = plans.get('model-plan');
  assert.equal(plan.title, 'Fix the value');
  assert.equal(plan.state, 'running');
  assert.deepEqual(plan.steps.map(step => [step.id, step.state]), [['s1', 'done'], ['s2', 'running']]);
  assert.equal(planEvents.map(entry => entry.event).join(','), 'proposed,step');
  const file = join(dataDir, 'agent', 'plans.json');
  assert.equal(existsSync(file), true, 'the shared PlanStore file holds the model plan');
  assert.equal(JSON.parse(readFileSync(file, 'utf8'))[0].steps[0].state, 'done');
  const toolResults = requests[2].messages.filter(message => message.role === 'tool').map(message => JSON.parse(message.content));
  assert.equal(toolResults[0].created, true);
  assert.equal(toolResults[1].created, false);
  const cards = frames.filter(frame => frame.type === 'agent-tool' && frame.tool.name === 'plan_write');
  assert.ok(cards.length >= 2);
  assert.equal(cards.at(-1).tool.verb, 'Updated the structured plan');
});

test('own plan tool: Manual waits for approval before the plan is written', async t => {
  const dataDir = tempDir(t);
  const plans = new PlanStore(join(dataDir, 'agent', 'plans.json'));
  const { stream } = scripted([{ id: 'manual-plan', name: 'plan_write', args: { title: 'Ask first', steps: [{ text: 'Do the work', state: 'running' }] } }], 'Planned.');
  const frames = [];
  const runtime = createOwnRuntime({
    dataDir, plans, localInstances: () => LOCAL, connections: () => [],
    tools: () => toolView(true), stream,
  });
  t.after(() => runtime.close());
  const running = runtime.runTurn({
    chatId: 'manual-plan-chat', message: 'plan it', workspacePath: dataDir, mode: 'manual',
    onFrame: frame => frames.push(frame),
  });
  await waitFor(() => runtime.pendingFor('manual-plan-chat').length === 1);
  assert.equal(plans.get('manual-plan-chat'), null, 'nothing is written before the answer');
  const pending = runtime.pendingFor('manual-plan-chat')[0];
  assert.equal(pending.tool, 'plan_write');
  assert.match(pending.reason, /structured plan/);
  assert.deepEqual(frames.filter(frame => frame.type === 'agent-tool').map(frame => frame.tool.state), ['running', 'proposed']);
  assert.deepEqual(await runtime.approve({ chatId: 'manual-plan-chat', callId: 'manual-plan', decision: 'approve' }), { ok: true });
  const result = await running;
  assert.equal(result.error, undefined);
  const plan = plans.get('manual-plan-chat');
  assert.equal(plan.title, 'Ask first');
  assert.deepEqual(plan.steps.map(step => step.state), ['running']);
  assert.ok(frames.some(frame => frame.type === 'plan' && frame.event === 'proposed'));
  assert.equal(runtime.pendingFor('manual-plan-chat').length, 0);
});

test('own plan tool: Plan mode refuses the plan write and leaves the shared store empty', async t => {
  const dataDir = tempDir(t);
  const plans = new PlanStore(join(dataDir, 'agent', 'plans.json'));
  const { stream, requests } = scripted([{ id: 'plan-mode', name: 'plan_write', args: { title: 'Blocked', steps: [{ text: 'Nothing changes', state: 'pending' }] } }], 'Plan answered.');
  const frames = [];
  const runtime = createOwnRuntime({
    dataDir, plans, localInstances: () => LOCAL, connections: () => [],
    tools: () => toolView(true), stream,
  });
  t.after(() => runtime.close());
  const result = await runtime.runTurn({
    chatId: 'plan-denied-chat', message: 'plan it', workspacePath: dataDir, mode: 'plan',
    onFrame: frame => frames.push(frame),
  });
  assert.equal(result.error, undefined);
  assert.equal(requests.length, 2);
  assert.equal(plans.get('plan-denied-chat'), null, 'Plan mode changes nothing');
  assert.equal(frames.some(frame => frame.type === 'plan' || frame.type === 'plan-step'), false);
  const cards = frames.filter(frame => frame.type === 'agent-tool');
  assert.deepEqual(cards.map(frame => [frame.tool.name, frame.tool.state]), [
    ['plan_write', 'running'], ['plan_write', 'denied'],
  ]);
  assert.equal(cards[1].tool.result, PLAN_REFUSAL);
  const toolResult = JSON.parse(requests[1].messages.find(message => message.role === 'tool').content);
  assert.equal(toolResult.ok, false);
  assert.equal(toolResult.error.code, 'plan-refused');
});
