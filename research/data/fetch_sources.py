#!/usr/bin/env python3
"""P4.2: download the pinned snapshots of research/data/sources_manifest.py, measure them,
and read the license from the snapshot's own LICENSE files.

Downloads each archive to research/data/out/sources/<id>.tar.gz, computes its byte size
and SHA-256, extracts the root LICENSE files and detects their license ids. Writes
research/data/sources_report.json. Nothing is typed by hand.

  python research/data/fetch_sources.py --out research/data/sources_report.json
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import pathlib
import re
import sys
import tarfile
import urllib.request
from datetime import datetime, timezone

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from sources_manifest import ALLOWED_LICENSES, SOURCES, archive_name, archive_url  # noqa: E402

CHUNK = 1 << 20


def detect_license(text: str) -> list[str]:
    """License ids a LICENSE text names. Simple keyword checks, stated in the report."""
    low = " ".join(text.lower().split())
    found: list[str] = []
    if "python software foundation license" in low or "psf license agreement" in low:
        found.append("PSF-2.0")
    if "apache license" in low and "version 2.0" in low:
        found.append("Apache-2.0")
    if "permission is hereby granted, free of charge" in low:
        found.append("MIT")
    if "redistribution and use in source and binary forms" in low:
        found.append("BSD-3-Clause" if "neither the name" in low else "BSD-2-Clause")
    if "permission to use, copy, modify, and/or distribute this software" in low:
        found.append("ISC")
    if "this is free and unencumbered software released into the public domain" in low:
        found.append("Unlicense")
    if "cc0 1.0 universal" in low:
        found.append("CC0-1.0")
    return sorted(set(found))


def archive_licenses(path: pathlib.Path) -> list[dict]:
    """Root LICENSE* files of the snapshot and the license each one names."""
    rows: list[dict] = []
    with tarfile.open(path, "r:gz") as tar:
        for member in tar.getmembers():
            if not member.isfile():
                continue
            parts = member.name.split("/")
            if len(parts) > 2:
                continue
            name = parts[-1]
            low_name = name.lower()
            if not re.match(r"(?i)^(licen[cs]e|copying|copyright)", name):
                continue
            # NOTICE, LICENSE-THIRD-PARTY and license-metadata list dependencies or metadata,
            # not the license grant of the snapshot's own code.
            if any(word in low_name for word in ("notice", "third-party", "third_party", "metadata")):
                continue
            raw = tar.extractfile(member).read()
            if len(raw) > 200_000:
                continue
            try:
                text = raw.decode("utf-8", "replace")
            except Exception:  # noqa: BLE001
                continue
            rows.append({"name": "/".join(parts[1:]) if len(parts) == 2 else name,
                         "bytes": len(raw), "sha256": hashlib.sha256(raw).hexdigest(),
                         "detected": detect_license(text)})
    return rows


def download(url: str, dest: pathlib.Path) -> tuple[int, str]:
    tmp = dest.with_suffix(dest.suffix + ".part")
    h = hashlib.sha256()
    size = 0
    req = urllib.request.Request(url, headers={"User-Agent": "nostra1-research"})
    with urllib.request.urlopen(req, timeout=120) as resp, tmp.open("wb") as fh:
        while True:
            block = resp.read(CHUNK)
            if not block:
                break
            fh.write(block)
            h.update(block)
            size += len(block)
    tmp.replace(dest)
    return size, h.hexdigest()


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--dir", type=pathlib.Path, default=pathlib.Path("research/data/out/sources"))
    ap.add_argument("--out", type=pathlib.Path, default=pathlib.Path("research/data/sources_report.json"))
    args = ap.parse_args()
    args.dir.mkdir(parents=True, exist_ok=True)

    rows: list[dict] = []
    ok_all = True
    for src in SOURCES:
        dest = args.dir / archive_name(src)
        url = archive_url(src)
        if dest.is_file() and dest.stat().st_size > 0:
            size = dest.stat().st_size
            sha = hashlib.sha256(dest.read_bytes()).hexdigest()
            state = "cached"
        else:
            size, sha = download(url, dest)
            state = "downloaded"
        licenses = archive_licenses(dest)
        detected = sorted({lic for row in licenses for lic in row["detected"]})
        expected = [p.strip() for p in src["license_expected"].split(" OR ")]
        expected_ok = all(e in detected for e in expected)
        extra_refused = [lic for lic in detected if lic not in ALLOWED_LICENSES]
        license_ok = expected_ok and not extra_refused
        ok_all = ok_all and license_ok
        row = {
            "id": src["id"], "repo": src["repo"], "tag": src["tag"], "commit": src["commit"],
            "url": url, "archive": str(dest.as_posix()), "bytes": size, "sha256": sha,
            "fetch": state, "license_expected": src["license_expected"],
            "license_detected": detected, "license_files": licenses, "license_ok": license_ok,
            "license_rule": "root LICENSE files; keywords only; read before the snapshot is recorded",
        }
        rows.append(row)
        print(f"{src['id']}: {size} bytes sha256 {sha} license {detected} ok={license_ok} ({state})")

    report = {
        "schema": 1,
        "task": "P4.2",
        "date": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "method": "GitHub tarball of the pinned commit (codeload), streamed and hashed by fetch_sources.py",
        "allowed_licenses": list(ALLOWED_LICENSES),
        "sources": rows,
        "all_licenses_ok": ok_all,
    }
    args.out.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"report: {args.out}")
    return 0 if ok_all else 1


if __name__ == "__main__":
    sys.exit(main())
