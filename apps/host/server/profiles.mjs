/**
 * Profiles: who is working, and their own folder.
 *
 * One install can hold several profiles, one per person. Each has a name, its own folder (chats, spaces, settings and
 * models), and, if the person wants one, a password. Only a scrypt hash and its salt are kept, never the password.
 *
 * The active profile is chosen at start and does not change while the host runs: the stores are built once with its
 * folder (server/store.mjs), which is why the app says a chosen profile starts the next time Nostroma opens. A
 * protected profile starts locked, and the app asks for its password before it shows anything
 * (POST /api/profile/unlock). The check happens here, so the lock is not only a screen the page could skip.
 *
 * The lock is local: it stops someone at this keyboard. It does not stop someone who has this computer's account,
 * or who opens the folders directly.
 */
import { randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const DEFAULT_ID = 'default';
/** The id a profile made here has (randomUUID); the default's is a word, and only a folder under profiles/ may be deleted. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The scrypt work for a new password: Node's defaults, named so the file says what made the hash. */
const WORK = { N: 2 ** 14, r: 8, p: 1 };
const KEY_BYTES = 32;
/** A two-letter key is a promise, not a lock, so a password this short is no password at all. */
export const LEAST_PASSWORD = 6;

/** A password is guessed by trying, so wrong ones start costing time: the sixth waits, and the wait doubles. */
const FIRST_TRIES = 5;
const FIRST_WAIT_MS = 30_000;
const MOST_WAIT_MS = 15 * 60_000;

/** A wait in the words the page can show: "1 second", "30 seconds", "1 minute", "15 minutes". */
export function waitWords(ms) {
  const seconds = Math.max(1, Math.ceil(ms / 1000));
  if (seconds < 60) return seconds === 1 ? '1 second' : `${seconds} seconds`;
  const minutes = Math.ceil(seconds / 60);
  return minutes === 1 ? '1 minute' : `${minutes} minutes`;
}
const MOST_NAME = 40;

/** The same text whatever the keyboard composed: a password typed on another layout is the same password. */
const normalize = value => String(value ?? '').normalize('NFKC');

function key(password, salt, work) {
  return scryptSync(normalize(password), Buffer.from(String(salt), 'base64'), KEY_BYTES,
    { N: work.N, r: work.r, p: work.p, maxmem: 64 * 1024 * 1024 });
}

/** A new salt and hash for a password; the password itself is not kept anywhere. */
export function hashPassword(password) {
  const salt = randomBytes(16).toString('base64');
  return { salt, hash: key(password, salt, WORK).toString('base64'), ...WORK };
}

/** Whether a password opens a saved secret. A missing or broken secret opens nothing. */
export function matchesPassword(secret, password) {
  if (!secret || typeof secret.salt !== 'string' || typeof secret.hash !== 'string') return false;
  try {
    const given = key(password, secret.salt, { N: secret.N ?? WORK.N, r: secret.r ?? WORK.r, p: secret.p ?? WORK.p });
    const kept = Buffer.from(secret.hash, 'base64');
    return kept.length === given.length && timingSafeEqual(kept, given);
  } catch {
    return false;
  }
}

/** What the page may know about a profile: never its salt or hash. */
const shown = profile => ({ id: profile.id, name: profile.name, protected: !!profile.secret });

export function createProfiles({ root, now = () => new Date().toISOString(), time = () => Date.now() }) {
  if (typeof root !== 'string' || !root) throw new Error('A folder for the profiles is needed.');
  const file = join(root, 'profiles.json');
  let state = read();
  /** Who this host opened as: it took this profile's folders when it started, and they stay open until it ends. */
  const running = state.active;
  /* Unlocked in memory only: closing the app locks a protected profile again. */
  let unlocked = false;

  function read() {
    let parsed = null;
    try {
      if (existsSync(file)) parsed = JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      /* A file that cannot be read is not a list of people: start from the default and keep the broken file. */
      parsed = null;
    }
    const saved = Array.isArray(parsed?.profiles) ? parsed.profiles : [];
    const profiles = saved.filter(p => p && typeof p.id === 'string' && p.id && typeof p.name === 'string' && p.name);
    /* Every install has the default profile, and it is the folder this install already uses. */
    if (!profiles.some(p => p.id === DEFAULT_ID)) profiles.unshift({ id: DEFAULT_ID, name: 'Default', createdAt: now() });
    const active = profiles.some(p => p.id === parsed?.active) ? parsed.active : DEFAULT_ID;
    return { version: 1, active, profiles };
  }

  /* Written only when something changes, so a start never rewrites the file. */
  function save() {
    const temporary = `${file}.tmp`;
    writeFileSync(temporary, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
    renameSync(temporary, file);
  }

  const current = () => state.profiles.find(p => p.id === state.active) ?? state.profiles[0];

  /** The profiles, with the active one marked. */
  function list() {
    return state.profiles.map(profile => ({ ...shown(profile), active: profile.id === state.active }));
  }

  /**
   * The active profile's folder: the install's own folder for the default profile, so an install that never added a
   * profile keeps every chat and model where they already are, and a folder under `profiles/` for any other.
   */
  function home() {
    const folder = current().id === DEFAULT_ID ? root : join(root, 'profiles', current().id);
    mkdirSync(join(folder, 'data'), { recursive: true });
    mkdirSync(join(folder, 'models'), { recursive: true });
    return folder;
  }

  const locked = () => !!current().secret && !unlocked;

  /**
   * What the page asks: the profile this run opened as (`running`), the one the next start will use (`id`), whether it is
   * locked, and who else is here. Choosing writes the next start and leaves the run on its own folder, so the two part
   * company until the host starts again.
   */
  function describe() {
    return { id: current().id, name: current().name, protected: !!current().secret, running, locked: locked(), profiles: list() };
  }

  /** The wait a failed attempt earns: the first five are free, the sixth costs 30 seconds and each one doubles. */
  function waitAfter(misses) {
    if (misses <= FIRST_TRIES) return 0;
    return Math.min(FIRST_WAIT_MS * 2 ** (misses - FIRST_TRIES - 1), MOST_WAIT_MS);
  }

  /** Forgets the count: a right password, or a new one, starts the five tries again. */
  function forgetMisses(profile) {
    if (!profile.misses && !profile.waitUntil) return;
    delete profile.misses;
    delete profile.waitUntil;
    save();
  }

  /**
   * A password check on a profile, with the wait the lock asks for after too many wrong ones. The count is saved with
   * the profile, so closing the app does not hand out five fresh tries; while a wait lasts every password is refused,
   * the right one too, which is what makes it a limit and not a hint.
   */
  function attemptWith(profile, password) {
    const waiting = Math.max(0, (profile.waitUntil ?? 0) - time());
    if (waiting) return { ok: false, waitMs: waiting };
    if (matchesPassword(profile.secret, password)) {
      forgetMisses(profile);
      return { ok: true };
    }
    profile.misses = (profile.misses ?? 0) + 1;
    const wait = waitAfter(profile.misses);
    /* A miss is written at once: the count is the point. A wait that has run out does not stay behind. */
    if (wait) profile.waitUntil = time() + wait;
    else delete profile.waitUntil;
    save();
    return wait ? { ok: false, waitMs: wait } : { ok: false };
  }

  /**
   * Opens the active profile for this run. A wrong password costs time once there are several: while that wait lasts,
   * every password is refused, the right one too, which is what makes it a limit and not a hint.
   */
  function unlock(password) {
    const profile = current();
    if (!profile.secret) {
      unlocked = true;
      forgetMisses(profile);
      return { ok: true };
    }
    const attempt = attemptWith(profile, password);
    if (!attempt.ok) return attempt;
    unlocked = true;
    return { ok: true };
  }

  /** A name as the list keeps it, or the reason it cannot: trimmed, one space at a time, under MOST_NAME. */
  function cleanName(name) {
    const clean = String(name ?? '').trim().replace(/\s+/g, ' ');
    if (!clean) throw new Error('Give the profile a name.');
    if (clean.length > MOST_NAME) throw new Error(`Keep the name under ${MOST_NAME} characters.`);
    return clean;
  }

  const one = id => {
    const profile = state.profiles.find(p => p.id === id);
    if (!profile) throw new Error('That profile is not in this install.');
    return profile;
  };

  /** Adds a profile with its own folder, and an optional password. */
  function create({ name, password } = {}) {
    const clean = cleanName(name);
    if (state.profiles.some(p => p.name.toLowerCase() === clean.toLowerCase())) throw new Error('Another profile already has that name.');
    const given = String(password ?? '');
    if (given && given.length < LEAST_PASSWORD) throw new Error(`Use at least ${LEAST_PASSWORD} characters, or leave the password empty.`);
    const profile = { id: randomUUID(), name: clean, createdAt: now() };
    if (given) profile.secret = hashPassword(given);
    state.profiles.push(profile);
    save();
    return shown(profile);
  }

  /** Renames a profile; its folder and its password stay where they are. */
  function rename(id, name) {
    const profile = one(id);
    const clean = cleanName(name);
    if (state.profiles.some(p => p.id !== profile.id && p.name.toLowerCase() === clean.toLowerCase())) throw new Error('Another profile already has that name.');
    profile.name = clean;
    save();
    return { ok: true, profile: shown(profile) };
  }

  /**
   * Sets, changes or removes a profile's password; an empty one removes it. Another person's profile asks for the
   * password it already has, and the one working now does not: this run was opened with it.
   */
  function setPassword(id, { password = '', current: given = '' } = {}) {
    const profile = one(id);
    /* The profile this run opened as, not the one chosen for the next start: a choice only writes where the host
       starts next, so its password is still someone else's until the host starts again. */
    const workingNow = profile.id === running && !locked();
    /* The current password is asked first: a wrong one is a 401 even when the new one is also too short, so nobody
       learns whether a new password would have been accepted. */
    if (profile.secret && !workingNow) {
      const attempt = attemptWith(profile, String(given ?? ''));
      if (!attempt.ok) return attempt;
    }
    const password_ = String(password ?? '');
    if (password_ && password_.length < LEAST_PASSWORD) throw new Error(`Use at least ${LEAST_PASSWORD} characters, or leave the password empty.`);
    if (password_) profile.secret = hashPassword(password_);
    else delete profile.secret;
    /* The run someone is in stays open: they just typed this password, and the next start is the one that asks. */
    if (profile.id === state.active) unlocked = true;
    forgetMisses(profile);
    save();
    return { ok: true, profile: shown(profile) };
  }

  /** Deletes a profile and its folder: never the default one, never the one working now, and only a folder made here. */
  function remove(id) {
    const profile = one(id);
    if (profile.id === DEFAULT_ID) throw new Error('The default profile stays.');
    if (profile.id === state.active) throw new Error('Choose another profile before deleting this one.');
    if (profile.id === running) throw new Error('Close Nostroma and open it as another profile before deleting this one.');
    if (!UUID.test(profile.id)) throw new Error('That profile has no folder of its own to delete.');
    rmSync(join(root, 'profiles', profile.id), { recursive: true, force: true });
    state.profiles = state.profiles.filter(p => p.id !== profile.id);
    save();
    return { ok: true };
  }

  /** Chooses who works the next time Nostroma opens; a protected profile needs its password first. */
  function choose(id, password) {
    const profile = one(id);
    if (profile.secret) {
      const attempt = attemptWith(profile, String(password ?? ''));
      if (!attempt.ok) return attempt;
    }
    state.active = profile.id;
    /* The chosen profile starts locked (or open, when it has no password) on its own start. */
    unlocked = false;
    save();
    return { ok: true, profile: shown(profile) };
  }

  return { file, list, home, locked, describe, unlock, create, rename, setPassword, remove, choose };
}
