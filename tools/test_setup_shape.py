"""setup.py and a feed model of its own shape (nostroma_control/shape_engine.py, nostroma_control/feed_models.py).

    python -m pytest tools/test_setup_shape.py

A Qwen4 model whose geometry is not Flash-Next's runs on its own engine component. The model list puts it in the same tables as every feed model, with the shape; setup's engine
step fetches that engine (not the Nostroma engine's) and the run config names it ("component:nostroma-q4-lite"); the Terminal's launch checks it in its first step. Every other model
is exactly what it was. The engine fetch, downloads and processes are mocked; nothing is fetched from the network.
"""
from __future__ import annotations

import argparse
import json
import sys
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "tools"))

from nostroma_control import engine_component as ec, feed_models, shape_engine  # noqa: E402
import test_setup_feed_models as base  # noqa: E402


def shaped(**kw):
    kw = {"id": "q4lite-test", "family": "qwen4exp_q4_lite", "drafter": "none", "pictures": False, "mmproj": None, "min_engine": "", **kw}
    return base.flash_next(**kw)


def clean(entry: dict) -> dict:
    entry.pop("mmproj", None)
    return entry


def nostra1(**kw):
    m = {"id": "nostra1-tiny", "title": "Nostra1-Tiny", "by": "Nostroma", "about": "own model test entry", "licence": "Apache-2.0",
         "licence_url": "https://github.com/earenbaz80/Nostroma/blob/main/docs/NOSTRA1_TINY_NOTICE.md",
         "family": "nostra1_nostra1_tiny", "repo": "test/Nostra1-Tiny-GGUF", "revision": base.REV,
         "drafter": "none", "pictures": False, "context": 4096, "min_engine": "0.1.62",
         "quants": [{"name": "F16", "about": "16-bit weights", "ram_gb": 0.26, "arena_gb": 0.1,
                     "files": [{"name": "nostra1-tiny-sft-f16.gguf", "size": 113540864, "sha256": "1" * 64}]},
                    {"name": "Q8_0", "about": "8-bit blocks", "ram_gb": 0.23, "arena_gb": 0.06,
                     "files": [{"name": "nostra1-tiny-sft-q8_0.gguf", "size": 60948224, "sha256": "2" * 64}]},
                    {"name": "Q4_0", "about": "4-bit blocks", "ram_gb": 0.21, "arena_gb": 0.03,
                     "files": [{"name": "nostra1-tiny-sft-q4_0.gguf", "size": 32898816, "sha256": "3" * 64}]}]}
    m.update(kw)
    return m


