/**
 * Scripted UI flows for verification screenshots.
 *
 *   node scripts/flow.mjs chat|setup|light
 */
import { chromium } from 'playwright-core';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { requireChromium } from './browser.mjs';
import { installColour } from './colour.mjs';
import { anchors } from './ui-anchors.mjs';
import { envVar } from '../server/env-compat.mjs';

const executablePath = requireChromium();

/* Required, the way every other script here reads it: a fallback to the dev
   server made the flows test that server's chats instead of the app being
   checked, and nobody noticed for weeks. */
const BASE = envVar('URL');
if (!BASE) {
  console.error('NOSTROMA_URL is required');
  process.exit(2);
}
const flow = process.argv[2] ?? 'chat';
const shots = resolve('.shots');
mkdirSync(shots, { recursive: true });

const browser = await chromium.launch({ executablePath, args: ['--no-sandbox', '--disable-gpu'] });
/** First run opens the tour over the shell; the flows drive the app itself. */
const openPage = async (options) => {
  const page = await browser.newPage(options);
  await page.addInitScript(() => localStorage.setItem('nostroma.app-tour.v1', 'done'));
  return page;
};
const page = await openPage({ viewport: { width: 1512, height: 1110 }, deviceScaleFactor: 1 });

const problems = [];

/** A flow that measures a missing screen exits 0 anyway, so a surface it expects
 *  is checked here: the message says what was missing and the flow fails. */
const fail = async (why) => {
  console.error(`FAIL — ${why}`);
  /* Playwright starts Chromium as a child of this process, and on Windows those
     children outlive process.exit: a red flow left a browser running. Close it
     first, then report the failure. */
  await browser.close().catch(() => {});
  process.exit(1);
};

/** Opt-in for measuring the shell with the restart banner on screen: starts the
 *  same failing restart the actionerror flow does, so the layout is read with the
 *  banner in it. A simulated host refuses first, so it needs a real one. */
async function showRestartError(page) {
  if (process.env.NOSTROMA_FLOW_RESTART_ERROR !== '1') {
    console.log('banner      : not asked for (NOSTROMA_FLOW_RESTART_ERROR is not 1)');
    return false;
  }
  // Only a real host can fail the restart: a simulated one refuses before it
  // reaches the host, so there is no failure to leave the banner.
  await page.keyboard.press('Meta+k');
  await page.waitForTimeout(400);
  await page.keyboard.type('restart', { delay: 25 });
  await page.waitForTimeout(500);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(2500);
  if (!(await page.locator('.verror').count())) {
    console.log('banner      : NOT raised — the restart did not fail here. A simulated host refuses it\n'
      + '              before the host, so measure this against a real one (NOSTROMA_REAL_ENGINE=1, no model).');
    return false;
  }
  return true;
}

page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
page.on('console', (m) => {
  if (m.type() !== 'error') return;
  problems.push(`console: ${m.text()}`);
});

const shot = async (name) => {
  await page.screenshot({ path: join(shots, `${name}.png`) });
  console.log(join(shots, `${name}.png`));
};

/** Skills is a Settings panel now: open Settings and choose its Skills tab. */
const openSkillsSettings = async (settle = 600) => {
  await page.goto(`${BASE}/#/settings`, { waitUntil: 'domcontentloaded' });
  const tab = page.locator(anchors.settings.tab('Skills'));
  await tab.waitFor({ state: 'visible', timeout: 20000 });
  await tab.click();
  await page.locator(`${anchors.settings.panel('Skills')} ${anchors.skills.search}`).waitFor({ state: 'visible', timeout: 20000 });
  if (settle) await page.waitForTimeout(settle);
};

await page.goto(`${BASE}/#/chat`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(1200);

if (flow === 'chat') {
  await page.click(anchors.navigation.newChat);
  await page.waitForTimeout(500);
  await page.fill('textarea', 'Explain what a KV cache does, in plain words');
  await page.waitForTimeout(200);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(2600);
  await shot('20-chat-streaming');
  await page.waitForTimeout(6000);
  await shot('21-chat-done');
  await page.goto(`${BASE}/#/monitor`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1600);
  await shot('22-monitor-after-chat');
  await page.goto(`${BASE}/#/serving`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1400);
  await shot('23-serving-with-requests');
}

if (flow === 'setup') {
  const next = () => page.getByRole('button', { name: 'Continue', exact: true }).first();
  await page.goto(`${BASE}/#/setup`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1800);
  await shot('40-setup-1-check');
  /* The wizard only offers "Continue" while it is still being worked through.
     Once setup is complete the host says so and the screen shows the finished
     path instead — so this flow reports that rather than timing out on a button
     that is correctly absent. */
  const state = await page.evaluate(async () => {
    const r = await fetch('/api/setup').then((x) => x.json());
    return { complete: r.complete };
  });
  if (state.complete) {
    console.log('setup is already complete on this host — the wizard shows its finished path.');
    console.log('The mid-wizard steps are not reachable without resetting it; see plan 09.');
    await browser.close();
    process.exit(0);
  }
  await next().click();
  await page.waitForTimeout(900);
  await shot('41-setup-2-model');
  await page.locator(anchors.model.versionCards, { hasText: 'Qwen · Q2_K' }).first().click();
  await page.waitForTimeout(400);
  await next().click();
  await page.waitForTimeout(800);
  await shot('42-setup-3-basics');
  await page.getByRole('button', { name: /Download & install/ }).click();
  await page.waitForTimeout(3400);
  await shot('43-setup-4-install');
  await page.waitForTimeout(17000);
  await shot('44-setup-4-done');
}

if (flow === 'tools') {
  await page.click(anchors.navigation.newChat);
  await page.waitForTimeout(500);
  await page.fill('textarea', 'Read the README in this workspace and summarise it for me');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(3200);
  await shot('70-tool-approval');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(700);
  await shot('71-tool-approved');
  await page.waitForTimeout(6000);
  await shot('72-tool-answered');
}

if (flow === 'addskill') {
  const calls = [];
  await page.route('**/api/skills/add', (r) => {
    calls.push(r.request().method());
    return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ cancelled: true }) });
  });
  await openSkillsSettings();

  await page.fill(anchors.skills.search, 'commit');
  await page.waitForTimeout(400);
  const typed = await page.inputValue(anchors.skills.search);
  await page.locator(anchors.skills.actions).getByRole('button', { name: 'Add skill' }).click();
  await page.waitForTimeout(1100);
  const after = await page.inputValue(anchors.skills.search);
  console.log('search box untouched:', after === typed, '<- the button used to clear it, and do nothing else');
  console.log('asks the host to add:', calls.length === 1, `(${calls[0] ?? 'no'} request)`);
  await shot('570-add-from-folder');
}

/* The file preview in the workspace: the dock's Files pane, which is where a
   file is read today. The old target, `.filepreview__body`, belonged to the
   workspace detail panel: no component in this tree renders it, so the flow
   reached nothing and died reading a null ratio. The pane lists whatever folder
   the app has, and a fresh install's folder is empty, so this flow brings its
   own: a temporary folder with one file, added to the host, opened in the pane,
   and removed again however the run ends. NOSTROMA_FLOW_WORKSPACE points it at a
   workspace that already exists instead (the prefix is the one every other
   variable here uses), and then nothing is created or removed. */
