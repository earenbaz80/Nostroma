import assert from 'node:assert/strict';
import { splitLogLines } from '../src/lines.js';

assert.deepEqual(splitLogLines('error one\r\n\r\nwarn two\r\n'), ['error one', 'warn two']);
console.log('log step 1 passed');
