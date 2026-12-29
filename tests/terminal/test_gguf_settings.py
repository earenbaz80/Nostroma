"""Phase 1.5: generic run configs, profiles, settings, entries and removal."""

from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
import stat
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from tests.terminal._gguf_fixtures import sha256_file, write_gguf
from nostroma_control import gguf_library, profiles
from nostroma_control.gguf_catalog import GGUFError


class SettingsTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.data = self.root / "data"
        self.models = self.root / "models"
        self.profile_dir = self.root / "profiles"
        patch = mock.patch.dict(os.environ, {
            "NOSTROMA_DATA_DIR": str(self.data),
            "NOSTROMA_MODELS_DIR": str(self.models),
            "NOSTROMA_PROFILE_DIR": str(self.profile_dir),
        })
        patch.start()
        self.addCleanup(patch.stop)

    def local_model(self, name="Model-Q4_K_M.gguf", folder=None, **kwargs) -> dict:
        path = write_gguf((folder or self.root / "source") / name, **kwargs)
        return gguf_library.add_local(path)

    def write(self, record, **kwargs):
        return gguf_library.write_run_config(record, data_dir=self.data, models_dir=self.models, **kwargs)

    def download_record(self, model_id="gguf-fake-12345678", folder_name="Fake-Q4_K_M.gguf"):
        folder = self.models / "gguf" / model_id
        folder.mkdir(parents=True, exist_ok=True)
        path = write_gguf(folder / folder_name)
        size = path.stat().st_size
        record = {
            "schema_version": 1, "id": model_id, "source": "download",
            "repo": "owner/repo", "commit": "a" * 40, "revision": "a" * 40,
            "group_key": "Fake-Q4_K_M", "quant": "Q4_K_M", "title": "owner/repo · Q4_K_M",
            "license": None, "files": [{"path": f"{model_id}/{folder_name}", "name": folder_name,
                                          "size": size, "sha256": sha256_file(path)}],
            "total_bytes": size, "created": "2026-12-28T00:00:00Z", "status": "usable", "loadable": True,
            "reason": None, "context_length": 8192, "declared_context_length": 32768, "architecture": "qwen2",
            "block_count": 28, "embedding_length": 3584, "head_count": 28, "head_count_kv": 4,
            "key_length": 128, "value_length": 128, "file_type": 15, "text_only": True,
        }
        return gguf_library.save_record(record, data_dir=self.data)

    def test_write_run_config_and_profile_use_only_generic_fields(self):
        record = self.local_model()
        config = self.write(record, backend="cuda", gpu_layers=20, context=4096)
        run_path = gguf_library.run_config_path(record["id"], data_dir=self.data)
        self.assertEqual(run_path, self.data / "gguf" / "runs" / f"{record['id']}.json")
        self.assertTrue(run_path.is_file())
        disk = json.loads(run_path.read_text(encoding="utf-8"))
        self.assertEqual(disk["arch"], "gguf")
        self.assertEqual(disk["exe"], "component:nostroma-gguf")
        self.assertEqual(disk["backend"], "cuda")
        self.assertEqual(disk["model_name"], record["title"])
        self.assertEqual(disk["tokenizer"], str(Path(record["files"][0]["path"])))
        self.assertEqual(disk["model_path"], str(Path(record["files"][0]["path"])))
        self.assertEqual(disk["context_length"], 4096)
        self.assertEqual(disk["gpu_layers"], 20)
        self.assertIsNone(disk["repo"])
        self.assertIsNone(disk["revision"])
        self.assertIsNone(disk["group_key"])
        self.assertIsInstance(disk["args"], list)
        self.assertIn("--ctx-size", disk["args"])
        self.assertNotIn("engine_version", disk)
        self.assertEqual(set(disk), {"arch", "exe", "backend", "model_name", "args", "tokenizer",
                                     "context_length", "model_path", "gpu_layers", "repo", "revision",
                                     "group_key", "quant"})
        self.assertEqual(gguf_library.read_run_config(record["id"], data_dir=self.data), disk)
        self.assertEqual(gguf_library.validate_run_config(disk, record=record), disk)
        profile_path = self.profile_dir / f"{record['id']}.json"
        self.assertTrue(profile_path.is_file())
        saved, _revision = profiles.load(record["id"])
        self.assertEqual(saved["id"], record["id"])
        self.assertEqual(saved["source_config"], str(run_path.resolve()))
        self.assertTrue(record["id"].startswith("gguf-local-"))
        self.assertFalse(record["id"].startswith("gguf-gguf-"))
        self.assertEqual(saved["overrides"], {})

    def test_projector_flows_from_record_to_run_config_settings_and_entries(self):
        folder = self.root / "source" / "vision"
        write_gguf(folder / "Vision-Q4_K_M.gguf")
        projector = write_gguf(folder / "mmproj-Vision-f16.gguf", architecture="clip", projector_type="clip")
        record = gguf_library.add_local(folder)
        self.assertFalse(record["text_only"])
        config = self.write(record)
        self.assertEqual(config["mmproj"], str(projector.resolve()))
        self.assertEqual(gguf_library.validate_run_config(config, record=record), config)
        settings = gguf_library.get_settings(record["id"], data_dir=self.data, models_dir=self.models)
        self.assertTrue(settings["vision"])
        self.assertEqual(settings["projector"], projector.name)
        self.assertEqual(settings["mmproj"], str(projector.resolve()))
        saved = gguf_library.save_settings(record["id"], {"context_length": 4096},
                                           data_dir=self.data, models_dir=self.models)
        self.assertTrue(saved["vision"])
        self.assertEqual(gguf_library.read_run_config(record["id"], data_dir=self.data)["mmproj"],
                         str(projector.resolve()))
        entry = gguf_library.installed_entries(data_dir=self.data, models_dir=self.models)[0]
        self.assertTrue(entry["vision"])
        self.assertEqual(entry["projector"], projector.name)
        self.assertFalse(entry["text_only"])
        wrong = {**config, "mmproj": str(self.root / "other.gguf")}
        with self.assertRaises(GGUFError):
            gguf_library.validate_run_config(wrong, record=record)
        missing = {key: value for key, value in config.items() if key != "mmproj"}
        with self.assertRaises(GGUFError):
            gguf_library.validate_run_config(missing, record=record)
        plain = self.local_model("Plain-Q4_K_M.gguf", folder=self.root / "source" / "plain")
        plain_config = self.write(plain)
        self.assertNotIn("mmproj", plain_config)
        plain_settings = gguf_library.get_settings(plain["id"], data_dir=self.data, models_dir=self.models)
        self.assertFalse(plain_settings["vision"])
        self.assertIsNone(plain_settings["projector"])
        with self.assertRaises(GGUFError):
            gguf_library.validate_run_config({**plain_config, "mmproj": str(projector.resolve())}, record=plain)

    def test_entries_expose_required_native_control_shape(self):
        record = self.local_model()
        self.write(record, backend="cuda", gpu_layers=12, context=2048)
        entries = gguf_library.installed_entries(data_dir=self.data, models_dir=self.models)
        self.assertEqual(len(entries), 1)
        entry = entries[0]
        self.assertEqual(entry["id"], record["id"])
        self.assertEqual(entry["model"], record["id"])
        self.assertEqual(entry["configPath"], str(gguf_library.run_config_path(record["id"], data_dir=self.data)))
        self.assertEqual(entry["config"], f"{record['id']}.json")
        self.assertEqual(entry["source_config"], entry["configPath"])
        self.assertEqual(entry["source"], "gguf")
        self.assertEqual(entry["origin"], "local")
        self.assertEqual(entry["total_bytes"], record["total_bytes"])
        self.assertEqual(entry["title"], record["title"])
        self.assertEqual(entry["name"], record["title"])
        self.assertEqual(entry["model_name"], record["title"])
        self.assertEqual(entry["context"], 2048)
        self.assertEqual(entry["backend"], "cuda")
        self.assertTrue(entry["ready"])
        self.assertEqual(entry["missing"], [])
        self.assertEqual(entry["state"], "ready")
        self.assertEqual(entry["component_status"], "present")

    def test_prepare_without_options_writes_run_config(self):
        from nostroma_control import gguf_control
        record = self.local_model()
        args = argparse.Namespace(model_id=record["id"], options_json="{}", feed=None)
        with mock.patch("nostroma_control.gguf_engine.ensure",
                        return_value={"backend": "cpu", "version": "1.0.0", "exe": "x"}) as ensure:
            with mock.patch("sys.stdout", new_callable=io.StringIO) as output:
                code = gguf_control.cmd_prepare(args)
        self.assertEqual(code, 0, output.getvalue())
        self.assertTrue(json.loads(output.getvalue())["ok"])
        self.assertTrue(gguf_library.run_config_path(record["id"], data_dir=self.data).is_file())
        ensure.assert_called_once()

    def test_engine_version_pin_and_clearing_and_settings_updates(self):
        record = self.local_model(context_length=16384)
        self.write(record, backend="cuda", context=4096, engine_version="1.2.3")
        cfg = gguf_library.read_run_config(record["id"], data_dir=self.data)
        self.assertEqual(cfg["engine_version"], "1.2.3")
        settings = gguf_library.get_settings(record["id"], data_dir=self.data, models_dir=self.models)
        self.assertEqual(settings["engine_version"], "1.2.3")
        self.assertEqual(settings["max_context"], 16384)
        self.assertTrue(settings["config_exists"])
        saved = gguf_library.save_settings(record["id"], {"context_length": 8192, "backend": "cuda",
                                                          "gpu_layers": 30, "engine_version": "2.0.1"},
                                           data_dir=self.data, models_dir=self.models)
        self.assertEqual(saved["context_length"], 8192)
        self.assertEqual(saved["gpu_layers"], 30)
        self.assertEqual(saved["engine_version"], "2.0.1")
        cfg = gguf_library.read_run_config(record["id"], data_dir=self.data)
        self.assertEqual(cfg["context_length"], 8192)
        self.assertEqual(cfg["args"], ["--ctx-size", "8192", "--n-gpu-layers", "30"])
        saved = gguf_library.save_settings(record["id"], {"engine_version": ""},
                                           data_dir=self.data, models_dir=self.models)
        self.assertIsNone(saved["engine_version"])
        self.assertNotIn("engine_version", gguf_library.read_run_config(record["id"], data_dir=self.data))
        saved = gguf_library.save_settings(record["id"], {"engine_version": None},
                                           data_dir=self.data, models_dir=self.models)
        self.assertIsNone(saved["engine_version"])
        self.assertEqual(profiles.load(record["id"])[0]["source_config"],
                         str(gguf_library.run_config_path(record["id"], data_dir=self.data).resolve()))

    def test_default_context_is_capped_at_declared_context(self):
        default = self.local_model("Default-Q4_K_M.gguf", folder=self.root / "s1")
        self.write(default)
        cfg = gguf_library.read_run_config(default["id"], data_dir=self.data)
        self.assertEqual(cfg["context_length"], 8192)
        self.assertEqual(cfg["backend"], "cpu")
        self.assertEqual(cfg["gpu_layers"], 0)
        small = self.local_model("Small-Q4_K_M.gguf", folder=self.root / "s2", context_length=4096)
        self.write(small)
        cfg = gguf_library.read_run_config(small["id"], data_dir=self.data)
        self.assertEqual(cfg["context_length"], 4096)
        with self.assertRaises(GGUFError) as ctx:
            self.write(small, context=8192)
        self.assertEqual(ctx.exception.code, "invalid_run_config")
        with self.assertRaises(GGUFError) as ctx:
            gguf_library.save_settings(small["id"], {"context_length": 8192}, data_dir=self.data)
        self.assertEqual(ctx.exception.code, "invalid_settings")

    def test_cpu_gpu_switch_and_native_settings_are_rejected(self):
        record = self.local_model()
        settings = gguf_library.save_settings(record["id"], {"backend": "cuda"},
                                               data_dir=self.data, models_dir=self.models)
        self.assertEqual((settings["backend"], settings["gpu_layers"]), ("cuda", 99))
        self.assertTrue(settings["config_exists"])
        saved = gguf_library.save_settings(record["id"], {"backend": "cpu"},
                                           data_dir=self.data, models_dir=self.models)
        self.assertEqual((saved["backend"], saved["gpu_layers"]), ("cpu", 0))
        saved = gguf_library.save_settings(record["id"], {"backend": "cuda"},
                                           data_dir=self.data, models_dir=self.models)
        self.assertEqual((saved["backend"], saved["gpu_layers"]), ("cuda", 99))
        saved = gguf_library.save_settings(record["id"], {"gpu_layers": 7},
                                           data_dir=self.data, models_dir=self.models)
        self.assertEqual(saved["gpu_layers"], 7)
        before = gguf_library.run_config_path(record["id"], data_dir=self.data).read_bytes()
        for changes in ({"backend": "cpu", "gpu_layers": 5}, {"backend": "vulkan"},
                        {"gpu_layers": True}, {"gpu_layers": -1}, {"context_length": 0},
                        {"engine_version": "newest"}, {"vram_reserve_mib": 1024},
                        {"vision": True}, {"native": {"gpu": 0}}, "not-an-object"):
            with self.assertRaises(GGUFError) as ctx:
                gguf_library.save_settings(record["id"], changes, data_dir=self.data, models_dir=self.models)
            self.assertEqual(ctx.exception.code, "invalid_settings")
        self.assertEqual(before, gguf_library.run_config_path(record["id"], data_dir=self.data).read_bytes())
        source = Path(gguf_library.__file__).read_text(encoding="utf-8")
        self.assertNotIn("validateNativeSettings", source)

    def test_missing_config_returns_defaults_without_writing_and_save_creates_it(self):
        record = self.local_model()
        self.assertEqual(gguf_library.installed_entries(data_dir=self.data, models_dir=self.models), [])
        settings = gguf_library.get_settings(record["id"], data_dir=self.data, models_dir=self.models)
        self.assertFalse(settings["config_exists"])
        self.assertEqual(settings["backend"], "cpu")
        self.assertEqual(settings["gpu_layers"], 0)
        self.assertEqual(settings["context_length"], record["context_length"])
        self.assertEqual(settings["max_context"], record["declared_context_length"])
        self.assertIsNone(settings["engine_version"])
        run_path = gguf_library.run_config_path(record["id"], data_dir=self.data)
        self.assertFalse(run_path.exists())
        self.assertFalse((self.profile_dir / f"{record['id']}.json").exists())
        saved = gguf_library.save_settings(record["id"], {"backend": "cuda", "context_length": 4096,
                                                          "engine_version": "1.0.0"},
                                           data_dir=self.data, models_dir=self.models)
        self.assertTrue(saved["config_exists"])
        self.assertEqual((saved["backend"], saved["gpu_layers"], saved["context_length"]), ("cuda", 99, 4096))
        self.assertTrue(run_path.is_file())
        self.assertEqual(len(gguf_library.installed_entries(data_dir=self.data, models_dir=self.models)), 1)

    def test_bad_or_missing_configs_are_reported_and_skipped(self):
        record = self.local_model()
        run_path = gguf_library.run_config_path(record["id"], data_dir=self.data)
        run_path.parent.mkdir(parents=True, exist_ok=True)
        run_path.write_text("{not json", encoding="utf-8")
        with self.assertRaises(GGUFError) as ctx:
            gguf_library.read_run_config(record["id"], data_dir=self.data)
        self.assertEqual(ctx.exception.code, "invalid_run_config")
        with self.assertRaises(GGUFError) as ctx:
            gguf_library.get_settings(record["id"], data_dir=self.data)
        self.assertEqual(ctx.exception.code, "invalid_run_config")
        self.assertEqual(gguf_library.installed_entries(data_dir=self.data, models_dir=self.models), [])
        good = self.write(record)
        tampered = {**good, "vram_reserve_mib": 2048}
        self.assertEqual(gguf_library.validate_run_config(good, record=record)["arch"], "gguf")
        with self.assertRaises(GGUFError) as ctx:
            gguf_library.validate_run_config(tampered, record=record)
        self.assertIn("vram_reserve_mib", str(ctx.exception))
        tampered = {**good, "model_name": "Other name"}
        with self.assertRaises(GGUFError):
            gguf_library.validate_run_config(tampered, record=record)
        run_path.write_text(json.dumps(tampered), encoding="utf-8")
        self.assertEqual(gguf_library.installed_entries(data_dir=self.data, models_dir=self.models), [])
        run_path.write_text(json.dumps({**good, "arch": "crafted"}), encoding="utf-8")
        self.assertEqual(gguf_library.installed_entries(data_dir=self.data, models_dir=self.models), [])
        run_path.unlink()
        with self.assertRaises(GGUFError) as ctx:
            gguf_library.read_run_config(record["id"], data_dir=self.data)
        self.assertEqual(ctx.exception.code, "not_found")

    def test_unsupported_record_has_no_config_or_entry(self):
        path = write_gguf(self.root / "source" / "embed-Q8_0.gguf", architecture="bert")
        record = gguf_library.add_local(path)
        self.assertFalse(record["loadable"])
        with self.assertRaises(GGUFError) as ctx:
            self.write(record)
        self.assertEqual(ctx.exception.code, "unsupported")
        with self.assertRaises(GGUFError) as ctx:
            gguf_library.save_settings(record["id"], {"context_length": 4096}, data_dir=self.data)
        self.assertEqual(ctx.exception.code, "unsupported")
        self.assertEqual(gguf_library.installed_entries(data_dir=self.data, models_dir=self.models), [])

    def test_entry_reports_missing_files_and_bad_configs_are_ignored(self):
        record = self.local_model()
        self.write(record)
        Path(record["files"][0]["path"]).unlink()
        entries = gguf_library.installed_entries(data_dir=self.data, models_dir=self.models)
        self.assertEqual(len(entries), 1)
        self.assertFalse(entries[0]["ready"])
        self.assertEqual(entries[0]["state"], "missing")
        self.assertEqual(entries[0]["missing"], [Path(record["files"][0]["path"]).name])
        self.assertEqual(entries[0]["component_status"], "missing_or_invalid")

    def test_existing_profile_is_repointed_to_generic_run_config(self):
        record = self.local_model()
        other_config = self.root / "other" / "config.json"
        other_config.parent.mkdir(parents=True, exist_ok=True)
        other_config.write_text(json.dumps({"exe": "x", "tokenizer": "x", "args": []}), encoding="utf-8")
        profiles.create(record["id"], str(other_config))
        self.write(record, backend="cuda", gpu_layers=5)
        saved, _revision = profiles.load(record["id"])
        self.assertEqual(saved["source_config"],
                         str(gguf_library.run_config_path(record["id"], data_dir=self.data).resolve()))

    def test_remove_local_keeps_original_files_and_cleans_record_config_profile(self):
        record = self.local_model()
        path = Path(record["files"][0]["path"])
        before = sha256_file(path)
        self.write(record)
        self.assertTrue((self.profile_dir / f"{record['id']}.json").is_file())
        result = gguf_library.remove_model(record["id"], data_dir=self.data, models_dir=self.models)
        self.assertTrue(result["removed"])
        self.assertTrue(result["files_kept"])
        self.assertFalse(result["managed_files_removed"])
        self.assertTrue(path.is_file())
        self.assertEqual(sha256_file(path), before)
        self.assertFalse(gguf_library.record_path(record["id"], data_dir=self.data).exists())
        self.assertFalse(gguf_library.run_config_path(record["id"], data_dir=self.data).exists())
        self.assertFalse((self.profile_dir / f"{record['id']}.json").exists())
        self.assertFalse(self.models.exists() and any(self.models.rglob("*.gguf")))

    def test_remove_download_deletes_only_its_managed_folder_and_refuses_while_loaded(self):
        record = self.download_record()
        folder = self.models / "gguf" / record["id"]
        sibling = self.models / "gguf" / "gguf-other-87654321"
        sibling.mkdir(parents=True, exist_ok=True)
        marker = sibling / "keep.txt"
        marker.write_text("other model", encoding="utf-8")
        self.write(record)
        self.assertTrue((self.profile_dir / f"{record['id']}.json").is_file())
        with self.assertRaises(GGUFError) as ctx:
            gguf_library.remove_model(record["id"], loaded=True, data_dir=self.data, models_dir=self.models)
        self.assertEqual(ctx.exception.code, "in_use")
        self.assertTrue(folder.is_dir())
        self.assertTrue(gguf_library.record_path(record["id"], data_dir=self.data).is_file())
        result = gguf_library.remove_model(record["id"], data_dir=self.data, models_dir=self.models)
        self.assertTrue(result["managed_files_removed"])
        self.assertFalse(result["files_kept"])
        self.assertFalse(folder.exists())
        self.assertFalse(gguf_library.record_path(record["id"], data_dir=self.data).exists())
        self.assertFalse(gguf_library.run_config_path(record["id"], data_dir=self.data).exists())
        self.assertFalse((self.profile_dir / f"{record['id']}.json").exists())
        self.assertEqual(marker.read_text(encoding="utf-8"), "other model")

    def test_remove_download_refuses_a_symlink_inside_the_managed_folder(self):
        record = self.download_record(model_id="gguf-link-abcdef12")
        folder = self.models / "gguf" / record["id"]
        outside = self.root / "outside.txt"
        outside.write_text("keep", encoding="utf-8")
        link = folder / "link.txt"
        try:
            os.symlink(outside, link)
        except (OSError, NotImplementedError):
            self.skipTest("symlinks are not available on this computer")
        with self.assertRaises(GGUFError) as ctx:
            gguf_library.remove_model(record["id"], data_dir=self.data, models_dir=self.models)
        self.assertEqual(ctx.exception.code, "conflict")
        self.assertTrue(folder.is_dir())
        self.assertTrue(outside.is_file())
        self.assertTrue(gguf_library.record_path(record["id"], data_dir=self.data).is_file())


if __name__ == "__main__":
    unittest.main()
