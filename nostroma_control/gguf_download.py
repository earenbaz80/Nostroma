"""Pinned downloads for generic GGUF models.

Uses the shared resumable downloader (``nostroma_control/transfer.py``) with an
explicit pin for every file. Nothing is written outside ``<models>/gguf/<id>/``;
a library record is written only after every file has the pinned size and
SHA-256.
"""

from __future__ import annotations

import os
import re
import shutil
import threading
from collections import namedtuple
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable, Iterable

from nostroma_control import acquisition, atomic, gguf_library as library, gguf_preflight, transfer
from nostroma_control.gguf_catalog import (
    GGUFError,
    download_url,
    hf_endpoint,
    parse_repo_ref,
    token_header_for_url,
    validate_relative_path,
)

_Usage = namedtuple("_Usage", "total used free")
DownloadCancelled = GGUFError


class _CancelSignal:
    def __init__(self, event: threading.Event | None, marker: Path | None):
        self.event = event
        self.marker = marker

    def is_set(self) -> bool:
        if self.event is not None and self.event.is_set():
            return True
        try:
            return bool(self.marker is not None and self.marker.exists())
        except OSError:
            return False


def _now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _job_update(model_id: str, *, data_dir=None, environ=None, **state) -> dict:
    payload = {"schema_version": 1, "id": model_id, "updated": _now(), **state}
    try:
        library._write_json_atomic(library.job_path(model_id, data_dir=data_dir, environ=environ), payload)
    except OSError:
        pass
    return payload


def download_status(model_id: str, *, data_dir=None, environ=None) -> dict:
    """The last known state of a generic model download (``idle`` when none ran)."""
    library._check_id(model_id)
    path = library.job_path(model_id, data_dir=data_dir, environ=environ)
    if not path.exists():
        return {"id": model_id, "state": "idle"}
    try:
        value = library._read_json_file(path, max_bytes=64 * 1024)
    except GGUFError:
        return {"id": model_id, "state": "unknown"}
    value["id"] = model_id
    return value


def cancel_download(model_id: str, *, data_dir=None, environ=None) -> dict:
    """Ask a running generic model download to stop; its partial files are kept."""
    library._check_id(model_id)
    marker = library.jobs_dir(data_dir=data_dir, environ=environ) / f"{model_id}.cancel"
    marker.parent.mkdir(parents=True, exist_ok=True)
    marker.write_text("cancel\n", encoding="utf-8")
    return {"id": model_id, "cancel_requested": True}


def _nearest_existing(path: Path) -> Path:
    current = Path(path)
    while not current.exists():
        if current.parent == current:
            break
        current = current.parent
    return current


def _needed_bytes(rows: list[tuple[str, int, str]], target: Path) -> int:
    needed = 0
    for name, size, _sha in rows:
        dest = target / name
        part = dest.with_name(dest.name + ".part")
        if dest.is_file() and not dest.is_symlink() and dest.stat().st_size == size:
            continue
        have = 0
        if part.is_file() and not part.is_symlink():
            try:
                have = part.stat().st_size
            except OSError:
                have = 0
            if have > size:
                have = 0
        needed += max(0, size - have)
    return needed


def _check_free_space(target: Path, rows: list[tuple[str, int, str]]) -> int:
    needed = _needed_bytes(rows, target)
    if needed == 0:
        return 0
    anchor = _nearest_existing(target.parent)
    try:
        usage = shutil.disk_usage(anchor)
        free = int(usage.free)
    except (OSError, ValueError, TypeError):
        raise GGUFError("Nostroma could not check free disk space for the models folder, so nothing was downloaded.", "disk_check") from None
    if needed > free:
        raise GGUFError(
            f"There is not enough free disk space for this model. It needs {needed:,} more bytes and only {free:,} are free on that drive. "
            "Nothing was downloaded.",
            "disk_full",
        )
    return needed


