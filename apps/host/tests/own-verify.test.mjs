/**
 * P6.2: opt-in project verification after edits on the own runtime.
 *
 * Pure tests cover package.json check discovery, failure-line extraction, real fail/pass exit
 * codes and the changed-file/diff summary. Runtime tests prove a failing check is returned to
 * the model after an edit and the next edit is checked again; a pass is reported only after a
 * real exit code 0; Manual still asks before the check runs; and the switch off runs nothing.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  createOwnRuntime, MAX_VERIFIED_ANSWER_RETRIES, VERIFIED_ANSWER_CUT_TEXT, VERIFIED_ANSWER_FALLBACK_TEXT,
  VERIFIED_ANSWER_PROMPT, VERIFIED_ANSWER_RETRY_TEXT,
} from '../server/agent/own-loop.mjs';
import { baseSystemPrompt, CHECKS_AFTER_EDIT_PROMPT, systemPrompt } from '../server/agent/own-prompt.mjs';
import { simulateNodeNetworkGate } from './helpers/node-network-gate.mjs';

simulateNodeNetworkGate();
import {
  discoverProjectCheck, extractFailureLines, failingSourceLine, nextFailingSourceHint, runProjectVerification, summarizeDiff,
} from '../server/agent/own-verify.mjs';
import {
  buildVerifyStopNudge, classifyVerificationCommand, createVerificationState, hasFreshPass,
  invalidateVerification, isCodePath, noteCodeEditPaths, noteDirectVerification, noteVerificationCommand,
} from '../server/agent/own-verification-evidence.mjs';
import { kernelUvToolchain, kernelPoetryToolchain } from '../server/agent/own-sandbox.mjs';
import { listHelperDiffs } from '../server/agent/own-worktrees.mjs';

const LOCAL = [{ id: 'local-1', label: 'Scripted', modelId: 'scripted-model', baseUrl: 'http://127.0.0.1:9/v1', key: '', context: 32768 }];
const tempDir = (t, prefix = 'nostroma-own-verify-') => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch { /* best effort */ } });
  return dir;
};
const writeFiles = (root, files) => {
  for (const [rel, content] of Object.entries(files)) {
    const full = join(root, ...rel.split('/'));
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
};
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const waitFor = async (check, ms = 6000) => {
  const until = Date.now() + ms;
  while (!check()) {
    if (Date.now() > until) throw new Error('condition was not met in time');
    await sleep(10);
  }
};
const checkProject = (root, files) => {
  writeFiles(root, {
    'package.json': JSON.stringify({ name: 'verify-fixture', private: true, type: 'module', scripts: { test: 'node test/check.mjs' } }, null, 2),
    'src/value.js': 'export const value = 1;\n',
    'test/check.mjs': [
      "import assert from 'node:assert/strict';",
      "import { value } from '../src/value.js';",
      "assert.equal(value, 2, 'value must be 2');",
      "console.log('check passed');",
      '',
    ].join('\n'),
    ...files,
  });
};

test('own verify: package.json check and test scripts are discovered in order, with no file giving no checks', t => {
  const dir = tempDir(t);
  writeFiles(dir, { 'package.json': JSON.stringify({ scripts: { lint: 'echo lint', test: 'node test.mjs', check: 'node check.mjs' } }) });
  const both = discoverProjectCheck(dir);
  assert.equal(both.found, true);
  assert.deepEqual(both.checks.map(check => [check.name, check.command, check.script]), [
    ['check', 'npm run --silent check', 'node check.mjs'],
    ['test', 'npm run --silent test', 'node test.mjs'],
  ]);

  writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { test: 'node same.mjs', check: 'node same.mjs' } }));
  assert.deepEqual(discoverProjectCheck(dir).checks.map(check => check.name), ['check'], 'an identical check/test script runs once');

  writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { test: 'node only-test.mjs' } }));
  assert.deepEqual(discoverProjectCheck(dir).checks.map(check => check.name), ['test']);

  writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { lint: 'echo lint' } }));
  const fallback = discoverProjectCheck(dir);
  assert.equal(fallback.found, true, 'a lint script is a safe fallback when check/test are absent');
  assert.deepEqual(fallback.checks.map(check => [check.name, check.command, check.script]), [
    ['lint', 'npm run --silent lint', 'echo lint'],
  ]);

  writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { build: 'echo build' } }));
  const none = discoverProjectCheck(dir);
  assert.equal(none.found, false);
  assert.match(none.reason, /no check or test script/);

  writeFileSync(join(dir, 'package.json'), '{ broken');
  assert.match(discoverProjectCheck(dir).reason, /not valid JSON/);

  const empty = tempDir(t, 'nostroma-own-verify-empty-');
  assert.match(discoverProjectCheck(empty).reason, /No package\.json/);
  assert.match(discoverProjectCheck('').reason, /no folder/);
});

test('own verify: failure lines keep error context, strip colours, and stay bounded', () => {
  const output = [
    '\u001b[32mstarting check\u001b[0m',
    'noise line one',
    'AssertionError [ERR_ASSERTION]: value must be 2',
    'actual: 1',
    'expected: 2',
    '    at file:///tmp/test.mjs:4:8',
    'noise line two',
    '',
  ].join('\r\n');
  const lines = extractFailureLines(output);
  assert.ok(lines.some(line => /AssertionError/.test(line)));
  assert.ok(lines.some(line => /actual: 1/.test(line)));
  assert.ok(lines.some(line => /expected: 2/.test(line)));
  assert.equal(lines.some(line => line.includes('\u001b')), false);
  assert.equal(lines.some(line => line === ''), false);

  const many = extractFailureLines(Array.from({ length: 100 }, (_, i) => `error ${i} ${'x'.repeat(20)}`).join('\n'));
  assert.equal(many.length, 20);
  assert.ok(many.join('\n').length <= 2_000);
  const wide = extractFailureLines(Array.from({ length: 100 }, (_, i) => `error ${i} ${'x'.repeat(200)}`).join('\n'));
  assert.ok(wide.length <= 20 && wide.length > 0);
  assert.ok(wide.join('\n').length <= 2_000);

  const noKeywords = extractFailureLines('first line\nsecond line\nthird line');
  assert.deepEqual(noKeywords, ['first line', 'second line', 'third line']);
  assert.deepEqual(extractFailureLines(''), []);
});

test('own verify: the failing source line is read only from inside the workspace', t => {
  const workspace = tempDir(t);
  writeFiles(workspace, { 'test/a.mjs': 'const a = 1;\nassert.equal(a, 2);\n' });
  const inside = `Error: bad\n    at file://${join(workspace, 'test', 'a.mjs').replace(/\\/g, '/')}:2:8`;
  assert.deepEqual(failingSourceLine(inside, workspace), {
    path: 'test/a.mjs', line: 2, text: 'assert.equal(a, 2);',
  });
  const outside = 'Error: bad\n    at file:///tmp/other-project/test/a.mjs:2:8';
  assert.equal(failingSourceLine(outside, workspace), null);
  assert.equal(failingSourceLine(inside, ''), null);
});

test('own verify: a real failing check keeps its failure lines and a pass needs exit code 0', async t => {
  const workspace = tempDir(t, 'nostroma-own-verify-run-');
  checkProject(workspace);
  const changed = [{ path: 'src/value.js', status: 'changed', added: 1, removed: 1 }];

  const failed = await runProjectVerification({ workspace, changedFiles: changed });
  assert.equal(failed.ran, true);
  assert.equal(failed.passed, false);
  assert.equal(failed.exitCode, 1);
  assert.equal(failed.checks.length, 1);
  assert.equal(failed.checks[0].exitCode, 1);
  assert.ok(failed.failureLines.some(line => /value must be 2/.test(line)), 'the assertion line is kept');
  assert.match(failed.output, /Project check failed \(exit code 1\): npm run --silent test/);
  assert.match(failed.output, /Failure lines:/);
  assert.match(failed.output, /Failing line \(test\/check\.mjs:3\):/);
  assert.ok(failed.output.includes("assert.equal(value, 2, 'value must be 2');"), 'the failing source line is shown');
  assert.match(failed.output, /Diff summary: 1 file changed: src\/value\.js \(changed, \+1 -1\)/);
  assert.equal(failed.diff.fileCount, 1);
  assert.equal(failed.diff.added, 1);
  assert.equal(failed.diff.removed, 1);

  writeFileSync(join(workspace, 'src', 'value.js'), 'export const value = 2;\n');
  const passed = await runProjectVerification({ workspace, changedFiles: changed });
  assert.equal(passed.ran, true);
  assert.equal(passed.passed, true);
  assert.equal(passed.exitCode, 0);
  assert.equal(passed.checks[0].exitCode, 0);
  assert.deepEqual(passed.failureLines, []);
  assert.match(passed.output, /Project check passed \(exit code 0\): npm run --silent test/);
  assert.match(passed.output, /Diff summary:/);

  const liar = tempDir(t, 'nostroma-own-verify-liar-');
  writeFiles(liar, {
    'package.json': JSON.stringify({ scripts: { test: 'node -e "console.log(\'tests passed\'); process.exit(3)"' } }),
  });
  const lie = await runProjectVerification({ workspace: liar });
  assert.equal(lie.ran, true);
  assert.equal(lie.passed, false, 'printed success words do not replace a real exit code 0');
  assert.notEqual(lie.exitCode, 0);
  assert.match(lie.output, /Project check failed \(exit code [1-9]\d*\)/);

  const noChecks = tempDir(t, 'nostroma-own-verify-none-');
  writeFiles(noChecks, { 'package.json': JSON.stringify({ scripts: {} }) });
  const none = await runProjectVerification({ workspace: noChecks, changedFiles: changed });
  assert.equal(none.ran, false);
  assert.equal(none.passed, null);
  assert.equal(none.exitCode, null);
  assert.match(none.output, /no check ran/i);
  assert.equal(none.output.includes('exit code 0'), false, 'no check is never a pass');

  const controller = new AbortController();
  controller.abort();
  const cancelled = await runProjectVerification({ workspace, changedFiles: changed, signal: controller.signal });
  assert.equal(cancelled.cancelled, true);
  assert.equal(cancelled.passed, false);
  assert.equal(cancelled.exitCode, null);
});

