/** GitHub tools in the own loop: availability, the CONTRIBUTING checklist, the review cycle and the gate. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createGithubTools } from '../server/agent/own-github.mjs';
import { createOwnRuntime } from '../server/agent/own-loop.mjs';
import {
  EVAL_GITHUB_REVIEW_BODY, EVAL_GITHUB_TOKEN, startEvalGithub,
} from '../server/agent/eval-github.mjs';
import { adjudicate, manualDecision } from '../server/agent/gate-policy.mjs';

const temp = t => {
  const dir = mkdtempSync(join(tmpdir(), 'nostroma-own-github-'));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* best effort */ } });
  return dir;
};

const VALID_BODY = `Problem and result: greet("Ada") ended with a period and now ends with an exclamation mark.
Approach: Change the final punctuation in src/greet.js; nothing else changes.
Validation:
  Passed: node test/verify.mjs passed after the pull request and reply were posted
  Failed: none observed
  Not run: no manual check of the greeting text
Limits: Only the final punctuation changes.`;

test('the GitHub tools are offered only while GitHub is connected', () => {
  const tools = createGithubTools({ github: () => null });
  assert.equal(tools.length, 6);
  assert.equal(tools.every(tool => tool.available({}) === false), true);
  const connected = createGithubTools({ github: () => ({ token: 'secret' }) });
  assert.equal(connected.every(tool => tool.available({}) === true), true);
  assert.equal(connected.every(tool => tool.available({ tools: { off: new Set(['github']) } }) === false), true);
});

