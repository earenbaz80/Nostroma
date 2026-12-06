/**
 * Nono's eight states, opened and measured the same way by contrast.mjs and
 * motion.mjs, plus the checking arc in the place a person meets it: the
 * Settings catalogue.
 *
 * The page is src/dev/nono-stage.tsx, served by the dev server at
 * /nono-stage.html. It mounts the real component once per state, so both scripts
 * look at what the app draws rather than at a copy of the stylesheet. The
 * catalogue is the dialog itself, opened through chat's settings.
 *
 * What is measured here is the pair of things that can quietly disappear:
 *
 *  - **The rim.** The eye is white, which is 1.05:1 against the light theme's
 *    page; the hairline of ink around it is the only thing that makes the shape
 *    visible, so it is held at 3:1 (WCAG 1.4.11) against what is behind it.
 *  - **The halo.** A cue's offer adds a glow — and must add it, not replace the
 *    rim, which is what happened when the rule was written as the glow alone:
 *    exactly the light theme where the offer matters most.
 */
import { join } from 'node:path';
import { installColour } from './colour.mjs';

export const NONO_THEMES = ['light', 'dark'];

export const nonoStageUrl = (base, theme) => `${base}/nono-stage.html?theme=${theme}`;

/**
 * Open the stage for one theme. `reducedMotion` stops the idle blink and the
 * breathing, which is what the contact sheet wants: a still face, so a reader
 * compares rim and halo rather than catching one of them mid-blink.
 */
