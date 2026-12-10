#!/usr/bin/env python3
"""The notes and the checklist, written from the release's own files.

    python tools/release_page.py --check          fail when a page and the release disagree
    python tools/release_page.py --write          write the pages from the release
    python tools/release_page.py --release DIR    read another release folder (default: RELEASE/)

The release's own files are the ones the upload produced:

  * `<release>/upload/SHA256SUMS.txt`, the list of every file the release publishes with its SHA-256, and the files
    themselves, which give their sizes;
  * `<release>/nostroma-feed.json`, the signed feed `build-feed` wrote: the app, Control and engine packages the
    release carries, at which version, with the size and SHA-256 each one was packed with.

`docs/data/release.json` says what the whole release is for; the feed has to agree with it.

Written from that, between `<!-- release:files -->` and `<!-- /release:files -->`:

  * `docs/release-notes-<product version>.md`: the table of the files the release publishes;
  * `docs/RELEASE_CHECKLIST.md`: the same table, and the last column of every row of the asset table -- `yes` (with the
    names, when a row stands for several) when the release publishes a file that row names, `no` when it does not.

Both pages are written from the same reading, so `--write` twice writes the same bytes.  Nothing here fetches
anything: the release folder is the record of what was uploaded.  Standard library only.
"""
import argparse
import hashlib
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MANIFEST = os.path.join(ROOT, "docs", "data", "release.json")
DEFAULT_RELEASE = os.path.join(ROOT, "RELEASE")

BEGIN = "<!-- release:files -->"
END = "<!-- /release:files -->"
ASSETS_HEADING = "## The assets"
# Where the generated block goes on a page that does not have it yet: at the end of this section.
NOTES_ANCHOR = "## What this pre-release contains"
NOTES_ANCHORS = ("## What this release contains", NOTES_ANCHOR)
CHECKLIST_ANCHOR = "## What the upload holds"

# The release.json key a feed member's version has to agree with.
VERSION_KEY = {"app": "product_version", "Control": "control_version", "engine": "engine_version"}

SUM_LINE = re.compile(r"^([0-9a-fA-F]{64})\s+\*?(.+)$")
PART = re.compile(r"(\[-<[^>]+>\]|<[^>]+>|\.tar\.gz\Z)")


def read(path, newline=""):
    with open(path, encoding="utf-8", newline=newline) as handle:
        return handle.read()


def write(path, text):
    with open(path, "w", encoding="utf-8", newline="") as handle:
        handle.write(text)


def load_manifest(path=None):
    return json.loads(read(path or MANIFEST))


def load_json(path):
    """The JSON at `path`, or None when there is no such file."""
    return json.loads(read(path)) if os.path.isfile(path) else None


def lines_of(text):
    """The text's lines with their own endings kept, so "".join(lines_of(t)) == t."""
    out, start = [], 0
    while start < len(text):
        newline = text.find("\n", start)
        newline = len(text) if newline < 0 else newline + 1
        out.append(text[start:newline])
        start = newline
    return out


def sums_of(upload):
    """{name: sha256} from the folder's SHA256SUMS.txt, or None when the folder has none."""
    path = os.path.join(upload, "SHA256SUMS.txt")
    if not os.path.isfile(path):
        return None
    out = {}
    for line in read(path).splitlines():
        match = SUM_LINE.match(line.strip())
        if match:
            out[match.group(2)] = match.group(1).lower()
    return out


