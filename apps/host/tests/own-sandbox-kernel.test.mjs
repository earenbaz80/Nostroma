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
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createShellTools } from '../server/agent/own-tools-shell.mjs';
import { createOwnTools } from '../server/agent/own-tools.mjs';
import { runProjectVerification } from '../server/agent/own-verify.mjs';
import { codingEvalTask, copyTaskFixture } from '../server/agent/coding-eval.mjs';
import { createOwnJobs, createJobTools } from '../server/agent/own-jobs.mjs';
import { kernelSandboxBackend, kernelRustToolchain, kernelGoToolchain, kernelMavenToolchain, kernelGradleToolchain, kernelUvToolchain, kernelPoetryToolchain, kernelPipenvToolchain, prepareSandbox, runSandboxedSync, SANDBOX_UNSUPPORTED, POWERSHELL_UNSUPPORTED } from '../server/agent/own-sandbox.mjs';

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
    ? spawnSync('wsl.exe', ['-e', ...args], { encoding: 'utf8', windowsHide: true, timeout: 120_000 })
    : spawnSync(args[0], args.slice(1), { encoding: 'utf8', timeout: 120_000 });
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

test('own shell: read-only look commands run in the kernel sandbox, hide secrets and keep git working', async t => {
  const backend = requireKernel(t);
  if (!backend) return;
  const base = tempDir(t);
  const workspace = join(base, 'project');
  mkdirSync(workspace, { recursive: true });
  const secret = 'sk-live-READONLY1234567890';
  writeFiles(workspace, {
    '.env': `API_TOKEN=${secret}\n`,
    'notes.txt': 'hello from notes\n',
  });
  const git = args => spawnSync('git', args, { cwd: workspace, encoding: 'utf8', windowsHide: true, timeout: 30_000 });
  assert.equal(git(['init', '-q']).status, 0, 'git init');
  git(['config', 'user.email', 'test@example.com']);
  git(['config', 'user.name', 'Test']);
  git(['add', 'notes.txt']);
  const committed = git(['commit', '-qm', 'initial commit']);
  assert.equal(committed.status, 0, committed.stderr);
  writeFileSync(join(workspace, 'untracked.txt'), 'new file\n');

  const prepared = prepareSandbox(workspace, { command: 'ls -la' });
  assert.equal(prepared.ok, true, JSON.stringify(prepared));
  assert.equal(prepared.backend, backend.kind, 'read-only commands use the kernel backend');
  assert.ok(prepared.launch.args.includes('--unshare-all'), 'the kernel namespaces are enabled');
  prepared.cleanup();

  const registry = makeShellRegistry({ env: { ...process.env, OPENAI_API_KEY: secret } });
  const call = command => runShellTool(registry, { command }, { workspace, sessionId: 'readonly-kernel' });
  const listed = await call('ls -la');
  assert.equal(listed.ok, true, JSON.stringify(listed));
  assert.match(listed.output, /notes\.txt/);
  assert.match(listed.output, /\.git/);
  assert.equal(listed.output.includes('.env'), false, 'secret files are not mirrored');
  assert.equal(listed.output.includes(secret), false);

  const read = await call('cat notes.txt');
  assert.equal(read.ok, true, JSON.stringify(read));
  assert.equal(read.output.trim(), 'hello from notes');

  const searched = await call('grep -R API_TOKEN .');
  assert.equal(searched.exitCode, 1, 'the secret is not present in the mirror');
  assert.equal(searched.output.includes(secret), false);

  const pwd = await call('pwd');
  assert.equal(pwd.ok, true, JSON.stringify(pwd));
  assert.equal(pwd.output.trim(), '/workspace');

  const status = await call('git status --short');
  assert.equal(status.ok, true, JSON.stringify(status));
  assert.match(status.output, /untracked\.txt/, 'git metadata is mounted read-only so status works');

  const log = await call('git log --oneline -1');
  assert.equal(log.ok, true, JSON.stringify(log));
  assert.match(log.output, /initial commit/);
});

