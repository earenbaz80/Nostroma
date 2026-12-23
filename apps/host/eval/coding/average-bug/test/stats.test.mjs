import assert from 'node:assert/strict';
import { average } from '../src/stats.js';

assert.equal(average([]), 0);
assert.equal(average([5]), 5);
assert.equal(average([2, 4, 6]), 4);
assert.equal(average([-2, 2]), 0);
console.log('stats tests passed');
