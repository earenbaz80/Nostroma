"""Curated Other GGUF catalog: verified entries kept in ``gguf_curated.json``.

The catalog is a static list maintained by Nostroma. Each entry pins one
Hugging Face repository revision to a complete model group, its exact size and
the SHA-256 of every file. This module never touches the network: the
maintenance script (``packaging/gguf_catalog_tool.py``) adds and verifies
entries against Hugging Face, and the app and API only read the file.
"""

from __future__ import annotations

import json
import re
from datetime import date
from pathlib import Path
from typing import Any

from nostroma_control import gguf_catalog as catalog
from nostroma_control.gguf_catalog import GGUFError

CATALOG_PATH = Path(__file__).with_name("gguf_curated.json")
SCHEMA_VERSION = 1
MAX_ENTRIES = 200
MAX_FILES = 512
_MAX_TITLE = 120
_MAX_NOTE = 300
_MAX_LICENSE = 80
_MAX_TAG = 40
_MAX_TAGS = 10
_DATE = re.compile(r"^\d{4}-\d{2}-\d{2}\Z")
_SHA256 = re.compile(r"^[0-9a-f]{64}\Z")
_COMMIT = re.compile(r"^[0-9a-f]{40,64}\Z")
_ENTRY_KEYS = frozenset({"repo", "commit", "group_key", "quant", "title", "license", "note", "vision",
                         "projector", "tags", "total_bytes", "files"})
_REQUIRED_KEYS = frozenset({"repo", "commit", "group_key", "quant", "title", "total_bytes", "files"})


def _fail(message: str) -> GGUFError:
    return GGUFError(f"Curated GGUF catalog is invalid: {message}", "invalid_catalog")


def _text(value: Any, field: str, *, maximum: int, optional: bool = False) -> str | None:
    if value is None and optional:
        return None
    if not isinstance(value, str) or not value.strip() or len(value) > maximum:
        raise _fail(f"{field} must be a short text.")
    return value.strip()


def _check_group_key(value: Any) -> str:
    if not isinstance(value, str) or not value or len(value) > 300 or "\\" in value or "\0" in value:
        raise _fail("group_key is invalid.")
    if value.startswith("/") or any(part in ("", ".", "..") for part in value.split("/")):
        raise _fail("group_key is invalid.")
    return value


def entry_id(entry: dict) -> str:
    """Stable identity of one curated entry: repository and model group."""
    return f"{entry['repo']}:{entry['group_key']}"


