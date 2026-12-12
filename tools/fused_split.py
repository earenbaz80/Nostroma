"""Step 0 of splitting Qwen4-35B-A3B's fused tensors: the row cuts, and the refusal of any other cut.

The model's file carries four tensors that the engine does not name, each one a pair of the engine's tensors stacked
along `ne1`:

    blk.N.attn_qkv_gate.weight        [2048, 12288]  = attn_qkv  [2048, 8192] + attn_gate [2048, 4096]
    blk.N.ssm_beta_alpha.weight       [2048, 64]     = ssm_alpha [2048, 32]   + ssm_beta  [2048, 32]
    blk.N.hc_attn_down_inject.weight  [8192, 260]    = hc_attn_down [8192, 256] + hc_attn_inject [8192, 4]
    blk.N.hc_ffn_down_inject.weight   same rows as hc_attn

In GGUF, `ne0` is the contiguous axis.  A row is one contiguous slice of a tensor.  So a cut along `ne1` is a cut
between whole rows, and every part is a byte range of the file: no dequantize, no copy, no reorder.  `ne0` is a
multiple of the quant block (and of 32, the width the kernels assume to be a whole number of blocks), so no row
starts inside a block either.  This module holds that one fact and checks it on a recorded header:
`tools/test_fused_split.py` reads `tools/qwen4_fused_fixture.json`, the tensor directory of the real file.

Any other cut is refused here, not in a kernel: a fused name with `ne0` of 12288 and `ne1` of 2048 (a stack along
columns) or a shape whose rows do not add up raises SplitError.  That is the whole point of the test: a format
that changes to a column stack fails at the table, with the name and the two numbers that disagree.

A file that carries a fused name and also one of its parts is ambiguous, and `check()` refuses it naming both:
the split would make two tensors the engine reads under the same name (the fused one, or the part), and nothing in
the file says which of the two is the real weight.  The two rules together are the guard the plan asks for: split
only what must be split, and only when the parts are not there already.

The part row counts come from the geometry, never from constants: `attn_qkv` is `ssm.conv_channels` rows,
`attn_gate` is `ssm.inner_size`, `ssm_alpha` / `ssm_beta` are `ssm.time_step_rank` each, and `hc_*_down` / `_inject`
are `hyper_connection.low_rank` / `hyper_connection.count`.  A file whose geometry moves moves the cut with it, or
fails.
"""
from __future__ import annotations

import dataclasses
from typing import Mapping

import gguf_reader as G

# The 32-wide assumption below is the kernels': a row of a Q8_0 tensor is 8 whole blocks, and a row slice of a
# larger type is still a whole number of 32-value groups.
KERNEL_ROW_WIDTH = 32

# fused name (without "blk.N.") -> the parts, as (suffix, geometry key of the row count) in file order.
# The source's `ne0` comes from NE0_KEY; its `ne1` must be the sum of the parts.
PARTS: dict[str, list[tuple[str, str]]] = {
    "attn_qkv_gate.weight": [("attn_qkv", "ssm_conv_channels"), ("attn_gate", "ssm_value_dim")],
    "ssm_beta_alpha.weight": [("ssm_alpha", "ssm_v_heads"), ("ssm_beta", "ssm_v_heads")],
    "hc_attn_down_inject.weight": [("hc_attn_down", "hc_lr"), ("hc_attn_inject", "hc")],
    "hc_ffn_down_inject.weight": [("hc_ffn_down", "hc_lr"), ("hc_ffn_inject", "hc")],
}
NE0_KEY: dict[str, str] = {
    "attn_qkv_gate.weight": "n_embd",
    "ssm_beta_alpha.weight": "n_embd",
    "hc_attn_down_inject.weight": "hc_dim",
    "hc_ffn_down_inject.weight": "hc_dim",
}


class SplitError(ValueError):
    """A fused tensor that is not a stack of these parts along ne1, or a geometry that cannot name the parts."""


@dataclasses.dataclass(frozen=True)
class Part:
    name: str            # the engine's tensor name without "blk.N."
    first_row: int
    rows: int
    byte_start: int
    byte_end: int


@dataclasses.dataclass(frozen=True)
class Split:
    name: str            # the fused tensor's name without "blk.N."
    ne0: int
    ne1: int
    type_name: str
    row_bytes: int
    total_bytes: int
    parts: tuple[Part, ...]


