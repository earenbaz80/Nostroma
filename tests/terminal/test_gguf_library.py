"""Phase 1.1: generic GGUF identity, grouping, atomic records and managed folders."""

from __future__ import annotations

import hashlib
import json
import os
import stat
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from nostroma_control import gguf_catalog, gguf_library
from nostroma_control.gguf_catalog import GGUFError


def make_record(model_id: str, *, source="download", repo="owner/repo", commit="a" * 40,
                group_key="Qwen2.5-7B-Instruct-Q4_K_M", status="usable", files=None) -> dict:
    files = files or [{"path": f"{model_id}/Qwen2.5-7B-Instruct-Q4_K_M.gguf", "size": 10,
                       "sha256": "b" * 64}]
    if source == "local":
        files = files or [{"path": str(Path(tempfile.gettempdir()) / "local-Q4_K_M.gguf"), "size": 10, "sha256": None}]
    return {
        "schema_version": 1, "id": model_id, "source": source,
        "repo": repo if source == "download" else None,
        "commit": commit if source == "download" else None,
        "revision": commit if source == "download" else None,
        "group_key": group_key if source == "download" else None,
        "quant": "Q4_K_M", "title": "owner/repo · Q4_K_M", "license": "apache-2.0",
        "files": files, "total_bytes": sum(item["size"] for item in files),
        "created": "2026-12-28T00:00:00Z", "status": status,
        "loadable": status in ("usable", "unverified"), "reason": None,
        "context_length": 8192, "declared_context_length": 32768, "architecture": "qwen2",
        "block_count": 28, "embedding_length": 3584, "head_count": 28, "head_count_kv": 4,
        "key_length": 128, "value_length": 128, "file_type": 15, "text_only": True,
    }


