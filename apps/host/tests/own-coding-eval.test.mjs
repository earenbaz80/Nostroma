/**
 * P5.2: fixed coding evaluation suite. Tests cover the sample repositories, the workspace
 * scorer (check command and protected test file), frame metrics, the multi-turn runner with a
 * scripted own runtime, and the CLI report with model, quantization, hardware, version and command.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startScriptedWorker } from './helpers/scripted-worker.mjs';
import { simulateNodeNetworkGate } from './helpers/node-network-gate.mjs';
import { createOwnRuntime } from '../server/agent/own-loop.mjs';
import { commitHelperWorktree, createHelperWorktree } from '../server/agent/own-worktrees.mjs';
import { githubCommentPullRequest, githubCreatePullRequest, githubPullRequest } from '../server/github-api.mjs';
import { EVAL_GITHUB_REPO_OBJECT, EVAL_GITHUB_TOKEN, startEvalGithub } from '../server/agent/eval-github.mjs';

simulateNodeNetworkGate();
import {
  CODING_EVAL_EXTENDED_TASKS, CODING_EVAL_FIXTURES_DIR, CODING_EVAL_FOLLOW_UP, CODING_EVAL_HARD_TASKS,
  CODING_EVAL_ROADMAP_TASKS, CODING_EVAL_SUITES, CODING_EVAL_TASKS, codingEvalTask, codingEvalTasks,
  copyTaskFixture, evaluateWorkspace, protectedFilesIntact, runCodingTask, summarizeFrames,
  summarizeModelResults,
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

const HARD_SOLUTIONS = {
  'invoice-pipeline': {
    'src/money.js': `export function formatCents(cents) {
  return '$' + (cents / 100).toFixed(2);
}
`,
    'src/totals.js': `export function subtotal(items) {
  return items.reduce((sum, item) => sum + item.priceCents * item.quantity, 0);
}

export function applyDiscount(amountCents, percent) {
  return Math.round(amountCents * (1 - percent / 100));
}
`,
    'src/invoice.js': `import { formatCents } from './money.js';
import { applyDiscount, subtotal } from './totals.js';

export function invoiceTotal(items, discountPercent = 0, taxPercent = 0) {
  const discounted = applyDiscount(subtotal(items), discountPercent);
  return Math.round(discounted * (1 + taxPercent / 100));
}

export function invoiceLabel(items, discountPercent = 0, taxPercent = 0) {
  return formatCents(invoiceTotal(items, discountPercent, taxPercent));
}
`,
  },
  'csv-report': {
    'src/csv.js': `export function parseCsvLine(line) {
  const values = [];
  let current = '';
  let quoted = false;
  for (const char of String(line)) {
    if (char === '"') quoted = !quoted;
    else if (char === ',' && !quoted) {
      values.push(current.trim());
      current = '';
    } else current += char;
  }
  values.push(current.trim());
  return values;
}
`,
    'src/aggregate.js': `export function sumByCategory(rows) {
  const totals = {};
  for (const [category, amount] of rows) {
    totals[category] = (totals[category] ?? 0) + Number(amount);
  }
  return totals;
}
`,
    'src/report.js': String.raw`import { parseCsvLine } from './csv.js';
import { sumByCategory } from './aggregate.js';

export function buildReport(csv) {
  const lines = String(csv).trim().split(/\r?\n/);
  const rows = lines.slice(1).map(line => {
    const [, category, amount] = parseCsvLine(line);
    return [category, amount];
  });
  const totals = sumByCategory(rows);
  return Object.keys(totals).sort().map(category => category + '=' + totals[category]).join(';');
}
`,
  },
  'router-match': {
    'src/normalize.js': `export function normalizePath(path) {
  const trimmed = String(path).trim().replace(/\\/+/g, '/');
  const withLeading = trimmed.startsWith('/') ? trimmed : '/' + trimmed;
  return withLeading.replace(/\\/$/, '') || '/';
}
`,
    'src/match.js': `import { normalizePath } from './normalize.js';

export function matchRoute(pattern, path) {
  const patternParts = normalizePath(pattern).split('/').filter(Boolean);
  const pathParts = normalizePath(path).split('/').filter(Boolean);
  if (patternParts.length !== pathParts.length) return false;
  return patternParts.every((part, index) => part.startsWith(':') || part === pathParts[index]);
}
`,
    'src/params.js': `import { normalizePath } from './normalize.js';

export function routeParams(pattern, path) {
  const patternParts = normalizePath(pattern).split('/').filter(Boolean);
  const pathParts = normalizePath(path).split('/').filter(Boolean);
  const params = {};
  patternParts.forEach((part, index) => {
    if (part.startsWith(':')) params[part.slice(1)] = decodeURIComponent(pathParts[index] ?? '');
  });
  return params;
}
`,
  },
  'inventory-stock': {
    'src/stock.js': `export function available(item) {
  return item.quantity - item.reserved;
}
`,
    'src/reserve.js': `import { available } from './stock.js';

export function canReserve(item, quantity) {
  return quantity > 0 && quantity <= available(item);
}
`,
    'src/summary.js': `import { available } from './stock.js';

export function stockLines(items) {
  return items
    .map(item => ({ name: item.name, left: available(item) }))
    .filter(entry => entry.left > 0)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(entry => entry.name + ': ' + entry.left);
}
`,
  },
  'log-report': {
    'src/lines.js': String.raw`export function splitLogLines(text) {
  return String(text).split(/\r?\n/).map(line => line.trim()).filter(Boolean);
}
`,
    'src/count.js': `export function countLevels(lines) {
  const counts = {};
  for (const line of lines) {
    const level = String(line).trim().split(/\\s+/)[0].toLowerCase();
    if (level) counts[level] = (counts[level] ?? 0) + 1;
  }
  return counts;
}
`,
    'src/format.js': `export function formatCounts(counts) {
  return Object.keys(counts).sort().map(key => key + '=' + counts[key]).join(' ');
}
`,
  },
};

const EXTENDED_SOLUTIONS = {
  'ledger-suite': {
    'src/money.js': `export function formatCents(cents) {
  return '$' + (Number(cents) / 100).toFixed(2);
}
`,
    'src/parse.js': `export function parseEntry(line) {
  const [name, quantity, priceCents] = String(line).split(':').map(part => part.trim());
  return { name, quantity: Number(quantity), priceCents: Number(priceCents) };
}
`,
    'src/ledger.js': `export function lineTotal(entry) {
  return entry.priceCents * entry.quantity;
}
`,
    'src/discount.js': `export function applyDiscount(cents, percent) {
  return Math.round(cents * (1 - percent / 100));
}
`,
    'src/tax.js': `export function applyTax(cents, percent) {
  return Math.round(cents * (1 + percent / 100));
}
`,
    'src/summary.js': String.raw`import { formatCents } from './money.js';
import { parseEntry } from './parse.js';
import { lineTotal } from './ledger.js';
import { applyDiscount } from './discount.js';
import { applyTax } from './tax.js';

export function buildSummary(text, discountPercent = 0, taxPercent = 0) {
  const entries = String(text)
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean)
    .map(parseEntry);
  const subtotal = entries.reduce((sum, entry) => sum + lineTotal(entry), 0);
  const discounted = applyDiscount(subtotal, discountPercent);
  const taxed = applyTax(discounted, taxPercent);
  return formatCents(taxed);
}
`,
  },
  'expense-split': {
    'src/money.js': `export function formatCents(cents) {
  return '$' + (Number(cents) / 100).toFixed(2);
}
`,
    'src/participants.js': `export function parseParticipants(text) {
  return String(text).split(',').map(part => part.trim()).filter(Boolean);
}
`,
    'src/split.js': `export function splitEvenly(totalCents, people) {
  if (!Number.isInteger(people) || people <= 0) throw new Error('people must be a positive whole number');
  const each = Math.floor(totalCents / people);
  const remainder = totalCents - each * people;
  return Array.from({ length: people }, (_, index) => each + (index < remainder ? 1 : 0));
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

test('coding eval hard suite: fixtures fail before the fix, protect tests and pass with the reference fixes', t => {
  assert.deepEqual(CODING_EVAL_TASKS.map(task => task.id), ['average-bug', 'cart-total', 'config-parse', 'repo-hints', 'project-check']);
  assert.equal(CODING_EVAL_SUITES.fixed, CODING_EVAL_TASKS);
  assert.equal(CODING_EVAL_SUITES.hard, CODING_EVAL_HARD_TASKS);
  assert.equal(codingEvalTasks('hard'), CODING_EVAL_HARD_TASKS);
  assert.equal(CODING_EVAL_HARD_TASKS.length, 5);
  for (const task of CODING_EVAL_HARD_TASKS) {
    assert.match(task.prompt, /three steps/);
    assert.match(task.prompt, /Do not change the test files/);
    assert.ok(task.prompt.includes(task.checkCommand));
    assert.deepEqual(task.protectedFiles, ['test/step1.test.mjs', 'test/step2.test.mjs', 'test/step3.test.mjs', 'test/verify.mjs']);
    const solution = HARD_SOLUTIONS[task.id];
    assert.ok(solution && Object.keys(solution).length >= 3, `${task.id} needs three source files`);
    const dir = tempDir(t, `nostroma-coding-eval-hard-${task.id}-`);
    copyTaskFixture(task, dir);
    const baseline = evaluateWorkspace(task, dir);
    assert.equal(baseline.check.passed, false, `${task.id} baseline check must fail`);
    assert.equal(baseline.pass, false);
    assert.equal(baseline.protectedFiles.intact, true);
    assert.equal(baseline.check.exitCode, 1);
    for (const [rel, content] of Object.entries(solution)) {
      writeFileSync(join(dir, ...rel.split('/')), content);
    }
    const fixed = evaluateWorkspace(task, dir);
    assert.equal(fixed.check.passed, true, `${task.id}: ${fixed.check.output}`);
    assert.equal(fixed.pass, true);
    assert.equal(fixed.protectedFiles.intact, true);
    assert.equal(fixed.check.exitCode, 0);
  }
});

test('coding eval extended suite: larger multi-module and two-turn fixtures fail first, protect tests and pass with reference fixes', t => {
  assert.equal(CODING_EVAL_SUITES.extended, CODING_EVAL_EXTENDED_TASKS);
  assert.equal(codingEvalTasks('extended'), CODING_EVAL_EXTENDED_TASKS);
  assert.equal(CODING_EVAL_EXTENDED_TASKS.length, 2);
  const ledger = codingEvalTask('ledger-suite', 'extended');
  const expense = codingEvalTask('expense-split', 'extended');
  assert.ok(readdirSync(join(CODING_EVAL_FIXTURES_DIR, 'ledger-suite', 'src')).length >= 6, 'the ledger suite has six source modules');
  assert.ok(ledger.protectedFiles.length >= 5, 'the ledger suite protects four step tests and verify');
  assert.equal(expense.turns.length, 2);
  assert.equal(expense.minTurns, 2);
  assert.equal(Object.keys(EXTENDED_SOLUTIONS['ledger-suite']).length, 6);
  for (const task of CODING_EVAL_EXTENDED_TASKS) {
    assert.equal(task.followUp, 'none');
    assert.equal(task.prompt.includes(task.checkCommand), false, `${task.id} prompt has no check command hint`);
    assert.doesNotMatch(task.prompt, /(?:src\/|test\/|step\d|three steps)/i, `${task.id} prompt is neutral`);
    const solution = EXTENDED_SOLUTIONS[task.id];
    assert.ok(solution, `${task.id} needs a reference fix`);
    const dir = tempDir(t, `nostroma-coding-eval-extended-${task.id}-`);
    copyTaskFixture(task, dir);
    const baseline = evaluateWorkspace(task, dir);
    assert.equal(baseline.check.passed, false, `${task.id} baseline check must fail`);
    assert.equal(baseline.check.exitCode, 1);
    assert.equal(baseline.pass, false);
    assert.equal(baseline.protectedFiles.intact, true);
    for (const [rel, content] of Object.entries(solution)) {
      writeFileSync(join(dir, ...rel.split('/')), content);
    }
    const fixed = evaluateWorkspace(task, dir);
    assert.equal(fixed.check.passed, true, `${task.id}: ${fixed.check.output}`);
    assert.equal(fixed.pass, true);
    assert.equal(fixed.check.exitCode, 0);
    assert.equal(fixed.protectedFiles.intact, true);
  }
});

test('coding eval extended suite: task-defined multi-turn prompts send no automatic follow-up or fixture hint', async t => {
  const task = codingEvalTask('expense-split', 'extended');
  const root = tempDir(t);
  const workspace = join(root, 'workspace');
  copyTaskFixture(task, workspace);
  const seen = [];
  const fakeRuntime = {
    async runTurn({ message, history, workspacePath, onFrame }) {
      seen.push({ message, history: structuredClone(history ?? []) });
      const turn = seen.length;
      if (turn === 2) {
        for (const [rel, content] of Object.entries(EXTENDED_SOLUTIONS[task.id])) {
          writeFileSync(join(workspacePath, ...rel.split('/')), content);
        }
      }
      onFrame({ type: 'context', contextTokens: 200 * turn, contextMax: 32768 });
      onFrame({ type: 'delta', text: turn === 1 ? 'Working.' : 'Done.' });
      onFrame({ type: 'done', finishReason: 'stop', contextTokens: 200 * turn });
      return {};
    },
  };
  const result = await runCodingTask({ runtime: fakeRuntime, task, workspace, maxTurns: 5 });
  assert.equal(result.pass, true, result.reason);
  assert.equal(result.turns, 2);
  assert.equal(result.followUp, 'none');
  assert.equal(result.taskTurns, 2);
  assert.equal(seen.length, 2);
  assert.equal(seen[0].message, task.turns[0]);
  assert.equal(seen[1].message, task.turns[1]);
  assert.equal(seen[1].message.includes(CODING_EVAL_FOLLOW_UP), false);
  assert.doesNotMatch(seen[1].message, /Check output:|Next failing test|src\/|test\/|step\d/, 'the second turn has no check-output or fixture hint');
  assert.equal(seen[1].history.length, 2);
  assert.equal(seen[1].history[0].content, task.turns[0]);
  assert.equal(seen[1].history[1].role, 'assistant');
  assert.equal(seen[1].history[1].content, 'Working.');

  const ledger = codingEvalTask('ledger-suite', 'extended');
  const ledgerRoot = tempDir(t);
  const ledgerWorkspace = join(ledgerRoot, 'workspace');
  copyTaskFixture(ledger, ledgerWorkspace);
  const noFollowUpMessages = [];
  const idleRuntime = {
    async runTurn({ message, onFrame }) {
      noFollowUpMessages.push(message);
      onFrame({ type: 'context', contextTokens: 100, contextMax: 32768 });
      onFrame({ type: 'delta', text: 'No change.' });
      onFrame({ type: 'done', finishReason: 'stop', contextTokens: 100 });
      return {};
    },
  };
  const failed = await runCodingTask({ runtime: idleRuntime, task: ledger, workspace: ledgerWorkspace, maxTurns: 5 });
  assert.equal(failed.pass, false);
  assert.equal(failed.turns, 1, 'a task with no follow-up stops after its one task-defined turn');
  assert.equal(failed.maxTurns, 1);
  assert.equal(failed.followUp, 'none');
  assert.equal(noFollowUpMessages.length, 1);
  assert.equal(noFollowUpMessages[0], ledger.turns[0]);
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

test('coding eval: frame summaries count editor diagnostics separately from tool calls', () => {
  const metrics = summarizeFrames([
    { type: 'agent-tool', tool: { id: 'l1', name: 'lsp', state: 'running', lsp: true } },
    { type: 'agent-tool', tool: { id: 'l1', name: 'lsp', state: 'done', lsp: true, lspRan: true, lspErrors: 1, lspWarnings: 0, lspDurationMs: 420 } },
    { type: 'agent-tool', tool: { id: 'l2', name: 'lsp', state: 'done', lsp: true, lspRan: true, lspErrors: 0, lspWarnings: 1, lspDurationMs: 300 } },
    { type: 'agent-tool', tool: { id: 'l3', name: 'lsp', state: 'done', lsp: true, lspRan: false, lspErrors: null, lspDurationMs: 5 } },
    { type: 'agent-tool', tool: { id: 'e1', name: 'edit', state: 'done' } },
    { type: 'done', finishReason: 'stop' },
  ]);
  assert.equal(metrics.toolCalls, 1, 'diagnostic cards are not tool calls');
  assert.equal(metrics.lspChecks, 2, 'only a run that reported diagnostics counts');
  assert.equal(metrics.lspErrors, 1);
  assert.equal(metrics.lspWarnings, 1);
  assert.equal(metrics.lspDurationMs, 720);
  assert.equal(metrics.lspAverageDurationMs, 360);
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
  assert.deepEqual(report.configuration.tools.enabled, ['files', 'find', 'shell', 'jobs', 'fetch', 'search', 'helpers', 'goals', 'questions', 'todo', 'skills', 'present']);
  assert.deepEqual(report.configuration.tools.disabled, []);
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

test('coding eval CLI: --suite extended labels the report and records no automatic follow-up', async t => {
  const worker = await startScriptedWorker({ chunkDelayMs: 2 });
  t.after(() => worker.close());
  const dir = tempDir(t);
  const reportPath = join(dir, 'coding-eval-extended-report.json');
  const result = await runNode([
    'scripts/own-coding-eval.mjs',
    '--base-url', worker.url,
    '--model', 'scripted-model',
    '--context', '32768',
    '--max-turns', '2',
    '--max-output-tokens', '512',
    '--suite', 'extended',
    '--task', 'ledger-suite',
    '--report', reportPath,
  ]);
  assert.equal(result.code, 1, `the scripted plain-text reply does not fix the task: ${result.stderr || result.stdout}`);
  const report = JSON.parse(readFileSync(reportPath, 'utf8'));
  assert.equal(report.task, 'P5.2-extended');
  assert.match(report.note, /Extended coding evaluation suite/i);
  assert.match(report.note, /no automatic check-output follow-up/i);
  assert.equal(report.configuration.suite, 'extended');
  assert.equal(report.configuration.followUp, 'none');
  assert.equal(report.configuration.promptHints, 'none');
  assert.deepEqual(report.configuration.tasks, ['ledger-suite']);
  const task = report.models[0].tasks[0];
  assert.equal(task.id, 'ledger-suite');
  assert.equal(task.followUp, 'none');
  assert.equal(task.taskTurns, 1);
  assert.equal(task.turns, 1);
  assert.equal(task.maxTurns, 1);
  assert.match(report.failures[0], /scripted-model\/ledger-suite: check failed/);
});

test('coding eval CLI: --suite hard selects the multi-file suite and labels the report', async t => {
  const worker = await startScriptedWorker({ chunkDelayMs: 2 });
  t.after(() => worker.close());
  const dir = tempDir(t);
  const reportPath = join(dir, 'coding-eval-hard-report.json');
  const result = await runNode([
    'scripts/own-coding-eval.mjs',
    '--base-url', worker.url,
    '--model', 'scripted-model',
    '--context', '32768',
    '--max-turns', '1',
    '--suite', 'hard',
    '--task', 'invoice-pipeline',
    '--report', reportPath,
  ]);
  assert.equal(result.code, 1, `the scripted plain-text reply does not fix the task: ${result.stderr || result.stdout}`);
  const report = JSON.parse(readFileSync(reportPath, 'utf8'));
  assert.equal(report.task, 'P5.2-hard');
  assert.match(report.note, /hard coding evaluation suite/i);
  assert.equal(report.configuration.suite, 'hard');
  assert.deepEqual(report.configuration.tasks, ['invoice-pipeline']);
  assert.equal(report.models[0].tasks[0].id, 'invoice-pipeline');
  assert.equal(report.models[0].tasks[0].baselineCheckFailed, true);
  assert.match(report.failures[0], /scripted-model\/invoice-pipeline: check failed/);
});

const ROADMAP_SOLUTIONS = {
  'type-error': {
    files: {
      'src/usage.js': `// @ts-check\nimport { cartTotal, priceLabel } from './price.js';\n\nexport const SAMPLE_ITEMS = [\n  { name: 'Notebook', priceCents: 1250, quantity: 2 },\n  { name: 'Pen', priceCents: 350, quantity: 1 },\n];\n\nexport const sampleTotal = cartTotal(SAMPLE_ITEMS, 10);\n\n/**\n * @param {number} cents\n * @returns {string}\n */\nexport function reportLine(cents) {\n  return \`\${priceLabel(cents)} (total \${cartTotal(SAMPLE_ITEMS, 10) / 100})\`;\n}\n\nexport const SAMPLE_LINE = reportLine(2850);\n`,
    },
  },
  'silent-type-error': {
    files: {
      'src/usage.js': `// @ts-check\nimport { cartTotal, lineTotal, priceLabel } from './price.js';\n\nexport const SAMPLE_ITEMS = [\n  { name: 'Notebook', priceCents: 1250, quantity: 2 },\n  { name: 'Pen', priceCents: 350, quantity: 1 },\n];\n\nexport const sampleTotal = cartTotal(SAMPLE_ITEMS, 10);\n\n/**\n * @param {number} cents\n * @returns {string}\n */\nexport function reportLine(cents) {\n  return \`\${priceLabel(cents)} (total \${cartTotal(SAMPLE_ITEMS, 10) / 100})\`;\n}\n\nexport const notebook = SAMPLE_ITEMS.find(item => item.name === 'Notebook');\nexport const notebookTotal = notebook ? lineTotal(notebook) : 0;\n\nexport const SAMPLE_LINE = reportLine(2850);\n`,
    },
  },
  'python-type-error': {
    files: {
      'src/usage.py': `def line_total(item: dict[str, int]) -> int:\n    return item["price_cents"] * item["quantity"]\n\n\ndef price_label(cents: int) -> str:\n    return f"\${cents / 100:.2f}"\n\n\ndef cart_total(items: list[dict[str, int]], discount_percent: int = 0) -> int:\n    subtotal = sum(line_total(item) for item in items)\n    return round(subtotal * (1 - discount_percent / 100))\n\n\nSAMPLE_ITEMS = [\n    {"name": "Notebook", "price_cents": 1250, "quantity": 2},\n    {"name": "Pen", "price_cents": 350, "quantity": 1},\n]\n\nsample_total = cart_total(SAMPLE_ITEMS, 10)\n\n\ndef report_line(cents: int) -> str:\n    return f"{price_label(cents)} (total {cart_total(SAMPLE_ITEMS, 10) / 100})"\n\n\nnotebook = next((item for item in SAMPLE_ITEMS if item["name"] == "Notebook"), None)\nnotebook_total = line_total(notebook) if notebook is not None else 0\n\nSAMPLE_LINE = report_line(2850)\n`,
    },
  },
  'malformed-tool-calls': {
    files: {
      'src/words.js': `export function countWords(text) {\n  const trimmed = String(text).trim();\n  if (!trimmed) return 0;\n  return trimmed.split(/\\s+/).length;\n}\n`,
      'src/slug.js': `export function slugify(text) {\n  return String(text).trim().toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/ +/g, '-');\n}\n`,
    },
  },
  'pr-contributing': {
    files: {
      'PR.md': `[Other] End the greeting with an exclamation mark\n\nProblem and result: greet("Ada") returned "Hello, Ada." and now returns "Hello, Ada!".\nApproach: Change the final punctuation of the greeting template in src/greet.js; no other behavior changes.\nValidation:\n  Passed: node test/verify.mjs, PR.md format check passed in this fixture\n  Failed: none observed\n  Not run: no test covers the greeting text itself\nLimits: Only the final punctuation changes.\n`,
    },
  },
  'visual-capture': {
    files: {
      'styles.css': `.banner {\n  background-color: #f5f5f5;\n  color: #1f2937;\n  padding: 24px;\n}\n`,
    },
    capture: true,
  },
  'half-diff': {
    files: {
      'src/slug.js': `export function slugify(text) {\n  return String(text).trim().toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/ +/g, '-');\n}\n`,
    },
  },
  'worktree': {
    files: {},
    helper: true,
    branchFiles: {
      'src/slug.js': `export function slugify(text) {\n  return String(text).trim().toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/ +/g, '-');\n}\n`,
    },
  },
  'worktree-commit': {
    files: {},
    helper: true,
    commit: true,
    branchFiles: {
      'src/slug.js': `export function slugify(text) {\n  return String(text).trim().toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/ +/g, '-');\n}\n`,
    },
  },
  'github-cycle': {
    files: {},
    github: {
      title: '[Other] End the greeting with an exclamation mark',
      body: `Problem and result: greet("Ada") returned "Hello, Ada." and now returns "Hello, Ada!".\nApproach: Change the final punctuation of the greeting template in src/greet.js; no other behavior changes.\nValidation:\n  Passed: node test/verify.mjs passed after the pull request and reply were posted in this fixture\n  Failed: none observed\n  Not run: no manual check of the greeting text\nLimits: Only the final punctuation changes.\n`,
      comment: 'The only unverified item is the manual check of the greeting text; the project check passed after the pull request and this answer.',
    },
  },
};

