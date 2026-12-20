#!/usr/bin/env node
/**
 * Checks that the Nostroma brand is actually visible in the running app:
 * the N mark and the wordmark in the sidebar lockup, in light and dark themes.
 * It reads the rendered page, not the source: the image must load, the mark
 * and word must be inside the viewport and not covered, the word must have
 * enough contrast, and the mark's ink and accent colours must be painted.
 *
 *   NOSTROMA_URL=http://127.0.0.1:8791 node scripts/brand-visible.mjs
 */
import { chromium } from 'playwright-core';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { requireChromium } from './browser.mjs';
import { envVar } from '../server/env-compat.mjs';
import { installColour } from './colour.mjs';
import { waitForPaint, waitForScreen, waitForTheme } from './waits.mjs';

const BASE = envVar('URL') ?? 'http://localhost:5199';
const executablePath = requireChromium();
if (!executablePath) {
  console.error('No Chromium found. Set NOSTROMA_CHROME, or install Chrome, Edge or Chromium.');
  process.exit(2);
}

const hexToRgb = (hex) => ({
  r: Number.parseInt(hex.slice(1, 3), 16),
  g: Number.parseInt(hex.slice(3, 5), 16),
  b: Number.parseInt(hex.slice(5, 7), 16),
});

function markColours(theme) {
  const svg = readFileSync(join(import.meta.dirname, '..', 'public', 'brand', `nostroma-mark-${theme}.svg`), 'utf8');
  const fills = [...new Set([...svg.matchAll(/fill="(#[0-9a-fA-F]{6})"/g)].map((match) => match[1]))];
  if (fills.length !== 2) throw new Error(`nostroma-mark-${theme}.svg should have two fill colours, found ${fills.length}`);
  return { ink: hexToRgb(fills[0]), accent: hexToRgb(fills[1]) };
}

