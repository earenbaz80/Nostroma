/**
 * GET /api/app-release/check on the real host: the Nostroma row comes from GitHub's latest release and
 * the engine row from the existing update check stays beside it. A preload answers the one GitHub URL
 * and blocks any other outside call, so the test never depends on the real network. The Control test
 * puts a small fake Control beside the host so the endpoint takes the real checkComponentUpdates path.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, linkSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ROOMY_HOST } from './helpers/hardware.mjs';
import { freePort, waitForHostStart } from './helpers/own-host.mjs';
import { bundledPython } from '../server/control-runtime.mjs';
import { LATEST_RELEASE } from '../server/release-check.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const preload = pathToFileURL(fileURLToPath(new URL('./helpers/github-release-preload.mjs', import.meta.url))).href;
const installedVersion = '0.2.16';
const release = {
  tag_name: 'v0.2.18',
  html_url: 'https://github.com/earenbaz80/Nostroma/releases/tag/v0.2.18',
  assets: [
    { name: 'Nostroma-0.2.18-windows-x64-setup.exe', browser_download_url: 'https://github.com/earenbaz80/Nostroma/releases/download/v0.2.18/Nostroma-0.2.18-windows-x64-setup.exe' },
    { name: 'Nostroma-0.2.18-linux-x86_64.AppImage', browser_download_url: 'https://github.com/earenbaz80/Nostroma/releases/download/v0.2.18/Nostroma-0.2.18-linux-x86_64.AppImage' },
    { name: 'Nostroma-0.2.18-macos-arm64.dmg', browser_download_url: 'https://github.com/earenbaz80/Nostroma/releases/download/v0.2.18/Nostroma-0.2.18-macos-arm64.dmg' },
  ],
};
const installerForPlatform = () => process.platform === 'win32' ? release.assets[0].browser_download_url
  : process.platform === 'linux' ? release.assets[1].browser_download_url
  : process.platform === 'darwin' ? release.assets[2].browser_download_url
  : release.html_url;

/* A minimal Control CLI: Node runs the .py file, and `update --check` answers the engine report. */
const controlCli = `'use strict';
const fs = require('node:fs');
const args = process.argv.slice(2);
if (process.env.NOSTROMA_TEST_CONTROL_LOG) fs.appendFileSync(process.env.NOSTROMA_TEST_CONTROL_LOG, args.join(' ') + '\\n');
const print = value => process.stdout.write(JSON.stringify(value) + '\\n');
if (args[0] === 'update' && args.includes('--check')) {
  print({
    ok: true,
    feed: { sequence: 3 },
    engine: { installed: { version: '0.1.60' }, offered: { version: '0.1.61' }, status: 'available', download_bytes: 505000000 },
    control: { installed: '0.2.0', offered: '0.2.0', status: 'current' },
    app: { status: 'not-in-feed' },
  });
} else if (args[0] === 'repair-access') {
  print({ ok: true });
} else {
  print({ ok: false, error: 'not part of this test' });
}
`;

function makeControl(dir) {
  mkdirSync(join(dir, 'python', ...(process.platform === 'win32' ? [] : ['bin'])), { recursive: true });
  mkdirSync(join(dir, 'nostroma_control'), { recursive: true });
  const python = bundledPython(dir);
  try {
    linkSync(realpathSync(process.execPath), python);
  } catch {
    copyFileSync(process.execPath, python);
    try { chmodSync(python, 0o755); } catch { /* Windows has no executable bit */ }
  }
  writeFileSync(join(dir, 'nostroma.py'), controlCli);
  writeFileSync(join(dir, 'BUNDLE.json'), JSON.stringify({ version: '0.2.0' }));
  return dir;
}

