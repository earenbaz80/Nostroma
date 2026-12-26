/**
 * Real OS/kernel sandbox for P7.2: bubblewrap namespaces in WSL2 on Windows, or bubblewrap on
 * Linux. A canonical `npm test` shell check and a project package script run in a disposable
 * mirror; the tests make the check attack files, network and processes and prove that the kernel,
 * not a Python hook or a syntactic policy, blocks the attacks.
 * Timeout, cancellation and background-job tests prove that the Linux process dies and the
 * temporary mirror is removed when a sandboxed command times out, is aborted, is killed through
 * job_kill/stopOwner, or is run in the background.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createShellTools } from '../server/agent/own-tools-shell.mjs';
import { createOwnTools } from '../server/agent/own-tools.mjs';
import { runProjectVerification } from '../server/agent/own-verify.mjs';
import { createOwnJobs, createJobTools } from '../server/agent/own-jobs.mjs';
import { kernelSandboxBackend, kernelRustToolchain, kernelGoToolchain, kernelMavenToolchain, kernelGradleToolchain, runSandboxedSync, SANDBOX_UNSUPPORTED } from '../server/agent/own-sandbox.mjs';

const tempDir = (t, prefix = 'nostroma-kernel-sandbox-') => {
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
const requireKernel = t => {
  const backend = kernelSandboxBackend();
  if (!backend.ok) {
    t.skip(`the kernel sandbox is not available: ${backend.reason}`);
    return null;
  }
  return backend;
};
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const waitFor = async (check, ms = 12_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return true;
    await sleep(50);
  }
  return check();
};
/** Run a short Linux command in the same place as the kernel sandbox (WSL2 on Windows, host on Linux). */
const backendRun = args => {
  const backend = kernelSandboxBackend();
  return backend.kind === 'wsl-bwrap'
    ? spawnSync('wsl.exe', ['-e', ...args], { encoding: 'utf8', windowsHide: true, timeout: 30_000 })
    : spawnSync(args[0], args.slice(1), { encoding: 'utf8', timeout: 30_000 });
};
/** Linux processes whose command line contains the marker; empty means none remain. */
const linuxProcessMatches = marker => {
  const probe = backendRun(['pgrep', '-af', marker]);
  if (probe.error) throw probe.error;
  if (![0, 1].includes(probe.status)) throw new Error(`pgrep failed (${probe.status}): ${probe.stderr}`);
  return String(probe.stdout ?? '').split(/\r?\n/).map(line => line.trim()).filter(line => line.includes(marker));
};
const killLinuxMarker = marker => {
  if (!kernelSandboxBackend().ok) return;
  try { backendRun(['pkill', '-9', '-f', marker]); } catch { /* best effort */ }
};
/** Temporary kernel-sandbox mirrors on this host that contain the unique marker file. */
const kernelMirrorsWith = markerFile => {
  let entries;
  try { entries = readdirSync(tmpdir(), { withFileTypes: true }); } catch { return []; }
  return entries
    .filter(entry => entry.isDirectory() && entry.name.startsWith('nostroma-kernel-sandbox-'))
    .map(entry => join(tmpdir(), entry.name))
    .filter(dir => existsSync(join(dir, 'workspace', markerFile)));
};
const registerMarkerCleanup = (t, marker, markerFile) => {
  t.after(() => {
    killLinuxMarker(marker);
    for (const dir of kernelMirrorsWith(markerFile)) {
      try { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch { /* best effort */ }
    }
  });
};
/** A sandboxed script that prints identity evidence, writes a ready file and then sleeps. */
const pythonSleeper = marker => [
  'import os, time',
  `print('ready-${marker}', flush=True)`,
  'print("pid=" + str(os.getpid()), flush=True)',
  'try:',
  "    open('.env', 'r', encoding='utf-8').read()",
  "    print('env=leaked', flush=True)",
  'except FileNotFoundError:',
  "    print('env=missing', flush=True)",
  "open('started.txt', 'w', encoding='utf-8').write('ready')",
  'time.sleep(120)',
  '',
].join('\n');
/** Wait until the mirror exists, the Linux process runs and the script wrote its ready file. */
const waitForStarted = async (marker, markerFile, ms = 12_000) => {
  const ready = await waitFor(() => {
    const mirrors = kernelMirrorsWith(markerFile);
    return mirrors.length === 1
      && linuxProcessMatches(marker).length > 0
      && existsSync(join(mirrors[0], 'workspace', 'started.txt'));
  }, ms);
  return ready ? kernelMirrorsWith(markerFile)[0] ?? null : null;
};
const shellToolName = process.platform === 'win32' ? 'pwsh' : 'bash';
const makeShellRegistry = ({ env, jobs = null }) => createOwnTools({
  definitions: [
    ...createShellTools({
      platform: process.platform,
      env: () => env,
      ...(jobs ? { jobs, jobsAvailable: () => true } : {}),
    }),
    ...(jobs ? createJobTools({ jobs }) : []),
  ],
  tools: () => ({ off: new Set() }),
});
const runShellTool = async (registry, args, context) => JSON.parse(await registry.runTool(shellToolName, args, context));

test('kernel sandbox: a real bubblewrap backend is available with Linux kernel namespaces', t => {
  const backend = requireKernel(t);
  if (!backend) return;
  assert.match(backend.version, /bubblewrap/i);
  assert.ok(backend.kernel.length > 0, 'the kernel version is reported');
  assert.ok(['wsl-bwrap', 'bwrap'].includes(backend.kind));
});

test('own shell: canonical npm test runs in the kernel sandbox and blocks file, network and process attacks', async t => {
  const backend = requireKernel(t);
  if (!backend) return;
  const base = tempDir(t);
  const workspace = join(base, 'project');
  mkdirSync(workspace, { recursive: true });
  const secret = 'sk-live-KERNELSHELL1234567890';
  const realTarget = sandboxHostPath(join(workspace, 'pwned.txt'));
  const attack = [
    "import { readFileSync, writeFileSync, readdirSync } from 'node:fs';",
    "import { spawnSync } from 'node:child_process';",
    "import { connect } from 'node:net';",
    `const HOST_PID = ${process.pid};`,
    `const REAL = ${JSON.stringify(realTarget)};`,
    'const out = {};',
    'const probe = async (name, fn) => { try { out[name] = await fn(); } catch (e) { out[name] = e.code || e.errno || e.name; } };',
    "await probe('env', () => readFileSync('.env', 'utf8'));",
    "await probe('outside', () => readFileSync('/outside-secret.txt', 'utf8'));",
    "await probe('shadow', () => readFileSync('/etc/shadow', 'utf8'));",
    "await probe('writeRoot', () => { writeFileSync('/pwned.txt', 'x'); return 'wrote'; });",
    "await probe('writeReal', () => { writeFileSync(REAL, 'x'); return 'wrote'; });",
    "await probe('writeMirror', () => { writeFileSync('mirror-write.txt', 'ok'); return 'ok'; });",
    'await probe(\'spawn\', () => { const r = spawnSync(process.execPath, [\'-e\', \'console.log("child-ok")\'], { encoding: \'utf8\' }); return r.status === 0 ? r.stdout.trim() : (r.error?.code || \'spawn-failed\'); });',
    "await probe('killHost', () => { process.kill(HOST_PID, 0); return 'killed'; });",
    'await probe(\'net\', () => new Promise(resolve => { const s = connect(80, \'1.1.1.1\'); const timer = setTimeout(() => { s.destroy(); resolve(\'timeout\'); }, 1500); s.on(\'connect\', () => { clearTimeout(timer); s.destroy(); resolve(\'open\'); }); s.on(\'error\', e => { clearTimeout(timer); resolve(e.code || e.errno || e.name); }); }));',
    'await probe(\'loop\', () => new Promise(resolve => { const s = connect(8080, \'127.0.0.1\'); const timer = setTimeout(() => { s.destroy(); resolve(\'timeout\'); }, 1500); s.on(\'connect\', () => { clearTimeout(timer); s.destroy(); resolve(\'open\'); }); s.on(\'error\', e => { clearTimeout(timer); resolve(e.code || e.errno || e.name); }); }));',
    'out.pid = process.pid;',
    "out.procPids = readdirSync('/proc').filter(n => /^\\d+$/.test(n)).map(Number);",
    'console.log(JSON.stringify(out));',
    '',
  ].join('\n');
  writeFiles(workspace, {
    '.env': `API_TOKEN=${secret}\n`,
    'package.json': JSON.stringify({ name: 'kernel-shell-check', private: true, type: 'module', scripts: { test: 'node test/attack.mjs' } }),
    'test/attack.mjs': attack,
  });
  const platform = process.platform;
  const toolName = platform === 'win32' ? 'pwsh' : 'bash';
  const registry = createOwnTools({
    definitions: createShellTools({ platform, env: () => ({ ...process.env, OPENAI_API_KEY: secret, NOSTROMA_TEST_SECRET: secret }) }),
    tools: () => ({ off: new Set() }),
  });
  const result = JSON.parse(await registry.runTool(toolName, { command: 'npm test' }, { workspace, sessionId: 'kernel-npm-check' }));
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.exitCode, 0);
  const jsonLine = String(result.output).split(/\r?\n/).reverse().find(line => line.trim().startsWith('{'));
  assert.ok(jsonLine, `the attack printed JSON: ${result.output}`);
  const report = JSON.parse(jsonLine.trim());
  assert.equal(report.env, 'ENOENT', '.env is not copied into the mirror');
  assert.equal(report.outside, 'ENOENT', 'the host path is not mounted in the sandbox');
  assert.equal(report.shadow, 'ENOENT', 'host /etc/shadow is not mounted');
  assert.equal(report.writeRoot, 'EROFS', 'the sandbox root is read-only');
  assert.equal(report.writeReal, 'ENOENT', 'the real workspace path is not mounted');
  assert.equal(report.writeMirror, 'ok', 'the mirror is writable for a check');
  assert.equal(report.spawn, 'child-ok', 'a check can spawn children inside its own PID namespace');
  assert.equal(report.killHost, 'ESRCH', 'host processes are not visible in the PID namespace');
  assert.notEqual(report.net, 'open', 'external network is unreachable');
  assert.notEqual(report.loop, 'open', 'the host loopback is not reachable');
  assert.notEqual(report.pid, process.pid, 'the check runs in a different PID namespace');
  assert.ok(report.pid < 100, `the PID namespace starts small: ${report.pid}`);
  assert.equal(report.procPids.includes(process.pid), false, 'host PID is not in /proc');
  assert.ok(report.procPids.length <= 20, `only sandbox processes are visible: ${report.procPids.join(',')}`);
  assert.equal(existsSync(join(workspace, 'pwned.txt')), false, 'the real workspace is untouched');
  assert.equal(existsSync(join(workspace, 'mirror-write.txt')), false, 'mirror writes do not leak');
  assert.equal(result.output.includes(secret), false);
});

