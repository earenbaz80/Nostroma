/**
 * Profiles: the default one, a new one with its own folder, the password and the lock, and choosing who works the next
 * time Nostroma opens. Every test writes under its own temporary folder: no real profile is read or written.
 */
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProfiles, hashPassword, LEAST_PASSWORD, matchesPassword, waitWords } from '../server/profiles.mjs';

/* Every folder this file makes is its own: they are removed once, when the file is done. */
const scratchDirs = [];
const scratch = () => { const dir = mkdtempSync(join(tmpdir(), 'nostroma-profiles-')); scratchDirs.push(dir); return dir; };
/** Removing the scratch folder is housekeeping, not a question the test asks: a lock left by the OS is not a failure. */
const removeScratch = folder => { try { rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* left to the OS */ } };
after(() => { for (const folder of scratchDirs) removeScratch(folder); });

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
  assert.equal(profiles.describe().running, 'default', 'this run stays on the profile it opened as');
  assert.equal(profiles.describe().id, anna.id, 'while the next start is the chosen one');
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
  for (let i = 1; i <= 5; i += 1) assert.deepEqual(next.unlock('wrong horse'), { ok: false }, `try ${i} still answers at once`);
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
  for (let i = 1; i <= 5; i += 1) assert.deepEqual(again.unlock('wrong horse'), { ok: false }, 'a success forgets the misses');
  assert.equal(again.unlock('wrong horse').waitMs, 30_000);
  clock += 30_001;
  const seventh = again.unlock('wrong horse');
  assert.equal(seventh.waitMs, 60_000, 'the next wrong one costs a minute');
  assert.equal(waitWords(seventh.waitMs), '1 minute');
  assert.equal(waitWords(30_000), '30 seconds');
  assert.equal(waitWords(400), '1 second', 'a wait under a second is still a second, in the singular');
  assert.equal(waitWords(1_100), '2 seconds');
});

test('a profile is renamed without touching its folder or its password', () => {
  const root = scratch();
  const profiles = createProfiles({ root });
  const anna = profiles.create({ name: 'Anna', password: 'correct horse' });
  profiles.choose(anna.id, 'correct horse');
  const folder = profiles.home();
  assert.equal(profiles.rename(anna.id, '  Ana   Maria ').ok, true);
  const saved = createProfiles({ root }).list().find(p => p.id === anna.id);
  assert.equal(saved.name, 'Ana Maria', 'the name is trimmed and its spaces collapse');
  assert.equal(saved.protected, true, 'the password stays');
  assert.equal(saved.active, true, 'and so does the choice');
  assert.equal(existsSync(folder), true, 'its folder stays where it was');
  profiles.create({ name: 'Diego' });
  assert.throws(() => profiles.rename(anna.id, 'diego'), /Another profile/);
  assert.throws(() => profiles.rename(anna.id, '  '), /name/);
});

test("another person's password changes with it, and an empty one removes it", () => {
  const root = scratch();
  const profiles = createProfiles({ root });
  profiles.create({ name: 'Beto', password: 'secreto' });
  const beto = profiles.list().find(p => p.name === 'Beto');
  assert.equal(profiles.setPassword(beto.id, { password: 'otra cosa', current: 'mal' }).ok, false, 'the password it has is needed');
  /* The current password is asked before the new one is measured: a wrong one is a 401, and a short new password
     with the right one is still a 400. */
  const shortAndWrong = profiles.setPassword(beto.id, { password: 'mal', current: 'mal' });
  assert.equal(shortAndWrong.ok, false, 'a wrong current password refuses before the new one is measured');
  assert.throws(() => profiles.setPassword(beto.id, { password: 'mal', current: 'secreto' }), /at least/, 'with the right current, a short new password is still refused');
  assert.equal(profiles.setPassword(beto.id, { password: 'otra cosa', current: 'secreto' }).ok, true);
  const restarted = createProfiles({ root });
  assert.equal(restarted.choose(beto.id, 'secreto').ok, false, 'the password it had no longer opens it');
  assert.equal(restarted.choose(beto.id, 'otra cosa').ok, true);

  const own = createProfiles({ root });
  own.choose(beto.id, 'otra cosa');
  assert.equal(own.unlock('otra cosa').ok, true);
  assert.equal(own.setPassword(beto.id, { password: 'una nueva' }).ok, true, 'the profile working now sets its own password');
  assert.equal(own.describe().locked, false, 'and the run it is already in stays open');
  assert.equal(createProfiles({ root }).describe().locked, true, 'while the next start asks for it');
  assert.equal(own.setPassword(beto.id, { password: '' }).ok, true, 'the profile working now changes its own password');
  assert.equal(createProfiles({ root }).describe().locked, false, 'and the next start asks for nothing');
  assert.equal(own.setPassword('default', { password: 'secreto' }).ok, true, 'the default profile can wear a lock too');
  assert.equal(createProfiles({ root }).describe().locked, false, 'the default profile is the one working now');
});