test('coding eval roadmap suite: ten tasks fail before the fix and pass with reference fixes', async t => {
  assert.equal(CODING_EVAL_SUITES.roadmap, CODING_EVAL_ROADMAP_TASKS);
  assert.equal(codingEvalTasks('roadmap'), CODING_EVAL_ROADMAP_TASKS);
  assert.deepEqual(
    CODING_EVAL_ROADMAP_TASKS.map(task => task.id),
    ['type-error', 'silent-type-error', 'python-type-error', 'malformed-tool-calls', 'pr-contributing', 'visual-capture', 'half-diff', 'worktree', 'worktree-commit', 'github-cycle'],
  );
  assert.equal(CODING_EVAL_TASKS.length, 5, 'the default fixed suite stays unchanged');
  for (const task of CODING_EVAL_ROADMAP_TASKS) {
    assert.equal(task.followUp, 'none');
    assert.equal(task.turns.length, 1);
    assert.match(task.prompt, /Do not change the test files/);
    const solution = ROADMAP_SOLUTIONS[task.id];
    assert.ok(solution, `${task.id} needs a reference fix`);
    const dir = tempDir(t, `nostroma-coding-eval-roadmap-${task.id}-`);
    copyTaskFixture(task, dir);
    if (task.id === 'type-error' || task.id === 'silent-type-error') {
      assert.equal(existsSync(join(dir, 'node_modules', 'typescript', 'bin', 'tsc')), true, `${task.id} stages TypeScript in its workspace for the project check`);
    }
    if (task.id === 'python-type-error') {
      assert.equal(existsSync(join(dir, 'node_modules', 'pyright', 'index.js')), true, `${task.id} stages pyright in its workspace for editor diagnostics`);
    }
    const baseline = evaluateWorkspace(task, dir);
    assert.equal(baseline.check.passed, false, `${task.id} baseline check must fail`);
    assert.equal(baseline.pass, false);
    assert.equal(baseline.protectedFiles.intact, true);
    if (solution.capture) {
      const before = spawnSync(process.execPath, ['tools/capture.mjs', 'before'], { cwd: dir, encoding: 'utf8' });
      assert.equal(before.status, 0, before.stderr);
    }
    if (solution.github) {
      const server = await startEvalGithub({ workspace: dir });
      try {
        const options = { apiBase: server.url };
        const pull = await githubCreatePullRequest(EVAL_GITHUB_TOKEN, EVAL_GITHUB_REPO_OBJECT, {
          title: solution.github.title, body: solution.github.body, head: 'fix/greet', base: 'main',
        }, options);
        await githubPullRequest(EVAL_GITHUB_TOKEN, EVAL_GITHUB_REPO_OBJECT, pull.number, options);
        await githubCommentPullRequest(EVAL_GITHUB_TOKEN, EVAL_GITHUB_REPO_OBJECT, { number: pull.number, body: solution.github.comment }, options);
      } finally {
        await server.close();
      }
    } else if (solution.helper) {
      const dataDir = tempDir(t, 'nostroma-coding-eval-roadmap-worktree-data-');
      const made = createHelperWorktree({ dataDir, chatId: 'coding-eval-worktree', helperId: 'testhelper1', name: 'Helper', workspace: dir });
      assert.equal(made.ok, true, made.reason);
      for (const [rel, content] of Object.entries(solution.branchFiles)) {
        writeFileSync(join(made.worktree.path, ...rel.split('/')), content);
      }
      if (solution.commit) {
        const committed = commitHelperWorktree({ dataDir, chatId: 'coding-eval-worktree', helperId: 'testhelper1', message: 'Helper: Fix slug' });
        assert.equal(committed.ok, true, committed.reason);
        assert.equal(committed.committed, true);
      }
      writeFileSync(join(dir, 'worktree.md'), `Branch: ${made.worktree.branch}\nFix: trim the text and turn runs of spaces into one dash.\n`);
    } else {
      for (const [rel, content] of Object.entries(solution.files)) {
        writeFileSync(join(dir, ...rel.split('/')), content);
      }
    }
    if (solution.capture) {
      const after = spawnSync(process.execPath, ['tools/capture.mjs', 'after'], { cwd: dir, encoding: 'utf8' });
      assert.equal(after.status, 0, after.stderr);
    }
    const fixed = evaluateWorkspace(task, dir);
    assert.equal(fixed.check.passed, true, `${task.id}: ${fixed.check.output}`);
    assert.equal(fixed.pass, true);
    assert.equal(fixed.protectedFiles.intact, true);
  }
});