if (flow === 'filepreview') {
  const wanted = envVar('FLOW_WORKSPACE') ?? '';
  const pane = '#workbench-pane-files';
  let made = null;
  const removeMade = async () => {
    if (!made) return;
    const gone = made;
    made = null;
    await fetch(`${BASE}/api/workspaces/${encodeURIComponent(gone.id)}`, { method: 'DELETE' }).catch(() => { });
    rmSync(gone.dir, { recursive: true, force: true });
  };
  /** A folder with one file of known shape, in the host's workspace list, so the pane has something real to open. */
  const addMade = async () => {
    const dir = mkdtempSync(join(tmpdir(), 'flow-filepreview-'));
    const long = `A line long enough to have to wrap: ${Array(14).fill('word').join(' ')}`;
    writeFileSync(join(dir, 'notes.md'), `# Notes\n\n${long}\n\ndef greet(name):\n    return f"hello, {name}"\n`);
    const answer = await fetch(`${BASE}/api/workspaces`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path: dir }),
    });
    const saved = await answer.json().catch(() => null);
    if (!answer.ok || !saved?.id) {
      rmSync(dir, { recursive: true, force: true });
      throw new Error(`the host would not take a workspace: ${saved?.error ?? answer.status}`);
    }
    made = { id: saved.id, dir };
    return saved.name;
  };
  const target = wanted || await addMade();
  console.log('workspace         :', target, wanted ? '(yours, left as it was)' : '(made for this run, removed after it)');

  /* Its own page, from nothing: a visit to the launcher in this run closes the
     dock (`open: false` ends up in its store), and the dock would then never
     mount no matter what the flow asked for. */
  let view = null;
  try {
    view = await openPage({ viewport: { width: 1512, height: 1110 } });
    view.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    await view.addInitScript(() => localStorage.setItem('nostroma.workbench.v1', JSON.stringify({ open: true, tab: 'files' })));
    await view.goto(`${BASE}/#/chat`, { waitUntil: 'domcontentloaded' });
    /* The dock opens on the tab it last showed, and a pane that is not in front
       stays mounted but hidden: the Files tab is clicked, not assumed. */
    const filesTab = view.locator('#workbench-tab-files');
    await filesTab.waitFor({ state: 'visible', timeout: 20000 });
    await filesTab.click();
    await view.waitForSelector(`${pane} .files__split`, { state: 'visible', timeout: 20000 });
    await view.waitForTimeout(600);

  if (target) {
    /* The pane reads the workspaces the boot fetch brings back, which can land
       after the pane itself: the switch only exists once there are two, so it
       is waited for instead of read once. */
    const trigger = view.locator(`${pane} [aria-label="Workspace"]`);
    const appeared = await trigger.waitFor({ state: 'visible', timeout: 15000 }).then(() => true, () => false);
    if (!appeared) console.log(`the workspace chooser never showed, so "${target}" was not picked: it is either the only workspace or not in the list`);
    else {
      await trigger.click();
      await view.waitForTimeout(250);
      /* The menu's items carry `role=option`; the label text is also in the
         sidebar, and clicking that would open a chat instead of the folder. */
      const option = view.locator(`[role="option"]:has-text("${target}")`).first();
      if (!await option.count()) {
        console.log(`the workspace chooser has no "${target}": add that folder first, or run without NOSTROMA_FLOW_WORKSPACE and the flow makes its own`);
        process.exitCode = 1;
      } else {
        await option.click({ timeout: 5000 });
        await view.waitForTimeout(900);
      }
    }
  }

  await installColour(view);
  /* A workspace with no file is said plainly, not waited out: the click would
     sit for thirty seconds against a row that is not there. */
  const fileRows = view.locator(`${pane} .files__row:not(.files__row--dir)`);
  const rowCount = await fileRows.count();
  if (rowCount > 0) {
    await fileRows.first().click();
    await view.waitForSelector(`${pane} .files__text`, { timeout: 10000 });
    await view.waitForTimeout(200);
  }

  const read = () => view.evaluate(() => {
    const el = document.querySelector('#workbench-pane-files .files__text');
    if (!el) return null;
    // Installed by scripts/colour.mjs: the same parse/lum/ratio the contrast
    // probe uses, so this ratio and that one cannot drift apart.
    const { parse, ratio } = window.nostromaColour;
    const cs = getComputedStyle(el);
    const bg = parse(cs.backgroundColor);
    return {
      ratio: ratio(parse(cs.color), bg),
      bgRaw: cs.backgroundColor,
      colorRaw: cs.color,
      whiteSpace: cs.whiteSpace,
      clipped: el.scrollWidth - el.clientWidth,
      lines: el.textContent.split('\n').length,
      longest: Math.max(...el.textContent.split('\n').map((l) => l.length)),
    };
  });

  const before = await read();
  if (!before) {
    console.log(rowCount > 0
      ? 'the preview did not open: the editor is not in the pane after the file row was clicked'
      : 'no file to preview: the Files pane has no row to open. Point the host at a workspace with a file (NOSTROMA_FLOW_WORKSPACE names it), and run again.');
    process.exitCode = 1;
  } else {
    console.log('contrast          :', before.ratio, '(needs 4.5, the code surface\'s own ink: it stays dark in both themes)');
    console.log('background        :', before.bgRaw, '/ ink', before.colorRaw);
    console.log('lines / longest   :', before.lines, '/', before.longest, 'chars');
    console.log('clipped by        :', before.clipped + 'px', `(white-space: ${before.whiteSpace})`,
      '<- overflow was hidden, so the rest of every long line was unreachable');
      const file = join(shots, '560-file-preview.png');
      await view.screenshot({ path: file });
      console.log(file);
    }
  } finally {
    if (view) await view.close().catch(() => { });
    await removeMade();
  }
}

if (flow === 'contexthistory') {
  await page.goto(`${BASE}/#/chat`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1500);
  await page.click(anchors.navigation.newChat);
  await page.waitForTimeout(400);
  const ctx = () => page.evaluate(async () => {
    const m = await fetch('/api/monitor').then((r) => r.json());
    return { used: m.context.usedTokens, msgs: m.context.parts.messages, pct: Number(m.context.pct.toFixed(1)) };
  });
  const start = await ctx();
  console.log('start        :', JSON.stringify(start));

  let prev = start.msgs;
  let grew = 0;
  for (const msg of ['write a short paragraph about tides', 'and one about the moon', 'and one about wind']) {
    await page.fill('textarea', msg);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(8000);
    await page.keyboard.press('Enter').catch(() => {});
    await page.waitForTimeout(4000);
    const c = await ctx();
    const up = c.msgs > prev;
    if (up) grew += 1;
    console.log(`turn ${grew + 1}       : used ${c.used}, messages-part ${c.msgs}`, up ? '' : '<- NO GROWTH');
    prev = c.msgs;
  }
  console.log('grows with the conversation:', grew >= 2, '<- it sat at ~350 however long the conversation got');
  console.log('the model receives prior turns:', grew >= 2, '<- history was never sent, so every message was a first message');
  const end = await ctx();
  console.log('used == current occupancy, not a running total:', end.used < 32768, `(${end.pct}%)`);
  await shot('540-context-history');
}

if (flow === 'effectpanel') {
  await page.goto(`${BASE}/#/tuning`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2000);
  const out = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('.effectrow')].map((r) => {
      const label = r.querySelector(':first-child');
      const value = r.querySelector(':last-child');
      // where does the text actually break?
      const range = document.createRange();
      range.selectNodeContents(value);
      const boxes = [...range.getClientRects()].map((b) => Math.round(b.width));
      return { label: label.textContent.trim(), value: value.textContent.trim(), lines: boxes.length, widths: boxes };
    });
    const notes = [...document.querySelectorAll('.st-card ul li')].map((li) => li.textContent.trim());
    return { rows, notes, breakdown: notes.filter((n) => /weights/.test(n)).length };
  });
  out.rows.forEach((r) => console.log(`  ${r.label.padEnd(16)} ${r.lines} line(s)  ${JSON.stringify(r.widths)}  ${r.value}`));
  console.log('model breakdown mentioned:', out.breakdown, 'time(s) <- it appeared twice');
  console.log('notes carry it once      :', out.breakdown === 1);
  await shot('530-effect-panel');
}

