"""Measure a tuned DFlash2 pack against the stock one at several --draft-conf values (research tool, not shipped).

    python tools/dflash2/train/conf_sweep.py --config nostroma-ud-q4_k_xl.json \
        --stock qwen3.8-flash-next-dflash2.q4_0-selq4.pack \
        --tuned qwen3.8-flash-next-dflash2.nostroma1.q4_0-selq4.pack \
        --vocab draft_vocab.bin --ids IDS --confs 0.35,0.5,0.6,0.7,0.8 --rounds 3 --out results/mac

The --config file is the run config the setup wrote (`exe`, `args`, `cwd`): its drafting flags are replaced, so the
same command works on Metal, CUDA and SYCL. The text is forced with `--spec-follow`, so both packs produce the same
words and only the drafter differs. Every round runs both packs at the same confidence, in the opposite order from the
round before, on one quiet machine. It refuses a stock and a tuned pack of different selector families (a selq4 stock
against a bf16sel tuned file, or the reverse), so the Metal pair cannot be mixed up. It prints one table and writes
results.json; it changes no default.

`--dry-run` prints the first command and stops: run it on the target machine before a real sweep. Compare like with
like: on Metal the stock file is the converted `…q4_0-selq4.pack`, not the bf16 one (docs/DFLASH2-CONF-METAL-ARC.md).
"""
import argparse
import hashlib
import json
import os
import re
import shlex
import subprocess
import sys
import time
from pathlib import Path

DRAFT_FLAGS = ("--mtp", "--draft", "--draft-model", "--draft-fallback", "--mtp-draft-vocab",
               "--spec", "--spec-min-p", "--draft-conf", "--spec-follow", "--max-new", "--tokens")
NO_VALUE_FLAGS = ("--greedy", "--vision")          # the image path changes memory and timing: a text sweep drops it
SPEC = re.compile(r"drafts accepted (\d+) of (\d+) \(([0-9.]+)\), ([0-9.]+) tokens per round")
DECODE = re.compile(r"decode[^\n]*?(\d+)\s+tokens in\s+([0-9.]+)\s+ms[^\n]*?([0-9.]+)\s+tok/s")
#: The packer makes one size per selector format, so the bytes say which one a file is (the name must agree when it says so).
PACK_FAMILY_BYTES = {339_694_592: "selq4", 522_458_112: "bf16sel"}


def family(path: Path) -> str:
    """`selq4` or `bf16sel`, from the size the packer makes for each; a name that says otherwise is an error."""
    size = path.stat().st_size
    fam = PACK_FAMILY_BYTES.get(size)
    if fam is None:
        raise ValueError(f"{path}: {size} bytes is not a DFlash2 pack this sweep knows (a selq4 pack is 339,694,592; a bf16 one 522,458,112)")
    name = path.name.lower()
    named = None
    if "selq4" in name:
        named = "selq4"
    elif "bf16sel" in name or name.endswith(".q4_0.pack"):
        named = "bf16sel"
    if named and named != fam:
        raise ValueError(f"{path}: the name says {named} but the bytes are a {fam} pack")
    return fam


def without(args: list[str]) -> list[str]:
    """The config's args with every drafting and generation flag removed (kept: model, memory, context, backend)."""
    out, i = [], 0
    while i < len(args):
        a = args[i]
        if a in DRAFT_FLAGS:
            i += 2
            continue
        if a in NO_VALUE_FLAGS:
            i += 1
            continue
        out.append(a)
        i += 1
    return out


def run_one(exe: str, base: list[str], cwd: str, env: dict, pack: Path, vocab: Path, ids: Path,
            conf: float, spec: int, extra: list[str], log: Path, max_new: int | None = None) -> dict:
    first = (ids / "first.ids").read_text(encoding="utf-8").strip()
    rest = (ids / "rest.ids").read_text(encoding="utf-8").strip()
    n = max_new or (rest.count(",") + 1 if rest else 0)
    cmd = [exe, *base, "--greedy", "--tokens", first, "--spec-follow", str(ids / "rest.ids"), "--max-new", str(n),
           "--draft", "dflash2", "--draft-model", str(pack), "--draft-fallback", "none",
           "--mtp-draft-vocab", str(vocab), "--spec", str(spec), "--draft-conf", str(conf), *extra]
    t0 = time.time()
    proc = subprocess.run(cmd, cwd=cwd, env=env, capture_output=True, text=True, errors="replace")
    took = time.time() - t0
    text = proc.stdout + proc.stderr
    log.write_text(text, encoding="utf-8", errors="replace")
    got = {"conf": conf, "pack": pack.name, "seconds": round(took, 1), "exit": proc.returncode,
           "tok_s": None, "accepted": None, "offered": None, "accept_share": None, "tokens_per_round": None}
    if m := SPEC.search(text):
        got.update(accepted=int(m.group(1)), offered=int(m.group(2)), accept_share=float(m.group(3)),
                   tokens_per_round=float(m.group(4)))
    if m := DECODE.search(text):
        got["tok_s"] = float(m.group(3))
    return got


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def mean(values):
    values = [v for v in values if v is not None]
    return sum(values) / len(values) if values else None


