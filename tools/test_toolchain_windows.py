"""packaging/toolchain_windows.py: finding the installer of a CUDA version in a folder of downloads.

    python -m unittest tools.test_toolchain_windows -v

The case this file exists for: `--install` said `no installer in <folder>` for a CUDA 13.0 that was sitting there as
`cuda_13.0.0_windows.exe`, because the version was escaped for a regular expression and `Path.glob` then looked for a
name with a backslash in it.
"""
from __future__ import annotations

import shutil
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "packaging"))
import toolchain_windows as T  # noqa: E402

DOWNLOADS = ("cuda_13.0.0_windows.exe", "cuda_12.9.0_576.02_windows.exe", "vs_BuildTools.exe", "cmake.zip", "ninja.zip")


class InstallerNames(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        for name in DOWNLOADS:
            (self.tmp / name).write_bytes(b"not really an installer")

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_the_pattern_carries_no_escape(self):
        self.assertEqual(T.cuda_installer_pattern("13.0"), "cuda_13.0*_windows.exe")
        self.assertNotIn("\\", T.cuda_installer_pattern("12.9"))

    def test_130_finds_the_file_that_is_there(self):
        found = T.installers_for(self.tmp, T.cuda_installer_pattern("13.0"))
        self.assertEqual([path.name for path in found], ["cuda_13.0.0_windows.exe"])

    def test_129_finds_its_own_installer_only(self):
        found = T.installers_for(self.tmp, T.cuda_installer_pattern("12.9"))
        self.assertEqual([path.name for path in found], ["cuda_12.9.0_576.02_windows.exe"])

    def test_the_other_downloads_are_not_installers(self):
        # vs_BuildTools, cmake.zip and ninja.zip are in the folder and none of them is a CUDA installer
        for version in ("13.0", "12.9"):
            for path in T.installers_for(self.tmp, T.cuda_installer_pattern(version)):
                self.assertIn("cuda_", path.name)

    def test_a_version_that_is_not_there_says_so_without_running_anything(self):
        worked, detail = T.install_cuda(self.tmp, "11.8")
        self.assertFalse(worked)
        self.assertIn("cuda_11.8*_windows.exe", detail)


if __name__ == "__main__":
    unittest.main()
