/**
 * P7: native plans in the own runtime. A /plan turn parses the numbered reply, persists it in
 * the shared plan store and emits a `plan` frame; running a plan emits `plan-step` frames and
 * advances the step state in that same store.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createOwnRuntime } from '../server/agent/own-loop.mjs';
import { PlanStore, planPrompt } from '../server/agent/plan.mjs';

const LOCAL = [{ id: 'local-1', label: 'Scripted', modelId: 'scripted-model', baseUrl: 'http://127.0.0.1:9/v1', key: '', context: 32768 }];
const tempDir = (t, prefix = 'nostroma-own-plan-') => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* best effort */ } });
  return dir;
};

function reply(content) {
  return async payload => {
    if (typeof payload.onDelta === 'function') payload.onDelta(content);
    return { content, finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] };
  };
}

test('own plan: /plan parses, persists and emits a proposed plan', async t => {
  const dataDir = tempDir(t);
  const workspace = tempDir(t, 'nostroma-own-plan-ws-');
  const frames = [];
  const planUpdates = [];
  const answer = ['## Fix the value', '1. Read src/value.js', '2. Change the value to 2', '3. Run the project check'].join('\n');
  const runtime = createOwnRuntime({
    dataDir, localInstances: () => LOCAL, connections: () => [], tools: () => ({ off: new Set(), checksAfterEdit: false }),
    stream: reply(answer),
    onPlan: (chatId, event, plan) => planUpdates.push({ chatId, event, plan }),
  });
  t.after(async () => { await runtime.close().catch(() => {}); });
  const result = await runtime.runTurn({
    chatId: 'plan-chat', message: planPrompt('fix the value'), workspacePath: workspace, mode: 'plan',
    planTask: 'fix the value', onFrame: frame => frames.push(frame),
  });
  assert.equal(result.error, undefined);
  const planFrame = frames.find(frame => frame.type === 'plan');
  assert.ok(planFrame, 'a plan frame reaches the page');
  assert.equal(planFrame.event, 'proposed');
  assert.equal(planFrame.plan.title, 'Fix the value');
  assert.equal(planFrame.plan.steps.length, 3);
  assert.equal(planFrame.plan.steps[0].state, 'pending');
  assert.equal(frames.at(-1).type, 'done');
  assert.equal(planUpdates.length, 1);
  assert.equal(planUpdates[0].event, 'proposed');
  const plan = runtime.planState('plan-chat');
  assert.equal(plan.id, planFrame.plan.id);
  assert.equal(plan.state, 'proposed');
  const file = join(dataDir, 'agent', 'plans.json');
  assert.equal(existsSync(file), true, 'the plan is saved so a restart keeps it');
  const saved = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(saved[0].steps.length, 3);
  const restored = new PlanStore(file);
  assert.equal(restored.get('plan-chat')?.title, 'Fix the value');
});

test('own plan: running a plan emits plan-step frames and updates the shared PlanStore', async t => {
  const dataDir = tempDir(t);
  const workspace = tempDir(t, 'nostroma-own-plan-run-');
  const plans = new PlanStore(join(dataDir, 'agent', 'plans.json'));
  const plan = plans.create('run-chat', {
    title: 'Two step job', request: 'do two steps', state: 'approved',
    steps: [{ id: 's1', text: 'Do the first thing', detail: '', state: 'pending', summary: null }, { id: 's2', text: 'Do the second thing', detail: '', state: 'pending', summary: null }],
  });
  const frames = [];
  const runtime = createOwnRuntime({
    dataDir, plans, localInstances: () => LOCAL, connections: () => [], tools: () => ({ off: new Set(), checksAfterEdit: false }),
    stream: reply('Step finished.'),
  });
  t.after(async () => { await runtime.close().catch(() => {}); });
  const result = await runtime.runTurn({
    chatId: 'run-chat', message: 'go', workspacePath: workspace, mode: 'bypass',
    goal: { action: 'create', objective: plan.title }, planRun: { planId: plan.id, once: true },
    onFrame: frame => frames.push(frame),
  });
  assert.equal(result.error, undefined);
  const stepFrames = frames.filter(frame => frame.type === 'plan-step');
  assert.ok(stepFrames.some(frame => frame.index === 1 && frame.state === 'running'), 'the step starts running');
  assert.ok(stepFrames.some(frame => frame.index === 1 && frame.state === 'done'), 'the step finishes done');
  assert.ok(frames.some(frame => frame.type === 'plan' && frame.event === 'step'));
  const after = plans.get('run-chat');
  assert.equal(after.steps[0].state, 'done');
  assert.match(after.steps[0].summary, /Step finished/);
  assert.equal(after.state, 'approved', 'a once run pauses before the next step');
  assert.equal(after.steps[1].state, 'pending');
});

test('own plan: a plan run advances through every step and ends done', async t => {
  const dataDir = tempDir(t);
  const workspace = tempDir(t, 'nostroma-own-plan-all-');
  const plans = new PlanStore(join(dataDir, 'agent', 'plans.json'));
  const plan = plans.create('all-chat', {
    title: 'All steps', request: 'do all', state: 'approved',
    steps: [{ id: 's1', text: 'First', detail: '', state: 'pending', summary: null }, { id: 's2', text: 'Second', detail: '', state: 'pending', summary: null }],
  });
  const frames = [];
  let calls = 0;
  const runtime = createOwnRuntime({
    dataDir, plans, localInstances: () => LOCAL, connections: () => [], tools: () => ({ off: new Set(), checksAfterEdit: false }),
    stream: async payload => {
      calls += 1;
      const content = `Finished round ${calls}.`;
      if (typeof payload.onDelta === 'function') payload.onDelta(content);
      return { content, finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] };
    },
  });
  t.after(async () => { await runtime.close().catch(() => {}); });
  const result = await runtime.runTurn({
    chatId: 'all-chat', message: 'go', workspacePath: workspace, mode: 'bypass',
    goal: { action: 'create', objective: plan.title }, planRun: { planId: plan.id, once: false },
    onFrame: frame => frames.push(frame),
  });
  assert.equal(result.error, undefined);
  const stepFrames = frames.filter(frame => frame.type === 'plan-step');
  assert.ok(stepFrames.some(frame => frame.index === 2 && frame.state === 'running'));
  assert.ok(stepFrames.some(frame => frame.index === 2 && frame.state === 'done'));
  const after = plans.get('all-chat');
  assert.equal(after.state, 'done');
  assert.deepEqual(after.steps.map(step => step.state), ['done', 'done']);
  assert.ok(frames.some(frame => frame.type === 'plan' && frame.event === 'done'));
  assert.ok(calls >= 2, 'each step gets a round');
});
