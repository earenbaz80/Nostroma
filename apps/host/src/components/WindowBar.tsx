import { useEffect, useState } from 'react';
import { tr } from '../lib/i18n';
import { useAppMode } from '../lib/app-mode';
import { pushToast } from '../lib/store';

/**
 * The top strip of the app window, and its three controls.
 *
 * The desktop window has no system frame on Windows and macOS (apps/desktop/src-tauri/src/main.rs), so the page draws the top
 * of the window itself. The glyphs are the app's own, not the system's: a point to minimize, four corners to maximize (the
 * same corners turned inward to restore), and a power symbol to close.
 *
 * The shell does the work. The page is served by the host and cannot call the shell, so it asks the host (/api/app/window)
 * and the host passes the request over the bridge it holds with the window process.
 *
 * In a browser tab the window is the browser's: the host answers 'native' and nothing is drawn here.
 */
type Action = 'minimize' | 'maximize' | 'close' | 'drag';

/** What one window action answered: the state afterwards, or that it did not happen. */
type Answer = { ok: true; maximized: boolean } | { ok: false };

/**
 * Ask for one window action. A failure is said out loud: the window has no system frame, so a control that does nothing
 * otherwise looks broken. A close can fail with an answer too: the shell asked, and the window stayed (no tray icon).
 */
async function ask(action: Action): Promise<Answer> {
  try {
    // The header is what a page on another site cannot send without the browser asking this host first (the same rule as Quit).
    const response = await fetch('/api/app/window', { method: 'POST', headers: { 'x-nostroma-client': 'ui', 'content-type': 'application/json' }, body: JSON.stringify({ action }) });
    if (!response.ok) return { ok: false };
    const state = await response.json() as { maximized?: boolean };
    return typeof state.maximized === 'boolean' ? { ok: true, maximized: state.maximized } : { ok: false };
  } catch { return { ok: false }; }
}

/** The sentence for a control that did nothing: it names the control. The middle button is maximize or restore. */
function failedTitle(action: Exclude<Action, 'drag'>) {
  return action === 'close' ? tr('The window did not close')
    : action === 'minimize' ? tr('The window did not minimize')
    : tr('The window did not change size');
}

export function WindowBar() {
  const { frame } = useAppMode();
  const frameless = frame === 'none';
  const [maximized, setMaximized] = useState(false);

  /* The bar sits outside the grid, so #root becomes a column while it is there (styles/app.css). */
  useEffect(() => {
    if (!frameless) return;
    document.body.dataset.frame = 'none';
    return () => { delete document.body.dataset.frame; };
  }, [frameless]);

  /* Maximized from somewhere else (a keyboard shortcut, a snap): the size changed, so ask once instead of polling. */
  useEffect(() => {
    if (!frameless) return;
    let timer: number | undefined;
    const refresh = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        void fetch('/api/app/window')
          .then(r => (r.ok ? r.json() as Promise<{ maximized?: boolean }> : null))
          .then(state => { if (typeof state?.maximized === 'boolean') setMaximized(state.maximized); })
          .catch(() => {});
      }, 200);
    };
    refresh();
    window.addEventListener('resize', refresh);
    return () => { window.clearTimeout(timer); window.removeEventListener('resize', refresh); };
  }, [frameless]);

  if (!frameless) return null;

  const act = (action: Action) => {
    void ask(action).then(result => {
      // Moving the window is its own feedback (it moves or it does not); the three controls say when they did nothing.
      if (!result.ok) {
        if (action !== 'drag') pushToast('error', failedTitle(action), tr('Try again'));
        return;
      }
      setMaximized(result.maximized);
    });
  };

  return (<header className="winbar" onMouseDown={(event) => {
      // The whole strip moves the window, except the three controls.
      if (event.button !== 0 || (event.target as HTMLElement).closest('button')) return;
      event.preventDefault();
      act('drag');
    }}>
    <span className="winbar__spacer"/>
    <button type="button" className="winbar__btn" title={tr('Minimize')} aria-label={tr('Minimize')} onClick={() => act('minimize')}>
      <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false"><circle cx="8" cy="8" r="2.6" fill="currentColor"/></svg>
    </button>
    <button type="button" className="winbar__btn" title={tr(maximized ? 'Restore' : 'Maximize')} aria-label={tr(maximized ? 'Restore' : 'Maximize')} onClick={() => act('maximize')}>
      {tr(maximized
          ? <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M6 2.5V6H2.5M10 6h3.5V2.5M13.5 10v3.5H10M6 13.5H2.5V10"/></svg>
          : <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10"/></svg>)}
    </button>
    <button type="button" className="winbar__btn winbar__btn--close" title={tr('Close')} aria-label={tr('Close')} onClick={() => act('close')}>
      <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><path d="M8 1.6v6.6"/><path d="M12.3 4.6a6 6 0 1 1-8.6 0"/></svg>
    </button>
  </header>);
}
