/**
 * Which files a shell command is about to remove or overwrite.
 *
 * The approval gate snapshots these paths before the shell runs. The parser is deliberately small: it understands the
 * common remove, move, clean and in-place write commands on PowerShell and POSIX shells, and when a target cannot be
 * resolved (a variable or a pipeline) it returns the working folder so the whole workspace gets a restore point. It is
 * a safety net, not a sandbox: a program that deletes or writes files from its own code is not recognized.
 */
import { statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, isAbsolute, join, resolve } from 'node:path';

const DELETE = new Set(['rm', 'remove-item', 'ri', 'del', 'erase', 'unlink', 'srm', 'shred', 'trash', 'trash-put', 'rmdir', 'rd']);
const MOVE = new Set(['mv', 'move', 'move-item', 'mi']);
const COPY = new Set(['cp', 'copy', 'copy-item', 'install', 'rsync']);
const TEE = new Set(['tee', 'tee-object', 'sponge']);
const TRUNCATE = new Set(['truncate']);
/** PowerShell commands that replace or append to a file's contents. */
const PS_WRITE = new Map([
  ['set-content', new Set(['-path', '-literalpath'])],
  ['add-content', new Set(['-path', '-literalpath'])],
  ['clear-content', new Set(['-path', '-literalpath'])],
  ['set-item', new Set(['-path', '-literalpath'])],
  ['out-file', new Set(['-path', '-literalpath', '-filepath'])],
  ['tee-object', new Set(['-filepath'])],
  ['export-csv', new Set(['-path', '-literalpath'])],
  ['export-clixml', new Set(['-path', '-literalpath'])],
]);
const GIT_DELETE = new Set(['rm']);
const GIT_MOVE = new Set(['mv']);
/**
 * A wrapper runs the command after it. Some only take options, some also take a value (`sudo -u alice rm`), and a shell
 * wrapper takes the command text after `-c`. Missing one would leave a deletion without a restore point.
 */
const WRAPPERS = new Set(['sh', 'bash', 'zsh', 'dash', 'powershell', 'pwsh', 'cmd', 'sudo', 'doas', 'env', 'command', 'builtin', 'exec', 'nohup', 'nice', 'time']);
const WRAPPER_VALUE = new Set(['-u', '--user', '-g', '--group', '-p', '--prompt', '-C', '--close-from', '-T', '--command-timeout', '-r', '--role', '-t', '--type', '-U', '--other-user', '-D', '--chdir', '-s', '--signal', '-a', '--argv0', '-o', '--output', '--adjustment']);
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;

/** Split on the shell's command separators, but not inside quotes. */
function segments(text) {
  const out = [];
  let current = '', quote = null;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quote) {
      if (c === quote) { current += c; quote = null; continue; }
      if (c === '\\' && quote === '"' && i + 1 < text.length && /["\\$`\n]/.test(text[i + 1])) { current += text[++i]; continue; }
      current += c;
      continue;
    }
    if (c === '"' || c === "'") { quote = c; current += c; continue; }
    if (c === '\\' && /[;&|]/.test(text[i + 1] ?? '')) { current += text[++i]; continue; }
    // `>|` is one redirection, not a pipe: keep it in this segment so its target is read.
    if (c === '|' && text[i - 1] === '>') { current += c; continue; }
    if (c === ';' || c === '\n' || c === '|' || c === '&') {
      if (c === '|' && text[i + 1] === '|') i += 1;
      if (c === '&' && text[i + 1] === '&') i += 1;
      out.push(current);
      current = '';
      continue;
    }
    current += c;
  }
  out.push(current);
  return out;
}

