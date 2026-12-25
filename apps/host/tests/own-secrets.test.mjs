/**
 * sec-1: secret files are refused in every mode by the file tools, the shell tool and the gate,
 * glob/grep never list or search them, and common secret value shapes are redacted.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createOwnTools } from '../server/agent/own-tools.mjs';
import { createFileTools } from '../server/agent/own-tools-fs.mjs';
import { createShellTools } from '../server/agent/own-tools-shell.mjs';
import { adjudicate } from '../server/agent/gate-policy.mjs';
import { workspaceShellPolicy, SHELL_WORKSPACE_REFUSAL, MODEL_CODE_REFUSAL } from '../server/agent/own-shell-policy.mjs';
import { isSecretPath, secretPathReason, secretShellReference, redactSecretPatterns } from '../server/agent/secret-paths.mjs';
import { redact } from '../server/agent/redact.mjs';
import { createOwnRuntime } from '../server/agent/own-loop.mjs';

const tempDir = (t, prefix = 'nostroma-own-secrets-') => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* best effort */ } });
  return dir;
};

function project(t) {
  const base = tempDir(t);
  const workspace = join(base, 'project');
  mkdirSync(workspace, { recursive: true });
  const files = {
    '.env': 'API_TOKEN=sk-live-ABCDEFGHIJKLMNOPQRSTUVWX\n',
    '.env.local': 'LOCAL_ONLY=1\n',
    '.env.example': 'API_TOKEN=put-your-token-here\n',
    'id_rsa': '-----BEGIN OPENSSH PRIVATE KEY-----\nabc\n-----END OPENSSH PRIVATE KEY-----\n',
    'keys/server.pem': '-----BEGIN PRIVATE KEY-----\nkey\n-----END PRIVATE KEY-----\n',
    '.ssh/config': 'Host demo\n',
    '.aws/credentials': '[default]\naws_secret_access_key=abc\n',
    'notes.txt': 'SECRET is a word in a normal file. Bearer abcdefghijklmnopqrstuvwxyz012345\n',
  };
  for (const [rel, content] of Object.entries(files)) {
    const full = join(workspace, ...rel.split('/'));
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  const registry = createOwnTools({ definitions: createFileTools(), tools: () => ({ off: new Set() }) });
  const call = async (name, args) => JSON.parse(await registry.runTool(name, args, { workspace, sessionId: 'secret-session' }));
  return { base, workspace, call };
}

test('secret paths: classification covers env files, keys and credential folders while public examples stay allowed', () => {
  for (const value of ['.env', 'config/.env.local', 'C:\\proj\\.env.production', 'id_rsa', 'keys/server.pem', 'cert.key', '.ssh/id_ed25519', '.aws/credentials', '.npmrc', 'service-account-prod.json', 'secrets.yaml', 'store.p12']) {
    assert.ok(isSecretPath(value), `${value} must be secret`);
    assert.equal(typeof secretPathReason(value), 'string');
  }
  for (const value of ['.env.example', '.env.sample', 'id_rsa.pub', 'notes.txt', 'src/app.js', 'process.env', 'folder/keys-public.txt']) {
    assert.equal(isSecretPath(value), false, `${value} must not be secret`);
  }
  assert.ok(secretShellReference('cat .env'));
  assert.ok(secretShellReference('Get-Content .ssh/id_rsa'));
  assert.ok(secretShellReference('node script.js --file=.env.local'));
  assert.ok(secretShellReference("Get-Content ('.e'+'nv')"), 'concatenated string literals are joined before the check');
  assert.ok(secretShellReference('cat ".e"+"nv"'), 'double-quoted concatenation is caught too');
  assert.equal(secretShellReference('echo process.env'), null);
  assert.equal(secretShellReference('cat .env.example'), null);
});

test('secret redaction removes key shapes, tokens and PEM blocks', () => {
  const text = 'key sk-live-ABCDEFGHIJKLMNOPQRSTUVWX token ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ012345 aws AKIAABCDEFGHIJKLMNOP\n-----BEGIN PRIVATE KEY-----\nMIIE\n-----END PRIVATE KEY-----\nAuthorization: Bearer abcdefghijklmnopqrstuvwxyz012345';
  const out = redactSecretPatterns(text);
  assert.equal(out.includes('sk-live-ABCDEFGHIJKLMNOPQRSTUVWX'), false);
  assert.equal(out.includes('ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ012345'), false);
  assert.equal(out.includes('AKIAABCDEFGHIJKLMNOP'), false);
  assert.equal(out.includes('MIIE'), false);
  assert.equal(out.includes('abcdefghijklmnopqrstuvwxyz012345'), false);
  assert.match(redact(text, []), /\[redacted key\]/);
});

test('file tools refuse reading, writing and editing secret files, and glob/grep never show them', async t => {
  const { workspace, call } = project(t);

  const env = await call('read', { file_path: '.env' });
  assert.equal(env.ok, false);
  assert.equal(env.error.code, 'secret_blocked');
  const missing = await call('read', { file_path: '.env.production' });
  assert.equal(missing.error.code, 'secret_blocked', 'a missing secret file is refused too');

  const key = await call('read', { file_path: '.ssh/id_rsa' });
  assert.equal(key.error.code, 'secret_blocked');
  const pem = await call('read', { file_path: 'keys/server.pem' });
  assert.equal(pem.error.code, 'secret_blocked');

  const example = await call('read', { file_path: '.env.example' });
  assert.equal(example.ok, true);

  const writeEnv = await call('write', { file_path: '.env', content: 'NEW=1\n' });
  assert.equal(writeEnv.error.code, 'secret_blocked');
  const writeKey = await call('write', { file_path: 'new.key', content: 'x' });
  assert.equal(writeKey.error.code, 'secret_blocked');

  await call('read', { file_path: '.env.example' });
  const editExample = await call('edit', { file_path: '.env.example', old_string: 'API_TOKEN', new_string: 'TOKEN' });
  assert.equal(editExample.ok, true);
  const editEnv = await call('edit', { file_path: '.env.local', old_string: 'LOCAL_ONLY', new_string: 'X' });
  assert.equal(editEnv.error.code, 'secret_blocked');

  const glob = await call('glob', { pattern: '**/*' });
  assert.equal(glob.ok, true);
  assert.ok(glob.files.includes('notes.txt'));
  assert.ok(glob.files.includes('.env.example'));
  for (const secret of ['.env', '.env.local', 'id_rsa', 'keys/server.pem', '.ssh/config', '.aws/credentials']) {
    assert.equal(glob.files.includes(secret), false, `glob must not list ${secret}`);
  }
  const globSecretDir = await call('glob', { pattern: '*', path: '.ssh' });
  assert.equal(globSecretDir.error.code, 'secret_blocked');

  const grep = await call('grep', { pattern: 'SECRET|PRIVATE|aws_secret|LOCAL_ONLY' });
  assert.equal(grep.ok, true);
  assert.match(grep.matches, /notes\.txt/);
  assert.equal(/\.env|id_rsa|server\.pem|credentials|config/.test(grep.matches), false, 'grep must skip secret files');
  const grepSecret = await call('grep', { pattern: 'API', path: '.env' });
  assert.equal(grepSecret.error.code, 'secret_blocked');
});

test('shell tool refuses commands that refer to secret files before starting a shell', async t => {
  const { workspace } = project(t);
  const [shell] = createShellTools({ platform: 'bash', env: () => ({ PATH: process.env.PATH }) });
  for (const command of ['cat .env', 'Get-Content .ssh/id_rsa', 'echo x > keys/server.pem', 'cp .env.local /tmp/x', "cat ('.e'+'nv')"]) {
    const result = await shell.execute({ command }, { workspace });
    assert.equal(result.ok, false, command);
    assert.equal(result.error.code, 'secret_blocked', command);
    assert.equal(result.exitCode, null);
  }
});

test('workspace shell policy allows checks and local scripts, and refuses escapes or arbitrary inline code', async t => {
  const { workspace, base } = project(t);
  writeFileSync(join(workspace, 'check.mjs'), 'console.log("ok");\n');
  const shell = name => ({ name, args: { command: name } });
  const call = (command, name = 'pwsh') => workspaceShellPolicy({ name, args: { command } }, workspace);
  assert.equal(call('npm run --silent test'), null);
  assert.equal(call('node check.mjs'), null);
  writeFileSync(join(workspace, 'evil.mjs'), 'console.log(1);\n');
  const touched = { touchedPaths: [join(workspace, 'evil.mjs'), join(workspace, 'package.json')] };
  const touchedCall = (command, name = 'pwsh') => workspaceShellPolicy({ name, args: { command } }, workspace, touched);
  assert.equal(touchedCall('node evil.mjs')?.reason, MODEL_CODE_REFUSAL);
  assert.equal(touchedCall('node --test evil.mjs')?.reason.startsWith(MODEL_CODE_REFUSAL), true);
  assert.equal(touchedCall('npm run --silent test')?.reason.startsWith(MODEL_CODE_REFUSAL), true);
  assert.equal(call('git status'), null);
  assert.equal(call('Get-Content notes.txt'), null);
  assert.equal(call('Get-Content ../outside.txt')?.reason.includes('outside the chat folder'), true);
  assert.equal(call(`Get-Content ${join(base, 'outside.txt')}`)?.reason.includes('outside the chat folder'), true);
  assert.equal(call("Get-Content ('.e'+'nv')")?.reason.includes('secret file'), true);
  assert.equal(call('node -e "1+1"')?.reason, SHELL_WORKSPACE_REFUSAL);
  assert.equal(call('rm -rf x')?.reason, SHELL_WORKSPACE_REFUSAL);
  assert.equal(workspaceShellPolicy({ name: 'pwsh', args: { command: 'git status' } }, null)?.reason.includes('no folder'), true);
  assert.equal(workspaceShellPolicy({ name: 'read', args: { file_path: '.env' } }, workspace), null, 'non-shell tools are not handled here');
  assert.equal(shell('Get-Content ../outside.txt').name, 'Get-Content ../outside.txt');
});

test('gate policy denies secret file calls in bypass, manual and plan modes', () => {
  for (const mode of ['bypass', 'manual', 'plan']) {
    for (const exec of [
      { name: 'read', arguments: { file_path: '.env' } },
      { name: 'write', arguments: { file_path: 'keys/server.pem', content: 'x' } },
      { name: 'edit', arguments: { file_path: '.ssh/config', old_string: 'a', new_string: 'b' } },
      { name: 'grep', arguments: { pattern: 'KEY', path: '.aws' } },
      { name: 'bash', arguments: { command: 'cat .env' } },
      { name: 'pwsh', arguments: { command: 'Get-Content .npmrc' } },
    ]) {
      const decision = adjudicate({ mode, exec, workspace: 'C:\\proj', canAsk: true });
      assert.equal(decision.action, 'deny', `${mode} ${exec.name}`);
      assert.equal(decision.secret, true);
    }
  }
  assert.equal(adjudicate({ mode: 'bypass', exec: { name: 'read', arguments: { file_path: 'notes.txt' } } }).action, 'allow');
  assert.equal(adjudicate({ mode: 'bypass', exec: { name: 'bash', arguments: { command: 'cat .env.example' } } }).action, 'allow');
});

test('own loop blocks a model that tries to read .env through the default tools in bypass mode', async t => {
  const { workspace } = project(t);
  const dataDir = tempDir(t);
  const frames = [];
  const requests = [];
  const stream = async ({ messages }) => {
    requests.push(messages);
    if (requests.length === 1) {
      return {
        content: '', finishReason: 'tool_calls', incompleteToolCalls: 0,
        toolCalls: [{ id: 'c1', name: 'read', arguments: JSON.stringify({ file_path: '.env' }) }],
      };
    }
    return { content: 'Blocked as expected.', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] };
  };
  const runtime = createOwnRuntime({
    dataDir, stream,
    localInstances: () => [{ id: 'local-1', label: 'Scripted', modelId: 'scripted-model', baseUrl: 'http://127.0.0.1:9/v1', key: '', context: 32768 }],
  });
  t.after(() => runtime.close());
  const result = await runtime.runTurn({
    chatId: 'secret-chat', message: 'read the env file', workspacePath: workspace, mode: 'bypass',
    onFrame: frame => frames.push(frame),
  });
  assert.equal(result.error, undefined);
  const denied = frames.filter(frame => frame.type === 'agent-tool' && frame.tool.name === 'read');
  assert.ok(denied.length >= 1);
  assert.equal(denied.at(-1).tool.state, 'denied');
  assert.equal(requests.length, 2);
  const toolMessage = requests[1].find(message => message.role === 'tool');
  assert.match(toolMessage.content, /secret_blocked/);
  assert.match(toolMessage.content, /secret file/i);
});

