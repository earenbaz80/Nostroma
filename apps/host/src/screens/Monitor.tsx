import { localeTag } from '../lib/i18n';
import { tr } from '../lib/i18n';
import { scopedMonitor, instanceLabel, deviceLabel } from '../lib/runtime-models';
/** The Monitor, in the order the redesign puts it: what happens now, speed, the machine's health, then the requests as a timeline. */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { SnapshotDialog } from '../components/SnapshotDialog';
import { requestSummary } from '../lib/monitor-summary';
import { monitorPng } from '../lib/snapshot';
import { ReferenceSpark } from '../components/charts';
import { Brand } from '../components/Brand';
import { Bar, Btn, Dialog, Icon, IconBtn, Seg, Select } from '../components/ui';
import { Screen } from '../components/layout';
import { contextLabel, duration, tokens, tps } from '../lib/format';
import { defaultGpuSet, gpuCapacity, gpuId, gpuMetric, gpuReported, hasReading } from '../lib/monitor-hardware';
import { useStore } from '../lib/store';
import { api } from '../lib/client';
import { useMoney } from '../lib/money';
import { useKept } from '../lib/kept-state';
import type { Hardware, MonitorState, ServeRequest } from '../lib/types';
import { useNative, nativeRouting, type NativeState } from '../lib/native';
import { nativeMonitorData, withHostSensors } from '../lib/native-monitor';
import { ExpertRouting } from '../components/ExpertRouting';
const number = (value: number | null | undefined, digits = 0) => hasReading(value) ? value.toLocaleString(localeTag(), { maximumFractionDigits: digits, minimumFractionDigits: digits }) : '—';
const percent = (used: number | null | undefined, total: number | null | undefined) => hasReading(used) && hasReading(total) && total > 0 ? Math.max(0, Math.min(100, used / total * 100)) : null;
const sourceLabel = (source: string | undefined) => source === 'demo' ? 'Illustrative' : source === 'sensor' || source === 'engine' || source === 'reported' ? 'Measured' : source === 'estimated' ? 'Estimated' : 'Unavailable';
/** One row of the grouped health list: a name, a bar with an optional limit mark, and the reading. */
function HealthRow({ label, value, fill, marker, tone }: {
    label: string;
    value: ReactNode;
    fill: number | null;
    marker?: number | null;
    tone?: 'warn' | 'danger';
}) {
    const clamp = (v: number) => Math.max(0, Math.min(100, v));
    return <div className="mon-health__row" data-tone={tone}>
    <span>{tr(label)}</span>
    <div className="mon-health__bar" aria-hidden="true">
      {hasReading(fill) ? <i style={{ width: `${clamp(fill)}%` }}/> : null}
      {hasReading(marker) ? <b style={{ left: `${clamp(marker)}%` }}/> : null}
    </div>
    <strong className="num">{tr(value)}</strong>
  </div>;
}
function requestStatus(request: ServeRequest) {
    if (request.state === 'error')
        return 'Error';
    if (request.state === 'queued')
        return 'Queued';
    if (request.state === 'generating')
        return 'Generating';
    if (request.cancelRequested || ['cancel', 'disconnect'].includes(request.finishReason ?? ''))
        return 'Stopped';
    return ['length', 'max_tokens'].includes(request.finishReason ?? '') ? 'Max tokens' : 'Done';
}
export function MonitorScreen() {
    const native = useNative();
    // While this screen is open and visible the host reads the graphics card every 3 s; otherwise it asks only every 30 s (#4066).
    useEffect(() => {
        const ask = () => { if (typeof document === 'undefined' || document.visibilityState !== 'hidden')
            void api.get('/api/monitor?drives=1').catch(() => undefined); };
        ask();
        const timer = setInterval(ask, 10000);
        return () => clearInterval(timer);
    }, []);
    return <LegacyMonitorScreen native={native?.instances.length ? native : null}/>;
}
function LegacyMonitorScreen({ native }: {
    native: NativeState | null;
}) {
    const storedLive = useStore(s => s.monitor), inventory = useStore(s => s.hardware);
    const electricityPrice = useStore(s => s.electricityPrice), money = useMoney();
    const storedRuntime = useStore(s => s.runtime), serving = useStore(s => s.serving);
    const [instanceSelection, setInstanceSelection] = useState('all');
    const routing = native ? nativeRouting(native, inventory) : null;
    const runtime = routing && native ? { ...routing, instances: routing.instances.map(instance => { const raw = native.instances.find(item => item.id === instance.id)?.metrics?.live; return { ...instance, outputTps: raw?.tok_s ?? NaN, promptTps: raw?.prefill_tok_s_mean ?? NaN, active: raw ? (raw.running ?? (['reading', 'generating'].includes(raw.state ?? '') ? 1 : 0)) : NaN, queued: raw?.queued ?? NaN }; }) } : storedRuntime;
    const live = native ? withHostSensors(nativeMonitorData(native, inventory, instanceSelection), storedLive) : storedLive;
    const multipleModels = (runtime?.instances.length ?? 0) > 1;
    const selectedInstance = runtime?.instances.find(i => i.id === instanceSelection) ?? (!multipleModels ? runtime?.instances[0] : undefined);
    const selection = selectedInstance?.id ?? 'all';
    const scoped = native ? live : scopedMonitor(live, runtime ?? null, selection, serving?.requests ?? []);
    const scopeLabel = selectedInstance ? instanceLabel(selectedInstance) : `${runtime?.instances.length ?? 0} loaded models`;
    // null = the person has not chosen: a model with assigned cards shows those (#3211); a choice is kept while the app stays open.
    const [gpuSelection, setGpuSelection] = useKept<string | null>('monitor.gpu', null), [cpuSelection, setCpuSelection] = useState('all'), [showAll, setShowAll] = useState(false);
    const [openRequest, setOpenRequest] = useState<string | null>(null), [errorOnly, setErrorOnly] = useState(false);
    const [detailsOpen, setDetailsOpen] = useState(false), [detailTab, setDetailTab] = useState<'model' | 'cache' | 'mcp'>('model');
    const [frozen, setFrozen] = useState<{
        data: MonitorState;
        hardware: Hardware | null;
        time: string;
        modelLabel: string;
    } | null>(null);
    const snapshotRef = useRef<HTMLDivElement>(null);
    const [saving, setSaving] = useState(false), [saveError, setSaveError] = useState('');
    const [snapshotOpen, setSnapshotOpen] = useState(false), [screenshot, setScreenshot] = useState('');
    async function saveScreenshot() {
        if (!live || !snapshotRef.current || saving)
            return;
        setSnapshotOpen(true);
        setScreenshot('');
        setSaving(true);
        setSaveError('');
        flushSync(() => setFrozen({ data: structuredClone(scoped ?? live), hardware: structuredClone(inventory), time: new Date().toLocaleString(localeTag()), modelLabel: scopeLabel }));
        try {
            setScreenshot(await monitorPng(snapshotRef.current));
        }
        catch (error) {
            setSaveError(error instanceof Error ? error.message : 'Screenshot could not be saved.');
        }
        finally {
            setFrozen(null);
            setSaving(false);
        }
    }
    const data = frozen?.data ?? scoped, hardware = frozen?.hardware ?? inventory;
    if (!data)
        return <Screen title={tr("Monitor")}><p className="muted">{tr("Waiting for engine telemetry\u2026")}</p></Screen>;
    // A display adapter that has no sensors and no memory of its own (an integrated one) cannot be measured; counting it would blank every total.
    const devices = (hardware?.gpus ?? []).filter(g => g.backend !== 'vulkan' || g.vramGb > 0), defaultDevices = defaultGpuSet(devices), processors = hardware?.processors?.length ? hardware.processors : hardware ? [{ ...hardware.cpu, id: 'cpu', socket: '' }] : [];
    const assignedDevices = selectedInstance ? devices.filter(g => selectedInstance.gpuIds.includes(gpuId(g))) : [];
    const gpuChoice = gpuSelection === 'assigned' && selectedInstance ? 'assigned' : devices.some(g => gpuId(g) === gpuSelection) ? gpuSelection! : gpuSelection === 'all' || !assignedDevices.length ? 'all' : 'assigned';
    const cpuChoice = processors.some(p => p.id === cpuSelection) ? cpuSelection : 'all';
    const selectedGpus = gpuChoice === 'assigned' ? devices.filter(g => selectedInstance?.gpuIds.includes(gpuId(g))) : gpuChoice === 'all' ? defaultDevices : devices.filter(g => gpuId(g) === gpuChoice);
    const multipleGpus = selectedGpus.length > 1, shared = selectedGpus.length > 0 && selectedGpus.every(g => g.unified);
    const readings = data.hardware.gpus;
    // A card that cannot report a value (an integrated one with no temperature sensor) is left out of that value, and the card the figure is from is named.
    const report = (key: Parameters<typeof gpuMetric>[2], mode: Parameters<typeof gpuMetric>[3] = 'sum') => gpuReported(selectedGpus, readings, key, mode);
    const gpuValue = (key: Parameters<typeof gpuMetric>[2], mode: Parameters<typeof gpuMetric>[3] = 'sum') => report(key, mode).value;
    /* No card yet — the hardware report has not arrived — is a state the screen draws: the selector lists nothing and the source is "Unavailable". Reading `.id` off no card threw, and the error boundary replaced the whole screen when #/monitor was opened directly after a reload. */
    const readingSource = (device: Parameters<typeof gpuId>[0] | undefined) => device ? sourceLabel(readings?.find(r => r.id === gpuId(device))?.source) : 'Unavailable';
    const gpuSource = (key: Parameters<typeof gpuMetric>[2], mode: Parameters<typeof gpuMetric>[3] = 'sum') => hasReading(gpuValue(key, mode)) ? readingSource(report(key, mode).devices[0] ?? selectedGpus[0]) : 'Unavailable';
    const gpuLoad = gpuValue('utilizationPct', 'mean'), vram = gpuValue('memoryUsedGb'), temperature = gpuValue('temperatureC', 'max'), power = gpuValue('powerW'), powerLimit = gpuValue('powerLimitW'), pcieRx = gpuValue('pcieRxMbs');
    const vramTotal = gpuCapacity(report('memoryUsedGb').partial ? report('memoryUsedGb').devices : selectedGpus);
    const singleReading = selectedGpus.length === 1 ? readings?.find(r => r.id === gpuId(selectedGpus[0])) : undefined;
    const gen = singleReading?.pcieGenMax ?? singleReading?.pcieGen, width = singleReading?.pcieWidth;
    const cpu = cpuChoice === 'all' ? data.hardware.cpuLoad : data.hardware.cpus?.find(p => p.id === cpuChoice)?.utilizationPct;
    // The aggregate above is the Monitor's own illustrative sample when no engine runs; the readings strip already shows what the driver answered (#4661). This card takes that same number, so it never says 4% beside a row that says 1%.
    const loadSample = report('utilizationPct', 'mean');
    const loadSampleDevice = loadSample.devices[0] ?? selectedGpus[0];
    const loadSampleSource = loadSampleDevice ? readings?.find(r => r.id === gpuId(loadSampleDevice))?.source : undefined;
    const driverLoad = loadSampleSource === 'demo' && hasReading(data.hardware.gpuDriverLoad) ? data.hardware.gpuDriverLoad : null;
    const loadValue = driverLoad ?? gpuLoad;
    const requests = data.requests ?? [], last = requests.find(r => r.state === 'done');
    const throughput = sourceLabel(data.telemetry?.throughput), throughputKnown = throughput !== 'Unavailable';
    const writing = ['generating', 'thinking'].includes(data.phase);
    const decode = throughputKnown ? (writing ? data.outputTps : last?.tps) : null;
    const prefill = throughputKnown ? (data.phase === 'reading' || writing ? data.promptTps : last?.promptTps) : null;
    const contextKnown = ['reported', 'demo'].includes(data.telemetry?.context ?? '') || data.phase === 'reading' && data.prompt.total > 0;
    const contextUsed = data.phase === 'reading' ? data.prompt.total : data.context.usedTokens;
    const contextPct = contextKnown ? percent(contextUsed, data.context.maxTokens) : null;
    const cacheKnown = ['engine', 'demo'].includes(data.expertCache.source ?? '');
    const cacheMemory = cacheKnown ? data.expertCache.memoryGb : null;
    const cachePercent = hasReading(cacheMemory) ? percent(cacheMemory, gpuCapacity(defaultDevices)) : cacheKnown ? percent(data.expertCache.used, data.expertCache.total) : null;
    const cacheText = !cacheKnown ? '—' : hasReading(data.expertCache.total) ? `${number(data.expertCache.used)} / ${number(data.expertCache.total)}` : hasReading(cacheMemory) ? `${number(cacheMemory, 1)} GB` : number(data.expertCache.used);
    // What the GPU used and cost since Nostroma started, the fan and clock, and the temperatures this PC can give.
    const energyWh = data.hardware.energyWh, fan = gpuValue('fanPct', 'max'), clock = gpuValue('clockMhz', 'max');
    const readingsStrip = [
        hasReading(energyWh) ? { label: 'Energy since start', value: energyWh >= 1000 ? `${number(energyWh / 1000, 2)} kWh` : `${number(energyWh, 1)} Wh` } : null,
        hasReading(energyWh) && electricityPrice > 0 ? { label: 'Cost since start', value: money.format(energyWh / 1000 * electricityPrice) } : null,
        hasReading(fan) ? { label: 'GPU fan', value: `${number(fan)} %` } : null,
        hasReading(clock) ? { label: 'GPU clock', value: `${number(clock)} MHz` } : null,
        hasReading(data.hardware.cpuTempC) ? { label: 'CPU temperature', value: `${number(data.hardware.cpuTempC)} °C` } : null,
        hasReading(data.hardware.ssdTempC) ? { label: 'SSD temperature', value: `${number(data.hardware.ssdTempC)} °C` } : null,
    ].filter((line): line is { label: string; value: string } => line !== null);
    const history = data.history, timestamps = history.map(s => s.t);
    const gpuName = multipleGpus ? `${selectedGpus.length} GPUs · mean utilization` : selectedGpus[0]?.name ?? (selectedInstance && !selectedInstance.gpuIds.length ? native ? 'Automatic GPU placement' : 'CPU only · no GPU assigned' : 'No GPU detected');
    const phase = writing ? 'generating' : data.queue.waiting > 0 && data.phase === 'idle' ? 'queued' : data.phase;
    const progress = data.phase === 'reading' ? data.prompt.pct : writing ? percent(data.generation?.done, data.generation?.total) : 0;
    const statusDetail = data.phase === 'reading' && data.prompt.total ? `${tokens(data.prompt.done)} / ${tokens(data.prompt.total)} tokens · ${Math.round(data.prompt.pct)}%` : writing && hasReading(data.generation?.done) ? `${tokens(data.generation.done)} tokens · ${tps(data.outputTps)} tok/s` : last ? `Last: ${tokens(last.tokensOut)} tokens${hasReading(last.tps) ? ` at ${tps(last.tps)} tok/s` : ''}` : '';
    const generated = writing && hasReading(data.generation?.done) ? data.generation.done : 0;
    const cache = data.conversationCache;
    const reused = requests.filter(r => hasReading(r.cachedTokens));
    const lastRequest = requests.find(r => r.state === 'done');
    const lastReused = hasReading(lastRequest?.cachedTokens) ? lastRequest : null;
    const reusedTotal = reused.length ? reused.reduce((n, r) => n + (r.cachedTokens ?? 0), 0) : null;
    const lastCacheText = hasReading(cache?.lastReused) && hasReading(cache?.lastPrompt) ? `${tokens(cache.lastReused)} of ${tokens(cache.lastPrompt)} prompt tokens reused` : lastReused ? `${tokens(lastReused.cachedTokens)} of ${tokens(lastReused.tokensIn)} prompt tokens reused` : 'Reuse not reported';
    const promptSpeed = data.totals.promptMs ? data.totals.uncachedTokens / (data.totals.promptMs / 1000) : null;
    const outputSpeed = data.totals.decodeMs ? data.totals.tokensOut / (data.totals.decodeMs / 1000) : null;
    const multipleScope = selection === 'all' && (runtime?.instances.length ?? 0) > 1;
    const chooseInstance = (id: string) => { setInstanceSelection(id); setGpuSelection(null); };
    const reusePct = hasReading(cache?.lastReused) && hasReading(cache?.lastPrompt) && cache.lastPrompt > 0 ? cache.lastReused / cache.lastPrompt * 100 : lastReused && hasReading(lastReused.tokensIn) && lastReused.tokensIn > 0 ? (lastReused.cachedTokens ?? 0) / lastReused.tokensIn * 100 : null;
    const tempLimit = data.hardware.tempLimitC;
    /* The filter runs over every request, then the list is shortened: filtering only the 12 rows on screen hid an older error behind them. */
    const filteredRequests = errorOnly ? requests.filter(r => r.state === 'error') : requests;
    const activityRequests = showAll ? filteredRequests : filteredRequests.slice(0, 12);
    const nowPhase = phase === 'reading' ? 'Reading' : writing ? 'Generating' : phase === 'queued' ? 'Queued' : phase === 'error' ? 'Error' : phase === 'loading' ? 'Loading' : 'Idle';
    const nowSub = multipleScope ? `${number(data.queue.running)} active · ${number(data.queue.waiting)} queued` : data.phase === 'idle' ? 'Waiting for a request' : data.phaseLabel;
    const overview = <div className="stack stack--lg monitor-capture monitor-dashboard" ref={snapshotRef}>
    {tr(frozen ? <header className="section-toolbar"><div><div className="snapshot__brand-title"><Brand variant="lockup" height={24} decorative/></div><p className="small muted">{tr(frozen.modelLabel)} · {tr(frozen.time)}</p></div></header> : null)}
    {tr(multipleModels ? <section className="ns-card"><h2 className="h4">{tr("Model performance")}</h2><div className="ns-tablewrap"><table className="ns-table native-performance-table"><thead><tr><th>{tr("Model / device")}</th><th>{tr("Generating tok/s")}</th><th>{tr("Reading tok/s")}</th><th>{tr("State")}</th><th>{tr("Active / queued")}</th></tr></thead><tbody>{tr(runtime?.instances.map(i => { const recent = (data.requests ?? []).find(r => r.instanceId === i.id); const nowWriting = i.phase === 'generating' || i.phase === 'thinking', nowReading = i.phase === 'reading'; return <tr key={i.id}><td><button className="text-btn strong" onClick={() => chooseInstance(i.id)}>{tr(instanceLabel(i))}</button><small>{tr(deviceLabel(i.gpuIds, inventory))}</small></td><td>{tr(number(nowWriting ? i.outputTps : recent?.tps, 1))}<small>{tr(nowWriting ? 'Now' : recent ? 'Last request' : 'No request yet')}</small></td><td>{tr(number(nowReading ? i.promptTps : recent?.promptTps, 0))}<small>{tr(nowReading ? 'Now' : recent ? 'Last request' : 'No request yet')}</small></td><td>{tr(i.phase)}{tr(runtime.mode === 'simulated' ? <small>{tr("Illustrative")}</small> : null)}</td><td>{tr(number(i.active))} / {tr(number(i.queued))}</td></tr>; }))}</tbody></table></div></section> : null)}
    {tr(multipleModels ? <p className="xs muted monitor-scope-note">{tr(selectedInstance ? selectedInstance.gpuIds.length ? 'Requests, context and speed are scoped to this model. GPU readings include all work on the selected devices.' : 'CPU-only model. Requests and context are scoped to this model; system metrics are shared host measurements.' : 'Select a model for its context and speed. GPU readings and system RAM are shared host measurements.')}</p> : null)}

    <section className="mon-now monitor-state" aria-label={tr("Model state")} data-snapshot-skip>
      <span className="mon-spine" aria-hidden="true">{tr("Now")}</span>
      <div className="mon-now__head">
        <span className="mon-live" data-phase={phase}/>
        <strong>{tr(nowPhase)}</strong>
        <span className="mon-now__sep"/>
        <span className="mon-now__phase">{tr(nowSub)}</span>
        <div className="mon-now__selectors">
          {tr(devices.length > 1 ? <Select ariaLabel={tr("Monitor GPU")} value={gpuChoice} options={[...(selectedInstance ? [{ value: 'assigned', label: 'Assigned GPUs' }] : []), { value: 'all', label: `All GPUs (${defaultDevices.length})` }, ...devices.map((gpu, i) => ({ value: gpuId(gpu), label: `GPU ${i + 1} · ${gpu.name}` }))]} menuMinWidth={340} onChange={setGpuSelection}/> : null)}
          {tr(processors.length > 1 ? <Select ariaLabel={tr("Monitor processor")} value={cpuChoice} options={[{ value: 'all', label: `All processors (${processors.length})` }, ...processors.map((p, i) => ({ value: p.id, label: `CPU ${i + 1} · ${p.model}` }))]} onChange={setCpuSelection}/> : null)}
        </div>
      </div>
      <div className="mon-now__body">
        <div className="mon-now__model">
          <span className="mon-eyebrow">{tr("Model")}</span>
          <div className="mon-now__name">{tr(scopeLabel)}</div>
          <div className="mon-now__sub">{tr(gpuName)}{tr(shared ? ` · ${tr("Shared GPU memory")}` : '')}</div>
        </div>
        <div className="mon-now__stats">
          <div className="mon-now__stat"><div><span className="num">{tr(number(decode, 1))}</span><small>tok/s</small></div><em>{tr("Output")}</em></div>
          <div className="mon-now__stat"><div><span className="num">{tr(tokens(generated))}</span><small>{tr("tokens")}</small></div><em>{tr("Tokens generated")}</em></div>
          <div className="mon-now__stat"><div><span className="num">{tr(number(data.queue.waiting))}</span></div><em>{tr("Queued")}</em></div>
        </div>
      </div>
      {tr(!multipleScope ? <div className="mon-now__progress"><div className="mon-now__progress-label"><span>{tr(data.phase === 'idle' ? '' : statusDetail)}</span><span className="num">{tr(hasReading(progress) ? `${Math.round(progress)}%` : '')}</span></div><Bar label={tr("Model progress")} value={progress ?? 0} indeterminate={writing && !hasReading(progress)} tone={data.phase === 'reading' ? 'info' : 'accent'}/></div> : null)}
    </section>

    <div className="mon-grid">
      <section className="mon-panel mon-speed" aria-label={tr("Speed")}>
        <span className="mon-spine" aria-hidden="true">{tr("Speed")}</span>
        <div className="mon-panel__head">
          <div><span className="mon-eyebrow">{tr("Now")}</span><h2>{tr("Speed")}</h2></div>
          <span className="mon-source" data-source={throughput}>{tr(throughput)}</span>
        </div>
        {tr(!multipleScope ? <div className="mon-hero">
          <div className="mon-hero__metric">
            <span className="mon-eyebrow">{tr("Decode")}</span>
            <div className="mon-hero__number"><span className="num">{tr(number(decode, 1))}</span><small>tok/s</small></div>
            <div className="mon-hero__note">{tr(writing ? 'Decode now' : last ? 'Decode last request' : 'Decode')}</div>
          </div>
          <div className="mon-hero__metric">
            <span className="mon-eyebrow">{tr("Prefill")}</span>
            <div className="mon-hero__number"><span className="num">{tr(number(prefill, 1))}</span><small>tok/s</small></div>
            <div className="mon-hero__note">{tr(data.phase === 'reading' ? 'Prefill now' : writing ? 'Prefill this request' : last ? 'Prefill last request' : 'Prefill')}</div>
          </div>
        </div> : null)}
        <div className="mon-chart">
          <ReferenceSpark label={tr("Speed")} data={history.map(s => throughputKnown ? s.outputTps : null)} secondary={{ data: history.map(s => throughputKnown ? s.promptTps : null), label: tr('Prefill'), tone: 'var(--ns-chart-prefill)' }} tone="var(--ns-chart-decode)" unit="tok/s" timestamps={timestamps} fill={false} grid/>
        </div>
        <div className="mon-speed__foot">
          <div><span>{tr("First token")}</span><strong className="num">{tr(hasReading(data.totals.ttftMs) && data.totals.ttftMs > 0 ? duration(data.totals.ttftMs) : '—')}</strong></div>
          <div><span>{tr("Cache")}</span><strong className="num">{tr(hasReading(reusePct) ? `${number(reusePct)}%` : '—')}</strong></div>
          <div><span>{tr("Requests")}</span><strong className="num">{tr(number(data.totals.requests))}</strong></div>
        </div>
      </section>

      <section className="mon-panel mon-health" aria-label={tr("System health")}>
        <span className="mon-spine" aria-hidden="true">{tr("System health")}</span>
        <div className="mon-panel__head">
          <div><span className="mon-eyebrow">{tr("This computer")}</span><h2>{tr("System health")}</h2></div>
          <span className="mon-source" data-source={gpuSource('utilizationPct', 'mean')}>{tr(gpuSource('utilizationPct', 'mean'))}</span>
        </div>
        <div className="mon-health__who"><span className="mon-gpu-mark">{tr("GPU")}</span><span>{tr(gpuName)}</span></div>
        <div className="mon-health__list">
          <HealthRow label="GPU load" value={hasReading(loadValue) ? `${number(loadValue)}%` : '—'} fill={loadValue ?? null} tone={hasReading(loadValue) && loadValue > 95 ? 'warn' : undefined}/>
          <HealthRow label={shared ? 'Shared GPU memory' : 'VRAM'} value={hasReading(vram) ? `${number(vram, 1)} / ${number(vramTotal)} GB` : '—'} fill={percent(vram, vramTotal)} marker={100}/>
          <HealthRow label="GPU temp" value={hasReading(temperature) ? `${number(temperature)} °C` : '—'} fill={percent(temperature, tempLimit)} marker={100} tone={hasReading(temperature) && temperature >= tempLimit ? 'danger' : hasReading(temperature) && temperature > tempLimit * 0.9 ? 'warn' : undefined}/>
          <HealthRow label="Power" value={hasReading(power) ? `${number(power)} W` : '—'} fill={percent(power, powerLimit)} marker={100}/>
          <HealthRow label="Context" value={contextKnown ? `${tokens(contextUsed)} / ${contextLabel(data.context.maxTokens)}` : '—'} fill={contextPct} marker={100}/>
          <HealthRow label="Cache" value={cacheText} fill={cachePercent} tone={hasReading(cachePercent) && cachePercent > 90 ? 'warn' : undefined}/>
        </div>
        <div className="mon-traces">
          <div className="mon-trace">
            <span className="mon-eyebrow">{tr("GPU load")}</span>
            <ReferenceSpark label={tr("GPU load")} data={history.map(s => s.gpuLoad)} tone="var(--ns-chart-decode)" unit="%" timestamps={timestamps} fill={false} grid/>
          </div>
          <div className="mon-trace">
            <span className="mon-eyebrow">{tr("GPU temp")}</span>
            <ReferenceSpark label={tr("GPU temp")} data={history.map(s => s.gpuTempC)} tone="var(--ns-chart-prefill)" unit="°C" timestamps={timestamps} fill={false} grid/>
          </div>
        </div>
        <div className="mon-health__foot">
          <Btn size="sm" variant="ghost" onClick={() => setDetailsOpen(true)}>{tr("Details")}</Btn>
        </div>
      </section>

      <ExpertRouting requests={data.requests ?? []} phase={data.phase}/>

      <section className="mon-panel mon-activity" aria-label={tr("Recent requests")}>
        <span className="mon-spine" aria-hidden="true">{tr("Recent requests")}</span>
        <div className="mon-panel__head">
          <div><span className="mon-eyebrow">{tr("Requests")}</span><h2>{tr("Recent requests")}</h2></div>
          <div className="mon-activity__actions">
            <Seg value={errorOnly ? 'errors' : 'all'} options={[{ value: 'all', label: 'All' }, { value: 'errors', label: 'Errors' }]} onChange={value => setErrorOnly(value === 'errors')} ariaLabel={tr("Requests")}/>
            {tr(filteredRequests.length > 12 ? <Btn size="sm" onClick={() => setShowAll(!showAll)}>{tr(showAll ? 'Show fewer' : 'Show all ({0})', [filteredRequests.length])}</Btn> : null)}
          </div>
        </div>
        <div className="mon-req-list">
          {tr(activityRequests.length ? activityRequests.map((r, index) => {
            const open = openRequest === r.id, detailId = `mon-req-detail-${index}`;
            return <article className="mon-req" data-status={r.state} key={r.id}>
              <button type="button" className="mon-req__head" aria-expanded={open} aria-controls={open ? detailId : undefined} onClick={() => setOpenRequest(open ? null : r.id)}>
                <span className="mon-req__time num">{tr(new Date(r.at).toLocaleTimeString(localeTag(), { hour: '2-digit', minute: '2-digit', second: '2-digit' }))}</span>
                <span className="mon-req__status"><i/>{tr(requestStatus(r))}</span>
                <span className="mon-req__summary">{tr(hasReading(r.tokensOut) ? `${tokens(r.tokensOut)} ${tr('Output tokens')}` : r.error ? tr('Unavailable') : '—')}{tr(hasReading(r.tps) ? <small> · {tps(r.tps)} tok/s</small> : null)}</span>
                <span className="mon-req__dur num">{tr(r.durationMs ? duration(r.durationMs) : '—')}</span>
                <Icon name="chevron" size={13} className="mon-req__chev"/>
              </button>
              {tr(open ? <div className="mon-req__detail" id={detailId}>
                <div><span>{tr("Prompt")}</span><strong className="num">{tr(number(r.tokensIn))}</strong></div>
                <div><span>{tr("Output")}</span><strong className="num">{tr(number(r.tokensOut))}</strong></div>
                <div><span>{tr("Reused")}</span><strong className="num">{tr(number(r.cachedTokens))}</strong></div>
                <div><span>{tr("Source")}</span><strong>{tr(sourceLabel(r.usageSource))}</strong></div>
                {tr(multipleModels ? <div><span>{tr("Model")}</span><strong>{tr(r.model)}</strong></div> : null)}
                {tr(r.error ? <p className="mon-req__error"><Icon name="warning" size={13}/>{r.error}</p> : null)}
              </div> : null)}
            </article>;
          }) : <p className="muted small">{tr("No requests yet")}</p>)}
        </div>
        {tr(data.totals.requests > 1 ? <p className="mon-activity__totals small muted">{requestSummary({ requests: data.totals.requests, output: outputSpeed, reading: promptSpeed, reused: data.totals.cachedTokens }, { number, tokens })}</p> : null)}
      </section>
    </div>

    <section className="mon-host" aria-label={tr("This computer")}>
      <span className="mon-eyebrow">{tr("This computer")}</span>
      <div className="mon-host__item"><Icon name="cpu" size={13}/><span>{tr("CPU")}</span><strong className="num">{tr(hasReading(cpu) ? `${number(cpu)}%` : '—')}</strong></div>
      <div className="mon-host__item"><Icon name="memory" size={13}/><span>{tr("System RAM")}</span><strong className="num">{tr(hasReading(data.hardware.ramUsedGb) ? `${number(data.hardware.ramUsedGb, 1)} / ${number(data.hardware.ramTotalGb)} GB` : '—')}</strong></div>
      <div className="mon-host__item"><Icon name="disk" size={13}/><span>{tr("Disk read")}</span><strong className="num">{tr(hasReading(data.hardware.diskReadGbs) ? `${number(data.hardware.diskReadGbs >= 1 ? data.hardware.diskReadGbs : data.hardware.diskReadGbs * 1024, 1)} ${data.hardware.diskReadGbs >= 1 ? 'GB/s' : 'MB/s'}` : '—')}</strong></div>
      <div className="mon-host__item"><Icon name="bolt" size={13}/><span>{tr("Energy since start")}</span><strong className="num">{tr(hasReading(energyWh) ? energyWh >= 1000 ? `${number(energyWh / 1000, 2)} kWh` : `${number(energyWh, 1)} Wh` : '—')}</strong></div>
    </section>
  </div>;
    return <Screen width="wide" plainHeader title={tr("Monitor")} titleDetail={multipleModels ? <Select ariaLabel={tr("Monitor model")} value={selection} options={[{ value: 'all', label: `All models (${runtime?.instances.length ?? 0})` }, ...(runtime?.instances ?? []).map(i => ({ value: i.id, label: `${instanceLabel(i)} · ${deviceLabel(i.gpuIds, inventory)}` }))]} onChange={chooseInstance}/> : selectedInstance ? instanceLabel(selectedInstance) : 'No model loaded'} actions={<><Btn size="sm" variant="ghost" icon="info" onClick={() => setDetailsOpen(true)}>{tr("Details")}</Btn><IconBtn name="image" title={tr(saving ? 'Preparing screenshot…' : 'Save Monitor screenshot')} disabled={saving} onClick={() => void saveScreenshot()}/></>}>{tr(saveError ? <p className="inline-error" role="alert">{tr(saveError)}</p> : null)}{tr(overview)}
    <Dialog open={detailsOpen} title={tr("Details")} onClose={() => setDetailsOpen(false)} wide>
      <Seg value={detailTab} options={[{ value: 'model', label: 'Model' }, { value: 'cache', label: 'Conversation cache' }, ...(data.mcp?.servers.length ? [{ value: 'mcp' as const, label: 'MCP servers' }] : [])]} onChange={setDetailTab} ariaLabel={tr("Monitor")} panelId="monitor-details"/>
      <div id="monitor-details" role="tabpanel" className="mon-details">
        {tr(detailTab === 'model' ? <dl className="mon-details__list">
          <div><dt>{tr("Model")}</dt><dd>{tr(selectedInstance ? instanceLabel(selectedInstance) : runtime?.instances.length ? scopeLabel : 'No model loaded')}</dd></div>
          <div><dt>{tr("GPU")}</dt><dd>{tr(gpuName)}</dd></div>
          <div><dt>{tr(shared ? 'Shared GPU memory' : 'VRAM')}</dt><dd className="num">{tr(hasReading(vram) ? `${number(vram, 1)} / ${number(vramTotal)} GB` : '—')}</dd></div>
          <div><dt>{tr("Backend")}</dt><dd>{tr(hardware?.accelerator.backend || '—')}</dd></div>
          <div><dt>{tr("PCIe")}</dt><dd>{tr(hasReading(gen) ? `Gen${gen}${hasReading(width) ? ` x${width}` : ''}` : hasReading(pcieRx) ? `${number(pcieRx, 1)} MB/s` : '—')}</dd></div>
          <div><dt>{tr("Context")}</dt><dd className="num">{tr(contextKnown ? `${tokens(contextUsed)} / ${contextLabel(data.context.maxTokens)}` : '—')}</dd></div>
          {tr(readingsStrip.map(item => <div key={item.label}><dt>{tr(item.label)}</dt><dd className="num">{item.value}</dd></div>))}
        </dl> : null)}
        {tr(detailTab === 'cache' ? <div className="mon-details__cache monitor-cache" data-snapshot-skip>
          <p className="small muted">{tr(cache?.enabled ? 'Parked conversations resume from their saved state. The oldest is removed when the cache fills.' : lastReused ? 'Follow-up requests can reuse the previous prompt’s cached tokens.' : 'Cache details appear when the engine reports prompt reuse.')}</p>
          {tr(cache?.enabled ? <div className="mon-cache-bars"><div><div className="mon-bar-reading"><span>{tr("Parked conversations")}</span><span className="muted num">{tr(number(cache.parked))} / {tr(number(cache.slots))}</span></div>{tr(hasReading(percent(cache.parked, cache.slots)) ? <Bar label={tr("Parked conversations")} value={percent(cache.parked, cache.slots)!}/> : null)}</div><div><div className="mon-bar-reading"><span>{tr("Their memory (RAM)")}</span><span className="muted num">{tr(number(cache.memoryGb, 1))} / {tr(number(cache.budgetGb, 1))}{tr(" GB")}</span></div>{tr(hasReading(percent(cache.memoryGb, cache.budgetGb)) ? <Bar label={tr("Conversation cache memory")} value={percent(cache.memoryGb, cache.budgetGb)!}/> : null)}</div></div> : null)}
          <dl className="mon-details__list">
            <div><dt>{tr("Last request")}</dt><dd>{tr(lastCacheText)}</dd></div>
            <div><dt>{tr("Reused since start")}</dt><dd>{tr(hasReading(reusedTotal) ? `${tokens(data.totals.cachedTokens)} tokens` : '—')}</dd></div>
            {tr(cache?.enabled ? <><div><dt>{tr("Parked / restored")}</dt><dd>{tr(number(cache.parks))} / {tr(number(cache.restores))}{tr(cache.evictions ? ` · ${number(cache.evictions)} evicted` : '')}</dd></div>{tr(cache.lastEvent ? <div><dt>{tr("Last switch")}</dt><dd>{tr(cache.lastEvent === 'parked' ? 'Parked' : 'Restored')} {tr(tokens(cache.lastTokens))}{tr(" tokens")}{tr(cache.lastAt ? ` · ${new Date(cache.lastAt * 1000).toLocaleTimeString(localeTag())}` : '')}</dd></div> : null)}</> : null)}
          </dl>
        </div> : null)}
        {tr(detailTab === 'mcp' && data.mcp?.servers.length ? <div className="mon-details__mcp">
          <p className="small muted">{tr("{0} tools · {1} of {2} servers connected", [number(data.mcp.tools), number(data.mcp.servers.filter(server => ['ready', 'stopped'].includes(server.state)).length), number(data.mcp.servers.length)])}</p>{tr(data.mcp.servers.map(server => <div key={server.name} className="mon-mcp-row"><div className="row row--between"><strong>{server.name}</strong><span className="small muted">{tr({ ready: 'Connected', starting: 'Starting', failed: 'Failed', stopped: 'Stopped', idle: 'Waiting' }[server.state] ?? server.state)}</span></div><p className="xs muted">{server.transport}{tr(server.transport ? ' · ' : '')}{tr(server.tools.length)}{tr(" tools")}{tr(server.info?.name ? ` · ${server.info.name}${server.info.version ? ` ${server.info.version}` : ''}` : '')}</p>{tr(server.error ? <p className="small inline-error">{tr(server.error)}</p> : null)}<div className="mon-mcp-tools">{tr(server.tools.map(tool => <span key={tool.name} title={tr(tool.description)} className="ns-badge">{tool.name}</span>))}</div></div>))}
        </div> : null)}
      </div>
    </Dialog>
    <SnapshotDialog open={snapshotOpen} data={screenshot} pending={saving} error={saveError} onClose={() => setSnapshotOpen(false)} onRetry={() => void saveScreenshot()}/></Screen>;
}
