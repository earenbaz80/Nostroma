#!/usr/bin/env node
/*
 * Build the language pages from site/index.html.
 *
 * The English page is the source of truth. Each language file in site/i18n
 * maps one exact English string to one translated string. Strings are matched
 * by their trimmed, whitespace-normalised text, so the HTML keeps its markup
 * and the translations stay easy to review.
 *
 * Usage:
 *   node site/build.mjs --extract   Write site/i18n/source.json.
 *   node site/build.mjs             Build the eight language pages.
 *   node site/build.mjs --check     Check that every language covers the source.
 *
 * Set SITE_URL=https://example.com to add canonical, og:url, absolute image
 * URLs and hreflang links. Without it those tags are omitted.
 */
import { parse, serialize } from "../apps/host/node_modules/parse5/dist/index.js";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve("site");
const sourcePath = path.join(root, "index.html");
const i18nDir = path.join(root, "i18n");
const siteUrl = (process.env.SITE_URL || "").replace(/\/+$/, "");

const languages = [
  { code: "en", htmlLang: "en", locale: "en_US", name: "English" },
  { code: "zh", htmlLang: "zh-CN", locale: "zh_CN", name: "中文（简体）" },
  { code: "ja", htmlLang: "ja", locale: "ja_JP", name: "日本語" },
  { code: "de", htmlLang: "de", locale: "de_DE", name: "Deutsch" },
  { code: "fr", htmlLang: "fr", locale: "fr_FR", name: "Français" },
  { code: "es", htmlLang: "es", locale: "es_ES", name: "Español" },
  { code: "ru", htmlLang: "ru", locale: "ru_RU", name: "Русский" },
  { code: "pt", htmlLang: "pt", locale: "pt_BR", name: "Português" },
  { code: "ko", htmlLang: "ko", locale: "ko_KR", name: "한국어" },
];

const skipTags = new Set(["script", "style", "svg", "pre", "code"]);
const translatableAttrs = new Set([
  "alt",
  "aria-label",
  "title",
  "placeholder",
  "data-menu-open-label",
  "data-menu-close-label",
  "data-menu-open-aria",
  "data-menu-close-aria",
  "data-copy-ok",
  "data-copy-fail",
]);
const metaContentKeys = new Set(["description", "og:title", "og:description"]);

const normalise = (value) => value.replace(/\s+/g, " ").trim();
const hasLetter = (value) => /\p{L}/u.test(value);
const cssString = (value) => `'${String(value).replace(/\\/g, "\\\\").replace(/'/g, "\\'").replace(/\n/g, " ")}'`;

function attr(node, name) {
  return node.attrs?.find((item) => item.name === name)?.value;
}

function setAttr(node, name, value) {
  const item = node.attrs?.find((entry) => entry.name === name);
  if (item) item.value = value;
  else {
    node.attrs = node.attrs || [];
    node.attrs.push({ name, value });
  }
}

function removeAttr(node, name) {
  if (node.attrs) node.attrs = node.attrs.filter((entry) => entry.name !== name);
}

function walk(node, options, visit) {
  if (node.tagName && skipTags.has(node.tagName)) return;
  visit(node, options);
  const skipText = options.skipText || (node.attrs && node.attrs.some((entry) => entry.name === "data-no-translate"));
  for (const child of node.childNodes || []) walk(child, { ...options, skipText }, visit);
}

function translatableAttribute(node, entry) {
  if (translatableAttrs.has(entry.name)) return true;
  if (node.tagName === "meta" && entry.name === "content") {
    const key = attr(node, "name") || attr(node, "property");
    return metaContentKeys.has(key);
  }
  return false;
}

function extract() {
  const doc = parse(fs.readFileSync(sourcePath, "utf8"));
  const strings = new Set();
  walk(doc, { skipText: false }, (node, options) => {
    for (const entry of node.attrs || []) {
      if (!translatableAttribute(node, entry)) continue;
      const value = normalise(entry.value);
      if (hasLetter(value)) strings.add(value);
    }
    if (node.nodeName === "#text" && !options.skipText) {
      const value = normalise(node.value);
      if (hasLetter(value)) strings.add(value);
    }
  });
  fs.mkdirSync(i18nDir, { recursive: true });
  fs.writeFileSync(
    path.join(i18nDir, "source.json"),
    JSON.stringify([...strings].sort((a, b) => a.localeCompare(b)), null, 2) + "\n",
    "utf8",
  );
  console.log(`Wrote ${strings.size} strings to site/i18n/source.json`);
}

function translateValue(value, dictionary, missing) {
  const match = value.match(/^(\s*)([\s\S]*?)(\s*)$/);
  if (!match) return value;
  const core = normalise(match[2]);
  if (!core || !hasLetter(core)) return value;
  const translated = dictionary[core];
  if (!translated) {
    missing.add(core);
    return value;
  }
  return match[1] + translated + match[3];
}

function translateDocument(doc, dictionary, missing) {
  walk(doc, { skipText: false }, (node, options) => {
    for (const entry of node.attrs || []) {
      if (!translatableAttribute(node, entry)) continue;
      entry.value = translateValue(entry.value, dictionary, missing);
    }
    if (node.nodeName === "#text" && !options.skipText) {
      node.value = translateValue(node.value, dictionary, missing);
    }
  });
}

function prefixAssets(node, prefix) {
  if (!node.attrs) return;
  for (const entry of node.attrs) {
    if (entry.name !== "src" && entry.name !== "href" && entry.name !== "content") continue;
    if (entry.value === "styles.css" || entry.value === "script.js" || entry.value.startsWith("assets/")) {
      entry.value = prefix + entry.value;
    }
  }
}

