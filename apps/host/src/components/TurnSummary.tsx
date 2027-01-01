import { tr } from '../lib/i18n';
import { turnSummary } from '../lib/turn-summary';
import type { ChatMessage } from '../lib/types';
import { Icon } from './ui';

/**
 * The summary at the end of a finished reply: what it did, the files it
 * touched, and each project check with its outcome. The file cards and check
 * cards above keep their own details.
 */
export function TurnSummary({ message }: { message: ChatMessage }) {
  const data = turnSummary(message);
  if (!data) return null;
  const { actions, files, checks } = data;
  const failed = checks.some(c => !c.passed && !c.denied);
  return <section className="turnsummary" aria-label={tr('Result')} data-checks={checks.length ? failed ? 'failed' : 'passed' : undefined}>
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
    </div>
  </section>;
}
