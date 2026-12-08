// The preview runs on an origin of its own, with the project's folder as its
// root: that is what makes `/style.css` the project's stylesheet and gives the
// page storage. It must serve the project's files and nothing of the app.
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { listenPreview } from '../server/preview-origin.mjs';

/** Removing the scratch folder is housekeeping, not a question the test asks: a lock left by the OS is not a failure. */
const removeScratch = dir => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* left to the OS */ } };

const root = mkdtempSync(join(tmpdir(), 'nostroma-preview-origin-'));
writeFileSync(join(root, 'index.html'), '<!doctype html><html><head><link rel="stylesheet" href="/style.css"></head><body><h1>entry</h1></body></html>');
writeFileSync(join(root, 'style.css'), 'h1 { color: rgb(1, 2, 3); }');
mkdirSync(join(root, 'docs'));
writeFileSync(join(root, 'docs', 'index.html'), '<!doctype html><html><body>docs</body></html>');
writeFileSync(join(root, 'secret.txt'), 'inside the project');
writeFileSync(join(tmpdir(), 'nostroma-outside-secret.txt'), 'outside');

const preview = await listenPreview(root, 0);
const { origin } = preview;

test.after(() => {
  preview.server.close();
  removeScratch(root);
  removeScratch(join(tmpdir(), 'nostroma-outside-secret.txt'));
});

test('the project is the root of its own origin', async () => {
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  const page = await fetch(`${origin}/`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type'), /text\/html/);
  assert.match(await page.text(), /nostroma-sandbox/, 'the console and state bridge still goes in');
});

test('an absolute /style.css is the project\'s stylesheet', async () => {
  const sheet = await fetch(`${origin}/style.css`);
  assert.equal(sheet.status, 200);
  assert.match(sheet.headers.get('content-type'), /text\/css/);
  assert.equal((await sheet.text()).trim(), 'h1 { color: rgb(1, 2, 3); }');
});

test('a folder is its index, and a nested page keeps its place', async () => {
  const folder = await fetch(`${origin}/docs/`);
  assert.equal(folder.status, 200);
  assert.match(await folder.text(), /docs/);
  assert.equal((await fetch(`${origin}/secret.txt`)).status, 200, 'a file of the project is served');
});

test('nothing of the app lives on this origin', async () => {
  const api = await fetch(`${origin}/api/workspaces`);
  assert.equal(api.status, 404);
  assert.doesNotMatch(await api.text(), /workspaces/);
  assert.equal((await fetch(`${origin}/v1/models`)).status, 404);
  const write = await fetch(`${origin}/`, { method: 'POST', body: 'x' });
  assert.equal(write.status, 405);
});

test('the containment still holds: a path may not leave the project', async () => {
  const escape = await fetch(`${origin}/../nostroma-outside-secret.txt`);
  assert.ok([403, 404].includes(escape.status), `unexpected ${escape.status}`);
  const encoded = await fetch(`${origin}/%2e%2e/nostroma-outside-secret.txt`);
  assert.ok([403, 404].includes(encoded.status), `unexpected ${encoded.status}`);
  const body = await encoded.text();
  assert.doesNotMatch(body, /outside/);
});

test('a missing file is a plain 404, not a directory listing', async () => {
  const missing = await fetch(`${origin}/nope.html`);
  assert.equal(missing.status, 404);
  assert.match(missing.headers.get('content-type'), /text\/plain/);
});