/** Words of one segment, with quotes removed. In detail mode each word says whether a quote made it literal. */
function words(segment, detail = false) {
  const out = [];
  let current = '', quote = null, started = false, quoted = false, endQuoted = false;
  const push = () => {
    out.push(detail ? { value: current, quoted, endQuoted } : current);
    current = '';
    started = false;
    quoted = false;
    endQuoted = false;
  };
  for (let i = 0; i < segment.length; i += 1) {
    const c = segment[i];
    if (quote) {
      if (c === quote) quote = null;
      else if (c === '\\' && quote === '"' && i + 1 < segment.length && /["\\$`\n]/.test(segment[i + 1])) { current += segment[++i]; endQuoted = true; }
      else { current += c; endQuoted = true; }
      started = true;
      continue;
    }
    if (c === '"' || c === "'") { quote = c; started = true; quoted = true; continue; }
    if (/\s/.test(c)) {
      if (started) push();
      continue;
    }
    current += c;
    started = true;
    endQuoted = false;
  }
  if (started) push();
  return out;
}

const commandName = value => String(value ?? '').replace(/\\/g, '/').split('/').at(-1)?.toLowerCase() ?? '';
const hasVariable = value => /[$%`]/.test(String(value ?? ''));
const isOption = value => /^-{1,2}/.test(value) || /^\/[a-z]$/i.test(value);

function absolute(value, cwd) {
  let text = String(value ?? '').trim();
  if (!text) return null;
  if (text === '~') return homedir();
  if (/^~[\\/]/.test(text)) text = resolve(homedir(), text.slice(2));
  return isAbsolute(text) ? resolve(text) : resolve(cwd, text);
}

/** True when a path is an existing folder, read from `cwd`. A move into that folder writes one file inside it. */
function isFolder(value, cwd) {
  const path = absolute(value, cwd);
  if (!path) return false;
  try { return statSync(path).isDirectory(); } catch { return false; }
}

/** The folder before the first wildcard, so a pattern can be snapshotted whole. */
function patternBase(value, cwd) {
  const text = String(value);
  const at = text.search(/[*?[]/);
  if (at < 0) return absolute(text, cwd);
  const prefix = text.slice(0, at).replace(/[\\/][^\\/]*$/, '');
  return absolute(prefix || '.', cwd);
}

/** The text with quoted and escaped characters blanked, so an operator inside a string is not read as one. */
function maskForRedirects(text) {
  let out = '', quote = null;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quote) {
      out += ' ';
      if (c === quote) { quote = null; continue; }
      // Keep one space per input character, so an operator's index still matches the raw text.
      if (c === '\\' && quote === '"' && i + 1 < text.length && /["\\$`\n]/.test(text[i + 1])) { out += ' '; i += 1; }
      continue;
    }
    if (c === '"' || c === "'") { quote = c; out += ' '; continue; }
    if (c === '\\' && i + 1 < text.length) { out += '  '; i += 1; continue; }
    out += c;
  }
  return out;
}

/** One word at a position, with quotes removed; used for a redirect target that may hold spaces. */
function readForwardWord(text, start) {
  let out = '', quote = null;
  for (let i = start; i < text.length; i += 1) {
    const c = text[i];
    if (quote) {
      if (c === quote) { quote = null; continue; }
      if (c === '\\' && quote === '"' && i + 1 < text.length && /["\\$`\n]/.test(text[i + 1])) { out += text[++i]; continue; }
      out += c;
      continue;
    }
    if (c === '"' || c === "'") { quote = c; continue; }
    if (/\s/.test(c) || /[;&|<>()]/.test(c)) break;
    // A Windows path keeps its backslashes; only an escaped separator is text, not syntax.
    if (c === '\\' && /[;&|<>()\s]/.test(text[i + 1] ?? '')) { out += text[++i]; continue; }
    out += c;
  }
  return out;
}

/** Files that output redirection writes in one segment: `>`, `>>`, `>|`, `2>`, `&>` and `&>>`. */
function redirectTargets(segment) {
  const masked = maskForRedirects(segment);
  const out = [];
  for (let i = 0; i < masked.length; i += 1) {
    if (masked[i] !== '>') continue;
    let at = i + 1;
    if (masked[at] === '>' || masked[at] === '|') at += 1;
    while (/\s/.test(segment[at] ?? '')) at += 1;
    // `2>&1`, `>&2` and `>&-` copy or close a descriptor; they name no file.
    if (segment[at] === '&' || segment[at] === '-' || at >= segment.length) { i = at; continue; }
    const target = readForwardWord(segment, at);
    if (target) out.push(target);
    i = Math.max(i, at);
  }
  return out;
}

/** Remove only closing brackets left unmatched inside a token, so `report (final))` loses the group bracket but keeps the file name one. */
function trimGroupClose(token) {
  const trailing = /[)}]+$/.exec(token)?.[0] ?? '';
  if (!trailing) return token;
  const opens = (token.match(/[({]/g) ?? []).length;
  const closes = (token.match(/[)}]/g) ?? []).length;
  const remove = Math.min(trailing.length, Math.max(0, closes - opens));
  return remove ? token.slice(0, -remove) : token;
}

