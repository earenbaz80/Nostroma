"""Step 0 of the Qwen4-35B-A3B split: the four fused tensors are stacks of rows along ne1, and ne0 is a multiple of 32.

The shapes come from `tools/qwen4_fused_fixture.json`, the tensor directory of the real file (both shards), recorded
from the header only.  The test does not read weights and needs no model.

What it fixes in place, so the packer and the loader of the next steps can rely on it:

  * the four names, and which geometry key gives each part's row count;
  * `ne0` is a multiple of 32 and of the quant block, so a cut between rows is also a cut between blocks;
  * every part is a byte range, and the parts add up to the file's bytes with no gap and no overlap;
  * any other arrangement (a stack along columns, a short row count, a type without a known block) is refused here.
"""
from __future__ import annotations

import json
import pathlib
import sys
import unittest

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import fused_split as F  # noqa: E402
import gguf_reader as G  # noqa: E402

FIXTURE = HERE / "qwen4_fused_fixture.json"

# The parts the engine names, in file order, and the geometry key of each row count: the table of the plan, checked
# against the file rather than against a copy of itself.
EXPECTED_PARTS = {
    "attn_qkv_gate.weight": [("attn_qkv", "ssm_conv_channels"), ("attn_gate", "ssm_value_dim")],
    "ssm_beta_alpha.weight": [("ssm_alpha", "ssm_v_heads"), ("ssm_beta", "ssm_v_heads")],
    "hc_attn_down_inject.weight": [("hc_attn_down", "hc_lr"), ("hc_attn_inject", "hc")],
    "hc_ffn_down_inject.weight": [("hc_ffn_down", "hc_lr"), ("hc_ffn_inject", "hc")],
}
# attn_qkv_gate and ssm_beta_alpha are the GDN layers only: every fourth layer (3, 7, ... 39) is full attention.
GDN_LAYERS = [l for l in range(40) if l % 4 != 3]
HC_LAYERS = list(range(41))          # every trunk layer and the MTP block
PER_LAYER = {"attn_qkv_gate.weight": GDN_LAYERS, "ssm_beta_alpha.weight": GDN_LAYERS,
             "hc_attn_down_inject.weight": HC_LAYERS, "hc_ffn_down_inject.weight": HC_LAYERS}


def fixture() -> dict:
    return json.loads(FIXTURE.read_text(encoding="utf-8"))


def tensors(d: dict) -> list[tuple[str, list[int], str]]:
    return [(n, s, t) for n, s, t in d["fused"]]


def stem(name: str) -> str:
    return name.split(".", 2)[2]


def layer(name: str) -> str:
    return name.split(".")[1]


