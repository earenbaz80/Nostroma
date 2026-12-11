// The Appearance panel opens the Nono settings: the catalogue of expressions and the two switches sit on one
// row, and every line of that row is translated in the nine languages.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = name => readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const LANGUAGES = ['en', 'zh', 'ja', 'de', 'es', 'fr', 'ru', 'pt', 'ko'];

test('Appearance reaches the Nono settings dialog', () => {
  const page = src('screens/Settings.tsx');
  assert.match(page, /import \{ NonoSettingsDialog \} from '\.\.\/components\/NonoSettings';/, 'the dialog is imported');
  assert.match(page, /const \[nonoSettingsOpen, setNonoSettingsOpen\] = useState\(false\);/, 'and remembered open or closed');
  assert.match(page, /\{ section: 'Reading & focus', label: 'Nono settings', hint: 'Show or quiet Nono, and see every expression it can make\.', aliases: 'nono expressions faces configure customize settings', control: <Btn size="sm" onClick=\{\(\) => setNonoSettingsOpen\(true\)\}>\{tr\("Configure Nono"\)\}<\/Btn> \}/, 'the row holds the button');
  assert.match(page, /'Nono settings': 'Motion & materials',/, 'and sits under Motion & materials');
  assert.match(page, /<NonoSettingsDialog open=\{nonoSettingsOpen\} onClose=\{\(\) => setNonoSettingsOpen\(false\)\}\/>/, 'the dialog is on the screen');
});

test('every line of the Nono settings row is translated in the nine languages', () => {
  const english = JSON.parse(src('locales/en.json'));
  const idOf = text => {
    const ids = Object.entries(english).filter(([, value]) => value === text).map(([id]) => id);
    assert.equal(ids.length, 1, `${text} has one key`);
    return ids[0];
  };
  for (const [text, why] of [
    ['Nono settings', 'the label'],
    ['Show or quiet Nono, and see every expression it can make.', 'the hint'],
    ['Configure Nono', 'the button'],
    ['Motion & materials', 'the group'],
  ]) {
    const id = idOf(text);
    for (const language of LANGUAGES) {
      const catalog = JSON.parse(src(`locales/${language}.json`));
      assert.ok(catalog[id] && catalog[id] !== '', `${why} is translated in ${language}`);
    }
  }
});

test('the Show Nono switch says it can be right-clicked away and brought back from the header', () => {
  const page = src('screens/Settings.tsx');
  const row = /label: 'Show Nono', hint: '([^']*)'/.exec(page);
  assert.ok(row, 'the row has its hint');
  assert.match(row[1], /right-click/, 'the right-click is named');
  assert.match(row[1], /button in the chat header/, 'and the way back');
  const english = JSON.parse(src('locales/en.json'));
  const ids = Object.entries(english).filter(([, value]) => value === row[1]).map(([id]) => id);
  assert.equal(ids.length, 1, 'the hint has one key');
  for (const language of LANGUAGES) {
    const catalog = JSON.parse(src(`locales/${language}.json`));
    assert.ok(catalog[ids[0]] && catalog[ids[0]] !== '', `the hint is translated in ${language}`);
  }
});

test('the profile row is edited with a pencil, not the Settings gear again', () => {
  /* The Settings row above it already has the gear: a second one on the profile
     row said the same thing twice. The row edits the profile, so it takes the
     pencil. */
  const sidebar = src('app/Sidebar.tsx');
  const profile = sidebar.slice(sidebar.indexOf('function ProfileLink'));
  assert.doesNotMatch(profile, /settings-cog/, 'the gear is gone from the profile row');
  assert.match(profile, /<Icon name="pencil" size=\{14\} className="navitem__meta"\/>/, 'the pencil takes its place');
});

test('every label and hint of the catalogue has a key, in the nine languages', () => {
  /* The labels of the expressions used to be plain English words with no key
     (Curious, Happy, Oops, Sad, Annoyed), so the nine catalogues showed them
     untranslated. Every label and every hint the dialog draws has to resolve,
     and the hint says when a face comes, never what it does: with less motion
     the change is a single frame, so a promise of movement would be false. */
  const dialog = src('components/NonoSettings.tsx');
  const pairs = [...dialog.matchAll(/label: '([^']*)', hint: '([^']*)'/g)];
  const offer = /const OFFER = \{ label: '([^']*)', hint: '([^']*)' \}/.exec(dialog);
  if (offer) pairs.push(offer);
  assert.ok(pairs.length >= 13, `the dialog draws ${pairs.length} labelled tiles`);
  const english = JSON.parse(src('locales/en.json'));
  for (const [, label, hint] of pairs) {
    for (const [text, why] of [[label, `the label ${label}`], [hint, `the hint of ${label}`]]) {
      const ids = Object.entries(english).filter(([, value]) => value === text).map(([id]) => id);
      assert.equal(ids.length, 1, `${why} has one key`);
      for (const language of LANGUAGES) {
        const catalog = JSON.parse(src(`locales/${language}.json`));
        assert.ok(catalog[ids[0]] && catalog[ids[0]] !== '', `${why} is translated in ${language}`);
      }
    }
    assert.doesNotMatch(hint, /\bmov(e|es|ing)\b/, `the hint of ${label} promises movement`);
  }
});

