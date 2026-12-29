"""JSON entry points for the app host's Other GGUF bridge (run by Control's Python)."""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path


def _print(value: dict, code: int = 0) -> int:
    print(json.dumps(value, ensure_ascii=False))
    return code


def _error(message: str, code: int = 2, **extra) -> int:
    return _print({"ok": False, "error": {"code": code, "message": message}, **extra}, code)


def cmd_library():
    from nostroma_control import gguf_library
    result = gguf_library.list_library()
    entries = gguf_library.installed_entries()
    return _print({"ok": True, "models": result["models"], "invalid": result["invalid"],
                   "entries": entries, "count": result["count"]})


def cmd_catalog(args):
    from nostroma_cli import gguf_cmd
    from nostroma_control import gguf_curated
    result = gguf_curated.catalog_entries(feed=gguf_cmd.load_catalog_feed(getattr(args, "feed", None)))
    return _print({"ok": True, **result})


def cmd_availability(args):
    from nostroma_cli import gguf_cmd
    gate = gguf_cmd.availability(args.feed)
    return _print({"ok": True, **gate})


def cmd_settings_get(args):
    from nostroma_control import gguf_engine, gguf_library
    try:
        settings = gguf_library.get_settings(args.model_id)
    except Exception as exc:                                  # noqa: BLE001
        return _error(str(exc), 2)
    choices = gguf_engine.version_choices(settings["backend"], pinned=settings.get("engine_version"))
    return _print({"ok": True, "settings": settings, "engine_choices": choices})


def _save(model_id: str, changes: dict) -> dict:
    from nostroma_control import gguf_engine, gguf_library
    settings = gguf_library.get_settings(model_id)
    backend = changes.get("backend", settings["backend"])
    pin = changes.get("engine_version", settings.get("engine_version")) or None
    if pin and backend != settings["backend"]:
        choices = gguf_engine.version_choices(backend, pinned=pin)
        if choices.get("missing_pinned"):
            raise ValueError(
                f"Engine version {pin} is not installed for {backend}. Choose \"Use newest (clear pin)\" to "
                f"run this model on the newest installed engine for {backend}.")
    return gguf_library.save_settings(model_id, changes)


def cmd_settings_save(args):
    try:
        changes = json.loads(args.changes_json)
        if not isinstance(changes, dict):
            raise ValueError("Generic settings must be a JSON object.")
        saved = _save(args.model_id, changes)
    except Exception as exc:                                  # noqa: BLE001
        message = str(exc)
        return _error(message, 2, clear_pin=("Use newest (clear pin)" in message))
    from nostroma_control import gguf_engine
    choices = gguf_engine.version_choices(saved["backend"], pinned=saved.get("engine_version"))
    return _print({"ok": True, "settings": saved, "engine_choices": choices})


def cmd_prepare(args):
    from nostroma_cli import gguf_cmd
    from nostroma_control import gguf_engine, gguf_library
    try:
        opts = json.loads(args.options_json) if args.options_json else {}
        if not isinstance(opts, dict):
            raise ValueError("Options must be a JSON object.")
        changes = {k: opts[k] for k in ("backend", "context_length", "gpu_layers", "engine_version") if k in opts}
        settings = _save(args.model_id, changes)
        record = gguf_library.read_record(args.model_id)
        if not record.get("loadable"):
            return _error(f"This model is not usable for text chat: {record.get('reason')}.", 2)
        version = settings.get("engine_version")
        backend = settings.get("backend") or "cpu"
        result = gguf_engine.ensure(gguf_cmd._feed_source(opts.get("feed")), backend=backend, version=version,  # noqa: SLF001
                                    emit=lambda _line: None)
        if result is None:
            return _error(f"Other GGUF models need their engine, which is not installed for {backend}"
                          + (f" version {version}" if version else "")
                          + ". Check the engine feed and try again; starting a model never downloads an engine.", 6)
        if result.get("backend") != backend:
            settings = gguf_library.save_settings(args.model_id, {"backend": result["backend"]})
        projector = record.get("projector") or {}
        return _print({"ok": True, "model": args.model_id, "profile": args.model_id,
                       "backend": result.get("backend"), "version": result.get("version"),
                       "vision": bool(projector), "projector": projector.get("name"),
                       "exe": str(result.get("exe") or ""), "settings": settings})
    except Exception as exc:                                  # noqa: BLE001
        return _error(str(exc), getattr(exc, "exit_code", 2) or 2)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="gguf-control")
    sub = ap.add_subparsers(dest="command", required=True)
    sub.add_parser("library")
    a = sub.add_parser("catalog")
    a.add_argument("--feed")
    a = sub.add_parser("availability")
    a.add_argument("--feed")
    a = sub.add_parser("settings-get")
    a.add_argument("model_id")
    a = sub.add_parser("settings-save")
    a.add_argument("model_id")
    a.add_argument("changes_json")
    a = sub.add_parser("prepare")
    a.add_argument("model_id")
    a.add_argument("options_json", nargs="?")
    ns = ap.parse_args(argv)
    try:
        if ns.command == "library":
            return cmd_library()
        if ns.command == "catalog":
            return cmd_catalog(ns)
        if ns.command == "availability":
            return cmd_availability(ns)
        if ns.command == "settings-get":
            return cmd_settings_get(ns)
        if ns.command == "settings-save":
            return cmd_settings_save(ns)
        if ns.command == "prepare":
            return cmd_prepare(ns)
        return _error("Unknown gguf-control command.", 2)
    except Exception as exc:                                  # noqa: BLE001
        return _error(str(exc), 2)


if __name__ == "__main__":
    raise SystemExit(main())