def _sha256(path: Path) -> str:
    import hashlib
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def _inspect_files(paths: list[Path], *, repo: str, tags: Iterable[str] = ()) -> dict:
    first_error: Exception | None = None
    info: dict | None = None
    for path in paths:
        try:
            candidate = gguf_preflight.inspect_metadata(path)
        except Exception as exc:  # noqa: BLE001 - keep the first plain reason for the record
            if first_error is None:
                first_error = exc
            continue
        if info is None:
            info = candidate
        if candidate.get("architecture") or candidate.get("projector_type"):
            info = candidate
            break
    if info is None:
        return {
            "status": "unsupported", "loadable": False,
            "reason": f"The GGUF header could not be read: {first_error or 'unknown header error'}",
            "architecture": None, "context_length": library.DEFAULT_CONTEXT, "declared_context_length": None,
            "block_count": None, "embedding_length": None, "head_count": None, "head_count_kv": None,
            "key_length": None, "value_length": None, "file_type": None,
        }
    return library.fields_from_metadata(info, filename=paths[0].name, repo=repo, tags=tags)


def _validate_group(group: dict, *, repo: str) -> tuple[str, list[tuple[str, int, str]], list[str]]:
    if not isinstance(group, dict):
        raise GGUFError("The selected model group is invalid.", "invalid")
    if group.get("downloadable") is False or group.get("complete") is False:
        raise GGUFError(group.get("reason") or "This model file set is incomplete, so it cannot be downloaded.", "incomplete")
    group_key = group.get("group_key")
    if not isinstance(group_key, str) or not group_key:
        raise GGUFError("The selected model group has no name.", "invalid")
    if not isinstance(group.get("base"), str) or not group.get("base"):
        raise GGUFError("The selected model group has no base name.", "invalid")
    files = group.get("files")
    if not isinstance(files, list) or not files:
        raise GGUFError("The selected model group has no files.", "invalid")
    for item in files:
        if not isinstance(item, dict):
            raise GGUFError("The selected model group has an invalid file entry.", "invalid")
        validate_relative_path(item.get("path"))
    rows = library.managed_basenames(files)
    return group_key, rows, [item["path"] for item in files]


def _validate_projector(projector: dict | None) -> tuple[str, tuple[str, int, str]] | None:
    if projector is None:
        return None
    if not isinstance(projector, dict):
        raise GGUFError("The selected projector file is invalid.", "invalid")
    if projector.get("downloadable") is False or projector.get("usable") is False:
        raise GGUFError(projector.get("reason") or "This projector file cannot be downloaded.", "incomplete")
    repo_path = validate_relative_path(projector.get("path"))
    if not validate_relative_path(repo_path).rsplit("/", 1)[-1].lower().startswith("mmproj"):
        raise GGUFError("The selected projector is not an mmproj file.", "invalid")
    rows = library.managed_basenames([{**projector, "path": repo_path}], allow_projector=True)
    return repo_path, rows[0]