class Registered(base.Base):
    def setUp(self):
        super().setUp()
        self.result = feed_models.apply(self.setup, base.parsed(clean(shaped())), {"qwen4exp"})        # the Nostroma engine runs qwen4exp only: not what decides
        self.fam = self.setup.FAMILIES["q4lite-test"]

    def test_it_is_listed_and_installable_though_the_nostroma_engine_does_not_list_its_family(self):
        self.assertEqual((self.result.registered, self.result.unavailable), (["q4lite-test"], {}))
        self.assertEqual(self.fam["shape"], "q4_lite")
        self.assertTrue(self.fam["feed"])
        self.assertNotIn("q4lite-test", self.setup.FEED_UNAVAILABLE)

    def test_its_min_engine_is_not_compared_with_the_nostroma_engine(self):
        """The app marks a size "needs a newer engine" when the Nostroma engine is older than the size's `engine`; a shape model runs on its own engine."""
        feed_models.apply(self.setup, base.parsed(clean(shaped(id="q4lite-min", min_engine="0.1.59"))), None)
        sizes = [m for m in self.setup.MODELS.values() if "q4lite-min" in m.get("families", ())]
        self.assertTrue(sizes)
        self.assertTrue(all("engine" not in m for m in sizes))
        feed_models.apply(self.setup, base.parsed(base.flash_next(id="plain-min", min_engine="0.1.59")), None)
        self.assertTrue(all(m.get("engine") == (0, 1, 59) for m in self.setup.MODELS.values() if "plain-min" in m.get("families", ())))

    def test_a_plain_qwen4_model_has_no_shape(self):
        feed_models.apply(self.setup, base.parsed(base.flash_next(id="plain-one", title="Plain One")), {"qwen4exp"})
        self.assertNotIn("shape", self.setup.FAMILIES["plain-one"])

    def test_it_is_offered_on_a_mac_like_the_two_file_sizes(self):
        from nostroma_control import mac_fit
        self.assertIn("q4lite-test", mac_fit.FEED_FAMILIES)
        rows = {k: v for k, v in mac_fit.MAC_MODELS.items() if v.get("family") == "q4lite-test"}
        self.assertEqual(len(rows), 1)
        (key, row), = rows.items()
        self.assertTrue(row["no_mtp"], "its entry says drafter none")
        self.assertEqual(mac_fit.app_sizes("q4lite-test"), [key])

    def test_the_mac_arguments_for_a_one_file_model_without_a_draft_layer(self):
        from nostroma_control import mac_fit
        (key,) = [k for k, v in mac_fit.MAC_MODELS.items() if v.get("family") == "q4lite-test"]
        shard = Path("model.gguf")
        args = mac_fit.engine_args(Path("pack"), [shard], Path("rt"), 8192, False, 128.0, "profile.bin", key)
        self.assertEqual(args[args.index("--ple-gguf") + 1], "model.gguf", "one file: its own PLE table")
        self.assertNotIn("--mtp", args)
        plain = mac_fit.engine_args(Path("pack"), [Path("a-1.gguf"), Path("a-2.gguf")], Path("rt"), 8192, False, 128.0, "profile.bin", "IQ3_S")
        self.assertEqual(plain[plain.index("--ple-gguf") + 1], "a-2.gguf")
        self.assertIn("--mtp", plain, "a built-in model is exactly what it was")

    def test_the_same_list_without_an_engine_to_ask_gives_the_same_registration(self):
        other = base.fresh_setup("setup_other")
        feed_models.apply(other, base.parsed(clean(shaped())), None)
        self.assertEqual(other.FAMILIES["q4lite-test"]["shape"], "q4_lite")

    def test_a_family_older_controls_do_not_know_is_unavailable_for_them(self):
        """What the Control before this does with the same entry: its install table lacks the family, so the model is listed as unavailable and never offered."""
        from nostroma_control import feed as feedmod
        self.assertNotIn("qwen4exp_q4_lite", ("qwen4exp", "qwen35moe"))
        self.assertIsNone(feedmod.FeedModel.shape.fget(base.parsed(base.flash_next())[0]))


