"""`nostroma gguf`: Other GGUF models (catalog, search, download, import, list, remove, run)."""

from __future__ import annotations

import argparse
import json
import os
import stat
import sys
import time
from pathlib import Path

ALLOWED_BACKENDS = ("cuda", "cpu", "hip", "metal", "sycl")

LABEL = "Otros modelos GGUF"


def _out(machine: bool, payload: dict, human: str) -> int:
    if machine:
        print(json.dumps({"schema_version": 1, "ok": True, **payload}, ensure_ascii=False))
    else:
        print(human)
    return 0


def _error(message: str, code: int = 2, machine: bool = False) -> int:
    if machine:
        print(json.dumps({"schema_version": 1, "ok": False, "error": {"code": code, "message": message}},
                         ensure_ascii=False))
    else:
        print(f"nostroma: {message}", file=sys.stderr)
    return code


def _mib(n) -> str:
    if not n:
        return "0 MB"
    return f"{n / (1024 * 1024):,.0f} MB" if n >= 10 * 1024 * 1024 else f"{n / (1024 * 1024):,.1f} MB"


def _feed_source(feed: str | None) -> str:
    from nostroma_cli import update_cmd
    from nostroma_control import engine_component as ec
    return update_cmd._feed_source(argparse.Namespace(feed=feed), ec.components_dir())  # noqa: SLF001


def _feed_loader(feed: str | None):
    def load():
        from nostroma_control import engine_component as ec, signing, updater
        components = ec.components_dir()
        ctx = updater.Context(components=components, source=_feed_source(feed),
                              trusted=signing.load_trusted_keys(), hardware=updater.detect_hardware(),
                              feed_timeout=15.0)
        with updater.update_lock(components):
            return updater.open_feed(ctx, updater.State(components))
    return load


def _offline() -> bool:
    flags = (os.environ.get("NOSTROMA_OFFLINE") or "", os.environ.get("NOSTROMA_NO_ACQUIRE") or "")
    return any(value.strip().lower() in ("1", "true", "yes", "on") for value in flags)


def load_catalog_feed(source: str | None = None):
    """The signed feed's ``gguf_models`` member (via feed_models.load_gguf_catalog): the feed when it can be read, else the last verified one kept in
    the cache, else None (the embedded catalog). Never acquires when offline or when acquiring is forbidden (NOSTROMA_NO_ACQUIRE)."""
    from nostroma_control import feed_models
    source = source or os.environ.get("NOSTROMA_UPDATE_FEED") or None
    try:
        return feed_models.load_gguf_catalog(source, fetch=bool(source) and not _offline())
    except Exception:                                  # noqa: BLE001 - a catalog that cannot be read falls back to the embedded one
        return None


def availability(feed: str | None = None) -> dict:
    from nostroma_control import gguf_engine
    offline = (os.environ.get("NOSTROMA_OFFLINE") or "").strip().lower() in ("1", "true", "yes", "on")
    return gguf_engine.availability(feed_loader=None if offline else _feed_loader(feed), offline=offline)


def _find_group(opened: dict, wanted: str | None) -> dict:
    from nostroma_control.gguf_catalog import GGUFError
    groups = opened.get("groups") or []
    if not groups:
        raise GGUFError("This repository has no complete GGUF model group to download.", "no_group")
    if not wanted:
        if len(groups) == 1:
            return groups[0]
        names = ", ".join(str(g.get("quant") or g.get("group_key")) for g in groups[:12])
        raise GGUFError(f"Choose one model with --group. This repository offers: {names}.", "choose_group")
    low = wanted.strip().lower()
    for group in groups:
        for key in ("group_key", "quant", "base"):
            if str(group.get(key) or "").lower() == low:
                return group
    if low.isdigit() and 1 <= int(low) <= len(groups):
        return groups[int(low) - 1]
    names = ", ".join(str(g.get("quant") or g.get("group_key")) for g in groups[:12])
    raise GGUFError(f"No model called '{wanted}' is in this repository. It offers: {names}.", "no_group")


# ----------------------------------------------------------------------------------------------------------- commands

