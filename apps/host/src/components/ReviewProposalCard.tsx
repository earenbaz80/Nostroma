import { useState } from 'react';
import { Btn, ErrorNotice, Icon } from './ui';
import { tr } from '../lib/i18n';
import { pushToast, saveMemoryNote, saveProposedSkill, setToolProposalState } from '../lib/store';
import type { ChatMessage, ToolCall, ToolProposal } from '../lib/types';

export type ProposalTool = ToolCall & { proposal: ToolProposal };

/**
 * The suggestions a finished answer shows. A call still running, or one the person dismissed, never draws a card:
 * the end-of-turn review asks only after the turn has ended, and its suggestion never comes back.
 */
export function visibleProposals(message: Pick<ChatMessage, 'streaming' | 'tools'>): ProposalTool[] {
  if (message.streaming) return [];
  return (message.tools ?? []).filter((tool): tool is ProposalTool =>
    !!tool.proposal && tool.state === 'done' && tool.proposalState !== 'dismissed');
}

/**
 * A suggestion the end-of-turn review made. Nothing was written when the tool ran: Save writes the note or the
 * skill, and Dismiss only hides the card.
 */
export function ReviewProposalCard({ sessionId, messageId, tool }: {
  sessionId: string;
  messageId: string;
  tool: ProposalTool;
}) {
  const proposal = tool.proposal;
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const memory = proposal.kind === 'memory';
  const title = memory ? 'What Nono remembers' : 'Skills';
  async function save() {
    setBusy(true);
    setError('');
    try {
      if (memory) await saveMemoryNote(proposal.text);
      else await saveProposedSkill({ name: proposal.name, description: proposal.description, instructions: proposal.instructions });
      setToolProposalState(sessionId, messageId, tool.id, 'saved');
      pushToast('success', tr('Saved'), memory ? undefined : tr('It is off until you turn it on.'));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  return <section className="st-card review-proposal" aria-label={tr(title)}>
    <div className="review-proposal__head"><Icon name={memory ? 'memory' : 'skills'} size={18}/><strong>{tr(title)}</strong></div>
    {memory
      ? <p>{proposal.text}</p>
      : <><p className="review-proposal__name">{proposal.name}</p><p className="small muted">{proposal.description}</p><details className="review-proposal__steps"><summary>{tr('Instructions')}</summary><pre>{proposal.instructions}</pre></details></>}
    {error ? <ErrorNotice message={error}/> : null}
    {tool.proposalState === 'saved'
      ? <p className="small review-proposal__saved" role="status"><Icon name="check" size={14}/>{tr('Saved')}</p>
      : <div className="row"><Btn size="sm" variant="primary" disabled={busy} onClick={() => void save()}>{tr(busy ? 'Saving…' : 'Save')}</Btn><Btn size="sm" disabled={busy} onClick={() => setToolProposalState(sessionId, messageId, tool.id, 'dismissed')}>{tr('Dismiss')}</Btn></div>}
  </section>;
}
