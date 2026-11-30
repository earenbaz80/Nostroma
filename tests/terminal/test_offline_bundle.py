"""The offline bundle (packaging/offline_bundle.py): one engine package and one model in a folder, checked before it is used.

What these tests pin:
  * `build` refuses an engine package that fails its own manifest, copies the package and the model, and writes a manifest
    with every file's SHA-256, size and one digest;
  * `verify` refuses a changed, missing or extra file, a rewritten manifest, and an engine file that no longer matches the
    package's own `engine-component.json` -- each with the file named;
  * `install` puts the package in the component folder Control reads (`<components>/engine/<package>`, or
    `<components>/shapes/<shape>/engine/<package>` for a shape engine), checks the copy, and is a no-op the second time;
    a different package of the same name is refused (packages are immutable);
  * the optional archive is the release asset name, with no feed bookkeeping left in the bundle.
"""
from __future__ import annotations

import contextlib
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "packaging"))

import offline_bundle  # noqa: E402
import package_engine  # noqa: E402
from nostroma_control import components, engine_component as ec, shape_engine  # noqa: E402

EXE = "nostroma.exe" if os.name == "nt" else "nostroma"
SHAPE = "q4_lite"


def stub_package(parent: Path, version: str = "0.1.62", *, shape: str = "", text: str = "stub engine", variant: str = "cuda13") -> Path:
    """An engine package folder as package_engine.py writes it: a stub entrypoint, one 'runtime library', the manifest."""
    src = parent / f"src-{version}-{text}-{shape or 'plain'}"
    src.mkdir(parents=True)
    (src / EXE).write_bytes(f"{text} {version} ".encode() + b"x" * 2048)
    (src / ("cudart64_13.dll" if os.name == "nt" else "libcudart.so.13")).write_bytes(b"a runtime library " * 50)
    out = parent / ("built-" + src.name)
    out.mkdir(parents=True, exist_ok=True)
    return package_engine.build(src, "cuda", version, components.host_platform(), out, entry=EXE, archs=("sm_86",),
                                min_driver={"nvidia": "580.65"}, build_id=f"offline-{version}-{shape or 'plain'}", variant=variant,
                                shape=shape or None)


def model_folder(parent: Path, name: str = "iq3-s") -> Path:
    folder = parent / name
    folder.mkdir(parents=True)
    (folder / "Qwen-flash-00001-of-00002.gguf").write_bytes(b"first shard " * 400)
    (folder / "Qwen-flash-00002-of-00002.gguf").write_bytes(b"second shard " * 400)
    (folder / "mmproj-F16.gguf").write_bytes(b"picture reader " * 100)
    return folder


def build(parent: Path, package: Path, model: Path, **kwargs) -> tuple[Path, dict]:
    out = parent / "bundle"
    manifest = offline_bundle.build(package, model, out, **kwargs)
    return out, manifest


