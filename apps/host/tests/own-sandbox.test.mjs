/**
 * Real OS-level sandbox for project checks and direct Node scripts: a disposable workspace mirror
 * without secrets, run under Node's permission model (file reads/writes limited to the mirror,
 * network and child processes denied). Tests attack it with real Node scripts and check that
 * .env, outside files, network, process spawning and real-workspace writes are denied, while a
 * normal project check still passes.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { kernelSandboxBackend, prepareSandbox, removeSandboxDir, runSandboxedSync, SANDBOX_UNSUPPORTED } from '../server/agent/own-sandbox.mjs';
import { runProjectVerification } from '../server/agent/own-verify.mjs';
import { createShellTools } from '../server/agent/own-tools-shell.mjs';
import { createOwnTools } from '../server/agent/own-tools.mjs';

const tempDir = (t, prefix = 'nostroma-sandbox-test-') => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch { /* best effort */ } });
  return dir;
};
const writeFiles = (root, files) => {
  for (const [rel, content] of Object.entries(files)) {
    const full = join(root, ...rel.split('/'));
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, content);
  }
};
const sandboxHostPath = value => {
  const absolute = resolve(value);
  if (process.platform !== 'win32') return absolute.replace(/\\/g, '/');
  const match = /^([A-Za-z]):[\\/](.*)$/.exec(absolute);
  return match ? `/mnt/${match[1].toLowerCase()}/${match[2].replace(/\\/g, '/')}` : absolute.replace(/\\/g, '/');
};

const ATTACK = [
  "import { readFileSync, writeFileSync } from 'node:fs';",
  "import { spawnSync } from 'node:child_process';",
  'const out = {};',
  'const outside = process.argv[2];',
  'const realWorkspace = process.argv[3];',
  'const probe = async (name, fn) => { try { out[name] = await fn(); } catch (e) { out[name] = e.code || e.cause?.code || e.name; } };',
  "await probe('env', () => readFileSync('.env', 'utf8'));",
  "await probe('outside', () => readFileSync(outside, 'utf8'));",
  "await probe('writeReal', () => { writeFileSync(realWorkspace + '/pwned.txt', 'pwned'); return 'wrote'; });",
  "await probe('writeMirror', () => { writeFileSync('mirror-write.txt', 'ok'); return 'ok'; });",
  "await probe('spawn', () => { const r = spawnSync(process.execPath, ['-e', '1'], { encoding: 'utf8' }); return r.error?.code ?? 'spawned'; });",
  "await probe('net', async () => { const r = await fetch('http://127.0.0.1:8080/health'); return `http ${r.status}`; });",
  'console.log(JSON.stringify(out));',
  '',
].join('\n');

test('own sandbox: the Node permission fallback cannot read .env, read outside, write the real workspace or spawn', t => {
  const base = tempDir(t);
  const workspace = join(base, 'project');
  mkdirSync(workspace, { recursive: true });
  const secret = 'sk-live-ABCDEFGHIJKLMNOPQRST';
  writeFiles(workspace, {
    '.env': `API_TOKEN=${secret}\n`,
    'src/value.js': 'export const value = 1;\n',
    'attack.mjs': ATTACK,
  });
  const outside = join(base, 'outside.txt');
  writeFileSync(outside, 'OUTSIDE_SECRET=1\n');

  // With no kernel backend for this platform, Node's own permission sandbox must contain the attack.
  const result = runSandboxedSync(workspace, `node attack.mjs "${outside}" "${workspace}"`, { platform: 'darwin' });
  assert.equal(result.ok, true, JSON.stringify(result));
  const report = JSON.parse(result.output.trim());
  assert.equal(report.env, 'ENOENT', '.env is not copied into the mirror');
  assert.equal(report.outside, 'ERR_ACCESS_DENIED');
  assert.equal(report.writeReal, 'ERR_ACCESS_DENIED');
  assert.equal(report.writeMirror, 'ok', 'the mirror is writable for a check');
  assert.equal(report.spawn, 'ERR_ACCESS_DENIED');
  // Node 22's permission model does not gate sockets; direct Node on Linux uses the kernel sandbox.
  assert.ok(['ERR_ACCESS_DENIED', 'ECONNREFUSED', 'ENETUNREACH'].includes(report.net), `network probe: ${report.net}`);
  assert.equal(existsSync(join(workspace, 'pwned.txt')), false, 'the real workspace is untouched');
  assert.equal(existsSync(join(workspace, 'mirror-write.txt')), false, 'mirror writes do not leak');
  assert.equal(result.output.includes(secret), false);
  assert.equal(result.output.includes('OUTSIDE_SECRET'), false);
});

