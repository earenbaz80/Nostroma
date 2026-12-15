/** The general audit: the few things that, when they are wrong, explain most
 *  trouble — the profile folder, free space, the engine, the model, the
 *  projects, the chats, git and the card. It only looks; the host does the
 *  reading and nothing is installed or changed. */
import { useEffect, useState } from 'react';
import { tr } from '../lib/i18n';
import { api } from '../lib/client';
import { go, setSettingsSection } from '../lib/store';
import { Btn, Dialog, Icon, type IconName } from './ui';

type Status = 'ok' | 'warn' | 'fail' | 'unknown';
/* `detailKey` carries the sentence as a catalog key; `detail` is the same line
   in English (a path, a version or a list are values, not sentences). */
/* `action` is what the row can offer: the host names it, the person presses it,
   and nothing happens until they do. */
type Check = { id: string; status: Status; detail: string; detailKey?: string; detailValues?: string[]; action?: 'commit' | 'engine' };

/* One uncommitted file, as `GET /api/audit/diff` answers it. */
type Change = { path: string; status: string; from?: string; binary: boolean; text: string; truncated: boolean };

const LABELS: Record<string, string> = {
  project: 'Project folder',
  'project-git': 'Project changes',
  data: 'Profile folder',
  'space-data': 'Free space for the profile',
  'space-models': 'Free space for models',
  engine: 'Engine',
  model: 'Model',
  workspaces: 'Projects',
  chats: 'Chats',
  version: 'App and host',
  git: 'git',
  gpus: 'Graphics card',
};

const ICONS: Record<Status, IconName> = { ok: 'check', warn: 'warning', fail: 'error', unknown: 'info' };

/* The letter git writes for a change, in the words a person reads beside the file. */
const CHANGE_WORDS: Record<string, string> = {
  M: 'changed', A: 'added', D: 'deleted', R: 'renamed', C: 'copied', U: 'conflict', '?': 'new',
};

/* Shown as the project row when there is no folder to look at, so an audit
   without project rows says why instead of leaving the reader guessing. */
const NO_PROJECT = 'No project: this chat has no folder of its own and no workspace is open to stand in for it.';

/* `project` is the folder of the chat the audit was opened from: its own two rows
   come first, because this is the audit of the project being worked on. */
