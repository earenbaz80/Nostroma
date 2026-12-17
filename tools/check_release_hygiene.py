#!/usr/bin/env python3
"""The release tag and the clone the release is built from: read-only.

    python tools/check_release_hygiene.py                         check the current release
    python tools/check_release_hygiene.py --tag v0.2.16 --built-commit <sha>
    python tools/check_release_hygiene.py --no-exceptions         excuse no recorded moved tag
    python tools/check_release_hygiene.py --plan                  print what would be checked

A release is built from one commit, and its tag must name that same commit.  The
built commit is the ``commit`` of each engine and model-shape package's
``BUILD.json``; a package that carries no commit cannot prove what it was built
from, so it fails.  The tag is never moved, deleted, recreated or written: this
script only runs ``git rev-parse``, ``git remote`` and ``git remote get-url``.

A clone must have one remote, and that remote must name
``earenbaz80/Nostroma``.  HTTPS, SSH and ``git@github.com:`` addresses are the
same repository; a fork, a mirror, a local path or an extra remote is not.  A
remote's fetch and push addresses are both checked, because a push to another
repository would upload the wrong release.

The release tag comes from docs/data/release.json unless --tag names one.  The
built commit comes from the engine and model-shape packages in RELEASE/engine
and RELEASE/shapes, or from --built-commit (12 to 40 hex digits; the 12 digits
BUILD.json keeps match the tag's full commit as a prefix).

A release whose tag was moved after its assets were uploaded is recorded in
docs/data/release-exceptions.json, pinned to the exact tag and the exact built
commit: it is printed as KNOWN and does not fail, and no other tag or commit is
excused.  A record that no longer describes the release fails, and so does a
record that cannot be read.  Nothing is fetched, published or pushed.
"""
import argparse
import io
import json
import os
import re
import subprocess
import sys
import tarfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MANIFEST = ROOT / "docs" / "data" / "release.json"
EXPECTED_REMOTE = "earenbaz80/Nostroma"
EXCEPTIONS = "docs/data/release-exceptions.json"
HEX = re.compile(r"^[0-9a-f]{12,40}$")
GIT_PREFIXES = ("https://github.com/", "http://github.com/", "ssh://git@github.com/",
                "git://github.com/")
SCP_PREFIX = "git@github.com:"


def read_json(path):
    with open(path, encoding="utf-8-sig") as handle:
        return json.load(handle)


def git(repo, *args):
    """Run one read-only git command.  Returns (ok, stdout, stderr), never raises for a
    missing repository or a failed command."""
    try:
        result = subprocess.run(["git", "-C", str(repo), *args], capture_output=True,
                                text=True, encoding="utf-8", errors="replace")
    except OSError as exc:
        return False, "", str(exc)
    return result.returncode == 0, result.stdout.strip(), result.stderr.strip()


def tag_commit(repo, tag):
    """The commit a tag names, or None when it does not exist (dereferencing an annotated tag)."""
    ok, out, _ = git(repo, "rev-parse", "--verify", "--quiet", "refs/tags/%s^{commit}" % tag)
    return out if ok and re.fullmatch(r"[0-9a-fA-F]{40}", out) else None


def _commit_from_build(data, source):
    commit = data.get("commit") if isinstance(data, dict) else None
    if not isinstance(commit, str) or not HEX.fullmatch(commit.strip().lower()):
        return None, "%s has no commit with 12 to 40 hex digits" % source
    return commit.strip().lower(), None


def _build_from_archive(path):
    """The commit of an archive's BUILD.json (the first one, which is the package's)."""
    try:
        if path.name.endswith(".tar.gz") or path.suffix == ".tgz":
            with tarfile.open(path, "r:gz") as archive:
                for member in archive.getmembers():
                    if not member.isfile() or Path(member.name).name != "BUILD.json":
                        continue
                    handle = archive.extractfile(member)
                    if handle is None:
                        break
                    data = json.loads(handle.read().decode("utf-8-sig"))
                    return _commit_from_build(data, path.name)
        elif path.suffix == ".zip":
            with zipfile.ZipFile(path) as archive:
                for name in archive.namelist():
                    if Path(name).name != "BUILD.json":
                        continue
                    data = json.loads(archive.read(name).decode("utf-8-sig"))
                    return _commit_from_build(data, path.name)
    except (OSError, tarfile.TarError, zipfile.BadZipFile, ValueError) as exc:
        return None, "%s could not be read for BUILD.json: %s" % (path.name, exc)
    return None, "%s has no BUILD.json" % path.name


