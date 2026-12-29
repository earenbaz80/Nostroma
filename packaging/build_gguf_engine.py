#!/usr/bin/env python3
"""Build the optional generic GGUF engine package (``nostroma-gguf``) from its pinned llama.cpp commit.

The generic engine ships ``llama-server`` and the libraries it loads in the same signed component format as the other
engines. It is built from its own checkout of upstream llama.cpp at the exact commit in ``gguf_llama_pin.json``. This
script never reads or edits ``third_party/nostroma-llama``, never downloads in the server start path, and never
publishes or signs anything by itself; use ``feed_tool.py sign-package`` with the release key.

    python packaging/build_gguf_engine.py --plan                    # print pin and licence
    python packaging/build_gguf_engine.py --backend cpu --version 0.1.0 --out RELEASE/gguf \\
        [--target windows-x86_64] [--work build/gguf] [--source-dir <llama.cpp checkout at the pin>]
        [--arch sm_86] [--min-driver nvidia=580.65] [--build-id <id>] [--notes TEXT]

The build runs ``cmake --build ... --target llama-server`` and hands the result to ``package_engine.build(...,
generic=True)``. The manifest records the licence and source pin.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PACKAGING = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(PACKAGING))

import package_engine  # noqa: E402
from nostroma_control import gguf_engine  # noqa: E402

PIN_FILE = PACKAGING / "gguf_llama_pin.json"
#: A CPU package must run on other x86-64 PCs, not only on the build host. Without this, llama.cpp
#: detects the build PC's CPU (AVX-512 here) and compiles every kernel for it. GGML_NATIVE=OFF
#: keeps the portable x86-64 baseline and no AVX-512 flags are enabled.
PORTABLE_CPU_OPTIONS = (
    "-DGGML_NATIVE=OFF",
    "-DGGML_AVX512=OFF",
    "-DGGML_AVX512_VBMI=OFF",
    "-DGGML_AVX512_VNNI=OFF",
    "-DGGML_AVX512_BF16=OFF",
    "-DGGML_AVX_VNNI=OFF",
)
#: MSVC's auto-vectorizer can still emit AVX-512VL instructions (for example EVEX vpmullq)
#: under /arch:AVX2, with a runtime ISA check. Disable auto-vectorization for the portable CPU
#: build so no AVX-512 instructions are emitted at all; llama.cpp's CPU kernels use explicit
#: SIMD intrinsics, which are not affected.
PORTABLE_CPU_MSVC_OPTIONS = ("/d2Qvec-",)


def load_pin(path: Path = PIN_FILE) -> dict:
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    if not isinstance(data, dict) or not all(isinstance(data.get(k), str) and data[k].strip()
                                             for k in ("repo", "commit", "licence")):
        raise SystemExit(f"{path}: the llama.cpp pin needs repo, commit and licence")
    commit = data["commit"].strip()
    if len(commit) != 40 or any(c not in "0123456789abcdef" for c in commit):
        raise SystemExit(f"{path}: the llama.cpp pin is not a full lowercase commit SHA")
    return data


def _run(command: list[str], *, cwd: Path | None = None, env: dict | None = None) -> None:
    done = subprocess.run(command, cwd=str(cwd) if cwd else None, env=env)
    if done.returncode != 0:
        raise SystemExit(f"command failed ({done.returncode}): {' '.join(command)}")


def _prepare_env(target: str, backend: str, cuda_version: str | None) -> tuple[dict | None, Path | None, list[Path]]:
    """Windows builds need the x64 MSVC environment, CMake/Ninja and, for CUDA, the chosen toolkit."""
    if not target.startswith("windows"):
        return None, None, []
    import build_cuda_windows as windows_build
    import toolchain_windows

    env = windows_build.with_portable_tools(windows_build.msvc_env())
    if backend == "cpu":
        env = dict(env)
        existing = env.get("CL", "").strip()
        env["CL"] = (existing + " " if existing else "") + " ".join(PORTABLE_CPU_MSVC_OPTIONS)
    cuda: Path | None = None
    if backend == "cuda":
        if cuda_version:
            cuda = toolchain_windows.cuda_root(cuda_version)
            if cuda is None or not (cuda / "bin" / "nvcc.exe").is_file():
                raise SystemExit(f"CUDA toolkit {cuda_version} not found; install it or name another with --cuda-version")
        else:
            raw = env.get("CUDA_PATH") or os.environ.get("CUDA_PATH") or ""
            if raw and (Path(raw) / "bin" / "nvcc.exe").is_file():
                cuda = Path(raw)
            if cuda is None:
                raise SystemExit("CUDA toolkit not found; set CUDA_PATH or name it with --cuda-version (for example 13.0)")
        env = dict(env)
        env["CUDA_PATH"] = str(cuda)                   # package_engine.py copies imported runtime DLLs from here
        env["CUDAToolkit_ROOT"] = str(cuda)
        env["PATH"] = str(cuda / "bin") + os.pathsep + env.get("PATH", "")
    search = ([cuda / "bin" / "x64", cuda / "bin"] if cuda is not None else []) + [
        Path(item) for item in env.get("PATH", "").split(os.pathsep) if item]
    return env, cuda, search


def _checkout(pin: dict, work: Path, source_dir: Path | None, env: dict | None = None) -> Path:
    if source_dir is not None:
        checkout = Path(source_dir).resolve()
        if "third_party" in checkout.parts and checkout.name == "nostroma-llama":
            raise SystemExit("the generic engine never builds from third_party/nostroma-llama; use its own llama.cpp checkout")
    else:
        checkout = work / "llama.cpp"
        if not checkout.is_dir():
            checkout.parent.mkdir(parents=True, exist_ok=True)
            _run(["git", "clone", "--filter=blob:none", "--no-checkout", pin["repo"], str(checkout)], env=env)
        else:
            _run(["git", "-C", str(checkout), "fetch", "--tags", "origin", pin["commit"]], cwd=checkout, env=env)
        _run(["git", "-C", str(checkout), "checkout", "--detach", pin["commit"]], cwd=checkout, env=env)
    head = subprocess.run(["git", "-C", str(checkout), "rev-parse", "HEAD"], capture_output=True, text=True, env=env)
    if head.returncode != 0 or head.stdout.strip() != pin["commit"]:
        raise SystemExit(f"{checkout}: HEAD is {head.stdout.strip() or 'unreadable'}, the pin is {pin['commit']}")
    return checkout


def build_llama_server(pin: dict, *, backend: str, target: str, work: Path, source_dir: Path | None,
                       archs: list[str], jobs: int | None = None, env: dict | None = None,
                       cuda: Path | None = None) -> Path:
    checkout = _checkout(pin, work, source_dir, env)
    build = work / f"build-{backend}"             # one cache per backend: GGML_CUDA=ON must not leak into the CPU build
    options = ["-DCMAKE_BUILD_TYPE=Release", "-DLLAMA_CURL=OFF", "-DLLAMA_BUILD_TESTS=OFF", "-DLLAMA_BUILD_EXAMPLES=OFF"]
    flags = {"cuda": "GGML_CUDA", "hip": "GGML_HIP", "metal": "GGML_METAL", "sycl": "GGML_SYCL", "cpu": "GGML_CPU"}
    if backend not in flags:
        raise SystemExit(f"unknown generic engine backend {backend!r}")
    if target.startswith("windows"):
        options = ["-G", "Ninja", *options]
    options.append(f"-D{flags[backend]}=ON")
    if backend == "cpu":
        options += list(PORTABLE_CPU_OPTIONS)
    if backend == "cuda" and archs:
        options.append("-DCMAKE_CUDA_ARCHITECTURES=" + ";".join(a.removeprefix("sm_") for a in archs))
    if backend == "cuda" and cuda is not None:
        options += ["-DCMAKE_CUDA_COMPILER=" + (cuda / "bin" / "nvcc.exe").as_posix(),
                    "-DCUDAToolkit_ROOT=" + cuda.as_posix()]
    cmake = (shutil.which("cmake", path=env.get("PATH")) or "cmake") if env is not None else "cmake"
    _run([cmake, "-S", str(checkout), "-B", str(build), *options], env=env)
    command = [cmake, "--build", str(build), "--config", "Release", "--target", "llama-server"]
    if jobs:
        command += ["--parallel", str(jobs)]
    _run(command, env=env)
    for candidate in (build / "bin" / ("llama-server.exe" if target.startswith("windows") else "llama-server"),
                      build / "bin" / "Release" / "llama-server.exe",
                      build / ("llama-server.exe" if target.startswith("windows") else "llama-server")):
        if candidate.is_file():
            return candidate
    raise SystemExit(f"llama-server was not built under {build}")


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--plan", action="store_true", help="print the pinned source and licence, then exit")
    ap.add_argument("--pin", type=Path, default=PIN_FILE)
    ap.add_argument("--backend", choices=("cuda", "cpu", "hip", "metal", "sycl"))
    ap.add_argument("--target", default=None)
    ap.add_argument("--version")
    ap.add_argument("--out", type=Path)
    ap.add_argument("--work", type=Path, default=ROOT / "build" / "gguf-engine")
    ap.add_argument("--source-dir", type=Path, default=None)
    ap.add_argument("--arch", action="append", default=[])
    ap.add_argument("--min-driver", action="append", default=[])
    ap.add_argument("--build-id", default=None)
    ap.add_argument("--notes", default="")
    ap.add_argument("--jobs", type=int, default=None)
    ap.add_argument("--cuda-version", default=None, help="CUDA toolkit version on Windows for --backend cuda (for example 13.0)")
    a = ap.parse_args(argv)
    pin = load_pin(a.pin)
    if a.plan:
        print(json.dumps({"component": gguf_engine.ENGINE_ID, "repo": pin["repo"], "commit": pin["commit"],
                          "licence": pin["licence"], "entrypoint": "llama-server"}, indent=1))
        return 0
    missing = [name for name in ("backend", "version", "out") if getattr(a, name) is None]
    if missing:
        ap.error("missing " + ", ".join("--" + name for name in missing))
    from nostroma_control.components import host_platform
    target = a.target or host_platform()
    drivers = {}
    for item in a.min_driver:
        vendor, _, version = item.partition("=")
        if not vendor or not version:
            ap.error(f"--min-driver {item!r} is not VENDOR=VERSION")
        drivers[vendor] = version
    env, cuda, search = _prepare_env(target, a.backend, a.cuda_version)
    exe = build_llama_server(pin, backend=a.backend, target=target, work=a.work.resolve(), source_dir=a.source_dir,
                             archs=list(a.arch), jobs=a.jobs, env=env, cuda=cuda)
    notes = a.notes or f"llama.cpp {pin['commit']} ({pin['licence']})"
    folder = package_engine.build(exe.parent, a.backend, a.version, target, a.out, entry=exe.name,
                                  archs=tuple(a.arch), min_driver=drivers, build_id=a.build_id, notes=notes,
                                  generic=True, licence=pin["licence"], source_pin=pin["commit"],
                                  search=search if env is not None else None)
    print(folder)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
