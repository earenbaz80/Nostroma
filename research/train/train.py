#!/usr/bin/env python3
"""P3.1/P3.2: train Nostra1-Tiny on the Phase 1 train split.

Tokenizes the train split once (cached under research/data/out/), trains on random windows,
logs every N steps, evaluates the loss on held-out windows, saves a resumable checkpoint and
writes a report with measured numbers. The held-out split is used only for the loss check.

  python research/train/train.py --steps 200 --device cpu --out-dir research/train/runs/tiny-cpu
"""
from __future__ import annotations

import argparse
import json
import math
import pathlib
import random
import sys
import time
from datetime import datetime, timezone

import numpy as np
import torch

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from model import Nostra1Config, Nostra1Tiny, load_checkpoint, save_checkpoint  # noqa: E402

EOS_ID = 2          # <|endoftext|>, tokenizer id fixed in research/tokenizer/train_bpe.py


def tokenize_split(jsonl: pathlib.Path, tokenizer_json: pathlib.Path, cache: pathlib.Path) -> np.ndarray:
    if cache.exists():
        return np.load(cache)
    from tokenizers import Tokenizer
    tok = Tokenizer.from_file(str(tokenizer_json))
    ids: list[int] = []
    with jsonl.open("r", encoding="utf-8", newline="\n") as fh:
        for line in fh:
            if not line.strip():
                continue
            ids.extend(tok.encode(json.loads(line)["text"], add_special_tokens=False).ids)
            ids.append(EOS_ID)
    arr = np.asarray(ids, dtype=np.uint16)
    cache.parent.mkdir(parents=True, exist_ok=True)
    np.save(cache, arr)
    return arr


