#!/usr/bin/env node
/**
 * The Node side of `nostroma code`.
 *
 * The Terminal is Python and the app's coding agent is Node. This bridge is the only piece in between: it finds the
 * pinned DeepSeek Harness with the same `resolveHarness` the app uses, builds the profile with the app's own
 * `buildProfile`, and either describes the run (`plan`) or starts it (`run`). It downloads nothing, installs nothing,
 * and writes only under `~/.nostroma/code`.
 *
 *   node code_bridge.mjs plan <json>   print the plan and exit; nothing is written or started
 *   node code_bridge.mjs run  <json>   start the agent, print its address, and keep it until "stop" on stdin or SIGINT
 *
 * The JSON on stdin is `{folder, mode, model, local, componentsDir, devHarness}`. `local` is the route of the server
 * serving now (`nostroma launch --status`), when there is one. Every answer is one JSON line on stdout.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const SENTENCE = 'The coding assistant isn’t installed on this computer yet. Chat works without it.';
const MODES = new Set(['manual', 'plan', 'bypass']);

const [action, raw] = process.argv.slice(2);
const config = JSON.parse(raw || '{}');
const agentDir = process.env.NOSTROMA_CODE_RUNTIME ? resolve(process.env.NOSTROMA_CODE_RUNTIME) : '';

/** One JSON line, then exit with `code`. */
function fail(code, message, detail) {
  process.stdout.write(`${JSON.stringify({ ok: false, code, message, ...(detail ? { detail } : {}) })}\n`);
  process.exit(code);
}
const said = payload => process.stdout.write(`${JSON.stringify(payload)}\n`);

if (!['plan', 'run'].includes(action)) fail(2, 'The Terminal called the agent bridge with an unknown action.');
if (!MODES.has(config.mode)) fail(2, 'The mode must be manual, plan or bypass.');
if (!config.folder) fail(2, 'A folder is needed.');
if (!agentDir) fail(2, 'The Terminal cannot find the app’s agent runtime.', 'Set NOSTROMA_CODE_RUNTIME to apps/host/server/agent.');

const load = name => import(pathToFileURL(join(agentDir, name)).href).catch(() => null);
const runtime = await load('harness-runtime.mjs');
if (!runtime) fail(2, 'The Terminal cannot read the app’s agent runtime.', `Looked in ${agentDir}.`);

/* Same order as the app: NOSTROMA_HARNESS_DIR, next to the host, the staged checkout copy (unless this run is asked
   to ignore it), then <components>/harness. */
const harness = runtime.resolveHarness({
  env: process.env,
  componentsDir: config.componentsDir || null,
  devDir: config.devHarness ? undefined : null,
});
if (!harness.ok) fail(5, SENTENCE, harness.reason);

const local = Array.isArray(config.local) ? config.local.filter(route => route && route.baseUrl && route.modelId) : [];
if (config.model && local.length && !local.some(route => route.modelId === config.model)) {
  fail(2, `The server is serving ${local[0].modelId}, not ${config.model}.`, 'Stop it and start the model you want, then run this again.');
}

const profileMod = await load('profile.mjs');
if (!profileMod) fail(2, 'The Terminal cannot read the app’s agent profile builder.', `Looked in ${agentDir}.`);
/* The profile the app would use, built the same way: the routes that exist now, the gate for the chosen mode. */
const built = profileMod.buildProfile({
  local,
  defaultLocalId: local[0]?.id ?? null,
  gate: config.mode !== 'bypass',
});
const home = join(homedir(), '.nostroma', 'code');
const patchFile = join(home, `profile-${built.signature}.patch.yml`);
const command = [process.execPath, harness.bin, '--profile', 'web', '--patch', patchFile, '--port', '0', '--no-open'];
const plan = {
  folder: resolve(config.folder),
  harness: { dir: harness.dir, bin: harness.bin, version: harness.version ?? null },
  model: local[0]?.modelId ?? null,
  serving: local[0]?.baseUrl ?? null,
  mode: config.mode,
  patch: patchFile,
  command,
  routes: built.routes.length,
  runs: action === 'run',
};

if (action === 'plan') {
  said({ ok: true, plan });
  process.exit(0);
}
if (!local.length) fail(2, 'No model is serving on this computer. Start one with `nostroma launch`, then run this again.');

mkdirSync(dirname(patchFile), { recursive: true });
writeFileSync(patchFile, built.patch);
/* The mode is the sandbox the Harness starts its sessions in; manual keeps full access because the gate plugin the
   profile carries asks before anything changes, plan cannot change anything, and bypass asks nothing. */
const permission = config.mode === 'plan' ? 'read-only' : 'danger-full-access';
const hp = new runtime.HarnessProcess({
  harness,
  home: join(home, 'home'),
  patchFile,
  cwd: plan.folder,
  env: { ...built.env, DSH_PERMISSION_MODE: permission },
  logFile: join(home, 'harness.log'),
  pidFile: join(home, 'harness.pid'),
  onExit: () => { said({ ok: true, event: 'exit' }); process.exit(0); },
});

let info;
try {
  info = await hp.start();
} catch (error) {
  fail(3, 'The agent did not start.', error?.message ?? String(error));
}
said({ ok: true, ...plan, url: info.baseUrl, token: info.token });

let stopping = false;
const stop = async () => {
  if (stopping) return;
  stopping = true;
  await hp.stop();
  process.exit(0);
};
process.on('SIGINT', () => void stop());
process.on('SIGTERM', () => void stop());
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => { if (String(chunk).trim() === 'stop') void stop(); });
process.stdin.resume();
