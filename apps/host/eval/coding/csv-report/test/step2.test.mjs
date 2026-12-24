import assert from 'node:assert/strict';
import { sumByCategory } from '../src/aggregate.js';

assert.deepEqual(
  sumByCategory([['Books', 10], ['Toys', 5], ['Books', 2]]),
  { Books: 12, Toys: 5 },
);
console.log('csv step 2 passed');
