import assert from 'node:assert/strict';
import { formatPrice } from '../src/format.js';

assert.equal(formatPrice(1234), '$12.34');
assert.equal(formatPrice(500), '$5.00');
assert.equal(formatPrice(0), '$0.00');
console.log('format tests passed');