if (flow === 'loadguard') {
  await page.goto(`${BASE}/#/models`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1900);

  const rows = await page.evaluate(() =>
    [...document.querySelectorAll('.listrow')]
      .filter((r) => r.querySelector('.listrow__title'))
      .map((r) => {
        const btn = r.querySelector('.listrow__side .st-btn');
        return {
          model: r.querySelector('.listrow__title').textContent.trim().slice(0, 20),
          verdict: [...r.querySelectorAll('.st-pill')].map((x) => x.textContent.trim()).join('/'),
          button: btn?.textContent.trim(),
          primary: btn ? btn.className.includes('primary') : null,
        };
      }));
  const oversized = rows.filter((r) => /Too large/.test(r.verdict));
  console.log('unusable variants :', oversized.length);
  console.log('their button      :', JSON.stringify(oversized.map((r) => r.button)));
  console.log('none is a primary action:', oversized.every((r) => r.primary === false),
    '<- a green one-click Load invited an action the app itself says cannot work');

  // clicking one must ask first, and say what will happen. Compare with what
  // was loaded before: the temporary home seeds a model now, so a hardcoded
  // id would report a change that the dismissed dialog did not make.
  const loadedBefore = await page.evaluate(async () => (await fetch('/api/models').then((x) => x.json())).loaded);
  let asked = null;
  page.on('dialog', async (d) => {
    asked = d.message();
    await d.dismiss();
  });
  await page.evaluate(() => {
    const r = [...document.querySelectorAll('.listrow')].find((x) => /Too large/.test(x.textContent));
    r?.querySelector('.listrow__side .st-btn')?.click();
  });
  await page.waitForTimeout(1200);
  console.log('asks first        :', asked !== null);
  console.log('names the cost    :', JSON.stringify(asked?.split('\n')[0]));
  const loaded = await page.evaluate(async () => (await fetch('/api/models').then((x) => x.json())).loaded);
  console.log('dismissing loads nothing:', loaded === loadedBefore, `(loaded: ${loaded})`);
  await shot('520-load-guard');
}

if (flow === 'focusmode') {
  await page.goto(`${BASE}/#/chat`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1500);
  await page.click(anchors.navigation.newChat);
  await page.waitForTimeout(400);
  await page.fill('textarea', 'say hello in one line');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(8000);
  await page.keyboard.press('Enter').catch(() => {});
  await page.waitForTimeout(4000);
  // A second turn, so there is an earlier exchange to recede.
  await page.fill('textarea', 'and one more line');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(8000);
  await page.keyboard.press('Enter').catch(() => {});
  await page.waitForTimeout(4000);

  const read = () => page.evaluate((ta) => {
    const g = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { l: Math.round(r.left), r: Math.round(r.right), h: Math.round(r.height) };
    };
    const bubble = g('.st-msg--assistant .st-bubble');
    const composer = g('.st-composer');
    return {
      composer: composer?.h,
      reading: Math.round(document.querySelector('.main__body.chat').getBoundingClientRect().height),
      alignL: bubble && composer ? bubble.l - composer.l : null,
      alignR: bubble && composer ? composer.r - bubble.r : null,
      hints: (() => { const e = document.querySelector('.composer__hints'); return e ? getComputedStyle(e).display : 'absent'; })(),
      icons: [...document.querySelectorAll('.st-composer__bar .st-btn--icon')].filter((x) => getComputedStyle(x).display !== 'none').length,
      telemetry: (() => { const e = document.querySelector('.telemetry'); return e ? getComputedStyle(e).display : 'absent'; })(),
      canType: !!document.querySelector(ta),
      barKeys: [...document.querySelectorAll('.focusbar__keys > span')].map((s) => s.textContent.replace(/\s+/g, ' ').trim()),
      exitLabel: document.querySelector('.focusbar button:last-of-type')?.textContent.trim() ?? '',
      exitTitle: document.querySelector('.focusbar button:last-of-type')?.getAttribute('title'),
    };
  }, anchors.composer.textarea);

  const normal = await read();
  console.log('normal      : composer', normal.composer + 'px, reading area', normal.reading + 'px, alignment', normal.alignL);

  await page.keyboard.press('Meta+Shift+F');
  await page.mouse.move(1200, 820);
  await page.waitForTimeout(1100);
  const focus = await read();
  console.log('focus       : composer', focus.composer + 'px, reading area', focus.reading + 'px');
  console.log('reclaimed   :', focus.reading - normal.reading, 'px for the conversation');
  console.log('composer aligns with the cards:', focus.alignL === 0 && focus.alignR === 0);
  console.log('hint line   :', focus.hints, '| icon strip:', focus.icons, 'icons | telemetry:', focus.telemetry);
  console.log('still usable:', focus.canType, '- the point is removing chrome, not the ability to reply');
  console.log('keys grouped:', JSON.stringify(focus.barKeys));
  console.log('exit is quiet:', focus.exitLabel === '', '| labelled', JSON.stringify(focus.exitTitle));

  /* Earlier turns recede — or did not, for as long as this mode has existed.
     `.st-msg` carried `animation: st-enter ... both`, and an animated value
     outranks a normal declaration, so the keyframe's closing `opacity: 1` held
     every turn at full strength. The dimming rule was in the stylesheet,
     matched the element, and lost the cascade. */
  const opacities = await page.evaluate(() =>
    [...document.querySelectorAll('.chat__inner > .st-msg')].map((m) => getComputedStyle(m).opacity));
  const earlier = opacities.slice(0, -2);
  const current = opacities.slice(-2);
  console.log('earlier turns recede :', earlier.length > 0 && earlier.every((o) => Number(o) < 0.9),
    JSON.stringify(opacities), `(${opacities.length} turns)`);
  console.log('current stays full   :', current.every((o) => Number(o) > 0.9));
  await shot('510-focus-mode');
}

if (flow === 'railgeometry') {
  await page.click(anchors.navigation.newChat);
  await page.waitForTimeout(400);
  await page.fill('textarea', 'read the readme');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(7000);
  await page.keyboard.press('Enter').catch(() => {});
  await page.waitForTimeout(4000);
  await page.evaluate(() => document.querySelector('.nav__collapse')?.click());
  await page.mouse.move(900, 700);
  await page.waitForTimeout(800);

  const out = await page.evaluate(() => {
    const nav = document.querySelector('.nav');
    const right = nav.getBoundingClientRect().right;
    const items = [...nav.querySelectorAll('button, a, .navsession, .ws__name, .nav__brand')]
      .filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
    // text actually painted, not merely present in the DOM
    const painted = (el) => [...el.querySelectorAll('*')].some((c) =>
      !c.children.length && getComputedStyle(c).display !== 'none' &&
      c.getBoundingClientRect().width > 6 && c.textContent.trim());
    return {
      items: items.length,
      overflowing: items.filter((el) => el.getBoundingClientRect().right > right + 0.5).length,
      clippedText: items.filter(painted).length,
      sizes: [...new Set(items.map((el) => {
        const r = el.getBoundingClientRect();
        return `${Math.round(r.width)}x${Math.round(r.height)}`;
      }))],
      unlabelled: items.filter((el) => el.querySelector('svg') &&
        !(el.getAttribute('title') || el.getAttribute('aria-label') || el.textContent.trim())).length,
    };
  });
  console.log('items              :', out.items);
  console.log('clipped text       :', out.clippedText, '<- a conversation used to render as the first 5px of its title');
  console.log('overflowing the rail:', out.overflowing, '<- the 22px tree indent pushed a session past the edge');
  console.log('target sizes       :', JSON.stringify(out.sizes));
  console.log('icons with no label:', out.unlabelled);
  await shot('500-rail-geometry');
}

if (flow === 'archive') {
  for (const m of ['keep me', 'archive me']) {
    await page.click(anchors.navigation.newChat);
    await page.waitForTimeout(400);
    await page.fill('textarea', m);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(7000);
    await page.keyboard.press('Enter').catch(() => {});
    await page.waitForTimeout(3200);
  }
  const rows = () => page.evaluate((sel) =>
    [...document.querySelectorAll(sel)].map((t) => t.textContent), anchors.navigation.chatTitle);
  console.log('before        :', JSON.stringify(await rows()));

  await page.click(`${anchors.navigation.chatRow} >> nth=0`, { button: 'right' });
  await page.waitForTimeout(500);
  console.log('menu          :', JSON.stringify(await page.evaluate(() =>
    [...document.querySelectorAll('.menu__item')].map((i) => i.textContent.trim()))));
  await page.getByRole('menuitem', { name: 'Archive' }).click();
  await page.waitForTimeout(700);
  console.log('after archive :', JSON.stringify(await rows()), '<- leaves the list, nothing deleted');

  // the search field is behind its own toggle, so open it the way the sidebar does
  await page.evaluate(() => {
    const b = [...document.querySelectorAll('button')]
      .find((x) => /search/i.test(x.getAttribute('title') ?? x.getAttribute('aria-label') ?? ''));
    b?.click();
  });
  await page.waitForTimeout(500);
  await page.fill(anchors.navigation.chatSearch, 'archive me');
  await page.waitForTimeout(700);
  console.log('found by search:', JSON.stringify(await rows()), '<- archived stays findable');
  await shot('490-archive');
}

