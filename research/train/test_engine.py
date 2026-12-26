"""P3.4 engine check: build the Nostra1 CUDA engine, compare it with research/train/model.py on long prompts and
edge cases (greedy and seeded temperature sampling), and build the default flash_next target.

Steps:
  1. Configure (when the folder has no CMakeCache) and build build-nostra1/nostroma (CUDA, -DNOSTROMA_GEOMETRY=nostra1_tiny).
  2. Load research/train/runs/tiny-cpu/checkpoint.pt with model.py, round its matrices to F16 as convert.py writes them,
     and compare the engine's output with the reference on:
       - short prompts, a one-token prompt, the 8 special token ids, vocabulary edge ids,
       - long prompts of 64, 512 and 1024 tokens,
       - seeded sampling (temperature 0.8 / 1.0 / 0.5 / 0.05) with the same std::mt19937 stream and sampler as
         include/nostroma/nostra1/sampling.hpp,
       - edge cases answered by the engine alone (context length 4096, prompt too long, token id out of range,
         malformed arguments, bad temperature or seed, --gen 0, generation reaching the context limit).
  3. Build the default flash_next `nostroma` target (build-nostroma, CUDA) and check that it prints its geometry.

Writes research/train/runs/tiny-cpu/engine-test.json. Exit code 0 only when every case passes.
Run: python research/train/test_engine.py
"""
from __future__ import annotations

import json
import math
import os
import pathlib
import shutil
import subprocess
import sys
import tempfile

import torch

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(HERE))
from model import load_checkpoint  # noqa: E402

RUN_DIR = ROOT / "research/train/runs/tiny-cpu"
CKPT = RUN_DIR / "checkpoint.pt"
GGUF = RUN_DIR / "nostra1-tiny-f16.gguf"
REPORT = RUN_DIR / "engine-test.json"
NOSTRA1_BUILD = ROOT / "build-nostra1"
FLASH_BUILD = ROOT / "build-nostroma"
CUDA_ARCH = "120"
CTX = 4096
VOCAB = 32768


# ---- the std::mt19937 stream and sampler of include/nostroma/nostra1/sampling.hpp, in Python

class MT19937:
    def __init__(self, seed: int):
        self.mt = [0] * 624
        self.mt[0] = seed & 0xFFFFFFFF
        for i in range(1, 624):
            self.mt[i] = (1812433253 * (self.mt[i - 1] ^ (self.mt[i - 1] >> 30)) + i) & 0xFFFFFFFF
        self.index = 624

    def _twist(self) -> None:
        mt = self.mt
        for i in range(624):
            y = (mt[i] & 0x80000000) | (mt[(i + 1) % 624] & 0x7FFFFFFF)
            mt[i] = mt[(i + 397) % 624] ^ (y >> 1) ^ (0x9908B0DF if (y & 1) else 0)
        self.index = 0

    def next32(self) -> int:
        if self.index >= 624:
            self._twist()
        y = self.mt[self.index]
        self.index += 1
        y ^= y >> 11
        y ^= (y << 7) & 0x9D2C5680
        y ^= (y << 15) & 0xEFC60000
        y ^= y >> 18
        return y & 0xFFFFFFFF


def sample_token(logits: list[float], temperature: float, rng: MT19937) -> int:
    if temperature <= 0.0:
        best, bv = 0, logits[0]
        for i in range(1, len(logits)):
            if logits[i] > bv:
                bv, best = logits[i], i
        return best
    mx = max(logits)
    weights = [math.exp((v - mx) / temperature) for v in logits]
    total = sum(weights)
    u = rng.next32() / 4294967296.0
    target = u * total
    acc = 0.0
    for i, w in enumerate(weights):
        acc += w
        if acc > target:
            return i
    return len(logits) - 1


def random_ids(seed: int, n: int) -> list[int]:
    rng = MT19937(seed)
    return [rng.next32() % VOCAB for _ in range(n)]


