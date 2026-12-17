"""A prepared pack of a model shape, found from the model files or from the pack itself.

Qwen4 models of their own shape may be prepared before `nostroma launch` knows them: the pack holds
`geometry-<shape>.hpp` (the shape it was built for), `index.txt`, `tokenizer/` and `expert-profile.bin`, and its
`compat-bf16.json` / `conversions.json` name the GGUF shards it was made from.  This module reads those files only;
it writes nothing.

The runner uses it for "use model files I already have": a folder that holds the shards, or the prepared pack
itself.  The pack says which engine (the shape's component) and which profile to use, so the launch needs no
`--pack`, `--native` or `--expert-profile` on the command line.
"""
from __future__ import annotations

import json
import os
import re
from pathlib import Path

from nostroma_control import shape_engine

SHARD = re.compile(r"^(?P<stem>.+)-(?P<i>\d{5})-of-(?P<n>\d{5})\.gguf$", re.IGNORECASE)
_GEOMETRY = re.compile(r'kGeometryName\s*=\s*"([^"]+)"')
_TAG = re.compile(r"[^a-z0-9._-]+")
# Measured context for a prepared pack's shape when no feed entry is known (q4_lite: Qwen4-35B-A3B, RTX 5060 Ti 16 GB, 64 GB RAM).
SHAPE_CONTEXT = {"q4_lite": 131072}
LOCAL_PACK_CONTEXT = 32768


def _json(path: Path) -> dict:
    try:
        value = json.loads(path.read_text(encoding="utf-8-sig"))
        return value if isinstance(value, dict) else {}
    except (OSError, ValueError, UnicodeError):
        return {}


def shape_of_pack(pack: Path) -> str | None:
    """The shape a prepared pack was built for, from its `geometry-<shape>.hpp`; None when it is not a pack."""
    pack = Path(pack)
    if not (pack / "index.txt").is_file() and not (pack / "experts.bin").is_file():
        return None
    for header in sorted(pack.glob("geometry-*.hpp")):
        try:
            text = header.read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue
        found = _GEOMETRY.search(text)
        if found and shape_engine.valid(found.group(1)):
            return found.group(1)
        name = header.stem[len("geometry-"):]
        if shape_engine.valid(name):
            return name
    return None


def is_pack(folder: Path) -> bool:
    """A prepared pack: a shape header, a tensor index or pool, and a tokenizer."""
    folder = Path(folder)
    return bool(shape_of_pack(folder)) and (folder / "tokenizer").is_dir() and (folder / "expert-profile.bin").is_file()


def find_shards(folder: Path) -> list[Path]:
    """The complete GGUF set in `folder` (`-00001-of-0000N` ...), or one file when the model is a single GGUF."""
    folder = Path(folder)
    groups: dict[tuple[str, int], dict[int, Path]] = {}
    for path in sorted(folder.glob("*.gguf")):
        found = SHARD.match(path.name)
        if not found:
            continue
        groups.setdefault((found.group("stem"), int(found.group("n"))), {})[int(found.group("i"))] = path
    for (_stem, count), items in groups.items():
        if set(items) == set(range(1, count + 1)):
            return [items[i] for i in range(1, count + 1)]
    single = [p for p in sorted(folder.glob("*.gguf")) if not p.name.lower().startswith("mmproj")]
    return single if len(single) == 1 else []


def _roots(path: Path, data_dirs) -> list[Path]:
    roots: list[Path] = []
    for item in (path, *path.parents):
        roots.append(item)
        if len(roots) >= 4:
            break
    for item in data_dirs or ():
        if not item:
            continue
        base = Path(item)
        roots += [base, base / "models", base / "packs"]
    out: list[Path] = []
    seen: set[str] = set()
    for root in roots:
        try:
            key = os.path.normcase(str(root.resolve()))
        except OSError:
            key = os.path.normcase(str(root))
        if key not in seen:
            seen.add(key)
            out.append(root)
    return out


def _find_named(name: str, roots: list[Path]) -> Path | None:
    for root in roots:
        direct = root / name
        if direct.is_file():
            return direct
        for pattern in (f"*/{name}", f"*/*/{name}"):
            try:
                found = next(iter(sorted(root.glob(pattern))), None)
            except OSError:
                found = None
            if found is not None and found.is_file():
                return found
    return None


