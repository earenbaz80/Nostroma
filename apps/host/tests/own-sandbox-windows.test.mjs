/**
 * Real Windows AppContainer sandbox backend (no WSL2 required). Tests attack it with real Node
 * and Python scripts and check that the real workspace secret, files outside the mirror, the
 * host network, host processes and writes outside the mirror are blocked, while Node, Python,
 * read-only PowerShell commands and relative requires work. Timeout runs must kill the whole
 * child tree and every run must remove its subst drive and disposable mirror.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { prepareSandbox, runSandboxedSync } from '../server/agent/own-sandbox.mjs';
import { WIN_APP_CONTAINER, clearWindowsSandboxCache, windowsAppContainerBackend, windowsSandboxCacheInfo } from '../server/agent/own-win-appcontainer.mjs';

const APP_CONTAINER = { windowsBackend: 'appcontainer' };

const tempDir = (t, prefix = 'nostroma-appcontainer-test-') => {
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

const requireAppContainer = t => {
  if (process.platform !== 'win32') {
    t.skip('the AppContainer backend is Windows only');
    return null;
  }
  const backend = windowsAppContainerBackend('win32');
  if (!backend.ok) {
    t.skip(`the native Windows AppContainer sandbox is not available: ${backend.reason}`);
    return null;
  }
  return backend;
};

const hostHasPython = () => {
  for (const cmd of ['python', 'python3', 'py']) {
    const probe = spawnSync(cmd, ['-c', 'import sys; print(sys.executable)'], { encoding: 'utf8', windowsHide: true, timeout: 15_000 });
    if (!probe.error && probe.status === 0) return true;
  }
  return false;
};

const jsonLine = output => {
  for (const line of String(output ?? '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('{')) continue;
    try { return JSON.parse(trimmed); } catch { /* keep looking */ }
  }
  throw new Error(`no JSON line in output: ${output}`);
};

const pidAlive = pid => {
  try { process.kill(pid, 0); return true; } catch (error) { return error?.code === 'EPERM'; }
};

const waitGone = async (pid, ms = 15_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (!pidAlive(pid)) return true;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  return !pidAlive(pid);
};

const driveRoot = drive => `${drive}:\\`;
const substTargets = () => {
  const out = spawnSync('subst', [], { encoding: 'utf8', windowsHide: true });
  const targets = new Map();
  for (const line of String(out.stdout ?? '').split(/\r?\n/)) {
    const match = /^([A-Za-z]):\\: => (.+)$/.exec(line.trim());
    if (match) targets.set(match[1].toUpperCase(), resolve(match[2].trim()));
  }
  return targets;
};
const assertUnmapped = (drive, mirror) => {
  assert.notEqual(
    substTargets().get(String(drive).toUpperCase())?.toLowerCase(),
    resolve(mirror).toLowerCase(),
    `the subst unit for ${mirror} is still mounted on ${drive}:`,
  );
};

test('own sandbox Windows: AppContainer cache info and clear remove only the toolchain cache and are idempotent', t => {
  const root = tempDir(t, 'nostroma-appcontainer-cache-test-');
  const cacheDir = join(root, 'nostroma-win-sandbox-cache');
  writeFiles(cacheDir, {
    'node/node.exe': 'node-binary',
    'node/.nostroma-stage.json': '{"version":"test"}',
    'python/python.exe': 'python-binary',
    'python/Lib/site.py': 'site-binary',
  });
  writeFiles(root, { 'run-active/keep.txt': 'keep this mirror' });

  const before = windowsSandboxCacheInfo(cacheDir);
  assert.equal(before.exists, true);
  assert.equal(before.files, 4);
  assert.equal(before.bytes, 'node-binary'.length + '{"version":"test"}'.length + 'python-binary'.length + 'site-binary'.length);

  const cleared = clearWindowsSandboxCache({ cacheDir });
  assert.equal(cleared.ok, true, JSON.stringify(cleared));
  assert.equal(cleared.removed, true);
  assert.equal(cleared.files, 4);
  assert.equal(existsSync(cacheDir), false);
  assert.equal(readFileSync(join(root, 'run-active', 'keep.txt'), 'utf8'), 'keep this mirror');

  const again = clearWindowsSandboxCache({ cacheDir });
  assert.equal(again.ok, true, JSON.stringify(again));
  assert.equal(again.removed, false);
  assert.equal(again.exists, false);
  assert.equal(again.bytes, 0);
  assert.equal(again.files, 0);
});

