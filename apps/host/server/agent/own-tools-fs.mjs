/**
 * File tools for Nostroma's own agent loop: read, write, edit, glob and grep.
 *
 * Every path is resolved to a real path inside the chat workspace before any read or write, so
 * traversal, outside paths, symlink escapes and Windows device names are refused. Existing files
 * need a successful read in the session with an unchanged hash before write/edit replaces them.
 * Writes are atomic (temporary file in the same folder, then rename) and the hash is verified on
 * disk before it is reported.
 */
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { replaceFileSync } from '../atomic-write.mjs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { nearestNestedInstruction, walkRepoFiles } from './own-repo.mjs';
import { protectedInstructionPath } from './gate-policy.mjs';
import { secretPathReason } from './secret-paths.mjs';
import {
  BOM, applyPreciseEdit, closerRepairCandidates, prepareWriteContent, stripBom, strictJsonError,
} from './own-file-edit.mjs';

const MAX_READ_LINES = 2000;
const DEFAULT_READ_LINES = 200;
const MAX_READ_CHARS = 32_000;
const READ_FOOTER_RESERVE = 160;
const GLOB_LIMIT = 1000;
const GREP_LIMIT = 200;
const GREP_CHARS = 60_000;
const DEVICE_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
const JS_FILE = /\.(?:cjs|js|mjs)$/i;

/** Bounded excerpt of the text that broke the syntax check, so the model can see what to fix. */
function syntaxTextExcerpt(text, maxChars = 400) {
  const value = String(text ?? '');
  if (value.length <= maxChars) return value;
  const half = Math.floor((maxChars - 7) / 2);
  return `${value.slice(0, half)}\n...\n${value.slice(-half)}`;
}

/** Run Node's syntax check on text in the target's folder so package.json module rules apply. */
function checkJsSyntax(filePath, text) {
  const suffix = JS_FILE.exec(filePath)?.[0] ?? '.js';
  const temp = join(dirname(filePath), `.${basename(filePath)}.${randomUUID()}.check${suffix}`);
  try {
    writeFileSync(temp, text, 'utf8');
    const result = spawnSync(process.execPath, ['--check', temp], { encoding: 'utf8', timeout: 15_000, windowsHide: true });
    if (result.error || result.status === null) return null;
    if (result.status === 0) return '';
    const output = `${result.stderr ?? ''}${result.stdout ?? ''}`;
    return (/SyntaxError:[^\r\n]*/.exec(output)?.[0] ?? 'syntax error').trim().slice(0, 200);
  } catch { return null; }
  finally { try { rmSync(temp, { force: true }); } catch { /* best effort */ } }
}

/**
 * Refuse an edit that breaks JavaScript syntax, but only when the current file already passes the same check.
 * Files Node cannot parse as they stand (JSX, TypeScript-like syntax) keep working unchanged.
 */
function jsSyntaxError(info, existingRaw, nextText) {
  if (!JS_FILE.test(info.path) || existingRaw == null) return null;
  if (checkJsSyntax(info.path, existingRaw) !== '') return null;
  return checkJsSyntax(info.path, nextText) || null;
}

class FsError extends Error {
  constructor(code, message) { super(message); this.name = 'FsError'; this.code = code; }
}

const sha256 = buffer => createHash('sha256').update(buffer).digest('hex');
const posixPath = value => String(value).split(sep).join('/');
const sessionOf = context => String(context?.sessionId ?? context?.chatId ?? 'default');
const stateKey = (session, path) => `${session}\0${path}`;
const fail = error => ({ ok: false, error: { code: error.code, message: error.message } });

function workspaceOf(context) {
  const raw = String(context?.workspace ?? context?.workspacePath ?? context?.cwd ?? '').trim();
  if (!raw) throw new FsError('no_workspace', 'This chat has no folder to work in.');
  let st;
  try { st = statSync(raw); } catch { throw new FsError('no_workspace', 'The chat folder does not exist.'); }
  if (!st.isDirectory()) throw new FsError('no_workspace', 'The chat folder is not a folder.');
  try { return { realRoot: realpathSync(raw) }; } catch { throw new FsError('no_workspace', 'The chat folder could not be opened.'); }
}

