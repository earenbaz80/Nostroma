// Retro sounds are opt-in: the setting starts off and the choice survives a
// reload. Each kind of control also makes its own sound, so a click on a menu
// item, a switch, a disclosure or the send button never sounds the same.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { build, stop } from 'esbuild';

const jsdom = await import('jsdom');
const { JSDOM } = jsdom.default ?? jsdom;
const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://localhost/' });
const w = dom.window;

/* The store reads the theme and the language at import time, and React's event
   plugins reach for the DOM by bare name. Put the page's globals in place before
   the bundle below runs. */
for (const name of ['window', 'document', 'Element', 'Node', 'HTMLElement', 'Event', 'MouseEvent', 'FocusEvent', 'KeyboardEvent', 'localStorage', 'sessionStorage', 'navigator', 'getComputedStyle', 'MutationObserver']) {
  Object.defineProperty(globalThis, name, { value: name === 'window' ? w : w[name], configurable: true, writable: true });
}
w.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
globalThis.matchMedia = w.matchMedia;
globalThis.requestAnimationFrame ??= (callback) => setTimeout(callback, 0);
globalThis.cancelAnimationFrame ??= (id) => clearTimeout(id);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

/* A small Web Audio stand-in: the player only needs to reach start() for the
   test to know that a sound was played. */
const oscillators = [];
class FakeAudioContext {
  state = 'running';
  currentTime = 0;
  destination = {};
  createOscillator() {
    return {
      type: '',
      frequency: { value: 0, setValueAtTime(value) { this.value = value; }, exponentialRampToValueAtTime() {} },
      connect() {},
      start() { oscillators.push(this); },
      stop() {},
    };
  }
  createGain() { return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} }; }
  resume() { return Promise.resolve(); }
}
w.AudioContext = FakeAudioContext;

/* act() opens a MessageChannel on every call, and the open ports keep the test
   process alive after the last test. Track the ones this file makes. */
const ports = [];
const NativeChannel = globalThis.MessageChannel;
globalThis.MessageChannel = class TrackedChannel extends NativeChannel {
  constructor(...args) { super(...args); ports.push(this.port1, this.port2); }
};
const WindowChannel = w.MessageChannel;
if (WindowChannel) w.MessageChannel = class TrackedWindowChannel extends WindowChannel {
  constructor(...args) { super(...args); ports.push(this.port1, this.port2); }
};

const root = resolve(import.meta.dirname, '..');
const entry = [
  "import React from 'react';",
  "import { act } from 'react';",
  "import { createRoot } from 'react-dom/client';",
  "import { RetroSoundSetting } from './src/components/ShellSettings.tsx';",
  "import { installRetroSounds, setRetroSoundsEnabled, soundForControl } from './src/lib/retro-sound.ts';",
  "import { handleAppShortcut } from './src/lib/commands.ts';",
  "import { PREFS_KEY, PREFS_DEFAULTS, loadPrefs } from './src/lib/store-storage.ts';",
  'export { React, act, createRoot, RetroSoundSetting, installRetroSounds, setRetroSoundsEnabled, soundForControl, handleAppShortcut, PREFS_KEY, PREFS_DEFAULTS, loadPrefs };',
].join('\n');
const bundle = await build({
  stdin: { contents: entry, resolveDir: root, loader: 'ts' },
  bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic',
});
const dir = mkdtempSync(join(tmpdir(), 'nostroma-retro-sounds-'));
const file = join(dir, 'retro-sounds.cjs');
writeFileSync(file, bundle.outputFiles[0].text);
after(() => {
  for (const port of ports) { try { port.close(); } catch { /* already closed */ } }
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* left to the OS */ }
  w.close();
  stop();
});
const { React, act, createRoot, RetroSoundSetting, installRetroSounds, setRetroSoundsEnabled, soundForControl, handleAppShortcut, PREFS_KEY, PREFS_DEFAULTS, loadPrefs } = createRequire(import.meta.url)(file);

const element = html => { const host = document.createElement('div'); host.innerHTML = html; return host.firstElementChild; };
const settle = () => new Promise(resolve => setTimeout(resolve, 10));

test('every defined sound has an action that plays it', () => {
  const catalog = readFileSync(join(root, 'src/lib/retro-sound.ts'), 'utf8');
  const names = [...catalog.matchAll(/^ {2}([a-zA-Z]+): \[/gm)].map(match => match[1]);
  assert.ok(names.length, 'the sound catalog is not empty');
  const played = new Set();
  const add = name => { if (names.includes(name)) played.add(name); };
  const strip = text => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const files = [];
  const walk = dir => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (/\.(ts|tsx)$/.test(entry.name)) files.push(path);
    }
  };
  walk(join(root, 'src'));
  for (const file of files) {
    const code = strip(readFileSync(file, 'utf8'));
    for (const call of code.matchAll(/playRetroSound\(([^)]*)\)/g))
      for (const literal of call[1].matchAll(/['"]([^'"]+)['"]/g)) add(literal[1]);
    const mood = code.match(/const MOOD_SOUND[^=]*=\s*\{([\s\S]*?)\};/);
    if (mood && code.includes('playRetroSound(sound)'))
      for (const literal of mood[1].matchAll(/:\s*['"]([^'"]+)['"]/g)) add(literal[1]);
  }
  const control = catalog.indexOf('export function soundForControl');
  if (control >= 0 && catalog.includes('playRetroSound(sound)')) {
    const open = catalog.indexOf('{', control);
    let depth = 0, end = open;
    for (; end < catalog.length; end++) {
      if (catalog[end] === '{') depth++;
      else if (catalog[end] === '}' && --depth === 0) break;
    }
    for (const literal of catalog.slice(open + 1, end).matchAll(/['"]([^'"]+)['"]/g)) add(literal[1]);
  }
  assert.deepEqual([...names].filter(name => !played.has(name)), [], 'every sound is played by an action');
});

