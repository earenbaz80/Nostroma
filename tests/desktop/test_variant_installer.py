"""A variant installer carries the engine: apps/desktop/scripts/stage-engine-bundle.py puts one or more signed packages
where `tauri build` picks them up (apps/desktop/src-tauri/resources/engine-bundle), checks them again on the built tree,
names the installer per card (or per set of cards) and writes the receipt the release carries. Exercised through its
command line, on real packages made by packaging/package_engine.py, in a temporary resources folder."""

import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "packaging"))
SCRIPT = ROOT / "apps" / "desktop" / "scripts" / "stage-engine-bundle.py"
PLATFORM = "windows-x86_64"
EXE = "nostroma.exe"

import feed_tool  # noqa: E402
import package_engine  # noqa: E402
from nostroma_control import engine_component as ec, hipblaslt_tuning, signing  # noqa: E402


def app_version() -> str:
    return re.search(r'^version\s*=\s*"([^"]+)"', (ROOT / "apps" / "desktop" / "src-tauri" / "Cargo.toml").read_text(encoding="utf-8"), re.M).group(1)


def make_package(root: Path, *, variant="cuda13", version="0.1.62", platform=PLATFORM, key=None, backend="cuda") -> Path:
    src = root / f"src-{version}-{variant}-{platform}-{backend}"
    src.mkdir(parents=True)
    (src / EXE).write_bytes(b"engine binary " * 200)
    (src / "cudart64_13.dll").write_bytes(b"a runtime library " * 200)
    (src / "BUILD.json").write_text(json.dumps({"version": version}), encoding="utf-8")
    out = root / "packages"
    out.mkdir(exist_ok=True)
    if backend == "hip":
        archs, driver = ("gfx1200",), {}
    else:
        archs = ("sm_60", "sm_86") if variant == "cuda12" else ("sm_86",)   # the CUDA 12 build is the Pascal/Volta one
        driver = {"nvidia": "575.51" if variant == "cuda12" else "580.65"}
    with mock.patch.object(package_engine, "_bundle_missing_libraries", return_value=[]), \
            mock.patch.object(hipblaslt_tuning, "check_stage", return_value=[]):
        folder = package_engine.build(src, backend, version, platform, out, entry=EXE, archs=archs,
                                      min_driver=driver, build_id=f"{variant}-1", variant=variant)
    if key is not None:
        feed_tool.sign_package(folder, key)
    return folder


class Base(unittest.TestCase):
    def setUp(self):
        holder = tempfile.TemporaryDirectory()
        self.addCleanup(holder.cleanup)
        self.root = Path(holder.name)
        self.resources = self.root / "resources" / "engine-bundle"
        self.resources.mkdir(parents=True)
        (self.resources / ".gitignore").write_text("*\n!.gitignore\n", encoding="utf-8")

    def run_cli(self, *args, env=None) -> subprocess.CompletedProcess:
        clean = {k: v for k, v in os.environ.items()
                 if k not in ("NOSTROMA_REQUIRE_SIGNED_COMPONENTS", "NOSTROMA_UPDATE_TRUSTED_KEYS", "NOSTROMA_COMPONENTS_DIR")}
        clean.update(env or {})
        return subprocess.run([sys.executable, str(SCRIPT), "--resources", str(self.resources),
                               "--platform", PLATFORM, *args],
                              cwd=ROOT, capture_output=True, text=True, env=clean, timeout=120)

    def stage(self, package: Path, *extra, env=None):
        return self.run_cli("stage", "--engine", str(package), *extra, env=env)

    def staged_names(self):
        return sorted(p.name for p in self.resources.iterdir() if p.is_dir())


