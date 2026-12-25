import assert from 'node:assert/strict';
import { applyDiscount } from '../src/totals.js';

assert.equal(applyDiscount(1000, 10), 900);
assert.equal(applyDiscount(2000, 25), 1500);
console.log('invoice step 2 passed');
