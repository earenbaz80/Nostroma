import {sessionTitle} from '../lib/session-title';
import { tr } from '../lib/i18n';
import { nativeAction, useNative } from '../lib/native';
import { modelFamilyIcon } from '../lib/model-icons';
import { TaskTree } from './TaskTree';
/** Quiet navigation, with the same destinations at every window size. */
import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { FloatingMenu } from '../components/FloatingMenu';
import { measureFrame } from '../lib/overlay-place';
import { NAV_COLUMN, publishColumnWidth, storedColumnWidth } from '../lib/column-width';
import { QuitNostromaDialog } from '../components/QuitNostroma';
import { useAppMode } from '../lib/app-mode';
import { href, useLocation, type Route } from '../lib/router';
import { cx, relTime, relTimeShort } from '../lib/format';
import { useMedia } from '../lib/responsive';
import { recentChats, recentChatDescription } from '../lib/recent-chats';
import type { ChatMode, Session, Workspace } from '../lib/types';
import { MOD, runCommand } from '../lib/commands';
import { bindingFor, bindingKeys, useBindings } from '../lib/shortcut-bindings';
import { sinceWords } from '../lib/working-time';
import { useLiveNow } from '../lib/live-clock';
import { Btn, Dialog, Icon, IconBtn, Select, ToastHistory, type IconName } from '../components/ui';
import { Brand } from '../components/Brand';
import { addWorkspace, clearToastHistory, connectWorkspaceGit, deleteSession, deleteSessions, deleteWorkspace, dismissToast, go, isUnread, liveChatIds, pickWorkspace, pushToast, renameSession, removeWorkspace, renameWorkspace, selectSession, setActiveWorkspace, setNavOpen, setSettingsSection, shareWorkspace, startChatInWorkspace, stopChat, toggleArchive, turnStartedAt, togglePin, toggleRail, unloadModel, updateWorkspace, useStore, workspaceGit, type WorkspaceGit } from '../lib/store';
import { PROFILE_CHANGED, profileState } from '../lib/profiles';
import { CopyBtn } from '../components/CopyBtn';
import { NonoTwist } from '../components/NonoTwist';
import { projectDefaults } from '../lib/workspace-defaults';

/** The colours a workspace can take. Eight, all readable on light and dark, and no picked shade is a colour at all. */
/* The chat needs room to stay readable: past this the sidebar stops growing,
   however wide the window is. */
const NAV_CHAT_FLOOR = 760;
const NAV_WIDTH_STEP = 24;

