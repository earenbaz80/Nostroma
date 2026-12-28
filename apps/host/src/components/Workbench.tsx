import { localeTag, tr } from '../lib/i18n';
import { checkWholeNumber, numberProblem } from '../lib/number-field';
import { api, getBytes, postStream } from '../lib/client';
import { addGithubWorkspace, addWorkspace, pickWorkspace, replaceWorkspace, saveEngine, setActiveWorkspace, useStore } from '../lib/store';
import { openExternal } from '../lib/open-external';
import { plainFailureText } from '../lib/plain-errors';
import { useNative } from '../lib/native';
import { Brand } from './Brand';
import { Btn, Dialog, Icon, IconBtn, Select, type IconName } from './ui';
import type { Workspace, WorkspaceFile } from '../lib/types';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { OPEN_IN_FILES, OPEN_IN_SANDBOX, OPEN_TERMINAL, RUN_IN_TERMINAL, locateInWorkspaces, openInFiles, sandboxDocument, type FilesOpen, type SandboxOpen, type TerminalRun } from '../lib/workbench-bridge';
import { checkOutcome, publishCheckRun } from '../lib/check-run';
import { markConsoleSeen, useLiveConsole, withSandboxConsole } from '../lib/sandbox-console';
import { Nono } from './Nono';
import { isLiveAnswer, isLivePlace, liveState, previewAddress, projectPath, sameDocument, type LiveState } from '../lib/live-frame';
import { publishSandboxAlert, setSandboxOpener } from '../lib/sandbox-alerts';
import { publishColumnWidth, storedColumnWidth, workbenchCeiling, WORKBENCH_COLUMN } from '../lib/column-width';
import { measureFrame } from '../lib/overlay-place';
import { firstLook, followsProject, LIVE_KEY, rememberPage, savedPage, watchPage, type PageWatch } from '../lib/live-open';
import { SandboxConsole, useLiveLogs } from './SandboxConsole';

/**
 * The Workbench: a right-side dock with the small local tools that are useful
 * beside a conversation. It stays out of the way until the person opens it,
 * and every pane works against the host (the sandbox is an isolated frame).
 */
const OPEN_EVENT = 'nostroma:open-workbench';
const TOGGLE_EVENT = 'nostroma:toggle-workbench';
const STORE_KEY = 'nostroma.workbench.v1';
const SANDBOX_KEY = 'nostroma.workbench.sandbox.v1';
const TERM_KEY = 'nostroma.workbench.terminal.v1';
const MIN_WIDTH = WORKBENCH_COLUMN.min;
const MAX_WIDTH = WORKBENCH_COLUMN.max;
const WIDTH_STEP = 24;
/* The conversation keeps this much of the window when the dock is dragged all the
   way: Freebuff's own panel stops at `100vw - 48px`, and this is the same strip,
   measured from where the conversation starts rather than from the window. */
const CHAT_STRIP = 48;
/* Below this the conversation is no longer a column: the composer alone asks for about 320 CSS pixels, and squeezed
   its parts painted over each other. The stylesheet empties the strip while this attribute is on `.app`.
   In the page's own pixels, not the screen's: "Interface size" changes what a pixel is worth, and at 125% a strip
   measured on the screen hid the chat at the dock's default width, where it is narrow but readable. */
const STRIP_FLOOR = 200;

type Tab = 'live' | 'terminal' | 'browser' | 'files' | 'run';
type Saved = { open?: boolean; tab?: Tab };

const TABS: { id: Tab; label: string; icon: IconName }[] = [
  { id: 'live', label: 'Live', icon: 'play' },
  { id: 'terminal', label: 'Terminal', icon: 'computer' },
  { id: 'browser', label: 'Browser', icon: 'link' },
  { id: 'files', label: 'Files', icon: 'folder' },
];

/* A Run settings pane beside the conversation, the way Google AI Studio keeps
   its model controls on the right. It writes the engine's sampling values. */
const RUN_TAB: { id: Tab; label: string; icon: IconName } = { id: 'run', label: 'Run', icon: 'sliders' };

/** Every pane, in the order the rail shows them. */
const ALL_TABS = [...TABS, RUN_TAB];

