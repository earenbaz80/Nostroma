/**
 * Search the chats the host already saved, for the agent's `search_chats` tool.
 *
 * The sidebar searches the chats the page has loaded (title and message text). The agent cannot see that list, so this
 * small reader walks the host's own chat files and returns a few short snippets with the chat and message they came
 * from. It is read-only and bounded: at most `limit` chats, `perChat` snippets each, and a snippet never carries a
 * whole message.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const SNIPPET = 260;

const textOf = content => {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map(part => (part?.type === 'text' && typeof part.text === 'string' ? part.text : '')).join('\n');
};

const flatten = value => String(value ?? '').replace(/\s+/g, ' ').trim();

/** A short piece around the first match, with the words before and after it. */
export function snippetAround(text, query, max = SNIPPET) {
  const source = flatten(text);
  const at = source.toLowerCase().indexOf(String(query ?? '').toLowerCase());
  if (at < 0) return source.slice(0, max);
  const start = Math.max(0, at - Math.floor((max - String(query).length) / 2));
  const piece = source.slice(start, start + max).trim();
  return `${start > 0 ? '…' : ''}${piece}${start + max < source.length ? '…' : ''}`;
}

/**
 * @param {{dir: string, query: string, limit?: number, perChat?: number}} input
 * @returns {Array<{chatId:string,title:string,updatedAt:string|null,matches:{messageId:string|null,role:string,snippet:string}[]}>}
 */
export function searchChats({ dir, query, limit = 5, perChat = 3 }) {
  const words = flatten(query);
  if (words.length < 2 || !existsSync(dir)) return [];
  const needle = words.toLowerCase();
  const files = readdirSync(dir).filter(name => name.endsWith('.json') && name !== 'index.json');
  const found = [];
  for (const name of files) {
    let session;
    try {
      const parsed = JSON.parse(readFileSync(join(dir, name), 'utf8'));
      session = parsed?.session;
    } catch { continue; }
    if (!session || typeof session !== 'object' || !Array.isArray(session.messages)) continue;
    const title = flatten(session.title) || 'Untitled chat';
    const matches = [];
    const titleHit = title.toLowerCase().includes(needle);
    if (titleHit) matches.push({ messageId: null, role: 'title', snippet: snippetAround(title, words, 160) });
    for (const message of session.messages) {
      if (matches.length >= perChat + (titleHit ? 1 : 0)) break;
      const text = textOf(message?.content);
      if (!text || !text.toLowerCase().includes(needle)) continue;
      matches.push({
        messageId: typeof message?.id === 'string' ? message.id : null,
        role: typeof message?.role === 'string' ? message.role : 'message',
        snippet: snippetAround(text, words),
      });
    }
    if (!matches.length) continue;
    found.push({
      chatId: typeof session.id === 'string' ? session.id : name.slice(0, -5),
      title,
      updatedAt: typeof session.updatedAt === 'string' ? session.updatedAt : null,
      matches: matches.slice(0, perChat + (titleHit ? 1 : 0)),
    });
  }
  found.sort((a, b) => String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')) || a.title.localeCompare(b.title));
  return found.slice(0, Math.max(1, Math.min(20, Number(limit) || 5)));
}

/** The same results in a shape the app's chat card can link: every chat and every message keeps its id. */
export function chatSearchData(results, query) {
  return { kind: 'search_chats', query: flatten(query), results };
}

/** What the agent reads: a compact list, with no model call and no invented summary. */
export function chatSearchText(results, query) {
  if (!results.length) return `No chats contain “${flatten(query)}”.`;
  const lines = [`Found ${results.length} chat${results.length === 1 ? '' : 's'} for “${flatten(query)}”:`];
  for (const chat of results) {
    lines.push(`\n${chat.title}${chat.updatedAt ? ` (${chat.updatedAt.slice(0, 10)})` : ''} [${chat.chatId}]`);
    for (const match of chat.matches) lines.push(`- ${match.role}${match.messageId ? ` [${match.messageId}]` : ''}: ${match.snippet}`);
  }
  return lines.join('\n');
}
