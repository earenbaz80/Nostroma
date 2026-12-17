// Walks the web page with the keyboard, so a change to the page's sheets or script
// can be checked again at any time: tab order, a visible focus ring on every
// control, the Chat settings panel open and closed, the arrows inside its option
// groups, and Escape.
//
// It also measures the ring of the amber buttons that the walk cannot reach
// (Generate, Save, Load model, Connect) and of the switches that are on, the theme
// switch included: the outline's contrast against the fill, the outer band's
// against what is behind it, and the two bands against each other, in both themes.
// No other script is needed for those numbers.
//
// It serves serve/web on a free local port, answers /health and /api/requests with
// fixed data, stops the page's timers, and runs the same walk at three widths and
// in both themes. The page's JavaScript is not modified, unless --inject adds a
// script for a test.
//
// Usage:
//   node serve/web/scripts/capture-keyboard.mjs --out .shots/kbd
//   node serve/web/scripts/capture-keyboard.mjs --width 390 --theme dark
//
// Options: --out <dir> (.shots/kbd), --width <px> (all three: 1280, 768 and 390, or
// any one width, for example 320), --theme both|light|dark, --port <n> (free port),
// --inject <file> (a script every page runs after it loads, to test a failure; see
// test-overflow-fixed.js and test-focus-stuck.js).
//
// It writes report.json (the tab order, the styles that change on focus, the ring
// measurements, the failures) and exits with code 1 when a run has a failure and one padded picture per control, focused and not,
// under clips/. To look at the ring, put the plain and focused pictures of one
// control side by side; they differ when the focus is visible. It also prints one
// line per measured ring, with its three contrasts.
//
// It needs Chrome and Playwright. It uses the copy in apps/host when the one on
// the path is missing. Set CHROME_PATH to point at another Chrome.
import { createServer } from "node:http";
import { inflateSync } from "node:zlib";
import { mkdirSync, readFileSync, existsSync, writeFileSync } from "node:fs";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = normalize(join(HERE, ".."));
const REPO = normalize(join(ROOT, "..", ".."));

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const out = normalize(join(REPO, option("out", ".shots/kbd")));
const onlyWidth = Number(option("width", 0));
const themePick = option("theme", "both");
const portArg = Number(option("port", 0));
const injectArg = option("inject", "");
const injectSource = injectArg ? readFileSync(normalize(join(REPO, injectArg)), "utf8") : "";

const TYPES = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8", ".json": "application/json",
  ".svg": "image/svg+xml", ".woff2": "font/woff2", ".png": "image/png",
};
const HEALTH = { model: "Qwen3.8-Flash-Next", image_generation: true, images: true, loaded: true, auto_load: true };

function serve() {
  const server = createServer((req, res) => {
    const path = decodeURIComponent((req.url || "/").split("?")[0]);
    if (path === "/health") { res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(HEALTH)); return; }
    if (path.startsWith("/api/requests")) { res.writeHead(200, { "Content-Type": "application/json" }).end('{"requests":[]}'); return; }
    const name = path.startsWith("/web/") ? path.slice("/web/".length) : path.slice(1);
    const file = name === "" ? "index.html" : name;
    const full = normalize(join(ROOT, file));
    if (!full.startsWith(ROOT) || !existsSync(full)) { res.writeHead(404).end("not found"); return; }
    const body = readFileSync(full);
    res.writeHead(200, {
      "Content-Type": TYPES[extname(file)] || "application/octet-stream",
      "Content-Length": body.length,
      "Cache-Control": "no-store",
    }).end(body);
  });
  return new Promise((resolve) => {
    server.listen(portArg, "127.0.0.1", () => resolve({ server, port: server.address().port }));
  });
}

async function playwright() {
  for (const id of ["playwright-core", "playwright"]) {
    try {
      return await import(id);
    } catch (_) { /* try the next one */ }
  }
  const local = join(REPO, "apps", "host", "node_modules", "playwright-core", "index.js");
  if (existsSync(local)) return import(`file:///${local.replace(/\\/g, "/")}`);
  throw new Error("Playwright is not installed. Install playwright-core, or run npm install in apps/host.");
}

