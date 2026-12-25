import assert from 'node:assert/strict';
import { available } from '../src/stock.js';

assert.equal(available({ quantity: 5, reserved: 2 }), 3);
assert.equal(available({ quantity: 2, reserved: 1 }), 1);
console.log('inventory step 1 passed');
