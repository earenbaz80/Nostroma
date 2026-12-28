/** The current project's actions: a general audit run by the assistant, a commit of pending changes,
 *  and a push of the current branch to origin. Everything here belongs to the project the chat is in:
 *  nothing looks at other projects, and nothing runs until the person presses its button. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { tr } from '../lib/i18n';
import { Btn, Dialog, Icon } from './ui';

export type ProjectActionsProject = { path: string; name: string; exists?: boolean };

/* One uncommitted file, as `GET /api/audit/diff` answers it. */
type Change = { path: string; status: string; from?: string; binary: boolean; text: string; truncated: boolean };

/* The current project's Git state, as `GET /api/audit/git` answers it. */
type GitState = {
  repo: boolean;
  ownFolder?: boolean;
  top?: string;
  branch?: string | null;
  remote?: string | null;
  changed?: number;
  upstream?: string | null;
  ahead?: number | null;
  behind?: number | null;
  hasCommits?: boolean;
};

/* The letter git writes for a change, in the words a person reads beside the file. */
const CHANGE_WORDS: Record<string, string> = {
  M: 'changed', A: 'added', D: 'deleted', R: 'renamed', C: 'copied', U: 'conflict', '?': 'new',
};

async function readAnswer<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({})) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
  return data;
}

