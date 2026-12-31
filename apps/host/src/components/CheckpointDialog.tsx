import { useLayoutEffect, useState } from 'react';
import { localeTag, tr } from '../lib/i18n';
import { ApiError, api } from '../lib/client';
import { pushToast } from '../lib/store';
import { Btn, Dialog, Empty, ErrorNotice, Icon } from './ui';
import { TurnDiffDialog } from './TurnDiffDialog';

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
    /** False when this copy has no saved file, so it cannot be put back or undone. */
    undoable?: boolean;
}

interface RestorePoint {
    id: string;
    at: string | null;
    turn: Turn | null;
    files: RestoreFile[];
    /** True when at least one file has no saved copy, or its saved copy is missing or the wrong size. */
    incomplete?: boolean;
}

interface RestoreTarget {
    kind: 'point' | 'turn' | 'undo';
    checkpointId?: string;
    checkpointIds?: string[];
    at: string | null;
    title?: string;
    files: RestoreFile[];
    incomplete?: boolean;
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

/** One file gets the singular noun: German shows "1 Datei", not "1 Dateien". */
const fileCount = (count: number) => count === 1 ? tr('{0} file', [count]) : tr('{0} files', [count]);

/** A whole number of megabytes, for the fixed undo-copy limits shown in the dialog. */
const sizeText = (bytes: number) => `${Math.round(bytes / (1024 * 1024))} MB`;

/** The API says when a point is incomplete; older responses fall back to the per-file marks. */
const isIncomplete = (point: RestorePoint) => point.incomplete ?? point.files.some(file => file.undoable === false);

const TARGET = {
    point: {
        title: 'Restore files',
        action: 'Restore files',
        done: 'Files restored',
        note: 'The files that are there now are saved first, so you can undo.',
    },
    turn: {
        title: 'Undo this turn',
        action: 'Undo turn',
        done: 'Turn undone',
        note: 'Every file this turn changed goes back to how it was before the turn. The current files are saved first, so you can undo.',
    },
    undo: {
        title: 'Undo this restore',
        action: 'Undo restore',
        done: 'Restore undone',
        note: 'The files in this undo copy go back to how they were before the restore.',
    },
} as const;

/** The files the undo copy lists but did not save: the person must see them here, not only in a notice. */
function NotCopied({ files }: { files: RestoreFile[] }) {
    const skipped = files.filter(file => file.undoable === false);
    if (!skipped.length)
        return null;
    return <p className="small restore-turn__note">
      <strong>{tr('Not copied for undo')}:</strong> {skipped.map(file => file.name).join(', ')}
    </p>;
}

/** Files a point or turn lists but did not save: name every one that cannot go back. */
function MissingFiles({ files }: { files: RestoreFile[] }) {
    const missing = files.filter(file => file.undoable === false);
    if (!missing.length)
        return null;
    return <div className="restore-missing small">
      <p><strong>{tr('Some files were not saved.')}</strong></p>
      <p>{tr('These files cannot be put back:')}</p>
      <ul>{missing.map((file, index) => <li key={`${file.path}-${index}`} className="mono" title={file.path}>{file.path}</li>)}</ul>
    </div>;
}

function RestoreRow({ at, files, icon, action, disabled, incomplete, onAction }: {
    at: string | null;
    files: RestoreFile[];
    icon: 'clock' | 'refresh';
    action: string;
    disabled: boolean;
    incomplete?: boolean;
    onAction: () => void;
}) {
    const names = files.slice(0, 4).map(file => file.name).join(', ');
    return <article className="skill-row">
      <span className="skill-symbol"><Icon name={icon} size={icon === 'refresh' ? 20 : 22}/></span>
      <div className="skill-copy">
        <p><strong>{when(at)}</strong></p>
        <p className="small muted">{fileCount(files.length)} · {names}{files.length > 4 ? '…' : ''}{incomplete ? <> · <span className="restore-turn__partial">{tr('Incomplete')}</span></> : null}</p>
      </div>
      <div className="skill-row-actions"><Btn size="sm" disabled={disabled} onClick={onAction}>{action}</Btn></div>
    </article>;
}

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
    const [undoLimit, setUndoLimit] = useState<number | null>(null);
    const [undoFileLimit, setUndoFileLimit] = useState<number | null>(null);
    const [preview, setPreview] = useState<RestoreTarget | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [partialUndo, setPartialUndo] = useState<string | null>(null);
    const [partialFiles, setPartialFiles] = useState<string[]>([]);
    const [diffTurn, setDiffTurn] = useState<{ checkpointIds: string[]; title: string } | null>(null);