test('the offer hint names the bulb beside the halo, in the nine languages', () => {
  /* The tile draws two things: the halo around the pair and the bulb in the
     corner. The hint named only the halo, so the little bulb had no word. */
  const dialog = src('components/NonoSettings.tsx');
  const offer = /const OFFER = \{ label: '([^']*)', hint: '([^']*)' \}/.exec(dialog);
  assert.ok(offer, 'the offer tile has its words');
  assert.match(offer[2], /\bhalo\b.*\bbulb\b/, 'the hint names the halo and the bulb beside it');
  const english = JSON.parse(src('locales/en.json'));
  const ids = Object.entries(english).filter(([, value]) => value === offer[2]).map(([id]) => id);
  assert.equal(ids.length, 1, 'the hint has one key');
  for (const language of LANGUAGES) {
    const catalog = JSON.parse(src(`locales/${language}.json`));
    assert.ok(catalog[ids[0]] && catalog[ids[0]] !== '', `the hint is translated in ${language}`);
  }
});

test('every moment Nono makes is in the catalogue and in the nine languages', () => {
  const english = JSON.parse(src('locales/en.json'));
  const idOf = text => {
    const ids = Object.entries(english).filter(([, value]) => value === text).map(([id]) => id);
    assert.equal(ids.length, 1, `${text} has one key`);
    return ids[0];
  };
  for (const [text, why] of [
    ['The moments', 'the group'],
    ['Nono also blinks, sleeps, winks, reads, writes and checks on its own. These it makes, whatever the chat is doing.', 'the hint'],
    ['Blink', 'the blink'],
    ['The lids close once every few seconds while nothing else is happening.', 'when it blinks'],
    ['Sleep', 'the sleep'],
    ["Nothing has happened for a while: the lids rest, the blink slows, and the z's drift up.", 'when it sleeps'],
    ['Wink', 'the wink'],
    ['A click on Nono, or a copy: one eye closes for a moment.', 'when it winks'],
    ['Read', 'the read'],
    ['A file opens in the project: the pair reads down its first lines once.', 'when it reads'],
    ['Writing', 'the writing'],
    ['A step writes a file: the pair narrows and one eye ticks twice.', 'when it writes'],
    ['Checking', 'the check'],
    ['A shell command runs: the arc around the pair starts with it and fills when the result is in.', 'when it checks'],
    ['Search', 'the search'],
    ['A search runs: the pair sweeps across once, left to right.', 'when it searches'],
    ['Helper', 'the helper'],
    ['A helper starts working: the pair nods twice.', 'when a helper starts'],
  ]) {
    const id = idOf(text);
    for (const language of LANGUAGES) {
      const catalog = JSON.parse(src(`locales/${language}.json`));
      assert.ok(catalog[id] && catalog[id] !== '', `${why} is translated in ${language}`);
    }
  }
  const dialog = src('components/NonoSettings.tsx');
  assert.match(dialog, /moment === 'blink'/, 'the catalogue draws the blink');
  assert.match(dialog, /moment === 'asleep'/, 'and the sleep');
  assert.match(dialog, /moment === 'wink'/, 'and the wink');
  assert.match(dialog, /moment === 'read'/, 'and the read');
  assert.match(dialog, /moment === 'write'/, 'and the writing');
  assert.match(dialog, /moment === 'check'/, 'and the checking arc');
  assert.match(dialog, /moment === 'scan'/, 'and the search sweep');
  assert.match(dialog, /moment === 'helper'/, 'and the helper nod');
});

test('the Nono settings can put the face back at the chat\'s edge', () => {
  const dialog = src('components/NonoSettings.tsx');
  assert.match(dialog, /import \{ allTips, markFor, resetNono, resetNonoPlace, type Mood \} from '\.\/Nono';/, 'the dialogue takes the corner\'s reset');
  assert.match(dialog, /<Btn size="sm" onClick=\{resetNonoPlace\}>\{tr\('Put Nono back'\)\}<\/Btn>/, 'and draws the button');
  const english = JSON.parse(src('locales/en.json'));
  for (const [text, why] of [
    ['Put Nono back', 'the button'],
    ['Sends Nono back to the edge of the chat when it has been dragged somewhere else.', 'the hint'],
  ]) {
    const ids = Object.entries(english).filter(([, value]) => value === text).map(([id]) => id);
    assert.equal(ids.length, 1, `${why} has one key`);
    for (const language of LANGUAGES) {
      const catalog = JSON.parse(src(`locales/${language}.json`));
      assert.ok(catalog[ids[0]] && catalog[ids[0]] !== '', `${why} is translated in ${language}`);
    }
  }
});

