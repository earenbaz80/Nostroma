/**
 * Keep half of a turn's change from the app: open Restore files, open Review changes on the turn, reject one block,
 * apply, and check the file byte for byte and the Undo in the success notice.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { freePort, startOwnHost } from './helpers/own-host.mjs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { createServer as createViteServer } from 'vite';
import { findChromium } from '../scripts/browser.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const CHAT = 'chat-hunks';
const SESSION = 'sess-hunks';
const AT = '2026-12-11T10:00:00.000Z';
const delay = ms => new Promise(done => setTimeout(done, ms));
const chrome = findChromium();

const BASE_LINES = Array.from({ length: 22 }, (_, index) => `line ${index + 1}`);
const BEFORE = BASE_LINES.join('\n') + '\n';
const AFTER_LINES = [...BASE_LINES];
AFTER_LINES[1] = 'top change';
AFTER_LINES[19] = 'bottom change';
const AFTER = AFTER_LINES.join('\n') + '\n';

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

/** A saved chat with one turn, its restore point and the file as the assistant left it. */
async function seed(home, work) {
    const data = join(home, 'data');
    const chats = join(data, 'chats');
    const point = join(data, 'checkpoints', SESSION, 'point-1');
    const changed = join(work, 'notes.txt');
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
            title: 'Keep half a change',
            defaultTitle: false,
            workspace: work,
            createdAt: AT,
            updatedAt: AT,
            messages: [{ id: 'u1', role: 'user', content: 'Change the notes in two places', at: AT }],
            tokensIn: 0,
            tokensOut: 0,
        },
    }));
    await writeFile(join(data, 'agent', 'sessions.json'), JSON.stringify({ [CHAT]: { sessionId: SESSION } }));
    await writeFile(changed, AFTER);
    await writeFile(join(point, 'blob'), BEFORE);
    await writeFile(join(point, 'meta.json'), JSON.stringify({
        at: '2026-12-11T10:00:01.000Z',
        sessionId: SESSION,
        files: [{ path: changed, existed: true, size: Buffer.byteLength(BEFORE), bytes: Buffer.byteLength(BEFORE), stored: 'blob' }],
    }));
    return { changed };
}

const removeScratch = dir => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => { /* left to the OS */ });
const secret = 'h'.repeat(64);

async function startHostTest() {
    const vitePort = await freePort();
    let seeded = null;
    const started = await startOwnHost({
        root,
        prepare: async () => {
            const home = await mkdtemp(join(tmpdir(), 'nostroma-hunks-dialog-'));
            const work = join(home, 'work');
            await mkdir(work, { recursive: true });
            seeded = await seed(home, work);
            const port = await freePort();
            return {
                home, port,
                cleanup: () => removeScratch(home),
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
                    NOSTROMA_PORT: String(port),
                    NOSTROMA_SHARE_PORT: String(await freePort()),
                    NOSTROMA_TUNNEL_PORT: String(await freePort()),
                    NOSTROMA_BIND: '127.0.0.1',
                    NOSTROMA_REAL_ENGINE: '0',
                    NOSTROMA_AGENT: 'off',
                    NOSTROMA_NO_ACQUIRE: '1',
                    NOSTROMA_NO_BUNDLED_ENGINE: '1',
                    NOSTROMA_SHUTDOWN_TOKEN: secret,
                    NOSTROMA_ALLOWED_ORIGINS: `http://127.0.0.1:${vitePort},http://localhost:${vitePort}`,
                },
            };
        },
        identify: async base => (await fetch(`${base}/api/control/ui`, {
            method: 'POST', headers: { 'x-nostroma-shutdown': secret, 'content-type': 'application/json' }, body: '{}',
        })).status === 200,
    });
    return { ...started, seeded, vitePort };
}

/** Open the chat, open Restore files and open Review changes on the turn. */
async function openTurnDiff(page, base) {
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
    const restoreDialog = page.locator('.dialog-surface[role="dialog"]').filter({ hasText: 'Undo turn' });
    await restoreDialog.getByRole('button', { name: 'Review changes', exact: true }).waitFor({ timeout: 15000 });
    await restoreDialog.getByRole('button', { name: 'Review changes', exact: true }).click();
    const diffDialog = page.locator('.dialog-surface[role="dialog"]').filter({ hasText: 'Apply changes' });
    await diffDialog.getByText('2 of 2 blocks kept').waitFor({ timeout: 15000 });
    return diffDialog;
}