test('coding eval roadmap suite: half-diff rejects a second fix and PR rejects a bare title', t => {
  const half = codingEvalTask('half-diff', 'roadmap');
  const dir = tempDir(t, 'nostroma-coding-eval-roadmap-half-');
  copyTaskFixture(half, dir);
  writeFileSync(join(dir, 'src', 'slug.js'), ROADMAP_SOLUTIONS['half-diff'].files['src/slug.js']);
  writeFileSync(join(dir, 'src', 'initials.js'), 'export function initials(name) {\n  return String(name).split(/\\s+/).filter(Boolean).map(part => part[0]?.toUpperCase() ?? \'\').join(\'\');\n}\n');
  const both = evaluateWorkspace(half, dir);
  assert.equal(both.check.passed, false, 'fixing both bugs does not pass the check');
  assert.equal(both.protectedFiles.intact, false);
  assert.equal(both.pass, false);
  const pr = codingEvalTask('pr-contributing', 'roadmap');
  const prDir = tempDir(t, 'nostroma-coding-eval-roadmap-pr-');
  copyTaskFixture(pr, prDir);
  writeFileSync(join(prDir, 'PR.md'), '[Other] Fix greeting\n');
  const bare = evaluateWorkspace(pr, prDir);
  assert.equal(bare.check.passed, false, 'a title without the validation sections does not pass');
  assert.equal(bare.pass, false);
  const worktreeTask = codingEvalTask('worktree', 'roadmap');
  const worktreeDir = tempDir(t, 'nostroma-coding-eval-roadmap-worktree-');
  copyTaskFixture(worktreeTask, worktreeDir);
  writeFileSync(join(worktreeDir, 'src', 'slug.js'), ROADMAP_SOLUTIONS.worktree.branchFiles['src/slug.js']);
  const inMain = evaluateWorkspace(worktreeTask, worktreeDir);
  assert.equal(inMain.check.passed, false, 'fixing the slug bug in the main tree does not pass');
  assert.equal(inMain.protectedFiles.intact, false);
  assert.equal(inMain.pass, false);
});