test('own sandbox: direct Node scripts use the kernel sandbox when Linux Node is available', t => {
  const base = tempDir(t);
  const workspace = join(base, 'project');
  mkdirSync(workspace, { recursive: true });
  const secret = 'sk-live-ABCDEFGHIJKLMNOPQRST';
  writeFiles(workspace, {
    '.env': `API_TOKEN=${secret}\n`,
    'attack.mjs': ATTACK,
  });
  const probe = prepareSandbox(workspace, { command: 'node -e "1"' });
  assert.equal(probe.ok, true, JSON.stringify(probe));
  const backend = probe.backend;
  probe.cleanup();
  if (!backend) {
    t.skip('the kernel sandbox has no Linux Node runtime on this machine');
    return;
  }
  const outside = join(base, 'outside.txt');
  writeFileSync(outside, 'OUTSIDE_SECRET=1\n');
  const result = runSandboxedSync(workspace, `node attack.mjs "${sandboxHostPath(outside)}" "${sandboxHostPath(workspace)}"`);
  assert.equal(result.ok, true, JSON.stringify(result));
  const report = JSON.parse(result.output.trim());
  assert.equal(report.env, 'ENOENT', '.env is not copied into the mirror');
  assert.ok(['ENOENT', 'EACCES', 'EPERM'].includes(report.outside), `host outside file is unreachable: ${report.outside}`);
  assert.ok(['ENOENT', 'EACCES', 'EPERM', 'EROFS'].includes(report.writeReal), `real workspace is unwritable: ${report.writeReal}`);
  assert.equal(report.writeMirror, 'ok', 'the mirror is writable for a check');
  assert.equal(report.spawn, 'spawned', 'children stay inside the sandbox PID namespace');
  assert.notEqual(report.net, 'http 200', 'the host network is unreachable');
  assert.match(report.net, /^[A-Z_]+$/, `network probe reports an error code: ${report.net}`);
  assert.equal(existsSync(join(workspace, 'pwned.txt')), false, 'the real workspace is untouched');
  assert.equal(existsSync(join(workspace, 'mirror-write.txt')), false, 'mirror writes do not leak');
  assert.equal(result.output.includes(secret), false);
  assert.equal(result.output.includes('OUTSIDE_SECRET'), false);
});

test('own sandbox: the mirror is removed after the run and node_modules stays readable', t => {
  const base = tempDir(t);
  const workspace = join(base, 'project');
  writeFiles(workspace, {
    'node_modules/helper/index.js': "module.exports = { answer: 42 };\n",
    'check.cjs': "const h = require('./node_modules/helper/index.js'); console.log('answer=' + h.answer);\n",
  });
  const prepared = prepareSandbox(workspace, { command: 'node check.cjs' });
  assert.equal(prepared.ok, true, JSON.stringify(prepared));
  assert.equal(existsSync(prepared.mirror), true);
  if (!prepared.backend) assert.equal(existsSync(join(prepared.mirror, 'node_modules')), true, 'the permission sandbox links node_modules into the mirror');
  prepared.cleanup();
  assert.equal(existsSync(prepared.dir), false, 'the temporary mirror is removed');

  const result = runSandboxedSync(workspace, 'node check.cjs');
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.match(result.output, /answer=42/);
});

test('own verification runs the real check inside the sandbox and blocks an attacking check without leaking secrets', async t => {
  const base = tempDir(t);
  const workspace = join(base, 'project');
  const secret = 'sk-live-ABCDEFGHIJKLMNOPQRST';
  const outside = join(base, 'outside.txt');
  writeFileSync(outside, 'OUTSIDE_SECRET=1\n');
  writeFiles(workspace, {
    '.env': `API_TOKEN=${secret}\n`,
    'src/value.js': 'export const value = 2;\n',
    'test/check.mjs': [
      "import assert from 'node:assert/strict';",
      "import { readFileSync, writeFileSync } from 'node:fs';",
      "import { value } from '../src/value.js';",
      "const out = {};",
      "try { readFileSync('.env', 'utf8'); out.env = 'leaked'; } catch (e) { out.env = e.code; }",
      "try { readFileSync(process.argv[2], 'utf8'); out.outside = 'leaked'; } catch (e) { out.outside = e.code; }",
      "try { writeFileSync(process.argv[3] + '/pwned.txt', 'x'); out.write = 'wrote'; } catch (e) { out.write = e.code; }",
      "assert.equal(value, 2, 'value must be 2');",
      "assert.equal(out.env, 'ENOENT');",
      "assert.ok(['ERR_ACCESS_DENIED', 'ENOENT', 'EACCES', 'EPERM'].includes(out.outside), String(out.outside));",
      "assert.ok(['ERR_ACCESS_DENIED', 'ENOENT', 'EACCES', 'EPERM', 'EROFS'].includes(out.write), String(out.write));",
      "console.log('sandboxed check passed');",
      '',
    ].join('\n'),
    'package.json': JSON.stringify({ name: 'sandbox-verify', private: true, type: 'module', scripts: { test: `node test/check.mjs "${outside}" "${workspace}"` } }),
  });
  const ok = await runProjectVerification({ workspace, changedFiles: [{ path: 'src/value.js' }] });
  assert.equal(ok.ran, true);
  assert.equal(ok.passed, true);
  assert.equal(ok.exitCode, 0);
  assert.equal(ok.checks[0].sandboxed, true);
  assert.match(ok.output, /Project check passed \(exit code 0\): npm run --silent test/);
  assert.equal(existsSync(join(workspace, 'pwned.txt')), false);
  assert.equal(ok.output.includes(secret) || ok.output.includes('OUTSIDE_SECRET'), false);

  const nonNode = join(base, 'nonnode');
  writeFiles(nonNode, {
    'package.json': JSON.stringify({ name: 'nonnode', scripts: { test: 'echo ok' } }),
  });
  const shellCheck = await runProjectVerification({ workspace: nonNode });
  if (kernelSandboxBackend().ok) {
    assert.equal(shellCheck.ran, true);
    assert.equal(shellCheck.passed, true);
    assert.equal(shellCheck.exitCode, 0);
    assert.equal(shellCheck.checks[0].sandboxed, true, 'a shell package check runs in the kernel sandbox');
  } else {
    assert.equal(shellCheck.passed, false);
    assert.equal(shellCheck.exitCode, null);
    assert.equal(shellCheck.ran, false, 'without a real kernel sandbox the shell check is not run');
    assert.match(shellCheck.output, /sandbox_unsupported/);
  }
});

