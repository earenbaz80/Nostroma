/**
 * Repository helpers for Nostroma's own agent loop.
 *
 * Search skips the common dependency folders and follows `.gitignore` files (root and nested):
 * comments, blank lines, directory patterns, anchored patterns, `**`, `*`, `?`, simple character
 * classes and `!` negations. Nested project instruction files are only listed by path; their
 * contents are read by the `read` tool when the model asks for them.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { INSTRUCTION_FILES } from './project-instructions.mjs';

export const DEFAULT_SKIP_DIRS = new Set(['.git', '.hg', '.svn', 'node_modules']);
export const NESTED_INSTRUCTION_LIMIT = 20;
const MAX_INSTRUCTION_SCAN = 20_000;
const GLOB_SPECIAL = new Set(['.', '+', '^', '$', '{', '}', '(', ')', '|', '[', ']', '\\']);

const toPosix = value => String(value).split(sep).join('/');

function globSource(text) {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '*') {
      if (text[i + 1] === '*') {
        if (text[i + 2] === '/') { out += '(?:.*/)?'; i += 2; } else { out += '.*'; i += 1; }
      } else out += '[^/]*';
    } else if (c === '?') out += '[^/]';
    else if (c === '[') {
      const end = text.indexOf(']', i + 1);
      if (end > i + 1) {
        let cls = text.slice(i + 1, end);
        if (cls.startsWith('!')) cls = `^${cls.slice(1)}`;
        out += `[${cls.replace(/\\/g, '\\\\')}]`;
        i = end;
      } else out += '\\[';
    } else if (GLOB_SPECIAL.has(c)) out += `\\${c}`;
    else out += c;
  }
  return out;
}

function compileIgnorePattern(raw, baseRel) {
  let line = String(raw ?? '').replace(/\r$/, '');
  if (!line.trim() || line.trimStart().startsWith('#')) return null;
  line = line.replace(/(?<!\\)\s+$/u, '');
  if (!line) return null;
  let negated = false;
  if (line.startsWith('!')) { negated = true; line = line.slice(1); }
  if (!line) return null;
  let dirOnly = false;
  if (line.endsWith('/')) { dirOnly = true; line = line.replace(/\/+$/, ''); }
  if (!line) return null;
  let anchored = line.startsWith('/');
  if (anchored) line = line.replace(/^\/+/, '');
  if (!anchored && line.includes('/')) anchored = true;
  if (!line) return null;
  const body = globSource(line);
  const regex = anchored
    ? new RegExp(`^${body}$`)
    : new RegExp(`^(?:.*/)?${body}$`);
  return { baseRel, negated, dirOnly, regex, source: raw };
}

function readRules(dirAbs, dirRel) {
  let text;
  try { text = readFileSync(join(dirAbs, '.gitignore'), 'utf8'); } catch { return []; }
  const rules = [];
  for (const line of text.split(/\r?\n/)) {
    const rule = compileIgnorePattern(line, dirRel);
    if (rule) rules.push(rule);
  }
  return rules;
}

function ruleApplies(rule, relPath) {
  if (rule.baseRel) {
    if (relPath === rule.baseRel) return null;
    if (!relPath.startsWith(`${rule.baseRel}/`)) return null;
    return relPath.slice(rule.baseRel.length + 1);
  }
  return relPath;
}

function matchesRules(relPath, isDir, rules) {
  let ignored = false;
  for (const rule of rules) {
    if (rule.dirOnly && !isDir) continue;
    const local = ruleApplies(rule, relPath);
    if (local == null || local === '') continue;
    if (rule.regex.test(local)) ignored = !rule.negated;
  }
  return ignored;
}

function ancestorRules(rootAbs, startRel) {
  const rules = [...readRules(rootAbs, '')];
  let dirAbs = rootAbs;
  let dirRel = '';
  for (const part of String(startRel).split('/').filter(Boolean)) {
    dirAbs = join(dirAbs, part);
    dirRel = dirRel ? `${dirRel}/${part}` : part;
    rules.push(...readRules(dirAbs, dirRel));
  }
  return rules;
}

