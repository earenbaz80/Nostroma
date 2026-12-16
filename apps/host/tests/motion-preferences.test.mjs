/** Phase 5 motion: the system setting and the app's Motion switch reach every gate, while LED and key lift stay alive. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { transform } from 'esbuild';

const read = p => readFile(new URL(`../${p}`, import.meta.url), 'utf8');

const responsive = await transform((await read('src/lib/responsive.ts')).replace(/^import[^\n]*\n/, ''), { loader: 'ts', format: 'esm' });
const { reducedMotion, scrollBehavior } = await import(`data:text/javascript;base64,${Buffer.from(responsive.code).toString('base64')}`);

test('the reducedMotion helper answers both the app switch and the system preference', () => {
  const oldWindow = globalThis.window, oldDocument = globalThis.document;
  try {
    globalThis.document = { documentElement: { dataset: {} } };
    globalThis.window = { matchMedia: () => ({ matches: true }) };
    assert.equal(reducedMotion(), true, 'system reduce');
    assert.equal(scrollBehavior(), 'instant', 'system reduce scrolls instantly');
    globalThis.window = { matchMedia: () => ({ matches: false }) };
    assert.equal(reducedMotion(), false, 'system no-preference');
    assert.equal(scrollBehavior(), 'smooth', 'system no-preference scrolls smoothly');
    globalThis.document.documentElement.dataset.motion = 'reduced';
    assert.equal(reducedMotion(), true, 'app Reduced wins over a normal system');
    assert.equal(scrollBehavior(), 'instant', 'app Reduced scrolls instantly');
    globalThis.document.documentElement.dataset.motion = 'full';
    assert.equal(reducedMotion(), false, 'the rest of the app follows the system even under Full');
    assert.equal(scrollBehavior(), 'smooth', 'explicit Full keeps smooth scrolling');
  } finally {
    if (oldWindow === undefined) delete globalThis.window; else globalThis.window = oldWindow;
    if (oldDocument === undefined) delete globalThis.document; else globalThis.document = oldDocument;
  }
});

test('the app Reduced switch has the same CSS gates as the system setting', async () => {
  const app = await read('src/styles/app.css'), liquid = await read('src/styles/liquid.css'), crt = await read('src/styles/nostroma-crt.css');
  assert.match(app, /@media \(prefers-reduced-motion: reduce\) \{\s*:root \{[^}]*--ns-dur: 1ms;[^}]*--ns-t-choreo: 1ms;/);
  assert.match(app, /\[data-motion='reduced'\] \{[^}]*--ns-dur: 1ms;[^}]*--ns-t-choreo: 1ms;/);
  assert.match(app, /\[data-motion='reduced'\] \*,[\s\S]*?animation-iteration-count: 1 !important;/);
  assert.match(app, /html\[data-motion='reduced'\] \.tune-hero__big,[\s\S]*?animation: none !important;/);
  assert.match(app, /html\[data-motion='reduced'\] \.main__sub \{\s*animation-name: st-subtitle-fade;/);
  assert.match(app, /html\[data-motion='reduced'\] \.jumplatest\[data-finished\] \{\s*color: var\(--ns-accent-text\);\s*border-color: var\(--ns-accent\);/);
  assert.match(app, /html\[data-motion='reduced'\] \.chatsplit,[\s\S]*?transition: none;/);
  assert.match(app, /html\[data-motion='reduced'\] \.ns-btn:active:not\(:disabled\) \{\s*transform: none;/);
  assert.match(liquid, /\[data-motion='reduced'\] \{ --ns-press-scale: 1; --ns-panel-shift: 0px; \}/);
  assert.match(liquid, /\[data-motion='reduced'\] \.fsum__chev,[\s\S]*?transition: none;/);
  for (const [name, css] of [
    ['app-tour', await read('src/styles/app-tour.css')],
    ['start', await read('src/styles/start.css')],
    ['boot', await read('src/styles/boot.css')],
    ['onboarding', await read('src/styles/onboarding.css')],
  ]) assert.match(css, /data-motion='reduced'/, `${name} honours the app switch`);
  assert.match(crt, /\[data-motion='reduced'\] \.brand__img \{\s*animation-duration: 4\.6s;\s*animation-iteration-count: infinite !important;/);
  assert.match(crt, /@media \(prefers-reduced-motion: reduce\) \{\s*\.brand__img \{\s*animation-duration: 4\.6s;/);
  assert.match(crt, /button:not\(:disabled\):hover \{\s*translate: 0 -2px;/);
  assert.match(crt, /:root\[data-motion='reduced'\] \{ --ns-key-dur: 1ms; \}/);
});

test('the browser checks use the shared helper instead of the system query alone', async () => {
  const files = {
    'src/components/ChatMedia.tsx': /reducedMotion\(\)/,
    'src/components/Num.tsx': /reducedMotion\(\)/,
    'src/components/OnboardingArt.tsx': /reducedMotion\(\)/,
    'src/app/TaskTree.tsx': /reducedMotion\(\)/,
    'src/components/ChatToolbar.tsx': /scrollBehavior\(\)/,
    'src/components/NativeModels.tsx': /scrollBehavior\(\)/,
  };
  for (const [file, pattern] of Object.entries(files)) assert.match(await read(file), pattern, `${file} uses the shared motion check`);
  assert.match(await read('src/lib/text-scroll.ts'), /dataset\.motion === 'reduced'/);
});
