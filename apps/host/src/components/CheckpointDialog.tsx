import { useEffect, useState } from 'react';
import { tr } from '../lib/i18n';
import { api } from '../lib/client';
import { pushToast } from '../lib/store';
import { Btn, Dialog, Empty, ErrorNotice, Icon } from './ui';

interface RestorePoint {
    id: string;
    at: string | null;
    files: { path: string; name: string; existed: boolean; size: number | null }[];
    bytes: number;
}

const when = (at: string | null) => {
    if (!at)
        return tr('Earlier');
    try {
        return new Date(at).toLocaleString();
    }
    catch {
        return at;
    }
};

/**
 * The files the assistant changed, as restore points. The gate copies one file before each write or edit; restoring a
 * point puts those files back and removes the ones that did not exist before. It is a safety net, not a version history.
 */
export function CheckpointDialog({ open, chatId, onClose }: { open: boolean; chatId: string; onClose: () => void }) {
    const [items, setItems] = useState<RestorePoint[] | null>(null);
    const [busy, setBusy] = useState('');
    const [error, setError] = useState('');

    const load = () => {
        setError('');
        return api.get<{ checkpoints: RestorePoint[] }>(`/api/checkpoints?chatId=${encodeURIComponent(chatId)}`)
            .then(r => setItems(r.checkpoints), e => setError(e instanceof Error ? e.message : String(e)));
    };

    useEffect(() => {
        if (!open || !chatId)
            return;
        setItems(null);
        void load();
    }, [open, chatId]);

    async function restore(id: string) {
        setBusy(id);
        setError('');
        try {
            const result = await api.post<{ restored: number; removed: number }>('/api/checkpoints/restore', { chatId, checkpointId: id });
            pushToast('success', tr('Files restored'), tr('{0} put back, {1} removed.', [result.restored, result.removed]));
            await load();
        }
        catch (e) {
            setError(e instanceof Error ? e.message : String(e));
        }
        finally {
            setBusy('');
        }
    }

    return <Dialog open={open} title={tr('Restore files')} onClose={onClose} actions={<Btn onClick={onClose}>{tr('Close')}</Btn>}>
      <p className="small muted">{tr('The assistant copies a file before it changes it. Choose a point to put the files back.')}</p>
      {tr(error ? <ErrorNotice message={error} action={tr('Retry')} onRetry={() => void load()}/> : null)}
      {items === null && !error ? <p className="small muted">{tr('Looking for restore points…')}</p> : null}
      {items?.length === 0 ? <Empty icon="clock" title={tr('No restore points yet')} body={tr('The assistant makes one before it changes a file.')}/> : null}
      {items?.length ? <div className="stack">{items.map(point => <article className="skill-row" key={point.id}>
        <span className="skill-symbol"><Icon name="clock" size={22}/></span>
        <div className="skill-copy">
          <p><strong>{when(point.at)}</strong></p>
          <p className="small muted">{tr('{0} files', [point.files.length])} · {point.files.map(file => file.name).slice(0, 4).join(', ')}{point.files.length > 4 ? '…' : ''}</p>
        </div>
        <div className="skill-row-actions"><Btn size="sm" disabled={!!busy} onClick={() => void restore(point.id)}>{tr(busy === point.id ? 'Restoring…' : 'Restore')}</Btn></div>
      </article>) }</div> : null}
    </Dialog>;
}