class OfflineBundleTests(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory(prefix="nostroma-offline-")
        self.root = Path(self._tmp.name)
        self.package = stub_package(self.root)
        self.model = model_folder(self.root)
        self.bundle, self.manifest = build(self.root, self.package, self.model)
        self.quiet = lambda *args, **kwargs: None

    def tearDown(self):
        self._tmp.cleanup()

    # ------------------------------------------------------------------ build

    def test_manifest_lists_every_file_and_verifies(self):
        manifest = json.loads((self.bundle / offline_bundle.MANIFEST).read_text(encoding="utf-8"))
        self.assertEqual(manifest["kind"], offline_bundle.KIND)
        self.assertEqual(manifest["schema_version"], 1)
        self.assertEqual(manifest["engine"]["component"], ec.COMPONENT_ID)
        self.assertEqual(manifest["engine"]["version"], "0.1.62")
        self.assertEqual(manifest["model"]["files"], 3)
        on_disk = {path.relative_to(self.bundle).as_posix() for path in self.bundle.rglob("*") if path.is_file()}
        on_disk.discard(offline_bundle.MANIFEST)
        self.assertEqual(on_disk, {item["path"] for item in manifest["files"]})
        self.assertEqual(manifest["engine"]["manifest"]["path"], f"{manifest['engine']['package']}/{ec.MANIFEST}")
        self.assertTrue((self.bundle / "README.txt").is_file())
        self.assertEqual(offline_bundle.verify(self.bundle, say=self.quiet)["digest"], manifest["digest"])

    def test_build_refuses_a_package_that_fails_its_own_manifest(self):
        (self.package / ("cudart64_13.dll" if os.name == "nt" else "libcudart.so.13")).write_bytes(b"changed after packaging")
        with self.assertRaises(offline_bundle.BundleProblem) as caught:
            build(self.root / "other", self.package, self.model)
        self.assertIn("fails its own manifest", str(caught.exception))
        self.assertFalse((self.root / "other" / "bundle").exists())

    def test_build_refuses_an_empty_or_non_gguf_model_folder(self):
        empty = self.root / "empty-model"
        empty.mkdir()
        with self.assertRaises(offline_bundle.BundleProblem):
            build(self.root / "empty", self.package, empty)

    # ------------------------------------------------------------------ verify

    def test_a_changed_model_file_is_refused_by_name(self):
        target = self.bundle / "model" / "iq3-s" / "Qwen-flash-00002-of-00002.gguf"
        with target.open("ab") as stream:
            stream.write(b"x")
        with self.assertRaises(offline_bundle.BundleProblem) as caught:
            offline_bundle.verify(self.bundle, say=self.quiet)
        self.assertIn("Qwen-flash-00002-of-00002.gguf", str(caught.exception))

    def test_a_missing_file_is_refused(self):
        (self.bundle / "model" / "iq3-s" / "mmproj-F16.gguf").unlink()
        with self.assertRaises(offline_bundle.BundleProblem) as caught:
            offline_bundle.verify(self.bundle, say=self.quiet)
        self.assertIn("missing", str(caught.exception))

    def test_an_extra_file_is_refused(self):
        (self.bundle / "model" / "iq3-s" / "notes.txt").write_text("a file nobody listed", encoding="utf-8")
        with self.assertRaises(offline_bundle.BundleProblem) as caught:
            offline_bundle.verify(self.bundle, say=self.quiet)
        self.assertIn("not in its manifest", str(caught.exception))

    def test_a_rewritten_manifest_is_refused(self):
        path = self.bundle / offline_bundle.MANIFEST
        manifest = json.loads(path.read_text(encoding="utf-8"))
        manifest["model"]["name"] = "something-else"
        path.write_text(json.dumps(manifest, indent=1) + "\n", encoding="utf-8")
        with self.assertRaises(offline_bundle.BundleProblem) as caught:
            offline_bundle.verify(self.bundle, say=self.quiet)
        self.assertIn("digest", str(caught.exception))

    def test_a_changed_engine_file_is_refused(self):
        engine_file = self.bundle / self.manifest["engine"]["package"] / EXE
        engine_file.write_bytes(b"not the engine anymore")
        with self.assertRaises(offline_bundle.BundleProblem) as caught:
            offline_bundle.verify(self.bundle, say=self.quiet)
        self.assertIn(EXE, str(caught.exception))

    def test_an_engine_file_the_package_manifest_does_not_list_is_refused(self):
        extra = self.bundle / self.manifest["engine"]["package"] / "leftover.dll"
        extra.write_bytes(b"a file the engine manifest does not know")
        with self.assertRaises(offline_bundle.BundleProblem):
            offline_bundle.verify(self.bundle, say=self.quiet)

    # ------------------------------------------------------------------ install

    def test_install_places_the_package_where_control_reads_it(self):
        target = self.root / "components"
        summary = offline_bundle.install(self.bundle, target, say=self.quiet)
        self.assertTrue(summary["changed"])
        destination = ec.engine_dir(target) / self.package.name
        self.assertTrue(destination.is_dir())
        installed = ec.read_manifest(destination)
        ec.verify(installed, full=True)
        self.assertEqual(installed.version, "0.1.62")
        # the model is not copied
        self.assertTrue((self.bundle / "model" / "iq3-s" / "mmproj-F16.gguf").is_file())

    def test_install_twice_is_a_no_op(self):
        target = self.root / "components"
        offline_bundle.install(self.bundle, target, say=self.quiet)
        second = offline_bundle.install(self.bundle, target, say=self.quiet)
        self.assertFalse(second["changed"])

    def test_install_refuses_a_different_package_of_the_same_name(self):
        target = self.root / "components"
        offline_bundle.install(self.bundle, target, say=self.quiet)
        other_package = stub_package(self.root, text="another build")
        other_bundle, _ = build(self.root / "second", other_package, self.model)
        with self.assertRaises(offline_bundle.BundleProblem) as caught:
            offline_bundle.install(other_bundle, target, say=self.quiet)
        self.assertIn("different engine package", str(caught.exception))

    def test_a_shape_engine_goes_to_its_own_component(self):
        shape_package = stub_package(self.root, version="0.1.70", shape=SHAPE, text="shape engine")
        shape_bundle, manifest = build(self.root / "shape", shape_package, self.model)
        self.assertEqual(manifest["engine"]["component"], shape_engine.component_id(SHAPE))
        target = self.root / "components"
        offline_bundle.install(shape_bundle, target, say=self.quiet)
        destination = shape_engine.root(SHAPE, target) / "engine" / shape_package.name
        self.assertTrue(destination.is_dir())
        self.assertFalse(ec.engine_dir(target).exists() and any(ec.engine_dir(target).iterdir()))

    # ------------------------------------------------------------------ archive

    def test_the_optional_archive_is_the_release_asset(self):
        try:
            import feed_tool  # noqa: F401 - signing needs its wheel
        except Exception as exc:                             # noqa: BLE001
            self.skipTest(f"feed_tool cannot be imported here ({exc})")
        archive_bundle, manifest = build(self.root / "archived", self.package, self.model, archive="tar.gz")
        entry = manifest["engine"]["archive"]
        self.assertEqual(entry["path"], "engine/nostroma-engine-%s.tar.gz" % manifest["engine"]["folder"])
        self.assertTrue((archive_bundle / entry["path"]).is_file())
        self.assertFalse(list((archive_bundle / "engine").glob("*.entry.json")))
        offline_bundle.verify(archive_bundle, say=self.quiet)

    def test_the_bundle_carries_the_packaging_verifier_byte_for_byte(self):
        verifier = self.bundle / offline_bundle.PORTABLE
        self.assertTrue(verifier.is_file())
        self.assertEqual(verifier.read_bytes(), (ROOT / "packaging" / offline_bundle.PORTABLE).read_bytes())
        done = subprocess.run([sys.executable, str(verifier)], capture_output=True, text=True)
        self.assertEqual(done.returncode, 0, done.stderr or done.stdout)
        self.assertIn("bundle verified", done.stdout)
        (self.bundle / "model" / "iq3-s" / "mmproj-F16.gguf").write_bytes(b"cut short on the way")
        done = subprocess.run([sys.executable, str(verifier)], capture_output=True, text=True)
        self.assertNotEqual(done.returncode, 0)
        self.assertIn("mmproj-F16.gguf", done.stdout)

    def test_main_reports_a_problem_with_a_nonzero_status(self):
        (self.bundle / "model" / "iq3-s" / "mmproj-F16.gguf").unlink()
        with contextlib.redirect_stderr(io.StringIO()) as err, contextlib.redirect_stdout(io.StringIO()):
            status = offline_bundle.main(["verify", str(self.bundle)])
        self.assertEqual(status, 1)
        self.assertIn("mmproj-F16.gguf", err.getvalue())


if __name__ == "__main__":
    unittest.main()
