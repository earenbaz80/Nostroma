import { useEffect, useState } from 'react';
import { localeTag, tr } from '../lib/i18n';
import { ApiError, api } from '../lib/client';
import { pushToast } from '../lib/store';
import { Btn, Dialog, Empty, ErrorNotice, Icon } from './ui';

interface Turn {
    id: string;
    at: string;
    title: string;
}

interface RestoreFile {
    path: string;
    name: string;
    existed: boolean;
    size: number | null;
}

interface RestorePoint {
    id: string;
    at: string | null;
    turn: Turn | null;
    files: RestoreFile[];
}

interface RestoreTarget {
    kind: 'point' | 'turn' | 'undo';
    checkpointId?: string;
    checkpointIds?: string[];
    at: string | null;
    title?: string;
    files: RestoreFile[];
}

interface TurnGroup {
    key: string;
    turn: Turn | null;
    at: string | null;
    points: RestorePoint[];
    incomplete: boolean;
}

interface RestoreResult {
    restored: number;
    removed: number;
    backupId?: string | null;
}

const when = (at: string | null) => {
    if (!at)
        return tr('Earlier');
    try {
        return new Date(at).toLocaleString(localeTag());
    }
    catch {
        return at;
    }
};

/** One group for each person's message. A point made before the first message (an old chat) keeps its own group. */
function groupsOf(points: RestorePoint[], prunedAt: string | null): TurnGroup[] {
    const byKey = new Map<string, TurnGroup>();
    for (const point of points) {
        const key = point.turn?.id ?? `point:${point.id}`;
        let group = byKey.get(key);
        if (!group) {
            group = { key, turn: point.turn, at: point.turn?.at ?? point.at, points: [], incomplete: false };
            byKey.set(key, group);
        }
        group.points.push(point);
    }
    // The gate records the newest point it deleted. A group that starts at or before that time, but whose oldest
    // remaining point is at or after it, lost an earlier point: it is not a whole turn any more.
    const cut = Date.parse(prunedAt ?? '');
    if (Number.isFinite(cut)) {
        for (const group of byKey.values()) {
            const oldest = group.points.at(-1)?.at;
            group.incomplete = !!group.turn?.at && !!oldest
                && Date.parse(group.turn.at) <= cut && Date.parse(oldest) >= cut;
        }
    }
    return [...byKey.values()];
}

/**
 * The files of a whole turn. Points are newest first, so the oldest record of each file wins: that is the state the
 * turn started from. A file the turn made and then edited is removed; one it only edited goes back.
 */
function filesOfTurn(group: TurnGroup): RestoreFile[] {
    const oldest = new Map<string, RestoreFile>();
    for (const point of [...group.points].reverse())
        for (const file of point.files)
            if (!oldest.has(file.path))
                oldest.set(file.path, file);
    return [...oldest.values()];
}

/**
 * The files the assistant changed, as restore points, grouped by the person's turn. A point can be reviewed file by
 * file before anything is put back. A whole turn can go back at once with one undo copy. The dialog also shows the
 * copy made by the last restore, so Undo stays there after its notice is gone.
 */