export async function openNonoStage(browser, base, theme, { reducedMotion = false } = {}) {
  const page = await browser.newPage({
    viewport: { width: 1180, height: 720 },
    reducedMotion: reducedMotion ? 'reduce' : 'no-preference',
  });
  await page.goto(nonoStageUrl(base, theme), { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-nono-state] .nono__eye', { timeout: 20000 });
  /* The page sets the theme from the URL before CSS; if it did not take, every
     ratio below would be measured in the other theme and still look plausible. */
  const taken = await page.evaluate(() => document.documentElement.dataset.theme);
  if (taken !== theme) throw new Error(`the stage opened in ${taken ?? 'no'} theme, not ${theme}`);
  await installColour(page);
  await page.waitForTimeout(250);
  return page;
}

/**
 * The rim and the halo of every tile, read from the browser's own computed
 * style. Colours are composited before they are compared: the rim is half ink,
 * which only has a ratio once it is laid over the eye it sits inside.
 */
export function measureNono(page) {
  return page.evaluate(() => {
    const { parse, over, ratio, shadows, shadowsOf } = window.nostromaColour;
    const under = parse(getComputedStyle(document.body).backgroundColor);

    /* The check tile is measured by `measureNonoArc`, not here: its boundary is
       the arc outside the pair, and the eye's rim alone would not say whether a
       reader can see it. */
    return [...document.querySelectorAll('[data-nono-state]:not([data-nono-state="check"])')].flatMap((tile) => {
      const eye = tile.querySelector('.nono__eye');
      if (!eye) return [];
      const style = getComputedStyle(eye);
      const fill = parse(style.backgroundColor);
      const parts = shadows(style.boxShadow);
      /* The rim is the inset ring: no blur, a pixel of spread. The halo is the
         part that is not inset. */
      const rimPart = parts.find((part) => /\binset\b/.test(part) && shadowsOf(part)[2] === 0 && shadowsOf(part)[3] > 0);
      /* The failed reply is the one state whose shape is not the eye: its two
         crosses are the shape, and the rule turns the eye's rim off on purpose,
         because a hairline around a square nobody can see would identify
         nothing. So the boundary measured there is the cross itself, the
         palette's red against the page, which is what a reader sees. */
      const bar = tile.dataset.nonoState === 'oops' ? parse(getComputedStyle(eye, '::before').backgroundColor) : null;
      const glowPart = parts.find((part) => !/\binset\b/.test(part) && shadowsOf(part)[2] > 0);
      /* The colour comes first in the serialisation, and parse() (scripts/colour.mjs)
         reads every form Chrome prints for it: rgb, color(srgb ...) and the oklab
         an animated color-mix computes to, which is the light theme's breathing
         rim while a reply streams. */
      const colour = (part) => parse(part ?? '');
      const rim = colour(rimPart);
      const glow = colour(glowPart);
      return [{
        state: tile.dataset.nonoState,
        offer: tile.querySelector('.nono')?.dataset.offer === 'true',
        page: under && `rgb(${Math.round(under.r)}, ${Math.round(under.g)}, ${Math.round(under.b)})`,
        /* The eye's own fill, for context: white on the light page is 1.05:1 by
           design, which is why the rim is the thing that carries the shape. */
        fill: fill && ratio(fill, under),
        rim: bar && under ? ratio(bar.a < 1 ? over(bar, under) : bar, under) : rim && fill ? ratio(over(rim, fill), under) : null,
        rimKept: !!rimPart || !!bar,
        /* Which shape carries the boundary, so the report says what it measured. */
        shape: bar ? 'cross' : 'rim',
        halo: !!glowPart,
        /* Reported, not enforced: a white glow on the cream page cannot reach
           any ratio, and it is not the thing that identifies the shape. */
        haloSeen: glow && under ? ratio(over(glow, under), under) : null,
      }];
    });
  });
}

/**
 * The checking arc's own paint: the `::before` hairline around the pair, read
 * from the browser and composited over the page behind the face. The arc is 78%
 * of `--ns-accent-text`, so the token's own value is not the colour a reader
 * sees; this measures the mix Chrome actually paints. It is a state, so it is
 * held at 3:1 (WCAG 1.4.11), the same bar as the eye's rim.
 */
export function measureNonoArc(page) {
  return page.evaluate(() => {
    const { parse, over, ratio } = window.nostromaColour;
    const tile = document.querySelector('[data-nono-state="check"]');
    const eyes = tile?.querySelector('.nono__eyes');
    if (!eyes) return null;
    const declared = parse(getComputedStyle(eyes, '::before').backgroundColor);
    const under = parse(getComputedStyle(document.body).backgroundColor);
    if (!declared || !under) return null;
    const paint = declared.a < 1 ? over(declared, under) : declared;
    return {
      ratio: ratio(paint, under),
      alpha: declared.a,
      paint: `rgb(${Math.round(paint.r)}, ${Math.round(paint.g)}, ${Math.round(paint.b)})`,
      page: `rgb(${Math.round(under.r)}, ${Math.round(under.g)}, ${Math.round(under.b)})`,
    };
  });
}

/**
 * The same arc, on the surface where a person meets it: Settings → Reading &
 * focus. The stage's page backdrop is not the tile's, and the tile's surface
 * (`--ns-surface-2`) is the token most likely to be retuned, so this is the
 * pairing that would quietly fall under 3:1 while the stage still passed. The
 * catalogue is opened the way scripts/nono-gallery.mjs opens it: chat, its
 * settings, the Nono row, the sheet.
 */
export async function openNonoCatalogue(browser, base, theme) {
  const page = await browser.newPage({ viewport: { width: 1180, height: 1000 } });
  await page.goto(`${base}/#/chat`, { waitUntil: 'domcontentloaded' });
  /* prefs.theme is what Settings writes and what the store reads on load. */
  await page.evaluate((value) => {
    const key = 'nostroma.prefs.v2';
    let prefs = {};
    try { prefs = JSON.parse(localStorage.getItem(key) ?? '{}') ?? {}; } catch { prefs = {}; }
    localStorage.setItem(key, JSON.stringify({ ...prefs, theme: value }));
  }, theme);
  await page.goto(`${base}/#/chat?settings=1`, { waitUntil: 'domcontentloaded' });
  await page.reload({ waitUntil: 'domcontentloaded' });
  /* The opener is found by where it sits, not by its label, which is translated. */
  const opener = page.locator('#settings-panel-Appearance details:has(.settings-subgroup) .field__control:not(.field__control--wide) button.st-btn');
  await opener.first().waitFor({ timeout: 20000 });
  await opener.first().click();
  await page.waitForSelector('.nono-settings__expression .nono[data-check]', { timeout: 20000 });
  const taken = await page.evaluate(() => document.documentElement.dataset.theme);
  if (taken !== theme) throw new Error(`the catalogue opened in ${taken ?? 'no'} theme, not ${theme}`);
  await installColour(page);
  await page.waitForTimeout(250);
  return page;
}

/**
 * The checking arc read from the catalogue's tile. Its paint is composited over
 * the tile's *own* background stack, not over the page: the figure paints
 * `--ns-surface-2`, so that is what sits behind the hairline. A missing tile is
 * a gap in the evidence, and the caller fails on it rather than skipping the
 * row.
 */
export function measureNonoArcInCatalogue(page) {
  return page.evaluate(() => {
    const { parse, over, ratio } = window.nostromaColour;
    const tile = [...document.querySelectorAll('.nono-settings__expression')].find((figure) => figure.querySelector('.nono[data-check]'));
    const eyes = tile?.querySelector('.nono__eyes');
    if (!eyes) return null;
    const declared = parse(getComputedStyle(eyes, '::before').backgroundColor);
    /* The same stack contrast.mjs composites for text: translucent ancestors
       until one is opaque, then laid over the page from the bottom up. */
    const stack = [];
    let node = eyes;
    while (node) {
      const colour = parse(getComputedStyle(node).backgroundColor);
      if (colour && colour.a > 0) stack.push(colour);
      if (colour && colour.a === 1) break;
      node = node.parentElement;
    }
    if (!stack.length || stack[stack.length - 1].a < 1) stack.push({ r: 255, g: 255, b: 255, a: 1 });
    let under = stack[stack.length - 1];
    for (let i = stack.length - 2; i >= 0; i -= 1) under = over(stack[i], under);
    if (!declared) return null;
    const paint = declared.a < 1 ? over(declared, under) : declared;
    return {
      ratio: ratio(paint, under),
      alpha: declared.a,
      paint: `rgb(${Math.round(paint.r)}, ${Math.round(paint.g)}, ${Math.round(paint.b)})`,
      under: `rgb(${Math.round(under.r)}, ${Math.round(under.g)}, ${Math.round(under.b)})`,
    };
  });
}

/** Save the stage as a contact sheet and say where it went. */
export async function shootNonoStage(page, dir, theme) {
  const path = join(dir, `nono-states-${theme}.png`);
  await page.screenshot({ path });
  return path;
}
