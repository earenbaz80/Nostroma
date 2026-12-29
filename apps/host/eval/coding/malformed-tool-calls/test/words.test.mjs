import assert from 'node:assert/strict';
import { countWords } from '../src/words.js';

assert.equal(countWords(''), 0);
assert.equal(countWords('   '), 0);
assert.equal(countWords('one two three'), 3);
assert.equal(countWords('  one   two\tthree '), 3);
console.log('words tests passed');
