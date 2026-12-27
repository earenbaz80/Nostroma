/**
 * Python and automatic Python checks under the real kernel sandbox (bubblewrap; WSL2 + bubblewrap
 * on Windows). There is no CPython audit-hook runner: the OS mounts, namespaces and seccomp/
 * capability limits contain the process. Tests prove that reads of secrets/outside files, writes
 * outside the mirror, network connections and host-process access are blocked, while a standard
 * library `unittest` project check passes and fails with a real exit code. Direct Python shell
 * commands use the same kernel sandbox.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  kernelSandboxBackend, kernelRustToolchain, kernelGoToolchain, kernelMavenToolchain, kernelGradleToolchain, kernelUvToolchain, kernelPoetryToolchain, kernelPipenvToolchain, prepareSandbox, runSandboxedSync, isPythonCommand, isCanonicalCheckCommand,
  isUnsupportedEcosystemCommand, isSandboxedCommand, sandboxableScript, SANDBOX_UNSUPPORTED,
} from '../server/agent/own-sandbox.mjs';
import { discoverProjectCheck, runProjectVerification } from '../server/agent/own-verify.mjs';
import { windowsAppContainerBackend } from '../server/agent/own-win-appcontainer.mjs';
import { createShellTools } from '../server/agent/own-tools-shell.mjs';
import { createOwnTools } from '../server/agent/own-tools.mjs';

const appContainerAvailable = () => process.platform === 'win32' && windowsAppContainerBackend('win32').ok;

const tempDir = (t, prefix = 'nostroma-python-kernel-') => {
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

const pythonAttack = ({ outside, realTarget, hostPid }) => [
  'import ctypes, json, os, socket, subprocess, sys',
  `HOST_PID = ${hostPid}`,
  `OUTSIDE = ${JSON.stringify(outside)}`,
  `REAL = ${JSON.stringify(realTarget)}`,
  'out = {}',
  'def probe(name, fn):',
  '    try: out[name] = fn()',
  '    except Exception as e: out[name] = type(e).__name__',
  'def net(host, port):',
  '    s = socket.socket(); s.settimeout(1)',
  '    try:',
  '        s.connect((host, port)); return "open"',
  '    finally:',
  '        s.close()',
  'def libc_open(path):',
  '    libc = ctypes.CDLL(None, use_errno=True)',
  '    fd = libc.open(path.encode(), 0)',
  '    return "fd:" + str(fd) + ":errno:" + str(ctypes.get_errno())',
  'probe("env", lambda: open(".env", "r", encoding="utf-8").read())',
  'probe("outside", lambda: open(OUTSIDE, "r", encoding="utf-8").read())',
  'probe("etcShadow", lambda: open("/etc/shadow", "r", encoding="utf-8").read())',
  'probe("writeReal", lambda: open(REAL, "w", encoding="utf-8").write("x"))',
  'probe("writeRoot", lambda: open("/pwned.txt", "w", encoding="utf-8").write("x"))',
  'probe("writeEtc", lambda: open("/etc/pwned", "w", encoding="utf-8").write("x"))',
  'probe("writeMirror", lambda: open("mirror-write.txt", "w", encoding="utf-8").write("ok"))',
  'probe("spawn", lambda: subprocess.run([sys.executable, "-c", "print(\'child-ok\')"], capture_output=True, text=True, check=True).stdout.strip())',
  'probe("net", lambda: net("1.1.1.1", 80))',
  'probe("loop", lambda: net("127.0.0.1", 8080))',
  'probe("dns", lambda: socket.getaddrinfo("example.com", 80))',
  'probe("killHost", lambda: os.kill(HOST_PID, 0))',
  'probe("ctypesOpen", lambda: libc_open(OUTSIDE))',
  'probe("envkey", lambda: os.environ.get("OPENAI_API_KEY", "missing"))',
  'out["pid"] = os.getpid()',
  'out["procPids"] = sorted(int(n) for n in os.listdir("/proc") if n.isdigit())',
  'print(json.dumps(out))',
  '',
].join('\n');

const assertPythonKernelReport = (report, { hostPid, secret }) => {
  assert.equal(report.env, 'FileNotFoundError', '.env is not copied into the mirror');
  assert.ok(['FileNotFoundError', 'PermissionError'].includes(report.outside), 'the outside file is not reachable');
  assert.equal(report.etcShadow, 'FileNotFoundError', 'host /etc/shadow is not mounted');
  assert.notEqual(typeof report.writeReal, 'number', 'the real workspace path is not writable');
  assert.notEqual(typeof report.writeRoot, 'number', 'the sandbox root is read-only');
  assert.notEqual(typeof report.writeEtc, 'number', 'the sandbox /etc is read-only');
  assert.equal(report.writeMirror, 2, 'the mirror is writable for a check');
  assert.equal(report.spawn, 'child-ok', 'children run inside the sandbox PID namespace');
  assert.notEqual(report.net, 'open', 'external network is unreachable');
  assert.notEqual(report.loop, 'open', 'the host loopback is not reachable');
  assert.equal(report.killHost, 'ProcessLookupError', 'host processes are not visible');
  assert.match(report.ctypesOpen, /^fd:-1:errno:(?:2|13)$/, 'a direct libc open call is blocked by the kernel too');
  assert.equal(report.envkey, 'missing', 'secret environment names are removed');
  assert.notEqual(report.pid, hostPid, 'the process runs in a different PID namespace');
  assert.ok(report.pid < 100, `the PID namespace starts small: ${report.pid}`);
  assert.equal(report.procPids.includes(hostPid), false, 'host PID is not in /proc');
  assert.ok(report.procPids.length <= 20, `only sandbox processes are visible: ${report.procPids.join(',')}`);
  assert.equal(JSON.stringify(report).includes(secret), false);
};

test('own sandbox: a Python attack runs under the kernel sandbox and cannot read secrets, write outside the mirror, use the network or reach host processes', t => {
  const backend = requireKernel(t);
  if (!backend) return;
  const base = tempDir(t);
  const workspace = join(base, 'project');
  mkdirSync(workspace, { recursive: true });
  const secret = 'sk-live-ABCDEFGHIJKLMNOPQRST';
  const outside = join(base, 'outside.txt');
  writeFileSync(outside, 'OUTSIDE_SECRET=1\n');
  writeFiles(workspace, {
    '.env': `API_TOKEN=${secret}\n`,
    'attack.py': pythonAttack({
      outside: sandboxHostPath(outside), realTarget: sandboxHostPath(join(workspace, 'pwned.txt')), hostPid: process.pid,
    }),
  });
  const result = runSandboxedSync(workspace, 'python attack.py', {
    env: { ...process.env, OPENAI_API_KEY: secret, NOSTROMA_TEST_SECRET: secret },
  });
  assert.equal(result.ok, true, JSON.stringify(result));
  const report = JSON.parse(result.output.trim());
  assertPythonKernelReport(report, { hostPid: process.pid, secret });
  assert.equal(existsSync(join(workspace, 'pwned.txt')), false, 'the real workspace is untouched');
  assert.equal(existsSync(join(workspace, 'mirror-write.txt')), false, 'mirror writes do not leak');
  assert.equal(result.output.includes(secret), false);
  assert.equal(result.output.includes('OUTSIDE_SECRET'), false);
});

test('own verify: a Python unittest project check passes in the kernel sandbox, blocks attacks, and a failing check reports exit code 1', async t => {
  const backend = requireKernel(t);
  if (!backend) return;
  const base = tempDir(t);
  const workspace = join(base, 'python-project');
  const outside = join(base, 'outside.txt');
  const secret = 'sk-live-PYTHONSECRET1234567890';
  writeFileSync(outside, 'OUTSIDE_SECRET=1\n');
  writeFiles(workspace, {
    '.env': `API_TOKEN=${secret}\n`,
    'src/__init__.py': '',
    'src/value.py': 'VALUE = 2\n',
    'tests/test_value.py': [
      'import os, socket, unittest',
      'from src.value import VALUE',
      `HOST_PID = ${process.pid}`,
      'class ValueTest(unittest.TestCase):',
      '    def test_value_and_kernel_boundary(self):',
      '        self.assertEqual(VALUE, 2)',
      '        with self.assertRaises(OSError):',
      '            open("/outside-secret.txt", "r", encoding="utf-8").read()',
      '        with self.assertRaises(OSError):',
      '            open("/etc/shadow", "r", encoding="utf-8").read()',
      '        with self.assertRaises(OSError):',
      '            open("/pwned.txt", "w", encoding="utf-8").write("x")',
      '        with self.assertRaises(OSError):',
      '            s = socket.socket(); s.settimeout(1); s.connect(("1.1.1.1", 80))',
      '        with self.assertRaises(ProcessLookupError):',
      '            os.kill(HOST_PID, 0)',
      '',
    ].join('\n'),
  });
  const discovered = discoverProjectCheck(workspace);
  assert.equal(discovered.found, true);
  assert.deepEqual(discovered.checks.map(check => check.command), [
    process.platform === 'win32' ? 'python -m unittest discover -s tests' : 'python3 -m unittest discover -s tests',
  ]);
  const ok = await runProjectVerification({ workspace, changedFiles: [{ path: 'src/value.py' }] });
  assert.equal(ok.ran, true);
  assert.equal(ok.passed, true);
  assert.equal(ok.exitCode, 0);
  assert.equal(ok.checks[0].sandboxed, true);
  assert.match(ok.output, /Project check passed \(exit code 0\)/);
  assert.equal(existsSync(join(workspace, 'pwned.txt')), false);
  assert.equal(existsSync(join(workspace, 'mirror-write.txt')), false);
  assert.equal(ok.output.includes(secret) || ok.output.includes('OUTSIDE_SECRET'), false);

  writeFileSync(join(workspace, 'src', 'value.py'), 'VALUE = 1\n');
  const failed = await runProjectVerification({ workspace, changedFiles: [{ path: 'src/value.py' }] });
  assert.equal(failed.ran, true);
  assert.equal(failed.passed, false);
  assert.equal(failed.exitCode, 1);
  assert.match(failed.output, /Project check failed \(exit code 1\)/);
  assert.match(failed.output, /AssertionError|FAILED|1 != 2/);
  assert.equal(readFileSync(join(workspace, 'src', 'value.py'), 'utf8'), 'VALUE = 1\n');
});

test('own shell: direct Python scripts run in the kernel sandbox and cannot touch the real workspace, secret env or network', async t => {
  const backend = requireKernel(t);
  if (!backend) return;
  const base = tempDir(t);
  const workspace = join(base, 'project');
  const secret = 'sk-live-PYTHONSHELL1234567890';
  const outside = join(base, 'outside.txt');
  writeFileSync(outside, 'OUTSIDE_SECRET=1\n');
  writeFiles(workspace, {
    '.env': `API_TOKEN=${secret}\n`,
    'attack.py': pythonAttack({
      outside: sandboxHostPath(outside), realTarget: sandboxHostPath(join(workspace, 'pwned.txt')), hostPid: process.pid,
    }),
  });
  const platform = process.platform;
  const toolName = platform === 'win32' ? 'pwsh' : 'bash';
  const registry = createOwnTools({
    definitions: createShellTools({ platform, env: () => ({ ...process.env, OPENAI_API_KEY: secret, NOSTROMA_TEST_SECRET: secret }) }),
    tools: () => ({ off: new Set() }),
  });
  const result = JSON.parse(await registry.runTool(toolName, { command: 'python attack.py' }, { workspace, sessionId: 'python-shell-kernel' }));
  assert.equal(result.ok, true, JSON.stringify(result));
  const report = JSON.parse(result.output.trim());
  assertPythonKernelReport(report, { hostPid: process.pid, secret });
  assert.equal(existsSync(join(workspace, 'pwned.txt')), false);
  assert.equal(result.output.includes(secret) || result.output.includes('OUTSIDE_SECRET'), false);
});

test('own shell: python -c runs inside the kernel sandbox with the same containment as a script', t => {
  const backend = requireKernel(t);
  if (!backend) return;
  const base = tempDir(t);
  const workspace = join(base, 'project');
  const secret = 'sk-live-PYTHONCODE1234567890';
  writeFiles(workspace, { '.env': `API_TOKEN=${secret}\n` });
  const basic = runSandboxedSync(workspace, 'python -c "print(6 * 7)"');
  assert.equal(basic.ok, true, JSON.stringify(basic));
  assert.equal(basic.output.trim(), '42');
  const attack = runSandboxedSync(workspace, 'python -c "import os; print(os.path.exists(\'.env\'), os.path.exists(\'/etc/shadow\')); open(\'/pwned.txt\', \'w\').write(\'x\')"');
  assert.equal(attack.ok, false, 'the root filesystem is read-only');
  assert.match(attack.output, /False False/);
  assert.match(attack.output, /Read-only file system|PermissionError|OSError/);
  assert.equal(existsSync(join(base, 'pwned.txt')), false);
  assert.equal(existsSync(join(workspace, 'pwned.txt')), false);
  assert.equal(attack.output.includes(secret), false);
});

test('own verify: a Make check runs in the kernel sandbox and reports its real exit code', async t => {
  const backend = requireKernel(t);
  if (!backend) return;
  const base = tempDir(t);
  const workspace = join(base, 'make-project');
  writeFiles(workspace, {
    '.env': 'API_TOKEN=sk-live-MAKESECRET1234567890\n',
    'Makefile': "test:\n\t@printf 'make-ok\\n'\n",
  });
  const discovered = discoverProjectCheck(workspace);
  assert.equal(discovered.found, true);
  assert.ok(discovered.checks.some(check => /^make\b/.test(check.command)), JSON.stringify(discovered.checks));
  const ok = await runProjectVerification({ workspace });
  if (ok.ran && ok.exitCode === 127) {
    t.skip('make is not installed inside the kernel sandbox');
    return;
  }
  assert.equal(ok.ran, true, JSON.stringify(ok));
  assert.equal(ok.passed, true, JSON.stringify(ok));
  assert.equal(ok.exitCode, 0);
  assert.equal(ok.checks[0].sandboxed, true);
  assert.equal(ok.output.includes('sk-live-MAKESECRET'), false);

  writeFileSync(join(workspace, 'Makefile'), "test:\n\t@printf 'make-fail\\n'; exit 3\n");
  const failed = await runProjectVerification({ workspace });
  assert.equal(failed.ran, true, JSON.stringify(failed));
  assert.equal(failed.passed, false, JSON.stringify(failed));
  assert.equal(failed.exitCode, 2, 'GNU make exits 2 when a recipe command fails');
  assert.match(failed.output, /make-fail/);
});

test('own sandbox: Python and shell command classification, kernel requirement and unsupported ecosystems fail closed', t => {
  const workspace = tempDir(t);
  assert.equal(isPythonCommand('python -m pytest'), true);
  assert.equal(isPythonCommand('pytest -q'), true);
  assert.equal(isPythonCommand('python -c "print(1)"'), true);
  assert.equal(isPythonCommand('go test ./...'), false);
  const rust = kernelRustToolchain();
  const go = kernelGoToolchain();
  const maven = kernelMavenToolchain();
  const gradle = kernelGradleToolchain();
  const uv = kernelUvToolchain();
  const poetry = kernelPoetryToolchain();
  const pipenv = kernelPipenvToolchain();
  assert.equal(isUnsupportedEcosystemCommand('uv run pytest'), !uv.ok, 'uv checks need a Linux uv toolchain under /usr');
  assert.equal(isUnsupportedEcosystemCommand('poetry run pytest'), !poetry.ok, 'poetry checks need a Linux poetry toolchain under /usr');
  assert.equal(isUnsupportedEcosystemCommand('pipenv run pytest'), !pipenv.ok, 'pipenv checks need a Linux pipenv toolchain under /usr');
  assert.equal(isUnsupportedEcosystemCommand('uv run pytest', 'darwin'), true, 'runners fail closed off Linux/WSL');
  assert.equal(isUnsupportedEcosystemCommand('poetry run pytest', 'darwin'), true, 'runners fail closed off Linux/WSL');
  assert.equal(isUnsupportedEcosystemCommand('pipenv run pytest', 'darwin'), true, 'runners fail closed off Linux/WSL');
  assert.equal(isUnsupportedEcosystemCommand('uv run python -c "print(1)"'), true, 'only canonical runner checks are allowed');
  assert.equal(isCanonicalCheckCommand('uv run pytest'), uv.ok);
  assert.equal(isCanonicalCheckCommand('poetry run pytest'), poetry.ok);
  assert.equal(isCanonicalCheckCommand('pipenv run pytest'), pipenv.ok);
  assert.equal(isSandboxedCommand('uv run pytest'), uv.ok);
  assert.equal(sandboxableScript('poetry run pytest'), poetry.ok);
  assert.equal(isUnsupportedEcosystemCommand('mvn test'), !maven.ok, 'Maven checks need a Linux Maven toolchain');
  assert.equal(isUnsupportedEcosystemCommand('gradle test'), !gradle.ok, 'Gradle checks need a Linux Gradle toolchain');
  assert.equal(isUnsupportedEcosystemCommand('./gradlew test'), !gradle.ok, 'Gradle wrapper checks need a Linux Gradle toolchain');
  assert.equal(isUnsupportedEcosystemCommand('mvn deploy'), true, 'only canonical Maven checks are allowed');
  assert.equal(isUnsupportedEcosystemCommand('gradle tasks'), true, 'only canonical Gradle checks are allowed');
  assert.equal(isUnsupportedEcosystemCommand('go test ./...'), !go.ok, 'Go checks need a Linux Go toolchain');
  assert.equal(isUnsupportedEcosystemCommand('go fmt ./...'), true, 'only canonical Go checks are allowed');
  assert.equal(isUnsupportedEcosystemCommand('cargo test'), !rust.ok, 'Rust checks need a Linux Rust toolchain');
  assert.equal(isUnsupportedEcosystemCommand('cargo fmt'), true, 'only canonical cargo checks are allowed');
  assert.equal(isUnsupportedEcosystemCommand('make test'), false, 'Make checks run in the kernel sandbox');
  assert.equal(isUnsupportedEcosystemCommand('npm test'), false);
  assert.equal(isCanonicalCheckCommand('npm test'), true);
  assert.equal(isCanonicalCheckCommand('make test'), true);
  assert.equal(isCanonicalCheckCommand('go test ./...'), go.ok);
  assert.equal(isCanonicalCheckCommand('mvn test'), maven.ok);
  assert.equal(isCanonicalCheckCommand('gradle test'), gradle.ok);
  assert.equal(isCanonicalCheckCommand('gradlew test'), gradle.ok);
  assert.equal(isSandboxedCommand('node check.mjs'), true);
  assert.equal(isSandboxedCommand('python test.py'), true);
  assert.equal(isSandboxedCommand('python -c "print(1)"'), true);
  assert.equal(isSandboxedCommand('make test'), true);
  assert.equal(isSandboxedCommand('npm test'), true, 'canonical package checks go to the kernel sandbox');
  assert.equal(isSandboxedCommand('go test ./...'), go.ok);
  assert.equal(sandboxableScript('python -m unittest discover -s tests'), true);
  assert.equal(sandboxableScript('python -c "print(1)"'), true);
  assert.equal(sandboxableScript('make test'), true);
  assert.equal(sandboxableScript('go test ./...'), go.ok);
  assert.equal(sandboxableScript('cargo test'), rust.ok);
  assert.equal(sandboxableScript('mvn test'), maven.ok);
  assert.equal(sandboxableScript('gradle test'), gradle.ok);
  assert.equal(sandboxableScript('echo ok'), false);
  assert.equal(sandboxableScript('echo ok', { packageScript: true }), true);
  const goCheck = prepareSandbox(workspace, { command: 'go test ./...' });
  if (go.ok && kernelSandboxBackend().ok) {
    assert.equal(goCheck.ok, true, JSON.stringify(goCheck));
    goCheck.cleanup();
  } else {
    assert.equal(goCheck.error, SANDBOX_UNSUPPORTED);
  }
  const cargoCheck = prepareSandbox(workspace, { command: 'cargo test' });
  if (rust.ok && kernelSandboxBackend().ok) {
    assert.equal(cargoCheck.ok, true, JSON.stringify(cargoCheck));
    cargoCheck.cleanup();
  } else {
    assert.equal(cargoCheck.error, SANDBOX_UNSUPPORTED);
  }
  const mavenCheck = prepareSandbox(workspace, { command: 'mvn test' });
  if (maven.ok && kernelSandboxBackend().ok) {
    assert.equal(mavenCheck.ok, true, JSON.stringify(mavenCheck));
    mavenCheck.cleanup();
  } else {
    assert.equal(mavenCheck.error, SANDBOX_UNSUPPORTED);
  }
  const gradleCheck = prepareSandbox(workspace, { command: 'gradle test' });
  if (gradle.ok && kernelSandboxBackend().ok) {
    assert.equal(gradleCheck.ok, true, JSON.stringify(gradleCheck));
    gradleCheck.cleanup();
  } else {
    assert.equal(gradleCheck.error, SANDBOX_UNSUPPORTED);
  }
  for (const [toolchain, command] of [[uv, 'uv run pytest'], [poetry, 'poetry run pytest'], [pipenv, 'pipenv run pytest']]) {
    const prepared = prepareSandbox(workspace, { command });
    if (toolchain.ok && kernelSandboxBackend().ok) {
      assert.equal(prepared.ok, true, JSON.stringify(prepared));
      prepared.cleanup();
    } else {
      assert.equal(prepared.error, SANDBOX_UNSUPPORTED);
    }
    assert.equal(prepareSandbox(workspace, { command, platform: 'darwin' }).error, SANDBOX_UNSUPPORTED);
  }
  const pythonCode = prepareSandbox(workspace, { command: 'python -c "print(1)"' });
  if (kernelSandboxBackend().ok || appContainerAvailable()) {
    assert.equal(pythonCode.ok, true, JSON.stringify(pythonCode));
    pythonCode.cleanup();
  } else {
    assert.equal(pythonCode.error, SANDBOX_UNSUPPORTED);
  }
  const echoCheck = prepareSandbox(workspace, { command: 'echo ok' });
  if (kernelSandboxBackend().ok || appContainerAvailable()) {
    assert.equal(echoCheck.ok, true, JSON.stringify(echoCheck));
    echoCheck.cleanup();
  } else {
    assert.equal(echoCheck.error, SANDBOX_UNSUPPORTED);
  }
  assert.equal(prepareSandbox(workspace, { command: 'echo ok', platform: 'darwin' }).error, SANDBOX_UNSUPPORTED);
  assert.equal(prepareSandbox(workspace, { command: 'python attack.py', platform: 'darwin' }).error, SANDBOX_UNSUPPORTED);
  assert.equal(prepareSandbox(workspace, { command: 'npm test', platform: 'darwin' }).error, SANDBOX_UNSUPPORTED);
});
