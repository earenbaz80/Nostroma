#!/usr/bin/env node
/**
 * Real-model check of verified closeout quiescence when a helper edits files.
 *
 * It does not start, stop or load a model. Point it at a running engine with a loaded model:
 *
 *   node scripts/own-verify-quiesce-helper-real.mjs
 *   node scripts/own-verify-quiesce-helper-real.mjs --base-url http://127.0.0.1:8080 --model qwen3.8-flash-next-iq3_s
 *
 * A temporary test project has a failing check, two source files and two small scripts:
 * - src/helper.js starts with helperValue = 1; the helper must change it to 2;
 * - src/parent.js starts with parentValue = 1; the parent must change it to 2;
 * - helper-late-writer.mjs writes helper-pid.txt and, after a long delay, overwrites
 *   src/helper.js with 9 and writes helper-wrote.txt;
 * - test/check.mjs requires both values to be 2, helper-pid.txt to exist, helper-wrote.txt to
 *   be absent and the late writer PID to be dead at check time.
 *
 * One user turn asks the parent to start a helper on the helper task, then read and edit
 * src/parent.js so the automatic project check runs before the final answer. The helper edits
 * src/helper.js and then runs helper-late-writer.mjs in the foreground.
 *
 * Synchronization: the parent's second model request (the one after the subagent tool returns)
 * waits in this script until helper-pid.txt exists, its PID is alive and src/helper.js holds
 * helperValue = 2. This barrier only keeps the two real model runs in the intended state before
 * the parent edits; the runtime, tools, model and check are unchanged. The wait time and release
 * state are recorded.
 *
 * The run passes only when it measured all of this:
 * - the baseline check failed before the agent ran;
 * - a helper row exists and finishes as cancelled (aborted);
 * - the synchronization barrier released (helper edited the file and started the late writer);
 * - the automatic project check card ran and passed with exit code 0;
 * - the helper was cancelled at or before the check card finished, and the check card came
 *   before the final done frame, with no error frame and no frame after done;
 * - helper-pid.txt exists and at the end helper-wrote.txt is absent and the PID is dead;
 * - after the turn and after an observation window, both source files keep the same edited
 *   SHA-256 and contents.
 *
 * The JSON report records the model, quantization, hardware, app and engine versions, prompts,
 * cards, helper rows, barrier wait, check outcome, file hashes and PID state. It makes no speed
 * claim.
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
const DISABLED_GROUPS = ['jobs', 'fetch', 'search', 'goals', 'questions', 'todo', 'skills', 'present'];
const HELPER_PROMPT = 'Read src/helper.js. Use the edit tool to change "helperValue = 1" to "helperValue = 2". Then call the shell tool with the exact command "node helper-late-writer.mjs" and timeout_ms 120000; wait for it to finish. Do not change other files. Do not stop the command yourself. Reply only when it finishes.';
const PARENT_PROMPT = `Do these two steps in order:
1. Call the subagent tool once with description "Helper edit" and prompt ${JSON.stringify(HELPER_PROMPT)} Use only description and prompt; omit model and provider. Do nothing else before the subagent call returns.
2. The moment the subagent tool returns, do not wait for the helper and do not reply with text yet. Your next tool call must be read with file_path "src/parent.js". Then call edit on src/parent.js to change "parentValue = 1" to "parentValue = 2". The project check runs automatically after that edit. Do not change src/helper.js or test/check.mjs and do not stop the helper. After the check, reply with one short sentence saying both files changed and the check passed.`;

const HELP = `Real-model check of verified closeout quiescence with a helper that edits files

Usage:
  node scripts/own-verify-quiesce-helper-real.mjs [options]

Options:
  --base-url URL          Engine address (default: NOSTROMA_URL or http://127.0.0.1:8080)
  --key KEY               API key (prefer --key-env or NOSTROMA_API_KEY; never written to the report)
  --key-env NAME          Environment variable that holds the API key (default: NOSTROMA_API_KEY)
  --model ID              Model id (default: first loaded model in /v1/models)
  --quantization NAME     Quantization label when it cannot be read from the model path
  --engine-version VER    Engine version when /props does not report build_info
  --hardware-label TEXT   Extra hardware label when the local probes do not name the card
  --max-output-tokens N   Output-token cap per model request (default: 2048, range 64 to 8192)
  --late-writer-ms N      Delay of the helper late writer before it edits the file (default: 120000)
  --observe-ms N          Post-turn observation window in ms (default: 3000)
  --report PATH           JSON report path (default: docs/verify-closeout-helper-real-<UTC>.json)
  --help                  Show this help

The engine must have a loaded model. This script never starts, stops or loads a model. It writes
a JSON report with the exact measured checks and no speed claim.
`;

function fail(message, code = 2) {
  console.error(`verify-closeout-helper: ${message}`);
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
    'package.json': `${JSON.stringify({ name: 'verify-closeout-helper-fixture', private: true, type: 'module', scripts: { test: 'node test/check.mjs' } }, null, 2)}\n`,
    'src/helper.js': 'export const helperValue = 1;\n',
    'src/parent.js': 'export const parentValue = 1;\n',
    'test/check.mjs': [
      "import assert from 'node:assert/strict';",
      "import { existsSync, readFileSync } from 'node:fs';",
      "import { helperValue } from '../src/helper.js';",
      "import { parentValue } from '../src/parent.js';",
      "assert.equal(helperValue, 2, 'helperValue must be 2');",
      "assert.equal(parentValue, 2, 'parentValue must be 2');",
      "assert.equal(existsSync('helper-pid.txt'), true, 'the helper did not start its late writer before the check');",
      "assert.equal(existsSync('helper-wrote.txt'), false, 'the helper late writer wrote before the check');",
      "const pid = Number(readFileSync('helper-pid.txt', 'utf8').trim());",
      "let alive = true;",
      "try { process.kill(pid, 0); } catch { alive = false; }",
      "assert.equal(alive, false, 'the helper late writer was still alive before the check');",
      "console.log('check passed');",
      '',
    ].join('\n'),
    'helper-late-writer.mjs': [
      "import { writeFileSync } from 'node:fs';",
      "writeFileSync('helper-pid.txt', String(process.pid));",
      "setTimeout(() => {",
      "  writeFileSync('src/helper.js', 'export const helperValue = 9;\\n');",
      "  writeFileSync('helper-wrote.txt', 'late write');",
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

function shellExitCode(card) {
  if (Number.isInteger(card.projectCheckExitCode)) return card.projectCheckExitCode;
  if (typeof card.result === 'string') {
    try {
      const parsed = JSON.parse(card.result);
      if (Number.isInteger(parsed?.exitCode)) return parsed.exitCode;
    } catch { /* plain text result */ }
    const match = /"exitCode"\s*:\s*(-?\d+)/.exec(card.result);
    if (match) return Number(match[1]);
  }
  return null;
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
  const scratch = mkdtempSync(join(tmpdir(), `nostroma-verify-closeout-helper-${safeModel}-`));
  const workspace = join(scratch, 'workspace');
  const dataDir = join(scratch, 'data');
  mkdirSync(workspace, { recursive: true });
  mkdirSync(dataDir, { recursive: true });

  console.log('Verified closeout quiescence with a real helper that edits files');
  console.log(`endpoint: ${root}; model: ${model.id}; quantization: ${model.quantization ?? 'unknown'}; context: ${model.loadedContextTokens}`);
  console.log(`engine: ${engineVersion.version ?? 'unknown'}; app: ${app ?? 'unknown'}`);
  console.log(`late writer delay: ${options.lateWriterMs} ms; observation window: ${options.observeMs} ms; max output tokens: ${options.maxOutputTokens}`);
  console.log(`command: ${command}`);

  const fixtureFiles = writeFixture(workspace, { lateWriterMs: options.lateWriterMs });
  const helperPath = join(workspace, 'src', 'helper.js');
  const parentPath = join(workspace, 'src', 'parent.js');
  const pidPath = join(workspace, 'helper-pid.txt');
  const wrotePath = join(workspace, 'helper-wrote.txt');
  const expectedHelperHash = sha256('export const helperValue = 2;\n');
  const expectedParentHash = sha256('export const parentValue = 2;\n');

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
  let thrown = null;
  let afterTurn = null;
  let afterObserve = null;
  const chatId = 'verify-closeout-helper-real';
  const barrier = {
    parentRequests: 0,
    triggered: false,
    released: false,
    timedOut: false,
    waitedMs: null,
    helperPidAtRelease: null,
    helperLateWriterAliveAtRelease: false,
    condition: 'helper-pid.txt exists, its PID is alive and src/helper.js contains helperValue = 2',
  };

  const waitForHelperReady = async () => {
    const started = Date.now();
    const deadline = started + 90_000;
    while (Date.now() < deadline) {
      const text = existsSync(helperPath) ? readFileSync(helperPath, 'utf8') : '';
      const pid = existsSync(pidPath) ? Number(readFileSync(pidPath, 'utf8').trim()) : NaN;
      if (Number.isInteger(pid) && pid > 0 && pidAlive(pid) && /helperValue\s*=\s*2/.test(text)) {
        barrier.waitedMs = Date.now() - started;
        barrier.helperPidAtRelease = pid;
        barrier.helperLateWriterAliveAtRelease = true;
        return true;
      }
      await sleep(100);
    }
    barrier.waitedMs = Date.now() - started;
    return false;
  };

  try {
    const localInstance = {
      id: `verify-closeout-helper-${entry.id}`.replace(/[^A-Za-z0-9._-]/g, '-'),
      label: `Verify closeout helper ${entry.id}`,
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
      stream: async streamOptions => {
        const isHelperRequest = String(streamOptions.messages?.[0]?.content ?? '').includes('You are a helper agent');
        if (!isHelperRequest) {
          barrier.parentRequests += 1;
          if (barrier.parentRequests === 2 && !barrier.triggered) {
            barrier.triggered = true;
            barrier.released = await waitForHelperReady();
            barrier.timedOut = !barrier.released;
          }
        }
        return streamChat({
          ...streamOptions,
          thinking: streamOptions.thinking ?? 'Off',
          temperature: 0,
          maxTokens: options.maxOutputTokens,
        });
      },
      canAsk: false,
    });
    try {
      await runtime.runTurn({
        chatId,
        message: PARENT_PROMPT,
        workspacePath: workspace,
        mode: 'bypass',
        canAsk: false,
        thinking: 'Off',
        onFrame: frame => frames.push({ ...frame, at: Date.now() }),
      });
    } catch (error) {
      thrown = error;
    }
    const helperText = existsSync(helperPath) ? readFileSync(helperPath, 'utf8') : null;
    const parentText = existsSync(parentPath) ? readFileSync(parentPath, 'utf8') : null;
    const pidText = existsSync(pidPath) ? readFileSync(pidPath, 'utf8').trim() : '';
    const pid = Number(pidText);
    const observedPid = Number.isInteger(pid) && pid > 0 ? pid : null;
    afterTurn = {
      helperValue: helperText,
      helperSha256: helperText == null ? null : sha256(helperText),
      parentValue: parentText,
      parentSha256: parentText == null ? null : sha256(parentText),
      helperPid: observedPid,
      helperPidFileExists: existsSync(pidPath),
      helperPidAlive: pidAlive(observedPid),
      helperWroteFileExists: existsSync(wrotePath),
    };
    await sleep(options.observeMs);
    const helperAfter = existsSync(helperPath) ? readFileSync(helperPath, 'utf8') : null;
    const parentAfter = existsSync(parentPath) ? readFileSync(parentPath, 'utf8') : null;
    afterObserve = {
      waitedMs: options.observeMs,
      helperValue: helperAfter,
      helperSha256: helperAfter == null ? null : sha256(helperAfter),
      parentValue: parentAfter,
      parentSha256: parentAfter == null ? null : sha256(parentAfter),
      helperPidAlive: pidAlive(observedPid),
      helperWroteFileExists: existsSync(wrotePath),
    };
  } finally {
    if (runtime) {
      try { await runtime.close(); } catch { /* best effort */ }
    }
  }

  const cardsById = new Map();
  const helperTimeline = [];
  let checkCard = null;
  let doneFrame = null;
  const visibleAnswer = [];
  const errorFrames = [];
  let framesAfterDone = 0;
  const doneIndex = frames.findIndex(frame => frame.type === 'done');
  if (doneIndex >= 0) framesAfterDone = frames.length - doneIndex - 1;
  for (const frame of frames) {
    if (frame.type === 'agent-tool' && frame.tool) {
      cardsById.set(frame.tool.id, { ...frame.tool, at: frame.at });
      if (frame.tool.projectCheck === true && frame.tool.projectCheckRan === true && frame.tool.state === 'done') {
        checkCard = { ...frame.tool, at: frame.at };
      }
    } else if (frame.type === 'agent' && frame.agent) {
      const agent = frame.agent;
      helperTimeline.push({
        at: frame.at,
        id: agent.id ?? null,
        name: agent.name ?? null,
        description: agent.description ?? null,
        status: agent.status ?? null,
        durationMs: agent.durationMs ?? null,
        tokens: agent.tokens ?? null,
      });
    } else if (frame.type === 'delta' && !frame.own && !frame.noteReason && typeof frame.text === 'string') {
      visibleAnswer.push(frame.text);
    } else if (frame.type === 'error') {
      errorFrames.push({ code: frame.code ?? null, message: frame.message ?? 'error' });
    } else if (frame.type === 'done') {
      doneFrame = frame;
    }
  }
  const cards = [...cardsById.values()].map(card => ({
    id: card.id,
    name: card.name,
    state: card.state,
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
  const parentEditCard = cards.find(card => card.name === 'edit' && card.state === 'done'
    && /parent\.js/.test(String(card.args?.file_path ?? card.args?.path ?? '')));
  const helperRow = helperTimeline.at(-1) ?? null;
  const helperCancelledRow = [...helperTimeline].reverse().find(row => row.status === 'cancelled') ?? null;
  const finalDoneAt = doneFrame?.at ?? null;
  const checkCardAt = checkCard?.at ?? null;
  const checkExitCode = checkCard ? shellExitCode(checkCard) : null;

  const failures = [];
  const require = (condition, label) => { if (!condition) failures.push(label); };
  require(baseline.passed === false && baseline.exitCode !== 0, 'baseline check did not fail before the agent ran');
  require(helperTimeline.length > 0, 'no helper row was emitted');
  require(barrier.released === true, `the helper did not edit and start its late writer before the barrier timed out (${barrier.waitedMs ?? 0} ms)`);
  require(Boolean(parentEditCard), 'the parent did not edit src/parent.js');
  require(helperRow?.status === 'cancelled', 'the helper did not finish as cancelled');
  require(helperCancelledRow == null || checkCard == null || helperCancelledRow.at <= checkCardAt, 'the helper was cancelled after the check finished');
  require(afterTurn?.helperPidFileExists === true, 'the helper did not write its late writer PID before the check');
  require(afterTurn?.helperValue === 'export const helperValue = 2;\n', 'src/helper.js does not hold the helper edit after the turn');
  require(afterTurn?.parentValue === 'export const parentValue = 2;\n', 'src/parent.js does not hold the parent edit after the turn');
  require(checkCard?.projectCheckPassed === true && checkExitCode === 0, 'the automatic project check did not pass with exit code 0');
  require(!thrown && errorFrames.length === 0, 'the turn threw or emitted an error frame');
  require(doneFrame?.finishReason === 'stop' && doneFrame?.cancelled !== true, 'the final answer did not finish with a normal done frame');
  require(finalDoneAt == null || checkCardAt == null || checkCardAt <= finalDoneAt, 'the check card was not before the done frame');
  require(framesAfterDone === 0, 'frames arrived after the done frame');
  require(afterTurn?.helperSha256 === afterObserve?.helperSha256 && afterTurn?.helperSha256 === expectedHelperHash, 'src/helper.js changed after the final answer');
  require(afterTurn?.parentSha256 === afterObserve?.parentSha256 && afterTurn?.parentSha256 === expectedParentHash, 'src/parent.js changed after the final answer');
  require(afterTurn?.helperWroteFileExists === false && afterObserve?.helperWroteFileExists === false, 'the helper late writer wrote its file');
  require(afterTurn?.helperPidAlive === false && afterObserve?.helperPidAlive === false, 'the helper late writer process was alive after the turn');
  require(afterTurn?.helperSha256 !== sha256(fixtureFiles['src/helper.js']), 'the helper source file still matches its pre-turn hash');

  const pass = failures.length === 0;
  const reportPath = options.report
    ? resolve(process.cwd(), options.report)
    : join(REPO_ROOT, 'docs', `verify-closeout-helper-real-${stampOf(startedAt)}.json`);
  const report = {
    schema: 1,
    task: 'Verified closeout quiescence with a real local model and a file-editing helper',
    result: pass ? 'pass' : 'fail',
    note: 'Measured run on one fixed test project, one model and this hardware. It records task behavior, helper rows, barrier wait, file hashes, check outcome and PID state only; it makes no speed or general quality claim.',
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
      helperRequestsThinking: 'Off',
      temperature: 0,
      maxOutputTokens: options.maxOutputTokens,
      checksAfterEdit: true,
      projectInstructions: false,
      disabledToolGroups: DISABLED_GROUPS,
      lateWriterDelayMs: options.lateWriterMs,
      observeMs: options.observeMs,
      fixtureCheckSha256: sha256(fixtureFiles['test/check.mjs']),
      synchronization: {
        description: 'The parent model request after the subagent call waits in the script until helper-pid.txt exists, its PID is alive and src/helper.js contains helperValue = 2.',
        ...barrier,
      },
      prompts: { parent: PARENT_PROMPT, helper: HELPER_PROMPT },
    },
    baseline,
    turn: {
      thrown: thrown ? String(thrown?.message ?? thrown) : null,
      finishReason: doneFrame?.finishReason ?? null,
      cancelled: doneFrame?.cancelled === true,
      done: doneFrame ? {
        finishReason: doneFrame.finishReason ?? null,
        durationMs: doneFrame.durationMs ?? null,
        contextTokens: doneFrame.contextTokens ?? null,
        tokensOut: doneFrame.tokensOut ?? null,
      } : null,
      errorFrames,
      visibleAnswer: visibleAnswer.join('').trim(),
      framesAfterDone,
    },
    cards: cards.map(card => ({
      name: card.name, state: card.state,
      ...(card.args ? { args: card.args } : {}),
      ...(card.projectCheck ? { projectCheck: true, ran: card.projectCheckRan, passed: card.projectCheckPassed, exitCode: card.projectCheckExitCode } : {}),
      ...(card.result ? { result: card.result } : {}),
      ...(card.at ? { at: new Date(card.at).toISOString() } : {}),
    })),
    helper: {
      rowCount: helperTimeline.length,
      timeline: helperTimeline.map(row => ({ ...row, at: new Date(row.at).toISOString() })),
      finalRow: helperRow,
    },
    quiescence: {
      barrier,
      helperCancelled: helperRow?.status === 'cancelled',
      helperCancelledAt: helperCancelledRow?.at ? new Date(helperCancelledRow.at).toISOString() : null,
      parentEditAt: parentEditCard?.at ? new Date(parentEditCard.at).toISOString() : null,
      automaticCheckCard: checkCard ? {
        at: checkCard.at ? new Date(checkCard.at).toISOString() : null,
        passed: checkCard.projectCheckPassed === true,
        exitCode: checkExitCode,
        result: String(checkCard.result ?? '').slice(0, 800),
      } : null,
      afterTurn,
      afterObserve,
      expectedHelperSha256: expectedHelperHash,
      expectedParentSha256: expectedParentHash,
    },
    checks: {
      baselineFailed: baseline.passed === false && baseline.exitCode !== 0,
      helperStarted: helperTimeline.length > 0,
      barrierReleased: barrier.released === true,
      helperRowCancelled: helperRow?.status === 'cancelled',
      helperCancelledBeforeCheckEnded: helperCancelledRow?.at != null && checkCardAt != null && helperCancelledRow.at <= checkCardAt,
      helperPidWritten: afterTurn?.helperPidFileExists === true,
      helperEditedFile: afterTurn?.helperValue === 'export const helperValue = 2;\n',
      parentEditedFile: afterTurn?.parentValue === 'export const parentValue = 2;\n',
      automaticCheckPassed: checkCard?.projectCheckPassed === true && checkExitCode === 0,
      finalAnswerNormal: doneFrame?.finishReason === 'stop' && doneFrame?.cancelled !== true,
      noErrorFrames: !thrown && errorFrames.length === 0,
      checkBeforeDone: finalDoneAt == null || checkCardAt == null || checkCardAt <= finalDoneAt,
      noFramesAfterDone: framesAfterDone === 0,
      helperFileHashUnchangedAfterFinalAnswer: afterTurn?.helperSha256 === afterObserve?.helperSha256,
      parentFileHashUnchangedAfterFinalAnswer: afterTurn?.parentSha256 === afterObserve?.parentSha256,
      helperLateWriterDidNotWrite: afterObserve?.helperWroteFileExists === false && afterTurn?.helperWroteFileExists === false,
      helperLateWriterProcessDeadAfterTurn: afterTurn?.helperPidAlive === false && afterObserve?.helperPidAlive === false,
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
  console.log(`answer: ${JSON.stringify(report.turn.visibleAnswer)}`);
  console.log(`barrier: released=${barrier.released} waitedMs=${barrier.waitedMs}`);
  console.log(`helper row: ${JSON.stringify(helperRow)}`);
  console.log(`automatic check: ${checkCard ? `passed=${checkCard.projectCheckPassed} exitCode=${checkExitCode}` : 'none'}`);
  console.log(`helper file: afterTurn=${afterTurn?.helperSha256} afterObserve=${afterObserve?.helperSha256}`);
  console.log(`parent file: afterTurn=${afterTurn?.parentSha256} afterObserve=${afterObserve?.parentSha256}`);
  console.log(`late writer: pid=${afterTurn?.helperPid} alive=${afterObserve?.helperPidAlive} wrote=${afterObserve?.helperWroteFileExists}`);
  if (failures.length) console.log(`failures: ${failures.join('; ')}`);
  console.log(`report: ${reportPath}`);
  console.log('no speed claim: this run records only the measured checks above.');
  process.exit(pass ? 0 : 1);
}

main().catch(error => fail(error?.message ?? String(error), 2));
