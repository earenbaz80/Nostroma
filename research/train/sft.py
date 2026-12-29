#!/usr/bin/env python3
"""P5.2/P5.3: fine-tune Nostra1-Tiny on the Phase 5 instruction and tool-use dataset.

Each JSONL row has `messages` (and optionally `tools`). The chat template renders the ChatML text and
the loss is computed only on assistant tokens (user, system and tool tokens get label -100). The model,
optimizer, checkpoint format and bf16 autocast path are the same as research/train/train.py.

  python research/train/sft.py --checkpoint research/train/runs/tiny-gpu/checkpoint.pt \
    --out-dir research/train/runs/sft-gpu --steps 400 --device cuda --dtype bf16
"""
from __future__ import annotations

import argparse
from contextlib import nullcontext
import json
import math
import os
import pathlib
import random
import sys
import time
from datetime import datetime, timezone

import jinja2
import torch
import torch.nn.functional as F
from tokenizers import Tokenizer

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from model import load_checkpoint, save_checkpoint  # noqa: E402

PAD_ID = 3
ASSISTANT_HEADER = "<|im_start|>assistant\n"


def load_examples(path: pathlib.Path, template_text: str, tok: Tokenizer, seq_len: int):
    """Tokenize one JSONL file with per-token labels (-100 outside assistant messages)."""
    tpl = jinja2.Environment().from_string(template_text)
    items: list[tuple[list[int], list[int]]] = []
    skipped = 0
    total = 0
    for line in path.read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        total += 1
        row = json.loads(line)
        msgs = row["messages"]
        tools = row.get("tools") or []
        prev = ""
        spans: list[tuple[int, int]] = []
        for i in range(len(msgs)):
            cur = tpl.render(messages=msgs[:i + 1], tools=tools, add_generation_prompt=False, enable_thinking=False)
            if not cur.startswith(prev):
                raise ValueError("chat template rendering is not incremental")
            if msgs[i]["role"] == "assistant":
                spans.append((len(prev) + len(ASSISTANT_HEADER), len(cur)))
            prev = cur
        text = prev
        if row.get("text") is not None and row["text"] != text:
            raise ValueError("stored text differs from the chat template rendering")
        enc = tok.encode(text, add_special_tokens=False)
        ids = list(enc.ids)
        offsets = list(enc.offsets)
        supervised = [any(start <= s < end for start, end in spans) for s, _ in offsets]
        if len(ids) > seq_len + 1:
            ids = ids[:seq_len + 1]
            supervised = supervised[:seq_len + 1]
        x = ids[:-1]
        y = [ids[j + 1] if supervised[j + 1] else -100 for j in range(len(x))]
        if not any(v != -100 for v in y):
            skipped += 1
            continue
        items.append((x, y))
    return items, total, skipped