test('a profile is deleted with its folder, never the default one and never the one working now', () => {
  const root = scratch();
  const profiles = createProfiles({ root });
  const anna = profiles.create({ name: 'Anna' });
  const beto = profiles.create({ name: 'Beto' });
  profiles.choose(beto.id);
  const folder = profiles.home();
  assert.equal(existsSync(folder), true, 'Beto has started, so his folder is there');
  profiles.choose(anna.id);
  assert.throws(() => profiles.remove('default'), /default/i);
  assert.throws(() => profiles.remove(anna.id), /another profile/i);
  assert.equal(profiles.remove(beto.id).ok, true);
  assert.equal(existsSync(folder), false, 'his folder goes with him');
  const later = createProfiles({ root });
  assert.equal(later.list().some(p => p.id === beto.id), false, 'he is not in the list');
  assert.equal(later.list().some(p => p.id === anna.id), true, 'the others stay');
});

test('a profile this run has open is not deleted, even after another one is chosen', () => {
  const root = scratch();
  const first = createProfiles({ root });
  const anna = first.create({ name: 'Anna' });
  const beto = first.create({ name: 'Beto' });
  first.choose(anna.id);

  /* This host opened as Anna, and choosing Beto only changes the next start. */
  const running = createProfiles({ root });
  running.choose(beto.id);
  assert.throws(() => running.remove(anna.id), /open it as another profile/i, 'her folder is still in use');

  /* A host that opened as Beto can delete her. */
  assert.equal(createProfiles({ root }).remove(anna.id).ok, true);
});

test('a profile whose id is not a folder under profiles/ is never deleted', () => {
  const root = scratch();
  writeFileSync(join(root, 'profiles.json'), JSON.stringify({ version: 1, active: 'default', profiles: [
    { id: 'default', name: 'Default' }, { id: '../outside', name: 'Escape' }] }));
  writeFileSync(join(root, 'outside.txt'), 'keep me');
  const profiles = createProfiles({ root });
  assert.throws(() => profiles.remove('../outside'), /folder/);
  assert.equal(readFileSync(join(root, 'outside.txt'), 'utf8'), 'keep me', 'nothing outside profiles/ is deleted');
});

test('choosing a protected profile counts the wrong passwords, with the wait the lock uses', () => {
  const root = scratch();
  let clock = 1_700_000_000_000;
  const time = () => clock;
  const profiles = createProfiles({ root, time });
  profiles.create({ name: 'Beto', password: 'secreto1' });
  const beto = profiles.list().find(p => p.name === 'Beto');

  for (let i = 1; i <= 5; i += 1) assert.deepEqual(profiles.choose(beto.id, `mal${i}`), { ok: false }, `try ${i} answers at once`);
  const sixth = profiles.choose(beto.id, 'mal6');
  assert.equal(sixth.ok, false);
  assert.equal(sixth.waitMs, 30_000, 'the sixth wrong password costs 30 seconds');
  assert.equal(profiles.list().find(p => p.id === beto.id).active, false, 'the wrong password chose nothing');

  const right = profiles.choose(beto.id, 'secreto1');
  assert.equal(right.ok, false, 'while the wait lasts even the right password is refused');
  assert.equal(right.waitMs, 30_000);
  assert.equal(createProfiles({ root, time }).list().find(p => p.id === beto.id).active, false, 'and nothing was written');

  clock += 30_001;
  assert.equal(profiles.choose(beto.id, 'secreto1').ok, true, 'after the wait the right password chooses it');
  assert.equal(createProfiles({ root, time }).list().find(p => p.id === beto.id).active, true);

  /* The same count the gate reads: the misses of a choose close the lock too, and the other way round. */
  const locked = createProfiles({ root, time });
  for (let i = 1; i <= 6; i += 1) locked.choose(beto.id, `otra${i}`);
  const gate = locked.unlock('secreto1');
  assert.equal(gate.ok, false, 'the gate waits after too many wrong chooses');
  assert.equal(gate.waitMs, 30_000, 'with the wait the sixth wrong one earned');
  clock += 30_001;
  assert.equal(locked.unlock('secreto1').ok, true, 'the gate opens once the wait is over');
  for (let i = 1; i <= 6; i += 1) locked.unlock(`fallo${i}`);
  const chooseAfter = locked.choose(beto.id, 'secreto1');
  assert.equal(chooseAfter.ok, false, 'and choosing waits after too many wrong unlocks');
  assert.equal(chooseAfter.waitMs, 30_000, 'with the same wait the gate earned');
});
