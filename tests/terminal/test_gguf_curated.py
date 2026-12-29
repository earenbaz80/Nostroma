"""Curated Other GGUF catalog: shipped entries, validation, installed state and the maintenance tool."""

from __future__ import annotations

import contextlib
import hashlib
import importlib.util
import io
import json
import os
import subprocess
import sys
import tempfile
import threading
import unittest
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest import mock

from nostroma_control import gguf_control, gguf_curated
from nostroma_control.gguf_catalog import GGUFError

ROOT = Path(__file__).resolve().parents[2]
TOOL = ROOT / "packaging" / "gguf_catalog_tool.py"
COMMIT = "a" * 40
SHA = "b" * 64


def _load_tool():
    spec = importlib.util.spec_from_file_location("gguf_catalog_tool", ROOT / "packaging" / "gguf_catalog_tool.py")
    module = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(module)
    return module


def entry(**changes) -> dict:
    base = {
        "repo": "owner/repo", "commit": COMMIT, "group_key": "Model-Q4_K_M", "quant": "Q4_K_M",
        "title": "Model · Q4_K_M", "license": "apache-2.0", "note": "A short note.", "vision": False,
        "projector": None, "tags": ["chat"], "total_bytes": 10,
        "files": [{"path": "Model-Q4_K_M.gguf", "size": 10, "sha256": SHA}],
    }
    base.update(changes)
    return base


def opened(**changes) -> dict:
    base = {
        "repo": "owner/repo", "commit": COMMIT, "license": "apache-2.0", "projectors": [],
        "groups": [{
            "group_key": "Model-Q4_K_M", "quant": "Q4_K_M", "downloadable": True, "not_verified_for_text_chat": False,
            "total_bytes": 10, "files": [{"path": "Model-Q4_K_M.gguf", "size": 10, "sha256": SHA}],
        }],
    }
    base.update(changes)
    return base


class ShippedCatalogTests(unittest.TestCase):
    def test_the_shipped_catalog_is_valid_and_small(self):
        loaded = gguf_curated.load_catalog()
        self.assertEqual(loaded["schema_version"], 1)
        self.assertRegex(loaded["updated"], r"^\d{4}-\d{2}-\d{2}$")
        self.assertGreaterEqual(len(loaded["entries"]), 5)
        self.assertLessEqual(len(loaded["entries"]), 14)
        seen = set()
        for item in loaded["entries"]:
            self.assertNotIn((item["repo"].lower(), item["group_key"]), seen)
            seen.add((item["repo"].lower(), item["group_key"]))
            self.assertTrue(item["title"].strip())
            self.assertTrue(item["license"], f"{item['repo']} needs a named licence")
            self.assertTrue(item["files"])
            self.assertEqual(sum(f["size"] for f in item["files"]), item["total_bytes"])
            self.assertTrue(all(len(f["sha256"]) == 64 for f in item["files"]))
            if item["vision"]:
                self.assertTrue(item["projector"].startswith("mmproj"))
            else:
                self.assertIsNone(item["projector"])
        self.assertTrue(any(item["vision"] for item in loaded["entries"]), "one entry shows pictures")

    def test_invalid_entries_are_refused(self):
        bad_cases = [
            entry(total_bytes=11),
            entry(commit="main"),
            entry(unknown=1),
            entry(vision=True, projector=None),
            entry(vision=False, projector="mmproj-f16.gguf"),
            entry(group_key="../escape"),
            entry(files=[{"path": "Model-Q4_K_M.gguf", "size": 10, "sha256": "xyz"}]),
            entry(files=[{"path": "Model-Q4_K_M.gguf", "size": 10, "sha256": SHA},
                         {"path": "Model-Q4_K_M.gguf", "size": 0, "sha256": SHA}]),
            entry(files=[{"path": "mmproj-f16.gguf", "size": 10, "sha256": SHA}]),
        ]
        for bad in bad_cases:
            with self.assertRaises(GGUFError, msg=json.dumps(bad)[:120]):
                gguf_curated.validate_entry(bad)
        with self.assertRaises(GGUFError):
            gguf_curated.validate_catalog({"schema_version": 2, "updated": "2026-12-29", "models": []})
        with self.assertRaises(GGUFError):
            gguf_curated.validate_catalog({"schema_version": 1, "updated": "today", "models": []})
        with self.assertRaises(GGUFError):
            gguf_curated.validate_catalog({"schema_version": 1, "updated": "2026-12-29", "models": [entry(), entry()]})

    def test_verify_entry_reports_changes(self):
        good = gguf_curated.validate_entry(entry())
        self.assertEqual(gguf_curated.verify_entry(good, opened()), [])
        self.assertEqual(gguf_curated.entry_id(good), "owner/repo:Model-Q4_K_M")
        for changed, words in (
            (opened(commit="c" * 40), "commit changed"),
            (opened(license="mit"), "license changed"),
            (opened(groups=[]), "no longer in the repository"),
            (opened(groups=[{**opened()["groups"][0], "downloadable": False, "reason": "incomplete"}]), "not downloadable"),
            (opened(groups=[{**opened()["groups"][0], "not_verified_for_text_chat": True}]), "not verified"),
            (opened(groups=[{**opened()["groups"][0], "files": [{"path": "Model-Q4_K_M.gguf", "size": 10, "sha256": "d" * 64}]}]), "changed"),
            (opened(groups=[{**opened()["groups"][0], "total_bytes": 12}]), "size changed"),
        ):
            problems = gguf_curated.verify_entry(good, changed)
            self.assertTrue(any(words in line for line in problems), f"{words}: {problems}")
        vision = gguf_curated.validate_entry(entry(
            vision=True, projector="mmproj-f16.gguf", total_bytes=10,
            files=[{"path": "Model-Q4_K_M.gguf", "size": 10, "sha256": SHA}]))
        self.assertTrue(any("projector" in line for line in gguf_curated.verify_entry(vision, opened())))
        with_projector = opened(projectors=[{"name": "mmproj-f16.gguf", "path": "mmproj-f16.gguf", "downloadable": True}])
        self.assertEqual(gguf_curated.verify_entry(vision, with_projector), [])


class CatalogEntriesTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.env = {"NOSTROMA_DATA_DIR": str(self.root / "data"), "NOSTROMA_MODELS_DIR": str(self.root / "models"),
                    "NOSTROMA_PROFILE_DIR": str(self.root / "profiles")}
        patch = mock.patch.dict(os.environ, self.env)
        patch.start()
        self.addCleanup(patch.stop)

    def _record(self, shipped: dict, model_id: str) -> None:
        from nostroma_control import gguf_library
        record = {
            "schema_version": 1, "id": model_id, "source": "download", "repo": shipped["repo"],
            "commit": shipped["commit"], "revision": shipped["commit"], "group_key": shipped["group_key"],
            "quant": shipped["quant"], "title": shipped["title"], "license": shipped["license"],
            "files": [{"name": f["path"].rsplit("/", 1)[-1], "path": f"{model_id}/{f['path'].rsplit('/', 1)[-1]}",
                       "size": f["size"], "sha256": f["sha256"]} for f in shipped["files"]],
            "total_bytes": shipped["total_bytes"], "created": "2026-12-29T00:00:00Z", "status": "usable",
            "loadable": True, "reason": None, "context_length": 8192, "declared_context_length": 8192,
            "architecture": "llama", "block_count": 1, "embedding_length": 1, "head_count": 1,
            "head_count_kv": 1, "key_length": 1, "value_length": 1, "file_type": 1, "text_only": True,
            "projector": None,
        }
        gguf_library.save_record(record)

    def test_catalog_entries_marks_the_installed_verified_revision(self):
        shipped = gguf_curated.load_catalog()["entries"][0]
        self._record(shipped, "gguf-test-model-1234abcd")
        result = gguf_curated.catalog_entries()
        self.assertEqual(result["count"], len(gguf_curated.load_catalog()["entries"]))
        first = result["entries"][0]
        self.assertEqual(first["id"], gguf_curated.entry_id(shipped))
        self.assertEqual(first["installed"], {"id": "gguf-test-model-1234abcd", "ready": False})
        for other in result["entries"][1:]:
            self.assertIsNone(other["installed"])
        self.assertEqual(first["files"], shipped["files"])

    def test_catalog_control_prints_the_catalog(self):
        buffer = io.StringIO()
        with contextlib.redirect_stdout(buffer):
            code = gguf_control.main(["catalog"])
        self.assertEqual(code, 0)
        body = json.loads(buffer.getvalue())
        self.assertTrue(body["ok"])
        self.assertEqual(body["count"], len(body["entries"]))
        self.assertTrue(all("installed" in item for item in body["entries"]))
        self.assertEqual(body["entries"][0]["repo"], gguf_curated.load_catalog()["entries"][0]["repo"])