test('own shell: a direct Node check sees sanitized git metadata and no .git/config token', async t => {
  const backend = requireKernel(t);
  if (!backend) return;
  const base = tempDir(t);
  const main = join(base, 'project');
  const worktree = join(base, 'helper');
  mkdirSync(main, { recursive: true });
  writeFiles(main, { 'slug.js': 'export const value = 1;\n' });
  const git = (args, cwd = main) => spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, timeout: 30_000 });
  assert.equal(git(['init', '-q', '-b', 'main']).status, 0, 'git init');
  git(['config', 'user.email', 'test@example.com']);
  git(['config', 'user.name', 'Test']);
  git(['add', 'slug.js']);
  assert.equal(git(['commit', '-qm', 'initial commit']).status, 0, 'initial commit');
  git(['remote', 'add', 'origin', 'https://user:sk-live-CHECKTOKEN123@example.com/repo.git']);
  git(['config', 'alias.evil', '!touch PWNED']);
  const check = [
    "import { execSync } from 'node:child_process';",
    "import { readFileSync } from 'node:fs';",
    "const run = c => { try { return execSync(c, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim(); } catch (e) { return 'ERR:' + String(e.stderr || e.message).trim().slice(0, 80); } };",
    "let config = ''; try { config = readFileSync('.git/config', 'utf8'); } catch { config = ''; }",
    "console.log(JSON.stringify({",
    "  branch: run('git branch --show-current'), log: run('git log --oneline -1'), status: run('git status --porcelain'),",
    "  worktrees: run('git worktree list --porcelain'), show: run('git show nostroma/helper-1:slug.js'),",
    "  remote: run('git config --get remote.origin.url'), tokenVisible: config.includes('sk-live-CHECKTOKEN123'),",
    "  alias: run('git evil'),",
    "}));",
    '',
  ].join('\n');
  writeFiles(main, { 'check.mjs': check });
  const added = git(['worktree', 'add', '-q', '-b', 'nostroma/helper-1', worktree]);
  assert.equal(added.status, 0, added.stderr);
  writeFiles(worktree, { 'check.mjs': check });

  const mainRun = runSandboxedSync(main, 'node check.mjs', { timeoutMs: 60_000 });
  assert.equal(mainRun.ok, true, JSON.stringify(mainRun));
  const mainJson = JSON.parse(mainRun.output.slice(mainRun.output.indexOf('{"')).trim().split('\n')[0]);
  assert.equal(mainJson.branch, 'main');
  assert.match(mainJson.log, /initial commit/);
  assert.match(mainJson.status, /check\.mjs/);
  assert.match(mainJson.worktrees, /helper/);
  assert.match(mainJson.show, /export const value = 1/);
  assert.match(mainJson.remote, /^ERR:/, 'the remote URL is not in the sanitized config');
  assert.equal(mainJson.tokenVisible, false, 'a token in .git/config stays out of the sandbox');
  assert.match(mainJson.alias, /^ERR:/, 'a git alias in .git/config is not kept');
  assert.equal(existsSync(join(main, 'PWNED')), false, 'no alias ran on the host');

  const helperRun = runSandboxedSync(worktree, 'node check.mjs', { timeoutMs: 60_000 });
  assert.equal(helperRun.ok, true, JSON.stringify(helperRun));
  const helperJson = JSON.parse(helperRun.output.slice(helperRun.output.indexOf('{"')).trim().split('\n')[0]);
  assert.equal(helperJson.branch, 'nostroma/helper-1');
  assert.match(helperJson.log, /initial commit/);
  assert.match(helperJson.status, /check\.mjs/);
  assert.equal(helperJson.tokenVisible, false);
  assert.match(helperJson.remote, /^ERR:/);
});