test('own verify: the diff summary lists changed files and uses git diff --stat in a work tree', t => {
  const plain = tempDir(t, 'nostroma-own-verify-diff-');
  const summary = summarizeDiff(plain, [
    { path: 'src/a.js', status: 'changed', added: 2, removed: 1 },
    { path: 'src/b.js', status: 'created', added: 5, removed: 0 },
  ]);
  assert.equal(summary.fileCount, 2);
  assert.equal(summary.added, 7);
  assert.equal(summary.removed, 1);
  assert.match(summary.summary, /2 files changed: src\/a\.js \(changed, \+2 -1\); src\/b\.js \(created, \+5 -0\)/);
  assert.match(summarizeDiff(plain, []).summary, /No changed files/);

  const gitProbe = spawnSync('git', ['--version'], { windowsHide: true, encoding: 'utf8' });
  if (gitProbe.error || gitProbe.status !== 0) {
    t.skip('git is not available here');
    return;
  }
  const repo = tempDir(t, 'nostroma-own-verify-git-');
  spawnSync('git', ['init'], { cwd: repo, windowsHide: true });
  spawnSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repo, windowsHide: true });
  spawnSync('git', ['config', 'user.name', 'Test'], { cwd: repo, windowsHide: true });
  writeFiles(repo, { 'src/a.js': 'one\ntwo\n' });
  spawnSync('git', ['add', '.'], { cwd: repo, windowsHide: true });
  spawnSync('git', ['commit', '-m', 'base'], { cwd: repo, windowsHide: true });
  writeFileSync(join(repo, 'src', 'a.js'), 'one\nchanged\n');
  const withGit = summarizeDiff(repo, [{ path: 'src/a.js', status: 'changed', added: 1, removed: 1 }]);
  assert.match(withGit.summary, /src\/a\.js/);
  assert.ok(withGit.gitStat, 'git diff --stat is included for a work tree');
  assert.match(withGit.gitStat, /src\/a\.js/);
});

function makeRig(t, { workspace, toolsView = { off: new Set(), checksAfterEdit: true }, respond = null, localInstances = LOCAL } = {}) {
  const dataDir = tempDir(t, 'nostroma-own-verify-data-');
  const requests = [];
  const toolLists = [];
  const frames = [];
  const queue = [];
  const stream = async payload => {
    requests.push(structuredClone(payload.messages ?? []));
    toolLists.push((payload.tools ?? []).map(tool => tool.function.name));
    const step = respond
      ? await respond({
          messages: payload.messages ?? [],
          signal: payload.signal ?? null,
          isHelper: String(payload.messages?.[0]?.content ?? '').includes('You are a helper agent'),
        })
      : queue.shift();
    if (!step) {
      const content = 'Done.';
      if (typeof payload.onDelta === 'function') payload.onDelta(content);
      return { content, finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] };
    }
    if (step.tool) {
      const id = step.id ?? `call-${requests.length}`;
      const content = step.content ?? '';
      if (typeof payload.onDelta === 'function' && content && step.emitDelta !== false) payload.onDelta(content);
      if (step.emitToolDelta && typeof payload.onToolCallDelta === 'function') {
        payload.onToolCallDelta({ index: 0, id, name: step.tool, argsDelta: JSON.stringify(step.args ?? {}) });
      }
      return {
        content, finishReason: 'tool_calls', incompleteToolCalls: 0,
        toolCalls: [{ id, name: step.tool, arguments: JSON.stringify(step.args ?? {}) }],
        ...(step.usage ? { usage: step.usage } : {}),
      };
    }
    const content = step.content ?? 'Done.';
    if (typeof payload.onDelta === 'function' && content && step.emitDelta !== false) payload.onDelta(content);
    return {
      content,
      finishReason: step.finishReason ?? 'stop',
      incompleteToolCalls: step.incompleteToolCalls ?? 0,
      toolCalls: step.toolCalls ?? [],
      ...(step.usage ? { usage: step.usage } : {}),
      ...(step.markupMarkers ? { markupMarkers: step.markupMarkers } : {}),
      ...(step.runaway ? { runaway: step.runaway } : {}),
    };
  };
  const runtime = createOwnRuntime({
    dataDir, localInstances: () => localInstances, connections: () => [], stream, tools: () => toolsView,
  });
  t.after(async () => { await runtime.close().catch(() => {}); });
  const run = async ({ chatId, mode = 'bypass', workspacePath = workspace, onFrame = frame => frames.push(frame), signal = undefined } = {}) => {
    const out = [];
    const result = await runtime.runTurn({
      chatId, message: 'go', workspacePath, mode,
      ...(signal ? { signal } : {}),
      onFrame: frame => { out.push(frame); if (onFrame) onFrame(frame); },
    });
    return { result, frames: out };
  };
  return { runtime, workspace, dataDir, requests, toolLists, frames, queue, run };
}

const lastUser = messages => [...messages].reverse().find(message => message.role === 'user')?.content ?? '';
const checkCards = frames => {
  const byId = new Map();
  for (const frame of frames) {
    if (frame.type === 'agent-tool' && frame.tool?.projectCheck === true) byId.set(frame.tool.id, frame.tool);
  }
  return [...byId.values()];
};

test('own verify: a failing project check reaches the model after an edit and the next edit passes with exit code 0', async t => {
  const workspace = tempDir(t, 'nostroma-own-verify-turn-');
  checkProject(workspace);
  const rig = makeRig(t, { workspace });
  rig.queue.push(
    { tool: 'read', args: { file_path: 'src/value.js' } },
    { tool: 'edit', args: { file_path: 'src/value.js', old_string: 'value = 1', new_string: 'value = 3' } },
    { tool: 'edit', args: { file_path: 'src/value.js', old_string: 'value = 3', new_string: 'value = 2' } },
    { content: 'Fixed and verified.' },
  );
  const { result, frames } = await rig.run({
    chatId: 'chat-verify', onFrame: frame => rig.frames.push(frame),
  });
  assert.equal(result.error, undefined);
  assert.equal(readFileSync(join(workspace, 'src', 'value.js'), 'utf8'), 'export const value = 2;\n');
  assert.ok(rig.requests[0][0].content.includes(CHECKS_AFTER_EDIT_PROMPT), 'the opt-in prompt line is sent');
  assert.equal(rig.requests.length, 4, 'model replies: edit, fix, fix, final answer');
  const failedMessage = lastUser(rig.requests[2]);
  assert.match(failedMessage, /Project verification after your edit:/);
  assert.match(failedMessage, /Project check failed \(exit code 1\): npm run --silent test/);
  assert.match(failedMessage, /Failure lines:/);
  assert.match(failedMessage, /value must be 2/);
  assert.match(failedMessage, /Diff summary: 1 file changed: src\/value\.js/);
  assert.match(failedMessage, /Never say a check passed unless the result shows exit code 0/);
  const passedMessage = lastUser(rig.requests[3]);
  assert.match(passedMessage, /Project check passed \(exit code 0\): npm run --silent test/);
  assert.match(passedMessage, /Diff summary:/);
  assert.ok(passedMessage.includes(VERIFIED_ANSWER_PROMPT), 'the passing check asks for the final answer only');
  assert.deepEqual(rig.toolLists[3], [], 'after a passing check the next round offers no tools');

  const cards = checkCards(frames);
  assert.equal(cards.length, 2, 'one automatic check per successful edit round');
  assert.equal(cards[0].state, 'done');
  assert.equal(cards[0].projectCheckRan, true);
  assert.equal(cards[0].projectCheckPassed, false);
  assert.equal(cards[0].projectCheckExitCode, 1);
  assert.match(cards[0].result, /Project check failed \(exit code 1\)/);
  assert.equal(cards[1].state, 'done');
  assert.equal(cards[1].projectCheckRan, true);
  assert.equal(cards[1].projectCheckPassed, true);
  assert.equal(cards[1].projectCheckExitCode, 0);
  assert.match(cards[1].result, /Project check passed \(exit code 0\)/);
  assert.ok(frames.some(frame => frame.type === 'done'));
  assert.equal(frames.filter(frame => frame.type === 'done').length, 1);
});

