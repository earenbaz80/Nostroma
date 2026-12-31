import { useLayoutEffect, useState } from 'react';
import { tr } from '../lib/i18n';
import { api } from '../lib/client';
import { dismissToast, pushToast } from '../lib/store';
import { Btn, Dialog, Empty, ErrorNotice } from './ui';

interface HunkLine {
    kind: 'ctx' | 'add' | 'del';
    text: string;
    oldLine: number | null;
    newLine: number | null;
}

interface Hunk {
    id: string;
    oldStart: number;
    oldCount: number;
    newStart: number;
    newCount: number;
    lines: HunkLine[];
}

interface TurnFile {
    path: string;
    name: string;
    status: 'changed' | 'added' | 'removed';
    baseHash: string | null;
    currentHash: string | null;
    hunks: Hunk[];
    /** Why this file cannot be split; its hunks are empty and it offers no buttons. */
    reason?: string;
}

interface TurnDiff {
    incomplete: boolean;
    files: TurnFile[];
}

interface RestoreResult {
    restored: number;
    removed: number;
    backupId?: string | null;
}

const STATUS = { changed: 'Edited', added: 'New file', removed: 'Removed file' } as const;

/**
 * The change blocks of one turn, per file. The person keeps or rejects each block; the server rebuilds every file
 * from the earlier state plus the kept blocks and makes one undo copy first, so Undo stays in the success notice.
 */
