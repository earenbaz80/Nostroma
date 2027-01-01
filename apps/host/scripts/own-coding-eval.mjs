#!/usr/bin/env node
/**
 * P5.2: run the small fixed coding evaluation suite on a real loaded Nostroma engine.
 *
 * It does not start, stop or load a model. Point it at a running engine and select one or more
 * loaded models:
 *
 *   node scripts/own-coding-eval.mjs
 *   node scripts/own-coding-eval.mjs --base-url http://127.0.0.1:8080 --model qwen3.8-flash-next-iq3_s
 *   node scripts/own-coding-eval.mjs --model model-a --model model-b --report docs/coding-eval.json
 *   node scripts/own-coding-eval.mjs --runtime harness --checks-after-edit
 *   node scripts/own-coding-eval.mjs --suite hard --checks-after-edit
 *
 * For each fixed task it copies the sample repository to a temporary folder, asks the selected
 * runtime (`own`, the default, or `harness` through the agent bridge) to fix the failing check
 * with only the coding tools enabled, runs the fixed check command and verifies that the test
 * file did not change. The report groups pass rate, user turns, model requests, tool calls, tool
 * errors and measured context use per model. It names the model, quantization, hardware, app and
 * engine versions and the command; it records no timing or speed fields and makes no claim
 * beyond the measured set.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os, { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { createAgentBridge } from '../server/agent/agent-bridge.mjs';
import { createOwnRuntime } from '../server/agent/own-loop.mjs';
import { EVAL_GITHUB_TOKEN, startEvalGithub } from '../server/agent/eval-github.mjs';
import { streamChat } from '../server/agent/own-model.mjs';
import { findBrowser, resolveBrowserMcp } from '../server/agent/browser-probe.mjs';
import {
  CODING_EVAL_SUITES, codingEvalTask, codingEvalTasks, copyTaskFixture, runCodingTask, summarizeModelResults,
} from '../server/agent/coding-eval.mjs';

const SCRIPT_DIR = import.meta.dirname;
const REPO_ROOT = resolve(SCRIPT_DIR, '..', '..', '..');
const DEFAULT_BASE_URL = 'http://127.0.0.1:8080';
const CHECK_TIMEOUT_MS = 120_000;
const EVAL_TOOL_GROUPS = ['files', 'find', 'shell', 'jobs', 'fetch', 'search', 'helpers', 'goals', 'questions', 'todo', 'skills', 'present'];
const EVAL_DISABLED_GROUPS = [];
const DEFAULT_MAX_OUTPUT_TOKENS = 2048;
const DEFAULT_TURN_TIMEOUT_S = 90;
const DEFAULT_CHECKS_AFTER_EDIT = true;
const RUNTIMES = ['own', 'harness'];
const HARNESS_NOTE = 'The Harness runtime uses its own system prompt, tool list and request settings (no temperature override; its local output budget, 19,660 tokens at a 64K window). --max-output-tokens applies to the own runtime only.';

const HELP = `P5.2 coding evaluation suite

Usage:
  node scripts/own-coding-eval.mjs [options]

Options:
  --base-url URL          Engine address (default: NOSTROMA_URL or http://127.0.0.1:8080)
  --key KEY               API key (prefer --key-env or NOSTROMA_API_KEY; never written to the report)
  --key-env NAME          Environment variable that holds the API key (default: NOSTROMA_API_KEY)
  --model ID              Model id to evaluate; repeat for several models (default: first loaded model)
  --quantization NAME     Quantization label when it cannot be read from the model path
  --engine-version VER    Engine version when /props does not report build_info
  --hardware-label TEXT   Extra hardware label when the local probes do not name the card
  --context N             Logical context window to use (default: engine-reported loaded context)
  --max-turns N           User turns allowed per task (default: 10, range 1 to 10)
  --max-output-tokens N   Output-token cap per model request on the own runtime (default: 2048, range 64 to 8192)
  --runtime NAME          Agent runtime to evaluate: own (default) or harness
  --turn-timeout N        Stop a turn that runs longer than N seconds and fail the task (default: 90, 0 disables)
  --no-checks-after-edit  Turn off automatic project checks after edits (on by default)
  --lsp-diagnostics       Turn on editor diagnostics after edits (TypeScript, off by default)
  --visual-check          Turn on the automatic visual check after UI edits (before and after picture with the browser, off by default)
  --helper-worktrees      Turn on helper worktrees: each own helper gets its own git worktree and branch (off by default)
  --helper-commits        Turn on helper commits: the host commits a helper's changes on its own branch when it finishes (off by default)
  --suite NAME            Task suite: fixed (default, 5 single-file tasks), hard (5 multi-file, 3-step tasks), extended (larger multi-module task and task-defined multi-turn task; no automatic follow-up) or roadmap (10 tasks for the roadmap improvements, including a Python task that checks real pyright in AppContainer; one turn each, no automatic follow-up)
  --task ID               Evaluate only this task; repeat for several tasks
  --report PATH           JSON report path (default: docs/coding-eval-<UTC>.json)
  --help                  Show this help

The engine must have a loaded model. The run writes a JSON report with model, quantization,
hardware, app and engine versions, the command, and per-model pass rate, turns, tool errors and
context use. It records no speed figures. Exit code is 0 only when every selected task passes.
`;

function fail(message, code = 2) {
  console.error(`coding-eval: ${message}`);
  process.exit(code);
}

function parseArgs(argv) {
  const options = {
    baseUrl: process.env.NOSTROMA_URL || DEFAULT_BASE_URL,
    key: null,
    keyEnv: 'NOSTROMA_API_KEY',
    models: [],
    quantization: null,
    engineVersion: null,
    hardwareLabel: null,
    context: null,
    maxTurns: 10,
    maxOutputTokens: DEFAULT_MAX_OUTPUT_TOKENS,
    runtime: 'own',
    suite: 'fixed',
    turnTimeoutSec: DEFAULT_TURN_TIMEOUT_S,
    checksAfterEdit: DEFAULT_CHECKS_AFTER_EDIT,
    lspDiagnostics: false,
    visualCheck: false,
    helperWorktrees: false,
    helperCommits: false,
    tasks: [],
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
        options.models.push(need(i, arg));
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
      case '--context': {
        const value = Number(need(i, arg));
        if (!Number.isInteger(value) || value <= 0) fail('--context must be a whole number of tokens greater than 0.');
        options.context = value;
        i++;
        break;
      }
      case '--max-turns': {
        const value = Number(need(i, arg));
        if (!Number.isInteger(value) || value < 1 || value > 10) fail('--max-turns must be a whole number from 1 to 10.');
        options.maxTurns = value;
        i++;
        break;
      }
      case '--max-output-tokens': {
        const value = Number(need(i, arg));
        if (!Number.isInteger(value) || value < 64 || value > 8192) fail('--max-output-tokens must be a whole number from 64 to 8192.');
        options.maxOutputTokens = value;
        i++;
        break;
      }
      case '--runtime': {
        const value = String(need(i, arg)).trim().toLowerCase();
        if (!RUNTIMES.includes(value)) fail(`--runtime must be one of: ${RUNTIMES.join(', ')}.`);
        options.runtime = value;
        i++;
        break;
      }
      case '--turn-timeout': {
        const value = Number(need(i, arg));
        if (!Number.isFinite(value) || value < 0 || value > 3600) fail('--turn-timeout must be a number of seconds from 0 to 3600.');
        options.turnTimeoutSec = value;
        i++;
        break;
      }
      case '--checks-after-edit':
        options.checksAfterEdit = true;
        break;
      case '--no-checks-after-edit':
        options.checksAfterEdit = false;
        break;
      case '--lsp-diagnostics':
        options.lspDiagnostics = true;
        break;
      case '--visual-check':
        options.visualCheck = true;
        break;
      case '--helper-worktrees':
        options.helperWorktrees = true;
        break;
      case '--helper-commits':
        options.helperCommits = true;
        break;
      case '--suite': {
        const value = String(need(i, arg)).trim().toLowerCase();
        if (!Object.hasOwn(CODING_EVAL_SUITES, value)) fail(`--suite must be one of: ${Object.keys(CODING_EVAL_SUITES).join(', ')}.`);
        options.suite = value;
        i++;
        break;
      }
      case '--task':
        options.tasks.push(need(i, arg));
        i++;
        break;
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

function failedTaskResult(task, reason, maxTurns) {
  return {
    id: task.id,
    title: task.title,
    pass: false,
    reason,
    turns: 0,
    maxTurns,
    baselineCheckFailed: null,
    check: { command: task.checkCommand, passed: false, exitCode: null, signal: null, error: null, output: '' },
    protectedFiles: { intact: true, changed: [] },
    modelRequests: 0,
    toolCalls: 0,
    toolErrors: 0,
    readCalls: 0,
    wrongReads: 0,
    ignoredReads: 0,
    repeatedReads: 0,
    malformedToolCalls: 0,
    repairedToolCalls: 0,
    projectChecks: 0,
    projectChecksPassed: 0,
    projectChecksFailed: 0,
    lspChecks: 0,
    lspErrors: 0,
    lspWarnings: 0,
    lspDurationMs: 0,
    lspAverageDurationMs: null,
    visualCaptures: 0,
    visualBefore: 0,
    visualAfter: 0,
    visualDurationMs: 0,
    visualAverageDurationMs: null,
    toolsUsed: [],
    contextUse: { contextMaxTokens: null, peakContextTokens: null, initialContextTokens: null, finalContextTokens: null, averageContextTokens: null },
    usage: { tokensIn: 0, tokensOut: 0, costUsd: null, cache: { cachedTokens: null, cacheHitRate: null } },
    errorFrames: [],
    turnResults: [],
  };
}

function harnessToolsView(dataDir, checksAfterEdit) {
  return {
    off: new Set(EVAL_DISABLED_GROUPS),
    search: { provider: 'builtin', key: '' },
    webWithoutAsking: false,
    projectInstructions: true,
    checksAfterEdit: checksAfterEdit === true,
    lspDiagnostics: false,
    visualCheck: false,
    helperWorktrees: false,
    helperCommits: false,
    reviewTurn: false,
    browserEnabled: false,
    browserPath: null,
    browserCli: null,
    servers: {},
    scope: { groups: {}, tools: {} },
    sessionsFile: join(dataDir, 'agent', 'sessions.json'),
    hasInstructionTools: false,
    hasCommandTools: false,
    toolFile: join(dataDir, 'agent', 'custom-tools.json'),
  };
}

async function evaluateOneTask({ task, modelId, baseUrl, key, context, maxTurns, maxOutputTokens, runtimeKind = 'own', turnTimeoutMs = 0, checksAfterEdit = true, lspDiagnostics = false, visualCheck = false, helperWorktrees = false, helperCommits = false }) {
  const safeModel = String(modelId).replace(/[^A-Za-z0-9._-]/g, '-');
  const visualBrowser = visualCheck === true ? findBrowser() : null;
  const visualBrowserCli = visualCheck === true ? resolveBrowserMcp() : null;
  const scratch = join(tmpdir(), 'nostroma-coding-eval', `${safeModel}-${task.id}`);
  try { rmSync(scratch, { recursive: true, force: true, maxRetries: 3 }); } catch { /* fresh scratch */ }
  const workspace = join(scratch, 'workspace');
  const dataDir = join(scratch, 'data');
  mkdirSync(dataDir, { recursive: true });
  let runtime = null;
  let githubServer = null;
  try {
    copyTaskFixture(task, workspace);
    if (task.github === true) githubServer = await startEvalGithub({ workspace });
    const localInstance = {
      id: `coding-eval-${modelId}`.replace(/[^A-Za-z0-9._-]/g, '-'),
      label: `Coding eval ${modelId}`,
      modelId,
      baseUrl: `${baseUrl}/v1`,
      key,
      context,
      slots: 1,
      vision: false,
      supportsMedium: false,
    };
    let systemPromptChars = null;
    if (runtimeKind === 'harness') {
      runtime = createAgentBridge({
        dataDir,
        localInstances: () => [localInstance],
        connections: () => [],
        tools: () => harnessToolsView(dataDir, checksAfterEdit),
        env: { ...process.env, NOSTROMA_AGENT: 'harness' },
        startTimeoutMs: 180_000,
      });
    } else {
      runtime = createOwnRuntime({
        dataDir,
        localInstances: () => [localInstance],
        connections: () => [],
        github: () => (githubServer ? { token: EVAL_GITHUB_TOKEN, login: 'nostroma-eval', apiBase: githubServer.url } : null),
        workspaces: () => [{ path: workspace, name: task.fixture }],
        tools: () => ({
          off: new Set(EVAL_DISABLED_GROUPS), reviewTurn: false, projectInstructions: true,
          checksAfterEdit: checksAfterEdit !== false, lspDiagnostics: lspDiagnostics === true,
          visualCheck: visualCheck === true, helperWorktrees: helperWorktrees === true,
          helperCommits: helperCommits === true,
          browserPath: visualBrowser?.found ? visualBrowser.path : null,
          browserCli: visualBrowserCli ?? null,
        }),
        stream: options => {
          if (systemPromptChars == null) {
            const system = (options.messages ?? []).find(message => message?.role === 'system');
            systemPromptChars = typeof system?.content === 'string' ? system.content.length : 0;
          }
          return streamChat({ ...options, temperature: 0, maxTokens: maxOutputTokens });
        },
        canAsk: false,
      });
    }
    const result = await runCodingTask({
      runtime,
      task,
      workspace,
      chatId: `coding-eval-${task.id}`,
      maxTurns,
      checkTimeoutMs: CHECK_TIMEOUT_MS,
      turnTimeoutMs,
    });
    return { ...result, systemPromptChars };
  } catch (error) {
    return failedTaskResult(task, `script error: ${error?.message ?? String(error)}`, maxTurns);
  } finally {
    if (runtime) {
      try { await runtime.close(); } catch { /* best effort */ }
    }
    if (githubServer) {
      try { await githubServer.close(); } catch { /* best effort */ }
    }
    try { rmSync(scratch, { recursive: true, force: true, maxRetries: 3 }); } catch { /* best effort */ }
  }
}

