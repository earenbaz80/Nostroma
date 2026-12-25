import assert from 'node:assert/strict';
import { canReserve } from '../src/reserve.js';

assert.equal(canReserve({ quantity: 5, reserved: 2 }, 3), true);
assert.equal(canReserve({ quantity: 5, reserved: 2 }, 4), false);
assert.equal(canReserve({ quantity: 5, reserved: 2 }, 0), false);
console.log('inventory step 2 passed');
