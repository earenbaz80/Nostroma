import { useId, useState } from 'react';
import { tr } from '../lib/i18n';
import { Icon, Select } from './ui';
import { versionName } from './VersionPicker';
import { versionGoodFor, versionNote, type CatalogModel, type CatalogVersion } from '../lib/native-catalog';
import { versionPlacement, type CacheChoice, type FitHardware } from '../lib/native-fit';

const gb = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(1)} GB`;

type SizeBand = 'all' | 'under30' | '30to64' | '64to100' | '100plus';
type StatusFilter = 'all' | 'downloaded' | 'fits' | 'slower';
type SortOrder = 'catalog' | 'size-asc' | 'size-desc' | 'name';

const normalise = (value: string) => value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();

const inBand = (gb: number, band: SizeBand) => band === 'all' ? true
    : band === 'under30' ? gb < 30
        : band === '30to64' ? gb >= 30 && gb < 64
            : band === '64to100' ? gb >= 64 && gb < 100
                : gb >= 100;

/**
 * Find a model: a search box and filters above the version table. It looks
 * through every family and version in the catalog, so a person does not have to
 * know the family first. Choosing a result opens that family and version in the
 * table. The catalog has no creation dates, so there is no date filter.
 */
export function ModelFinder({ families, selectedId, hardware, cache, downloaded, onPick }: {
    families: CatalogModel[];
    selectedId?: string;
    hardware: FitHardware | null | undefined;
    cache?: CacheChoice | null;
    downloaded: ReadonlySet<string>;
    onPick: (family: CatalogModel, version: CatalogVersion) => void;
}) {
    const searchId = useId();
    const [query, setQuery] = useState('');
    const [band, setBand] = useState<SizeBand>('all');
    const [familyFilter, setFamilyFilter] = useState('all');
    const [status, setStatus] = useState<StatusFilter>('all');
    const [sort, setSort] = useState<SortOrder>('catalog');
    const shown = families.filter(f => f.sizes.length);
    const tokens = normalise(query).split(/\s+/).filter(Boolean);
    const active = !!tokens.length || band !== 'all' || familyFilter !== 'all' || status !== 'all' || sort !== 'catalog';
    const rows = shown.flatMap(family => family.sizes.map(version => ({
        family, version, state: versionPlacement(version, hardware, cache).state,
    }))).filter(({ family, version, state }) => {
        if (familyFilter !== 'all' && family.family !== familyFilter)
            return false;
        if (!inBand(version.download_gb, band))
            return false;
        if (status === 'downloaded' && !downloaded.has(version.id))
            return false;
        if (status === 'fits' && state !== 'fits')
            return false;
        if (status === 'slower' && state !== 'ssd')
            return false;
        if (!tokens.length)
            return true;
        const hay = normalise([
            tr(family.title), family.family, tr(version.edition ?? ''), version.model, version.label ?? '', version.id, versionName(version),
            tr(version.about ?? ''), versionGoodFor(version), versionNote(version.model),
        ].filter(Boolean).join(' '));
        return tokens.every(token => hay.includes(token));
    });
    if (sort === 'size-asc')
        rows.sort((a, b) => a.version.download_gb - b.version.download_gb);
    else if (sort === 'size-desc')
        rows.sort((a, b) => b.version.download_gb - a.version.download_gb);
    else if (sort === 'name')
        rows.sort((a, b) => `${tr(a.family.title)} ${versionName(a.version)}`.localeCompare(`${tr(b.family.title)} ${versionName(b.version)}`));
    const reset = () => {
        setQuery('');
        setBand('all');
        setFamilyFilter('all');
        setStatus('all');
        setSort('catalog');
    };
    const choose = (family: CatalogModel, version: CatalogVersion) => {
        onPick(family, version);
        reset();
    };
    const sizeOptions: { value: SizeBand; label: string }[] = [
        { value: 'all', label: tr('Any size') },
        { value: 'under30', label: tr('Up to 30 GB') },
        { value: '30to64', label: tr('30–64 GB') },
        { value: '64to100', label: tr('64–100 GB') },
        { value: '100plus', label: tr('100 GB or more') },
    ];
    const familyOptions: { value: string; label: string }[] = [
        { value: 'all', label: tr('All families') },
        ...shown.map(f => ({ value: f.family, label: tr(f.title) })),
    ];
    const statusOptions: { value: StatusFilter; label: string }[] = [
        { value: 'all', label: tr('Any status') },
        { value: 'downloaded', label: tr('Downloaded') },
        { value: 'fits', label: tr('Fits on this PC') },
        { value: 'slower', label: tr('May run slower') },
    ];
    const sortOptions: { value: SortOrder; label: string }[] = [
        { value: 'catalog', label: tr('Order in catalog') },
        { value: 'size-asc', label: tr('Smallest download first') },
        { value: 'size-desc', label: tr('Largest download first') },
        { value: 'name', label: tr('Name A–Z') },
    ];
    return <div className="model-finder" role="region" aria-label={tr('Find a model')}>
        <label className="native-choice__label model-finder__label" htmlFor={searchId}>{tr('Find a model')}</label>
        <div className="model-finder__search">
            <Icon name="search" size={16}/>
            <input id={searchId} className="ns-input" type="search" aria-label={tr('Search models')} placeholder={tr('Search by name, family or size…')} value={query} autoComplete="off" spellCheck={false}
                onChange={e => setQuery(e.target.value)}
                onKeyDown={e => {
                    if (e.key === 'Escape') {
                        if (query)
                            setQuery('');
                        else
                            reset();
                    }
                    else if (e.key === 'Enter' && rows[0]) {
                        e.preventDefault();
                        choose(rows[0].family, rows[0].version);
                    }
                }}/>
            {query ? <button type="button" className="model-finder__clear" aria-label={tr('Clear search')} onClick={() => setQuery('')}><Icon name="x" size={14}/></button> : null}
        </div>
        <div className="model-finder__filters">
            <div className="model-finder__filter"><span>{tr('Size')}</span>
                <Select ariaLabel={tr('Filter by size')} translateLabels={false} value={band} options={sizeOptions} onChange={v => setBand(v)}/>
            </div>
            <div className="model-finder__filter"><span>{tr('Family')}</span>
                <Select ariaLabel={tr('Filter by family')} translateLabels={false} value={familyFilter} options={familyOptions} onChange={setFamilyFilter}/>
            </div>
            <div className="model-finder__filter"><span>{tr('Status')}</span>
                <Select ariaLabel={tr('Filter by status')} translateLabels={false} value={status} options={statusOptions} onChange={v => setStatus(v)}/>
            </div>
            <div className="model-finder__filter"><span>{tr('Sort')}</span>
                <Select ariaLabel={tr('Sort models')} translateLabels={false} value={sort} options={sortOptions} onChange={v => setSort(v)}/>
            </div>
        </div>
        {active ? <div className="model-finder__results" role="region" aria-label={tr('Matching models')}>
            <div className="model-finder__summary">
                <span className="small muted">{tr(rows.length === 1 ? '{0} model matches' : '{0} models match', [rows.length])}</span>
                <button type="button" className="model-finder__reset" onClick={reset}>{tr('Clear filters')}</button>
            </div>
            {rows.length ? <ul className="model-finder__list">{rows.map(({ family, version, state }) => {
                const have = downloaded.has(version.id);
                const fit = state === 'fits' ? tr('Fits') : state === 'ssd' ? tr('May run slower') : '';
                const meta = [tr(family.title), version.edition ? tr(version.edition) : '', gb(version.download_gb), fit].filter(Boolean).join(' · ');
                return <li key={version.id}>
                    <button type="button" className="model-finder__item" aria-pressed={version.id === selectedId} onClick={() => choose(family, version)}>
                        <span className="model-finder__item-main"><strong>{versionName(version)}</strong>{tr(have ? <span className="version-tag version-tag--have">{tr('Downloaded')}</span> : null)}</span>
                        <small>{meta}</small>
                        <small className="model-finder__id"><code>{version.id}</code></small>
                    </button>
                </li>;
            })}</ul> : <p className="small muted model-finder__empty">{tr('No models match these filters.')}</p>}
        </div> : null}
    </div>;
}
