"""Generic GGUF library: identity, records, storage, local import, settings and run configs.

Nothing in the default Nostroma path imports or calls this module. Generic
metadata and run configs live under ``<data>/gguf/``; managed weights live
under ``<models>/gguf/<id>/``. Existing model folders and run configs are not
touched.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import stat
import tempfile
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterable

from nostroma_control import atomic, discovery, gguf_preflight
from nostroma_control import gguf_catalog as catalog
from nostroma_control.gguf_catalog import GGUFError
from nostroma_control.profiles import ProfileError

GGUF_ID = re.compile(r"^gguf-(?:local-)?[a-z0-9](?:[a-z0-9-]*[a-z0-9])?-[0-9a-f]{8}\Z")
_RECORD_KEYS = frozenset({
    "schema_version", "id", "source", "repo", "commit", "revision", "group_key", "quant", "title", "license",
    "files", "total_bytes", "created", "status", "loadable", "reason", "context_length",
    "declared_context_length", "architecture", "block_count", "embedding_length", "head_count",
    "head_count_kv", "key_length", "value_length", "file_type", "text_only",
})
_MAX_RECORD_BYTES = 1024 * 1024
DEFAULT_CONTEXT = 8192


# ----------------------------------------------------------------------------------------------------------- paths

def _env(environ=None):
    return os.environ if environ is None else environ


def base_data_dir(environ=None) -> Path:
    """The installed data folder (``NOSTROMA_DATA_DIR`` or the shared data-folder rule)."""
    env = _env(environ)
    explicit = (env.get("NOSTROMA_DATA_DIR") or "").strip()
    if explicit:
        return Path(explicit).expanduser()
    return discovery.data_dir(Path.home() / "Nostroma", environ=env)[0]


def data_root(data_dir: str | os.PathLike | None = None, *, environ=None) -> Path:
    """``<data>/gguf``: records, run configs and job state."""
    base = Path(data_dir).expanduser() if data_dir is not None else base_data_dir(environ)
    return Path(os.path.abspath(base)) / "gguf"


def models_root(models_dir: str | os.PathLike | None = None, *, data_dir=None, environ=None) -> Path:
    """``<models>/gguf``: managed model folders. Local imports never live here."""
    env = _env(environ)
    raw = models_dir if models_dir is not None else (env.get("NOSTROMA_MODELS_DIR") or "").strip()
    if raw:
        base = Path(raw).expanduser()
    else:
        base = Path(data_dir).expanduser() if data_dir is not None else base_data_dir(env)
        base = base / "models"
    return Path(os.path.abspath(base)) / "gguf"


def library_dir(*, data_dir=None, environ=None) -> Path:
    return data_root(data_dir, environ=environ) / "library"


def runs_dir(*, data_dir=None, environ=None) -> Path:
    return data_root(data_dir, environ=environ) / "runs"


def jobs_dir(*, data_dir=None, environ=None) -> Path:
    return data_root(data_dir, environ=environ) / "jobs"


def locks_dir(*, data_dir=None, environ=None) -> Path:
    return data_root(data_dir, environ=environ) / "locks"


def record_path(model_id: str, *, data_dir=None, environ=None) -> Path:
    _check_id(model_id)
    return library_dir(data_dir=data_dir, environ=environ) / f"{model_id}.json"


def managed_model_dir(model_id: str, *, models_dir=None, data_dir=None, environ=None) -> Path:
    _check_id(model_id)
    return models_root(models_dir, data_dir=data_dir, environ=environ) / model_id


def run_config_path(model_id: str, *, data_dir=None, environ=None) -> Path:
    _check_id(model_id)
    return runs_dir(data_dir=data_dir, environ=environ) / f"{model_id}.json"


def job_path(model_id: str, *, data_dir=None, environ=None) -> Path:
    _check_id(model_id)
    return jobs_dir(data_dir=data_dir, environ=environ) / f"{model_id}.json"


def _check_id(model_id: Any) -> str:
    if not isinstance(model_id, str) or not GGUF_ID.fullmatch(model_id):
        raise GGUFError(f"Unknown generic GGUF model id: {model_id!r}.", "invalid_id")
    return model_id


def default_context(declared_context: int | None) -> int:
    """8,192 tokens, capped by the model's declared context."""
    if type(declared_context) is int and declared_context > 0:
        return min(DEFAULT_CONTEXT, declared_context)
    return DEFAULT_CONTEXT


