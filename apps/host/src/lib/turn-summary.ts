import type { SessionAgent, ToolCall } from './types';

export interface TurnSummaryAction { verb: string; target: string; count: number }
export interface TurnSummaryCheck { id: string; label: string; passed: boolean; denied: boolean; exitCode: number | null }
export interface TurnSummaryHelper { id: string; name: string; status: SessionAgent['status'] }
export interface TurnSummaryData { actions: TurnSummaryAction[]; files: string[]; checks: TurnSummaryCheck[]; helpers: TurnSummaryHelper[] }

const checkPassed = (t: ToolCall) => t.projectCheckRan === true && t.projectCheckPassed === true && t.projectCheckExitCode === 0;

/**
 * What a finished reply left, in one place: the actions it took (one row per
 * verb and target, with a count when it repeated), the files it touched, each
 * project check with its outcome, and the helpers it started with their state.
 * Never the words of the reply. Returns null for a reply with nothing to sum up.
 */
export function turnSummary(
  message: { tools?: ToolCall[]; deliverables?: { path?: string }[] } | undefined | null,
  helpers?: SessionAgent[] | null,
): TurnSummaryData | null {
  if (!message) return null;
  const tools = message.tools ?? [];
  const seen = new Map<string, TurnSummaryAction>();
  for (const t of tools) {
    if (t.projectCheck || t.proposal) continue;
    const verb = t.verb ?? t.name;
    const target = t.target ?? '';
    if (!verb) continue;
    const key = `${verb}\u0000${target}`;
    const found = seen.get(key);
    if (found) found.count += 1;
    else seen.set(key, { verb, target, count: 1 });
  }
  const actions = [...seen.values()].slice(0, 8);
  const files = [...new Set((message.deliverables ?? []).map(d => d.path).filter((p): p is string => !!p))];
  const checks: TurnSummaryCheck[] = tools.filter(t => t.projectCheck === true).map(t => ({
    id: t.id,
    label: t.target || t.verb || t.name || 'Checks',
    passed: checkPassed(t),
    denied: t.state === 'denied',
    exitCode: typeof t.projectCheckExitCode === 'number' ? t.projectCheckExitCode : null,
  }));
  const rows: TurnSummaryHelper[] = (helpers ?? [])
    .filter(h => h && typeof h.id === 'string' &&!!h.id)
    .map(h => ({
      id: h.id,
      name: typeof h.name === 'string' && h.name.trim() ? h.name.trim() : 'Helper',
      status: h.status,
    }));
  return actions.length || files.length || checks.length || rows.length
    ? { actions, files, checks, helpers: rows }
    : null;
}