class Staging(Base):
    def test_one_verified_package_is_staged_and_the_installer_names_say_which_build_it_carries(self):
        package = make_package(self.root)
        done = self.stage(package, "--allow-unsigned")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(self.staged_names(), [package.name])
        self.assertIn(f"Nostroma-{app_version()}-windows-x64-cuda13-setup.exe", done.stdout)
        self.assertIn(f"Nostroma-{app_version()}-windows-x64-cuda13.AppImage", done.stdout)
        self.assertIn("signature unsigned", done.stdout)
        checked = self.run_cli("check", "--allow-unsigned")
        self.assertEqual(checked.returncode, 0, checked.stderr)

    def test_an_unsigned_package_is_refused_when_the_installer_is_for_a_release(self):
        package = make_package(self.root)
        refused = self.stage(package)
        self.assertNotEqual(refused.returncode, 0)
        self.assertIn("not usable for a release installer", refused.stderr)
        self.assertIn("sign it first", refused.stderr)
        self.assertEqual(self.staged_names(), [])

    def test_a_signed_package_is_accepted_with_the_key_the_build_trusts(self):
        key = signing.generate_key()
        package = make_package(self.root, key=key)
        trust = self.root / "trust.json"
        trust.write_text(json.dumps({"keys": [signing.public_part(key)]}), encoding="utf-8")
        done = self.stage(package, env={"NOSTROMA_UPDATE_TRUSTED_KEYS": str(trust)})
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn("signature verified", done.stdout)
        self.assertEqual(self.run_cli("check", env={"NOSTROMA_UPDATE_TRUSTED_KEYS": str(trust)}).returncode, 0)

    def test_a_package_for_another_platform_is_refused(self):
        package = make_package(self.root, platform="linux-x86_64")
        refused = self.stage(package, "--allow-unsigned")
        self.assertNotEqual(refused.returncode, 0)
        self.assertIn("was built for linux-x86_64", refused.stderr)
        self.assertEqual(self.staged_names(), [])

    def test_a_folder_that_is_not_the_engine_is_refused(self):
        package = make_package(self.root)
        manifest = json.loads((package / ec.MANIFEST).read_text(encoding="utf-8"))
        manifest["id"] = "nostroma-q4-lite"                     # a model shape's engine: the app's start ignores it
        (package / ec.MANIFEST).write_text(json.dumps(manifest), encoding="utf-8")
        refused = self.stage(package, "--allow-unsigned")
        self.assertNotEqual(refused.returncode, 0)
        self.assertIn("is not a Nostroma engine package", refused.stderr)

    def test_staging_another_build_replaces_the_first_and_clean_leaves_only_the_empty_folder(self):
        first = make_package(self.root, variant="cuda13", version="0.1.62")
        second = make_package(self.root, variant="cuda12", version="0.1.62")
        self.assertEqual(self.stage(first, "--allow-unsigned").returncode, 0)
        replaced = self.stage(second, "--allow-unsigned")
        self.assertEqual(replaced.returncode, 0, replaced.stderr)
        self.assertEqual(self.staged_names(), [second.name])
        cleaned = self.run_cli("clean")
        self.assertEqual(cleaned.returncode, 0, cleaned.stderr)
        self.assertEqual(self.staged_names(), [])
        self.assertTrue((self.resources / ".gitignore").is_file())
        self.assertNotEqual(self.run_cli("check", "--allow-unsigned").returncode, 0, "nothing staged: the installer carries no engine")


