// The menu draws its 1px edge on the inside of its own box, so the box has to sit on whole screen pixels: half a pixel off and the
// line spreads over two and reads 2.57:1 instead of 3.46:1. Whole CSS pixels are not enough, because the page is zoomed by "Interface
// size" and a screen may be denser than 1x (one screen pixel is 1 / (scale x DPR) of a CSS pixel). This mounts the real FloatingMenu in
// a DOM and reads the position it writes, then changes the density and reads it again: a change to the snap, or to the density watch,
// fails here. The placement maths itself is held in tests/overlay-place.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';

const root = resolve(import.meta.dirname, '..');

// Two stubs: the translation helper (the test reads positions, not words) and the frame measure, whose probe cannot work in jsdom.
// The shim keeps the real placement and the real snap, so the menu is mounted with the code that ships.
const stubs = {
  name: 'stubs',
  setup(b) {
    b.onResolve({ filter: /^\.\/i18n$/ }, () => ({ path: './i18n', namespace: 'stub' }));
    b.onResolve({ filter: /^\.\.\/lib\/overlay-place$/ }, () => ({ path: '../lib/overlay-place', namespace: 'shim' }));
    // The Popover's close button: the test reads the panel's position, not its controls, and the real layer pulls the store into the bundle.
    b.onResolve({ filter: /^\.\/ui$/ }, () => ({ path: './ui', namespace: 'ui' }));
    b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export const tr = (s) => s;', loader: 'js' }));
    b.onLoad({ filter: /.*/, namespace: 'ui' }, () => ({ contents: 'export const IconBtn = () => null;', loader: 'js' }));
    b.onLoad({ filter: /.*/, namespace: 'shim' }, () => ({
      contents: 'export * from "./src/lib/overlay-place.ts";\n'
        + 'export const measureFrame = () => ({ scale: globalThis.__frame.scale, viewport: globalThis.__frame.viewport });',
      loader: 'js',
      resolveDir: root,
    }));
  },
};

const bundle = async (opts) => (await build({ write: false, bundle: true, platform: 'node', ...opts })).outputFiles[0].text;
const out = await bundle({
  entryPoints: [resolve(root, 'src/components/FloatingMenu.tsx')], format: 'cjs', jsx: 'automatic',
  plugins: [stubs], external: ['react', 'react-dom', 'react/jsx-runtime'], loader: { '.json': 'json' },
});
const require = createRequire(resolve(root, 'package.json'));
const mod = { exports: {} };
new Function('module', 'exports', 'require', out)(mod, mod.exports, require);
const { FloatingMenu } = mod.exports;
// The same shim for the Popover, so the panel is mounted with the code that ships.
const popOut = await bundle({
  entryPoints: [resolve(root, 'src/components/Popover.tsx')], format: 'cjs', jsx: 'automatic',
  plugins: [stubs], external: ['react', 'react-dom', 'react/jsx-runtime'], loader: { '.json': 'json' },
});
const popMod = { exports: {} };
new Function('module', 'exports', 'require', popOut)(popMod, popMod.exports, require);
const { Popover } = popMod.exports;
const React = require('react');
const { createRoot } = require('react-dom/client');
const { flushSync } = require('react-dom');
const place = await bundle({ entryPoints: [resolve(root, 'src/lib/overlay-place.ts')], format: 'esm' });
const { snapToScreenGrid } = await import(`data:text/javascript;base64,${Buffer.from(place).toString('base64')}`);

/** A DOM with what the panel asks for: matchMedia, an anchor rect and a way to fire a density change. */
function dom({ dpr, scale, anchorLeft, mount = 'menu' }) {
  const page = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://127.0.0.1/' });
  const { window } = page;
  Object.defineProperty(window, 'devicePixelRatio', { value: dpr, writable: true, configurable: true });
  const queries = [];
  window.matchMedia = (text) => {
    const listeners = new Set();
    const mq = {
      media: text, matches: false,
      addEventListener: (_, fn) => listeners.add(fn),
      removeEventListener: (_, fn) => listeners.delete(fn),
      fire: () => { for (const fn of [...listeners]) fn({ media: text, matches: true }); },
    };
    queries.push(mq);
    return mq;
  };
  // Node 26 has getter-only globals for some of these, so they are redefined rather than assigned.
  // jsdom has no ResizeObserver, which the Popover watches.
  const observers = [['window', window], ['document', window.document], ['navigator', window.navigator],
    ['ResizeObserver', class { observe() { } disconnect() { } }]];
  for (const [name, value] of observers)
    Object.defineProperty(globalThis, name, { value, writable: true, configurable: true });
  globalThis.__frame = { scale, viewport: { width: 1280, height: 900 } };
  const anchor = window.document.createElement('button');
  window.document.body.append(anchor);
  const rect = { left: anchorLeft, top: 500, width: 100, height: 30 };
  anchor.getBoundingClientRect = () => ({ ...rect, right: rect.left + rect.width, bottom: rect.top + rect.height, x: rect.left, y: rect.top });
  const into = window.document.createElement('div');
  window.document.body.append(into);
  const root = createRoot(into);
  const props = { anchor, title: 'x', onClose() { } };
  flushSync(() => root.render(mount === 'popover'
    ? React.createElement(Popover, props, 'row')
    : React.createElement(FloatingMenu, props, 'row')));
  const panel = window.document.querySelector(mount === 'popover' ? '.anchored-popover' : '.menu');
  const read = () => ({ left: Number.parseFloat(panel.style.left), top: Number.parseFloat(panel.style.top) });
  return { window, queries, root, read };
}

// A CSS length is kept with six decimals, so a position that is on the grid can be a thousandth of a screen pixel off it.
const GRID = 0.005;
const onGrid = (value, scale, dpr) => {
  const device = value * scale * dpr;
  return Math.abs(device - Math.round(device));
};