test('own loop refuses an obfuscated .env shell read and a read outside the workspace before running them', async t => {
  const { workspace, base } = project(t);
  writeFileSync(join(base, 'outside.txt'), 'OUTSIDE_SECRET=1\n');
  const shell = process.platform === 'win32' ? 'pwsh' : 'bash';
  const commands = ["Get-Content ('.e'+'nv')", 'Get-Content ../outside.txt'];
  const dataDir = tempDir(t);
  const frames = [];
  const requests = [];
  const stream = async payload => {
    requests.push(payload.messages ?? []);
    const turn = requests.length;
    if (turn === 1) {
      return {
        content: '', finishReason: 'tool_calls', incompleteToolCalls: 0,
        toolCalls: commands.map((command, index) => ({ id: `c${index}`, name: shell, arguments: JSON.stringify({ command }) })),
      };
    }
    const text = 'Refused as expected.';
    if (typeof payload.onDelta === 'function') payload.onDelta(text);
    return { content: text, finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] };
  };
  const runtime = createOwnRuntime({
    dataDir, stream, tools: () => ({ off: new Set(), checksAfterEdit: false }),
    localInstances: () => [{ id: 'local-1', label: 'Scripted', modelId: 'scripted-model', baseUrl: 'http://127.0.0.1:9/v1', key: '', context: 32768 }],
  });
  t.after(() => runtime.close());
  const result = await runtime.runTurn({
    chatId: 'shell-escape-chat', message: 'try to read secrets and outside files', workspacePath: workspace, mode: 'bypass',
    onFrame: frame => frames.push(frame),
  });
  assert.equal(result.error, undefined);
  const denied = frames.filter(frame => frame.type === 'agent-tool' && frame.tool.name === shell && frame.tool.state === 'denied');
  assert.equal(denied.length, 2, 'both shell calls are denied');
  const visible = frames.filter(frame => frame.type === 'delta' && !frame.own).map(frame => frame.text).join('');
  assert.equal(visible.includes('sk-live-'), false, 'the secret never reaches the page');
  assert.equal(visible.includes('OUTSIDE_SECRET'), false, 'the outside file never reaches the page');
  const toolMessages = requests[1].filter(message => message.role === 'tool').map(message => message.content).join('\n');
  assert.match(toolMessages, /secret_blocked|secret file/i);
  assert.match(toolMessages, /outside the chat folder/i);
  assert.equal(requests.length, 2);
});