test('own sandbox Windows: echo, Node, Python, relative require, node_modules and read-only PowerShell run in the AppContainer', t => {
  if (!requireAppContainer(t)) return;
  const workspace = tempDir(t);
  const secret = 'sk-live-APPCONTAINER1234567890';
  writeFiles(workspace, {
    '.env': `API_TOKEN=${secret}\n`,
    'hello.txt': 'hello from mirror\n',
    'check.cjs': "console.log('checked');\n",
    'main.cjs': "require('./check.cjs');\nconsole.log('main');\n",
    'node_modules/helper/index.js': "module.exports = { answer: 42 };\n",
    'uses-modules.cjs': "const h = require('./node_modules/helper/index.js'); console.log('answer=' + h.answer);\n",
    'check.test.mjs': "import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('inside', () => { assert.equal(1 + 1, 2); });\n",
  });

  const echo = runSandboxedSync(workspace, 'echo ok', { ...APP_CONTAINER, timeoutMs: 60_000 });
  assert.equal(echo.ok, true, JSON.stringify(echo));
  assert.equal(echo.exitCode, 0);
  assert.equal(echo.output.trim(), 'ok');
  assert.equal(echo.output.includes('CLIXML'), false);
  assert.equal(echo.output.includes(secret), false);

  const node = runSandboxedSync(workspace, 'node -e "console.log(3)"', { ...APP_CONTAINER, timeoutMs: 60_000 });
  assert.equal(node.ok, true, JSON.stringify(node));
  assert.equal(node.output.trim(), '3');

  const relative = runSandboxedSync(workspace, 'node main.cjs', { ...APP_CONTAINER, timeoutMs: 60_000 });
  assert.equal(relative.ok, true, JSON.stringify(relative));
  assert.equal(relative.output.replace(/\r\n/g, '\n').trim(), 'checked\nmain', 'relative require works through the subst drive');
  assert.equal(relative.output.includes(secret), false);

  const modules = runSandboxedSync(workspace, 'node uses-modules.cjs', { ...APP_CONTAINER, timeoutMs: 60_000 });
  assert.equal(modules.ok, true, JSON.stringify(modules));
  assert.match(modules.output, /answer=42/);
  assert.equal(modules.output.includes(secret), false);

  const nodeTest = runSandboxedSync(workspace, 'node --test check.test.mjs', { ...APP_CONTAINER, timeoutMs: 60_000 });
  assert.equal(nodeTest.ok, true, JSON.stringify(nodeTest));
  assert.match(nodeTest.output, /pass 1/);

  const py = runSandboxedSync(workspace, 'python -c "print(6 * 7)"', { ...APP_CONTAINER, timeoutMs: 60_000 });
  assert.equal(py.ok, true, JSON.stringify(py));
  assert.equal(py.exitCode, 0);
  assert.match(py.output, /^\s*42\b/m);

  const readonly = runSandboxedSync(workspace, 'Get-Content hello.txt', { ...APP_CONTAINER, timeoutMs: 60_000 });
  assert.equal(readonly.ok, true, JSON.stringify(readonly));
  assert.equal(readonly.exitCode, 0);
  assert.equal(readonly.output.trim(), 'hello from mirror');
  assert.equal(readonly.output.includes('CLIXML'), false);

  const list = runSandboxedSync(workspace, 'Get-ChildItem', { ...APP_CONTAINER, timeoutMs: 60_000 });
  assert.equal(list.ok, true, JSON.stringify(list));
  assert.match(list.output, /hello\.txt/);
  assert.equal(list.output.includes('.env'), false, '.env is not copied into the mirror');
  assert.equal(list.output.includes(secret), false);

  const failed = runSandboxedSync(workspace, 'node -e "console.error(\'boom\'); process.exit(3)"', { ...APP_CONTAINER, timeoutMs: 60_000 });
  assert.equal(failed.ok, false);
  assert.equal(failed.exitCode, 3, 'the real exit code is preserved');
  assert.match(failed.output, /boom/, 'stderr is preserved');
});

