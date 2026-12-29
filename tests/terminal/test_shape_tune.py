"""A model-shape engine has no tunable settings: `nostroma tune auto` reports that without measuring anything."""

from __future__ import annotations

import argparse
import contextlib
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from nostroma_cli import tune_commands  # noqa: E402
from nostroma_control import autotune, shape_engine  # noqa: E402


def shape_args(target: str, status_file: str) -> argparse.Namespace:
    return argparse.Namespace(
        target=target, mode="quick", goal="speed", leave_ram=0, use="chat",
        allow_small_differences=False, allow_not_repeatable=False, minutes=None,
        no_save=False, name=None, gpu_lock=None, no_quiet_check=False,
        serve_dir=None, work_dir=None, status_file=status_file, boot_timeout=60.0, output="json",
    )


class ShapeConfigTest(unittest.TestCase):
    def test_a_shape_reference_or_shape_path_is_recognised_and_other_engines_are_not(self):
        self.assertEqual(shape_engine.config_shape({"exe": "component:nostroma-nostra1-tiny"}), "nostra1_tiny")
        self.assertEqual(shape_engine.config_shape({"exe": "component:nostroma-dsv41"}), "dsv41")
        self.assertEqual(shape_engine.config_shape(
            {"exe": r"C:\Nostroma\components\shapes\q4_lite\engine\0.1.0-win-cuda\nostroma.exe"}), "q4_lite")
        self.assertIsNone(shape_engine.config_shape({"exe": "component:nostroma-engine"}))
        self.assertIsNone(shape_engine.config_shape({"exe": "component:nostroma-control"}))
        self.assertIsNone(shape_engine.config_shape(
            {"exe": r"C:\Nostroma\components\engine\0.1.62-win-cuda\nostroma.exe"}))
        self.assertIsNone(shape_engine.config_shape({}))
        self.assertIsNone(shape_engine.config_shape(None))


class ShapeAutoTuneTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="nostroma-shape-tune-")
        self.addCleanup(self.tmp.cleanup)
        self.dir = Path(self.tmp.name)

    def config(self, exe: str) -> Path:
        path = self.dir / "nostroma-nostra1-tiny-q8_0.json"
        path.write_text(json.dumps({
            "exe": exe, "tokenizer": "tokenizer.json", "arch": "nostra1",
            "args": ["--native", "nostra1-tiny.gguf", "--max-context", "4096"],
        }), encoding="utf-8")
        return path

    def test_auto_reports_not_tunable_without_starting_a_worker(self):
        path = self.config("component:nostroma-nostra1-tiny")
        status = self.dir / "status.json"
        out = io.StringIO()
        with mock.patch("nostroma_control.tune_session.WorkerSession", side_effect=AssertionError("must not measure")):
            with contextlib.redirect_stdout(out):
                rc = tune_commands.auto(shape_args(str(path), str(status)))
        self.assertEqual(rc, 0)
        answer = json.loads(out.getvalue())
        self.assertTrue(answer["ok"])
        result = answer["result"]
        self.assertEqual((result["outcome"], result["code"], result["reason_code"]),
                         ("not_tunable", "not_tunable", "shape_engine"))
        self.assertIsNone(result["preset"])
        self.assertIn("no settings to tune", result["message"])
        saved = json.loads(status.read_text(encoding="utf-8"))
        self.assertEqual(saved["state"], "done")
        self.assertEqual(saved["result"]["code"], "not_tunable")

    def test_finalize_keeps_the_not_tunable_code(self):
        result = autotune.TuneResult(outcome="not_tunable", reason_code="shape_engine")
        autotune.Tuner.finalize(result)
        self.assertEqual((result.code, result.reason_code), ("not_tunable", "shape_engine"))


if __name__ == "__main__":
    unittest.main()