    const load = (quiet = false) => {
        if (!quiet)
            setError('');
        return api.get<{ checkpoints: RestorePoint[]; undo?: RestorePoint | null; retention?: { points?: number; prunedAt?: string | null }; undoLimit?: number; undoFileLimit?: number }>(`/api/checkpoints?chatId=${encodeURIComponent(chatId)}`)
            .then(r => {
                setItems(r.checkpoints);
                setUndoCopy(r.undo ?? null);
                setRetention(Number(r.retention?.points) || null);
                setPrunedAt(typeof r.retention?.prunedAt === 'string' ? r.retention.prunedAt : null);
                setUndoLimit(Number(r.undoLimit) || null);
                setUndoFileLimit(Number(r.undoFileLimit) || null);
            }, e => {
                if (!quiet)
                    setError(e instanceof Error ? e.message : String(e));
            });
    };

    /* Reset before the first paint on open: a reopened dialog must not show
       the copy from its last visit while the fresh list is still loading. */
    useLayoutEffect(() => {
        if (!open || !chatId)
            return;
        setItems(null);
        setUndoCopy(null);
        setRetention(null);
        setPrunedAt(null);
        setUndoLimit(null);
        setUndoFileLimit(null);
        setPreview(null);
        setBusy(false);
        setError('');
        setPartialUndo(null);
        setPartialFiles([]);
        setDiffTurn(null);
        void load();
    }, [open, chatId]);

    function review(point: RestorePoint, kind: 'point' | 'undo' = 'point') {
        setError('');
        setPartialUndo(null);
        setPartialFiles([]);
        setPreview({ kind, checkpointId: point.id, at: point.at, files: point.files, incomplete: kind === 'point' ? isIncomplete(point) : undefined });
    }

    function undoTurn(group: TurnGroup) {
        const files = filesOfTurn(group);
        setError('');
        setPartialUndo(null);
        setPartialFiles([]);
        setPreview({
            kind: 'turn',
            checkpointIds: group.points.map(point => point.id),
            at: group.at,
            title: group.turn?.title || tr('Earlier changes'),
            files,
            incomplete: group.points.some(isIncomplete),
        });
    }

    async function restore() {
        if (!preview || !preview.files.some(file => file.undoable !== false))
            return;
        setBusy(true);
        setError('');
        setPartialUndo(null);
        try {
            const result = preview.kind === 'turn'
                ? await api.post<RestoreResult>('/api/checkpoints/restore-turn', { chatId, checkpointIds: preview.checkpointIds })
                : await api.post<RestoreResult>('/api/checkpoints/restore', { chatId, checkpointId: preview.checkpointId });
            pushToast('success', tr(TARGET[preview.kind].done), tr('{0} put back, {1} removed.', [result.restored, result.removed]), result.backupId
                ? { label: tr('Undo'), run: () => void undo(result.backupId!) }
                : undefined);
            setPreview(null);
            // The success notice carries Undo, and a dialog over it would take the click. Close the dialog so the person can use it.
            onClose();
            await load();
        }
        catch (e) {
            const body = e instanceof ApiError && e.body && typeof e.body === 'object'
                ? e.body as { backupId?: unknown; files?: unknown }
                : null;
            setPartialUndo(typeof body?.backupId === 'string' ? body.backupId : null);
            setPartialFiles(Array.isArray(body?.files) ? body.files.filter((file): file is string => typeof file === 'string') : []);
            setError(e instanceof Error ? e.message : String(e));
            // A failed turn can have changed some files. Go back to the list and reload, so the copy made before the
            // restore appears as an Undo card even when the error notice is missed.
            setPreview(null);
            void load(true);
        }
        finally {
            setBusy(false);
        }
    }

    /** Put back the copy made before a restore, or before a failed restore. The server then removes the copy. */
    async function undo(backupId: string) {
        setBusy(true);
        setError('');
        setPartialUndo(null);
        try {
            const result = await api.post<RestoreResult>('/api/checkpoints/restore', { chatId, checkpointId: backupId });
            pushToast('success', tr('Restore undone'), tr('{0} put back, {1} removed.', [result.restored, result.removed]));
            setPreview(null);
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
            setBusy(false);
        }
    }

    const close = () => {
        if (busy)
            return;
        if (preview) {
            setPreview(null);
            setError('');
            setPartialUndo(null);
            setPartialFiles([]);
            void load();
            return;
        }
        onClose();
    };

    const canRestore = !!preview && preview.files.some(file => file.undoable !== false);
    const groups = items ? groupsOf(items, prunedAt) : [];
    const target = preview ? TARGET[preview.kind] : TARGET.point;
    const limitNote = undoLimit && undoFileLimit
        ? tr('An undo copy can use up to {0}. A single file over {1} is not copied.', [sizeText(undoLimit), sizeText(undoFileLimit)])
        : '';

