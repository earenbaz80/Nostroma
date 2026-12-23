/**
 * P4.6: /goal and scheduled task runs on the own runtime.
 * Pure tests cover the goal store and tools; runtime tests use scripted workers and the
 * real own loop through the bridge facade: rounds, round-limit blocking, goal frames and
 * status, one-active-goal refusal, pause/resume/edit/clear, Stop, and task notifications.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startScriptedWorker } from './helpers/scripted-worker.mjs';
import { createAgentBridge } from '../server/agent/agent-bridge.mjs';
import { createOwnGoals, createGoalTools, describeGoal, goalEnding, plainGoalError, goalView } from '../server/agent/own-goals.mjs';
import { createAgentTaskRunner } from '../server/agent/task-run.mjs';
import { createTaskService, validateTask } from '../server/tasks.mjs';
import { createOwnTools } from '../server/agent/own-tools.mjs';

const cleanup = dir => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch { /* best effort */ } };
const fwd = p => p.replaceAll('\\', '/');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const waitFor = async (check, ms = 15_000) => { const end = Date.now() + ms; while (Date.now() < end) { if (check()) return true; await wait(20); } return check(); };
const envOwn = () => { const { NOSTROMA_AGENT: _ignored, ...env } = process.env; return { ...env, NOSTROMA_AGENT: 'own' }; };
const text = frames => frames.filter(f => f.type === 'delta').map(f => f.text).join('');
const localScripted = worker => [{ id: 'local-1', label: 'Scripted', modelId: 'scripted-model', baseUrl: worker.url, key: '', context: 32768, slots: 2 }];

async function rig(t, { chunkDelayMs = 5, onGoal } = {}) {
  const worker = await startScriptedWorker({ chunkDelayMs });
  const dir = mkdtempSync(join(tmpdir(), 'nostroma-own-goals-'));
  const ws = join(dir, 'ws'); mkdirSync(ws, { recursive: true });
  const announced = [];
  const bridge = createAgentBridge({
    dataDir: join(dir, 'data'),
    localInstances: () => localScripted(worker),
    connections: () => [],
    env: envOwn(),
    onGoal: (chatId, goal) => { announced.push({ chatId, goal }); onGoal?.(chatId, goal); },
  });
  t.after(async () => { await bridge.close().catch(() => {}); await worker.close(); cleanup(dir); });
  return { bridge, worker, dir, ws, announced };
}

test('own goals: one unfinished goal at a time, verbs change it, and a restart leaves an active goal disarmed', t => {
  const dir = mkdtempSync(join(tmpdir(), 'nostroma-own-goal-store-'));
  t.after(() => cleanup(dir));
  const goals = createOwnGoals(dir);
  assert.equal(goals.view('c'), null);
  assert.throws(() => goals.create('c', { objective: '  ' }), /few words/);
  const g = goals.create('c', { objective: 'finish the notes', maxGoalRounds: 3 });
  assert.equal(g.phase, 'active'); assert.equal(g.activation, 'armed');
  assert.deepEqual(goals.view('c'), { objective: 'finish the notes', phase: 'active', round: 0, maxRounds: 3 });
  assert.throws(() => goals.create('c', { objective: 'another thing' }), /already has a goal|unfinished/i);
  goals.pause('c');
  assert.equal(goals.view('c').phase, 'paused');
  goals.resume('c');
  assert.equal(goals.get('c').activation, 'armed');
  goals.edit('c', 'say goodbye instead');
  assert.equal(goals.view('c').objective, 'say goodbye instead');
  assert.equal(goals.startRound('c').roundsStarted, 1);
  goals.complete('c');
  assert.equal(goals.view('c').phase, 'complete');
  const next = goals.create('c', { objective: 'a new goal' });
  assert.equal(next.phase, 'active');
  // A restart remembers the goal but does not arm an active one by itself.
  const restarted = createOwnGoals(dir);
  const loaded = restarted.get('c');
  assert.equal(loaded.objective, 'a new goal');
  assert.equal(loaded.activation, 'disarmed');
  assert.match(describeGoal(goalView(loaded)), /Working on the goal/);
  assert.match(goalEnding({ phase: 'complete' }), /The goal is complete/);
  assert.match(plainGoalError(new Error('already has a goal')), /already has a goal/);
  restarted.clear('c');
  assert.equal(restarted.view('c'), null);
});