export function CheckpointDialog({ open, chatId, onClose }: { open: boolean; chatId: string; onClose: () => void }) {
    const [items, setItems] = useState<RestorePoint[] | null>(null);
    const [undoCopy, setUndoCopy] = useState<RestorePoint | null>(null);
    const [retention, setRetention] = useState<number | null>(null);
    const [prunedAt, setPrunedAt] = useState<string | null>(null);
    const [preview, setPreview] = useState<RestoreTarget | null>(null);
    const [picked, setPicked] = useState<Set<string>>(() => new Set());
    const [busy, setBusy] = useState('');
    const [error, setError] = useState('');
    const [partialUndo, setPartialUndo] = useState<string | null>(null);

    const load = (quiet = false) => {
        if (!quiet)
            setError('');
        return api.get<{ checkpoints: RestorePoint[]; undo?: RestorePoint | null; retention?: { points?: number; prunedAt?: string | null } }>(`/api/checkpoints?chatId=${encodeURIComponent(chatId)}`)
            .then(r => {
                setItems(r.checkpoints);
                setUndoCopy(r.undo ?? null);
                setRetention(Number(r.retention?.points) || null);
                setPrunedAt(typeof r.retention?.prunedAt === 'string' ? r.retention.prunedAt : null);
            }, e => {
                if (!quiet)
                    setError(e instanceof Error ? e.message : String(e));
            });
    };

    useEffect(() => {
        if (!open || !chatId)
            return;
        setItems(null);
        setUndoCopy(null);
        setRetention(null);
        setPrunedAt(null);
        setPreview(null);
        setPicked(new Set());
        setBusy('');
        setError('');
        setPartialUndo(null);
        void load();
    }, [open, chatId]);

    function review(point: RestorePoint) {
        setError('');
        setPartialUndo(null);
        setPreview({ kind: 'point', checkpointId: point.id, at: point.at, files: point.files });
        setPicked(new Set(point.files.map(file => file.path)));
    }

    function undoTurn(group: TurnGroup) {
        const files = filesOfTurn(group);
        setError('');
        setPartialUndo(null);
        setPreview({
            kind: 'turn',
            checkpointIds: group.points.map(point => point.id),
            at: group.at,
            title: group.turn?.title || tr('Earlier changes'),
            files,
        });
        setPicked(new Set(files.map(file => file.path)));
    }

    function reviewUndo(copy: RestorePoint) {
        setError('');
        setPartialUndo(null);
        setPreview({ kind: 'undo', checkpointId: copy.id, at: copy.at, files: copy.files });
        setPicked(new Set(copy.files.map(file => file.path)));
    }

    function toggle(path: string, checked: boolean) {
        setPicked(current => {
            const next = new Set(current);
            if (checked)
                next.add(path);
            else
                next.delete(path);
            return next;
        });
    }

    async function restore() {
        if (!preview || !picked.size)
            return;
        setBusy(preview.kind === 'turn' ? 'turn' : preview.checkpointId ?? 'point');
        setError('');
        setPartialUndo(null);
        try {
            const result = preview.kind === 'turn'
                ? await api.post<RestoreResult>('/api/checkpoints/restore-turn', { chatId, checkpointIds: preview.checkpointIds, files: [...picked] })
                : await api.post<RestoreResult>('/api/checkpoints/restore', { chatId, checkpointId: preview.checkpointId, files: [...picked] });
            pushToast('success', tr(preview.kind === 'turn' ? 'Turn undone' : preview.kind === 'undo' ? 'Restore undone' : 'Files restored'), tr('{0} put back, {1} removed.', [result.restored, result.removed]), result.backupId
                ? { label: tr('Undo'), run: () => void undo(result.backupId!) }
                : undefined);
            setPreview(null);
            setPicked(new Set());
            // The success notice carries Undo, and a dialog over it would take the click. Close the dialog so the person can use it.
            onClose();
            await load();
        }
        catch (e) {
            const body = e instanceof ApiError && e.body && typeof e.body === 'object'
                ? e.body as { backupId?: unknown }
                : null;
            setPartialUndo(typeof body?.backupId === 'string' ? body.backupId : null);
            setError(e instanceof Error ? e.message : String(e));
            // A failed turn can have changed some files. Go back to the list and reload, so the copy made before the
            // restore appears as an Undo card even when the error notice is missed.
            setPreview(null);
            setPicked(new Set());
            void load(true);
        }
        finally {
            setBusy('');
        }
    }

    /** Put back the copy made before a restore, or before a failed restore. The server then removes the copy. */
    async function undo(backupId: string) {
        setBusy(backupId);
        setError('');
        setPartialUndo(null);
        try {
            const result = await api.post<RestoreResult>('/api/checkpoints/restore', { chatId, checkpointId: backupId });
            pushToast('success', tr('Restore undone'), tr('{0} put back, {1} removed.', [result.restored, result.removed]));
            setPreview(null);
            setPicked(new Set());
            await load();
        }
        catch (e) {
            const message = e instanceof Error ? e.message : String(e);
            if (open) {
                setError(message);
                // The copy is still there: keep the same undo action so the person can try again.
                setPartialUndo(backupId);
            }
            else
                pushToast('error', tr('Could not undo the restore'), message);
        }
        finally {
            setBusy('');
        }
    }

    const close = () => {
        if (busy)
            return;
        if (preview) {
            setPreview(null);
            setPicked(new Set());
            setError('');
            setPartialUndo(null);
            void load();
            return;
        }
        onClose();
    };

    const allPicked = !!preview && preview.files.length > 0 && picked.size === preview.files.length;
    const groups = items ? groupsOf(items, prunedAt) : [];

    return <Dialog
      open={open}
      title={tr(preview ? (preview.kind === 'turn' ? 'Undo this turn' : preview.kind === 'undo' ? 'Undo this restore' : 'Choose the files to put back') : 'Restore files')}
      onClose={close}
      actions={preview
        ? <><Btn disabled={!!busy} onClick={close}>{tr('Back')}</Btn><Btn variant="primary" disabled={!!busy || !picked.size} onClick={() => void restore()}>{tr(busy ? 'Restoring…' : preview.kind === 'turn' ? 'Undo turn' : preview.kind === 'undo' ? 'Undo restore' : 'Restore selected')}</Btn></>
        : <Btn onClick={onClose}>{tr('Close')}</Btn>}
    >
      {tr(error ? <ErrorNotice message={error}
        action={tr(partialUndo ? 'Undo changed files' : 'Retry')}
        onRetry={partialUndo ? () => void undo(partialUndo) : () => preview ? void restore() : void load()}
      /> : null)}
      {!preview ? <>
        <p className="small muted">{tr('The assistant copies a file before it changes it. Choose a point to put the files back.')}</p>
        {items === null && !error ? <p className="small muted">{tr('Looking for restore points…')}</p> : null}
        {items?.length === 0 && !undoCopy ? <Empty icon="clock" title={tr('No restore points yet')} body={tr('The assistant makes one before it changes a file.')}/> : null}
        {items?.length || undoCopy ? <>
          <div className="stack">
            {undoCopy ? <section className="restore-turn">
              <div className="restore-turn__head">
                <div className="restore-turn__copy">
                  <p className="restore-turn__title">{tr('Undo a restore')}</p>
                  <p className="small muted">{tr('Undo the last restore to put the files it replaced back.')}</p>
                </div>
              </div>
              <div className="stack"><article className="skill-row">
                <span className="skill-symbol"><Icon name="refresh" size={20}/></span>
                <div className="skill-copy">
                  <p><strong>{when(undoCopy.at)}</strong></p>
                  <p className="small muted">{tr('{0} files', [undoCopy.files.length])} · {undoCopy.files.map(file => file.name).slice(0, 4).join(', ')}{undoCopy.files.length > 4 ? '…' : ''}</p>
                </div>
                <div className="skill-row-actions"><Btn size="sm" disabled={!!busy} onClick={() => reviewUndo(undoCopy)}>{tr('Undo')}</Btn></div>
              </article></div>
            </section> : null}
            {groups.map(group => <section className="restore-turn" key={group.key}>
            <div className="restore-turn__head">
              <div className="restore-turn__copy">
                <p className="restore-turn__title" title={group.turn?.title}>{group.turn?.title || tr('Earlier changes')}</p>
                <p className="small muted">{when(group.at)} · {group.points.length === 1 ? tr('1 restore point') : tr('{0} restore points', [group.points.length])}{group.incomplete ? <> · <span className="restore-turn__partial">{tr('Incomplete turn')}</span></> : null}</p>
              </div>
              {group.turn && !group.incomplete ? <Btn size="sm" disabled={!!busy} onClick={() => undoTurn(group)}>{tr('Undo turn')}</Btn> : null}
            </div>
            {group.incomplete ? <p className="small muted restore-turn__note">{tr('Some restore points from this turn were deleted. Undo the remaining points one by one.')}</p> : null}
            <div className="stack">{group.points.map(point => <article className="skill-row" key={point.id}>
              <span className="skill-symbol"><Icon name="clock" size={22}/></span>
              <div className="skill-copy">
                <p><strong>{when(point.at)}</strong></p>
                <p className="small muted">{tr('{0} files', [point.files.length])} · {point.files.map(file => file.name).slice(0, 4).join(', ')}{point.files.length > 4 ? '…' : ''}</p>
              </div>
              <div className="skill-row-actions"><Btn size="sm" disabled={!!busy} onClick={() => review(point)}>{tr('Review')}</Btn></div>
            </article>)}</div>
          </section>)}
          </div>
          {retention ? <p className="small muted restore-retention">{tr('Nostroma keeps up to {0} restore points. A turn with deleted points is marked incomplete.', [retention])}</p> : null}
        </> : null}
      </> : <>
        {preview.kind === 'turn'
            ? <p className="small muted"><strong>{preview.title || tr('Earlier changes')}</strong> · {when(preview.at)} · {tr('{0} files', [preview.files.length])}</p>
            : <p className="small muted"><strong>{when(preview.at)}</strong> · {tr('{0} files', [preview.files.length])}</p>}
        <p className="small muted">{tr(preview.kind === 'turn'
            ? 'Every file this turn changed goes back to how it was before the turn. The current files are saved first, so you can undo.'
            : preview.kind === 'undo'
                ? 'The files in this undo copy go back to how they were before the restore.'
                : 'The files that are there now are saved first, so you can undo.')}</p>
        <label className="row small restore-all"><input type="checkbox" disabled={preview.kind === 'undo'} checked={allPicked} onChange={e => setPicked(e.target.checked ? new Set(preview.files.map(file => file.path)) : new Set())}/>{tr('Select all')}</label>
        <div className="restore-list">{preview.files.map(file => <label className={`restore-file${file.existed ? '' : ' restore-file--remove'}`} key={file.path}>
          <input type="checkbox" disabled={preview.kind === 'undo'} checked={picked.has(file.path)} onChange={e => toggle(file.path, e.target.checked)}/>
          <span className="restore-file__copy">
            <span className="restore-file__name">{file.name}</span>
            <span className="restore-file__path" title={file.path}>{file.path}</span>
          </span>
          <span className="restore-file__action">{tr(file.existed ? 'Will put back' : 'Will remove')}</span>
        </label>)}</div>
      </>}
    </Dialog>;
}
