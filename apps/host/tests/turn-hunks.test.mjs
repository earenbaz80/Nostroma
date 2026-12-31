/** Line diff and hunks: keep half of a turn's change, byte for byte, with its line endings and BOM. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { HUNK_CONTEXT, HUNK_SEPARATION, applyAccepted, diffFile, diffLines, formatText, hunksFromOps, isBinary, parseText } from '../server/turn-hunks.mjs';

const lines = count => Array.from({ length: count }, (_, index) => `line ${index + 1}`);

test('two changes far apart are two hunks with context, and keeping one gives exactly the base plus that change', () => {
    const base = lines(24).join('\n') + '\n';
    const edited = lines(24);
    edited[1] = 'changed near the top';
    edited[20] = 'changed near the bottom';
    const after = edited.join('\n') + '\n';
    const { status, hunks } = diffFile({ before: base, after });
    assert.equal(status, 'changed');
    assert.equal(hunks.length, 2, 'the 18 unchanged lines between the changes make two hunks');
    assert.equal(hunks[0].id, 'h1');
    assert.equal(hunks[1].id, 'h2');
    assert.equal(hunks[0].oldStart, 0, '3 lines of context before line 2 reach line 1');
    assert.equal(hunks[0].lines[0].kind, 'ctx');
    assert.equal(hunks[0].lines[0].oldLine, 1);
    assert.equal(hunks[0].lines[1].kind, 'del');
    assert.equal(hunks[0].lines[1].text, 'line 2');
    assert.equal(hunks[0].lines[2].kind, 'add');
    assert.equal(hunks[0].lines[2].text, 'changed near the top');
    assert.equal(hunks[0].lines[2].oldLine, null);
    assert.equal(hunks[0].lines[2].newLine, 2);

    const keptFirst = applyAccepted(base, hunks, ['h1']);
    const expectedFirst = [...lines(24)];
    expectedFirst[1] = 'changed near the top';
    assert.equal(keptFirst, expectedFirst.join('\n') + '\n', 'only the first change stayed');

    const keptSecond = applyAccepted(base, hunks, ['h2']);
    const expectedSecond = [...lines(24)];
    expectedSecond[20] = 'changed near the bottom';
    assert.equal(keptSecond, expectedSecond.join('\n') + '\n', 'only the second change stayed');

    assert.equal(applyAccepted(base, hunks, ['h1', 'h2']), after, 'keeping all hunks gives the current file');
    assert.equal(applyAccepted(base, hunks, []), base, 'keeping none gives the earlier file');
});

test('changes separated by exactly the hunk separation are two hunks; fewer unchanged lines merge them', () => {
    const base = lines(20).join('\n') + '\n';
    const separate = lines(20);
    separate[1] = 'first';
    separate[1 + 1 + HUNK_SEPARATION] = 'second'; // 6 unchanged lines between the two edits
    const two = diffFile({ before: base, after: separate.join('\n') + '\n' }).hunks;
    assert.equal(two.length, 2, '6 unchanged lines keep the hunks apart');
    const firstEnd = two[0].oldStart + two[0].oldCount;
    assert.equal(firstEnd, two[1].oldStart, 'the two hunks are adjacent and do not overlap');

    const near = lines(20);
    near[1] = 'first';
    near[1 + 1 + HUNK_SEPARATION - 1] = 'second';
    const one = diffFile({ before: base, after: near.join('\n') + '\n' }).hunks;
    assert.equal(one.length, 1, '5 unchanged lines put both changes in one hunk');
    assert.equal(HUNK_CONTEXT, 3);
});

test('CRLF, a BOM and a missing final newline stay exactly as they were', () => {
    const base = '\uFEFF' + ['one', ...lines(14), 'last'].join('\r\n') + '\r\n';
    const afterLines = ['one', ...lines(14), 'last'];
    afterLines[1] = 'middle changed';
    afterLines[12] = 'other changed';
    const after = '\uFEFF' + afterLines.join('\r\n') + '\r\n';
    const { hunks } = diffFile({ before: base, after });
    assert.equal(hunks.length, 2);
    const kept = applyAccepted(base, hunks, ['h2']);
    const expected = ['one', ...lines(14), 'last'];
    expected[12] = 'other changed';
    assert.equal(kept, '\uFEFF' + expected.join('\r\n') + '\r\n');
    assert.deepEqual(Buffer.from(kept, 'utf8'), Buffer.from('\uFEFF' + expected.join('\r\n') + '\r\n', 'utf8'), 'byte for byte');

    const noFinalBase = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'].join('\n');
    const noFinalAfter = noFinalBase.replace('j', 'J');
    const noFinalHunks = diffFile({ before: noFinalBase, after: noFinalAfter }).hunks;
    assert.equal(applyAccepted(noFinalBase, noFinalHunks, ['h1']), noFinalAfter, 'no final newline is added by mistake');
    assert.equal(applyAccepted(noFinalBase, noFinalHunks, []), noFinalBase);
});

test('a new file has add lines only; keeping all gives the file and keeping none gives the empty text', () => {
    const after = ['alpha', 'beta', 'gamma'].join('\n') + '\n';
    const { status, hunks, format } = diffFile({ before: '', after, beforeExisted: false, afterExisted: true });
    assert.equal(status, 'added');
    assert.equal(hunks.length, 1);
    assert.ok(hunks[0].lines.every(line => line.kind === 'add'));
    assert.equal(hunks[0].oldStart, 0);
    assert.equal(hunks[0].oldCount, 0);
    const kept = applyAccepted('', hunks, ['h1'], format);
    assert.equal(kept, after, 'keeping the hunk reproduces the new file exactly');
    assert.equal(applyAccepted('', hunks, [], format), '', 'rejecting it leaves nothing to write');
});

test('a removed file has del lines only; rejecting the hunk brings back the earlier bytes', () => {
    const before = '\uFEFF' + ['keep me', 'and me'].join('\r\n') + '\r\n';
    const { status, hunks, format } = diffFile({ before, after: '', beforeExisted: true, afterExisted: false });
    assert.equal(status, 'removed');
    assert.equal(hunks.length, 1);
    assert.ok(hunks[0].lines.every(line => line.kind === 'del'));
    assert.equal(applyAccepted(before, hunks, ['h1'], format), '', 'keeping the removal leaves the file absent');
    assert.equal(applyAccepted(before, hunks, [], format), before, 'rejecting it restores the earlier bytes');
});

test('a new file with two separated blocks can be kept in half', () => {
    const beforeLines = lines(8);
    const afterLines = lines(20);
    afterLines[1] = 'new near the top';
    afterLines[16] = 'new near the bottom';
    const after = afterLines.join('\n') + '\n';
    const before = beforeLines.join('\n') + '\n';
    const { hunks } = diffFile({ before, after });
    const kept = applyAccepted(before, hunks, [hunks[0].id]);
    const expected = [...beforeLines];
    expected[1] = 'new near the top';
    assert.equal(kept, expected.join('\n') + '\n', 'the untouched lines came from the earlier file');
});

test('identical texts have no hunks, and line parsing keeps blank lines and the format', () => {
    assert.equal(diffFile({ before: 'a\nb\n', after: 'a\nb\n' }).hunks.length, 0);
    assert.deepEqual(parseText(''), { bom: false, eol: '\n', lines: [], finalNewline: false });
    assert.deepEqual(parseText('\n'), { bom: false, eol: '\n', lines: [''], finalNewline: true });
    assert.deepEqual(parseText('a\n\n'), { bom: false, eol: '\n', lines: ['a', ''], finalNewline: true });
    assert.equal(formatText({ lines: [], finalNewline: true }), '');
    assert.equal(formatText(parseText('\uFEFFx\r\n')), '\uFEFFx\r\n');
    assert.equal(isBinary(Buffer.from([65, 0, 66])), true);
    assert.equal(isBinary(Buffer.from('plain text')), false);
});

test('the line diff is deterministic and matches the expected operations', () => {
    const ops = diffLines(['a', 'b', 'c'], ['a', 'x', 'c']);
    assert.deepEqual(ops.map(op => op.type), ['eq', 'del', 'ins', 'eq']);
    const hunks = hunksFromOps(ops, ['a', 'b', 'c'], ['a', 'x', 'c']);
    assert.equal(hunks.length, 1);
    assert.equal(hunks[0].oldCount, 3, 'the hunk covers the whole small file');
    assert.deepEqual(hunks[0].lines.map(line => line.kind), ['ctx', 'del', 'add', 'ctx']);
});