class RealFile(unittest.TestCase):
    def setUp(self):
        self.d = fixture()
        self.g = F.geometry(self.d["geometry"])

    def test_the_fixture_is_the_geometry_the_engine_pins(self):
        self.assertEqual(self.d["arch"], "qwen4exp")
        g = self.d["geometry"]
        self.assertEqual(g["n_embd"], 2048)
        self.assertEqual((g["hc"], g["hc_lr"], g["hc_dim"]), (4, 256, 8192))
        self.assertEqual((g["ssm_conv_channels"], g["ssm_value_dim"], g["ssm_v_heads"]), (8192, 4096, 32))

    def test_the_four_fused_names_are_the_only_fused_ones_and_they_are_all_there(self):
        got = {}
        for name, shape, ty in tensors(self.d):
            got.setdefault(stem(name), []).append((name, shape, ty))
        self.assertEqual(sorted(got), sorted(EXPECTED_PARTS))
        for s, layers in PER_LAYER.items():
            with self.subTest(s):
                self.assertEqual([layer(n) for n, _, _ in got[s]], [str(l) for l in layers])

    def test_every_fused_tensor_is_a_row_stack(self):
        self.assertEqual(F.check(tensors(self.d), self.g), [])

    def test_each_part_is_a_byte_range_and_the_parts_fill_the_tensor(self):
        for name, shape, ty in tensors(self.d):
            with self.subTest(name):
                split = F.plan(stem(name), shape, ty, self.g, layer="blk." + layer(name))
                self.assertEqual(split.ne0, shape[0])
                self.assertEqual(split.ne1, shape[1])
                self.assertEqual(split.parts[0].byte_start, 0)
                self.assertEqual(split.parts[-1].byte_end, split.total_bytes)
                for a, b in zip(split.parts, split.parts[1:]):
                    self.assertEqual(a.byte_end, b.byte_start)          # no gap, no overlap
                self.assertEqual(sum(p.byte_end - p.byte_start for p in split.parts), split.total_bytes)
                self.assertEqual(split.row_bytes * split.ne1, split.total_bytes)

    def test_ne0_is_a_multiple_of_32_and_of_the_quant_block(self):
        for name, shape, ty in tensors(self.d):
            with self.subTest(name):
                block = G.BLOCK_GEOMETRY[ty][0]
                self.assertIn(block, (32, 256))
                self.assertEqual(shape[0] % 32, 0)
                self.assertEqual(shape[0] % block, 0)

    def test_the_mtp_block_is_the_only_part_that_is_not_q8_0(self):
        # blk.40's hyper-connection weights are Q5_K (256-value blocks) where the trunk's are Q8_0: a row cut still
        # works, but the dequantize of the next step has a second type to take.
        for name, shape, ty in tensors(self.d):
            with self.subTest(name):
                if layer(name) == "40":
                    self.assertEqual(ty, "Q5_K")
                else:
                    self.assertEqual(ty, "Q8_0")

    def test_the_parts_have_the_shapes_the_engine_asks_for(self):
        # family_layout.hpp: [ne0, rows] per part, with the same ne0 as the fused tensor
        for name, shape, ty in tensors(self.d):
            with self.subTest(name):
                split = F.plan(stem(name), shape, ty, self.g, layer="blk." + layer(name))
                for part, (suffix, key) in zip(split.parts, EXPECTED_PARTS[stem(name)]):
                    self.assertEqual(part.name, suffix)
                    self.assertEqual(part.rows, self.d["geometry"][key])
                    self.assertEqual(part.byte_end - part.byte_start, part.rows * split.row_bytes)
                    self.assertEqual(split.row_bytes, split.total_bytes // shape[1])

    def test_the_row_counts_come_from_the_geometry_not_from_constants(self):
        g = dict(self.d["geometry"])
        # wider value heads and a wider hyper-connection: the cuts follow, and they still add up
        g["ssm_value_dim"] = 6144
        g["ssm_conv_channels"] = 10240          # 2 x 128 x 16 + 6144, the GDN convolution's width
        g["hc_lr"], g["hc"] = 320, 4
        g["hc_dim"] = 4 * 2048
        split = F.plan("attn_qkv_gate.weight", [2048, 10240 + 6144], "Q8_0", F.geometry(g))
        self.assertEqual([(p.name, p.rows) for p in split.parts], [("attn_qkv", 10240), ("attn_gate", 6144)])
        split = F.plan("hc_attn_down_inject.weight", [8192, 324], "Q8_0", F.geometry(g))
        self.assertEqual([(p.name, p.rows) for p in split.parts], [("hc_attn_down", 320), ("hc_attn_inject", 4)])


class Refusals(unittest.TestCase):
    def setUp(self):
        self.g = F.geometry(fixture()["geometry"])

    def refused(self, name, shape, ty="Q8_0", g=None, text=""):
        with self.assertRaises(F.SplitError) as cm:
            F.plan(name, shape, ty, g or self.g)
        if text:
            self.assertIn(text, str(cm.exception))

    def test_a_stack_along_columns_is_refused(self):
        # the same 25,165,824 values, but fused on ne0: [12288, 2048] instead of [2048, 12288]
        self.refused("attn_qkv_gate.weight", [12288, 2048], text="stack along the other axis")

    def test_ne0_not_a_multiple_of_32_is_refused(self):
        g = F.geometry(dict(fixture()["geometry"], n_embd=2032))
        self.refused("attn_qkv_gate.weight", [2032, 12288], g=g, text="not a multiple of 32")

    def test_ne0_not_a_multiple_of_the_block_is_refused(self):
        # 2080 is 65 blocks of 32, not a whole number of Q4_K blocks (256)
        g = F.geometry(dict(fixture()["geometry"], n_embd=2080))
        self.refused("attn_qkv_gate.weight", [2080, 12288], ty="Q4_K", g=g, text="Q4_K block")

    def test_rows_that_do_not_add_up_are_refused(self):
        self.refused("attn_qkv_gate.weight", [2048, 8192], text="its parts have")          # the gate is missing
        self.refused("ssm_beta_alpha.weight", [2048, 32], text="its parts have")

    def test_a_type_without_a_block_is_refused(self):
        self.refused("attn_qkv_gate.weight", [2048, 12288], "Q4_2", text="no block size")

    def test_a_one_dimensional_tensor_is_refused(self):
        self.refused("attn_qkv_gate.weight", [12288])

    def test_a_geometry_without_the_keys_is_refused(self):
        with self.assertRaises(F.SplitError):
            F.geometry({"n_embd": 2048})

    def test_check_names_the_tensor_and_both_numbers(self):
        problems = F.check([("blk.7.attn_qkv_gate.weight", [12288, 2048], "Q8_0")], self.g)
        self.assertEqual(len(problems), 1)
        self.assertIn("blk.7.attn_qkv_gate.weight", problems[0])
        self.assertIn("12288", problems[0])
        self.assertIn("2048", problems[0])

    def test_a_file_with_the_fused_tensor_and_a_part_is_refused_naming_both(self):
        problems = F.check([("blk.3.attn_qkv_gate.weight", [2048, 12288], "Q8_0"),
                            ("blk.3.attn_qkv.weight", [2048, 8192], "Q8_0")], self.g)
        self.assertEqual(len(problems), 1)
        self.assertIn("blk.3.attn_qkv_gate.weight", problems[0])
        self.assertIn("blk.3.attn_qkv.weight", problems[0])
        self.assertIn("ambiguous", problems[0])

    def test_the_guard_covers_all_four_fusions_and_names_every_part_present(self):
        for fused, part, shape in (("ssm_beta_alpha.weight", "ssm_alpha.weight", [2048, 64]),
                                   ("hc_attn_down_inject.weight", "hc_attn_inject.weight", [8192, 260]),
                                   ("hc_ffn_down_inject.weight", "hc_ffn_down.weight", [8192, 260])):
            with self.subTest(fused):
                name = "blk.9." + fused
                problems = F.check([(name, shape, "Q8_0"), ("blk.9." + part, [8192, 256], "Q8_0")], self.g)
                self.assertTrue(problems)
                self.assertIn(name, problems[0])
                self.assertIn("blk.9." + part, problems[0])

    def test_the_guard_names_two_parts_when_both_are_there(self):
        problems = F.check([("blk.5.hc_attn_down_inject.weight", [8192, 260], "Q8_0"),
                            ("blk.5.hc_attn_down.weight", [8192, 256], "Q8_0"),
                            ("blk.5.hc_attn_inject.weight", [8192, 4], "Q8_0")], self.g)
        self.assertEqual(len(problems), 1)
        self.assertIn("blk.5.hc_attn_down.weight", problems[0])
        self.assertIn("blk.5.hc_attn_inject.weight", problems[0])

    def test_a_part_in_another_layer_is_not_ambiguous(self):
        # blk.7 is an attention layer: its attn_qkv is its own tensor, not a part of blk.8's fused one
        self.assertEqual(F.check([("blk.8.attn_qkv_gate.weight", [2048, 12288], "Q8_0"),
                                  ("blk.7.attn_qkv.weight", [2048, 8192], "Q8_0")], self.g), [])

    def test_a_file_with_only_the_parts_is_not_ambiguous(self):
        # the engine's own names, as Flash-Next has them: nothing to split, nothing to say
        self.assertEqual(F.check([("blk.3.attn_qkv.weight", [2048, 8192], "Q8_0"),
                                  ("blk.3.attn_gate.weight", [2048, 4096], "Q8_0")], self.g), [])

    def test_a_header_without_the_fused_names_is_not_a_problem(self):
        # Flash-Next: it has attn_qkv and attn_gate already, so the table does nothing there
        self.assertEqual(F.check([("blk.0.attn_qkv.weight", [2560, 6144], "Q8_0"),
                                  ("blk.0.attn_gate.weight", [2560, 6144], "Q8_0")], self.g), [])


if __name__ == "__main__":
    unittest.main()
