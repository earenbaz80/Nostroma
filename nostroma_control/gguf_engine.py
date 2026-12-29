"""The optional generic GGUF engine component (``nostroma-gguf``).

The engine is a separately built and signed llama.cpp server package. Its
packages live under ``<components>/gguf/engine/<version>-<platform>-<backend>[-<variant>]/``,
so no older Control scans them. A run config selects one with
``"exe": "component:nostroma-gguf"``. This module owns availability, package
resolution, explicit updates and launch-time ensure; nothing here touches the
Nostroma engine, the shape engines, or a bare ``llama-server`` on PATH.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
from pathlib import Path
from typing import Callable

from nostroma_control import engine_component as ec
from nostroma_control.targets import BACKEND_MATRIX, backend_supported, host_platform

ENGINE_ID = "nostroma-gguf"
COMPONENT_ID = ENGINE_ID
DIR = "gguf"
V1_PLATFORM = "windows-x86_64"
V1_BACKENDS = ("cuda", "cpu")
KEEP_VERSIONS = 2
NOTICE = "Not available on this computer yet"
MANIFEST = ec.MANIFEST
EXE_NAME = "llama-server"
WORDS = {
    "fetching": "Other GGUF models need their own engine. It downloads separately, and the Nostroma engine stays as it is.",
    "installed": "Other GGUF engine {version} ({backend}) is installed.",
    "ready": "Other GGUF engine {version} ({backend}) is installed.",
    "updated": "Other GGUF engine updated from {old} to {new}.",
    "current": "The Other GGUF engine is up to date.",
    "not_in_feed": "The update feed has no Other GGUF engine for this computer.",
    "start_failed": ("The Other GGUF engine {version} was not installed because it did not start correctly ({why}). "
                     "The Nostroma engine is unchanged."),
    "fetch_failed": "The Other GGUF engine could not be downloaded: {why}",
    "newer_failed": "A newer Other GGUF engine is available but could not be installed ({why}). Still using {have}.",
    "missing": ("Other GGUF models need their own engine, which is not installed or does not fit this computer: {reason}. "
                "Run `nostroma launch` or `nostroma gguf run` again, or Download / repair in the app, to fetch it. "
                "Starting a model never downloads an engine."),
    "pinned_missing": ("Other GGUF models need engine version {version} for {backend}, which is not installed. The update "
                       "feed does not offer that exact version. Choose Use newest (clear pin) in Settings, or install that version."),
    "cpu_fallback": "No fitting {backend} engine was found for Other GGUF models; this model will run on CPU.",
    "update_label": "Other GGUF engine",
}


class GGUFEngineMissing(ec.EngineMissing):
    """No usable generic GGUF engine package on this PC. Nothing was fetched here."""

    code = "gguf_engine_missing"

    def __init__(self, reason: str, where: Path | None = None, *, problems: list | None = None,
                 version: str | None = None, backend: str | None = None):
        self.reason = reason
        self.root = where
        self.problems = problems or []
        self.version = version
        self.backend = backend
        self.plain_notice = None
        detail = reason
        if version:
            detail = f"engine version {version} for backend {backend or 'this computer'} is not installed or does not fit ({reason})"
        RuntimeError.__init__(self, WORDS["missing"].format(reason=detail))
        self.what = "the Other GGUF engine"
        self.command = "nostroma launch"


# ------------------------------------------------------------------------------------------------ paths and discovery

def root(components: Path | None = None, *, environ=None) -> Path:
    """The generic engine's component folder: ``<components>/gguf`` (holds ``engine/<package>/``)."""
    base = Path(components) if components is not None else ec.components_dir(environ=environ)
    return base / DIR


def packages_dir(components: Path | None = None, *, environ=None) -> Path:
    """``<components>/gguf/engine``: the folder that holds generic engine packages."""
    return ec.engine_dir(root(components, environ=environ))


def engine_root(environ=None) -> Path:
    """The packages folder under the configured component root (for the availability gate)."""
    return packages_dir(ec.components_dir(environ=environ))


def exe_name(target: str | None = None) -> str:
    win = target.startswith("windows") if target else (os.name == "nt")
    return EXE_NAME + (".exe" if win else "")


