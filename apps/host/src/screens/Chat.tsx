import {currentLanguage, localeTag} from '../lib/i18n';
import { tr } from '../lib/i18n';
import { UsageDashboard } from '../components/UsageDashboard';
import { LoopDots } from '../components/LoopDots';
import { FloatingMenu } from '../components/FloatingMenu';
import { lazyScreen } from '../lib/lazy-screen';
import { measureFrame } from '../lib/overlay-place';
import { timeSkipPrompt, timeSkipTabId, type TimeSkipRun } from '../lib/time-skip';
import { ChatToolbar } from '../components/ChatToolbar';
import { Nono, type CueAction, checkSteps, writesFiles } from '../components/Nono';
import { useNonoPrefs } from '../lib/nono-prefs';
import { finishedReplies, replyProgress } from '../lib/reply-progress';
import { Vitals } from '../components/Vitals';
import { ChatModelPicker } from '../components/ChatModelPicker';
import { ChatTelemetry } from '../components/TelemetryPopover';
import { ArtifactCard } from '../components/ArtifactCard';
import { ChatMedia } from '../components/ChatMedia';
import { closePreviewTab } from '../lib/preview-tabs';
import { endPreviewDeferral, previewsDeferred } from '../lib/recovery';
import { messageArtifacts, openItem, syncArtifacts } from '../lib/preview-merge';
import { createImeGuard } from '../lib/ime-enter';
import { mainCodePreview, setSelectedPreviewId } from '../lib/code-preview';
import { ArtifactPanel } from '../components/ArtifactPanel';
import { PreviewResizeHandle } from '../components/PreviewResizeHandle';
import { DEFAULT_PREVIEW_FRACTION, PREVIEW_SPLIT_KEY, previewWidth } from '../lib/preview-layout';
import { ComposerControls } from '../components/ComposerControls';
import { ChatPhotos } from '../components/ChatPhotos';
import { useChatPhotos, removeChatPhoto } from '../lib/chat-photos';
import { useChatFolder } from '../lib/chat-folder';
import { useNative } from '../lib/native';
import { COMPACT_FILES_FROM, mainResult, previewOf } from '../lib/deliverables';
import { noModelNotice } from '../lib/no-model';
import { ReasoningBlock } from '../components/ReasoningBlock';
import { StatusLine } from '../components/StatusLine';
import { GoalBar } from '../components/GoalBar';
import { PlanCard, PlanPanel, QueuedMessages } from '../components/PlanCard';
import { DropZone, DROP_EVENT, pastedFiles } from '../components/DropZone';
import { ActivityLine, DraftLines, EditedFiles, FileCard, FilesSummary, SkillsUsed } from '../components/Deliverables';
import { queueMessage, usePlan, usePlanQuiet } from '../lib/plan';
import { openSandboxConsole } from '../lib/sandbox-alerts';
import { plainFailureText } from '../lib/plain-errors';
import { contextRecovery } from '../lib/context-recovery';
import { useLiveStatus } from '../lib/live-status';
import { ApprovalDock, SCOPE } from '../components/ApprovalCard';
import { ReviewProposalCard, visibleProposals } from '../components/ReviewProposalCard';
import { SEARCH_CHATS, SearchChatsCard, searchChatsData, searchChatsDataFromText } from '../components/SearchChatsCard';
import { artifactFromUrl, type PreviewArtifact } from '../lib/artifacts';
import { openExternal } from '../lib/open-external';
import { busyPlan, parkedReady } from '../lib/while-busy';
import { composeQuoted, parseQuoted, type Quote } from '../lib/quotes';
import { localIdeas, modelIdeas, type IdeaMode } from '../lib/nono-ideas';
/** Chat — talk to the one loaded model. */
import { memo, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Markdown } from '../components/Markdown';
import { Btn, Icon, IconBtn, ErrorNotice, type IconName } from '../components/ui';
import { composerCap, scrollBehavior } from '../lib/responsive';
import { relTime, cx, duration, tokens, tps } from '../lib/format';
import { outgoingMessage } from '../lib/chat-options';
import { addQuote, clearQuotes, go, getState, removeQuote, createSubagentExample, parkMessage, takeParked, pushToast, setPreviewTabClosed, branchFrom, continueLast, markRead, retryLast, selectSession, rewindTo, sendMessage, startNewChat, stopStreaming, useStore, } from '../lib/store';
import { CopyBtn, CopyMenuItem, MenuCloseContext } from '../components/CopyBtn';
import { KEYS_UP, PILL_DISTANCE, distanceFromBottom, followAfterScroll, wheelLeavesBottom } from '../lib/follow-scroll';
import { getSlashCommands } from '../lib/commands';
import { openTerminal, runInTerminal } from '../lib/workbench-bridge';
import { useLocation } from '../lib/router';
import { composerSends } from '../lib/shortcut-bindings';
import { fieldSelection, runFieldEdit, type FieldEdit } from '../lib/field-edit';
import { playRetroSound } from '../lib/retro-sound';
import type { ChatMessage, Session, ToolCall } from '../lib/types';
// The Time-skip panel and its progress card are only drawn in a chat that has a Time-skip run: their code loads then (and a few seconds after start, see main.tsx).
const TimeSkipPanel = lazyScreen(() => import('../components/TimeSkipPanel'), (m) => m.TimeSkipPanel);
const TimeSkipWorking = lazyScreen(() => import('../components/TimeSkipWorking'), (m) => m.TimeSkipWorking);
export function ChatScreen() {
    const location = useLocation();
    const focusMessage = location.query.get('message');
    const sessions = useStore((s) => s.sessions);
    const activeId = useStore((s) => s.activeSession);
    const library = useStore((s) => s.library);
    const streaming = useStore((s) => s.streaming);
    const whileBusy = useStore(s => s.whileBusy);
    const setup = useStore(s => s.setup);
    const setupFlag = useStore(s => s.setupOpen);
    const setupVisible = location.route === 'setup' || setupFlag || !!setup && !setup.complete && !setup.dismissed;
    const session: Session | null = useMemo(() => {
        const wanted = location.param ?? activeId;
        return sessions.find((s) => s.id === wanted) ?? sessions[0] ?? null;
    }, [sessions, activeId, location.param]);
    /* A conversation you are watching is read by definition — including while a
       reply streams into it. Without this, switching away from a session that
       answered you would mark it unread. */
    const messageCount = session?.messages.length ?? 0;
    useEffect(() => {
        if (session && session.id === activeId && !streaming)
            markRead(session.id);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [session?.id, messageCount, streaming]);
    const parked = useStore(s => (session ? s.parked[session.id] : undefined));
    const quotes = useStore(s => (session ? s.quotes[session.id] : undefined)) ?? NO_QUOTES;
    // Selecting words in a message offers to quote just them (#4785).
    const [selection, setSelection] = useState<{ text: string; messageId: string; role: 'user' | 'assistant'; x: number; y: number } | null>(null);
    useEffect(() => {
        const read = () => {
            const sel = window.getSelection();
            const el = scroller.current;
            if (!sel || sel.isCollapsed || !sel.rangeCount || !el) { setSelection(null); return; }
            const range = sel.getRangeAt(0);
            const node = range.commonAncestorContainer;
            const host = (node instanceof Element ? node : node.parentElement)?.closest('.ns-msg');
            const text = sel.toString().trim();
            if (!host || !el.contains(host) || text.length < 2) { setSelection(null); return; }
            const rect = range.getBoundingClientRect();
            // screen units of this engine, written back in the page's own pixels (lib/overlay-place.ts: Interface size zooms the page)
            const { scale, viewport } = measureFrame();
            setSelection({ text, messageId: host.getAttribute('data-message-id') ?? '', role: host.classList.contains('ns-msg--user') ? 'user' : 'assistant', x: Math.min(viewport.width - 96 * scale, Math.max(8, rect.left)) / scale, y: Math.max(8, rect.top - 40 * scale) / scale });
        };
        document.addEventListener('selectionchange', read);
        return () => document.removeEventListener('selectionchange', read);
    }, [session?.id]);
    // Messages parked while an answer was written (Send after, Interrupt) go one by one, each when the chat is quiet again,
    // and only from the chat that is also the active one: sendMessage sends to that one (#5806, parkedReady).
    useEffect(() => {
        if (!session || !parkedReady(session.id, activeId, streaming, parked?.length ?? 0))
            return;
        const next = takeParked(session.id);
        if (next !== undefined)
            void sendMessage(next);
    }, [streaming, parked?.length, session?.id, activeId]);
    const [draft, setDraft] = useState('');
    const draftRef = useRef(draft);
    draftRef.current = draft;
    const draftKey = `nostroma.chat-draft.${session?.id ?? 'new'}`;
    useEffect(() => {
        setDraft(sessionStorage.getItem(draftKey) ?? '');
        if (session && session.id !== activeId)
            selectSession(session.id);
    }, [draftKey]);
    const updateDraft = (value: string) => { setDraft(value); sessionStorage.setItem(draftKey, value); };
    /* The chat options menu asks for a skill learned from this conversation. The slash command stays in the box so the
       person can add a focus, or press Send as it is. */
    useEffect(() => {
        const learn = () => { if (draftRef.current.trim()) { pushToast('info', tr('Your message is still in the box'), tr('Clear the box first: it already has a message.')); return; } updateDraft('/learn '); requestAnimationFrame(() => textarea.current?.focus()); };
        window.addEventListener('nostroma:learn', learn);
        return () => window.removeEventListener('nostroma:learn', learn);
    }, [draftKey]);
    /* A file opens in the sidebar: the face reads down its first lines once, on
       its own clock. The number rises with every file, so opening another one
       asks again, and the chat never keeps the turn's length. */
    const [filesRead, setFilesRead] = useState(0);
    /* A step writes a file: the face narrows and ticks, the way a cursor does. */
    const writingFiles = writesFiles(session?.messages.at(-1));
    /* A shell step runs (the project's checks, or a long command): the arc
       around the pair starts filling when the command starts and completes with
       its result, so Bypass — where nobody is asked first — shows both steps. */
    const check = checkSteps(session?.messages.at(-1));
    const splitRef = useRef<HTMLDivElement>(null);
    const [splitWidth, setSplitWidth] = useState(0);
    const [previewFraction, setPreviewFraction] = useState(() => {
        try {
            const saved = localStorage.getItem(PREVIEW_SPLIT_KEY);
            return saved && Number.isFinite(Number(saved)) ? Number(saved) : DEFAULT_PREVIEW_FRACTION;
        }
        catch {
            return DEFAULT_PREVIEW_FRACTION;
        }
    });
    useEffect(() => {
        const timer = setTimeout(() => {
            try {
                localStorage.setItem(PREVIEW_SPLIT_KEY, String(previewFraction));
            }
            catch { }
        }, 180);
        return () => clearTimeout(timer);
    }, [previewFraction]);
    useEffect(() => {
        if (!splitRef.current)
            return;
        const ro = new ResizeObserver(entries => setSplitWidth(entries[0].contentRect.width));
        ro.observe(splitRef.current);
        return () => ro.disconnect();
    }, [session?.id]);
    const [expanded, setExpanded] = useState(false);
    useEffect(() => { setExpanded(false); }, [session?.id]);
    useEffect(() => {
        if (!expanded)
            return;
        const exit = (e: KeyboardEvent) => {
            if (e.key === 'Escape')
                setExpanded(false);
        };
        document.addEventListener('keydown', exit);
        return () => document.removeEventListener('keydown', exit);
    }, [expanded]);
    const [previews, setPreviews] = useState<PreviewArtifact[]>([]);
    const [selectedPreview, setSelectedPreview] = useState<string | null>(null);
    const timeSkipRuns = (session?.timeSkips ?? []).filter(run => session?.messages.some(m => m.timeSkipId === run.id && m.role === 'assistant') && (!run.job || (run.job.files?.length ?? 0) > 0));
    const runTabs = timeSkipRuns.map((run, i) => ({ id: timeSkipTabId(run.id), title: timeSkipRuns.length > 1 ? `Time-skip ${i + 1}` : 'Time-skip', icon: 'branch' as const, controls: 'time-skip-content' })).filter(tab => !session?.closedPreviews?.includes(tab.id));
    const plan = usePlan(session?.id);
    const planTabId = session ? `plan:${session.id}` : '';
    const planTab = plan && plan.state !== 'rejected' && !session?.closedPreviews?.includes(planTabId) ? [{ id: planTabId, title: 'Plan', icon: 'check' as const, controls: 'plan-content' }] : [];
    const planShown = planTab.length > 0 && selectedPreview === planTabId;
    const planRunId = plan?.state === 'running' ? plan.id : '';
    useEffect(() => { if (planRunId && planTabId && !session?.closedPreviews?.includes(planTabId)) setSelectedPreview(planTabId); }, [planRunId]);
    // The chat shows every run of this chat (a running one has no files yet, so no tab); the sidebar tabs only those with something to compare.
    const allTimeSkipRuns = session?.timeSkips ?? [];
    const extraTabs = [...runTabs, ...planTab];
    const selectedRun = timeSkipRuns.find(run => timeSkipTabId(run.id) === selectedPreview);
    const inlinePreview = splitWidth >= (selectedRun || planShown ? 760 : 1120);
    const paneWidth = previewWidth(splitWidth, previewFraction);
    const splitStyle = inlinePreview && selectedPreview && !expanded ? { gridTemplateColumns: `minmax(0,1fr) ${paneWidth}px` } : undefined;
    const resizeHandle = !setupVisible && inlinePreview && selectedPreview && !expanded ? <PreviewResizeHandle container={splitRef} total={splitWidth} fraction={previewFraction} onChange={setPreviewFraction} controls={selectedRun ? 'time-skip-content' : planShown ? 'plan-content' : 'artifact-content'}/> : null;
    const runCount = timeSkipRuns.length;
    const previewCount = session?.messages.reduce((n, m) => n + (m.artifacts?.length ?? 0), 0) ?? 0;
    useEffect(() => { const items = [...new Map((session?.messages.flatMap(m => m.artifacts ?? []) ?? []).map(a => [a.id, a])).values()]; setPreviews(items.filter(a => !session?.closedPreviews?.includes(a.id))); setSelectedPreview(session && previewsDeferred(session.id) || session?.closedPreviews?.includes(session.previewOpen ?? '') ? null : session?.previewOpen?.startsWith('time-skip:') && !timeSkipRuns.some(r => timeSkipTabId(r.id) === session.previewOpen) ? null : session?.previewOpen ?? null); }, [session?.id]);
    useEffect(() => {
        // A message's copy of a file never replaces one that was read later (lib/preview-merge.ts); nothing changed = the same array = no update.
        const items = messageArtifacts(session?.messages);
        if (items.length)
            setPreviews(old => syncArtifacts(old, items, session?.closedPreviews));
    }, [previewCount]);
    const localUrls = useRef<string[]>([]);
    useEffect(() => {
        const id = session?.previewOpen;
        if (id?.startsWith('time-skip:') && timeSkipRuns.some(r => timeSkipTabId(r.id) === id) && !session?.closedPreviews?.includes(id) && !(session && previewsDeferred(session.id)))
            setSelectedPreview(id);
    }, [session?.id, runCount]);
    useEffect(() => () => localUrls.current.forEach(url => URL.revokeObjectURL(url)), []);
    function openPreview(item: PreviewArtifact) {
        endPreviewDeferral();
        setFilesRead(n => n + 1);
        if (item.url?.startsWith('blob:'))
            localUrls.current.push(item.url);
        setPreviewTabClosed(session?.id, item.id, false, item.id);
        // The file was read just now: it replaces the tab of the same id when its content differs (it used to be dropped, keeping the first copy).
        setPreviews(old => openItem(old, item));
        setSelectedPreview(item.id);
    }
    /* A run that finishes with a file the sidebar can show opens its main result there by itself (one file, never several). Only a run seen
       finishing here does it: opening an old chat shows nothing new. A file that cannot be read just stays a card with Open. */
    const replyWasStreaming = useRef<Map<string, boolean>>(new Map());
    const sessionIdRef = useRef(session?.id);
    sessionIdRef.current = session?.id;
    useEffect(() => { replyWasStreaming.current.clear(); }, [session?.id]);
    const lastReply = [...(session?.messages ?? [])].reverse().find(m => m.role === 'assistant');
    /* The thinking ring's fill: how much of the answer is already here, measured
       against this chat's own finished answers (lib/reply-progress.ts). */
    const replyFill = replyProgress({ content: lastReply?.content ?? '', streaming: !!lastReply?.streaming, previous: finishedReplies(session?.messages ?? [], lastReply?.id) });
    useEffect(() => {
        if (!session || !lastReply) return;
        const before = replyWasStreaming.current.get(lastReply.id);
        replyWasStreaming.current.set(lastReply.id, !!lastReply.streaming);
        if (before !== true || lastReply.streaming || lastReply.error) return;
        const main = mainResult(lastReply.deliverables, lastReply.content);
        // No file to open: one whole HTML page in the answer goes to the sidebar too (a snippet keeps its preview button).
        if (!main) { const page = lastReply.blocks?.some(b => b.kind === 'group') ? null : mainCodePreview(lastReply.id, lastReply.content); if (page && sessionIdRef.current === session.id) openPreview(page); return; }
        const sessionId = session.id;
        void previewOf(sessionId, main).then(item => { if (sessionIdRef.current === sessionId) openPreview(item); }, () => { });
    }, [lastReply?.id, lastReply?.streaming]);
    useEffect(() => { setSelectedPreviewId(setupVisible ? null : selectedPreview); return () => setSelectedPreviewId(null); }, [selectedPreview, setupVisible]);
    function closeTab(id: string) {
        const next = closePreviewTab([...previews.map(p => ({ id: p.id })), ...extraTabs], selectedPreview, id);
        setPreviews(previews.filter(p => p.id !== id));
        setSelectedPreview(next.selected);
        setPreviewTabClosed(session?.id, id, true, next.selected);
        if (!next.items.length) {
            setExpanded(false);
            requestAnimationFrame(() => textarea.current?.focus());
        }
    }
    function selectPreview(id: string) {
        endPreviewDeferral();
        setSelectedPreview(id);
        setPreviewTabClosed(session?.id, id, false, id);
    }
    function openTimeSkip(id: string) { selectPreview(timeSkipTabId(id)); }
    function openLink(url: string) {
        const item = artifactFromUrl(url);
        if (!item)
            return;
        // A web address opens in the person's own browser; only a file (a PDF, picture, table, code or Markdown) is shown in the side panel (#4721).
        if (item.kind === 'website') {
            void openExternal(url);
            return;
        }
        openPreview(item);
    }
    /* The message list is memoised (#4640 family: Out of Memory in a long chat): a streamed token changes one message, so the others must not
       re-render. These handlers keep one identity for the life of the screen and always call the newest functions above. */
    const latestHandlers = useRef({ editPrompt, openPreview, closeTab, openTimeSkip, openLink });
    latestHandlers.current = { editPrompt, openPreview, closeTab, openTimeSkip, openLink };
    const messageHandlers = useMemo(() => ({
        onEditPrompt: (text: string) => latestHandlers.current.editPrompt(text),
        onPreview: (a: PreviewArtifact) => latestHandlers.current.openPreview(a),
        onClosePreview: (id: string) => latestHandlers.current.closeTab(id),
        onOpenTimeSkip: (id: string) => latestHandlers.current.openTimeSkip(id),
        onOpenLink: (url: string) => latestHandlers.current.openLink(url),
    }), []);
    const scroller = useRef<HTMLDivElement>(null);
    const focusMode = useStore((s) => s.focus);
    /** Per-conversation scroll offsets, so returning to one restores the view. */
    const scrollPositions = useRef<Map<string, number>>(new Map());
    /* Scrolling back to reread something is normal; being stranded there while a
       reply arrives is not. The pill only appears once you are far enough up that
       the newest message is genuinely off screen. */
    const [awayFromBottom, setAwayFromBottom] = useState(false);
    /* A reply that finishes while you are reading further up has no way to say so
       — the text simply stops arriving off screen. The pill pulses once, on
       opacity alone, so the cue is noticed without anything moving. */
    const [justFinished, setJustFinished] = useState(false);
    const wasStreaming = useRef(false);
    useEffect(() => {
        if (streaming) setJustFinished(false);
        if (wasStreaming.current && !streaming) {
            setJustFinished(true);
            const t = setTimeout(() => setJustFinished(false), 700);
            wasStreaming.current = streaming;
            return () => clearTimeout(t);
        }
        wasStreaming.current = streaming;
        return undefined;
    }, [streaming]);
    /** Whether the reader is following the newest message rather than reading back. */
    const pinned = useRef(true);
    /** When the reader last used the wheel, a finger, a key or the scrollbar on the transcript. */
    const readerInput = useRef(0);
    /** Which scroll-to-latest aim is current: a chat switch or a new press cancels the old one. */
    const aimSeq = useRef(0);
    useEffect(() => { aimSeq.current++; }, [session?.id]);
    const seenMessages = useRef(0);
    /**
     * Scrolls to the newest message and stays there.
     *
     * `content-visibility: auto` means the transcript's height is an estimate
     * until each turn renders, so a single `scrollTo(scrollHeight)` lands short
     * and the reader ends up above the reply they asked to see. Re-aiming until
     * the height stops growing settles it; the loop is bounded because a
     * transcript that never settles must not spin.
     */
    const scrollToLatest = useCallback((smooth = true) => {
        const el = scroller.current;
        if (!el)
            return;
        pinned.current = true;
        setAwayFromBottom(false);
        const behavior = smooth ? scrollBehavior() : 'auto';
        const run = ++aimSeq.current;
        /* A wheel, finger, key or pointer on the transcript cancels the aim; the scroll events it causes must not. */
        const readerAtStart = readerInput.current;
        /* content-visibility: auto estimates the height of turns that have not been near the viewport yet. As the
           scroll brings them close they lay out at their real height, the transcript grows, and a single
           scrollTo(scrollHeight) stops short of the newest message (at 150% and 200% on a 900×600 window it left
           the last turns below the fold and kept the way back on screen). Re-aim when the scroll settles short or
           the transcript grew, and after a moment jump straight to the settled end; bounded, so a transcript that
           never settles cannot spin. */
        const startedAt = performance.now();
        let tries = 0, lastTop = -1, lastHeight = -1;
        const aim = () => {
            if (scroller.current !== el || aimSeq.current !== run || readerInput.current !== readerAtStart)
                return;
            const distance = el.scrollHeight - el.clientHeight - el.scrollTop;
            if (distance <= 1) {
                setAwayFromBottom(false);
                return;
            }
            const late = performance.now() - startedAt > 1200;
            const nowTop = el.scrollTop;
            const settled = lastTop >= 0 && Math.abs(nowTop - lastTop) < 0.5;
            if (lastTop < 0 || settled || el.scrollHeight !== lastHeight || late) {
                lastTop = nowTop;
                lastHeight = el.scrollHeight;
                el.scrollTo({ top: el.scrollHeight, behavior: late ? 'auto' : behavior });
                tries++;
            }
            else {
                lastTop = nowTop;
            }
            if (tries < 24)
                window.setTimeout(aim, 120);
        };
        aim();
    }, []);
    /**
     * The step that failed or was refused, in the reply on screen: Nono's cue
     * promises to go back to it, so the transcript goes to that line and opens
     * it rather than to the end of the conversation. With no such line — the
     * reply was replaced, or the card is not drawn — the end is still the best
     * place to be.
     */
    const goToFailedStep = useCallback(() => {
        const cards = scroller.current?.querySelectorAll<HTMLElement>('[data-tool-card][data-state="error"], [data-tool-card][data-state="denied"]');
        /* The newest fault in the whole transcript, not only in the newest reply: a
           message written after it does not push the step that failed off screen. */
        const card = cards?.length ? cards[cards.length - 1] : null;
        if (!card) {
            scrollToLatest();
            return;
        }
        pinned.current = false;
        card.scrollIntoView({ block: 'center', behavior: scrollBehavior() });
        if (card instanceof HTMLDetailsElement)
            card.open = true;
        card.querySelector<HTMLElement>('summary')?.focus();
    }, [scrollToLatest]);
    /** What Nono asks for: the conversation lives here, so Chat runs the action. */
    const nonoAction = useCallback((action: CueAction, detail?: string) => {
        const last = session?.messages.at(-1);
        if (action === 'retry' && last)
            void retryLast(last.id);
        else if (action === 'jump')
            scrollToLatest();
        else if (action === 'step')
            goToFailedStep();
        else if (action === 'copy' && last)
            void navigator.clipboard?.writeText(last.content);
        else if (action === 'ask')
            textarea.current?.focus();
        else if (action === 'explain')
            openSandboxConsole();
        else if (action === 'chat' && detail) {
            // A question in another chat: the chat it is in comes to the screen, where the card can be answered.
            // The route moves with the session, as the sidebar's rows do: picking a session alone leaves the screen where it was.
            selectSession(detail);
            go('chat', detail);
        }
        else if (action === 'checks' && detail) {
            // The project's own check command runs in the terminal, in the project's folder, where the output can be watched and stopped, and no turn of the model is spent on it.
            const state = getState();
            runInTerminal(detail, state.workspaces.find(workspace => workspace.id === state.activeWorkspace)?.path, 'checks');
        }
        else if (action === 'terminal' || action === 'shell')
            openTerminal();
        else if (action === 'plan' || action === 'goal' || action === 'compact' || action === 'research') {
            // A tip about a command writes the command itself: the person reads it and finishes it, and nothing is sent.
            // The box is never emptied for it: an unsent message stays where it is, and the tip says why nothing was written.
            if (draft.trim()) {
                pushToast('info', tr('Your message is still in the box'), tr('Clear the box first: it already has a message.'));
                return;
            }
            updateDraft(action === 'plan' ? '/plan ' : action === 'goal' ? '/goal ' : action === 'compact' ? '/compact ' : '/research ');
            requestAnimationFrame(() => textarea.current?.focus());
        }
        else if (action === 'send') {
            // The command is in the box and the person asked for the click that sends it: the composer's own send runs it, with every check it already makes.
            if (!streaming)
                window.dispatchEvent(new Event('nostroma:nono-send'));
        }
        else if (action === 'newchat') {
            // A reply still arriving keeps its chat: the new one would take the answer away. A bubble left open from before the reply waits for the click after it ends.
            if (!streaming)
                startNewChat();
        }
        else if (action === 'workbench')
            window.dispatchEvent(new Event('nostroma:toggle-workbench'));
        else if (action === 'audit')
            window.dispatchEvent(new Event('nostroma:general-audit'));
        else if (action === 'explainfail' && detail) {
            // A failed reply is a question the person can ask about without retyping the error: it goes into the box, and nothing is sent.
            if (draft.trim()) {
                pushToast('info', tr('Your message is still in the box'), tr('Clear the box first: it already has a message.'));
                return;
            }
            updateDraft(tr('Explain why this reply failed and what I can do about it. The error was: {0}', [detail]));
            requestAnimationFrame(() => textarea.current?.focus());
        }
        else if (action === 'checkerror' && detail) {
            // What the run printed goes into the box as the next request: it can be read and changed first, and nothing is spent until it is sent.
            // Anything already typed stays above it.
            updateDraft(draft.trim() ? `${draft.trimEnd()}\n\n${detail}` : detail);
            requestAnimationFrame(() => textarea.current?.focus());
        }
        else if (action === 'answer') {
            // The card that waits is in the dock above the composer: it comes into view and takes the focus, so the keyboard can answer it.
            const dock = document.querySelector<HTMLElement>('.approvaldock');
            dock?.scrollIntoView({ block: 'nearest', behavior: scrollBehavior() });
            dock?.querySelector<HTMLElement>('summary, button, input, textarea')?.focus();
        }
        else if (action === 'review' && detail) {
            // The offer becomes the request, in the box: it can be changed before it is sent, and it costs nothing until the person sends it.
            updateDraft(draft.trim() ? `${draft.trimEnd()}\n\n${detail}` : detail);
            requestAnimationFrame(() => textarea.current?.focus());
        }
        else if (action === 'show' && last) {
            // The files the answer left behind: the first one in the sidebar, the block itself in view.
            document.querySelector('.deliverables')?.scrollIntoView({ block: 'center', behavior: scrollBehavior() });
            const file = last.deliverables?.[0];
            if (file && session) {
                const sessionId = session.id;
                void previewOf(sessionId, file).then(item => { if (sessionIdRef.current === sessionId) openPreview(item); }, () => { });
            }
        }
    }, [session?.messages, session?.id, scrollToLatest, goToFailedStep, streaming, draft]);
    /**
     * Keeps a pinned transcript pinned.
     *
     * With `content-visibility: auto`, an off-screen turn has an *estimated*
     * height until it renders, so the scroll height grows as you approach the
     * bottom and any single scroll lands short. Watching the content box and
     * re-aiming while the reader is pinned is what makes the two compatible —
     * and it fixes the same drift while a long reply streams in.
     */
    useEffect(() => {
        const el = scroller.current;
        // The content, not the scroller's first child — which is the reading
        // progress hairline, and never changes size.
        const inner = el?.querySelector('.chat__inner');
        if (!el || !inner)
            return undefined;
        /* An empty conversation is the start screen, not a transcript: pinning it
           to the bottom cut off the machine strip that sits above the verbs. */
        const empty = !session || session.messages.length === 0;
        const ro = new ResizeObserver(() => {
            if (pinned.current && readerHasSelection(el)) {
                // Words are selected: the view stays where they are (#3818); the way back to the newest message is offered.
                pinned.current = false;
                setAwayFromBottom(distanceFromBottom(el) > PILL_DISTANCE);
            }
            if (pinned.current)
                el.scrollTop = empty ? 0 : el.scrollHeight;
        });
        ro.observe(inner);
        // The scroller itself shrinks when a question appears above the message box (the approval dock): keep the end in view then too.
        ro.observe(el);
        return () => ro.disconnect();
    }, [session?.id, session?.messages.length === 0]);
    const textarea = useRef<HTMLTextAreaElement>(null);
    const remote = useStore(s => s.remoteModel), providers = useStore(s => s.providers);
    const apiModel = providers?.connections.find(c => c.id === remote?.connectionId)?.models.find(m => m.id === remote?.modelId);
    const loaded = apiModel ?? library?.variants.find((v) => v.id === library.loaded) ?? null;
    const native = useNative();
    const nativeCurrent = native?.instances.find(i => i.id === native.defaultId);
    const runningVariant = library?.variants.find((v) => v.id === library.loaded);
    // The label names the model that wrote the reply: the stored one first, the active one only when the message has none.
    const activeModelLabel = apiModel?.name ?? nativeCurrent?.label ?? (runningVariant?.local ? runningVariant.name : runningVariant?.family) ?? tr('No model loaded');
    /**
     * Follow the stream only when the reader is already at the bottom. Scrolling
     * back through a long conversation should not be yanked forward by the next
     * token — which is the single most irritating thing a chat UI can do over a
     * long session.
     */
    useEffect(() => {
        const el = scroller.current;
        if (!el || (session?.showcase && !streaming))
            return;
        // The reader's own scrolling decides (#4014): a wheel notch is about 100 px and used to land inside a 120 px band that pulled
        // the view back on every token. `pinned` is set by the scroller's wheel, touch, key and scroll handlers below.
        const count = session?.messages.length ?? 0;
        const sent = count > seenMessages.current && session?.messages.at(-1)?.role === 'user';
        seenMessages.current = count;
        // An empty conversation is the start screen, not a transcript: scrolling it to the latest would hide the model card and the verbs.
        if (count === 0)
            return;
        // Sending a message always brings the reader to it, as it did before; only the answer's growth waits for the reader.
        if (pinned.current && !sent && readerHasSelection(el)) {
            pinned.current = false;
            setAwayFromBottom(distanceFromBottom(el) > PILL_DISTANCE);
        }
        if (pinned.current || sent)
            scrollToLatest();
    }, [session?.messages.length, session?.messages.at(-1)?.content, scrollToLatest]);
    // Scroll position is remembered per conversation, so returning to one puts you
    // back where you were reading rather than at the top or the bottom.
    useEffect(() => {
        const el = scroller.current;
        if (!el || !session)
            return;
        const saved = scrollPositions.current.get(session.id);
        const empty = session.messages.length === 0;
        el.scrollTop = saved ?? (empty || session.showcase ? 0 : el.scrollHeight);
        pinned.current = empty ? true : (!session.showcase || saved !== undefined);
        // Deliberately keyed on the conversation only: re-running on every message
        // would fight the follow-the-stream effect above.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [session?.id]);
    // A chat-search card links to one message: the chat opens, and that message comes into view (the card's own href has
    // ?message=<id>). It happens once per link, so a reply that keeps growing does not pull the reader back to it.
    const focusedSearchHit = useRef('');
    useEffect(() => {
        if (!focusMessage) { focusedSearchHit.current = ''; return undefined; }
        if (!session)
            return undefined;
        const key = `${session.id}:${focusMessage}`;
        if (focusedSearchHit.current === key)
            return undefined;
        const show = () => {
            const target = scroller.current?.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(focusMessage)}"]`);
            if (!target)
                return false;
            pinned.current = false;
            target.scrollIntoView({ block: 'center', behavior: scrollBehavior() });
            target.classList.add('ns-msg--search-hit');
            window.setTimeout(() => target.classList.remove('ns-msg--search-hit'), 1800);
            focusedSearchHit.current = key;
            return true;
        };
        if (show())
            return undefined;
        const retry = window.setTimeout(show, 120);
        return () => window.clearTimeout(retry);
    }, [focusMessage, session?.id, session?.messages.length]);
    // The box grows with the draft but never past 30% of the window, and scrolls inside after that, so Send and the toolbar stay on screen (QA F08).
    useEffect(() => {
        const fit = () => {
            const el = textarea.current;
            if (!el)
                return;
            el.style.height = 'auto';
            el.style.height = `${Math.min(composerCap(window.innerHeight), el.scrollHeight)}px`;
        };
        fit();
        window.addEventListener('resize', fit);
        return () => window.removeEventListener('resize', fit);
    }, [draft]);
    /** Hands a rewound prompt back to the composer so it can be changed. */
    function editPrompt(text: string) {
        setDraft(text);
        requestAnimationFrame(() => textarea.current?.focus());
    }
    /**
     * Turn navigation, for reading rather than writing.
     *
     * Focus mode is for reading a long conversation, and reading needs a next.
     * `Alt+↑`/`Alt+↓` step between your own turns — the boundaries a reader
     * actually navigates by, rather than by message — and `Cmd+↓` returns to the
     * latest. Only bound while focus mode is on, so the keys stay free elsewhere.
     */
    useEffect(() => {
        if (!focusMode)
            return undefined;
        const onKey = (e: KeyboardEvent) => {
            const el = scroller.current;
            if (!el)
                return;
            const atLatest = () => {
                pinned.current = true;
                el.scrollTo({ top: el.scrollHeight, behavior: scrollBehavior() });
            };
            if ((e.metaKey || e.ctrlKey) && e.key === 'ArrowDown') {
                e.preventDefault();
                atLatest();
                return;
            }
            if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown'))
                return;
            e.preventDefault();
            const turns = [...el.querySelectorAll<HTMLElement>('.ns-msg--user')];
            if (!turns.length)
                return;
            const top = el.scrollTop;
            /* The tolerance has to exceed TURN_OFFSET, or the key sticks on the turn
               it just moved to: positioning a turn at `scrollTop + 16` leaves it
               satisfying `offsetTop > scrollTop + 8` on the next press. */
            const TURN_OFFSET = 16;
            const seen = TURN_OFFSET + 24;
            const next = e.key === 'ArrowDown'
                ? turns.find((t) => t.offsetTop > top + seen)
                : [...turns].reverse().find((t) => t.offsetTop < top - seen);
            if (next) {
                pinned.current = false;
                el.scrollTo({ top: Math.max(0, next.offsetTop - TURN_OFFSET), behavior: scrollBehavior() });
                setAwayFromBottom(true);
            }
            else if (e.key === 'ArrowDown') {
                atLatest();
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [focusMode]);
    const chatNative = useNative(), queuedPhotos = useChatPhotos(session?.id);
    /* The engine's own words while a model downloads or loads; "no model is
       loaded" is not something Nono has to say, the toast and Models already do. */
    const modelNotice = (() => {
        if (loaded) return null;
        const why = noModelNotice(chatNative ?? null);
        return why && why.title !== 'No model is loaded' ? why.message : null;
    })();
    const readyForChat = !!loaded || !!chatNative?.instances.some(i => i.status === 'ready');
    useEffect(() => {
        if (setupVisible || !readyForChat || messageCount)
            return;
        textarea.current?.focus({ preventScroll: true });
    }, [setupVisible, readyForChat, session?.id, messageCount]);
    function submit() {
        const text = draft.trim();
        if (!text && !queuedPhotos.length)
            return;
        if (streaming) {
            // Typed while a goal runs: it waits in the queue, shown under the conversation. With no goal running there is nothing to queue behind.
            if (!text || !session)
                return;
            const plan = busyPlan(whileBusy);
            const out = quotedMessage(quotes, text);
            // Interrupt: the answer stops where it is (what is written stays) and the message goes as soon as it has stopped (the effect below sends it).
            if (plan === 'refuse') {
                pushToast('info', tr('The assistant is still answering'), tr('Send your message when it has finished.'));
                return;
            }
            if (plan === 'interrupt') {
                updateDraft('');
                clearQuotes(session.id);
                parkMessage(session.id, out);
                stopStreaming();
                return;
            }
            updateDraft('');
            void queueMessage(session.id, out).then(ok => { if (ok) { playRetroSound('send'); clearQuotes(session.id); return; } if (!ok) { if (plan === 'goal') { clearQuotes(session.id); parkMessage(session.id, out); return; } updateDraft(text); pushToast('info', tr('The assistant is still answering'), tr('Send your message when it has finished.')); } }, e => { updateDraft(text); pushToast('error', tr('The message was not queued'), plainFailureText(e instanceof Error ? e.message : String(e)).message); });
            return;
        }
        const timeSkip = timeSkipPrompt(text);
        if (timeSkip === '') {
            pushToast('info', 'Add a prompt after /time-skip');
            return;
        }
        if (timeSkip === null) {
            // No model to answer: say so plainly (or show the download), and do not start a run.
            const why = noModelNotice(chatNative ?? null, { libraryLoaded: !!loaded });
            if (why) { pushToast('info', tr(why.title), tr(why.message)); return; }
        }
        updateDraft('');
        if (session) clearQuotes(session.id);
        const outgoing = session ? quotedMessage(quotes, text) : text;
        playRetroSound('send');
        void sendMessage(outgoingMessage(text, outgoing, session?.preferences?.mission === true));
    }
    /* The composer's audit button and Nono's audit tip start one ordinary turn in
       the current chat. The assistant reads the project, runs its checks, fixes
       what is broken and reports the result; the app's own state is not part of it. */
    function startGeneralAudit() {
        if (streaming) {
            pushToast('info', tr('The assistant is still answering'), tr('Send your message when it has finished.'));
            return;
        }
        const why = noModelNotice(chatNative ?? null, { libraryLoaded: !!loaded });
        if (why) { pushToast('info', tr(why.title), tr(why.message)); return; }
        playRetroSound('send');
        void sendMessage(tr('Audit the whole project in the current workspace and fix the errors you find. Explore the project structure and configuration, then run its tests, type checks, linter and build. Fix every error you can without breaking existing behavior or unrelated work. Change only files needed to fix a real error, and do not create new files unless a failing test or the user\'s request requires them. Run the checks again when you are done, and report what you found, what you changed, which checks you ran and their results, and what still needs attention.'));
    }
    function onComposerKey(_e: React.KeyboardEvent) { }
    /* The start screen's first and third verbs: one brings the caret to the
       composer, the other also writes the command that starts a mission. */
    /* The bubble's "Send it": the send is the composer's own, so every check it
       makes stays, and no second send path exists. It listens on every render so
       the click always reads the message that is in the box now. */
    useEffect(() => {
        const send = () => submit();
        const audit = () => startGeneralAudit();
        window.addEventListener('nostroma:nono-send', send);
        window.addEventListener('nostroma:general-audit', audit);
        return () => {
            window.removeEventListener('nostroma:nono-send', send);
            window.removeEventListener('nostroma:general-audit', audit);
        };
    });
    const focusComposer = () => textarea.current?.focus();
    const startMission = () => { updateDraft('/goal '); focusComposer(); };
    /* One face for both branches: the corner decides whether it sits above the
       composer or under the toolbar, and it is the same assistant either way. */
    const nonoCorner = useNonoPrefs().corner;
    const lastError = session?.messages.at(-1)?.error;
    const face = <Nono streaming={streaming} problem={!!lastError} failure={typeof lastError === 'string' ? lastError : ''} away={awayFromBottom} done={justFinished} progress={replyFill} read={filesRead} writing={writingFiles} check={check} modelNotice={modelNotice} canAsk={readyForChat} onCue={nonoAction}/>;
    if (!session) {
        return (<>
        <ChatToolbar previewWidth={paneWidth} extraTabs={extraTabs} session={session} items={previews} onCloseTab={closeTab} selected={setupVisible ? null : selectedPreview} onSelect={selectPreview} onClose={() => { setSelectedPreview(null); setExpanded(false); }} inline={inlinePreview} expanded={expanded} onExpand={() => setExpanded(v => !v)}/>
        <div className="chatsplit" style={splitStyle} data-timeskip={!!selectedRun || undefined} ref={splitRef} data-preview={!!selectedPreview && inlinePreview || undefined} data-expanded={expanded && !!selectedPreview && inlinePreview || undefined}>
         <DropZone className="chatcol">
          <div className="main__body chat" ref={scroller}>
            {tr(awayFromBottom ? (<button type="button" className="jumplatest" data-finished={justFinished || undefined} aria-label={tr("Scroll to the latest message")} title={tr("Scroll to the latest message")} onClick={() => scrollToLatest()}>
                <Icon name="chevron" size={18}/></button>) : null)}
            <div className="chat__inner">
              <UsageDashboard loaded={!!loaded} onAsk={focusComposer} onMission={startMission}/>
            </div>
          </div>
          {nonoCorner === 'top' ? face : null}
          <div className="chatfoot">
            <Composer draft={draft} setDraft={updateDraft} loaded={!!loaded} streaming={streaming} onSubmit={submit} onKey={onComposerKey} session={session} onPreview={openPreview} textareaRef={textarea} onAudit={startGeneralAudit}>
              {nonoCorner === 'bottom' ? face : null}
            </Composer>
          </div>
         </DropZone>
        <ArtifactPanel items={previews} onCloseTab={closeTab} selected={setupVisible ? null : selectedPreview} onSelect={selectPreview} onClose={() => setSelectedPreview(null)} inline={inlinePreview}/>
         {tr(resizeHandle)}
        </div>
      </>);
    }
    return (<>
      {tr(selection && session ? <button type="button" className="quote-selection" style={{ left: selection.x, top: selection.y }} onMouseDown={e => e.preventDefault()} onClick={() => { addQuote(session.id, selection.text, selection.messageId, selection.role); window.getSelection()?.removeAllRanges(); setSelection(null); }}>{tr("Quote")}</button> : null)}
      <ChatToolbar previewWidth={paneWidth} extraTabs={extraTabs} session={session} items={previews} onCloseTab={closeTab} selected={setupVisible ? null : selectedPreview} onSelect={selectPreview} onClose={() => { setSelectedPreview(null); setExpanded(false); }} inline={inlinePreview} expanded={expanded} onExpand={() => setExpanded(v => !v)}/>

      {/* The composer belongs to the conversation column, not the window: with
                the context panel open, a full-width composer sat underneath the panel
                and drifted out of alignment with the transcript it belongs to. */}
      <div className="chatsplit" style={splitStyle} data-timeskip={!!selectedRun || undefined} ref={splitRef} data-preview={!!selectedPreview && inlinePreview || undefined} data-expanded={expanded && !!selectedPreview && inlinePreview || undefined}>
        <DropZone className="chatcol">
          <div className="main__body chat" ref={scroller} onScroll={(e) => {
            const el = e.currentTarget;
            if (session)
                scrollPositions.current.set(session.id, el.scrollTop);
            // How far you are from the newest message, which decides whether
            // the way back is worth offering.
            // The threshold has to tolerate the height estimate moving under
            // us, or the pill flickers as turns render during a scroll.
            const distance = distanceFromBottom(el);
            pinned.current = followAfterScroll(distance, pinned.current, Date.now() - readerInput.current);
            setAwayFromBottom(distance > PILL_DISTANCE);
        }} onWheel={(e) => {
            readerInput.current = Date.now();
            if (wheelLeavesBottom(e.deltaY) && e.currentTarget.scrollTop > 0)
                pinned.current = false;
        }} onTouchMove={() => { readerInput.current = Date.now(); }} onPointerDown={() => { readerInput.current = Date.now(); }} onKeyDown={(e) => {
            readerInput.current = Date.now();
            if (KEYS_UP.has(e.key) && e.target === e.currentTarget && e.currentTarget.scrollTop > 0)
                pinned.current = false;
        }}>

            <div className="chat__inner">
              {tr(session.messages.length === 0 ? (session.statsAvailable === false ? <p className="small muted">{tr("Editing from an earlier message. Update the prompt below.")}</p> :
            <UsageDashboard loaded={!!loaded} onAsk={focusComposer} onMission={startMission}/>) : (session.messages.map((m, i) => (<Message key={m.id} message={m} modelLabel={activeModelLabel} isLast={i === session.messages.length - 1} onEditPrompt={messageHandlers.onEditPrompt} onPreview={messageHandlers.onPreview} onClosePreview={messageHandlers.onClosePreview} onOpenTimeSkip={messageHandlers.onOpenTimeSkip} timeSkipDone={!!allTimeSkipRuns.find(r => r.id === m.timeSkipId)?.completedAt} timeSkipReal={!!allTimeSkipRuns.find(r => r.id === m.timeSkipId)?.job} timeSkipRun={allTimeSkipRuns.find(r => r.id === m.timeSkipId)} onOpenLink={messageHandlers.onOpenLink}/>))))}
              <QueuedMessages chatId={session.id}/>
            </div>
          </div>
          {nonoCorner === 'top' ? face : null}
          <div className="jumplatest-row">{tr(awayFromBottom ? (<button type="button" className="jumplatest" data-finished={justFinished || undefined} aria-label={tr("Scroll to the latest message")} title={tr("Scroll to the latest message")} onClick={() => scrollToLatest()}>
                <Icon name="chevron" size={18}/></button>) : null)}</div>
          <div className="chatfoot">
            <Composer draft={draft} setDraft={updateDraft} loaded={!!loaded} streaming={streaming} onSubmit={submit} onKey={onComposerKey} session={session} onPreview={openPreview} textareaRef={textarea} onAudit={startGeneralAudit}>
              {nonoCorner === 'bottom' ? face : null}
            </Composer>
          </div>
        </DropZone>
        {tr(!setupVisible && selectedRun && session ? <Suspense fallback={null}><TimeSkipPanel key={selectedRun.id} run={selectedRun} sessionId={session.id} inline={inlinePreview} expanded={expanded} onCompare={setExpanded} onPreview={openPreview} onClose={() => { setSelectedPreview(null); setExpanded(false); }}/></Suspense> : null)}
        {tr(!setupVisible && planShown ? <PlanPanel chatId={session?.id}/> : null)}
        <ArtifactPanel items={previews} onCloseTab={closeTab} selected={setupVisible || planShown ? null : selectedPreview} onSelect={selectPreview} onClose={() => setSelectedPreview(null)} inline={inlinePreview}/>
        {tr(resizeHandle)}
      </div>
    </>);
}
interface SlashCommand {
    id: string;
    label: string;
    hint: string;
    icon: IconName;
    run: () => void;
}
function useSlashCommands(clear: () => void, setDraft: (value: string) => void): SlashCommand[] {
    const demo = useStore(s => s.library?.mode === 'simulated');
    return [
        { id: 'time-skip', label: '/time-skip', hint: 'Try a change on a copy, check it, and keep it only if it is better', icon: 'branch', run: () => setDraft('/time-skip ') },
        { id: 'goal', label: '/goal', hint: 'Set a goal and let the assistant keep working until it is done', icon: 'bolt', run: () => setDraft('/goal ') },
        { id: 'plan', label: '/plan', hint: 'Have the assistant write a plan first; nothing runs until you approve it', icon: 'check', run: () => setDraft('/plan ') },
        { id: 'research', label: '/research', hint: 'Search the web, read the pages and answer with sources', icon: 'search', run: () => setDraft('/research ') },
        { id: 'loop', label: '/loop', hint: 'Repeat a message every few minutes while this chat is open', icon: 'refresh', run: () => setDraft('/loop 10m ') },
        { id: 'website', label: '/website', hint: 'Open a website in the preview sidebar', icon: 'link', run: () => { clear(); window.dispatchEvent(new Event('nostroma:open-website')); } },
        { id: 'preview', label: '/preview', hint: 'Open a local file in the preview sidebar', icon: 'file', run: () => { clear(); window.dispatchEvent(new Event('nostroma:open-preview')); } },
        ...(demo ? [{ id: 'subagents', label: '/subagents', hint: 'Preview subagent statistics', icon: 'experts' as const, run: () => { clear(); createSubagentExample(); } }] : []),
        ...getSlashCommands().map(command => ({ ...command, run: () => { clear(); command.run(); } }))
    ];
}
function SlashMenu({ query, commands, cursor, onPick, onHover, }: {
    query: string;
    commands: SlashCommand[];
    cursor: number;
    onPick: (c: SlashCommand) => void;
    onHover: (i: number) => void;
}) {
    const matches = commands.filter((c) => c.label.slice(1).startsWith(query.toLowerCase()));
    if (!matches.length) {
        return (<div className="slashmenu">
        <div className="slashmenu__empty small muted">{tr("No command matches \u201C/")}{query}”</div>
      </div>);
    }
    return (<div className="slashmenu" role="listbox" aria-label={tr("Commands")}>
      <div className="slashmenu__label">{tr("Commands")}</div>
      {tr(matches.map((c, i) => (<button key={c.id} type="button" role="option" aria-selected={i === cursor} className="slashmenu__item" data-active={i === cursor} onMouseEnter={() => onHover(i)} onMouseDown={e => e.preventDefault()} onClick={() => onPick(c)}>
          <Icon name={c.icon} size={16}/>
          <span className="slashmenu__name">{tr(c.label)}</span>
          <span className="slashmenu__hint">{tr(c.hint)}</span>
        </button>)))}
    </div>);
}
const NO_PARKED: string[] = [];
/** Whether the reader has words selected inside the transcript: a view that moves under the pointer loses the selection (#3818). */
function readerHasSelection(scroller: HTMLElement): boolean {
    const sel = window.getSelection();
    return !!sel && !sel.isCollapsed && !!sel.anchorNode && scroller.contains(sel.anchorNode) && sel.toString().trim().length > 0;
}
const NO_QUOTES: Quote[] = [];
/** The message that goes out: the quoted passages in their fixed form, then the person's words. A command such as /plan goes out as typed. */
function quotedMessage(quotes: readonly Quote[], text: string): string {
    return quotes.length && !text.startsWith('/') ? composeQuoted(quotes.map(q => q.text), text) : text;
}
function Composer({ draft, setDraft, loaded, streaming, onSubmit, onKey, session, onPreview, textareaRef, onAudit, children, }: {
    onAudit: () => void;
    children?: React.ReactNode;
    draft: string;
    setDraft: (v: string) => void;
    loaded: boolean;
    streaming: boolean;
    onSubmit: () => void;
    onKey: (e: React.KeyboardEvent) => void;
    session: Session | null;
    onPreview: (a: PreviewArtifact) => void;
    textareaRef: React.RefObject<HTMLTextAreaElement | null>;
}) {
    const clearDraft = useCallback(() => setDraft(''), [setDraft]);
    const photos = useChatPhotos(session?.id), native = useNative();
    const projectFolder = useChatFolder(session?.id);
    const canChat = loaded || native?.instances.some(i => i.status === 'ready');
    const whileBusy = useStore(s => s.whileBusy), parkedList = useStore(s => (session ? s.parked[session.id] : undefined)) ?? NO_PARKED;
    const quoteList = useStore(s => (session ? s.quotes[session.id] : undefined)) ?? NO_QUOTES;
    const commands = useSlashCommands(clearDraft, setDraft);
    const [cursor, setCursor] = useState(0);
    const [fileError, setFileError] = useState('');
    const [slashOpen, setSlashOpen] = useState(false);
    const [slashDismissed, setSlashDismissed] = useState(false);
    const [boxMenu, setBoxMenu] = useState<{ x: number; y: number; selected: boolean; hasText: boolean } | null>(null);
    const [ideasOpen, setIdeasOpen] = useState(false);
    const [ideasMode, setIdeasMode] = useState<IdeaMode>('suggest');
    const [ideas, setIdeas] = useState<string[]>([]);
    const [ideasSource, setIdeasSource] = useState<'local' | 'model'>('local');
    const [ideasLoading, setIdeasLoading] = useState(false);
    const [ideasFallback, setIdeasFallback] = useState(false);
    const ideasButton = useRef<HTMLButtonElement>(null);
    const ideasRequest = useRef(0);
    const remoteModel = useStore(s => s.remoteModel);
    const ideasUseModel = !remoteModel && (loaded || !!native?.instances.some(i => i.status === 'ready'));
    const slashHostRef = useRef<HTMLDivElement>(null);
    const ime = useRef(createImeGuard());
    const openBoxMenu = (event: React.MouseEvent<HTMLTextAreaElement>) => {
        event.preventDefault();
        const el = event.currentTarget;
        el.focus();
        const { start, end } = fieldSelection(el);
        setBoxMenu({ x: event.clientX, y: event.clientY, selected: start !== end, hasText: el.value.length > 0 });
    };
    async function editBox(action: FieldEdit) {
        const el = textareaRef.current;
        setBoxMenu(null);
        if (!el)
            return;
        const ok = await runFieldEdit(el, action, value => setDraft(value));
        if (!ok && action === 'paste')
            pushToast('info', tr('Paste with Ctrl+V'));
    }
    const slashQuery = slashDismissed ? null : slashOpen ? '' : draft.startsWith('/') && !/\s/.test(draft) ? draft.slice(1) : null;
    const matches = slashQuery === null ? [] : commands.filter((c) => c.label.slice(1).startsWith(slashQuery.toLowerCase()));
    useEffect(() => { setSlashDismissed(false); }, [draft, session?.id]);
    useEffect(() => {
        if (slashQuery === null)
            return;
        const outside = (event: PointerEvent) => {
            if (slashHostRef.current?.contains(event.target as Node) || event.target === textareaRef.current)
                return;
            setSlashOpen(false);
            setSlashDismissed(true);
        };
        document.addEventListener('pointerdown', outside);
        return () => document.removeEventListener('pointerdown', outside);
    }, [slashQuery, textareaRef]);
    useEffect(() => {
        setCursor(0);
    }, [slashQuery]);
    useEffect(() => {
        ideasRequest.current += 1;
        setIdeasOpen(false);
        setIdeasLoading(false);
    }, [session?.id]);
    async function requestIdeas(mode: IdeaMode, text: string) {
        const ticket = ++ideasRequest.current;
        setIdeasMode(mode);
        setIdeasFallback(false);
        const local = localIdeas(mode, text);
        /* No draft or no local model: answer from the local list and do not call the model. */
        if (!ideasUseModel || !text.trim()) {
            setIdeas(local);
            setIdeasSource('local');
            setIdeasLoading(false);
            return;
        }
        setIdeas([]);
        setIdeasSource('model');
        setIdeasLoading(true);
        try {
            const next = await modelIdeas(text, mode, currentLanguage());
            if (ticket !== ideasRequest.current)
                return;
            setIdeas(next);
            setIdeasSource('model');
        }
        catch {
            if (ticket !== ideasRequest.current)
                return;
            setIdeas(local);
            setIdeasSource('local');
            setIdeasFallback(true);
        }
        finally {
            if (ticket === ideasRequest.current)
                setIdeasLoading(false);
        }
    }
    function closeIdeas() {
        ideasRequest.current += 1;
        setIdeasOpen(false);
        setIdeasLoading(false);
    }
    function toggleIdeas() {
        if (ideasOpen) {
            closeIdeas();
            return;
        }
        setIdeasOpen(true);
        void requestIdeas(ideasMode, draft);
    }
    function chooseIdea(idea: string) {
        /* The idea goes into the box with the draft already there; it is never sent. */
        const next = draft.trim() ? `${draft.trimEnd()}\n\n${idea}` : idea;
        setDraft(next);
        setIdeasOpen(false);
        requestAnimationFrame(() => {
            const el = textareaRef.current;
            if (!el)
                return;
            el.focus();
            el.style.height = 'auto';
            el.style.height = `${Math.min(180, el.scrollHeight)}px`;
            el.setSelectionRange(next.length, next.length);
        });
    }
    const ideasNote = ideasLoading ? tr('Thinking of ideas…')
        : ideasFallback ? tr('Could not use the model. These ideas are local.')
        : ideasSource === 'model' ? tr(ideasMode === 'test' ? 'Three ways to put yourself to the test.' : 'Three short ideas about your draft.')
        : tr('Local ideas, without using the model.');
    return (<div className="composerwrap">
      <div className="composer">
        <div className="composer__inner">
          {children}
          <ApprovalDock sessionId={session?.id}/>
          {tr(fileError ? <ErrorNotice message={fileError} action={tr("Dismiss")} onRetry={() => setFileError('')}/> : null)}
          <GoalBar chatId={session?.id}/>
          {tr(quoteList.length ? <div className="quotes">{tr(quoteList.map(q => <div className="quote" key={q.id}><button type="button" className="quote__body" title={tr("Go to the quoted message")} onClick={() => document.querySelector(`[data-message-id="${CSS.escape(q.messageId)}"]`)?.scrollIntoView({ block: 'center', behavior: scrollBehavior() })}><span className="xs muted">{tr(q.role === 'user' ? "Quoting you" : "Quoting the assistant")}</span><span className="quote__text">{q.text}</span></button><IconBtn name="x" size={14} title={tr("Remove this quote")} onClick={() => removeQuote(session!.id, q.id)}/></div>))}</div> : null)}
          {tr(parkedList.length ? <div className="parked" role="status">{tr(parkedList.map((text, i) => <div className="parked__item" key={`${i}-${text}`}><span className="xs muted">{tr("Waiting to send")}</span><span className="parked__text" title={text}>{text}</span><IconBtn name="x" size={14} title={tr("Take back")} onClick={() => { if (draft.trim()) { pushToast('info', tr('Your message is still in the box'), tr('Clear the box first: it already has a message.')); return; } const back = takeParked(session!.id, i); if (back !== undefined) setDraft(back); }}/></div>))}</div> : null)}
          <div className="ns-composer" style={{ boxShadow: 'var(--ns-sh-bar)' }}>
          {tr(photos.length ? <ChatPhotos photos={photos} onRemove={id => removeChatPhoto(id, session?.id)}/> : null)}
          <textarea ref={textareaRef} rows={1} value={draft} aria-label={tr("Message Nostroma")} onContextMenu={openBoxMenu} placeholder={tr(canChat ? 'Message Nostroma…' : 'Try /time-skip, or load a model to chat…')} onFocus={() => setSlashDismissed(false)} onBlur={() => ime.current.reset()} onCompositionStart={() => ime.current.compositionStart()} onCompositionEnd={(e) => ime.current.compositionEnd(e.timeStamp)} onPaste={(e) => {
            // A picture on the clipboard (a screenshot, a copied image) is attached like a dropped file; text pastes as usual.
            const files = pastedFiles(e.clipboardData);
            if (!files.length)
                return;
            e.preventDefault();
            window.dispatchEvent(new CustomEvent(DROP_EVENT, { detail: files }));
        }} onChange={(e) => { setSlashOpen(false); setSlashDismissed(false); setDraft(e.target.value); e.currentTarget.style.height = "auto"; e.currentTarget.style.height = `${Math.min(180, e.currentTarget.scrollHeight)}px`; }} onKeyDown={(e) => {
            // A key that belongs to the IME (the Enter that commits a conversion, in the order each engine delivers it) is not ours (#5071).
            if (ime.current.keyDown({ key: e.key, isComposing: e.nativeEvent.isComposing, keyCode: e.nativeEvent.keyCode }, e.timeStamp))
                return;
            // The command menu owns the keyboard while it is open.
            if (slashQuery !== null && e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                setSlashOpen(false);
                setSlashDismissed(true);
                return;
            }
            if (slashQuery !== null && matches.length) {
                if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setCursor((c) => (c + 1) % matches.length);
                    return;
                }
                if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setCursor((c) => (c - 1 + matches.length) % matches.length);
                    return;
                }
                if (e.key === 'Enter' || e.key === 'Tab') {
                    e.preventDefault();
                    setSlashOpen(false);
                    setSlashDismissed(true);
                    matches[cursor].run();
                    playRetroSound('tap');
                    return;
                }
            }
            onKey(e);
            if (composerSends(e)) {
                e.preventDefault();
                onSubmit();
            }
        }}/>
          <div className="ns-composer__bar">
            <ComposerControls draft={draft} onDraft={setDraft} session={session} onPreview={onPreview} streaming={streaming} onSlash={() => { setSlashDismissed(false); setSlashOpen(true); requestAnimationFrame(() => textareaRef.current?.focus()); }} onError={setFileError} onAttach={(name, text) => { setDraft(`${draft}${draft ? '\n\n' : ''}Attached ${name}\n\n${text}`); requestAnimationFrame(() => textareaRef.current?.focus()); }}/>
            <button ref={ideasButton} type="button" className="composer-choice nono-ideas-trigger" title={tr("Nono's ideas")} aria-label={tr("Nono's ideas")} aria-haspopup="menu" aria-expanded={ideasOpen} onClick={toggleIdeas}><Icon name="nono" size={16}/><span className="composer-choice__label">{tr("Ideas")}</span></button>
            <ChatModelPicker/>
            {tr(streaming ? (<Btn variant="secondary" size="sm" icon="stop" title={tr("Stop")} aria-label={tr("Stop")} onClick={stopStreaming}><span className="ns-btn__label">{tr("Stop")}</span></Btn>) : (<Btn variant="primary" size="sm" icon="send" className="composer__send" title={tr("Send")} aria-label={tr("Send")} disabled={(!draft.trim() && !photos.length) || draft.trim() === '/' || (!canChat && timeSkipPrompt(draft) === null)} onClick={onSubmit}/>))}
          </div>
        </div>
        {tr(streaming && draft.trim() && whileBusy !== 'wait' ? <p className="xs muted composer__busy-hint" role="status">{tr(whileBusy === 'queue' ? "Enter sends it when the answer is done." : "Enter stops the answer here and sends it now.")}</p> : null)}
        {tr(!streaming && draft.trim() && session?.preferences?.mission === true ? <p className="xs muted composer__busy-hint" role="status">{tr('Mission: this message starts a goal that keeps working until it is done.')}</p> : null)}
        {projectFolder ? <p className="composer__folder" title={projectFolder.path}><Icon name="folder" size={12}/><span>{projectFolder.exists ? projectFolder.name : tr('{0} · not found', [projectFolder.name])}</span></p> : null}
        {/* The readings row carries the audit at its right end: what the audit
            looks at is what these numbers describe, so it belongs beside them
            rather than on a line of its own under the composer. */}
        {tr(<div className="composer__foot">
          <ChatTelemetry session={session}/>
          <div className="composer__tail"><button type="button" className="chat-audit" title={tr("General audit")} aria-label={tr("General audit")} onClick={onAudit}><Icon name="shield" size={13}/><span className="chat-audit__label">{tr("General audit")}</span></button><Vitals/></div>
        </div>)}
        </div>
      </div>
      {/* Outside the composer's glass on purpose: a material sampling another
                material blurs an already-blurred backdrop, which Liquid Glass
                prohibits and which doubles the compositor cost for a muddier result.
                The host repeats the composer's padding so the menu keeps its column. */}
      {tr(ideasOpen ? <FloatingMenu anchor={ideasButton.current} above={ideasButton.current?.closest('.ns-composer') as HTMLElement | null} title={tr("Nono's ideas")} width={352} menuClassName="nono-ideas" onClose={closeIdeas}>
        <div className="nono-ideas__head">
          <div className="nono-ideas__modes" role="group" aria-label={tr("Idea mode")}>
            <button type="button" role="menuitemradio" aria-checked={ideasMode === 'suggest'} className="nono-ideas__mode" onClick={() => { if (ideasMode !== 'suggest' || !ideas.length) void requestIdeas('suggest', draft); }}>{tr("Suggestions")}</button>
            <button type="button" role="menuitemradio" aria-checked={ideasMode === 'test'} className="nono-ideas__mode" onClick={() => { if (ideasMode !== 'test' || !ideas.length) void requestIdeas('test', draft); }}>{tr("Test me")}</button>
          </div>
          <span className="nono-ideas__source" data-source={ideasSource}>{tr(ideasSource === 'model' ? 'From the model' : 'Local')}</span>
        </div>
        <p className="nono-ideas__note" role="status">{ideasNote}</p>
        {ideasLoading ? <p className="nono-ideas__loading">{tr("Thinking of ideas…")}</p> : ideas.map((idea, index) => (
          <button type="button" role="menuitem" key={`${ideasMode}-${index}-${idea}`} className="menu__item nono-ideas__item" onClick={() => chooseIdea(idea)}>
            <Icon name={ideasMode === 'test' ? 'thinking' : 'nono'} size={15}/>
            <span>{idea}</span>
          </button>
        ))}
      </FloatingMenu> : null)}
      {tr(slashQuery !== null ? (<div className="slashmenu-host" ref={slashHostRef}>
          <SlashMenu query={slashQuery} commands={commands} cursor={cursor} onHover={setCursor} onPick={(c) => {
                setSlashOpen(false);
                setSlashDismissed(true);
                c.run();
            }}/>
        </div>) : null)}
      {tr(boxMenu ? <FloatingMenu point={boxMenu} width={220} title={tr("Message box")} onClose={() => setBoxMenu(null)}>
        <button role="menuitem" className="menu__item" disabled={!boxMenu.selected} onClick={() => void editBox('cut')}>{tr("Cut")}</button>
        <button role="menuitem" className="menu__item" disabled={!boxMenu.selected} onClick={() => void editBox('copy')}>{tr("Copy")}</button>
        <button role="menuitem" className="menu__item" onClick={() => void editBox('paste')}>{tr("Paste")}</button>
        <button role="menuitem" className="menu__item" disabled={!boxMenu.hasText} onClick={() => void editBox('selectAll')}>{tr("Select all")}</button>
      </FloatingMenu> : null)}
    </div>);
}
const Message = memo(MessageView);
function MessageView({ message: m, modelLabel, isLast, onEditPrompt, onPreview, onClosePreview, onOpenLink, onOpenTimeSkip, timeSkipDone, timeSkipReal, timeSkipRun, }: {
    message: ChatMessage;
    modelLabel: string;
    isLast: boolean;
    onEditPrompt: (text: string) => void;
    onPreview: (a: PreviewArtifact) => void;
    onClosePreview: (id: string) => void;
    onOpenLink: (url: string) => void;
    onOpenTimeSkip: (id: string) => void;
    timeSkipDone: boolean;
    timeSkipReal?: boolean;
    timeSkipRun?: TimeSkipRun;
}) {
    const streaming = useStore(s => s.streaming);
    const activeSession = useStore(s => s.activeSession);
    const hostLive = useStore(s => s.connection !== 'offline');
    const liveStatus = useLiveStatus(m.role === 'assistant' && m.streaming ? activeSession : null);
    // A reply that proposed a plan shows the plan card in place of its closing text (which is the plan in prose).
    const storedPlan = usePlanQuiet(m.planId ? activeSession : null);
    const planCard = !!m.planId && storedPlan?.id === m.planId;
    // A reply with activity lines is drawn piece by piece in the order it came; one without is the plain text it always was.
    const grouped = !!m.blocks?.some(b => b.kind === 'group');
    const [sentTime, setSentTime] = useState(() => relTime(m.at));
    const sentQuote = m.role === 'user' ? parseQuoted(m.content) : null;
    const [ctx, setCtx] = useState<{ x: number; y: number } | null>(null);
    const openCtx = (event: React.MouseEvent) => { if ((event.target as Element).closest('a')) return; event.preventDefault(); setCtx({ x: event.clientX, y: event.clientY }); };
    // One Quote action per kind of message, shared by the ⋯ menu and the right-click menu.
    const quoteUser = () => { if (activeSession) addQuote(activeSession, m.content, m.id, 'user'); };
    const quoteAssistant = () => { if (activeSession) addQuote(activeSession, m.content, m.id, 'assistant'); };
    if (m.role === 'user') {
        return (<div className="ns-msg ns-msg--user" data-message-id={m.id} onMouseEnter={() => setSentTime(relTime(m.at))} onFocus={() => setSentTime(relTime(m.at))} onContextMenu={openCtx}>
        <div className="ns-bubble">{tr(m.photos?.length ? <ChatPhotos photos={m.photos}/> : null)}{sentQuote ? <><SentQuotes quotes={sentQuote.quotes}/><span className="ns-bubble__text">{sentQuote.reply}</span></> : m.markdown ? <Markdown text={m.content} onOpenLink={onOpenLink} imageSession={activeSession}/> : <span className="ns-bubble__text">{m.content}</span>}</div>
        <div className="ns-msg__meta">
          <time dateTime={m.at} title={tr(new Date(m.at).toLocaleString(localeTag()))}>{tr(sentTime)}</time>
          <span className="ns-msg__actions">
            <CopyBtn text={m.content} label="Message" title="Copy message"/>
            <IconBtn name="refresh" title={tr("Rewind to here")} className="ns-msg__rewind" disabled={streaming} onClick={() => {
                const prompt = rewindTo(m.id);
                if (prompt !== null)
                    onEditPrompt(prompt);
            }}/>
            <MessageMenu label={tr("More message actions")}><button role="menuitem" className="menu__item" onClick={quoteUser}>{tr("Quote")}</button><button role="menuitem" className="menu__item" onClick={() => branchFrom(m.id)}><Icon name="branch"/>{tr("Branch from here")}</button></MessageMenu>
          </span>
        </div>
        {tr(ctx ? <FloatingMenu point={ctx} width={252} title={tr("More message actions")} onClose={() => setCtx(null)}>
          <MenuCloseContext.Provider value={() => setCtx(null)}>
            <CopyMenuItem text={m.content} label="Message" onClose={() => setCtx(null)}>Copy message</CopyMenuItem>
            <button role="menuitem" className="menu__item" onClick={() => { setCtx(null); quoteUser(); }}><Icon name="chat"/>{tr("Quote")}</button>
            <button role="menuitem" className="menu__item" onClick={() => { setCtx(null); branchFrom(m.id); }}><Icon name="branch"/>{tr("Branch from here")}</button>
            <button role="menuitem" className="menu__item" disabled={streaming} onClick={() => { setCtx(null); const prompt = rewindTo(m.id); if (prompt !== null) onEditPrompt(prompt); }}><Icon name="refresh"/>{tr("Rewind to here")}</button>
          </MenuCloseContext.Provider>
        </FloatingMenu> : null)}
      </div>);
    }
    return (<div className="ns-msg ns-msg--assistant" data-message-id={m.id} data-error={m.error ? 'true' : undefined} onContextMenu={openCtx}>
      {tr(!m.local ? <div className="ns-msg__model"><span className="ns-msg__model-name">{tr(m.model || modelLabel)}</span></div> : null)}
      {tr(m.reasoning ? <ReasoningBlock message={m}/> : null)}


      {/* In a reply with activity lines the line is the one live cue for a running or finished tool (and the status line below says what it is doing now); the
          card stays only for what needs the person: a question waiting, a denied or failed call. A card that came and went above the text moved the whole reply. */}
      {tr((m.tools ?? []).filter(t => !t.proposal && (!grouped || t.state === 'proposed' || t.state === 'denied' || t.state === 'error' || (t.name === SEARCH_CHATS && t.state === 'done' && !!(searchChatsData(t.data) ?? searchChatsDataFromText(t.result))))).map((t) => (<ToolCard key={t.id} tool={t}/>)))}

      {tr(!(m.timeSkipId && timeSkipReal && !timeSkipDone) && (m.content || m.error || !m.streaming || !liveStatus || !!m.drafts?.length) ? <div className="ns-bubble">
        {tr(planCard ? <PlanCard chatId={activeSession} planId={m.planId!}/> : null)}
        {tr(m.error ? (<ErrorNotice message={m.error} detail={m.errorDetail} {...contextRecovery(m.errorCode)}/>) : null)}
        {tr(grouped && !planCard && !m.timeSkipId ? m.blocks!.map((b, i) => b.kind === 'group' ? <ActivityLine key={b.id} group={b} sessionId={activeSession ?? ''} onPreview={onPreview}/> : <Markdown key={i} text={b.text} onOpenLink={onOpenLink} imageSession={activeSession} previewId={`${m.id}-b${i}`} onPreview={onPreview} onClosePreview={onClosePreview}/>) : null)}
        {tr(m.content && !planCard && !grouped ? (<Markdown text={m.timeSkipId && !timeSkipReal ? hostLive ? tr('This was a sample run made while the app could not reach its host.') : timeSkipDone ? tr('The result is ready. Switch between Original and Updated, or compare them side by side. This example uses sample outputs and simulated checks.') : tr('Revising the saved draft. Follow the result in the sidebar. This example uses sample outputs and simulated checks.') : m.content} onOpenLink={onOpenLink} imageSession={activeSession} previewId={m.id} onPreview={onPreview} onClosePreview={onClosePreview}/>) : !m.error && m.streaming && !liveStatus ? (<span className="typing" aria-label={tr("Generating")}>
            <LoopDots />
          </span>) : null)}
        {/* a file or command the model is writing right now: its name, growing size and the last lines of it (live data from the host, see ToolDraft) */}
        {tr(m.streaming && m.drafts?.length && !planCard ? <DraftLines drafts={m.drafts} sessionId={activeSession ?? ''} onPreview={onPreview}/> : null)}
        {/* the caret follows the text being written; after an activity line it hung on a row of its own and the reply jumped when the text went on */}
        {tr(m.streaming && m.content && !m.drafts?.length && (!grouped || m.blocks!.at(-1)?.kind === 'text') ? <span className="caret" aria-hidden="true"/> : null)}
      </div> : null)}
      {tr(m.skills?.length && !m.streaming ? <SkillsUsed skills={m.skills}/> : null)}
      {/* The end-of-turn review asks here, after the answer: its tool call saved nothing. */}
      {tr(visibleProposals(m).map(t => <ReviewProposalCard key={t.id} sessionId={activeSession ?? ''} messageId={m.id} tool={t}/>))}
      {tr(m.deliverables?.length && !m.streaming ? <div className="deliverables">{m.deliverables.length >= COMPACT_FILES_FROM ? <FilesSummary files={m.deliverables} answer={m.content} sessionId={activeSession ?? ''} onPreview={onPreview}/> : <>{m.deliverables.map(f => <FileCard key={f.path} file={f} sessionId={activeSession ?? ''} onPreview={onPreview}/>)}<EditedFiles files={m.deliverables} sessionId={activeSession ?? ''} onPreview={onPreview}/></>}</div> : null)}
      {tr(m.streaming && isLast && !m.timeSkipId ? <StatusLine sessionId={activeSession} startedAt={Date.parse(m.at) || Date.now()} tokens={m.tokens}/> : null)}

      {tr(m.timeSkipId && timeSkipReal && !timeSkipDone && timeSkipRun ? <Suspense fallback={null}><TimeSkipWorking run={timeSkipRun} sessionId={activeSession ?? ''}/></Suspense> : m.timeSkipId && (!timeSkipReal || (timeSkipRun?.job?.files?.length ?? 0) > 0) ? <button className="timeskip-chat-card" onClick={() => onOpenTimeSkip(m.timeSkipId!)}><Icon name="branch" size={20}/><span><strong>{tr("Time-skip")}</strong><span>{tr(timeSkipDone ? 'Result ready · compare versions' : 'Revising · follow progress')}</span></span><Icon name="chevron" size={16} className="timeskip-card-arrow"/></button> : null)}
      {tr(m.media?.length ? <ChatMedia items={m.media} onPreview={onPreview}/> : null)}
      {tr(m.artifacts?.length ? <div className="artifact-cards">{tr(m.artifacts.map(a => <ArtifactCard key={a.id} artifact={a} onPreview={onPreview}/>))}</div> : null)}

      {tr(!m.streaming && !m.timeSkipId && (m.content || m.error) ? (<div className="ns-msg__meta">
          <span className="ns-msg__actions">
            {tr(isLast ? <>
              <CopyBtn text={m.content} label="Response" title="Copy response"/>
              <IconBtn name="refresh" title={tr("Ask again")} onClick={() => void retryLast(m.id)}/>
            </> : null)}
            <MessageMenu label={tr("More response actions")}>
              {tr(!isLast ? <><CopyMenuItem text={m.content} label="Response">Copy response</CopyMenuItem><button role="menuitem" className="menu__item" onClick={() => void retryLast(m.id)}>{tr("Ask again")}</button></> : null)}
              {tr(isLast ? <button role="menuitem" className="menu__item" onClick={() => void continueLast()}>{tr("Continue")}</button> : null)}
              <button role="menuitem" className="menu__item" onClick={quoteAssistant}>{tr("Quote")}</button>
              <button role="menuitem" className="menu__item" onClick={() => branchFrom(m.id)}>{tr("Branch from here")}</button>
            </MessageMenu>
          </span>
          {/* The reply's own figures, in the open: tokens, speed, time, what the prompt cache saved and how long the first token took. */}
          {tr(m.tokens || m.tps || m.durationMs || m.cachedTokens !== undefined || m.ttftMs !== undefined ? <p className="xs muted response-stats">
            {tr(m.tokens ? `${tokens(m.tokens)} tokens` : '')}{tr(m.tps ? ` · ${tps(m.tps)} tok/s` : '')}{tr(m.durationMs ? ` · ${duration(m.durationMs)}` : '')}{m.cachedTokens !== undefined ? <> · {tr("{0} cached", [tokens(m.cachedTokens)])}</> : null}{m.ttftMs !== undefined ? <> · {tr("{0} to first token", [duration(m.ttftMs)])}</> : null}{tr(m.demo ? ' · Example' : '')}
          </p> : null)}
        </div>) : null)}
      {tr(ctx ? <FloatingMenu point={ctx} width={252} title={tr("More response actions")} onClose={() => setCtx(null)}>
        <MenuCloseContext.Provider value={() => setCtx(null)}>
          <CopyMenuItem text={m.content} label="Response" onClose={() => setCtx(null)}>Copy response</CopyMenuItem>
          {!isLast ? <button role="menuitem" className="menu__item" disabled={streaming} onClick={() => { setCtx(null); void retryLast(m.id); }}><Icon name="refresh"/>{tr("Ask again")}</button> : null}
          {isLast ? <button role="menuitem" className="menu__item" disabled={streaming} onClick={() => { setCtx(null); void continueLast(); }}><Icon name="refresh"/>{tr("Continue")}</button> : null}
          <button role="menuitem" className="menu__item" onClick={() => { setCtx(null); quoteAssistant(); }}><Icon name="chat"/>{tr("Quote")}</button>
          <button role="menuitem" className="menu__item" onClick={() => { setCtx(null); branchFrom(m.id); }}><Icon name="branch"/>{tr("Branch from here")}</button>
        </MenuCloseContext.Provider>
      </FloatingMenu> : null)}
    </div>);
}
/** The passages a sent message quoted, one or two lines each; a click shows the rest. */
function SentQuotes({ quotes }: { quotes: string[] }) {
    const [open, setOpen] = useState(false);
    return <div className="sent-quotes" data-open={open || undefined}>{quotes.map((q, i) => <button type="button" key={i} className="sent-quote" aria-expanded={open} title={tr("Show or hide the rest of the quote")} onClick={() => setOpen(v => !v)}><span className="xs muted">{tr("Quoted")}</span><span className="sent-quote__text">{q}</span></button>)}</div>;
}
function MessageMenu({ label, children }: {
    label: string;
    children: React.ReactNode;
}) {
    const [open, setOpen] = useState(false);
    const trigger = useRef<HTMLButtonElement>(null);
    return <><button ref={trigger} className="ns-btn ns-btn--icon" aria-label={tr(label)} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(v => !v)}><Icon name="ellipsis" size={16}/></button>{tr(open ? <FloatingMenu anchor={trigger.current} title={tr(label)} onClose={() => setOpen(false)}><MenuCloseContext.Provider value={() => setOpen(false)}><div onClick={() => setOpen(false)}>{tr(children)}</div></MenuCloseContext.Provider></FloatingMenu> : null)}</>;
}
/**
 * A tool call, with the grant it needs. Approvals are per action and per turn —
 * the model never gets standing permission.
 */
function ToolCard({ tool: t }: {
    tool: ToolCall;
}) {
    const search = t.name === SEARCH_CHATS && t.state === 'done' ? searchChatsData(t.data) ?? searchChatsDataFromText(t.result) : null;
    if (search)
        return <SearchChatsCard data={search} fallbackQuery={String(t.args.query ?? '')}/>;
    const scope = SCOPE[t.scope];
    const pending = t.state === 'proposed';
    if (!pending && t.state !== 'running')
        return <details className="disclosure tool-summary" data-tool={t.name} data-tool-card="summary" data-state={t.state}><summary><Icon name="chevron" size={14}/>{tr(t.verb ?? t.name)}{t.target ? <><span>·</span><span className="tool-summary__target" title={t.target}>{t.target}</span></> : null}<span>·</span><Icon name={t.state === 'denied' || t.state === 'error' ? 'x' : 'check'} size={14}/>{tr(t.state === 'denied' ? 'Denied' : t.state === 'error' ? 'Failed' : t.live && t.state === 'done' && t.approved ? 'Approved' : 'Done')}</summary><div><code>{t.preview}</code><p className="small muted">{tr(t.result ?? t.effect)}</p></div></details>;
    /* The question and its two buttons are in the dock above the message box (ApprovalDock), so a long reply cannot push them out of view (#4725). */
    if (pending)
        return <p className="approval-wait small muted" role="status"><Icon name="clock" size={14}/>{tr("Waiting for your answer below")}</p>;
    return <section className="toolcard toolcard--compact" data-state={t.state} data-tool={t.name} data-tool-card="live" aria-label={t.name}>
    <details className="toolcard__disclosure">
      <summary><Icon name={t.scope === 'shell' ? 'bolt' : 'tool'} size={17}/><span className="toolcard__title">{tr(t.verb ?? t.name)}</span><span className="toolcard__scope xs muted">{tr(scope.label)}</span><Icon name="chevron" className="toolcard__chevron" size={15}/></summary>
      <div className="toolcard__body"><code className="toolcard__preview">{t.preview}</code><p className="small muted">{tr(t.effect)}</p>{tr(t.result ? <p className="small">{t.result}</p> : null)}</div>
    </details>
    <span className="xs muted toolcard__running" role="status">{tr("Running\u2026")}</span>
  </section>;
}
export { cx };