class Nostra1(base.Base):
    """A Nostra1 feed model: the GGUF is read in place by its shape engine, context is the model's own 4,096, and no expert budget or draft layer applies."""

    def setUp(self):
        super().setUp()
        self.result = feed_models.apply(self.setup, base.parsed(nostra1()), {"qwen4exp"})
        self.fam = self.setup.FAMILIES["nostra1-tiny"]
        self.sizes = {m.get("quant"): m for m in self.setup.MODELS.values() if "nostra1-tiny" in m.get("families", ())}

    def test_it_is_registered_and_run_by_its_own_shape_engine(self):
        self.assertEqual((self.result.registered, self.result.unavailable), (["nostra1-tiny"], {}))
        self.assertEqual(self.fam["shape"], "nostra1_tiny")
        self.assertTrue(shape_engine.is_nostra1_shape(self.fam["shape"]))
        self.assertTrue(self.setup.is_nostra1_family(self.fam))
        self.assertEqual(shape_engine.component_id(self.fam["shape"]), "nostroma-nostra1-tiny")
        self.assertEqual(self.setup.engine_exe(Path("engine")), "component:nostroma-engine" if self.setup.CONTROL else str(Path("engine") / self.setup.EXE))
        self.setup.SHAPE_ENGINE["shape"] = self.fam["shape"]
        self.addCleanup(self.setup.SHAPE_ENGINE.clear)
        self.assertEqual(self.setup.engine_exe(Path("engine")), "component:nostroma-nostra1-tiny")

    def test_context_is_the_models_limit_and_sizes_have_no_expert_budget(self):
        self.assertEqual(self.fam["context"], 4096)
        self.assertEqual(set(self.sizes), {"F16", "Q8_0", "Q4_0"})
        self.assertTrue(all("budget" not in m for m in self.sizes.values()))
        self.assertEqual(self.sizes["F16"]["file"], "nostra1-tiny-sft-f16.gguf")
        self.assertEqual(self.sizes["F16"]["download_gb"], 0.1)
        self.assertTrue(all("engine" not in m for m in self.sizes.values()))

    def test_the_visible_size_name_is_q8_0_while_the_key_stays(self):
        """Q8_0 clashes with a built-in size: the catalog key is Q8_0-nostra1-tiny (files, folders, run config) and the name a person reads is Q8_0."""
        self.assertIn("Q8_0-nostra1-tiny", self.setup.MODELS)
        self.assertEqual(self.sizes["Q8_0"]["label"], "Q8_0")
        self.assertEqual(self.sizes["Q8_0"]["file"], "nostra1-tiny-sft-q8_0.gguf")
        self.assertEqual(self.setup.model_show("Q8_0-nostra1-tiny"), "Q8_0")
        self.assertEqual(self.setup.model_show("F16"), "F16")
        self.assertNotIn("label", self.sizes["F16"])
        self.assertNotIn("label", self.sizes["Q4_0"])
        self.assertEqual(self.setup.model_file(self.fam, "Q8_0-nostra1-tiny", 1), "nostra1-tiny-sft-q8_0.gguf")

    def test_other_feed_models_keep_their_expert_budget_and_have_no_context_limit(self):
        other = base.fresh_setup("setup_plain_shape")
        feed_models.apply(other, base.parsed(base.flash_next()), None)
        self.assertNotIn("context", other.FAMILIES["qwen4-test"])
        self.assertFalse(other.is_nostra1_family(other.FAMILIES["qwen4-test"]))
        self.assertTrue(all("budget" in m for m in other.MODELS.values() if "qwen4-test" in m.get("families", ())))

    def test_the_catalog_reports_its_own_context_and_no_other_family_gets_one(self):
        """The app reads each family's context from the catalog: Nostra1-Tiny carries 4096, built-in and other feed families carry none."""
        import nostroma_mcp as M
        hw = {"ram_gb": 64.0, "gpus": [{"index": 0, "name": "x", "vram_gb": 16.0, "usable": True}]}
        n = M.Nostroma(ROOT)
        n._setup_tried, n._setup = True, self.setup
        rows = {r["family"]: r for r in n.model_table(hw)}
        self.assertEqual(rows["nostra1-tiny"]["context"], 4096)
        self.assertNotIn("context", rows["qwen"])
        other = base.fresh_setup("setup_context_other")
        feed_models.apply(other, base.parsed(base.flash_next()), None)
        n2 = M.Nostroma(ROOT)
        n2._setup_tried, n2._setup = True, other
        self.assertNotIn("context", {r["family"]: r for r in n2.model_table(hw)}["qwen4-test"])
        mac_rows = {r["family"]: r for r in n.model_table({"ram_gb": 64.0, "gpus": [], "mac": {"chip": "M4", "unified_gb": 64}})}
        self.assertEqual(mac_rows["nostra1-tiny"]["context"], 4096)

    def test_the_install_plan_takes_its_context_and_refuses_more(self):
        """context omitted: the install runs at 4096 (never the 128K default); a longer one is refused before setup starts."""
        import nostroma_mcp as M
        n = M.Nostroma(ROOT)
        n._setup_tried, n._setup = True, self.setup
        n._hardware = lambda: {"os": "TestOS 1", "ram_gb": 64.0, "cpu": {"name": "Fake CPU", "cores": 12, "avx2": True, "avx512": False},
                               "gpus": [{"index": 0, "name": "NVIDIA GeForce RTX 5060 Ti", "vram_gb": 15.9, "arch": "120", "vendor": "nvidia",
                                         "problem": None, "usable": True}]}
        t = M.Tools(n)
        plan, args = t.install_plan("nostra1-tiny", "Q8_0-nostra1-tiny", None, "no", None, None, None, None, "auto", None, None)
        self.assertEqual(args[args.index("--context") + 1], "4096")
        self.assertEqual(plan["context"], 4096)
        n._hardware = lambda: {"os": "macOS 15", "ram_gb": 64.0, "mac": {"chip": "M4", "unified_gb": 64},
                               "gpus": [{"index": 0, "name": "Apple M4", "vram_gb": 48.0, "unified_gb": 64, "usable": True, "vendor": "apple"}]}
        plan, args = t.install_plan("nostra1-tiny", "Q8_0-nostra1-tiny", None, "no", None, None, None, None, "auto", None, None)
        self.assertEqual((args[args.index("--context") + 1], plan["context"]), ("4096", 4096))
        with self.assertRaises(M.ToolError) as bad:
            t.install_plan("nostra1-tiny", "Q8_0-nostra1-tiny", 8192, "no", None, None, None, None, "auto", None, None)
        self.assertIn("4096", str(bad.exception))


