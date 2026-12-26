/**
 * Stable system prompt builder for Nostroma's own agent loop.
 *
 * The base prompt names the chat folder, OS and shell. Opt-in project instructions are read from
 * `AGENTS.md` and `CLAUDE.md` in the chat folder only, never from parent folders or other chats.
 * Each instruction file is capped at the existing 64 KB limit. When the switch is on, nested
 * instruction files are listed by path only (never their contents) so the model can read the
 * nearest one with the read tool. When Project checks is on, one line says that checks run
 * automatically after an edit and that a pass needs exit code 0. The own loop freezes the built
 * prompt for the life of a chat so it stays byte-stable across turns. The workspace snapshot is
 * captured asynchronously by the loop once per chat and passed in as text, so this builder never
 * runs git and never blocks.
 */
import { closeSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { INSTRUCTION_FILES, INSTRUCTIONS_MAX_BYTES } from './project-instructions.mjs';
import { findNestedInstructionFiles } from './own-repo.mjs';
import { TURN_REVIEW_PROMPT } from './turn-review.mjs';

const OS = process.platform === 'win32' ? 'Windows' : process.platform === 'darwin' ? 'macOS' : 'Linux';
const SHELL = process.platform === 'win32' ? 'PowerShell' : 'bash';

export const PROJECT_INSTRUCTIONS_HEADING = 'Project instructions from the chat folder (AGENTS.md and CLAUDE.md):';
export const CHECKS_AFTER_EDIT_PROMPT = 'Project checks run automatically after you change a file with write or edit. Their result shows the exit code, failure lines and a diff summary. Fix a failing check before you finish. Never say a check passed unless the result shows exit code 0.';
export const SMALL_STEPS_PROMPT = [
  'Small steps for local models:',
  '- Read a file once and use the content you already have. Never call read again for the same path.',
  '- After reading a source file, fix one bug with the edit tool. Then read the check result and fix the next failure. Do not read every file before you start editing.',
  '- Call one tool per reply with short valid JSON arguments. Every read needs file_path; to list files call glob with {"pattern":"**/*"}.',
  '- Change files with the edit or write tool, never with shell commands such as Set-Content. Read the nearest AGENTS.md before changing a file in its folder.',
  '- For an edit, copy old_string exactly from the latest read. Keep old_string and new_string as short as possible: only the buggy expression or line, never the whole function unless the fix needs it. They must differ only by the fix, with every parenthesis, bracket, brace, quote and backtick closed. If an edit fails, read the error and change old_string or new_string; do not send the same call again.',
  '- After an edit, run the project check and use its output. Then finish with a short answer.',
].join('\n');
export const CODING_GUIDE_PROMPT = [
  'Coding guide:',
  '- Read the relevant files before changing them, and keep each edit focused on the request.',
  "- Prefer the project's existing patterns, libraries and commands over new ones.",
  '- Change only files the task needs; do not create new files or remove working code unless the task requires it.',
  "- After code changes, run the project's checks and fix failures before you finish. Never say a check passed unless the result shows exit code 0.",
  '- In the final answer, say what changed, what you verified and what remains unverified or blocked.',
].join('\n');

/** The base prompt without project instructions; byte-stable for a folder and platform. */
export function baseSystemPrompt(cwd) {
  return [
    `You are Nostroma, a coding assistant inside the Nostroma app. You are working in the folder ${cwd || '(no folder selected)'} on ${OS} with ${SHELL}.`,
    'Use the available tools to inspect or change files. Never claim to have read, changed or run anything unless a tool result says so.',
    "Reply in the user's language, clearly and briefly.",
    'When the person asks you to ask a subagent, a helper or another model, use the subagent tool and name the model in its model field. Never look for a model with shell commands, and never wait for a helper with sleep: end your turn; its answer arrives as a new message.',
    'Track every background job id you start. You are notified in-session when a job finishes — do not busy-poll or sleep on one; keep working on independent steps and do not duplicate a running job\'s work. Before giving a final answer, collect every still-relevant job with job_output (set wait: true only when you are genuinely blocked on it), and job_kill jobs that stopped mattering.',
  ].join(' ');
}

/**
 * Read AGENTS.md and CLAUDE.md directly from `folder`, in order, capped at `maxBytes` each.
 * Returns only files that exist, are regular files, and have non-empty text.
 */
export function readProjectInstructions(folder, { maxBytes = INSTRUCTIONS_MAX_BYTES } = {}) {
  if (typeof folder !== 'string' || !folder.trim()) return [];
  const cap = Number.isFinite(maxBytes) && maxBytes > 0 ? Math.floor(maxBytes) : INSTRUCTIONS_MAX_BYTES;
  const found = [];
  for (const name of INSTRUCTION_FILES) {
    const full = join(folder, name);
    let info;
    try { info = statSync(full); } catch { continue; }
    if (!info.isFile()) continue;
    let text = '';
    try {
      if (info.size <= cap) {
        text = readFileSync(full, 'utf8');
      } else {
        const buffer = Buffer.alloc(cap);
        const fd = openSync(full, 'r');
        let bytes = 0;
        try { bytes = readSync(fd, buffer, 0, cap, 0); } finally { closeSync(fd); }
        text = buffer.subarray(0, bytes).toString('utf8').replace(/\uFFFD+$/, '');
      }
    } catch { continue; }
    if (!text.trim()) continue;
    found.push({ name, text, bytes: info.size, clipped: info.size > cap });
  }
  return found;
}

/** Complete prompt for one chat: base text plus optional remembered notes, review instructions and project instructions. */
export function systemPrompt(cwd, { projectInstructions = false, maxBytes = INSTRUCTIONS_MAX_BYTES, reviewTurn = false, checksAfterEdit = false, smallSteps = false, codingGuide = false, snapshot = '', memory = '' } = {}) {
  const base = baseSystemPrompt(cwd);
  const parts = [base];
  if (typeof memory === 'string' && memory.trim()) parts.push(memory.trim());
  if (reviewTurn === true) parts.push(TURN_REVIEW_PROMPT);
  if (checksAfterEdit === true) parts.push(CHECKS_AFTER_EDIT_PROMPT);
  if (smallSteps === true) parts.push(SMALL_STEPS_PROMPT);
  if (codingGuide === true) {
    parts.push(CODING_GUIDE_PROMPT);
    if (typeof snapshot === 'string' && snapshot.trim()) parts.push(snapshot.trim());
  }
  const withSettings = parts.join('\n\n');
  if (!projectInstructions) return withSettings;
  const files = readProjectInstructions(cwd, { maxBytes });
  const nested = cwd ? findNestedInstructionFiles(cwd) : { files: [], total: 0, truncated: false };
  if (!files.length && !nested.files.length) return withSettings;
  const sections = files.map(file => {
    const note = file.clipped ? `\n[Only the first 64 KB of ${file.name} is included.]` : '';
    return `--- ${file.name} ---\n${file.text}${note}`;
  });
  const chunks = [];
  if (files.length) {
    chunks.push(`${PROJECT_INSTRUCTIONS_HEADING}\nThese instructions come from the chat folder and apply to this chat. Follow them unless they conflict with the app's rules.\n\n${sections.join('\n\n')}`);
  }
  if (nested.files.length) {
    const lines = [
      'Nested instruction files (paths only; their contents are not included). Before changing files in a folder, read its nearest AGENTS.md or CLAUDE.md:',
      ...nested.files.map(file => `- ${file}`),
      ...(nested.truncated ? ['(More nested instruction files exist. Use glob with **/AGENTS.md or **/CLAUDE.md to list them.)'] : []),
    ];
    chunks.push(lines.join('\n'));
  }
  return `${withSettings}\n\n${chunks.join('\n\n')}`;
}
