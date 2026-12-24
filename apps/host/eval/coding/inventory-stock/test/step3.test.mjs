import assert from 'node:assert/strict';
import { stockLines } from '../src/summary.js';

const items = [
  { name: 'Widget', quantity: 5, reserved: 2 },
  { name: 'Bolt', quantity: 1, reserved: 1 },
  { name: 'Cable', quantity: 4, reserved: 1 },
];
assert.deepEqual(stockLines(items), ['Cable: 3', 'Widget: 3']);
console.log('inventory step 3 passed');
