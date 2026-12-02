#!/usr/bin/env python3
"""The addresses the release checklist names, and the answers they must give.

    python tools/check_release_urls.py           fetch them; exit 1 on a wrong answer
    python tools/check_release_urls.py --plan    print the list; nothing is fetched

The list is the checklist itself (docs/RELEASE_CHECKLIST.md, "Publish as a pre-release"): every
https://github.com/earenbaz80/Nostroma/releases/... address it names. A tagged address
(/releases/download/<tag>/<file>) must answer 200 with the size the release gives that file. A latest
address (/releases/latest/download/<file>) must answer what the release GitHub marks Latest has, and
404 while there is none — which is what a pre-release means: GitHub resolves `latest` to the newest
release that is not a pre-release.

The tag comes from docs/data/release.json; the files and their sizes come from the GitHub API, so no
name, tag or size is typed here. Standard library only. Set GITHUB_TOKEN to go past the 60 requests an
hour an anonymous address gets.
"""
import argparse
import json
import os
import re
import sys
import urllib.error
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CHECKLIST = os.path.join(ROOT, "docs", "RELEASE_CHECKLIST.md")
MANIFEST = os.path.join(ROOT, "docs", "data", "release.json")
REPOSITORY = "earenbaz80/Nostroma"
SITE = "https://github.com/" + REPOSITORY + "/releases/"
API = "https://api.github.com/repos/" + REPOSITORY + "/releases"
URL_RE = re.compile(r"https://github\.com/earenbaz80/Nostroma/releases/(?:latest/download|download)/[^\s`\"'<>()]+")


def checklist_urls(text):
    """Every release address the checklist names, once each, in the order it names them."""
    out = []
    for match in URL_RE.finditer(text):
        if match.group(0) not in out:
            out.append(match.group(0))
    return out


def address(url):
    """(kind, tag, file) for a release address: 'tagged' (tag is the URL's tag) or 'latest' (tag is None)."""
    rest = url[len(SITE):]
    if rest.startswith("latest/download/"):
        return "latest", None, rest[len("latest/download/"):]
    if rest.startswith("download/"):
        tag, _, name = rest[len("download/"):].partition("/")
        return "tagged", tag, name
    raise ValueError("not a release download address: " + url)


def assets_of(release):
    """The release's assets by name; nothing when there is no release."""
    return {asset["name"]: asset for asset in (release or {}).get("assets") or []}


def expectation(url, tag, release, latest):
    """What the address must answer: (status, size or None, why). A status of None means it cannot be
    checked, and `why` says what is wrong with the release or the checklist."""
    kind, url_tag, name = address(url)
    if kind == "tagged":
        if url_tag != tag:
            return None, None, "the checklist names %s, the release is %s" % (url_tag, tag)
        if release is None:
            return None, None, "the release %s does not answer (draft, or missing)" % tag
        asset = assets_of(release).get(name)
        if asset is None:
            return None, None, "%s is not an asset of %s" % (name, tag)
        return 200, asset.get("size"), "asset of %s" % tag
    if latest is None:
        return 404, None, "there is no release marked Latest"
    asset = assets_of(latest).get(name)
    if asset is None:
        return 404, None, "the release marked Latest (%s) has no %s" % (latest.get("tag_name"), name)
    return 200, asset.get("size"), "asset of Latest (%s)" % latest.get("tag_name")


def check(urls, tag, release, latest, head):
    """Fetch each address with `head(url) -> (status, headers)` and compare it with what the release says."""
    problems = []
    for url in urls:
        status, size, why = expectation(url, tag, release, latest)
        if status is None:
            problem = why
        else:
            try:
                got, headers = head(url)
            except OSError as exc:
                problem = "could not be fetched: %s" % exc
            else:
                length = headers.get("content-length")
                if got != status:
                    problem = "answers %d, must answer %d (%s)" % (got, status, why)
                elif status == 200 and size is not None and str(length) != str(size):
                    problem = "answers %d with %s B, the release has %d B" % (
                        got, "no Content-Length" if length is None else length, size)
                else:
                    print("ok   %d %s B %s (%s)" % (got, "-" if length is None else length, url, why))
                    continue
        problems.append("%s: %s" % (url, problem))
        print("FAIL %s: %s" % (url, problem))
    return problems


def head(url, timeout):
    """The status and headers of `url`, following GitHub's redirect to the file itself."""
    request = urllib.request.Request(url, method="HEAD", headers={"User-Agent": "Nostroma-release-check"})
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            return response.status, {key.lower(): value for key, value in response.headers.items()}
    except urllib.error.HTTPError as exc:
        return exc.code, {key.lower(): value for key, value in (exc.headers or {}).items()}


def github(path, timeout):
    """A release from the GitHub API, or None when it answers 404 (a draft, or missing, is not public)."""
    headers = {"User-Agent": "Nostroma-release-check", "Accept": "application/vnd.github+json"}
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


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--plan", action="store_true", help="print the addresses and stop; nothing is fetched")
    parser.add_argument("--timeout", type=float, default=30.0, help="seconds per request (default 30)")
    args = parser.parse_args(argv)
    with open(MANIFEST, encoding="utf-8") as handle:
        tag = json.load(handle)["tag"]
    with open(CHECKLIST, encoding="utf-8", newline="") as handle:
        urls = checklist_urls(handle.read())
    if not urls:
        print("FAIL docs/RELEASE_CHECKLIST.md names no release address (reworded? see checklist_urls)")
        return 1
    if args.plan:
        for url in urls:
            kind, url_tag, name = address(url)
            print("%-8s %s" % ("latest" if kind == "latest" else url_tag, url))
        print("release urls: %d address(es), nothing fetched" % len(urls))
        return 0
    try:
        release = github("/tags/" + tag, args.timeout)
        latest = github("/latest", args.timeout)
    except OSError as exc:
        print("FAIL GitHub: %s" % exc)
        return 1
    if release is None:
        print("release %s: the release API does not know it (draft, or missing)" % tag)
    else:
        print("release %s: %s" % (tag, "pre-release" if release.get("prerelease") else "published"))
    print("Latest: %s" % ("nothing" if latest is None else latest.get("tag_name")))
    problems = check(urls, tag, release, latest, lambda url: head(url, args.timeout))
    print("release urls: %s" % ("%d problem(s)" % len(problems) if problems else "ok (%d addresses)" % len(urls)))
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
