/** The result of `search_chats` as cards: each chat, and each matching message, opens where it lives. */
import { localeTag, tr } from '../lib/i18n';
import { chatHref } from '../lib/router';
import { Icon } from './ui';

export const SEARCH_CHATS = 'mcp__nostroma-agent__search_chats';

export interface SearchChatMatch {
    messageId: string | null;
    role: string;
    snippet: string;
}

export interface SearchChat {
    chatId: string;
    title: string;
    updatedAt: string | null;
    matches: SearchChatMatch[];
}

export interface SearchChatsData {
    kind?: string;
    query?: string;
    results: SearchChat[];
}

/** Read the structured result, ignoring anything that could not be drawn. */
export function searchChatsData(value: unknown): SearchChatsData | null {
    if (!value || typeof value !== 'object')
        return null;
    const raw = value as { kind?: unknown; query?: unknown; results?: unknown };
    if (!Array.isArray(raw.results))
        return null;
    const results = raw.results.flatMap((item): SearchChat[] => {
        if (!item || typeof item !== 'object')
            return [];
        const chat = item as Record<string, unknown>;
        if (typeof chat.chatId !== 'string' || typeof chat.title !== 'string' || !Array.isArray(chat.matches))
            return [];
        const matches = chat.matches.flatMap((entry): SearchChatMatch[] => {
            if (!entry || typeof entry !== 'object')
                return [];
            const match = entry as Record<string, unknown>;
            if (typeof match.snippet !== 'string')
                return [];
            return [{
                messageId: typeof match.messageId === 'string' ? match.messageId : null,
                role: typeof match.role === 'string' ? match.role : '',
                snippet: match.snippet,
            }];
        });
        return [{
            chatId: chat.chatId,
            title: chat.title,
            updatedAt: typeof chat.updatedAt === 'string' ? chat.updatedAt : null,
            matches,
        }];
    });
    return {
        ...(typeof raw.kind === 'string' ? { kind: raw.kind } : {}),
        ...(typeof raw.query === 'string' ? { query: raw.query } : {}),
        results,
    };
}

/** Read the plain result the MCP server has always sent: it names each chat and now each message. */
export function searchChatsDataFromText(text: unknown): SearchChatsData | null {
    const source = String(text ?? '');
    if (/^No chats contain/i.test(source.trim()))
        return { kind: 'search_chats', results: [] };
    const results: SearchChat[] = [];
    let current: SearchChat | null = null;
    for (const raw of String(text ?? '').split(/\r?\n/)) {
        const line = raw.trim();
        if (!line)
            continue;
        if (line.startsWith('- ')) {
            if (!current)
                continue;
            const match = /^([^[]+?)(?: \[([^\]]+)\])?: (.*)$/.exec(line.slice(2));
            if (!match)
                continue;
            const [, role, messageId, snippet] = match;
            current.matches.push({ messageId: messageId || null, role: role.trim(), snippet });
            continue;
        }
        const close = line.lastIndexOf(']');
        const open = line.lastIndexOf(' [', close);
        if (open < 0 || close < open) { current = null; continue; }
        const chatId = line.slice(open + 2, close);
        let title = line.slice(0, open).trim();
        let updatedAt: string | null = null;
        const date = /\((\d{4}-\d{2}-\d{2})\)$/.exec(title);
        if (date) {
            updatedAt = `${date[1]}T00:00:00.000Z`;
            title = title.slice(0, date.index).trim();
        }
        current = { chatId, title: title || 'Untitled chat', updatedAt, matches: [] };
        results.push(current);
    }
    return results.length ? { kind: 'search_chats', results } : null;
}

function dateLabel(value: string | null): string {
    if (!value)
        return '';
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString(localeTag(), { day: 'numeric', month: 'short' });
}

/** One card per chat, with its title linked to the chat and every snippet linked to its message. */
export function SearchChatsCard({ data, fallbackQuery }: { data: SearchChatsData; fallbackQuery?: string }) {
    const query = data.query || fallbackQuery || '';
    return <section className="searchchats" data-tool-card="search-chats" aria-label={tr('Searched your earlier chats')}>
      <header className="searchchats__head">
        <Icon name="search" size={16}/>
        <strong>{tr('Searched your earlier chats')}</strong>
        {query ? <span className="searchchats__query" title={query}>“{query}”</span> : null}
        <span className="searchchats__count" aria-hidden="true">{data.results.length}</span>
      </header>
      {data.results.length
        ? <ul className="searchchats__list">{data.results.map(chat => {
            const date = dateLabel(chat.updatedAt);
            return <li className="searchchats__chat" key={chat.chatId}>
              <div className="searchchats__top">
                <a className="searchchats__title" href={chatHref(chat.chatId)} title={chat.title}><Icon name="chat" size={15}/><span>{chat.title}</span></a>
                {date ? <time className="searchchats__date" dateTime={chat.updatedAt ?? undefined}>{date}</time> : null}
                <a className="searchchats__open" href={chatHref(chat.chatId)}>{tr('Open chat')}</a>
              </div>
              <ul className="searchchats__matches">{chat.matches.map((match, index) => {
                const row = <><Icon name={match.role === 'user' ? 'user' : 'chat'} size={14}/><span>{match.snippet}</span></>;
                return <li key={`${match.messageId ?? 'title'}-${index}`}>{match.messageId
                    ? <a className="searchchats__match" href={chatHref(chat.chatId, match.messageId)} title={chat.title}>{row}</a>
                    : <span className="searchchats__match" data-title-hit="true">{row}</span>}</li>;
            })}</ul>
            </li>;
        })}</ul>
        : <p className="searchchats__empty">{tr('No matching chats. Try another search.')}</p>}
    </section>;
}
