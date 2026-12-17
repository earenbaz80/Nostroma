// Captures the web page in its states, at four widths and in both themes, so a
// change to the page's sheets can be compared again at any time.
//
// It serves serve/web on a free local port, answers /health and /api/requests with
// fixed data, freezes the clock and the page's timers, and takes one picture per
// state and theme. The page's JavaScript is not touched.
//
// Usage:
//   node serve/web/scripts/capture-web.mjs --out .shots/web-after
//   node serve/web/scripts/capture-web.mjs --out .shots/web-before --rev 8ddaba84^
//   node serve/web/scripts/capture-web.mjs --width 768 --theme dark --state monitor
//
// Options: --out <dir> (.shots/web), --rev <commit> (serve app.css and
// nostroma.css from that commit instead of the working tree), --width <px> (all
// four: 1280, 768, 390 and 360), --theme both|light|dark, --state both|chat|monitor|
// about|images|drawer, --port <n> (free port), --check (fail on a page error,
// a missing capture or a PNG whose size does not match the viewport).
//
// To compare two commits, run it twice into two folders and compare pixel by pixel:
//
//   node serve/web/scripts/capture-web.mjs --out .shots/a
//   node serve/web/scripts/capture-web.mjs --out .shots/b --rev HEAD~1
//   python -c "from PIL import Image; import numpy as np, glob, os; \
//     [print(os.path.basename(p), int((np.abs(np.asarray(Image.open(p).convert('RGB'), dtype=np.int16) - \
//      np.asarray(Image.open(os.path.join('.shots/b', os.path.basename(p))).convert('RGB'), dtype=np.int16)).max(axis=2) > 0).sum())) \
//      for p in sorted(glob.glob('.shots/a/*.png'))]"
//
// It needs Chrome and Playwright. It uses the copy in apps/host when the one on
// the path is missing. Set CHROME_PATH to point at another Chrome.
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, existsSync } from "node:fs";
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
const out = normalize(join(REPO, option("out", ".shots/web")));
const rev = option("rev", "");
const onlyWidth = Number(option("width", 0));
const themePick = option("theme", "both");
const statePick = option("state", "both");
const portArg = Number(option("port", 0));
const check = args.includes("--check");

const TYPES = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8", ".json": "application/json",
  ".svg": "image/svg+xml", ".woff2": "font/woff2", ".png": "image/png",
};
// The sheets a commit can supply, so a before/after pair needs no checkout.
const FROM_REV = new Set(["app.css", "nostroma.css"]);

const HEALTH = { model: "Qwen3.8-Flash-Next", image_generation: true, images: true, loaded: true, auto_load: true };
const REQUESTS = { requests: [], loaded: true, auto_load: true };

