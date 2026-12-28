/**
 * sec-3: PreToolUse and PostToolUse hooks. PreToolUse blocks a tool call on a non-zero exit,
 * timeout, missing command or broken config (fail closed); PostToolUse runs after the tool and
 * receives its result. The own loop wires both around real tool calls.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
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
import { readFileSync } from 'node:fs';
const raw = readFileSync(0, 'utf8');
process.stdout.write(raw + '\\n');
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

test('hooks: PostToolUse receives the tool result, its output is reported, and its failure never blocks the result', async t => {
  const dataDir = tempDir(t);
  const { post } = writeScripts(t, dataDir);
  writeHooks(dataDir, {
    hooks: {
      PostToolUse: [{ matcher: '*', command: process.execPath, args: [post] }],
      PreToolUse: [{ matcher: 'write', command: process.execPath, args: [post] }],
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
  assert.equal(outcome.outputs.length, 1);
  const entries = outcome.outputs[0].stdout.trim().split('\n').map(line => JSON.parse(line));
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

test('hooks: run in the sandbox with a clean environment, no .env, no outside files and no network', async t => {
  const dataDir = tempDir(t);
  const workspace = tempDir(t);
  const base = tempDir(t);
  const outside = join(base, 'outside.txt');
  writeFileSync(outside, 'OUTSIDE_SECRET=1\n');
  writeFileSync(join(workspace, '.env'), 'API_TOKEN=sk-live-HOOKSECRET1234567890\n');
  let hits = 0;
  const server = createServer((req, res) => { hits += 1; res.end('ok'); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const port = server.address().port;
  const script = join(workspace, 'probe.mjs');
  writeFileSync(script, `
import { readFileSync } from 'node:fs';
const payload = JSON.parse(readFileSync(0, 'utf8') || '{}');
const probe = fn => { try { return { ok: true, value: fn() }; } catch (e) { return { ok: false, error: e.code || e.name }; } };
const envProbe = {
  secret: Object.hasOwn(process.env, 'NOSTROMA_HOOK_TEST_SECRET'),
  explicit: process.env.HOOK_EXPLICIT === 'yes',
};
const envFile = probe(() => readFileSync('.env', 'utf8'));
const outsideFile = probe(() => readFileSync(payload.tool.args.outside, 'utf8'));
let network;
try {
  const res = await fetch('http://127.0.0.1:' + payload.tool.args.port + '/', { signal: AbortSignal.timeout(1500) });
  network = { ok: true, status: res.status };
} catch (e) { network = { ok: false, error: e.code || e.cause?.code || e.name }; }
console.log(JSON.stringify({ envProbe, envFile, outsideFile, network }));
`);
  writeHooks(dataDir, { PreToolUse: [{ command: process.execPath, args: [script], env: { HOOK_EXPLICIT: 'yes' } }] });
  const previous = process.env.NOSTROMA_HOOK_TEST_SECRET;
  process.env.NOSTROMA_HOOK_TEST_SECRET = 'sk-live-HOOKSECRET1234567890';
  t.after(() => { if (previous === undefined) delete process.env.NOSTROMA_HOOK_TEST_SECRET; else process.env.NOSTROMA_HOOK_TEST_SECRET = previous; });
  const hooks = createHooks({ dataDir });
  const outcome = await hooks.preToolUse({ workspace, tool: tool('probe', { outside, port }) });
  assert.equal(outcome.allow, true, JSON.stringify(outcome));
  assert.equal(outcome.ran, 1);
  const report = JSON.parse(outcome.outputs[0].stdout.trim().split('\n').at(-1));
  assert.equal(report.envProbe.secret, false, 'an inherited secret env var is not in the hook environment');
  assert.equal(report.envProbe.explicit, true, 'the hook env entry is passed into the sandbox');
  assert.equal(report.envFile.ok, false, '.env is not copied into the mirror');
  assert.equal(report.outsideFile.ok, false, 'a host file outside the mirror is not readable');
  assert.notEqual(report.network.ok, true, 'the network is not reachable');
  assert.equal(hits, 0, 'the sandbox never reached the host loopback server');
  assert.equal(JSON.stringify(report).includes('sk-live-HOOKSECRET'), false);
  assert.equal(JSON.stringify(report).includes('OUTSIDE_SECRET'), false);
});

test('hooks: a shell string or unsupported command fails closed in the sandbox', async t => {
  const dataDir = tempDir(t);
  const hooks = createHooks({ dataDir });
  writeHooks(dataDir, { PreToolUse: [{ command: 'echo done' }] });
  const shell = await hooks.preToolUse({ tool: tool('write', { file_path: 'a.txt' }) });
  assert.equal(shell.allow, false);
  assert.match(shell.reason, /sandbox/);
  writeHooks(dataDir, { PostToolUse: [{ command: 'echo done' }] });
  const post = await hooks.postToolUse({ tool: tool('write', {}), result: '{"ok":true}' });
  assert.equal(post.allow, true);
  assert.match(post.errors[0], /sandbox/);
});

test('hooks: a timeout returns promptly and kills the hook and its child process', async t => {
  const dataDir = tempDir(t);
  const marker = `nostroma-hook-grandchild-${randomUUID()}`;
  const script = join(dataDir, 'tree.mjs');
  writeFileSync(script, `
import { spawn } from 'node:child_process';
try {
  spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000); // ${marker}'], { stdio: 'ignore' });
} catch { /* child processes blocked by this sandbox */ }
setInterval(() => {}, 1000);
`);
  writeHooks(dataDir, { PreToolUse: [{ command: process.execPath, args: [script], timeoutMs: 900 }] });
  const hooks = createHooks({ dataDir });
  const started = Date.now();
  const outcome = await hooks.preToolUse({ tool: tool('write', {}) });
  const elapsed = Date.now() - started;
  assert.equal(outcome.allow, false);
  assert.match(outcome.reason, /timed out/);
  assert.ok(elapsed < 15000, `hook timeout returned promptly: ${elapsed} ms`);
  await new Promise(resolve => setTimeout(resolve, 600));
  const canUseWsl = process.platform === 'win32'
    && spawnSync('wsl.exe', ['-e', 'true'], { windowsHide: true, timeout: 10_000 }).status === 0;
  // The bracket keeps the check command itself from matching its own cmdline.
  const pattern = `${marker.slice(0, -1)}[${marker.slice(-1)}]`;
  const check = `grep -l ${JSON.stringify(pattern)} /proc/[0-9]*/cmdline 2>/dev/null || true`;
  const probe = process.platform === 'win32'
    ? (canUseWsl ? spawnSync('wsl.exe', ['-e', 'sh', '-c', check], { encoding: 'utf8', windowsHide: true, timeout: 15_000 }) : null)
    : spawnSync('sh', ['-c', check], { encoding: 'utf8', timeout: 15_000 });
  if (probe) assert.equal(String(probe.stdout ?? '').trim(), '', 'the grandchild process is gone after the timeout');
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
  const logs = [];
  // PostToolUse only reports through its exit code and streams in the sandbox; make it fail with
  // the payload on stderr when the result is wrong, and pass silently when it is right.
  const checkPost = `
import { readFileSync } from 'node:fs';
const payload = JSON.parse(readFileSync(0, 'utf8') || '{}');
const ok = payload.event === 'PostToolUse' && payload.tool?.name === 'write' && payload.tool?.args?.file_path === 'ok.txt' && String(payload.result).includes('"ok":true');
if (!ok) { process.stderr.write(JSON.stringify(payload)); process.exit(3); }
`;
  writeFileSync(post, checkPost);
  writeHooks(dataDir, {
    PreToolUse: [{ matcher: 'write', command: process.execPath, args: [pre] }],
    PostToolUse: [{ matcher: 'write', command: process.execPath, args: [post] }],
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
    dataDir, stream, log: message => logs.push(String(message)),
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
  assert.equal(logs.some(line => /post hooks reported/.test(line)), false, 'PostToolUse does not run for a blocked call');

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
    dataDir, stream: stream2, log: message => logs.push(String(message)),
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
  assert.equal(logs.some(line => /post hooks reported/.test(line)), false, 'the PostToolUse hook received the allowed write result');
});
