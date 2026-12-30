/**
 * The pure approval policy shared by the Harness gate plugin and Nostroma's own agent loop.
 *
 * Nothing here reads or writes files or talks to a process: the same functions decide whether a
 * tool call is look-only, asks for approval in Manual, is refused in Plan, stays inside its
 * workspace or fails closed. The Harness plugin imports these names and keeps its approvals,
 * snapshots, helpers and web handling; the own loop calls the same decisions directly.
 */

import { createGitSpecs } from './git-commands.mjs';
import { secretPathReason, secretShellReference } from './secret-paths.mjs';

/** The app's own look-only tool server (the person's instruction tools): it only hands back text. */
const LOOK_ONLY_SERVER = 'mcp__nostroma-instructions__';
/** The tools a person wrote as commands (Settings -> Tools): the card says which one runs and with what text. */
const COMMANDS_SERVER = 'mcp__nostroma-commands__';
/** The browser tool server's name in the agent (Settings -> Tools). Looking at the page does not ask; acting on it does. */
const BROWSER_SERVER = 'mcp__browser__';
const BROWSER_LOOKING = new Set(['browser_snapshot', 'browser_take_screenshot', 'browser_console_messages', 'browser_network_requests', 'browser_wait_for']);

/** Tools that cannot change anything on this computer. Everything else asks. */
export const READ_ONLY_TOOLS = new Set([
  'read', 'glob', 'grep', 'read_image', 'working_directory', 'todo_write', 'skill', 'present', 'lsp', 'visual',
  'get_goal', 'create_goal', 'update_goal', 'list_agents', 'list_subagent_models', 'job_list', 'job_output',
  'ask_user_question', 'exit_plan_mode',
  // The app's own agent tools: chat recall and the end-of-turn suggestions only read. Remembering and learning a
  // skill ask below; a suggestion saves nothing until the person presses Save in its card.
  'mcp__nostroma-agent__search_chats',
  'mcp__nostroma-agent__propose_memory', 'mcp__nostroma-agent__propose_skill',
  // GitHub reads: the own loop's native tools and the agent MCP server. Pushes, pull requests and comments ask below.
  'github_list_issues', 'github_get_issue', 'github_get_pull_request',
  'mcp__nostroma-agent__github_list_issues', 'mcp__nostroma-agent__github_get_issue', 'mcp__nostroma-agent__github_get_pull_request',
  // (web_search and web_fetch are not here: the first use in a chat asks, see webDecision.)
  // Delegation: the child it starts is governed by this same gate.
  'subagent', 'subagent_fork', 'send_message', 'interrupt_agent', 'workflow',
]);

export const SHELL_TOOLS = new Set(['pwsh', 'bash']);

/** Which tool group a tool belongs to: the same groups Settings -> Tools calls sensitive. */
const TOOL_GROUP = new Map([
  ['pwsh', 'shell'], ['bash', 'shell'],
  ['read', 'files'], ['write', 'files'], ['edit', 'files'],
  ['glob', 'find'], ['grep', 'find'], ['read_image', 'find'],
  ['web_fetch', 'fetch'], ['web_search', 'search'],
]);

export const pathKey = value => {
  const text = String(value ?? '').replace(/\\/g, '/').replace(/\/+$/, '');
  return /^[a-z]:\//i.test(text) ? text.toLowerCase() : text;
};

/**
 * A narrowed tool (Settings -> Tools, "Available in") works only in its workspace. Every other mode also
 * refuses it instead of quietly using it in another project.
 * @param {{name:string}} exec
 * @param {{scope?:{groups?:object, tools?:object}, workspace?:string|null}} [options]
 * @returns {{kind:'deny', reason:string}|null}
 */
export function scopedDecision(exec, options = {}) {
  const scope = options.scope;
  if (!scope) return null;
  const tool = String(exec.name ?? '');
  const group = tool.startsWith(BROWSER_SERVER) ? 'browser' : TOOL_GROUP.get(tool) ?? (tool.startsWith('job_') ? 'jobs' : null);
  /** @type {{name?:string, path?:string}|null} */
  let at = group ? scope.groups?.[group] ?? null : null;
  if (!at) {
    at = scope.tools?.[tool] ?? null;
    if (!at) for (const [prefix, found] of Object.entries(scope.tools ?? {})) {
      if (prefix.startsWith('mcp__custom-') && tool.startsWith(`${prefix}__`)) { at = found; break; }
    }
  }
  if (!at) return null;
  if (!options.workspace) return { kind: 'deny', reason: `This tool is only available in the workspace “${at.name ?? 'you chose'}”. Open that folder to use it, or choose All workspaces in Settings, Tools.` };
  if (pathKey(options.workspace) === pathKey(at.path)) return null;
  return { kind: 'deny', reason: `This tool is only available in the workspace “${at.name ?? 'you chose'}”. Open that folder to use it, or choose All workspaces in Settings, Tools.` };
}

/**
 * Which shell commands run without a card in Manual mode, and with which options. Safe by construction (#3975): a command is on the list WITH the
 * options that are known to only look. Every other option, long or short, abbreviated or attached, makes the command ask. So a write mode
 * (`sort -o`, `tree -o`, `uniq in out`), a program-execution mode (`sort --compress-program`, `rg --pre`, `git grep -O`), a setting mode
 * (`date -s`) or one that never ends (`tail -f`) cannot slip in, and a word added to the list later starts with no options at all.
 *
 * A spec says what one command accepts:
 *   f   short options without a value (letters, so `-la` is `-l -a`)       v   short options that need a value (`-k2`, `-k 2`)
 *   vn  the same, and the value must be a number                          o   short options with an optional value that must be attached (`-Iseconds`)
 *   n   a bare `-5` is allowed                                            l   long options (`--name`, `--name=value`), spelled in full
 *   lv  long options that need a value (`--name=value`, `--name value`)   ps  PowerShell parameter names, lower case, spelled in full
 *   max how many operands (files, patterns) are allowed                   op  a check for each operand
 *   post a last check from the options seen and the operand count
 */
const words = (text) => (text ? text.trim().split(/\s+/) : []);
const spec = ({ f = '', v = '', vn = '', o = '', n = false, l = '', lv = '', ps = '', max = Infinity, op = null, post = null }) =>
  ({ f, v, vn, o, n, l: new Set(words(l)), lv: new Set(words(lv)), ps: ps ? new Set([...words(ps), ...PS_COMMON]) : null, max, op, post });
/** Parameters every cmdlet has that only change how errors and warnings show. (-Debug asks a question and -OutVariable sets one: not listed.) */
const PS_COMMON = ['erroraction', 'ea', 'warningaction', 'wa', 'informationaction', 'ia', 'verbose', 'vb'];
const NUMBER = /^[+-]?\d+[A-Za-z]{0,3}$/;