// every element the keyboard can reach, with a stable number
const LIST = `(() => {
  const out = [];
  for (const el of document.querySelectorAll('button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])')) {
    const r = el.getBoundingClientRect();
    const st = getComputedStyle(el);
    if (r.width < 1 || r.height < 1 || st.visibility === 'hidden' || st.display === 'none') continue;
    if (el.tabIndex < 0) continue;   // a radio group is one Tab stop: its other options are -1
    el.dataset.kbi = String(out.length);
    out.push({ i: out.length, inside: !!el.closest('#drawer'), tag: el.tagName.toLowerCase(),
               id: el.id || null, role: el.getAttribute('role'), disabled: el.disabled === true,
               label: (el.getAttribute('aria-label') || (el.textContent || '').trim().slice(0, 30)) });
  }
  return out;
})()`;

// the styles that make focus visible, plus the box
const LOOK = `(() => { const a = document.activeElement; const st = a && a !== document.body ? getComputedStyle(a) : null;
  return { body: !st, kbi: st ? (a.dataset.kbi ?? null) : null, tag: st ? a.tagName.toLowerCase() : null, id: st ? (a.id || null) : null,
           inside: st ? !!a.closest('#drawer') : false, role: st ? a.getAttribute('role') : null,
           label: st ? (a.getAttribute('aria-label') || (a.textContent || '').trim().slice(0, 30)) : null,
           outline: st ? [st.outlineStyle, st.outlineWidth, st.outlineColor, st.outlineOffset].join(' ') : null,
           shadow: st ? st.boxShadow : null, border: st ? [st.borderTopWidth, st.borderTopColor].join(' ') : null }; })()`;

// styles of one numbered element, focused or not
const lookOf = (i) => `(() => { const el = document.querySelector('[data-kbi="${i}"]'); if (!el) return null;
  const st = getComputedStyle(el); return [st.outlineStyle, st.outlineWidth, st.outlineColor, st.outlineOffset, st.boxShadow, st.borderTopWidth, st.borderTopColor].join('|'); })()`;

// what sits outside the window, and whether the page scrolls sideways. A fixed
// element counts too. Only what hides on purpose is left out: the closed panel,
// which waits off the right edge, and anything hidden or transparent.
const OVERFLOW = `(() => {
  const vw = window.innerWidth;
  const bad = [];
  for (const el of document.querySelectorAll('body *')) {
    const drawer = el.closest('#drawer');
    if (drawer && drawer.dataset.open !== 'true') continue;
    if (el.closest('[hidden]')) continue;
    const st = getComputedStyle(el);
    if (st.visibility === 'hidden' || st.display === 'none' || Number(st.opacity) === 0) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    if (r.right > vw + 1 || r.left < -1) bad.push({ tag: el.tagName.toLowerCase(), id: el.id || null,
      cls: String(el.className || '').split(' ')[0] || null, fixed: st.position === 'fixed',
      left: Math.round(r.left), right: Math.round(r.right) });
  }
  return { innerWidth: vw, scrollWidth: document.documentElement.scrollWidth, offenders: bad.slice(0, 40) };
})()`;

const FREEZE = "*,*::before,*::after{animation:none!important;transition:none!important}";
const clipOf = async (page, loc, file) => {
  const box = await loc.boundingBox();
  if (!box) return false;
  const pad = 6;
  await page.screenshot({ path: file, clip: {
    x: Math.max(0, box.x - pad), y: Math.max(0, box.y - pad),
    width: box.width + pad * 2, height: box.height + pad * 2 } }).catch(() => {});
  return true;
};

// --- the ring: its colours, and the pixels it changes -----------------------