export function GeneralAudit({ open, onClose, project }: { open: boolean; onClose: () => void; project?: string | null }) {
  const [checks, setChecks] = useState<Check[] | null>(null);
  /* The project the checks above belong to: opening the audit from another chat
     looks again instead of showing the previous project's rows. */
  const [ranFor, setRanFor] = useState<string | null>(null);
  const [at, setAt] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /* The commit the project row offers: the message is written before it runs. */
  const [commitRow, setCommitRow] = useState<string | null>(null);
  const [commitMessage, setCommitMessage] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  /* What is waiting to be saved, and which of those files the person ticked:
     the save sends exactly those, never the rest of the folder. */
  const [changes, setChanges] = useState<{ files: Change[]; truncated: boolean } | null>(null);
  const [ticked, setTicked] = useState<string[]>([]);
  const [changesBusy, setChangesBusy] = useState(false);
  const [changesError, setChangesError] = useState<string | null>(null);
  const folderName = (project ?? '').split(/[\\/]/).filter(Boolean).at(-1) ?? '';

  function run() {
    setBusy(true);
    setError(null);
    api.get<{ at: string; checks: Check[] }>(`/api/audit${project ? `?project=${encodeURIComponent(project)}` : ''}`)
      .then(result => { setChecks(result.checks); setAt(result.at); setRanFor(project ?? null); })
      .catch(e => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setBusy(false));
  }

  /* A result is worth keeping while the dialog stays closed, but a failure is not
     an answer: reopening after a run that did not come back looks again, instead of
     showing an error from a run the user already saw. */
  useEffect(() => { if (open && !busy && (error || !checks || ranFor !== (project ?? null))) run(); }, [open, project]);

  /* Asked with `fetch` and the client header, not through `api`: the host refuses a reader it cannot name, and
     `api.get` sends no name. The commit below names itself the same way. */
  async function loadChanges() {
    if (!project) return;
    setChangesBusy(true);
    setChangesError(null);
    try {
      const res = await fetch(`/api/audit/diff?project=${encodeURIComponent(project)}`, { headers: { 'x-nostroma-client': 'web' } });
      const result = await res.json().catch(() => ({})) as { error?: string; files?: Change[]; truncated?: boolean };
      if (!res.ok) throw new Error(result.error ?? `Request failed (${res.status})`);
      const files = result.files ?? [];
      setChanges({ files, truncated: result.truncated === true });
      /* Everything starts ticked, so pressing save without reading the list does what it always did. */
      setTicked(files.map(file => file.path));
    } catch (e) {
      setChangesError(e instanceof Error ? e.message : String(e));
    } finally {
      setChangesBusy(false);
    }
  }

  function openCommit(id: string) {
    setCommitRow(id);
    setSaveError(null);
    setChangesError(null);
    setChanges(null);
    setTicked([]);
    setCommitMessage(tr('Save the work in {0}', [folderName]));
    void loadChanges();
  }

  function toggle(path: string) {
    setTicked(list => list.includes(path) ? list.filter(one => one !== path) : [...list, path]);
  }

  async function saveCommit() {
    if (!project || saving || !commitMessage.trim() || !ticked.length) return;
    /* A rename is one tick and two paths: git needs the old one too, or the commit adds the new name and leaves the
       deletion behind, which reads as a file that never went away. */
    const paths = (changes?.files ?? [])
      .filter(file => ticked.includes(file.path))
      .flatMap(file => file.from ? [file.from, file.path] : [file.path]);
    setSaving(true);
    setSaveError(null);
    try {
      const res = await fetch('/api/audit/commit', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-nostroma-client': 'web' },
        body: JSON.stringify({ project, message: commitMessage.trim(), paths }),
      });
      const data = await res.json().catch(() => ({})) as { error?: string; commit?: string };
      if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
      setCommitRow(null);
      setChanges(null);
      setTicked([]);
      run();
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }

  const trouble = checks?.filter(c => c.status === 'fail').length ?? 0;
  const warnings = checks?.filter(c => c.status === 'warn').length ?? 0;
  const summary = !checks ? null
    : trouble ? tr('{0} need attention; {1} to watch.', [trouble, warnings])
      : warnings ? tr('Nothing broken; {0} to watch.', [warnings])
        : tr('Everything checked out.');

  return <Dialog open={open} title={tr('General audit')} onClose={onClose} actions={<>
    <Btn onClick={onClose}>{tr('Close')}</Btn>
    <Btn variant="primary" disabled={busy} onClick={run}>{tr(busy ? 'Checking…' : 'Check again')}</Btn>
  </>}>
    <p className="small muted">{tr(project ? 'Nostroma looks at this project, this computer and this profile. Nothing is changed and nothing is sent.' : 'Nostroma looks at this computer and this profile. Nothing is changed and nothing is sent.')}</p>
    {error ? <p className="small inline-error" role="alert">{tr("The audit could not run: {0}", [error])}</p> : null}
    {checks ? <div className="audit-list">{(project ? checks : [{ id: 'project', status: 'unknown' as Status, detail: NO_PROJECT, detailKey: NO_PROJECT }, ...checks]).map(check => <div key={check.id} className="audit-row" data-status={check.status}>
      <Icon name={ICONS[check.status]} className="audit-row__icon" size={16}/>
      <div>
        <strong>{tr(LABELS[check.id] ?? check.id)}</strong>
        <p className="small muted">{check.detailKey ? tr(check.detailKey, check.detailValues ?? []) : check.detail}</p>
        {check.action === 'engine' ? <div className="audit-row__action"><Btn size="sm" variant="ghost" onClick={() => { setSettingsSection('Engine'); onClose(); go('settings'); }}>{tr('Open Settings › Engine')}</Btn></div> : null}
        {check.action === 'commit' && commitRow !== check.id
          ? <div className="audit-row__action"><Btn size="sm" variant="ghost" onClick={() => openCommit(check.id)}>{tr('Save in a commit')}</Btn></div> : null}
        {check.action === 'commit' && commitRow === check.id
          ? <div className="audit-changes">
            {changesBusy ? <p className="small muted">{tr('Looking at the changes…')}</p> : null}
            {changesError ? <p className="small inline-error" role="alert">{tr("Couldn't read the changes")}: {changesError}</p> : null}
            {changes && !changesBusy && (changes.files.length
              ? <ul className="audit-changes__list">{changes.files.map(file => <li key={file.path}>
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
              : <p className="small muted">{tr('Nothing is waiting to be saved.')}</p>)}
            {changes?.truncated ? <p className="xs muted">{tr('Only the first 60 changed files are listed.')}</p> : null}
          </div> : null}
        {/* The message and Save follow the list: the order a person reads it in, and the button stays next to what it saves. */}
        {check.action === 'commit' && commitRow === check.id
          ? <div className="audit-row__action"><input className="st-input" aria-label={tr('Commit message')} placeholder={tr('Commit message')} value={commitMessage} disabled={saving} maxLength={400} onChange={e => setCommitMessage(e.target.value)}/><Btn size="sm" variant="primary" disabled={saving || !commitMessage.trim() || !ticked.length} onClick={() => void saveCommit()}>{tr(saving ? 'Saving…' : 'Save')}</Btn><Btn size="sm" disabled={saving} onClick={() => { setCommitRow(null); setSaveError(null); setChanges(null); setTicked([]); }}>{tr('Cancel')}</Btn></div> : null}
        {check.action === 'commit' && commitRow === check.id && saveError
          ? <p className="small inline-error" role="alert">{tr("Couldn't save a commit")}: {saveError}</p> : null}
      </div>
    </div>)}</div> : busy ? <p className="small muted">{tr('Checking…')}</p> : null}
    {summary ? <p className="audit-summary small">{summary}</p> : null}
    {at ? <p className="xs muted">{tr('Checked {0}', [new Date(at).toLocaleTimeString()])}</p> : null}
  </Dialog>;
}