/** What `ls`, `dir`, `gci` and `Get-ChildItem` take. */
const LS = { f: 'aAbBcdDFgGhHiklLmnNopqQrRsStuUvxX1CZ', v: 'ITw', ps: 'path literalpath filter include exclude recurse depth name force file directory hidden readonly system attributes',
  l: 'all almost-all human-readable recursive directory classify reverse size inode dereference color group-directories-first sort time time-style block-size indicator-style si numeric-uid-gid no-group literal hide ignore quote-name escape author file-type full-time width tabsize' };
/** What `cat`, `type`, `gc` and `Get-Content` take. (-Wait never ends, so it is not here.) */
const CAT = { f: 'AbeEnstTuv', ps: 'path literalpath totalcount tail head raw encoding readcount force filter include exclude delimiter stream asbytestream',
  l: 'show-all number-nonblank show-ends number squeeze-blank show-tabs show-nonprinting' };
const MEASURE = { ps: 'property sum average maximum minimum line word character ignorewhitespace inputobject standarddeviation allstats' };
const SELECT = { ps: 'first last skip skiplast property expandproperty unique index excludeproperty inputobject' };
const WHERE = { ps: 'property value inputobject eq ne gt lt ge le like notlike match notmatch contains notcontains in notin is isnot ceq cne cgt clt cge cle clike cnotlike cmatch cnotmatch ccontains cnotcontains cin cnotin' };
const GROUP = { ps: 'property noelement ashashtable asstring casesensitive inputobject culture' };
const FT = { ps: 'property autosize wrap hidetableheaders groupby view force expand repeatheader displayerror showerror inputobject' };
const FL = { ps: 'property view groupby expand force displayerror showerror inputobject' };
const SLS = { ps: 'pattern path literalpath simplematch casesensitive context list notmatch quiet allmatches include exclude encoding raw inputobject culture noemphasis' };
const GETITEM = { ps: 'path literalpath name filter include exclude force stream' };
const GETLOC = { ps: 'psprovider psdrive stack stackname' };
const ECHO = { f: 'neE', ps: 'inputobject noenumerate' };
/** The GNU/BSD grep family. */
const GREP = { f: 'aiIlLcnvwHhEFGPqrRsTUyzZbxo', v: 'efdD', vn: 'ABCm', n: true,
  l: 'extended-regexp fixed-strings basic-regexp perl-regexp ignore-case no-ignore-case word-regexp line-regexp invert-match count color colour files-with-matches files-without-match max-count only-matching quiet silent no-messages byte-offset with-filename no-filename label line-buffered initial-tab null after-context before-context context text recursive dereference-recursive include exclude exclude-dir binary-files line-number null-data no-group-separator group-separator regexp file directories devices binary' };

/** Commands that only look, each with the options that are known to be harmless. Matched against the first word of every pipeline segment. */
const SPECS = new Map();
const add = (names, s) => { for (const name of words(names)) SPECS.set(name, spec(s)); };
// PowerShell
add('get-childitem gci', { ps: LS.ps });
add('ls dir', LS);
add('get-content gc', { ps: CAT.ps });
add('cat type', CAT);
add('get-item gi get-itemproperty', GETITEM);
add('get-location gl', GETLOC);
add('pwd', { ...GETLOC, f: 'LP' });
add('select-string sls', SLS);
add('measure-object measure', MEASURE);
add('select-object select', SELECT);
add('where-object where', WHERE);
add('sort-object', { ps: 'property descending unique top bottom casesensitive culture stable inputobject' });
add('format-table ft', FT);
add('format-list fl', FL);
add('out-string', { ps: 'stream width inputobject' });
add('test-path', { ps: 'path literalpath pathtype isvalid filter include exclude olderthan newerthan' });
add('resolve-path', { ps: 'path literalpath relative relativebasepath force' });
add('get-filehash', { ps: 'path literalpath algorithm' });
add('get-date', { ps: 'format uformat date asutc displayhint year month day hour minute second millisecond' });
add('get-command', { ps: 'name commandtype module all syntax listimported totalcount noun verb fullyqualifiedmodule parametername parametertype' });
add('get-process', { ps: 'name id includeusername module fileversioninfo inputobject' });
add('write-output', { ps: ECHO.ps });
add('echo', ECHO);
add('get-host', { ps: '' });
add('get-psdrive', { ps: 'name psprovider scope literalname' });
add('get-help', { ps: 'name full detailed examples parameter category component functionality role' });
add('group-object group', GROUP);
add('convertto-json', { ps: 'depth compress enumsasstrings inputobject asarray escapehandling' });
add('convertfrom-json', { ps: 'ashashtable depth inputobject noenumerate' });
add('select-xml', { ps: 'xml path literalpath xpath content namespace' });
add('compare-object', { ps: 'referenceobject differenceobject property includeequal excludedifferent passthru syncwindow casesensitive culture' });
add('get-unique', { ps: 'inputobject asstring caseinsensitive onetype' });
// POSIX. `sort` and `date` take no PowerShell names here: `sort -o FILE` writes, `date -s` sets the clock, and a PowerShell-looking `-Second` or `-Top`
// must not be read by a real sort or date as one of those. (Sort-Object and Get-Date above are the PowerShell forms.)
add('head', { f: 'qvz', vn: 'nc', n: true, l: 'quiet silent verbose zero-terminated lines bytes' });
add('tail', { f: 'qvz', vn: 'nc', n: true, l: 'quiet silent verbose zero-terminated lines bytes' }); // no -f, -F, --follow, --retry, --pid, -s: those never end
add('wc', { f: 'lwcmL', l: 'lines words bytes chars max-line-length' });
add('grep egrep fgrep', GREP);
add('rg', { // no --pre, --pre-glob, --hostname-bin (they run a program) and no -z/--search-zip (it runs decompressors)
  f: 'iIsSnNHlcwFxvUoLaquhVpbP', v: 'efgtTr', vn: 'ABCjdMm',
  l: 'ignore-case no-ignore-case smart-case case-sensitive fixed-strings word-regexp line-regexp invert-match count count-matches files-with-matches files-without-match files type-list hidden no-ignore no-ignore-vcs no-ignore-parent no-ignore-dot no-ignore-global no-ignore-messages follow line-number no-line-number with-filename no-filename column heading no-heading null only-matching quiet text multiline multiline-dotall pcre2 no-messages json stats trim unrestricted binary no-config vimgrep pretty byte-offset passthru crlf one-file-system no-unicode regexp file glob iglob type type-not max-count max-depth maxdepth context after-context before-context color replace threads sort sortr max-filesize max-columns path-separator encoding engine ignore-file glob-case-insensitive no-glob-case-insensitive' });
