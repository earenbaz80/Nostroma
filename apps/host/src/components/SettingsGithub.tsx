import { useEffect, useState } from 'react';
import { tr } from '../lib/i18n';
import { api } from '../lib/client';
import { addGithubWorkspace, replaceWorkspace, useStore } from '../lib/store';
import { openExternal } from '../lib/open-external';
import { Btn, Field, Select } from './ui';
import type { Workspace } from '../lib/types';

interface GithubState {
  connected: boolean;
  login: string;
}

interface GithubRepo {
  fullName: string;
  name: string;
  owner: string;
  private: boolean;
  defaultBranch: string;
  url: string;
}

const slug = (text: string) => text
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 100);

/** The GitHub access the app has: one personal token, checked against github.com when it is saved. */
export function SettingsGithub() {
  const [state, setState] = useState<GithubState>({ connected: false, login: '' });
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState('');
  const [problem, setProblem] = useState('');
  const [notice, setNotice] = useState('');
  const [repos, setRepos] = useState<GithubRepo[]>([]);
  const [reposReady, setReposReady] = useState(false);
  const [projectId, setProjectId] = useState('');
  const [linkProjectId, setLinkProjectId] = useState('');
  const [repoName, setRepoName] = useState('');
  const [isPrivate, setIsPrivate] = useState(true);
  const [linkRepo, setLinkRepo] = useState('');
  const workspaces = useStore(s => s.workspaces);

  useEffect(() => {
    api.get<GithubState>('/api/github').then(setState).catch(() => {});
  }, []);

  async function refreshRepos() {
    setReposReady(false);
    try {
      const answer = await api.get<{ repos: GithubRepo[] }>('/api/github/repos');
      setRepos(answer.repos);
      setLinkRepo(current => current || answer.repos[0]?.fullName || '');
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    } finally {
      setReposReady(true);
    }
  }

  useEffect(() => {
    if (state.connected) void refreshRepos();
    else { setRepos([]); setReposReady(false); }
  }, [state.connected]);

  useEffect(() => {
    if (!projectId && workspaces[0]) setProjectId(workspaces[0].id);
    if (!linkProjectId && workspaces[0]) setLinkProjectId(workspaces[0].id);
  }, [workspaces, projectId, linkProjectId]);

  useEffect(() => {
    const ws = workspaces.find(w => w.id === projectId);
    if (ws) setRepoName(slug(ws.name));
  }, [projectId]);

  async function save() {
    setBusy('save'); setProblem(''); setNotice('');
    try {
      setState(await api.post<GithubState>('/api/github', { token: token.trim() }));
      setToken('');
      setNotice(tr('Token saved'));
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy('');
    }
  }

  async function remove() {
    setBusy('remove'); setProblem(''); setNotice('');
    try {
      setState(await api.del<GithubState>('/api/github'));
      setNotice(tr('Token removed'));
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy('');
    }
  }

  async function clone(fullName: string) {
    setBusy(`clone:${fullName}`); setProblem(''); setNotice('');
    try {
      const ws = await addGithubWorkspace(fullName);
      if (ws) setNotice(`${tr('Repository')}: ${ws.repo ?? ws.name}`);
    } finally {
      setBusy('');
    }
  }

  async function createRepository() {
    const ws = workspaces.find(w => w.id === projectId);
    if (!ws) { setProblem(tr('Choose a folder first.')); return; }
    setBusy('create'); setProblem(''); setNotice('');
    try {
      const answer = await api.post<{ workspace: Workspace }>('/api/github/projects', {
        workspaceId: ws.id, mode: 'create', name: repoName.trim(), private: isPrivate,
      });
      replaceWorkspace(answer.workspace);
      setNotice(tr('Repository created and the project pushed.'));
      await refreshRepos();
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy('');
    }
  }

  async function linkRepository() {
    const ws = workspaces.find(w => w.id === linkProjectId);
    if (!ws) { setProblem(tr('Choose a folder first.')); return; }
    if (!linkRepo) { setProblem(tr('No repositories found.')); return; }
    setBusy('link'); setProblem(''); setNotice('');
    try {
      const answer = await api.post<{ workspace: Workspace }>('/api/github/projects', {
        workspaceId: ws.id, mode: 'link', repo: linkRepo,
      });
      replaceWorkspace(answer.workspace);
      setNotice(tr('The project is linked.'));
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy('');
    }
  }

  return <section className="settings-section" data-github-settings>
    <h2 className="h3" style={{ marginBottom: 14 }}>{tr('GitHub')}</h2>
    <div className="st-card st-card--flush">
      <Field label={tr('Personal access token')} hint={tr('A token with repo access lets Nostroma clone private repositories. It stays on this computer and is only sent to github.com.')}>
        <div className="stack">
          <input className="st-input" type="password" autoComplete="off" data-github-token aria-label={tr('Personal access token')} value={token} placeholder={state.connected ? '••••••••' : 'ghp_…'} onChange={e => setToken(e.target.value)}/>
          <div className="row">
            <Btn variant="primary" disabled={!!busy || !token.trim()} onClick={() => void save()}>{tr('Save token')}</Btn>
            {state.connected ? <Btn disabled={!!busy} onClick={() => void remove()}>{tr('Remove token')}</Btn> : null}
            <button type="button" className="workbench__link" onClick={() => void openExternal('https://github.com/settings/tokens/new?scopes=repo&description=Nostroma')}>github.com/settings/tokens</button>
          </div>
        </div>
      </Field>
      <p className="small muted" role="status" data-github-status>{state.connected ? tr('Connected as {0}.', [state.login || 'GitHub']) : tr('No token saved. Public repositories clone without one.')}</p>
      {notice ? <p className="small" role="status">{notice}</p> : null}
      {problem ? <p className="small inline-error" role="alert">{problem}</p> : null}
    </div>

    {state.connected ? <>
      <div className="st-card" style={{ marginTop: 14 }}>
        <h3 className="h3" style={{ marginBottom: 10 }}>{tr('Your repositories')}</h3>
        {!reposReady ? <p className="small muted">…</p> : null}
        {reposReady && !repos.length ? <p className="small muted">{tr('No repositories found.')}</p> : null}
        {repos.map(repo => <div className="row" key={repo.fullName} style={{ padding: '6px 0', gap: 10 }}>
          <span style={{ flex: 1, minWidth: 0 }}>
            <strong>{repo.fullName}</strong>
            <span className="small muted"> {repo.private ? `· ${tr('Private repository')}` : ''}</span>
          </span>
          <Btn size="sm" disabled={!!busy} onClick={() => void clone(repo.fullName)}>{busy === `clone:${repo.fullName}` ? tr('Cloning…') : tr('Clone repository')}</Btn>
        </div>)}
      </div>

      <div className="st-card" style={{ marginTop: 14 }}>
        <h3 className="h3" style={{ marginBottom: 10 }}>{tr('Create a repository for a project')}</h3>
        <p className="small muted" style={{ marginTop: 0 }}>{tr('Nostroma starts Git and pushes the folder to GitHub. Check that the folder has no secrets first.')}</p>
        <div className="stack">
          <Select ariaLabel={tr('Create a repository for a project')} value={projectId} options={workspaces.map(ws => ({ value: ws.id, label: `${ws.name}${ws.repo ? ` — ${ws.repo}` : ''}` }))} onChange={setProjectId} disabled={!!busy || !workspaces.length}/>
          <Field label={tr('Repository name')}>
            <input className="st-input" aria-label={tr('Repository name')} value={repoName} onChange={e => setRepoName(e.target.value)} disabled={!!busy}/>
          </Field>
          <label className="row small" style={{ gap: 8 }}>
            <input type="checkbox" checked={isPrivate} onChange={e => setIsPrivate(e.target.checked)} disabled={!!busy}/>
            {tr('Private repository')}
          </label>
          <div className="row">
            <Btn variant="primary" disabled={!!busy || !projectId || !repoName.trim()} onClick={() => void createRepository()}>{busy === 'create' ? '…' : tr('Create repository')}</Btn>
          </div>
        </div>
      </div>

      <div className="st-card" style={{ marginTop: 14 }}>
        <h3 className="h3" style={{ marginBottom: 10 }}>{tr('Link a project to an existing repository')}</h3>
        <div className="stack">
          <Select ariaLabel={tr('Link a project to an existing repository')} value={linkProjectId} options={workspaces.map(ws => ({ value: ws.id, label: `${ws.name}${ws.repo ? ` — ${ws.repo}` : ''}` }))} onChange={setLinkProjectId} disabled={!!busy || !workspaces.length}/>
          <Select ariaLabel={tr('Repository')} value={linkRepo} options={repos.length ? repos.map(repo => ({ value: repo.fullName, label: repo.fullName })) : [{ value: '', label: tr('No repositories found.') }]} onChange={setLinkRepo} disabled={!!busy || !repos.length}/>
          <div className="row">
            <Btn disabled={!!busy || !linkProjectId || !linkRepo} onClick={() => void linkRepository()}>{busy === 'link' ? '…' : tr('Link repository')}</Btn>
          </div>
        </div>
      </div>
    </> : null}
  </section>;
}
