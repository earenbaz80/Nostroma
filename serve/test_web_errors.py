"""serve/test_web_errors.py — connection and model errors stay in the web page.

The page shows failures in a persistent strip under the header, on every tab, and not only in a toast or
the console. This checks the markup and styles, the calls from the health, poll, load/unload, chat and
image paths, and runs those paths in Node against a fake DOM and fetch so a failure shows the strip and a
later success clears it. Skipped without node where the code runs.

    python -m unittest serve.test_web_errors -v
"""
from __future__ import annotations

import json
import re
import shutil
import subprocess
import unittest
from pathlib import Path

WEB = Path(__file__).resolve().parent / "web"
APP = WEB / "app.js"
HTML = WEB / "index.html"
CSS = WEB / "nostroma.css"


def between(src: str, start: str, end: str) -> str:
    a = src.index(start)
    return src[a:src.index(end, a)]


class PageErrorMarkup(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.html = HTML.read_text(encoding="utf-8")
        cls.js = APP.read_text(encoding="utf-8")
        cls.css = CSS.read_text(encoding="utf-8")

    def test_the_strip_sits_under_the_header_and_starts_hidden(self):
        self.assertIn('<div class="page-error" id="page-error" role="alert" aria-live="assertive" hidden>', self.html)
        self.assertIn('id="page-error-title"', self.html)
        self.assertIn('id="page-error-text"', self.html)
        self.assertLess(self.html.index("</header>"), self.html.index('id="page-error"'))
        self.assertLess(self.html.index('id="page-error"'), self.html.index("<main>"))

    def test_the_strip_is_visible_and_wraps_long_errors(self):
        rule = between(self.css, ".page-error {", "}")
        self.assertIn("border-left: 3px solid var(--ns-danger);", rule)
        self.assertIn("background: var(--ns-danger-tint);", rule)
        self.assertIn("color: var(--ns-danger-text);", rule)
        self.assertRegex(self.css, r"\.page-error__body \{[^}]*flex-wrap: wrap;")
        self.assertRegex(self.css, r"\.page-error__text \{[^}]*overflow-wrap: anywhere;")
        self.assertIn("display: none !important;", self.css)   # the hidden attribute still hides it

    def test_connection_and_model_failures_use_the_strip(self):
        health = between(self.js, "async function loadHealth() {", "// ------------------------------------------------------------------ Monitor")
        self.assertIn('setPageError("health", "connection"', health)
        self.assertIn('clearPageError("health")', health)

        poll = between(self.js, "async function poll() {", "function setPill")
        self.assertIn('setPageError("poll", "connection"', poll)
        self.assertIn('setPageError("poll", "connection", "pill.keyNeeded"', poll)
        self.assertIn('clearPageError("poll")', poll)

        control = between(self.js, '$("unload-btn").onclick = ', "\nfunction render(m)")
        self.assertIn('setPageError("model", "model", failKey, failEnglish, msg)', control)
        self.assertIn('setPageError("model", "model", "model.unsupported"', control)
        self.assertIn('clearPageError("model")', control)

        chat = between(self.js, "async function generateReply() {", '$("composer").onsubmit')
        self.assertIn('clearPageError("model")', chat)
        self.assertIn('setPageError("model", "connection"', chat)
        self.assertIn('setPageError("model", "model", "toast.requestFailed"', chat)

        image = self.js[self.js.index('$("img-form").onsubmit'):]
        self.assertIn('setPageError("model"', image)
        self.assertIn('clearPageError("model")', image)

        self.assertIn("function renderPageError()", self.js)
        self.assertIn("renderPageError();", between(self.js, "function showLanguage()", '$("lang").onchange'))


@unittest.skipUnless(shutil.which("node"), "node is not installed")
class PageErrorBehaviour(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        src = APP.read_text(encoding="utf-8")
        cls.helpers = between(src, "// ------------------------------------------------------------------ page errors",
                              "// ------------------------------------------------------------------ theme and tabs")
        cls.load_health = between(src, "async function loadHealth() {",
                                  "// ------------------------------------------------------------------ Monitor")
        cls.poll = between(src, "async function poll() {", "function setPill")
        cls.unload = between(src, '$("unload-btn").onclick = ', "\nfunction render(m)")

    def run_js(self, script: str):
        js = f"""
const elements = {{}};
let domWrites = 0;
const makeEl = (id) => {{
  const el = {{hidden: id === "page-error", dataset: {{}}, title: "", value: ""}};
  let text = "";
  Object.defineProperty(el, "textContent", {{get() {{ return text; }}, set(v) {{ domWrites++; text = String(v); }}}});
  return el;
}};
const $ = (id) => elements[id] || (elements[id] = makeEl(id));
const tr = (key, english) => ({{"pill.unreachable": "Servidor no disponible", "model.noAnswer": "El servidor no respondió."}}[key] || english);
const location = {{hash: ""}};
const notices = [];
const toast = (...args) => notices.push(args);
const render = () => {{}};
const setPill = () => {{}};
const loadMcp = () => {{}};
const renderEmptyChat = () => {{}};
const showTab = () => {{}};
const headers = () => ({{}});
const confirm = () => true;
const modelButton = () => {{}};
const pageBusy = () => false;
const imageLive = () => false;
const turnBlocksUnload = () => false;
let health = {{}};
let reqShowAll = false;
let metricsFailures = 0, keyWarned = false, mcpTick = 0, metricsEpoch = 0, metricsHold = null, lastMetrics = null, tab = "chat";
let modelOp = null, imageBusy = false;
globalThis.setTimeout = () => 0;
let fetchImpl = async () => ({{ok: true, status: 200, json: async () => ({{}})}});
const fetch = (url, opts) => fetchImpl(url, opts);
{self.helpers}
{self.load_health}
{self.poll}
{self.unload}
const box = $("page-error"), title = $("page-error-title"), text = $("page-error-text");
{script}
"""
        result = subprocess.run([shutil.which("node"), "-e", js], capture_output=True, text=True, timeout=60)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        return json.loads(result.stdout)

    def test_the_strip_shows_the_latest_error_and_clears_per_source(self):
        got = self.run_js("""
setPageError("health", "connection", "pill.unreachable", "Server not reachable", "The server did not answer.", "model.noAnswer");
const first = {hidden: box.hidden, kind: box.dataset.kind, title: title.textContent, text: text.textContent, textHidden: text.hidden};
setPageError("model", "model", "toast.requestFailed", "The request failed", "The mock engine failed on purpose.");
const second = {hidden: box.hidden, kind: box.dataset.kind, title: title.textContent, text: text.textContent};
clearPageError("model");
const back = {hidden: box.hidden, title: title.textContent};
clearPageError("health");
const gone = {hidden: box.hidden, kind: box.dataset.kind};
console.log(JSON.stringify({first, second, back, gone}));
""")
        self.assertEqual(got["first"], {"hidden": False, "kind": "connection", "title": "Servidor no disponible",
                                        "text": "El servidor no respondió.", "textHidden": False})
        self.assertEqual(got["second"], {"hidden": False, "kind": "model", "title": "The request failed",
                                         "text": "The mock engine failed on purpose."})
        self.assertEqual(got["back"], {"hidden": False, "title": "Servidor no disponible"})
        self.assertEqual(got["gone"], {"hidden": True})

    def test_health_failure_shows_the_connection_error_and_success_clears_it(self):
        got = self.run_js("""
fetchImpl = async () => { throw new Error("offline"); };
await loadHealth();
const shown = {hidden: box.hidden, kind: box.dataset.kind, title: title.textContent, text: text.textContent};
fetchImpl = async () => ({ok: true, json: async () => ({model: "Test", images: false, image_generation: false})});
await loadHealth();
const cleared = {hidden: box.hidden};
console.log(JSON.stringify({shown, cleared}));
""")
        self.assertEqual(got["shown"], {"hidden": False, "kind": "connection", "title": "Servidor no disponible",
                                        "text": "El servidor no respondió."})
        self.assertEqual(got["cleared"], {"hidden": True})

    def test_metrics_poll_failure_shows_after_three_tries_and_success_clears_it(self):
        got = self.run_js("""
fetchImpl = async () => { throw new Error("offline"); };
await poll(); await poll();
const afterTwo = {hidden: box.hidden};
await poll();
const afterThree = {hidden: box.hidden, kind: box.dataset.kind, title: title.textContent, text: text.textContent};
fetchImpl = async () => ({ok: true, status: 200, json: async () => ({live: {state: "idle"}, requests: []})});
await poll();
const cleared = {hidden: box.hidden};
console.log(JSON.stringify({afterTwo, afterThree, cleared}));
""")
        self.assertEqual(got["afterTwo"], {"hidden": True})
        self.assertEqual(got["afterThree"], {"hidden": False, "kind": "connection", "title": "Servidor no disponible",
                                             "text": "El servidor no respondió."})
        self.assertEqual(got["cleared"], {"hidden": True})

    def test_a_repeated_health_failure_does_not_rewrite_the_announcement(self):
        got = self.run_js("""
let calls = 0;
fetchImpl = async () => { calls++; throw new Error("offline"); };
await loadHealth();
await loadHealth();
await loadHealth();
const repeated = {calls, writes: domWrites, hidden: box.hidden, title: title.textContent, text: text.textContent};
setPageError("health", "connection", "pill.unreachable", "Server not reachable", "A different error.", null);
const changed = {writes: domWrites, text: text.textContent};
setPageError("health", "connection", "pill.unreachable", "Server not reachable", "A different error.", null);
const unchanged = {writes: domWrites};
console.log(JSON.stringify({repeated, changed, unchanged}));
""")
        self.assertEqual(got["repeated"], {"calls": 3, "writes": 2, "hidden": False,
                                              "title": "Servidor no disponible", "text": "El servidor no respondió."})
        self.assertEqual(got["changed"], {"writes": 4, "text": "A different error."})
        self.assertEqual(got["unchanged"], {"writes": 4})

    def test_load_failure_shows_the_model_error_in_the_strip(self):
        got = self.run_js("""
lastMetrics = {live: {state: "unloaded"}};
fetchImpl = async () => ({ok: false, status: 500, json: async () => ({error: {message: "engine failed to load"}})});
await $("unload-btn").onclick();
console.log(JSON.stringify({hidden: box.hidden, kind: box.dataset.kind, title: title.textContent, text: text.textContent, notices}));
""")
        self.assertEqual(got["hidden"], False)
        self.assertEqual(got["kind"], "model")
        self.assertEqual(got["title"], "Load failed")
        self.assertEqual(got["text"], "engine failed to load")
        self.assertTrue(any(n[0] == "error" for n in got["notices"]), "the toast still appears")


if __name__ == "__main__":
    unittest.main()
