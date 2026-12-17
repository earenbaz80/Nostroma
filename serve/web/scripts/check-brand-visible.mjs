// Checks that the Nostroma brand is actually visible on the server web page:
// the N mark and the wordmark in the header of index.html and monitor.html, in
// light and dark themes, at desktop and phone widths. It serves serve/web on a
// free local port with fixed answers for the page's polls, renders the page in
// Chromium, and checks the brand's box, colours, contrast and painted pixels.
//
// Usage:
//   node serve/web/scripts/check-brand-visible.mjs
//
// It needs Chrome and Playwright. It uses the copy in apps/host when the one on
// the path is missing. Set CHROME_PATH to point at another Chrome.
import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { COLOUR_SCRIPT } from "../../../apps/host/scripts/colour.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = normalize(join(HERE, ".."));
const REPO = normalize(join(ROOT, "..", ".."));

const TYPES = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8", ".json": "application/json",
  ".svg": "image/svg+xml", ".woff2": "font/woff2", ".png": "image/png",
};
const HEALTH = { model: "Qwen3.8-Flash-Next", image_generation: true, images: true, loaded: true, auto_load: true };
const REQUESTS = { requests: [], loaded: true, auto_load: true };
const STATUS = { model: "Qwen3.8-Flash-Next", loaded: true, auto_load: true, activity: { in_flight: 0 } };

function serve() {
  const server = createServer((req, res) => {
    const path = decodeURIComponent((req.url || "/").split("?")[0]);
    if (path === "/health") { res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(HEALTH)); return; }
    if (path === "/v1/status") { res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(STATUS)); return; }
    if (path.startsWith("/api/requests")) { res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(REQUESTS)); return; }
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
    server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port }));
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

const CASES = [
  { name: "chat", path: "/", width: 1280, height: 900, theme: "light", brand: ".ns-header__brand", mark: ".ns-header__mark", ink: ".ns-header__mark-ink", accent: ".ns-header__mark-accent", word: ".ns-header__word", label: "Nostroma", wordText: "ostroma", exactWord: true },
  { name: "chat", path: "/", width: 1280, height: 900, theme: "dark", brand: ".ns-header__brand", mark: ".ns-header__mark", ink: ".ns-header__mark-ink", accent: ".ns-header__mark-accent", word: ".ns-header__word", label: "Nostroma", wordText: "ostroma", exactWord: true },
  { name: "chat", path: "/", width: 390, height: 800, theme: "light", brand: ".ns-header__brand", mark: ".ns-header__mark", ink: ".ns-header__mark-ink", accent: ".ns-header__mark-accent", word: ".ns-header__word", label: "Nostroma", wordText: "ostroma", exactWord: true, expectWord: false },
  { name: "chat", path: "/", width: 390, height: 800, theme: "dark", brand: ".ns-header__brand", mark: ".ns-header__mark", ink: ".ns-header__mark-ink", accent: ".ns-header__mark-accent", word: ".ns-header__word", label: "Nostroma", wordText: "ostroma", exactWord: true, expectWord: false },
  { name: "monitor", path: "/monitor.html", width: 1280, height: 1000, theme: "light", brand: ".brand", mark: ".brand svg", ink: ".brand svg .ink", accent: ".brand svg .accent", word: ".brand", label: "Nostroma — local inference", wordText: "ostroma", exactWord: false },
  { name: "monitor", path: "/monitor.html", width: 1280, height: 1000, theme: "dark", brand: ".brand", mark: ".brand svg", ink: ".brand svg .ink", accent: ".brand svg .accent", word: ".brand", label: "Nostroma — local inference", wordText: "ostroma", exactWord: false },
  { name: "monitor", path: "/monitor.html", width: 390, height: 800, theme: "light", brand: ".brand", mark: ".brand svg", ink: ".brand svg .ink", accent: ".brand svg .accent", word: ".brand", label: "Nostroma — local inference", wordText: "ostroma", exactWord: false },
  { name: "monitor", path: "/monitor.html", width: 390, height: 800, theme: "dark", brand: ".brand", mark: ".brand svg", ink: ".brand svg .ink", accent: ".brand svg .accent", word: ".brand", label: "Nostroma — local inference", wordText: "ostroma", exactWord: false },
];

const pw = await playwright();
const chromium = pw.chromium || pw.default?.chromium;
if (!chromium) throw new Error("Playwright loaded but has no chromium launcher.");
const { server, port } = await serve();
const launch = { headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }) };
let browser;
try {
  browser = await chromium.launch(launch);
} catch (error) {
  server.close();
  if (!process.env.CHROME_PATH) throw new Error(`Chrome did not start: ${error.message}. Set CHROME_PATH to its file.`);
  throw error;
}

const failures = [];
let passed = 0;

