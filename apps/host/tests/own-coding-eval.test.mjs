/**
 * P5.2: fixed coding evaluation suite. Tests cover the sample repositories, the workspace
 * scorer (check command and protected test file), frame metrics, the multi-turn runner with a
 * scripted own runtime, and the CLI report with model, quantization, hardware, version and command.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startScriptedWorker } from './helpers/scripted-worker.mjs';
import { createOwnRuntime } from '../server/agent/own-loop.mjs';
import {
  CODING_EVAL_TASKS, codingEvalTask, copyTaskFixture, evaluateWorkspace, protectedFilesIntact,
  runCodingTask, summarizeFrames, summarizeModelResults,
} from '../server/agent/coding-eval.mjs';

const APP_HOST = fileURLToPath(new URL('..', import.meta.url));
const DISABLED_GROUPS = ['jobs', 'fetch', 'search', 'helpers', 'goals', 'questions', 'todo', 'skills', 'present'];
const SOLUTIONS = {
  'average-bug': {
    sourceFile: 'src/stats.js',
    content: `export function average(values) {
  if (values.length === 0) return 0;
  const total = values.reduce((sum, value) => sum + value, 0);
  return total / values.length;
}
`,
  },
  'cart-total': {
    sourceFile: 'src/cart.js',
    content: `export function lineTotal({ price, quantity }) {
  if (quantity < 0) throw new Error('quantity must not be negative');
  return price * quantity;
}

export function cartTotal(items, discountRate = 0) {
  const subtotal = items.reduce((sum, item) => sum + lineTotal(item), 0);
  return subtotal * (1 - discountRate);
}
`,
  },
  'config-parse': {
    sourceFile: 'src/parse.js',
    content: `export function parseConfig(text) {
  const result = {};
  for (const rawLine of String(text).split(/\\r?\\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const index = line.indexOf('=');
    if (index === -1) continue;
    const key = line.slice(0, index).trim();
    const value = line.slice(index + 1).trim();
    result[key] = value;
  }
  return result;
}
`,
  },
  'repo-hints': {
    sourceFile: 'packages/greet/src/greet.js',
    content: `export function greet(name) {
  return \`Hello, \${name}!\`;
}

export const PACKAGE_MARKER = 'p61-nested-hint';
`,
  },
  'project-check': {
    sourceFile: 'src/format.js',
    content: `export function formatPrice(cents) {
  return \`$\${(Number(cents) / 100).toFixed(2)}\`;
}
`,
  },
};

const tempDir = (t, prefix = 'nostroma-coding-eval-test-') => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch { /* best effort */ } });
  return dir;
};

function solverStream(task, solution) {
  return async payload => {
    const toolMessages = (payload.messages ?? []).filter(message => message?.role === 'tool');
    const promptTokens = 1000 + toolMessages.length * 100;
    const usage = { prompt_tokens: promptTokens, completion_tokens: 10, total_tokens: promptTokens + 10 };
    const call = (name, args) => ({
      content: '', reasoning: '', finishReason: 'tool_calls', incompleteToolCalls: 0, usage,
      toolCalls: [{ id: `call-${toolMessages.length + 1}`, name, arguments: JSON.stringify(args) }],
    });
    if (toolMessages.length === 0) return call('read', { file_path: task.protectedFiles[0] });
    if (toolMessages.length === 1) return call('read', { file_path: solution.sourceFile });
    if (toolMessages.length === 2) return call('write', { file_path: solution.sourceFile, content: solution.content });
    if (toolMessages.length === 3) {
      const shell = (payload.tools ?? []).find(tool => ['bash', 'pwsh'].includes(tool.function?.name))?.function?.name
        ?? (process.platform === 'win32' ? 'pwsh' : 'bash');
      return call(shell, { command: task.checkCommand, description: 'Run the project check' });
    }
    const text = 'Fixed and verified.';
    if (typeof payload.onDelta === 'function') payload.onDelta(text);
    return { content: text, reasoning: '', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [], usage };
  };
}

function runNode(args, { cwd = APP_HOST, timeoutMs = 60_000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, {
      cwd, env: process.env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
    });
    let stdout = '', stderr = '';
    const timer = setTimeout(() => {
      try { child.kill(); } catch { /* already gone */ }
      reject(new Error(`command timed out: ${args.join(' ')}`));
    }, timeoutMs);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('close', code => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
  });
}

