import type { SessionAgent } from './types';

const statuses = new Set(['working', 'completed', 'failed', 'queued', 'cancelled']);
const metric = (value: unknown, fallback = 0) => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback;

/** Merge partial agent frames without replacing other agents or their readings. */
export function updateAgent(agents: SessionAgent[], frame: unknown, now = Date.now()): SessionAgent[] {
  if (!frame || typeof frame !== 'object') return agents;
  const next = frame as Record<string, unknown>;
  if (typeof next.id !== 'string' || !next.id.trim()) return agents;
  const previous = agents.find(a => a.id === next.id);
  const at = metric(next.updatedAt, now);
  if (previous?.updatedAt && at < previous.updatedAt) return agents;
  const previousDuration = (previous?.durationMs ?? 0) + (previous?.status === 'working' && previous.updatedAt ? Math.max(0, at - previous.updatedAt) : 0);
  const text = (value: unknown, fallback: string | undefined) => typeof value === 'string' ? value : fallback;
  const steps = Array.isArray(next.steps)
    ? next.steps.filter(s => s && typeof s === 'object').map(s => {
      const step = s as Record<string, unknown>;
      return { ...(typeof step.verb === 'string' && step.verb ? { verb: step.verb } : {}), ...(typeof step.target === 'string' && step.target ? { target: step.target } : {}) };
    })
    : previous?.steps;
  const agent: SessionAgent = {
    id: next.id,
    name: typeof next.name === 'string' ? next.name : previous?.name ?? 'Subagent',
    description: typeof next.description === 'string' ? next.description : previous?.description ?? '',
    status: statuses.has(String(next.status)) ? next.status as SessionAgent['status'] : previous?.status ?? 'queued',
    durationMs: metric(next.durationMs, previousDuration),
    tokens: metric(next.tokens, previous?.tokens),
    updatedAt: at,
    startedAt: metric(next.startedAt, previous?.startedAt ?? at),
    ...(text(next.task, previous?.task) ? { task: text(next.task, previous?.task) } : {}),
    ...(text(next.closing, previous?.closing) ? { closing: text(next.closing, previous?.closing) } : {}),
    ...(text(next.failure, previous?.failure) ? { failure: text(next.failure, previous?.failure) } : {}),
    ...(text(next.branch, previous?.branch) ? { branch: text(next.branch, previous?.branch) } : {}),
    ...(steps?.length ? { steps } : {}),
  };
  return previous ? agents.map(a => a.id === agent.id ? agent : a) : [...agents, agent];
}

export const runningAgents = (agents: SessionAgent[]) => agents.filter(a => a.status === 'working').length;

/** A page that was closed or reloaded holds no live helper: a saved row still "working" is shown as stopped until a newer frame says otherwise
 *  (updateAgent takes any frame newer than the row's own time, so a helper that really runs comes back by itself). #4218. */
export const settleAgents = (agents: SessionAgent[] | undefined): SessionAgent[] | undefined =>
  agents?.some(a => a.status === 'working') ? agents.map(a => a.status === 'working' ? { ...a, status: 'cancelled' as const } : a) : agents;