class Checks(Base):
    def test_a_changed_file_fails_the_check_after_staging(self):
        package = make_package(self.root)
        self.assertEqual(self.stage(package, "--allow-unsigned").returncode, 0)
        staged = self.resources / package.name
        (staged / EXE).write_bytes(b"tampered " * (staged / EXE).stat().st_size)
        failed = self.run_cli("check", "--allow-unsigned")
        self.assertNotEqual(failed.returncode, 0)
        self.assertIn("does not match its engine-component.json", failed.stderr)

    def test_finish_names_the_built_installer_and_writes_the_receipt(self):
        package = make_package(self.root)
        self.assertEqual(self.stage(package, "--allow-unsigned").returncode, 0)
        built = self.root / "built"
        built.mkdir()
        artifact = built / f"Nostroma_{app_version()}_x64-setup.exe"
        artifact.write_bytes(b"an installer " * 5000)
        done = self.run_cli("finish", "--artifact", str(artifact), "--allow-unsigned")
        self.assertEqual(done.returncode, 0, done.stderr)
        named = built / f"Nostroma-{app_version()}-windows-x64-cuda13-setup.exe"
        self.assertTrue(named.is_file())
        self.assertEqual(named.read_bytes(), artifact.read_bytes())
        receipt = json.loads((built / (named.name + ".engine.json")).read_text(encoding="utf-8"))
        self.assertEqual(receipt["installer"]["sha256"], hashlib.sha256(named.read_bytes()).hexdigest())
        self.assertEqual(receipt["installer"]["bytes"], named.stat().st_size)
        self.assertEqual((receipt["engine"]["version"], receipt["engine"]["variant"], receipt["engine"]["platform"]),
                         ("0.1.62", "cuda13", PLATFORM))
        self.assertEqual(receipt["engine"]["manifest_sha256"],
                         hashlib.sha256((self.resources / package.name / ec.MANIFEST).read_bytes()).hexdigest())
        self.assertFalse(receipt["engine"]["signed"], "an unsigned engine is said so in the receipt")

    def test_finish_refuses_a_missing_installer(self):
        self.assertEqual(self.stage(make_package(self.root), "--allow-unsigned").returncode, 0)
        missing = self.run_cli("finish", "--artifact", str(self.root / "nope.exe"), "--allow-unsigned")
        self.assertNotEqual(missing.returncode, 0)
        self.assertIn("no built installer", missing.stderr)