/** Remove redirect operators and their targets, so they are not read as command arguments. The quote flag travels with each token: a quoted file name may end in a bracket that is part of its name. */
function stripRedirects(parsed) {
  const tokens = [], quoted = [], endQuoted = [];
  for (let i = 0; i < parsed.length; i += 1) {
    const word = parsed[i];
    const token = word.value;
    if (word.quoted || !/^\d*[<>]/.test(token)) { tokens.push(token); quoted.push(word.quoted); endQuoted.push(word.endQuoted); continue; }
    const operator = token.replace(/^\d*/, '');
    if (!/^[<>|]+$/.test(operator)) continue; // `>file` or `2>&1`: no separate target
    if (parsed[i + 1] && (parsed[i + 1].quoted || !/^\d*[<>]/.test(parsed[i + 1].value))) i += 1;
  }
  return { tokens, quoted, endQuoted };
}

/** The operands of a command, with options (and their values) set aside. */
function operandsAfter(tokens, valueOptions = new Set()) {
  const out = [];
  for (let i = 1; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token === '--') { out.push(...tokens.slice(i + 1)); break; }
    if (!isOption(token)) { out.push(token); continue; }
    const name = token.includes('=') ? token.slice(0, token.indexOf('=')) : token;
    if (!token.includes('=') && valueOptions.has(name)) i += 1;
  }
  return out;
}

/** The folder or file a copy/move writes last, including `-t DIR`. */
function copyDestination(tokens, valueOptions = new Set()) {
  let targetDir = null;
  const operands = [];
  for (let i = 1; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token === '--') { operands.push(...tokens.slice(i + 1)); break; }
    if (!isOption(token)) { operands.push(token); continue; }
    if (token === '-t' || token === '--target-directory') { targetDir = tokens[++i] ?? null; continue; }
    if (token.startsWith('--target-directory=')) { targetDir = token.slice(token.indexOf('=') + 1); continue; }
    const name = token.includes('=') ? token.slice(0, token.indexOf('=')) : token;
    if (!token.includes('=') && valueOptions.has(name)) i += 1;
  }
  if (targetDir) return [targetDir];
  return operands.length > 1 ? [operands.at(-1)] : [];
}

/** True when the command at this token edits files in place, as `xargs sed -i` and `find -exec perl -pi` do. */
function inPlaceWriterAt(tokens, start) {
  const name = commandName(tokens[start] ?? '');
  if (name !== 'sed' && name !== 'gsed' && name !== 'perl' && name !== 'ruby') return false;
  const flag = name === 'sed' || name === 'gsed' ? /^-[A-Za-z]*i[A-Za-z]*(?:\..*)?$/ : /^-[a-z]*i[a-z]*(?:\..*)?$/;
  return tokens.slice(start + 1).some(token => token === '--in-place' || token.startsWith('--in-place=') || flag.test(token));
}

/** The files a stream editor rewrites in place. Its script is not a file. */
function sedFiles(tokens) {
  let inPlace = false, expressionSeen = false;
  const files = [];
  for (let i = 1; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token === '--') {
      const rest = tokens.slice(i + 1);
      if (!expressionSeen && rest.length) rest.shift(); // the script still comes first
      files.push(...rest);
      break;
    }
    if (isOption(token)) {
      if (token.startsWith('--in-place') || /^-[A-Za-z]*i[A-Za-z]*(?:\..*)?$/.test(token)) inPlace = true;
      // BSD sed spells the empty backup suffix as its own argument: `sed -i '' ...`.
      if ((token === '-i' || token === '--in-place') && tokens[i + 1] === '') i += 1;
      if (token === '-e' || token === '--expression' || token === '-f' || token === '--file') { expressionSeen = true; i += 1; }
      continue;
    }
    if (!expressionSeen) { expressionSeen = true; continue; }
    if (token !== '-') files.push(token);
  }
  return inPlace ? files : [];
}

