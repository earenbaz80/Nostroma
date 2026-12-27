/**
 * Translate the common read-only PowerShell cmdlets into Linux shell commands for the kernel sandbox.
 *
 * On Windows the shell tool is PowerShell, but read-only look commands run inside bubblewrap in
 * WSL2, where only bash and the Linux commands exist. This module rewrites a small set of common
 * cmdlets and aliases that gate-policy's isReadOnlyShell allows (Get-ChildItem, Get-Content,
 * Select-String, Select-Object, Get-Location and their PowerShell aliases) into their Linux
 * equivalents. Commands that are already POSIX keep their original text (so globs still expand).
 * Any other PowerShell cmdlet or an untranslated parameter returns a clear reason instead of
 * letting bash fail with exit 127 (command not found). Paths stay inside the mirror: an absolute
 * workspace path is rewritten to its relative path under /workspace.
 */
import { resolve } from 'node:path';

const COMMON_VALUE = new Set(['erroraction', 'ea', 'warningaction', 'wa', 'informationaction', 'ia']);
const COMMON_FLAG = new Set(['verbose', 'vb']);
const COMMON_NAMES = new Set([...COMMON_VALUE, ...COMMON_FLAG]);

const LS_PS = ['path', 'literalpath', 'filter', 'include', 'exclude', 'recurse', 'depth', 'name', 'force', 'file', 'directory', 'hidden', 'readonly', 'system', 'attributes'];
const CAT_PS = ['path', 'literalpath', 'totalcount', 'tail', 'head', 'raw', 'encoding', 'readcount', 'force', 'filter', 'include', 'exclude', 'delimiter', 'stream', 'asbytestream'];

const AMBIGUOUS = new Set(['ls', 'dir', 'cat', 'type', 'pwd']);
const AMBIGUOUS_PARAMS = new Map([
  ['ls', new Set([...LS_PS, ...COMMON_NAMES])],
  ['dir', new Set([...LS_PS, ...COMMON_NAMES])],
  ['cat', new Set([...CAT_PS, ...COMMON_NAMES])],
  ['type', new Set([...CAT_PS, ...COMMON_NAMES])],
  ['pwd', new Set(['psprovider', 'psdrive', 'stack', 'stackname', ...COMMON_NAMES])],
]);

const PATHLESS_HINT = 'Use a Linux command instead (ls, cat, grep, find, head, tail, sort, uniq, wc, date, sha256sum, ps, command -v). Nothing ran.';

class TranslateError extends Error {}

function fail(ctx, detail) {
  throw new TranslateError(`This read-only PowerShell command cannot run in the Linux kernel sandbox: ${detail} ${PATHLESS_HINT}`);
}