test('own verify: after a passing check the model cannot edit again or repeat calls and the turn closes', async t => {
  const workspace = tempDir(t, 'nostroma-own-verify-close-');
  checkProject(workspace);
  const rig = makeRig(t, { workspace });
  const attempts = 1 + MAX_VERIFIED_ANSWER_RETRIES;
  rig.queue.push(
    { tool: 'read', args: { file_path: 'src/value.js' } },
    { tool: 'edit', args: { file_path: 'src/value.js', old_string: 'value = 1', new_string: 'value = 2' } },
  );
  // The model tries to edit again after the check passed: every tool-free answer round must ignore it.
  for (let i = 0; i < attempts; i += 1) {
    rig.queue.push({ tool: 'edit', args: { file_path: 'src/value.js', old_string: 'value = 2', new_string: 'value = 3' } });
  }
  const { result, frames } = await rig.run({ chatId: 'chat-verify-close' });
  assert.equal(result.error, undefined);
  assert.equal(rig.requests.length, 2 + attempts, 'read, edit, then the tool-free answer attempts');
  assert.equal(rig.toolLists.slice(2).length, attempts);
  assert.equal(rig.toolLists.slice(2).every(tools => tools.length === 0), true, 'every answer attempt offers no tools');
  assert.equal(lastUser(rig.requests[2]).includes(VERIFIED_ANSWER_PROMPT), true, 'the first answer round asks for the result');
  assert.equal(rig.requests.slice(3).every(messages => lastUser(messages) === VERIFIED_ANSWER_RETRY_TEXT), true, 'retries ask for plain text only');
  assert.equal(readFileSync(join(workspace, 'src', 'value.js'), 'utf8'), 'export const value = 2;\n', 'no retried edit ran');
  const edits = frames.filter(frame => frame.type === 'agent-tool' && frame.tool.name === 'edit' && frame.tool.state === 'done');
  assert.equal(edits.length, 1, 'only the first edit ran');
  const notes = frames.filter(frame => frame.type === 'delta' && frame.own).map(frame => frame.text).join('');
  assert.ok(notes.includes(VERIFIED_ANSWER_FALLBACK_TEXT), 'a clear notice closes an answer that never came');
  assert.equal(frames.filter(frame => frame.type === 'done').length, 1, 'the turn closes once');
});

test('own verify: a cut-off verified answer is retried without tools and then closes with the text', async t => {
  const workspace = tempDir(t, 'nostroma-own-verify-cut-');
  checkProject(workspace);
  const rig = makeRig(t, { workspace });
  rig.queue.push(
    { tool: 'read', args: { file_path: 'src/value.js' } },
    { tool: 'edit', args: { file_path: 'src/value.js', old_string: 'value = 1', new_string: 'value = 2' } },
    { content: 'Partial summary', finishReason: 'length' },
    { content: 'Fixed value to 2 and the check passed.' },
  );
  const { result, frames } = await rig.run({ chatId: 'chat-verify-cut' });
  assert.equal(result.error, undefined);
  assert.equal(rig.requests.length, 4);
  assert.deepEqual(rig.toolLists.slice(2), [[], []], 'the retry stays tool-free');
  assert.equal(lastUser(rig.requests[3]), VERIFIED_ANSWER_CUT_TEXT);
  assert.equal(rig.requests[3].some(message => message.role === 'assistant' && message.content === 'Partial summary'), true);
  assert.equal(frames.filter(frame => frame.type === 'delta' && frame.noteReason === 'cut').length, 1);
  assert.match(frames.filter(frame => frame.type === 'delta' && !frame.own).map(frame => frame.text).join(''), /Fixed value to 2 and the check passed\./);
  assert.equal(readFileSync(join(workspace, 'src', 'value.js'), 'utf8'), 'export const value = 2;\n');
  assert.equal(frames.filter(frame => frame.type === 'done').length, 1);
});

test('own verify: an empty or markup-only verified answer is retried without tools', async t => {
  const workspace = tempDir(t, 'nostroma-own-verify-empty-');
  checkProject(workspace);
  const rig = makeRig(t, { workspace });
  rig.queue.push(
    { tool: 'read', args: { file_path: 'src/value.js' } },
    { tool: 'edit', args: { file_path: 'src/value.js', old_string: 'value = 1', new_string: 'value = 2' } },
    { content: '' },
    { content: 'Draft with raw tool tags', markupMarkers: 2 },
    { content: 'Fixed value to 2 and the check passed.' },
  );
  const { result, frames } = await rig.run({ chatId: 'chat-verify-empty' });
  assert.equal(result.error, undefined);
  assert.equal(rig.requests.length, 5);
  assert.deepEqual(rig.toolLists.slice(2), [[], [], []], 'every answer attempt stays tool-free');
  assert.equal(lastUser(rig.requests[3]), VERIFIED_ANSWER_RETRY_TEXT);
  assert.equal(lastUser(rig.requests[4]), VERIFIED_ANSWER_RETRY_TEXT);
  assert.match(frames.filter(frame => frame.type === 'delta' && !frame.own).map(frame => frame.text).join(''), /Fixed value to 2 and the check passed\./);
  assert.equal(readFileSync(join(workspace, 'src', 'value.js'), 'utf8'), 'export const value = 2;\n');
  const edits = frames.filter(frame => frame.type === 'agent-tool' && frame.tool.name === 'edit' && frame.tool.state === 'done');
  assert.equal(edits.length, 1);
  assert.equal(frames.filter(frame => frame.type === 'done').length, 1);
});

test('own verify: verified length cuts stop after the retry cap with a clear notice', async t => {
  const workspace = tempDir(t, 'nostroma-own-verify-cut-cap-');
  checkProject(workspace);
  const rig = makeRig(t, { workspace });
  const attempts = 1 + MAX_VERIFIED_ANSWER_RETRIES;
  rig.queue.push(
    { tool: 'read', args: { file_path: 'src/value.js' } },
    { tool: 'edit', args: { file_path: 'src/value.js', old_string: 'value = 1', new_string: 'value = 2' } },
  );
  for (let i = 0; i < attempts; i += 1) rig.queue.push({ content: 'Partial summary', finishReason: 'length' });
  const { result, frames } = await rig.run({ chatId: 'chat-verify-cut-cap' });
  assert.equal(result.error, undefined);
  assert.equal(result.finishReason, 'length');
  assert.equal(rig.requests.length, 2 + attempts);
  assert.equal(rig.toolLists.slice(2).every(tools => tools.length === 0), true);
  assert.equal(rig.requests.slice(3).every(messages => lastUser(messages) === VERIFIED_ANSWER_CUT_TEXT), true);
  const cutNotes = frames.filter(frame => frame.type === 'delta' && frame.noteReason === 'cut');
  assert.equal(cutNotes.length, attempts);
  assert.match(cutNotes.at(-1).text, /Say “continue” to go on/);
  assert.equal(readFileSync(join(workspace, 'src', 'value.js'), 'utf8'), 'export const value = 2;\n');
  const edits = frames.filter(frame => frame.type === 'agent-tool' && frame.tool.name === 'edit' && frame.tool.state === 'done');
  assert.equal(edits.length, 1);
  const done = frames.filter(frame => frame.type === 'done');
  assert.equal(done.length, 1);
  assert.equal(done[0].finishReason, 'length');
});

test('own verify: switch off runs no check after an edit and adds no prompt line', async t => {
  const workspace = tempDir(t, 'nostroma-own-verify-off-');
  checkProject(workspace);
  const rig = makeRig(t, { workspace, toolsView: { off: new Set(), checksAfterEdit: false } });
  rig.queue.push(
    { tool: 'read', args: { file_path: 'src/value.js' } },
    { tool: 'edit', args: { file_path: 'src/value.js', old_string: 'value = 1', new_string: 'value = 2' } },
    { content: 'Fixed.' },
  );
  const { result, frames } = await rig.run({ chatId: 'chat-verify-off' });
  assert.equal(result.error, undefined);
  assert.equal(rig.requests.length, 3, 'no extra model round for a check');
  assert.equal(rig.requests[0][0].content.includes(CHECKS_AFTER_EDIT_PROMPT), false);
  assert.equal(rig.requests.every(messages => !lastUser(messages).includes('Project verification')), true);
  assert.deepEqual(checkCards(frames), []);
  assert.equal(readFileSync(join(workspace, 'src', 'value.js'), 'utf8'), 'export const value = 2;\n');
});