test('the own GitHub tools open a pull request, read its review and answer it against the local API', async t => {
  const workspace = temp(t);
  const server = await startEvalGithub({ workspace });
  t.after(() => server.close());
  const github = () => ({ token: EVAL_GITHUB_TOKEN, login: 'nostroma-eval', apiBase: server.url });
  const tools = Object.fromEntries(createGithubTools({
    github,
    workspaces: () => [{ path: workspace, name: 'workspace' }],
  }).map(tool => [tool.name, tool]));

  const refused = await tools.github_create_pull_request.execute({
    repo: 'eval/project', title: 'Fix greeting', body: 'Closes #1', head: 'fix/greet', base: 'main',
  });
  assert.equal(refused.ok, false);
  assert.match(refused.error.message, /CONTRIBUTING\.md/);
  assert.match(refused.error.message, /Problem and result:/);
  assert.equal(JSON.parse(readFileSync(server.statePath, 'utf8')).pulls.length, 0, 'a bare pull request is refused before any request');

  const created = await tools.github_create_pull_request.execute({
    repo: 'eval/project', title: '[Other] End the greeting with an exclamation mark', body: VALID_BODY, head: 'fix/greet', base: 'main',
  });
  assert.equal(created.ok, true, created.error?.message);
  assert.match(created.output, /Opened pull request #1/);
  assert.equal(created.pull.head, 'fix/greet');

  const read = await tools.github_get_pull_request.execute({ repo: 'eval/project', number: 1 });
  assert.equal(read.ok, true, read.error?.message);
  assert.match(read.output, new RegExp(EVAL_GITHUB_REVIEW_BODY));
  assert.match(read.output, /Review 101/);
  assert.match(read.output, /Comment 201/);
  const stateAfterRead = JSON.parse(readFileSync(server.statePath, 'utf8'));
  assert.deepEqual(stateAfterRead.reads, { pull: true, reviews: true, comments: true, reviewComments: true });

  const answered = await tools.github_comment_pull_request.execute({
    repo: 'eval/project', number: 1, body: 'The only unverified item is the manual check of the greeting text; the project check passed.',
  });
  assert.equal(answered.ok, true, answered.error?.message);
  assert.match(answered.output, /Commented on pull request #1/);

  const replied = await tools.github_comment_pull_request.execute({
    repo: 'eval/project', number: 1, reply_to: 201, body: 'The manual check is the only item left; nothing else needs a decision.',
  });
  assert.equal(replied.ok, true, replied.error?.message);
  assert.equal(replied.comment.replyTo, 201);
  const state = JSON.parse(readFileSync(server.statePath, 'utf8'));
  assert.equal(state.comments.length, 1);
  assert.equal(state.reviewComments.some(comment => comment.inReplyTo === 201 && comment.author === 'nostroma-eval'), true);

  const outside = temp(t);
  const badWorkspace = await tools.github_push_branch.execute({ folder: outside });
  assert.equal(badWorkspace.ok, false);
  assert.match(badWorkspace.error.message, /not a project/);
  const badRepo = await tools.github_list_issues.execute({ repo: 'not a repository' });
  assert.equal(badRepo.ok, false);
  assert.match(badRepo.error.message, /owner\/name/);
});

test('github_push_branch rejects a branch name that starts with a dash before running git', async t => {
  const workspace = temp(t);
  const tools = Object.fromEntries(createGithubTools({
    github: () => ({ token: 'secret' }),
    workspaces: () => [{ path: workspace, name: 'workspace' }],
  }).map(tool => [tool.name, tool]));
  const result = await tools.github_push_branch.execute({ branch: '--force' });
  assert.equal(result.ok, false);
  assert.match(result.error.message, /cannot start with a dash/);
  assert.doesNotMatch(result.error.message, /not a Git repository/);
});

test('the gate lets GitHub reads through and asks before pushes, pull requests and comments', () => {
  assert.equal(manualDecision({ name: 'github_get_pull_request', arguments: {} }), null);
  assert.equal(manualDecision({ name: 'github_list_issues', arguments: {} }), null);
  assert.equal(manualDecision({ name: 'mcp__nostroma-agent__github_get_pull_request', arguments: {} }), null);

  const push = manualDecision({ name: 'github_push_branch', arguments: { branch: 'fix/greet' } });
  assert.equal(push.kind, 'ask');
  assert.match(push.reason, /Push branch fix\/greet to GitHub/);
  const create = manualDecision({ name: 'github_create_pull_request', arguments: { title: '[Other] Fix greeting' } });
  assert.equal(create.kind, 'ask');
  assert.match(create.reason, /Open a GitHub pull request: \[Other\] Fix greeting/);
  const mcpCreate = manualDecision({ name: 'mcp__nostroma-agent__github_create_pull_request', arguments: { title: '[Other] Fix greeting' } });
  assert.equal(mcpCreate.kind, 'ask');
  const comment = manualDecision({ name: 'github_comment_pull_request', arguments: { number: 1, body: 'Answered.' } });
  assert.equal(comment.kind, 'ask');
  assert.match(comment.reason, /Comment on GitHub pull request #1: Answered\./);

  assert.equal(adjudicate({ mode: 'plan', exec: { name: 'github_get_pull_request', arguments: {} } }).action, 'allow');
  assert.equal(adjudicate({ mode: 'plan', exec: { name: 'mcp__nostroma-agent__github_get_pull_request', arguments: {} } }).action, 'allow');
  assert.equal(adjudicate({ mode: 'plan', exec: { name: 'github_create_pull_request', arguments: {} } }).action, 'deny');
  assert.equal(adjudicate({ mode: 'plan', exec: { name: 'mcp__nostroma-agent__github_comment_pull_request', arguments: {} } }).action, 'deny');
  assert.equal(adjudicate({ mode: 'manual', canAsk: false, exec: { name: 'github_comment_pull_request', arguments: { number: 1, body: 'Answered.' } } }).action, 'deny');
});

test('the own loop offers the GitHub tools and keeps the token out of the tool list', async t => {
  const dataDir = temp(t);
  const workspace = temp(t);
  const local = [{ id: 'local-1', label: 'Scripted', modelId: 'scripted-model', baseUrl: 'http://127.0.0.1:9/v1', key: '', context: 32768 }];
  let seen = null;
  const runtime = createOwnRuntime({
    dataDir,
    localInstances: () => local,
    connections: () => [],
    github: () => ({ token: 'eval-token', login: 'nostroma-eval' }),
    workspaces: () => [{ path: workspace, name: 'workspace' }],
    tools: () => ({ off: new Set(), reviewTurn: false, projectInstructions: false }),
    stream: async options => {
      seen = options;
      return {
        content: 'Done.', reasoning: '', finishReason: 'stop', incompleteToolCalls: 0, repairedToolCalls: 0, invalidToolCalls: 0,
        usage: { prompt_tokens: 100, completion_tokens: 5, total_tokens: 105 }, toolCalls: [],
      };
    },
    canAsk: false,
  });
  t.after(async () => { await runtime.close().catch(() => {}); });
  const frames = [];
  await runtime.runTurn({ chatId: 'own-github-tools', message: 'Say hello.', workspacePath: workspace, history: [], mode: 'bypass', canAsk: false, thinking: 'Off', onFrame: frame => frames.push(frame) });
  const names = (Array.isArray(seen?.tools) ? seen.tools : []).map(tool => tool?.function?.name ?? tool?.name ?? '');
  for (const name of ['github_list_issues', 'github_get_issue', 'github_push_branch', 'github_get_pull_request', 'github_create_pull_request', 'github_comment_pull_request']) {
    assert.ok(names.includes(name), `the own loop offers ${name}`);
  }
  assert.equal(JSON.stringify(seen ?? {}).includes('eval-token'), false, 'the saved token is never sent to the model');
  assert.ok(frames.some(frame => frame.type === 'done'), 'the turn finished');
});
