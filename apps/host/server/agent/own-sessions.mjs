/**
 * Session records for Nostroma's own agent loop.
 *
 * One small JSON map lives at <dataDir>/agent/own/sessions.json, separate from the Harness
 * sessions.json. Each record holds identifiers and the working folder only, never message text,
 * tool output or credentials. Writes use a temporary file in the same folder and a rename, so a
 * failed write leaves the previous file intact.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

export function createOwnSessions(dir) {
  const file = join(dir, 'sessions.json');
  const load = () => {
    if (!existsSync(file)) return {};
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    } catch { /* corrupt state is treated as empty; the Harness record still wins if one exists */ }
    return {};
  };
  let records = load();
  const now = () => new Date().toISOString();
  const persist = () => {
    mkdirSync(dir, { recursive: true });
    const temp = `${file}.${randomUUID()}.tmp`;
    writeFileSync(temp, JSON.stringify(records, null, 2));
    renameSync(temp, file);
  };

  return {
    dir,
    file,
    get(chatId) {
      const record = records[chatId];
      return record && typeof record === 'object' ? record : null;
    },
    has(chatId) { return Object.hasOwn(records, chatId); },
    /** Return the chat's record, creating it or updating its folder as needed. */
    ensure(chatId, cwd = null) {
      const existing = records[chatId];
      if (existing && typeof existing === 'object') {
        if (cwd !== null && cwd !== existing.cwd) {
          existing.cwd = cwd;
          existing.updatedAt = now();
          persist();
        }
        return existing;
      }
      const at = now();
      const record = { version: 1, runtime: 'own', sessionId: randomUUID(), cwd: cwd ?? null, createdAt: at, updatedAt: at };
      records[chatId] = record;
      persist();
      return record;
    },
    update(chatId, patch = {}) {
      const record = records[chatId];
      if (!record) return null;
      Object.assign(record, patch, { updatedAt: now() });
      persist();
      return record;
    },
    forget(chatId) {
      if (!Object.hasOwn(records, chatId)) return false;
      delete records[chatId];
      persist();
      return true;
    },
    ids() { return Object.keys(records); },
    entries() { return Object.entries(records); },
  };
}