test('own verify: Manual still asks before the automatic check, and a denial reports no exit code', async t => {
  const workspace = tempDir(t, 'nostroma-own-verify-manual-');
  const marker = join(workspace, 'check-ran.txt');
  checkProject(workspace, {
    'test/check.mjs': [
      "import { writeFileSync } from 'node:fs';",
      "writeFileSync('check-ran.txt', 'ran');",
      "import assert from 'node:assert/strict';",
      "import { value } from '../src/value.js';",
      "assert.equal(value, 2, 'value must be 2');",
      '',
    ].join('\n'),
  });
  const rig = makeRig(t, { workspace });
  rig.queue.push(
    { tool: 'read', args: { file_path: 'src/value.js' } },
    { tool: 'edit', args: { file_path: 'src/value.js', old_string: 'value = 1', new_string: 'value = 3' } },
    { content: 'I could not run the check.' },
  );
  const frames = [];
  const running = rig.runtime.runTurn({
    chatId: 'chat-verify-manual', message: 'go', workspacePath: workspace, mode: 'manual',
    onFrame: frame => frames.push(frame),
  });
  await waitFor(() => rig.runtime.pendingFor('chat-verify-manual').some(item => item.callId === 'call-2'));
  const editPending = rig.runtime.pendingFor('chat-verify-manual').find(item => item.callId === 'call-2');
  assert.equal(editPending.tool, 'edit');
  await rig.runtime.approve({ chatId: 'chat-verify-manual', callId: editPending.callId, decision: 'approve' });
  await waitFor(() => rig.runtime.pendingFor('chat-verify-manual').some(item => ['pwsh', 'bash'].includes(item.tool)));
  const checkPending = rig.runtime.pendingFor('chat-verify-manual').find(item => ['pwsh', 'bash'].includes(item.tool));
  assert.match(checkPending.reason, /project checks after an edit/i);
  assert.equal(existsSync(marker), false, 'the check has not run before the answer');
  await rig.runtime.approve({ chatId: 'chat-verify-manual', callId: checkPending.callId, decision: 'deny' });
  const result = await running;
  assert.equal(result.error, undefined);
  assert.equal(existsSync(marker), false, 'a denied check runs nothing');
  const cards = checkCards(frames);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].state, 'denied');
  assert.match(cards[0].result, /Denied/);
  const deniedMessage = lastUser(rig.requests.at(-1));
  assert.match(deniedMessage, /project check was denied, so nothing ran/i);
  assert.match(deniedMessage, /No exit code is available; do not claim a check passed/i);
  assert.equal(deniedMessage.includes('Project check passed (exit code 0)'), false);
});

test('own verify: Project checks on with no defined script reports that no check ran', async t => {
  const workspace = tempDir(t, 'nostroma-own-verify-no-script-');
  writeFiles(workspace, { 'package.json': JSON.stringify({ name: 'no-checks', scripts: {} }) });
  const rig = makeRig(t, { workspace });
  rig.queue.push(
    { tool: 'write', args: { file_path: 'src/code.js', content: 'export const code = 1;\n' } },
    { content: 'Done.' },
  );
  const { result, frames } = await rig.run({ chatId: 'chat-verify-no-script' });
  assert.equal(result.error, undefined);
  assert.deepEqual(checkCards(frames), []);
  assert.equal(rig.requests.length, 2);
  assert.match(lastUser(rig.requests[1]), /Project checks are on, but no check ran: package\.json defines no check or test script/);
  assert.match(lastUser(rig.requests[1]), /do not claim a check passed/i);
});

test('own verify: lockfiles pick pnpm, yarn or bun and typecheck is a fallback', t => {
  const make = files => {
    const dir = tempDir(t);
    writeFiles(dir, {
      'package.json': JSON.stringify({ scripts: { typecheck: 'tsc --noEmit', test: 'node test.mjs' } }),
      ...files,
    });
    return dir;
  };
  assert.deepEqual(discoverProjectCheck(make({ 'pnpm-lock.yaml': 'lockfileVersion: 9\n' })).checks.map(c => c.command), ['pnpm run --silent test']);
  assert.deepEqual(discoverProjectCheck(make({ 'yarn.lock': '# yarn\n' })).checks.map(c => c.command), ['yarn run --silent test']);
  assert.deepEqual(discoverProjectCheck(make({ 'bun.lock': '{}\n' })).checks.map(c => c.command), ['bun run test']);
  const fallbackDir = tempDir(t);
  writeFiles(fallbackDir, { 'package.json': JSON.stringify({ scripts: { typecheck: 'tsc --noEmit' } }) });
  assert.deepEqual(discoverProjectCheck(fallbackDir).checks.map(check => [check.name, check.command]), [
    ['typecheck', 'npm run --silent typecheck'],
  ]);
});

test('own verify: Go, Rust, Python pytest and Make recipes are discovered', async t => {
  const go = tempDir(t);
  writeFiles(go, { 'go.mod': 'module example.com/demo\n', 'main.go': 'package main\n' });
  assert.deepEqual(discoverProjectCheck(go).checks.map(check => check.command), ['go test ./...']);

  const rust = tempDir(t);
  writeFiles(rust, { 'Cargo.toml': '[package]\nname = "demo"\n' });
  assert.deepEqual(discoverProjectCheck(rust).checks.map(check => check.command), ['cargo test']);

  const python = tempDir(t);
  writeFiles(python, { 'pyproject.toml': '[tool.pytest.ini_options]\ntestpaths = ["tests"]\n', 'tests/test_ok.py': 'def test_ok():\n    assert True\n' });
  const py = discoverProjectCheck(python);
  assert.equal(py.found, true);
  assert.match(py.checks[0].command, /-m pytest$/);
  assert.equal(py.checks[0].script, py.checks[0].command, 'the executed script matches the advertised command');

  const uv = tempDir(t);
  writeFiles(uv, { 'pyproject.toml': '[tool.pytest.ini_options]\n', 'uv.lock': 'version = 1\n', 'tests/test_ok.py': 'def test_ok():\n    assert True\n' });
  const uvCheck = discoverProjectCheck(uv).checks[0];
  assert.deepEqual([uvCheck.script, uvCheck.command], ['uv run pytest', 'uv run pytest']);
  const uvRun = await runProjectVerification({ workspace: uv });
  assert.equal(uvRun.checks[0].command, 'uv run pytest');
  if (kernelUvToolchain().ok) {
    assert.notEqual(uvRun.checks[0].error, 'sandbox_unsupported', 'uv runner runs in the kernel sandbox when a Linux uv toolchain exists');
    assert.equal(uvRun.checks[0].sandboxed, true);
  } else {
    assert.equal(uvRun.checks[0].error, 'sandbox_unsupported', 'uv runner fails closed instead of running bare pytest');
  }

  const poetry = tempDir(t);
  writeFiles(poetry, { 'pyproject.toml': '[tool.pytest.ini_options]\n', 'poetry.lock': '', 'tests/test_ok.py': 'def test_ok():\n    assert True\n' });
  const poetryCheck = discoverProjectCheck(poetry).checks[0];
  assert.deepEqual([poetryCheck.script, poetryCheck.command], ['poetry run pytest', 'poetry run pytest']);
  const poetryRun = await runProjectVerification({ workspace: poetry });
  if (kernelPoetryToolchain().ok) {
    assert.notEqual(poetryRun.checks[0].error, 'sandbox_unsupported', 'poetry runner runs in the kernel sandbox when a Linux poetry toolchain exists');
    assert.equal(poetryRun.checks[0].sandboxed, true);
  } else {
    assert.equal(poetryRun.checks[0].error, 'sandbox_unsupported', 'poetry runner fails closed instead of running bare pytest');
  }

  const make = tempDir(t);
  writeFiles(make, { Makefile: 'check:\n\techo ok\ntest:\n\techo ok\n' });
  assert.deepEqual(discoverProjectCheck(make).checks.map(check => check.command), ['make test']);
  writeFiles(make, { Makefile: 'check:\n\techo ok\n' });
  assert.deepEqual(discoverProjectCheck(make).checks.map(check => check.command), ['make check']);
});

