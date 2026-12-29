"""Phase 2: the optional generic GGUF engine component, feed member, verification and updates."""

from __future__ import annotations

import contextlib
import hashlib
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "packaging"))

import build_gguf_engine  # noqa: E402
import feed_tool  # noqa: E402
import package_engine  # noqa: E402
from tests.terminal import update_fixture as fx  # noqa: E402
from tests.terminal._gguf_fixtures import write_gguf  # noqa: E402
from nostroma_control import (engine_component as ec, feed as feedmod, gguf_engine, gguf_library,  # noqa: E402
                              shape_engine, signing, updater)
from nostroma_control.targets import host_platform  # noqa: E402

ENTRY = gguf_engine.exe_name()


def stub_source(parent: Path, version: str, *, padding: int = 0, entry_name: str | None = None) -> Path:
    src = parent / f"src-{version}"
    src.mkdir(parents=True, exist_ok=True)
    entry = entry_name or ENTRY
    (src / entry).write_bytes(f"stub llama-server {version} ".encode() + (os.urandom(padding) if padding else b"x" * 80))
    (src / ("cudart64_13.dll" if os.name == "nt" else "libcudart.so.13")).write_bytes(b"runtime library " * 40)
    return src


def build_generic(parent: Path, version: str, key: dict | None, *, backend: str = "cuda", padding: int = 0,
                  min_runtime: str | None = None) -> Path:
    out = parent / "built"
    out.mkdir(parents=True, exist_ok=True)
    src = stub_source(parent, version, padding=padding)
    folder = package_engine.build(
        src, backend, version, host_platform(), out, entry=ENTRY,
        archs=("sm_86",) if backend == "cuda" else (), min_driver={"nvidia": "580.65"} if backend == "cuda" else {},
        build_id=f"gguf-{version}", variant="cuda13" if backend == "cuda" else "", min_runtime=min_runtime,
        generic=True, licence="MIT", source_pin="3cf03257f219afbe7334045ff7c6a06ac68c627d",
    )
    if key is not None:
        feed_tool.sign_package(folder, key)
    return folder


def build_plain_engine(parent: Path, version: str, key: dict) -> Path:
    src = stub_source(parent, version, entry_name="nostroma.exe" if os.name == "nt" else "nostroma")
    out = parent / "built-plain"
    out.mkdir(parents=True, exist_ok=True)
    folder = package_engine.build(src, "cuda", version, host_platform(), out,
                                  entry="nostroma.exe" if os.name == "nt" else "nostroma",
                                  archs=("sm_86",), min_driver={"nvidia": "580.65"}, build_id=f"plain-{version}",
                                  variant="cuda13")
    feed_tool.sign_package(folder, key)
    return folder


