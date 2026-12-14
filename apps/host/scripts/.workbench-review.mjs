#!/usr/bin/env node
/** Temporary review: the Workbench in every translated language, from an isolated preview host. */
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const languages = ['zh', 'ja', 'es', 'ru', 'pt', 'ko', 'fr'];
const outDir = join(tmpdir(), 'nostroma-workbench-review');
const home = mkdtempSync(join(tmpdir(), 'nostroma-workbench-review-home-'));
const hostPort = 47951, webPort = 48051;
const scratch = { NOSTROMA_HOME: home, NOSTROMA_MODELS_DIR: join(home, 'models'), NOSTROMA_WORKSPACE: home, NOSTROMA_REAL_ENGINE: '0', NOSTROMA_NATIVE_REPO: join(home, 'no-native-installation'),
  NOSTROMA_SETTINGS_FILE: join(home, 'app-settings.json'), NOSTROMA_COMPONENTS_DIR: join(home, 'components'), LOCALAPPDATA: join(home, 'Local'), APPDATA: join(home, 'Roaming'),
  XDG_DATA_HOME: join(home, 'xdg-data'), XDG_STATE_HOME: join(home, 'xdg-state'), XDG_CONFIG_HOME: join(home, 'xdg-config'), NOSTROMA_PORT: String(hostPort) };
const children = [];
const run = (args, extra = {}) => { const child = spawn(process.execPath, args, { cwd: root, env: { ...process.env, ...scratch, ...extra }, stdio: 'ignore' }); children.push(child); return child; };
const stop = () => { for (const child of children) { try { child.kill(); } catch {} } try { rmSync(home, { recursive: true, force: true }); } catch {} };
process.on('exit', stop);
const waitFor = async url => { for (let attempt = 0; ; attempt++) { try { if ((await fetch(url)).ok) return; } catch {} if (attempt > 250) throw new Error(`did not start: ${url}`); await new Promise(done => setTimeout(done, 150)); } };

mkdirSync(outDir, { recursive: true });
run(['server/index.mjs']);
await waitFor(`http://127.0.0.1:${hostPort}/api/health`);
await fetch(`http://127.0.0.1:${hostPort}/api/setup/step`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ step: 1, dismissed: true, flowVersion: 2 }) });
run(['tests/fixtures/onboarding-ui-host.mjs'], { NOSTROMA_UI_PREVIEW: '1', NOSTROMA_ONBOARDING_UPSTREAM: `http://127.0.0.1:${hostPort}`, NOSTROMA_ONBOARDING_PORT: String(webPort), NOSTROMA_ONBOARDING_START: 'ready', NOSTROMA_ONBOARDING_SCENARIO: 'telemetry', NOSTROMA_ONBOARDING_PREVIEW: '1' });
await waitFor(`http://127.0.0.1:${webPort}/`);

const chrome = process.env.CHROME ?? ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
if (!chrome) throw new Error('No Chrome found');
const browser = await chromium.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox', '--disable-gpu', '--force-device-scale-factor=1'] });
const report = {};
const visible = el => { const style = getComputedStyle(el); return style.display !== 'none' && style.visibility !== 'hidden' && el.getClientRects().length > 0; };

for (const language of languages) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  await page.addInitScript(code => {
    localStorage.setItem('nostroma.prefs.v2', JSON.stringify({ language: code, onboardingSeen: true }));
    localStorage.setItem('nostroma.workbench.v1', JSON.stringify({ open: true, tab: 'live' }));
  }, language);
  await page.goto(`http://127.0.0.1:${webPort}/#/chat`, { waitUntil: 'load' });
  await page.waitForTimeout(2200);
  if (!(await page.locator('.workbench').count())) {
    await page.locator('.nav-workbench').click();
    await page.waitForTimeout(700);
  }
  const collect = async pane => {
    const data = await page.evaluate(() => {
      const wb = document.querySelector('.workbench');
      if (!wb) return { texts: [], overflow: [], lang: document.documentElement.lang };
      const shown = el => { const style = getComputedStyle(el); return style.display !== 'none' && style.visibility !== 'hidden' && el.getClientRects().length > 0; };
      const nodes = [...wb.querySelectorAll('button, [role="tab"], label, span, p, a, input, select, textarea')].filter(shown);
      const texts = [...new Set(nodes.flatMap(el => {
        const parts = [];
        if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
          if (el.getAttribute('placeholder')) parts.push(`placeholder:${el.getAttribute('placeholder')}`);
          if (el.getAttribute('aria-label')) parts.push(`aria:${el.getAttribute('aria-label')}`);
        } else if (el.tagName === 'BUTTON' || el.tagName === 'A' || el.getAttribute('role') === 'tab') {
          const text = [...el.childNodes].filter(n => n.nodeType === Node.TEXT_NODE || n.nodeType === Node.ELEMENT_NODE).map(n => n.textContent).join(' ').replace(/\s+/g, ' ').trim();
          if (text) parts.push(text);
          if (el.getAttribute('title')) parts.push(`title:${el.getAttribute('title')}`);
        } else if (el.children.length === 0) {
          const text = el.textContent.replace(/\s+/g, ' ').trim();
          if (text) parts.push(text);
        }
        return parts;
      }))];
      const overflow = nodes.filter(el => {
        const style = getComputedStyle(el);
        return (style.overflow === 'hidden' || style.overflowX === 'hidden' || style.textOverflow === 'ellipsis') && (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1);
      }).map(el => ({ tag: el.tagName, text: (el.textContent || el.getAttribute('placeholder') || '').replace(/\s+/g, ' ').trim().slice(0, 120), w: el.clientWidth, sw: el.scrollWidth, h: el.clientHeight, sh: el.scrollHeight }));
      return { texts, overflow, lang: document.documentElement.lang };
    });
    return { ...data, pane };
  };
  const panes = {};
  panes.live = await collect('live');
  await page.screenshot({ path: join(outDir, `${language}-live.png`) });
  if (await page.locator('.live__follow').count()) {
    await page.locator('.live__follow').click();
    await page.waitForTimeout(300);
    panes['live-off'] = await collect('live-off');
    await page.screenshot({ path: join(outDir, `${language}-live-off.png`) });
    await page.locator('.live__follow').click();
  }
  for (const tab of ['terminal', 'browser', 'files']) {
    await page.locator(`#workbench-tab-${tab}`).click();
    await page.waitForTimeout(500);
    panes[tab] = await collect(tab);
    await page.screenshot({ path: join(outDir, `${language}-${tab}.png`) });
  }
  report[language] = panes;
  console.log(JSON.stringify({ language, panes: Object.fromEntries(Object.entries(panes).map(([k, v]) => [k, { lang: v.lang, overflow: v.overflow, texts: v.texts }])) }, null, 1));
  await context.close();
}
await browser.close();
stop();
console.log(`\nSCREENSHOTS ${outDir}`);
