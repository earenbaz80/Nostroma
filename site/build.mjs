#!/usr/bin/env node
/*
 * Build the website from site/index.template.html and site/release.json.
 *
 * release.json is the one source for the public version, the next version,
 * the engine version, the download URLs and the SHA-256 values. The template
 * uses {{version}}, {{nextVersion}}, {{engine}}, {{repositoryUrl}},
 * {{windowsSha256}} and {{linuxUrl}}; this script fills them in.
 *
 * The English page is generated too. Each language file in site/i18n maps one
 * exact English string to one translated string. Strings are matched by their
 * trimmed, whitespace-normalised text.
 *
 * Usage:
 *   node site/build.mjs --extract   Write site/i18n/source.json.
 *   node site/build.mjs             Build the English page and the eight language pages.
 *   node site/build.mjs --check     Check the release data, source strings and
 *                                   the generated English and language pages.
 *
 * The canonical, og:url, absolute image and hreflang links use the GitHub
 * Pages address by default. Set SITE_URL=https://example.com for another
 * domain.
 */
import { parse, serialize } from "../apps/host/node_modules/parse5/dist/index.js";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve("site");
const sourcePath = path.join(root, "index.template.html");
const releasePath = path.join(root, "release.json");
const i18nDir = path.join(root, "i18n");
const defaultSiteUrl = "https://earenbaz80.github.io/Nostroma";
const siteUrl = (process.env.SITE_URL || defaultSiteUrl).replace(/\/+$/, "");

// The version values that the current template was written with. They let the
// build translate existing strings before release.json changes the numbers.
const SOURCE_RELEASE = {
  version: "0.2.16",
  nextVersion: "0.2.17",
  engine: "0.1.62",
};

const platformStates = new Set(["built", "pending", "excluded"]);
const platformStatusLabels = {
  built: "Built, not published",
  pending: "Still to build",
  excluded: "Not included",
};
const platformStatusClasses = { built: "built", pending: "wait", excluded: "out" };
const releaseStatusLabelKeys = [
  "Built, not published",
  "Public",
  "Not published",
  "Still to build",
  "Not included",
];

const languages = [
  { code: "en", htmlLang: "en", locale: "en_US" },
  { code: "zh", htmlLang: "zh-CN", locale: "zh_CN" },
  { code: "ja", htmlLang: "ja", locale: "ja_JP" },
  { code: "de", htmlLang: "de", locale: "de_DE" },
  { code: "fr", htmlLang: "fr", locale: "fr_FR" },
  { code: "es", htmlLang: "es", locale: "es_ES" },
  { code: "ru", htmlLang: "ru", locale: "ru_RU" },
  { code: "pt", htmlLang: "pt", locale: "pt_BR" },
  { code: "ko", htmlLang: "ko", locale: "ko_KR" },
];
const translatedLanguages = languages.filter((item) => item.code !== "en");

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
const semver = /^\d+\.\d+\.\d+$/;
const sha256 = /^[a-f0-9]{64}$/;
const repositoryName = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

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

function walkAll(node, visit) {
  visit(node);
  for (const child of node.childNodes || []) walkAll(child, visit);
}

function isCodeComment(node) {
  if (node.tagName !== "span") return false;
  const classes = (attr(node, "class") || "").split(/\s+/);
  if (!classes.includes("comment")) return false;
  let parent = node.parentNode;
  while (parent) {
    if (parent.tagName === "pre") return true;
    parent = parent.parentNode;
  }
  return false;
}

function translatableAttribute(node, entry) {
  if (translatableAttrs.has(entry.name)) return true;
  if (node.tagName === "meta" && entry.name === "content") {
    const key = attr(node, "name") || attr(node, "property");
    return metaContentKeys.has(key);
  }
  return false;
}

function compareVersion(a, b) {
  const left = a.split(".").map(Number);
  const right = b.split(".").map(Number);
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const difference = (left[index] || 0) - (right[index] || 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

function loadRelease() {
  const fail = (message) => {
    throw new Error(`release.json: ${message}`);
  };
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(releasePath, "utf8"));
  } catch (error) {
    fail(error.message);
  }

  for (const key of ["version", "nextVersion", "engine"]) {
    if (!semver.test(raw[key] || "")) fail(`${key} must look like 0.0.0`);
  }
  if (typeof raw.nextPublished !== "boolean") fail("nextPublished must be true or false");
  if (typeof raw.prerelease !== "boolean") fail("prerelease must be true or false");
  if (!repositoryName.test(raw.repository || "")) fail("repository must look like owner/name");

  for (const platform of ["windows", "linux"]) {
    const item = raw[platform];
    if (!item || !Number.isInteger(item.bytes) || item.bytes <= 0) fail(`${platform}.bytes must be a positive integer`);
    if (!sha256.test(item.sha256 || "")) fail(`${platform}.sha256 must be 64 lowercase hex characters`);
  }

  const platforms = raw.platforms;
  if (!platforms || typeof platforms !== "object" || Array.isArray(platforms)) {
    fail("platforms must be an object");
  }
  if (typeof platforms.published !== "string" || !platforms.published.trim()) {
    fail("platforms.published must be a non-empty string");
  }
  if (!Array.isArray(platforms.next) || !platforms.next.length) {
    fail("platforms.next must be a non-empty list");
  }
  platforms.next.forEach((item, index) => {
    const where = `platforms.next[${index}]`;
    if (!item || typeof item !== "object" || Array.isArray(item)) fail(`${where} must be an object`);
    if (typeof item.system !== "string" || !item.system.trim()) fail(`${where}.system must be a non-empty string`);
    if (typeof item.packages !== "string" || !item.packages.trim()) fail(`${where}.packages must be a non-empty string`);
    if (!platformStates.has(item.status)) fail(`${where}.status must be built, pending or excluded`);
    if (item.status === "pending") {
      if (!Number.isInteger(item.packagesToBuild) || item.packagesToBuild <= 0) {
        fail(`${where}.packagesToBuild must be a positive integer for a pending platform`);
      }
    } else if (item.packagesToBuild !== undefined) {
      fail(`${where}.packagesToBuild is only allowed on pending platforms`);
    }
  });

  const base = `https://github.com/${raw.repository}`;
  const linuxUrl = raw.nextPublished
    ? `${base}/releases/download/v${raw.nextVersion}/Nostroma-${raw.nextVersion}-linux-x86_64.AppImage`
    : `${base}/releases`;

  return {
    ...raw,
    base,
    windowsUrl: `${base}/releases/download/v${raw.version}/Nostroma-${raw.version}-windows-x64-setup.exe`,
    checksumsUrl: `${base}/releases/download/v${raw.version}/SHA256SUMS.txt`,
    notesUrl: `${base}/releases/tag/v${raw.version}`,
    linuxUrl,
  };
}

