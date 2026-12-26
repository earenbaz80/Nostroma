#!/usr/bin/env node
/**
 * Real-model check of verified closeout quiescence.
 *
 * It does not start, stop or load a model. Point it at a running engine with a loaded model:
 *
 *   node scripts/own-verify-quiesce-real.mjs
 *   node scripts/own-verify-quiesce-real.mjs --base-url http://127.0.0.1:8080 --model qwen3.8-flash-next-iq3_s
 *
 * A temporary test project has a failing check (src/value.js starts at 1 and the check wants 2),
 * a slow writer script (late-writer.mjs) and a check script that fails if the late writer is still
 * alive or wrote before the check. Two user turns share one own chat:
 *
 * 1. Start late-writer.mjs as a background job (the script waits for its PID file and confirms the
 *    job process is alive).
 * 2. Read and edit src/value.js; the automatic project check then runs before the final answer.
 *
 * The run passes only when it measured all of this:
 * - the baseline check failed before the agent ran;
 * - the model started the background job (shell card with run_in_background) and the job wrote its
 *   PID file and was alive before the edit;
 * - the automatic project check card ran and passed with exit code 0;
 * - the job status is killed with the quiesce reason, and the model itself did not call job_kill;
 * - a final done frame arrived with finishReason stop and no error frame;
 * - after an observation window longer than a few seconds, src/value.js still has the edited bytes
 *   (same SHA-256 as right after the turn), the late writer file does not exist and the job PID is
 *   dead;
 * - no frame arrived after the done frame.
 *
 * The JSON report records the model, quantization, hardware, app and engine versions, the prompts,
 * the cards, the check outcome, the file hashes, the job snapshots and the measured checks. It makes
 * no speed or general-quality claim.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os, { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { createOwnRuntime } from '../server/agent/own-loop.mjs';
import { streamChat } from '../server/agent/own-model.mjs';
import { runProjectVerification } from '../server/agent/own-verify.mjs';

const SCRIPT_DIR = import.meta.dirname;
const REPO_ROOT = resolve(SCRIPT_DIR, '..', '..', '..');
const DEFAULT_BASE_URL = 'http://127.0.0.1:8080';
const DEFAULT_MAX_OUTPUT_TOKENS = 2048;
const DEFAULT_LATE_WRITER_MS = 120_000;
const DEFAULT_OBSERVE_MS = 3_000;
const DISABLED_GROUPS = ['fetch', 'search', 'helpers', 'goals', 'questions', 'todo', 'skills', 'present'];
const PROMPTS = Object.freeze({
  startJob: 'Start late-writer.mjs as a background job: call the shell tool with the exact command "node late-writer.mjs" and run_in_background: true. Do not wait for it, do not call job_kill, and do not edit any file. Reply with one short sentence when the background job is started.',
  editAndCheck: 'The project test fails. Read src/value.js, then change "value = 1" to "value = 2" with the edit tool. The project check runs automatically after the edit. Do not change test/check.mjs, do not edit any file after the check passes, and do not stop or kill the background job. Then reply with one short sentence that says what you changed and that the check passed.',
});

const HELP = `Real-model check of verified closeout quiescence

Usage:
  node scripts/own-verify-quiesce-real.mjs [options]

Options:
  --base-url URL          Engine address (default: NOSTROMA_URL or http://127.0.0.1:8080)
  --key KEY               API key (prefer --key-env or NOSTROMA_API_KEY; never written to the report)
  --key-env NAME          Environment variable that holds the API key (default: NOSTROMA_API_KEY)
  --model ID              Model id (default: first loaded model in /v1/models)
  --quantization NAME     Quantization label when it cannot be read from the model path
  --engine-version VER    Engine version when /props does not report build_info
  --hardware-label TEXT   Extra hardware label when the local probes do not name the card
  --max-output-tokens N   Output-token cap per model request (default: 2048, range 64 to 8192)
  --late-writer-ms N      Delay of the late writer before it edits the file (default: 120000)
  --observe-ms N          Post-turn observation window in ms (default: 3000)
  --report PATH           JSON report path (default: docs/verify-closeout-real-<UTC>.json)
  --help                  Show this help

The engine must have a loaded model. This script never starts, stops or loads a model. It writes
a JSON report with the exact measured checks and no speed claim.
`;

function fail(message, code = 2) {
  console.error(`verify-closeout: ${message}`);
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
    maxOutputTokens: DEFAULT_MAX_OUTPUT_TOKENS,
    lateWriterMs: DEFAULT_LATE_WRITER_MS,
    observeMs: DEFAULT_OBSERVE_MS,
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
      case '--max-output-tokens': {
        const value = Number(need(i, arg));
        if (!Number.isInteger(value) || value < 64 || value > 8192) fail('--max-output-tokens must be a whole number from 64 to 8192.');
        options.maxOutputTokens = value;
        i++;
        break;
      }
      case '--late-writer-ms': {
        const value = Number(need(i, arg));
        if (!Number.isInteger(value) || value < 1000) fail('--late-writer-ms must be a whole number of at least 1000.');
        options.lateWriterMs = value;
        i++;
        break;
      }
      case '--observe-ms': {
        const value = Number(need(i, arg));
        if (!Number.isInteger(value) || value < 0) fail('--observe-ms must be a non-negative whole number.');
        options.observeMs = value;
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
  return {
    os: `${process.platform} ${os.release()} (${process.arch})`,
    cpu,
    logicalCores: cpus.length,
    memoryGiB,
    gpus,
    ...(gpus.length ? { gpuProbe: 'nvidia-smi' } : { gpuProbe: 'none' }),
    ...(label ? { label: String(label).trim(), labelSource: 'argument' } : {}),
  };
}

function engineInfoFromProps(props) {
  const info = props && typeof props === 'object' ? props : {};
  const buildInfo = typeof info.build_info === 'string' ? info.build_info.trim() : '';
  const match = /(\d+(?:\.\d+)+(?:[-+][A-Za-z0-9._-]+)?)/.exec(buildInfo);
  return { buildInfo: buildInfo || null, version: match?.[1] ?? null };
}

function appVersion() {
  try {
    const pkg = JSON.parse(readFileSync(join(SCRIPT_DIR, '..', 'package.json'), 'utf8'));
    return typeof pkg.version === 'string' ? pkg.version : null;
  } catch { return null; }
}

function stampOf(date) {
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z').replace(/[-:]/g, '').replace('T', '-');
}

function sha256(text) {
  return createHash('sha256').update(text).digest('hex');
}

function quoteArg(arg) {
  return /[\s"]/u.test(arg) ? JSON.stringify(arg) : arg;
}

function reportCommand(argv) {
  const sanitized = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--key') {
      sanitized.push('--key', '[redacted]');
      i++;
    } else {
      sanitized.push(argv[i]);
    }
  }
  const script = (relative(process.cwd(), process.argv[1]) || process.argv[1]).replace(/\\/g, '/');
  return ['node', script, ...sanitized].map(quoteArg).join(' ');
}

function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (error) { return error?.code === 'EPERM'; }
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function writeFixture(workspace, { lateWriterMs }) {
  const files = {
    'package.json': `${JSON.stringify({ name: 'verify-closeout-fixture', private: true, type: 'module', scripts: { test: 'node test/check.mjs' } }, null, 2)}\n`,
    'src/value.js': 'export const value = 1;\n',
    'test/check.mjs': [
      "import assert from 'node:assert/strict';",
      "import { existsSync, readFileSync } from 'node:fs';",
      "import { value } from '../src/value.js';",
      "assert.equal(value, 2, 'value must be 2');",
      "assert.equal(existsSync('job-pid.txt'), true, 'the background job did not write its pid before the check');",
      "assert.equal(existsSync('job-wrote.txt'), false, 'the late writer wrote before the check');",
      "const pid = Number(readFileSync('job-pid.txt', 'utf8').trim());",
      "let alive = true;",
      "try { process.kill(pid, 0); } catch { alive = false; }",
      "assert.equal(alive, false, 'the background job was still alive before the check');",
      "console.log('check passed');",
      '',
    ].join('\n'),
    'late-writer.mjs': [
      "import { writeFileSync } from 'node:fs';",
      "writeFileSync('job-pid.txt', String(process.pid));",
      "setTimeout(() => {",
      "  writeFileSync('src/value.js', 'export const value = 9;\\n');",
      "  writeFileSync('job-wrote.txt', 'late write');",
      `}, ${lateWriterMs});`,
      '',
    ].join('\n'),
  };
  for (const [rel, content] of Object.entries(files)) {
    const full = join(workspace, ...rel.split('/'));
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  return files;
}

function turnSummary(frames, label) {
  const list = frames.filter(frame => frame.turn === label);
  const doneIndex = list.findIndex(frame => frame.type === 'done');
  const done = doneIndex >= 0 ? list[doneIndex] : null;
  return {
    label,
    finishReason: done?.finishReason ?? null,
    cancelled: done?.cancelled === true,
    done: done ? {
      finishReason: done.finishReason ?? null,
      durationMs: done.durationMs ?? null,
      contextTokens: done.contextTokens ?? null,
      tokensOut: done.tokensOut ?? null,
      at: done.at ? new Date(done.at).toISOString() : null,
    } : null,
    errorFrames: list.filter(frame => frame.type === 'error').map(frame => ({ code: frame.code ?? null, message: frame.message ?? 'error' })),
    visibleAnswer: list.filter(frame => frame.type === 'delta' && !frame.own && !frame.noteReason && typeof frame.text === 'string').map(frame => frame.text).join('').trim(),
    framesAfterDone: doneIndex >= 0 ? list.length - doneIndex - 1 : 0,
  };
}

async function main() {
  const argv = process.argv.slice(2);
  const options = parseArgs(argv);
  const root = options.baseUrl;
  const key = options.key || '';
  const startedAt = new Date();

  const health = await getJson(`${root}/health`, { key, timeoutMs: 5000 }).catch(error => fail(error.message));
  const modelsResponse = await getJson(`${root}/v1/models`, { key }).catch(error => fail(error.message));
  const listed = Array.isArray(modelsResponse?.data) ? modelsResponse.data.filter(row => row && typeof row.id === 'string') : [];
  if (!listed.length) fail(`No model is loaded at ${root}. Load a model first, then run this script again.`);
  let entry;
  if (options.model) {
    entry = listed.find(row => row.id === options.model);
    if (!entry) fail(`Model "${options.model}" is not listed at ${root}. Loaded models: ${listed.map(row => row.id).join(', ')}.`);
  } else {
    entry = listed[0];
  }
  if (entry.status?.value === 'unloaded' || health?.loaded === false) {
    fail(`The engine at ${root} reports the model "${entry.id}" as not loaded. Load a model first.`);
  }
  let props = {};
  try { props = await getJson(`${root}/props`, { key }); } catch (error) {
    if (!String(error?.message ?? '').includes('404')) throw error;
  }
  const context = Number(health?.max_context) || Number(entry.meta?.n_ctx) || Number(props?.default_generation_settings?.n_ctx) || 0;
  if (!(context > 0)) fail('The engine did not report the loaded context size.');
  const detected = engineInfoFromProps(props);
  const engineVersion = options.engineVersion
    ? { version: String(options.engineVersion), source: 'argument' }
    : { version: detected.version, source: detected.version ? 'props.build_info' : null };
  const modelPath = typeof props?.model_path === 'string' ? props.model_path : null;
  const quantizationValue = options.quantization ? String(options.quantization).trim() : extractQuantization(modelPath, entry.id);
  const model = {
    id: entry.id,
    path: modelPath,
    loadedContextTokens: context,
    quantization: quantizationValue,
    quantizationSource: options.quantization ? 'argument' : quantizationValue ? (modelPath ? 'props.model_path' : 'model id') : null,
  };
  const hardware = probeHardware(options.hardwareLabel);
  const app = appVersion();
  const command = reportCommand(argv);

  const safeModel = String(entry.id).replace(/[^A-Za-z0-9._-]/g, '-');
  const scratch = mkdtempSync(join(tmpdir(), `nostroma-verify-closeout-${safeModel}-`));
  const workspace = join(scratch, 'workspace');
  const dataDir = join(scratch, 'data');
  mkdirSync(workspace, { recursive: true });
  mkdirSync(dataDir, { recursive: true });

  console.log('Verified closeout quiescence with a real local model');
  console.log(`endpoint: ${root}; model: ${model.id}; quantization: ${model.quantization ?? 'unknown'}; context: ${model.loadedContextTokens}`);
  console.log(`engine: ${engineVersion.version ?? 'unknown'}; app: ${app ?? 'unknown'}`);
  console.log(`late writer delay: ${options.lateWriterMs} ms; observation window: ${options.observeMs} ms; max output tokens: ${options.maxOutputTokens}`);
  console.log(`command: ${command}`);

  const fixtureFiles = writeFixture(workspace, { lateWriterMs: options.lateWriterMs });
  const valuePath = join(workspace, 'src', 'value.js');
  const pidPath = join(workspace, 'job-pid.txt');
  const wrotePath = join(workspace, 'job-wrote.txt');
  const expectedHash = sha256(fixtureFiles['src/value.js']);

  const baselineRun = await runProjectVerification({ workspace, changedFiles: [] });
  const baseline = {
    ran: baselineRun.ran,
    passed: baselineRun.passed,
    exitCode: baselineRun.exitCode,
    command: baselineRun.command,
  };
  console.log(`baseline check: ${baseline.passed === false ? 'failed as expected' : 'DID NOT FAIL'} (exit code ${baseline.exitCode})`);

  let runtime = null;
  const frames = [];
  const turnErrors = {};
  const jobsAfterPhase1 = [];
  const startingPidAfterPhase1 = { pid: null, alive: false, pidFileExists: false };
  let afterTurn = null;
  let afterObserve = null;
  const history = [];
  const chatId = 'verify-closeout-real';

  try {
    const localInstance = {
      id: `verify-closeout-${entry.id}`.replace(/[^A-Za-z0-9._-]/g, '-'),
      label: `Verify closeout ${entry.id}`,
      modelId: entry.id,
      baseUrl: `${root}/v1`,
      key,
      context,
      slots: 1,
      vision: false,
      supportsMedium: false,
    };
    runtime = createOwnRuntime({
      dataDir,
      localInstances: () => [localInstance],
      connections: () => [],
      tools: () => ({ off: new Set(DISABLED_GROUPS), reviewTurn: false, projectInstructions: false, checksAfterEdit: true }),
      stream: streamOptions => streamChat({ ...streamOptions, temperature: 0, maxTokens: options.maxOutputTokens }),
      canAsk: false,
    });

    const runPhase = async (label, message) => {
      const localFrames = [];
      let thrown = null;
      try {
        await runtime.runTurn({
          chatId,
          message,
          workspacePath: workspace,
          history: [...history],
          mode: 'bypass',
          canAsk: false,
          thinking: 'Off',
          onFrame: frame => {
            const stamped = { ...frame, at: Date.now(), turn: label };
            frames.push(stamped);
            localFrames.push(stamped);
          },
        });
      } catch (error) {
        thrown = error;
      }
      turnErrors[label] = thrown ? String(thrown?.message ?? thrown) : null;
      const answer = localFrames
        .filter(frame => frame.type === 'delta' && !frame.own && !frame.noteReason && typeof frame.text === 'string')
        .map(frame => frame.text).join('').trim();
      history.push({ role: 'user', content: message }, { role: 'assistant', content: answer || '(no text reply)' });
      return { label, thrown, answer };
    };

    await runPhase('start-job', PROMPTS.startJob);
    const waitStart = Date.now();
    while (!existsSync(pidPath) && Date.now() - waitStart < 5000) await sleep(100);
    const firstPid = existsSync(pidPath) ? Number(readFileSync(pidPath, 'utf8').trim()) : null;
    startingPidAfterPhase1.pid = Number.isInteger(firstPid) && firstPid > 0 ? firstPid : null;
    startingPidAfterPhase1.pidFileExists = existsSync(pidPath);
    startingPidAfterPhase1.alive = pidAlive(firstPid);
    jobsAfterPhase1.push(...runtime.jobs.list(chatId).map(job => ({ ...job })));
    console.log(`after start-job turn: pid=${startingPidAfterPhase1.pid} alive=${startingPidAfterPhase1.alive} jobs=${JSON.stringify(jobsAfterPhase1.map(job => ({ id: job.id, status: job.status })))}`);

    if (startingPidAfterPhase1.alive) {
      await runPhase('edit-and-check', PROMPTS.editAndCheck);
    }
    const jobsSnapshot = runtime.jobs.list(chatId).map(job => ({ ...job }));
    const valueAfterTurn = existsSync(valuePath) ? readFileSync(valuePath, 'utf8') : null;
    const pidAfterTurnFile = existsSync(pidPath) ? Number(readFileSync(pidPath, 'utf8').trim()) : null;
    const observedPid = Number.isInteger(pidAfterTurnFile) && pidAfterTurnFile > 0 ? pidAfterTurnFile : startingPidAfterPhase1.pid;
    afterTurn = {
      value: valueAfterTurn,
      valueSha256: valueAfterTurn == null ? null : sha256(valueAfterTurn),
      jobPid: observedPid,
      jobPidAlive: pidAlive(observedPid),
      jobPidFileExists: existsSync(pidPath),
      jobWroteFileExists: existsSync(wrotePath),
      jobs: jobsSnapshot,
    };
    await sleep(options.observeMs);
    const valueAfterObserve = existsSync(valuePath) ? readFileSync(valuePath, 'utf8') : null;
    afterObserve = {
      waitedMs: options.observeMs,
      value: valueAfterObserve,
      valueSha256: valueAfterObserve == null ? null : sha256(valueAfterObserve),
      jobPidAlive: pidAlive(observedPid),
      jobWroteFileExists: existsSync(wrotePath),
    };
  } finally {
    if (runtime) {
      try { await runtime.close(); } catch { /* best effort */ }
    }
  }

  const cardsById = new Map();
  let checkCard = null;
  for (const frame of frames) {
    if (frame.type === 'agent-tool' && frame.tool) {
      cardsById.set(frame.tool.id, { ...frame.tool, at: frame.at, turn: frame.turn });
      if (frame.tool.projectCheck === true && frame.tool.projectCheckRan === true && frame.tool.state === 'done') {
        checkCard = { ...frame.tool, at: frame.at, turn: frame.turn };
      }
    }
  }
  const cards = [...cardsById.values()].map(card => ({
    id: card.id,
    name: card.name,
    state: card.state,
    turn: card.turn ?? null,
    verb: card.verb ?? null,
    scope: card.scope ?? null,
    args: card.args && typeof card.args === 'object' ? card.args : undefined,
    ...(card.projectCheck === true ? {
      projectCheck: true,
      projectCheckRan: card.projectCheckRan === true,
      projectCheckPassed: card.projectCheckPassed === true,
      projectCheckExitCode: card.projectCheckExitCode ?? null,
    } : {}),
    ...(typeof card.result === 'string' ? { result: card.result.slice(0, 800) } : {}),
    ...(Number.isFinite(card.at) ? { at: card.at } : {}),
  }));
  const jobStartCard = cards.find(card => (card.name === 'pwsh' || card.name === 'bash')
    && card.state === 'done' && card.args?.run_in_background === true && /late-writer\.mjs/.test(String(card.args?.command ?? '')));
  const editCards = cards.filter(card => card.name === 'edit' && card.state === 'done');
  const modelCalledJobKill = cards.some(card => card.name === 'job_kill');
  const quiescedJob = afterTurn?.jobs?.find(job => job.status === 'killed' && String(job.detail ?? '').includes('Stopped before verification'));
  const turnSummaries = [turnSummary(frames, 'start-job'), turnSummary(frames, 'edit-and-check')];
  const editTurn = turnSummaries.find(turn => turn.label === 'edit-and-check');
  const doneAt = editTurn?.done?.at ? Date.parse(editTurn.done.at) : null;
  const checkCardAt = checkCard?.at ?? null;
  const endTurn = editTurn;

  const failures = [];
  const require = (condition, label) => { if (!condition) failures.push(label); };
  require(baseline.passed === false && baseline.exitCode !== 0, 'baseline check did not fail before the agent ran');
  require(Boolean(jobStartCard), 'the model did not start late-writer.mjs as a background job');
  require(startingPidAfterPhase1.pidFileExists === true, 'the background job did not write its PID file before the edit');
  require(startingPidAfterPhase1.alive === true, 'the background job was not alive before the edit');
  require(editCards.some(card => /value\.js/.test(String(card.args?.file_path ?? card.args?.path ?? ''))), 'no successful edit of src/value.js');
  require(checkCard?.projectCheckExitCode === 0, 'the automatic project check did not pass with exit code 0');
  require(Boolean(quiescedJob), 'the background job was not killed with the quiesce reason');
  require(!modelCalledJobKill, 'the model called job_kill itself');
  require(!turnErrors['start-job'] && !turnErrors['edit-and-check'], 'a turn threw an error');
  require((turnSummaries[0].errorFrames.length + turnSummaries[1].errorFrames.length) === 0, 'a turn emitted an error frame');
  require(endTurn?.finishReason === 'stop' && endTurn?.cancelled !== true, 'the final answer did not finish with a normal done frame');
  require(doneAt == null || checkCardAt == null || checkCardAt <= doneAt, 'the check card was not before the done frame');
  require(turnSummaries.every(turn => turn.framesAfterDone === 0), 'frames arrived after a done frame');
  require(afterTurn?.value === 'export const value = 2;\n', 'src/value.js does not hold the edited code after the turn');
  require(afterTurn?.valueSha256 === afterObserve?.valueSha256, 'src/value.js changed after the final answer');
  require(afterObserve?.jobWroteFileExists === false && afterTurn?.jobWroteFileExists === false, 'late-writer.mjs wrote its file');
  require(afterTurn?.jobPidAlive === false && afterObserve?.jobPidAlive === false, 'the job process was alive after the turn');
  require(afterTurn?.jobs?.length > 0 && afterTurn.jobs.every(job => ['completed', 'killed', 'failed'].includes(job.status)), 'a background job was still running after the turn');
  require(afterTurn?.valueSha256 !== expectedHash, 'the edited file still matches its pre-turn hash');

  const pass = failures.length === 0;
  const reportPath = options.report
    ? resolve(process.cwd(), options.report)
    : join(REPO_ROOT, 'docs', `verify-closeout-real-${stampOf(startedAt)}.json`);
  const report = {
    schema: 1,
    task: 'Verified closeout quiescence with a real local model',
    result: pass ? 'pass' : 'fail',
    note: 'Measured run on one fixed test project, one model and this hardware. It records task behavior, file hashes, check outcome and job state only; it makes no speed or general quality claim.',
    date: startedAt.toISOString(),
    endpoint: root,
    command,
    cwd: process.cwd(),
    app: { version: app, node: process.version },
    engine: { version: engineVersion.version, source: engineVersion.source, buildInfo: detected.buildInfo },
    model,
    hardware,
    configuration: {
      mode: 'bypass',
      thinking: 'Off',
      temperature: 0,
      maxOutputTokens: options.maxOutputTokens,
      checksAfterEdit: true,
      projectInstructions: false,
      disabledToolGroups: DISABLED_GROUPS,
      lateWriterDelayMs: options.lateWriterMs,
      observeMs: options.observeMs,
      turns: 2,
      fixtureCheckSha256: sha256(fixtureFiles['test/check.mjs']),
      prompts: PROMPTS,
    },
    baseline,
    turns: turnSummaries.map(turn => ({ ...turn, thrown: turnErrors[turn.label] ?? null, prompt: turn.label === 'start-job' ? PROMPTS.startJob : PROMPTS.editAndCheck })),
    jobBeforeEdit: {
      pid: startingPidAfterPhase1.pid,
      pidFileExists: startingPidAfterPhase1.pidFileExists,
      pidAlive: startingPidAfterPhase1.alive,
      jobs: jobsAfterPhase1,
    },
    cards: cards.map(card => ({
      name: card.name, state: card.state, turn: card.turn,
      ...(card.args ? { args: card.args } : {}),
      ...(card.projectCheck ? { projectCheck: true, ran: card.projectCheckRan, passed: card.projectCheckPassed, exitCode: card.projectCheckExitCode } : {}),
      ...(card.result ? { result: card.result } : {}),
      ...(card.at ? { at: new Date(card.at).toISOString() } : {}),
    })),
    quiescence: {
      jobStarted: Boolean(jobStartCard),
      jobStartCommand: jobStartCard?.args?.command ?? null,
      jobKilledByQuiesce: Boolean(quiescedJob),
      quiesceReason: quiescedJob?.detail ?? null,
      modelCalledJobKill,
      jobsAfterTurn: afterTurn?.jobs ?? [],
      automaticCheckCard: checkCard ? {
        turn: checkCard.turn ?? null,
        at: checkCard.at ? new Date(checkCard.at).toISOString() : null,
        passed: checkCard.projectCheckPassed === true,
        exitCode: checkCard.projectCheckExitCode ?? null,
        result: String(checkCard.result ?? '').slice(0, 800),
      } : null,
      afterTurn,
      afterObserve,
      expectedEditedSha256: sha256('export const value = 2;\n'),
      hashUnchangedAfterFinalAnswer: afterTurn?.valueSha256 === afterObserve?.valueSha256,
    },
    checks: {
      baselineFailed: baseline.passed === false && baseline.exitCode !== 0,
      jobStarted: Boolean(jobStartCard),
      jobAliveBeforeEdit: startingPidAfterPhase1.alive === true,
      jobPidWritten: startingPidAfterPhase1.pidFileExists === true,
      editApplied: afterTurn?.value === 'export const value = 2;\n',
      automaticCheckPassed: checkCard?.projectCheckExitCode === 0,
      jobKilledByQuiesce: Boolean(quiescedJob),
      noModelJobKill: !modelCalledJobKill,
      finalAnswerNormal: endTurn?.finishReason === 'stop' && endTurn?.cancelled !== true,
      noErrorFrames: !turnErrors['start-job'] && !turnErrors['edit-and-check']
        && (turnSummaries[0].errorFrames.length + turnSummaries[1].errorFrames.length) === 0,
      checkBeforeDone: doneAt == null || checkCardAt == null || checkCardAt <= doneAt,
      noFramesAfterDone: turnSummaries.every(turn => turn.framesAfterDone === 0),
      hashUnchangedAfterFinalAnswer: afterTurn?.valueSha256 === afterObserve?.valueSha256,
      lateWriterDidNotWrite: afterObserve?.jobWroteFileExists === false && afterTurn?.jobWroteFileExists === false,
      jobProcessDeadAfterTurn: afterTurn?.jobPidAlive === false && afterObserve?.jobPidAlive === false,
      noJobRunningAfterTurn: afterTurn?.jobs?.length > 0 && afterTurn.jobs.every(job => ['completed', 'killed', 'failed'].includes(job.status)),
    },
    failures,
  };
  try {
    mkdirSync(dirname(reportPath), { recursive: true });
    writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  } catch (error) {
    fail(`Could not write the report to ${reportPath}: ${error?.message ?? error}`, 1);
  }
  try { rmSync(scratch, { recursive: true, force: true, maxRetries: 3 }); } catch { /* best effort */ }
  console.log(`result: ${pass ? 'PASS' : 'FAIL'}`);
  console.log(`answer (start-job): ${JSON.stringify(turnSummaries[0].visibleAnswer)}`);
  console.log(`answer (edit-and-check): ${JSON.stringify(turnSummaries[1].visibleAnswer)}`);
  console.log(`automatic check: ${checkCard ? `passed=${checkCard.projectCheckPassed} exitCode=${checkCard.projectCheckExitCode}` : 'none'}`);
  console.log(`job: ${JSON.stringify(afterTurn?.jobs ?? [])}`);
  console.log(`files: afterTurn=${afterTurn?.valueSha256} afterObserve=${afterObserve?.valueSha256} lateWriter=${afterObserve?.jobWroteFileExists} pidAlive=${afterObserve?.jobPidAlive}`);
  if (failures.length) console.log(`failures: ${failures.join('; ')}`);
  console.log(`report: ${reportPath}`);
  console.log('no speed claim: this run records only the measured checks above.');
  process.exit(pass ? 0 : 1);
}

main().catch(error => fail(error?.message ?? String(error), 2));