class FakeHF:
    def __init__(self):
        self.sha = hashlib.sha256(b"model-bytes").hexdigest()
        self.size = len(b"model-bytes")
        self.license = "apache-2.0"
        self.head = COMMIT            # the commit of main
        self.old_sha = None           # the SHA-256 of the pinned commit when it differs from main's
        self.fail_status = None       # when set, every request answers with this HTTP status
        self.mmproj = True

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, *args):
                pass

            def _json(self, code: int, value):
                body = json.dumps(value).encode("utf-8")
                self.send_response(code)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def do_GET(self):
                owner = self.server.owner
                path = urllib.parse.urlparse(self.path).path
                if owner.fail_status:
                    return self._json(owner.fail_status, {})
                if path.startswith("/api/models/owner/repo/revision/"):
                    rev = urllib.parse.unquote(path[len("/api/models/owner/repo/revision/"):])
                    if rev == "main":
                        sha = owner.head
                    elif len(rev) == 40 and all(c in "0123456789abcdef" for c in rev):
                        sha = rev
                    else:
                        return self._json(404, {})
                    card = {"license": owner.license} if owner.license else {}
                    return self._json(200, {"id": "owner/repo", "sha": sha, "cardData": card, "tags": ["gguf"]})
                if path.startswith("/api/models/owner/repo/tree/"):
                    commit = path.rsplit("/", 1)[1]
                    sha = owner.sha if commit == owner.head else (owner.old_sha or owner.sha)
                    files = [{"type": "file", "path": "Model-Q4_K_M.gguf", "size": owner.size,
                              "lfs": {"oid": sha, "size": owner.size}}]
                    if owner.mmproj:
                        files.append({"type": "file", "path": "mmproj-f16.gguf", "size": 4, "lfs": {"oid": "e" * 64, "size": 4}})
                    return self._json(200, files)
                return self._json(404, {})

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.server.owner = self
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    @property
    def endpoint(self) -> str:
        return f"http://127.0.0.1:{self.server.server_address[1]}"

    def close(self):
        self.server.shutdown()
        self.server.server_close()