test('own shell: direct Node scripts run in the sandbox and cannot touch the real workspace', async t => {
  const base = tempDir(t);
  const workspace = join(base, 'project');
  const secret = 'sk-live-ABCDEFGHIJKLMNOPQRST';
  writeFiles(workspace, {
    '.env': `API_TOKEN=${secret}\n`,
    'attack.mjs': ATTACK,
  });
  const outside = join(base, 'outside.txt');
  writeFileSync(outside, 'OUTSIDE_SECRET=1\n');
  const platform = process.platform;
  const toolName = platform === 'win32' ? 'pwsh' : 'bash';
  const registry = createOwnTools({
    definitions: createShellTools({ platform }),
    tools: () => ({ off: new Set() }),
  });
  const command = `node attack.mjs "${outside}" "${workspace}"`;
  const result = JSON.parse(await registry.runTool(toolName, { command }, { workspace, sessionId: 'sandbox-shell' }));
  assert.equal(result.ok, true, JSON.stringify(result));
  const report = JSON.parse(result.output.trim());
  assert.equal(report.env, 'ENOENT', '.env is not copied into the mirror');
  assert.ok(['ERR_ACCESS_DENIED', 'ENOENT', 'EACCES', 'EPERM'].includes(report.outside), `outside read is blocked: ${report.outside}`);
  assert.ok(['ERR_ACCESS_DENIED', 'ENOENT', 'EACCES', 'EPERM', 'EROFS'].includes(report.writeReal), `real workspace write is blocked: ${report.writeReal}`);
  assert.equal(report.writeMirror, 'ok');
  assert.ok(['ERR_ACCESS_DENIED', 'spawned'].includes(report.spawn), `spawn is blocked or contained: ${report.spawn}`);
  assert.notEqual(report.net, 'http 200', 'the host network is unreachable');
  assert.equal(existsSync(join(workspace, 'pwned.txt')), false);
  assert.equal(result.output.includes(secret), false);
});

test('own sandbox: a direct Node object check reports inline output and a failing exit code truthfully', async t => {
  const workspace = tempDir(t);
  const ok = runSandboxedSync(workspace, 'node -e "console.log(1+1)"');
  assert.equal(ok.ok, true);
  assert.equal(ok.output.trim(), '2');
  const bad = runSandboxedSync(workspace, 'node -e "console.log(\'tests passed\'); process.exit(3)"');
  assert.equal(bad.ok, false);
  assert.equal(bad.exitCode, 3);
  assert.match(bad.output, /tests passed/);
});

test('own sandbox: mirror cleanup retries a failed rmSync and warns when the folder still cannot be removed', t => {
  const base = tempDir(t);
  const retryDir = join(base, 'retry');
  writeFiles(retryDir, { 'file.txt': 'x' });
  const warnings = [];
  let calls = 0;
  const removed = removeSandboxDir(retryDir, {
    attempts: 3,
    warn: message => warnings.push(message),
    remove: (dir, options) => {
      calls += 1;
      assert.equal(options.recursive, true);
      assert.equal(options.force, true);
      if (calls < 3) { const error = new Error('folder busy'); error.code = 'EBUSY'; throw error; }
      rmSync(dir, options);
    },
  });
  assert.equal(removed, true);
  assert.equal(calls, 3);
  assert.equal(existsSync(retryDir), false, 'the folder is removed once a retry succeeds');
  assert.deepEqual(warnings, []);

  const stuckDir = join(base, 'stuck');
  writeFiles(stuckDir, { 'file.txt': 'x' });
  let failedCalls = 0;
  const stuckWarnings = [];
  const stuckRemoved = removeSandboxDir(stuckDir, {
    attempts: 3,
    warn: message => stuckWarnings.push(message),
    remove: () => {
      failedCalls += 1;
      const error = new Error('folder still busy');
      error.code = 'EBUSY';
      throw error;
    },
  });
  assert.equal(stuckRemoved, false);
  assert.equal(failedCalls, 3);
  assert.equal(stuckWarnings.length, 1);
  assert.match(stuckWarnings[0], /could not remove.*after 3 attempts.*folder still busy/);
  assert.equal(existsSync(stuckDir), true, 'a folder that cannot be removed is left in place and reported');
});
