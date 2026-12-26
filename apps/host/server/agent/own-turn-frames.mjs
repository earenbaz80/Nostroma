/**
 * Frame emission for one own agent turn: buffers the text, thinking and tool cards a page needs
 * for a later attach, remembers the terminal frame, and forwards each frame to the current page
 * token. A page that attaches again gets the start frame, the buffer and the live frames.
 */
import { startFrame } from './events.mjs';

export function createTurnFrames({ onFrame, signal } = {}) {
  const capture = { content: '', reasoning: '', cards: new Map(), terminal: null };
  let skillsUsed = null;
  let attachToken = { send: frame => { try { onFrame?.(frame); } catch { /* page gone */ } }, open: !signal?.aborted };
  const initialToken = attachToken;
  if (signal) {
    if (signal.aborted) initialToken.open = false;
    else signal.addEventListener('abort', () => { if (attachToken === initialToken) initialToken.open = false; }, { once: true });
  }
  const emit = frame => {
    if (frame.type === 'delta' && !frame.own && frame.text) {
      if (capture.content.length < 4_000_000) capture.content += frame.text;
    } else if (frame.type === 'reasoning' && frame.text) {
      if (capture.reasoning.length < 2_000_000) capture.reasoning += frame.text;
    } else if (frame.type === 'agent-tool' && frame.tool) {
      capture.cards.set(frame.tool.id, frame.tool);
    } else if (frame.type === 'done' || frame.type === 'error') {
      capture.terminal = frame;
    }
    const token = attachToken;
    if (token.open) {
      try { token.send(frame); } catch { if (attachToken === token) token.open = false; }
    }
    if (frame.type === 'agent-tool' && frame.tool && skillsUsed) skillsUsed.card(frame.tool);
  };
  const sendTo = (token, frame) => {
    if (!token.open) return;
    try { token.send(frame); } catch { token.open = false; }
  };
  function reattach({ turn, requestId, onFrame: nextFrame, signal: again } = {}) {
    const token = { send: nextFrame, open: typeof nextFrame === 'function' };
    attachToken = token;
    if (again) {
      if (again.aborted) token.open = false;
      else again.addEventListener('abort', () => { if (attachToken === token) token.open = false; }, { once: true });
    }
    const raw = frame => sendTo(token, frame);
    raw(startFrame({
      model: turn.model, contextMax: turn.contextMax, mode: turn.mode,
      sessionId: turn.sessionId, requestId, remoteModel: turn.remoteModel,
      resumed: true, planning: turn.planning,
    }));
    raw({ type: 'resync', content: capture.content, reasoning: capture.reasoning });
    for (const card of capture.cards.values()) raw({ type: 'agent-tool', tool: card });
    for (const [callId, items] of turn.questions) raw({ type: 'agent-question', callId, questions: items });
  }
  return { capture, emit, reattach, setSkillsUsed: value => { skillsUsed = value; } };
}