class ToolTests(unittest.TestCase):
    def setUp(self):
        self.hf = FakeHF()
        self.addCleanup(self.hf.close)
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.catalog = Path(self.temp.name) / "catalog.json"
        patch = mock.patch.dict(os.environ, {"HF_ENDPOINT": self.hf.endpoint, "HF_TOKEN": ""})
        patch.start()
        self.addCleanup(patch.stop)
        self.tool = _load_tool()

    def run_tool_text(self, *argv: str) -> tuple[int, str]:
        buffer = io.StringIO()
        with contextlib.redirect_stdout(buffer), contextlib.redirect_stderr(buffer):
            code = self.tool.main(list(argv))
        return code, buffer.getvalue()

    def run_tool(self, *argv: str) -> int:
        return self.run_tool_text(*argv)[0]

    def _signed_feed(self, name: str, models: list[dict] | None, sequence: int = 1) -> Path:
        """A signed update feed in its own folder, trusted through NOSTROMA_UPDATE_TRUSTED_KEYS (path in self._trusted)."""
        from nostroma_control import feed as feedmod, signing
        key = signing.generate_key()
        self._trusted = Path(self.temp.name) / "trusted.json"
        self._trusted.write_text(json.dumps({"keys": [{"alg": "ed25519", "key_id": key["key_id"], "public": key["public"]}]}),
                                 encoding="utf-8")
        out = Path(self.temp.name) / name
        out.mkdir()
        members = {} if models is None else {"gguf_models": {"models": models}}
        payload = (json.dumps(_feed_doc(sequence=sequence, **members), indent=1, sort_keys=True) + "\n").encode()
        (out / feedmod.FEED_NAME).write_bytes(payload)
        (out / (feedmod.FEED_NAME + ".sig")).write_text(json.dumps(signing.sign_bytes(key, payload)), encoding="utf-8")
        return out

    def test_add_verify_list_and_offline_verify(self):
        self.assertEqual(self.run_tool("add", "owner/repo", "--group", "Q4_K_M", "--catalog", str(self.catalog),
                                       "--note", "A test model.", "--require-license"), 0)
        saved = json.loads(self.catalog.read_text(encoding="utf-8"))
        self.assertEqual(saved["schema_version"], 1)
        added = saved["models"][0]
        self.assertEqual(added["repo"], "owner/repo")
        self.assertEqual(added["commit"], COMMIT)
        self.assertEqual(added["group_key"], "Model-Q4_K_M")
        self.assertEqual(added["files"], [{"path": "Model-Q4_K_M.gguf", "size": self.hf.size, "sha256": self.hf.sha}])
        self.assertEqual(added["license"], "apache-2.0")
        self.assertFalse(added["vision"])
        self.assertNotIn(b"\r\n", self.catalog.read_bytes(), "the catalog file uses plain newlines")
        self.assertEqual(self.run_tool("add", "owner/repo", "--group", "Q4_K_M", "--catalog", str(self.catalog)), 0)
        self.assertEqual(len(json.loads(self.catalog.read_text(encoding="utf-8"))["models"]), 1, "adding again updates the entry")
        self.assertEqual(self.run_tool("verify", "--catalog", str(self.catalog)), 0)
        self.assertEqual(self.run_tool("verify", "--offline", "--catalog", str(self.catalog)), 0)
        self.assertEqual(self.run_tool("list", "--catalog", str(self.catalog)), 0)

    def test_add_with_projector_marks_vision_and_verify_reports_a_changed_repository(self):
        self.assertEqual(self.run_tool("add", "owner/repo", "--group", "Q4_K_M", "--projector", "mmproj-f16.gguf",
                                       "--catalog", str(self.catalog)), 0)
        saved = json.loads(self.catalog.read_text(encoding="utf-8"))["models"][0]
        self.assertTrue(saved["vision"])
        self.assertEqual(saved["projector"], "mmproj-f16.gguf")
        self.assertEqual(self.run_tool("verify", "--catalog", str(self.catalog)), 0)
        self.hf.sha = "f" * 64
        self.assertEqual(self.run_tool("verify", "--catalog", str(self.catalog)), 1)
        self.assertEqual(self.run_tool("verify", "--offline", "--catalog", str(self.catalog)), 0)

    def test_add_refuses_unknown_group_and_a_missing_licence(self):
        self.assertEqual(self.run_tool("add", "owner/repo", "--group", "Q8_0", "--catalog", str(self.catalog)), 2)
        self.assertFalse(self.catalog.exists())
        self.hf.license = None
        self.assertEqual(self.run_tool("add", "owner/repo", "--group", "Q4_K_M", "--require-license",
                                       "--catalog", str(self.catalog)), 2)
        self.assertFalse(self.catalog.exists())
        self.assertEqual(self.run_tool("add", "owner/repo", "--group", "Q4_K_M", "--license", "mit",
                                       "--catalog", str(self.catalog)), 0)
        saved = json.loads(self.catalog.read_text(encoding="utf-8"))["models"][0]
        self.assertEqual(saved["license"], "mit")
        self.assertEqual(self.run_tool("verify", "--catalog", str(self.catalog)), 1, "the card names no licence, so it changed")

    def test_verify_prints_the_entries_before_the_summary_on_one_stream(self):
        self.assertEqual(self.run_tool("add", "owner/repo", "--group", "Q4_K_M", "--catalog", str(self.catalog)), 0)
        self.hf.sha = "f" * 64
        done = subprocess.run([sys.executable, str(TOOL), "verify", "--catalog", str(self.catalog),
                               "--attempts", "1", "--retry-wait", "0"],
                              stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8", errors="replace",
                              env=os.environ, timeout=120, cwd=str(ROOT))
        self.assertEqual(done.returncode, 1, done.stdout)
        lines = [line.rstrip() for line in done.stdout.splitlines() if line.strip()]
        self.assertEqual(lines[0], "FAIL owner/repo:Model-Q4_K_M")
        self.assertTrue(lines[1].startswith("  - owner/repo:"), lines[:3])
        self.assertEqual(lines[-1], "1 problem(s) found; nothing was changed.")

    def test_verify_separates_an_unavailable_hugging_face_from_a_difference(self):
        self.assertEqual(self.run_tool("add", "owner/repo", "--group", "Q4_K_M", "--catalog", str(self.catalog)), 0)
        self.hf.fail_status = 503
        code, out = self.run_tool_text("verify", "--catalog", str(self.catalog), "--attempts", "2", "--retry-wait", "0")
        self.assertEqual(code, 2, out)
        self.assertIn("ERROR owner/repo:Model-Q4_K_M", out)
        self.assertNotIn("FAIL", out)
        self.assertIn("Hugging Face did not answer for 1 entry; nothing was changed.", out)
        self.assertEqual(self.run_tool("verify", "--offline", "--catalog", str(self.catalog)), 0, "the file is still valid")

    def test_verify_keeps_a_real_difference_and_an_unanswered_entry_apart(self):
        self.assertEqual(self.run_tool("add", "owner/repo", "--group", "Q4_K_M", "--catalog", str(self.catalog)), 0)
        saved = json.loads(self.catalog.read_text(encoding="utf-8"))
        saved["models"].append(dict(saved["models"][0], repo="other/repo"))
        self.catalog.write_text(json.dumps(saved), encoding="utf-8")
        self.hf.sha = "f" * 64  # owner/repo now differs; other/repo is not in the fake Hugging Face (404)
        code, out = self.run_tool_text("verify", "--catalog", str(self.catalog), "--attempts", "1", "--retry-wait", "0")
        self.assertEqual(code, 1, out)
        self.assertIn("FAIL owner/repo:Model-Q4_K_M", out)
        self.assertIn("ERROR other/repo:Model-Q4_K_M", out)
        self.assertIn("1 problem(s) found; nothing was changed.", out)
        self.assertIn("1 entry could not be checked because Hugging Face did not answer.", out)

    def test_verify_checks_the_gguf_models_member_of_a_signed_feed(self):
        self.catalog.write_text(json.dumps({"schema_version": 1, "updated": "2026-12-29", "models": []}), encoding="utf-8")
        good = entry(total_bytes=self.hf.size, files=[{"path": "Model-Q4_K_M.gguf", "size": self.hf.size, "sha256": self.hf.sha}])
        feed = self._signed_feed("feed", [good])
        with mock.patch.dict(os.environ, {"NOSTROMA_UPDATE_TRUSTED_KEYS": str(self._trusted)}):
            code, out = self.run_tool_text("verify", "--catalog", str(self.catalog), "--feed", str(feed), "--attempts", "1", "--retry-wait", "0")
        self.assertEqual(code, 0, out)
        self.assertIn("OK   feed owner/repo:Model-Q4_K_M", out)
        self.assertIn("1 entry matches Hugging Face.", out)
        bad = dict(good, files=[{"path": "Model-Q4_K_M.gguf", "size": self.hf.size, "sha256": "f" * 64}])
        feed_bad = self._signed_feed("feed-bad", [bad])
        with mock.patch.dict(os.environ, {"NOSTROMA_UPDATE_TRUSTED_KEYS": str(self._trusted)}):
            code, out = self.run_tool_text("verify", "--catalog", str(self.catalog), "--feed", str(feed_bad), "--attempts", "1", "--retry-wait", "0")
        self.assertEqual(code, 1, out)
        self.assertIn("FAIL feed owner/repo:Model-Q4_K_M", out)
        plain = self._signed_feed("feed-plain", None)
        with mock.patch.dict(os.environ, {"NOSTROMA_UPDATE_TRUSTED_KEYS": str(self._trusted)}):
            code, out = self.run_tool_text("verify", "--catalog", str(self.catalog), "--feed", str(plain), "--attempts", "1", "--retry-wait", "0")
        self.assertEqual(code, 0, out)
        self.assertIn("no gguf_models member; nothing to check.", out)

    def test_updates_reports_newer_commits_and_whether_main_changed_the_files(self):
        self.assertEqual(self.run_tool("add", "owner/repo", "--group", "Q4_K_M", "--catalog", str(self.catalog)), 0)
        code, out = self.run_tool_text("updates", "--catalog", str(self.catalog), "--attempts", "1", "--retry-wait", "0")
        self.assertEqual(code, 0, out)
        self.assertIn("UP TO DATE    owner/repo:Model-Q4_K_M", out)
        self.hf.head = "c" * 40
        code, out = self.run_tool_text("updates", "--catalog", str(self.catalog), "--attempts", "1", "--retry-wait", "0")
        self.assertEqual(code, 0, out)
        self.assertIn("SAME FILES    owner/repo:Model-Q4_K_M  (commit aaaaaaaaaaaa -> cccccccccccc", out)
        self.hf.sha = "f" * 64
        code, out = self.run_tool_text("updates", "--catalog", str(self.catalog), "--attempts", "1", "--retry-wait", "0")
        self.assertEqual(code, 0, out)
        self.assertIn("FILES CHANGED owner/repo:Model-Q4_K_M", out)

    def test_refresh_moves_a_pin_with_the_same_files_and_repairs_a_changed_entry(self):
        self.assertEqual(self.run_tool("add", "owner/repo", "--group", "Q4_K_M", "--note", "A test model.", "--tag", "chat",
                                       "--catalog", str(self.catalog)), 0)
        original = json.loads(self.catalog.read_text(encoding="utf-8"))["models"][0]
        self.hf.head = "c" * 40
        code, out = self.run_tool_text("refresh", "--catalog", str(self.catalog), "--attempts", "1", "--retry-wait", "0")
        self.assertEqual(code, 0, out)
        self.assertIn("PINNED owner/repo:Model-Q4_K_M  (commit aaaaaaaaaaaa -> cccccccccccc)", out)
        pinned = json.loads(self.catalog.read_text(encoding="utf-8"))["models"][0]
        self.assertEqual(pinned["commit"], "c" * 40)
        self.assertEqual(pinned["files"], original["files"])
        self.hf.head = "d" * 40
        self.hf.sha = "e" * 64
        self.assertEqual(self.run_tool("verify", "--catalog", str(self.catalog), "--attempts", "1", "--retry-wait", "0"), 1)
        code, out = self.run_tool_text("refresh", "--catalog", str(self.catalog), "--attempts", "1", "--retry-wait", "0")
        self.assertEqual(code, 0, out)
        self.assertIn("REFRESHED owner/repo:Model-Q4_K_M  (commit cccccccccccc -> dddddddddddd)", out)
        refreshed = json.loads(self.catalog.read_text(encoding="utf-8"))["models"][0]
        self.assertEqual(refreshed["commit"], "d" * 40)
        self.assertEqual(refreshed["files"][0]["sha256"], "e" * 64)
        self.assertEqual((refreshed["title"], refreshed["note"], refreshed["tags"]), (original["title"], "A test model.", ["chat"]))
        self.assertEqual(self.run_tool("verify", "--catalog", str(self.catalog), "--attempts", "1", "--retry-wait", "0"), 0)

    def test_refresh_leaves_for_review_an_entry_whose_main_changed_but_pin_still_matches(self):
        self.assertEqual(self.run_tool("add", "owner/repo", "--group", "Q4_K_M", "--catalog", str(self.catalog)), 0)
        before = self.catalog.read_text(encoding="utf-8")
        self.hf.old_sha = self.hf.sha
        self.hf.head = "d" * 40
        self.hf.sha = "e" * 64
        self.assertEqual(self.run_tool("verify", "--catalog", str(self.catalog), "--attempts", "1", "--retry-wait", "0"), 0)
        code, out = self.run_tool_text("refresh", "--catalog", str(self.catalog), "--attempts", "1", "--retry-wait", "0")
        self.assertEqual(code, 0, out)
        self.assertIn("REVIEW owner/repo:Model-Q4_K_M: main has different files (commit aaaaaaaaaaaa -> dddddddddddd); left for review.", out)
        self.assertEqual(self.catalog.read_text(encoding="utf-8"), before, "an entry left for review does not change the catalog")


