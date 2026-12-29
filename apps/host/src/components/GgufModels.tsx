import { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/client';
import { tr } from '../lib/i18n';
import { nativeAction, nativeState, useNative, type NativeJob } from '../lib/native';
import { Btn, ErrorNotice } from './ui';

const LABEL = 'Otros modelos GGUF';

type Entry = {
    id: string; title: string; model_name?: string; source?: string; quant?: string; context?: number;
    backend?: string; ready?: boolean; status?: string; engine_version?: string | null; total_bytes?: number;
    origin?: string; disk_bytes?: number; size_bytes?: number;
    repo?: string; reason?: string | null; loadable?: boolean;
};
type Library = { models?: Entry[]; entries?: Entry[]; invalid?: { id: string; error: string }[] };
type Availability = { available: boolean; downloadable?: boolean; message?: string | null; reason?: string | null; code?: string };
type Choices = { newest?: string | null; previous?: string | null; pinned?: string | null; missing_pinned?: boolean; clear_pin_label?: string };
type SettingsResponse = { settings: { id: string; title?: string; context_length: number; backend: string; engine_version?: string | null }; engine_choices: Choices };
type FilesResponse = {
    repo: string; commit: string; license?: string | null; card_url?: string;
    groups: { group_key: string; quant?: string; total_bytes?: number; files?: unknown[]; downloadable?: boolean; reason?: string | null; not_verified_for_text_chat?: boolean; hint?: string | null }[];
    projectors?: { name: string; reason?: string }[];
};

function mb(n?: number) { return n ? `${(n / 1e6).toFixed(n >= 1e9 ? 0 : 1)} MB` : '—'; }

export function GgufModels({ onClose }: { onClose: () => void }) {
    const native = useNative();
    const [gate, setGate] = useState<Availability | null>(null);
    const [library, setLibrary] = useState<Library>({});
    const [query, setQuery] = useState(''), [repos, setRepos] = useState<{ repo: string; license?: string | null }[]>([]);
    const [repoRef, setRepoRef] = useState(''), [files, setFiles] = useState<FilesResponse | null>(null);
    const [busy, setBusy] = useState(''), [error, setError] = useState(''), [notice, setNotice] = useState('');
    const [importPath, setImportPath] = useState('');
    const [settings, setSettings] = useState<SettingsResponse | null>(null);
    const instances = native?.instances ?? [];
    const installed = (library.entries ?? []).filter(e => e.ready);
    const unsupported = (library.models ?? []).filter(m => m.loadable === false);

    const refresh = useCallback(async () => {
        try {
            const [avail, lib] = await Promise.all([
                api.get<Availability>('/api/gguf/availability').catch(() => null),
                api.get<Library>('/api/gguf/library').catch(() => ({})),
            ]);
            if (avail) setGate(avail);
            setLibrary(lib ?? {});
        } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    }, []);
    useEffect(() => { void refresh(); }, [refresh]);

    const available = gate?.available === true;
    const blockedText = gate ? (gate.message ?? gate.reason ?? 'Not available on this computer yet') : 'Not available on this computer yet';

    async function run(label: string, action: () => Promise<void>) {
        setBusy(label); setError(''); setNotice('');
        try { await action(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
        finally { setBusy(''); }
    }
    async function search() {
        await run('search', async () => {
            const result = await api.get<{ repos?: { repo: string; license?: string | null }[] }>(`/api/gguf/search?q=${encodeURIComponent(query)}`);
            setRepos(result.repos ?? []);
        });
    }
    async function openRepo(ref: string) {
        await run('files', async () => {
            setRepoRef(ref);
            setFiles(await api.get<FilesResponse>(`/api/gguf/files?repo=${encodeURIComponent(ref)}&revision=main`));
        });
    }
    async function download(group: string) {
        if (!available) return;
        await run('download', async () => {
            setNotice('Downloading… completed parts are kept and resume if interrupted.');
            await api.post('/api/gguf/download', { repo: files?.repo ?? repoRef, revision: files?.commit, group });
            setNotice('Download finished.');
            await refresh();
        });
    }
    async function importLocal() {
        await run('import', async () => {
            const path = importPath.trim();
            if (!path) throw new Error('Type the folder or .gguf file to add.');
            await api.post('/api/gguf/import', { path });
            setImportPath('');
            setNotice('Added. The original files stay where they are.');
            await refresh();
        });
    }
    async function remove(id: string) {
        await run('remove', async () => {
            await api.post('/api/gguf/remove', { model: id });
            await refresh();
        });
    }
    async function load(id: string) {
        if (!available) return;
        await run('load', async () => {
            const job = await nativeAction<NativeJob>('operations', { kind: 'load', args: { model: id } });
            let state = job.state; let message = job.error;
            for (let i = 0; i < 600 && state === 'running'; i++) {
                await new Promise(r => setTimeout(r, 500));
                const current = nativeState()?.jobs?.find(j => j.id === job.id);
                state = current?.state ?? state; message = current?.error ?? message;
            }
            if (state === 'error') throw new Error(message || 'The model could not start.');
        });
    }
    async function unload(instanceId: string) {
        await run('unload', async () => { await nativeAction(`instances/${instanceId}/unload`); });
    }
    async function openSettings(id: string) {
        await run('settings', async () => { setSettings(await api.get<SettingsResponse>(`/api/gguf/settings/${encodeURIComponent(id)}`)); });
    }
    async function saveSettings(backend: string, context: number, engineVersion: string) {
        if (!settings) return;
        await run('save-settings', async () => {
            const saved = await api.post<SettingsResponse>(`/api/gguf/settings/${encodeURIComponent(settings.settings.id)}`, {
                backend, context_length: context, engine_version: engineVersion,
            });
            setSettings(saved); setNotice('Settings saved.'); await refresh();
        });
    }

    const choices = settings?.engine_choices;
    return <section className="ns-card" aria-label={LABEL} data-gguf-models>
        <div className="native-choice__head">
            <h2 className="h3">{LABEL}</h2>
            <Btn size="sm" variant="ghost" onClick={onClose}>{tr('Close')}</Btn>
        </div>
        {!available ? <p className="small muted">{blockedText}</p> : null}
        <p className="small muted">{tr('These models run on their own optional engine and are text-only in this version.')}</p>
        {error ? <ErrorNotice message={error} /> : null}
        {notice ? <p className="small muted">{notice}</p> : null}

        <div className="stack">
            <label className="small muted" htmlFor="gguf-search">{tr('Search Hugging Face for GGUF repositories')}</label>
            <div className="row">
                <input id="gguf-search" className="field" value={query} onChange={e => setQuery(e.target.value)} placeholder="owner/repo or keywords" />
                <Btn disabled={!!busy || !query.trim()} onClick={() => void search()}>{tr('Search')}</Btn>
            </div>
            {busy === 'search' ? <p className="small muted">{tr('Searching…')}</p> : null}
            {repos.length ? <ul className="plain-list">{repos.map(r => <li key={r.repo}><Btn size="sm" variant="ghost" onClick={() => void openRepo(r.repo)}>{r.repo}</Btn>{r.license ? <span className="small muted"> · {r.license}</span> : null}</li>)}</ul> : null}
            <div className="row">
                <input className="field" aria-label={tr('Repository')} value={repoRef} onChange={e => setRepoRef(e.target.value)} placeholder="owner/repo" />
                <Btn disabled={!!busy || !repoRef.trim()} onClick={() => void openRepo(repoRef.trim())}>{tr('Open repository')}</Btn>
            </div>
            {files ? <div className="stack" data-gguf-repo>
                <p className="small"><strong>{files.repo}</strong> · {files.commit}{files.license ? ` · ${files.license}` : ''}{files.card_url ? <> · <a href={files.card_url} target="_blank" rel="noreferrer">{tr('License and model card')}</a></> : null}</p>
                {files.groups.map(g => <div key={g.group_key} className="row">
                    <span>{g.quant || g.group_key} · {mb(g.total_bytes)} · {g.files?.length ?? 0} {tr('file(s)')}{g.not_verified_for_text_chat ? ` · ${tr('not verified for text chat')}` : ''}</span>
                    <Btn size="sm" disabled={!available || !!busy || g.downloadable === false} title={!available ? tr(blockedText) : g.reason ?? undefined} onClick={() => void download(g.group_key)}>{tr('Download')}</Btn>
                </div>)}
                {(files.projectors ?? []).map(p => <p key={p.name} className="small muted">{p.name} · {tr('projector file, not usable in this version')}</p>)}
            </div> : null}
            <div className="row">
                <input className="field" aria-label={tr('Local GGUF file or folder')} value={importPath} onChange={e => setImportPath(e.target.value)} placeholder={tr('Use a local GGUF file…')} />
                <Btn disabled={!!busy} onClick={() => void importLocal()}>{tr('Use a local GGUF file…')}</Btn>
            </div>

            <h3 className="h4">{tr('Installed')}</h3>
            {!installed.length ? <p className="small muted">{tr('No Other GGUF models are installed yet.')}</p> : null}
            {installed.map(entry => {
                const loaded = instances.find(i => i.model === entry.id && (i.status === 'ready' || i.status === 'loading'));
                return <div key={entry.id} className="row" data-gguf-entry={entry.id}>
                    <span><strong>{entry.title ?? entry.model_name ?? entry.id}</strong><small className="muted"> · {(entry.origin ?? entry.source) === 'local' ? tr('Local file') : tr('Download')} · {entry.quant || '—'} · {mb(entry.total_bytes ?? entry.size_bytes ?? entry.disk_bytes)} · {tr('Context')} {entry.context ?? '—'} · {entry.ready ? tr('ready') : tr('missing files')}{entry.engine_version ? ` · ${tr('Engine version')} ${entry.engine_version}` : ''}</small></span>
                    {loaded ? <Btn size="sm" disabled={!!busy} onClick={() => void unload(loaded.id)}>{tr('Unload')}</Btn>
                        : <Btn size="sm" disabled={!available || !!busy || !entry.ready} title={!available ? tr(blockedText) : undefined} onClick={() => void load(entry.id)}>{tr('Load')}</Btn>}
                    <Btn size="sm" variant="ghost" disabled={!!busy} onClick={() => void openSettings(entry.id)}>{tr('Settings')}</Btn>
                    <Btn size="sm" variant="ghost" disabled={!!busy || !!loaded} onClick={() => void remove(entry.id)}>{tr('Remove')}</Btn>
                </div>;
            })}
            {unsupported.map(m => <p key={m.id} className="small muted">{m.title ?? m.id} · {tr('Not usable for text chat')}: {m.reason ?? '—'}</p>)}
            {(library.invalid ?? []).map(bad => <p key={bad.id} className="small inline-error">{bad.id}: {bad.error}</p>)}
            {instances.filter(i => (i as { source?: string }).source === 'gguf').map(i => <p key={i.id} className="small muted">{tr('Loaded')}: {i.label} · {tr('Other GGUF models are text-only; pictures and structured output are not available.')}</p>)}
        </div>

        {settings ? <div className="stack" role="dialog" aria-label={tr('Other GGUF settings')} data-gguf-settings>
            <h3 className="h4">{tr('Settings')} · {settings.settings.title ?? settings.settings.id}</h3>
            <label className="small muted">{tr('Context')}<input className="field" type="number" min={1024} defaultValue={settings.settings.context_length} id="gguf-setting-context" /></label>
            <label className="small muted">{tr('Run on')}
                <select className="field" id="gguf-setting-backend" defaultValue={settings.settings.backend}>
                    <option value="cpu">CPU</option>
                    <option value="cuda">GPU (CUDA)</option>
                    <option value="hip">GPU (HIP)</option>
                    <option value="metal">GPU (Metal)</option>
                    <option value="sycl">GPU (SYCL)</option>
                </select>
            </label>
            {choices?.missing_pinned ? <div className="small inline-error">
                <p>{tr(`Engine version ${settings.settings.engine_version} is not installed for ${settings.settings.backend}.`)}</p>
                <Btn size="sm" disabled={!!busy} onClick={() => { const s = settings; const ctx = Number((document.getElementById('gguf-setting-context') as HTMLInputElement | null)?.value ?? s.settings.context_length); const backend = (document.getElementById('gguf-setting-backend') as HTMLSelectElement | null)?.value ?? s.settings.backend; void saveSettings(backend, ctx, ''); }}>{choices.clear_pin_label ?? 'Use newest (clear pin)'}</Btn>
            </div> : null}
            <label className="small muted">{tr('Engine version')}
                <select className="field" id="gguf-setting-engine" defaultValue={settings.settings.engine_version ?? ''}>
                    <option value="">Newest (automatic){choices?.newest ? ` — ${choices.newest}` : ''}</option>
                    {choices?.previous ? <option value={choices.previous}>{choices.previous} (previous version)</option> : null}
                    {choices?.pinned ? <option value={choices.pinned}>{choices.pinned} (pinned)</option> : null}
                </select>
            </label>
            <p className="small muted">{tr('Choosing or loading a model never updates the engine. Only an explicit update installs a newer one.')}</p>
            <div className="row">
                <Btn size="sm" disabled={!!busy} onClick={() => {
                    const ctx = Number((document.getElementById('gguf-setting-context') as HTMLInputElement | null)?.value ?? settings.settings.context_length);
                    const backend = (document.getElementById('gguf-setting-backend') as HTMLSelectElement | null)?.value ?? settings.settings.backend;
                    const engineVersion = (document.getElementById('gguf-setting-engine') as HTMLSelectElement | null)?.value ?? '';
                    void saveSettings(backend, ctx, engineVersion);
                }}>{tr('Save settings')}</Btn>
                <Btn size="sm" variant="ghost" onClick={() => setSettings(null)}>{tr('Cancel')}</Btn>
            </div>
        </div> : null}
    </section>;
}