def show(value, digits=2):
    return "—" if value is None else f"{value:.{digits}f}"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--config", type=Path, help="the run config the setup wrote (exe, args, cwd)")
    ap.add_argument("--engine", type=Path, help="the engine program, when there is no --config")
    ap.add_argument("--args", default="", help="the engine's own flags as a JSON list (or a shell-quoted string), when there is no --config")
    ap.add_argument("--stock", type=Path, required=True)
    ap.add_argument("--tuned", type=Path, required=True)
    ap.add_argument("--vocab", type=Path, required=True)
    ap.add_argument("--ids", type=Path, required=True, help="a folder with first.ids and rest.ids")
    ap.add_argument("--confs", default="0.35,0.5,0.6,0.7,0.8")
    ap.add_argument("--rounds", type=int, default=3)
    ap.add_argument("--warmup", type=int, default=0, help="one discarded run per pack with this many tokens before the sweep")
    ap.add_argument("--spec", type=int, default=6)
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--extra", default="", help="more engine flags for this platform")
    ap.add_argument("--tag", default="", help="a name for this machine and model, for the table")
    ap.add_argument("--dry-run", action="store_true", help="print the first command and stop")
    args = ap.parse_args()

    cfg_path = None
    if args.config:
        if not args.config.is_file():
            ap.error(f"no such config: {args.config}")
        cfg = json.loads(args.config.read_text(encoding="utf-8"))
        if not isinstance(cfg.get("args"), list) or not cfg.get("exe"):
            ap.error(f"{args.config}: a run config needs 'exe' and an 'args' list")
        cfg_path = str(args.config)
        exe, base, cwd = cfg["exe"], without(list(cfg["args"])), cfg.get("cwd") or str(args.config.parent)
        env = os.environ.copy()
        env.update({str(k): str(v) for k, v in (cfg.get("env") or {}).items()})
    elif args.engine and args.args:
        given = json.loads(args.args) if args.args.lstrip().startswith("[") else shlex.split(args.args)
        exe, base, cwd, env = str(args.engine), without(list(given)), os.getcwd(), os.environ.copy()
    else:
        ap.error("give --config, or --engine and --args")
    for p in (args.stock, args.tuned, args.vocab, args.ids / "first.ids", args.ids / "rest.ids"):
        if not Path(p).is_file():
            ap.error(f"missing {p}")
    try:
        stock_family, tuned_family = family(args.stock), family(args.tuned)
    except ValueError as exc:
        ap.error(str(exc))
    if stock_family != tuned_family:
        ap.error(f"the stock pack is {stock_family} and the tuned pack is {tuned_family}: compare like with like "
                 f"(Metal's stock is the converted q4_0-selq4.pack; Arc's is the bf16 q4_0.pack; see docs/DFLASH2-CONF-METAL-ARC.md)")

    confs = [float(c) for c in args.confs.split(",") if c.strip()]
    extra = args.extra.split()
    plan = []
    for rnd in range(args.rounds):
        for conf in confs:
            plan.append((rnd, conf, "stock"))
            plan.append((rnd, conf, "tuned"))
    if args.dry_run:
        first = plan[0]
        pack = args.stock if first[2] == "stock" else args.tuned
        n = (args.ids / "rest.ids").read_text(encoding="utf-8").strip().count(",") + 1
        print(" ".join([exe, *base, "--greedy", "--tokens", "<first.ids>", "--spec-follow", str(args.ids / "rest.ids"),
                        "--max-new", str(n), "--draft", "dflash2", "--draft-model", str(pack), "--draft-fallback", "none",
                        "--mtp-draft-vocab", str(args.vocab), "--spec", str(args.spec), "--draft-conf", str(first[1]), *extra]))
        print(f"{len(confs)} confs x 2 packs x {args.rounds} rounds = {len(plan)} runs; {n} tokens each")
        return 0

    args.out.mkdir(parents=True, exist_ok=True)
    if args.warmup:
        for arm, pack in (("stock", args.stock), ("tuned", args.tuned)):
            print(f"warmup {arm} ({args.warmup} tokens, discarded)", flush=True)
            run_one(exe, base, cwd, env, pack, args.vocab, args.ids, confs[0], args.spec, extra,
                    args.out / f"warmup-{arm}.log", max_new=args.warmup)
    rows, done = [], 0
    for rnd, conf, which in plan:
        # alternate the order inside a round: stock first on even rounds, tuned first on odd ones
        order = ("stock", "tuned") if rnd % 2 == 0 else ("tuned", "stock")
        if order[0] != which:
            continue
        for arm in order:
            pack = args.stock if arm == "stock" else args.tuned
            log = args.out / f"r{rnd}-c{conf:g}-{arm}.log"
            got = run_one(exe, base, cwd, env, pack, args.vocab, args.ids, conf, args.spec, extra, log)
            rows.append({"round": rnd, "arm": arm, **got})
            done += 1
            print(f"[{done}/{len(plan)}] round {rnd + 1} conf {conf:g} {arm}: {show(got['tok_s'])} tok/s, "
                  f"accepted {show(got['accept_share'], 3)}, {got['seconds']}s", flush=True)
            if got["tok_s"] is None:
                print(f"    no decode line (exit {got['exit']}): see {log}", flush=True)

    summary = []
    for conf in confs:
        stock = [r for r in rows if r["conf"] == conf and r["arm"] == "stock" and r["tok_s"]]
        tuned = [r for r in rows if r["conf"] == conf and r["arm"] == "tuned" and r["tok_s"]]
        pairs = []
        for rnd in range(args.rounds):
            s = next((r for r in stock if r["round"] == rnd), None)
            t = next((r for r in tuned if r["round"] == rnd), None)
            if s and t and s["tok_s"]:
                pairs.append(100 * (t["tok_s"] / s["tok_s"] - 1))
        summary.append({"conf": conf, "stock_tok_s": mean([r["tok_s"] for r in stock]),
                        "tuned_tok_s": mean([r["tok_s"] for r in tuned]),
                        "delta_pct": mean(pairs), "pairs": len(pairs), "wins": sum(1 for d in pairs if d > 0),
                        "stock_accept": mean([r["accept_share"] for r in stock]),
                        "tuned_accept": mean([r["accept_share"] for r in tuned])})
    manifest = {"tag": args.tag, "engine": exe, "engine_sha256": sha256(Path(exe)) if Path(exe).is_file() else None,
                "config": cfg_path, "ids": str(args.ids), "spec": args.spec, "confs": confs, "rounds": args.rounds,
                "warmup": args.warmup, "extra": extra,
                "stock": {"path": str(args.stock), "bytes": args.stock.stat().st_size, "sha256": sha256(args.stock)},
                "tuned": {"path": str(args.tuned), "bytes": args.tuned.stat().st_size, "sha256": sha256(args.tuned)}}
    (args.out / "results.json").write_text(json.dumps({**manifest, "runs": rows, "summary": summary}, indent=1) + "\n",
                                           encoding="utf-8")

    print("\n| conf | stock tok/s | tuned tok/s | tuned vs stock | pairs won | accepted stock -> tuned |")
    print("| ---: | ---: | ---: | ---: | ---: | ---: |")
    for s in summary:
        delta = "—" if s["delta_pct"] is None else f"{s['delta_pct']:+.1f}%"
        print(f"| {s['conf']:g} | {show(s['stock_tok_s'])} | {show(s['tuned_tok_s'])} | {delta} | "
              f"{s['wins']}/{s['pairs']} | {show(s['stock_accept'], 3)} -> {show(s['tuned_accept'], 3)} |")

    passed = [s for s in summary if s["delta_pct"] is not None and s["pairs"] == args.rounds and s["wins"] == s["pairs"]
              and s["delta_pct"] >= 2.0 and (s["tuned_accept"] or 0) >= (s["stock_accept"] or 0)]
    if passed:
        top = max(passed, key=lambda s: s["delta_pct"])
        print(f"\nMeets the rule (all {top['pairs']} pairs won, {top['delta_pct']:+.1f}%, accepted not lower) at conf {top['conf']:g}.")
    else:
        print("\nNo confidence meets the rule (all pairs won, at least +2%, accepted not lower): keep the defaults.")
    print(f"Every run is in {args.out / 'results.json'}, with the engine and the SHA-256 of both packs.")
    print("No default was changed: nostroma_control/drafting.py is untouched.")
    return 0 if all(r["tok_s"] is not None for r in rows) else 1


if __name__ == "__main__":
    sys.exit(main())
