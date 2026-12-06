import { StrictMode, useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
/* The app's own list, from src/styles/sheets.ts, not a copy: this page has to
   measure the cascade the app really paints, and a sheet added for the app has
   to reach it too. audit-ui fails on a hand-written list here. */
import '../styles/sheets';
import { Nono, type Mood } from '../components/Nono';

/**
 * Nono's ten faces and the checking arc, on one page, for the audits.
 *
 * Nine of them are moods, and they cannot all be asked for through props: being
 * curious comes from typing, a new message or picked words, the happy squint from
 * the pointer being on it, the two the cut top asks from a long answer and a
 * refused step, both of which the component's own listeners decide. The tenth
 * is the offer — the same face with the halo, which appears only while a cue
 * has something to ask for. The eleventh is a shell command running: the same
 * face with `data-check`, so the arc around the pair can be measured on the
 * thing it surrounds.
 *
 * So each tile mounts the real component and then sets the attribute the
 * stylesheet reads (`data-mood`, `data-offer`). That is the paint state, which is
 * what this page is for; `moodFor()` and its order are covered by
 * tests/nono.test.mjs. `Record<Mood, true>` makes the list fail to typecheck the
 * day a mood is added and not drawn here.
 *
 * Opened by scripts/nono-states.mjs at /nono-stage.html?theme=light|dark. It is a
 * development page: `vite build` only takes index.html, so it never ships.
 */
/* The mood and the line that explains it, in the component's own union:
   `Record<Mood, string>` fails to typecheck the day a mood is added and not
   drawn here, which is why the list is a record and not an array. */
const MEANING: Record<Mood, string> = {
  idle: 'nothing asks for the eyes',
  curious: 'typing, a new message, picked words',
  thinking: 'a reply is streaming',
  waiting: 'an approval or a question',
  done: 'the last answer just ended',
  happy: 'the pointer is on it',
  oops: 'the last reply failed',
  sad: 'a long answer came',
  annoyed: 'a step failed or was refused',
};

type Tile = { id: string; mood: Mood; offer?: boolean; check?: boolean; line: string };

/* The offer sits with an idle face on purpose: the halo has to be judged on its
   own, without a mood changing the eyes' height beside it. */
const TILES: Tile[] = [
  ...(Object.entries(MEANING) as [Mood, string][]).map(([mood, line]) => ({ id: mood, mood, line })),
  { id: 'offer', mood: 'idle', offer: true, line: 'a cue has something to ask: the halo, on the rim' },
  { id: 'check', mood: 'thinking', check: true, line: 'a shell command runs: the arc starts with it and fills with its result' },
];

function Tile({ tile }: { tile: Tile }) {
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    const nono = box.current?.querySelector<HTMLElement>('.nono');
    if (!nono) return;
    nono.dataset.mood = tile.mood;
    if (tile.offer) nono.dataset.offer = 'true';
    if (tile.check) {
      nono.dataset.check = '2';
      nono.style.setProperty('--nono-check', '1');
    }
  }, [tile]);
  return <figure ref={box} data-nono-state={tile.id} style={{ width: 200, margin: 0 }}>
    {/* A hairline stands in for the composer's top edge, so the eyes rest on a
        line the way they do in the app instead of floating in the tile. */}
    <div style={{ position: 'relative', height: 40, borderTop: '1px solid var(--ns-line)' }}>
      <Nono />
    </div>
    <figcaption style={{ paddingTop: 14, fontSize: 12, color: 'var(--ns-ink)' }}>
      <strong>{tile.id}</strong>
      <span style={{ display: 'block', color: 'var(--ns-ink-muted)' }}>{tile.line}</span>
    </figcaption>
  </figure>;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <main style={{ maxWidth: 1120, margin: '0 auto', padding: '40px 28px 24px' }}>
      <h1 style={{ margin: '0 0 4px', fontSize: 17, color: 'var(--ns-ink)' }}>Nono · the eleven states</h1>
      <p style={{ margin: '0 0 28px', fontSize: 12, color: 'var(--ns-ink-muted)' }}>
        The real component and the real stylesheet. Each tile sets the paint state; the eyes sit on the tile’s top edge, as they do on the composer’s.
      </p>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 200px)', columnGap: 32, rowGap: 40 }}>
        {TILES.map((tile) => <Tile key={tile.id} tile={tile} />)}
      </div>
    </main>
  </StrictMode>,
);
