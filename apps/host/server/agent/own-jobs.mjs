/**
 * Background jobs for Nostroma's own agent loop.
 *
 * A background command is owned by its chat: it starts immediately, streams stdout and
 * stderr into a bounded ring, and can be listed, read (optionally waiting for settlement)
 * and stopped. The three tools follow the Harness tool-jobs contract: job_output returns
 * { text, job }, job_list returns the public snapshots, and job_kill returns
 * { outcome, job }. A finished job queues one completion notice for its owner unless the
 * settlement was awaited or the model killed it.
 */
import { randomUUID } from 'node:crypto';

export const JOB_DEFAULT_WAIT_MS = 30_000;
export const JOB_MAX_WAIT_MS = 600_000;
export const JOB_INLINE_BYTES = 2048;
export const JOB_RETAIN_CHARS = 64_000;
export const JOB_OUTPUT_LIMIT = 64_000;

const clip = (value, max) => {
  const text = String(value ?? '');
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};
const firstLine = value => clip(String(value ?? '').trimStart().split(/\r?\n/)[0] ?? '', 120);
const byteLength = text => Buffer.byteLength(String(text ?? ''), 'utf8');

export class JobError extends Error {
  constructor(message, code = 'job-error') {
    super(message);
    this.name = 'JobError';
    this.code = code;
  }
}

const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };

/** Render one public snapshot the way the job tools show it. */
export function jobStatusLine(snapshot) {
  return snapshot?.detail !== undefined
    ? `[status: ${snapshot.status}, ${snapshot.detail}]`
    : `[status: ${snapshot?.status ?? 'unknown'}]`;
}

/** The model-facing public job snapshot (no owner, cursor or internal fields). */
export function publicJob(job) {
  if (!job) return null;
  const detail = job.progress ?? job.detail;
  return {
    id: job.id, kind: job.kind, label: job.label, status: job.status,
    ...(detail !== undefined ? { detail } : {}),
    startedAt: job.startedAt,
    ...(job.finishedAt !== undefined ? { finishedAt: job.finishedAt } : {}),
  };
}

/** Render a consuming delta: stdout first, then one `[stderr]` section, then dropped-output notice. */
export function renderJobDelta(chunks = [], lossy = false, spillPaths = []) {
  const out = chunks.filter(chunk => chunk.channel !== 'stderr').map(chunk => chunk.text).join('');
  const err = chunks.filter(chunk => chunk.channel === 'stderr').map(chunk => chunk.text).join('');
  const separator = out.length > 0 && !out.endsWith('\n') ? '\n' : '';
  const body = out + (err.length > 0 ? `${separator}[stderr]\n${err}` : '');
  if (!lossy) return body;
  const notice = `[some output was dropped from memory; full output: ${spillPaths.length > 0 ? spillPaths.join(', ') : '(unavailable)'}]`;
  return `${body}${body.length > 0 && !body.endsWith('\n') ? '\n' : ''}${notice}`;
}

