// Nono's local project memory: the last failure and its cause, decisions, hot
// files and the model used, kept per project in this browser only. It is
// opt-in, records nothing while off, and offers one notice when a failure is
// still pending. Nothing is sent anywhere.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { build } from 'esbuild';

const root = resolve(import.meta.dirname, '..');
const source = (name) => readFileSync(resolve(root, name), 'utf8').replace(/\r\n/g, '\n');
const bundled = await build({
  stdin: { contents: "export * from './src/lib/nono-memory';", resolveDir: root },
  bundle: true, write: false, format: 'esm', platform: 'node',
});
const memory = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`);
const {
  memorySnapshot, recordProjectMemory, readMemory, forgetProject, clearMemory, pendingMemory,
  MEMORY_KEY, MEMORY_MAX_PROJECTS, MEMORY_MAX_DECISIONS, MEMORY_MAX_HOT, MEMORY_HOT_DAYS,
} = memory;

const DAY = 24 * 60 * 60 * 1000;
const makeStore = () => {
  const map = new Map();
  return { map, getItem: (key) => map.get(key) ?? null, setItem: (key, value) => { map.set(key, String(value)); }, removeItem: (key) => { map.delete(key); } };
};

test('the snapshot reads the project only: failure and cause, decisions, hot files and model', () => {
  const now = Date.parse('2027-01-02T12:00:00Z');
  const recent = new Date(now - 3600_000).toISOString();
  const later = new Date(now - 60_000).toISOString();
  const old = new Date(now - (MEMORY_HOT_DAYS + 5) * DAY).toISOString();
  const sessions = [
    {
      workspace: '/work/private/app',
      messages: [
        { role: 'user', at: recent, content: 'fix it' },
        {
          role: 'assistant', at: recent, streaming: false, model: 'qwen-local', error: 'Out of memory',
          errorDetail: 'CUDA out of memory in /home/ana/app/src/kernel.cu',
          tools: [
            { name: 'edit', scope: 'write', target: 'src/a.ts', state: 'done' },
            { name: 'read', scope: 'read', target: 'src/b.ts', state: 'done' },
            { name: 'shell', scope: 'shell', target: 'npm test', state: 'denied' },
            { name: 'read', scope: 'read', target: 'src/b.ts', state: 'done' },
            { name: 'edit', scope: 'write', target: 'https://example.com/page', state: 'done' },
          ],
        },
        { role: 'assistant', at: old, streaming: false, model: 'older-model', deliverables: [{ path: 'src/old.ts' }] },
        { role: 'assistant', at: later, streaming: true, error: 'Still streaming, not a failure yet' },
      ],
    },
    { workspace: '/work/other', messages: [{ role: 'assistant', at: later, model: 'other-model', error: 'Other error' }] },
  ];
  const snap = memorySnapshot(sessions, { path: '/work/private/app' }, now);
  assert.equal(snap.model, 'qwen-local', 'the last finished reply with a model decides');
  assert.equal(snap.lastFailure.summary, 'Out of memory');
  assert.match(snap.lastFailure.cause, /CUDA out of memory/, 'the engine detail is the cause');
  assert.deepEqual(snap.hotFiles.map((one) => [one.path, one.count]), [['src/b.ts', 2], ['src/a.ts', 1]], 'most touched first; links, shells and old files are not hot files');
  assert.ok(snap.hotFiles.length <= MEMORY_MAX_HOT);
  assert.deepEqual(snap.decisions.map((one) => one.text), ['Refused shell: npm test'], 'a refused step is a recorded decision');
  assert.equal(snap.lastSuccessAt, Date.parse(old), 'the old clean answer is the last success; the streaming error is ignored');

  const alias = memorySnapshot([{ workspace: '/old/place', messages: [{ role: 'assistant', at: recent, model: 'm' }] }], { path: '/work/private/app', aliases: ['/old/place'] }, now);
  assert.equal(alias.model, 'm', 'a session of an earlier folder of the workspace belongs to it');
  assert.equal(memorySnapshot(sessions, { path: '' }, now), null, 'a chat with no folder keeps no memory');
  assert.equal(memorySnapshot(undefined, { path: '/work/private/app' }, now).hotFiles.length, 0);
});

test('saved and dismissed suggestions are decisions, capped in number', () => {
  const now = Date.parse('2027-01-02T12:00:00Z');
  const at = new Date(now - 60_000).toISOString();
  const tools = [
    { name: 'edit', scope: 'write', target: 'a.ts', state: 'done', proposal: { kind: 'skill', name: 'deploy', description: '', instructions: '' }, proposalState: 'saved' },
    { name: 'edit', scope: 'write', target: 'a.ts', state: 'done', proposal: { kind: 'memory', text: 'remember this' }, proposalState: 'dismissed' },
    ...Array.from({ length: 8 }, (_, i) => ({ name: `tool${i}`, scope: 'shell', target: `cmd${i}`, state: 'denied' })),
  ];
  const snap = memorySnapshot([{ workspace: '/w', messages: [{ role: 'assistant', at, tools }] }], { path: '/w' }, now);
  assert.equal(snap.decisions.length, MEMORY_MAX_DECISIONS, 'the list is capped');
  assert.equal(snap.decisions.at(-1).text, 'Refused tool7: cmd7', 'the newest decisions are kept');
  const all = memorySnapshot([{ workspace: '/w', messages: [{ role: 'assistant', at, tools: tools.slice(0, 2) }] }], { path: '/w' }, now);
  assert.deepEqual(all.decisions.map((one) => one.text), ['Saved the skill deploy', 'Dismissed a memory suggestion']);
});

test('a failure stays pending until a clean reply, and it is said once per failure', () => {
  const store = makeStore();
  const workspace = { id: 'w1', name: 'App', path: '/work/app' };
  const t0 = 1_700_000_000_000;
  const failure = { lastFailure: { at: t0, summary: 'TypeError: x is undefined', cause: 'Details here' }, decisions: [], hotFiles: [] };
  const first = recordProjectMemory({ workspace, snapshot: failure }, store, t0 + 5);
  const pending = pendingMemory(first.projects.w1);
  assert.deepEqual(pending, { key: 'w1:1700000000000', summary: 'TypeError: x is undefined', cause: 'Details here' });

  const stillPending = recordProjectMemory({ workspace, snapshot: { ...failure, lastFailure: undefined, lastSuccessAt: t0 - 1000 }, decisions: [], hotFiles: [] }, store, t0 + 10);
  assert.equal(pendingMemory(stillPending.projects.w1)?.key, pending.key, 'a success older than the failure does not settle it');

  const settled = recordProjectMemory({ workspace, snapshot: { lastSuccessAt: t0 + 1000, decisions: [], hotFiles: [] }, store: store, }, store, t0 + 20);
  assert.equal(pendingMemory(settled.projects.w1), null, 'a clean reply after the failure settles it');
  assert.equal(settled.projects.w1.lastFailure.summary, 'TypeError: x is undefined', 'the failure is still remembered');

  const again = recordProjectMemory({ workspace, snapshot: { lastFailure: { at: t0 + 5000, summary: 'A new failure' }, decisions: [], hotFiles: [] } }, store, t0 + 30);
  assert.equal(pendingMemory(again.projects.w1).key, 'w1:1700000005000', 'a newer failure earns its own notice');
});

test('the memory is kept in this browser, merged, capped, forgottable and safe with junk', () => {
  const store = makeStore();
  const workspace = { id: 'w1', name: 'App', path: '/work/app' };
  assert.equal(MEMORY_KEY, 'nostroma.nono.memory.v1');
  assert.deepEqual(readMemory(store), { projects: {} });

  recordProjectMemory({ workspace, snapshot: { model: 'qwen', hotFiles: [{ path: 'a.ts', count: 1, at: 1 }], decisions: [{ at: 1, text: 'Refused shell' }], lastFailure: { at: 10, summary: 'First' } } }, store, 100);
  const second = recordProjectMemory({ workspace, snapshot: { hotFiles: [{ path: 'b.ts', count: 3, at: 20 }], decisions: [{ at: 1, text: 'Refused shell' }, { at: 2, text: 'Saved the skill deploy' }] } }, store, 200);
  const project = second.projects.w1;
  assert.equal(project.model, 'qwen', 'the model stays when a later snapshot has none');
  assert.deepEqual(project.hotFiles.map((one) => one.path), ['b.ts'], 'the hot files are the snapshot window list');
  assert.deepEqual(project.decisions.map((one) => one.text), ['Refused shell', 'Saved the skill deploy'], 'decisions are added once');
  assert.equal(project.lastFailure.summary, 'First', 'the failure stays until a newer one comes');

  for (let i = 0; i < MEMORY_MAX_PROJECTS + 5; i += 1) {
    recordProjectMemory({ workspace: { id: `p${i}`, name: `Project ${i}`, path: `/p/${i}` }, snapshot: { decisions: [], hotFiles: [] } }, store, 1000 + i);
  }
  const capped = readMemory(store);
  assert.equal(Object.keys(capped.projects).length, MEMORY_MAX_PROJECTS, 'the book is capped in projects');
  assert.ok(!('w1' in capped.projects), 'the oldest project drops out');
  assert.ok(`p${MEMORY_MAX_PROJECTS + 4}` in capped.projects, 'the newest stays');

  recordProjectMemory({ workspace: { id: 'keep', name: 'Keep', path: '/keep' }, snapshot: { decisions: [], hotFiles: [] } }, store, 5000);
  recordProjectMemory({ workspace: { id: 'drop', name: 'Drop', path: '/drop' }, snapshot: { decisions: [], hotFiles: [] } }, store, 5000);
  const afterForget = forgetProject('drop', store);
  assert.ok(!('drop' in afterForget.projects) && 'keep' in afterForget.projects, 'Forget removes one project');
  clearMemory(store);
  assert.deepEqual(readMemory(store), { projects: {} }, 'Forget all removes everything');

  store.map.set(MEMORY_KEY, JSON.stringify({ projects: {
    good: { name: 'Good', model: 'm', lastFailure: { at: 5, summary: 'Boom', cause: 'Because' }, decisions: [{ at: 1, text: 'ok' }], hotFiles: [{ path: 'x.ts', count: 2, at: 3 }], updatedAt: 9 },
    bad: { name: 4, lastFailure: { at: 'soon', summary: 'x' }, decisions: 'nope', hotFiles: [{ path: '', count: 0 }] },
    junk: 7,
  } }));
  const read = readMemory(store);
  assert.deepEqual(Object.keys(read.projects).sort(), ['bad', 'good'], 'only real project objects survive');
  assert.deepEqual(read.projects.good, {
    id: 'good', name: 'Good', model: 'm', lastFailure: { at: 5, summary: 'Boom', cause: 'Because' },
    decisions: [{ at: 1, text: 'ok' }], hotFiles: [{ path: 'x.ts', count: 2, at: 3 }], updatedAt: 9,
  });
  assert.deepEqual(read.projects.bad.decisions, []);
  assert.deepEqual(read.projects.bad.hotFiles, []);
  store.map.set(MEMORY_KEY, '{not json');
  assert.deepEqual(readMemory(store), { projects: {} });
  assert.deepEqual(readMemory(null), { projects: {} }, 'no browser storage, no memory, no crash');
  assert.doesNotThrow(() => recordProjectMemory({ workspace, snapshot: { decisions: [], hotFiles: [] } }, null, 1));
});

test('Nono keeps the memory only with the switch on, and the person still sends the question', () => {
  const nono = source('src/components/Nono.tsx');
  const chat = source('src/screens/Chat.tsx');
  const settings = source('src/components/NonoSettings.tsx');
  const prefs = source('src/lib/nono-prefs.ts');
  assert.match(prefs, /projectMemory: false/, 'the switch is off in the defaults: opt-in');
  assert.match(nono, /prefs\.projectMemory && !streaming \? memorySnapshot\(memorySessions, memoryWorkspace\) : null/, 'a snapshot is read only with the switch on and outside a streaming reply');
  assert.match(nono, /if \(key === memoryRecorded\.current\) return;[\s\S]*?setMemoryBook\(recordProjectMemory\(\{ workspace: memoryWorkspace, snapshot: memorySnapshotNow \}\)\);/, 'the memory is written when the snapshot changes');
  assert.match(nono, /!screen && prefs\.projectMemory && workspace \? pendingMemory\(memoryBook\.projects\[workspace\]\) : null/, 'the notice is for the project of the chat and only with the switch on');
  assert.match(nono, /!streaming && remembered && remembered\.key !== said\.memory && !isTipMuted\(prefs, 'memory'\)/, 'one notice per failure, hidden for good when hidden');
  assert.match(nono, /action: 'memory', detail: memoryAsk\(remembered\), saidKey: remembered\.key/, 'the offer carries the question and the failure key');
  assert.match(nono, /remember\(offer\.kind === 'repo' \? \{ repo: offer\.text \} : offer\.kind === 'checks' \? \{ checks: offer\.text \} : \{ memory: offer\.saidKey \?\? offer\.text \}\)/, 'showing the notice remembers which failure was said');
  assert.match(nono, /act === 'research' \|\| act === 'memory'/, 'the notice keeps Send it like the command tips');
  assert.match(nono, /for \(const key of \[SHIFT_KEY, SHIFT_CORNER_KEY, TIPS_KEY, SAID_KEY, SNOOZED_KEY, WEB_LOG_KEY, MEMORY_KEY, ADVISORY_CACHE_KEY, LEDGER_KEY\]\) localStorage\.removeItem\(key\);/, 'Reset Nono forgets the project memory');
  assert.match(nono, /webLookup: false, projectMemory: false, diagnosis: false, noticeLog: false \}\);/, 'and turns the switch off');
  assert.match(nono, /window\.addEventListener\(NONO_MEMORY, refresh\)/, 'forgetting in the settings refreshes the face');
  assert.match(chat, /else if \(action === 'memory' && detail\) \{[\s\S]*?updateDraft\(detail\);[\s\S]*?requestAnimationFrame\(\(\) => textarea\.current\?\.focus\(\)\);/, 'the button writes the question into the box and focuses it');
  const branch = chat.slice(chat.indexOf("else if (action === 'memory' && detail)"), chat.indexOf("else if (action === 'send')"));
  assert.ok(branch.length && !/sendMessage\(|nono-send|dispatchEvent/.test(branch), 'nothing is sent from that branch');
  assert.match(settings, /aria-checked=\{prefs\.projectMemory\} aria-label=\{tr\('Remember this project'\)\}/, 'the settings carry the switch');
  assert.match(settings, /forgetProject\(project\.id\)/, 'Forget removes one project');
  assert.match(settings, /clearMemory\(\); refreshMemory\(readMemory\(\)\)/, 'Forget all removes them all');
  assert.match(settings, /window\.dispatchEvent\(new Event\(NONO_MEMORY\)\)/, 'and the face reads the book again');
});
