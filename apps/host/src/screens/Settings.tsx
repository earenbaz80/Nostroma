import { localeTag, tr } from '../lib/i18n';
/** Settings panels share the existing preference controls. */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { closeSettings, rememberGuide } from '../lib/router';
import { replayTour } from '../lib/app-tour';
import { Btn, Dialog, Field, Icon, IconBtn, Select, type IconName } from '../components/ui';
import { Brand } from '../components/Brand';
import { Screen } from '../components/layout';
import { SettingsModels } from '../components/SettingsModels';
import { NativeModels } from '../components/NativeModels';
import { NativeLocalModel } from '../components/NativeLocalModel';
import { SettingsTools } from '../components/SettingsTools';
import { SkillsScreen } from './Skills';
import { AppGuideContent } from '../components/AppGuide';
import { ProfilesPanel } from '../components/Profiles';
import { SettingsGithub } from '../components/SettingsGithub';
import { ServerPanel } from './Serving';
import { PhonePanel } from '../components/PhonePanel';
import { SettingsStorage } from '../components/SettingsStorage';
import { NonoSettingsDialog } from '../components/NonoSettings';
import { PrivacyNotes } from '../components/PrivacyNotes';
import { SettingsUpdates } from '../components/SettingsUpdates';
import { NativeOperations } from '../components/NativeOperations';
import { FontChoice } from '../components/FontChoice';
import { WallpaperSetting } from '../components/WallpaperSetting';
import { ElectricityPrice } from '../components/ElectricityPrice';
import { ApprovalNotifySetting, DoneSoundSetting, PortSetting, RetroSoundSetting, TraySetting, useShellState } from '../components/ShellSettings';
import { LANGUAGES } from '../lib/i18n';
import { setLanguage, setWhileBusy, type Theme } from '../lib/store';
import { resetAppearance, setApprovalNotify, setDevAutoStart, setDoneSound, setElectricity, setRetroSounds } from '../lib/store';
import { resetBindings, useBindings } from '../lib/shortcut-bindings';
import { DEFAULT_CONTENT_FS, DEFAULT_UI_SCALE } from '../lib/default-sizes';
import { CONTENT_FONT_RANGE, setContentFontSize, setCrt, setDensity, setFocus, setMotion, setModelsSettingsTab, setShortcuts, setTheme, setTransparency, setUiScale, UI_SCALES, useStore, setSettingsSection, SETTINGS_PANELS as PANELS } from '../lib/store';
import { setNonoPrefs, useNonoPrefs } from '../lib/nono-prefs';
/** Who made Nostroma and when: shown once, under the brand in Settings → About. */
const CREATOR = 'Edel Arencibia Báez';
const CREATED_ON = new Date(Date.UTC(2026, 10, 18));
const THEME_OPTIONS: { value: Theme; label: string }[] = [
    { value: 'system', label: 'System' },
    { value: 'light', label: 'Light' },
    { value: 'dark', label: 'Dark' },
    { value: 'matrix', label: 'Matrix' },
    { value: 'solarized', label: 'Solarized' },
    { value: 'commander', label: 'Norton Commander' },
    { value: 'eink', label: 'E-ink' },
];

/** The labelled blocks inside Reading & focus (plan 08, item 4): the settings that decide how text reads, and the
 *  ones that decide how the app looks and moves. The labels are the fields' English text, the same key they use. */
const FIELD_GROUPS: Record<string, string> = {
    Font: 'Reading',
    'Reading size': 'Reading',
    'Interface size': 'Reading',
    Spacing: 'Reading',
    Appearance: 'Appearance',
    Background: 'Appearance',
    Motion: 'Motion & materials',
    Transparency: 'Motion & materials',
    'Focus reading': 'Motion & materials',
    'Show Nono': 'Motion & materials',
    'Quiet Nono': 'Motion & materials',
    'Nono settings': 'Motion & materials',
};