test('own verify: evidence accepts canonical passing runs only and goes stale after a code edit', () => {
  assert.deepEqual(classifyVerificationCommand('npm run --silent test'), { canonical: 'npm test', kind: 'test' });
  assert.deepEqual(classifyVerificationCommand('pnpm run check'), { canonical: 'pnpm run check', kind: 'check' });
  assert.deepEqual(classifyVerificationCommand('bun test'), { canonical: 'bun test', kind: 'test' });
  assert.deepEqual(classifyVerificationCommand('yarn lint'), { canonical: 'yarn run lint', kind: 'lint' });
  assert.deepEqual(classifyVerificationCommand('pytest -q'), { canonical: 'pytest', kind: 'test' });
  assert.deepEqual(classifyVerificationCommand('python -m pytest'), { canonical: 'pytest', kind: 'test' });
  assert.deepEqual(classifyVerificationCommand('go test ./...'), { canonical: 'go test', kind: 'test' });
  assert.deepEqual(classifyVerificationCommand('cargo test'), { canonical: 'cargo test', kind: 'test' });
  assert.deepEqual(classifyVerificationCommand('make check'), { canonical: 'make check', kind: 'check' });
  assert.deepEqual(classifyVerificationCommand('tsc --noEmit'), { canonical: 'tsc --noEmit', kind: 'typecheck' });
  for (const masked of [
    'npm test | tail -n 1', 'npm test || true', 'npm test && echo ok', 'npm test; echo done',
    'npm test > out.txt', 'npm test 2>&1', 'bash -lc "npm test"', 'echo npm test', 'npm test; exit 0',
    'npm test -- --help', 'npm test -- --passWithNoTests', 'npm run test -- --watch',
    'npx jest --passWithNoTests', 'eslint . --help', 'node --test --test-name-pattern none',
    'pytest -k nothing', 'npm test --version',
  ]) assert.equal(classifyVerificationCommand(masked), null, masked);
  assert.deepEqual(classifyVerificationCommand('npx jest --runInBand'), { canonical: 'jest', kind: 'test' });

  const state = createVerificationState();
  assert.equal(hasFreshPass(state), false);
  assert.equal(noteCodeEditPaths(state, ['src/a.js']), true);
  assert.equal(state.revision, 1);
  noteVerificationCommand(state, 'npm test', 0);
  assert.equal(hasFreshPass(state), true);
  assert.equal(noteCodeEditPaths(state, ['README.md', 'docs/guide.md']), false);
  assert.equal(state.revision, 1);
  assert.equal(hasFreshPass(state), true, 'documentation edits do not invalidate a check');
  assert.equal(noteCodeEditPaths(state, ['src/a.js']), true);
  assert.equal(hasFreshPass(state), false, 'an edit after the pass makes the evidence stale');
  assert.equal(noteVerificationCommand(state, 'npm test | tail -n 1', 0), null);
  assert.equal(hasFreshPass(state), false);
  noteDirectVerification(state, 'npm run --silent test', true, 0);
  assert.equal(hasFreshPass(state), true);
  noteDirectVerification(state, 'npm run --silent test', true, null);
  assert.equal(hasFreshPass(state), false, 'a pass needs a real exit code 0');
  noteDirectVerification(state, 'npm run --silent test', true, 0);
  assert.equal(hasFreshPass(state), true);
  noteVerificationCommand(state, 'npm test', 1);
  assert.equal(hasFreshPass(state), false, 'a failing run invalidates the fresh pass');
  noteVerificationCommand(state, 'npm test', 0);
  assert.equal(hasFreshPass(state), true);
  invalidateVerification(state);
  assert.equal(hasFreshPass(state), false, 'a pass dropped for a running job must be run again');
  noteVerificationCommand(state, 'npm test', 0);
  assert.equal(hasFreshPass(state), true);
  assert.equal(isCodePath('src/a.js'), true);
  assert.equal(isCodePath('README.md'), false);
  assert.equal(isCodePath('assets/logo.png'), false);
  const nudge = buildVerifyStopNudge({ changedPaths: ['src/a.js', 'README.md'], commands: ['npm run --silent test'] });
  assert.match(nudge, /src\/a\.js/);
  assert.equal(nudge.includes('README.md'), false);
  assert.match(nudge, /npm run --silent test/);
  assert.match(nudge, /Never claim a check passed/);
});

test('own verify: the stop gate nudges at most twice and then closes blocked, not verified', async t => {
  const workspace = tempDir(t, 'nostroma-own-verify-stop-');
  checkProject(workspace);
  const rig = makeRig(t, { workspace });
  rig.queue.push(
    { tool: 'read', args: { file_path: 'src/value.js' } },
    { tool: 'edit', args: { file_path: 'src/value.js', old_string: 'value = 1', new_string: 'value = 3' } },
    { content: 'Done.' },
    { content: 'Still done.' },
    { content: 'Really done.' },
  );
  const { result, frames } = await rig.run({ chatId: 'chat-verify-stop' });
  assert.equal(result.error, undefined);
  const nudgeRequests = rig.requests.filter(messages => lastUser(messages).includes('no fresh passing verification result'));
  assert.equal(nudgeRequests.length, 2, 'the stop gate nudges at most twice in one turn');
  assert.match(lastUser(nudgeRequests[0]), /npm run --silent test/);
  assert.match(lastUser(nudgeRequests[0]), /src\/value\.js/);
  assert.match(lastUser(nudgeRequests[0]), /Never claim a check passed/);
  assert.equal(rig.requests.length, 5, 'two nudges, then the model cannot answer past the gate');
  const done = frames.filter(frame => frame.type === 'done');
  assert.equal(done.length, 1);
  assert.equal(done[0].finishReason, 'verification-blocked', 'the turn ends unverified, never as a normal success');
  const visible = frames.filter(frame => frame.type === 'delta' && !frame.own).map(frame => frame.text).join('');
  assert.match(visible, /not verified/);
  assert.match(visible, /Automatic rollback: restored 1 changed file/, 'an unverified edit is rolled back automatically');
  assert.equal(readFileSync(join(workspace, 'src', 'value.js'), 'utf8'), 'export const value = 1;\n', 'the unverified edit is not left behind');
  assert.equal(visible.includes('Done.'), false, 'the unverified drafts stay off the page');
});

test('own verify: cancelling a turn after an edit rolls the edit back automatically', async t => {
  const workspace = tempDir(t, 'nostroma-own-verify-cancel-');
  checkProject(workspace);
  const rig = makeRig(t, { workspace });
  const chatId = 'chat-verify-cancel';
  rig.queue.push(
    { tool: 'read', args: { file_path: 'src/value.js' } },
    { tool: 'edit', args: { file_path: 'src/value.js', old_string: 'value = 1', new_string: 'value = 3' } },
    { content: 'Done.' },
  );
  const { result, frames } = await rig.run({
    chatId,
    onFrame: frame => {
      if (frame.type === 'agent-tool' && frame.tool?.name === 'edit' && frame.tool?.state === 'done') void rig.runtime.stop(chatId);
    },
  });
  assert.equal(result.cancelled, true);
  assert.equal(result.rolledBack, true);
  assert.equal(readFileSync(join(workspace, 'src', 'value.js'), 'utf8'), 'export const value = 1;\n', 'a cancelled unverified edit is rolled back');
  const visible = frames.filter(frame => frame.type === 'delta' && !frame.own).map(frame => frame.text).join('');
  assert.match(visible, /Automatic rollback: restored 1 changed file/);
});

const assertBlockedAfterUnverifiedEdit = ({ result, frames, workspace }) => {
  assert.equal(result.error, undefined);
  assert.equal(result.finishReason, 'verification-blocked');
  const dones = frames.filter(frame => frame.type === 'done');
  assert.equal(dones.length, 1);
  assert.equal(dones[0].finishReason, 'verification-blocked');
  assert.equal(frames.some(frame => frame.type === 'done' && frame.finishReason === 'stop'), false, 'an unverified close is never a normal stop');
  assert.equal(frames.some(frame => frame.type === 'error'), false, 'the blocked close replaces the plain error');
  const visible = frames.filter(frame => frame.type === 'delta' && !frame.own).map(frame => frame.text).join('');
  assert.match(visible, /Automatic rollback: restored 1 changed file/);
  assert.match(visible, /I stopped this turn because code changed/);
  assert.equal(readFileSync(join(workspace, 'src', 'value.js'), 'utf8'), 'export const value = 1;\n', 'the unverified edit is not left behind');
};

test('own verify: repeat-stop after an unverified edit rolls it back and closes verification-blocked', async t => {
  const workspace = tempDir(t, 'nostroma-own-verify-repeat-');
  checkProject(workspace);
  const rig = makeRig(t, { workspace });
  rig.queue.push(
    { tool: 'read', args: { file_path: 'src/value.js' } },
    { tool: 'edit', args: { file_path: 'src/value.js', old_string: 'value = 1', new_string: 'value = 3' } },
    ...Array.from({ length: 4 }, () => ({ tool: 'read', args: { file_path: 'src/value.js' } })),
  );
  const { result, frames } = await rig.run({ chatId: 'chat-verify-repeat-unverified' });
  assertBlockedAfterUnverifiedEdit({ result, frames, workspace });
});

test('own verify: guardStopped after an unverified edit rolls it back and closes verification-blocked', async t => {
  const workspace = tempDir(t, 'nostroma-own-verify-guard-');
  checkProject(workspace);
  const smallContext = [{ id: 'local-1', label: 'Scripted', modelId: 'scripted-model', baseUrl: 'http://127.0.0.1:9/v1', key: '', context: 100000 }];
  const rig = makeRig(t, { workspace, localInstances: smallContext });
  rig.queue.push(
    { tool: 'read', args: { file_path: 'src/value.js' } },
    { tool: 'edit', args: { file_path: 'src/value.js', old_string: 'value = 1', new_string: 'value = 3' }, usage: { prompt_tokens: 100, completion_tokens: 5 } },
    { content: 'Done without a check.', usage: { prompt_tokens: 94000, completion_tokens: 5000 } },
  );
  const { result, frames } = await rig.run({ chatId: 'chat-verify-guard-unverified' });
  assertBlockedAfterUnverifiedEdit({ result, frames, workspace });
  const visible = frames.filter(frame => frame.type === 'delta' && !frame.own).map(frame => frame.text).join('');
  assert.equal(visible.includes('Done without a check.'), false, 'the unverified draft stays off the page');
});