def fields_from_metadata(info: dict, *, filename: str, repo: str = "", tags: Iterable[str] = ()) -> dict:
    """Record fields decided by a GGUF header and its name/repository hints."""
    declared = info.get("context_length") if type(info.get("context_length")) is int else None
    classification = catalog.classify_metadata(architecture=info.get("architecture"),
                                                projector_type=info.get("projector_type"),
                                                filename=filename, repo=repo, tags=tags)
    out = {
        "status": classification["status"],
        "loadable": classification["loadable"],
        "reason": classification["reason"],
        "architecture": info.get("architecture"),
        "context_length": default_context(declared),
        "declared_context_length": declared,
    }
    for key in ("block_count", "embedding_length", "head_count", "head_count_kv", "key_length", "value_length", "file_type"):
        value = info.get(key)
        out[key] = value if type(value) is int and value >= 0 else None
    return out


def estimate_kv_bytes(record: dict, context: int | None = None) -> int | None:
    """Rough FP16 KV-cache estimate in bytes from header fields; None when unknown."""
    context = record.get("context_length", DEFAULT_CONTEXT) if context is None else context
    layers = record.get("block_count")
    heads = record.get("head_count")
    embed = record.get("embedding_length")
    if type(context) is not int or context <= 0 or type(layers) is not int or layers <= 0:
        return None
    head_dim = embed // heads if type(heads) is int and heads > 0 and type(embed) is int and embed > 0 else None
    key_len = record.get("key_length") or head_dim
    value_len = record.get("value_length") or head_dim
    kv_heads = record.get("head_count_kv") or heads
    if not all(type(v) is int and v > 0 for v in (kv_heads, key_len, value_len)):
        return None
    return int(layers * kv_heads * (key_len + value_len) * 2 * context)


# ----------------------------------------------------------------------------------------------------------- identity

def _slug(text: str, limit: int = 40) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", str(text).lower()).strip("-")
    slug = re.sub(r"-+", "-", slug)[:limit].strip("-")
    return slug or "model"


def _canonical_path(path: str | os.PathLike) -> str:
    return os.path.normcase(os.path.realpath(os.path.abspath(os.path.expanduser(os.fspath(path)))))


def download_model_id(repo: str, commit: str, group_key: str) -> str:
    digest = hashlib.sha256(f"{repo}@{commit}:{group_key}".encode("utf-8")).hexdigest()[:8]
    base = group_key.rsplit("/", 1)[-1]
    return f"gguf-{_slug(base)}-{digest}"


def local_model_id(paths: Iterable[str | os.PathLike]) -> str:
    canonical = sorted(_canonical_path(path) for path in paths)
    if not canonical:
        raise GGUFError("A local GGUF import needs at least one file.", "invalid")
    digest = hashlib.sha256("\n".join(canonical).encode("utf-8")).hexdigest()[:8]
    base, _index, _total = catalog.split_model_filename(Path(canonical[0]).name)
    return f"gguf-local-{_slug(base or Path(canonical[0]).stem)}-{digest}"


# ----------------------------------------------------------------------------------------------------------- atomic files and locks

