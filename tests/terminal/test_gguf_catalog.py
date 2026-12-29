"""Phase 1.2: fake Hugging Face catalog, commit pins, token handling and classification hints."""

from __future__ import annotations

import hashlib
import json
import os
import socket
import tempfile
import threading
import unittest
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from unittest import mock

from nostroma_control import gguf_catalog
from nostroma_control.gguf_catalog import GGUFError

COMMIT = "a" * 40
TOKEN = "hf_secret_token_do_not_print"


def lfs_row(path: str, data: bytes, *, omit_lfs=False) -> dict:
    row = {"type": "file", "path": path, "size": len(data)}
    if not omit_lfs:
        row["lfs"] = {"oid": hashlib.sha256(data).hexdigest(), "size": len(data), "pointerSize": 130}
    return row


def fake_tree() -> list[dict]:
    files = []
    for name in ("Qwen2.5-7B-Instruct-Q4_K_M.gguf", "Qwen2.5-14B-Instruct-Q4_K_M.gguf"):
        files.append(lfs_row(name, name.encode() * 4))
    for index in (1, 2):
        name = f"Qwen2.5-7B-Instruct-Q8_0-{index:05d}-of-00002.gguf"
        files.append(lfs_row(f"quant/{name}", (name + "x").encode()))
    files.append(lfs_row("Qwen2.5-7B-Instruct-IQ4_XS-00001-of-00002.gguf", b"one shard only" * 5))
    files.append(lfs_row("NoPin-Q4_K_M.gguf", b"has no lfs metadata", omit_lfs=True))
    files.append(lfs_row("mmproj-Qwen2.5-7B-f16.gguf", b"projector"))
    files.append(lfs_row("mmproj-NoPin-f16.gguf", b"unpinned projector", omit_lfs=True))
    files.append(lfs_row("bge-small-embeddings-Q8_0.gguf", b"embedding model"))
    files.append({"type": "file", "path": "README.md", "size": 50})
    files.append({"type": "directory", "path": "quant", "size": 0})
    return files


class FakeHF:
    def __init__(self):
        self.seen_headers: list[dict] = []
        self.seen_paths: list[str] = []
        self.redirect_to: str | None = None
        self.owner = self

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
                owner.seen_headers.append({k.lower(): v for k, v in self.headers.items()})
                owner.seen_paths.append(self.path)
                parsed = urllib.parse.urlparse(self.path)
                path = parsed.path
                if owner.redirect_to and path == "/api/models":
                    self.send_response(302)
                    self.send_header("Location", owner.redirect_to)
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
                if path == "/api/models":
                    if urllib.parse.parse_qs(parsed.query).get("search") == ["boom"]:
                        return self._json(429, {})
                    return self._json(200, [
                        {"id": "owner/repo", "downloads": 123, "likes": 4, "tags": ["gguf", "license:apache-2.0"]},
                        {"id": "not-a-repo"},
                    ])
                if path == "/api/models/owner/repo/revision/main":
                    return self._json(200, {
                        "id": "owner/repo", "sha": COMMIT, "downloads": 123, "likes": 4,
                        "cardData": {"license": "apache-2.0"}, "tags": ["gguf", "text-generation"],
                    })
                if path == f"/api/models/owner/repo/tree/{COMMIT}":
                    return self._json(200, fake_tree())
                if path == "/api/models/gated/repo/revision/main":
                    return self._json(403, {"error": "gated"})
                if path == "/api/models/missing/repo/revision/main":
                    return self._json(404, {"error": "not found"})
                if path == "/api/models/evil/repo/revision/main":
                    return self._json(200, {"id": "evil/repo", "sha": COMMIT, "tags": []})
                if path == f"/api/models/evil/repo/tree/{COMMIT}":
                    return self._json(200, [{"type": "file", "path": "../escape.gguf",
                                             "lfs": {"oid": "a" * 64, "size": 3}}])
                if path == "/api/models/norev/repo/revision/main":
                    return self._json(200, {"id": "norev/repo", "sha": "not-a-commit"})
                return self._json(404, {})

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.server.owner = self
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    @property
    def endpoint(self) -> str:
        return f"http://127.0.0.1:{self.server.server_address[1]}"

    def close(self):
        self.server.shutdown()
        self.server.server_close()