def installed(components: Path | None = None) -> list[ec.EngineComponent]:
    """The generic engine packages that can be read here, oldest first (nothing is hashed)."""
    found, _ = ec.scan(root(components), component_id=ENGINE_ID)
    return sorted(found, key=lambda item: (ec._version_key(item.version), item.root.name))


def installed_backends(components: Path | None = None, *, platform: str | None = None) -> list[str]:
    here = platform or host_platform()
    return sorted({item.backend for item in installed(components) if item.platform == here})


def newest_version(components: Path | None = None, *, backend: str | None = None, platform: str | None = None) -> str | None:
    found = installed(components)
    if backend is not None:
        found = [item for item in found if item.backend == backend]
    if platform is not None:
        found = [item for item in found if item.platform == platform]
    return found[-1].version if found else None


def find(components: Path | None = None, *, backend: str | None = None, full: bool = False,
         version: str | None = None, target: str | None = None) -> ec.EngineComponent:
    """Resolve one installed generic engine, verifying its signature and files."""
    place = root(components)
    if version:
        candidates = [item for item in installed(components) if item.version == version
                      and (backend is None or item.backend == backend)
                      and (target is None or item.platform == target)]
        if not candidates:
            raise GGUFEngineMissing("that version is not installed", place, version=version, backend=backend)
    try:
        return ec.resolve(place, backend=backend, full=full, component_id=ENGINE_ID,
                          version=version or None, target=target)
    except ec.EngineIntegrityError:
        raise
    except ec.EngineMissing as exc:
        raise GGUFEngineMissing(exc.reason, place, problems=exc.problems, version=version, backend=backend) from None


def status(components: Path | None = None, *, environ=None) -> dict | None:
    """The installed generic engines for `nostroma components engine` and the app.

    Returns None when no generic package is installed, so a PC without the
    optional engine keeps its existing status payload byte for byte.
    """
    packages = installed(components)
    if not packages:
        return None
    from nostroma_control import feed as feedmod
    ordered = sorted(packages, key=lambda item: (feedmod.version_key(item.version), item.root.name), reverse=True)
    row = {
        "component": ENGINE_ID, "name": "Other GGUF engine",
        "installed": [item.to_dict() for item in packages],
        "usable": False, "engine": None, "notice": None,
        "default": ordered[0].version if ordered else None,
        "previous": ordered[1].version if len(ordered) > 1 else None,
        "pinned": {}, "pinned_models": [],
    }
    pins = _pinned_versions(environ)
    row["pinned"] = {version: list(ids) for version, ids in sorted(pins.items())}
    row["pinned_models"] = [{"id": model_id, "version": version}
                            for version, ids in sorted(pins.items()) for model_id in ids]
    try:
        chosen = find(components, full=False)
        row["engine"], row["usable"] = chosen.to_dict(), True
    except ec.EngineMissing as exc:
        row["notice"] = str(exc)
    return row


# ------------------------------------------------------------------------------------------------ version choices and pins

def _pinned_versions(environ=None) -> dict[str, list[str]]:
    """Engine versions named by live generic models' run configs (removing a model releases its pin)."""
    try:
        from nostroma_control import gguf_library
        entries = gguf_library.installed_entries(environ=environ)
    except Exception:                                    # noqa: BLE001 - no library or a damaged one means no live pin
        return {}
    pins: dict[str, list[str]] = {}
    for entry in entries:
        version = entry.get("engine_version")
        if isinstance(version, str) and version:
            pins.setdefault(version, []).append(entry["id"])
    return pins