test('at 90% on a 2x screen the menu sits on whole screen pixels, not on whole CSS pixels', () => {
  const { read, root } = dom({ dpr: 2, scale: 0.9, anchorLeft: 668.2 });
  const { left, top } = read();
  assert.ok(onGrid(left, 0.9, 2) < GRID, `left ${left} is ${left * 1.8} screen pixels: not a whole one`);
  assert.notEqual(left, Math.round(left), `left ${left} is a whole CSS pixel, which is the coarser grid`);
  assert.ok(onGrid(top, 0.9, 2) < GRID, `top ${top} is not on the screen grid`);
  const snapped = snapToScreenGrid({ left, top }, 0.9, 2);
  assert.ok(Math.abs(left - snapped.left) * 1.8 < GRID && Math.abs(top - snapped.top) * 1.8 < GRID,
    `the position is the one the snap asks for (${left}, ${top} against ${snapped.left}, ${snapped.top})`);
  root.unmount();
});

test('at 100% on a 1x screen one screen pixel is one CSS pixel, so the position is a whole number', () => {
  const { read, root } = dom({ dpr: 1, scale: 1, anchorLeft: 668.4 });
  const { left, top } = read();
  assert.equal(left, 668, 'left is a whole CSS pixel');
  assert.equal(Number.isFinite(top), true, 'top is a number');
  assert.ok(onGrid(left, 1, 1) < GRID, 'left is a whole screen pixel too');
  root.unmount();
});

test('the window moves to a screen at 1.5x: the open menu is placed again on the finer grid', () => {
  const { window, queries, read, root } = dom({ dpr: 1, scale: 1, anchorLeft: 667.4 });
  const before = read().left;
  assert.equal(before, 667, 'placed on the 1x grid first');
  assert.ok(Math.abs(before * 1.5 - Math.round(before * 1.5)) > GRID, 'and that position is off the 1.5x grid');
  window.devicePixelRatio = 1.5;
  const live = queries[queries.length - 1];
  assert.ok(live, 'the menu watches the density');
  flushSync(() => live.fire());
  const { left, top } = read();
  assert.notEqual(left, before, 'the menu moved to reach the finer grid');
  assert.ok(onGrid(left, 1, 1.5) < GRID, `after the change left ${left} is ${left * 1.5} screen pixels: not a whole one`);
  const target = snapToScreenGrid({ left, top }, 1, 1.5);
  assert.ok(Math.abs(left - target.left) * 1.5 < GRID && Math.abs(top - target.top) * 1.5 < GRID,
    `the new position is the snapped one (${left}, ${top} against ${target.left}, ${target.top})`);
  root.unmount();
});

// The Popover draws the same 1px edge, so its box has to sit on the same grid. It is mounted the same way and its written position is read
// the same way: at 90% on a 2x screen, whole CSS pixels land on 0.8 of a screen pixel, so the panel must not use them.
test('the Popover sits on whole screen pixels too, like the menu', () => {
  const { read, root } = dom({ dpr: 2, scale: 0.9, anchorLeft: 668.2, mount: 'popover' });
  const { left, top } = read();
  assert.ok(Number.isFinite(left) && Number.isFinite(top), `the popover wrote ${left} / ${top}`);
  assert.ok(onGrid(left, 0.9, 2) < GRID, `left ${left} is ${left * 1.8} screen pixels: not a whole one`);
  assert.ok(onGrid(top, 0.9, 2) < GRID, `top ${top} is ${top * 1.8} screen pixels: not a whole one`);
  assert.notEqual(left, Math.round(left), `left ${left} is a whole CSS pixel, which is the coarser grid`);
  const snapped = snapToScreenGrid({ left, top }, 0.9, 2);
  assert.ok(Math.abs(left - snapped.left) * 1.8 < GRID && Math.abs(top - snapped.top) * 1.8 < GRID,
    `the position is the one the snap asks for (${left}, ${top} against ${snapped.left}, ${snapped.top})`);
  root.unmount();
});

// The same sweep the contrast tests make over the palettes, for the position: every Interface size and every usual screen density the
// app meets. The menu is mounted once per case, and the position it writes has to be a whole 1 / (scale x DPR) of a CSS pixel, not a
// whole CSS pixel. A future change that rounds to the CSS grid, or forgets the density, fails in one of these rows.
test('every Interface size and density: the placed menu sits on 1 / (scale x DPR) pixels', () => {
  const SCALES = [0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];    // the "Interface size" choices (store.ts)
  const DENSITIES = [1, 1.5, 2];
  const rows = [];
  for (const scale of SCALES) for (const dpr of DENSITIES) {
    const { read, root } = dom({ dpr, scale, anchorLeft: 668.2 });
    const { left, top } = read();
    const tag = `scale ${scale} DPR ${dpr}`;
    rows.push(`${tag.padEnd(20)} ${left} / ${top}`);
    assert.ok(onGrid(left, scale, dpr) < GRID, `${tag}: left ${left} is ${left * scale * dpr} screen pixels, not a whole one`);
    assert.ok(onGrid(top, scale, dpr) < GRID, `${tag}: top ${top} is ${top * scale * dpr} screen pixels, not a whole one`);
    // The snap is idempotent: the position it writes is a point of its own grid.
    const again = snapToScreenGrid({ left, top }, scale, dpr);
    assert.ok(Math.abs(again.left - left) * scale * dpr < GRID && Math.abs(again.top - top) * scale * dpr < GRID,
      `${tag}: snapping ${left}, ${top} again moved it to ${again.left}, ${again.top}`);
    root.unmount();
  }
  console.log(rows.join('\n'));
});