def release_build_commits(release_dir):
    """Every commit the release's packages say they were built from, with where each came from."""
    commits, problems = [], []
    if not release_dir.is_dir():
        return commits, ["%s is not a folder" % release_dir]
    seen = False
    for folder in (release_dir, release_dir / "engine", release_dir / "shapes"):
        if not folder.is_dir():
            continue
        seen = True
        for path in sorted(folder.iterdir()):
            if path.is_dir():
                build = path / "BUILD.json"
                if build.is_file():
                    try:
                        commit, problem = _commit_from_build(read_json(build), str(build))
                    except (OSError, ValueError) as exc:
                        commit, problem = None, "%s could not be read: %s" % (build, exc)
                    if problem:
                        problems.append(problem)
                    else:
                        commits.append((commit, str(build)))
            elif path.name.endswith(".tar.gz") or path.suffix in (".tgz", ".zip"):
                commit, problem = _build_from_archive(path)
                if problem:
                    problems.append(problem)
                else:
                    commits.append((commit, path.name))
    if not seen:
        problems.append("%s has no engine folder" % release_dir)
    if not commits and not problems:
        problems.append("%s has no engine package with BUILD.json" % release_dir)
    return commits, problems


def same_built(one, other):
    """Whether two built commits name the same commit: a short one is a prefix of a full one."""
    one, other = str(one).lower(), str(other).lower()
    return one == other or (len(one) < 40 and other.startswith(one)) or (len(other) < 40 and one.startswith(other))


def read_exceptions(path):
    """The recorded moved tags as (tag, built commit) pairs, and every problem with the record.
    A False path reads no record at all, a missing file records nothing, and a file that cannot be
    read fails, so a broken record never excuses a moved tag."""
    if path is False:
        return [], []
    if path is None:
        return [], []
    path = Path(path)
    if not path.is_file():
        return [], []
    try:
        data = read_json(path)
    except (OSError, ValueError) as exc:
        return [], ["%s could not be read: %s" % (path, exc)]
    entries = data.get("moved_tags") if isinstance(data, dict) else None
    if not isinstance(entries, list):
        return [], ["%s has no moved_tags list" % path]
    recorded, problems = [], []
    for index, entry in enumerate(entries):
        tag = entry.get("tag") if isinstance(entry, dict) else None
        built = entry.get("built_commit") if isinstance(entry, dict) else None
        if (not isinstance(tag, str) or not tag.strip() or not isinstance(built, str)
                or not HEX.fullmatch(built.strip().lower())):
            problems.append("%s: moved_tags[%d] needs a tag and a built_commit of 12 to 40 hex digits"
                            % (path, index))
            continue
        recorded.append((tag.strip(), built.strip().lower()))
    return recorded, problems


def normalize_remote(url):
    """The owner/repository a GitHub address names, or None for any other address."""
    text = str(url or "").strip()
    lowered = text.lower()
    if lowered.startswith(SCP_PREFIX):
        text = text[len(SCP_PREFIX):]
    else:
        for prefix in GIT_PREFIXES:
            if lowered.startswith(prefix):
                text = text[len(prefix):]
                break
        else:
            return None
    text = text.split("?", 1)[0].split("#", 1)[0].rstrip("/")
    if text.lower().endswith(".git"):
        text = text[:-4]
    return text.lower() or None


def remote_problems(repo, expected):
    """The clone's remotes: exactly one, and every fetch and push address names the real repository."""
    expected = normalize_remote(expected) or str(expected).strip().lower()
    problems = []
    ok, out, err = git(repo, "remote")
    if not ok:
        return ["git remote failed in %s: %s" % (repo, err or "not a git checkout")]
    names = [name.strip() for name in out.splitlines() if name.strip()]
    if len(names) != 1:
        return ["the clone has %d remote(s) (%s); it must have one, naming %s" %
                (len(names), ", ".join(names) if names else "none", expected)]
    for name in names:
        for push in (False, True):
            args = ["remote", "get-url"]
            if push:
                args.append("--push")
            ok, out, err = git(repo, *args, "--all", name)
            if not ok:
                problems.append("remote %s: git could not name its %s addresses: %s" %
                                (name, "push" if push else "fetch", err))
                continue
            urls = [url.strip() for url in out.splitlines() if url.strip()]
            if not urls:
                problems.append("remote %s has no %s address" % (name, "push" if push else "fetch"))
                continue
            for url in urls:
                got = normalize_remote(url)
                if got != expected.strip().lower():
                    problems.append("remote %s names %s, not %s" % (name, url, expected))
    return problems


