import assert from 'node:assert/strict';
import { parseConfig } from '../src/parse.js';

assert.deepEqual(
  parseConfig('# comment\nurl = https://example.com/?a=1\nname = demo\n'),
  { url: 'https://example.com/?a=1', name: 'demo' },
);
assert.deepEqual(parseConfig('a=b=c'), { a: 'b=c' });
assert.deepEqual(parseConfig('empty='), { empty: '' });
console.log('parse tests passed');