const WS_COLORS = [
    { name: 'Blue', value: '#4c7fe0' },
    { name: 'Violet', value: '#8a6cf0' },
    { name: 'Green', value: '#2f9e6a' },
    { name: 'Amber', value: '#d9a21b' },
    { name: 'Rose', value: '#d4514d' },
    { name: 'Cyan', value: '#1f9bb0' },
    { name: 'Pink', value: '#c956a0' },
    { name: 'Slate', value: '#7b828c' },
];
export function Sidebar({ containerRef, railForced = false }: {
    containerRef: RefObject<HTMLElement | null>;
    railForced?: boolean;
}) {
    useBindings();
    const location = useLocation();
    /* Settings is a full page in the main area; the sidebar marks it as the current destination. */
    const settingsOpen = location.query.get('settings') === '1';
    const navCurrent = settingsOpen ? 'settings' : location.route;
    /* Phones are the only windows where the sidebar covers the page: from 768px
       up it is the grid's column, and the conversation keeps the rest. */
    const drawer = useMedia('(max-width: 767px)');
    const rail = useStore(s => s.rail);
    const navOpen = useStore(s => s.navOpen);
    const toastHistory = useStore(s => s.toastHistory);
    const [historyOpen, setHistoryOpen] = useState(false);
    useEffect(() => { if (!toastHistory.length) setHistoryOpen(false); }, [toastHistory.length]);
    /* A narrow window or an open Workbench dock folds the sidebar too; the rail tiles have to draw there as well.
       That fold is not a saved choice, so it offers no Show sidebar button that could not open it. */
    const forcedRail = !drawer && railForced;
    const collapsed = drawer ? !navOpen : rail || forcedRail;
    /* The sidebar is the grid's first column, so the width the person drags is
       published as the token the grid reads: the panel keeps no inline width, and
       the rail and the narrow-window drawer stay exactly as they were. */
    const [navWidth, setNavWidth] = useState<number | null>(() => storedColumnWidth(NAV_COLUMN));
    /* The column's own width, measured: the separator still has to announce one
       before anyone drags it. */
    const [navMeasured, setNavMeasured] = useState<number | null>(null);
    /* The re-clamp on a resize runs from a listener bound once: it reads the width
       through this ref instead of a closure from the first render. */
    const navWidthNow = useRef<number | null>(navWidth);
    navWidthNow.current = navWidth;
    const navDrag = useRef<{ id: number; left: number; scale: number } | null>(null);
    /* offsetWidth and not the rect: the whole surface is scaled, and the drag sets
       pixels the layout uses. */
    const navWidest = () => Math.max(NAV_COLUMN.min, Math.min(NAV_COLUMN.max, document.documentElement.offsetWidth - NAV_CHAT_FLOOR));
    const clampNav = (value: number) => Math.max(NAV_COLUMN.min, Math.min(navWidest(), value));
    /* A width is set, not animated. The grid carries a transition for the rail,
       and a transition that starts before the document is painted holds the track
       it started from — and goes on swallowing every later change — until it gets
       a frame, which a window opened behind another one never gets. The attribute
       takes that transition out for the one change; the drag sets it for its own
       duration. */
    const setNavWidthQuietly = (next: number | null) => {
        const root = document.documentElement;
        if (!root.hasAttribute('data-nav-resizing')) {
            root.setAttribute('data-nav-sizing', 'true');
            requestAnimationFrame(() => root.removeAttribute('data-nav-sizing'));
        }
        setNavWidth(next);
    };
    useEffect(() => { publishColumnWidth(NAV_COLUMN, navWidth); }, [navWidth]);
    /* A window that gets narrower re-clamps a width chosen on a wider one, so the
       chat keeps its floor instead of being squeezed. */
    useEffect(() => {
        const fit = () => {
            const current = navWidthNow.current;
            if (current !== null)
                setNavWidthQuietly(clampNav(current));
        };
        fit();
        window.addEventListener('resize', fit);
        return () => window.removeEventListener('resize', fit);
    }, []);
    useEffect(() => {
        const panel = containerRef.current;
        if (!panel || typeof ResizeObserver === 'undefined')
            return;
        const observer = new ResizeObserver(() => setNavMeasured(Math.round(panel.offsetWidth)));
        observer.observe(panel);
        return () => observer.disconnect();
    }, [containerRef]);
    const releaseNav = () => { navDrag.current = null; document.documentElement.removeAttribute('data-nav-resizing'); };
    useEffect(() => releaseNav, []);
    const sessions = useStore(s => s.sessions);
    const library = useStore(s => s.library);
    const monitor = useStore(s => s.monitor);
    const workspaces = useStore(s => s.workspaces);
    const activeWorkspace = useStore(s => s.activeWorkspace);
    const activeSession = useStore(s => s.activeSession);
    // The chats that have a turn running now (the board reads the same list). The count is what makes this redraw when one starts or ends.
    const liveCount = useStore(s => s.liveChats);
    const streaming = useStore(s => !!s.streaming);
    const unloading = useStore(s => !!s.busy?.unload);
    const [ejecting, setEjecting] = useState(false);
    const working = new Set(liveCount ? liveChatIds() : []);
    // How long each turn has been running, moved on while one is: the rail's tooltip says it next to the chat's description.
    const now = useLiveNow(working.size > 0);
    const [query, setQuery] = useState('');
    const [searchOpen, setSearchOpen] = useState(false);
    const searchInput = useRef<HTMLInputElement>(null);
    const searchTrigger = useRef<HTMLButtonElement>(null);
    useEffect(() => {
        if (searchOpen)
            searchInput.current?.focus();
    }, [searchOpen, collapsed]);
    function closeSearch() { setQuery(''); setSearchOpen(false); requestAnimationFrame(() => searchTrigger.current?.focus()); }
    const [recentOpen, setRecentOpen] = useState(false);
    const [includeArchived, setIncludeArchived] = useState(false);
    const [removeWorkspaceId, setRemoveWorkspaceId] = useState<string | null>(null);
    const [deleteWs, setDeleteWs] = useState<Workspace | null>(null);
    const [deleteFolder, setDeleteFolder] = useState(false);
    const [wsMenuPoint, setWsMenuPoint] = useState<{ x: number; y: number } | null>(null);
    const [menuPoint, setMenuPoint] = useState<{ x: number; y: number } | null>(null);
    const [wsAreaMenu, setWsAreaMenu] = useState<{ x: number; y: number } | null>(null);
    const [engineMenu, setEngineMenu] = useState<{ x: number; y: number } | null>(null);
    const [menuId, setMenuId] = useState<string | null>(null);
    const [renameId, setRenameId] = useState<string | null>(null);
    const [renameWsId, setRenameWsId] = useState<string | null>(null), [wsName, setWsName] = useState('');
    const [wsMenuId, setWsMenuId] = useState<string | null>(null);
    const [showArchivedWs, setShowArchivedWs] = useState(false);
    /* Archived chats are out of the tree until asked for, the way archived
       workspaces are: comparing the two would be confusing otherwise. */
    const [showArchivedChats, setShowArchivedChats] = useState(false);
    const wsMenuTrigger = useRef<HTMLElement | null>(null);
    const [shareWs, setShareWs] = useState<Workspace | null>(null);
    const [settingsWs, setSettingsWs] = useState<Workspace | null>(null);
    const [wsModel, setWsModel] = useState('');
    const [wsMode, setWsMode] = useState<ChatMode>('manual');
    const [wsTools, setWsTools] = useState(false);
    /* The dialog's model value as the seed and the save take it: "connection:model", or null for the local model. */
    const settingsModel = wsModel ? { connectionId: wsModel.split(':')[0], modelId: wsModel.split(':')[1] } : null;
    const providers = useStore(s => s.providers);
    const [shareResult, setShareResult] = useState<{ path: string; chats: number } | null>(null);
    const [shareBusy, setShareBusy] = useState(false);
    const [gitWs, setGitWs] = useState<Workspace | null>(null);
    const [gitInfo, setGitInfo] = useState<WorkspaceGit | null>(null);
    const [gitRemote, setGitRemote] = useState('');
    const [gitBusy, setGitBusy] = useState(false);
    const [name, setName] = useState('');
    const [deleteId, setDeleteId] = useState<string | null>(null);
    /* The project whose chats are being picked for a bulk delete, and the ones ticked so far. */
    const [bulkWs, setBulkWs] = useState<Workspace | null>(null);
    const [bulkIds, setBulkIds] = useState<string[]>([]);
    const [folders, setFolders] = useState<Record<string, boolean>>({});
    const menuTrigger = useRef<HTMLElement | null>(null);
    const current = library?.variants.find(v => v.id === library.loaded);
    const native = useNative(), nativeCurrent = native?.instances.find(i => i.id === native.defaultId);
    const modelName = nativeCurrent?.label ?? (current?.local ? current.name : current?.family) ?? tr('No model loaded');
    // The version from the catalog and the card it runs on ("Q2_0 · GPU 2"), not the file id.
    const nativeSize = nativeCurrent ? native?.catalog?.families.flatMap(f => f.sizes).find(s => s.id === nativeCurrent.model) : undefined;
    const nativeSecond = nativeCurrent ? [nativeSize?.model ?? nativeCurrent.model.toUpperCase(), nativeCurrent.gpus.length ? nativeCurrent.gpus.map(g => `GPU ${g + 1}`).join(' + ') : ''].filter(Boolean).join(' · ') : null;
    const modelQuant = nativeSecond ?? current?.quant ?? tr('View model versions');
    const phase = nativeCurrent ? (nativeCurrent.status === 'ready' ? nativeCurrent.phase : nativeCurrent.status) : monitor?.phase ?? 'idle';
    const status = phase === 'unavailable' ? 'Status unavailable' : phase === 'error' ? 'Error' : phase === 'loading' ? 'Loading' : !current && !nativeCurrent ? 'No model loaded' : phase === 'reading' ? 'Reading prompt' : phase === 'thinking' ? 'Thinking' : phase === 'generating' ? 'Generating' : 'Ready';
    // The model is busy with a chat that is not the one in front of the person: the chip says which one (a title, or how many).
    const awayChats = [...working].filter(id => !(location.route === 'chat' && id === activeSession));
    const awayTitle = awayChats.length === 1 ? sessions.find(s => s.id === awayChats[0]) : undefined;
    const workingLine = awayChats.length === 1 && awayTitle ? tr("Working · {0}", [sessionTitle(awayTitle)]) : awayChats.length > 1 ? tr("{0} chats working", [awayChats.length]) : null;
    const menuSession = sessions.find(s => s.id === menuId);
    const wsMenu = workspaces.find(w => w.id === wsMenuId);
    const menuSessionWs = menuSession ? workspaces.find(w => w.path === menuSession.workspace || !!w.aliases?.includes(menuSession.workspace)) : undefined;
    const chatLocked = !!menuSessionWs?.locked;
    const archivedWs = workspaces.filter(w => w.archived).length;
    const archivedChats = sessions.filter(s => s.archived).length;
    const q = query.trim().toLowerCase();
    const matching = sessions.filter(s => (!s.archived || q || includeArchived || showArchivedChats) && (!q || `${sessionTitle(s)} ${s.messages.map(m => m.content).join(' ')}`.toLowerCase().includes(q))).sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updatedAt.localeCompare(a.updatedAt));
    /* Every chat that belongs to a project, the same rule the tree above uses (the folder, or a name it used to have). */
    const chatsOf = (w: Workspace) => sessions.filter(s => s.workspace === w.path || !!w.aliases?.includes(s.workspace));
    const bulkChats = bulkWs ? chatsOf(bulkWs).sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updatedAt.localeCompare(a.updatedAt)) : [];
    const deleteWsChats = deleteWs ? chatsOf(deleteWs) : [];
    const closeBulk = () => { setBulkWs(null); setBulkIds([]); };
    const canEject = !!(nativeCurrent || current);
    const ejectDisabled = ejecting || unloading || streaming || liveCount > 0 || (nativeCurrent ? nativeCurrent.status !== 'ready' : status === 'Loading');
    async function ejectModel() {
        if (!nativeCurrent && !current)
            return;
        setEjecting(true);
        try {
            if (nativeCurrent)
                await nativeAction(`instances/${nativeCurrent.id}/unload`);
            else
                await unloadModel();
        }
        catch (e) {
            pushToast('error', 'Unload failed', e instanceof Error ? e.message : String(e));
        }
        finally {
            setEjecting(false);
        }
    }
    function openMenu(id: string, trigger: HTMLElement) { menuTrigger.current = trigger; setMenuPoint(null); setMenuId(id); }
    function openMenuAt(id: string, event: React.MouseEvent) { event.preventDefault(); event.stopPropagation(); menuTrigger.current = null; setMenuPoint({ x: event.clientX, y: event.clientY }); setMenuId(id); }
    function closeMenu() { setMenuId(null); setMenuPoint(null); menuTrigger.current?.focus(); }
    function openWsMenuAt(id: string, event: React.MouseEvent) { event.preventDefault(); event.stopPropagation(); wsMenuTrigger.current = null; setWsMenuPoint({ x: event.clientX, y: event.clientY }); setWsMenuId(id); }
    function closeWsMenu() { setWsMenuId(null); setWsMenuPoint(null); }
    function askDeleteWs(ws: Workspace) { setDeleteFolder(false); setNavOpen(false); setDeleteWs(ws); closeWsMenu(); }
    return <>
    <aside className="nav" ref={containerRef} aria-label={tr("Main navigation")} aria-modal={navOpen && drawer ? true : undefined} role={navOpen && drawer ? 'dialog' : undefined} tabIndex={-1}>
      {!forcedRail ? <div className="nav__top">{tr(!collapsed ? <a className="nav__brand" href={href('chat')} aria-label={tr("Nostroma — open chat")}><Brand variant="lockup" height={28} decorative className="nav__brand-lockup"/></a> : null)}<button type="button" className="nav__collapse" aria-label={tr(collapsed ? 'Show sidebar' : 'Hide sidebar')} title={tr(collapsed ? 'Show sidebar' : 'Hide sidebar')} onClick={() => drawer ? setNavOpen(!navOpen) : toggleRail()}><Icon name="panel" size={20}/></button></div> : null}
      <div className="nav__scroll">
        <button className="ns-btn ns-btn--primary nav-new" aria-label={tr("New chat")} title={tr("New chat")} onClick={() => runCommand('new')}><Icon name="new-chat" size={18}/><span className="nav__rail-hide">{tr("New chat")}</span></button>
        <TaskTree collapsed={collapsed}/>
        {tr(collapsed ? <div className="nav-recent" aria-label={tr("Recent chats")}>{tr(recentChats(sessions, activeSession).map((session, index) => <RecentChatLink key={session.id} session={session} slot={index + 1} active={activeSession === session.id && location.route === 'chat'} unread={isUnread(session, activeSession)} busy={working.has(session.id)} now={now}/>))}</div> : null)}
        {!collapsed ? <div className="ws" onContextMenu={e => { e.preventDefault(); setWsAreaMenu({ x: e.clientX, y: e.clientY }); }}>
          <div className="ws__head">{tr(searchOpen ? <div className="nav-search"><Icon name="search" size={16}/><input ref={searchInput} className="ns-input ns-input--bare" type="search" placeholder={tr("Search chats…")} aria-label={tr("Search chats")} value={query} onChange={e => setQuery(e.target.value)} onKeyDown={e => {
                    if (e.key === 'Escape') {
                        e.preventDefault();
                        closeSearch();
                    }
                }}/><IconBtn name="x" title={tr("Close chat search")} onClick={closeSearch}/></div> : <><span className="navgroup__label">{tr("Workspaces")}</span><div className="ws__tools"><button ref={searchTrigger} type="button" className="ns-btn ns-btn--icon" aria-label={tr("Search chats")} title={tr("Search chats")} onClick={() => setSearchOpen(true)}><Icon name="search" size={18}/></button><IconBtn name="folder-plus" title={tr("Add a workspace folder")} onClick={() => { void pickWorkspace().then(path => path ? addWorkspace(path) : undefined); }}/></div></>)}</div>
          {workspaces.filter(w => showArchivedWs || !w.archived).map(w => {
                const expanded = folders[w.id] !== false || !!q;
                const rows = matching.filter(s => s.workspace === w.path || !!w.aliases?.includes(s.workspace));
                const shown = q ? rows : rows.slice(0, 20);
                return <div className="ws__group" key={w.id}>
              <div className={cx('ws__row', activeWorkspace === w.id && 'is-active', !!w.color && 'has-color')} style={w.color ? { '--ws-color': w.color } as CSSProperties : undefined} onContextMenu={e => openWsMenuAt(w.id, e)}><button className="ws__name" aria-expanded={expanded} onClick={() => { setActiveWorkspace(w.id); setFolders(f => ({ ...f, [w.id]: !expanded })); }}><Icon name="chevron" size={14} className={cx('ws__chev', expanded && 'is-open')}/><Icon name="folder" size={17}/><span>{w.name}</span>{tr(w.locked ? <span className="ws__locked" role="img" aria-label={tr('Locked')} title={tr('Locked')}><Icon name="lock" size={12}/></span> : null)}{tr(w.archived ? <span className="ws__archived xs">{tr('Archived')}</span> : null)}</button><button type="button" className="ns-btn ns-btn--icon ws__more" aria-haspopup="menu" aria-expanded={wsMenuId === w.id} aria-label={tr("Actions for {0}", [w.name])} title={tr("Actions for {0}", [w.name])} onClick={e => { wsMenuTrigger.current = e.currentTarget; setWsMenuPoint(null); setWsMenuId(w.id); }}><Icon name="ellipsis" size={16}/></button></div>
              {tr(expanded ? <div className="navsessions">
                {tr(shown.map(s => <div key={s.id}>
                  <div className="ws__session row"><a className="navsession" href={href('chat', s.id)} data-working={working.has(s.id) || undefined} aria-current={activeSession === s.id && location.route === 'chat' ? 'page' : undefined} onClick={() => selectSession(s.id)} onContextMenu={e => openMenuAt(s.id, e)} title={sessionTitle(s)}>{tr(working.has(s.id) ? <span className="navsession__working" role="img" aria-label={tr("Working")} title={tr("Working")}><NonoTwist className="navsession__twist" /></span> : null)}<span className="navsession__title">{sessionTitle(s)}</span>{tr(s.pinned ? <span aria-label={tr("Pinned")}><Icon name="pin" size={12}/></span> : <span className="navsession__time">{relTimeShort(s.updatedAt)}</span>)}{tr(!working.has(s.id) && isUnread(s, activeSession) ? <span className="navsession__unread" aria-label={tr("Unread")}/> : null)}{tr(s.archived ? <span className="xs muted">{tr("Archived")}</span> : null)}</a><button className="ns-btn ns-btn--icon session-overflow" aria-haspopup="menu" aria-expanded={menuId === s.id} aria-label={tr("Actions for {0}", [sessionTitle(s)])} onClick={e => openMenu(s.id, e.currentTarget)}><Icon name="ellipsis" size={16}/></button></div>
                </div>))}
                {tr(!shown.length ? <p className="small muted ws__empty">{tr(q ? 'No matching chats' : 'No chats yet')}</p> : null)}
                {tr(!q && rows.length > shown.length ? <button className="ws-view small" onClick={() => { setNavOpen(false); setRecentOpen(true); }}>{tr("View all chats")}</button> : null)}
              </div> : null)}
            </div>;
            })}
          {tr(archivedWs ? <button type="button" className="ws__toggle small" onClick={() => setShowArchivedWs(v => !v)}>{tr(showArchivedWs ? 'Hide archived workspaces' : 'Show archived workspaces ({0})', [archivedWs])}</button> : null)}
          {tr(archivedChats ? <button type="button" className="ws__toggle small" onClick={() => setShowArchivedChats(v => !v)}>{tr(showArchivedChats ? 'Hide archived chats' : 'Show archived chats ({0})', [archivedChats])}</button> : null)}
        </div> : null}
      </div>
      {/* The model chip and the destinations under it are a fixed foot: only the
          chats and projects above scroll, so these never move away. */}
      <div className="nav__foot">
        <div className="enginechip-row row">
          <button className="enginechip" data-state={status === 'Ready' ? 'ready' : ['Reading prompt', 'Thinking', 'Generating', 'Loading'].includes(status) ? 'busy' : 'off'} onClick={() => go('models')} onContextMenu={e => { e.preventDefault(); setEngineMenu({ x: e.clientX, y: e.clientY }); }} title={tr("{0} \u00B7 {1} \u00B7 {2}", [modelName, workingLine ?? modelQuant, tr(status)])} aria-label={tr("{0} \u00B7 {1} \u00B7 {2}", [modelName, workingLine ?? modelQuant, tr(status)])}><span className="enginechip__family"><Icon name={modelFamilyIcon(current?.family)} size={20}/><span className="enginechip__dot"/></span><span className="enginechip__text nav__rail-hide"><span className="enginechip__title">{tr(status)}</span><span className="enginechip__sub">{workingLine ?? modelQuant}</span></span></button>
          {canEject ? <IconBtn name="eject" title={tr("Unload model")} disabled={ejectDisabled} onClick={() => void ejectModel()} className="enginechip__eject"/> : null}
        </div>
        <div className="nav__extra">
          <NavLink route="monitor" label={tr("Monitor")} icon="activity" current={navCurrent}/>
          <NavLink route="models" label={tr("Models")} icon="models" current={navCurrent === 'tuning' ? 'models' : navCurrent}/>
          <button type="button" className="navitem nav-workbench" title={tr("Workbench")} aria-label={tr("Workbench")} onClick={() => window.dispatchEvent(new Event('nostroma:toggle-workbench'))}><Icon name="layers"/><span className="navitem__text">{tr("Workbench")}</span></button>
          {toastHistory.length ? <button type="button" className="navitem" title={tr("History")} aria-label={tr("History")} onClick={() => { setNavOpen(false); setHistoryOpen(true); }}><Icon name="clock"/><span className="navitem__text">{tr("History")}</span><span className="navitem__meta">{toastHistory.length}</span></button> : null}
          <NavExtra current={navCurrent}/>
        </div>
      </div>
      {/* The sidebar's own edge: dragging it widens the column. Not drawn in the
          rail or on the narrow layout, where the sidebar is a drawer. */}
      {!drawer && !collapsed ? <div
        className="nav__resize"
        role="separator"
        tabIndex={0}
        aria-label={tr('Resize the sidebar')}
        aria-orientation="vertical"
        aria-valuemin={NAV_COLUMN.min}
        aria-valuemax={navWidest()}
        aria-valuenow={navWidth ?? navMeasured ?? undefined}
        title={tr('Resize the sidebar')}
        onPointerDown={event => {
            if (event.button !== 0)
                return;
            const box = containerRef.current?.getBoundingClientRect();
            if (!box)
                return;
            event.preventDefault();
            event.currentTarget.focus({ preventScroll: true });
            /* clientX is in the scaled pixels the window draws, the width is in
               layout pixels: the probe divides one into the other. */
            navDrag.current = { id: event.pointerId, left: box.left, scale: measureFrame().scale };
            event.currentTarget.setPointerCapture(event.pointerId);
            document.documentElement.setAttribute('data-nav-resizing', 'true');
        }}
        onPointerMove={event => {
            const state = navDrag.current;
            if (!state || state.id !== event.pointerId)
                return;
            setNavWidth(clampNav(Math.round((event.clientX - state.left) / state.scale)));
        }}
        onPointerUp={releaseNav}
        onPointerCancel={releaseNav}
        onDoubleClick={() => setNavWidthQuietly(null)}
        onKeyDown={event => {
            const step = event.shiftKey ? NAV_WIDTH_STEP * 3 : NAV_WIDTH_STEP;
            const shown = navWidth ?? containerRef.current?.offsetWidth ?? 0;
            if (event.key === 'ArrowRight') { event.preventDefault(); setNavWidthQuietly(clampNav(shown + step)); }
            else if (event.key === 'ArrowLeft') { event.preventDefault(); setNavWidthQuietly(clampNav(shown - step)); }
            else if (event.key === 'Home' || event.key === 'Enter') { event.preventDefault(); setNavWidthQuietly(null); }
            else if (event.key === 'End') { event.preventDefault(); setNavWidthQuietly(navWidest()); }
        }}
      ><span/></div> : null}
    </aside>
    <Dialog open={historyOpen} compact title={tr("History")} onClose={() => setHistoryOpen(false)} actions={<Btn onClick={() => clearToastHistory()}>{tr("Clear history")}</Btn>}><ToastHistory/></Dialog>
    {tr(wsMenu ? <FloatingMenu anchor={wsMenuTrigger.current} point={wsMenuPoint} width={292} title={tr("Actions for {0}", [wsMenu.name])} onClose={closeWsMenu}>
      <button role="menuitem" className="menu__item" onClick={() => { setWsName(wsMenu.name); setNavOpen(false); setRenameWsId(wsMenu.id); setWsMenuId(null); }}><Icon name="pencil"/>{tr("Rename")}</button>
      <button role="menuitem" className="menu__item menu__item--hinted" onClick={() => { setWsMenuId(null); setNavOpen(false); startChatInWorkspace(wsMenu.id); }}><Icon name="new-chat"/><span className="menu-hint"><strong>{tr("New chat here")}</strong><small>{tr("Starts in this folder")}</small></span></button>
      <button role="menuitem" className="menu__item menu__item--hinted" onClick={() => { setSettingsWs(wsMenu); setWsModel(wsMenu.defaults?.model ? `${wsMenu.defaults.model.connectionId}:${wsMenu.defaults.model.modelId}` : ''); setWsMode(wsMenu.defaults?.mode ?? 'manual'); setWsTools(wsMenu.defaults?.useTools === true); setWsMenuId(null); }}><Icon name="settings"/><span className="menu-hint"><strong>{tr("Project settings…")}</strong><small>{tr("Model, mode and tools its new chats start with")}</small></span></button>
      <button role="menuitem" className="menu__item menu__item--hinted" onClick={() => { setShareWs(wsMenu); setShareResult(null); setWsMenuId(null); }}><Icon name="copy"/><span className="menu-hint"><strong>{tr("Share…")}</strong><small>{tr("Writes this folder’s chats to a Markdown file")}</small></span></button>
      <button role="menuitem" className="menu__item menu__item--hinted" onClick={() => { setGitWs(wsMenu); setGitInfo(null); setGitRemote(wsMenu.repo ? `https://github.com/${wsMenu.repo}.git` : ''); setWsMenuId(null); void workspaceGit(wsMenu.id).then(info => setGitInfo(info)); }}><Icon name="branch"/><span className="menu-hint"><strong>{tr("Connect with Git…")}</strong><small>{tr("Links a repository to this folder")}</small></span></button>
      <button role="menuitem" className="menu__item menu__item--hinted" onClick={() => { void updateWorkspace(wsMenu.id, { archived: !wsMenu.archived }); setWsMenuId(null); }}><Icon name="folder"/><span className="menu-hint"><strong>{tr(wsMenu.archived ? 'Unarchive' : 'Archive')}</strong><small>{tr(wsMenu.archived ? 'Brings it back to the sidebar' : 'Hides it and its chats from the sidebar')}</small></span></button>
      <button role="menuitem" className="menu__item menu__item--hinted" onClick={() => { void updateWorkspace(wsMenu.id, { locked: !wsMenu.locked }); closeWsMenu(); }}><Icon name={wsMenu.locked ? 'unlock' : 'lock'}/><span className="menu-hint"><strong>{tr(wsMenu.locked ? 'Unlock project' : 'Lock project')}</strong><small>{tr(wsMenu.locked ? 'Allows deleting the project and its chats again' : 'Blocks deleting the project and its chats')}</small></span></button>
      <p className="menu__label xs muted">{tr("Colour")}</p>
      <div className="menu__swatches" role="group" aria-label={tr("Colour")}>{WS_COLORS.map(colour => <button key={colour.value} type="button" className="menu__swatch" style={{ background: colour.value }} aria-pressed={wsMenu.color === colour.value} aria-label={tr(colour.name)} title={tr(colour.name)} onClick={() => void updateWorkspace(wsMenu.id, { color: wsMenu.color === colour.value ? null : colour.value })}/>)}<button type="button" className="menu__swatch menu__swatch--none" aria-pressed={!wsMenu.color} aria-label={tr("No colour")} title={tr("No colour")} onClick={() => void updateWorkspace(wsMenu.id, { color: null })}><Icon name="x" size={10}/></button></div>
      {tr(chatsOf(wsMenu).length ? <button role="menuitem" className="menu__item menu__item--hinted" disabled={!!wsMenu.locked} onClick={() => { if (wsMenu.locked) return; setNavOpen(false); setBulkIds([]); setBulkWs(wsMenu); setWsMenuId(null); }}><Icon name="trash"/><span className="menu-hint"><strong>{tr("Delete chats…")}</strong><small>{tr(wsMenu.locked ? 'Unlock the project to delete chats' : 'Choose the chats to delete')}</small></span></button> : null)}
      {tr(<button role="menuitem" className="menu__item menu__item--danger menu__item--hinted" disabled={!!wsMenu.locked} onClick={() => { if (wsMenu.locked) return; askDeleteWs(wsMenu); }}><Icon name="trash"/><span className="menu-hint"><strong>{tr("Delete project…")}</strong><small>{tr(wsMenu.locked ? 'Unlock the project to delete it' : 'Removes the project, its chats and, if you choose, its folder')}</small></span></button>)}
      {tr(<button role="menuitem" className="menu__item menu__item--danger menu__item--hinted" onClick={() => { setNavOpen(false); setRemoveWorkspaceId(wsMenu.id); setWsMenuId(null); }}><Icon name="x"/><span className="menu-hint"><strong>{tr("Remove from sidebar")}</strong><small>{tr("The folder and its files stay on disk")}</small></span></button>)}
    </FloatingMenu> : null)}
    {tr(menuId && menuSession ? <FloatingMenu anchor={menuTrigger.current} point={menuPoint} width={292} title={tr("Actions for {0}", [sessionTitle(menuSession)])} onClose={closeMenu}>
      <button role="menuitem" className="menu__item" onClick={() => { setName(sessionTitle(menuSession)); setNavOpen(false); setRenameId(menuId); setMenuId(null); }}><Icon name="pencil"/>{tr("Rename")}</button>
      <button role="menuitem" className="menu__item menu__item--hinted" onClick={() => { togglePin(menuId); closeMenu(); }}><Icon name="pin"/><span className="menu-hint"><strong>{tr(menuSession.pinned ? 'Unpin' : 'Pin')}</strong><small>{tr(menuSession.pinned ? 'Back to its place in the list' : 'Keeps it at the top of the list')}</small></span></button>
      <button role="menuitem" className="menu__item menu__item--hinted" onClick={() => { if (menuSession.archived) toggleArchive(menuId); else archiveChatWithUndo(menuSession); closeMenu(); }}><Icon name="folder"/><span className="menu-hint"><strong>{tr(menuSession.archived ? 'Unarchive' : 'Archive')}</strong><small>{tr(menuSession.archived ? 'Brings the chat back to the list' : 'Hides the chat; nothing is deleted')}</small></span></button>
      <button role="menuitem" className="menu__item menu__item--danger menu__item--hinted" disabled={chatLocked} onClick={() => { if (chatLocked) return; setNavOpen(false); setDeleteId(menuId); setMenuId(null); }}><Icon name="trash"/><span className="menu-hint"><strong>{tr("Delete chat")}</strong><small>{tr(chatLocked ? 'Unlock the project to delete chats' : 'Removes the conversation for good')}</small></span></button>
    </FloatingMenu> : null)}
    <Dialog open={!!renameId} compact title={tr("Rename chat")} onClose={() => setRenameId(null)} actions={<><Btn onClick={() => setRenameId(null)}>{tr("Cancel")}</Btn><Btn variant="primary" disabled={!name.trim()} onClick={() => {
                if (renameId)
                    renameSession(renameId, name.trim());
                setRenameId(null);
            }}>{tr("Save name")}</Btn></>}><label className="input-field" htmlFor="chat-name"><span>{tr("Chat name")}</span><input className="ns-input" id="chat-name" value={name} onFocus={e => e.currentTarget.select()} onChange={e => setName(e.target.value)}/></label></Dialog>
    <Dialog open={!!renameWsId} compact title={tr("Rename workspace")} onClose={() => setRenameWsId(null)} actions={<><Btn onClick={() => setRenameWsId(null)}>{tr("Cancel")}</Btn><Btn variant="primary" disabled={!wsName.trim()} onClick={() => {
                if (renameWsId)
                    void renameWorkspace(renameWsId, wsName.trim());
                setRenameWsId(null);
            }}>{tr("Save name")}</Btn></>}><label className="input-field" htmlFor="workspace-name"><span>{tr("Workspace name")}</span><input className="ns-input" id="workspace-name" value={wsName} onFocus={e => e.currentTarget.select()} onChange={e => setWsName(e.target.value)}/></label><p className="small muted">{tr("Only the name changes. The folder stays where it is.")}</p></Dialog>
    <Dialog open={!!settingsWs} compact title={tr("Project settings")} onClose={() => setSettingsWs(null)} actions={<><Btn onClick={() => setSettingsWs(null)}>{tr("Cancel")}</Btn><Btn variant="primary" onClick={() => {
                if (!settingsWs)
                    return;
                const defaults = projectDefaults({ model: settingsModel, mode: wsMode, useTools: wsTools });
                void updateWorkspace(settingsWs.id, { defaults }).then(ws => { if (ws)
                    setSettingsWs(null); });
            }}>{tr("Save settings")}</Btn></>}><p className="small muted">{tr("A chat started in this project begins with these. A chat keeps the choices you make in it.")}</p><label className="input-field"><span>{tr("Mode")}</span><Select value={wsMode} onChange={value => setWsMode(value as ChatMode)} ariaLabel={tr("Mode")} options={[{ value: 'manual', label: 'Build' }, { value: 'plan', label: 'Plan' }, { value: 'bypass', label: 'Bypass permissions' }]}/></label><label className="input-field"><span>{tr("Model")}</span><Select value={wsModel} onChange={setWsModel} ariaLabel={tr("Model")} translateLabels={false} options={[{ value: '', label: tr('The model loaded in the app') }, ...(providers?.connections ?? []).flatMap(c => c.models.map(m => ({ value: `${c.id}:${m.id}`, label: `${m.name} · ${c.name}` })))]}/></label>{settingsModel ? <p className="small muted">{tr("Connected tools run with the local model. They stay off while this project starts on an API model.")}</p> : <label className="row small"><input type="checkbox" checked={wsTools} onChange={e => setWsTools(e.target.checked)}/>{tr("Use connected tools")}</label>}</Dialog>
    <Dialog open={!!deleteId} compact title={tr("Delete this chat?")} onClose={() => setDeleteId(null)} actions={<><Btn onClick={() => setDeleteId(null)}>{tr("Keep chat")}</Btn><Btn variant="danger" onClick={() => {
                if (deleteId)
                    deleteSession(deleteId);
                setDeleteId(null);
            }}>{tr("Delete chat")}</Btn></>}><p>{tr("This chat will be permanently deleted.")}</p></Dialog>
    <Dialog open={!!bulkWs} compact title={tr("Delete these chats?")} onClose={closeBulk} actions={<><Btn onClick={closeBulk}>{tr("Cancel")}</Btn><Btn variant="danger" disabled={!bulkIds.length} onClick={() => {
                deleteSessions(bulkIds);
                closeBulk();
            }}>{tr(bulkIds.length === 1 ? "Delete {0} chat" : "Delete {0} chats", [bulkIds.length])}</Btn></>}><p>{tr("The chats are removed for good. Files in the project stay on your computer.")}</p>
        {tr(bulkChats.length ? <label className="row small bulk-chats__all"><input type="checkbox" checked={bulkIds.length === bulkChats.length} onChange={e => setBulkIds(e.target.checked ? bulkChats.map(s => s.id) : [])}/>{tr("Select all")}</label> : null)}
        {tr(bulkChats.length ? <div className="bulk-chats">{bulkChats.map(s => <label className="row small" key={s.id}><input type="checkbox" checked={bulkIds.includes(s.id)} onChange={e => setBulkIds(ids => e.target.checked ? [...ids, s.id] : ids.filter(id => id !== s.id))}/><span className="bulk-chats__title">{sessionTitle(s)}</span><span className="xs muted">{relTimeShort(s.updatedAt)}</span></label>)}</div> : <p className="small muted">{tr("No chats yet")}</p>)}</Dialog>
    <Dialog open={!!removeWorkspaceId} title={tr("Remove workspace from sidebar?")} onClose={() => setRemoveWorkspaceId(null)} actions={<><Btn onClick={() => setRemoveWorkspaceId(null)}>{tr("Keep workspace")}</Btn><Btn onClick={() => {
                if (removeWorkspaceId)
                    void removeWorkspace(removeWorkspaceId).then(() => setRemoveWorkspaceId(null));
            }}>{tr("Remove from sidebar")}</Btn></>}><p>{tr("Files stay on your computer. Add this folder again to reopen its chats.")}</p></Dialog>
    <Dialog open={!!deleteWs} compact title={tr("Delete this project?")} onClose={() => setDeleteWs(null)} actions={<><Btn onClick={() => setDeleteWs(null)}>{tr("Keep project")}</Btn><Btn variant="danger" disabled={!deleteWs || !!deleteWs.locked} onClick={() => {
                const ws = deleteWs;
                if (!ws)
                    return;
                setDeleteWs(null);
                void deleteWorkspace(ws.id, deleteFolder).then(result => { if (result)
                    setDeleteFolder(false); });
            }}>{tr("Delete project")}</Btn></>}><p>{tr(deleteWsChats.length === 1 ? "{0} and its chat are removed for good. This cannot be undone." : "{0} and its {1} chats are removed for good. This cannot be undone.", [deleteWs?.name ?? '', String(deleteWsChats.length)])}</p>
        <label className="row small"><input type="checkbox" checked={deleteFolder} onChange={e => setDeleteFolder(e.target.checked)}/>{tr("Also delete the folder and its files")}</label>
        {deleteFolder ? <p className="small muted">{tr("All files in {0} are removed from this computer too.", [deleteWs?.path ?? ''])}</p> : <p className="small muted">{tr("The folder and its files stay on disk")}</p>}</Dialog>
    <Dialog open={!!shareWs} compact title={tr("Share this project")} onClose={() => { setShareWs(null); setShareResult(null); }} actions={<><Btn onClick={() => { setShareWs(null); setShareResult(null); }}>{tr("Close")}</Btn><Btn variant="primary" disabled={shareBusy} onClick={() => {
                if (!shareWs)
                    return;
                setShareBusy(true);
                void shareWorkspace(shareWs.id).then(result => { setShareBusy(false); if (result)
                    setShareResult(result); });
            }}>{tr(shareBusy ? 'Exporting…' : 'Export chats')}</Btn></>}><p>{tr("Nostroma writes the chats of this project into one Markdown file on this computer. Nothing is uploaded.")}</p>{shareResult ? <><label className="input-field" htmlFor="share-path"><span>{tr("File")}</span><div className="row"><input className="ns-input" id="share-path" readOnly value={shareResult.path}/><CopyBtn text={shareResult.path} label={tr("the path")} title={tr("Copy path")}/></div></label><p className="small muted">{tr("{0} chats are in it. Send the file, or copy the path for whatever you use to share files.", [shareResult.chats])}</p></> : null}</Dialog>
    <Dialog open={!!gitWs} compact title={tr("Connect with Git")} onClose={() => setGitWs(null)} actions={<><Btn onClick={() => setGitWs(null)}>{tr("Close")}</Btn><Btn variant="primary" disabled={gitBusy || !gitRemote.trim()} onClick={() => {
                if (!gitWs)
                    return;
                setGitBusy(true);
                void connectWorkspaceGit(gitWs.id, gitRemote.trim()).then(info => { setGitBusy(false); if (info)
                    setGitInfo(info); });
            }}>{tr(gitInfo?.repo ? 'Set remote' : 'Connect')}</Btn></>}>{gitInfo === null ? <p className="small muted">{tr("Checking what git says about this folder…")}</p> : gitInfo.repo ? <p>{tr("This folder is a Git repository. Branch {0}; {1} changed files. Origin: {2}.", [gitInfo.branch ?? '—', String(gitInfo.changed ?? 0), gitInfo.remote ?? tr('none')])}</p> : <p>{tr("This folder is not a Git repository yet. Nostroma starts one here and uses the address you type as origin; the files are not committed or pushed.")}</p>}<label className="input-field" htmlFor="git-remote"><span>{tr("Repository")}</span><input className="ns-input" id="git-remote" value={gitRemote} placeholder={tr('owner/name or https://…')} onChange={e => setGitRemote(e.target.value)}/></label></Dialog>
    <Dialog open={recentOpen} title={tr("All chats")} onClose={() => setRecentOpen(false)}><div className="stack"><label className="row small"><input type="checkbox" checked={includeArchived} onChange={e => setIncludeArchived(e.target.checked)}/>{tr("Include archived chats")}</label><input type="search" className="ns-input" placeholder={tr("Search chats…")} aria-label={tr("Search all chats")} value={query} onChange={e => setQuery(e.target.value)}/>{tr(matching.map(s => <div className="recent-chat" key={s.id}><button type="button" className="recent-chat__open" onClick={() => { selectSession(s.id); go('chat', s.id); setRecentOpen(false); }}><span className="recent-chat__title">{sessionTitle(s)}</span>{tr(s.archived ? <span className="xs muted">{tr('Archived')}</span> : null)}<span className="xs muted">{tr(relTime(s.updatedAt))}</span></button><button type="button" className="ns-btn ns-btn--icon recent-chat__archive" aria-label={tr(s.archived ? 'Unarchive {0}' : 'Archive {0}', [sessionTitle(s)])} title={tr(s.archived ? 'Unarchive {0}' : 'Archive {0}', [sessionTitle(s)])}                 onClick={() => { if (s.archived) toggleArchive(s.id); else archiveChatWithUndo(s); }}><Icon name="folder" size={16}/></button></div>))}{tr(!matching.length ? <p className="small muted">{tr("No matching chats. Try another search.")}</p> : null)}</div></Dialog>
    {tr(wsAreaMenu ? <FloatingMenu point={wsAreaMenu} width={252} title={tr("Chats")} onClose={() => setWsAreaMenu(null)}>
      <button role="menuitem" className="menu__item" onClick={() => { setWsAreaMenu(null); runCommand('new'); }}><Icon name="new-chat"/>{tr("New chat")}</button>
      <button role="menuitem" className="menu__item" onClick={() => { setWsAreaMenu(null); setSearchOpen(true); }}><Icon name="search"/>{tr("Search chats")}</button>
      <button role="menuitem" className="menu__item" onClick={() => { setWsAreaMenu(null); void pickWorkspace().then(path => path ? addWorkspace(path) : undefined); }}><Icon name="folder-plus"/>{tr("Add a workspace folder")}</button>
    </FloatingMenu> : null)}
    {tr(engineMenu ? <FloatingMenu point={engineMenu} width={232} title={tr("Model")} onClose={() => setEngineMenu(null)}>
      <button role="menuitem" className="menu__item" onClick={() => { setEngineMenu(null); go('models'); }}><Icon name="models"/>{tr("Open {0}", [tr("Models")])}</button>
      {tr(canEject ? <button role="menuitem" className="menu__item" disabled={ejectDisabled} onClick={() => { if (ejectDisabled) return; setEngineMenu(null); void ejectModel(); }}><Icon name="eject"/>{tr("Unload model")}</button> : null)}
    </FloatingMenu> : null)}
  </>;
}
/**
 * Archives a chat and offers it back in a notice. The chat leaves the tree (or the "All chats" list) at once, so the
 * notice is the only way back that does not mean opening the menu again or ticking "Include archived chats".
 */
