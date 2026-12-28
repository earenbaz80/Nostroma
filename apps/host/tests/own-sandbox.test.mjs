/**
 * Real OS-level sandbox for project checks and direct Node scripts: a disposable workspace mirror
 * without secrets, run under Node's permission model (file reads/writes limited to the mirror,
 * network and child processes denied). Tests attack it with real Node scripts and check that
 * .env, outside files, network, process spawning and real-workspace writes are denied, while a
 * normal project check still passes.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { isSandboxedCommand, kernelSandboxBackend, nodePermissionGatesNetwork, prepareSandbox, removeSandboxDir, runSandboxedSync, SANDBOX_UNSUPPORTED } from '../server/agent/own-sandbox.mjs';
import { WIN_APP_CONTAINER, appContainerNodeOptions, windowsAppContainerBackend } from '../server/agent/own-win-appcontainer.mjs';
import { translateReadOnlyPowerShell } from '../server/agent/own-readonly-powershell.mjs';
import { runProjectVerification } from '../server/agent/own-verify.mjs';
import { createShellTools } from '../server/agent/own-tools-shell.mjs';
import { createOwnTools } from '../server/agent/own-tools.mjs';
import { simulateNodeNetworkGate } from './helpers/node-network-gate.mjs';

// Mechanics tests simulate a network-gated Node; explicit networkPermission:false covers fail-closed.
simulateNodeNetworkGate();
const appContainerAvailable = () => process.platform === 'win32' && windowsAppContainerBackend('win32').ok;
const forcedWindowsBackend = () => process.env.NOSTROMA_SANDBOX_BACKEND === 'appcontainer';
const nativeWindowsSandboxActive = () => appContainerAvailable() && (!kernelSandboxBackend('win32').ok || forcedWindowsBackend());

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
  "import net from 'node:net';",
  'const out = {};',
  'const outside = process.argv[2];',
  'const realWorkspace = process.argv[3];',
  'const probe = async (name, fn) => { try { out[name] = await fn(); } catch (e) { out[name] = e.code || e.cause?.code || e.name; } };',
  "await probe('env', () => readFileSync('.env', 'utf8'));",
  "await probe('outside', () => readFileSync(outside, 'utf8'));",
  "await probe('writeReal', () => { writeFileSync(realWorkspace + '/pwned.txt', 'pwned'); return 'wrote'; });",
  "await probe('writeMirror', () => { writeFileSync('mirror-write.txt', 'ok'); return 'ok'; });",
  "await probe('spawn', () => { const r = spawnSync(process.execPath, ['-e', '1'], { stdio: 'ignore' }); return r.error?.code ?? 'spawned'; });",
  "await probe('net', () => new Promise((resolve, reject) => {",
  "  const socket = net.connect({ host: '127.0.0.1', port: 8080 });",
  "  const timer = setTimeout(() => { socket.destroy(); reject(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })); }, 1500);",
  "  socket.on('connect', () => { clearTimeout(timer); socket.destroy(); resolve('open'); });",
  "  socket.on('error', error => { clearTimeout(timer); reject(error); });",
  "}));",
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
  if (!backend || backend === WIN_APP_CONTAINER) {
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
  if (kernelSandboxBackend().ok || appContainerAvailable()) {
    assert.equal(shellCheck.ran, true);
    assert.equal(shellCheck.passed, true);
    assert.equal(shellCheck.exitCode, 0);
    assert.equal(shellCheck.checks[0].sandboxed, true, 'a shell package check runs in a sandbox');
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
  assert.ok(['ERR_ACCESS_DENIED', 'EPERM', 'spawned'].includes(report.spawn), `spawn is blocked or contained: ${report.spawn}`);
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

test('own verification: node --test and a package-manager check run in the permission sandbox without a kernel backend', async t => {
  const base = tempDir(t);
  const workspace = join(base, 'project');
  const secret = 'sk-live-ABCDEFGHIJKLMNOPQRST';
  writeFiles(workspace, {
    '.env': `API_TOKEN=${secret}\n`,
    'src/value.js': 'export const value = 2;\n',
    'test/check.test.mjs': [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { existsSync, writeFileSync } from 'node:fs';",
      "import { value } from '../src/value.js';",
      "test('mirror hides secrets and writes do not leak', () => {",
      "  assert.equal(value, 2, 'value must be 2');",
      "  assert.equal(existsSync('.env'), false, '.env is not copied into the mirror');",
      "  writeFileSync('mirror-only.txt', 'ok');",
      "});",
      '',
    ].join('\n'),
    'package.json': JSON.stringify({ name: 'sandbox-node-test', private: true, type: 'module', scripts: { test: 'node --test test/check.test.mjs' } }),
  });
  const ok = await runProjectVerification({ workspace, changedFiles: [{ path: 'src/value.js' }], platform: 'darwin' });
  if (!nodePermissionGatesNetwork()) {
    assert.equal(ok.ran, false, 'Node without --allow-net must fail closed for node --test');
    assert.equal(ok.passed, false, ok.output);
    assert.equal(ok.exitCode, null, ok.output);
    assert.equal(ok.checks[0].error, SANDBOX_UNSUPPORTED, ok.output);
    assert.match(ok.output, /sandbox_unsupported/);
    const refused = prepareSandbox(workspace, { command: 'npm test', platform: 'darwin' });
    assert.equal(refused.ok, false);
    assert.equal(refused.error, SANDBOX_UNSUPPORTED);
    assert.equal(existsSync(join(workspace, 'mirror-only.txt')), false, 'nothing ran');
    return;
  }
  assert.equal(ok.ran, true, ok.output);
  assert.equal(ok.passed, true, ok.output);
  assert.equal(ok.exitCode, 0, ok.output);
  assert.equal(ok.checks[0].sandboxed, true);
  assert.match(ok.output, /Project check passed \(exit code 0\)/);
  assert.equal(existsSync(join(workspace, 'mirror-only.txt')), false, 'mirror writes do not leak');
  assert.equal(ok.output.includes(secret), false);

  const prepared = prepareSandbox(workspace, { command: 'npm test', platform: 'darwin' });
  assert.equal(prepared.ok, true, JSON.stringify(prepared));
  const launchText = prepared.launch.args.join(' ');
  assert.match(launchText, /--permission/);
  assert.match(launchText, /--(?:experimental-)?test-isolation=none/);
  assert.match(launchText, /test[\\/]check\.test\.mjs/);
  assert.equal(prepared.launch.file === 'cmd.exe' || prepared.launch.file === '/bin/sh', false, 'canonical Node checks launch Node directly, not a shell');
  prepared.cleanup();

  writeFileSync(join(workspace, 'src', 'value.js'), 'export const value = 3;\n');
  const failed = await runProjectVerification({ workspace, changedFiles: [{ path: 'src/value.js' }], platform: 'darwin' });
  assert.equal(failed.ran, true, failed.output);
  assert.equal(failed.passed, false, failed.output);
  assert.equal(failed.exitCode, 1, failed.output);
  assert.equal(existsSync(join(workspace, 'pwned.txt')), false);
});

test('own sandbox: node --test refuses permission flags, forces in-process isolation and never widens the mirror', t => {
  const base = tempDir(t);
  const workspace = join(base, 'project');
  writeFiles(workspace, {
    '.env': 'API_TOKEN=sk-live-ABCDEFGHIJKLMNOPQRST\n',
    'check.test.mjs': "import test from 'node:test';\ntest('ok', () => {});\n",
  });
  for (const flag of ['--allow-fs-read=.', '--allow-fs-write=.', '--allow-child-process', '--allow-net', '--permission-audit', '--no-permission']) {
    const result = runSandboxedSync(workspace, `node --test ${flag} check.test.mjs`, { platform: 'darwin' });
    assert.equal(result.ok, false, flag);
    assert.equal(result.error, SANDBOX_UNSUPPORTED, `${flag} must fail closed`);
  }
  const prepared = prepareSandbox(workspace, { command: 'node --test --test-isolation=process check.test.mjs', platform: 'darwin' });
  assert.equal(prepared.ok, true);
  const launchText = prepared.launch.args.join(' ');
  assert.match(launchText, /--(?:experimental-)?test-isolation=none/);
  assert.equal(launchText.includes('test-isolation=process'), false);
  prepared.cleanup();
});

test('own sandbox: the Node permission fallback fails closed for every direct Node command when Node cannot gate the network', t => {
  const base = tempDir(t);
  const workspace = join(base, 'project');
  writeFiles(workspace, {
    '.env': 'API_TOKEN=sk-live-ABCDEFGHIJKLMNOPQRST\n',
    'check.cjs': "console.log('checked');\n",
    'check.test.mjs': "import test from 'node:test';\ntest('ok', () => {});\n",
    'package.json': JSON.stringify({ name: 'no-net-test', private: true, type: 'module', scripts: { test: 'node --test check.test.mjs', check: 'node check.cjs' } }),
  });
  const commands = [
    'node --test check.test.mjs',
    'node check.cjs',
    'node -e "console.log(1+1)"',
    'node --eval "console.log(1+1)"',
    'npm test',
    'npm run check',
  ];
  for (const command of commands) {
    const prepared = prepareSandbox(workspace, { command, platform: 'darwin', networkPermission: false });
    assert.equal(prepared.ok, false, command);
    assert.equal(prepared.error, SANDBOX_UNSUPPORTED, command);
    const run = runSandboxedSync(workspace, command, { platform: 'darwin', networkPermission: false });
    assert.equal(run.ok, false, command);
    assert.equal(run.error, SANDBOX_UNSUPPORTED, command);
    assert.equal(run.exitCode, null, command);
    assert.equal(run.output, '', command);
  }
  assert.equal(nodePermissionGatesNetwork(new Set(['--allow-net'])), true);
  assert.equal(nodePermissionGatesNetwork(new Set()), false);

  const options = { platform: 'darwin' };
  const plain = runSandboxedSync(workspace, 'node -e "console.log(1+1)"', options);
  assert.equal(plain.ok, true, JSON.stringify(plain));
  assert.equal(plain.output.trim(), '2', 'network-gated Node keeps the portable fallback for non-test commands');
  const script = runSandboxedSync(workspace, 'node check.cjs', options);
  assert.equal(script.ok, true, JSON.stringify(script));
  assert.equal(script.output.trim(), 'checked');
  const testRun = runSandboxedSync(workspace, 'npm test', options);
  assert.equal(testRun.ok, true, JSON.stringify(testRun));
  assert.match(testRun.output, /pass 1/);
  const packageRun = runSandboxedSync(workspace, 'npm run check', options);
  assert.equal(packageRun.ok, true, JSON.stringify(packageRun));
  assert.equal(packageRun.output.trim(), 'checked');
});

test('own sandbox: macOS runs direct Node through the permission fallback when --allow-net exists, while kernel-only commands fail closed', t => {
  const workspace = tempDir(t);
  writeFiles(workspace, {
    'check.cjs': "console.log('checked');\n",
    'package.json': JSON.stringify({ name: 'platform-scope', private: true, type: 'module', scripts: { check: 'node check.cjs', test: 'echo shell-check' } }),
  });
  const nodeCheck = prepareSandbox(workspace, { command: 'node check.cjs', platform: 'darwin' });
  assert.equal(nodeCheck.ok, true, JSON.stringify(nodeCheck));
  assert.equal(nodeCheck.backend, undefined, 'darwin has no kernel backend');
  assert.ok(nodeCheck.launch.args.includes('--permission'), 'darwin uses the Node permission model');
  assert.match(nodeCheck.launch.file, /node/i);
  nodeCheck.cleanup();
  const nodeRun = runSandboxedSync(workspace, 'node check.cjs', { platform: 'darwin' });
  assert.equal(nodeRun.ok, true, JSON.stringify(nodeRun));
  assert.equal(nodeRun.output.trim(), 'checked');
  const canonical = prepareSandbox(workspace, { command: 'npm run check', platform: 'darwin' });
  assert.equal(canonical.ok, true, JSON.stringify(canonical));
  assert.equal(canonical.backend, undefined);
  canonical.cleanup();
  const kernelOnly = prepareSandbox(workspace, { command: 'npm test', platform: 'darwin' });
  assert.equal(kernelOnly.ok, false, 'a non-Node canonical check needs the kernel sandbox');
  assert.equal(kernelOnly.error, SANDBOX_UNSUPPORTED);
});

test('own sandbox: native Windows uses AppContainer automatically when WSL2 is unavailable and WSL2 stays preferred when present', t => {
  if (process.platform !== 'win32' || !appContainerAvailable()) {
    t.skip('the native Windows AppContainer sandbox is not available on this machine');
    return;
  }
  if (kernelSandboxBackend('win32').ok && !forcedWindowsBackend()) {
    t.skip('WSL2 + bubblewrap is available and stays the preferred backend');
    return;
  }
  const workspace = tempDir(t);
  const secret = 'sk-live-ABCDEFGHIJKLMNOPQRST';
  writeFiles(workspace, {
    '.env': `API_TOKEN=${secret}\n`,
    'check.cjs': "console.log('checked');\n",
    'package.json': JSON.stringify({ name: 'platform-scope', private: true, type: 'module', scripts: { check: 'node check.cjs', test: 'echo shell-check' } }),
  });
  for (const command of ['node check.cjs', 'node -e "console.log(1+1)"', 'npm run check', 'npm test']) {
    const prepared = prepareSandbox(workspace, { command, platform: 'win32' });
    assert.equal(prepared.ok, true, `${command}: ${JSON.stringify(prepared)}`);
    assert.equal(prepared.backend, WIN_APP_CONTAINER, `${command} runs in the AppContainer backend`);
    prepared.cleanup();
    const run = runSandboxedSync(workspace, command, { platform: 'win32' });
    assert.equal(run.ok, true, `${command}: ${JSON.stringify(run)}`);
    if (command === 'node -e "console.log(1+1)"') assert.equal(run.output.trim(), '2');
    else if (command === 'npm test') assert.match(run.output, /shell-check/);
    else assert.match(run.output, /checked/);
    assert.equal(run.output.includes(secret), false);
  }
});

test('own sandbox: read-only shell commands fail closed without a sandbox and use AppContainer on native Windows', t => {
  const base = tempDir(t);
  const workspace = join(base, 'project');
  writeFiles(workspace, { 'notes.txt': 'hello\n' });
  assert.equal(isSandboxedCommand('ls -la'), true);
  assert.equal(isSandboxedCommand('cat notes.txt'), true);
  assert.equal(isSandboxedCommand('git status --short'), true);
  assert.equal(isSandboxedCommand('Get-ChildItem'), true);
  for (const command of ['ls -la', 'cat notes.txt', 'git status --short', 'Get-ChildItem']) {
    const prepared = prepareSandbox(workspace, { command, platform: 'darwin' });
    assert.equal(prepared.ok, false, `darwin: ${command}`);
    assert.equal(prepared.error, SANDBOX_UNSUPPORTED, `darwin: ${command}`);
    const run = runSandboxedSync(workspace, command, { platform: 'darwin' });
    assert.equal(run.ok, false, `darwin: ${command}`);
    assert.equal(run.error, SANDBOX_UNSUPPORTED, `darwin: ${command}`);
    assert.equal(run.exitCode, null, `darwin: ${command}`);
    assert.equal(run.output, '', `darwin: ${command}`);
  }
  if (process.platform !== 'win32' || !nativeWindowsSandboxActive()) return;
  for (const command of ['Get-ChildItem', 'cat notes.txt']) {
    const prepared = prepareSandbox(workspace, { command, platform: 'win32' });
    assert.equal(prepared.ok, true, `win32: ${command}: ${JSON.stringify(prepared)}`);
    assert.equal(prepared.backend, WIN_APP_CONTAINER, `win32: ${command} runs in the AppContainer`);
    prepared.cleanup();
    const run = runSandboxedSync(workspace, command, { platform: 'win32' });
    assert.equal(run.ok, true, `win32: ${command}: ${JSON.stringify(run)}`);
    if (command === 'cat notes.txt') assert.equal(run.output.trim(), 'hello');
    else assert.match(run.output, /notes\.txt/);
  }
});

test('own sandbox: read-only PowerShell cmdlets translate to Linux commands and unsupported ones fail clearly', t => {
  const translate = (command, options = {}) => translateReadOnlyPowerShell(command, { platform: 'win32', ...options });
  assert.deepEqual(translate('Get-ChildItem'), { ok: true, command: 'ls', translated: true });
  assert.deepEqual(translate('Get-ChildItem -Recurse src | Select-Object -First 5'), { ok: true, command: "ls -R -- 'src' | head -n 5", translated: true });
  assert.deepEqual(translate('Get-ChildItem -Name -Force'), { ok: true, command: 'ls -A -1', translated: true });
  assert.deepEqual(translate('Get-ChildItem -Path src -LiteralPath notes.txt'), { ok: true, command: "ls -- 'src' 'notes.txt'", translated: true });
  assert.deepEqual(translate('Get-ChildItem -Path:src'), { ok: true, command: "ls -- 'src'", translated: true });
  assert.deepEqual(translate('gci notes.txt'), { ok: true, command: "ls -- 'notes.txt'", translated: true });
  assert.deepEqual(translate('ls -Recurse src'), { ok: true, command: "ls -R -- 'src'", translated: true });
  assert.deepEqual(translate('ls -la -Force'), { ok: true, command: 'ls -la -A', translated: true }, 'POSIX flags pass through with PowerShell parameters');
  assert.deepEqual(translate('dir -Name'), { ok: true, command: 'ls -1', translated: true });
  for (const common of ['-ErrorAction SilentlyContinue', '-EA SilentlyContinue', '-WarningAction SilentlyContinue', '-WA SilentlyContinue', '-InformationAction SilentlyContinue', '-IA SilentlyContinue', '-Verbose', '-VB']) {
    assert.deepEqual(translate(`Get-ChildItem ${common} notes.txt`), { ok: true, command: "ls -- 'notes.txt'", translated: true }, common);
  }
  assert.deepEqual(translate('Get-Content notes.txt'), { ok: true, command: "cat -- 'notes.txt'", translated: true });
  assert.deepEqual(translate('Get-Content -Path notes.txt'), { ok: true, command: "cat -- 'notes.txt'", translated: true });
  assert.deepEqual(translate('Get-Content -LiteralPath notes.txt'), { ok: true, command: "cat -- 'notes.txt'", translated: true });
  assert.deepEqual(translate('Get-Content -TotalCount 2 notes.txt'), { ok: true, command: "cat -- 'notes.txt' | head -n 2", translated: true });
  assert.deepEqual(translate('Get-Content -Head 2 notes.txt'), { ok: true, command: "cat -- 'notes.txt' | head -n 2", translated: true });
  assert.deepEqual(translate('Get-Content -Tail 1 notes.txt'), { ok: true, command: "cat -- 'notes.txt' | tail -n 1", translated: true });
  assert.deepEqual(translate('gc -Raw notes.txt'), { ok: true, command: "cat -- 'notes.txt'", translated: true });
  for (const encoding of ['utf8', 'utf-8', 'ascii']) {
    assert.deepEqual(translate(`Get-Content -Encoding ${encoding} notes.txt`), { ok: true, command: "cat -- 'notes.txt'", translated: true }, encoding);
  }
  assert.deepEqual(translate('cat -TotalCount 2 notes.txt'), { ok: true, command: "cat -- 'notes.txt' | head -n 2", translated: true });
  assert.deepEqual(translate('cat -n -TotalCount 2 notes.txt'), { ok: true, command: "cat -n -- 'notes.txt' | head -n 2", translated: true }, 'POSIX flags pass through with PowerShell parameters');
  assert.deepEqual(translate('type notes.txt'), { ok: true, command: "cat -- 'notes.txt'", translated: true });
  assert.deepEqual(translate('Get-Content notes.txt | Select-String hello'), { ok: true, command: "cat -- 'notes.txt' | grep -i -E -- 'hello'", translated: true });
  assert.deepEqual(translate('Select-String -Pattern hello -Path notes.txt'), { ok: true, command: "grep -i -E -- 'hello' 'notes.txt'", translated: true });
  assert.deepEqual(translate('Select-String -Pattern hello -LiteralPath notes.txt'), { ok: true, command: "grep -i -E -- 'hello' 'notes.txt'", translated: true });
  assert.deepEqual(translate('Select-String -SimpleMatch -CaseSensitive needle notes.txt'), { ok: true, command: "grep -F -- 'needle' 'notes.txt'", translated: true });
  assert.deepEqual(translate('sls -Quiet -NotMatch needle notes.txt'), { ok: true, command: "grep -i -E -v -q -- 'needle' 'notes.txt'", translated: true });
  assert.deepEqual(translate('Select-String -List hello notes.txt'), { ok: true, command: "grep -i -E -l -- 'hello' 'notes.txt'", translated: true });
  assert.deepEqual(translate('Select-String -NoEmphasis hello notes.txt'), { ok: true, command: "grep -i -E -- 'hello' 'notes.txt'", translated: true });
  for (const encoding of ['utf8', 'utf-8', 'ascii']) {
    assert.deepEqual(translate(`Select-String -Encoding ${encoding} hello notes.txt`), { ok: true, command: "grep -i -E -- 'hello' 'notes.txt'", translated: true }, encoding);
  }
  assert.deepEqual(translate('Select-Object -Last 2'), { ok: true, command: 'tail -n 2', translated: true });
  assert.deepEqual(translate('Select-Object -Skip 2 -First 3 -Property Name'), { ok: true, command: 'tail -n +3 | head -n 3', translated: true });
  assert.deepEqual(translate('Select-Object -SkipLast 1'), { ok: true, command: 'head -n -1', translated: true });
  assert.deepEqual(translate('Select-Object -Property Name'), { ok: true, command: 'cat', translated: true });
  assert.deepEqual(translate('Select-Object Name -First 1'), { ok: true, command: 'head -n 1', translated: true });
  assert.deepEqual(translate('select -Unique'), { ok: true, command: "awk '!seen[$0]++'", translated: true });
  assert.deepEqual(translate('Get-Location'), { ok: true, command: 'pwd', translated: true });
  assert.deepEqual(translate('Get-Location -Verbose'), { ok: true, command: 'pwd', translated: true });
  assert.deepEqual(translate('gl'), { ok: true, command: 'pwd', translated: true });
  assert.deepEqual(translate('ls -la'), { ok: true, command: 'ls -la', translated: false }, 'POSIX commands keep their text');
  assert.equal(translate('type notes.txt', { platform: 'linux' }).translated, false, 'on Linux type stays the bash builtin');

  const workspace = tempDir(t);
  const absolute = translate(`Get-Content "${join(workspace, 'notes.txt')}"`, { workspace, platform: process.platform });
  assert.deepEqual(absolute, { ok: true, command: "cat -- 'notes.txt'", translated: true }, 'workspace paths map into the mirror');
  assert.deepEqual(translate('Get-Content ./notes.txt', { workspace, platform: process.platform }), { ok: true, command: "cat -- 'notes.txt'", translated: true }, './ paths normalize into the mirror');

  for (const command of ['Get-ChildItem -Filter *.txt', 'Get-Content -Delimiter x notes.txt', 'Select-String -Context 1 x notes.txt', 'Select-Object -ExpandProperty Name', 'pwd -Stack', 'Get-ChildItem -File']) {
    const failure = translate(command);
    assert.equal(failure.ok, false, command);
    assert.match(failure.reason, /does not support|needs/, command);
    assert.match(failure.reason, /Nothing ran/, command);
  }
  for (const [command, pattern] of [
    ['dir /s', /\/s switch/],
    ['Get-ChildItem /s', /\/s switch/],
    ['ls -Force /s', /\/s switch/],
    ['type /b notes.txt', /\/b switch/],
    ['Get-Content -Encoding utf16 notes.txt', /-Encoding utf16/],
    ['Select-String -Encoding utf16 hello notes.txt', /-Encoding utf16/],
    ['Get-ChildItem -Name -Recurse', /cannot combine -Name with -Recurse/],
    ['Get-Content -TotalCount 1 -Tail 1 notes.txt', /cannot combine -TotalCount/],
    ['Get-Content -Raw -Head 1 notes.txt', /cannot combine -Raw/],
    ['Select-String -Path notes.txt', /needs a -Pattern value/],
    ["Select-Object -Property 'bad prop'", /property expression/],
    ['Get-Content -Path', /needs a value for -Path/],
  ]) {
    const failure = translate(command);
    assert.equal(failure.ok, false, command);
    assert.match(failure.reason, pattern, command);
    assert.match(failure.reason, /Nothing ran/, command);
  }
  assert.match(translate('Get-ChildItem -Filter *.txt').reason, /-Filter/, 'the message names the parameter as typed');
  assert.equal(translate('dir /s').ok, false, 'cmd-style switches fail closed in the kernel translator');

  for (const command of [
    'Where-Object Name', 'Measure-Object', 'Sort-Object', 'Get-Item notes.txt', 'gi notes.txt',
    'Test-Path notes.txt', 'Resolve-Path notes.txt', 'Get-FileHash notes.txt', 'Get-Date',
    'Get-Command git', 'Get-Process', 'Write-Output hi', 'Get-Unique', 'Format-Table',
    'Get-ItemProperty x', 'ConvertTo-Json', 'Get-Help', 'Get-Host', 'Get-PSDrive',
  ]) {
    const rest = translate(command);
    assert.equal(rest.ok, false, command);
    assert.match(rest.reason, /is not translated to a Linux command/, command);
    assert.match(rest.reason, /Nothing ran/, command);
  }
});

test('own sandbox: the Node permission fallback refuses shell syntax and preserves quoted eval code', t => {
  const workspace = tempDir(t);
  writeFiles(workspace, {
    'check.cjs': "require('node:fs').writeFileSync('pwned.txt', 'x');\n",
  });
  for (const command of [
    'node -e "1" && echo pwned',
    'node check.cjs; echo pwned',
    'node check.cjs | echo pwned',
    'node check.cjs > pwned.txt',
    'node check.cjs "unterminated',
  ]) {
    const prepared = prepareSandbox(workspace, { command, platform: 'darwin' });
    assert.equal(prepared.ok, false, command);
    assert.equal(prepared.error, SANDBOX_UNSUPPORTED, command);
    const run = runSandboxedSync(workspace, command, { platform: 'darwin' });
    assert.equal(run.ok, false, command);
    assert.equal(run.error, SANDBOX_UNSUPPORTED, command);
    assert.equal(run.output, '', command);
  }
  assert.equal(existsSync(join(workspace, 'pwned.txt')), false, 'shell syntax never ran');
  const quoted = runSandboxedSync(workspace, `node -e "console.log(' --test-isolation=process ')"`, { platform: 'darwin' });
  assert.equal(quoted.ok, true, JSON.stringify(quoted));
  assert.equal(quoted.output.trim(), '--test-isolation=process');
  const prepared = prepareSandbox(workspace, { command: 'node -e "--test-isolation=process"', platform: 'darwin' });
  assert.equal(prepared.ok, true, JSON.stringify(prepared));
  assert.deepEqual(prepared.launch.args.slice(-2), ['--eval', '--test-isolation=process']);
  prepared.cleanup();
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

test('own sandbox Windows: the AppContainer test-isolation workaround is only used before libuv 1.53', () => {
  const modern = new Set(['--test-isolation', '--experimental-test-isolation']);
  assert.equal(appContainerNodeOptions({ versions: { uv: '1.52.1' }, allowedFlags: modern }), '--test-isolation=none');
  assert.equal(appContainerNodeOptions({ versions: { uv: '1.53.0' }, allowedFlags: modern }), '', 'libuv 1.53+ keeps normal child pipes and IPC');
  assert.equal(appContainerNodeOptions({ versions: { uv: '1.54.2' }, allowedFlags: modern }), '');
  assert.equal(appContainerNodeOptions({ versions: { uv: '2.0.0' }, allowedFlags: modern }), '');
  assert.equal(appContainerNodeOptions({ versions: { uv: '1.52.1' }, allowedFlags: new Set(['--experimental-test-isolation']) }), '--experimental-test-isolation=none');
  assert.equal(appContainerNodeOptions({ versions: { uv: '1.52.1' }, allowedFlags: new Set() }), '', 'an old runtime without the flag gets no unknown option');
  assert.equal(appContainerNodeOptions({ versions: {}, allowedFlags: modern }), '--test-isolation=none', 'missing uv version stays conservative');
});