test('own verify: a loop error after an unverified edit rolls it back and closes verification-blocked', async t => {
  const workspace = tempDir(t, 'nostroma-own-verify-loop-');
  checkProject(workspace);
  let calls = 0;
  const respond = async ({ isHelper }) => {
    assert.equal(isHelper, false);
    calls += 1;
    if (calls === 1) return { tool: 'read', args: { file_path: 'src/value.js' } };
    if (calls === 2) return { tool: 'edit', args: { file_path: 'src/value.js', old_string: 'value = 1', new_string: 'value = 3' } };
    return { content: '', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [], runaway: { markers: 4, chars: 80 } };
  };
  const rig = makeRig(t, { workspace, respond });
  const { result, frames } = await rig.run({ chatId: 'chat-verify-loop-unverified' });
  assertBlockedAfterUnverifiedEdit({ result, frames, workspace });
  assert.equal(calls, 6, 'the read, the edit and four looping replies before the cap');
});

test('own verify: tool limit after an unverified edit rolls it back and closes verification-blocked', async t => {
  const workspace = tempDir(t, 'nostroma-own-verify-limit-');
  checkProject(workspace);
  let calls = 0;
  const respond = async () => {
    calls += 1;
    if (calls === 1) return { tool: 'read', args: { file_path: 'src/value.js' } };
    if (calls === 2) return { tool: 'edit', args: { file_path: 'src/value.js', old_string: 'value = 1', new_string: 'value = 3' } };
    return { tool: 'read', args: { file_path: `missing-${calls}.txt` } };
  };
  const rig = makeRig(t, { workspace, respond });
  const { result, frames } = await rig.run({ chatId: 'chat-verify-limit-unverified' });
  assertBlockedAfterUnverifiedEdit({ result, frames, workspace });
  assert.equal(calls, 65, '64 tool rounds and the grace call that still tried to call a tool');
});

test('own verify: an incomplete tool call after an unverified edit rolls it back and closes verification-blocked', async t => {
  const workspace = tempDir(t, 'nostroma-own-verify-incomplete-');
  checkProject(workspace);
  let calls = 0;
  const respond = async () => {
    calls += 1;
    if (calls === 1) return { tool: 'read', args: { file_path: 'src/value.js' } };
    if (calls === 2) return { tool: 'edit', args: { file_path: 'src/value.js', old_string: 'value = 1', new_string: 'value = 3' } };
    return { content: '', finishReason: 'stop', incompleteToolCalls: 1, toolCalls: [] };
  };
  const rig = makeRig(t, { workspace, respond });
  const { result, frames } = await rig.run({ chatId: 'chat-verify-incomplete-unverified' });
  assertBlockedAfterUnverifiedEdit({ result, frames, workspace });
  assert.equal(calls, 3, 'the read, the edit and the incomplete reply');
});

test('own verify: unexpected model error after an unverified edit rolls it back and closes verification-blocked', async t => {
  const workspace = tempDir(t, 'nostroma-own-verify-error-');
  checkProject(workspace);
  let calls = 0;
  const respond = async () => {
    calls += 1;
    if (calls === 1) return { tool: 'read', args: { file_path: 'src/value.js' } };
    if (calls === 2) return { tool: 'edit', args: { file_path: 'src/value.js', old_string: 'value = 1', new_string: 'value = 3' } };
    throw Object.assign(new Error('auditor test failure'), { status: 400 });
  };
  const rig = makeRig(t, { workspace, respond });
  const { result, frames } = await rig.run({ chatId: 'chat-verify-error-unverified' });
  assertBlockedAfterUnverifiedEdit({ result, frames, workspace });
  assert.equal(calls, 3, 'the permanent model failure is not retried');
});

test('own verify: the stop gate does not stack rejected final answers on the page', async t => {
  const workspace = tempDir(t, 'nostroma-own-verify-stop-visible-');
  checkProject(workspace);
  const rig = makeRig(t, { workspace });
  rig.queue.push(
    { tool: 'read', args: { file_path: 'src/value.js' } },
    { tool: 'edit', args: { file_path: 'src/value.js', old_string: 'value = 1', new_string: 'value = 3' } },
    { content: 'DRAFT-ONE' },
    { content: 'DRAFT-TWO' },
    { content: 'FINAL-ANSWER' },
  );
  const { result, frames } = await rig.run({ chatId: 'chat-verify-stop-visible' });
  assert.equal(result.error, undefined);
  const visible = frames.filter(frame => frame.type === 'delta' && !frame.own).map(frame => frame.text).join('');
  assert.match(visible, /I stopped this turn because code changed/);
  assert.equal(visible.includes('FINAL-ANSWER'), false, 'an unverified final answer is not accepted');
  assert.equal(visible.includes('DRAFT-ONE'), false, 'the first rejected draft is not shown');
  assert.equal(visible.includes('DRAFT-TWO'), false, 'the second rejected draft is not shown');
  const done = frames.filter(frame => frame.type === 'done');
  assert.equal(done.length, 1, 'the turn closes once');
  assert.equal(done[0].finishReason, 'verification-blocked');
  const nudges = rig.requests.filter(messages => lastUser(messages).includes('no fresh passing verification result'));
  assert.equal(nudges.length, 2);
  assert.equal(nudges[0].some(message => message.role === 'assistant' && message.content === 'DRAFT-ONE'), true, 'the model still sees its rejected draft');
  assert.equal(nudges[1].some(message => message.role === 'assistant' && message.content === 'DRAFT-TWO'), true, 'and the second rejected draft');
});

test('own verify: the stop gate holds and shows non-streamed final text once', async t => {
  const workspace = tempDir(t, 'nostroma-own-verify-stop-no-delta-');
  checkProject(workspace);
  const rig = makeRig(t, { workspace });
  rig.queue.push(
    { tool: 'read', args: { file_path: 'src/value.js' } },
    { tool: 'edit', args: { file_path: 'src/value.js', old_string: 'value = 1', new_string: 'value = 3' } },
    { content: 'DRAFT-NO-DELTA-ONE', emitDelta: false },
    { content: 'DRAFT-NO-DELTA-TWO', emitDelta: false },
    { content: 'FINAL-NO-DELTA', emitDelta: false },
  );
  const { result, frames } = await rig.run({ chatId: 'chat-verify-stop-no-delta' });
  assert.equal(result.error, undefined);
  const visible = frames.filter(frame => frame.type === 'delta' && !frame.own).map(frame => frame.text).join('');
  assert.match(visible, /I stopped this turn because code changed/);
  assert.equal(visible.includes('FINAL-NO-DELTA'), false, 'an unverified non-streamed answer is not accepted');
  assert.equal(visible.includes('DRAFT-NO-DELTA'), false);
  const done = frames.filter(frame => frame.type === 'done');
  assert.equal(done.length, 1);
  assert.equal(done[0].finishReason, 'verification-blocked');
});

test('own verify: a held preamble appears before the tool card it introduces', async t => {
  const workspace = tempDir(t, 'nostroma-own-verify-stop-preamble-');
  checkProject(workspace);
  const rig = makeRig(t, { workspace });
  rig.queue.push(
    { tool: 'read', args: { file_path: 'src/value.js' } },
    { tool: 'edit', args: { file_path: 'src/value.js', old_string: 'value = 1', new_string: 'value = 3' } },
    {
      id: 'edit-fix', tool: 'edit', args: { file_path: 'src/value.js', old_string: 'value = 3', new_string: 'value = 2' },
      content: 'Now fixing the value.', emitToolDelta: true,
    },
    { content: 'Fixed value to 2 and the check passed.' },
  );
  const { result, frames } = await rig.run({ chatId: 'chat-verify-stop-preamble' });
  assert.equal(result.error, undefined);
  const visible = frames.filter(frame => frame.type === 'delta' && !frame.own).map(frame => frame.text).join('');
  assert.equal(visible, 'Now fixing the value.Fixed value to 2 and the check passed.');
  const deltaAt = frames.findIndex(frame => frame.type === 'delta' && frame.text === 'Now fixing the value.');
  const draftAt = frames.findIndex(frame => frame.tool?.id === 'edit-fix');
  assert.ok(deltaAt >= 0, 'the preamble is visible');
  assert.ok(draftAt > deltaAt, 'the held preamble is emitted before the tool card it introduces');
});

