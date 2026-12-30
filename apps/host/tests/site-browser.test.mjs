/**
 * Website browser tests.
 *
 * Chromium drives the generated pages in site/ through a small static server on
 * 127.0.0.1. The tests cover the catalog (filters, search, fold state), the FAQ,
 * the gallery lightbox, page navigation, the mobile menu and accessibility.
 * They use the same browser path as the other host browser tests and skip when
 * no Chromium is installed.
 */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { chromium } from 'playwright-core';
import { findChromium } from '../scripts/browser.mjs';

const repo = resolve(import.meta.dirname, '..', '..', '..');
const siteDir = join(repo, 'site');
const chrome = findChromium();
const skip = !chrome && 'no Chromium here';

const mimeTypes = {
  '.avif': 'image/avif',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
};

function startSiteServer() {
  const server = createServer(async (request, response) => {
    try {
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        response.writeHead(405, { allow: 'GET, HEAD' });
        response.end();
        return;
      }
      const url = new URL(request.url || '/', 'http://127.0.0.1');
      let pathname = decodeURIComponent(url.pathname);
      if (pathname.endsWith('/')) pathname += 'index.html';
      const file = resolve(siteDir, `.${pathname}`);
      if (file !== siteDir && !file.startsWith(siteDir + sep)) {
        response.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
        response.end('Forbidden');
        return;
      }
      const body = await readFile(file);
      response.writeHead(200, {
        'cache-control': 'no-store',
        'content-type': mimeTypes[extname(file).toLowerCase()] || 'application/octet-stream',
      });
      response.end(request.method === 'HEAD' ? undefined : body);
    } catch {
      response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      response.end('Not found');
    }
  });
  return new Promise((done, fail) => {
    server.once('error', fail);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      done({ server, base: `http://127.0.0.1:${port}` });
    });
  });
}

let siteServer;
let siteBase;
let browser;
let release;

before(async () => {
  if (!chrome) return;
  release = JSON.parse(await readFile(join(siteDir, 'release.json'), 'utf8'));
  const started = await startSiteServer();
  siteServer = started.server;
  siteBase = started.base;
  browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox', '--disable-gpu'] });
});

after(async () => {
  await browser?.close();
  if (siteServer) await new Promise((done) => siteServer.close(done));
});

async function openPage({ viewport = { width: 1280, height: 900 }, releaseData } = {}) {
  const context = await browser.newContext({
    viewport,
    locale: 'en-US',
    reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  if (releaseData) {
    await page.route('**/release.json', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(releaseData) }),
    );
  }
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  await page.addInitScript(() => {
    try {
      localStorage.setItem('nostroma-language', 'en');
    } catch {
      // The page still runs if storage is blocked.
    }
  });
  await page.goto(`${siteBase}/`, { waitUntil: 'domcontentloaded' });
  await page.locator('[data-header]').waitFor();
  return { context, page, errors };
}

