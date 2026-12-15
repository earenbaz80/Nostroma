#!/usr/bin/env python3
"""Download Qwen4-35B-A3B (the Unsloth GGUF files) to this PC. Standard library only.

    python tools/fetch_qwen4.py --list                        the files and their sizes, nothing is downloaded
    python tools/fetch_qwen4.py                               UD-Q4_K_XL + the picture reader, into models/Qwen4-35B-A3B
    python tools/fetch_qwen4.py --quant UD-IQ3_XXS            a smaller size (less disk, lower quality)
    python tools/fetch_qwen4.py --dir "G:\\Nostroma Models\\models\\Qwen4-35B-A3B"

Options: --quant DIR (folder inside the repo; default UD-Q4_K_XL), --no-mmproj (skip the picture reader),
--rev REV, --repo REPO, --only GLOB (repeatable: download exactly these paths instead), --yes (no question).

A file is written to NAME.part and renamed when complete; a NAME.done marker is left beside it, the same way
Nostroma's other model folders are kept.  An interrupted run continues where it stopped.  HF_TOKEN, when set, is
sent to Hugging Face (needed only for gated repos) and is never printed.

RAM/VRAM per size is in docs/MODELS.md; the sizes below need (download, resident):
UD-IQ2_XXS 23.4 GB / 12 GB, UD-IQ3_XXS 28.7 GB / 17 GB, UD-IQ4_XS 32.0 GB / 20 GB, UD-Q4_K_XL 36.2 GB / 25 GB.
"""
from __future__ import annotations

import argparse
import fnmatch
import json
import os
import pathlib
import re
import shutil
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

REPO = "unsloth/Qwen4-35B-A3B-GGUF"
QUANT = "UD-Q4_K_XL"
MMPROJ = "mmproj-BF16.gguf"
DEFAULT_DIR = pathlib.Path(os.environ.get("NOSTROMA_MODELS_DIR") or "models") / "Qwen4-35B-A3B"
CHUNK = 8 << 20
RETRIES = 6


def api_tree(repo: str, rev: str) -> list[dict]:
    """Every file in the repo: [{"path", "size"}, ...] (folders left out)."""
    url = "https://huggingface.co/api/models/%s/tree/%s?recursive=true" % (repo, urllib.parse.quote(rev))
    files: list[dict] = []
    while url:
        req = urllib.request.Request(url, headers=_headers())
        with urllib.request.urlopen(req, timeout=120) as r:
            page = json.loads(r.read())
            link = r.headers.get("Link") or ""
        files += [{"path": e["path"], "size": int(e.get("size") or (e.get("lfs") or {}).get("size") or 0)}
                  for e in page if e.get("type") == "file"]
        m = re.search(r"<([^>]+)>;\s*rel=\"next\"", link)
        url = m.group(1) if m else ""
    return files


def _headers(start: int | None = None) -> dict:
    h = {"User-Agent": "nostroma-fetch/1"}
    if start is not None:
        h["Range"] = "bytes=%d-" % start
    tok = os.environ.get("HF_TOKEN")
    if tok:
        h["Authorization"] = "Bearer " + tok
    return h


def file_url(repo: str, rev: str, path: str) -> str:
    return "https://huggingface.co/%s/resolve/%s/%s" % (repo, urllib.parse.quote(rev), urllib.parse.quote(path))


def gb(n: float) -> str:
    return "%.1f GB" % (n / 1e9)


def rate(n: float) -> str:
    return "%.0f MB/s" % (n / 1e6) if n < 1e9 else "%.1f GB/s" % (n / 1e9)


def pick(files: list[dict], quant: str, mmproj: bool, only: list[str]) -> list[dict]:
    if only:
        out = [f for f in files if any(fnmatch.fnmatch(f["path"], g) for g in only)]
        missing = [g for g in only if not any(fnmatch.fnmatch(f["path"], g) for f in files)]
        if missing:
            raise SystemExit("No file in %s matches: %s" % (REPO, ", ".join(missing)))
        return out
    out = [f for f in files if f["path"].startswith(quant + "/")]
    if not out:
        raise SystemExit("No folder %r in %s. Use --list to see the sizes." % (quant, REPO))
    if mmproj:
        out += [f for f in files if f["path"] == MMPROJ]
        if not any(f["path"] == MMPROJ for f in out):
            print("  note: %s is not in this repo; the download continues without pictures" % MMPROJ)
    return out


