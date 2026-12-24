// A block in an answer is handed to the Workbench instead of being copied: a
// shell fence runs in the terminal, a page or script opens in the sandbox. This
// pins which fences get which button, and how a bare script is wrapped (its
// logs and throws reach the sandbox console instead of a blank frame).
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { build } from 'esbuild';

/** Removing the scratch folder is housekeeping, not a question the test asks: a lock left by the OS is not a failure. */
const removeScratch = dir => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* left to the OS */ } };

const root = resolve(import.meta.dirname, '..');
const entry = [
  "import React from 'react'; import { renderToStaticMarkup } from 'react-dom/server';",
  "import { Markdown } from './src/components/Markdown.tsx';",
  "import { opensInSandbox, sandboxDocument } from './src/lib/workbench-bridge.ts';",
  "export { opensInSandbox, sandboxDocument };",
  "export const page = (text) => renderToStaticMarkup(React.createElement(Markdown, { text }));",
].join('\n');

const bundle = await build({
  stdin: { contents: entry, resolveDir: root, loader: 'ts' },
  bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic',
  external: ['katex', 'katex/dist/katex.min.css'],
  plugins: [{ name: 'stub', setup(b) {
    b.onResolve({ filter: /^\.\.?\/ui$/ }, () => ({ path: 'ui', namespace: 'test-stub' }));
    b.onLoad({ filter: /.*/, namespace: 'test-stub' }, () => ({ contents: 'export const IconBtn = () => null; export const Btn = () => null; export const Icon = () => null; export const Select = () => null;' }));
  } }],
});
/* The bundle goes to a file: it is large, and a data: URL is a poor place to
   import 70 KB of React from. React's server build is CommonJS (it requires
   `util`), so the file is `.cjs` and is required rather than imported. */
const dir = mkdtempSync(join(tmpdir(), 'nostroma-handoff-'));
after(() => removeScratch(dir));
const file = join(dir, 'handoff.cjs');
writeFileSync(file, bundle.outputFiles[0].text);
const { page, opensInSandbox, sandboxDocument } = createRequire(import.meta.url)(file);

const fence = (language, code) => `Here:\n\n\`\`\`${language}\n${code}\n\`\`\`\n`;

test('an html block offers the sandbox, not the terminal', () => {
  const html = page(fence('html', '<h1>hi</h1>'));
  assert.match(html, /ns-code__sandbox/);
  assert.match(html, />Sandbox</);
  assert.doesNotMatch(html, /ns-code__run/);
});

test('a script block offers the sandbox too', () => {
  assert.match(page(fence('js', 'console.log(1)')), /ns-code__sandbox/);
  assert.match(page(fence('javascript', 'console.log(1)')), /ns-code__sandbox/);
});

test('a shell block still offers the terminal and no sandbox', () => {
  const html = page(fence('bash', 'ls -la'));
  assert.match(html, /ns-code__run/);
  assert.match(html, />Run</);
  assert.doesNotMatch(html, /ns-code__sandbox/);
});

test('a block the sandbox cannot run offers neither', () => {
  const html = page(fence('python', 'print(1)'));
  assert.doesNotMatch(html, /ns-code__sandbox|ns-code__run/);
  assert.equal(opensInSandbox('python'), false);
  assert.equal(opensInSandbox('ts'), false);
  assert.equal(opensInSandbox('HTML'), true);
});

test('a followed project runs at the preview address; only a code block keeps srcDoc', () => {
  const source = readFileSync(join(root, 'src', 'components', 'Workbench.tsx'), 'utf8');
  assert.match(source, /const frameSrc = src;/, 'la direccion que el frame esta mostrando manda sobre la de entrada');
  assert.match(source, /\/api\/preview\/origin\?\$\{previewQuery\}/, 'el origen del proyecto se le pide al host');
  assert.match(source, /setSrc\(previewAddress\(origin, page\.path, page\.mtimeMs\)\)/, 'el iframe apunta al origen del proyecto, con el sello del archivo');
  assert.match(source, /sandbox="allow-scripts allow-same-origin"/, 'el preview corre en su propio origen: la pagina tiene storage y no toca el de la app');
  assert.match(source, /src=\{frameSrc \?\? undefined\}/, 'y pide esa direccion');
  assert.match(source, /key="live-follow"/, 'una reescritura no re-monta el frame: navega y se le devuelve su estado');
  assert.match(source, /onLoad=\{placeBack\}/, 'al cargar el documento nuevo se le pone de vuelta lo que tenia');
  assert.doesNotMatch(source, /key=\{`\$\{revision\}-\$\{Math\.round\(page\?\.mtimeMs/);
});

test('a page is handed over untouched', () => {
  assert.equal(sandboxDocument('<h1>hi</h1>', 'html'), '<h1>hi</h1>');
});

test('a script arrives wrapped, so the console strip has something to show', () => {
  const doc = sandboxDocument('console.log(1)', 'js');
  assert.match(doc, /^<!doctype html>/);
  assert.match(doc, /<script>\nconsole\.log\(1\)\n<\/script>/);
});

test('a closing script tag inside the block cannot end the wrapper', () => {
  const doc = sandboxDocument('document.write("</script>")', 'javascript');
  assert.equal(doc.match(/<\/script>/g).length, 1);
  assert.match(doc, /<\\\/script>/);
});