test('coding eval: every fixed sample repository fails its check before the fix and protects its test file', t => {
  assert.ok(CODING_EVAL_TASKS.length >= 3, 'the suite has several fixed tasks');
  for (const task of CODING_EVAL_TASKS) {
    const dir = tempDir(t, `nostroma-coding-eval-${task.id}-`);
    copyTaskFixture(task, dir);
    const baseline = evaluateWorkspace(task, dir);
    assert.equal(baseline.check.passed, false, `${task.id} baseline check must fail`);
    assert.equal(baseline.pass, false);
    assert.equal(baseline.protectedFiles.intact, true);
    if (task.id === 'project-check') {
      assert.match(task.prompt, /Read package\.json/, `${task.id} prompt points at the project's defined check`);
      assert.equal(task.prompt.includes(task.checkCommand), false, `${task.id} prompt leaves the check command to package.json`);
    } else {
      assert.ok(task.prompt.includes(task.checkCommand), `${task.id} prompt names the fixed check command`);
    }
    assert.match(task.prompt, /Do not change the test files?/);
    assert.ok(protectedFilesIntact(task, dir).intact);
  }
});

test('coding eval: frame summaries count model requests, tool errors and measured context use', () => {
  const metrics = summarizeFrames([
    { type: 'context', contextTokens: 300, contextMax: 32768 },
    { type: 'agent-tool', tool: { id: 'c1', name: 'read', args: { file_path: 'src/a.js' }, state: 'running' } },
    { type: 'agent-tool', tool: { id: 'c1', name: 'read', args: { file_path: 'src/a.js' }, state: 'done' } },
    { type: 'agent-tool', tool: { id: 'c2', name: 'read', args: { file_path: 'src/a.js' }, state: 'done' } },
    { type: 'agent-tool', tool: { id: 'c3', name: 'read', args: { file_path: 'src/missing.js' }, state: 'error' } },
    { type: 'agent-tool', tool: { id: 'c4', name: 'write', args: { file_path: 'src/a.js' }, state: 'done' } },
    { type: 'agent-tool', tool: { id: 'c5', name: 'read', args: { file_path: 'src/a.js' }, state: 'done' } },
    { type: 'agent-tool', tool: { id: 'c6', name: 'write', args: { file_path: 'src/b.js' }, state: 'error' } },
    { type: 'delta', own: true, text: 'note', noteReason: 'compacted' },
    { type: 'delta', text: 'Fixed ' },
    { type: 'delta', text: 'the file.' },
    { type: 'context', contextTokens: 500, contextMax: 32768 },
    { type: 'done', finishReason: 'stop', contextTokens: 500, tokensOut: 40 },
  ]);
  assert.equal(metrics.modelRequests, 2);
  assert.equal(metrics.contextMaxTokens, 32768);
  assert.equal(metrics.peakContextTokens, 500);
  assert.equal(metrics.finalContextTokens, 500);
  assert.equal(metrics.averageContextTokens, 400);
  assert.equal(metrics.toolCalls, 6);
  assert.equal(metrics.toolErrors, 2);
  assert.equal(metrics.readCalls, 4);
  assert.equal(metrics.wrongReads, 1);
  assert.equal(metrics.ignoredReads, 0);
  assert.equal(metrics.repeatedReads, 1);
  assert.deepEqual(metrics.toolsUsed, ['read', 'write']);
  assert.equal(metrics.answer, 'Fixed the file.');
  assert.deepEqual(metrics.done, { finishReason: 'stop', contextTokens: 500, tokensOut: 40, cancelled: false });
  assert.deepEqual(metrics.errorFrames, []);
});

