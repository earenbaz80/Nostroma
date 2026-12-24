import { tr } from '../lib/i18n';
/** App shell: routes, setup takeover, palette, toasts. */
import { useNative } from '../lib/native';
import { Component, Suspense, useDeferredValue, useEffect, useRef, useState, type ReactNode } from 'react';
import { useSurfaceFocus } from '../lib/focus';
import { reopenGuide, useLocation } from '../lib/router';
import { bootOnce, bootstrap, setNavOpen, setFocus, setSettingsSection, startActiveChatsWatch, useStore, } from '../lib/store';
import { APP_TOUR_EVENT, markTourDone, tourDone } from '../lib/app-tour';
import { installRetroSounds, setRetroSoundsEnabled } from '../lib/retro-sound';
import { Sidebar } from './Sidebar';
import { CommandPalette } from './CommandPalette';
import { ShortcutsDialog } from './Shortcuts';
import { FolderPathDialog } from '../components/FolderPathDialog';
import { MOD, handleAppShortcut, runCommand } from '../lib/commands';
import { useMedia } from '../lib/responsive';
import { ActionError, Btn, IconBtn, Toasts } from '../components/ui';
import { Brand } from '../components/Brand';
import { WindowBar } from '../components/WindowBar';
import { Workbench } from '../components/Workbench';
import { BootScreen } from '../components/BootScreen';
import { ProfileGate } from '../components/Profiles';
import { ChatScreen } from '../screens/Chat';
import { Nono } from '../components/Nono';
import { lazyScreen, useLoadedModule } from '../lib/lazy-screen';
// A reload is not a decision, and the App guide is a page being read: it comes
// back before React reads the hash (see reopenGuide), so this session's close
// stays a close while a reload lands where the person was. Module scope, so it
// runs once per page rather than on every render.
reopenGuide();
// The start screen is Chat. Every other screen loads the first time it is opened (7.1), so the first start reads and runs less code.
const loadSetup = () => import('../screens/Setup');
const loadSettings = () => import('../screens/Settings');
const loadTour = () => import('../components/AppTour');
const ModelRunScreen = lazyScreen(() => import('../screens/ModelRun'), (m) => m.ModelRunScreen);
const MonitorScreen = lazyScreen(() => import('../screens/Monitor'), (m) => m.MonitorScreen);
const TasksScreen = lazyScreen(() => import('../screens/Tasks'), (m) => m.TasksScreen);
function AppShell() {
    useStore(s => s.language);
    const location = useLocation();
    const rail = useStore((s) => s.rail);
    const ready = useStore((s) => s.ready);
    const setup = useStore((s) => s.setup);
    const paletteOpen = useStore((s) => s.paletteOpen);
    const focus = useStore((s) => s.focus);
    const firstRunOpen = useStore((s) => s.setupOpen);
    const [tourOpen, setTourOpen] = useState(false);
    const setupRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        bootOnce();
        // Which chats are answering: the rail, the board and the start screen all read it, and a turn in another window
        // is in none of this window's own lists.
        return startActiveChatsWatch();
    }, []);
    useEffect(() => {
        window.addEventListener('keydown', handleAppShortcut);
        return () => window.removeEventListener('keydown', handleAppShortcut);
    }, []);
    /* The app draws its own menus where it has something to offer (chats, projects, models, the message box). Elsewhere the
       window's own menu (Back, Reload, Print, Save as) stays out of the way; text fields and links keep theirs, where
       spelling and link actions live. */
    useEffect(() => {
        const keepOwnMenu = (event: MouseEvent) => {
            if (event.defaultPrevented)
                return;
            const target = event.target instanceof Element ? event.target : null;
            if (target?.closest('input, textarea, [contenteditable="true"], a'))
                return;
            event.preventDefault();
        };
        document.addEventListener('contextmenu', keepOwnMenu);
        return () => document.removeEventListener('contextmenu', keepOwnMenu);
    }, []);
    const retroSounds = useStore(s => s.retroSounds);
    useEffect(() => { setRetroSoundsEnabled(retroSounds); }, [retroSounds]);
    useEffect(() => installRetroSounds(), []);
    /* The only layout the CSS names is the phone's: from 768px up the sidebar is
       the grid's first column at every width, so there is no compact mode. */
    const mobile = useMedia('(max-width: 767px)');
    /* Interface size is a zoom on <html>, which media queries do not see: at 125% on a
       900px window the page has 720px, at 150% 600px and at 200% 450px. Below 860px of
       page width the full sidebar would leave the chat too little room, so the sidebar
       folds to its rail, as it already does on a narrow window. */
    const uiScale = useStore(s => s.uiScale);
    const [pageWidth, setPageWidth] = useState(() => Math.round((typeof window === 'undefined' ? 0 : window.innerWidth) / (uiScale || 1)));
    useEffect(() => {
        const measure = () => setPageWidth(Math.round(window.innerWidth / (uiScale || 1)));
        measure();
        window.addEventListener('resize', measure);
        return () => window.removeEventListener('resize', measure);
    }, [uiScale]);
    const tight = !mobile && pageWidth > 0 && pageWidth <= 860;
    /* From 768px the Workbench is a column beside the chat. On a narrow window its
       opening folds the sidebar to its rail, so the conversation keeps enough room
       beside the dock instead of being squeezed. */
    const narrowDock = useMedia('(max-width: 1023px)');
    const [dockOpen, setDockOpen] = useState(false);
    useEffect(() => {
        const root = document.documentElement;
        const sync = () => setDockOpen(root.hasAttribute('data-workbench-open'));
        sync();
        const watch = new MutationObserver(sync);
        watch.observe(root, { attributes: true, attributeFilter: ['data-workbench-open'] });
        return () => watch.disconnect();
    }, []);
    const navOpen = useStore(s => s.navOpen);
    const navRef = useRef<HTMLElement>(null);
    // Only a phone has a drawer to close: above 767px the sidebar is a column, so
    // its state is `rail`, and walking to another page leaves it alone.
    useSurfaceFocus(navOpen && mobile, navRef);
    useEffect(() => { setNavOpen(false); }, [location.route, location.param, mobile]);
    // First run is a modal over the working shell rather than a takeover: the app
    // is visibly there behind it, which is far less daunting than a blank window
    // demanding five steps before anything appears.
    const setupOpen = location.route === 'setup' || (!!setup && !setup.complete && !setup.dismissed) || firstRunOpen;
    // Hook runs here, after setupOpen exists — see src/lib/focus.ts.
    // The dialogs open once their code has loaded, so they appear and take focus exactly as before.
    const setupCode = useLoadedModule(loadSetup, setupOpen);
    const setupShown = setupOpen && !!setupCode;
    useSurfaceFocus(setupShown, setupRef);
    const settingsWanted = location.query.get('settings') === '1';
    const settingsCode = useLoadedModule(loadSettings, settingsWanted);
    const tourCode = useLoadedModule(loadTour, tourOpen);
    /* Replay comes from Settings or the palette; the shell owns the surface so
       the tour can open over whichever screen the person was reading. */
    useEffect(() => {
        const show = () => setTourOpen(true);
        window.addEventListener(APP_TOUR_EVENT, show);
        return () => window.removeEventListener(APP_TOUR_EVENT, show);
    }, []);
    /* First run: wait until setup is out of the way, then give the chat one
       quiet moment before Nono speaks. A settings deep link is not an invite. */
    useEffect(() => {
        if (!ready || tourOpen || !setup || !(setup.complete || setup.dismissed) || setupOpen || settingsWanted || tourDone()) return;
        const timer = window.setTimeout(() => setTourOpen(true), 700);
        return () => window.clearTimeout(timer);
    }, [ready, setup, setupOpen, settingsWanted, tourOpen]);
    const closeTour = () => {
        markTourDone();
        setTourOpen(false);
    };
    // A retired route opens the Settings section that holds it (router.ts's RETIRED): #/serving is Settings → Server.
    const settingsSection = location.settingsSection;
    useEffect(() => {
        if (settingsSection) setSettingsSection(settingsSection as Parameters<typeof setSettingsSection>[0]);
    }, [settingsSection]);
    const routeShown = useDeferredValue(location.route);
    const forcedRail = tight || (dockOpen && narrowDock);
    return (<>
      <WindowBar />
      <div className="app" data-rail={mobile ? !navOpen : rail || forcedRail} data-layout={mobile ? 'mobile' : undefined} data-nav-open={navOpen || undefined} data-focus={focus && location.route === 'chat' || undefined}>
      <Sidebar containerRef={navRef} railForced={forcedRail}/>
      <BootScreen ready={ready}/>
      {tr(navOpen && mobile ? <button className="nav-scrim" tabIndex={-1} aria-hidden="true" aria-label={tr("Close navigation")} onClick={() => setNavOpen(false)}/> : null)}
      <main className="main">
        <div className="mobile-bar">
          <IconBtn name="panel" title={tr("Open navigation")} onClick={() => setNavOpen(true)}/>
          <Brand variant="lockup" height={24}/>
          <span className="spacer"/>
          <IconBtn name="new-chat" title={tr("New chat")} onClick={() => runCommand('new')}/>
        </div>
        <ConnectionBar />
        {/* The restart is offered from the palette on any screen, so its failure is
            shown by the shell rather than on one screen that happened to mount it. */}
        <ActionError />
        {tr(focus && location.route === 'chat' ? <FocusBar /> : null)}
        <Toasts />
        {tr(!ready ? <BootSkeleton /> : <Suspense fallback={<BootSkeleton />}>{settingsWanted ? (settingsCode ? <settingsCode.SettingsScreen /> : <BootSkeleton />) : <RouteView route={routeShown}/>}</Suspense>)}
        {/* The face follows the person to the screens beside the chat, with the
            advice of each screen. It hides itself with the same switch. */}
        {!settingsWanted && routeShown === 'tasks' ? <Nono surface="tasks" /> : null}
        {!settingsWanted && (routeShown === 'models' || routeShown === 'tuning') ? <Nono surface="models" /> : null}
      </main>
      <Workbench />
      <CommandPalette open={paletteOpen}/>
      <ShortcutsDialog />
      <FolderPathDialog />
      {tr(setupShown ? (<div className="setupmodal" role="dialog" aria-modal="true" aria-label={tr("Set up Nostroma")}>
          <div className="scrim" data-open="true" aria-hidden="true"/>
          <div className="setupmodal__surface" ref={setupRef}>
            {setupCode ? <setupCode.SetupScreen /> : null}
          </div>
        </div>) : null)}
      {tourOpen && tourCode ? <tourCode.AppTour onClose={closeTour}/> : null}
      </div>
    </>);
}
/**
 * Says when the host is not answering.
 *
 * `connection` has been tracked since the beginning and never rendered, so a
 * dead host looked exactly like an idle one: every panel simply empty, with no
 * statement that anything was wrong. For someone who does not know what a host
 * process is, "nothing works and nothing says why" is the worst possible state.
 */