def version_choices(backend: str, *, components: Path | None = None, platform: str | None = None,
                    pinned: str | None = None, environ=None) -> dict:
    """Engine choices for a model on one platform/backend.

    Newest (automatic), the retained previous installed version, and the
    model's pinned version when installed. A pin that is not installed for the
    chosen backend is reported as missing; it is never switched silently.
    """
    here = platform or host_platform()
    from nostroma_control import feed as feedmod
    candidates = []
    for item in installed(components):
        if item.platform != here or item.backend != backend:
            continue
        try:
            ec.verify_signature(item)
            ec.verify(item, full=True)
        except ec.ComponentProblem:
            continue
        candidates.append(item)
    candidates.sort(key=lambda item: (feedmod.version_key(item.version), item.root.name), reverse=True)
    versions = [item.version for item in candidates]
    newest = versions[0] if versions else None
    previous = versions[1] if len(versions) > 1 else None
    pinned_value = pinned.strip() if isinstance(pinned, str) and pinned.strip() else None
    missing_pinned = bool(pinned_value and pinned_value not in versions)
    choices = []
    if newest is not None:
        choices.append({"kind": "automatic", "value": "", "version": newest, "label": "Newest (automatic)"})
    if previous is not None:
        choices.append({"kind": "previous", "value": previous, "version": previous,
                        "label": f"Retained previous version ({previous})"})
    if pinned_value and not missing_pinned and pinned_value not in (newest, previous):
        choices.append({"kind": "pinned", "value": pinned_value, "version": pinned_value,
                        "label": f"Pinned version ({pinned_value})"})
    return {
        "platform": here, "backend": backend, "installed": versions,
        "newest": newest, "previous": previous, "pinned": pinned_value,
        "missing_pinned": missing_pinned, "choices": choices,
        "clear_pin_label": "Use newest (clear pin)",
    }


# ------------------------------------------------------------------------------------------------ start test, update and prune

def _test_start(exe: Path, timeout: float = 120.0) -> tuple[bool, str]:
    """The new generic engine starts: ``llama-server --version`` runs and exits 0."""
    env = dict(os.environ)
    var = "PATH" if os.name == "nt" else "LD_LIBRARY_PATH"
    dirs = [d for d in ec.package_lib_dirs(Path(exe).parent) if Path(d).is_dir()]
    if dirs:
        env[var] = os.pathsep.join(dirs + ([env[var]] if env.get(var) else []))
    try:
        done = subprocess.run([str(exe), "--version"], capture_output=True, text=True, errors="replace",
                              timeout=timeout, cwd=str(Path(exe).parent), env=env)
    except (OSError, subprocess.SubprocessError) as exc:
        return False, f"it could not be started ({exc})"
    first = ((done.stdout or "").strip().splitlines() or (done.stderr or "").strip().splitlines() or [""])[0]
    if done.returncode != 0:
        tail = ((done.stderr or "").strip().splitlines() or [first or f"exit {done.returncode}"])[-1]
        return False, tail[:160]
    return True, first[:160] or "llama-server"


def _prune(component_root: Path, keep_name: str, *, environ=None) -> list[str]:
    """Keep the newest two packages per platform/backend, plus running or run-config-pinned versions."""
    from nostroma_control import folder_use, longpath
    pinned = set(_pinned_versions(environ))
    found, _ = ec.scan(component_root, component_id=ENGINE_ID)
    groups: dict[tuple[str, str], list[ec.EngineComponent]] = {}
    for item in found:
        groups.setdefault((item.platform, item.backend), []).append(item)
    removed = []
    for items in groups.values():
        ordered = sorted(items, key=lambda item: (ec._version_key(item.version), item.root.name), reverse=True)
        for item in ordered[KEEP_VERSIONS:]:
            if item.root.name == keep_name or item.version in pinned or folder_use.in_use(item.root):
                continue
            shutil.rmtree(longpath.long_path(item.root), ignore_errors=True)
            removed.append(item.root.name)
    return removed


def _choose_package(feed, *, platform: str, backend: str, hardware: dict, version: str | None = None):
    from nostroma_control import feed as feedmod
    packages = [p for p in getattr(feed, "generic_engines", ()) or () if p.platform == platform and p.backend == backend
                and (version is None or p.version == version)]
    if not packages:
        return None, [f"the feed lists no Other GGUF engine for {platform}-{backend}"
                      + (f" version {version}" if version else "")]
    return feedmod.select_engine(packages, {**hardware, "platform": platform, "backend": backend})