if (flow === 'aboutengine') {
  await page.goto(`${BASE}/#/settings`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2100);
  const metrics = await page.evaluate(() =>
    [...document.querySelectorAll('.settings-body .st-metric')]
      .map((m) => ({
        label: m.querySelector('.st-metric__label')?.textContent.trim(),
        value: m.querySelector('.st-metric__value')?.textContent.trim(),
        sub: m.querySelector('.spec__sub')?.textContent.trim(),
      }))
      .filter((m) => m.label));
  metrics.forEach((m) => console.log(`  ${String(m.label).padEnd(14)} ${String(m.value).padEnd(10)} ${m.sub ?? ''}`));
  const engine = metrics.find((m) => m.label === 'Engine');
  console.log('engine named    :', !!engine, '<- the one thing About was missing');
  console.log('with its backend:', /metal|vulkan|cuda|cpu/.test(engine?.sub ?? ''));
  // folder paths belong to Storage, not duplicated here
  console.log('no duplicated paths:', !metrics.some((m) => /folder/i.test(m.label)));
  await shot('480-about-engine');
}

if (flow === 'rowweight') {
  await page.goto(`${BASE}/#/models`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1900);
  const rows = await page.evaluate(() =>
    [...document.querySelectorAll('.listrow')]
      .filter((r) => r.querySelector('.listrow__title'))
      .map((r) => ({
        title: r.querySelector('.listrow__title').textContent.trim().slice(0, 22),
        rec: r.hasAttribute('data-recommended'),
        size: getComputedStyle(r.querySelector('.listrow__title')).fontSize,
        edge: getComputedStyle(r, '::after').width,
        separator: getComputedStyle(r, '::before').height,
      })));
  const rec = rows.find((r) => r.rec);
  const rest = rows.filter((r) => !r.rec);
  console.log('recommended row  :', JSON.stringify(rec));
  console.log('one step larger  :', rec && rest.every((r) => parseFloat(rec.size) > parseFloat(r.size)));
  console.log('accent edge only on it:', rec?.edge === '2px' && rest.every((r) => r.edge === 'auto'));
  console.log('separator intact  :', rows.every((r) => r.separator === '1px'), '<- the edge uses ::after, so ::before keeps the separator');
  await shot('470-model-weight');
}

if (flow === 'dismissal') {
  // Needs a transcript with room to scroll, or "scroll" tests nothing.
  const tall = await openPage({ viewport: { width: 1512, height: 560 }, deviceScaleFactor: 1 });
  await tall.goto(`${BASE}/#/chat`, { waitUntil: 'domcontentloaded' });
  await tall.waitForTimeout(1500);
  await tall.click(anchors.navigation.newChat);
  await tall.waitForTimeout(400);
  for (const m of ['write a paragraph about tides', 'and another about the moon']) {
    await tall.fill('textarea', m);
    await tall.keyboard.press('Enter');
    await tall.waitForTimeout(7500);
    await tall.keyboard.press('Enter').catch(() => {});
    await tall.waitForTimeout(3200);
  }
  const room = await tall.evaluate(() => {
    const el = document.querySelector('.main__body.chat');
    return el.scrollHeight - el.clientHeight;
  });
  console.log('scroll room      :', room, 'px (needed, or the scroll test proves nothing)');

  const isOpen = (kind) => tall.evaluate((k) =>
    k === 'telepop' ? !!document.querySelector('.telepop') : !!document.querySelector('.modal[data-open="true"]'), kind);
  const blur = () => tall.evaluate(() => document.activeElement?.blur());

  for (const [name, open] of [
    ['palette', async () => { await blur(); await tall.keyboard.press('Meta+k'); }],
    ['shortcuts', async () => { await blur(); await tall.keyboard.press('?'); }],
    /* The one usage chip is there before the first reply as well, so it is the
       thing to open whatever the waits left in the chat. */
    ['telepop', async () => { await tall.locator(anchors.telemetry.chip('usage')).waitFor({ timeout: 60_000 }).catch(() => {}); await tall.click(anchors.telemetry.chip('usage')); }],
  ]) {
    const out = [];
    for (const [how, act] of [
      ['esc', async () => { await blur(); await tall.keyboard.press('Escape'); }],
      ['outside', async () => { await tall.mouse.click(200, 300); }],
      ['scroll', async () => {
        // upward: the transcript starts pinned to the bottom, so adding to
        // scrollTop clamps to nothing and no scroll event fires
        await tall.evaluate(() => {
          const el = document.querySelector('.main__body.chat');
          el.scrollTop = Math.max(0, el.scrollTop - 150);
        });
      }],
    ]) {
      await open();
      await tall.waitForTimeout(550);
      if (!(await isOpen(name))) { out.push(`${how}: N/A`); continue; }
      await act();
      await tall.waitForTimeout(500);
      out.push(`${how}: ${(await isOpen(name)) ? 'stays' : 'closes'}`);
    }
    console.log(`${name.padEnd(10)}: ${out.join(' | ')}`);
    await tall.keyboard.press('Escape');
    await tall.waitForTimeout(300);
  }
  console.log('rule: anchored overlays leave with their content; unanchored ones ignore scroll');
  await tall.screenshot({ path: '.shots/460-dismissal.png' });
  await tall.close();
}

if (flow === 'turnnav') {
  const tall = await openPage({ viewport: { width: 1512, height: 640 }, deviceScaleFactor: 1 });
  await tall.goto(`${BASE}/#/chat`, { waitUntil: 'domcontentloaded' });
  await tall.waitForTimeout(1500);
  if (await showRestartError(tall)) {
    console.log('banner     :', JSON.stringify(await tall.evaluate(() => {
      const b = document.querySelector('.verror');
      return { height: Math.round(b.getBoundingClientRect().height) };
    })));
  }
  console.log('chat height:', await tall.evaluate(() => Math.round(document.querySelector('.main__body').getBoundingClientRect().height)));
  await tall.click(anchors.navigation.newChat);
  await tall.waitForTimeout(400);
  for (const m of ['first question about tides', 'second question about the moon', 'third question about wind']) {
    await tall.fill('textarea', m);
    await tall.keyboard.press('Enter');
    await tall.waitForTimeout(7500);
    await tall.keyboard.press('Enter').catch(() => {});
    await tall.waitForTimeout(3200);
  }
  await tall.keyboard.press('Meta+Shift+F');
  await tall.waitForTimeout(800);
  console.log('focus bar  :', await tall.evaluate(() => !!document.querySelector('.focusbar')));
  console.log('keys taught:', await tall.evaluate(() =>
    document.querySelector('.focusbar__keys')?.textContent.replace(/\s+/g, ' ').trim()));

  const pos = () => tall.evaluate(() => Math.round(document.querySelector('.main__body.chat').scrollTop));
  await tall.evaluate(() => { document.querySelector('.main__body.chat').scrollTop = 0; });
  await tall.waitForTimeout(600);
  const down = [await pos()];
  for (let i = 0; i < 4; i += 1) {
    await tall.keyboard.press('Alt+ArrowDown');
    await tall.waitForTimeout(750);
    down.push(await pos());
  }
  console.log('Alt+Down   :', JSON.stringify(down));
  console.log('distinct   :', new Set(down).size, 'of', down.length, '<- every press advances, none stick');
  const up = [];
  for (let i = 0; i < 2; i += 1) {
    await tall.keyboard.press('Alt+ArrowUp');
    await tall.waitForTimeout(750);
    up.push(await pos());
  }
  console.log('Alt+Up     :', JSON.stringify(up), '<- retreats');
  await tall.keyboard.press('Meta+ArrowDown');
  await tall.waitForTimeout(1000);
  console.log('Cmd+Down   : gap', await tall.evaluate(() => {
    const el = document.querySelector('.main__body.chat');
    return Math.round(el.scrollHeight - el.scrollTop - el.clientHeight);
  }), '<- ~0');
  await tall.screenshot({ path: '.shots/430-focus-turns.png' });
  await tall.close();
}