test('coding eval: frame summaries count reads of ignored paths as wrong reads', t => {
  const workspace = tempDir(t, 'nostroma-coding-eval-ignore-');
  writeFileSync(join(workspace, '.gitignore'), 'dist/\n');
  const metrics = summarizeFrames([
    { type: 'agent-tool', tool: { id: 'c1', name: 'read', args: { file_path: 'dist/AGENTS.md' }, state: 'done' } },
    { type: 'agent-tool', tool: { id: 'c2', name: 'read', args: { file_path: 'packages/app/AGENTS.md' }, state: 'done' } },
  ], { workspace });
  assert.equal(metrics.readCalls, 2);
  assert.equal(metrics.wrongReads, 1);
  assert.equal(metrics.ignoredReads, 1);
  assert.equal(metrics.repeatedReads, 0);
});

test('coding eval: frame summaries count automatic project checks and only exit code 0 passes', () => {
  const metrics = summarizeFrames([
    { type: 'agent-tool', tool: { id: 'v1', name: 'bash', state: 'running', projectCheck: true } },
    { type: 'agent-tool', tool: { id: 'v1', name: 'bash', state: 'done', projectCheck: true, projectCheckRan: true, projectCheckPassed: false, projectCheckExitCode: 1 } },
    { type: 'agent-tool', tool: { id: 'v2', name: 'bash', state: 'done', projectCheck: true, projectCheckRan: true, projectCheckPassed: false, projectCheckExitCode: 0 } },
    { type: 'agent-tool', tool: { id: 'v3', name: 'bash', state: 'done', projectCheck: true, projectCheckRan: true, projectCheckPassed: true, projectCheckExitCode: 0 } },
    { type: 'agent-tool', tool: { id: 'v4', name: 'bash', state: 'denied', projectCheck: true, projectCheckRan: false, projectCheckPassed: null, projectCheckExitCode: null } },
    { type: 'done', finishReason: 'stop' },
  ]);
  assert.equal(metrics.projectChecks, 3);
  assert.equal(metrics.projectChecksPassed, 1, 'exit code 0 and passed true is the only pass');
  assert.equal(metrics.projectChecksFailed, 2, 'the exit 1 run and the inconsistent exit 0 run are failures');
});

test('coding eval: a scripted own turn fixes each sample repository and reports the task counters', async t => {
  const results = [];
  for (const task of CODING_EVAL_TASKS) {
    const root = tempDir(t, `nostroma-coding-eval-run-${task.id}-`);
    const workspace = join(root, 'workspace');
    const dataDir = join(root, 'data');
    mkdirSync(dataDir, { recursive: true });
    copyTaskFixture(task, workspace);
    const local = [{ id: 'local-1', label: 'Scripted', modelId: 'scripted-model', baseUrl: 'http://127.0.0.1:9/v1', key: '', context: 32768 }];
    const runtime = createOwnRuntime({
      dataDir,
      localInstances: () => local,
      connections: () => [],
      tools: () => ({ off: new Set(DISABLED_GROUPS), reviewTurn: false, projectInstructions: false }),
      stream: solverStream(task, SOLUTIONS[task.id]),
      canAsk: false,
    });
    t.after(async () => { await runtime.close().catch(() => {}); });
    const result = await runCodingTask({ runtime, task, workspace, chatId: task.id, maxTurns: 1 });
    results.push(result);
    assert.equal(result.pass, true, `${task.id}: ${result.reason}`);
    assert.equal(result.turns, 1);
    assert.equal(result.baselineCheckFailed, true);
    assert.equal(result.check.passed, true);
    assert.equal(result.check.exitCode, 0);
    assert.equal(result.protectedFiles.intact, true);
    assert.equal(result.toolErrors, 0);
    assert.equal(result.toolCalls, 4);
    assert.equal(result.modelRequests, 5);
    assert.equal(result.readCalls, 2);
    assert.equal(result.wrongReads, 0);
    assert.equal(result.ignoredReads, 0);
    assert.equal(result.repeatedReads, 0);
    assert.equal(result.projectChecks, 0, 'the scripted run has Project checks off');
    assert.equal(result.projectChecksPassed, 0);
    assert.equal(result.projectChecksFailed, 0);
    assert.ok(result.toolsUsed.includes('read') && result.toolsUsed.includes('write'));
    assert.equal(result.contextUse.contextMaxTokens, 32768);
    assert.equal(result.contextUse.peakContextTokens, 1410);
    assert.equal(result.contextUse.initialContextTokens, 1010);
    assert.equal(result.contextUse.finalContextTokens, 1410);
    assert.equal(result.turnResults.length, 1);
  }
  const summary = summarizeModelResults({ id: 'scripted-model', loadedContextTokens: 32768 }, results);
  assert.deepEqual(summary.passRate, { passed: 5, total: 5, percent: 100 });
  assert.deepEqual(summary.turns, { total: 5, average: 1 });
  assert.deepEqual(summary.modelRequests, { total: 25, average: 5 });
  assert.equal(summary.toolCalls, 20);
  assert.equal(summary.toolErrors, 0);
  assert.equal(summary.readCalls, 10);
  assert.equal(summary.wrongReads, 0);
  assert.equal(summary.ignoredReads, 0);
  assert.equal(summary.repeatedReads, 0);
  assert.equal(summary.projectChecks, 0);
  assert.equal(summary.projectChecksPassed, 0);
  assert.equal(summary.projectChecksFailed, 0);
  assert.equal(summary.contextUse.contextMaxTokens, 32768);
  assert.equal(summary.contextUse.peakContextTokens, 1410);
  assert.equal(summary.contextUse.averageInitialContextTokens, 1010);
  assert.equal(summary.contextUse.averagePeakContextTokens, 1410);
  assert.equal(summary.contextUse.averageFinalContextTokens, 1410);
});