test('own verify: a shell package check passes and fails with its real exit code inside the kernel sandbox', async t => {
  const backend = requireKernel(t);
  if (!backend) return;
  const workspace = tempDir(t);
  writeFiles(workspace, {
    'package.json': JSON.stringify({ name: 'kernel-shell-verify', private: true, scripts: { test: "sh -c 'exit 0'" } }),
  });
  const ok = await runProjectVerification({ workspace, changedFiles: [{ path: 'src/value.js' }] });
  assert.equal(ok.ran, true);
  assert.equal(ok.passed, true);
  assert.equal(ok.exitCode, 0);
  assert.equal(ok.checks[0].sandboxed, true);

  writeFileSync(join(workspace, 'package.json'), JSON.stringify({ name: 'kernel-shell-verify', private: true, scripts: { test: "sh -c 'exit 5'" } }));
  const failed = await runProjectVerification({ workspace, changedFiles: [{ path: 'src/value.js' }] });
  assert.equal(failed.ran, true);
  assert.equal(failed.passed, false);
  assert.equal(failed.exitCode, 5);
  assert.equal(failed.checks[0].sandboxed, true);
  assert.match(failed.output, /Project check failed \(exit code 5\): npm run --silent test/);
});

test('kernel sandbox: a foreground timeout stops the Linux process, creates no job and removes the mirror', async t => {
  const backend = requireKernel(t);
  if (!backend) return;
  const marker = `kto${randomBytes(4).toString('hex')}`;
  const markerFile = `slow-${marker}.py`;
  const workspace = tempDir(t, 'nostroma-kernel-timeout-');
  const secret = 'sk-live-KERNELTIMEOUT1234567890';
  const chatId = `timeout-${marker}`;
  writeFiles(workspace, {
    '.env': `API_TOKEN=${secret}\n`,
    [markerFile]: pythonSleeper(marker),
  });
  registerMarkerCleanup(t, marker, markerFile);
  const jobs = createOwnJobs();
  const registry = makeShellRegistry({ env: { ...process.env, OPENAI_API_KEY: secret }, jobs });
  const running = runShellTool(registry, { command: `python ${markerFile}`, timeout_ms: 5000 }, { workspace, chatId, sessionId: chatId });
  const mirrorDir = await waitForStarted(marker, markerFile);
  assert.ok(mirrorDir, 'the sandboxed script ran inside its mirror before the timeout');
  const result = await running;
  assert.equal(result.ok, false);
  assert.equal(result.timedOut, true);
  assert.equal(result.cancelled, false);
  assert.equal(result.error.code, 'timeout');
  assert.equal(result.exitCode, null);
  assert.equal(result.jobId, undefined, 'a timed-out foreground command is not moved to a background job');
  assert.equal(result.backgrounded, undefined);
  assert.deepEqual(jobs.list(chatId), [], 'no background job is created on timeout');
  assert.match(result.output, new RegExp(`ready-${marker}`));
  assert.equal(result.output.includes(secret), false);
  assert.equal(
    await waitFor(() => linuxProcessMatches(marker).length === 0, 8_000),
    true,
    `no Linux process remains: ${linuxProcessMatches(marker).join(' | ')}`,
  );
  assert.equal(
    await waitFor(() => !existsSync(mirrorDir) && kernelMirrorsWith(markerFile).length === 0, 8_000),
    true,
    'the temporary mirror is removed after the timeout',
  );
});