const APPEARANCE_FOLDED_KEY = 'nostroma.settings-appearance.folded.';
/** Whether an Appearance section was left folded in this window's storage. */
function isAppearanceFolded(id: string) {
    try { return localStorage.getItem(APPEARANCE_FOLDED_KEY + id) === '1'; } catch { return false; }
}
/** One flag per section, so opening and folding need no list to parse. */
function rememberAppearanceFold(id: string, folded: boolean) {
    try {
        if (folded) localStorage.setItem(APPEARANCE_FOLDED_KEY + id, '1');
        else localStorage.removeItem(APPEARANCE_FOLDED_KEY + id);
    } catch { /* Private mode: the sections still fold for this visit. */ }
}
/** An Appearance section folds under its own title; its reset stays on the header. */
function AppearanceFold({ id, title, action, children }: { id: string; title: string; action?: ReactNode; children: ReactNode }) {
    return <details className="ns-collapse ns-card ns-card--flush settings-appearance__fold" open={!isAppearanceFolded(id)} onToggle={e => rememberAppearanceFold(id, !e.currentTarget.open)}>
        <summary aria-label={tr(title)}>
            <span className="settings-appearance__fold-title" role="heading" aria-level={2}>{tr(title)}</span>
            <span className="spacer"/>
            {action ? <span className="settings-appearance__fold-action" onClick={event => { event.preventDefault(); event.stopPropagation(); }}>{action}</span> : null}
            <Icon name="chevron" size={14} className="ns-chev"/>
        </summary>
        <div className="ns-collapse__body">{children}</div>
    </details>;
}