export function TurnDiffDialog({ open, chatId, checkpointIds, title, onClose, onApplied }: {
    open: boolean;
    chatId: string;
    checkpointIds: string[];
    title: string;
    onClose: () => void;
    onApplied: () => void;
}) {
    const [data, setData] = useState<TurnDiff | null>(null);
    const [rejected, setRejected] = useState<Record<string, string[]>>({});
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const key = checkpointIds.join(',');

    const load = () => {
        setError('');
        setData(null);
        return api.get<TurnDiff>(`/api/checkpoints/turn-hunks?chatId=${encodeURIComponent(chatId)}&checkpointIds=${encodeURIComponent(key)}`)
            .then(result => {
                setData(result);
                setRejected({});
            }, e => setError(e instanceof Error ? e.message : String(e)));
    };

    /* Reset before the first paint on open: a reopened dialog must not show the last turn's blocks. */
    useLayoutEffect(() => {
        if (!open || !chatId || !key)
            return;
        setData(null);
        setRejected({});
        setBusy(false);
        setError('');
        void load();
    }, [open, chatId, key]);

    /** Keep and Reject are separate actions: clicking Keep on a kept block must not reject it. */
    function setRejectedState(path: string, hunkId: string, reject: boolean) {
        setError('');
        setRejected(current => {
            const list = current[path] ?? [];
            if (list.includes(hunkId) === reject)
                return current;
            const next = reject ? [...list, hunkId] : list.filter(id => id !== hunkId);
            const copy = { ...current };
            if (next.length)
                copy[path] = next;
            else
                delete copy[path];
            return copy;
        });
    }

    /** Put back the copy made before the apply, when the person presses Undo in the notice. */
    async function undo(backupId: string) {
        try {
            const result = await api.post<RestoreResult>('/api/checkpoints/restore', { chatId, checkpointId: backupId });
            pushToast('success', tr('Restore undone'), tr('{0} put back, {1} removed.', [result.restored, result.removed]));
        }
        catch (e) {
            pushToast('error', tr('Could not undo the restore'), e instanceof Error ? e.message : String(e));
        }
    }

    const splittable = data?.files.filter(file => !file.reason && file.hunks.length) ?? [];
    const totalHunks = splittable.reduce((sum, file) => sum + file.hunks.length, 0);
    const rejectedCount = splittable.reduce((sum, file) => sum + file.hunks.filter(hunk => (rejected[file.path] ?? []).includes(hunk.id)).length, 0);
    const keptCount = totalHunks - rejectedCount;
    const canApply = !!data && !data.incomplete && !busy && !error && totalHunks > 0 && rejectedCount > 0;

    async function apply() {
        if (!data || busy || !canApply)
            return;
        setBusy(true);
        setError('');
        try {
            const files = splittable.map(file => ({
                path: file.path,
                baseHash: file.baseHash,
                currentHash: file.currentHash,
                accepted: file.hunks.filter(hunk => !(rejected[file.path] ?? []).includes(hunk.id)).map(hunk => hunk.id),
            }));
            const result = await api.post<RestoreResult>('/api/checkpoints/apply-hunks', { chatId, checkpointIds, files });
            const backupId = result.backupId;
            let toastId = '';
            toastId = pushToast('success', tr('Changes applied'), tr('{0} put back, {1} removed.', [result.restored, result.removed]), backupId
                ? { label: tr('Undo'), run: () => { dismissToast(toastId); void undo(backupId); } }
                : undefined);
            onApplied();
        }
        catch (e) {
            setError(e instanceof Error ? e.message : String(e));
        }
        finally {
            setBusy(false);
        }
    }

    return <Dialog
      open={open}
      title={tr('Review changes')}
      onClose={() => { if (!busy) onClose(); }}
      actions={data && !data.incomplete && totalHunks > 0 && !error
        ? <><Btn disabled={busy} onClick={onClose}>{tr('Back')}</Btn><Btn variant="primary" disabled={!canApply} onClick={() => void apply()}>{tr('Apply changes')}</Btn></>
        : <Btn disabled={busy} onClick={onClose}>{tr('Close')}</Btn>}
    >
      {tr(error ? <ErrorNotice message={error} action={tr('Retry')} onRetry={() => void load()}/> : null)}
      {!data && !error ? <p className="small muted">{tr('Loading…')}</p> : null}
      {data ? <>
        <p className="small muted"><strong>{title || tr('Earlier changes')}</strong></p>
        <p className="small muted">{tr('Keep the changes you want. The files that are there now are saved first, so you can undo.')}</p>
        {data.incomplete ? <p className="small muted restore-turn__note">
          <span className="restore-turn__partial">{tr('Incomplete')}</span> · {tr('This turn is incomplete, so its changes cannot be split. Use Restore files.')}
        </p> : null}
        {data.files.length === 0 ? <Empty icon="info" title={tr('No changes to review')} body={tr('The assistant made no changes in this turn that can be split line by line.')}/> : null}
        {data.files.length ? <div className="turn-diff">
          {data.files.map(file => <section className="turn-diff__file" key={file.path}>
            <div className="turn-diff__head">
              <div className="restore-file__copy">
                <span className="turn-diff__name">{file.name}</span>
                <span className="turn-diff__path mono" title={file.path}>{file.path}</span>
              </div>
              <span className="turn-diff__status">{tr(STATUS[file.status])}</span>
            </div>
            {file.reason ? <p className="small muted restore-turn__note">{tr('This file cannot be split: {0}', [tr(file.reason)])}</p> : null}
            {file.hunks.map((hunk, index) => {
                const rejecting = (rejected[file.path] ?? []).includes(hunk.id);
                return <div className="turn-diff__hunk" key={hunk.id} data-rejected={rejecting || undefined}>
                  <div className="turn-diff__hunk-head">
                    <span className="small muted">{tr('Block {0}', [index + 1])}</span>
                    <span className="row">
                      <Btn size="sm" variant={rejecting ? 'secondary' : 'primary'} active={!rejecting} disabled={busy}
                        aria-pressed={!rejecting} onClick={() => setRejectedState(file.path, hunk.id, false)}>{tr('Keep')}</Btn>
                      <Btn size="sm" variant={rejecting ? 'danger' : 'secondary'} active={rejecting} disabled={busy}
                        aria-pressed={rejecting} onClick={() => setRejectedState(file.path, hunk.id, true)}>{tr('Reject')}</Btn>
                    </span>
                  </div>
                  <div className="turn-diff__lines">{hunk.lines.map((line, lineIndex) => <div className={`turn-diff__line turn-diff__line--${line.kind}`} key={lineIndex}>
                    <span className="turn-diff__num">{line.oldLine ?? ''}</span>
                    <span className="turn-diff__num">{line.newLine ?? ''}</span>
                    <span className="turn-diff__sign" aria-hidden="true">{line.kind === 'add' ? '+' : line.kind === 'del' ? '-' : ' '}</span>
                    <span className="turn-diff__text">{line.text}</span>
                  </div>)}</div>
                </div>;
            })}
          </section>)}
        </div> : null}
        {totalHunks > 0 ? <p className="small muted">{tr('{0} of {1} blocks kept', [keptCount, totalHunks])}</p> : null}
      </> : null}
    </Dialog>;
}
