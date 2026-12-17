/* The app's own list, not a copy: the pills have to be measured on the cascade
   the app paints, and audit-ui fails on a sheet imported by hand. */
import '../styles/sheets';

/**
 * The status pill, on the card the models screen draws it on.
 *
 * `Loaded`/`Downloaded` only exists with a model: it is a row of Models, so a
 * machine with no engine never renders one, and contrast.mjs could only report
 * that it had measured nothing — a hole, not a result. The colour comes from the
 * classes, not from the data, so the page mounts them here, in every theme.
 *
 * Both states are the very spans NativeModels renders, with their classes: no
 * component of the shared layer stands in for them, and none is left to go stale.
 *
 * Opened by scripts/contrast.mjs at /status-pills.html?theme=…, one per theme and
 * skin. A development page: `vite build` only takes index.html, so it never ships.
 */
const theme = new URLSearchParams(location.search).get('theme') ?? 'light';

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
    <main className="main" style={{ padding: 40 }}>
      <section className="ns-card" style={{ padding: 16, display: 'flex', gap: 12, alignItems: 'center' }}>
        <span className="ns-pill">Downloaded</span>
        <span className="ns-pill ns-pill--accent">Loaded</span>
      </section>
    </main>,
  );
}

void boot();
