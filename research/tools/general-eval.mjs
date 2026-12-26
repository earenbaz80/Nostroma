#!/usr/bin/env node
/**
 * P1.1: run the fixed general evaluation set on a loaded Nostroma model.
 *
 * It does not start, stop or load a model. Point it at a running engine:
 *
 *   node research/tools/general-eval.mjs
 *   node research/tools/general-eval.mjs --base-url http://127.0.0.1:8080 --model qwen4-ud-q4_k_xl
 *   node research/tools/general-eval.mjs --coding-report docs/coding-eval-own-baseline-20261224.json \
 *     --report research/runs/general-eval-20261224.json
 *
 * Each item of research/general-eval/set.json is sent once with temperature 0 and thinking off.
 * The script probes the loaded model, its path and quantization, the hardware, and the app and
 * engine versions, scores every answer with the fixed rule of the set, prints a summary and
 * writes one JSON report. With --coding-report it adds the summary of an existing coding
 * evaluation report (scripts/own-coding-eval.mjs) to the same file.
 *
 * It records task results and token usage only: no timing and no speed claim. Exit code is 0
 * only when every item passes.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';

const SCRIPT_DIR = import.meta.dirname;
const REPO_ROOT = resolve(SCRIPT_DIR, '..', '..');
const SET_PATH = join(REPO_ROOT, 'research', 'general-eval', 'set.json');
const RUNS_DIR = join(REPO_ROOT, 'research', 'runs');
const DEFAULT_BASE_URL = 'http://127.0.0.1:8080';
const DEFAULT_MAX_OUTPUT_TOKENS = 192;
const DEFAULT_TIMEOUT_S = 120;

const HELP = `P1.1 general evaluation set

Usage:
  node research/tools/general-eval.mjs [options]

Options:
  --base-url URL          Engine address (default: NOSTROMA_URL or http://127.0.0.1:8080)
  --key KEY               API key (prefer --key-env or NOSTROMA_API_KEY; never written to the report)
  --key-env NAME          Environment variable that holds the API key (default: NOSTROMA_API_KEY)
  --model ID              Model id to evaluate (default: first loaded model)
  --quantization NAME     Quantization label when it cannot be read from the model path
  --engine-version VER    Engine version when /props does not report build_info
  --hardware-label TEXT   Extra hardware label when the local probes do not name the card
  --max-output-tokens N   Output-token cap per item (default: ${DEFAULT_MAX_OUTPUT_TOKENS}, range 16 to 4096)
  --timeout N             Request timeout in seconds per item (default: ${DEFAULT_TIMEOUT_S})
  --coding-report PATH    Also embed the summary of an existing own-coding-eval report
  --report PATH           JSON report path (default: research/runs/general-eval-<UTC>.json)
  --help                  Show this help

The engine must have a loaded model. Exit code is 0 only when every item passes.
`;

function fail(message, code = 2) {
  console.error(`general-eval: ${message}`);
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
    timeoutSec: DEFAULT_TIMEOUT_S,
    codingReport: null,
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
        if (!Number.isInteger(value) || value < 16 || value > 4096) fail('--max-output-tokens must be a whole number from 16 to 4096.');
        options.maxOutputTokens = value;
        i++;
        break;
      }
      case '--timeout': {
        const value = Number(need(i, arg));
        if (!Number.isFinite(value) || value <= 0) fail('--timeout must be a positive number of seconds.');
        options.timeoutSec = value;
        i++;
        break;
      }
      case '--coding-report':
        options.codingReport = need(i, arg);
        i++;
        break;
      case '--report':
        options.report = need(i, arg);
        i++;
        break;
      default:
        fail(`Unknown option "${arg}". Run with --help for the options.`);
    }
  }
  return options;
}

async function getJson(url, { key = '', timeoutMs = 15000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      headers: key ? { authorization: `Bearer ${key}` } : {},
      signal: controller.signal,
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`${response.status} from ${url}: ${text.slice(0, 200)}`);
    return JSON.parse(text);
  } finally {
    clearTimeout(timer);
  }
}

async function postChat(baseUrl, { key = '', model, prompt, maxTokens, timeoutMs }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(key ? { authorization: `Bearer ${key}` } : {}),
      },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: prompt }],
        temperature: 0,
        max_tokens: maxTokens,
        stream: false,
        chat_template_kwargs: { enable_thinking: false },
      }),
      signal: controller.signal,
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`HTTP ${response.status}: ${text.slice(0, 200)}`);
    const body = JSON.parse(text);
    const message = body?.choices?.[0]?.message ?? {};
    let content = typeof message.content === 'string' ? message.content : '';
    content = content.replace(/<think>[\s\S]*?<\/think>/g, '');
    return {
      content: content.trim(),
      finishReason: body?.choices?.[0]?.finish_reason ?? null,
      usage: body?.usage ?? null,
    };
  } finally {
    clearTimeout(timer);
  }
}

function extractQuantization(modelPath, entry, modelId) {
  const pattern = /(?:^|[-_.])((?:UD-)?(?:IQ\d(?:_(?:XXS|XS|S|M|NL))?|Q\d(?:_K(?:_(?:XL|M|S))?|_\d|_0)?|BF16|FP16|F16|F32))(?=[-_.]|$)/i;
  for (const value of [modelPath, entry?.id, modelId]) {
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
    const pkg = JSON.parse(readFileSync(join(REPO_ROOT, 'apps', 'host', 'package.json'), 'utf8'));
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

function cleanEqualsText(text) {
  let value = String(text ?? '').trim();
  const fenced = /^```[a-zA-Z0-9_-]*\n([\s\S]*?)\n```$/.exec(value);
  if (fenced) value = fenced[1].trim();
  const line = value.split(/\r?\n/).map(part => part.trim()).find(Boolean) ?? '';
  let out = line;
  if ((out.startsWith('"') && out.endsWith('"')) || (out.startsWith("'") && out.endsWith("'")) || (out.startsWith('`') && out.endsWith('`'))) {
    out = out.slice(1, -1).trim();
  }
  out = out.replace(/\.$/, '').trim();
  return out.replace(/\s+/g, ' ');
}

function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function scoreItem(check, answer) {
  if (check.type === 'equals') {
    const got = cleanEqualsText(answer);
    const want = cleanEqualsText(check.expected);
    const ignoreCase = check.ignoreCase !== false;
    const passed = ignoreCase ? got.toLowerCase() === want.toLowerCase() : got === want;
    return { type: 'equals', expected: check.expected, got, passed };
  }
  if (check.type === 'json') {
    let value = String(answer ?? '').trim();
    const fenced = /^```[a-zA-Z0-9_-]*\n([\s\S]*?)\n```$/.exec(value);
    if (fenced) value = fenced[1].trim();
    const first = value.indexOf('{');
    const last = value.lastIndexOf('}');
    const candidate = first >= 0 && last > first ? value.slice(first, last + 1) : value;
    let parsed;
    try {
      parsed = JSON.parse(candidate);
    } catch {
      return { type: 'json', expected: check.expected, got: candidate, parsed: false, passed: false };
    }
    const passed = canonical(parsed) === canonical(check.expected);
    return { type: 'json', expected: check.expected, got: parsed, parsed: true, passed };
  }
  return { type: check.type, expected: check.expected, got: String(answer ?? ''), passed: false, note: 'unknown check type' };
}

function readCodingSummary(reportPath) {
  const absolute = resolve(process.cwd(), reportPath);
  const report = JSON.parse(readFileSync(absolute, 'utf8'));
  const model = Array.isArray(report.models) && report.models.length ? report.models[0] : null;
  return {
    source: absolute,
    task: report.task ?? null,
    date: report.date ?? null,
    model: model?.id ?? null,
    quantization: model?.quantization ?? null,
    engine: report.engine?.version ?? null,
    passRate: model?.passRate ?? null,
    tasks: (model?.tasks ?? []).map(task => ({ id: task.id, pass: task.pass === true, reason: task.reason ?? null })),
  };
}

async function main() {
  const argv = process.argv.slice(2);
  const options = parseArgs(argv);
  const key = options.key || process.env[options.keyEnv] || '';
  const root = options.baseUrl.replace(/\/+$/, '');
  const startedAt = new Date();

  let set;
  try {
    set = JSON.parse(readFileSync(SET_PATH, 'utf8'));
  } catch (error) {
    fail(`Could not read the fixed set at ${SET_PATH}: ${error?.message ?? error}`);
  }
  if (!Array.isArray(set.items) || !set.items.length) fail(`The fixed set at ${SET_PATH} has no items.`);

  const health = await getJson(`${root}/health`, { key, timeoutMs: 5000 }).catch(error => fail(error.message));
  const modelsResponse = await getJson(`${root}/v1/models`, { key }).catch(error => fail(error.message));
  const listed = Array.isArray(modelsResponse?.data) ? modelsResponse.data.filter(row => row && typeof row.id === 'string') : [];
  if (!listed.length) fail(`No model is loaded at ${root}. Load a model in Models or with nostroma launch, then run this script again.`);
  let entry;
  if (options.model) {
    entry = listed.find(row => row.id === options.model);
    if (!entry) fail(`Model "${options.model}" is not listed at ${root}. Loaded models: ${listed.map(row => row.id).join(', ')}.`);
  } else {
    entry = listed[0];
  }
  if (entry.status?.value === 'unloaded' || health?.loaded === false) {
    fail(`The engine at ${root} reports the model "${entry.id}" as not loaded. Load a model first, then run this script again.`);
  }

  let props = {};
  try {
    props = await getJson(`${root}/props`, { key });
  } catch (error) {
    if (!String(error?.message ?? '').includes('404')) throw error;
  }
  const modelPath = typeof props?.model_path === 'string' ? props.model_path : null;
  const detected = engineInfoFromProps(props);
  const engineVersion = options.engineVersion
    ? { version: String(options.engineVersion), source: 'argument' }
    : { version: detected.version, source: detected.version ? 'props.build_info' : null };
  const quantizationValue = options.quantization ? String(options.quantization).trim() : extractQuantization(modelPath, entry, entry.id);
  const quantization = {
    value: quantizationValue,
    source: options.quantization ? 'argument' : quantizationValue ? (modelPath ? 'props.model_path' : 'model id') : null,
  };
  const loadedContextTokens = Number(health?.max_context) || Number(entry.meta?.n_ctx) || Number(props?.default_generation_settings?.n_ctx) || null;
  const hardware = probeHardware(options.hardwareLabel);
  const app = appVersion();
  const command = reportCommand(argv);

  console.log('P1.1 general evaluation set');
  console.log(`endpoint: ${root}`);
  console.log(`engine version: ${engineVersion.version ?? 'unknown'}${engineVersion.version ? ` (${engineVersion.source})` : ''}`);
  console.log(`app version: ${app ?? 'unknown'}`);
  console.log(`hardware: ${formatHardware(hardware)}`);
  console.log(`model: ${entry.id}${modelPath ? ` (${modelPath})` : ''}; quantization: ${quantization.value ?? 'unknown'}; context: ${loadedContextTokens ?? 'unknown'}`);
  console.log(`set: ${set.name} version ${set.version} (${set.items.length} items); max output tokens: ${options.maxOutputTokens}; temperature: 0; thinking: Off`);
  console.log(`command: ${command}`);

  const results = [];
  let promptTokens = 0;
  let completionTokens = 0;
  for (const item of set.items) {
    let reply = { content: '', finishReason: null, usage: null };
    let error = null;
    try {
      reply = await postChat(root, {
        key,
        model: entry.id,
        prompt: item.prompt,
        maxTokens: options.maxOutputTokens,
        timeoutMs: Math.round(options.timeoutSec * 1000),
      });
    } catch (caught) {
      error = caught?.name === 'AbortError' ? `timed out after ${options.timeoutSec} s` : String(caught?.message ?? caught);
    }
    const scored = error
      ? { type: item.check.type, expected: item.check.expected, got: null, passed: false }
      : scoreItem(item.check, reply.content);
    const usage = reply.usage ?? {};
    if (Number.isFinite(usage.prompt_tokens)) promptTokens += usage.prompt_tokens;
    if (Number.isFinite(usage.completion_tokens)) completionTokens += usage.completion_tokens;
    results.push({
      id: item.id,
      category: item.category,
      prompt: item.prompt,
      answer: reply.content,
      finishReason: reply.finishReason,
      ...scored,
      ...(error ? { error } : {}),
    });
    console.log(`  ${item.id}: ${scored.passed ? 'PASS' : 'FAIL'}${error ? ` (${error})` : ''} answer=${JSON.stringify(reply.content.slice(0, 120))}`);
  }

  const categories = {};
  for (const result of results) {
    const bucket = (categories[result.category] ??= { passed: 0, total: 0 });
    bucket.total++;
    if (result.passed) bucket.passed++;
  }
  const passed = results.filter(result => result.passed).length;
  const total = results.length;
  const summary = {
    passed,
    total,
    percent: total ? Math.round((passed / total) * 100) : 0,
    byCategory: Object.fromEntries(Object.entries(categories).map(([name, bucket]) => [
      name,
      { passed: bucket.passed, total: bucket.total, percent: bucket.total ? Math.round((bucket.passed / bucket.total) * 100) : 0 },
    ])),
    usage: { promptTokens, completionTokens },
  };
  console.log(`summary ${entry.id}: pass ${passed}/${total} (${summary.percent}%); by category: ${Object.entries(summary.byCategory).map(([name, bucket]) => `${name} ${bucket.passed}/${bucket.total}`).join(', ')}`);

  let coding = null;
  if (options.codingReport) {
    try {
      coding = readCodingSummary(options.codingReport);
    } catch (error) {
      fail(`Could not read the coding report at ${options.codingReport}: ${error?.message ?? error}`);
    }
    console.log(`coding (from ${coding.source}): ${coding.passRate ? `${coding.passRate.passed}/${coding.passRate.total} (${coding.passRate.percent}%)` : 'no result'}`);
  }

  const allPassed = passed === total;
  const reportPath = options.report
    ? resolve(process.cwd(), options.report)
    : join(RUNS_DIR, `general-eval-${stampOf(startedAt)}.json`);
  const report = {
    schema: 1,
    task: 'P1.1',
    result: allPassed ? 'pass' : 'fail',
    allPassed,
    note: 'Fixed small general evaluation set. Results cover only these items, this model and this hardware; no speed or general quality claim.',
    date: startedAt.toISOString(),
    endpoint: root,
    command,
    cwd: process.cwd(),
    app: { version: app, node: process.version },
    engine: { version: engineVersion.version, source: engineVersion.source, buildInfo: detected.buildInfo },
    hardware,
    configuration: {
      set: { name: set.name, version: set.version, date: set.date, path: relative(REPO_ROOT, SET_PATH).replace(/\\/g, '/') },
      items: set.items.map(item => item.id),
      maxOutputTokens: options.maxOutputTokens,
      timeoutSec: options.timeoutSec,
      temperature: 0,
      thinking: 'Off',
      scoring: set.scoring,
    },
    model: {
      id: entry.id,
      path: modelPath,
      loadedContextTokens,
      quantization: quantization.value,
      quantizationSource: quantization.source,
    },
    summary,
    results,
    ...(coding ? { coding } : {}),
  };
  try {
    mkdirSync(dirname(reportPath), { recursive: true });
    writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  } catch (error) {
    fail(`Could not write the report to ${reportPath}: ${error?.message ?? error}`, 1);
  }
  console.log(`report: ${reportPath}`);
  console.log('no speed claim: this run records item results and token usage only.');
  process.exit(allPassed ? 0 : 1);
}

main().catch(error => fail(error?.message ?? String(error), 2));
