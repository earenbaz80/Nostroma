"""Fine-tune the DFlash2 drafter on the target model's own taps (research tool, not shipped).

    python tools/dflash2/train/finetune.py --taps DIR --stock model.safetensors --embed embed.fp16 --head head.fp16
                                           --out tuned.safetensors [--steps 2000] [--window 256]

What it does, in the order the model does it: every record of a tap file is one verified row of the target (its
position, its token, and the five tapped layers' features). For an anchor at position s the drafter is given the
anchor's token embedding plus seven mask tokens, and the up-to-`window` features before s as context; it drafts the
seven following tokens. The loss is the cross-entropy of those seven rows against the true tokens, plus the
cross-entropy of the candidate selector (the same 16 logit candidates and the two codebooks the engine runs) against
the true token when it is among them. The target's embedding table and LM head are read-only: the drafter borrows
them, exactly as the engine does.

The weights come from the published drafter (`--stock`) and every tensor is written back with the same name, shape and
dtype, so `tools/dflash2_pack.py --q4_0-selector` (and `--q4_0`) pack the result without changes.
"""
import argparse
import json
import struct
import sys
from pathlib import Path

import numpy as np
import torch
import torch.nn.functional as F
from safetensors.torch import load_file, save_file

MASK = 0x50415453
DTYPE = None


def rms(x, w, eps):
    v = x.float().pow(2).mean(-1, keepdim=True)
    return (x.float() * torch.rsqrt(v + eps) * w.float()).to(x.dtype)


def rotate_half(x):
    h = x.shape[-1] // 2
    return torch.cat((-x[..., h:], x[..., :h]), dim=-1)


def rope(x, cos, sin):
    return x * cos + rotate_half(x) * sin


def read_taps(path: Path):
    """(layers, pos, tok, feats): feats is a memmap of [n, taps*hidden] float32, one row per record."""
    with open(path, "rb") as fh:
        magic, ver, n_embd, nt = struct.unpack("<4i", fh.read(16))
        if magic != MASK or ver != 1:
            raise SystemExit("%s: not a tap file" % path)
        layers = list(struct.unpack("<%di" % nt, fh.read(4 * nt)))
    dt = np.dtype([("pos", "<i4"), ("tok", "<i4"), ("taps", "<f4", (nt * n_embd,))])
    recs = np.memmap(path, dtype=dt, mode="r", offset=16 + 4 * nt)
    return layers, recs["pos"], recs["tok"], recs["taps"]


class Taps:
    """One corpus: the records of every tap file, with the runs (contiguous positions) kept apart."""

    def __init__(self, folder: Path, exclude=()):
        self.parts = []
        for p in sorted(Path(folder).glob("**/*.bin")):
            if any(x in p.parts for x in exclude):
                continue
            layers, pos, tok, feats = read_taps(p)
            self.parts.append((p, pos, tok, feats))
            print("%s: %d records, taps %s" % (p.name, len(pos), layers))

    def __len__(self):
        return sum(len(p[1]) for p in self.parts)

    def sample(self, i, window, block):
        """-> (feats [n, taps*H] float32, ctx_pos [n], anchor token, target tokens [block-1]) or None."""
        off = i
        for part in self.parts:
            n = len(part[1])
            if off >= n:
                off -= n
                continue
            pos, tok, feats = part[1], part[2], part[3]
            if off + block > n:
                return None
            for j in range(1, block):
                if pos[off + j] != pos[off] + j:
                    return None
            lo = off
            while lo > 0 and off - lo < window and pos[lo - 1] == pos[lo] - 1:
                lo -= 1
            if lo == off:
                return None
            ctx = feats[lo:off]
            return ctx, pos[lo:off].astype(np.int64), int(tok[off]), tok[off + 1:off + block].astype(np.int64)
        return None


