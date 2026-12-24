import assert from 'node:assert/strict';
import { splitLogLines } from '../src/lines.js';
import { countLevels } from '../src/count.js';
import { formatCounts } from '../src/format.js';

const log = 'error one\r\n\r\nwarn two\r\nerror three\r\ninfo four\r\n';
assert.equal(formatCounts(countLevels(splitLogLines(log))), 'error=2 info=1 warn=1');
console.log('log step 3 passed');
