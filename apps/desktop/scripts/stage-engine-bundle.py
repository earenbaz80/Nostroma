#!/usr/bin/env python3
"""Stage the engine that a variant installer carries, and name the installer it goes into.

A normal release installer carries no engine: one installer for every graphics card, and the engine comes from the feed
(the Download button) or from an offline bundle. A *variant* installer is one per card instead: the signed engine package
for exactly that build is staged into apps/desktop/src-tauri/resources/engine-bundle/ before `tauri build`, so the app ships
with it under <install>/engine-bundle. On the first start apps/host/server/bundled-engine.mjs checks that copy against its
own manifest (every file's size and SHA-256) and puts it in the components folder, where Control and the "engine comes with
the model" flow find it like any other installed engine. Nothing is downloaded, and a PC whose card does not fit the build
is told so, with the right download named.

    python apps/desktop/scripts/stage-engine-bundle.py stage --engine <package folder> [--platform windows-x86_64]
    python apps/desktop/scripts/stage-engine-bundle.py check [--allow-unsigned]
    python apps/desktop/scripts/stage-engine-bundle.py clean
    python apps/desktop/scripts/stage-engine-bundle.py finish --artifact <built installer> [--out <folder>]

`stage` refuses a package that does not verify, is not signed (unless --allow-unsigned, for a locally built engine) or was
built for another platform than the installer. `check` repeats those checks on what is staged and prints the installer
name, so a release build can run it right after staging and again before uploading. `finish` copies the built installer to
its per-variant name and writes <name>.engine.json with both digests: that file is the row the release notes carry.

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
#: the hosts installer names, by the platform the package was built for
INSTALLER_PLATFORM = {"windows-x86_64": "windows-x64", "linux-x86_64": "linux-x86_64", "linux-aarch64": "linux-aarch64"}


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


def installer_name(manifest, kind: str, version: str) -> str:
    tag = manifest.variant or manifest.backend
    if not re.fullmatch(r"[\w.+-]+", str(tag)):
        fail(f"the build tag {tag!r} cannot go into an installer name")
    platform = INSTALLER_PLATFORM.get(manifest.platform, manifest.platform)
    if kind == "nsis":
        return f"Nostroma-{version}-{platform}-{tag}-setup.exe"
    if kind == "appimage":
        return f"Nostroma-{version}-{platform}-{tag}.AppImage"
    fail(f"no installer name for {kind!r} (nsis, appimage)")


def staged(resources: Path) -> list[Path]:
    if not resources.is_dir():
        return []
    return sorted(entry for entry in resources.iterdir() if entry.is_dir() and not entry.name.startswith("."))


def summary(folder: Path, manifest, state: str) -> str:
    files = len(manifest.files)
    size = sum(item[2] for item in manifest.files)
    archs = ", ".join(manifest.archs or ()) or "no archs listed"
    driver = "; ".join(f"{k} {v}" for k, v in (manifest.min_driver or {}).items()) or "no driver floor"
    return (f"{folder.name}: engine {manifest.version}, {manifest.platform} {manifest.backend}"
            f"{' ' + manifest.variant if manifest.variant else ''}, {archs}, {driver}, "
            f"{files} files {size / (1 << 20):.1f} MiB, signature {state}")


def stage(args) -> int:
    manifest, state = package_for(args.engine, require_signed=not args.allow_unsigned, platform=args.platform)
    source = Path(args.engine).resolve()
    resources = Path(args.resources)
    resources.mkdir(parents=True, exist_ok=True)
    for old in staged(resources):
        shutil.rmtree(old)                                       # one installer carries exactly one engine
    target = resources / source.name
    temp = resources / f".stage-{source.name}.tmp"
    shutil.rmtree(temp, ignore_errors=True)
    try:
        shutil.copytree(source, temp)
        copied = ec.read_manifest(temp)                          # the copy is what the installer will carry: verify the copy
        ec.verify(copied, full=True)
        os.replace(temp, target)
    except (ec.ComponentProblem, OSError) as exc:
        shutil.rmtree(temp, ignore_errors=True)
        fail(f"the staged copy does not verify: {exc}")
    print(noise(summary(target, manifest, state)))
    print(noise(f"staged in {target}"))
    version = args.app_version or app_version()
    print(noise(f"NSIS:     {installer_name(manifest, 'nsis', version)}"))
    print(noise(f"AppImage: {installer_name(manifest, 'appimage', version)}"))
    return 0


def check(args) -> int:
    resources = Path(args.resources)
    packages = staged(resources)
    if not packages:
        fail(f"nothing is staged in {resources}: the installer would carry no engine (run stage, or clean to build the normal one)", 1)
    if len(packages) > 1:
        fail(f"{len(packages)} packages are staged ({', '.join(p.name for p in packages)}): an installer carries exactly one", 1)
    manifest, state = package_for(packages[0], require_signed=not args.allow_unsigned, platform=args.platform, code=1)
    version = args.app_version or app_version()
    print(noise(summary(packages[0], manifest, state)))
    print(noise(f"NSIS:     {installer_name(manifest, 'nsis', version)}"))
    print(noise(f"AppImage: {installer_name(manifest, 'appimage', version)}"))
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
    if len(packages) != 1:
        fail(f"the installer was built without exactly one staged engine ({len(packages)} staged): run stage and build again", 1)
    manifest, state = package_for(packages[0], require_signed=not args.allow_unsigned, platform=args.platform)
    kind = args.kind or ("appimage" if artifact.name.lower().endswith(".appimage") else "nsis")
    name = installer_name(manifest, kind, args.app_version or app_version())
    out = Path(args.out) if args.out else artifact.parent
    target = out / name
    if target.resolve() != artifact.resolve():
        if target.exists() and not args.force:
            fail(f"{target} exists; pass --force to replace it", 1)
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(artifact, target)
    data = target.read_bytes()
    receipt = {
        "schema_version": 1,
        "installer": {"name": name, "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()},
        "engine": {"version": manifest.version, "backend": manifest.backend, "variant": manifest.variant or "",
                   "platform": manifest.platform, "archs": list(manifest.archs or ()), "build_id": manifest.build_id or "",
                   "manifest_sha256": hashlib.sha256((packages[0] / ec.MANIFEST).read_bytes()).hexdigest(),
                   "signed": state == "verified"},
    }
    sidecar = target.with_name(target.name + ".engine.json")
    sidecar.write_text(json.dumps(receipt, indent=1) + "\n", encoding="utf-8")
    print(noise(f"installer: {target} ({len(data) / (1 << 20):.1f} MiB)"))
    print(noise(f"receipt:   {sidecar}"))
    print(noise(f"engine:    {manifest.version} {manifest.platform} {manifest.backend}"
                f"{' ' + manifest.variant if manifest.variant else ''} ({state})"))
    return 0


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="Stage the engine a variant installer carries (see the module docstring).")
    parser.add_argument("--resources", default=str(RESOURCES), help="the engine-bundle folder tauri.conf.json maps")
    parser.add_argument("--platform", default=host_platform(), help="the platform the installer is for")
    parser.add_argument("--app-version", default="", help="the product version in the installer name (default: Cargo.toml)")
    sub = parser.add_subparsers(dest="command", required=True)

    one = sub.add_parser("stage", help="verify a signed package and copy it into the installer's resources")
    one.add_argument("--engine", required=True, help="the package folder (engine-component.json inside)")
    one.add_argument("--allow-unsigned", action="store_true", help="a locally built engine for a test installer")
    one.set_defaults(run=stage)

    verified = sub.add_parser("check", help="verify what is staged, and print the installer name")
    verified.add_argument("--allow-unsigned", action="store_true")
    verified.set_defaults(run=check)

    cleared = sub.add_parser("clean", help="remove the staged engine (the normal, engine-less installer)")
    cleared.set_defaults(run=clean)

    done = sub.add_parser("finish", help="name the built installer after its engine and write its receipt")
    done.add_argument("--artifact", required=True, help="the installer tauri build wrote")
    done.add_argument("--out", default="", help="where the named copy goes (default: beside the artifact)")
    done.add_argument("--kind", default="", choices=["", "nsis", "appimage"], help="default: from the artifact's name")
    done.add_argument("--allow-unsigned", action="store_true")
    done.add_argument("--force", action="store_true", help="replace a copy that is already there")
    done.set_defaults(run=finish)

    args = parser.parse_args(argv)
    return args.run(args)


if __name__ == "__main__":
    sys.exit(main())