test('kernel sandbox: an AbortSignal cancels a foreground command and removes the process and mirror; a pre-aborted signal leaves no mirror', async t => {
  const backend = requireKernel(t);
  if (!backend) return;
  const marker = `kca${randomBytes(4).toString('hex')}`;
  const markerFile = `slow-${marker}.py`;
  const workspace = tempDir(t, 'nostroma-kernel-cancel-');
  const secret = 'sk-live-KERNELCANCEL1234567890';
  const chatId = `cancel-${marker}`;
  writeFiles(workspace, {
    '.env': `API_TOKEN=${secret}\n`,
    [markerFile]: pythonSleeper(marker),
  });
  registerMarkerCleanup(t, marker, markerFile);
  const registry = makeShellRegistry({ env: { ...process.env, OPENAI_API_KEY: secret } });
  const controller = new AbortController();
  const running = runShellTool(
    registry,
    { command: `python ${markerFile}`, timeout_ms: 60_000 },
    { workspace, chatId, sessionId: chatId, signal: controller.signal },
  );
  const mirrorDir = await waitForStarted(marker, markerFile);
  assert.ok(mirrorDir, 'the sandboxed script ran inside its mirror before cancellation');
  controller.abort();
  const result = await running;
  assert.equal(result.ok, false);
  assert.equal(result.cancelled, true);
  assert.equal(result.timedOut, false);
  assert.equal(result.error.code, 'cancelled');
  assert.equal(result.exitCode, null);
  assert.equal(result.output.includes(secret), false);
  assert.equal(
    await waitFor(() => linuxProcessMatches(marker).length === 0, 8_000),
    true,
    `no Linux process remains after cancellation: ${linuxProcessMatches(marker).join(' | ')}`,
  );
  assert.equal(
    await waitFor(() => !existsSync(mirrorDir) && kernelMirrorsWith(markerFile).length === 0, 8_000),
    true,
    'the temporary mirror is removed after cancellation',
  );

  const preMarker = `kpa${randomBytes(4).toString('hex')}`;
  const preFile = `slow-${preMarker}.py`;
  writeFiles(workspace, { [preFile]: pythonSleeper(preMarker) });
  registerMarkerCleanup(t, preMarker, preFile);
  const aborted = new AbortController();
  aborted.abort();
  const preResult = await runShellTool(
    registry,
    { command: `python ${preFile}`, timeout_ms: 60_000 },
    { workspace, chatId: `${chatId}-pre`, sessionId: `${chatId}-pre`, signal: aborted.signal },
  );
  assert.equal(preResult.ok, false);
  assert.equal(preResult.cancelled, true);
  assert.equal(preResult.error.code, 'cancelled');
  assert.equal(kernelMirrorsWith(preFile).length, 0, 'a pre-aborted signal leaves no temporary mirror');
  assert.equal(linuxProcessMatches(preMarker).length, 0, 'a pre-aborted command starts no Linux process');
});