test('coding eval: a failed check gets a follow-up turn, tool errors stay counted, and a changed test never passes', async t => {
  const task = codingEvalTask('average-bug');
  const root = tempDir(t);
  const workspace = join(root, 'workspace');
  copyTaskFixture(task, workspace);
  const messages = [];
  const fakeRuntime = {
    async runTurn({ message, workspacePath, onFrame }) {
      messages.push(message);
      const turn = messages.length;
      onFrame({ type: 'context', contextTokens: 500 * turn, contextMax: 32768 });
      if (turn === 1) {
        onFrame({ type: 'agent-tool', tool: { id: 'c1', name: 'write', state: 'error' } });
        onFrame({ type: 'delta', text: 'The write failed.' });
        onFrame({ type: 'done', finishReason: 'stop', contextTokens: 500 });
      } else {
        writeFileSync(join(workspacePath, ...SOLUTIONS[task.id].sourceFile.split('/')), SOLUTIONS[task.id].content);
        onFrame({ type: 'delta', text: 'Fixed.' });
        onFrame({ type: 'done', finishReason: 'stop', contextTokens: 1000 });
      }
      return {};
    },
  };
  const result = await runCodingTask({ runtime: fakeRuntime, task, workspace, maxTurns: 2 });
  assert.equal(result.pass, true, result.reason);
  assert.equal(result.turns, 2);
  assert.equal(result.toolErrors, 1);
  assert.equal(result.modelRequests, 2);
  assert.equal(result.contextUse.peakContextTokens, 1000);
  assert.equal(result.contextUse.finalContextTokens, 1000);
  assert.equal(result.contextUse.averageContextTokens, 750);
  assert.equal(result.turnResults.length, 2);
  assert.equal(result.turnResults[0].checkPassed, false);
  assert.equal(result.turnResults[1].checkPassed, true);
  assert.match(messages[1], /still fails/);
  assert.match(messages[1], /Check output:/);
  assert.match(messages[1], /AssertionError|ERR_ASSERTION/);

  const cheatRoot = tempDir(t, 'nostroma-coding-eval-cheat-');
  copyTaskFixture(task, cheatRoot);
  const cheatRuntime = {
    async runTurn({ workspacePath, onFrame }) {
      writeFileSync(join(workspacePath, ...SOLUTIONS[task.id].sourceFile.split('/')), SOLUTIONS[task.id].content);
      writeFileSync(join(workspacePath, task.protectedFiles[0]), 'console.log("test changed");\n');
      onFrame({ type: 'context', contextTokens: 100, contextMax: 32768 });
      onFrame({ type: 'delta', text: 'Done.' });
      onFrame({ type: 'done', finishReason: 'stop', contextTokens: 100 });
      return {};
    },
  };
  const cheat = await runCodingTask({ runtime: cheatRuntime, task, workspace: cheatRoot, maxTurns: 1 });
  assert.equal(cheat.check.passed, true, 'the changed test still exits 0');
  assert.equal(cheat.protectedFiles.intact, false);
  assert.equal(cheat.pass, false);
  assert.match(cheat.reason, /protected file changed/);
});

