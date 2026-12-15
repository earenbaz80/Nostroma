// The thinking ring used to be drawn and tested but never fed: Chat passed no
// progress, so on screen the ring stayed empty for the whole answer. This covers
// the rule that decides the fraction (the chat's own finished answers, not a
// guessed total) and the two places the chat hands it to the face.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import { build } from 'esbuild';

const root = resolve(import.meta.dirname, '..');

async function moduleAt(path) {
  const result = await build({ entryPoints: [fileURLToPath(new URL(path, import.meta.url))], bundle: true, write: false, platform: 'node', format: 'esm' });
  return import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`);
}

const lib = await moduleAt('../src/lib/reply-progress.ts');

test('the expected length is the median of the chat’s finished answers', () => {
  assert.equal(lib.expectedReplyChars([]), lib.REPLY_FALLBACK_CHARS, 'a chat with no answer yet uses the fallback');
  assert.equal(lib.expectedReplyChars(['x'.repeat(1000)]), 1000);
  assert.equal(lib.expectedReplyChars(['x'.repeat(1000), 'x'.repeat(2000)]), 1500, 'an even count takes the middle two');
  assert.equal(lib.expectedReplyChars(['x'.repeat(1000), 'x'.repeat(1200), 'x'.repeat(50000)]), 1200, 'the median, so one long answer does not stretch the gauge');
  assert.equal(lib.expectedReplyChars(['x'.repeat(40)]), lib.REPLY_MIN_EXPECTED_CHARS, 'a very short answer is not a gauge');
  assert.equal(lib.expectedReplyChars(['', '   ']), lib.REPLY_FALLBACK_CHARS, 'blank answers are not answers');
});

test('only finished assistant answers are measured, newest last', () => {
  const message = (id, content, extra = {}) => ({ id, role: 'assistant', content, ...extra });
  const messages = [
    { id: 'u1', role: 'user', content: 'a question' },
    message('a1', 'first'),
    message('a2', 'still arriving', { streaming: true }),
    message('a3', 'failed', { error: 'boom' }),
    message('a4', '   '),
    message('a5', 'last'),
  ];
  assert.deepEqual(lib.finishedReplies(messages, 'a2'), ['first', 'last'], 'the reply in flight, errors, blanks and the person’s own messages are left out');
  assert.deepEqual(lib.finishedReplies(messages), ['first', 'last'], 'without a current id every finished answer counts');
  const many = Array.from({ length: 20 }, (_, i) => message(`m${i}`, `${i}`));
  assert.equal(lib.finishedReplies(many).length, lib.REPLY_SAMPLE, 'only the last dozen are read');
  assert.equal(lib.finishedReplies(many).at(-1), '19', 'and they are the newest ones');
});

test('the ring fills with the reply and stops short until the answer ends', () => {
  const previous = ['x'.repeat(1000)];
  assert.equal(lib.replyProgress({ content: '', streaming: true, previous }), 0, 'nothing yet: the ring is empty');
  assert.equal(lib.replyProgress({ content: 'x'.repeat(250), streaming: true, previous }), 0.25);
  assert.equal(lib.replyProgress({ content: 'x'.repeat(500), streaming: true, previous }), 0.5, 'half an answer of the usual length is half a ring');
  assert.equal(lib.replyProgress({ content: 'x'.repeat(2000), streaming: true, previous }), lib.REPLY_STREAM_CAP, 'still arriving: never full');
  assert.equal(lib.replyProgress({ content: 'x'.repeat(5000), streaming: true, previous }), lib.REPLY_STREAM_CAP);
  assert.equal(lib.replyProgress({ content: 'x'.repeat(500), streaming: false, previous }), 1, 'the answer ended: full');
  assert.equal(lib.replyProgress({ content: '   ', streaming: false, previous }), 0, 'an empty answer is never full');
  let last = -1;
  for (const chars of [1, 10, 100, 400, 800, 1200, 4000]) {
    const value = lib.replyProgress({ content: 'x'.repeat(chars), streaming: true, previous });
    assert.ok(value >= last, 'the ring never goes backwards while text arrives');
    assert.ok(value <= 1, 'and never more than a full ring');
    last = value;
  }
});

test('the chat hands the fill to both faces it draws', () => {
  const chat = readFileSync(join(root, 'src', 'screens', 'Chat.tsx'), 'utf8');
  assert.match(chat, /import \{ finishedReplies, replyProgress \} from '\.\.\/lib\/reply-progress'/, 'the chat reads the rule');
  assert.match(chat, /const replyFill = replyProgress\(\{ content: lastReply\?\.content \?\? '', streaming: !!lastReply\?\.streaming, previous: finishedReplies\(session\?\.messages \?\? \[\], lastReply\?\.id\) \}\)/, 'from the reply in flight and the finished ones');
  assert.match(chat, /const face = <Nono [^>]*progress=\{replyFill\}/, 'the face carries the fill');
  assert.equal((chat.match(/nonoCorner === 'top' \? face : null/g) ?? []).length, 2, 'the top corner in both branches');
  assert.equal((chat.match(/nonoCorner === 'bottom' \? face : null/g) ?? []).length, 2, 'the bottom corner in both branches');
  assert.doesNotMatch(chat, /<Nono [^>]*\n/, 'the face is still rendered on one line');
});
