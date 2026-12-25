/**
 * sec-3: PreToolUse and PostToolUse hooks. PreToolUse blocks a tool call on a non-zero exit,
 * timeout, missing command or broken config (fail closed); PostToolUse runs after the tool and
 * receives its result. The own loop wires both around real tool calls.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHooks, hooksFile, readHooksConfig } from '../server/agent/hooks.mjs';
import { createOwnRuntime } from '../server/agent/own-loop.mjs';

const tempDir = (t, prefix = 'nostroma-own-hooks-') => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* best effort */ } });
  return dir;
};

const PRE_SCRIPT = `
import { readFileSync } from 'node:fs';
const raw = readFileSync(0, 'utf8');
const payload = JSON.parse(raw || '{}');
const text = [payload.tool?.args?.content, payload.tool?.args?.command, payload.tool?.args?.file_path].join(' ');
if (text.includes('blocked')) { process.stderr.write('policy says no\\nsecond line\\n'); process.exit(3); }
process.exit(0);
`;
const POST_SCRIPT = `
import { appendFileSync, readFileSync } from 'node:fs';
const raw = readFileSync(0, 'utf8');
appendFileSync(process.argv[2], raw + '\\n');
process.exit(0);
`;
const HANG_SCRIPT = 'setTimeout(() => {}, 60000);';

function writeScripts(t, dir) {
  const pre = join(dir, 'pre.mjs');
  const post = join(dir, 'post.mjs');
  const hang = join(dir, 'hang.mjs');
  writeFileSync(pre, PRE_SCRIPT);
  writeFileSync(post, POST_SCRIPT);
  writeFileSync(hang, HANG_SCRIPT);
  return { pre, post, hang };
}

function writeHooks(dataDir, config) {
  mkdirSync(join(dataDir, 'agent'), { recursive: true });
  writeFileSync(hooksFile(dataDir), JSON.stringify(config, null, 2));
}

const tool = (name, args = {}, callId = 'c1') => ({ name, args, callId });

test('hooks: PreToolUse allows on exit 0 and blocks with stderr on non-zero, matching by tool name', async t => {
  const dataDir = tempDir(t);
  const { pre } = writeScripts(t, dataDir);
  writeHooks(dataDir, { PreToolUse: [{ matcher: 'write|edit', command: process.execPath, args: [pre] }] });
  const hooks = createHooks({ dataDir });

  const allowed = await hooks.preToolUse({ tool: tool('write', { file_path: 'a.txt', content: 'fine' }) });
  assert.equal(allowed.allow, true);
  assert.equal(allowed.ran, 1);

  const blocked = await hooks.preToolUse({ tool: tool('write', { file_path: 'a.txt', content: 'blocked' }) });
  assert.equal(blocked.allow, false);
  assert.equal(blocked.reason, 'policy says no');

  const otherTool = await hooks.preToolUse({ tool: tool('read', { file_path: 'a.txt' }) });
  assert.equal(otherTool.allow, true);
  assert.equal(otherTool.ran, 0, 'the matcher only matches write and edit');
});

test('hooks: broken config, missing command and timeout all fail closed for PreToolUse', async t => {
  const dataDir = tempDir(t);
  const { hang } = writeScripts(t, dataDir);
  const hooks = createHooks({ dataDir });

  assert.equal(readHooksConfig(dataDir).ok, true, 'a missing hooks.json means no hooks');
  mkdirSync(join(dataDir, 'agent'), { recursive: true });
  writeFileSync(hooksFile(dataDir), '{ not json');
  const broken = await hooks.preToolUse({ tool: tool('write', {}) });
  assert.equal(broken.allow, false);
  assert.match(broken.reason, /hooks\.json could not be read/);

  writeHooks(dataDir, { PreToolUse: [{ command: join(dataDir, 'no-such-hook.exe') }] });
  const missing = await hooks.preToolUse({ tool: tool('write', {}) });
  assert.equal(missing.allow, false);
  assert.match(missing.reason, /could not start/);

  writeHooks(dataDir, { PreToolUse: [{ command: process.execPath, args: [hang], timeoutMs: 120 }] });
  const started = Date.now();
  const timedOut = await hooks.preToolUse({ tool: tool('write', {}) });
  assert.equal(timedOut.allow, false);
  assert.match(timedOut.reason, /timed out/);
  assert.ok(Date.now() - started < 5000, 'a timed-out hook does not hold the turn');
});