if (flow === 'herorest') {
  await page.goto(`${BASE}/#/monitor`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1900);
  const idle = await page.evaluate(() => {
    const rest = document.querySelector('.herorest');
    return {
      resting: !!rest,
      figures: rest
        ? [...rest.querySelectorAll('.eyebrow')].map((e, i) =>
            `${e.textContent}: ${rest.querySelectorAll('.h3')[i]?.textContent.replace(/\s+/g, ' ').trim()}`)
        : [],
      /* Scoped to the hero. The page has five other progress bars — VRAM, RAM,
         temperature and two unlabelled — and an unscoped query finds those and
         reports the hero as unchanged. */
      bar: (document.querySelector('.stack .st-card')?.querySelectorAll('.st-progress').length ?? 0) > 0,
    };
  });
  console.log('idle — resting block :', idle.resting);
  console.log('idle — figures       :', JSON.stringify(idle.figures, null, 1));
  console.log('idle — 0% bar gone   :', !idle.bar);

  await page.evaluate(() => {
    void fetch('/api/chat/stream', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ message: 'write a long paragraph about the sea and the moon' }),
    });
  });
  await page.waitForTimeout(2200);
  const busy = await page.evaluate(() => ({
    phase: document.querySelector('.stack .st-card .h2')?.textContent,
    resting: !!document.querySelector('.herorest'),
    bar: (document.querySelector('.stack .st-card')?.querySelectorAll('.st-progress').length ?? 0) > 0,
    label: [...document.querySelectorAll('.stack .st-card .muted')].map((e) => e.textContent)[0],
  }));
  console.log('busy — phase         :', JSON.stringify(busy.phase));
  console.log('busy — progress bar  :', busy.bar, '| labelled', JSON.stringify(busy.label), '| resting hidden:', !busy.resting);
  await shot('420-hero-rest');
}

if (flow === 'sparkhover') {
  await page.goto(`${BASE}/#/monitor`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1500);
  // give the series something to show
  await page.evaluate(() => {
    void fetch('/api/chat/stream', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ message: 'write a long paragraph about the sea and the moon and the wind' }),
    });
  });
  await page.waitForTimeout(9000);
  const box = await page.evaluate(() => {
    const el = document.querySelector('.spark');
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
  });
  for (const frac of [0.75, 0.9, 0.98]) {
    await page.mouse.move(box.x + box.w * frac, box.y + box.h / 2);
    await page.waitForTimeout(300);
    console.log(`at ${String(Math.round(frac * 100)).padStart(2)}% :`, JSON.stringify(await page.evaluate(() =>
      document.querySelector('.spark__readout')?.textContent ?? 'no readout')));
  }
  console.log('marker drawn :', await page.evaluate(() => !!document.querySelector('.spark line')));
  await page.mouse.move(10, 400);
  await page.waitForTimeout(300);
  console.log('clears on leave:', await page.evaluate(() => !document.querySelector('.spark__readout')));
  await shot('410-spark-hover');
}

if (flow === 'whythisone') {
  await page.goto(`${BASE}/#/models`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1900);
  const out = await page.evaluate(() => {
    const why = document.querySelector('.whyline');
    return {
      recommendedPills: [...document.querySelectorAll('.st-pill')].filter((x) => /Recommended/.test(x.textContent)).length,
      why: why?.textContent.replace(/\s+/g, ' ').trim() ?? null,
      onRow: why?.closest('.listrow')?.querySelector('.listrow__title')?.textContent.trim().slice(0, 28) ?? null,
      // exactly one variant is recommended, so exactly one explains itself
      whyCount: document.querySelectorAll('.whyline').length,
    };
  });
  console.log('recommended pills:', out.recommendedPills, '(want exactly 1)');
  console.log('explains itself  :', JSON.stringify(out.why));
  console.log('on which row     :', JSON.stringify(out.onRow));
  console.log('one reason only  :', out.whyCount === 1);
  await shot('400-why-this-one');
}

if (flow === 'skillgroups') {
  await openSkillsSettings();
  // Each group is a section labelled by its own heading ("Built-in skills", "Added skills");
  // a skill is a row, and its title is the heading inside it.
  const read = () => page.evaluate(() => ({
    groups: [...document.querySelectorAll('.skill-group')].map((s) => s.getAttribute('aria-label')),
    rows: document.querySelectorAll('.skill-row').length,
    titles: [...document.querySelectorAll('.skill-row h3')].map((t) => t.textContent),
  }));
  const all = await read();
  console.log('groups        :', JSON.stringify(all.groups));
  console.log('rows          :', all.rows);
  await page.fill(anchors.skills.search, 'commit');
  await page.waitForTimeout(600);
  const filtered = await read();
  console.log('filtered      :', JSON.stringify(filtered.groups), '<- empty groups drop out');
  console.log('matching rows :', JSON.stringify(filtered.titles));
  // A search nothing matches leaves no group behind, and the empty state says why.
  await page.fill(anchors.skills.search, 'zz-no-such-skill');
  await page.waitForTimeout(600);
  const none = await read();
  console.log('no match      :', JSON.stringify(none.groups), `(rows: ${none.rows})`, '<- every group drops out');
  console.log('empty state   :', JSON.stringify(await page.evaluate(() =>
    document.querySelector('.empty__title')?.textContent ?? document.querySelector('.empty')?.textContent.replace(/\s+/g, ' ').trim() ?? null)));
  await shot('360-skill-groups');
}

if (flow === 'overlayresize') {
  const wide = await openPage({ viewport: { width: 1512, height: 1000 }, deviceScaleFactor: 1 });
  await wide.goto(`${BASE}/#/chat`, { waitUntil: 'domcontentloaded' });
  await wide.waitForTimeout(1500);
  await wide.click(anchors.navigation.newChat);
  await wide.waitForTimeout(400);
  await wide.fill('textarea', 'hello');
  await wide.keyboard.press('Enter');
  await wide.waitForTimeout(7000);
  await wide.keyboard.press('Enter').catch(() => {});
  await wide.waitForTimeout(3500);
  if (await showRestartError(wide)) {
    console.log('banner at 1512:', JSON.stringify(await wide.evaluate(() => {
      const b = document.querySelector('.verror');
      return { height: Math.round(b.getBoundingClientRect().height),
               label: b.textContent.replace(/\s+/g, ' ').trim().slice(0, 40) };
    })));
  }
  await wide.locator(anchors.telemetry.chip('usage')).waitFor({ timeout: 60_000 }).catch(() => {});
  if (await wide.locator(anchors.telemetry.chip('usage')).count()) {
    await wide.click(anchors.telemetry.chip('usage'));
    await wide.waitForTimeout(500);
  } else {
    console.log('at 1512 : {"present":false} <- no chip to measure');
  }

  const read = () => wide.evaluate(() => {
    const el = document.querySelector('.telepop');
    const t = document.querySelector('textarea');
    const top = t ? Math.round(t.getBoundingClientRect().top) : null;
    const b = document.querySelector('.verror');
    const bannerBottom = b ? Math.round(b.getBoundingClientRect().bottom) : null;
    if (!el) return { present: false, composerTop: top, bannerBottom };
    const r = el.getBoundingClientRect();
    return { present: true, right: Math.round(r.right), vw: window.innerWidth,
             offscreen: r.right > window.innerWidth + 2 || r.left < -2, composerTop: top,
             top: Math.round(r.top), bannerBottom };
  });
  console.log('at 1512 :', JSON.stringify(await read()));
  for (const w of [1100, 900]) {
    await wide.setViewportSize({ width: w, height: 1000 });
    await wide.waitForTimeout(500);
    console.log(`at ${w}  :`, JSON.stringify(await read()), '<- follows its chip, stays on screen');
  }
  await wide.setViewportSize({ width: 1512, height: 1000 });
  await wide.close();
}

