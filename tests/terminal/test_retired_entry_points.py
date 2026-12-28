"""DeepSeek-V4.1-Flash-1214 is active again: Control, models, cfg_paths and serve accept it (no retirement refusal)."""
from __future__ import annotations

import contextlib
import hashlib
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from nostroma_control import cfg_paths, dsv41_family, models, retired, runtime  # noqa: E402
from nostroma_control.profiles import ProfileError  # noqa: E402


def sha(p: Path) -> str:
    return hashlib.sha256(p.read_bytes()).hexdigest()


def ds_install(d: Path, *, model_bytes: int = 3_000_000) -> tuple[Path, Path, Path]:
    """(config, model folder, pack) of a DeepSeek install as setup writes it."""
    models_dir = d / "data" / "models" / "deepseek41"
    models_dir.mkdir(parents=True)
    (models_dir / dsv41_family.build_file("GSQ-RCO-IQ1_S")).write_bytes(b"\0" * model_bytes)
    pack = d / "data" / "packs" / "deepseek"
    pack.mkdir(parents=True)
    (pack / "ds4.txt").write_text(f"format gguf\nmodel_dir {models_dir}\n", encoding="utf-8")
    cfg = {"exe": "component:nostroma-dsv41", "args": ["--model", str(models_dir / dsv41_family.build_file("GSQ-RCO-IQ1_S")),
                                                     "--max-context", "131072", "--eos", "1"], "cwd": str(d),
           "tokenizer": str(pack / "tokenizer"), "model_name": "deepseek-v4.1-flash-gsq-rco-iq1_s", "arch": "deepseek41", "port": 8080}
    path = d / "nostroma-deepseek-v4.1-flash-gsq-rco-iq1_s.json"
    path.write_text(json.dumps(cfg, indent=2), encoding="utf-8")
    return path, models_dir, pack


class UnretiredEntryPoints(unittest.TestCase):
    def test_runtime_does_not_refuse_deepseek41(self):
        with tempfile.TemporaryDirectory() as d:
            path, _m, _p = ds_install(Path(d))
            profile = {"schema_version": 1, "id": "ds-1214", "source_config": str(path), "overrides": {}}
            with mock.patch.object(runtime.profiles, "load", return_value=(profile, "0" * 16)):
                runtime._refuse_deepseek("ds-1214")        # no error

    def test_models_inspect_does_not_mark_deepseek_retired(self):
        with tempfile.TemporaryDirectory() as d:
            path, _m, _p = ds_install(Path(d))
            before = sha(path)
            out = models.inspect("deepseek-v4.1-flash-gsq-rco-iq1_s", override=d)["model"]
            self.assertNotEqual(out["component_status"], "retired")
            self.assertNotIn("retired", out)
            self.assertEqual(out.get("name"), "deepseek-v4.1-flash-gsq-rco-iq1_s")
            self.assertEqual(sha(path), before)

    def test_models_import_of_deepseek_files_is_not_refused_as_retired(self):
        with tempfile.TemporaryDirectory() as d:
            _c, models_dir, _p = ds_install(Path(d))
            try:
                models.plan_import(str(models_dir))
            except ProfileError as caught:
                self.assertNotIn("no longer runs DeepSeek", str(caught))
                self.assertNotIn("These are DeepSeek model files", str(caught))

    def test_cfg_paths_repairs_a_deepseek_config(self):
        with tempfile.TemporaryDirectory() as d:
            path, _m, _p = ds_install(Path(d))
            notes, problems = cfg_paths.repair([path])
            self.assertEqual((notes, problems), ([], []))  # a valid config is not refused or rewritten

    def test_serve_kind_accepts_deepseek41(self):
        from serve import dsv41_kind
        cfg = {"exe": "component:nostroma-dsv41", "args": ["--model", "/m/shard.gguf"], "arch": "deepseek41"}
        self.assertTrue(dsv41_kind.is_dsv41(cfg))
        self.assertTrue(dsv41_kind.is_dsv41({"exe": "/x/components/shapes/dsv41/engine/0.1.94/nostroma-dsv41.exe", "args": []}))
        self.assertFalse(dsv41_kind.is_dsv41({"exe": "/x/nostroma", "args": ["--model", "/m/q.gguf"], "arch": "qwen3next"}))

    def test_retired_is_a_harmless_shim(self):
        for w in ("deepseek41", "DeepSeek", "DeepSeek-V4.1-Flash-1214", "GSQ-RCO-IQ1_S", "UD-Q8_K_XL"):
            self.assertFalse(retired.is_name(w), w)
        self.assertIsNone(retired.config_reason({"exe": "component:nostroma-dsv41", "args": ["--model", "/m/a.gguf"], "arch": "deepseek41"}))
        self.assertEqual(dsv41_family.resolve_build("GSQ-RCO-IQ1_S"), "GSQ-RCO-IQ1_S")
        self.assertEqual(dsv41_family.resolve_build("1.5"), "GSQ-RCO-IQ1_S")
        # helpers kept for old callers
        self.assertEqual(retired.read_config(Path(__file__)), None)
        self.assertIsNone(retired.folder_reason(Path(__file__)))
        self.assertEqual(retired.left_as_is("x"), "x: retired model, left as it is.")


if __name__ == "__main__":
    unittest.main()
