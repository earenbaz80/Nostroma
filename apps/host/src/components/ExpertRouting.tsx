import { localeTag, tr } from '../lib/i18n';
import type { MonitorState, ServeRequest } from '../lib/types';
import { expertShares } from '../lib/expert-routing';

const HISTORY = 12;
const ACTIVE: MonitorState['phase'][] = ['reading', 'thinking', 'generating'];
const ROWS = [
  { key: 'vram', label: 'Graphics memory' },
  { key: 'pcie', label: 'PCIe' },
  { key: 'cpu', label: 'CPU and RAM' },
] as const;

const pct = (share: number) => `${Math.round(share * 100)}%`;
const sourceLabel = (source: ServeRequest['usageSource']) => source === 'demo' ? 'Illustrative' : source === 'reported' ? 'Measured' : source === 'estimated' ? 'Estimated' : 'Unavailable';
const timeLabel = (at: string) => new Date(at).toLocaleTimeString(localeTag(), { hour: '2-digit', minute: '2-digit', second: '2-digit' });

/** Animated diagram of where the routed experts of recent requests were served. */
export function ExpertRouting({ requests, phase }: { requests: ServeRequest[]; phase: MonitorState['phase'] }) {
  const routed = requests.flatMap(request => {
    const shares = expertShares(request.hitRate, request.pcieShare);
    return shares ? [{ request, shares }] : [];
  });
  const latest = routed[0];
  const history = routed.slice(0, HISTORY).reverse();
  const live = ACTIVE.includes(phase);
  const source = sourceLabel(latest?.request.usageSource);

  return <section className="mon-panel mon-experts" aria-label={tr("Expert routing")} data-live={live ? 'true' : 'false'}>
    <span className="mon-spine" aria-hidden="true">{tr("Experts")}</span>
    <div className="mon-panel__head">
      <div><span className="mon-eyebrow">{tr("Experts")}</span><h2>{tr("Expert routing")}</h2></div>
      <span className="mon-source" data-source={source}>{tr(source)}</span>
    </div>
    {latest ? <>
      <p className="mon-experts__lede small muted">{tr("Share of routed experts in the latest request. Each small bar is a finished request, newest on the right.")}</p>
      <div className="mon-experts__body">
        <div className="mon-experts__streams">
          <div className="mon-experts__caption"><span>{tr("Latest request")}</span><time dateTime={latest.request.at}>{timeLabel(latest.request.at)}</time></div>
          {ROWS.map(({ key, label }) =>
            <div className="mon-exp-stream" key={key} data-kind={key}>
              <span className="mon-exp-stream__label">{tr(label)}</span>
              <div className="mon-exp-stream__track" aria-hidden="true">
                <i className="mon-exp-stream__fill" style={{ transform: `scaleX(${latest.shares[key]})` }}>
                  <b className="mon-exp-stream__pulse"/>
                </i>
              </div>
              <strong className="num">{pct(latest.shares[key])}</strong>
            </div>)}
        </div>
        <div className="mon-experts__bars">
          <div className="mon-experts__caption"><span>{tr("Recent requests")}</span><span>{history.length}</span></div>
          <div className="mon-exp-bars" role="list" aria-label={tr("Recent requests")}>
            {history.map(({ request, shares }) => {
              const label = `${timeLabel(request.at)} · ${tr("VRAM")} ${pct(shares.vram)} · ${tr("PCIe")} ${pct(shares.pcie)} · ${tr("CPU")} ${pct(shares.cpu)}`;
              return <div className="mon-exp-bar" role="listitem" key={request.id} title={label} aria-label={label}>
                <i className="mon-exp-bar__cpu" aria-hidden="true" style={{ height: `${shares.cpu * 100}%` }}/>
                <i className="mon-exp-bar__pcie" aria-hidden="true" style={{ height: `${shares.pcie * 100}%` }}/>
                <i className="mon-exp-bar__vram" aria-hidden="true" style={{ height: `${shares.vram * 100}%` }}/>
              </div>;
            })}
          </div>
        </div>
      </div>
    </> : <p className="mon-experts__empty small muted">{tr("No expert routing reported yet. Figures appear after the first request finishes.")}</p>}
  </section>;
}