add('stat', { f: 'LtxlnqrsFf', v: 'c', l: 'dereference file-system terse format printf' });
add('file', { f: 'bhikLnNrvI', l: 'brief dereference no-dereference mime mime-type mime-encoding keep-going no-pad no-buffer raw' }); // no -C, -m, -f, -P (they write or read other files), no -z/-s/-p (they run decompressors, read devices, reset times)
add('du', { f: 'abchHklmsxLPSD0', v: 'tB', vn: 'd', l: 'all apparent-size bytes total dereference-args human-readable si summarize one-file-system dereference no-dereference separate-dirs count-links inodes null max-depth threshold block-size time time-style exclude' });
add('df', { f: 'ahHiklmPTv', v: 'txB', l: 'all human-readable si inodes local portability print-type total sync no-sync output block-size type exclude-type' });
add('uname', { f: 'asnrvmpio', max: 0, l: 'all kernel-name nodename kernel-release kernel-version machine processor hardware-platform operating-system' });
add('which', { f: 'as', l: 'all' });
add('basename', { f: 'az', v: 's', l: 'multiple zero suffix' });
add('dirname', { f: 'z', l: 'zero' });
add('realpath', { f: 'emsqzLP', l: 'canonicalize-existing canonicalize-missing no-symlinks quiet zero strip logical physical relative-to relative-base' });
add('readlink', { f: 'femnqsvz', l: 'canonicalize canonicalize-existing canonicalize-missing no-newline quiet silent verbose zero' });
add('sort', { f: 'bdfghiMnRrsuVzmcC', v: 'kt', l: 'ignore-leading-blanks dictionary-order ignore-case general-numeric-sort human-numeric-sort ignore-nonprinting month-sort numeric-sort random-sort reverse stable unique version-sort zero-terminated check merge sort field-separator key' });
// uniq's second operand is its OUTPUT file, so it takes at most one.
add('uniq', { f: 'cdDuiz', vn: 'fsw', max: 1, l: 'count repeated all-repeated unique ignore-case skip-fields skip-chars check-chars zero-terminated group' });
add('cut', { f: 'snz', v: 'bcfd', l: 'complement only-delimited zero-terminated bytes characters fields delimiter output-delimiter' });
add('tr', { f: 'cCdst', max: 2 });
add('date', { f: 'uR', o: 'I', v: 'dr', lv: 'date reference', l: 'utc universal rfc-email rfc-2822 iso-8601 rfc-3339',
  op: (word) => word.startsWith('+') }); // a bare operand like 1026120026 SETS the clock; only +FORMAT is a format
add('id', { f: 'ugGnrazZ', l: 'user group groups name real context zero' });
add('hostname', { f: 'sfiIdaAyv', max: 0 }); // `hostname NAME` renames the machine
add('whoami', { l: 'help version', op: (word) => /^\/(all|user|groups|priv|upn|fqdn|logonid|nh)$/i.test(word) });
add('tree', { f: 'adfilpsugDFqNQrtvxCnASUchJX', v: 'LPIHT', vn: '', l: 'help version filelimit charset sort timefmt noreport dirsfirst filesfirst prune du si gitignore matchdirs ignore-case inodes device nolinks' }); // no -o, no -R
// `less` and `more` are not here: they wait for keys, and `less` can run commands.

/** The names that run without a card (for the tests). */
export const readOnlyCommandNames = () => [...SPECS.keys()];

const GIT = createGitSpecs(spec);

/**
 * One command's words against its spec: every option has to be one the spec knows (anything else is not understood, so it asks).
 * @param {ReturnType<typeof spec>} sp
 * @param {{t:string,q:boolean}[]} args the words after the command; q marks a quoted text, which is data and never an option
 */
function argumentsAreSafe(sp, args) {
  const seen = new Set();
  let operands = 0, ended = false;
  const operand = (arg) => { operands++; return operands <= sp.max && (!sp.op || sp.op(arg.t, arg.q)); };
  const valueOf = (i, numeric) => { // the next word as an option's value; it can be a quoted text, a number, or a word that is not an option
    const arg = args[i + 1];
    if (!arg) return false;
    return numeric ? NUMBER.test(arg.t) : arg.q || !arg.t.startsWith('-') || NUMBER.test(arg.t);
  };
  for (let i = 0; i < args.length; i++) {
    const { t, q } = args[i];
    if (q || ended || t === '-' || t[0] !== '-') { if (!operand(args[i])) return false; continue; }
    if (t === '--') { ended = true; continue; }
    if (t.startsWith('--')) {
      const eq = t.indexOf('=');
      const name = eq < 0 ? t.slice(2) : t.slice(2, eq);
      if (sp.l.has(name)) { seen.add(name); continue; }
      if (sp.lv.has(name)) { seen.add(name); if (eq < 0) { if (!valueOf(i, false)) return false; i++; } continue; }
      return false;
    }
    if (sp.ps) {
      const named = /^-([A-Za-z][A-Za-z0-9]*)(?::|$)/.exec(t);
      if (named && sp.ps.has(named[1].toLowerCase())) { seen.add(named[1].toLowerCase()); continue; }
    }
    if (sp.n && /^-\d+$/.test(t)) continue;
    for (let j = 1; j < t.length; j++) {
      const c = t[j];
      if (sp.f.includes(c)) { seen.add(c); continue; }
      if (sp.o.includes(c)) { seen.add(c); break; }
      const numeric = sp.vn.includes(c);
      if (!numeric && !sp.v.includes(c)) return false;
      seen.add(c);
      const rest = t.slice(j + 1);
      if (rest) { if (numeric && !NUMBER.test(rest)) return false; } else { if (!valueOf(i, numeric)) return false; i++; }
      break;
    }
  }
  return sp.post ? sp.post(seen, operands) : true;
}

/**
 * Whether these words are a git command the read-only table allows.
 *
 * The audit uses this before it runs a git command for a person, so it reads
 * through the same table and the same parser as the Manual gate. `add` and
 * `commit` are not in the table, so they are never read as look-only.
 * @param {string[]} args the words after `git`
 * @returns {boolean}
 */
export function isReadOnlyGit(args) {
  if (!Array.isArray(args) || !args.every(word => typeof word === 'string')) return false;
  const [command, ...rest] = args;
  const sp = GIT.get(command);
  return !!sp && argumentsAreSafe(sp, rest.map(t => ({ t, q: false })));
}

const SAFE_VERSION = /^(node|python|python3|py|npm|pnpm|git|dotnet|cargo|rustc|go|java|pip|pip3)\s+(--version|-v|-version|version)$/i;

