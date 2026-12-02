"""#roadmap 17: `nostroma code` starts the app's coding agent in a folder.

The command is a wrapper around `apps/host/server/agent` (the pinned DeepSeek Harness), so these tests use a stand-in
component: a folder with `lib/bin.js`, its `node_modules` and a version, which writes a marker only if it is run. The
plan must name the folder, the agent and the mode and leave the marker absent; without a component the command must
say the same sentence the app's `/api/agent/status` gives.
"""

from __future__ import annotations

import contextlib
import io
import json
import os
import shutil
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from nostroma_cli import cli, code_cmd  # noqa: E402

SENTENCE = "The coding assistant isn’t installed on this computer yet. Chat works without it."
RUNTIME = ROOT / "apps" / "host" / "server" / "agent"
NODE = shutil.which("node")


def fake_harness(root: Path, marker: Path) -> Path:
    """A component the resolver accepts, whose `lib/bin.js` would leave a file behind if anything ran it."""
    harness = root / "harness"
    (harness / "lib").mkdir(parents=True)
    (harness / "node_modules").mkdir()
    (harness / "package.json").write_text('{"version": "9.9.9"}', encoding="utf-8")
    (harness / "lib" / "bin.js").write_text(
        f"require('node:fs').writeFileSync({json.dumps(str(marker))}, 'ran');", encoding="utf-8")
    return harness


@unittest.skipIf(NODE is None, "node is not installed")
@unittest.skipUnless((RUNTIME / "harness-runtime.mjs").is_file(), "this checkout has no agent runtime")
class NostromaCode(unittest.TestCase):
    def main(self, argv, serving=None, **env):
        """Run the CLI with no harness named, no component folder and no staged checkout, unless the test says so."""
        clean = {**os.environ, "NOSTROMA_HARNESS_DIR": "", "NOSTROMA_COMPONENTS_DIR": "",
                 "NOSTROMA_CODE_DEV_HARNESS": "0", "NOSTROMA_CODE_RUNTIME": str(RUNTIME), **env}
        out, err = io.StringIO(), io.StringIO()
        with mock.patch.dict(os.environ, clean, clear=False), \
                mock.patch.object(code_cmd, "_serving", return_value=serving), \
                contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = cli.main(argv)
        return out.getvalue(), err.getvalue(), code

    def test_plan_names_the_folder_the_agent_and_the_mode_and_starts_nothing(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            work = root / "proj"
            work.mkdir()
            marker = root / "ran"
            harness = fake_harness(root, marker)

            out, err, code = self.main(["code", str(work), "--plan", "--mode", "plan"],
                                       NOSTROMA_HARNESS_DIR=str(harness))

            self.assertEqual(code, 0, err)
            self.assertIn("nostroma code ·", out)
            self.assertIn("9.9.9", out)
            self.assertIn("plan — read only", out)
            self.assertIn("Nothing is started by --plan.", out)
            self.assertIn(str(work), out)
            self.assertFalse(marker.exists(), "the agent binary ran during --plan")

    def test_plan_as_json_is_one_document_that_starts_nothing(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            work = root / "proj"
            work.mkdir()
            marker = root / "ran"
            harness = fake_harness(root, marker)

            out, err, code = self.main(["code", str(work), "--plan", "--output", "json"],
                                       NOSTROMA_HARNESS_DIR=str(harness))

            self.assertEqual(code, 0, err)
            plan = json.loads(out.strip().splitlines()[-1])["plan"]
            self.assertEqual(plan["folder"], str(work.resolve()))
            self.assertEqual(plan["harness"]["version"], "9.9.9")
            self.assertEqual(plan["mode"], "manual")
            self.assertFalse(plan["runs"])
            self.assertEqual(plan["command"][0], NODE)
            self.assertFalse(marker.exists())

    def test_a_plan_while_a_server_serves_names_its_model(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            work = root / "proj"
            work.mkdir()
            marker = root / "ran"
            harness = fake_harness(root, marker)
            serving = {"url": "http://127.0.0.1:9", "model": "qwen", "key": "k", "context": 32768}

            out, err, code = self.main(["code", str(work), "--plan"], serving=serving,
                                       NOSTROMA_HARNESS_DIR=str(harness))

            self.assertEqual(code, 0, err)
            self.assertIn("qwen (serving at http://127.0.0.1:9)", out)

    def test_without_the_component_it_says_what_the_app_says(self):
        with tempfile.TemporaryDirectory() as tmp:
            work = Path(tmp) / "proj"
            work.mkdir()
            out, err, code = self.main(["code", str(work), "--plan"])

            self.assertEqual(code, 5)
            self.assertIn(SENTENCE, err)
            self.assertEqual(out, "")

    def test_without_the_component_the_json_carries_the_same_sentence(self):
        with tempfile.TemporaryDirectory() as tmp:
            work = Path(tmp) / "proj"
            work.mkdir()
            out, err, code = self.main(["code", str(work), "--plan", "--output", "json"])

            self.assertEqual(code, 5)
            error = json.loads(out.strip().splitlines()[-1])["error"]
            self.assertEqual(error["code"], 5)
            self.assertEqual(error["message"], SENTENCE)
            self.assertTrue(error.get("detail"), "the reason the component was not found is named")

    def test_a_folder_that_is_not_there_is_refused_before_anything_else(self):
        with tempfile.TemporaryDirectory() as tmp:
            out, err, code = self.main(["code", str(Path(tmp) / "missing"), "--plan"])

            self.assertEqual(code, 2)
            self.assertIn("That folder doesn't exist.", err)

    def test_running_with_nothing_serving_is_refused_and_starts_nothing(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            work = root / "proj"
            work.mkdir()
            marker = root / "ran"
            harness = fake_harness(root, marker)

            out, err, code = self.main(["code", str(work)], NOSTROMA_HARNESS_DIR=str(harness))

            self.assertEqual(code, 2)
            self.assertIn("No model is serving on this computer", err)
            self.assertFalse(marker.exists(), "the agent binary ran without a model")

    def test_a_model_other_than_the_one_serving_is_refused(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            work = root / "proj"
            work.mkdir()
            harness = fake_harness(root, root / "ran")
            serving = {"url": "http://127.0.0.1:9", "model": "qwen", "key": "k", "context": 32768}

            out, err, code = self.main(["code", str(work), "--model", "other"], serving=serving,
                                       NOSTROMA_HARNESS_DIR=str(harness))

            self.assertEqual(code, 2)
            self.assertIn("The server is serving qwen, not other.", err)