const START_CODE = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    :root { color-scheme: dark; }
    * { box-sizing: border-box; }
    html, body { height: 100%; margin: 0; }
    body {
      display: grid;
      place-items: center;
      background: #0b0803;
      color: #ffe7c2;
      font: 14px/1.5 ui-monospace, "Cascadia Code", Consolas, monospace;
    }
    .card {
      border: 2px solid #ffb000;
      padding: 26px 30px;
      text-align: center;
      box-shadow: 0 0 28px rgba(255,176,0,.28), inset 0 0 18px rgba(255,176,0,.08);
    }
    h1 { margin: 0 0 8px; font-size: 24px; letter-spacing: .18em; text-transform: uppercase; }
    p { margin: 0; color: #bf9555; font-size: 12px; letter-spacing: .08em; }
    .n { color: #ffb000; text-shadow: 0 0 14px #ffb000; }
  </style>
</head>
<body>
  <div class="card">
    <h1><span class="n">N</span>OSTROMA</h1>
    <p>live sandbox · edit the HTML</p>
  </div>
</body>
</html>`;

function readSaved(): Saved {
  try {
    const value = JSON.parse(localStorage.getItem(STORE_KEY) ?? '{}') as Saved;
    return { open: value.open === true, tab: ALL_TABS.some(t => t.id === value.tab) ? value.tab : 'live' };
  } catch {
    return { open: false, tab: 'live' };
  }
}

function storedCode(): string {
  try { return localStorage.getItem(SANDBOX_KEY) || START_CODE; } catch { return START_CODE; }
}

function terminalSession(): string {
  try {
    const saved = localStorage.getItem(TERM_KEY);
    if (saved) return saved;
    const id = crypto.randomUUID?.() ?? `term-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    localStorage.setItem(TERM_KEY, id);
    return id;
  } catch {
    return `term-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }
}

/** A repository name from a folder name, in the characters GitHub accepts. */
function repoSlug(name: string): string {
  const slug = name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64);
  return slug || 'project';
}

function addressOf(value: string): string {
  const text = value.trim();
  if (!text) return '';
  const hostPort = /^[^/\s]+:\d+(?:[/?#]|$)/.test(text);
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(text);
  if (!hostPort && scheme && !/^https?$/i.test(scheme[1])) return '';
  const withScheme = hostPort || !scheme ? `https://${text}` : text;
  try {
    const url = new URL(withScheme);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : '';
  } catch { return ''; }
}

function sizeText(kb?: number): string {
  if (!Number.isFinite(kb) || kb === undefined) return '';
  return kb < 1024 ? `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB` : `${(kb / 1024).toFixed(1)} MB`;
}

/** The widest the dock may get on this window: the window's own width less where
 *  the conversation begins and the strip it keeps. The dock is a column, so the
 *  sidebar is counted here too; a fixed ceiling stopped at 760px on a wide screen.
 *  The room is screen pixels and the width is a CSS length, so it is divided by
 *  the interface scale (workbenchCeiling). */
function widest(): number {
  const start = document.querySelector('.main')?.getBoundingClientRect().left ?? 0;
  const { scale, viewport } = measureFrame();
  return workbenchCeiling({ viewportWidth: viewport.width, start, scale, strip: CHAT_STRIP, min: MIN_WIDTH, max: MAX_WIDTH });
}

export function Workbench() {
  const [saved] = useState(readSaved);
  const [open, setOpen] = useState(saved.open);
  /* The page's errors nobody has looked at yet, from the Live strip. */
  const { unseen } = useLiveConsole();
  const [tab, setTab] = useState<Tab>(saved.tab ?? 'live');
  const tabs = ALL_TABS;
  /* null means "the width the stylesheet gives", so a window that was never
     resized keeps its responsive clamp. */
  const [width, setWidth] = useState<number | null>(() => storedColumnWidth(WORKBENCH_COLUMN));
  /* The dock's own width, measured. `width` is null while the stylesheet gives
     the size, and the separator still has to announce one before anyone drags:
     reset keeps meaning null, this only says how wide that is. */
  const [measured, setMeasured] = useState<number | null>(null);
  /* A command or a file the conversation handed over. `id` is what runs the
     hand-off once: clearing it afterwards would otherwise run it again. */
  const [pendingRun, setPendingRun] = useState<{ command: string; cwd?: string; source?: 'checks'; id: number } | null>(null);
  const [pendingFile, setPendingFile] = useState<{ path: string; cwd?: string; id: number } | null>(null);
  const [pendingSandbox, setPendingSandbox] = useState<(SandboxOpen & { id: number }) | null>(null);
  /* Bumped when the conversation asks for the sandbox console: the dock opens on
     the live tab here, and the pane unfolds its preview below. */
  const [reveal, setReveal] = useState(0);
  const rail = useRef<HTMLElement>(null);
  const drag = useRef<{ id: number; right: number } | null>(null);

  useEffect(() => setSandboxOpener(() => {
    setOpen(true);
    setTab('live');
    setReveal(value => value + 1);
  }), []);
  /* A console that closed with the dock takes its errors with it: the cue said
     there was something to read, and there is no longer a pane to read it in. */
  useEffect(() => { if (!open) publishSandboxAlert([]); }, [open]);
  const focus = useStore(s => s.focus);
  const setup = useStore(s => s.setup);
  const setupOpen = useStore(s => s.setupOpen);
  const workspaces = useStore(s => s.workspaces);
  const activeWorkspace = useStore(s => s.activeWorkspace);
  const root = (workspaces.find(w => w.id === activeWorkspace) ?? workspaces[0])?.id ?? '';
  /* Nothing of the dock belongs on screen during focus mode or setup, and a dock
     that opened itself there would be waiting when they end. */
  const hidden = focus || setupOpen || (!!setup && !setup.complete && !setup.dismissed);
  /* One face at a time: while the dock is open the stylesheet hides the chat's,
     and the dock carries its own advice. Focus mode and setup close the dock, so
     the chat's face comes back with them instead of waiting behind an attribute
     for a panel that is not on screen. */
  useEffect(() => {
    document.documentElement.toggleAttribute('data-workbench-open', open && !hidden);
    return () => document.documentElement.removeAttribute('data-workbench-open');
  }, [open, hidden]);
  /* The pages this session has already opened the dock for, kept across the dock
     closing and the project being looked at again. */
  const watched = useRef<PageWatch>(firstLook);
  const clamp = (value: number) => Math.max(MIN_WIDTH, Math.min(widest(), value));
  /* offsetWidth, not getBoundingClientRect: the whole surface is scaled, and the
     separator must report the same pixels the drag sets and min/max are written
     in. */
  const measure = () => {
    const actual = rail.current?.offsetWidth;
    if (actual) setMeasured(Math.round(actual));
  };

  useEffect(() => {
    try { localStorage.setItem(STORE_KEY, JSON.stringify({ open, tab })); } catch { /* storage is optional */ }
  }, [open, tab]);

  /* The dock is the app grid's third column, so the width is published as a
     token the grid reads; the panel itself keeps no inline width and the narrow-
     window drawer stays exactly as it was. */
  useEffect(() => { publishColumnWidth(WORKBENCH_COLUMN, width); }, [width]);

  const release = () => {
    drag.current = null;
    document.documentElement.removeAttribute('data-workbench-resizing');
  };
  useEffect(() => release, []);

  /* A window that gets narrower re-clamps the dragged width, so the chat keeps its
     floor instead of being squeezed by a width chosen on a wider screen. One
     listener for the whole life of the dock: the width is read through the state
     updater, so it does not need re-binding on every pixel of a drag.
     "Interface size" counts too: it is a `zoom` on <html>, so the same 816px is
     1.25 times wider on the screen, and a width chosen at 90% ran 232px past the
     window at 125% (the ceiling had been measured before the zoom was applied).
     The zoom is a style on the root; only a change of it re-clamps, which keeps
     the drag's own writes to --workbench-w out of it. */
  useEffect(() => {
    const fit = () => setWidth(current => (current === null ? current : clamp(current)));
    fit();
    /* The first paint can happen before the saved zoom is written: measure once more afterwards. */
    const frame = requestAnimationFrame(fit);
    let zoomed = document.documentElement.style.zoom;
    const watch = new MutationObserver(() => {
      if (document.documentElement.style.zoom === zoomed)
        return;
      zoomed = document.documentElement.style.zoom;
      fit();
    });
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
    window.addEventListener('resize', fit);
    return () => {
      cancelAnimationFrame(frame);
      watch.disconnect();
      window.removeEventListener('resize', fit);
    };
  }, []);

  /* At the dock's floor the conversation keeps a 48px strip. Nothing in the chat fits there — the composer alone asks
     for about 320px — and squeezed its parts painted over each other and past the dock's edge. The stylesheet empties
     the column while it is this narrow, and the strip keeps its background.
     Measured straight from the page instead of watched with a ResizeObserver: that one only answers at the end of a
     painting frame, and a window in the background (or behind another one) never gets one. The width of the dock, the
     sidebar and the interface zoom are all written on <html> as a style, and a window resize is its own event, so
     those three cover every way the column changes. */
  const markStrip = useCallback(() => {
    const main = document.querySelector<HTMLElement>('.app > .main');
    const app = main?.parentElement;
    const dock = rail.current?.offsetWidth ?? 0;
    if (!main || !app || !dock)
      return;
    const { scale, viewport } = measureFrame();
    const chat = (viewport.width - main.getBoundingClientRect().left - dock * scale) / scale;
    /* A value, not an empty attribute: the stylesheet matches `[data-chat-strip='true']`, like the drag one. */
    if (chat < STRIP_FLOOR)
      app.setAttribute('data-chat-strip', 'true');
    else
      app.removeAttribute('data-chat-strip');
  }, []);
  useEffect(() => {
    if (!open || hidden)
      return;
    const app = document.querySelector<HTMLElement>('.app');
    markStrip();
    const watch = new MutationObserver(markStrip);
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
    window.addEventListener('resize', markStrip);
    return () => {
      watch.disconnect();
      window.removeEventListener('resize', markStrip);
      app?.removeAttribute('data-chat-strip');
    };
  }, [open, hidden, markStrip]);

  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(OPEN_EVENT, show);
    return () => window.removeEventListener(OPEN_EVENT, show);
  }, []);

  /* The same button twice: the first press opens the dock, the second puts it
     away and leaves the conversation with the room it had. */
  useEffect(() => {
    const flip = () => setOpen(value => !value);
    window.addEventListener(TOGGLE_EVENT, flip);
    return () => window.removeEventListener(TOGGLE_EVENT, flip);
  }, []);

  /* The project's page can appear while the dock is shut: the conversation writes
     it, or another program does. The folder is looked at every couple of seconds
     only while the dock is closed and the project is followed, so the moment a
     page shows up the dock opens itself on Live. It takes no focus — nothing here
     is focused — a page that was already there when the app started is not an
     appearance, and a page it already knows is left alone however often it is
     written. */
  useEffect(() => {
    if (open || hidden || !followsProject()) return;
    let stopped = false;
    let beat = 0;
    const look = async () => {
      try {
        const source = await api.get<{ path: string | null }>(`/api/workspace/source?root=${encodeURIComponent(root)}`);
        if (stopped) return;
        const next = watchPage(watched.current, source.path ?? null);
        watched.current = next.watch;
        if (next.open) {
          /* Opening mounts the pane, which reads the page itself: this look ends here. */
          setTab('live');
          setOpen(true);
          return;
        }
      } catch { /* the host may be restarting: the next beat tries again */ }
      if (!stopped) beat = window.setTimeout(look, 2500);
    };
    void look();
    return () => { stopped = true; if (beat) window.clearTimeout(beat); };
  }, [open, hidden, root]);

  /* Observed rather than measured once: the edge moves on the first paint, on a
     reset back to the stylesheet's clamp, and through the transition that
     follows either, where a single frame would have caught the old size. */
  useEffect(() => {
    const dock = rail.current;
    if (!dock || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => measure());
    observer.observe(dock);
    return () => observer.disconnect();
  }, [open]);

  /* The conversation's hand-offs: a shell block runs in the terminal, a page or
     script opens in the sandbox, a path in the output opens in the file pane.
     Each opens the dock on the tool that will use it. */
  useEffect(() => {
    const onRun = (event: Event) => {
      const detail = (event as CustomEvent<TerminalRun>).detail;
      const command = detail?.command?.trim();
      if (!command) return;
      setPendingRun({ command, cwd: detail?.cwd, source: detail?.source, id: Date.now() });
      setTab('terminal');
      setOpen(true);
    };
    /* The output of a check that already ran: the tab, and nothing to start. */
    const onTerminal = () => {
      setTab('terminal');
      setOpen(true);
    };
    const onFile = (event: Event) => {
      const detail = (event as CustomEvent<FilesOpen>).detail;
      if (!detail?.path) return;
      setPendingFile({ path: detail.path, cwd: detail.cwd, id: Date.now() });
      setTab('files');
      setOpen(true);
    };
    const onSandbox = (event: Event) => {
      const detail = (event as CustomEvent<SandboxOpen>).detail;
      if (!detail?.code?.trim()) return;
      setPendingSandbox({ code: detail.code, language: detail.language ?? 'html', id: Date.now() });
      setTab('live');
      setOpen(true);
    };
    window.addEventListener(RUN_IN_TERMINAL, onRun);
    window.addEventListener(OPEN_TERMINAL, onTerminal);
    window.addEventListener(OPEN_IN_FILES, onFile);
    window.addEventListener(OPEN_IN_SANDBOX, onSandbox);
    return () => {
      window.removeEventListener(RUN_IN_TERMINAL, onRun);
      window.removeEventListener(OPEN_TERMINAL, onTerminal);
      window.removeEventListener(OPEN_IN_FILES, onFile);
      window.removeEventListener(OPEN_IN_SANDBOX, onSandbox);
    };
  }, []);

  if (!open || hidden) return null;

  return <aside className="workbench" aria-label={tr('Workbench')} id="workbench" ref={rail}>
    {    /* The dock's own edge: dragging it left widens the panel. Hidden by the
        stylesheet below 768px, where the panel is a full-height drawer over a phone. */}
    <div
      className="workbench__resize"
      role="separator"
      tabIndex={0}
      aria-label={tr('Resize workbench')}
      aria-orientation="vertical"
      aria-controls="workbench"
      aria-valuemin={MIN_WIDTH}
      aria-valuemax={widest()}
      aria-valuenow={width ?? measured ?? undefined}
      title={tr('Drag to resize · arrow keys adjust · double-click to reset')}
      onPointerDown={event => {
        if (event.button !== 0) return;
        const box = rail.current?.getBoundingClientRect();
        if (!box) return;
        event.preventDefault();
        event.currentTarget.focus({ preventScroll: true });
        drag.current = { id: event.pointerId, right: box.right };
        event.currentTarget.setPointerCapture(event.pointerId);
        document.documentElement.setAttribute('data-workbench-resizing', 'true');
      }}
      onPointerMove={event => {
        const state = drag.current;
        if (!state || state.id !== event.pointerId) return;
        setWidth(clamp(Math.round(state.right - event.clientX)));
      }}
      /* The browser drops the capture itself when the pointer goes up; these two
         only have to stop tracking and give the cursor back. */
      onPointerUp={release}
      onPointerCancel={release}
      onDoubleClick={() => setWidth(null)}
      onKeyDown={event => {
        const step = event.shiftKey ? 64 : WIDTH_STEP;
        const shown = width ?? Math.round(rail.current?.getBoundingClientRect().width ?? 0);
        if (event.key === 'ArrowLeft') { event.preventDefault(); setWidth(clamp(shown + step)); }
        else if (event.key === 'ArrowRight') { event.preventDefault(); setWidth(clamp(shown - step)); }
        else if (event.key === 'Home' || event.key === 'Enter') { event.preventDefault(); setWidth(null); }
        else if (event.key === 'End') { event.preventDefault(); setWidth(widest()); }
      }}
    ><span /></div>

    <header className="workbench__head">
      <Brand variant="mark" height={21} decorative />
      <div className="workbench__heading">
        <span className="workbench__title">{tr('Workbench')}</span>
        <span className="workbench__sub">{tr('Local tools')}</span>
      </div>
      <span className="spacer" />
      {/* Errors the person has not looked at: they were logged while the dock was
          closed, or while another tool or the source half had the screen. */}
      {unseen > 0 ? <button
        type="button"
        className="workbench__notice"
        title={tr('The page stopped with errors.')}
        onClick={() => { setTab('live'); setReveal(value => value + 1); markConsoleSeen(); }}
      ><Icon name="warning" size={13} /><span>{tr('Console')}</span><b>{unseen}</b></button> : null}
      <IconBtn name="x" title={tr('Close workbench')} onClick={() => setOpen(false)} />
    </header>

    <div className="workbench__tabs" role="tablist" aria-label={tr('Workbench tools')}>
      {tabs.map(item => <button
        key={item.id}
        type="button"
        role="tab"
        id={`workbench-tab-${item.id}`}
        aria-selected={tab === item.id}
        aria-controls={`workbench-pane-${item.id}`}
        tabIndex={tab === item.id ? 0 : -1}
        data-active={tab === item.id || undefined}
        onClick={() => setTab(item.id)}
        onKeyDown={event => {
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
          event.preventDefault();
          const at = tabs.findIndex(t => t.id === tab);
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
            : (at + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
          setTab(tabs[next].id);
          document.getElementById(`workbench-tab-${tabs[next].id}`)?.focus();
        }}
      >
        <Icon name={item.icon} size={15} />
        <span>{tr(item.label)}</span>
        {item.id === 'live' && unseen > 0 ? <span className="workbench__dot" aria-hidden="true" /> : null}
      </button>)}
    </div>

    <div className="workbench__body">
      <LivePane active={tab === 'live'} pending={pendingSandbox} reveal={reveal} onOpened={() => setPendingSandbox(null)} />
      <TerminalPane active={tab === 'terminal'} pending={pendingRun} onRan={() => setPendingRun(null)} />
      <BrowserPane active={tab === 'browser'} />
      <FilesPane active={tab === 'files'} pending={pendingFile} onOpened={() => setPendingFile(null)} />
      <RunPane active={tab === 'run'} />
    </div>
    {/* The dock's own corner of the same assistant: its tips are about the tools
        beside it, not about a chat that may be in another tab. */}
    <Nono surface="workbench" />
  </aside>;
}

