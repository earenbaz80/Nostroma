/**
 * P4.7: background jobs and process checks on the own runtime.
 * Pure tests cover the job registry, consuming reads, waits, notices, ownership and the
 * job_list/job_output/job_kill schemas. Runtime tests run real child trees through the own
 * loop: run_in_background, live output, job_output wait/timeout, job_kill (Manual approval,
 * Plan refusal), foreground timeout promotion, completion notices, Stop, forget, resetSession
 * and close leaving no child process alive.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createOwnRuntime } from '../server/agent/own-loop.mjs';
import { createOwnJobs, createJobTools } from '../server/agent/own-jobs.mjs';
import { createOwnTools } from '../server/agent/own-tools.mjs';
import { createShellTools } from '../server/agent/own-tools-shell.mjs';

const LOCAL = [{ id: 'local-1', label: 'Scripted', modelId: 'scripted-model', baseUrl: 'http://127.0.0.1:9/v1', key: '', context: 32768 }];
const SHELL = process.platform === 'win32' ? 'pwsh' : 'bash';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const waitFor = async (check, ms = 15_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (check()) return true; await sleep(25); }
  return check();
};
const pidAlive = pid => {
  try { process.kill(pid, 0); return true; } catch (e) { return e?.code === 'EPERM'; }
};
const readPid = path => {
  try {
    const pid = Number(readFileSync(path, 'utf8').trim());
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch { return null; }
};
const waitDead = async (pid, ms = 8000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (!pidAlive(pid)) return true; await sleep(40); }
  return false;
};
const tempWorkspace = t => {
  const dir = mkdtempSync(join(tmpdir(), 'nostroma-own-jobs-'));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch { /* best effort */ } });
  return dir;
};
const WAIT_TREE = [
  "const { spawn } = require('node:child_process');",
  "const fs = require('node:fs');",
  "fs.writeFileSync('child.pid', String(process.pid));",
  "spawn(process.execPath, ['bg-child.cjs'], { stdio: 'ignore' });",
  "console.log('ready-line');",
  "console.error('err-line');",
  'setInterval(() => {}, 1000);',
].join('\n');
const CHILD_TREE = [
  "const fs = require('node:fs');",
  "fs.writeFileSync('grandchild.pid', String(process.pid));",
  'setInterval(() => {}, 1000);',
].join('\n');
const QUICK = "console.log('quick-out');";

function makeRig(t, { queue = [], tools = null, canAsk = true, now = undefined } = {}) {
  const workspace = tempWorkspace(t);
  const requests = [];
  const stream = async payload => {
    requests.push({ messages: structuredClone(payload.messages ?? []), tools: (payload.tools ?? []).map(tool => tool.function.name) });
    const send = ({ content = 'Done.', tool = null } = {}) => {
      if (content && typeof payload.onDelta === 'function') payload.onDelta(content);
      if (tool) {
        const calls = (Array.isArray(tool) ? tool : [tool]).map((call, index) => {
          const name = typeof call === 'string' ? call : (call.name ?? call.tool);
          const args = typeof call === 'string' ? {} : (call.args ?? {});
          const id = typeof call === 'string' ? null : call.id;
          return { id: id ?? `call-${requests.length}-${index}`, name, arguments: JSON.stringify(args) };
        });
        return { content: '', finishReason: 'tool_calls', incompleteToolCalls: 0, toolCalls: calls };
      }
      return { content, finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] };
    };
    const step = queue.shift();
    if (!step) return send({ content: 'Done.' });
    if (typeof step === 'function') {
      const value = await step(queue);
      if (value?.tool) return send({ tool: { name: value.tool, args: value.args, id: value.id } });
      return send({ content: typeof value === 'string' ? value : (value?.content ?? 'Done.') });
    }
    if (step.delay) await sleep(step.delay);
    if (step.tool) return send({ tool: Array.isArray(step.tool) ? step.tool : { name: step.tool, args: step.args, id: step.id } });
    return send({ content: step.content ?? 'Done.' });
  };
  const frames = [];
  const runtime = createOwnRuntime({
    dataDir: join(workspace, '..', `nostroma-own-jobs-data-${Math.random().toString(36).slice(2)}`),
    localInstances: () => LOCAL,
    stream,
    canAsk,
    ...(tools ? { tools } : {}),
    ...(now ? { now } : {}),
  });
  t.after(async () => { await runtime.close().catch(() => {}); });
  const turn = async (chatId, { mode = 'bypass', message = 'go', signal = undefined } = {}) => {
    const out = [];
    const result = await runtime.runTurn({
      chatId, message, workspacePath: workspace, mode,
      ...(signal ? { signal } : {}),
      onFrame: frame => { out.push(frame); frames.push(frame); },
    });
    return { result, frames: out };
  };
  const lastTool = (out, name) => out.filter(frame => frame.type === 'agent-tool' && frame.tool.name === name).at(-1)?.tool;
  return { runtime, workspace, requests, frames, queue, turn, lastTool };
}