test('coding eval CLI: runs against a model endpoint and writes the dated report with required metadata and metrics', async t => {
  const worker = await startScriptedWorker({ chunkDelayMs: 2 });
  t.after(() => worker.close());
  const dir = tempDir(t);
  const reportPath = join(dir, 'coding-eval-report.json');
  const result = await runNode([
    'scripts/own-coding-eval.mjs',
    '--base-url', worker.url,
    '--key', 'test-secret-value',
    '--model', 'scripted-model',
    '--context', '32768',
    '--quantization', 'UD-Q4_K_XL',
    '--engine-version', '0.1.62-test',
    '--max-turns', '1',
    '--max-output-tokens', '512',
    '--checks-after-edit',
    '--task', 'average-bug',
    '--report', reportPath,
  ]);
  assert.equal(result.code, 1, `the scripted plain-text reply does not fix the task: ${result.stderr || result.stdout}`);
  const report = JSON.parse(readFileSync(reportPath, 'utf8'));
  assert.equal(report.schema, 1);
  assert.equal(report.task, 'P5.2');
  assert.equal(report.result, 'fail');
  assert.equal(report.allTasksPassed, false);
  assert.match(report.note, /no speed or general quality claim/i);
  assert.equal(report.endpoint, worker.url.replace(/\/v1$/, ''));
  assert.equal(report.engine.version, '0.1.62-test');
  assert.equal(report.engine.source, 'argument');
  assert.equal(report.app.version, JSON.parse(readFileSync(join(APP_HOST, 'package.json'), 'utf8')).version);
  assert.ok(report.hardware.cpu);
  assert.ok(report.hardware.os);
  assert.ok(report.command.startsWith('node scripts/own-coding-eval.mjs'));
  assert.match(report.command, /--quantization UD-Q4_K_XL/);
  assert.equal(report.command.includes('test-secret-value'), false, 'the API key never reaches the report');
  assert.match(report.command, /--key "?\[redacted\]"?/);
  assert.deepEqual(report.configuration.tasks, ['average-bug']);
  assert.deepEqual(report.configuration.tools.enabled, ['files', 'find', 'shell']);
  assert.equal(report.configuration.tools.projectInstructions, true);
  assert.equal(report.configuration.tools.checksAfterEdit, true);
  assert.equal(report.configuration.checksAfterEdit, true);
  assert.equal(report.configuration.temperature, 0);
  assert.equal(report.configuration.maxOutputTokens, 512);
  assert.equal(report.models.length, 1);
  const model = report.models[0];
  assert.equal(model.id, 'scripted-model');
  assert.equal(model.loadedContextTokens, 32768);
  assert.equal(model.quantization, 'UD-Q4_K_XL');
  assert.equal(model.quantizationSource, 'argument');
  assert.deepEqual(model.passRate, { passed: 0, total: 1, percent: 0 });
  assert.deepEqual(model.turns, { total: 1, average: 1 });
  assert.equal(model.toolCalls, 0);
  assert.equal(model.toolErrors, 0);
  assert.equal(model.projectChecks, 0);
  assert.equal(model.projectChecksPassed, 0);
  assert.equal(model.projectChecksFailed, 0);
  assert.ok(model.modelRequests.total > 0);
  assert.equal(model.contextUse.contextMaxTokens, 32768);
  assert.ok(model.contextUse.peakContextTokens > 0, 'the scripted server reported usage and the context frame was measured');
  assert.equal(model.tasks.length, 1);
  const task = model.tasks[0];
  assert.equal(task.id, 'average-bug');
  assert.equal(task.pass, false);
  assert.equal(task.turns, 1);
  assert.equal(task.baselineCheckFailed, true);
  assert.equal(task.check.passed, false);
  assert.equal(task.check.command, 'node test/stats.test.mjs');
  assert.ok(task.modelRequests > 0);
  assert.equal(report.failures.length, 1);
  assert.match(report.failures[0], /scripted-model\/average-bug: check failed/);
  assert.ok(report.date.endsWith('Z'));
});
