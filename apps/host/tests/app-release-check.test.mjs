import test from 'node:test';
import assert from 'node:assert/strict';
import { checkLatestRelease, downloadUrl, isNewerVersion, LATEST_RELEASE, RELEASES_PAGE } from '../server/release-check.mjs';

const release = (overrides = {}) => ({
  tag_name: 'v0.2.18',
  html_url: 'https://github.com/earenbaz80/Nostroma/releases/tag/v0.2.18',
  assets: [
    { name: 'Nostroma-0.2.18-windows-x64-setup.exe', browser_download_url: 'https://github.com/earenbaz80/Nostroma/releases/download/v0.2.18/Nostroma-0.2.18-windows-x64-setup.exe' },
    { name: 'Nostroma-0.2.18-linux-x86_64.AppImage', browser_download_url: 'https://github.com/earenbaz80/Nostroma/releases/download/v0.2.18/Nostroma-0.2.18-linux-x86_64.AppImage' },
  ],
  ...overrides,
});

test('version compare ignores a v prefix and a -beta suffix', () => {
  assert.equal(isNewerVersion('0.2.18', '0.2.17'), true);
  assert.equal(isNewerVersion('v0.2.18', '0.2.17'), true);
  assert.equal(isNewerVersion('0.2.18', 'v0.2.17'), true);
  assert.equal(isNewerVersion('v0.2.18-beta', 'v0.2.17'), true);
  assert.equal(isNewerVersion('0.2.17-beta', '0.2.17'), false);
  assert.equal(isNewerVersion('0.2.17', '0.2.18'), false);
  assert.equal(isNewerVersion('0.10.0', '0.9.9'), true);
});

test('404 means no version is published on GitHub yet', async () => {
  let asked = null;
  const result = await checkLatestRelease({
    currentVersion: '0.2.17',
    fetcher: async (url, options) => { asked = { url, accept: options?.headers?.Accept }; return new Response('{"message":"Not Found"}', { status: 404 }); },
  });
  assert.equal(asked.url, LATEST_RELEASE);
  assert.match(asked.accept, /github/);
  assert.equal(result.update.status, 'no-releases');
  assert.equal(result.update.message, 'No version is published on GitHub yet.');
  assert.equal(result.update.canInstall, false);
});

test('a network error is a failed check with a plain message', async () => {
  const result = await checkLatestRelease({
    currentVersion: '0.2.17',
    fetcher: async () => { throw new Error('connect ECONNREFUSED'); },
  });
  assert.equal(result.update.status, 'error');
  assert.equal(result.update.message, 'Could not check the latest version.');
  assert.match(result.update.details, /ECONNREFUSED/);
});

test('a newer release links the installer for this system', async () => {
  const win = await checkLatestRelease({ currentVersion: '0.2.17', platform: 'win32', fetcher: async () => Response.json(release()) });
  assert.equal(win.update.status, 'available');
  assert.equal(win.update.latestVersion, '0.2.18');
  assert.equal(win.update.message, 'A new version is available (0.2.18).');
  assert.equal(win.update.releaseUrl, release().assets[0].browser_download_url);
  const linux = await checkLatestRelease({ currentVersion: '0.2.17', platform: 'linux', fetcher: async () => Response.json(release()) });
  assert.equal(linux.update.releaseUrl, release().assets[1].browser_download_url);
});

test('without an installer for this system the link is the release page, or the latest release page as fallback', async () => {
  const onlyLinux = release({ assets: [release().assets[1]] });
  const win = await checkLatestRelease({ currentVersion: '0.2.17', platform: 'win32', fetcher: async () => Response.json(onlyLinux) });
  assert.equal(win.update.releaseUrl, release().html_url);
  const noPage = release({ assets: [], html_url: '' });
  const fallback = await checkLatestRelease({ currentVersion: '0.2.17', platform: 'linux', fetcher: async () => Response.json(noPage) });
  assert.equal(fallback.update.releaseUrl, RELEASES_PAGE);
  assert.equal(downloadUrl(onlyLinux, 'linux'), onlyLinux.assets[0].browser_download_url);
});

test('an equal or older latest release is up to date', async () => {
  const same = await checkLatestRelease({ currentVersion: 'v0.2.18', fetcher: async () => Response.json(release()) });
  assert.equal(same.update.status, 'current');
  assert.equal(same.update.message, 'You have the latest version.');
  const beta = await checkLatestRelease({ currentVersion: '0.2.18', fetcher: async () => Response.json(release({ tag_name: 'v0.2.18-beta' })) });
  assert.equal(beta.update.status, 'current');
});