class Sets(Base):
    """One installer, several engines: the first start unpacks the ones that fit this PC and Settings > Engine switches
    between the installed ones (apps/host/server/bundled-engine.mjs, nostroma_control/engine_library.py)."""

    def test_two_cuda_builds_stage_together_and_the_name_lists_both(self):
        new = make_package(self.root, variant="cuda13")
        old = make_package(self.root, variant="cuda12")
        done = self.run_cli("stage", "--engine", str(new), "--engine", str(old), "--allow-unsigned")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(self.staged_names(), sorted([new.name, old.name]))
        self.assertIn("2 engines staged", done.stdout)
        self.assertIn(f"Nostroma-{app_version()}-windows-x64-cuda12+cuda13-setup.exe", done.stdout)
        checked = self.run_cli("check", "--allow-unsigned")
        self.assertEqual(checked.returncode, 0, checked.stderr)
        self.assertIn(f"Nostroma-{app_version()}-windows-x64-cuda12+cuda13.AppImage", checked.stdout)

    def test_a_set_for_two_makes_of_card_is_allowed(self):
        nvidia = make_package(self.root, variant="cuda13")
        amd = make_package(self.root, variant="", backend="hip")
        done = self.run_cli("stage", "--engine", str(nvidia), "--engine", str(amd), "--allow-unsigned")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(self.staged_names(), sorted([nvidia.name, amd.name]))
        self.assertIn(f"Nostroma-{app_version()}-windows-x64-cuda13+hip-setup.exe", done.stdout)
        self.assertIn("gfx1200", done.stdout, "each package is listed with its own archs")

    def test_two_packages_the_first_start_cannot_tell_apart_are_refused(self):
        first = make_package(self.root, variant="cuda13", version="0.1.60")
        second = make_package(self.root, variant="cuda13", version="0.1.62")
        refused = self.run_cli("stage", "--engine", str(first), "--engine", str(second), "--allow-unsigned")
        self.assertNotEqual(refused.returncode, 0)
        self.assertIn("are the same engine to the first start", refused.stderr)
        self.assertIn("dead weight", refused.stderr)
        self.assertEqual(self.staged_names(), [])

    def test_a_set_over_the_size_cap_is_refused_and_nothing_is_staged(self):
        first = make_package(self.root, variant="cuda13")
        second = make_package(self.root, variant="cuda12")
        refused = self.run_cli("stage", "--engine", str(first), "--engine", str(second),
                               "--allow-unsigned", "--max-size", "1K")
        self.assertNotEqual(refused.returncode, 0)
        self.assertIn("the cap is 1.0 KiB", refused.stderr)
        self.assertEqual(self.staged_names(), [])
        raised = self.run_cli("stage", "--engine", str(first), "--engine", str(second),
                              "--allow-unsigned", "--max-size", "4M")
        self.assertEqual(raised.returncode, 0, raised.stderr)
        self.assertEqual(self.staged_names(), sorted([first.name, second.name]))
        self.assertNotEqual(self.run_cli("check", "--max-size", "1K").returncode, 0,
                            "check holds the same cap, so a release build cannot slip past it")

    def test_staging_a_set_replaces_the_whole_previous_set(self):
        first = make_package(self.root, variant="cuda13")
        second = make_package(self.root, variant="cuda12")
        amd = make_package(self.root, variant="", backend="hip")
        self.assertEqual(self.run_cli("stage", "--engine", str(first), "--allow-unsigned").returncode, 0)
        pair = self.run_cli("stage", "--engine", str(first), "--engine", str(second), "--allow-unsigned")
        self.assertEqual(pair.returncode, 0, pair.stderr)
        self.assertEqual(self.staged_names(), sorted([first.name, second.name]))
        alone = self.run_cli("stage", "--engine", str(amd), "--allow-unsigned")
        self.assertEqual(alone.returncode, 0, alone.stderr)
        self.assertEqual(self.staged_names(), [amd.name])

    def test_check_names_the_package_that_no_longer_verifies(self):
        first = make_package(self.root, variant="cuda13")
        second = make_package(self.root, variant="cuda12")
        self.assertEqual(self.run_cli("stage", "--engine", str(first), "--engine", str(second), "--allow-unsigned").returncode, 0)
        damaged = self.resources / second.name
        (damaged / EXE).write_bytes(b"tampered " * (damaged / EXE).stat().st_size)
        failed = self.run_cli("check", "--allow-unsigned")
        self.assertNotEqual(failed.returncode, 0)
        self.assertIn(second.name, failed.stderr)
        self.assertIn("does not match its engine-component.json", failed.stderr)

    def test_finish_writes_every_engine_and_keeps_the_first_where_schema_1_readers_look(self):
        first = make_package(self.root, variant="cuda13")
        second = make_package(self.root, variant="cuda12")
        self.assertEqual(self.run_cli("stage", "--engine", str(first), "--engine", str(second), "--allow-unsigned").returncode, 0)
        built = self.root / "built"
        built.mkdir()
        artifact = built / f"Nostroma_{app_version()}_x64-setup.exe"
        artifact.write_bytes(b"an installer " * 5000)
        done = self.run_cli("finish", "--artifact", str(artifact), "--allow-unsigned")
        self.assertEqual(done.returncode, 0, done.stderr)
        named = built / f"Nostroma-{app_version()}-windows-x64-cuda12+cuda13-setup.exe"
        self.assertTrue(named.is_file())
        receipt = json.loads((built / (named.name + ".engine.json")).read_text(encoding="utf-8"))
        self.assertEqual(receipt["schema_version"], 2)
        self.assertEqual([engine["folder"] for engine in receipt["engines"]], sorted([first.name, second.name]))
        self.assertEqual([engine["variant"] for engine in receipt["engines"]], ["cuda12", "cuda13"])
        self.assertEqual(receipt["engine"], receipt["engines"][0], "a schema 1 reader still finds one engine")
        self.assertEqual(receipt["engines_bytes"], sum(engine["bytes"] for engine in receipt["engines"]))
        self.assertEqual(receipt["engine"]["manifest_sha256"],
                         hashlib.sha256((self.resources / receipt["engine"]["folder"] / ec.MANIFEST).read_bytes()).hexdigest())


if __name__ == "__main__":
    unittest.main()
