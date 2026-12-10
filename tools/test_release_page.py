"""The notes and the checklist, written from the release's own files (tools/release_page.py). No network and no
RELEASE folder: a release is a temporary folder with its files, its SHA256SUMS.txt and its feed."""
import contextlib
import io
import json
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import release_page as rp  # noqa: E402

APP = "Nostroma-0.2.16-windows-x64-setup.exe"
CONTROL = "nostroma-control-0.1.62-windows-x86_64.zip"
ENGINE = "nostroma-engine-0.1.62-windows-x86_64-cuda-cuda13.tar.gz"
SIZES = {APP: 11, APP + ".sig": 2, CONTROL: 7, CONTROL + ".sig": 3, ENGINE: 13, "install.ps1": 5}
SHA = {name: chr(ord("a") + index) * 64 for index, name in enumerate(sorted(SIZES))}


def manifest(**over):
    base = {"tag": "v0.2.16", "product_version": "0.2.16", "control_version": "0.1.62", "engine_version": "0.1.62",
            "assets": sorted(SIZES) + ["SHA256SUMS.txt"]}
    base.update(over)
    return base


def feed(**over):
    """What build-feed writes for the files above: the app, the Control package and one engine."""
    doc = {
        "app": {"version": "0.2.16", "platforms": {"windows-x86_64": {
            "url": "https://github.com/earenbaz80/Nostroma/releases/download/v0.2.16/" + APP,
            "size": SIZES[APP], "sha256": SHA[APP]}}},
        "control": {"version": "0.1.62", "packages": [{
            "platform": "windows-x86_64", "url": CONTROL, "size": SIZES[CONTROL], "sha256": SHA[CONTROL]}]},
        "engine": {"packages": [{
            "platform": "windows-x86_64", "backend": "cuda", "variant": "cuda13", "version": "0.1.62",
            "url": ENGINE, "size": SIZES[ENGINE], "sha256": SHA[ENGINE]}]},
    }
    doc.update(over)
    return doc


TABLE = (
    "## The assets\n"
    "\n"
    "| Asset | Made by | Notes | In 0.2.16 |\n"
    "| --- | --- | --- | --- |\n"
    "| `%s`, `%s.sig` | `packaging/feed_tool.py build-feed` | The feed | yes |\n"
    "| `install.sh`, `install.ps1` | Copies of `packaging/install.sh` | | `install.ps1` only |\n"
    "| `Nostroma-<product version>-linux-x86_64.AppImage` | `npx tauri build` | | no: 0.2.17 |\n"
    "\n"
    "`build-feed` also writes `RELEASE/app/latest.json`.\n"
) % (CONTROL, CONTROL)


def files_of(sizes=SIZES, sums=None):
    """The published files as the tool reads them, for the feed tests."""
    return [{"name": name, "size": sizes[name], "sha256": SHA[name]} for name in sorted(sizes)]


class ARelease(unittest.TestCase):
    """A release folder with the files above: the upload with its sums, and the feed."""

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = tmp.name
        self.upload = os.path.join(self.root, "upload")
        os.makedirs(self.upload)

    def put(self, sizes=None, sums=None, feed_doc=None):
        sizes = SIZES if sizes is None else sizes
        for name, size in sizes.items():
            with open(os.path.join(self.upload, name), "wb") as handle:
                handle.truncate(size)                      # a file of that size, without writing the bytes
        lines = sums if sums is not None else ["%s  %s" % (SHA[name], name) for name in sizes]
        with open(os.path.join(self.upload, "SHA256SUMS.txt"), "w", encoding="utf-8", newline="\n") as handle:
            handle.write("\n".join(lines) + "\n")
        with open(os.path.join(self.root, "nostroma-feed.json"), "w", encoding="utf-8") as handle:
            json.dump(feed() if feed_doc is None else feed_doc, handle)
        return self.upload


