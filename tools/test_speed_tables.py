#!/usr/bin/env python3
"""The speed tables are written from matrix.json and the check notices a stale page."""
import contextlib
import io
import json
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import speed_tables  # noqa: E402


def row(model, tier, prefill, decode, exit_code=0):
    return {"model": model, "tier": tier, "prefill_tok_s": prefill, "decode_tok_s": decode, "exit": exit_code}


CURRENT = [
    row("Q2_0", "1k", 100.4, 10.04), row("Q2_0", "4k", 200.4, 20.04),
    row("Q2_0", "32k", 1000.4, 30.04), row("Q2_0", "64k", 900.4, 40.04),
    row("Q2_0", "128k", 800.4, 50.04),
    row("IQ2_XS", "1k", 90.4, 9.04), row("IQ2_XS", "4k", 190.4, 19.04),
    row("IQ2_XS", "32k", 990.4, 29.04), row("IQ2_XS", "64k", 890.4, 39.04),
    row("IQ2_XS", "128k", 790.4, 49.04),
    row("IQ3_XXS", "1k", 80.4, 8.04), row("IQ3_XXS", "4k", 180.4, 18.04),
    row("IQ3_XXS", "32k", 980.4, 28.04), row("IQ3_XXS", "64k", 880.4, 38.04),
    row("IQ3_XXS", "128k", 780.4, 48.04),
    row("IQ3_S", "1k", 70.4, 7.04), row("IQ3_S", "4k", 170.4, 17.04),
    row("IQ3_S", "32k", 970.4, 27.04), row("IQ3_S", "64k", 870.4, 37.04),
    row("IQ3_S", "128k", 770.4, 47.04),
    row("Coder", "1k", 110.4, 11.04), row("Coder", "4k", 210.4, 21.04),
    row("Coder", "32k", 1010.4, 31.04), row("Coder", "64k", 910.4, 41.04),
    row("Coder", "128k", 810.4, 45.04),
]
HISTORY_0122 = [row("Q2_0", "262k", 1303.83, 61.12), row("IQ2_XS", "262k", 1180.58, 54.68)]
HISTORY_0114 = [row("Q2_0", "262k", 966.84, 60.3), row("IQ2_XS", "262k", 886.2, 52.83)]
HISTORY_CODER = [row("CODER", "262k", 1033.91, 42.8)]

PAGES = {
    "docs/DETAILS.md": """# Details

### Prompt processing (tokens/s)

<!-- speed:prompt:begin -->
stale prompt
<!-- speed:prompt:end -->

### Output (tokens/s)

<!-- speed:output:begin -->
stale output
<!-- speed:output:end -->
""",
    "README.md": """# Nostroma

<!-- speed:readme:begin -->
stale readme
<!-- speed:readme:end -->
""",
}


def write_json(path, rows):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(rows, f)


class SpeedTablesTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = self.tmp.name
        bench = os.path.join(self.root, "bench", "results")
        write_json(os.path.join(bench, "2026-09-29-speed-0126", "matrix.json"), CURRENT)
        write_json(os.path.join(bench, "2026-09-29-speed-0122", "matrix.json"), HISTORY_0122)
        write_json(os.path.join(bench, "2026-09-28-speed-0114", "matrix.json"), HISTORY_0114)
        write_json(os.path.join(bench, "2026-09-28-coder", "matrix.json"), HISTORY_CODER)
        for rel, text in PAGES.items():
            path = os.path.join(self.root, rel)
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "w", encoding="utf-8") as f:
                f.write(text)

    def tearDown(self):
        self.tmp.cleanup()

    def page(self, rel):
        with open(os.path.join(self.root, rel), encoding="utf-8") as f:
            return f.read()

    def test_prompt_table_marks_only_the_262k_cells(self):
        tables = speed_tables.tables(self.root)
        self.assertIn("| **Q2_0** | 100 | 200 | 1,000 | 900 | 800 | 1,304† |", tables["prompt"])
        self.assertIn("| **IQ2_XS** | 90 | 190 | 990 | 890 | 790 | 1,181*† |", tables["prompt"])
        self.assertIn("| **Coder** | 110 | 210 | 1,010 | 910 | 810 | 1,034** |", tables["prompt"])
        self.assertIn("| **IQ3_S** | 70 | 170 | 970 | 870 | 770 | - |", tables["prompt"])

    def test_output_table_uses_the_014_run_and_its_mark(self):
        tables = speed_tables.tables(self.root)
        self.assertIn("| **Q2_0** | 10.0 | 20.0 | 30.0 | 40.0 | 50.0 | 60.3† |", tables["output"])
        self.assertIn("| **IQ2_XS** | 9.0 | 19.0 | 29.0 | 39.0 | 49.0 | 52.8† |", tables["output"])
        self.assertIn("| **Coder** | 11.0 | 21.0 | 31.0 | 41.0 | 45.0 | 42.8† |", tables["output"])

    def test_readme_table_reads_the_current_runs(self):
        tables = speed_tables.tables(self.root)
        self.assertIn("| Size | Reads a 32K prompt (tokens/s) | Reads a 128K prompt (tokens/s) | Writes a short answer (tokens/s) | Writes at 128K (tokens/s) |",
                      tables["readme"])
        self.assertIn("| Q2_0 | 1,000 | 800 | 10.0 | 50.0 |", tables["readme"])
        self.assertIn("| Coder | 1,010 | 810 | 11.0 | 45.0 |", tables["readme"])

    def test_write_then_check_passes_and_stale_pages_fail(self):
        self.assertTrue(speed_tables.check_pages(self.root), "stale pages must fail")
        speed_tables.write_pages(self.root)
        self.assertEqual(speed_tables.check_pages(self.root), [])

        path = os.path.join(self.root, "README.md")
        text = self.page("README.md").replace("| Q2_0 | 1,000 | 800 |", "| Q2_0 | 999 | 800 |")
        with open(path, "w", encoding="utf-8") as f:
            f.write(text)
        problems = speed_tables.check_pages(self.root)
        self.assertTrue(any("README.md" in problem and "readme speed block is out of date" in problem for problem in problems),
                        problems)

    def test_missing_marker_fails(self):
        path = os.path.join(self.root, "README.md")
        with open(path, "w", encoding="utf-8") as f:
            f.write("# Nostroma\n")
        problems = speed_tables.check_pages(self.root)
        self.assertTrue(any("README.md" in problem and "markers are missing" in problem for problem in problems), problems)

    def test_cli_check_returns_one_on_a_stale_page(self):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = speed_tables.main(["--check", "--root", self.root])
        self.assertEqual(code, 1)
        self.assertIn("FAIL README.md", out.getvalue())

        speed_tables.write_pages(self.root)
        with contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(speed_tables.main(["--check", "--root", self.root]), 0)


if __name__ == "__main__":
    unittest.main()
