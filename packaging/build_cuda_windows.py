#!/usr/bin/env python3
"""Build the Windows NVIDIA engine package (the cuda13 and cuda12 engine zips of the release feed).

    py -3 packaging\\build_cuda_windows.py cuda13     CUDA 13.0: sm_75 / 86 / 89 / 120 machine code + compute_120 PTX
    py -3 packaging\\build_cuda_windows.py cuda12     CUDA 12.9: sm_60 / 61 / 70 / 75 / 80 / 86 / 89 + compute_89 PTX, -DNOSTROMA_EXPERIMENTAL_SM60=ON
    set SHAPE=q4_lite && py -3 packaging\\build_cuda_windows.py cuda13   the engine of a model shape (nostroma-q4-lite)

Run it on a Windows PC with Visual Studio 2022 Build Tools (C++ workload), CMake + Ninja, Python 3.10+ and the CUDA toolkit of the variant
(CUDA_PATH_V13_0 / CUDA_PATH_V12_9 as its installer sets them, or CUDA_PATH pointing at it). ggml and the picture reader's sources are the
vendored third_party trees: nothing is downloaded. The package lands in OUT (default <repo>\\out-engine-win-<variant>). Nothing is uploaded.

The steps are the release's: the engine configure line below, `nostroma` (+ `nostroma_kq` when the build tree has it), the picture reader for the
same architectures (packaging\\build_vision_windows.bat), BUILD.json, then packaging/package_engine.py (which copies the CUDA DLLs nostroma.exe
imports from the toolkit), --verify and binary_deps.py.

Settings (environment, all optional):
  NOSTROMA_CMAKE_EXTRA  more engine configure arguments, e.g. -DNOSTROMA_MMQ=ON: the old engine with llama.cpp's MMQ and nostroma_kq.dll (A/B;
                      the configure line names -DNOSTROMA_MMQ=OFF, and this comes after it)
  BUILD / BUILD_VISION_DIR / OUT   the engine build folder, the reader's build folder, the package folder
  ARCHS               the architecture list instead of the variant's (semicolons, e.g. 120; the last one also gets PTX), as in build_cuda_linux.sh
  SHAPE               a model shape (q4_lite): configure with -DNOSTROMA_GEOMETRY=<SHAPE> unless NOSTROMA_CMAKE_EXTRA names one, verify
                      `nostroma --geometry` names SHAPE, and package with --shape SHAPE and the current Control version as --min-runtime
  BUILD_JOBS          compile jobs (default 6: the CUDA compiler takes several GB of RAM per job)
  COMMIT              the source commit for the build id (default: git rev-parse HEAD; required in a tree without .git)
  NOSTROMA_GGML_DIR     a llama.cpp checkout to take ggml (and the reader's sources) from instead (an override, kept for two releases)
  NOSTROMA_TOOLCHAIN_CHECK  set to off to skip the toolchain preflight (packaging/toolchain_windows.py), for a machine
                      that is set up some other way; the preflight names the fix for a missing nvvm subpackage or a
                      CMake nobody put on PATH, instead of leaving the error those produce (`The system cannot find
                      the path specified` from nvcc, `cmake not found` from this script)
"""
from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import toolchain_windows  # noqa: E402  (the same folder: the preflight, one file away)

