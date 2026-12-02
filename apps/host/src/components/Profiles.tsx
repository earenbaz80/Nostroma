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
import { tr } from '../lib/i18n';
import { useEffect, useState, type ReactNode } from 'react';
import { Brand } from './Brand';
import { Btn, Dialog, Icon } from './ui';
import { addProfile, chooseProfile, profileState, unlockProfile, type ProfileState } from '../lib/profiles';

const message = (error: unknown) => error instanceof Error ? error.message : String(error);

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
    const [error, setError] = useState('');
    const [note, setNote] = useState('');
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        if (!open)
            return;
        let live = true;
        /* A half-typed password and yesterday's note belong to the last opening. The list itself stays on screen
           until the host answers, so opening the panel again never flashes an empty one. */
        setAsking(null);
        setError('');
        setNote('');
        profileState().then(next => { if (live) setState(next); }, (failure) => { if (live) setError(message(failure)); });
        return () => { live = false; };
    }, [open]);

    const create = () => {
        if (busy || !name.trim())
            return;
        setBusy(true);
        setError('');
        setNote('');
        addProfile(name, password).then(next => {
            setState(next);
            setName('');
            setPassword('');
            setNote(tr('{0} was added.', [next.profile.name]));
        }, failure => setError(message(failure))).finally(() => setBusy(false));
    };

    const use = (id: string, password: string) => {
        if (busy)
            return;
        setBusy(true);
        setError('');
        setNote('');
        chooseProfile(id, password).then(next => {
            setState(next);
            setAsking(null);
            setNote(tr('Nostroma will start as {0} the next time it opens. Close it and open it again.', [next.name]));
        }, failure => setError(message(failure))).finally(() => setBusy(false));
    };

    if (!state)
        return <p className="small" role="status">{tr(error || 'Opening your profile…')}</p>;

    return <div className="stack">
        <p className="small">{tr('Each profile keeps its own chats, spaces, models and settings. The lock stops someone at this keyboard, not someone who opens the folder.')}</p>
        <ul className="stack" aria-label={tr('Profiles')}>
            {state.profiles.map(profile => {
                const askingThis = asking?.id === profile.id ? asking : null;
                return <li key={profile.id} className="stack">
                    <div className="row" style={{ gap: 8, alignItems: 'center' }}>
                        <Icon name={profile.protected ? 'shield' : 'experts'} size={14}/>
                        <span className="strong">{profile.name}</span>
                        {profile.active ? <span className="small">{tr('Working now')}</span> : null}
                        {/* The chip says the profile has a password; while the form is open its own label says it once. */}
                        {profile.protected && !askingThis ? <span className="small">{tr('Password')}</span> : null}
                        <span className="spacer"/>
                        {/* One button per profile: with no password it switches at once, with one it opens the form
                            below, which then holds the only "Start as this one". */}
                        {!profile.active && !askingThis ? <Btn size="sm" disabled={busy} onClick={() => {
                            if (profile.protected) {
                                setAsking({ id: profile.id, password: '' });
                                setError('');
                                setNote('');
                            }
                            else
                                use(profile.id, '');
                        }}>{tr('Use')}</Btn> : null}
                    </div>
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
        {error ? <p className="small" role="alert">{error}</p> : null}
        {note ? <p className="small" role="status">{note}</p> : null}
    </div>;
}

/** The dialog the shell opens from the sidebar. */
export function ProfilesDialog({ open, onClose }: {
    open: boolean;
    onClose: () => void;
}) {
    return <Dialog open={open} title={tr('Profiles')} onClose={onClose}><ProfilesPanel open={open}/></Dialog>;
}
