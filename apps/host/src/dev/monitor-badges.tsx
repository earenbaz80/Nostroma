/* The app's own list, not a copy: the badge has to be measured on the cascade
   the app paints, and audit-ui fails on a sheet imported by hand. */
import '../styles/sheets';

/**
 * Monitor's status badge, in the three phases a machine with no request in
 * flight cannot produce.
 *
 * `#/monitor` draws one badge, `data-phase` on it, tinted by monitor.css. With
 * no engine the phase is `idle` — the accent tint, measured on the real screen —
 * and reading, queued and error can only be seen while a request runs. The stage
 * mounts those three with the screen's own markup and classes, on the card it
 * draws them on, so their colours come from the cascade and not from an engine.
 *
 * Each phase gets its own `.monitor-state__badges` row: the screen dims every
 * badge that is not `data-active` to 38%, and three lit badges side by side
 * would not be the markup Monitor renders.
 *
 * `loading` is here too, but it has no tint of its own in monitor.css: it keeps
 * the kit's base badge (muted ink on `--ns-surface-2`), so its row reports a
 * measured number rather than enforcing one.
 *
 * Opened by scripts/contrast.mjs at /monitor-badges.html?theme=…, one per theme
 * and skin. A development page: `vite build` only takes index.html, so it never
 * ships.
 */
const theme = new URLSearchParams(location.search).get('theme') ?? 'light';

const PHASES = [
  { phase: 'reading', label: 'Reading' },
  { phase: 'queued', label: 'Queued' },
  { phase: 'error', label: 'Error' },
  { phase: 'loading', label: 'Loading' },
] as const;

async function boot() {
  /* The store is what turns a theme name into the attributes the stylesheets
     read (and the skin, for the four palettes), so the page asks it rather than
     repeating that mapping here. */
  const [store, i18n, react] = await Promise.all([
    import('../lib/store'),
    import('../lib/i18n'),
    import('react-dom/client'),
  ]);
  i18n.setTranslationLanguage('en');
  store.setTheme(theme as Parameters<typeof store.setTheme>[0]);
  react.createRoot(document.getElementById('root')!).render(
    <main className="main" style={{ padding: 40, display: 'flex', flexDirection: 'column', gap: 16 }}>
      {PHASES.map(({ phase, label }) => (
        <section key={phase} className="st-card monitor-state" aria-label={label} data-snapshot-skip>
          <div className="monitor-state__head">
            <h2 className="h4">Model state</h2>
            <div className="monitor-state__badges">
              <span className="st-badge" data-phase={phase} data-active="true">{label}</span>
            </div>
          </div>
        </section>
      ))}
    </main>,
  );
}

void boot();
