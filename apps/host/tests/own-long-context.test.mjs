/**
 * P3.4: long-context behaviour with the scripted worker at 32K and 64K.
 *
 * The worker has a real window and refuses a request whose prompt would leave no room to
 * answer (the engine's 400). A long chat with dense messages must finish every turn without
 * any refused request, summarising older history when needed. This is a scripted integration
 * check, not a model-quality or speed measurement; the real-engine run is recorded separately
 * when supported hardware is available.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createOwnRuntime } from '../server/agent/own-loop.mjs';
import { startScriptedWorker } from './helpers/scripted-worker.mjs';

const tempDir = t => {
  const dir = mkdtempSync(join(tmpdir(), 'nostroma-own-long-'));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* best effort */ } });
  return dir;
};
/** Dense but non-repeating text: the scripted echo stays under the local repeat guard while still filling the window. */
const dense = (chars, salt = 0) => {
  let out = '';
  for (let i = 0; out.length < chars; i += 1) out += `w${(i + salt).toString(36)} `;
  return out.slice(0, chars);
};
const summarizeRequests = worker => worker.requests.filter(request => String(request.raw ?? '').includes('Summarize this earlier conversation'));

for (const { context, chars, rounds } of [
  { context: 32768, chars: 4000, rounds: 9 },
  { context: 65536, chars: 7500, rounds: 9 },
]) {
  test(`own long context: ${context / 1024}K chat completes ${rounds} dense rounds with no refused request`, async t => {
    const worker = await startScriptedWorker({ chunkDelayMs: 1, window: context, charsPerToken: 2 });
    t.after(() => worker.close());
    const dataDir = tempDir(t);
    const runtime = createOwnRuntime({
      dataDir,
      localInstances: () => [{ id: 'local-1', label: 'Scripted', modelId: 'scripted-model', baseUrl: worker.url, key: '', context }],
      summaryTimeoutMs: 2000,
    });
    t.after(() => runtime.close());

    const history = [];
    const notes = [];
    for (let i = 0; i < rounds; i++) {
      const frames = [];
      const message = `SCRIPT:echo round${i} ${dense(chars, i * 3000)}`;
      const result = await runtime.runTurn({
        chatId: `chat-long-${context}`, message, workspacePath: dataDir, history: [...history],
        onFrame: frame => frames.push(frame),
      });
      assert.equal(result.error, undefined, `round ${i} ended cleanly`);
      const errors = frames.filter(frame => frame.type === 'error');
      assert.equal(errors.length, 0, `round ${i} has no error frame: ${JSON.stringify(errors[0] ?? null).slice(0, 200)}`);
      const done = frames.filter(frame => frame.type === 'done').at(-1);
      assert.ok(done, `round ${i} has a done frame`);
      assert.equal(done.finishReason, 'stop', `round ${i} ended normally, not cut or cancelled`);
      const answer = frames.filter(frame => frame.type === 'delta' && !frame.own && !frame.noteReason).map(frame => frame.text).join('');
      assert.match(answer, new RegExp(`^round${i}`), `round ${i} answered its own prompt`);
      notes.push(...frames.filter(frame => frame.type === 'delta' && frame.noteReason === 'compacted'));
      history.push({ role: 'user', content: message }, { role: 'assistant', content: answer });
    }

    assert.equal(worker.requests.filter(request => request.refused).length, 0, 'no request was refused by the window');
    assert.equal(worker.requests.filter(request => request.stream && !request.raw?.includes('Summarize this earlier conversation')).length >= rounds, true, 'every round made its own model request');
    assert.ok(summarizeRequests(worker).length >= 1, 'older history was summarized before the window filled');
    assert.ok(notes.length >= 1, 'the chat received a compaction note');
    assert.ok(worker.requests.every(request => !request.refused));
  });
}
