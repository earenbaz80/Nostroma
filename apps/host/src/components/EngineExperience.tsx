import {localeTag} from '../lib/i18n';
import { tr } from '../lib/i18n';
import { useEffect, useRef, useState } from 'react';
import { Btn, Dialog, Icon, Select } from './ui';
import { FIT_TEXT, OUTPUT_TOKENS, PROFILES, WORKLOADS, durationText, speedText } from '../lib/experience';
import type { Experience, Profile, Workload } from '../lib/experience';
export function ProfileChoice({ value, onChange }: {
    value: Profile;
    onChange: (profile: Profile) => void;
}) {
    return <div className="profile-choice" role="radiogroup" aria-label={tr("Model priority")}>{tr(PROFILES.map((p, i) => <button type="button" className="profile-option" role="radio" aria-checked={value === p.id} tabIndex={value === p.id ? 0 : -1} key={p.id} onClick={() => onChange(p.id)} onKeyDown={e => {
                if (!['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key))
                    return;
                e.preventDefault();
                const at = e.key === 'Home' ? 0 : e.key === 'End' ? 2 : (i + (['ArrowRight', 'ArrowDown'].includes(e.key) ? 1 : -1) + 3) % 3;
                onChange(PROFILES[at].id);
                (e.currentTarget.parentElement?.children[at] as HTMLElement)?.focus();
            }}><Icon name={p.icon} size={22}/><strong>{tr(p.label)}</strong><span>{tr(p.purpose)}</span>{tr(value === p.id ? <Icon name="check" size={16}/> : null)}</button>))}</div>;
}
export function WorkloadChoice({ value, context, onChange }: {
    value: Workload;
    context: number;
    onChange: (w: Workload) => void;
}) {
    return <Select ariaLabel={tr("Sample workload")} value={value} options={WORKLOADS.map(w => ({ value: w.id, label: `${w.label} · ${w.tokens / 1024}K tokens${w.tokens + OUTPUT_TOKENS > context ? ' · needs more context' : ''}`, disabled: w.tokens + OUTPUT_TOKENS > context }))} onChange={onChange}/>;
}
export function SpeedPair({ experience: e }: {
    experience: Experience;
}) {
    return <div className="speed-summary" title={tr(e.provenance)} aria-label={tr("Reading and answer speeds. {0}.", [e.source === 'demo' ? tr('Illustrative estimates') : e.source])}><div className="speed-pair">{tr([{ label: 'Reading', value: e.reading, tone: 'info' }, { label: 'Answer', value: e.answer, tone: 'accent' }].map(m => <div key={m.label} data-tone={m.tone}><span className="small muted">{tr(m.label)}</span><strong className="speed-value">{tr(speedText(m.value))}{tr(m.value ? <small>{tr(" tok/s")}</small> : null)}</strong></div>))}</div></div>;
}
export function MemoryBudget({ experience: e, detailed = false }: {
    experience: Experience;
    detailed?: boolean;
}) {
    const m = e.memory;
    if (!m)
        return <p className="small muted">{tr("Memory \u00B7 Not estimated \u00B7 ")}{tr(FIT_TEXT[e.fit])}</p>;
    const max = Math.max(m.total, m.budget ?? m.total);
    return <div className="memory-budget"><div className="row row--between"><strong className="small">{tr(m.pool)}</strong><span className="xs muted">{tr("Estimated")}</span></div><div className="memory-summary"><strong>{tr(m.total.toFixed(1))} <small>{tr("GB required")}</small></strong><span>{tr(m.remaining === null ? 'Room remaining unknown' : m.remaining >= 0 ? `${m.remaining.toFixed(1)} GB remaining` : `${(-m.remaining).toFixed(1)} GB over budget`)}</span></div>
    <div className="memory-strip" role="img" aria-label={tr("Model {0} GB, context {1} GB, runtime {2} GB. {3}", [m.weights.toFixed(1), m.cache.toFixed(1), m.runtime.toFixed(1), FIT_TEXT[e.fit]])}>
      <span data-part="weights" style={{ flex: m.weights / max }}/><span data-part="cache" style={{ flex: m.cache / max }}/><span data-part="runtime" style={{ flex: m.runtime / max }}/><span data-part="free" style={{ flex: Math.max(0, m.remaining ?? 0) / max }}/>
    </div><p className="small muted">{tr(FIT_TEXT[e.fit])}</p>
    {tr(detailed ? <><div className="memory-legend">{tr(['Model weights', 'Context/cache', 'Runtime', 'Remaining'].map((l, i) => <span key={l}><i data-part={['weights', 'cache', 'runtime', 'free'][i]}/>{tr(l)}</span>))}</div><p className="small muted">{tr(m.unified ? 'One shared pool; CPU and GPU use the same memory.' : !m.placementKnown ? 'Partial offload: allocation between GPU and system memory is not estimated.' : m.systemBudget !== null ? `System budget ${m.systemBudget.toFixed(1)} GB separately; additional host use is not estimated.` : 'System memory budget reserves room for the OS.')}</p></> : null)}
  </div>;
}
export function ExperienceDetails({ experience: e }: {
    experience: Experience;
}) {
    const tokens = WORKLOADS.find(w => w.id === e.workload)!.tokens;
    return <div className="experience-details-content"><ol className="experience-path"><li><span>{tr("Read prompt")}<strong>{tr(e.fitsWorkload ? durationText(tokens, e.reading) : 'Context too short')}</strong></span></li><li><span>{tr("Start answering")}<strong>{tr("Not estimated")}</strong></span></li><li><span>{tr("Generate")}<strong>{tr(e.fitsWorkload ? durationText(OUTPUT_TOKENS, e.answer) : 'Unavailable')}</strong></span></li></ol>
    <MemoryBudget experience={e} detailed/><p>{tr(e.provenance)}</p><p>{tr(tokens.toLocaleString(localeTag()))}{tr(" input \u00B7 256 output \u00B7 ")}{tr(e.config.context / 1024)}{tr("K context \u00B7 batch ")}{tr(e.config.batch.toLocaleString(localeTag()))} · {tr(e.config.kv)}{tr(" cache \u00B7 ")}{tr(e.config.placement)} · {tr(e.config.threads)}{tr(" CPU threads.")}</p><p>{tr("Memory is a catalog approximation, not a free-memory measurement. Batch workspace and partial offload are not predicted. Reasoning and scheduling time are not estimated; these durations are not total task time.")}</p></div>;
}
export function PerformancePreview({ experience: e, saved, updating = false }: {
    experience: Experience;
    saved?: Experience;
    workload: Workload;
    onWorkload: (v: Workload) => void;
    updating?: boolean;
    compact?: boolean;
}) {
    const delta = e.memory && saved?.memory ? e.memory.total - saved.memory.total : 0;
    return <section className="performance-preview" aria-label={tr("Expected experience")}>
    <h2 className="h4">{tr("Expected experience")}</h2>
    <SpeedPair experience={e}/>
    {tr(!e.fitsWorkload ? <p className="inline-error small">{tr("Sample exceeds context, including 256 output tokens. Choose shorter text or increase context.")}</p> : null)}
    <MemoryBudget experience={e}/>
    {tr(updating || Math.abs(delta) > .005 ? <p className="small muted" aria-live="polite">{tr(updating ? 'Checking draft…' : `Draft: ${delta > 0 ? '+' : '−'}${Math.abs(delta).toFixed(2)} GB estimated`)}</p> : null)}
  </section>;
}
export function DemoTest({ open, onClose, experience }: {
    open: boolean;
    onClose: () => void;
    experience: Experience;
}) {
    const status = useRef<HTMLParagraphElement>(null);
    const [stage, setStage] = useState(0);
    const [running, setRunning] = useState(false);
    useEffect(() => {
        if (open) {
            setStage(0);
            setRunning(false);
        }
    }, [open]);
    useEffect(() => {
        if (!open || !running || stage >= 4)
            return;
        const timer = setTimeout(() => setStage(s => s + 1), 900);
        return () => clearTimeout(timer);
    }, [open, running, stage]);
    useEffect(() => {
        if (open && running && (stage === 0 || stage === 4))
            status.current?.focus({ preventScroll: true });
    }, [open, running, stage]);
    const demoOnly = experience.source === 'demo';
    return <Dialog open={open} title={tr("Speed test preview")} onClose={onClose} actions={<><Btn onClick={() => { setRunning(false); onClose(); }}>{tr(running && stage < 4 ? 'Cancel preview' : 'Close')}</Btn><Btn variant="primary" disabled={!experience.fitsWorkload || running && stage < 4} onClick={() => { setStage(0); setRunning(true); }}>{tr(stage === 4 ? 'Replay preview' : 'Start preview')}</Btn></>}>
    <div className="stack"><p className="muted">{tr("Explore the test flow. Preview values are never stored as measured performance or used as real recommendation evidence.")}</p>
    <ol className="test-stages">{tr(['Warm up', 'Read sample prompt', 'Generate sample answer', 'Review results'].map((label, i) => <li key={label} data-state={running && stage > i ? 'done' : running && stage === i ? 'active' : 'pending'}><span>{tr(running && stage > i ? <Icon name="check" size={16}/> : i + 1)}</span>{tr(label)}</li>))}</ol>
    <p ref={status} tabIndex={-1} role="status" className="small">{tr(!running ? 'Ready to preview' : stage === 4 ? 'Preview complete. No measurement was taken.' : tr('Preview: {0}…', [tr(['warming up', 'reading', 'generating', 'preparing results'][stage])]))}</p>
    {tr(stage === 4 ? demoOnly ? <SpeedPair experience={experience}/> : <p className="small muted">{tr("The flow is ready. Speeds remain unmeasured until a local benchmark adapter is connected.")}</p> : null)}</div>
  </Dialog>;
}