test('the two faces with something beside them draw the corner\'s own mark', () => {
  /* The catalogue is a catalogue of faces, and only two of them have something
     beside the face: the offer's bulb and the waiting face's question. They come
     from the corner's own rule (markFor in Nono.tsx) rather than a second list
     written here, so the two cannot drift apart, and the thirteen other tiles
     draw nothing — a reader scanning the grid is not told that every face has a
     bubble. scripts/nono-gallery.mjs measures the two in the browser. */
  const dialog = src('components/NonoSettings.tsx');
  assert.match(dialog, /import \{ allTips, markFor, resetNono, resetNonoPlace, type Mood \} from '\.\/Nono';/, 'the dialogue takes the corner\'s rule');
  assert.match(dialog, /mark=\{markFor\(\{ waiting: mood === 'waiting', open: false, offer: false \}\)\}/, 'the face that waits is the one that asks');
  assert.match(dialog, /<NonoPreview mood="idle" offer mark=\{markFor\(\{ waiting: false, open: false, offer: true \}\)\}\/>/, 'and the offer is the one with words');
  assert.equal([...dialog.matchAll(/\bmark=\{markFor\(/g)].length, 2, 'only those two carry a mark');
  assert.match(dialog, /data-mark=\{mark \?\? undefined\}/, 'the face carries the mark the dialogue gives it');
  assert.match(dialog, /<span className="nono__mark" aria-hidden="true" \/>/, 'and the stylesheet has the shape to draw');
});

test('the settings list every tip with the switch that hides it', () => {
  const dialog = src('components/NonoSettings.tsx');
  assert.match(dialog, /\{allTips\(\)\.map\(\(tip\) => \{/, 'the list is every rotation, not a copy');
  assert.match(dialog, /prefs\.muted\.includes\(tip\.key\)/, 'each row reads its own mute by the English key');
  assert.match(dialog, /setNonoPrefs\(\{ muted: muted \? prefs\.muted\.filter[^}]*: \[\.\.\.prefs\.muted, tip\.key\] \}\)/, 'and writes only that tip');
  assert.match(dialog, /tr\(muted \? 'Show this tip' : 'Hide this tip'\)/, 'the button says which way it goes');
  assert.match(dialog, /A tip you hide is never shown again\./, 'and the list says what hiding means');
});

test('the settings can silence Nono for an hour, and bring it back', () => {
  const dialog = src('components/NonoSettings.tsx');
  assert.match(dialog, /silentUntil: Date\.now\(\) \+ 60 \* 60 \* 1000/, 'the hour is set from now');
  assert.match(dialog, /setNonoPrefs\(\{ silentUntil: 0 \}\)/, 'and cleared by the way back');
  assert.match(dialog, /Nono is silent until \{0\}\./, 'the row says until when');
});

test('a tip that writes a command never empties a message already typed', () => {
  const chat = src('screens/Chat.tsx');
  assert.match(chat, /if \(draft\.trim\(\)\) \{\n\s+pushToast\('info', tr\('Your message is still in the box'\)/, 'the box is kept and the tip says so');
  assert.match(chat, /nostroma:nono-send/, 'Send it goes through the composer');
  assert.match(chat, /\$\{draft\.trimEnd\(\)\}\\n\\n\$\{detail\}/, 'a prose offer is added under what is typed');
});

test('every line about tips and silence is translated in the nine languages', () => {
  const english = JSON.parse(src('locales/en.json'));
  for (const [text, why] of [
    ['Every tip', 'the list heading'],
    ['A tip you hide is never shown again.', 'the list hint'],
    ['Hide this tip', 'the hide button'],
    ['Show this tip', 'the show button'],
    ['Silence for an hour', 'the silence control'],
    ['Resume Nono', 'the way back'],
    ['Nono is silent until {0}.', 'the silence state'],
    ['Send it', 'the send button'],
    ['Your message is still in the box', 'the kept draft'],
    ['Corner', 'the corner label'],
    ['Bottom', 'the bottom corner'],
    ['Top', 'the top corner'],
    ['Put Nono at the top corner of the chat instead of the bottom.', 'the corner hint'],
    ['A model’s context is shared by the chats that use it.', 'a screen tip'],
  ]) {
    const ids = Object.entries(english).filter(([, value]) => value === text).map(([id]) => id);
    assert.equal(ids.length, 1, `${why} has one key`);
    for (const language of LANGUAGES) {
      const catalog = JSON.parse(src(`locales/${language}.json`));
      assert.ok(catalog[ids[0]] && catalog[ids[0]] !== '', `${why} is translated in ${language}`);
    }
  }
});
