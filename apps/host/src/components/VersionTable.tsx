import { useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { tr } from '../lib/i18n';
import { Icon } from './ui';
import { cx } from '../lib/format';
import { versionName } from './VersionPicker';
import { versionGoodFor, versionNote, type CatalogVersion } from '../lib/native-catalog';
import { fitOn, recommendedVersions, versionPlacement, versionGroups, type CacheChoice, type FitHardware, type PcPick } from '../lib/native-fit';
import { measureFrame, placeAnchored, snapToScreenGrid } from '../lib/overlay-place';

const gb = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(1)} GB`;

/**
 * The versions of the chosen base model as a ledger: one row per version with
 * the download size, the memory it needs and whether it fits this computer.
 * The recommended versions and the downloaded ones sit on top; the rest open
 * under "More versions". The selected row is marked and every row chooses it.
 * Hovering or focusing a row shows a tooltip with what that version is good for.
 */
export function VersionTable({ versions, selectedId, hardware, onSelect, onOwnGguf, onContextMenu, downloaded, pick, cache, familyTitle }: {
    /** The versions of the chosen base model. */
    versions: CatalogVersion[];
    /** The plain name of the chosen base model, shown beside each version's exact ID. */
    familyTitle?: string;
    selectedId: string;
    hardware: FitHardware | null | undefined;
    onSelect: (id: string) => void;
    onOwnGguf: () => void;
    /** A right-click on a row, at the pointer: load, upload, download or delete that version from its own menu. */
    onContextMenu?: (v: CatalogVersion, point: { x: number; y: number }) => void;
    /** The versions already on this computer (ready to load): each gets a small "Downloaded" tag. */
    downloaded?: ReadonlySet<string>;
    /** The engine's own pick for this PC (catalog.recommendation). */
    pick?: PcPick | null;
    /** The conversation context and cache format the person chose: the fit column follows them. */
    cache?: CacheChoice | null;
}) {
    const [moreOpen, setMoreOpen] = useState(false);
    const [tip, setTip] = useState<{ v: CatalogVersion; anchor: HTMLElement } | null>(null);
    const tipRef = useRef<HTMLDivElement>(null);
    const tipId = useId();
    const [placed, setPlaced] = useState({ left: 0, top: 0 });
    const recommendedIds = recommendedVersions(versions, pick).map(r => r.v.id);
    const { top, more } = versionGroups(versions, new Set(), downloaded, recommendedIds);
    // The folded part opens by itself when it holds the chosen version or when there is nothing above it.
    const foldedOpen = moreOpen || !top.length || more.some(v => v.id === selectedId);

    useLayoutEffect(() => {
        if (!tip)
            return;
        const place = () => {
            const rect = tip.anchor.getBoundingClientRect();
            const el = tipRef.current;
            const { scale, viewport } = measureFrame();
            const size = el ? { width: el.getBoundingClientRect().width, height: el.getBoundingClientRect().height } : { width: 360 * scale, height: 120 * scale };
            const p = placeAnchored({ anchor: rect, size, viewport, scale, gapBelow: 8, gapAbove: 8 });
            const snapped = snapToScreenGrid({ left: p.left, top: p.top }, scale, window.devicePixelRatio || 1);
            setPlaced(prev => prev.left === snapped.left && prev.top === snapped.top ? prev : snapped);
        };
        place();
        const resize = typeof ResizeObserver === 'function' && tipRef.current ? new ResizeObserver(place) : null;
        if (resize && tipRef.current)
            resize.observe(tipRef.current);
        window.addEventListener('resize', place);
        window.addEventListener('scroll', place, true);
        return () => { resize?.disconnect(); window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); };
    }, [tip]);

    const memoryOf = (v: CatalogVersion) => {
        const size = typeof v.fit_gb === 'number' && Number.isFinite(v.fit_gb) ? v.fit_gb : fitOn(v, hardware, true, cache).memoryGb;
        return tr("{0} RAM + VRAM", [gb(size)]);
    };
    const row = (v: CatalogVersion) => {
        const on = v.id === selectedId, have = !!downloaded?.has(v.id);
        const { state, spillGb } = versionPlacement(v, hardware, cache);
        const spill = Math.round(spillGb * 10) / 10;
        const note = versionNote(v.model);
        return <tr key={v.id} className={cx('version-table__row', on && 'is-on')} data-version={v.id} data-selected={on || undefined} onClick={() => onSelect(v.id)}
            onContextMenu={e => { if (!onContextMenu) return; e.preventDefault(); setTip(null); onContextMenu(v, { x: e.clientX, y: e.clientY }); }}
            onMouseEnter={e => setTip({ v, anchor: e.currentTarget })}
            onMouseLeave={e => setTip(cur => cur?.anchor === e.currentTarget ? null : cur)}
            onFocus={e => setTip({ v, anchor: e.currentTarget })}
            onBlur={e => setTip(cur => cur?.anchor === e.currentTarget ? null : cur)}>
            <th scope="row">
                <button type="button" className="version-table__pick" aria-pressed={on} aria-describedby={tip?.v.id === v.id ? tipId : undefined}
                    onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); setTip(null); } }}
                    onClick={e => { e.stopPropagation(); onSelect(v.id); }}>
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
        {tip ? createPortal(<div ref={tipRef} id={tipId} role="tooltip" className="nav-chat-tooltip version-tooltip" style={placed}>
            <strong>{[familyTitle ? tr(familyTitle) : '', versionName(tip.v)].filter(Boolean).join(' · ')}</strong>
            <span className="version-tooltip__text">{tr(versionGoodFor(tip.v))}</span>
        </div>, document.body) : null}
    </div>;
}
