"""Measure how many drafts an engine accepts, for one drafter pack, on a fixed text (research tool).

    python tools/dflash2/train/accept.py --engine <nostroma.exe> --pack <pack dir> --native <gguf 1> --ple-gguf <gguf 2> \
        --profile <expert-profile.bin> --ids <folder with first.ids and rest.ids> \
        --draft-model <pack file> [--spec 6] [--conf 0.35] [--tag stock]

`--spec-follow` forces the text, so the run is the same for every pack and only the drafter differs. Prints one line:
the accepted drafts, their share, tokens per round and decode speed. The same command with another `--draft-model` is
the A/B; run them one after the other on a quiet card.
"""
import argparse
import re
import subprocess
import sys
from pathlib import Path


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--engine", type=Path, required=True)
    ap.add_argument("--pack", type=Path, required=True)
    ap.add_argument("--native", type=Path, required=True)
    ap.add_argument("--ple-gguf", type=Path, required=True)
    ap.add_argument("--profile", type=Path, required=True)
    ap.add_argument("--ids", type=Path, required=True)
    ap.add_argument("--draft-model", type=Path, required=True)
    ap.add_argument("--vocab", type=Path, required=True, help="the draft vocabulary file the engine needs beside a DFlash2 pack")
    ap.add_argument("--spec", type=int, default=6)
    ap.add_argument("--conf", type=float, default=0.35)
    ap.add_argument("--context", type=int, default=4096)
    ap.add_argument("--tag", default="run")
    ap.add_argument("--extra", default="")
    args = ap.parse_args()

    first = (args.ids / "first.ids").read_text(encoding="utf-8").strip()
    rest = (args.ids / "rest.ids").read_text(encoding="utf-8").strip()
    n = rest.count(",") + 1 if rest else 0
    cmd = [str(args.engine), "--pack", str(args.pack), "--native", str(args.native), "--ple-gguf", str(args.ple_gguf),
           "--expert-profile", str(args.profile), "--expert-cache", "auto", "--prefill", "auto",
           "--max-context", str(args.context), "--kv", "int8", "--vram-reserve-mib", "700", "--greedy",
           "--draft", "dflash2", "--draft-model", str(args.draft_model), "--draft-fallback", "none",
           "--mtp-draft-vocab", str(args.vocab),
           "--spec", str(args.spec), "--draft-conf", str(args.conf),
           "--spec-follow", str(args.ids / "rest.ids"), "--max-new", str(n), "--tokens", first]
    if args.extra:
        cmd += args.extra.split()
    out = subprocess.run(cmd, capture_output=True, text=True, errors="replace")
    text = out.stdout + out.stderr
    log = args.ids / ("accept_%s.log" % args.tag)
    log.write_text(text, encoding="utf-8", errors="replace")
    spec = re.search(r"drafts accepted (\d+) of (\d+) \(([0-9.]+)\), ([0-9.]+) tokens per round", text)
    dec = re.search(r"decode\s+(\d+) tokens in ([0-9.]+) ms\s+->\s+([0-9.]+) tok/s", text)
    if not spec:
        print("%s: no speculation line (exit %d), see %s" % (args.tag, out.returncode, log))
        return 1
    acc, tot, share, tpr = spec.groups()
    speed = dec.group(3) if dec else "?"
    print("%s: accepted %s of %s (%.3f), %s tokens/round, %s tok/s" % (args.tag, acc, tot, float(share), tpr, speed))
    return 0


if __name__ == "__main__":
    sys.exit(main())
