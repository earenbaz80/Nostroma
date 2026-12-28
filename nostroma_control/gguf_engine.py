"""Availability of the optional generic GGUF engine for this computer.

Phase 1 exposes only the Control-level check used to gate the feature. Package
resolution, signature checks and installation belong to the optional engine
component; nothing here touches the default Nostroma engine folders, the
start path, or the network by itself.
"""

from __future__ import annotations

import json
import os
from pathlib import Path

from nostroma_control import engine_component
from nostroma_control.targets import host_platform

ENGINE_ID = "nostroma-gguf"
V1_PLATFORM = "windows-x86_64"
V1_BACKENDS = ("cuda", "cpu")
NOTICE = "Not available on this computer yet"
MANIFEST = "engine-component.json"


def _field(package, name, default=None):
    if isinstance(package, dict):
        return package.get(name, default)
    return getattr(package, name, default)


def _package_summary(package, *, source: str) -> dict | None:
    platform = _field(package, "platform")
    backend = _field(package, "backend")
    version = _field(package, "version")
    package_id = _field(package, "id")
    shape = _field(package, "shape")
    if package_id is not None and package_id != ENGINE_ID:
        return None
    if shape:
        return None
    if not isinstance(platform, str) or not isinstance(backend, str) or not isinstance(version, str) or not version:
        return None
    if backend not in ("cuda", "cpu", "hip", "metal", "sycl"):
        return None
    out = {"source": source, "version": version, "platform": platform, "backend": backend}
    root = _field(package, "root")
    if isinstance(root, (str, os.PathLike)):
        out["path"] = str(root)
    return out


def engine_root(environ=None) -> Path:
    return engine_component.components_dir(environ=environ) / "gguf" / "engine"


def _scan_installed(root: Path) -> list[dict]:
    """Read installed generic-engine manifests without touching any other component folder."""
    found: list[dict] = []
    if not root.is_dir() or root.is_symlink():
        return found
    try:
        entries = sorted(root.iterdir(), key=lambda item: item.name)
    except OSError:
        return found
    for entry in entries:
        if not entry.is_dir() or entry.is_symlink():
            continue
        manifest = entry / MANIFEST
        try:
            if manifest.is_symlink() or not manifest.is_file() or manifest.stat().st_size > 1024 * 1024:
                continue
            data = json.loads(manifest.read_text(encoding="utf-8-sig"))
        except (OSError, ValueError):
            continue
        if not isinstance(data, dict) or data.get("id") != ENGINE_ID:
            continue
        summary = _package_summary(data, source="installed")
        if summary is not None:
            summary["path"] = str(entry)
            found.append(summary)
    return found


def _feed_packages(feed) -> list:
    if feed is None:
        return []
    if isinstance(feed, dict):
        raw = feed.get("generic_engines", feed.get("packages", []))
    else:
        raw = getattr(feed, "generic_engines", [])
    if isinstance(raw, dict):
        raw = raw.get("packages", [])
    if isinstance(raw, (str, bytes)) or raw is None:
        return []
    try:
        return list(raw)
    except TypeError:
        return []


def availability(*, platform: str | None = None, backend: str | None = None,
                 environ=None, components_root: str | os.PathLike | None = None,
                 installed: list | None = None, feed=None, feed_loader=None,
                 offline: bool | None = None) -> dict:
    """Return whether "Otros modelos GGUF" is open on this computer and why.

    ``feed`` is a verified feed object (``generic_engines`` packages) or a
    mapping; ``feed_loader`` is an optional callable that returns one. Phase 1
    never fetches the feed itself. A network failure from the caller's loader is
    reported as a feed that could not be checked, never as an open feature.
    """
    wanted_platform = platform or host_platform()
    is_offline = bool(offline)
    base = {
        "platform": wanted_platform, "notice": NOTICE, "available": False, "downloadable": False,
        "feed_checked": False, "installed": [], "packages": [], "backends": [],
        "reason": None, "message": None,
    }
    if wanted_platform != V1_PLATFORM:
        reason = (f"{NOTICE}: other GGUF models run only on Windows x86-64 in this version "
                  f"(this computer is {wanted_platform}).")
        return {**base, "reason": reason, "message": reason, "code": "platform"}
    if backend is not None and backend not in V1_BACKENDS:
        reason = (f"{NOTICE}: only CUDA and CPU engines are supported for other GGUF models in this version "
                  f"(asked for {backend}).")
        return {**base, "reason": reason, "message": reason, "code": "backend"}
    root = Path(components_root) if components_root is not None else engine_root(environ)
    raw_installed = _scan_installed(root) if installed is None else [
        item for item in (_package_summary(entry, source="installed") for entry in installed) if item is not None
    ]
    fitting_installed = [
        item for item in raw_installed
        if item["platform"] == wanted_platform and item["backend"] in V1_BACKENDS
        and (backend is None or item["backend"] == backend)
    ]
    packages = list(fitting_installed)
    feed_checked = False
    feed_error = False
    loaded_feed = feed
    if not fitting_installed and not is_offline:
        if loaded_feed is None and feed_loader is not None:
            try:
                loaded_feed = feed_loader()
                feed_checked = True
            except Exception:                                # noqa: BLE001 - an unavailable feed is a closed gate, not a crash
                feed_error = True
        elif loaded_feed is not None:
            feed_checked = True
        if loaded_feed is not None or feed_checked:
            for entry in _feed_packages(loaded_feed):
                summary = _package_summary(entry, source="feed")
                if summary is None:
                    continue
                if summary["platform"] != wanted_platform or summary["backend"] not in V1_BACKENDS:
                    continue
                if backend is not None and summary["backend"] != backend:
                    continue
                packages.append(summary)
    elif loaded_feed is not None and is_offline:
        feed_checked = False
    backends = sorted({item["backend"] for item in packages})
    result = {
        **base,
        "feed_checked": feed_checked,
        "online": not is_offline,
        "installed": fitting_installed,
        "packages": packages,
        "backends": backends,
    }
    if packages:
        return {**result, "available": True, "downloadable": True, "code": "ready",
                "notice": None, "reason": None,
                "message": "Other GGUF models are ready on this computer."}
    if is_offline:
        reason = (f"{NOTICE}: this computer is offline and no compatible CUDA or CPU engine is installed. "
                  "Download stays disabled until the engine feed can be checked.")
        return {**result, "code": "offline", "reason": reason, "message": reason}
    if feed_error:
        reason = (f"{NOTICE}: the engine feed could not be checked and no compatible CUDA or CPU engine is installed. "
                  "Download stays disabled until the feed can be checked.")
        return {**result, "code": "feed_unavailable", "reason": reason, "message": reason}
    if feed_checked:
        reason = (f"{NOTICE}: no compatible CUDA or CPU engine package is installed or offered for this computer.")
        return {**result, "code": "no_package", "reason": reason, "message": reason}
    reason = (f"{NOTICE}: no compatible CUDA or CPU engine is installed, and the engine feed has not been checked yet. "
              "Download stays disabled until the feed can be checked.")
    return {**result, "code": "feed_unchecked", "reason": reason, "message": reason}