# ---- builds (cmake + ninja, through vcvars64 on Windows)

def find_cmake() -> str:
    for cand in (shutil.which("cmake"), ROOT / ".venv/Lib/site-packages/cmake/data/bin/cmake.exe",
                 ROOT / ".venv/bin/cmake"):
        if cand and pathlib.Path(cand).exists():
            return str(cand)
    raise RuntimeError("cmake not found")


def find_ninja() -> str:
    for cand in (shutil.which("ninja"), ROOT / ".venv/Scripts/ninja.exe", ROOT / ".venv/bin/ninja"):
        if cand and pathlib.Path(cand).exists():
            return str(cand)
    raise RuntimeError("ninja not found")


def find_nvcc() -> str:
    cands: list[pathlib.Path] = []
    for base in (os.environ.get("CUDA_PATH"), r"C:/Program Files/NVIDIA GPU Computing Toolkit/CUDA"):
        if base:
            root = pathlib.Path(base)
            cands += [root / "bin/nvcc.exe", root / "bin/nvcc"]
            cands += sorted(root.glob("v*/bin/nvcc.exe"))
    cands.append(pathlib.Path(shutil.which("nvcc") or ""))
    for c in cands:
        if str(c) and c.exists():
            return str(c)
    raise RuntimeError("nvcc not found")


def find_vcvars() -> str | None:
    if os.name != "nt":
        return None
    for base in (r"C:/Program Files (x86)/Microsoft Visual Studio", r"C:/Program Files/Microsoft Visual Studio"):
        hits = sorted(pathlib.Path(base).glob("*/*/VC/Auxiliary/Build/vcvars64.bat"))
        if hits:
            return str(hits[0])
    raise RuntimeError("vcvars64.bat not found")


def run_build(args: list[str], cwd: pathlib.Path | None = None) -> subprocess.CompletedProcess:
    vcvars = find_vcvars()
    if vcvars is None:
        return subprocess.run(args, cwd=cwd, capture_output=True, text=True)
    # a .cmd in the system temp folder: cmd.exe does the quoting of the cmake command line, not bash
    fd, bat = tempfile.mkstemp(suffix=".cmd", prefix="nostra1_build_")
    try:
        line = subprocess.list2cmdline([str(a) for a in args])
        with os.fdopen(fd, "w", encoding="utf-8", newline="\r\n") as f:
            f.write("@echo off\n")
            f.write(f'call "{vcvars}" >nul\n')
            f.write(line + "\n")
        return subprocess.run(["cmd.exe", "/d", "/c", bat], cwd=cwd, capture_output=True, text=True)
    finally:
        try:
            os.unlink(bat)
        except OSError:
            pass


def ensure_cmade(build_dir: pathlib.Path, geometry: str | None, extra: list[str] | None = None) -> dict:
    """Configure build_dir when it has no CMakeCache.txt; return a small record for the report."""
    cache = build_dir / "CMakeCache.txt"
    if cache.exists():
        text = cache.read_text(encoding="utf-8", errors="replace")
        have = ""
        for line in text.splitlines():
            if line.startswith("NOSTROMA_GEOMETRY:STRING="):
                have = line.split("=", 1)[1].strip()
        want = geometry or "flash_next"
        if have != want:
            raise RuntimeError(f"{build_dir} is configured for geometry {have!r}, the test needs {want!r}")
        return {"configured": False, "build_dir": str(build_dir)}
    args = [find_cmake(), "-S", str(ROOT), "-B", str(build_dir), "-G", "Ninja",
            "-DCMAKE_BUILD_TYPE=Release", "-DCMAKE_C_COMPILER=cl", "-DCMAKE_CXX_COMPILER=cl",
            f"-DCMAKE_CUDA_COMPILER={find_nvcc()}", f"-DCMAKE_CUDA_ARCHITECTURES={CUDA_ARCH}",
            f"-DCMAKE_MAKE_PROGRAM={find_ninja()}"]
    if geometry:
        args.append(f"-DNOSTROMA_GEOMETRY={geometry}")
    args += extra or []
    proc = run_build(args)
    if proc.returncode != 0:
        raise RuntimeError(f"cmake configure of {build_dir} failed:\n{proc.stdout}\n{proc.stderr}")
    return {"configured": True, "build_dir": str(build_dir)}