def tree(d: Path) -> str:
    h = hashlib.sha256()
    for p in sorted(Path(d).rglob("*")):
        if p.is_file():
            h.update(str(p.relative_to(d)).encode() + p.read_bytes())
    return h.hexdigest()


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="nostroma-gguf-engine-")
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.key = fx.make_key()
        trust = self.root / "trust.json"
        trust.write_text(json.dumps({"keys": [signing.public_part(self.key)]}), encoding="utf-8")
        self.comp = self.root / "c"
        self.data = self.root / "data"
        self.models = self.root / "models"
        self.profiles = self.root / "profiles"
        patches = [
            mock.patch.dict(os.environ, {
                "NOSTROMA_UPDATE_TRUSTED_KEYS": str(trust), "NOSTROMA_COMPONENTS_DIR": str(self.comp),
                "NOSTROMA_DATA_DIR": str(self.data), "NOSTROMA_MODELS_DIR": str(self.models),
                "NOSTROMA_PROFILE_DIR": str(self.profiles),
            }),
            mock.patch.object(signing, "BUILTIN_KEYS", self.root / "none.json"),
            mock.patch.object(ec, "cuda_archs_present", return_value=["sm_86"]),
            mock.patch.object(ec, "nvidia_driver_version", return_value="610.47"),
            mock.patch.object(ec, "detect_backend", return_value=("cuda", "test")),
        ]
        for patch in patches:
            patch.start()
            self.addCleanup(patch.stop)
        self.addCleanup(ec.register_signature_verifier, None)
        self.hw = {"platform": host_platform(), "backend": "cuda", "runtime": None,
                   "nvidia_driver": "610.47", "cuda_archs": ["sm_86"], "gfx": []}
        self.release = self.root / "release"
        self.release.mkdir()
        self.server = fx.FeedServer(self.release)
        self.server.__enter__()
        self.addCleanup(self.server.__exit__)
        self.url = self.server.url + "/nostroma-feed.json"
        plain = build_plain_engine(self.root / "plain", "0.1.58", self.key)
        (self.comp / "engine").mkdir(parents=True)
        shutil.copytree(plain, self.comp / "engine" / plain.name)
        self.nostroma_before = tree(self.comp / "engine")

    def publish(self, *versions, backend: str = "cuda", sequence: int = 1, key=None, min_runtime=None, padding=0):
        shutil.rmtree(self.release, ignore_errors=True)
        (self.release / "gguf").mkdir(parents=True)
        for version in versions:
            folder = build_generic(self.root / f"pub-{sequence}-{version}-{backend}", version, key or self.key, backend=backend,
                                   min_runtime=min_runtime, padding=padding)
            feed_tool.pack_engine(folder, self.release / "gguf", url_prefix="gguf/", prefix="nostroma-gguf")
        return feed_tool.build_feed(self.release, key=self.key, sequence=sequence, generic_dir=self.release / "gguf")

    def ensure(self, source=None, *, backend="cuda", version=None, lines=None, **kw):
        lines = [] if lines is None else lines
        return gguf_engine.ensure(self.url if source is None else source, backend=backend, version=version,
                                  components=self.comp, hardware=kw.pop("hardware", self.hw), emit=lines.append,
                                  **kw), lines

    def install_direct(self, version: str, *, backend: str = "cuda") -> Path:
        folder = build_generic(self.root / f"direct-{version}-{backend}", version, self.key, backend=backend)
        target = gguf_engine.packages_dir(self.comp) / folder.name
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copytree(folder, target)
        return target