function ConnectionBar() {
    const connection = useStore((s) => s.connection);
    const [retrying, setRetrying] = useState(false);
    if (connection === 'live')
        return null;
    const offline = connection === 'offline';
    return (<div className="connbar" data-state={connection} role="status">
      <span className="connbar__dot"/>
      <span className="connbar__text">
        {tr(offline ? (<>
            <strong>{tr("Nostroma isn\u2019t connected to its engine.")}</strong>{tr(" Your conversation and drafts are kept while it reconnects.")}</>) : (<>{tr("Connecting to the local engine\u2026")}</>))}
      </span>
      {tr(offline ? (<Btn variant="secondary" size="sm" icon="refresh" disabled={retrying} onClick={() => {
                setRetrying(true);
                void bootstrap().finally(() => setRetrying(false));
            }}>
          {tr(retrying ? 'Retrying…' : 'Retry')}
        </Btn>) : null)}
      {tr(offline ? <details className="connection-details"><summary>{tr("Connection details")}</summary><p className="xs">{tr("App host: ")}{tr(window.location.origin)}{tr(". Retained readings may be stale. Start the configured engine host, then retry.")}</p></details> : null)}
    </div>);
}
/**
 * The only chrome focus mode keeps: what is loaded, what it is doing, and the
 * way out. Everything else on this screen is the conversation.
 */