class EngineStep(base.Base):
    def setUp(self):
        super().setUp()
        feed_models.apply(self.setup, base.parsed(clean(shaped())), None)
        self.addCleanup(self.setup.SHAPE_ENGINE.clear)

    def test_the_run_config_names_the_shape_engine_only_for_a_model_of_that_shape(self):
        self.assertEqual(self.setup.engine_exe(Path("engine")), "component:nostroma-engine" if self.setup.CONTROL else str(Path("engine") / self.setup.EXE))
        self.setup.SHAPE_ENGINE["shape"] = "q4_lite"
        self.assertEqual(self.setup.engine_exe(Path("engine")), "component:nostroma-q4-lite")
        self.setup.SHAPE_ENGINE.clear()
        self.assertNotEqual(self.setup.engine_exe(Path("engine")), "component:nostroma-q4-lite")

    def test_engine_step_fetches_the_shape_engine_and_not_the_nostroma_engine(self):
        self.setup.SHAPE_ENGINE["shape"] = "q4_lite"
        folder = self.root / "components" / "shapes" / "q4_lite" / "engine" / "0.1.59-linux-x86_64-cuda"
        folder.mkdir(parents=True)
        found = mock.Mock(root=str(folder), version="0.1.59", backend="cuda", platform="linux-x86_64")
        with mock.patch.object(shape_engine, "ensure", return_value=folder / "nostroma") as ensure, \
                mock.patch.object(shape_engine, "find", return_value=found), \
                mock.patch.object(self.setup, "llama_cpp_if_here", return_value=Path("llama")), \
                mock.patch.object(self.setup, "get_llama_cpp", return_value=Path("llama")), \
                mock.patch.object(self.setup, "control_engine_step", side_effect=AssertionError("the Nostroma engine step must not run")), \
                mock.patch.object(ec, "resolve", side_effect=AssertionError("the Nostroma engine must not be resolved")):
            llama, eng, meta, lib_dirs, gpu, vision = self.setup.engine_step(argparse.Namespace(feed="/some/feed"), {"index": 0}, False, False, 13, "none")
        self.assertEqual(ensure.call_args.args[:1], ("q4_lite",))
        self.assertEqual(ensure.call_args.args[1], "/some/feed")
        self.assertEqual((eng, meta["version"], meta["shape"], lib_dirs, vision), (folder, "0.1.59", "q4_lite", [], "none"))

    def test_the_lines_and_the_run_config_name_the_models_title(self):
        """A person reads the model's title, not the geometry's name; the run config keeps the title for the refusal at a start (nostroma_control/shape_engine.py USE_TITLE)."""
        self.setup.SHAPE_ENGINE.update(shape="q4_lite", title="Q4 Lite Shape")
        folder = self.root / "components" / "shapes" / "q4_lite" / "engine" / "0.1.59-linux-x86_64-cuda"
        folder.mkdir(parents=True)
        found = mock.Mock(root=str(folder), version="0.1.59", backend="cuda", platform="linux-x86_64")
        said = []
        with mock.patch.object(shape_engine, "ensure", return_value=folder / "nostroma") as ensure, mock.patch.object(shape_engine, "find", return_value=found),                 mock.patch.object(self.setup, "llama_cpp_if_here", return_value=Path("llama")), mock.patch.object(self.setup, "get_llama_cpp", return_value=Path("llama")),                 mock.patch.object(self.setup, "ok", side_effect=said.append):
            self.setup.engine_step(argparse.Namespace(feed=None), {"index": 0}, False, False, 13, "none")
        self.assertEqual(ensure.call_args.kwargs["title"], "Q4 Lite Shape")
        self.assertTrue(any(line.startswith("engine for Q4 Lite Shape: 0.1.59") for line in said), said)
        self.assertFalse(any("q4_lite" in line.split(" in ")[0] for line in said), said)
        cfg = {"exe": "component:nostroma-q4-lite", "args": [], "model_name": "x"}
        target = self.root / "nostroma-q4lite.json"
        self.setup.write_setup_config(target, cfg)
        self.assertEqual(json.loads(target.read_text(encoding="utf-8"))["shape_title"], "Q4 Lite Shape")
        plain = {"exe": "component:nostroma-engine", "args": [], "model_name": "y"}      # another model's config is exactly what it was
        self.setup.write_setup_config(self.root / "nostroma-other.json", plain)
        self.assertNotIn("shape_title", json.loads((self.root / "nostroma-other.json").read_text(encoding="utf-8")))

    def test_without_a_shape_the_nostroma_engine_step_runs_as_before(self):
        self.assertEqual(self.setup.SHAPE_ENGINE, {})
        with mock.patch.object(self.setup, "control_engine_step", return_value=("L", "E", {}, [], {}, "none")) as step, mock.patch.object(self.setup, "CONTROL", True):
            self.assertEqual(self.setup.engine_step(argparse.Namespace(), {}, False, False, 13, "none")[1], "E")
        step.assert_called_once()

    def test_no_engine_for_the_shape_stops_before_the_model_is_downloaded(self):
        self.setup.SHAPE_ENGINE["shape"] = "q4_lite"
        with mock.patch.object(shape_engine, "ensure", return_value=None), \
                mock.patch.object(self.setup, "llama_cpp_if_here", return_value=Path("llama")), mock.patch.object(self.setup, "get_llama_cpp", return_value=Path("llama")), \
                mock.patch.dict("os.environ", {"NOSTROMA_ALLOW_NO_ENGINE": ""}):
            with self.assertRaises(SystemExit):
                self.setup.engine_step(argparse.Namespace(feed=None), {"index": 0}, False, False, 13, "none")

    def test_the_person_may_go_on_without_the_engine_and_set_it_up_later(self):
        self.setup.SHAPE_ENGINE["shape"] = "q4_lite"
        with mock.patch.object(shape_engine, "ensure", return_value=None), \
                mock.patch.object(self.setup, "llama_cpp_if_here", return_value=Path("llama")), mock.patch.object(self.setup, "get_llama_cpp", return_value=Path("llama")), \
                mock.patch.dict("os.environ", {"NOSTROMA_ALLOW_NO_ENGINE": "1"}):
            out = self.setup.engine_step(argparse.Namespace(feed=None), {"index": 0}, False, False, 13, "none")
        self.assertEqual(out[2]["component"], "missing")


