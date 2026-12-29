#!/usr/bin/env python3
"""Keep the curated Other GGUF catalog (nostroma_control/gguf_curated.json).

Commands
--------
add REPO --group GROUP
    Read one repository from Hugging Face, pin its current commit and add (or
    update) the chosen model group in the catalog.
verify [--offline] [--feed SOURCE]
    Check every catalog entry against Hugging Face: the commit, the model
    group, every file's size and SHA-256, the licence and the vision projector.
    A request that fails because Hugging Face does not answer is retried and
    reported apart from a real difference: exit 0 when everything matches, 1
    when an entry differs, 2 when Hugging Face did not answer for an entry.
    --feed also checks the gguf_models member of a signed update feed (a URL
    or a folder) when the feed carries one; a feed that cannot be read is a
    warning, never a catalog failure.
    --offline only validates the file's shape and needs no network.
updates
    List the entries whose Hugging Face repository has a newer commit than the
    pinned one and say whether main keeps the same files or changed them.
refresh
    Bring the catalog back in line with Hugging Face: an entry that no longer
    matches is read again from the repository's main (title, note, tags and
    projector are kept); an entry whose main only moved the commit while the
    files and sizes stayed the same gets the new commit. An entry whose main
    has new files is left for review.
list
    Show the entries in the catalog.
export-feed DIR [--catalog FILE]
    Write one <name>.entry.json per curated entry into DIR: the folder
    `packaging/feed_tool.py build-feed --gguf-models DIR` reads for the signed
    feed's gguf_models member. The release workflow runs it before build-feed.

The script uses the same catalog code as the app (nostroma_control), so a
catalog entry is exactly what the app's download path accepts.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from nostroma_control import gguf_catalog, gguf_curated  # noqa: E402
from nostroma_control.gguf_catalog import GGUFError  # noqa: E402

CATALOG = ROOT / "nostroma_control" / "gguf_curated.json"
# Failures that may go away by themselves: no answer, a rate limit, a server error, an unreadable answer.
_RETRYABLE = frozenset({"offline", "rate_limited", "http", "invalid_response"})


def _mib(n: int | None) -> str:
    if not n:
        return "0 MB"
    return f"{n / (1024 * 1024):,.0f} MB" if n >= 10 * 1024 * 1024 else f"{n / (1024 * 1024):,.1f} MB"


def _plural(n: int) -> str:
    return "1 entry" if n == 1 else f"{n} entries"


def _load_entries(path: Path) -> list[dict]:
    if not path.exists():
        return []
    return gguf_curated.load_catalog(path)["entries"]


def _write(path: Path, entries: list[dict]) -> None:
    document = gguf_curated.dump_catalog(entries)
    with open(path, "w", encoding="utf-8", newline="\n") as handle:
        handle.write(json.dumps(document, indent=2, ensure_ascii=False) + "\n")


def _group_files(group: dict) -> list[dict]:
    return [{"path": f.get("path"), "size": f.get("size"), "sha256": f.get("sha256")} for f in group.get("files") or []]


def _find_group(opened: dict, wanted: str) -> dict:
    groups = opened.get("groups") or []
    low = wanted.strip().lower()
    for group in groups:
        if str(group.get("group_key") or "").lower() == low:
            return group
    matches = [g for g in groups if str(g.get("quant") or "").lower() == low]
    if len(matches) == 1:
        return matches[0]
    if len(matches) > 1:
        names = ", ".join(str(g.get("group_key")) for g in matches[:12])
        raise GGUFError(f"More than one group has the quantization '{wanted}'. Pass --group with one of: {names}.", "choose_group")
    names = ", ".join(str(g.get("quant") or g.get("group_key")) for g in groups[:12])
    raise GGUFError(f"No model group called '{wanted}' is in this repository. It offers: {names}.", "no_group")


def _find_projector(opened: dict, wanted: str) -> dict:
    low = wanted.strip().lower()
    for projector in opened.get("projectors") or []:
        if str(projector.get("name") or "").lower() == low or str(projector.get("path") or "").lower() == low:
            return projector
    names = ", ".join(str(p.get("name")) for p in (opened.get("projectors") or [])[:12])
    raise GGUFError(f"No projector called '{wanted}' is in this repository."
                    + (f" It offers: {names}." if names else " It has no projector files."), "no_projector")


def _open_with_retry(repo: str, revision: str, *, attempts: int = 3, wait: float = 2.0) -> dict:
    """open_repository, with another try while the failure may be transient (no answer, rate limit, server error)."""
    tries = max(1, int(attempts))
    pause = max(0.0, float(wait))
    for attempt in range(1, tries + 1):
        try:
            return gguf_catalog.open_repository(repo, revision=revision)
        except GGUFError as exc:
            if attempt >= tries or exc.code not in _RETRYABLE:
                raise
            if pause:
                time.sleep(pause)
    raise AssertionError("unreachable")


def cmd_add(args) -> int:
    path = Path(args.catalog) if args.catalog else CATALOG
    opened = gguf_catalog.open_repository(args.repo, revision=args.revision)
    group = _find_group(opened, args.group)
    if not group.get("downloadable"):
        raise GGUFError(f"The group '{group.get('group_key')}' is not downloadable: {group.get('reason') or 'incomplete'}.", "not_downloadable")
    if group.get("not_verified_for_text_chat"):
        raise GGUFError(f"The group '{group.get('group_key')}' is not verified for text chat.", "not_verified")
    license_name = (args.license or opened.get("license") or "").strip() or None
    if args.require_license and not license_name:
        raise GGUFError(f"Hugging Face names no licence for {opened['repo']}. Pass --license explicitly if it is known.", "license")
    projector = None
    if args.projector:
        chosen = _find_projector(opened, args.projector)
        if not chosen.get("downloadable"):
            raise GGUFError(f"The projector '{chosen.get('name')}' is not downloadable: {chosen.get('reason') or 'no pinned SHA-256'}.", "not_downloadable")
        projector = str(chosen.get("name"))
    quant = group.get("quant") or str(group.get("base") or group["group_key"])
    entry = {
        "repo": opened["repo"],
        "commit": opened["commit"],
        "group_key": group["group_key"],
        "quant": quant,
        "title": args.title.strip() if args.title else f"{group.get('base') or group['group_key']} · {quant}",
        "license": license_name,
        "note": args.note.strip() if args.note else None,
        "vision": projector is not None,
        "projector": projector,
        "tags": list(args.tag or []),
        "total_bytes": group["total_bytes"],
        "files": [{"path": f["path"], "size": f["size"], "sha256": f["sha256"]} for f in group["files"]],
    }
    entry = gguf_curated.validate_entry(entry)
    entries = [item for item in _load_entries(path)
               if (item["repo"].lower(), item["group_key"]) != (entry["repo"].lower(), entry["group_key"])]
    entries.append(entry)
    _write(path, entries)
    print(f"Added {gguf_curated.entry_id(entry)}: {entry['title']} ({_mib(entry['total_bytes'])}, "
          f"{len(entry['files'])} file(s), commit {entry['commit'][:12]}).")
    return 0


def _feed_entries(source: str) -> list[dict] | None:
    """The curated entries of a signed update feed (URL or folder), or None when it cannot be checked.
    A feed without the gguf_models member is not an error: the embedded catalog stays in use."""
    from nostroma_control import feed_models, signing
    try:
        trusted = signing.load_trusted_keys()
    except signing.SignatureError as exc:
        print(f"WARN The update feed was not checked: {exc}")
        return None
    if not trusted:
        print("WARN The update feed was not checked: this build has no trusted update keys.")
        return None
    with tempfile.TemporaryDirectory(prefix="gguf-feed-") as scratch:
        try:
            loaded = feed_models.load_gguf_catalog(source, fetch=True, root=scratch, trusted=trusted, say=lambda *_: None)
        except Exception as exc:  # noqa: BLE001 - the feed is extra: a broken feed never hides the catalog result
            print(f"WARN The update feed {source} was not checked ({type(exc).__name__}: {exc}).")
            return None
    if loaded.via != "feed":
        print(f"WARN The update feed {source} could not be read or its signature did not verify; nothing was checked for it.")
        return None
    if loaded.entries is None:
        print(f"Feed {source}: no gguf_models member; nothing to check.")
        return []
    for dropped in loaded.dropped or ():
        print(f"WARN The update feed {source} has a malformed entry that was left out: {dropped}")
    print(f"Feed {source}: {_plural(len(loaded.entries))} (sequence {loaded.sequence}).")
    return list(loaded.entries)


def _verify_entries(entries, *, prefix: str, attempts: int, wait: float, diffs: list[str], errors: list[str]) -> None:
    for entry in entries:
        name = f"{prefix}{gguf_curated.entry_id(entry)}"
        try:
            opened = _open_with_retry(entry["repo"], entry["commit"], attempts=attempts, wait=wait)
            found = gguf_curated.verify_entry(entry, opened)
        except GGUFError as exc:
            errors.append(f"{name}: {exc}")
            print(f"ERROR {name}")
            print(f"  - {exc}")
            continue
        if found:
            diffs.extend(found)
            print(f"FAIL {name}")
            for line in found:
                print(f"  - {line}")
        else:
            print(f"OK   {name}  ({_mib(entry['total_bytes'])}, commit {entry['commit'][:12]})")


def cmd_verify(args) -> int:
    path = Path(args.catalog) if args.catalog else CATALOG
    loaded = gguf_curated.load_catalog(path)
    if args.offline:
        print(json.dumps({"ok": True, "offline": True, "count": len(loaded["entries"]),
                          "entries": [gguf_curated.entry_id(e) for e in loaded["entries"]]}, ensure_ascii=False))
        return 0
    diffs: list[str] = []
    errors: list[str] = []
    _verify_entries(loaded["entries"], prefix="", attempts=args.attempts, wait=args.retry_wait, diffs=diffs, errors=errors)
    feed_entries = _feed_entries(args.feed) if args.feed else []
    if feed_entries:
        _verify_entries(feed_entries, prefix="feed ", attempts=args.attempts, wait=args.retry_wait, diffs=diffs, errors=errors)
    if diffs:
        print(f"{len(diffs)} problem(s) found; nothing was changed.")
        if errors:
            print(f"{_plural(len(errors))} could not be checked because Hugging Face did not answer.")
        return 1
    if errors:
        print(f"Hugging Face did not answer for {_plural(len(errors))}; nothing was changed.")
        return 2
    total = len(loaded["entries"]) + len(feed_entries or [])
    print("1 entry matches Hugging Face." if total == 1 else f"All {total} entries match Hugging Face.")
    return 0


def cmd_updates(args) -> int:
    path = Path(args.catalog) if args.catalog else CATALOG
    loaded = gguf_curated.load_catalog(path)
    failed = 0
    for entry in loaded["entries"]:
        name = gguf_curated.entry_id(entry)
        try:
            opened = _open_with_retry(entry["repo"], "main", attempts=args.attempts, wait=args.retry_wait)
        except GGUFError as exc:
            failed += 1
            print(f"ERROR {name}")
            print(f"  - {exc}")
            continue
        commit = str(opened.get("commit") or "")
        if commit == entry["commit"]:
            print(f"UP TO DATE    {name}")
            continue
        span = f"commit {entry['commit'][:12]} -> {commit[:12]}"
        group = next((g for g in opened.get("groups") or [] if g.get("group_key") == entry["group_key"]), None)
        if group is None:
            print(f"REVIEW        {name}  ({span}; the model group is no longer in main)")
            continue
        same = (group.get("downloadable") is not False and _group_files(group) == entry["files"]
                and (group.get("total_bytes") or 0) == entry["total_bytes"])
        if same:
            print(f"SAME FILES    {name}  ({span}; the files and sizes did not change)")
        else:
            print(f"FILES CHANGED {name}  ({span}; main has different files or sizes)")
    if failed:
        print(f"Hugging Face did not answer for {_plural(failed)}.")
        return 2
    return 0


def cmd_refresh(args) -> int:
    path = Path(args.catalog) if args.catalog else CATALOG
    loaded = gguf_curated.load_catalog(path)
    entries = list(loaded["entries"])
    changed = 0
    failed = 0
    for index, entry in enumerate(entries):
        name = gguf_curated.entry_id(entry)
        try:
            head = _open_with_retry(entry["repo"], "main", attempts=args.attempts, wait=args.retry_wait)
        except GGUFError as exc:
            failed += 1
            print(f"ERROR {name}")
            print(f"  - {exc}")
            continue
        try:
            pinned = _open_with_retry(entry["repo"], entry["commit"], attempts=args.attempts, wait=args.retry_wait)
            found = gguf_curated.verify_entry(entry, pinned)
        except GGUFError as exc:
            if exc.code != "not_found":
                failed += 1
                print(f"ERROR {name}")
                print(f"  - {exc}")
                continue
            found = [f"{entry['repo']}: the pinned commit was not found."]
        commit = str(head.get("commit") or "")
        group = next((g for g in head.get("groups") or [] if g.get("group_key") == entry["group_key"]), None)
        if group is None:
            print(f"SKIP {name}: the model group {entry['group_key']!r} is no longer in main.")
            continue
        if not group.get("downloadable"):
            print(f"SKIP {name}: the model group in main is not downloadable ({group.get('reason') or 'incomplete'}).")
            continue
        files = _group_files(group)
        total = group.get("total_bytes") or entry["total_bytes"]
        same_files = files == entry["files"] and total == entry["total_bytes"]
        if not found:
            if commit == entry["commit"]:
                print(f"UNCHANGED {name}")
                continue
            if not same_files:
                print(f"REVIEW {name}: main has different files (commit {entry['commit'][:12]} -> {commit[:12]}); left for review.")
                continue
            label = "PINNED"
        else:
            label = "REFRESHED"
        if entry["vision"]:
            chosen = next((p for p in head.get("projectors") or []
                           if p.get("name") == entry["projector"] or p.get("path") == entry["projector"]), None)
            if chosen is None or not chosen.get("downloadable"):
                print(f"SKIP {name}: the vision projector {entry['projector']!r} is no longer downloadable in main.")
                continue
        candidate = dict(entry, commit=commit, files=files, total_bytes=total,
                         license=head.get("license") or entry["license"], quant=str(group.get("quant") or entry["quant"]))
        try:
            candidate = gguf_curated.validate_entry(candidate)
        except GGUFError as exc:
            print(f"SKIP {name}: {exc}")
            continue
        remaining = gguf_curated.verify_entry(candidate, head)
        if remaining:
            print(f"SKIP {name}: the entry still differs from main ({remaining[0]})")
            continue
        if candidate == entry:
            print(f"UNCHANGED {name}")
            continue
        entries[index] = candidate
        changed += 1
        print(f"{label} {name}  (commit {entry['commit'][:12]} -> {commit[:12]})")
    if changed:
        _write(path, entries)
        print(f"{_plural(changed)} updated in {path.name}.")
    else:
        print("Nothing to refresh; the catalog was not changed.")
    if failed:
        print(f"Hugging Face did not answer for {_plural(failed)}.")
        return 2
    return 0


def cmd_list(args) -> int:
    path = Path(args.catalog) if args.catalog else CATALOG
    loaded = gguf_curated.load_catalog(path)
    for entry in loaded["entries"]:
        vision = f"  vision: {entry['projector']}" if entry["vision"] else ""
        print(f"{gguf_curated.entry_id(entry)}  {entry['title']}  {_mib(entry['total_bytes'])}  "
              f"{entry['license'] or 'license not named'}  commit {entry['commit'][:12]}{vision}")
    return 0


def _entry_filename(entry: dict, index: int) -> str:
    stem = re.sub(r"[^a-z0-9]+", "-", gguf_curated.entry_id(entry).lower()).strip("-")
    # build-feed reads the folder sorted by file name: the number keeps the catalog's order.
    return f"{index:04d}-{stem or 'entry'}.entry.json"


def cmd_export_feed(args) -> int:
    path = Path(args.catalog) if args.catalog else CATALOG
    entries = gguf_curated.load_catalog(path)["entries"]
    folder = Path(args.folder)
    folder.mkdir(parents=True, exist_ok=True)
    for old in folder.glob("*.entry.json"):
        old.unlink()
    names: dict[str, str] = {}
    for index, entry in enumerate(entries, 1):
        name = _entry_filename(entry, index)
        if name in names:
            raise GGUFError(f"{gguf_curated.entry_id(entry)}: the file name {name} is already used by {names[name]}.", "duplicate")
        names[name] = gguf_curated.entry_id(entry)
        with open(folder / name, "w", encoding="utf-8", newline="\n") as handle:
            handle.write(json.dumps(gguf_curated.validate_entry(entry), indent=2, ensure_ascii=False) + "\n")
    print(f"Wrote {_plural(len(entries))} to {folder} for feed_tool.py build-feed --gguf-models.")
    return 0


def _network_arguments(parser) -> None:
    parser.add_argument("--catalog", help="catalog file (default: nostroma_control/gguf_curated.json)")
    parser.add_argument("--attempts", type=int, default=3,
                        help="tries per entry when Hugging Face does not answer (default 3)")
    parser.add_argument("--retry-wait", type=float, default=2.0,
                        help="seconds to wait between tries (default 2)")


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="gguf_catalog_tool", description="Maintain the curated Other GGUF catalog.")
    sub = ap.add_subparsers(dest="command", required=True)
    add = sub.add_parser("add", help="pin and add (or update) one model group from Hugging Face")
    add.add_argument("repo", help="Hugging Face repository, owner/repo")
    add.add_argument("--group", required=True, help="model group: a quant such as Q4_K_M, or the exact group_key")
    add.add_argument("--revision", default="main")
    add.add_argument("--title", help="short name shown in the app")
    add.add_argument("--note", help="one short sentence about the model")
    add.add_argument("--projector", help="mmproj file name to recommend for pictures")
    add.add_argument("--license", help="licence when Hugging Face does not name one")
    add.add_argument("--require-license", action="store_true", help="refuse an entry without a licence")
    add.add_argument("--tag", action="append", help="short tag; may be repeated")
    add.add_argument("--catalog", help="catalog file (default: nostroma_control/gguf_curated.json)")
    verify = sub.add_parser("verify", help="check every entry against Hugging Face")
    verify.add_argument("--offline", action="store_true", help="only validate the catalog file, with no network")
    verify.add_argument("--feed", help="signed update feed (URL or folder) whose gguf_models member is checked too")
    _network_arguments(verify)
    updates = sub.add_parser("updates", help="list entries with a newer commit in Hugging Face, and whether the files changed")
    _network_arguments(updates)
    refresh = sub.add_parser("refresh", help="update the entries that no longer match Hugging Face, and pins whose files did not change")
    _network_arguments(refresh)
    listing = sub.add_parser("list", help="show the catalog entries")
    listing.add_argument("--catalog")
    export = sub.add_parser("export-feed", help="write the catalog as one <name>.entry.json per entry for feed_tool.py build-feed --gguf-models")
    export.add_argument("folder", help="folder to write the *.entry.json files into (old *.entry.json files there are removed)")
    export.add_argument("--catalog", help="catalog file (default: nostroma_control/gguf_curated.json)")
    args = ap.parse_args(argv)
    try:
        if args.command == "add":
            return cmd_add(args)
        if args.command == "verify":
            return cmd_verify(args)
        if args.command == "updates":
            return cmd_updates(args)
        if args.command == "refresh":
            return cmd_refresh(args)
        if args.command == "export-feed":
            return cmd_export_feed(args)
        return cmd_list(args)
    except GGUFError as exc:
        print(f"gguf_catalog_tool: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