/** True when a workspace-relative path is ignored by `.gitignore` rules. */
export function isIgnoredPath(rootAbs, relPath, isDir = false) {
  const rel = toPosix(relPath).replace(/^\.\//, '').replace(/^\/+|\/+$/g, '');
  if (!rel) return false;
  const parts = rel.split('/');
  for (let i = 1; i < parts.length; i++) {
    const dirRel = parts.slice(0, i).join('/');
    if (matchesRules(dirRel, true, ancestorRules(rootAbs, parts.slice(0, i - 1).join('/')))) return true;
  }
  const startRel = parts.slice(0, -1).join('/');
  return matchesRules(rel, isDir, ancestorRules(rootAbs, startRel));
}

/**
 * Walk real files under `startAbs` and return `{ abs, rel }` sorted per folder.
 * By default `.gitignore` rules and the common dependency folders are skipped.
 */
export function walkRepoFiles(rootAbs, startAbs, {
  relBase = '',
  applyIgnore = true,
  maxEntries = Infinity,
} = {}) {
  const root = String(rootAbs ?? '');
  const base = toPosix(relBase).replace(/^\/+|\/+$/g, '');
  const out = [];
  let visited = 0;
  let stopped = false;
  const initialRules = applyIgnore ? ancestorRules(root, base) : [];

  const visit = (dirAbs, prefix, inherited) => {
    if (stopped) return;
    let entries;
    try { entries = readdirSync(dirAbs, { withFileTypes: true }); } catch { return; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (stopped) return;
      visited += 1;
      if (visited > maxEntries) { stopped = true; return; }
      if (entry.isSymbolicLink()) continue;
      const childAbs = join(dirAbs, entry.name);
      const childRel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (DEFAULT_SKIP_DIRS.has(entry.name)) continue;
        let rules = inherited;
        if (applyIgnore) {
          rules = [...inherited];
          if (matchesRules(childRel, true, rules)) continue;
          rules.push(...readRules(childAbs, childRel));
          if (matchesRules(childRel, true, rules)) continue;
        }
        visit(childAbs, childRel, rules);
      } else if (entry.isFile()) {
        if (applyIgnore && matchesRules(childRel, false, inherited)) continue;
        out.push({ abs: childAbs, rel: childRel });
      }
    }
  };

  visit(startAbs, base, initialRules);
  return { files: out, truncated: stopped, visited };
}

/**
 * Nested AGENTS.md / CLAUDE.md files (never the chat folder's own root files), sorted by depth
 * and path. Used only to put short path hints into the prompt; contents are never read here.
 */
export function findNestedInstructionFiles(rootAbs, { limit = NESTED_INSTRUCTION_LIMIT, maxEntries = MAX_INSTRUCTION_SCAN } = {}) {
  const root = String(rootAbs ?? '');
  const found = [];
  let visited = 0;
  let stopped = false;
  const visit = (dirAbs, prefix, inherited, depth) => {
    if (stopped) return;
    let entries;
    try { entries = readdirSync(dirAbs, { withFileTypes: true }); } catch { return; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (stopped) return;
      visited += 1;
      if (visited > maxEntries) { stopped = true; return; }
      if (entry.isSymbolicLink()) continue;
      const childAbs = join(dirAbs, entry.name);
      const childRel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (DEFAULT_SKIP_DIRS.has(entry.name)) continue;
        let rules = inherited;
        if (matchesRules(childRel, true, rules)) continue;
        rules = [...inherited, ...readRules(childAbs, childRel)];
        if (matchesRules(childRel, true, rules)) continue;
        visit(childAbs, childRel, rules, depth + 1);
      } else if (entry.isFile() && depth > 0 && INSTRUCTION_FILES.includes(entry.name)) {
        if (matchesRules(childRel, false, inherited)) continue;
        found.push(childRel);
      }
    }
  };
  visit(root, '', readRules(root, ''), 0);
  found.sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b));
  const files = found.slice(0, Math.max(0, limit));
  return { files, total: found.length, truncated: found.length > files.length || stopped };
}

/**
 * The nearest nested AGENTS.md or CLAUDE.md for a workspace-relative file, or null.
 * Root files are not returned: their contents already belong to the chat prompt.
 */
export function nearestNestedInstruction(rootAbs, relFile) {
  const rel = toPosix(relFile).replace(/^\.\//, '').replace(/^\/+/, '');
  const parts = rel.split('/').filter(Boolean);
  if (parts.length < 2) return null;
  const dirs = parts.slice(0, -1);
  for (let i = dirs.length; i >= 1; i--) {
    if (i === dirs.length && INSTRUCTION_FILES.includes(parts.at(-1))) continue;
    const dirRel = dirs.slice(0, i).join('/');
    for (const name of INSTRUCTION_FILES) {
      const candidate = `${dirRel}/${name}`;
      if (candidate === rel) continue;
      try {
        const full = join(String(rootAbs ?? ''), ...candidate.split('/'));
        if (existsSync(full) && statSync(full).isFile() && !isIgnoredPath(rootAbs, candidate, false)) return candidate;
      } catch { /* not a readable instruction file */ }
    }
  }
  return null;
}

/** Workspace-relative POSIX path of an absolute path, or null when it is outside the root. */
export function workspaceRelative(rootAbs, abs) {
  try {
    const rel = relative(String(rootAbs ?? ''), String(abs ?? ''));
    if (!rel || rel.startsWith('..') || rel.includes(`..${sep}`)) return rel === '' ? '' : null;
    return toPosix(rel);
  } catch { return null; }
}
