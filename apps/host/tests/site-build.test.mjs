import test from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, resolve, sep } from 'node:path';
import { spawnSync } from 'node:child_process';

const repo = resolve(import.meta.dirname, '..', '..', '..');
const site = join(repo, 'site');
const build = join(site, 'build.mjs');
const appLocales = join(repo, 'apps', 'host', 'src', 'locales');
const appLanguages = ['en', 'zh', 'ja', 'de', 'fr', 'es', 'ru', 'pt', 'ko'];

async function writeAppCatalogCopies(scratch) {
  const target = join(scratch, 'apps', 'host', 'src', 'locales');
  await mkdir(target, { recursive: true });
  await Promise.all(
    appLanguages
      .flatMap((language) => [`${language}.json`, `chat-${language}.json`])
      .map((name) => cp(join(appLocales, name), join(target, name))),
  );
}

const nextPatch = (version) => {
  const parts = version.split('.').map(Number);
  parts[parts.length - 1] += 1;
  return parts.join('.');
};

test('a release bump fails --check until the site is rebuilt, then passes', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'nostroma-site-check-'));
  try {
    await cp(site, join(scratch, 'site'), {
      recursive: true,
      filter(source) {
        const path = relative(site, source).split(sep).join('/');
        return path !== 'assets' && !path.startsWith('assets/');
      },
    });

    const releasePath = join(scratch, 'site', 'release.json');
    const release = JSON.parse(await readFile(releasePath, 'utf8'));

    // The test supplies the one app value the site check reads.
    await mkdir(join(scratch, 'apps', 'host'), { recursive: true });
    await writeFile(
      join(scratch, 'apps', 'host', 'package.json'),
      JSON.stringify({ version: release.nextVersion }) + '\n',
    );
    await writeAppCatalogCopies(scratch);

    const env = { ...process.env };
    delete env.SITE_URL;
    const run = (...args) => spawnSync(process.execPath, [build, ...args], {
      cwd: scratch,
      env,
      encoding: 'utf8',
    });

    const before = run('--check');
    assert.equal(before.status, 0, before.stdout + before.stderr);

    // This is the 0.2.16 -> 0.2.17 case; deriving it keeps the test on the next bump.
    const bumpedVersion = release.version === release.nextVersion ? nextPatch(release.nextVersion) : release.nextVersion;
    const bumpedNext = nextPatch(bumpedVersion);
    await writeFile(
      releasePath,
      JSON.stringify({
        ...release,
        version: bumpedVersion,
        nextVersion: bumpedNext,
        nextPublished: false,
      }, null, 2) + '\n',
    );

    const stale = run('--check');
    assert.equal(stale.status, 1, stale.stdout + stale.stderr);
    assert.match(stale.stdout, /en: site\/index\.html is stale/);
    assert.match(stale.stdout, /es: site\/es\/index\.html is stale/);

    const built = run();
    assert.equal(built.status, 0, built.stdout + built.stderr);
    const html = await readFile(join(scratch, 'site', 'index.html'), 'utf8');
    assert.ok(html.includes(`v${bumpedVersion} ·`), 'the rebuilt page uses the bumped version');

    const after = run('--check');
    assert.equal(after.status, 0, after.stdout + after.stderr);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});