function archiveChatWithUndo(session: Pick<Session, 'id' | 'title' | 'messages' | 'defaultTitle'>) {
    toggleArchive(session.id);
    const id = pushToast('info', tr('Chat archived'), sessionTitle(session), { label: tr('Undo'), run: () => { toggleArchive(session.id); dismissToast(id); } }, 9000);
}

function RecentChatLink({ session, active, slot, unread, busy, now }: {
    session: Session;
    active: boolean;
    slot: number;
    unread: boolean;
    /* The clock the tile's tooltip reads when the chat is answering: when the turn was born, it says how long it has run. */
    now: number;
    /* A turn running in this chat. The expanded list hides its unread dot behind a working ring, so the tile does the
       same: the answer arriving is the news, and the dot comes back when the turn ends. */
    busy: boolean;
}) {
    const marked = unread && !busy;
    const binding = bindingFor('chat:slot:' + slot, { key: String(slot), mod: true, shift: false, alt: false });
    const keys = bindingKeys(binding, MOD);
    const anchor = useRef<HTMLAnchorElement>(null);
    const tooltip = useRef<HTMLDivElement>(null);
    const id = useId();
    const [open, setOpen] = useState(false);
    const [position, setPosition] = useState({ left: 0, top: 0 });
    useLayoutEffect(() => {
        if (!open)
            return;
        const place = () => {
            const rect = anchor.current?.getBoundingClientRect();
            if (!rect)
                return;
            const { scale, viewport } = measureFrame();
            const height = tooltip.current?.getBoundingClientRect().height ?? 80 * scale;
            setPosition({ left: (rect.right + 12) / scale, top: Math.max(12, Math.min(rect.top, viewport.height - height - 12)) / scale });
        };
        place();
        window.addEventListener('resize', place);
        window.addEventListener('scroll', place, true);
        return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); };
    }, [open]);
    return <>
    {/* The slot carries the Stop of a chat that is answering: the tile is a link, and a button cannot go inside a link. */}
    <div className="nav-recent__slot">
    <a ref={anchor} className="navitem nav-recent__chat" href={href('chat', session.id)} aria-label={busy ? tr('{0} (working)', [sessionTitle(session)]) : marked ? tr('{0} (unread)', [sessionTitle(session)]) : sessionTitle(session)} aria-current={active ? 'page' : undefined} aria-describedby={open ? id : undefined} onClick={() => { setOpen(false); selectSession(session.id); }} onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)} onKeyDown={event => {
            if (event.key === 'Escape' && open) {
                event.preventDefault();
                event.stopPropagation();
                setOpen(false);
            }
        }}>{tr(busy ? <span className="navsession__working nav-chat-working" aria-hidden="true"><NonoTwist className="navsession__twist" /></span> : <><Icon name="chat"/>{marked ? <span className="nav-chat-unread" aria-hidden="true"/> : null}</>)}</a>
    {tr(busy ? <button type="button" className="nav-chat-stop" aria-label={tr('Stop chat')} title={tr('Stop chat')} onClick={event => { event.preventDefault(); event.stopPropagation(); stopChat(session.id); setOpen(false); }}><Icon name="stop" size={10}/></button> : null)}
    </div>
    {open ? createPortal(<div ref={tooltip} id={id} role="tooltip" className="nav-chat-tooltip" style={position}><strong>{sessionTitle(session)}</strong><span>{session.messages.length ? recentChatDescription(session) : tr(recentChatDescription(session))}</span>{busy ? <span>{(() => { const since = turnStartedAt(session.id); return !since ? tr('Working') : <>{tr('Working')} · {sinceWords(now - since)}</>; })()}</span> : null}{tr(binding ? <kbd className="nav-chat-shortcut">{tr(keys.join(" "))}</kbd> : null)}</div>, document.body) : null}
  </>;
}
function NavLink({ route, label, icon, current, meta }: {
    route: Route;
    label: string;
    icon: IconName;
    current: string;
    meta?: string;
}) {
    /* A second press on the page already in front of you goes back to the chat
       with the project in hand: these destinations are where you go, not where you
       stay, and leaving a page you are already on should not be a dead click. */
    const activeSession = useStore(s => s.activeSession);
    const here = current === route;
    return <a className="navitem" href={href(route)} aria-current={here ? 'page' : undefined} title={tr(label)} aria-label={tr(label)} onClick={event => {
        if (!here)
            return;
        event.preventDefault();
        go('chat', activeSession ?? undefined);
    }}><Icon name={icon}/><span className="navitem__text">{tr(label)}</span>{tr(meta ? <span className="navitem__meta">{tr(meta)}</span> : null)}</a>;
}
/* The rows the "More" menu held: they are ordinary navigation and belong in the
   column, where they can be scrolled to. */
