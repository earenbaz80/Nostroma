"""Dump the target model's embedding table and LM head from its GGUF, for the DFlash2 fine-tune.

    python tools/dflash2/train/extract_target.py <gguf-shard-1> <out-dir> [--rows 128]

Writes `<out-dir>/embed.fp16` and `<out-dir>/head.fp16`, both [hidden, vocab] (the GGUF's own layout, blocks along
the vocabulary), plus `<out-dir>/target.json` with the shapes and quantisation types. The drafter borrows these two
matrices from the target: it reads the anchor's embedding and scores every drafted row with the target's head; they are
never trained. Chunked by rows (default 128 rows of the vocabulary per step, a few hundred MB), so no full float32
copy is ever held.
"""
import json
import sys
from pathlib import Path

import numpy as np

REPO = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(REPO / "tools"))
from _paths import gguf_lib  # noqa: E402
from gguf_reader import GGUFFile  # noqa: E402

gguf = gguf_lib()


def dump(shard: Path, name: str, out: Path, rows_per_step: int = 128) -> dict:
    g = GGUFFile(shard)
    hit = [t for t in g.tensors if t.name == name]
    if not hit:
        raise SystemExit("%s: no tensor %s" % (shard.name, name))
    t = hit[0]
    try:
        qtype = gguf.GGMLQuantizationType[t.type_name]
        bs, ts = gguf.GGML_QUANT_SIZES[qtype]
    except KeyError:
        raise SystemExit("%s: %s is %s, which this reader cannot dequantise" % (shard.name, name, t.type_name)) from None
    # GGUF stores ne[0] (the quantised, contiguous dimension) first: the tensor is ne[1] rows of ne[0] values.
    rows, cols = t.shape[1], t.shape[0]
    if cols % bs:
        raise SystemExit("%s: %s has %d columns, not a multiple of the %d-value block" % (shard.name, name, cols, bs))
    nbytes = t.expected_bytes()
    with shard.open("rb") as fh:
        fh.seek(g.data_start + t.offset)
        start = fh.tell()
        fh.seek(0, 2)
        if start + nbytes > fh.tell():
            raise SystemExit("%s: %s runs past the end of the file" % (shard.name, name))
    dst = np.lib.format.open_memmap(out, mode="w+", dtype=np.float16, shape=(rows, cols)) if out.suffix == ".npy" else None
    if dst is None:
        dst = np.memmap(out, mode="w+", dtype=np.float16, shape=(rows, cols))
    written = 0
    with shard.open("rb") as fh:
        for r0 in range(0, rows, rows_per_step):
            n = min(rows_per_step, rows - r0)
            fh.seek(start + r0 * (cols // bs * ts))
            raw = np.frombuffer(fh.read(n * (cols // bs * ts)), dtype=np.uint8)
            if raw.size != n * (cols // bs * ts):
                raise SystemExit("%s: %s ended early at row %d" % (shard.name, name, r0))
            block = raw.reshape(n, cols // bs * ts)
            dst[r0:r0 + n] = gguf.quants.dequantize(block, qtype)[:, :cols].astype(np.float16)
            written += n
            print("  %s: %d/%d rows" % (name, written, rows), end="\r", flush=True)
    dst.flush()
    del dst
    print("  %s: %d rows x %d columns, %s -> %s (%d bytes)" % (name, rows, cols, t.type_name, out.name, out.stat().st_size))
    return {"name": name, "shape": [rows, cols], "gguf_dims": t.shape, "type": t.type_name, "file": out.name}


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    rows = 128
    if "--rows" in sys.argv:
        rows = int(sys.argv[sys.argv.index("--rows") + 1])
        args = [a for a in args if a != str(rows)]
    if len(args) < 2:
        sys.exit(__doc__)
    shard, out_dir = Path(args[0]), Path(args[1])
    out_dir.mkdir(parents=True, exist_ok=True)
    meta = {"source": str(shard), "tensors": []}
    for name, stem in (("token_embd.weight", "embed"), ("output.weight", "head")):
        meta["tensors"].append(dump(shard, name, out_dir / (stem + ".fp16"), rows))
    (out_dir / "target.json").write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")
    print("wrote %s" % (out_dir / "target.json"))


if __name__ == "__main__":
    main()