@contextmanager
def file_lock(path: Path, *, blocking: bool = True, busy_message: str = "This model is busy with another operation."):
    """A small inter-process lock file next to the state it protects."""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    try:
        stream = path.open("a+b")
    except PermissionError:
        if not blocking:
            raise GGUFError(busy_message, "busy") from None
        raise
    try:
        if os.name == "nt":
            import msvcrt
            # Never read byte 0 here: another process may hold the byte-range lock,
            # and Windows refuses a read of a locked byte. The file only needs one byte.
            stream.seek(0, os.SEEK_END)
            if stream.tell() == 0:
                stream.write(b"0")
                stream.flush()
            stream.seek(0)
            mode = msvcrt.LK_LOCK if blocking else msvcrt.LK_NBLCK
            try:
                msvcrt.locking(stream.fileno(), mode, 1)
            except OSError:
                if not blocking:
                    raise GGUFError(busy_message, "busy") from None
                raise
            try:
                yield
            finally:
                stream.seek(0)
                msvcrt.locking(stream.fileno(), msvcrt.LK_UNLCK, 1)
        else:
            import fcntl
            flags = fcntl.LOCK_EX | (0 if blocking else fcntl.LOCK_NB)
            try:
                fcntl.flock(stream.fileno(), flags)
            except OSError:
                if not blocking:
                    raise GGUFError(busy_message, "busy") from None
                raise
            try:
                yield
            finally:
                fcntl.flock(stream.fileno(), fcntl.LOCK_UN)
    finally:
        stream.close()