test('own goals: get_goal, create_goal and update_goal tools read and complete the goal', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'nostroma-own-goal-tools-'));
  t.after(() => cleanup(dir));
  const goals = createOwnGoals(dir);
  const seen = [];
  const registry = createOwnTools({
    definitions: createGoalTools({ goals, announce: chatId => seen.push(goals.info(chatId)) }),
    tools: () => ({ off: new Set() }),
  });
  assert.deepEqual(registry.openAiSchemas().map(s => s.function.name).sort(), ['create_goal', 'get_goal', 'update_goal']);
  const empty = JSON.parse(await registry.runTool('get_goal', {}, { chatId: 'c' }));
  assert.equal(empty.ok, true); assert.equal(empty.goal, null);
  const created = JSON.parse(await registry.runTool('create_goal', { objective: 'finish the notes', max_goal_rounds: 2 }, { chatId: 'c' }));
  assert.equal(created.ok, true); assert.equal(created.goal.objective, 'finish the notes');
  assert.equal(seen.at(-1).objective, 'finish the notes');
  const again = JSON.parse(await registry.runTool('create_goal', { objective: 'other' }, { chatId: 'c' }));
  assert.equal(again.ok, false); assert.match(again.error.message, /already has a goal|unfinished/i);
  const read = JSON.parse(await registry.runTool('get_goal', {}, { chatId: 'c' }));
  assert.equal(read.goal.id, created.goal.id); assert.equal(read.goal.revision, created.goal.revision);
  const done = JSON.parse(await registry.runTool('update_goal', { goal_id: read.goal.id, revision: read.goal.revision, action: 'complete' }, { chatId: 'c' }));
  assert.equal(done.ok, true); assert.equal(done.goal.phase, 'complete');
  assert.equal(goals.view('c').phase, 'complete');
  const off = createOwnTools({ definitions: createGoalTools({ goals }), tools: () => ({ off: new Set(['goals']) }) });
  assert.deepEqual(off.openAiSchemas().map(s => s.function.name), [], 'switching goals off removes every goal tool');
});