def geometry(rows: Mapping[str, int]) -> dict[str, int]:
    """The row counts the cuts need, from the geometry keys of a file (all of them are pinned by the engine)."""
    need = {"n_embd", "hc", "hc_lr", "ssm_conv_channels", "ssm_value_dim", "ssm_v_heads"}
    missing = sorted(need - set(rows))
    if missing:
        raise SplitError("geometry lacks " + ", ".join(missing))
    g = {k: int(rows[k]) for k in need}
    g["hc_dim"] = g["hc"] * g["n_embd"]
    return g


def expected(name: str, g: Mapping[str, int]) -> list[tuple[str, int]]:
    """The parts of one fused tensor as (suffix, rows), and their total ne1, for a geometry."""
    if name not in PARTS:
        raise SplitError("%s is not one of the four fused tensors" % name)
    out = []
    for suffix, key in PARTS[name]:
        rows = int(g[key])
        if rows <= 0:
            raise SplitError("%s: %s = %d rows" % (name, key, rows))
        out.append((suffix, rows))
    return out


def plan(name: str, shape: list[int], type_name: str, g: Mapping[str, int], layer: str = "") -> Split:
    """The byte range of every part of one fused tensor, after checking that the file stacks them along ne1.

    `shape` is the GGUF shape ([ne0, ne1]); `layer` is only for the error text ("blk.7").
    """
    where = (layer + "." if layer else "") + name
    if name not in PARTS:
        raise SplitError("%s is not one of the four fused tensors" % where)
    if len(shape) != 2:
        raise SplitError("%s has %d dimensions, not 2" % (where, len(shape)))
    ne0, ne1 = int(shape[0]), int(shape[1])
    want_ne0 = int(g[NE0_KEY[name]])
    if ne0 != want_ne0:
        raise SplitError("%s has ne0 = %d, the geometry makes it %d (a stack along the other axis is not a row cut)"
                         % (where, ne0, want_ne0))
    geom = G.BLOCK_GEOMETRY.get(type_name)
    if geom is None:
        raise SplitError("%s is %s: no block size is known for it" % (where, type_name))
    block, block_bytes = geom
    if ne0 % KERNEL_ROW_WIDTH:
        raise SplitError("%s has ne0 = %d, not a multiple of %d" % (where, ne0, KERNEL_ROW_WIDTH))
    if ne0 % block:
        raise SplitError("%s has ne0 = %d, not a multiple of the %s block (%d values)" % (where, ne0, type_name, block))
    parts = expected(name, g)
    if sum(rows for _, rows in parts) != ne1:
        raise SplitError("%s has ne1 = %d rows, its parts have %d (%s)"
                         % (where, ne1, sum(rows for _, rows in parts),
                            " + ".join("%s %d" % (s, r) for s, r in parts)))
    elements = ne0 * ne1
    total = elements // block * block_bytes
    if total * block != elements * block_bytes or total % ne1:
        raise SplitError("%s: %d bytes do not divide into %d whole rows" % (where, total, ne1))
    row_bytes = total // ne1
    out, first = [], 0
    for suffix, rows in parts:
        start, end = first * row_bytes, (first + rows) * row_bytes
        out.append(Part(suffix, first, rows, start, end))
        first += rows
    return Split(name, ne0, ne1, type_name, row_bytes, total, tuple(out))


def _split_name(name: str) -> tuple[str, str]:
    """(the name without its layer prefix, the prefix): "blk.7.attn_qkv.weight" -> ("attn_qkv.weight", "blk.7.")."""
    if name.startswith("blk.") and name.count(".") >= 2:
        return name.split(".", 2)[2], "blk." + name.split(".")[1] + "."
    return name, ""


def check(tensors: list, g: Mapping[str, int]) -> list[str]:
    """Every fused tensor of a recorded header against the table.  `tensors`: (name, shape, type_name).

    Returns the problems; an empty list means every fused tensor is a row stack whose rows add up, and no fused
    tensor has one of its parts in the file too.  A file with none of the four names returns an empty list too:
    the table acts on presence, never on the architecture name.
    """
    names = {name for name, _, _ in tensors}
    problems = []
    for name, shape, type_name in tensors:
        stem, prefix = _split_name(name)
        if stem not in PARTS:
            continue
        # the parts, as the engine would name them beside this fused tensor
        both = []
        for suffix, _ in PARTS[stem]:
            for part in (prefix + suffix + ".weight", prefix + suffix):
                if part in names:
                    both.append(part)
        if both:
            problems.append("%s and %s are both in the file: a fused tensor and one of its parts, so the weight the "
                            "engine should read is ambiguous" % (name, ", ".join(both)))
        try:
            plan(stem, shape, type_name, g, layer=prefix[:-1])
        except SplitError as e:
            problems.append(str(e))
    return problems
