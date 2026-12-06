#!/usr/bin/env python3
"""The package table of packaging/ENGINE-COMPONENT.md, row by row, against each package's BUILD.json.

    python tools/check_engine_component.py [--root .] [--packages <folder>]...

Every row of "What each target's package holds" describes one package: its files, its picture readers and its
SYSTEM-LIBS.txt. The checker reads that package's BUILD.json, the built one (the package folders under --packages,
<version>-<platform>-<backend>[/<variant>]/BUILD.json) or the one the row's build scripts write by hand (an echo or
a heredoc), and fails when the two disagree:

  * a row that lists the picture readers must be a package whose BUILD.json names them (`vision` other than "none"),
    and a row that says the package carries none must be a package without them; a BUILD.json with `vision`: "none"
    is a text-only build (`NOSTROMA_NO_VISION=1`, `BUILD_VISION=0`), not a mismatch with a row that lists them;
  * `nostroma-vision` counts as a reader only as the executable's exact name: a row may name `nostroma-vision-sycl`,
    the SYCL program setup builds, and still carry no readers;
  * a row that lists SYSTEM-LIBS.txt must be a package that has the file, or a build script that writes it, and a row
    that does not list it must be a package and a script without it;
  * every script a row names has to exist in the checkout: a name without its folder, or a typo, fails;
  * the prose outside a table in any .md of the checkout names `packaging/package_engine.py` and
    `packaging/binary_deps.py` with the folder, so a command line without it fails:
  * a HIP, CUDA or SYCL row has to say one or the other: a row that neither names the readers nor says the
    package carries none fails, so "the same set as the other HIP packages" is not left without an answer;
  * "Picture readers in an AMD package" must not claim the readers for every HIP package while a HIP row says its
    package carries none: the paragraph has to except that package by its script or its variant, and with the same
    negative, or it names no HIP package's readers when a HIP row lists them.

A row with no package under --packages and no hand-written BUILD.json is skipped: nothing is assumed about it, and
the check reads no out-* folder of the checkout on its own, so it gives the same result in any checkout. A package
built with no reader at all (`BUILD_VISION=0`, `NOSTROMA_NO_VISION=1`, `vision`: "none") is a text-only build, not a
mismatch, so its BUILD.json is not compared with a row that lists the readers.
"""
import argparse
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PAGE = os.path.join("packaging", "ENGINE-COMPONENT.md")
HEADING = "## What each target's package holds"
SECTION = "## Picture readers in an AMD package"
READERS = re.compile(r"nostroma-vision(?![\w-])")     # the executable itself, not nostroma-vision-sycl
FOLDER = re.compile(r"^[0-9][^-]*-((?:windows|linux)-(?:x86_64|aarch64))-(cuda|hip|sycl)(?:-(.+))?$")
NO_READERS = re.compile(r"no picture reader|carries neither|no `vision`")
PICTURE_READER = re.compile(r"picture readers?")
WRITES_LIBS = re.compile(r"collect_libs\.py[\s\S]{0,400}?--out|--include SYSTEM-LIBS\.txt")
# a package with no readers: "carries neither", "ships no readers", "does not include them", "sin lectores"
NONE = re.compile(r"\b(carries|ships|includes|brings|has|trae|traen|incluye|incluyen)\s+(none|neither|no)\b|"
                   r"\bno\s+(picture readers?|readers?|lectores)\b|\bwithout the picture readers?\b|"
                   r"\bdoes not (carry|ship|include|bring|have)\b[^.;]{0,40}?(readers?|lectores)|"
                   r"\bsin\s+(los\s+)?lectores\b", re.I)
# a whole set with none: "no HIP package carries them", "HIP packages ship no readers"
NO_HIP = re.compile(r"\bno HIP package\b|\bning[uú]n paquete HIP\b|"
                    r"\bHIP packages?\b[^.;]{0,40}?\b(carry|ship|include|bring|have|trae|traen)\s+no\b", re.I)
SCRIPT = re.compile(r"[A-Za-z0-9_./\\-]+\.(?:sh|py|bat|ps1)")
PROSE_SCRIPTS = re.compile(r"(?<!packaging[/\\])(package_engine|binary_deps)\.py\b")


class Row(object):
    """One row of the table: the package it describes, and what the row says that package holds."""

    def __init__(self, root, line, cells):
        self.line, self.cells = line, cells
        text = " ".join(cells)
        first = cells[0]
        platform = re.search(r"`((?:windows|linux)-(?:x86_64|aarch64))`", first)
        self.platform = platform.group(1) if platform else ""
        backend = re.search(r"`(?:windows|linux)-(?:x86_64|aarch64)` (cuda|hip|sycl)", first)
        self.backend = backend.group(1) if backend else ""
        variant = re.search(r"variant `([^`]+)`", first)
        self.variant = variant.group(1) if variant else ("gfx1103" if "gfx1103" in first else "")
        self.contents = cells[2] if len(cells) > 2 else ""
        if NO_READERS.search(text):
            self.readers = "none"
        elif READERS.search(text) or PICTURE_READER.search(text):
            self.readers = "readers"
        else:
            self.readers = None     # a row that does not say, such as "the same set as the other HIP packages"
        self.system_libs = "yes" if "SYSTEM-LIBS.txt" in self.contents else "none"
        self.named = []
        for chunk in re.findall(r"`([^`]*)`", text):     # a path may carry its arguments: `build_x.ps1 cuda12 <stage>`
            for path in SCRIPT.findall(chunk.replace("\\", "/")):
                if path not in self.named:
                    self.named.append(path)
        self.scripts = [p for p in self.named if os.path.exists(os.path.join(root, p))]
        self.name = " ".join(first.split())[:80]


