#!/usr/bin/env python3
"""Verify a signed nostroma-q4-lite package against the release feed key.

    python tools/verify_shape_package.py <folder or archive>

The argument may be:

* an extracted package folder holding ``engine-component.json``;
* a folder holding ``nostroma-q4-lite-*.tar.gz`` (for example the ``shapes``
  folder of the ``feed-assets`` artifact);
* the ``.tar.gz`` archive itself.

Checks, in order:

1. the expected key (``b8b0027a10da6fb6``) is in ``nostroma_control/update_keys.json``;
2. the manifest's Ed25519 signature verifies over its canonical payload;
3. the manifest is the ``nostroma-q4-lite`` component for shape ``q4_lite``;
4. every file's size and SHA-256 match the manifest;
5. when the archive's ``.entry.json`` sits beside it, the archive's SHA-256,
   the manifest's SHA-256 and the shape match the entry.

On success it prints the archive and manifest SHA-256 values and exits 0.  On
failure it prints one ``FAIL`` line per problem and exits 1.  It changes
nothing.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
import tarfile
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from nostroma_control import engine_component as ec, signing  # noqa: E402

EXPECTED_KEY_ID = "b8b0027a10da6fb6"
EXPECTED_COMPONENT = "nostroma-q4-lite"
EXPECTED_SHAPE = "q4_lite"
ARCHIVE_GLOB = "nostroma-q4-lite-*.tar.gz"


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def _find_archive(folder: Path) -> tuple[Path | None, str | None]:
    found = sorted(folder.glob(ARCHIVE_GLOB))
    if not found and (folder / "shapes").is_dir():
        found = sorted((folder / "shapes").glob(ARCHIVE_GLOB))
    if not found:
        found = sorted(folder.rglob(ARCHIVE_GLOB))
    if not found:
        return None, f"{folder} holds no {ARCHIVE_GLOB} archive and no engine-component.json"
    if len(found) > 1:
        names = ", ".join(path.name for path in found)
        return None, f"{folder} holds more than one {ARCHIVE_GLOB} archive ({names}); name one archive"
    return found[0], None


def _extract(archive: Path, target: Path) -> None:
    """Unpack a tar.gz into target, refusing links and paths that leave it."""
    with tarfile.open(archive, "r:gz") as tar:
        for member in tar.getmembers():
            name = member.name.lstrip("./")
            if not name:
                continue
            if member.issym() or member.islnk() or not (member.isfile() or member.isdir()):
                raise ValueError(f"{archive.name} holds a link or special file ({member.name})")
            destination = (target / name).resolve()
            if not destination.is_relative_to(target.resolve()):
                raise ValueError(f"{archive.name} holds a path outside the package ({member.name})")
            if member.isdir():
                destination.mkdir(parents=True, exist_ok=True)
                continue
            destination.parent.mkdir(parents=True, exist_ok=True)
            source = tar.extractfile(member)
            if source is None:
                raise ValueError(f"{archive.name} holds an unreadable file ({member.name})")
            with source, destination.open("wb") as out:
                for block in iter(lambda: source.read(1 << 20), b""):
                    out.write(block)


def verify(folder: Path, archive: Path | None, *, trusted: dict[str, bytes], expected_key_id: str) -> tuple[list[str], list[str]]:
    """Return (problems, notes) for an extracted package folder."""
    problems: list[str] = []
    notes: list[str] = []
    manifest_path = folder / ec.MANIFEST
    if not manifest_path.is_file():
        return [f"{folder} has no {ec.MANIFEST}"], notes
    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8-sig"))
    except (OSError, ValueError) as exc:
        return [f"{manifest_path} cannot be read: {exc}"], notes
    if not isinstance(manifest, dict):
        return [f"{manifest_path} is not a JSON object"], notes

    if expected_key_id not in trusted:
        problems.append(f"the trusted key file has no key {expected_key_id}; cannot check the signature")
    signature = manifest.get("signature")
    if not isinstance(signature, dict):
        problems.append("the package manifest is not signed (no signature member)")
    else:
        signed_by = signature.get("key_id")
        if signed_by != expected_key_id:
            problems.append(f"the package was signed by key {signed_by!r}, not the expected {expected_key_id}")
        elif expected_key_id in trusted:
            try:
                signing.verify_bytes(trusted, ec.signing_payload(manifest), signature)
                notes.append(f"signature OK: key {expected_key_id}")
            except signing.SignatureError as exc:
                problems.append(f"the signature does not verify: {exc}")

    try:
        component = ec.read_manifest_any(folder)
    except Exception as exc:  # noqa: BLE001 - any manifest problem is a clear failure
        problems.append(f"the manifest is not a valid engine component: {exc}")
        component = None
    if component is not None:
        if component.id != EXPECTED_COMPONENT:
            problems.append(f"the package is {component.id!r}, not {EXPECTED_COMPONENT!r}")
        if component.shape != EXPECTED_SHAPE:
            problems.append(f"the package shape is {component.shape!r}, not {EXPECTED_SHAPE!r}")
        if not problems:
            try:
                ec.verify(component, full=True)
                notes.append(f"files OK: {len(component.files)} file(s), every size and SHA-256 matches")
            except ec.IntegrityProblem as exc:
                problems.append(f"file check failed: {exc}")
            except Exception as exc:  # noqa: BLE001
                problems.append(f"file check failed: {type(exc).__name__}: {exc}")
        notes.append(
            f"component: id {component.id}, shape {component.shape}, version {component.version}, "
            f"platform {component.platform}, backend {component.backend}"
            + (f", variant {component.variant}" if component.variant else "")
        )

    manifest_sha = _sha256(manifest_path)
    notes.append(f"manifest sha256: {manifest_sha}")
    if archive is not None:
        archive_sha = _sha256(archive)
        notes.append(f"archive sha256: {archive_sha}")
        entry_path = archive.with_name(archive.name + ".entry.json")
        if entry_path.is_file():
            try:
                entry = json.loads(entry_path.read_text(encoding="utf-8-sig"))
            except (OSError, ValueError) as exc:
                problems.append(f"{entry_path.name} cannot be read: {exc}")
            else:
                if entry.get("sha256") != archive_sha:
                    problems.append(f"archive SHA-256 {archive_sha} does not match {entry_path.name} ({entry.get('sha256')})")
                if entry.get("manifest_sha256") != manifest_sha:
                    problems.append(f"manifest SHA-256 {manifest_sha} does not match {entry_path.name} ({entry.get('manifest_sha256')})")
                if entry.get("shape") != EXPECTED_SHAPE:
                    problems.append(f"{entry_path.name} names shape {entry.get('shape')!r}, not {EXPECTED_SHAPE!r}")
                if not problems:
                    notes.append(f"entry OK: {entry_path.name} matches the archive and manifest")
    return problems, notes


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("path", type=Path, help="package folder, folder holding the archive, or the .tar.gz archive")
    parser.add_argument("--pub", type=Path, default=None,
                        help="trusted key file (default: nostroma_control/update_keys.json)")
    parser.add_argument("--key-id", default=EXPECTED_KEY_ID,
                        help="the key that must have signed the package (default: %(default)s)")
    args = parser.parse_args(argv)

    source = args.path.expanduser()
    if not source.exists():
        print(f"FAIL {source} does not exist")
        return 1
    try:
        trusted = signing.load_trusted_keys(args.pub, environ={})
    except signing.SignatureError as exc:
        print(f"FAIL the trusted key file cannot be read: {exc}")
        return 1

    archive: Path | None = None
    temp: tempfile.TemporaryDirectory | None = None
    try:
        if source.is_file():
            archive = source
        elif (source / ec.MANIFEST).is_file():
            folder = source
        else:
            archive, problem = _find_archive(source)
            if problem:
                print(f"FAIL {problem}")
                return 1
        if archive is not None:
            if not archive.name.endswith((".tar.gz", ".tgz")):
                print(f"FAIL {archive} is not a .tar.gz archive")
                return 1
            temp = tempfile.TemporaryDirectory(prefix="nostroma-q4-lite-")
            folder = Path(temp.name)
            try:
                _extract(archive, folder)
            except (OSError, tarfile.TarError, ValueError) as exc:
                print(f"FAIL {archive.name} cannot be unpacked: {exc}")
                return 1
        problems, notes = verify(folder, archive, trusted=trusted, expected_key_id=args.key_id)
    finally:
        if temp is not None:
            temp.cleanup()

    for note in notes:
        print(note)
    for problem in problems:
        print(f"FAIL {problem}")
    if problems:
        print(f"package verification: {len(problems)} problem(s)")
        return 1
    print("package verification: ok")
    return 0


if __name__ == "__main__":
    sys.exit(main())