class PackagingAndFeedTests(Base):
    def test_generic_package_manifest_has_no_shape_and_is_not_a_nostroma_engine(self):
        folder = build_generic(self.root / "p", "0.1.60", self.key)
        raw = json.loads((folder / ec.MANIFEST).read_text(encoding="utf-8"))
        self.assertEqual(raw["id"], "nostroma-gguf")
        self.assertEqual(raw["name"], "nostroma-gguf")
        self.assertNotIn("shape", raw)
        self.assertEqual(raw["licence"], "MIT")
        self.assertEqual(raw["source_pin"], "3cf03257f219afbe7334045ff7c6a06ac68c627d")
        self.assertEqual(raw["entrypoint"], ENTRY)
        with self.assertRaises(ec.ComponentProblem):
            ec.read_manifest(folder, "nostroma-engine")
        with self.assertRaises(ec.ComponentProblem):
            ec.read_manifest(folder, "nostroma-q4-lite")
        self.assertEqual(ec.read_manifest(folder, "nostroma-gguf").version, "0.1.60")
        self.assertEqual(ec.read_manifest_any(folder).id, "nostroma-gguf")
        self.assertIsNone(shape_engine.shape_of_component("nostroma-gguf"))
        self.assertFalse(shape_engine.valid("gguf"))

    def test_generic_flag_refuses_shape_and_cli_packages_and_verifies(self):
        with self.assertRaises(SystemExit) as ctx:
            package_engine.build(stub_source(self.root / "both", "0.1.60"), "cuda", "0.1.60", host_platform(),
                                 self.root / "out-both", entry=ENTRY, archs=("sm_86",), generic=True, shape="q4_lite")
        self.assertIn("cannot be combined", str(ctx.exception))
        src = stub_source(self.root / "cli-src", "0.1.61")
        out = self.root / "cli-out"
        done = subprocess.run([sys.executable, str(ROOT / "packaging" / "package_engine.py"),
                               "--src", str(src), "--backend", "cuda", "--version", "0.1.61", "--out", str(out),
                               "--arch", "sm_86", "--entrypoint", ENTRY, "--generic-engine", "--licence", "MIT",
                               "--source-pin", "3cf03257f219afbe7334045ff7c6a06ac68c627d", "--build-id", "pin"],
                              capture_output=True, text=True)
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
        folder = next(out.iterdir())
        verified = subprocess.run([sys.executable, str(ROOT / "packaging" / "package_engine.py"), "--verify", str(folder)],
                                  capture_output=True, text=True)
        self.assertEqual(verified.returncode, 0, verified.stdout)
        manifest = json.loads((folder / ec.MANIFEST).read_text(encoding="utf-8"))
        self.assertEqual(manifest["id"], "nostroma-gguf")
        self.assertNotIn("shape", manifest)

    def test_feed_keeps_generic_engines_apart_and_old_feed_is_unchanged(self):
        doc = self.publish("0.1.60")
        self.assertEqual(doc["generic_engines"]["packages"][0]["version"], "0.1.60")
        loaded = feedmod.fetch(self.url, signing.load_trusted_keys())
        self.assertEqual([(p.version, p.platform, p.backend) for p in loaded.generic_engines],
                         [("0.1.60", host_platform(), "cuda")])
        self.assertEqual(loaded.engine, ())
        self.assertEqual(loaded.shape_engines, ())
        self.assertTrue(loaded.generic_engines[0].url.startswith("gguf/nostroma-gguf-0.1.60-"))
        shutil.rmtree(self.release, ignore_errors=True)
        feed_tool.build_feed(self.release, key=self.key, sequence=1)
        old = feedmod.fetch(self.url, signing.load_trusted_keys())
        self.assertEqual(old.generic_engines, ())
        self.assertNotIn("generic_engines", json.loads((self.release / feedmod.FEED_NAME).read_text(encoding="utf-8")))

    def test_feed_refuses_a_generic_entry_with_a_shape_or_duplicate(self):
        shutil.rmtree(self.release, ignore_errors=True)
        (self.release / "gguf").mkdir(parents=True)
        folder = build_generic(self.root / "shape-entry", "0.1.60", self.key)
        entry = feed_tool.pack_engine(folder, self.release / "gguf", url_prefix="gguf/", prefix="nostroma-gguf")
        entry_path = self.release / "gguf" / (Path(entry["url"]).name + ".entry.json")
        entry["shape"] = "q4_lite"
        entry_path.write_text(json.dumps(entry), encoding="utf-8")
        with self.assertRaises(SystemExit):
            feed_tool.build_feed(self.release, key=self.key, sequence=1, generic_dir=self.release / "gguf")
        entry.pop("shape")
        entry_path.write_text(json.dumps(entry), encoding="utf-8")
        feed_tool.build_feed(self.release, key=self.key, sequence=2, generic_dir=self.release / "gguf")
        loaded = feedmod.fetch(self.url, signing.load_trusted_keys())
        self.assertEqual(len(loaded.generic_engines), 1)
        doc = json.loads((self.release / feedmod.FEED_NAME).read_text(encoding="utf-8"))
        doc["generic_engines"]["packages"].append(dict(doc["generic_engines"]["packages"][0]))
        payload = json.dumps(doc).encode()
        with self.assertRaises(feedmod.FeedError):
            feedmod.parse(payload, source="x", key_id="k")

    def test_build_script_plan_matches_the_recorded_upstream_pin(self):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = build_gguf_engine.main(["--plan"])
        self.assertEqual(code, 0)
        planned = json.loads(out.getvalue())
        upstream = (ROOT / "third_party" / "nostroma-llama" / "UPSTREAM.md").read_text(encoding="utf-8")
        self.assertIn(planned["commit"], upstream)
        self.assertEqual(planned["licence"], "MIT")
        self.assertEqual(planned["component"], "nostroma-gguf")
        self.assertIn("third_party/nostroma-llama", (ROOT / "packaging" / "build_gguf_engine.py").read_text(encoding="utf-8"))

    def test_build_script_uses_one_build_folder_per_backend(self):
        work = self.root / "work"
        src = work / "llama.cpp"
        src.mkdir(parents=True)
        calls = []

        def fake_run(command, *, cwd=None, env=None):
            calls.append(command)
            if "--build" in command:
                build = Path(command[command.index("--build") + 1])
                out = build / "bin"
                out.mkdir(parents=True, exist_ok=True)
                (out / ("llama-server.exe" if os.name == "nt" else "llama-server")).write_bytes(b"stub")

        pin = build_gguf_engine.load_pin()
        with mock.patch.object(build_gguf_engine, "_checkout", return_value=src), \
                mock.patch.object(build_gguf_engine, "_run", side_effect=fake_run):
            cpu = build_gguf_engine.build_llama_server(pin, backend="cpu", target=host_platform(), work=work,
                                                       source_dir=src, archs=[])
            cuda = build_gguf_engine.build_llama_server(pin, backend="cuda", target=host_platform(), work=work,
                                                        source_dir=src, archs=["sm_120"])
        self.assertEqual(cpu.parent.parent.name, "build-cpu")
        self.assertEqual(cuda.parent.parent.name, "build-cuda")
        configure_cuda = next(c for c in calls if "-S" in c and "-DGGML_CUDA=ON" in c)
        self.assertIn("-DCMAKE_CUDA_ARCHITECTURES=120", configure_cuda)
        configure_cpu = next(c for c in calls if "-S" in c and "-DGGML_CPU=ON" in c)
        self.assertNotIn("-DGGML_CUDA=ON", configure_cpu)
        self.assertIn("-DGGML_NATIVE=OFF", configure_cpu)
        for option in build_gguf_engine.PORTABLE_CPU_OPTIONS:
            self.assertIn(option, configure_cpu)
        self.assertIn("-DGGML_AVX512=OFF", configure_cpu)

    def test_cpu_build_is_not_tuned_to_the_build_host_or_avx512(self):
        work = self.root / "work-portable"
        src = work / "llama.cpp"
        src.mkdir(parents=True)
        calls = []

        def fake_run(command, *, cwd=None, env=None):
            calls.append(command)
            if "--build" in command:
                build = Path(command[command.index("--build") + 1])
                out = build / "bin"
                out.mkdir(parents=True, exist_ok=True)
                (out / ("llama-server.exe" if os.name == "nt" else "llama-server")).write_bytes(b"stub")

        pin = build_gguf_engine.load_pin()
        with mock.patch.object(build_gguf_engine, "_checkout", return_value=src), \
                mock.patch.object(build_gguf_engine, "_run", side_effect=fake_run):
            build_gguf_engine.build_llama_server(pin, backend="cpu", target=host_platform(), work=work,
                                                 source_dir=src, archs=[])
        configure = next(c for c in calls if "-S" in c and "-DGGML_CPU=ON" in c)
        self.assertIn("-DGGML_NATIVE=OFF", configure)
        self.assertTrue({"-DGGML_AVX512=OFF", "-DGGML_AVX512_VBMI=OFF", "-DGGML_AVX512_VNNI=OFF",
                         "-DGGML_AVX512_BF16=OFF"}.issubset(set(configure)), configure)

    def test_windows_cpu_build_disables_msvc_auto_vectorizer(self):
        import build_cuda_windows

        env = {"PATH": r"C:\Windows\System32"}
        with mock.patch.object(build_cuda_windows, "msvc_env", return_value=dict(env)), \
                mock.patch.object(build_cuda_windows, "with_portable_tools", side_effect=lambda e: e):
            cpu_env, cuda, _search = build_gguf_engine._prepare_env("windows-x86_64", "cpu", None)
        self.assertIsNone(cuda)
        self.assertIn("/d2Qvec-", cpu_env.get("CL", "").split())

    def test_windows_build_env_uses_the_chosen_cuda_toolkit(self):
        import build_cuda_windows
        import toolchain_windows

        fake_cuda = self.root / "cuda"
        (fake_cuda / "bin").mkdir(parents=True)
        (fake_cuda / "bin" / "nvcc.exe").write_bytes(b"")
        env = {"PATH": r"C:\Windows\System32", "CUDA_PATH": r"C:\old-cuda"}
        with mock.patch.object(build_cuda_windows, "msvc_env", return_value=dict(env)), \
                mock.patch.object(build_cuda_windows, "with_portable_tools", side_effect=lambda e: e), \
                mock.patch.object(toolchain_windows, "cuda_root", return_value=fake_cuda) as cuda_root:
            got_env, got_cuda, search = build_gguf_engine._prepare_env("windows-x86_64", "cuda", "13.0")
        cuda_root.assert_called_once_with("13.0")
        self.assertEqual(got_env["CUDA_PATH"], str(fake_cuda))
        self.assertEqual(got_cuda, fake_cuda)
        self.assertEqual(got_env["CUDAToolkit_ROOT"], str(fake_cuda))
        self.assertEqual(search[0], fake_cuda / "bin" / "x64")
        self.assertTrue(got_env["PATH"].startswith(str(fake_cuda / "bin")))