function NavExtra({ current }: {
    current: string;
}) {
    const [quitOpen, setQuitOpen] = useState(false);
    const appMode = useAppMode();
    return <><NavLink route="settings" label={tr("Settings")} icon="settings-cog" current={current}/>
    <ProfileLink/>
    {appMode.canQuit ? <button type="button" className="navitem" onClick={() => { setNavOpen(false); setQuitOpen(true); }}><Icon name="x"/><span className="navitem__text">{tr("Quit Nostroma")}</span></button> : null}
    <QuitNostromaDialog open={quitOpen} onClose={() => setQuitOpen(false)}/></>;
}

/** The current profile's name, beside the way into its settings. */
function ProfileLink() {
    const [name, setName] = useState<string | null>(null);
    useEffect(() => {
        let live = true;
        const read = () => {
            profileState().then(state => {
                if (!live)
                    return;
                setName(state.profiles.find(profile => profile.id === state.running)?.name ?? state.name);
            }, () => { /* Older hosts have no profile endpoint: the row stays out of the way. */ });
        };
        read();
        window.addEventListener(PROFILE_CHANGED, read);
        return () => { live = false; window.removeEventListener(PROFILE_CHANGED, read); };
    }, []);
    if (!name)
        return null;
    return <button type="button" className="navitem" title={tr("Profile settings for {0}", [name])} aria-label={tr("Profile settings for {0}", [name])} onClick={() => { setNavOpen(false); setSettingsSection('Profiles'); go('settings'); }}><Icon name="user"/><span className="navitem__text">{name}</span><Icon name="pencil" size={14} className="navitem__meta"/></button>;
}