def make_batch(items, indices):
    maxlen = max(len(items[i][0]) for i in indices)
    xs = []
    ys = []
    for i in indices:
        x, y = items[i]
        xs.append(x + [PAD_ID] * (maxlen - len(x)))
        ys.append(y + [-100] * (maxlen - len(y)))
    return torch.tensor(xs, dtype=torch.long), torch.tensor(ys, dtype=torch.long)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--sft", type=pathlib.Path, default=pathlib.Path("research/sft/out/train.jsonl"))
    ap.add_argument("--heldout", type=pathlib.Path, default=pathlib.Path("research/sft/out/heldout.jsonl"))
    ap.add_argument("--checkpoint", type=pathlib.Path, default=pathlib.Path("research/train/runs/tiny-cpu/checkpoint.pt"))
    ap.add_argument("--tokenizer", type=pathlib.Path, default=pathlib.Path("research/tokenizer/models/nostra1-32768/tokenizer.json"))
    ap.add_argument("--template", type=pathlib.Path, default=pathlib.Path("research/tokenizer/chat_template.jinja"))
    ap.add_argument("--out-dir", type=pathlib.Path, default=pathlib.Path("research/train/runs/sft"))
    ap.add_argument("--steps", type=int, default=100)
    ap.add_argument("--seq-len", type=int, default=512)
    ap.add_argument("--batch", type=int, default=4)
    ap.add_argument("--lr", type=float, default=1e-4)
    ap.add_argument("--min-lr", type=float, default=1e-5)
    ap.add_argument("--warmup", type=int, default=20)
    ap.add_argument("--weight-decay", type=float, default=0.01)
    ap.add_argument("--grad-clip", type=float, default=1.0)
    ap.add_argument("--log-every", type=int, default=10)
    ap.add_argument("--save-every", type=int, default=100)
    ap.add_argument("--eval-examples", type=int, default=64)
    ap.add_argument("--device", default="cpu")
    ap.add_argument("--dtype", choices=("float32", "bf16"), default="float32")
    ap.add_argument("--seed", type=int, default=0)
    ap.add_argument("--time-budget-seconds", type=float, default=0.0)
    ap.add_argument("--resume", type=pathlib.Path, default=None)
    ap.add_argument("--report-task", default="P5.2")
    args = ap.parse_args()

    device = torch.device(args.device)
    if args.dtype == "bf16" and device.type != "cuda":
        ap.error("--dtype bf16 needs --device cuda")
    if args.seq_len > 4096:
        ap.error("--seq-len above the model context 4096 is not supported")
    amp_ctx = (lambda: torch.autocast("cuda", dtype=torch.bfloat16)) if args.dtype == "bf16" else nullcontext
    random.seed(args.seed)
    torch.manual_seed(args.seed)

    args.out_dir.mkdir(parents=True, exist_ok=True)
    template_text = args.template.read_text(encoding="utf-8")
    tok = Tokenizer.from_file(str(args.tokenizer))
    train_items, train_total, train_skipped = load_examples(args.sft, template_text, tok, args.seq_len)
    held_items, held_total, held_skipped = load_examples(args.heldout, template_text, tok, args.seq_len)
    if not train_items:
        raise SystemExit("no train examples with assistant tokens")
    print(f"train examples: {len(train_items)}/{train_total} (skipped {train_skipped}); "
          f"held-out: {len(held_items)}/{held_total} (skipped {held_skipped})", flush=True)

    if args.resume is not None:
        model, blob = load_checkpoint(args.resume, str(device))
        start_step, tokens_seen = int(blob["step"]), int(blob.get("tokens_seen", 0))
        resume_from = str(args.resume)
    else:
        model, blob = load_checkpoint(args.checkpoint, str(device))
        start_step, tokens_seen = 0, 0
        resume_from = None
    model.train()
    print(f"parameters: {model.w.parameter_count():,}; device: {device}; torch {torch.__version__}", flush=True)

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
    def eval_loss(items, cap: int) -> float | None:
        if not items:
            return None
        subset = items[:cap]
        model.eval()
        total_loss, total_sup = 0.0, 0
        for start in range(0, len(subset), 8):
            xs, ys = make_batch(subset, list(range(start, min(start + 8, len(subset)))))
            xs, ys = xs.to(device), ys.to(device)
            with amp_ctx():
                logits = model(xs)
            loss = F.cross_entropy(logits.reshape(-1, logits.shape[-1]).float(), ys.reshape(-1),
                                   ignore_index=-100, reduction="sum")
            total_loss += float(loss)
            total_sup += int((ys != -100).sum())
        model.train()
        return round(total_loss / max(1, total_sup), 4)

    rng = random.Random(args.seed + 1)
    log_path = args.out_dir / "log.jsonl"
    if args.resume is None:
        log_path.write_text("", encoding="utf-8")      # a fresh run starts its own log; a resumed run continues it
    started = time.time()
    if device.type == "cuda":
        torch.cuda.reset_peak_memory_stats()
    eval_before = None if start_step > 0 else eval_loss(held_items, args.eval_examples)
    eval_train_before = None if start_step > 0 else eval_loss(train_items, args.eval_examples)
    losses_window: list[float] = []
    steps_done = start_step
    stopped_by = "steps"
    supervised_seen = 0
    for step in range(start_step, args.steps):
        if args.time_budget_seconds > 0 and (time.time() - started) >= args.time_budget_seconds:
            stopped_by = "time_budget"
            break
        for group in optimizer.param_groups:
            group["lr"] = lr_at(step)
        indices = [rng.randrange(len(train_items)) for _ in range(min(args.batch, len(train_items)))]
        xs, ys = make_batch(train_items, indices)
        xb, yb = xs.to(device), ys.to(device)
        with amp_ctx():
            logits = model(xb)
            loss = F.cross_entropy(logits.reshape(-1, logits.shape[-1]).float(), yb.reshape(-1), ignore_index=-100)
        optimizer.zero_grad(set_to_none=True)
        loss.backward()
        torch.nn.utils.clip_grad_norm_(model.parameters(), args.grad_clip)
        optimizer.step()
        steps_done = step + 1
        tokens_seen += int(xb.numel())                  # batch positions, padding included (same count as research/train/train.py)
        supervised_seen += int((yb != -100).sum())
        losses_window.append(float(loss.item()))
        if (step + 1) % args.log_every == 0 or step == start_step:
            mean_loss = sum(losses_window) / len(losses_window)
            losses_window.clear()
            row = {"step": step + 1, "lr": round(lr_at(step), 8), "loss": round(mean_loss, 4),
                   "tokens_seen": tokens_seen, "elapsed_s": round(time.time() - started, 1)}
            with log_path.open("a", encoding="utf-8") as fh:
                fh.write(json.dumps(row) + "\n")
            print(f"step {step + 1}/{args.steps} loss {mean_loss:.4f} lr {lr_at(step):.2e} "
                  f"tokens {tokens_seen} elapsed {row['elapsed_s']} s", flush=True)
        if args.save_every and (step + 1) % args.save_every == 0:
            save_checkpoint(args.out_dir / "checkpoint.pt", model, optimizer, step + 1, tokens_seen)
    elapsed = time.time() - started
    save_checkpoint(args.out_dir / "checkpoint.pt", model, optimizer, steps_done, tokens_seen)
    eval_after = eval_loss(held_items, args.eval_examples)
    eval_train_after = eval_loss(train_items, args.eval_examples)
    peak_mib = round(torch.cuda.max_memory_allocated() / (1024 * 1024), 1) if device.type == "cuda" else None

    logged = [json.loads(line)["loss"] for line in log_path.read_text(encoding="utf-8").splitlines() if line.strip()]
    report = {
        "schema": 1,
        "task": args.report_task,
        "date": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "device": str(device),
        "gpu": torch.cuda.get_device_name(0) if device.type == "cuda" else None,
        "dtype": args.dtype,
        "torch": torch.__version__,
        "seed": args.seed,
        "config": model.cfg.__dict__,
        "parameters": model.w.parameter_count(),
        "base_checkpoint": str(args.checkpoint),
        "resumed_from": resume_from,
        "dataset": {"train_jsonl": str(args.sft), "heldout_jsonl": str(args.heldout),
                    "train_examples": len(train_items), "train_examples_total": train_total,
                    "train_skipped": train_skipped, "heldout_examples": len(held_items),
                    "heldout_examples_total": held_total, "heldout_skipped": held_skipped,
                    "seq_len": args.seq_len, "batch": args.batch},
        "loss_mask": "assistant tokens only (user, system and tool tokens have label -100); chat template rendered from messages",
        "steps": steps_done,
        "steps_planned": args.steps,
        "stopped_by": stopped_by,
        "time_budget_seconds": args.time_budget_seconds or None,
        "lr": {"start": args.lr, "min": args.min_lr, "warmup": args.warmup},
        "weight_decay": args.weight_decay,
        "grad_clip": args.grad_clip,
        "tokens_seen": tokens_seen,
        "supervised_tokens_seen": supervised_seen,
        "tokens_per_second": round(tokens_seen / elapsed, 2) if elapsed > 0 else None,
        "supervised_tokens_per_second": round(supervised_seen / elapsed, 2) if elapsed > 0 else None,
        "elapsed_seconds": round(elapsed, 2),
        "peak_gpu_memory_mib": peak_mib,
        "train_loss": {"first_logged": logged[0] if logged else None, "last_logged": logged[-1] if logged else None,
                       "mean_first_ten": round(sum(logged[:10]) / max(1, len(logged[:10])), 4) if logged else None,
                       "mean_last_ten": round(sum(logged[-10:]) / max(1, len(logged[-10:])), 4) if logged else None},
        "assistant_loss": {"heldout_before": eval_before, "heldout_after": eval_after,
                           "train_before": eval_train_before, "train_after": eval_train_after,
                           "eval_examples": args.eval_examples},
        "checkpoint": str(args.out_dir / "checkpoint.pt"),
        "log": str(log_path),
        "note": "Assistant-token loss on the generated SFT data; the held-out split is never trained on. Not a general quality claim.",
    }
    (args.out_dir / "report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(f"assistant loss held-out: before {eval_before} after {eval_after}", flush=True)
    print(f"tokens/s: {report['tokens_per_second']}; supervised tokens: {supervised_seen}; elapsed: {report['elapsed_seconds']} s", flush=True)
    print(f"report: {args.out_dir / 'report.json'}", flush=True)
    # The tokenizer extension and torch can disagree during interpreter shutdown on Windows; release the
    # tokenizer and flush before exit so the process ends with status 0 after every output is written.
    sys.stdout.flush()
    sys.stderr.flush()
    del tok
    import gc
    gc.collect()
    return 0


if __name__ == "__main__":
    code = main()
    # torch 2.14.1+cu130 in the training environment crashes with an access violation during
    # interpreter shutdown on this Windows machine (a minimal torch backward does it too); every
    # output is already flushed and closed, so exit directly with the task's status.
    sys.stdout.flush()
    sys.stderr.flush()
    os._exit(code)
