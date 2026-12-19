import { tr } from '../lib/i18n';
import { useEffect, useState } from 'react';
import { api } from '../lib/client';
import { openExternal } from '../lib/open-external';
import { loadSkills, pushToast } from '../lib/store';
import { Btn, Dialog, ErrorNotice, Icon } from './ui';

/** A skill or a plugin from the checked list, and a repository GitHub found. */
type Entry = { id: string; name: string; summary: string; path?: string };
type Repo = { repo: string; name: string; summary: string; stars: number; url: string };

/**
 * Community skills: a short checked list (the anthropics/skills collection, plugins included) and a GitHub search for
 * anything newer. Installing copies one folder — the repository's `SKILL.md` and the files beside it — into the app's
 * skills folder, where the next scan lists it. Nothing is executed, and nothing is installed until the button is pressed.
 */
export function CommunitySkills({ open, onClose }: {
    open: boolean;
    onClose: () => void;
}) {
    const [skills, setSkills] = useState<Entry[]>([]);
    const [plugins, setPlugins] = useState<Entry[]>([]);
    const [meta, setMeta] = useState<{ source: string; license: string } | null>(null);
    const [query, setQuery] = useState('');
    const [repos, setRepos] = useState<Repo[] | null>(null);
    const [searching, setSearching] = useState(false);
    const [pending, setPending] = useState('');
    const [error, setError] = useState('');
    useEffect(() => {
        if (!open)
            return;
        let live = true;
        setError('');
        api.get<{
            skills: Entry[];
            plugins: Entry[];
            source: string;
            license: string;
        }>('/api/community/skills')
            .then(data => {
            if (!live)
                return;
            setSkills(data.skills);
            setPlugins(data.plugins);
            setMeta({ source: data.source, license: data.license });
        })
            .catch(e => {
            if (live)
                setError(e instanceof Error ? e.message : String(e));
        });
        return () => {
            live = false;
        };
    }, [open]);
    async function install(key: string, body: {
        id?: string;
        repo?: string;
    }) {
        setPending(key);
        setError('');
        try {
            const result = await api.post<{
                installed: string[];
            }>('/api/community/skills/install', body);
            await loadSkills();
            pushToast('success', tr('Skill installed'), tr('{0} is in the Skills list.', [result.installed.join(', ')]));
        }
        catch (e) {
            setError(e instanceof Error ? e.message : String(e));
        }
        finally {
            setPending('');
        }
    }
    async function search() {
        setSearching(true);
        setError('');
        setRepos(null);
        try {
            const data = await api.get<{
                repos: Repo[];
            }>(`/api/community/skills/search?q=${encodeURIComponent(query.trim())}`);
            setRepos(data.repos);
        }
        catch (e) {
            setError(e instanceof Error ? e.message : String(e));
            setRepos(null);
        }
        finally {
            setSearching(false);
        }
    }
    const words = query.trim().toLowerCase();
    const matches = (entry: Entry) => !words || `${entry.name} ${entry.summary}`.toLowerCase().includes(words);
    const row = (entry: Entry, plugin: boolean) => <div className="row community-row" key={`${plugin ? 'plugin' : 'skill'}-${entry.id}`}>
      <Icon name={plugin ? 'download' : 'skills'} size={18}/>
      <span style={{ flex: 1 }}><strong>{entry.name}</strong>{plugin ? <span className="xs muted"> · {tr('Plugin')}</span> : null}<br/><span className="small muted community-summary">{tr(entry.summary)}</span></span>
      <Btn size="sm" disabled={!!pending} onClick={() => void install(entry.id, { id: entry.id })}>{tr(pending === entry.id ? 'Installing…' : 'Install')}</Btn>
    </div>;
    return <Dialog open={open} title={tr('Community skills')} onClose={onClose} actions={<Btn onClick={onClose}>{tr('Close')}</Btn>}>
    <div className="stack stack--sm">
      <p className="small muted">{tr('Copies a folder from GitHub into your skills folder. A skill is instructions the model reads; nothing here runs by itself.')}</p>
      <div className="row">
        <input className="ns-input" type="search" aria-label={tr('Search community skills')} placeholder={tr('Search community skills')} value={query} onChange={e => setQuery(e.target.value)} style={{ flex: 1 }}/>
        <Btn size="sm" icon="search" disabled={searching} onClick={() => void search()}>{tr(searching ? 'Searching GitHub…' : 'Search GitHub')}</Btn>
      </div>
      {error ? <ErrorNotice message={error}/> : null}
      {repos === null ? null : <section className="stack stack--sm">
        <h3 className="h4">{tr('From GitHub')}</h3>
        <p className="xs muted">{tr('Installs every folder in the repository that holds a SKILL.md, newest files as they are today.')}</p>
        {repos.length ? repos.map(repo => <div className="row community-row" key={repo.repo}>
          <Icon name="branch" size={18}/>
          <span style={{ flex: 1 }}><a className="community-repo" href={repo.url} target="_blank" rel="noreferrer" onClick={e => { e.preventDefault(); void openExternal(repo.url); }}><strong>{repo.repo}</strong></a> <span className="xs muted">{repo.stars} ★</span><br/><span className="small muted community-summary">{repo.summary || tr('No description.')}</span></span>
          <Btn size="sm" disabled={!!pending} onClick={() => void install(repo.repo, { repo: repo.repo })}>{tr(pending === repo.repo ? 'Installing…' : 'Install')}</Btn>
        </div>) : <p className="small muted">{tr('No repository matched.')}</p>}
      </section>}
      {plugins.filter(matches).length ? <section className="stack stack--sm">
        <h3 className="h4">{tr('Plugins')}</h3>
        {plugins.filter(matches).map(entry => row(entry, true))}
      </section> : null}
      <section className="stack stack--sm">
        <h3 className="h4">{tr('Skills')}</h3>
        {skills.filter(matches).map(entry => row(entry, false))}
        {skills.filter(matches).length ? null : <p className="small muted">{tr('No skill matched.')}</p>}
      </section>
      {meta ? <p className="xs muted">{tr('Checked list from')} <a href={meta.source} target="_blank" rel="noreferrer" onClick={e => { e.preventDefault(); void openExternal(meta.source); }}>{meta.source.replace('https://github.com/', '')}</a> · {meta.license}</p> : null}
    </div>
  </Dialog>;
}
