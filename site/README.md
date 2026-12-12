# Nostroma website

The English page is `index.html`. It is the source for every other language.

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
node site/build.mjs --extract   # refresh i18n/source.json after English changes
node site/build.mjs --check     # check every language has every key
node site/build.mjs             # write the eight translated pages
```

The English text is the key. If a sentence changes, the old translation no
longer matches. Run `--extract`, update each language file, then `--check`.

Keep product names, commands, paths, version numbers, units and measured
figures unchanged in translations. Translate the prose around inline code, not
the code.

## Deploy

Serve the repository's `site/` folder as a static site. Keep the language
folders next to `index.html`.

Set `SITE_URL` when building to add canonical, absolute `og:url`, absolute
`og:image` and `hreflang` links to each translated page:

```sh
SITE_URL=https://example.com node site/build.mjs
```

The English root is the source and is not rewritten. Without `SITE_URL`, asset
links stay relative and social preview images need the final domain.
