// The first-run engine card, when this PC has no engine: besides the download and "I already have the file…", it says how to
// bring a prepared offline bundle (the engine package and a model's files in one folder). Words only: the block starts nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = name => readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const catalog = language => JSON.parse(readFileSync(new URL(`../src/locales/fix-${language}.json`, import.meta.url), 'utf8'));
const KEYS = ['fxof1', 'fxof2', 'fxof3', 'fxof4', 'fxof5', 'fxof6', 'fxof7'];

test('the engine card offers the offline bundle while no engine is installed', () => {
    const card = src('components/EngineFirstRun.tsx');
    assert.match(card, /data-onboard="offline-bundle"/);
    assert.match(card, /\{offline\}/, 'the block is rendered');
    assert.match(card, /const ready = finished \|\| info\?\.status === 'installed';/);
    assert.match(card, /const offline = info && !ready && !running \?/, 'it is not shown with an engine in place or during a download');
    for (const text of ['verify_bundle.py', 'engine/<package>', '%LOCALAPPDATA%', 'Nostroma\\\\components\\\\engine', '~/.local/share/nostroma/components/engine', 'model/<name>', 'Use a local GGUF…', 'docs/OFFLINE.md'])
        assert.ok(card.includes(text), `the card names ${text}`);
    // A computer with no Python cannot run the folder check, and the card says the engine is still checked at each start.
    assert.ok(card.includes('checks every file of the engine package when it starts'), 'the card says the start checks the package');
});

test('the offline block only reads: it starts no download, job or request', () => {
    const card = src('components/EngineFirstRun.tsx');
    const start = card.indexOf('data-onboard="offline-bundle"');
    const block = card.slice(start, card.indexOf('</details>', start));
    assert.ok(start > 0 && block.length > 200, 'the block is where the test reads it');
    assert.doesNotMatch(block, /onClick|onSubmit|fetch\(|api\.(get|post)|<input/);
    assert.equal((block.match(/<button/g) ?? []).length, 0, 'no new button: the download and the file picker stay the two ways forward');
});

test('the offline sentences exist in every language, translated', () => {
    const english = catalog('en');
    for (const language of ['en', 'zh', 'ja', 'de', 'es', 'ru', 'pt', 'ko', 'fr']) {
        const file = catalog(language);
        for (const key of KEYS) {
            const text = file[key];
            assert.equal(typeof text, 'string', `${language}:${key}`);
            assert.ok(text.trim(), `${language}:${key} is empty`);
            assert.deepEqual(text.match(/\{\d+\}/g) ?? [], english[key].match(/\{\d+\}/g) ?? [], `${language}:${key} keeps its slots`);
            if (language === 'en') assert.equal(text, english[key]);
            else assert.notEqual(text, english[key], `${language}:${key} is still English`);
        }
    }
});