export function ProjectActions({ open, onClose, project, onAudit }: {
  open: boolean;
  onClose: () => void;
  project: ProjectActionsProject | null;
  onAudit: () => void;
}) {
  const [git, setGit] = useState<GitState | null>(null);
  const [busy, setBusy] = useState(false);
  const [gitError, setGitError] = useState<string | null>(null);
  const [changes, setChanges] = useState<{ files: Change[]; truncated: boolean } | null>(null);
  const [changesBusy, setChangesBusy] = useState(false);
  const [changesError, setChangesError] = useState<string | null>(null);
  const [ticked, setTicked] = useState<string[]>([]);
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedCommit, setSavedCommit] = useState('');
  const [pushArmed, setPushArmed] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushError, setPushError] = useState<string | null>(null);
  const [pushed, setPushed] = useState<{ branch: string; remote: string } | null>(null);
  const generation = useRef(0);
  const projectName = project?.name ?? '';

  const refresh = useCallback(async () => {
    const path = project?.path;
    if (!path) return;
    const gen = ++generation.current;
    setBusy(true);
    setGitError(null);
    setChangesError(null);
    try {
      const res = await fetch(`/api/audit/git?project=${encodeURIComponent(path)}`, { headers: { 'x-nostroma-client': 'web' } });
      const data = await readAnswer<GitState>(res);
      if (gen !== generation.current) return;
      setGit(data);
      if (data.repo && data.ownFolder !== false && (data.changed ?? 0) > 0) {
        setChangesBusy(true);
        try {
          const diffRes = await fetch(`/api/audit/diff?project=${encodeURIComponent(path)}`, { headers: { 'x-nostroma-client': 'web' } });
          const diff = await readAnswer<{ files?: Change[]; truncated?: boolean }>(diffRes);
          if (gen !== generation.current) return;
          const files = diff.files ?? [];
          setChanges({ files, truncated: diff.truncated === true });
          setTicked(files.map(file => file.path));
        } catch (e) {
          if (gen === generation.current) {
            setChanges(null);
            setChangesError(e instanceof Error ? e.message : String(e));
          }
        } finally {
          if (gen === generation.current) setChangesBusy(false);
        }
      } else {
        setChanges({ files: [], truncated: false });
        setTicked([]);
      }
    } catch (e) {
      if (gen !== generation.current) return;
      setGit(null);
      setGitError(e instanceof Error ? e.message : String(e));
    } finally {
      if (gen === generation.current) setBusy(false);
    }
  }, [project?.path]);

  /* Opening the dialog starts again from the current project: nothing from the previous project,
     and nothing from an earlier commit or push, stays on screen. */
  useEffect(() => {
    generation.current += 1;
    setGit(null);
    setGitError(null);
    setChanges(null);
    setChangesError(null);
    setChangesBusy(false);
    setTicked([]);
    setMessage(projectName ? tr('Save the work in {0}', [projectName]) : '');
    setSaving(false);
    setSaveError(null);
    setSavedCommit('');
    setPushArmed(false);
    setPushBusy(false);
    setPushError(null);
    setPushed(null);
    if (open && project?.path) void refresh();
    return () => { generation.current += 1; };
  }, [open, project?.path, projectName, refresh]);

  function toggle(path: string) {
    setTicked(list => list.includes(path) ? list.filter(one => one !== path) : [...list, path]);
  }

  async function saveCommit() {
    const path = project?.path;
    if (!path || saving || !message.trim() || !ticked.length) return;
    /* A rename is one tick and two paths: git needs the old one too, or the commit adds the new name
       and leaves the deletion behind. */
    const paths = (changes?.files ?? [])
      .filter(file => ticked.includes(file.path))
      .flatMap(file => file.from ? [file.from, file.path] : [file.path]);
    setSaving(true);
    setSaveError(null);
    setSavedCommit('');
    try {
      const res = await fetch('/api/audit/commit', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-nostroma-client': 'web' },
        body: JSON.stringify({ project: path, message: message.trim(), paths }),
      });
      const data = await readAnswer<{ commit?: string }>(res);
      setSavedCommit(data.commit ?? '—');
      setMessage(tr('Save the work in {0}', [project?.name ?? '']));
      setPushArmed(false);
      setPushed(null);
      void refresh();
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }

  async function pushChanges() {
    const path = project?.path;
    if (!path || pushBusy) return;
    setPushBusy(true);
    setPushError(null);
    setPushed(null);
    try {
      const res = await fetch('/api/audit/push', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-nostroma-client': 'web' },
        body: JSON.stringify({ project: path }),
      });
      const data = await readAnswer<{ branch?: string; remote?: string }>(res);
      setPushed({ branch: data.branch ?? git?.branch ?? '', remote: data.remote ?? git?.remote ?? '' });
      setPushArmed(false);
      void refresh();
    } catch (e) {
      setPushError(e instanceof Error ? e.message : String(e));
    } finally {
      setPushBusy(false);
    }
  }

  const repoReady = !!git && git.repo && git.ownFolder !== false;
  const nothingToPush = !!git?.upstream && (git?.ahead ?? 0) === 0;
  const partOfRepo = git && git.repo && git.ownFolder === false;
  const noRepo = git && !git.repo;

  return <Dialog open={open} title={tr('Project actions')} onClose={onClose} actions={<>
    <Btn onClick={onClose}>{tr('Close')}</Btn>
    <Btn disabled={!project || busy} onClick={() => void refresh()}>{tr(busy ? 'Checking…' : 'Check again')}</Btn>
  </>}>
    <div className="project-actions">
      {!project ? <p className="small muted">{tr('This chat has no project folder open. Set a project folder to see its actions.')}</p> : <>
        <div className="project-actions__project">
          <Icon name="folder" size={16}/>
          <div>
            <strong>{project.exists === false ? tr('{0} · not found', [project.name]) : project.name}</strong>
            <p className="xs muted" title={project.path}>{project.path}</p>
          </div>
        </div>
        {gitError ? <p className="small inline-error" role="alert">{tr("Couldn't read the project's Git status.")}: {gitError}</p> : null}
        {repoReady ? <p className="project-actions__meta small muted">
          {git?.branch ? <span>{tr('Branch {0}', [git.branch])}</span> : null}
          {git?.remote ? <span>{tr('Origin: {0}', [git.remote])}</span> : null}
        </p> : null}

        <section className="project-actions__card" aria-labelledby="project-actions-audit">
          <div className="project-actions__head">
            <Icon name="shield" size={18}/>
            <h3 className="h4" id="project-actions-audit">{tr('General audit')}</h3>
          </div>
          <ul className="project-actions__list">
            <li>{tr('Reviews the project structure and configuration.')}</li>
            <li>{tr('Runs the project tests, type checks, linter and build.')}</li>
            <li>{tr('Fixes real errors without breaking existing behavior or unrelated work.')}</li>
            <li>{tr('Runs the checks again and reports what it found, what it changed and what still needs attention.')}</li>
            <li>{tr('Runs as a normal request in this chat. It does not make a commit or push.')}</li>
          </ul>
          <div className="project-actions__actions">
            <Btn variant="primary" icon="shield" disabled={project.exists === false} onClick={() => { onClose(); onAudit(); }}>{tr('Start audit')}</Btn>
          </div>
        </section>

        <section className="project-actions__card" aria-labelledby="project-actions-commit">
          <div className="project-actions__head">
            <Icon name="check" size={18}/>
            <h3 className="h4" id="project-actions-commit">{tr('Save changes')}</h3>
          </div>
          <p className="small muted">{tr('Save pending changes in a commit. Nothing is uploaded.')}</p>
          {repoReady ? <>
            {changesBusy ? <p className="small muted" role="status">{tr('Looking at the changes…')}</p> : null}
            {changesError ? <p className="small inline-error" role="alert">{tr("Couldn't read the changes")}: {changesError}</p> : null}
            {!changesBusy && !changesError && changes && (changes.files.length
              ? <>
                <p className="small">{tr('{0} files changed in this project and not saved in a commit.', [changes.files.length])}</p>
                <div className="audit-changes">
                  <ul className="audit-changes__list">{changes.files.map(file => <li key={file.path}>
                    <label className="audit-changes__pick">
                      <input type="checkbox" checked={ticked.includes(file.path)} disabled={saving} onChange={() => toggle(file.path)} aria-label={tr('Save {0}', [file.path])}/>
                      <span className="audit-changes__path">{file.from ? `${file.from} → ${file.path}` : file.path}</span>
                      <span className="xs muted">{tr(CHANGE_WORDS[file.status[0]] ?? 'changed')}</span>
                    </label>
                    <details className="audit-changes__diff">
                      <summary className="small">{tr(file.binary ? 'Binary file: its contents are not shown.' : 'Show the change')}</summary>
                      {file.binary ? null : <pre className="audit-changes__text">{file.text}</pre>}
                      {file.truncated ? <p className="xs muted">{tr('This change is longer than the panel shows.')}</p> : null}
                    </details>
                  </li>)}</ul>
                </div>
                {changes.truncated ? <p className="xs muted">{tr('Only the first 60 changed files are listed.')}</p> : null}
                <label className="input-field" htmlFor="project-actions-message">
                  <span>{tr('Commit message')}</span>
                  <input className="ns-input" id="project-actions-message" placeholder={tr('Commit message')} value={message} disabled={saving} maxLength={400} onChange={e => setMessage(e.target.value)}/>
                </label>
                <div className="project-actions__actions">
                  <Btn variant="primary" disabled={saving || !message.trim() || !ticked.length} onClick={() => void saveCommit()}>{tr(saving ? 'Saving…' : 'Save in a commit')}</Btn>
                </div>
              </>
              : <p className="small muted">{tr('Nothing is waiting to be saved.')}</p>)}
          </> : null}
          {partOfRepo ? <p className="small muted">{tr('This folder is part of the repository at {0}. Open that folder to save or push changes.', [git?.top ?? ''])}</p> : null}
          {noRepo ? <p className="small muted">{tr('This project is not a Git repository yet. Connect it with Git first.')}</p> : null}
          {!git && busy && !gitError ? <p className="small muted" role="status">{tr('Checking…')}</p> : null}
          {savedCommit ? <p className="small project-actions__done" role="status">{tr('Saved in commit {0}.', [savedCommit])}</p> : null}
          {saveError ? <p className="small inline-error" role="alert">{tr("Couldn't save a commit")}: {saveError}</p> : null}
        </section>

        <section className="project-actions__card" aria-labelledby="project-actions-push">
          <div className="project-actions__head">
            <Icon name="bolt" size={18}/>
            <h3 className="h4" id="project-actions-push">{tr('Push changes')}</h3>
          </div>
          <p className="small muted">{tr('Send saved commits to the remote repository.')}</p>
          {repoReady ? (
            !git.remote ? <p className="small muted">{tr('This project has no origin remote yet. Connect it with Git first.')}</p>
              : !git.branch ? <p className="small muted">{tr('This project has no active branch to push.')}</p>
                : !git.hasCommits ? <p className="small muted">{tr('This project has no commits yet. Save a commit before pushing changes.')}</p>
                  : <>
                    <p className="small">{tr('Branch {0} → {1}', [git.branch, git.upstream ?? git.remote ?? ''])}</p>
                    {git.upstream
                      ? (nothingToPush
                        ? <p className="small muted">{tr('No commits are waiting to be pushed.')}</p>
                        : <p className="small">{git.ahead === 1 ? tr('1 commit to push.') : tr('{0} commits to push.', [Math.max(0, git.ahead ?? 0)])}</p>)
                      : <p className="small muted">{tr('The first push creates the branch on origin and starts tracking it.')}</p>}
                    {pushArmed ? <div className="project-actions__confirm" role="group" aria-label={tr('Confirm push')}>
                      <p className="small">{tr('Send the commits of {0} to {1}? This changes the remote repository.', [git.branch, git.upstream ?? git.remote ?? ''])}</p>
                      <div className="project-actions__actions">
                        <Btn variant="primary" icon="bolt" disabled={pushBusy} onClick={() => void pushChanges()}>{tr(pushBusy ? 'Pushing…' : 'Confirm push')}</Btn>
                        <Btn disabled={pushBusy} onClick={() => setPushArmed(false)}>{tr('Cancel')}</Btn>
                      </div>
                    </div> : <div className="project-actions__actions">
                      <Btn variant="primary" icon="bolt" disabled={pushBusy || nothingToPush} onClick={() => { setPushArmed(true); setPushError(null); setPushed(null); }}>{tr('Push changes')}</Btn>
                    </div>}
                  </>
          ) : partOfRepo ? <p className="small muted">{tr('This folder is part of the repository at {0}. Open that folder to save or push changes.', [git?.top ?? ''])}</p>
            : noRepo ? <p className="small muted">{tr('Pushing needs a Git repository in this project.')}</p>
              : !git && busy && !gitError ? <p className="small muted" role="status">{tr('Checking…')}</p> : null}
          {pushError ? <p className="small inline-error" role="alert">{tr("Couldn't push the changes")}: {pushError}</p> : null}
          {pushed ? <p className="small project-actions__done" role="status">{tr('Pushed {0} to {1}.', [pushed.branch, pushed.remote])}</p> : null}
        </section>
      </>}
    </div>
  </Dialog>;
}