test('the setting starts off and the switch saves both choices', async () => {
  assert.equal(PREFS_DEFAULTS.retroSounds, false, 'a first start has the sounds off');
  assert.equal(loadPrefs().retroSounds, false, 'nothing saved reads as off');

  const host = document.getElementById('root');
  const mounting = createRoot(host);
  await act(async () => mounting.render(React.createElement(RetroSoundSetting)));
  const toggle = host.querySelector('[role="switch"]');
  assert.equal(toggle.getAttribute('aria-checked'), 'false', 'the switch starts off');

  await act(async () => toggle.click());
  assert.equal(toggle.getAttribute('aria-checked'), 'true', 'the switch turns on');
  assert.equal(JSON.parse(localStorage.getItem(PREFS_KEY)).retroSounds, true, 'on is written to the saved preferences');
  assert.equal(loadPrefs().retroSounds, true, 'a reload reads it as on');

  await act(async () => toggle.click());
  assert.equal(toggle.getAttribute('aria-checked'), 'false', 'the switch turns off');
  assert.equal(JSON.parse(localStorage.getItem(PREFS_KEY)).retroSounds, false, 'off is written too');
  assert.equal(loadPrefs().retroSounds, false, 'a reload reads it as off');
  await act(async () => mounting.unmount());
});

test('every kind of control picks its own sound', () => {
  assert.equal(soundForControl(element('<button class="composer__send">Send</button>')), null, 'send has its own sound in the submit path');
  assert.equal(soundForControl(element('<details><summary>More</summary></details>').querySelector('summary')), 'open');
  assert.equal(soundForControl(element('<details open><summary>More</summary></details>').querySelector('summary')), 'close');
  assert.equal(soundForControl(element('<button role="switch" aria-checked="false"></button>')), 'toggle');
  assert.equal(soundForControl(element('<button class="ns-toggle"></button>')), 'toggle');
  assert.equal(soundForControl(element('<input type="checkbox">')), 'toggle');
  assert.equal(soundForControl(element('<input type="radio">')), 'toggle');
  assert.equal(soundForControl(element('<button role="menuitem">Copy</button>')), 'tap');
  assert.equal(soundForControl(element('<button role="tab">Files</button>')), 'tap');
  assert.equal(soundForControl(element('<button>Copy</button>')), 'tap');
  assert.equal(soundForControl(element('<a href="/settings">Settings</a>')), 'tap');
  assert.equal(soundForControl(element('<button><span>Nested</span></button>').firstElementChild), 'tap', 'a click on the label uses its button');
  assert.equal(soundForControl(element('<div>Not a control</div>')), null);
  assert.equal(soundForControl(element('<button disabled>Stop</button>')), null, 'a disabled control stays quiet');
  assert.equal(soundForControl(element('<button aria-disabled="true">Stop</button>')), null, 'an aria-disabled control stays quiet');
  assert.equal(soundForControl(element('<span data-no-retro-sound><button>Preview</button></span>').firstElementChild), null, 'the preview button opts out');
});

test('a keyboard shortcut sounds when it is handled and the sounds are on', async () => {
  const cleanup = installRetroSounds();
  window.addEventListener('keydown', handleAppShortcut);
  const press = (key, extra = {}) => document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...extra }));
  try {
    setRetroSoundsEnabled(true);
    oscillators.length = 0;
    press('k', { ctrlKey: true });
    await settle();
    assert.deepEqual(oscillators.map(o => o.frequency.value), [880, 1174], 'an app shortcut that handles the key makes its tap');

    oscillators.length = 0;
    press('Escape');
    await settle();
    assert.deepEqual(oscillators.map(o => o.frequency.value), [523, 392, 294], 'Escape closing the palette makes the close sound');

    setRetroSoundsEnabled(false);
    oscillators.length = 0;
    press('1', { ctrlKey: true });
    await settle();
    assert.equal(oscillators.length, 0, 'the same shortcut stays silent while the setting is off');

    setRetroSoundsEnabled(true);
    oscillators.length = 0;
    press('q', { ctrlKey: true });
    await settle();
    assert.equal(oscillators.length, 0, 'a key the app does not handle makes no sound');
  } finally {
    window.removeEventListener('keydown', handleAppShortcut);
    cleanup();
    setRetroSoundsEnabled(false);
  }
});

test('the global listeners do not double a control or the send action', async () => {
  const cleanup = installRetroSounds();
  const copy = element('<button>Copy</button>');
  const send = element('<button class="composer__send">Send</button>');
  document.body.append(copy, send);
  const prevent = (event) => event.preventDefault();
  try {
    setRetroSoundsEnabled(true);
    oscillators.length = 0;
    copy.click();
    assert.deepEqual(oscillators.map(o => o.frequency.value), [880, 1174], 'a mouse click sounds once');

    /* A key that activates a control clicks it too. The keydown listener must
       leave Enter and Space to that click, or the control sounds twice. */
    window.addEventListener('keydown', prevent);
    for (const key of ['Enter', ' ']) {
      oscillators.length = 0;
      copy.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      await Promise.resolve();
      assert.equal(oscillators.length, 0, `${key} is left to the control's click`);
    }
    window.removeEventListener('keydown', prevent);

    oscillators.length = 0;
    send.click();
    assert.equal(oscillators.length, 0, 'send does not add a generic click sound to its own');
  } finally {
    window.removeEventListener('keydown', prevent);
    copy.remove();
    send.remove();
    cleanup();
    setRetroSoundsEnabled(false);
  }
});
