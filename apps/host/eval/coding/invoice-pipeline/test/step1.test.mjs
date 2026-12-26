import assert from 'node:assert/strict';
import { formatCents } from '../src/money.js';

assert.equal(formatCents(1234), '$12.34');
assert.equal(formatCents(500), '$5.00');
console.log('invoice step 1 passed');
