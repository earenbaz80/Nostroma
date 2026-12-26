"""P3.5 preview: compare the Nostra1 engine (build-nostra1/nostroma, CUDA) with the PyTorch oracle.

The reference is research/train/model.py with the matrices rounded to F16 (the types convert.py writes).
Prompt ids are fixed; both sides generate greedily (--temp 0). Exit code 0 only when every generated id matches.
"""
from __future__ import annotations

import json
import pathlib
import subprocess
import sys

import torch

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(HERE))
from model import load_checkpoint  # noqa: E402

PROMPT = [0, 121, 45, 2, 999]
GEN = 8


def main() -> int:
    ckpt = ROOT / "research/train/runs/tiny-cpu/checkpoint.pt"
    gguf = ROOT / "research/train/runs/tiny-cpu/nostra1-tiny-f16.gguf"
    exe = ROOT / "build-nostra1/nostroma.exe"
    model, _ = load_checkpoint(ckpt)
    model.eval()
    with torch.no_grad():
        for name, p in model.w.named_parameters():
            if p.dim() >= 2:                              # matrices are F16 in the GGUF; norms are F32
                p.copy_(p.to(torch.float16).to(torch.float32))
    ids = model.generate(PROMPT, GEN, temperature=0.0)
    ref = ids[len(PROMPT):]
    out = subprocess.run(
        [str(exe), "--native", str(gguf), "--tokens", ",".join(map(str, PROMPT)), "--gen", str(GEN), "--temp", "0"],
        capture_output=True, text=True)
    report = {"prompt": PROMPT, "gen": GEN, "engine_exit": out.returncode, "engine_stdout": out.stdout.strip(),
              "engine_stderr": out.stderr.strip(), "reference_tokens": ref}
    match = False
    if out.returncode == 0:
        gen = json.loads(out.stdout)["generated_tokens"]
        report["engine_tokens"] = gen
        match = gen == ref
    report["match"] = match
    (ROOT / "research/train/runs/tiny-cpu/engine-verify.json").write_text(json.dumps(report, indent=2) + "\n",
                                                                            encoding="utf-8")
    print(json.dumps(report))
    return 0 if match else 1


if __name__ == "__main__":
    raise SystemExit(main())