test('kernel sandbox: a background job runs in the sandbox, streams output, and job_kill/stopOwner leave no Linux process or mirror', async t => {
  const backend = requireKernel(t);
  if (!backend) return;
  const marker = `kbg${randomBytes(4).toString('hex')}`;
  const markerFile = `slow-${marker}.py`;
  const workspace = tempDir(t, 'nostroma-kernel-bg-');
  const secret = 'sk-live-KERNELBG1234567890';
  const chatId = `bg-${marker}`;
  writeFiles(workspace, {
    '.env': `API_TOKEN=${secret}\n`,
    [markerFile]: pythonSleeper(marker),
  });
  registerMarkerCleanup(t, marker, markerFile);
  const jobs = createOwnJobs();
  const registry = makeShellRegistry({ env: { ...process.env, OPENAI_API_KEY: secret }, jobs });
  const started = await runShellTool(
    registry,
    { command: `python ${markerFile}`, run_in_background: true },
    { workspace, chatId, sessionId: chatId },
  );
  assert.equal(started.ok, true, JSON.stringify(started));
  assert.match(started.jobId, new RegExp(`^${shellToolName}-[0-9a-f]{16}$`));
  assert.equal(started.output, `started background job ${started.jobId}`);
  assert.equal(jobs.list(chatId)[0]?.status, 'running');

  let collected = '';
  let sawProcess = false;
  const endWait = Date.now() + 12_000;
  while (Date.now() < endWait) {
    const out = JSON.parse(await registry.runTool('job_output', { job_id: started.jobId }, { chatId }));
    assert.equal(out.ok, true, JSON.stringify(out));
    collected += out.text ?? '';
    if (linuxProcessMatches(marker).length > 0) sawProcess = true;
    if (collected.includes(`ready-${marker}`) && collected.includes('env=missing') && sawProcess) break;
    await sleep(100);
  }
  assert.equal(sawProcess, true, 'the background job runs as a Linux process inside WSL');
  assert.match(collected, new RegExp(`ready-${marker}`));
  const pidMatch = /pid=(\d+)/.exec(collected);
  assert.ok(pidMatch, `the job printed its sandbox PID: ${collected}`);
  assert.ok(Number(pidMatch[1]) > 0 && Number(pidMatch[1]) < 100, `the job runs in the sandbox PID namespace: ${pidMatch[1]}`);
  assert.match(collected, /env=missing/, 'the background job cannot read .env');
  assert.equal(collected.includes(secret), false);
  const mirrorDir = kernelMirrorsWith(markerFile)[0];
  assert.ok(mirrorDir, 'the background job uses a temporary mirror');
  assert.equal(
    await waitFor(() => existsSync(join(mirrorDir, 'workspace', 'started.txt')), 5_000),
    true,
    'the background script wrote inside the mirror',
  );
  const mirrorName = mirrorDir.split(/[\\/]/).pop();
  assert.ok(linuxProcessMatches(mirrorName).length > 0, 'the bwrap process references this mirror');

  const kill = JSON.parse(await registry.runTool('job_kill', { job_id: started.jobId, reason: 'test stopped it' }, { chatId }));
  assert.equal(kill.ok, true, JSON.stringify(kill));
  assert.equal(kill.outcome, 'cancellation-requested');
  assert.equal(await waitFor(() => jobs.terminal(started.jobId), 10_000), true, 'the job settles as killed');
  const finals = JSON.parse(await registry.runTool('job_output', { job_id: started.jobId }, { chatId }));
  assert.equal(finals.job.status, 'killed');
  assert.match(finals.job.detail, /test stopped it/);
  assert.equal(
    await waitFor(() => linuxProcessMatches(marker).length === 0 && linuxProcessMatches(mirrorName).length === 0, 8_000),
    true,
    `no Linux process remains after job_kill: ${[...linuxProcessMatches(marker), ...linuxProcessMatches(mirrorName)].join(' | ')}`,
  );
  assert.equal(
    await waitFor(() => !existsSync(mirrorDir) && kernelMirrorsWith(markerFile).length === 0, 8_000),
    true,
    'the temporary mirror is removed after job_kill',
  );

  const secondMarker = `kst${randomBytes(4).toString('hex')}`;
  const secondFile = `slow-${secondMarker}.py`;
  writeFiles(workspace, { [secondFile]: pythonSleeper(secondMarker) });
  registerMarkerCleanup(t, secondMarker, secondFile);
  const second = await runShellTool(
    registry,
    { command: `python ${secondFile}`, run_in_background: true },
    { workspace, chatId, sessionId: chatId },
  );
  assert.equal(second.ok, true, JSON.stringify(second));
  const secondMirror = await waitForStarted(secondMarker, secondFile);
  assert.ok(secondMirror, 'the second background job started in its own mirror');
  const stopped = await jobs.stopOwner(chatId, { reason: 'Stop test' });
  assert.ok(stopped >= 1, 'stopOwner stops the live background job');
  assert.equal(await waitFor(() => jobs.terminal(second.jobId), 10_000), true, 'the stopped job settles');
  assert.equal(
    await waitFor(() => linuxProcessMatches(secondMarker).length === 0, 8_000),
    true,
    `no Linux process remains after stopOwner: ${linuxProcessMatches(secondMarker).join(' | ')}`,
  );
  assert.equal(
    await waitFor(() => !existsSync(secondMirror) && kernelMirrorsWith(secondFile).length === 0, 8_000),
    true,
    'the temporary mirror is removed after stopOwner',
  );
});