def source_shards(pack: Path, data_dirs=()) -> list[Path]:
    """The GGUF shards a pack was made from, from `compat-bf16.json` (the exact path) or `conversions.json` (their names)."""
    pack = Path(pack)
    roots = _roots(pack, data_dirs)
    source = _json(pack / "compat-bf16.json").get("source")
    if isinstance(source, str) and source.strip():
        first = Path(source)
        if first.is_file():
            found = find_shards(first.parent)
            if found and any(p.resolve() == first.resolve() for p in found):
                return found
        named = _find_named(first.name, roots)
        if named is not None:
            found = find_shards(named.parent)
            if found:
                return found
    shards = _json(pack / "conversions.json").get("source_shards")
    if isinstance(shards, list):
        names = [item.get("name") for item in shards if isinstance(item, dict) and isinstance(item.get("name"), str)]
        found: list[Path] = []
        for name in names:
            path = _find_named(name, roots)
            if path is None:
                found = []
                break
            found.append(path)
        if found and all(p.is_file() for p in found):
            return found
    return []


def _pack_matches(pack: Path, model_dir: Path, names: set[str]) -> bool:
    source = _json(pack / "compat-bf16.json").get("source")
    if isinstance(source, str) and source.strip():
        first = Path(source)
        try:
            if first.parent.resolve() == model_dir.resolve():
                return True
        except OSError:
            pass
        if first.name in names:
            return True
    shards = _json(pack / "conversions.json").get("source_shards")
    if isinstance(shards, list):
        for item in shards:
            if isinstance(item, dict) and str(item.get("name") or "") in names:
                return True
    return False


def detect(path: str | os.PathLike[str], data_dirs=()) -> dict | None:
    """A prepared pack for the files at `path` (a pack folder, a model folder, or one `.gguf`), or None.

    Returns ``{shape, pack, shards, model_dir, context, model, title}``.  The pack's own geometry and source files decide;
    a name is never enough to choose a shape.
    """
    given = Path(path)
    if given.is_file():
        given = given.parent
    if not given.is_dir():
        return None
    pack: Path | None = None
    if is_pack(given):
        pack = given
    else:
        model_dir = given
        names = {p.name for p in model_dir.glob("*.gguf")}
        roots = _roots(model_dir, data_dirs)
        for base in roots:
            packs = sorted((base / "packs").glob("*")) if (base / "packs").is_dir() else ()
            for candidate in packs:
                if is_pack(candidate) and _pack_matches(candidate, model_dir, names):
                    pack = candidate
                    break
            if pack is not None:
                break
        if pack is None:
            return None
    shards = source_shards(pack, data_dirs)
    if not shards:
        return None
    model_dir = shards[0].parent
    stem = SHARD.match(shards[0].name)
    bare = stem.group("stem") if stem else shards[0].stem
    model = _TAG.sub("-", (pack.name or bare).lower()).strip("-._") or "model"
    model = re.sub(r"^qwen4[-_]", "", model) or "model"
    shown = re.match(r"^(.+?)-(?:UD-|IQ\d|Q\d)", bare, re.IGNORECASE)
    title = (shown.group(1) if shown else bare).replace("_", " ").replace("-", " ").strip() or model
    shape = shape_of_pack(pack)
    return {"shape": shape, "pack": pack, "shards": shards, "model_dir": model_dir,
            "context": SHAPE_CONTEXT.get(shape, LOCAL_PACK_CONTEXT),
            "model": model, "title": title}


def register(catalog, found: dict) -> tuple[str, str]:
    """Add the pack's family and size to setup's tables for this launch; returns (family, model)."""
    shape = found["shape"]
    family = shape_engine.family_of(shape)
    model = found["model"]
    setup = catalog.nostroma.setup_module()
    families = getattr(setup, "FAMILIES", None)
    models = getattr(setup, "MODELS", None)
    if not isinstance(families, dict) or not isinstance(models, dict):
        raise RuntimeError("the model list is not available")
    title = found.get("title") or model
    fam = families.get(family)
    if not isinstance(fam, dict):
        fam = families[family] = {}
    fam.update({"title": title, "by": "local", "about": "a prepared pack on this computer", "tag": "qwen4-",
                "name": "qwen4", "feed": True, "drafter": "none", "shape": shape, "vision": False})
    if model not in models:
        gb = round(sum(p.stat().st_size for p in found["shards"]) / 1e9, 1)
        models[model] = {"about": "a prepared pack on this computer", "download_gb": gb, "ram_gb": max(1.0, round(gb * 0.9, 1)),
                         "arena_gb": max(1.0, round(gb * 0.9, 1)), "families": (family,), "shards": len(found["shards"]),
                         "quant": model, "vision": False, "budget": True}
    return family, model