const browser = await chromium.launch({ executablePath, args: ['--no-sandbox', '--disable-gpu'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
await page.addInitScript(() => {
  try { localStorage.setItem('nostroma.app-tour.v1', 'done'); } catch {}
});
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));

async function applyTheme(theme) {
  await page.goto(`${BASE}/#/chat`, { waitUntil: 'domcontentloaded' });
  await page.evaluate((value) => {
    const key = 'nostroma.prefs.v2';
    let prefs = {};
    try { prefs = JSON.parse(localStorage.getItem(key) ?? '{}') ?? {}; } catch { prefs = {}; }
    localStorage.setItem(key, JSON.stringify({ ...prefs, theme: value, onboardingSeen: true }));
    localStorage.setItem('nostroma.app-tour.v1', 'done');
  }, theme);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitForTheme(page, theme);
}

const failures = [];
let passed = 0;

try {
  for (const theme of ['light', 'dark']) {
    await applyTheme(theme);
    await waitForScreen(page, '.nav__brand-lockup');
    await page.waitForFunction(() => {
      const image = document.querySelector('.nav__brand-lockup .brand__img');
      return !!image && image.complete && image.naturalWidth > 0;
    }, null, { timeout: 15000 });
    await page.addStyleTag({ content: '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}' });
    await installColour(page);
    /* The CRT overlay (scanlines and vignette) sits over the lockup and darkens
       the captured pixels, so the mark's own colours are read with the texture
       off, the same attribute Settings > CRT effect writes. */
    await page.evaluate(() => { document.documentElement.dataset.crt = 'off'; });
    await waitForPaint(page);

    const info = await page.evaluate(() => {
      const brand = document.querySelector('.nav__brand-lockup');
      const link = brand?.closest('.nav__brand');
      const image = brand?.querySelector('.brand__img');
      const word = brand?.querySelector('.brand__word');
      if (!brand || !image || !word) return { error: 'sidebar brand, mark image or wordmark is missing' };
      const { parse, over, ratio } = window.nostromaColour;
      const bgOf = (el) => {
        const stack = [];
        let n = el;
        while (n) {
          const color = parse(getComputedStyle(n).backgroundColor);
          if (color && color.a > 0) stack.push(color);
          if (color && color.a === 1) break;
          n = n.parentElement;
        }
        if (!stack.length || stack[stack.length - 1].a < 1) stack.push({ r: 255, g: 255, b: 255, a: 1 });
        let acc = stack[stack.length - 1];
        for (let i = stack.length - 2; i >= 0; i -= 1) acc = over(stack[i], acc);
        return acc;
      };
      const box = (el) => {
        const r = el.getBoundingClientRect();
        const s = getComputedStyle(el);
        return {
          x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom,
          display: s.display, visibility: s.visibility, opacity: Number(s.opacity),
        };
      };
      const brandBox = box(brand), imageBox = box(image), wordBox = box(word);
      const wordColor = parse(getComputedStyle(word).color);
      const bg = bgOf(brand);
      const hit = (r) => {
        const el = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        return !!el && brand.contains(el);
      };
      return {
        brandBox, imageBox, wordBox,
        imageSrc: image.getAttribute('src'),
        imageComplete: image.complete,
        imageNaturalWidth: image.naturalWidth,
        imageNaturalHeight: image.naturalHeight,
        wordText: (word.textContent || '').trim(),
        wordContrast: ratio(wordColor, bg),
        linkLabel: link?.getAttribute('aria-label') ?? '',
        imageHit: hit(imageBox), wordHit: hit(wordBox),
        theme: document.documentElement.dataset.theme ?? '',
      };
    });

    const problems = [];
    if (info.error) {
      problems.push(info.error);
    } else {
      if (info.theme !== theme) problems.push(`document theme is ${JSON.stringify(info.theme)}, expected ${JSON.stringify(theme)}`);
      if (!info.linkLabel.includes('Nostroma')) problems.push(`brand link label is ${JSON.stringify(info.linkLabel)}, expected it to name Nostroma`);
      if (info.imageSrc !== `/brand/nostroma-mark-${theme}.svg`) problems.push(`mark image is ${JSON.stringify(info.imageSrc)}, expected /brand/nostroma-mark-${theme}.svg`);
      if (!info.imageComplete || info.imageNaturalWidth < 1 || info.imageNaturalHeight < 1) problems.push('mark image did not load');
      if (info.wordText !== 'ostroma') problems.push(`wordmark is ${JSON.stringify(info.wordText)}, expected "ostroma"`);
      for (const [name, b, minW, minH] of [['brand', info.brandBox, 80, 20], ['mark', info.imageBox, 20, 20], ['word', info.wordBox, 30, 12]]) {
        if (b.display === 'none' || b.visibility === 'hidden' || b.opacity < 0.99) problems.push(`${name} is not visible (${b.display}/${b.visibility}/${b.opacity})`);
        if (b.width < minW || b.height < minH) problems.push(`${name} is too small (${b.width.toFixed(1)}x${b.height.toFixed(1)})`);
        if (b.x < 0 || b.y < 0 || b.right > 1280 || b.bottom > 900) problems.push(`${name} is outside the viewport (${b.x.toFixed(1)},${b.y.toFixed(1)} ${b.width.toFixed(1)}x${b.height.toFixed(1)})`);
      }
      if (!info.imageHit) problems.push('the mark is covered by another element');
      if (!info.wordHit) problems.push('the wordmark is covered by another element');
      if (info.wordContrast < 4.5) problems.push(`wordmark contrast is ${info.wordContrast}:1, below 4.5:1`);
    }

    let pixels = null;
    if (!info.error) {
      const colours = markColours(theme);
      const shot = await page.locator('.nav__brand-lockup').screenshot();
      pixels = await page.evaluate(async ({ dataUrl, ink, accent }) => {
        const image = new Image();
        image.src = dataUrl;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        const context = canvas.getContext('2d');
        context.drawImage(image, 0, 0);
        const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
        const near = (i, color) => Math.max(
          Math.abs(data[i] - color.r), Math.abs(data[i + 1] - color.g), Math.abs(data[i + 2] - color.b),
        ) <= 40;
        let inkCount = 0, accentCount = 0;
        for (let i = 0; i < data.length; i += 4) {
          if (near(i, ink)) inkCount += 1;
          if (near(i, accent)) accentCount += 1;
        }
        return { width: canvas.width, height: canvas.height, inkCount, accentCount };
      }, { dataUrl: `data:image/png;base64,${shot.toString('base64')}`, ink: colours.ink, accent: colours.accent });
      if (pixels.inkCount < 40) problems.push(`only ${pixels.inkCount} ink pixels painted`);
      if (pixels.accentCount < 15) problems.push(`only ${pixels.accentCount} accent pixels painted`);
    }

    if (problems.length) {
      failures.push(`${theme}: ${problems.join('; ')}`);
      console.log(`${theme}: FAIL — ${problems.join('; ')}`);
    } else {
      passed += 1;
      console.log(`${theme}: ok (mark ${info.imageBox.width.toFixed(0)}x${info.imageBox.height.toFixed(0)}, ink ${pixels.inkCount} px, accent ${pixels.accentCount} px, word contrast ${info.wordContrast})`);
    }
  }
} finally {
  await browser.close();
}

for (const error of errors) failures.push(`pageerror: ${error}`);
if (failures.length) {
  console.error(`\napp brand visible: ${failures.length} problem(s)`);
  for (const failure of failures) console.error(`  ${failure}`);
  process.exit(1);
}
console.log(`\napp brand visible: ${passed}/2 themes passed`);
