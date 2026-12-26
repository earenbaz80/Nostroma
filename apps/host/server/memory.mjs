/**
 * What the assistant remembers between chats.
 *
 * Nostroma already keeps a chat's own history, its skills and its project instructions. This is the one small store for
 * facts that outlive a chat: how the person likes to work, what they use, and what they told the assistant to keep. It
 * is local, bounded and editable. It is not a second chat log: the agent writes one short sentence at a time through
 * the `remember` tool, and the person can edit or remove any note in Skills.
 *
 * The format is one JSON file beside the chats. A write goes to a temporary file and is renamed over the old one, so a
 * crash or a full disk leaves the earlier notes whole.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { replaceFileSync } from './atomic-write.mjs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';

export const MEMORY_FORMAT = 1;
/** The whole store, in characters, like the two files Hermes keeps (2,200 for facts and 1,375 for the person). */
export const MEMORY_MAX_CHARS = 2200;
/** One note, so one tool call cannot fill the store with an essay. */
export const MEMORY_ENTRY_MAX = 600;
export const MEMORY_MAX_ENTRIES = 40;

const empty = () => ({ v: MEMORY_FORMAT, entries: [] });

function cleanText(value, max = MEMORY_ENTRY_MAX) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (!text) throw new Error('Write what you want to remember.');
  if (text.length > max) throw new Error(`A note can have at most ${max} characters.`);
  return text;
}

function normaliseEntry(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const text = typeof raw.text === 'string' ? raw.text.trim().slice(0, MEMORY_ENTRY_MAX) : '';
  if (!text) return null;
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : randomUUID(),
    text,
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : null,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : null,
  };
}

/** The stored notes, oldest first. A damaged file reads as no notes; it is never overwritten until the next write. */
export function readMemory(file) {
  try {
    if (!existsSync(file)) return empty();
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    if (!parsed || parsed.v !== MEMORY_FORMAT || !Array.isArray(parsed.entries)) return empty();
    return { v: MEMORY_FORMAT, entries: parsed.entries.map(normaliseEntry).filter(Boolean).slice(0, MEMORY_MAX_ENTRIES) };
  } catch {
    return empty();
  }
}

function writeMemory(file, entries) {
  mkdirSync(dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(temp, JSON.stringify({ v: MEMORY_FORMAT, entries }, null, 2));
  replaceFileSync(temp, file);
}

export function memoryChars(entries) {
  return entries.reduce((n, entry) => n + entry.text.length, 0);
}

export function memoryList(file) {
  const { entries } = readMemory(file);
  return { entries, chars: memoryChars(entries), maxChars: MEMORY_MAX_CHARS };
}

export function addMemory(file, value) {
  const text = cleanText(value);
  const { entries } = readMemory(file);
  if (entries.some(entry => entry.text.toLowerCase() === text.toLowerCase())) {
    return { ...memoryList(file), added: null, duplicate: true };
  }
  if (entries.length >= MEMORY_MAX_ENTRIES) throw new Error(`You can keep at most ${MEMORY_MAX_ENTRIES} notes. Remove one first.`);
  if (memoryChars(entries) + text.length > MEMORY_MAX_CHARS) throw new Error(`Your notes are full (${MEMORY_MAX_CHARS} characters). Remove one first.`);
  const now = new Date().toISOString();
  const entry = { id: randomUUID(), text, createdAt: now, updatedAt: now };
  const next = [...entries, entry];
  writeMemory(file, next);
  return { ...memoryList(file), added: entry, duplicate: false };
}

export function updateMemory(file, id, value) {
  const text = cleanText(value);
  const { entries } = readMemory(file);
  const index = entries.findIndex(entry => entry.id === String(id ?? ''));
  if (index < 0) throw new Error('That note is no longer there.');
  if (entries.some((entry, at) => at !== index && entry.text.toLowerCase() === text.toLowerCase())) {
    return { ...memoryList(file), updated: null, duplicate: true };
  }
  const without = entries.filter((_, at) => at !== index);
  if (memoryChars(without) + text.length > MEMORY_MAX_CHARS) throw new Error(`Your notes are full (${MEMORY_MAX_CHARS} characters). Remove one first.`);
  const next = entries.map((entry, at) => at === index ? { ...entry, text, updatedAt: new Date().toISOString() } : entry);
  writeMemory(file, next);
  return { ...memoryList(file), updated: next[index], duplicate: false };
}

/** Remove one note by id, or the first note that contains the words the person used. */
export function removeMemory(file, idOrText) {
  const wanted = String(idOrText ?? '').trim();
  if (!wanted) throw new Error('Say which note to forget.');
  const { entries } = readMemory(file);
  const index = entries.findIndex(entry => entry.id === wanted);
  const at = index >= 0 ? index : entries.findIndex(entry => entry.text.toLowerCase().includes(wanted.toLowerCase()));
  if (at < 0) throw new Error('No note matches that.');
  const removed = entries[at];
  writeMemory(file, entries.filter((_, i) => i !== at));
  return { ...memoryList(file), removed };
}

/** The notes as one short block for the agent's prompt. Empty when there are none. */
export function memoryPrompt(file) {
  const { entries } = readMemory(file);
  if (!entries.length) return '';
  const notes = entries.map(entry => `- ${entry.text}`).join('\n');
  return `What you remember about the person from earlier chats:\n${notes}\n\nUse a note only when it helps the current task. Do not read the list back. When the person asks you to remember something lasting, use the mcp__nostroma-agent__remember tool. When they ask you to forget something, use the mcp__nostroma-agent__forget tool.`;
}
