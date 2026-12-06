// Settings → Tools: every line the tool settings show is read from
// SettingsTools.tsx itself, so the list cannot fall out of date when the panel
// changes its text. Each line has to live under one English key (the key is the
// English text), and that key has to have a value in the other eight languages.
// tests/locale-gaps.test.mjs names a missing key too; this one names the id and
// the language that lost it, so a half-translated panel cannot pass.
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

/** The words tr() receives: a literal, a conditional, or one side of `||`/`??`. */
function wordsOf(node, sf) {
  while (node && (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || (ts.isSatisfiesExpression?.(node) ?? false))) node = node.expression;
  if (!node) return [];
  if (ts.isStringLiteralLike(node)) return [node.text.trim()];
  if (ts.isConditionalExpression(node)) return [...wordsOf(node.whenTrue, sf), ...wordsOf(node.whenFalse, sf)];
  if (ts.isBinaryExpression(node) && ['||', '??'].includes(node.operatorToken.getText(sf))) return [...wordsOf(node.left, sf), ...wordsOf(node.right, sf)];
  return [];
}

/** The lines the panel shows: every tr('…') and every row's `hint`. */
async function lines() {
  const source = await readFile('src/components/SettingsTools.tsx', 'utf8');
  const sf = ts.createSourceFile('SettingsTools.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found = new Set();
  const visit = (node) => {
    if (ts.isCallExpression(node) && node.expression.getText(sf) === 'tr' && node.arguments[0]) for (const text of wordsOf(node.arguments[0], sf)) found.add(text);
    if (ts.isPropertyAssignment(node) && node.name.getText(sf) === 'hint' && ts.isStringLiteral(node.initializer)) found.add(node.initializer.text.trim());
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return [...found].filter((line) => line !== '');
}

test('every line of the tool settings has one English key, and it is translated in the nine languages', async () => {
  const sets = await englishSets();
  assert.ok(sets.length > 0, 'i18n.ts names the English sets it merges');
  const english = Object.fromEntries(await Promise.all(sets.map(async (set) => [set, await read(file(set, 'en'))])));
  const shown = await lines();
  assert.ok(shown.length > 0, 'SettingsTools.tsx shows more than nothing');
  for (const text of shown) {
    /* One key, or more where two catalogues carry the same sentence on purpose
       (`Only in {0}` lives in the base set and in the chat set): every key that
       carries it has to have a value in the other eight languages too. */
    const ids = sets.flatMap((set) => Object.entries(english[set]).filter(([, value]) => value.trim() === text).map(([id]) => ({ set, id })));
    assert.ok(ids.length > 0, `"${text}" has no English key`);
    for (const { set, id } of ids) {
      let translated = 0;
      for (const language of LANGUAGES.filter((language) => language !== 'en')) {
        /* A set ships the languages it ships (`chat` has en and es): every file
           that exists has to carry the line, and at least one has to. */
        let catalog;
        try { catalog = await read(file(set, language)); } catch { continue; }
        assert.ok(catalog[id]?.trim(), `${language}:${id} ("${text}") has no value`);
        translated += 1;
      }
      assert.ok(translated > 0, `${set}:${id} ("${text}") is still English only`);
    }
  }
});