test('hooks: PostToolUse receives the tool result and its failure never blocks the result', async t => {
  const dataDir = tempDir(t);
  const { post } = writeScripts(t, dataDir);
  const logFile = join(dataDir, 'post.log');
  writeHooks(dataDir, {
    hooks: {
      PostToolUse: [{ matcher: '*', command: process.execPath, args: [post, logFile] }],
      PreToolUse: [{ matcher: 'write', command: process.execPath, args: [post, join(dataDir, 'pre.log')] }],
    },
  });
  const hooks = createHooks({ dataDir });
  const outcome = await hooks.postToolUse({
    tool: tool('write', { file_path: 'a.txt', content: 'x' }, 'call-9'),
    sessionId: 's1', chatId: 'chat-1', workspace: dataDir, mode: 'bypass',
    result: '{"ok":true,"path":"a.txt"}',
  });
  assert.equal(outcome.allow, true);
  assert.equal(outcome.ran, 1);
  assert.deepEqual(outcome.errors, []);
  const entries = readFileSync(logFile, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.equal(entries.length, 1);
  assert.equal(entries[0].event, 'PostToolUse');
  assert.equal(entries[0].tool.name, 'write');
  assert.equal(entries[0].tool.callId, 'call-9');
  assert.equal(entries[0].result, '{"ok":true,"path":"a.txt"}');
  assert.equal(entries[0].sessionId, 's1');

  // A failing PostToolUse hook is reported but still allows (the tool already ran).
  writeHooks(dataDir, { PostToolUse: [{ command: join(dataDir, 'no-such-hook.exe') }] });
  const failed = await hooks.postToolUse({ tool: tool('write', {}) });
  assert.equal(failed.allow, true);
  assert.equal(failed.errors.length, 1);

  // A missing PostToolUse file runs nothing and reports no errors.
  rmSync(hooksFile(dataDir));
  const none = await hooks.postToolUse({ tool: tool('write', {}) });
  assert.equal(none.allow, true);
  assert.equal(none.ran, 0);
});

const LOCAL = [{ id: 'local-1', label: 'Scripted', modelId: 'scripted-model', baseUrl: 'http://127.0.0.1:9/v1', key: '', context: 32768 }];
const writeDefinition = execute => ({
  name: 'write', group: 'files', description: 'Write one test file.',
  parameters: {
    type: 'object',
    properties: { file_path: { type: 'string' }, content: { type: 'string' } },
    required: ['file_path', 'content'],
  },
  execute,
});

test('own loop: PreToolUse blocks a write before it runs and PostToolUse sees an allowed write result', async t => {
  const dataDir = tempDir(t);
  const workspace = tempDir(t);
  const { pre, post } = writeScripts(t, dataDir);
  const logFile = join(dataDir, 'post.log');
  writeHooks(dataDir, {
    PreToolUse: [{ matcher: 'write', command: process.execPath, args: [pre] }],
    PostToolUse: [{ matcher: 'write', command: process.execPath, args: [post, logFile] }],
  });
  const executed = [];
  const requests = [];
  const stream = async ({ messages }) => {
    requests.push(messages);
    if (messages.at(-1)?.role !== 'tool') {
      const userText = messages.filter(message => message.role === 'user').map(message => String(message.content)).join(' ');
      const blocked = userText.includes('blocked');
      return {
        content: '', finishReason: 'tool_calls', incompleteToolCalls: 0,
        toolCalls: [{ id: `call_${requests.length}`, name: 'write', arguments: JSON.stringify({ file_path: `f${requests.length}.txt`, content: blocked ? 'blocked value' : 'fine value' }) }],
      };
    }
    return { content: 'All set.', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] };
  };
  const runtime = createOwnRuntime({
    dataDir, stream,
    localInstances: () => LOCAL,
    toolDefinitions: [writeDefinition(async args => { executed.push(args); return { ok: true, path: args.file_path }; })],
  });
  t.after(() => runtime.close());

  const frames = [];
  const first = await runtime.runTurn({ chatId: 'hook-chat', message: 'write blocked-note', workspacePath: workspace, mode: 'bypass', onFrame: frame => frames.push(frame) });
  assert.equal(first.error, undefined);
  assert.equal(executed.length, 0, 'the blocked write never ran');
  const cards = frames.filter(frame => frame.type === 'agent-tool' && frame.tool.name === 'write');
  assert.equal(cards.at(-1).tool.state, 'denied');
  const deniedTool = requests[1].find(message => message.role === 'tool');
  assert.match(deniedTool.content, /hook_blocked/);
  assert.match(deniedTool.content, /policy says no/);
  assert.equal(existsSync(logFile), false, 'PostToolUse does not run for a blocked call');

  // The same hook script allows a write without the word "blocked".
  const stream2 = async ({ messages }) => {
    if (messages.at(-1)?.role !== 'tool') {
      return {
        content: '', finishReason: 'tool_calls', incompleteToolCalls: 0,
        toolCalls: [{ id: 'ok_1', name: 'write', arguments: JSON.stringify({ file_path: 'ok.txt', content: 'fine value' }) }],
      };
    }
    return { content: 'Written.', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] };
  };
  const runtime2 = createOwnRuntime({
    dataDir, stream: stream2,
    localInstances: () => LOCAL,
    toolDefinitions: [writeDefinition(async args => { executed.push(args); return { ok: true, path: args.file_path }; })],
  });
  t.after(() => runtime2.close());
  const frames2 = [];
  const second = await runtime2.runTurn({ chatId: 'hook-chat-2', message: 'write ok', workspacePath: workspace, mode: 'bypass', onFrame: frame => frames2.push(frame) });
  assert.equal(second.error, undefined);
  assert.equal(executed.length, 1);
  assert.equal(executed[0].file_path, 'ok.txt');
  const cards2 = frames2.filter(frame => frame.type === 'agent-tool' && frame.tool.name === 'write');
  assert.equal(cards2.at(-1).tool.state, 'done');
  const logged = readFileSync(logFile, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.equal(logged.length, 1);
  assert.equal(logged[0].event, 'PostToolUse');
  assert.equal(logged[0].tool.args.file_path, 'ok.txt');
  assert.match(logged[0].result, /"ok":true/);
});
