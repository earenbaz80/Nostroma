/**
 * The vitals strip: what this computer is doing while the conversation goes on.
 *
 * CPU load, the graphics card and system RAM come from the readings the engine
 * already publishes — nothing here measures or polls anything. It sits at the
 * right of the composer's foot, after the audit, and folds down to one chip so
 * the conversation keeps the room. The fold is remembered.
 *
 * It used to carry a glyph per skill that was on, at the end of the row. They
 * were a row of icons nobody could name next to the numbers, and they crowded
 * the right end of the composer; the Skills menu in the composer already says
 * which ones are on.
 */
import { tr } from '../lib/i18n';
import { useEffect, useState } from 'react';
import { useNative } from '../lib/native';
import { Icon, type IconName } from './ui';

const STORE_KEY = 'nostroma.vitals.folded.v1';

type Hardware = { cpu_pct?: number; ram_used?: number; ram_total?: number; gpus?: { util?: number }[] };
type Readings = { cpu: number | null; gpu: number | null; ram: number | null; ramTotal: number | null };

function folded(): boolean {
    try {
        return localStorage.getItem(STORE_KEY) === '1';
    }
    catch {
        return false;
    }
}

function gb(bytes: number | null | undefined): number | null {
    return typeof bytes === 'number' && Number.isFinite(bytes) ? bytes / 1024 ** 3 : null;
}

/* The engine reports these per running instance; a shared card's share of the
   work is counted once per instance, and the average of the cards is what one
   number can honestly say. */
function read(native: ReturnType<typeof useNative>): Readings {
    let cpu: number | null = null, ram: number | null = null, ramTotal: number | null = null;
    const utils: number[] = [];
    for (const instance of native?.instances ?? []) {
        const hardware = (instance.metrics as { hardware?: Hardware } | undefined)?.hardware;
        if (!hardware) continue;
        if (cpu === null && typeof hardware.cpu_pct === 'number') cpu = hardware.cpu_pct;
        if (ram === null) ram = gb(hardware.ram_used);
        if (ramTotal === null) ramTotal = gb(hardware.ram_total);
        for (const card of hardware.gpus ?? [])
            if (typeof card.util === 'number') utils.push(card.util);
    }
    return { cpu, gpu: utils.length ? utils.reduce((sum, n) => sum + n, 0) / utils.length : null, ram, ramTotal };
}

const share = (value: number | null) => value === null ? null : Math.max(0, Math.min(100, value));

function Reading({ name, icon, label, value, percent, note }: {
    name: string;
    icon: IconName;
    label: string;
    value: string;
    percent: number | null;
    note: string;
}) {
    return <span className="vitals__reading" data-reading={name} title={tr('{0}: {1}', [label, note])} aria-label={tr('{0}: {1}', [label, note])}>
        <Icon name={icon} size={13} />
        <span className="vitals__value">{tr(value)}</span>
        <span className="vitals__bar" aria-hidden="true"><span style={{ transform: `scaleX(${(percent ?? 0) / 100})` }} /></span>
    </span>;
}

export function Vitals() {
    const native = useNative();
    const [isFolded, setFolded] = useState(folded);

    useEffect(() => {
        try { localStorage.setItem(STORE_KEY, isFolded ? '1' : '0'); } catch { /* storage is optional */ }
    }, [isFolded]);

    const readings = read(native);
    const cards = native?.hardware?.gpus.length ?? native?.instances.reduce((most, one) => Math.max(most, one.gpus.length), 0);
    const cpu = share(readings.cpu), gpu = share(readings.gpu);
    const ramPct = readings.ram !== null && readings.ramTotal ? share((readings.ram / readings.ramTotal) * 100) : null;

    const fold = <button
        type="button"
        className="vitals__fold"
        aria-expanded={!isFolded}
        aria-label={tr(isFolded ? 'Show the readings' : 'Fold the readings')}
        title={tr(isFolded ? 'Show the readings' : 'Fold the readings')}
        onClick={() => setFolded(value => !value)}
    ><Icon name="chevron" size={12} /></button>;

    if (isFolded)
        return <div className="vitals" data-folded="true">{fold}<span className="vitals__folded">{tr('Vitals')}</span></div>;

    return <div className="vitals" aria-label={tr('This computer')} role="group">
        {fold}
        <Reading name="cpu" icon="cpu" label={tr('CPU load')} value={readings.cpu === null ? '—' : `${Math.round(readings.cpu)}%`} percent={cpu} note={readings.cpu === null ? tr('Not reported') : tr('{0}% now', [Math.round(readings.cpu)])} />
        <Reading name="gpu" icon="gpu" label={tr(cards === 1 ? 'Graphics card' : 'Graphics cards')} value={readings.gpu === null ? '—' : `${Math.round(readings.gpu)}%`} percent={gpu} note={readings.gpu === null ? tr('Not reported') : tr('{0}% on average', [Math.round(readings.gpu)])} />
        <Reading name="ram" icon="memory" label={tr('System RAM')} value={readings.ram === null ? '—' : tr('{0} / {1} GB', [readings.ram.toFixed(1), readings.ramTotal === null ? '—' : readings.ramTotal.toFixed(1)])} percent={ramPct} note={ramPct === null ? tr('Not reported') : tr('{0}% in use', [Math.round(ramPct)])} />
    </div>;
}
