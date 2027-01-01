/** Helper work in the thread: rows under the reply they worked for, with state and detail. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import { ChildProjector } from '../server/agent/children.mjs';

const src = f => fileURLToPath(new URL(`../src/${f}`, import.meta.url));
const built = await build({
  stdin: { contents: "export * from './src/lib/agents.ts'; export * from './src/lib/helper-thread.ts';", resolveDir: fileURLToPath(new URL('..', import.meta.url)) },
  bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'silent',
});
const A = await import(`data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString('base64')}`);

const ev = (type, data) => ({ type: 'event', event: { seq: 1, time: 1000, type, data } });

test('an agent frame carries the row detail: task, steps, result, branch and start time', () => {
  const cp = new ChildProjector({ id: 'h1', name: 'Fixer', task: 'Fix src/slug.js in the project copy', now: () => 5000 });
  cp.branch = 'nostroma/helper-h1';
  cp.consume(ev('step/start', {}));
  cp.consume(ev('tool/call', { callId: 'k1', name: 'read', arguments: '{"file_path":"src/slug.js"}' }));
  cp.consume(ev('tool/result', { message: { toolCallId: 'k1', content: [{ type: 'text', text: 'x' }] } }));
  cp.consume(ev('tool/call', { callId: 'k2', name: 'write', arguments: '{"file_path":"src/slug.js","content":"x"}' }));
  cp.consume(ev('tool/result', { message: { toolCallId: 'k2', content: [{ type: 'text', text: 'ok' }] } }));
  cp.consume(ev('assistant/message', { message: { content: [{ type: 'text', text: 'Fixed the slug rule.' }] } }));
  cp.consume(ev('turn/end', { turn: 1, reason: { kind: 'completed' } }));
  const row = cp.agent();
  assert.equal(row.status, 'completed');
  assert.equal(row.branch, 'nostroma/helper-h1');
  assert.equal(row.task, 'Fix src/slug.js in the project copy');
  assert.equal(row.closing, 'Fixed the slug rule.');
  assert.equal(row.startedAt, 5000);
  assert.ok(row.steps.length >= 2);
  assert.ok(row.steps.every(s => typeof s.verb === 'string'));
  assert.match(row.steps.at(-1).target, /slug\.js/);
});

test('updateAgent keeps the detail across partial frames and replaces it when new values arrive', () => {
  let agents = A.updateAgent([], { id: 'h1', name: 'Fixer', description: 'Reading files', status: 'working', durationMs: 10, tokens: 20, updatedAt: 100, startedAt: 90, task: 'Fix it', steps: [{ verb: 'Reading files', target: 'a.js' }], branch: 'nostroma/helper-h1' });
  agents = A.updateAgent(agents, { id: 'h1', name: 'Fixer', description: 'Finished.', status: 'completed', durationMs: 50, tokens: 40, updatedAt: 200, closing: 'Done.' });
  assert.equal(agents[0].startedAt, 90);
  assert.equal(agents[0].task, 'Fix it');
  assert.equal(agents[0].branch, 'nostroma/helper-h1');
  assert.equal(agents[0].closing, 'Done.');
  assert.deepEqual(agents[0].steps, [{ verb: 'Reading files', target: 'a.js' }]);
  assert.equal(agents[0].description, 'Finished.');
});

test('each helper row sits under the assistant reply it worked for', () => {
  const messages = [
    { id: 'u1', role: 'user', at: '2027-01-01T10:00:00.000Z', content: 'fix it' },
    { id: 'a1', role: 'assistant', at: '2027-01-01T10:00:01.000Z', content: 'on it' },
    { id: 'u2', role: 'user', at: '2027-01-01T10:05:00.000Z', content: 'and more' },
    { id: 'a2', role: 'assistant', at: '2027-01-01T10:05:01.000Z', content: 'done' },
  ];
  const agents = [
    { id: 'old', name: 'Old', description: '', status: 'completed', durationMs: 1, tokens: 1, updatedAt: Date.parse('2027-01-01T10:00:30.000Z'), startedAt: Date.parse('2027-01-01T10:00:30.000Z') },
    { id: 'new', name: 'New', description: '', status: 'working', durationMs: 1, tokens: 1, updatedAt: Date.parse('2027-01-01T10:06:00.000Z'), startedAt: Date.parse('2027-01-01T10:06:00.000Z') },
    { id: 'saved', name: 'Saved', description: '', status: 'completed', durationMs: 1, tokens: 1 },
  ];
  const rows = A.helpersByMessage(agents, messages);
  assert.deepEqual(rows.map(list => list.map(a => a.id)), [[], ['old'], [], ['new', 'saved']]);
  assert.deepEqual(A.helpersByMessage(undefined, messages).map(list => list.length), [0, 0, 0, 0]);
});

test('the chat draws the helper row in the thread and names the helper on its cards', async () => {
  const chat = await readFile(src('screens/Chat.tsx'), 'utf8');
  assert.match(chat, /helpersByMessage\(session\?\.agents, session\?\.messages \?\? \[\]\)/);
  assert.match(chat, /threadHelpers\[i\]\?\.map\(a => <HelperThreadRow key=\{a\.id\} agent=\{a\}\/>\)/);
  assert.match(chat, /tool-summary__agent[^]{0,120}\{t\.agentName\}/, 'a helper card names the helper that asked');
  const component = await readFile(src('components/HelperThread.tsx'), 'utf8');
  assert.match(component, /aria-expanded=\{open\}/);
  assert.match(component, /tr\('Task'\)/);
  assert.match(component, /tr\('What it did'\)/);
  assert.match(component, /tr\('Result'\)/);
  assert.match(component, /tr\('Branch'\)/);
});