const shQuote = value => `'${String(value).replace(/'/g, `'\\''`)}'`;

function parseSegments(command) {
  const segments = [];
  let tokens = [];
  let value = '';
  let has = false;
  let quoted = false;
  let quote = null;
  let start = 0;
  const pushToken = () => {
    if (has || value) tokens.push({ text: value, quoted });
    value = '';
    has = false;
    quoted = false;
  };
  const pushSegment = end => {
    pushToken();
    segments.push({ tokens, raw: command.slice(start, end).trim() });
    tokens = [];
  };
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i];
    if (quote) {
      if (ch === quote) {
        if (command[i + 1] === quote) { value += quote; i += 1; continue; }
        quote = null;
        quoted = true;
        continue;
      }
      value += ch;
      continue;
    }
    if (ch === "'" || ch === '"') { quote = ch; has = true; quoted = true; continue; }
    if (ch === '|') {
      pushSegment(i);
      start = i + 1;
      continue;
    }
    if (/\s/.test(ch)) { pushToken(); continue; }
    value += ch;
    has = true;
  }
  if (quote) return null;
  pushSegment(command.length);
  if (segments.some(segment => segment.tokens.length === 0)) return null;
  return segments;
}

function psOption(token) {
  if (token.quoted) return null;
  const match = /^-([A-Za-z][A-Za-z0-9]*)(?::([\s\S]*))?$/.exec(token.text);
  if (!match) return null;
  return { name: match[1].toLowerCase(), raw: match[1], inline: match[2] === undefined ? null : match[2] };
}

function nextValue(opt, args, index, ctx, display) {
  if (opt.inline !== null) return { value: opt.inline, next: index };
  const next = args[index + 1];
  if (!next || (!next.quoted && next.text.startsWith('-'))) {
    fail(ctx, `${display} needs a value for -${opt.raw}.`);
  }
  return { value: next.text, next: index + 1 };
}

function integerValue(opt, args, index, ctx, display) {
  const { value, next } = nextValue(opt, args, index, ctx, display);
  if (!/^\d+$/.test(value)) fail(ctx, `${display} needs a whole number for -${opt.raw}.`);
  return { value: Number(value), next };
}

function commonSkip(opt, args, index) {
  if (COMMON_FLAG.has(opt.name)) return index;
  if (COMMON_VALUE.has(opt.name)) {
    if (opt.inline !== null) return index;
    const next = args[index + 1];
    if (next && (next.quoted || !next.text.startsWith('-'))) return index + 1;
    return index;
  }
  return null;
}

function makeContext({ platform, workspace }) {
  const root = workspace ? resolve(workspace).replace(/\\/g, '/').replace(/\/+$/, '') : null;
  const rootKey = root && platform === 'win32' ? root.toLowerCase() : root;
  return {
    platform,
    path(text) {
      let value = String(text).replace(/\\/g, '/');
      if (rootKey) {
        if (/^[A-Za-z]:\//.test(value) && platform === 'win32') {
          const key = value.toLowerCase();
          if (key === rootKey) return '.';
          if (key.startsWith(`${rootKey}/`)) return value.slice(root.length + 1);
          return value;
        }
        if (value.startsWith('/')) {
          if (value === root) return '.';
          if (value.startsWith(`${root}/`)) return value.slice(root.length + 1);
        }
      }
      if (value.startsWith('./')) value = value.slice(2) || '.';
      return value;
    },
  };
}

const SIMPLE_PROPERTY = /^[A-Za-z_][A-Za-z0-9_]*(?:,[A-Za-z_][A-Za-z0-9_]*)*$/;

function translateChildItem(args, ctx, display, passthrough) {
  const lsFlags = [];
  const paths = [];
  let recurse = false;
  let force = false;
  let nameOnly = false;
  for (let i = 0; i < args.length; i += 1) {
    const token = args[i];
    const opt = psOption(token);
    if (opt) {
      const common = commonSkip(opt, args, i);
      if (common !== null) { i = common; continue; }
      if (opt.name === 'path' || opt.name === 'literalpath') {
        const { value, next } = nextValue(opt, args, i, ctx, display);
        paths.push(ctx.path(value));
        i = next;
        continue;
      }
      if (opt.name === 'recurse') { recurse = true; continue; }
      if (opt.name === 'force') { force = true; continue; }
      if (opt.name === 'name') { nameOnly = true; continue; }
      if (['filter', 'include', 'exclude', 'depth', 'file', 'directory', 'hidden', 'readonly', 'system', 'attributes'].includes(opt.name)) {
        fail(ctx, `${display} does not support -${opt.raw} here.`);
      }
      if (passthrough && /^-[A-Za-z0-9]+$/.test(token.text)) { lsFlags.push(token.text); continue; }
      fail(ctx, `${display} does not support -${opt.raw} here.`);
    }
    paths.push(ctx.path(token.text));
  }
  if (nameOnly && recurse) fail(ctx, `${display} cannot combine -Name with -Recurse here.`);
  if (recurse) lsFlags.push('-R');
  if (force) lsFlags.push('-A');
  if (nameOnly) lsFlags.push('-1');
  const targets = paths.length ? ['--', ...paths.map(shQuote)] : [];
  return ['ls', ...lsFlags, ...targets].join(' ');
}

function translateContent(args, ctx, display, passthrough) {
  const catFlags = [];
  const paths = [];
  let head = null;
  let tail = null;
  let raw = false;
  for (let i = 0; i < args.length; i += 1) {
    const token = args[i];
    const opt = psOption(token);
    if (opt) {
      const common = commonSkip(opt, args, i);
      if (common !== null) { i = common; continue; }
      if (opt.name === 'path' || opt.name === 'literalpath') {
        const { value, next } = nextValue(opt, args, i, ctx, display);
        paths.push(ctx.path(value));
        i = next;
        continue;
      }
      if (opt.name === 'totalcount' || opt.name === 'head') {
        const { value, next } = integerValue(opt, args, i, ctx, display);
        head = value;
        i = next;
        continue;
      }
      if (opt.name === 'tail') {
        const { value, next } = integerValue(opt, args, i, ctx, display);
        tail = value;
        i = next;
        continue;
      }
      if (opt.name === 'raw') { raw = true; continue; }
      if (opt.name === 'encoding') {
        const { value, next } = nextValue(opt, args, i, ctx, display);
        if (!['utf8', 'utf-8', 'ascii'].includes(value.toLowerCase())) {
          fail(ctx, `${display} only reads UTF-8 content here; -Encoding ${value} is not available.`);
        }
        i = next;
        continue;
      }
      if (['readcount', 'force', 'filter', 'include', 'exclude', 'delimiter', 'stream', 'asbytestream'].includes(opt.name)) {
        fail(ctx, `${display} does not support -${opt.raw} here.`);
      }
      if (passthrough && /^-[A-Za-z0-9]+$/.test(token.text)) { catFlags.push(token.text); continue; }
      fail(ctx, `${display} does not support -${opt.raw} here.`);
    }
    paths.push(ctx.path(token.text));
  }
  if (head !== null && tail !== null) fail(ctx, `${display} cannot combine -TotalCount/-Head with -Tail here.`);
  if (raw && (head !== null || tail !== null)) fail(ctx, `${display} cannot combine -Raw with -TotalCount, -Head or -Tail here.`);
  const base = ['cat', ...catFlags, ...(paths.length ? ['--', ...paths.map(shQuote)] : [])].join(' ');
  if (head !== null) return `${base} | head -n ${head}`;
  if (tail !== null) return `${base} | tail -n ${tail}`;
  return base;
}

function translateSelectString(args, ctx, display) {
  let pattern = null;
  const paths = [];
  const positionals = [];
  let simpleMatch = false;
  let caseSensitive = false;
  let notMatch = false;
  let quiet = false;
  let list = false;
  for (let i = 0; i < args.length; i += 1) {
    const token = args[i];
    const opt = psOption(token);
    if (opt) {
      const common = commonSkip(opt, args, i);
      if (common !== null) { i = common; continue; }
      if (opt.name === 'pattern') {
        const { value, next } = nextValue(opt, args, i, ctx, display);
        pattern = value;
        i = next;
        continue;
      }
      if (opt.name === 'path' || opt.name === 'literalpath') {
        const { value, next } = nextValue(opt, args, i, ctx, display);
        paths.push(ctx.path(value));
        i = next;
        continue;
      }
      if (opt.name === 'simplematch') { simpleMatch = true; continue; }
      if (opt.name === 'casesensitive') { caseSensitive = true; continue; }
      if (opt.name === 'notmatch') { notMatch = true; continue; }
      if (opt.name === 'quiet') { quiet = true; continue; }
      if (opt.name === 'list') { list = true; continue; }
      if (opt.name === 'noemphasis') continue;
      if (opt.name === 'encoding') {
        const { value, next } = nextValue(opt, args, i, ctx, display);
        if (!['utf8', 'utf-8', 'ascii'].includes(value.toLowerCase())) {
          fail(ctx, `${display} only searches UTF-8 content here; -Encoding ${value} is not available.`);
        }
        i = next;
        continue;
      }
      if (['context', 'allmatches', 'include', 'exclude', 'raw', 'inputobject', 'culture'].includes(opt.name)) {
        fail(ctx, `${display} does not support -${opt.raw} here.`);
      }
      fail(ctx, `${display} does not support -${opt.raw} here.`);
    }
    positionals.push(token);
  }
  if (pattern === null && positionals.length) pattern = positionals.shift().text;
  for (const token of positionals) paths.push(ctx.path(token.text));
  if (pattern === null) fail(ctx, `${display} needs a -Pattern value.`);
  const flags = [];
  if (!caseSensitive) flags.push('-i');
  flags.push(simpleMatch ? '-F' : '-E');
  if (notMatch) flags.push('-v');
  if (quiet) flags.push('-q');
  if (list) flags.push('-l');
  const targets = paths.length ? ['--', shQuote(pattern), ...paths.map(shQuote)] : ['--', shQuote(pattern)];
  return ['grep', ...flags, ...targets].join(' ');
}

function translateSelectObject(args, ctx, display) {
  let first = null;
  let last = null;
  let skip = 0;
  let skipLast = 0;
  let unique = false;
  for (let i = 0; i < args.length; i += 1) {
    const token = args[i];
    const opt = psOption(token);
    if (opt) {
      const common = commonSkip(opt, args, i);
      if (common !== null) { i = common; continue; }
      if (opt.name === 'first' || opt.name === 'last' || opt.name === 'skip' || opt.name === 'skiplast') {
        const { value, next } = integerValue(opt, args, i, ctx, display);
        if (opt.name === 'first') first = value;
        else if (opt.name === 'last') last = value;
        else if (opt.name === 'skip') skip = value;
        else skipLast = value;
        i = next;
        continue;
      }
      if (opt.name === 'unique') { unique = true; continue; }
      if (opt.name === 'property') {
        const { value, next } = nextValue(opt, args, i, ctx, display);
        if (!SIMPLE_PROPERTY.test(value)) fail(ctx, `${display} does not support the property expression ${value} here.`);
        i = next;
        continue;
      }
      if (['expandproperty', 'index', 'excludeproperty', 'inputobject'].includes(opt.name)) {
        fail(ctx, `${display} does not support -${opt.raw} here.`);
      }
      fail(ctx, `${display} does not support -${opt.raw} here.`);
    }
    if (!SIMPLE_PROPERTY.test(token.text)) fail(ctx, `${display} does not support the property expression ${token.text} here.`);
  }
  const stages = [];
  if (skip > 0) stages.push(`tail -n +${skip + 1}`);
  if (first !== null) stages.push(`head -n ${first}`);
  if (last !== null) stages.push(`tail -n ${last}`);
  if (skipLast > 0) stages.push(`head -n -${skipLast}`);
  if (unique) stages.push(`awk ${shQuote('!seen[$0]++')}`);
  return stages.length ? stages.join(' | ') : 'cat';
}

function translateLocation(args, ctx, display) {
  for (let i = 0; i < args.length; i += 1) {
    const token = args[i];
    const opt = psOption(token);
    if (opt) {
      const common = commonSkip(opt, args, i);
      if (common !== null) { i = common; continue; }
      fail(ctx, `${display} does not support -${opt.raw} here.`);
    }
    fail(ctx, `${display} does not take ${token.text} here.`);
  }
  return 'pwd';
}

const HANDLERS = new Map([
  ['get-childitem', { display: 'Get-ChildItem', run: translateChildItem, passthrough: false, pathArgs: true }],
  ['gci', { display: 'Get-ChildItem', run: translateChildItem, passthrough: false, pathArgs: true }],
  ['ls', { display: 'Get-ChildItem', run: translateChildItem, passthrough: true, pathArgs: true }],
  ['dir', { display: 'Get-ChildItem', run: translateChildItem, passthrough: true, pathArgs: true }],
  ['get-content', { display: 'Get-Content', run: translateContent, passthrough: false, pathArgs: true }],
  ['gc', { display: 'Get-Content', run: translateContent, passthrough: false, pathArgs: true }],
  ['cat', { display: 'Get-Content', run: translateContent, passthrough: true, pathArgs: true }],
  ['type', { display: 'Get-Content', run: translateContent, passthrough: true, pathArgs: true }],
  ['get-location', { display: 'Get-Location', run: translateLocation }],
  ['gl', { display: 'Get-Location', run: translateLocation }],
  ['pwd', { display: 'Get-Location', run: translateLocation }],
  ['select-string', { display: 'Select-String', run: translateSelectString }],
  ['sls', { display: 'Select-String', run: translateSelectString }],
  ['select-object', { display: 'Select-Object', run: translateSelectObject }],
  ['select', { display: 'Select-Object', run: translateSelectObject }],
]);

const UNSUPPORTED_CMDLETS = new Map([
  ['where-object', 'Where-Object'], ['where', 'Where-Object'],
  ['group-object', 'Group-Object'], ['group', 'Group-Object'],
  ['compare-object', 'Compare-Object'],
  ['convertto-json', 'ConvertTo-Json'], ['convertfrom-json', 'ConvertFrom-Json'],
  ['select-xml', 'Select-Xml'],
  ['get-item', 'Get-Item'], ['gi', 'Get-Item'], ['get-itemproperty', 'Get-ItemProperty'],
  ['measure-object', 'Measure-Object'], ['measure', 'Measure-Object'],
  ['sort-object', 'Sort-Object'],
  ['format-table', 'Format-Table'], ['ft', 'Format-Table'],
  ['format-list', 'Format-List'], ['fl', 'Format-List'],
  ['out-string', 'Out-String'],
  ['test-path', 'Test-Path'], ['resolve-path', 'Resolve-Path'],
  ['get-filehash', 'Get-FileHash'], ['get-date', 'Get-Date'],
  ['get-command', 'Get-Command'], ['get-process', 'Get-Process'],
  ['write-output', 'Write-Output'], ['get-unique', 'Get-Unique'],
  ['get-host', 'Get-Host'], ['get-psdrive', 'Get-PSDrive'], ['get-help', 'Get-Help'],
]);

function commandName(segment) {
  const first = segment.tokens[0];
  if (first.quoted) return null;
  return first.text.toLowerCase().replace(/^\.\\/, '');
}

function segmentIsPowerShell(segment, platform) {
  const name = commandName(segment);
  if (!name) return false;
  if (!AMBIGUOUS.has(name)) {
    return HANDLERS.has(name) || UNSUPPORTED_CMDLETS.has(name);
  }
  if (platform === 'win32' && (name === 'type' || name === 'dir')) return true;
  const params = AMBIGUOUS_PARAMS.get(name);
  for (const token of segment.tokens.slice(1)) {
    const opt = psOption(token);
    if (opt && params.has(opt.name)) return true;
  }
  return false;
}

function translateSegment(segment, ctx, platform) {
  if (!segmentIsPowerShell(segment, platform)) return segment.raw;
  const name = commandName(segment);
  const unsupported = UNSUPPORTED_CMDLETS.get(name);
  if (unsupported) fail(ctx, `${unsupported} is not translated to a Linux command.`);
  const handler = HANDLERS.get(name);
  if (!handler) fail(ctx, `${name} is not translated to a Linux command.`);
  if (handler.pathArgs === true) {
    for (const token of segment.tokens.slice(1)) {
      // cmd-style switches (`dir /s`, `type /b`) are not PowerShell parameters: fail closed instead of treating them as paths.
      if (!token.quoted && /^\/[A-Za-z?]{1,2}(?::.*)?$/.test(token.text)) {
        fail(ctx, `${handler.display} does not support the ${token.text} switch here.`);
      }
    }
  }
  return handler.run(segment.tokens.slice(1), ctx, handler.display, handler.passthrough === true);
}

/**
 * Rewrite a read-only PowerShell command for bash inside the kernel sandbox.
 * @param {string} command
 * @param {{platform?: string, workspace?: string|null}} [options]
 * @returns {{ok:true, command:string, translated:boolean} | {ok:false, reason:string}}
 */
export function translateReadOnlyPowerShell(command, { platform = process.platform, workspace = null } = {}) {
  const raw = String(command ?? '').trim();
  if (!raw) return { ok: true, command: raw, translated: false };
  const segments = parseSegments(raw);
  if (!segments) {
    return { ok: false, reason: `This read-only command could not be parsed for the Linux kernel sandbox. ${PATHLESS_HINT}` };
  }
  if (!segments.some(segment => segmentIsPowerShell(segment, platform))) {
    return { ok: true, command: raw, translated: false };
  }
  const ctx = makeContext({ platform, workspace });
  try {
    const translated = segments.map(segment => translateSegment(segment, ctx, platform)).join(' | ');
    return { ok: true, command: translated, translated: true };
  } catch (error) {
    if (error instanceof TranslateError) return { ok: false, reason: error.message };
    throw error;
  }
}