def check(repo=ROOT, tag=None, release_dir=None, built_commit=None,
          expected_remote=EXPECTED_REMOTE, exceptions=None, notes=None):
    """Every disagreement as one sentence; an empty list means the release is clean.  A recorded
    moved tag goes into ``notes``."""
    repo = Path(repo).resolve()
    release_dir = Path(release_dir).resolve() if release_dir else repo / "RELEASE"
    recorded, record_problems = read_exceptions(repo / EXCEPTIONS if exceptions is None else exceptions)
    if tag is None:
        try:
            tag = read_json(repo / "docs" / "data" / "release.json")["tag"]
        except (OSError, ValueError, KeyError) as exc:
            return ["could not read the release tag from docs/data/release.json: %s" % exc]
    problems = list(record_problems)
    commit = tag_commit(repo, tag)
    if commit is None:
        problems.append("tag %s does not exist, or does not name a commit" % tag)

    packages, package_problems = release_build_commits(release_dir)
    if built_commit is None:
        problems.extend(package_problems)
    elif packages:
        problems.extend(package_problems)             # cross-check what is there; an absent release still needs --built-commit
    if built_commit is not None:
        built = str(built_commit).strip().lower()
        if not HEX.fullmatch(built):
            problems.append("--built-commit %r is not 12 to 40 hex digits" % built_commit)
        elif not any(same_built(built, existing) for existing, _ in packages):
            packages.append((built, "--built-commit"))
    if not packages:
        problems.append("no built commit: pass --built-commit, or keep the engine packages' BUILD.json")

    different = []
    spent, printed = set(), set()
    for built, source in packages:
        if not any(same_built(built, seen) for seen in different):
            different.append(built)
        if commit is None:
            continue
        if same_built(built, commit):
            continue
        index = next((index for index, (known_tag, known) in enumerate(recorded)
                      if known_tag == tag and same_built(built, known)), None)
        if index is None:
            problems.append("%s was built from %s, but tag %s names %s" % (source, built, tag, commit))
            continue
        spent.add(index)
        note = ("tag %s names %s, but its packages were built from %s, which is recorded as a moved tag"
                % (tag, commit, built))
        if note not in printed:
            printed.add(note)
            if notes is not None:
                notes.append(note)
    if commit is not None and packages:
        for index, (known_tag, known) in enumerate(recorded):
            if index in spent or known_tag != tag:
                continue
            problems.append("tag %s is recorded as built from %s, but no package of this release is; "
                            "remove the record" % (tag, known))
    if len(different) > 1:
        problems.append("the release's packages name different built commits (%s)" %
                        ", ".join(sorted(different)))
    problems.extend(remote_problems(repo, expected_remote))
    return problems


def plan(repo, tag, release_dir, built_commit, expected_remote, exceptions=None):
    """Print what would be checked, without deciding anything."""
    repo = Path(repo).resolve()
    release_dir = Path(release_dir).resolve() if release_dir else repo / "RELEASE"
    print("tag: %s" % (tag or "(from docs/data/release.json)"))
    print("built commit: %s" % (built_commit or "(from the engine packages' BUILD.json)"))
    print("release folder: %s" % release_dir)
    print("recorded moved tags: %s" % ("none (--no-exceptions)" if exceptions is False else
                                       Path(exceptions).resolve() if exceptions else repo / EXCEPTIONS))
    print("remote: one, naming %s" % expected_remote)
    print("writes: nothing; the tag is only read with git rev-parse")
    return 0


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--repo", default=str(ROOT), help="the git checkout (default: this tree)")
    parser.add_argument("--tag", default=None, help="the release tag (default: docs/data/release.json)")
    parser.add_argument("--release-dir", default=None,
                        help="the release folder holding engine/ (default: <repo>/RELEASE)")
    parser.add_argument("--built-commit", default=None, metavar="SHA",
                        help="the commit the release was built from (default: the engine packages' BUILD.json)")
    parser.add_argument("--expected-remote", default=EXPECTED_REMOTE,
                        help="the repository the one remote must name (default: %(default)s)")
    parser.add_argument("--plan", action="store_true", help="print what would be checked; decide nothing")
    parser.add_argument("--exceptions", default=None,
                        help="recorded moved tags (default: <repo>/docs/data/release-exceptions.json)")
    parser.add_argument("--no-exceptions", action="store_true",
                        help="excuse no recorded moved tag: refuse every disagreement")
    args = parser.parse_args(argv)
    exceptions = False if args.no_exceptions else args.exceptions
    if args.plan:
        return plan(args.repo, args.tag, args.release_dir, args.built_commit, args.expected_remote, exceptions)
    notes = []
    problems = check(args.repo, args.tag, args.release_dir, args.built_commit, args.expected_remote,
                     exceptions, notes)
    for note in notes:
        print("KNOWN " + note)
    for problem in problems:
        print("FAIL " + problem)
    if problems:
        print("release hygiene: %d problem(s)" % len(problems))
    elif notes:
        print("release hygiene: ok (%d recorded moved tag%s)"
              % (len(notes), "" if len(notes) == 1 else "s"))
    else:
        print("release hygiene: ok")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