test('Keep on a kept block leaves it kept, and Keep brings a rejected block back', { skip: !chrome && 'no Chromium here', timeout: 120000 }, async () => {
    const started = await startHostTest();
    const { seeded, vitePort } = started;
    const base = `http://127.0.0.1:${vitePort}`;
    let vite;
    let browser;
    const previousHost = process.env.NOSTROMA_HOST;
    try {
        process.env.NOSTROMA_HOST = started.base;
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
        const diffDialog = await openTurnDiff(page, base);
        const apply = diffDialog.getByRole('button', { name: 'Apply changes', exact: true });
        const hunks = diffDialog.locator('.turn-diff__hunk');
        assert.equal(await hunks.count(), 2, 'the turn shows two blocks');

        // Keep on a block that is already kept must not reject it.
        await hunks.nth(0).getByRole('button', { name: 'Keep', exact: true }).click();
        await delay(250);
        assert.equal(await diffDialog.getByText('2 of 2 blocks kept').count(), 1, 'Keep on a kept block leaves it kept');
        assert.equal(await apply.isDisabled(), true, 'no block was rejected, so applying stays disabled');
        assert.equal(await hunks.nth(0).getByRole('button', { name: 'Keep', exact: true }).getAttribute('aria-pressed'), 'true', 'the block is still marked as kept');

        // Reject then Keep makes the block kept again.
        await hunks.nth(1).getByRole('button', { name: 'Reject', exact: true }).click();
        await diffDialog.getByText('1 of 2 blocks kept').waitFor({ timeout: 5000 });
        assert.equal(await apply.isDisabled(), false, 'one rejected block enables applying');
        await hunks.nth(1).getByRole('button', { name: 'Keep', exact: true }).click();
        await diffDialog.getByText('2 of 2 blocks kept').waitFor({ timeout: 5000 });
        assert.equal(await apply.isDisabled(), true, 'bringing the block back leaves nothing rejected');
        assert.equal(await hunks.nth(1).getByRole('button', { name: 'Reject', exact: true }).getAttribute('aria-pressed'), 'false', 'Reject is released after Keep');

        // Reject it again and apply, to confirm only the kept block stays in the file.
        await hunks.nth(1).getByRole('button', { name: 'Reject', exact: true }).click();
        await diffDialog.getByText('1 of 2 blocks kept').waitFor({ timeout: 5000 });
        const appliedAnswer = page.waitForResponse(response => response.request().method() === 'POST'
            && response.url().endsWith('/api/checkpoints/apply-hunks'));
        await apply.click();
        assert.equal((await appliedAnswer).status(), 200);
        const expected = [...BASE_LINES];
        expected[1] = 'top change';
        assert.equal(await readFile(seeded.changed, 'utf8'), expected.join('\n') + '\n', 'the kept block stayed and the rejected one went back');
    } finally {
        await browser?.close().catch(() => {});
        await vite?.close().catch(() => {});
        await started.stop();
        if (previousHost === undefined) delete process.env.NOSTROMA_HOST;
        else process.env.NOSTROMA_HOST = previousHost;
    }
});

test('reject one hunk of a turn in the dialog, apply the rest, and undo the apply from the notice', { skip: !chrome && 'no Chromium here', timeout: 120000 }, async () => {
    const started = await startHostTest();
    const { seeded, vitePort } = started;
    const base = `http://127.0.0.1:${vitePort}`;
    let vite;
    let browser;
    const previousHost = process.env.NOSTROMA_HOST;
    try {
        process.env.NOSTROMA_HOST = started.base;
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
        const restoreDialog = page.locator('.dialog-surface[role="dialog"]').filter({ hasText: 'Undo turn' });
        await restoreDialog.getByRole('button', { name: 'Review changes', exact: true }).waitFor({ timeout: 15000 });
        await restoreDialog.getByRole('button', { name: 'Review changes', exact: true }).click();

        const diffDialog = page.locator('.dialog-surface[role="dialog"]').filter({ hasText: 'Apply changes' });
        await diffDialog.getByText('2 of 2 blocks kept').waitFor({ timeout: 15000 });
        const apply = diffDialog.getByRole('button', { name: 'Apply changes', exact: true });
        assert.equal(await apply.isDisabled(), true, 'applying is disabled while every block is kept');
        const hunks = diffDialog.locator('.turn-diff__hunk');
        assert.equal(await hunks.count(), 2, 'the turn shows two blocks');
        await hunks.nth(0).getByText('top change', { exact: true }).waitFor();
        await hunks.nth(1).getByText('bottom change', { exact: true }).waitFor();

        await hunks.nth(1).getByRole('button', { name: 'Reject', exact: true }).click();
        await diffDialog.getByText('1 of 2 blocks kept').waitFor({ timeout: 5000 });
        assert.equal(await apply.isDisabled(), false, 'the second block is rejected, so applying is enabled');

        const appliedAnswer = page.waitForResponse(response => response.request().method() === 'POST'
            && response.url().endsWith('/api/checkpoints/apply-hunks'));
        await apply.click();
        const appliedResponse = await appliedAnswer;
        assert.equal(appliedResponse.status(), 200);
        const applied = await appliedResponse.json();
        assert.equal(applied.restored, 1);
        assert.ok(applied.backupId, 'the apply returns one undo copy');
        const expected = [...BASE_LINES];
        expected[1] = 'top change';
        assert.equal(await readFile(seeded.changed, 'utf8'), expected.join('\n') + '\n', 'only the kept block stayed in the file');
        assert.equal(await diffDialog.count(), 0, 'the dialog closed after applying');

        const notice = page.locator('.ns-toast').filter({ hasText: 'Changes applied' });
        await notice.waitFor({ timeout: 15000 });
        const undoAnswer = page.waitForResponse(response => response.request().method() === 'POST'
            && response.url().endsWith('/api/checkpoints/restore')
            && JSON.parse(response.request().postData() ?? '{}').checkpointId === applied.backupId);
        await notice.getByRole('button', { name: 'Undo', exact: true }).click();
        const undone = await (await undoAnswer).json();
        assert.equal(undone.restored, 1);
        assert.equal(await readFile(seeded.changed, 'utf8'), AFTER, 'Undo put back the file as the turn left it');
        await page.locator('.ns-toast').filter({ hasText: 'Restore undone' }).waitFor({ timeout: 15000 });
    } finally {
        await browser?.close().catch(() => {});
        await vite?.close().catch(() => {});
        await started.stop();
        if (previousHost === undefined) delete process.env.NOSTROMA_HOST;
        else process.env.NOSTROMA_HOST = previousHost;
    }
});