class Launch(unittest.TestCase):
    """The Terminal's first step reads the shape from setup's table and checks that engine, not the Nostroma engine's."""

    def runner(self, families):
        from nostroma_cli.launch import runner as R
        fake = mock.Mock()
        fake.s.family = "q4lite-test"
        fake.catalog.nostroma.setup_module.return_value = mock.Mock(FAMILIES=families)
        fake.multi_file.return_value = False
        return R, fake

    def test_model_shape_reads_the_family_entry(self):
        R, fake = self.runner({"q4lite-test": {"shape": "q4_lite"}})
        self.assertEqual(R.Runner.model_shape(fake), "q4_lite")
        R, fake = self.runner({"q4lite-test": {}})
        self.assertIsNone(R.Runner.model_shape(fake))
        R, fake = self.runner({})
        self.assertIsNone(R.Runner.model_shape(fake))
        fake.catalog.nostroma.setup_module.side_effect = RuntimeError("no table")
        self.assertIsNone(R.Runner.model_shape(fake))

    def test_step_one_checks_the_shape_engine_and_never_the_nostroma_engine(self):
        R, fake = self.runner({"q4lite-test": {"shape": "q4_lite"}})
        fake.model_shape.return_value = "q4_lite"
        with mock.patch.object(ec, "status", side_effect=AssertionError("the Nostroma engine is not looked at")):
            R.Runner.ensure_engine(fake)
        fake.ensure_shape_engine.assert_called_once_with("q4_lite")

    def test_a_missing_engine_is_the_launchs_no_engine_question(self):
        R, fake = self.runner({})
        fake.components_dir = None
        fake.feed = "/feed"
        with mock.patch.object(shape_engine, "ensure", side_effect=lambda shape, source, **kw: (kw["emit"]("There is no engine for this model (q4_lite)."), None)[1]):
            R.Runner.ensure_shape_engine(fake, "q4_lite")
        fake.no_engine.assert_called_once_with("There is no engine for this model (q4_lite).")

    def test_the_launch_context_is_capped_by_the_models_own_limit(self):
        from nostroma_cli.launch.catalog import Catalog
        cat = object.__new__(Catalog)
        cat.tables = lambda: ({}, {"nostra1-tiny": {"context": 4096}}, [8192, 16384, 32768], "setup.py")
        self.assertEqual(Catalog.contexts_for(cat, "nostra1-tiny", "F16"), [4096])
        self.assertEqual(Catalog.contexts_for(cat, "qwen", "IQ3_S"), [8192, 16384, 32768])

    def test_the_launch_lines_name_the_title(self):
        R, fake = self.runner({"q4lite-test": {"shape": "q4_lite", "title": "Q4 Lite Shape"}})
        self.assertEqual(R.Runner.model_title(fake), "Q4 Lite Shape")
        fake.model_title.return_value = "Q4 Lite Shape"
        fake.components_dir = None
        fake.feed = "/feed"
        events = []
        fake.emit.side_effect = lambda stage, text, *a, **k: events.append(text)
        found = mock.Mock(version="0.1.59", backend="cuda")
        with mock.patch.object(shape_engine, "ensure", return_value=Path("/x/nostroma")) as ensure, mock.patch.object(shape_engine, "find", return_value=found):
            R.Runner.ensure_shape_engine(fake, "q4_lite")
        self.assertEqual(ensure.call_args.kwargs["title"], "Q4 Lite Shape")
        self.assertIn("Checking the engine for Q4 Lite Shape…", events)
        self.assertIn("Engine for Q4 Lite Shape 0.1.59 (cuda) is installed.", events)
        self.assertFalse([e for e in events if "q4_lite" in e], events)


if __name__ == "__main__":
    unittest.main()
