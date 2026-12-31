/**
 * Direct tests for the shared gate policy (P0.4). The Harness gate plugin re-exports these names;
 * the own loop will call them without a Harness process. Pure tests: no file system, no process.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as policy from '../server/agent/gate-policy.mjs';
import * as plugin from '../server/agent/plugins/nostroma-gate.mjs';

const {
  READ_ONLY_TOOLS, WEB_TOOLS, WEB_REFUSAL, PLAN_REFUSAL,
  isReadOnlyShell, isReadOnlyGit, readOnlyCommandNames, maskQuotes,
  manualDecision, planDecision, scopedDecision, changePreview, webDecision,
  isLookOnly, adjudicate,
} = policy;

const write = { name: 'write', arguments: { file_path: 'a.txt', content: 'x' } };
const read = { name: 'read', arguments: { file_path: 'a.txt' } };

test('gate policy: the Harness plugin re-exports the shared decisions unchanged', () => {
  for (const name of [
    'READ_ONLY_TOOLS', 'SHELL_TOOLS', 'WEB_TOOLS', 'WEB_REFUSAL',
    'scopedDecision', 'manualDecision', 'planDecision', 'changePreview', 'webDecision',
    'isReadOnlyShell', 'isReadOnlyGit', 'maskQuotes', 'readOnlyCommandNames',
  ]) {
    assert.ok(name in plugin, `${name} is still exported by the plugin`);
    assert.equal(plugin[name], policy[name], `${name} is the same shared value`);
  }
  assert.equal(typeof plugin.apply, 'function', 'the Harness-only apply stays in the plugin');
  assert.equal(typeof plugin.workspaceOf, 'function', 'the Harness session helper stays in the plugin');
});

test('gate policy: look-only shell commands and git subcommands run, everything else asks', () => {
  for (const command of [
    'ls -la', 'cat a.txt | wc -l', 'git status --porcelain', 'git worktree list --porcelain', 'rg -n foo src',
    'Get-ChildItem -Recurse src | Select-Object -First 5', 'node --version',
  ]) assert.equal(isReadOnlyShell(command), true, command);
  for (const command of [
    'rm -rf x', 'git commit -m x', 'git push', 'git diff --output=out.txt',
    'sort -o out.txt a.txt', 'date -s 12:00', '', 'git worktree add ../x', 'git worktree prune', 'git worktree remove x', 'git worktree lock x',
  ]) assert.equal(isReadOnlyShell(command), false, command);
  assert.equal(isReadOnlyGit(['status', '--short']), true);
  assert.equal(isReadOnlyGit(['worktree', 'list']), true);
  assert.equal(isReadOnlyGit(['worktree', 'list', '--porcelain']), true);
  assert.equal(isReadOnlyGit(['worktree', 'add', 'x']), false);
  assert.equal(isReadOnlyGit(['worktree', 'prune']), false);
  assert.equal(isReadOnlyGit(['add', '-A']), false);
  assert.ok(readOnlyCommandNames().includes('ls'));
  assert.equal(maskQuotes('echo "a b"'), 'echo "_"');
  assert.equal(maskQuotes('echo "$HOME"'), null);
  assert.ok(READ_ONLY_TOOLS.has('read'));
  assert.equal(READ_ONLY_TOOLS.has('write'), false);
  assert.ok(WEB_TOOLS.has('web_search'));
  assert.match(WEB_REFUSAL, /^The person did not allow web access/);
});

test('gate policy: isLookOnly covers read-only tools and proven read-only shell commands only', () => {
  assert.equal(isLookOnly({ name: 'read', arguments: {} }), true);
  assert.equal(isLookOnly({ name: 'glob', arguments: {} }), true);
  assert.equal(isLookOnly({ name: 'grep', arguments: {} }), true);
  assert.equal(isLookOnly({ name: 'bash', arguments: { command: 'git status' } }), true);
  assert.equal(isLookOnly({ name: 'pwsh', arguments: { command: 'Get-ChildItem' } }), true);
  assert.equal(isLookOnly({ name: 'bash', arguments: { command: 'rm -rf x' } }), false);
  assert.equal(isLookOnly(write), false);
  assert.equal(isLookOnly({ name: 'edit', arguments: { file_path: 'a.txt' } }), false);
  assert.equal(isLookOnly({ name: 'web_search', arguments: { queries: ['x'] } }), false);
  assert.equal(isLookOnly({ name: 'mcp__nostroma-commands__run_it', arguments: {} }), false);
});

test('gate policy: Manual asks before changes with the diff preview and asks nothing for look-only calls', () => {
  assert.equal(manualDecision(read), null);
  assert.equal(manualDecision({ name: 'bash', arguments: { command: 'git status' } }), null);
  const asked = manualDecision({ name: 'write', arguments: { file_path: 'notes.md', content: '# Notes\nsecond' } });
  assert.equal(asked.kind, 'ask');
  assert.equal(asked.reason, 'Create or replace the file notes.md\n+ # Notes\n+ second');
  const edit = manualDecision({ name: 'edit', arguments: { file_path: 'a.ts', old_string: 'x', new_string: 'y' } });
  assert.equal(edit.kind, 'ask');
  assert.match(edit.reason, /^- x$/m);
  assert.match(edit.reason, /^\+ y$/m);
  assert.equal(manualDecision({ name: 'bash', arguments: { command: 'rm -rf x' } }).kind, 'ask');
  const web = manualDecision({ name: 'web_search', arguments: { queries: ['heat pumps'] } }, { provider: 'Exa' });
  assert.equal(web.kind, 'ask');
  assert.match(web.reason, /Exa/);
  assert.equal(webDecision({ name: 'web_fetch', arguments: { url: 'https://example.com/a' } }).kind, 'ask');
  assert.equal(changePreview('write', { content: 'line1\nline2' }), '+ line1\n+ line2');
});

test('gate policy: Plan refuses connected tools with the Plan sentence and leaves look-only tools alone', () => {
  assert.equal(planDecision({ name: 'read' }), null);
  assert.equal(planDecision({ name: 'mcp__nostroma-instructions__notes' }), null);
  assert.equal(planDecision({ name: 'mcp__nostroma-agent__search_chats' }), null);
  const denied = planDecision({ name: 'mcp__nostroma-commands__run_it' });
  assert.equal(denied.kind, 'deny');
  assert.equal(denied.reason, PLAN_REFUSAL);
});

test('gate policy: a narrowed tool is denied outside its workspace in every mode', () => {
  const scope = { groups: { files: { name: 'Docs', path: 'C:/Docs' } }, tools: {} };
  assert.equal(scopedDecision(write, { scope, workspace: 'c:/docs' }), null, 'drive letter case is ignored');
  const outside = scopedDecision(write, { scope, workspace: 'C:/Other' });
  assert.equal(outside.kind, 'deny');
  assert.match(outside.reason, /only available in the workspace “Docs”/);
  assert.equal(scopedDecision(write, { scope, workspace: null }).kind, 'deny', 'no workspace never matches');
  assert.equal(scopedDecision(write, {}), null, 'no scope means no workspace limit');
  for (const mode of ['manual', 'plan', 'bypass', 'unknown']) {
    const decision = adjudicate({ mode, exec: read, scope, workspace: 'C:/Other' });
    assert.equal(decision.action, 'deny', mode);
    assert.match(decision.reason, /only available in the workspace “Docs”/);
  }
});

test('gate policy: Plan in adjudicate allows only look-only calls and denies every change', () => {
  assert.deepEqual(adjudicate({ mode: 'plan', exec: read }), { action: 'allow' });
  assert.deepEqual(adjudicate({ mode: 'plan', exec: { name: 'bash', arguments: { command: 'git status' } } }), { action: 'allow' });
  assert.deepEqual(adjudicate({ mode: 'plan', exec: write }), { action: 'deny', reason: PLAN_REFUSAL });
  assert.deepEqual(adjudicate({ mode: 'plan', exec: { name: 'bash', arguments: { command: 'rm -rf x' } } }), { action: 'deny', reason: PLAN_REFUSAL });
  assert.deepEqual(adjudicate({ mode: 'plan', exec: { name: 'mcp__nostroma-commands__run_it', arguments: {} } }), { action: 'deny', reason: PLAN_REFUSAL });
  assert.equal(adjudicate({ mode: 'plan', exec: write }).action, 'deny', 'Plan never asks');
});

test('gate policy: Bypass allows changes and still enforces the workspace scope', () => {
  assert.deepEqual(adjudicate({ mode: 'bypass', exec: write }), { action: 'allow' });
  assert.deepEqual(adjudicate({ mode: 'bypass', exec: { name: 'bash', arguments: { command: 'rm -rf x' } } }), { action: 'allow' });
  const scope = { groups: { files: { name: 'Docs', path: 'C:/Docs' } }, tools: {} };
  const denied = adjudicate({ mode: 'bypass', exec: write, scope, workspace: 'C:/Other' });
  assert.equal(denied.action, 'deny');
  assert.match(denied.reason, /only available in the workspace “Docs”/);
});

test('gate policy: Manual allows look-only calls, asks before changes, and fails closed without an answerer', () => {
  assert.deepEqual(adjudicate({ mode: 'manual', exec: read }), { action: 'allow' });
  assert.deepEqual(adjudicate({ mode: 'manual', exec: { name: 'bash', arguments: { command: 'ls -la' } } }), { action: 'allow' });
  const asked = adjudicate({ mode: 'manual', exec: write });
  assert.equal(asked.action, 'ask');
  assert.equal(asked.reason, 'Create or replace the file a.txt\n+ x');
  assert.deepEqual(
    adjudicate({ mode: 'manual', exec: write, canAsk: false }),
    { action: 'deny', reason: 'No one could answer this request, so nothing ran.' },
  );
  assert.deepEqual(adjudicate({ mode: 'manual', exec: read, canAsk: false }), { action: 'allow' }, 'a look-only call needs no answerer');
  const web = adjudicate({ mode: 'manual', exec: { name: 'web_search', arguments: { queries: ['heat pumps'] } }, provider: 'Exa' });
  assert.equal(web.action, 'ask');
  assert.match(web.reason, /Exa/);
});

test('gate policy: an unknown or missing mode is treated as Manual and never runs a change unasked', () => {
  for (const mode of [undefined, null, '', 'readonly', 'plan-ish', 'own', 'bypass-ish']) {
    const decision = adjudicate({ mode, exec: write });
    assert.equal(decision.action, 'ask', String(mode));
    assert.equal(adjudicate({ mode, exec: write, canAsk: false }).action, 'deny', String(mode));
    assert.equal(adjudicate({ mode, exec: read }).action, 'allow', String(mode));
  }
  assert.deepEqual(adjudicate({ mode: 'PLAN', exec: write }), { action: 'deny', reason: PLAN_REFUSAL });
  assert.deepEqual(adjudicate({ mode: 'Bypass', exec: write }), { action: 'allow' });
});
