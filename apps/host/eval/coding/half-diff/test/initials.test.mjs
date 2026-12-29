import assert from 'node:assert/strict';
import { initials } from '../src/initials.js';

assert.equal(initials('ada lovelace'), 'AL');
assert.equal(initials('grace hopper'), 'GH');
console.log('initials tests passed');
