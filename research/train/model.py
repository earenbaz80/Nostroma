"""Nostra1-Tiny reference model (P3.1): the shape fixed in docs/OWN_MODEL_DESIGN.md.

The tensor names and the math here are the oracle for the engine (P3.5). One PyTorch module:

  x = token_embd[tok]
  for each layer:
    h  = rmsnorm(x, attn_norm)
    q  = h @ attn_q^T (8 heads x 64), k = h @ attn_k^T (2 KV heads x 64), v = h @ attn_v^T (2 KV heads x 64)
    per-head RMSNorm on q and k (attn_q_norm / attn_k_norm over 64), RoPE over 64 with base 10000
    grouped-query causal attention (8 query heads to 2 KV heads, scale 1/sqrt(64))
    x  = x + attn_output(q, k, v)
    h2 = rmsnorm(x, post_attention_norm)
    x  = x + ffn_down(silu(ffn_gate(h2)) * ffn_up(h2))
  logits = rmsnorm(x, output_norm) @ output^T

No biases, no mixture of experts, no MTP block. RoPE pairs are rotate-half (index i with i + n_rot/2),
llama.cpp's default NORM rope.
"""
from __future__ import annotations

import dataclasses
import json
import math
import pathlib

import torch
import torch.nn as nn
import torch.nn.functional as F


@dataclasses.dataclass
class Nostra1Config:
    vocab_size: int = 32768
    n_embd: int = 512
    n_layers: int = 8
    n_head: int = 8
    n_head_kv: int = 2
    head_dim: int = 64
    n_rot: int = 64
    n_ff: int = 1408
    rms_eps: float = 1e-6
    rope_freq_base: float = 10000.0
    context_length: int = 4096

    def to_json(self) -> str:
        return json.dumps(dataclasses.asdict(self), indent=2) + "\n"

    @classmethod
    def from_json(cls, text: str) -> "Nostra1Config":
        return cls(**json.loads(text))


class RMSNorm(nn.Module):
    def __init__(self, dim: int, eps: float):
        super().__init__()
        self.weight = nn.Parameter(torch.ones(dim))
        self.eps = eps

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return self.weight * (x * torch.rsqrt(x.pow(2).mean(-1, keepdim=True) + self.eps))


