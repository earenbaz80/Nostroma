"""Phase 4.1: `nostroma gguf` commands and launch family choice."""

from __future__ import annotations

import json
import os
import stat
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from tests.terminal._gguf_fixtures import write_gguf

ROOT = Path(__file__).resolve().parents[2]


class GgufCliTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.env = dict(os.environ, NOSTROMA_DATA_DIR=str(self.root / "data"),
                        NOSTROMA_MODELS_DIR=str(self.root / "models"),
                        NOSTROMA_PROFILE_DIR=str(self.root / "profiles"), PYTHONIOENCODING="utf-8")
        self.model = write_gguf(self.root / "source" / "Model-Q4_K_M.gguf")
        self.extra: list[str] = []

    def run_cli(self, *args: str, env: dict | None = None) -> subprocess.CompletedProcess:
        return subprocess.run([sys.executable, str(ROOT / "nostroma.py"), *args], cwd=ROOT,
                              capture_output=True, text=True, encoding="utf-8", env=env or self.env, timeout=90)

    def test_help_lists_all_commands(self):
        result = self.run_cli("gguf", "--help")
        self.assertEqual(result.returncode, 0, result.stderr)
        for command in ("catalog", "search", "files", "download", "list", "import", "remove", "run"):
            self.assertIn(command, result.stdout)

    def test_catalog_lists_curated_entries_and_installed_state(self):
        from nostroma_control import gguf_curated
        shipped = gguf_curated.load_catalog()["entries"][0]
        result = self.run_cli("gguf", "catalog", "--output", "json")
        self.assertEqual(result.returncode, 0, result.stderr)
        body = json.loads(result.stdout)
        self.assertTrue(body["ok"])
        self.assertEqual(body["count"], len(gguf_curated.load_catalog()["entries"]))
        self.assertEqual(body["entries"][0]["id"], gguf_curated.entry_id(shipped))
        self.assertTrue(all("installed" in entry for entry in body["entries"]))
        self.assertIsNone(body["entries"][0]["installed"])
        human = self.run_cli("gguf", "catalog")
        self.assertEqual(human.returncode, 0, human.stderr)
        self.assertIn(shipped["repo"], human.stdout)
        self.assertIn("Download", human.stdout)
        self.assertIn(shipped["note"], human.stdout)

    def test_import_list_run_plan_and_remove(self):
        imported = self.run_cli("gguf", "import", str(self.model), "--output", "json")
        self.assertEqual(imported.returncode, 0, imported.stderr)
        imported_body = json.loads(imported.stdout)
        self.assertTrue(imported_body["ok"])
        record = imported_body["record"]
        self.assertTrue(record["id"].startswith("gguf-local-"))
        self.assertTrue(record["loadable"])
        listed = self.run_cli("gguf", "list", "--output", "json")
        self.assertEqual(listed.returncode, 0, listed.stderr)
        listed_body = json.loads(listed.stdout)
        self.assertTrue(listed_body["ok"])
        rows = listed_body["models"]
        self.assertEqual([r["id"] for r in rows], [record["id"]])
        self.assertTrue(rows[0]["loadable"])
        self.assertIn("usable", self.run_cli("gguf", "list").stdout)

        plan = self.run_cli("gguf", "run", record["id"], "--plan", "--output", "json")
        self.assertEqual(plan.returncode, 0, plan.stderr)
        body = json.loads(plan.stdout)
        self.assertTrue(body["ok"])
        self.assertIn("choices", body["engine_choices"])
        self.assertIn("clear_pin_label", body["engine_choices"])

        removed = self.run_cli("gguf", "remove", record["id"], "--output", "json")
        self.assertEqual(removed.returncode, 0, removed.stderr)
        removed_body = json.loads(removed.stdout)
        self.assertTrue(removed_body["ok"])
        self.assertTrue(removed_body["removed"])
        self.assertTrue(self.model.exists(), "a local import must keep its original files")
        listed = json.loads(self.run_cli("gguf", "list", "--output", "json").stdout)
        self.assertEqual(listed["models"], [])

    def test_local_projector_is_reported_by_import_list_and_run_plan(self):
        folder = self.root / "source" / "vision"
        write_gguf(folder / "Vision-Q4_K_M.gguf")
        projector = write_gguf(folder / "mmproj-Vision-f16.gguf", architecture="clip", projector_type="clip")
        imported = self.run_cli("gguf", "import", str(folder), "--output", "json")
        self.assertEqual(imported.returncode, 0, imported.stderr)
        record = json.loads(imported.stdout)["record"]
        self.assertEqual(record["projector"]["name"], projector.name)
        self.assertFalse(record["text_only"])
        listed = json.loads(self.run_cli("gguf", "list", "--output", "json").stdout)["models"][0]
        self.assertTrue(listed["vision"])
        self.assertEqual(listed["projector"], projector.name)
        self.assertIn(f"vision: {projector.name}", self.run_cli("gguf", "list").stdout)
        plan = self.run_cli("gguf", "run", record["id"], "--plan", "--output", "json")
        self.assertEqual(plan.returncode, 0, plan.stderr + plan.stdout)
        body = json.loads(plan.stdout)
        self.assertTrue(body["vision"])
        self.assertEqual(body["projector"], projector.name)
        human = self.run_cli("gguf", "run", record["id"], "--plan")
        self.assertIn(f"pictures: {projector.name}", human.stdout)

    def test_unsupported_record_is_listed_without_load(self):
        bad = write_gguf(self.root / "source" / "Encoder-Q4_K_M.gguf", architecture="bert")
        imported = self.run_cli("gguf", "import", str(bad), "--output", "json")
        self.assertEqual(imported.returncode, 0, imported.stderr)
        record = json.loads(imported.stdout)["record"]
        self.assertFalse(record["loadable"])
        listed = json.loads(self.run_cli("gguf", "list", "--output", "json").stdout)
        self.assertIn("unsupported", self.run_cli("gguf", "list").stdout.lower())
        self.assertFalse(listed["models"][0]["loadable"])
        plan = self.run_cli("gguf", "run", record["id"], "--plan", "--output", "json")
        self.assertNotEqual(plan.returncode, 0)
        self.assertIn("not usable for text chat", plan.stdout + plan.stderr)

    def test_download_refuses_before_network_when_offline_without_engine(self):
        env = dict(self.env, NOSTROMA_OFFLINE="1")
        result = self.run_cli("gguf", "download", "owner/not-reached", "--output", "json", env=env)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Not available on this computer yet", result.stdout + result.stderr)
        self.assertFalse((self.root / "models").exists(), "no bytes or folders may be written")

    def test_pinned_missing_backend_message_offers_clear_pin(self):
        imported = json.loads(self.run_cli("gguf", "import", str(self.model), "--output", "json").stdout)["record"]
        from nostroma_control import gguf_library
        old = {k: os.environ.get(k) for k in ("NOSTROMA_DATA_DIR", "NOSTROMA_MODELS_DIR", "NOSTROMA_PROFILE_DIR")}
        os.environ.update({k: v for k, v in self.env.items() if k.startswith("NOSTROMA_")})
        try:
            gguf_library.save_settings(imported["id"], {"backend": "cuda", "engine_version": "1.2.3"})
            code = subprocess.run([sys.executable, "-m", "nostroma_control.gguf_control", "settings-save",
                                   imported["id"], json.dumps({"backend": "cpu"})], cwd=ROOT,
                                  capture_output=True, text=True, encoding="utf-8", env=self.env, timeout=60)
            self.assertNotEqual(code.returncode, 0)
            self.assertIn("Use newest (clear pin)", code.stdout)
            self.assertTrue(json.loads(code.stdout)["clear_pin"])
            ok = subprocess.run([sys.executable, "-m", "nostroma_control.gguf_control", "settings-save",
                                 imported["id"], json.dumps({"backend": "cpu", "engine_version": ""})], cwd=ROOT,
                                capture_output=True, text=True, encoding="utf-8", env=self.env, timeout=60)
            self.assertEqual(ok.returncode, 0, ok.stderr + ok.stdout)
            self.assertIsNone(json.loads(ok.stdout)["settings"]["engine_version"])
        finally:
            for key, value in old.items():
                if value is None:
                    os.environ.pop(key, None)
                else:
                    os.environ[key] = value

    def test_launch_family_gguf_label_plan_and_no_extra_family_without_generic_models(self):
        from nostroma_cli.launch.catalog import Catalog
        from nostroma_control import gguf_library
        old = {k: os.environ.get(k) for k in ("NOSTROMA_DATA_DIR", "NOSTROMA_MODELS_DIR", "NOSTROMA_PROFILE_DIR")}
        os.environ.update({k: v for k, v in self.env.items() if k.startswith("NOSTROMA_")})
        try:
            self.assertEqual(Catalog().gguf_rows(), [])
            record = gguf_library.add_local(self.model)
            gguf_library.write_run_config(record)
            rows = Catalog().gguf_rows()
            self.assertEqual([r.family for r in rows], ["gguf"])
            self.assertEqual(rows[0].family_title, "Otros modelos GGUF")
            self.assertTrue(rows[0].title.startswith("Otros modelos GGUF"))
        finally:
            for key, value in old.items():
                if value is None:
                    os.environ.pop(key, None)
                else:
                    os.environ[key] = value
        plan = self.run_cli("launch", "--family", "gguf", "--model", record["id"], "--no-tui", "--plan", "--output", "json")
        self.assertEqual(plan.returncode, 0, plan.stderr + plan.stdout)
        body = json.loads(plan.stdout)
        self.assertTrue(body["ok"])
        self.assertEqual(body["label"], "Otros modelos GGUF")
        human = self.run_cli("launch", "--family", "gguf", "--model", record["id"], "--no-tui", "--plan")
        self.assertEqual(human.returncode, 0, human.stderr)
        self.assertIn("Otros modelos GGUF", human.stdout)

    def test_run_with_local_path_plan_creates_record_but_starts_nothing(self):
        result = self.run_cli("gguf", "run", "--path", str(self.model), "--plan", "--output", "json")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertTrue(json.loads(result.stdout)["plan"])
        listed = json.loads(self.run_cli("gguf", "list", "--output", "json").stdout)
        self.assertEqual(len(listed["models"]), 1)


if __name__ == "__main__":
    unittest.main()
