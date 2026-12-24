import assert from 'node:assert/strict';
import { normalizePath } from '../src/normalize.js';

assert.equal(normalizePath('users//42/'), '/users/42');
assert.equal(normalizePath('/'), '/');
assert.equal(normalizePath(''), '/');
console.log('router step 1 passed');