// the ring's colours, read from the element while it has the focus: the outline is
// the band on the fill, the first shadow is the band outside it, and the backdrop is
// the first parent that is not transparent
const ringStyle = (el) => {
  const parse = (s) => {
    const m = /rgba?\(([^)]*)\)/.exec(s || "");
    if (m) {
      const n = m[1].split(/[,/\s]+/).filter(Boolean).map(Number);
      return { r: n[0], g: n[1], b: n[2], a: n.length > 3 ? n[3] : 1 };
    }
    const c = /color\(srgb\s+([^)]*)\)/.exec(s || "");
    if (c) {
      const n = c[1].split(/[/\s]+/).filter(Boolean).map(Number);
      return { r: n[0] * 255, g: n[1] * 255, b: n[2] * 255, a: n.length > 3 ? n[3] : 1 };
    }
    return null;
  };
  const nameOf = (n) => (n.id ? `#${n.id}` : n.tagName.toLowerCase() + (n.classList[0] ? `.${n.classList[0]}` : ""));
  const st = getComputedStyle(el);
  const px = (st.boxShadow || "").match(/-?[\d.]+px/g);
  let backdrop = null;
  for (let n = el.parentElement; n && !backdrop; n = n.parentElement) {
    const c = parse(getComputedStyle(n).backgroundColor);
    if (c && c.a > 0) backdrop = { color: c, where: nameOf(n) };
  }
  return {
    tag: el.tagName.toLowerCase(), id: el.id || null,
    label: (el.getAttribute("aria-label") || (el.textContent || "").trim().slice(0, 24)),
    visible: st.visibility !== "hidden" && st.display !== "none" && el.getBoundingClientRect().width > 0,
    fill: parse(st.backgroundColor), fillWhere: nameOf(el),
    outline: { style: st.outlineStyle, width: parseFloat(st.outlineWidth) || 0, color: parse(st.outlineColor) },
    shadow: { text: st.boxShadow, color: parse(st.boxShadow), spread: px ? parseFloat(px[px.length - 1]) : 0 },
    backdrop,
  };
};

// WCAG relative luminance and contrast ratio of two sRGB colours
const luminance = ({ r, g, b }) => {
  const f = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
const contrast = (a, b) => {
  if (!a || !b) return null;
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

// Chrome writes the screenshots as 8-bit RGB or RGBA, not interlaced. Decoded here
// so the two crops can be compared pixel by pixel without another package.
function decodePng(buf) {
  let pos = 8, width = 0, height = 0, depth = 0, type = 0;
  const parts = [];
  while (pos + 8 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const kind = buf.toString("ascii", pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (kind === "IHDR") { width = data.readUInt32BE(0); height = data.readUInt32BE(4); depth = data[8]; type = data[9]; }
    else if (kind === "IDAT") parts.push(data);
    else if (kind === "IEND") break;
    pos += 12 + len;
  }
  if (depth !== 8 || (type !== 6 && type !== 2)) return null;
  const channels = type === 6 ? 4 : 3;
  const raw = inflateSync(Buffer.concat(parts));
  const stride = width * channels;
  const pixels = Buffer.alloc(stride * height);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? line[x - channels] : 0;
      const b = prev[x];
      const c = x >= channels ? prev[x - channels] : 0;
      if (filter === 1) line[x] = (line[x] + a) & 0xff;
      else if (filter === 2) line[x] = (line[x] + b) & 0xff;
      else if (filter === 3) line[x] = (line[x] + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) {
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        line[x] = (line[x] + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 0xff;
      }
    }
    line.copy(pixels, y * stride);
    prev = line;
  }
  return { width, height, channels, pixels };
}

// how many pixels differ between two crops; null when the two do not decode
const changedPixels = (a, b) => {
  const A = decodePng(a), B = decodePng(b);
  if (!A || !B || A.width !== B.width || A.height !== B.height) return null;
  let n = 0;
  for (let i = 0; i < A.pixels.length; i += A.channels) {
    if (A.pixels[i] !== B.pixels[i] || A.pixels[i + 1] !== B.pixels[i + 1] || A.pixels[i + 2] !== B.pixels[i + 2]) n++;
  }
  return n;
};

const DEFAULT_WIDTHS = [[1280, 900], [768, 900], [390, 800]];
const widths = onlyWidth ? [[onlyWidth, onlyWidth <= 420 ? 800 : 900]] : DEFAULT_WIDTHS;
const themes = themePick === "both" ? ["light", "dark"] : [themePick];
if (onlyWidth && (onlyWidth < 240 || onlyWidth > 3840)) throw new Error(`--width ${onlyWidth} is not a window width between 240 and 3840.`);
if (!["light", "dark"].includes(themePick) && themePick !== "both") throw new Error(`--theme ${themePick} is not both, light or dark.`);

const pw = await playwright();
const chromium = pw.chromium || pw.default?.chromium;
if (!chromium) throw new Error("Playwright loaded but has no chromium launcher.");
const { server, port } = await serve();
const launch = { headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }) };
let browser;
try {
  browser = await chromium.launch(launch);
} catch (error) {
  if (!process.env.CHROME_PATH) throw new Error(`Chrome did not start: ${error.message}. Set CHROME_PATH to its file.`);
  throw error;
}

