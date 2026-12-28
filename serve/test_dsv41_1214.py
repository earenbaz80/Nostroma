"""Serve layer tests for DeepSeek-V4.1-Flash-1214.

- Official 1214 chat template: DSML capabilities, tool-result passthrough, content_blocks, image guard
- Parallel DSML tool calls (DsmlOutputParser), thinking defaults and effort levels
- Official sampling defaults (temperature=1.0, top_p=1.0)
- dsv41_kind direct-GGUF engine args, DsPictures mmproj support, single-conversation clamp
"""
from __future__ import annotations

import json
import tempfile
import unittest
import urllib.error
import urllib.request
from pathlib import Path

from serve import ds_pictures, dsml, dsv41_kind, frontend, toolformat
from serve.frontend import ChatTemplate, parser_for_template
from serve.server import (MODEL_CARD_SAMPLING, ByteTokenizer, MockEngine, Service, model_card_sampling, serve)

D = dsml.DSML
IMG = "<\uff5cdeepseek_image\uff5c>"
THINK_ON_END = "<" + "think" + ">"
THINK_OFF_END = "<" + "/" + "think" + ">"


class Official1214TemplateAndDsml(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tpl = ChatTemplate(dsml.FIXTURE_TEMPLATE)

    def test_template_detected_as_dsml_with_parallel_tool_caps(self):
        self.assertEqual(toolformat.tool_format(self.tpl.source), "dsml")
        self.assertIs(parser_for_template(self.tpl.source), dsml.DsmlOutputParser)
        for name in ("supports_tools", "supports_tool_calls", "supports_parallel_tool_calls",
                     "supports_system_role", "supports_preserve_reasoning"):
            self.assertTrue(self.tpl.caps[name], name)
        self.assertTrue(dsml.v41_template_ok(self.tpl.source))

    def test_1214_tool_result_blocks_pass_through(self):
        msgs = [
            {"role": "user", "content": "Inspect screenshot"},
            {"role": "assistant", "content": "", "tool_calls": [{"id": "c1", "function": {"name": "snap", "arguments": {}}}]},
            {"role": "tool", "tool_call_id": "c1", "content": [{"type": "text", "text": "Captured view"}, {"type": "image"}]},
        ]
        rendered = self.tpl.render(msgs, add_generation_prompt=True)
        self.assertIn("<tool_result>Captured view", rendered)
        self.assertIn("</tool_result>", rendered)
        self.assertIn(IMG, rendered)

    def test_1214_content_blocks_fallback(self):
        msgs = [
            {"role": "system", "content_blocks": [{"type": "text", "text": "Sys block text"}]},
            {"role": "user", "content_blocks": [{"type": "text", "text": "User block text"}]},
            {"role": "assistant", "content_blocks": [{"type": "text", "text": "Assistant block text"}]},
            {"role": "tool", "tool_call_id": "c2", "content_blocks": [{"type": "text", "text": "Tool block text"}]},
        ]
        rendered = self.tpl.render(msgs, add_generation_prompt=True)
        for text in ("Sys block text", "User block text", "Assistant block text", "Tool block text"):
            self.assertIn(text, rendered)

    def test_1214_image_placeholder_guard(self):
        with self.assertRaises(frontend.TemplateRequestError):
            self.tpl.render([{"role": "user", "content": [{"type": "text", "text": "bad " + IMG}]}])
        with self.assertRaises(frontend.TemplateRequestError):
            self.tpl.render([
                {"role": "user", "content": "hi"},
                {"role": "tool", "tool_call_id": "c1", "content": [{"type": "text", "text": "sneaky " + IMG}]},
            ])

    def test_thinking_on_default_and_effort_levels(self):
        out_default = self.tpl.render([{"role": "user", "content": "hi"}], add_generation_prompt=True)
        self.assertIn("Reasoning Effort: 75", out_default)
        self.assertTrue(out_default.endswith(THINK_ON_END))
        out_none = self.tpl.render([{"role": "user", "content": "hi"}], reasoning_effort="none", add_generation_prompt=True)
        self.assertTrue(out_none.endswith(THINK_OFF_END))
        out_max = self.tpl.render([{"role": "user", "content": "hi"}], reasoning_effort="max", add_generation_prompt=True)
        self.assertIn("Reasoning Effort: 100", out_max)
        out_numeric = self.tpl.render([{"role": "user", "content": "hi"}], reasoning_effort=42, add_generation_prompt=True)
        self.assertIn("Reasoning Effort: 42", out_numeric)

        frontend.use_family("deepseek41")
        try:
            self.assertEqual(frontend.effort_kwargs("low"), {"reasoning_effort": "low"})
            self.assertEqual(frontend.effort_kwargs("medium"), {"reasoning_effort": "medium"})
            self.assertEqual(frontend.effort_kwargs("high"), {"reasoning_effort": "high"})
            self.assertEqual(frontend.effort_kwargs("max"), {"reasoning_effort": "max"})
            self.assertEqual(frontend.effort_kwargs("none"), {"enable_thinking": False})
            self.assertEqual(frontend.effort_kwargs(88), {"reasoning_effort": 88})
            with self.assertRaises(ValueError):
                frontend.effort_kwargs(0)
            with self.assertRaises(ValueError):
                frontend.effort_kwargs(101)
        finally:
            frontend.use_family(None)

    def _dsml_block(self, tools, values):
        calls = [{"function": {"name": "lookup", "arguments": {"id": v}}} for v in values]
        rendered = self.tpl.render([{"role": "user", "content": "Look up both"},
                                    {"role": "assistant", "content": "", "tool_calls": calls}])
        start, end = "<" + D + " calls>", "</" + D + " calls>"
        return rendered[rendered.index(start):rendered.index(end) + len(end)]

    def test_parallel_dsml_tool_call_parsing(self):
        tools = [{"name": "lookup", "parameters": {"type": "object", "properties": {"id": {"type": ["string", "integer"]}}}}]
        for values in (["123", 123], [123, "123"]):
            text = self._dsml_block(tools, values)
            for chunk in (1, 7, len(text)):
                for stream in (False, True):
                    with self.subTest(values=values, chunk=chunk, stream=stream):
                        parser = dsml.DsmlOutputParser(thinking=False, tools=tools, stream_tools=stream, recover=True)
                        events = []
                        for i in range(0, len(text), chunk):
                            events.extend(parser.feed(text[i:i + chunk]))
                        events.extend(parser.finish("stop"))
                        parsed = [e.call for e in events if e.kind == "tool_call"]
                        self.assertEqual([call.name for call in parsed], ["lookup", "lookup"])
                        self.assertEqual([call.arguments for call in parsed], [{"id": v} for v in values])
                        if stream:
                            for call in parsed:
                                args = "".join(e.text for e in events if e.kind == "tool_args" and e.call.id == call.id)
                                self.assertEqual(json.loads(args), call.arguments)


class Dsv41SamplingKindAndVision(unittest.TestCase):
    def test_official_sampling_defaults(self):
        self.assertEqual(MODEL_CARD_SAMPLING["deepseek41"]["thinking"], {"temperature": 1.0, "top_p": 1.0})
        self.assertEqual(model_card_sampling("deepseek41", True), {"temperature": 1.0, "top_p": 1.0})
        self.assertEqual(model_card_sampling("deepseek41", False), {"temperature": 1.0, "top_p": 1.0})

    def test_kind_auto_wires_engram_dspark_and_vision_mode(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            m = root / "DeepSeek-V4.1-Flash-1214-GSQ-RCO-IQ1_S-00001-of-00005.gguf"
            eg = root / "DeepSeek-V4.1-Flash-1214-Engram-IQ4_NL.gguf"
            ds = root / "dspark-DeepSeek-V4.1-Flash-1214-MXFP4.gguf"
            mm = root / "mmproj-DeepSeek-V4.1-Flash-1214-Q8_0.gguf"
            for f in (m, eg, ds, mm):
                f.write_bytes(b"GGUF")
            cfg = {
                "arch": "deepseek41",
                "exe": "component:nostroma-dsv41",
                "args": ["--model", str(m), "--max-context", "131072"],
                "dsv41_vision_device": "cpu",
                "parallel": 4,
            }
            self.assertTrue(dsv41_kind.is_dsv41(cfg))
            self.assertTrue(dsv41_kind.is_dsv41_model_path(m))
            argv = dsv41_kind.engine_args(cfg, announce=False)
            self.assertEqual(argv[argv.index("--engram") + 1], str(eg))
            self.assertEqual(argv[argv.index("--dspark-gguf") + 1], str(ds))
            self.assertEqual(argv[argv.index("--mmproj") + 1], str(mm))
            self.assertEqual(argv[argv.index("--vision-mode") + 1], "cpu")
            self.assertNotIn("--vision-resident", argv)
            self.assertNotIn("--parallel", argv)          # single conversation: the server has no rid routing

            pics = ds_pictures.DsPictures.from_config({**cfg, "args": argv})
            self.assertIsNotNone(pics)
            self.assertEqual(pics.image_token, 129264)
            off_argv = dsv41_kind.engine_args({**cfg, "ui_vision_enabled": False}, announce=False)
            self.assertNotIn("--mmproj", off_argv)
            self.assertIn("--vision", off_argv)
            self.assertIsNone(ds_pictures.DsPictures.from_config({**cfg, "ui_vision_enabled": False, "args": off_argv}))

    def test_ds_pictures_builds_dsi1_with_expanded_span(self):
        with tempfile.TemporaryDirectory() as d:
            pics = ds_pictures.DsPictures(image_token=5, max_tokens=8, tmp_dir=d)
            from PIL import Image
            p = Path(d) / "x.png"
            Image.new("RGB", (56, 56), (255, 0, 0)).save(p)
            raw = pics.decode(p.read_bytes())
            w, h = pics._fitted_size(raw)
            span = ds_pictures.span_length(w, h)
            ids, path = pics.build([1, 5, 2], [p.read_bytes()])
            self.assertEqual(ids, [1] + [5] * span + [2])
            self.assertTrue(Path(path).is_file())
            self.assertEqual(Path(path).read_bytes()[:4], b"DSI1")
            Path(path).unlink(missing_ok=True)


class VisionEngineArguments(unittest.TestCase):
    """Vision status follows the engine's real start arguments, not only the configured reader."""

    def service(self, spawn_args, vision):
        tok = ByteTokenizer()
        engine = MockEngine(tok, "ok", max_context=4096)
        engine.spawn = ("nostroma", list(spawn_args), None)
        svc = Service(engine, tok, ChatTemplate(dsml.FIXTURE_TEMPLATE), vision=vision)
        svc.set_family("deepseek41")
        self.addCleanup(svc.set_family, None)
        return svc

    def test_has_vision_follows_engine_arguments(self):
        with tempfile.TemporaryDirectory() as d:
            pics = ds_pictures.DsPictures(image_token=5, tmp_dir=d)
            self.assertFalse(self.service(["--model", "m", "--mmproj", "mm.gguf", "--vision", "off"], pics).has_vision())
            self.assertTrue(self.service(["--model", "m", "--mmproj", "mm.gguf"], pics).has_vision())
            self.assertTrue(self.service(["--model", "m", "--pack", "p"], pics).has_vision())
            self.assertFalse(self.service(["--model", "m"], pics).has_vision())
        generic = object()
        self.assertFalse(self.service(["--model", "m"], generic).has_vision())
        self.assertTrue(self.service(["--model", "m", "--vision"], generic).has_vision())

    def test_status_reports_vision_from_engine_arguments(self):
        with tempfile.TemporaryDirectory() as d:
            pics = ds_pictures.DsPictures(image_token=5, tmp_dir=d)
            svc = self.service(["--model", "m", "--mmproj", "mm.gguf", "--vision", "off"], pics)
            httpd = serve(svc, port=0)
            self.addCleanup(httpd.server_close)
            self.addCleanup(httpd.shutdown)
            base = f"http://127.0.0.1:{httpd.server_address[1]}"

            def get(path):
                try:
                    with urllib.request.urlopen(base + path, timeout=30) as r:
                        return r.status, json.loads(r.read())
                except urllib.error.HTTPError as e:
                    with e:
                        return e.code, json.loads(e.read())

            for flag in (False, True):
                with self.subTest(vision=flag):
                    if flag:
                        svc.engine.spawn = ("nostroma", ["--model", "m", "--mmproj", "mm.gguf"], None)
                    s, health = get("/health")
                    self.assertEqual((s, health["images"]), (200, flag))
                    s, props = get("/props")
                    self.assertEqual((s, props["modalities"]["vision"]), (200, flag))
                    s, status = get("/v1/status")
                    self.assertEqual((s, status["vision"]["enabled"], status["vision"]["available"]),
                                     (200, flag, flag))
                    s, models = get("/v1/models")
                    want = ["text", "image"] if flag else ["text"]
                    self.assertEqual((s, models["data"][0]["architecture"]["input_modalities"]), (200, want))

    def test_tool_images_are_omitted_when_engine_arguments_disable_vision(self):
        with tempfile.TemporaryDirectory() as d:
            pics = ds_pictures.DsPictures(image_token=5, tmp_dir=d)
            svc = self.service(["--model", "m"], pics)
            msgs = [{"role": "user", "content": "look"},
                    {"role": "assistant", "content": "", "tool_calls": [{"id": "c1", "function": {"name": "snap", "arguments": {}}}]},
                    {"role": "tool", "tool_call_id": "c1", "content": [{"type": "text", "text": "Captured"},
                                                                       {"type": "image", "source": "x.png"}]}]
            svc._note_unreadable_tool_images(msgs)
            self.assertEqual(msgs[-1]["content"][1],
                             {"type": "text", "text": "[image omitted: this server has no image encoder]"})


if __name__ == "__main__":
    unittest.main()