def sha256_of(path):
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for block in iter(lambda: handle.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def published(upload, sums):
    """The files the release publishes, sorted by name, and what the folder and its sums disagree on."""
    problems, files = [], []
    for name in sorted(sums):
        path = os.path.join(upload, name)
        if not os.path.isfile(path):
            problems.append("%s: SHA256SUMS.txt lists it, the folder has no such file" % name)
            continue
        files.append({"name": name, "size": os.path.getsize(path), "sha256": sums[name]})
    sums_path = os.path.join(upload, "SHA256SUMS.txt")          # the sums are part of the release, and cannot list themselves
    if os.path.isfile(sums_path) and "SHA256SUMS.txt" not in sums:
        files.append({"name": "SHA256SUMS.txt", "size": os.path.getsize(sums_path), "sha256": sha256_of(sums_path)})
    files.sort(key=lambda item: item["name"])
    for name in sorted(os.listdir(upload)):
        if name in sums or name == "SHA256SUMS.txt" or name.startswith("."):
            continue
        problems.append("%s: the folder holds it, SHA256SUMS.txt does not list it (run packaging/sha256sums.py)" % name)
    return files, problems


def feed_entries(feed):
    """What the feed says the release carries: one dict per file, {name, kind, version, size, sha256}."""
    out = []

    def name_of(url):
        return str(url or "").rsplit("/", 1)[-1]

    app = feed.get("app") or {}
    for platform, item in sorted((app.get("platforms") or {}).items()):
        out.append({"name": name_of(item.get("url")), "kind": "app", "version": app.get("version"),
                    "size": item.get("size"), "sha256": str(item.get("sha256") or "").lower(),
                    "what": "the app for %s" % platform})
    control = feed.get("control") or {}
    for item in control.get("packages") or []:
        out.append({"name": name_of(item.get("url")), "kind": "Control", "version": item.get("version") or control.get("version"),
                    "size": item.get("size"), "sha256": str(item.get("sha256") or "").lower(),
                    "what": "the Control package for %s" % item.get("platform")})
    for member in ("engine", "drafters"):
        for item in (feed.get(member) or {}).get("packages") or []:
            target = " ".join(str(part) for part in (item.get("platform"), item.get("backend"), item.get("variant")) if part)
            out.append({"name": name_of(item.get("url") or item.get("name")), "kind": member, "version": item.get("version"),
                        "size": item.get("size"), "sha256": str(item.get("sha256") or "").lower(),
                        "what": "the %s package for %s" % (member, target)})
    return out


def feed_problems(manifest, feed, files):
    """What the feed and the release disagree on: a version, a size, a hash, a name the release does not carry."""
    problems = []
    by_name = {item["name"]: item for item in files}
    assets = set(manifest.get("assets") or [])
    for entry in feed_entries(feed):
        key = VERSION_KEY.get(entry["kind"])
        if key and manifest.get(key) and str(entry["version"]) != str(manifest[key]):
            problems.append("%s: the feed has %s %s, docs/data/release.json %s is %s"
                            % (entry["name"], entry["what"], entry["version"], key, manifest[key]))
        if entry["name"] not in assets:
            problems.append("%s: the feed carries it, docs/data/release.json's asset list does not" % entry["name"])
        if entry["name"] not in by_name:
            problems.append("%s: the feed carries it, the upload folder does not list it in SHA256SUMS.txt" % entry["name"])
            continue
        item = by_name[entry["name"]]
        if str(entry["size"]) != str(item["size"]):
            problems.append("%s: the feed says %s B, the file is %d B" % (entry["name"], entry["size"], item["size"]))
        if entry["sha256"] and entry["sha256"] != item["sha256"]:
            problems.append("%s: the feed says sha256 %s, SHA256SUMS.txt %s"
                            % (entry["name"], entry["sha256"], item["sha256"]))
    return problems


def files_block(files):
    """The table of the files the release publishes, between the two markers."""
    lines = [BEGIN, "| Asset | Bytes | SHA-256 |", "| --- | --- | --- |"]
    for item in files:
        lines.append("| `%s` | %s | `%s` |" % (item["name"], format(item["size"], ","), item["sha256"]))
    lines.append(END)
    return "\n".join(lines)


def put_block(text, block, anchor):
    """`text` with its generated block replaced, or added at the end of the `anchor` section.

    Returns (text, problems); the block takes the page's own line endings.
    """
    block = block.replace("\n", "\r\n" if "\r\n" in text else "\n")
    start = text.find(BEGIN)
    if start >= 0:
        end = text.find(END, start)
        if end < 0:
            return text, ["%s is not closed by %s" % (BEGIN, END)]
        return text[:start] + block + text[end + len(END):], []
    anchors = anchor if isinstance(anchor, (tuple, list)) else (anchor,)
    heading = None
    for candidate in anchors:
        heading = re.search(r"^" + re.escape(candidate) + r"[ \t]*(?:\r)?$", text, re.M)
        if heading:
            break
    if not heading:
        return text, ["the page has no %r heading to put the release's files under" % anchors[0]]
    rest = text[heading.end():]
    following = re.search(r"^## ", rest, re.M)
    cut = heading.end() + (following.start() if following else len(rest))
    eol = "\r\n" if "\r\n" in text else "\n"
    body = text[heading.end():cut].rstrip(" \t\r\n")
    tail = text[cut:]
    out = text[:heading.end()] + body + eol + eol + block + eol
    if tail:
        out += eol + tail
    return out, []


def row_names(cell):
    """The asset names a row of the asset table stands for: a token starting with `.` (`.sig`) continues the one before."""
    names = []
    for token in re.findall(r"`([^`]+)`", cell):
        names.append(names[-1] + token if token.startswith(".") else token)
    return names


def name_regex(name):
    """An asset name as a regex: `<...>` is one segment, `[-<...>]` an optional one, and a `.tar.gz` name also matches
    `.zip` (the Windows Control package is a zip)."""
    pattern = ""
    for part in PART.split(name):
        if part.startswith("[-<"):
            pattern += r"(?:-[^/]+)?"
        elif part.startswith("<"):
            pattern += r"[^/]+"
        elif part == ".tar.gz":
            pattern += r"\.(?:tar\.gz|zip)"
        elif part:
            pattern += re.escape(part)
    return re.compile(pattern)


def answer(names, published_names):
    """How the release treats an asset-table row: `yes` when it publishes every name the row stands for,
    `yes: <names>` when it publishes some of them, `no` when it publishes none."""
    patterns = [name_regex(name) for name in names]
    hit = [name for name, pattern in zip(names, patterns) if any(pattern.fullmatch(p) for p in published_names)]
    if not hit:
        return "no"
    if len(hit) == len(names):
        return "yes"
    return "yes: " + ", ".join("`%s`" % name for name in hit)


def set_last_cell(line, value):
    """The line with its last cell replaced, its own ending kept."""
    body = line.rstrip("\r\n")
    ending = line[len(body):]
    head, _, tail = body.rpartition("|")
    if tail.strip() or not head.strip():
        return line                                    # not a table line with an empty last cell
    head, _, _ = head.rpartition("|")
    return head + "| " + value + " |" + ending


def rewrite_assets(text, published_names, product_version):
    """The checklist's asset table with the release's answer in the last column of every row, and its version in the
    header. Returns (text, problems)."""
    lines = lines_of(text)
    heading = next((i for i, line in enumerate(lines) if line.strip() == ASSETS_HEADING), None)
    if heading is None:
        return text, ["the checklist has no %r section to write the last column of" % ASSETS_HEADING]
    index = heading + 1
    while index < len(lines) and not lines[index].lstrip().startswith("|"):
        index += 1
    if index >= len(lines):
        return text, ["the checklist has no table under %r" % ASSETS_HEADING]
    lines[index] = set_last_cell(lines[index], "In " + product_version)        # the header row
    index += 1
    rows = 0
    while index < len(lines) and lines[index].lstrip().startswith("|"):
        line = lines[index]
        cell = line.split("|", 2)[1] if line.count("|") >= 2 else ""
        names = row_names(cell)
        if names:
            lines[index] = set_last_cell(line, answer(names, published_names))
            rows += 1
        index += 1
    if not rows:
        return text, ["the table under %r has no row naming an asset" % ASSETS_HEADING]
    return "".join(lines), []


def brief(line):
    """A line short enough for a message, its start and its end kept (a table row changes in its last cell)."""
    line = line.rstrip("\r\n")
    return line if len(line) <= 110 else line[:50] + " ... " + line[-50:]


def first_difference(current, desired):
    """Where the page and what the release writes differ, for the check's message."""
    now, want = lines_of(current), lines_of(desired)
    for number, (have, should) in enumerate(zip(now, want), 1):
        if have != should:
            return "line %d: %r, the release writes %r" % (number, brief(have), brief(should))
    return "the page has %d line(s), the release writes %d" % (len(now), len(want))


def pages(manifest):
    """The two pages this tool writes, with the section the block belongs to."""
    return [("docs/release-notes-%s.md" % manifest["product_version"], NOTES_ANCHORS),
            ("docs/RELEASE_CHECKLIST.md", CHECKLIST_ANCHOR)]


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--check", action="store_true")
    group.add_argument("--write", action="store_true")
    parser.add_argument("--release", default=DEFAULT_RELEASE,
                        help="the release folder: upload/SHA256SUMS.txt and nostroma-feed.json (default: RELEASE)")
    args = parser.parse_args(argv)

    manifest = load_manifest()
    upload = os.path.join(args.release, "upload")
    sums = sums_of(upload)
    if sums is None:
        print("FAIL %s: no SHA256SUMS.txt: the release's own files are not here, so nothing can be written or checked "
              "(run packaging/sha256sums.py on the upload folder, or pass --release)" % upload)
        return 1
    feed_path = os.path.join(args.release, "nostroma-feed.json")
    feed = load_json(feed_path)
    problems = []
    if feed is None:
        problems.append("%s: no feed: build-feed writes it" % feed_path)
        feed = {}
    files, folder_problems = published(upload, sums)
    problems += folder_problems
    problems += feed_problems(manifest, feed, files)
    if problems:
        for problem in problems:
            print("FAIL " + problem)
        print("release page: %d problem(s) in the release itself" % len(problems))
        return 1

    block = files_block(files)
    names = [item["name"] for item in files]
    out, failed = [], []
    for rel_path, anchor in pages(manifest):
        path = os.path.join(ROOT, rel_path)
        if not os.path.isfile(path):
            failed.append("%s: no such page" % rel_path)
            continue
        current = read(path)
        desired = current
        if rel_path == "docs/RELEASE_CHECKLIST.md":
            desired, asset_problems = rewrite_assets(desired, names, manifest["product_version"])
            failed += ["%s: %s" % (rel_path, problem) for problem in asset_problems]
        desired, block_problems = put_block(desired, block, anchor)
        failed += ["%s: %s" % (rel_path, problem) for problem in block_problems]
        if desired != current:
            out.append((rel_path, path, current, desired))
        if failed:
            break
    if failed:
        for problem in failed:
            print("FAIL " + problem)
        print("release page: %d problem(s)" % len(failed))
        return 1

    if args.write:
        for rel_path, path, _, desired in out:
            write(path, desired)
        print("updated %d page(s)%s" % (len(out), "".join("\n  " + item[0] for item in out)))
        print("release page: ok (%d file(s))" % len(files))
        return 0
    if out:
        for rel_path, _, current, desired in out:
            print("FAIL %s: %s" % (rel_path, first_difference(current, desired)))
        print("release page: %d page(s) disagree with the release" % len(out))
        return 1
    print("release page: ok (%d file(s); the notes and the checklist agree)" % len(files))
    return 0


if __name__ == "__main__":
    sys.exit(main())