def _install_one(ctx, feed, *, package=None, install_missing: bool = True, backend: str | None = None,
                 platform: str | None = None, version: str | None = None, title: str | None = None,
                 force: bool = False) -> dict:
    """Install or explicitly update one generic engine package for this PC.

    A newer package is placed beside the old one, checked (signature, manifest
    and every file's SHA-256, start test), and only then kept. A failed
    package, signature, download or start test leaves installed engines and
    models untouched.
    """
    from nostroma_control import acquisition, feed as feedmod, longpath, signing, updater
    hw = dict(getattr(ctx, "hardware", None) or {})
    here = platform or hw.get("platform") or host_platform()
    component_root = root(getattr(ctx, "components", None))
    place = ec.engine_dir(component_root)
    if package is None:
        result = {"component": ENGINE_ID, "status": "none-installed", "changed": False, "backend": backend,
                  "installed_before": None}
        have = newest_version(getattr(ctx, "components", None), backend=backend, platform=here)
        if not have and not install_missing:
            return result
        pkg, reasons = _choose_package(feed, platform=here, backend=backend or hw.get("backend") or "cpu",
                                       hardware=hw, version=version)
        if pkg is None:
            result.update(status="none-for-this-pc", note=WORDS["not_in_feed"], reasons=reasons)
            return result
    else:
        pkg = package
        backend = pkg.backend
        here = pkg.platform
        have = newest_version(getattr(ctx, "components", None), backend=backend, platform=here)
        result = {"component": ENGINE_ID, "status": "current" if have else "none-installed", "changed": False,
                  "backend": backend, "installed_before": have}
        if not have and not install_missing:
            return result
    name = title or "Other GGUF models"
    target_version = version if version is not None else (pkg.version if package is None else None)
    exact = bool(version and (have != version))
    if have and not exact and not force and feedmod.version_key(pkg.version) <= feedmod.version_key(have):
        result.update(status="current", note=WORDS["current"])
        return result
    updater._free_space_check(place, pkg.size + pkg.installed_bytes, ctx, pkg.sha256, ENGINE_ID)
    archive = updater._download(ctx, ENGINE_ID, pkg.url, pkg.size, pkg.sha256,
                                f"the Other GGUF engine {pkg.label}", feed)
    stage_root = None
    stage_hw = dict(hw)
    stage_hw["platform"] = pkg.platform
    stage_hw["backend"] = pkg.backend
    try:
        import dataclasses
        stage_ctx = (dataclasses.replace(ctx, hardware=stage_hw)
                     if dataclasses.is_dataclass(ctx) and "hardware" in getattr(ctx, "__dataclass_fields__", {}) else ctx)
        try:
            stage_root, staged = updater.stage_engine(stage_ctx, feed, pkg, archive, component_id=ENGINE_ID)
        except updater.UpdateError as exc:
            if exc.exit_code == 5:
                archive.unlink(missing_ok=True)
            raise
        folder = stage_root / "engine" / updater.folder_name(pkg)
        target = place / folder.name
        place.mkdir(parents=True, exist_ok=True)
        if target.exists():
            shutil.rmtree(longpath.long_path(target), ignore_errors=True)
        updater._move_dir(folder, target)
        if os.name != "nt":
            (target / staged.entrypoint).chmod(0o755)
        ctx.say("test", f"Test-starting the Other GGUF engine {pkg.version}", component=ENGINE_ID)
        ok, why = _test_start(target / staged.entrypoint)
        if not ok:
            shutil.rmtree(longpath.long_path(target), ignore_errors=True)
            refused = updater.UpdateError(WORDS["start_failed"].format(version=pkg.version, why=why), 6)
            refused.refused_why = why
            refused.refused_version = pkg.version
            raise refused
        removed = _prune(component_root, target.name, environ=getattr(ctx, "environ", None))
        archive.unlink(missing_ok=True)
        result.update(status="updated" if have else "installed", changed=True, installed_after=pkg.version,
                      folder=target.name, removed=removed,
                      note=(WORDS["updated"].format(old=have, new=pkg.version) if have
                            else WORDS["installed"].format(version=pkg.version, backend=pkg.backend)))
        return result
    finally:
        if stage_root is not None:
            shutil.rmtree(longpath.long_path(stage_root), ignore_errors=True)