class TheFiles(ARelease):
    def test_the_files_are_the_folder_and_its_sums(self):
        files, problems = rp.published(self.put(), rp.sums_of(self.upload))
        self.assertEqual(problems, [])
        self.assertEqual([item["name"] for item in files], sorted(list(SIZES) + ["SHA256SUMS.txt"]))
        self.assertEqual({item["name"]: item["size"] for item in files if item["name"] in SIZES}, SIZES)
        self.assertEqual(files[0]["sha256"], SHA[files[0]["name"]])
        self.assertEqual([item["name"] for item in files if item["name"] == "SHA256SUMS.txt"], ["SHA256SUMS.txt"],
                         "the sums file is part of the release, and is listed once")
        self.assertEqual(len(rp.published(self.put(sums=["%s  %s" % (SHA[APP], APP), "%s  SHA256SUMS.txt" % ("0" * 64)]),
                                          rp.sums_of(self.upload))[0]), 2, "the sums file was listed twice")

    def test_a_file_the_sums_do_not_list_and_a_name_the_folder_does_not_have_are_problems(self):
        upload = self.put(sums=["%s  %s" % (SHA[APP], APP), "%s  gone.bin" % ("0" * 64)])
        files, problems = rp.published(upload, rp.sums_of(upload))
        self.assertEqual([item["name"] for item in files], [APP, "SHA256SUMS.txt"])
        self.assertTrue(any("gone.bin" in problem for problem in problems), problems)
        self.assertTrue(any("does not list it" in problem for problem in problems), problems)

    def test_a_folder_without_sums_is_not_a_release(self):
        self.assertIsNone(rp.sums_of(os.path.join(self.root, "nothing-here")))

    def test_the_block_is_the_table_with_the_sizes_and_the_hashes(self):
        block = rp.files_block([{"name": APP, "size": 112064846, "sha256": "b" * 64},
                                {"name": "install.ps1", "size": 14651, "sha256": "c" * 64}])
        self.assertTrue(block.startswith(rp.BEGIN + "\n"))
        self.assertTrue(block.endswith("\n" + rp.END))
        self.assertIn("| `%s` | 112,064,846 | `%s` |" % (APP, "b" * 64), block)
        self.assertIn("| `install.ps1` | 14,651 |", block)
        self.assertEqual(len(block.splitlines()), 6)


class TheFeed(unittest.TestCase):
    def test_a_feed_that_agrees_with_the_files_is_no_problem(self):
        self.assertEqual(rp.feed_problems(manifest(), feed(), files_of()), [])

    def test_a_feed_that_disagrees_is_a_problem(self):
        wrong = feed()
        wrong["control"]["version"] = "0.1.61"
        wrong["engine"]["packages"][0]["size"] = SIZES[ENGINE] + 1
        wrong["engine"]["packages"][0]["sha256"] = "0" * 64
        problems = "\n".join(rp.feed_problems(manifest(), wrong, files_of()))
        self.assertIn("the feed has the Control package", problems)
        self.assertIn("0.1.61", problems)
        self.assertIn("the feed says %d B, the file is %d B" % (SIZES[ENGINE] + 1, SIZES[ENGINE]), problems)
        self.assertIn("the feed says sha256 %s" % ("0" * 64), problems)
        self.assertNotIn("asset list does not", problems)

    def test_an_engine_the_release_does_not_carry_is_a_problem(self):
        wrong = feed()
        wrong["engine"]["packages"][0]["url"] = "nostroma-engine-0.1.62-linux-x86_64-cuda-cuda13.tar.gz"
        problems = "\n".join(rp.feed_problems(manifest(), wrong, files_of()))
        self.assertIn("asset list does not", problems)
        self.assertIn("does not list it in SHA256SUMS.txt", problems)

    def test_an_app_that_is_a_different_version_is_a_problem(self):
        wrong = feed()
        wrong["app"]["version"] = "0.2.15"
        self.assertIn("0.2.15", "\n".join(rp.feed_problems(manifest(), wrong, files_of())))

    def test_the_app_entry_is_named_from_its_url(self):
        self.assertEqual([entry["name"] for entry in rp.feed_entries(feed()) if entry["kind"] == "app"], [APP])