/** Anything that can chain, redirect, expand or start something else is not read-only. (`sh` as a word, not inside an option like `du -sh`.) */
const UNSAFE_SYNTAX = /[;&<>`${}()]|\r|\n|--%|\bout-file\b|\bset-content\b|\badd-content\b|\binvoke-|\biex\b|\bstart-|\bnew-|\bremove-|\bcopy-|\bmove-|\brename-|\bclear-|\bset-|\bpush-|\bexpand-|\bsave-|\binstall-|\bcurl\b|\bwget\b|\bsudo\b|(?<![-\w])sh(?![-\w])|\bbash\b|\bpwsh\b|\bpowershell\b|\bcmd\b|-exec\b|-delete\b|-execdir\b/i;

/**
 * The command with every quoted text replaced by a plain stand-in, or null when it cannot be read safely. What is inside quotes is data
 * (a path like "C:\Users\x\Q&A", a pattern like 'a|b'), so an & ; | ( ) < > or { in it must not decide anything. Two things still can:
 * inside double quotes a $ or a backtick expands (a variable, a sub-command), and an unterminated quote means the text was not understood.
 * Either one gives null, and the command asks as before.
 * @param {string} text
 * @param {string[]} [quoted] when given, receives the text inside each quote, in order (the checks on operands read it)
 * @returns {string|null}
 */
export function maskQuotes(text, quoted) {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c !== '"' && c !== "'") { out += c; continue; }
    let end = text.indexOf(c, i + 1);
    // PowerShell writes a quote inside a quoted text by doubling it ('it''s'): the text goes on past the pair.
    while (end >= 0 && text[end + 1] === c) end = text.indexOf(c, end + 2);
    if (end < 0) return null;
    if (c === '"' && /[$`]/.test(text.slice(i + 1, end))) return null;
    // A quoted text is a whole word. One glued to other characters (--out"put"=f, "a"b) or one that starts with a dash could hide an option from the
    // word checks below (git diff "--output=f" writes a file), so those are not understood either.
    const before = text[i - 1], after = text[end + 1];
    if ((before !== undefined && !/[\s|]/.test(before)) || (after !== undefined && !/[\s|]/.test(after)) || text[i + 1] === '-') return null;
    out += '"_"';
    quoted?.push(text.slice(i + 1, end));
    i = end;
  }
  return out;
}

/**
 * Whether a shell command only reads. Conservative by design: one unrecognised word or option and the answer is no.
 * Quoted text is data and is looked at after it has been set aside (maskQuotes): Get-ChildItem "C:\Users\x\Q&A" only lists.
 * @param {string} command
 * @returns {boolean}
 */
export function isReadOnlyShell(command) {
  const text = String(command ?? '').trim();
  if (!text || text.length > 600) return false;
  if (SAFE_VERSION.test(text)) return true;
  const quoted = [];
  const masked = maskQuotes(text, quoted);
  if (masked === null || UNSAFE_SYNTAX.test(masked)) return false;
  let next = 0;
  const tokens = masked.split('|').map(segment => segment.trim()).map(segment => words(segment).map(w => (w === '"_"' ? { t: quoted[next++] ?? '', q: true } : { t: w, q: false })));
  return tokens.every((segment) => {
    if (!segment.length || segment[0].q) return false;
    const first = segment[0].t.toLowerCase().replace(/^\.\\/, '');
    if (first === 'git') {
      const sub = segment[1];
      const sp = sub && !sub.q ? GIT.get(sub.t) : null;
      return !!sp && argumentsAreSafe(sp, segment.slice(2));
    }
    const sp = SPECS.get(first);
    return !!sp && argumentsAreSafe(sp, segment.slice(1));
  });
}

const clip = (value, max) => {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};

/** The tools that reach the internet. In Manual the first one in a chat asks once; the answer holds for the rest of that chat. */
export const WEB_TOOLS = new Set(['web_search', 'web_fetch']);
/** What the model reads when the person says no. Plain words, and it tells the model what to do next. */
export const WEB_REFUSAL = 'The person did not allow web access, so nothing was searched or opened. Go on without it and say so.';

/**
 * The question for a web call, in plain words: what is about to leave this computer and where it goes.
 * @param {{name:string, arguments:any}} exec
 * @param {{provider?: string}} [options] provider is the search service's name as the person knows it
 */
export function webDecision(exec, options = {}) {
  const tool = String(exec.name ?? '');
  const args = exec.arguments && typeof exec.arguments === 'object' ? exec.arguments : {};
  if (tool === 'web_search') {
    const queries = Array.isArray(args.queries) ? args.queries : [args.query ?? args.q];
    const words = clip(queries.filter(q => typeof q === 'string' && q.trim()).join('; '), 160);
    return { kind: 'ask', web: true, reason: `The assistant wants to search the web for: ${words}. Search words go to ${options.provider || 'the search service'}.` };
  }
  return { kind: 'ask', web: true, reason: `The assistant wants to open the web page ${clip(args.url, 200)}. The page's site sees the request.` };
}

/**
 * The lines that change, for the card to show before an approval: an `edit` names
 * the line it takes out and the one it puts in, and a `write` the first lines it
 * puts in the file. It is clipped — the card holds a glance, not a diff — so the
 * whole file never rides in the request.
 * @param {'write'|'edit'} tool
 * @param {any} [args]
 * @returns {string} empty when the call carries no text to show
 */
export function changePreview(tool, args = {}, limit = 300) {
  const lines = [];
  const take = (prefix, text) => {
    for (const line of String(text ?? '').split(/\r?\n/)) {
      if (lines.length >= 12) return;
      if (!line.trim()) continue;
      lines.push(`${prefix} ${clip(line, 54)}`);
    }
  };
  if (tool === 'edit') take('-', args.old_string);
  take('+', tool === 'edit' ? args.new_string : args.content);
  const text = lines.join('\n');
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
}

/** Instruction files that can steer future chats. Writes need approval in every directory. */
export const PROTECTED_INSTRUCTION_BASENAMES = new Set(['agents.md', 'claude.md']);

/** The base name when a path points at a protected instruction file, else null. */
export function protectedInstructionPath(filePath) {
  const raw = String(filePath ?? '').trim();
  if (!raw) return null;
  const rawBase = raw.replace(/\\/g, '/').split('/').pop() ?? '';
  // Windows named streams (AGENTS.md:stream, AGENTS.md::$DATA) still target the same file family.
  const base = rawBase.split(':')[0] || rawBase;
  const key = base.normalize('NFC').replace(/[ .]+$/g, '').toLowerCase();
  return PROTECTED_INSTRUCTION_BASENAMES.has(key) ? base : null;
}

