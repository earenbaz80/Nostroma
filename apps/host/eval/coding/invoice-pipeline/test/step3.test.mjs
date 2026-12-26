import assert from 'node:assert/strict';
import { invoiceLabel, invoiceTotal } from '../src/invoice.js';

const items = [{ priceCents: 1000, quantity: 2 }];
assert.equal(invoiceTotal(items, 10, 8), 1944);
assert.equal(invoiceLabel(items, 10, 8), '$19.44');
console.log('invoice step 3 passed');
