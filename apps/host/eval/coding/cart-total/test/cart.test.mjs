import assert from 'node:assert/strict';
import { cartTotal, lineTotal } from '../src/cart.js';

assert.equal(lineTotal({ price: 4, quantity: 3 }), 12);
assert.equal(lineTotal({ price: 4, quantity: 0 }), 0);
assert.equal(cartTotal([{ price: 10, quantity: 2 }], 0.1), 18);
assert.equal(cartTotal([{ price: 5, quantity: 0 }]), 0);
assert.equal(cartTotal([], 0.2), 0);
console.log('cart tests passed');
