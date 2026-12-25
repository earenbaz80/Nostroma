import assert from 'node:assert/strict';
import { routeParams } from '../src/params.js';

assert.deepEqual(routeParams('/users/:id', '/users/a%20b'), { id: 'a b' });
assert.deepEqual(
  routeParams('/users/:id/posts/:postId', '/users/7/posts/99'),
  { id: '7', postId: '99' },
);
console.log('router step 3 passed');
