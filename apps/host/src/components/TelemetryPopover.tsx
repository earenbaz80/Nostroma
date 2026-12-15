import { tr } from '../lib/i18n';
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { contextTokens } from '../lib/experience';
import { ContextRing } from './ContextRing';
import { SubagentsButton } from './SubagentsButton';
import { Popover } from './Popover';
import { chatMetrics, compactTokens, elapsed } from '../lib/chat-metrics';
import { sendMessage, useStore } from '../lib/store';
import { Num } from './Num';
import { useNative } from '../lib/native';
import type { Session } from '../lib/types';
/** The slots of a translated sentence, handed to tr() as sentinels: the words around them keep the language's own order. */
const SLOTS = ['\u0001', '\u0002', '\u0003'];
function filled(template: string, nodes: ReactNode[]) {
    return template.split(/(\u0001|\u0002|\u0003)/).map((piece, index) => {
        const at = SLOTS.indexOf(piece);
        return at < 0 ? piece : <Fragment key={index}>{nodes[at]}</Fragment>;
    });
}
function Chip({ name, visual, label, live, title, children }: {
    /** Which reading this chip shows; a probe finds it by this instead of its place in the strip. */
    name: string;
    /** The same words with the number as a moving element (the plain `label` stays for assistive technology). */
    live?: ReactNode;
    /** The ring, drawn beside the words. */
    visual: ReactNode;
    label: string;
    title: string;
    children: ReactNode;
}) {
    const [open, setOpen] = useState(false);
    const ref = useRef<HTMLButtonElement>(null);
    return <><button ref={ref} className="telemetry__chip" data-telemetry={name} aria-label={tr("{0} \u2014 show details", [title])} aria-description={tr(label)} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(v => !v)}>{tr(visual)}<span className="telemetry__text">{live ?? tr(label)}</span></button>{tr(open ? <Popover anchor={ref.current} title={tr(title)} onClose={() => setOpen(false)} above>{tr(children)}</Popover> : null)}</>;
}
function Row({ label, value }: {
    label: string;
    value: ReactNode;
}) { return <div className="telepop__row"><span className="telepop__label">{tr(label)}</span><span className="telepop__value num">{tr(value)}</span></div>; }
/** One heading of the single popover: the three readings used to be three chips, and keep their own blocks here.
    `action` sits at the end of the heading, so a button costs the section no extra line. */
function Section({ title, action, children }: {
    title: string;
    action?: ReactNode;
    children: ReactNode;
}) { return <section className="telepop__section"><div className="telepop__section-head"><p className="telepop__section-title">{tr(title)}</p>{tr(action)}</div>{tr(children)}</section>; }
export function ChatTelemetry({ session }: {
    session: Session | null;
}) {
    const monitor = useStore(s => s.monitor);
    const engine = useStore(s => s.engine);
    // The context shown is the one the loaded model runs with (the engine's own --max-context), not a catalog or settings default.
    const native = useNative();
    const running = native?.instances.find(i => i.id === native.defaultId && i.status === 'ready') ?? native?.instances.find(i => i.status === 'ready');
    const runningContext = running ? Number(running.metrics?.engine?.max_context) || running.context || undefined : undefined;
    // While a reply is being written the durations keep counting once a second; the readings come from the Monitor's own stream.
    const [now, setNow] = useState(() => Date.now());
    const working = !!session?.messages.some(x => x.streaming);
    useEffect(() => { if (!working) return; setNow(Date.now()); const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, [working]);
    const m = chatMetrics(session, monitor, runningContext ?? (engine ? contextTokens(engine.beginner.contextLength) : undefined), now);
    const speed = m.speed;
    /* Before the first reply there is no usage yet, but the window is known and
       worth showing: it is what the chat will fill up. */
    if (!m.hasReplies)
        return <div className="telemetry xs muted" aria-label={tr("Chat statistics")}><SubagentsButton session={session}/><Chip name="usage" visual={<ContextRing percent={null}/>} label={m.max === null ? tr('Context') : tr('{0} context', [compactTokens(m.max)])} title={tr("Chat statistics")}><Section title={tr("Context")}><Row label={tr("Context used")} value={tr('Not reported')}/><Row label={tr("Context limit")} value={m.max === null ? tr('Not reported') : <Num value={m.max} format={compactTokens}/>}/></Section><p className="xs muted">{tr("Usage appears after the first reply.")}</p></Chip></div>;
    const int = (n: number) => String(Math.round(n));
    const dur = (n: number) => elapsed(n);
    const approx = m.estimated ? tr('≈ ') : tr('');
    /* One chip for the three readings that describe the same thing: how full the
       window is, what the chat has spent, and how fast it was spent. The ring is
       the only shape; the words and the numbers are in the language's own order. */
    const label = m.pct === null
        ? tr('{0} tokens · {1} tok/s', [compactTokens(m.total), `${approx}${speed === null ? tr('—') : int(speed)}`])
        : tr('{0}% · {1} · {2} tok/s', [int(m.pct), compactTokens(m.total), `${approx}${speed === null ? tr('—') : int(speed)}`]);
    const speedNode = <>{approx}<Num value={speed} format={int}/></>;
    const live = m.pct === null
        ? filled(tr('{0} tokens · {1} tok/s', SLOTS.slice(0, 2)), [<Num value={m.total} format={compactTokens}/>, speedNode])
        : filled(tr('{0}% · {1} · {2} tok/s', SLOTS), [<Num value={m.pct} format={int}/>, <Num value={m.total} format={compactTokens}/>, speedNode]);
    return <div className="telemetry xs muted" aria-label={tr("Chat statistics")}>
    <SubagentsButton session={session}/>
    <Chip name="usage" visual={<ContextRing percent={m.pct}/>} label={label} live={live} title={tr("Chat statistics")}>
      <Section title={tr("Context")} action={m.pct !== null && m.pct >= 75 && !m.streaming ? <button type="button" className="telepop__compact" title={tr("Older messages are summarised; the newest ones stay as they are.")} onClick={() => void sendMessage('/compact')}>{tr("Compact conversation")}</button> : null}>
        <div className="context-meter" role="meter" aria-label={tr("Context window used")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={m.pct ?? undefined}><span style={{ width: `${m.pct ?? 0}%` }}/></div>
        <Row label={tr("Current context")} value={<Num value={m.used} format={compactTokens}/>}/>
        <Row label={tr("Context limit")} value={<Num value={m.max} format={compactTokens}/>}/>
        {m.pct !== null && m.pct >= 75 && !m.streaming ? <p className="xs muted telepop__note">{tr("Older messages are summarised.")}</p> : null}
      </Section>
      <Section title={tr("Token usage")}>
        <Row label={tr("Input tokens")} value={<Num value={m.input} format={compactTokens}/>}/>
        <Row label={tr("Output tokens")} value={<Num value={m.output} format={compactTokens}/>}/>
      </Section>
      <Section title={tr("Speed")}>
        {m.estimated ? <p className="xs muted">{tr("Live estimate from response length and elapsed time. Final usage comes from the engine.")}</p> : null}
        <Row label={tr("Thinking / writing / tool")} value={<><Num value={m.thinkMs} format={dur}/> / <Num value={m.writeMs} format={dur}/> / <Num value={m.toolMs} format={dur}/></>}/>
        <Row label={tr("Average time to first token")} value={m.ttft === null ? tr('Not reported') : <Num value={m.ttft} format={dur}/>}/>
        <Row label={tr("Turns / tool calls")} value={<><Num value={m.turns} format={int}/> / <Num value={m.steps} format={int}/></>}/>
      </Section>
    </Chip>
  </div>;
}