const PROTECTED_MENTION = /(?:^|[\\/\s"'`(:=,;])(agents\.md|claude\.md)(?=$|[\\/\s"'`):;,])/i;
function protectedMention(text) {
  const match = PROTECTED_MENTION.exec(String(text ?? ''));
  if (!match) return null;
  return match[1].toLowerCase() === 'agents.md' ? 'AGENTS.md' : 'CLAUDE.md';
}

export const PROTECTED_BYPASS_REASON = name =>
  `Changing ${name} can change what the assistant does in future chats, so it does not run in Bypass. Switch to Manual to approve it, or edit the file yourself.`;

const DELETE_COMMANDS = new Set(['rm', 'rmdir', 'rd', 'del', 'erase', 'remove-item', 'ri']);
const SHELL_WRAPPERS = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh', 'fish', 'powershell', 'pwsh', 'cmd']);
const INLINE_INTERPRETERS = new Set(['python', 'python3', 'py', 'node', 'deno', 'bun', 'perl', 'ruby', 'php']);
const INLINE_FLAGS = new Set(['-c', '-e', '--eval', '-r', '-p', '--print']);
const DESTRUCTIVE_INLINE_API = /\b(?:rmtree|rmSync|rmdirSync|unlinkSync|remove_dir_all|remove-item|shutil\.rmtree|rmSync|rimraf|deltree)\b/i;
const ROOT_TARGET_INLINE = /(?:['"`]\s*(?:\/|~|\$HOME|[A-Za-z]:[\\/]?)\s*['"`]|chr\s*\(\s*(?:36|47|92)\s*\)|\/\s*(?:etc|usr|home|windows|users|bin|var|boot)\b)/i;
const SYSTEM_ROOTS = new Set(['home', 'root', 'etc', 'usr', 'var', 'bin', 'sbin', 'boot', 'lib', 'lib64']);
const WINDOWS_ROOTS = new Set(['windows', 'users', 'program files', 'program files (x86)', 'programdata']);
const ROOT_GLOB = /^(?:\*+|\*\.\*|\.{1,2})$/;

/** Split a shell command into command segments and unquoted words, keeping operators. */
function commandSegments(command) {
  const text = String(command ?? '');
  const segments = [];
  let tokens = [];
  let value = '';
  let quoted = false;
  let has = false;
  let quote = null;
  const pushToken = () => {
    if (has || value) {
      tokens.push({ value, quoted });
      value = '';
      quoted = false;
      has = false;
    }
  };
  const pushSegment = () => {
    pushToken();
    if (tokens.length) segments.push(tokens);
    tokens = [];
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === quote) { quote = null; quoted = true; has = true; }
      else value += c;
      continue;
    }
    if (c === '"' || c === "'") { quote = c; has = true; continue; }
    if (c === '\n' || c === '\r' || c === ';' || c === '(' || c === ')') { pushSegment(); continue; }
    if (c === '&') { if (text[i + 1] === '&') i += 1; pushSegment(); continue; }
    if (c === '|') { if (text[i + 1] === '|') i += 1; pushSegment(); continue; }
    if (c === '>' || c === '<') {
      pushToken();
      let op = c;
      while (text[i + 1] === c) { op += c; i += 1; }
      tokens.push({ value: op, quoted: false, operator: true });
      continue;
    }
    if (/\s/.test(c)) { pushToken(); continue; }
    value += c;
    has = true;
  }
  pushSegment();
  return segments;
}

const baseCommand = value => {
  const name = String(value ?? '').replace(/\\/g, '/').split('/').pop() ?? '';
  return name.toLowerCase().replace(/\.(?:exe|cmd|bat|com)$/, '');
};

/** Skip environment assignments and wrappers such as sudo, env or time before the real command. */
function stripCommandPrefixes(tokens) {
  let i = 0;
  while (i < tokens.length) {
    const token = tokens[i];
    const value = String(token.value ?? '');
    const lower = value.toLowerCase();
    if (token.operator) break;
    if (/^[a-z_][a-z0-9_]*=/.test(value) && !/^[a-z]:$/i.test(value.slice(0, 2))) { i += 1; continue; }
    if (['sudo', 'doas', 'nohup', 'command', 'time', 'exec', 'env'].includes(lower)) {
      i += 1;
      while (i < tokens.length && !tokens[i].operator && String(tokens[i].value).startsWith('-')) {
        const flag = String(tokens[i].value).toLowerCase();
        i += 1;
        if (['-u', '-g', '-p', '-c', '-h', '-r', '-t', '-s', '-user', '-group'].includes(flag) && i < tokens.length) i += 1;
      }
      continue;
    }
    if (lower === 'busybox' || lower === 'nice' || lower === 'setsid' || lower === 'stdbuf') { i += 1; continue; }
    if (lower === 'timeout') {
      i += 1;
      while (i < tokens.length && !tokens[i].operator && String(tokens[i].value).startsWith('-')) i += 1;
      if (i < tokens.length && !tokens[i].operator) i += 1;
      continue;
    }
    break;
  }
  return tokens.slice(i);
}

const isRecursiveDelete = args => args.some(arg => {
  const value = String(arg.value ?? '');
  return /^-[a-z]*r[a-z]*$/i.test(value) || /^--recursive$/i.test(value) || /^\/s$/i.test(value);
});

/** Collapse . and .. so /tmp/../etc and C:/Users/.. cannot hide a dangerous root. */
function normalizeDangerPath(raw) {
  const text = String(raw ?? '').trim().replace(/\\/g, '/');
  if (!text) return '';
  const drive = /^[a-z]:/i.test(text) ? text.slice(0, 2) : '';
  const rest = drive ? text.slice(2) : text;
  const absolute = !drive && rest.startsWith('/');
  const parts = [];
  for (const part of rest.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (parts.length && parts[parts.length - 1] !== '..') parts.pop();
      else if (!absolute && !drive) parts.push('..');
      continue;
    }
    parts.push(part);
  }
  if (drive) return `${drive}/${parts.join('/')}`;
  return `${absolute ? '/' : ''}${parts.join('/')}`;
}

/** A delete target that removes a filesystem root, a system folder, the home folder or drive root. */
function dangerousDeleteTarget(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return false;
  if (/^(?:~|\$\{?HOME\}?)(?:\/+(?:\.{1,2}|\*+|\*\.\*)*)*\/?$/i.test(text)) return true;
  if (/^\.{1,2}(?:[\\/]+\.{1,2})*[\\/]*$/.test(text)) return true;
  const normalized = normalizeDangerPath(text);
  if (!normalized) return false;
  if (normalized === '.' || normalized === '..' || /^(?:\.\.\/)+$/.test(normalized)) return true;
  if (normalized.startsWith('/')) {
    const parts = normalized.split('/').filter(Boolean);
    if (!parts.length) return true;
    if (parts.every(part => ROOT_GLOB.test(part))) return true;
    const first = parts[0].toLowerCase();
    if (SYSTEM_ROOTS.has(first) && parts.slice(1).every(part => ROOT_GLOB.test(part))) return true;
    return false;
  }
  const drive = /^([a-z]:)\/?(.*)$/i.exec(normalized);
  if (drive) {
    const parts = drive[2].split('/').filter(Boolean);
    if (!parts.length) return true;
    if (parts.every(part => ROOT_GLOB.test(part))) return true;
    const first = parts[0].toLowerCase();
    return WINDOWS_ROOTS.has(first) && parts.slice(1).every(part => ROOT_GLOB.test(part));
  }
  return false;
}

function inlineDeletesRoot(code) {
  return DESTRUCTIVE_INLINE_API.test(code) && ROOT_TARGET_INLINE.test(code);
}

/** The payload of a shell that runs a quoted command, including PowerShell encoded commands. */
function shellWrapperPayload(name, args) {
  const values = args.map(arg => String(arg.value ?? ''));
  const lower = values.map(value => value.toLowerCase());
  if (name === 'powershell' || name === 'pwsh') {
    const encoded = lower.findIndex(value => value === '-encodedcommand' || value === '-enc');
    if (encoded >= 0 && values[encoded + 1]) {
      try {
        const decoded = Buffer.from(values[encoded + 1], 'base64').toString('utf16le').trim();
        if (decoded) return decoded;
      } catch { /* fall through to a normal command search */ }
    }
  }
  if (['bash', 'sh', 'zsh', 'dash', 'ksh', 'fish'].includes(name)) {
    const here = args.findIndex(arg => arg?.operator && (arg.value === '<<<' || arg.value === '<<'));
    if (here >= 0) {
      const payload = args.slice(here + 1).filter(arg => !arg?.operator).map(arg => String(arg.value ?? '')).join(' ').trim();
      if (payload) return payload;
    }
  }
  let at = -1;
  for (let i = 0; i < lower.length; i++) {
    const value = lower[i];
    if (name === 'cmd') { if (value === '/c' || value === '/k') { at = i; break; } }
    else if (name === 'powershell' || name === 'pwsh') { if (value === '-command' || value === '-c') { at = i; break; } }
    else if (value === '-c' || /^-[a-z]*c[a-z]*$/.test(value)) { at = i; break; }
  }
  if (at < 0) return null;
  return values.slice(at + 1).join(' ').trim() || null;
}

const blockDevice = value => /^\/dev\/(?:sd|nvme|hd|mmcblk|vd|xvd)[a-z0-9]*$/i.test(String(value ?? ''));

/** Remove quoted text so a fork bomb inside a printed string is not taken as a command. */
function maskQuotedText(text) {
  let out = '';
  let quote = null;
  for (const c of String(text)) {
    if (quote) { if (c === quote) { quote = null; out += ' '; } continue; }
    if (c === '"' || c === "'") { quote = c; continue; }
    out += c;
  }
  return out;
}

/** Return what makes a leaf shell command catastrophic, else null. */
function scanHardlineLeaf(command, depth = 0) {
  if (depth > 3) return null;
  if (/:\s*\(\s*\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/.test(maskQuotedText(command))) return 'is a fork bomb';
  for (const rawTokens of commandSegments(command)) {
    const tokens = stripCommandPrefixes(rawTokens);
    if (!tokens.length) continue;
    const first = tokens[0];
    if (first.operator) {
      if (/^>/.test(String(first.value)) && blockDevice(tokens[1]?.value)) return 'writes directly to a raw disk device';
      continue;
    }
    const name = baseCommand(first.value);
    const args = tokens.slice(1);
    for (let i = 0; i < tokens.length - 1; i++) {
      if (tokens[i].operator && /^>/.test(String(tokens[i].value)) && blockDevice(tokens[i + 1]?.value)) {
        return 'writes directly to a raw disk device';
      }
    }
    if (SHELL_WRAPPERS.has(name)) {
      const payload = shellWrapperPayload(name, args);
      if (payload) {
        const nested = scanHardlineLeaf(payload, depth + 1);
        if (nested) return nested;
      }
      continue;
    }
    if (name === 'eval') {
      const payload = args.map(arg => String(arg.value ?? '')).join(' ').trim();
      if (payload) {
        const nested = scanHardlineLeaf(payload, depth + 1);
        if (nested) return nested;
      }
      continue;
    }
    if (name === 'xargs') {
      let at = 0;
      while (at < args.length && !args[at].operator && String(args[at].value ?? '').startsWith('-')) {
        const flag = String(args[at].value ?? '').toLowerCase();
        at += 1;
        if (['-a', '-d', '-e', '-i', '-l', '-n', '-p', '-s', '-x', '--arg-file', '--delimiter', '--max-args', '--max-chars', '--max-procs'].includes(flag) && at < args.length) at += 1;
      }
      const payload = args.slice(at).filter(arg => !arg.operator).map(arg => String(arg.value ?? '')).join(' ').trim();
      if (payload) {
        const nested = scanHardlineLeaf(payload, depth + 1);
        if (nested) return nested;
      }
      continue;
    }
    if (name === 'find') {
      const values = args.filter(arg => !arg.operator).map(arg => String(arg.value ?? ''));
      const deletes = values.some(value => ['-delete', '--delete'].includes(value.toLowerCase()));
      const execRm = values.some(value => /^-(?:exec|execdir|ok|okdir)$/i.test(value))
        && values.some(value => /^(?:rm|rmdir|del|remove-item|shred)$/i.test(baseCommand(value)));
      if ((deletes || execRm) && values.some(value => dangerousDeleteTarget(value))) {
        return 'deletes files under a drive root, system folder or home folder';
      }
    }
    if (INLINE_INTERPRETERS.has(name)) {
      const flagAt = args.findIndex(arg => !arg.operator && INLINE_FLAGS.has(String(arg.value ?? '').toLowerCase()));
      if (flagAt >= 0) {
        const code = args.slice(flagAt + 1).filter(arg => !arg.operator).map(arg => String(arg.value ?? '')).join(' ');
        if (inlineDeletesRoot(code)) return 'deletes a drive root, system folder or home folder through inline code';
      }
    }
    if (name === 'mkfs' || name.startsWith('mkfs.')) return 'formats a filesystem';
    if (name === 'dd' && args.some(arg => /^of=\/dev\/(?:sd|nvme|hd|mmcblk|vd|xvd)[a-z0-9]*$/i.test(String(arg.value ?? '')))) {
      return 'writes directly to a raw disk device';
    }
    if (name === 'kill' && args.some(arg => String(arg.value ?? '') === '-1')) return 'kills every process';
    if (['shutdown', 'reboot', 'halt', 'poweroff'].includes(name)) return 'shuts down or restarts the computer';
    if ((name === 'init' || name === 'telinit') && args.some(arg => ['0', '6'].includes(String(arg.value ?? '')))) {
      return 'shuts down or restarts the computer';
    }
    if (name === 'systemctl' && args.some(arg => ['poweroff', 'reboot', 'halt', 'kexec'].includes(String(arg.value ?? '').toLowerCase()))) {
      return 'shuts down or restarts the computer';
    }
    if ((name === 'restart-computer' || name === 'stop-computer')
      && !args.some(arg => String(arg.value ?? '').toLowerCase() === '-whatif')) {
      return 'shuts down or restarts the computer';
    }
    if (name === 'format-volume' || name === 'clear-disk') return 'formats or wipes a disk';
    if ((name === 'format' || name === 'format.com') && args.some(arg => /^[a-z]:(?:[\\/].*)?$/i.test(String(arg.value ?? '')))) {
      return 'formats a drive';
    }
    if (DELETE_COMMANDS.has(name) && isRecursiveDelete(args)) {
      for (const arg of args) {
        if (arg.operator) continue;
        const value = String(arg.value ?? '');
        if (value.startsWith('-') || /^\/[a-z]$/i.test(value)) continue;
        if (dangerousDeleteTarget(value)) return 'deletes a drive root, system folder, home folder or its contents';
      }
    }
  }
  return null;
}

/**
 * A floor that no mode can bypass. It covers shell commands that destroy a disk, a system
 * folder or the machine state. Quoted prose is safe: only command positions are checked.
 * @param {{name:string, arguments?:any}} exec
 * @returns {{action:'deny', reason:string, hardline:true}|null}
 */
export function hardFloorDecision(exec) {
  if (!exec) return null;
  const floorName = String(exec.name ?? '');
  const floorArgs = exec.arguments && typeof exec.arguments === 'object' ? exec.arguments : {};
  let secretWhat = null;
  if (['read', 'write', 'edit'].includes(floorName)) secretWhat = secretPathReason(floorArgs.file_path ?? floorArgs.path);
  else if (floorName === 'glob' || floorName === 'grep') secretWhat = secretPathReason(floorArgs.path);
  else if (SHELL_TOOLS.has(floorName)) secretWhat = secretShellReference(floorArgs.command);
  if (secretWhat) {
    return {
      action: 'deny', hardline: true, secret: true,
      reason: `Blocked in every mode: this call refers to a secret file (${secretWhat}). Secret files cannot be read, searched or changed by the assistant.`,
    };
  }
  if (!SHELL_TOOLS.has(floorName)) return null;
  const args = floorArgs;
  const what = scanHardlineLeaf(String(args.command ?? ''));
  if (!what) return null;
  return {
    action: 'deny', hardline: true,
    reason: `Blocked in every mode: this command ${what}. Run it yourself in a terminal if you truly need it.`,
  };
}

const SHELL_MUTATORS = new Set([
  'rm', 'rmdir', 'rd', 'del', 'erase', 'remove-item', 'ri', 'mv', 'move', 'cp', 'copy',
  'ren', 'rename', 'tee', 'touch', 'truncate', 'set-content', 'add-content', 'out-file',
  'new-item', 'clear-content',
]);

/** The protected instruction file touched by a shell command that can change files, else null. */
function protectedShellTarget(command, depth = 0) {
  if (depth > 3 || isReadOnlyShell(command)) return null;
  for (const rawTokens of commandSegments(command)) {
    const tokens = stripCommandPrefixes(rawTokens);
    if (!tokens.length || tokens[0].operator) continue;
    const name = baseCommand(tokens[0].value);
    const args = tokens.slice(1);
    if (SHELL_WRAPPERS.has(name)) {
      const payload = shellWrapperPayload(name, args);
      const nested = payload ? protectedShellTarget(payload, depth + 1) : null;
      if (nested) return nested;
      continue;
    }
    if (name === 'eval') {
      const payload = args.map(arg => String(arg.value ?? '')).join(' ').trim();
      const nested = payload ? protectedShellTarget(payload, depth + 1) : null;
      if (nested) return nested;
      continue;
    }
    for (let i = 0; i < tokens.length - 1; i++) {
      if (tokens[i].operator && /^>/.test(String(tokens[i].value))) {
        const hit = protectedInstructionPath(tokens[i + 1]?.value);
        if (hit) return hit;
      }
    }
    if (INLINE_INTERPRETERS.has(name)) {
      const code = args.filter(arg => !arg.operator).map(arg => String(arg.value ?? '')).join(' ');
      const hit = protectedMention(code);
      if (hit) return hit;
    }
    // echo/printf only print text; redirections were already checked above.
    if (['echo', 'printf', 'write-output'].includes(name)) continue;
    const mutates = SHELL_MUTATORS.has(name)
      || ['dd', 'install', 'rsync', 'ln', 'shred', 'perl', 'ruby'].includes(name)
      || (name === 'sed' && args.some(arg => /^-[a-z]*i/i.test(String(arg.value ?? '')) || /^--in-place/.test(String(arg.value ?? ''))))
      || (name === 'git' && ['checkout', 'restore', 'reset', 'apply', 'rm', 'mv'].includes(String(args[0]?.value ?? '').toLowerCase()));
    for (const arg of args) {
      if (arg.operator) continue;
      const value = String(arg.value ?? '');
      if (mutates && value.startsWith('-')) continue;
      const hit = protectedInstructionPath(value) || protectedInstructionPath(value.replace(/^[a-z]+=/i, ''));
      if (hit) return hit;
    }
  }
  return null;
}

/** The protected instruction file a write, edit or file-changing shell call touches, else null. */
export function protectedInstructionTarget(exec) {
  const tool = String(exec?.name ?? '');
  const args = exec?.arguments && typeof exec.arguments === 'object' ? exec.arguments : {};
  if (tool === 'write' || tool === 'edit') return protectedInstructionPath(args.file_path ?? args.path);
  if (SHELL_TOOLS.has(tool)) return protectedShellTarget(String(args.command ?? ''));
  return null;
}

/**
 * The decision for one call in Manual mode, or null when it needs no question.
 * @param {{name:string, arguments:any}} exec
 * @param {{provider?: string}} [options]
 * @returns {{kind:'ask', reason:string, web?:true, protected?:true}|null}
 */
export function manualDecision(exec, options = {}) {
  const tool = String(exec.name ?? '');
  const args = exec.arguments && typeof exec.arguments === 'object' ? exec.arguments : {};
  if (WEB_TOOLS.has(tool)) return webDecision(exec, options);
  if (READ_ONLY_TOOLS.has(tool)) return null;
  if (SHELL_TOOLS.has(tool)) {
    if (isReadOnlyShell(args.command)) return null;
    const protectedName = protectedShellTarget(String(args.command ?? ''));
    if (protectedName) {
      return {
        kind: 'ask', protected: true,
        reason: `Run a command that can change the protected instruction file ${protectedName}. It can change what the assistant does in future chats.`,
      };
    }
    const what = args.description ? clip(args.description, 160) : clip(args.command, 160);
    return { kind: 'ask', reason: `Run a command that may change things: ${what}` };
  }
  if (tool === 'write' || tool === 'edit') {
    const name = clip(args.file_path ?? args.path, 120);
    const change = changePreview(tool, args);
    const protectedName = protectedInstructionPath(args.file_path ?? args.path);
    if (protectedName) {
      const why = `Change the protected instruction file ${protectedName}. It can change what the assistant does in future chats.`;
      return { kind: 'ask', protected: true, reason: change ? `${why}\n${change}` : why };
    }
    const verb = tool === 'write' ? 'Create or replace the file' : 'Change the file';
    return { kind: 'ask', reason: change ? `${verb} ${name}\n${change}` : `${verb} ${name}` };
  }
  if (tool === 'job_kill') return { kind: 'ask', reason: 'Stop a background task' };
  if (tool === 'plan_write') {
    const count = Array.isArray(args.steps) ? args.steps.length : 0;
    return { kind: 'ask', reason: `Update the structured plan${args.title ? `: ${clip(args.title, 80)}` : ''} (${count} step${count === 1 ? '' : 's'})` };
  }
  const githubTool = tool.replace(/^mcp__nostroma-agent__/, '');
  if (githubTool === 'github_push_branch') return { kind: 'ask', reason: `Push branch ${clip(args.branch ?? 'from the project folder', 80)} to GitHub` };
  if (githubTool === 'github_create_pull_request') return { kind: 'ask', reason: `Open a GitHub pull request: ${clip(args.title, 120)}` };
  if (githubTool === 'github_comment_pull_request') return { kind: 'ask', reason: `Comment on GitHub pull request #${args.number}: ${clip(args.body, 160)}` };
  if (tool === 'mcp__nostroma-agent__remember') return { kind: 'ask', reason: `Remember this note: ${clip(args.text, 240)}` };
  if (tool === 'mcp__nostroma-agent__forget') return { kind: 'ask', reason: `Forget the note ${clip(args.id ?? args.text, 180)}` };
  if (tool === 'mcp__nostroma-agent__save_skill') {
    const change = changePreview('write', { content: args.instructions });
    const name = clip(args.name, 80), description = clip(args.description, 180);
    return { kind: 'ask', reason: `Save the skill “${name}”${description ? `: ${description}` : ''}${change ? `\n${change}` : ''}` };
  }
  if (tool.startsWith(LOOK_ONLY_SERVER)) return null;
  if (tool.startsWith(BROWSER_SERVER)) return browserDecision(tool.slice(BROWSER_SERVER.length), args);
  if (tool.startsWith(COMMANDS_SERVER)) return { kind: 'ask', reason: `Run your tool “${tool.slice(COMMANDS_SERVER.length).replace(/_/g, ' ')}”${args.input ? ` with: ${clip(args.input, 120)}` : ''}` };
  if (tool.startsWith('mcp__')) return { kind: 'ask', reason: `Use the connected tool ${tool.split('__').slice(1).join(' / ')}` };
  return { kind: 'ask', reason: `Use the tool ${tool}` };
}

/** The browser in plain words: opening a page, clicking or typing asks; looking at what is already open does not. */
function browserDecision(name, args) {
  if (BROWSER_LOOKING.has(name) || (name === 'browser_tabs' && args.action === 'list')) return null;
  const url = clip(args.url, 200);
  if (name === 'browser_navigate') return { kind: 'ask', reason: `Open the web page ${url}` };
  if (name === 'browser_click' || name === 'browser_hover' || name === 'browser_drag') return { kind: 'ask', reason: `Click on the page${args.element ? `: ${clip(args.element, 120)}` : ''}` };
  if (name === 'browser_type' || name === 'browser_fill_form' || name === 'browser_press_key' || name === 'browser_select_option') return { kind: 'ask', reason: `Type into the page${args.element ? `: ${clip(args.element, 120)}` : ''}` };
  if (name === 'browser_file_upload') return { kind: 'ask', reason: 'Send a file from this computer to the page' };
  if (name === 'browser_evaluate' || name === 'browser_run_code') return { kind: 'ask', reason: 'Run a small program inside the web page' };
  return { kind: 'ask', reason: `Use the browser (${name.replace(/^browser_/, '').replace(/_/g, ' ')})` };
}

/** The Plan sentence: Plan looks and changes nothing, and never offers an approval card. */
export const PLAN_REFUSAL = 'Plan mode only looks and changes nothing, so it cannot use this tool. Switch to Manual or Bypass to use it.';

/**
 * Plan mode changes nothing. A connected tool (a person's tool server, a command they wrote, the browser) is not under the sandbox, so
 * Plan refuses it instead of letting it run. The look-only instruction tools are fine.
 * @returns {{kind:'deny', reason:string}|null}
 */
export function planDecision(exec) {
  const tool = String(exec.name ?? '');
  if (!tool.startsWith('mcp__') || tool.startsWith(LOOK_ONLY_SERVER)) return null;
  // Reading the saved chats and GitHub changes nothing; Plan may use them like any other look-only tool.
  if (tool === 'mcp__nostroma-agent__search_chats') return null;
  if (READ_ONLY_TOOLS.has(tool)) return null;
  return { kind: 'deny', reason: PLAN_REFUSAL };
}

/**
 * Whether a tool call only looks: a read-only tool, or a shell tool whose command the table proves read-only.
 * @param {{name:string, arguments?:any}} exec
 * @returns {boolean}
 */
export function isLookOnly(exec) {
  const tool = String(exec?.name ?? '');
  if (READ_ONLY_TOOLS.has(tool)) return true;
  if (tool.startsWith(LOOK_ONLY_SERVER)) return true;
  if (!SHELL_TOOLS.has(tool)) return false;
  const args = exec.arguments && typeof exec.arguments === 'object' ? exec.arguments : {};
  return isReadOnlyShell(args.command);
}

/** An unknown or missing mode is treated as Manual, so a bad value can never run unasked. */
const normaliseMode = (value) => {
  const mode = String(value ?? '').trim().toLowerCase();
  return mode === 'plan' || mode === 'bypass' ? mode : 'manual';
};

/**
 * One decision for one tool call in any mode. This is the single entry point for the own loop:
 * the workspace check applies in every mode, Plan allows only look-only calls, Bypass allows,
 * and Manual asks unless the call needs no question. Without someone to answer, an ask is a deny.
 * @param {{mode?:string, exec?:{name:string, arguments?:any}, scope?:object, workspace?:string|null, provider?:string, canAsk?:boolean, skipAsk?:boolean, webAllowed?:boolean}} [options]
 * @returns {{action:'allow'|'ask'|'deny', reason?:string, web?:true}}
 */
export function adjudicate({ mode, exec, scope, workspace, provider, canAsk, skipAsk, webAllowed } = {}) {
  const current = normaliseMode(mode);
  const outside = scopedDecision(exec, { scope, workspace });
  if (outside) return { action: 'deny', reason: outside.reason };
  const hardline = hardFloorDecision(exec);
  if (hardline) return hardline;
  if (current === 'plan') return isLookOnly(exec) ? { action: 'allow' } : { action: 'deny', reason: PLAN_REFUSAL };
  const protectedName = protectedInstructionTarget(exec);
  if (current === 'bypass') {
    if (protectedName) return { action: 'deny', reason: PROTECTED_BYPASS_REASON(protectedName), protected: true };
    return { action: 'allow' };
  }
  const gate = manualDecision(exec, { provider });
  if (!gate) return { action: 'allow' };
  // The person's Settings switch, or a yes already given in this chat, lets web calls run unasked in Manual.
  if (gate.web && (skipAsk === true || webAllowed === true)) return { action: 'allow' };
  if (canAsk === false) {
    if (gate.protected) {
      return {
        action: 'deny', protected: true,
        reason: 'Changing a protected instruction file needs the person’s approval, and no one can answer this request, so nothing ran.',
      };
    }
    return {
      action: 'deny',
      reason: gate.web ? WEB_REFUSAL : 'No one could answer this request, so nothing ran.',
      ...(gate.web ? { web: true } : {}),
    };
  }
  return {
    action: 'ask', reason: gate.reason,
    ...(gate.web ? { web: true } : {}),
    ...(gate.protected ? { protected: true } : {}),
  };
}