    return <>
    <Dialog
      open={open}
      title={tr(preview ? target.title : 'Restore files')}
      onClose={close}
      actions={preview
        ? <><Btn disabled={busy} onClick={close}>{tr('Back')}</Btn><Btn variant="primary" disabled={busy || !canRestore} onClick={() => void restore()}>{tr(busy ? 'Restoring…' : target.action)}</Btn></>
        : <Btn onClick={onClose}>{tr('Close')}</Btn>}
    >
      {tr(error ? <ErrorNotice message={error}
        action={tr(partialUndo ? 'Undo changed files' : 'Retry')}
        onRetry={partialUndo ? () => void undo(partialUndo) : () => preview ? void restore() : void load()}
      >
        {partialFiles.length ? <div className="restore-partial-files">
          <p className="small"><strong>{tr('Files changed before the failure')}</strong></p>
          <ul className="small">{partialFiles.map(file => <li key={file} className="mono">{file}</li>)}</ul>
        </div> : null}
      </ErrorNotice> : null)}
      {!preview ? <>
        <p className="small muted">{tr('The assistant copies a file before it changes it. Choose a point to put the files back.')}</p>
        {limitNote ? <p className="small muted restore-limit">{limitNote}</p> : null}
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
              <div className="stack"><RestoreRow at={undoCopy.at} files={undoCopy.files} icon="refresh" action={tr('Undo')} disabled={busy} onAction={() => review(undoCopy, 'undo')}/><NotCopied files={undoCopy.files}/></div>
            </section> : null}
            {groups.map(group => <section className="restore-turn" key={group.key}>
            <div className="restore-turn__head">
              <div className="restore-turn__copy">
                <p className="restore-turn__title" title={group.turn?.title}>{group.turn?.title || tr('Earlier changes')}</p>
                <p className="small muted">{when(group.at)} · {group.points.length === 1 ? tr('1 restore point') : tr('{0} restore points', [group.points.length])}{group.incomplete ? <> · <span className="restore-turn__partial">{tr('Incomplete turn')}</span></> : null}</p>
              </div>
              {group.turn && !group.incomplete ? <div className="row">
                <Btn size="sm" disabled={busy} onClick={() => { setError(''); setDiffTurn({ checkpointIds: group.points.map(point => point.id), title: group.turn?.title || tr('Earlier changes') }); }}>{tr('Review changes')}</Btn>
                <Btn size="sm" disabled={busy} onClick={() => undoTurn(group)}>{tr('Undo turn')}</Btn>
              </div> : null}
            </div>
            {group.incomplete ? <p className="small muted restore-turn__note">{tr('Some restore points from this turn were deleted. Undo the remaining points one by one.')}</p> : null}
            <div className="stack">{group.points.map(point => <div className="restore-point" key={point.id}>
              <RestoreRow at={point.at} files={point.files} icon="clock" action={tr('Review')} disabled={busy} incomplete={isIncomplete(point)} onAction={() => review(point)}/>
              <MissingFiles files={point.files}/>
            </div>)}</div>
          </section>)}
          </div>
          {retention ? <p className="small muted restore-retention">{tr('Nostroma keeps up to {0} restore points. A turn with deleted points is marked incomplete.', [retention])}</p> : null}
        </> : null}
      </> : <>
        <p className="small muted"><strong>{preview.kind === 'turn' ? preview.title || tr('Earlier changes') : when(preview.at)}</strong>{preview.kind === 'turn' ? ` · ${when(preview.at)}` : null} · {fileCount(preview.files.length)}{preview.incomplete ? <> · <span className="restore-turn__partial">{tr('Incomplete')}</span></> : null}</p>
        <p className="small muted">{tr(target.note)}</p>
        {limitNote ? <p className="small muted restore-limit">{limitNote}</p> : null}
        {preview.kind === 'undo' ? <NotCopied files={preview.files}/> : <MissingFiles files={preview.files}/>}
        <div className="restore-list">{preview.files.map(file => {
          const undoable = file.undoable !== false;
          return <div className={`restore-file${file.existed ? '' : ' restore-file--remove'}`} key={file.path}>
            <span className="restore-file__mark" aria-hidden="true">{undoable ? <Icon name="check" size={14}/> : null}</span>
            <span className="restore-file__copy">
              <span className="restore-file__name">{file.name}</span>
              <span className="restore-file__path" title={file.path}>{file.path}</span>
            </span>
            <span className="restore-file__action">{tr(!undoable ? 'Cannot undo' : file.existed ? 'Will put back' : 'Will remove')}</span>
          </div>;
        })}</div>
      </>}
    </Dialog>
    <TurnDiffDialog
      open={!!diffTurn}
      chatId={chatId}
      checkpointIds={diffTurn?.checkpointIds ?? []}
      title={diffTurn?.title ?? ''}
      onClose={() => setDiffTurn(null)}
      onApplied={() => { setDiffTurn(null); onClose(); }}
    />
    </>;
}