REPO = Path(__file__).resolve().parents[1]
VARIANTS = {
    # variant: (CUDA version, archs, min driver, extra configure arguments)
    "cuda13": ("13.0", (75, 86, 89, 120), "580.65", []),
    "cuda12": ("12.9", (60, 61, 70, 75, 80, 86, 89), "576.02", ["-DNOSTROMA_EXPERIMENTAL_SM60=ON"]),
}
VCVARS = [Path(os.environ.get("ProgramFiles", r"C:\Program Files")) / r"Microsoft Visual Studio\2022\BuildTools",
          Path(os.environ.get("ProgramFiles", r"C:\Program Files")) / r"Microsoft Visual Studio\2022\Community",
          Path(os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)")) / r"Microsoft Visual Studio\2022\BuildTools"]


def fail(msg: str) -> None:
    raise SystemExit("build_cuda_windows.py: " + msg)


def cuda_arch_list(archs) -> str:
    """Every arch as machine code and PTX for the newest one: '75-real;86-real;89-real;120-real;120-virtual'."""
    return ";".join(["%d-real" % a for a in archs] + ["%d-virtual" % archs[-1]])


def parse_archs(text: str) -> tuple[int, ...]:
    """'75;86;89;120' (or commas / spaces) -> (75, 86, 89, 120); the last one also gets PTX."""
    try:
        archs = tuple(int(x) for x in re.split(r"[;,\s]+", text.strip()) if x)
    except ValueError:
        archs = ()
    if not archs:
        fail("ARCHS=%r is not a list of numbers like 75;86;89;120" % text)
    return archs


SHAPE_NAME = re.compile(r"[a-z][a-z0-9_]*")


def shape_setup(src: Path, extra: list[str], shape: str) -> list[str]:
    """The configure argument for SHAPE, as packaging/shape_build.sh: the tree's geometry header, unless NOSTROMA_CMAKE_EXTRA names one."""
    if not shape:
        return []
    if not SHAPE_NAME.fullmatch(shape):
        fail("SHAPE=%s is not a geometry name (lower case, digits and _, like q4_lite)" % shape)
    if any("-DNOSTROMA_GEOMETRY" in arg for arg in extra):
        return []
    header = src / "include" / "nostroma" / "core" / "geometries" / (shape + ".hpp")
    if not header.is_file():
        fail("no header include/nostroma/core/geometries/%s.hpp; name the model's header with "
             "NOSTROMA_CMAKE_EXTRA=-DNOSTROMA_GEOMETRY_FILE=<abs path>" % shape)
    return ["-DNOSTROMA_GEOMETRY=" + shape]


def check_geometry(program: Path, shape: str, env: dict | None = None) -> None:
    """With SHAPE set, the built program must name that shape in `--geometry` (packaging/shape_build.sh shape_check)."""
    if not shape:
        return
    r = subprocess.run([str(program), "--geometry"], capture_output=True, text=True, errors="replace", env=env)
    lines = (r.stdout or "").strip().splitlines()
    named = lines[0].strip() if lines else ""
    if r.returncode != 0 or named != shape:
        fail("the engine built here says --geometry %r, not %r (the header's kGeometryName must be the shape's name)"
             % (named or "exit %d" % r.returncode, shape))
    print("shape_build: the engine is built for %s (nostroma --geometry)" % shape, flush=True)


def configure_args(src: Path, build: Path, variant: str, cuda: Path, extra: list[str], ggml_dir: str = "",
                   archs: tuple[int, ...] | None = None) -> list[str]:
    """The release's engine configure line (CMake defaults for everything it does not name)."""
    cu = cuda.as_posix()
    args = ["-G", "Ninja", "-S", str(src), "-B", str(build), "-DCMAKE_BUILD_TYPE=Release", "-DNOSTROMA_ENABLE_CUDA=ON",
            "-DNOSTROMA_BUILD_TESTS=OFF", "-DNOSTROMA_NATIVE_EXPERTS=ON", "-DNOSTROMA_PORTABLE=ON", *VARIANTS[variant][3],
            "-DNOSTROMA_MMQ=OFF",   # without llama.cpp's MMQ, also in a build folder configured before (its cache says ON)
            "-DCMAKE_CUDA_ARCHITECTURES=" + cuda_arch_list(archs or VARIANTS[variant][1]), "-DCMAKE_CUDA_COMPILER=%s/bin/nvcc.exe" % cu,
            "-DCUDAToolkit_ROOT=" + cu]
    if ggml_dir:
        args.append("-DNOSTROMA_GGML_DIR=" + ggml_dir.replace("\\", "/"))
    return args + extra


def engine_targets(cmake: str, build: Path, env=None) -> list[str]:
    """['nostroma', 'nostroma_kq'] when the build tree has the nostroma_kq target (a build with llama.cpp's MMQ), ['nostroma'] when ninja names it
    unknown (NOSTROMA_MMQ=OFF, the default). The tree is asked with a dry run, as packaging/engine_targets.sh does; any other failure stops the build."""
    r = subprocess.run([cmake, "--build", str(build), "--target", "nostroma_kq", "--", "-n"], capture_output=True, text=True, env=env,
                       errors="replace")
    if r.returncode == 0:
        return ["nostroma", "nostroma_kq"]
    text = (r.stdout or "") + (r.stderr or "")
    if "unknown target 'nostroma_kq'" in text or re.search(r"No rule to make target.*nostroma_kq", text):
        return ["nostroma"]
    sys.stderr.write(text + "\n")
    fail("cannot tell whether the build tree %s has the nostroma_kq target" % build)
    return []


def find_cuda(variant: str) -> Path:
    """The toolkit of the variant, the same way `packaging/toolchain_windows.py` finds it: CUDA_PATH_V13_0, CUDA_PATH
    whose nvcc names that release, or the default install folder (`C:\\Program Files\\NVIDIA GPU Computing Toolkit\\
    CUDA\\v13.0`), which a fresh shell may have and the versioned variable may not."""
    cu = VARIANTS[variant][0]
    root = toolchain_windows.cuda_root(cu)
    if root is None:
        fail("%s needs the CUDA %s toolkit (CUDA_PATH_V%s, CUDA_PATH, or %%ProgramFiles%%\\NVIDIA GPU Computing "
             "Toolkit\\CUDA\\v%s)" % (variant, cu, cu.replace(".", "_"), cu))
    return root


def preflight(variant: str, cu: str) -> None:
    """Refuse to start a forty-minute compile on a machine that cannot finish it.

    `packaging/toolchain_windows.py` answers the four things that stopped the 0.2.16 build, with the fix on the same
    line. NOSTROMA_TOOLCHAIN_CHECK=off skips it.
    """
    if (os.environ.get("NOSTROMA_TOOLCHAIN_CHECK") or "").strip().lower() in ("off", "0", "no", "skip"):
        return
    missing = [finding for finding in toolchain_windows.check_all((cu,), [], require_2022=False) if not finding.ok]
    if not missing:
        return
    for finding in missing:
        sys.stderr.write("toolchain: %s: %s\n" % (finding.name, finding.detail))
        if finding.fix:
            sys.stderr.write("           fix: %s\n" % finding.fix)
    fail("the toolchain for %s is not ready (see above); install it with `py -3 packaging\\toolchain_windows.py "
         "--install --installers <folder>`, or set NOSTROMA_TOOLCHAIN_CHECK=off" % variant)


def with_portable_tools(env: dict) -> dict:
    """Put CMake and Ninja on PATH when they are a portable copy this machine does not add (find_tool looks in --tools,
    NOSTROMA_TOOLCHAIN_DIR and %LOCALAPPDATA%\\Nostroma\\toolchain too); Ninja's folder matters, `cmake -G Ninja`
    looks for it there."""
    for names in (("cmake.exe", "cmake"), ("ninja.exe", "ninja")):
        path = toolchain_windows.find_tool(names, [])
        if path is not None and str(path.parent) not in env.get("PATH", "").split(os.pathsep):
            env["PATH"] = str(path.parent) + os.pathsep + env.get("PATH", "")
    return env


def msvc_env() -> dict:
    """The environment of an x64 Native Tools prompt (vcvars64.bat), or this one when cl.exe is already on PATH."""
    env = {k.upper(): v for k, v in os.environ.items()}      # Windows names are case-insensitive: one key each (PATH, not Path and PATH)
    if shutil.which("cl", path=env.get("PATH")):
        return env
    chosen = toolchain_windows.usable_vs()                    # the instance the preflight checked, wherever it is
    bats = ([chosen[2][0]] if chosen else []) + [vs / r"VC\Auxiliary\Build\vcvars64.bat" for vs in VCVARS]
    for bat in bats:
        if bat.is_file():
            r = subprocess.run('cmd /d /s /c ""%s" >nul && set"' % bat, capture_output=True, text=True, errors="replace")
            for line in r.stdout.splitlines():
                k, sep, v = line.partition("=")
                if sep and k:
                    env[k.upper()] = v
            if shutil.which("cl", path=env.get("PATH")):
                return env
    fail("cl.exe not found: install Visual Studio 2022 Build Tools with the C++ workload, or run this from an x64 Native Tools prompt")
    return env


def project_version(src: Path) -> str:
    m = re.search(r"project\([^)]*VERSION\s+([0-9][0-9.]*)", (src / "CMakeLists.txt").read_text(encoding="utf-8"))
    if not m:
        fail("no project VERSION in CMakeLists.txt")
    return m.group(1)


def source_commit(src: Path) -> str:
    commit = os.environ.get("COMMIT", "")
    if not commit:
        r = subprocess.run(["git", "-C", str(src), "rev-parse", "HEAD"], capture_output=True, text=True)
        commit = r.stdout.strip() if r.returncode == 0 else ""
    if not re.fullmatch(r"[0-9a-f]{12,40}", commit):
        fail("set COMMIT=<hex> (no git commit found here)")
    return commit


def package_command(src: Path, stage: Path, out: Path, *, version: str, commit: str, cu: str, variant: str, mindriver: str,
                    archs: tuple[int, ...], shape: str = "") -> list[str]:
    """The package_engine.py command; for SHAPE its --shape and --min-runtime (the current Control version) are set."""
    cmd = [sys.executable, str(src / "packaging" / "package_engine.py"), "--src", str(stage), "--backend", "cuda", "--version", version,
           "--out", str(out), *[x for a in archs for x in ("--arch", "sm_%d" % a)], "--arch", "compute_%d" % archs[-1],
           "--min-driver", "nvidia=" + mindriver, "--variant", variant, "--platform", "windows-x86_64",
           "--build-id", "%s+cuda%s" % (commit[:12], cu), "--include", "nostroma-vision.exe", "--include", "nostroma_kq.dll"]
    if shape:
        cmd += ["--shape", shape, "--min-runtime", version]
    return cmd


def run(cmd: list[str], env: dict) -> None:
    print("+ " + subprocess.list2cmdline(cmd), flush=True)
    if subprocess.run(cmd, env=env).returncode != 0:
        fail("failed: " + cmd[0] + " " + " ".join(cmd[1:3]))


def safe_console() -> None:
    """A Windows console is not UTF-8 before 3.15, so stdout encodes with cp1252 and fails on any other character.
    This build prints the cmake command line and the paths it works in, which carry whatever the user's folder is
    called: a name outside cp1252 ended the build with UnicodeEncodeError instead of building. stderr needs no
    help (Python gives it errors="backslashreplace" by default), but the same guard there keeps both consistent."""
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(errors="replace")
        except (AttributeError, ValueError):   # not a TextIOWrapper, or already closed
            pass


def main(argv: list[str]) -> int:
    safe_console()
    if len(argv) != 1 or argv[0] not in VARIANTS:
        print(__doc__)
        return 2
    variant = argv[0]
    if os.name != "nt":
        fail("this builds the Windows engine; on Linux use packaging/build_cuda_linux.sh")
    cu, archs, mindriver, _ = VARIANTS[variant]
    if os.environ.get("ARCHS"):
        archs = parse_archs(os.environ["ARCHS"])
    src = REPO
    build = Path(os.environ.get("BUILD") or src / ("build-win-" + variant))
    vision_dir = Path(os.environ.get("BUILD_VISION_DIR") or src / ("build-vision-%s-win" % variant))
    out = Path(os.environ.get("OUT") or src / ("out-engine-win-" + variant))
    jobs = os.environ.get("BUILD_JOBS") or "6"
    extra = (os.environ.get("NOSTROMA_CMAKE_EXTRA") or "").split()
    shape = (os.environ.get("SHAPE") or "").strip()
    version, commit = project_version(src), source_commit(src)
    shape_config = shape_setup(src, extra, shape)
    preflight(variant, cu)
    cuda = find_cuda(variant)
    env = with_portable_tools(msvc_env())
    env["CUDA_PATH"] = str(cuda)                         # package_engine.py copies the DLLs nostroma.exe imports from here
    env["PATH"] = str(cuda / "bin") + os.pathsep + env.get("PATH", "")
    cmake = shutil.which("cmake", path=env["PATH"]) or fail("cmake not found")

    run([cmake, *configure_args(src, build, variant, cuda, [*extra, *shape_config], os.environ.get("NOSTROMA_GGML_DIR", ""), archs)], env)
    targets = engine_targets(cmake, build, env)
    print("engine targets: " + " ".join(targets), flush=True)
    run([cmake, "--build", str(build), "-j", jobs, "--target", *targets], env)

    stage = Path(tempfile.mkdtemp(prefix="nostroma-engine-stage-"))
    try:
        for name in ("nostroma.exe", "nostroma_kq.dll"):
            if (build / name).is_file():
                shutil.copy2(build / name, stage / name)
            elif name in targets or name == "nostroma.exe":
                fail("the build made no %s" % name)
        if shape:
            check_geometry(stage / "nostroma.exe", shape, env)
        (stage / "BUILD.json").write_text(json.dumps({"version": version, "source": "packaging/build_cuda_windows.py", "commit": commit[:12],
                                                      "archs": list(archs), "ptx": True, "cuda": cu, "vision": "gpu-cuda" + cu.split(".")[0],
                                                      "portable": True}, indent=1), encoding="utf-8")
        venv = dict(env, VISION_BUILD_DIR=str(vision_dir), BUILD_JOBS=jobs, VISION_ARCHS=";".join(str(a) for a in archs))
        run(["cmd", "/d", "/c", str(src / "packaging" / "build_vision_windows.bat"), variant, str(stage)], venv)   # writes vision_archs
        out.mkdir(parents=True, exist_ok=True)
        cmd = package_command(src, stage, out, version=version, commit=commit, cu=cu, variant=variant, mindriver=mindriver,
                              archs=archs, shape=shape)
        run(cmd, env)
    finally:
        shutil.rmtree(stage, ignore_errors=True)
    folder = out / ("%s-windows-x86_64-cuda-%s" % (version, variant))
    run([sys.executable, str(src / "packaging" / "package_engine.py"), "--verify", str(folder)], env)
    run([sys.executable, str(src / "packaging" / "binary_deps.py"), str(folder)], env)
    print("built: %s" % folder)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