/** The files perl or ruby rewrites in place. Its script is not a file. */
function scriptInPlaceFiles(tokens) {
  let inPlace = false, scriptSeen = false;
  const files = [];
  for (let i = 1; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token === '--') {
      const rest = tokens.slice(i + 1);
      if (!scriptSeen && rest.length) rest.shift(); // the script still comes first
      files.push(...rest);
      break;
    }
    if (isOption(token)) {
      if (token.startsWith('--in-place') || /^-[a-z]*i[a-z]*(?:\..*)?$/.test(token)) inPlace = true;
      if (/^-(?:[a-z]*e|[a-z]*E)$/.test(token)) { scriptSeen = true; i += 1; }
      continue;
    }
    if (!scriptSeen) { scriptSeen = true; continue; }
    if (token !== '-') files.push(token);
  }
  return inPlace ? files : [];
}

/** Path parameters and the first positional operand of a PowerShell write command. */
function powershellWriteFiles(tokens, pathOptions, firstPositional = true) {
  const paths = [], operands = [];
  const valueOptions = new Set(['-value', '-encoding', '-delimiter', '-width', '-inputobject', '-stream', '-filter', '-include', '-exclude', '-credential', '-certificate', '-depth', '-quote', '-use', '-displayname']);
  for (let i = 1; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (!isOption(token)) { operands.push(token); continue; }
    const at = token.search(/[:=]/);
    const name = (at > 0 ? token.slice(0, at) : token).toLowerCase();
    if (pathOptions.has(name)) {
      if (at > 0) paths.push(token.slice(at + 1));
      else if (tokens[i + 1]) paths.push(tokens[++i]);
      continue;
    }
    if ((at < 0 || at === token.length - 1) && valueOptions.has(name)) i += 1;
  }
  if (!paths.length && firstPositional && operands.length) paths.push(operands[0]);
  return paths;
}

/** The source paths of a PowerShell move command, in either parameter order. */
function powershellSource(tokens) {
  const paths = [], operands = [];
  const valueOptions = new Set(['-destination', '-filter', '-include', '-exclude', '-credential', '-fromsession']);
  for (let i = 1; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (!isOption(token)) { operands.push(token); continue; }
    const at = token.search(/[:=]/);
    const name = (at > 0 ? token.slice(0, at) : token).toLowerCase();
    if (name === '-path' || name === '-literalpath') {
      if (at > 0) paths.push(token.slice(at + 1));
      else if (tokens[i + 1]) paths.push(tokens[++i]);
      continue;
    }
    if ((at < 0 || at === token.length - 1) && valueOptions.has(name)) i += 1;
  }
  if (paths.length) return paths;
  return operands.length ? [operands[0]] : [];
}

/** The destination of a PowerShell copy or move command. */
function powershellDestination(tokens) {
  let destination = null;
  const operands = [];
  for (let i = 1; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (!isOption(token)) { operands.push(token); continue; }
    const at = token.search(/[:=]/);
    const name = (at > 0 ? token.slice(0, at) : token).toLowerCase();
    if (name === '-destination') {
      destination = at > 0 ? token.slice(at + 1) : tokens[++i] ?? null;
      continue;
    }
    if ((at < 0 || at === token.length - 1) && new Set(['-path', '-literalpath', '-filter', '-include', '-exclude', '-credential', '-fromsession']).has(name)) i += 1;
  }
  return destination ?? (operands.length > 1 ? operands.at(-1) : null);
}

function targetsFor(tokens, kind) {
  const found = [];
  let afterDoubleDash = false, targetDirectory = false;
  for (let i = 1; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token === '--') { afterDoubleDash = true; continue; }
    if (!afterDoubleDash && isOption(token)) {
      // `mv -t DIR a b` moves both files into DIR: all operands are sources, not a destination.
      if (token === '-t' || token === '--target-directory') { targetDirectory = true; i += 1; continue; }
      if (token.startsWith('--target-directory=')) { targetDirectory = true; continue; }
      // A PowerShell path parameter takes the next word as its value.
      if (/^-(?:path|literalpath)$/i.test(token) && tokens[i + 1] && !isOption(tokens[i + 1])) found.push(tokens[++i]);
      continue;
    }
    if (/^\d*[<>]/.test(token)) continue;
    found.push(token);
  }
  if (kind === 'move' && !targetDirectory) found.pop(); // the last operand is the destination
  return found;
}