/**
 * Google AI Studio's Run settings, beside the conversation instead of in a
 * dialog. The controls are the engine's own sampling defaults: the same values
 * the Response settings dialog writes, saved through the same call, so a change
 * here reaches the next request the same way.
 */
function RunPane({ active }: { active: boolean }) {
  /* The same name the sidebar's model chip shows: the native instance first,
     then the managed library. */
  const native = useNative();
  const nativeModel = native?.instances.find(i => i.id === native.defaultId);
  const library = useStore(s => s.library);
  const engine = useStore(s => s.engine);
  const loaded = library?.variants.find(v => v.id === library.loaded);
  const name = nativeModel?.label ?? [loaded?.family, loaded?.quant].filter(Boolean).join(' · ');
  /* The edits that are not saved yet, and the text typed into the token field:
     a half-typed number is kept as text so the save stays off until it is right. */
  const [local, setLocal] = useState<Record<string, number>>({});
  const [typedMax, setTypedMax] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const param = (id: string) => engine?.expert.find(p => p.id === id);
  const value = (id: string) => local[id] ?? Number(param(id)?.value ?? 0);
  /* Save stays off while every field still holds the engine's own value. */
  const dirty = Object.entries(local).some(([id, next]) => next !== Number(param(id)?.value ?? 0));
  const maxCheck = checkWholeNumber(typedMax ?? String(value('sample.maxTokens')), 0, 1048576);
  const maxProblem = typedMax === null ? null : numberProblem(maxCheck, 0, 1048576, n => n.toLocaleString(localeTag()));

  function edit(id: string, next: number) {
    setSaved(false);
    setError('');
    setLocal(prev => ({ ...prev, [id]: next }));
  }

  function reset() {
    setSaved(false);
    setError('');
    setTypedMax(null);
    setLocal(Object.fromEntries(['sample.temp', 'sample.topP', 'sample.maxTokens'].map(id => [id, Number(param(id)?.recommended ?? 0)])));
  }

  async function save() {
    if (!dirty || pending || maxProblem) return;
    setPending(true);
    setError('');
    try {
      await saveEngine({ expert: Object.entries(local).map(([id, value]) => ({ id, value })) }, true);
      setLocal({});
      setTypedMax(null);
      setSaved(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setPending(false);
    }
  }

  return <Pane id="run" active={active}>
    <div className="workbench__bar">
      <span className="workbench__file"><Icon name="sliders" size={14} /><span className="workbench__file-text">{tr('Run settings')}</span></span>
    </div>
    <div className="workbench__settings">
      <label className="input-field">
        <span>{tr('Model')}</span>
        <input className="ns-input" value={name || tr('No model loaded')} readOnly />
      </label>
      <div className="sampling-field">
        <div className="row row--between"><label className="strong" htmlFor="run-temp">{tr('Temperature')}</label><output htmlFor="run-temp">{value('sample.temp').toFixed(2)}</output></div>
        <input id="run-temp" type="range" className="ns-slider" min={0} max={2} step={0.05} value={value('sample.temp')} disabled={pending || !engine} onChange={event => edit('sample.temp', Number(event.target.value))} />
        <p className="small muted">{tr('Lower is focused; higher is more varied.')}</p>
      </div>
      <div className="sampling-field">
        <div className="row row--between"><label className="strong" htmlFor="run-topp">{tr('Top-p')}</label><output htmlFor="run-topp">{value('sample.topP').toFixed(2)}</output></div>
        <input id="run-topp" type="range" className="ns-slider" min={0} max={1} step={0.01} value={value('sample.topP')} disabled={pending || !engine} onChange={event => edit('sample.topP', Number(event.target.value))} />
        <p className="small muted">{tr('Limits sampling to the most likely vocabulary.')}</p>
      </div>
      <label className="input-field">
        <span>{tr('Max output tokens')}</span>
        <input
          className="ns-input"
          type="number"
          inputMode="numeric"
          min={0}
          max={1048576}
          step={1}
          disabled={pending || !engine}
          value={typedMax ?? String(value('sample.maxTokens'))}
          aria-invalid={maxProblem ? true : undefined}
          aria-describedby="run-max-note"
          onChange={event => {
            const text = event.target.value;
            setTypedMax(text);
            setSaved(false);
            setError('');
            const check = checkWholeNumber(text, 0, 1048576);
            if (check.ok) setLocal(prev => ({ ...prev, 'sample.maxTokens': check.value }));
          }}
        />
        <small id="run-max-note" className={maxProblem ? 'field-problem' : 'muted'} role={maxProblem ? 'alert' : undefined}>{maxProblem ? tr(maxProblem.text, maxProblem.args) : tr('0 uses the engine default.')}</small>
      </label>
      <div className="row row--between">
        <Btn disabled={pending || !engine} onClick={reset}>{tr('Reset defaults')}</Btn>
        <Btn variant="primary" disabled={pending || !engine || !dirty || !!maxProblem} onClick={() => void save()}>{tr(pending ? 'Saving…' : 'Save')}</Btn>
      </div>
      {saved ? <p className="small muted" role="status">{tr('Saved. The change reaches the next request.')}</p> : null}
      {error ? <p className="small inline-error" role="alert">{error}</p> : null}
    </div>
  </Pane>;
}

function Pane({ id, active, children }: { id: Tab; active: boolean; children: ReactNode }) {
  return <section
    id={`workbench-pane-${id}`}
    role="tabpanel"
    aria-labelledby={`workbench-tab-${id}`}
    className="workbench__pane"
    hidden={!active}
  >{children}</section>;
}

type DevServerState = {
  available: boolean;
  command: string | null;
  status: 'idle' | 'starting' | 'ready' | 'error' | 'stopped';
  running: boolean;
  url: string | null;
  log: string;
  error: string | null;
  exitCode: number | null;
};
const NO_DEV_SERVER: DevServerState = { available: false, command: null, status: 'idle', running: false, url: null, log: '', error: null, exitCode: null };

/** What the host answers about the current project's dev server, with every field present. */
function devServerState(raw: Partial<DevServerState> | null | undefined): DevServerState {
  const status = raw?.status;
  return {
    available: raw?.available === true,
    command: typeof raw?.command === 'string' ? raw.command : null,
    status: status === 'starting' || status === 'ready' || status === 'error' || status === 'stopped' ? status : 'idle',
    running: raw?.running === true,
    url: typeof raw?.url === 'string' && raw.url ? raw.url : null,
    log: typeof raw?.log === 'string' ? raw.log : '',
    error: typeof raw?.error === 'string' ? raw.error : null,
    exitCode: typeof raw?.exitCode === 'number' ? raw.exitCode : null,
  };
}

/* The host reports a dev-server failure with a code; the panel shows its own
   words for it, and the host keeps the technical cause in the log. */
const DEV_ERROR_TEXT: Record<string, string> = {
  'no-project-folder': 'The project folder does not exist.',
  'no-dev-script': 'This project has no dev script in package.json.',
  'no-local-address': 'The dev server did not print a local address in time.',
  'address-no-answer': 'The dev server address did not answer in time.',
  'could-not-start': 'The dev server could not start.',
  'stopped-before-ready': 'The dev server stopped before it was ready.',
  'stopped-after-ready': 'The dev server stopped.',
  'request-failed': 'The host could not control the dev server.',
};

type LiveSaved = { split?: number; code?: boolean; preview?: boolean; follow?: boolean };
const SPLIT_DEFAULT = 43;
const SPLIT_FLOOR = 18;
const SPLIT_CEILING = 82;

function readLive(): Required<LiveSaved> {
  const fallback = { split: SPLIT_DEFAULT, code: false, preview: false, follow: true };
  try {
    const value = JSON.parse(localStorage.getItem(LIVE_KEY) ?? '{}') as LiveSaved;
    const split = Number(value.split);
    return {
      split: Number.isFinite(split) ? Math.min(SPLIT_CEILING, Math.max(SPLIT_FLOOR, split)) : SPLIT_DEFAULT,
      code: value.code === true,
      preview: value.preview === true,
      follow: value.follow !== false,
    };
  } catch {
    return fallback;
  }
}

/**
 * The live view: the page being worked on above, what it renders below, with the
 * seam between the two draggable and either half foldable. The page is taken
 * from the project itself and read again whenever it changes on disk, so the
 * work in progress can be watched instead of copied in.
 */
function LivePane({ active, pending, reveal, onOpened }: { active: boolean; pending: (SandboxOpen & { id: number }) | null; reveal: number; onOpened: () => void }) {
  const [saved] = useState(readLive);
  const [code, setCode] = useState(storedCode);
  const [running, setRunning] = useState(code);
  const [revision, setRevision] = useState(0);
  const [split, setSplit] = useState(saved.split);
  const [codeFolded, setCodeFolded] = useState(saved.code);
  const [previewFolded, setPreviewFolded] = useState(saved.preview);
  const [follow, setFollow] = useState(saved.follow);
  /* The preview's width, the way AI Studio shows a page at three sizes. */
  const [device, setDevice] = useState<'desktop' | 'tablet' | 'phone'>('desktop');
  /* What a control says when it is pressed: an export, a publish, a failure. */
  const [note, setNote] = useState('');
  /* A failed export or check reads as an alert, not as news. */
  const [noteError, setNoteError] = useState(false);
  /* Publish to GitHub: the host makes the repository and pushes the folder. */
  const [publishOpen, setPublishOpen] = useState(false);
  const [publishLogin, setPublishLogin] = useState('');
  const [publishName, setPublishName] = useState('');
  const [publishPrivate, setPublishPrivate] = useState(true);
  const [publishBusy, setPublishBusy] = useState(false);
  const [publishError, setPublishError] = useState('');
  const [page, setPage] = useState<{ path: string; mtimeMs: number } | null>(null);
  /* The address the frame is on, which is not always the entry page: a link
     inside the page moves it, and the bridge is the only one that knows. */
  const [src, setSrc] = useState<string | null>(null);
  /* The project's own origin: the page runs there, so its absolute paths and its
     storage are its own instead of the app's. */
  const [origin, setOrigin] = useState<string | null>(null);
  const [pageText, setPageText] = useState('');
  const [pageError, setPageError] = useState('');
  const [originError, setOriginError] = useState('');
  /* The current project's dev server: its state comes from the host, which owns
     the process and its log. The preview points at its address while it is ready. */
  const [dev, setDev] = useState<DevServerState>(NO_DEV_SERVER);
  const [devBusy, setDevBusy] = useState(false);
  const [devReload, setDevReload] = useState(0);
  const devLog = useRef<HTMLPreElement>(null);
  const devRunning = dev.status === 'starting' || dev.status === 'ready';
  const devRunningRef = useRef(false);
  devRunningRef.current = devRunning;
  /* The projects this open already started on its own: a manual stop or a
     failure is not undone, and reopening the Workbench starts once again. */
  const devAutoStarted = useRef<Set<string>>(new Set());
  const rootNow = useRef('');
  const alive = useRef(true);
  const timer = useRef<number | null>(null);
  const firstCode = useRef(true);
  const frame = useRef<HTMLIFrameElement>(null);
  const splitBox = useRef<HTMLDivElement>(null);
  const splitDrag = useRef<{ id: number; y: number; height: number; start: number } | null>(null);
  const shown = useRef<{ path: string; mtimeMs: number } | null>(null);
  const reloadPage = useRef<() => void>(() => { });
  /* The document the frame says it is showing, the state it had when the pane
     last asked, and the one question in flight. */
  const here = useRef<string | null>(null);
  const restore = useRef<LiveState | null>(null);
  const question = useRef<{ token: number; settle: (state: LiveState | null) => void } | null>(null);
  const asked = useRef(0);
  const workspaces = useStore(s => s.workspaces);
  const activeWorkspace = useStore(s => s.activeWorkspace);
  const devAutoStart = useStore(s => s.devAutoStart);
  const root = (workspaces.find(w => w.id === activeWorkspace) ?? workspaces[0])?.id ?? '';
  rootNow.current = root;
  /* Which of the project's pages this pane runs: '' is the newest, the way it
     always was; a path is the page the person picked, remembered per project. */
  const [pick, setPick] = useState(() => savedPage(root));
  /* The pages the folder has, listed by the host beside the source it chose, so
     the selector never offers a page that was renamed or deleted. */
  const [pages, setPages] = useState<{ path: string; mtimeMs: number }[]>([]);
  /* Another project is another choice: its own page comes back, or the newest. */
  useEffect(() => { setPick(savedPage(root)); }, [root]);
  /* The strip keeps what each run of the page logged, under a separator for
     every reload; while it is in front of the person, its errors count as seen. */
  const { entries, clear } = useLiveLogs(frame, active && !previewFolded);

  /* The conversation cannot see inside the frame, so the errors are published
     where Nono and the chat can read them, and the strip can be brought into
     view from a cue instead of being found by hand. */
  useEffect(() => { publishSandboxAlert(entries.filter(entry => entry.kind === 'line')); }, [entries]);

  /* The dock was asked to show the console: the preview half is where it lives,
     so it unfolds rather than staying folded with the cue pointing at nothing. */
  useEffect(() => { if (reveal) setPreviewFolded(false); }, [reveal]);

  useEffect(() => {
    try { localStorage.setItem(LIVE_KEY, JSON.stringify({ split, code: codeFolded, preview: previewFolded, follow })); } catch { /* storage is optional */ }
  }, [split, codeFolded, previewFolded, follow]);

  /* A code block handed over from the conversation becomes the page this strip
     runs, and the project is left alone: the block is what is being discussed.
     The effect below saves it and reloads the frame on its debounce, so the
     hand-off needs no reload path of its own. */
  useEffect(() => {
    if (!pending) return;
    setFollow(false);
    setCode(sandboxDocument(pending.code, pending.language));
    onOpened();
  }, [pending, onOpened]);

  useEffect(() => {
    try { localStorage.setItem(SANDBOX_KEY, code); } catch { /* storage is optional */ }
    if (firstCode.current) { firstCode.current = false; return undefined; }
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      setRunning(code);
      setRevision(value => value + 1);
    }, 650);
    return () => { if (timer.current) window.clearTimeout(timer.current); };
  }, [code]);

  /* Something the person is working on can change without this pane touching an
     editor: the conversation writes the file, or another program does. The
     folder's page is looked up every two seconds, and the page itself is read
     only when its stamp moves, so a change appears while it is being made. */
  useEffect(() => {
    if (!active || !follow) return;
    let stopped = false;
    let beat = 0;
    const load = async (force: boolean) => {
      try {
        const source = await api.get<{ path: string | null; mtimeMs?: number; pages?: { path: string; mtimeMs?: number }[] }>(
          `/api/workspace/source?root=${encodeURIComponent(root)}${pick ? `&page=${encodeURIComponent(pick)}` : ''}`);
        if (stopped) return;
        if (Array.isArray(source.pages)) {
          setPages(source.pages.filter(item => !!item && typeof item.path === 'string').map(item => ({ path: item.path, mtimeMs: Number(item.mtimeMs) || 0 })));
          /* The page the person picked is no longer in the folder: the newest runs
             again, and the choice is forgotten so the selector says so. */
          if (pick && !source.pages.some(item => item.path === pick)) { setPick(''); rememberPage(root, ''); }
        }
        if (!source.path) {
          shown.current = null;
          setPage(null);
          setPageText('');
          setPageError('');
          return;
        }
        const current = shown.current;
        const samePage = !!current && current.path === source.path;
        /* Another page is another document: it is read even though the last one
           is already here, which is what a pick in the selector asks for. */
        if (!force && samePage && current?.mtimeMs === source.mtimeMs) return;
        const rewritten = samePage && current?.mtimeMs !== source.mtimeMs;
        const file = await api.get<{ text?: string; tooLarge?: boolean; binary?: boolean }>(`/api/workspace/file?root=${encodeURIComponent(root)}&path=${encodeURIComponent(source.path)}`);
        if (stopped) return;
        shown.current = { path: source.path, mtimeMs: source.mtimeMs ?? 0 };
        setPage(shown.current);
        if (file.tooLarge || file.binary || typeof file.text !== 'string') {
          setPageText('');
          setPageError(tr(file.tooLarge ? 'This page is too large to preview.' : 'This page has no text to preview.'));
          return;
        }
        setPageError('');
        setPageText(file.text);
        setRevision(value => value + 1);
        /* A rewrite reloads the document the frame is really on, with what the
           person had in it; a page that appeared is a new document, so it starts
           at its own address with nothing put back into it. */
        if (rewritten) void keepFrame();
        else if (!current || current.path !== source.path) setSrc(previewAddress(root, source.path, source.mtimeMs ?? 0));
      } catch (cause) {
        if (!stopped) setPageError(cause instanceof Error ? cause.message : String(cause));
      }
    };
    const tick = () => {
      void load(false).then(() => { if (!stopped) beat = window.setTimeout(tick, 2000); });
    };
    reloadPage.current = () => void load(true);
    tick();
    return () => {
      stopped = true;
      window.clearTimeout(beat);
      reloadPage.current = () => { };
    };
  }, [active, follow, root, pick]);

  /* The frame navigates on its own and the pane cannot read where it went, so the
     bridge says it; an answer to a capture is taken only from the frame that was
     asked and only for the question in flight. */
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow) return;
      if (isLivePlace(event.data)) { here.current = projectPath(event.data.path); return; }
      const waiting = question.current;
      if (!waiting || !isLiveAnswer(event.data, waiting.token)) return;
      question.current = null;
      waiting.settle(liveState(event.data.state));
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  /* The origin the host gives this project, asked once per project and follow. */
  useEffect(() => {
    if (!follow || !root) { setOrigin(null); setOriginError(''); return; }
    let stopped = false;
    api.get<{ origin?: string }>(`/api/preview/origin?root=${encodeURIComponent(root)}`)
      .then((answer) => { if (!stopped) { const ok = typeof answer.origin === 'string' && answer.origin; setOrigin(ok || null); setOriginError(ok ? '' : tr('This media could not load.')); } })
      .catch((cause) => { if (!stopped) { setOrigin(null); setOriginError(cause instanceof Error ? cause.message : String(cause)); } });
    return () => { stopped = true; };
  }, [follow, root]);

  /* The project's dev server follows the active project: every poll reads the
     state and log from the host while the dock is open. */
  useEffect(() => {
    setDev(NO_DEV_SERVER);
    if (!root) return undefined;
    let stopped = false;
    const load = async () => {
      try {
        const answer = await api.get<Partial<DevServerState>>(`/api/dev-server?root=${encodeURIComponent(root)}`);
        if (stopped) return;
        const next = devServerState(answer);
        setDev(previous => previous.available === next.available && previous.command === next.command
          && previous.status === next.status && previous.running === next.running
          && previous.url === next.url && previous.log === next.log && previous.error === next.error
          && previous.exitCode === next.exitCode ? previous : next);
      } catch { /* the host may be restarting: the next beat tries again */ }
    };
    void load();
    const beat = window.setInterval(() => { void load(); }, 800);
    return () => { stopped = true; window.clearInterval(beat); };
  }, [root]);

  /* Opening the Workbench starts the project's dev server on its own when the
     project has a dev script. It does so once per project in this open: a
     stop or a failure is left as the person sees it. */
  useEffect(() => {
    if (!devAutoStart || !root || !dev.available || devBusy) return;
    if (dev.status !== 'idle' && dev.status !== 'stopped') return;
    if (devAutoStarted.current.has(root)) return;
    devAutoStarted.current.add(root);
    void startDev();
  }, [devAutoStart, root, dev.available, dev.status, devBusy]);

  /* Changing project, closing the dock or leaving the page stops the server that
     was started from here, so no dev process is left running for a project nobody
     is looking at. A closing page sends its stop with keepalive/beacon. */
  useEffect(() => {
    const stopForLeave = (keepalive: boolean) => {
      if (!devRunningRef.current) return;
      if (keepalive) {
        try {
          const body = JSON.stringify({ root });
          if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
            navigator.sendBeacon('/api/dev-server/stop', new Blob([body], { type: 'application/json' }));
            return;
          }
          if (typeof fetch === 'function') {
            void fetch('/api/dev-server/stop', { method: 'POST', headers: { 'content-type': 'application/json' }, body, keepalive: true }).catch(() => {});
            return;
          }
        } catch { /* the page is leaving */ }
      }
      void api.post('/api/dev-server/stop', { root }).catch(() => {});
    };
    const onHide = () => stopForLeave(true);
    window.addEventListener('pagehide', onHide);
    return () => {
      window.removeEventListener('pagehide', onHide);
      stopForLeave(false);
    };
  }, [root]);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  useEffect(() => {
    const el = devLog.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [dev.log, dev.error]);

  /* A different page, or another project, is a new document: it starts where the
     project says, and nothing from the last one is carried into it. */
  useEffect(() => {
    if (!follow || !page || !origin) { setSrc(null); here.current = null; restore.current = null; return; }
    setSrc(previewAddress(origin, page.path, page.mtimeMs));
    here.current = null;
    restore.current = null;
  }, [follow, origin, page?.path]);

  /* What the page has in it right now, asked of the bridge. The wait is short: a
     rewrite is already happening, and a frame that does not answer must not hold
     the pane. */
  function askFrame(): Promise<LiveState | null> {
    const win = frame.current?.contentWindow;
    if (!win) return Promise.resolve(null);
    return new Promise((settle) => {
      const token = ++asked.current;
      const timer = window.setTimeout(() => {
        if (question.current?.token !== token) return;
        question.current = null;
        settle(null);
      }, 250);
      question.current = { token, settle: (state) => { window.clearTimeout(timer); settle(state); } };
      try {
        win.postMessage({ source: 'nostroma-live', ask: 'capture', token }, '*');
      } catch {
        question.current = null;
        window.clearTimeout(timer);
        settle(null);
      }
    });
  }

  /* A rewrite reloads the document the frame is really showing — not the entry
     page it started on — and puts the scroll and the typed words back into it.
     Only into the same document: a rewrite of another page must not type the last
     page's words into this one. */
  async function keepFrame() {
    if (!origin) return;
    const state = await askFrame();
    const target = (state ? projectPath(state.path) : null) ?? here.current ?? shown.current?.path ?? '';
    if (!target) return;
    restore.current = state && sameDocument(projectPath(state.path), target) ? state : null;
    setSrc(previewAddress(origin, target, Date.now()));
  }

  function placeBack() {
    const state = restore.current;
    if (!state) return;
    restore.current = null;
    try {
      frame.current?.contentWindow?.postMessage({ source: 'nostroma-live', ask: 'restore', state }, '*');
    } catch { /* the frame went away with the rewrite */ }
  }

  /* The project as one file: the host packs the folder into a .zip and the
     browser saves it, so the page on screen travels with the rest of the
     project's files. */
  async function startDev() {
    const target = root;
    if (!target) return;
    setDevBusy(true);
    try {
      const answer = devServerState(await api.post<Partial<DevServerState>>('/api/dev-server/start', { root: target }));
      if (!alive.current || rootNow.current !== target) {
        void api.post('/api/dev-server/stop', { root: target }).catch(() => {});
        return;
      }
      setDev(answer);
    } catch (cause) {
      if (!alive.current || rootNow.current !== target) return;
      const detail = cause instanceof Error ? cause.message : String(cause);
      setDev(previous => ({
        ...previous,
        status: 'error',
        running: false,
        url: null,
        error: 'request-failed',
        log: previous.log + (previous.log && !previous.log.endsWith('\n') ? '\n' : '') + detail + '\n',
      }));
    } finally {
      if (alive.current && rootNow.current === target) setDevBusy(false);
    }
  }

  async function stopDev() {
    const target = root;
    if (!target) return;
    setDevBusy(true);
    try {
      const answer = devServerState(await api.post<Partial<DevServerState>>('/api/dev-server/stop', { root: target }));
      if (alive.current && rootNow.current === target) setDev(answer);
    } catch {
      /* the next poll reads what the host did */
    } finally {
      if (alive.current && rootNow.current === target) setDevBusy(false);
    }
  }

  async function exportProject() {
    if (!root) { setNoteError(true); setNote(tr('There is no project to export yet.')); return; }
    setNoteError(false);
    setNote(tr('Packing the project…'));
    try {
      const blob = await getBytes(`/api/workspace/export?root=${encodeURIComponent(root)}`);
      const folder = workspaces.find(w => w.id === activeWorkspace) ?? workspaces[0];
      const base = (folder?.name ?? 'project').replace(/[^\p{L}\p{N}._-]+/gu, '-').slice(0, 80) || 'project';
      const name = `${base}-${new Date().toISOString().slice(0, 10)}.zip`;
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = name;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNote(tr('Exported {0} ({1}).', [name, sizeText(blob.size / 1024)]));
    } catch (cause) {
      setNoteError(true);
      setNote(cause instanceof Error ? cause.message : String(cause));
    }
  }

  function run() {
    if (dev.status === 'starting') return;
    if (dev.status === 'ready' && dev.url) { setDevReload(value => value + 1); return; }
    if (follow) { reloadPage.current(); void keepFrame(); return; }
    if (timer.current) window.clearTimeout(timer.current);
    setRunning(code);
    setRevision(value => value + 1);
  }

  /* GitHub: ask who is connected, then offer the repository's name. A project
     that already has one is not created twice: the dialog opens its page. */
  async function openPublish() {
    const project = workspaces.find(w => w.id === activeWorkspace) ?? workspaces[0];
    if (!project) { setNote(tr('There is no project to publish yet.')); return; }
    setPublishError('');
    setPublishName(repoSlug(project.name));
    setPublishLogin('');
    try {
      const account = await api.get<{ connected?: boolean; login?: string }>('/api/github');
      setPublishLogin(account.connected ? (account.login || 'GitHub') : '');
    } catch (cause) {
      /* A host that cannot answer is not an account that is missing. */
      setNoteError(true);
      setNote(cause instanceof Error ? cause.message : String(cause));
      return;
    }
    setPublishOpen(true);
  }

  async function publishProject() {
    const project = workspaces.find(w => w.id === activeWorkspace) ?? workspaces[0];
    if (!project) return;
    const name = publishName.trim();
    if (!name) { setPublishError(tr('Type a repository name.')); return; }
    setPublishBusy(true);
    setPublishError('');
    try {
      const answer = await api.post<{ repo?: { fullName?: string }; workspace?: Workspace }>('/api/github/projects', {
        workspaceId: project.id, mode: 'create', name, private: publishPrivate,
      });
      if (answer.workspace) replaceWorkspace(answer.workspace);
      setPublishOpen(false);
      setNote(tr('Published to GitHub: {0}', [answer.repo?.fullName ?? name]));
    } catch (cause) {
      setPublishError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setPublishBusy(false);
    }
  }

  /* The seam between the two panels: dragged, or moved with the arrow keys, and
     double-clicked back to where it started. */
  function startSplit(event: React.PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    const height = splitBox.current?.offsetHeight ?? 0;
    if (!height) return;
    event.preventDefault();
    event.currentTarget.focus({ preventScroll: true });
    splitDrag.current = { id: event.pointerId, y: event.clientY, height, start: split };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function moveSplit(event: React.PointerEvent<HTMLDivElement>) {
    const state = splitDrag.current;
    if (!state || state.id !== event.pointerId) return;
    const next = state.start + ((event.clientY - state.y) / state.height) * 100;
    setSplit(Math.round(Math.min(SPLIT_CEILING, Math.max(SPLIT_FLOOR, next))));
  }

  function endSplit() { splitDrag.current = null; }
  useEffect(() => endSplit, []);

  /* The repository this project is already on, if any: publishing opens it
     instead of creating another one. */
  const projectOnGithub = (workspaces.find(w => w.id === activeWorkspace) ?? workspaces[0])?.repo ?? '';
  const following = follow;
  /* The address the frame follows. The host serves the project's own folder, so a
     relative stylesheet, image or script resolves there, and the stamp in the
     query is what makes the next edit read the file again. */
  const frameSrc = src;
  const devStarting = dev.status === 'starting';
  const devReady = dev.status === 'ready' && !!dev.url;
  const showDevLog = devStarting || devReady || dev.status === 'error';
  const source = following ? (page?.path ?? '') : 'sandbox.html';
  return <Pane id="live" active={active}>
    <div className="workbench__bar">
      <span className="workbench__file" title={source || undefined}><Icon name="file" size={14} /><span className="workbench__file-text">{source || tr('No page yet')}</span></span>
      {/* A project with several pages picks which one runs, per project; "the
          newest" is the rule the pane has always followed. */}
      {following && pages.length > 1 ? <Select
        ariaLabel={tr('Page to run')}
        translateLabels={false}
        value={pick}
        menuMinWidth={220}
        options={[{ value: '', label: tr('Newest page') }, ...pages.map(item => ({ value: item.path, label: item.path }))]}
        onChange={value => { setPick(value); rememberPage(root, value); }}
      /> : null}
      <button type="button" className="workbench__link live__follow" aria-pressed={follow} title={tr('Runs the page in this project, and again whenever it changes')} onClick={() => setFollow(value => !value)}><span className="workbench__link-text">{tr(follow ? 'Following project' : 'Follow project')}</span></button>
      <button type="button" className="workbench__run" onClick={run}><Icon name="play" size={14} /><span className="workbench__link-text">{tr('Run')}</span></button>
    </div>
    {/* The project's own tools, the way AI Studio keeps them over the preview:
        refresh, code, export and publish. */}
    <div className="live__buildbar" role="toolbar" aria-label={tr('Project tools')}>
      {dev.available ? null : <span className="live__buildlabel">{tr('Project')}</span>}
      {dev.available ? <button type="button" className="live__devbtn" data-running={devRunning || undefined} disabled={devBusy} title={tr(devRunning ? 'Stop dev server' : 'Start dev server')} aria-label={tr(devRunning ? 'Stop dev server' : 'Start dev server')} onClick={() => void (devRunning ? stopDev() : startDev())}><Icon name={devRunning ? 'pause' : 'play'} size={12} /><span>{tr(devRunning ? 'Stop dev server' : 'Start dev server')}</span></button> : null}
      <span className="spacer" />
      <button type="button" className="live__tool" title={tr('Refresh the preview')} aria-label={tr('Refresh the preview')} onClick={run}><Icon name="refresh" size={14} /></button>
      <button type="button" className="live__tool" data-active={!codeFolded || undefined} title={tr(codeFolded ? 'Show the code' : 'Hide the code')} aria-label={tr(codeFolded ? 'Show the code' : 'Hide the code')} onClick={() => setCodeFolded(value => !value)}><Icon name="file" size={14} /></button>
      <button type="button" className="live__tool" title={tr('Export the project as a ZIP')} aria-label={tr('Export the project as a ZIP')} onClick={() => void exportProject()}><Icon name="download" size={14} /></button>
      <button type="button" className="live__tool" title={tr('Publish to GitHub')} aria-label={tr('Publish to GitHub')} onClick={() => void openPublish()}><Icon name="branch" size={14} /></button>
    </div>
    {note ? <p className="live__note" role={noteError ? 'alert' : 'status'}>{note}</p> : null}
    {/* Publishing is the host's own GitHub route: it creates the repository,
        commits this folder and pushes it. The token stays on the host. */}
    <Dialog
      open={publishOpen}
      title={tr('Publish to GitHub')}
      onClose={() => { if (!publishBusy) setPublishOpen(false); }}
      actions={<>
        <Btn onClick={() => setPublishOpen(false)} disabled={publishBusy}>{tr('Cancel')}</Btn>
        {projectOnGithub
          ? <Btn variant="primary" onClick={() => void openExternal(`https://github.com/${projectOnGithub}`)}>{tr('Open on GitHub')}</Btn>
          : publishLogin
            ? <Btn variant="primary" disabled={publishBusy || !publishName.trim()} onClick={() => void publishProject()}>{tr(publishBusy ? 'Publishing…' : 'Publish')}</Btn>
            : null}
      </>}
    >
      <div className="stack">
        {projectOnGithub
          ? <p className="small">{tr('This project is already on GitHub: {0}', [projectOnGithub])}</p>
          : publishLogin
            ? <>
                <label className="input-field"><span>{tr('Repository name')}</span><input className="ns-input" autoFocus value={publishName} disabled={publishBusy} onChange={event => setPublishName(event.target.value)}/></label>
                <label className="row small"><input type="checkbox" checked={publishPrivate} disabled={publishBusy} onChange={event => setPublishPrivate(event.target.checked)}/>{tr('Private repository')}</label>
                <p className="small muted">{tr('Nostroma creates the repository, commits this folder and pushes it. Signed in as {0}.', [publishLogin])}</p>
              </>
            : <p className="small muted">{tr('Connect a GitHub account in Settings, then publish this project from here.')}</p>}
        {publishError ? <p className="small inline-error" role="alert">{publishError}</p> : null}
      </div>
    </Dialog>
    <div
      className="live-split"
      ref={splitBox}
      data-code-folded={codeFolded || undefined}
      data-preview-folded={previewFolded || undefined}
      style={{ '--live-code': `${split}%` } as CSSProperties}
    >
      <section className="live__panel live__panel--code" aria-label={tr(follow ? 'Page source' : 'Sandbox HTML')}>
        <header className="live__head">
          <Icon name="file" size={13} />
          <span className="live__title">{tr(follow ? 'Page' : 'Sandbox')}</span>
          <span className="spacer" />
          <button type="button" className="live__fold" aria-expanded={!codeFolded} aria-label={tr(codeFolded ? 'Show the source' : 'Hide the source')} title={tr(codeFolded ? 'Show the source' : 'Hide the source')} onClick={() => setCodeFolded(value => !value)}><Icon name="chevron" size={13} className={codeFolded ? 'live__chev' : undefined} /></button>
        </header>
        {codeFolded ? null : <div className="live__body">
          {following
            ? pageError ? <pre className="live__source" role="alert">{pageError}</pre>
            : <pre className="live__source" aria-label={tr('Page source')}>{pageText || tr('No page to show yet.')}</pre>
            : <textarea
                className="sandbox__code"
                aria-label={tr('Sandbox HTML')}
                spellCheck={false}
                value={code}
                onChange={event => setCode(event.target.value)}
                onKeyDown={event => {
                  if (event.key !== 'Tab') return;
                  event.preventDefault();
                  const el = event.currentTarget;
                  const start = el.selectionStart, end = el.selectionEnd;
                  const next = `${code.slice(0, start)}  ${code.slice(end)}`;
                  setCode(next);
                  requestAnimationFrame(() => { el.selectionStart = el.selectionEnd = start + 2; });
                }}
              />}
        </div>}
      </section>
      <div
        className="live__handle"
        role="separator"
        tabIndex={codeFolded || previewFolded ? -1 : 0}
        aria-label={tr('Resize the live panels')}
        aria-orientation="horizontal"
        aria-valuemin={SPLIT_FLOOR}
        aria-valuemax={SPLIT_CEILING}
        aria-valuenow={split}
        title={tr('Drag to resize · double-click to reset')}
        onPointerDown={startSplit}
        onPointerMove={moveSplit}
        onPointerUp={endSplit}
        onPointerCancel={endSplit}
        onDoubleClick={() => setSplit(SPLIT_DEFAULT)}
        onKeyDown={event => {
          const step = event.shiftKey ? 10 : 4;
          if (event.key === 'ArrowUp') { event.preventDefault(); setSplit(value => Math.max(SPLIT_FLOOR, value - step)); }
          else if (event.key === 'ArrowDown') { event.preventDefault(); setSplit(value => Math.min(SPLIT_CEILING, value + step)); }
          else if (event.key === 'Home' || event.key === 'Enter') { event.preventDefault(); setSplit(SPLIT_DEFAULT); }
          else if (event.key === 'End') { event.preventDefault(); setSplit(SPLIT_CEILING); }
        }}
      ><span /></div>
      <section className="live__panel live__panel--preview" aria-label={tr('Preview')} data-device={device}>
        <header className="live__head">
          <Icon name="play" size={13} />
          <span className="live__title">{tr('Preview')}</span>
          <div className="live__devices" role="group" aria-label={tr('Preview size')}>
            {(['desktop', 'tablet', 'phone'] as const).map(size => <button
              key={size}
              type="button"
              className="live__device"
              data-active={device === size || undefined}
              aria-pressed={device === size}
              title={tr(size === 'desktop' ? 'Desktop' : size === 'tablet' ? 'Tablet' : 'Phone')}
              onClick={() => setDevice(size)}
            >{tr(size === 'desktop' ? 'Desktop' : size === 'tablet' ? 'Tablet' : 'Phone')}</button>)}
          </div>
          <span className="spacer" />
          <button type="button" className="live__fold" aria-expanded={!previewFolded} aria-label={tr(previewFolded ? 'Show the preview' : 'Hide the preview')} title={tr(previewFolded ? 'Show the preview' : 'Hide the preview')} onClick={() => setPreviewFolded(value => !value)}><Icon name="chevron" size={13} className={previewFolded ? 'live__chev' : undefined} /></button>
        </header>
        {previewFolded ? null : <div className="live__body">
          {devStarting ? <div className="workbench__empty workbench__empty--compact">
            <Icon name="play" size={24} />
            <strong>{tr('Dev server')}</strong>
            <p>{tr('Starting…')}</p>
          </div> : devReady ? <div className="sandbox__output">
            <iframe
              key={`live-dev-${devReload}`}
              ref={frame}
              title={tr('Sandbox preview')}
              sandbox="allow-scripts allow-same-origin"
              src={dev.url ?? undefined}
            />
          </div> : frameSrc ? <div className="sandbox__output">
            {/* Following a project runs its page from the host, at an address of
                its own: a stylesheet, an image or a script the page names
                relatively resolves to the same route and is served from the
                folder as it is on disk. A code block has no folder, so it keeps
                the document in srcDoc. */}
            {/* The key stays put across a rewrite: the frame is not rebuilt, it
                navigates, so what was on screen can be put back. */}
            <iframe
              key="live-follow"
              ref={frame}
              title={tr('Sandbox preview')}
              /* `allow-same-origin` is safe here and nowhere else: the page runs on
                 the project's own origin, not the app's, so it reaches its own
                 storage and no cookie or API of the host. */
              sandbox="allow-scripts allow-same-origin"
              src={frameSrc ?? undefined}
              onLoad={placeBack}
            />
            {showDevLog ? null : <SandboxConsole entries={entries} onClear={clear} label={tr('Sandbox console')} />}
          </div> : following ? <div className="workbench__empty workbench__empty--compact">
            <Icon name="play" size={24} />
            <strong>{tr(pageError || originError ? 'This media could not load.' : 'Nothing to run yet')}</strong>
            <p>{pageError || originError || tr('Ask for a page, or add an index.html to this project, and it appears here while it is being written.')}</p>
          </div> : <div className="sandbox__output">
            <iframe
              key={revision}
              ref={frame}
              title={tr('Sandbox preview')}
              sandbox="allow-scripts"
              srcDoc={withSandboxConsole(running)}
            />
            {/* A blank preview is the usual symptom of an error: the strip underneath
                is where the page says what happened. */}
            {showDevLog ? null : <SandboxConsole entries={entries} onClear={clear} label={tr('Sandbox console')} />}
          </div>}
          {showDevLog ? <section className="devserver" aria-label={tr('Dev server log')}>
            <div className="devserver__bar">
              <span>{tr('Dev server')}</span>
              <span className="devserver__status" data-status={dev.status}>{tr(dev.status === 'ready' ? 'Running' : dev.status === 'starting' ? 'Starting…' : dev.status === 'error' ? 'Failed' : 'Stopped')}</span>
              {dev.url ? <span className="devserver__url" title={dev.url}>{dev.url}</span> : null}
            </div>
            {dev.error ? <p className="devserver__error" role="alert">{tr(DEV_ERROR_TEXT[dev.error] ?? 'The host could not control the dev server.')}</p> : null}
            <pre className="devserver__lines" role="log" aria-live="polite" ref={devLog}>{dev.log || tr('Waiting for the server output…')}</pre>
          </section> : null}
        </div>}
      </section>
    </div>
  </Pane>;
}

type TermLine = { id: number; kind: 'command' | 'output' | 'error' | 'meta'; text: string };

/** What a run reports when it ends. */
type TerminalDone = {
  ok?: boolean;
  output?: string;
  cwd?: string;
  clear?: boolean;
  exitCode?: number | null;
  cut?: boolean;
  stopped?: boolean;
  timedOut?: boolean;
};

/** Path-looking words in a command's output, as buttons that open that file. */
const PATH_TOKEN = /(?<![\w:/\\])(?:[A-Za-z]:[\\/]|\/|\.{1,2}[\\/])?(?:[\w.@+-]+[\\/])*[\w.@+-]+\.[A-Za-z][A-Za-z0-9]{0,7}\b/g;

function linkified(text: string, cwd: string): ReactNode {
  /* A path needs a folder to be made absolute against, and a very long line is
     output, not a list of files worth turning into links. */
  if (!cwd || text.length > 4000) return text;
  const parts: ReactNode[] = [];
  let last = 0;
  let count = 0;
  for (let hit = PATH_TOKEN.exec(text); hit && count < 24; hit = PATH_TOKEN.exec(text)) {
    if (hit.index > last) parts.push(text.slice(last, hit.index));
    const token = hit[0];
    parts.push(<button key={hit.index} type="button" className="terminal__path" title={tr('Open in files')} onClick={() => openInFiles(token, cwd)}>{token}</button>);
    last = hit.index + token.length;
    count++;
  }
  if (!parts.length) return text;
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

function TerminalPane({ active, pending, onRan }: {
  active: boolean;
  pending: { command: string; cwd?: string; source?: 'checks'; id: number } | null;
  onRan: () => void;
}) {
  const [session] = useState(terminalSession);
  const [cwd, setCwd] = useState('');
  const [lines, setLines] = useState<TermLine[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [history, setHistory] = useState<string[]>([]);
  const [historyAt, setHistoryAt] = useState(-1);
  const nextLine = useRef(0);
  const output = useRef<HTMLPreElement>(null);
  const field = useRef<HTMLInputElement>(null);
  /* Output arrives in chunks that can end anywhere: the tail of a line waits
     here until the rest of it does. */
  const buffered = useRef<{ text: string; kind: 'output' | 'error' }>({ text: '', kind: 'output' });

  useEffect(() => {
    let live = true;
    api.get<{ cwd: string }>(`/api/terminal?sessionId=${encodeURIComponent(session)}`)
      .then(result => { if (live) setCwd(result.cwd); })
      .catch(() => { /* the first command will report a real error */ });
    return () => { live = false; };
  }, [session]);

  useEffect(() => {
    const el = output.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines, busy]);

  function push(kind: TermLine['kind'], text: string) {
    if (!text) return;
    setLines(old => [...old, { id: nextLine.current++, kind, text }].slice(-2000));
  }

  /** One chunk of a running command: complete lines go in, the rest waits. */
  function appendStream(text: string, kind: 'output' | 'error') {
    if (buffered.current.kind !== kind) flushStream();
    buffered.current.kind = kind;
    buffered.current.text += text.replace(/\r\n/g, '\n');
    const parts = buffered.current.text.split('\n');
    buffered.current.text = parts.pop() ?? '';
    const ready = parts;
    if (ready.length) setLines(old => [...old, ...ready.map(line => ({ id: nextLine.current++, kind, text: line }))].slice(-2000));
  }

  /** The line a command left without a newline, once it is done. */
  function flushStream() {
    const text = buffered.current.text.replace(/\r$/, '').trimEnd();
    const kind = buffered.current.kind;
    buffered.current.text = '';
    if (text) setLines(old => [...old, { id: nextLine.current++, kind, text }].slice(-2000));
  }

  /* A command from an answer runs the same way a typed one does; if one is
     already running, the new one waits in the prompt instead of being lost. */
  useEffect(() => {
    if (!pending) return;
    if (busy) setInput(pending.command);
    else void runCommand(pending.command, pending.cwd, pending.source);
    onRan();
  }, [pending?.id]);

  async function runCommand(text: string, cwd?: string, source?: 'checks') {
    const command = text.trim();
    if (!command || busy) return;
    if (/^(clear|cls)$/i.test(command)) {
      setLines([]);
      setInput('');
      return;
    }
    setInput('');
    setHistoryAt(-1);
    setHistory(old => [command, ...old.filter(item => item !== command)].slice(0, 60));
    push('command', command);
    setBusy(true);
    setStopping(false);
    buffered.current = { text: '', kind: 'output' };
    /* The end of the run is read from the stream, so it has to survive state
       changes and closures: an object holds it. */
    const report: { value?: TerminalDone } = {};
    /* What the run printed, kept beside the screen's own lines: the state is a
       render behind when the run ends, and a failure needs its end now. */
    const printed: string[] = [];
    try {
      await postStream('/api/terminal/run', { sessionId: session, command, ...(cwd ? { cwd } : {}) }, event => {
        if (event.type === 'out') { printed.push(String(event.text ?? '')); appendStream(String(event.text ?? ''), 'output'); }
        else if (event.type === 'err') { printed.push(String(event.text ?? '')); appendStream(String(event.text ?? ''), 'error'); }
        else if (event.type === 'done') {
          report.value = event as TerminalDone;
          if (event.clear) setLines([]);
          else if (typeof event.output === 'string' && event.output) {
            printed.push(event.output);
            push(event.ok ? 'output' : 'error', event.output);
          }
          if (typeof event.cwd === 'string' && event.cwd) setCwd(event.cwd);
        }
      });
    } catch (error) {
      push('error', error instanceof Error ? error.message : String(error));
    } finally {
      flushStream();
      /* A check the chat offered is news there too: the code says whether it
         passed, and the folder it ran in travels with it — two projects share
         this record, and only the one that ran may hear about it. */
      if (source === 'checks') publishCheckRun(checkOutcome(command, report.value, Date.now(), printed, report.value?.cwd ?? cwd));
      if (report.value?.cut) push('meta', tr('Output cut after 200,000 characters.'));
      if (report.value?.stopped) push('meta', tr('Stopped.'));
      if (report.value?.timedOut) push('meta', tr('Stopped after the time limit.'));
      const exit = report.value?.exitCode;
      if (report.value && !report.value.ok && !report.value.stopped && !report.value.timedOut && exit != null) push('meta', `exit ${exit}`);
      setBusy(false);
      setStopping(false);
      requestAnimationFrame(() => field.current?.focus());
    }
  }

  /** Ask the host to end the command and everything it started. */
  async function stop() {
    setStopping(true);
    try {
      await api.post('/api/terminal/stop', { sessionId: session });
    } catch (error) {
      setStopping(false);
      push('error', error instanceof Error ? error.message : String(error));
    }
  }

  function run() { void runCommand(input); }

  return <Pane id="terminal" active={active}>
    <div className="workbench__bar">
      <span className="workbench__file" title={cwd}><Icon name="computer" size={14} /><span className="workbench__file-text">{cwd || tr('Working folder')}</span></span>
      {busy ? <button type="button" className="workbench__link terminal__stop" onClick={() => void stop()} disabled={stopping}><Icon name="stop" size={13} /><span className="workbench__link-text">{tr(stopping ? 'Stopping…' : 'Stop')}</span></button> : null}
      <button type="button" className="workbench__link" onClick={() => setLines([])}><Icon name="trash" size={14} /><span className="workbench__link-text">{tr('Clear')}</span></button>
    </div>
    <pre className="terminal__output" ref={output} aria-live="polite">
      {lines.length === 0 ? <span className="terminal__welcome">{tr('Type a command and press Enter.')}{'\n'}<span className="terminal__dim">{tr('The terminal runs on this computer.')}</span></span> : null}
      {lines.map(line => <span key={line.id} className={`terminal__line terminal__line--${line.kind}`}>
        {line.kind === 'command' ? <><span className="terminal__prompt-mark">❯</span> {line.text}</> : line.kind === 'meta' ? line.text : linkified(line.text, cwd)}{'\n'}
      </span>)}
      {busy ? <span className="terminal__line terminal__line--meta">{tr('Running…')}</span> : null}
    </pre>
    <form className="terminal__form" onSubmit={event => { event.preventDefault(); void run(); }}>
      <span className="terminal__prompt-mark" aria-hidden="true">❯</span>
      <input
        ref={field}
        className="terminal__input"
        value={input}
        aria-label={tr('Command')}
        placeholder={tr('Type a command and press Enter.')}
        spellCheck={false}
        autoComplete="off"
        disabled={busy}
        onChange={event => { setInput(event.target.value); setHistoryAt(-1); }}
        onKeyDown={event => {
          if (event.key === 'ArrowUp' && history.length) {
            event.preventDefault();
            const next = Math.min(history.length - 1, historyAt + 1);
            setHistoryAt(next);
            setInput(history[next] ?? '');
          } else if (event.key === 'ArrowDown' && historyAt >= 0) {
            event.preventDefault();
            const next = historyAt - 1;
            setHistoryAt(next);
            setInput(next < 0 ? '' : history[next] ?? '');
          }
        }}
      />
      <button type="submit" className="workbench__send" aria-label={tr('Run')} title={tr('Run')} disabled={busy || !input.trim()}>
        <Icon name="send" size={15} />
      </button>
    </form>
  </Pane>;
}

function BrowserPane({ active }: { active: boolean }) {
  const [address, setAddress] = useState('');
  const [stack, setStack] = useState<string[]>([]);
  const [at, setAt] = useState(-1);
  const [revision, setRevision] = useState(0);
  const url = stack[at] ?? '';
  const canBack = at > 0;
  const canForward = at >= 0 && at < stack.length - 1;

  function go(value = address) {
    const next = addressOf(value);
    if (!next) return;
    const history = [...stack.slice(0, at + 1), next];
    setStack(history);
    setAt(history.length - 1);
    setAddress(next);
    setRevision(value => value + 1);
  }

  function step(delta: number) {
    const next = at + delta;
    if (next < 0 || next >= stack.length) return;
    setAt(next);
    setAddress(stack[next]);
    setRevision(value => value + 1);
  }

  return <Pane id="browser" active={active}>
    <form className="browser__bar" onSubmit={event => { event.preventDefault(); go(); }}>
      <button type="button" className="workbench__icon" aria-label={tr('Back')} title={tr('Back')} disabled={!canBack} onClick={() => step(-1)}><Icon name="chevron" size={15} className="browser__back" /></button>
      <button type="button" className="workbench__icon" aria-label={tr('Forward')} title={tr('Forward')} disabled={!canForward} onClick={() => step(1)}><Icon name="chevron" size={15} className="browser__forward" /></button>
      <input
        className="browser__address"
        value={address}
        aria-label={tr('URL')}
        placeholder={tr('Enter a URL')}
        spellCheck={false}
        onChange={event => setAddress(event.target.value)}
      />
      <button type="submit" className="workbench__send" aria-label={tr('Go')} title={tr('Go')} disabled={!addressOf(address)}><Icon name="chevron" size={15} /></button>
    </form>
    <div className="browser__body">
      {url ? <iframe
        key={`${url}-${revision}`}
        title={tr('Browser')}
        src={url}
        sandbox="allow-scripts allow-forms allow-popups"
        referrerPolicy="no-referrer"
      /> : <div className="workbench__empty">
        <Brand variant="mark" height={54} decorative />
        <strong>{tr('Browser')}</strong>
        <p>{tr('Enter a URL to preview a site here. Some sites refuse to be embedded.')}</p>
      </div>}
    </div>
    <div className="browser__foot">
      <span>{tr('Some sites refuse to be embedded.')}</span>
      <span className="spacer" />
      <button type="button" className="workbench__link" disabled={!url} onClick={() => { if (url) void openExternal(url); }}>
        <Icon name="link" size={14} />{tr('Open in browser')}
      </button>
      <button type="button" className="workbench__link" disabled={!url} onClick={() => setRevision(value => value + 1)}>
        <Icon name="refresh" size={14} />{tr('Reload')}
      </button>
    </div>
  </Pane>;
}

type OpenFile = {
  path: string;
  loading?: boolean;
  text?: string;
  binary?: boolean;
  tooLarge?: boolean;
  sizeKb?: number;
  error?: string;
};

function FilesPane({ active, pending, onOpened }: {
  active: boolean;
  pending: { path: string; cwd?: string; id: number } | null;
  onOpened: () => void;
}) {
  const workspaces = useStore(s => s.workspaces);
  const activeWorkspace = useStore(s => s.activeWorkspace);
  const root = workspaces.find(w => w.id === activeWorkspace) ?? workspaces[0];
  const [entries, setEntries] = useState<WorkspaceFile[]>([]);
  const [prefix, setPrefix] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<OpenFile | null>(null);
  const [reload, setReload] = useState(0);
  const [adding, setAdding] = useState(false);
  const [githubOpen, setGithubOpen] = useState(false);
  const [repo, setRepo] = useState('');
  const [cloning, setCloning] = useState(false);
  /* A file from another workspace: the switch and the open happen in two renders,
     so the target waits here for the reset that follows the workspace change. */
  const [wanted, setWanted] = useState<{ rel: string; rootId: string } | null>(null);
  const request = useRef(0);

  useEffect(() => {
    request.current++;
    const next = wanted;
    setWanted(null);
    if (next) {
      setPrefix(next.rel.includes('/') ? next.rel.slice(0, next.rel.lastIndexOf('/')) : '');
      void openFile(next.rel, next.rootId);
      return;
    }
    setPrefix('');
    setSelected(null);
  }, [root?.id]);

  /* A path from the terminal's output: find the workspace that owns it, and show
     it there. A path outside every workspace is said plainly instead of opening
     a file that is not there. */
  useEffect(() => {
    if (!pending || !root) return;
    request.current++;
    const found = locateInWorkspaces(pending.path, pending.cwd ?? root.path, workspaces);
    onOpened();
    if (!found) {
      setSelected({ path: pending.path, error: tr('That file is outside this workspace.') });
      return;
    }
    if (found.id === root.id) {
      setPrefix(found.rel.includes('/') ? found.rel.slice(0, found.rel.lastIndexOf('/')) : '');
      setSelected(null);
      void openFile(found.rel, found.id);
      return;
    }
    setWanted({ rel: found.rel, rootId: found.id });
    setActiveWorkspace(found.id);
  }, [pending?.id]);

  useEffect(() => {
    if (!root?.id) { setEntries([]); return undefined; }
    let live = true;
    setLoading(true);
    setError('');
    api.get<{ path: string; entries: WorkspaceFile[] }>(`/api/workspace?root=${encodeURIComponent(root.id)}`)
      .then(result => { if (live) setEntries(result.entries ?? []); })
      .catch(cause => { if (live) setError(cause instanceof Error ? cause.message : String(cause)); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [root?.id, reload]);

  const visible = useMemo(() => {
    const base = prefix ? `${prefix}/` : '';
    return entries
      .filter(entry => entry.path.startsWith(base) && entry.path.slice(base.length).split('/').length === 1)
      .sort((a, b) => a.kind === b.kind ? a.path.localeCompare(b.path) : a.kind === 'dir' ? -1 : 1);
  }, [entries, prefix]);

  const crumbs = prefix.split('/').filter(Boolean);

  async function openFile(path: string, rootId = root?.id) {
    if (!rootId) return;
    const id = ++request.current;
    setSelected({ path, loading: true });
    try {
      const result = await api.get<OpenFile>(`/api/workspace/file?root=${encodeURIComponent(rootId)}&path=${encodeURIComponent(path)}`);
      if (request.current === id) setSelected({ ...result, path });
    } catch (cause) {
      if (request.current === id) setSelected({ path, error: cause instanceof Error ? cause.message : String(cause) });
    }
  }

  function enter(path: string) {
    request.current++;
    setPrefix(path);
    setSelected(null);
  }

  async function addFolder() {
    setAdding(true);
    setError('');
    try {
      const path = await pickWorkspace();
      if (path) await addWorkspace(path);
    } catch (cause) {
      setError(plainFailureText(cause instanceof Error ? cause.message : String(cause)).message);
    } finally {
      setAdding(false);
    }
  }

  async function cloneFromGithub() {
    const wanted = repo.trim();
    if (!wanted) return;
    setCloning(true);
    setError('');
    try {
      const ws = await addGithubWorkspace(wanted);
      if (ws) { setActiveWorkspace(ws.id); setGithubOpen(false); setRepo(''); }
    } catch (cause) {
      setError(plainFailureText(cause instanceof Error ? cause.message : String(cause)).message);
    } finally {
      setCloning(false);
    }
  }

  return <Pane id="files" active={active}>
    <div className="workbench__bar">
      {workspaces.length > 1
        ? <Select ariaLabel={tr('Workspace')} translateLabels={false} value={root?.id ?? ''} options={workspaces.map(workspace => ({ value: workspace.id, label: workspace.name }))} onChange={setActiveWorkspace} />
        : <span className="workbench__file" title={root?.path}><Icon name="folder" size={14} /><span className="workbench__file-text">{root?.name ?? tr('Workspace')}</span></span>}
      <button type="button" className="workbench__icon" aria-label={tr('Refresh files')} title={tr('Refresh files')} onClick={() => setReload(value => value + 1)}>
        <Icon name="refresh" size={15} />
      </button>
    </div>

    <div className="files__crumbs" aria-label={tr('Folder path')}>
      <button type="button" onClick={() => enter('')}>{root?.name ?? tr('Workspace')}</button>
      {crumbs.map((crumb, index) => {
        const path = crumbs.slice(0, index + 1).join('/');
        return <span key={path}><span className="files__slash">/</span><button type="button" onClick={() => enter(path)}>{crumb}</button></span>;
      })}
    </div>

    <div className="files__split">
      <div className="files__list" aria-busy={loading}>
        {error ? <p className="workbench__error" role="alert">{tr(error)}</p> : null}
        {!error && !loading && visible.length === 0 ? <div className="workbench__empty workbench__empty--compact">
          <Icon name="folder" size={24} />
          <strong>{tr(prefix ? 'Nothing here right now.' : 'This workspace is empty.')}</strong>
          {prefix ? null : <p>{tr('Add a folder from the sidebar to explore it here.')}</p>}
          {prefix ? null : <button type="button" className="workbench__run" disabled={adding} onClick={() => void addFolder()}><Icon name="folder-plus" size={14} />{tr(adding ? 'Adding…' : 'Add folder')}</button>}
          {prefix ? null : <button type="button" className="workbench__run" data-github-open onClick={() => setGithubOpen(true)}><Icon name="branch" size={14} />{tr('Add from GitHub')}</button>}
        </div> : null}
        {visible.map(entry => entry.kind === 'dir'
          ? <button key={entry.path} type="button" className="files__row files__row--dir" onClick={() => enter(entry.path)}>
              <Icon name="folder" size={15} /><span>{entry.path.slice(entry.path.lastIndexOf('/') + 1)}</span><Icon name="chevron" size={13} className="files__chev" />
            </button>
          : <button key={entry.path} type="button" className="files__row" data-selected={selected?.path === entry.path || undefined} onClick={() => void openFile(entry.path)}>
              <Icon name="file" size={15} /><span>{entry.path.slice(entry.path.lastIndexOf('/') + 1)}</span><small>{sizeText(entry.sizeKb)}</small>
            </button>)}
      </div>
      <div className="files__viewer">
        {!selected ? <div className="workbench__empty workbench__empty--compact">
          <Icon name="file" size={24} />
          <strong>{tr('No file selected')}</strong>
          <p>{tr('Choose a file to read it here.')}</p>
        </div> : selected.loading ? <p className="workbench__muted">{tr('Loading…')}</p>
          : selected.error ? <p className="workbench__error" role="alert">{tr(selected.error)}</p>
          : selected.tooLarge ? <p className="workbench__muted">{tr('This file is too large to preview.')}</p>
          : selected.binary ? <p className="workbench__muted">{tr('This file is binary, so it has no text preview.')}</p>
          : <>
              <div className="files__viewer-head"><span title={selected.path}>{selected.path}</span><small>{sizeText(selected.sizeKb)}</small></div>
              <pre className="files__text">{selected.text}</pre>
            </>}
      </div>
    </div>
    <Dialog open={githubOpen} title={tr('Add a repository from GitHub')} onClose={() => setGithubOpen(false)} actions={<><Btn onClick={() => setGithubOpen(false)}>{tr('Cancel')}</Btn><Btn variant="primary" disabled={cloning || !repo.trim()} onClick={() => void cloneFromGithub()}>{tr(cloning ? 'Cloning…' : 'Clone repository')}</Btn></>}>
      <div className="stack">
        <label className="input-field"><span>{tr('Repository')}</span><input className="ns-input" data-github-repo autoFocus value={repo} placeholder={tr('owner/name or a github.com address')} onChange={e => setRepo(e.target.value)}/></label>
        <p className="small muted">{tr('Nostroma clones it into Documents/Nostroma/Projects and adds it as a workspace. A private repository needs a token in Settings.')}</p>
        {error ? <p className="workbench__error" role="alert">{tr(error)}</p> : null}
      </div>
    </Dialog>
  </Pane>;
}