if (flow === 'completioncue') {
  const short = await openPage({ viewport: { width: 1512, height: 520 }, deviceScaleFactor: 1 });
  await short.goto(`${BASE}/#/chat`, { waitUntil: 'domcontentloaded' });
  await short.waitForTimeout(1500);
  await short.click(anchors.navigation.newChat);
  await short.waitForTimeout(400);
  for (const m of ['write a paragraph about tides', 'and another about the moon']) {
    await short.fill('textarea', m);
    await short.keyboard.press('Enter');
    await short.waitForTimeout(8000);
    await short.keyboard.press('Enter').catch(() => {});
    await short.waitForTimeout(3500);
  }
  await short.evaluate(() => { document.querySelector('.main__body.chat').scrollTop = 0; });
  await short.waitForTimeout(700);
  console.log('pill while scrolled up:', await short.locator('.jumplatest').count());

  await short.fill('textarea', 'one more paragraph please');
  await short.keyboard.press('Enter');
  let saw = false;
  for (let i = 0; i < 90; i += 1) {
    if (await short.evaluate(() => document.querySelector('.jumplatest')?.hasAttribute('data-finished') ?? false)) {
      saw = true;
      break;
    }
    await short.waitForTimeout(300);
  }
  console.log('completion cue fired  :', saw, '<- a reply finished off screen and said so');
  console.log('cue animation         :', JSON.stringify(await short.evaluate(() => {
    const cs = getComputedStyle(document.querySelector('.jumplatest'));
    return { name: cs.animationName, duration: cs.animationDuration };
  })));
  await short.screenshot({ path: '.shots/350-completion-cue.png' });
  await short.close();
}

if (flow === 'jumplatest') {
  const short = await openPage({ viewport: { width: 1512, height: 520 }, deviceScaleFactor: 1 });
  await short.goto(`${BASE}/#/chat`, { waitUntil: 'domcontentloaded' });
  await short.waitForTimeout(1500);
  await short.click(anchors.navigation.newChat);
  await short.waitForTimeout(400);
  for (const m of ['write a paragraph about tides', 'and another about the moon', 'and one about the wind']) {
    await short.fill('textarea', m);
    await short.keyboard.press('Enter');
    await short.waitForTimeout(8000);
    await short.keyboard.press('Enter').catch(() => {});
    await short.waitForTimeout(4000);
  }
  const gap = () => short.evaluate(() => {
    const el = document.querySelector('.main__body.chat');
    return Math.round(el.scrollHeight - el.scrollTop - el.clientHeight);
  });
  console.log('turns            :', await short.locator('.st-msg').count());
  console.log('content-visibility:', await short.evaluate(() => getComputedStyle(document.querySelector('.st-msg')).contentVisibility));
  console.log('pinned at rest   : gap', await gap(), '| pill:', await short.locator('.jumplatest').count(), '<- 0 and hidden');
  await short.evaluate(() => { document.querySelector('.main__body.chat').scrollTop = 0; });
  await short.waitForTimeout(900);
  console.log('scrolled up      : gap', await gap(), '| pill:', await short.locator('.jumplatest').count());
  await short.click('.jumplatest');
  await short.waitForTimeout(2200);
  console.log('after jump       : gap', await gap(), '| pill:', await short.locator('.jumplatest').count(), '<- 0 and hidden');
  await short.screenshot({ path: '.shots/290-jumplatest.png' });
  await short.close();
}

if (flow === 'unread') {
  await page.click(anchors.navigation.newChat);
  await page.waitForTimeout(400);
  await page.fill('textarea', 'a thread');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(7000);
  await page.keyboard.press('Enter').catch(() => {});
  await page.waitForTimeout(3500);
  // The sidebar shows a working ring instead of the unread dot while the reply
  // is still streaming: wait for the turn to finish before leaving the chat.
  await page.locator('.navsession__working').first().waitFor({ state: 'detached', timeout: 60_000 }).catch(() => {});
  await page.click(anchors.navigation.newChat);
  await page.waitForTimeout(600);

  // make the older conversation look updated since it was last read
  await page.evaluate(async () => {
    // The chats are files on the host (owner decision 11-04): read them and save the older one again, as the page would.
    const h = { 'x-nostroma-client': 'ui' };
    const list = await (await fetch('/api/chats', { headers: h })).json();
    const raw = await Promise.all(list.chats.map(async (c) => (await (await fetch('/api/chats/' + encodeURIComponent(c.id), { headers: h })).json()).session));
    const older = raw.filter((s) => s.messages.length > 0).at(-1);
    if (older) {
      older.updatedAt = new Date(Date.now() + 120000).toISOString();
      older.lastReadAt = new Date(Date.now() - 120000).toISOString();
      await fetch('/api/chats/' + encodeURIComponent(older.id), { method: 'PUT', headers: h, body: JSON.stringify(older) });
    }
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1800);
  const info = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('.ws__session')];
    const unread = rows.find((r) => r.querySelector('.navsession__unread'));
    return {
      marked: rows.map((r) => r.querySelector('.navsession__unread') ? r.querySelector('.navsession__title')?.textContent : null).filter(Boolean),
      dot: unread?.querySelector('.navsession__unread') ? getComputedStyle(unread.querySelector('.navsession__unread')).width : null,
      metaFlex: rows[0] ? getComputedStyle(rows[0].querySelector('.navsession__meta') ?? rows[0]).flex : null,
    };
  });
  console.log('unread rows   :', JSON.stringify(info.marked));
  console.log('dot is a dot  :', info.dot, '(a broad `.navsession span` rule made this 42px)');
  console.log('timestamp not stretched:', info.metaFlex);
  await shot('270-unread');
}

if (flow === 'empties') {
  // The Skills empty state should state the next move, not only the absence.
  const read = () => page.evaluate(() => {
    const el = document.querySelector('.empty');
    return el
      ? { title: el.querySelector('.empty__title')?.textContent,
          action: el.querySelector('button')?.textContent.trim() ?? null }
      : null;
  });

  await openSkillsSettings();
  await page.fill(anchors.skills.search, 'zzzzz');
  await page.waitForTimeout(600);
  console.log('skills filtered  :', JSON.stringify(await read()));
  await page.click('.empty button');
  await page.waitForTimeout(600);
  console.log('cleared          :', await page.locator('.skill-row').count(), 'skills back');
  await shot('250-empty-states');
}

