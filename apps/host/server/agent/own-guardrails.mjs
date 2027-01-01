/**
 * Result-aware loop guard for the own agent loop.
 *
 * Calls are compared by a canonical signature (name plus sorted JSON arguments) and by a hash of
 * the raw result. Immediate repeats are steered before they run; a call that returns to an older
 * signature (A, B, A) runs once, and only becomes stale when its result hash matches the earlier
 * run. A successful mutation resets the guard, but a repeated identical successful write or edit
 * to the same file is steered like any other repeat; successful polls are exempt, a failed poll
 * counts like any other call, and a stale repeated read-only result over the stub threshold
 * becomes a short reference instead of a second large payload.
 */
import { createHash } from 'node:crypto';

/** Steers for repeated and cyclic tool-call patterns before the turn is stopped. */
export const MAX_GUARD_STEERS = 2;
export const REPEAT_STEER_TEXT = 'You already ran this exact tool call in the previous round. Do not run it again and do not repeat the same batch of calls. Use the result you have. Only change a file when the task needs it, and never create or edit a file just to make progress; otherwise answer with what you know.';
export const CYCLE_STEER_TEXT = 'You are repeating a cycle of tool calls. Do not run them again and do not repeat the same batch of calls. Use the results you have. Only change a file when the task needs it, and never create or edit a file just to make progress; otherwise answer with what you know.';
export const REPEAT_STOP_TEXT = 'I stopped because the assistant kept repeating the same tool calls without making progress. Tell it what to do next, or send your message again.';
export const FAILED_EDIT_STEER_PREFIX = 'This exact edit already failed';
/** Repeated read-only output of at least this many characters is replaced by a reference stub. */
export const REFERENCE_STUB_MIN_CHARS = 2_000;

const POLL_TOOLS = new Set(['job_output', 'job_list', 'get_goal']);

/** True when a poll call was rejected before running or its tool reported an error. */
function pollFailed(call) {
  if (call.prepared?.ok === false) return true;
  try {
    const parsed = JSON.parse(String(call.result ?? ''));
    return parsed?.ok === false || Boolean(parsed?.error);
  } catch {
    return true;
  }
}
const SHELL_NAMES = new Set(['pwsh', 'bash', 'sh', 'shell', 'powershell', 'terminal']);
const MUTATING_TOOLS = new Set(['write', 'edit', 'create_goal', 'update_goal', 'job_kill', 'todo_write']);
const READ_ONLY_TOOLS = new Set([
  'read', 'glob', 'grep', 'web_search', 'web_fetch', 'get_goal', 'job_list', 'job_output', 'skill',
]);
const READ_ONLY_SHELL = /^\s*(?:ls|dir|cat|type|pwd|head|tail|git\s+(?:status|diff|log|show|branch|rev-parse)|(?:node|npm|pnpm|yarn|bun|go|rustc|cargo|python|python3|py)\s+--?version)\b/i;
const SHELL_MUTATION = /(?:^|[;&|]\s*)(?:rm|rmdir|mv|cp|mkdir|touch|chmod|chown|ln|tee|truncate|sed\s+-i|perl\s+-i|git\s+(?:add|commit|reset|checkout|switch|merge|rebase|pull|push|apply|restore|rm)|npm\s+(?:install|i|ci|uninstall|update)|pnpm\s+(?:add|install|remove|update)|yarn\s+(?:add|install|remove|upgrade)|bun\s+(?:add|install|remove)|pip\s+install|python\s+-m\s+pip\s+install|go\s+(?:get|mod)|cargo\s+(?:add|remove)|dotnet\s+add)\b|(?:^|[^>])>{1,2}\s*[^\s&|]/;

function canonicalValue(value, seen) {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return '[circular]';
  seen.add(value);
  let out;
  if (Array.isArray(value)) out = value.map(item => canonicalValue(item, seen));
  else {
    out = {};
    for (const key of Object.keys(value).sort()) {
      if (value[key] === undefined) continue;
      out[key] = canonicalValue(value[key], seen);
    }
  }
  seen.delete(value);
  return out;
}