def _find_projector(opened: dict, wanted: str | None) -> dict | None:
    from nostroma_control.gguf_catalog import GGUFError
    projectors = opened.get("projectors") or []
    if not wanted:
        return None
    low = wanted.strip().lower()
    for projector in projectors:
        for key in ("name", "path"):
            if str(projector.get(key) or "").lower() == low:
                return projector
    names = ", ".join(str(p.get("name") or p.get("path")) for p in projectors[:12])
    if not projectors:
        raise GGUFError("This repository has no projector files to download.", "no_projector")
    raise GGUFError(f"No projector called '{wanted}' is in this repository. It offers: {names}.", "no_projector")


def cmd_search(a) -> int:
    from nostroma_control import gguf_catalog
    result = gguf_catalog.search_repositories(a.query, limit=a.limit)
    rows = result["repos"]
    machine = a.output == "json"
    lines = [f"{r['repo']}" + (f"  {r['license']}" if r.get("license") else "") for r in rows]
    return _out(machine, result, "\n".join(lines) or "No GGUF repositories found.")


def cmd_files(a) -> int:
    from nostroma_control import gguf_catalog
    result = gguf_catalog.open_repository(a.repo, revision=a.revision)
    machine = a.output == "json"
    if machine:
        return _out(True, result, "")
    lines = [f"{result['repo']} @ {result['commit']}  ({result.get('license') or 'license not named'})"]
    for g in result["groups"]:
        flag = "" if g.get("downloadable") else f"  [{g.get('reason') or 'not downloadable'}]"
        hint = "  (not verified for text chat)" if g.get("not_verified_for_text_chat") else ""
        lines.append(f"  {g.get('quant') or g.get('group_key')}: {_mib(g.get('total_bytes'))}, "
                     f"{len(g.get('files') or [])} file(s){hint}{flag}")
    for p in result.get("projectors") or []:
        if p.get("downloadable"):
            lines.append(f"  {p['name']}: vision projector (mmproj), {_mib(p.get('size'))}  "
                         f"use --projector {p['name']}")
        else:
            lines.append(f"  {p['name']}: projector file, {_mib(p.get('size'))}  "
                         f"[{p.get('reason') or 'not downloadable'}]")
    return _out(False, result, "\n".join(lines))


def cmd_download(a) -> int:
    from nostroma_control import gguf_catalog, gguf_download
    machine = a.output == "json"
    gate = availability(a.feed)
    if not gate.get("available") or not gate.get("downloadable"):
        return _error(gate.get("message") or "Not available on this computer yet", 2, machine)
    opened = gguf_catalog.open_repository(a.repo, revision=a.revision)
    group = _find_group(opened, a.group)
    projector = _find_projector(opened, getattr(a, "projector", None))
    last = [0.0]

    def progress(event: dict) -> None:
        if machine:
            print(json.dumps({"event": "progress", **event}, ensure_ascii=False), flush=True)
            return
        now = time.monotonic()
        if now - last[0] < 0.5 and event.get("state") == "downloading":
            return
        last[0] = now
        if event.get("state") == "downloading":
            total = event.get("total_bytes") or 0
            pct = 100.0 * (event.get("done_bytes") or 0) / total if total else 0.0
            print(f"Downloading {event.get('file') or ''}: {pct:.1f}%", file=sys.stderr, flush=True)

    record = gguf_download.download_group(group, repo=opened["repo"], commit=opened["commit"],
                                          license=opened.get("license"),
                                          title=f"{opened['repo']} · {group.get('quant') or group.get('base')}",
                                          tags=opened.get("tags") or (), projector=projector,
                                          data_dir=a.data_dir, models_dir=a.models_dir,
                                          endpoint=opened.get("endpoint"), progress=progress)
    if record.get("loadable"):
        ready = "Ready for text and image chat." if record.get("projector") else "Ready for text chat."
    else:
        ready = f"Not usable for text chat: {record.get('reason')}"
    human = f"{record['title']}  {record['id']}  {_mib(record['total_bytes'])}\n{ready}"
    return _out(machine, {"record": record}, human)