def batch(data: np.ndarray, batch_size: int, seq_len: int, rng: random.Random) -> tuple[np.ndarray, np.ndarray]:
    xs = np.empty((batch_size, seq_len), dtype=np.int64)
    ys = np.empty((batch_size, seq_len), dtype=np.int64)
    hi = len(data) - seq_len - 1
    for i in range(batch_size):
        start = rng.randrange(0, hi)
        chunk = data[start:start + seq_len + 1]
        xs[i] = chunk[:-1]
        ys[i] = chunk[1:]
    return xs, ys


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--train", type=pathlib.Path, default=pathlib.Path("research/data/out/train.jsonl"))
    ap.add_argument("--heldout", type=pathlib.Path, default=pathlib.Path("research/data/out/heldout.jsonl"))
    ap.add_argument("--tokenizer", type=pathlib.Path, default=pathlib.Path("research/tokenizer/models/nostra1-32768/tokenizer.json"))
    ap.add_argument("--out-dir", type=pathlib.Path, default=pathlib.Path("research/train/runs/tiny-cpu"))
    ap.add_argument("--steps", type=int, default=100)
    ap.add_argument("--seq-len", type=int, default=128)
    ap.add_argument("--batch", type=int, default=4)
    ap.add_argument("--lr", type=float, default=3e-4)
    ap.add_argument("--min-lr", type=float, default=3e-5)
    ap.add_argument("--warmup", type=int, default=20)
    ap.add_argument("--weight-decay", type=float, default=0.01)
    ap.add_argument("--grad-clip", type=float, default=1.0)
    ap.add_argument("--log-every", type=int, default=5)
    ap.add_argument("--save-every", type=int, default=50)
    ap.add_argument("--device", default="cpu")
    ap.add_argument("--threads", type=int, default=0)
    ap.add_argument("--seed", type=int, default=0)
    ap.add_argument("--resume", type=pathlib.Path, default=None)
    args = ap.parse_args()

    if args.threads > 0:
        torch.set_num_threads(args.threads)
    device = torch.device(args.device)
    random.seed(args.seed)
    np.random.seed(args.seed)
    torch.manual_seed(args.seed)

    args.out_dir.mkdir(parents=True, exist_ok=True)
    cache_dir = args.train.parent
    train_tokens = tokenize_split(args.train, args.tokenizer, cache_dir / "train_tokens.npy")
    heldout_tokens = tokenize_split(args.heldout, args.tokenizer, cache_dir / "heldout_tokens.npy")
    print(f"train tokens: {len(train_tokens)}; held-out tokens: {len(heldout_tokens)}")

    cfg = Nostra1Config()
    if args.resume is not None:
        model, blob = load_checkpoint(args.resume, str(device))
        cfg = model.cfg
        start_step, tokens_seen = int(blob["step"]), int(blob["tokens_seen"])
        print(f"resumed from {args.resume} at step {start_step}")
    else:
        model = Nostra1Tiny(cfg).to(device)
        start_step, tokens_seen = 0, 0
    model.train()
    print(f"parameters: {model.w.parameter_count():,}; device: {device}; torch {torch.__version__}")

    optimizer = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=args.weight_decay, betas=(0.9, 0.95))
    if args.resume is not None and blob.get("optimizer") is not None:
        optimizer.load_state_dict(blob["optimizer"])

    def lr_at(step: int) -> float:
        if step < args.warmup:
            return args.lr * (step + 1) / max(1, args.warmup)
        span = max(1, args.steps - args.warmup)
        frac = min(1.0, (step - args.warmup) / span)
        return args.min_lr + 0.5 * (args.lr - args.min_lr) * (1.0 + math.cos(math.pi * frac))

    @torch.no_grad()
    def eval_loss(windows: int = 16) -> float:
        model.eval()
        rng_eval = random.Random(1234)
        losses = []
        for _ in range(windows):
            xs, ys = batch(heldout_tokens, 1, args.seq_len, rng_eval)
            losses.append(float(model.loss(torch.from_numpy(xs).to(device), torch.from_numpy(ys).to(device))))
        model.train()
        return sum(losses) / len(losses)

    rng = random.Random(args.seed + 1)
    log_path = args.out_dir / "log.jsonl"
    started = time.time()
    eval_before = None if start_step > 0 else eval_loss()
    losses_window: list[float] = []
    for step in range(start_step, args.steps):
        for group in optimizer.param_groups:
            group["lr"] = lr_at(step)
        xs, ys = batch(train_tokens, args.batch, args.seq_len, rng)
        xb = torch.from_numpy(xs).to(device)
        yb = torch.from_numpy(ys).to(device)
        loss = model.loss(xb, yb)
        optimizer.zero_grad(set_to_none=True)
        loss.backward()
        torch.nn.utils.clip_grad_norm_(model.parameters(), args.grad_clip)
        optimizer.step()
        tokens_seen += args.batch * args.seq_len
        losses_window.append(loss.item())
        if (step + 1) % args.log_every == 0 or step == start_step:
            mean_loss = sum(losses_window) / len(losses_window)
            losses_window.clear()
            row = {"step": step + 1, "lr": round(lr_at(step), 8), "loss": round(mean_loss, 4),
                   "tokens_seen": tokens_seen, "elapsed_s": round(time.time() - started, 1)}
            with log_path.open("a", encoding="utf-8") as fh:
                fh.write(json.dumps(row) + "\n")
            print(f"step {step + 1}/{args.steps} loss {mean_loss:.4f} lr {lr_at(step):.2e} "
                  f"tokens {tokens_seen} elapsed {row['elapsed_s']} s")
        if args.save_every and (step + 1) % args.save_every == 0:
            save_checkpoint(args.out_dir / "checkpoint.pt", model, optimizer, step + 1, tokens_seen)
    elapsed = time.time() - started
    save_checkpoint(args.out_dir / "checkpoint.pt", model, optimizer, args.steps, tokens_seen)
    eval_after = eval_loss()

    # A short greedy generation from a fixed prompt, decoded with the tokenizer.
    from tokenizers import Tokenizer
    tok = Tokenizer.from_file(str(args.tokenizer))
    prompt = tok.encode("def add(a, b):\n    return ", add_special_tokens=False).ids
    sample_ids = model.generate(prompt, max_new_tokens=48)
    sample_text = tok.decode(sample_ids, skip_special_tokens=False)

    # Training loss slope: average of the first and last logged windows.
    logged = [json.loads(line)["loss"] for line in log_path.read_text(encoding="utf-8").splitlines() if line.strip()]
    report = {
        "schema": 1,
        "task": "P3.2",
        "date": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "device": str(device),
        "torch": torch.__version__,
        "cpu_threads": torch.get_num_threads(),
        "seed": args.seed,
        "config": cfg.__dict__,
        "parameters": model.w.parameter_count(),
        "steps": args.steps,
        "batch": args.batch,
        "seq_len": args.seq_len,
        "tokens_seen": tokens_seen,
        "tokens_per_second": round(tokens_seen / elapsed, 2) if elapsed > 0 else None,
        "elapsed_seconds": round(elapsed, 2),
        "train_tokens": int(len(train_tokens)),
        "heldout_tokens": int(len(heldout_tokens)),
        "train_loss": {"first_logged": logged[0] if logged else None, "last_logged": logged[-1] if logged else None,
                       "mean_first_ten": round(sum(logged[:10]) / max(1, len(logged[:10])), 4) if logged else None,
                       "mean_last_ten": round(sum(logged[-10:]) / max(1, len(logged[-10:])), 4) if logged else None},
        "heldout_loss": {"before": None if eval_before is None else round(eval_before, 4), "after": round(eval_after, 4)},
        "sample": {"prompt": "def add(a, b):\n    return ", "output": sample_text},
        "checkpoint": str(args.out_dir / "checkpoint.pt"),
        "log": str(log_path),
        "note": "Small prototype run; loss and samples cover only this configuration and corpus. No quality claim.",
    }
    (args.out_dir / "report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(f"eval loss: before {report['heldout_loss']['before']} after {report['heldout_loss']['after']}")
    print(f"tokens/s: {report['tokens_per_second']}; elapsed: {report['elapsed_seconds']} s")
    print(f"sample: {sample_text!r}")
    print(f"report: {args.out_dir / 'report.json'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
