"""The SYCL host's model selector (sycl/serve/web/switcher.css and switcher.js).

switcher.css must use the current --ns-* tokens, and every token it names must exist in serve/web/tokens.css.
install_switcher must serve the selector assets, inject them into the index page and answer /switcher with only
the choices served on this server's port.
"""
import importlib.util
import json
import re
import sys
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from types import SimpleNamespace
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "sycl" / "serve"))

CSS = ROOT / "sycl" / "serve" / "web" / "switcher.css"
TOKENS = ROOT / "serve" / "web" / "tokens.css"


def _server_intel():
    spec = importlib.util.spec_from_file_location(
        "server_intel_switcher_under_test", ROOT / "sycl" / "serve" / "server_intel.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def test_switcher_css_uses_defined_ns_tokens():
    css = CSS.read_text(encoding="utf-8")
    assert "--st-" not in css
    used = sorted(set(re.findall(r"var\((--ns-[a-z0-9-]+)\)", css)))
    assert used, "switcher.css names no --ns-* token"
    tokens = TOKENS.read_text(encoding="utf-8")
    missing = [t for t in used if not re.search(re.escape(t) + r"\s*:", tokens)]
    assert missing == [], missing


class _Base(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def _authorized(self):
        return True

    def _json(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        self._json(404, {"error": {"message": "not found"}})

    def do_POST(self):
        self._json(404, {"error": {"message": "not found"}})


def _start(server):
    threading.Thread(target=server.serve_forever, daemon=True).start()


def test_switcher_serves_assets_and_filters_choices_by_port(tmp_path, monkeypatch):
    mod = _server_intel()
    S = mod.S
    page_port = [0]
    seen = []

    class Host(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def _answer(self):
            n = int(self.headers.get("Content-Length", 0) or 0)
            seen.append(json.loads(self.rfile.read(n) or b"{}"))
            mine = f"http://127.0.0.1:{page_port[0]}/"
            body = json.dumps({
                "mode": "q2_0", "up": "q2_0", "starting": None,
                "choices": {"q2_0": "Qwen Q2_K (Nostroma SYCL engine)",
                            "q4_0": "Qwen Q4_K_M (Nostroma SYCL engine)"},
                "urls": {"q2_0": mine, "q4_0": "http://127.0.0.1:1/"},
            }).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        do_GET = _answer
        do_POST = _answer

    host = HTTPServer(("127.0.0.1", 0), Host)
    page = HTTPServer(("127.0.0.1", 0), _Base)
    page_port[0] = page.server_address[1]
    cfg = tmp_path / "switcher.json"
    cfg.write_text(json.dumps({"model_switcher": f"http://127.0.0.1:{host.server_address[1]}/switcher"}),
                   encoding="utf-8")
    monkeypatch.setattr(S, "make_handler", lambda svc: _Base)
    mod.install_switcher(["--config", str(cfg), "--port", str(page_port[0])])
    page.RequestHandlerClass = S.make_handler(SimpleNamespace(model="test-model"))
    _start(host)
    _start(page)
    base = f"http://127.0.0.1:{page_port[0]}"
    try:
        res = urlopen(base + "/sycl-web/switcher.css")
        assert res.status == 200
        assert res.headers["Content-Type"] == "text/css; charset=utf-8"
        assert res.read() == CSS.read_bytes()

        res = urlopen(base + "/sycl-web/switcher.js")
        assert res.status == 200
        assert res.headers["Content-Type"] == "text/javascript; charset=utf-8"
        assert b"switcher" in res.read()

        html = urlopen(base + "/").read().decode("utf-8")
        assert '<link rel="stylesheet" href="sycl-web/switcher.css">' in html
        assert '<script src="sycl-web/switcher.js"></script>' in html

        sw = json.load(urlopen(base + "/switcher"))
        assert sw["enabled"] is True
        assert sw["mode"] == "q2_0" and sw["up"] == "q2_0"
        assert sw["model"] == "test-model"
        assert sw["choices"] == {"q2_0": "Qwen Q2_K (Nostroma SYCL engine)"}
        assert seen and seen[0] == {}
    finally:
        page.shutdown()
        page.server_close()
        host.shutdown()
        host.server_close()