def cmd_catalog(a) -> int:
    from nostroma_control import gguf_curated
    result = gguf_curated.catalog_entries(data_dir=a.data_dir, models_dir=a.models_dir,
                                          feed=load_catalog_feed(getattr(a, "feed", None)))
    machine = a.output == "json"
    entries = result["entries"]
    lines = []
    for entry in entries:
        installed = entry.get("installed") or {}
        state = "Installed" if installed.get("ready") else ("Installed (not ready)" if installed else "Download")
        pictures = f"  vision: {entry['projector']}" if entry.get("vision") else ""
        lines.append(f"{entry['title']}  {_mib(entry['total_bytes'])}  {state}{pictures}\n"
                     f"  {entry['id']}  {entry['repo']} @ {entry['commit'][:12]}"
                     + (f"  licence: {entry['license']}" if entry.get("license") else "")
                     + (f"\n  {entry['note']}" if entry.get("note") else ""))
    human = "\n".join(lines) or "The curated GGUF catalog is empty."
    return _out(machine, result, human)


def cmd_list(a) -> int:
    from nostroma_control import gguf_library
    library = gguf_library.list_library(data_dir=a.data_dir)
    entries = {e["id"]: e for e in gguf_library.installed_entries(data_dir=a.data_dir, models_dir=a.models_dir)}
    rows = []
    for record in library["models"]:
        entry = entries.get(record["id"])
        row = {"id": record["id"], "title": record["title"], "source": record["source"],
               "quant": record.get("quant") or "", "status": record["status"], "loadable": record["loadable"],
               "reason": record.get("reason"), "total_bytes": record["total_bytes"],
               "context_length": record.get("context_length"), "installed": entry is not None,
               "config_exists": entry is not None, "engine_version": (entry or {}).get("engine_version"),
               "repo": record.get("repo"), "vision": record.get("projector") is not None,
               "projector": (record.get("projector") or {}).get("name")}
        rows.append(row)
    machine = a.output == "json"
    lines = []
    for row in rows:
        state = "usable" if row["loadable"] else f"unsupported: {row['reason']}"
        if row["loadable"] and not row["installed"]:
            state = "usable (no run config yet)"
        pictures = f"  vision: {row['projector']}" if row.get("vision") else ""
        lines.append(f"{row['id']}  {row['title']}  {row['source']}  {_mib(row['total_bytes'])}  {state}{pictures}")
    for bad in library.get("invalid") or []:
        lines.append(f"{bad['id']}  invalid record: {bad['error']}")
    return _out(machine, {"models": rows, "invalid": library.get("invalid") or []},
                "\n".join(lines) or "No Other GGUF models in the library yet. Use `nostroma gguf import PATH` or `nostroma gguf download REPO`.")


def cmd_import(a) -> int:
    from nostroma_control import gguf_library
    record = gguf_library.add_local(a.path, data_dir=a.data_dir)
    machine = a.output == "json"
    if record.get("loadable"):
        ready = ("Ready for text and image chat. The original files stay where they are."
                 if record.get("projector") else "Ready for text chat. The original files stay where they are.")
    else:
        ready = f"Stored as unsupported: {record.get('reason')}"
    human = f"{record['title']}  {record['id']}\n{ready}"
    return _out(machine, {"record": record}, human)


def cmd_remove(a) -> int:
    from nostroma_control import gguf_library
    from nostroma_control import runtime
    machine = a.output == "json"
    loaded = any(i.get("profile") == a.model_id for i in runtime.active_managed_instances())
    if loaded:
        return _error("This model is loaded or serving requests. Unload it before removing it.", 2, machine)
    result = gguf_library.remove_model(a.model_id, loaded=False, data_dir=a.data_dir, models_dir=a.models_dir)
    human = (f"Removed {a.model_id}." + (" Its managed files were removed." if result["managed_files_removed"]
                                         else " The original files were kept."))
    return _out(machine, result, human)


def _ensure_backend(a, settings: dict) -> tuple[str | None, int | None]:
    from nostroma_control import gguf_engine
    """Return (backend, exit_code). Prints one plain line on failure."""
    machine = a.output == "json"
    requested = a.backend or (settings.get("backend") if settings.get("backend") not in (None, "cpu") else None)
    version = getattr(a, "engine_version", None) if getattr(a, "engine_version", None) is not None else settings.get("engine_version")
    if a.backend == "cpu":
        requested = "cpu"
    result = gguf_engine.ensure(_feed_source(getattr(a, "feed", None)), backend=requested, version=version,
                                emit=(lambda line: print(line, file=sys.stderr, flush=True) if not machine else None))
    if result is None:
        return None, 6
    return result.get("backend") or "cpu", 0