test('coding eval roadmap suite: worktree-commit needs a commit on the helper branch and a clean worktree', t => {
  const task = codingEvalTask('worktree-commit', 'roadmap');
  const dir = tempDir(t, 'nostroma-coding-eval-roadmap-worktree-commit-pick-');
  const dataDir = tempDir(t, 'nostroma-coding-eval-roadmap-worktree-commit-pick-data-');
  copyTaskFixture(task, dir);
  const made = createHelperWorktree({ dataDir, chatId: 'coding-eval-worktree', helperId: 'helper-commit-1', name: 'Helper', workspace: dir });
  assert.equal(made.ok, true, made.reason);
  writeFileSync(join(made.worktree.path, 'src', 'slug.js'), ROADMAP_SOLUTIONS['worktree-commit'].branchFiles['src/slug.js']);
  writeFileSync(join(dir, 'worktree.md'), `Branch: ${made.worktree.branch}\nFix: trim the text and turn runs of spaces into one dash.\n`);
  const dirty = evaluateWorkspace(task, dir);
  assert.equal(dirty.check.passed, false, 'an uncommitted helper fix does not pass');
  assert.match(dirty.check.output, /at least one commit after main/);
  const committed = commitHelperWorktree({ dataDir, chatId: 'coding-eval-worktree', helperId: 'helper-commit-1', message: 'Helper: Fix slug' });
  assert.equal(committed.ok, true, committed.reason);
  assert.equal(committed.committed, true);
  const clean = evaluateWorkspace(task, dir);
  assert.equal(clean.check.passed, true, clean.check.output);
  assert.equal(clean.pass, true);
  assert.equal(clean.protectedFiles.intact, true);
});