export function createOwnJobs({
  now = Date.now,
  outputLimitBytes = JOB_OUTPUT_LIMIT,
  retainChars = JOB_RETAIN_CHARS,
  inlineOutputBytes = JOB_INLINE_BYTES,
} = {}) {
  const jobs = new Map();
  const notices = new Map(); // owner -> [{ jobId }]
  const owners = new Set();

  const ownedJobs = owner => [...jobs.values()].filter(job => !owner || job.owner === owner);
  const need = (owner, id) => {
    const text = String(id ?? '');
    if (!text) throw new JobError('job_id must be a non-empty string.', 'invalid_arguments');
    const job = jobs.get(text);
    if (!job) throw new JobError(`unknown job ${text}: helpers are not background jobs; wait for the helper report.`, 'job-not-found');
    if (job.owner !== owner) throw new JobError(`job ${text} belongs to another session`, 'job-not-found');
    return job;
  };
  const isTerminal = job => ['completed', 'killed', 'failed'].includes(job.status);
  const settleWaiters = (job, value) => {
    const waiting = [...job.waiters];
    job.waiters.clear();
    for (const waiter of waiting) waiter(value);
  };
  const pushNotice = job => {
    if (job.awaited || job.killedByModel || job.teardown) return;
    if (!notices.has(job.owner)) notices.set(job.owner, []);
    notices.get(job.owner).push({ jobId: job.id });
  };
  const withdrawNotice = (owner, id) => {
    const list = notices.get(owner);
    if (!list) return;
    const index = list.findIndex(item => item.jobId === id);
    if (index >= 0) list.splice(index, 1);
    if (!list.length) notices.delete(owner);
  };
  const nextSeq = job => {
    const chunk = job.chunks;
    return chunk.length ? chunk[chunk.length - 1].seq + 1 : job.firstSeq;
  };
  const evict = job => {
    let total = job.chunks.reduce((n, chunk) => n + chunk.text.length, 0);
    while (total > retainChars && job.chunks.length > 0) {
      const chunk = job.chunks.shift();
      total -= chunk.text.length;
      job.firstSeq = chunk.seq + 1;
      if (chunk.seq >= job.cursorSeq) job.lossy = true;
    }
  };
  const unreadChunks = job => job.chunks.filter(chunk => chunk.seq >= job.cursorSeq);
  const readDelta = job => {
    const chunks = unreadChunks(job);
    const lossy = job.lossy;
    job.cursorSeq = nextSeq(job);
    job.lossy = false;
    return { chunks, lossy };
  };
  const readBody = job => {
    const { chunks, lossy } = readDelta(job);
    const delta = renderJobDelta(chunks, lossy, []);
    const hasResult = job.result !== undefined && !job.resultDelivered;
    if (hasResult) job.resultDelivered = true;
    const resultText = hasResult ? String(job.result) : '';
    const text = hasResult
      ? `${delta}${delta.length > 0 && !delta.endsWith('\n') ? '\n' : ''}${resultText}`
      : delta;
    return { text, job: publicJob(job) };
  };
  const renderedRead = body => {
    const output = body.text.length > 0 ? body.text : '(no new output)';
    const separator = output.endsWith('\n') ? '' : '\n';
    return `${output}${separator}${jobStatusLine(body.job)}`;
  };
  const noticeText = job => {
    const snapshot = publicJob(job);
    const head = `background job ${job.id} (${job.kind}: ${firstLine(job.label)}) finished ${jobStatusLine(snapshot)}`;
    if (inlineOutputBytes > 0 && job.outputTotal <= inlineOutputBytes) {
      const { chunks, lossy } = { chunks: unreadChunks(job), lossy: job.lossy };
      const output = renderJobDelta(chunks, lossy, []);
      const inline = output.length === 0
        ? `${head}. No new output.`
        : `${head}. Output:\n${output.replace(/\n$/, '')}`;
      if (byteLength(inline) <= inlineOutputBytes && byteLength(inline) <= outputLimitBytes) {
        job.cursorSeq = nextSeq(job);
        job.lossy = false;
        return inline;
      }
    }
    return `${head}. Read its output with job_output.`;
  };

  const storeChunk = (job, text, channel) => {
    const chunk = { seq: job.nextSeq, at: now(), text: String(text), channel };
    job.nextSeq += 1;
    job.chunks.push(chunk);
    job.outputTotal += chunk.text.length;
    evict(job);
  };
  function append(id, text, channel = 'stdout') {
    const job = jobs.get(id);
    if (!job || job.settled || !text) return;
    storeChunk(job, text, channel);
  }

  function finish(id, { code = null, signal = null, error = null } = {}) {
    const job = jobs.get(id);
    if (!job || job.settled) return;
    job.settled = true;
    job.finishedAt = now();
    if (job.status === 'stopping' || job.killReason !== null) {
      job.status = 'killed';
      const how = signal ? `signal: ${signal}` : 'killed before exit';
      job.detail = job.killReason ? `${how}; ${job.killReason}` : how;
    } else if (error) {
      job.status = 'failed';
      job.detail = error?.message ? String(error.message) : 'the job failed';
      storeChunk(job, `subprocess failed before reporting an outcome: ${job.detail}`, 'stderr');
    } else if (signal) {
      job.status = 'killed';
      job.detail = `signal: ${signal}`;
    } else {
      job.status = 'completed';
      job.detail = `exit code: ${code ?? null}`;
    }
    if (job.waiters.size > 0) {
      job.awaited = true;
      settleWaiters(job, true);
    }
    pushNotice(job);
    job.done.resolve({ status: job.status });
  }

  async function wait(id, owner, timeoutMs, signal) {
    const job = need(owner, id);
    if (isTerminal(job)) return true;
    if (signal?.aborted) throw new JobError('wait aborted', 'aborted');
    return await new Promise(resolve => {
      let settled = false;
      let timer = null;
      const done = value => {
        if (settled) return;
        settled = true;
        job.waiters.delete(done);
        if (timer) clearTimeout(timer);
        signal?.removeEventListener?.('abort', onAbort);
        resolve(value);
      };
      const onAbort = () => { done(false); };
      job.waiters.add(done);
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
      timer = setTimeout(() => done(false), Math.max(1, timeoutMs));
    });
  }

  function waitOptions(owner, id, args = {}) {
    need(owner, id);
    const timeoutRaw = args.timeout_ms;
    if (timeoutRaw !== undefined && (!Number.isFinite(Number(timeoutRaw)) || Number(timeoutRaw) <= 0)) {
      throw new JobError(`invalid timeout_ms: expected a positive number of milliseconds, got ${JSON.stringify(timeoutRaw)}`, 'invalid_arguments');
    }
    return { timeoutMs: Math.min(Number(timeoutRaw ?? JOB_DEFAULT_WAIT_MS), JOB_MAX_WAIT_MS) };
  }

  /** Stop every job of one owner without removing the records (turn Stop). */
  async function stopOwner(owner, { reason = 'Stopped', teardown = true, waitMs = 3000 } = {}) {
    notices.delete(owner);
    const live = ownedJobs(owner).filter(job => !isTerminal(job));
    for (const job of live) {
      if (teardown) job.teardown = true;
      job.killedByModel = false;
      job.killReason = reason;
      job.status = 'stopping';
      try { job.cancelFn?.(reason); } catch { /* already gone */ }
    }
    if (!live.length) return 0;
    await Promise.race([
      Promise.allSettled(live.map(job => job.done.promise)),
      new Promise(resolve => { setTimeout(resolve, waitMs).unref?.(); }),
    ]);
    return live.length;
  }

  /**
   * Stop every live job of one owner and wait for it, so no job can change files after a
   * verification check. `remaining` counts jobs that are still alive after the wait.
   */
  async function quiesceOwner(owner, { reason = 'Stopped before verification', waitMs = 3000 } = {}) {
    const before = ownedJobs(owner).filter(job => !isTerminal(job)).length;
    if (before > 0) await stopOwner(owner, { reason, teardown: true, waitMs });
    const remaining = ownedJobs(owner).filter(job => !isTerminal(job)).length;
    return { stopped: before, remaining };
  }

  return {
    admit(owner, { kind = 'bash', label = '' } = {}) {
      const cleanKind = String(kind || 'bash').replace(/[^A-Za-z0-9_-]/g, '') || 'bash';
      const id = `${cleanKind}-${randomUUID().replace(/-/g, '').slice(0, 16)}`;
      const job = {
        id, owner, kind: cleanKind, label: firstLine(label),
        status: 'running', detail: undefined, progress: undefined,
        startedAt: now(), finishedAt: undefined,
        chunks: [], firstSeq: 1, nextSeq: 1, cursorSeq: 1, outputTotal: 0, lossy: false,
        result: undefined, resultDelivered: false,
        waiters: new Set(), awaited: false, killedByModel: false, killReason: null,
        teardown: false, settled: false, cancelFn: null, closed: false,
        done: deferred(),
      };
      job.done.resolve ||= () => {};
      jobs.set(id, job);
      owners.add(owner);
      return publicJob(job);
    },
    bind(id, { cancel } = {}) {
      const job = jobs.get(id);
      if (!job) return;
      job.cancelFn = typeof cancel === 'function' ? cancel : null;
    },
    append,
    finish,
    fail(id, error) {
      finish(id, { error });
    },
    get(id, owner) { return publicJob(need(owner, id)); },
    has(id) { return jobs.has(id); },
    terminal(id) { const job = jobs.get(id); return !!job && isTerminal(job); },
    list(owner) { return ownedJobs(owner).map(publicJob); },
    read(owner, id) {
      const job = need(owner, id);
      withdrawNotice(owner, id);
      return readBody(job);
    },
    readRendered(owner, id, args = {}) {
      return { job: need(owner, id), ...waitOptions(owner, id, args) };
    },
    async output(owner, args = {}, { signal = null } = {}) {
      const id = String(args.job_id ?? '');
      const job = need(owner, id);
      const { timeoutMs } = waitOptions(owner, id, args);
      withdrawNotice(owner, id);
      if (args.wait === true) await wait(id, owner, timeoutMs, signal);
      const body = readBody(job);
      return { ...body, rendered: renderedRead(body) };
    },
    kill(owner, id, reason) {
      const job = need(owner, id);
      if (isTerminal(job)) return { outcome: 'already-finished', job: publicJob(job) };
      const why = reason === undefined || reason === null ? null : String(reason).trim() || null;
      job.killedByModel = true;
      job.killReason = why;
      job.status = 'stopping';
      try { job.cancelFn?.(why); } catch (error) {
        job.status = 'running';
        throw new JobError(error?.message ? String(error.message) : 'The job could not be stopped.', 'job-cancel-failed');
      }
      return { outcome: 'cancellation-requested', job: publicJob(job) };
    },
    /** Take every pending completion notice for one owner (called by a running turn). */
    takeNotices(owner) {
      const list = notices.get(owner);
      if (!list || !list.length) return [];
      notices.delete(owner);
      const out = [];
      for (const item of list) {
        const job = jobs.get(item.jobId);
        if (!job) continue;
        out.push({ id: job.id, text: noticeText(job), inline: job.outputTotal <= inlineOutputBytes });
      }
      return out;
    },
    stopOwner,
    quiesceOwner,
    liveCount(owner) { return ownedJobs(owner).filter(job => !isTerminal(job)).length; },
    /** Remove every job of one owner at session end, stopping any live child first. */
    forgetOwner(owner, { reason = 'Session ended' } = {}) {
      const list = ownedJobs(owner);
      for (const job of list) {
        job.teardown = true;
        job.killedByModel = false;
        if (!isTerminal(job)) {
          job.killReason = reason;
          job.status = 'stopping';
          try { job.cancelFn?.(reason); } catch { /* already gone */ }
        }
        jobs.delete(job.id);
      }
      notices.delete(owner);
      owners.delete(owner);
      return list.length;
    },
    async close() {
      const live = [...jobs.values()];
      for (const job of live) {
        job.teardown = true;
        job.killedByModel = false;
        if (!isTerminal(job)) {
          job.killReason = 'Host shutting down';
          job.status = 'stopping';
          try { job.cancelFn?.('Host shutting down'); } catch { /* already gone */ }
        }
      }
      await Promise.race([
        Promise.allSettled(live.map(job => job.done.promise)),
        new Promise(resolve => { setTimeout(resolve, 3000).unref?.(); }),
      ]);
      jobs.clear();
      notices.clear();
      owners.clear();
    },
    stats() { return { total: jobs.size, running: [...jobs.values()].filter(job => !isTerminal(job)).length }; },
  };
}