function jobDoneCard(out, name = SHELL) {
  const card = out.filter(frame => frame.type === 'agent-tool' && frame.tool.name === name).at(-1)?.tool;
  if (!card) throw new Error(`no ${name} card`);
  return card;
}
function lastToolResult(rig) {
  const messages = rig.requests.at(-1)?.messages ?? [];
  const toolMessage = [...messages].reverse().find(message => message.role === 'tool');
  if (!toolMessage) throw new Error('no tool result in the last model request');
  return JSON.parse(toolMessage.content);
}

test('own jobs: job tools follow the jobs group and Settings removes them and run_in_background', async () => {
  const jobs = createOwnJobs();
  const jobsAvailable = context => {
    const off = context?.tools?.off;
    return !(off instanceof Set ? off.has('jobs') : Array.isArray(off) && off.includes('jobs'));
  };
  const definitions = [...createJobTools({ jobs }), ...createShellTools({ platform: 'win32', jobs, jobsAvailable })];
  const on = createOwnTools({ definitions, tools: () => ({ off: new Set() }) });
  const onNames = on.openAiSchemas().map(schema => schema.function.name);
  for (const name of ['pwsh', 'job_list', 'job_output', 'job_kill']) assert.ok(onNames.includes(name), name);
  const shellOn = on.openAiSchemas().find(schema => schema.function.name === 'pwsh').function.parameters;
  assert.equal(shellOn.properties.run_in_background.type, 'boolean');

  const off = createOwnTools({ definitions, tools: () => ({ off: new Set(['jobs']) }) });
  const offNames = off.openAiSchemas().map(schema => schema.function.name);
  assert.equal(offNames.includes('pwsh'), true);
  assert.equal(offNames.includes('job_list'), false);
  assert.equal(offNames.includes('job_output'), false);
  assert.equal(offNames.includes('job_kill'), false);
  const shellOff = off.openAiSchemas().find(schema => schema.function.name === 'pwsh').function.parameters;
  assert.equal('run_in_background' in shellOff.properties, false);
  const refused = JSON.parse(await off.runTool('pwsh', { command: 'echo hi', run_in_background: true }, { workspace: process.cwd(), chatId: 'c' }));
  assert.equal(refused.ok, false);
  assert.equal(refused.error.code, 'invalid_arguments');
  assert.match(refused.error.message, /run_in_background/);
});