class TheBlockOnAPage(unittest.TestCase):
    def test_it_is_added_at_the_end_of_its_section_and_stays_there(self):
        page = "# Notes\n\n## What this release contains\n\n- one file\n\n## What was measured\n\n- 37 tokens\n"
        block = rp.files_block([{"name": APP, "size": 11, "sha256": "a" * 64}])
        once, problems = rp.put_block(page, block, rp.NOTES_ANCHOR)
        self.assertEqual(problems, [])
        self.assertLess(once.index(rp.END), once.index("## What was measured"))
        self.assertIn("- one file", once)
        twice, _ = rp.put_block(once, block, rp.NOTES_ANCHOR)
        self.assertEqual(twice, once, "a second write changed the page")

    def test_the_full_release_heading_is_accepted(self):
        page = "# Notes\n\n## What this release contains\n\n- one file\n\n## What was measured\n\n- 37 tokens\n"
        block = rp.files_block([{"name": APP, "size": 11, "sha256": "a" * 64}])
        once, problems = rp.put_block(page, block, rp.NOTES_ANCHOR)
        self.assertEqual(problems, [])
        self.assertLess(once.index(rp.END), once.index("## What was measured"))
        self.assertIn("- one file", once)
        twice, _ = rp.put_block(once, block, rp.NOTES_ANCHOR)
        self.assertEqual(twice, once, "a second write changed the page")

    def test_the_page_keeps_its_line_endings(self):
        page = "# Notes\r\n\r\n## What this release contains\r\n\r\n- one\r\n"
        block = rp.files_block([{"name": APP, "size": 11, "sha256": "a" * 64}])
        once, _ = rp.put_block(page, block, rp.NOTES_ANCHOR)
        self.assertEqual(once.replace("\r\n", "").count("\n"), 0, "a line ending is not CRLF")
        self.assertEqual(rp.put_block(once, block, rp.NOTES_ANCHOR)[0], once)

    def test_a_page_without_the_section_or_with_an_unclosed_block_is_a_problem(self):
        block = rp.files_block([])
        self.assertTrue(rp.put_block("# Notes\n", block, rp.NOTES_ANCHOR)[1])
        unclosed = "# Notes\n\n## What this release contains\n\n" + rp.BEGIN + "\n| a |\n"
        self.assertTrue(rp.put_block(unclosed, block, rp.NOTES_ANCHOR)[1])

    def test_a_wrong_number_is_reported_as_a_different_line(self):
        block = rp.files_block([{"name": APP, "size": 11, "sha256": "a" * 64}])
        page = "# Notes\n\n## What this release contains\n\n" + block + "\n"
        wrong = page.replace("| 11 |", "| 12 |")
        desired, _ = rp.put_block(wrong, block, rp.NOTES_ANCHOR)
        self.assertNotEqual(desired, wrong)
        self.assertIn("| 11 |", rp.first_difference(wrong, desired))
        self.assertEqual(rp.put_block(page, block, rp.NOTES_ANCHOR)[0], page)


class TheAssetColumn(unittest.TestCase):
    def rewrite(self, text, names=None, version="0.2.16"):
        return rp.rewrite_assets(text, sorted(SIZES) if names is None else names, version)

    def test_yes_yes_with_the_names_and_no(self):
        text, problems = self.rewrite(TABLE)
        self.assertEqual(problems, [])
        self.assertIn("| `%s`, `%s.sig` | `packaging/feed_tool.py build-feed` | The feed | yes |"
                      % (CONTROL, CONTROL), text)
        self.assertIn("| `install.sh`, `install.ps1` | Copies of `packaging/install.sh` | | yes: `install.ps1` |", text)
        self.assertIn("| `Nostroma-<product version>-linux-x86_64.AppImage` | `npx tauri build` | | no |", text)
        self.assertIn("| Asset | Made by | Notes | In 0.2.16 |", text)
        self.assertIn("`build-feed` also writes", text, "the text after the table was lost")

    def test_a_second_write_changes_nothing(self):
        once, _ = self.rewrite(TABLE)
        twice, _ = self.rewrite(once)
        self.assertEqual(twice, once)

    def test_a_wrong_answer_is_reported_as_a_different_line(self):
        once, _ = self.rewrite(TABLE)
        wrong = once.replace("| The feed | yes |", "| The feed | no |")
        desired, _ = self.rewrite(wrong)
        difference = rp.first_difference(wrong, desired)
        self.assertIn("line", difference)
        self.assertIn("yes", difference)

    def test_a_checklist_without_the_table_is_a_problem(self):
        self.assertTrue(self.rewrite("# nothing here\n")[1])

    def test_the_row_stands_for_the_names_it_lists(self):
        self.assertEqual(rp.row_names("`a.json`, `a.json.sig`"), ["a.json", "a.json.sig"])
        self.assertEqual(rp.row_names("`Nostroma-<product version>-windows-x64-setup.exe` (+ `.sig`)"),
                         ["Nostroma-<product version>-windows-x64-setup.exe",
                          "Nostroma-<product version>-windows-x64-setup.exe.sig"])
        self.assertTrue(rp.name_regex("nostroma-control-<control version>-<platform>.tar.gz").fullmatch(CONTROL))

    def test_a_version_in_the_header_is_written_from_the_release(self):
        text, _ = rp.rewrite_assets(TABLE.replace("In 0.2.16", "In 0.2.15"), sorted(SIZES), "0.2.16")
        self.assertIn("| In 0.2.16 |", text)
        self.assertNotIn("In 0.2.15", text)


class TheRealPages(unittest.TestCase):
    def test_the_notes_and_the_checklist_agree_with_the_release_in_the_tree(self):
        if rp.sums_of(os.path.join(rp.DEFAULT_RELEASE, "upload")) is None:
            self.skipTest("no RELEASE/upload/SHA256SUMS.txt in this tree: nothing was assembled here")
        with contextlib.redirect_stdout(io.StringIO()) as out:
            code = rp.main(["--check"])
        self.assertEqual(code, 0, out.getvalue())


if __name__ == "__main__":
    unittest.main()
