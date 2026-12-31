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
    lines: HunkLine[];
}

interface HelperFile {
    rel: string;
    path: string;
    name: string;
    status: 'changed' | 'added' | 'removed';
    hunks: Hunk[];
    reason?: string;
}

interface HelperWorktree {
    helperId: string;
    name: string;
    branch: string;
    path: string;
    missing?: boolean;
    hasChanges: boolean;
    files: HelperFile[];
}

interface HelperDiffs {
    worktrees: HelperWorktree[];
}

interface ApplyResult {
    restored: number;
    removed: number;
    backupId?: string | null;
    worktreeRemoved?: boolean;
}

interface RemoveResult {
    ok: boolean;
    needsConfirm?: boolean;
    removed?: boolean;
    branchKept?: boolean;
}

interface RestoreResult {
    restored: number;
    removed: number;
}

const STATUS = { changed: 'Edited', added: 'New file', removed: 'Removed file' } as const;

/**
 * Helper worktrees (step 5): one card per helper with its diff against the base commit. The person keeps the
 * chosen helper's changes (one undo copy first, Undo in the notice) or removes a worktree; a worktree with
 * unmerged work asks before it is removed.
 */
export function HelperDiffDialog({ open, chatId, onClose }: { open: boolean; chatId: string; onClose: () => void }) {
    const [data, setData] = useState<HelperDiffs | null>(null);
    const [busy, setBusy] = useState('');
    const [error, setError] = useState('');
    const [confirmId, setConfirmId] = useState('');

    const fetchDiffs = () => api.get<HelperDiffs>(`/api/checkpoints/helper-diffs?chatId=${encodeURIComponent(chatId)}`);

    const load = () => {
        setError('');
        setData(null);
        return fetchDiffs().then(result => setData(result), e => setError(e instanceof Error ? e.message : String(e)));
    };

    /* Reset before the first paint on open: a reopened dialog must not show the last visit's helpers. */
    useLayoutEffect(() => {
        if (!open || !chatId)
            return;
        setData(null);
        setBusy('');
        setError('');
        setConfirmId('');
        void load();
    }, [open, chatId]);

    async function undo(backupId: string) {
        try {
            const result = await api.post<RestoreResult>('/api/checkpoints/restore', { chatId, checkpointId: backupId });
            pushToast('success', tr('Restore undone'), tr('{0} put back, {1} removed.', [result.restored, result.removed]));
        }
        catch (e) {
            pushToast('error', tr('Could not undo the restore'), e instanceof Error ? e.message : String(e));
        }
    }

    async function keep(worktree: HelperWorktree) {
        if (busy)
            return;
        setBusy(worktree.helperId);
        setError('');
        try {
            const result = await api.post<ApplyResult>('/api/checkpoints/apply-helper-diff', { chatId, helperId: worktree.helperId });
            const backupId = result.backupId;
            const keptNote = result.worktreeRemoved === false ? ` ${tr('This helper has commits of its own, so its worktree and branch stay.')}` : '';
            let toastId = '';
            toastId = pushToast('success', tr('Changes applied'), tr('{0} put back, {1} removed.', [result.restored, result.removed]) + keptNote, backupId
                ? { label: tr('Undo'), run: () => { dismissToast(toastId); void undo(backupId); } }
                : undefined);
            onClose();
        }
        catch (e) {
            setError(e instanceof Error ? e.message : String(e));
        }
        finally {
            setBusy('');
        }
    }

    async function remove(worktree: HelperWorktree, force: boolean) {
        if (busy)
            return;
        setBusy(worktree.helperId);
        setError('');
        try {
            const result = await api.post<RemoveResult>('/api/checkpoints/remove-helper-worktree', { chatId, helperId: worktree.helperId, force });
            if (result.needsConfirm) {
                setConfirmId(worktree.helperId);
                return;
            }
            setConfirmId('');
            pushToast('success', tr('Worktree removed'), worktree.name);
            setData(current => current ? { worktrees: current.worktrees.filter(item => item.helperId !== worktree.helperId) } : current);
        }
        catch (e) {
            setError(e instanceof Error ? e.message : String(e));
        }
        finally {
            setBusy('');
        }
    }

    return <Dialog
      open={open}
      title={tr('Helper changes')}
      onClose={() => { if (!busy) onClose(); }}
      actions={<Btn disabled={!!busy} onClick={onClose}>{tr('Back')}</Btn>}
    >
      {tr(error ? <ErrorNotice message={error} action={tr('Retry')} onRetry={() => void load()}/> : null)}
      {!data && !error ? <p className="small muted">{tr('Loading…')}</p> : null}
      {data ? <>
        <p className="small muted">{tr('Each helper works in its own copy of the project. Compare what each one changed and keep the one you want. The files that are there now are saved first, so you can undo.')}</p>
        {data.worktrees.length === 0 ? <Empty icon="info" title={tr('Helper changes')} body={tr('No helpers work in their own worktree in this chat.')}/> : null}
        {data.worktrees.length ? <div className="turn-diff">
          {data.worktrees.map(worktree => {
            const blocked = worktree.files.some(file => !!file.reason);
            const canKeep = worktree.hasChanges && worktree.files.length > 0 && !blocked && !worktree.missing;
            return <section className="turn-diff__file" key={worktree.helperId} data-helper={worktree.helperId}>
              <div className="turn-diff__head">
                <div className="restore-file__copy">
                  <span className="turn-diff__name">{worktree.name}</span>
                  <span className="turn-diff__path mono" title={worktree.path}>{worktree.branch}</span>
                </div>
                <span className="turn-diff__status">{worktree.hasChanges ? tr(worktree.files.length === 1 ? '{0} file' : '{0} files', [worktree.files.length]) : tr('No changes from this helper')}</span>
              </div>
              {worktree.files.map(file => <div className="helper-diff__file" key={file.rel}>
                <div className="turn-diff__head">
                  <div className="restore-file__copy">
                    <span className="turn-diff__name">{file.name}</span>
                    <span className="turn-diff__path mono" title={file.path}>{file.rel}</span>
                  </div>
                  <span className="turn-diff__status">{tr(STATUS[file.status])}</span>
                </div>
                {file.reason ? <p className="small muted restore-turn__note">{tr('The helper change cannot be applied: {0}', [tr(file.reason)])}</p> : null}
                {file.hunks.map((hunk, index) => <div className="turn-diff__hunk" key={hunk.id}>
                  <div className="turn-diff__hunk-head"><span className="small muted">{tr('Block {0}', [index + 1])}</span></div>
                  <div className="turn-diff__lines">{hunk.lines.map((line, lineIndex) => <div className={`turn-diff__line turn-diff__line--${line.kind}`} key={lineIndex}>
                    <span className="turn-diff__num">{line.oldLine ?? ''}</span>
                    <span className="turn-diff__num">{line.newLine ?? ''}</span>
                    <span className="turn-diff__sign" aria-hidden="true">{line.kind === 'add' ? '+' : line.kind === 'del' ? '-' : ' '}</span>
                    <span className="turn-diff__text">{line.text}</span>
                  </div>)}</div>
                </div>)}
              </div>)}
              <div className="row helper-diff__actions">
                <Btn size="sm" variant="primary" disabled={!canKeep || !!busy} onClick={() => void keep(worktree)}>{tr('Keep this helper’s changes')}</Btn>
                {confirmId === worktree.helperId
                    ? <><Btn size="sm" variant="danger" disabled={!!busy} onClick={() => void remove(worktree, true)}>{tr('Remove anyway')}</Btn><Btn size="sm" disabled={!!busy} onClick={() => setConfirmId('')}>{tr('Cancel')}</Btn></>
                    : <Btn size="sm" disabled={!!busy} onClick={() => void remove(worktree, false)}>{tr('Remove worktree')}</Btn>}
              </div>
              {confirmId === worktree.helperId ? <p className="small muted restore-turn__note">{tr('This helper still has unmerged changes. Remove its worktree anyway? A branch with commits is kept.')}</p> : null}
            </section>;
          })}
        </div> : null}
      </> : null}
    </Dialog>;
}