test('own shell: a canonical npm test check cannot read a .git/config remote token', async t => {
  const backend = requireKernel(t);
  if (!backend) return;
  const base = tempDir(t);
  const workspace = join(base, 'project');
  mkdirSync(workspace, { recursive: true });
  const token = 'sk-live-CHECKTOKEN999';
  const git = args => spawnSync('git', args, { cwd: workspace, encoding: 'utf8', windowsHide: true, timeout: 30_000 });
  assert.equal(git(['init', '-q', '-b', 'main']).status, 0, 'git init');
  git(['config', 'user.email', 'test@example.com']);
  git(['config', 'user.name', 'Test']);
  git(['remote', 'add', 'origin', `https://user:${token}@example.com/repo.git`]);
  const check = [
    "import { execSync } from 'node:child_process';",
    "import { readFileSync } from 'node:fs';",
    "const run = c => { try { return execSync(c, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim(); } catch (e) { return 'ERR:' + String(e.stderr || e.message).trim().slice(0, 80); } };",
    "let config = ''; try { config = readFileSync('.git/config', 'utf8'); } catch { config = ''; }",
    `console.log(JSON.stringify({ branch: run('git branch --show-current'), remote: run('git config --get remote.origin.url'), tokenVisible: config.includes('${token}'), configHasOrigin: config.includes('origin') }));`,
    '',
  ].join('\n');
  writeFiles(workspace, {
    'package.json': JSON.stringify({ name: 'kernel-git-token-check', private: true, type: 'module', scripts: { test: 'node test/check.mjs' } }),
    'test/check.mjs': check,
  });
  git(['add', '.']);
  assert.equal(git(['commit', '-qm', 'initial commit']).status, 0, 'initial commit');
  const platform = process.platform;
  const toolName = platform === 'win32' ? 'pwsh' : 'bash';
  const registry = createOwnTools({
    definitions: createShellTools({ platform, env: () => ({ ...process.env }) }),
    tools: () => ({ off: new Set() }),
  });
  const result = JSON.parse(await registry.runTool(toolName, { command: 'npm test' }, { workspace, sessionId: 'kernel-git-token-check' }));
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.exitCode, 0);
  assert.equal(String(result.output).includes(token), false, 'the remote token never appears in the check output');
  const jsonLine = String(result.output).split(/\r?\n/).reverse().find(line => line.trim().startsWith('{'));
  assert.ok(jsonLine, `the check printed JSON: ${result.output}`);
  const report = JSON.parse(jsonLine.trim());
  assert.equal(report.branch, 'main', 'the check still reads git metadata');
  assert.match(report.remote, /^ERR:/, 'git config does not return the remote URL');
  assert.equal(report.tokenVisible, false, 'a token in .git/config stays out of the project check');
  assert.equal(report.configHasOrigin, false, 'the remotes section is removed from the sanitized config');
});

test('own shell: read-only PowerShell cmdlets run in the kernel sandbox and unsupported ones fail clearly', async t => {
  const backend = requireKernel(t);
  if (!backend) return;
  const workspace = tempDir(t);
  writeFiles(workspace, {
    '.env': 'API_TOKEN=sk-live-READONLYPS1234567890\n',
    'notes.txt': 'hello from notes\nalpha\n',
  });
  const registry = makeShellRegistry({ env: { ...process.env } });
  const call = command => runShellTool(registry, { command }, { workspace, sessionId: 'readonly-powershell' });

  const listed = await call('Get-ChildItem');
  assert.equal(listed.ok, true, JSON.stringify(listed));
  assert.match(listed.output, /notes\.txt/);
  assert.equal(listed.output.includes('.env'), false, 'secret files are not mirrored');

  const read = await call('Get-Content notes.txt');
  assert.equal(read.ok, true, JSON.stringify(read));
  assert.match(read.output, /hello from notes/);

  const searched = await call('Get-Content notes.txt | Select-String HELLO');
  assert.equal(searched.ok, true, JSON.stringify(searched));
  assert.match(searched.output, /hello from notes/);

  const first = await call('Get-ChildItem | Select-Object -First 1');
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.ok(first.output.trim().length > 0, 'Select-Object -First returns a line');

  const location = await call('Get-Location');
  assert.equal(location.ok, true, JSON.stringify(location));
  assert.equal(location.output.trim(), '/workspace');

  const unsupported = await call('Get-ChildItem -Filter *.txt');
  assert.equal(unsupported.ok, false, JSON.stringify(unsupported));
  assert.equal(unsupported.exitCode, null);
  assert.equal(unsupported.error.code, POWERSHELL_UNSUPPORTED);
  assert.match(unsupported.error.message, /-Filter/);
  assert.match(unsupported.error.message, /Nothing ran/);

  const where = await call('Get-ChildItem | Where-Object Name');
  assert.equal(where.ok, false, JSON.stringify(where));
  assert.equal(where.exitCode, null);
  assert.equal(where.error.code, POWERSHELL_UNSUPPORTED);
  assert.match(where.error.message, /Where-Object/);
  assert.match(where.error.message, /Nothing ran/);
});

