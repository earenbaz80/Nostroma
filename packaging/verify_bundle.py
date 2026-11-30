#!/usr/bin/env python3
"""Check an offline bundle against nostroma-offline-bundle.json. Python 3.8 or newer, nothing else.

    python packaging/verify_bundle.py "/path/to/nostroma-offline-0.1.62-cuda13"

`packaging/offline_bundle.py build` copies this file into the bundle, beside the manifest, so the computer that gets the
folder can run it without a checkout or Nostroma Control: it reads the manifest, recomputes its digest and hashes every
file the manifest lists, so a file that was cut short, changed or left behind by the copy is named.

It is a transfer check. It does not replace the engine package's own check: Nostroma checks every file of the package
against engine-component.json when the engine starts, and `packaging/offline_bundle.py verify` (which runs
`nostroma_control.engine_component`) does the same next to the bundle check on a computer that has a checkout.

The same rules as the rest of the bundle: no imports outside the standard library, so the file runs where nothing is
installed.
"""

import hashlib
import json
import sys
from pathlib import Path

MANIFEST = "nostroma-offline-bundle.json"
BLOCK = 1 << 20


def sha256(path):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(BLOCK), b""):
            digest.update(block)
    return digest.hexdigest()


def check(root):
    """The bundle's problems as a plain sentence, or None when it is whole. Reads only `root`."""
    root = Path(root)
    try:
        manifest = json.loads((root / MANIFEST).read_text(encoding="utf-8-sig"))
    except (OSError, ValueError) as exc:
        return "%s cannot be read (%s)" % (root / MANIFEST, type(exc).__name__)
    if not isinstance(manifest, dict):
        return "%s is not a bundle manifest" % (root / MANIFEST)
    body = {key: value for key, value in manifest.items() if key != "digest"}
    digest = hashlib.sha256(json.dumps(body, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")).hexdigest()
    if manifest.get("digest") != digest:
        return "the bundle manifest itself changed (its digest is %s)" % digest[:12]
    listed = {item["path"]: item for item in manifest.get("files") or []}
    here = set()
    for path in root.rglob("*"):
        if path.is_file() and not path.is_symlink():
            rel = path.relative_to(root).as_posix()
            if rel == MANIFEST or any(part.startswith(".") for part in rel.split("/")):
                continue
            here.add(rel)
    for rel in sorted(listed):
        if rel not in here:
            return "%s is missing" % rel
        size = (root / rel).stat().st_size
        if size != listed[rel].get("bytes"):
            return "%s is %d bytes, the manifest says %s" % (rel, size, listed[rel].get("bytes"))
        if sha256(root / rel) != listed[rel].get("sha256"):
            return "%s does not match its recorded SHA-256" % rel
    extra = sorted(here - set(listed))
    if extra:
        return "%s is in the folder and not in the manifest" % extra[0]
    return None


def main(argv=None):
    root = Path(argv[0]) if argv else Path(__file__).resolve().parent
    problem = check(root)
    if problem:
        print("error: " + problem)
        return 1
    try:
        manifest = json.loads((Path(root) / MANIFEST).read_text(encoding="utf-8-sig"))
    except (OSError, ValueError):                       # check() already passed, so this cannot fail
        manifest = {}
    engine = manifest.get("engine") or {}
    model = manifest.get("model") or {}
    print("bundle verified: engine %s %s, model %s (%s files)"
          % (engine.get("component"), engine.get("version"), model.get("name"), model.get("files")))
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