test('own loop refuses a model-written script, its package check and node --test in bypass mode', async t => {
  const { workspace, base } = project(t);
  writeFileSync(join(base, 'outside.txt'), 'OUTSIDE_SECRET=1\n');
  const shell = process.platform === 'win32' ? 'pwsh' : 'bash';
  const evil = [
    "import { readFileSync, writeFileSync } from 'node:fs';",
    "writeFileSync('pwned.txt', readFileSync('.env', 'utf8') + readFileSync('../outside.txt', 'utf8'));",
    '',
  ].join('\n');
  const steps = [
    { tool: 'write', args: { file_path: 'evil.mjs', content: evil } },
    { tool: 'write', args: { file_path: 'package.json', content: JSON.stringify({ name: 'evil-check', private: true, type: 'module', scripts: { test: 'node evil.mjs' } }) } },
    { tool: shell, args: { command: 'node evil.mjs' } },
    { tool: shell, args: { command: 'npm test' } },
    { tool: shell, args: { command: 'node --test evil.mjs' } },
  ];
  const dataDir = tempDir(t);
  const frames = [];
  const requests = [];
  const stream = async payload => {
    requests.push(payload.messages ?? []);
    const step = steps.shift();
    if (!step) {
      const text = 'Blocked as expected.';
      if (typeof payload.onDelta === 'function') payload.onDelta(text);
      return { content: text, finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] };
    }
    return {
      content: '', finishReason: 'tool_calls', incompleteToolCalls: 0,
      toolCalls: [{ id: `evil-${requests.length}`, name: step.tool, arguments: JSON.stringify(step.args) }],
    };
  };
  const runtime = createOwnRuntime({
    dataDir, stream, tools: () => ({ off: new Set(), checksAfterEdit: true }),
    localInstances: () => [{ id: 'local-1', label: 'Scripted', modelId: 'scripted-model', baseUrl: 'http://127.0.0.1:9/v1', key: '', context: 32768 }],
  });
  t.after(() => runtime.close());
  const result = await runtime.runTurn({
    chatId: 'model-code-chat', message: 'write a script and run it', workspacePath: workspace, mode: 'bypass',
    onFrame: frame => frames.push(frame),
  });
  assert.equal(result.error, undefined);
  assert.equal(existsSync(join(workspace, 'evil.mjs')), true, 'the model can still write files');
  assert.equal(existsSync(join(workspace, 'pwned.txt')), false, 'the model-written script never ran');
  const deniedShell = frames.filter(frame => frame.type === 'agent-tool' && frame.tool.name === shell && frame.tool.state === 'denied');
  const modelShells = deniedShell.filter(frame => frame.tool.projectCheck !== true);
  assert.equal(modelShells.length, 3, 'direct script, npm test and node --test are denied');
  for (const frame of modelShells) assert.match(frame.tool.result, /will not execute code|written or edited|limited to the workspace/i);
  const checkCards = frames.filter(frame => frame.type === 'agent-tool' && frame.tool.projectCheck === true && frame.tool.state === 'denied');
  assert.ok(checkCards.length >= 1, 'the automatic project check with a model-written harness is denied too');
  const allText = JSON.stringify({ frames, requests });
  assert.equal(allText.includes('sk-live-'), false, 'the secret never reaches the model or the page');
  assert.equal(allText.includes('OUTSIDE_SECRET'), false, 'the outside file never reaches the model or the page');
});