/** Sorted JSON for tool arguments so object key order never hides a repeat. */
export function canonicalArguments(args) {
  try { return JSON.stringify(canonicalValue(args ?? {}, new Set())); }
  catch { return String(args ?? '{}'); }
}

/** Canonical call signature: tool name plus canonical argument JSON. */
export function callSignature(name, args) {
  return `${String(name ?? '')}\0${canonicalArguments(args)}`;
}

/** SHA-256 hash of a raw tool result string. */
export function hashResult(text) {
  return createHash('sha256').update(String(text ?? '')).digest('hex');
}

export function isPollCall(name) {
  return POLL_TOOLS.has(name);
}

export function isPotentialMutationCall(name, args) {
  if (MUTATING_TOOLS.has(name)) return true;
  return SHELL_NAMES.has(name) && typeof args?.command === 'string' && SHELL_MUTATION.test(args.command);
}

export function isReadOnlyCall(name, args) {
  if (READ_ONLY_TOOLS.has(name)) return true;
  return SHELL_NAMES.has(name) && typeof args?.command === 'string' && READ_ONLY_SHELL.test(args.command);
}

/** True only when a mutating call reported success, so failed or denied writes never reset a stall. */
export function isMutatingCall(name, args, resultText, exitCode = null) {
  if (!isPotentialMutationCall(name, args)) return false;
  let parsed = null;
  try { parsed = JSON.parse(String(resultText ?? '')); } catch { parsed = null; }
  if (MUTATING_TOOLS.has(name)) return parsed?.ok === true;
  if (SHELL_NAMES.has(name)) {
    if (Number.isInteger(exitCode)) return exitCode === 0;
    return parsed?.ok === true && parsed.exitCode === 0;
  }
  return parsed?.ok === true;
}

export function steerResult(text) {
  return JSON.stringify({ ok: true, steered: true, message: text });
}

export function referenceStub({ tool = 'tool', chars = 0, callId = '' } = {}) {
  const where = callId ? ` (call ${callId})` : '';
  const message = `Repeated read-only output from ${tool}${where}: ${chars} characters, the same as an earlier result. Use the earlier result instead of reading it again.`;
  return JSON.stringify({
    ok: true, stub: true, repeated: true, tool, chars,
    ...(callId ? { callId } : {}), message,
  });
}