def update_installed(ctx, feed) -> dict:
    """Explicit update for every installed generic engine backend on this PC."""
    from nostroma_control import feed as feedmod
    platform = (getattr(ctx, "hardware", None) or {}).get("platform") or host_platform()
    backends = installed_backends(getattr(ctx, "components", None), platform=platform)
    if not backends:
        return {"component": ENGINE_ID, "status": "none-installed", "changed": False, "installed_before": None,
                "note": "No Other GGUF engine is installed on this computer."}
    rows, notes, changed, before, after = [], [], False, {}, {}
    for backend in backends:
        have = newest_version(getattr(ctx, "components", None), backend=backend, platform=platform)
        before[backend] = have
        pkg, reasons = _choose_package(feed, platform=platform, backend=backend,
                                       hardware=getattr(ctx, "hardware", None) or {})
        if pkg is None:
            rows.append({"backend": backend, "status": "none-for-this-pc", "note": WORDS["not_in_feed"],
                         "reasons": reasons})
            continue
        row = _install_one(ctx, feed, package=pkg, install_missing=False, backend=backend, platform=platform)
        rows.append(row)
        after[backend] = row.get("installed_after") or have
        if row.get("note"):
            notes.append(row["note"])
        changed = changed or bool(row.get("changed"))
    any_current = any(row.get("status") == "current" for row in rows)
    status = "updated" if changed else ("current" if any_current else "none-for-this-pc")
    result = {"component": ENGINE_ID, "status": status, "changed": changed, "installed_before": before,
              "installed_after": after, "rows": rows, "note": " ".join(notes) or WORDS["current"]}
    removed = [name for row in rows for name in row.get("removed", [])]
    if removed:
        result["removed"] = removed
    return result


def update_one(
        ctx, feed, *, package=None, install_missing: bool = True, backend: str | None = None,
        platform: str | None = None, version: str | None = None, title: str | None = None,
        force: bool = False) -> dict:
    """Public name for installing or updating one generic engine package (see _install_one)."""
    return _install_one(ctx, feed, package=package, install_missing=install_missing, backend=backend,
                        platform=platform, version=version, title=title, force=force)


# ------------------------------------------------------------------------------------------------ ensure at launch

def _usable_installed(components: Path, *, backend: str, platform: str, version: str | None,
                      full: bool = True) -> tuple[ec.EngineComponent | None, str | None]:
    try:
        return find(components, backend=backend, full=full, version=version, target=platform), None
    except ec.EngineMissing as exc:
        return None, getattr(exc, "reason", None) or str(exc)


def _result_of(exe: Path, backend: str, package: ec.EngineComponent, *, changed: bool = False,
               status: str = "current", note: str | None = None) -> dict:
    return {"exe": exe, "backend": backend, "version": package.version, "changed": changed,
            "status": status, "note": note, "folder": package.root.name}