class Base(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.data = self.root / "data"
        self.models = self.root / "models"
        self.profiles = self.root / "profiles"
        patch = mock.patch.dict(os.environ, {
            "NOSTROMA_DATA_DIR": str(self.data),
            "NOSTROMA_MODELS_DIR": str(self.models),
            "NOSTROMA_PROFILE_DIR": str(self.profiles),
        })
        patch.start()
        self.addCleanup(patch.stop)


class GroupingAndIdentityTests(Base):
    def test_two_models_sharing_a_quant_label_are_separate_groups_ids_and_folders(self):
        paths = [
            "Qwen2.5-7B-Instruct-Q4_K_M.gguf",
            "Qwen2.5-14B-Instruct-Q4_K_M.gguf",
        ]
        groups, projectors = gguf_catalog.group_gguf_files(paths)
        self.assertEqual([g["group_key"] for g in groups],
                         ["Qwen2.5-14B-Instruct-Q4_K_M", "Qwen2.5-7B-Instruct-Q4_K_M"])
        self.assertEqual([g["quant"] for g in groups], ["Q4_K_M", "Q4_K_M"])
        self.assertEqual(projectors, [])
        ids = [gguf_library.download_model_id("owner/repo", "c" * 40, g["group_key"]) for g in groups]
        self.assertEqual(len(set(ids)), 2)
        self.assertTrue(all(i.startswith("gguf-") for i in ids))
        folders = [gguf_library.managed_model_dir(i) for i in ids]
        self.assertEqual(len(set(folders)), 2)
        self.assertTrue(all(f.parent == self.models / "gguf" for f in folders))

    def test_split_set_is_one_group_and_incomplete_set_is_not_downloadable(self):
        base = "Qwen2.5-7B-Instruct-Q4_K_M"
        paths = [f"{base}-00001-of-00003.gguf", f"{base}-00002-of-00003.gguf", f"{base}-00003-of-00003.gguf"]
        groups, _ = gguf_catalog.group_gguf_files(paths)
        self.assertEqual(len(groups), 1)
        group = groups[0]
        self.assertEqual(group["group_key"], base)
        self.assertTrue(group["complete"])
        self.assertEqual([f["shard_index"] for f in group["files"]], [1, 2, 3])
        self.assertEqual([f["name"] for f in group["files"]], [p for p in paths])

        groups, _ = gguf_catalog.group_gguf_files(paths[:2])
        self.assertFalse(groups[0]["complete"])
        self.assertEqual(groups[0]["missing_shards"], [f"{base}-00003-of-00003.gguf"])
        self.assertIn("incomplete", groups[0]["problem"])

    def test_same_named_models_in_different_folders_or_commits_get_different_ids(self):
        first = gguf_library.download_model_id("owner/repo", "a" * 40, "Qwen2.5-7B-Q4_K_M")
        second = gguf_library.download_model_id("owner/repo", "a" * 40, "sub/Qwen2.5-7B-Q4_K_M")
        other_commit = gguf_library.download_model_id("owner/repo", "b" * 40, "Qwen2.5-7B-Q4_K_M")
        other_repo = gguf_library.download_model_id("other/repo", "a" * 40, "Qwen2.5-7B-Q4_K_M")
        self.assertEqual(len({first, second, other_commit, other_repo}), 4)
        self.assertEqual(first, gguf_library.download_model_id("owner/repo", "a" * 40, "Qwen2.5-7B-Q4_K_M"))
        digest = hashlib.sha256(f"owner/repo@{'a' * 40}:Qwen2.5-7B-Q4_K_M".encode()).hexdigest()[:8]
        self.assertTrue(first.endswith("-" + digest))

    def test_local_ids_are_canonical_sorted_and_use_one_gguf_prefix(self):
        folder = self.root / "local"
        folder.mkdir()
        first = folder / "Model-Q4_K_M-00001-of-00002.gguf"
        second = folder / "Model-Q4_K_M-00002-of-00002.gguf"
        first.write_bytes(b"a")
        second.write_bytes(b"b")
        one = gguf_library.local_model_id([second, first])
        two = gguf_library.local_model_id([first, second])
        self.assertEqual(one, two)
        self.assertTrue(one.startswith("gguf-local-"))
        self.assertFalse(one.startswith("gguf-gguf-"))
        self.assertLessEqual(len(one), 64)
        self.assertRegex(one, r"^gguf-local-[a-z0-9-]+-[0-9a-f]{8}$")
        other = folder / "Other-Q4_K_M.gguf"
        other.write_bytes(b"c")
        self.assertNotEqual(one, gguf_library.local_model_id([other]))

    def test_unsafe_or_projector_files_are_classified(self):
        groups, projectors = gguf_catalog.group_gguf_files([
            "nested/model-Q4_K_M.gguf", "mmproj-model-f16.gguf", "README.md",
        ])
        self.assertEqual([g["group_key"] for g in groups], ["nested/model-Q4_K_M"])
        self.assertEqual(projectors, [{"path": "mmproj-model-f16.gguf", "name": "mmproj-model-f16.gguf"}])
        self.assertNotIn("mmproj-model-f16.gguf", [f["path"] for g in groups for f in g["files"]])
        for bad in ("../model.gguf", "/abs.gguf", "a/../../b.gguf", "a\\b.gguf", "C:/model.gguf"):
            with self.assertRaises(GGUFError):
                gguf_catalog.validate_relative_path(bad)

    def test_classification_keeps_unknown_unverified_and_refuses_non_chat_and_deepseek(self):
        self.assertEqual(gguf_catalog.classify_metadata(architecture="qwen2")["status"], "usable")
        unknown = gguf_catalog.classify_metadata(architecture="my_new_arch")
        self.assertEqual(unknown["status"], "unverified")
        self.assertTrue(unknown["loadable"])
        for arch in ("bert", "clip", "whisper"):
            self.assertEqual(gguf_catalog.classify_metadata(architecture=arch)["status"], "unsupported")
        projector = gguf_catalog.classify_metadata(architecture="clip", projector_type="clip")
        self.assertEqual(projector["status"], "unsupported")
        self.assertIn("projector (vision)", projector["reason"])
        deepseek = gguf_catalog.classify_metadata(architecture="deepseek41")
        self.assertEqual(deepseek["status"], "unsupported")
        self.assertIn("nostroma-dsv41", deepseek["reason"])
        hinted = gguf_catalog.file_hint("bge-m3-embeddings", tags=["sentence-similarity"])[0]
        self.assertTrue(hinted)
        self.assertFalse(gguf_catalog.file_hint("Qwen2.5-7B-Instruct-Q4_K_M", tags=["gguf"])[0])


class RecordTests(Base):
    def test_record_round_trip_is_atomic_and_stable(self):
        model_id = gguf_library.download_model_id("owner/repo", "a" * 40, "Model-Q4_K_M")
        record = make_record(model_id)
        gguf_library.save_record(record)
        path = gguf_library.record_path(model_id)
        self.assertTrue(path.is_file())
        self.assertEqual(json.loads(path.read_text(encoding="utf-8")), record)
        self.assertEqual(gguf_library.read_record(model_id), record)
        listing = gguf_library.list_library()
        self.assertEqual(listing["count"], 1)
        self.assertEqual(listing["invalid"], [])
        self.assertEqual(listing["models"][0]["id"], model_id)
        self.assertEqual(list(path.parent.glob("*.tmp")), [])

    def test_bad_record_does_not_hide_good_records(self):
        model_id = gguf_library.download_model_id("owner/repo", "a" * 40, "Good-Q4_K_M")
        good = make_record(model_id)
        gguf_library.save_record(good)
        bad_path = gguf_library.library_dir() / "gguf-broken-12345678.json"
        bad_path.write_text("{broken", encoding="utf-8")
        listing = gguf_library.list_library()
        self.assertEqual([m["id"] for m in listing["models"]], [model_id])
        self.assertEqual(listing["invalid"][0]["id"], "gguf-broken-12345678")
        self.assertIn("invalid", listing["invalid"][0]["code"])

    def test_invalid_record_or_projector_field_is_refused(self):
        model_id = gguf_library.download_model_id("owner/repo", "a" * 40, "Model-Q4_K_M")
        record = make_record(model_id)
        record["mmproj"] = "vision.gguf"
        with self.assertRaises(GGUFError):
            gguf_library.validate_record(record)
        record = make_record(model_id)
        record["files"][0]["path"] = "../escape.gguf"
        with self.assertRaises(GGUFError):
            gguf_library.validate_record(record)
        record = make_record(model_id)
        record["total_bytes"] += 1
        with self.assertRaises(GGUFError):
            gguf_library.validate_record(record)
        with self.assertRaises(GGUFError):
            gguf_library.save_record({"id": "../evil"})

    def test_record_with_valid_projector_totals_text_only_and_consistency(self):
        model_id = gguf_library.download_model_id("owner/repo", "a" * 40, "Model-Q4_K_M")
        record = make_record(model_id)
        record["projector"] = {"path": f"{model_id}/mmproj-f16.gguf", "name": "mmproj-f16.gguf",
                               "size": 25, "sha256": "d" * 64}
        record["total_bytes"] += 25
        record["text_only"] = False
        self.assertEqual(gguf_library.validate_record(record), record)
        gguf_library.save_record(record)
        self.assertEqual(gguf_library.read_record(model_id)["projector"], record["projector"])
        wrong_total = {**record, "total_bytes": record["total_bytes"] - 1}
        with self.assertRaises(GGUFError):
            gguf_library.validate_record(wrong_total)
        wrong_flag = {**record, "text_only": True}
        with self.assertRaises(GGUFError):
            gguf_library.validate_record(wrong_flag)
        bad_path = {**record, "projector": {**record["projector"], "path": "../mmproj.gguf"}}
        with self.assertRaises(GGUFError):
            gguf_library.validate_record(bad_path)

    def test_invalid_id_and_missing_record_are_refused(self):
        for bad in ("../evil", "gguf-gguf-abc-12345678", "other-12345678", "gguf-x-1234567"):
            with self.assertRaises(GGUFError):
                gguf_library.read_record(bad)
        with self.assertRaises(GGUFError) as ctx:
            gguf_library.read_record("gguf-missing-12345678")
        self.assertEqual(ctx.exception.code, "not_found")

    def test_managed_target_refuses_existing_folder_with_different_files(self):
        model_id = gguf_library.download_model_id("owner/repo", "a" * 40, "Model-Q4_K_M")
        wanted = [{"path": "nested/Model-Q4_K_M.gguf", "size": 10, "sha256": "c" * 64}]
        target = gguf_library.prepare_managed_target(model_id, wanted)
        self.assertFalse(target.exists())
        target.mkdir(parents=True)
        (target / "unexpected.gguf").write_bytes(b"not this model")
        # A folder with files that do not belong to this record is never adopted or overwritten.
        with self.assertRaises(GGUFError) as ctx:
            gguf_library.prepare_managed_target(model_id, wanted)
        self.assertEqual(ctx.exception.code, "conflict")
        (target / "unexpected.gguf").unlink()
        (target / "Model-Q4_K_M.gguf").write_bytes(b"0123456789")
        self.assertEqual(gguf_library.prepare_managed_target(model_id, wanted), target)
        # A wrong-sized final file in a folder without a matching record is refused.
        (target / "Model-Q4_K_M.gguf").write_bytes(b"short")
        with self.assertRaises(GGUFError):
            gguf_library.prepare_managed_target(model_id, wanted)
        (target / "Model-Q4_K_M.gguf").write_bytes(b"0123456789")
        gguf_library.save_record(make_record(model_id, files=[{"path": f"{model_id}/Model-Q4_K_M.gguf",
                                                               "size": 10, "sha256": "c" * 64}]))
        self.assertEqual(gguf_library.prepare_managed_target(model_id, wanted), target)
        # A different pin for the same id is refused.
        with self.assertRaises(GGUFError):
            gguf_library.prepare_managed_target(model_id, [{"path": "Model-Q4_K_M.gguf", "size": 11, "sha256": "c" * 64}])

    def test_relative_managed_paths_follow_a_moved_models_folder(self):
        model_id = gguf_library.download_model_id("owner/repo", "a" * 40, "Model-Q4_K_M")
        record = make_record(model_id)
        old_root = gguf_library.models_root()
        old_file = old_root / model_id / "Qwen2.5-7B-Instruct-Q4_K_M.gguf"
        self.assertEqual(gguf_library.resolve_record_files(record), [old_file])
        new_models = self.root / "moved-models"
        with mock.patch.dict(os.environ, {"NOSTROMA_MODELS_DIR": str(new_models)}):
            new_file = new_models / "gguf" / model_id / "Qwen2.5-7B-Instruct-Q4_K_M.gguf"
            self.assertEqual(gguf_library.resolve_record_files(record), [new_file])
        local = make_record(gguf_library.local_model_id([Path(tempfile.gettempdir()) / "local-Q4_K_M.gguf"]),
                            source="local")
        self.assertEqual(gguf_library.resolve_record_files(local)[0], Path(local["files"][0]["path"]))


if __name__ == "__main__":
    unittest.main()