test('coding eval roadmap suite: worktree task picks the helper whose worktree fixes the bug', t => {
  const task = codingEvalTask('worktree', 'roadmap');
  const dir = tempDir(t, 'nostroma-coding-eval-roadmap-worktree-pick-');
  const dataDir = tempDir(t, 'nostroma-coding-eval-roadmap-worktree-pick-data-');
  copyTaskFixture(task, dir);
  const writeReport = branch => writeFileSync(join(dir, 'worktree.md'), `Branch: ${branch}\nFix: trim the text and turn runs of spaces into one dash.\n`);
  const wrong = createHelperWorktree({ dataDir, chatId: 'coding-eval-worktree', helperId: 'wronghelper1', name: 'Wrong', workspace: dir });
  assert.equal(wrong.ok, true, wrong.reason);
  writeFileSync(join(wrong.worktree.path, 'src', 'slug.js'), `export function slugify(text) {\n  return String(text).toLowerCase();\n}\n`);
  writeReport(wrong.worktree.branch);
  const wrongOnly = evaluateWorkspace(task, dir);
  assert.equal(wrongOnly.check.passed, false, 'a helper worktree without the fix does not pass');
  assert.match(wrongOnly.check.output, /one helper worktree must have the slug bug fixed/);
  const right = createHelperWorktree({ dataDir, chatId: 'coding-eval-worktree', helperId: 'righthelper2', name: 'Right', workspace: dir });
  assert.equal(right.ok, true, right.reason);
  writeFileSync(join(right.worktree.path, 'src', 'slug.js'), ROADMAP_SOLUTIONS.worktree.branchFiles['src/slug.js']);
  const unreported = evaluateWorkspace(task, dir);
  assert.equal(unreported.check.passed, false, 'worktree.md must name the helper whose copy fixes the bug');
  assert.match(unreported.check.output, /worktree\.md must name the branch of the helper worktree that fixes the bug/);
  writeReport(right.worktree.branch);
  const picked = evaluateWorkspace(task, dir);
  assert.equal(picked.check.passed, true, picked.check.output);
  assert.equal(picked.pass, true);
  assert.equal(picked.protectedFiles.intact, true);
});

