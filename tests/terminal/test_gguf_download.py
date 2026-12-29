"""Phase 1.3: pinned generic GGUF downloads, resume, cancel, checksum, disk space and serialization."""

from __future__ import annotations

import hashlib
import json
import os
import tempfile
import threading
import time
import unittest
import urllib.parse
from collections import namedtuple
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest import mock

from tests.terminal._gguf_fixtures import gguf_bytes
from nostroma_control import gguf_catalog, gguf_download, gguf_library, transfer
from nostroma_control import gguf_preflight
from nostroma_control.gguf_catalog import GGUFError

COMMIT = "b" * 40
TOKEN = "hf_secret_download_token"
_Usage = namedtuple("_Usage", "total used free")


def make_group(entries: list[tuple[str, bytes]], *, base: str, quant: str = "Q4_K_M", group_key: str | None = None) -> dict:
    files = []
    for repo_path, data in entries:
        files.append({"path": repo_path, "name": repo_path.rsplit("/", 1)[-1], "size": len(data),
                      "sha256": hashlib.sha256(data).hexdigest(), "shard_index": None})
    return {
        "group_key": group_key or base, "dir": "", "base": base, "quant": quant, "files": files,
        "total_bytes": sum(len(data) for _path, data in entries), "complete": True, "downloadable": True,
        "missing_shards": [], "reason": None, "not_verified_for_text_chat": False, "hint": None,
    }


class FakeServer:
    def __init__(self):
        self.routes: dict[str, dict] = {}
        self.requests: list[dict] = []
        self.started = threading.Event()
        owner = self

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, *args):
                pass

            def do_GET(self):
                parsed = urllib.parse.urlparse(self.path)
                headers = {k.lower(): v for k, v in self.headers.items()}
                owner.requests.append({"path": parsed.path, "headers": headers})
                route = owner.routes.get(parsed.path)
                if route is None:
                    self.send_response(404)
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
                owner.started.set()
                gate = route.get("gate")
                if gate is not None:
                    gate.wait(15)
                if route.get("redirect"):
                    self.send_response(302)
                    self.send_header("Location", route["redirect"])
                    self.send_header("Content-Length", "0")
                    self.send_header("Connection", "close")
                    self.end_headers()
                    return
                data = route["data"]
                start = 0
                rng = headers.get("range")
                if rng:
                    unit, _, spec = rng.partition("=")
                    if unit == "bytes" and spec.endswith("-"):
                        start = int(spec[:-1])
                if start >= len(data):
                    self.send_response(416)
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
                body = data[start:]
                self.send_response(206 if start else 200)
                self.send_header("Content-Type", "application/octet-stream")
                self.send_header("Content-Length", str(len(body)))
                self.send_header("Accept-Ranges", "bytes")
                if start:
                    self.send_header("Content-Range", f"bytes {start}-{len(data) - 1}/{len(data)}")
                self.send_header("Connection", "close")
                self.end_headers()
                delay = float(route.get("delay", 0))
                chunk = int(route.get("chunk", 1 << 20))
                if delay:
                    for offset in range(0, len(body), chunk):
                        try:
                            self.wfile.write(body[offset:offset + chunk])
                            self.wfile.flush()
                        except (BrokenPipeError, ConnectionResetError):
                            return
                        time.sleep(delay)
                else:
                    try:
                        self.wfile.write(body)
                    except (BrokenPipeError, ConnectionResetError):
                        pass

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    @property
    def endpoint(self) -> str:
        return f"http://127.0.0.1:{self.server.server_address[1]}"

    def route(self, repo_path: str, data: bytes | None = None, *, redirect: str | None = None,
              gate: threading.Event | None = None, delay: float = 0, chunk: int = 1 << 20):
        path = urllib.parse.urlparse(gguf_catalog.download_url(self.endpoint, "owner/repo", COMMIT, repo_path)).path
        self.routes[path] = {"data": data or b"", "redirect": redirect, "gate": gate, "delay": delay, "chunk": chunk}
        return path

    def close(self):
        self.server.shutdown()
        self.server.server_close()


class DownloadTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.data = self.root / "data"
        self.models = self.root / "models"
        self.hf = FakeServer()
        self.addCleanup(self.hf.close)
        patch = mock.patch.dict(os.environ, {
            "NOSTROMA_DATA_DIR": str(self.data),
            "NOSTROMA_MODELS_DIR": str(self.models),
            "NOSTROMA_PROFILE_DIR": str(self.root / "profiles"),
            "HF_ENDPOINT": self.hf.endpoint,
            "HF_TOKEN": TOKEN,
        })
        patch.start()
        self.addCleanup(patch.stop)

    def test_download_pinned_group_writes_record_and_is_idempotent(self):
        data = gguf_bytes(architecture="qwen2")
        group = make_group([("subdir/My-Model-Q4_K_M.gguf", data)], base="My-Model-Q4_K_M")
        self.hf.route("subdir/My-Model-Q4_K_M.gguf", data)
        events = []
        record = gguf_download.download_group(group, repo="owner/repo", commit=COMMIT, license="apache-2.0",
                                             tags=["gguf"], progress=events.append)
        model_id = gguf_library.download_model_id("owner/repo", COMMIT, "My-Model-Q4_K_M")
        self.assertEqual(record["id"], model_id)
        self.assertEqual(record["source"], "download")
        self.assertEqual(record["commit"], COMMIT)
        self.assertEqual(record["status"], "usable")
        self.assertTrue(record["loadable"])
        self.assertEqual(record["license"], "apache-2.0")
        self.assertEqual(record["title"], "owner/repo · Q4_K_M")
        self.assertEqual(record["files"][0]["path"], f"{model_id}/My-Model-Q4_K_M.gguf")
        self.assertEqual(record["total_bytes"], len(data))
        self.assertEqual(record["context_length"], 8192)
        self.assertEqual(record["architecture"], "qwen2")
        target = self.models / "gguf" / model_id / "My-Model-Q4_K_M.gguf"
        self.assertEqual(target.read_bytes(), data)
        self.assertEqual(gguf_library.read_record(model_id)["id"], model_id)
        self.assertEqual(len(self.hf.requests), 1)
        expected_path = urllib.parse.urlparse(gguf_catalog.download_url(self.hf.endpoint, "owner/repo", COMMIT,
                                                                       "subdir/My-Model-Q4_K_M.gguf")).path
        self.assertEqual(self.hf.requests[0]["path"], expected_path)
        self.assertEqual(self.hf.requests[0]["headers"].get("authorization"), f"Bearer {TOKEN}")
        self.assertEqual(gguf_download.download_status(model_id)["state"], "done")
        self.assertEqual(events[-1]["state"], "done")
        self.assertEqual(events[-1]["done_bytes"], len(data))
        self.assertTrue(all(TOKEN not in json.dumps(x) for x in (record, gguf_download.download_status(model_id))))
        # A second call verifies the files and does not hit the network again.
        again = gguf_download.download_group(group, repo="owner/repo", commit=COMMIT)
        self.assertEqual(again["id"], model_id)
        self.assertEqual(len(self.hf.requests), 1)
        self.assertEqual(gguf_library.read_record(model_id)["created"], record["created"])

    def test_split_set_downloads_all_shards_as_one_model(self):
        first = gguf_bytes(architecture="qwen2")
        second = gguf_bytes(architecture=None, projector_type=None, file_type=None)
        base = "Split-Model-Q4_K_M"
        entries = [(f"{base}-00001-of-00002.gguf", first), (f"{base}-00002-of-00002.gguf", second)]
        group = make_group(entries, base=base)
        path = self.hf.route(entries[0][0], first)
        self.hf.route(entries[1][0], second)
        record = gguf_download.download_group(group, repo="owner/repo", commit=COMMIT)
        self.assertEqual(len(record["files"]), 2)
        self.assertEqual(record["total_bytes"], len(first) + len(second))
        for item in record["files"]:
            self.assertTrue((self.models / "gguf" / item["path"]).is_file())
        self.assertEqual(len(self.hf.requests), 2)
        self.assertEqual(self.hf.requests[0]["path"], path)

    def test_projector_is_optional_and_can_be_added_to_an_existing_text_record(self):
        data = gguf_bytes(architecture="qwen2")
        projector_data = gguf_bytes(architecture="clip", projector_type="clip")
        base = "Vision-Model-Q4_K_M"
        group = make_group([(f"{base}.gguf", data)], base=base)
        self.hf.route(f"{base}.gguf", data)
        self.hf.route("mmproj/Vision/mmproj-Vision-f16.gguf", projector_data)
        projector = {"path": "mmproj/Vision/mmproj-Vision-f16.gguf", "name": "mmproj-Vision-f16.gguf",
                     "size": len(projector_data), "sha256": hashlib.sha256(projector_data).hexdigest(),
                     "downloadable": True, "usable": True}
        model_id = gguf_library.download_model_id("owner/repo", COMMIT, base)
        first = gguf_download.download_group(group, repo="owner/repo", commit=COMMIT)
        self.assertIsNone(first["projector"])
        self.assertTrue(first["text_only"])
        self.assertEqual(first["total_bytes"], len(data))
        self.assertEqual(len(self.hf.requests), 1)

        second = gguf_download.download_group(group, repo="owner/repo", commit=COMMIT, projector=projector)
        self.assertEqual(second["id"], model_id)
        self.assertEqual(second["created"], first["created"])
        self.assertEqual([item["name"] for item in second["files"]], [f"{base}.gguf"])
        self.assertEqual(second["projector"], {"path": f"{model_id}/mmproj-Vision-f16.gguf",
                                                "name": "mmproj-Vision-f16.gguf", "size": len(projector_data),
                                                "sha256": hashlib.sha256(projector_data).hexdigest()})
        self.assertFalse(second["text_only"])
        self.assertEqual(second["total_bytes"], len(data) + len(projector_data))
        self.assertEqual((self.models / "gguf" / model_id / "mmproj-Vision-f16.gguf").read_bytes(), projector_data)
        self.assertEqual(len(self.hf.requests), 2)

        again = gguf_download.download_group(group, repo="owner/repo", commit=COMMIT, projector=projector)
        self.assertEqual(again["projector"], second["projector"])
        self.assertEqual(len(self.hf.requests), 2)
        with self.assertRaises(GGUFError) as ctx:
            gguf_download.download_group(group, repo="owner/repo", commit=COMMIT)
        self.assertEqual(ctx.exception.code, "conflict")
        other = {**projector, "path": "mmproj/Other/mmproj-Other-f16.gguf", "name": "mmproj-Other-f16.gguf",
                 "sha256": "e" * 64}
        with self.assertRaises(GGUFError) as ctx:
            gguf_download.download_group(group, repo="owner/repo", commit=COMMIT, projector=other)
        self.assertEqual(ctx.exception.code, "conflict")
        self.assertEqual(len(self.hf.requests), 2)
        for bad, code in (({**projector, "downloadable": False, "reason": "no hash"}, "incomplete"),
                          ({**projector, "path": "model.gguf"}, "invalid"),
                          ({**projector, "path": "../mmproj.gguf"}, "unsafe_path")):
            with self.assertRaises(GGUFError) as ctx:
                gguf_download.download_group(group, repo="owner/repo", commit=COMMIT, projector=bad)
            self.assertEqual(ctx.exception.code, code)

    def test_cancel_keeps_part_and_second_call_resumes_with_range(self):
        data = gguf_bytes(architecture="qwen2")
        group = make_group([("Slow-Model-Q4_K_M.gguf", data)], base="Slow-Model-Q4_K_M")
        self.hf.route("Slow-Model-Q4_K_M.gguf", data, delay=0.02, chunk=48)
        model_id = gguf_library.download_model_id("owner/repo", COMMIT, "Slow-Model-Q4_K_M")
        part = self.models / "gguf" / model_id / "Slow-Model-Q4_K_M.gguf.part"
        cancelled = {"done": False}

        def progress(event):
            if event["state"] == "downloading" and event["file_bytes"] >= 48 and not cancelled["done"]:
                cancelled["done"] = True
                gguf_download.cancel_download(model_id)

        with self.assertRaises(GGUFError) as ctx:
            gguf_download.download_group(group, repo="owner/repo", commit=COMMIT, progress=progress)
        self.assertEqual(ctx.exception.code, "cancelled")
        self.assertTrue(part.is_file())
        self.assertGreater(part.stat().st_size, 0)
        self.assertIsNone(gguf_library.read_record(model_id, missing_ok=True))
        self.assertEqual(gguf_download.download_status(model_id)["state"], "cancelled")
        first_size = part.stat().st_size
        self.hf.routes[next(iter(self.hf.routes))]["delay"] = 0
        self.hf.routes[next(iter(self.hf.routes))]["chunk"] = 1 << 20
        record = gguf_download.download_group(group, repo="owner/repo", commit=COMMIT)
        self.assertEqual(record["id"], model_id)
        self.assertIn("range", self.hf.requests[-1]["headers"])
        self.assertTrue(self.hf.requests[-1]["headers"]["range"].startswith(f"bytes={first_size}-"))
        final = self.models / "gguf" / model_id / "Slow-Model-Q4_K_M.gguf"
        self.assertEqual(final.read_bytes(), data)
        self.assertFalse(part.exists())

    def test_checksum_mismatch_keeps_bad_sidecar_and_retry_starts_clean(self):
        good = gguf_bytes(architecture="qwen2")
        wrong = bytes([(b + 1) % 256 for b in good])
        group = make_group([("Wrong-Model-Q4_K_M.gguf", good)], base="Wrong-Model-Q4_K_M")
        path = self.hf.route("Wrong-Model-Q4_K_M.gguf", wrong)
        model_id = gguf_library.download_model_id("owner/repo", COMMIT, "Wrong-Model-Q4_K_M")
        target = self.models / "gguf" / model_id
        with self.assertRaises(GGUFError) as ctx:
            gguf_download.download_group(group, repo="owner/repo", commit=COMMIT)
        self.assertEqual(ctx.exception.code, "checksum")
        self.assertIn("Wrong-Model-Q4_K_M.gguf.bad", str(ctx.exception))
        self.assertTrue((target / "Wrong-Model-Q4_K_M.gguf.bad").is_file())
        self.assertFalse((target / "Wrong-Model-Q4_K_M.gguf").exists())
        self.assertIsNone(gguf_library.read_record(model_id, missing_ok=True))
        self.assertEqual(gguf_download.download_status(model_id)["state"], "error")
        self.hf.routes[path]["data"] = good
        record = gguf_download.download_group(group, repo="owner/repo", commit=COMMIT)
        self.assertEqual(record["status"], "usable")
        self.assertTrue((target / "Wrong-Model-Q4_K_M.gguf").is_file())
        self.assertFalse((target / "Wrong-Model-Q4_K_M.gguf.bad").exists())

    def test_disk_full_refused_before_creating_folder_or_requesting_bytes(self):
        data = gguf_bytes(architecture="qwen2")
        group = make_group([("Disk-Model-Q4_K_M.gguf", data)], base="Disk-Model-Q4_K_M")
        self.hf.route("Disk-Model-Q4_K_M.gguf", data)
        model_id = gguf_library.download_model_id("owner/repo", COMMIT, "Disk-Model-Q4_K_M")
        with mock.patch.object(gguf_download.shutil, "disk_usage", return_value=_Usage(10, 10, 0)):
            with self.assertRaises(GGUFError) as ctx:
                gguf_download.download_group(group, repo="owner/repo", commit=COMMIT)
        self.assertEqual(ctx.exception.code, "disk_full")
        self.assertFalse((self.models / "gguf" / model_id).exists())
        self.assertEqual(self.hf.requests, [])
        self.assertEqual(gguf_download.download_status(model_id)["state"], "error")

    def test_existing_target_folder_with_other_files_and_unsafe_group_are_refused(self):
        data = gguf_bytes(architecture="qwen2")
        group = make_group([("Other-Model-Q4_K_M.gguf", data)], base="Other-Model-Q4_K_M")
        self.hf.route("Other-Model-Q4_K_M.gguf", data)
        model_id = gguf_library.download_model_id("owner/repo", COMMIT, "Other-Model-Q4_K_M")
        target = self.models / "gguf" / model_id
        target.mkdir(parents=True)
        (target / "unrelated.bin").write_bytes(b"keep")
        with self.assertRaises(GGUFError) as ctx:
            gguf_download.download_group(group, repo="owner/repo", commit=COMMIT)
        self.assertEqual(ctx.exception.code, "conflict")
        self.assertEqual(self.hf.requests, [])
        self.assertEqual((target / "unrelated.bin").read_bytes(), b"keep")
        bad_group = make_group([("mmproj-model-f16.gguf", data)], base="mmproj-model-f16")
        with self.assertRaises(GGUFError) as ctx:
            gguf_download.download_group(bad_group, repo="owner/repo", commit=COMMIT)
        self.assertEqual(ctx.exception.code, "unsafe_path")
        traversal = make_group([("../escape.gguf", data)], base="escape")
        with self.assertRaises(GGUFError):
            gguf_download.download_group(traversal, repo="owner/repo", commit=COMMIT)

    def test_redirect_does_not_forward_token_to_another_host(self):
        other = FakeServer()
        self.addCleanup(other.close)
        data = gguf_bytes(architecture="qwen2")
        group = make_group([("Redirect-Model-Q4_K_M.gguf", data)], base="Redirect-Model-Q4_K_M")
        other.route("Redirect-Model-Q4_K_M.gguf", data)
        target_url = gguf_catalog.download_url(other.endpoint, "owner/repo", COMMIT, "Redirect-Model-Q4_K_M.gguf")
        self.hf.route("Redirect-Model-Q4_K_M.gguf", redirect=target_url)
        record = gguf_download.download_group(group, repo="owner/repo", commit=COMMIT)
        self.assertEqual(record["status"], "usable")
        self.assertEqual(self.hf.requests[0]["headers"].get("authorization"), f"Bearer {TOKEN}")
        self.assertEqual(len(other.requests), 1)
        self.assertNotIn("authorization", other.requests[0]["headers"])

    def test_only_one_download_job_runs_per_model(self):
        data = gguf_bytes(architecture="qwen2")
        group = make_group([("Gate-Model-Q4_K_M.gguf", data)], base="Gate-Model-Q4_K_M")
        gate = threading.Event()
        self.hf.route("Gate-Model-Q4_K_M.gguf", data, gate=gate)
        result = {"record": None, "error": None}

        def first():
            try:
                result["record"] = gguf_download.download_group(group, repo="owner/repo", commit=COMMIT)
            except Exception as exc:  # noqa: BLE001
                result["error"] = exc

        thread = threading.Thread(target=first)
        thread.start()
        self.assertTrue(self.hf.started.wait(10))
        with self.assertRaises(GGUFError) as ctx:
            gguf_download.download_group(group, repo="owner/repo", commit=COMMIT)
        self.assertEqual(ctx.exception.code, "busy")
        gate.set()
        thread.join(15)
        self.assertFalse(thread.is_alive())
        self.assertIsNone(result["error"])
        self.assertEqual(result["record"]["status"], "usable")
        self.assertEqual(len(self.hf.requests), 1)


class SharedDownloaderCompatibilityTests(unittest.TestCase):
    def test_default_transfer_mismatch_still_deletes_part_and_setup_download_still_marks_done(self):
        import setup
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            source = root / "source.bin"
            source.write_bytes(b"hello world")
            part = root / "f.part"
            with self.assertRaises(transfer.ChecksumMismatch):
                transfer.download(str(source), part, size=11, sha256="0" * 64)
            self.assertFalse(part.exists())
            bad = root / "f.bad"
            with self.assertRaises(transfer.ChecksumMismatch):
                transfer.download(str(source), part, size=11, sha256="0" * 64, bad=bad)
            self.assertFalse(part.exists())
            self.assertEqual(bad.read_bytes(), b"hello world")
            dest = root / "copy.bin"
            setup.download(str(source), dest)
            self.assertEqual(dest.read_bytes(), b"hello world")
            self.assertTrue(dest.with_name(dest.name + ".done").exists())


if __name__ == "__main__":
    unittest.main()