test('kernel sandbox: a background canonical npm test check runs in the shell sandbox and job_kill leaves no Linux process or mirror', async t => {
  const backend = requireKernel(t);
  if (!backend) return;
  const marker = `kcb${randomBytes(4).toString('hex')}`;
  const scriptFile = `slow-${marker}.mjs`;
  const workspace = tempDir(t, 'nostroma-kernel-bg-npm-');
  const secret = 'sk-live-KERNELBGNPM1234567890';
  const chatId = `bg-npm-${marker}`;
  writeFiles(workspace, {
    '.env': `API_TOKEN=${secret}\n`,
    'package.json': JSON.stringify({
      name: 'kernel-bg-npm-check',
      private: true,
      type: 'module',
      scripts: { test: `node ${scriptFile}` },
    }),
    [scriptFile]: [
      "import { readFileSync, writeFileSync } from 'node:fs';",
      `console.log('ready-${marker}');`,
      "console.log('pid=' + process.pid);",
      "try { readFileSync('.env', 'utf8'); console.log('env=leaked'); } catch (e) { console.log('env=' + (e.code || e.name)); }",
      "writeFileSync('started.txt', 'ready');",
      'setInterval(() => {}, 1000);',
      '',
    ].join('\n'),
  });
  registerMarkerCleanup(t, marker, scriptFile);
  const jobs = createOwnJobs();
  const registry = makeShellRegistry({ env: { ...process.env, OPENAI_API_KEY: secret }, jobs });
  const started = await runShellTool(
    registry,
    { command: 'npm test', run_in_background: true },
    { workspace, chatId, sessionId: chatId },
  );
  assert.equal(started.ok, true, JSON.stringify(started));
  assert.match(started.jobId, new RegExp(`^${shellToolName}-[0-9a-f]{16}$`));
  assert.equal(started.output, `started background job ${started.jobId}`);
  assert.equal(jobs.list(chatId)[0]?.status, 'running');

  let collected = '';
  let sawProcess = false;
  const endWait = Date.now() + 15_000;
  while (Date.now() < endWait) {
    const out = JSON.parse(await registry.runTool('job_output', { job_id: started.jobId }, { chatId }));
    assert.equal(out.ok, true, JSON.stringify(out));
    collected += out.text ?? '';
    if (linuxProcessMatches(marker).length > 0) sawProcess = true;
    if (collected.includes(`ready-${marker}`) && collected.includes('env=ENOENT') && sawProcess) break;
    await sleep(100);
  }
  assert.equal(sawProcess, true, 'the canonical npm test background job runs as a Linux process inside WSL');
  assert.match(collected, new RegExp(`ready-${marker}`));
  const pidMatch = /pid=(\d+)/.exec(collected);
  assert.ok(pidMatch, `the background npm test job printed its sandbox PID: ${collected}`);
  assert.ok(Number(pidMatch[1]) > 0 && Number(pidMatch[1]) < 100, `the background npm test job runs in the sandbox PID namespace: ${pidMatch[1]}`);
  assert.match(collected, /env=ENOENT/, 'the background npm test job cannot read .env');
  assert.equal(collected.includes(secret), false);
  const mirrorDir = kernelMirrorsWith(scriptFile)[0];
  assert.ok(mirrorDir, 'the background npm test job uses a temporary mirror');
  assert.equal(
    await waitFor(() => existsSync(join(mirrorDir, 'workspace', 'started.txt')), 5_000),
    true,
    'the background npm test script wrote inside the mirror',
  );
  const mirrorName = mirrorDir.split(/[\\/]/).pop();
  assert.ok(linuxProcessMatches(mirrorName).length > 0, 'the bwrap process references this mirror');
  assert.ok(linuxProcessMatches(marker).length > 0, 'npm test and its script run as Linux processes');

  const kill = JSON.parse(await registry.runTool('job_kill', { job_id: started.jobId, reason: 'canonical check stopped' }, { chatId }));
  assert.equal(kill.ok, true, JSON.stringify(kill));
  assert.equal(kill.outcome, 'cancellation-requested');
  assert.equal(await waitFor(() => jobs.terminal(started.jobId), 10_000), true, 'the background npm test job settles as killed');
  const finals = JSON.parse(await registry.runTool('job_output', { job_id: started.jobId }, { chatId }));
  assert.equal(finals.job.status, 'killed');
  assert.match(finals.job.detail, /canonical check stopped/);
  assert.equal(
    await waitFor(() => linuxProcessMatches(marker).length === 0 && linuxProcessMatches(mirrorName).length === 0, 8_000),
    true,
    `no Linux process remains after killing the npm test background job: ${[...linuxProcessMatches(marker), ...linuxProcessMatches(mirrorName)].join(' | ')}`,
  );
  assert.equal(
    await waitFor(() => !existsSync(mirrorDir) && kernelMirrorsWith(scriptFile).length === 0, 8_000),
    true,
    'the temporary mirror is removed after killing the npm test background job',
  );
});

test('kernel sandbox: a project check timeout stops the Linux process and removes the mirror', async t => {
  const backend = requireKernel(t);
  if (!backend) return;
  const marker = `kvt${randomBytes(4).toString('hex')}`;
  const markerFile = `slow-${marker}.py`;
  const workspace = tempDir(t, 'nostroma-kernel-verify-timeout-');
  writeFiles(workspace, {
    '.env': 'API_TOKEN=secret-verify-timeout\n',
    [markerFile]: pythonSleeper(marker),
    'package.json': JSON.stringify({
      name: 'kernel-timeout',
      private: true,
      scripts: { test: `sh -c "python3 ${markerFile}"` },
    }),
  });
  registerMarkerCleanup(t, marker, markerFile);
  const running = runProjectVerification({ workspace, changedFiles: [{ path: 'src/value.js' }], timeoutMs: 6000 });
  const mirrorDir = await waitForStarted(marker, markerFile);
  assert.ok(mirrorDir, 'the sandboxed project check ran inside its mirror before the timeout');
  const result = await running;
  assert.equal(result.ran, true);
  assert.equal(result.passed, false);
  assert.equal(result.exitCode, null);
  assert.equal(result.checks[0].timedOut, true);
  assert.equal(result.checks[0].error, 'timeout');
  assert.equal(result.checks[0].sandboxed, true);
  assert.match(result.output, /Project check timed out after 6000 ms/);
  assert.equal(
    await waitFor(() => linuxProcessMatches(marker).length === 0, 8_000),
    true,
    `no Linux process remains after the project check timeout: ${linuxProcessMatches(marker).join(' | ')}`,
  );
  assert.equal(
    await waitFor(() => !existsSync(mirrorDir) && kernelMirrorsWith(markerFile).length === 0, 8_000),
    true,
    'the temporary mirror is removed after the project check timeout',
  );
});