def run_model(model_id: str, *, backend: str | None = None, context: int | None = None,
              engine_version: str | None = None, gpu_layers: int | None = None, feed: str | None = None,
              data_dir: str | None = None, models_dir: str | None = None, wait: float = 300.0,
              plan: bool = False, output: str = "human") -> int:
    from nostroma_control import gguf_engine, gguf_library
    from nostroma_control.gguf_catalog import GGUFError
    machine = output == "json"
    try:
        record = gguf_library.read_record(model_id, data_dir=data_dir)
        if not record.get("loadable"):
            return _error(f"This model is not usable for text chat: {record.get('reason')}.", 2, machine)
        settings = gguf_library.get_settings(model_id, data_dir=data_dir, models_dir=models_dir)
        chosen_backend = backend or ("cpu" if settings.get("backend") == "cpu" else settings.get("backend"))
        pin = engine_version if engine_version is not None else settings.get("engine_version")
        if plan:
            choices = gguf_engine.version_choices(chosen_backend or "cpu", pinned=pin)
            projector = (record.get("projector") or {}).get("name")
            human = (f"{LABEL}: {record['title']} ({model_id})\n"
                     f"  backend: {chosen_backend or 'automatic'}\n"
                     f"  context: {context if context is not None else settings.get('context_length')}\n"
                     f"  pictures: {projector if projector else 'text only (no projector)'}\n"
                     f"  engine environment: {gguf_engine.ec.components_dir() / 'gguf' / 'engine'}\n"
                     "  nothing is downloaded or started by --plan")
            return _out(machine, {"ok": True, "label": LABEL, "model": model_id, "backend": chosen_backend,
                                  "pinned": pin, "vision": projector is not None, "projector": projector,
                                  "engine_choices": choices, "plan": True}, human)
        args = argparse.Namespace(backend=backend, engine_version=engine_version, feed=feed, output=output)
        actual_backend, code = _ensure_backend(args, settings)
        if code:
            return code
        gguf_library.save_settings(model_id, {
            "backend": actual_backend,
            **({"context_length": context} if context is not None else {}),
            **({"engine_version": engine_version} if engine_version is not None else {}),
            **({"gpu_layers": gpu_layers} if gpu_layers is not None else {}),
        }, data_dir=data_dir, models_dir=models_dir)
        from nostroma_control import runtime
        result = runtime.start(model_id, wait=wait)
        if not result.get("ok"):
            msg = result.get("error") or "the model could not start"
            if machine:
                print(json.dumps({"schema_version": 1, **result}, ensure_ascii=False))
            else:
                print(f"nostroma: {msg}", file=sys.stderr)
            return result.get("exit_code", 6) or 6
        human = (f"{model_id}: {result.get('state', 'unknown')}  {result.get('api_url', '')}\n"
                 f"{LABEL} · {record['title']} ({actual_backend})")
        return _out(machine, result, human)
    except GGUFError as exc:
        return _error(str(exc), 2, machine)
    except Exception as exc:                                  # noqa: BLE001 - one plain line
        if type(exc).__name__ == "ProfileError":
            return _error(str(exc), getattr(exc, "exit_code", 6) or 6, machine)
        raise


def cmd_run(a) -> int:
    from nostroma_control import gguf_library
    from nostroma_control.gguf_catalog import GGUFError
    model_id = getattr(a, "model_id", None)
    if not model_id and getattr(a, "path", None):
        try:
            record = gguf_library.add_local(a.path, data_dir=a.data_dir)
        except GGUFError as exc:
            return _error(str(exc), 2, a.output == "json")
        if not record.get("loadable"):
            return _error(f"This model is not usable for text chat: {record.get('reason')}.", 2, a.output == "json")
        model_id = record["id"]
    if not model_id:
        return _error("Name a generic model id (`nostroma gguf list`) or a local GGUF path with --path.", 2,
                      a.output == "json")
    return run_model(model_id, backend=a.backend, context=a.context, engine_version=a.engine_version,
                     gpu_layers=a.gpu_layers, feed=a.feed, data_dir=a.data_dir, models_dir=a.models_dir,
                     wait=a.wait, plan=a.plan, output=a.output)