function windowsSizeMb(release) {
  return String(Math.round(release.windows.bytes / 1e6));
}

function linuxSizeMb(release) {
  return String(Math.round(release.linux.bytes / 1e6));
}

function releaseTokens(release) {
  return {
    version: release.version,
    nextVersion: release.nextVersion,
    engine: release.engine,
    repositoryUrl: release.base,
    windowsSha256: release.windows.sha256,
    windowsSizeMb: windowsSizeMb(release),
    linuxSha256: release.linux.sha256,
    linuxSizeMb: linuxSizeMb(release),
    linuxUrl: release.linuxUrl,
  };
}

function replaceTokens(value, tokens) {
  return value.replace(/\{\{([a-zA-Z0-9]+)\}\}/g, (match, key) =>
    Object.prototype.hasOwnProperty.call(tokens, key) ? tokens[key] : match,
  );
}

function materializeSource(value) {
  return replaceTokens(value, SOURCE_RELEASE);
}

const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const sourceVersionPattern = new RegExp(
  [SOURCE_RELEASE.version, SOURCE_RELEASE.nextVersion, SOURCE_RELEASE.engine].map(escapeRegExp).join("|"),
  "g",
);

function replaceSourceVersions(value, release) {
  const map = new Map([
    [SOURCE_RELEASE.version, release.version],
    [SOURCE_RELEASE.nextVersion, release.nextVersion],
    [SOURCE_RELEASE.engine, release.engine],
  ]);
  return value.replace(sourceVersionPattern, (match) => map.get(match) || match);
}

