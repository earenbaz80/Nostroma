/**
 * Step 1 of the own-agent roadmap: opt-in editor diagnostics (TypeScript) in the own loop.
 *
 * Tests cover the TypeScript language service query on a fixture (error before the fix, none
 * after), the bounded summary, the switch in Settings -> Tools (off by default), the turn that
 * sends the diagnostics to the model after an edit and fixes the type error inside the same turn,
 * and the default path with the switch off (no diagnostics, no extra model round).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createOwnRuntime } from '../server/agent/own-loop.mjs';
import { createAgentTools } from '../server/agent/tools-settings.mjs';
import {
  findTypeScriptLibrary, formatLspOutput, isLspSource, LSP_CHARS_LIMIT, LSP_LINE_LIMIT, runLspDiagnostics,
} from '../server/agent/own-lsp.mjs';
import { simulateNodeNetworkGate } from './helpers/node-network-gate.mjs';

simulateNodeNetworkGate();

const root = resolve(import.meta.dirname, '..');
const DISABLED_GROUPS = ['jobs', 'fetch', 'search', 'helpers', 'goals', 'questions', 'todo', 'skills', 'present'];
const tempDir = (t, prefix = 'nostroma-own-lsp-') => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch { /* best effort */ } });
  return dir;
};
const writeFiles = (base, files) => {
  for (const [rel, content] of Object.entries(files)) {
    const full = join(base, ...rel.split('/'));
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
};
const TYPECHECK_PROJECT = {
  'tsconfig.json': JSON.stringify({
    compilerOptions: { allowJs: true, checkJs: true, noEmit: true, strict: true, target: 'ES2022', module: 'NodeNext', moduleResolution: 'NodeNext' },
    include: ['src'],
  }, null, 2),
  'package.json': JSON.stringify({ name: 'lsp-fixture', private: true, type: 'module' }, null, 2),
  'src/value.js': "// @ts-check\n/** @param {number} value @returns {number} */\nexport function double(value) {\n  return value * 2;\n}\n\nexport const answer = double('21');\n",
};
const FIXED_VALUE = "// @ts-check\n/** @param {number} value @returns {number} */\nexport function double(value) {\n  return value * 2;\n}\n\nexport const answer = double(21);\n";

test('own lsp: source filter, TypeScript library lookup and bounded summary', t => {
  assert.equal(isLspSource('src/a.ts'), true);
  assert.equal(isLspSource('src/a.mjs'), true);
  assert.equal(isLspSource('src/a.jsx'), true);
  assert.equal(isLspSource('src/a.py'), false);
  assert.equal(isLspSource('README.md'), false);
  assert.equal(isLspSource('node_modules/pkg/index.js'), false);
  const workspace = tempDir(t);
  const lib = findTypeScriptLibrary(workspace);
  assert.ok(lib && lib.replace(/\\/g, '/').endsWith('typescript/lib/typescript.js'), `the app TypeScript package is the fallback: ${lib}`);
  const many = Array.from({ length: 100 }, (_, i) => ({
    file: 'src/big.js', line: i + 1, column: 1, severity: 'error', code: 2322,
    message: `Type 'string' is not assignable to type 'number' ${'x'.repeat(100)}`,
  }));
  const summary = formatLspOutput(many, { errors: 100, warnings: 0, files: ['src/big.js'], typescriptVersion: '5.9.3' });
  assert.ok(summary.length <= LSP_CHARS_LIMIT, `the summary is bounded, got ${summary.length}`);
  assert.ok(summary.split('\n').length <= LSP_LINE_LIMIT + 2, 'the summary keeps a bounded number of lines');
  assert.match(summary, /src\/big\.js\(1,1\): error TS2322:/);
  assert.equal(formatLspOutput([], { errors: 0, warnings: 0, files: ['src/a.js'], typescriptVersion: '5.9.3' }), 'TypeScript 5.9.3 diagnostics: 0 errors, 0 warnings in 1 file');
});

test('own lsp: the TypeScript language service reports the type error before the fix and none after it', async t => {
  const workspace = tempDir(t);
  writeFiles(workspace, TYPECHECK_PROJECT);
  const before = await runLspDiagnostics({ workspace, changedFiles: ['src/value.js'] });
  assert.equal(before.ran, true, before.reason);
  assert.equal(before.server, 'typescript');
  assert.equal(before.passed, false);
  assert.equal(before.errors, 1);
  assert.equal(before.warnings, 0);
  assert.ok(Number.isFinite(before.durationMs) && before.durationMs >= 0, 'the time per query is measured');
  assert.equal(before.diagnostics[0].file, 'src/value.js');
  assert.equal(before.diagnostics[0].severity, 'error');
  assert.equal(before.diagnostics[0].code, 2345);
  assert.ok(before.diagnostics[0].line >= 1 && before.diagnostics[0].column >= 1);
  assert.match(before.output, /src\/value\.js\(\d+,\d+\): error TS2345:/);
  assert.match(before.output, /string.*number/is);
  writeFileSync(join(workspace, 'src', 'value.js'), FIXED_VALUE);
  const after = await runLspDiagnostics({ workspace, changedFiles: ['src/value.js'] });
  assert.equal(after.ran, true, after.reason);
  assert.equal(after.passed, true);
  assert.equal(after.errors, 0);
  assert.match(after.output, /0 errors, 0 warnings/);
});

test('own lsp: no changed source file or no folder reports why and never throws', async t => {
  const workspace = tempDir(t);
  const notSource = await runLspDiagnostics({ workspace, changedFiles: ['README.md'] });
  assert.equal(notSource.ran, false);
  assert.match(notSource.reason, /No changed TypeScript or JavaScript file/);
  const missing = await runLspDiagnostics({ workspace: join(workspace, 'missing'), changedFiles: ['src/a.js'] });
  assert.equal(missing.ran, false);
  assert.match(missing.reason, /does not exist/);
  const empty = await runLspDiagnostics({ workspace: '', changedFiles: ['src/a.js'] });
  assert.equal(empty.ran, false);
  assert.match(empty.reason, /no folder/);
  const cancelled = new AbortController();
  cancelled.abort();
  writeFiles(workspace, TYPECHECK_PROJECT);
  const aborted = await runLspDiagnostics({ workspace, changedFiles: ['src/value.js'], signal: cancelled.signal });
  assert.equal(aborted.cancelled, true);
});

test('own lsp: the switch is off by default, is saved, and the panel and guide name it', t => {
  const dir = tempDir(t, 'nostroma-lsp-settings-');
  let saved = {};
  const tools = createAgentTools({ read: () => saved, write: value => { saved = value; }, dataDir: dir });
  assert.equal(tools.view().lspDiagnostics, false, 'editor diagnostics are off unless turned on');
  assert.equal(tools.profileView().lspDiagnostics, false);
  tools.update({ lspDiagnostics: true });
  assert.equal(saved.lspDiagnostics, true);
  assert.equal(tools.view().lspDiagnostics, true);
  assert.equal(tools.profileView().lspDiagnostics, true);
  tools.update({ lspDiagnostics: 'yes' });
  assert.equal(saved.lspDiagnostics, true, 'only a real boolean changes the switch');
  tools.update({ lspDiagnostics: false });
  assert.equal(tools.view().lspDiagnostics, false);
  const panel = readFileSync(join(root, 'src', 'components', 'SettingsTools.tsx'), 'utf8');
  assert.match(panel, /lspDiagnostics: boolean;/, 'the panel knows the switch');
  assert.match(panel, /<Collapse id="editor-diagnostics" title="Editor diagnostics" summary=\{tr\(state\.lspDiagnostics \? 'On' : 'Off'\)\}>/);
  assert.match(panel, /role="switch" aria-checked=\{state\.lspDiagnostics\}[\s\S]*?save\(\{ lspDiagnostics: !state\.lspDiagnostics \}\)/);
  assert.match(panel, /Off unless you turn it on/);
  const guide = readFileSync(join(root, 'src', 'components', 'AppGuide.tsx'), 'utf8');
  assert.match(guide, /name: 'Editor diagnostics'/);
});

function lspRig(t, { lspDiagnostics }) {
  const dataDir = tempDir(t, 'nostroma-lsp-data-');
  const local = [{ id: 'local-1', label: 'Scripted', modelId: 'scripted-model', baseUrl: 'http://127.0.0.1:9/v1', key: '', context: 32768 }];
  const steps = [];
  const requests = [];
  const stream = async payload => {
    requests.push(JSON.parse(JSON.stringify(payload.messages ?? [])));
    const step = steps.shift();
    const usage = { prompt_tokens: 1000, completion_tokens: 10, total_tokens: 1010 };
    if (!step) return { content: 'Done.', reasoning: '', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [], usage };
    if (step.tool) {
      return {
        content: '', reasoning: '', finishReason: 'tool_calls', incompleteToolCalls: 0, usage,
        toolCalls: [{ id: `call-${requests.length}`, name: step.tool, arguments: JSON.stringify(step.args ?? {}) }],
      };
    }
    return { content: step.content ?? 'Done.', reasoning: '', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [], usage };
  };
  const runtime = createOwnRuntime({
    dataDir, localInstances: () => local, connections: () => [], stream,
    tools: () => ({ off: new Set(DISABLED_GROUPS), reviewTurn: false, projectInstructions: false, checksAfterEdit: false, lspDiagnostics }),
    canAsk: false,
  });
  t.after(async () => { await runtime.close().catch(() => {}); });
  return { runtime, steps, requests };
}

const lastUser = messages => [...messages].reverse().find(message => message.role === 'user')?.content ?? '';
const lspCards = frames => {
  const byId = new Map();
  for (const frame of frames) {
    if (frame.type === 'agent-tool' && frame.tool?.lsp === true) byId.set(frame.tool.id, frame.tool);
  }
  return [...byId.values()];
};

test('own lsp: the diagnostics reach the model after an edit and the type error is fixed in the same turn', async t => {
  const workspace = tempDir(t);
  writeFiles(workspace, TYPECHECK_PROJECT);
  const rig = lspRig(t, { lspDiagnostics: true });
  rig.steps.push(
    { tool: 'read', args: { file_path: 'src/value.js' } },
    { tool: 'edit', args: { file_path: 'src/value.js', old_string: "double('21')", new_string: "double('21') // still wrong" } },
    { tool: 'edit', args: { file_path: 'src/value.js', old_string: "double('21') // still wrong", new_string: 'double(21)' } },
    { content: 'Fixed the type error; the editor reports 0 errors.' },
  );
  const frames = [];
  const result = await rig.runtime.runTurn({
    chatId: 'lsp-turn', message: 'Fix the type error in this project.', workspacePath: workspace,
    mode: 'bypass', canAsk: false, thinking: 'Off', onFrame: frame => frames.push(frame),
  });
  assert.equal(result.error, undefined);
  assert.equal(readFileSync(join(workspace, 'src', 'value.js'), 'utf8'), FIXED_VALUE);
  assert.equal(rig.requests.length, 4, 'read+edit round, fix round, final answer round');
  const afterFirstEdit = lastUser(rig.requests[2]);
  assert.match(afterFirstEdit, /Editor diagnostics after your edit:/);
  assert.match(afterFirstEdit, /TypeScript .* diagnostics: 1 error, 0 warnings/);
  assert.match(afterFirstEdit, /src\/value\.js\(\d+,\d+\): error TS2345:/);
  assert.match(afterFirstEdit, /If there are errors, fix them with edit/);
  const afterSecondEdit = lastUser(rig.requests[3]);
  assert.match(afterSecondEdit, /Editor diagnostics after your edit:/);
  assert.match(afterSecondEdit, /0 errors, 0 warnings/);
  const cards = lspCards(frames);
  assert.equal(cards.length, 2, 'one diagnostics card per round with an edit');
  assert.equal(cards[0].state, 'done');
  assert.equal(cards[0].lspRan, true);
  assert.equal(cards[0].lspErrors, 1);
  assert.equal(cards[0].lspPassed, false);
  assert.ok(Number.isFinite(cards[0].lspDurationMs) && cards[0].lspDurationMs >= 0, 'the card records how long the query took');
  assert.equal(cards[1].lspErrors, 0);
  assert.equal(cards[1].lspPassed, true);
  assert.equal(frames.filter(frame => frame.type === 'done').length, 1);
});

test('own lsp: with the switch off an edit runs no diagnostics and adds no model round', async t => {
  const workspace = tempDir(t);
  writeFiles(workspace, TYPECHECK_PROJECT);
  const rig = lspRig(t, { lspDiagnostics: false });
  rig.steps.push(
    { tool: 'read', args: { file_path: 'src/value.js' } },
    { tool: 'edit', args: { file_path: 'src/value.js', old_string: "double('21')", new_string: "double('21') // still wrong" } },
    { content: 'Done.' },
  );
  const frames = [];
  const result = await rig.runtime.runTurn({
    chatId: 'lsp-off', message: 'Fix the type error.', workspacePath: workspace,
    mode: 'bypass', canAsk: false, thinking: 'Off', onFrame: frame => frames.push(frame),
  });
  assert.equal(result.error, undefined);
  assert.equal(rig.requests.length, 3, 'no extra model round for diagnostics');
  assert.equal(rig.requests.every(messages => !lastUser(messages).includes('Editor diagnostics')), true);
  assert.deepEqual(lspCards(frames), []);
});