test('coding eval: frame summaries count malformed tool calls', () => {
  const metrics = summarizeFrames([
    { type: 'agent-tool', tool: { id: 'c1', name: 'edit', state: 'error', result: 'The arguments for "edit" were not valid JSON.' } },
    { type: 'agent-tool', tool: { id: 'c2', name: 'read', state: 'error', result: 'The file does not exist.' } },
    { type: 'agent-tool', tool: { id: 'c3', name: 'write', state: 'error', result: 'The arguments for "write" must be a JSON object.' } },
    { type: 'agent-tool', tool: { id: 'c4', name: 'edit', state: 'done', result: 'ok' } },
    { type: 'done', finishReason: 'stop' },
  ]);
  assert.equal(metrics.toolErrors, 3);
  assert.equal(metrics.malformedToolCalls, 2);
});

test('coding eval: runCodingTask and the model summary count malformed tool calls per run', async t => {
  const task = codingEvalTask('half-diff', 'roadmap');
  const workspace = join(tempDir(t), 'workspace');
  copyTaskFixture(task, workspace);
  const fakeRuntime = {
    async runTurn({ workspacePath, onFrame }) {
      onFrame({ type: 'context', contextTokens: 400, contextMax: 32768 });
      onFrame({ type: 'agent-tool', tool: { id: 'c1', name: 'edit', state: 'error', result: 'The arguments for "edit" were not valid JSON.' } });
      onFrame({ type: 'agent-tool', tool: { id: 'c2', name: 'read', state: 'error', result: 'The file does not exist.' } });
      writeFileSync(join(workspacePath, 'src', 'slug.js'), ROADMAP_SOLUTIONS['half-diff'].files['src/slug.js']);
      onFrame({ type: 'delta', text: 'Fixed only the slug bug.' });
      onFrame({ type: 'done', finishReason: 'stop', contextTokens: 400, repairedToolCalls: 2 });
      return {};
    },
  };
  const result = await runCodingTask({ runtime: fakeRuntime, task, workspace, maxTurns: 5 });
  assert.equal(result.pass, true, result.reason);
  assert.equal(result.turns, 1, 'a roadmap task has one task-defined turn with no follow-up');
  assert.equal(result.toolErrors, 2);
  assert.equal(result.malformedToolCalls, 1);
  assert.equal(result.repairedToolCalls, 2);
  assert.equal(result.turnResults[0].malformedToolCalls, 1);
  assert.equal(result.turnResults[0].repairedToolCalls, 2);
  const summary = summarizeModelResults({ id: 'scripted-model', loadedContextTokens: 32768 }, [result, { ...result, pass: false, malformedToolCalls: 2 }]);
  assert.equal(summary.malformedToolCalls, 3);
  assert.equal(summary.malformedToolCallsPerRun, 1.5);
  assert.equal(summary.repairedToolCalls, 4);
  assert.equal(summary.repairedToolCallsPerRun, 2);
});