test('catalog: filters and search show only matching packs', { skip, timeout: 60000 }, async () => {
  const { context, page, errors } = await openPage();
  try {
    await page.locator('.catalog-details > summary').click();
    const qwen38 = page.locator('#qwen38');
    const qwen36 = page.locator('#qwen36');
    const qwen4 = page.locator('#qwen4');
    const search = page.locator('[data-catalog-search]');
    const empty = page.locator('[data-catalog-empty]');

    assert.equal(await page.locator('.family').count(), 3);
    assert.equal(await page.locator('[data-catalog-filter="all"]').getAttribute('aria-pressed'), 'true');

    await page.locator('[data-catalog-filter="qwen4"]').click();
    assert.equal(await page.locator('[data-catalog-filter="qwen4"]').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('[data-catalog-filter="all"]').getAttribute('aria-pressed'), 'false');
    assert.equal(await qwen4.isVisible(), true);
    assert.equal(await qwen38.isVisible(), false);
    assert.equal(await qwen36.isVisible(), false);
    assert.equal(await qwen4.locator('.pack-group:not([hidden])').count(), 1);
    assert.match(await qwen4.locator('.pack-name').first().textContent(), /UD-Q4_K_XL/);
    assert.match(await qwen4.textContent(), /36\.2 GB/);
    assert.equal(await qwen4.locator('.pack-group').first().evaluate((el) => el.open), true);

    await page.locator('[data-catalog-filter="qwen36"]').click();
    assert.equal(await page.locator('[data-catalog-filter="qwen36"]').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('[data-catalog-filter="all"]').getAttribute('aria-pressed'), 'false');
    assert.equal(await qwen36.isVisible(), true);
    assert.equal(await qwen38.isVisible(), false);
    assert.equal(await qwen4.isVisible(), false);
    assert.equal(await qwen36.locator('.pack-group:not([hidden])').count(), 1);
    assert.equal(await qwen36.locator('.pack-group').first().evaluate((el) => el.open), true);

    await page.locator('[data-catalog-filter="all"]').click();
    assert.equal(await qwen38.isVisible(), true);
    assert.equal(await qwen36.isVisible(), true);
    assert.equal(await qwen4.isVisible(), true);
    assert.deepEqual(
      await qwen38.locator('.pack-group').evaluateAll((groups) => groups.map((group) => group.open)),
      [true, false, false, false, false, false, false],
    );

    await search.fill('r9700');
    assert.equal(await qwen38.isVisible(), false);
    assert.equal(await qwen4.isVisible(), false);
    assert.equal(await qwen36.isVisible(), true);
    assert.equal(await page.locator('.pack-group:not([hidden])').count(), 1);
    assert.match(await page.locator('.pack-group:not([hidden]) .pack-name').first().textContent(), /UD-Q4_K_XL/);
    assert.equal(await qwen36.locator('.pack-group').first().evaluate((el) => el.open), true);
    assert.equal(await empty.isVisible(), false);

    await search.fill('gyro');
    assert.equal(await qwen38.isVisible(), true);
    assert.equal(await qwen36.isVisible(), false);
    assert.equal(await qwen4.isVisible(), false);
    assert.equal(await page.locator('.pack-group:not([hidden])').count(), 1);
    const gyroGroup = qwen38.locator('.pack-group').filter({ has: page.locator('h4', { hasText: /^Gyro/ }) });
    assert.equal(await gyroGroup.evaluate((el) => el.open), true);
    assert.match(await gyroGroup.textContent(), /Gyro-S/);

    await search.fill('no-such-pack-xyz');
    assert.equal(await qwen38.isVisible(), false);
    assert.equal(await qwen36.isVisible(), false);
    assert.equal(await qwen4.isVisible(), false);
    assert.equal(await page.locator('.pack-group:not([hidden])').count(), 0);
    assert.equal(await empty.isVisible(), true);

    await page.locator('[data-catalog-filter="qwen38"]').click();
    assert.equal(await empty.isVisible(), true);
    await search.fill('');
    assert.equal(await empty.isVisible(), false);
    assert.equal(await qwen38.isVisible(), true);
    assert.equal(await qwen36.isVisible(), false);
    assert.equal(await qwen4.isVisible(), false);
    assert.equal(await qwen38.locator('.pack-group:not([hidden])').count(), 7);

    await page.locator('[data-catalog-filter="all"]').click();
    assert.equal(await qwen38.isVisible(), true);
    assert.equal(await qwen36.isVisible(), true);
    assert.equal(await qwen4.isVisible(), true);
    assert.deepEqual(
      await qwen38.locator('.pack-group').evaluateAll((groups) => groups.map((group) => group.open)),
      [true, false, false, false, false, false, false],
    );
    assert.equal(await qwen36.locator('.pack-group').first().evaluate((el) => el.open), true);
    assert.equal(await qwen4.locator('.pack-group').first().evaluate((el) => el.open), true);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test('catalog: expand and collapse controls and pack groups', { skip, timeout: 60000 }, async () => {
  const { context, page, errors } = await openPage();
  try {
    await page.locator('.catalog-details > summary').click();
    const toggle = page.locator('[data-expand-all="catalog"]');
    const expandLabel = toggle.locator('[data-expand-label]');
    const collapseLabel = toggle.locator('[data-collapse-label]');
    const details = page.locator('.catalog details');

    assert.equal(await details.count(), 12);
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    assert.equal(await expandLabel.isVisible(), true);
    assert.equal(await collapseLabel.isVisible(), false);
    assert.equal((await details.evaluateAll((items) => items.filter((item) => item.open))).length, 6);

    const coder = page.locator('#qwen38 .pack-group').filter({
      has: page.locator('h4', { hasText: /^Coder/ }),
    });
    await coder.locator('summary').click();
    assert.equal(await coder.evaluate((el) => el.open), true);
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');

    await toggle.click();
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
    assert.equal(await expandLabel.isVisible(), false);
    assert.equal(await collapseLabel.isVisible(), true);
    assert.ok((await details.evaluateAll((items) => items.map((item) => item.open))).every(Boolean));

    await toggle.click();
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    assert.equal(await expandLabel.isVisible(), true);
    assert.equal(await collapseLabel.isVisible(), false);
    assert.ok((await details.evaluateAll((items) => items.map((item) => item.open))).every((open) => !open));

    const familySummary = page.locator('#qwen38 > summary');
    await familySummary.click();
    assert.equal((await details.evaluateAll((items) => items.filter((item) => item.open))).length, 1);
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test('FAQ: answers open and close individually and with the section control', { skip, timeout: 60000 }, async () => {
  const { context, page, errors } = await openPage();
  try {
    const details = page.locator('.faq-list details');
    const toggle = page.locator('[data-expand-all="faq"]');

    assert.equal(await details.count(), 10);
    assert.deepEqual(
      await details.evaluateAll((items) => items.map((item) => item.open)),
      [true, false, false, false, false, false, false, false, false, false],
    );
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');

    await details.nth(1).locator('summary').click();
    assert.equal(await details.nth(1).evaluate((el) => el.open), true);
    assert.equal(await details.nth(0).evaluate((el) => el.open), true);
    await details.nth(0).locator('summary').click();
    assert.equal(await details.nth(0).evaluate((el) => el.open), false);

    await toggle.click();
    assert.ok((await details.evaluateAll((items) => items.map((item) => item.open))).every(Boolean));
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
    assert.equal(await toggle.locator('[data-collapse-label]').isVisible(), true);

    await toggle.click();
    assert.ok((await details.evaluateAll((items) => items.map((item) => item.open))).every((open) => !open));
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    assert.equal(await toggle.locator('[data-expand-label]').isVisible(), true);

    const third = details.nth(2);
    await third.locator('summary').focus();
    await page.keyboard.press('Enter');
    assert.equal(await third.evaluate((el) => el.open), true);
    assert.equal(await third.locator('p').isVisible(), true);
    assert.match(await third.locator('p').textContent(), /supported families/i);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test('gallery: lightbox opens, navigates with buttons and keys, and returns focus', { skip, timeout: 60000 }, async () => {
  const { context, page, errors } = await openPage();
  try {
    const links = page.locator('[data-lightbox]');
    const dialog = page.locator('[data-lightbox-dialog]');
    const image = dialog.locator('[data-lightbox-image]');
    const caption = dialog.locator('[data-lightbox-caption]');
    const count = dialog.locator('[data-lightbox-count]');

    assert.equal(await links.count(), 6);
    assert.equal(await dialog.getAttribute('aria-labelledby'), 'lightbox-caption');
    assert.equal(await dialog.getAttribute('role'), null);

    await links.nth(0).click();
    assert.equal(await dialog.evaluate((el) => el.open), true);
    assert.match(await image.getAttribute('src'), /app-settings\.png$/);
    assert.equal(await image.getAttribute('alt'), 'Make it yours');
    assert.equal(await caption.textContent(), 'Make it yours');
    assert.equal(await count.textContent(), '1 / 6');
    assert.equal(await page.evaluate(() => document.activeElement?.hasAttribute('data-lightbox-close')), true);

    await dialog.locator('[data-lightbox-next]').click();
    assert.match(await image.getAttribute('src'), /app-skills\.png$/);
    assert.equal(await image.getAttribute('alt'), 'Skills that trigger');
    assert.equal(await count.textContent(), '2 / 6');

    await page.keyboard.press('ArrowRight');
    assert.match(await image.getAttribute('src'), /app-tools\.png$/);
    assert.equal(await count.textContent(), '3 / 6');
    await page.keyboard.press('ArrowLeft');
    assert.match(await image.getAttribute('src'), /app-skills\.png$/);
    assert.equal(await count.textContent(), '2 / 6');

    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('[data-lightbox-dialog]').open);
    await page.waitForFunction(() => document.activeElement?.hasAttribute('data-lightbox'));
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('href')?.endsWith('app-settings.png')), true);

    await links.nth(2).click();
    assert.equal(await count.textContent(), '3 / 6');
    await dialog.locator('[data-lightbox-close]').click();
    await page.waitForFunction(() => !document.querySelector('[data-lightbox-dialog]').open);
    await page.waitForFunction(() => document.activeElement?.getAttribute('href')?.endsWith('app-tools.png'));
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test('navigation: section links, active state, back-to-top and the fixed download bar', { skip, timeout: 60000 }, async () => {
  const { context, page, errors } = await openPage();
  try {
    const bar = page.locator('[data-download-bar]');
    const header = page.locator('[data-header]');

    assert.equal(await bar.evaluate((el) => getComputedStyle(el).position), 'fixed');
    assert.equal(await bar.evaluate((el) => getComputedStyle(el).bottom), '0px');
    assert.equal(
      await page.evaluate(() => parseFloat(getComputedStyle(document.body).paddingBottom)),
      await bar.evaluate((el) => el.getBoundingClientRect().height),
    );
    // The bar matches the visitor's system: a direct installer link whose
    // label names the same system, never the other system's file.
    const barCta = bar.locator('.download-bar__cta');
    const barHref = await barCta.getAttribute('href');
    const barLabel = await barCta.textContent();
    if (barHref.endsWith('-windows-x64-setup.exe')) {
      assert.match(barHref, new RegExp(`/releases/download/v${release.version}/Nostroma-${release.version}-windows-x64-setup\\.exe$`));
      assert.match(barLabel, /Download for Windows/);
    } else if (barHref.endsWith('-linux-x86_64.AppImage')) {
      assert.match(barHref, new RegExp(`/releases/download/v${release.version}/Nostroma-${release.version}-linux-x86_64\\.AppImage$`));
      assert.match(barLabel, /Download for Linux/);
    } else {
      assert.equal(barHref, '#install');
      assert.match(barLabel, /See install options/);
    }

    // When the hardware check finds no pack, the bar stops pushing a
    // download and sends the visitor back to the check instead.
    await page.locator('[data-advisor-ram]').selectOption('16');
    await page.locator('[data-advisor-gpu]').selectOption('none');
    await page.waitForFunction(
      () => document.querySelector('.download-bar__cta')?.getAttribute('href') === '#check',
    );
    assert.match(await barCta.textContent(), /Check your hardware first/);
    await page.locator('[data-advisor-ram]').selectOption('48');
    await page.locator('[data-advisor-gpu]').selectOption('nvidia:24');
    await page.waitForFunction(
      (href) => document.querySelector('.download-bar__cta')?.getAttribute('href') === href,
      barHref,
    );
    assert.equal(await page.locator('.desktop-nav').isVisible(), true);
    assert.equal(await page.locator('[data-menu-toggle]').isVisible(), false);

    await page.locator('.desktop-nav a[href="#models"]').click();
    await page.waitForFunction(() => location.hash === '#models');
    await page.waitForFunction(() => document.querySelector('.desktop-nav a[aria-current="location"]')?.getAttribute('href') === '#models');
    assert.equal(await page.locator('.desktop-nav a[href="#models"]').evaluate((el) => el.classList.contains('is-active')), true);
    const modelsTop = await page.locator('#models').evaluate((el) => Math.round(el.getBoundingClientRect().top));
    assert.ok(modelsTop >= 0 && modelsTop < 220, `#models top was ${modelsTop}`);
    assert.notEqual(await page.locator('[data-scroll-progress]').evaluate((el) => el.style.transform), 'scaleX(0)');
    assert.equal(await header.evaluate((el) => el.classList.contains('is-scrolled')), true);

    await page.locator('.desktop-nav a[href="#install"]').click();
    await page.waitForFunction(() => location.hash === '#install');
    await page.waitForFunction(() => document.querySelector('.desktop-nav a[aria-current="location"]')?.getAttribute('href') === '#install');
    assert.equal(await page.locator('.desktop-nav a[href="#install"]').evaluate((el) => el.classList.contains('is-active')), true);

    await bar.locator('.download-bar__verify').click();
    await page.waitForFunction(() => location.hash === '#verify');
    const verifyTop = await page.locator('#verify').evaluate((el) => Math.round(el.getBoundingClientRect().top));
    assert.ok(verifyTop >= 0 && verifyTop < 220, `#verify top was ${verifyTop}`);
    assert.equal(await page.locator('[data-verify-status]').isVisible(), true);

    await page.locator('.desktop-nav a[href="#releases"]').click();
    await page.waitForFunction(() => location.hash === '#releases');
    await page.waitForFunction(() => document.querySelector('.desktop-nav a[aria-current="location"]')?.getAttribute('href') === '#releases');
    const releasesTop = await page.locator('#releases').evaluate((el) => Math.round(el.getBoundingClientRect().top));
    assert.ok(releasesTop >= 0 && releasesTop < 220, `#releases top was ${releasesTop}`);
    assert.equal(await page.locator('.release-card').count(), 3);
    assert.equal(await page.locator('.release-system:not(.release-system--head)').count(), 8);
    assert.equal(await page.locator('.release-changes li').count(), 5);
    assert.equal(await page.locator('.release-limits__list li').count(), 5);
    assert.equal((await page.locator('.release-card--current .release-number').textContent()).trim(), release.version);
    assert.equal((await page.locator('.release-card .release-number').nth(1).textContent()).trim(), release.nextVersion);
    assert.equal((await page.locator('.release-card .release-number').nth(2).textContent()).trim(), release.engine);
    assert.equal(
      await page.locator('.release-links a').getAttribute('href'),
      `https://github.com/${release.repository}/blob/main/docs/release-notes-${release.nextVersion}.md`,
    );

    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.waitForFunction(() => !document.querySelector('[data-to-top]').hidden);
    await page.locator('[data-to-top]').click();
    await page.waitForFunction(() => window.scrollY < 5);
    await page.waitForFunction(() => document.querySelector('[data-to-top]').hidden === true);
    assert.equal(await header.evaluate((el) => el.classList.contains('is-scrolled')), false);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test('advisor: recommends a pack for Apple Silicon and Intel Arc from the documented limits', { skip, timeout: 60000 }, async () => {
  const { context, page, errors } = await openPage();
  try {
    const ram = page.locator('[data-advisor-ram]');
    const gpu = page.locator('[data-advisor-gpu]');
    const memory = page.locator('[data-advisor-memory]');
    const speed = page.locator('[data-advisor-speed]');
    const link = page.locator('[data-advisor-link]');

    await ram.selectOption('64');
    await gpu.selectOption('nvidia:16');
    await page.waitForFunction(() => document.querySelector('[data-advisor-pack]')?.textContent === 'IQ3_S');
    assert.match(await page.locator('[data-advisor-note]').textContent(), /Qwen4-35B-A3B/);

    await gpu.selectOption('nvidia:24');
    await page.waitForFunction(() => document.querySelector('[data-advisor-pack]')?.textContent === 'IQ3_S');
    assert.doesNotMatch(await page.locator('[data-advisor-note]').textContent(), /Qwen4-35B-A3B/);

    await gpu.selectOption('apple');
    await page.waitForFunction(() => document.querySelector('[data-advisor-pack]')?.textContent === 'Q2_0');
    assert.equal((await memory.textContent()).trim(), 'Fits in memory');
    assert.equal((await speed.textContent()).trim(), 'Normal');
    assert.equal(await link.getAttribute('data-pack-name'), 'Q2_0');
    assert.match(await page.locator('[data-advisor-note]').textContent(), /source build/);

    await ram.selectOption('48');
    await page.waitForFunction(() => document.querySelector('[data-advisor-pack]')?.textContent === 'Gyro-S');
    assert.equal((await memory.textContent()).trim(), 'Fits in memory');
    assert.equal((await speed.textContent()).trim(), 'Slower fallback');
    assert.equal(await link.getAttribute('data-pack-name'), 'Gyro-S');

    await ram.selectOption('32');
    await gpu.selectOption('intel:12');
    await page.waitForFunction(() => document.querySelector('[data-advisor-pack]')?.textContent === 'IQ1_M');
    assert.equal((await memory.textContent()).trim(), 'Fits in low-RAM mode');
    assert.equal((await speed.textContent()).trim(), 'Much slower');
    assert.equal(await link.getAttribute('href'), '#qwen38');
    assert.equal(await link.getAttribute('data-pack-name'), 'IQ1_M');

    await gpu.selectOption('intel:16');
    await page.waitForFunction(() => document.querySelector('[data-advisor-pack]')?.textContent === 'IQ1_M');

    await gpu.selectOption('intel:24');
    await page.waitForFunction(() => document.querySelector('[data-advisor-pack]')?.textContent === 'Q2_0');
    assert.equal((await memory.textContent()).trim(), 'Fits in low-RAM mode');
    assert.equal(await link.getAttribute('data-pack-name'), 'Q2_0');
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test('verify: local SHA-256 check matches Windows and Linux files and reports a mismatch', { skip, timeout: 60000 }, async () => {
  const windowsFile = Buffer.from('nostroma windows installer fixture');
  const linuxFile = Buffer.from('nostroma linux appimage fixture');
  const digest = (buffer) => createHash('sha256').update(buffer).digest('hex');
  const data = {
    ...release,
    windows: { ...release.windows, sha256: digest(windowsFile) },
    linux: { ...release.linux, sha256: digest(linuxFile) },
  };
  const { context, page, errors } = await openPage({ releaseData: data });
  try {
    const input = page.locator('[data-verify-file]');
    const status = page.locator('[data-verify-status]');

    assert.equal(await page.locator('[data-verify-expected]').textContent(), data.windows.sha256);
    await input.setInputFiles({
      name: 'Nostroma-0.2.16-windows-x64-setup.exe',
      mimeType: 'application/octet-stream',
      buffer: windowsFile,
    });
    await page.waitForFunction(() => document.querySelector('[data-verify-status]')?.dataset.state === 'match');
    assert.equal(await page.locator('[data-verify-computed]').textContent(), data.windows.sha256);
    assert.equal(await page.locator('[data-verify-reference]').textContent(), data.windows.sha256);
    assert.equal(await page.locator('[data-verify-result]').isVisible(), true);
    assert.match(await status.textContent(), /^Match\./);

    await input.setInputFiles({
      name: 'Nostroma-0.2.16-linux-x86_64.AppImage',
      mimeType: 'application/octet-stream',
      buffer: linuxFile,
    });
    await page.waitForFunction(
      (hash) =>
        document.querySelector('[data-verify-status]')?.dataset.state === 'match' &&
        document.querySelector('[data-verify-reference]')?.textContent === hash,
      data.linux.sha256,
    );
    assert.equal(await page.locator('[data-verify-computed]').textContent(), data.linux.sha256);
    assert.equal(await page.locator('[data-verify-filename]').textContent(), 'Nostroma-0.2.16-linux-x86_64.AppImage');

    await input.setInputFiles({
      name: 'Nostroma-0.2.16-linux-x86_64.AppImage',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from('tampered fixture'),
    });
    await page.waitForFunction(() => document.querySelector('[data-verify-status]')?.dataset.state === 'mismatch');
    assert.equal(await page.locator('[data-verify-reference]').textContent(), data.linux.sha256);
    assert.match(await status.textContent(), /^No match\./);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test('mobile menu: focus management, Escape, link navigation and desktop resize', { skip, timeout: 60000 }, async () => {
  const { context, page, errors } = await openPage({ viewport: { width: 390, height: 844 } });
  try {
    const button = page.locator('[data-menu-toggle]');
    const menu = page.locator('#site-menu');

    assert.equal(await button.isVisible(), true);
    assert.equal(await page.locator('.desktop-nav').isVisible(), false);
    assert.equal(await button.getAttribute('aria-expanded'), 'false');
    assert.equal(await menu.isVisible(), false);

    await button.click();
    assert.equal(await button.getAttribute('aria-expanded'), 'true');
    assert.equal(await button.getAttribute('aria-label'), 'Close menu');
    assert.equal(await menu.isVisible(), true);
    assert.equal(await page.evaluate(() => document.body.classList.contains('menu-open')), true);
    assert.equal(await page.evaluate(() => document.querySelector('main').hasAttribute('inert')), true);
    assert.equal(await page.evaluate(() => document.querySelector('.site-footer').hasAttribute('inert')), true);
    await page.waitForFunction(() => document.activeElement?.getAttribute('href') === '#check');

    await button.focus();
    await page.keyboard.press('Shift+Tab');
    await page.waitForFunction(() => document.activeElement?.textContent?.includes('View on GitHub'));
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement?.hasAttribute('data-menu-toggle')), true);

    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.querySelector('#site-menu').hidden === true);
    assert.equal(await button.getAttribute('aria-expanded'), 'false');
    assert.equal(await button.getAttribute('aria-label'), 'Open menu');
    assert.equal(await page.evaluate(() => document.body.classList.contains('menu-open')), false);
    assert.equal(await page.evaluate(() => document.querySelector('main').hasAttribute('inert')), false);
    assert.equal(await page.evaluate(() => document.activeElement?.hasAttribute('data-menu-toggle')), true);

    await button.click();
    await menu.locator('a[href="#models"]').click();
    await page.waitForFunction(() => document.querySelector('#site-menu').hidden === true);
    await page.waitForFunction(() => location.hash === '#models');
    await page.waitForFunction(
      () => document.querySelector('.mobile-menu nav a[aria-current="location"]')?.getAttribute('href') === '#models',
    );
    assert.equal(await page.evaluate(() => document.body.classList.contains('menu-open')), false);
    const modelsTop = await page.locator('#models').evaluate((el) => Math.round(el.getBoundingClientRect().top));
    assert.ok(modelsTop >= 0 && modelsTop < 220, `#models top was ${modelsTop}`);
    assert.equal(
      await page.locator('.mobile-menu nav a[href="#models"]').evaluate((el) => el.classList.contains('is-active')),
      true,
    );

    await button.click();
    assert.equal(await menu.isVisible(), true);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.waitForFunction(() => document.querySelector('#site-menu').hidden === true);
    assert.equal(await button.getAttribute('aria-expanded'), 'false');
    assert.equal(await page.evaluate(() => document.querySelector('main').hasAttribute('inert')), false);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test('accessibility: structure, labels, ARIA, skip link, contrast and reduced motion', { skip, timeout: 60000 }, async () => {
  const { context, page, errors } = await openPage();
  try {
    const audit = await page.evaluate(() => {
      const hidden = (el) => {
        if (el.closest('[hidden]') || el.closest('dialog:not([open])')) return true;
        const style = getComputedStyle(el);
        return style.display === 'none' || style.visibility === 'hidden';
      };
      const ids = [...document.querySelectorAll('[id]')].map((el) => el.id);
      const duplicateIds = [...new Set(ids.filter((id, index) => ids.indexOf(id) !== index))];
      const imagesWithoutAlt = [...document.images]
        .filter((img) => !img.hasAttribute('alt'))
        .map((img) => img.getAttribute('src') || '');
      const accessibleName = (el) =>
        (el.getAttribute('aria-label') || el.getAttribute('title') || el.innerText || el.textContent || '')
          .replace(/\s+/g, ' ')
          .trim();
      const visibleControls = [...document.querySelectorAll('a[href], button, select, input')].filter((el) => !hidden(el));
      const unnamedControls = visibleControls
        .filter((el) => !accessibleName(el))
        .map((el) => el.outerHTML.slice(0, 120));
      const unlabeledFields = [...document.querySelectorAll('input, select')]
        .filter(
          (el) =>
            !hidden(el) &&
            !el.getAttribute('aria-label') &&
            !el.getAttribute('aria-labelledby') &&
            !el.labels?.length,
        )
        .map((el) => el.outerHTML.slice(0, 120));

      const brokenAriaRefs = [];
      for (const el of document.querySelectorAll('[aria-labelledby], [aria-controls], [aria-describedby]')) {
        for (const attribute of ['aria-labelledby', 'aria-controls', 'aria-describedby']) {
          for (const id of (el.getAttribute(attribute) || '').split(/\s+/).filter(Boolean)) {
            if (!document.getElementById(id)) brokenAriaRefs.push(`${attribute}=${id}`);
          }
        }
      }

      const headingLevels = [...document.querySelectorAll('h1, h2, h3, h4, h5, h6')].map((heading) =>
        Number(heading.tagName[1]),
      );
      const headingJumps = headingLevels
        .map((level, index) => ({ level, previous: headingLevels[index - 1] }))
        .filter((item) => item.previous !== undefined && item.level > item.previous + 1)
        .map((item) => `h${item.previous}->h${item.level}`);
      const unlabeledSections = [...document.querySelectorAll('main > section')]
        .filter((section) => {
          const labelledby = section.getAttribute('aria-labelledby');
          return !section.getAttribute('aria-label') && !(labelledby && document.getElementById(labelledby));
        })
        .map((section) => section.id || '(no id)');

      const landmarks = {
        main: document.querySelectorAll('main').length,
        banner: document.querySelectorAll('.site-header').length,
        contentinfo: document.querySelectorAll('.site-footer').length,
      };
      const unlabeledNavs = [...document.querySelectorAll('nav')].filter(
        (nav) => !nav.getAttribute('aria-label') && !nav.getAttribute('aria-labelledby'),
      ).length;

      const reveal = {
        pending: document.querySelectorAll('.will-reveal').length,
        notVisible: [...document.querySelectorAll('[data-reveal]')].filter(
          (el) => !el.classList.contains('is-visible'),
        ).length,
        scrollBehavior: getComputedStyle(document.documentElement).scrollBehavior,
      };

      const parseColor = (value) => {
        const match = String(value).match(/rgba?\(([^)]+)\)/);
        if (!match) return null;
        const parts = match[1].split(/[\s,/]+/).filter(Boolean).map(Number);
        return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 };
      };
      const composite = (foreground, background) => ({
        r: foreground.r * foreground.a + background.r * (1 - foreground.a),
        g: foreground.g * foreground.a + background.g * (1 - foreground.a),
        b: foreground.b * foreground.a + background.b * (1 - foreground.a),
        a: 1,
      });
      const effectiveBackground = (el) => {
        const layers = [];
        let node = el;
        while (node) {
          const color = parseColor(getComputedStyle(node).backgroundColor);
          if (color && color.a > 0) {
            layers.push(color);
            if (color.a === 1) break;
          }
          node = node.parentElement;
        }
        let base = { r: 255, g: 255, b: 255, a: 1 };
        for (let index = layers.length - 1; index >= 0; index -= 1) {
          base = composite(layers[index], base);
        }
        return base;
      };
      const luminance = (color) => {
        const channel = (value) => {
          const normalized = value / 255;
          return normalized <= 0.03928 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
        };
        return 0.2126 * channel(color.r) + 0.7152 * channel(color.g) + 0.0722 * channel(color.b);
      };
      const contrastRatio = (foreground, background) => {
        const first = luminance(foreground);
        const second = luminance(background);
        return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
      };
      const contrastSelectors = [
        '.hero-lead',
        '.fit-note',
        '.catalog-search__input',
        '.catalog-chip',
        '.download-bar__label',
        '.download-bar__verify',
        '.download-bar__cta',
        '.verify-copy',
        '.release-head .lede',
        '.release-card__copy',
        '.release-tag--wait',
        '.release-changes p',
        '.release-limits__list li',
        '.footer-bottom',
      ];
      const contrast = contrastSelectors.map((selector) => {
        const el = document.querySelector(selector);
        if (!el) return { selector, missing: true };
        const style = getComputedStyle(el);
        const foreground = parseColor(style.color);
        const background = effectiveBackground(el);
        const fontSize = parseFloat(style.fontSize);
        const weight = Number.parseInt(style.fontWeight, 10) || 400;
        const large = fontSize >= 24 || (fontSize >= 18.66 && weight >= 700);
        return {
          selector,
          ratio: Number(contrastRatio(foreground, background).toFixed(2)),
          minimum: large ? 3 : 4.5,
        };
      });

      return {
        duplicateIds,
        imagesWithoutAlt,
        unnamedControls,
        unlabeledFields,
        brokenAriaRefs,
        headingJumps,
        h1Count: document.querySelectorAll('h1').length,
        unlabeledSections,
        landmarks,
        unlabeledNavs,
        reveal,
        contrast,
      };
    });

    assert.deepEqual(audit.duplicateIds, []);
    assert.deepEqual(audit.imagesWithoutAlt, []);
    assert.deepEqual(audit.unnamedControls, []);
    assert.deepEqual(audit.unlabeledFields, []);
    assert.deepEqual(audit.brokenAriaRefs, []);
    assert.deepEqual(audit.headingJumps, []);
    assert.equal(audit.h1Count, 1);
    assert.deepEqual(audit.unlabeledSections, []);
    assert.deepEqual(audit.landmarks, { main: 1, banner: 1, contentinfo: 1 });
    assert.equal(audit.unlabeledNavs, 0);
    assert.equal(audit.reveal.pending, 0);
    assert.equal(audit.reveal.notVisible, 0);
    assert.equal(audit.reveal.scrollBehavior, 'auto');
    for (const item of audit.contrast) {
      assert.equal(item.missing, undefined, `${item.selector} is missing`);
      assert.ok(
        item.ratio >= item.minimum,
        `${item.selector} contrast is ${item.ratio}, below ${item.minimum}`,
      );
    }

    await page.keyboard.press('Tab');
    await page.waitForFunction(
      () => {
        const el = document.activeElement;
        return el?.classList.contains('skip-link') && el.getBoundingClientRect().top >= 0;
      },
      null,
      { timeout: 2000 },
    );
    const skipLink = await page.evaluate(() => {
      const el = document.activeElement;
      const style = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      return {
        className: typeof el.className === 'string' ? el.className : '',
        top: Math.round(rect.top),
        outlineStyle: style.outlineStyle,
        outlineWidth: style.outlineWidth,
      };
    });
    assert.match(skipLink.className, /\bskip-link\b/);
    assert.ok(skipLink.top >= 0 && skipLink.top < 100, `skip link top was ${skipLink.top}`);
    assert.notEqual(skipLink.outlineStyle, 'none');
    assert.notEqual(skipLink.outlineWidth, '0px');

    await page.keyboard.press('Enter');
    await page.waitForFunction(() => location.hash === '#main');
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'main');
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});
