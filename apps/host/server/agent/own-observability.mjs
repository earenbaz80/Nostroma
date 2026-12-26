/**
 * Observability for Nostroma's own agent loop.
 *
 * Every turn appends JSONL events to <dataDir>/agent/own/traces/<sessionId>.jsonl:
 *   model  - one model request: model, local flag, round, latency, tokens, retries, cost
 *   retry  - one retried model request: attempt, delay, error code/status, message (redacted)
 *   tool   - one tool card outcome: name, callId, state, duration
 *   turn   - the turn summary: status, duration, tokens, retries, cost
 *
 * Cost comes from a per-million-token price. Prices are read from the target's `pricing`
 * ({ inputPerM, outputPerM } on the connection or model), or from the optional `prices` table
 * keyed by model id or route. A local model is free (0); an API model with no configured price
 * reports null instead of a guessed figure. Trace writes never break a turn.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { providerFor } from './own-providers.mjs';
import { join } from 'node:path';

const safeFile = value => String(value ?? '').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 120) || 'unknown';

export function createOwnObservability({ dataDir, log = () => {}, now = Date.now }) {
  const dir = join(String(dataDir ?? ''), 'agent', 'own', 'traces');
  const fileOf = sessionId => join(dir, `${safeFile(sessionId)}.jsonl`);

  function record(sessionId, event) {
    if (!sessionId) return;
    try {
      mkdirSync(dir, { recursive: true });
      const line = JSON.stringify({ at: new Date(now()).toISOString(), ...event });
      appendFileSync(fileOf(sessionId), `${line}\n`, 'utf8');
    } catch (e) {
      try { log(`own · trace write failed: ${String(e?.message ?? e)}`); } catch { /* logging is best effort */ }
    }
  }

  function read(sessionId) {
    try {
      if (!sessionId || !existsSync(fileOf(sessionId))) return [];
      const text = readFileSync(fileOf(sessionId), 'utf8');
      const events = [];
      for (const line of text.split(/\r?\n/)) {
        if (!line.trim()) continue;
        try {
          const parsed = JSON.parse(line);
          if (parsed && typeof parsed === 'object') events.push(parsed);
        } catch { /* a torn line from a crash is skipped */ }
      }
      return events;
    } catch { return []; }
  }

  return { dir, fileOf, record, read };
}

function normalizePrice(value) {
  if (!value || typeof value !== 'object') return null;
  const input = Number(value.inputPerM ?? value.inPerM ?? value.priceInPerM ?? value.input ?? value.in);
  const output = Number(value.outputPerM ?? value.outPerM ?? value.priceOutPerM ?? value.output ?? value.out);
  if (!Number.isFinite(input) || !Number.isFinite(output) || input < 0 || output < 0) return null;
  return { inputPerM: input, outputPerM: output };
}

/** The price per million tokens for a target, or null when none is configured. Local models are free. */
export function priceFor(target, prices = null) {
  if (!target) return null;
  if (providerFor(target).local) return { inputPerM: 0, outputPerM: 0 };
  const direct = normalizePrice(target.pricing);
  if (direct) return direct;
  if (prices && typeof prices === 'object') {
    const byModel = normalizePrice(prices[target.modelId]);
    if (byModel) return byModel;
    const byRoute = normalizePrice(prices[target.route]);
    if (byRoute) return byRoute;
  }
  return null;
}

/** The cost in USD of the given token counts for a target, or null when tokens or price are unknown. */
export function costUsdFor({ target, tokensIn, tokensOut, prices = null } = {}) {
  if (!target) return null;
  if (providerFor(target).local) return 0;
  const price = priceFor(target, prices);
  if (!price) return null;
  const hasIn = Number.isFinite(Number(tokensIn)) && tokensIn !== null && tokensIn !== undefined;
  const hasOut = Number.isFinite(Number(tokensOut)) && tokensOut !== null && tokensOut !== undefined;
  if (!hasIn && !hasOut) return null;
  const inTokens = hasIn ? Math.max(0, Number(tokensIn)) : 0;
  const outTokens = hasOut ? Math.max(0, Number(tokensOut)) : 0;
  const cost = (inTokens / 1_000_000) * price.inputPerM + (outTokens / 1_000_000) * price.outputPerM;
  return Number(cost.toFixed(6));
}