test('own jobs: consuming reads, stdout/stderr, list format, wait timeout, kill outcomes, ownership and notices', async t => {
  const dir = tempWorkspace(t);
  const jobs = createOwnJobs();
  const registry = createOwnTools({ definitions: createJobTools({ jobs }), tools: () => ({ off: new Set() }) });
  const call = async (name, args, chatId = 'c1') => JSON.parse(await registry.runTool(name, args, { chatId }));

  const empty = await call('job_list', {});
  assert.equal(empty.ok, true);
  assert.equal(empty.text, '(no background jobs)');
  assert.deepEqual(empty.jobs, []);

  const started = jobs.admit('c1', { kind: 'bash', label: 'build the thing\nsecond line' });
  assert.match(started.id, /^bash-[0-9a-f]{16}$/);
  assert.deepEqual(Object.keys(started).sort(), ['id', 'kind', 'label', 'startedAt', 'status']);
  assert.equal(started.label, 'build the thing', 'label is the command first line');
  jobs.append(started.id, 'one\n');
  jobs.append(started.id, 'bad\n', 'stderr');
  const running = await call('job_output', { job_id: started.id });
  assert.equal(running.ok, true);
  assert.equal(running.text, 'one\n[stderr]\nbad\n');
  assert.equal(running.output, 'one\n[stderr]\nbad\n[status: running]');
  assert.equal(running.job.status, 'running');
  const again = await call('job_output', { job_id: started.id });
  assert.equal(again.text, '');
  assert.equal(again.output, '(no new output)\n[status: running]');

  const list = await call('job_list', {});
  assert.equal(list.text, `${started.id} [bash] running — build the thing`);
  assert.equal(list.jobs.length, 1);

  assert.deepEqual((await call('job_list', {}, 'c2')).jobs, [], 'another chat does not see the job');
  const foreign = await call('job_output', { job_id: started.id }, 'c2');
  assert.equal(foreign.ok, false);
  assert.equal(foreign.error.code, 'job-not-found');
  assert.match(foreign.error.message, /belongs to another session/);

  jobs.append(started.id, 'more\n');
  const timedStart = Date.now();
  const timed = await call('job_output', { job_id: started.id, wait: true, timeout_ms: 70 });
  assert.ok(Date.now() - timedStart >= 45, 'wait:true waits for the timeout');
  assert.equal(timed.job.status, 'running');
  assert.equal(timed.text, 'more\n');
  assert.match(timed.output, /\[status: running\]$/);
  const invalidTimeout = await call('job_output', { job_id: started.id, wait: true, timeout_ms: 0 });
  assert.equal(invalidTimeout.ok, false);
  assert.equal(invalidTimeout.error.code, 'invalid_arguments');

  let cancelReason = null;
  jobs.bind(started.id, { cancel: reason => { cancelReason = reason; } });
  const killing = await call('job_kill', { job_id: started.id, reason: 'no longer needed' });
  assert.equal(killing.ok, true);
  assert.equal(killing.outcome, 'cancellation-requested');
  assert.equal(killing.text, `requested cancellation of job ${started.id}`);
  assert.equal(killing.job.status, 'stopping');
  assert.equal(cancelReason, 'no longer needed');
  jobs.finish(started.id, { signal: 'SIGTERM' });
  const killed = await call('job_output', { job_id: started.id, wait: true, timeout_ms: 100 });
  assert.equal(killed.text, '');
  assert.equal(killed.job.status, 'killed');
  assert.equal(killed.job.detail, 'signal: SIGTERM; no longer needed');
  assert.equal(killed.output, `(no new output)\n[status: killed, signal: SIGTERM; no longer needed]`);
  const already = await call('job_kill', { job_id: started.id });
  assert.equal(already.outcome, 'already-finished');
  assert.match(already.text, /had already finished/);

  const awaited = jobs.admit('c1', { kind: 'bash', label: 'awaited job' });
  jobs.append(awaited.id, 'await-out\n');
  const waiting = call('job_output', { job_id: awaited.id, wait: true, timeout_ms: 1000 });
  await sleep(20);
  jobs.finish(awaited.id, { code: 0 });
  const waited = await waiting;
  assert.equal(waited.text, 'await-out\n');
  assert.equal(waited.job.status, 'completed');
  assert.equal(waited.job.detail, 'exit code: 0');
  assert.deepEqual(jobs.takeNotices('c1').filter(item => item.id === awaited.id), [], 'an awaited settlement has no notice');

  const noticed = jobs.admit('c1', { kind: 'bash', label: 'notice job' });
  jobs.append(noticed.id, 'notice-out\n');
  jobs.finish(noticed.id, { code: 0 });
  const notices = jobs.takeNotices('c1').filter(item => item.id === noticed.id);
  assert.equal(notices.length, 1);
  assert.equal(notices[0].text, `background job ${noticed.id} (bash: notice job) finished [status: completed, exit code: 0]. Output:\nnotice-out`);
  const afterNotice = await call('job_output', { job_id: noticed.id });
  assert.equal(afterNotice.text, '');
  assert.equal(afterNotice.output, '(no new output)\n[status: completed, exit code: 0]');

  const pendingNotice = jobs.admit('c1', { kind: 'bash', label: 'withdrawn' });
  jobs.append(pendingNotice.id, 'withdrawn-out');
  jobs.finish(pendingNotice.id, { code: 0 });
  const readWithdraw = await call('job_output', { job_id: pendingNotice.id });
  assert.equal(readWithdraw.text, 'withdrawn-out');
  assert.deepEqual(jobs.takeNotices('c1').filter(item => item.id === pendingNotice.id), []);

  const missing = await call('job_output', { job_id: 'bash-0000000000000000' });
  assert.equal(missing.ok, false);
  assert.equal(missing.error.code, 'job-not-found');
  assert.match(missing.error.message, /unknown job/);
});

