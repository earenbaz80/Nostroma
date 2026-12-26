/**
 * Goals for Nostroma's own agent loop.
 *
 * One unfinished goal per chat: the goal runs one model round at a time until the model
 * marks it complete, the round limit blocks it, or the person pauses, edits or clears it.
 * The goal state lives in <dataDir>/agent/own/goals.json, separate from the session records.
 *
 * The public view matches what the Harness bridge sends to the page and the goal bar:
 * { objective, phase, round, maxRounds, blocked? }.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { replaceFileSync } from '../atomic-write.mjs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

/** Round limit when a goal does not name one (the Harness's own default). */
export const GOAL_DEFAULT_ROUNDS = 256;
/** Longest objective a goal keeps. */
export const GOAL_TEXT_LIMIT = 4000;

const PHASES = new Set(['active', 'paused', 'complete', 'blocked']);

const goalError = (message, code) => Object.assign(new Error(message), { code });

/** A goal that stopped by itself, in words (same wording as the bridge). */
export function plainBlocker(reason) {
  if (!reason) return 'it could not go on.';
  if (reason.code === 'round-limit') return 'it worked for the most steps it was allowed. Type /goal clear, then start a new goal to go on.';
  return String(reason.message ?? 'it could not go on.');
}

/** What a goal run says when it ends. */
export function goalEnding(view) {
  if (view.phase === 'complete') return '\n\n*The goal is complete.*';
  if (view.phase === 'blocked') return `\n\n*The goal stopped: ${view.blocked ?? plainBlocker(view.blockedReason)}*`;
  if (view.phase === 'paused') return '\n\n*The goal is paused. Type /goal resume to go on.*';
  return '';
}

/** A goal request that could not run, as a sentence. */
export function plainGoalError(e) {
  const message = String(e?.message ?? e);
  if (/already|unfinished|current goal/i.test(message)) return 'This chat already has a goal that is not finished. Type /goal edit to change it, /goal clear to remove it, or /goal to see it.';
  if (/GOAL_NONE|no goal/i.test(message) || e?.code === 'goal-none') return 'There is no goal to continue. Start one with /goal followed by what you want done.';
  if (/objective/i.test(message)) return 'A goal needs a few words about what you want done, for example: /goal make every test pass.';
  return 'The goal could not be changed right now. Try again in a moment.';
}

/** The goal as the page and the goal bar see it, or null. */
export function goalView(record) {
  if (!record) return null;
  const phase = PHASES.has(record.phase) ? record.phase : 'blocked';
  return {
    objective: String(record.objective ?? ''),
    phase,
    round: record.roundsStarted ?? 0,
    maxRounds: record.maxGoalRounds ?? null,
    ...(phase === 'blocked' ? { blocked: plainBlocker(record.blockedReason) } : {}),
  };
}

/** The goal's state in plain words (public view). */
export function describeGoal(view) {
  if (!view) return 'No goal is set. Start one with /goal followed by what you want done.';
  const what = `"${view.objective}"`;
  if (view.phase === 'active') return `Working on the goal ${what}.`;
  if (view.phase === 'paused') return `The goal ${what} is paused. Type /goal resume to go on.`;
  if (view.phase === 'complete') return `The goal ${what} is complete.`;
  return `The goal ${what} stopped: ${view.blocked ?? 'it could not go on.'}`;
}

/** The prompt for one goal round. The objective stays in the prompt so a plan step's own words reach the model. */
export function goalRoundPrompt(objective, round, maxRounds) {
  const limit = Number.isInteger(maxRounds) && maxRounds > 0 ? ` of ${maxRounds}` : '';
  return `Work on this goal: ${objective}\n\nThis is round ${round}${limit}. Do the next useful step now. Use get_goal to read the goal's id and revision, and call update_goal with action "complete" only when the whole goal is done.`;
}

const cleanObjective = value => {
  const text = String(value ?? '').trim().slice(0, GOAL_TEXT_LIMIT);
  if (!text) throw goalError('A goal needs a few words about what you want done. The objective is empty.', 'goal-text');
  return text;
};

const cleanRounds = value => {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 1) return null;
  return Math.min(Math.floor(n), 100000);
};

const errorMessage = e => String(e?.message ?? e);

