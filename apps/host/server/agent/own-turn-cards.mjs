/**
 * Tool call cards, trace rows and result shaping for one own agent turn.
 * The factory keeps the two flags the turn needs at closeout (anyCard and toolsRan) and owns
 * none of the model or session state.
 */
import { NO_CARD, parseArguments, presentTool, toolVerb } from './events.mjs';
import { SHELL_TOOLS } from './gate-policy.mjs';
import { hashResult } from './own-guardrails.mjs';
import { shapeToolResult } from './own-budget.mjs';
import { redact } from './redact.mjs';
import { parseObject, redactCard, toolCardText } from './own-loop-support.mjs';

export function createTurnCards({
  emit, traces, sessionId, chatId, requestId, secrets, getRound, now,
  tracker, noteTouchedPath, noteDeliverable, guardCard, dataDir, getResultBudget,
}) {
  let anyCard = false;
  let toolsRan = false;

  const showRunning = call => {
    const previewArgs = parseArguments(call.argsText);
    call.card = redactCard({ ...presentTool({ callId: call.id, name: call.name, args: previewArgs }), state: 'running' }, secrets);
    call.cardStartedAt = now();
    if (NO_CARD.has(call.name)) return;
    anyCard = true;
    emit({ type: 'agent-tool', tool: call.card });
  };

  const showProposed = (call, reason) => {
    const safeReason = redact(reason, secrets);
    const card = { ...call.card, state: 'proposed', effect: safeReason, verb: toolVerb(call.name, 'proposed') };
    call.card = card;
    if (!NO_CARD.has(call.name)) emit({ type: 'agent-tool', tool: card });
  };

  const showApproved = call => {
    const card = { ...call.card, state: 'running', approved: true, verb: toolVerb(call.name, 'running') };
    call.card = card;
    if (!NO_CARD.has(call.name)) emit({ type: 'agent-tool', tool: card });
  };

  const showDenied = (call, text) => {
    traces.record(sessionId, { kind: 'tool', chatId, requestId, round: getRound(), callId: call.id, name: call.name, state: 'denied', durationMs: Math.max(0, now() - (call.cardStartedAt || now())) });
    const card = {
      ...call.card, state: 'denied', result: redact(text, secrets), verb: toolVerb(call.name, 'denied'),
      durationMs: Math.max(0, now() - call.cardStartedAt),
    };
    call.card = card;
    if (!NO_CARD.has(call.name)) emit({ type: 'agent-tool', tool: card });
    guardCard(card);
  };

  const showFinished = call => {
    const { failed, text } = toolCardText(call.result);
    const state = failed ? 'error' : 'done';
    const parsedResult = parseObject(call.result);
    const exitCode = Number.isInteger(call.rawExitCode) ? call.rawExitCode
      : Number.isInteger(parsedResult?.exitCode) ? parsedResult.exitCode : null;
    traces.record(sessionId, { kind: 'tool', chatId, requestId, round: getRound(), callId: call.id, name: call.name, state, ...(exitCode == null ? {} : { exitCode }), durationMs: Math.max(0, now() - (call.cardStartedAt || now())) });
    const card = {
      ...call.card, state, verb: toolVerb(call.name, state), result: redact(text, secrets),
      durationMs: Math.max(0, now() - call.cardStartedAt),
    };
    call.card = card;
    const made = [];
    if (state === 'done' && (call.name === 'write' || call.name === 'edit')) {
      noteTouchedPath(call.card.args?.file_path ?? call.card.args?.path ?? call.prepared?.args?.file_path ?? call.prepared?.args?.path);
      try {
        const one = tracker.check(call.card.args?.file_path ?? call.card.args?.path, { explicit: true });
        if (one) made.push(one);
      } catch { /* no deliverable */ }
    } else if (state === 'done' && call.name === 'present') {
      const result = parseObject(call.result);
      const listed = Array.isArray(result?.files) ? result.files : (Array.isArray(call.card.args?.files) ? call.card.args.files : []);
      for (const file of listed) {
        const rawPath = typeof file === 'string' ? file : file?.path;
        if (typeof rawPath !== 'string' || !rawPath) continue;
        try {
          const one = tracker.present(rawPath);
          if (one) made.push(one);
        } catch { /* no deliverable */ }
      }
    }
    if (!NO_CARD.has(call.name)) emit({ type: 'agent-tool', tool: card });
    for (const one of made) { noteDeliverable(one); emit(one); }
    if (['done', 'error'].includes(state) && !['read', 'glob', 'grep'].includes(call.name)) toolsRan = true;
    guardCard(card);
  };

  const finalizeResult = (call, raw) => {
    if (SHELL_TOOLS.has(call.name)) {
      const parsed = parseObject(raw);
      call.rawExitCode = Number.isInteger(parsed?.exitCode) ? parsed.exitCode : null;
    }
    let content = raw;
    if (call.name === 'subagent' || call.name === 'subagent_fork' || call.name === 'list_subagent_models') {
      try { const parsed = JSON.parse(raw); if (typeof parsed === 'string') content = parsed; } catch { /* keep the raw text */ }
    }
    const rawText = String(content);
    call.guardHash = hashResult(rawText);
    call.guardChars = rawText.length;
    const resultBudget = getResultBudget();
    const shaped = shapeToolResult(content, {
      dataDir, sessionId, callId: call.id,
      resultLimit: resultBudget.resultLimit, previewChars: resultBudget.previewChars,
    });
    call.result = shaped.content;
    call.budget = { chars: shaped.chars, spillPath: shaped.spillPath };
    return call.result;
  };

  return {
    showRunning, showProposed, showApproved, showDenied, showFinished, finalizeResult,
    get anyCard() { return anyCard; },
    get toolsRan() { return toolsRan; },
  };
}