function languageLinks(rootNode, lang, prefix) {
  for (const select of findAll(rootNode, (node) => node.tagName === "select" && attr(node, "data-language") !== undefined)) {
    for (const option of select.childNodes || []) {
      if (option.tagName !== "option") continue;
      const value = attr(option, "value") || "";
      setAttr(option, "value", value === "./" ? prefix : prefix + value);
      if (value === `${lang.code}/` || (lang.code === "en" && value === "./")) setAttr(option, "selected", "");
      else removeAttr(option, "selected");
    }
  }

  for (const link of findAll(rootNode, (node) => node.tagName === "a" && attr(node, "hreflang") !== undefined)) {
    const value = attr(link, "href") || "";
    setAttr(link, "href", value === "./" ? prefix : prefix + value);
    if (value === `${lang.code}/` || (lang.code === "en" && value === "./")) setAttr(link, "aria-current", "page");
    else removeAttr(link, "aria-current");
  }
}

function findAll(node, predicate, out = []) {
  if (predicate(node)) out.push(node);
  for (const child of node.childNodes || []) findAll(child, predicate, out);
  return out;
}

function addHeadTags(doc, lang) {
  const head = findAll(doc, (node) => node.tagName === "head")[0];
  if (!head) return;
  const append = (tagName, attrs) => {
    head.childNodes.push({ nodeName: tagName, tagName, attrs, namespaceURI: "http://www.w3.org/1999/xhtml", childNodes: [], parentNode: head });
  };

  const locale = findAll(head, (node) => node.tagName === "meta" && attr(node, "property") === "og:locale")[0];
  if (locale) setAttr(locale, "content", lang.locale);
  for (const other of languages.filter((item) => item.code !== lang.code)) {
    append("meta", [
      { name: "property", value: "og:locale:alternate" },
      { name: "content", value: other.locale },
    ]);
  }

  if (siteUrl) {
    const base = `${siteUrl}/`;
    const target = lang.code === "en" ? base : `${base}${lang.code}/`;
    append("link", [
      { name: "rel", value: "canonical" },
      { name: "href", value: target },
    ]);
    append("meta", [
      { name: "property", value: "og:url" },
      { name: "content", value: target },
    ]);
    for (const item of languages) {
      append("link", [
        { name: "rel", value: "alternate" },
        { name: "hreflang", value: item.htmlLang },
        { name: "href", value: item.code === "en" ? base : `${base}${item.code}/` },
      ]);
    }
    append("link", [
      { name: "rel", value: "alternate" },
      { name: "hreflang", value: "x-default" },
      { name: "href", value: base },
    ]);
    const image = findAll(head, (node) => node.tagName === "meta" && attr(node, "property") === "og:image")[0];
    if (image) setAttr(image, "content", `${base}assets/images/app-chat.png`);
  }
}

function buildLanguage(lang) {
  const dictionary = JSON.parse(fs.readFileSync(path.join(i18nDir, `${lang.code}.json`), "utf8"));
  const doc = parse(fs.readFileSync(sourcePath, "utf8"));
  const missing = new Set();
  const html = findAll(doc, (node) => node.tagName === "html")[0];
  setAttr(html, "lang", lang.htmlLang);
  setAttr(
    html,
    "style",
    `--label-memory: ${cssString(dictionary.Memory || "Memory")}; --label-download: ${cssString(dictionary.Download || "Download")};`,
  );
  translateDocument(doc, dictionary, missing);

  const prefix = "../";
  for (const node of findAll(doc, (node) => node.attrs?.some((entry) => ["src", "href", "content"].includes(entry.name)))) {
    prefixAssets(node, prefix);
  }
  languageLinks(doc, lang, prefix);
  addHeadTags(doc, lang);

  const output = path.join(root, lang.code, "index.html");
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, serialize(doc, { scriptingEnabled: false }), "utf8");
  return missing;
}

function checkLanguage(lang) {
  const source = JSON.parse(fs.readFileSync(path.join(i18nDir, "source.json"), "utf8"));
  const dictionary = JSON.parse(fs.readFileSync(path.join(i18nDir, `${lang.code}.json`), "utf8"));
  const missing = source.filter((key) => !dictionary[key]);
  const extra = Object.keys(dictionary).filter((key) => !source.includes(key));
  if (missing.length || extra.length) {
    console.log(`${lang.code}: ${missing.length} missing, ${extra.length} extra`);
    for (const key of missing) console.log(`  missing: ${JSON.stringify(key)}`);
    for (const key of extra) console.log(`  extra:   ${JSON.stringify(key)}`);
    return false;
  }
  console.log(`${lang.code}: ${source.length} strings`);
  return true;
}

if (process.argv.includes("--extract")) {
  extract();
  process.exit(0);
}

if (process.argv.includes("--check")) {
  let ok = true;
  for (const lang of languages.filter((item) => item.code !== "en")) ok = checkLanguage(lang) && ok;
  process.exit(ok ? 0 : 1);
}

let ok = true;
for (const lang of languages.filter((item) => item.code !== "en")) {
  const missing = buildLanguage(lang);
  if (missing.size) {
    ok = false;
    console.log(`${lang.code}: ${missing.size} untranslated strings`);
    for (const key of [...missing].slice(0, 20)) console.log(`  ${JSON.stringify(key)}`);
  } else {
    console.log(`${lang.code}: built`);
  }
}
process.exit(ok ? 0 : 1);
