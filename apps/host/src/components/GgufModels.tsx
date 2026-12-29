import { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/client';
import { engineVersionOptions } from '../lib/engine-version';
import { catalogTags, ggufFits, ggufMemoryGb, orderCatalog, type CatalogOrder } from '../lib/gguf-catalog';
import { tr } from '../lib/i18n';
import { nativeAction, nativeState, useNative, type NativeJob } from '../lib/native';
import { Btn, ErrorNotice } from './ui';

const LABEL = 'Otros modelos GGUF';

type Entry = {
    id: string; title: string; model_name?: string; source?: string; quant?: string; context?: number;
    backend?: string; ready?: boolean; status?: string; engine_version?: string | null; total_bytes?: number;
    origin?: string;
    repo?: string; reason?: string | null; loadable?: boolean;
    vision?: boolean; projector?: string | null;
};
type Library = { models?: Entry[]; entries?: Entry[]; invalid?: { id: string; error: string }[] };
type CatalogEntry = {
    id: string; repo: string; commit: string; group_key: string; quant?: string; title: string;
    license?: string | null; note?: string | null; vision?: boolean; projector?: string | null;
    tags?: string[]; total_bytes?: number; installed?: { id: string; ready: boolean } | null;
};
type CatalogResponse = { entries?: CatalogEntry[] };
type Availability = { available: boolean; downloadable?: boolean; message?: string | null; reason?: string | null; code?: string };
type Choices = { newest?: string | null; previous?: string | null; pinned?: string | null; missing_pinned?: boolean; clear_pin_label?: string };
type SettingsResponse = { settings: { id: string; title?: string; context_length: number; backend: string; engine_version?: string | null; vision?: boolean; projector?: string | null }; engine_choices: Choices };
type ProjectorRow = { name: string; path?: string; size?: number; downloadable?: boolean; usable?: boolean; reason?: string | null };
type FilesResponse = {
    repo: string; commit: string; license?: string | null; card_url?: string;
    groups: { group_key: string; quant?: string; total_bytes?: number; files?: unknown[]; downloadable?: boolean; reason?: string | null; not_verified_for_text_chat?: boolean; hint?: string | null }[];
    projectors?: ProjectorRow[];
};

function mb(n?: number) { return n ? `${(n / 1e6).toFixed(n >= 1e9 ? 0 : 1)} MB` : '—'; }

export function GgufModels({ onClose }: { onClose: () => void }) {
    const native = useNative();
    const [gate, setGate] = useState<Availability | null>(null);
    const [library, setLibrary] = useState<Library>({});
    const [catalog, setCatalog] = useState<CatalogEntry[]>([]);
    const [query, setQuery] = useState(''), [repos, setRepos] = useState<{ repo: string; license?: string | null }[]>([]);
    const [repoRef, setRepoRef] = useState(''), [files, setFiles] = useState<FilesResponse | null>(null);
    const [projector, setProjector] = useState('');
    const [busy, setBusy] = useState(''), [error, setError] = useState(''), [notice, setNotice] = useState('');
    const [importPath, setImportPath] = useState('');
    const [catalogTag, setCatalogTag] = useState(''), [catalogOrder, setCatalogOrder] = useState<CatalogOrder>('catalog');
    const [settings, setSettings] = useState<SettingsResponse | null>(null);
    const instances = native?.instances ?? [];
    const installed = (library.entries ?? []).filter(e => e.ready);
    const unsupported = (library.models ?? []).filter(m => m.loadable === false);
    const memoryGb = ggufMemoryGb(native?.hardware);
    const tags = catalogTags(catalog);
    const shownCatalog = orderCatalog(catalog, catalogOrder, memoryGb, catalogTag);

    const refresh = useCallback(async () => {
        try {
            const [avail, lib, cat] = await Promise.all([
                api.get<Availability>('/api/gguf/availability').catch(() => null),
                api.get<Library>('/api/gguf/library').catch(() => ({})),
                api.get<CatalogResponse>('/api/gguf/catalog').catch(() => null),
            ]);
            if (avail) setGate(avail);
            setLibrary(lib ?? {});
            setCatalog(Array.isArray(cat?.entries) ? cat.entries : []);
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
            setProjector('');
            setFiles(await api.get<FilesResponse>(`/api/gguf/files?repo=${encodeURIComponent(ref)}&revision=main`));
        });
    }
    async function download(group: string) {
        if (!available) return;
        await run('download', async () => {
            setNotice('Downloading… completed parts are kept and resume if interrupted.');
            const result = await api.post<{ record?: Entry }>('/api/gguf/download', {
                repo: files?.repo ?? repoRef, revision: files?.commit, group, ...(projector ? { projector } : {}),
            });
            setNotice(result?.record?.projector
                ? 'Download finished. The model can read pictures from its vision projector when loaded.'
                : 'Download finished.');
            await refresh();
        });
    }
    async function downloadCatalog(entry: CatalogEntry) {
        if (!available || entry.installed) return;
        await run('download-catalog', async () => {
            setNotice('Downloading… completed parts are kept and resume if interrupted.');
            await api.post<{ record?: Entry }>('/api/gguf/download', {
                repo: entry.repo, revision: entry.commit, group: entry.group_key,
                ...(entry.projector ? { projector: entry.projector } : {}),
            });
            setNotice('Download finished.');
            await refresh();
        });
    }
    async function importLocal() {
        await run('import', async () => {
            const path = importPath.trim();
            if (!path) throw new Error('Type the folder or .gguf file to add.');
            const result = await api.post<{ record?: Entry }>('/api/gguf/import', { path });
            setImportPath('');
            setNotice(result?.record?.projector
                ? 'Added with its vision projector. The original files stay where they are.'
                : 'Added. The original files stay where they are.');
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
        <p className="small muted">{tr('These models run on their own optional engine. Choose a vision projector to read pictures; without one they use text only.')}</p>
        {error ? <ErrorNotice message={error} /> : null}
        {notice ? <p className="small muted">{notice}</p> : null}

        <div className="stack">
            {catalog.length ? <div className="stack" data-gguf-catalog-list>
                <h3 className="h4">{tr('Recommended')}</h3>
                <p className="small muted">{tr('Curated GGUF models chosen and verified by Nostroma. Each download uses the checked revision.')}</p>
                <div className="row" data-gguf-catalog-controls>
                    <label className="small muted" htmlFor="gguf-catalog-tag">{tr('Tag')}
                        <select id="gguf-catalog-tag" className="field" value={catalogTag} onChange={e => setCatalogTag(e.target.value)}>
                            <option value="">{tr('All tags')}</option>
                            {tags.map(tag => <option key={tag} value={tag}>{tag}</option>)}
                        </select>
                    </label>
                    <label className="small muted" htmlFor="gguf-catalog-order">{tr('Order')}
                        <select id="gguf-catalog-order" className="field" value={catalogOrder} onChange={e => setCatalogOrder(e.target.value as CatalogOrder)}>
                            <option value="catalog">{tr('Recommended')}</option>
                            <option value="fit">{tr('Fits this PC first')}</option>
                            <option value="size">{tr('Smallest first')}</option>
                        </select>
                    </label>
                </div>
                {shownCatalog.map(entry => {
                    const fit = ggufFits(entry.total_bytes, memoryGb);
                    return <div key={entry.id} className="row" data-gguf-catalog={entry.id}>
                        <span><strong>{entry.title}</strong><small className="muted"> · {mb(entry.total_bytes)}{entry.license ? ` · ${entry.license}` : ''}{entry.note ? ` · ${tr(entry.note)}` : ''}{fit !== null ? <> · <span data-gguf-catalog-fit={fit ? 'yes' : 'no'}>{fit ? tr('Fits in memory') : tr('Needs more memory')}</span></> : null}</small></span>
                        {entry.installed ? <span className="small muted" data-gguf-catalog-installed>{tr('Installed')}</span>
                            : <Btn size="sm" disabled={!available || !!busy} title={!available ? tr(blockedText) : undefined} onClick={() => void downloadCatalog(entry)}>{tr('Download')}</Btn>}
                    </div>;
                })}
                {!shownCatalog.length ? <p className="small muted" data-gguf-catalog-empty>{tr('No recommended models match this tag.')}</p> : null}
            </div> : null}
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
                {(files.projectors ?? []).length ? <label className="small muted" htmlFor="gguf-projector">{tr('Vision projector (optional)')}
                    <select className="field" id="gguf-projector" value={projector} onChange={e => setProjector(e.target.value)}>
                        <option value="">{tr('Text only')}</option>
                        {(files.projectors ?? []).map(p => <option key={p.name} value={p.name} disabled={p.downloadable === false}>
                            {p.name} · {mb(p.size)}{p.downloadable === false ? ` · ${p.reason ?? tr('not downloadable')}` : ''}
                        </option>)}
                    </select>
                    <span className="small muted">{tr('Pictures need a projector that matches the model.')}</span>
                </label> : null}
                {files.groups.map(g => <div key={g.group_key} className="row">
                    <span>{g.quant || g.group_key} · {mb(g.total_bytes)} · {g.files?.length ?? 0} {tr('file(s)')}{g.not_verified_for_text_chat ? ` · ${tr('not verified for text chat')}` : ''}</span>
                    <Btn size="sm" disabled={!available || !!busy || g.downloadable === false} title={!available ? tr(blockedText) : g.reason ?? undefined} onClick={() => void download(g.group_key)}>{tr('Download')}</Btn>
                </div>)}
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
                    <span><strong>{entry.title ?? entry.model_name ?? entry.id}</strong><small className="muted"> · {entry.origin === 'local' ? tr('Local file') : tr('Download')} · {entry.quant || '—'} · {mb(entry.total_bytes)} · {tr('Context')} {entry.context ?? '—'} · {entry.ready ? tr('ready') : tr('missing files')}{entry.vision ? ` · ${tr('Vision projector')}: ${entry.projector ?? '—'}` : ` · ${tr('Text only')}`}{entry.engine_version ? ` · ${tr('Engine version')} ${entry.engine_version}` : ''}</small></span>
                    {loaded ? <Btn size="sm" disabled={!!busy} onClick={() => void unload(loaded.id)}>{tr('Unload')}</Btn>
                        : <Btn size="sm" disabled={!available || !!busy || !entry.ready} title={!available ? tr(blockedText) : undefined} onClick={() => void load(entry.id)}>{tr('Load')}</Btn>}
                    <Btn size="sm" variant="ghost" disabled={!!busy} onClick={() => void openSettings(entry.id)}>{tr('Settings')}</Btn>
                    <Btn size="sm" variant="ghost" disabled={!!busy || !!loaded} onClick={() => void remove(entry.id)}>{tr('Remove')}</Btn>
                </div>;
            })}
            {unsupported.map(m => <p key={m.id} className="small muted">{m.title ?? m.id} · {tr('Not usable for text chat')}: {m.reason ?? '—'}</p>)}
            {(library.invalid ?? []).map(bad => <p key={bad.id} className="small inline-error">{bad.id}: {bad.error}</p>)}
            {instances.filter(i => (i as { source?: string }).source === 'gguf').map(i => <p key={i.id} className="small muted">{tr('Loaded')}: {i.label} · {i.vision ? tr('Pictures are available with its vision projector; structured output is not available.') : tr('Other GGUF models are text-only without a vision projector; structured output is not available.')}</p>)}
        </div>

        {settings ? <div className="stack" role="dialog" aria-label={tr('Other GGUF settings')} data-gguf-settings>
            <h3 className="h4">{tr('Settings')} · {settings.settings.title ?? settings.settings.id}</h3>
            <p className="small muted">{settings.settings.vision ? `${tr('Vision projector')}: ${settings.settings.projector ?? '—'}` : tr('Text only')}</p>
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
                    {engineVersionOptions(choices).map(option => <option key={option.value || 'automatic'} value={option.value}>{option.label}</option>)}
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
