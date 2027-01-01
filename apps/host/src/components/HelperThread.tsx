import { useEffect, useState } from 'react';
import { tr } from '../lib/i18n';
import { Icon, type IconName } from './ui';
import { compactTokens, elapsed } from '../lib/chat-metrics';
import type { SessionAgent } from '../lib/types';

const states: Record<SessionAgent['status'], { label: string; icon: IconName }> = {
  working: { label: 'In progress', icon: 'clock' }, completed: { label: 'Completed', icon: 'check' },
  failed: { label: 'Failed', icon: 'error' }, queued: { label: 'Queued', icon: 'clock' }, cancelled: { label: 'Cancelled', icon: 'x' },
};

/**
 * One helper's work inside the thread: a collapsed row with its name, state,
 * what it is doing and its figures; opened, it shows the task it was given,
 * what it did, its branch and how it ended. It sits under the reply it worked
 * for, so the conversation shows who did what.
 */
export function HelperThreadRow({ agent: a }: { agent: SessionAgent }) {
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (a.status !== 'working') return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [a.status, a.id]);
  const state = states[a.status] ?? states.queued;
  const duration = a.durationMs + (a.status === 'working' ? Math.max(0, now - (a.updatedAt ?? now)) : 0);
  const detail = a.closing || a.failure;
  return <div className="helper-row" data-status={a.status} data-helper={a.id}>
    <button type="button" className="helper-row__line" aria-expanded={open} onClick={() => setOpen(v => !v)}>
      <span className="helper-row__dot" aria-hidden="true"/>
      <span className="helper-row__name"><strong title={a.name}>{a.name}</strong><span className="helper-row__status">{tr(state.label)}</span></span>
      <span className="helper-row__desc" title={a.description}>{a.description}</span>
      <span className="helper-row__metrics"><span>{tr(compactTokens(a.tokens))}{tr(' tok')}</span><span>{tr(elapsed(duration))}</span></span>
      <Icon name="chevron" size={14} className={open ? 'is-open' : ''}/>
    </button>
    {open ? <div className="helper-row__detail">
      {a.task ? <p><b>{tr('Task')}</b><span>{a.task}</span></p> : null}
      {a.steps?.length ? <div className="helper-row__steps"><b>{tr('What it did')}</b><ul>
        {a.steps.map((s, i) => <li key={i}><span>{tr(s.verb || 'Using a tool')}</span>{s.target ? <code title={s.target}>{s.target}</code> : null}</li>)}
      </ul></div> : null}
      {detail ? <p><b>{tr('Result')}</b><span>{a.failure || a.closing}</span></p> : null}
      {a.branch ? <p><b>{tr('Branch')}</b><code>{a.branch}</code></p> : null}
      <p className="helper-row__statusline"><Icon name={state.icon} size={13}/><span>{tr(state.label)} · {tr(elapsed(a.durationMs))} · {tr(compactTokens(a.tokens))}{tr(' tokens')}</span></p>
    </div> : null}
  </div>;
}