def read_page(root):
    """The table's rows, in the page order (the checker reads only the section under the heading)."""
    path = os.path.join(root, PAGE)
    if not os.path.exists(path):
        return []
    rows, inside = [], False
    with open(path, encoding="utf-8") as f:
        for n, line in enumerate(f, 1):
            if line.startswith(HEADING):
                inside = True
                continue
            if not inside:
                continue
            if line.startswith("## "):
                break
            if not line.startswith("|"):
                continue
            cells = [c.strip() for c in re.split(r"\s+\|\s+", line.strip().strip("|"))]
            if len(cells) < 3 or cells[0] == "Package" or set(cells[0]) <= set("-"):
                continue
            rows.append(Row(root, n, cells))
    return rows


def readers_paragraph(root):
    """The first paragraph of "Picture readers in an AMD package": its first line and its text."""
    path = os.path.join(root, PAGE)
    if not os.path.exists(path):
        return None, ""
    inside, start, lines = False, 0, []
    with open(path, encoding="utf-8") as f:
        for n, line in enumerate(f, 1):
            if line.startswith(SECTION):
                inside = True
                continue
            if not inside:
                continue
            if line.startswith("## "):
                break
            if not line.strip():
                if lines:
                    break
                continue
            if not lines:
                start = n
            lines.append(line.rstrip("\n"))
    return (start or None), "\n".join(lines)


def load(path):
    try:
        with open(path, encoding="utf-8-sig") as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}


def as_json(text):
    try:
        meta = json.loads(text)
    except ValueError:
        return None
    return meta if isinstance(meta, dict) else None


def built(folders):
    """The BUILDs of the packages built here: (platform, backend, variant) -> [(path, BUILD.json)]."""
    found = {}
    for base in folders:
        if not os.path.isdir(base):
            continue
        for name in sorted(os.listdir(base)):
            path = os.path.join(base, name, "BUILD.json")
            m = FOLDER.match(name)
            if not m or not os.path.exists(path):
                continue
            found.setdefault((m.group(1), m.group(2), m.group(3) or ""), []).append((path, load(path)))
    return found


def hand_written(root, scripts):
    """The BUILD.json a row's script writes by hand (an echo or a heredoc), when it parses as JSON."""
    for script in scripts:
        try:
            with open(os.path.join(root, script), encoding="utf-8", errors="replace") as f:
                text = f.read()
        except OSError:
            continue
        for m in re.finditer(r"echo '(\{[^'\n]*\})'[^\n]*BUILD\.json", text):
            meta = as_json(m.group(1))
            if meta is not None:
                return script, meta
        for m in re.finditer(r"BUILD\.json[^\n]*<<\s*'?(\w+)'?\n(.*?)\n\1", text, re.S):
            meta = as_json(m.group(2))
            if meta is not None:
                return script, meta
    return None


def readers_of(meta):
    """What a BUILD.json says about the readers: "readers", or None for a text-only build.

    A package built without readers (`BUILD_VISION=0`, `NOSTROMA_NO_VISION=1`) writes no `vision` field or
    `vision`: "none"; that is a text-only build of the same package, not a row that claims readers it cannot carry.
    """
    value = str(meta.get("vision") or "").strip().lower()
    return "readers" if value and value != "none" else None


SKIP = (".git", ".worktrees", ".venv", ".tmp-tests", "node_modules", "build", "target", "dist")


def markdown_files(root):
    """Every .md of the checkout, but not a worktree, a build folder (ignored by git) or the venv."""
    found = []
    for base, dirs, names in os.walk(root):
        dirs[:] = [d for d in dirs if d not in SKIP and not d.startswith("out-")]
        for name in names:
            if name.endswith(".md"):
                found.append(os.path.join(base, name))
    return sorted(found)


def prose_problems(root, pages):
    """The prose outside a table in every .md page: the two scripts written with their folder.

    Also the pages it really read: one that is not UTF-8 (a generated asset) is left out of the count.
    """
    problems, read = [], 0
    for path in pages:
        try:
            with open(path, encoding="utf-8") as f:
                lines = f.readlines()
        except (OSError, UnicodeDecodeError):
            continue     # a generated asset, not a page we write
        read += 1
        where = os.path.relpath(path, root).replace(os.sep, "/")
        for n, line in enumerate(lines, 1):
            if line.startswith("|"):     # the table rows of the package table are read on their own
                continue
            for m in PROSE_SCRIPTS.finditer(line):
                problems.append("%s:%d: the prose names %s without its folder (write `packaging/%s`)"
                                % (where, n, m.group(0), m.group(0)))
    return problems, read