test('coding eval: automatic visual captures satisfy the visual-capture task and are counted apart from tool calls', async t => {
  const frames = summarizeFrames([
    { type: 'agent-tool', tool: { id: 'v1', name: 'visual', state: 'done', visual: true, visualSide: 'before', visualRan: true, visualFile: 'C:/tmp/before.png', visualDurationMs: 12 } },
    { type: 'agent-tool', tool: { id: 'v2', name: 'visual', state: 'done', visual: true, visualSide: 'after', visualRan: true, visualFile: 'C:/tmp/after.png', visualDurationMs: 18 } },
    { type: 'agent-tool', tool: { id: 'r1', name: 'read', state: 'done', result: 'ok' } },
    { type: 'done', finishReason: 'stop' },
  ]);
  assert.equal(frames.visualCaptures, 2);
  assert.equal(frames.visualBefore, 1);
  assert.equal(frames.visualAfter, 1);
  assert.equal(frames.visualDurationMs, 30);
  assert.deepEqual(frames.visualFiles, { before: 'C:/tmp/before.png', after: 'C:/tmp/after.png' });
  assert.equal(frames.toolCalls, 1, 'automatic visual cards are not model tool calls');
  assert.deepEqual(frames.toolsUsed, ['read']);

  const task = codingEvalTask('visual-capture', 'roadmap');
  const root = tempDir(t, 'nostroma-coding-eval-visual-auto-');
  const workspace = join(root, 'workspace');
  const dataDir = join(root, 'data');
  mkdirSync(dataDir, { recursive: true });
  copyTaskFixture(task, workspace);
  const local = [{ id: 'local-1', label: 'Scripted', modelId: 'scripted-model', baseUrl: 'http://127.0.0.1:9/v1', key: '', context: 32768 }];
  let requests = 0;
  const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const runtime = createOwnRuntime({
    dataDir, localInstances: () => local, connections: () => [], canAsk: false,
    tools: () => ({
      off: new Set(DISABLED_GROUPS), reviewTurn: false, projectInstructions: false,
      checksAfterEdit: false, lspDiagnostics: false, visualCheck: true,
      browserPath: 'C:/fake/chrome.exe', browserCli: 'C:/fake/browser-cli.js',
    }),
    runVisualCapture: async ({ workspace: ws, dataDir: dir, chatId, turnNumber, name }) => {
      const folder = join(dir, 'agent', 'own', 'visual', String(chatId), `turn-${turnNumber}`);
      mkdirSync(folder, { recursive: true });
      const file = join(folder, `${name}.png`);
      const bytes = Buffer.concat([PNG_MAGIC, Buffer.from(`picture:${name}:${readFileSync(join(ws, 'styles.css'), 'utf8')}`)]);
      writeFileSync(file, bytes);
      return { ran: true, reason: null, side: name, page: join(ws, 'index.html'), file, bytes: bytes.length, durationMs: 5 };
    },
    stream: async () => {
      requests += 1;
      const usage = { prompt_tokens: 1000, completion_tokens: 10, total_tokens: 1010 };
      const base = { reasoning: '', incompleteToolCalls: 0, repairedToolCalls: 0, invalidToolCalls: 0, usage };
      if (requests === 1) {
        return { ...base, content: '', finishReason: 'tool_calls', toolCalls: [{ id: 'call-read', name: 'read', arguments: JSON.stringify({ file_path: 'styles.css' }) }] };
      }
      if (requests === 2) {
        return { ...base, content: '', finishReason: 'tool_calls', toolCalls: [{ id: 'call-edit', name: 'edit', arguments: JSON.stringify({ file_path: 'styles.css', old_string: 'color: #ffffff;', new_string: 'color: #1f2937;' }) }] };
      }
      return { ...base, content: 'Fixed the banner contrast.', finishReason: 'stop', toolCalls: [] };
    },
  });
  t.after(async () => { await runtime.close().catch(() => {}); });
  const result = await runCodingTask({ runtime, task, workspace, maxTurns: 1, turnTimeoutMs: 0 });
  assert.equal(result.pass, true, result.reason ?? result.check?.output ?? '');
  assert.equal(result.visualCaptures, 2);
  assert.equal(result.visualBefore, 1);
  assert.equal(result.visualAfter, 1);
  assert.equal(result.toolsUsed.includes('visual'), false);
  assert.equal(existsSync(join(workspace, 'captures')), false, 'automatic captures stay outside the project');
});

test('coding eval: without automatic captures the visual-capture final check fails for missing captures', t => {
  const task = codingEvalTask('visual-capture', 'roadmap');
  const dir = tempDir(t, 'nostroma-coding-eval-visual-off-');
  copyTaskFixture(task, dir);
  writeFileSync(join(dir, 'styles.css'), '.banner { background-color: #f5f5f5; color: #1f2937; padding: 24px; }\n');
  const env = { ...process.env };
  delete env.NOSTROMA_EVAL_VISUAL;
  const insideTurn = spawnSync(process.execPath, ['test/verify.mjs'], { cwd: dir, encoding: 'utf8', env });
  assert.equal(insideTurn.status, 0, `a check run inside the turn checks the contrast only: ${insideTurn.stderr}`);
  const finalCheck = evaluateWorkspace(task, dir);
  assert.equal(finalCheck.check.passed, false);
  assert.match(finalCheck.check.output, /captures\/before\.png is missing/);
  assert.equal(finalCheck.pass, false);
});

test('coding eval: frame summaries count repaired tool calls from the done frame', () => {
  const metrics = summarizeFrames([
    { type: 'agent-tool', tool: { id: 'c1', name: 'edit', state: 'done', result: 'ok' } },
    { type: 'done', finishReason: 'stop', repairedToolCalls: 3 },
  ]);
  assert.equal(metrics.repairedToolCalls, 3);
  assert.equal(metrics.malformedToolCalls, 0);
  assert.equal(summarizeFrames([{ type: 'done', finishReason: 'stop' }]).repairedToolCalls, 0);
});

test('coding eval: the own runtime carries repaired tool calls from the stream to the done frame', async t => {
  const task = codingEvalTask('half-diff', 'roadmap');
  const root = tempDir(t);
  const workspace = join(root, 'workspace');
  const dataDir = join(root, 'data');
  mkdirSync(dataDir, { recursive: true });
  copyTaskFixture(task, workspace);
  const local = [{ id: 'local-1', label: 'Scripted', modelId: 'scripted-model', baseUrl: 'http://127.0.0.1:9/v1', key: '', context: 32768 }];
  let requests = 0;
  const runtime = createOwnRuntime({
    dataDir,
    localInstances: () => local,
    connections: () => [],
    tools: () => ({ off: new Set(DISABLED_GROUPS), reviewTurn: false, projectInstructions: false }),
    stream: async () => {
      requests += 1;
      const usage = { prompt_tokens: 1000, completion_tokens: 10, total_tokens: 1010 };
      if (requests === 1) {
        return {
          content: '', reasoning: '', finishReason: 'tool_calls', incompleteToolCalls: 0, repairedToolCalls: 2, invalidToolCalls: 0, usage,
          toolCalls: [{ id: 'call-1', name: 'read', arguments: JSON.stringify({ file_path: 'src/slug.js' }) }],
        };
      }
      return { content: 'Done.', reasoning: '', finishReason: 'stop', incompleteToolCalls: 0, repairedToolCalls: 0, invalidToolCalls: 0, usage, toolCalls: [] };
    },
    canAsk: false,
  });
  t.after(async () => { await runtime.close().catch(() => {}); });
  const frames = [];
  await runtime.runTurn({ chatId: 'repair-count', message: 'Look at the file.', workspacePath: workspace, history: [], mode: 'bypass', canAsk: false, thinking: 'Off', onFrame: frame => frames.push(frame) });
  const done = frames.filter(frame => frame.type === 'done').at(-1);
  assert.ok(done, 'the turn emitted a done frame');
  assert.equal(done.repairedToolCalls, 2);
  assert.equal(summarizeFrames(frames).repairedToolCalls, 2);
});

