#!/usr/bin/env node
/**
 * P3.4: long-context test with a REAL loaded local Nostroma engine.
 *
 * It does not start, stop or load a model. Point it at a running engine with a loaded model whose
 * context is at least 64K, and it runs the own runtime at a 32K and a 64K logical window:
 *
 *   node scripts/own-p34-long-context.mjs
 *   node scripts/own-p34-long-context.mjs --base-url http://127.0.0.1:8080 --key-env NOSTROMA_API_KEY
 *
 * The script records the model, quantization, hardware, app version and engine version in a JSON
 * report. It records completion and token figures only; it makes no speed claim and stores no
 * timing or tokens-per-second fields.
 *
 * Each turn is sized from the engine's own count endpoint (about 28% of the logical window). A
 * short confirmation sentence with greedy decoding (temperature 0) and line stops keeps
 * generation small and repeatable. As later turns add clipped history, measured pressure plus the
 * next message cross the fit threshold, so the own loop summarizes earlier messages before the
 * request is sent. Every turn must finish with `done`, emit no error frame and make at least one
 * model request; each window must summarize at least once and emit at least one compaction note.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createOwnRuntime } from '../server/agent/own-loop.mjs';
import { streamChat } from '../server/agent/own-model.mjs';
import { countTokens } from '../server/agent/context-fit.mjs';

const SCRIPT_DIR = import.meta.dirname;
const REPO_ROOT = resolve(SCRIPT_DIR, '..', '..', '..');
const WINDOWS = [32768, 65536];
const DEFAULT_BASE_URL = 'http://127.0.0.1:8080';
const PROMPT_WINDOW_SHARE = 0.28;
const NORMAL_MAX_TOKENS = 512;
const SUMMARY_MAX_TOKENS = 1024;
const NORMAL_STOP = ['\n', 'Context-window check'];
const SUMMARY_TIMEOUT_MS = 120_000;
const DENSE_SEED = 'alpha beta gamma delta epsilon zeta eta theta ';

const HELP = `P3.4 long-context test with a real loaded local Nostroma model

Usage:
  node scripts/own-p34-long-context.mjs [options]

Options:
  --base-url URL          Engine address (default: NOSTROMA_URL or http://127.0.0.1:8080)
  --key KEY               API key (prefer --key-env or NOSTROMA_API_KEY; never written to the report)
  --key-env NAME          Environment variable that holds the API key (default: NOSTROMA_API_KEY)
  --model ID              Model id (default: first loaded model in /v1/models)
  --quantization NAME     Quantization label when it cannot be read from the model path
  --engine-version VER    Engine version when /props does not report build_info
  --hardware-label TEXT   Extra hardware label when the local probes do not name the card
  --rounds N              Dense chat rounds per window (default: 9)
  --report PATH           JSON report path (default: docs/p34-long-context-real-<UTC>.json)
  --help                  Show this help

The engine must have a loaded model with a context of at least 65536 tokens and answer the
/v1/messages/count_tokens endpoint. The run writes a JSON report with model, quantization,
hardware, app version and engine version. It records no speed figures.
`;

function fail(message, code = 2) {
  console.error(`p34: ${message}`);
  process.exit(code);
}

function parseArgs(argv) {
  const options = {
    baseUrl: process.env.NOSTROMA_URL || DEFAULT_BASE_URL,
    key: null,
    keyEnv: 'NOSTROMA_API_KEY',
    model: null,
    quantization: null,
    engineVersion: null,
    hardwareLabel: null,
    rounds: 9,
    report: null,
  };
  const need = (index, name) => {
    if (index + 1 >= argv.length) fail(`${name} needs a value.`);
    return argv[index + 1];
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    switch (arg) {
      case '--help':
      case '-h':
        console.log(HELP);
        process.exit(0);
        break;
      case '--base-url':
        options.baseUrl = need(i, arg);
        i++;
        break;
      case '--key':
        options.key = need(i, arg);
        i++;
        break;
      case '--key-env':
        options.keyEnv = need(i, arg);
        i++;
        break;
      case '--model':
        options.model = need(i, arg);
        i++;
        break;
      case '--quantization':
        options.quantization = need(i, arg);
        i++;
        break;
      case '--engine-version':
        options.engineVersion = need(i, arg);
        i++;
        break;
      case '--hardware-label':
        options.hardwareLabel = need(i, arg);
        i++;
        break;
      case '--rounds': {
        const value = Number(need(i, arg));
        if (!Number.isInteger(value) || value < 2 || value > 64) fail('--rounds must be a whole number from 2 to 64.');
        options.rounds = value;
        i++;
        break;
      }
      case '--report':
        options.report = need(i, arg);
        i++;
        break;
      default:
        fail(`Unknown option: ${arg}. Use --help for usage.`);
    }
  }
  if (options.key == null) {
    const envName = String(options.keyEnv || '').trim();
    if (!envName) fail('--key-env needs an environment variable name.');
    options.key = process.env[envName] || '';
  }
  options.baseUrl = normalizeBaseUrl(options.baseUrl);
  return options;
}

function normalizeBaseUrl(input) {
  const raw = String(input ?? '').trim().replace(/\/+$/, '');
  if (!raw) fail('--base-url needs an address.');
  let parsed;
  try { parsed = new URL(raw); } catch { fail(`Not a valid URL: ${input}`); }
  if (!['http:', 'https:'].includes(parsed.protocol)) fail(`Only http and https are supported: ${input}`);
  let path = parsed.pathname.replace(/\/+$/, '');
  if (/\/v1$/.test(path)) path = path.slice(0, -3);
  return `${parsed.origin}${path}`;
}

async function getJson(url, { key = '', timeoutMs = 10_000 } = {}) {
  let res;
  try {
    res = await fetch(url, {
      headers: key ? { authorization: `Bearer ${key}` } : {},
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    throw new Error(`The engine did not answer at ${url} (${error?.message ?? error}). Start or load a model, or pass --base-url.`);
  }
  if (res.status === 401 || res.status === 403) {
    throw new Error(`The engine refused the request at ${url}. Set an API key in the environment named by --key-env (default NOSTROMA_API_KEY) or pass --key.`);
  }
  if (!res.ok) throw new Error(`The engine answered ${res.status} at ${url}.`);
  try { return await res.json(); } catch { throw new Error(`The engine sent a non-JSON answer at ${url}.`); }
}

function extractQuantization(...values) {
  const pattern = /(?:^|[^A-Za-z0-9])((?:UD-)?(?:TQ\d+(?:_[A-Z0-9]+)?|IQ\d+(?:_[A-Z0-9]+)+|Q\d+_[A-Z0-9_]+|BF16|F16|F32|MXFP4(?:_[A-Z0-9]+)?))(?=[^A-Za-z0-9]|$)/i;
  for (const value of values) {
    if (typeof value !== 'string' || !value.trim()) continue;
    const base = value.split(/[\\/]/).filter(Boolean).pop() ?? value;
    for (const candidate of [base, value]) {
      const match = pattern.exec(candidate);
      if (match) return match[1].toUpperCase();
    }
  }
  return null;
}

function commandLine(command, args, timeoutMs = 8000) {
  try {
    const result = spawnSync(command, args, { encoding: 'utf8', timeout: timeoutMs });
    if (result.error || result.status !== 0) return null;
    return String(result.stdout ?? '').trim();
  } catch { return null; }
}

function probeHardware(label = null) {
  const cpus = os.cpus();
  const cpu = cpus[0]?.model?.trim() || 'unknown processor';
  const memoryGiB = Number((os.totalmem() / 1024 ** 3).toFixed(1));
  const gpus = [];
  const nvidia = commandLine('nvidia-smi', ['--query-gpu=name,memory.total,driver_version', '--format=csv,noheader']);
  if (nvidia) {
    for (const line of nvidia.split(/\r?\n/)) {
      const parts = line.split(',').map(part => part.trim()).filter(Boolean);
      if (parts.length >= 2) {
        gpus.push({ name: parts[0], memory: parts[1], ...(parts[2] ? { driver: parts[2] } : {}) });
      }
    }
  }
  const hardware = {
    os: `${process.platform} ${os.release()} (${process.arch})`,
    cpu,
    logicalCores: cpus.length,
    memoryGiB,
    gpus,
    ...(gpus.length ? { gpuProbe: 'nvidia-smi' } : { gpuProbe: 'none' }),
    ...(label ? { label: String(label).trim(), labelSource: 'argument' } : {}),
  };
  if (hardware.label && !hardware.gpus.length) hardware.gpuProbe = 'argument';
  return hardware;
}

function engineInfoFromProps(props) {
  const info = props && typeof props === 'object' ? props : {};
  const buildInfo = typeof info.build_info === 'string' ? info.build_info.trim() : '';
  const match = /(\d+(?:\.\d+)+(?:[-+][A-Za-z0-9._-]+)?)/.exec(buildInfo);
  return {
    buildInfo: buildInfo || null,
    version: match?.[1] ?? null,
  };
}

function appVersion() {
  try {
    const pkg = JSON.parse(readFileSync(join(SCRIPT_DIR, '..', 'package.json'), 'utf8'));
    return typeof pkg.version === 'string' ? pkg.version : null;
  } catch { return null; }
}

function denseText(chars) {
  const length = Math.max(1, Math.round(chars));
  return DENSE_SEED.repeat(Math.ceil(length / DENSE_SEED.length)).slice(0, length);
}

function roundPrompt(round, rounds, dense) {
  return [
    `Context-window check, round ${round + 1} of ${rounds}.`,
    'Do not use any tools. Reply with one short sentence that confirms this round is complete, then stop.',
    '',
    'Reference text follows. Ignore its meaning and do not repeat it.',
    '',
    dense,
    '',
    `End of reference text. Reply with one short sentence that confirms round ${round + 1} is complete, then stop.`,
  ].join('\n');
}

async function calibrateDense({ root, key, modelId, window, rounds }) {
  const targetTokens = Math.floor(window * PROMPT_WINDOW_SHARE);
  let chars = Math.max(2000, Math.ceil(targetTokens * 5.5));
  let dense = denseText(chars);
  let tokens = null;
  for (let attempt = 0; attempt < 5; attempt++) {
    tokens = await countTokens({
      baseUrl: `${root}/v1`, key, model: modelId,
      text: roundPrompt(0, rounds, dense),
    });
    if (tokens == null) {
      throw new Error('The engine did not answer /v1/messages/count_tokens. P3.4 needs the engine tokenizer to size the test messages.');
    }
    if (Math.abs(tokens - targetTokens) <= Math.max(100, Math.floor(targetTokens * 0.02))) break;
    const scale = targetTokens / Math.max(1, tokens);
    chars = Math.max(1000, Math.floor(chars * scale));
    dense = denseText(chars);
  }
  if (tokens == null || tokens > Math.floor(window * 0.45)) {
    throw new Error(`Could not size the ${window}-token test message with the engine count endpoint (last count: ${tokens ?? 'none'}).`);
  }
  return { targetTokens, measuredTokens: tokens, dense };
}

function frameText(frame) {
  return typeof frame?.text === 'string' ? frame.text : '';
}

function lastUserText(messages) {
  if (!Array.isArray(messages)) return '';
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (message?.role !== 'user') continue;
    if (typeof message.content === 'string') return message.content;
    if (Array.isArray(message.content)) return message.content.map(part => (typeof part?.text === 'string' ? part.text : '')).join(' ');
    return '';
  }
  return '';
}

async function runWindow({ root, key, modelId, loadedContext, window, rounds }) {
  const scratch = mkdtempSync(join(tmpdir(), `nostroma-p34-${window}-`));
  const dataDir = join(scratch, 'data');
  mkdirSync(dataDir, { recursive: true });
  const stats = { normalRequests: 0, summaryRequests: 0, summaryReplies: 0 };
  const cappedStream = async options => {
    const summary = /summarize this earlier conversation/i.test(lastUserText(options?.messages));
    if (summary) stats.summaryRequests += 1; else stats.normalRequests += 1;
    const reply = await streamChat({
      ...options,
      maxTokens: summary ? SUMMARY_MAX_TOKENS : NORMAL_MAX_TOKENS,
      temperature: 0,
      stop: summary ? null : NORMAL_STOP,
    });
    if (summary && typeof reply?.content === 'string' && reply.content.trim()) stats.summaryReplies += 1;
    return reply;
  };
  const runtime = createOwnRuntime({
    dataDir,
    localInstances: () => [{
      id: `p34-${window}`, label: `P3.4 ${window}`, modelId,
      baseUrl: `${root}/v1`, key, context: window, slots: 1,
      vision: false, supportsMedium: false,
    }],
    toolDefinitions: [],
    stream: cappedStream,
    summaryTimeoutMs: SUMMARY_TIMEOUT_MS,
  });
  const result = {
    window,
    logicalWindowTokens: window,
    loadedContextTokens: loadedContext,
    rounds,
    completedRounds: 0,
    promptTargetTokens: null,
    promptMeasuredTokens: null,
    normalModelRequests: 0,
    summaryRequests: 0,
    summaryReplies: 0,
    compactionNotes: 0,
    contextFrames: 0,
    peakContextTokens: null,
    finalContextTokens: null,
    errors: [],
    pass: false,
    roundResults: [],
  };
  try {
    const dense = await calibrateDense({ root, key, modelId, window, rounds });
    result.promptTargetTokens = dense.targetTokens;
    result.promptMeasuredTokens = dense.measuredTokens;
    const history = [];
    const chatId = `p34-long-${window}`;
    for (let round = 0; round < rounds; round++) {
      const message = roundPrompt(round, rounds, dense.dense);
      const frames = [];
      const turn = await runtime.runTurn({
        chatId,
        message,
        workspacePath: scratch,
        history: [...history],
        mode: 'plan',
        thinking: 'Off',
        canAsk: false,
        onFrame: frame => frames.push(frame),
      });
      const errors = frames.filter(frame => frame.type === 'error');
      const done = frames.filter(frame => frame.type === 'done').at(-1) ?? null;
      const answer = frames.filter(frame => frame.type === 'delta' && !frame.own && !frame.noteReason)
        .map(frame => frameText(frame)).join('').trim();
      const notes = frames.filter(frame => frame.type === 'delta' && frame.noteReason === 'compacted');
      const contexts = frames.filter(frame => frame.type === 'context');
      const contextTokens = Number(done?.contextTokens ?? contexts.at(-1)?.contextTokens);
      const roundError = turn?.error || errors[0]?.message || null;
      const roundOk = !roundError
        && done?.finishReason === 'stop'
        && answer.length > 0
        && contexts.length > 0
        && Number.isFinite(contextTokens) && contextTokens > 0;
      result.roundResults.push({
        round: round + 1,
        ok: roundOk,
        finishReason: done?.finishReason ?? null,
        contextTokens: Number.isFinite(contextTokens) ? contextTokens : null,
        answerChars: answer.length,
        agentNotes: notes.length,
        error: roundError || (roundOk ? null : 'turn ended without a normal stop, an answer and a context frame'),
      });
      if (Number.isFinite(contextTokens) && contextTokens > 0) {
        result.peakContextTokens = Math.max(result.peakContextTokens ?? 0, contextTokens);
        result.finalContextTokens = contextTokens;
      }
      if (errors.length) {
        for (const frame of errors) result.errors.push({ round: round + 1, code: frame.code ?? null, message: frame.message ?? 'error frame' });
      }
      result.compactionNotes += notes.length;
      result.contextFrames += contexts.length;
      if (!roundOk) break;
      result.completedRounds += 1;
      history.push({ role: 'user', content: message }, { role: 'assistant', content: answer });
    }
    result.normalModelRequests = stats.normalRequests;
    result.summaryRequests = stats.summaryRequests;
    result.summaryReplies = stats.summaryReplies;
    const failures = [];
    if (result.completedRounds !== rounds) failures.push(`completed ${result.completedRounds}/${rounds} rounds`);
    if (result.errors.length) failures.push(`${result.errors.length} error frame(s)`);
    if (result.normalModelRequests < rounds) failures.push(`only ${result.normalModelRequests} normal model request(s) for ${rounds} rounds`);
    if (result.summaryRequests < 1) failures.push('no summary request was made');
    if (result.summaryReplies < 1) failures.push('no summary reply was non-empty');
    if (result.compactionNotes < 1) failures.push('no compaction note reached the chat');
    result.failures = failures;
    result.pass = failures.length === 0;
  } catch (error) {
    result.errors.push({ round: result.completedRounds + 1, code: 'script-error', message: error?.message ?? String(error) });
    result.failures = [error?.message ?? String(error)];
    result.normalModelRequests = stats.normalRequests;
    result.summaryRequests = stats.summaryRequests;
    result.summaryReplies = stats.summaryReplies;
    result.pass = false;
  } finally {
    try { await runtime.close(); } catch { /* best effort */ }
    try { rmSync(scratch, { recursive: true, force: true, maxRetries: 3 }); } catch { /* best effort */ }
  }
  return result;
}

