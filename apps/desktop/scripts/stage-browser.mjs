#!/usr/bin/env node
/**
 * Stage Playwright's MCP server as the installer's own `browser-mcp/` folder, apart from the DeepSeek Harness, so
 * Settings -> Tools can switch on the browser in an installer that carries no Harness.
 *
 *   node apps/desktop/scripts/stage-browser.mjs --src <built Harness checkout> [--out apps/desktop/src-tauri/resources/browser-mcp]
 *   node apps/desktop/scripts/stage-browser.mjs --src <a folder that already has node_modules with @playwright/mcp>
 *
 * The server and the two Playwright libraries it needs (about 20 MB) are copied as plain files from the checkout's
 * pnpm store, or from an already installed `node_modules` (an existing staged Harness copy, for example). The host
 * finds them at `<install>/browser-mcp/node_modules/@playwright/mcp/cli.js`
 * (server/agent/browser-probe.mjs). A build that cannot find them stops unless --allow-missing-browser is passed.
 */
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { browserRefusal, browserToolPlan, browserToolPlanFromModules, stageBrowserCopy } from './browser-tool.mjs';

const args = process.argv.slice(2);
const opt = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };
const srcArg = opt('src', process.env.NOSTROMA_HARNESS_SRC ?? '');
const out = resolve(opt('out', join(import.meta.dirname, '..', 'src-tauri', 'resources', 'browser-mcp')));
if (!srcArg) {
  console.error('Give --src <a built Harness checkout, or a folder with @playwright/mcp in node_modules>.');
  process.exit(2);
}
const src = resolve(srcArg);
const store = join(src, 'node_modules', '.pnpm');
const plan = existsSync(store) ? browserToolPlan(store) : browserToolPlanFromModules(src);
if (!plan.added) {
  const refusal = browserRefusal(plan, args);
  if (refusal) { console.error(refusal); process.exit(1); }
  console.warn(`browser tool server NOT staged, as asked: ${plan.reason}`);
  process.exit(0);
}
const staged = stageBrowserCopy(plan, out);
console.log(`browser tool server staged in ${staged.out}: ${staged.packages.map(p => `${p.name}@${p.version ?? '?'}`).join(', ')} (${(staged.bytes / 1048576).toFixed(1)} MiB, ${staged.files} files)`);
