#!/usr/bin/env python3
"""One folder with the engine package and the model files, made where there is internet and used where there is none.

    python packaging/offline_bundle.py build --engine <components>/engine/<package folder> \\
        --model <folder with the .gguf files> [--name iq3_s] [--out <bundle folder>] [--archive tar.gz|zip]

    python packaging/offline_bundle.py verify <bundle folder>

    python packaging/offline_bundle.py install <bundle folder> [--components <components folder>]

What a bundle holds (one engine package and one model, for one computer's graphics card):

    <bundle>/nostroma-offline-bundle.json      the bundle manifest: every file's SHA-256 and size, and one digest
    <bundle>/README.txt                        what to do with the folder, in plain words
    <bundle>/engine/<package>/                 the engine package exactly as package_engine.py wrote it
        engine-component.json                  its own manifest (see packaging/ENGINE-COMPONENT.md)
    <bundle>/engine/<package>.tar.gz           only with --archive: the same package as the release asset, for the app's
                                               "I already have the file" button (that path requires the feed's signature)
    <bundle>/model/<name>/*.gguf               the model shards (and the picture reader, the MTP file, when the set has them)

Checks, and what each one is for:

* `build` refuses an engine package that fails its own manifest (every file's size and SHA-256), so a bundle never carries
  a package a start would refuse;
* `verify` reads the bundle manifest, recomputes its digest, hashes every listed file, refuses a missing, extra, linked or
  changed file, and then checks the engine package the way a start does (`nostroma_control.engine_component`): the manifest
  parses, every file it lists is there with its size and hash, nothing else is inside, the entrypoint is executable;
* `install` verifies first, copies the package folder into the component folder (packages are immutable: a different
  package of the same name is refused, the same one is a no-op) and checks the copy again before it is used.

The bundle manifest is a corruption check, not a signature: anyone who can rewrite it can rewrite its digest. What makes an
engine package trustworthy is the signature in its own `engine-component.json`, which the app's "I already have the file"
and `nostroma update` require (packaging/UPDATES.md). Copying the package folder into the component folder is the path for
an unsigned package a person made themselves; Control checks its files at every start.

The model is never copied by `install`: the files stay in the bundle and the app or the Terminal is pointed at them
("Use a local GGUF…", or `nostroma launch --model-path`). docs/OFFLINE.md is the page for people using this.
"""

from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import os
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))                          # nostroma_control, the same code a start runs

from nostroma_control import engine_component as ec  # noqa: E402

MANIFEST = "nostroma-offline-bundle.json"
README = "README.txt"
PORTABLE = "verify_bundle.py"                  # travels in the bundle; standard library only
KIND = "nostroma-offline-bundle"
SCHEMA_VERSION = 1
BLOCK = 1 << 20


class BundleProblem(ValueError):
    """The bundle (or a package going into it) is not what its manifest says. The message names the file and the fix."""


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(BLOCK), b""):
            digest.update(block)
    return digest.hexdigest()


def _size(nbytes: int) -> str:
    if nbytes >= 1 << 30:
        return "%.2f GiB" % (nbytes / (1 << 30))
    if nbytes >= 1 << 20:
        return "%.1f MiB" % (nbytes / (1 << 20))
    return "%.0f KiB" % (nbytes / (1 << 10))