def _feed_doc(**members) -> dict:
    document = {"schema_version": 1, "feed": "nostroma-updates", "channel": "stable", "sequence": 1,
                "generated_at": "2026-12-29T00:00:00Z", "expires_at": None}
    document.update(members)
    return document


class FeedCatalogTests(unittest.TestCase):
    """The curated catalog as the feed's optional ``gguf_models`` member (nostroma_control/feed.py, feed_models.load_gguf_catalog)."""

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.env = {"NOSTROMA_DATA_DIR": str(self.root / "data"), "NOSTROMA_MODELS_DIR": str(self.root / "models"),
                    "NOSTROMA_PROFILE_DIR": str(self.root / "profiles"), "NOSTROMA_COMPONENTS_DIR": str(self.root / "components")}
        patch = mock.patch.dict(os.environ, self.env)
        patch.start()
        self.addCleanup(patch.stop)
        self.key = __import__("nostroma_control.signing", fromlist=["generate_key"]).generate_key()
        self.trusted = {self.key["key_id"]: __import__("base64").b64decode(self.key["public"])}

    def _feed(self, name: str, sequence: int, models: list[dict] | None = None) -> Path:
        from nostroma_control import feed as feedmod
        from nostroma_control import signing
        out = self.root / name
        out.mkdir()
        members = {} if models is None else {"gguf_models": {"models": models}}
        payload = (json.dumps(_feed_doc(sequence=sequence, **members), indent=1, sort_keys=True) + "\n").encode()
        (out / feedmod.FEED_NAME).write_bytes(payload)
        (out / (feedmod.FEED_NAME + ".sig")).write_text(json.dumps(signing.sign_bytes(self.key, payload)), encoding="utf-8")
        return out

    def test_a_feed_without_the_member_keeps_the_embedded_catalog_unchanged(self):
        from nostroma_control import feed as feedmod, feed_models
        plain = feedmod.parse(json.dumps(_feed_doc()).encode(), source="s", key_id="k")
        self.assertIsNone(plain.gguf_models)
        self.assertEqual(plain.gguf_models_dropped, ())
        loaded = feed_models.load_gguf_catalog(str(self._feed("plain", 1)), trusted=self.trusted)
        self.assertIsNone(loaded.entries)
        result = gguf_curated.catalog_entries(feed=loaded)
        self.assertEqual(result["count"], len(gguf_curated.load_catalog()["entries"]))
        embedded = gguf_curated.load_catalog()
        self.assertEqual([e["id"] for e in result["entries"]], [gguf_curated.entry_id(e) for e in embedded["entries"]])
        self.assertEqual(result["updated"], embedded["updated"])

    def test_a_malformed_entry_is_dropped_and_the_rest_of_the_catalog_works(self):
        from nostroma_control import feed as feedmod
        good = entry(repo="owner/one")
        other = entry(repo="owner/two", group_key="Other-Q4_K_M", files=[{"path": "Other-Q4_K_M.gguf", "size": 10, "sha256": SHA}])
        with self.assertLogs("nostroma.feed", level="WARNING"):
            feed = feedmod.parse(json.dumps(_feed_doc(gguf_models={"models": [good, entry(total_bytes=11), other]})).encode(),
                                 source="s", key_id="k")
        self.assertEqual([item["repo"] for item in feed.gguf_models], ["owner/one", "owner/two"])
        self.assertEqual(len(feed.gguf_models_dropped), 1)
        self.assertNotIn("\n", feed.gguf_models_dropped[0])

    def test_the_signed_feed_replaces_the_catalog_and_an_empty_member_withdraws_it(self):
        from nostroma_control import feed_models
        one = entry(repo="owner/one")
        two = entry(repo="owner/two", group_key="Other-Q4_K_M", files=[{"path": "Other-Q4_K_M.gguf", "size": 10, "sha256": SHA}])
        loaded = feed_models.load_gguf_catalog(str(self._feed("f1", 5, [one])), trusted=self.trusted)
        self.assertEqual((loaded.via, len(loaded.entries), loaded.updated), ("feed", 1, "2026-12-29"))
        result = gguf_curated.catalog_entries(feed=loaded)
        self.assertEqual([e["repo"] for e in result["entries"]], ["owner/one"])
        self.assertTrue(feed_models.cache_file().is_file())
        # A newer feed adds a model and keeps the other: the old embedded catalog is not mixed in.
        loaded = feed_models.load_gguf_catalog(str(self._feed("f2", 6, [one, two])), trusted=self.trusted)
        self.assertEqual([e["repo"] for e in gguf_curated.catalog_entries(feed=loaded)["entries"]], ["owner/one", "owner/two"])
        # Offline, the last verified feed still serves the list.
        cached = feed_models.load_gguf_catalog(str(self.root / "gone"), trusted=self.trusted)
        self.assertEqual((cached.via, len(cached.entries)), ("cache", 2))
        # An empty member withdraws the whole catalog.
        empty = feed_models.load_gguf_catalog(str(self._feed("f3", 7, [])), trusted=self.trusted)
        self.assertEqual(gguf_curated.catalog_entries(feed=empty)["count"], 0)

    def test_catalog_control_reads_the_feed_and_falls_back_without_one(self):
        one = entry(repo="owner/one")
        out = self._feed("f1", 5, [one])
        with mock.patch("nostroma_control.signing.load_trusted_keys", return_value=self.trusted):
            buffer = io.StringIO()
            with contextlib.redirect_stdout(buffer):
                code = gguf_control.main(["catalog", "--feed", str(out)])
        self.assertEqual(code, 0)
        body = json.loads(buffer.getvalue())
        self.assertTrue(body["ok"])
        self.assertEqual(body["count"], 1)
        self.assertEqual(body["entries"][0]["id"], gguf_curated.entry_id(gguf_curated.validate_entry(one)))
        # Without a feed and without a cache: the embedded catalog is served.
        (self.root / "components" / ".updates" / "feed-models.json").unlink(missing_ok=True)
        buffer = io.StringIO()
        with contextlib.redirect_stdout(buffer):
            self.assertEqual(gguf_control.main(["catalog"]), 0)
        self.assertEqual(json.loads(buffer.getvalue())["count"], len(gguf_curated.load_catalog()["entries"]))

    def test_feed_tool_build_and_verify_the_gguf_models_member(self):
        from nostroma_control import feed as feedmod, signing
        spec = importlib.util.spec_from_file_location("feed_tool", ROOT / "packaging" / "feed_tool.py")
        feed_tool = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(feed_tool)
        folder = self.root / "curated"
        folder.mkdir()
        (folder / "one.entry.json").write_text(json.dumps(entry(repo="owner/one")), encoding="utf-8")
        (folder / "two.entry.json").write_text(json.dumps(entry(repo="owner/two", group_key="Other-Q4_K_M",
                                                                      files=[{"path": "Other-Q4_K_M.gguf", "size": 10, "sha256": SHA}])),
                                               encoding="utf-8")
        out = self.root / "rel"
        document = feed_tool.build_feed(out, key=self.key, sequence=3, gguf_models_dir=folder)
        self.assertEqual([m["repo"] for m in document["gguf_models"]["models"]], ["owner/one", "owner/two"])
        loaded = feedmod.fetch(str(out), self.trusted)
        self.assertEqual([m["repo"] for m in loaded.gguf_models], ["owner/one", "owner/two"])
        self.assertEqual(loaded.gguf_models_dropped, ())
        # An invalid entry stops the build: Control would leave it out.
        (folder / "bad.entry.json").write_text(json.dumps(entry(repo="owner/bad", total_bytes=99)), encoding="utf-8")
        with self.assertRaises(SystemExit):
            feed_tool.build_feed(self.root / "rel2", key=self.key, sequence=4, gguf_models_dir=folder)


    def test_export_feed_writes_the_curated_catalog_and_clears_old_entry_files(self):
        from nostroma_control import feed as feedmod
        spec = importlib.util.spec_from_file_location("feed_tool", ROOT / "packaging" / "feed_tool.py")
        feed_tool = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(feed_tool)
        tool = _load_tool()
        catalog = self.root / "catalog.json"
        # The catalog order is owner/two then owner/one: the export keeps it, not the file-name order.
        entries = [entry(repo="owner/two", group_key="Other-Q4_K_M", files=[{"path": "Other-Q4_K_M.gguf", "size": 10, "sha256": SHA}]),
                   entry(repo="owner/one")]
        catalog.write_text(json.dumps(gguf_curated.dump_catalog(entries), indent=2), encoding="utf-8")
        folder = self.root / "gguf-models"
        folder.mkdir()
        (folder / "stale.entry.json").write_text("{}", encoding="utf-8")
        with contextlib.redirect_stdout(io.StringIO()) as out:
            code = tool.main(["export-feed", str(folder), "--catalog", str(catalog)])
        self.assertEqual(code, 0, out.getvalue())
        self.assertIn("Wrote 2 entries", out.getvalue())
        names = sorted(p.name for p in folder.glob("*.entry.json"))
        self.assertEqual(len(names), 2)
        self.assertNotIn("stale.entry.json", names)
        self.assertEqual([json.loads((folder / name).read_text(encoding="utf-8"))["repo"] for name in names],
                         ["owner/two", "owner/one"])
        # build-feed reads the exported folder: the signed feed carries the same entries in the same order.
        document = feed_tool.build_feed(self.root / "rel-export", key=self.key, sequence=5, gguf_models_dir=folder)
        self.assertEqual([m["repo"] for m in document["gguf_models"]["models"]], ["owner/two", "owner/one"])
        loaded = feedmod.fetch(str(self.root / "rel-export"), self.trusted)
        self.assertEqual([m["repo"] for m in loaded.gguf_models], ["owner/two", "owner/one"])


if __name__ == "__main__":
    unittest.main()
