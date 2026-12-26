import assert from 'node:assert/strict';
import { lineTotal } from '../src/ledger.js';
import { applyDiscount } from '../src/discount.js';
import { applyTax } from '../src/tax.js';

assert.equal(lineTotal({ priceCents: 1250, quantity: 3 }), 3750);
assert.equal(applyDiscount(1000, 15), 850);
assert.equal(applyDiscount(1250, 20), 1000);
assert.equal(applyTax(850, 10), 935);
assert.equal(applyTax(1000, 8), 1080);
console.log('ledger step 3 passed');
