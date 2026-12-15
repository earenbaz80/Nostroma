/* The app's own list, not a copy: the status has to be measured on the cascade
   the app paints, and audit-ui fails on a sheet imported by hand. */
import '../styles/sheets';

/**
 * Monitor's status, in the three phases a machine with no request in flight
 * cannot produce.
 *
 * `#/monitor` draws one `.mon-now__head` with a `.mon-live` dot carrying
 * `data-phase` and the phase in `<strong>`, painted by monitor.css. With no
 * engine the phase is `idle`, measured on the real screen, and reading, queued
 * and error can only be seen while a request runs. The stage mounts those three
 * with the screen's own markup and classes, on the page it draws them on, so
 * their colours come from the cascade and not from an engine.
 *
 * Each phase gets its own section, because three phase labels side by side
 * would not be the markup Monitor renders.
 *
 * `loading` is not here: the contrast probe hands the live screen a host answer
 * with a model loading, so that phase is measured on the real screen too.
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
        <section key={phase} className="mon-now monitor-state" aria-label={label} data-snapshot-skip>
          <div className="mon-now__head">
            <span className="mon-live" data-phase={phase}/>
            <strong>{label}</strong>
          </div>
        </section>
      ))}
    </main>,
  );
}

void boot();