def build_target(build_dir: pathlib.Path, target: str) -> dict:
    proc = run_build([find_cmake(), "--build", str(build_dir), "--target", target])
    tail = (proc.stdout + proc.stderr).strip().splitlines()[-15:]
    return {"target": target, "exit": proc.returncode, "tail": tail}


# ---- engine calls

def run_engine(exe: pathlib.Path, tokens: list[int] | None, gen: int | None = None, temp: str | None = None,
               seed: str | None = None, tokens_raw: str | None = None, extra: list[str] | None = None) -> subprocess.CompletedProcess:
    cmd = [str(exe), "--native", str(GGUF)]
    if tokens_raw is not None:
        cmd += ["--tokens", tokens_raw]
    elif tokens is not None:
        cmd += ["--tokens", ",".join(str(t) for t in tokens)]
    if gen is not None:
        cmd += ["--gen", str(gen)]
    if temp is not None:
        cmd += ["--temp", temp]
    if seed is not None:
        cmd += ["--seed", seed]
    cmd += extra or []
    return subprocess.run(cmd, capture_output=True, text=True)


def engine_tokens(proc: subprocess.CompletedProcess) -> list[int]:
    return json.loads(proc.stdout)["generated_tokens"]


def ref_generate(model, prompt: list[int], gen: int, temperature: float, seed: int) -> list[int]:
    rng = MT19937(seed)
    ids = list(prompt)
    out: list[int] = []
    with torch.no_grad():
        for _ in range(gen):
            window = torch.tensor([ids[-model.cfg.context_length:]], dtype=torch.long)
            logits = model.forward(window)[0, -1].float().tolist()
            nxt = sample_token(logits, temperature, rng)
            out.append(nxt)
            ids.append(nxt)
    return out


