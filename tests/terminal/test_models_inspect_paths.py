"""`nostroma models inspect` said `Components: 11, issues: 6` and named none of them.

A run config that kept the old name of the models folder (renamed from `Strata Models` to `Nostroma Models`) showed as
`missing_or_invalid` with no line saying which path was stale, so the folder name was invisible in every output.
"""

from __future__ import annotations

import contextlib
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))


class InspectNamesTheMissingPaths(unittest.TestCase):
    """One run config whose pack and both GGUF shards point at a folder that no longer exists."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.install = self.root / "install"
        self.install.mkdir()
        self.engine = self.root / "engine" / "nostroma"
        self.engine.parent.mkdir()
        self.engine.write_text("x", encoding="utf-8")
        self.engine.chmod(0o700)
        self.tokenizer = self.root / "pack" / "tokenizer"       # present, so only the model paths are missing
        self.tokenizer.mkdir(parents=True)
        for name in ("vocab.json", "merges.txt", "token_type.json"):
            (self.tokenizer / name).write_text("{}", encoding="utf-8")
        self.old = self.root / "Strata Models"
        self.new = self.root / "Nostroma Models"
        (self.new / "packs").mkdir(parents=True)
        self.pack = self.old / "packs" / "iq3_s"
        self.shard = self.old / "models" / "IQ3_S" / "Qwen3.8-Flash-Next-IQ3_S-00001-of-00002.gguf"
        self.ple = self.old / "models" / "IQ3_S" / "Qwen3.8-Flash-Next-IQ3_S-00002-of-00002.gguf"
        config = {"exe": str(self.engine), "tokenizer": str(self.tokenizer), "cwd": str(self.root),
                  "args": ["--pack", str(self.pack), "--native", str(self.shard), "--ple-gguf", str(self.ple),
                           "--max-context", "32768"],
                  "model_name": "qwen3.8-flash-next-iq3_s", "port": 8095}
        self.config = self.install / "nostroma-iq3_s.json"
        self.config.write_text(json.dumps(config), encoding="utf-8")

    def test_each_issue_carries_the_path_the_config_asks_for(self):
        from nostroma_control import models
        issues = models.inspect("iq3_s", str(self.install))["components"]["issues"]
        self.assertEqual([(issue["component"], issue["path"]) for issue in issues],
                         [("pack", str(self.pack)), ("native", str(self.shard)), ("ple-gguf", str(self.ple))])
        self.assertEqual([issue["kind"] for issue in issues], ["directory", "file", "file"])

    def test_a_scaled_path_names_the_file_without_its_scale(self):
        from nostroma_control import models
        vector = self.old / "vectors" / "tone.bin"
        config = json.loads(self.config.read_text(encoding="utf-8"))
        config["args"] += ["--control-vector-scaled", f"{vector}:1.5"]
        self.config.write_text(json.dumps(config), encoding="utf-8")
        issues = models.inspect("iq3_s", str(self.install))["components"]["issues"]
        self.assertEqual([(i["component"], i["path"], i["kind"], i["reason"])
                          for i in issues if i["component"] == "control-vector-scaled"],
                         [("control-vector-scaled", str(vector), "file", "file not found")])

    def test_an_empty_engine_file_says_it_is_empty(self):
        from nostroma_cli import cli
        self.engine.write_bytes(b"")
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = cli.main(["models", "inspect", "iq3_s", "--install-dir", str(self.install)])
        text = out.getvalue()
        self.assertEqual(code, 0, text)
        self.assertIn(f"engine  {self.engine}  (file is empty)", text)
        self.assertNotIn(f"engine  {self.engine}  (folder not found)", text)

    def test_the_human_output_names_the_stale_folder(self):
        from nostroma_cli import cli
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = cli.main(["models", "inspect", "iq3_s", "--install-dir", str(self.install)])
        text = out.getvalue()
        self.assertEqual(code, 0, text)
        self.assertIn(str(self.config), text)
        self.assertIn(f"pack  {self.pack}  (folder not found)", text)
        self.assertIn(f"native  {self.shard}  (file not found)", text)
        self.assertIn(f"ple-gguf  {self.ple}  (file not found)", text)
        self.assertNotIn(str(self.tokenizer), text)


if __name__ == "__main__":
    unittest.main()