function insideCheck(root, target, label) {
  const rel = relative(root, target);
  if (rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))) return rel;
  throw new FsError('outside_workspace', `"${label}" is outside this chat's folder.`);
}

function checkRawPath(raw, windows) {
  if (!raw) throw new FsError('invalid_path', 'A file path is required.');
  if (raw.includes('\0')) throw new FsError('invalid_path', 'The file path contains an invalid character.');
  for (const segment of raw.split(/[\\/]+/)) {
    if (!segment) continue;
    if (segment.includes(':')) {
      if (!windows || !/^[a-zA-Z]:$/.test(segment)) throw new FsError('invalid_path', `The path segment "${segment}" is not allowed.`);
    }
    const stem = segment.replace(/[ .]+$/g, '');
    if (DEVICE_NAME.test(stem)) throw new FsError('unsafe_path', `"${segment}" is a reserved Windows device name and cannot be used.`);
    if (windows && segment !== '.' && segment !== '..' && /[ .]$/.test(segment)) throw new FsError('unsafe_path', `"${segment}" cannot end with a dot or space on Windows.`);
  }
}

/** Resolve a user path inside the workspace, following existing symlinks only when they stay inside it. */
function resolvePath(ws, raw, { allowRoot = false, windows = process.platform === 'win32' } = {}) {
  const label = String(raw ?? '');
  checkRawPath(label, windows);
  const candidate = isAbsolute(label) ? resolve(label) : resolve(ws.realRoot, label);
  const lexical = relative(ws.realRoot, candidate);
  if (lexical === '') {
    if (!allowRoot) throw new FsError('outside_workspace', `"${label}" is not a file inside this chat's folder.`);
  } else if (lexical.startsWith('..') || isAbsolute(lexical)) {
    throw new FsError('outside_workspace', `"${label}" is outside this chat's folder.`);
  }

  let direct = null;
  try { direct = lstatSync(candidate); } catch { direct = null; }
  if (direct) {
    let real;
    try { real = realpathSync(candidate); } catch { throw new FsError('file_not_found', `"${label}" does not exist.`); }
    const rel = insideCheck(ws.realRoot, real, label);
    return { path: real, rel: posixPath(rel) || '.', existed: true };
  }

  let probe = candidate;
  for (;;) {
    let entry = null;
    try { entry = lstatSync(probe); } catch { entry = null; }
    if (entry) {
      if (entry.isSymbolicLink()) {
        let target = null;
        try { target = statSync(probe); } catch { target = null; }
        if (!target) throw new FsError('file_not_found', `"${label}" does not exist.`);
      }
      break;
    }
    const parent = dirname(probe);
    if (parent === probe) throw new FsError('outside_workspace', `"${label}" is outside this chat's folder.`);
    probe = parent;
  }
  let realProbe;
  try { realProbe = realpathSync(probe); } catch { throw new FsError('file_not_found', `"${label}" does not exist.`); }
  insideCheck(ws.realRoot, realProbe, label);
  let probeStat;
  try { probeStat = statSync(realProbe); } catch { throw new FsError('file_not_found', `"${label}" does not exist.`); }
  if (!probeStat.isDirectory()) throw new FsError('not_a_directory', `The folder for "${label}" does not exist.`);
  const tail = relative(probe, candidate);
  const realTarget = resolve(realProbe, tail);
  const rel = insideCheck(ws.realRoot, realTarget, label);
  return { path: realTarget, rel: posixPath(rel), existed: false };
}

