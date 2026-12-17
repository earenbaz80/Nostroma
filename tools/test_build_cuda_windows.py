"""packaging/build_cuda_windows.py: the Windows NVIDIA engine package recipe (the release's configure line, the targets the build tree has).

    python -m unittest tools.test_build_cuda_windows -v
"""
from __future__ import annotations

import os
import shutil
import stat
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "packaging"))
import build_cuda_windows as B  # noqa: E402

CUDA13 = Path("C:/Program Files/NVIDIA GPU Computing Toolkit/CUDA/v13.0")
CUDA12 = Path("C:/Program Files/NVIDIA GPU Computing Toolkit/CUDA/v12.9")


class ConfigureLine(unittest.TestCase):
    def test_cuda13_is_the_release_line(self):
        # the 0.1.59 zips' line: 75;86;89;120 real + 120 PTX, portable, native experts, no tests (the K-quant and Q6_K options at their defaults)
        got = B.configure_args(Path("S"), Path("Bd"), "cuda13", CUDA13, [])
        self.assertEqual(got, ["-G", "Ninja", "-S", "S", "-B", "Bd", "-DCMAKE_BUILD_TYPE=Release", "-DNOSTROMA_ENABLE_CUDA=ON", "-DNOSTROMA_BUILD_TESTS=OFF",
                               "-DNOSTROMA_NATIVE_EXPERTS=ON", "-DNOSTROMA_PORTABLE=ON", "-DNOSTROMA_MMQ=OFF",
                               "-DCMAKE_CUDA_ARCHITECTURES=75-real;86-real;89-real;120-real;120-virtual",
                               "-DCMAKE_CUDA_COMPILER=C:/Program Files/NVIDIA GPU Computing Toolkit/CUDA/v13.0/bin/nvcc.exe",
                               "-DCUDAToolkit_ROOT=C:/Program Files/NVIDIA GPU Computing Toolkit/CUDA/v13.0"])

    def test_cuda12_is_the_pascal_and_volta_build(self):
        got = B.configure_args(Path("S"), Path("Bd"), "cuda12", CUDA12, [])
        self.assertIn("-DNOSTROMA_EXPERIMENTAL_SM60=ON", got)
        self.assertIn("-DCMAKE_CUDA_ARCHITECTURES=60-real;61-real;70-real;75-real;80-real;86-real;89-real;89-virtual", got)
        self.assertEqual(B.VARIANTS["cuda12"][2], "576.02")      # the 0.1.59 cuda12 zip's min_driver
        self.assertEqual(B.VARIANTS["cuda13"][2], "580.65")

    def test_extra_arguments_come_last_and_the_override_is_named(self):
        got = B.configure_args(Path("S"), Path("Bd"), "cuda13", CUDA13, ["-DNOSTROMA_MMQ=ON"], ggml_dir="C:\\ref\\llama.cpp")
        self.assertEqual(got[-2:], ["-DNOSTROMA_GGML_DIR=C:/ref/llama.cpp", "-DNOSTROMA_MMQ=ON"])
        self.assertLess(got.index("-DNOSTROMA_MMQ=OFF"), got.index("-DNOSTROMA_MMQ=ON"))   # the A/B override wins (the last -D counts)

    def test_an_arch_override_keeps_ptx_for_the_last(self):
        self.assertEqual(B.parse_archs("120"), (120,))
        self.assertEqual(B.parse_archs("86; 89,120"), (86, 89, 120))
        got = B.configure_args(Path("S"), Path("Bd"), "cuda13", CUDA13, [], archs=(120,))
        self.assertIn("-DCMAKE_CUDA_ARCHITECTURES=120-real;120-virtual", got)
        for bad in ("", "sm_120", "120;x"):
            with self.assertRaises(SystemExit):
                B.parse_archs(bad)

    def test_it_refuses_to_run_off_windows(self):
        if os.name == "nt":
            self.skipTest("Linux only")
        with self.assertRaises(SystemExit):
            B.main(["cuda13"])
        self.assertEqual(B.main(["cuda11"]), 2)