if (flow === 'branch') {
  await page.click(anchors.navigation.newChat);
  await page.waitForTimeout(400);
  await page.fill('textarea', 'say hello');
  await page.keyboard.press('Enter');

  const view = () => page.evaluate(() => ({
    roles: [...document.querySelectorAll('.st-msg')].map((m) =>
      m.classList.contains('st-msg--user') ? 'user' : 'assistant'),
    url: location.hash.slice(0, 24),
  }));

  // The reply's actions menu only appears once the answer has finished; wait for
  // that menu instead of assuming a fixed delay is long enough.
  const newest = page.locator('.st-msg--assistant').last();
  const newestMenu = newest.locator(anchors.chat.actionsMenu);
  await newestMenu.waitFor({ state: 'visible', timeout: 60000 });
  console.log('before    :', JSON.stringify(await view()));

  // Continue is only offered on the newest reply, so check it before branching
  // away from the state that has one.
  await newest.hover();
  await newestMenu.click();
  await page.waitForTimeout(300);
  const offered = await page.getByRole('menuitem', { name: 'Continue', exact: true }).count();
  console.log('continue is offered on the newest reply:', offered === 1);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(250);
  await newestMenu.click();
  await page.waitForTimeout(300);
  await page.getByRole('menuitem', { name: 'Continue', exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll('.st-msg--assistant').length >= 2, null, { timeout: 15000 });
  console.log('after continue:', JSON.stringify((await view()).roles), '<- a new turn was added');
  await page.locator('.st-msg--assistant').nth(1).locator(anchors.chat.actionsMenu).waitFor({ state: 'visible', timeout: 60000 });

  // remember the original so "untouched" means unchanged by the branch, not a
  // hardcoded length
  /* The old read put `.map` after the async IIFE, so it mapped the Promise
     rather than the sessions and threw `map is not a function`. */
  const sessionRows = () => page.evaluate(async () => {
    const h = { 'x-nostroma-client': 'ui' };
    const l = await (await fetch('/api/chats', { headers: h })).json();
    const sessions = await Promise.all(l.chats.map(async (c) => (await (await fetch('/api/chats/' + encodeURIComponent(c.id), { headers: h })).json()).session));
    return sessions.map((s) => ({ title: s.title, roles: s.messages.map((m) => m.role) }));
  });
  const before = await sessionRows();
  const originalBefore = before.find((s) => !s.title.includes('branch'));

  // now branch, from the very first user turn; "Branch from here" is a menu
  // item of the message's "More message actions" menu.
  const firstUser = page.locator('.st-msg--user').first();
  await firstUser.hover();
  await page.waitForTimeout(300);
  await firstUser.locator(anchors.chat.actionsMenu).click();
  await page.waitForTimeout(300);
  await page.getByRole('menuitem', { name: 'Branch from here' }).click();
  await page.waitForTimeout(1100);
  console.log('from user :', JSON.stringify(await view()), '<- branch must show only the user turn, and the url must follow');

  const sessions = await sessionRows();
  console.log('stored    :', JSON.stringify(sessions));
  const originalAfter = sessions.find((s) => !s.title.includes('branch'));
  console.log('original untouched by the branch:',
    JSON.stringify(originalAfter) === JSON.stringify(originalBefore));

  await shot('240-branch-continue');
}

if (flow === 'actionerror') {
  /* A restart only fails for real on the real engine: with the example engine
     the store refuses before it calls the host, so there is no failure to
     show. This flow used to abort /api/engine/restart in the browser, which
     measured the toast and the retry but never a restart that failed. It asks
     the host which engine it runs and skips itself on the example one. */
  const host = await page.evaluate(async () => {
    const library = await fetch('/api/models').then((r) => r.json());
    return { mode: library.mode ?? null, loaded: library.loaded ?? null };
  });
  console.log('engine        :', host.mode, '· loaded:', JSON.stringify(host.loaded));
  if (host.mode !== 'real') {
    console.log('skipped       : a failing restart needs NOSTROMA_REAL_ENGINE=1; the example engine refuses before it calls the host');
  } else {
    // The shell shows the failure under the top bar, on every screen, because
    // the palette starts a restart from wherever the person is.
    await page.goto(`${BASE}/#/chat`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1600);
    console.log('no error at rest:', (await page.locator('.verror').count()) === 0);

    /* The restart is offered in the palette, and no screen shows a button for
       it. The host starts no engine of its own, so the restart fails in the
       host and the failure comes back from its own answer: no request is
       aborted here. */
    await page.keyboard.press('Meta+k');
    await page.waitForTimeout(500);
    await page.type('.modal input', 'restart');
    await page.waitForTimeout(400);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(3000);

    const inline = () => page.evaluate(() =>
      document.querySelector('.verror')?.textContent.replace(/\s+/g, ' ').trim().slice(0, 160) ?? null);
    const banner = await inline();
    console.log('inline error  :', JSON.stringify(banner));
    const toasts = await page.evaluate(() => [...document.querySelectorAll('.st-toast')]
      .map((t) => t.textContent.replace(/\s+/g, ' ').trim().slice(0, 120)));
    console.log('toasts        :', JSON.stringify(toasts),
      toasts.length ? '<- the failure is said twice' : '<- the banner carries it, nothing repeats it');

    // A failed restart that leaves no surface, or a surface without its retry,
    // must not pass as a measurement of it.
    if (!banner) await fail('the banner did not appear: the failed restart left no notice on screen');
    if (!/Restart failed/.test(banner)) await fail(`the banner did not name the restart: ${banner}`);
    if (toasts.some((t) => /Restart failed/.test(t))) await fail('the restart toast came back and repeats the banner');
    if (!(await page.locator('.verror button').count())) await fail('the banner offers no retry');

    // the retry belongs to the surface that failed, and it fails again
    await page.click('.verror button');
    await page.waitForTimeout(2500);
    const retried = await inline();
    console.log('after retry   :', JSON.stringify(retried));
    if (!retried) await fail('the retry cleared the notice while the restart still fails');
    await shot('220-action-error');
  }
}

if (flow === 'skilluse') {
  // a prompt that should trigger one skill and nothing else
  await page.goto(`${BASE}/#/chat`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1500);
  await page.click(anchors.navigation.newChat);
  await page.waitForTimeout(400);
  await page.fill('textarea', 'review this code and check my code for bugs');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(7000);
  await page.keyboard.press('Enter').catch(() => {});
  await page.waitForTimeout(4000);

  await page.goto(`${BASE}/#/skills`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1500);
  const rows = await page.evaluate(() =>
    [...document.querySelectorAll('.listrow')].map((r) => ({
      name: r.querySelector('.listrow__title')?.textContent,
      meta: [...r.querySelectorAll('.xs.muted')].map((e) => e.textContent).find((t) => /Used|Not used/.test(t)),
    })));
  for (const r of rows) console.log(`  ${String(r.name).padEnd(20)} ${r.meta}`);
  console.log('every skill states its usage:', rows.every((r) => r.meta));
  await shot('210-skills-usage');
}

if (flow === 'sessionmenu') {
  for (const msg of ['keep this one', 'delete this one']) {
    await page.click(anchors.navigation.newChat);
    await page.waitForTimeout(350);
    await page.fill('textarea', msg);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(3200);
  }
  const count = () => page.locator(anchors.navigation.chatRow).count();
  console.log('sessions:', await count());

  await page.click(`${anchors.navigation.chatRow} >> nth=0`, { button: 'right' });
  await page.waitForTimeout(400);
  console.log('menu:', JSON.stringify(await page.evaluate(() =>
    [...document.querySelectorAll('.menu__item')].map((i) => i.textContent.trim()))));
  await page.click('.menu__item--danger');
  await page.waitForTimeout(400);
  await page.click('.st-btn--danger');
  await page.waitForTimeout(600);
  console.log('after delete:', await count());

  await page.evaluate(() => document.querySelector('.navsession').focus());
  await page.keyboard.press('Delete');
  await page.waitForTimeout(350);
  console.log('Delete key arms confirm:', (await page.locator('.st-btn--danger').count()) > 0);
  await page.keyboard.press('Escape');
  await shot('200-session-menu');
}

if (flow === 'skills') {
  await openSkillsSettings();
  const rows = await page.locator('.skill-row').count();
  console.log('skills listed:', rows);
  await page.locator(anchors.skills.help).first().click();
  await page.waitForTimeout(400);
  const detail = await page.evaluate(() => {
    const el = document.querySelector('.help-copy');
    return { chars: el?.textContent.length ?? 0, triggers: /When it runs/.test(el?.textContent ?? '') ? 1 : 0 };
  });
  console.log('instructions shown:', detail.chars, 'chars ·', detail.triggers, 'triggers');
  const all = await page.evaluate(async () => {
    const r = await fetch('/api/skills').then((x) => x.json());
    return r.filter((s) => !s.body).map((s) => s.name);
  });
  console.log('skills with no instruction text:', all.length ? all : 'none');
  await shot('180-skills-instructions');
}

if (flow === 'sidebar') {
  for (const msg of ['alpha conversation', 'beta conversation']) {
    await page.click(anchors.navigation.newChat);
    await page.waitForTimeout(350);
    await page.fill('textarea', msg);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(3200);
  }
  const titles = () => page.evaluate((sel) =>
    [...document.querySelectorAll(sel)].map((e) => e.textContent), anchors.navigation.chatTitle);
  console.log('newest first :', JSON.stringify(await titles()));

  /* Pin lives in the row's own menu now: the row had a separate pin button. */
  await page.click(`${anchors.navigation.chatRow} >> nth=-1`, { button: 'right' });
  await page.waitForTimeout(400);
  await page.getByRole('menuitem', { name: 'Pin' }).click();
  await page.waitForTimeout(450);
  await page.waitForTimeout(450);
  console.log('after pinning:', JSON.stringify(await titles()));

  await page.evaluate(() => document.querySelector('.nav__collapse').focus());
  const walk = [];
  for (let i = 0; i < 4; i += 1) {
    await page.keyboard.press('ArrowDown');
    walk.push(await page.evaluate(() => (document.activeElement?.textContent ?? '').trim().slice(0, 20)));
  }
  console.log('arrow walk   :', JSON.stringify(walk));
  await page.keyboard.press('End');
  console.log('End -> ', await page.evaluate(() => (document.activeElement?.textContent ?? '').trim().slice(0, 20)));
  await shot('170-sidebar-keys');
}

if (flow === 'retryedit') {
  await page.click(anchors.navigation.newChat);
  await page.waitForTimeout(400);
  await page.fill('textarea', 'read the readme');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(7000);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(7000);

  const counts = () => page.evaluate(() => ({
    user: document.querySelectorAll('.st-msg--user').length,
    assistant: document.querySelectorAll('.st-msg--assistant').length,
  }));
  console.log('after a turn  :', JSON.stringify(await counts()));

  await page.hover('.st-msg--assistant');
  await page.waitForTimeout(250);
  await page.click('button[title="Ask again"]');
  await page.waitForTimeout(600);
  console.log('mid-retry     :', JSON.stringify(await counts()), '<- reply dropped, not duplicated');
  await page.waitForTimeout(8000);
  await page.keyboard.press('Enter').catch(() => {});
  await page.waitForTimeout(6000);
  console.log('after retry   :', JSON.stringify(await counts()));

  await page.hover('.st-msg--user');
  await page.waitForTimeout(250);
  // The button is "Rewind to here" now: the same move, named for what it does
  // to the conversation rather than for the old "Edit and ask again".
  await page.click('button[title="Rewind to here"]');
  await page.waitForTimeout(600);
  console.log('after rewind  :', JSON.stringify(await counts()),
    '| composer:', JSON.stringify(await page.inputValue('textarea')),
    '| focus:', await page.evaluate(() => document.activeElement?.tagName));
  await shot('160-retry-edit');
}

if (flow === 'palette') {
  await page.keyboard.press('Meta+k');
  await page.waitForTimeout(500);

  // focus must land inside the surface, and stay there
  const inside = () => page.evaluate(() => {
    const m = [...document.querySelectorAll('.modal')].find((x) => x.dataset.open === 'true');
    return !!(m && document.activeElement && m.contains(document.activeElement));
  });
  console.log('focus inside on open:', await inside());
  for (let i = 0; i < 14; i += 1) await page.keyboard.press('Tab');
  console.log('focus inside after 14 Tabs:', await inside());

  const top = () => page.evaluate(() =>
    [...document.querySelectorAll('.palette__row')].slice(0, 2).map((r) =>
      (r.querySelector('.navitem__text')?.textContent ?? '') +
      '[' + [...r.querySelectorAll('mark')].map((m) => m.textContent).join('') + ']'));
  for (const q of ['mtr', 'tune', 'api', '>unload', '@']) {
    await page.fill('.modal input', q);
    await page.waitForTimeout(260);
    console.log(`  ${q.padEnd(9)} -> ${JSON.stringify(await top())}`);
  }
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  console.log('closed:', await page.locator('.modal[data-open="true"]').count() === 0);
  await shot('150-palette-fuzzy');
}

if (flow === 'telemetry') {
  await page.click(anchors.navigation.newChat);
  await page.waitForTimeout(400);
  await page.fill('textarea', 'read the readme and summarise it');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(7000);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(7000);

  /* The one chip carries all three readings and is drawn before the first reply
     too, so it is what to wait for and open. */
  await page.locator(anchors.telemetry.chip('usage')).waitFor({ timeout: 90_000 }).catch(() => {});
  const chips = await page.locator(anchors.telemetry.all).count();
  console.log('telemetry chips:', chips);
  await page.locator(anchors.telemetry.chip('usage')).click();
  await page.waitForTimeout(450);
  const head = await page.textContent('.telepop__head').catch(() => null);
  const rows = await page.locator('.telepop__row').count();
  const sections = await page.locator('.telepop__section-title').allTextContents();
  console.log(`  usage: head="${head?.trim()}" rows=${rows} sections=${JSON.stringify(sections)}`);
  await shot('140-telepop-usage');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  if (await page.locator('.telepop').count()) console.log('  WARNING: usage did not close on Escape');
  await page.click(anchors.chrome.theme);
  await page.waitForTimeout(500);
  await page.locator(anchors.telemetry.chip('usage')).click();
  await page.waitForTimeout(450);
  await shot('141-telepop-dark');
  await page.keyboard.press('Escape');
}

if (flow === 'focus') {
  await page.click(anchors.navigation.newChat);
  await page.waitForTimeout(400);
  await page.fill('textarea', 'Explain what a KV cache does, in plain words');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(7000);
  await shot('130-chat-normal');
  await page.keyboard.press('Meta+Shift+F');
  await page.waitForTimeout(900);
  await shot('131-focus-mode');
  // reading size should move only the conversation
  await page.keyboard.press('Escape');
  await page.waitForTimeout(700);
  const exited = await page.evaluate(() => !document.documentElement.dataset.focus);
  console.log('Esc left focus mode:', exited);
}

if (flow === 'overlays') {
  await page.goto(`${BASE}/#/chat`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1200);
  await page.keyboard.press('Meta+k');
  await page.waitForTimeout(700);
  await shot('120-palette');
  await page.type('.modal input', 'serv');
  await page.waitForTimeout(500);
  await shot('121-palette-filtered');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  await page.keyboard.press('Meta+Slash');
  await page.waitForTimeout(700);
  await shot('122-shortcuts');
}

if (flow === 'sampling') {
  await page.click(anchors.navigation.newChat);
  await page.waitForTimeout(500);
  await page.click('button[title="Chat options"]');
  await page.waitForTimeout(400);
  await page.click('text=Response settings');
  await page.waitForTimeout(900);
  await shot('95-sampling-drawer');
  const slider = page.locator('.st-slider').first();
  await slider.focus();
  for (let i = 0; i < 6; i += 1) await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(900);
  await shot('96-sampling-changed');
}

if (flow === 'commands') {
  await page.click(anchors.navigation.newChat);
  await page.waitForTimeout(400);
  await page.click('textarea');
  await page.type('textarea', '/');
  await page.waitForTimeout(600);
  await shot('80-slash-menu');
  await page.type('textarea', 'mon');
  await page.waitForTimeout(500);
  await shot('81-slash-filtered');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  await page.keyboard.press('Meta+Slash');
  await page.waitForTimeout(700);
  await shot('82-shortcuts');
}

if (flow.startsWith('tour')) {
  const prefix = process.argv[3] ?? 'tour';
  // tour-dark flips the theme first so both palettes are captured from one run.
  if (flow === 'tour-dark') {
    await page.click(anchors.chrome.theme);
    await page.waitForTimeout(600);
  }
  const routes = ['launch', 'chat', 'models', 'tuning', 'serving', 'monitor', 'workspace', 'skills', 'settings'];
  for (const r of routes) {
    await page.goto(`${BASE}/#/${r}`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1600);
    await shot(`${prefix}-${r}`);
  }
  await page.goto(`${BASE}/#/setup`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2000);
  await shot(`${prefix}-setup`);
}

if (flow === 'light') {
  /* Sets the theme rather than toggling to it: this flow used to click
     "Switch to light", which only exists while the app is dark. Light is the
     default now, so the control was correctly absent and the flow failed on a
     button that should not have been there. */
  await page.evaluate(() => {
    const raw = JSON.parse(localStorage.getItem('nostroma.prefs.v2') ?? '{}');
    localStorage.setItem('nostroma.prefs.v2', JSON.stringify({ ...raw, theme: 'light' }));
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1200);
  await page.goto(`${BASE}/#/models`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1200);
  await shot('50-models-light');
  await page.goto(`${BASE}/#/monitor`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1400);
  await shot('51-monitor-light');
}

await browser.close();
console.log(problems.length ? `problems:\n  ${problems.slice(0, 10).join('\n  ')}` : 'no console errors');