function FocusBar() {
    // The hints are chords, not decorations: on Windows the modifier is Ctrl and
    // Alt is spelled out, because ⌘ and ⌥ are not on that keyboard.
    const mac = MOD === '⌘';
    const native = useNative(), nativeCurrent = native?.instances.find(i => i.id === native.defaultId);
    const library = useStore((s) => s.library);
    const monitor = useStore((s) => s.monitor);
    const model = library?.variants.find((v) => v.id === library.loaded) ?? null;
    const phase = nativeCurrent ? (nativeCurrent.status === 'ready' ? nativeCurrent.phase : nativeCurrent.status) : monitor?.phase ?? 'idle';
    const state = ['error', 'unavailable'].includes(phase) ? 'idle' : phase === 'generating' || phase === 'reading' || phase === 'thinking' ? 'busy' : model || nativeCurrent ? 'ready' : 'idle';
    return (<div className="focusbar" data-state={state}>
      <span className="focusbar__dot"/>
      <span className="strong" style={{ color: 'var(--ns-ink)' }}>
        {tr(nativeCurrent?.label ?? model?.label ?? 'No model loaded')}
      </span>
      <span>
        {tr(phase === 'reading'
            ? 'reading prompt'
            : phase === 'generating'
                ? `generating · ${(nativeCurrent ? nativeCurrent.metrics?.live?.tok_s ?? 0 : monitor?.outputTps ?? 0).toFixed(1)} tok/s`
                : phase === 'thinking'
                    ? 'thinking'
                    : phase === 'error' ? 'engine error' : phase === 'unavailable' ? 'status unavailable' : phase === 'loading' ? 'loading' : model || nativeCurrent ? 'ready' : 'no model loaded')}
      </span>
      <span className="spacer"/>
      {/* Grouped, so each hint reads as one instruction rather than a row of
            loose keycaps. */}
      <span className="focusbar__keys">
        <span>
          {/* A chord reads as one key: the two caps sit tight together, with
            the space before the label doing the separating. */}
          <span className="focusbar__chord">
            <kbd>{mac ? '⌥↑' : 'Alt+↑'}</kbd>
            <kbd>{mac ? '⌥↓' : 'Alt+↓'}</kbd>
          </span>{tr("turns")}</span>
        <span>
          <kbd>{mac ? '⌘↓' : 'Ctrl+↓'}</kbd>{tr(" latest")}</span>
        <span>
          <kbd>{tr("Esc")}</kbd>{tr(" leave")}</span>
      </span>
      {/* The quietest control in the bar. It was the loudest thing in a mode
            whose whole purpose is to remove chrome. */}
      <IconBtn name="x" title={tr("Leave focus mode")} onClick={() => setFocus(false)}/>
    </div>);
}
function RouteView({ route }: {
    route: string;
}) {
    switch (route) {
        case 'chat':
            return <ChatScreen />;
        case 'models':
        case 'tuning':
            return <ModelRunScreen />;
        case 'monitor':
            return <MonitorScreen />;
        case 'tasks':
            return <TasksScreen />;
        default:
            return <ChatScreen />;
    }
}
function BootSkeleton() {
    return (<>
      <header className="main__head">
        <div className="col" style={{ gap: 8 }}>
          <div className="skel" style={{ width: 180, height: 24 }}/>
          <div className="skel" style={{ width: 320, height: 14 }}/>
        </div>
      </header>
      <div className="main__body">
        <div className="wrap stack">
          <div className="skel" style={{ height: 20, width: '60%' }}/><div className="skel" style={{ height: 20, width: '80%' }}/><div className="skel" style={{ height: 20, width: '70%' }}/>
        </div>
      </div>
    </>);
}
class AppBoundary extends Component<{
    children: ReactNode;
}, {
    failed: boolean;
}> {
    state = { failed: false };
    static getDerivedStateFromError() { return { failed: true }; }
    render() {
        if (!this.state.failed)
            return this.props.children;
        return <div className="app-recovery"><h1 className="h2">{tr("Nostroma couldn\u2019t show this screen")}</h1><p>{tr("Your saved conversations and settings are still available.")}</p><Btn variant="primary" onClick={() => { void bootstrap().then(() => this.setState({ failed: false })); }}>{tr("Retry")}</Btn></div>;
    }
}
/* A protected profile is asked for before the shell exists: nothing of the app is mounted while it is locked. */
export function App() { return <AppBoundary><ProfileGate><AppShell /></ProfileGate></AppBoundary>; }
