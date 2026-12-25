/**
 * sec-1: secret files are refused in every mode by the file tools, the shell tool and the gate,
 * glob/grep never list or search them, and common secret value shapes are redacted.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createOwnTools } from '../server/agent/own-tools.mjs';
import { createFileTools } from '../server/agent/own-tools-fs.mjs';
import { createShellTools } from '../server/agent/own-tools-shell.mjs';
import { adjudicate } from '../server/agent/gate-policy.mjs';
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
  for (const command of ['cat .env', 'Get-Content .ssh/id_rsa', 'echo x > keys/server.pem', 'cp .env.local /tmp/x']) {
    const result = await shell.execute({ command }, { workspace });
    assert.equal(result.ok, false, command);
    assert.equal(result.error.code, 'secret_blocked', command);
    assert.equal(result.exitCode, null);
  }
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