FAKE_CMAKE = """#!/bin/sh
case "$FAKE_MODE" in
  kq) exit 0 ;;
  nokq) echo "ninja: error: unknown target 'nostroma_kq'" >&2; exit 1 ;;
  *) echo "ninja: error: loading 'build.ninja': No such file or directory" >&2; exit 1 ;;
esac
"""


@unittest.skipIf(os.name == "nt", "POSIX stand-in cmake")
class Targets(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.cmake = self.tmp / "cmake"
        self.cmake.write_text(FAKE_CMAKE, encoding="utf-8", newline="\n")
        self.cmake.chmod(self.cmake.stat().st_mode | stat.S_IXUSR)

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def call(self, mode):
        return B.engine_targets(str(self.cmake), self.tmp, env=dict(os.environ, FAKE_MODE=mode))

    def test_with_and_without_nostroma_kq(self):
        self.assertEqual(self.call("kq"), ["nostroma", "nostroma_kq"])
        self.assertEqual(self.call("nokq"), ["nostroma"])

    def test_any_other_failure_stops(self):
        with self.assertRaises(SystemExit):
            self.call("broken")

    @unittest.skipUnless(shutil.which("cmake") and shutil.which("ninja"), "cmake and ninja")
    def test_real_ninja_trees(self):
        for with_kq in (True, False):
            src, build = self.tmp / ("s%d" % with_kq), self.tmp / ("b%d" % with_kq)
            src.mkdir()
            text = "cmake_minimum_required(VERSION 3.16)\nproject(t NONE)\nadd_custom_target(nostroma)\n" + ("add_custom_target(nostroma_kq)\n" if with_kq else "")
            (src / "CMakeLists.txt").write_text(text, encoding="utf-8")
            subprocess.run(["cmake", "-G", "Ninja", "-S", str(src), "-B", str(build)], check=True, capture_output=True, timeout=600)
            self.assertEqual(B.engine_targets("cmake", build), ["nostroma", "nostroma_kq"] if with_kq else ["nostroma"])


class ShapeBuild(unittest.TestCase):
    """SHAPE=q4_lite: compile the tree's geometry, check `--geometry`, and package with --shape and the Control version."""

    def test_shape_uses_the_tree_geometry_header(self):
        self.assertEqual(B.shape_setup(ROOT, [], "q4_lite"), ["-DNOSTROMA_GEOMETRY=q4_lite"])
        got = B.configure_args(Path("S"), Path("Bd"), "cuda13", CUDA13, B.shape_setup(ROOT, [], "q4_lite"))
        self.assertEqual(got[-1], "-DNOSTROMA_GEOMETRY=q4_lite")

    def test_an_explicit_geometry_argument_wins(self):
        extra = ["-DNOSTROMA_GEOMETRY_FILE=G:/packs/qwen4/geometry-q4_lite.hpp"]
        self.assertEqual(B.shape_setup(ROOT, extra, "q4_lite"), [])

    def test_a_bad_or_missing_shape_stops(self):
        with self.assertRaises(SystemExit):
            B.shape_setup(ROOT, [], "Q4-lite")
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaises(SystemExit):
                B.shape_setup(Path(tmp), [], "q4_lite")

    def test_the_built_binary_must_name_the_shape(self):
        program = Path("nostroma.exe")
        ok = mock.Mock(returncode=0, stdout="q4_lite\r\n", stderr="")
        with mock.patch.object(B.subprocess, "run", return_value=ok) as run:
            B.check_geometry(program, "q4_lite")
        self.assertEqual(run.call_args.args[0], [str(program), "--geometry"])
        wrong = mock.Mock(returncode=0, stdout="flash_next\n", stderr="")
        with mock.patch.object(B.subprocess, "run", return_value=wrong):
            with self.assertRaises(SystemExit) as caught:
                B.check_geometry(program, "q4_lite")
        self.assertIn("q4_lite", str(caught.exception.code))
        self.assertIn("flash_next", str(caught.exception.code))
        failed = mock.Mock(returncode=1, stdout="", stderr="bad")
        with mock.patch.object(B.subprocess, "run", return_value=failed):
            with self.assertRaises(SystemExit):
                B.check_geometry(program, "q4_lite")

    def test_package_command_adds_shape_and_current_control_min_runtime(self):
        args = dict(version=B.project_version(ROOT), commit="a" * 40, cu="13.0", variant="cuda13", mindriver="580.65", archs=(120,))
        got = B.package_command(ROOT, Path("stage"), Path("out"), shape="q4_lite", **args)
        self.assertEqual(got[got.index("--shape") + 1], "q4_lite")
        self.assertEqual(got[got.index("--min-runtime") + 1], B.project_version(ROOT))
        plain = B.package_command(ROOT, Path("stage"), Path("out"), **args)
        self.assertNotIn("--shape", plain)
        self.assertNotIn("--min-runtime", plain)


class Preflight(unittest.TestCase):
    """It stops before a build when packaging/toolchain_windows.py has a failure, and says how to fix it."""

    def test_a_missing_piece_stops_the_build_with_the_fix(self):
        bad = [B.toolchain_windows.Finding("CUDA 13.0", False, "has nvcc but no cicc", "install nvvm_13.0",
                                           install="cuda:13.0")]
        with mock.patch.object(B.toolchain_windows, "check_all", return_value=bad):
            with self.assertRaises(SystemExit) as caught:
                B.preflight("cuda13", "13.0")
        message = str(caught.exception.code)
        self.assertIn("cuda13", message)
        self.assertIn("toolchain_windows.py", message)

    def test_every_check_passing_lets_the_build_start(self):
        good = [B.toolchain_windows.Finding("CUDA 13.0", True, "fine")]
        with mock.patch.object(B.toolchain_windows, "check_all", return_value=good) as asked:
            self.assertIsNone(B.preflight("cuda13", "13.0"))
        asked.assert_called_once_with(("13.0",), [], require_2022=False)

    def test_the_environment_variable_skips_it(self):
        with mock.patch.dict(os.environ, {"NOSTROMA_TOOLCHAIN_CHECK": "off"}):
            with mock.patch.object(B.toolchain_windows, "check_all",
                                   side_effect=AssertionError("the preflight must not run")):
                self.assertIsNone(B.preflight("cuda13", "13.0"))


class PortableTools(unittest.TestCase):
    """CMake and Ninja a portable copy provides go first on PATH, without being added twice."""

    def test_a_portable_tool_is_put_first(self):
        # A folder without a drive letter: on POSIX os.pathsep is ":", which would
        # split "D:/tools" into two entries and make this test fail on Linux/macOS.
        portable = Path("portable-tools")
        on_path = "on-path"

        def found(names, tools):
            return portable / ("cmake.exe" if names[0].startswith("cmake") else "ninja.exe")

        with mock.patch.object(B.toolchain_windows, "find_tool", side_effect=found):
            env = B.with_portable_tools({"PATH": on_path})
        self.assertTrue(env["PATH"].startswith(str(portable) + os.pathsep))
        self.assertTrue(env["PATH"].endswith(on_path))
        self.assertEqual(len(env["PATH"].split(os.pathsep)), 2)      # one folder, added once, for both tools

    def test_a_tool_already_on_path_is_left_alone(self):
        portable = Path("portable-tools")
        with mock.patch.object(B.toolchain_windows, "find_tool", return_value=portable / "cmake.exe"):
            env = B.with_portable_tools({"PATH": str(portable)})
        self.assertEqual(env["PATH"], str(portable))


if __name__ == "__main__":
    unittest.main()