async function startHostWithRelease({ withControl = false } = {}) {
  const home = await mkdtemp(join(tmpdir(), 'nostroma-release-route-'));
  const releaseFile = join(home, 'github-release.json');
  const netLog = join(home, 'net.log');
  const controlLog = join(home, 'control-calls.log');
  writeFileSync(releaseFile, JSON.stringify(release));
  const controlDir = withControl ? makeControl(join(home, 'control')) : join(home, 'no-control');
  const port = await freePort();
  let output = '';
  const host = spawn(process.execPath, ['--import', preload, 'server/index.mjs'], {
    cwd: root, stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      NOSTROMA_HOME: home, NOSTROMA_MODELS_DIR: join(home, 'models'), NOSTROMA_WORKSPACE: join(home, 'work'),
      NOSTROMA_SETTINGS_FILE: join(home, 'settings.json'), NOSTROMA_PORT: String(port),
      NOSTROMA_SHARE_PORT: String(await freePort()), NOSTROMA_TUNNEL_PORT: String(await freePort()),
      NOSTROMA_BIND: '127.0.0.1', NOSTROMA_PACKAGED: '1', NOSTROMA_COMPONENTS_DIR: join(home, 'components'),
      NOSTROMA_CONTROL_DIR: controlDir, NOSTROMA_NO_ACQUIRE: '1', NOSTROMA_NO_BUNDLED_ENGINE: '1',
      NOSTROMA_REAL_ENGINE: '0', NOSTROMA_TEST_HARDWARE: ROOMY_HOST,
      NOSTROMA_APP_VERSION: installedVersion, NOSTROMA_TEST_GITHUB_RELEASE_FILE: releaseFile, NOSTROMA_NET_LOG: netLog,
      NOSTROMA_TEST_CONTROL_LOG: controlLog,
    },
  });
  host.stdout.on('data', chunk => { output += chunk; });
  host.stderr.on('data', chunk => { output += chunk; });
  const exit = new Promise(resolve => host.once('exit', (code, signal) => resolve({ code, signal })));
  const up = await waitForHostStart(host, { exit, port });
  if (!up) await rm(home, { recursive: true, force: true }).catch(() => {});
  assert.ok(up, `host started\n${output}`);
  const lines = file => (existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean) : []);
  const get = async path => {
    const response = await fetch(`http://127.0.0.1:${port}${path}`);
    return { status: response.status, data: await response.json().catch(() => null) };
  };
  return {
    get,
    calls: () => lines(netLog),
    controlCalls: () => lines(controlLog),
    stop: async () => {
      if (host.exitCode === null && host.signalCode === null) { host.kill(); await exit; }
      await rm(home, { recursive: true, force: true }).catch(() => {});
    },
  };
}

const githubRow = {
  installedVersion,
  status: 'available',
  latestVersion: '0.2.18',
  releaseUrl: installerForPlatform(),
  canInstall: false,
  message: 'A new version is available (0.2.18).',
};

test('GET /api/app-release/check takes the Nostroma row from GitHub and keeps the engine row', async t => {
  const host = await startHostWithRelease();
  t.after(host.stop);
  const checked = await host.get('/api/app-release/check');
  assert.equal(checked.status, 200);
  const { data } = checked;
  assert.ok(!Number.isNaN(Date.parse(data.checkedAt)), 'the check says when it ran');
  assert.deepEqual(data.nostroma, githubRow, 'the Nostroma row carries the release the mocked GitHub latest-release URL answered with');
  assert.ok(data.engine && typeof data.engine === 'object', 'the engine row is still present');
  assert.equal(data.engine.status, 'unavailable');
  assert.equal(data.engine.canInstall, false);
  assert.equal(typeof data.engine.message, 'string');
  assert.ok(data.engine.message.trim().length > 0, 'the engine row still says something');
  assert.ok(Object.hasOwn(data.engine, 'installedVersion'), 'the engine row keeps its installed version slot');
  assert.deepEqual(host.calls(), [LATEST_RELEASE], 'the endpoint asked GitHub once and reached nothing else');
});

test('with Control, GET /api/app-release/check replaces only the Nostroma row and keeps the engine row from checkComponentUpdates', async t => {
  const host = await startHostWithRelease({ withControl: true });
  t.after(host.stop);
  const checked = await host.get('/api/app-release/check');
  assert.equal(checked.status, 200);
  const { data } = checked;
  assert.deepEqual(data.engine, {
    installedVersion: '0.1.60',
    latestVersion: '0.1.61',
    canInstall: true,
    status: 'available',
    message: 'A new engine is available (505 MB).',
  }, 'the engine row is Control\'s checkComponentUpdates row, not the static off row');
  assert.deepEqual(data.nostroma, githubRow, 'the Nostroma row was replaced with the GitHub release');
  assert.equal(data.feed?.sequence, 3, 'the rest of Control\'s check result stays in the answer');
  const controlCalls = host.controlCalls();
  assert.ok(controlCalls.some(line => line.startsWith('update --check ') && line.includes(`--app-version ${installedVersion}`)), `Control was asked for the engine row: ${JSON.stringify(controlCalls)}`);
  assert.deepEqual(host.calls(), [LATEST_RELEASE], 'the endpoint asked GitHub once and reached nothing else');
});
