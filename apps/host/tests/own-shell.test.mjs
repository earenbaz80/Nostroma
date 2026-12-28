/**
 * P1.4: the foreground shell tool and the shared safe environment. Tests run the PowerShell and
 * POSIX branches when that shell is present; a branch without its shell skips with a loud reason.
 * They prove the working folder, exit code, environment scrubbing, output cap, and child-tree
 * cleanup on timeout and on Stop (the turn's abort signal).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createOwnTools } from '../server/agent/own-tools.mjs';
import { createShellTools, SHELL_OUTPUT_LIMIT } from '../server/agent/own-tools-shell.mjs';
import { agentEnvironment, shellEnvironment } from '../server/agent/safe-env.mjs';
import { agentEnvironment as harnessAgentEnvironment } from '../server/agent/harness-runtime.mjs';
import { simulateNodeNetworkGate } from './helpers/node-network-gate.mjs';

simulateNodeNetworkGate();

const tempWorkspace = t => {
  const dir = mkdtempSync(join(tmpdir(), 'nostroma-shell-'));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch { /* best effort */ } });
  return dir;
};
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const SPAWN_CHILD = [
  "console.log('PID=' + process.pid);",
  'setInterval(() => {}, 1000);',
].join('\n');
const PAUSE_READY = 'pause-ready.txt';
const pidAlive = pid => {
  try { process.kill(pid, 0); return true; } catch (e) { return e?.code === 'EPERM'; }
};

const bashWorks = () => {
  const probe = spawnSync('bash', ['-lc', 'exit 0'], { stdio: 'ignore', windowsHide: true });
  return !probe.error && probe.status === 0;
};
const powershellWorks = () => {
  if (process.platform !== 'win32') return false;
  const probe = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'exit 0'], { stdio: 'ignore', windowsHide: true });
  return !probe.error && probe.status === 0;
};

const variants = [
  {
    label: 'PowerShell', platform: 'win32', tool: 'pwsh',
    available: powershellWorks,
    cwdCommand: '(Get-Location).Path',
    envDumpCommand: 'Get-ChildItem Env: | ForEach-Object { $_.Name + "=" + $_.Value }',
    exitCommand: 'exit 7',
    floodCommand: 'node -e "process.stdout.write(\'x\'.repeat(80000))"',
    pauseCommand: "Write-Output ('PID=' + $PID); Set-Content -Path pause-ready.txt -Value $PID; Start-Sleep -Seconds 30",
  },
  {
    label: 'POSIX shell', platform: process.platform === 'win32' ? 'linux' : process.platform, tool: 'bash',
    available: () => bashWorks() || (process.platform !== 'win32' && existsSync('/bin/sh')),
    cwdCommand: process.platform === 'win32' ? 'cygpath -w "$PWD"' : 'command pwd',
    envDumpCommand: 'env',
    exitCommand: 'exit 7',
    floodCommand: "node -e 'process.stdout.write(\"x\".repeat(80000))'",
    pauseCommand: 'echo PID=$$; touch pause-ready.txt; sleep 30',
  },
];

test('safe-env: shell keeps only the clean allow-list and the Harness helper stays shared', () => {
  const base = {
    PATH: '/bin', HOME: '/h', SystemRoot: 'C:\\Windows', OPENAI_API_KEY: 'x', GITHUB_TOKEN: 'y',
    AWS_SECRET_ACCESS_KEY: 'z', NOSTROMA_SEARCH_KEY: 'k', NOSTROMA_CUSTOM: 'c',
  };
  const env = shellEnvironment(base, { EXTRA_OK: '1' });
  assert.equal(env.PATH, '/bin');
  assert.equal(env.HOME, '/h');
  assert.equal(env.SystemRoot, 'C:\\Windows');
  assert.equal(env.EXTRA_OK, '1');
  for (const name of ['OPENAI_API_KEY', 'GITHUB_TOKEN', 'AWS_SECRET_ACCESS_KEY', 'NOSTROMA_SEARCH_KEY', 'NOSTROMA_CUSTOM', 'DSH_TELEMETRY_DISABLED', 'DSH_PERMISSION_MODE', 'NODE_USE_SYSTEM_CA']) {
    assert.equal(name in env, false, name);
  }
  const agent = agentEnvironment(base, { DSH_HOME: '/h' });
  assert.equal(agent.DSH_TELEMETRY_DISABLED, '1');
  assert.equal(agent.DSH_PERMISSION_MODE, 'read-only');
  assert.equal(agent.NODE_USE_SYSTEM_CA, '1');
  assert.equal(agent.DSH_HOME, '/h');
  assert.equal('OPENAI_API_KEY' in agent, false);
  assert.equal(harnessAgentEnvironment, agentEnvironment, 'harness-runtime re-exports the shared helper');
});