/** The get/read/list/kill tools, grouped under Settings -> Tools -> Long-running jobs. */
export function createJobTools({ jobs } = {}) {
  const failure = error => ({
    ok: false,
    error: { code: error?.code ?? 'job-error', message: error?.message ? String(error.message) : 'The job action failed.' },
  });
  const output = {
    name: 'job_output',
    group: 'jobs',
    description: 'Read a background job: output since the previous read, or the result of a finished job. Set wait: true to block until the job settles or the timeout expires; a timed-out wait leaves it running.',
    parameters: {
      type: 'object',
      properties: {
        job_id: { type: 'string', minLength: 1, description: 'Job id returned by the tool that started the background work.' },
        wait: { type: 'boolean', description: 'Block until the job finishes or the timeout expires; a timed-out wait leaves the job running. Defaults to false.' },
        timeout_ms: { type: 'number', description: 'Max wait in milliseconds with wait: true. Defaults to 30000, maximum 600000.' },
      },
      required: ['job_id'],
      additionalProperties: false,
    },
    execute: async (args, context) => {
      try {
        const body = await jobs.output(context?.chatId, args, { signal: context?.signal ?? null });
        return {
          ok: true, text: body.text, job: body.job, output: body.rendered,
          ...(body.rendered ? {} : {}),
        };
      } catch (error) { return failure(error); }
    },
  };
  const list = {
    name: 'job_list',
    group: 'jobs',
    description: 'List your background jobs (running and finished) with their ids, kinds, statuses and labels.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    execute: async (_args, context) => {
      const items = jobs.list(context?.chatId);
      const text = items.length === 0
        ? '(no background jobs)'
        : items.map(job => `${job.id} [${job.kind}] ${job.status} — ${job.label}`).join('\n');
      return { ok: true, jobs: items, text, output: text };
    },
  };
  const kill = {
    name: 'job_kill',
    group: 'jobs',
    description: 'Request cancellation of a running background job immediately. It settles as killed once its work stops.',
    parameters: {
      type: 'object',
      properties: {
        job_id: { type: 'string', minLength: 1, description: 'Job id returned by the tool that started the background work.' },
        reason: { type: 'string', description: 'Optional short reason, recorded and forwarded to the job.' },
      },
      required: ['job_id'],
      additionalProperties: false,
    },
    execute: async (args, context) => {
      try {
        const result = jobs.kill(context?.chatId, args.job_id, args.reason);
        const text = result.outcome === 'already-finished'
          ? `job ${result.job.id} had already finished ${jobStatusLine(result.job)}`
          : `requested cancellation of job ${result.job.id}`;
        return { ok: true, outcome: result.outcome, job: result.job, text, output: text };
      } catch (error) { return failure(error); }
    },
  };
  return [list, output, kill];
}
