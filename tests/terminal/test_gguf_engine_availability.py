"""Phase 1.6: platform and engine availability for the optional GGUF engine."""

from __future__ import annotations

import json
import os
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

from nostroma_control import gguf_engine


class FakeFeed:
    def __init__(self, packages):
        self.generic_engines = tuple(packages)


class AvailabilityTests(unittest.TestCase):
    def test_windows_opens_with_feed_cuda_or_cpu_packages(self):
        cuda = gguf_engine.availability(
            platform="windows-x86_64",
            feed=FakeFeed([{"id": "nostroma-gguf", "platform": "windows-x86_64", "backend": "cuda",
                            "version": "1.0.0"}]))
        self.assertTrue(cuda["available"])
        self.assertTrue(cuda["downloadable"])
        self.assertEqual(cuda["code"], "ready")
        self.assertIsNone(cuda["notice"])
        self.assertEqual(cuda["backends"], ["cuda"])
        self.assertTrue(cuda["feed_checked"])
        self.assertEqual([p["source"] for p in cuda["packages"]], ["feed"])
        cpu = gguf_engine.availability(
            platform="windows-x86_64",
            feed=FakeFeed([SimpleNamespace(platform="windows-x86_64", backend="cpu", version="1.1.0")]))
        self.assertTrue(cpu["available"])
        self.assertEqual(cpu["backends"], ["cpu"])
        asked = gguf_engine.availability(
            platform="windows-x86_64", backend="cpu",
            feed=FakeFeed([{"platform": "windows-x86_64", "backend": "cuda", "version": "1.0.0"},
                           {"platform": "windows-x86_64", "backend": "cpu", "version": "1.0.0"}]))
        self.assertTrue(asked["available"])
        self.assertEqual(asked["backends"], ["cpu"])
        other = gguf_engine.availability(
            platform="windows-x86_64",
            feed={"generic_engines": {"packages": [
                {"platform": "windows-x86_64", "backend": "cuda", "version": "1.0.0"}]}})
        self.assertTrue(other["available"])

    @staticmethod
    def _write_package(folder: Path, *, package_id: str, platform: str, backend: str, version: str) -> None:
        import hashlib
        folder.mkdir(parents=True, exist_ok=True)
        exe = folder / "llama-server.exe"
        exe.write_bytes(b"generic engine stub")
        if os.name != "nt":
            exe.chmod(0o755)
        manifest = {
            "schema_version": 2, "id": package_id, "name": package_id, "version": version,
            "platform": platform, "backend": backend, "archs": [] if backend == "cpu" else ["sm_86"],
            "min_driver": {}, "build_id": f"stub-{version}", "entrypoint": exe.name,
            "files": [{"path": exe.name, "sha256": hashlib.sha256(exe.read_bytes()).hexdigest(),
                       "bytes": exe.stat().st_size}], "signature": None,
        }
        (folder / "engine-component.json").write_text(json.dumps(manifest), encoding="utf-8")

    def test_windows_installed_package_opens_even_offline(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp) / "gguf" / "engine"
            good = root / "1.0.0-windows-x86_64-cpu"
            self._write_package(good, package_id="nostroma-gguf", platform="windows-x86_64", backend="cpu", version="1.0.0")
            other = root / "1.0.0-linux-x86_64-cuda"
            self._write_package(other, package_id="nostroma-engine", platform="linux-x86_64", backend="cuda", version="1.0.0")
            bad = root / "broken"
            bad.mkdir()
            (bad / "engine-component.json").write_text("{not json", encoding="utf-8")
            result = gguf_engine.availability(platform="windows-x86_64", components_root=root, offline=True)
            self.assertTrue(result["available"])
            self.assertTrue(result["downloadable"])
            self.assertEqual(result["backends"], ["cpu"])
            self.assertFalse(result["feed_checked"])
            self.assertFalse(result["online"])
            self.assertEqual(len(result["installed"]), 1)
            self.assertEqual(result["installed"][0]["version"], "1.0.0")
            self.assertEqual(result["installed"][0]["source"], "installed")

    def test_windows_uses_configured_components_dir_and_installed_injection(self):
        with tempfile.TemporaryDirectory() as temp:
            base = Path(temp)
            root = base / "gguf" / "engine" / "2.0.0-windows-x86_64-cuda"
            self._write_package(root, package_id="nostroma-gguf", platform="windows-x86_64", backend="cuda", version="2.0.0")
            with mock.patch.dict("os.environ", {"NOSTROMA_COMPONENTS_DIR": str(base)}):
                from_env = gguf_engine.availability(platform="windows-x86_64")
            self.assertTrue(from_env["available"])
            self.assertEqual(from_env["backends"], ["cuda"])
            injected = gguf_engine.availability(
                platform="windows-x86_64",
                installed=[{"id": "nostroma-gguf", "platform": "windows-x86_64",
                            "backend": "cpu", "version": "2.0.0"}])
            self.assertTrue(injected["available"])
            self.assertEqual(injected["backends"], ["cpu"])

    def test_other_platforms_open_only_with_a_fitting_installed_or_feed_package(self):
        loader = mock.Mock(return_value=FakeFeed([{"platform": "windows-x86_64", "backend": "cpu", "version": "1.0.0"}]))
        for platform in ("linux-x86_64", "macos-arm64", "macos-x86_64"):
            closed = gguf_engine.availability(platform=platform, feed_loader=loader)
            self.assertFalse(closed["available"], platform)
            self.assertFalse(closed["downloadable"], platform)
            self.assertEqual(closed["backends"], [])
        closed = gguf_engine.availability(platform="freebsd-x86_64")
        self.assertEqual(closed["code"], "platform")
        for platform, backend in (("linux-x86_64", "cuda"), ("linux-x86_64", "hip"), ("windows-x86_64", "hip"),
                                  ("macos-arm64", "metal"), ("linux-x86_64", "sycl"), ("linux-x86_64", "cpu")):
            opened = gguf_engine.availability(
                platform=platform, feed_loader=loader,
                installed=[{"id": "nostroma-gguf", "platform": platform, "backend": backend, "version": "1.0.0"}])
            self.assertTrue(opened["available"], (platform, backend))
            self.assertTrue(opened["downloadable"], (platform, backend))
            self.assertEqual(opened["backends"], [backend])
            from_feed = gguf_engine.availability(
                platform=platform, feed=FakeFeed([{"id": "nostroma-gguf", "platform": platform, "backend": backend,
                                                   "version": "1.0.0"}]))
            self.assertTrue(from_feed["available"], (platform, backend))

    def test_unsupported_backend_and_non_generic_feed_entries_are_closed(self):
        result = gguf_engine.availability(
            platform="macos-arm64", backend="cuda",
            feed=FakeFeed([{"platform": "macos-arm64", "backend": "cuda", "version": "1.0.0"}]))
        self.assertFalse(result["available"])
        self.assertEqual(result["code"], "backend")
        unknown = gguf_engine.availability(platform="windows-x86_64", backend="rocm-unknown")
        self.assertFalse(unknown["available"])
        self.assertEqual(unknown["code"], "backend")
        self.assertIn("not supported", result["reason"])
        wrong_id = gguf_engine.availability(
            platform="windows-x86_64",
            feed=FakeFeed([{"id": "nostroma-engine", "platform": "windows-x86_64", "backend": "cuda", "version": "1.0.0"}]))
        self.assertFalse(wrong_id["available"])
        self.assertTrue(wrong_id["feed_checked"])
        self.assertEqual(wrong_id["code"], "no_package")
        shaped = gguf_engine.availability(
            platform="windows-x86_64",
            feed=FakeFeed([{"id": "nostroma-gguf", "shape": "q4_lite", "platform": "windows-x86_64",
                            "backend": "cuda", "version": "1.0.0"}]))
        self.assertFalse(shaped["available"])
        other_platform = gguf_engine.availability(
            platform="windows-x86_64",
            feed=FakeFeed([{"platform": "linux-x86_64", "backend": "cpu", "version": "1.0.0"}]))
        self.assertFalse(other_platform["available"])
        self.assertEqual(other_platform["code"], "no_package")

    def test_offline_without_installed_engine_is_not_downloadable(self):
        result = gguf_engine.availability(
            platform="windows-x86_64", offline=True,
            feed=FakeFeed([{"platform": "windows-x86_64", "backend": "cpu", "version": "1.0.0"}]))
        self.assertFalse(result["available"])
        self.assertFalse(result["downloadable"])
        self.assertFalse(result["feed_checked"])
        self.assertEqual(result["code"], "offline")
        self.assertIn("offline", result["reason"])
        self.assertIn("until the engine feed can be checked", result["reason"])
        self.assertIn("Not available on this computer yet", result["reason"])
        self.assertEqual(result["backends"], [])

    def test_feed_checked_but_no_package_and_unchecked_feed_are_closed(self):
        empty = gguf_engine.availability(platform="windows-x86_64", feed=FakeFeed([]))
        self.assertFalse(empty["available"])
        self.assertFalse(empty["downloadable"])
        self.assertTrue(empty["feed_checked"])
        self.assertEqual(empty["code"], "no_package")
        self.assertIn("no compatible engine", empty["reason"])
        unchecked = gguf_engine.availability(platform="windows-x86_64")
        self.assertFalse(unchecked["available"])
        self.assertFalse(unchecked["downloadable"])
        self.assertFalse(unchecked["feed_checked"])
        self.assertEqual(unchecked["code"], "feed_unchecked")
        self.assertIn("feed has not been checked", unchecked["reason"])
        failed = gguf_engine.availability(
            platform="windows-x86_64",
            feed_loader=mock.Mock(side_effect=OSError("network is unreachable")))
        self.assertFalse(failed["available"])
        self.assertFalse(failed["downloadable"])
        self.assertFalse(failed["feed_checked"])
        self.assertEqual(failed["code"], "feed_unavailable")
        self.assertIn("could not be checked", failed["reason"])
        self.assertNotIn("network is unreachable", failed["reason"])

    def test_loader_is_used_on_windows_when_no_installed_engine(self):
        loader = mock.Mock(return_value=FakeFeed([{"platform": "windows-x86_64", "backend": "cpu", "version": "1.0.0"}]))
        result = gguf_engine.availability(platform="windows-x86_64", feed_loader=loader)
        self.assertTrue(result["available"])
        self.assertEqual(loader.call_count, 1)
        self.assertEqual(result["backends"], ["cpu"])

    def test_host_platform_is_used_when_not_given(self):
        with mock.patch.object(gguf_engine, "host_platform", return_value="linux-x86_64"):
            result = gguf_engine.availability()
        self.assertFalse(result["available"])
        self.assertEqual(result["platform"], "linux-x86_64")


if __name__ == "__main__":
    unittest.main()
