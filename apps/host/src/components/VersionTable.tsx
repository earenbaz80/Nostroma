import { useState } from 'react';
import { tr } from '../lib/i18n';
import { Icon } from './ui';
import { cx } from '../lib/format';
import { versionName } from './VersionPicker';
import { versionNote, type CatalogVersion } from '../lib/native-catalog';
import { fitOn, recommendedVersions, versionPlacement, versionGroups, type CacheChoice, type FitHardware, type PcPick } from '../lib/native-fit';

const gb = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(1)} GB`;

/**
 * The versions of the chosen base model as a ledger: one row per version with
 * the download size, the memory it needs and whether it fits this computer.
 * The recommended versions and the downloaded ones sit on top; the rest open
 * under "More versions". The selected row is marked and every row chooses it.
 */
export function VersionTable({ versions, selectedId, hardware, onSelect, onOwnGguf, downloaded, pick, cache, familyTitle }: {
    /** The versions of the chosen base model. */
    versions: CatalogVersion[];
    /** The plain name of the chosen base model, shown beside each version's exact ID. */
    familyTitle?: string;
    selectedId: string;
    hardware: FitHardware | null | undefined;
    onSelect: (id: string) => void;
    onOwnGguf: () => void;
    /** The versions already on this computer (ready to load): each gets a small "Downloaded" tag. */
    downloaded?: ReadonlySet<string>;
    /** The engine's own pick for this PC (catalog.recommendation). */
    pick?: PcPick | null;
    /** The conversation context and cache format the person chose: the fit column follows them. */
    cache?: CacheChoice | null;
}) {
    const [moreOpen, setMoreOpen] = useState(false);
    const recommendedIds = recommendedVersions(versions, pick).map(r => r.v.id);
    const { top, more } = versionGroups(versions, new Set(), downloaded, recommendedIds);
    // The folded part opens by itself when it holds the chosen version or when there is nothing above it.
    const foldedOpen = moreOpen || !top.length || more.some(v => v.id === selectedId);

    const memoryOf = (v: CatalogVersion) => {
        const size = typeof v.fit_gb === 'number' && Number.isFinite(v.fit_gb) ? v.fit_gb : fitOn(v, hardware, true, cache).memoryGb;
        return tr("{0} RAM + VRAM", [gb(size)]);
    };
    const row = (v: CatalogVersion) => {
        const on = v.id === selectedId, have = !!downloaded?.has(v.id);
        const { state, spillGb } = versionPlacement(v, hardware, cache);
        const spill = Math.round(spillGb * 10) / 10;
        const note = versionNote(v.model);
        const fullName = [tr(familyTitle ?? ''), tr(v.id)].filter(Boolean).join(' · ');
        return <tr key={v.id} className={cx('version-table__row', on && 'is-on')} data-version={v.id} data-selected={on || undefined} onClick={() => onSelect(v.id)}>
            <th scope="row">
                <button type="button" className="version-table__pick" aria-pressed={on} title={fullName || undefined} onClick={e => { e.stopPropagation(); onSelect(v.id); }}>
                    <span className="version-table__mark" aria-hidden="true">{tr(on ? <Icon name="check" size={12}/> : null)}</span>
                    <span className="version-table__name"><strong>{versionName(v)}</strong>{tr(have ? <span className="version-tag version-tag--have">{tr("Downloaded")}</span> : null)}<small className="version-table__id">{tr(familyTitle ?? '')}{familyTitle ? ' · ' : ''}<code>{v.id}</code></small>{tr(note ? <small>{note}</small> : null)}</span>
                </button>
            </th>
            <td className="version-table__num" data-label={tr("Size")}>{gb(v.download_gb)}</td>
            <td className="version-table__num" data-label={tr("Memory")}>{memoryOf(v)}</td>
            <td className="version-table__fit" data-label={tr("Fit")} data-fit={state}>{state === 'ssd' ? <><span>{tr('may run slower')}</span>{spill >= 0.5 ? <small>{tr("{0} read from the SSD", [gb(spill)])}</small> : null}</> : state === 'fits' ? <span>{tr('Fits')}</span> : <span className="muted" title={tr('unknown')}>—</span>}</td>
        </tr>;
    };

    return <div className="version-table" role="region" aria-label={tr("Model version")}>
        <table>
            <caption className="sr-only">{tr("Model version")}</caption>
            <thead>
                <tr>
                    <th scope="col">{tr("Version")}</th>
                    <th scope="col">{tr("Size")}</th>
                    <th scope="col">{tr("Memory")}</th>
                    <th scope="col">{tr("Fit")}</th>
                </tr>
            </thead>
            <tbody>
                {tr(top.map(row))}
                {tr(more.length ? <>{tr(top.length ? <tr className="version-table__more"><td colSpan={4}><button type="button" className="version-more" aria-expanded={foldedOpen} onClick={() => setMoreOpen(!foldedOpen)}><span>{tr("More versions")} <span className="muted">{more.length}</span></span><Icon name="chevron" size={14} className={cx('version-more__chev', foldedOpen && 'is-open')}/></button></td></tr> : null)}{tr(foldedOpen ? more.map(row) : null)}</> : null)}
            </tbody>
        </table>
        <div className="version-table__foot">
            <button type="button" className="version-foot__btn" onClick={onOwnGguf}><Icon name="folder" size={14}/>{tr("Use your own GGUF…")}</button>
        </div>
    </div>;
}
