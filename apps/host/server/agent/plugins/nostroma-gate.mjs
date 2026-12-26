/**
 * The Nostroma approval gate: a small Harness plugin (plain ESM, Node builtins plus the shared gate policy, loaded by absolute path from the profile).
 *
 * Why it exists. The Harness only asks a person when a tool escalates its sandbox. With the sandbox read-only that
 * produced a blocked attempt first (a card full of sandbox and PowerShell errors) and the real Approve/Deny card
 * only on the model's second try. In Manual mode this plugin asks BEFORE a change runs, through the Harness's own
 * approval service, so the person sees exactly one card per change and nothing has run when it appears.
 *
 * How it works. It listens to `tools/pre-execute` (the same seam the Harness's own Auto-review layer uses). For a
 * session whose effective preset is Manual it returns an `ask` decision for every call that is not known to be
 * read-only. The Harness then asks, runs the tool only after an approval, and records the answer. Manual runs with
 * the sandbox open, so an approved change can really happen anywhere the person agreed to; the approval is the
 * control, which is why anything this file cannot prove is read-only asks (fail closed).
 *
 * Children. A subagent's approval policy is pinned to `never` by the Harness (its requests are rejected on the
 * spot). For a child of a Manual chat that would hide the card and the child could not do anything. The gate
 * writes `ask` into that child's log, so the child's request reaches the same single Approve/Deny card.
 * Plan and Bypass children are untouched.
 *
 * The status command `/nostroma-gate` lets the host confirm the gate is really loaded before it lets a Manual turn
 * start (a Manual chat with no gate would be a chat with the sandbox open and nobody asking).
 */

import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import {
  SHELL_TOOLS, WEB_REFUSAL, pathKey, scopedDecision, manualDecision, planDecision,
  hardFloorDecision, protectedInstructionTarget, PROTECTED_BYPASS_REASON,
} from '../gate-policy.mjs';
import { shellDeleteTargets } from '../../shell-deletes.mjs';
import { CHECKPOINT_MAX_BYTES, CHECKPOINT_MAX_TOTAL_BYTES, pruneCheckpoints } from '../../checkpoints.mjs';

export const name = 'nostroma-gate';
export const inject = ['approval', 'permissionPresets', 'sessions', 'tools'];

// The shared pure policy (also in ../gate-policy.mjs) is re-exported here so existing tests and callers keep the same plugin surface.
export {
  READ_ONLY_TOOLS, SHELL_TOOLS, WEB_TOOLS, WEB_REFUSAL,
  scopedDecision, manualDecision, planDecision, changePreview, webDecision,
  isReadOnlyGit, isReadOnlyShell, maskQuotes, readOnlyCommandNames,
  hardFloorDecision, protectedInstructionTarget, PROTECTED_BYPASS_REASON,
} from '../gate-policy.mjs';

/** Preset key the host writes for Manual (apps/host/server/agent/profile.mjs MODE_PRESETS). */
export const MANUAL_PRESET = 'nostroma-manual';
/** Preset key the host writes for Plan (read-only, nothing may change). */
export const PLAN_PRESET = 'nostroma-plan';
/** What a chat's folder is, from its Harness session (a helper follows the chat that started it). */
export function workspaceOf(agent, file, sessions) {
  let session = agent?.session;
  const seen = new Set();
  while (session && !seen.has(session.id) && seen.size < 8) {
    seen.add(session.id);
    const direct = session.cwd ?? session.header?.cwd ?? session.meta?.cwd;
    if (direct) return direct;
    if (file) {
      try {
        const saved = JSON.parse(readFileSync(file, 'utf8')) ?? {};
        const found = Object.values(saved).find(entry => entry?.sessionId === session.id);
        if (found?.cwd) return found.cwd;
      } catch { /* a missing list cannot prove a scope: the call is refused below */ }
    }
    if (session.header?.origin !== 'subagent' || !session.header?.parentSession) break;
    const parentId = session.header.parentSession;
    let parent = null;
    try { parent = sessions?.get?.(parentId) ?? null; } catch { parent = null; }
    if (parent) { session = parent; continue; }
    if (file) {
      try {
        const saved = JSON.parse(readFileSync(file, 'utf8')) ?? {};
        const found = Object.values(saved).find(entry => entry?.sessionId === parentId);
        if (found?.cwd) return found.cwd;
      } catch { /* no parent folder: the call is refused below */ }
    }
    break;
  }
  return null;
}

/**
 * @param {object} ctx
 * @param {{web?: {provider?: string, skipAsk?: boolean}}} [config] `web.provider`: the search service's name for the question;
 *        `web.skipAsk`: the person's switch in Settings -> Tools, "search the web without asking" (off unless they turned it on)
 */