function serve() {
  const fromRev = (name) => execFileSync("git", ["show", `${rev}:serve/web/${name}`], { cwd: REPO, encoding: "utf8" });
  const server = createServer((req, res) => {
    const path = decodeURIComponent((req.url || "/").split("?")[0]);
    if (path === "/health") { res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(HEALTH)); return; }
    if (path.startsWith("/api/requests")) { res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(REQUESTS)); return; }
    const name = path.startsWith("/web/") ? path.slice("/web/".length) : path.slice(1);
    const file = name === "" ? "index.html" : name;
    let body;
    if (rev && FROM_REV.has(file)) body = Buffer.from(fromRev(file));
    else {
      const full = normalize(join(ROOT, file));
      if (!full.startsWith(ROOT) || !existsSync(full)) { res.writeHead(404).end("not found"); return; }
      body = readFileSync(full);
    }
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

const FREEZE = "*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}";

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

mkdirSync(out, { recursive: true });
const widths = [[1280, 900], [768, 900], [390, 800], [360, 800]].filter(([w]) => !onlyWidth || w === onlyWidth);
const themes = themePick === "both" ? ["light", "dark"] : [themePick];
const states = ["chat", "monitor", "about", "images", "drawer"];
const wanted = statePick === "both" ? states : states.filter((s) => s === statePick);
if (!widths.length) throw new Error(`--width ${onlyWidth} is not one of 1280, 768, 390, 360.`);
if (!wanted.length) throw new Error(`--state ${statePick} is not one of ${states.join(", ")}.`);

let shots = 0;
const problems = [];
for (const [width, height] of widths) {
  for (const theme of themes) {
    const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: theme });
    const page = await ctx.newPage();
    const label = `${width}-${theme}`;
    page.on("pageerror", (error) => problems.push(`${label}: pageerror: ${error.message}`));
    await page.clock.setFixedTime(new Date("2026-12-14T15:41:08Z"));
    await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "load" });
    await page.waitForTimeout(2500);   // the first health poll lands here, before the timers stop
    await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
    await page.evaluate(() => {
      // nothing may rewrite the page later: stop its timers and hold the server's word
      const noTimer = () => 0;
      window.setInterval = noTimer;
      window.setTimeout = noTimer;
      document.getElementById("pill").dataset.state = "idle";
      document.getElementById("pill-text").textContent = "IDLE";
      const unload = document.getElementById("unload-btn");
      unload.textContent = "Load";
      unload.disabled = false;
      document.getElementById("tab-btn-images").hidden = false;
      const s = document.getElementById("sidebar");
      if (s) { s.hidden = false; s.dataset.open = "true"; }
    });
    const shot = async (name) => {
      // the health poll keeps writing the pill while the page runs; set it last
      await page.evaluate(() => {
        document.getElementById("pill").dataset.state = "idle";
        document.getElementById("pill-text").textContent = "IDLE";
        const unload = document.getElementById("unload-btn");
        unload.textContent = "Load";
        unload.disabled = false;
      });
      await page.addStyleTag({ content: FREEZE });
      const file = join(out, `${width}-${theme}-${name}.png`);
      await page.screenshot({ path: file });
      if (check) {
        const data = readFileSync(file);
        const png = data.length >= 24 && data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
        if (!png) problems.push(`${label}-${name}: the capture is not a PNG`);
        else {
          const gotWidth = data.readUInt32BE(16), gotHeight = data.readUInt32BE(20);
          if (gotWidth !== width || gotHeight !== height) {
            problems.push(`${label}-${name}: captured ${gotWidth}x${gotHeight}, expected ${width}x${height}`);
          }
        }
      }
      shots++;
    };
    if (wanted.includes("chat")) await shot("chat");
    if (wanted.includes("monitor")) {
      await page.locator("#tab-btn-monitor").click();
      await page.waitForTimeout(300);
      await shot("monitor");
    }
    if (wanted.includes("about")) {
      await page.locator("#tab-btn-about").click();
      await page.waitForTimeout(300);
      await shot("about");
    }
    if (wanted.includes("images")) {
      await page.locator("#tab-btn-images").click();
      await page.waitForTimeout(300);
      await shot("images");
    }
    if (wanted.includes("drawer")) {
      await page.locator("#tab-btn-chat").click();
      await page.waitForTimeout(200);
      if (await page.locator("#sampling-btn").isVisible()) {
        await page.locator("#sampling-btn").click();
        await page.waitForTimeout(400);
        await shot("drawer");
      } else if (check) {
        problems.push(`${width}-${theme}: the Chat settings button was not visible, so the drawer was not captured`);
      }
    }
    await ctx.close();
  }
}
await browser.close();
server.close();
const expected = widths.length * themes.length * wanted.length;
if (check && shots !== expected) problems.push(`captured ${shots} of ${expected} expected images`);
if (check && problems.length) {
  console.error(`capture-web: ${problems.length} problem(s)`);
  for (const problem of problems) console.error(`  ${problem}`);
  process.exitCode = 1;
}
console.log(`${shots} capturas en ${out}${rev ? ` (hojas de ${rev})` : ""}${check && !problems.length ? " (check ok)" : ""}`);