mkdirSync(join(out, "clips"), { recursive: true });
const report = {};
const ringLines = [];
// the ten rings each run must measure: send, generate, save, apply, three switches, the theme switch,
// Load model and connect
const EXPECTED_RINGS = 10;

for (const [width, height] of widths) {
  for (const theme of themes) {
    const key = `${width}-${theme}`;
    const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: theme });
    const page = await ctx.newPage();
    const failures = [];
    // The page polls every second: a poll that lands during the run changes its pill and can
    // clip its header. Stopping the timers before the page starts keeps the poll from re-arming.
    await page.addInitScript(() => { window.setTimeout = () => 0; });
    await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "load" });
    await page.waitForTimeout(2500);
    await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
    await page.evaluate(() => {
      const noTimer = () => 0; window.setInterval = noTimer; window.setTimeout = noTimer;
      const pill = document.getElementById("pill"); pill.dataset.state = "idle";
      document.getElementById("pill-text").textContent = "IDLE";
      const u = document.getElementById("unload-btn"); u.textContent = "Load"; u.disabled = false;
      document.getElementById("tab-btn-images").hidden = false;
      const s = document.getElementById("sidebar"); if (s) { s.hidden = false; s.dataset.open = "true"; }
    });
    if (injectSource) await page.addScriptTag({ content: injectSource });
    await page.addStyleTag({ content: FREEZE });
    const overflowClosed = await page.evaluate(OVERFLOW);

    // ---- panel closed
    const closedList = await page.evaluate(LIST);
    for (const el of closedList.filter((e) => e.inside)) failures.push({ test: "the closed panel is in the tab order", detail: `${el.tag}#${el.id} "${el.label}"` });
    const plainStyle = {};
    for (const el of closedList.filter((e) => !e.inside)) {
      await page.locator(`[data-kbi="${el.i}"]`).scrollIntoViewIfNeeded();
      await page.evaluate(() => { document.activeElement?.blur(); });
      plainStyle[el.i] = await page.evaluate(lookOf(el.i));
      await clipOf(page, page.locator(`[data-kbi="${el.i}"]`), join(out, "clips", `${key}-closed-${el.i}-plain.png`));
    }
    await page.evaluate(() => { document.activeElement?.blur(); window.scrollTo(0, 0); });
    const order = [];
    for (let step = 0; step < closedList.length + 10; step++) {
      await page.keyboard.press("Tab");
      const a = await page.evaluate(LOOK);
      order.push(a);
      if (a.body) continue;
      if (a.inside) failures.push({ test: "the focus went into the closed panel", detail: `${a.tag}#${a.id} "${a.label}"` });
      if (a.kbi !== null) await clipOf(page, page.locator(`[data-kbi="${a.kbi}"]`), join(out, "clips", `${key}-closed-${a.kbi}-focus.png`));
    }
    // does a focused control look different from the same control unfocused?
    const flatFocus = {};
    for (const i of Object.keys(plainStyle)) {
      const el = page.locator(`[data-kbi="${i}"]`);
      if (!(await el.count())) continue;
      await el.evaluate((e) => e.focus());
      flatFocus[i] = await page.evaluate(lookOf(i));
    }
    await page.evaluate(() => { document.activeElement?.blur(); window.scrollTo(0, 0); });

    // ---- panel open
    await page.locator("#sampling-btn").focus();
    await page.keyboard.press("Enter");
    await page.waitForTimeout(500);
    const openState = await page.evaluate(() => ({
      open: document.getElementById("drawer").dataset.open,
      hidden: document.getElementById("drawer").getAttribute("aria-hidden"),
      width: Math.round(document.getElementById("drawer").getBoundingClientRect().width),
      expanded: document.getElementById("sampling-btn").getAttribute("aria-expanded"),
      controls: document.getElementById("sampling-btn").getAttribute("aria-controls"),
      inertMain: document.querySelector("main").inert === true,
      inertHeader: document.querySelector("header").inert === true,
      role: document.getElementById("drawer").getAttribute("role"),
      modal: document.getElementById("drawer").getAttribute("aria-modal"),
    }));
    const overflowOpen = await page.evaluate(OVERFLOW);
    for (const [when, o] of [["closed", overflowClosed], ["open", overflowOpen]]) {
      const shown = o.offenders.slice(0, 4).map((x) => `${x.tag}${x.id ? `#${x.id}` : x.cls ? `.${x.cls}` : ""} ${x.left}..${x.right}`).join(", ");
      if (o.scrollWidth > o.innerWidth + 1) failures.push({ test: `the page scrolls sideways with the panel ${when}`, detail: `${o.scrollWidth} > ${o.innerWidth}: ${shown}` });
      if (o.offenders.length) failures.push({ test: `something sits outside the window with the panel ${when}`, detail: `${o.offenders.length}: ${shown}` });
    }
    if (openState.open !== "true") failures.push({ test: "Enter did not open the panel", detail: JSON.stringify(openState) });
    // opening the panel puts the focus on its first control, not on the inert button
    const landed = await page.evaluate(LOOK);
    openState.focusAfterOpen = landed.id || landed.tag;
    if (!landed.inside) failures.push({ test: "opening the panel does not put the focus inside it", detail: JSON.stringify(landed) });
    const openList = await page.evaluate(LIST);
    const drawerList = openList.filter((e) => e.inside);

    const visited = landed.inside ? [landed] : [];
    const leaks = [];
    for (let step = 0; step < drawerList.length + 28; step++) {
      await page.keyboard.press("Tab");
      const a = await page.evaluate(LOOK);
      if (a.body) continue;
      visited.push(a);
      if (!a.inside && a.id !== "sampling-btn") leaks.push(`${a.tag}#${a.id} "${a.label}"`);
      if (a.inside && a.kbi !== null) await clipOf(page, page.locator(`[data-kbi="${a.kbi}"]`), join(out, "clips", `${key}-open-${a.kbi}-focus.png`));
    }
    if (leaks.length) failures.push({ test: "the focus left the open panel", detail: `${leaks.length} stops: ${leaks.slice(0, 3).join(", ")}` });
    const reached = new Set(visited.filter((v) => v.inside).map((v) => v.id || `${v.tag}:${v.label}`));
    for (const el of drawerList.filter((e) => !e.disabled)) {
      if (!reached.has(el.id || `${el.tag}:${el.label}`)) failures.push({ test: "a panel control was not reached with Tab", detail: `${el.tag}#${el.id} "${el.label}"` });
    }

    // a radio group is one Tab stop, and the arrows move the focus and choose inside it
    const arrows = [];
    for (const group of ["s-thinking", "s-busy"]) {
      const opts = page.locator(`#${group} button[role="radio"]`);
      if (!(await opts.count())) continue;
      await page.locator(`#${group} button[aria-checked="true"]`).focus();
      const seen = [];
      for (const key2 of ["ArrowRight", "ArrowRight", "ArrowLeft", "End", "Home"]) {
        await page.keyboard.press(key2);
        const st = await page.evaluate((id) => {
          const g = document.getElementById(id);
          return { on: [...g.children].findIndex((b) => b.getAttribute("aria-checked") === "true"),
                   focused: [...g.children].indexOf(document.activeElement),
                   stops: [...g.children].filter((b) => b.tabIndex >= 0).length };
        }, group);
        seen.push({ key: key2, ...st });
      }
      arrows.push({ group, steps: seen, ok: seen.every((x) => x.on === x.focused && x.stops === 1) });
      if (seen.some((x) => x.on !== x.focused || x.stops !== 1)) failures.push({ test: `the arrows do not move and choose in ${group}`, detail: JSON.stringify(seen) });
    }

    const openPlain = {};
    for (const el of drawerList) {
      const loc = page.locator(`[data-kbi="${el.i}"]`);
      await loc.scrollIntoViewIfNeeded();
      await page.evaluate(() => { document.activeElement?.blur(); });
      openPlain[el.i] = await page.evaluate(lookOf(el.i));
      await clipOf(page, loc, join(out, "clips", `${key}-open-${el.i}-plain.png`));
    }
    const openFocus = {};
    for (const el of drawerList) {
      await page.locator(`[data-kbi="${el.i}"]`).evaluate((e) => e.focus());
      openFocus[el.i] = await page.evaluate(lookOf(el.i));
    }

    // Escape from inside the panel
    await page.locator("#drawer-close").focus();
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
    const afterEscape = await page.evaluate(() => ({
      open: document.getElementById("drawer").dataset.open,
      hidden: document.getElementById("drawer").getAttribute("aria-hidden"),
      visibility: getComputedStyle(document.getElementById("drawer")).visibility,
      expanded: document.getElementById("sampling-btn").getAttribute("aria-expanded"),
      controls: document.getElementById("sampling-btn").getAttribute("aria-controls"),
      inertMain: document.querySelector("main").inert === true,
      inertHeader: document.querySelector("header").inert === true,
      role: document.getElementById("drawer").getAttribute("role"),
      modal: document.getElementById("drawer").getAttribute("aria-modal"),
      focus: (() => { const a = document.activeElement; return a ? `${a.tagName.toLowerCase()}#${a.id || ""}` : null; })(),
    }));
    if (afterEscape.open !== "false") failures.push({ test: "Escape did not close the panel", detail: JSON.stringify(afterEscape) });
    if (afterEscape.visibility !== "hidden") failures.push({ test: "the closed panel is still visible", detail: afterEscape.visibility });
    if (afterEscape.focus !== "button#sampling-btn") failures.push({ test: "Escape does not put the focus back on the button that opened the panel", detail: afterEscape.focus });

    for (let step = 0; step < 25; step++) {
      await page.keyboard.press("Tab");
      const a = await page.evaluate(LOOK);
      if (!a.body && a.inside) failures.push({ test: "the focus went into the panel after Escape", step, detail: `${a.tag}#${a.id}` });
    }

    // ---- the amber controls the walk cannot reach: their rings, and the two
    //      bands' contrast, so these numbers can be taken again without another script
    const rings = [];
    const reveal = (sel) => page.evaluate((s) => {
      for (const el of document.querySelectorAll(s)) {
        for (let n = el; n && n !== document.body; n = n.parentElement) if (n.hidden) n.hidden = false;
      }
    }, sel);

    const ringCase = async (pg, name, selector) => {
      // a programmatic focus only shows the ring when the last input was the keyboard
      await pg.keyboard.press("Tab");
      const count = await pg.locator(selector).count();
      if (!count) { failures.push({ test: `no ${name} control on the page`, detail: selector }); return; }

      for (let i = 0; i < count; i++) {
        const loc = pg.locator(selector).nth(i);
        const slug = `${key}-amber-${name.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}${count > 1 ? `-${i}` : ""}`;
        await loc.scrollIntoViewIfNeeded();
        await pg.evaluate(() => { document.activeElement?.blur(); });
        await pg.waitForTimeout(40);
        const box = await loc.boundingBox();
        const seen = await loc.evaluate(ringStyle);
        if (!box || !seen.visible) { failures.push({ test: `the ring of ${name} cannot be measured: it is not visible`, detail: selector }); continue; }
        const pad = 10;
        const area = { x: Math.max(0, Math.round(box.x - pad)), y: Math.max(0, Math.round(box.y - pad)),
                       width: Math.round(box.width + pad * 2), height: Math.round(box.height + pad * 2) };
        const plain = await pg.screenshot({ clip: area });
        writeFileSync(join(out, "clips", `${slug}-plain.png`), plain);
        // The page can disable the button again while the walk measures it, and a disabled
        // button cannot take the focus. Take it, and if it did not land, enable the button
        // and try again. If it never lands, that is a failure, not a missing ring.
        let focused = null, info = null;
        for (let attempt = 0; attempt < 3 && !info; attempt++) {
          const landed = await loc.evaluate((e) => { if (e.disabled) e.disabled = false; e.focus(); return document.activeElement === e; });
          if (!landed) { await pg.waitForTimeout(80); continue; }
          await pg.waitForTimeout(60);
          const shot = await pg.screenshot({ clip: area });
          const seenFocus = await loc.evaluate(ringStyle);
          const held = await loc.evaluate((e) => document.activeElement === e);
          if (!held) { await pg.waitForTimeout(80); continue; }
          focused = shot; info = seenFocus;
        }
        if (!focused || !info) { failures.push({ test: `the ring of ${name} cannot take the focus`, detail: selector }); continue; }
        writeFileSync(join(out, "clips", `${slug}-focus.png`), focused);

        // the ring exists only while the element has the focus, so the styles are read here
        const changed = changedPixels(plain, focused);
        const inner = contrast(info.outline.color, info.fill);
        const outer = contrast(info.shadow.color, info.backdrop?.color);
        const bands = contrast(info.outline.color, info.shadow.color);
        rings.push({ name, ...info, contrasts: { inner, outer, bands }, changed });
        ringLines.push(`${key} ${name}${count > 1 ? ` ${i}` : ""}: ` +
          `inner ${inner ? inner.toFixed(2) : "-"}  outer ${outer ? outer.toFixed(2) : "-"}  ` +
          `band ${bands ? bands.toFixed(2) : "-"}  pixels ${changed === null ? "-" : changed}`);

        if (info.outline.style === "none" || info.outline.width < 2) {
          failures.push({ test: `the ring of ${name} has no inner band`, detail: `${info.outline.style} ${info.outline.width}px` });
        }
        if (info.shadow.spread < 2) {
          failures.push({ test: `the ring of ${name} has no outer band`, detail: info.shadow.text });
        }
        for (const [what, value] of [["against the fill", inner], ["against the backdrop", outer], ["band against band", bands]]) {
          if (value === null || value < 3) failures.push({ test: `the ring of ${name} is under 3:1 ${what}`, detail: value === null ? "no colour" : value.toFixed(2) });
        }
        if (!changed) failures.push({ test: `the ring of ${name} does not change the picture`, detail: `${slug}: ${changed === null ? "the crops do not decode" : "the same pixels focused and not"}` });
      }
    };

    // the send button is measured while the chat keeps the page to itself: showing the
    // other views at once squeezes the chat, and the button leaves the window
    await ringCase(page, "send", "#send-btn");
    // the page's own views stay hidden until their tab is chosen; reveal the box, not the tab
    await reveal("#view-images");
    await reveal("#cfg-card");
    await ringCase(page, "generate", "#view-images #img-go");
    await ringCase(page, "save", "#cfg-save");

    // the panel's Apply, and every switch that is on inside it
    await page.locator("#sampling-btn").focus();
    await page.keyboard.press("Enter");
    await page.waitForTimeout(400);
    await reveal("#mcp-row");
    await reveal("#esp-row");
    await ringCase(page, "apply", "#s-apply");
    await ringCase(page, "switch", '.ns-drawer .ns-toggle[aria-checked="true"]');
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);

    // The theme switch is amber only while the page is dark, and that is the state it turns
    // on. It goes last: turning it on turns the page dark, so the rings measured after it
    // would keep the dark colours.
    await page.evaluate(() => {
      if (typeof setTheme === "function") setTheme("dark", false);
      document.documentElement.dataset.theme = "dark";
      document.getElementById("dark-toggle").setAttribute("aria-checked", "true");
    });
    await page.waitForTimeout(200);
    await ringCase(page, "theme-switch", "#dark-toggle");

    // the API Monitor is its own page: Load model and Connect live there
    const monitor = await ctx.newPage();
    // The page polls every 2 s, and each refresh disables "Load model" because the walk's
    // /health says the model is loaded. Stopping the timers before the page starts keeps
    // that poll from re-arming at all, so the button stays as the walk sets it.
    await monitor.addInitScript(() => { window.setTimeout = () => 0; });
    await monitor.goto(`http://127.0.0.1:${port}/monitor.html`, { waitUntil: "load" });
    await monitor.waitForTimeout(1200);
    await monitor.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
    await monitor.evaluate(() => {
      const noTimer = () => 0;
      window.setInterval = noTimer; window.setTimeout = noTimer;
      document.getElementById("load").disabled = false;
      document.getElementById("auth").hidden = false;
    });
    await monitor.addStyleTag({ content: FREEZE });
    if (injectSource) await monitor.addScriptTag({ content: injectSource });
    await ringCase(monitor, "load-model", "#load");
    await ringCase(monitor, "connect", "#auth button.primary");
    await monitor.close();

    report[key] = { closedCount: closedList.filter((e) => !e.inside).length, order, arrows, openState,
                    drawerCount: drawerList.length, leaks, afterEscape,
                    focusStyle: { closed: { plain: plainStyle, focused: flatFocus }, open: { plain: openPlain, focused: openFocus } },
                    overflow: { closed: overflowClosed, open: overflowOpen }, rings, failures };
    await ctx.close();
  }
}
await browser.close();
server.close();
writeFileSync(join(out, "report.json"), JSON.stringify(report, null, 2));
if (ringLines.length) console.log(ringLines.join("\n"));
for (const [key, r] of Object.entries(report)) {
  for (const when of ["closed", "open"]) {
    const o = r.overflow[when];
    console.log(`${key} panel ${when}: ${o.offenders.length} outside the window, scroll ${o.scrollWidth} of ${o.innerWidth}`);
  }
}
console.log(`${Object.keys(report).length} recorridos en ${out}`);
// a run that fails a check must fail the shell too, so a check can rely on the code:
// a failure in the list, something outside the window, or fewer rings than expected
const failed = Object.values(report).reduce((n, r) => n + r.failures.length, 0);
const outside = Object.values(report).reduce((n, r) => n + r.overflow.closed.offenders.length + r.overflow.open.offenders.length, 0);
const missing = Object.values(report).reduce((n, r) => n + Math.max(0, EXPECTED_RINGS - r.rings.length), 0);
if (failed) console.log(`${failed} fallas`);
if (outside) console.log(`${outside} fuera de la ventana`);
if (missing) console.log(`${missing} anillos menos de ${EXPECTED_RINGS}`);
if (failed || outside || missing) process.exitCode = 1;
