/**
 * Helper changes dialog (step 5): open Chat options -> Helper changes, see each helper's diff side by side with the
 * main tree, keep one helper's changes with Undo in the notice, and remove another worktree after confirming.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { createServer as createViteServer } from 'vite';
import { findChromium } from '../scripts/browser.mjs';
import { freePort, startOwnHost } from './helpers/own-host.mjs';
import { createHelperWorktree } from '../server/agent/own-worktrees.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const CHAT = 'chat-helpers';
const SESSION = 'sess-helpers';
const AT = '2026-12-12T10:00:00.000Z';
const delay = ms => new Promise(done => setTimeout(done, ms));
const chrome = findChromium();
const hasGit = spawnSync('git', ['--version'], { windowsHide: true }).status === 0;
const secret = 'h'.repeat(64);

const git = (cwd, args) => {
    const done = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', windowsHide: true });
    assert.equal(done.status, 0, `git ${args.join(' ')}: ${done.stderr || done.stdout}`);
    return done.stdout.trim();
};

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

/** A saved chat in a git project, with two helpers: A changed a new file, B left its copy as it was. */
async function seed(home, work) {
    const data = join(home, 'data');
    const chats = join(data, 'chats');
    await mkdir(chats, { recursive: true });
    await mkdir(join(data, 'agent'), { recursive: true });
    await writeFile(join(data, 'state.json'), JSON.stringify({ setup: { complete: true, step: 4, flowVersion: 2 } }));
    await writeFile(join(chats, `${CHAT}.json`), JSON.stringify({
        v: 1, rev: 1, savedAt: AT,
        session: {
            id: CHAT, title: 'Compare helpers', defaultTitle: false, workspace: work, createdAt: AT, updatedAt: AT,
            messages: [{ id: 'u1', role: 'user', content: 'Try this two ways', at: AT }], tokensIn: 0, tokensOut: 0,
        },
    }));
    await writeFile(join(data, 'agent', 'sessions.json'), JSON.stringify({ [CHAT]: { sessionId: SESSION } }));
    git(work, ['init', '-q']);
    git(work, ['config', 'user.email', 'test@example.com']);
    git(work, ['config', 'user.name', 'Test']);
    await writeFile(join(work, 'app.txt'), 'one\ntwo\n');
    git(work, ['add', '-A']);
    git(work, ['commit', '-q', '-m', 'Base']);
    const a = createHelperWorktree({ dataDir: data, chatId: CHAT, helperId: 'helper-a', name: 'Helper A', workspace: work });
    const b = createHelperWorktree({ dataDir: data, chatId: CHAT, helperId: 'helper-b', name: 'Helper B', workspace: work });
    const c = createHelperWorktree({ dataDir: data, chatId: CHAT, helperId: 'helper-c', name: 'Helper C', workspace: work });
    await writeFile(join(a.worktree.path, 'from-a.txt'), 'from helper A\n');
    await writeFile(join(c.worktree.path, 'from-c.txt'), 'from helper C\n');
    return { a: a.worktree, b: b.worktree, c: c.worktree, data };
}

const removeScratch = dir => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => { /* left to the OS */ });