def _write_json_atomic(path: Path, value: dict) -> None:
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    payload = (json.dumps(value, indent=2, ensure_ascii=False, sort_keys=True) + "\n").encode("utf-8")
    fd, temp_name = tempfile.mkstemp(prefix=f".{path.name}-", suffix=".tmp", dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(payload)
            stream.flush()
            os.fsync(stream.fileno())
        atomic.replace(temp_name, path)
    finally:
        if os.path.exists(temp_name):
            os.unlink(temp_name)


def _read_json_file(path: Path, *, max_bytes: int = _MAX_RECORD_BYTES) -> dict:
    try:
        info = path.lstat()
        if stat.S_ISLNK(info.st_mode) or not stat.S_ISREG(info.st_mode):
            raise GGUFError("The file must be a regular file, not a link.", "invalid")
        if info.st_size > max_bytes:
            raise GGUFError("The file is larger than the limit.", "invalid")
        raw = path.read_bytes()
        value = json.loads(raw.decode("utf-8-sig"))
    except FileNotFoundError:
        raise GGUFError("The file is missing.", "not_found") from None
    except GGUFError:
        raise
    except (OSError, UnicodeError, ValueError) as exc:
        raise GGUFError(f"The file could not be read ({type(exc).__name__}).", "invalid") from None
    if not isinstance(value, dict):
        raise GGUFError("The JSON file must contain an object.", "invalid")
    return value


# ----------------------------------------------------------------------------------------------------------- records

def _utc_now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _check_int(value, name: str, *, minimum: int = 0, allow_none: bool = True):
    if value is None and allow_none:
        return None
    if type(value) is not int or value < minimum:
        raise GGUFError(f"Library record field {name!r} is invalid.", "invalid_record")
    return value


def validate_record(record: Any) -> dict:
    if not isinstance(record, dict) or set(record) - _RECORD_KEYS:
        extra = sorted(set(record) - _RECORD_KEYS) if isinstance(record, dict) else []
        detail = f" (unsupported: {', '.join(extra[:6])})" if extra else ""
        raise GGUFError(f"The library record has an invalid shape{detail}.", "invalid_record")
    missing = _RECORD_KEYS - set(record)
    if missing:
        raise GGUFError(f"The library record is missing {', '.join(sorted(missing)[:6])}.", "invalid_record")
    if type(record["schema_version"]) is not int or record["schema_version"] != 1:
        raise GGUFError("Unsupported library record schema version.", "invalid_record")
    model_id = _check_id(record["id"])
    if record["source"] not in ("download", "local"):
        raise GGUFError("Library record source must be download or local.", "invalid_record")
    for key in ("repo", "commit", "revision", "group_key", "license", "reason", "architecture"):
        if record[key] is not None and not isinstance(record[key], str):
            raise GGUFError(f"Library record field {key!r} is invalid.", "invalid_record")
    for key in ("quant", "title", "created"):
        if not isinstance(record[key], str):
            raise GGUFError(f"Library record field {key!r} is invalid.", "invalid_record")
    if not record["title"].strip() or len(record["title"]) > 500:
        raise GGUFError("Library record title is invalid.", "invalid_record")
    if record["status"] not in ("usable", "unverified", "unsupported"):
        raise GGUFError("Library record status is invalid.", "invalid_record")
    if type(record["loadable"]) is not bool or record["loadable"] != (record["status"] in ("usable", "unverified")):
        raise GGUFError("Library record loadable state does not match its status.", "invalid_record")
    if record["reason"] is not None and not isinstance(record["reason"], str):
        raise GGUFError("Library record reason is invalid.", "invalid_record")
    if record["text_only"] is not True:
        raise GGUFError("Version 1 generic records are text-only.", "invalid_record")
    files = record["files"]
    if not isinstance(files, list) or not files:
        raise GGUFError("Library record needs at least one model file.", "invalid_record")
    seen: set[str] = set()
    total = 0
    for item in files:
        if not isinstance(item, dict) or not {"path", "size", "sha256"} <= set(item) or set(item) - {"path", "size", "sha256", "name"}:
            raise GGUFError("Library record has an invalid model file entry.", "invalid_record")
        path = item["path"]
        if not isinstance(path, str) or not path or "\0" in path:
            raise GGUFError("Library record has an invalid model file path.", "invalid_record")
        size = _check_int(item["size"], "files.size", minimum=1, allow_none=False)
        sha = item["sha256"]
        if sha is not None and (not isinstance(sha, str) or not re.fullmatch(r"[0-9a-f]{64}", sha)):
            raise GGUFError("Library record has an invalid file SHA-256.", "invalid_record")
        if record["source"] == "download":
            catalog.validate_relative_path(path)
            parts = path.split("/")
            if len(parts) != 2 or parts[0] != model_id:
                raise GGUFError("A downloaded record's files must stay in its own managed folder.", "invalid_record")
            if sha is None:
                raise GGUFError("A downloaded record needs a SHA-256 for every file.", "invalid_record")
        else:
            if not Path(path).is_absolute():
                raise GGUFError("A local record must keep absolute paths.", "invalid_record")
        if path in seen:
            raise GGUFError("Library record lists a file twice.", "invalid_record")
        seen.add(path)
        total += size
    if type(record["total_bytes"]) is not int or record["total_bytes"] != total:
        raise GGUFError("Library record total size does not match its files.", "invalid_record")
    for key in ("context_length", "declared_context_length", "block_count", "embedding_length", "head_count",
                "head_count_kv", "key_length", "value_length", "file_type"):
        value = record[key]
        if value is not None and (type(value) is not int or value < 0):
            raise GGUFError(f"Library record field {key!r} is invalid.", "invalid_record")
    return record


def save_record(record: dict, *, data_dir=None, environ=None) -> dict:
    validate_record(record)
    path = record_path(record["id"], data_dir=data_dir, environ=environ)
    with file_lock(path.parent / ".lock"):
        _write_json_atomic(path, record)
    return record


def read_record(model_id: str, *, data_dir=None, environ=None, missing_ok: bool = False) -> dict | None:
    path = record_path(model_id, data_dir=data_dir, environ=environ)
    try:
        record = _read_json_file(path)
    except GGUFError as exc:
        if exc.code == "not_found" and missing_ok:
            return None
        if exc.code == "not_found":
            raise GGUFError(f"Generic GGUF model {model_id!r} was not found in the library.", "not_found") from None
        raise GGUFError(f"Library record {model_id!r} is invalid: {exc}", "invalid_record") from None
    try:
        validate_record(record)
    except GGUFError as exc:
        raise GGUFError(f"Library record {model_id!r} is invalid: {exc}", "invalid_record") from None
    if record["id"] != model_id:
        raise GGUFError(f"Library record {model_id!r} has a different id inside it.", "invalid_record")
    return record


def list_library(*, data_dir=None, environ=None) -> dict:
    directory = library_dir(data_dir=data_dir, environ=environ)
    models: list[dict] = []
    invalid: list[dict] = []
    if directory.is_dir():
        try:
            paths = sorted(directory.glob("*.json"))
        except OSError:
            paths = []
        for path in paths:
            if not GGUF_ID.fullmatch(path.stem):
                continue
            try:
                record = read_record(path.stem, data_dir=data_dir, environ=environ)
                models.append(record)
            except GGUFError as exc:
                invalid.append({"id": path.stem, "error": str(exc), "code": exc.code})
    models.sort(key=lambda item: (item.get("created") or "", item["id"]))
    return {"models": models, "invalid": invalid, "count": len(models)}


def delete_record_file(model_id: str, *, data_dir=None, environ=None) -> None:
    path = record_path(model_id, data_dir=data_dir, environ=environ)
    with file_lock(path.parent / ".lock"):
        try:
            info = path.lstat()
        except FileNotFoundError:
            return
        if stat.S_ISLNK(info.st_mode) or not stat.S_ISREG(info.st_mode):
            raise GGUFError("The library record is not a regular file.", "invalid")
        path.unlink()


# ----------------------------------------------------------------------------------------------------------- managed files

# ----------------------------------------------------------------------------------------------------------- local import

_LOCAL_SCAN_LIMIT = 5000
_LOCAL_CHILD_LIMIT = 300


def _direct_gguf_files(folder: Path) -> list[Path]:
    try:
        entries = list(folder.iterdir())
    except OSError as exc:
        raise GGUFError(f"The folder could not be read ({type(exc).__name__}): {folder}", "io") from None
    if len(entries) > _LOCAL_SCAN_LIMIT:
        raise GGUFError("The folder holds too many files to inspect safely. Pick the model file or its own folder.", "too_many")
    files = []
    for entry in sorted(entries, key=lambda item: item.name.lower()):
        if not entry.name.lower().endswith(".gguf"):
            continue
        try:
            if entry.is_file():
                files.append(entry)
        except OSError:
            continue
    return files


def _local_groups(folder: Path) -> tuple[list[dict], list[dict], dict[str, Path]]:
    files = _direct_gguf_files(folder)
    names = [item.name for item in files]
    groups, projectors = catalog.group_gguf_files(names)
    by_name = {item.name: item for item in files}
    return groups, projectors, by_name


def _projector_error() -> GGUFError:
    return GGUFError("This is a projector (vision) file. Projectors are not usable in this version.", "projector")


def _pick_local_group(raw_path: str | os.PathLike) -> tuple[dict, Path, dict[str, Path]]:
    raw = os.fspath(raw_path).strip() if isinstance(raw_path, (str, os.PathLike)) else ""
    if not raw:
        raise GGUFError("Pick a GGUF file or its folder to add.", "invalid")
    path = Path(raw).expanduser()
    try:
        info = path.stat()
    except OSError:
        raise GGUFError(f"The model path does not exist: {path}", "not_found") from None
    if stat.S_ISREG(info.st_mode):
        if not path.name.lower().endswith(".gguf"):
            raise GGUFError("Pick a file whose name ends in .gguf.", "invalid")
        if catalog.is_projector_name(path.name):
            raise _projector_error()
        folder = Path(os.path.realpath(path.parent))
        groups, projectors, by_name = _local_groups(folder)
        for group in groups:
            if any(item["name"] == path.name for item in group["files"]):
                return group, folder, by_name
        raise GGUFError("The selected GGUF file is not part of a complete model file set.", "incomplete")
    if not stat.S_ISDIR(info.st_mode):
        raise GGUFError("Pick a GGUF file or the folder that holds it.", "invalid")
    folder = Path(os.path.realpath(path))
    groups, projectors, by_name = _local_groups(folder)
    if not groups:
        found: list[tuple[dict, Path, dict[str, Path]]] = []
        try:
            children = sorted((item for item in folder.iterdir() if item.is_dir()), key=lambda item: item.name.lower())
        except OSError as exc:
            raise GGUFError(f"The folder could not be read ({type(exc).__name__}).", "io") from None
        if len(children) > _LOCAL_CHILD_LIMIT:
            raise GGUFError("The folder holds too many subfolders to inspect safely. Pick the model's own folder.", "too_many")
        for child in children[: _LOCAL_CHILD_LIMIT]:
            child_groups, _child_projectors, child_by_name = _local_groups(child)
            real_child = Path(os.path.realpath(child))
            for group in child_groups:
                found.append((group, real_child, child_by_name))
        if len(found) > 1:
            names = ", ".join(sorted((group["base"] for group, _folder, _by in found), key=str.lower)[:6])
            raise GGUFError(f"This folder holds more than one model set ({names}). Pick the file or folder of the one you want.",
                            "multiple_models")
        if found:
            return found[0]
        if projectors:
            raise _projector_error()
        raise GGUFError("No GGUF files were found in that folder or the folders inside it.", "not_found")
    if len(groups) > 1:
        names = ", ".join(sorted((group["base"] for group in groups), key=str.lower)[:6])
        raise GGUFError(f"This folder holds more than one model set ({names}). Pick the file or folder of the one you want.",
                        "multiple_models")
    return groups[0], folder, by_name


def add_local(raw_path: str | os.PathLike, *, data_dir=None, environ=None) -> dict:
    """Add a local GGUF file set by reference; no file is copied or parsed beyond its header."""
    group, folder, by_name = _pick_local_group(raw_path)
    if not group["complete"]:
        missing = ", ".join(group["missing_shards"])
        raise GGUFError("The model's split set is incomplete" + (f": {missing} is missing." if missing else "."), "incomplete")
    selected: list[tuple[Path, Path]] = []
    for item in group["files"]:
        original = by_name[item["name"]]
        try:
            canonical = Path(os.path.realpath(original))
            details = canonical.stat()
        except OSError:
            raise GGUFError(f"The model file is missing or cannot be read: {original.name}", "not_found") from None
        if not stat.S_ISREG(details.st_mode) or details.st_size < 1:
            raise GGUFError(f"{original.name} is not a nonempty regular file.", "invalid")
        selected.append((original, canonical))
    canonical_paths = [canonical for _original, canonical in selected]
    model_id = local_model_id(canonical_paths)
    try:
        info = gguf_preflight.inspect_metadata(selected[0][1])
    except ProfileError as exc:
        raise GGUFError(f"{selected[0][0].name}: {exc}", "unreadable") from None
    if not info.get("architecture") and not info.get("projector_type"):
        for original, canonical in selected[1:]:
            try:
                candidate = gguf_preflight.inspect_metadata(canonical)
            except ProfileError:
                continue
            if candidate.get("architecture") or candidate.get("projector_type"):
                info = candidate
                break
    classification = catalog.classify_metadata(architecture=info.get("architecture"),
                                                projector_type=info.get("projector_type"),
                                                filename=selected[0][0].name,
                                                repo=str(raw_path))
    if classification["reason"] == catalog.DEEPSEEK_V41_REASON:
        raise GGUFError(catalog.DEEPSEEK_V41_REASON, "deepseek41")
    if classification["status"] == "unsupported" and (info.get("projector_type") or classification.get("reason", "").startswith("This is a projector")):
        raise _projector_error()
    fields = fields_from_metadata(info, filename=selected[0][0].name, repo="")
    files = []
    for index, ((original, canonical), item) in enumerate(zip(selected, group["files"])):
        details = canonical.stat()
        files.append({"path": str(canonical), "name": original.name, "size": int(details.st_size), "sha256": None})
    existing = read_record(model_id, data_dir=data_dir, environ=environ, missing_ok=True)
    if existing is not None:
        if existing["source"] != "local":
            raise GGUFError("A different library record already uses this model id.", "conflict")
        old_paths = sorted(_canonical_path(item["path"]) for item in existing["files"])
        if old_paths != sorted(_canonical_path(path) for path in canonical_paths):
            raise GGUFError("A different local file set already uses this model id.", "conflict")
    record = {
        "schema_version": 1,
        "id": model_id,
        "source": "local",
        "repo": None,
        "commit": None,
        "revision": None,
        "group_key": None,
        "quant": group.get("quant") or "",
        "title": selected[0][0].name,
        "license": None,
        "files": files,
        "total_bytes": sum(item["size"] for item in files),
        "created": existing["created"] if existing is not None else _utc_now(),
        "text_only": True,
        **fields,
    }
    return save_record(record, data_dir=data_dir, environ=environ)


def fit_estimate(record: dict, *, context: int | None = None, backend: str = "cuda",
                 vram_bytes: int | None = None, ram_bytes: int | None = None) -> dict:
    """Estimate model plus KV bytes against the given memory; a label, never a promise."""
    context = record.get("context_length", DEFAULT_CONTEXT) if context is None else context
    model_bytes = int(record.get("total_bytes") or 0)
    kv_bytes = estimate_kv_bytes(record, context)
    estimated = model_bytes + (kv_bytes or 0)
    fits_gpu = fits_gpu_ram = None
    if backend == "cpu":
        if ram_bytes is None:
            verdict = "unknown"
        else:
            fits_gpu = False
            fits_gpu_ram = estimated <= int(ram_bytes)
            verdict = "fits_ram" if fits_gpu_ram else "does_not_fit"
    elif vram_bytes is None and ram_bytes is None:
        verdict = "unknown"
    else:
        vram = int(vram_bytes or 0)
        ram = int(ram_bytes or 0)
        fits_gpu = vram > 0 and estimated <= vram
        fits_gpu_ram = estimated <= vram + ram
        if fits_gpu:
            verdict = "fits_gpu"
        elif fits_gpu_ram:
            verdict = "fits_gpu_ram" if vram > 0 else "fits_ram"
        else:
            verdict = "does_not_fit"
    return {
        "model_bytes": model_bytes, "kv_bytes": kv_bytes, "estimated_bytes": estimated,
        "context": context, "backend": backend, "verdict": verdict,
        "fits_gpu": fits_gpu, "fits_gpu_ram": fits_gpu_ram,
        "note": "Estimate only; the real memory use is decided when the model loads.",
    }


def default_offload(record: dict, *, backend: str = "cuda", context: int | None = None,
                    vram_bytes: int | None = None) -> dict:
    """Default GPU-layer choice: all that fit in graphics memory, else CPU/partial fallback."""
    if backend == "cpu":
        return {"backend": "cpu", "gpu_layers": 0, "all_layers": False}
    if vram_bytes is None or int(vram_bytes) <= 0:
        return {"backend": "cpu", "gpu_layers": 0, "all_layers": False}
    fit = fit_estimate(record, context=context, backend=backend, vram_bytes=vram_bytes)
    layers = record.get("block_count")
    need = fit["estimated_bytes"]
    if need > 0 and need <= int(vram_bytes):
        return {"backend": backend, "gpu_layers": 99, "all_layers": True}
    if type(layers) is int and layers > 0 and need > 0:
        partial = max(1, min(layers, int(layers * int(vram_bytes) / need)))
        return {"backend": backend, "gpu_layers": partial, "all_layers": False}
    return {"backend": "cpu", "gpu_layers": 0, "all_layers": False}


def resolve_record_files(record: dict, *, data_dir=None, models_dir=None, environ=None) -> list[Path]:
    """Absolute paths of a record's files under the current models folder."""
    if record["source"] == "download":
        root = models_root(models_dir, data_dir=data_dir, environ=environ)
        out: list[Path] = []
        for item in record["files"]:
            target = Path(os.path.abspath(root / item["path"]))
            try:
                target.relative_to(root)
            except ValueError:
                raise GGUFError("A downloaded record points outside the managed models folder.", "unsafe_path") from None
            out.append(target)
        return out
    return [Path(item["path"]) for item in record["files"]]


def missing_record_files(record: dict, *, data_dir=None, models_dir=None, environ=None) -> list[str]:
    paths = resolve_record_files(record, data_dir=data_dir, models_dir=models_dir, environ=environ)
    return [path.name for path in paths if not path.is_file()]


def managed_basenames(files: Iterable[dict]) -> list[tuple[str, int, str]]:
    """Validated ``(basename, size, sha256)`` rows for a download's target folder."""
    rows: list[tuple[str, int, str]] = []
    names: set[str] = set()
    for item in files:
        repo_path = catalog.validate_relative_path(item.get("path"))
        name = repo_path.rsplit("/", 1)[-1]
        if not name or name in (".", "..") or name.lower().startswith("mmproj"):
            raise GGUFError("The selected file set contains a file that cannot be stored safely.", "unsafe_path")
        size = item.get("size")
        sha = str(item.get("sha256") or "").lower()
        if type(size) is not int or size < 1:
            raise GGUFError(f"{name} has no exact size in Hugging Face LFS metadata.", "pin_missing")
        if not re.fullmatch(r"[0-9a-f]{64}", sha):
            raise GGUFError(f"{name} has no SHA-256 in Hugging Face LFS metadata.", "pin_missing")
        if name in names:
            raise GGUFError("The selected file set has two files with the same name.", "invalid")
        names.add(name)
        rows.append((name, size, sha))
    if not rows:
        raise GGUFError("The selected model set has no files.", "invalid")
    return rows


def prepare_managed_target(model_id: str, files: Iterable[dict], *, data_dir=None, models_dir=None,
                           environ=None) -> Path:
    """Return the managed folder for a download after checking it is not another model's folder.

    An existing record for the same id must name the same pinned files. A folder
    with files but without a matching live record is refused, never overwritten.
    """
    _check_id(model_id)
    wanted = sorted(managed_basenames(files))
    existing = read_record(model_id, data_dir=data_dir, environ=environ, missing_ok=True)
    if existing is not None:
        if existing["source"] != "download":
            raise GGUFError("A different library record already uses this model id.", "conflict")
        have = sorted((Path(item["path"]).name, item["size"], item["sha256"] or "") for item in existing["files"])
        if have != wanted:
            raise GGUFError("A different file set already uses this model's folder, so nothing was changed.", "conflict")
    target = managed_model_dir(model_id, models_dir=models_dir, data_dir=data_dir, environ=environ)
    if target.is_symlink() or (target.exists() and not target.is_dir()):
        raise GGUFError("The model's managed folder is not a normal folder, so nothing was changed.", "conflict")
    if target.exists():
        expected = {name for name, _size, _sha in wanted}
        allowed = expected | {name + suffix for name in expected for suffix in (".part", ".bad")}
        try:
            entries = list(target.iterdir())
        except OSError as exc:
            raise GGUFError(f"The model's managed folder could not be read ({type(exc).__name__}).", "io") from None
        expected_sizes = {name: size for name, size, _sha in wanted}
        for entry in entries:
            if entry.is_symlink() or entry.name not in allowed:
                raise GGUFError("The model's managed folder already contains other files, so nothing was changed.", "conflict")
            if entry.name in expected:
                if not entry.is_file():
                    raise GGUFError("The model's managed folder contains an unexpected entry, so nothing was changed.", "conflict")
                try:
                    if entry.stat().st_size != expected_sizes[entry.name]:
                        raise GGUFError("The model's managed folder already holds a different file, so nothing was changed.", "conflict")
                except OSError:
                    raise GGUFError("The model's managed folder could not be read.", "io") from None
            elif entry.name in expected_sizes and not entry.is_file():
                raise GGUFError("The model's managed folder contains an unexpected entry, so nothing was changed.", "conflict")
    return target
