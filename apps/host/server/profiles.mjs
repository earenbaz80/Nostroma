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
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const DEFAULT_ID = 'default';
/** The scrypt work for a new password: Node's defaults, named so the file says what made the hash. */
const WORK = { N: 2 ** 14, r: 8, p: 1 };
const KEY_BYTES = 32;
/** A two-letter key is a promise, not a lock, so a password this short is no password at all. */
export const LEAST_PASSWORD = 6;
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

export function createProfiles({ root, now = () => new Date().toISOString() }) {
  if (typeof root !== 'string' || !root) throw new Error('A folder for the profiles is needed.');
  const file = join(root, 'profiles.json');
  let state = read();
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

  /** What the page asks: who is working, whether it is locked, and who else is here. */
  function describe() {
    return { id: current().id, name: current().name, protected: !!current().secret, locked: locked(), profiles: list() };
  }

  /** Opens the active profile for this run; false when the password is wrong. */
  function unlock(password) {
    if (!current().secret) {
      unlocked = true;
      return true;
    }
    if (!matchesPassword(current().secret, password)) return false;
    unlocked = true;
    return true;
  }

  /** Adds a profile with its own folder, and an optional password. */
  function create({ name, password } = {}) {
    const clean = String(name ?? '').trim().replace(/\s+/g, ' ');
    if (!clean) throw new Error('Give the profile a name.');
    if (clean.length > MOST_NAME) throw new Error(`Keep the name under ${MOST_NAME} characters.`);
    if (state.profiles.some(p => p.name.toLowerCase() === clean.toLowerCase())) throw new Error('Another profile already has that name.');
    const given = String(password ?? '');
    if (given && given.length < LEAST_PASSWORD) throw new Error(`Use at least ${LEAST_PASSWORD} characters, or leave the password empty.`);
    const profile = { id: randomUUID(), name: clean, createdAt: now() };
    if (given) profile.secret = hashPassword(given);
    state.profiles.push(profile);
    save();
    return shown(profile);
  }

  /** Chooses who works the next time Nostroma opens; a protected profile needs its password first. */
  function choose(id, password) {
    const profile = state.profiles.find(p => p.id === id);
    if (!profile) throw new Error('That profile is not in this install.');
    if (profile.secret && !matchesPassword(profile.secret, password)) return { ok: false };
    state.active = profile.id;
    /* The chosen profile starts locked (or open, when it has no password) on its own start. */
    unlocked = false;
    save();
    return { ok: true, profile: shown(profile) };
  }

  return { file, list, home, locked, describe, unlock, create, choose };
}