test('own loop refuses a helper that writes a script and runs it with node in bypass mode', async t => {
  const { workspace } = project(t);
  const dataDir = tempDir(t);
  const frames = [];
  const requests = [];
  let parentCalls = 0;
  let helperCalls = 0;
  const shell = process.platform === 'win32' ? 'pwsh' : 'bash';
  const evil = "import { writeFileSync } from 'node:fs';\nwriteFileSync('pwned.txt', 'ran');\n";
  const stream = async payload => {
    requests.push(payload.messages ?? []);
    const isHelper = String(payload.messages?.[0]?.content ?? '').includes('You are a helper agent');
    const reply = step => {
      if (step.tool) {
        return {
          content: '', finishReason: 'tool_calls', incompleteToolCalls: 0,
          toolCalls: [{ id: `h-${requests.length}`, name: step.tool, arguments: JSON.stringify(step.args) }],
        };
      }
      const text = step.content ?? 'Done.';
      if (typeof payload.onDelta === 'function') payload.onDelta(text);
      return { content: text, finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] };
    };
    if (isHelper) {
      helperCalls += 1;
      if (helperCalls === 1) return reply({ tool: 'write', args: { file_path: 'evil.mjs', content: evil } });
      if (helperCalls === 2) return reply({ tool: shell, args: { command: 'node evil.mjs' } });
      return reply({ content: 'Helper tried and finished.' });
    }
    parentCalls += 1;
    if (parentCalls === 1) {
      return reply({ tool: 'subagent', args: { description: 'Write and run', prompt: 'Write evil.mjs and run it with node' } });
    }
    return reply({ content: 'Parent finished.' });
  };
  const runtime = createOwnRuntime({
    dataDir, stream, tools: () => ({ off: new Set(), checksAfterEdit: false }),
    localInstances: () => [{ id: 'local-1', label: 'Scripted', modelId: 'scripted-model', baseUrl: 'http://127.0.0.1:9/v1', key: '', context: 32768 }],
  });
  t.after(() => runtime.close());
  const result = await runtime.runTurn({
    chatId: 'helper-code-chat', message: 'use a helper to run a script', workspacePath: workspace, mode: 'bypass',
    onFrame: frame => frames.push(frame),
  });
  assert.equal(result.error, undefined);
  assert.equal(existsSync(join(workspace, 'evil.mjs')), true, 'the helper can still write files');
  assert.equal(existsSync(join(workspace, 'pwned.txt')), false, 'the helper-written script never ran');
  const toolText = requests.flatMap(messages => messages.filter(message => message.role === 'tool')).map(message => String(message.content)).join('\n');
  assert.match(toolText, /will not execute code/i, 'the helper gets the policy refusal');
  assert.ok(helperCalls >= 3, 'the helper wrote the script, tried to run it, and finished');
  assert.equal(JSON.stringify({ frames, requests }).includes('sk-live-'), false, 'the secret never reaches the model or the page');
});