class ResolutionTests(Base):
    def test_reference_resolves_generic_engine_and_keeps_nostroma_engine(self):
        folder = self.install_direct("0.1.60")
        exe = gguf_engine.find(self.comp, backend="cuda", full=True).exe
        self.assertEqual(exe.parent, folder)
        self.assertEqual(Path(ec.expand("component:nostroma-gguf", {"backend": "cuda"})), exe)
        n = Path(ec.expand("component:nostroma-engine", {"backend": "cuda"}))
        self.assertEqual(n.parent.parent.name, "engine")
        self.assertNotEqual(n, exe)
        self.assertEqual(tree(self.comp / "engine"), self.nostroma_before)
        self.assertEqual(ec.expand("/some/other/server"), "/some/other/server")
        exe.write_bytes(exe.read_bytes() + b"changed")
        with self.assertRaises(ec.EngineIntegrityError):
            ec.expand("component:nostroma-gguf", {"backend": "cuda"})

    def test_missing_generic_engine_is_a_plain_refusal_and_never_a_download(self):
        with self.assertRaises(gguf_engine.GGUFEngineMissing) as ctx:
            ec.expand("component:nostroma-gguf", {"backend": "cuda"})
        self.assertIsInstance(ctx.exception, ec.EngineMissing)
        self.assertEqual(ctx.exception.exit_code, 5)
        self.assertIn("never downloads", str(ctx.exception))
        self.assertFalse((self.comp / "gguf").exists())
        with self.assertRaises(ec.EngineMissing):
            ec.expand("component:nostroma-nonsense", {})

    def test_pinned_version_resolves_exact_older_engine_and_missing_pin_is_plain(self):
        self.install_direct("0.1.60")
        older = self.install_direct("0.1.59")
        self.assertEqual(Path(ec.expand("component:nostroma-gguf", {"backend": "cuda", "engine_version": "0.1.59"})),
                         older / ENTRY)
        self.assertEqual(gguf_engine.find(self.comp, backend="cuda", version="0.1.59").version, "0.1.59")
        with self.assertRaises(gguf_engine.GGUFEngineMissing) as ctx:
            ec.expand("component:nostroma-gguf", {"backend": "cpu", "engine_version": "0.1.59"})
        self.assertIn("0.1.59", str(ctx.exception))
        self.assertIn("cpu", str(ctx.exception))
        with self.assertRaises(gguf_engine.GGUFEngineMissing):
            gguf_engine.find(self.comp, backend="cuda", version="0.0.1")

    def test_version_choices_report_newest_previous_pinned_and_missing_pin(self):
        self.install_direct("0.1.58")
        self.install_direct("0.1.59")
        self.install_direct("0.1.60")
        choices = gguf_engine.version_choices("cuda", components=self.comp, platform=host_platform())
        self.assertEqual(choices["newest"], "0.1.60")
        self.assertEqual(choices["previous"], "0.1.59")
        kinds = [(item["kind"], item["version"]) for item in choices["choices"]]
        self.assertEqual(kinds, [("automatic", "0.1.60"), ("previous", "0.1.59")])
        self.assertEqual(choices["choices"][0]["label"], "Newest (automatic)")
        self.assertFalse(choices["missing_pinned"])
        pinned_newer = gguf_engine.version_choices("cuda", components=self.comp, platform=host_platform(), pinned="0.1.58")
        self.assertEqual([item["kind"] for item in pinned_newer["choices"]], ["automatic", "previous", "pinned"])
        self.assertEqual(pinned_newer["choices"][2]["value"], "0.1.58")
        pinned_previous = gguf_engine.version_choices("cuda", components=self.comp, platform=host_platform(), pinned="0.1.59")
        self.assertEqual([item["kind"] for item in pinned_previous["choices"]], ["automatic", "previous"])
        self.assertEqual(pinned_previous["pinned"], "0.1.59")
        missing = gguf_engine.version_choices("cuda", components=self.comp, platform=host_platform(), pinned="0.1.50")
        self.assertTrue(missing["missing_pinned"])
        self.assertEqual(missing["clear_pin_label"], "Use newest (clear pin)")
        empty = gguf_engine.version_choices("cpu", components=self.comp, platform=host_platform())
        self.assertEqual(empty["choices"], [])

    def test_status_lists_generic_engine_only_when_installed(self):
        self.assertIsNone(gguf_engine.status(self.comp))
        self.assertNotIn("gguf", ec.status(self.comp))
        self.install_direct("0.1.60")
        self.install_direct("0.1.59")
        row = gguf_engine.status(self.comp)
        self.assertEqual(row["component"], "nostroma-gguf")
        self.assertEqual(row["default"], "0.1.60")
        self.assertEqual(row["previous"], "0.1.59")
        self.assertTrue(row["usable"])
        report = ec.status(self.comp)
        self.assertIn("gguf", report)
        self.assertEqual(report["gguf"]["component"], "nostroma-gguf")

    def test_start_test_runs_version_and_refuses_nonzero(self):
        exe = self.root / ENTRY
        exe.write_bytes(b"stub")
        done = subprocess.CompletedProcess([str(exe), "--version"], 0, "version: test\n", "")
        with mock.patch("nostroma_control.gguf_engine.subprocess.run", return_value=done) as run:
            ok, why = gguf_engine._test_start(exe)
        self.assertTrue(ok)
        self.assertIn("version", why)
        self.assertEqual(run.call_args.args[0], [str(exe), "--version"])
        bad = subprocess.CompletedProcess([str(exe), "--version"], 3, "", "missing library\n")
        with mock.patch("nostroma_control.gguf_engine.subprocess.run", return_value=bad):
            ok, why = gguf_engine._test_start(exe)
        self.assertFalse(ok)
        self.assertIn("missing library", why)