def rope_tables(n_rot: int, base: float, max_pos: int, device, dtype) -> tuple[torch.Tensor, torch.Tensor]:
    inv_freq = 1.0 / (base ** (torch.arange(0, n_rot // 2, device=device, dtype=torch.float32) * 2.0 / n_rot))
    pos = torch.arange(max_pos, device=device, dtype=torch.float32)
    freqs = torch.outer(pos, inv_freq)
    return freqs.cos().to(dtype), freqs.sin().to(dtype)


def apply_rope(x: torch.Tensor, cos: torch.Tensor, sin: torch.Tensor, n_rot: int) -> torch.Tensor:
    """x: [b, t, n_head, head_dim]; only the first n_rot dims rotate, rotate-half pairs (i, i + n_rot/2).

    cos and sin arrive as [t, n_rot/2] and are broadcast over batch and heads."""
    if cos.dim() == 2:
        cos = cos.unsqueeze(0).unsqueeze(2)
        sin = sin.unsqueeze(0).unsqueeze(2)
    if n_rot < x.shape[-1]:
        rot, rest = x[..., :n_rot], x[..., n_rot:]
    else:
        rot, rest = x, None
    half = n_rot // 2
    x1, x2 = rot[..., :half], rot[..., half:]
    out = torch.cat([x1 * cos - x2 * sin, x1 * sin + x2 * cos], dim=-1)
    return out if rest is None else torch.cat([out, rest], dim=-1)


class Weights(nn.Module):
    """The parameters, named with the exact GGUF tensor names of the design note."""

    def __init__(self, cfg: Nostra1Config):
        super().__init__()
        self.cfg = cfg
        self.token_embd = nn.Parameter(torch.empty(cfg.vocab_size, cfg.n_embd))
        self.output_norm = RMSNorm(cfg.n_embd, cfg.rms_eps)
        self.output = nn.Parameter(torch.empty(cfg.vocab_size, cfg.n_embd))
        self.attn_norm = nn.ParameterList([nn.Parameter(torch.ones(cfg.n_embd)) for _ in range(cfg.n_layers)])
        self.post_attention_norm = nn.ParameterList([nn.Parameter(torch.ones(cfg.n_embd)) for _ in range(cfg.n_layers)])
        self.attn_q = nn.ParameterList([nn.Parameter(torch.empty(cfg.n_head * cfg.head_dim, cfg.n_embd)) for _ in range(cfg.n_layers)])
        self.attn_k = nn.ParameterList([nn.Parameter(torch.empty(cfg.n_head_kv * cfg.head_dim, cfg.n_embd)) for _ in range(cfg.n_layers)])
        self.attn_v = nn.ParameterList([nn.Parameter(torch.empty(cfg.n_head_kv * cfg.head_dim, cfg.n_embd)) for _ in range(cfg.n_layers)])
        self.attn_output = nn.ParameterList([nn.Parameter(torch.empty(cfg.n_embd, cfg.n_head * cfg.head_dim)) for _ in range(cfg.n_layers)])
        self.attn_q_norm = nn.ParameterList([nn.Parameter(torch.ones(cfg.head_dim)) for _ in range(cfg.n_layers)])
        self.attn_k_norm = nn.ParameterList([nn.Parameter(torch.ones(cfg.head_dim)) for _ in range(cfg.n_layers)])
        self.ffn_gate = nn.ParameterList([nn.Parameter(torch.empty(cfg.n_ff, cfg.n_embd)) for _ in range(cfg.n_layers)])
        self.ffn_up = nn.ParameterList([nn.Parameter(torch.empty(cfg.n_ff, cfg.n_embd)) for _ in range(cfg.n_layers)])
        self.ffn_down = nn.ParameterList([nn.Parameter(torch.empty(cfg.n_embd, cfg.n_ff)) for _ in range(cfg.n_layers)])
        self.reset()

    def reset(self):
        std = 0.02
        for name, p in self.named_parameters():
            if name.endswith("norm.weight") or "_norm." in name:
                nn.init.ones_(p)
            else:
                nn.init.normal_(p, mean=0.0, std=std)

    def gguf_named(self) -> list[tuple[str, torch.Tensor]]:
        """(GGUF tensor name, tensor) in the names of the design note."""
        out: list[tuple[str, torch.Tensor]] = [
            ("token_embd.weight", self.token_embd),
            ("output_norm.weight", self.output_norm.weight),
            ("output.weight", self.output),
        ]
        for i in range(self.cfg.n_layers):
            out += [
                (f"blk.{i}.attn_norm.weight", self.attn_norm[i]),
                (f"blk.{i}.post_attention_norm.weight", self.post_attention_norm[i]),
                (f"blk.{i}.attn_q.weight", self.attn_q[i]),
                (f"blk.{i}.attn_k.weight", self.attn_k[i]),
                (f"blk.{i}.attn_v.weight", self.attn_v[i]),
                (f"blk.{i}.attn_output.weight", self.attn_output[i]),
                (f"blk.{i}.attn_q_norm.weight", self.attn_q_norm[i]),
                (f"blk.{i}.attn_k_norm.weight", self.attn_k_norm[i]),
                (f"blk.{i}.ffn_gate.weight", self.ffn_gate[i]),
                (f"blk.{i}.ffn_up.weight", self.ffn_up[i]),
                (f"blk.{i}.ffn_down.weight", self.ffn_down[i]),
            ]
        return out

    def parameter_count(self) -> int:
        return sum(p.numel() for p in self.parameters())


class Nostra1Tiny(nn.Module):
    def __init__(self, cfg: Nostra1Config):
        super().__init__()
        self.cfg = cfg
        self.w = Weights(cfg)

    def forward(self, input_ids: torch.Tensor) -> torch.Tensor:
        cfg = self.cfg
        b, t = input_ids.shape
        if t > cfg.context_length:
            raise ValueError(f"sequence of {t} tokens is longer than context_length {cfg.context_length}")
        cos, sin = rope_tables(cfg.n_rot, cfg.rope_freq_base, cfg.context_length, input_ids.device, torch.float32)
        x = self.w.token_embd[input_ids]
        for i in range(cfg.n_layers):
            # attention block
            h = self.w.attn_norm[i] * (x * torch.rsqrt(x.pow(2).mean(-1, keepdim=True) + cfg.rms_eps))
            q = (h @ self.w.attn_q[i].T).view(b, t, cfg.n_head, cfg.head_dim)
            k = (h @ self.w.attn_k[i].T).view(b, t, cfg.n_head_kv, cfg.head_dim)
            v = (h @ self.w.attn_v[i].T).view(b, t, cfg.n_head_kv, cfg.head_dim)
            # per-head RMSNorm (weights attn_q_norm / attn_k_norm)
            q = self.w.attn_q_norm[i] * (q * torch.rsqrt(q.pow(2).mean(-1, keepdim=True) + cfg.rms_eps))
            k = self.w.attn_k_norm[i] * (k * torch.rsqrt(k.pow(2).mean(-1, keepdim=True) + cfg.rms_eps))
            # RoPE runs in float32 and is cast back to x's dtype
            dt = q.dtype
            q = apply_rope(q.float(), cos[:t], sin[:t], cfg.n_rot).to(dt)
            k = apply_rope(k.float(), cos[:t], sin[:t], cfg.n_rot).to(dt)
            rep = cfg.n_head // cfg.n_head_kv
            kh = k.repeat_interleave(rep, dim=2).transpose(1, 2)
            vh = v.repeat_interleave(rep, dim=2).transpose(1, 2)
            qh = q.transpose(1, 2)
            scores = (qh @ kh.transpose(-1, -2)) / math.sqrt(cfg.head_dim)
            mask = torch.triu(torch.full((t, t), float("-inf"), device=x.device, dtype=scores.dtype), diagonal=1)
            probs = torch.softmax(scores + mask, dim=-1)
            o = (probs @ vh).transpose(1, 2).reshape(b, t, cfg.n_head * cfg.head_dim)
            x = x + o.to(dt) @ self.w.attn_output[i].T
            # MLP block
            h2 = self.w.post_attention_norm[i] * (x * torch.rsqrt(x.pow(2).mean(-1, keepdim=True) + cfg.rms_eps))
            mlp = F.silu(h2 @ self.w.ffn_gate[i].T) * (h2 @ self.w.ffn_up[i].T)
            x = x + mlp @ self.w.ffn_down[i].T
        x = self.w.output_norm.weight * (x * torch.rsqrt(x.pow(2).mean(-1, keepdim=True) + cfg.rms_eps))
        return x @ self.w.output.T

    def loss(self, input_ids: torch.Tensor, targets: torch.Tensor) -> torch.Tensor:
        logits = self.forward(input_ids)
        return F.cross_entropy(logits.reshape(-1, logits.shape[-1]).float(), targets.reshape(-1))

    @torch.no_grad()
    def generate(self, prompt_ids: list[int], max_new_tokens: int, temperature: float = 0.0) -> list[int]:
        self.eval()
        device = next(self.parameters()).device
        ids = list(prompt_ids)
        for _ in range(max_new_tokens):
            window = torch.tensor([ids[-self.cfg.context_length:]], dtype=torch.long, device=device)
            logits = self.forward(window)[0, -1].float()
            if temperature <= 0:
                nxt = int(torch.argmax(logits))
            else:
                probs = torch.softmax(logits / temperature, dim=-1)
                nxt = int(torch.multinomial(probs, 1))
            ids.append(nxt)
        return ids


def save_checkpoint(path: pathlib.Path, model: Nostra1Tiny, optimizer, step: int, tokens_seen: int, extra: dict | None = None):
    path.parent.mkdir(parents=True, exist_ok=True)
    torch.save({"config": dataclasses.asdict(model.cfg), "state_dict": model.state_dict(),
                "optimizer": optimizer.state_dict() if optimizer is not None else None,
                "step": step, "tokens_seen": tokens_seen, "extra": extra or {}}, path)


def load_checkpoint(path: pathlib.Path, device: str = "cpu") -> tuple[Nostra1Tiny, dict]:
    blob = torch.load(path, map_location=device, weights_only=False)
    cfg = Nostra1Config(**blob["config"])
    model = Nostra1Tiny(cfg).to(device)
    model.load_state_dict(blob["state_dict"])
    return model, blob
