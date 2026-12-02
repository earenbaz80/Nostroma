/**
 * Profiles: who is working in this install, and the lock a protected profile starts with.
 *
 * The gate wraps the shell. While the active profile is locked the rest of the app is not mounted at all, so no chat,
 * space or setting is asked for before the password is given; the host checks the password itself
 * (POST /api/profile/unlock), so this screen only asks for it. A host that does not answer /api/profile (an older one)
 * shows the app exactly as before.
 *
 * A profile is chosen for the next start, not for this one: the host takes its folders once, when it starts, so the
 * panel says that plainly instead of pretending the switch has already happened.
 */
import { knownTranslation, tr } from '../lib/i18n';
import { useAppMode } from '../lib/app-mode';
import { reloadWhenHostIsBack, restartHost } from '../lib/host-restart';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Brand } from './Brand';
import { Btn, Dialog, Icon } from './ui';
import {
    addProfile, changeProfilePassword, chooseProfile, deleteProfile, profileState, renameProfile, unlockProfile,
    type ProfileState,
} from '../lib/profiles';

/* A sentence the host wrote, in the reader's language when the catalogue has it (ui-*.json carries the host's
   lines for this panel), and the host's own words when it does not. */
const message = (error: unknown) => {
    const said = error instanceof Error ? error.message : String(error);
    return knownTranslation(said) ?? said;
};

/* The profile every install has, and the one the host keeps when asked to delete it (server/profiles.mjs). */
const DEFAULT_PROFILE = 'default';

/** The lock a protected profile starts with: nothing of the app is mounted until it opens. */
export function ProfileGate({ children }: {
    children: ReactNode;
}) {
    const [state, setState] = useState<ProfileState | null>(null);
    const [missing, setMissing] = useState(false);
    const [password, setPassword] = useState('');
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        let live = true;
        profileState().then(next => { if (live) setState(next); }, () => { if (live) setMissing(true); });
        return () => { live = false; };
    }, []);

    /* No profiles to ask about (an older host, or a host that is restarting): the app opens as it always did. */
    if (missing || (state && !state.locked))
        return <>{children}</>;

    if (!state)
        return <div className="setupmodal" role="status" aria-live="polite">
            <div className="scrim" data-open="true" aria-hidden="true"/>
            <div className="setupmodal__surface"><p className="small">{tr('Opening your profile…')}</p></div>
        </div>;

    const submit = () => {
        if (busy || !password)
            return;
        setBusy(true);
        setError('');
        unlockProfile(password).then(next => { setState(next); setBusy(false); }, (failure) => { setError(message(failure)); setBusy(false); });
    };

    return <div className="setupmodal" role="dialog" aria-modal="true" aria-label={tr('This profile is locked')}>
        <div className="scrim" data-open="true" aria-hidden="true"/>
        <div className="setupmodal__surface">
            <Brand variant="lockup" height={26}/>
            <h1 className="h2">{tr('This profile is locked')}</h1>
            <p className="small">{tr('Enter the password for {0} to open its chats, spaces and settings.', [state.name])}</p>
            <form className="stack" onSubmit={event => { event.preventDefault(); submit(); }}>
                <label className="input-field"><span>{tr('Password')}</span>
                    <input className="st-input" type="password" autoFocus autoComplete="current-password" spellCheck={false}
                        value={password} disabled={busy} aria-label={tr('Password')}
                        onChange={event => { setPassword(event.target.value); setError(''); }}/>
                </label>
                {error ? <p className="small" role="alert">{error}</p> : null}
                <Btn type="submit" variant="primary" disabled={busy || !password}>{tr(busy ? 'Opening…' : 'Open')}</Btn>
            </form>
        </div>
    </div>;
}

