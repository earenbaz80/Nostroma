/**
 * Profiles: the default one, a new one with its own folder, the password and the lock, and choosing who works the next
 * time Nostroma opens. Every test writes under its own temporary folder: no real profile is read or written.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProfiles, hashPassword, LEAST_PASSWORD, matchesPassword, waitWords } from '../server/profiles.mjs';

const scratch = () => mkdtempSync(join(tmpdir(), 'nostroma-profiles-'));

test('an install with no file has only the default profile, in the folder it already uses', () => {
  const root = scratch();
  const profiles = createProfiles({ root });
  assert.equal(existsSync(join(root, 'profiles.json')), false, 'a start writes nothing');
  const described = profiles.describe();
  assert.equal(described.id, 'default');
  assert.equal(described.locked, false);
  assert.deepEqual(described.profiles, [{ id: 'default', name: 'Default', protected: false, active: true }]);
  assert.equal(profiles.home(), root);
  assert.equal(existsSync(join(root, 'data')), true);
});

test('a new profile has its own folder, and the default keeps the install folder', () => {
  const root = scratch();
  const profiles = createProfiles({ root });
  const anna = profiles.create({ name: 'Anna' });
  assert.equal(profiles.home(), root, 'creating a profile does not make it the active one');
  assert.equal(profiles.choose(anna.id).ok, true);
  assert.equal(profiles.home(), join(root, 'profiles', anna.id));
  assert.equal(existsSync(join(root, 'profiles', anna.id, 'data')), true);
  assert.equal(existsSync(join(root, 'profiles', anna.id, 'models')), true);
  const again = createProfiles({ root });
  assert.equal(again.describe().id, anna.id, 'the chosen profile is the one the next start uses');
});

test('a profile is locked only when it has a password, and only its hash is written', () => {
  const root = scratch();
  const profiles = createProfiles({ root });
  profiles.create({ name: 'Anna', password: 'correct horse' });
  const anna = profiles.list().find(p => p.name === 'Anna');
  assert.equal(anna.protected, true);
  assert.equal(profiles.choose(anna.id).ok, false, 'choosing a protected profile needs its password');
  assert.equal(profiles.choose(anna.id, 'wrong horse').ok, false, 'a wrong password does not choose it');
  assert.equal(profiles.choose(anna.id, 'correct horse').ok, true);
  assert.equal(createProfiles({ root }).describe().locked, true, 'a protected profile starts locked');
  const saved = readFileSync(join(root, 'profiles.json'), 'utf8');
  assert.equal(saved.includes('correct horse'), false, 'the password itself is never written');
  assert.equal(JSON.parse(saved).profiles.find(p => p.id === anna.id).secret.hash.length > 20, true);
});

test('unlocking opens the active profile for this run, and a start locks it again', () => {
  const root = scratch();
  const profiles = createProfiles({ root });
  profiles.create({ name: 'Anna', password: 'correct horse' });
  profiles.choose(profiles.list().find(p => p.name === 'Anna').id, 'correct horse');
  const next = createProfiles({ root });
  assert.equal(next.describe().locked, true);
  assert.equal(next.unlock('wrong horse').ok, false);
  assert.equal(next.locked(), true, 'a wrong password leaves it locked');
  assert.equal(next.unlock('correct horse').ok, true);
  assert.equal(next.locked(), false);
  assert.equal(createProfiles({ root }).locked(), true, 'unlocking is not saved to the file');
});

test('a profile with no password opens without one', () => {
  const root = scratch();
  const profiles = createProfiles({ root });
  const anna = profiles.create({ name: 'Anna' });
  assert.equal(profiles.choose(anna.id).ok, true);
  assert.equal(profiles.unlock('').ok, true);
  assert.equal(profiles.describe().locked, false);
});

test('a name is needed, it is unique without case, and a short password is refused', () => {
  const root = scratch();
  const profiles = createProfiles({ root });
  assert.throws(() => profiles.create({ name: '   ' }), /name/);
  assert.throws(() => profiles.create({ name: 'x'.repeat(41) }), /40 characters/);
  profiles.create({ name: 'Anna' });
  assert.throws(() => profiles.create({ name: 'anna' }), /already has that name/);
  assert.throws(() => profiles.create({ name: 'Ben', password: 'a'.repeat(LEAST_PASSWORD - 1) }), /at least/);
  assert.doesNotThrow(() => profiles.create({ name: 'Ben', password: 'a'.repeat(LEAST_PASSWORD) }));
});

test('a hash checks its password and nothing else, and a broken secret opens nothing', () => {
  const secret = hashPassword('correct horse');
  assert.equal(matchesPassword(secret, 'correct horse'), true);
  assert.equal(matchesPassword(secret, 'correct hors'), false);
  assert.equal(matchesPassword(secret, 'correct horse '), false);
  assert.equal(matchesPassword({ ...secret, hash: 'not base64 at all' }, 'correct horse'), false);
  assert.equal(matchesPassword({}, 'correct horse'), false);
  assert.equal(matchesPassword(null, 'correct horse'), false);
});

test('a file that cannot be parsed falls back to the default profile instead of failing to start', () => {
  const root = scratch();
  writeFileSync(join(root, 'profiles.json'), '{ not json');
  const profiles = createProfiles({ root });
  assert.equal(profiles.describe().id, 'default');
  profiles.create({ name: 'Anna' });
  assert.equal(JSON.parse(readFileSync(join(root, 'profiles.json'), 'utf8')).profiles.length, 2, 'the broken file is replaced by a sound one');
});

test('a saved list without the default profile gets it back', () => {
  const root = scratch();
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, 'profiles.json'), JSON.stringify({ version: 1, active: 'gone', profiles: [{ id: 'p1', name: 'Anna' }] }));
  const profiles = createProfiles({ root });
  const described = profiles.describe();
  assert.equal(described.id, 'default', 'an active profile that is not in the list falls back to the default');
  assert.deepEqual(described.profiles.map(p => p.name), ['Default', 'Anna']);
});

test('wrong passwords start costing time, and the count survives a restart', () => {
  const root = scratch();
  let clock = 1_700_000_000_000;
  const time = () => clock;
  const profiles = createProfiles({ root, time });
  profiles.create({ name: 'Anna', password: 'correct horse' });
  profiles.choose(profiles.list().find(p => p.name === 'Anna').id, 'correct horse');
  /* A new instance is a restart: the lock, the count and the wait are read back from the file. */
  const afterRestart = () => createProfiles({ root, time });

  const next = afterRestart();
  for (let i = 1; i <= 5; i += 1) assert.equal(next.unlock('wrong horse').waitMs, 0, `try ${i} still answers at once`);
  const sixth = next.unlock('wrong horse');
  assert.equal(sixth.ok, false);
  assert.equal(sixth.waitMs, 30_000, 'the sixth wrong password costs 30 seconds');
  assert.equal(next.locked(), true);

  const restarted = afterRestart();
  const early = restarted.unlock('correct horse');
  assert.equal(early.ok, false, 'during the wait even the right password is refused');
  assert.equal(early.waitMs, 30_000, 'and the wait is the one the file remembers');
  clock += 30_001;
  assert.equal(restarted.unlock('correct horse').ok, true, 'after the wait the right password opens it');

  /* The success clears the count: this file now has its five tries again, and then doubles. */
  const again = afterRestart();
  for (let i = 1; i <= 5; i += 1) assert.equal(again.unlock('wrong horse').waitMs, 0, 'a success forgets the misses');
  assert.equal(again.unlock('wrong horse').waitMs, 30_000);
  clock += 30_001;
  const seventh = again.unlock('wrong horse');
  assert.equal(seventh.waitMs, 60_000, 'the next wrong one costs a minute');
  assert.equal(waitWords(seventh.waitMs), '1 minute');
  assert.equal(waitWords(30_000), '30 seconds');
});
