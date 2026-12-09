import test from 'node:test';
import assert from 'node:assert/strict';
import { proxyCompletion } from '../server/inference.mjs';

/* The speed shown while an answer streams must be the decode speed of everything generated, reasoning included, from the first
   token (the owner saw 4-5 tok/s in chat while the engine log said 48-57). The clock is the test's own: it moves only when the
   stand-in engine sends a frame, so the figures are the same on an idle computer and on a loaded one. The engine waits 4 s before
   its first frame, then sends 90 reasoning tokens at 40 a second, then a short answer; counting the answer over the whole wait
   would read about 15 tok/s. */
const frame = obj => `data: ${JSON.stringify(obj)}\n\n`;

function clockedBody({ promptMs, reasoning, answer, tokenMs }, advance) {
  let first = true;
  const chunks = [];
  for (let i = 0; i < reasoning; i++) chunks.push(frame({ choices: [{ delta: { reasoning_content: 'tok ' } }] }));
  for (let i = 0; i < answer; i++) chunks.push(frame({ choices: [{ delta: { content: 'ans ' } }] }));
  chunks.push(frame({ choices: [], usage: { prompt_tokens: 20, completion_tokens: reasoning + answer } }));
  chunks.push('data: [DONE]\n\n');
  let next = 0;
  const encoder = new TextEncoder();
  return new ReadableStream({
    pull(controller) {
      advance(first ? promptMs : tokenMs);
      first = false;
      if (next < chunks.length) controller.enqueue(encoder.encode(chunks[next++]));
      else controller.close();
    },
  });
}

test('live speed counts reasoning tokens over decode time, not the answer over the whole wait', async () => {
  const realFetch = globalThis.fetch;
  let time = 0;
  const now = () => time;
  globalThis.fetch = async () => new Response(clockedBody({ promptMs: 4000, reasoning: 90, answer: 10, tokenMs: 25 }, (ms) => { time += ms; }), { status: 200, headers: { 'content-type': 'text/event-stream' } });
  const frames = [];
  try {
    const result = await proxyCompletion({ baseUrl: 'http://127.0.0.1:9/v1', message: 'hi', onFrame: f => frames.push(f), engine: { beginReading() {}, beginThinking() {}, beginGenerating() {} }, now });
    const stats = frames.filter(f => f.type === 'stats');
    assert.ok(stats.length >= 2, 'live frames while it streams');
    const last = stats.at(-1);
    assert.ok(last.tps > 22 && last.tps < 80, `live tok/s ${last.tps} is the decode rate, not tokens over the wait including the prompt`);
    assert.ok(last.tokensOut >= 50, 'reasoning tokens are counted');
    assert.equal(result.tokensOut, 100);
    assert.ok(result.tps > 22 && result.tps < 80, `final tok/s ${result.tps}`);
  } finally { globalThis.fetch = realFetch; }
});