class CatalogTests(unittest.TestCase):
    def setUp(self):
        self.hf = FakeHF()
        self.addCleanup(self.hf.close)
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        patch = mock.patch.dict(os.environ, {"HF_ENDPOINT": self.hf.endpoint, "HF_TOKEN": TOKEN})
        patch.start()
        self.addCleanup(patch.stop)

    def test_repository_reference_and_endpoint_rules(self):
        self.assertEqual(gguf_catalog.parse_repo_ref("owner/repo"), "owner/repo")
        self.assertEqual(gguf_catalog.parse_repo_ref("https://huggingface.co/owner/repo"), "owner/repo")
        self.assertEqual(gguf_catalog.parse_repo_ref(f"{self.hf.endpoint}/owner/repo", endpoint=self.hf.endpoint), "owner/repo")
        for bad in ("", "owner", "owner/repo/extra", "https://evil.example/owner/repo", "owner/../repo",
                    "owner/repo?x=1", "https://huggingface.co/owner/repo/blob/main/x.gguf"):
            with self.assertRaises(GGUFError):
                gguf_catalog.parse_repo_ref(bad, endpoint=self.hf.endpoint)
        with self.assertRaises(GGUFError):
            gguf_catalog.hf_endpoint({"HF_ENDPOINT": "http://example.com"})
        with self.assertRaises(GGUFError):
            gguf_catalog.hf_endpoint({"HF_ENDPOINT": "ftp://example.com"})
        self.assertEqual(gguf_catalog.hf_endpoint({}), "https://huggingface.co")

    def test_search_uses_endpoint_and_token_only_there_and_never_returns_token(self):
        result = gguf_catalog.search_repositories("qwen gguf")
        self.assertEqual(result["count"], 1)
        repo = result["repos"][0]
        self.assertEqual(repo["repo"], "owner/repo")
        self.assertEqual(repo["url"], f"{self.hf.endpoint}/owner/repo")
        self.assertEqual(repo["downloads"], 123)
        self.assertEqual(repo["likes"], 4)
        self.assertEqual(repo["license"], "apache-2.0")
        self.assertNotIn(TOKEN, json.dumps(result))
        self.assertIn(f"search={'qwen+gguf'}".replace("=", "="), self.hf.seen_paths[0])
        self.assertEqual(self.hf.seen_headers[0].get("authorization"), f"Bearer {TOKEN}")
        with self.assertRaises(GGUFError) as ctx:
            gguf_catalog.search_repositories("boom")
        self.assertEqual(ctx.exception.code, "rate_limited")
        self.assertNotIn(TOKEN, str(ctx.exception))

    def test_catalog_redirect_does_not_forward_token_to_another_host(self):
        other = FakeHF()
        self.addCleanup(other.close)
        self.hf.redirect_to = f"{other.endpoint}/api/models?search=qwen&filter=gguf&limit=20&sort=downloads&direction=-1"
        result = gguf_catalog.search_repositories("qwen")
        self.assertEqual(result["count"], 1)
        self.assertEqual(self.hf.seen_headers[0].get("authorization"), f"Bearer {TOKEN}")
        self.assertNotIn("authorization", other.seen_headers[0])

    def test_open_repository_returns_pinned_groups_split_sets_projectors_and_hints(self):
        result = gguf_catalog.open_repository("owner/repo")
        self.assertEqual(result["repo"], "owner/repo")
        self.assertEqual(result["revision"], "main")
        self.assertEqual(result["commit"], COMMIT)
        self.assertEqual(result["license"], "apache-2.0")
        self.assertEqual(result["card_url"], f"{self.hf.endpoint}/owner/repo")
        self.assertFalse(result["gated"])
        self.assertNotIn(TOKEN, json.dumps(result))
        groups = {g["base"]: g for g in result["groups"]}
        self.assertEqual(set(groups), {
            "Qwen2.5-7B-Instruct-Q4_K_M", "Qwen2.5-14B-Instruct-Q4_K_M",
            "Qwen2.5-7B-Instruct-Q8_0", "Qwen2.5-7B-Instruct-IQ4_XS", "NoPin-Q4_K_M",
            "bge-small-embeddings-Q8_0",
        })
        seven = groups["Qwen2.5-7B-Instruct-Q4_K_M"]
        fourteen = groups["Qwen2.5-14B-Instruct-Q4_K_M"]
        self.assertNotEqual(seven["group_key"], fourteen["group_key"])
        self.assertEqual(seven["quant"], "Q4_K_M")
        self.assertTrue(seven["complete"] and seven["downloadable"])
        self.assertEqual(seven["files"][0]["size"], len("Qwen2.5-7B-Instruct-Q4_K_M.gguf" * 4))
        self.assertEqual(len(seven["files"][0]["sha256"]), 64)

        split = groups["Qwen2.5-7B-Instruct-Q8_0"]
        self.assertTrue(split["complete"])
        self.assertEqual(split["group_key"], "quant/Qwen2.5-7B-Instruct-Q8_0")
        self.assertEqual([f["shard_index"] for f in split["files"]], [1, 2])
        self.assertEqual(split["total_bytes"], sum(f["size"] for f in split["files"]))
        self.assertEqual(split["files"][0]["path"], "quant/Qwen2.5-7B-Instruct-Q8_0-00001-of-00002.gguf")

        incomplete = groups["Qwen2.5-7B-Instruct-IQ4_XS"]
        self.assertFalse(incomplete["complete"] or incomplete["downloadable"])
        self.assertEqual(incomplete["missing_shards"], ["Qwen2.5-7B-Instruct-IQ4_XS-00002-of-00002.gguf"])
        self.assertIn("incomplete", incomplete["reason"].lower())

        no_pin = groups["NoPin-Q4_K_M"]
        self.assertFalse(no_pin["downloadable"])
        self.assertIn("SHA-256", no_pin["reason"])

        hinted = groups["bge-small-embeddings-Q8_0"]
        self.assertTrue(hinted["not_verified_for_text_chat"])
        self.assertIn("text-chat", hinted["hint"])

        projectors = {p["path"]: p for p in result["projectors"]}
        self.assertEqual(set(projectors), {"mmproj-Qwen2.5-7B-f16.gguf", "mmproj-NoPin-f16.gguf"})
        pinned = projectors["mmproj-Qwen2.5-7B-f16.gguf"]
        self.assertTrue(pinned["usable"] and pinned["downloadable"])
        self.assertEqual(pinned["size"], len(b"projector"))
        self.assertEqual(len(pinned["sha256"]), 64)
        unpinned = projectors["mmproj-NoPin-f16.gguf"]
        self.assertFalse(unpinned["usable"] or unpinned["downloadable"])
        self.assertIn("SHA-256", unpinned["reason"])
        self.assertFalse({f["path"] for g in result["groups"] for f in g["files"]} & set(projectors))
        self.assertTrue(seven["files"][0]["sha256"])
        self.assertIn(f"/api/models/owner/repo/tree/{COMMIT}", self.hf.seen_paths[1])
        self.assertEqual(self.hf.seen_headers[1].get("authorization"), f"Bearer {TOKEN}")

    def test_download_url_is_pinned_sanitized_and_refuses_bad_paths(self):
        url = gguf_catalog.download_url(self.hf.endpoint, "owner/repo", COMMIT, "sub dir/Model Q4.gguf")
        self.assertEqual(url, f"{self.hf.endpoint}/owner/repo/resolve/{COMMIT}/sub%20dir/Model%20Q4.gguf")
        for path in ("../escape.gguf", "/absolute.gguf", "a\\b.gguf", ""):
            with self.assertRaises(GGUFError):
                gguf_catalog.download_url(self.hf.endpoint, "owner/repo", COMMIT, path)
        with self.assertRaises(GGUFError):
            gguf_catalog.download_url(self.hf.endpoint, "owner/repo", "main", "a.gguf")

    def test_gated_missing_offline_and_unsafe_tree_have_plain_errors_without_token(self):
        cases = [("gated/repo", "gated", "accept its license", True), ("missing/repo", "not_found", "not found", False)]
        for ref, code, words, needs_card in cases:
            with self.assertRaises(GGUFError) as ctx:
                gguf_catalog.open_repository(ref)
            self.assertEqual(ctx.exception.code, code)
            self.assertIn(words, str(ctx.exception))
            if needs_card:
                self.assertIn(f"{self.hf.endpoint}/{ref}", str(ctx.exception))
            self.assertNotIn(TOKEN, str(ctx.exception))
        with self.assertRaises(GGUFError) as ctx:
            gguf_catalog.open_repository("evil/repo")
        self.assertEqual(ctx.exception.code, "unsafe_path")
        with self.assertRaises(GGUFError) as ctx:
            gguf_catalog.open_repository("norev/repo")
        self.assertEqual(ctx.exception.code, "invalid_response")
        # A closed loopback port: offline, quickly, with no token in the message.
        sock = socket.socket()
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
        sock.close()
        with mock.patch.dict(os.environ, {"HF_ENDPOINT": f"http://127.0.0.1:{port}"}):
            with self.assertRaises(GGUFError) as ctx:
                gguf_catalog.open_repository("owner/repo")
        self.assertEqual(ctx.exception.code, "offline")
        self.assertNotIn(TOKEN, str(ctx.exception))

    def test_no_token_is_sent_when_environment_has_none(self):
        with mock.patch.dict(os.environ, {"HF_TOKEN": ""}):
            gguf_catalog.open_repository("owner/repo")
        self.assertNotIn("authorization", self.hf.seen_headers[-1])


if __name__ == "__main__":
    unittest.main()