def ensure(source: str | None = None, *, backend: str | None = None, version: str | None = None,
           components: Path | None = None, hardware: dict | None = None, emit: Callable[[str], None] = print,
           cancel=None, quiet_when_current: bool = True, title: str | None = None,
           automatic: bool = False) -> dict | None:
    """Make a fitting generic engine available before a generic model starts.

    This never replaces an installed engine with a newer feed version and never
    changes the default version. It fetches only when no fitting package is
    installed for the chosen backend, or when the run config's pinned
    ``version`` is not installed and the signed feed offers that exact
    version. Offline or a feed without a fitting package returns None with one
    plain line through ``emit``.
    """
    from nostroma_control import acquisition, feed as feedmod, signing, updater
    components = Path(components) if components is not None else ec.components_dir()
    hw = dict(hardware or updater.detect_hardware())
    here = hw.get("platform") or host_platform()
    chosen_pin = version.strip() if isinstance(version, str) and version.strip() else None
    if backend is not None and (not isinstance(backend, str) or backend not in BACKEND_MATRIX
                                or not backend_supported(backend, here)[0]):
        emit(f"Other GGUF models do not support the backend {backend!r} on {here}.")
        return None
    auto_backend = backend is None
    raw_preferred = backend or (hw.get("backend") if hw.get("backend") in BACKEND_MATRIX
                                and backend_supported(hw.get("backend"), here)[0] else None) or "cpu"
    preferred = raw_preferred if backend_supported(raw_preferred, here)[0] else "cpu"

    def ready(package: ec.EngineComponent, actual_backend: str, *, note: str | None = None) -> dict | None:
        if not quiet_when_current:
            emit(WORDS["ready"].format(version=package.version, backend=actual_backend))
        return _result_of(package.root / package.entrypoint, actual_backend, package, status="current", note=note)

    # 1. A usable installed package is enough. Pinned models only accept their exact version.
    package, _why = _usable_installed(components, backend=preferred, platform=here, version=chosen_pin)
    if package is not None:
        return ready(package, preferred)
    if auto_backend and preferred != "cpu" and chosen_pin is None:
        cpu_package, _ = _usable_installed(components, backend="cpu", platform=here, version=None)
        if cpu_package is not None:
            emit(WORDS["cpu_fallback"].format(backend=preferred))
            return ready(cpu_package, "cpu", note=WORDS["cpu_fallback"].format(backend=preferred))

    # 2. Nothing installed for the chosen backend: read the signed feed once.
    if not source:
        reason = ("no update feed is configured" if chosen_pin is None
                  else f"engine version {chosen_pin} for {preferred} is not installed")
        if chosen_pin:
            emit(WORDS["pinned_missing"].format(version=chosen_pin, backend=preferred))
        else:
            emit(WORDS["fetch_failed"].format(why=reason))
        return None
    ctx = updater.Context(components=components, source=source, trusted=signing.load_trusted_keys(), hardware=hw,
                          cancel=cancel, feed_timeout=30.0, automatic=bool(automatic and preferred),
                          emit=lambda event: emit(event["message"]) if event.get("event") == "phase" and event.get("message")
                          and event.get("phase") != "feed" else None)
    if chosen_pin is None:
        emit(WORDS["fetching"])
    try:
        with updater.update_lock(components):
            state = updater.State(components)
            try:
                feed = updater.open_feed(ctx, state)
            except feedmod.FeedError as exc:
                if chosen_pin:
                    emit(WORDS["pinned_missing"].format(version=chosen_pin, backend=preferred))
                else:
                    emit(WORDS["fetch_failed"].format(why=exc))
                return None
            state.save()
            target_backend = preferred
            chosen_version = chosen_pin
            # Prefer a GPU package; fall back to CPU only when the backend was not explicitly fixed.
            pkg, reasons = _choose_package(feed, platform=here, backend=target_backend, hardware=hw, version=chosen_version)
            if pkg is None and auto_backend and preferred != "cpu" and chosen_pin is None:
                cpu_pkg, cpu_reasons = _choose_package(feed, platform=here, backend="cpu", hardware=hw, version=None)
                if cpu_pkg is not None:
                    emit(WORDS["cpu_fallback"].format(backend=preferred))
                    pkg, target_backend, reasons = cpu_pkg, "cpu", cpu_reasons
            if pkg is None:
                if chosen_pin:
                    emit(WORDS["pinned_missing"].format(version=chosen_pin, backend=preferred))
                else:
                    emit(WORDS["not_in_feed"])
                return None
            if chosen_pin is not None and pkg.version != chosen_pin:
                emit(WORDS["pinned_missing"].format(version=chosen_pin, backend=preferred))
                return None
            row = _install_one(ctx, feed, package=pkg, install_missing=True, backend=target_backend,
                               platform=here, version=chosen_version, title=title, force=True)
            state.save()
    except Exception as exc:                            # noqa: BLE001 - launch reports one plain line, never a traceback
        if not isinstance(exc, (updater.UpdateError, feedmod.FeedError, signing.SignatureError,
                                acquisition.AcquisitionRefused, ec.EngineMissing, OSError)):
            raise
        if getattr(exc, "refused_why", None) is not None:
            emit(WORDS["start_failed"].format(version=getattr(exc, "refused_version", chosen_pin or ""),
                                              why=exc.refused_why))
        elif chosen_pin:
            emit(WORDS["pinned_missing"].format(version=chosen_pin, backend=preferred))
        else:
            emit(WORDS["fetch_failed"].format(why=str(exc).rstrip(".")))
        return None
    if row.get("changed") or not quiet_when_current:
        emit(row.get("note") or WORDS["ready"].format(version=pkg.version, backend=pkg.backend))
    final_package, why = _usable_installed(components, backend=pkg.backend, platform=here,
                                           version=pkg.version, full=True)
    if final_package is None:
        emit(WORDS["missing"].format(reason=why or "the installed package could not be read"))
        return None
    return _result_of(final_package.root / final_package.entrypoint, pkg.backend, final_package,
                      changed=bool(row.get("changed")), status=row.get("status") or "installed",
                      note=row.get("note"))


