import { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/client';
import { localeTag, tr } from '../lib/i18n';
import { Btn, Dialog, ErrorNotice, Icon } from './ui';

type SandboxCache = {
    available?: boolean;
    dir?: string;
    exists?: boolean;
    bytes?: number;
    files?: number;
};

/** Settings → Storage: the Windows AppContainer toolchain cache, with its size and an explicit clear action. */
export function StorageSandboxCache() {
    const [cache, setCache] = useState<SandboxCache | null>(null);
    const [busy, setBusy] = useState(false);
    const [notice, setNotice] = useState('');
    const [error, setError] = useState('');
    const [confirm, setConfirm] = useState(false);

    const load = useCallback(async () => {
        setBusy(true);
        setError('');
        try {
            const result = await api.get<SandboxCache>('/api/storage/sandbox-cache');
            setCache(result.available ? result : null);
        }
        catch (e) {
            setError(e instanceof Error ? e.message : 'Could not read the cache.');
        }
        finally {
            setBusy(false);
        }
    }, []);
    useEffect(() => { void load(); }, [load]);

    async function clearCache() {
        setBusy(true);
        setError('');
        setNotice('');
        try {
            const result = await api.post<SandboxCache>('/api/storage/sandbox-cache');
            setCache(result.available ? result : null);
            setNotice('Cache cleared. It is rebuilt on the next sandboxed command.');
        }
        catch (e) {
            setError(e instanceof Error ? e.message : 'Could not clear the cache.');
        }
        finally {
            setBusy(false);
            setConfirm(false);
        }
    }

    if (!cache?.available)
        return null;
    const size = ((cache.bytes ?? 0) / 1_000_000).toLocaleString(localeTag(), { minimumFractionDigits: 1, maximumFractionDigits: 1 });
    const files = (cache.files ?? 0).toLocaleString(localeTag());
    const status = cache.exists
        ? tr('{0} MB in {1} files', [size, files])
        : tr('No cache yet. It is created on the first sandboxed command.');

    return <section className="storage-directory storage-cache" aria-labelledby="storage-cache-title">
      <div className="storage-directory__heading">
        <span><Icon name="disk" size={18}/><strong id="storage-cache-title">{tr("AppContainer toolchain cache")}</strong></span>
        <span className="storage-cache__actions">
          <Btn size="sm" icon="refresh" disabled={busy} onClick={() => void load()}>{tr("Check cache")}</Btn>
          <Btn size="sm" variant="danger" icon="trash" disabled={busy || !cache.exists} onClick={() => { setError(''); setNotice(''); setConfirm(true); }}>{tr("Clear cache")}</Btn>
        </span>
      </div>
      <p className="small muted">{tr("Node and Python copies that sandboxed commands use on this computer. Nostroma rebuilds them when needed.")}</p>
      <code className="storage-directory__path">{cache.dir}</code>
      <p className="small" role="status">{status}</p>
      {tr(notice ? <p className="small storage-directory__notice" role="status"><Icon name="check" size={15}/>{tr(notice)}</p> : null)}
      {tr(error ? <ErrorNotice message={error}/> : null)}
      <Dialog open={confirm} compact title={tr("Clear the AppContainer toolchain cache?")} onClose={() => { if (!busy) setConfirm(false); }} actions={<><Btn disabled={busy} onClick={() => setConfirm(false)}>{tr("Keep cache")}</Btn><Btn variant="danger" disabled={busy} onClick={() => void clearCache()}>{tr(busy ? 'Clearing…' : 'Clear cache')}</Btn></>}>
        <p>{tr("This removes {0} MB in {1} files. Running agent commands must finish first, and the cache is rebuilt on the next sandboxed command. Your projects, chats and model files are not changed.", [size, files])}</p>
      </Dialog>
    </section>;
}
