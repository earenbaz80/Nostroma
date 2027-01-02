// Nono's diagnosis with context: a repeated failure is matched against the
// project's history, the last check run and the local web lookup log, and Nono
// says what happened before, the cause and what worked, with its sources.
// Pure and local: no request, no invented source, no private text in a signature.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { build } from 'esbuild';

const root = resolve(import.meta.dirname, '..');
const source = (name) => readFileSync(resolve(root, name), 'utf8').replace(/\r\n/g, '\n');
const bundled = await build({
  stdin: { contents: "export * from './src/lib/nono-diagnosis';", resolveDir: root },
  bundle: true, write: false, format: 'esm', platform: 'node',
});
const diagnosis = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`);
const { failureSignature, sameFailure, diagnoseFailure } = diagnosis;

const T0 = Date.parse('2027-01-02T12:00:00Z');
const ago = (ms) => new Date(T0 - ms).toISOString();
const HOUR = 60 * 60 * 1000;
const MIN = 60 * 1000;

test('a failure signature names the kind of failure with public words only', () => {
  const sig = failureSignature('TypeError: Cannot read properties of undefined (reading "userToken") in /home/ana/private/app/src/session.ts');
  assert.equal(sig, 'typeerror cannot read properties undefined', 'error name and ordinary words; path and quoted identifier are dropped');
  assert.equal(failureSignature('EACCES: permission denied, open "/home/ana/secret.txt"'), 'eacces permission denied open', 'an error code stays; the path does not');
  assert.equal(failureSignature('Out of memory while loading'), 'out memory loading', 'fewer than four words are kept as they are');
  assert.equal(failureSignature('/home/ana/private/key.pem a1b2c3d4e5f6a7b8 user_token'), '', 'a failure with no public word has no signature');
  assert.equal(failureSignature('Error: 123e4567e89b12d3a456426614174000 for a1b2c3d4e5f6'), '', 'numbers, hashes and identifiers alone are not a signature');
  assert.equal(failureSignature('The step shell failed: git push --force'), 'shell git push', 'a failed step names the tool and its words');
});

test('two signatures match only when they share public words', () => {
  const a = failureSignature('TypeError: Cannot read properties of undefined (reading "x")');
  const b = failureSignature('TypeError: Cannot read properties of undefined (reading "y")');
  assert.equal(sameFailure(a, b), true, 'a different property name is the same kind of failure');
  assert.equal(sameFailure(a, 'typeerror undefined'), true, 'two shared words are the same kind');
  assert.equal(sameFailure(failureSignature('Out of memory'), failureSignature('CUDA out of memory')), true, 'two shared words across a prefix');
  assert.equal(sameFailure(failureSignature('Out of memory'), failureSignature('EACCES permission denied')), false, 'different failures do not match');
  assert.equal(sameFailure('', a), false, 'no signature matches nothing');
  assert.equal(sameFailure(failureSignature('Timeout'), failureSignature('Timeout: waiting for the socket')), true, 'a one-word signature matches a longer one with that word');
});

test('a repeated failure says what happened before, the cause, what worked and its sources', () => {
  const sessions = [
    {
      id: 's1', title: 'Kernel error', workspace: '/work/app',
      messages: [
        { role: 'user', at: ago(4 * HOUR), content: 'why does it fail?' },
        { role: 'assistant', at: ago(3 * HOUR), streaming: false, error: 'TypeError: Cannot read properties of undefined (reading "token")', errorDetail: 'first time at /home/ana/app/src/a.ts:4' },
        { role: 'assistant', at: ago(2 * HOUR), streaming: false, error: 'TypeError: Cannot read properties of undefined (reading "user")', errorDetail: 'reading user from the profile' },
        { role: 'assistant', at: ago(1 * HOUR), streaming: false, content: 'fixed' },
      ],
    },
    {
      id: 's2', title: 'Another project', workspace: '/work/other',
      messages: [{ role: 'assistant', at: ago(30 * MIN), streaming: false, error: 'TypeError: Cannot read properties of undefined (reading "token")' }],
    },
  ];
  const webLog = [
    { at: T0 - 90 * MIN, kind: 'error', query: 'typeerror cannot read properties undefined error', used: true },
  ];
  const found = diagnoseFailure({
    failure: 'TypeError: Cannot read properties of undefined (reading "value")',
    at: T0,
    sessions,
    workspace: { path: '/work/app' },
    checkRun: { command: 'npm test', ok: true, at: T0 - 40 * MIN, root: '/work/app' },
    checkRoot: '/work/app',
    webLog,
    webLookupOn: true,
  });
  assert.ok(found, 'the same failure in this project is diagnosed');
  assert.equal(found.seenBefore, 2, 'the two earlier failures of this kind in this project, not the other project');
  assert.equal(found.cause, 'reading user from the profile', 'the cause is the latest recorded detail');
  assert.deepEqual(found.solution, { kind: 'checks', command: 'npm test' }, 'a passing check run after the failure is what worked');
  assert.deepEqual(found.sources, [
    { kind: 'history', count: 2, chat: 'Kernel error' },
    { kind: 'checks', command: 'npm test', ok: true, at: T0 - 40 * MIN },
    { kind: 'web', query: 'typeerror cannot read properties undefined error' },
  ]);
  assert.equal(found.webPossible, false, 'a web source exists, so no lookup is still pending');
});

test('a clean reply after the failure is a solution, and the other sources stay honest', () => {
  const sessions = [{
    id: 's1', workspace: '/work/app',
    messages: [
      { role: 'assistant', at: ago(2 * HOUR), streaming: false, error: 'Out of memory while reading the model' },
      { role: 'assistant', at: ago(1 * HOUR), streaming: false, content: 'done' },
    ],
  }];
  const base = { failure: 'Out of memory while loading weights', at: T0, sessions, workspace: { path: '/work/app' } };
  const noCheck = diagnoseFailure(base);
  assert.ok(noCheck);
  assert.equal(noCheck.seenBefore, 1);
  assert.deepEqual(noCheck.solution, { kind: 'reply' }, 'a later reply that finished cleanly is reported as what worked');
  assert.equal(noCheck.cause, 'Out of memory while loading weights', 'with no stored detail the failure line is the cause');
  assert.deepEqual(noCheck.sources, [{ kind: 'history', count: 1 }], 'only history is named: no check run, no web source');

  const otherFolder = diagnoseFailure({ ...base, checkRun: { command: 'npm test', ok: true, at: T0 - 30 * MIN, root: '/work/other' }, checkRoot: '/work/app', webLookupOn: true });
  assert.ok(otherFolder);
  assert.deepEqual(otherFolder.solution, { kind: 'reply' }, 'a check run for another folder is not a solution here');
  assert.equal(otherFolder.sources.some((one) => one.kind === 'checks'), false, 'nor a source');
  assert.equal(otherFolder.webPossible, true, 'with the lookup switch on and no web match, the bubble can say a lookup may still help');

  const failedRun = diagnoseFailure({ ...base, sessions: [{ id: 's1', workspace: '/work/app', messages: [{ role: 'assistant', at: ago(2 * HOUR), error: 'Out of memory while reading the model' }] }], checkRun: { command: 'npm test', ok: false, at: T0 - 30 * MIN, root: '/work/app' }, checkRoot: '/work/app' });
  assert.ok(failedRun);
  assert.equal(failedRun.solution, null, 'a failed check run is not a fix');
  assert.deepEqual(failedRun.sources, [{ kind: 'history', count: 1 }, { kind: 'checks', command: 'npm test', ok: false, at: T0 - 30 * MIN }], 'the failed run is named as a source with its result');
});

test('no earlier match or nothing public gives no diagnosis, so the plain failure cue stays', () => {
  const sessions = [{ id: 's1', workspace: '/work/app', messages: [{ role: 'assistant', at: ago(2 * HOUR), error: 'Out of memory while reading the model' }] }];
  assert.equal(diagnoseFailure({ failure: 'EACCES: permission denied, open "a"', at: T0, sessions, workspace: { path: '/work/app' } }), null, 'a different failure is not matched');
  assert.equal(diagnoseFailure({ failure: '/home/ana/private/key.pem a1b2c3d4e5f6a7b8', at: T0, sessions: [{ id: 's1', workspace: '/work/app', messages: [{ role: 'assistant', at: ago(HOUR), error: '/home/ana/private/key.pem a1b2c3d4e5f6a7b8' }] }], workspace: { path: '/work/app' } }), null, 'a failure with no public words is never matched');
  assert.equal(diagnoseFailure({ failure: '', at: T0, sessions, workspace: { path: '/work/app' } }), null, 'nothing failed, nothing to say');
  assert.equal(diagnoseFailure({ failure: 'Out of memory while loading', at: T0, sessions: [{ id: 's1', workspace: '/work/app', messages: [] }], workspace: { path: '/work/app' } }), null, 'no earlier failure, no diagnosis');
});

test('a failure kept in the project memory counts once and brings its stored cause', () => {
  const memory = {
    id: 'p1', name: 'App', path: '/work/app',
    lastFailure: { at: T0 - 90 * MIN, summary: 'EACCES permission denied open /etc/secret', cause: 'open failed on the key file' },
    decisions: [], hotFiles: [], updatedAt: T0 - HOUR,
  };
  const found = diagnoseFailure({ failure: 'EACCES: permission denied, open "/tmp/x"', at: T0, sessions: [], workspace: { path: '/work/app' }, memory });
  assert.ok(found);
  assert.equal(found.seenBefore, 1, 'the stored failure is one earlier occurrence');
  assert.equal(found.cause, 'open failed on the key file', 'its stored cause is used');
  assert.equal(found.solution, null, 'no fix was recorded, and none is invented');
  assert.deepEqual(found.sources, [{ kind: 'history', count: 1 }]);

  const twice = diagnoseFailure({
    failure: 'EACCES: permission denied, open "/tmp/x"', at: T0, workspace: { path: '/work/app' }, memory,
    sessions: [{ id: 's1', workspace: '/work/app', messages: [{ role: 'assistant', at: new Date(memory.lastFailure.at).toISOString(), error: 'EACCES permission denied open the key' }] }],
  });
  assert.ok(twice);
  assert.equal(twice.seenBefore, 1, 'the same stored failure seen in a chat is not counted twice');
});

test('Nono explains failures only with the switch on, and the person still sends the question', () => {
  const nono = source('src/components/Nono.tsx');
  const chat = source('src/screens/Chat.tsx');
  const settings = source('src/components/NonoSettings.tsx');
  const prefs = source('src/lib/nono-prefs.ts');
  assert.match(prefs, /diagnosis: false/, 'the switch is off in the defaults: opt-in');
  assert.match(prefs, /diagnosis: value\?\.diagnosis === true/, 'only a real on counts for the diagnosis switch');
  assert.match(nono, /if \(screen \|\| silent \|\| !prefs\.diagnosis \|\| !problem \|\| !failure \|\| streaming\) return null;/, 'the diagnosis is read only with the switch on, while the reply is failed and nothing is streaming');
  assert.match(nono, /return diagnoseFailure\(\{\s*failure,\s*at: Date\.parse\(lastReplyAt\) \|\| Date\.now\(\),\s*sessions: memorySessions,\s*workspace: memoryWorkspace,\s*memory: workspaceMemory,\s*checkRun,\s*checkRoot: activePath,\s*webLog: readWebLog\(\),\s*webLookupOn: prefs\.webLookup,\s*\}\);/, 'the diagnosis crosses history, memory, the last check run and the local web log');
  assert.match(nono, /if \(state\.problem\) return \{ id: 'problem', action: 'retry' \};\s*\/\* The richer failure line goes right after the plain one[\s\S]*?\*\/\s*if \(state\.diagnosis\) return \{ id: 'diagnosis', action: 'diagnose', diagnosis: state\.diagnosis \};/, 'the diagnosis cue sits right after the plain failure cue');
  assert.match(nono, /case 'diagnosis': rest\.diagnosis = null; break;/, 'the queue lists the diagnosis once');
  assert.match(nono, /if \(diagnosis && openedDiagnosis\.current !== diagnosis\.signature\) \{\s*openedDiagnosis\.current = diagnosis\.signature;\s*setSpeech\(cueSpeechOf\(\{ id: 'diagnosis', action: 'diagnose', diagnosis \}\)\);\s*return;\s*\}/, 'a new failure opens its diagnosis once per signature');
  assert.match(nono, /if \(!problem\) \{ openedDiagnosis\.current = ''; return; \}/, 'and a reply that works clears it');
  assert.match(nono, /if \(!diagnosis && state\.problem\)|setSpeech\(cueSpeechOf\(\{ id: 'problem', action: 'retry' \}\)\);/, 'without a diagnosis the plain failure cue is the one that opens');
  assert.match(nono, /action: 'diagnose', diagnosis/, 'the speech keeps the diagnosis for its text');
  assert.match(nono, /which\.id === 'diagnosis' && which\.diagnosis \? diagnosisAsk\(which\.diagnosis\)/, 'the button carries the diagnosis as the question');
  assert.match(nono, /shown\.kind === 'cue' && \(shown\.cueId === 'lookup' \|\| shown\.cueId === 'diagnosis'\)/, 'the diagnosis bubble waits for Send it');
  assert.match(nono, /diagnosis: false, noticeLog: false \}\);/, 'Reset Nono turns the switch off');
  assert.match(chat, /else if \(action === 'diagnose' && detail\) \{[\s\S]*?updateDraft\(detail\);[\s\S]*?requestAnimationFrame\(\(\) => textarea\.current\?\.focus\(\)\);/, 'the button writes the diagnosis into the box and focuses it');
  const branch = chat.slice(chat.indexOf("else if (action === 'diagnose' && detail)"), chat.indexOf("else if (action === 'send')"));
  assert.ok(branch.length && !/sendMessage\(|nono-send|dispatchEvent/.test(branch), 'nothing is sent from that branch');
  assert.match(settings, /aria-checked=\{prefs\.diagnosis\} aria-label=\{tr\('Explain failures from history'\)\}/, 'the settings carry the switch');
});