# ------------------------------------------------------------------------------------------------ availability gate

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
    variant = _field(package, "variant")
    if isinstance(variant, str) and variant:
        out["variant"] = variant
    package_root = _field(package, "root")
    if isinstance(package_root, (str, os.PathLike)):
        out["path"] = str(package_root)
    return out


def _scan_available(place: Path) -> list[dict]:
    """Installed packages under the packages folder that pass the quick signature and entrypoint check."""
    if not place.is_dir() or place.is_symlink():
        return []
    try:
        entries = sorted((item for item in place.iterdir() if item.is_dir() and not item.name.startswith(".")),
                         key=lambda item: item.name)
    except OSError:
        return []
    out: list[dict] = []
    for entry in entries[:64]:
        if entry.is_symlink():
            continue
        try:
            item = ec.read_manifest(entry, ENGINE_ID)
            ec.verify_signature(item)
            ec.verify(item, full=False)
        except ec.ComponentProblem:
            continue
        summary = _package_summary(item, source="installed")
        if summary is not None:
            out.append(summary)
    return out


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
    mapping; ``feed_loader`` is an optional callable that returns one. This
    gate never fetches the feed itself. A network failure from the caller's
    loader is reported as a feed that could not be checked, never as open.
    """
    wanted_platform = platform or host_platform()
    is_offline = bool(offline)
    base = {
        "platform": wanted_platform, "notice": NOTICE, "available": False, "downloadable": False,
        "feed_checked": False, "installed": [], "packages": [], "backends": [],
        "reason": None, "message": None,
    }
    supported_platforms = sorted({p for b in BACKEND_MATRIX for p in BACKEND_MATRIX[b]
                                  if b in ("cuda", "cpu", "hip", "metal", "sycl")})
    if wanted_platform not in supported_platforms:
        reason = (f"{NOTICE}: other GGUF models are not built for {wanted_platform} in this version.")
        return {**base, "reason": reason, "message": reason, "code": "platform"}
    if backend is not None and not backend_supported(backend, wanted_platform)[0]:
        reason = (f"{NOTICE}: the {backend} engine is not supported for other GGUF models on {wanted_platform}"
                  + (f" (asked for {backend})" if backend not in BACKEND_MATRIX else "") + ".")
        return {**base, "reason": reason, "message": reason, "code": "backend"}
    place = Path(components_root) if components_root is not None else engine_root(environ)
    raw_installed = _scan_available(place) if installed is None else [
        item for item in (_package_summary(entry, source="installed") for entry in installed) if item is not None
    ]
    fitting_installed = [
        item for item in raw_installed
        if item["platform"] == wanted_platform and backend_supported(item["backend"], wanted_platform)[0]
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
                if summary["platform"] != wanted_platform or not backend_supported(summary["backend"], wanted_platform)[0]:
                    continue
                if backend is not None and summary["backend"] != backend:
                    continue
                # availability is only about packages for this PC; basic backend fit is checked at ensure/start
                packages.append(summary)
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
        reason = (f"{NOTICE}: this computer is offline and no compatible engine is installed for {wanted_platform}. "
                  "Download stays disabled until the engine feed can be checked.")
        return {**result, "code": "offline", "reason": reason, "message": reason}
    if feed_error:
        reason = (f"{NOTICE}: the engine feed could not be checked and no compatible engine is installed for {wanted_platform}. "
                  "Download stays disabled until the feed can be checked.")
        return {**result, "code": "feed_unavailable", "reason": reason, "message": reason}
    if feed_checked:
        reason = (f"{NOTICE}: no compatible engine package is installed or offered for {wanted_platform}.")
        return {**result, "code": "no_package", "reason": reason, "message": reason}
    reason = (f"{NOTICE}: no compatible CUDA or CPU engine is installed, and the engine feed has not been checked yet. "
              "Download stays disabled until the feed can be checked.")
    return {**result, "code": "feed_unchecked", "reason": reason, "message": reason}
