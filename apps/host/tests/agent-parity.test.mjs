/**
 * P5.1: the parity matrix on the own runtime and, where available, the Harness reference.
 *
 * The first test checks that every capability row in the roadmap has an own proof or a
 * justified exception (the Phase 5/6 packaging row records the optional installer from P5.4 and waits for P6.4).
 * The runtime tests run the same scripted coding, mode and review scenarios through the
 * bridge: always on the own runtime, and on the real Harness when it is installed.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createAgentBridge } from '../server/agent/agent-bridge.mjs';
import { createAgentTools } from '../server/agent/tools-settings.mjs';
import { resolveHarness } from '../server/agent/harness-runtime.mjs';
import { PROPOSE_MEMORY, PROPOSE_SKILL, TURN_REVIEW_PROMPT } from '../server/agent/turn-review.mjs';
import { kernelSandboxBackend } from '../server/agent/own-sandbox.mjs';
import { windowsAppContainerBackend } from '../server/agent/own-win-appcontainer.mjs';
import { startScriptedWorker } from './helpers/scripted-worker.mjs';

const DOCS = resolve(import.meta.dirname, '..', '..', '..', 'docs', 'AGENT_ROADMAP.md');
const TESTS = import.meta.dirname;
const fwd = path => path.replaceAll('\\', '/');
const harness = resolveHarness({ env: process.env });
const harnessSkip = harness.ok ? false : `Harness reference skipped: ${harness.reason}`;
// Read-only look commands run in the kernel sandbox when present, or in the native Windows
// AppContainer backend when WSL2 + bubblewrap is unavailable. Without either they fail closed.
const shellSandboxAvailable = kernelSandboxBackend().ok || (process.platform === 'win32' && windowsAppContainerBackend('win32').ok);

const MATRIX = [
  {
    capability: 'Chat streaming, tool cards, Stop, approvals, resume', target: '0–1, 2 (resume)',
    own: ['own-loop.test.mjs', 'own-approvals.test.mjs', 'own-resume-entrypoints.test.mjs', 'own-tool-rounds.test.mjs'],
    harness: ['agent-bridge.test.mjs', 'turn-stream.test.mjs'],
  },
  {
    capability: 'Manual / Plan / Bypass modes', target: '1',
    own: ['own-approvals.test.mjs', 'gate-policy.test.mjs'],
    harness: ['agent-modes.test.mjs'],
  },
  {
    capability: 'Read, write, edit and find files', target: '1',
    own: ['own-file-tools.test.mjs', 'own-tool-rounds.test.mjs', 'own-changed-files.test.mjs'],
    harness: ['agent-tools.test.mjs', 'agent-modes.test.mjs'],
  },
  {
    capability: 'Foreground shell', target: '1',
    own: ['own-shell.test.mjs', 'own-tool-rounds.test.mjs'],
    harness: ['agent-tools.test.mjs', 'agent-modes.test.mjs'],
  },
  {
    capability: 'Result limits, spill and repeated-call guard', target: '1–2',
    own: ['own-budget-guard.test.mjs', 'own-turn-guard-errors.test.mjs'],
    harness: ['agent-turn-guard.test.mjs', 'agent-context.test.mjs'],
  },
  {
    capability: 'Project instructions (`AGENTS.md`, `CLAUDE.md`)', target: '2',
    own: ['own-prompt.test.mjs'],
    harness: ['agent-tools-settings.test.mjs', 'project-instructions.test.mjs'],
  },
  {
    capability: 'Large-write draft frames and cut recovery', target: '2',
    own: ['own-cut-draft.test.mjs'],
    harness: ['agent-lost.test.mjs'],
  },
  {
    capability: 'Reasoning menu and picture input', target: '2',
    own: ['own-reasoning-pictures.test.mjs'],
    harness: ['agent-shape.test.mjs', 'agent-tools.test.mjs'],
  },
  {
    capability: 'Turn guard and plain-language failures', target: '2',
    own: ['own-turn-guard-errors.test.mjs', 'own-context-pressure.test.mjs'],
    harness: ['agent-turn-guard.test.mjs'],
  },
  {
    capability: 'Scheduled tasks, phone bridge, closed-tab resume', target: '2',
    own: ['own-resume-entrypoints.test.mjs', 'own-goals.test.mjs'],
    harness: ['agent-bridge.test.mjs', 'agent-tasks.test.mjs', 'turn-stream.test.mjs'],
  },
  {
    capability: 'Context fit, pressure meter and `/compact`', target: '3',
    own: ['own-message-fit.test.mjs', 'own-context-pressure.test.mjs', 'own-compaction.test.mjs'],
    harness: ['agent-context.test.mjs', 'agent-compaction.test.mjs'],
  },
  {
    capability: 'Web search and web fetch', target: '4',
    own: ['own-web.test.mjs'],
    harness: ['web-ask.test.mjs', 'agent-tools.test.mjs'],
  },
  {
    capability: 'To-do, questions, present, skills', target: '4',
    own: ['own-more-tools.test.mjs'],
    harness: ['agent-tools.test.mjs', 'agent-skills.test.mjs'],
  },
  {
    capability: "Person's own tools and MCP servers", target: '4',
    own: ['own-custom-mcp.test.mjs'],
    harness: ['agent-tools.test.mjs', 'agent-tools-settings.test.mjs', 'agent-mcp-tools.test.mjs'],
  },
  {
    capability: 'Browser tools', target: '4',
    own: ['own-browser.test.mjs'],
    harness: ['agent-tools-settings.test.mjs', 'agent-tools.test.mjs'],
  },
  {
    capability: 'Helper agents and helper model choice', target: '4',
    own: ['own-helpers.test.mjs'],
    harness: ['agent-children.test.mjs', 'agent-subagent-models.test.mjs'],
  },
  {
    capability: '`/goal` and scheduled task runs', target: '4',
    own: ['own-goals.test.mjs'],
    harness: ['agent-children.test.mjs', 'agent-plan-run.test.mjs', 'agent-tasks.test.mjs'],
  },
  {
    capability: 'Background jobs and process checks', target: '4',
    own: ['own-jobs.test.mjs'],
    harness: ['agent-tools.test.mjs'],
  },
  {
    capability: 'Turn review, memory and skill proposals', target: '4',
    own: ['own-review.test.mjs'],
    harness: ['turn-review.test.mjs', 'agent-mcp-tools.test.mjs'],
  },
  {
    capability: 'Own loop as default', target: '5',
    own: ['agent-runtime-switch.test.mjs', 'own-loop.test.mjs'],
    harness: ['agent-runtime-switch.test.mjs', 'agent-parity.test.mjs'],
  },
  {
    capability: 'Harness optional or removed', target: '5–6',
    exception: 'The optional installer path exists since P5.4; the long-term keep-or-remove choice is P6.4, and the Harness stays available as the optional reference runtime.',
  },
];

function roadmapMatrix() {
  const doc = readFileSync(DOCS, 'utf8').replace(/\r\n/g, '\n');
  const section = doc.split('\n## Parity matrix\n')[1]?.split('\n## ')[0] ?? '';
  const rows = [];
  for (const line of section.split('\n')) {
    if (!line.startsWith('|')) continue;
    const cells = line.split('|').slice(1, -1).map(cell => cell.trim());
    if (cells.length < 3 || cells[0] === 'Capability' || /^[-: ]+$/.test(cells[0])) continue;
    rows.push({ capability: cells[0], target: cells[2] });
  }
  return rows;
}

test('parity matrix: every roadmap row has an own proof or a justified exception', () => {
  const rows = roadmapMatrix();
  assert.equal(rows.length, 21, 'the roadmap parity matrix has 21 rows');
  assert.deepEqual(
    rows.map(row => [row.capability, row.target]),
    MATRIX.map(row => [row.capability, row.target]),
    'the parity test covers every roadmap row in order, with the same own target',
  );
  for (const row of MATRIX) {
    if (row.exception) {
      assert.ok(row.exception.length > 20, `${row.capability}: every exception states its reason`);
      assert.equal(row.own, undefined, `${row.capability}: an exception is not marked with own proof files`);
      continue;
    }
    assert.ok(Array.isArray(row.own) && row.own.length > 0, `${row.capability}: has own proof`);
    assert.ok(Array.isArray(row.harness) && row.harness.length > 0, `${row.capability}: names its Harness reference`);
    for (const file of [...row.own, ...row.harness]) {
      assert.ok(existsSync(join(TESTS, file)), `${row.capability}: proof file ${file} exists`);
    }
  }
});

const SKILL_ARGS = { name: 'Weekly review', description: 'Summarises the week', instructions: '1. Read the notes.\n2. Write five lines.' };
const EXPECTED = {
  tools: { read: true, glob: true, grep: true, proposeMemory: true, proposeSkill: true },
  cards: {
    read: 'done', glob: 'done', grep: 'done',
    manualWrite: 'done', planWrite: 'denied', bypassWrite: 'done', shell: 'done',
    proposalMemory: 'done', proposalSkill: 'done',
  },
  asked: { read: false, manualWrite: true, planWrite: false, bypassWrite: false, shell: false, proposalMemory: false, proposalSkill: false },
  files: { written: 'hello parity\n', free: 'free\n', shell: false, planned: false, memory: false, skillFolder: false },
  prompt: { review: true, project: true },
  proposals: {
    memory: { kind: 'memory', text: 'Prefers short answers.' },
    skill: { kind: 'skill', name: 'Weekly review', description: 'Summarises the week', instructions: SKILL_ARGS.instructions },
  },
};

const envFor = runtime => {
  const { NOSTROMA_AGENT: _ignored, ...env } = process.env;
  return { ...env, NOSTROMA_AGENT: runtime };
};

async function parityScenario(t, runtime) {
  const worker = await startScriptedWorker({ chunkDelayMs: 2 });
  const dir = mkdtempSync(join(tmpdir(), `nostroma-parity-${runtime}-`));
  const dataDir = join(dir, 'data');
  const project = join(dir, 'project');
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(project, { recursive: true });
  const noteFile = join(project, 'note.txt');
  writeFileSync(noteFile, 'alpha\nneedle here\nomega\n');
  writeFileSync(join(project, 'AGENTS.md'), 'The project word is PARITY-TULIP-58.\n');
  let saved = {};
  const settings = createAgentTools({ read: () => saved, write: value => { saved = value; }, dataDir });
  settings.update({ reviewTurn: true, projectInstructions: true });
  const bridge = createAgentBridge({
    dataDir, localInstances: () => [{ id: 'local-1', label: 'Scripted', modelId: 'scripted-model', baseUrl: worker.url, key: '', context: 32768 }],
    connections: () => [], tools: () => settings.profileView(), skillsDir: () => null,
    env: envFor(runtime), startTimeoutMs: 90_000,
  });
  t.after(async () => {
    try { await bridge.close(); } catch { /* best effort */ }
    try { await worker.close(); } catch { /* best effort */ }
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* Harness sandbox may keep access entries */ }
  });
  const run = async (chatId, message, { mode = 'manual', answer = null } = {}) => {
    const frames = [];
    await bridge.runTurn({
      chatId, message, workspacePath: project, mode,
      onFrame: frame => {
        frames.push(frame);
        if (answer && frame.type === 'agent-tool' && frame.tool.state === 'proposed') {
          void bridge.approve({ chatId, callId: frame.tool.id, decision: answer }).catch(error => frames.push({ type: 'test-error', message: error.message }));
        }
      },
    });
    return frames;
  };
  const cards = frames => frames.filter(frame => frame.type === 'agent-tool').map(frame => frame.tool);
  const card = (frames, name) => cards(frames).filter(tool => tool.name === name).at(-1);
  const offered = (request, name) => request.toolNames.includes(name);
  const asked = frames => cards(frames).some(tool => tool.state === 'proposed');

  // One coding turn: read, glob and grep run in Manual without an approval card.
  const coding = await run('parity-coding', `SCRIPT:multi ${JSON.stringify({
    calls: [['read', { file_path: fwd(noteFile) }], ['glob', { pattern: '*.txt' }], ['grep', { pattern: 'needle' }]],
    say: 'Looked at the notes.',
  })}`, { mode: 'manual' });
  assert.equal(coding.at(-1).type, 'done');
  assert.equal(coding.some(frame => frame.type === 'error' || frame.type === 'test-error'), false);
  assert.match(coding.filter(frame => frame.type === 'delta').map(frame => frame.text).join(''), /Looked at the notes\./);
  assert.equal(asked(coding), false, 'reads need no approval');
  assert.match(card(coding, 'read').result, /needle here/);
  assert.match(card(coding, 'glob').result, /note\.txt/);
  assert.match(card(coding, 'grep').result, /needle/);
  const codingRequest = worker.requests.find(request => request.toolNames.includes('read') && offered(request, 'glob'));
  assert.ok(codingRequest, 'the coding turn offered the file tools');

  // Manual asks before a write, Plan refuses it, Bypass runs it, and a shell turn writes in Bypass.
  const manualFile = join(project, 'written.txt');
  const manual = await run('parity-manual', `SCRIPT:call write ${JSON.stringify({ file_path: fwd(manualFile), content: 'hello parity\n' })}`, { mode: 'manual', answer: 'approve' });
  assert.equal(manual.some(frame => frame.type === 'test-error'), false);
  assert.equal(cards(manual).filter(tool => tool.name === 'write').map(tool => tool.state).join('>'), 'running>proposed>running>done');

  const plannedFile = join(project, 'planned.txt');
  const planned = await run('parity-plan', 'SCRIPT:retrywrite planned.txt no', { mode: 'plan' });
  assert.equal(planned.at(-1).type, 'done');
  assert.equal(card(planned, 'write').state, 'denied');

  const freeFile = join(project, 'free.txt');
  const free = await run('parity-bypass', `SCRIPT:call write ${JSON.stringify({ file_path: fwd(freeFile), content: 'free\n' })}`, { mode: 'bypass' });
  assert.equal(card(free, 'write').state, 'done');

  const shell = await run('parity-shell', 'SCRIPT:look note.txt', { mode: 'bypass' });
  const shellCard = cards(shell).filter(tool => tool.scope === 'shell').at(-1);
  if (runtime === 'own' && !shellSandboxAvailable) {
    // A read-only look command needs a real sandbox; without one it fails closed.
    assert.equal(shellCard?.state, 'error', 'without a sandbox backend, a read-only shell command fails closed');
    assert.match(shellCard?.result ?? '', /sandbox_unsupported/);
  } else {
    assert.equal(shellCard?.state, 'done');
    assert.match(shellCard?.result ?? '', /needle here/, 'a shell read command runs and returns its output');
  }

  // Review on: a memory and a skill proposal show their cards and save nothing.
  const memoryFrames = await run('parity-review', `SCRIPT:call ${PROPOSE_MEMORY} ${JSON.stringify({ text: 'Prefers short answers.' })}`, { mode: 'manual' });
  const memoryCard = card(memoryFrames, PROPOSE_MEMORY);
  assert.equal(memoryCard.state, 'done');
  assert.match(memoryCard.result, /Nothing was saved/);
  const skillFrames = await run('parity-review', `SCRIPT:call ${PROPOSE_SKILL} ${JSON.stringify(SKILL_ARGS)}`, { mode: 'manual' });
  const skillCard = card(skillFrames, PROPOSE_SKILL);
  assert.equal(skillCard.state, 'done');
  assert.match(skillCard.result, /Nothing was saved/);
  const reviewRequest = worker.requests.find(request => request.toolNames.includes(PROPOSE_MEMORY));

  return {
    tools: {
      read: offered(codingRequest, 'read'), glob: offered(codingRequest, 'glob'), grep: offered(codingRequest, 'grep'),
      proposeMemory: offered(reviewRequest, PROPOSE_MEMORY), proposeSkill: offered(reviewRequest, PROPOSE_SKILL),
    },
    cards: {
      read: card(coding, 'read').state, glob: card(coding, 'glob').state, grep: card(coding, 'grep').state,
      manualWrite: card(manual, 'write').state, planWrite: card(planned, 'write').state, bypassWrite: card(free, 'write').state,
      shell: shellCard.state, proposalMemory: memoryCard.state, proposalSkill: skillCard.state,
    },
    asked: {
      read: asked(coding), manualWrite: asked(manual), planWrite: asked(planned), bypassWrite: asked(free),
      shell: asked(shell), proposalMemory: asked(memoryFrames), proposalSkill: asked(skillFrames),
    },
    files: {
      written: existsSync(manualFile) ? readFileSync(manualFile, 'utf8') : null,
      free: existsSync(freeFile) ? readFileSync(freeFile, 'utf8') : null,
      shell: existsSync(join(project, 'shell.txt')) && /hi/.test(readFileSync(join(project, 'shell.txt'), 'utf8')),
      planned: existsSync(plannedFile),
      memory: existsSync(join(dataDir, 'memory.json')),
      skillFolder: existsSync(join(dataDir, 'skills', 'weekly-review')),
    },
    prompt: {
      review: codingRequest.raw.includes(TURN_REVIEW_PROMPT) && reviewRequest.raw.includes(TURN_REVIEW_PROMPT),
      project: codingRequest.raw.includes('PARITY-TULIP-58'),
    },
    proposals: { memory: memoryCard.proposal, skill: skillCard.proposal },
  };
}

test('parity runtime: the own runtime passes the scripted coding, mode and review scenario', async t => {
  const expected = shellSandboxAvailable
    ? EXPECTED
    : { ...EXPECTED, cards: { ...EXPECTED.cards, shell: 'error' } };
  assert.deepEqual(await parityScenario(t, 'own'), expected);
});

test('parity reference: the real Harness passes the same scripted scenario', { skip: harnessSkip }, async t => {
  assert.deepEqual(await parityScenario(t, 'harness'), EXPECTED);
});