test('own /goal: runs rounds, blocks at the limit, refuses a second unfinished goal, clears, pauses on Stop and resumes', async t => {
  const { bridge, worker, ws, announced } = await rig(t, { chunkDelayMs: 10 });
  const frames = [];
  const say = (chatId, line) => {
    const out = [];
    return bridge.goalCommand({
      chatId, line, workspacePath: ws, mode: 'bypass',
      onFrame: f => { out.push(f); frames.push(f); },
    }).then(() => out);
  };
  const run = (chatId, goal) => {
    const out = [];
    return bridge.runTurn({
      chatId, message: null, workspacePath: ws, mode: 'bypass', goal,
      onFrame: f => out.push(f),
    }).then(result => ({ result, frames: out }));
  };

  assert.match(text(await say('g', '')), /No goal is set/);
  const ran = await run('g', { action: 'create', objective: 'say hello a few times', maxRounds: 3 });
  assert.equal(ran.result.error, undefined);
  assert.ok(!/Working on the goal/.test(text(ran.frames)), 'no goal-step text in the message');
  assert.ok(ran.frames.some(f => f.type === 'status' && f.phase === 'goal' && f.code === 'goal-step' && /^Working on the goal…$/.test(f.text) && f.args.round >= 1), 'a goal-step status was sent');
  const goalFrames = ran.frames.filter(f => f.type === 'goal');
  assert.ok(goalFrames.length >= 2 && goalFrames[0].goal.objective === 'say hello a few times' && goalFrames[0].goal.maxRounds === 3);
  assert.equal(goalFrames.at(-1).goal.phase, 'blocked'); assert.match(goalFrames.at(-1).goal.blocked, /most steps/);
  assert.equal(ran.frames.filter(f => f.type === 'status').at(-1).phase, 'idle');
  assert.ok(ran.frames.findIndex(f => f.type === 'status' && f.phase === 'idle') < ran.frames.findIndex(f => f.type === 'done'));
  assert.match(text(ran.frames), /The goal stopped: it worked for the most steps/);
  assert.equal(ran.frames.at(-1).type, 'done');
  assert.equal(worker.requests.length, 3, 'exactly the allowed rounds ran');
  assert.match(text(await say('g', '')), /stopped/);
  const conflict = await say('g', 'a different goal');
  assert.match(conflict.find(f => f.type === 'error').message, /already has a goal/);
  assert.match(text(await say('g', 'clear')), /cleared/);
  assert.equal(await bridge.goalState('g'), null);

  // Goal bar: state, edit, pause and remove work from outside a turn, and changes are announced.
  const shown = await run('bar', { action: 'create', objective: 'say hello a few times', maxRounds: 1 });
  assert.equal(shown.result.error, undefined);
  const state = await bridge.goalState('bar');
  assert.equal(state.objective, 'say hello a few times'); assert.equal(state.maxRounds, 1); assert.equal(state.phase, 'blocked');
  await assert.rejects(bridge.goalControl({ chatId: 'bar', action: 'edit', text: '  ' }), /few words/);
  const edited = await bridge.goalControl({ chatId: 'bar', action: 'edit', text: 'say goodbye instead' });
  assert.equal(edited.goal.objective, 'say goodbye instead');
  assert.equal(announced.at(-1).goal.objective, 'say goodbye instead', 'the edit was announced for the bar');
  const cleared = await bridge.goalControl({ chatId: 'bar', action: 'clear' });
  assert.deepEqual(cleared, { goal: null }); assert.equal(announced.at(-1).goal, null);
  assert.equal(await bridge.goalState('bar'), null);
  await assert.rejects(bridge.goalControl({ chatId: 'bar', action: 'explode' }), /no goal|not known/i);

  // A long goal is paused by Stop, starts no further round, and /goal resume goes on (here it completes).
  const slow = await rig(t, { chunkDelayMs: 10 });
  let stopped = null;
  const slowFrames = [];
  const slowRun = slow.bridge.runTurn({
    chatId: 'g2', message: null, workspacePath: slow.ws, mode: 'bypass',
    goal: { action: 'create', objective: 'SCRIPT:slow 400', maxRounds: 50 },
    onFrame: f => {
      slowFrames.push(f);
      if (f.type === 'status' && f.phase === 'goal' && !stopped) {
        stopped = new Promise(resolve => setTimeout(resolve, 40)).then(() => slow.bridge.stop('g2'));
      }
    },
  });
  await waitFor(() => slowFrames.some(f => f.type === 'delta'));
  const stop = await stopped;
  assert.ok(stop?.stopped, 'Stop ended the running goal');
  await slowRun;
  const before = slow.worker.requests.length;
  await wait(150);
  assert.equal(slow.worker.requests.length, before, 'no further round starts after Stop');
  const pausedState = await slow.bridge.goalState('g2');
  assert.equal(pausedState.phase, 'paused');
  const pausedOut = [];
  await slow.bridge.goalCommand({ chatId: 'g2', line: '', workspacePath: slow.ws, mode: 'bypass', onFrame: f => pausedOut.push(f) });
  assert.match(text(pausedOut), /paused/);
  await slow.bridge.goalControl({ chatId: 'g2', action: 'edit', text: 'SCRIPT:goalstep' });
  const resumedOut = [];
  await slow.bridge.goalCommand({ chatId: 'g2', line: 'resume', workspacePath: slow.ws, mode: 'bypass', onFrame: f => resumedOut.push(f) });
  assert.match(text(resumedOut), /The goal is complete/);
  assert.equal((await slow.bridge.goalState('g2')).phase, 'complete');
});

