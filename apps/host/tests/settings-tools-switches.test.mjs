/**
 * Settings → Tools switches in the real app (Chromium, throwaway host and Vite on free ports): the helper switches
 * start off, a click saves the new value in the host, the recommended coding preset turns the measured switches on
 * in one click, and the saved answers survive a page reload. It does not touch the person's profile or dev servers.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { createServer as createViteServer } from 'vite';
import { findChromium } from '../scripts/browser.mjs';
import { delay, freePort } from './helpers/own-host.mjs';

const root = resolve(import.meta.dirname, '..');
const chrome = findChromium();

async function waitFor(check, ms = 30000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    try { if (await check()) return true; } catch { /* not ready yet */ }
    await delay(100);
  }
  return false;
}

const putDone = page => page.waitForResponse(response => response.request().method() === 'PUT' && response.url().endsWith('/api/agent/tools'));

async function openTools(page) {
  await page.locator('.boot').waitFor({ state: 'detached', timeout: 60000 });
  if (!await page.locator('.settingsindex').isVisible().catch(() => false))
    await page.evaluate(() => { location.hash = '#/chat?settings=1'; });
  await page.locator('.settingsindex').waitFor({ timeout: 15000 });
  await page.getByRole('tab', { name: 'Tools', exact: true }).click();
  await page.getByRole('switch', { name: 'Give each helper its own worktree', exact: true }).waitFor({ timeout: 30000 });
}

test('Tools switches save to the host, the recommended preset turns them on, and both survive a reload', { skip: !chrome && 'no Chromium here', timeout: 150000 }, async () => {
  const home = await mkdtemp(join(tmpdir(), 'nostroma-settings-switches-'));
  await mkdir(join(home, 'data'), { recursive: true });
  await writeFile(join(home, 'data', 'state.json'), JSON.stringify({ setup: { complete: true, step: 4, flowVersion: 2 } }));
  const hostPort = await freePort();
  const vitePort = await freePort();
  const base = `http://127.0.0.1:${vitePort}`;
  const hostBase = `http://127.0.0.1:${hostPort}`;
  const host = spawn(process.execPath, ['server/index.mjs'], {
    cwd: root, stdio: 'ignore',
    env: {
      ...process.env,
      NOSTROMA_HOME: home, NOSTROMA_MODELS_DIR: join(home, 'models'),
      NOSTROMA_PORT: String(hostPort), NOSTROMA_SHARE_PORT: String(await freePort()), NOSTROMA_TUNNEL_PORT: String(await freePort()),
      NOSTROMA_REAL_ENGINE: '0', NOSTROMA_NO_ACQUIRE: '1', NOSTROMA_NO_BUNDLED_ENGINE: '1',
      NOSTROMA_ALLOWED_ORIGINS: `http://127.0.0.1:${vitePort},http://localhost:${vitePort}`,
    },
  });
  let vite;
  let browser;
  const previousHost = process.env.NOSTROMA_HOST;
  try {
    assert.ok(await waitFor(async () => (await fetch(`${hostBase}/api/health`)).ok), 'the throwaway host answers');
    process.env.NOSTROMA_HOST = hostBase;
    vite = await createViteServer({
      root, configFile: join(root, 'vite.config.ts'), logLevel: 'error',
      server: { host: '127.0.0.1', port: vitePort, strictPort: true, hmr: false },
    });
    await new Promise((done, fail) => {
      vite.httpServer.once('error', fail);
      vite.httpServer.listen(vitePort, '127.0.0.1', done);
    });
    assert.ok(await waitFor(async () => (await fetch(base + '/')).ok), 'the app page is served');
    browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox', '--disable-gpu'] });
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    await page.addInitScript(() => { localStorage.setItem('nostroma.app-tour.v1', 'done'); });
    await page.goto(base + '/#/chat?settings=1', { waitUntil: 'domcontentloaded' });
    await openTools(page);

    const worktrees = page.getByRole('switch', { name: 'Give each helper its own worktree', exact: true });
    const commits = page.getByRole('switch', { name: 'Commit each helper’s work on its branch', exact: true });
    const lsp = page.getByRole('switch', { name: 'Show editor errors after an edit', exact: true });
    const visual = page.getByRole('switch', { name: 'Take a before and after picture of UI changes', exact: true });
    const checks = page.getByRole('switch', { name: 'Run the project’s checks after an edit', exact: true });
    for (const [name, toggle, off] of [['worktrees', worktrees, true], ['commits', commits, true], ['lsp', lsp, true], ['visual', visual, true], ['checks', checks, false]]) {
      assert.equal(await toggle.getAttribute('aria-checked'), String(!off), `${name} starts ${off ? 'off' : 'on'}`);
    }

    // One click saves the new answer in the host; the other switch stays off.
    const firstPut = putDone(page);
    await worktrees.click();
    const savedFirst = await (await firstPut).json();
    assert.equal(savedFirst.helperWorktrees, true);
    assert.equal(savedFirst.helperCommits, false, 'helper commits is a separate switch');
    let hostTools = await (await fetch(`${hostBase}/api/agent/tools`)).json();
    assert.equal(hostTools.helperWorktrees, true);
    assert.equal(await worktrees.getAttribute('aria-checked'), 'true');

    // The recommended preset turns the measured switches on in one click and keeps the checks on.
    const presetPut = putDone(page);
    await page.getByRole('button', { name: 'Turn on', exact: true }).click();
    const savedPreset = await (await presetPut).json();
    for (const name of ['checksAfterEdit', 'lspDiagnostics', 'visualCheck', 'helperWorktrees', 'helperCommits'])
      assert.equal(savedPreset[name], true, `${name} is on after the preset`);
    for (const toggle of [worktrees, commits, lsp, visual, checks])
      assert.equal(await toggle.getAttribute('aria-checked'), 'true');
    await page.getByText('Recommended coding tools', { exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Turn on', exact: true }).count(), 0, 'the preset shows On instead of the button');

    // Turning one switch off is saved too.
    const offPut = putDone(page);
    await commits.click();
    const savedOff = await (await offPut).json();
    assert.equal(savedOff.helperCommits, false);
    assert.equal(savedOff.helperWorktrees, true, 'turning commits off does not touch worktrees');
    hostTools = await (await fetch(`${hostBase}/api/agent/tools`)).json();
    assert.equal(hostTools.helperCommits, false);

    // A reload shows the saved answers from the host.
    await page.reload({ waitUntil: 'domcontentloaded' });
    await openTools(page);
    for (const [name, toggle, on] of [['worktrees', worktrees, true], ['commits', commits, false], ['lsp', lsp, true], ['visual', visual, true], ['checks', checks, true]]) {
      const value = await toggle.getAttribute('aria-checked');
      assert.equal(value, String(on), `${name} is ${on ? 'on' : 'off'} after a reload`);
    }
  } finally {
    await browser?.close().catch(() => {});
    await vite?.close().catch(() => {});
    host.kill();
    await Promise.race([new Promise(done => host.once('exit', done)), delay(5000)]);
    if (previousHost === undefined) delete process.env.NOSTROMA_HOST;
    else process.env.NOSTROMA_HOST = previousHost;
    await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
  }
});
