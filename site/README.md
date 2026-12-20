# Nostroma website

The source is `index.template.html`. The build writes the English page to
`index.html` and the translated pages to `<language>/index.html`. Do not edit
the generated pages by hand.

The one source for the public version, the next version, the engine version,
the download URLs and the SHA-256 values is `release.json`. The template uses
`{{version}}`, `{{nextVersion}}`, `{{engine}}`, `{{repositoryUrl}}`,
`{{windowsSha256}}`, `{{windowsSizeMb}}`, `{{linuxSha256}}`, `{{linuxSizeMb}}`
and `{{linuxUrl}}`; the build fills them in. The fixed download bar and the download cards in the Install section
take the Windows installer size from `windows.bytes` (rounded to MB) and the
state from `prerelease` (`true` is Pre-release, `false` is Public).

Translations live in `i18n/<language>.json`. Each key is the exact English text.
The build script replaces text and translatable attributes, then writes
`<language>/index.html`.

## Languages

`en`, `zh`, `ja`, `de`, `fr`, `es`, `ru`, `pt`, `ko`.

The English page stays at `/`. Every other language has its own folder, for
example `/es/`. Language links go in the header, the mobile menu and the footer.

## Build

The build uses `parse5` from `apps/host/node_modules`.

```sh
node site/build.mjs --extract   # refresh i18n/source.json after template changes
node site/build.mjs --check     # check release.json, the English page and every language
node site/build.mjs             # write the English page and the eight translated pages
```

The check also compares every generated page with the current template and
release data. If a page is stale, run the build. It also verifies product
names, commands, versions, units and the localized app labels in every language
file; the labels come from `apps/host/src/locales`.

The English text is the key. If a sentence changes, the old translation no
longer matches. Run `--extract`, update each language file, then `--check`.

The release status section (`#releases`) is generated from `release.json`. The
published version, next version and engine version are tokens. The build fills
the status cards, summary text, pending counts and platform table from
`platforms.published` and the `platforms.next` list. Each row in
`platforms.next` has a `system`, a `packages` text and a `status` (`built`,
`pending` or `excluded`); a pending row also has `packagesToBuild`. Do not edit
those generated parts in `index.template.html`. The changes list and the rest
of the known limits prose come from `docs/release-notes-<nextVersion>.md`;
update the template for those. Run `--extract` and update translations when new
platform text produces new English sentences.

The build keeps the sentences for both values of `prerelease` in
`source.json`, and the eight language files carry both sets. When you add or
change a sentence that depends on `prerelease`, run
`node site/build.mjs --extract`, add the new English strings to every
`site/i18n/<language>.json`, run `node site/build.mjs` and confirm with
`node site/build.mjs --check`. When you flip `prerelease`, the prepared
sentences are already translated.

## Release guard

`--check` fails when `nextVersion` is marked published but `version` still points
to the previous release. When a release ships, set `nextPublished` to `true`,
run `--check`, and move `version`, the Windows data and the Linux data to the
new release before you publish the site. The check also fails when the app
version is newer than `nextVersion`, when a download URL or SHA-256 value is
missing, or when the template still has a hardcoded release value.

Keep product names, commands, paths, version numbers, units and measured
figures unchanged in translations. Translate the prose around inline code, not
the code.

## Deploy

On a push to `main`, `.github/workflows/site.yml` runs
`node site/build.mjs --check` and copies the public files from `site/` to the
`gh-pages` branch that GitHub Pages serves. The workflow leaves out
`README.md`, `build.mjs`, `index.template.html` and `i18n/`. It publishes
`release.json` so the browser can verify a downloaded file against it.
Do not edit `gh-pages` by hand. Keep the language folders next to `index.html`.

The build uses `https://earenbaz80.github.io/Nostroma` for canonical,
absolute `og:url`, absolute `og:image` and `hreflang` links. Set `SITE_URL` for
another domain:

```sh
SITE_URL=https://example.com node site/build.mjs
```

The English root is generated from `index.template.html`.
