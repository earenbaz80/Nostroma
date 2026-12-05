// Settings → App guide and Settings → Profiles (and every other panel): the lines
// the screen shows are read from Settings.tsx, and the English sets from the
// merges in src/lib/i18n.ts, so a panel that changes its text or a new English
// set cannot leave this test green. Each line has to live under one English id,
// and that id has to be translated in the other eight languages.
// A second id for a sentence another catalog carries is how the same text drifts
// under two names (tests/english-catalog-duplicates.test.mjs catches that too,
// but this one names the id each panel uses and the value each language gives).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const LANGUAGES = ['en', 'zh', 'ja', 'de', 'fr', 'es', 'ru', 'pt', 'ko'];
const file = (set, language) => `src/locales/${set === 'en' ? '' : `${set}-`}${language}.json`;
const read = async (path) => JSON.parse(await readFile(path, 'utf8'));

/** The English sets src/lib/i18n.ts merges into its `english` record: every
 *  `../locales/<set>-en.json` import whose name is spread there, so a set that
 *  is added or dropped is read from the file rather than from a list here. */
async function englishSets() {
  const source = await readFile('src/lib/i18n.ts', 'utf8');
  const sf = ts.createSourceFile('i18n.ts', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const paths = new Map();
  for (const statement of sf.statements) {
    if (!ts.isImportDeclaration(statement) || !statement.importClause?.name || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    const match = /^\.\.\/locales\/(?:([\w-]+)-)?en\.json$/.exec(statement.moduleSpecifier.text);
    if (match) paths.set(statement.importClause.name.text, match[1] ?? 'en');
  }
  const sets = [];
  const visit = (node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === 'english' && node.initializer && ts.isObjectLiteralExpression(node.initializer)) {
      for (const property of node.initializer.properties) {
        if (ts.isSpreadAssignment(property) && ts.isIdentifier(property.expression) && paths.has(property.expression.text)) sets.push(paths.get(property.expression.text));
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return sets;
}

/** The lines the panels show: every `tr('…')` literal and every `hint` inside a
 *  panel component (`Settings<Panel>`, not the screen itself), so a panel that
 *  changes its text is read from Settings.tsx rather than from a list here. */
async function settingsLines() {
  const source = await readFile('src/screens/Settings.tsx', 'utf8');
  const sf = ts.createSourceFile('Settings.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const lines = new Set();
  const panels = [];
  const visit = (node) => {
    if (ts.isFunctionDeclaration(node) && node.name && /^Settings[A-Z]/.test(node.name.text) && node.name.text !== 'SettingsScreen') panels.push(node.name.text);
    ts.forEachChild(node, visit);
  };
  visit(sf);
  for (const statement of sf.statements) {
    if (!ts.isFunctionDeclaration(statement) || !statement.name || !panels.includes(statement.name.text) || !statement.body) continue;
    const collect = (node) => {
      if (ts.isCallExpression(node) && node.expression.getText(sf) === 'tr' && node.arguments[0] && ts.isStringLiteralLike(node.arguments[0])) lines.add(node.arguments[0].text.trim());
      if (ts.isPropertyAssignment(node) && node.name.getText(sf) === 'hint' && ts.isStringLiteral(node.initializer)) lines.add(node.initializer.text.trim());
      ts.forEachChild(node, collect);
    };
    collect(statement.body);
  }
  return [...lines].filter((line) => line !== '');
}

test('every line Settings shows has one English id, and that id is translated in the other eight languages', async () => {
  const sets = await englishSets();
  assert.ok(sets.length > 0, 'i18n.ts names the English sets it merges');
  const english = Object.fromEntries(await Promise.all(sets.map(async (set) => [set, await read(file(set, 'en'))])));
  const lines = await settingsLines();
  assert.ok(lines.length > 0, 'Settings.tsx shows more than nothing');
  for (const panel of ['App guide', 'Profiles']) assert.ok(lines.includes(panel), `"${panel}" is one of the lines the screen shows`);
  for (const text of lines) {
    const ids = sets.flatMap((set) => Object.entries(english[set]).filter(([, value]) => value === text).map(([id]) => ({ set, id })));
    assert.equal(ids.length, 1, `"${text}" lives under ${ids.length} ids: ${ids.map(({ set, id }) => `${set}:${id}`).join(', ')}`);
    const [{ set, id }] = ids;
    for (const language of LANGUAGES) {
      const value = (await read(file(set, language)))[id];
      assert.equal(typeof value, 'string', `${language}:${id} ("${text}") has no value`);
      assert.ok(value.trim(), `${language}:${id} ("${text}") is empty`);
      if (language === 'en') assert.equal(value, text, 'the English value is the key');
      else assert.notEqual(value, text, `${language}:${id} ("${text}") is still English`);
    }
  }
});
