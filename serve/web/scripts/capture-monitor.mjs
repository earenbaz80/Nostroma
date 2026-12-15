// Captures monitor.html in both states and both themes, with sample data, so the
// look before and after the sheet can be compared again at any time.
//
// It serves serve/web on a free local port, answers /v1/status and /api/requests
// with fixed data, freezes the clock (the request times stay the same), and takes
// one picture per state and theme. "before" is the page without
// web/nostroma-monitor.css; "after" is the page as served. The page's JavaScript
// is not touched.
//
// Usage:
//   node serve/web/scripts/capture-monitor.mjs                    both states, both themes
//   node serve/web/scripts/capture-monitor.mjs --state before     one state
//   node serve/web/scripts/capture-monitor.mjs --theme dark       one theme
//   node serve/web/scripts/capture-monitor.mjs --out .shots/mon      another folder
//
// Options: --state both|before|after, --theme both|light|dark, --out <dir>,
// --width <px> (1280), --height <px> (1000), --port <n> (free port).
//
// It needs Chrome and Playwright. It uses the copy in apps/host when the one on
// the path is missing. Set CHROME_PATH to point at another Chrome.
import { createServer } from "node:http";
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
const state = option("state", "both");
const theme = option("theme", "both");
const out = normalize(join(REPO, option("out", ".shots/monitor")));
const width = Number(option("width", 1280));
const height = Number(option("height", 1000));
const portArg = Number(option("port", 0));

const TYPES = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8", ".json": "application/json",
  ".svg": "image/svg+xml", ".woff2": "font/woff2", ".png": "image/png",
};

function serve() {
  const server = createServer((req, res) => {
    const path = decodeURIComponent((req.url || "/").split("?")[0]);
    const name = path.startsWith("/web/") ? path.slice("/web/".length) : path.slice(1);
    const full = normalize(join(ROOT, name));
    if (!full.startsWith(ROOT) || !existsSync(full)) {
      res.writeHead(404).end("not found");
      return;
    }
    const body = readFileSync(full);
    res.writeHead(200, {
      "Content-Type": TYPES[extname(full)] || "application/octet-stream",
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

// The sample data. Times are fixed so two runs show the same clock.
const NOW = Math.floor(Date.parse("2026-12-14T15:41:08Z") / 1000);
const REQUESTS = [
  { id: "req_4821", path: "/v1/chat/completions", state: "completed", started_at: NOW - 240, wallclock_s: 14.2, stream: true, http_status: 200 },
  { id: "req_4820", path: "/v1/chat/completions", state: "error", started_at: NOW - 300, wallclock_s: 0.4, stream: false, http_status: 400 },
  { id: "req_4819", path: "/v1/messages", state: "generating", started_at: NOW - 8, wallclock_s: 3.1, stream: true },
  { id: "req_4818", path: "/v1/chat/completions", state: "queued", started_at: NOW - 380, wallclock_s: 6.8, stream: true, http_status: 200 },
];
const STATUS = { model: "Qwen3.8-Flash-Next · 127.0.0.1:8791/v1", loaded: true, auto_load: true, activity: { in_flight: 1 } };
const DETAIL = {
  ...REQUESTS[0], load_s: 2.1, queue_s: 0, first_token_s: 0.31,
  usage: { prompt_tokens: 1284, completion_tokens: 312 },
  timings: { predicted_per_second: 42.6 },
  response_format: "text",
  input: JSON.stringify({
    model: "qwen3.8-flash-next",
    stream: true,
    max_tokens: 512,
    messages: [
      { role: "system", content: "You answer in Spanish, in short sentences." },
      { role: "user", content: "Resumime el informe de ventas en tres números." },
    ],
  }, null, 2),
  output: "El trimestre cerró con 1.284.900 en ventas, un margen de 31,4 % y 2.118 pedidos.",
  reasoning: "", response: "", error: null,
};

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
const states = state === "both" ? ["before", "after"] : [state];
const themes = theme === "both" ? ["light", "dark"] : [theme];

try {
  for (const stateName of states) {
    for (const themeName of themes) {
      const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: themeName });
      await ctx.route("**/v1/status", (route) => route.fulfill({ json: STATUS }));
      await ctx.route("**/api/requests**", (route) => route.fulfill({
        json: route.request().url().includes("?id=") ? DETAIL : { requests: REQUESTS, loaded: true, auto_load: true },
      }));
      const page = await ctx.newPage();
      await page.clock.setFixedTime(new Date("2026-12-14T15:41:08Z"));
      await page.addInitScript((name) => { document.documentElement.dataset.theme = name; }, themeName);
      await page.goto(`http://127.0.0.1:${port}/monitor.html`, { waitUntil: "load" });
      await page.evaluate((name) => { document.documentElement.dataset.theme = name; }, themeName);
      if (stateName === "before") {
        await page.evaluate(() => document.querySelector('link[href*="nostroma-monitor.css"]')?.remove());
      }
      await page.waitForTimeout(1400);
      await page.locator(".request").first().click();
      await page.waitForTimeout(300);
      await page.addStyleTag({ content: FREEZE });
      const file = join(out, `monitor-${stateName}-${themeName}.png`);
      await page.screenshot({ path: file });
      console.log(`${stateName.padEnd(6)} ${themeName.padEnd(5)} ${file}`);
      await ctx.close();
    }
  }
} finally {
  await browser.close();
  server.close();
}