const MUTATION_FILE_TOOLS = new Set(['write', 'edit']);
const filePathOf = args => String(args?.file_path ?? args?.path ?? '').replace(/\\/g, '/').replace(/^\.\//, '');

function rawArgsOf(call) {
  if (call.prepared?.ok) return call.prepared.args ?? {};
  try {
    const parsed = JSON.parse(String(call.argsText ?? ''));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch { return {}; }
}

export class LoopGuard {
  constructor({ maxSteers = MAX_GUARD_STEERS, stubMinChars = REFERENCE_STUB_MIN_CHARS, repeatHint = '', replayReads = false } = {}) {
    this.maxSteers = maxSteers;
    this.stubMinChars = stubMinChars;
    this.repeatHint = typeof repeatHint === 'string' ? repeatHint.trim() : '';
    this.replayReads = replayReads === true;
    this.replayed = new Set();
    this.history = [];
    this.lastSignatures = new Set();
    this.steers = 0;
    this.pending = [];
    this.roundStale = false;
    this.roundSignatures = new Set();
    this.mutationReset = false;
    this.rereadPaths = new Set();
    this.rereadUsed = new Set();
    this.failedMutations = new Map();
    this.lastMutationSignature = null;
    this.replayed = new Set();
  }

  reset() {
    this.history = [];
    this.lastSignatures = new Set();
    this.steers = 0;
    this.pending = [];
    this.roundStale = false;
    this.roundSignatures = new Set();
    this.mutationReset = false;
    this.rereadPaths = new Set();
    this.rereadUsed = new Set();
    this.failedMutations = new Map();
    this.lastMutationSignature = null;
    this.replayed = new Set();
  }

  repeatSteerText() {
    return this.repeatHint ? `${REPEAT_STEER_TEXT} ${this.repeatHint}` : REPEAT_STEER_TEXT;
  }

  failedEditText(message) {
    const detail = String(message ?? '').replace(/\s+/g, ' ').trim().slice(0, 240);
    return `${FAILED_EDIT_STEER_PREFIX}${detail ? `: ${detail}` : '.'} Do not send the same edit again. Use a shorter old_string copied exactly from the latest read (one line or the buggy expression), keep new_string short, and close every parenthesis, bracket, brace, quote and backtick. Or use write with the complete corrected file.`;
  }

  prior(signature, hash = null) {
    for (let i = this.history.length - 1; i >= 0; i--) {
      const record = this.history[i];
      if (record.signature !== signature || record.steered) continue;
      if (hash != null && record.hash !== hash) continue;
      return record;
    }
    return null;
  }

  /**
   * Decide before a round runs: stop after too many steers, or steer the immediate repeats.
   * Only calls whose signature repeats the previous round are steered; a mutation or a fresh
   * call in the same reply keeps running.
   */
  beforeRound(calls) {
    const list = Array.isArray(calls) ? calls : [];
    const entries = [];
    for (const call of list) {
      const args = call.prepared?.ok ? call.prepared.args : {};
      const signature = callSignature(call.name, args);
      if (isPollCall(call.name) && !this.prior(signature)?.failed) continue;
      const failedMutation = MUTATION_FILE_TOOLS.has(call.name) ? this.failedMutations.get(signature) ?? null : null;
      if (isPotentialMutationCall(call.name, args) && !failedMutation) {
        // A write or edit with the exact same arguments as the one that just succeeded changes nothing.
        const repeatedWrite = MUTATION_FILE_TOOLS.has(call.name)
          && this.lastMutationSignature === signature && this.lastSignatures.has(signature);
        if (!repeatedWrite) continue;
      }
      entries.push({ call, args, signature, record: this.prior(signature), immediate: this.lastSignatures.has(signature), failedMutation });
    }
    if (!entries.length) return { action: 'run' };
    const repeated = entries.filter(entry => entry.immediate || entry.failedMutation);
    const seen = entries.some(entry => entry.record != null);
    if (this.steers >= this.maxSteers && (repeated.length || seen)) {
      return { action: 'stop', kind: repeated.length ? 'repeat' : 'cycle' };
    }
    if (!repeated.length) return { action: 'run' };
    const results = new Map();
    for (const entry of repeated) {
      const prior = entry.record;
      const alreadyReplayed = this.replayed.has(entry.signature);
      if (entry.failedMutation) {
        results.set(entry.call.id, steerResult(this.failedEditText(entry.failedMutation.message)));
      } else if (isReadOnlyCall(entry.call.name, entry.args) && prior && prior.readOnly && prior.chars >= this.stubMinChars) {
        results.set(entry.call.id, referenceStub({ tool: entry.call.name, chars: prior.chars, callId: prior.callId }));
      } else if (this.replayReads && isReadOnlyCall(entry.call.name, entry.args) && prior && prior.readOnly
        && typeof prior.text === 'string' && !alreadyReplayed) {
        // A local model that asks for the same small read again gets the content once more, not a refusal.
        results.set(entry.call.id, prior.text);
        this.replayed.add(entry.signature);
      } else {
        results.set(entry.call.id, steerResult(this.repeatSteerText()));
      }
      this.history.push({
        signature: entry.signature, hash: null, readOnly: isReadOnlyCall(entry.call.name, entry.args),
        chars: 0, callId: entry.call.id, steered: true,
      });
      this.roundSignatures.add(entry.signature);
    }
    // A steered round does not reset the steer count, and its signatures stay in the last set.
    this.roundStale = true;
    this.lastSignatures = new Set(entries.map(entry => entry.signature));
    this.steers += 1;
    return { action: 'steer', kind: 'repeat', results };
  }

  /** Review one executed call before its card is shown; returns an override for stale results. */
  afterCall(call) {
    const args = call.prepared?.ok ? call.prepared.args : {};
    const failedPoll = isPollCall(call.name) && pollFailed(call);
    if (isPollCall(call.name) && !failedPoll) return { exempt: true };
    if (isMutatingCall(call.name, args, call.result, call.rawExitCode)) {
      this.reset();
      this.mutationReset = true;
      if (MUTATION_FILE_TOOLS.has(call.name)) this.lastMutationSignature = callSignature(call.name, args);
      return { mutation: true };
    }
    // A failed write or edit asks the model to check the file again; let the next read of that
    // file return the real content once instead of steering it as a cycle. A second read is
    // steered normally, so this cannot loop.
    let allowReread = false;
    if (MUTATION_FILE_TOOLS.has(call.name)) {
      const failedPath = filePathOf(rawArgsOf(call));
      const signature = callSignature(call.name, args);
      let failed = null;
      try { failed = JSON.parse(String(call.result ?? ''))?.error ?? null; } catch { failed = null; }
      this.failedMutations.set(signature, {
        message: failed?.message ?? 'The edit failed.',
        code: failed?.code ?? null,
      });
      const code = failed?.code ?? null;
      if (failedPath && (code === 'stale_read' || code === 'read_required' || !this.rereadUsed.has(failedPath))) {
        this.rereadPaths.add(failedPath);
        if (code !== 'stale_read') this.rereadUsed.add(failedPath);
      }
    } else if (call.name === 'read') {
      const readPath = filePathOf(args);
      if (readPath && this.rereadPaths.has(readPath)) {
        allowReread = true;
        this.rereadPaths.delete(readPath);
      }
    }
    const signature = callSignature(call.name, args);
    const hash = call.guardHash ?? hashResult(call.result ?? '');
    const readOnly = isReadOnlyCall(call.name, args);
    const chars = Number.isInteger(call.guardChars) ? call.guardChars : String(call.result ?? '').length;
    this.roundSignatures.add(signature);
    const prior = this.prior(signature, hash);
    if (prior && !allowReread) {
      this.steers += 1;
      this.roundStale = true;
      this.pending.push({ signature, hash, readOnly, chars, callId: call.id, steered: true, ...(failedPoll ? { failed: true } : {}) });
      const stub = readOnly && chars >= this.stubMinChars;
      const override = stub
        ? referenceStub({ tool: call.name, chars, callId: prior.callId })
        : steerResult(CYCLE_STEER_TEXT);
      return { stale: true, kind: 'cycle', override, stub };
    }
    this.pending.push({
      signature, hash, readOnly, chars, callId: call.id, steered: false,
      ...(failedPoll ? { failed: true } : {}),
      ...(this.replayReads && readOnly && chars < this.stubMinChars ? { text: String(call.result ?? '') } : {}),
    });
    return { stale: false };
  }

  /** Store the round's records and update the round-to-round signature set. */
  commitRound() {
    if (this.pending.length) {
      this.history.push(...this.pending);
      this.pending = [];
    }
    if (this.roundStale) this.roundStale = false;
    else if (this.roundSignatures.size) this.steers = 0;
    if (this.mutationReset) {
      this.lastSignatures = this.lastMutationSignature ? new Set([this.lastMutationSignature]) : new Set();
      this.mutationReset = false;
    } else if (this.roundSignatures.size) {
      this.lastSignatures = new Set(this.roundSignatures);
    }
    this.roundSignatures = new Set();
  }
}