def download(url: str, dst: pathlib.Path, size: int, label: str) -> None:
    part = dst.with_name(dst.name + ".part")
    done = dst.with_name(dst.name + ".done")
    have = part.stat().st_size if part.exists() else 0
    if have and size and have > size:
        have = 0
    if have and size and have == size:
        os.replace(part, dst)
        done.write_text("ok\n")
        print("  %s already complete" % label)
        return
    for attempt in range(1, RETRIES + 1):
        try:
            t0, got = time.time(), have
            req = urllib.request.Request(url, headers=_headers(have if have else None))
            with urllib.request.urlopen(req, timeout=120) as r:
                mode = "ab" if (have and getattr(r, "status", 0) == 206) else "wb"
                if mode == "wb":
                    have = 0
                    got = 0
                dst.parent.mkdir(parents=True, exist_ok=True)
                with open(part, mode) as f:
                    while True:
                        buf = r.read(CHUNK)
                        if not buf:
                            break
                        f.write(buf)
                        got += len(buf)
                        dt = time.time() - t0
                        if dt >= 2:
                            per_s = (got - have) / dt if dt else 0
                            pct = " %.0f%%" % (100.0 * got / size) if size else ""
                            print("  %s%s  %s / %s  %s" % (label, pct, gb(got), gb(size), rate(per_s)), flush=True)
                            t0, have = time.time(), got
            if size and part.stat().st_size != size:
                raise IOError("size %d, wanted %d" % (part.stat().st_size, size))
            os.replace(part, dst)
            done.write_text("ok\n")
            print("  %s done (%s)" % (label, gb(dst.stat().st_size)))
            return
        except (urllib.error.URLError, IOError, OSError) as e:
            if attempt == RETRIES:
                raise SystemExit("  %s failed after %d tries: %s (the .part file is kept; run again to continue)"
                                 % (label, RETRIES, e))
            print("  %s: %s; retrying (%d/%d)" % (label, e, attempt, RETRIES))
            time.sleep(2 * attempt)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--repo", default=REPO)
    ap.add_argument("--rev", default="main")
    ap.add_argument("--quant", default=QUANT)
    ap.add_argument("--dir", default=str(DEFAULT_DIR))
    ap.add_argument("--no-mmproj", action="store_true")
    ap.add_argument("--only", action="append", default=[], metavar="GLOB")
    ap.add_argument("--list", action="store_true")
    ap.add_argument("--yes", action="store_true")
    a = ap.parse_args(argv)

    print("%s (%s)" % (a.repo, a.rev))
    files = api_tree(a.repo, a.rev)
    if a.list:
        for q in sorted({f["path"].split("/")[0] for f in files if "/" in f["path"]}):
            tot = sum(f["size"] for f in files if f["path"].startswith(q + "/"))
            print("  %-16s %6.1f GB" % (q, tot / 1e9))
        for f in files:
            if "/" not in f["path"]:
                print("  %-16s %6.1f GB" % (f["path"], f["size"] / 1e9))
        return 0

    todo = pick(files, a.quant, not a.no_mmproj, a.only)
    total = sum(f["size"] for f in todo)
    dst_dir = pathlib.Path(a.dir)
    print("%d file(s), %s, into %s" % (len(todo), gb(total), dst_dir))
    for f in todo:
        print("  %-70s %s" % (f["path"], gb(f["size"])))

    free = shutil.disk_usage(dst_dir.anchor or ".").free
    have = sum(p.stat().st_size for p in dst_dir.rglob("*") if p.is_file() and not p.name.endswith(".done")) \
        if dst_dir.exists() else 0
    if total - have > free:
        raise SystemExit("Not enough disk: %s more needed, %s free on %s" % (gb(total - have), gb(free), dst_dir.anchor))
    if not a.yes:
        print("\n%s will be written. Press Enter to start, Ctrl+C to stop." % gb(total))
        try:
            input()
        except EOFError:
            pass

    for f in todo:
        local = dst_dir / f["path"]
        if local.exists() and f["size"] and local.stat().st_size == f["size"]:
            print("  %s already complete" % f["path"])
            continue
        download(file_url(a.repo, a.rev, f["path"]), local, f["size"], f["path"])
    print("\nDone: %s" % dst_dir)
    return 0


if __name__ == "__main__":
    sys.exit(main())