function stampOf(date) {
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z').replace(/[-:]/g, '').replace('T', '-');
}

function formatHardware(hardware) {
  const parts = [];
  if (hardware.label) parts.push(hardware.label);
  if (hardware.gpus?.length) {
    for (const gpu of hardware.gpus) {
      parts.push([gpu.name, gpu.memory, gpu.driver ? `driver ${gpu.driver}` : null].filter(Boolean).join(', '));
    }
  }
  if (!parts.length) parts.push('GPU not detected by probe');
  parts.push(`CPU ${hardware.cpu}`);
  parts.push(`${hardware.memoryGiB} GiB RAM`);
  parts.push(hardware.os);
  return parts.join('; ');
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const { root, key } = { root: options.baseUrl, key: options.key || '' };
  const startedAt = new Date();

  const health = await getJson(`${root}/health`, { key, timeoutMs: 5000 }).catch(error => fail(error.message));
  const models = await getJson(`${root}/v1/models`, { key }).catch(error => fail(error.message));
  const listed = Array.isArray(models?.data) ? models.data.filter(row => row && typeof row.id === 'string') : [];
  if (!listed.length) fail(`No model is loaded at ${root}. Load a model in Models or with nostroma launch, then run this script again.`);
  const entry = options.model ? listed.find(row => row.id === options.model) : listed[0];
  if (!entry) fail(`Model "${options.model}" is not listed at ${root}. Loaded models: ${listed.map(row => row.id).join(', ')}.`);
  if (entry.status?.value === 'unloaded' || health?.loaded === false) {
    fail(`The engine at ${root} reports the model as not loaded. Load a model first, then run this script again.`);
  }
  const modelId = entry.id;

  let props = {};
  try { props = await getJson(`${root}/props`, { key }); } catch (error) {
    if (!String(error?.message ?? '').includes('404')) throw error;
  }
  const loadedContext = Number(health?.max_context) || Number(entry?.meta?.n_ctx) || Number(props?.default_generation_settings?.n_ctx) || 0;
  if (!(loadedContext > 0)) fail('The engine did not report its loaded context size (/health max_context, /v1/models meta.n_ctx or /props).');
  if (loadedContext < 65536) {
    fail(`The loaded model reports a ${loadedContext}-token window. P3.4 needs 65536 tokens or more for the 64K run. Reload the model at 64K or more, then run this script again.`);
  }

  const preflightCount = await countTokens({ baseUrl: `${root}/v1`, key, model: modelId, text: 'context check' });
  if (preflightCount == null) {
    fail('The engine did not answer /v1/messages/count_tokens. P3.4 needs the engine tokenizer; update the engine or remove the count problem first.');
  }

  const detected = engineInfoFromProps(props);
  const engineVersion = options.engineVersion
    ? { version: String(options.engineVersion), source: 'argument' }
    : { version: detected.version, source: detected.version ? 'props.build_info' : null };
  const modelPath = typeof props?.model_path === 'string' ? props.model_path : null;
  const quantization = options.quantization
    ? { value: String(options.quantization).trim(), source: 'argument' }
    : { value: extractQuantization(modelPath, entry.id, modelId), source: extractQuantization(modelPath, entry.id, modelId) ? (modelPath ? 'props.model_path' : 'model id') : null };
  const hardware = probeHardware(options.hardwareLabel);
  const app = appVersion();

  console.log('P3.4 real-engine long-context run');
  console.log(`endpoint: ${root}`);
  console.log(`model: ${modelId}${modelPath ? ` (${modelPath})` : ''}`);
  console.log(`quantization: ${quantization.value ?? 'unknown'}${quantization.value ? '' : ' (pass --quantization NAME to record it)'}`);
  console.log(`engine version: ${engineVersion.version ?? 'unknown'}${engineVersion.version ? ` (${engineVersion.source})` : ''}`);
  console.log(`app version: ${app ?? 'unknown'}`);
  console.log(`hardware: ${formatHardware(hardware)}`);
  console.log(`loaded context: ${loadedContext} tokens; logical windows: ${WINDOWS.map(value => `${value / 1024}K`).join(', ')}; rounds per window: ${options.rounds}`);

  const windows = [];
  for (const window of WINDOWS) {
    const windowResult = await runWindow({ root, key, modelId, loadedContext, window, rounds: options.rounds });
    windows.push(windowResult);
    const status = windowResult.pass ? 'PASS' : 'FAIL';
    const peak = windowResult.peakContextTokens != null ? `${windowResult.peakContextTokens}/${window}` : 'none';
    const failures = windowResult.pass ? '' : ` (${windowResult.failures.join('; ')})`;
    console.log(`${window / 1024}K: ${status} rounds ${windowResult.completedRounds}/${windowResult.rounds}, normal requests ${windowResult.normalModelRequests}, summary requests ${windowResult.summaryRequests}, summary replies ${windowResult.summaryReplies}, compaction notes ${windowResult.compactionNotes}, peak context ${peak}${failures}`);
  }

  const pass = windows.every(item => item.pass);
  const reportPath = options.report
    ? resolve(process.cwd(), options.report)
    : join(REPO_ROOT, 'docs', `p34-long-context-real-${stampOf(startedAt)}.json`);
  const report = {
    schema: 1,
    task: 'P3.4',
    result: pass ? 'pass' : 'fail',
    note: 'No speed claim. This report records model, quantization, hardware and version metadata, turn completion, token figures and compaction activity only.',
    date: startedAt.toISOString(),
    endpoint: root,
    app: { version: app, node: process.version },
    engine: { version: engineVersion.version, source: engineVersion.source, buildInfo: detected.buildInfo },
    model: {
      id: modelId,
      path: modelPath,
      loadedContextTokens: loadedContext,
      quantization: quantization.value,
      quantizationSource: quantization.source,
    },
    hardware,
    configuration: {
      windows: WINDOWS,
      roundsPerWindow: options.rounds,
      promptWindowShare: PROMPT_WINDOW_SHARE,
      normalMaxTokens: NORMAL_MAX_TOKENS,
      summaryMaxTokens: SUMMARY_MAX_TOKENS,
      temperature: 0,
      normalStop: NORMAL_STOP,
      toolsDisabled: true,
    },
    windows,
    failures: windows.flatMap(item => (item.pass ? [] : item.failures.map(failure => `${item.window / 1024}K: ${failure}`))),
  };
  try {
    mkdirSync(dirname(reportPath), { recursive: true });
    writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  } catch (error) {
    fail(`Could not write the report to ${reportPath}: ${error?.message ?? error}`, 1);
  }
  console.log(`report: ${reportPath}`);
  console.log('no speed claim: this run records completion and token figures only.');
  process.exit(pass ? 0 : 1);
}

main().catch(error => fail(error?.message ?? String(error), 2));
