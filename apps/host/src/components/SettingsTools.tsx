import { tr } from '../lib/i18n';
/**
 * Settings -> Tools: what the assistant may use in chats, in plain words.
 *
 * Every row is a switch in the existing Field pattern. Nothing here is a new component: switches, selects, dialogs and buttons are
 * the ones the other Settings panels use. The host owns the truth (GET/PUT /api/agent/tools); a change applies from the next message.
 */
import { Fragment, useEffect, useState, type ReactNode } from 'react';
import { api, streamPost } from '../lib/client';
import { pushToast, useStore } from '../lib/store';
import { Btn, Dialog, ErrorNotice, Field, Icon, Select } from './ui';
import { Help } from './Help';
import { fileSize } from '../lib/format';
import { DISCOVER_SERVERS } from '../lib/discover-catalog';
import { openExternal } from '../lib/open-external';
import type { DiscoverServer } from '../lib/discover-catalog';

export interface ToolGroup {
  id: string;
  name: string;
  about: string;
  area: 'computer' | 'web' | 'together';
  enabled: boolean;
  /** Manual mode asks before this tool changes anything. */
  asks: boolean;
  /** Only in this workspace, or in every folder when null. */
  onlyIn: string | null;
}
export interface CustomTool {
  id: string;
  name: string;
  about: string;
  kind: 'instructions' | 'command' | 'server';
  enabled: boolean;
  /** Shown in the list: the command, the server address or the first words of the instructions. */
  summary: string;
  instructions?: string;
  command?: string;
  address?: string;
  args?: string[];
  /** A risky tool narrowed to one workspace, or every folder when null. */
  onlyIn?: string | null;
}
/** A server page read from mcpservers.org (`server/mcp-directory.mjs`): what the editor fills in. */
interface DirectoryServer {
  page: string;
  name: string;
  description: string;
  command: string;
  args: string[];
  address: string;
}
export interface ToolsState {
  groups: ToolGroup[];
  search: { provider: 'builtin' | 'exa' | 'perplexity' | 'deepseek'; keySet: boolean };
  /** Skip the once-per-chat question before the first web search or page in Manual mode. Off unless the person turned it on. */
  webWithoutAsking: boolean;
  /** Read the project's own AGENTS.md / CLAUDE.md. Off unless the person turned it on. */
  projectInstructions: boolean;
  /** Run the project's own checks after the assistant changes a file. On unless the person turns it off. */
  checksAfterEdit: boolean;
  /** Ask the project's TypeScript language service or Python server for errors after an edit. Off unless the person turns it on. */
  lspDiagnostics: boolean;
  /** Take a before and an after picture of UI changes in the browser. Off unless the person turns it on. */
  visualCheck: boolean;
  /** Give each helper its own git worktree and branch. Off unless the person turns it on. */
  helperWorktrees: boolean;
  /** Commit a completed helper's work on its own branch when helper worktrees are on. Off unless the person turns it on. */
  helperCommits: boolean;
  /** Review each turn at its end and suggest a memory or a skill. Off unless the person turned it on. */
  reviewTurn: boolean;
  /** Let the assistant create and update a structured plan with a tool. Off unless the person turned it on. */
  structuredPlan: boolean;
  browser: { enabled: boolean; found: boolean; name: string | null; onlyIn: string | null; missing?: 'component' };
  custom: CustomTool[];
}

/** What the host found in the project folder for the instructions switch: the files and their sizes, never their text. */
interface InstructionsFound {
  folder: string | null;
  files: { name: string; bytes: number; clipped: boolean }[];
}

interface FirstRunResult { folder: string; before: string; after: string; changed: boolean; tools: string[]; text: string }
interface FirstRunPrepared { sessionId: string; folder: string; before: string; prompt: string }
interface FirstRunApproval { id: string; name: string; effect: string }

const AREAS: { id: ToolGroup['area']; title: string }[] = [
  { id: 'computer', title: 'On this computer' },
  { id: 'web', title: 'On the web' },
  { id: 'together', title: 'Working on bigger jobs' },
];
const SEARCH_CHOICES = [
  { value: 'builtin', label: 'DuckDuckGo (no key)' },
  { value: 'exa', label: 'Exa (your own key)' },
  { value: 'perplexity', label: 'Perplexity (your own key)' },
  { value: 'deepseek', label: 'DeepSeek (your own key)' },
];
const KIND_CHOICES = [
  { value: 'instructions', label: 'Follow my instructions' },
  { value: 'command', label: 'Run a command' },
  { value: 'server', label: 'Connect a tool server (MCP)' },
];
const KIND_NAMES: Record<CustomTool['kind'], string> = { instructions: 'Instructions', command: 'Command', server: 'Tool server' };
const KIND_EXPLANATIONS: Record<CustomTool['kind'], string> = {
  instructions: 'It is a saved instruction. It does not run a program or change files.',
  command: 'It runs a command on this computer. The assistant can pass text in NOSTROMA_INPUT and reads what the command prints.',
  server: 'It is an MCP server: a separate program or web service that provides tools.',
};

interface Draft {
  id?: string;
  name: string;
  about: string;
  kind: CustomTool['kind'];
  instructions: string;
  command: string;
  address: string;
  args: string;
  onlyIn: string | null;
}
const blank = (): Draft => ({ name: '', about: '', kind: 'instructions', instructions: '', command: '', address: '', args: '', onlyIn: null });

/* One opt-in preset: the switches the coding eval showed to help, all off unless the person turns them on. */
const RECOMMENDED_CODING = { checksAfterEdit: true, lspDiagnostics: true, visualCheck: true, helperWorktrees: true, helperCommits: true };

const FOLDED_KEY = 'nostroma.settings-tools.folded.';

