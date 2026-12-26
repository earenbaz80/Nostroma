import assert from 'node:assert/strict';
import { formatCents } from '../src/money.js';

assert.equal(formatCents(1234), '$12.34');
assert.equal(formatCents(5), '$0.05');
assert.equal(formatCents(0), '$0.00');
console.log('ledger step 1 passed');