class EnsureAndUpdateTests(Base):
    def setUp(self):
        super().setUp()
        self.start_patch = mock.patch.object(gguf_engine, "_test_start", return_value=(True, "version: stub"))
        self.start_patch.start()
        self.addCleanup(self.start_patch.stop)

    def test_ensure_installs_signed_package_once_and_never_auto_updates(self):
        self.publish("0.1.60")
        lines = []
        result, lines = self.ensure(lines=lines)
        self.assertIsNotNone(result, lines)
        self.assertEqual(result["version"], "0.1.60")
        self.assertEqual(result["backend"], "cuda")
        self.assertTrue(result["changed"])
        self.assertTrue(result["exe"].is_file())
        self.assertEqual(result["exe"].parent.parent, gguf_engine.packages_dir(self.comp))
        self.assertTrue(any("installed" in line for line in lines), lines)
        self.assertEqual(tree(self.comp / "engine"), self.nostroma_before)
        self.publish("0.1.61", sequence=2)
        self.server.requests.clear()
        result2, lines2 = self.ensure(lines=[])
        self.assertEqual(result2["version"], "0.1.60")
        self.assertFalse(result2["changed"])
        self.assertEqual(lines2, [])
        self.assertEqual(self.server.requests, [])
        self.assertEqual([item.version for item in gguf_engine.installed(self.comp)], ["0.1.60"])

    def test_ensure_installs_pinned_version_and_refuses_missing_pin(self):
        self.publish("0.1.59", "0.1.60")
        result, lines = self.ensure(version="0.1.59")
        self.assertIsNotNone(result, lines)
        self.assertEqual(result["version"], "0.1.59")
        self.assertEqual([item.version for item in gguf_engine.installed(self.comp)], ["0.1.59"])
        self.assertIsNone(self.ensure(version="0.1.58")[0])
        lines = []
        missing, lines = self.ensure(version="0.1.58", lines=lines)
        self.assertIsNone(missing)
        self.assertTrue(any("0.1.58" in line and "Use newest (clear pin)" in line for line in lines), lines)
        self.assertEqual([item.version for item in gguf_engine.installed(self.comp)], ["0.1.59"])

    def test_explicit_update_keeps_previous_prunes_oldest_and_keeps_pinned_until_removed(self):
        record = gguf_library.add_local(write_gguf(self.root / "source" / "Model-Q4_K_M.gguf"))
        gguf_library.write_run_config(record, backend="cuda", engine_version="0.1.59")
        self.publish("0.1.59")
        result, lines = self.ensure()
        self.assertIsNotNone(result, lines)
        self.assertEqual(result["version"], "0.1.59")
        self.publish("0.1.60", sequence=2)
        feed = feedmod.fetch(self.url, signing.load_trusted_keys())
        ctx = updater.Context(components=self.comp, source=self.url, trusted=signing.load_trusted_keys(),
                              hardware=self.hw, emit=lambda *args, **kwargs: None)
        out = gguf_engine.update_installed(ctx, feed)
        self.assertEqual(out["status"], "updated")
        self.assertEqual([item.version for item in gguf_engine.installed(self.comp)], ["0.1.59", "0.1.60"])
        self.publish("0.1.61", sequence=3)
        feed = feedmod.fetch(self.url, signing.load_trusted_keys())
        out = gguf_engine.update_installed(ctx, feed)
        self.assertEqual(out["status"], "updated")
        versions = [item.version for item in gguf_engine.installed(self.comp)]
        self.assertEqual(versions, ["0.1.59", "0.1.60", "0.1.61"], "the pinned version is kept older than the two retained ones")
        self.assertEqual(gguf_engine.status(self.comp)["pinned_models"],
                         [{"id": record["id"], "version": "0.1.59"}])
        gguf_library.remove_model(record["id"])
        self.publish("0.1.62", sequence=4)
        feed = feedmod.fetch(self.url, signing.load_trusted_keys())
        out = gguf_engine.update_installed(ctx, feed)
        self.assertEqual(out["status"], "updated")
        versions = [item.version for item in gguf_engine.installed(self.comp)]
        self.assertEqual(versions, ["0.1.61", "0.1.62"], "removing the model releases the old pin on the next update")
        self.assertEqual(tree(self.comp / "engine"), self.nostroma_before)

    def test_explicit_cpu_never_fetches_another_backend_and_auto_prefers_cpu_fallback(self):
        self.publish("0.1.60", backend="cuda")
        self.server.requests.clear()
        result, lines = self.ensure(backend="cpu", lines=[])
        self.assertIsNone(result)
        self.assertFalse([r for r in self.server.requests if r[1].endswith(".tar.gz")], self.server.requests)
        self.assertEqual(gguf_engine.installed(self.comp), [])
        self.publish("0.1.60", backend="cpu", sequence=2)
        lines = []
        result, lines = self.ensure(backend=None, lines=lines)
        self.assertIsNotNone(result, lines)
        self.assertEqual(result["backend"], "cpu")
        self.assertEqual(result["version"], "0.1.60")
        self.assertTrue(any("run on CPU" in line for line in lines), lines)
        self.assertEqual([(item.backend, item.version) for item in gguf_engine.installed(self.comp)], [("cpu", "0.1.60")])

    def test_installed_engine_works_offline_and_ensure_never_contacts_the_feed(self):
        self.install_direct("0.1.60")
        self.server.requests.clear()
        result, lines = self.ensure(source="http://127.0.0.1:1/unreachable.json", lines=[])
        self.assertIsNotNone(result)
        self.assertEqual(result["version"], "0.1.60")
        self.assertFalse(result["changed"])
        self.assertEqual(self.server.requests, [])

    def test_wrong_signature_and_failed_start_leave_existing_engines_untouched(self):
        self.publish("0.1.60", key=fx.make_key())
        result, lines = self.ensure(lines=[])
        self.assertIsNone(result)
        self.assertTrue(lines)
        self.assertEqual(gguf_engine.installed(self.comp), [])
        self.publish("0.1.60", sequence=2)
        with mock.patch.object(gguf_engine, "_test_start", return_value=(False, "boom")):
            result, lines = self.ensure(lines=[])
        self.assertIsNone(result)
        self.assertTrue(any("did not start correctly (boom)" in line for line in lines), lines)
        self.assertTrue(any("Nostroma engine is unchanged" in line for line in lines), lines)
        self.assertEqual(gguf_engine.installed(self.comp), [])
        self.assertEqual(tree(self.comp / "engine"), self.nostroma_before)

    def test_offline_without_engine_is_a_plain_line_through_emit(self):
        self.publish("0.1.60")
        with mock.patch("nostroma_control.updater.open_feed", side_effect=feedmod.FeedError("offline test")):
            result, lines = self.ensure(lines=[])
        self.assertIsNone(result)
        self.assertTrue(any("could not be downloaded" in line and "offline test" in line for line in lines), lines)
        self.assertEqual(gguf_engine.installed(self.comp), [])

    def test_updater_has_generic_step_only_when_installed(self):
        self.assertEqual(updater._gguf_step(mock.Mock(components=self.comp, hardware=self.hw), None, True), [])
        self.publish("0.1.60")
        feed = feedmod.fetch(self.url, signing.load_trusted_keys())
        ctx = updater.Context(components=self.comp, source=self.url, trusted=signing.load_trusted_keys(),
                              hardware=self.hw, emit=lambda *args, **kwargs: None)
        self.assertEqual(updater._gguf_step(ctx, feed, True), [])
        self.install_direct("0.1.60")
        steps = updater._gguf_step(ctx, feed, True)
        self.assertEqual([name for name, _step in steps], ["nostroma-gguf"])
        self.assertEqual(updater._gguf_step(ctx, feed, False), [])


if __name__ == "__main__":
    unittest.main()