def validate_entry(raw: Any) -> dict:
    """Validate one catalog entry and return it with plain, normalized fields."""
    if not isinstance(raw, dict):
        raise _fail("an entry must be an object.")
    unknown = set(raw) - _ENTRY_KEYS
    if unknown:
        raise _fail(f"unknown field(s): {', '.join(sorted(unknown))}.")
    missing = _REQUIRED_KEYS - set(raw)
    if missing:
        raise _fail(f"missing field(s): {', '.join(sorted(missing))}.")
    repo = catalog.parse_repo_ref(raw["repo"])
    commit = raw["commit"]
    if not isinstance(commit, str) or not _COMMIT.fullmatch(commit.lower()):
        raise _fail(f"{repo}: commit must be a pinned commit SHA.")
    group_key = _check_group_key(raw["group_key"])
    quant = _text(raw["quant"], "quant", maximum=40)
    title = _text(raw["title"], "title", maximum=_MAX_TITLE)
    license_name = _text(raw.get("license"), "license", maximum=_MAX_LICENSE, optional=True)
    note = _text(raw.get("note"), "note", maximum=_MAX_NOTE, optional=True)
    vision = raw.get("vision", False)
    if type(vision) is not bool:
        raise _fail(f"{repo}: vision must be true or false.")
    projector = raw.get("projector")
    if vision:
        if not isinstance(projector, str) or not projector or not catalog.is_projector_name(projector):
            raise _fail(f"{repo}: a vision entry needs one mmproj projector file name.")
        projector = catalog.validate_relative_path(projector)
    elif projector is not None:
        raise _fail(f"{repo}: projector must be null when vision is false.")
    tags_raw = raw.get("tags", [])
    if not isinstance(tags_raw, list) or len(tags_raw) > _MAX_TAGS:
        raise _fail(f"{repo}: tags must be a short list.")
    tags = sorted({_text(tag, "tag", maximum=_MAX_TAG) for tag in tags_raw})
    total = raw["total_bytes"]
    if type(total) is not int or total < 1:
        raise _fail(f"{repo}: total_bytes must be a positive whole number.")
    files_raw = raw["files"]
    if not isinstance(files_raw, list) or not files_raw or len(files_raw) > MAX_FILES:
        raise _fail(f"{repo}: files must be a non-empty list.")
    files = []
    seen = set()
    for item in files_raw:
        if not isinstance(item, dict) or set(item) != {"path", "size", "sha256"}:
            raise _fail(f"{repo}: every file needs path, size and sha256 only.")
        path = catalog.validate_relative_path(item["path"])
        if not path.lower().endswith(".gguf") or catalog.is_projector_name(path):
            raise _fail(f"{repo}: {path} is not a model file.")
        size = item["size"]
        if type(size) is not int or size < 1:
            raise _fail(f"{repo}: {path} has an invalid size.")
        sha = item["sha256"]
        if not isinstance(sha, str) or not _SHA256.fullmatch(sha.lower()):
            raise _fail(f"{repo}: {path} needs a SHA-256.")
        if path in seen:
            raise _fail(f"{repo}: {path} is listed twice.")
        seen.add(path)
        files.append({"path": path, "size": size, "sha256": sha.lower()})
    if sum(item["size"] for item in files) != total:
        raise _fail(f"{repo}: total_bytes does not match the file sizes.")
    if projector is not None and projector in seen:
        raise _fail(f"{repo}: the projector is listed as a model file too.")
    return {
        "repo": repo, "commit": commit.lower(), "group_key": group_key, "quant": quant, "title": title,
        "license": license_name, "note": note, "vision": vision, "projector": projector, "tags": tags,
        "total_bytes": total, "files": files,
    }


def validate_catalog(raw: Any) -> dict:
    """Validate the whole catalog file and return ``{schema_version, updated, entries}``."""
    if not isinstance(raw, dict) or set(raw) != {"schema_version", "updated", "models"}:
        raise _fail("the file needs schema_version, updated and models only.")
    if raw["schema_version"] != SCHEMA_VERSION:
        raise _fail(f"unsupported schema_version {raw['schema_version']!r}.")
    updated = raw["updated"]
    if not isinstance(updated, str) or not _DATE.fullmatch(updated):
        raise _fail("updated must be a date like 2026-12-29.")
    models_raw = raw["models"]
    if not isinstance(models_raw, list) or len(models_raw) > MAX_ENTRIES:
        raise _fail("models must be a list.")
    entries = []
    seen = set()
    for item in models_raw:
        entry = validate_entry(item)
        key = (entry["repo"].lower(), entry["commit"], entry["group_key"])
        if key in seen:
            raise _fail(f"{entry['repo']} · {entry['group_key']} is listed twice.")
        seen.add(key)
        entries.append(entry)
    return {"schema_version": SCHEMA_VERSION, "updated": updated, "entries": entries}


def load_catalog(path: str | Path | None = None) -> dict:
    """Read and validate the curated catalog file (no network)."""
    file = Path(path) if path is not None else CATALOG_PATH
    try:
        raw = json.loads(file.read_text(encoding="utf-8-sig"))
    except FileNotFoundError:
        raise GGUFError(f"The curated GGUF catalog file was not found: {file}.", "catalog_missing") from None
    except (OSError, UnicodeError, ValueError):
        raise _fail(f"{file.name} could not be read as JSON.") from None
    return validate_catalog(raw)


def dump_catalog(entries: list[dict], *, updated: str | None = None) -> dict:
    """Return the plain catalog object the tool writes; entries are validated first."""
    checked = validate_catalog({"schema_version": SCHEMA_VERSION,
                                "updated": updated or date.today().isoformat(),
                                "models": [validate_entry(entry) for entry in entries]})
    return {"schema_version": SCHEMA_VERSION, "updated": checked["updated"], "models": checked["entries"]}