test('shell tool: the name follows the platform and Settings can switch the shell group off', () => {
  const win = createShellTools({ platform: 'win32' })[0];
  const posix = createShellTools({ platform: 'linux' })[0];
  assert.equal(win.name, 'pwsh');
  assert.equal(win.group, 'shell');
  assert.equal(posix.name, 'bash');
  assert.equal(posix.group, 'shell');
  const registry = createOwnTools({ definitions: [win], tools: () => ({ off: new Set(['shell']) }) });
  assert.deepEqual(registry.openAiSchemas({}), []);
  registry.setTools(() => ({ off: new Set() }));
  assert.deepEqual(registry.openAiSchemas({}).map(schema => schema.function.name), ['pwsh']);
});

for (const variant of variants) {
  test(`shell tool (${variant.label}): working folder, clean environment, exit code and output cap`, async t => {
    if (!variant.available()) {
      t.skip(`${variant.label} is not available on this machine`);
      return;
    }
    const workspace = tempWorkspace(t);
    const secretEnv = { ...process.env, NOSTROMA_TEST_SECRET: 'do-not-leak-secret', OPENAI_API_KEY: 'sk-do-not-leak' };
    const registry = createOwnTools({ definitions: createShellTools({ platform: variant.platform, env: () => secretEnv }), tools: () => ({ off: new Set() }) });
    const call = async (args, extra = {}) => JSON.parse(await registry.runTool(variant.tool, args, { workspace, sessionId: 's', ...extra }));

    const cwd = await call({ command: variant.cwdCommand });
    assert.equal(cwd.ok, true, JSON.stringify(cwd));
    assert.equal(cwd.exitCode, 0);
    assert.equal(realpathSync.native(resolve(cwd.output.trim())).toLowerCase(), realpathSync.native(workspace).toLowerCase());

    const envDump = await call({ command: variant.envDumpCommand });
    assert.equal(envDump.ok, true);
    assert.equal(envDump.output.includes('do-not-leak-secret'), false);
    assert.equal(envDump.output.includes('NOSTROMA_TEST_SECRET'), false);
    assert.equal(envDump.output.includes('OPENAI_API_KEY'), false);
    assert.match(envDump.output, /(^|\n)PATH=/i);

    const failed = await call({ command: variant.exitCommand });
    assert.equal(failed.ok, false);
    assert.equal(failed.exitCode, 7);
    assert.equal(failed.timedOut, false);

    const flooded = await call({ command: variant.floodCommand });
    assert.equal(flooded.ok, true);
    assert.equal(flooded.truncated, true);
    assert.ok(flooded.output.length <= SHELL_OUTPUT_LIMIT);
    assert.ok(flooded.output.endsWith('[output truncated]'));
    assert.ok(flooded.output.startsWith('xxxx'));

    const noFolder = await call({ command: variant.cwdCommand }, { workspace: '' });
    assert.equal(noFolder.ok, false);
    assert.equal(noFolder.error.code, 'no_workspace');
    const empty = await call({ command: '   ' });
    assert.equal(empty.ok, false);
    assert.equal(empty.error.code, 'invalid_arguments');
  });

  test(`shell tool (${variant.label}): timeout and abort kill the child tree`, async t => {
    if (!variant.available()) {
      t.skip(`${variant.label} is not available on this machine`);
      return;
    }
    const workspace = tempWorkspace(t);
    writeFileSync(join(workspace, 'spawn-child.cjs'), SPAWN_CHILD);
    const registry = createOwnTools({ definitions: createShellTools({ platform: variant.platform }), tools: () => ({ off: new Set() }) });
    const call = async (args, extra = {}) => JSON.parse(await registry.runTool(variant.tool, args, { workspace, sessionId: 's', ...extra }));
    // The PowerShell branch prints its own host PID. On POSIX the bash PID is visible on Linux;
    // Git Bash on Windows reports an MSYS PID, so that one keeps the Node script fallback.
    const childCommand = process.platform === 'win32' && variant.platform !== 'win32'
      ? 'node spawn-child.cjs'
      : variant.pauseCommand;
    const pidFrom = text => {
      const match = /PID=(\d+)/.exec(String(text ?? ''));
      const pid = match ? Number(match[1]) : null;
      return Number.isInteger(pid) && pid > 0 ? pid : null;
    };
    const waitDead = async (pid, ms = 10_000) => {
      const until = Date.now() + ms;
      while (Date.now() < until) {
        if (!pidAlive(pid)) return true;
        await sleep(50);
      }
      return false;
    };
    const waitReady = async (file, ms = 15_000) => {
      const until = Date.now() + ms;
      while (Date.now() < until) {
        if (existsSync(file)) return true;
        await sleep(50);
      }
      return existsSync(file);
    };

    // Leave room for a cold shell to print the PID under full-suite load.
    const timed = await call({ command: childCommand, timeout_ms: 5000 });
    assert.equal(timed.timedOut, true, JSON.stringify(timed));
    assert.equal(timed.ok, false);
    assert.equal(timed.error.code, 'timeout');
    const timedPid = pidFrom(timed.output);
    assert.ok(timedPid, 'the command started and printed its pid before the timeout');
    assert.equal(await waitDead(timedPid), true, 'the timeout kills the child tree');

    const ready = join(workspace, PAUSE_READY);
    rmSync(ready, { force: true });
    const controller = new AbortController();
    const running = call({ command: childCommand, timeout_ms: 60000 }, { signal: controller.signal });
    if (process.platform !== 'win32' || variant.platform === 'win32') {
      assert.equal(await waitReady(ready), true, 'the command started before Stop');
      await sleep(300);
    } else {
      // On Windows the POSIX branch runs a direct Node command inside a disposable WSL mirror,
      // so the marker never reaches the real workspace; wait for the sandbox to start it.
      await sleep(3000);
    }
    controller.abort();
    const stopped = await running;
    assert.equal(stopped.cancelled, true, JSON.stringify(stopped));
    assert.equal(stopped.ok, false);
    assert.equal(stopped.error.code, 'cancelled');
    const childPid = pidFrom(stopped.output);
    assert.ok(childPid, 'the command printed its pid before Stop');
    assert.equal(await waitDead(childPid), true, 'Stop kills the whole child tree');
  });
}

test('shell tool (PowerShell): npm scripts run under a restricted execution policy', async t => {
  if (process.platform !== 'win32' || !powershellWorks()) {
    t.skip('Windows PowerShell is not available on this machine');
    return;
  }
  const npm = spawnSync('where', ['npm.cmd'], { stdio: 'ignore', windowsHide: true });
  if (npm.error || npm.status !== 0) {
    t.skip('npm is not available on this machine');
    return;
  }
  const workspace = tempWorkspace(t);
  writeFileSync(join(workspace, 'package.json'), JSON.stringify({
    name: 'shell-npm-test', private: true, scripts: { test: 'node -e "process.exit(0)"' },
  }));
  const registry = createOwnTools({ definitions: createShellTools({ platform: 'win32' }), tools: () => ({ off: new Set() }) });
  const result = JSON.parse(await registry.runTool('pwsh', { command: 'npm test' }, { workspace, sessionId: 's' }));
  assert.equal(result.ok, true, JSON.stringify(result));
});
