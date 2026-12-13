/**
 * Restore a file from the dialog, dismiss its success notice, and undo from the
 * copy the dialog kept. The host is real: the copy must survive the notice, and
 * the undo must run without making another backup.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { access, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { createServer as createViteServer } from 'vite';
import { findChromium } from '../scripts/browser.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const CHAT = 'chat-undo';
const SESSION = 'sess-undo';
const AT = '2026-12-11T10:00:00.000Z';
const delay = ms => new Promise(done => setTimeout(done, ms));
const chrome = findChromium();

async function freePort() {
    const server = createNetServer();
    await new Promise(done => server.listen(0, '127.0.0.1', done));
    const port = server.address().port;
    await new Promise(done => server.close(done));
    return port;
}

/* The boot window covers the whole app until the host answers, and the first-run
   tour opens over the chat by itself. Neither is the subject here: wait for the
   first to leave, and mark the second as seen before the page loads. */
async function booted(page) {
    await page.locator('.boot').waitFor({ state: 'detached', timeout: 60000 });
}

async function waitFor(check, ms = 30000) {
    const until = Date.now() + ms;
    while (Date.now() < until) {
        try {
            if (await check()) return true;
        } catch { /* not ready yet */ }
        await delay(100);
    }
    return false;
}

/** A saved chat, its session mapping, one restore point and the file as the assistant left it. */
async function seed(home, work, { partial = false } = {}) {
    const data = join(home, 'data');
    const chats = join(data, 'chats');
    const checkpoints = join(data, 'checkpoints');
    const changed = join(work, 'notes.txt');
    const missing = join(work, 'missing.bin');
    const blocked = join(work, 'blocked');
    const nested = join(blocked, 'child.txt');
    const point = join(checkpoints, SESSION, 'point-1');
    await mkdir(chats, { recursive: true });
    await mkdir(join(data, 'agent'), { recursive: true });
    await mkdir(point, { recursive: true });
    await writeFile(join(data, 'state.json'), JSON.stringify({ setup: { complete: true, step: 4, flowVersion: 2 } }));
    await writeFile(join(chats, `${CHAT}.json`), JSON.stringify({
        v: 1,
        rev: 1,
        savedAt: AT,
        session: {
            id: CHAT,
            title: 'Undo from the dialog',
            defaultTitle: false,
            workspace: work,
            createdAt: AT,
            updatedAt: AT,
            messages: [{ id: 'u1', role: 'user', content: 'Change the notes', at: AT }],
            tokensIn: 0,
            tokensOut: 0,
        },
    }));
    await writeFile(join(data, 'agent', 'sessions.json'), JSON.stringify({ [CHAT]: { sessionId: SESSION } }));
    await writeFile(changed, 'after');
    if (partial) {
        await writeFile(blocked, 'not a folder');
        await writeFile(join(point, 'blob-0'), 'before');
        await writeFile(join(point, 'blob-1'), 'nested before');
    }
    else
        await writeFile(join(point, 'blob'), 'before');
    await writeFile(join(point, 'meta.json'), JSON.stringify({
        at: AT,
        sessionId: SESSION,
        files: partial
            ? [
                { path: changed, existed: true, size: 6, bytes: 6, stored: 'blob-0' },
                { path: nested, existed: true, size: 13, bytes: 13, stored: 'blob-1' },
            ]
            : [
                { path: changed, existed: true, size: 6, bytes: 6, stored: 'blob' },
                { path: missing, existed: true, size: 12, bytes: 0, skipped: 'too large' },
            ],
    }));
    // A copy that already lists a file it did not save. The dialog must name it without opening Review.
    const large = join(work, 'large.bin');
    const oldCopy = join(checkpoints, SESSION, 'backup-seed');
    await mkdir(oldCopy, { recursive: true });
    await writeFile(join(oldCopy, 'meta.json'), JSON.stringify({
        at: AT,
        sessionId: SESSION,
        files: [{ path: large, existed: true, size: 8 * 1024 * 1024 + 1, bytes: 0, skipped: 'too large' }],
    }));
    return { data, checkpoints, changed, blocked, nested, large, missing };
}

const undoRequest = response => response.request().method() === 'POST'
    && response.url().endsWith('/api/checkpoints/restore')
    && (() => {
        try { return String(JSON.parse(response.request().postData() ?? '{}').checkpointId ?? '').startsWith('backup-'); }
        catch { return false; }
    })();