test('own jobs: a background command starts, streams, lists, waits, and job_kill kills its child tree', async t => {
  const rig = makeRig(t);
  writeFileSync(join(rig.workspace, 'bg-wait.cjs'), WAIT_TREE);
  writeFileSync(join(rig.workspace, 'bg-child.cjs'), CHILD_TREE);
  const chatId = 'chat-bg';

  rig.queue.push({ tool: SHELL, args: { command: 'node bg-wait.cjs', description: 'Start the long command', run_in_background: true } });
  rig.queue.push({ content: 'Started.' });
  const started = await rig.turn(chatId);
  assert.equal(started.result.error, undefined);
  const startCard = jobDoneCard(started.frames);
  assert.equal(startCard.state, 'done');
  const startData = lastToolResult(rig);
  const jobId = startData.jobId;
  assert.match(jobId, new RegExp(`^${SHELL}-[0-9a-f]{16}$`));
  assert.equal(startData.output, `started background job ${jobId}`);
  assert.equal(startCard.result, startData.output);
  assert.equal(rig.requests[0].tools.includes('job_list'), true);
  assert.equal(rig.requests[0].tools.includes(SHELL), true);

  const childPidPath = join(rig.workspace, 'child.pid');
  const grandchildPidPath = join(rig.workspace, 'grandchild.pid');
  assert.ok(await waitFor(() => readPid(childPidPath) && readPid(grandchildPidPath)), 'the job started its child tree');
  const childPid = readPid(childPidPath);
  const grandchildPid = readPid(grandchildPidPath);
  assert.equal(pidAlive(childPid), true);
  assert.equal(pidAlive(grandchildPid), true);

  const readStart = Date.now();
  const readOut = await callJobOutput(rig, chatId, jobId, { wait: true, timeout_ms: 220 });
  assert.equal(readOut.ok, true);
  assert.ok(Date.now() - readStart >= 160, 'wait:true waits for the timeout');
  assert.equal(readOut.job.status, 'running');
  assert.match(readOut.text, /ready-line/);
  assert.match(readOut.text, /\[stderr\]\nerr-line/);
  assert.match(readOut.output, /\[status: running\]$/);
  const readAgain = await callJobOutput(rig, chatId, jobId);
  assert.equal(readAgain.text, '');
  assert.equal(readAgain.output, '(no new output)\n[status: running]');

  const listOut = await callJob(rig, chatId, 'job_list', {});
  assert.equal(listOut.ok, true);
  assert.ok(listOut.jobs.some(job => job.id === jobId && job.status === 'running'));
  assert.match(listOut.text, new RegExp(`${escapeRegExp(jobId)} \\[${SHELL}\\] running — node bg-wait\\.cjs`));

  const killOut = await callJob(rig, chatId, 'job_kill', { job_id: jobId, reason: 'no longer needed' });
  assert.equal(killOut.ok, true);
  assert.equal(killOut.outcome, 'cancellation-requested');
  assert.equal(killOut.text, `requested cancellation of job ${jobId}`);
  assert.equal(await waitDead(childPid), true, 'job_kill kills the shell child');
  assert.equal(await waitDead(grandchildPid), true, 'job_kill kills the whole child tree');
  const killed = await callJobOutput(rig, chatId, jobId, { wait: true, timeout_ms: 3000 });
  assert.equal(killed.job.status, 'killed');
  assert.match(killed.job.detail, /no longer needed/);
  const killedList = await callJob(rig, chatId, 'job_list', {});
  assert.ok(killedList.jobs.some(job => job.id === jobId && job.status === 'killed'));
});