test('own /goal: SCRIPT:goalstep reads the goal and completes it, with the complete ending', async t => {
  const { bridge, ws } = await rig(t);
  const out = [];
  const result = await bridge.runTurn({
    chatId: 'step', message: null, workspacePath: ws, mode: 'bypass',
    goal: { action: 'create', objective: 'check one thing SCRIPT:goalstep', maxRounds: 5 },
    onFrame: f => out.push(f),
  });
  assert.equal(result.error, undefined);
  const goals = out.filter(f => f.type === 'goal' && f.goal);
  assert.equal(goals.at(-1).goal.phase, 'complete');
  assert.match(text(out), /The goal is complete/);
  assert.equal((await bridge.goalState('step')).phase, 'complete');
  assert.ok(out.filter(f => f.type === 'agent-tool').some(f => f.tool.name === 'update_goal' && f.tool.state === 'done'), 'the goal tool cards ran');
});

test('own tasks: plan default refuses without asking, Manual reports no approver and nothing changed, Bypass writes, and notify gets the run result', async t => {
  const { bridge, ws } = await rig(t, { chunkDelayMs: 5 });
  const runner = createAgentTaskRunner({ agent: bridge, workspace: ws, choice: () => ({ instanceId: 'local-1' }) });
  const base = { title: 'Make a file', prompt: '', frequency: 'daily', at: '09:00', timeZone: 'UTC' };
  assert.equal(validateTask({ ...base, prompt: 'x' }).mode, 'plan', 'plan is the default task mode');
  const file = join(ws, 'task-made.txt');
  const prompt = `SCRIPT:call write ${JSON.stringify({ file_path: fwd(file), content: 'task' })}`;

  const stored = [];
  const notified = [];
  const service = createTaskService({
    read: () => stored, write: records => { stored.length = 0; stored.push(...records); },
    notify: task => notified.push({ id: task.id, title: task.title, status: task.status, attention: task.attention }),
    run: (task, signal) => runner(task, signal),
  });
  t.after(() => service.close());

  const plan = service.put({ ...base, prompt });
  assert.equal(plan.mode, 'plan');
  await service.execute(plan.id);
  assert.equal(existsSync(file), false, 'Plan changes nothing');
  assert.equal(service.list()[0].status, 'done');
  assert.equal(service.list()[0].attention, null);
  assert.equal(service.list()[0].error, null);
  assert.equal(notified.at(-1).status, 'done'); assert.equal(notified.at(-1).attention, null);

  const manual = service.put({ ...base, title: 'Manual task', prompt, mode: 'manual' });
  await service.execute(manual.id);
  assert.equal(existsSync(file), false, 'nobody approves the write while the task runs by itself');
  assert.match(service.list().find(x => x.id === manual.id).attention, /needed a yes/);
  assert.match(service.list().find(x => x.id === manual.id).attention, /Nothing was changed/);
  assert.equal(notified.at(-1).status, 'done'); assert.match(notified.at(-1).attention, /needed a yes/);
  assert.equal(bridge.status().pendingApprovals, 0);

  const bypass = service.put({ ...base, title: 'Bypass task', prompt, mode: 'bypass' });
  await service.execute(bypass.id);
  assert.equal(readFileSync(file, 'utf8'), 'task');
  assert.equal(service.list().find(x => x.id === bypass.id).attention, null);
  assert.match(service.list().find(x => x.id === bypass.id).output, /What it did/);
  assert.equal(notified.at(-1).status, 'done'); assert.equal(notified.at(-1).attention, null);
  assert.equal(bridge.sessionOf(`task:${bypass.id}`), null, 'the task chat is forgotten after the run');
});