/** The people in this install: who is working, who else is here, and a new one with an optional password. */
export function ProfilesPanel({ open = true }: {
    /** Whether the panel is on screen. Every opening reads the host again, so a profile added somewhere else shows
        up without reloading the page. */
    open?: boolean;
} = {}) {
    const [state, setState] = useState<ProfileState | null>(null);
    const [name, setName] = useState('');
    const [password, setPassword] = useState('');
    /* The profile that is asking for its password, and the password typed for it. They travel together, so a
       password typed for one profile can never be sent for another. */
    const [asking, setAsking] = useState<{ id: string; password: string } | null>(null);
    /* The profile being edited: its name, the password it already has (asked only for someone else's) and the new
       one. `confirm` is the second click that deletes it. */
    const [editing, setEditing] = useState<{ id: string; name: string; current: string; password: string; confirm: boolean } | null>(null);
    /* The answer to the last click: a failure or a confirmation, and the profile it belongs to (`at`), so it is
       read beside that profile and not at the foot of a long panel. */
    const [notice, setNotice] = useState<{ at: string | null; kind: 'error' | 'note'; text: string } | null>(null);
    const noticeRef = useRef<HTMLParagraphElement>(null);
    const editRef = useRef<HTMLDivElement>(null);
    const [busy, setBusy] = useState(false);
    /* The profile just chosen, while the host can start again right here (a host nobody supervises, or a shell that
       restarts it): the panel then offers the restart instead of sending anyone to close the app. */
    const [chosen, setChosen] = useState<{ id: string; name: string } | null>(null);
    const appMode = useAppMode();

    /* Whatever a click opened or answered is read without a scroll: the row it belongs to is brought into view, and
       the whole block fits in the dialog (each field sits on a line with its button). Centring the row, not the line,
       is what keeps the buttons at the foot of the block on screen. */
    const editingId = editing?.id ?? null;
    const askingToDelete = editing?.confirm ?? false;
    useEffect(() => {
        const at = noticeRef.current ?? editRef.current;
        (at?.closest('li') ?? at)?.scrollIntoView?.({ block: 'center' });
    }, [notice, editingId, askingToDelete]);
    const say = (text: string, kind: 'error' | 'note' = 'note', at: string | null = null) => setNotice({ text, kind, at });
    const quiet = () => setNotice(null);

    useEffect(() => {
        if (!open)
            return;
        let live = true;
        /* A half-typed password and yesterday's note belong to the last opening. The list itself stays on screen
           until the host answers, so opening the panel again never flashes an empty one. */
        setAsking(null);
        setEditing(null);
        setChosen(null);
        setNotice(null);
        profileState().then(next => { if (live) setState(next); }, (failure) => { if (live) say(message(failure), 'error'); });
        return () => { live = false; };
    }, [open]);

    const create = () => {
        if (busy || !name.trim())
            return;
        setBusy(true);
        quiet();
        addProfile(name, password).then(next => {
            setState(next);
            setName('');
            setPassword('');
            say(tr('{0} was added.', [next.profile.name]));
        }, failure => say(message(failure), 'error')).finally(() => setBusy(false));
    };

    const use = (id: string, password: string) => {
        if (busy)
            return;
        setBusy(true);
        quiet();
        chooseProfile(id, password).then(next => {
            setState(next);
            setAsking(null);
            setChosen({ id: next.id, name: next.name });
            say(appMode.restart
                ? tr('Nostroma will start as {0}.', [next.name])
                : tr('Nostroma will start as {0} the next time it opens. Close it and open it again.', [next.name]), 'note', next.id);
        }, failure => say(message(failure), 'error', id)).finally(() => setBusy(false));
    };

    /** Starts the host again on the profile just chosen: it answers, leaves, and the page reloads when it is back. */
    const restart = () => {
        if (busy)
            return;
        setBusy(true);
        say(tr('Starting as {0}…', [chosen?.name ?? '']), 'note', chosen?.id ?? null);
        restartHost().then(() => { void reloadWhenHostIsBack().then(back => {
            if (back)
                return;
            setBusy(false);
            say(tr('The host did not come back. Close Nostroma and open it again.'), 'error', chosen?.id ?? null);
        }); }, failure => { setBusy(false); say(message(failure), 'error', chosen?.id ?? null); });
    };

    const rename = () => {
        const target = editing;
        if (!target || busy || !target.name.trim())
            return;
        setBusy(true);
        quiet();
        renameProfile(target.id, target.name).then(next => {
            setState(next);
            setEditing({ ...target, name: next.profile.name, confirm: false });
            say(tr('{0} was renamed.', [next.profile.name]), 'note', target.id);
        }, failure => say(message(failure), 'error', target.id)).finally(() => setBusy(false));
    };

    const savePassword = () => {
        const target = editing;
        if (!target || busy)
            return;
        setBusy(true);
        quiet();
        changeProfilePassword(target.id, target.password, target.current).then(next => {
            setState(next);
            setEditing({ ...target, current: '', password: '', confirm: false });
            say(tr(target.password ? 'The password was changed.' : 'The password was removed.'), 'note', target.id);
        }, failure => say(message(failure), 'error', target.id)).finally(() => setBusy(false));
    };

    const remove = () => {
        const target = editing;
        if (!target || busy)
            return;
        setBusy(true);
        quiet();
        deleteProfile(target.id).then(next => {
            setState(next);
            setAsking(null);
            setEditing(null);
            say(tr('{0} was deleted.', [target.name]));
        }, failure => say(message(failure), 'error')).finally(() => setBusy(false));
    };

    if (!state)
        return <p className="small" role="status">{tr(notice?.kind === 'error' ? notice.text : 'Opening your profile…')}</p>;

    return <div className="stack">
        <p className="small">{tr('Each profile keeps its own chats, spaces, models and settings. The lock stops someone at this keyboard, not someone who opens the folder.')}</p>
        {notice && !notice.at ? <p className="small" ref={noticeRef} role={notice.kind === 'error' ? 'alert' : 'status'}>{notice.text}</p> : null}
        <ul className="stack" aria-label={tr('Profiles')}>
            {state.profiles.map(profile => {
                const askingThis = asking?.id === profile.id ? asking : null;
                const editingThis = editing?.id === profile.id ? editing : null;
                return <li key={profile.id} className="stack">
                    <div className="row" style={{ gap: 8, alignItems: 'center' }}>
                        <Icon name={profile.protected ? 'shield' : 'experts'} size={14}/>
                        <span className="strong">{profile.name}</span>
                        {/* This run's profile, not the one chosen for the next start: a choice writes the next start,
                            and the host keeps the folders it opened with until it starts again. */}
                        {profile.id === state.running ? <span className="small">{tr('Working now')}</span> : null}
                        {/* The chip says the profile has a password; while a form is open its own label says it once. */}
                        {profile.protected && !askingThis && !editingThis ? <span className="small">{tr('Password')}</span> : null}
                        <span className="spacer"/>
                        {!askingThis && !editingThis ? <Btn size="sm" disabled={busy} aria-label={tr('Edit {0}', [profile.name])} onClick={() => {
                            setEditing({ id: profile.id, name: profile.name, current: '', password: '', confirm: false });
                            quiet();
                        }}>{tr('Edit')}</Btn> : null}
                        {/* Choosing a profile: with no password it switches at once, with one it opens the form
                            below, which then holds the only "Start as this one". */}
                        {!profile.active && !askingThis && !editingThis ? <Btn size="sm" disabled={busy} onClick={() => {
                            if (profile.protected) {
                                setAsking({ id: profile.id, password: '' });
                                quiet();
                            }
                            else
                                use(profile.id, '');
                        }}>{tr('Use')}</Btn> : null}
                        {/* The row is open: the way out sits where the buttons were, not at the foot of the block. */}
                        {editingThis ? <Btn size="sm" disabled={busy} onClick={() => { setEditing(null); quiet(); }}>{tr('Cancel')}</Btn> : null}
                    </div>
                    {/* The answer to this profile's last click, and, when it is the one just chosen, the restart. */}
                    {notice?.at === profile.id ? <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                        <p className="small" ref={noticeRef} role={notice.kind === 'error' ? 'alert' : 'status'}>{notice.text}</p>
                        {chosen?.id === profile.id && appMode.restart ? <Btn size="sm" variant="primary" disabled={busy} onClick={restart}>{tr('Restart now')}</Btn> : null}
                    </div> : null}
                    {askingThis ? <form className="stack" onSubmit={event => { event.preventDefault(); use(profile.id, askingThis.password); }}>
                        <label className="input-field"><span>{tr('Password')}</span>
                            <input className="st-input" type="password" autoFocus spellCheck={false} disabled={busy}
                                value={askingThis.password} aria-label={tr('Password')}
                                onChange={event => setAsking({ id: profile.id, password: event.target.value })}/>
                        </label>
                        <div className="row" style={{ gap: 8 }}>
                            <Btn type="submit" variant="primary" size="sm" disabled={busy || !askingThis.password}>{tr('Start as this one')}</Btn>
                            <Btn size="sm" onClick={() => setAsking(null)}>{tr('Cancel')}</Btn>
                        </div>
                    </form> : null}
                    {/* One row per thing: a field and its button, and the two passwords together. The whole block has
                        to fit in the dialog without a scroll, so nothing sits on a line of its own. */}
                    {editingThis ? <div className="stack profile-edit" ref={editRef}>
                        <form className="row" style={{ gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}
                            onSubmit={event => { event.preventDefault(); rename(); }}>
                            <label className="input-field" style={{ flex: '1 1 180px', minWidth: 0 }}><span>{tr('Name')}</span>
                                <input className="st-input" value={editingThis.name} disabled={busy} maxLength={40}
                                    aria-label={tr('Name')}
                                    onChange={event => setEditing({ ...editingThis, name: event.target.value, confirm: false })}/>
                            </label>
                            <Btn type="submit" size="sm" disabled={busy || !editingThis.name.trim()}>{tr('Save name')}</Btn>
                        </form>
                        <form className="stack" onSubmit={event => { event.preventDefault(); savePassword(); }}>
                            <div className="row" style={{ gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
                                {/* The password it already has is asked for anyone but the profile this run opened as, the
                                    same reading as the chip: a profile chosen for the next start is still someone else's. */}
                                {profile.protected && profile.id !== state.running ? <label className="input-field" style={{ flex: '1 1 140px', minWidth: 0 }}><span>{tr('Current password')}</span>
                                    <input className="st-input" type="password" spellCheck={false} disabled={busy}
                                        value={editingThis.current} aria-label={tr('Current password')}
                                        onChange={event => setEditing({ ...editingThis, current: event.target.value, confirm: false })}/>
                                </label> : null}
                                <label className="input-field" style={{ flex: '1 1 140px', minWidth: 0 }}><span>{tr('Password')}</span>
                                    <input className="st-input" type="password" autoComplete="new-password" spellCheck={false}
                                        disabled={busy} value={editingThis.password} aria-label={tr('Password')}
                                        onChange={event => setEditing({ ...editingThis, password: event.target.value, confirm: false })}/>
                                </label>
                                <Btn type="submit" size="sm" disabled={busy}>{tr('Save password')}</Btn>
                            </div>
                            <p className="small">{tr('Leave it empty to remove the password.')}</p>
                        </form>
                        {!profile.active && profile.id !== DEFAULT_PROFILE ? <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                            {editingThis.confirm ? <>
                                <p className="small">{tr('Delete {0} and its folder?', [profile.name])}</p>
                                <Btn size="sm" disabled={busy} onClick={remove}>{tr('Delete')}</Btn>
                                <Btn size="sm" disabled={busy} onClick={() => setEditing({ ...editingThis, confirm: false })}>{tr('Keep it')}</Btn>
                            </> : <Btn size="sm" disabled={busy} onClick={() => setEditing({ ...editingThis, confirm: true })}>{tr('Delete this profile')}</Btn>}
                        </div> : null}
                    </div> : null}
                </li>;
            })}
        </ul>
        <form className="stack" onSubmit={event => { event.preventDefault(); create(); }}>
            <label className="input-field"><span>{tr('Name')}</span>
                <input className="st-input" value={name} disabled={busy} maxLength={40} aria-label={tr('Name')}
                    onChange={event => setName(event.target.value)}/>
            </label>
            <label className="input-field"><span>{tr('Password')}</span>
                <input className="st-input" type="password" autoComplete="new-password" spellCheck={false} value={password}
                    disabled={busy} aria-label={tr('Password')} onChange={event => setPassword(event.target.value)}/>
            </label>
            <p className="small">{tr('Leave it empty to open with a click; six characters or more asks for it at every start.')}</p>
            <Btn type="submit" variant="primary" disabled={busy || !name.trim()}>{tr('Add this profile')}</Btn>
        </form>
    </div>;
}

/** The dialog the shell opens from the sidebar. */
export function ProfilesDialog({ open, onClose }: {
    open: boolean;
    onClose: () => void;
}) {
    return <Dialog open={open} title={tr('Profiles')} onClose={onClose}><ProfilesPanel open={open}/></Dialog>;
}
