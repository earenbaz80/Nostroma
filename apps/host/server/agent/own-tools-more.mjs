/**
 * To-do, questions, present and skills tools for Nostroma's own agent loop.
 *
 * The schemas and results follow the Harness tools these replace, while the app's own
 * modules stay the single source for questions (user-questions.mjs), skills on disk
 * (skill-files.mjs) and the skills folder the app materializes.
 */
import { lstatSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { parseQuestions } from './user-questions.mjs';
import { parseSkillFile } from '../skill-files.mjs';
import { isWithin } from './deliverables.mjs';

import { MAX_STEPS, planView } from './plan.mjs';

export const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const PRESENT_MAX_FILES = 8;
const STATUSES = ['pending', 'in_progress', 'completed'];

const fail = (code, message) => ({ ok: false, error: { code, message } });

/** Resolve the skills folder whether the runtime option is a path or a function of the current settings. */
export function resolveSkillsDir(value) {
  try {
    const dir = typeof value === 'function' ? value() : value;
    return typeof dir === 'string' && dir.trim() ? dir : null;
  } catch { return null; }
}

function frontmatterOf(raw) {
  const text = String(raw ?? '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const match = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  return match ? match[1] : null;
}

function modelHidden(raw) {
  const yaml = frontmatterOf(raw);
  if (yaml === null) return false;
  const line = /^disable-model-invocation:\s*(.*)$/mi.exec(yaml)?.[1]?.trim().replace(/^['"]|['"]$/g, '').toLowerCase();
  return ['true', 'yes', '1', 'on'].includes(line ?? '');
}

/** Every valid skill in the folder, in folder-name order. Hidden skills are included with `hidden: true`. */
function readSkillEntries(dir) {
  if (!dir) return [];
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return []; }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  const found = new Map();
  for (const entry of entries) {
    let file = null;
    let directory = null;
    if (entry.isDirectory()) {
      file = join(dir, entry.name, 'SKILL.md');
      directory = join(dir, entry.name);
    } else if (entry.isFile() && entry.name.endsWith('.md')) {
      file = join(dir, entry.name);
      directory = dir;
    }
    if (!file) continue;
    let raw;
    let parsed;
    try {
      raw = readFileSync(file, 'utf8');
      parsed = parseSkillFile(raw);
    } catch { continue; }
    const name = typeof parsed?.name === 'string' ? parsed.name : '';
    const description = String(parsed?.description ?? '').replace(/\s+/g, ' ').trim();
    if (!SKILL_NAME.test(name) || !description || found.has(name)) continue;
    found.set(name, {
      name,
      description,
      title: typeof parsed.title === 'string' && parsed.title ? parsed.title : null,
      body: String(parsed.body ?? '').trim(),
      directory,
      file,
      hidden: modelHidden(raw),
    });
  }
  return [...found.values()];
}

/** Skills the model may see and load: hidden/disabled skills are left out of the catalog. */
export function listModelSkills(skillsDir) {
  return readSkillEntries(resolveSkillsDir(skillsDir)).filter(skill => !skill.hidden);
}

/** The model-facing catalog message, shaped like the Harness skill catalog. Empty when there are no skills. */
export function skillCatalogMessage(skills) {
  const list = Array.isArray(skills) ? skills.filter(skill => skill && !skill.hidden) : [];
  if (!list.length) return '';
  const lines = list.map(skill => `- \`${skill.name}\`: ${String(skill.description ?? '').replace(/\s+/g, ' ').trim()}`);
  return [
    '<system-reminder>',
    'A skill is a reusable set of task-specific instructions. The following skills are available in this session:',
    '',
    '<available_skills>',
    ...lines,
    '</available_skills>',
    '',
    "If the user names a skill, or the task clearly matches a skill's description, call the `skill` tool with the exact skill name before taking task actions. Load all applicable skills, then follow their full instructions. This catalog contains summaries only; do not infer or follow a skill's instructions until it has been loaded.",
    '</system-reminder>',
  ].join('\n');
}

function escapeAttr(value) {
  return String(value).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
}

function renderSkillContent({ name, directory, content }) {
  return [
    `<skill_content name="${escapeAttr(name)}">`,
    '<skill_resources>',
    `Base directory for this skill: ${directory}`,
    'Resolve relative paths mentioned by this skill against the base directory before using them. Load referenced resources only as needed.',
    '</skill_resources>',
    '',
    '<skill_instructions>',
    content,
    '</skill_instructions>',
    '</skill_content>',
  ].join('\n');
}

function workspaceOf(context) {
  const raw = String(context?.workspace ?? context?.workspacePath ?? context?.cwd ?? '').trim();
  if (!raw) throw Object.assign(new Error('This chat has no folder to work in.'), { code: 'no_workspace' });
  let st;
  try { st = statSync(raw); } catch { throw Object.assign(new Error('The chat folder does not exist.'), { code: 'no_workspace' }); }
  if (!st.isDirectory()) throw Object.assign(new Error('The chat folder is not a folder.'), { code: 'no_workspace' });
  try { return realpathSync(raw); } catch { throw Object.assign(new Error('The chat folder could not be opened.'), { code: 'no_workspace' }); }
}

function resolvePresentedPath(root, raw) {
  const label = String(raw ?? '');
  const candidate = isAbsolute(label) ? resolve(label) : resolve(root, label);
  const lexical = relative(root, candidate);
  if (lexical === '' || lexical.startsWith('..') || isAbsolute(lexical)) {
    throw Object.assign(new Error(`Cannot present ${label}: file is outside this chat's folder.`), { code: 'outside_workspace' });
  }
  let entry;
  try { entry = lstatSync(candidate); } catch {
    throw Object.assign(new Error(`Cannot present ${label}: file not found. Check the path, create the file if needed, and retry.`), { code: 'FS_NOT_FOUND' });
  }
  if (!entry.isFile()) {
    throw Object.assign(new Error(`Cannot present ${label}: not a regular file`), { code: 'not_a_regular_file' });
  }
  let real;
  try { real = realpathSync(candidate); } catch {
    throw Object.assign(new Error(`Cannot present ${label}: file not found. Check the path, create the file if needed, and retry.`), { code: 'FS_NOT_FOUND' });
  }
  if (!isWithin(root, real)) {
    throw Object.assign(new Error(`Cannot present ${label}: file is outside this chat's folder.`), { code: 'outside_workspace' });
  }
  return real;
}

/**
 * Build the `todo_write`, `ask_user_question`, `present` and `skill` tool definitions.
 * `skillsDir` may be a path or a function; `tools` returns the current Settings view;
 * `askUser` is an optional test override for the app's question UI (normally from tool context).
 */
export function createMoreTools({
  skillsDir = null,
  tools = () => undefined,
  askUser = null,
  plans = null,
  maxFiles = PRESENT_MAX_FILES,
} = {}) {
  const viewOf = context => {
    try {
      const view = context?.tools ?? (typeof tools === 'function' ? tools() : tools);
      return view && typeof view === 'object' ? view : null;
    } catch { return null; }
  };

  const todoWrite = {
    name: 'todo_write',
    group: 'todo',
    description: 'Record and update a task list to plan multi-step work and show progress; skip it for trivial single-step tasks. Add one todo per concrete step before you start. While work remains, keep the todos being worked on `in_progress`, several only when work runs in parallel. Mark each todo `completed` as soon as it is done.',
    parameters: {
      type: 'object',
      properties: {
        todos: {
          type: 'array',
          description: 'The COMPLETE task list, replacing any previous list.',
          items: {
            type: 'object',
            properties: {
              content: { type: 'string', description: 'What the task is — a short imperative line.' },
              status: { type: 'string', enum: STATUSES, description: 'pending (not started) | in_progress (now) | completed (done).' },
            },
            required: ['content', 'status'],
          },
        },
      },
      required: ['todos'],
    },
    execute: async ({ todos: raw }) => {
      const todos = [];
      const seen = new Set();
      for (const item of raw) {
        const content = String(item.content ?? '').trim();
        if (!content) return fail('invalid_arguments', 'invalid todo: `content` must be a non-empty string');
        if (seen.has(content)) return fail('invalid_arguments', `invalid todos: duplicate content ${JSON.stringify(content)}`);
        seen.add(content);
        todos.push({ content, status: item.status });
      }
      const count = status => todos.filter(todo => todo.status === status).length;
      const counts = { pending: count('pending'), inProgress: count('in_progress'), completed: count('completed') };
      const output = `Updated todo list: ${counts.pending} pending, ${counts.inProgress} in progress, ${counts.completed} completed.`;
      return { ok: true, todos, counts, output };
    },
  };

  const askQuestion = {
    name: 'ask_user_question',
    group: 'questions',
    description: 'Ask the user a concise question when you need confirmation, a choice, or missing information before proceeding.',
    parameters: {
      type: 'object',
      properties: {
        questions: {
          type: 'array',
          description: 'Questions to ask the user before continuing.',
          items: {
            type: 'object',
            additionalProperties: true,
            properties: {
              id: { type: 'string', description: 'Stable id for this question; echoed in the answer.' },
              question: { type: 'string', description: 'The specific question to ask the user.' },
              header: { type: 'string', description: 'Optional short heading for the question, such as "Confirm" or "Choose Mode".' },
              options: {
                type: 'array',
                description: 'Optional choices to show the user. If you recommend one, put it first and append "(Recommended)" to that label.',
                items: {
                  type: 'object',
                  additionalProperties: true,
                  properties: {
                    label: { type: 'string', description: 'Short user-facing option label.' },
                    description: { type: 'string', description: 'One sentence explaining the tradeoff or impact.' },
                  },
                  required: ['label'],
                },
              },
              multi_select: { type: 'boolean', description: 'Whether the user may select more than one option. Defaults to false.' },
            },
            required: ['id', 'question'],
          },
        },
      },
      required: ['questions'],
    },
    execute: async (args, context) => {
      const raw = Array.isArray(args.questions) ? args.questions : [];
      if (!raw.length) return fail('EMPTY_QUESTIONS', 'ask_user_question requires at least one question');
      for (const question of raw) {
        if (!String(question?.id ?? '').trim() || !String(question?.question ?? '').trim()) {
          return fail('invalid_arguments', 'ask_user_question requires every question to have an id and question text.');
        }
      }
      const wire = raw.map(question => ({
        id: question.id,
        question: question.question,
        ...(question.header !== undefined ? { header: question.header } : {}),
        ...(question.options !== undefined ? { options: question.options } : {}),
        ...(question.multi_select !== undefined ? { multiSelect: question.multi_select } : {}),
      }));
      const items = parseQuestions(wire);
      if (!items.length) return fail('EMPTY_QUESTIONS', 'ask_user_question requires at least one question');
      const ask = typeof askUser === 'function' ? askUser : context?.askQuestion;
      if (typeof ask !== 'function') return fail('NO_PROVIDER', 'no user-questions answerer accepted the request');
      const result = await ask({
        callId: context?.callId ?? context?.toolCallId ?? null,
        questions: items,
        view: viewOf(context),
      });
      if (!result || result.ok === false) return result ?? fail('NO_PROVIDER', 'no user-questions answerer accepted the request');
      const answers = Array.isArray(result.answers) ? result.answers : [];
      return { ok: true, answers, output: JSON.stringify({ answers }) };
    },
  };

  const present = {
    name: 'present',
    group: 'present',
    description: 'Declare existing files as final deliverables for the user. Use it when the user needs a separate file, especially Office documents, spreadsheets, and slide decks; prefer your final response when that suffices. The user opens the current files; their contents are not copied.',
    parameters: {
      type: 'object',
      properties: {
        files: {
          type: 'array',
          description: 'Usually the 1-2 most important deliverables; at most 4 per call.',
          items: {
            type: 'object',
            properties: {
              path: { type: 'string', description: 'Path of an existing regular file in the chat folder.' },
              description: { type: 'string', description: 'Brief description for the user.' },
            },
            required: ['path'],
          },
        },
      },
      required: ['files'],
    },
    execute: async (args, context) => {
      const limit = Number.isInteger(maxFiles) && maxFiles > 0 ? maxFiles : PRESENT_MAX_FILES;
      if (!Array.isArray(args.files) || args.files.length === 0 || args.files.length > limit) {
        return fail('invalid_arguments', `present accepts 1 to ${limit} files`);
      }
      let root;
      try { root = workspaceOf(context); } catch (error) { return fail(error.code ?? 'no_workspace', error.message); }
      const files = [];
      for (const item of args.files) {
        const raw = String(item?.path ?? '');
        if (!raw.trim()) return fail('invalid_arguments', 'present requires a non-empty file path');
        try {
          const real = resolvePresentedPath(root, raw);
          files.push({ ...(typeof item.description === 'string' ? { description: item.description } : {}), path: real });
        } catch (error) {
          return fail(error.code ?? 'invalid_arguments', error.message);
        }
      }
      const turn = Number.isInteger(context?.turnNumber) && context.turnNumber > 0 ? context.turnNumber : 1;
      const output = files.map(file => `Presented ${file.path}`).join('\n');
      return { ok: true, turn, files, output };
    },
  };

  const skill = {
    name: 'skill',
    group: 'skills',
    description: 'Load the full instructions for a skill. Call it before acting on a task that names or clearly matches a skill in the session skill catalog.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', minLength: 1, description: 'The exact skill name from the available skills list.' },
      },
      required: ['name'],
    },
    execute: async (args, context) => {
      const name = String(args.name ?? '');
      if (!SKILL_NAME.test(name)) return fail('invalid_arguments', `invalid skill name "${name}"`);
      const dir = resolveSkillsDir(typeof context?.skillsDir === 'string' || typeof context?.skillsDir === 'function' ? context.skillsDir : skillsDir);
      const found = readSkillEntries(dir).find(entry => entry.name === name);
      if (!found) return fail('skill_not_found', `skill "${name}" is unknown or no longer available`);
      if (found.hidden) return fail('skill_not_invocable', `skill "${name}" is not available for model invocation`);
      const resourceBase = { kind: 'directory', path: found.directory };
      const content = found.body;
      return {
        ok: true,
        name: found.name,
        provider: 'filesystem',
        resourceBase,
        content,
        output: renderSkillContent({ name: found.name, provider: 'filesystem', directory: found.directory, content }),
      };
    },
  };

  const planWrite = {
    name: 'plan_write',
    description: 'Create or update the structured plan for this chat and show its progress. Use it for multi-step work when a plan helps. Send the complete list of steps every time; keep each step short, mark the one in progress as running, and mark each step done as soon as it is finished. Skip it for trivial single-step tasks.',
    available: context => viewOf(context)?.structuredPlan === true,
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'A short name for the plan (two to five words).' },
        steps: {
          type: 'array',
          minItems: 1,
          maxItems: MAX_STEPS,
          description: 'The COMPLETE list of plan steps, replacing the previous list.',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string', description: 'Optional stable step id from the previous plan, such as s1.' },
              text: { type: 'string', description: 'One short imperative line for the step.' },
              detail: { type: 'string', description: 'Optional detail or reason for the step.' },
              state: { type: 'string', enum: ['pending', 'running', 'done', 'failed', 'skipped'], description: 'pending | running | done | failed | skipped.' },
            },
            required: ['text'],
          },
        },
      },
      required: ['steps'],
    },
    execute: async (args, context) => {
      const store = context?.plans ?? plans;
      const chatId = String(context?.chatId ?? '').trim();
      if (!store || typeof store.get !== 'function' || !chatId) {
        return fail('NO_PLAN_STORE', 'The structured plan cannot be used in this chat right now.');
      }
      const rawSteps = Array.isArray(args.steps) ? args.steps : [];
      if (rawSteps.length < 1 || rawSteps.length > MAX_STEPS) {
        return fail('invalid_arguments', `a structured plan needs 1 to ${MAX_STEPS} steps`);
      }
      const clip = (value, max) => {
        const text = String(value ?? '').replace(/\s+/g, ' ').trim();
        return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
      };
      const existing = store.get(chatId);
      const steps = [];
      const seen = new Set();
      for (let i = 0; i < rawSteps.length; i += 1) {
        const raw = rawSteps[i] && typeof rawSteps[i] === 'object' ? rawSteps[i] : {};
        const text = clip(raw.text, 140);
        if (!text) return fail('invalid_arguments', `invalid plan: step ${i + 1} needs text`);
        const prev = raw.id && typeof raw.id === 'string'
          ? existing?.steps?.find(step => step.id === raw.id.trim()) ?? null : null;
        let id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : (prev?.id ?? `s${i + 1}`);
        if (seen.has(id)) id = `s${i + 1}`;
        while (seen.has(id)) id = `${id}_`;
        seen.add(id);
        const allowed = ['pending', 'running', 'done', 'failed', 'skipped'];
        const state = allowed.includes(raw.state) ? raw.state : (prev?.state ?? 'pending');
        steps.push({ id, text, detail: clip(raw.detail, 220), state, summary: prev?.summary ?? null });
      }
      const title = clip(args.title, 80) || existing?.title || 'Plan';
      const allDone = steps.every(step => step.state === 'done' || step.state === 'skipped');
      const done = steps.filter(step => step.state === 'done').length;
      const running = steps.filter(step => step.state === 'running').length;
      let plan;
      let created = false;
      if (existing && typeof store.update === 'function') {
        plan = store.update(chatId, current => {
          current.title = title;
          current.steps = steps;
          current.state = allDone ? 'done' : 'running';
        });
      } else {
        plan = store.create(chatId, {
          title, steps, request: '', source: 'plan', state: allDone ? 'done' : 'running',
        });
        created = true;
      }
      for (let i = 0; i < plan.steps.length; i += 1) context?.emitPlanStep?.(plan, i);
      context?.emitPlanFrame?.(created ? 'proposed' : allDone ? 'done' : 'step', plan);
      return {
        ok: true, created, plan: planView(plan), steps: plan.steps.length, state: plan.state,
        output: `${created ? 'Created' : 'Updated'} the structured plan: ${plan.steps.length} steps, ${done} done, ${running} running.`,
      };
    },
  };

  return [todoWrite, planWrite, askQuestion, present, skill];
}
