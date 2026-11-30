#!/usr/bin/env python3
"""Stage the engine (or engines) that a variant installer carries, and name the installer it goes into.

A normal release installer carries no engine: one installer for every graphics card, and the engine comes from the feed
(the Download button) or from an offline bundle. A *variant* installer is one per card instead: the signed engine packages
for that card family are staged into apps/desktop/src-tauri/resources/engine-bundle/ before `tauri build`, so the app ships
with them under <install>/engine-bundle. On the first start apps/host/server/bundled-engine.mjs checks each copy against
its own manifest (every file's size and SHA-256), unpacks only the package that fits this PC and puts it in the components
folder, where Control and the "engine comes with the model" flow find it like any other installed engine. Settings > Engine
(nostroma_control/engine_library.py) then lists the installed engines and switches between them. Nothing is downloaded, and
a PC whose card does not fit any build is told so, with the right download named.

    python apps/desktop/scripts/stage-engine-bundle.py stage --engine <package folder> [--engine <package folder> ...]
    python apps/desktop/scripts/stage-engine-bundle.py check [--allow-unsigned]
    python apps/desktop/scripts/stage-engine-bundle.py clean
    python apps/desktop/scripts/stage-engine-bundle.py finish --artifact <built installer> [--out <folder>]

One installer can carry a set of packages, for PCs it cannot tell apart in advance: `cuda13` and `cuda12` (the driver decides
which one runs), or one package per make of card. The first start unpacks the ones that fit and skips the rest, so the set is
what the installer is for; the other packages are dead weight on a given PC but they are the point on an unknown one.
`--max-size` (default 8G, `0` for no cap) is the room the set may take inside the installer; `stage` and `check` refuse a set
over it. `stage` replaces whatever was staged before: the staged set is exactly what this installer carries.

`stage` refuses a package that does not verify, is not signed (unless --allow-unsigned, for a locally built engine) or was
built for another platform than the installer. It also refuses two packages the first start cannot tell apart (the same
platform, backend and driver floor): it would install the newest and ignore the other, so one of them is dead weight. `check`
repeats those checks on what is staged and prints the installer name, so a release build can run it right after staging and
again before uploading. `finish` copies the built installer to its per-variant name and writes <name>.engine.json with the
installer's digests and one entry per engine: that file is the row the release notes carry. The name's tag is the packages'
tags joined with `+` (`cuda12+cuda13`) unless `--tag` says otherwise.

App updates stay engine-less and one size for every card: they are built from src-tauri/tauri.update.conf.json, which maps
no engine-bundle. The variant installer is only ever the first install; the same engine later arrives by the normal update.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT))

from nostroma_control import engine_component as ec, signing  # noqa: E402
from nostroma_control.components import host_platform  # noqa: E402

RESOURCES = ROOT / "apps" / "desktop" / "src-tauri" / "resources" / "engine-bundle"
CARGO = ROOT / "apps" / "desktop" / "src-tauri" / "Cargo.toml"
KEEP = ".gitignore"                          # the one file of the empty folder version control carries
#: the room the staged set may take when --max-size is not given (a set for several cards is the case that needs one)
DEFAULT_MAX_SIZE = "8G"
#: the hosts installer names, by the platform the package was built for
INSTALLER_PLATFORM = {"windows-x86_64": "windows-x64", "linux-x86_64": "linux-x86_64", "linux-aarch64": "linux-aarch64"}

_SIZE = re.compile(r"^\s*(\d+(?:\.\d+)?)\s*([KMGT]?)i?B?\s*$", re.I)
_UNITS = {"": 1 << 20, "K": 1 << 10, "M": 1 << 20, "G": 1 << 30, "T": 1 << 40}   # a bare number is MiB


def app_version() -> str:
    """The product version, from the one place it lives (apps/desktop/src-tauri/Cargo.toml)."""
    found = re.search(r'^version\s*=\s*"([^"]+)"', CARGO.read_text(encoding="utf-8"), re.M)
    if not found:
        raise SystemExit(f"error: no version in {CARGO}")
    return found.group(1)


def noise(text: str) -> str:
    return os.linesep.join(text.splitlines())


def fail(message: str, code: int = 2):
    print(noise(f"error: {message}"), file=sys.stderr)
    raise SystemExit(code)


def parse_size(text: str) -> int:
    """A byte count from `6G`, `6000M`, `512K` or a bare number of MiB; 0 means no cap."""
    found = _SIZE.match(str(text))
    if not found:
        fail(f"{text!r} is not a size: give MiB, or K, M, G or T (for example 6G; 0 for no cap)")
    return int(float(found.group(1)) * _UNITS[found.group(2).upper()])


def human(size: int) -> str:
    if size >= (1 << 30):
        return f"{size / (1 << 30):.2f} GiB"
    if size >= (1 << 20):
        return f"{size / (1 << 20):.1f} MiB"
    return f"{size / (1 << 10):.1f} KiB"


def size_of(manifest) -> int:
    return sum(item[2] for item in manifest.files)


def package_for(folder: Path | str, *, require_signed: bool, platform: str | None = None, code: int = 2):
    """Read, verify and (when asked) require the signature of one package. Returns (manifest, signature state); exits with
    the plain reason when the folder is not a whole, signed engine package."""
    folder = Path(folder)
    if not folder.is_dir():
        fail(f"{folder} is not a folder", code)
    if not re.fullmatch(r"[\w.+-]+", folder.name):
        fail(f"the package folder name {folder.name!r} is not plain (letters, digits, . _ + -): the app refuses one it cannot copy", code)
    try:
        manifest = ec.read_manifest(folder)
    except ec.ComponentProblem as exc:
        fail(f"{folder} is not a Nostroma engine package: {exc}", code)
    try:
        ec.verify(manifest, full=True)
    except ec.ComponentProblem as exc:
        fail(f"{folder} does not match its {ec.MANIFEST}: {exc}", code)
    environ = {**os.environ, ec.ENV_REQUIRE_SIGNED: "1" if require_signed else "0"}
    try:
        state = ec.verify_signature(manifest, environ)
    except ec.ComponentProblem as exc:
        fail(f"{folder} is not usable for a release installer: {exc}\n"
             f"  sign it first: python packaging/feed_tool.py sign-package {folder} --key <feed key>\n"
             f"  a locally built engine for a test installer: --allow-unsigned", code)
    if platform and manifest.platform != platform:
        fail(f"{folder} was built for {manifest.platform}, the installer is for {platform}", code)
    return manifest, state


def tag_of(manifest) -> str:
    return manifest.variant or manifest.backend


def installer_tag(manifests, tag: str = "") -> str:
    """The tag in the installer's name: what --tag says, else the packages' own tags joined with + (cuda12+cuda13, hip)."""
    if tag:
        if not re.fullmatch(r"[\w.+-]+", tag):
            fail(f"the tag {tag!r} cannot go into an installer name")
        return tag
    joined = "+".join(sorted(tag_of(manifest) for manifest in manifests))
    if not re.fullmatch(r"[\w.+-]+", joined):
        fail(f"the build tags {joined!r} cannot go into an installer name: pass --tag")
    return joined


def installer_name(manifests, kind: str, version: str, tag: str = "") -> str:
    platform = INSTALLER_PLATFORM.get(manifests[0].platform, manifests[0].platform)
    label = installer_tag(manifests, tag)
    if kind == "nsis":
        return f"Nostroma-{version}-{platform}-{label}-setup.exe"
    if kind == "appimage":
        return f"Nostroma-{version}-{platform}-{label}.AppImage"
    fail(f"no installer name for {kind!r} (nsis, appimage)")


def staged(resources: Path) -> list[Path]:
    if not resources.is_dir():
        return []
    return sorted(entry for entry in resources.iterdir() if entry.is_dir() and not entry.name.startswith("."))


def same_engine(manifest) -> tuple:
    """What the first start uses to tell two packages apart (variantOf in bundled-engine.mjs): platform, backend and the
    NVIDIA driver floor. Two packages with the same key are one engine to it: it installs the newest and skips the other."""
    return (manifest.platform, manifest.backend, (manifest.min_driver or {}).get("nvidia", ""))


def refuse_repeats(items, code: int = 2):
    """No two staged packages may be the same engine to the first start, nor share a folder name."""
    by_engine: dict[tuple, Path] = {}
    by_name: dict[str, Path] = {}
    for folder, manifest, _state in items:
        if folder.name in by_name:
            fail(f"{by_name[folder.name]} and {folder} have the same folder name: the first start keeps one", code)
        by_name[folder.name] = folder
        key = same_engine(manifest)
        if key in by_engine:
            fail(f"{by_engine[key].name} and {folder.name} are the same engine to the first start "
                 f"({manifest.platform} {manifest.backend}, driver {key[2] or 'no floor'}): it installs the newest and "
                 f"the other is dead weight", code)
        by_engine[key] = folder


def enforce_size(items, cap: int, code: int = 2) -> int:
    """The room the staged set takes, refusing more than the cap. A cap of 0 is no cap. Returns the total."""
    total = sum(size_of(manifest) for _folder, manifest, _state in items)
    if cap and total > cap:
        fail(f"the staged engines take {human(total)}; the cap is {human(cap)} "
             f"(stage/check --max-size, 0 for no cap)", code)
    return total


def summary(folder: Path, manifest, state: str) -> str:
    files = len(manifest.files)
    archs = ", ".join(manifest.archs or ()) or "no archs listed"
    driver = "; ".join(f"{k} {v}" for k, v in (manifest.min_driver or {}).items()) or "no driver floor"
    return (f"{folder.name}: engine {manifest.version}, {manifest.platform} {manifest.backend}"
            f"{' ' + manifest.variant if manifest.variant else ''}, {archs}, {driver}, "
            f"{files} files {size_of(manifest) / (1 << 20):.1f} MiB, signature {state}")


def engine_receipt(folder: Path, manifest, state: str) -> dict:
    return {"folder": folder.name, "version": manifest.version, "backend": manifest.backend,
            "variant": manifest.variant or "", "platform": manifest.platform, "archs": list(manifest.archs or ()),
            "build_id": manifest.build_id or "", "bytes": size_of(manifest),
            "manifest_sha256": hashlib.sha256((folder / ec.MANIFEST).read_bytes()).hexdigest(),
            "signed": state == "verified"}


def stage(args) -> int:
    folders = [Path(item) for item in args.engine]
    items = []
    for folder in folders:
        manifest, state = package_for(folder, require_signed=not args.allow_unsigned, platform=args.platform)
        items.append((folder.resolve(), manifest, state))
    refuse_repeats(items)
    total = enforce_size(items, parse_size(args.max_size))
    resources = Path(args.resources)
    resources.mkdir(parents=True, exist_ok=True)
    copied: list[Path] = []
    try:
        for source, _manifest, _state in items:
            temp = resources / f".stage-{source.name}.tmp"
            shutil.rmtree(temp, ignore_errors=True)
            shutil.copytree(source, temp)
            check_copy = ec.read_manifest(temp)                  # the copy is what the installer carries: verify the copy
            ec.verify(check_copy, full=True)
            copied.append(temp)
        for old in staged(resources):
            shutil.rmtree(old)                                   # stage is the whole set: one installer, what is staged now
        for temp, (source, _manifest, _state) in zip(copied, items):
            os.replace(temp, resources / source.name)
    except (ec.ComponentProblem, OSError) as exc:
        for leftover in resources.glob(".stage-*"):
            shutil.rmtree(leftover, ignore_errors=True)
        fail(f"the staged copy does not verify: {exc}")
    for source, manifest, state in items:
        print(noise(summary(resources / source.name, manifest, state)))
    print(noise(f"{len(items)} engine{'s' if len(items) != 1 else ''} staged in {resources}, {human(total)} together"))
    version = args.app_version or app_version()
    manifests = [manifest for _folder, manifest, _state in items]
    print(noise(f"NSIS:     {installer_name(manifests, 'nsis', version, args.tag)}"))
    print(noise(f"AppImage: {installer_name(manifests, 'appimage', version, args.tag)}"))
    return 0


def check(args) -> int:
    resources = Path(args.resources)
    packages = staged(resources)
    if not packages:
        fail(f"nothing is staged in {resources}: the installer would carry no engine (run stage, or clean to build the normal one)", 1)
    items = []
    for folder in packages:
        manifest, state = package_for(folder, require_signed=not args.allow_unsigned, platform=args.platform, code=1)
        items.append((folder, manifest, state))
    refuse_repeats(items, code=1)
    total = enforce_size(items, parse_size(args.max_size), code=1)
    for folder, manifest, state in items:
        print(noise(summary(folder, manifest, state)))
    print(noise(f"{len(items)} engine{'s' if len(items) != 1 else ''} staged, {human(total)} together"))
    version = args.app_version or app_version()
    manifests = [manifest for _folder, manifest, _state in items]
    print(noise(f"NSIS:     {installer_name(manifests, 'nsis', version, args.tag)}"))
    print(noise(f"AppImage: {installer_name(manifests, 'appimage', version, args.tag)}"))
    return 0


def clean(args) -> int:
    resources = Path(args.resources)
    for old in staged(resources):
        shutil.rmtree(old)
    print(noise(f"engine bundle: {resources} holds no package; an installer built now carries no engine (the normal one)"))
    return 0


def finish(args) -> int:
    artifact = Path(args.artifact)
    if not artifact.is_file() or artifact.stat().st_size == 0:
        fail(f"no built installer at {artifact}")
    resources = Path(args.resources)
    packages = staged(resources)
    if not packages:
        fail("the installer was built without a staged engine (nothing is staged): run stage and build again", 1)
    items = []
    for folder in packages:
        manifest, state = package_for(folder, require_signed=not args.allow_unsigned, platform=args.platform)
        items.append((folder, manifest, state))
    refuse_repeats(items)
    manifests = [manifest for _folder, manifest, _state in items]
    kind = args.kind or ("appimage" if artifact.name.lower().endswith(".appimage") else "nsis")
    name = installer_name(manifests, kind, args.app_version or app_version(), args.tag)
    out = Path(args.out) if args.out else artifact.parent
    target = out / name
    if target.resolve() != artifact.resolve():
        if target.exists() and not args.force:
            fail(f"{target} exists; pass --force to replace it", 1)
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(artifact, target)
    data = target.read_bytes()
    engines = [engine_receipt(folder, manifest, state) for folder, manifest, state in items]
    receipt = {
        "schema_version": 2,
        "installer": {"name": name, "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()},
        "engines": engines,
        "engine": engines[0],              # schema 1 readers (one engine) read the same file
        "engines_bytes": sum(engine["bytes"] for engine in engines),
    }
    sidecar = target.with_name(target.name + ".engine.json")
    sidecar.write_text(json.dumps(receipt, indent=1) + "\n", encoding="utf-8")
    print(noise(f"installer: {target} ({len(data) / (1 << 20):.1f} MiB)"))
    print(noise(f"receipt:   {sidecar}"))
    for engine in engines:
        print(noise(f"engine:    {engine['version']} {engine['platform']} {engine['backend']}"
                    f"{' ' + engine['variant'] if engine['variant'] else ''} ({'signed' if engine['signed'] else 'unsigned'})"))
    return 0


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="Stage the engine a variant installer carries (see the module docstring).")
    parser.add_argument("--resources", default=str(RESOURCES), help="the engine-bundle folder tauri.conf.json maps")
    parser.add_argument("--platform", default=host_platform(), help="the platform the installer is for")
    parser.add_argument("--app-version", default="", help="the product version in the installer name (default: Cargo.toml)")
    sub = parser.add_subparsers(dest="command", required=True)

    one = sub.add_parser("stage", help="verify signed packages and copy them into the installer's resources")
    one.add_argument("--engine", required=True, action="append", metavar="FOLDER",
                     help="a package folder (engine-component.json inside); repeat it for a set, "
                          "e.g. --engine build/cuda13 --engine build/cuda12")
    one.add_argument("--max-size", default=DEFAULT_MAX_SIZE,
                     help=f"the room the staged engines may take together (default {DEFAULT_MAX_SIZE}; 0 for no cap)")
    one.add_argument("--tag", default="", help="the tag in the installer name (default: the packages' tags joined with +)")
    one.add_argument("--allow-unsigned", action="store_true", help="a locally built engine for a test installer")
    one.set_defaults(run=stage)

    verified = sub.add_parser("check", help="verify what is staged, and print the installer name")
    verified.add_argument("--max-size", default=DEFAULT_MAX_SIZE,
                          help=f"the same cap the staged set was staged with (default {DEFAULT_MAX_SIZE}; 0 for no cap)")
    verified.add_argument("--tag", default="", help="the tag in the installer name (default: the packages' tags joined with +)")
    verified.add_argument("--allow-unsigned", action="store_true")
    verified.set_defaults(run=check)

    cleared = sub.add_parser("clean", help="remove the staged engines (the normal, engine-less installer)")
    cleared.set_defaults(run=clean)

    done = sub.add_parser("finish", help="name the built installer after its engines and write its receipt")
    done.add_argument("--artifact", required=True, help="the installer tauri build wrote")
    done.add_argument("--out", default="", help="where the named copy goes (default: beside the artifact)")
    done.add_argument("--kind", default="", choices=["", "nsis", "appimage"], help="default: from the artifact's name")
    done.add_argument("--tag", default="", help="the tag in the installer name (default: the packages' tags joined with +)")
    done.add_argument("--allow-unsigned", action="store_true")
    done.add_argument("--force", action="store_true", help="replace a copy that is already there")
    done.set_defaults(run=finish)

    args = parser.parse_args(argv)
    return args.run(args)


if __name__ == "__main__":
    sys.exit(main())
