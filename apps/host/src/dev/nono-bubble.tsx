/* The app's own list, not a copy: the bubble has to be measured on the cascade
   the app paints. A sheet imported by hand here would drift from main.tsx, and
   audit-ui fails on that. */
import '../styles/sheets';

/**
 * Nono's bubble over a composer, for scripts/nono-bubble.mjs.
 *
 * The bubble is 264 px wide and its height is whatever the text needs, so no
 * rule says how tall it may get: a longer tip simply makes it taller, and a tip
 * long enough would reach past the top of a short window. Nothing in the
 * component can fail on that, and nothing in the tests can see it — a string of
 * 90 characters renders as happily as one of 20. So the check opens this page
 * once per language, window and state, clicks the face the way a reader does,
 * and measures the bubble the browser drew.
 *
 * The states are the ones a click can land on: the tips in their rotation
 * (`pool`), the tip about a context almost full (`tight`), the cue about the
 * files an answer changed, with its button (`cue`), a check that failed and left
 * its output (`checks`, with the look-into-it and not-now buttons), two chats
 * waiting for an answer (`waiting`), a single one (`one`) and ten (`many`, the
 * widest the face's badge gets before it says `9+`), which the face counts as
 * well. The cue and the tip come
 * from the store — Nono reads the chat itself — so the chat is written to
 * localStorage before the store is imported: the store loads the browser's
 * chats at module load, and a seed written afterwards would be invisible. That
 * is also why everything below is a dynamic import after `seed()`; a static one
 * would pull the store in first.
 *
 * Opened at /nono-bubble.html?lang=es&state=cue&theme=light. A development page:
 * `vite build` only takes index.html, so it never ships.
 */

const params = new URLSearchParams(location.search);
const LANGS = ['en', 'es', 'pt', 'fr', 'de', 'ja', 'zh', 'ru', 'ko'] as const;
const asked = params.get('lang') ?? 'en';
const lang = (LANGS as readonly string[]).includes(asked) ? (asked as (typeof LANGS)[number]) : 'en';
const state = params.get('state') ?? 'pool';
const theme = params.get('theme') === 'dark' ? 'dark' : 'light';

document.documentElement.dataset.theme = theme;
document.documentElement.dataset.motion = 'full';

type SeedMessage = {
  id: string;
  at: string;
  role: 'assistant';
  content: string;
  deliverables?: { path: string; name: string; size: number }[];
  contextUsed?: number;
  contextMax?: number;
};

/** One chat, in the shape the store reads, written where the store looks first. */
function seed() {
  const at = new Date().toISOString();
  const message: SeedMessage = { id: 'nono-bubble-message', at, role: 'assistant', content: 'A short answer, so the reply is not long. '.repeat(10) };
  if (state === 'cue') message.deliverables = [
    { path: 'src/app.ts', name: 'app.ts', size: 4821 },
    { path: 'src/lib/nono.ts', name: 'nono.ts', size: 9210 },
    { path: 'README.md', name: 'README.md', size: 1204 },
  ];
  if (state === 'tight') { message.contextUsed = 119000; message.contextMax = 128000; }
  const session = { id: 'nono-bubble', title: 'Nono bubble', createdAt: at, updatedAt: at, messages: [message], workspace: '' };
  const sessions: object[] = [session];
  /* More chats of the person's, each asking for an answer: what the face counts,
     and what the bubble's own cue is about. `one` is the count of 1, `waiting`
     the count of 2, and `many` ten of them, which the face draws as `9+`: two
     glyphs, the widest the badge gets, so the probe can see it clear the eyes.
     The titles only name the chat the cue opens. */
  const COUNTED: Record<string, number> = { one: 1, waiting: 2, many: 10 };
  const TITLES = ['Tides', 'Sand', 'Reef', 'Dune', 'Mesa', 'Cove', 'Fjord', 'Ridge', 'Tarn', 'Bay'];
  for (let index = 0; index < (COUNTED[state] ?? 0); index += 1) {
    const id = `nono-bubble-w${index}`;
    sessions.push({
      id, title: TITLES[index % TITLES.length], createdAt: at, updatedAt: at, workspace: '',
      messages: [{ id: `${id}-1`, at, role: 'assistant', content: '', tools: [{ state: 'proposed' }] }],
    });
  }
  try {
    localStorage.setItem('nostroma.sessions.v1', JSON.stringify(sessions));
    /* Chats that live on the host are not read from the browser; the flag would
       hide the seed and the bubble would have nothing to say. */
    localStorage.removeItem('nostroma.chats.host.v1');
    /* Every tip unseen, so the rotation shows each one once: the check reads the
       pool itself rather than a list of the tips written beside it. */
    localStorage.setItem('nostroma.nono.tips.v1', JSON.stringify({ last: -1, seen: [] }));
  } catch { /* private mode: the page still draws, with no cue and no context tip */ }
}

async function boot() {
  seed();
  const [nono, i18n, store, react] = await Promise.all([
    import('../components/Nono'),
    import('../lib/i18n'),
    import('../lib/store'),
    import('react-dom/client'),
  ]);
  /* The strings of a language arrive in a moment and `tr` answers in English
     until they do. Drawing first measured the English tip on a Spanish page, and
     the same tip again, translated, a click later: the pools of two languages in
     one page. Waiting on the fetch is what makes the measured text deterministic. */
  await i18n.setTranslationLanguage(lang);
  /* The chat is the active one, which is where Nono reads its cues from. */
  store.selectSession('nono-bubble');
  /* A run that failed, with the end of what it printed: the cue that offers to
     look into it and to leave it for later. It lives in memory, so the page
     starts without it on every load. */
  if (state === 'checks') {
    const checks = await import('../lib/check-run');
    checks.publishCheckRun({
      command: 'npm test', ok: false, exitCode: 1, at: Date.now(),
      tail: 'Error: boom\n    at run (src/app.ts:12:5)\n    at main (src/app.ts:30:3)',
    });
  }
  /* The face is painted when React commits, not when `render` returns, so
     readiness is the component's own effect: the probe waits on this attribute
     instead of on a clock, and a page that cannot boot says so instead of
     leaving an opaque timeout. */
  const { useEffect } = await import('react');
  const Ready = () => {
    useEffect(() => { document.documentElement.dataset.ready = 'bubble'; }, []);
    return null;
  };
  react.createRoot(document.getElementById('root')!).render(
    <>
      <Ready />
      <div className="chatcol" style={{ height: '100vh', display: 'flex', flexDirection: 'column' }}>
        {/* The transcript above the composer: where the bubble has to fit. */}
        <div className="main__body chat" style={{ flex: 1, minHeight: 0 }} />
        <div className="chatfoot">
          <nono.Nono />
          {/* A composer of a typical height: the bubble sits above its top edge. */}
          <div className="composer" style={{ height: 96, borderTop: '1px solid var(--ns-line)' }} />
        </div>
      </div>
    </>,
  );
}

void boot().catch((error: unknown) => {
  document.documentElement.dataset.ready = 'error';
  console.error('nono-bubble: could not boot', error);
});
