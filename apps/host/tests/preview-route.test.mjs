// The preview frame follows a project at a real address now, so the route behind
// it is the thing that decides what a browser can read: only files inside a
// workspace, each with the type its extension names, and an HTML page that
// already carries the console bridge. Each rule gets a test here.
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { PREVIEW_MIME, previewFile, previewResponse } from '../server/preview-route.mjs';
import { SANDBOX_BRIDGE, withSandboxConsole } from '../shared/sandbox-bridge.mjs';

/** Removing the scratch folder is housekeeping, not a question the test asks: a lock left by the OS is not a failure. */
const removeScratch = dir => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* left to the OS */ } };

function folder(t) {
  const root = mkdtempSync(join(tmpdir(), 'nostroma-preview-'));
  const outside = mkdtempSync(join(tmpdir(), 'nostroma-outside-'));
  t.after(() => { removeScratch(root); removeScratch(outside); });
  writeFileSync(join(outside, 'secret.txt'), 'not for the preview');
  writeFileSync(join(root, 'index.html'), '<!doctype html><html><head><title>Page</title><script src="app.js"></script></head><body><p>hi</p></body></html>');
  writeFileSync(join(root, 'app.js'), 'console.log("ready");');
  writeFileSync(join(root, 'style.css'), 'body { color: red; }');
  writeFileSync(join(root, 'data.json'), '{"ok":true}');
  writeFileSync(join(root, 'logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg"></svg>');
  writeFileSync(join(root, 'pixel.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3]));
  writeFileSync(join(root, 'notes.zzz'), 'unknown extension');
  mkdirSync(join(root, 'site'));
  writeFileSync(join(root, 'site', 'index.html'), '<!doctype html><html><body>folder page</body></html>');
  return { root, outside };
}

test('the preview refuses anything outside the workspace, however the path is written', (t) => {
  const { root, outside } = folder(t);
  const refused = (rel, codes = ['outside']) => assert.throws(() => previewFile(root, rel), (error) => codes.includes(error.code), `${rel} debe quedar afuera`);
  refused('../secret.txt');
  refused('../../secret.txt');
  refused('%2e%2e%2fsecret.txt');
  refused('%2e%2e%5csecret.txt');
  refused('/etc/passwd', ['outside', 'missing']);
  refused('C:/Windows/win.ini');
  refused('a/../../secret.txt');
  refused('nul\u0000.txt');
  refused(resolve(outside, 'secret.txt'));
  assert.throws(() => previewFile(root, '%E0%A4%A'), (error) => error.code === 'outside', 'un encode malformed no puede colarse');
  // A file that legitimately sits inside, for contrast.
  assert.ok(previewFile(root, 'style.css').file.endsWith('style.css'));
});

test('a link that points outside the workspace is refused after it is followed', (t) => {
  const { root, outside } = folder(t);
  /* A directory junction needs no privilege on Windows, and a symbolic link
     needs none elsewhere; either one is a door out of the folder. */
  let made = null;
  for (const [target, type] of [[outside, 'junction'], [outside, 'dir'], [join(outside, 'secret.txt'), 'file']]) {
    const link = join(root, `escape-${type}`);
    try {
      symlinkSync(target, link, type);
      made = { link, type };
      break;
    } catch { /* this system refused that kind of link */ }
  }
  if (!made) {
    t.skip('this system does not let a test make a link');
    return;
  }
  const rel = made.type === 'file' ? 'escape-file' : 'escape-' + made.type + '/secret.txt';
  assert.throws(() => previewFile(root, rel), (error) => error.code === 'outside', 'el enlace se sigue y aun asi queda afuera');
});

test('the extension decides the type, and an unknown one is bytes', (t) => {
  const { root } = folder(t);
  const type = (rel) => previewResponse({ root, rel }).headers['content-type'];
  assert.equal(type('index.html'), 'text/html; charset=utf-8');
  assert.equal(type('style.css'), 'text/css; charset=utf-8');
  assert.equal(type('app.js'), 'text/javascript; charset=utf-8');
  assert.equal(type('data.json'), 'application/json; charset=utf-8');
  assert.equal(type('logo.svg'), 'image/svg+xml');
  assert.equal(type('pixel.png'), 'image/png');
  assert.equal(type('notes.zzz'), 'application/octet-stream', 'a type is never guessed');
  assert.equal(PREVIEW_MIME['.htm'], 'text/html; charset=utf-8');
  assert.equal(PREVIEW_MIME['.woff2'], 'font/woff2');
});

test('an HTML page leaves with the console bridge already in its head, once', (t) => {
  const { root } = folder(t);
  const body = previewResponse({ root, rel: 'index.html' }).body.toString('utf8');
  assert.equal(body.split(SANDBOX_BRIDGE).length - 1, 1, 'el puente va una sola vez');
  assert.ok(body.indexOf(SANDBOX_BRIDGE) > body.indexOf('<head'), 'despues de <head>');
  assert.ok(body.indexOf(SANDBOX_BRIDGE) < body.indexOf('<title>'), 'y antes de la pagina');
  assert.ok(body.indexOf(SANDBOX_BRIDGE) < body.indexOf('app.js'), 'antes del primer script de la pagina');
  assert.equal(body, withSandboxConsole(readFileSync(join(root, 'index.html'), 'utf8')), 'el mismo texto que usa la app');
  const css = previewResponse({ root, rel: 'style.css' }).body.toString('utf8');
  assert.ok(!css.includes(SANDBOX_BRIDGE), 'un archivo que no es HTML no se toca');
  const png = previewResponse({ root, rel: 'pixel.png' }).body;
  assert.deepEqual([...png], [0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3], 'los bytes llegan intactos');
});

test('a page without a head still gets the bridge before anything runs', (t) => {
  const { root } = folder(t);
  writeFileSync(join(root, 'bare.html'), '<!doctype html><p>bare</p><script>console.log(1)</script>');
  const body = previewResponse({ root, rel: 'bare.html' }).body.toString('utf8');
  assert.ok(body.startsWith('<!doctype html>'), 'el doctype sigue primero, o la pagina cae en quirks mode');
  assert.ok(body.indexOf(SANDBOX_BRIDGE) < body.indexOf('console.log(1)'), 'antes de su script');
});

test('a followed page is never cached, so an edit is read on the next stamp', (t) => {
  const { root } = folder(t);
  const first = previewResponse({ root, rel: 'index.html' });
  assert.equal(first.headers['cache-control'], 'no-store');
  assert.equal(first.headers['x-content-type-options'], 'nosniff');
  writeFileSync(join(root, 'index.html'), '<!doctype html><html><head><title>Page</title></head><body><p>second</p></body></html>');
  const second = previewResponse({ root, rel: 'index.html' });
  assert.ok(first.body.toString().includes('hi'));
  assert.ok(second.body.toString().includes('second'), 'la segunda lectura ve el archivo nuevo');
  assert.equal(Number(second.headers['content-length']), second.body.length, 'el largo es el del cuerpo servido, ya con el puente');
});

test('a folder asks for its own index, and a missing file says so', (t) => {
  const { root } = folder(t);
  assert.ok(previewResponse({ root, rel: 'site/' }).body.toString().includes('folder page'));
  assert.ok(previewResponse({ root, rel: 'site' }).body.toString().includes('folder page'));
  assert.throws(() => previewFile(root, 'nope.html'), (error) => error.code === 'missing');
  assert.throws(() => previewFile(root, 'site/index.html/../../../../etc'), (error) => ['outside', 'missing'].includes(error.code));
});
