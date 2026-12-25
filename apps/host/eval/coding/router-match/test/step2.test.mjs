import assert from 'node:assert/strict';
import { matchRoute } from '../src/match.js';

assert.equal(matchRoute('/users/:id', '/users/42'), true);
assert.equal(matchRoute('/users/:id/posts', '/users/42/posts'), true);
assert.equal(matchRoute('/users/:id', '/users'), false);
assert.equal(matchRoute('/users/:id', '/users/42/extra'), false);
console.log('router step 2 passed');