test('a restore keeps its copy in the dialog after the notice is dismissed, and undo makes no new copy', { skip: !chrome && 'no Chromium here', timeout: 120000 }, async () => {
    const home = await mkdtemp(join(tmpdir(), 'nostroma-checkpoint-dialog-'));
    const work = join(home, 'work');
    await mkdir(work, { recursive: true });
    const seeded = await seed(home, work);
    const hostPort = await freePort();
    const vitePort = await freePort();
    const base = `http://127.0.0.1:${vitePort}`;
    const host = spawn(process.execPath, ['server/index.mjs'], {
        cwd: root,
        stdio: 'ignore',
        env: {
            ...process.env,
            NOSTROMA_HOME: home,
            NOSTROMA_MODELS_DIR: join(home, 'models'),
            NOSTROMA_WORKSPACE: work,
            NOSTROMA_SETTINGS_FILE: join(home, 'settings.json'),
            NOSTROMA_COMPONENTS_DIR: join(home, 'components'),
            NOSTROMA_CONTROL_DIR: join(home, 'no-control'),
            NOSTROMA_HARNESS_DIR: join(home, 'no-harness'),
            NOSTROMA_NATIVE_REPO: join(home, 'no-repo'),
            NOSTROMA_PORT: String(hostPort),
            NOSTROMA_SHARE_PORT: String(await freePort()),
            NOSTROMA_TUNNEL_PORT: String(await freePort()),
            NOSTROMA_BIND: '127.0.0.1',
            NOSTROMA_REAL_ENGINE: '0',
            NOSTROMA_AGENT: 'off',
            NOSTROMA_NO_ACQUIRE: '1',
            NOSTROMA_NO_BUNDLED_ENGINE: '1',
            NOSTROMA_ALLOWED_ORIGINS: `http://127.0.0.1:${vitePort},http://localhost:${vitePort}`,
        },
    });
    let vite;
    let browser;
    const previousHost = process.env.NOSTROMA_HOST;
    try {
        assert.ok(await waitFor(async () => (await fetch(`http://127.0.0.1:${hostPort}/api/health`)).ok), 'the throwaway host answers');
        process.env.NOSTROMA_HOST = `http://127.0.0.1:${hostPort}`;
        vite = await createViteServer({
            root,
            configFile: join(root, 'vite.config.ts'),
            logLevel: 'error',
            server: { host: '127.0.0.1', port: vitePort, strictPort: true, hmr: false },
        });
        await new Promise((done, fail) => {
            vite.httpServer.once('error', fail);
            vite.httpServer.listen(vitePort, '127.0.0.1', done);
        });
        assert.ok(await waitFor(async () => (await fetch(base + '/')).ok), 'the app page is served');

        browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox', '--disable-gpu'] });
        const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
        const page = await context.newPage();
        await page.addInitScript(() => {
            localStorage.setItem('nostroma.prefs.v2', JSON.stringify({ language: 'en', onboardingSeen: true }));
            localStorage.setItem('nostroma.chats.host.v1', '1');
            localStorage.setItem('nostroma.app-tour.v1', 'done');
        });
        await page.goto(base + `/#/chat/${CHAT}`, { waitUntil: 'domcontentloaded' });
        await booted(page);

        const options = page.getByRole('button', { name: 'Chat options', exact: true });
        await options.waitFor({ timeout: 30000 });
        await options.click();
        await page.getByRole('menuitem').filter({ hasText: 'Restore files' }).click();
        const dialog = page.locator('.dialog-surface[role="dialog"]');
        await dialog.getByRole('button', { name: 'Review', exact: true }).waitFor({ timeout: 15000 });
        const copyCard = dialog.locator('.restore-turn').filter({ hasText: 'Undo a restore' });
        assert.equal(await copyCard.count(), 1, 'the dialog shows one copy to undo');
        await dialog.getByText('An undo copy can use up to 64 MB. A single file over 8 MB is not copied.', { exact: true }).waitFor({ timeout: 15000 });
        await copyCard.getByText('Not copied for undo: large.bin', { exact: true }).waitFor({ timeout: 15000 });
        const pointWarning = dialog.locator('.restore-missing');
        assert.equal(await pointWarning.count(), 1, 'the point warns about files it did not save');
        await pointWarning.getByText('Some files were not saved.', { exact: true }).waitFor();
        await pointWarning.getByText(seeded.missing, { exact: true }).waitFor();
        assert.equal(await dialog.getByText('Incomplete', { exact: true }).count(), 1, 'the point is marked incomplete');

        await dialog.getByRole('button', { name: 'Review', exact: true }).click();
        await dialog.getByRole('button', { name: 'Restore files', exact: true }).waitFor();
        await dialog.locator('.restore-missing').getByText(seeded.missing, { exact: true }).waitFor();
        assert.equal(await dialog.getByText('Incomplete', { exact: true }).count(), 1, 'the review keeps the incomplete mark');
        assert.equal(await dialog.getByText('Cannot undo', { exact: true }).count(), 1, 'the missing file is marked as not undoable');
        assert.equal(await dialog.getByRole('checkbox').count(), 0, 'the dialog offers no way to uncheck a file');
        const restoredAnswer = page.waitForResponse(response => response.request().method() === 'POST'
            && response.url().endsWith('/api/checkpoints/restore')
            && JSON.parse(response.request().postData() ?? '{}').checkpointId === 'point-1');
        await dialog.getByRole('button', { name: 'Restore files', exact: true }).click();
        const restored = await (await restoredAnswer).json();
        assert.ok(restored.backupId, 'the restore returns the copy the dialog can offer');
        assert.equal(await readFile(seeded.changed, 'utf8'), 'before', 'the restore put the file back');
        await assert.rejects(access(seeded.missing), { code: 'ENOENT' }, 'the skipped file is not recreated');

        const notice = page.locator('.st-toast').filter({ hasText: 'Files restored' });
        await notice.waitFor({ timeout: 15000 });
        await notice.getByRole('button', { name: 'Dismiss', exact: true }).click();
        await notice.waitFor({ state: 'hidden', timeout: 5000 });

        await options.click();
        await page.getByRole('menuitem').filter({ hasText: 'Restore files' }).click();
        await dialog.getByText('Undo a restore', { exact: true }).waitFor({ timeout: 15000 });
        const copy = dialog.locator('.restore-turn').filter({ hasText: 'Undo a restore' });
        assert.equal(await copy.getByRole('button', { name: 'Undo', exact: true }).count(), 1, 'the dismissed notice did not take the copy away');
        await copy.getByRole('button', { name: 'Undo', exact: true }).click();

        await page.getByRole('button', { name: 'Undo restore', exact: true }).waitFor();
        assert.equal(await dialog.getByRole('checkbox').count(), 0, 'the undo copy has no files to uncheck');
        const undoAnswer = page.waitForResponse(undoRequest);
        await page.getByRole('button', { name: 'Undo restore', exact: true }).click();
        const undone = await (await undoAnswer).json();
        assert.equal(undone.backupId, null, 'undo runs with backup:false: it makes no new copy');
        assert.equal(await readFile(seeded.changed, 'utf8'), 'after', 'undo put the file back as the restore found it');
        assert.deepEqual(
            (await readdir(join(seeded.checkpoints, SESSION))).filter(name => name.startsWith('backup-')),
            [],
            'the used copy is gone and no other copy took its place',
        );
    } finally {
        await browser?.close().catch(() => {});
        await vite?.close().catch(() => {});
        host.kill();
        await Promise.race([new Promise(done => host.once('exit', done)), delay(5000)]);
        await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
        if (previousHost === undefined) delete process.env.NOSTROMA_HOST;
        else process.env.NOSTROMA_HOST = previousHost;
    }
});