/** Whether the segment was left folded in this window's storage. */
function isFolded(id: string) {
  try { return localStorage.getItem(FOLDED_KEY + id) === '1'; } catch { return false; }
}

/** One small flag per segment, so opening and folding need no list to parse. */
function rememberFold(id: string, folded: boolean) {
  try {
    if (folded) localStorage.setItem(FOLDED_KEY + id, '1');
    else localStorage.removeItem(FOLDED_KEY + id);
  } catch { /* Private mode: the segments still fold for this visit. */ }
}

/** A Tools segment folds under its own title while keeping the rows inside exactly
 *  as they were. It opens again the way it was left last time. The summary is
 *  read on the closed header, so the segment need not be opened to know its state. */
function Collapse({ id, title, summary, children }: { id: string; title: string; summary?: string; children: ReactNode }) {
  return <details className="ns-collapse" open={!isFolded(id)} onToggle={e => rememberFold(id, !e.currentTarget.open)}>
    <summary>
      <span style={{ fontSize: 'var(--ns-fs-lg)', color: 'var(--ns-ink)' }}>{tr(title)}</span>
      {summary ? <span className="ns-collapse__summary">{summary}</span> : null}
      <Icon name="chevron" size={14} className="ns-chev" />
    </summary>
    <div className="ns-collapse__body">{children}</div>
  </details>;
}