async function startHostTest() {
    const vitePort = await freePort();
    let seeded = null;
    let work = null;
    const started = await startOwnHost({
        root,
        prepare: async () => {
            const home = await mkdtemp(join(tmpdir(), 'nostroma-helper-dialog-'));
            work = join(home, 'work');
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
    return { ...started, seeded, vitePort, work };
}

test('keep one helper change with Undo, and remove a worktree only after the confirmation', { skip: (!chrome || !hasGit) && 'needs Chromium and git', timeout: 150000 }, async () => {
    const started = await startHostTest();
    const { seeded, vitePort, work } = started;
    const base = `http://127.0.0.1:${vitePort}`;
    let vite;
    let browser;
    const previousHost = process.env.NOSTROMA_HOST;
    try {
        process.env.NOSTROMA_HOST = started.base;
        vite = await createViteServer({
            root, configFile: join(root, 'vite.config.ts'), logLevel: 'error',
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
        await page.getByRole('menuitem').filter({ hasText: 'Helper changes' }).click();
        const dialog = page.locator('.dialog-surface[role="dialog"]').filter({ hasText: 'Keep this helper’s changes' });
        await dialog.getByText('Helper A', { exact: true }).waitFor({ timeout: 15000 });
        await dialog.getByText('Helper B', { exact: true }).waitFor({ timeout: 15000 });

        const cardA = dialog.locator('section[data-helper="helper-a"]');
        await cardA.locator('.turn-diff__name').filter({ hasText: 'from-a.txt' }).waitFor();
        assert.equal(await cardA.getByText('from helper A', { exact: true }).count(), 1, 'the helper A diff is shown line by line');
        const cardB = dialog.locator('section[data-helper="helper-b"]');
        await cardB.getByText('No changes from this helper', { exact: true }).waitFor();
        assert.equal(await cardB.getByRole('button', { name: 'Keep this helper’s changes', exact: true }).isDisabled(), true, 'a helper with no changes cannot be kept');
        assert.equal(existsSync(join(work, 'from-a.txt')), false, 'the main tree has nothing from the helpers yet');

        const keepAnswer = page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith('/api/checkpoints/apply-helper-diff'));
        await cardA.getByRole('button', { name: 'Keep this helper’s changes', exact: true }).click();
        const kept = await (await keepAnswer).json();
        assert.ok(kept.backupId, 'keeping a helper diff returns one undo copy');
        assert.equal(await readFile(join(work, 'from-a.txt'), 'utf8'), 'from helper A\n', 'the chosen helper change is now in the main tree');
        await dialog.waitFor({ state: 'detached', timeout: 10000 });
        const notice = page.locator('.ns-toast').filter({ hasText: 'Changes applied' });
        await notice.waitFor({ timeout: 15000 });
        const undoAnswer = page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith('/api/checkpoints/restore'));
        await notice.getByRole('button', { name: 'Undo', exact: true }).click();
        assert.equal((await undoAnswer).status(), 200);
        assert.equal(existsSync(join(work, 'from-a.txt')), false, 'Undo removed the file the helper change added');
        await page.locator('.ns-toast').filter({ hasText: 'Restore undone' }).waitFor({ timeout: 15000 });

        // Open Helper changes again: the kept helper is gone; removing worktree C with unmerged work asks first.
        await options.click();
        await page.getByRole('menuitem').filter({ hasText: 'Helper changes' }).click();
        await dialog.getByText('Helper B', { exact: true }).waitFor({ timeout: 15000 });
        assert.equal(await dialog.locator('section[data-helper="helper-a"]').count(), 0, 'the kept helper card is gone');
        const cardC = dialog.locator('section[data-helper="helper-c"]');
        await cardC.getByRole('button', { name: 'Remove worktree', exact: true }).click();
        await cardC.getByText('This helper still has unmerged changes. Remove its worktree anyway? A branch with commits is kept.', { exact: true }).waitFor({ timeout: 10000 });
        assert.equal(existsSync(seeded.c.path), true, 'without confirming the worktree stays');
        const removeAnswer = page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith('/api/checkpoints/remove-helper-worktree'));
        await cardC.getByRole('button', { name: 'Remove anyway', exact: true }).click();
        const removed = await (await removeAnswer).json();
        assert.equal(removed.removed, true);
        assert.equal(existsSync(seeded.c.path), false, 'after confirming, the worktree folder is gone');
        assert.equal(git(work, ['branch', '--list', seeded.c.branch]), '', 'a branch without commits goes with its clean worktree');
        await dialog.locator('section[data-helper="helper-c"]').waitFor({ state: 'detached', timeout: 10000 });
        assert.equal(await readFile(join(work, 'app.txt'), 'utf8'), 'one\ntwo\n', 'the main project files were never changed by a helper');
    } finally {
        await browser?.close().catch(() => {});
        await vite?.close().catch(() => {});
        await started.stop();
        if (previousHost === undefined) delete process.env.NOSTROMA_HOST;
        else process.env.NOSTROMA_HOST = previousHost;
    }
});