class Drafter:
    def __init__(self, path: Path, cfg: dict, device, window: int):
        self.cfg = cfg
        # fp32 master weights: bf16 storage would drop every update a small learning rate makes (2^-8 relative). The
        # forward runs under autocast, so the maths is bf16 and the weights keep their precision.
        self.w = {k: v.to(device).float().requires_grad_(True) for k, v in load_file(path).items()}
        self.H = cfg["hidden_size"]
        self.L = cfg["num_hidden_layers"]
        self.NH = cfg["num_attention_heads"]
        self.NKV = cfg["num_key_value_heads"]
        self.HD = cfg["head_dim"]
        self.win = cfg["sliding_window"]
        self.eps = cfg["rms_norm_eps"]
        dc = cfg["dflash_config"]
        self.gs = dc["conv_group_size"]
        self.ks = dc["conv_kernel_size"]
        self.mask_id = dc["mask_token_id"]
        self.top_k = dc["selector_top_k"]
        self.block = dc["block_size"]
        self.device = device
        self.inv_freq = 1.0 / (cfg["rope_parameters"]["rope_theta"] ** (torch.arange(0, self.HD, 2, dtype=torch.float32, device=device) / self.HD))
        self.window = window

    # ---- helpers
    def cos_sin(self, pos):
        fr = pos.float()[..., None] * self.inv_freq
        emb = torch.cat([fr, fr], dim=-1)
        return emb.cos().to(torch.bfloat16), emb.sin().to(torch.bfloat16)

    def conv(self, x, dyn, base):
        b, n, H = x.shape
        groups = H // self.gs
        blocks = x.view(b, n, groups, self.gs)
        out = torch.zeros_like(blocks)
        for o in range(base.shape[0]):
            vals = blocks if o == 0 else F.pad(blocks[:, : n - o], (0, 0, 0, 0, o, 0))
            out = out + base[o].view(1, 1, groups, self.gs) * vals
            out = out + dyn[:, :, o].unsqueeze(-1) * vals
        return out.view(b, n, H)

    def prepare(self, x, p):
        w = self.w
        groups = self.H // self.gs
        dyn = (x @ w[p + "kernel_projection.weight"].T).view(x.shape[0], x.shape[1], 2, self.ks, groups)
        return self.conv(x, dyn[:, :, 0], w[p + "base_kernel"][0]), dyn[:, :, 1]

    def finish(self, x, dyn, p):
        return self.conv(x, dyn, self.w[p + "base_kernel"][1])

    def forward(self, *a, **kw):
        with torch.autocast("cuda", dtype=torch.bfloat16, enabled=self.device.type == "cuda"):
            return self._forward(*a, **kw)

    def _forward(self, feats, ctx_pos, ctx_mask, anchor, targets, embed, head):
        """feats [B, W, taps*H], ctx_pos [B, W] (absolute, -1 for padding), ctx_mask [B, W] bool,
        anchor [B] ids, targets [B, block-1] ids. -> (logits [B, block-1, V], selector scores [B, block-1, top_k], cand)."""
        w = self.w
        B, W, _ = feats.shape
        H, NH, NKV, HD = self.H, self.NH, self.NKV, self.HD
        feats = feats.to(self.device, torch.bfloat16)
        ctx_pos = ctx_pos.to(self.device)
        ctx_mask = ctx_mask.to(self.device)
        anchor = anchor.to(self.device)
        h = rms(feats @ w["fc.weight"].T, w["hidden_norm.weight"], self.eps)      # [B, W, H]
        cos, sin = self.cos_sin(ctx_pos.clamp(min=0))
        Kc, Vc = [], []
        for l in range(self.L):
            p = "layers.%d.self_attn." % l
            k = rms((h @ w[p + "k_proj.weight"].T).view(B, W, NKV, HD), w[p + "k_norm.weight"], self.eps)
            v = (h @ w[p + "v_proj.weight"].T).view(B, W, NKV, HD)
            k = rope(k, cos[:, :, None, :], sin[:, :, None, :])
            Kc.append(k.permute(0, 2, 1, 3))                                       # [B, NKV, W, HD]
            Vc.append(v.permute(0, 2, 1, 3))
        # the block: the anchor's embedding, then masks
        ids = torch.cat([anchor[:, None], torch.full((B, self.block - 1), self.mask_id, dtype=torch.long, device=self.device)], dim=1)
        xb = torch.from_numpy(np.asarray(embed[ids.cpu().numpy()]).astype(np.float32)).to(self.device, torch.bfloat16)   # [B, block, H]
        blk_pos = ctx_pos[:, -1:].clamp(min=0) + torch.arange(1, self.block + 1, device=self.device)[None, :]
        bcos, bsin = self.cos_sin(blk_pos)
        key_pos = torch.cat([ctx_pos.clamp(min=0), blk_pos], dim=1)                # [B, W+block]
        key_ok = torch.cat([ctx_mask, torch.ones(B, self.block, dtype=torch.bool, device=self.device)], dim=1)
        vis = (blk_pos[:, :, None] - key_pos[:, None, :]).abs() < self.win
        vis = vis & key_ok[:, None, :]
        for l in range(self.L):
            p = "layers.%d." % l
            r = xb
            x = rms(xb, w[p + "input_layernorm.weight"], self.eps)
            x, kdyn = self.prepare(x, p + "attention_conv.")
            q = rms((x @ w[p + "self_attn.q_proj.weight"].T).view(B, self.block, NH, HD), w[p + "self_attn.q_norm.weight"], self.eps)
            kn = rms((x @ w[p + "self_attn.k_proj.weight"].T).view(B, self.block, NKV, HD), w[p + "self_attn.k_norm.weight"], self.eps)
            vn = (x @ w[p + "self_attn.v_proj.weight"].T).view(B, self.block, NKV, HD)
            q = rope(q, bcos[:, :, None, :], bsin[:, :, None, :]).permute(0, 2, 1, 3)                     # [B, NH, block, HD]
            kn = rope(kn, bcos[:, :, None, :], bsin[:, :, None, :]).permute(0, 2, 1, 3)
            vn = vn.permute(0, 2, 1, 3)
            K = torch.cat([Kc[l], kn], dim=2)
            V = torch.cat([Vc[l], vn], dim=2)
            rep = NH // NKV
            Kx = K.repeat_interleave(rep, dim=1)
            Vx = V.repeat_interleave(rep, dim=1)
            sc = torch.einsum("bhqd,bhkd->bhqk", q, Kx) * (HD ** -0.5)
            sc = sc.masked_fill(~vis[:, None], float("-inf"))
            att = torch.softmax(sc, dim=-1)
            o = torch.einsum("bhqk,bhkd->bqhd", att, Vx).reshape(B, self.block, NH * HD)
            o = o @ w[p + "self_attn.o_proj.weight"].T
            o = self.finish(o, kdyn, p + "attention_conv.")
            xb = r + o
            r = xb
            x = rms(xb, w[p + "post_attention_layernorm.weight"], self.eps)
            x, mdyn = self.prepare(x, p + "mlp_conv.")
            m = (F.silu(x @ w[p + "mlp.gate_proj.weight"].T) * (x @ w[p + "mlp.up_proj.weight"].T)) @ w[p + "mlp.down_proj.weight"].T
            m = self.finish(m, mdyn, p + "mlp_conv.")
            xb = r + m
        out = rms(xb, w["norm.weight"], self.eps)[:, 1:]                            # [B, block-1, H]
        logits = (out @ head.T).float()                                             # [B, block-1, V]
        unary, cand = torch.topk(logits, self.top_k, dim=-1, sorted=False)
        hp = out @ w["candidate_selector.hidden_projection.weight"].T               # [B, block-1, rank]
        return logits, unary, cand, hp, out

    def selector_scores(self, unary, cand, hp, pred):
        w = self.w
        A = w["candidate_selector.predecessor_codebook"]
        Bk = w["candidate_selector.successor_codebook"]
        return unary + torch.einsum("bqck,bqk->bqc", Bk[cand].float(), A[pred].float() * hp)