export function createOwnGoals(dir) {
  const file = join(dir, 'goals.json');
  const load = () => {
    if (!existsSync(file)) return {};
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    } catch { /* corrupt state is treated as empty */ }
    return {};
  };
  const records = load();
  for (const record of Object.values(records)) {
    if (!record || typeof record !== 'object') continue;
    // After a restart an active goal stays disarmed until /goal resume.
    if (record.phase === 'active') record.activation = 'disarmed';
  }
  const persist = () => {
    mkdirSync(dir, { recursive: true });
    const temp = `${file}.${randomUUID()}.tmp`;
    writeFileSync(temp, JSON.stringify(records, null, 2));
    replaceFileSync(temp, file);
  };
  const stamp = () => new Date().toISOString();
  const checkRef = (current, ref) => {
    if (!ref || typeof ref !== 'object') return;
    if (ref.id && ref.id !== current.id) throw goalError('The goal changed at the same time. Check it again.', 'goal-changed');
    if (ref.revision != null && Number(ref.revision) !== current.revision) throw goalError('The goal changed at the same time. Check it again.', 'goal-changed');
  };
  const need = chatId => {
    const current = chatId ? records[chatId] : null;
    if (!current) throw goalError('There is no goal in this chat yet.', 'goal-none');
    return current;
  };
  const touch = record => { record.updatedAt = stamp(); persist(); return record; };
  const info = record => record ? {
    id: record.id, revision: record.revision, objective: record.objective, phase: record.phase,
    round: record.roundsStarted ?? 0, maxRounds: record.maxGoalRounds ?? null,
    ...(record.phase === 'blocked' ? { blocked: plainBlocker(record.blockedReason) } : {}),
  } : null;

  return {
    file,
    get(chatId) { return chatId && records[chatId] ? records[chatId] : null; },
    view(chatId) { return goalView(chatId ? records[chatId] : null); },
    info(chatId) { return info(chatId ? records[chatId] : null); },
    isActive(chatId) { return chatId ? records[chatId]?.phase === 'active' : false; },
    create(chatId, { objective, maxGoalRounds = null, maxRounds = null } = {}) {
      const text = cleanObjective(objective);
      const existing = chatId ? records[chatId] : null;
      if (existing && existing.phase !== 'complete') {
        throw goalError('This chat already has a goal that is not finished.', 'goal-unfinished');
      }
      const at = stamp();
      const record = {
        version: 1, id: randomUUID(), revision: 1, objective: text,
        phase: 'active', activation: 'armed', roundsStarted: 0,
        maxGoalRounds: cleanRounds(maxGoalRounds ?? maxRounds),
        blockedReason: null, createdAt: at, updatedAt: at,
      };
      records[chatId] = record;
      persist();
      return record;
    },
    startRound(chatId) {
      const current = chatId ? records[chatId] : null;
      if (!current || current.phase !== 'active' || current.activation !== 'armed') return null;
      current.roundsStarted = (current.roundsStarted ?? 0) + 1;
      current.revision = (current.revision ?? 1) + 1;
      touch(current);
      return current;
    },
    pause(chatId, ref = null) {
      const current = need(chatId);
      checkRef(current, ref);
      if (current.phase === 'active') {
        current.phase = 'paused';
        current.activation = 'disarmed';
        current.revision = (current.revision ?? 1) + 1;
        touch(current);
      }
      return current;
    },
    resume(chatId, ref = null) {
      const current = need(chatId);
      checkRef(current, ref);
      if (current.phase === 'complete') throw goalError('The goal is already complete.', 'goal-complete');
      if (current.phase === 'blocked' && current.blockedReason?.code === 'round-limit') current.roundsStarted = 0;
      current.phase = 'active';
      current.activation = 'armed';
      current.blockedReason = null;
      current.revision = (current.revision ?? 1) + 1;
      touch(current);
      return current;
    },
    edit(chatId, objective, ref = null) {
      const current = need(chatId);
      const text = cleanObjective(objective);
      checkRef(current, ref);
      current.objective = text;
      current.revision = (current.revision ?? 1) + 1;
      touch(current);
      return current;
    },
    clear(chatId, ref = null) {
      const current = need(chatId);
      checkRef(current, ref);
      delete records[chatId];
      persist();
      return true;
    },
    complete(chatId, ref = null) {
      const current = need(chatId);
      checkRef(current, ref);
      current.phase = 'complete';
      current.activation = 'disarmed';
      current.blockedReason = null;
      current.revision = (current.revision ?? 1) + 1;
      touch(current);
      return current;
    },
    block(chatId, reason = { code: 'round-limit' }) {
      const current = need(chatId);
      current.phase = 'blocked';
      current.activation = 'disarmed';
      current.blockedReason = reason;
      current.revision = (current.revision ?? 1) + 1;
      touch(current);
      return current;
    },
    forget(chatId) {
      if (!chatId || !Object.hasOwn(records, chatId)) return false;
      delete records[chatId];
      persist();
      return true;
    },
    ids() { return Object.keys(records); },
  };
}