function escapeRegExp(value) { return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

async function callJob(rig, chatId, name, args) {
  rig.queue.push({ tool: name, args });
  rig.queue.push({ content: 'Done.' });
  const out = await rig.turn(chatId);
  const card = rig.lastTool(out.frames, name);
  if (!card) throw new Error(`no ${name} card`);
  return lastToolResult(rig);
}
async function callJobOutput(rig, chatId, jobId, extra = {}) {
  rig.queue.push({ tool: 'job_output', args: { job_id: jobId, ...extra } });
  rig.queue.push({ content: 'Done.' });
  const out = await rig.turn(chatId);
  const card = rig.lastTool(out.frames, 'job_output');
  if (!card) throw new Error('no job_output card');
  return lastToolResult(rig);
}

test('own jobs: the timeout of a foreground command moves it to a job; job_kill kills the tree', async t => {
  const rig = makeRig(t);
  writeFileSync(join(rig.workspace, 'bg-wait.cjs'), WAIT_TREE);
  writeFileSync(join(rig.workspace, 'bg-child.cjs'), CHILD_TREE);
  const chatId = 'chat-promote';
  rig.queue.push({ tool: SHELL, args: { command: 'node bg-wait.cjs', description: 'Long foreground command', timeout_ms: 400 } });
  rig.queue.push({ content: 'Still running.' });
  const promotedTurn = await rig.turn(chatId);
  const promotedCard = jobDoneCard(promotedTurn.frames);
  const promoted = lastToolResult(rig);
  assert.match(promotedCard.result, /\[still running after 400ms; moved to background job /);
  assert.equal(promoted.ok, true);
  assert.equal(promoted.backgrounded, true);
  assert.equal(promoted.timedOut, true);
  assert.match(promoted.jobId, new RegExp(`^${SHELL}-[0-9a-f]{16}$`));
  assert.match(promoted.output, /\[still running after 400ms; moved to background job /);
  assert.match(promoted.output, new RegExp(escapeRegExp(promoted.jobId)));

  assert.ok(await waitFor(() => readPid(join(rig.workspace, 'child.pid')) && readPid(join(rig.workspace, 'grandchild.pid'))));
  const childPid = readPid(join(rig.workspace, 'child.pid'));
  const grandchildPid = readPid(join(rig.workspace, 'grandchild.pid'));
  assert.ok(childPid && grandchildPid);
  const killed = await callJob(rig, chatId, 'job_kill', { job_id: promoted.jobId, reason: 'test cleanup' });
  assert.equal(killed.ok, true);
  assert.equal(killed.outcome, 'cancellation-requested');
  assert.equal(await waitDead(childPid), true, 'job_kill kills the shell child');
  assert.equal(await waitDead(grandchildPid), true, 'job_kill kills the whole child tree');
  const done = await callJobOutput(rig, chatId, promoted.jobId, { wait: true, timeout_ms: 3000 });
  assert.equal(done.job.status, 'killed');
  assert.match(done.job.detail, /test cleanup/);
  const list = await callJob(rig, chatId, 'job_list', {});
  assert.ok(list.jobs.some(job => job.id === promoted.jobId && job.status === 'killed'));
});

test('own jobs: Manual asks to approve job_kill and Plan refuses it', async t => {
  const rig = makeRig(t);
  writeFileSync(join(rig.workspace, 'bg-wait.cjs'), WAIT_TREE);
  writeFileSync(join(rig.workspace, 'bg-child.cjs'), CHILD_TREE);
  const chatId = 'chat-gate';
  rig.queue.push({ tool: SHELL, args: { command: 'node bg-wait.cjs', description: 'Start', run_in_background: true } });
  rig.queue.push({ content: 'Started.' });
  const started = await rig.turn(chatId, { mode: 'bypass' });
  const jobId = lastToolResult(rig).jobId;
  assert.ok(await waitFor(() => readPid(join(rig.workspace, 'child.pid')) && readPid(join(rig.workspace, 'grandchild.pid'))));
  const childPid = readPid(join(rig.workspace, 'child.pid'));
  const grandchildPid = readPid(join(rig.workspace, 'grandchild.pid'));
  assert.ok(childPid && grandchildPid);

  rig.queue.push({ tool: 'job_kill', args: { job_id: jobId } });
  rig.queue.push({ content: 'Refused.' });
  const planTurn = await rig.turn(chatId, { mode: 'plan' });
  const planCard = rig.lastTool(planTurn.frames, 'job_kill');
  assert.equal(planCard.state, 'denied');
  assert.match(planCard.result, /Plan mode/);
  assert.equal(pidAlive(childPid), true, 'Plan refused job_kill without stopping the job');

  rig.queue.push({ tool: 'job_kill', args: { job_id: jobId, reason: 'stop it' } });
  const manualRun = rig.turn(chatId, { mode: 'manual' });
  assert.ok(await waitFor(() => rig.runtime.pendingFor(chatId).some(item => item.callId)));
  const pending = rig.runtime.pendingFor(chatId).find(item => item.tool === 'job_kill');
  assert.ok(pending);
  assert.equal(pending.reason, 'Stop a background task');
  const manualFrames = rig.frames;
  assert.ok(manualFrames.some(frame => frame.type === 'agent-tool' && frame.tool.name === 'job_kill' && frame.tool.state === 'proposed'));
  rig.queue.push({ content: 'Stopped.' });
  assert.deepEqual(await rig.runtime.approve({ chatId, callId: pending.callId, decision: 'approve' }), { ok: true });
  const manualResult = await manualRun;
  const manualCard = rig.lastTool(manualResult.frames, 'job_kill');
  assert.equal(manualCard.state, 'done');
  assert.match(manualCard.result, /requested cancellation/);
  assert.equal(await waitDead(childPid), true);
  assert.equal(await waitDead(grandchildPid), true);
  const done = await callJobOutput(rig, chatId, jobId, { wait: true, timeout_ms: 3000 });
  assert.equal(done.job.status, 'killed');
  assert.match(done.job.detail, /stop it/);
});

test('own jobs: a completion notice wakes the active turn with the output', async t => {
  let runtimeRef = null;
  const rig = makeRig(t, {
    queue: [
      { tool: SHELL, args: { command: 'node bg-quick.cjs', description: 'Quick job', run_in_background: true } },
      { content: 'First answer.', delay: 0 },
      { content: 'Noted the job.' },
    ],
  });
  runtimeRef = rig.runtime;
  writeFileSync(join(rig.workspace, 'bg-quick.cjs'), QUICK);
  // Replace the immediate second step with one that waits for the quick job to settle.
  const original = rig.queue[1];
  rig.queue[1] = async queue => {
    await waitFor(() => runtimeRef.jobs.list('chat-notice').some(job => job.status === 'completed'));
    return original;
  };
  const out = await rig.turn('chat-notice');
  assert.equal(out.result.error, undefined);
  assert.equal(rig.requests.length, 3, 'the notice adds a model step to the active turn');
  const toolMessage = rig.requests[1].messages.find(message => message.role === 'tool');
  const started = JSON.parse(toolMessage.content);
  assert.match(started.output, /^started background job /);
  const noticeRaw = rig.requests[2].messages.map(message => String(message.content ?? '')).join('\n');
  assert.match(noticeRaw, new RegExp(`background job ${escapeRegExp(started.jobId)} \\(${SHELL}: node bg-quick\\.cjs\\) finished \\[status: completed, exit code: 0\\]\\. Output:\\nquick-out`));
  assert.match(out.frames.filter(frame => frame.type === 'delta').map(frame => frame.text).join(''), /Noted the job\./);
});

test('own jobs: Stop, forget, resetSession and close kill every child process and leave no running job', async t => {
  const rig = makeRig(t);
  writeFileSync(join(rig.workspace, 'bg-wait.cjs'), WAIT_TREE);
  writeFileSync(join(rig.workspace, 'bg-child.cjs'), CHILD_TREE);
  const startOwned = async (chatId, suffix) => {
    rig.queue.push({ tool: SHELL, args: { command: 'node bg-wait.cjs', description: 'Start tree', run_in_background: true } });
    rig.queue.push({ content: 'Started.' });
    const started = await rig.turn(chatId);
    assert.equal(started.result.error, undefined);
    const jobId = lastToolResult(rig).jobId;
    const childPid = await waitPid(join(rig.workspace, 'child.pid'));
    const grandchildPid = await waitPid(join(rig.workspace, 'grandchild.pid'));
    assert.ok(childPid && grandchildPid, `${suffix}: child tree started`);
    return { jobId, childPid, grandchildPid };
  };
  const waitPid = async path => {
    let pid = null;
    await waitFor(() => { pid = readPid(path); return !!pid; });
    return pid;
  };
  const resetFiles = () => {
    for (const name of ['child.pid', 'grandchild.pid']) { try { rmSync(join(rig.workspace, name)); } catch { /* not there */ } }
  };

  // Stop with no active turn still stops the chat's jobs.
  const stopped = await startOwned('chat-stop-idle', 'stop');
  const stopResult = await rig.runtime.stop('chat-stop-idle');
  assert.equal(stopResult.stopped, false);
  assert.equal(stopResult.jobsStopped, 1);
  assert.equal(await waitDead(stopped.childPid), true, 'Stop kills the shell child');
  assert.equal(await waitDead(stopped.grandchildPid), true, 'Stop kills the grandchild');
  assert.equal(rig.runtime.jobs.list('chat-stop-idle').find(job => job.id === stopped.jobId)?.status, 'killed');
  resetFiles();

  // forget stops the job and removes its record.
  const forgotten = await startOwned('chat-forget', 'forget');
  assert.equal(rig.runtime.forget('chat-forget'), true);
  assert.equal(await waitDead(forgotten.childPid), true, 'forget kills the shell child');
  assert.equal(await waitDead(forgotten.grandchildPid), true, 'forget kills the grandchild');
  assert.deepEqual(rig.runtime.jobs.list('chat-forget'), []);
  resetFiles();

  // resetSession stops the job and removes its record.
  const reset = await startOwned('chat-reset', 'reset');
  rig.runtime.resetSession('chat-reset');
  assert.equal(await waitDead(reset.childPid), true, 'resetSession kills the shell child');
  assert.equal(await waitDead(reset.grandchildPid), true, 'resetSession kills the grandchild');
  assert.deepEqual(rig.runtime.jobs.list('chat-reset'), []);
  resetFiles();

  // close stops the job and removes its record.
  const closed = await startOwned('chat-close', 'close');
  await rig.runtime.close();
  assert.equal(await waitDead(closed.childPid), true, 'close kills the shell child');
  assert.equal(await waitDead(closed.grandchildPid), true, 'close kills the grandchild');
  assert.deepEqual(rig.runtime.jobs.list('chat-close'), []);
});