def batch_of(data, indices, window, block, device, taps_h):
    """The padded tensors of one step: feats, positions, mask, anchor tokens, target tokens."""
    got = []
    for i in indices:
        s = data.sample(i, window, block)
        if s is not None:
            got.append(s)
    if not got:
        return None
    W = max(len(b[0]) for b in got)
    feats = torch.zeros(len(got), W, taps_h, dtype=torch.float32)
    cpos = torch.full((len(got), W), -1, dtype=torch.long)
    cmask = torch.zeros(len(got), W, dtype=torch.bool)
    anchor = torch.empty(len(got), dtype=torch.long)
    tgt = torch.empty(len(got), block - 1, dtype=torch.long)
    for k, (ctx, cpos_k, anc, tg) in enumerate(got):
        n = len(ctx)
        feats[k, W - n:] = torch.from_numpy(np.array(ctx, copy=True))
        cpos[k, W - n:] = torch.from_numpy(cpos_k)
        cmask[k, W - n:] = True
        anchor[k] = anc
        tgt[k] = torch.from_numpy(tg)
    return feats, cpos, cmask, anchor.to(device), tgt.to(device)


def evaluate(model, data, args, head_np, head, device, taps_h, samples=32, batch=4):
    """Top-1 and top-16 of the drafter's own logits, and the rate at which its selector's pick is the true token."""
    block = model.block
    model_was = [p.requires_grad for p in model.w.values()]
    for p in model.w.values():
        p.requires_grad_(False)
    top1 = top16 = picked = total = 0
    with torch.no_grad():
        for start in range(0, samples, batch):
            idx = list(range(start, min(start + batch, samples)))
            got = batch_of(data, idx, args.window, block, device, taps_h)
            if got is None:
                continue
            feats, cpos, cmask, anchor, tgt = got
            logits, unary, cand, hp, out = model.forward(feats, cpos, cmask, anchor, tgt, head_np, head)
            pred = torch.cat([anchor[:, None], tgt[:, :-1]], dim=1)
            sc = model.selector_scores(unary, cand, hp, pred)
            pick = cand.gather(-1, sc.argmax(-1)[..., None]).squeeze(-1)
            top1 += int((logits.argmax(-1) == tgt).sum())
            top16 += int((cand == tgt[..., None]).any(-1).sum())
            picked += int((pick == tgt).sum())
            total += tgt.numel()
    for p, was in zip(model.w.values(), model_was):
        p.requires_grad_(was)
    if not total:
        return None
    return top1 / total, top16 / total, picked / total


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--taps", type=Path, required=True)
    ap.add_argument("--stock", type=Path, required=True)
    ap.add_argument("--config", type=Path, required=True)
    ap.add_argument("--embed", type=Path, required=True, help="[H, V] float16, the target's token_embd")
    ap.add_argument("--head", type=Path, required=True, help="[H, V] float16, the target's output.weight")
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--steps", type=int, default=500)
    ap.add_argument("--window", type=int, default=256)
    ap.add_argument("--batch", type=int, default=4)
    ap.add_argument("--lr", type=float, default=1e-5)
    ap.add_argument("--save-every", type=int, default=100)
    ap.add_argument("--resume", type=Path, default=None)
    ap.add_argument("--seed", type=int, default=1234)
    ap.add_argument("--eval-samples", type=int, default=0, help="report top-1, top-16 and the selector's pick on this many rows before training, and again at the end")
    ap.add_argument("--eval-taps", type=Path, default=None, help="a held-out tap folder for the report (default: the training taps)")
    ap.add_argument("--eval-only", action="store_true", help="report and stop, no training")
    ap.add_argument("--exclude", action="append", default=[], help="a folder name to keep out of the training taps (a held-out chunk)")
    args = ap.parse_args()

    torch.manual_seed(args.seed)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    cfg = json.loads(args.config.read_text(encoding="utf-8"))
    data = Taps(args.taps, exclude=args.exclude)
    if len(data) < cfg["dflash_config"]["block_size"] + args.window:
        raise SystemExit("the tap corpus is too small: %d records" % len(data))
    start = args.resume or args.stock
    model = Drafter(start, cfg, device, args.window)
    print("loaded %s: %d tensors on %s" % (start.name, len(model.w), device))
    head = torch.from_numpy(np.asarray(np.memmap(args.head, dtype=np.float16, mode="r"))).reshape(cfg["vocab_size"], cfg["hidden_size"]).to(device, torch.bfloat16)
    head_np = np.memmap(args.embed, dtype=np.float16, mode="r").reshape(cfg["vocab_size"], cfg["hidden_size"])
    print("target embed %s, head %s" % (tuple(head_np.shape), tuple(head.shape)))

    params = list(model.w.values())
    opt = torch.optim.AdamW(params, lr=args.lr, betas=(0.9, 0.95), weight_decay=0.0, eps=1e-8)
    block = cfg["dflash_config"]["block_size"]
    taps_h = len(data.parts[0][3][0]) if len(data.parts) else cfg["hidden_size"] * 5
    held = Taps(args.eval_taps) if args.eval_taps else data
    if args.eval_samples:
        e = evaluate(model, held, args, head_np, head, device, taps_h, samples=args.eval_samples)
        if e:
            print("before: top1 %.3f  top16 %.3f  selector pick %.3f" % e)
        if args.eval_only:
            return
    rng = np.random.default_rng(args.seed)
    order = rng.permutation(len(data))
    step = 0
    pos_in_epoch = 0
    running = None
    while step < args.steps:
        batch, labels = [], []
        tries = 0
        while len(batch) < args.batch and tries < 200:
            i = int(order[pos_in_epoch % len(order)])
            pos_in_epoch += 1
            tries += 1
            got = data.sample(i, args.window, block)
            if got is None:
                continue
            batch.append(got)
        if not batch:
            order = rng.permutation(len(data))
            pos_in_epoch = 0
            continue
        W = max(len(b[0]) for b in batch)
        feats = torch.zeros(len(batch), W, taps_h, dtype=torch.float32)
        cpos = torch.full((len(batch), W), -1, dtype=torch.long)
        cmask = torch.zeros(len(batch), W, dtype=torch.bool)
        anchor = torch.empty(len(batch), dtype=torch.long)
        tgt = torch.empty(len(batch), block - 1, dtype=torch.long)
        for k, (ctx, cpos_k, anc, tg) in enumerate(batch):
            n = len(ctx)
            feats[k, W - n:] = torch.from_numpy(np.array(ctx, copy=True))
            cpos[k, W - n:] = torch.from_numpy(cpos_k)
            cmask[k, W - n:] = True
            anchor[k] = anc
            tgt[k] = torch.from_numpy(tg)
        anchor = anchor.to(device)
        tgt = tgt.to(device)
        logits, unary, cand, hp, out = model.forward(feats, cpos, cmask, anchor, tgt, head_np, head)
        tok_loss = F.cross_entropy(logits.reshape(-1, logits.shape[-1]), tgt.reshape(-1))
        pred = torch.cat([anchor[:, None], tgt[:, :-1]], dim=1)
        sc = model.selector_scores(unary, cand, hp, pred)
        hit = (cand == tgt[..., None]).any(-1)
        sel_loss = F.cross_entropy(sc[hit], cand[hit].eq(tgt[..., None][hit]).float().argmax(-1)) if hit.any() else torch.zeros((), device=device)
        loss = tok_loss + sel_loss
        opt.zero_grad(set_to_none=True)
        loss.backward()
        torch.nn.utils.clip_grad_norm_(params, 1.0)
        opt.step()
        step += 1
        running = float(loss) if running is None else 0.98 * running + 0.02 * float(loss)
        if step % 10 == 0 or step == 1:
            print("step %d/%d  loss %.4f  tok %.4f  sel %.4f  hit %.3f" % (step, args.steps, running, float(tok_loss), float(sel_loss), float(hit.float().mean())))
        if step % args.save_every == 0 or step == args.steps:
            args.out.parent.mkdir(parents=True, exist_ok=True)
            save_file({k: v.detach().to(torch.bfloat16).cpu() for k, v in model.w.items()}, str(args.out))
            print("saved %s" % args.out)
            if args.eval_samples:
                e = evaluate(model, held, args, head_np, head, device, taps_h, samples=args.eval_samples)
                if e:
                    print("after:  top1 %.3f  top16 %.3f  selector pick %.3f" % e)


if __name__ == "__main__":
    main()
