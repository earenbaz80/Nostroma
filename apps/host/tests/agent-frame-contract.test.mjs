/**
 * The NDJSON frame contract the chat UI already renders. Pure tests, no Harness: the own runtime
 * must emit these same frames, so a change here is a change to the public UI contract.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { TurnProjector, startFrame, noticeFrame, NOT_IN_MODE } from '../server/agent/events.mjs';
import { mcpSkippedNotices } from '../server/agent/profile.mjs';

const ev = (type, data, seq = 1, time = 1000) => ({ type: 'event', event: { type, seq, time, data } });
const chunk = c => ({ type: 'assistant-stream', frame: { type: 'chunk', attemptId: 'a:1', chunk: c } });

test('frame contract: start names the turn, model and mode, with optional plan and resume flags', () => {
  assert.deepEqual(
    startFrame({ model: 'Qwen', contextMax: 32768, mode: 'manual', sessionId: 's1', requestId: 'r1' }),
    { type: 'start', model: 'Qwen', contextMax: 32768, demo: false, remoteModel: false, agent: true, mode: 'manual', sessionId: 's1', requestId: 'r1', skills: [] },
  );
  assert.deepEqual(
    startFrame({ model: 'Cloud', contextMax: 64000, mode: 'plan', sessionId: 's1', requestId: 'r2', remoteModel: true, planning: true }),
    { type: 'start', model: 'Cloud', contextMax: 64000, demo: false, remoteModel: true, agent: true, mode: 'plan', sessionId: 's1', requestId: 'r2', skills: [], planning: true },
  );
  assert.deepEqual(
    startFrame({ model: 'Qwen', contextMax: 32768, mode: 'manual', sessionId: 's1', requestId: 'r1', resumed: true }),
    { type: 'start', model: 'Qwen', contextMax: 32768, demo: false, remoteModel: false, agent: true, mode: 'manual', sessionId: 's1', requestId: 'r1', skills: [], resumed: true },
  );
  assert.deepEqual(
    startFrame({ model: '', contextMax: 0, mode: 'manual' }),
    { type: 'start', model: '', contextMax: 0, demo: false, remoteModel: false, agent: true, mode: 'manual', skills: [] },
    'a start without a chat id omits sessionId and requestId, as the fallback starts do',
  );
});

test('frame contract: delta and reasoning carry only their text', () => {
  const p = new TurnProjector({ startedAt: 0 });
  assert.deepEqual(p.consume(chunk({ type: 'text-delta', text: 'Hel' })), [{ type: 'delta', text: 'Hel' }]);
  assert.deepEqual(p.consume(chunk({ type: 'reasoning-delta', text: 'Think' })), [{ type: 'reasoning', text: 'Think' }]);
  assert.deepEqual(p.consume(chunk({ type: 'text-delta', text: '' })), [], 'empty deltas emit nothing');
});

test('frame contract: agent-tool upserts one card by call id through running, proposed, running and done', () => {
  const p = new TurnProjector({ startedAt: 0 });
  const [running] = p.consume(ev('tool/call', { callId: 'c1', name: 'pwsh', arguments: JSON.stringify({ command: 'ls', description: 'List files' }) }, 1, 1000));
  assert.equal(running.type, 'agent-tool');
  assert.deepEqual(Object.keys(running).sort(), ['tool', 'type']);
  assert.equal(running.tool.id, 'c1');
  assert.equal(running.tool.name, 'pwsh');
  assert.equal(running.tool.state, 'running');
  assert.equal(running.tool.scope, 'shell');
  assert.equal(running.tool.preview, 'ls');
  assert.equal(running.tool.target, 'ls');
  assert.equal(running.tool.effect, 'List files');
  assert.equal(typeof running.tool.verb, 'string');
  assert.equal(running.tool.result, undefined);

  const [proposed] = p.consume(ev('approval/asked', { id: 'ap1', callId: 'c1', reason: 'escalate sandbox' }, 2, 1010));
  assert.equal(proposed.type, 'agent-tool');
  assert.equal(proposed.tool.id, 'c1');
  assert.equal(proposed.tool.state, 'proposed');
  assert.equal(proposed.tool.effect, 'escalate sandbox');

  const [approved] = p.consume(ev('approval/decided', { id: 'ap1', outcome: 'allowed-once' }, 3, 1020));
  assert.equal(approved.tool.id, 'c1');
  assert.equal(approved.tool.state, 'running');
  assert.equal(approved.tool.approved, true);

  const [done] = p.consume(ev('tool/result', { message: { toolCallId: 'c1', content: [{ type: 'text', text: 'ok' }] } }, 4, 1500));
  assert.equal(done.type, 'agent-tool');
  assert.equal(done.tool.id, 'c1');
  assert.equal(done.tool.state, 'done');
  assert.equal(done.tool.result, 'ok');
  assert.equal(done.tool.durationMs, 500);
  assert.equal(p.tools.size, 1, 'all updates are for the same card');
});

test('frame contract: denied and Plan-refused cards stay denied with their plain result', () => {
  const p = new TurnProjector({ startedAt: 0 });
  p.consume(ev('tool/call', { callId: 'c2', name: 'write', arguments: JSON.stringify({ file_path: 'a.txt', content: 'x' }) }));
  const [proposed] = p.consume(ev('approval/asked', { id: 'ap2', callId: 'c2' }));
  assert.equal(proposed.tool.state, 'proposed');
  const [denied] = p.consume(ev('approval/decided', { id: 'ap2', outcome: 'rejected' }));
  assert.equal(denied.tool.state, 'denied');
  assert.equal(denied.tool.result, 'Denied. Nothing ran.');
  const [result] = p.consume(ev('tool/result', { message: { toolCallId: 'c2', isError: true, content: [{ type: 'text', text: 'the user rejected tool' }] } }));
  assert.equal(result.tool.id, 'c2');
  assert.equal(result.tool.state, 'denied');
  assert.equal(result.tool.result, 'Denied. Nothing ran.');

  const plan = new TurnProjector({ startedAt: 0, policy: 'never' });
  plan.consume(ev('tool/call', { callId: 'c3', name: 'write', arguments: JSON.stringify({ file_path: 'a.txt', content: 'x' }) }));
  assert.deepEqual(plan.consume(ev('approval/asked', { id: 'ap3', callId: 'c3' })), [], 'Plan never offers an approval card');
  const [refused] = plan.consume(ev('approval/decided', { id: 'ap3', outcome: 'rejected' }));
  assert.equal(refused.type, 'agent-tool');
  assert.equal(refused.tool.state, 'denied');
  assert.equal(refused.tool.result, NOT_IN_MODE);
  const [after] = plan.consume(ev('tool/result', { message: { toolCallId: 'c3', isError: true, content: [{ type: 'text', text: 'request rejected' }] } }));
  assert.equal(after.tool.state, 'denied');
  assert.equal(after.tool.result, NOT_IN_MODE);
});

test('frame contract: a failed tool is an error card with plain words and the original details', () => {
  const p = new TurnProjector({ startedAt: 0 });
  p.consume(ev('tool/call', { callId: 'c4', name: 'write', arguments: JSON.stringify({ file_path: 'a.txt', content: 'x' }) }, 1, 1000));
  const [failed] = p.consume(ev('tool/result', { message: { toolCallId: 'c4', isError: true, content: [{ type: 'text', text: 'Error: timed out' }] } }, 2, 1200));
  assert.equal(failed.type, 'agent-tool');
  assert.equal(failed.tool.id, 'c4');
  assert.equal(failed.tool.state, 'error');
  assert.equal(failed.tool.result, 'This took too long and was stopped.\n\nDetails: timed out');
  assert.equal(failed.tool.durationMs, 200);
});

test('frame contract: notice carries code and message, and details only when technical text exists', () => {
  assert.deepEqual(
    noticeFrame({ code: 'agent-skipped', message: 'This chat runs without the agent.' }),
    { type: 'notice', code: 'agent-skipped', message: 'This chat runs without the agent.' },
  );
  assert.deepEqual(
    noticeFrame({ code: 'agent-unavailable', message: 'The coding assistant is not installed.', details: 'missing component' }),
    { type: 'notice', code: 'agent-unavailable', message: 'The coding assistant is not installed.', details: 'missing component' },
  );
  const [skipped] = mcpSkippedNotices([{ name: 'bad name', why: 'name' }]);
  assert.equal(Object.keys(skipped).sort().join(','), 'code,message', 'existing skipped-server notices use the same two fields');
  assert.deepEqual(noticeFrame(skipped), { type: 'notice', ...skipped });
});

test('frame contract: done is the one terminal frame with usage, speed and finish fields', () => {
  const p = new TurnProjector({ startedAt: 0 });
  p.consume(chunk({ type: 'text-delta', text: 'Hi' }));
  p.consume(chunk({ type: 'usage', usage: { inputTokens: 100, cacheReadTokens: 20, outputTokens: 5 } }));
  p.consume(ev('turn/end', { reason: { kind: 'completed' } }));
  const frames = p.finish({ model: 'M', contextMax: 4096 });
  assert.equal(frames.length, 1);
  const [done] = frames;
  assert.deepEqual(Object.keys(done).sort(), [
    'contextMax', 'contextTokens', 'durationMs', 'finishReason', 'model', 'tokensIn', 'tokensOut', 'tps', 'ttftMs', 'type', 'usageSource',
  ]);
  assert.equal(done.type, 'done');
  assert.equal(done.model, 'M');
  assert.equal(done.contextMax, 4096);
  assert.equal(done.contextTokens, 125);
  assert.equal(done.tokensIn, 120);
  assert.equal(done.tokensOut, 5);
  assert.equal(done.usageSource, 'reported');
  assert.equal(done.finishReason, 'stop');
  assert.ok(done.durationMs >= 0);
  assert.ok(done.ttftMs >= 0);

  const cut = new TurnProjector({ startedAt: 0 });
  cut.consume(ev('turn/end', { reason: { kind: 'max-tokens' } }));
  const [length] = cut.finish({ model: 'M', contextMax: 4096 });
  assert.equal(length.type, 'done');
  assert.equal(length.finishReason, 'length');
  assert.deepEqual(length.cut, { tokens: 0, calls: [] });
  assert.equal(length.usageSource, 'unavailable');

  const stopped = new TurnProjector({ startedAt: 0 });
  stopped.consume(ev('turn/end', { reason: { kind: 'aborted' } }));
  const [cancelled] = stopped.finish({ model: 'M', contextMax: 4096 });
  assert.equal(cancelled.type, 'done');
  assert.equal(cancelled.finishReason, 'aborted');
  assert.equal(cancelled.cancelled, true);
});

test('frame contract: error is terminal and carries plain message, code and optional context details', () => {
  const p = new TurnProjector({ startedAt: 0 });
  p.consume(ev('turn/end', { reason: { kind: 'error', error: { code: 'E_BAD', message: 'boom' } } }));
  assert.deepEqual(p.finish({ model: 'M', contextMax: 4096 }), [{ type: 'error', message: 'boom', code: 'E_BAD' }]);

  const context = new TurnProjector({ startedAt: 0 });
  context.consume(ev('turn/end', { reason: { kind: 'error', error: { message: 'context window exceeded' } } }));
  const [contextError] = context.finish();
  assert.equal(contextError.type, 'error');
  assert.equal(contextError.code, 'CONTEXT_WINDOW_EXCEEDED');
  assert.match(contextError.message, /no longer fits/);
  assert.ok(contextError.key);
  assert.equal(contextError.details, 'context window exceeded');

  const blocked = new TurnProjector({ startedAt: 0 });
  blocked.consume(ev('turn/end', { reason: { kind: 'blocked' } }));
  assert.deepEqual(blocked.finish(), [{ type: 'error', message: 'The agent stopped because this turn was blocked by policy.', code: 'BLOCKED' }]);
});