async function main() {
  const argv = process.argv.slice(2);
  const options = parseArgs(argv);
  const { root, key } = { root: options.baseUrl, key: options.key || '' };
  const startedAt = new Date();

  const tasks = options.tasks.length
    ? [...new Set(options.tasks)].map(id => codingEvalTask(id, options.suite))
    : [...codingEvalTasks(options.suite)];

  const health = await getJson(`${root}/health`, { key, timeoutMs: 5000 }).catch(error => fail(error.message));
  const modelsResponse = await getJson(`${root}/v1/models`, { key }).catch(error => fail(error.message));
  const listed = Array.isArray(modelsResponse?.data) ? modelsResponse.data.filter(row => row && typeof row.id === 'string') : [];
  if (!listed.length) fail(`No model is loaded at ${root}. Load a model in Models or with nostroma launch, then run this script again.`);
  const selected = options.models.length
    ? options.models.map(id => {
      const found = listed.find(row => row.id === id);
      if (!found) fail(`Model "${id}" is not listed at ${root}. Loaded models: ${listed.map(row => row.id).join(', ')}.`);
      return found;
    })
    : [listed[0]];
  for (const entry of selected) {
    if (entry.status?.value === 'unloaded' || health?.loaded === false) {
      fail(`The engine at ${root} reports the model "${entry.id}" as not loaded. Load a model first, then run this script again.`);
    }
  }

  let props = {};
  try {
    props = await getJson(`${root}/props`, { key });
  } catch (error) {
    if (!String(error?.message ?? '').includes('404')) throw error;
  }
  const contextBase = options.context
    || Number(health?.max_context)
    || Number(listed[0]?.meta?.n_ctx)
    || Number(props?.default_generation_settings?.n_ctx)
    || 0;
  if (!(contextBase > 0)) fail('The engine did not report its loaded context size (/health max_context, /v1/models meta.n_ctx or /props). Pass --context N to record it.');
  const detected = engineInfoFromProps(props);
  const engineVersion = options.engineVersion
    ? { version: String(options.engineVersion), source: 'argument' }
    : { version: detected.version, source: detected.version ? 'props.build_info' : null };
  const hardware = probeHardware(options.hardwareLabel);
  const app = appVersion();
  const command = reportCommand(argv);

  console.log('P5.2 coding evaluation suite');
  console.log(`endpoint: ${root}`);
  console.log(`engine version: ${engineVersion.version ?? 'unknown'}${engineVersion.version ? ` (${engineVersion.source})` : ''}`);
  console.log(`app version: ${app ?? 'unknown'}`);
  console.log(`hardware: ${formatHardware(hardware)}`);
  console.log(`runtime: ${options.runtime}`);
  console.log(`suite: ${options.suite}`);
  console.log(`tasks: ${tasks.map(task => task.id).join(', ')}; max turns: ${options.maxTurns}; max output tokens: ${options.maxOutputTokens}; turn timeout: ${options.turnTimeoutSec} s; lsp diagnostics: ${options.lspDiagnostics ? 'on' : 'off'}; visual check: ${options.visualCheck ? 'on' : 'off'}; helper worktrees: ${options.helperWorktrees ? 'on' : 'off'}; helper commits: ${options.helperCommits ? 'on' : 'off'}`);
  if (options.runtime === 'harness') console.log(`note: ${HARNESS_NOTE}`);
  console.log(`command: ${command}`);

  const modelResults = [];
  for (const entry of selected) {
    const modelId = entry.id;
    const modelPath = typeof props?.model_path === 'string' ? props.model_path : null;
    const quantizationValue = options.quantization ? String(options.quantization).trim() : extractQuantization(modelPath, entry.id, modelId);
    const quantization = options.quantization
      ? { value: quantizationValue, source: 'argument' }
      : { value: quantizationValue, source: quantizationValue ? (modelPath ? 'props.model_path' : 'model id') : null };
    const modelMeta = {
      id: modelId,
      path: modelPath,
      loadedContextTokens: options.context || Number(health?.max_context) || Number(entry.meta?.n_ctx) || Number(props?.default_generation_settings?.n_ctx) || contextBase,
      quantization: quantization.value,
      quantizationSource: quantization.source,
    };
    console.log(`model: ${modelId}${modelPath ? ` (${modelPath})` : ''}; quantization: ${quantization.value ?? 'unknown'}; context: ${modelMeta.loadedContextTokens}`);
    const taskResults = [];
    for (const task of tasks) {
      const result = await evaluateOneTask({
        task,
        modelId,
        baseUrl: root,
        key,
        context: modelMeta.loadedContextTokens,
        maxTurns: options.maxTurns,
        maxOutputTokens: options.maxOutputTokens,
        runtimeKind: options.runtime,
        turnTimeoutMs: Math.round(options.turnTimeoutSec * 1000),
        checksAfterEdit: options.checksAfterEdit === true,
        lspDiagnostics: options.lspDiagnostics === true,
        visualCheck: options.visualCheck === true,
        helperWorktrees: options.helperWorktrees === true,
        helperCommits: options.helperCommits === true,
      });
      taskResults.push(result);
      const peak = result.contextUse.peakContextTokens != null ? result.contextUse.peakContextTokens : 'n/a';
      const usage = result.usage ?? {};
      console.log(`  ${task.id}: ${result.pass ? 'PASS' : 'FAIL'} turns=${result.turns} modelRequests=${result.modelRequests} toolCalls=${result.toolCalls} toolErrors=${result.toolErrors} malformedToolCalls=${result.malformedToolCalls} repairedToolCalls=${result.repairedToolCalls} reads=${result.readCalls} wrongReads=${result.wrongReads} ignoredReads=${result.ignoredReads} repeatedReads=${result.repeatedReads} projectChecks=${result.projectChecks} (passed=${result.projectChecksPassed}, failed=${result.projectChecksFailed}) lspChecks=${result.lspChecks} lspErrors=${result.lspErrors} lspDurationMs=${result.lspDurationMs} visualCaptures=${result.visualCaptures} (before=${result.visualBefore}, after=${result.visualAfter}, durationMs=${result.visualDurationMs}) promptChars=${result.systemPromptChars ?? 'n/a'} peakContext=${peak} cachedTokens=${usage.cache?.cachedTokens ?? 'n/a'} cacheHitRate=${usage.cache?.cacheHitRate ?? 'n/a'} costUsd=${usage.costUsd ?? 'n/a'}${result.pass ? '' : ` (${result.reason})`}`);
    }
    const summary = summarizeModelResults({ ...modelMeta, runtime: options.runtime }, taskResults);
    modelResults.push(summary);
    console.log(`summary ${modelId}: pass ${summary.passRate.passed}/${summary.passRate.total} (${summary.passRate.percent}%), turns total ${summary.turns.total} avg ${summary.turns.average}, toolErrors ${summary.toolErrors}, malformed tool calls ${summary.malformedToolCalls} (${summary.malformedToolCallsPerRun}/run), repaired tool calls ${summary.repairedToolCalls} (${summary.repairedToolCallsPerRun}/run), reads ${summary.readCalls} (wrong ${summary.wrongReads}, ignored ${summary.ignoredReads}, repeated ${summary.repeatedReads}), projectChecks ${summary.projectChecks} (passed ${summary.projectChecksPassed}, failed ${summary.projectChecksFailed}), lspChecks ${summary.lspChecks} (errors ${summary.lspErrors}, avg ${summary.lspAverageDurationMs ?? 'n/a'} ms), visualCaptures ${summary.visualCaptures} (before ${summary.visualBefore}, after ${summary.visualAfter}, avg ${summary.visualAverageDurationMs ?? 'n/a'} ms), context peak ${summary.contextUse.peakContextTokens ?? 'n/a'}/${summary.contextUse.contextMaxTokens ?? 'n/a'}, cached ${summary.usage?.cache?.cachedTokens ?? 'n/a'} (hit ${summary.usage?.cache?.cacheHitRate ?? 'n/a'}), costUsd ${summary.usage?.costUsd ?? 'n/a'}`);
  }

  const failures = modelResults.flatMap(model => model.tasks
    .filter(task => !task.pass)
    .map(task => `${model.id}/${task.id}: ${task.reason}`));
  const allTasksPassed = failures.length === 0;
  const reportPath = options.report
    ? resolve(process.cwd(), options.report)
    : join(REPO_ROOT, 'docs', `coding-eval-${stampOf(startedAt)}.json`);
  const report = {
    schema: 1,
    task: options.suite === 'hard' ? 'P5.2-hard' : options.suite === 'extended' ? 'P5.2-extended' : options.suite === 'roadmap' ? 'P5.2-roadmap' : 'P5.2',
    result: allTasksPassed ? 'pass' : 'fail',
    allTasksPassed,
    note: options.suite === 'hard'
      ? 'Opt-in hard coding evaluation suite with multi-file, three-step tasks. Results cover only these tasks, this model and this hardware; no speed or general quality claim.'
      : options.suite === 'extended'
        ? 'Extended coding evaluation suite with a larger multi-module task and a task-defined multi-turn task. Turns are fixed by the task; no automatic check-output follow-up and no fixture-specific prompt hint is sent. Results cover only these tasks, this model and this hardware; no speed or general quality claim.'
        : options.suite === 'roadmap'
          ? 'Roadmap coding evaluation suite: one task per own-agent roadmap improvement, plus one for the step 1 case where the project test passes but a type error stays (type error fixed in one turn, silent type error fixed after editor diagnostics, Python behavior bug with real pyright diagnostics in AppContainer, malformed tool calls per run, pull request text checked against CONTRIBUTING, visual change with before and after captures, half a diff kept, a fix left on its own git branch and worktree, the helper fix committed on its own branch with a clean worktree, a pull request opened with its review answered through the own loop GitHub tools). Each task has one task-defined turn with no automatic check-output follow-up. Results cover only these tasks, this model and this hardware; no speed or general quality claim.'
          : 'Small fixed coding evaluation suite. Results cover only these tasks, this model and this hardware; no speed or general quality claim.',
    date: startedAt.toISOString(),
    endpoint: root,
    command,
    cwd: process.cwd(),
    app: { version: app, node: process.version },
    engine: { version: engineVersion.version, source: engineVersion.source, buildInfo: detected.buildInfo },
    hardware,
    configuration: {
      suite: options.suite,
      tasks: tasks.map(task => task.id),
      maxTurns: options.maxTurns,
      maxOutputTokens: options.maxOutputTokens,
      checksAfterEdit: options.checksAfterEdit === true,
      lspDiagnostics: options.lspDiagnostics === true,
      visualCheck: options.visualCheck === true,
      helperWorktrees: options.helperWorktrees === true,
      helperCommits: options.helperCommits === true,
      runtime: options.runtime,
      followUp: ['extended', 'roadmap'].includes(options.suite) ? 'none' : 'check-output',
      promptHints: options.suite === 'extended' ? 'none' : options.suite === 'roadmap' ? 'task-defined' : 'suite-defined',
      turnTimeoutSec: options.turnTimeoutSec,
      ...(options.runtime === 'harness' ? { runtimeNote: HARNESS_NOTE } : {}),
      mode: 'bypass',
      tools: { enabled: EVAL_TOOL_GROUPS, disabled: EVAL_DISABLED_GROUPS, projectInstructions: true, checksAfterEdit: options.checksAfterEdit === true, lspDiagnostics: options.lspDiagnostics === true, visualCheck: options.visualCheck === true, helperWorktrees: options.helperWorktrees === true, helperCommits: options.helperCommits === true },
      temperature: 0,
      thinking: 'Off',
      checkTimeoutMs: CHECK_TIMEOUT_MS,
      scoring: options.suite === 'roadmap'
        ? 'fixed check command exits 0 and protected test files match the fixture; malformed tool calls (arguments not valid JSON or not a JSON object), repaired tool calls (malformed arguments fixed by repairToolArguments before the call) editor diagnostics (count, errors and total duration) and automatic visual captures (count, before and after, total duration) are counted per task and per run'
        : 'fixed check command exits 0 and protected test files match the fixture',
    },
    models: modelResults,
    failures,
  };
  try {
    mkdirSync(dirname(reportPath), { recursive: true });
    writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  } catch (error) {
    fail(`Could not write the report to ${reportPath}: ${error?.message ?? error}`, 1);
  }
  console.log(`report: ${reportPath}`);
  console.log('no speed claim: this run records task results, turns, tool errors and context use only.');
  process.exit(allTasksPassed ? 0 : 1);
}

main().catch(error => fail(error?.message ?? String(error), 2));
