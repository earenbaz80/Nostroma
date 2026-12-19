import { useEffect, useState } from 'react';
import { tr } from '../lib/i18n';
import { api } from '../lib/client';
import { Btn, ErrorNotice, Icon, IconBtn } from './ui';

export interface MemoryEntry {
    id: string;
    text: string;
    createdAt?: string | null;
    updatedAt?: string | null;
}

interface MemoryState {
    entries: MemoryEntry[];
    chars: number;
    maxChars: number;
}

/**
 * What the assistant keeps between chats. The store is small on purpose: one sentence per note, a hard character limit,
 * and a Forget button beside every line. The agent writes here through its `remember` tool; this panel is the person's
 * view of the same file.
 */
export function MemoryPanel() {
    const [data, setData] = useState<MemoryState | null>(null);
    const [draft, setDraft] = useState('');
    const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');

    const load = () => api.get<MemoryState>('/api/memory').then(data => { setData(data); setError(''); }, e => setError(e instanceof Error ? e.message : String(e)));

    useEffect(() => { void load(); }, []);

    async function add() {
        const text = draft.trim();
        if (!text)
            return;
        setBusy(true);
        setError('');
        try {
            const next = await api.post<MemoryState>('/api/memory', { text });
            setData(next);
            setDraft('');
        }
        catch (e) {
            setError(e instanceof Error ? e.message : String(e));
        }
        finally {
            setBusy(false);
        }
    }

    async function save() {
        if (!editing)
            return;
        setBusy(true);
        setError('');
        try {
            const next = await api.patch<MemoryState>(`/api/memory/${encodeURIComponent(editing.id)}`, { text: editing.text });
            setData(next);
            setEditing(null);
        }
        catch (e) {
            setError(e instanceof Error ? e.message : String(e));
        }
        finally {
            setBusy(false);
        }
    }

    async function forget(id: string) {
        setBusy(true);
        setError('');
        try {
            setData(await api.del<MemoryState>(`/api/memory/${encodeURIComponent(id)}`));
        }
        catch (e) {
            setError(e instanceof Error ? e.message : String(e));
        }
        finally {
            setBusy(false);
        }
    }

    return <section className="skill-group memory" aria-label={tr('What Nono remembers')}>
      <header className="skill-group__head">
        <h3 className="h4">{tr('What Nono remembers')}</h3>
        <p className="small muted">{tr('Short notes that stay between chats. Only what you or the assistant choose to keep.')}</p>
      </header>
      {tr(error ? <ErrorNotice message={error} action={tr('Retry')} onRetry={() => void load()}/> : null)}
      <div className="memory-add">
        <textarea className="ns-input" rows={2} maxLength={600} value={draft} placeholder={tr('A fact about how you like to work…')} onChange={e => setDraft(e.target.value)}/>
        <div className="row row--between">
          <span className="xs muted">{tr('{0} of {1} characters used', [data?.chars ?? 0, data?.maxChars ?? 2200])}</span>
          <Btn size="sm" variant="primary" disabled={busy || !draft.trim()} onClick={() => void add()}>{tr('Remember')}</Btn>
        </div>
      </div>
      {data?.entries.length ? <div className="skill-group__rows memory-list">{data.entries.map(entry => <article className="skill-row memory-row" key={entry.id}>
        <span className="skill-symbol"><Icon name="memory" size={18}/></span>
        <div className="skill-copy">
          {editing?.id === entry.id
            ? <textarea className="ns-input" rows={2} maxLength={600} value={editing.text} onChange={e => setEditing({ ...editing, text: e.target.value })}/>
            : <p>{entry.text}</p>}
        </div>
        <div className="skill-row-actions">
          {editing?.id === entry.id
            ? <><Btn size="sm" disabled={busy} onClick={() => setEditing(null)}>{tr('Cancel')}</Btn><Btn size="sm" variant="primary" disabled={busy || !editing.text.trim()} onClick={() => void save()}>{tr('Save')}</Btn></>
            : <><IconBtn name="pencil" title={tr('Edit')} disabled={busy} onClick={() => setEditing({ id: entry.id, text: entry.text })}/><IconBtn name="trash" title={tr('Forget')} disabled={busy} onClick={() => void forget(entry.id)}/></>}
        </div>
      </article>)}</div> : <p className="small muted">{tr('No notes yet. Tell the assistant something to keep, or add it here.')}</p>}
    </section>;
}