def run(a) -> int:
    from nostroma_control.gguf_catalog import GGUFError
    command = a.gguf_command
    try:
        if command == "search":
            return cmd_search(a)
        if command == "files":
            return cmd_files(a)
        if command == "download":
            return cmd_download(a)
        if command == "catalog":
            return cmd_catalog(a)
        if command == "list":
            return cmd_list(a)
        if command == "import":
            return cmd_import(a)
        if command == "remove":
            return cmd_remove(a)
        if command == "run":
            return cmd_run(a)
        return 2
    except GGUFError as exc:
        return _error(str(exc), 2, getattr(a, "output", "human") == "json")


def add_parser(sp: argparse._SubParsersAction):
    p = sp.add_parser("gguf", help=f"{LABEL}: catalog, search, download, import, list, remove and run",
                      description="Other GGUF models run on their own optional Nostroma engine. They are text-only unless a vision "
                                  "projector (mmproj) is downloaded or imported with them. They never change the default Nostroma engine, models or settings.")
    g = p.add_subparsers(dest="gguf_command", required=True)

    catalog = g.add_parser("catalog", help="list the curated recommended GGUF models and whether each is installed")
    catalog.add_argument("--data-dir", help="folder for records and run configs")
    catalog.add_argument("--models-dir", help="folder for downloaded model files")
    catalog.add_argument("--feed", help="signed update feed whose gguf_models section replaces the embedded catalog")
    catalog.add_argument("--output", choices=("human", "json"), default="human")

    search = g.add_parser("search", help="search Hugging Face for GGUF repositories")
    search.add_argument("query")
    search.add_argument("--limit", type=int, default=20)
    search.add_argument("--output", choices=("human", "json"), default="human")

    files = g.add_parser("files", help="list a repository's pinned model groups and files")
    files.add_argument("repo")
    files.add_argument("--revision", default="main")
    files.add_argument("--output", choices=("human", "json"), default="human")

    download = g.add_parser("download", help="download one complete pinned model group")
    download.add_argument("repo")
    download.add_argument("--revision", default="main")
    download.add_argument("--group", help="quant or group name from `nostroma gguf files`")
    download.add_argument("--projector", help="mmproj file name or path from `nostroma gguf files` to enable picture input")
    download.add_argument("--data-dir", help="folder for records and run configs")
    download.add_argument("--models-dir", help="folder for downloaded model files")
    download.add_argument("--feed", help="signed update feed for the engine availability check")
    download.add_argument("--output", choices=("human", "json"), default="human")

    listing = g.add_parser("list", help="list library models and whether they are usable")
    listing.add_argument("--data-dir")
    listing.add_argument("--models-dir")
    listing.add_argument("--output", choices=("human", "json"), default="human")

    imp = g.add_parser("import", help="add GGUF files you already have (they stay where they are)")
    imp.add_argument("path")
    imp.add_argument("--data-dir")
    imp.add_argument("--output", choices=("human", "json"), default="human")

    remove = g.add_parser("remove", help="remove a model record, run config and profile (downloads also remove managed files)")
    remove.add_argument("model_id")
    remove.add_argument("--data-dir")
    remove.add_argument("--models-dir")
    remove.add_argument("--output", choices=("human", "json"), default="human")

    runp = g.add_parser("run", help="load a model: ensures its engine, saves choices and starts the normal server")
    runp.add_argument("model_id", nargs="?")
    runp.add_argument("--path", help="import and run local GGUF files")
    runp.add_argument("--backend", choices=ALLOWED_BACKENDS)
    runp.add_argument("--context", type=int)
    runp.add_argument("--gpu-layers", type=int)
    runp.add_argument("--engine-version", help="pin one engine version; empty or omitted uses Newest (automatic)")
    runp.add_argument("--feed")
    runp.add_argument("--data-dir")
    runp.add_argument("--models-dir")
    runp.add_argument("--wait", type=float, default=300.0)
    runp.add_argument("--plan", action="store_true")
    runp.add_argument("--output", choices=("human", "json"), default="human")
    return p
