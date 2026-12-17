import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';

const root = resolve(import.meta.dirname, '..');
const source = readFileSync(resolve(root, 'src/components/PrivacyNotes.tsx'), 'utf8');
const BLOCKS = [
  { title: 'Stays on this computer', text: "Nostroma sends no usage telemetry. Conversations stay on this computer, in Nostroma's data folder." },
  { title: 'Leaves only if you choose', text: 'When you choose an API model, that conversation and enabled skill instructions are sent to its provider. If you turn on a tunnel, requests to your local server can reach it from outside this computer.' },
  { title: 'Logs and tools', text: 'The UI request log keeps client, timing and token metadata in memory. Native API monitoring can retain request content in memory when enabled. Connected tools access the resources you configure.' },
];

test('Privacy is three short blocks in order, each with a title and one paragraph', () => {
  const blocks = [...source.matchAll(/\{ title: "([^"]+)", text: "([^"]+)" \}/g)].map(m => ({ title: m[1], text: m[2] }));
  assert.deepEqual(blocks, BLOCKS);
  assert.match(source, /BLOCKS\.map\(/);
  assert.match(source, /<section key=\{block\.title\} className="privacy-notes__block">/);
  assert.equal((source.match(/<p>/g) ?? []).length, 1, 'one paragraph for each block');
});

test('every block title and text is translated in all 9 languages', () => {
  const en = JSON.parse(readFileSync(resolve(root, 'src/locales/en.json'), 'utf8'));
  for (const block of BLOCKS) {
    for (const text of [block.title, block.text]) {
      const id = Object.keys(en).find(k => en[k] === text);
      assert.ok(id, `the English catalog has: ${text}`);
      for (const lang of ['zh', 'ja', 'de', 'es', 'ru', 'pt', 'ko', 'fr']) {
        const cat = JSON.parse(readFileSync(resolve(root, `src/locales/${lang}.json`), 'utf8'));
        assert.ok(cat[id]?.trim(), `${lang} translates ${id}`);
        assert.notEqual(cat[id], text, `${lang} keeps ${id} in English`);
      }
    }
  }
});

test('About has two blocks: identity with the app update, and Privacy apart with the engine line inside it', () => {
  const settings = readFileSync(resolve(root, 'src/screens/Settings.tsx'), 'utf8');
  const store = readFileSync(resolve(root, 'src/lib/store.ts'), 'utf8');
  const css = readFileSync(resolve(root, 'src/styles/app.css'), 'utf8');
  assert.match(store, /name: 'About', icon: 'info', sections: \['About', 'Privacy'\]/, 'About shows only the identity and privacy blocks');
  const aboutStart = settings.indexOf("section === 'About'");
  const storageStart = settings.indexOf("section === 'Storage'");
  assert.ok(aboutStart > 0 && storageStart > aboutStart);
  const about = settings.slice(aboutStart, storageStart);
  assert.match(about, /<Brand variant="lockup" height=\{28\}\/>/);
  assert.match(about, /Created by \{0\} on \{1\}/);
  assert.match(about, /<SettingsUpdates \/>/);
  assert.doesNotMatch(about, /settings-privacy-engine|Engine updates are in Settings > Engine\./, 'the engine line is not in the identity block');
  assert.equal((settings.match(/<SettingsUpdates \/>/g) ?? []).length, 1, 'the app update lives inside the identity block');
  assert.doesNotMatch(settings, /section === 'Update'/);
  const privacyStart = settings.indexOf("section === 'Privacy'");
  const fieldsStart = settings.indexOf('groupedFields(section)', privacyStart);
  assert.ok(privacyStart > 0 && fieldsStart > privacyStart);
  const privacy = settings.slice(privacyStart, fieldsStart);
  assert.match(privacy, /<PrivacyNotes \/>/, 'privacy stays in its own block');
  assert.match(privacy, /settings-privacy-engine/, 'the engine line lives in the Privacy block');
  assert.match(privacy, /Engine updates are in Settings > Engine\./);
  assert.equal((settings.match(/settings-privacy-engine/g) ?? []).length, 1, 'the engine line appears once');
  assert.doesNotMatch(settings, /settings-about-engine/);
  assert.match(css, /\.settings-privacy-engine \{[^}]*margin: 14px 4px 8px[^}]*border-top: 1px solid var\(--ns-line-soft\)/, 'the engine line is styled as the Privacy footer');
  const en = JSON.parse(readFileSync(resolve(root, 'src/locales/en.json'), 'utf8'));
  assert.equal(en.s9903, 'Engine updates are in Settings > Engine.');
  for (const lang of ['zh', 'ja', 'de', 'fr', 'es', 'ru', 'pt', 'ko']) {
    const cat = JSON.parse(readFileSync(resolve(root, `src/locales/${lang}.json`), 'utf8'));
    assert.ok(cat.s9903?.trim(), `${lang} has the engine pointer`);
    assert.notEqual(cat.s9903, en.s9903, `${lang} translates the engine pointer`);
  }
});