def main() -> int:
    for p in (CKPT, GGUF):
        if not p.exists():
            print(f"missing {p}", file=sys.stderr)
            return 2

    report: dict = {"builds": {}, "cases": []}
    cases: list[dict] = report["cases"]

    def record(name: str, ok: bool, **detail) -> None:
        cases.append({"name": name, "ok": bool(ok), **detail})
        print(f"{'PASS' if ok else 'FAIL'}  {name}")

    # ---- 1. CUDA build of the Nostra1 engine
    try:
        ensure_cmade(NOSTRA1_BUILD, "nostra1_tiny")
        report["builds"]["nostra1"] = build_target(NOSTRA1_BUILD, "nostroma")
    except RuntimeError as ex:
        report["builds"]["nostra1"] = {"error": str(ex)}
        print(f"FAIL  build nostra1: {ex}")
        REPORT.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
        return 1
    exe = NOSTRA1_BUILD / "nostroma.exe" if os.name == "nt" else NOSTRA1_BUILD / "nostroma"
    build_ok = report["builds"]["nostra1"]["exit"] == 0 and exe.exists()
    record("build_nostra1_cuda", build_ok, exit=report["builds"]["nostra1"]["exit"])
    if not build_ok:
        print("\n".join(report["builds"]["nostra1"]["tail"]))
        REPORT.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
        return 1
    geom = subprocess.run([str(exe), "--geometry"], capture_output=True, text=True)
    record("geometry_switch", geom.returncode == 0 and geom.stdout.strip() == "nostra1_tiny",
           stdout=geom.stdout.strip())

    # ---- 2. comparison with the PyTorch oracle
    model, _ = load_checkpoint(CKPT)
    model.eval()
    with torch.no_grad():
        for _, p in model.w.named_parameters():
            if p.dim() >= 2:                              # matrices are F16 in the GGUF; norms are F32
                p.copy_(p.to(torch.float16).to(torch.float32))

    greedy_cases = [
        ("short_prompt", [0, 121, 45, 2, 999], 8),
        ("single_token_prompt", [0], 8),
        ("special_token_ids", [0, 1, 2, 3, 4, 5, 6, 7], 8),
        ("vocab_edge_ids", [VOCAB - 1, VOCAB - 2, VOCAB - 3, 0, VOCAB - 1], 8),
        ("long_64", random_ids(11, 64), 8),
        ("long_512", random_ids(12, 512), 4),
        ("long_1024", random_ids(13, 1024), 2),
    ]
    for name, prompt, gen in greedy_cases:
        ref = ref_generate(model, prompt, gen, 0.0, 0)
        proc = run_engine(exe, prompt, gen, temp="0")
        got = engine_tokens(proc) if proc.returncode == 0 else None
        record(f"greedy_{name}", proc.returncode == 0 and got == ref,
               prompt_len=len(prompt), gen=gen, reference=ref, engine=got,
               exit=proc.returncode, stderr=proc.stderr.strip())

    sampling_cases = [
        ("temp_0.8_seed_0", random_ids(21, 64), 8, "0.8", 0),
        ("temp_1.0_seed_12345", [0, 121, 45, 2, 999], 8, "1.0", 12345),
        ("temp_0.5_seed_max", random_ids(22, 256), 4, "0.5", 4294967295),
        ("temp_0.05_seed_7", random_ids(23, 32), 8, "0.05", 7),
    ]
    for name, prompt, gen, temp_s, seed in sampling_cases:
        ref = ref_generate(model, prompt, gen, float(temp_s), seed)
        proc = run_engine(exe, prompt, gen, temp=temp_s, seed=str(seed))
        got = engine_tokens(proc) if proc.returncode == 0 else None
        record(f"sampled_{name}", proc.returncode == 0 and got == ref,
               prompt_len=len(prompt), gen=gen, temperature=temp_s, seed=seed,
               reference=ref, engine=got, exit=proc.returncode, stderr=proc.stderr.strip())

    # same seed, same tokens; default --temp 0 with a seed stays greedy
    a = run_engine(exe, random_ids(21, 64), 8, temp="0.8", seed="0")
    b = run_engine(exe, random_ids(21, 64), 8, temp="0.8", seed="0")
    record("sampled_same_seed_repeatable", a.returncode == 0 and b.returncode == 0 and
           engine_tokens(a) == engine_tokens(b), first=engine_tokens(a) if a.returncode == 0 else None)
    greedy = ref_generate(model, [0, 121, 45, 2, 999], 8, 0.0, 0)
    seeded_greedy = run_engine(exe, [0, 121, 45, 2, 999], 8, seed="77")
    record("greedy_default_with_seed", seeded_greedy.returncode == 0 and
           engine_tokens(seeded_greedy) == greedy, engine=engine_tokens(seeded_greedy) if seeded_greedy.returncode == 0 else None)

    # ---- 3. edge cases answered by the engine
    # prompt of exactly context_length tokens: one token is generated, then the limit stops the run
    full = random_ids(31, CTX)
    proc = run_engine(exe, full, 2, temp="0")
    got = engine_tokens(proc) if proc.returncode == 0 else None
    record("context_exact_limit", proc.returncode == 0 and got is not None and len(got) == 1 and
           "context_length 4096 reached" in proc.stderr, exit=proc.returncode, engine=got,
           stderr=proc.stderr.strip())

    proc = run_engine(exe, random_ids(32, CTX + 1), 1, temp="0")
    record("prompt_too_long_refused", proc.returncode == 2 and "context_length is 4096" in proc.stderr,
           exit=proc.returncode, stderr=proc.stderr.strip())

    proc = run_engine(exe, [VOCAB], 1, temp="0")
    record("token_out_of_range_refused", proc.returncode == 2 and "outside the vocabulary" in proc.stderr,
           exit=proc.returncode, stderr=proc.stderr.strip())

    proc = run_engine(exe, [-1, 0], 1, temp="0")
    record("negative_token_refused", proc.returncode == 2 and "non-negative ids" in proc.stderr,
           exit=proc.returncode, stderr=proc.stderr.strip())

    proc = run_engine(exe, [0, 121], 0, temp="0")
    record("gen_zero_empty", proc.returncode == 0 and engine_tokens(proc) == [],
           exit=proc.returncode, stdout=proc.stdout.strip())

    proc = run_engine(exe, None, 1, tokens_raw="1,,2")
    record("malformed_tokens_refused", proc.returncode == 2, exit=proc.returncode, stderr=proc.stderr.strip())
    proc = run_engine(exe, None, 1, tokens_raw="")
    record("empty_tokens_refused", proc.returncode == 2, exit=proc.returncode, stderr=proc.stderr.strip())
    proc = run_engine(exe, None, 1)
    record("missing_tokens_refused", proc.returncode == 2, exit=proc.returncode, stderr=proc.stderr.strip())

    for name, temp_s in [("negative", "-0.5"), ("nan", "nan"), ("inf", "inf"), ("empty", "")]:
        proc = run_engine(exe, [0], 1, temp=temp_s)
        record(f"bad_temp_{name}_refused", proc.returncode == 2 and "--temp needs" in proc.stderr,
               exit=proc.returncode, stderr=proc.stderr.strip())
    for name, seed_s in [("negative", "-1"), ("too_big", "4294967296"), ("text", "abc"), ("empty", "")]:
        proc = run_engine(exe, [0], 1, temp="0.8", seed=seed_s)
        record(f"bad_seed_{name}_refused", proc.returncode == 2 and "--seed needs" in proc.stderr,
               exit=proc.returncode, stderr=proc.stderr.strip())

    proc = run_engine(exe, [0], 1, extra=["--bogus"])
    record("unknown_option_refused", proc.returncode == 2 and "unknown option" in proc.stderr,
           exit=proc.returncode, stderr=proc.stderr.strip())
    proc = subprocess.run([str(exe), "--bogus-empty"], capture_output=True, text=True)
    record("unknown_option_before_model_refused", proc.returncode == 2, exit=proc.returncode)

    # ---- 4. the default flash_next build still configures and builds
    try:
        ensure_cmade(FLASH_BUILD, None, ["-DNOSTROMA_ENABLE_CUDA=ON"])
        report["builds"]["flash_next"] = build_target(FLASH_BUILD, "nostroma")
    except RuntimeError as ex:
        report["builds"]["flash_next"] = {"error": str(ex)}
        record("build_flash_next", False, error=str(ex))
    else:
        flash_exe = FLASH_BUILD / "nostroma.exe" if os.name == "nt" else FLASH_BUILD / "nostroma"
        ok = report["builds"]["flash_next"]["exit"] == 0 and flash_exe.exists()
        detail = {"exit": report["builds"]["flash_next"]["exit"]}
        if ok:
            g = subprocess.run([str(flash_exe), "--geometry"], capture_output=True, text=True)
            detail["geometry"] = g.stdout.strip()
            ok = g.returncode == 0 and g.stdout.strip() == "flash_next"
        else:
            detail["tail"] = report["builds"]["flash_next"]["tail"]
        record("build_flash_next", ok, **detail)

    passed = sum(1 for c in cases if c["ok"])
    report["summary"] = {"passed": passed, "total": len(cases)}
    REPORT.parent.mkdir(parents=True, exist_ok=True)
    REPORT.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(f"\n{passed}/{len(cases)} cases passed; report: {REPORT}")
    return 0 if passed == len(cases) else 1


if __name__ == "__main__":
    raise SystemExit(main())
