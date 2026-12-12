/** The restore-point routes over HTTP: turn grouping, retention, and undoing a whole turn. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { UNDO_MAX_BYTES, UNDO_TOTAL_MAX_BYTES } from '../server/checkpoints.mjs';

const CHAT = 'chat-http';
const SESSION = 'sess-http';
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function freePort() {
    const server = createServer();
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    await new Promise(resolve => server.close(resolve));
    return port;
}

/** A chat file, a session mapping and the points a test needs, all before the host reads them. */
function seed(home, { messages, points, prunedAt = null }) {
    const data = join(home, 'data');
    const chats = join(data, 'chats');
    const checkpoints = join(data, 'checkpoints');
    mkdirSync(chats, { recursive: true });
    mkdirSync(join(data, 'agent'), { recursive: true });
    mkdirSync(join(home, 'work'), { recursive: true });
    writeFileSync(join(chats, `${CHAT}.json`), JSON.stringify({
        v: 1,
        rev: 1,
        savedAt: '2026-12-11T12:00:00.000Z',
        session: {
            id: CHAT,
            title: 'HTTP restore points',
            createdAt: '2026-12-11T09:00:00.000Z',
            updatedAt: '2026-12-11T12:00:00.000Z',
            messages,
        },
    }));
    writeFileSync(join(data, 'agent', 'sessions.json'), JSON.stringify({ [CHAT]: { sessionId: SESSION } }));
    for (const point of points) {
        const folder = join(checkpoints, SESSION, point.id);
        mkdirSync(folder, { recursive: true });
        for (const file of point.files) {
            if (file.blob !== undefined) writeFileSync(join(folder, file.stored), file.blob);
        }
        writeFileSync(join(folder, 'meta.json'), JSON.stringify({
            at: point.at,
            sessionId: SESSION,
            files: point.files.map(({ blob, ...file }) => file),
        }));
    }
    if (prunedAt) {
        mkdirSync(join(checkpoints, '.pruned'), { recursive: true });
        writeFileSync(join(checkpoints, '.pruned', `${SESSION}.json`), JSON.stringify({ at: prunedAt }));
    }
}

async function startHost(t, options) {
    const home = mkdtempSync(join(tmpdir(), 'nostroma-checkpoints-http-'));
    seed(home, typeof options === 'function' ? options(home) : options);
    const port = await freePort();
    const base = `http://127.0.0.1:${port}`;
    let log = '';
    const child = spawn(process.execPath, ['server/index.mjs'], {
        cwd: join(import.meta.dirname, '..'),
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
            ...process.env,
            NOSTROMA_HOME: home,
            NOSTROMA_MODELS_DIR: join(home, 'models'),
            NOSTROMA_WORKSPACE: join(home, 'work'),
            NOSTROMA_SETTINGS_FILE: join(home, 'settings.json'),
            NOSTROMA_COMPONENTS_DIR: join(home, 'components'),
            NOSTROMA_CONTROL_DIR: join(home, 'no-control'),
            NOSTROMA_HARNESS_DIR: join(home, 'no-harness'),
            NOSTROMA_NATIVE_REPO: join(home, 'no-repo'),
            NOSTROMA_PORT: String(port),
            NOSTROMA_SHARE_PORT: String(await freePort()),
            NOSTROMA_TUNNEL_PORT: String(await freePort()),
            NOSTROMA_BIND: '127.0.0.1',
            NOSTROMA_UI_MODE: 'browser',
            NOSTROMA_OPENER: 'record',
            NOSTROMA_REAL_ENGINE: '0',
            NOSTROMA_AGENT: 'off',
            NOSTROMA_NO_ACQUIRE: '1',
            NOSTROMA_NO_BUNDLED_ENGINE: '1',
            LOCALAPPDATA: join(home, 'Local'),
            APPDATA: join(home, 'Roaming'),
            XDG_DATA_HOME: join(home, 'xdg-data'),
            XDG_STATE_HOME: join(home, 'xdg-state'),
            XDG_CONFIG_HOME: join(home, 'xdg-config'),
        },
    });
    child.stdout.on('data', chunk => { log += chunk; });
    child.stderr.on('data', chunk => { log += chunk; });
    const exited = once(child, 'exit');
    t.after(async () => {
        if (child.exitCode === null) {
            child.kill();
            await Promise.race([exited, delay(5000)]);
        }
        try { rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* left to the OS */ }
    });
    let up = false;
    for (let i = 0; i < 200 && !up; i++) {
        try { up = (await fetch(`${base}/api/health`)).ok; } catch { /* not yet */ }
        if (!up) await delay(100);
    }
    assert.ok(up, `the host answers: ${log.slice(-2000)}`);
    return { base, home };
}

const post = (base, path, body) => fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
});