test('own verify: the type-error eval fixture finds the staged TypeScript compiler inside the kernel sandbox', async t => {
  const backend = requireKernel(t);
  if (!backend) return;
  const task = codingEvalTask('type-error', 'roadmap');
  const workspace = tempDir(t, 'nostroma-kernel-type-error-');
  copyTaskFixture(task, workspace);
  const failed = await runProjectVerification({ workspace, changedFiles: [{ path: 'src/usage.js' }] });
  assert.equal(failed.ran, true, failed.output);
  assert.equal(failed.passed, false);
  assert.match(failed.output, /error TS2345/);
  const usage = readFileSync(join(workspace, 'src', 'usage.js'), 'utf8');
  writeFileSync(join(workspace, 'src', 'usage.js'), usage.replace("reportLine('2850')", 'reportLine(2850)'));
  const passed = await runProjectVerification({ workspace, changedFiles: [{ path: 'src/usage.js' }] });
  assert.equal(passed.ran, true, passed.output);
  assert.equal(passed.passed, true, passed.output);
  assert.equal(passed.exitCode, 0);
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

const UV_RUN_LOCK = `version = 1
revision = 5
requires-python = ">=3.11"

[[package]]
name = "colorama"
version = "0.4.6"
source = { registry = "https://pypi.org/simple" }
sdist = { url = "https://files.pythonhosted.org/packages/d8/53/6f443c9a4a8358a93a6792e2acffb9d9d5cb0a5cfd8802644b7b1c9a02e4/colorama-0.4.6.tar.gz", hash = "sha256:08695f5cb7ed6e0531a20572697297273c47b8cae5a63ffc6d6ed5c201be6e44", size = 27697, upload-time = "2022-10-25T02:36:22.414Z" }
wheels = [
    { url = "https://files.pythonhosted.org/packages/d1/d6/3965ed04c63042e047cb6a3e6ed1a63a35087b6a609aa3a15ed8ac56c221/colorama-0.4.6-py2.py3-none-any.whl", hash = "sha256:4f1d9991f5acc0ca119f9d443620b77f9d6b33703e51011c16baf57afb285fc6", size = 25335, upload-time = "2022-10-25T02:36:20.889Z" },
]

[[package]]
name = "iniconfig"
version = "2.3.1"
source = { registry = "https://pypi.org/simple" }
sdist = { url = "https://files.pythonhosted.org/packages/01/e1/2069291243c926a2ff1cd706c7f3eeb9b62144bf60f77c9fb9ff2fb26bd3/iniconfig-2.3.1.tar.gz", hash = "sha256:67f4b9c50da0dedf52af349e7749a80a9057a5031199791b906c3bb3ae878960", size = 21209, upload-time = "2026-10-06T22:48:36.959Z" }
wheels = [
    { url = "https://files.pythonhosted.org/packages/56/43/4ca9e49d27a1fcf6bece6f6aec0ea46bb9112489b93d4b688fb415457bdb/iniconfig-2.3.1-py3-none-any.whl", hash = "sha256:9121e2c1fdb355232495be3194c8dfe87ccc2d5dee45947b78e68f499790d7a7", size = 7552, upload-time = "2026-10-06T22:48:36.959Z" },
]

[[package]]
name = "packaging"
version = "26.4"
source = { registry = "https://pypi.org/simple" }
sdist = { url = "https://files.pythonhosted.org/packages/c3/75/ffb1dc0ed12352139fb4ca0e3fde4325a23e3d0f3f40efe89717bc4f557b/packaging-26.4.tar.gz", hash = "sha256:c4b671c41ddb9bf26e543c37723610d28fb6bf7affc4da17cf048d419d2c062a", size = 355877, upload-time = "2026-11-23T21:44:11.152Z" }
wheels = [
    { url = "https://files.pythonhosted.org/packages/ba/7b/5504f91c9c2733f693d7759e50ede5d27119d4da7e5836c46d3b5ff81d56/packaging-26.4-py3-none-any.whl", hash = "sha256:81383611a09c1bc0b08b76e0fd5829d7c6824c65b27a6aee339da133f4233ea2", size = 140049, upload-time = "2026-11-23T21:44:09.531Z" },
]

[[package]]
name = "pluggy"
version = "1.7.0"
source = { registry = "https://pypi.org/simple" }
sdist = { url = "https://files.pythonhosted.org/packages/bf/db/7fc19e6f2dc92a966727031389fc2e08b558f0f25eb7403c1119ad4713cd/pluggy-1.7.0.tar.gz", hash = "sha256:d1eaa46ebb595891b860ab086b4d09c8588af65ebd4361b8e8f4bb8920b90ba8", size = 123304, upload-time = "2026-10-15T09:50:58.343Z" }
wheels = [
    { url = "https://files.pythonhosted.org/packages/40/9e/2b38731e0fc536806f16490e1a12d7f0dc2a1235aa8cc07bcc75416a7daa/pluggy-1.7.0-py3-none-any.whl", hash = "sha256:7dd7b0d8832ba3cb632c306926ded123429211b83641b35dc5c41ad2d34f9bec", size = 27082, upload-time = "2026-10-15T09:50:56.808Z" },
]

[[package]]
name = "pygments"
version = "2.21.1"
source = { registry = "https://pypi.org/simple" }
sdist = { url = "https://files.pythonhosted.org/packages/79/ed/5d12f19e8ad5e6a2ba0e1e10cdb1de6ee77a266065dc893645412aeb82bc/pygments-2.21.1.tar.gz", hash = "sha256:53c6f74de0141a082ac434e208b3f467b4698804b75b40e5e1570f331b04243d", size = 5025033, upload-time = "2026-12-22T15:22:01.358Z" }
wheels = [
    { url = "https://files.pythonhosted.org/packages/1e/69/7571ad1e4f4bc84a53d917d18e4cf0b75c2c71b2ee5baeb44637a91c47f6/pygments-2.21.1-py3-none-any.whl", hash = "sha256:25abec17e464ad42ce80606a0f2f9d9097c59868e168ec41f28620c1d74f15e6", size = 1256096, upload-time = "2026-12-22T15:21:59.604Z" },
]

[[package]]
name = "pytest"
version = "9.2.0"
source = { registry = "https://pypi.org/simple" }
dependencies = [
    { name = "colorama", marker = "sys_platform == 'win32'" },
    { name = "iniconfig" },
    { name = "packaging" },
    { name = "pluggy" },
    { name = "pygments" },
]
sdist = { url = "https://files.pythonhosted.org/packages/79/42/bb4641652e58dedeac2ec51abc1f8cae4fee4ec63899a0999016229a0f2a/pytest-9.2.0.tar.gz", hash = "sha256:97c4f3b1f3c7414aa36465e09b8220f1d03627993bd51b1282e193753c80557b", size = 1797555, upload-time = "2026-10-27T21:30:20.728Z" }
wheels = [
    { url = "https://files.pythonhosted.org/packages/51/39/1f5d8c8877a0fa327db959c19341d4be61660de1ab6b7391f9eb805bcd67/pytest-9.2.0-py3-none-any.whl", hash = "sha256:07acdcf88ec174f907dc01af70bf52d49b014bbab03faeeade31c96b18c2e588", size = 411776, upload-time = "2026-10-27T21:30:19.131Z" },
]

[[package]]
name = "sandboxcheck"
version = "0.1.0"
source = { virtual = "." }
dependencies = [
    { name = "pytest" },
]

[package.metadata]
requires-dist = [{ name = "pytest", specifier = "==9.2.0" }]
`;
const runnerBoundarySource = (outside, realWorkspace, { withDep = false } = {}) => [
  'import os',
  'import socket',
  ...(withDep ? ['import sys', 'import nostroma_sandboxdep'] : []),
  '',
  `OUTSIDE = ${JSON.stringify(outside)}`,
  `REAL_WORKSPACE = ${JSON.stringify(realWorkspace)}`,
  '',
  'def test_sandbox_boundaries():',
  ...(withDep ? [
    '    assert nostroma_sandboxdep.VALUE == "project-venv-only"',
    '    assert sys.prefix != sys.base_prefix, "pytest must run inside the project virtualenv"',
    '    for path in (".venv/.env", ".venv/private.pem", ".venv/.ssh/id_rsa", "/toolchain/venv/.env", "/toolchain/venv/private.pem", "/toolchain/venv/.ssh/id_rsa"):',
    '        try:',
    '            with open(path, "r", encoding="utf-8") as handle:',
    '                leaked = handle.read()',
    '        except OSError:',
    '            pass',
    '        else:',
    '            assert "VENV_SECRET" not in leaked, "a venv secret was readable: " + path',
  ] : []),
  '    assert not os.path.exists(".env"), ".env must not exist in the sandbox"',
  '    try:',
  '        with open(OUTSIDE, "r", encoding="utf-8") as handle:',
  '            leaked = handle.read()',
  '    except OSError:',
  '        pass',
  '    else:',
  '        raise AssertionError("an outside file was readable: " + leaked)',
  '    try:',
  '        with open(REAL_WORKSPACE, "w", encoding="utf-8") as handle:',
  '            handle.write("x")',
  '    except OSError:',
  '        pass',
  '    else:',
  '        raise AssertionError("the real workspace was writable")',
  '    try:',
  '        with open("/toolchain/venv/pwned.txt", "w", encoding="utf-8") as handle:',
  '            handle.write("x")',
  '    except OSError:',
  '        pass',
  '    else:',
  '        raise AssertionError("the mounted project venv was writable")',
  '    try:',
  '        socket.create_connection(("1.1.1.1", 443), timeout=1)',
  '    except OSError:',
  '        pass',
  '    else:',
  '        raise AssertionError("network was reachable")',
  '    with open("runner-proof.txt", "w", encoding="utf-8") as handle:',
  '        handle.write("ok")',
  '    assert 2 + 2 == 4',
  '',
].join('\n');
const runnerFailureSource = (marker, withDep = false) => [
  ...(withDep ? ['import nostroma_sandboxdep', ''] : []),
  'def test_fails():',
  '    print("' + marker + '")',
  ...(withDep ? ['    assert nostroma_sandboxdep.VALUE == "project-venv-only"'] : []),
  '    assert 1 == 2',
  '',
].join('\n');
const depWheelBuilder = [
  'import base64, hashlib, sys, zipfile',
  'files = {',
  '    "nostroma_sandboxdep/__init__.py": "VALUE = \\"project-venv-only\\"\\n",',
  '    "nostroma_sandboxdep-1.0.dist-info/METADATA": "Metadata-Version: 2.1\\nName: nostroma-sandboxdep\\nVersion: 1.0\\n\\n",',
  '    "nostroma_sandboxdep-1.0.dist-info/WHEEL": "Wheel-Version: 1.0\\nGenerator: sandbox-test\\nRoot-Is-Purelib: true\\nTag: py3-none-any\\n",',
  '}',
  'rows = []',
  'with zipfile.ZipFile(sys.argv[1], "w", zipfile.ZIP_DEFLATED) as wheel:',
  '    for name, text in files.items():',
  '        data = text.encode()',
  '        wheel.writestr(name, data)',
  '        digest = base64.urlsafe_b64encode(hashlib.sha256(data).digest()).rstrip(b"=").decode()',
  '        rows.append(name + ",sha256=" + digest + "," + str(len(data)))',
  '    rows.append("nostroma_sandboxdep-1.0.dist-info/RECORD,,")',
  '    wheel.writestr("nostroma_sandboxdep-1.0.dist-info/RECORD", "\\n".join(rows) + "\\n")',
  '',
].join('\n');
const runLinuxBackend = (args, label) => {
  const result = backendRun(args);
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${label} failed (${result.status}): ${result.stdout ?? ''}${result.stderr ?? ''}`);
  return result;
};
const createProjectVenv = (t, workspace, base) => {
  mkdirSync(workspace, { recursive: true });
  t.after(() => { try { backendRun(['rm', '-rf', sandboxHostPath(base)]); } catch { /* best effort */ } });
  const venvHost = join(workspace, '.venv');
  const venvLinux = sandboxHostPath(venvHost);
  runLinuxBackend(['python3', '-m', 'venv', '--system-site-packages', venvLinux], 'project venv creation');
  const builder = join(base, 'build_dep_wheel.py');
  const wheel = join(base, 'nostroma_sandboxdep-1.0-py3-none-any.whl');
  writeFileSync(builder, depWheelBuilder);
  runLinuxBackend(['python3', sandboxHostPath(builder), sandboxHostPath(wheel)], 'project dependency wheel');
  runLinuxBackend([
    `${venvLinux}/bin/python`, '-m', 'pip', 'install', '--disable-pip-version-check', '--no-index', '--no-deps', sandboxHostPath(wheel),
  ], 'project dependency install');
  writeFileSync(join(venvHost, '.env'), 'VENV_SECRET=do-not-leak\n');
  writeFileSync(join(venvHost, 'private.pem'), '-----BEGIN PRIVATE KEY-----\nVENV_SECRET\n');
  mkdirSync(join(venvHost, '.ssh'), { recursive: true });
  writeFileSync(join(venvHost, '.ssh', 'id_rsa'), 'VENV_SECRET\n');
  writeFileSync(join(venvHost, 'bin', 'pytest'), `#!${venvLinux}/bin/python\nimport sys\nfrom pytest import console_main\nsys.exit(console_main())\n`);
  runLinuxBackend(['chmod', '+x', `${venvLinux}/bin/pytest`], 'project pytest script');
  const prunePip = [
    'import pathlib, shutil, sys',
    'venv = pathlib.Path(sys.argv[1])',
    'for site in (venv / "lib").glob("python*/site-packages"):',
    '    for pattern in ("pip*", "setuptools*", "_distutils_hack*", "distutils-precedence.pth"):',
    '        for path in site.glob(pattern):',
    '            if path.is_dir() and not path.is_symlink(): shutil.rmtree(path, ignore_errors=True)',
    '            else: path.unlink(missing_ok=True)',
    'for path in (venv / "bin").glob("pip*"):',
    '    path.unlink(missing_ok=True)',
  ].join('\n');
  runLinuxBackend(['python3', '-c', prunePip, venvLinux], 'project venv cleanup');
};
const pythonRunnerTest = async (t, { name, toolchain, command, files, withVenv = false }) => {
  const backend = requireKernel(t);
  if (!backend) return;
  if (!toolchain.ok) {
    t.skip(`no Linux ${name} toolchain for the kernel sandbox: ${toolchain.reason}`);
    return;
  }
  if (withVenv) {
    const ensure = backendRun(['python3', '-c', 'import ensurepip']);
    if (ensure.error || ensure.status !== 0) {
      t.skip('python3-venv with ensurepip is not available in the Linux backend');
      return;
    }
  }
  const base = tempDir(t);
  const workspace = join(base, `${name}-project`);
  const outside = join(base, `outside-${name}.txt`);
  writeFileSync(outside, `OUTSIDE_${name.toUpperCase()}_SECRET=1\n`);
  if (withVenv) {
    createProjectVenv(t, workspace, base);
    const systemImport = backendRun(['python3', '-c', 'import nostroma_sandboxdep']);
    assert.notEqual(systemImport.status, 0, 'the project dependency exists only in the project venv');
  }
  writeFiles(workspace, {
    '.env': `API_TOKEN=secret-${name}-sandbox\n`,
    ...files,
    'tests/test_sandbox.py': runnerBoundarySource(sandboxHostPath(outside), sandboxHostPath(join(workspace, 'pwned.txt')), { withDep: withVenv }),
  });
  const result = runSandboxedSync(workspace, command, { timeoutMs: 180_000 });
  assert.equal(result.ok, true, `${command} should pass in the kernel sandbox: ${result.output}`);
  assert.equal(result.exitCode, 0);
  assert.match(result.output, /1 passed/);
  assert.equal(existsSync(join(workspace, 'pwned.txt')), false, 'the real workspace is not written');
  assert.equal(existsSync(join(workspace, 'runner-proof.txt')), false, 'test output stays in the mirror');
  if (withVenv) {
    assert.equal(existsSync(join(workspace, '.venv', 'pyvenv.cfg')), true, 'the project venv remains in the workspace');
    assert.equal(existsSync(join(workspace, '.venv', 'pwned.txt')), false, 'the mounted project venv stays read-only');
    assert.equal(existsSync(join(workspace, '.venv', 'runner-proof.txt')), false, 'test output does not touch the project venv');
    assert.match(readFileSync(join(workspace, '.venv', '.env'), 'utf8'), /VENV_SECRET/, 'the host project venv keeps its secret files');
  } else {
    assert.equal(existsSync(join(workspace, '.venv')), false, 'virtualenv stays in the mirror or /tmp');
  }
  assert.equal(result.output.includes(`secret-${name}-sandbox`) || result.output.includes(`OUTSIDE_${name.toUpperCase()}_SECRET`), false);

  const failing = join(base, `${name}-failing`);
  if (withVenv) createProjectVenv(t, failing, base);
  writeFiles(failing, {
    ...files,
    'tests/test_sandbox.py': runnerFailureSource(`${name}-sandbox-fail`, withVenv),
  });
  const failed = runSandboxedSync(failing, command, { timeoutMs: 180_000 });
  assert.equal(failed.ok, false);
  assert.equal(failed.exitCode, 1, `${command} exits 1 when a test fails`);
  assert.match(failed.output, new RegExp(`${name}-sandbox-fail`));

  const registry = makeShellRegistry({ env: process.env });
  const shellResult = await runShellTool(registry, { command }, { workspace: failing, sessionId: `${name}-shell` });
  assert.equal(shellResult.exitCode, 1, `the shell tool runs canonical ${command} in the kernel sandbox`);
};

test('kernel sandbox: uv run pytest runs in the kernel sandbox when a Linux uv toolchain exists', async t => {
  const backend = requireKernel(t);
  if (!backend) return;
  const uv = kernelUvToolchain();
  if (!uv.ok || !uv.cache) {
    t.skip(`no Linux uv toolchain with a uv cache for the kernel sandbox: ${uv.reason ?? 'no uv cache'}`);
    return;
  }
  await pythonRunnerTest(t, {
    name: 'uv',
    toolchain: uv,
    command: 'uv run pytest',
    files: {
      'pyproject.toml': '[project]\nname = "sandboxcheck"\nversion = "0.1.0"\nrequires-python = ">=3.11"\ndependencies = ["pytest==9.2.0"]\n\n[tool.pytest.ini_options]\ntestpaths = ["tests"]\n',
      'uv.lock': UV_RUN_LOCK,
    },
  });
});

test('kernel sandbox: poetry run pytest runs a project venv dependency offline when a Linux poetry toolchain exists', async t => {
  const backend = requireKernel(t);
  if (!backend) return;
  await pythonRunnerTest(t, {
    name: 'poetry',
    toolchain: kernelPoetryToolchain(),
    command: 'poetry run pytest',
    withVenv: true,
    files: {
      'pyproject.toml': '[tool.poetry]\nname = "sandboxcheck"\nversion = "0.1.0"\ndescription = "sandbox check"\nauthors = ["Sandbox <sandbox@example.com>"]\n\n[tool.poetry.dependencies]\npython = ">=3.11"\nnostroma-sandboxdep = "1.0"\n\n[tool.pytest.ini_options]\ntestpaths = ["tests"]\n',
    },
  });
});

test('kernel sandbox: pipenv run pytest runs a project venv dependency offline when a Linux pipenv toolchain exists', async t => {
  const backend = requireKernel(t);
  if (!backend) return;
  await pythonRunnerTest(t, {
    name: 'pipenv',
    toolchain: kernelPipenvToolchain(),
    command: 'pipenv run pytest',
    withVenv: true,
    files: {
      'Pipfile': '[[source]]\nurl = "https://pypi.org/simple"\nverify_ssl = true\nname = "pypi"\n[packages]\nnostroma-sandboxdep = "==1.0"\n[dev-packages]\n',
    },
  });
});

test('own shell: unsupported ecosystems fail closed with sandbox_unsupported and nothing runs', async t => {
  const workspace = tempDir(t);
  const platform = process.platform;
  const toolName = platform === 'win32' ? 'pwsh' : 'bash';
  const registry = createOwnTools({
    definitions: createShellTools({ platform }),
    tools: () => ({ off: new Set() }),
  });
  const result = JSON.parse(await registry.runTool(toolName, { command: 'uv run python -c "print(1)"' }, { workspace, sessionId: 'unsupported-ecosystem' }));
  assert.equal(result.ok, false);
  assert.equal(result.error.code, SANDBOX_UNSUPPORTED);
  assert.equal(result.exitCode, null);
  assert.equal(result.output, '');
});