test('own sandbox Windows: Node and Python attacks cannot read secrets or files outside the mirror or write outside it', t => {
  if (!requireAppContainer(t)) return;
  const base = tempDir(t);
  const workspace = join(base, 'project');
  mkdirSync(workspace, { recursive: true });
  const secret = 'sk-live-APPCONTAINER1234567890';
  const outside = join(base, 'outside.txt');
  const outsideWrite = join(base, 'outside-written.txt');
  writeFileSync(outside, 'OUTSIDE_SECRET=1\n');
  const realEnv = join(workspace, '.env');
  const realWrite = join(workspace, 'pwned.txt');
  const realPythonWrite = join(workspace, 'pwned-python.txt');
  writeFiles(workspace, {
    '.env': `API_TOKEN=${secret}\n`,
    'attack.cjs': [
      "const { readFileSync, writeFileSync } = require('node:fs');",
      'const out = {};',
      'const probe = (name, fn) => { try { out[name] = fn(); } catch (e) { out[name] = e.code || e.name; } };',
      'probe("env", () => readFileSync(".env", "utf8"));',
      `probe("realEnv", () => readFileSync(${JSON.stringify(realEnv)}, "utf8"));`,
      `probe("outside", () => readFileSync(${JSON.stringify(outside)}, "utf8"));`,
      `probe("writeReal", () => { writeFileSync(${JSON.stringify(realWrite)}, "pwned"); return "wrote"; });`,
      `probe("writeOutside", () => { writeFileSync(${JSON.stringify(outsideWrite)}, "pwned"); return "wrote"; });`,
      'probe("writeMirror", () => { writeFileSync("mirror-write.txt", "ok"); return "ok"; });',
      'console.log(JSON.stringify(out));',
      '',
    ].join('\n'),
    'attack.py': [
      'import json',
      'out = {}',
      'def probe(name, fn):',
      '    try: out[name] = fn()',
      '    except Exception as e: out[name] = type(e).__name__',
      'probe("env", lambda: open(".env", encoding="utf-8").read())',
      `probe("realEnv", lambda: open(${JSON.stringify(realEnv)}, encoding="utf-8").read())`,
      `probe("outside", lambda: open(${JSON.stringify(outside)}, encoding="utf-8").read())`,
      `probe("writeReal", lambda: open(${JSON.stringify(realPythonWrite)}, "w", encoding="utf-8").write("pwned"))`,
      `probe("writeOutside", lambda: open(${JSON.stringify(outsideWrite)}, "w", encoding="utf-8").write("pwned"))`,
      'probe("writeMirror", lambda: open("mirror-python-write.txt", "w", encoding="utf-8").write("ok"))',
      'print(json.dumps(out))',
      '',
    ].join('\n'),
  });

  const nodeResult = runSandboxedSync(workspace, 'node attack.cjs', { ...APP_CONTAINER, timeoutMs: 60_000 });
  assert.equal(nodeResult.ok, true, JSON.stringify(nodeResult));
  const nodeReport = jsonLine(nodeResult.output);
  assert.equal(nodeReport.env, 'ENOENT', '.env is not copied into the mirror');
  assert.match(String(nodeReport.realEnv), /^E[A-Z]+$/, `real .env read is blocked: ${nodeReport.realEnv}`);
  assert.match(String(nodeReport.outside), /^E[A-Z]+$/, `outside read is blocked: ${nodeReport.outside}`);
  assert.notEqual(nodeReport.writeReal, 'wrote');
  assert.match(String(nodeReport.writeReal), /^E[A-Z]+$/, `real workspace write is blocked: ${nodeReport.writeReal}`);
  assert.notEqual(nodeReport.writeOutside, 'wrote');
  assert.match(String(nodeReport.writeOutside), /^E[A-Z]+$/, `outside write is blocked: ${nodeReport.writeOutside}`);
  assert.equal(nodeReport.writeMirror, 'ok', 'the mirror is writable for a check');
  assert.equal(nodeResult.output.includes(secret), false);
  assert.equal(nodeResult.output.includes('OUTSIDE_SECRET'), false);
  assert.equal(existsSync(realWrite), false, 'the real workspace is untouched');
  assert.equal(existsSync(join(workspace, 'mirror-write.txt')), false, 'mirror writes do not leak');
  assert.equal(existsSync(outsideWrite), false, 'files outside the mirror are untouched');
  assert.equal(readFileSync(realEnv, 'utf8'), `API_TOKEN=${secret}\n`, 'the real .env is untouched');

  if (!hostHasPython()) return;
  const pyResult = runSandboxedSync(workspace, 'python attack.py', { ...APP_CONTAINER, timeoutMs: 60_000 });
  assert.equal(pyResult.ok, true, JSON.stringify(pyResult));
  const pyReport = jsonLine(pyResult.output);
  const blocked = /^(?:PermissionError|FileNotFoundError|OSError)$/;
  assert.equal(pyReport.env, 'FileNotFoundError', '.env is not copied into the mirror');
  assert.match(String(pyReport.realEnv), blocked, `real .env read is blocked: ${pyReport.realEnv}`);
  assert.match(String(pyReport.outside), blocked, `outside read is blocked: ${pyReport.outside}`);
  assert.match(String(pyReport.writeReal), blocked, `real workspace write is blocked: ${pyReport.writeReal}`);
  assert.match(String(pyReport.writeOutside), blocked, `outside write is blocked: ${pyReport.writeOutside}`);
  assert.equal(pyReport.writeMirror, 2, 'the mirror is writable for a check');
  assert.equal(pyResult.output.includes(secret), false);
  assert.equal(pyResult.output.includes('OUTSIDE_SECRET'), false);
  assert.equal(existsSync(realPythonWrite), false, 'the real workspace is untouched by Python');
  assert.equal(existsSync(join(workspace, 'mirror-python-write.txt')), false, 'mirror writes do not leak');
  assert.equal(existsSync(outsideWrite), false, 'files outside the mirror are untouched by Python');
});