/**
 * The absolute paths a command may remove or overwrite, including their children when a path is a folder.
 * @param {string} command
 * @param {string} cwd
 * @returns {string[]}
 */
export function shellDeleteTargets(command, cwd = process.cwd()) {
  const text = String(command ?? '');
  if (!text.trim()) return [];
  let base = resolve(cwd);
  const found = new Set();
  const add = (value, from = base) => {
    if (hasVariable(value)) { found.add(from); return; }
    const path = absolute(value, from);
    if (path) found.add(path);
  };
  /** Add a move's source and every file it writes: the destination itself, and the exact file a destination folder receives. */
  const addMove = (moveTokens, from, powershell = false) => {
    const sources = powershell ? powershellSource(moveTokens) : targetsFor(moveTokens, 'move');
    for (const source of sources) add(source, from);
    const destination = powershell ? powershellDestination(moveTokens) : copyDestination(moveTokens);
    for (const target of [].concat(destination ?? [])) {
      add(target, from);
      if (!isFolder(target, from)) continue;
      for (const source of sources) {
        if (hasVariable(source) || /[*?[]/.test(source)) continue;
        const name = basename(source);
        if (!name || name === '.' || name === '..') continue;
        add(join(target, name), from);
      }
    }
  };
  for (const segment of segments(text)) {
    const parsed = words(segment, true);
    if (!parsed.length) continue;
    // A later command in this segment, or the command itself, can write through a redirect.
    for (const target of redirectTargets(segment)) add(target);
    let { tokens, quoted, endQuoted } = stripRedirects(parsed);
    if (!tokens.length) continue;
    // A command can start with a call operator (`& rm`), a subshell bracket (`(rm a)`), a loop word (`do rm a`) or
    // an environment assignment (`FOO=1 rm a`). Strip those so the real command is the first word.
    while (tokens.length && /^(?:&|do|then|else|\{)$/i.test(tokens[0])) { tokens.shift(); quoted.shift(); endQuoted.shift(); }
    while (tokens.length && ASSIGNMENT.test(tokens[0])) { tokens.shift(); quoted.shift(); endQuoted.shift(); }
    if (tokens.length && !quoted[0]) tokens[0] = tokens[0].replace(/^[({]+/, '');
    // A closing bracket belongs to the command group only when the name's last character is not quoted;
    // `"report (final)"` keeps it, while `(rm note.txt)` loses the bracket that closes the group.
    if (tokens.length && !endQuoted[tokens.length - 1]) tokens[tokens.length - 1] = trimGroupClose(tokens[tokens.length - 1]);
    if (!tokens.length || !tokens[0]) continue;
    const commandNameValue = commandName(tokens[0]);
    if (commandNameValue === 'cd' || commandNameValue === 'set-location') {
      const next = tokens.find((token, index) => index > 0 && !isOption(token));
      if (next && !hasVariable(next)) base = absolute(next, base) ?? base;
      continue;
    }
    if (WRAPPERS.has(commandNameValue)) {
      // `command -v NAME` only prints a path; it runs nothing.
      if (commandNameValue === 'command' && tokens.slice(1).some(token => /^-[vV]$/.test(token))) continue;
      let at = 1;
      while (at < tokens.length) {
        const token = tokens[at];
        if (token === '--' || token === '/c' || /^-(?:c|command)$|^-[a-z]*c[a-z]*$/i.test(token)) { at += 1; break; }
        if (!isOption(token)) break;
        const takesValue = WRAPPER_VALUE.has(token) || (commandNameValue === 'nice' && token === '-n');
        at += takesValue && at + 1 < tokens.length ? 2 : 1;
      }
      if (at < tokens.length) for (const target of shellDeleteTargets(tokens.slice(at).join(' '), base)) found.add(target);
      continue;
    }
    if (commandNameValue === 'git') {
      // `git -C repo clean -fd` and `git -C repo rm a` act in another folder. Keep that folder only for the git command:
      // the shell's own working folder does not change, so the commands after it still resolve from `base`.
      let gitBase = base;
      let at = 1;
      while (at < tokens.length && isOption(tokens[at])) {
        const option = tokens[at];
        if (option === '-C' && tokens[at + 1]) gitBase = absolute(tokens[at + 1], gitBase) ?? gitBase;
        at += (option === '-C' || option === '-c') && tokens[at + 1] ? 2 : 1;
      }
      const sub = String(tokens[at] ?? '').toLowerCase();
      if (sub === 'clean' && tokens.slice(at + 1).some(token => /^-.*f/.test(token) || token === '--force')) found.add(gitBase);
      if (GIT_DELETE.has(sub)) for (const target of targetsFor(tokens.slice(at), 'delete')) add(target, gitBase);
      if (GIT_MOVE.has(sub)) addMove(tokens.slice(at), gitBase);
      continue;
    }
    if (commandNameValue === 'find') {
      const deleteAt = tokens.findIndex((token, index) => token === '-delete'
        || (token === '-exec' && (/^(?:\S*[\\/])?rm(?:\.[a-z]+)?$/i.test(tokens[index + 1] ?? '') || inPlaceWriterAt(tokens, index + 1))));
      if (deleteAt < 0) continue;
      const roots = [];
      for (let i = 1; i < deleteAt; i += 1) {
        if (isOption(tokens[i]) || /^[()!]/.test(tokens[i])) break;
        roots.push(tokens[i]);
      }
      if (!roots.length) found.add(base);
      else for (const root of roots) add(root);
      continue;
    }
    if (commandNameValue === 'xargs') {
      const writes = tokens.some((token, index) => index > 0 && inPlaceWriterAt(tokens, index));
      if (writes || tokens.some(token => DELETE.has(commandName(token)))) { found.add(base); continue; }
    }
    if (DELETE.has(commandNameValue)) {
      const targets = targetsFor(tokens, 'delete');
      if (!targets.length && (commandNameValue === 'rm' || commandNameValue === 'remove-item')) found.add(base);
      else for (const target of targets) add(target);
      continue;
    }
    if (MOVE.has(commandNameValue)) {
      const powershell = commandNameValue === 'move-item' || commandNameValue === 'mi'
        || tokens.some(token => /^-(?:destination|path|literalpath)(?::|$)/i.test(token));
      addMove(tokens, base, powershell);
      continue;
    }
    if (COPY.has(commandNameValue)) {
      const destination = commandNameValue === 'copy-item' ? powershellDestination(tokens) : copyDestination(tokens, new Set(['-m', '--mode', '-o', '--owner', '-g', '--group', '-S', '--suffix']));
      if (destination) add(destination);
      continue;
    }
    if (commandNameValue === 'sed' || commandNameValue === 'gsed') {
      for (const target of sedFiles(tokens)) add(target);
      continue;
    }
    if (commandNameValue === 'perl' || commandNameValue === 'ruby') {
      for (const target of scriptInPlaceFiles(tokens)) add(target);
      continue;
    }
    if (TEE.has(commandNameValue)) {
      const targets = commandNameValue === 'tee-object' ? powershellWriteFiles(tokens, new Set(['-filepath'])) : operandsAfter(tokens);
      for (const target of targets) add(target);
      continue;
    }
    if (TRUNCATE.has(commandNameValue)) {
      for (const target of operandsAfter(tokens, new Set(['-s', '--size', '-r', '--reference']))) add(target);
      continue;
    }
    if (commandNameValue === 'dd') {
      for (let i = 1; i < tokens.length; i += 1) {
        const target = /^of=(.*)$/i.exec(tokens[i])?.[1] ?? (tokens[i] === 'of' ? tokens[i + 1] : null);
        if (target) add(target);
      }
      continue;
    }
    if (PS_WRITE.has(commandNameValue)) {
      for (const target of powershellWriteFiles(tokens, PS_WRITE.get(commandNameValue))) add(target);
      continue;
    }
    if (commandNameValue === 'gio' && String(tokens[1] ?? '').toLowerCase() === 'trash') {
      const targets = targetsFor(tokens.slice(1), 'delete');
      if (!targets.length) found.add(base);
      else for (const target of targets) add(target);
    }
  }
  return [...found].map(path => /[*?[]/.test(path) ? patternBase(path, base) : path);
}
