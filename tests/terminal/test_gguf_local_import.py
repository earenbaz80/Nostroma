"""Phase 1.4: local GGUF import by reference, stable ids, refusals and fit data."""

from __future__ import annotations

import os
import stat
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from tests.terminal._gguf_fixtures import gguf_bytes, write_gguf
from nostroma_control import gguf_library
from nostroma_control.gguf_catalog import GGUFError


class LocalImportTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.data = self.root / "data"
        self.models = self.root / "models"
        self.profiles = self.root / "profiles"
        self.source = self.root / "source"
        patch = mock.patch.dict(os.environ, {
            "NOSTROMA_DATA_DIR": str(self.data),
            "NOSTROMA_MODELS_DIR": str(self.models),
            "NOSTROMA_PROFILE_DIR": str(self.profiles),
        })
        patch.start()
        self.addCleanup(patch.stop)

    def model(self, name="Model-Q4_K_M.gguf", folder=None, **kwargs) -> Path:
        return write_gguf((folder or self.source) / name, **kwargs)

    def test_file_folder_and_parent_import_by_reference_reuses_one_record(self):
        path = self.model()
        before = (path.read_bytes(), path.stat().st_mtime_ns)
        record = gguf_library.add_local(path)
        self.assertEqual(record["source"], "local")
        self.assertTrue(record["id"].startswith("gguf-local-"))
        self.assertFalse(record["id"].startswith("gguf-gguf-"))
        self.assertEqual(record["title"], path.name)
        self.assertEqual(record["status"], "usable")
        self.assertTrue(record["loadable"])
        self.assertEqual(record["architecture"], "qwen2")
        self.assertEqual(record["context_length"], 8192)
        self.assertEqual(record["declared_context_length"], 32768)
        self.assertEqual(record["block_count"], 28)
        self.assertEqual(record["embedding_length"], 3584)
        self.assertEqual(record["file_type"], 15)
        self.assertEqual(record["files"][0]["path"], str(path.resolve()))
        self.assertIsNone(record["files"][0]["sha256"])
        self.assertEqual(record["total_bytes"], path.stat().st_size)
        self.assertEqual((path.read_bytes(), path.stat().st_mtime_ns), before)
        self.assertFalse((self.models / "gguf").exists())
        self.assertEqual(gguf_library.resolve_record_files(record), [path.resolve()])
        self.assertEqual(gguf_library.missing_record_files(record), [])
        path.unlink()
        self.assertEqual(gguf_library.missing_record_files(record), [path.name])

    def test_reimport_from_folder_and_parent_reuses_same_local_record(self):
        folder = self.source / "one-model"
        path = self.model(folder=folder)
        first = gguf_library.add_local(path)
        second = gguf_library.add_local(folder)
        third = gguf_library.add_local(self.source)
        self.assertEqual(first["id"], second["id"])
        self.assertEqual(first["id"], third["id"])
        self.assertEqual(first["created"], second["created"])
        listing = gguf_library.list_library()
        self.assertEqual(listing["count"], 1)
        self.assertEqual(listing["models"][0]["id"], first["id"])

    def test_split_set_import_from_any_shard_includes_all_shards_in_order(self):
        folder = self.source / "split"
        first = self.model("Split-Q4_K_M-00001-of-00002.gguf", folder=folder,
                           context_length=4096, block_count=32, head_count_kv=8)
        second = write_gguf(folder / "Split-Q4_K_M-00002-of-00002.gguf", architecture=None,
                            file_type=None, context_length=None, block_count=None, embedding_length=None,
                            head_count=None, head_count_kv=None, key_length=None, value_length=None)
        record = gguf_library.add_local(second)
        self.assertEqual([Path(item["path"]).name for item in record["files"]],
                         [first.name, second.name])
        self.assertEqual(record["context_length"], 4096)
        self.assertEqual(record["declared_context_length"], 4096)
        self.assertEqual(record["block_count"], 32)
        self.assertEqual(record["quant"], "Q4_K_M")
        self.assertEqual(gguf_library.add_local(folder)["id"], record["id"])
        self.assertEqual(gguf_library.list_library()["count"], 1)
        second.unlink()
        with self.assertRaises(GGUFError) as ctx:
            gguf_library.add_local(first)
        self.assertEqual(ctx.exception.code, "incomplete")
        self.assertIn(second.name, str(ctx.exception))

    def test_projector_file_in_a_model_folder_is_attached_and_alone_is_refused(self):
        folder = self.source / "with-projector"
        model = self.model(folder=folder)
        projector = self.model("mmproj-model-f16.gguf", folder=folder, architecture="clip", projector_type="clip")
        record = gguf_library.add_local(folder)
        self.assertEqual([Path(item["path"]).name for item in record["files"]], [model.name])
        self.assertFalse(record["text_only"])
        self.assertEqual(record["projector"], {"path": str(projector.resolve()), "name": projector.name,
                                              "size": projector.stat().st_size, "sha256": None})
        self.assertEqual(record["total_bytes"], model.stat().st_size + projector.stat().st_size)
        self.assertEqual(gguf_library.resolve_record_projector(record), projector.resolve())
        self.assertEqual(gguf_library.missing_record_files(record), [])
        with self.assertRaises(GGUFError) as ctx:
            gguf_library.add_local(projector)
        self.assertEqual(ctx.exception.code, "projector")
        only = self.source / "only-projector"
        self.model("mmproj-only.gguf", folder=only, architecture="clip", projector_type="clip")
        with self.assertRaises(GGUFError) as ctx:
            gguf_library.add_local(only)
        self.assertEqual(ctx.exception.code, "projector")
        header_only = self.model("odd-filename.gguf", folder=self.source / "clip-header",
                                  architecture="clip", projector_type="clip")
        with self.assertRaises(GGUFError) as ctx:
            gguf_library.add_local(header_only)
        self.assertEqual(ctx.exception.code, "projector")
        many = self.source / "two-projectors"
        self.model("Two-Q4_K_M.gguf", folder=many)
        self.model("mmproj-a-f16.gguf", folder=many, architecture="clip", projector_type="clip")
        self.model("mmproj-b-f16.gguf", folder=many, architecture="clip", projector_type="clip")
        with self.assertRaises(GGUFError) as ctx:
            gguf_library.add_local(many)
        self.assertEqual(ctx.exception.code, "multiple_projectors")
        self.assertEqual(gguf_library.list_library()["count"], 1)
        projector.unlink()
        self.assertEqual(gguf_library.missing_record_files(record), [projector.name])

    def test_text_only_local_import_keeps_projector_empty(self):
        record = gguf_library.add_local(self.model(folder=self.source / "plain"))
        self.assertTrue(record["text_only"])
        self.assertIsNone(record["projector"])
        self.assertIsNone(gguf_library.resolve_record_projector(record))

    def test_folder_or_parent_with_multiple_model_sets_is_refused_with_names(self):
        folder = self.source / "many"
        self.model("First-Q4_K_M.gguf", folder=folder)
        self.model("Second-Q4_K_M.gguf", folder=folder)
        with self.assertRaises(GGUFError) as ctx:
            gguf_library.add_local(folder)
        self.assertEqual(ctx.exception.code, "multiple_models")
        self.assertIn("First-Q4_K_M", str(ctx.exception))
        parent = self.source / "parent"
        self.model("A-Q4_K_M.gguf", folder=parent / "a")
        self.model("B-Q4_K_M.gguf", folder=parent / "b")
        with self.assertRaises(GGUFError) as ctx:
            gguf_library.add_local(parent)
        self.assertEqual(ctx.exception.code, "multiple_models")
        self.assertEqual(gguf_library.list_library()["count"], 0)

    def test_deepseek_v41_is_refused_as_generic_by_name_or_architecture(self):
        by_name = self.model("DeepSeek-V4.1-Flash-1214-Q4_K_M.gguf", folder=self.source / "ds-name")
        by_arch = self.model("Ordinary-Q4_K_M.gguf", folder=self.source / "ds-arch", architecture="deepseek41")
        for path in (by_name, by_arch):
            before = path.read_bytes()
            with self.assertRaises(GGUFError) as ctx:
                gguf_library.add_local(path)
            self.assertEqual(ctx.exception.code, "deepseek41")
            self.assertIn("nostroma-dsv41", str(ctx.exception))
            self.assertEqual(path.read_bytes(), before)
        self.assertEqual(gguf_library.list_library()["count"], 0)

    def test_unsupported_and_unverified_headers_are_recorded_with_plain_reasons(self):
        bert = self.model("bge-small-embeddings-Q8_0.gguf", folder=self.source / "embed", architecture="bert")
        unsupported = gguf_library.add_local(bert)
        self.assertEqual(unsupported["status"], "unsupported")
        self.assertFalse(unsupported["loadable"])
        self.assertIn("not a text-chat model", unsupported["reason"])
        mystery = self.model("Mystery-Q4_K_M.gguf", folder=self.source / "mystery", architecture="mystery_new")
        unverified = gguf_library.add_local(mystery)
        self.assertEqual(unverified["status"], "unverified")
        self.assertTrue(unverified["loadable"])
        self.assertIn("not in the verified", unverified["reason"])
        self.assertEqual(gguf_library.list_library()["count"], 2)

    def test_invalid_missing_non_gguf_and_truncated_files_are_refused(self):
        with self.assertRaises(GGUFError) as ctx:
            gguf_library.add_local(self.source / "missing.gguf")
        self.assertEqual(ctx.exception.code, "not_found")
        text = self.source / "notes.txt"
        text.parent.mkdir(parents=True, exist_ok=True)
        text.write_text("not a model", encoding="utf-8")
        with self.assertRaises(GGUFError):
            gguf_library.add_local(text)
        empty = self.model("Empty-Q4_K_M.gguf", folder=self.source / "empty")
        empty.write_bytes(b"")
        with self.assertRaises(GGUFError):
            gguf_library.add_local(empty)
        bad = self.model("Bad-Q4_K_M.gguf", folder=self.source / "bad")
        bad.write_bytes(b"not a gguf file")
        with self.assertRaises(GGUFError) as ctx:
            gguf_library.add_local(bad)
        self.assertEqual(ctx.exception.code, "unreadable")
        self.assertEqual(gguf_library.list_library()["count"], 0)

    def test_fit_estimate_and_offload_use_header_and_memory_inputs(self):
        record = gguf_library.add_local(self.model(folder=self.source / "fit"))
        self.assertGreater(gguf_library.estimate_kv_bytes(record, 8192), 0)
        self.assertEqual(gguf_library.estimate_kv_bytes(record, 4096) * 2,
                         gguf_library.estimate_kv_bytes(record, 8192))
        model = record["total_bytes"]
        need = model + gguf_library.estimate_kv_bytes(record, 8192)
        gpu = gguf_library.fit_estimate(record, backend="cuda", vram_bytes=need + 1, ram_bytes=0)
        self.assertEqual(gpu["verdict"], "fits_gpu")
        self.assertTrue(gpu["fits_gpu"])
        hybrid = gguf_library.fit_estimate(record, backend="cuda", vram_bytes=1, ram_bytes=need)
        self.assertEqual(hybrid["verdict"], "fits_gpu_ram")
        self.assertFalse(hybrid["fits_gpu"])
        no = gguf_library.fit_estimate(record, backend="cuda", vram_bytes=1, ram_bytes=1)
        self.assertEqual(no["verdict"], "does_not_fit")
        cpu = gguf_library.fit_estimate(record, backend="cpu", ram_bytes=need + 1)
        self.assertEqual(cpu["verdict"], "fits_ram")
        cpu_no = gguf_library.fit_estimate(record, backend="cpu", ram_bytes=1)
        self.assertEqual(cpu_no["verdict"], "does_not_fit")
        self.assertEqual(gguf_library.fit_estimate(record)["verdict"], "unknown")
        self.assertIn("Estimate only", gpu["note"])
        self.assertEqual(gguf_library.default_offload(record, backend="cpu")["gpu_layers"], 0)
        no_gpu = gguf_library.default_offload(record, backend="cuda", vram_bytes=0)
        self.assertEqual((no_gpu["backend"], no_gpu["gpu_layers"]), ("cpu", 0))
        all_gpu = gguf_library.default_offload(record, backend="cuda", vram_bytes=need + 1)
        self.assertEqual((all_gpu["backend"], all_gpu["gpu_layers"], all_gpu["all_layers"]), ("cuda", 99, True))
        partial = gguf_library.default_offload(record, backend="cuda", vram_bytes=int(need / 2))
        self.assertEqual(partial["backend"], "cuda")
        self.assertFalse(partial["all_layers"])
        self.assertGreaterEqual(partial["gpu_layers"], 1)
        self.assertLess(partial["gpu_layers"], record["block_count"])


if __name__ == "__main__":
    unittest.main()