test('own verify: a background job stops before the project check and cannot edit files after it', async t => {
  const workspace = tempDir(t, 'nostroma-own-verify-job-');
  writeFiles(workspace, {
    'package.json': JSON.stringify({ name: 'verify-job', private: true, type: 'module', scripts: { test: 'node test/check.mjs' } }),
    'src/value.js': 'export const value = 1;\n',
    'test/check.mjs': [
      "import assert from 'node:assert/strict';",
      "import { existsSync } from 'node:fs';",
      "import { value } from '../src/value.js';",
      "assert.equal(value, 2, 'value must be 2');",
      "assert.equal(existsSync('job-wrote.txt'), false, 'the background job did not write before the check');",
      "console.log('check passed');",
      '',
    ].join('\n'),
    'job-writer.mjs': [
      "import { writeFileSync } from 'node:fs';",
      "writeFileSync('job-started.txt', 'started');",
      "setTimeout(() => { writeFileSync('src/value.js', 'export const value = 9;\\n'); writeFileSync('job-wrote.txt', 'late'); }, 600);",
      '',
    ].join('\n'),
  });
  const rig = makeRig(t, { workspace });
  const shell = process.platform === 'win32' ? 'pwsh' : 'bash';
  rig.queue.push(
    { tool: shell, args: { command: 'node job-writer.mjs', run_in_background: true, description: 'Start the late writer' } },
    { tool: 'read', args: { file_path: 'src/value.js' } },
    { tool: 'edit', args: { file_path: 'src/value.js', old_string: 'value = 1', new_string: 'value = 2' } },
    { content: 'Fixed and checked.' },
  );
  const { result, frames } = await rig.run({ chatId: 'chat-verify-job' });
  assert.equal(result.error, undefined);
  assert.equal(readFileSync(join(workspace, 'src', 'value.js'), 'utf8'), 'export const value = 2;\n');
  const cards = checkCards(frames);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].projectCheckPassed, true);
  assert.equal(cards[0].projectCheckExitCode, 0);
  const jobs = rig.runtime.jobs.list('chat-verify-job');
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].status, 'killed', 'the background job was stopped before the check');
  await sleep(800);
  assert.equal(readFileSync(join(workspace, 'src', 'value.js'), 'utf8'), 'export const value = 2;\n');
  assert.equal(existsSync(join(workspace, 'job-wrote.txt')), false, 'nothing changed after the check');
});

test('own verify: a running helper stops before the project check and cannot edit after it', async t => {
  const workspace = tempDir(t, 'nostroma-own-verify-helper-stop-');
  writeFiles(workspace, {
    'package.json': JSON.stringify({ name: 'verify-helper-stop', private: true, type: 'module', scripts: { test: 'node test/check.mjs' } }),
    'src/value.js': 'export const value = 1;\n',
    'test/check.mjs': [
      "import assert from 'node:assert/strict';",
      "import { existsSync } from 'node:fs';",
      "import { value } from '../src/value.js';",
      "assert.equal(value, 2, 'value must be 2');",
      "assert.equal(existsSync('helper-stopped.txt'), true, 'the helper stopped before the check');",
      "console.log('check passed');",
      '',
    ].join('\n'),
  });
  const events = [];
  let parentCalls = 0;
  const waitForHelper = async () => {
    const until = Date.now() + 4000;
    while (!events.includes('helper-started')) {
      if (Date.now() > until) throw new Error('the helper did not start');
      await sleep(10);
    }
  };
  const respond = async ({ isHelper, signal }) => {
    if (isHelper) {
      events.push('helper-started');
      await new Promise((resolve, reject) => {
        const abort = () => {
          try { writeFileSync(join(workspace, 'helper-stopped.txt'), 'stopped'); } catch { /* best effort */ }
          events.push('helper-aborted');
          reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
        };
        if (signal?.aborted) { abort(); return; }
        signal?.addEventListener('abort', abort, { once: true });
        setTimeout(() => reject(new Error('the helper was not stopped before the check')), 8000).unref?.();
      });
      return { content: 'never' };
    }
    parentCalls += 1;
    if (parentCalls === 1) return { tool: 'subagent', args: { description: 'Slow helper', prompt: 'Wait for the stop' } };
    if (parentCalls === 2) { await waitForHelper(); return { tool: 'read', args: { file_path: 'src/value.js' } }; }
    if (parentCalls === 3) return { tool: 'edit', args: { file_path: 'src/value.js', old_string: 'value = 1', new_string: 'value = 2' } };
    return { content: 'Fixed value to 2 and the check passed.' };
  };
  const rig = makeRig(t, { workspace, respond });
  const { result, frames } = await rig.run({ chatId: 'chat-verify-helper-stop' });
  assert.equal(result.error, undefined);
  assert.deepEqual(events, ['helper-started', 'helper-aborted'], 'the helper was running and stopped before the check');
  assert.equal(existsSync(join(workspace, 'helper-stopped.txt')), true);
  const cards = checkCards(frames);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].projectCheckPassed, true);
  assert.equal(cards[0].projectCheckExitCode, 0);
  const helper = frames.filter(frame => frame.type === 'agent').at(-1)?.agent;
  assert.equal(helper?.status, 'cancelled');
  assert.equal(readFileSync(join(workspace, 'src', 'value.js'), 'utf8'), 'export const value = 2;\n');
});

test('own verify: a helper edit requires a fresh check before the final answer is accepted', async t => {
  const workspace = tempDir(t, 'nostroma-own-verify-helper-edit-');
  writeFiles(workspace, {
    'package.json': JSON.stringify({ name: 'verify-helper-edit', private: true, type: 'module', scripts: { test: 'node test/check.mjs' } }),
    'src/value.js': 'export const value = 2;\n',
    'test/check.mjs': [
      "import assert from 'node:assert/strict';",
      "import { existsSync } from 'node:fs';",
      "import { value } from '../src/value.js';",
      "assert.equal(value, 2, 'value must be 2');",
      "assert.equal(existsSync('src/helper.js'), true, 'the helper file exists');",
      "console.log('check passed');",
      '',
    ].join('\n'),
  });
  const shell = process.platform === 'win32' ? 'pwsh' : 'bash';
  const helperFile = join(workspace, 'src', 'helper.js').replaceAll('\\', '/');
  let parentCalls = 0;
  let helperCalls = 0;
  const nudges = [];
  const respond = async ({ isHelper, messages }) => {
    if (isHelper) {
      helperCalls += 1;
      if (helperCalls === 1) {
        return { tool: 'write', args: { file_path: helperFile, content: 'export const helper = 1;\n' } };
      }
      return { content: 'Helper wrote the file.' };
    }
    parentCalls += 1;
    if (parentCalls === 1) return { tool: 'subagent', args: { description: 'Write helper', prompt: 'Create the helper file' } };
    if (parentCalls === 2) return { content: 'Working on it.' };
    if (parentCalls === 3) return { content: 'Finished without a check.' };
    const lastMessage = messages[messages.length - 1] ?? {};
    const last = [...messages].reverse().find(message => message.role === 'user')?.content ?? '';
    if (lastMessage.role === 'user' && last.includes('no fresh passing verification result')) {
      nudges.push(last);
      return { tool: shell, args: { command: 'node --test test/check.mjs', description: 'Run the project check' } };
    }
    return { content: 'Helper file written and the check passed.' };
  };
  const rig = makeRig(t, { workspace, respond });
  const { result, frames } = await rig.run({ chatId: 'chat-verify-helper-edit' });
  assert.equal(result.error, undefined);
  assert.equal(existsSync(join(workspace, 'src', 'helper.js')), true);
  assert.equal(readFileSync(join(workspace, 'src', 'helper.js'), 'utf8'), 'export const helper = 1;\n');
  assert.equal(nudges.length, 1, 'the helper edit made the turn ask for a fresh check');
  assert.match(nudges[0], /src\/helper\.js/);
  assert.match(nudges[0], /node --test test\/check\.mjs|npm run --silent test/);
  const visible = frames.filter(frame => frame.type === 'delta' && !frame.own).map(frame => frame.text).join('');
  assert.match(visible, /Helper file written and the check passed\./);
  assert.equal(visible.includes('Finished without a check.'), false, 'the unverified final draft stayed off the page');
  const helper = frames.filter(frame => frame.type === 'agent').at(-1)?.agent;
  assert.equal(helper?.status, 'completed');
  assert.equal(frames.filter(frame => frame.type === 'done').length, 1);
});

test('own verify: editing only a documentation file does not run the project check', async t => {
  const workspace = tempDir(t, 'nostroma-own-verify-doc-');
  writeFiles(workspace, {
    'package.json': JSON.stringify({ name: 'verify-doc', private: true, scripts: { test: 'node -e "process.exit(1)"' } }),
    'NOTES.md': 'old\n',
  });
  let parentCalls = 0;
  const respond = async () => {
    parentCalls += 1;
    if (parentCalls === 1) return { tool: 'read', args: { file_path: 'NOTES.md' } };
    if (parentCalls === 2) return { tool: 'write', args: { file_path: 'NOTES.md', content: 'new\n' } };
    return { content: 'Updated the note.' };
  };
  const rig = makeRig(t, { workspace, respond });
  const { result, frames } = await rig.run({ chatId: 'chat-verify-doc-only' });
  assert.equal(result.error, undefined);
  assert.equal(readFileSync(join(workspace, 'NOTES.md'), 'utf8'), 'new\n');
  assert.equal(checkCards(frames).length, 0, 'a doc-only edit triggers no project check');
  const done = frames.filter(frame => frame.type === 'done');
  assert.notEqual(done[0]?.finishReason, 'verification-blocked');
  const visible = frames.filter(frame => frame.type === 'delta' && !frame.own).map(frame => frame.text).join('');
  assert.match(visible, /Updated the note\./);
});

