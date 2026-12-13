/**
 * Settings → App guide: after a reload, the panel comes back by itself when App
 * guide was the last section, and the sections keep the mixed fold state. The
 * test drives the real app in Chromium against a throwaway host and a Vite dev
 * server on free ports; it does not touch the person's profile or the dev servers.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { createServer as createViteServer } from 'vite';
import { findChromium } from '../scripts/browser.mjs';

const root = resolve(import.meta.dirname, '..');
const chrome = findChromium();
const delay = ms => new Promise(done => setTimeout(done, ms));

async function freePort() {
  const server = createNetServer();
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const port = server.address().port;
  await new Promise(done => server.close(done));
  return port;
}

/* The boot window covers the whole app until the host answers, and the first-run
   tour opens over the chat by itself. Neither is the subject of this test: wait
   for the first to leave, and mark the second as seen before the page loads. */
async function booted(page) {
  await page.locator('.boot').waitFor({ state: 'detached', timeout: 60000 });
}

async function waitFor(check, ms = 30000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    try {
      if (await check()) return true;
    } catch { /* not ready yet */ }
    await delay(100);
  }
  return false;
}

test('a reload with Settings on App guide reopens it with the same folded sections', { skip: !chrome && 'no Chromium here', timeout: 120000 }, async () => {
  const home = await mkdtemp(join(tmpdir(), 'nostroma-settings-reopen-'));
  await mkdir(join(home, 'data'), { recursive: true });
  await writeFile(join(home, 'data', 'state.json'), JSON.stringify({ setup: { complete: true, step: 4, flowVersion: 2 } }));
  const hostPort = await freePort();
  const vitePort = await freePort();
  const base = `http://127.0.0.1:${vitePort}`;
  const host = spawn(process.execPath, ['server/index.mjs'], {
    cwd: root,
    stdio: 'ignore',
    env: {
      ...process.env,
      NOSTROMA_HOME: home,
      NOSTROMA_MODELS_DIR: join(home, 'models'),
      NOSTROMA_PORT: String(hostPort),
      NOSTROMA_SHARE_PORT: String(await freePort()),
      NOSTROMA_TUNNEL_PORT: String(await freePort()),
      NOSTROMA_REAL_ENGINE: '0',
      NOSTROMA_NO_ACQUIRE: '1',
      NOSTROMA_NO_BUNDLED_ENGINE: '1',
      NOSTROMA_ALLOWED_ORIGINS: `http://127.0.0.1:${vitePort},http://localhost:${vitePort}`,
    },
  });
  let vite;
  let browser;
  try {
    assert.ok(await waitFor(async () => (await fetch(`http://127.0.0.1:${hostPort}/api/health`)).ok), 'the throwaway host answers');

    process.env.NOSTROMA_HOST = `http://127.0.0.1:${hostPort}`;
    vite = await createViteServer({
      root,
      configFile: join(root, 'vite.config.ts'),
      logLevel: 'error',
      server: { host: '127.0.0.1', port: vitePort, strictPort: true, hmr: false },
    });
    /* Vite's own listen() has no host argument: it reads server.host from the config.
       The audit's listen() rule wants the bind host in the call, so bind the HTTP
       server Vite already built, on the host and port the config names. */
    await new Promise((done, fail) => {
      vite.httpServer.once('error', fail);
      vite.httpServer.listen(vitePort, '127.0.0.1', done);
    });
    assert.ok(await waitFor(async () => (await fetch(base + '/')).ok), 'the app page is served');

    browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox', '--disable-gpu'] });
    /* One window of the app's profile: the pages share its local storage the way
       a new window does, and each keeps its own session memory. */
    const context = await browser.newContext({ viewport: { width: 1200, height: 900 } });
    const page = await context.newPage();
    await page.addInitScript(() => { localStorage.setItem('nostroma.app-tour.v1', 'done'); });
    await page.goto(base + '/#/chat', { waitUntil: 'domcontentloaded' });
    await booted(page);

    await page.getByRole('link', { name: 'Settings', exact: true }).waitFor({ timeout: 30000 });
    await page.getByRole('link', { name: 'Settings', exact: true }).click();
    await page.getByRole('tab', { name: 'App guide', exact: true }).click();
    await page.locator('.appguide details').first().waitFor({ timeout: 15000 });

    await page.locator('#guide-chat details > summary').click();
    await page.locator('#guide-models details > summary').click();
    await page.waitForFunction(() =>
      localStorage.getItem('nostroma.settings-guide.folded.chat') === '1' &&
      localStorage.getItem('nostroma.settings-guide.folded.models') === '1');
    assert.deepEqual(await page.evaluate(() => ({
      chat: localStorage.getItem('nostroma.settings-guide.folded.chat'),
      models: localStorage.getItem('nostroma.settings-guide.folded.models'),
    })), { chat: '1', models: '1' }, 'the two sections are folded before the reload');
    assert.equal(await page.locator('#guide-chat details').evaluate(detail => detail.open), false);
    assert.equal(await page.locator('#guide-models details').evaluate(detail => detail.open), false);

    await page.getByRole('button', { name: 'Close Settings' }).click();
    await page.waitForFunction(() => location.hash === '#/chat');
    await page.locator('.appguide').waitFor({ state: 'hidden', timeout: 5000 });
    await page.waitForTimeout(250);
    assert.equal(await page.evaluate(() => location.hash), '#/chat', 'closing Settings in this session does not reopen it at once');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await booted(page);

    assert.ok(await waitFor(async () => (await page.evaluate(() => location.hash)).includes('settings=1')), 'Settings reopened by itself');
    assert.ok(await waitFor(async () => await page.locator('.settingsindex__item[aria-selected="true"]').textContent() === 'App guide'), 'Settings is on App guide');
    await page.locator('.appguide details').first().waitFor({ timeout: 15000 });

    const sections = await page.$$eval('.appguide details', details => details.map(detail => ({
      title: detail.querySelector('summary .h3')?.textContent?.trim(),
      open: detail.open,
    })));
    assert.deepEqual(sections.filter(section => !section.open).map(section => section.title), ['Chat', 'Models'], 'the same two sections stay folded');
    assert.equal(sections.filter(section => section.open).length, 8, 'the other eight stay open');
    assert.deepEqual(await page.evaluate(() => ({
      chat: localStorage.getItem('nostroma.settings-guide.folded.chat'),
      models: localStorage.getItem('nostroma.settings-guide.folded.models'),
    })), { chat: '1', models: '1' }, 'the fold flags survive the reload');

    /* A new window is not the window that was reading: it starts with no mark,
       so the guide is not reopened there, and the window that was reading it
       keeps its own (its session memory is not the new window's). */
    const fresh = await context.newPage();
    await fresh.goto(base + '/#/chat', { waitUntil: 'domcontentloaded' });
    await booted(fresh);
    await fresh.getByRole('link', { name: 'Settings', exact: true }).waitFor({ timeout: 30000 });
    await fresh.waitForTimeout(250);
    assert.equal(await fresh.evaluate(() => location.hash), '#/chat', 'a new window does not reopen the guide');
    assert.equal(await fresh.locator('.settingsindex').isVisible().catch(() => false), false, 'and Settings stays closed there');
    assert.equal(await fresh.evaluate(() => sessionStorage.getItem('nostroma.settings-guide.read.v1')), null, 'the new window holds no mark');
    assert.equal(await page.evaluate(() => sessionStorage.getItem('nostroma.settings-guide.read.v1')), '1', 'the reading window keeps its mark');
    await fresh.close();

    /* Choosing another panel says this window was not reading the App guide:
       the mark is cleared, and a reload stays on the page underneath. */
    await page.getByRole('tab', { name: 'Appearance', exact: true }).click();
    assert.ok(await waitFor(async () => (await page.evaluate(() => sessionStorage.getItem('nostroma.settings-guide.read.v1'))) === null), 'choosing another panel clears the mark');
    await page.getByRole('button', { name: 'Close Settings' }).click();
    await page.waitForFunction(() => location.hash === '#/chat');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await booted(page);
    await page.getByRole('link', { name: 'Settings', exact: true }).waitFor({ timeout: 30000 });
    await page.waitForTimeout(250);
    assert.equal(await page.evaluate(() => location.hash), '#/chat', 'a reload after another panel stays closed');
    assert.equal(await page.locator('.settingsindex').isVisible().catch(() => false), false, 'and Settings is not on the screen');
  } finally {
    await browser?.close().catch(() => {});
    await vite?.close().catch(() => {});
    host.kill();
    await Promise.race([new Promise(done => host.once('exit', done)), delay(5000)]);
    await rm(home, { recursive: true, force: true });
  }
});
