import assert from 'node:assert/strict';
import { countLevels } from '../src/count.js';

assert.deepEqual(countLevels(['error a', 'warn b', 'error c']), { error: 2, warn: 1 });
console.log('log step 2 passed');