try {
  for (const c of CASES) {
    const label = `${c.name} ${c.width} ${c.theme}`;
    const ctx = await browser.newContext({ viewport: { width: c.width, height: c.height }, colorScheme: c.theme });
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
    await page.addInitScript((theme) => {
      try { localStorage.setItem("nostroma.theme", theme); } catch {}
    }, c.theme);
    await page.goto(`http://127.0.0.1:${port}${c.path}`, { waitUntil: "load" });
    await page.waitForSelector(c.brand, { state: "visible", timeout: 10000 });
    await page.waitForTimeout(900);
    await page.evaluate((theme) => { document.documentElement.dataset.theme = theme; }, c.theme);
    await page.addStyleTag({ content: "*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}" });
    await page.addScriptTag({ content: COLOUR_SCRIPT });
    await page.waitForTimeout(100);

    const info = await page.evaluate(({ brandSel, markSel, inkSel, accentSel, wordSel, label, wordText, exactWord, expectWord }) => {
      const brand = document.querySelector(brandSel);
      const mark = document.querySelector(markSel);
      const inks = document.querySelectorAll(inkSel);
      const accents = document.querySelectorAll(accentSel);
      const word = document.querySelector(wordSel);
      if (!brand || !mark || !word) return { error: "brand, mark or word is missing" };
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
      const brandBox = box(brand), markBox = box(mark), wordBox = box(word);
      const inkColor = parse(getComputedStyle(inks[0] ?? mark).fill);
      const accentColor = parse(getComputedStyle(accents[0] ?? mark).fill);
      const wordColor = parse(getComputedStyle(word).color);
      const bg = bgOf(brand);
      const text = (brand.textContent || "").replace(/\s+/g, " ").trim();
      const wordVisible = expectWord ? (exactWord ? (word.textContent || "").trim() === wordText : text.includes(wordText)) : true;
      const center = (r) => [r.x + r.width / 2, r.y + r.height / 2];
      const hit = (r) => {
        const [x, y] = center(r);
        const el = document.elementFromPoint(x, y);
        return !!el && brand.contains(el);
      };
      return {
        brandBox, markBox, wordBox,
        role: brand.getAttribute("role"),
        ariaLabel: brand.getAttribute("aria-label"),
        text, wordVisible,
        inkCount: inks.length, accentCount: accents.length,
        inkColor, accentColor, wordColor, bg,
        inkContrast: ratio(inkColor, bg),
        accentContrast: ratio(accentColor, bg),
        wordContrast: ratio(wordColor, bg),
        markHit: hit(markBox), wordHit: hit(wordBox),
      };
    }, { brandSel: c.brand, markSel: c.mark, inkSel: c.ink, accentSel: c.accent, wordSel: c.word, label: c.label, wordText: c.wordText, exactWord: c.exactWord, expectWord: c.expectWord !== false });

    const problems = [];
    if (info.error) {
      problems.push(info.error);
    } else {
      if (info.role !== "img") problems.push(`role is ${JSON.stringify(info.role)}, expected "img"`);
      if (info.ariaLabel !== c.label) problems.push(`aria-label is ${JSON.stringify(info.ariaLabel)}, expected ${JSON.stringify(c.label)}`);
      const expectWord = c.expectWord !== false;
      if (!info.wordVisible) problems.push(`wordmark is not ${JSON.stringify(c.wordText)} (text: ${JSON.stringify(info.text)})`);
      if (info.inkCount !== 2 || info.accentCount !== 1) problems.push(`mark has ${info.inkCount} ink shapes and ${info.accentCount} accent shapes, expected 2 and 1`);
      const boxes = [["brand", info.brandBox, expectWord ? 40 : 16, 16], ["mark", info.markBox, 16, 14]];
      if (expectWord) boxes.push(["word", info.wordBox, 20, 10]);
      for (const [name, b, minW, minH] of boxes) {
        if (b.display === "none" || b.visibility === "hidden" || b.opacity < 0.99) problems.push(`${name} is not visible (${b.display}/${b.visibility}/${b.opacity})`);
        if (b.width < minW || b.height < minH) problems.push(`${name} is too small (${b.width.toFixed(1)}x${b.height.toFixed(1)})`);
        if (b.x < 0 || b.y < 0 || b.right > c.width || b.bottom > c.height) problems.push(`${name} is outside the viewport (${b.x.toFixed(1)},${b.y.toFixed(1)} ${b.width.toFixed(1)}x${b.height.toFixed(1)})`);
      }
      if (!info.markHit) problems.push("the mark is covered by another element");
      if (expectWord && !info.wordHit) problems.push("the wordmark is covered by another element");
      if (info.inkContrast < 3) problems.push(`ink contrast is ${info.inkContrast}:1, below 3:1`);
      if (info.accentContrast < 3) problems.push(`accent contrast is ${info.accentContrast}:1, below 3:1`);
      if (expectWord && info.wordContrast < 4.5) problems.push(`wordmark contrast is ${info.wordContrast}:1, below 4.5:1`);
    }

    let pixels = null;
    if (!info.error) {
      const shot = await page.locator(c.brand).screenshot();
      pixels = await page.evaluate(async ({ dataUrl, ink, accent }) => {
        const image = new Image();
        image.src = dataUrl;
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        const context = canvas.getContext("2d");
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
      }, { dataUrl: `data:image/png;base64,${shot.toString("base64")}`, ink: info.inkColor, accent: info.accentColor });
      if (pixels.inkCount < 40) problems.push(`only ${pixels.inkCount} ink pixels painted`);
      if (pixels.accentCount < 15) problems.push(`only ${pixels.accentCount} accent pixels painted`);
    }
    for (const error of errors) problems.push(error);

    if (problems.length) {
      failures.push(`${label}: ${problems.join("; ")}`);
      console.log(`${label}: FAIL — ${problems.join("; ")}`);
    } else {
      passed += 1;
      console.log(`${label}: ok (mark ${info.markBox.width.toFixed(0)}x${info.markBox.height.toFixed(0)}, ink ${pixels.inkCount} px, accent ${pixels.accentCount} px, contrast ${info.inkContrast}/${info.accentContrast}/${info.wordContrast})`);
    }
    await ctx.close();
  }
} finally {
  await browser.close();
  server.close();
}

if (failures.length) {
  console.error(`\nbrand visible: ${failures.length} of ${CASES.length} cases failed`);
  process.exit(1);
}
console.log(`\nbrand visible: ${passed}/${CASES.length} cases passed`);
