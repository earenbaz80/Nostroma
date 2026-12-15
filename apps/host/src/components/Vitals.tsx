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
import { useStore } from '../lib/store';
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
    /* The engine is not the only thing that knows: the host samples this
       computer once a second for the Monitor, and that sample is what is left
       when no model is loaded — which is most of the time on this row. Without
       it the three readings sat at "—" beside a running machine. */
    const measured = useStore(s => s.monitor?.hardware ?? null);
    const cpuValue = readings.cpu ?? measured?.cpuLoad ?? null;
    /* The graphics card's own load is what the driver answered, never the
       Monitor's illustrative sample: a number on this row reads as measured, so
       a card that did not answer leaves "—" and "Not reported" instead of a
       sample that looks like one. */
    const gpuValue = readings.gpu ?? measured?.gpuDriverLoad ?? null;
    const gpuSampledAt = readings.gpu === null ? measured?.gpuDriverAt ?? null : null;
    const ramUsed = readings.ram ?? measured?.ramUsedGb ?? null;
    const ramTotal = readings.ramTotal ?? measured?.ramTotalGb ?? null;
    const shownGpus = measured?.gpus ?? [];
    const cards = (native?.hardware?.gpus.length ?? native?.instances.reduce((most, one) => Math.max(most, one.gpus.length), 0)) || shownGpus.length || 0;
    const cpu = share(cpuValue), gpu = share(gpuValue);
    const ramPct = ramUsed !== null && ramTotal ? share((ramUsed / ramTotal) * 100) : null;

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
        <Reading name="cpu" icon="cpu" label={tr('CPU load')} value={cpuValue === null ? '—' : `${Math.round(cpuValue)}%`} percent={cpu} note={cpuValue === null ? tr('Not reported') : tr('{0}% now', [Math.round(cpuValue)])} />
        <Reading name="gpu" icon="gpu" label={tr(cards === 1 ? 'Graphics card' : 'Graphics cards')} value={gpuValue === null ? '—' : `${Math.round(gpuValue)}%`} percent={gpu} note={gpuValue === null ? tr('Not reported') : gpuSampledAt === null ? tr('{0}% now', [Math.round(gpuValue)]) : tr('{0}% · driver sample {1}s ago', [Math.round(gpuValue), Math.max(0, Math.round((Date.now() - gpuSampledAt) / 1000))])} />
        <Reading name="ram" icon="memory" label={tr('System RAM')} value={ramPct === null ? '—' : `${Math.round(ramPct)}%`} percent={ramPct} note={ramUsed === null ? tr('Not reported') : tr('{0} / {1} GB in use', [ramUsed.toFixed(1), ramTotal === null ? '—' : ramTotal.toFixed(1)])} />
    </div>;
}
