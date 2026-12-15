import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/* Sharing a project is a file on this computer: its chats as Markdown, written
   into the profile so the path can be copied and sent however the person already
   sends things. Nothing leaves the machine, and no server is asked for anything. */
export function chatsOfWorkspace({ root, ws }) {
  const norm = value => String(value ?? '').replace(/\\/g, '/').replace(/\/+$/, '');
  const paths = [ws.path, ...(ws.aliases ?? [])].map(norm);
  const same = value => paths.some(p => (/^[a-z]:\//i.test(p) ? p.toLowerCase() === norm(value).toLowerCase() : p === norm(value)));
  const out = [];
  let names = [];
  try { names = readdirSync(root); } catch (e) { console.warn('[chats] cannot list the chat folder:', e.message); return out; }
  for (const name of names) {
    if (!name.endsWith('.json') || name === 'index.json') continue;
    let session;
    try { session = JSON.parse(readFileSync(join(root, name), 'utf8'))?.session; } catch (e) { console.warn(`[chats] cannot read ${name}:`, e.message); continue; }
    if (!session || !same(session.workspace)) continue;
    out.push(session);
  }
  return out.sort((a, b) => String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? '')));
}

export function projectMarkdown(ws, sessions) {
  const lines = [`# ${ws.name}`, '', `\`${ws.path}\``, '', `${sessions.length} chats, ${new Date().toISOString()}`, ''];
  for (const session of sessions) {
    lines.push(`## ${session.title || 'Chat'}`, '', `_${session.createdAt ?? ''}_`, '');
    for (const message of session.messages ?? []) {
      const text = typeof message.content === 'string' ? message.content
        : Array.isArray(message.content) ? message.content.map(part => part?.text ?? '').join('\n') : '';
      if (!String(text).trim()) continue;
      const who = message.role === 'user' ? 'You' : message.role === 'assistant' ? 'Nostroma' : message.role;
      lines.push(`**${who}**`, '', String(text).trim(), '');
    }
  }
  return lines.join('\n');
}