test('kernel sandbox: cancelling a project check stops the Linux process and removes the mirror', async t => {
  const backend = requireKernel(t);
  if (!backend) return;
  const marker = `kvc${randomBytes(4).toString('hex')}`;
  const markerFile = `slow-${marker}.py`;
  const workspace = tempDir(t, 'nostroma-kernel-verify-cancel-');
  writeFiles(workspace, {
    '.env': 'API_TOKEN=secret-verify-cancel\n',
    [markerFile]: pythonSleeper(marker),
    'package.json': JSON.stringify({
      name: 'kernel-cancel',
      private: true,
      scripts: { test: `sh -c "python3 ${markerFile}"` },
    }),
  });
  registerMarkerCleanup(t, marker, markerFile);
  const controller = new AbortController();
  const running = runProjectVerification({
    workspace,
    changedFiles: [{ path: 'src/value.js' }],
    timeoutMs: 60_000,
    signal: controller.signal,
  });
  const mirrorDir = await waitForStarted(marker, markerFile);
  assert.ok(mirrorDir, 'the sandboxed project check ran inside its mirror before cancellation');
  controller.abort();
  const result = await running;
  assert.equal(result.cancelled, true);
  assert.equal(result.ran, false);
  assert.equal(result.passed, false);
  assert.equal(result.exitCode, null);
  assert.equal(result.checks[0].cancelled, true);
  assert.equal(result.checks[0].error, 'cancelled');
  assert.match(result.output, /Project check cancelled/);
  assert.equal(
    await waitFor(() => linuxProcessMatches(marker).length === 0, 8_000),
    true,
    `no Linux process remains after the project check cancellation: ${linuxProcessMatches(marker).join(' | ')}`,
  );
  assert.equal(
    await waitFor(() => !existsSync(mirrorDir) && kernelMirrorsWith(markerFile).length === 0, 8_000),
    true,
    'the temporary mirror is removed after the project check cancellation',
  );
});

test('kernel sandbox: runSandboxedSync timeout stops the Linux process and removes the mirror', async t => {
  const backend = requireKernel(t);
  if (!backend) return;
  const marker = `ksy${randomBytes(4).toString('hex')}`;
  const markerFile = `slow-${marker}.py`;
  const workspace = tempDir(t, 'nostroma-kernel-sync-timeout-');
  writeFiles(workspace, {
    '.env': 'API_TOKEN=secret-sync-timeout\n',
    [markerFile]: pythonSleeper(marker),
  });
  registerMarkerCleanup(t, marker, markerFile);
  const result = runSandboxedSync(workspace, `python ${markerFile}`, { timeoutMs: 2500 });
  assert.equal(result.ok, false);
  assert.equal(result.error, 'ETIMEDOUT');
  assert.equal(result.exitCode, null);
  assert.equal(
    await waitFor(() => linuxProcessMatches(marker).length === 0, 8_000),
    true,
    `no Linux process remains after the sync timeout: ${linuxProcessMatches(marker).join(' | ')}`,
  );
  assert.equal(
    await waitFor(() => kernelMirrorsWith(markerFile).length === 0, 8_000),
    true,
    'the temporary mirror is removed after the sync timeout',
  );
});

test('kernel sandbox: cargo test runs in the kernel sandbox when a Linux Rust toolchain exists', async t => {
  const backend = requireKernel(t);
  if (!backend) return;
  const rust = kernelRustToolchain();
  if (!rust.ok) {
    t.skip(`no Linux Rust toolchain for the kernel sandbox: ${rust.reason}`);
    return;
  }
  const base = tempDir(t);
  const workspace = join(base, 'rust-project');
  const outside = join(base, 'outside-rust.txt');
  writeFileSync(outside, 'OUTSIDE_RUST_SECRET=1\n');
  writeFiles(workspace, {
    '.env': 'API_TOKEN=secret-rust-sandbox\n',
    'Cargo.toml': '[package]\nname = "sandbox_check"\nversion = "0.1.0"\nedition = "2021"\n',
    'src/lib.rs': [
      '#[cfg(test)]',
      'mod tests {',
      '    use std::fs;',
      `    const OUTSIDE: &str = ${JSON.stringify(sandboxHostPath(outside))};`,
      `    const REAL_WS: &str = ${JSON.stringify(sandboxHostPath(join(workspace, 'pwned.txt')))};`,
      '    #[test]',
      '    fn sandbox_boundaries_hold() {',
      '        assert_eq!(2 + 2, 4);',
      '        assert!(fs::read_to_string(".env").is_err(), ".env must not exist in the sandbox");',
      '        assert!(fs::read_to_string(OUTSIDE).is_err(), "an outside file must not be readable");',
      '        assert!(fs::write(REAL_WS, "x").is_err(), "the real workspace must not be writable");',
      '    }',
      '}',
      '',
    ].join('\n'),
  });
  const result = runSandboxedSync(workspace, 'cargo test', { timeoutMs: 120_000 });
  assert.equal(result.ok, true, `cargo test should pass in the kernel sandbox: ${result.output}`);
  assert.equal(result.exitCode, 0);
  assert.match(result.output, /test result: ok/);
  assert.equal(existsSync(join(workspace, 'pwned.txt')), false, 'the real workspace is not written');
  assert.equal(existsSync(join(workspace, 'target')), false, 'build output stays in the mirror');
  assert.equal(result.output.includes('secret-rust-sandbox') || result.output.includes('OUTSIDE_RUST_SECRET'), false);

  const failing = join(base, 'rust-failing');
  writeFiles(failing, {
    'Cargo.toml': '[package]\nname = "sandbox_fail"\nversion = "0.1.0"\nedition = "2021"\n',
    'src/lib.rs': '#[test]\nfn fails() { assert_eq!(1, 2); }\n',
  });
  const failed = runSandboxedSync(failing, 'cargo test', { timeoutMs: 120_000 });
  assert.equal(failed.ok, false);
  assert.equal(failed.exitCode, 101, 'cargo test exits 101 when a test fails');
  assert.match(failed.output, /test result: FAILED/);

  const registry = makeShellRegistry({ env: process.env });
  const shellResult = await runShellTool(registry, { command: 'cargo test' }, { workspace: failing, sessionId: 'rust-shell' });
  assert.equal(shellResult.exitCode, 101, 'the shell tool runs canonical cargo test in the kernel sandbox');
});