test('download bar, download cards and pending counts follow release.json', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'nostroma-site-release-'));
  try {
    await cp(site, join(scratch, 'site'), {
      recursive: true,
      filter(source) {
        const path = relative(site, source).split(sep).join('/');
        return path !== 'assets' && !path.startsWith('assets/');
      },
    });

    const releasePath = join(scratch, 'site', 'release.json');
    const release = JSON.parse(await readFile(releasePath, 'utf8'));
    let keptPending = false;
    const nextPlatforms = release.platforms.next.map((item) => {
      if (item.status !== 'pending') return item;
      if (!keptPending) {
        keptPending = true;
        return { ...item, packagesToBuild: 1 };
      }
      const { packagesToBuild, ...rest } = item;
      return { ...rest, status: 'built' };
    });

    await writeFile(
      releasePath,
      JSON.stringify(
        {
          ...release,
          prerelease: false,
          windows: { ...release.windows, bytes: 99000000 },
          platforms: { ...release.platforms, next: nextPlatforms },
        },
        null,
        2,
      ) + '\n',
    );

    await mkdir(join(scratch, 'apps', 'host'), { recursive: true });
    await writeFile(
      join(scratch, 'apps', 'host', 'package.json'),
      JSON.stringify({ version: release.nextVersion }) + '\n',
    );
    await writeAppCatalogCopies(scratch);

    const env = { ...process.env };
    delete env.SITE_URL;
    const run = (...args) => spawnSync(process.execPath, [build, ...args], {
      cwd: scratch,
      env,
      encoding: 'utf8',
    });

    const extracted = run('--extract');
    assert.equal(extracted.status, 0, extracted.stdout + extracted.stderr);
    const strings = JSON.parse(await readFile(join(scratch, 'site', 'i18n', 'source.json'), 'utf8'));
    assert.ok(strings.includes('Windows x64 · {{windowsSizeMb}} MB'));
    assert.ok(strings.includes('{{windowsSizeMb}} MB · ↓'));
    assert.ok(strings.includes('Install for your user. No administrator rights required. The current build is Windows x64.'));
    assert.ok(strings.includes('1 package is still to build. The table above lists every pending platform and package.'));
    assert.ok(strings.some((value) => value.startsWith('The public download is 0.2.16. 0.2.17 is the next release: some packages are built and signed, 1 is still to build')));
    assert.ok(!strings.some((value) => /\b1 packages\b|\b1 are still\b/.test(value)));

    // The singular pending strings have no translations yet, but the pages are written first.
    const built = run();
    assert.equal(built.status, 1, built.stdout + built.stderr);
    const html = await readFile(join(scratch, 'site', 'index.html'), 'utf8');
    assert.ok(html.includes('<span class="download-bar__meta">Windows x64 · 99 MB</span>'));
    assert.ok(html.includes('<span class="status-tag">Public</span>'));
    assert.ok(html.includes('<span class="button__meta">99 MB · ↓</span>'));
    assert.ok(html.includes('Install for your user. No administrator rights required. The current build is Windows x64.'));
    assert.ok(html.includes('1 package is still to build.'));
    assert.ok(!html.includes('112 MB'));
    assert.ok(
      html.includes(
        '<meta name="description" content="Run Qwen3.8-Flash-Next, Qwen3.6-35B-A3B and Qwen4-35B-A3B locally: 23 documented packs, your own GGUF files for those models, and API models when you want them. Chat, code, read pictures, run tasks and use tools. Windows 0.2.16 is public.">',
      ),
    );
    assert.ok(html.includes('Local inference <span class="slash">/</span> Public 0.2.16'));
    assert.ok(html.includes('<span class="hero-file__note">Linux is planned for 0.2.17.</span>'));
    assert.ok(html.includes('<dd>0.2.16 <span class="badge-inline">Public</span></dd>'));
    assert.ok(
      html.includes(
        '<p class="mobile-menu__meta">Nostroma 0.2.16 · engine 0.1.62 · Windows x64<br>Linux AppImage planned for 0.2.17</p>',
      ),
    );
    assert.ok(html.includes('<span>Nostroma 0.2.16 · engine 0.1.62 · Public</span>'));
    assert.ok(
      html.includes(
        '<p>The current public build, 0.2.16, is a Windows x64 release with NVIDIA CUDA only. Linux, AMD, Intel Arc and ARM64 packages are planned for 0.2.17. Until then, the releases page is the source of truth.</p>',
      ),
    );
    assert.ok(
      html.includes(
        '<p class="install-intro">The installer carries no engine. On first start, Nostroma downloads the engine for the graphics card it finds, with progress and resume. Then choose a model and chat. 0.2.16 is Windows x64; the Linux and AMD/Intel packages are planned for 0.2.17.</p>',
      ),
    );
    assert.ok(
      html.includes(
        '<p>Windows PowerShell, for release 0.2.16. It needs no administrator rights. The feed is set to the tag for this release. Then check the plan before anything downloads.</p>',
      ),
    );
    const esHtml = await readFile(join(scratch, 'site', 'es', 'index.html'), 'utf8');
    assert.ok(esHtml.includes('<span class="download-bar__meta">Windows x64 · 99 MB</span>'));
    assert.ok(esHtml.includes('<span class="status-tag">Público</span>'));
    assert.ok(esHtml.includes('Público 0.2.16'));
    assert.ok(esHtml.includes('Nostroma 0.2.16 · motor 0.1.62 · Público'));
    assert.ok(esHtml.includes('0.2.16 es para Windows x64;'));
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});

