#!/usr/bin/env python3
"""Where the two tuned DFlash2 packs are, checked by SHA-256 and size. Nothing is downloaded.

    python tools/find_tuned_packs.py
    python tools/find_tuned_packs.py --folder "G:/Nostroma Models" --folder "D:/backup"

It looks in three places:

  releases  every release of earenbaz80/Nostroma: each asset by size, by the digest GitHub publishes and
            by name, and the release text for the hash. No asset is fetched, so an asset that GitHub gives
            no digest for is reported as a candidate that a download would confirm.
  tags      the local tags: the file sizes in each tag's tree, the message of an annotated tag, and the
            bytes of a blob whose size matches (git stores it here; nothing is fetched).
  folders   the repository and every folder given with --folder: a file whose size matches is hashed.

The two names, sizes and hashes are read from nostroma_control/drafting.py, so they are typed once.
Standard library only. Exit 0 when both packs are found, 1 when one of them is missing.
"""
import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
import urllib.error
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REPOSITORY = "earenbaz80/Nostroma"
API = "https://api.github.com"
SKIP_DIRS = {".git", "__pycache__", "node_modules", ".venv", "venv", ".mypy_cache", ".pytest_cache", ".ruff_cache"}
CHUNK = 1 << 20

if ROOT not in sys.path:
    sys.path.insert(0, ROOT)
from nostroma_control import drafting   # noqa: E402  (the pins live here)


def pins():
    """The two packs: label, file name, bytes and SHA-256, from drafting.py."""
    return (
        {"label": "selq4", "name": drafting.TUNED_NAME, "size": drafting.TUNED_BYTES, "sha256": drafting.TUNED_SHA256},
        {"label": "bf16sel", "name": drafting.TUNED_BF16_NAME, "size": drafting.TUNED_BF16_BYTES,
         "sha256": drafting.TUNED_BF16_SHA256},
    )


def sha256_file(path):
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for block in iter(lambda: handle.read(CHUNK), b""):
            digest.update(block)
    return digest.hexdigest()


def git(*args):
    """Run git in the repository; raise OSError with its message when it fails."""
    done = subprocess.run(["git", "-C", ROOT] + list(args), capture_output=True, text=True,
                          encoding="utf-8", errors="replace")
    if done.returncode != 0:
        raise OSError(done.stderr.strip() or "git %s failed" % args[0])
    return done.stdout


def sha256_blob(sha):
    """Hash a blob git already holds, without writing it to disk."""
    proc = subprocess.Popen(["git", "-C", ROOT, "cat-file", "blob", sha], stdout=subprocess.PIPE,
                            stderr=subprocess.DEVNULL)
    digest = hashlib.sha256()
    while True:
        block = proc.stdout.read(CHUNK)
        if not block:
            break
        digest.update(block)
    proc.wait()
    return digest.hexdigest() if proc.returncode == 0 else None


def github(path, timeout):
    """One GitHub API answer, or None when it answers 404."""
    headers = {"User-Agent": "Nostroma-tuned-pack-finder", "Accept": "application/vnd.github+json"}
    token = os.environ.get("GITHUB_TOKEN")
    if token:
        headers["Authorization"] = "Bearer " + token
    request = urllib.request.Request(API + path, headers=headers)
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            return json.load(response)
    except urllib.error.HTTPError as exc:
        if exc.code == 404:
            return None
        if exc.code in (403, 429):
            raise OSError("GitHub refused with %d (rate limit? set GITHUB_TOKEN)" % exc.code)
        raise OSError("GitHub answered %d" % exc.code)
    except OSError as exc:
        raise OSError("could not reach GitHub: %s" % exc)


def releases(timeout):
    """Every release the answer gives, drafts only when GITHUB_TOKEN allows them."""
    found = []
    for page in range(1, 21):
        batch = github("/repos/%s/releases?per_page=100&page=%d" % (REPOSITORY, page), timeout)
        if not batch:
            break
        found += batch
        if len(batch) < 100:
            break
    return found


def check_release_text(text, pack):
    """True when a release body or tag message names the pack's hash."""
    return pack["sha256"] in (text or "").lower()


def inspect_release(release, pack, sightings):
    """Add what one release says about one pack."""
    tag = release.get("tag_name") or "(no tag)"
    if check_release_text(release.get("body"), pack):
        sightings.append(("release", tag, "the release text names %s... (a mention, not a file)" % pack["sha256"][:16], "text"))
    for asset in release.get("assets") or []:
        name = asset.get("name") or ""
        size = asset.get("size")
        digest = (asset.get("digest") or "").lower()
        if digest.startswith("sha256:"):
            digest = digest[len("sha256:"):]
        if digest == pack["sha256"]:
            sightings.append(("release", "%s: %s" % (tag, name), "asset digest matches", "match"))
        elif size == pack["size"]:
            if digest:
                sightings.append(("release", "%s: %s" % (tag, name),
                                  "same size, other bytes, sha256 %s..." % digest[:16], "other"))
            else:
                sightings.append(("release", "%s: %s" % (tag, name),
                                  "same size, no digest published: a download would confirm it", "candidate"))
        elif name == pack["name"]:
            sightings.append(("release", "%s: %s" % (tag, name),
                              "same name, %s bytes, the pack has %s" % (format_bytes(size), format_bytes(pack["size"])), "other"))