def _canonical(body: dict) -> bytes:
    """The bytes the digest covers: the manifest without its ``digest`` member, sorted keys, no spaces, UTF-8."""
    return json.dumps({key: value for key, value in body.items() if key != "digest"},
                      sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")


def _digest(body: dict) -> str:
    return hashlib.sha256(_canonical(body)).hexdigest()


#: The check that travels in the bundle: the receiving computer may have no checkout and no Nostroma Control on its
#: PATH, so this one needs Python and nothing else. It covers the transfer (the manifest's digest and every file's
#: size and SHA-256). The engine package's own manifest is checked by Control at every start.
_PORTABLE_SOURCE = '''#!/usr/bin/env python3
"""Check this folder against nostroma-offline-bundle.json. Python 3.8 or newer, nothing else.

    python verify_bundle.py [the bundle folder]

It recomputes the manifest's digest and hashes every file it lists, so a file that was cut short, changed or left behind
by the copy is named. It does not replace the engine package's own check: Nostroma checks every file of the package
against engine-component.json when the engine starts.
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


def main(argv=None):
    root = Path(argv[0]) if argv else Path(__file__).resolve().parent
    try:
        manifest = json.loads((root / MANIFEST).read_text(encoding="utf-8-sig"))
    except (OSError, ValueError) as exc:
        print("error: %s cannot be read (%s)" % (root / MANIFEST, type(exc).__name__))
        return 1
    body = {key: value for key, value in manifest.items() if key != "digest"}
    digest = hashlib.sha256(json.dumps(body, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")).hexdigest()
    if manifest.get("digest") != digest:
        print("error: the bundle manifest itself changed (its digest is %s)" % digest[:12])
        return 1
    listed = {item["path"]: item for item in manifest.get("files") or []}
    here = set()
    for path in root.rglob("*"):
        if path.is_file() and not path.is_symlink():
            rel = path.relative_to(root).as_posix()
            if rel == MANIFEST or any(part.startswith(".") for part in rel.split("/")):
                continue
            here.add(rel)
    for rel in sorted(listed):
        path = root / rel
        if rel not in here:
            print("error: %s is missing" % rel)
            return 1
        size = path.stat().st_size
        if size != listed[rel].get("bytes"):
            print("error: %s is %d bytes, the manifest says %s" % (rel, size, listed[rel].get("bytes")))
            return 1
        if sha256(path) != listed[rel].get("sha256"):
            print("error: %s does not match its recorded SHA-256" % rel)
            return 1
    extra = sorted(here - set(listed))
    if extra:
        print("error: %s is in the folder and not in the manifest" % extra[0])
        return 1
    engine = manifest.get("engine") or {}
    model = manifest.get("model") or {}
    print("bundle verified: engine %s %s, model %s (%s files)"
          % (engine.get("component"), engine.get("version"), model.get("name"), model.get("files")))
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
'''


# ----------------------------------------------------------------------------------------------- files on disk

def _walk(root: Path) -> dict:
    """Every regular, non-hidden file under `root`, hashed: {relative POSIX path: {path, sha256, bytes}}. A symbolic link
    anywhere is refused: a bundle is regular files only, so nothing can point at a file the bundle does not hold."""
    found: dict[str, dict] = {}
    root = Path(root)
    for path in sorted(root.rglob("*")):
        rel = path.relative_to(root).as_posix()
        if path.is_symlink():
            raise BundleProblem(f"{rel} is a symbolic link; a bundle holds regular files only")
        if path.is_dir():
            continue
        if not path.is_file():
            raise BundleProblem(f"{rel} is not a regular file")
        if any(part.startswith(".") for part in rel.split("/")):
            continue                                       # .DS_Store, Thumbs.db's folder, an editor's leftover
        found[rel] = {"path": rel, "sha256": _sha256(path), "bytes": path.stat().st_size}
    return found


def _placed(source: Path, destination: Path, *, mode: str) -> None:
    """Copy (or hard-link) one file into the bundle, keeping its permission bits (the entrypoint's executable bit)."""
    destination.parent.mkdir(parents=True, exist_ok=True)
    if mode == "link":
        try:
            os.link(source, destination)
            return
        except OSError as exc:
            raise BundleProblem(f"{source} cannot be linked ({exc}); use --model-mode copy") from None
    shutil.copy2(source, destination)


# ----------------------------------------------------------------------------------------------- build

def _engine_package(folder: Path) -> ec.EngineComponent:
    """The engine package in `folder`, checked against its own manifest before it goes anywhere."""
    folder = Path(folder)
    if not folder.is_dir():
        raise BundleProblem(f"{folder} is not an engine package folder")
    try:
        component = ec.read_manifest_any(folder)
    except ec.ComponentProblem as exc:
        raise BundleProblem(f"{folder} is not an engine package: {exc}") from None
    try:
        ec.verify(component, full=True)
    except ec.ComponentProblem as exc:
        raise BundleProblem(f"the engine package in {folder} fails its own manifest: {exc}") from None
    return component


def _model_input(source: Path) -> tuple[str, list[Path]]:
    """(name, files) for --model: a folder of the model's files, or one .gguf file."""
    source = Path(source)
    if source.is_file():
        if source.suffix.lower() != ".gguf":
            raise BundleProblem(f"{source} is not a .gguf file")
        return source.stem, [source]
    if not source.is_dir():
        raise BundleProblem(f"{source} is not a folder or a .gguf file")
    files = [path for path in sorted(source.iterdir())
             if path.is_file() and not path.name.startswith(".")]
    if not files:
        raise BundleProblem(f"{source} holds no files")
    if not any(path.suffix.lower() == ".gguf" for path in files):
        raise BundleProblem(f"{source} holds no .gguf file")
    return source.name, files


def build(engine: Path, model: Path, out: Path, *, name: str | None = None, archive: str = "none",
          model_mode: str = "copy") -> dict:
    """Assemble one bundle and its manifest. Returns the manifest as written."""
    component = _engine_package(engine)
    out = Path(out)
    if out.exists() and any(out.iterdir()):
        raise BundleProblem(f"{out} is not empty; a bundle is written into a new folder")
    model_name, model_files = _model_input(model)
    model_name = name or model_name
    if "/" in model_name or "\\" in model_name or model_name in ("", ".", ".."):
        raise BundleProblem(f"{model_name!r} cannot be the model's folder name")

    out.mkdir(parents=True, exist_ok=True)
    package_name = Path(engine).name
    package_rel = f"engine/{package_name}"
    shutil.copytree(Path(engine), out / package_rel, symlinks=True)

    model_rel = f"model/{model_name}"
    for path in model_files:
        _placed(path, out / model_rel / path.name, mode=model_mode)

    archive_entry = None
    if archive != "none":
        import feed_tool                                  # the release's own archiver, so the file is the release asset
        entry = feed_tool.pack_engine(out / package_rel, out / "engine", fmt=archive)
        written = out / "engine" / entry["url"].rsplit("/", 1)[-1]
        (out / "engine" / (written.name + ".entry.json")).unlink(missing_ok=True)   # feed bookkeeping, not a bundle file
        archive_entry = {"path": written.relative_to(out).as_posix(), "sha256": _sha256(written), "bytes": written.stat().st_size}

    manifest_body = {
        "schema_version": SCHEMA_VERSION,
        "kind": KIND,
        "created": dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z"),
        "tool": "packaging/offline_bundle.py",
        "engine": {
            "component": component.id,
            "package": package_rel,
            "folder": package_name,
            "version": component.version,
            "platform": component.platform,
            "backend": component.backend,
            "variant": component.variant,
            "archs": list(component.archs),
            "min_driver": dict(component.min_driver),
            "build_id": component.build_id,
            "min_runtime": component.min_runtime,
            "signed": component.signature is not None,
            "manifest": {"path": f"{package_rel}/{ec.MANIFEST}",
                         "sha256": _sha256(out / package_rel / ec.MANIFEST),
                         "bytes": (out / package_rel / ec.MANIFEST).stat().st_size},
            "archive": archive_entry,
        },
        "model": {"name": model_name, "directory": model_rel, "files": len(model_files),
                  "bytes": sum(path.stat().st_size for path in model_files)},
    }
    (out / PORTABLE).write_text(_PORTABLE_SOURCE, encoding="utf-8", newline="\n")
    (out / README).write_text(_readme(out, manifest_body), encoding="utf-8", newline="\n")
    files = _walk(out)
    manifest_body["files"] = [files[rel] for rel in sorted(files)]
    manifest = dict(manifest_body, digest=_digest(manifest_body))
    (out / MANIFEST).write_text(json.dumps(manifest, indent=1) + "\n", encoding="utf-8", newline="\n")
    return manifest


def _readme(out: Path, manifest: dict) -> str:
    engine = manifest["engine"]
    model = manifest["model"]
    # `engine['package']` is read inside the step 2 text, so the folder name is the one the copy already has
    lines = [
        "Nostroma offline bundle",
        "",
        f"Engine {engine['version']} for {engine['platform']} / {engine['backend']}"
        + (f" ({engine['variant']})" if engine["variant"] else "") + ".",
        f"Model {model['name']}: {model['files']} file(s), {_size(model['bytes'])}.",
        "",
        "1. Check the folder on this computer (nothing is changed; python 3.8 or newer, nothing else):",
        "",
        f'     python "{out / PORTABLE}"',
        "",
        "   It must end with \"bundle verified\". If a file was cut short or changed on the way, it says which one.",
        "   With a Nostroma checkout, `python packaging/offline_bundle.py verify <folder>` checks the engine package's own",
        "   manifest too.",
        "",
        "2. Put the engine in place. Copy the package folder into the component folder:",
        "",
        "     Windows:   %LOCALAPPDATA%\\Nostroma\\components\\engine\\",
        "     Linux:     $XDG_DATA_HOME/nostroma/components/engine/, normally ~/.local/share/nostroma/components/engine/",
        f'     copy:      "{out / engine["package"]}"  ->  that folder',
        "",
        "   It lands as <components>/engine/<package>/, the folder Control reads. If a folder of that name is already",
        "   there, remove it first (an engine package folder is immutable: a new build is a new folder).",
        "   On a computer with a Nostroma checkout, `python packaging/offline_bundle.py install <folder>` copies the",
        "   package, checks the copy and refuses a different package of the same name.",
        "",
        "3. Point Nostroma at the model:",
        "",
        f"   In the app: Models -> \"Use a local GGUF…\" -> \"{out / model['directory']}\".",
        f'   In the Terminal: nostroma launch --model-path "{out / model["directory"]}"',
        f'   In Docker: -e MODEL_PATH=/models -v "{out / model["directory"]}":/models:ro',
        "",
        "A new engine is used at the next start of the app or the Terminal.",
        "",
        "The engine package's own manifest (engine/<package>/engine-component.json) lists every file and its SHA-256, and",
        "a start checks all of them. docs/OFFLINE.md in the Nostroma source explains what this bundle is and is not.",
        "",
    ]
    if engine.get("archive"):
        lines += [
            "The package is also in this bundle as an archive for the app's \"I already have the file…\" button. That path",
            "accepts only a package signed with the release key; the copy above does not need a signature.",
            "",
        ]
    return "\n".join(lines)


# ----------------------------------------------------------------------------------------------- verify

def verify(bundle: Path, *, say=print) -> dict:
    """Check a bundle against its manifest and the engine package against its own. Returns the manifest.
    Raises BundleProblem with the first thing that is wrong."""
    bundle = Path(bundle)
    path = bundle / MANIFEST
    try:
        manifest = json.loads(path.read_text(encoding="utf-8-sig"))
    except FileNotFoundError:
        raise BundleProblem(f"{path} is missing; this is not an offline bundle") from None
    except (OSError, ValueError) as exc:
        raise BundleProblem(f"{path} is not valid JSON ({type(exc).__name__})") from None
    if not isinstance(manifest, dict) or manifest.get("kind") != KIND or manifest.get("schema_version") != SCHEMA_VERSION:
        raise BundleProblem(f"{path} is not a bundle manifest of schema {SCHEMA_VERSION}")
    expected = manifest.get("digest")
    actual = _digest(manifest)
    if not isinstance(expected, str) or expected.lower() != actual:
        raise BundleProblem(f"the bundle manifest itself changed (digest is {actual[:12]}, it says "
                            f"{str(expected)[:12]}); copy the folder again from where it was made")
    listed = manifest.get("files")
    engine = manifest.get("engine")
    model = manifest.get("model")
    if not isinstance(listed, list) or not listed or not isinstance(engine, dict) or not isinstance(model, dict):
        raise BundleProblem(f"{path} has no files, engine or model")
    expected_files = {}
    for item in listed:
        if not isinstance(item, dict) or not isinstance(item.get("path"), str):
            raise BundleProblem(f"{path} lists an entry that is not a file record")
        rel = item["path"]
        try:
            rel = ec._plain_relative(rel)
        except ec.ComponentProblem as exc:
            raise BundleProblem(f"{path} lists a bad path: {exc}") from None
        if rel in expected_files:
            raise BundleProblem(f"{path} lists {rel} twice")
        expected_files[rel] = item
    on_disk = _walk(bundle)
    on_disk.pop(MANIFEST, None)
    missing = sorted(set(expected_files) - set(on_disk))
    if missing:
        raise BundleProblem(f"{missing[0]} is missing from the bundle; copy the folder again")
    extra = sorted(set(on_disk) - set(expected_files))
    if extra:
        raise BundleProblem(f"{extra[0]} is in the bundle and not in its manifest; copy the folder again")
    for rel in sorted(expected_files):
        item = expected_files[rel]
        size, digest = on_disk[rel]["bytes"], on_disk[rel]["sha256"]
        if size != item.get("bytes"):
            raise BundleProblem(f"{rel} is {size} bytes, the bundle manifest says {item.get('bytes')}")
        if digest != str(item.get("sha256", "")).lower():
            raise BundleProblem(f"{rel} does not match its recorded SHA-256; it was changed or cut short")

    package_rel = str(engine.get("package") or "")
    package_dir = bundle / package_rel
    if not package_rel.startswith("engine/") or not package_dir.is_dir():
        raise BundleProblem(f"the engine package is not in the bundle at {package_rel or '(no path)'}")
    component = _check_engine(package_dir, expected_files, package_rel)
    if component.id != engine.get("component") or component.version != engine.get("version"):
        raise BundleProblem(f"the engine package in the bundle is {component.id} {component.version}, "
                            f"the bundle manifest says {engine.get('component')} {engine.get('version')}")
    archive = engine.get("archive")
    if archive and not str(archive.get("path", "")).startswith("engine/"):
        raise BundleProblem("the engine archive is not in the bundle's engine/ folder")
    if not any(str(item["path"]).startswith(str(model.get("directory", "")) + "/") for item in listed):
        raise BundleProblem("the model files the manifest names are not in the bundle")
    say(f"bundle verified: engine {component.id} {component.version} ({component.platform}/{component.backend}), "
        f"model {model.get('name')} ({model.get('files')} files, {_size(sum(on_disk[rel]['bytes'] for rel in on_disk if rel.startswith(str(model.get('directory')) + '/')))})")
    return manifest


def _check_engine(package_dir: Path, files: dict, package_rel: str) -> ec.EngineComponent:
    """The engine package checked the way a start checks it: its manifest, every listed file's size and hash, nothing
    else inside, the entrypoint runnable."""
    try:
        component = ec.read_manifest_any(package_dir)
        ec.verify(component, full=False)                  # sizes, symlinks, inside the folder, the entrypoint's hash and bit
    except ec.ComponentProblem as exc:
        raise BundleProblem(f"the engine package failed its own manifest: {exc}") from None
    listed = {item[0]: (item[1], item[2]) for item in component.files}
    prefix = package_rel.rstrip("/") + "/"
    inside = {rel[len(prefix):]: item for rel, item in files.items() if rel.startswith(prefix)}
    inside.pop(ec.MANIFEST, None)
    for rel, (digest, size) in listed.items():
        item = inside.get(rel)
        if item is None:
            raise BundleProblem(f"the engine package's manifest lists {rel}, which is not in the bundle")
        if item["bytes"] != size or item["sha256"] != digest:
            raise BundleProblem(f"the engine package's file {rel} does not match its manifest (changed or cut short)")
    others = sorted(set(inside) - set(listed))
    if others:
        raise BundleProblem(f"the engine package holds {others[0]}, which its manifest does not list; "
                            f"package it again with packaging/package_engine.py")
    return component


# ----------------------------------------------------------------------------------------------- install

def install(bundle: Path, components: Path | None = None, *, say=print) -> dict:
    """Put the bundle's engine package into the component folder. The model is not moved. Returns a summary."""
    bundle = Path(bundle)
    manifest = verify(bundle, say=say)
    package_dir = bundle / manifest["engine"]["package"]
    component = ec.read_manifest_any(package_dir)
    components = Path(components) if components else ec.components_dir()
    if component.shape:
        from nostroma_control import shape_engine
        root = shape_engine.root(component.shape, components) / "engine"
    else:
        root = ec.engine_dir(components)
    destination = root / package_dir.name
    if destination.exists():
        try:
            same = ec.read_manifest_any(destination).raw == component.raw
        except ec.ComponentProblem:
            same = False
        if same:
            say(f"engine {component.version} is already installed in {destination}; nothing was copied")
            return {"changed": False, "root": str(destination), "component": component, "manifest": manifest}
        raise BundleProblem(f"{destination} already holds a different engine package of the same name; "
                            f"remove it (nostroma components remove) and run install again")
    root.mkdir(parents=True, exist_ok=True)
    staging = root / f".{destination.name}.partial"
    shutil.rmtree(staging, ignore_errors=True)
    try:
        shutil.copytree(package_dir, staging, symlinks=True)
        copied = ec.read_manifest_any(staging)
        ec.verify(copied, full=True)
        if copied.raw != component.raw:
            raise BundleProblem("the copy's manifest is not the bundle's")
        if destination.exists():
            raise BundleProblem(f"{destination} appeared while installing; nothing was changed")
        staging.rename(destination)
    except (ec.ComponentProblem, OSError, shutil.Error) as exc:
        shutil.rmtree(staging, ignore_errors=True)
        raise BundleProblem(f"the engine package could not be put in {root}: {exc}") from None
    installed = ec.read_manifest_any(destination)
    ec.verify(installed, full=True)                      # what the next start will do, once, now
    model = bundle / manifest["model"]["directory"]
    say(f"engine {installed.version} installed in {destination}")
    say(f"model stays in {model} ({_size(manifest['model']['bytes'])}): nothing was copied")
    say(f"in the app: Models -> \"Use a local GGUF…\" -> {model}")
    say(f'in the Terminal: nostroma launch --model-path "{model}"')
    return {"changed": True, "root": str(destination), "component": installed, "manifest": manifest}


# ----------------------------------------------------------------------------------------------- command line

def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="command", required=True)
    b = sub.add_parser("build", help="assemble a bundle from an engine package and a model")
    b.add_argument("--engine", type=Path, required=True, help="the engine package folder (one, for this PC's graphics card)")
    b.add_argument("--model", type=Path, required=True, help="the folder with the model's .gguf files, or one .gguf file")
    b.add_argument("--out", type=Path, required=True, help="the folder to write (new or empty)")
    b.add_argument("--name", help="the model's folder name in the bundle (default: the model folder's name)")
    b.add_argument("--archive", choices=["none", "tar.gz", "zip"], default="none",
                   help="also write the package as the release archive, for the app's \"I already have the file…\"")
    b.add_argument("--model-mode", choices=["copy", "link"], default="copy",
                   help="copy the model files into the bundle, or hard-link them (same disk, no second copy)")
    v = sub.add_parser("verify", help="check a bundle against its manifest")
    v.add_argument("bundle", type=Path)
    i = sub.add_parser("install", help="put the bundle's engine in the component folder")
    i.add_argument("bundle", type=Path)
    i.add_argument("--components", type=Path, help="the component folder (default: the per-user one, or NOSTROMA_COMPONENTS_DIR)")
    a = ap.parse_args(argv)

    try:
        if a.command == "build":
            manifest = build(a.engine, a.model, a.out, name=a.name, archive=a.archive, model_mode=a.model_mode)
            engine = manifest["engine"]
            print(f"bundle {a.out}")
            print(f"  engine {engine['component']} {engine['version']} ({engine['platform']}/{engine['backend']}"
                  + (f" {engine['variant']}" if engine["variant"] else "") + ")"
                  + (", signed" if engine["signed"] else ", unsigned"))
            print(f"  model  {manifest['model']['name']}: {manifest['model']['files']} files, {_size(manifest['model']['bytes'])}")
            print(f"  digest {manifest['digest']}")
            print(f"  check it where it is used: python packaging/offline_bundle.py verify \"{a.out}\"")
            return 0
        if a.command == "verify":
            verify(a.bundle)
            return 0
        summary = install(a.bundle, a.components)
        return 0 if summary else 1
    except BundleProblem as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