test('--check rejects a relative SITE_URL for canonical and og:image', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'nostroma-site-url-'));
  try {
    await cp(site, join(scratch, 'site'), {
      recursive: true,
      filter(source) {
        const path = relative(site, source).split(sep).join('/');
        return path !== 'assets' && !path.startsWith('assets/');
      },
    });

    const release = JSON.parse(await readFile(join(scratch, 'site', 'release.json'), 'utf8'));
    await mkdir(join(scratch, 'apps', 'host'), { recursive: true });
    await writeFile(
      join(scratch, 'apps', 'host', 'package.json'),
      JSON.stringify({ version: release.nextVersion }) + '\n',
    );
    await writeAppCatalogCopies(scratch);

    const env = { ...process.env, SITE_URL: 'example.com' };
    const run = (...args) => spawnSync(process.execPath, [build, ...args], {
      cwd: scratch,
      env,
      encoding: 'utf8',
    });

    const built = run();
    assert.equal(built.status, 0, built.stdout + built.stderr);

    const checked = run('--check');
    assert.equal(checked.status, 1, checked.stdout + checked.stderr);
    for (const lang of ['en', 'zh', 'ja', 'de', 'fr', 'es', 'ru', 'pt', 'ko']) {
      assert.match(checked.stdout, new RegExp(`${lang}: canonical is not an absolute URL`));
      assert.match(checked.stdout, new RegExp(`${lang}: og:image is not an absolute URL`));
    }
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});

test('--check fails when a Settings or App guide label differs from the app catalog', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'nostroma-site-label-'));
  try {
    await cp(site, join(scratch, 'site'), {
      recursive: true,
      filter(source) {
        const path = relative(site, source).split(sep).join('/');
        return path !== 'assets' && !path.startsWith('assets/');
      },
    });

    const release = JSON.parse(await readFile(join(scratch, 'site', 'release.json'), 'utf8'));
    await mkdir(join(scratch, 'apps', 'host'), { recursive: true });
    await writeFile(
      join(scratch, 'apps', 'host', 'package.json'),
      JSON.stringify({ version: release.nextVersion }) + '\n',
    );
    await writeAppCatalogCopies(scratch);

    const env = { ...process.env };
    delete env.SITE_URL;
    const run = () => spawnSync(process.execPath, [build, '--check'], {
      cwd: scratch,
      env,
      encoding: 'utf8',
    });

    const before = run();
    assert.equal(before.status, 0, before.stdout + before.stderr);

    const localePath = join(scratch, 'apps', 'host', 'src', 'locales', 'es.json');
    const original = await readFile(localePath, 'utf8');
    const catalog = JSON.parse(original);

    for (const [id, wrongLabel, labelName] of [
      ['s1626', 'Configuración', 'Settings'],
      ['s9294', 'Manual de la aplicación', 'App guide'],
    ]) {
      await writeFile(localePath, JSON.stringify({ ...catalog, [id]: wrongLabel }, null, 2) + '\n');
      const checked = run();
      assert.equal(checked.status, 1, checked.stdout + checked.stderr);
      assert.match(checked.stdout, /es: 2 term issues/);
      assert.ok(
        checked.stdout.includes(`expected app label "${wrongLabel}" (${labelName})`),
        checked.stdout,
      );
    }

    await writeFile(localePath, original);
    const after = run();
    assert.equal(after.status, 0, after.stdout + after.stderr);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});