export function apply(ctx, config = {}) {
  const web = config.web ?? {};
  /** Where a file is copied before a write or an edit. The shared prune keeps the newest points. */
  const checkpoints = config.checkpoints ?? null;
  const CHECKPOINT_MAX_FILES = 2000;
  /**
   * Copy the files a write, edit or shell command is about to change, before it runs. A new file is recorded as absent,
   * so a restore removes it. A file too large to copy is recorded without a copy and is left out of a restore. The
   * function never throws: a restore point is a safety net, not a reason a change must fail.
   */
  function snapshotFile(exec, agent) {
    if (!checkpoints?.dir) return;
    try {
      const args = exec.arguments && typeof exec.arguments === 'object' ? exec.arguments : {};
      // A helper edits through its own session; the restore point belongs to the chat that started it.
      const sessionId = agent?.session ? chatOf(agent.session) : null;
      if (!sessionId) return;
      const workspace = workspaceOf(agent, checkpoints.sessionsFile, ctx.sessions);
      const targets = [];
      let allowMissing = false;
      if (exec.name === 'write' || exec.name === 'edit') {
        const raw = args.file_path ?? args.path;
        if (!raw) return;
        targets.push(resolve(workspace ?? process.cwd(), String(raw)));
        allowMissing = true;
      } else if (SHELL_TOOLS.has(exec.name)) {
        const command = String(args.command ?? '');
        if (!command.trim()) return;
        // A redirect, `sed -i` or a copy can create the file it writes, so an absent target is recorded too.
        allowMissing = true;
        const workdir = typeof args.workdir === 'string' ? resolve(workspace ?? process.cwd(), args.workdir)
          : typeof args.cwd === 'string' ? resolve(workspace ?? process.cwd(), args.cwd)
            : workspace ?? process.cwd();
        targets.push(...shellDeleteTargets(command, workdir));
        if (!targets.length) return;
      } else return;

      const files = [];
      const seen = new Set();
      const budget = { bytes: 0 };
      const add = (path, existed = true) => {
        const absolute = resolve(path);
        // Never copy a whole drive or filesystem because a command said `rm -rf /`; that is not a restore point anyone can use.
        if (absolute === resolve(dirname(absolute))) return;
        if (seen.has(pathKey(absolute))) return;
        seen.add(pathKey(absolute));
        let stat;
        try { stat = lstatSync(absolute); } catch { stat = null; }
        if (!existed || !stat) {
          if (allowMissing) files.push({ path: absolute, existed: false, size: 0, bytes: 0 });
          return;
        }
        if (stat.isSymbolicLink()) return;
        if (stat.isFile()) {
          if (stat.size > CHECKPOINT_MAX_BYTES || budget.bytes + stat.size > CHECKPOINT_MAX_TOTAL_BYTES || files.length >= CHECKPOINT_MAX_FILES) {
            files.push({ path: absolute, existed: true, size: stat.size, bytes: 0, skipped: 'too large' });
            return;
          }
          files.push({ path: absolute, existed: true, size: stat.size, bytes: stat.size });
          budget.bytes += stat.size;
          return;
        }
        if (!stat.isDirectory() || files.length >= CHECKPOINT_MAX_FILES) return;
        let entries = [];
        try { entries = readdirSync(absolute, { withFileTypes: true }); } catch { return; }
        for (const entry of entries) add(join(absolute, entry.name));
      };
      for (const path of targets) add(path);
      if (!files.length) return;

      const at = new Date().toISOString();
      const id = `${at.replace(/[:.]/g, '-')}-${Math.random().toString(36).slice(2, 6)}`;
      const folder = join(checkpoints.dir, sessionId, id);
      mkdirSync(folder, { recursive: true });
      files.forEach((file, index) => {
        if (!file.bytes) return;
        const stored = files.length === 1 ? 'blob' : `blob-${index}`;
        try { copyFileSync(file.path, join(folder, stored)); file.stored = stored; }
        catch { file.bytes = 0; file.skipped = 'could not copy'; }
      });
      writeFileSync(join(folder, 'meta.json'), JSON.stringify({ at, sessionId, files }, null, 2));
      // Undo copies are not counted as restore points; the shared prune writes the cut marker before it deletes.
      pruneCheckpoints({ dir: checkpoints.dir, sessionId });
    } catch { /* a restore point that cannot be written does not block the change */ }
  }
  /** Chats (their first session) where the person said yes to the web. One yes holds for the rest of the chat. */
  const webAllowed = new Set();
  /** A question already on the screen for a chat, so two searches started together share one card. */
  const webAsking = new Map();
  const chatOf = (session, depth = 0) => {
    const parentId = session.header?.parentSession;
    if (session.header?.origin === 'subagent' && parentId && depth < 6) {
      const parent = ctx.sessions.get(parentId);
      if (parent) return chatOf(parent, depth + 1);
    }
    return session.id;
  };
  async function askWeb(exec, gate, agent) {
    const chat = chatOf(agent.session);
    let question = webAsking.get(chat);
    if (!question) {
      question = ctx.approval.request({ agent, toolName: exec.name, callId: exec.callId, reason: gate.reason, displayReason: { en: gate.reason }, signal: exec.signal });
      webAsking.set(chat, question);
      const forget = () => { if (webAsking.get(chat) === question) webAsking.delete(chat); };
      question.then(forget, forget);
    }
    const outcome = await question;
    if (outcome === 'allowed-once') { webAllowed.add(chat); return null; }
    if (outcome === 'cancelled') return { kind: 'cancel' };
    return { kind: 'deny', reason: WEB_REFUSAL };
  }

  /** The preset a session is really working under: a child follows the chat that started it. */
  const effectivePreset = (session, depth = 0) => {
    const parentId = session.header?.parentSession;
    if (session.header?.origin === 'subagent' && parentId && depth < 6) {
      const parent = ctx.sessions.get(parentId);
      if (parent) return effectivePreset(parent, depth + 1);
    }
    return ctx.permissionPresets.current(session);
  };

  ctx.on('tools/pre-execute', async (exec, next) => {
    const agent = exec.agent;
    if (!agent || exec.name === 'run_code') return next();
    const outside = scopedDecision(exec, { scope: config.scope, workspace: workspaceOf(agent, config.sessionsFile, ctx.sessions) });
    if (outside) return outside;
    const floor = hardFloorDecision(exec);
    if (floor) return { kind: 'deny', reason: floor.reason };
    // Fail closed (T4): a session whose preset cannot be read (a reset in progress, a helper whose chat is gone) is treated as Manual, so
    // anything this file cannot prove is read-only still asks. It used to run unasked.
    let preset;
    try { preset = effectivePreset(agent.session); } catch (e) {
      preset = MANUAL_PRESET;
      try { console.warn(`[nostroma-gate] could not read the permission mode for this call (${e?.message ?? e}); treating it as Manual`); } catch { /* logging must never decide a permission */ }
    }
    // A helper that was set to ask while the chat was in Manual must stop asking the moment the chat leaves Manual,
    // so a mode change applies to the very next tool call of a running goal and its helpers.
    if (preset !== MANUAL_PRESET && agent.session.header?.origin === 'subagent' && ctx.approval.overrideOf(agent.session) === 'ask') {
      agent.session.append('approval/policy', { policy: 'never' });
    }
    if (preset === PLAN_PRESET) return planDecision(exec) ?? next();
    if (preset !== MANUAL_PRESET) {
      const protectedName = protectedInstructionTarget(exec);
      if (protectedName) return { kind: 'deny', reason: PROTECTED_BYPASS_REASON(protectedName) };
      const downstream = await next();
      if (downstream.kind === 'allow') snapshotFile(exec, agent);
      return downstream;
    }
    const gate = manualDecision(exec, { provider: web.provider });
    if (!gate) return next();
    if (gate.web) {
      // The person's switch, or a yes already given in this chat: no question.
      if (web.skipAsk === true || webAllowed.has(chatOf(agent.session))) return next();
      // A helper's own approval policy is `never`; it must be `ask` for the question to reach the person.
      if (agent.session.header?.origin === 'subagent' && ctx.approval.overrideOf(agent.session) !== 'ask') {
        agent.session.append('approval/policy', { policy: 'ask' });
      }
      return (await askWeb(exec, gate, agent)) ?? next();
    }
    // A child's approval policy is pinned to `never` by the Harness; asking is how its request reaches the person.
    if (agent.session.header?.origin === 'subagent' && ctx.approval.overrideOf(agent.session) !== 'ask') {
      agent.session.append('approval/policy', { policy: 'ask' });
    }
    const downstream = await next();
    if (downstream.kind !== 'allow') return downstream;
    snapshotFile(exec, agent);
    return { kind: 'ask', reason: gate.reason, displayReason: { en: gate.reason } };
  }, { prepend: true });

  // Lets the host prove the gate is live before it starts a Manual turn.
  ctx.inject(['commands'], (commandCtx) => {
    commandCtx.commands.register({
      definitionId: 'nostroma-gate',
      name: 'nostroma-gate',
      description: 'Reports that the Nostroma approval gate is active',
      handler: () => ({ kind: 'success', text: 'nostroma-gate active' }),
    });
  });
}