test('a partial restore names the files it changed and keeps its undo copy in the dialog', { skip: !chrome && 'no Chromium here', timeout: 120000 }, async () => {
    const home = await mkdtemp(join(tmpdir(), 'nostroma-checkpoint-dialog-'));
    const work = join(home, 'work');
    await mkdir(work, { recursive: true });
    const seeded = await seed(home, work, { partial: true });
    const hostPort = await freePort();
    const vitePort = await freePort();
    const base = `http://127.0.0.1:${vitePort}`;
    const host = spawn(process.execPath, ['server/index.mjs'], {
        cwd: root,
        stdio: 'ignore',
        env: {
            ...process.env,
            NOSTROMA_HOME: home,
            NOSTROMA_MODELS_DIR: join(home, 'models'),
            NOSTROMA_WORKSPACE: work,
            NOSTROMA_SETTINGS_FILE: join(home, 'settings.json'),
            NOSTROMA_COMPONENTS_DIR: join(home, 'components'),
            NOSTROMA_CONTROL_DIR: join(home, 'no-control'),
            NOSTROMA_HARNESS_DIR: join(home, 'no-harness'),
            NOSTROMA_NATIVE_REPO: join(home, 'no-repo'),
            NOSTROMA_PORT: String(hostPort),
            NOSTROMA_SHARE_PORT: String(await freePort()),
            NOSTROMA_TUNNEL_PORT: String(await freePort()),
            NOSTROMA_BIND: '127.0.0.1',
            NOSTROMA_REAL_ENGINE: '0',
            NOSTROMA_AGENT: 'off',
            NOSTROMA_NO_ACQUIRE: '1',
            NOSTROMA_NO_BUNDLED_ENGINE: '1',
            NOSTROMA_ALLOWED_ORIGINS: `http://127.0.0.1:${vitePort},http://localhost:${vitePort}`,
        },
    });
    let vite;
    let browser;
    const previousHost = process.env.NOSTROMA_HOST;
    try {
        assert.ok(await waitFor(async () => (await fetch(`http://127.0.0.1:${hostPort}/api/health`)).ok), 'the throwaway host answers');
        process.env.NOSTROMA_HOST = `http://127.0.0.1:${hostPort}`;
        vite = await createViteServer({
            root,
            configFile: join(root, 'vite.config.ts'),
            logLevel: 'error',
            server: { host: '127.0.0.1', port: vitePort, strictPort: true, hmr: false },
        });
        await new Promise((done, fail) => {
            vite.httpServer.once('error', fail);
            vite.httpServer.listen(vitePort, '127.0.0.1', done);
        });
        assert.ok(await waitFor(async () => (await fetch(base + '/')).ok), 'the app page is served');

        browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox', '--disable-gpu'] });
        const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
        const page = await context.newPage();
        await page.addInitScript(() => {
            localStorage.setItem('nostroma.prefs.v2', JSON.stringify({ language: 'en', onboardingSeen: true }));
            localStorage.setItem('nostroma.chats.host.v1', '1');
            localStorage.setItem('nostroma.app-tour.v1', 'done');
        });
        await page.goto(base + `/#/chat/${CHAT}`, { waitUntil: 'domcontentloaded' });
        await booted(page);

        const options = page.getByRole('button', { name: 'Chat options', exact: true });
        await options.waitFor({ timeout: 30000 });
        await options.click();
        await page.getByRole('menuitem').filter({ hasText: 'Restore files' }).click();
        const dialog = page.locator('.dialog-surface[role="dialog"]');
        await dialog.getByRole('button', { name: 'Review', exact: true }).click();
        await dialog.getByRole('button', { name: 'Restore files', exact: true }).waitFor();
        assert.equal(await dialog.getByRole('checkbox').count(), 0, 'the dialog offers no way to uncheck a file');

        const failedAnswer = page.waitForResponse(response => response.request().method() === 'POST'
            && response.url().endsWith('/api/checkpoints/restore')
            && JSON.parse(response.request().postData() ?? '{}').checkpointId === 'point-1');
        await dialog.getByRole('button', { name: 'Restore files', exact: true }).click();
        const failedResponse = await failedAnswer;
        assert.equal(failedResponse.status(), 400);
        const failure = await failedResponse.json();
        assert.ok(failure.backupId, 'the failed restore returns its undo copy');
        assert.deepEqual(failure.files, [seeded.changed], 'the API names the file changed before the failure');

        const partial = dialog.locator('.restore-partial-files');
        await partial.getByText('Files changed before the failure', { exact: true }).waitFor({ timeout: 15000 });
        assert.equal(await partial.locator('li').count(), 1);
        assert.equal(await partial.locator('li').innerText(), seeded.changed, 'the notice shows the file the API named');
        assert.equal(await readFile(seeded.changed, 'utf8'), 'before', 'the first file changed before the failure');

        await dialog.getByText('Undo a restore', { exact: true }).waitFor({ timeout: 15000 });
        const copy = dialog.locator('.restore-turn').filter({ hasText: 'Undo a restore' });
        assert.equal(await copy.count(), 1, 'the dialog shows one copy to undo after the failure');
        assert.equal(await copy.getByRole('button', { name: 'Undo', exact: true }).count(), 1, 'the undo copy appears in the dialog after the failure');

        const undoAnswer = page.waitForResponse(undoRequest);
        await dialog.getByRole('button', { name: 'Undo changed files', exact: true }).click();
        const undone = await (await undoAnswer).json();
        assert.equal(undone.backupId, null, 'undo makes no new copy');
        assert.equal(await readFile(seeded.changed, 'utf8'), 'after', 'undo from the failure notice put the changed file back');
        assert.deepEqual(
            (await readdir(join(seeded.checkpoints, SESSION))).filter(name => name.startsWith('backup-')),
            [],
            'the used copy is gone',
        );
    } finally {
        await browser?.close().catch(() => {});
        await vite?.close().catch(() => {});
        host.kill();
        await Promise.race([new Promise(done => host.once('exit', done)), delay(5000)]);
        await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
        if (previousHost === undefined) delete process.env.NOSTROMA_HOST;
        else process.env.NOSTROMA_HOST = previousHost;
    }
});