test('GET /api/checkpoints groups points by turn and reports retention', { timeout: 60000 }, async t => {
    const messages = [
        { id: 'u1', role: 'user', content: 'First turn', at: '2026-12-11T10:00:00.000Z' },
        { id: 'a1', role: 'assistant', content: 'Done', at: '2026-12-11T10:00:30.000Z' },
        { id: 'u2', role: 'user', content: 'Second turn', at: '2026-12-11T11:00:00.000Z' },
    ];
    const point = (id, at) => ({
        id,
        at,
        files: [{ path: join(tmpdir(), 'nostroma-http', `${id}.txt`), existed: false, size: 0, bytes: 0 }],
    });
    const { base } = await startHost(t, {
        messages,
        points: [
            point('p0', '2026-12-11T09:59:00.000Z'),
            point('p1', '2026-12-11T10:01:00.000Z'),
            point('p2', '2026-12-11T10:02:00.000Z'),
            point('p3', '2026-12-11T11:01:00.000Z'),
        ],
        prunedAt: '2026-12-11T10:00:30.000Z',
    });
    const response = await fetch(`${base}/api/checkpoints?chatId=${CHAT}`);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.undoLimit, UNDO_TOTAL_MAX_BYTES, 'the dialog receives the total undo-copy limit');
    assert.equal(body.undoFileLimit, UNDO_MAX_BYTES, 'the dialog receives the per-file undo limit');
    assert.equal(body.checkpoints.length, 4);
    const byId = Object.fromEntries(body.checkpoints.map(entry => [entry.id, entry]));
    assert.equal(byId.p0.turn, null, 'a point before the first message has no turn');
    assert.equal(byId.p1.turn?.id, 'u1');
    assert.equal(byId.p2.turn?.id, 'u1');
    assert.equal(byId.p3.turn?.id, 'u2');
    assert.deepEqual(body.checkpoints.filter(entry => entry.turn?.id === 'u1').map(entry => entry.id).sort(), ['p1', 'p2'], 'the two points of one turn share its id');
    assert.deepEqual(body.retention, { points: 12, prunedAt: '2026-12-11T10:00:30.000Z' });
});

test('POST /api/checkpoints/restore names the files changed before a partial failure and keeps its undo copy', { timeout: 60000 }, async t => {
    const messages = [{ id: 'u1', role: 'user', content: 'Change both files', at: '2026-12-11T10:00:00.000Z' }];
    const { base, home } = await startHost(t, home => {
        const changed = join(home, 'work', 'changed.txt');
        const nested = join(home, 'work', 'blocked', 'child.txt');
        return {
            messages,
            points: [{
                id: 'p1',
                at: '2026-12-11T10:00:01.000Z',
                files: [
                    { path: changed, existed: true, size: 6, bytes: 6, stored: 'blob-0', blob: 'before' },
                    { path: nested, existed: true, size: 13, bytes: 13, stored: 'blob-1', blob: 'nested before' },
                ],
            }],
        };
    });
    const changed = join(home, 'work', 'changed.txt');
    writeFileSync(changed, 'after');
    writeFileSync(join(home, 'work', 'blocked'), 'not a folder');
    const response = await post(base, '/api/checkpoints/restore', { chatId: CHAT, checkpointId: 'p1' });
    assert.equal(response.status, 400);
    const failure = await response.json();
    assert.ok(failure.backupId, 'the failed restore returns its undo copy id');
    assert.deepEqual(failure.files, [changed], 'the error names the file changed before the failure');
    assert.equal(readFileSync(changed, 'utf8'), 'before');
    const list = await (await fetch(`${base}/api/checkpoints?chatId=${CHAT}`)).json();
    assert.equal(list.undo?.id, failure.backupId, 'the undo copy is listed for the dialog after the failure');
});

test('POST /api/checkpoints/restore-turn restores a turn and returns its undo copy', { timeout: 60000 }, async t => {
    const messages = [{ id: 'u1', role: 'user', content: 'Change both files', at: '2026-12-11T10:00:00.000Z' }];
    const { base, home } = await startHost(t, home => {
        const changed = join(home, 'work', 'changed.txt');
        const created = join(home, 'work', 'created.txt');
        return {
            messages,
            points: [
                {
                    id: 'p1',
                    at: '2026-12-11T10:00:01.000Z',
                    files: [
                        { path: changed, existed: true, size: 6, bytes: 6, stored: 'blob-0', blob: 'before' },
                        { path: created, existed: false, size: 0, bytes: 0 },
                    ],
                },
                {
                    id: 'p2',
                    at: '2026-12-11T10:00:02.000Z',
                    files: [{ path: changed, existed: true, size: 6, bytes: 6, stored: 'blob-0', blob: 'middle' }],
                },
            ],
        };
    });
    // The files as the turn left them.
    writeFileSync(join(home, 'work', 'changed.txt'), 'after');
    writeFileSync(join(home, 'work', 'created.txt'), 'made');
    const response = await post(base, '/api/checkpoints/restore-turn', { chatId: CHAT, checkpointIds: ['p1', 'p2'] });
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.deepEqual([result.restored, result.removed], [1, 1], 'the edited file went back and the created file was removed');
    assert.ok(result.backupId, 'the turn restore returns an undo copy');
    assert.equal(readFileSync(join(home, 'work', 'changed.txt'), 'utf8'), 'before', 'the oldest record of the file won');
    assert.equal(existsSync(join(home, 'work', 'created.txt')), false);
    const list = await (await fetch(`${base}/api/checkpoints?chatId=${CHAT}`)).json();
    assert.equal(list.undo?.id, result.backupId, 'the undo copy is listed for the dialog');
    const undo = await post(base, '/api/checkpoints/restore', { chatId: CHAT, checkpointId: result.backupId });
    assert.equal(undo.status, 200);
    assert.equal(readFileSync(join(home, 'work', 'changed.txt'), 'utf8'), 'after');
    assert.equal(readFileSync(join(home, 'work', 'created.txt'), 'utf8'), 'made');
    assert.equal((await (await fetch(`${base}/api/checkpoints?chatId=${CHAT}`)).json()).undo, null, 'the used copy is gone');
});
