"""Capture the target's taps over a text corpus, in chunks, with the installed engine (research tool).

    python tools/dflash2/train/capture.py --out DIR --tokens 96000 --chunk 8000 \
        --engine <nostroma.exe> --pack <pack dir> --native <gguf 1> --ple-gguf <gguf 2> --profile <expert-profile.bin>

Each chunk is one engine run: the first token is the prompt, the rest are forced with `--spec-oracle`/`--spec-follow`,
so every row is the corpus itself and `NOSTROMA_TAP_FILE` writes one record per row. Writes `<out>/c000/tap.bin`, ...
and `<out>/ids.txt` (the cut, for the record). A chunk whose tap file is already there is skipped, so a run that stops
can be started again.
"""
import argparse
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(REPO / "tools" / "dflash2" / "train"))
import mk_ids  # noqa: E402


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--tokens", type=int, default=96000)
    ap.add_argument("--chunk", type=int, default=8000)
    ap.add_argument("--engine", type=Path, required=True)
    ap.add_argument("--pack", type=Path, required=True)
    ap.add_argument("--native", type=Path, required=True)
    ap.add_argument("--ple-gguf", type=Path, required=True)
    ap.add_argument("--profile", type=Path, required=True)
    ap.add_argument("--context", type=int, default=12288)
    ap.add_argument("--text", type=Path, nargs="+", default=None)
    args = ap.parse_args()

    tok = mk_ids.load_tokenizer(args.pack)
    files = mk_ids.collect(args.text or [REPO / "docs", REPO / "packaging", REPO / "nostroma_control", REPO / "serve", REPO / "src" / "core"])
    ids, used = [], []
    for q in files:
        try:
            text = q.read_text(encoding="utf-8", errors="ignore")
        except OSError:
            continue
        piece = tok.encode(text, parse_special=False)
        if len(ids) + len(piece) > args.tokens:
            piece = piece[: args.tokens - len(ids)]
        ids.extend(piece)
        used.append(q)
        if len(ids) >= args.tokens:
            break
    args.out.mkdir(parents=True, exist_ok=True)
    (args.out / "ids.txt").write_text("\n".join(str(q) for q in used) + "\n", encoding="utf-8")
    print("%d ids from %d files" % (len(ids), len(used)))
    chunks = [ids[i:i + args.chunk] for i in range(0, len(ids), args.chunk)]
    for k, chunk in enumerate(chunks):
        if len(chunk) < 32:
            break
        d = args.out / ("c%03d" % k)
        tap = d / "tap.bin"
        if tap.is_file() and tap.stat().st_size > 64:
            print("c%03d: already there (%d bytes)" % (k, tap.stat().st_size))
            continue
        d.mkdir(parents=True, exist_ok=True)
        (d / "first.ids").write_text(str(chunk[0]), encoding="utf-8")
        rest = d / "rest.ids"
        rest.write_text(",".join(str(i) for i in chunk[1:]), encoding="utf-8")
        cmd = [str(args.engine), "--pack", str(args.pack), "--native", str(args.native), "--ple-gguf", str(args.ple_gguf),
               "--expert-profile", str(args.profile), "--expert-cache", "auto", "--prefill", "auto",
               "--max-context", str(args.context), "--kv", "int8", "--vram-reserve-mib", "700", "--greedy",
               "--spec", "8", "--spec-oracle", str(rest), "--spec-follow", str(rest),
               "--max-new", str(len(chunk) - 1), "--tokens", str(chunk[0])]
        env = {"NOSTROMA_TAP_FILE": str(tap), "PATH": __import__("os").environ.get("PATH", "")}
        log = d / "run.log"
        print("c%03d: %d ids ..." % (k, len(chunk)), flush=True)
        with log.open("wb") as out:
            rc = subprocess.call(cmd, stdout=out, stderr=subprocess.STDOUT, env=env)
        if rc != 0 or not tap.is_file():
            print("c%03d: engine exit %d, no taps (see %s)" % (k, rc, log))
            return 1
        print("c%03d: %d records, %.0f MB" % (k, (tap.stat().st_size - 36) // 51208, tap.stat().st_size / 1e6))
    return 0


if __name__ == "__main__":
    sys.exit(main())