export function SettingsScreen() {
    const prefs = useStore(s => s);
    const [shell, saveShell] = useShellState();
    const bindings = useBindings();
    const nono = useNonoPrefs();
    const [resetProblem, setResetProblem] = useState('');
    const [resetAllOpen, setResetAllOpen] = useState(false);
    const [nonoSettingsOpen, setNonoSettingsOpen] = useState(false);
    const active = prefs.settingsSection;
    // The App guide is the one panel a reload brings back: this window says it
    // was reading it, and choosing another panel says it was not.
    useEffect(() => rememberGuide(active === 'App guide'), [active]);
    const scrollRef = useRef<HTMLDivElement>(null);
    useEffect(() => { scrollRef.current?.closest('.main__body')?.scrollTo({ top: 0 }); }, []);
    // Escape closes the page as it closed the old overlay, unless a nested dialog is on top.
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('.dialog-layer'))
                return;
            closeSettings();
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, []);
    const fields: {
        section: string;
        label: string;
        hint: string;
        aliases?: string;
        wide?: boolean;
        control: ReactNode;
    }[] = [
        { section: 'General', label: 'Language', hint: 'Choose the language used throughout Nostroma.', control: <Select translateLabels={false} ariaLabel={tr("Language")} value={prefs.language} options={[...LANGUAGES]} onChange={value => setLanguage(value as typeof prefs.language)}/> },
        { section: 'General', label: 'While an answer is being written', hint: 'What Enter does when you send a message while the assistant is still answering.', aliases: 'interrupt wait queue interject busy send after stop enter', control: <Select value={prefs.whileBusy} ariaLabel={tr("While an answer is being written")} options={[{ value: 'wait', label: 'Wait for the answer' }, { value: 'queue', label: 'Send after the answer' }, { value: 'interject', label: 'Interrupt the answer' }]} onChange={value => setWhileBusy(value as typeof prefs.whileBusy)}/> },
        { section: 'General', label: 'Sound when work finishes', hint: 'Plays a short sound when an answer or task that took a while is finished, or when Nostroma is in the background.', aliases: 'audio chime done complete notification', control: <DoneSoundSetting /> },
        { section: 'General', label: 'Retro sounds', hint: 'Short retro sounds for clicks, menus, actions and Nono’s expressions. Off until you turn them on.', aliases: 'audio sfx beep click blip game chiptune interface nono', control: <RetroSoundSetting /> },
        { section: 'General', label: 'Notify me when Nostroma needs an answer', hint: 'In Manual mode, shows a desktop notification when the assistant waits for your approval and Nostroma is in the background.', aliases: 'approval permission alert notification manual', control: <ApprovalNotifySetting /> },
        ...(shell?.tray ? [{ section: 'General', label: 'Minimise to tray', hint: 'Closing the window keeps Nostroma running in the tray, next to the clock. Choose Quit in the tray menu to stop it. Applies the next time Nostroma starts.', aliases: 'tray background close notification area', control: <TraySetting shell={shell} save={saveShell} /> }] : []),
        ...(shell?.desktop ? [{ section: 'General', label: 'App port', hint: 'The port Nostroma’s window and local address use. Leave it empty to let Nostroma choose (47831 when it is free). Applies the next time Nostroma starts.', aliases: 'network address 47831 localhost api', control: <PortSetting shell={shell} save={saveShell} /> }] : []),
        { section: 'General', label: 'Electricity price', hint: 'Price of one kilowatt-hour. The Monitor then shows what your graphics card has cost since Nostroma started. Leave it empty to hide the cost.', aliases: 'cost power energy kwh currency money', control: <ElectricityPrice /> },
        { section: 'Reading & focus', label: 'Font', hint: 'Choose an installed font for the interface and conversations.', control: <FontChoice /> },
        { section: 'General', label: 'Keyboard shortcuts', hint: 'Set the key combinations that feel natural to you.', aliases: 'command keys hotkeys', control: <Btn size="sm" onClick={() => setShortcuts(true)}>{tr("Edit shortcuts")}</Btn> },
        { section: 'General', label: 'Start dev server automatically', hint: 'When the Workbench opens on a project with a dev script, its server starts on its own. On by default.', aliases: 'dev server workbench auto start automatic package.json', control: <button className="ns-toggle" role="switch" aria-checked={prefs.devAutoStart} aria-label={tr("Start dev server automatically")} onClick={() => setDevAutoStart(!prefs.devAutoStart)}/> },
        { section: 'Reading & focus', label: 'Appearance', hint: 'System follows your computer by default.', aliases: 'theme light dark system automatic amber matrix solarized norton commander ms-dos dos eink ink paper kindle mono grayscale black white', control: <Select value={prefs.theme} ariaLabel={tr("Appearance")} options={THEME_OPTIONS} onChange={setTheme}/> },
        { section: 'Reading & focus', label: 'Background', hint: 'The app’s own background, a picture from the wallpapers folder, or one you choose.', aliases: 'wallpaper fondo image picture background', wide: true, control: <WallpaperSetting/> },
        { section: 'Reading & focus', label: 'Reading size', hint: 'Conversation text size. Interface controls stay separate.', aliases: 'font text zoom', control: <label className="row"><input aria-label={tr("Reading text size")} type="range" className="ns-slider" min={CONTENT_FONT_RANGE.min} max={CONTENT_FONT_RANGE.max} value={prefs.contentFontSize} onChange={e => setContentFontSize(Number(e.target.value))}/><output>{tr(prefs.contentFontSize)}{tr(" px")}</output></label> },
        { section: 'Reading & focus', label: 'Interface size', hint: 'Makes all text, buttons and menus in Nostroma larger or smaller.', aliases: 'zoom scale font text size bigger smaller 4k 90% 100% 110% 125% 150% 175% 200%', control: <Select value={String(prefs.uiScale)} ariaLabel={tr("Interface size")} options={UI_SCALES.map(v => ({ value: String(v), label: `${Math.round(v * 100)}%` }))} onChange={v => setUiScale(Number(v))}/> },
        { section: 'Reading & focus', label: 'Spacing', hint: 'Comfortable spacing by default.', aliases: 'density comfortable compact', control: <Select value={prefs.density} ariaLabel={tr("Interface spacing")} options={[{ value: 'comfortable', label: 'Comfortable' }, { value: 'compact', label: 'Compact' }]} onChange={setDensity}/> },
        { section: 'Reading & focus', label: 'Motion', hint: 'Reduced motion also disables smooth scrolling.', aliases: 'animation system full reduced', control: <Select value={prefs.motion} ariaLabel={tr("Motion")} options={[{ value: 'system', label: 'Follow system' }, { value: 'full', label: 'Full' }, { value: 'reduced', label: 'Reduced' }]} onChange={setMotion}/> },
        { section: 'Reading & focus', label: 'Transparency', hint: 'Translucent controls or solid surfaces. Text stays opaque.', aliases: 'blur glass liquid opaque translucent', control: <Select value={prefs.transparency} ariaLabel={tr("Transparency")} options={[{ value: 'translucent', label: 'Translucent' }, { value: 'opaque', label: 'Opaque' }]} onChange={setTransparency}/> },
        { section: 'Reading & focus', label: 'CRT effect', hint: 'Scanlines and a soft vignette over the whole window, in every theme. On by default.', aliases: 'crt scanlines vignette retro monitor texture phosphor noise', control: <button className="ns-toggle" role="switch" aria-checked={prefs.crt} aria-label={tr("CRT effect")} onClick={() => setCrt(!prefs.crt)}/> },
        { section: 'Reading & focus', label: 'Focus reading', hint: 'Hides navigation in chat. Settings stays open above the conversation.', aliases: 'distraction quiet', control: <button className="ns-toggle" role="switch" aria-checked={prefs.focus} aria-label={tr("Focus reading")} onClick={() => setFocus(!prefs.focus)}/> },
        { section: 'Reading & focus', label: 'Show Nono', hint: 'The assistant beside the composer, with two eyes that follow the work and hand over one tip at a time. You can also hide it with a right-click, and show it again with the button in the chat header.', aliases: 'nono assistant eyes hide show mascot avatar companion right-click header', control: <ShowNonoSetting /> },
        { section: 'Reading & focus', label: 'Quiet Nono', hint: 'Nono stays still — no blinking, no looking around, and no breathing while an answer arrives.', aliases: 'nono still motion blink wander animation quiet resting', control: <QuietNonoSetting /> },
        { section: 'Reading & focus', label: 'Nono settings', hint: 'Show or quiet Nono, and see every expression it can make.', aliases: 'nono expressions faces configure customize settings', control: <Btn size="sm" onClick={() => setNonoSettingsOpen(true)}>{tr("Configure Nono")}</Btn> },
    ];
    const groupedFields = (section: string) => [...new Set(fields.filter(f => f.section === section).map(f => FIELD_GROUPS[f.label] ?? ''))];
    /** Whether a field is away from its shipped value: the mark beside it, and when the section's reset is offered. */
    const isChanged = (label: string) => label === 'Language' ? prefs.language !== 'en'
        : label === 'While an answer is being written' ? prefs.whileBusy !== 'wait'
        : label === 'Appearance' ? prefs.theme !== 'system'
        : label === 'Font' ? !!prefs.fontFamily
        : label === 'Background' ? prefs.wallpaper !== 'default'
        : label === 'Show Nono' ? nono.hidden
        : label === 'Quiet Nono' ? nono.quiet
        : label === 'Reading size' ? prefs.contentFontSize !== DEFAULT_CONTENT_FS
        : label === 'Interface size' ? prefs.uiScale !== DEFAULT_UI_SCALE
        : label === 'Spacing' ? prefs.density !== 'comfortable'
        : label === 'Motion' ? prefs.motion !== 'system'
        : label === 'Transparency' ? prefs.transparency !== 'translucent'
        : label === 'CRT effect' ? !prefs.crt
        : label === 'Focus reading' ? prefs.focus
        : label === 'Sound when work finishes' ? prefs.doneSound
        : label === 'Retro sounds' ? prefs.retroSounds
        : label === 'Notify me when Nostroma needs an answer' ? prefs.approvalNotify
        : label === 'Minimise to tray' ? !!shell?.minimizeToTray
        : label === 'App port' ? !!shell?.pinnedPort
        : label === 'Electricity price' ? prefs.electricityPrice > 0 || !!prefs.electricityCurrency
        : label === 'Keyboard shortcuts' ? Object.keys(bindings).length > 0
        : label === 'Start dev server automatically' ? !prefs.devAutoStart
        : false;
    /** Every row General shows, back to its shipped value. Tray and port belong to the desktop shell, so they go
     *  through the host, and a failure is said rather than swallowed. */
    async function resetGeneral() {
        setResetProblem('');
        setLanguage('en');
        setWhileBusy('wait');
        setDoneSound(false);
        setRetroSounds(false);
        setApprovalNotify(false);
        setElectricity(0, '');
        setDevAutoStart(true);
        resetBindings();
        if (shell) {
            const problem = await saveShell({ tray: false, port: null });
            if (problem)
                setResetProblem(problem);
        }
    }
    /** Reading & focus, back to its shipped values: the page's own appearance and the companion's two switches. */
    function resetReading() {
        resetAppearance();
        setFocus(false);
        setNonoPrefs({ hidden: false, quiet: false });
    }
    /** The whole of Settings (plan 08, item 6): appearance and reading, then General. A privacy choice is not a
     *  preference, so telemetry is left where the person put it. */
    async function resetAll() {
        resetReading();
        await resetGeneral();
        setResetAllOpen(false);
    }
    function activate(name: typeof PANELS[number]['name']) {
        setSettingsSection(name);
        scrollRef.current?.closest('.main__body')?.scrollTo({ top: 0 });
    }
    return <Screen width="wide" plainHeader title={tr("Settings")} actions={<>
      <Btn size="sm" onClick={() => setResetAllOpen(true)}>{tr("Reset all settings")}</Btn>
      <IconBtn name="x" title={tr("Close {0}", [tr("Settings")])} onClick={closeSettings}/>
    </>}>
    <div className="settings-layout settings-page">
    <nav className="settingsindex" role="tablist" aria-label={tr("Settings sections")} onKeyDown={e => {
            if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key))
                return;
            e.preventDefault();
            const index = PANELS.findIndex(p => p.name === active);
            const next = e.key === 'Home' ? 0 : e.key === 'End' ? PANELS.length - 1 : (index + (['ArrowDown', 'ArrowRight'].includes(e.key) ? 1 : -1) + PANELS.length) % PANELS.length;
            activate(PANELS[next].name);
            document.getElementById(`settings-tab-${PANELS[next].name}`)?.focus();
        }}>
      {tr(PANELS.map(panel => <button key={panel.name} role="tab" id={`settings-tab-${panel.name}`} aria-controls={`settings-panel-${panel.name}`} aria-selected={active === panel.name} tabIndex={active === panel.name ? 0 : -1} aria-label={tr(panel.name)} className="settingsindex__item" onClick={() => activate(panel.name)}><Icon name={panel.icon as IconName} size={17}/>{tr(panel.name)}</button>))}
    </nav>
    <div className="settings-pane" ref={scrollRef}>
      {tr(PANELS.map(panel => <div key={panel.name} role="tabpanel" tabIndex={0} id={`settings-panel-${panel.name}`} aria-labelledby={`settings-tab-${panel.name}`} hidden={active !== panel.name}>
        {tr(panel.name === 'Models' ? (active === panel.name ? <SettingsModelsPanel /> : null) : panel.name === 'Tools' ? (active === panel.name ? <SettingsTools /> : null) : panel.name === 'Skills' ? (active === panel.name ? <SkillsScreen embedded /> : null) : panel.name === 'Profiles' ? (active === panel.name ? <SettingsProfiles /> : null) : panel.name === 'App guide' ? (active === panel.name ? <SettingsAppGuide /> : null) : panel.name === 'GitHub' ? <SettingsGithub /> : panel.name === 'Server' ? (active === panel.name ? <div className="stack stack--lg settings-body"><section className="settings-section"><h2 className="h3" style={{ marginBottom: 14 }}>{tr("Server")}</h2><ServerPanel/></section></div> : null) : panel.name === 'Phone' ? (active === panel.name ? <div className="stack stack--lg settings-body"><section className="settings-section"><h2 className="h3" style={{ marginBottom: 14 }}>{tr("Phone")}</h2><PhonePanel/></section></div> : null) : panel.name === 'Engine' && active === panel.name ? <div className="stack stack--lg settings-body"><section className="settings-section"><h2 className="h3" style={{ marginBottom: 14 }}>{tr("Engine")}</h2><NativeOperations /></section></div> : active === panel.name ? <div className="stack stack--lg settings-body">
          {tr(panel.sections.map(section => {
            const changed = fields.some(f => f.section === section && isChanged(f.label));
            const resetSection = section === 'General' ? () => void resetGeneral()
                : section === 'Reading & focus' ? resetReading
                : null;
            const content = <>
              {tr(section === 'About' ? <>
                <div className="settings-about-brand"><Brand variant="lockup" height={28}/><p className="settings-about-created">{tr("Created by {0} on {1}", [CREATOR, CREATED_ON.toLocaleDateString(localeTag(), { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' })])}</p></div>
                <SettingsUpdates />
              </> : null)}
              {tr(section === 'Storage' ? <SettingsStorage /> : null)}
              {tr(section === 'Privacy' ? <>
                <PrivacyNotes />
                <p className="settings-privacy-engine">{tr("Engine updates are in Settings > Engine.")}</p>
              </> : null)}
              {tr(groupedFields(section).map(group => <div key={group || section}>
                {tr(group ? <h3 className="h4 settings-subgroup">{tr(group)}</h3> : null)}
                {tr(fields.filter(f => f.section === section && (FIELD_GROUPS[f.label] ?? '') === group).map(f => <Field key={f.label} label={isChanged(f.label) ? <>{tr(f.label)} <span className="xs muted">{tr("Changed")}</span></> : tr(f.label)} hint={tr(f.hint)} wide={f.wide}>{tr(f.control)}</Field>))}
              </div>))}
            </>;
            return <section className="settings-section" key={section}>
              {panel.name === 'Appearance'
                ? <AppearanceFold id={`section:${section}`} title={section} action={changed && resetSection ? <Btn size="sm" onClick={resetSection}>{tr("Reset defaults")}</Btn> : null}>{content}</AppearanceFold>
                : <><div className="section-toolbar"><h2 className="h3" style={{ marginBottom: 14 }}>{tr(section)}</h2>{changed && resetSection ? <Btn size="sm" onClick={resetSection}>{tr("Reset defaults")}</Btn> : null}</div><div className="ns-card ns-card--flush">{content}</div></>}
              {tr(section === 'General' && resetProblem ? <p className="xs" role="alert">{tr(resetProblem)}</p> : null)}
            </section>;
          }))}
        </div> : null)}
      </div>))}
      <Dialog open={resetAllOpen} compact title={tr("Reset every setting?")} onClose={() => setResetAllOpen(false)} actions={<><Btn onClick={() => setResetAllOpen(false)}>{tr("Cancel")}</Btn><Btn variant="danger" onClick={() => void resetAll()}>{tr("Reset")}</Btn></>}><p>{tr("Language, appearance, reading, sound, notifications, tray, port, electricity price and keyboard shortcuts go back to their shipped values. Chats, models and API keys are not touched, and your privacy choice is kept.")}</p></Dialog>
      <NonoSettingsDialog open={nonoSettingsOpen} onClose={() => setNonoSettingsOpen(false)}/>
    </div>
    </div>
  </Screen>;
}

/** Models in Settings: local models on this computer, or API providers. */
function SettingsModelsPanel() {
    const tab = useStore(s => s.modelsSettingsTab);
    return <div className="stack stack--lg settings-body settings-models-panel">
      <div><h2 className="h3">{tr("Models")}</h2></div>
      <div className="row settings-models-tabs" role="tablist" aria-label={tr("Models")}>
        <button type="button" role="tab" aria-selected={tab !== 'api'} className={tab !== 'api' ? 'ns-btn ns-btn--primary' : 'ns-btn'} onClick={() => setModelsSettingsTab('computer')}>{tr("This computer")}</button>
        <button type="button" role="tab" aria-selected={tab === 'api'} className={tab === 'api' ? 'ns-btn ns-btn--primary' : 'ns-btn'} onClick={() => setModelsSettingsTab('api')}>{tr("API providers")}</button>
      </div>
      <div hidden={tab === 'api'}>
        {tab === 'local' ? <div className="stack stack--lg"><div><Btn size="sm" onClick={() => setModelsSettingsTab('computer')}>{tr("All models")}</Btn></div><NativeLocalModel/></div> : <NativeModels onOtherModels={() => setModelsSettingsTab('local')} onImport={() => setModelsSettingsTab('local')} onConnectEngine={() => setSettingsSection('Engine')}/>}
      </div>
      <div hidden={tab !== 'api'}><SettingsModels/></div>
    </div>;
}

/** People and locks for this installation, with the selected profile shown in the sidebar. */
function SettingsProfiles() {
    return <div className="stack stack--lg settings-body settings-profiles">
      <div><h2 className="h3">{tr("Profiles")}</h2><p className="small muted settings-models__intro">{tr("Who works in this installation, and which profile opens next.")}</p></div>
      <ProfilesPanel/>
    </div>;
}

/** The guide as a Settings panel: its own search and index, scrolled by the Settings pane. */
function SettingsAppGuide() {
    return <div className="stack stack--lg settings-body settings-guide">
      <div><h2 className="h3">{tr("App guide")}</h2><p className="small muted settings-models__intro">{tr("What every screen, button and option does, and how to use it.")}</p></div>
      <div className="settings-guide__tour">
        <span className="settings-guide__tour-icon"><Icon name="nono" size={22}/></span>
        <div className="settings-guide__tour-copy"><strong>{tr("Tour with Nono")}</strong><span>{tr("The first-run tour, guided by Nono.")}</span></div>
        <Btn size="sm" icon="play" onClick={() => { closeSettings(); window.setTimeout(replayTour, 0); }}>{tr("Replay the tour")}</Btn>
      </div>
      <AppGuideContent embedded/>
    </div>;
}

/** Whether Nono is on the screen at all. Stored in the browser, like the corner it was dragged to. */
function ShowNonoSetting() {
    const prefs = useNonoPrefs();
    return <button className="ns-toggle" role="switch" aria-checked={!prefs.hidden} aria-label={tr("Show Nono")}
        onClick={() => setNonoPrefs({ hidden: !prefs.hidden })}/>;
}

/** Whether Nono may move: no blinking, no looking around, no breathing. */
function QuietNonoSetting() {
    const prefs = useNonoPrefs();
    return <button className="ns-toggle" role="switch" aria-checked={prefs.quiet} aria-label={tr("Quiet Nono")}
        onClick={() => setNonoPrefs({ quiet: !prefs.quiet })}/>;
}