function applyRelease(doc, release) {
  const tokens = releaseTokens(release);
  walkAll(doc, (node) => {
    if (node.nodeName === "#text") {
      node.value = replaceTokens(replaceSourceVersions(node.value, release), tokens);
    }
    for (const entry of node.attrs || []) {
      entry.value = replaceTokens(replaceSourceVersions(entry.value, release), tokens);
    }
  });
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function pendingPackageCount(release) {
  return release.platforms.next.reduce(
    (total, item) => total + (item.status === "pending" ? item.packagesToBuild : 0),
    0,
  );
}

function joinList(items) {
  if (items.length <= 1) return items[0] || "";
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

function stillToBuildText(pending) {
  if (pending === 0) return "No packages are still to build.";
  if (pending === 1) return "1 package is still to build.";
  return `${pending} packages are still to build.`;
}

function releaseStateLabel(release) {
  return release.prerelease ? "Pre-release" : "Public";
}

function downloadBarMetaText(release) {
  return release.prerelease
    ? "Windows x64 pre-release · {{windowsSizeMb}} MB"
    : "Windows and Linux installers";
}

function windowsDownloadCopyText(release) {
  return release.prerelease
    ? "Install for your user. No administrator rights required. The current build is a Windows x64 pre-release."
    : "Install for your user. No administrator rights required. The current build is Windows x64.";
}

function windowsButtonMetaText() {
  return "{{windowsSizeMb}} MB · ↓";
}

function heroStateText(release) {
  return release.prerelease ? "Pre-release {{version}}" : "Public {{version}}";
}

function heroFileNoteText(release) {
  return release.prerelease
    ? "Pre-release. Linux is planned for {{nextVersion}}."
    : "Linux AppImage also available.";
}

function mobileMenuMetaText(release) {
  return release.prerelease
    ? "Nostroma {{version}} · engine {{engine}} · Windows x64 pre-release"
    : "Nostroma {{version}} · engine {{engine}} · Windows x64 and Linux x86_64";
}

function footerMetaText(release) {
  return `Nostroma {{version}} · engine {{engine}} · ${releaseStateLabel(release)}`;
}

function faqBuildText(release) {
  return release.prerelease
    ? "The current public build, {{version}}, is a Windows x64 pre-release with NVIDIA CUDA only. Linux, AMD, Intel Arc and ARM64 packages are planned for {{nextVersion}}. Until then, the releases page is the source of truth."
    : "The current public build, {{version}}, ships Windows x64 and Linux x86_64 installers, with NVIDIA CUDA, AMD HIP and Intel Arc engines. The Linux ARM64 Control package and engine are still to build.";
}

function installIntroText(release) {
  return release.prerelease
    ? "The installer carries no engine. On first start, Nostroma downloads the engine for the graphics card it finds, with progress and resume. Then choose a model and chat. {{version}} is a Windows x64 pre-release; the Linux and AMD/Intel packages are planned for {{nextVersion}}."
    : "The installer carries no engine. On first start, Nostroma downloads the engine for the graphics card it finds, with progress and resume. Then choose a model and chat. {{version}} ships Windows x64 and Linux x86_64 installers.";
}

function installTerminalNoteText(release) {
  return release.prerelease
    ? "Windows PowerShell, for release {{version}}. It needs no administrator rights. The feed is set to the tag because {{version}} is a pre-release. Then check the plan before anything downloads."
    : "Windows PowerShell, for release {{version}}. It needs no administrator rights. The feed is set to the tag for this release. Then check the plan before anything downloads.";
}

function metaDescriptionText(release) {
  const platform = release.prerelease ? "Windows pre-release {{version}}" : "Windows and Linux {{version}} are public";
  return `Free and open source: desktop app, terminal and engine for large Qwen models on hardware you own, using GPU, RAM and SSD together. No account and no per-token bill for local inference. ${platform}.`;
}

function metaDescriptionHtml(release, dictionary, missing) {
  const content = escapeHtml(localizedReleaseText(metaDescriptionText(release), release, dictionary, missing));
  return `<meta name="description" content="${content}">`;
}

function releaseHeadlineText(release) {
  const pending = pendingPackageCount(release);
  if (release.nextPublished && release.version === release.nextVersion) {
    return "The current public download is {{version}}. Platform details and known limits are below.";
  }
  if (release.nextPublished) {
    return "The public download is {{version}}. {{nextVersion}} is published and listed below.";
  }
  if (pending === 0) {
    return "The public download is {{version}}. {{nextVersion}} is the next release: every package is built and signed, and none are published yet.";
  }
  const remaining = pending === 1 ? "1 is still to build" : `${pending} are still to build`;
  return `The public download is {{version}}. {{nextVersion}} is the next release: some packages are built and signed, ${remaining}, and none are published yet.`;
}

function nextCardCopyText(release) {
  if (release.nextPublished && release.version === release.nextVersion) {
    return "This is the current public release. Download it from the install section above.";
  }
  const pending = pendingPackageCount(release);
  const built = release.platforms.next
    .filter((item) => item.status === "built")
    .map((item) => item.system);
  if (!built.length) return `No package is built yet. ${stillToBuildText(pending)}`;
  return `Built and signed for ${joinList(built)}. ${stillToBuildText(pending)}`;
}

function systemsIntroText(release) {
  if (release.nextPublished && release.version === release.nextVersion) {
    return "Built files are part of the current public release, {{version}}.";
  }
  if (release.nextPublished) {
    return "Built files are part of {{nextVersion}}. The current download is {{version}}.";
  }
  return "Built files are not public yet. The current download stays on {{version}}.";
}

function limitPublishedText(release) {
  if (release.nextPublished && release.version === release.nextVersion) {
    return "The current public release is {{version}}. Open the releases page for every file.";
  }
  if (release.nextPublished) {
    return "{{nextVersion}} is published. Open the releases page to download it.";
  }
  return "{{nextVersion}} is not published yet. No {{nextVersion}} file can be downloaded.";
}

function limitPendingText(release) {
  const pending = pendingPackageCount(release);
  if (pending === 0) return "No packages are still to build.";
  if (pending === 1) return "1 package is still to build. The table above lists every pending platform and package.";
  return `${pending} packages are still to build. The table above lists every pending platform and package.`;
}

function localizedReleaseText(value, release, dictionary, missing) {
  const source = replaceTokens(value, SOURCE_RELEASE);
  const translated = dictionary ? translateValue(source, dictionary, missing) : source;
  return replaceTokens(replaceSourceVersions(translated, release), releaseTokens(release));
}

function nextStatusTagHtml(release, dictionary, missing) {
  const label = release.nextPublished ? "Public" : "Not published";
  const tone = release.nextPublished ? "public" : "wait";
  const text = localizedReleaseText(label, release, dictionary, missing);
  return `<span class="release-tag release-tag--${tone}">${escapeHtml(text)}</span>`;
}

function renderPlatformRows(release, dictionary, missing) {
  const rows = release.platforms.next.map((item) => {
    const label = release.nextPublished && item.status === "built" ? "Public" : platformStatusLabels[item.status];
    const tone = platformStatusClasses[item.status];
    const system = escapeHtml(localizedReleaseText(item.system, release, dictionary, missing));
    const packages = escapeHtml(localizedReleaseText(item.packages, release, dictionary, missing));
    const status = escapeHtml(localizedReleaseText(label, release, dictionary, missing));
    return `<article class="release-system" role="row" data-reveal>
            <span class="release-system__name" role="cell">${system}</span>
            <span class="release-system__packages" role="cell">${packages}</span>
            <span class="release-system__state" role="cell"><span class="release-tag release-tag--${tone}">${status}</span></span>
          </article>`;
  });
  return rows.join("\n          ");
}

function fillReleaseStatus(html, release, dictionary, missing) {
  const text = (value) => escapeHtml(localizedReleaseText(value, release, dictionary, missing));
  const replacements = {
    "<!-- release:summary -->": text(releaseHeadlineText(release)),
    "<!-- release:published-copy -->": text(release.platforms.published),
    "<!-- release:next-tag -->": nextStatusTagHtml(release, dictionary, missing),
    "<!-- release:next-copy -->": text(nextCardCopyText(release)),
    "<!-- release:download-bar-meta -->": text(downloadBarMetaText(release)),
    "<!-- release:windows-state -->": text(releaseStateLabel(release)),
    "<!-- release:windows-copy -->": text(windowsDownloadCopyText(release)),
    "<!-- release:windows-button-meta -->": text(windowsButtonMetaText()),
    "<!-- release:state-label -->": text(releaseStateLabel(release)),
    "<!-- release:hero-state -->": text(heroStateText(release)),
    "<!-- release:hero-file-note -->": text(heroFileNoteText(release)),
    "<!-- release:mobile-meta -->": text(mobileMenuMetaText(release)),
    "<!-- release:footer-meta -->": text(footerMetaText(release)),
    "<!-- release:faq-build -->": text(faqBuildText(release)),
    "<!-- release:install-intro -->": text(installIntroText(release)),
    "<!-- release:install-terminal-note -->": text(installTerminalNoteText(release)),
    "<!-- release:meta-description -->": metaDescriptionHtml(release, dictionary, missing),
    "<!-- release:systems-intro -->": text(systemsIntroText(release)),
    "<!-- release:platform-rows -->": renderPlatformRows(release, dictionary, missing),
    "<!-- release:limit-published -->": text(limitPublishedText(release)),
    "<!-- release:limit-pending -->": text(limitPendingText(release)),
  };
  return html.replace(/<!-- release:[a-z-]+ -->/g, (match) => replacements[match] ?? match);
}

function releaseStringsFor(release) {
  const strings = new Set();
  const add = (value) => {
    const normalized = normalise(replaceTokens(value, SOURCE_RELEASE));
    if (hasLetter(normalized)) strings.add(normalized);
  };
  add(release.platforms.published);
  for (const item of release.platforms.next) {
    add(item.system);
    add(item.packages);
  }
  for (const label of releaseStatusLabelKeys) add(label);
  add(releaseStateLabel(release));
  add(downloadBarMetaText(release));
  add(windowsDownloadCopyText(release));
  add(windowsButtonMetaText());
  add(heroStateText(release));
  add(heroFileNoteText(release));
  add(mobileMenuMetaText(release));
  add(footerMetaText(release));
  add(faqBuildText(release));
  add(installIntroText(release));
  add(installTerminalNoteText(release));
  add(metaDescriptionText(release));
  add(releaseHeadlineText(release));
  add(nextCardCopyText(release));
  add(systemsIntroText(release));
  add(limitPublishedText(release));
  add(limitPendingText(release));
  return strings;
}

function releaseStatusStrings(release) {
  const strings = new Set();
  for (const prerelease of [true, false]) {
    for (const value of releaseStringsFor({ ...release, prerelease })) strings.add(value);
  }
  return strings;
}

function extract() {
  const release = loadRelease();
  const doc = parse(materializeSource(fs.readFileSync(sourcePath, "utf8")));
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
  for (const node of findAll(doc, isCodeComment)) {
    for (const child of node.childNodes || []) {
      if (child.nodeName !== "#text") continue;
      const value = normalise(child.value);
      if (hasLetter(value)) strings.add(value);
    }
  }
  for (const value of releaseStatusStrings(release)) strings.add(value);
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
  for (const node of findAll(doc, isCodeComment)) {
    for (const child of node.childNodes || []) {
      if (child.nodeName === "#text") child.value = translateValue(child.value, dictionary, missing);
    }
  }
}

function prefixSrcset(value, prefix) {
  return value
    .split(",")
    .map((part) => {
      const [url, ...descriptor] = part.trim().split(/\s+/);
      const next = url.startsWith("assets/") ? prefix + url : url;
      return [next, ...descriptor].join(" ");
    })
    .join(", ");
}

function prefixAssets(node, prefix) {
  if (!node.attrs) return;
  for (const entry of node.attrs) {
    if (entry.name === "srcset" || entry.name === "imagesrcset") {
      entry.value = prefixSrcset(entry.value, prefix);
      continue;
    }
    if (entry.name !== "src" && entry.name !== "href" && entry.name !== "content") continue;
    if (
      entry.value === "styles.css" ||
      entry.value === "script.js" ||
      entry.value === "release.json" ||
      entry.value.startsWith("assets/")
    ) {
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

function renderEnglish(release) {
  const template = fillReleaseStatus(fs.readFileSync(sourcePath, "utf8"), release, null, null);
  const doc = parse(replaceTokens(template, releaseTokens(release)));
  addHeadTags(doc, languages[0]);
  return serialize(doc, { scriptingEnabled: false });
}

function renderLanguage(lang, release) {
  const dictionary = JSON.parse(fs.readFileSync(path.join(i18nDir, `${lang.code}.json`), "utf8"));
  const doc = parse(materializeSource(fs.readFileSync(sourcePath, "utf8")));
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
  for (const node of findAll(doc, (node) => node.attrs?.some((entry) => ["src", "href", "content", "srcset", "imagesrcset"].includes(entry.name)))) {
    prefixAssets(node, prefix);
  }
  languageLinks(doc, lang, prefix);
  addHeadTags(doc, lang);
  applyRelease(doc, release);

  const serialized = serialize(doc, { scriptingEnabled: false });
  return { html: fillReleaseStatus(serialized, release, dictionary, missing), missing };
}

function buildLanguage(lang, release) {
  const { html, missing } = renderLanguage(lang, release);
  const output = path.join(root, lang.code, "index.html");
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, html, "utf8");
  return missing;
}

const appLocalesDir = path.resolve("apps/host/src/locales");
const appCatalogCache = new Map();
const matchText = (value) => value.replace(/\s+/g, " ").trim().toLowerCase();

function matchesOf(value, pattern) {
  const flags = pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`;
  return [...value.matchAll(new RegExp(pattern.source, flags))];
}

function countMatches(value, pattern) {
  return matchesOf(value, pattern).length;
}

function includesText(value, expected) {
  return matchText(value).includes(matchText(expected));
}

const productRules = [
  { name: "Nostroma" },
  { name: "Nono" },
  { name: "Qwen" },
  { name: "Qwen3.8-Flash-Next" },
  { name: "Qwen3.6-35B-A3B" },
  { name: "Qwen4" },
  { name: "Qwen4-35B-A3B" },
  { name: "Qwen-Image-2.1-Turbo" },
  { name: "Qwen3.6" },
  { name: "Qwen3.8" },
  { name: "Gyro" },
  { name: "Gyro-S" },
  { name: "Gyro-M" },
  { name: "ISTA-DASLab" },
  { name: "Unsloth" },
  { name: "OrcaRouter" },
  { name: "Workbench" },
  { name: "NVFP4" },
  { name: "NVFP4-NVIDIA" },
  { name: "NVFP4-QAD" },
  { name: "Swift 1.5" },
  { name: "E-ink", pattern: /E-ink/i },
  { name: "Norton Commander" },
  { name: "NVIDIA" },
  { name: "AMD" },
  { name: "Intel Arc", pattern: /Intel[\s-]Arc/ },
  { name: "Windows" },
  { name: "Linux" },
  { name: "macOS" },
  { name: "ARM64" },
  { name: "GitHub" },
  { name: "Claude Code" },
  { name: "Codex CLI" },
  { name: "OpenCode" },
  { name: "oh-my-pi" },
  { name: "pi.dev" },
  { name: "Hermes Agent" },
  { name: "OpenClaw" },
  { name: "DeepSeek Harness" },
  { name: "AppImage" },
  { name: "Docker" },
  { name: "CUDA" },
  { name: "HIP" },
  { name: "SYCL" },
  { name: "Metal" },
  { name: "GGUF" },
  { name: "MCP" },
  { name: "API" },
  { name: "OpenAI" },
  { name: "Anthropic" },
  { name: "PCIe" },
  { name: "R9700" },
  { name: "RTX 20" },
  { name: "RTX 3060" },
  { name: "RTX 50", pattern: /RTX[\s-]50/ },
].map((rule) => {
  const sourcePattern = new RegExp(`(?<![\\w-])${escapeRegExp(rule.name)}(?![\\w-])`, "g");
  const targetPattern = rule.pattern
    ? new RegExp(rule.pattern.source, rule.pattern.flags.includes("g") ? rule.pattern.flags : `${rule.pattern.flags}g`)
    : new RegExp(escapeRegExp(rule.name), "g");
  return { ...rule, sourcePattern, targetPattern };
});

const commandPattern = /\bnostroma(?:\s+[a-z][a-z0-9-]*)?/g;
const flagPattern = /(?<![\w-])--[a-z][a-z0-9-]*/g;
const versionPattern = /(?<![A-Za-z0-9_.])v?\d+\.\d+\.\d+(?![A-Za-z0-9_])(?!\.\d)/g;
const unitRules = [
  { unit: "GiB", sourcePattern: /(?<![A-Za-z])GiB(?![A-Za-z])/g, forms: { ru: "ГиБ" } },
  { unit: "GB", sourcePattern: /(?<![A-Za-z])GB(?![A-Za-z])/g, forms: { ru: "ГБ" } },
  { unit: "MB", sourcePattern: /(?<![A-Za-z])MB(?![A-Za-z])/g, forms: { ru: "МБ" } },
  {
    unit: "tokens/s",
    sourcePattern: /(?<![A-Za-z])tokens\/s(?![A-Za-z])/g,
    forms: { de: "Tokens/s", ja: "トークン/秒", ko: "토큰/초", ru: "токенов/с" },
  },
  { unit: "%", sourcePattern: /%/g, forms: {} },
];

function unitTargetPattern(form, literalPercent) {
  if (literalPercent) return /%/g;
  const letters = /[А-Яа-яЁё]/.test(form) ? "A-Za-zА-Яа-яЁё" : "A-Za-z";
  return new RegExp(`(?<![${letters}])${escapeRegExp(form)}(?![${letters}])`, "g");
}

const articlePattern = /^(?:the|die|der|das|den|dem|des|le|la|les|l['’]|un|une|el|los|las|os|as)\s+/i;
const focusLabelTransforms = {
  de: (value) => value.replace(/\s+verlassen$/, ""),
  es: (value) => value.replace(/^salir del\s+/, ""),
  fr: (value) => value.replace(/^quitter le\s+/, ""),
  ja: (value) => value.replace(/を終了$/, ""),
  ko: (value) => value.replace(/\s*종료$/, ""),
  pt: (value) => value.replace(/^sair do\s+/, ""),
  ru: (value) => value.replace(/^выйти из\s+/, ""),
  zh: (value) => value.replace(/^退出/, ""),
};

function quietLabelTerm(value) {
  return value
    .replace(/\bnono\b/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(?:in|en|au|em|без|を)\s*/i, "");
}

function focusLabelTerm(value, langCode) {
  const transform = focusLabelTransforms[langCode];
  return transform ? transform(value) : value;
}

const looseStopWords = new Set([
  "de",
  "del",
  "do",
  "da",
  "du",
  "des",
  "le",
  "la",
  "les",
  "the",
  "of",
  "in",
  "en",
  "au",
  "em",
  "из",
  "без",
]);

function includesLoose(translation, expected) {
  if (includesText(translation, expected)) return true;
  const haystack = matchText(translation);
  const words = matchText(expected)
    .split(" ")
    .filter((word) => word && !looseStopWords.has(word));
  return (
    words.length > 0 &&
    words.every((word) => {
      if (haystack.includes(word)) return true;
      return word.length >= 4 && haystack.includes(word.slice(0, 4));
    })
  );
}

const modesKey =
  "Build runs the tools it needs. Plan writes a plan first and waits for approval. Mission sets a goal and keeps working until it is done. Bypass permissions runs connected tools without asking at each step. In Manual mode, every changing call waits for Approve or Deny.";
const nonoSettingsKey = "Nono settings: quiet, corner, expressions and moments";
const themesKey =
  "Seven themes (including E-ink and Norton Commander), separate reading and interface sizes, focus mode, fonts and wallpapers, a finish sound and keyboard shortcuts you can change. Nono has its own settings for quiet, corner, expressions and moments.";
const focusModeKey = "Focus mode hides the frame";
const tasksKey =
  "Tasks and Workspaces live in the sidebar. A workspace is a folder: its chats, model choice and files stay together. A task is a prompt, a folder and a schedule: once, hourly, daily or on chosen days.";
const modelsKey =
  "The Models page marks the pack that best fits this machine, downloads with pause and resume, checks each file when it finishes, and loads or unloads without deleting anything. Unload from the composer picker or the sidebar model chip. Local and API models appear in the same picker.";
const monitorKey =
  "The Monitor shows generation and input speed, VRAM, temperature, power, context, cache and the last requests. Expert routing shows where recent requests came from: graphics memory, PCIe or CPU and RAM. Set an electricity price and it also shows what the card has cost since the app started.";
const settingsAddConnectionKey =
  "Add a connection in Settings → Models provider. The list comes from";
const settingsCustomProviderKey =
  "Yes. Add a provider or a custom address in Settings → Models provider. The provider bills that account, and the prompts leave your computer. Picture and reasoning support depend on the model.";
const appGuideKey = "App guide";
const appGuideLanguagesKey = "App guide in nine languages";

const quietLabelRule = {
  id: "s9270",
  name: "Quiet Nono",
  extract: quietLabelTerm,
  extra: { ru: ["покоя"] },
};
const focusLabelRule = { id: "s0928", name: "Focus mode", extract: focusLabelTerm, loose: true };
const appLabelRules = [
  {
    key: modesKey,
    labels: [
      { catalog: "chat", id: "chat01", name: "Build" },
      { id: "s1293", name: "Plan" },
      { catalog: "chat", id: "chat03", name: "Mission" },
      { id: "s0155", name: "Bypass permissions" },
      { id: "s1009", name: "Manual", variants: { ru: ["ручном"] } },
      { id: "s0106", name: "Approve" },
      { id: "s0497", name: "Deny" },
    ],
  },
  {
    key: nonoSettingsKey,
    labels: [
      { id: "s9337", name: "Nono settings" },
      quietLabelRule,
      { id: "s9492", name: "Corner" },
      { id: "s9349", name: "Expressions" },
      { id: "s9353", name: "The moments", stripArticle: true },
    ],
  },
  {
    key: themesKey,
    labels: [
      quietLabelRule,
      { id: "s9492", name: "Corner" },
      { id: "s9349", name: "Expressions" },
      { id: "s9353", name: "The moments", stripArticle: true },
      focusLabelRule,
    ],
  },
  { key: focusModeKey, labels: [focusLabelRule] },
  {
    key: tasksKey,
    labels: [
      { id: "s1803", name: "Tasks" },
      { id: "s2143", name: "Workspaces" },
    ],
  },
  { key: modelsKey, labels: [{ id: "s1073", name: "Models" }] },
  { key: monitorKey, labels: [{ id: "s1076", name: "Monitor" }] },
  { key: settingsAddConnectionKey, labels: [{ id: "s1626", name: "Settings" }] },
  { key: settingsCustomProviderKey, labels: [{ id: "s1626", name: "Settings" }] },
  { key: appGuideKey, labels: [{ id: "s9294", name: "App guide" }] },
  { key: appGuideLanguagesKey, labels: [{ id: "s9294", name: "App guide" }] },
];

function getAppCatalogs(langCode) {
  if (!appCatalogCache.has(langCode)) {
    appCatalogCache.set(langCode, {
      base: JSON.parse(fs.readFileSync(path.join(appLocalesDir, `${langCode}.json`), "utf8")),
      chat: JSON.parse(fs.readFileSync(path.join(appLocalesDir, `chat-${langCode}.json`), "utf8")),
    });
  }
  return appCatalogCache.get(langCode);
}

function appLabelText(raw, rule, langCode) {
  let value = matchText(raw);
  if (rule.extract) value = rule.extract(value, langCode);
  if (rule.stripArticle) value = value.replace(articlePattern, "");
  return value.trim();
}

function checkTerms(lang, source, dictionary) {
  const problems = [];
  const add = (category, key, detail) => problems.push(`${category}: ${detail} in ${JSON.stringify(key)}`);

  for (const key of source) {
    const translated = dictionary[key];
    if (typeof translated !== "string") continue;

    for (const rule of productRules) {
      const required = countMatches(key, rule.sourcePattern);
      if (!required) continue;
      if (countMatches(translated, rule.targetPattern) < required) {
        add("product", key, `expected ${JSON.stringify(rule.name)}`);
      }
    }

    const seenCommands = new Set();
    for (const match of matchesOf(key, commandPattern)) {
      const command = match[0];
      if (seenCommands.has(command)) continue;
      seenCommands.add(command);
      if (!translated.includes(command)) add("command", key, `expected ${JSON.stringify(command)}`);
    }

    const seenFlags = new Set();
    for (const match of matchesOf(key, flagPattern)) {
      const flag = match[0];
      if (seenFlags.has(flag)) continue;
      seenFlags.add(flag);
      if (!translated.includes(flag)) add("command", key, `expected ${JSON.stringify(flag)}`);
    }

    const sourceVersions = matchesOf(key, versionPattern).map((match) => match[0]);
    for (const version of new Set(sourceVersions)) {
      const required = sourceVersions.filter((item) => item === version).length;
      const target = new RegExp(
        `(?<![A-Za-z0-9_.])${escapeRegExp(version)}(?![A-Za-z0-9_])(?!\\.\\d)`,
        "g",
      );
      if (countMatches(translated, target) < required) {
        add("version", key, `expected ${JSON.stringify(version)}`);
      }
    }

    for (const unit of unitRules) {
      const required = countMatches(key, unit.sourcePattern);
      if (!required) continue;
      const form = unit.forms[lang.code] || unit.unit;
      const target = unitTargetPattern(form, unit.unit === "%");
      if (countMatches(translated, target) < required) {
        add("unit", key, `expected ${JSON.stringify(form)}`);
      }
    }
  }

  const catalogs = getAppCatalogs(lang.code);
  for (const rule of appLabelRules) {
    const translated = dictionary[rule.key];
    if (typeof translated !== "string") continue;
    for (const label of rule.labels) {
      const catalog = label.catalog === "chat" ? catalogs.chat : catalogs.base;
      const raw = catalog[label.id];
      if (typeof raw !== "string" || !raw.trim()) {
        add("label", rule.key, `app label ${label.id} is missing in the ${lang.code} locale`);
        continue;
      }
      const expected = appLabelText(raw, label, lang.code);
      const haystack = matchText(translated);
      let matched = Boolean(expected) && haystack.includes(expected);
      const allowed = [...(label.variants?.[lang.code] || []), ...(label.extra?.[lang.code] || [])];
      if (!matched && allowed.some((value) => haystack.includes(matchText(value)))) matched = true;
      if (!matched && label.loose) matched = includesLoose(translated, expected);
      if (!matched) add("label", rule.key, `expected app label ${JSON.stringify(raw)} (${label.name})`);
    }
  }

  return problems;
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
  const problems = checkTerms(lang, source, dictionary);
  if (problems.length) {
    console.log(`${lang.code}: ${problems.length} term issues`);
    for (const problem of problems) console.log(`  ${problem}`);
    return false;
  }
  console.log(`${lang.code}: ${source.length} strings`);
  return true;
}

const sameDocument = (actual, expected) =>
  actual.replace(/\r\n?/g, "\n") === expected.replace(/\r\n?/g, "\n");

function checkPage(label, file, expected) {
  const relative = path.relative(process.cwd(), file).split(path.sep).join("/");
  let actual;
  try {
    actual = fs.readFileSync(file, "utf8");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    console.log(`${label}: ${relative} is missing; run node site/build.mjs`);
    return false;
  }
  if (!sameDocument(actual, expected)) {
    console.log(`${label}: ${relative} is stale; run node site/build.mjs`);
    return false;
  }
  return true;
}

function releaseVersionPattern(release) {
  const families = new Set(
    [SOURCE_RELEASE.version, SOURCE_RELEASE.nextVersion, release.version, release.nextVersion]
      .map((value) => value.split(".").slice(0, 2).join(".")),
  );
  return new RegExp(`(?:${[...families].map(escapeRegExp).join("|")})\\.\\d+`, "g");
}

function checkAbsoluteUrls(label, html) {
  const doc = parse(html);
  const canonicals = findAll(doc, (node) => node.tagName === "link" && attr(node, "rel") === "canonical");
  const images = findAll(doc, (node) => node.tagName === "meta" && attr(node, "property") === "og:image");
  let ok = true;

  const check = (kind, value) => {
    let absolute = false;
    try {
      const url = new URL(value);
      absolute = url.protocol === "http:" || url.protocol === "https:";
    } catch {
      absolute = false;
    }
    if (!absolute) {
      console.log(`${label}: ${kind} is not an absolute URL: ${JSON.stringify(value)}`);
      ok = false;
    }
  };

  if (!canonicals.length) {
    console.log(`${label}: canonical link is missing`);
    ok = false;
  }
  for (const node of canonicals) check("canonical", attr(node, "href") || "");

  if (!images.length) {
    console.log(`${label}: og:image is missing`);
    ok = false;
  }
  for (const node of images) check("og:image", attr(node, "content") || "");

  return ok;
}

function checkPages(release, english) {
  let ok = checkPage("en", path.join(root, "index.html"), english);
  ok = checkAbsoluteUrls("en", english) && ok;
  for (const lang of translatedLanguages) {
    const { html, missing } = renderLanguage(lang, release);
    if (missing.size) {
      console.log(`${lang.code}: ${missing.size} untranslated strings for the current release`);
      for (const key of [...missing].slice(0, 20)) console.log(`  ${JSON.stringify(key)}`);
      ok = false;
    }
    ok = checkPage(lang.code, path.join(root, lang.code, "index.html"), html) && ok;
    ok = checkAbsoluteUrls(lang.code, html) && ok;
  }
  return ok;
}

function checkRelease(release, html) {
  let ok = true;
  const fail = (message) => {
    console.log(`release: ${message}`);
    ok = false;
  };

  const template = fs.readFileSync(sourcePath, "utf8");
  const hardcoded = [...new Set(template.match(sourceVersionPattern) || [])];
  if (hardcoded.length) fail(`template has hardcoded release values: ${hardcoded.join(", ")}`);

  if (release.nextPublished && release.version !== release.nextVersion) {
    fail(`nextVersion ${release.nextVersion} is published but version is still ${release.version}`);
  }
  if (!release.nextPublished && release.version === release.nextVersion) {
    fail(`version and nextVersion are both ${release.version}; set nextPublished or bump nextVersion`);
  }

  const packageVersion = JSON.parse(fs.readFileSync(path.resolve("apps/host/package.json"), "utf8")).version;
  if (compareVersion(packageVersion, release.version) < 0) {
    fail(`app version ${packageVersion} is older than the published site version ${release.version}`);
  }
  if (compareVersion(packageVersion, release.nextVersion) > 0) {
    fail(`app version ${packageVersion} is newer than nextVersion ${release.nextVersion}; update release.json`);
  }

  const unresolved = [...new Set(html.match(/\{\{[a-zA-Z0-9]+\}\}/g) || [])];
  if (unresolved.length) fail(`generated English page has unresolved tokens: ${unresolved.join(", ")}`);

  const versions = [...new Set(html.match(releaseVersionPattern(release)) || [])];
  const allowedVersions = new Set([release.version, release.nextVersion]);
  const staleVersions = versions.filter((version) => !allowedVersions.has(version));
  if (staleVersions.length) fail(`generated English page has stale versions: ${staleVersions.join(", ")}`);

  const required = [
    ["Windows download URL", release.windowsUrl],
    ["SHA-256 checksums URL", release.checksumsUrl],
    ["release notes URL", release.notesUrl],
    ["Windows SHA-256", release.windows.sha256],
  ];
  for (const [label, value] of required) {
    if (!html.includes(value)) fail(`generated English page is missing the ${label}`);
  }

  if (release.nextPublished) {
    const planned = new RegExp(`${escapeRegExp(release.nextVersion)}[^.]{0,120}(not published|planned)`, "i").test(html);
    if (planned) fail(`nextVersion ${release.nextVersion} is published but the page still calls it planned or unpublished`);
  }

  if (ok) {
    console.log(`release: ${release.version} published, ${release.nextVersion} next, engine ${release.engine}`);
  }
  return ok;
}

try {
  if (process.argv.includes("--extract")) {
    extract();
    process.exit(0);
  }

  const release = loadRelease();
  const english = renderEnglish(release);

  if (process.argv.includes("--check")) {
    let ok = checkRelease(release, english);
    for (const lang of translatedLanguages) ok = checkLanguage(lang) && ok;
    ok = checkPages(release, english) && ok;
    process.exit(ok ? 0 : 1);
  }

  if (!checkRelease(release, english)) process.exit(1);

  fs.writeFileSync(path.join(root, "index.html"), english, "utf8");
  console.log("en: built");

  let ok = true;
  for (const lang of translatedLanguages) {
    const missing = buildLanguage(lang, release);
    if (missing.size) {
      ok = false;
      console.log(`${lang.code}: ${missing.size} untranslated strings`);
      for (const key of [...missing].slice(0, 20)) console.log(`  ${JSON.stringify(key)}`);
    } else {
      console.log(`${lang.code}: built`);
    }
  }
  process.exit(ok ? 0 : 1);
} catch (error) {
  console.error(`site: ${error.message}`);
  process.exit(1);
}