def paragraph_problems(root, rows):
    """"Picture readers in an AMD package" against the HIP rows."""
    line, text = readers_paragraph(root)
    if line is None:
        return []
    problems = []
    for row in rows:
        if row.backend != "hip":
            continue
        names = row.scripts + ([row.variant] if row.variant else [])
        excepted = any(name in text for name in names) and NONE.search(text)
        if row.readers == "none" and not excepted:
            problems.append("%s:%d: the row says the package carries no picture reader, but the paragraph on line %d "
                            "does not except %s" % (PAGE.replace(os.sep, "/"), row.line, line,
                                                    " or ".join(names) or "it"))
        elif row.readers == "readers" and NO_HIP.search(text):
            problems.append("%s:%d: the row lists the picture readers, but the paragraph on line %d says no HIP "
                            "package carries them" % (PAGE.replace(os.sep, "/"), row.line, line))
    return problems


def check(root, folders):
    """The problems, the rows, the rows compared with a BUILD.json and the other .md pages read."""
    rows, pages = read_page(root), markdown_files(root)
    problems, read = prose_problems(root, pages)
    # The table's own page is already named in the summary.
    others = read - (1 if os.path.join(root, PAGE) in pages else 0)
    compared = 0
    packages = built(folders)
    problems += paragraph_problems(root, rows)
    for row in rows:
        where = "%s:%d" % (PAGE.replace(os.sep, "/"), row.line)
        text = ""
        for script in row.scripts:
            try:
                with open(os.path.join(root, script), encoding="utf-8", errors="replace") as f:
                    text += f.read() + "\n"
            except OSError:
                pass
        sources = [(os.path.relpath(path, root).replace(os.sep, "/"), meta, path)
                   for path, meta in packages.get((row.platform, row.backend, row.variant), [])]
        hand = hand_written(root, row.scripts)
        if not sources and hand:
            sources.append((hand[0], hand[1], None))
        built_none = " and ".join(row.scripts) or "the package's script"
        for path in row.named:
            if path not in row.scripts:
                problems.append("%s: the row names %s, which is not in the checkout" % (where, path))
        if row.backend in ("hip", "cuda", "sycl") and row.readers is None:
            problems.append("%s: the row does not say whether the package carries the picture readers (name them,"
                            " or say it carries none)" % where)
        if row.readers == "readers" and not READERS.search(text) and (row.scripts or sources):
            problems.append("%s: the row lists the picture readers, but %s build none" % (where, built_none))
        elif row.readers == "none" and READERS.search(text):
            problems.append("%s: the row says the package carries no picture reader, but %s build one"
                            % (where, built_none))
        if row.system_libs == "yes" and row.scripts and not WRITES_LIBS.search(text):
            problems.append("%s: the row lists SYSTEM-LIBS.txt, but %s write none" % (where, built_none))
        elif row.system_libs == "none" and WRITES_LIBS.search(text):
            problems.append("%s: the row lists no SYSTEM-LIBS.txt, but %s write one" % (where, built_none))
        for label, meta, path in sources:
            compared += 1
            got = readers_of(meta)
            if row.readers == "readers" and got == "none":
                problems.append("%s: the row lists the picture readers, but %s has `vision`: %r"
                                % (where, label, meta.get("vision")))
            elif row.readers == "none" and got == "readers":
                problems.append("%s: the row says the package carries no picture reader, but %s has `vision`: %r"
                                % (where, label, meta.get("vision")))
            if path is not None:
                have = os.path.exists(os.path.join(os.path.dirname(path), "SYSTEM-LIBS.txt"))
                if row.system_libs == "yes" and not have:
                    problems.append("%s: the row lists SYSTEM-LIBS.txt, but %s has no such file" % (where, label))
                elif row.system_libs == "none" and have:
                    problems.append("%s: the row lists no SYSTEM-LIBS.txt, but %s has the file" % (where, label))
    return problems, len(rows), compared, others


def main(argv=None):
    ap = argparse.ArgumentParser(description="The package table of packaging/ENGINE-COMPONENT.md against BUILD.json")
    ap.add_argument("--root", default=ROOT, help="the checkout (default: the one this script is in)")
    ap.add_argument("--packages", action="append", metavar="FOLDER",
                    help="a folder of package folders; without it only the BUILD.json a script writes by hand is read")
    a = ap.parse_args(argv)
    root = os.path.abspath(a.root)
    folders = a.packages or []
    problems, rows, compared, pages = check(root, folders)
    for p in problems:
        print(p)
    if problems:
        print("engine component: %d problems in %d rows of %s and %d other .md pages (%d compared with a BUILD.json)"
              % (len(problems), rows, PAGE.replace(os.sep, "/"), pages, compared))
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