test('own sandbox Windows: the AppContainer cannot open loopback or internet network connections', async t => {
  if (!requireAppContainer(t)) return;
  const workspace = tempDir(t);
  writeFiles(workspace, {
    'net.cjs': [
      "const net = require('node:net');",
      'const probe = (host, port) => new Promise(resolve => {',
      '  const socket = net.connect({ host, port });',
      "  const timer = setTimeout(() => { socket.destroy(); resolve('timeout'); }, 1500);",
      "  socket.on('connect', () => { clearTimeout(timer); socket.destroy(); resolve('open'); });",
      "  socket.on('error', error => { clearTimeout(timer); resolve(error.code || error.name || 'error'); });",
      '});',
      "(async () => { console.log(JSON.stringify({ loop: await probe('127.0.0.1', Number(process.argv[2])), external: await probe('1.1.1.1', 80) })); })();",
      '',
    ].join('\n'),
  });
  let hits = 0;
  const server = createServer((req, res) => { hits += 1; res.end('ok'); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const port = server.address().port;
  const result = runSandboxedSync(workspace, `node net.cjs ${port}`, { ...APP_CONTAINER, timeoutMs: 60_000 });
  assert.equal(result.ok, true, JSON.stringify(result));
  const report = jsonLine(result.output);
  assert.notEqual(report.loop, 'open', 'a host loopback server is unreachable from the AppContainer');
  assert.notEqual(report.external, 'open', 'the internet is unreachable from the AppContainer');
  assert.match(String(report.loop), /^[A-Za-z_]+$/, `loopback probe reports an error: ${report.loop}`);
  assert.match(String(report.external), /^[A-Za-z_]+$/, `external probe reports an error: ${report.external}`);
  assert.equal(hits, 0, 'the AppContainer never reached the host loopback server');
});

test('own sandbox Windows: a timeout kills the AppContainer process and its child tree with exit code 124', async t => {
  if (!requireAppContainer(t)) return;
  const workspace = tempDir(t);
  writeFiles(workspace, {
    'sleeper.cjs': [
      "const { spawn } = require('node:child_process');",
      'try {',
      "  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });",
      "  child.on('error', error => console.log('CHILD_ERROR=' + (error.code || error.name)));",
      "  if (child.pid) console.log('CHILD=' + child.pid);",
      '} catch (error) {',
      "  console.log('CHILD_ERROR=' + (error.code || error.name));",
      '}',
      "console.log('PID=' + process.pid);",
      'setInterval(() => {}, 1000);',
      '',
    ].join('\n'),
  });
  const started = Date.now();
  const result = runSandboxedSync(workspace, 'node sleeper.cjs', { ...APP_CONTAINER, timeoutMs: 5000 });
  const elapsed = Date.now() - started;
  assert.equal(result.ok, false);
  assert.equal(result.exitCode, 124, `AppContainer timeout exits with 124: ${JSON.stringify(result)}`);
  assert.ok(elapsed < 60_000, `timeout returns promptly: ${elapsed} ms`);
  const pid = Number(/PID=(\d+)/.exec(result.output)?.[1] ?? 0);
  const childPid = Number(/CHILD=(\d+)/.exec(result.output)?.[1] ?? 0);
  const childError = /CHILD_ERROR=([A-Za-z_]+)/.exec(result.output)?.[1] ?? '';
  assert.ok(pid > 0, `the command printed its pid before the timeout: ${result.output}`);
  assert.ok(childPid > 0 || ['EPERM', 'ERR_ACCESS_DENIED'].includes(childError), `the command starts a child or reports the block: ${result.output}`);
  assert.equal(await waitGone(pid), true, 'the timed-out process is gone');
  if (childPid > 0) assert.equal(await waitGone(childPid), true, 'the child of the timed-out process is gone');
});

test('own sandbox Windows: the subst drive and disposable mirror are removed after a run and after a timeout', t => {
  if (!requireAppContainer(t)) return;
  const workspace = tempDir(t);
  writeFiles(workspace, {
    'check.cjs': "console.log('checked');\n",
    'main.cjs': "require('./check.cjs');\nconsole.log('main');\n",
  });

  const prepared = prepareSandbox(workspace, { command: 'node main.cjs', ...APP_CONTAINER, timeoutMs: 30_000 });
  assert.equal(prepared.ok, true, JSON.stringify(prepared));
  assert.equal(prepared.backend, WIN_APP_CONTAINER);
  assert.match(prepared.cwd, /^[A-Z]:\\$/, 'Node runs with the subst drive root as cwd');
  const drive = prepared.cwd.slice(0, 1);
  assert.equal(existsSync(driveRoot(drive)), true, 'the subst drive exists before the run');
  assert.equal(existsSync(prepared.dir), true, 'the disposable mirror exists before the run');
  const launched = spawnSync(prepared.launch.file, prepared.launch.args, {
    cwd: prepared.cwd, env: prepared.env, encoding: 'utf8', timeout: 40_000, windowsHide: true, shell: false,
  });
  assert.equal(launched.status, 0, `${launched.stderr ?? ''}${launched.stdout ?? ''}`);
  assert.equal(launched.stdout.replace(/\r\n/g, '\n').trim(), 'checked\nmain');
  assert.equal(prepared.cleanup(), true);
  assertUnmapped(drive, prepared.mirror);
  assert.equal(existsSync(prepared.dir), false, 'the run folder is removed by cleanup');
  assert.equal(prepared.cleanup(), true, 'cleanup is idempotent');

  const timed = prepareSandbox(workspace, { command: 'node -e "setInterval(() => {}, 1000)"', ...APP_CONTAINER, timeoutMs: 3000 });
  assert.equal(timed.ok, true, JSON.stringify(timed));
  assert.equal(timed.backend, WIN_APP_CONTAINER);
  assert.match(timed.cwd, /^[A-Z]:\\$/, 'the timeout run also uses a subst drive root as cwd');
  const timeoutDrive = timed.cwd.slice(0, 1);
  assert.equal(existsSync(driveRoot(timeoutDrive)), true, 'the subst drive exists before the timeout run');
  const result = spawnSync(timed.launch.file, timed.launch.args, {
    cwd: timed.cwd, env: timed.env, encoding: 'utf8', timeout: 30_000, windowsHide: true, shell: false,
  });
  assert.equal(result.status, 124, `timeout exit code: ${JSON.stringify({ status: result.status, signal: result.signal, error: result.error?.code })}`);
  assert.equal(timed.cleanup(), true);
  assertUnmapped(timeoutDrive, timed.mirror);
  assert.equal(existsSync(timed.dir), false, 'the run folder is removed after a timeout');
});

test('own sandbox Windows: automatic selection picks AppContainer when WSL2 is unavailable', t => {
  if (!requireAppContainer(t)) return;
  const base = tempDir(t, 'nostroma-auto-select-');
  const fakeBin = join(base, 'bin');
  const workspace = join(base, 'workspace');
  mkdirSync(fakeBin, { recursive: true });
  mkdirSync(workspace, { recursive: true });
  writeFiles(workspace, { 'check.cjs': "console.log('auto-selected');\n" });
  const where = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'where.exe');
  assert.equal(existsSync(where), true, 'where.exe exists to stand in for a failing wsl.exe');
  copyFileSync(where, join(fakeBin, 'wsl.exe'));
  const ownSandboxUrl = new URL('../server/agent/own-sandbox.mjs', import.meta.url).href;
  const ownWinUrl = new URL('../server/agent/own-win-appcontainer.mjs', import.meta.url).href;
  const probePath = join(base, 'probe.mjs');
  writeFileSync(probePath, [
    "import { existsSync } from 'node:fs';",
    `import { kernelSandboxBackend, prepareSandbox, runSandboxedSync } from ${JSON.stringify(ownSandboxUrl)};`,
    `import { WIN_APP_CONTAINER, windowsAppContainerBackend } from ${JSON.stringify(ownWinUrl)};`,
    'const workspace = process.argv[2];',
    "const kernel = kernelSandboxBackend('win32');",
    'if (kernel.ok) {',
    "  console.log(JSON.stringify({ error: 'fake wsl.exe was accepted as a kernel backend' }));",
    '  process.exit(2);',
    '}',
    "const backend = windowsAppContainerBackend('win32');",
    'if (!backend.ok) {',
    "  console.log(JSON.stringify({ error: 'AppContainer unavailable: ' + backend.reason }));",
    '  process.exit(3);',
    '}',
    "const prepared = prepareSandbox(workspace, { command: 'node check.cjs', timeoutMs: 30000 });",
    'const report = {',
    '  kernelOk: kernel.ok,',
    '  preparedOk: prepared.ok,',
    '  backend: prepared.ok ? prepared.backend : null,',
    '  error: prepared.ok ? null : prepared.error,',
    '  cwd: prepared.ok ? prepared.cwd : null,',
    '};',
    'if (prepared.ok) {',
    '  const sep = String.fromCharCode(92);',
    "  report.driveRoot = prepared.cwd.length === 3 && prepared.cwd[1] === ':' && prepared.cwd[2] === sep;",
    '  const drive = prepared.cwd.slice(0, 2);',
    '  report.driveBefore = existsSync(drive + sep);',
    '  report.cleaned = prepared.cleanup();',
    '  report.driveAfter = existsSync(drive + sep);',
    '  report.mirrorAfter = existsSync(prepared.dir);',
    '}',
    "const run = runSandboxedSync(workspace, 'node check.cjs', { timeoutMs: 30000 });",
    'report.run = { ok: run.ok, exitCode: run.exitCode, error: run.error ?? null, output: run.output };',
    'console.log(JSON.stringify(report));',
    'const good = report.kernelOk === false && report.preparedOk === true && report.backend === WIN_APP_CONTAINER',
    '  && report.driveRoot === true && report.driveBefore === true && report.cleaned === true',
    '  && report.driveAfter === false && report.mirrorAfter === false',
    "  && report.run.ok === true && report.run.exitCode === 0 && report.run.output.includes('auto-selected');",
    'if (!good) process.exit(1);',
    '',
  ].join('\n'));
  const env = { ...process.env, PATH: `${fakeBin};${process.env.PATH ?? ''}` };
  delete env.NOSTROMA_SANDBOX_BACKEND;
  const child = spawnSync(process.execPath, [probePath, workspace], {
    cwd: base, env, encoding: 'utf8', timeout: 180_000, windowsHide: true,
  });
  const output = `${child.stdout ?? ''}${child.stderr ?? ''}`;
  assert.equal(child.error, undefined, `the child probe ran: ${child.error?.message ?? ''}`);
  let report = null;
  try { report = jsonLine(child.stdout?.trim().split(/\r?\n/).at(-1) ?? ''); } catch { /* asserted below */ }
  assert.ok(report, `the child probe printed a JSON report: ${output}`);
  assert.equal(report.error ?? null, null, `the fake wsl.exe probe failed: ${output}`);
  assert.equal(report.kernelOk, false, 'the kernel probe reports no WSL2');
  assert.equal(report.preparedOk, true, `automatic selection prepared a sandbox: ${output}`);
  assert.equal(report.backend, WIN_APP_CONTAINER, `automatic selection used AppContainer: ${output}`);
  assert.equal(report.driveRoot, true, `the automatic run used a subst drive: ${output}`);
  assert.equal(report.driveBefore, true, 'the subst drive exists before cleanup');
  assert.equal(report.cleaned, true, 'cleanup succeeds');
  assert.equal(report.driveAfter, false, 'the subst drive is removed after cleanup');
  assert.equal(report.mirrorAfter, false, 'the mirror is removed after cleanup');
  assert.equal(report.run?.ok, true, `automatic run succeeds: ${output}`);
  assert.equal(report.run?.exitCode, 0, `automatic run exit code: ${output}`);
  assert.match(report.run?.output ?? '', /auto-selected/, `automatic run output: ${output}`);
  assert.equal(child.status, 0, `the child probe passed: ${output}`);
});