def download_group(group: dict, *, repo: str, commit: str, license: str | None = None, title: str | None = None,
                   tags: Iterable[str] = (), projector: dict | None = None, data_dir=None, models_dir=None, environ=None,
                   endpoint: str | None = None, token: str | None = None,
                   cancel: threading.Event | None = None,
                   progress: Callable[[dict], None] | None = None) -> dict:
    """Download one complete, pinned catalog group and write its library record.

    ``group`` is one entry from ``gguf_catalog.open_repository()["groups"]``.
    The call blocks until the model is verified, cancelled or fails. A cancelled
    or failed download keeps its ``.part`` files for a later resume.
    """
    ep = endpoint or hf_endpoint(environ)
    repo_name = parse_repo_ref(repo, endpoint=ep)
    if not isinstance(commit, str) or not re.fullmatch(r"[0-9a-f]{40,64}", commit.lower()):
        raise GGUFError("A download needs a pinned commit SHA from Hugging Face.", "pin")
    commit = commit.lower()
    group_key, rows, repo_paths = _validate_group(group, repo=repo_name)
    projector_row = _validate_projector(projector)
    download_rows = list(rows)
    download_paths = list(repo_paths)
    if projector_row is not None:
        download_paths.append(projector_row[0])
        download_rows.append(projector_row[1])
    model_id = library.download_model_id(repo_name, commit, group_key)
    title = title or f"{repo_name} · {group.get('quant') or group.get('base') or 'GGUF'}"
    quant = group.get("quant") if isinstance(group.get("quant"), str) else ""
    total_bytes = sum(size for _name, size, _sha in download_rows)
    token_value = (token if token is not None else ((os.environ if environ is None else environ).get("HF_TOKEN") or "")).strip() or None
    cancel_marker = library.jobs_dir(data_dir=data_dir, environ=environ) / f"{model_id}.cancel"
    try:
        cancel_marker.unlink(missing_ok=True)
    except OSError:
        pass
    signal = _CancelSignal(cancel, cancel_marker)
    lock_path = library.locks_dir(data_dir=data_dir, environ=environ) / f"{model_id}.download.lock"
    with library.file_lock(lock_path, blocking=False, busy_message="This model is already downloading."):
        acquisition.require(f"the generic model {model_id}", "`nostroma gguf download`")
        existing = library.read_record(model_id, data_dir=data_dir, environ=environ, missing_ok=True)
        projector_item = None
        if projector_row is not None:
            projector_repo_path, (projector_name, projector_size, projector_sha) = projector_row
            projector_item = {"path": projector_repo_path, "name": projector_name,
                              "size": projector_size, "sha256": projector_sha}
        target = library.prepare_managed_target(model_id, [{"path": p, "size": s, "sha256": h}
                                                         for p, (n, s, h) in zip(repo_paths, rows)],
                                               projector=projector_item,
                                               data_dir=data_dir, models_dir=models_dir, environ=environ)
        try:
            _check_free_space(target, rows)
        except GGUFError as exc:
            _job_update(model_id, data_dir=data_dir, environ=environ, state="error", error=str(exc), code=exc.code,
                        total_bytes=total_bytes, done_bytes=0)
            raise
        try:
            target.mkdir(parents=True, exist_ok=True)
        except OSError as exc:
            raise GGUFError(f"The model's folder could not be created ({type(exc).__name__}).", "io") from None
        done_before = 0
        state_base = {"started": _now()}
        try:
            for index, (repo_path, (name, size, sha)) in enumerate(zip(download_paths, download_rows)):
                if signal.is_set():
                    raise transfer.Cancelled()
                dest = target / name
                part = dest.with_name(dest.name + ".part")
                bad = dest.with_name(dest.name + ".bad")
                _job_update(model_id, data_dir=data_dir, environ=environ, state="downloading", file=name,
                            file_index=index, file_bytes=0, file_size=size, done_bytes=done_before,
                            total_bytes=total_bytes, **state_base)
                if progress:
                    progress({"id": model_id, "state": "downloading", "file": name, "file_index": index,
                              "file_bytes": 0, "file_size": size, "done_bytes": done_before, "total_bytes": total_bytes})
                if dest.is_file() and not dest.is_symlink():
                    if dest.stat().st_size == size and _sha256(dest) == sha:
                        done_before += size
                        _job_update(model_id, data_dir=data_dir, environ=environ, state="downloading", file=name,
                                    file_index=index, file_bytes=size, file_size=size, done_bytes=done_before,
                                    total_bytes=total_bytes, **state_base)
                        if progress:
                            progress({"id": model_id, "state": "downloading", "file": name, "file_index": index,
                                      "file_bytes": size, "file_size": size, "done_bytes": done_before, "total_bytes": total_bytes})
                        continue
                    try:
                        atomic.replace(dest, bad)
                    except OSError as exc:
                        raise GGUFError(f"{name} does not match its pinned SHA-256 and could not be moved aside ({type(exc).__name__}).",
                                        "checksum") from None
                    raise GGUFError(
                        f"{name} did not match the SHA-256 from Hugging Face. It was kept as {bad.name} for diagnosis, and nothing was installed.",
                        "checksum")
                if bad.exists() and not bad.is_symlink() and bad.is_file():
                    bad.unlink(missing_ok=True)
                location = download_url(ep, repo_name, commit, repo_path)
                headers = token_header_for_url(location, token_value, ep)

                def file_progress(done: int, _size: int, _name=name, _index=index, _base=done_before) -> None:
                    total_done = _base + min(int(done), size)
                    _job_update(model_id, data_dir=data_dir, environ=environ, state="downloading", file=_name,
                                file_index=_index, file_bytes=int(done), file_size=size, done_bytes=total_done,
                                total_bytes=total_bytes, **state_base)
                    if progress:
                        progress({"id": model_id, "state": "downloading", "file": _name, "file_index": _index,
                                  "file_bytes": int(done), "file_size": size, "done_bytes": total_done,
                                  "total_bytes": total_bytes})

                try:
                    transfer.download(location, part, size=size, sha256=sha, progress=file_progress, cancel=signal,
                                      what=f"the file {name}", headers=headers or None, bad=bad)
                except transfer.Cancelled:
                    raise DownloadCancelled("The download was cancelled. Downloaded parts are kept so it can resume later.", "cancelled") from None
                except transfer.ChecksumMismatch:
                    raise GGUFError(
                        f"{name} did not match the SHA-256 from Hugging Face. It was kept as {bad.name} for diagnosis, and nothing was installed.",
                        "checksum") from None
                except transfer.TransferError as exc:
                    raise GGUFError(f"Could not download {name}: {exc}", "download_failed") from None
                try:
                    atomic.replace(part, dest)
                except OSError as exc:
                    raise GGUFError(f"{name} downloaded but could not be moved into place ({type(exc).__name__}).", "io") from None
                done_before += size
                _job_update(model_id, data_dir=data_dir, environ=environ, state="downloading", file=name,
                            file_index=index, file_bytes=size, file_size=size, done_bytes=done_before,
                            total_bytes=total_bytes, **state_base)
                if progress:
                    progress({"id": model_id, "state": "downloading", "file": name, "file_index": index,
                              "file_bytes": size, "file_size": size, "done_bytes": done_before, "total_bytes": total_bytes})
            paths = [target / name for name, _size, _sha in rows]
            fields = _inspect_files(paths, repo=repo_name, tags=tags)
            projector_record = None
            if projector_item is not None:
                projector_record = {"path": f"{model_id}/{projector_item['name']}", "name": projector_item["name"],
                                    "size": projector_item["size"], "sha256": projector_item["sha256"]}
            record = {
                "schema_version": 1,
                "id": model_id,
                "source": "download",
                "repo": repo_name,
                "commit": commit,
                "revision": commit,
                "group_key": group_key,
                "quant": quant,
                "title": title,
                "license": license,
                "files": [{"path": f"{model_id}/{name}", "name": name, "size": size, "sha256": sha}
                          for name, size, sha in rows],
                "total_bytes": total_bytes,
                "created": existing["created"] if existing is not None else _now(),
                "text_only": projector_record is None,
                "projector": projector_record,
                **fields,
            }
            library.save_record(record, data_dir=data_dir, environ=environ)
            _job_update(model_id, data_dir=data_dir, environ=environ, state="done", file=None, file_bytes=total_bytes,
                        file_size=total_bytes, done_bytes=total_bytes, total_bytes=total_bytes, started=_now())
            if progress:
                progress({"id": model_id, "state": "done", "done_bytes": total_bytes, "total_bytes": total_bytes})
            return record
        except GGUFError as exc:
            state = "cancelled" if exc.code == "cancelled" else "error"
            _job_update(model_id, data_dir=data_dir, environ=environ, state=state, error=str(exc), code=exc.code,
                        done_bytes=done_before, total_bytes=total_bytes, **state_base)
            raise
        except transfer.TransferError as exc:
            wrapped = GGUFError(f"Could not download the model: {exc}", "download_failed")
            _job_update(model_id, data_dir=data_dir, environ=environ, state="error", error=str(wrapped), code=wrapped.code,
                        done_bytes=done_before, total_bytes=total_bytes, **state_base)
            raise wrapped from None
        finally:
            try:
                cancel_marker.unlink(missing_ok=True)
            except OSError:
                pass
