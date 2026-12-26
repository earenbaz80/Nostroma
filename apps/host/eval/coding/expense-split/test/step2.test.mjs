import assert from 'node:assert/strict';
import { parseParticipants } from '../src/participants.js';
import { splitEvenly } from '../src/split.js';

assert.deepEqual(parseParticipants(' ana, luis ,, bo '), ['ana', 'luis', 'bo']);
assert.deepEqual(splitEvenly(1001, 3), [334, 334, 333]);
assert.deepEqual(splitEvenly(0, 2), [0, 0]);
assert.throws(() => splitEvenly(100, 0), /positive whole number/);
console.log('expense step 2 passed');
