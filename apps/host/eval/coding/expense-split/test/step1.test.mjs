import assert from 'node:assert/strict';
import { formatCents } from '../src/money.js';

assert.equal(formatCents(1005), '$10.05');
assert.equal(formatCents(5), '$0.05');
assert.equal(formatCents(0), '$0.00');
console.log('expense step 1 passed');
