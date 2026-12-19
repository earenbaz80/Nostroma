import { useEffect, useState } from 'react';
import { tr } from '../lib/i18n';
import { api } from '../lib/client';
import { addGithubWorkspace, replaceWorkspace, useStore } from '../lib/store';
import { openExternal } from '../lib/open-external';
import { useCopy } from '../lib/use-copy';
import { Btn, Field, Select } from './ui';
import type { Workspace } from '../lib/types';

interface GithubState {
  connected: boolean;
  login: string;
}

interface GithubOAuthState {
  clientId: string;
  configured: boolean;
}

interface GithubSignIn {
  status: 'pending';
  userCode: string;
  verificationUri: string;
  expiresIn: number;
  retryAfter: number;
}

type GithubPoll = GithubSignIn
  | { status: 'connected'; connected: boolean; login: string }
  | { status: 'idle' | 'expired' | 'denied' };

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

/** The GitHub address with the code in it where GitHub accepts the browser's prefill. The code is shown anyway. */
function signInPage(signIn: GithubSignIn) {
  try {
    const url = new URL(signIn.verificationUri);
    url.searchParams.set('user_code', signIn.userCode);
    return url.toString();
  } catch { return signIn.verificationUri; }
}

/** The GitHub access the app has: a guided browser sign-in with Nostroma's OAuth App, or a personal token. */
export function SettingsGithub() {
  const [state, setState] = useState<GithubState>({ connected: false, login: '' });
  const [oauth, setOauth] = useState<GithubOAuthState>({ clientId: '', configured: false });
  const [clientId, setClientId] = useState('');
  const [signIn, setSignIn] = useState<GithubSignIn | null>(null);
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState('');
  const [problem, setProblem] = useState('');
  const [checked, setChecked] = useState(false);
  const [notice, setNotice] = useState('');
  const [repos, setRepos] = useState<GithubRepo[]>([]);
  const [reposReady, setReposReady] = useState(false);
  const [projectId, setProjectId] = useState('');
  const [linkProjectId, setLinkProjectId] = useState('');
  const [repoName, setRepoName] = useState('');
  const [isPrivate, setIsPrivate] = useState(true);
  const [linkRepo, setLinkRepo] = useState('');
  const workspaces = useStore(s => s.workspaces);
  const { copied, copy } = useCopy();

  useEffect(() => {
    let live = true;
    Promise.all([api.get<GithubState>('/api/github'), api.get<GithubOAuthState>('/api/github/oauth')])
      .then(([github, next]) => {
        if (!live) return;
        setState(github);
        setOauth(next);
        setClientId(next.clientId);
        setChecked(true);
      })
      .catch(err => {
        if (!live) return;
        setProblem(err instanceof Error ? err.message : String(err));
        setChecked(true);
      });
    return () => { live = false; };
  }, []);

  /* The page asks the host for the status; the host asks GitHub only at the interval GitHub gave it. */
  useEffect(() => {
    if (!signIn) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = async () => {
      try {
        const next = await api.get<GithubPoll>('/api/github/connect');
        if (!live) return;
        if (next.status === 'pending') {
          setSignIn(next);
          timer = setTimeout(ask, Math.max(2, next.retryAfter || 3) * 1000);
          return;
        }
        setSignIn(null);
        if (next.status === 'connected') {
          setState({ connected: next.connected, login: next.login });
          return;
        }
        setProblem(next.status === 'expired'
          ? tr('The GitHub sign-in code expired. Connect again.')
          : next.status === 'denied'
            ? tr('GitHub cancelled the sign-in.')
            : tr('The GitHub sign-in stopped. Connect again.'));
      } catch (err) {
        if (!live) return;
        setSignIn(null);
        setProblem(err instanceof Error ? err.message : String(err));
      }
    };
    timer = setTimeout(ask, Math.max(2, signIn.retryAfter || 3) * 1000);
    return () => { live = false; clearTimeout(timer); };
  }, [signIn?.userCode]);

  async function refreshRepos() {
    setReposReady(false);
    setRepos([]);
    setLinkRepo('');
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

  async function saveClientId() {
    setBusy('client'); setProblem(''); setNotice('');
    try {
      const next = await api.post<GithubOAuthState>('/api/github/oauth', { clientId: clientId.trim() });
      setOauth(next);
      setClientId(next.clientId);
      setSignIn(null);
      setNotice(tr('OAuth App client ID saved.'));
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy('');
    }
  }

  async function connect() {
    setBusy('connect'); setProblem(''); setNotice('');
    try {
      const next = await api.post<GithubSignIn>('/api/github/connect');
      setSignIn(next);
      await openExternal(signInPage(next)).catch(() => {});
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy('');
    }
  }

  async function save() {
    setBusy('save'); setProblem(''); setNotice('');
    try {
      const next = await api.post<GithubState>('/api/github', { token: token.trim() });
      setState(next);
      setSignIn(null);
      setToken('');
      setNotice(tr('Token saved'));
      if (next.connected) void refreshRepos();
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
      setSignIn(null);
      setNotice(tr('GitHub disconnected.'));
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
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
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
    <div className="ns-card ns-card--flush">
      <div className="stack" style={{ padding: 14 }}>
        <p className="small muted" style={{ margin: 0 }}>{tr('Each profile connects its own GitHub account.')}</p>
        {!checked ? <p className="small muted" role="status" data-github-status>{tr('Loading…')}</p> : state.connected ? <>
          <p className="small" role="status" data-github-status>{tr('Connected as {0}.', [state.login || 'GitHub'])}</p>
          <div className="row">
            <Btn variant="primary" disabled={!!busy || !oauth.configured || !!signIn} aria-label={tr('Reconnect')} onClick={() => void connect()}>{busy === 'connect' ? tr('Waiting for GitHub…') : tr('Reconnect')}</Btn>
            <Btn disabled={!!busy} aria-label={tr('Disconnect')} onClick={() => void remove()}>{tr('Disconnect')}</Btn>
          </div>
        </> : <>
          <p className="small muted" role="status" data-github-status>{tr('No GitHub account is connected for this profile.')}</p>
          <div className="row">
            <Btn variant="primary" disabled={!!busy || !oauth.configured || !!signIn} aria-label={tr('Connect GitHub')} onClick={() => void connect()}>{busy === 'connect' ? tr('Waiting for GitHub…') : tr('Connect GitHub')}</Btn>
          </div>
          {oauth.configured
            ? <p className="small muted" style={{ margin: 0 }}>{tr('A browser window opens on github.com. Sign in and approve access for this profile.')}</p>
            : <p className="small muted" style={{ margin: 0 }}>{tr('Nostroma needs its own GitHub OAuth App before it can connect. Create one with Device Flow enabled, then paste its client ID here.')}</p>}
        </>}
        {notice ? <p className="small" role="status">{notice}</p> : null}
        {problem ? <p className="small inline-error" role="alert">{tr(problem)}</p> : null}
      </div>
    </div>

    {signIn ? <div className="ns-card" style={{ marginTop: 14 }} data-github-signin>
      <div className="stack" style={{ padding: 14 }}>
        <p className="small" style={{ margin: 0 }}>{tr('Enter this code on GitHub')}</p>
        <div className="row" style={{ gap: 10, alignItems: 'center' }}>
          <code data-github-user-code style={{ fontSize: 22, letterSpacing: 2 }}>{signIn.userCode}</code>
          <Btn size="sm" disabled={!!busy} onClick={() => void copy(signIn.userCode, signIn.userCode)}>{copied ? tr('Copied') : tr('Copy code')}</Btn>
        </div>
        <div className="row">
          <Btn variant="primary" onClick={() => void openExternal(signInPage(signIn))}>{tr('Open GitHub')}</Btn>
          <span className="small muted" role="status">{tr('Waiting for GitHub…')}</span>
        </div>
      </div>
    </div> : null}

    <div className="ns-card" style={{ marginTop: 14 }} data-github-oauth>
      <div className="stack" style={{ padding: 14 }}>
        <h3 className="h3" style={{ marginBottom: 10 }}>{tr('Nostroma OAuth App')}</h3>
        <Field label={tr('OAuth App client ID')} hint={tr('The client ID of the OAuth App registered for Nostroma. Enable Device Flow in that app. Do not paste the client secret.')}>
          <div className="stack">
            <input className="ns-input" type="text" autoComplete="off" spellCheck={false} maxLength={200} data-github-client-id aria-label={tr('OAuth App client ID')} value={clientId} placeholder="Ov23li…" onChange={e => setClientId(e.target.value)}/>
            <div className="row">
              <Btn variant="primary" disabled={!!busy} onClick={() => void saveClientId()}>{busy === 'client' ? '…' : tr('Save client ID')}</Btn>
              <button type="button" className="workbench__link" onClick={() => void openExternal('https://github.com/settings/applications/new')}>{tr('Create an OAuth App')}</button>
            </div>
          </div>
        </Field>
      </div>
    </div>

    <details className="ns-card" style={{ marginTop: 14 }}>
      <summary className="small" style={{ cursor: 'pointer' }}>{tr('Use a personal access token')}</summary>
      <div style={{ paddingTop: 12 }}>
        <Field label={tr('Personal access token')} hint={tr('A token with repo access lets Nostroma clone private repositories. It stays on this computer and is only sent to github.com.')}>
          <div className="stack">
            <input className="ns-input" type="password" autoComplete="off" data-github-token aria-label={tr('Personal access token')} value={token} placeholder={state.connected ? '••••••••' : 'ghp_…'} onChange={e => setToken(e.target.value)}/>
            <div className="row">
              <Btn variant="primary" disabled={!!busy || !token.trim()} onClick={() => void save()}>{tr('Save token')}</Btn>
              <button type="button" className="workbench__link" onClick={() => void openExternal('https://github.com/settings/tokens/new?scopes=repo&description=Nostroma')}>github.com/settings/tokens</button>
            </div>
          </div>
        </Field>
      </div>
    </details>

    {state.connected ? <>
      <div className="ns-card" style={{ marginTop: 14 }}>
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

      <div className="ns-card" style={{ marginTop: 14 }}>
        <h3 className="h3" style={{ marginBottom: 10 }}>{tr('Create a repository for a project')}</h3>
        <p className="small muted" style={{ marginTop: 0 }}>{tr('Nostroma starts Git and pushes the folder to GitHub. Check that the folder has no secrets first.')}</p>
        <div className="stack">
          <Select ariaLabel={tr('Create a repository for a project')} value={projectId} options={workspaces.map(ws => ({ value: ws.id, label: `${ws.name}${ws.repo ? ` — ${ws.repo}` : ''}` }))} onChange={setProjectId} disabled={!!busy || !workspaces.length}/>
          <Field label={tr('Repository name')}>
            <input className="ns-input" aria-label={tr('Repository name')} value={repoName} onChange={e => setRepoName(e.target.value)} disabled={!!busy}/>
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

      <div className="ns-card" style={{ marginTop: 14 }}>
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