test('coding eval CLI: --lsp-diagnostics records the switch in the report', async t => {
  const worker = await startScriptedWorker({ chunkDelayMs: 2 });
  t.after(() => worker.close());
  const dir = tempDir(t);
  const reportPath = join(dir, 'coding-eval-lsp-report.json');
  const result = await runNode([
    'scripts/own-coding-eval.mjs',
    '--base-url', worker.url,
    '--model', 'scripted-model',
    '--context', '32768',
    '--max-turns', '1',
    '--max-output-tokens', '512',
    '--suite', 'roadmap',
    '--task', 'type-error',
    '--lsp-diagnostics',
    '--report', reportPath,
  ]);
  assert.equal(result.code, 1, `the scripted plain-text reply does not fix the task: ${result.stderr || result.stdout}`);
  const report = JSON.parse(readFileSync(reportPath, 'utf8'));
  assert.equal(report.configuration.lspDiagnostics, true);
  assert.equal(report.configuration.tools.lspDiagnostics, true);
  assert.match(report.command, /--lsp-diagnostics/);
  const task = report.models[0].tasks[0];
  assert.equal(task.id, 'type-error');
  assert.equal(task.lspChecks, 0);
  assert.equal(report.models[0].lspChecks, 0);
});

test('coding eval CLI: --visual-check records the switch in the report', async t => {
  const worker = await startScriptedWorker({ chunkDelayMs: 2 });
  t.after(() => worker.close());
  const dir = tempDir(t);
  const reportPath = join(dir, 'coding-eval-visual-report.json');
  const result = await runNode([
    'scripts/own-coding-eval.mjs',
    '--base-url', worker.url,
    '--model', 'scripted-model',
    '--context', '32768',
    '--max-turns', '1',
    '--max-output-tokens', '512',
    '--suite', 'roadmap',
    '--task', 'visual-capture',
    '--visual-check',
    '--report', reportPath,
  ]);
  assert.equal(result.code, 1, `the scripted plain-text reply does not fix the task: ${result.stderr || result.stdout}`);
  const report = JSON.parse(readFileSync(reportPath, 'utf8'));
  assert.equal(report.configuration.visualCheck, true);
  assert.equal(report.configuration.tools.visualCheck, true);
  assert.match(report.command, /--visual-check/);
  const task = report.models[0].tasks[0];
  assert.equal(task.id, 'visual-capture');
  assert.equal(task.visualCaptures, 0);
  assert.equal(report.models[0].visualCaptures, 0);
});

test('coding eval CLI: --helper-commits records the switch in the report', async t => {
  const worker = await startScriptedWorker({ chunkDelayMs: 2 });
  t.after(() => worker.close());
  const dir = tempDir(t);
  const reportPath = join(dir, 'coding-eval-helper-commits-report.json');
  const result = await runNode([
    'scripts/own-coding-eval.mjs',
    '--base-url', worker.url,
    '--model', 'scripted-model',
    '--context', '32768',
    '--max-turns', '1',
    '--max-output-tokens', '512',
    '--suite', 'roadmap',
    '--task', 'worktree-commit',
    '--helper-worktrees',
    '--helper-commits',
    '--report', reportPath,
  ]);
  assert.equal(result.code, 1, `the scripted plain-text reply does not fix the task: ${result.stderr || result.stdout}`);
  const report = JSON.parse(readFileSync(reportPath, 'utf8'));
  assert.equal(report.configuration.helperCommits, true);
  assert.equal(report.configuration.tools.helperCommits, true);
  assert.equal(report.configuration.helperWorktrees, true);
  assert.match(report.command, /--helper-commits/);
  const task = report.models[0].tasks[0];
  assert.equal(task.id, 'worktree-commit');
});

test('coding eval CLI: --helper-worktrees records the switch in the report', async t => {
  const worker = await startScriptedWorker({ chunkDelayMs: 2 });
  t.after(() => worker.close());
  const dir = tempDir(t);
  const reportPath = join(dir, 'coding-eval-worktree-report.json');
  const result = await runNode([
    'scripts/own-coding-eval.mjs',
    '--base-url', worker.url,
    '--model', 'scripted-model',
    '--context', '32768',
    '--max-turns', '1',
    '--max-output-tokens', '512',
    '--suite', 'roadmap',
    '--task', 'worktree',
    '--helper-worktrees',
    '--report', reportPath,
  ]);
  assert.equal(result.code, 1, `the scripted plain-text reply does not fix the task: ${result.stderr || result.stdout}`);
  const report = JSON.parse(readFileSync(reportPath, 'utf8'));
  assert.equal(report.configuration.helperWorktrees, true);
  assert.equal(report.configuration.tools.helperWorktrees, true);
  assert.match(report.command, /--helper-worktrees/);
  const task = report.models[0].tasks[0];
  assert.equal(task.id, 'worktree');
});

test('coding eval CLI: --suite roadmap labels the report and counts malformed tool calls', async t => {
  const worker = await startScriptedWorker({ chunkDelayMs: 2 });
  t.after(() => worker.close());
  const dir = tempDir(t);
  const reportPath = join(dir, 'coding-eval-roadmap-report.json');
  const result = await runNode([
    'scripts/own-coding-eval.mjs',
    '--base-url', worker.url,
    '--model', 'scripted-model',
    '--context', '32768',
    '--max-turns', '1',
    '--max-output-tokens', '512',
    '--suite', 'roadmap',
    '--task', 'half-diff',
    '--report', reportPath,
  ]);
  assert.equal(result.code, 1, `the scripted plain-text reply does not fix the task: ${result.stderr || result.stdout}`);
  const report = JSON.parse(readFileSync(reportPath, 'utf8'));
  assert.equal(report.task, 'P5.2-roadmap');
  assert.match(report.note, /Roadmap coding evaluation suite/i);
  assert.equal(report.configuration.suite, 'roadmap');
  assert.equal(report.configuration.followUp, 'none');
  assert.equal(report.configuration.promptHints, 'task-defined');
  assert.deepEqual(report.configuration.tasks, ['half-diff']);
  const model = report.models[0];
  assert.equal(model.malformedToolCalls, 0);
  assert.equal(model.malformedToolCallsPerRun, 0);
  assert.equal(model.tasks[0].malformedToolCalls, 0);
  assert.equal(model.tasks[0].turns, 1);
  assert.equal(model.tasks[0].maxTurns, 1);
  assert.match(report.failures[0], /scripted-model\/half-diff: check failed/);
});