/** The get_goal, create_goal and update_goal tools, grouped under Settings -> Tools -> Goals. */
export function createGoalTools({ goals, announce = () => {} } = {}) {
  const fail = (code, message) => ({ ok: false, error: { code, message } });

  const get = {
    name: 'get_goal',
    group: 'goals',
    description: 'Read the current goal of this chat, including its id and revision. Call it before update_goal so the update carries the right id and revision.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    execute: async (_args, context) => {
      const chatId = context?.chatId;
      const current = goals.get(chatId);
      return { ok: true, goal: goals.info(chatId), ...(current ? { objective: current.objective, phase: current.phase } : {}) };
    },
  };

  const create = {
    name: 'create_goal',
    group: 'goals',
    description: 'Create a new goal to work towards across rounds. Only one unfinished goal can exist in a chat; name what the person wants done in objective, and optionally set max_goal_rounds.',
    parameters: {
      type: 'object',
      properties: {
        objective: { type: 'string', description: 'What the goal should achieve, in a few words.' },
        max_goal_rounds: { type: 'integer', minimum: 1, description: 'Optional maximum number of goal rounds before the goal stops.' },
      },
      required: ['objective'],
      additionalProperties: false,
    },
    execute: async (args, context) => {
      const chatId = context?.chatId;
      try {
        goals.create(chatId, { objective: args.objective, maxGoalRounds: args.max_goal_rounds });
        announce(chatId);
        return { ok: true, goal: goals.info(chatId) };
      } catch (e) { return fail(e?.code ?? 'goal-failed', errorMessage(e)); }
    },
  };

  const update = {
    name: 'update_goal',
    group: 'goals',
    description: 'Update the current goal. Pass goal_id and revision from get_goal, and action "complete" when the goal is done. Pass objective to change its wording, or action "pause" to pause it.',
    parameters: {
      type: 'object',
      properties: {
        goal_id: { type: 'string', description: 'The goal id returned by get_goal.' },
        revision: { type: 'integer', minimum: 0, description: 'The goal revision returned by get_goal.' },
        action: { type: 'string', description: 'What to do with the goal: "complete" or "pause". Omit it when changing objective.' },
        objective: { type: 'string', description: 'New wording for the goal.' },
      },
      additionalProperties: false,
    },
    execute: async (args, context) => {
      const chatId = context?.chatId;
      const current = goals.get(chatId);
      if (!current) return fail('goal-none', 'There is no goal in this chat yet.');
      if (args.goal_id && args.goal_id !== current.id) return fail('goal-changed', 'The goal changed at the same time. Call get_goal and try again.');
      if (args.revision != null && Number(args.revision) !== current.revision) return fail('goal-changed', 'The goal changed at the same time. Call get_goal and try again.');
      const action = String(args.action ?? '').trim().toLowerCase();
      try {
        if (action === 'complete' || action === 'completed') goals.complete(chatId);
        else if (action === 'pause') goals.pause(chatId);
        else if (action === 'resume') goals.resume(chatId);
        else if (typeof args.objective === 'string' && args.objective.trim()) goals.edit(chatId, args.objective);
        else if (!action) return fail('goal-action', 'Say what to do with the goal: "complete", or give the new objective.');
        else return fail('goal-action', 'That goal action is not known.');
        announce(chatId);
        return { ok: true, goal: goals.info(chatId) };
      } catch (e) { return fail(e?.code ?? 'goal-failed', errorMessage(e)); }
    },
  };

  return [get, create, update];
}