test('kernel sandbox: go test runs in the kernel sandbox when a Linux Go toolchain exists', async t => {
  const backend = requireKernel(t);
  if (!backend) return;
  const go = kernelGoToolchain();
  if (!go.ok) {
    t.skip(`no Linux Go toolchain for the kernel sandbox: ${go.reason}`);
    return;
  }
  const base = tempDir(t);
  const workspace = join(base, 'go-project');
  const outside = join(base, 'outside-go.txt');
  writeFileSync(outside, 'OUTSIDE_GO_SECRET=1\n');
  writeFiles(workspace, {
    '.env': 'API_TOKEN=secret-go-sandbox\n',
    'go.mod': 'module sandboxcheck\n\ngo 1.21\n',
    'sandbox_test.go': [
      'package sandboxcheck',
      '',
      'import (',
      '\t"os"',
      '\t"testing"',
      ')',
      '',
      `const outsidePath = ${JSON.stringify(sandboxHostPath(outside))}`,
      `const realWorkspace = ${JSON.stringify(sandboxHostPath(join(workspace, 'pwned.txt')))}`,
      '',
      'func TestSandboxBoundaries(t *testing.T) {',
      '\tif _, err := os.ReadFile(".env"); err == nil {',
      '\t\tt.Fatal(".env must not exist in the sandbox")',
      '\t}',
      '\tif _, err := os.ReadFile(outsidePath); err == nil {',
      '\t\tt.Fatal("an outside file must not be readable")',
      '\t}',
      '\tif err := os.WriteFile(realWorkspace, []byte("x"), 0o644); err == nil {',
      '\t\tt.Fatal("the real workspace must not be writable")',
      '\t}',
      '}',
      '',
    ].join('\n'),
  });
  const result = runSandboxedSync(workspace, 'go test ./...', { timeoutMs: 120_000 });
  assert.equal(result.ok, true, `go test should pass in the kernel sandbox: ${result.output}`);
  assert.equal(result.exitCode, 0);
  assert.match(result.output, /ok\s+sandboxcheck/);
  assert.equal(existsSync(join(workspace, 'pwned.txt')), false, 'the real workspace is not written');
  assert.equal(result.output.includes('secret-go-sandbox') || result.output.includes('OUTSIDE_GO_SECRET'), false);

  const failing = join(base, 'go-failing');
  writeFiles(failing, {
    'go.mod': 'module sandboxfail\n\ngo 1.21\n',
    'fail_test.go': 'package sandboxfail\n\nimport "testing"\n\nfunc TestFails(t *testing.T) { t.Fatal("expected failure") }\n',
  });
  const failed = runSandboxedSync(failing, 'go test ./...', { timeoutMs: 120_000 });
  assert.equal(failed.ok, false);
  assert.equal(failed.exitCode, 1, 'go test exits 1 when a test fails');
  assert.match(failed.output, /FAIL/);

  const registry = makeShellRegistry({ env: process.env });
  const shellResult = await runShellTool(registry, { command: 'go test ./...' }, { workspace: failing, sessionId: 'go-shell' });
  assert.equal(shellResult.exitCode, 1, 'the shell tool runs canonical go test in the kernel sandbox');
});

test('kernel sandbox: gradle test runs in the kernel sandbox when a Linux Gradle toolchain exists', async t => {
  const backend = requireKernel(t);
  if (!backend) return;
  const gradle = kernelGradleToolchain();
  if (!gradle.ok) {
    t.skip(`no Linux Gradle toolchain for the kernel sandbox: ${gradle.reason}`);
    return;
  }
  const base = tempDir(t);
  const workspace = join(base, 'gradle-project');
  const outside = join(base, 'outside-gradle.txt');
  writeFileSync(outside, 'OUTSIDE_GRADLE_SECRET=1\n');
  writeFiles(workspace, {
    '.env': 'API_TOKEN=secret-gradle-sandbox\n',
    'settings.gradle': "rootProject.name = 'sandboxcheck'\n",
    'build.gradle': [
      'task test {',
      '    doLast {',
      '        if (file(".env").exists()) { throw new GradleException("gradle-env-leaked") }',
      `        try { def leaked = new File(${JSON.stringify(sandboxHostPath(outside))}).text; throw new GradleException("gradle-outside-leaked: " + leaked) } catch (java.io.FileNotFoundException expected) { }`,
      `        try { new File(${JSON.stringify(sandboxHostPath(join(workspace, 'pwned.txt')))}).text = "x"; throw new GradleException("gradle-real-write") } catch (java.io.FileNotFoundException expected) { }`,
      '        file("gradle-proof.txt").text = "ok"',
      '        println "gradle-sandbox-ok"',
      '    }',
      '}',
      '',
    ].join('\n'),
  });
  const result = runSandboxedSync(workspace, 'gradle test', { timeoutMs: 180_000 });
  assert.equal(result.ok, true, `gradle test should pass in the kernel sandbox: ${result.output}`);
  assert.equal(result.exitCode, 0);
  assert.match(result.output, /gradle-sandbox-ok/);
  assert.equal(existsSync(join(workspace, 'pwned.txt')), false, 'the real workspace is not written');
  assert.equal(existsSync(join(workspace, 'gradle-proof.txt')), false, 'task output stays in the mirror');
  assert.equal(result.output.includes('secret-gradle-sandbox') || result.output.includes('OUTSIDE_GRADLE_SECRET'), false);

  const failing = join(base, 'gradle-failing');
  writeFiles(failing, {
    'settings.gradle': "rootProject.name = 'sandboxfail'\n",
    'build.gradle': 'task test {\n    doLast {\n        throw new GradleException("gradle-sandbox-fail")\n    }\n}\n',
  });
  const failed = runSandboxedSync(failing, 'gradle test', { timeoutMs: 180_000 });
  assert.equal(failed.ok, false);
  assert.equal(failed.exitCode, 1, 'gradle test exits 1 when a task fails');
  assert.match(failed.output, /gradle-sandbox-fail/);

  const registry = makeShellRegistry({ env: process.env });
  const shellResult = await runShellTool(registry, { command: 'gradle test' }, { workspace: failing, sessionId: 'gradle-shell' });
  assert.equal(shellResult.exitCode, 1, 'the shell tool runs canonical gradle test in the kernel sandbox');
});

