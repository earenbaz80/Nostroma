import {localeTag} from '../lib/i18n';
import { tr } from '../lib/i18n';
import { useMemo, useState } from 'react';
import { StartScreen } from './StartScreen';
import { useNative } from '../lib/native';
import { useStore } from '../lib/store';
import { tokens } from '../lib/format';
import { calendarDays, usageDashboard, type UsagePeriod } from '../lib/usage-dashboard';
/* The overview draws the days as one line, not as a grid of squares, and the whole panel uses the theme's
   accent instead of a palette of blues: it should not read like the activity board of the interface it
   replaced. Every label here is a string the app already translates. */
const CHART_W = 700, CHART_H = 96, CHART_PAD = 6;
export function UsageDashboard({ loaded, onAsk, onMission }: {
    loaded: boolean;
    onAsk: () => void;
    onMission: () => void;
}) {
    const native = useNative(), remoteModel = useStore(s => s.remoteModel);
    const canChat = loaded || !!remoteModel || !!native?.instances.some(i => i.id === native.defaultId && i.status === 'ready');
    const sessions = useStore(s => s.sessions), library = useStore(s => s.library);
    const [tab, setTab] = useState<'overview' | 'models'>('overview'), [period, setPeriod] = useState<UsagePeriod>('all'), [expanded, setExpanded] = useState(false);
    const now = new Date();
    const usage = useMemo(() => usageDashboard(sessions, period), [sessions, period]);
    const label = (id: string | null) => library?.variants.find(v => v.id === id)?.family ?? id ?? '—';
    /* An unmatched id can carry its quant after a separator. Split it, so the quant is drawn as the small tag the other
       rows use, and a phone can wrap the name without leaving the separator alone at the end of a line. */
    const splitQuant = (text: string) => {
        const cut = text.lastIndexOf(' · ');
        return cut > 0 ? [text.slice(0, cut), text.slice(cut + 3)] as const : [text, null] as const;
    };
    const quant = (id: string) => library?.variants.find(v => v.id === id)?.quant ?? null;
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    const earliest = [...usage.days.keys()].sort()[0];
    const earliestDate = earliest ? new Date(`${earliest}T00:00:00`) : null;
    const span = period === '7d' ? 7 : period === '30d' ? 30 : earliestDate ? (Date.UTC(start.getFullYear(), start.getMonth(), start.getDate()) - Date.UTC(earliestDate.getFullYear(), earliestDate.getMonth(), earliestDate.getDate())) / 86400000 + 1 : 91;
    start.setDate(start.getDate() - span + 1);
    const chartDays = calendarDays(start, now);
    const maxMessages = Math.max(1, ...[...usage.days.values()].map(d => d.messages));
    const activity = chartDays.map(date => ({ date, n: usage.days.get(date)?.messages ?? 0 }));
    const xOf = (i: number) => CHART_PAD + i * (activity.length > 1 ? (CHART_W - CHART_PAD * 2) / (activity.length - 1) : 0);
    const yOf = (n: number) => CHART_H - CHART_PAD - (n / maxMessages) * (CHART_H - CHART_PAD * 2);
    const line = activity.map((day, i) => `${i ? 'L' : 'M'}${xOf(i).toFixed(1)} ${yOf(day.n).toFixed(1)}`).join(' ');
    const area = `${line} L${xOf(activity.length - 1).toFixed(1)} ${CHART_H} L${xOf(0).toFixed(1)} ${CHART_H} Z`;
    const peakIndex = activity.reduce((best, day, i) => day.n > activity[best].n ? i : best, 0);
    const peakDay = activity[peakIndex];
    const dateLabel = (key: string) => new Date(`${key}T00:00:00`).toLocaleDateString(localeTag(), { month: 'short', day: 'numeric' });
    const peak = usage.peakHour === null ? '—' : new Date(2026, 0, 1, usage.peakHour).toLocaleTimeString(localeTag(), { hour: 'numeric', minute: '2-digit' });
    const firstChat = !sessions.some(s => !s.showcase && s.messages.some(m => m.role === 'user' && !m.example && !m.timeSkipId));
    if (firstChat && canChat)
        return <StartScreen onAsk={onAsk} onMission={onMission}/>;
    const figures = [{ label: 'Sessions', value: usage.sessions.toLocaleString(localeTag()) }, { label: 'Messages', value: usage.messages.toLocaleString(localeTag()) }, { label: 'Total tokens', value: tokens(usage.total) }];
    return <section className="usage-home" aria-label={tr("Usage dashboard")}>
    <StartScreen onAsk={onAsk} onMission={onMission}/>
    <div className="usage-card">
      <div className="usage-card__toolbar">
        <div className="usage-card__tabs" role="tablist" aria-label={tr("Usage view")}>{tr((['overview', 'models'] as const).map(v => <button key={v} role="tab" id={`usage-tab-${v}`} aria-controls="usage-content" aria-selected={tab === v} tabIndex={tab === v ? 0 : -1} onKeyDown={e => {
                if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
                    e.preventDefault();
                    const next = e.key === 'Home' ? 'overview' : e.key === 'End' ? 'models' : tab === 'overview' ? 'models' : 'overview';
                    setTab(next);
                    document.getElementById(`usage-tab-${next}`)?.focus();
                }
            }} onClick={() => setTab(v)}>{tr(v === 'overview' ? 'Overview' : 'Models')}</button>))}</div>
        <div className="usage-period" role="group" aria-label={tr("Usage period")}>{tr((['all', '30d', '7d'] as const).map(v => <button key={v} aria-pressed={period === v} onClick={() => setPeriod(v)}>{tr(v === 'all' ? 'All' : v)}</button>))}</div>
      </div>
      <div id="usage-content" role="tabpanel" aria-labelledby={`usage-tab-${tab}`}>
        {tr(tab === 'overview' ? <>
          <dl className="usage-figures">{tr(figures.map(stat => <div key={stat.label}><dt>{tr(stat.label)}</dt><dd title={tr(stat.value)}>{tr(stat.value)}</dd></div>))}</dl>
          <dl className="usage-facts">
            <div><dt>{tr('Active days')}</dt><dd>{tr(usage.activeDays.toLocaleString(localeTag()))}</dd></div>
            <div><dt>{tr('Peak hour')}</dt><dd>{tr(peak)}</dd></div>
            <div><dt>{tr('Favorite model')}</dt><dd title={tr(label(usage.favorite))}>{tr(label(usage.favorite))}</dd></div>
          </dl>
          <div className="usage-rhythm">
            <svg viewBox={`0 0 ${CHART_W} ${CHART_H}`} role="img" aria-label={tr("Daily message activity. {0} active days in this period.", [usage.activeDays])}>
              <path className="usage-rhythm__area" d={area}/>
              <path className="usage-rhythm__line" d={line}/>
              {peakDay.n ? <circle className="usage-rhythm__peak" cx={xOf(peakIndex)} cy={yOf(peakDay.n)} r="3.4"><title>{tr(`${dateLabel(peakDay.date)}: ${peakDay.n} messages`)}</title></circle> : null}
            </svg>
            <div className="usage-rhythm__foot"><span>{tr(dateLabel(activity[0].date))} – {tr(dateLabel(activity[activity.length - 1].date))}</span><span>{tr('Messages')} {'\u00B7'} {tr(usage.messages.toLocaleString(localeTag()))}</span></div>
          </div>
        </> : <>
          {tr(usage.models.length ? <div className="usage-rank">{tr(usage.models.slice(0, expanded ? undefined : 6).map(model => {
            const [family, inId] = splitQuant(label(model.id));
            const share = (model.input + model.output) / Math.max(1, usage.total) * 100, variant = quant(model.id) ?? inId;
            return <div className="usage-rank__row" key={model.id}>
              <span className="usage-rank__name">{tr(family)}{variant ? <small>{tr(variant)}</small> : null}</span>
              <span className="usage-rank__pct">{tr(share.toFixed(1))}%</span>
              <span className="usage-rank__track" aria-hidden="true"><i style={{ width: `${Math.max(1.5, share)}%` }}/></span>
              <span className="usage-rank__meta">{tr(tokens(model.input))}{tr(" in \u00B7 ")}{tr(tokens(model.output))}{tr(" out")}</span>
            </div>;
          }))}{tr(usage.models.length > 6 ? <button className="usage-show-more" onClick={() => setExpanded(v => !v)}>{tr(expanded ? 'Show less' : `Show ${usage.models.length - 6} more`)}</button> : null)}</div> : <p className="usage-empty muted">{tr("No reported model usage in this period.")}</p>)}
        </>)}
      </div>
    </div>
  </section>;
}
