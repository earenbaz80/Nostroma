// Settings → App guide: every language carries the same sections and rows as
// the English source, and its own words. A row that loses its translation fell
// back to English without a word, and this test is what says so.
import assert from 'node:assert/strict';
import test from 'node:test';
import { resolve } from 'node:path';
import { build } from 'esbuild';

const root = resolve(import.meta.dirname, '..');

/* The guide imports the UI kit, which reaches for the window when it loads. This
   file reads data, not the screen, so the kit is replaced by placeholders. */
const stubUi = {
  name: 'stub-ui',
  setup(b) {
    b.onResolve({ filter: /^\.\/ui$/ }, () => ({ path: './ui', namespace: 'test-stub' }));
    b.onLoad({ filter: /.*/, namespace: 'test-stub' }, () => ({ contents: 'export const Icon = null;\nexport const Btn = null;', loader: 'js' }));
  },
};

const bundle = await build({
  stdin: {
    contents: [
      'import { GUIDE } from "./src/components/AppGuide.tsx";',
      'import { GUIDE_TRANSLATIONS } from "./src/components/AppGuide.i18n.ts";',
      'import { LANGUAGES } from "./src/lib/i18n.ts";',
      'export { GUIDE, GUIDE_TRANSLATIONS, LANGUAGES };',
    ].join('\n'),
    resolveDir: root,
    loader: 'ts',
  },
  bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic', plugins: [stubUi],
});
const module = { exports: {} };
new Function('module', 'exports', 'require', bundle.outputFiles[0].text)(module, module.exports, () => ({}));
const { GUIDE, GUIDE_TRANSLATIONS, LANGUAGES } = module.exports;

const languages = LANGUAGES.map(language => language.value).filter(language => language !== 'en');
const englishSections = GUIDE.map(section => section.id).sort();

/* A section's title can be a word the language keeps: "Chat" is German and Spanish
   too, and "Workbench", "Skills" and "Monitor" are read as they are. An intro is a
   sentence, so it is always translated. */
const SHARED_TITLE = new Set(['chat', 'workbench', 'skills', 'monitor']);

test('every language has a file', () => {
  assert.deepEqual(Object.keys(GUIDE_TRANSLATIONS).sort(), [...languages].sort(), 'one guide per language');
});

test('every language carries every section and row of the English guide', () => {
  for (const language of languages) {
    const guide = GUIDE_TRANSLATIONS[language];
    assert.deepEqual(Object.keys(guide).sort(), englishSections, `${language}: the sections`);
    for (const section of GUIDE) {
      const translated = guide[section.id];
      assert.ok(translated.title.trim(), `${language} · ${section.id}: an empty title`);
      if (section.intro) assert.ok(translated.intro.trim(), `${language} · ${section.id}: an empty intro`);
      assert.deepEqual(Object.keys(translated.items).sort(), section.items.map(item => item.name).sort(), `${language} · ${section.id}: the rows`);
      for (const item of section.items) {
        const row = translated.items[item.name];
        assert.ok(row.name.trim() && row.text.trim(), `${language} · ${section.id} · ${item.name}: an empty row`);
      }
    }
  }
});

test('no section title or intro stays in English', () => {
  for (const language of languages) {
    const guide = GUIDE_TRANSLATIONS[language];
    for (const section of GUIDE) {
      const translated = guide[section.id];
      if (!SHARED_TITLE.has(section.id))
        assert.notEqual(translated.title, section.title, `${language} · ${section.id}: the title is still in English`);
      if (section.intro)
        assert.notEqual(translated.intro, section.intro, `${language} · ${section.id}: the intro is still in English`);
    }
  }
});

/* A name can stay the same on purpose ("GitHub", "Terminal", "Skills" in German);
   the sentence under it is the one that says whether a person can read it. */
test('no row keeps the English text', () => {
  for (const language of languages) {
    const guide = GUIDE_TRANSLATIONS[language];
    for (const section of GUIDE) {
      for (const item of section.items) {
        const row = guide[section.id].items[item.name];
        assert.notEqual(row.text, item.text, `${language} · ${section.id} · ${item.name}: still in English`);
        assert.notEqual(row.text.trim(), '', `${language} · ${section.id} · ${item.name}: empty text`);
      }
    }
  }
});
