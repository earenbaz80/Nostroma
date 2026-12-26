/**
 * Durable turn journal for Nostroma's own agent loop.
 *
 * One JSON file per chat lives at <dataDir>/agent/own/turns/<chat>.json, written atomically
 * (temporary file in the same folder, then rename). While a turn runs it holds the model
 * messages, the turn state and the tool round in flight. Each tool result is recorded under its
 * call id before the round is committed, so a restart after a crash resumes the turn without
 * running a side effect twice: a call with a saved result keeps it, and a call with no saved
 * result is answered to the model as interrupted instead of being retried.
 *
 * Finished turns keep their last state (status done, error or cancelled, with the final text) for
 * inspection. Only a turn whose status is still `running` is resumed at start.
 */
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { replaceFileSync } from '../atomic-write.mjs';
import { join } from 'node:path';

export const JOURNAL_STATUSES = ['running', 'done', 'error', 'cancelled'];

export function createTurnJournal({ dataDir, log = () => {} }) {
  const dir = join(String(dataDir ?? ''), 'agent', 'own', 'turns');
  const keyOf = chatId => {
    const raw = String(chatId ?? '');
    return /^[A-Za-z0-9_-]{1,80}$/.test(raw)
      ? raw
      : `h-${createHash('sha256').update(raw).digest('hex').slice(0, 32)}`;
  };
  const fileOf = chatId => join(dir, `${keyOf(chatId)}.json`);

  function save(chatId, state = {}) {
    if (!chatId) return null;
    let temp = null;
    try {
      mkdirSync(dir, { recursive: true });
      const payload = {
        version: 1,
        chatId: String(chatId),
        updatedAt: new Date().toISOString(),
        ...state,
      };
      temp = `${fileOf(chatId)}.${randomUUID()}.tmp`;
      writeFileSync(temp, JSON.stringify(payload), 'utf8');
      replaceFileSync(temp, fileOf(chatId));
      return payload;
    } catch (e) {
      if (temp) { try { rmSync(temp, { force: true }); } catch { /* best effort */ } }
      log(`own · turn journal write failed: ${String(e?.message ?? e)}`);
      return null;
    }
  }

  function loadFile(file) {
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8'));
      if (!parsed || typeof parsed !== 'object' || parsed.chatId == null) return null;
      return parsed;
    } catch { return null; }
  }

  function load(chatId) {
    if (!chatId) return null;
    const file = fileOf(chatId);
    if (!existsSync(file)) return null;
    const entry = loadFile(file);
    return entry && entry.chatId === String(chatId) ? entry : null;
  }

  function remove(chatId) {
    if (!chatId) return;
    try { rmSync(fileOf(chatId), { force: true }); } catch { /* already gone */ }
  }

  function list() {
    try {
      if (!existsSync(dir)) return [];
      const out = [];
      for (const name of readdirSync(dir)) {
        if (!name.endsWith('.json')) continue;
        const entry = loadFile(join(dir, name));
        if (entry) out.push(entry);
      }
      return out;
    } catch { return []; }
  }

  return { dir, fileOf, save, load, remove, list };
}
