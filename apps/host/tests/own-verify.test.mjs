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
import { createOwnRuntime } from '../server/agent/own-loop.mjs';
import { baseSystemPrompt, CHECKS_AFTER_EDIT_PROMPT, systemPrompt } from '../server/agent/own-prompt.mjs';
import {
  discoverProjectCheck, extractFailureLines, runProjectVerification, summarizeDiff,
} from '../server/agent/own-verify.mjs';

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

function makeRig(t, { workspace, toolsView = { off: new Set(), checksAfterEdit: true } } = {}) {
  const dataDir = tempDir(t, 'nostroma-own-verify-data-');
  const requests = [];
  const frames = [];
  const queue = [];
  const stream = async payload => {
    requests.push(structuredClone(payload.messages ?? []));
    const step = queue.shift();
    if (!step) {
      const content = 'Done.';
      if (typeof payload.onDelta === 'function') payload.onDelta(content);
      return { content, finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] };
    }
    if (step.tool) {
      return {
        content: '', finishReason: 'tool_calls', incompleteToolCalls: 0,
        toolCalls: [{ id: step.id ?? `call-${requests.length}`, name: step.tool, arguments: JSON.stringify(step.args ?? {}) }],
      };
    }
    const content = step.content ?? 'Done.';
    if (typeof payload.onDelta === 'function' && content) payload.onDelta(content);
    return { content, finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] };
  };
  const runtime = createOwnRuntime({
    dataDir, localInstances: () => LOCAL, connections: () => [], stream, tools: () => toolsView,
  });
  t.after(async () => { await runtime.close().catch(() => {}); });
  const run = async ({ chatId, mode = 'bypass', workspacePath = workspace, onFrame = frame => frames.push(frame) } = {}) => {
    const out = [];
    const result = await runtime.runTurn({
      chatId, message: 'go', workspacePath, mode,
      onFrame: frame => { out.push(frame); if (onFrame) onFrame(frame); },
    });
    return { result, frames: out };
  };
  return { runtime, workspace, requests, frames, queue, run };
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
    { tool: 'write', args: { file_path: 'notes.txt', content: 'changed\n' } },
    { content: 'Done.' },
  );
  const { result, frames } = await rig.run({ chatId: 'chat-verify-no-script' });
  assert.equal(result.error, undefined);
  assert.deepEqual(checkCards(frames), []);
  assert.equal(rig.requests.length, 2);
  assert.match(lastUser(rig.requests[1]), /Project checks are on, but no check ran: package\.json defines no check or test script/);
  assert.match(lastUser(rig.requests[1]), /do not claim a check passed/i);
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
