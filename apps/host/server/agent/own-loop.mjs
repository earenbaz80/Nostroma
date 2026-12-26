/**
 * Nostroma's own agent loop: the Phase 1 runtime behind the agent bridge facade.
 *
 * It owns the own session records, the model client, the turn state and the frames the chat
 * already renders. It knows nothing about HTTP routes, NDJSON sockets or chat storage. Tool
 * rounds run the canonical file and shell tools through the shared gate and approval policy.
 */
import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { createOwnSessions } from './own-sessions.mjs';
import { listOwnRoutes, resolveOwnRoute, streamChat, OwnModelError } from './own-model.mjs';
import { startFrame, toolVerb, toolScope } from './events.mjs';
import { createHelperTools, createOwnHelpers, helperRoutes } from './own-helpers.mjs';
import { createOwnGoals, createGoalTools, describeGoal, plainGoalError } from './own-goals.mjs';
import { PlanStore, planView, parsePlan } from './plan.mjs';
import { createOwnJobs, createJobTools } from './own-jobs.mjs';
import { createReviewTools } from './own-review.mjs';
import { memoryPrompt } from '../memory.mjs';
import { createOwnTools } from './own-tools.mjs';
import { createFileTools } from './own-tools-fs.mjs';
import { createShellTools } from './own-tools-shell.mjs';
import { createWebTools } from './own-tools-web.mjs';
import { createMoreTools, listModelSkills, resolveSkillsDir, skillCatalogMessage } from './own-tools-more.mjs';
import { createMcpPool, customToolServers, browserState, resolveMcpServers, mcpToolName, normalizeMcpToolSchema } from './own-mcp.mjs';
import { SkillsUsed, skillInfoFrom } from './skills-used.mjs';
import { buildAnswer } from './user-questions.mjs';
import { adjudicate, PLAN_REFUSAL } from './gate-policy.mjs';
import { workspaceShellPolicy } from './own-shell-policy.mjs';
import { modeOf } from './profile.mjs';
import { redact } from './redact.mjs';
import { budgetLimits, pruneSpills, removeSpill } from './own-budget.mjs';
import {
  LoopGuard, MAX_GUARD_STEERS, REPEAT_STEER_TEXT, CYCLE_STEER_TEXT, REPEAT_STOP_TEXT,
} from './own-guardrails.mjs';
import { systemPrompt } from './own-prompt.mjs';
import { workspaceSnapshot as defaultWorkspaceSnapshot } from './own-workspace-snapshot.mjs';
import { discoverProjectCheck, nextFailingSourceHint, runProjectVerification } from './own-verify.mjs';
import {
  MAX_VERIFY_STOP_NUDGES, buildVerifyStopNudge, createVerificationState,
  hasFreshPass, invalidateVerification, isCodePath, noteCodeEditPaths,
} from './own-verification-evidence.mjs';
import { ToolDraft, cutCalls, cutNotice, cutNudge } from './reply-cut.mjs';
import { TurnGuard, guardNote } from './turn-guard.mjs';
import { DeliverableTracker, FolderClaims } from './deliverables.mjs';
import { classifyModelError, retryDelayMs, MAX_MODEL_RETRIES, RETRY_BASE_MS } from './own-errors.mjs';
import { cleanOwnHistory, userContent } from './own-request.mjs';
import { providerFor } from './own-providers.mjs';
import { checkOwnFit, fitThreshold, summarizeOwnHistory } from './own-fit.mjs';
import { FIT_TEXT, countTokens, fill, grouped } from './context-fit.mjs';
import {
  applyCompactionState, compactOwnMessages, estimateOwnTokens, markerOf, measureOwnTranscript,
  summaryMessage, SUMMARY_PREFIX,
} from './own-compaction.mjs';
import { createHooks } from './hooks.mjs';
import { createTurnCards } from './own-turn-cards.mjs';
import { createTurnVerify } from './own-turn-verify.mjs';
import { createTurnGoals } from './own-turn-goals.mjs';
import { createTurnTools } from './own-turn-tools.mjs';
import { createTurnJournal } from './own-turn-journal.mjs';
import { createOwnObservability, costUsdFor } from './own-observability.mjs';
import { snapshotBeforeCall, restoreTurn } from '../checkpoints.mjs';
import {
  NO_ANSWER_TEXT, deferred, parseObject, workspaceFileList, redactCard,
  unportedGroupNames, addUsage, runPool, buildDoneFrame,
} from './own-loop-support.mjs';

export { systemPrompt, classifyModelError, retryDelayMs, MAX_MODEL_RETRIES };
export { cleanHistory } from './own-loop-support.mjs';

/** Tool rounds in one turn, followed by one final no-tools call. */
export const MAX_TOOL_ROUNDS = 64;
/** At most this many look-only calls run at the same time. */
export const TOOL_PARALLEL_LIMIT = 4;
/** Added before the final no-tools call when the tool-round limit is reached. */
export const TOOL_LIMIT_NOTE = 'You have reached the tool limit for this turn. Do not call any more tools. Answer with what you know now, and say plainly what is still unfinished.';
/** How often one turn asks the model to carry on after a length cut. */
export const MAX_CUT_RETRIES = 2;
/** How often one turn retries a local reply that loops or writes malformed tool markup. */
export const MAX_LOOP_RETRIES = 3;
export const LOOP_NUDGE_TEXT = 'Your previous reply was discarded because it was malformed or repeated itself. Do not write raw XML tool tags and do not repeat tool calls. Use one valid tool call at a time with valid JSON arguments. Continue the user\'s task: inspect the relevant files and change only files the task needs. Do not create new files just to make progress. Then answer with what you found or changed.';
/** Tools offered to a local model after a loop so a retry stays on the files. */
const FILE_RECOVERY_TOOLS = new Set(['read', 'glob', 'grep', 'write', 'edit']);
const LOOP_STOP_TEXT = 'The assistant kept looping, so the turn was stopped. Send the message again or ask for a smaller change.';
const VERIFIED_CHECK_PREFIX = 'The edit is done and the project check passed (exit code 0).';
/** Sent after an edit and a passing project check: the next round only asks for the final answer. */
export const VERIFIED_ANSWER_PROMPT = `${VERIFIED_CHECK_PREFIX} Do not edit again, do not call any tools, and do not repeat calls. Reply to the person now with the result: what changed and that the check passed. Do not claim anything the check did not show.`;
/** How often a verified final answer is asked again, without tools, when it is cut off or has no usable text. */
export const MAX_VERIFIED_ANSWER_RETRIES = 2;
/** Sent to the model when its verified final answer was cut off by the output limit. */
export const VERIFIED_ANSWER_CUT_TEXT = `${VERIFIED_CHECK_PREFIX} Your last reply was cut off by the output limit. Carry on in plain text only from where it stopped, without repeating what you already wrote. Keep it short. Do not call tools, write tool tags, or edit files.`;
/** Sent to the model when its verified final answer was empty or only tool markup. */
export const VERIFIED_ANSWER_RETRY_TEXT = `${VERIFIED_CHECK_PREFIX} Reply in plain text only: one short sentence with what changed and that the check passed. Do not call tools, write tool tags, edit files, or repeat calls.`;
/** Shown when no usable final answer arrives after the tool-free retries. */
export const VERIFIED_ANSWER_FALLBACK_TEXT = `${VERIFIED_CHECK_PREFIX} The assistant did not give a final summary. No more tools ran.`;
/** Shown when the turn stops because code changed and no fresh passing check arrived after the last edit. */
export const VERIFY_BLOCKED_TEXT = 'I stopped this turn because code changed and there is still no fresh passing project check after the last edit. The work is not verified; run the project check before relying on it.';
const DRAFT_TOOLS = new Set(['write', 'edit']);
export { MAX_GUARD_STEERS, REPEAT_STEER_TEXT, CYCLE_STEER_TEXT, REPEAT_STOP_TEXT };

const DENIED_TEXT = 'Denied. Nothing ran.';
const CANCELLED_TEXT = 'Cancelled. Nothing ran.';
const NOTICE_CODE = 'own-unported-tools';
/** The search service as the person knows it, for the Manual web question (same names as profile.mjs). */
const SEARCH_SERVICE_NAMES = Object.freeze({
  builtin: 'DuckDuckGo, or Bing when DuckDuckGo is busy', exa: 'Exa', perplexity: 'Perplexity', deepseek: 'DeepSeek',
});

/** A failure the person can read, with a stable code for the caller. */
export class OwnAgentError extends Error {
  constructor(message, code = 'own-unavailable', details = null) {
    super(message);
    this.name = 'AgentUnavailable';
    this.code = code;
    this.details = details;
  }
}

