"""The package table check (tools/check_engine_component.py): each row against the package's BUILD.json."""
import contextlib
import io
import json
import os
import shutil
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import check_engine_component as ce  # noqa: E402

HEAD = ("# Packaging\n\n## What each target's package holds\n\n"
        "| Package | Built on | Contents | Notes |\n| --- | --- | --- | --- |\n")
CUDA = "| `windows-x86_64` cuda, variant `cuda12` | the owner PC, `packaging/build_x.ps1` | " \
       "`nostroma.exe`, `nostroma-vision.exe`, `BUILD.json` | notes |\n"
HIP = "| `linux-x86_64` hip | `packaging/build_x.ps1` | `nostroma`, `BUILD.json`, `SYSTEM-LIBS.txt` | " \
      "builds it with both picture readers |\n"
PHOENIX = "| `linux-x86_64` hip, gfx1103 (Radeon 780M) | `packaging/build_x.ps1` | " \
          "`nostroma`, `BUILD.json`, `SYSTEM-LIBS.txt`; no picture reader | notes |\n"


class Table(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="nostroma-engine-component-")
        self.out = os.path.join(self.root, "out-engine-win")
        self.pkg = os.path.join(self.out, "0.1.0-windows-x86_64-cuda-cuda12")
        os.makedirs(self.pkg)
        os.makedirs(os.path.join(self.root, "packaging"))

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def page(self, *rows):
        with open(os.path.join(self.root, ce.PAGE), "w", encoding="utf-8") as f:
            f.write(HEAD + "".join(rows) + "\n")

    def script(self, text):
        with open(os.path.join(self.root, "packaging", "build_x.ps1"), "w", encoding="utf-8") as f:
            f.write(text)

    def prose(self, text):
        with open(os.path.join(self.root, ce.PAGE), "a", encoding="utf-8") as f:
            f.write("\n" + text + "\n")

    def doc(self, relpath, text):
        path = os.path.join(self.root, relpath)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="utf-8") as f:
            f.write(text)

    def manifest(self, meta):
        with open(os.path.join(self.pkg, "BUILD.json"), "w", encoding="utf-8") as f:
            json.dump(meta, f)

    def problems(self):
        return ce.check(self.root, [self.out])[0]

    def test_a_row_and_its_build_json_agree(self):
        self.page(CUDA)
        self.script("rem nostroma-vision.exe is built here\n")
        self.manifest({"vision": "gpu", "vision_archs": "60;61;70;75;80;86;89"})
        self.assertEqual(self.problems(), [])

    def test_a_package_with_vision_none_is_a_text_only_build(self):
        self.page(CUDA)
        self.script("rem nostroma-vision.exe is built here; NOSTROMA_NO_VISION=1 skips it\n")
        self.manifest({"vision": "none"})
        self.assertEqual(self.problems(), [])

    def test_a_text_only_build_is_not_a_mismatch(self):
        self.page(CUDA)
        self.script("rem nostroma-vision.exe is built here\n")
        self.manifest({"archs": [120]})
        self.assertEqual(self.problems(), [])

    def test_a_row_that_says_none_and_a_package_with_a_reader(self):
        self.page("| `windows-x86_64` cuda, variant `cuda12` | `packaging/build_x.ps1` | `nostroma.exe`, "
                  "`BUILD.json`; no picture reader | notes |\n")
        self.script("rem the engine alone (NOSTROMA_NO_VISION=1)\n")
        self.manifest({"vision": "gpu"})
        problems = self.problems()
        self.assertEqual(len(problems), 1)
        self.assertIn("carries no picture reader", problems[0])
        self.assertIn("has `vision`", problems[0])

    def test_a_row_that_says_none_and_a_script_that_builds_one(self):
        self.page("| `windows-x86_64` hip | `packaging/build_x.ps1` | `nostroma.exe`, `BUILD.json`; no picture "
                  "reader | notes |\n")
        self.script("cp nostroma-vision.exe $STAGE/\n")
        problems = self.problems()
        self.assertEqual(len(problems), 1)
        self.assertIn("build one", problems[0])

    def test_a_row_without_system_libs_and_a_script_that_writes_them(self):
        self.page("| `linux-x86_64` hip | `packaging/build_x.ps1` | `nostroma`, `BUILD.json`; no picture "
                  "reader | notes |\n")
        self.script("python3 packaging/collect_libs.py --binary b --out $STAGE\n")
        problems = self.problems()
        self.assertEqual(len(problems), 1)
        self.assertIn("write one", problems[0])

    def test_system_libs_in_a_built_package(self):
        self.page("| `linux-x86_64` cuda, variant `cuda12` | `packaging/build_x.ps1` | "
                  "`nostroma`, `nostroma-vision`, `BUILD.json`, `SYSTEM-LIBS.txt` | notes |\n")
        self.script("rem nostroma-vision is built here\n--include SYSTEM-LIBS.txt\n")
        self.assertEqual(self.problems(), [])
        with open(os.path.join(self.pkg, "SYSTEM-LIBS.txt"), "w", encoding="utf-8") as f:
            f.write("libc.so.6\n")
        os.makedirs(os.path.join(self.out, "0.1.0-linux-x86_64-cuda-cuda12"))
        with open(os.path.join(self.out, "0.1.0-linux-x86_64-cuda-cuda12", "BUILD.json"), "w",
                  encoding="utf-8") as f:
            json.dump({"vision": "cpu"}, f)
        problems = self.problems()
        self.assertEqual(len(problems), 1)
        self.assertIn("has no such file", problems[0])

    def test_a_hand_written_build_json_is_read(self):
        self.page(PHOENIX)
        self.script("echo '{\"archs\": [\"gfx1103\"]}' > $STAGE/BUILD.json\n"
                    "python3 packaging/collect_libs.py --binary b --out $STAGE\n")
        self.assertEqual(self.problems(), [])
        self.pkg = os.path.join(self.out, "0.1.0-linux-x86_64-hip-gfx1103")
        os.makedirs(self.pkg)
        self.script("echo '{\"archs\": [\"gfx1103\"], \"vision\": \"gpu\"}' > $STAGE/BUILD.json\n"
                    "python3 packaging/collect_libs.py --binary b --out $STAGE\n")
        problems = self.problems()
        self.assertEqual(len(problems), 1)
        self.assertIn("carries no picture reader", problems[0])

    def test_the_row_parsing(self):
        self.page(HIP, PHOENIX)
        rows = ce.read_page(self.root)
        self.assertEqual([r.platform for r in rows], ["linux-x86_64", "linux-x86_64"])
        self.assertEqual([r.variant for r in rows], ["", "gfx1103"])
        self.assertEqual([r.readers for r in rows], ["readers", "none"])
        self.assertEqual([r.system_libs for r in rows], ["yes", "yes"])

    def section(self, text):
        with open(os.path.join(self.root, ce.PAGE), "a", encoding="utf-8") as f:
            f.write("\n" + ce.SECTION + "\n\n" + text + "\n")

    def test_the_paragraph_excepts_the_package_the_row_says_carries_none(self):
        self.page(PHOENIX)
        self.script("python3 packaging/collect_libs.py --binary b --out $STAGE\n")
        self.section("A HIP package of the feed carries two programs for pictures next to `nostroma` (`vision` in "
                     "its BUILD.json); the Radeon 780M package (`packaging/build_x.ps1`) carries neither, so "
                     "BUILD.json has no `vision` there.")
        self.assertEqual(self.problems(), [])

    def test_the_paragraph_that_claims_the_readers_for_every_hip_package(self):
        self.page(PHOENIX)
        self.script("python3 packaging/collect_libs.py --binary b --out $STAGE\n")
        self.section("A HIP package of the feed carries two programs for pictures next to `nostroma` (`vision` in "
                     "its BUILD.json).")
        problems = self.problems()
        self.assertEqual(len(problems), 1)
        self.assertIn("does not except", problems[0])
        self.assertIn("build_x.ps1", problems[0])

    def test_the_paragraph_that_includes_the_readers_for_every_hip_package(self):
        self.page(PHOENIX)
        self.script("python3 packaging/collect_libs.py --binary b --out $STAGE\n")
        self.section("A HIP package includes the readers next to `nostroma` (`vision` in its BUILD.json).")
        problems = self.problems()
        self.assertEqual(len(problems), 1)
        self.assertIn("does not except", problems[0])

    def test_the_paragraph_excepts_with_ships_no_readers(self):
        self.page(PHOENIX)
        self.script("python3 packaging/collect_libs.py --binary b --out $STAGE\n")
        self.section("A HIP package ships the readers next to `nostroma`; the Radeon 780M package "
                     "(`packaging/build_x.ps1`) ships no readers.")
        self.assertEqual(self.problems(), [])

    def test_the_paragraph_that_says_the_hip_packages_ship_no_readers(self):
        self.page(HIP)
        self.script("rem nostroma-vision is built here\n--include SYSTEM-LIBS.txt\n")
        self.section("HIP packages ship no readers; the engine answers text only.")
        problems = self.problems()
        self.assertEqual(len(problems), 1)
        self.assertIn("says no HIP package carries them", problems[0])

    def test_the_paragraph_that_names_no_hip_reader(self):
        self.page(HIP)
        self.script("rem nostroma-vision is built here\n--include SYSTEM-LIBS.txt\n")
        self.section("No HIP package carries a picture reader; the engine answers text only.")
        problems = self.problems()
        self.assertEqual(len(problems), 1)
        self.assertIn("says no HIP package carries them", problems[0])

    def test_a_row_that_names_a_script_which_is_not_there(self):
        self.page("| `windows-x86_64` cuda, variant `cuda12` | `packaging/build_x.ps1`, `packaging/no_such.sh` | "
                  "`nostroma.exe`, `BUILD.json`; no picture reader | notes |\n")
        self.script("rem the engine alone (NOSTROMA_NO_VISION=1)\n")
        problems = self.problems()
        self.assertEqual(len(problems), 1)
        self.assertIn("packaging/no_such.sh", problems[0])
        self.assertIn("is not in the checkout", problems[0])

    def test_a_row_that_names_the_sycl_reader_has_no_readers(self):
        self.page("| `windows-x86_64` cuda, variant `cuda12` | `packaging/build_x.ps1` | `nostroma.exe`, "
                  "`nostroma-vision-sycl.exe`, `BUILD.json`; no picture reader | notes |\n")
        self.script("rem the engine alone (NOSTROMA_NO_VISION=1)\n")
        self.manifest({"vision": "none"})
        self.assertEqual(self.problems(), [])

    def test_a_sycl_row_that_does_not_say(self):
        self.page("| `linux-x86_64` sycl | `packaging/build_x.ps1` | `nostroma`, libsycl, `BUILD.json` | notes |\n")
        self.script("rem the engine alone\n")
        problems = self.problems()
        self.assertEqual(len(problems), 1)
        self.assertIn("does not say", problems[0])

    def test_a_cuda_row_that_does_not_say(self):
        self.page("| `windows-x86_64` cuda, variant `cuda12` | `packaging/build_x.ps1` | `nostroma.exe`, "
                  "`BUILD.json` | notes |\n")
        self.script("rem nostroma-vision.exe is built here\n")
        problems = self.problems()
        self.assertEqual(len(problems), 1)
        self.assertIn("does not say", problems[0])

    def test_a_hip_row_that_does_not_say(self):
        self.page("| `linux-x86_64` hip | `packaging/build_x.ps1` | `nostroma`, `BUILD.json`, "
                  "`SYSTEM-LIBS.txt` | the same set as the other HIP packages |\n")
        self.script("python3 packaging/collect_libs.py --binary b --out $STAGE\n")
        problems = self.problems()
        self.assertEqual(len(problems), 1)
        self.assertIn("does not say", problems[0])

    def test_no_package_is_read_without_the_flag(self):
        self.page("| `windows-x86_64` cuda, variant `cuda12` | `packaging/build_x.ps1` | `nostroma.exe`, "
                  "`BUILD.json`; no picture reader | notes |\n")
        self.script("rem the engine alone (NOSTROMA_NO_VISION=1)\n")
        self.manifest({"vision": "gpu"})       # a build of this machine, against a row that says none
        self.assertEqual(ce.check(self.root, [])[0], [])
        problems = ce.check(self.root, [self.out])[0]
        self.assertEqual(len(problems), 1)
        self.assertIn("has `vision`", problems[0])

    def test_the_prose_that_names_package_engine_without_its_folder(self):
        self.page(CUDA)
        self.script("rem nostroma-vision.exe is built here\n")
        self.prose("Run `package_engine.py --verify` before you ship, and read its output.")
        problems = self.problems()
        self.assertEqual(len(problems), 1)
        self.assertIn("package_engine.py", problems[0])
        self.assertIn("write `packaging/package_engine.py`", problems[0])

    def test_the_prose_that_names_binary_deps_without_its_folder(self):
        self.page(CUDA)
        self.script("rem nostroma-vision.exe is built here\n")
        self.prose("Run `binary_deps.py` on the package folder before you sign it.")
        problems = self.problems()
        self.assertEqual(len(problems), 1)
        self.assertIn("binary_deps.py", problems[0])
        self.assertIn("write `packaging/binary_deps.py`", problems[0])

    def test_the_prose_with_the_folder_is_no_problem(self):
        self.page(CUDA)
        self.script("rem nostroma-vision.exe is built here\n")
        self.prose("Run `packaging/package_engine.py --verify`, then `packaging/binary_deps.py <folder>`.")
        self.assertEqual(self.problems(), [])

    def test_the_prose_of_a_page_outside_packaging_names_package_engine(self):
        self.page(CUDA)
        self.script("rem nostroma-vision.exe is built here\n")
        self.doc("docs/NOTES.md", "Run `package_engine.py --verify` before you ship.\n")
        problems = self.problems()
        self.assertEqual(len(problems), 1)
        self.assertIn("docs/NOTES.md:1", problems[0])
        self.assertIn("write `packaging/package_engine.py`", problems[0])

    def test_a_table_row_of_another_page_is_not_prose(self):
        self.page(CUDA)
        self.script("rem nostroma-vision.exe is built here\n")
        self.doc("docs/NOTES.md", "| `linux-x86_64` cuda | `package_engine.py` | notes |\n")
        self.assertEqual(self.problems(), [])

    def test_a_page_in_a_build_folder_is_not_read(self):
        self.page(CUDA)
        self.script("rem nostroma-vision.exe is built here\n")
        self.doc("build/harness-src/docs/NOTES.md", "Run `package_engine.py --verify` before you ship.\n")
        self.assertEqual(self.problems(), [])

    def test_the_summary_counts_the_md_pages_it_read(self):
        self.page(CUDA)
        self.script("rem nostroma-vision.exe is built here\n")
        self.doc("docs/NOTES.md", "Run `package_engine.py --verify` before you ship.\n")
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertEqual(ce.main(["--root", self.root]), 1)
        summary = out.getvalue().strip().splitlines()[-1]
        self.assertIn("1 problems in 1 rows of %s" % ce.PAGE.replace(os.sep, "/"), summary)
        self.assertIn("and 1 other .md pages", summary)

    def test_no_page_is_no_problem(self):
        self.assertEqual(self.problems(), [])


if __name__ == "__main__":
    unittest.main()