export function SettingsTools({ preview }: { preview?: ToolsState }) {
  const [state, setState] = useState<ToolsState | null>(preview ?? null);
  const [error, setError] = useState('');
  const [key, setKey] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [formError, setFormError] = useState('');
  const [remove, setRemove] = useState<CustomTool | null>(null);
  const [busy, setBusy] = useState(false);
  const [discoverBusy, setDiscoverBusy] = useState<string | null>(null);
  const [directoryUrl, setDirectoryUrl] = useState('');
  const [directoryBusy, setDirectoryBusy] = useState(false);
  /** The last connection test, read beside its row or key so the error stays on this screen. */
  const [probe, setProbe] = useState<{ at: string; state: 'running' | 'ok' | 'error'; text: string } | null>(null);
  const workspaces = useStore(s => s.workspaces).filter(w => !w.archived);
  const activeWorkspace = useStore(s => s.activeWorkspace);
  /** A tool narrowed to one workspace is not usable from another one. */
  const usableHere = (onlyIn: string | null | undefined) => onlyIn == null || onlyIn === activeWorkspace;
  const workspaceName = (id: string | null | undefined) => id ? workspaces.find(w => w.id === id)?.name ?? tr('another workspace') : '';
  const [firstRun, setFirstRun] = useState<FirstRunResult | null>(null);
  const [firstRunSession, setFirstRunSession] = useState('');
  const [firstRunPending, setFirstRunPending] = useState<FirstRunApproval | null>(null);
  const [firstRunError, setFirstRunError] = useState('');
  const [firstRunBusy, setFirstRunBusy] = useState(false);
  const [instructions, setInstructions] = useState<InstructionsFound | null>(null);

  async function tryAgent() {
    if (preview) return;
    setFirstRunBusy(true);
    setFirstRunError('');
    setFirstRun(null);
    setFirstRunPending(null);
    let expired = false;
    let timer: number | null = null;
    try {
      const prepared = await api.post<FirstRunPrepared>('/api/agent/first-run', {});
      setFirstRunSession(prepared.sessionId);
      timer = window.setTimeout(() => {
        expired = true;
        setFirstRunError('The first run waited too long for an answer. Start it again.');
        setFirstRunPending(null);
        void api.post('/api/chat/stop', { sessionId: prepared.sessionId }).catch(() => {});
      }, 5 * 60_000);
      await api.post('/api/chat/folder', { sessionId: prepared.sessionId, path: prepared.folder });
      const tools = new Set<string>();
      let text = '';
      let failure = '';
      await streamPost('/api/chat/stream', {
        sessionId: prepared.sessionId,
        message: prepared.prompt,
        history: [],
        mode: 'manual',
        thinking: 'low',
        workspaceId: null,
      }, frame => {
        if (frame.type === 'delta' && typeof frame.text === 'string') text += frame.text;
        if (frame.type === 'error' && typeof frame.message === 'string') failure = frame.message;
        if (frame.type !== 'agent-tool') return;
        const tool = frame.tool as { id?: unknown; name?: unknown; effect?: unknown; state?: unknown } | undefined;
        if (typeof tool?.id !== 'string' || typeof tool.name !== 'string') return;
        tools.add(tool.name);
        if (tool.state === 'proposed') setFirstRunPending({ id: tool.id, name: tool.name, effect: typeof tool.effect === 'string' ? tool.effect : '' });
        if (tool.state === 'done' || tool.state === 'error' || tool.state === 'denied') setFirstRunPending(null);
      });
      if (expired) return;
      if (failure) throw new Error(failure);
      const file = await api.get<{ text?: string }>(`/api/files/preview?sessionId=${encodeURIComponent(prepared.sessionId)}&path=hello.txt`);
      const after = file.text ?? '';
      if (!after || after === prepared.before) throw new Error('The assistant answered but did not change hello.txt. Open Chat and try again.');
      setFirstRun({ folder: prepared.folder, before: prepared.before, after, changed: true, tools: [...tools], text: text.trim() });
    }
    catch (e) { if (!expired) setFirstRunError(e instanceof Error ? e.message : 'The coding assistant could not be tried.'); }
    finally { if (timer) clearTimeout(timer); setFirstRunBusy(false); setFirstRunPending(null); }
  }

  async function decideFirstRun(decision: 'approve' | 'deny') {
    if (!firstRunPending || !firstRunSession) return;
    const tool = firstRunPending;
    setFirstRunPending(null);
    setFirstRunError('');
    try { await api.post('/api/chat/approval', { sessionId: firstRunSession, toolId: tool.id, decision }); }
    catch (e) {
      setFirstRunError(e instanceof Error ? e.message : 'The answer could not be delivered.');
      await api.post('/api/chat/stop', { sessionId: firstRunSession }).catch(() => {});
    }
  }

  async function load(clearError = true) {
    try { setState(await api.get<ToolsState>('/api/agent/tools')); if (clearError) setError(''); }
    catch (e) { if (clearError) setError(e instanceof Error ? e.message : 'The tool list could not be loaded.'); }
  }
  /* A workspace removed while this panel is open has already cleared its tools in the host;
     read them again instead of keeping rows that point at the old id. */
  useEffect(() => { if (!preview) void load(); }, [preview, workspaces.length]);
  /* What the instructions switch would read from the project this chat has open:
     the files and their sizes, never their text. */
  useEffect(() => {
    if (preview) return;
    let live = true;
    void (async () => {
      try {
        const found = activeWorkspace
          ? await api.get<InstructionsFound>(`/api/agent/instructions?workspace=${encodeURIComponent(activeWorkspace)}`)
          : { folder: null, files: [] };
        if (live) setInstructions(found);
      } catch { if (live) setInstructions(null); }
    })();
    return () => { live = false; };
  }, [preview, activeWorkspace]);
  async function save(change: Record<string, unknown>) {
    if (preview) return;
    setBusy(true);
    try { setState(await api.put<ToolsState>('/api/agent/tools', change)); setError(''); }
    catch (e) { setError(e instanceof Error ? e.message : 'The change could not be saved.'); void load(false); }
    finally { setBusy(false); }
  }
  const toggle = (id: string, on: boolean) => {
    setState(s => s && { ...s, groups: s.groups.map(g => g.id === id ? { ...g, enabled: on } : g) });
    void save({ groups: { [id]: on } });
  };

  /** Try a server or a key without saving it: the answer stays beside the row that was tested. */
  async function test({ at, ...body }: { at: string; kind: 'server' | 'search'; address?: string; args?: string[]; provider?: string; key?: string }) {
    setProbe({ at, state: 'running', text: tr('Checking…') });
    try {
      const result = await api.post<{ summary: string }>('/api/agent/tools/test', body);
      setProbe({ at, state: 'ok', text: tr(result.summary) });
    } catch (e) {
      setProbe({ at, state: 'error', text: e instanceof Error ? e.message : tr('The test failed.') });
    }
  }
  const probeLine = (at: string) => probe?.at === at ? <p className="small" role={probe.state === 'error' ? 'alert' : 'status'} style={{ color: probe.state === 'error' ? 'var(--danger, #b3261e)' : 'var(--ns-ink-muted)' }}>{probe.text}</p> : null;

  async function addServer(entry: DiscoverServer) {
    if (preview) return;
    setDiscoverBusy(entry.id);
    setError('');
    try {
      setState(await api.post<ToolsState>('/api/agent/tools/custom', { name: entry.name, about: entry.description, kind: 'server', address: entry.command, args: entry.args, enabled: false }));
      pushToast('success', tr('Server added'), tr('It is off until you turn it on in Your own tools.'));
    } catch (e) { setError(e instanceof Error ? e.message : 'The tool could not be added.'); }
    finally { setDiscoverBusy(null); }
  }

  /** Reads the server's page on mcpservers.org and opens the editor with what the page says: the person saves it. */
  async function addFromSite() {
    if (preview)
      return;
    setDirectoryBusy(true);
    setError('');
    try {
      const found = await api.get<DirectoryServer>(`/api/mcp/directory?url=${encodeURIComponent(directoryUrl.trim())}`);
      setFormError('');
      setDraft({ name: found.name, about: found.description || found.name, kind: 'server', instructions: '', command: '', address: found.command || found.address, args: found.args.join('\n'), onlyIn: null });
    }
    catch (e) { setError(e instanceof Error ? e.message : 'The page could not be read.'); }
    finally { setDirectoryBusy(false); }
  }
  async function submit() {
    if (!draft) return;
    if (!/^[A-Za-z][A-Za-z0-9 _-]{0,39}$/.test(draft.name.trim())) { setFormError('Give the tool a short name: letters, numbers, spaces or hyphens.'); return; }
    if (!draft.about.trim()) { setFormError('Say what the tool does, in a sentence. The assistant reads this to decide when to use it.'); return; }
    if (draft.kind === 'instructions' && !draft.instructions.trim()) { setFormError('Write the instructions the assistant should follow when it uses this tool.'); return; }
    if (draft.kind === 'command' && !draft.command.trim()) { setFormError('Enter the command to run.'); return; }
    if (draft.kind === 'server' && !draft.address.trim()) { setFormError('Enter the tool server’s web address, or the program that starts it.'); return; }
    setBusy(true);
    try {
      const body = { name: draft.name.trim(), about: draft.about.trim(), kind: draft.kind, instructions: draft.instructions, command: draft.command.trim(), address: draft.address.trim(), args: draft.args.split('\n').map(a => a.trim()).filter(Boolean), onlyIn: draft.kind === 'instructions' ? null : draft.onlyIn };
      setState(draft.id ? await api.patch<ToolsState>(`/api/agent/tools/custom/${encodeURIComponent(draft.id)}`, body) : await api.post<ToolsState>('/api/agent/tools/custom', body));
      setDraft(null); setFormError('');
    } catch (e) { setFormError(e instanceof Error ? e.message : 'The tool could not be saved.'); }
    finally { setBusy(false); }
  }

  if (!state) return <div className="stack stack--lg settings-models">{error ? <ErrorNotice message={tr(error)} onRetry={() => void load()} /> : <p className="small muted">{tr('Loading the tool list…')}</p>}</div>;
  const keyed = state.search.provider !== 'builtin';
  const recommendedCoding = state.checksAfterEdit && state.lspDiagnostics && state.visualCheck && state.helperWorktrees && state.helperCommits;
  const active = [
    ...state.groups.filter(g => g.enabled && usableHere(g.onlyIn)).map(g => ({ id: g.id, label: tr(g.name), about: tr(g.about) + (g.onlyIn ? ` · ${tr('Only in {0}', [workspaceName(g.onlyIn)])}` : '') })),
    ...(state.browser.enabled && usableHere(state.browser.onlyIn) ? [{ id: 'browser', label: tr('Web browser'), about: tr('Open pages, click and type in your browser.') + (state.browser.onlyIn ? ` · ${tr('Only in {0}', [workspaceName(state.browser.onlyIn)])}` : '') }] : []),
    ...state.custom.filter(t => t.enabled && usableHere(t.onlyIn)).map(t => ({ id: t.id, label: tr(t.name), about: tr(t.about) + (t.onlyIn ? ` · ${tr('Only in {0}', [workspaceName(t.onlyIn)])}` : '') })),
  ];
  /* Only what this workspace can use: a tool narrowed to another one is not on here,
     and counting it would leave the summary with a row and no badges. */
  const own = state.custom.filter(t => t.enabled && usableHere(t.onlyIn));
  /* What asks first in Manual mode, and what can act: the same groups the approval gate treats as sensitive,
     plus the browser and the person's own commands and tool servers, as far as this workspace can reach them. */
  const sensitive = [
    ...state.groups.filter(g => g.enabled && g.asks && usableHere(g.onlyIn)).map(g => g.id),
    ...(state.browser.enabled && usableHere(state.browser.onlyIn) ? ['browser'] : []),
    ...(state.webWithoutAsking ? ['webWithoutAsking'] : []),
    ...own.filter(t => t.kind !== 'instructions').map(t => t.id),
  ];
  const stopSensitive = () => {
    if (busy || !sensitive.length) return;
    const groups = Object.fromEntries(state.groups.filter(g => g.asks && usableHere(g.onlyIn)).map(g => [g.id, false]));
    const custom = Object.fromEntries(own.filter(t => t.kind !== 'instructions').map(t => [t.id, false]));
    void save({
      groups,
      ...(state.browser.enabled && usableHere(state.browser.onlyIn) ? { browser: { enabled: false } } : {}),
      ...(state.webWithoutAsking ? { webWithoutAsking: false } : {}),
      ...(Object.keys(custom).length ? { custom } : {}),
    });
  };

  return <div className="stack stack--lg settings-tools">
    <section className="settings-section">
      <div className="section-toolbar">
        <h2 className="h4" style={{ marginBottom: 0 }}>{tr('First run')}</h2>
        <Btn size="sm" variant="primary" disabled={firstRunBusy || !!firstRunPending || !!preview} onClick={() => void tryAgent()}>{tr(firstRunBusy ? 'Running…' : firstRunPending ? 'Waiting for you' : 'Try the agent')}</Btn>
      </div>
      <div className="ns-card">
        <p className="small muted">{tr('Creates a small example folder, asks the assistant for one change, and shows the file before and after. It uses a local model only, never an API model. Nothing is changed until you approve the change.')}</p>
        {firstRunError ? <ErrorNotice message={tr(firstRunError)} /> : null}
        {firstRunPending ? <div className="stack">
          <p className="small"><strong>{tr('Waiting for you')}</strong> {tr('The assistant wants to use {0}: {1}', [firstRunPending.name, firstRunPending.effect])}</p>
          <div className="row">
            <Btn size="sm" variant="primary" onClick={() => void decideFirstRun('approve')}>{tr('Approve')}</Btn>
            <Btn size="sm" onClick={() => void decideFirstRun('deny')}>{tr('Deny')}</Btn>
          </div>
        </div> : null}
        {firstRun ? <div className="stack">
          <p className="small"><strong>{tr('Folder')}</strong> <code>{firstRun.folder}</code></p>
          <p className="small"><strong>{tr('Tools used')}</strong> {firstRun.tools.length ? firstRun.tools.join(', ') : tr('None')}</p>
          <p className="small"><strong>{tr('Before')}</strong></p>
          <pre className="small" style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{firstRun.before}</pre>
          <p className="small"><strong>{tr('After')}</strong></p>
          <pre className="small" style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{firstRun.after}</pre>
          {firstRun.text ? <p className="small muted">{firstRun.text}</p> : null}
        </div> : null}
      </div>
    </section>
    <section className="settings-section">
      <div className="section-toolbar">
        <h2 className="h4" style={{ marginBottom: 0 }}>{tr('What the assistant can do now')}</h2>
        {sensitive.length
          ? <Btn size="sm" disabled={busy || !!preview} onClick={stopSensitive}>{tr('Turn off sensitive tools')}</Btn>
          : <span className="small muted">{tr('Sensitive tools are off')}</span>}
      </div>
      <div className="ns-card">
        {active.length
          ? <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              {active.map(item => <span key={item.id} className="ns-badge" title={item.about}>{item.label}</span>)}
            </div>
          : <p className="small muted">{tr('No tools are on: the assistant can answer, but it cannot run commands, read files or search the web.')}</p>}
        {sensitive.length ? <p className="small muted" style={{ marginTop: 10 }}>{tr('The button turns off commands, file changes, background jobs, web pages, web search, the browser and your own command or tool servers. Nothing is deleted, and you can turn each one back on below.')}</p> : null}
      </div>
    </section>
    <div><h2 className="h3">{tr('Tools')}</h2><p className="small muted settings-models__intro">{tr('Choose what the assistant may use in your chats. A change applies from your next message. In Manual mode, anything that changes your computer still asks you first.')}</p></div>
    {error ? <ErrorNotice message={tr(error)} onRetry={() => void load()} /> : null}
    <section className="settings-section">
      <div className="ns-card">
        <Field label={tr('Recommended coding tools')} hint={tr('Turns on editor diagnostics, automatic visual check, helper worktrees and helper commits, and keeps the project checks on. Nothing is turned off, and you can switch each one off later.')}>
          {recommendedCoding
            ? <span className="small muted">{tr('On')}</span>
            : <Btn size="sm" disabled={busy || !!preview} onClick={() => void save(RECOMMENDED_CODING)}>{tr('Turn on')}</Btn>}
        </Field>
      </div>
    </section>
    {AREAS.map(area => {
      const groups = state.groups.filter(g => g.area === area.id);
      return <section className="settings-section" key={area.id}>
      <Collapse id={`area:${area.id}`} title={area.title} summary={`${groups.filter(g => g.enabled).length}/${groups.length}`}>
        {groups.map(g => <Fragment key={g.id}>
          <Field label={tr(g.name)} hint={tr(g.about)}>
            <div className="row">
              <Help title="About these tools" name={tr(g.name)}>
                <div className="help-copy">
                  <p>{tr("This group gives the assistant a set of related abilities in a chat. It does nothing until you turn the group on.")}</p>
                  <p><strong>{tr("What it does")}</strong><br/>{tr(g.about)}</p>
                  <p><strong>{tr("How to use it")}</strong><br/>{tr("The assistant uses it when it fits the task. Use the switch to turn it on or off.")}</p>
                  {g.asks ? <p className="xs muted">{tr("In Manual mode it asks before it changes anything.")}</p> : null}
                </div>
              </Help>
              <button className="ns-toggle" role="switch" aria-checked={g.enabled} aria-label={tr(g.name)} disabled={busy} onClick={() => toggle(g.id, !g.enabled)} />
            </div>
          </Field>
          {g.asks ? <div className="input-field settings-tools__scope"><span>{tr('Available in')}</span><Select ariaLabel={tr('Available in')} value={g.onlyIn ?? 'all'} options={[{ value: 'all', label: tr('All workspaces') }, ...workspaces.map(w => ({ value: w.id, label: w.name }))]} disabled={busy} onChange={value => void save({ onlyIn: { [g.id]: value === 'all' ? null : value } })} /></div> : null}
        </Fragment>)}
      </Collapse>
    </section>;
    })}

    <section className="settings-section">
      <Collapse id="project-instructions" title="Project instructions" summary={tr(state.projectInstructions ? 'On' : 'Off')}>
        <Field label={tr('Read the project’s own instructions')} hint={tr('The assistant reads AGENTS.md and CLAUDE.md from the project folder, up to 64 KB. It reads them only in that folder, never in a chat outside a project.')}>
          <button className="ns-toggle" role="switch" aria-checked={state.projectInstructions} aria-label={tr('Read the project’s own instructions')} disabled={busy} onClick={() => void save({ projectInstructions: !state.projectInstructions })} />
        </Field>
        {instructions ? <p className="small muted" data-project-instructions>
          {instructions.folder
            ? instructions.files.length
              ? <>{tr('Found {0}.', [instructions.files.map(f => `${f.name} (${fileSize(f.bytes / 1024)})`).join(', ')])}{instructions.files.some(f => f.clipped) ? ` ${tr('Only the first 64 KB of {0} is read.', [instructions.files.filter(f => f.clipped).map(f => f.name).join(', ')])}` : null}</>
              : tr('No AGENTS.md or CLAUDE.md in this project.')
            : tr('Open a project folder to see its AGENTS.md or CLAUDE.md here.')}
        </p> : null}
      </Collapse>
    </section>

    <section className="settings-section">
      <Collapse id="project-checks" title="Project checks" summary={tr(state.checksAfterEdit ? 'On' : 'Off')}>
        <Field label={tr('Run the project’s checks after an edit')} hint={tr('After the assistant changes a file, run the checks your project already defines. On unless you turn it off.')}>
          <button className="ns-toggle" role="switch" aria-checked={state.checksAfterEdit} aria-label={tr('Run the project’s checks after an edit')} disabled={busy} onClick={() => void save({ checksAfterEdit: !state.checksAfterEdit })} />
        </Field>
      </Collapse>
    </section>

    <section className="settings-section">
      <Collapse id="editor-diagnostics" title="Editor diagnostics" summary={tr(state.lspDiagnostics ? 'On' : 'Off')}>
        <Field label={tr('Show editor errors after an edit')} hint={tr('After the assistant changes a TypeScript, JavaScript or Python file, the editor checks it and shows the errors. For Python it uses pylsp or pyright when one is installed. Off unless you turn it on.')}>
          <button className="ns-toggle" role="switch" aria-checked={state.lspDiagnostics} aria-label={tr('Show editor errors after an edit')} disabled={busy} onClick={() => void save({ lspDiagnostics: !state.lspDiagnostics })} />
        </Field>
      </Collapse>
    </section>

    <section className="settings-section">
      <Collapse id="visual-check" title="Automatic visual check" summary={tr(state.visualCheck ? 'On' : 'Off')}>
        <Field label={tr('Take a before and after picture of UI changes')} hint={tr('After the assistant changes a style or a page file, Nostroma takes a before and after picture of the project page in the browser and adds both to the turn. Off unless you turn it on. It needs Chrome or Edge on this computer.')}>
          <button className="ns-toggle" role="switch" aria-checked={state.visualCheck} aria-label={tr('Take a before and after picture of UI changes')} disabled={busy} onClick={() => void save({ visualCheck: !state.visualCheck })} />
        </Field>
      </Collapse>
    </section>

    <section className="settings-section">
      <Collapse id="helper-worktrees" title="Helper worktrees" summary={tr(state.helperWorktrees ? 'On' : 'Off')}>
        <Field label={tr('Give each helper its own worktree')} hint={tr('When a turn starts helpers, each helper works in its own git worktree and branch, so their changes stay apart from the project and from each other. You then choose which helper’s changes to keep. Off unless you turn it on. It needs git and a clean project folder.')}>
          <button className="ns-toggle" role="switch" aria-checked={state.helperWorktrees} aria-label={tr('Give each helper its own worktree')} disabled={busy} onClick={() => void save({ helperWorktrees: !state.helperWorktrees })} />
        </Field>
      </Collapse>
      <Collapse id="helper-commits" title="Helper commits" summary={tr(state.helperCommits ? 'On' : 'Off')}>
        <Field label={tr('Commit each helper’s work on its branch')} hint={tr('When helper worktrees are on, Nostroma commits the helper’s changes on its own branch when the helper finishes. Off unless you turn it on. A helper with no changes makes no commit, and a commit that fails leaves the files uncommitted.')}>
          <button className="ns-toggle" role="switch" aria-checked={state.helperCommits} aria-label={tr('Commit each helper’s work on its branch')} disabled={busy} onClick={() => void save({ helperCommits: !state.helperCommits })} />
        </Field>
      </Collapse>
    </section>

    <section className="settings-section">
      <Collapse id="structured-plans" title={tr('Structured plans')} summary={tr(state.structuredPlan ? 'On' : 'Off')}>
        <Field label={tr('Write and update a structured plan')} hint={tr('The assistant can create a plan and mark its steps as it works. Off unless you turn it on. Manual asks before the plan changes; Plan mode refuses it.')}>
          <button className="ns-toggle" role="switch" aria-checked={state.structuredPlan} aria-label={tr('Write and update a structured plan')} disabled={busy} onClick={() => void save({ structuredPlan: !state.structuredPlan })} />
        </Field>
      </Collapse>
    </section>

    <section className="settings-section">
      <Collapse id="turn-review" title="Review after each turn" summary={tr(state.reviewTurn ? 'On' : 'Off')}>
        <Field label={tr('Review after each turn')} hint={tr('At the end of an answer, the assistant checks whether something is worth keeping. It can suggest a memory or a skill; nothing is saved until you press Save.')}>
          <button className="ns-toggle" role="switch" aria-checked={state.reviewTurn} aria-label={tr('Review after each turn')} disabled={busy} onClick={() => void save({ reviewTurn: !state.reviewTurn })} />
        </Field>
      </Collapse>
    </section>

    <section className="settings-section">
      <Collapse id="search" title="Web search" summary={tr(SEARCH_CHOICES.find(choice => choice.value === state.search.provider)?.label ?? state.search.provider)}>
        <Field label={tr('Where results come from')} hint={tr(keyed ? 'Searches use your own account with this service.' : 'Results come from DuckDuckGo, or from Bing when DuckDuckGo is busy. You do not need an account or a key.')}>
          <Select ariaLabel={tr('Where results come from')} value={state.search.provider} options={SEARCH_CHOICES} onChange={value => { setKey(''); void save({ search: { provider: value } }); }} />
        </Field>
        {keyed ? <Field label={tr('Your key')} hint={tr(state.search.keySet ? 'A key is saved on this computer. Enter a new one to replace it.' : 'Saved on this computer only. Nostroma never shows it again.')}>
          <div className="row">
            <input className="ns-input" style={{ width: 190 }} type="password" aria-label={tr('Your key')} autoComplete="new-password" spellCheck={false} placeholder={tr(state.search.keySet ? 'Leave blank to keep the saved key' : 'Paste your key')} value={key} onChange={e => setKey(e.target.value)} />
            <Btn size="sm" disabled={busy || !key.trim()} onClick={() => { void save({ search: { provider: state.search.provider, key: key.trim() } }); setKey(''); pushToast('success', tr('Key saved')); }}>{tr('Save key')}</Btn>
            <Btn size="sm" disabled={busy || (probe?.at === 'search' && probe.state === 'running') || (!key.trim() && !state.search.keySet)} onClick={() => void test({ at: 'search', kind: 'search', provider: state.search.provider, ...(key.trim() ? { key: key.trim() } : {}) })}>{tr('Check')}</Btn>
          </div>
        </Field> : null}
        {probeLine('search')}
        <Field label={tr('Let the assistant search the web without asking')} hint={tr('In Manual mode the assistant asks once per chat before it searches the web or opens a web page. Turn this on to skip that question.')}>
          <button className="ns-toggle" role="switch" aria-checked={state.webWithoutAsking} aria-label={tr('Let the assistant search the web without asking')} disabled={busy} onClick={() => void save({ webWithoutAsking: !state.webWithoutAsking })} />
        </Field>
      </Collapse>
    </section>

    <section className="settings-section">
      <Collapse id="browser" title="Web browser" summary={state.browser.found ? tr(state.browser.enabled ? 'On' : 'Off') : tr('Not found')}>
        <Field label={tr('Use a web browser')} hint={state.browser.found ? tr('The assistant can open pages, click and type in {0}. In Manual mode every action asks first.', [state.browser.name ?? tr('your browser')]) : tr(state.browser.missing === 'component' ? 'The browser tool is not part of this installation.' : 'Chrome or Edge was not found on this computer. Install one, then come back and turn this on.')}>
          <button className="ns-toggle" role="switch" aria-checked={state.browser.enabled && state.browser.found} aria-label={tr('Use a web browser')} disabled={busy || !state.browser.found} onClick={() => void save({ browser: { enabled: !state.browser.enabled } })} />
        </Field>
        <div className="input-field" style={{ marginTop: 8 }}><span>{tr('Available in')}</span><Select ariaLabel={tr('Available in')} value={state.browser.onlyIn ?? 'all'} options={[{ value: 'all', label: tr('All workspaces') }, ...workspaces.map(w => ({ value: w.id, label: w.name }))]} disabled={busy} onChange={value => void save({ onlyIn: { browser: value === 'all' ? null : value } })} /></div>
      </Collapse>
    </section>

    <section className="settings-section">
      <Collapse id="custom" title="Your own tools" summary={`${state.custom.filter(t => t.enabled).length}/${state.custom.length}`}>
      <p className="small muted" style={{ marginBottom: 10 }}>{tr('Teach the assistant something new: give it instructions to follow, a command to run, or connect a tool server. Commands and servers ask first in Manual mode.')}</p>
      <div style={{ marginTop: 16 }}>
        <h3 className="h4" style={{ marginBottom: 6 }}>{tr('Recommended MCP servers')}</h3>
        <p className="small muted" style={{ marginBottom: 10 }}>{tr('A short list we checked. Nothing starts until you turn it on.')}</p>
        <div className="ns-card ns-card--flush">
          {DISCOVER_SERVERS.map(entry => {
            const added = state.custom.some(t => t.name.toLowerCase() === entry.name.toLowerCase());
            return <Field key={entry.id} label={entry.name} hint={<>{tr(entry.description)}<br/><code className="xs">{entry.command} {entry.args.join(' ')}</code> <span className="muted">· {tr('Requires {0}', [tr(entry.requires)])}</span>{entry.note ? <><br/><span className="xs muted">{tr(entry.note)}</span></> : null}</>}>
              <div className="row">
                <Help title="About this MCP server" name={entry.name}>
                  <div className="help-copy">
                    <p>{tr("An MCP server is a separate program or web service that gives the assistant tools.")}</p>
                    <p><strong>{tr("What it does")}</strong><br/>{tr(entry.description)}</p>
                    <p><strong>{tr("How to use it")}</strong><br/>{tr("Add this server first, then turn it on and enable Tools in a chat. It stays off until you do.")}</p>
                    <p className="xs muted">{tr("In Manual mode it asks before it changes anything.")}</p>
                    <p className="xs muted">{tr("Requires {0}", [tr(entry.requires)])}</p>
                    <p className="xs muted"><code>{entry.command} {entry.args.join(' ')}</code></p>
                    {entry.note ? <p className="xs muted">{tr(entry.note)}</p> : null}
                  </div>
                </Help>
                {added ? <span className="small muted">{tr('Added')}</span> : <Btn size="sm" disabled={busy || discoverBusy !== null || !!preview} onClick={() => void addServer(entry)}>{tr('Add')}</Btn>}
              </div>
            </Field>;
          })}
        </div>
      </div>
      <div style={{ marginTop: 16 }}>
        <h3 className="h4" style={{ marginBottom: 6 }}><a href="https://mcpservers.org/" target="_blank" rel="noreferrer noopener" onClick={event => { event.preventDefault(); void openExternal('https://mcpservers.org/'); }}>mcpservers.org</a></h3>
        <p className="small muted" style={{ marginBottom: 10 }}>{tr("Add this server first, then turn it on and enable Tools in a chat. It stays off until you do.")}</p>
        <div className="row" style={{ gap: 8 }}>
          <input className="ns-input" type="url" aria-label={tr("Server URL")} placeholder="https://mcpservers.org/servers/playwright-mcp-server" value={directoryUrl} spellCheck={false} onChange={e => setDirectoryUrl(e.target.value)}/>
          <Btn size="sm" disabled={busy || directoryBusy || !!preview || !directoryUrl.trim()} onClick={() => void addFromSite()}>{tr('Add')}</Btn>
        </div>
      </div>
      {state.custom.length ? <div className="ns-card ns-card--flush">
        {state.custom.map(t => <Fragment key={t.id}>
          <Field label={tr(t.name)} hint={<>{tr(t.about)} <span className="muted">· {tr(KIND_NAMES[t.kind])}</span>{t.onlyIn ? <><br/><span className="xs muted">{tr('Only in {0}', [workspaceName(t.onlyIn)])}</span></> : null}</>}>
          <div className="row">
            <Help title="About this tool" name={t.name}>
              <div className="help-copy">
                <p>{tr("A tool gives the assistant one ability in a chat. It does nothing until you turn it on.")}</p>
                <p><strong>{tr("What it does")}</strong><br/>{tr(t.about)}</p>
                <p><strong>{tr("How it works")}</strong><br/>{tr(KIND_EXPLANATIONS[t.kind])}</p>
                <p><strong>{tr("How to use it")}</strong><br/>{tr("The assistant uses it when it fits the task. Use the switch to turn it on or off.")}</p>
                {t.kind !== 'instructions' ? <p className="xs muted">{tr("In Manual mode it asks before it changes anything.")}</p> : null}
                {t.kind === 'command' && t.command ? <p className="xs muted"><code>{t.command}</code></p> : null}
                {t.kind === 'server' && t.address ? <p className="xs muted"><code>{t.address}{(t.args ?? []).length ? ` ${(t.args ?? []).join(' ')}` : ''}</code></p> : null}
              </div>
            </Help>            <Btn size="sm" disabled={busy} onClick={() => { setFormError(''); setProbe(null); setDraft({ id: t.id, name: t.name, about: t.about, kind: t.kind, instructions: t.instructions ?? '', command: t.command ?? '', address: t.address ?? '', args: (t.args ?? []).join('\n'), onlyIn: t.onlyIn ?? null }); }}>{tr('Edit')}</Btn>
            {t.kind === 'server' ? <Btn size="sm" disabled={busy || (probe?.at === `tool:${t.id}` && probe.state === 'running') || !t.address} onClick={() => void test({ at: `tool:${t.id}`, kind: 'server', address: t.address ?? '', args: t.args ?? [] })}>{tr('Check')}</Btn> : null}
            <Btn size="sm" disabled={busy} onClick={() => setRemove(t)}>{tr('Remove')}</Btn>
            <button className="ns-toggle" role="switch" aria-checked={t.enabled} aria-label={tr(t.name)} disabled={busy} onClick={() => void save({ custom: { [t.id]: !t.enabled } })} />
          </div>
          </Field>
          {probeLine(`tool:${t.id}`)}
        </Fragment>)}
      </div> : <div className="provider-empty"><Icon name="tool" size={26} /><strong>{tr('No tools of your own yet')}</strong><p className="small muted">{tr('For example: “Write release notes in our house style”, or a command that checks your website is up.')}</p></div>}
      <div style={{ marginTop: 12 }}><Btn icon="plus" block onClick={() => { setFormError(''); setProbe(null); setDraft(blank()); }}>{tr('Add a tool')}</Btn></div>
      </Collapse>
    </section>

    <Dialog open={draft !== null} title={tr(draft?.id ? 'Edit tool' : 'Add a tool')} compact onClose={() => setDraft(null)} actions={<><Btn onClick={() => setDraft(null)}>{tr('Cancel')}</Btn><Btn variant="primary" disabled={busy} onClick={() => void submit()}>{tr('Save tool')}</Btn></>}>
      {draft ? <div className="stack">
        <label className="input-field" data-tool-field="name"><span>{tr('Name')}</span><input className="ns-input" aria-label={tr('Name')} value={draft.name} placeholder={tr('For example: Release notes')} spellCheck={false} onChange={e => setDraft({ ...draft, name: e.target.value })} /></label>
        <label className="input-field" data-tool-field="about"><span>{tr('What it does')}</span><input className="ns-input" aria-label={tr('What it does')} value={draft.about} placeholder={tr('One sentence. The assistant reads it to decide when to use the tool.')} onChange={e => setDraft({ ...draft, about: e.target.value })} /></label>
        <div className="input-field" data-tool-field="kind"><span>{tr('How it works')}</span><Select ariaLabel={tr('How it works')} value={draft.kind} options={KIND_CHOICES} onChange={value => setDraft({ ...draft, kind: value as Draft['kind'] })} /></div>
        {draft.kind !== 'instructions' ? <div className="input-field" data-tool-field="scope"><span>{tr('Available in')}</span><Select ariaLabel={tr('Available in')} value={draft.onlyIn ?? 'all'} options={[{ value: 'all', label: tr('All workspaces') }, ...workspaces.map(w => ({ value: w.id, label: w.name }))]} onChange={value => setDraft({ ...draft, onlyIn: value === 'all' ? null : value })} /></div> : null}
        {draft.kind === 'instructions' ? <label className="input-field" data-tool-field="instructions"><span>{tr('Instructions')}</span><textarea className="ns-input" rows={6} aria-label={tr('Instructions')} value={draft.instructions} placeholder={tr('Write what the assistant should do when it uses this tool.')} onChange={e => setDraft({ ...draft, instructions: e.target.value })} /></label> : null}
        {draft.kind === 'command' ? <>
          <label className="input-field" data-tool-field="command"><span>{tr('Command to run')}</span><input className="ns-input" aria-label={tr('Command to run')} value={draft.command} placeholder={tr('For example: curl -I https://example.com')} spellCheck={false} onChange={e => setDraft({ ...draft, command: e.target.value })} /></label>
          <p className="small muted">{tr('The assistant can pass text to the command. The command reads it from the NOSTROMA_INPUT setting. Its printed output goes back to the assistant.')}</p>
        </> : null}
        {draft.kind === 'server' ? <>
          <label className="input-field" data-tool-field="address"><span>{tr('Web address or program')}</span><input className="ns-input" aria-label={tr('Web address or program')} value={draft.address} placeholder={tr('https://… or the program that starts the server')} spellCheck={false} onChange={e => setDraft({ ...draft, address: e.target.value })} /></label>
          <label className="input-field" data-tool-field="args"><span>{tr('Extra settings for the program ')}<span className="muted">{tr('(optional, one per line)')}</span></span><textarea className="ns-input" rows={3} aria-label={tr('Extra settings for the program')} value={draft.args} spellCheck={false} onChange={e => setDraft({ ...draft, args: e.target.value })} /></label>
          <div className="row"><Btn size="sm" disabled={busy || (probe?.at === 'draft' && probe.state === 'running') || !draft.address.trim()} onClick={() => void test({ at: 'draft', kind: 'server', address: draft.address.trim(), args: draft.args.split('\n').map(a => a.trim()).filter(Boolean) })}>{tr('Check')}</Btn></div>
          {probeLine('draft')}
        </> : null}
        {formError ? <p className="small" role="alert" style={{ color: 'var(--danger, #b3261e)' }}>{tr(formError)}</p> : null}
      </div> : null}
    </Dialog>
    <Dialog open={remove !== null} title={tr('Remove this tool?')} compact onClose={() => setRemove(null)} actions={<><Btn onClick={() => setRemove(null)}>{tr('Keep it')}</Btn><Btn variant="primary" onClick={() => { const id = remove!.id; setRemove(null); void (async () => { try { setState(await api.del<ToolsState>(`/api/agent/tools/custom/${encodeURIComponent(id)}`)); } catch (e) { setError(e instanceof Error ? e.message : 'The tool could not be removed.'); } })(); }}>{tr('Remove')}</Btn></>}>
      <p>{remove ? tr('“{0}” will no longer be available to the assistant.', [remove.name]) : null}</p>
    </Dialog>
  </div>;
}
