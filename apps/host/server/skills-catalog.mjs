import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parseSkillFile } from './skill-files.mjs';

/** Skills that ship with the app. A person can switch one off, edit it, or add another folder. */
const BUNDLED_SKILLS = [
  {
    id: 'commit-messages',
    body: `Write the commit message for the staged change.

Subject line: conventional commits, imperative mood, at most 72 characters.
Body: one paragraph explaining why the change was made, not what changed —
the diff already says what changed. Wrap at 72 columns.

If the diff contains more than one unrelated change, say so instead of
inventing a single narrative for it.`,
    name: 'Commit messages',
    description: 'Writes conventional-commit messages from a diff, with a scope line and a why-paragraph.',
    source: 'bundled',
    enabled: true,
    triggers: ['commit', 'git message', 'stage these changes'],
    sizeKb: 3.2,
  },
  {
    id: 'code-review',
    body: `Review the code that follows and report findings.

Correctness first: wrong results, unhandled cases, races, resource leaks.
Then security. Then clarity. Style last, and only where it hides a bug.

For each finding give the line, what is wrong, and what would fix it. If the
code is fine, say that plainly rather than inventing minor notes to seem
useful. Never restate what the code does.`,
    name: 'Code review',
    description: 'Reviews a file or diff for correctness first, style second, and reports findings with line numbers.',
    source: 'bundled',
    enabled: true,
    triggers: ['review this', 'find bugs', 'check my code'],
    sizeKb: 5.6,
  },
  {
    id: 'release-notes',
    body: `Turn the merged commits into release notes a user would understand.

Group by Feature, Fix, and Breaking change. Write for someone who uses the
product, not someone who wrote it: no commit hashes, no internal file names,
no "refactored X".

Omit anything with no user-visible effect. If nothing user-visible shipped,
say so in one line rather than padding.`,
    name: 'Release notes',
    description: 'Turns merged commits into user-facing release notes grouped by feature, fix and breaking change.',
    source: 'bundled',
    enabled: false,
    triggers: ['release notes', 'changelog', 'what shipped'],
    sizeKb: 2.8,
  },
  {
    id: 'hardware-report',
    body: `Explain what this machine can run, in plain language.

Lead with the verdict: which model classes will run comfortably, which will be
tight, which will not fit. Then the evidence — CPU, accelerator, memory — in
that order of importance to the reader.

Avoid jargon a non-technical person would not know: "unified memory", not
"UMA"; "graphics memory", not "VRAM". Give sizes in GB and say what they mean
for the choice being made.`,
    name: 'Hardware report',
    description: 'Explains what this machine can run, in plain language, from the detected CPU, GPU and memory.',
    source: 'bundled',
    enabled: true,
    triggers: ['can this run', 'my hardware', 'how fast'],
    sizeKb: 2.1,
  },
];

/**
 * The bundled skills, then the skills a person brought or wrote.
 *
 * Two places hold those: the app's own folder (written in the Skills page) and
 * the workspace's skills folder (added with "Add skill"). Both are plain
 * `<name>/SKILL.md` folders; the frontmatter (name, description) is optional.
 */
export function scanSkills({ createdDir, workspaceDir }) {
  const extra = [];
  for (const [dir, source, prefix] of [[createdDir, 'created', 'my-'], [workspaceDir, 'workspace', 'ws-']]) {
    if (!existsSync(dir) || !statSync(dir).isDirectory()) continue;
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      try { if (!statSync(full).isDirectory()) continue; } catch (e) { if (e.code !== 'ENOENT') console.warn(`skills · cannot inspect ${full}:`, e.message); continue; }
      let text = '', sizeKb = 1;
      const md = join(full, 'SKILL.md');
      try { text = readFileSync(md, 'utf8'); sizeKb = Math.max(0.1, statSync(md).size / 1024); } catch (e) { if (e.code !== 'ENOENT') console.warn(`skills · cannot read ${md}:`, e.message); /* a folder with no SKILL.md is listed but has nothing to show */ }
      const parsed = parseSkillFile(text);
      extra.push({
        id: `${prefix}${name}`,
        name: parsed.title ?? name.replace(/-/g, ' ').replace(/^./, c => c.toUpperCase()),
        description: parsed.description ?? (source === 'created' ? 'A skill you wrote.' : `Workspace skill loaded from ${name}/SKILL.md`),
        source,
        enabled: true,
        triggers: [name.replace(/-/g, ' ')],
        body: parsed.body,
        sizeKb: Number(sizeKb.toFixed(1)),
      });
    }
  }
  return [...BUNDLED_SKILLS, ...extra];
}