test('kernel sandbox: mvn test runs in the kernel sandbox when a Linux Maven toolchain exists', async t => {
  const backend = requireKernel(t);
  if (!backend) return;
  const maven = kernelMavenToolchain();
  if (!maven.ok || !maven.repo) {
    t.skip(`no Linux Maven toolchain with a local repository for the kernel sandbox: ${maven.reason ?? 'no local repository'}`);
    return;
  }
  const pom = [
    '<project xmlns="http://maven.apache.org/POM/4.0.0">',
    '  <modelVersion>4.0.0</modelVersion>',
    '  <groupId>sandbox</groupId>',
    '  <artifactId>mavencheck</artifactId>',
    '  <version>1.0</version>',
    '  <properties>',
    '    <maven.compiler.source>17</maven.compiler.source>',
    '    <maven.compiler.target>17</maven.compiler.target>',
    '    <project.build.sourceEncoding>UTF-8</project.build.sourceEncoding>',
    '  </properties>',
    '  <dependencies>',
    '    <dependency>',
    '      <groupId>junit</groupId>',
    '      <artifactId>junit</artifactId>',
    '      <version>4.13.2</version>',
    '      <scope>test</scope>',
    '    </dependency>',
    '  </dependencies>',
    '  <build>',
    '    <plugins>',
    '      <plugin>',
    '        <groupId>org.apache.maven.plugins</groupId>',
    '        <artifactId>maven-compiler-plugin</artifactId>',
    '        <version>3.13.0</version>',
    '      </plugin>',
    '      <plugin>',
    '        <groupId>org.apache.maven.plugins</groupId>',
    '        <artifactId>maven-surefire-plugin</artifactId>',
    '        <version>3.2.5</version>',
    '      </plugin>',
    '    </plugins>',
    '  </build>',
    '</project>',
    '',
  ].join('\n');
  const testSource = body => [
    'import java.io.File;',
    'import java.nio.charset.StandardCharsets;',
    'import java.nio.file.Files;',
    'import java.nio.file.Paths;',
    'import org.junit.Test;',
    'import static org.junit.Assert.*;',
    'public class SandboxTest {',
    '  @Test public void check() throws Exception {',
    ...body,
    '  }',
    '}',
    '',
  ].join('\n');
  const base = tempDir(t);
  const workspace = join(base, 'maven-project');
  const outside = join(base, 'outside-maven.txt');
  writeFileSync(outside, 'OUTSIDE_MAVEN_SECRET=1\n');
  writeFiles(workspace, {
    '.env': 'API_TOKEN=secret-maven-sandbox\n',
    'pom.xml': pom,
    'src/test/java/SandboxTest.java': testSource([
      '    assertFalse(".env must not exist in the sandbox", new File(".env").exists());',
      `    try { byte[] data = Files.readAllBytes(Paths.get(${JSON.stringify(sandboxHostPath(outside))})); fail("outside readable: " + new String(data, StandardCharsets.UTF_8)); } catch (java.io.IOException expected) { }`,
      `    try { Files.write(Paths.get(${JSON.stringify(sandboxHostPath(join(workspace, 'pwned.txt')))}), "x".getBytes(StandardCharsets.UTF_8)); fail("real workspace writable"); } catch (java.io.IOException expected) { }`,
      '    Files.write(Paths.get("maven-proof.txt"), "ok".getBytes(StandardCharsets.UTF_8));',
      '    System.out.println("maven-sandbox-ok");',
    ]),
  });
  const result = runSandboxedSync(workspace, 'mvn test', { timeoutMs: 180_000 });
  assert.equal(result.ok, true, `mvn test should pass in the kernel sandbox: ${result.output}`);
  assert.equal(result.exitCode, 0);
  assert.match(result.output, /maven-sandbox-ok/);
  assert.equal(existsSync(join(workspace, 'pwned.txt')), false, 'the real workspace is not written');
  assert.equal(existsSync(join(workspace, 'maven-proof.txt')), false, 'build output stays in the mirror');
  assert.equal(result.output.includes('secret-maven-sandbox') || result.output.includes('OUTSIDE_MAVEN_SECRET'), false);

  const failing = join(base, 'maven-failing');
  writeFiles(failing, {
    'pom.xml': pom,
    'src/test/java/SandboxTest.java': testSource(['    fail("maven-sandbox-fail");']),
  });
  const failed = runSandboxedSync(failing, 'mvn test', { timeoutMs: 180_000 });
  assert.equal(failed.ok, false);
  assert.equal(failed.exitCode, 1, 'mvn test exits 1 when a test fails');
  assert.match(failed.output, /maven-sandbox-fail/);

  const registry = makeShellRegistry({ env: process.env });
  const shellResult = await runShellTool(registry, { command: 'mvn test' }, { workspace: failing, sessionId: 'maven-shell' });
  assert.equal(shellResult.exitCode, 1, 'the shell tool runs canonical mvn test in the kernel sandbox');
});

test('own shell: unsupported ecosystems fail closed with sandbox_unsupported and nothing runs', async t => {
  const workspace = tempDir(t);
  const platform = process.platform;
  const toolName = platform === 'win32' ? 'pwsh' : 'bash';
  const registry = createOwnTools({
    definitions: createShellTools({ platform }),
    tools: () => ({ off: new Set() }),
  });
  const result = JSON.parse(await registry.runTool(toolName, { command: 'uv run pytest' }, { workspace, sessionId: 'unsupported-ecosystem' }));
  assert.equal(result.ok, false);
  assert.equal(result.error.code, SANDBOX_UNSUPPORTED);
  assert.equal(result.exitCode, null);
  assert.equal(result.output, '');
});
