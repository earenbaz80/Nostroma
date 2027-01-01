import { tr } from '../lib/i18n';
import { turnSummary } from '../lib/turn-summary';
import type { ChatMessage, SessionAgent } from '../lib/types';
import { Icon, type IconName } from './ui';

const helperStates: Record<SessionAgent['status'], { label: string; icon: IconName }> = {
  working: { label: 'In progress', icon: 'clock' }, completed: { label: 'Completed', icon: 'check' },
  failed: { label: 'Failed', icon: 'error' }, queued: { label: 'Queued', icon: 'clock' }, cancelled: { label: 'Cancelled', icon: 'x' },
};

/**
 * The summary at the end of a finished reply: what it did, the files it
 * touched, each project check with its outcome, and the helpers it started.
 * The file cards, check cards and helper rows above keep their own details.
 */
export function TurnSummary({ message, helpers }: { message: ChatMessage; helpers?: SessionAgent[] }) {
  const data = turnSummary(message, helpers);
  if (!data) return null;
  const { actions, files, checks, helpers: agents } = data;
  const failed = checks.some(c => !c.passed && !c.denied) || agents.some(a => a.status === 'failed');
  return <section className="turnsummary" aria-label={tr('Result')} data-checks={checks.length ? checks.some(c => !c.passed && !c.denied) ? 'failed' : 'passed' : undefined} data-failed={failed || undefined}>
    <div className="turnsummary__head"><Icon name={failed ? 'error' : 'check'} size={15}/><strong>{tr('Result')}</strong></div>
    <div className="turnsummary__grid">
      {actions.length ? <div className="turnsummary__block">
        <span className="turnsummary__label">{tr('What it did')}</span>
        <ul className="turnsummary__actions">
          {actions.map((a, i) => <li key={i}><span>{tr(a.verb)}{a.count > 1 ? ` ×${a.count}` : ''}</span>{a.target ? <code title={a.target}>{a.target}</code> : null}</li>)}
        </ul>
      </div> : null}
      {files.length ? <div className="turnsummary__block">
        <span className="turnsummary__label">{tr('Files')}</span>
        <ul className="turnsummary__files">
          {files.map(path => <li key={path}><code title={path}>{path}</code></li>)}
        </ul>
      </div> : null}
      {checks.length ? <div className="turnsummary__block">
        <span className="turnsummary__label">{tr('Checks')}</span>
        <ul className="turnsummary__checks">
          {checks.map(c => <li key={c.id} data-passed={c.passed ? 'true' : 'false'} data-denied={c.denied || undefined}>
            <Icon name={c.passed ? 'check' : 'x'} size={13}/>
            <code title={tr(c.label)}>{tr(c.label)}</code>
            <span>{c.passed ? tr('Passed') : c.denied ? tr('Denied') : tr('Check failed')}{!c.passed && !c.denied && c.exitCode != null ? ` (${c.exitCode})` : ''}</span>
          </li>)}
        </ul>
      </div> : null}
      {agents.length ? <div className="turnsummary__block">
        <span className="turnsummary__label">{tr('Subagents')}</span>
        <ul className="turnsummary__helpers">
          {agents.map(a => {
            const state = helperStates[a.status] ?? helperStates.queued;
            return <li key={a.id} data-status={a.status}>
              <Icon name={state.icon} size={13}/>
              <span>{a.name}</span>
              <span className="turnsummary__helper-state">{tr(state.label)}</span>
            </li>;
          })}
        </ul>
      </div> : null}
    </div>
  </section>;
}
