/**
 * GET /api/app-release/check on the real host: the Nostroma row comes from GitHub's latest release and
 * the engine row from the existing update check stays beside it. A preload answers the one GitHub URL
 * and blocks any other outside call, so the test never depends on the real network.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ROOMY_HOST } from './helpers/hardware.mjs';
import { freePort, waitForHostStart } from './helpers/own-host.mjs';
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

async function startHostWithRelease() {
  const home = await mkdtemp(join(tmpdir(), 'nostroma-release-route-'));
  const releaseFile = join(home, 'github-release.json');
  const netLog = join(home, 'net.log');
  writeFileSync(releaseFile, JSON.stringify(release));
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
      NOSTROMA_CONTROL_DIR: join(home, 'no-control'), NOSTROMA_NO_ACQUIRE: '1',
      NOSTROMA_REAL_ENGINE: '0', NOSTROMA_TEST_HARDWARE: ROOMY_HOST,
      NOSTROMA_APP_VERSION: installedVersion, NOSTROMA_TEST_GITHUB_RELEASE_FILE: releaseFile, NOSTROMA_NET_LOG: netLog,
    },
  });
  host.stdout.on('data', chunk => { output += chunk; });
  host.stderr.on('data', chunk => { output += chunk; });
  const exit = new Promise(resolve => host.once('exit', (code, signal) => resolve({ code, signal })));
  const up = await waitForHostStart(host, { exit, port });
  if (!up) await rm(home, { recursive: true, force: true }).catch(() => {});
  assert.ok(up, `host started\n${output}`);
  const calls = () => (existsSync(netLog) ? readFileSync(netLog, 'utf8').split('\n').filter(Boolean) : []);
  const get = async path => {
    const response = await fetch(`http://127.0.0.1:${port}${path}`);
    return { status: response.status, data: await response.json().catch(() => null) };
  };
  return {
    get, calls,
    stop: async () => {
      if (host.exitCode === null && host.signalCode === null) { host.kill(); await exit; }
      await rm(home, { recursive: true, force: true }).catch(() => {});
    },
  };
}

test('GET /api/app-release/check takes the Nostroma row from GitHub and keeps the engine row', async t => {
  const host = await startHostWithRelease();
  t.after(host.stop);
  const checked = await host.get('/api/app-release/check');
  assert.equal(checked.status, 200);
  const { data } = checked;
  assert.ok(!Number.isNaN(Date.parse(data.checkedAt)), 'the check says when it ran');
  assert.deepEqual(data.nostroma, {
    installedVersion,
    status: 'available',
    latestVersion: '0.2.18',
    releaseUrl: installerForPlatform(),
    canInstall: false,
    message: 'A new version is available (0.2.18).',
  }, 'the Nostroma row carries the release the mocked GitHub latest-release URL answered with');
  assert.ok(data.engine && typeof data.engine === 'object', 'the engine row is still present');
  assert.equal(data.engine.status, 'unavailable');
  assert.equal(data.engine.canInstall, false);
  assert.equal(typeof data.engine.message, 'string');
  assert.ok(data.engine.message.trim().length > 0, 'the engine row still says something');
  assert.ok(Object.hasOwn(data.engine, 'installedVersion'), 'the engine row keeps its installed version slot');
  assert.deepEqual(host.calls(), [LATEST_RELEASE], 'the endpoint asked GitHub once and reached nothing else');
});
