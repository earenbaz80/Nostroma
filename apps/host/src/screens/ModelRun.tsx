import { tr } from '../lib/i18n';
import { useState, useSyncExternalStore } from 'react';
import { Btn } from '../components/ui';
import { Screen } from '../components/layout';
import { NativeLocalModel } from '../components/NativeLocalModel';
import { NativeModels } from '../components/NativeModels';
import { nativeSettled, refreshNative, subscribeNative, useNative } from '../lib/native';
import { parseLocation } from '../lib/router';

/** The Model page. It shows the native engine's own screen (setup, device assignment, tuning, load) or the page for a
 *  local GGUF folder. The older screen of the simulated runtime, with its own saved run profiles, raw parameter editor
 *  and run preview, was removed on 30 November 2026: it could only render when the host never answered /api/native, and
 *  this host answers with a state even when no engine is installed, so it never appeared. */
export function ModelRunScreen() {
    const native = useNative();
    const settled = useSyncExternalStore(subscribeNative, nativeSettled);
    const location = parseLocation(window.location.hash), entry = location.param;
    const [other, setOther] = useState(entry === 'local' || entry === 'local-import');
    const [checking, setChecking] = useState(false);
    // Before the engine's answer arrives the page would show the bundled Starter and then jump to the installed model (#3740): show a neutral placeholder instead.
    if (!native && !settled)
        return <div className="main__body"><div className="wrap stack" role="status" aria-label={tr("Loading…")}><div className="skel" style={{ height: 20, width: '60%' }}/><div className="skel" style={{ height: 20, width: '80%' }}/><div className="skel" style={{ height: 20, width: '70%' }}/></div></div>;
    if (native && other)
        return <NativeLocalModel onBack={() => setOther(false)}/>;
    if (native)
        return <NativeModels onOtherModels={() => setOther(true)} onImport={() => setOther(true)}/>;
    // The host that serves this page did not answer the first read, so there is no model state to show and no older screen to fall back to.
    return <Screen title={tr("Model")}><div className="stack"><p className="small muted">{tr("The app’s host did not answer, so your models cannot be shown here.")}</p><Btn icon="refresh" disabled={checking} onClick={() => { setChecking(true); void refreshNative(true).finally(() => setChecking(false)); }}>{tr("Try again")}</Btn></div></Screen>;
}