def inspect_tags(pack, sightings, tags, trees):
    """Add what the local tags say about one pack: messages, tree sizes and matching blobs."""
    for tag, message in tags:
        if check_release_text(message, pack):
            sightings.append(("tag", tag, "the tag message names %s... (a mention, not a file)" % pack["sha256"][:16], "text"))
    for tag, listing in trees.items():
        for line in listing.splitlines():
            meta, _, path = line.partition("\t")
            parts = meta.split()
            if len(parts) < 4 or parts[1] != "blob":
                continue
            blob, size = parts[2], int(parts[3])
            if size != pack["size"] and os.path.basename(path) != pack["name"]:
                continue
            digest = sha256_blob(blob) if size == pack["size"] else None
            if digest == pack["sha256"]:
                sightings.append(("tag", "%s: %s" % (tag, path), "blob bytes match", "match"))
            elif digest:
                sightings.append(("tag", "%s: %s" % (tag, path),
                                  "same size, other bytes, sha256 %s..." % digest[:16], "other"))
            elif os.path.basename(path) == pack["name"]:
                sightings.append(("tag", "%s: %s" % (tag, path), "same name, other size", "other"))


def scan_folders(folders, packs, sightings):
    """Hash every file in the folders whose size matches a pack; return (files seen, files hashed)."""
    sizes = {pack["size"]: pack for pack in packs}
    seen_paths, hashed, visited = set(), 0, 0
    for folder in folders:
        for base, dirs, files in os.walk(folder, onerror=lambda exc: None):
            dirs[:] = [name for name in dirs if name not in SKIP_DIRS]
            for name in files:
                path = os.path.join(base, name)
                real = os.path.realpath(path)
                if real in seen_paths:
                    continue
                seen_paths.add(real)
                visited += 1
                try:
                    if os.path.islink(path):
                        continue
                    size = os.path.getsize(path)
                except OSError:
                    continue
                pack = sizes.get(size)
                if pack is None:
                    continue
                hashed += 1
                try:
                    digest = sha256_file(path)
                except OSError as exc:
                    print("skip %s: %s" % (path, exc))
                    continue
                if digest == pack["sha256"]:
                    sightings[pack["label"]].append(("folder", path, "file bytes match", "match"))
                else:
                    sightings[pack["label"]].append(("folder", path,
                                                     "same size, other bytes, sha256 %s..." % digest[:16], "other"))
    return visited, hashed


def format_bytes(count):
    return "{:,}".format(count)


def report(pack, sightings, counts):
    print()
    print("%s  %s" % (pack["label"], pack["name"]))
    print("  %s bytes, sha256 %s" % (format_bytes(pack["size"]), pack["sha256"]))
    if not sightings:
        print("  not found: %d folder(s), %d release(s), %d tag(s)" % counts)
        return False
    for kind, where, detail, verdict in sightings:
        word = {"match": "MATCH    ", "candidate": "CANDIDATE", "other": "other    ", "text": "text     "}[verdict]
        print("  %s %-8s %s (%s)" % (word, kind, where, detail))
    return any(sighting[3] == "match" for sighting in sightings)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--folder", action="append", default=[], metavar="DIR",
                        help="also look in this folder (repeatable); the repository is always looked in")
    parser.add_argument("--timeout", type=float, default=30.0, help="seconds per GitHub request (default 30)")
    args = parser.parse_args(argv)

    packs = pins()
    folders = [ROOT]
    for extra in args.folder:
        folder = os.path.abspath(os.path.expanduser(extra))
        if not os.path.isdir(folder):
            print("skip %s: not a folder" % folder)
            continue
        if os.path.realpath(folder) not in {os.path.realpath(item) for item in folders}:
            folders.append(folder)

    sightings = {pack["label"]: [] for pack in packs}

    print("releases: %s, by size, digest and name; nothing is downloaded" % REPOSITORY)
    try:
        found = releases(args.timeout)
    except OSError as exc:
        print("FAIL releases: %s" % exc)
        found = []
    for release in found:
        for pack in packs:
            inspect_release(release, pack, sightings[pack["label"]])
    print("  %d release(s)" % len(found))

    try:
        raw = git("for-each-ref", "--format=%(refname:short)%00%(contents)", "refs/tags")
        tags = [(line.split("\x00", 1) + [""])[:2] for line in raw.splitlines() if line.strip()]
    except OSError as exc:
        print("FAIL tags: %s" % exc)
        tags = []
    trees = {}
    for tag, _ in tags:
        try:
            trees[tag] = git("ls-tree", "-r", "-l", tag)
        except OSError as exc:
            print("skip tag %s: %s" % (tag, exc))
    print("tags: %d" % len(tags))
    for pack in packs:
        inspect_tags(pack, sightings[pack["label"]], tags, trees)

    print("folders: %s" % ", ".join(folders))
    visited, hashed = scan_folders(folders, packs, sightings)
    print("  %s file(s) seen, %d of a matching size hashed" % (format_bytes(visited), hashed))

    counts = (len(folders), len(found), len(tags))
    results = [report(pack, sightings[pack["label"]], counts) for pack in packs]
    print()
    if all(results):
        print("both packs found")
        return 0
    print("missing: %s" % ", ".join(pack["label"] for pack, ok in zip(packs, results) if not ok))
    return 1


if __name__ == "__main__":
    sys.exit(main())
