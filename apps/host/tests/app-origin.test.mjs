// The app's API answers to its own origin and nothing else. The preview now runs
// on another port of the same host, so a hostname-only check would let a preview
// page call host controls; these tests pin host AND port.
import assert from 'node:assert/strict';
import test from 'node:test';
import { allowedOrigins, isAppOrigin, originHost, requestHost } from '../server/app-origin.mjs';

test('the app is its own origin when host and port both match', () => {
  assert.equal(isAppOrigin('http://127.0.0.1:8791', '127.0.0.1:8791'), true);
  assert.equal(isAppOrigin('http://localhost:8791', 'localhost:8791'), true);
  assert.equal(isAppOrigin('http://[::1]:8791', '[::1]:8791'), true);
});

test('another port on the same host is another origin, and is refused', () => {
  assert.equal(isAppOrigin('http://127.0.0.1:8793', '127.0.0.1:8791'), false, 'the preview origin must not reach the API');
  assert.equal(isAppOrigin('http://127.0.0.1:5199', '127.0.0.1:8791'), false, 'a random loopback port is not the app');
  assert.equal(isAppOrigin('http://localhost:8791', '127.0.0.1:8791'), false, 'localhost and 127.0.0.1 are different hosts');
});

test('no address, and the opaque origin of a sandboxed page, are not the app', () => {
  assert.equal(isAppOrigin(null, '127.0.0.1:8791'), false);
  assert.equal(isAppOrigin('null', '127.0.0.1:8791'), false);
  assert.equal(isAppOrigin('not an address', '127.0.0.1:8791'), false);
  assert.equal(isAppOrigin('http://127.0.0.1:8791', undefined), false);
});

test('an origin named on purpose is the one exception the guard takes', () => {
  const extra = allowedOrigins(' http://127.0.0.1:5199 , ,http://localhost:5199');
  assert.deepEqual(extra, ['http://127.0.0.1:5199', 'http://localhost:5199']);
  assert.equal(isAppOrigin('http://127.0.0.1:5199', '127.0.0.1:8791', extra), true, 'the dev server proxies /api');
  assert.equal(isAppOrigin('http://127.0.0.1:5200', '127.0.0.1:8791', extra), false);
  assert.deepEqual(allowedOrigins(''), []);
});

test('host and port are read the same way from an Origin and a Host header', () => {
  assert.equal(originHost('http://127.0.0.1:8791'), '127.0.0.1:8791');
  assert.equal(originHost('https://Example.COM'), 'example.com');
  assert.equal(requestHost('127.0.0.1:8791'), '127.0.0.1:8791');
  assert.equal(requestHost('[::1]:8791'), '[::1]:8791');
  assert.equal(originHost(''), null);
  assert.equal(requestHost(''), null);
});