test('own verify: a helper edit in its own worktree does not mark the parent turn unverified', async t => {
  const workspace = tempDir(t, 'nostroma-own-verify-helper-wt-');
  writeFiles(workspace, {
    'package.json': JSON.stringify({ name: 'verify-helper-wt', private: true, type: 'module', scripts: { test: 'node test/check.mjs' } }),
    'src/value.js': 'export const value = 1;\n',
    'test/check.mjs': "import assert from 'node:assert/strict';\nimport { value } from '../src/value.js';\nassert.equal(value, 2, 'value must be 2');\nconsole.log('check passed');\n",
  });
  const git = args => spawnSync('git', args, { cwd: workspace, encoding: 'utf8', windowsHide: true, timeout: 30_000 });
  assert.equal(git(['init', '-q', '-b', 'main']).status, 0, 'git init');
  git(['config', 'user.email', 'test@example.com']);
  git(['config', 'user.name', 'Test']);
  git(['add', '.']);
  assert.equal(git(['commit', '-qm', 'initial commit']).status, 0, 'initial commit');
  let parentCalls = 0;
  let helperCalls = 0;
  let markHelperDone;
  const helperDone = new Promise(resolve => { markHelperDone = resolve; });
  const respond = async ({ isHelper }) => {
    if (isHelper) {
      helperCalls += 1;
      if (helperCalls === 1) return { tool: 'read', args: { file_path: 'src/value.js' } };
      if (helperCalls === 2) return { tool: 'write', args: { file_path: 'src/value.js', content: 'export const value = 2;\n' } };
      markHelperDone();
      return { content: 'Fixed value in my worktree.' };
    }
    parentCalls += 1;
    if (parentCalls === 1) return { tool: 'subagent', args: { description: 'Fix value', prompt: 'Fix src/value.js in your worktree' } };
    await helperDone;
    return { content: 'The helper fixed the value in its worktree.' };
  };
  const rig = makeRig(t, { workspace, respond, toolsView: { off: new Set(), checksAfterEdit: true, helperWorktrees: true } });
  const chatId = 'chat-verify-helper-worktree';
  const { result, frames } = await rig.run({ chatId });
  assert.equal(result.error, undefined);
  const diff = listHelperDiffs({ dataDir: rig.dataDir, chatId });
  assert.equal(diff.worktrees.length, 1, 'the helper worked in its own worktree');
  assert.equal(readFileSync(join(diff.worktrees[0].path, 'src', 'value.js'), 'utf8').replace(/\r\n/g, '\n'), 'export const value = 2;\n', 'the helper worktree keeps the fix');
  assert.equal(readFileSync(join(workspace, 'src', 'value.js'), 'utf8'), 'export const value = 1;\n', 'the main tree is unchanged');
  assert.equal(checkCards(frames).length, 0, 'the helper worktree edit triggers no project check in the parent');
  const done = frames.filter(frame => frame.type === 'done');
  assert.notEqual(done[0]?.finishReason, 'verification-blocked');
  const visible = frames.filter(frame => frame.type === 'delta' && !frame.own).map(frame => frame.text).join('');
  assert.equal(visible.includes('Automatic rollback'), false, 'no rollback runs for a helper worktree edit');
});

test('own verify: a parent rollback leaves the helper worktree edit untouched', async t => {
  const workspace = tempDir(t, 'nostroma-own-verify-helper-rollback-');
  writeFiles(workspace, {
    'package.json': JSON.stringify({ name: 'verify-helper-rollback', private: true, type: 'module', scripts: { test: 'node test/check.mjs' } }),
    'src/value.js': 'export const value = 1;\n',
    'test/check.mjs': "import assert from 'node:assert/strict';\nimport { value } from '../src/value.js';\nassert.equal(value, 2, 'value must be 2');\nconsole.log('check passed');\n",
  });
  const git = args => spawnSync('git', args, { cwd: workspace, encoding: 'utf8', windowsHide: true, timeout: 30_000 });
  assert.equal(git(['init', '-q', '-b', 'main']).status, 0, 'git init');
  git(['config', 'user.email', 'test@example.com']);
  git(['config', 'user.name', 'Test']);
  git(['add', '.']);
  assert.equal(git(['commit', '-qm', 'initial commit']).status, 0, 'initial commit');
  let parentCalls = 0;
  let helperCalls = 0;
  let markHelperDone;
  const helperDone = new Promise(resolve => { markHelperDone = resolve; });
  const respond = async ({ isHelper }) => {
    if (isHelper) {
      helperCalls += 1;
      if (helperCalls === 1) return { tool: 'read', args: { file_path: 'src/value.js' } };
      if (helperCalls === 2) return { tool: 'write', args: { file_path: 'src/value.js', content: 'export const value = 2;\n' } };
      markHelperDone();
      return { content: 'Fixed value in my worktree.' };
    }
    parentCalls += 1;
    if (parentCalls === 1) return { tool: 'subagent', args: { description: 'Fix value', prompt: 'Fix src/value.js in your worktree' } };
    if (parentCalls === 2) {
      await helperDone;
      return { tool: 'read', args: { file_path: 'src/value.js' } };
    }
    if (parentCalls === 3) {
      return { tool: 'edit', args: { file_path: 'src/value.js', old_string: 'value = 1', new_string: 'value = 3' } };
    }
    return { content: 'Done.' };
  };
  const rig = makeRig(t, { workspace, respond, toolsView: { off: new Set(), checksAfterEdit: true, helperWorktrees: true } });
  const chatId = 'chat-verify-helper-rollback';
  const { result, frames } = await rig.run({ chatId });
  assert.equal(result.error, undefined);
  const doneFrame = frames.filter(frame => frame.type === 'done')[0];
  assert.equal(doneFrame?.finishReason, 'verification-blocked', 'the parent turn closes blocked for its own unverified edit');
  assert.equal(readFileSync(join(workspace, 'src', 'value.js'), 'utf8'), 'export const value = 1;\n', 'the parent edit is rolled back');
  const diff = listHelperDiffs({ dataDir: rig.dataDir, chatId });
  assert.equal(diff.worktrees.length, 1, 'the helper worktree still exists');
  assert.equal(readFileSync(join(diff.worktrees[0].path, 'src', 'value.js'), 'utf8').replace(/\r\n/g, '\n'), 'export const value = 2;\n', 'the parent rollback does not undo the helper worktree file');
  const visible = frames.filter(frame => frame.type === 'delta' && !frame.own).map(frame => frame.text).join('');
  assert.match(visible, /Automatic rollback: restored 1 changed file/);
});

test('own verify: the next source hint follows the import used by the failing line', t => {
  const dir = tempDir(t);
  writeFiles(dir, {
    'src/ledger.js': 'export function lineTotal() { return 0; }\n',
    'src/tax.js': 'export function applyTax(cents, percent) { return cents + percent; }\n',
    'test/step3.test.mjs': [
      "import { lineTotal } from '../src/ledger.js';",
      "import { applyTax } from '../src/tax.js';",
      'assert.equal(lineTotal(), 1);',
      'assert.equal(applyTax(850, 10), 935);',
      '',
    ].join('\n'),
  });
  const output = [
    'Project check failed (exit code 1): npm run --silent test',
    'Failure lines:',
    'AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:',
    '860 !== 935',
    '    at file:///workspace/test/step3.test.mjs:4:8',
    'Failing line (test/step3.test.mjs:4):',
    'assert.equal(applyTax(850, 10), 935);',
  ].join('\n');
  const hint = nextFailingSourceHint(dir, output);
  assert.match(hint, /imported source file is src\/tax\.js/);
  assert.doesNotMatch(hint, /src\/ledger\.js/);
});

test('own prompt: the project checks line is opt-in, separate from base and included in systemPrompt', t => {
  const dir = tempDir(t);
  assert.equal(systemPrompt(dir), baseSystemPrompt(dir));
  assert.equal(systemPrompt(dir, { checksAfterEdit: false }), baseSystemPrompt(dir));
  const on = systemPrompt(dir, { checksAfterEdit: true });
  assert.ok(on.includes(CHECKS_AFTER_EDIT_PROMPT));
  assert.ok(on.startsWith(baseSystemPrompt(dir)));
  assert.match(CHECKS_AFTER_EDIT_PROMPT, /exit code 0/);
  assert.ok(on.length - baseSystemPrompt(dir).length < 500, 'the opt-in line stays small');
});