function splitLines(text) {
  if (!text) return [];
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

function compileGlob(pattern) {
  let text = String(pattern ?? '').trim().replace(/\\/g, '/');
  if (!text) throw new FsError('invalid_glob', 'The file pattern is empty.');
  if (text.startsWith('/') || /^[a-zA-Z]:/.test(text)) throw new FsError('invalid_glob', 'The file pattern must be relative to the chat folder.');
  text = text.replace(/^\.\/+/, '');
  if (text.split('/').includes('..')) throw new FsError('invalid_glob', 'The file pattern cannot climb out of the chat folder.');
  const special = new Set(['.', '+', '^', '$', '{', '}', '(', ')', '|', '[', ']', '\\']);
  let re = '^';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '*') {
      if (text[i + 1] === '*') {
        if (text[i + 2] === '/') { re += '(?:.*/)?'; i += 2; } else { re += '.*'; i += 1; }
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else if (special.has(c)) re += `\\${c}`;
    else re += c;
  }
  return new RegExp(`${re}$`);
}

export function createFileTools({ platform = process.platform } = {}) {
  const windows = platform === 'win32';
  const reads = new Map(); // session + canonical path -> last read/write hash

  const knownHash = (session, realPath) => reads.get(stateKey(session, realPath)) ?? null;

  function requireUnchanged(realPath, rel, session) {
    const known = knownHash(session, realPath);
    if (!known) throw new FsError('read_required', `Read "${rel}" before overwriting it.`);
    let current;
    try { current = sha256(readFileSync(realPath)); } catch { throw new FsError('file_not_found', `"${rel}" does not exist.`); }
    if (current !== known) throw new FsError('stale_read', `"${rel}" changed since it was read. Read it again before changing it.`);
  }

  function requireProtectedAllowed(info, context) {
    const protectedName = protectedInstructionPath(info.rel);
    if (protectedName && context?.protectedWriteApproved !== true) {
      throw new FsError('protected_instruction', `"${info.rel}" is a protected instruction file. It can change what the assistant does in future chats and needs the person's approval in Manual mode.`);
    }
  }

  function writeAtomic(ws, realPath, content, rel) {
    const dir = dirname(realPath);
    try { mkdirSync(dir, { recursive: true }); } catch { throw new FsError('write_failed', `The folder for "${rel}" could not be created.`); }
    let realDir;
    try { realDir = realpathSync(dir); } catch { throw new FsError('write_failed', `The folder for "${rel}" could not be opened.`); }
    insideCheck(ws.realRoot, realDir, rel);
    const target = join(realDir, basename(realPath));
    const temp = join(realDir, `.${basename(realPath)}.${randomUUID()}.tmp`);
    try {
      writeFileSync(temp, content, 'utf8');
      replaceFileSync(temp, target);
    } catch (e) {
      try { rmSync(temp, { force: true }); } catch { /* already gone */ }
      throw new FsError('write_failed', `"${rel}" could not be written.`);
    }
    const expected = sha256(Buffer.from(content, 'utf8'));
    let actual;
    try { actual = sha256(readFileSync(target)); } catch { throw new FsError('verify_failed', `"${rel}" was written but could not be read back.`); }
    if (actual !== expected) throw new FsError('verify_failed', `"${rel}" changed while it was being written.`);
    return expected;
  }

  const guard = handler => async (args, context) => {
    try { return await handler(args, context); }
    catch (e) {
      if (e instanceof FsError) return fail(e);
      return { ok: false, error: { code: 'tool_error', message: e?.message ? String(e.message) : 'The file tool failed.' } };
    }
  };

  const read = guard(async (args, context) => {
    const ws = workspaceOf(context);
    const info = resolvePath(ws, args.file_path, { windows });
    const secretReason = secretPathReason(info.rel);
    if (secretReason) throw new FsError('secret_blocked', `"${info.rel}" is a secret file (${secretReason}) and cannot be read by the assistant.`);
    if (!info.existed) throw new FsError('file_not_found', `"${info.rel}" does not exist.`);
    const st = statSync(info.path);
    if (st.isDirectory()) throw new FsError('is_directory', `"${info.rel}" is a folder, not a file.`);
    let buffer;
    try { buffer = readFileSync(info.path); } catch { throw new FsError('read_failed', `"${info.rel}" could not be read.`); }
    if (buffer.includes(0)) throw new FsError('binary_file', `"${info.rel}" looks like a binary file and cannot be shown as text.`);
    reads.set(stateKey(sessionOf(context), info.path), sha256(buffer));

    const lines = splitLines(stripBom(buffer.toString('utf8')));
    const totalLines = lines.length;
    const offset = Math.max(1, Math.trunc(args.offset ?? 1));
    const limit = Math.min(MAX_READ_LINES, Math.max(1, Math.trunc(args.limit ?? DEFAULT_READ_LINES)));
    const out = [];
    let used = 0;
    let clippedLine = false;
    const budget = MAX_READ_CHARS - READ_FOOTER_RESERVE;
    for (let i = offset - 1; i < lines.length && out.length < limit; i++) {
      const formatted = `${i + 1}\t${lines[i]}`;
      const separator = out.length ? 1 : 0;
      const room = budget - used - separator;
      if (formatted.length <= room) {
        out.push(formatted);
        used += separator + formatted.length;
        continue;
      }
      if (!out.length) { out.push(formatted.slice(0, budget)); used = out[0].length; clippedLine = true; }
      break;
    }
    const returnedLines = out.length;
    const consumed = offset - 1 + returnedLines;
    const more = consumed < totalLines;
    const startLine = returnedLines ? offset : null;
    const endLine = returnedLines ? offset + returnedLines - 1 : null;
    let content = out.join('\n');
    if (more) {
      const remaining = totalLines - consumed;
      content += `\n[Showing lines ${startLine}-${endLine} of ${totalLines}. ${remaining} more line${remaining === 1 ? '' : 's'}. Call read with offset=${consumed + 1}.]`;
      if (content.length > MAX_READ_CHARS) content = content.slice(0, MAX_READ_CHARS);
    }
    const nested = context?.projectInstructions === true || context?.tools?.projectInstructions === true
      ? nearestNestedInstruction(ws.realRoot, info.rel)
      : null;
    const projectHint = nested
      ? `This file is in a folder with its own instructions: ${nested}. Read that file before changing files here.`
      : undefined;
    return {
      ok: true, path: info.rel, offset, startLine, endLine, totalLines, returnedLines,
      content,
      ...(more ? { nextOffset: consumed + 1 } : {}),
      ...(clippedLine || more ? { truncated: true } : {}),
      ...(projectHint ? { projectHint, instructionFile: nested } : {}),
    };
  });

  const write = guard(async (args, context) => {
    const ws = workspaceOf(context);
    const info = resolvePath(ws, args.file_path, { windows });
    const secretReason = secretPathReason(info.rel);
    if (secretReason) throw new FsError('secret_blocked', `"${info.rel}" is a secret file (${secretReason}) and cannot be changed by the assistant.`);
    requireProtectedAllowed(info, context);
    const session = sessionOf(context);
    if (info.existed) {
      const st = statSync(info.path);
      if (st.isDirectory()) throw new FsError('is_directory', `"${info.rel}" is a folder, not a file.`);
      requireUnchanged(info.path, info.rel, session);
    }
    const content = String(args.content ?? '');
    let existingRaw = null;
    if (info.existed) {
      try { existingRaw = readFileSync(info.path, 'utf8'); } catch { throw new FsError('read_failed', `"${info.rel}" could not be read.`); }
    }
    const prepared = prepareWriteContent(content, existingRaw);
    const jsonError = strictJsonError(info.rel, existingRaw, prepared.text);
    if (jsonError) throw new FsError('invalid_json', `Refusing to write "${info.rel}": ${jsonError}. The file was not changed.`);
    const writeSyntaxError = jsSyntaxError(info, existingRaw, prepared.text);
    if (writeSyntaxError) {
      throw new FsError('invalid_syntax', `Refusing to write "${info.rel}": the new content has a JavaScript syntax error (${writeSyntaxError}). The file was not changed. Check that every parenthesis, bracket, brace, quote and backtick in the new text is closed. Keep the new content close to the original and change only what the task needs. New text:\n${syntaxTextExcerpt(prepared.text)}`);
    }
    const hash = writeAtomic(ws, info.path, prepared.text, info.rel);
    reads.set(stateKey(session, info.path), hash);
    return { ok: true, path: info.rel, bytes: Buffer.byteLength(prepared.text, 'utf8'), hash };
  });

  const edit = guard(async (args, context) => {
    const ws = workspaceOf(context);
    const info = resolvePath(ws, args.file_path, { windows });
    const secretReason = secretPathReason(info.rel);
    if (secretReason) throw new FsError('secret_blocked', `"${info.rel}" is a secret file (${secretReason}) and cannot be changed by the assistant.`);
    requireProtectedAllowed(info, context);
    const session = sessionOf(context);
    if (!info.existed) throw new FsError('file_not_found', `"${info.rel}" does not exist.`);
    const st = statSync(info.path);
    if (st.isDirectory()) throw new FsError('is_directory', `"${info.rel}" is a folder, not a file.`);
    requireUnchanged(info.path, info.rel, session);
    const oldString = String(args.old_string ?? '');
    const newString = String(args.new_string ?? '');
    if (!oldString) throw new FsError('invalid_arguments', 'The text to replace must not be empty.');
    let rawText;
    try { rawText = readFileSync(info.path, 'utf8'); } catch { throw new FsError('read_failed', `"${info.rel}" could not be read.`); }
    const hasBom = rawText.startsWith(BOM);
    const body = stripBom(rawText);
    let edited;
    try {
      edited = applyPreciseEdit(body, oldString, newString, { replaceAll: args.replace_all === true });
    } catch (e) {
      if (e?.code === 'edit_no_match' || e?.code === 'edit_multiple_matches' || e?.code === 'invalid_arguments') {
        throw new FsError(e.code, `In "${info.rel}": ${String(e.message ?? 'The edit could not be applied.')}`);
      }
      throw e;
    }
    let next = `${hasBom ? BOM : ''}${edited.text}`;
    const jsonError = strictJsonError(info.rel, rawText, next);
    if (jsonError) throw new FsError('invalid_json', `Refusing to write "${info.rel}": ${jsonError}. The file was not changed.`);
    let editSyntaxError = jsSyntaxError(info, rawText, next);
    let repairedClosers = null;
    if (editSyntaxError && context?.local === true) {
      // Local models often drop one closing `)`, `}` or `]` at the end of new_string. Accept only
      // a single completion that makes the whole file pass the same syntax check as the guard.
      const accepted = [];
      for (const candidate of closerRepairCandidates(newString)) {
        let trial;
        try {
          trial = applyPreciseEdit(body, oldString, candidate.text, { replaceAll: args.replace_all === true });
        } catch { continue; }
        const trialNext = `${hasBom ? BOM : ''}${trial.text}`;
        if (strictJsonError(info.rel, rawText, trialNext)) continue;
        if (jsSyntaxError(info, rawText, trialNext)) continue;
        accepted.push({ edited: trial, next: trialNext, added: candidate.added });
      }
      const unique = accepted.filter((item, index) => accepted.findIndex(other => other.next === item.next) === index);
      if (unique.length === 1) {
        edited = unique[0].edited;
        next = unique[0].next;
        repairedClosers = unique[0].added;
        editSyntaxError = null;
      }
    }
    if (editSyntaxError) {
      throw new FsError('invalid_syntax', `Refusing to change "${info.rel}": the new content has a JavaScript syntax error (${editSyntaxError}). The file was not changed. Check that every parenthesis, bracket, brace, quote and backtick in the new text is closed. Keep new_string short and change only the buggy expression so you do not retype the rest. New text:\n${syntaxTextExcerpt(newString)}`);
    }
    const hash = writeAtomic(ws, info.path, next, info.rel);
    reads.set(stateKey(session, info.path), hash);
    return {
      ok: true, path: info.rel, replacements: edited.replacements, bytes: Buffer.byteLength(next, 'utf8'), hash,
      ...(repairedClosers ? { repaired_closers: repairedClosers } : {}),
    };
  });

  const glob = guard(async (args, context) => {
    const ws = workspaceOf(context);
    const regex = compileGlob(args.pattern);
    const info = resolvePath(ws, args.path ?? '.', { allowRoot: true, windows });
    const secretReason = info.rel === '.' ? null : secretPathReason(info.rel);
    if (secretReason) throw new FsError('secret_blocked', `"${info.rel}" is a secret path (${secretReason}) and cannot be searched by the assistant.`);
    if (!info.existed) throw new FsError('path_not_found', `"${info.rel}" does not exist.`);
    if (!statSync(info.path).isDirectory()) throw new FsError('not_a_directory', `"${info.rel}" is not a folder.`);
    const baseRel = info.rel === '.' ? '' : info.rel;
    const matched = walkRepoFiles(ws.realRoot, info.path, { relBase: baseRel }).files.map(file => file.rel).filter(rel => regex.test(rel) && !secretPathReason(rel));
    matched.sort((a, b) => a.localeCompare(b));
    const files = matched.slice(0, GLOB_LIMIT);
    const truncated = matched.length > GLOB_LIMIT;
    return {
      ok: true, pattern: args.pattern, path: baseRel || '.', files, count: files.length, truncated,
      ...(truncated ? { hint: 'More files match than are shown. Narrow the pattern or path (one folder at a time) before reading.' } : {}),
    };
  });

  const grep = guard(async (args, context) => {
    let regex;
    try { regex = new RegExp(args.pattern, args.ignore_case === true ? 'i' : ''); } catch (e) {
      throw new FsError('invalid_pattern', `The search pattern is not valid: ${e?.message ?? e}`);
    }
    const globRegex = args.glob ? compileGlob(args.glob) : null;
    const ws = workspaceOf(context);
    const info = resolvePath(ws, args.path ?? '.', { allowRoot: true, windows });
    const pathSecret = info.rel === '.' ? null : secretPathReason(info.rel);
    if (pathSecret) throw new FsError('secret_blocked', `"${info.rel}" is a secret path (${pathSecret}) and cannot be searched by the assistant.`);
    if (!info.existed) throw new FsError('path_not_found', `"${info.rel}" does not exist.`);
    const st = statSync(info.path);
    const maxResults = Math.min(GREP_LIMIT, Math.max(1, Number.isInteger(args.max_results) ? args.max_results : GREP_LIMIT));
    let files;
    if (st.isDirectory()) {
      const baseRel = info.rel === '.' ? '' : info.rel;
      files = walkRepoFiles(ws.realRoot, info.path, { relBase: baseRel }).files.filter(file => !globRegex || globRegex.test(file.rel)).filter(file => !secretPathReason(file.rel));
      files.sort((a, b) => a.rel.localeCompare(b.rel));
    } else if (st.isFile()) {
      if (globRegex && !globRegex.test(info.rel)) return { ok: true, matches: '', count: 0, truncated: false };
      files = [{ abs: info.path, rel: info.rel }];
    } else {
      throw new FsError('not_a_file', `"${info.rel}" is not a file or folder.`);
    }

    const lines = [];
    let chars = 0;
    let count = 0;
    let truncated = false;
    scan: for (const file of files) {
      let buffer;
      try { buffer = readFileSync(file.abs); } catch { continue; }
      if (buffer.subarray(0, 8000).includes(0)) continue;
      const fileLines = splitLines(buffer.toString('utf8'));
      for (let i = 0; i < fileLines.length; i++) {
        if (!regex.test(fileLines[i])) continue;
        const line = `${file.rel}:${i + 1}: ${fileLines[i]}`;
        const separator = lines.length ? 1 : 0;
        if (lines.length >= maxResults || chars + separator + line.length > GREP_CHARS) {
          if (!lines.length && line.length > GREP_CHARS) {
            lines.push(line.slice(0, GREP_CHARS));
            chars = GREP_CHARS;
            count = 1;
          }
          truncated = true;
          break scan;
        }
        lines.push(line);
        chars += separator + line.length;
        count += 1;
      }
    }
    return {
      ok: true, matches: lines.join('\n'), count, truncated,
      ...(truncated ? { hint: 'More matches exist than are shown. Narrow the search with path or glob, or read the matching file with offset.' } : {}),
    };
  });

  return [
    {
      name: 'read', group: 'files', description: 'Read a text file inside the chat folder. Returns numbered lines with their line range and the next offset when more lines remain.',
      parameters: {
        type: 'object',
        properties: {
          file_path: { type: 'string', minLength: 1, description: 'Path relative to the chat folder.' },
          offset: { type: 'integer', minimum: 1, description: 'First line to return (1-based). Default 1.' },
          limit: { type: 'integer', minimum: 1, maximum: MAX_READ_LINES, description: 'How many lines to return. Default 200, at most 2000.' },
        },
        required: ['file_path'],
      },
      execute: read,
    },
    {
      name: 'write', group: 'files', description: 'Create or replace a text file inside the chat folder. Read an existing file before overwriting it.',
      parameters: {
        type: 'object',
        properties: {
          file_path: { type: 'string', minLength: 1, description: 'Path relative to the chat folder.' },
          content: { type: 'string', description: 'The complete new file content.' },
        },
        required: ['file_path', 'content'],
      },
      execute: write,
    },
    {
      name: 'edit', group: 'files', description: 'Replace text in a file inside the chat folder. Read the file first; the text must match exactly once unless replace_all is true.',
      parameters: {
        type: 'object',
        properties: {
          file_path: { type: 'string', minLength: 1, description: 'Path relative to the chat folder.' },
          old_string: { type: 'string', minLength: 1, description: 'Exact text to replace.' },
          new_string: { type: 'string', description: 'Replacement text.' },
          replace_all: { type: 'boolean', description: 'Replace every match instead of requiring a unique one.' },
        },
        required: ['file_path', 'old_string', 'new_string'],
      },
      execute: edit,
    },
    {
      name: 'glob', group: 'find', description: 'Find files inside the chat folder by a glob pattern such as **/*.js or src/*.ts. Skips .gitignore paths and dependency folders.',
      parameters: {
        type: 'object',
        properties: {
          pattern: { type: 'string', minLength: 1, description: 'Glob pattern relative to the folder.' },
          path: { type: 'string', description: 'Optional subfolder to search in. Default the chat folder.' },
        },
        required: ['pattern'],
      },
      execute: glob,
    },
    {
      name: 'grep', group: 'find', description: 'Search text files inside the chat folder with a regular expression. Returns path:line: text and skips .gitignore paths.',
      parameters: {
        type: 'object',
        properties: {
          pattern: { type: 'string', minLength: 1, description: 'JavaScript regular expression to search for.' },
          path: { type: 'string', description: 'Optional file or subfolder to search. Default the chat folder.' },
          glob: { type: 'string', description: 'Optional glob filter for file paths.' },
          ignore_case: { type: 'boolean', description: 'Ignore letter case when matching.' },
          max_results: { type: 'integer', minimum: 1, maximum: GREP_LIMIT, description: 'Maximum matches to return. Default 200.' },
        },
        required: ['pattern'],
      },
      execute: grep,
    },
  ];
}