def verify_entry(entry: dict, opened: dict) -> list[str]:
    """Compare one catalog entry with what Hugging Face returns for its pinned commit."""
    problems: list[str] = []
    repo = entry["repo"]
    if str(opened.get("commit") or "").lower() != entry["commit"]:
        problems.append(f"{repo}: commit changed (catalog {entry['commit'][:12]}, Hugging Face {str(opened.get('commit') or '')[:12]}).")
    group = next((g for g in opened.get("groups") or [] if g.get("group_key") == entry["group_key"]), None)
    if group is None:
        return problems + [f"{repo}: model group {entry['group_key']!r} is no longer in the repository."]
    if not group.get("downloadable"):
        problems.append(f"{repo}: model group {entry['group_key']!r} is not downloadable ({group.get('reason') or 'incomplete'}).")
    if group.get("not_verified_for_text_chat"):
        problems.append(f"{repo}: model group {entry['group_key']!r} is marked as not verified for text chat.")
    have = [{"path": f.get("path"), "size": f.get("size"), "sha256": f.get("sha256")} for f in group.get("files") or []]
    if have != entry["files"]:
        problems.append(f"{repo}: the model files (path, size or SHA-256) changed.")
    if (group.get("total_bytes") or 0) != entry["total_bytes"]:
        problems.append(f"{repo}: the model size changed.")
    license_now = opened.get("license")
    if entry["license"] is not None and license_now != entry["license"]:
        problems.append(f"{repo}: license changed (catalog {entry['license']}, Hugging Face {license_now or 'none'}).")
    if entry["vision"]:
        projector = next((p for p in opened.get("projectors") or []
                          if p.get("name") == entry["projector"] or p.get("path") == entry["projector"]), None)
        if projector is None:
            problems.append(f"{repo}: vision projector {entry['projector']!r} is no longer in the repository.")
        elif not projector.get("downloadable"):
            problems.append(f"{repo}: vision projector {entry['projector']!r} is not downloadable.")
    return problems


def _installed(data_dir=None, models_dir=None, environ=None) -> dict[tuple[str, str, str], dict]:
    from nostroma_control import gguf_library
    ready = {row["id"]: row["ready"] for row in gguf_library.installed_entries(data_dir=data_dir, models_dir=models_dir, environ=environ)}
    found: dict[tuple[str, str, str], dict] = {}
    for record in gguf_library.list_library(data_dir=data_dir, environ=environ)["models"]:
        if record.get("source") != "download":
            continue
        key = (str(record.get("repo") or "").lower(), str(record.get("commit") or "").lower(), str(record.get("group_key") or ""))
        found[key] = {"id": record["id"], "ready": ready.get(record["id"], False)}
    return found


def catalog_entries(*, data_dir=None, models_dir=None, environ=None, path: str | Path | None = None, feed=None) -> dict:
    """The curated entries, each marked with the local library model of the same verified revision. ``feed`` is a ``feed_models.LoadedCatalog``:
    when the signed feed carries the ``gguf_models`` member, that list replaces the embedded catalog (a newer feed adds or withdraws models);
    otherwise the embedded ``gguf_curated.json`` stays in use."""
    if feed is not None and getattr(feed, "entries", None) is not None:
        loaded = {"schema_version": SCHEMA_VERSION, "updated": feed.updated or date.today().isoformat(),
                  "entries": [validate_entry(item) for item in feed.entries]}
    else:
        loaded = load_catalog(path)
    installed = _installed(data_dir=data_dir, models_dir=models_dir, environ=environ)
    entries = []
    seen = set()
    for entry in loaded["entries"]:
        key = (entry["repo"].lower(), entry["commit"], entry["group_key"])
        if key in seen:
            continue
        seen.add(key)
        entries.append({"id": entry_id(entry), **entry, "installed": installed.get(key)})
    return {"schema_version": loaded["schema_version"], "updated": loaded["updated"],
            "entries": entries, "count": len(entries)}