export function createOwnRuntime({
  dataDir,
  localInstances = () => [],
  connections = () => [],
  defaultLocalId = () => null,
  tools = () => undefined,
  folderClaims = new FolderClaims(),
  trackerFolders = () => ({ exclude: [], forbid: [] }),
  toolDefinitions = null,
  platform = process.platform,
  searchMock = null,
  web = {},
  skillsDir = () => null,
  memoryFile = null,
  createdSkillsDir = null,
  canAsk = true,
  log = () => {},
  onTurn = () => {},
  onGoal = () => {},
  onPlan = () => {},
  plans = null,
  stream = streamChat,
  workspaceSnapshot = defaultWorkspaceSnapshot,
  sessions = null,
  now = Date.now,
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
  retryBaseMs = RETRY_BASE_MS,
  summaryTimeoutMs = 30_000,
  prices = null,
  onResume = null,
} = {}) {
  const baseRetryMs = Number.isFinite(retryBaseMs) && retryBaseMs >= 0 ? retryBaseMs : RETRY_BASE_MS;
  const ownDir = join(dataDir, 'agent', 'own');
  const memoryPath = typeof memoryFile === 'string' && memoryFile.trim() ? memoryFile : join(dataDir, 'memory.json');
  const createdSkillsPath = typeof createdSkillsDir === 'string' && createdSkillsDir.trim() ? createdSkillsDir : join(dataDir, 'skills');
  const store = sessions ?? createOwnSessions(ownDir);
  const goals = createOwnGoals(ownDir);
  const planStore = plans ?? new PlanStore(join(dataDir, 'agent', 'plans.json'));
  const jobs = createOwnJobs({ now, log });
  const hooks = createHooks({ dataDir, log });
  const journal = createTurnJournal({ dataDir, log });
  const traces = createOwnObservability({ dataDir, log, now });
  const checkpointsDir = join(dataDir, 'checkpoints');
  function announceGoal(chatId) {
    if (!chatId) return null;
    const view = goals.view(chatId);
    try { onGoal(chatId, view); } catch { /* page gone */ }
    return view;
  }
  function jobsAvailable(context) {
    const view = context?.tools && typeof context.tools === 'object' ? context.tools : currentToolsView();
    const off = view?.off;
    return !(off instanceof Set ? off.has('jobs') : Array.isArray(off) && off.includes('jobs'));
  }
  try { pruneSpills(dataDir, { now: now() }); } catch (e) { log(`own · spill cleanup failed: ${redact(String(e?.message ?? e), [])}`); }
  const turns = new Map(); // chatId -> live turn
  const lasts = new Map(); // chatId -> snapshot of the last ended turn (for attach)
  const pending = new Map(); // `${chatId}\0${callId}` -> approval entry
  const questions = new Map(); // `${chatId}\0${callId}` -> ask_user_question entry waiting for the person
  const turnNumbers = new Map(); // chatId -> last turn number, for present results
  const noticedChats = new Set();
  const noticedBrowserChats = new Set();
  const webAllowed = new Set(); // chatId -> Manual web access was allowed for the rest of this chat
  const prompts = new Map(); // chatId -> system prompt frozen for the life of the chat
  const contextByChat = new Map(); // chatId -> last measured context tokens (for pre-send fit)
  const compactions = new Map(); // chatId -> { summary, marker, count } saved by /compact for later turns
  const summaryHealthByChat = new Map(); // chatId -> { failures, pauseUntil } for the auxiliary summary call
  const summaryHealthFor = chatId => {
    let state = summaryHealthByChat.get(chatId);
    if (!state) { state = { failures: 0, pauseUntil: 0 }; summaryHealthByChat.set(chatId, state); }
    return state;
  };
  let closed = false;

  const definitions = typeof toolDefinitions === 'function'
    ? toolDefinitions()
    : toolDefinitions ?? [
      ...createFileTools({ platform }),
      ...createShellTools({ platform, jobs, jobsAvailable }),
      ...createWebTools({ ...(web && typeof web === 'object' ? web : {}), tools: () => currentToolsView(), searchMock }),
      ...createMoreTools({ skillsDir: () => resolveSkillsDir(skillsDir), tools: () => currentToolsView(), plans: planStore }),
    ];
  const registry = createOwnTools({ definitions, tools });
  const mcpPool = createMcpPool({ log });
  let dynamicToolNames = new Set();

  const routeOptions = () => ({
    localInstances: localInstances() ?? [],
    connections: connections() ?? [],
    defaultLocalId: defaultLocalId() ?? null,
  });

  if (toolDefinitions == null) {
    for (const definition of createHelperTools({
      routes: () => helperRoutes(routeOptions()),
      spawn: async (args, context) => {
        if (context?.helper) return 'A helper cannot start another helper. Nothing was started.';
        const turn = turns.get(context?.chatId);
        if (!turn?.helpers) return 'No active turn can start a helper. Nothing was started.';
        return await turn.helpers.spawn(args);
      },
    })) registry.register(definition);
    for (const definition of createGoalTools({ goals, announce: chatId => announceGoal(chatId) })) registry.register(definition);
    for (const definition of createJobTools({ jobs })) registry.register(definition);
    for (const definition of createReviewTools({
      memoryFile: memoryPath,
      createdSkillsDir: createdSkillsPath,
      tools: () => currentToolsView(),
    })) registry.register(definition);
  }

  function currentToolsView() {
    try {
      const view = typeof tools === 'function' ? tools() : tools;
      return view && typeof view === 'object' ? view : null;
    } catch { return null; }
  }

  function localDefaultId() {
    try { return (typeof defaultLocalId === 'function' ? defaultLocalId() : defaultLocalId) ?? null; } catch { return null; }
  }

  function localInstanceList() {
    try { return localInstances() ?? []; } catch { return []; }
  }

  /** Current tool servers: the person's own tools, the browser and model/Settings MCP servers. */
  function currentMcp(view = currentToolsView()) {
    const resolved = resolveMcpServers({
      localInstances: localInstanceList(), defaultLocalId: localDefaultId(),
      settingsServers: view?.servers ?? {},
    });
    const browser = browserState(view);
    return {
      ...resolved, browser,
      allServers: [...customToolServers(view), ...(browser.server ? [browser.server] : []), ...resolved.servers],
    };
  }

  /** Reconcile the dynamic MCP tools with the live servers and Settings before each model round. */
  async function refreshDynamicTools(toolContext) {
    const mcp = currentMcp();
    const active = await mcpPool.sync(mcp.allServers, { signal: toolContext?.signal ?? null });
    const wanted = [];
    for (const { server, tools: listed } of active) {
      const seen = new Set();
      for (const raw of Array.isArray(listed) ? listed : []) {
        const remoteName = typeof raw?.name === 'string' ? raw.name.trim() : '';
        if (!remoteName) continue;
        const name = mcpToolName(server.name, remoteName);
        if (seen.has(name)) continue;
        seen.add(name);
        const description = typeof raw.description === 'string' && raw.description.trim()
          ? raw.description.trim()
          : `Use the connected tool ${server.name} / ${remoteName}`;
        wanted.push({
          name, description, parameters: normalizeMcpToolSchema(raw.inputSchema),
          execute: async (args, context) => await mcpPool.callTool(server.name, remoteName, args, { signal: context?.signal ?? null }),
        });
      }
    }
    for (const name of dynamicToolNames) registry.unregister(name);
    dynamicToolNames = new Set();
    for (const definition of wanted) {
      if (registry.get(definition.name)) continue;
      try {
        registry.register(definition);
        dynamicToolNames.add(definition.name);
      } catch (error) {
        log(`own · dynamic tool ${definition.name} was not registered: ${redact(String(error?.message ?? error), [])}`);
      }
    }
    return active;
  }

  function status() {
    const routes = listOwnRoutes(routeOptions());
    let skippedServers = [];
    try { skippedServers = currentMcp().skipped; } catch { skippedServers = []; }
    return {
      state: routes.length ? 'ready' : 'idle',
      reason: null,
      detail: null,
      routes,
      skippedServers,
      activeTurns: turns.size,
      pendingApprovals: pending.size,
    };
  }

  const doneFrame = (turn, target, options = {}) => buildDoneFrame(turn, target, prices, options);

  /**
   * Start one turn. `signal` means the page left: the turn keeps running for a later attach.
   * A page that left before the turn ends gets `{ detached: true, ended }` instead of waiting.
   */
  async function runTurn(options) {
    let startedTurn = null;
    const execution = executeTurn(options, turn => { startedTurn = turn; });
    const signal = options?.signal;
    if (!startedTurn || !signal) return execution;
    const ended = () => startedTurn.ended.promise.then(result => ({ ...result, tokensOut: result?.tokensOut ?? null }));
    if (signal.aborted) {
      execution.catch(() => {});
      return { detached: true, ended: ended() };
    }
    let onAbort;
    const gone = new Promise(resolve => {
      onAbort = () => resolve('detached');
      signal.addEventListener('abort', onAbort, { once: true });
    });
    const settled = execution.then(result => ({ result }), error => ({ error }));
    const first = await Promise.race([settled, gone]);
    signal.removeEventListener('abort', onAbort);
    if (first === 'detached') return { detached: true, ended: ended() };
    if ('error' in first) throw first.error;
    return first.result;
  }

  async function executeTurn(options, onStarted = () => {}) {
    if (closed) throw new OwnAgentError('The host is shutting down.', 'closed');
    const {
      chatId, message, workspacePath = null, choice = null, mode = null, history = [],
      onFrame, requestId = `req-${randomUUID()}`, signal, canAsk: askSetting = undefined,
      goal = null, planTask = null, planRun = null, planning = false, plan = false, thinking = null, images = [], resumeState = null,
    } = options ?? {};
    if (!chatId) throw new OwnAgentError('The chat is missing.', 'bad-request');
    if (turns.has(chatId)) throw new OwnAgentError('This chat is still working. Stop it or wait for it to finish.', 'turn-active');

    const capture = { content: '', reasoning: '', cards: new Map(), terminal: null };
    let skillsUsed = null;
    let messages = null;
    let pendingRound = null;
    let journalStatus = 'running';
    let preserveJournal = false;
    const currentText = String(message ?? '');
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
    const startedAt = now();

    let record;
    try {
      record = store.ensure(chatId, workspacePath ?? null);
    } catch (e) {
      const text = 'Nostroma could not save this chat’s agent session. Check free space in the app’s data folder and try again.';
      log(`own · session record failed: ${e?.message ?? e}`);
      emit({ type: 'error', message: text, code: 'own-session-write' });
      return { error: text };
    }

    const turn = {
      chatId, sessionId: record.sessionId, requestId, startedAt, mode: modeOf(mode),
      stopping: false, finished: false, controller: new AbortController(),
      ended: deferred(), ttftMs: 0, usageSeen: false, tokensIn: null, tokensOut: null, contextTokens: null,
      model: '', contextMax: 0, remoteModel: false, planning: false, questions: new Map(), helpers: null,
      goalRun: false, statusSeq: 0, goalStatusShown: false, retries: 0, finalReason: null,
    };
    turn.announceQuestion = frame => emit(frame);
    const clearGoalStatus = () => {
      if (!turn.goalStatusShown) return;
      turn.goalStatusShown = false;
      emit({ type: 'status', seq: ++turn.statusSeq, phase: 'idle', code: 'idle', text: '', elapsedMs: 0 });
    };
    const turnNumber = (turnNumbers.get(chatId) ?? 0) + 1;
    turnNumbers.set(chatId, turnNumber);
    const sendTo = (token, frame) => {
      if (!token.open) return;
      try { token.send(frame); } catch { token.open = false; }
    };
    turn.reattach = ({ onFrame: nextFrame, signal: again } = {}) => {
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
    };
    turns.set(chatId, turn);
    onTurn(chatId, 'running', startedAt);
    emit({ type: 'queued', requestId });
    onStarted(turn);

    const journalBase = () => ({
      requestId, sessionId: record.sessionId, chatId, message: currentText,
      workspacePath: workspacePath ?? record.cwd ?? null, choice: choice ?? null, mode: turn.mode,
      startedAt, turnNumber, model: turn.model ?? '', contextMax: turn.contextMax ?? 0,
      tokensIn: turn.usageSeen ? turn.tokensIn : null, tokensOut: turn.usageSeen ? turn.tokensOut : null,
    });
    const persistTurn = (status = 'running', extra = {}) => {
      if (!record?.sessionId || !Array.isArray(messages)) return;
      journal.save(chatId, { status, ...journalBase(), messages, pendingRound, ...extra });
    };
    const notePendingResult = call => {
      if (!pendingRound || !call?.id || typeof call.result !== 'string') return;
      pendingRound.results[call.id] = call.result;
      persistTurn('running');
    };
    let target = null;
    let turnSecrets = [];
    let claimsWorkspace = null;
    const endTracker = () => {
      if (!claimsWorkspace) return;
      try { folderClaims.end(claimsWorkspace, chatId); } catch { /* already released */ }
      claimsWorkspace = null;
    };
    const turnCheckpoints = [];
    const changed = new Map();
    const verifyEvidence = createVerificationState();
    let checksAfterEditOn = false;
    let hadCodeEdit = false;
    let rollbackPromise = null;
    let autoRollback = async () => null;
    const hasUnverifiedEdit = () => checksAfterEditOn && hadCodeEdit && !hasFreshPass(verifyEvidence);
    const finishUnverified = async reason => {
      if (turn.helpers) {
        try { await turn.helpers.stopAll(); } catch { /* keep the rollback */ }
      }
      try { await jobs.quiesceOwner(chatId, { reason: 'Stopped before automatic rollback' }); } catch { /* keep the rollback */ }
      log(`own · closing without fresh verification (${reason}); rolling back the turn`);
      await autoRollback('verification-blocked');
      emit({ type: 'delta', text: `\n\n${VERIFY_BLOCKED_TEXT}` });
      journalStatus = 'done';
      turn.finalReason = 'verification-blocked';
      clearGoalStatus();
      const frame = doneFrame(turn, target, { finishReason: 'verification-blocked', durationMs: now() - startedAt });
      emit(frame);
      return {
        finishReason: 'verification-blocked', tokensOut: frame.tokensOut, durationMs: frame.durationMs,
        changedFiles: [...changed.values()],
      };
    };
    try {
      try {
        target = resolveOwnRoute(choice, routeOptions());
      } catch (e) {
        const text = e instanceof OwnModelError ? e.message : 'The model could not be selected. Pick a model and try again.';
        if (resumeState) preserveJournal = true;
        emit({ type: 'error', message: text, code: e?.code ?? 'model-unavailable' });
        return { error: text };
      }
      const provider = providerFor(target);
      const withLocalFileHint = raw => {
        if (!provider.local) return raw;
        const parsed = parseObject(raw);
        if (parsed?.ok === false && parsed.error?.code === 'file_not_found') {
          const list = workspaceFileList(workspace ?? toolContext?.workspace);
          if (list) {
            return JSON.stringify({
              ...parsed,
              error: { ...parsed.error, message: `${parsed.error.message} Files in this folder: ${list}.` },
            });
          }
        }
        return raw;
      };

      const stopNow = () => turn.stopping || turn.controller.signal.aborted;
      const finishCancelled = async () => {
        if (turn.helpers) await turn.helpers.stopAll();
        await autoRollback('cancelled');
        journalStatus = 'cancelled';
        clearGoalStatus();
        emit(doneFrame(turn, target, { cancelled: true, durationMs: now() - startedAt }));
        return { cancelled: true, ...(rollbackPromise ? { rolledBack: true } : {}) };
      };

      if (stopNow()) return finishCancelled();

      const planningTurn = plan === true || !!planTask || planning === true;
      if (planningTurn) turn.mode = 'plan';
      if (!resumeState && goal && typeof goal === 'object' && goal.action) {
        try {
          if (goal.action === 'create') goals.create(chatId, { objective: goal.objective, maxGoalRounds: goal.maxGoalRounds ?? goal.maxRounds });
          else if (goal.action === 'resume') goals.resume(chatId);
          else throw new OwnAgentError('That goal action is not known.', 'goal-action');
        } catch (e) {
          const text = plainGoalError(e);
          emit({ type: 'error', message: text, code: e?.code ?? 'goal-failed' });
          return { error: text };
        }
        turn.goalRun = true;
      }
      turn.model = target.name;
      turn.contextMax = target.contextMax;
      turn.remoteModel = provider.remote;
      turn.planning = planningTurn;
      emit(startFrame({
        model: target.name, contextMax: target.contextMax, mode: turn.mode,
        sessionId: turn.sessionId, requestId, remoteModel: turn.remoteModel, planning: planningTurn,
      }));

      const missingGroups = unportedGroupNames(currentToolsView());
      if (missingGroups.length && !noticedChats.has(chatId)) {
        noticedChats.add(chatId);
        emit({
          type: 'notice', code: NOTICE_CODE,
          message: `This chat uses the own coding agent, which cannot use these enabled tool groups yet: ${missingGroups.join(', ')}. They are left out of this chat. Switch back to the Harness to use them.`,
        });
      }
      const browser = browserState(currentToolsView());
      if (browser.wanted && browser.missing && !noticedBrowserChats.has(chatId)) {
        noticedBrowserChats.add(chatId);
        emit({ type: 'notice', code: 'own-browser-unavailable', message: browser.message });
      }

      turnSecrets = [...new Set([
        target?.apiKey,
        ...((connections() ?? []).map(connection => connection?.apiKey)),
        ...((localInstances() ?? []).map(instance => instance?.key)),
        currentToolsView()?.search?.key,
        ...(currentMcp().secrets ?? []),
      ].filter(value => typeof value === 'string' && value.length >= 6))];
      const secrets = turnSecrets;
      const workspace = workspacePath ?? record.cwd ?? null;
      const folders = typeof trackerFolders === 'function' ? (trackerFolders() ?? {}) : (trackerFolders ?? {});
      const tracker = new DeliverableTracker(workspace, { ...folders, claims: folderClaims, owner: chatId });
      try { tracker.snapshot(); } catch { /* a folder that cannot be read has no deliverables */ }
      skillsUsed = new SkillsUsed({ emit: frame => emit(frame), info: skillInfoFrom(resolveSkillsDir(skillsDir)) });
      if (workspace) {
        try { folderClaims.begin(workspace, chatId); claimsWorkspace = workspace; } catch { claimsWorkspace = null; }
      }
      const verifyEditPaths = new Set();
      const modelTouched = new Set();
      const noteTouchedPath = value => {
        const raw = String(value ?? '').trim();
        if (!raw || !workspace) return;
        try { modelTouched.add(resolve(workspace, raw)); } catch { /* keep the tool result */ }
      };
      let verifyNudges = 0;
      let verifyBlocked = false;
      const noteDeliverable = deliverable => {
        if (deliverable) changed.set(deliverable.path, deliverable);
        return deliverable;
      };
      let prompt = prompts.get(chatId);
      const projectInstructionsOn = currentToolsView()?.projectInstructions === true;
      checksAfterEditOn = currentToolsView()?.checksAfterEdit === true;
      if (prompt === undefined) {
        const view = currentToolsView();
        const codingGuideOn = view?.codingGuide === true;
        let snapshot = '';
        if (codingGuideOn && workspace) {
          try { snapshot = await workspaceSnapshot(workspace) || ''; } catch { snapshot = ''; }
        }
        prompt = systemPrompt(workspace, {
          projectInstructions: view?.projectInstructions === true,
          reviewTurn: view?.reviewTurn === true,
          checksAfterEdit: view?.checksAfterEdit === true,
          smallSteps: provider.suggestsSmallSteps && view?.checksAfterEdit === true,
          codingGuide: codingGuideOn,
          snapshot,
          memory: memoryPrompt(memoryPath),
        });
        prompts.set(chatId, prompt);
      }
      const savedCompaction = compactions.get(chatId) ?? null;
      const resolvedHistory = savedCompaction ? applyCompactionState(history, savedCompaction) : history;
      const cleanedHistory = cleanOwnHistory(resolvedHistory, target);
      if (savedCompaction && !cleanedHistory.some(item => item.role === 'assistant' && typeof item.content === 'string' && item.content.startsWith(SUMMARY_PREFIX))) {
        const keptSummary = summaryMessage(savedCompaction.summary);
        if (Array.isArray(resolvedHistory) && resolvedHistory.some(item => item && item.role === 'assistant' && item.content === keptSummary.content)) {
          cleanedHistory.unshift(keptSummary);
          if (cleanedHistory.length > 13) cleanedHistory.splice(1, cleanedHistory.length - 13);
        }
      }
      const historyText = cleanedHistory
        .map(item => (typeof item.content === 'string' ? item.content : Array.isArray(item.content) ? item.content.map(part => part?.text ?? '').join(' ') : ''))
        .filter(Boolean).join('\n');
      const carriedText = cleanedHistory.length
        ? `Earlier in this conversation:\n${historyText}\n\nCurrent message:\n${currentText}`
        : currentText;
      const pressure = contextByChat.get(chatId) ?? 0;
      const fit = await checkOwnFit({ target, message: currentText, carried: carriedText, pressure, fresh: pressure === 0 }).catch(() => null);
      if (fit?.action === 'too-large') {
        const values = [grouped(fit.tokens), grouped(fit.window)];
        const text = fill(FIT_TEXT.tooLarge, values);
        emit({ type: 'error', message: text, key: FIT_TEXT.tooLarge, values, code: 'CONTEXT_MESSAGE_TOO_LARGE', tokens: fit.tokens, window: fit.window });
        return { error: text };
      }
      let historyMessages = cleanedHistory;
      if (fit?.action === 'summarize') {
        const summary = await summarizeOwnHistory({ target, history: cleanedHistory, stream, signal: turn.controller.signal }).catch(() => null);
        if (summary) {
          historyMessages = [summaryMessage(summary)];
          const lastOld = cleanedHistory[cleanedHistory.length - 1];
          if (lastOld) compactions.set(chatId, { summary, marker: markerOf(lastOld), count: cleanedHistory.length });
          emit({ type: 'delta', own: true, text: `\n\n${FIT_TEXT.summarizedShort}`, key: FIT_TEXT.summarizedShort, values: [], noteReason: 'compacted' });
        }
      }
      messages = [
        { role: 'system', content: prompt },
        ...historyMessages,
        ...(turn.goalRun ? [] : [{ role: 'user', content: userContent(currentText, images, target) }]),
      ];
      const idleJobNotices = jobs.takeNotices(chatId).map(item => item.text).filter(Boolean);
      if (idleJobNotices.length) messages.push({ role: 'user', content: idleJobNotices.join('\n\n') });
      const toolContext = { workspace, sessionId: record.sessionId, chatId, signal: turn.controller.signal, mode: turn.mode, turnNumber, projectInstructions: projectInstructionsOn, checksAfterEdit: checksAfterEditOn, local: provider.local };
      const catalogMessage = skillCatalogMessage(listModelSkills(resolveSkillsDir(skillsDir)));
      if (catalogMessage && registry.isAvailable('skill', toolContext)) messages.splice(1, 0, { role: 'user', content: catalogMessage });
      if (Array.isArray(resumeState?.messages) && resumeState.messages.length) {
        messages = resumeState.messages.map(item => (item && typeof item === 'object' ? { ...item } : item));
        const savedRound = resumeState.pendingRound;
        if (savedRound && Array.isArray(savedRound.calls) && savedRound.calls.length) {
          const savedResults = savedRound.results && typeof savedRound.results === 'object' ? savedRound.results : {};
          const toolMessages = savedRound.calls.map(call => ({
            role: 'tool', tool_call_id: call.id,
            content: typeof savedResults[call.id] === 'string' ? savedResults[call.id]
              : JSON.stringify({ ok: false, error: { code: 'interrupted', message: 'Nostroma stopped before this tool call finished. It was not retried, so the change is not made twice.' } }),
          }));
          messages.push({
            role: 'assistant',
            content: typeof savedRound.content === 'string' ? savedRound.content : '',
            tool_calls: savedRound.calls.map(call => ({ id: call.id, type: 'function', function: { name: call.name, arguments: call.argsText } })),
          }, ...toolMessages);
        }
      }
      const canAskNow = call => {
        const setting = askSetting !== undefined ? askSetting : canAsk;
        const value = typeof setting === 'function'
          ? setting({ chatId, turn, call: { id: call.id, name: call.name, arguments: call.prepared?.ok ? call.prepared.args : {} } })
          : setting;
        return value !== false;
      };
      toolContext.askQuestion = async ({ callId, questions: items }) => askUserQuestion({
        chatId, callId, items, turn,
        answerable: canAskNow({ id: callId, name: 'ask_user_question', prepared: { ok: true, args: { questions: items } } }),
      });
      const gateFor = call => {
        const view = currentToolsView();
        const keyed = ['exa', 'perplexity', 'deepseek'].includes(view?.search?.provider) && view?.search?.key
          ? view.search.provider : 'builtin';
        const decision = adjudicate({
          mode: turn.mode,
          exec: { name: call.name, arguments: call.prepared.args },
          scope: view?.scope,
          workspace: toolContext.workspace,
          provider: SEARCH_SERVICE_NAMES[keyed],
          canAsk: canAskNow(call),
          skipAsk: view?.webWithoutAsking === true,
          webAllowed: webAllowed.has(chatId),
        });
        if (decision.action === 'deny') return decision;
        const shellBlock = workspaceShellPolicy(call, toolContext.workspace, { touchedPaths: modelTouched });
        if (shellBlock) return { action: 'deny', reason: shellBlock.reason };
        return decision;
      };

      const hookBase = { sessionId: record.sessionId, chatId, workspace, mode: turn.mode };
      const preToolHook = async (name, args, callId) => {
        try { return await hooks.preToolUse({ ...hookBase, tool: { name, args: args && typeof args === 'object' ? args : {}, callId } }); }
        catch (e) { return { allow: false, reason: `The hook failed: ${e?.message ?? e}` }; }
      };
      const postToolHook = async (name, args, callId, result) => {
        try { await hooks.postToolUse({ ...hookBase, tool: { name, args: args && typeof args === 'object' ? args : {}, callId }, result }); }
        catch (e) { log(`own · post hook failed: ${redact(String(e?.message ?? e), secrets)}`); }
      };
      const checkpointCall = ({ name, args }) => {
        try {
          const id = snapshotBeforeCall({ dir: checkpointsDir, sessionId: record.sessionId, workspace, name, args });
          if (id) turnCheckpoints.push(id);
          return id;
        } catch (e) {
          log(`own · checkpoint failed: ${redact(String(e?.message ?? e), secrets)}`);
          return null;
        }
      };
      autoRollback = async reason => {
        if (rollbackPromise) return rollbackPromise;
        if (!record?.sessionId || !turnCheckpoints.length || hasFreshPass(verifyEvidence)) return null;
        rollbackPromise = (async () => {
          try {
            const result = restoreTurn({ dir: checkpointsDir, sessionId: record.sessionId, checkpointIds: [...turnCheckpoints] });
            const restored = Number(result?.restored ?? 0) + Number(result?.removed ?? 0);
            changed.clear();
            const note = `\n\nAutomatic rollback: restored ${restored} changed file${restored === 1 ? '' : 's'} because the turn ended without a passing project check (${reason}).`;
            emit({ type: 'delta', text: note, key: 'auto-rollback', noteReason: 'rollback' });
            log(`own · automatic rollback restored ${restored} file(s) after ${reason}`);
            return { restored, backupId: result?.backupId ?? null };
          } catch (e) {
            log(`own · automatic rollback failed: ${redact(String(e?.message ?? e), secrets)}`);
            return null;
          }
        })();
        return rollbackPromise;
      };
      turn.helpers = createOwnHelpers({
        chatId, turn, parentTarget: target, routeOptions, registry, stream, emit,
        askApproval, canAskNow,
        hooks: { preToolUse: preToolHook, postToolUse: postToolHook },
        checkpoint: checkpointCall,
        gateFor: ({ name, arguments: args, callId }) => {
          const view = currentToolsView();
          const keyed = ['exa', 'perplexity', 'deepseek'].includes(view?.search?.provider) && view?.search?.key
            ? view.search.provider : 'builtin';
          const decision = adjudicate({
            mode: turn.mode,
            exec: { name, arguments: args },
            scope: view?.scope,
            workspace: toolContext.workspace,
            provider: SEARCH_SERVICE_NAMES[keyed],
            canAsk: canAskNow({ id: callId, name, prepared: { ok: true, args } }),
            skipAsk: view?.webWithoutAsking === true,
            webAllowed: webAllowed.has(chatId),
          });
          if (decision.action === 'deny') return decision;
          const shellBlock = workspaceShellPolicy({ name, args }, toolContext.workspace, { touchedPaths: modelTouched });
          return shellBlock ? { action: 'deny', reason: shellBlock.reason } : decision;
        },
        allowWeb: () => webAllowed.add(chatId),
        onEdit: ({ path: editedPath }) => {
          if (!editedPath) return;
          noteTouchedPath(editedPath);
          if (!isCodePath(editedPath)) return;
          hadCodeEdit = true;
          verifyEditPaths.add(editedPath);
          noteCodeEditPaths(verifyEvidence, [editedPath]);
        },
        redactText: value => redact(String(value ?? ''), secrets),
        redactCard: card => redactCard(card, secrets),
        systemPrompt: prompt,
        workspace,
        toolContext,
        thinking,
        now,
        log,
      });
      const guard = new TurnGuard({
        plan: planningTurn,
        contextMax: Number(target?.contextMax) > 0 ? target.contextMax : 0,
      });
      let guardStopped = null;
      let answerTextSeen = false;
      const tripGuard = reason => {
        if (!reason || guardStopped) return;
        guardStopped = reason;
        log(`agent · turn guard: ${reason} (searches ${guard.searches}, failed in a row ${guard.failedInARow}, plan rewrites ${guard.rewrites})`);
      };
      const guardCard = card => {
        if (card && ['done', 'error', 'denied'].includes(card.state)) tripGuard(guard.card(card));
      };
      const cards = createTurnCards({
        emit, traces, sessionId: record.sessionId, chatId, requestId, secrets, getRound: () => toolRounds, now,
        tracker, noteTouchedPath, noteDeliverable, guardCard, dataDir, getResultBudget: () => resultBudget,
      });
      const { showRunning, showProposed, showApproved, showDenied, showFinished, finalizeResult } = cards;

      const { quiesceForVerification, verifyAfterEdits } = createTurnVerify({
        stopNow, turn, chatId, platform, toolContext, changed, secrets,
        getRound: () => toolRounds, turnNumber, cards, gateFor, askApproval, preToolHook, postToolHook,
        discoverProjectCheck, runProjectVerification, jobs, log, redact,
        cancelledText: CANCELLED_TEXT, deniedText: DENIED_TEXT, planRefusal: PLAN_REFUSAL,
      });

      const repeatFileList = provider.local && checksAfterEditOn ? workspaceFileList(workspace) : '';
      const loopGuard = new LoopGuard({
        maxSteers: MAX_GUARD_STEERS,
        replayReads: provider.local && checksAfterEditOn,
        repeatHint: repeatFileList
          ? `Files in this folder: ${repeatFileList}. Use the results you already have: read a different file or change a file you already read.`
          : '',
      });
      const resultBudget = budgetLimits(target?.contextMax);
      let cutRetries = 0;
      let loopRetries = 0;
      let toolRounds = 0;
      let narrowLocalTools = false;
      let verifiedAnswerOnly = false;
      let verifiedAnswerRetries = 0;
      let finalReason = 'stop';
      let finalCut = null;
      let createdGoalThisTurn = false;
      const goalsFlow = createTurnGoals({
        chatId, toolContext, planStore, goals, emit, onPlan, onGoal,
        announceGoal: () => announceGoal(chatId), clearGoalStatus, turn, getMessages: () => messages,
      });
      const { emitPlan } = goalsFlow;
      goalsFlow.initPlanRun(planRun);
      if (turn.goalRun) goalsFlow.startNextGoalRound();
      const toolsFlow = createTurnTools({
        provider, toolContext, registry, loopGuard, resultBudget, secrets, verifyEvidence,
        checksAfterEditOn, platform, chatId, turn, webAllowed, emit, withLocalFileHint,
        cards, gateFor, askApproval, preToolHook, postToolHook, checkpointCall,
        quiesceForVerification, verifyAfterEdits, stopNow, finishCancelled, finishUnverified,
        hasUnverifiedEdit, getGuardStopped: () => guardStopped, getMessages: () => messages,
        setPendingRound: value => { pendingRound = value; }, persistTurn, notePendingResult,
        markHadCodeEdit: () => { hadCodeEdit = true; }, getRound: () => toolRounds,
        incrementRound: () => { toolRounds += 1; },
        setCreatedGoalThisTurn: value => { createdGoalThisTurn = value; },
        setVerifyBlocked: value => { verifyBlocked = value; },
        setVerifiedAnswerOnly: value => { verifiedAnswerOnly = value; },
        verifyEditPaths, nextFailingSourceHint, parallelLimit: TOOL_PARALLEL_LIMIT,
        verifiedAnswerPrompt: VERIFIED_ANSWER_PROMPT, cancelledText: CANCELLED_TEXT, deniedText: DENIED_TEXT,
      });
      pendingRound = null;
      persistTurn('running');
      modelLoop: for (;;) {
        if (stopNow()) return finishCancelled();
        if (Number(target.contextMax) > 0 && messages.length > 2
          && turn.usageSeen && turn.contextTokens != null
          && Math.max(turn.contextTokens, estimateOwnTokens(messages)) >= fitThreshold(target.contextMax)) {
          const compacted = await compactOwnMessages({
            messages, target, window: target.contextMax, stream, signal: turn.controller.signal,
            summaryTimeoutMs, summaryState: summaryHealthFor(chatId),
            ...(provider.countsTokens ? {
              count: ({ text }) => countTokens({ baseUrl: target.baseUrl, key: target.apiKey ?? '', model: target.modelId ?? '', text }),
            } : {}),
          }).catch(() => null);
          if (stopNow()) return finishCancelled();
          if (compacted?.changed) {
            messages = compacted.messages;
            emit({ type: 'delta', own: true, text: `\n\n${FIT_TEXT.summarizedShort}`, key: FIT_TEXT.summarizedShort, values: [], noteReason: 'compacted' });
          }
        }
        const allowTools = !verifiedAnswerOnly && toolRounds < MAX_TOOL_ROUNDS;
        if (!allowTools && !verifiedAnswerOnly) messages.push({ role: 'user', content: TOOL_LIMIT_NOTE });
        if (allowTools) await refreshDynamicTools(toolContext);
        if (stopNow()) return finishCancelled();
        const schemas = allowTools ? registry.openAiSchemas(toolContext) : [];
        // After a local loop, keep the retry on file tools so the model can read,
        // edit and finish without repeating calls or long shell batches.
        const fileSchemas = provider.local && narrowLocalTools
          ? schemas.filter(schema => FILE_RECOVERY_TOOLS.has(schema?.function?.name))
          : [];
        const recoverySchemas = fileSchemas.length ? fileSchemas : schemas;
        // Hold the final text while the verification gate is pending, so a rejected draft never
        // reaches the page and the model's retry cannot stack a second final answer on top of it.
        const stablePass = hasFreshPass(verifyEvidence)
          && jobs.liveCount(chatId) === 0 && (turn.helpers?.activeCount?.() ?? 0) === 0;
        const pendingStopGate = checksAfterEditOn && !verifiedAnswerOnly && allowTools && !narrowLocalTools
          && !verifyBlocked && verifyEvidence.revision > 0 && !stablePass;
        const stopGateChecks = pendingStopGate ? discoverProjectCheck(workspace) : null;
        const holdFinalText = Boolean(stopGateChecks?.found);
        const heldText = { value: '' };
        const flushHeldText = () => {
          if (!heldText.value) return;
          const text = heldText.value;
          heldText.value = '';
          emit({ type: 'delta', text });
        };
        let callUsage = null;
        let roundTextSeen = false;
        let streamed = null;
        let retries = 0;
        const roundStartedAt = now();
        const drafts = new Map(); // streamed tool-call index -> ToolDraft
        const finishDrafts = ({ lost = false } = {}) => {
          for (const draft of drafts.values()) {
            if (draft.bytes > 0 && DRAFT_TOOLS.has(draft.name)) {
              emit(draft.frame({ done: true, ...(lost ? { lost: true } : {}) }));
            }
          }
          drafts.clear();
        };
        for (;;) {
          callUsage = null;
          roundTextSeen = false;
          try {
            streamed = await stream({
              target,
              messages,
              ...(recoverySchemas.length ? { tools: recoverySchemas } : {}),
              signal: turn.controller.signal,
              thinking: provider.local && loopRetries > 0 ? 'Off' : thinking,
              ...(provider.local ? { temperature: provider.defaultTemperature() } : {}),
              ...(provider.local && turn.usageSeen && turn.contextTokens != null ? { promptTokens: turn.contextTokens } : {}),
              onDelta: text => {
                if (!text) return;
                roundTextSeen = true;
                answerTextSeen = true;
                if (!turn.ttftMs) turn.ttftMs = now() - startedAt;
                if (guardStopped) return;
                if (holdFinalText) heldText.value += text;
                else emit({ type: 'delta', text });
                tripGuard(guard.text(text));
              },
              onReasoning: text => { if (text) emit({ type: 'reasoning', text }); },
              onUsage: usage => { callUsage = usage; },
              onToolCallDelta: piece => {
                // Preamble text held for the verification gate must appear before the tool card.
                flushHeldText();
                const key = Number.isInteger(piece?.index) ? piece.index : drafts.size;
                let draft = drafts.get(key);
                if (!draft) {
                  draft = new ToolDraft(piece?.id || `call_${toolRounds}_${key}`, piece?.name || '');
                  drafts.set(key, draft);
                }
                if (piece?.id) draft.id = piece.id;
                if (piece?.name) draft.name = piece.name;
                draft.add(piece?.argsDelta ?? piece?.argumentsDelta ?? '');
                if (DRAFT_TOOLS.has(draft.name)) {
                  const at = now();
                  if (!draft.at || at - draft.at >= 200) {
                    draft.at = at;
                    emit(draft.frame({ scope: toolScope(draft.name), verb: toolVerb(draft.name, 'running') }));
                  }
                }
              },
            });
            break;
          } catch (e) {
            if (stopNow() || e?.name === 'AbortError' || turn.controller.signal.aborted) { flushHeldText(); throw e; }
            const failure = classifyModelError(e);
            if (!failure.retryable || roundTextSeen || retries >= MAX_MODEL_RETRIES) { flushHeldText(); throw e; }
            retries += 1;
            finishDrafts({ lost: true });
            const delay = retryDelayMs(retries, failure, baseRetryMs);
            turn.retries = (turn.retries ?? 0) + 1;
            traces.record(record.sessionId, {
              kind: 'retry', chatId, requestId, round: toolRounds, attempt: retries, delayMs: delay,
              code: failure.code ?? e?.code ?? null, status: Number.isInteger(e?.status) ? e.status : null,
              message: redact(failure.message ?? String(e?.message ?? e), turnSecrets),
            });
            log(`own · model request failed; retry ${retries}/${MAX_MODEL_RETRIES} in ${delay} ms (${redact(failure.details || failure.message, turnSecrets)})`);
            await sleep(delay);
            if (stopNow()) return finishCancelled();
          }
        }
        const measured = addUsage(turn, streamed?.usage ?? callUsage);
        traces.record(record.sessionId, {
          kind: 'model', chatId, requestId, round: toolRounds,
          model: target?.name ?? target?.modelId ?? '', local: provider.local,
          latencyMs: Math.max(0, now() - roundStartedAt), ttftMs: turn.ttftMs ?? 0,
          tokensIn: measured?.prompt ?? null, tokensOut: measured?.completion ?? null, retries,
          costUsd: costUsdFor({ target, tokensIn: measured?.prompt ?? null, tokensOut: measured?.completion ?? null, prices }),
          ...(measured?.cacheRead != null ? { cachedTokens: measured.cacheRead, cacheHitRate: measured.cacheHitRate } : {}),
          ok: true,
        });
        if (measured) {
          contextByChat.set(chatId, turn.contextTokens);
          emit({
            type: 'context', contextTokens: turn.contextTokens,
            contextMax: Number(target.contextMax) > 0 ? target.contextMax : undefined,
          });
        }
        if (!roundTextSeen && typeof streamed?.content === 'string' && streamed.content) {
          answerTextSeen = true;
          tripGuard(guard.text(streamed.content));
          // Streams that return content without onDelta keep the same held-text and
          // accepted-final-once rules as streamed replies.
          heldText.value += streamed.content;
        }
        if (turn.usageSeen && turn.contextTokens != null) tripGuard(guard.context(turn.contextTokens));

        if (stopNow()) { flushHeldText(); finishDrafts({ lost: true }); return finishCancelled(); }
        if (guardStopped) {
          if (hasUnverifiedEdit()) heldText.value = '';
          else flushHeldText();
          finishDrafts({ lost: true });
          break modelLoop;
        }
        const rawCalls = Array.isArray(streamed?.toolCalls) ? streamed.toolCalls : [];
        const incomplete = Number(streamed?.incompleteToolCalls) || 0;
        const cutTokens = Number(
          streamed?.usage?.completion_tokens ?? streamed?.usage?.outputTokens
          ?? callUsage?.completion_tokens ?? callUsage?.outputTokens,
        ) || 0;
        const markupOnly = provider.local && (streamed?.markupMarkers ?? 0) > 0 && !rawCalls.length && !incomplete;
        if (verifiedAnswerOnly) {
          // The edit and its check are done: keep tools off and only ask for the summary.
          flushHeldText();
          finishDrafts({ lost: true });
          const answerText = typeof streamed?.content === 'string' ? streamed.content.trim() : '';
          const cutOff = streamed?.finishReason === 'length';
          const unusable = !answerText || Boolean(streamed?.runaway) || markupOnly || rawCalls.length > 0 || incomplete > 0;
          if (!cutOff && !unusable) break modelLoop;
          if (verifiedAnswerRetries < MAX_VERIFIED_ANSWER_RETRIES) {
            verifiedAnswerRetries += 1;
            log(`own · verified answer ${cutOff ? 'cut by length' : 'empty or malformed'}; retry ${verifiedAnswerRetries}/${MAX_VERIFIED_ANSWER_RETRIES} without tools`);
            if (cutOff) {
              const note = cutNotice({ tokens: cutTokens, calls: [], retrying: true });
              emit({ type: 'delta', own: true, text: `\n\n${note.text}\n\n`, key: note.key, values: note.values, noteReason: 'cut' });
              if (typeof streamed?.content === 'string' && streamed.content) messages.push({ role: 'assistant', content: streamed.content });
              messages.push({ role: 'user', content: VERIFIED_ANSWER_CUT_TEXT });
            } else {
              messages.push({ role: 'user', content: VERIFIED_ANSWER_RETRY_TEXT });
            }
            if (stopNow()) return finishCancelled();
            continue;
          }
          if (cutOff) {
            const note = cutNotice({ tokens: cutTokens, calls: [], retrying: false });
            emit({ type: 'delta', own: true, text: `\n\n${note.text}`, key: note.key, values: note.values, noteReason: 'cut' });
            finalReason = 'length';
            finalCut = { tokens: cutTokens, calls: [] };
          } else {
            emit({ type: 'delta', own: true, text: `\n\n${VERIFIED_ANSWER_FALLBACK_TEXT}`, key: VERIFIED_ANSWER_FALLBACK_TEXT, values: [] });
          }
          break modelLoop;
        }
        // Raw tool tags were stripped from the visible answer and no valid call came with
        // them: treat that reply as a malformed loop instead of accepting it as final text.
        const loopHit = streamed?.runaway ?? (markupOnly ? { kind: 'markup', markers: streamed.markupMarkers } : null);
        if (loopHit) {
          if (loopRetries >= MAX_LOOP_RETRIES) {
            log(`own · local reply kept looping after ${MAX_LOOP_RETRIES} retries; stopping the turn`);
            if (hasUnverifiedEdit()) {
              finishDrafts({ lost: true });
              return finishUnverified('model-loop');
            }
            flushHeldText();
            finishDrafts({ lost: true });
            emit({ type: 'error', message: LOOP_STOP_TEXT, code: 'model-loop' });
            return { error: LOOP_STOP_TEXT };
          }
          flushHeldText();
          finishDrafts({ lost: true });
          loopRetries += 1;
          narrowLocalTools = true;
          log(`own · local reply cut (${loopHit.kind ?? 'loop'}, ${loopHit.markers ?? 0} markers); retry ${loopRetries}/${MAX_LOOP_RETRIES}`);
          messages.push({ role: 'user', content: LOOP_NUDGE_TEXT });
          if (stopNow()) return finishCancelled();
          continue;
        }
        // The retry budget is per failing reply: a valid reply makes progress,
        // so the next model round gets its own fresh retries if it loops.
        loopRetries = 0;
        if (streamed?.finishReason === 'length') {
          flushHeldText();
          if (!drafts.size && rawCalls.length) {
            rawCalls.forEach((raw, index) => {
              const draft = new ToolDraft(raw?.id || `call_cut_${index}`, typeof raw?.name === 'string' ? raw.name : '');
              const argsText = typeof raw?.arguments === 'string' ? raw.arguments : JSON.stringify(raw?.arguments ?? {});
              draft.add(argsText);
              drafts.set(index, draft);
            });
          }
          const cut = { tokens: cutTokens, calls: cutCalls(drafts.values()) };
          finishDrafts({ lost: true });
          if (cutRetries < MAX_CUT_RETRIES) {
            cutRetries += 1;
            const note = cutNotice({ ...cut, retrying: true });
            emit({ type: 'delta', own: true, text: `\n\n${note.text}\n\n`, key: note.key, values: note.values, noteReason: 'cut' });
            if (typeof streamed?.content === 'string' && streamed.content) messages.push({ role: 'assistant', content: streamed.content });
            messages.push({ role: 'user', content: cutNudge(cut) });
            if (stopNow()) return finishCancelled();
            continue;
          }
          const note = cutNotice({ ...cut, retrying: false });
          emit({ type: 'delta', own: true, text: `\n\n${note.text}`, key: note.key, values: note.values, noteReason: 'cut' });
          finalReason = 'length';
          finalCut = cut;
          break;
        }
        if (!allowTools && (rawCalls.length || incomplete)) {
          const text = 'The assistant kept calling tools after the turn limit, so the turn was stopped.';
          if (hasUnverifiedEdit()) {
            finishDrafts({ lost: true });
            return finishUnverified('tool-limit');
          }
          flushHeldText();
          finishDrafts({ lost: true });
          emit({ type: 'error', message: text, code: 'tool-limit' });
          return { error: text };
        }
        if (incomplete > 0) {
          const text = 'The assistant’s tool call was cut off before it finished. Send the message again or ask for a smaller change.';
          if (hasUnverifiedEdit()) {
            finishDrafts({ lost: true });
            return finishUnverified('tool-call-incomplete');
          }
          flushHeldText();
          finishDrafts({ lost: true });
          emit({ type: 'error', message: text, code: 'tool-call-incomplete' });
          return { error: text };
        }

        if (!rawCalls.length) {
          finishDrafts();
          if (streamed?.finishReason === 'length') { flushHeldText(); finalReason = 'length'; break; }
          let reportText = turn.helpers?.takeReports() ?? '';
          if (!reportText && turn.helpers?.busy()) {
            while (!reportText && turn.helpers.busy() && !stopNow()) {
              await turn.helpers.waitChange(turn.controller.signal);
              reportText = turn.helpers.takeReports();
            }
            if (stopNow()) return finishCancelled();
          }
          if (reportText) {
            flushHeldText();
            const answered = typeof streamed?.content === 'string' ? streamed.content : '';
            if (answered) messages.push({ role: 'assistant', content: answered });
            messages.push({ role: 'user', content: reportText });
            continue modelLoop;
          }
          const jobNotices = jobs.takeNotices(chatId).map(item => item.text).filter(Boolean).join('\n\n');
          if (jobNotices) {
            flushHeldText();
            const answered = typeof streamed?.content === 'string' ? streamed.content : '';
            if (answered) messages.push({ role: 'assistant', content: answered });
            messages.push({ role: 'user', content: jobNotices });
            continue modelLoop;
          }
          const goalFlow = goalsFlow.handleRoundFinished({ streamed, createdGoalThisTurn, flushHeldText });
          if (goalFlow.action === 'continue') continue modelLoop;
          if (goalFlow.action === 'break') {
            if (goalFlow.finalReason) finalReason = goalFlow.finalReason;
            break modelLoop;
          }
          if (checksAfterEditOn && verifyEvidence.revision > 0) {
            const quiesced = await quiesceForVerification();
            if (stopNow()) return finishCancelled();
            if (quiesced.stopped > 0) invalidateVerification(verifyEvidence);
          }
          const passIsStable = hasFreshPass(verifyEvidence)
            && jobs.liveCount(chatId) === 0 && (turn.helpers?.activeCount?.() ?? 0) === 0;
          if (holdFinalText && stopGateChecks && !passIsStable) {
            // Drop the unverified draft from the page; it stays in the model history so the next
            // pass can correct it, and only the accepted final text is shown once.
            heldText.value = '';
            const answered = typeof streamed?.content === 'string' ? streamed.content : '';
            if (answered) messages.push({ role: 'assistant', content: answered });
            if (verifyNudges >= MAX_VERIFY_STOP_NUDGES) {
              // The model ignored every nudge for a fresh check: close unverified, never as a success,
              // and put the workspace back so an unverified edit is not left behind.
              await autoRollback('verification-blocked');
              emit({ type: 'delta', text: `\n\n${VERIFY_BLOCKED_TEXT}` });
              finalReason = 'verification-blocked';
              break modelLoop;
            }
            verifyNudges += 1;
            messages.push({
              role: 'user',
              content: buildVerifyStopNudge({
                changedPaths: [...verifyEditPaths],
                commands: stopGateChecks.checks.map(check => check.command),
              }),
            });
            continue modelLoop;
          }
          flushHeldText();
          finalReason = 'stop';
          break;
        }
        flushHeldText();
        finishDrafts();

        const toolFlow = await toolsFlow.runToolRound(rawCalls, streamed);
        if (toolFlow.action === 'continue') continue modelLoop;
        if (toolFlow.action === 'break') {
          if (toolFlow.finalReason) finalReason = toolFlow.finalReason;
          break modelLoop;
        }
        if (toolFlow.action === 'return') return toolFlow.value;
      }

      goalsFlow.endPlanRun();
      if (planTask && !guardStopped && finalReason !== 'length' && !turn.goalRun) {
        const request = typeof planTask === 'string' ? planTask : String(planTask?.task ?? planTask?.title ?? '');
        const parsed = parsePlan(capture.content, request);
        if (parsed) {
          const plan = planStore.create(chatId, { title: parsed.title, steps: parsed.steps, request, source: 'plan', state: 'proposed' });
          emitPlan('proposed', plan);
        }
      }
      if (turn.helpers) await turn.helpers.stopAll();
      if (cards.toolsRan) {
        try {
          for (const deliverable of tracker.sweep()) {
            noteDeliverable(deliverable);
            emit(deliverable);
          }
        } catch { /* never blocks the end of a turn */ }
      }
      if (!guardStopped && finalReason !== 'length' && !turn.goalRun) {
        tripGuard(guard.silent({
          ended: { kind: 'completed' }, wrote: answerTextSeen, acted: cards.anyCard, contextTokens: turn.contextTokens,
        }));
      }
      if (guardStopped) {
        if (turn.goalRun) {
          const current = goals.get(chatId);
          if (current && current.phase === 'active') { goals.pause(chatId); announceGoal(chatId); }
        }
        const note = guardNote(guardStopped);
        if (note) emit(note);
      }
      if (finalReason !== 'verification-blocked' && hasUnverifiedEdit()
        && (guardStopped || toolRounds >= MAX_TOOL_ROUNDS)) {
        await autoRollback('verification-blocked');
        emit({ type: 'delta', text: `\n\n${VERIFY_BLOCKED_TEXT}` });
        finalReason = 'verification-blocked';
      }
      clearGoalStatus();
      journalStatus = 'done';
      turn.finalReason = finalReason;
      const frame = doneFrame(turn, target, { finishReason: finalReason, durationMs: now() - startedAt, cut: finalCut });
      emit(frame);
      return {
        tokensOut: frame.tokensOut, durationMs: frame.durationMs,
        ...(finalReason === 'length' || finalReason === 'verification-blocked' ? { finishReason: finalReason } : {}),
        changedFiles: [...changed.values()],
      };
    } catch (e) {
      if (turn.helpers) await turn.helpers.stopAll();
      if (turn.stopping || turn.controller.signal.aborted || e?.name === 'AbortError') {
        await autoRollback('cancelled');
        journalStatus = 'cancelled';
        clearGoalStatus();
        emit(doneFrame(turn, target, { cancelled: true, durationMs: now() - startedAt }));
        return { cancelled: true, ...(rollbackPromise ? { rolledBack: true } : {}) };
      }
      if (hasUnverifiedEdit()) {
        log(`own · unexpected turn error after an edit without a fresh check: ${redact(String(e?.message ?? e), turnSecrets)}`);
        return finishUnverified('unexpected-error');
      }
      journalStatus = 'error';
      if (turn.goalRun) {
        const current = goals.get(chatId);
        if (current && current.phase === 'active') { goals.pause(chatId); announceGoal(chatId); }
      }
      const failure = classifyModelError(e);
      const details = failure.details ? redact(failure.details, turnSecrets) : '';
      log(`own · model request failed: ${redact(failure.details || failure.message, turnSecrets)}`);
      emit({
        type: 'error', message: failure.message, code: failure.code,
        ...(details ? { details } : {}),
      });
      return { error: failure.message };
    } finally {
      try {
        const status = journalStatus === 'running' ? (turn.stopping || turn.controller.signal.aborted ? 'cancelled' : 'error') : journalStatus;
        if (!preserveJournal && record?.sessionId && Array.isArray(messages)) {
          persistTurn(status, {
            pendingRound: null, content: capture.content, reasoning: capture.reasoning,
            terminal: capture.terminal, finishReason: turn.finalReason ?? null,
          });
        }
        if (!preserveJournal) {
          traces.record(record?.sessionId, {
            kind: 'turn', chatId, requestId, status, durationMs: Math.max(0, now() - startedAt),
            tokensIn: turn.usageSeen ? turn.tokensIn : null, tokensOut: turn.usageSeen ? turn.tokensOut : null,
            retries: turn.retries ?? 0,
            costUsd: costUsdFor({ target, tokensIn: turn.usageSeen ? turn.tokensIn : null, tokensOut: turn.usageSeen ? turn.tokensOut : null, prices }),
            ...(turn.cacheReadTokens != null ? { cachedTokens: turn.cacheReadTokens, cacheHitRate: turn.cacheHitRate } : {}),
          });
        }
      } catch { /* journal and trace writes never break the end of a turn */ }
      endTracker();
      cancelPendingForTurn(turn);
      try { turn.helpers?.dispose(); } catch { /* already gone */ }
      turn.finished = true;
      if (turns.get(chatId) === turn) turns.delete(chatId);
      if (turn.usageSeen && turn.contextTokens != null) contextByChat.set(chatId, turn.contextTokens);
      lasts.delete(chatId);
      lasts.set(chatId, {
        requestId, sessionId: turn.sessionId, mode: turn.mode, model: turn.model,
        contextMax: turn.contextMax, remoteModel: turn.remoteModel, planning: turn.planning,
        content: capture.content, reasoning: capture.reasoning,
        cards: [...capture.cards.values()], terminal: capture.terminal,
      });
      while (lasts.size > 64) { const oldest = lasts.keys().next().value; if (oldest === undefined) break; lasts.delete(oldest); }
      onTurn(chatId, 'ended');
      turn.ended.resolve({
        reason: { kind: turn.stopping ? 'aborted' : 'completed' },
        tokensOut: turn.usageSeen ? turn.tokensOut : null,
      });
    }
  }

  /**
   * Take over a running turn for a page that reloaded or reopened. Sends the start, the text and
   * thinking so far, every tool card as it is now (waiting approvals included), and then the live
   * frames. A turn that ended while the page was away, named by `requestId`, is sent once whole.
   */
  function attach({ chatId, requestId = null, onFrame, signal } = {}) {
    if (!chatId || typeof onFrame !== 'function') return null;
    const turn = turns.get(chatId);
    if (turn && !turn.finished && typeof turn.reattach === 'function') {
      if (requestId && turn.requestId !== requestId) return null;
      turn.reattach({ onFrame, signal });
      return { ended: turn.ended.promise.then(() => undefined), live: true };
    }
    const last = lasts.get(chatId);
    if (!last || !requestId || last.requestId !== requestId) return null;
    const raw = frame => { try { onFrame(frame); } catch { /* page gone */ } };
    raw(startFrame({
      model: last.model, contextMax: last.contextMax, mode: last.mode,
      sessionId: last.sessionId, requestId: last.requestId, remoteModel: last.remoteModel,
      resumed: true, planning: last.planning,
    }));
    raw({ type: 'resync', content: last.content, reasoning: last.reasoning });
    for (const card of last.cards) raw({ type: 'agent-tool', tool: card });
    if (last.terminal) raw(last.terminal);
    return { ended: Promise.resolve(), live: false };
  }

  /** Give up the chat's own session record (not its running turn): the next turn starts fresh. */
  function resetSession(chatId) {
    if (turns.has(chatId)) throw new OwnAgentError('This chat is still working.', 'turn-active');
    const sessionId = store.get(chatId)?.sessionId ?? null;
    noticedChats.delete(chatId);
    noticedBrowserChats.delete(chatId);
    webAllowed.delete(chatId);
    prompts.delete(chatId);
    contextByChat.delete(chatId);
    compactions.delete(chatId);
    summaryHealthByChat.delete(chatId);
    turnNumbers.delete(chatId);
    lasts.delete(chatId);
    journal.remove(chatId);
    jobs.forgetOwner(chatId, { reason: 'Session reset' });
    if (goals.forget(chatId)) announceGoal(chatId);
    const removed = store.forget(chatId);
    if (sessionId) {
      try {
        if (!removeSpill(dataDir, sessionId)) log(`own · could not remove the spill folder for chat ${chatId}.`);
      } catch (e) {
        log(`own · spill cleanup failed: ${redact(String(e?.message ?? e), [])}`);
      }
    }
    return removed;
  }

  function pendingFor(chatId) {
    return [...pending.values()]
      .filter(entry => entry.chatId === chatId)
      .map(entry => ({ callId: entry.callId, tool: entry.tool, reason: entry.reason, at: entry.at }));
  }

  function pendingAll() {
    const byChat = new Map();
    for (const entry of pending.values()) {
      if (!byChat.has(entry.chatId)) byChat.set(entry.chatId, []);
      byChat.get(entry.chatId).push({ callId: entry.callId, tool: entry.tool, reason: entry.reason, at: entry.at });
    }
    return [...byChat.entries()].map(([chatId, items]) => ({
      chatId, folder: store.get(chatId)?.cwd ?? null, pending: items,
    }));
  }

  function settlePending(entry, outcome) {
    if (!entry || entry.decided) return;
    entry.decided = true;
    pending.delete(entry.key);
    try { entry.cleanup?.(); } catch { /* listener already gone */ }
    entry.resolve(outcome);
  }

  function cancelPendingForTurn(turn) {
    for (const entry of [...pending.values()]) {
      if (entry.turn === turn) settlePending(entry, 'cancelled');
    }
    for (const entry of [...questions.values()]) {
      if (entry.turn === turn) settleQuestion(entry, abortedQuestionResult(), { announceEnd: true });
    }
  }

  const abortedQuestionResult = () => ({ ok: false, error: { code: 'ASK_ABORTED', message: 'ask_user_question was aborted before the user answered' } });

  function settleQuestion(entry, result, { announceEnd = false } = {}) {
    if (!entry || entry.decided) return;
    entry.decided = true;
    questions.delete(entry.key);
    try { entry.cleanup?.(); } catch { /* listener already gone */ }
    try { entry.turn?.questions?.delete(entry.callId); } catch { /* turn already gone */ }
    if (announceEnd) {
      try { entry.turn?.announceQuestion?.({ type: 'agent-question-end', callId: entry.callId }); } catch { /* page gone */ }
    }
    entry.resolve(result);
  }

  /** Wait for the person's answer to an `ask_user_question` call; the tool resumes with the answer result. */
  function askUserQuestion({ chatId, callId, items, turn, answerable = true }) {
    return new Promise(resolve => {
      if (!answerable) {
        resolve({ ok: false, error: { code: 'NO_PROVIDER', message: 'no user-questions answerer accepted the request' } });
        return;
      }
      if (!turn || turn.finished || turn.stopping || turn.controller.signal.aborted) {
        resolve(abortedQuestionResult());
        return;
      }
      const key = `${chatId}\0${callId}`;
      if (!callId || questions.has(key)) {
        resolve({ ok: false, error: { code: 'invalid_arguments', message: 'That question could not be asked.' } });
        return;
      }
      const entry = { key, chatId, callId, items, at: now(), turn, decided: false, resolve, cleanup: null };
      const onAbort = () => settleQuestion(entry, abortedQuestionResult(), { announceEnd: true });
      entry.cleanup = () => turn.controller.signal.removeEventListener('abort', onAbort);
      questions.set(key, entry);
      turn.questions.set(callId, items);
      if (turn.controller.signal.aborted) {
        settleQuestion(entry, abortedQuestionResult(), { announceEnd: true });
        return;
      }
      turn.controller.signal.addEventListener('abort', onAbort, { once: true });
      try { turn.announceQuestion?.({ type: 'agent-question', callId, questions: items }); } catch { /* page gone */ }
    });
  }

  /** Answer one pending question (or skip it). Invalid or repeated answers leave the question waiting. */
  async function answerQuestion({ chatId, callId, answers, skip = false } = {}) {
    const key = `${String(chatId ?? '')}\0${String(callId ?? '')}`;
    const entry = questions.get(key);
    if (!entry || entry.decided) throw new OwnAgentError('That question was already answered, or the assistant has gone on.', 'question-gone');
    let result;
    if (skip) {
      result = { ok: true, answers: entry.items.map(question => ({ id: question.id, selected: [] })) };
    } else {
      try {
        result = { ok: true, ...buildAnswer(entry.items, answers) };
      } catch (error) {
        throw new OwnAgentError(error?.message ?? 'Answer every question, or skip them.', error?.code ?? 'question-invalid');
      }
    }
    settleQuestion(entry, result);
    return { ok: true, skipped: !!skip };
  }

  function askApproval({ chatId, callId, tool, reason, turn }) {
    return new Promise(resolve => {
      const key = `${chatId}\0${callId}`;
      const entry = {
        key, chatId, callId, tool, reason, at: now(), turn, decided: false, resolve, cleanup: null,
      };
      const onAbort = () => settlePending(entry, 'cancelled');
      entry.cleanup = () => turn.controller.signal.removeEventListener('abort', onAbort);
      pending.set(key, entry);
      if (turn.controller.signal.aborted) {
        settlePending(entry, 'cancelled');
        return;
      }
      turn.controller.signal.addEventListener('abort', onAbort, { once: true });
    });
  }

  async function stop(chatId, { waitMs = 20_000 } = {}) {
    const turn = turns.get(chatId);
    if (turn && goals.isActive(chatId)) {
      try { goals.pause(chatId); announceGoal(chatId); } catch { /* nothing to pause */ }
    }
    const jobsDone = jobs.stopOwner(chatId, { reason: 'Stopped', teardown: true, waitMs: Math.min(waitMs, 3000) });
    if (!turn) {
      const jobsStopped = await jobsDone;
      return { stopped: false, reason: 'no active turn', ...(jobsStopped ? { jobsStopped } : {}) };
    }
    const t0 = now();
    turn.stopping = true;
    turn.controller.abort();
    cancelPendingForTurn(turn);
    let timer;
    const outcome = await Promise.race([
      turn.ended.promise,
      new Promise(resolve => { timer = setTimeout(() => resolve(null), waitMs); timer.unref?.(); }),
    ]);
    clearTimeout(timer);
    const jobsStopped = await jobsDone;
    if (!outcome) return { stopped: false, pending: true, reason: 'the turn is still stopping', ...(jobsStopped ? { jobsStopped } : {}) };
    return { stopped: true, ended: 'aborted', ms: now() - t0, ...(jobsStopped ? { jobsStopped } : {}) };
  }

  function turnOf(chatId) {
    const turn = turns.get(chatId);
    if (!turn || turn.finished) return null;
    return {
      chatId, sessionId: turn.sessionId, requestId: turn.requestId,
      startedAt: turn.startedAt ?? null, mode: turn.mode, stopping: !!turn.stopping, pending: pendingFor(chatId),
    };
  }

  function setMode(chatId, mode) {
    const want = modeOf(mode);
    const turn = turns.get(chatId);
    if (!turn || turn.finished) return { applied: false, mode: want, reason: 'no session yet' };
    turn.mode = want;
    let settled = 0;
    if (want !== 'manual') {
      const outcome = want === 'bypass' ? 'allowed-once' : 'plan-refused';
      for (const entry of [...pending.values()]) {
        if (entry.turn !== turn) continue;
        settlePending(entry, outcome);
        settled += 1;
      }
    }
    return { applied: true, mode: want, settled };
  }

  /** Answer one pending approval. `decision` is `approve` or `deny`. */
  async function approve({ chatId, callId, decision } = {}) {
    const entry = pending.get(`${chatId}\0${callId}`);
    if (!entry || entry.decided) throw new OwnAgentError('That question is no longer waiting for an answer.', 'approval-gone');
    const outcome = decision === 'approve' ? 'allowed-once' : decision === 'deny' ? 'rejected' : null;
    if (!outcome) throw new OwnAgentError('Your answer could not be delivered. Try again.', 'bad-request');
    settlePending(entry, outcome);
    return { ok: true };
  }

  const runningTurns = () => [...turns.keys()].map(turnOf).filter(Boolean);

  function forget(chatId) {
    if (turns.has(chatId)) return false;
    const sessionId = store.get(chatId)?.sessionId ?? null;
    noticedChats.delete(chatId);
    noticedBrowserChats.delete(chatId);
    webAllowed.delete(chatId);
    prompts.delete(chatId);
    contextByChat.delete(chatId);
    compactions.delete(chatId);
    summaryHealthByChat.delete(chatId);
    turnNumbers.delete(chatId);
    lasts.delete(chatId);
    journal.remove(chatId);
    jobs.forgetOwner(chatId, { reason: 'Chat forgotten' });
    if (goals.forget(chatId)) announceGoal(chatId);
    const removed = store.forget(chatId);
    if (sessionId) {
      try {
        if (!removeSpill(dataDir, sessionId)) log(`own · could not remove the spill folder for chat ${chatId}.`);
      } catch (e) {
        log(`own · spill cleanup failed: ${redact(String(e?.message ?? e), [])}`);
      }
    }
    return removed;
  }

  /** "/goal": show, pause, resume, edit, clear or start the chat's goal. */
  async function goalCommand(options = {}) {
    const { chatId, line, onFrame } = options;
    const text = String(line ?? '').trim();
    const verb = text.split(/\s+/)[0]?.toLowerCase() ?? '';
    const rest = text.slice(verb.length).trim();
    let sent = false;
    const say = reply => {
      if (sent) return { goal: true };
      sent = true;
      try { onFrame?.({ type: 'queued', requestId: `goal-${randomUUID()}` }); } catch { /* page gone */ }
      try {
        onFrame?.({
          type: 'start', model: '', contextMax: 0, demo: false, remoteModel: false, agent: true,
          mode: modeOf(options.mode), skills: [],
        });
      } catch { /* page gone */ }
      try { onFrame?.({ type: 'delta', text: reply }); } catch { /* page gone */ }
      try { onFrame?.({ type: 'done', finishReason: 'stop', tokensIn: null, tokensOut: null, usageSource: 'unavailable', durationMs: 0 }); } catch { /* page gone */ }
      return { goal: true };
    };
    if (currentToolsView()?.off?.has('goals')) return say('Goals are turned off. You can turn them back on in Settings, Tools.');
    const quick = ['', 'clear', 'pause', 'edit', 'complete'].includes(verb) || verb === 'status';
    if (quick) {
      const current = chatId ? goals.get(chatId) : null;
      if (verb === '' || verb === 'status') return say(describeGoal(current ? goals.view(chatId) : null));
      if (!current) return say('There is no goal in this chat yet.');
      try {
        if (verb === 'clear') {
          goals.clear(chatId);
          announceGoal(chatId);
          return say('The goal is cleared.');
        }
        if (verb === 'pause') {
          if (current.phase === 'active') goals.pause(chatId);
          announceGoal(chatId);
          return say(describeGoal(goals.view(chatId)));
        }
        if (verb === 'complete') {
          goals.complete(chatId);
          announceGoal(chatId);
          return say('The goal is marked complete.');
        }
        if (verb === 'edit') {
          if (!rest) return say('Type /goal edit followed by the new wording of the goal.');
          goals.edit(chatId, rest);
          announceGoal(chatId);
          return say(`The goal now reads: "${goals.get(chatId).objective}".`);
        }
      } catch (e) { return say(plainGoalError(e)); }
    }
    if (verb === 'resume') return runTurn({ ...options, goal: { action: 'resume' } });
    return runTurn({ ...options, goal: { action: 'create', objective: text } });
  }

  /** The goal of a chat now, or null. */
  function goalState(chatId) {
    return goals.view(chatId);
  }

  /** Pause, edit or remove the goal from the goal bar. */
  async function goalControl({ chatId, action, text } = {}) {
    const current = goals.get(chatId);
    if (!current) throw new OwnAgentError('There is no goal in this chat yet.', 'goal-none');
    try {
      if (action === 'pause') goals.pause(chatId);
      else if (action === 'clear') goals.clear(chatId);
      else if (action === 'edit') {
        const objective = String(text ?? '').trim().slice(0, 4000);
        if (!objective) throw new OwnAgentError('A goal needs a few words about what you want done.', 'goal-text');
        goals.edit(chatId, objective);
      } else throw new OwnAgentError('That goal action is not known.', 'goal-action');
    } catch (e) {
      throw e instanceof OwnAgentError ? e : new OwnAgentError(plainGoalError(e), 'goal-failed', e?.message);
    }
    const goal = action === 'clear' ? null : announceGoal(chatId);
    if (action === 'clear') announceGoal(chatId);
    return { goal };
  }

  /** "/compact": compact the older messages now, report measured figures, and keep the summary for later turns. */
  async function compactCommand(options = {}) {
    const { chatId, choice = null, mode = null, history = [], onFrame, signal } = options;
    let sent = false;
    const say = (template, values = []) => {
      if (sent) return { compact: true };
      sent = true;
      try { onFrame?.({ type: 'queued', requestId: `compact-${randomUUID()}` }); } catch { /* page gone */ }
      try {
        onFrame?.({
          type: 'start', model: '', contextMax: 0, demo: false, remoteModel: false, agent: true,
          mode: modeOf(mode), skills: [],
        });
      } catch { /* page gone */ }
      try { onFrame?.({ type: 'delta', text: fill(template, values), key: template, values }); } catch { /* page gone */ }
      try { onFrame?.({ type: 'done', finishReason: 'stop', tokensIn: null, tokensOut: null, usageSource: 'unavailable', durationMs: 0 }); } catch { /* page gone */ }
      return { compact: true };
    };
    if (!chatId) return say(FIT_TEXT.compactFailed);
    if (turns.has(chatId)) return say(FIT_TEXT.compactBusy);
    const record = store.get(chatId);
    if (!record) return say(FIT_TEXT.noChatYet);
    let target;
    try { target = resolveOwnRoute(choice, routeOptions()); } catch { return say(FIT_TEXT.compactFailed); }
    const provider = providerFor(target);
    const window = Number(target?.contextMax) > 0 ? Number(target.contextMax) : 0;
    const saved = compactions.get(chatId) ?? null;
    const current = saved ? applyCompactionState(history, saved) : (Array.isArray(history) ? history : []);
    const before = await measureOwnTranscript({ target, messages: current }).catch(() => 0) || estimateOwnTokens(current);
    const beforePct = window > 0 ? Math.max(0, Math.min(100, Math.round(100 * before / window))) : 0;
    const compacted = await compactOwnMessages({
      messages: current, target, window, stream, signal, summaryTimeoutMs,
      summaryState: summaryHealthFor(chatId),
      count: provider.countsTokens ? ({ text }) => countTokens({ baseUrl: target.baseUrl, key: target.apiKey ?? '', model: target.modelId ?? '', text }) : null,
    }).catch(() => null);
    if (!compacted?.changed) {
      const key = beforePct >= 60 ? FIT_TEXT.nothingFull : FIT_TEXT.nothingToSummarize;
      return say(key, beforePct >= 60 ? [beforePct] : []);
    }
    const after = await measureOwnTranscript({ target, messages: compacted.messages }).catch(() => 0) || compacted.after || 0;
    const afterPct = window > 0 ? Math.max(0, Math.min(100, Math.round(100 * after / window))) : 0;
    if (compacted.summarized && compacted.summary) {
      compactions.set(chatId, { summary: compacted.summary, marker: compacted.marker, count: compacted.covered });
      contextByChat.set(chatId, Math.max(1, Math.round(after)));
    }
    if (window > 0 && before > 0 && after > 0 && before > after) return say(FIT_TEXT.summarized, [beforePct, afterPct]);
    return say(FIT_TEXT.summarizedShort, []);
  }

  function hasInterruptedTurns() {
    return journal.list().some(entry => entry?.status === 'running' && entry?.chatId && !turns.has(entry.chatId));
  }

  /**
   * Resume turns that were still running when the host stopped. A turn with a saved tool result
   * keeps it; a tool call that was in flight is answered as interrupted, never run a second time.
   * Without a ready model route nothing is touched, so a later start can resume the same journal.
   */
  async function resumeInterrupted() {
    if (closed) return [];
    if (!listOwnRoutes(routeOptions()).length) return [];
    const waiting = journal.list().filter(entry => entry?.status === 'running' && entry.chatId && !turns.has(entry.chatId));
    const results = [];
    for (const entry of waiting) {
      const chatId = entry.chatId;
      if (turns.has(chatId) || closed) continue;
      let outcome;
      try {
        outcome = await executeTurn({
          chatId, message: entry.message ?? '', workspacePath: entry.workspacePath ?? null,
          choice: entry.choice ?? null, mode: entry.mode ?? null, history: [],
          requestId: entry.requestId ?? `resume-${randomUUID()}`,
          onFrame: () => {}, resumeState: entry,
        });
      } catch (e) {
        log(`own · interrupted turn for chat ${chatId} could not resume: ${redact(String(e?.message ?? e), [])}`);
        continue;
      }
      const saved = journal.load(chatId);
      results.push({ chatId, result: outcome, status: saved?.status ?? null });
      if (saved && typeof onResume === 'function') {
        try {
          await onResume({
            chatId, requestId: entry.requestId ?? null, sessionId: entry.sessionId ?? saved.sessionId ?? null,
            status: saved.status, content: typeof saved.content === 'string' ? saved.content : '',
            model: saved.model ?? '', finishReason: saved.finishReason ?? null, at: now(),
          });
        } catch (e) { log(`own · resume notice failed: ${redact(String(e?.message ?? e), [])}`); }
      }
    }
    return results;
  }

  async function close() {
    closed = true;
    const live = [...turns.values()];
    for (const turn of live) {
      turn.stopping = true;
      turn.controller.abort();
      cancelPendingForTurn(turn);
    }
    const jobsClosing = jobs.close();
    await Promise.allSettled(live.map(turn => turn.ended.promise));
    await jobsClosing;
    await mcpPool.close();
  }

  return {
    status,
    runTurn,
    stop,
    approve,
    answerQuestion,
    pendingFor,
    pendingAll,
    turnOf,
    runningTurns,
    setMode,
    attach,
    resetSession,
    compactCommand,
    goalCommand,
    goalState,
    goalControl,
    planState: chatId => planView(planStore.get(chatId)),
    isRunning: chatId => turns.has(chatId),
    hasInterruptedTurns,
    resumeInterrupted,
    sessionOf: chatId => store.get(chatId)?.sessionId ?? null,
    workingFolder: chatId => store.get(chatId)?.cwd ?? null,
    forget,
    close,
    jobs,
    sessions: store,
  };
}
