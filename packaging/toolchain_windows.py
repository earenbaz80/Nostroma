#!/usr/bin/env python3
"""Check, and on request install, what a Windows engine build needs. Nothing is built and nothing is uploaded.

    py -3 packaging\\toolchain_windows.py --check
    py -3 packaging\\toolchain_windows.py --check --tools D:\\cuda-installers\\tools --output json
    py -3 packaging\\toolchain_windows.py --install --installers D:\\cuda-installers      (as administrator)

Why this file exists. The 0.2.16 Windows build stopped on four things a machine can answer in a second, and each one
cost a round trip: `vswhere -latest` reported the Visual Studio 2026 Build Tools while the release's toolchain is the
2022 one; a CUDA 13.0 installed from a subpackage list had `nvcc.exe` but no `nvm\\bin\\cicc.exe`, because CUDA 13
ships the compiler's back end as the separate `nvvm_13.0` subpackage (CUDA 12.9 carries it inside `nvcc_12.9`); CMake
and Ninja were only on a portable folder nobody had put on `PATH`; and the CUDA 12.9 bundle refused to start with
`0xE0E00064`, so its own `setup.exe` had to be extracted. This script names all four, with the fix on the same line.

What `--check` reads, and where:

1. **Visual Studio.** `vswhere.exe` under `%ProgramFiles(x86)%\\Microsoft Visual Studio\\Installer`, asked for every
   instance that has the C++ x64 tools (`Microsoft.VisualStudio.Component.VC.Tools.x86.x64`), then each instance is
   confirmed on disk: `VC\\Auxiliary\\Build\\vcvars64.bat` and `VC\\Tools\\MSVC\\*\\bin\\Hostx64\\x64\\cl.exe`. The 2022
   instance (17.x) is preferred, because that is the release's toolchain; another usable instance is accepted with a
   note, and `--require-2022` turns that note into a failure. `-latest` is not used: it answers 2026 on a box that has
   both.
2. **CUDA, one line per version** (default: the versions `packaging/build_cuda_windows.py` builds). The toolkit is
   found through `CUDA_PATH_V13_0` / `CUDA_PATH_V12_9`, and only when its `nvcc --version` names that release, so a
   13.5 on `CUDA_PATH` does not pass for 13.0. Then `bin\\nvmcc` and the back end: `nvvm\\bin\\cicc.exe` (both 13.0 and
   12.9 put it there) or `bin\\cicc.exe` (older 12.x). `nvcc` without `cicc` is a failure with the subpackage named.
3. **CMake 3.24 or newer**, from `PATH` first and then a portable folder (`--tools`, `%NOSTROMA_TOOLCHAIN_DIR%`,
   `%LOCALAPPDATA%\\Nostroma\\toolchain`): `cmake-*\\bin\\cmake.exe`, `cmake\\bin\\cmake.exe`, `bin\\cmake.exe`. The floor is
   `CMakeLists.txt`: `cmake_minimum_required(VERSION 3.24)`.
4. **Ninja**, the same way (`ninja\\ninja.exe`, `ninja.exe`, `bin\\ninja.exe`). No version floor is claimed: it is
   reported, not enforced.

What `--install` does, only for what failed:

* Visual Studio: runs `vs_BuildTools.exe` from `--installers` with the C++ workload. Needs administrator.
* CUDA: runs the version's installer from `--installers`. A 13.x is installed in full (`-s`), because that is what
  worked here and CUDA 13 bundles no display driver; a 12.x is installed from an explicit component list without
  `Display.Driver`, so an installed driver is never replaced. When the bundle refuses to start (measured: exit
  `0xE0E00064`, an empty log), the script extracts it with 7-Zip and runs the inner `setup.exe` with the same
  arguments. Needs administrator.
* CMake and Ninja: a `cmake*.zip` / `ninja*.zip` in `--installers` is unpacked into the portable folder (Python's
  `zipfile`, no 7-Zip needed). Needs no administrator.

Every installed item is checked again afterwards; the exit code is 0 when everything passes, 1 when something is
missing, 3 when an install ran and something is still missing, 4 when the step needs administrator.

`packaging/build_cuda_windows.py` runs these checks itself before it configures anything, and uses the `vcvars64.bat`
of the instance chosen here and the portable CMake and Ninja it finds. `NOSTROMA_TOOLCHAIN_CHECK=off` skips that
preflight for a machine that is set up some other way.
"""
from __future__ import annotations

import argparse
import ctypes
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile
from dataclasses import dataclass
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))                      # build_cuda_windows for the default CUDA versions

CMAKE_MIN = (3, 24)                                # CMakeLists.txt: cmake_minimum_required(VERSION 3.24)
TOOLCHAIN_ENV = "NOSTROMA_TOOLCHAIN_DIR"
VS_REQUIRES = "Microsoft.VisualStudio.Component.VC.Tools.x86.x64"
#: the 12.x components the engine build needs, without Display.Driver: what installed CUDA 12.9 here and built with it
CUDA_12_COMPONENTS = (
    "cublas", "cublas_dev", "cuda_profiler_api", "cudart", "cufft", "cufft_dev", "cuobjdump", "cupti", "curand",
    "curand_dev", "cusolver", "cusolver_dev", "cusparse", "cusparse_dev", "cuxxfilt", "nvcc", "nvdisasm", "nvfatbin",
    "nvjitlink", "nvjpeg", "nvjpeg_dev", "nvml_dev", "nvprune", "nvrtc", "nvrtc_dev", "nvtx", "opencl", "sanitizer",
    "thrust", "visual_studio_integration",
)


@dataclass
class Finding:
    """One thing the build needs: `ok` when it is there, and `fix` says what to do when it is not."""

    name: str
    ok: bool
    detail: str = ""
    fix: str = ""
    note: str = ""
    install: str = ""        # "vs", "cuda:13.0", "cmake", "ninja": what --install would run for this one


def fail(message: str, code: int = 2) -> "NoReturn":
    print("toolchain_windows.py: " + message, file=sys.stderr)
    raise SystemExit(code)


def default_cuda_versions() -> tuple[str, ...]:
    """The CUDA versions of the engine variants, from the build recipe itself (13.0, 12.9)."""
    try:
        import build_cuda_windows as builder

        return tuple(variant[0] for variant in builder.VARIANTS.values())
    except Exception:                              # a tree without the recipe, or a recipe that will not import
        return ("13.0", "12.9")


def run(cmd: list[str], **kwargs) -> subprocess.CompletedProcess:
    return subprocess.run(cmd, capture_output=True, text=True, errors="replace", **kwargs)


def is_admin() -> bool:
    try:
        return bool(ctypes.windll.shell32.IsUserAnAdmin())
    except (AttributeError, OSError):
        return False


def version_tuple(text: str) -> tuple[int, ...]:
    found = re.search(r"(\d+)\.(\d+)(?:\.(\d+))?", text)
    return tuple(int(part) for part in found.groups(default="0")) if found else ()


def nvcc_release(path: Path) -> str:
    """The line of `nvcc --version` that names the release (`Cuda compilation tools, release 13.0, V13.0.48`)."""
    result = run([str(path), "--version"])
    text = (result.stdout or "") + (result.stderr or "")
    for line in text.splitlines():
        if "release " in line:
            return line.strip()
    return exe_version(path)


def exe_version(path: Path, flag: str = "--version") -> str:
    """The first line the program prints for `flag`, or a short note when it will not run."""
    try:
        result = run([str(path), flag])
    except OSError as exc:
        return "cannot run (%s)" % exc.__class__.__name__
    text = (result.stdout or "") + (result.stderr or "")
    for line in text.splitlines():
        if line.strip():
            return line.strip()
    return "ran with no output"


# ----------------------------------------------------------------------------------------------- Visual Studio
def vs_instances() -> list[dict]:
    """Every Visual Studio instance that has the C++ x64 tools, newest first, as vswhere returns them."""
    root = Path(os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)")) / "Microsoft Visual Studio" / "Installer"
    vswhere = root / "vswhere.exe"
    if not vswhere.is_file():
        return []
    result = run([str(vswhere), "-all", "-products", "*", "-requires", VS_REQUIRES, "-format", "json"])
    try:
        return json.loads(result.stdout or "[]")
    except ValueError:
        return []


def vs_tools(root: Path) -> tuple[Path, Path] | None:
    """(vcvars64.bat, cl.exe) of one installation, or None when that installation cannot build x64."""
    vcvars = root / "VC" / "Auxiliary" / "Build" / "vcvars64.bat"
    compilers = sorted((root / "VC" / "Tools" / "MSVC").glob("*/bin/Hostx64/x64/cl.exe"))
    if not vcvars.is_file() or not compilers:
        return None
    return vcvars, compilers[-1]


def split_instances() -> tuple[list[tuple[dict, Path, tuple[Path, Path]]], list[dict]]:
    """(usable, unusable) from vswhere, the 2022 instance first among the usable ones."""
    usable, unusable = [], []
    for instance in vs_instances():
        path = instance.get("installationPath") or ""
        tools = vs_tools(Path(path)) if path else None
        if tools:
            usable.append((instance, Path(path), tools))
        else:
            unusable.append(instance)
    usable.sort(key=lambda item: (not str(item[0].get("installationVersion", "")).startswith("17."),
                                  str(item[0].get("displayName", ""))))
    return usable, unusable


def usable_vs() -> tuple[dict, Path, tuple[Path, Path]] | None:
    """The instance a build should use: (vswhere record, folder, (vcvars64.bat, cl.exe)), or None.

    `packaging/build_cuda_windows.py` asks for this so it runs the `vcvars64.bat` of the instance that was checked,
    instead of looking only in the two folders a 2022 install normally uses."""
    usable, _unusable = split_instances()
    return usable[0] if usable else None


def check_visual_studio(require_2022: bool) -> Finding:
    name = "Visual Studio (C++ x64 tools)"
    fix = ("install the 2022 Build Tools with the C++ workload: vs_BuildTools.exe --quiet --wait --norestart "
           "--add Microsoft.VisualStudio.Workload.VCTools --includeRecommended  (or run --install)")
    if not vs_instances():
        return Finding(name, False, "vswhere.exe found no instance with the C++ x64 tools", fix, install="vs")
    usable, unusable = split_instances()
    if not usable:
        named = ", ".join("%s (%s)" % (i.get("displayName", "?"), i.get("installationVersion", "?")) for i in unusable)
        return Finding(name, False, "instances reported by vswhere cannot build x64: " + (named or "none"),
                       fix, install="vs")
    instance, root, (vcvars, cl) = usable[0]
    label = "%s %s at %s, cl.exe %s" % (instance.get("displayName", "Visual Studio"),
                                        instance.get("installationVersion", "?"), root, exe_version(cl))
    if not str(instance.get("installationVersion", "")).startswith("17.") and require_2022:
        return Finding(name, False, label + " (not the 2022 toolchain of this release)", fix, install="vs")
    note = ""
    if not str(instance.get("installationVersion", "")).startswith("17."):
        note = "not 2022: the release was built with 17.14; a build here would use this compiler instead"
    if unusable:
        note = (note + "; " if note else "") + "ignored: " + ", ".join(
            "%s (%s)" % (i.get("displayName", "?"), i.get("installationVersion", "?")) for i in unusable)
    return Finding(name, True, label + " [vcvars64: %s]" % vcvars, note=note)


# ----------------------------------------------------------------------------------------------- CUDA
_machine_env: dict[str, str] | None = None


def machine_env() -> dict[str, str]:
    """The environment a new shell gets. A build started from an old prompt, or a CUDA installer that ran later, does
    not update this process: the versioned CUDA_PATH_* variables it misses are read from a fresh `cmd /c set`."""
    global _machine_env
    if _machine_env is None:
        _machine_env = {}
        if os.name == "nt":
            for line in (run(["cmd", "/c", "set"]).stdout or "").splitlines():
                key, sep, value = line.partition("=")
                if sep and key:
                    _machine_env[key.upper()] = value
    return _machine_env


def environ(name: str) -> str:
    """This process's value first, then the one a new shell would see."""
    return os.environ.get(name) or machine_env().get(name.upper(), "")


def cuda_default_root(version: str) -> Path:
    return (Path(os.environ.get("ProgramFiles", r"C:\Program Files")) / "NVIDIA GPU Computing Toolkit" / "CUDA"
            / ("v" + version))


def cuda_root(version: str) -> Path | None:
    """The toolkit whose nvcc names exactly `version`: CUDA_PATH_V13_0 / CUDA_PATH, or the default install folder."""
    candidates = [environ("CUDA_PATH_V" + version.replace(".", "_")), environ("CUDA_PATH"), str(cuda_default_root(version))]
    for root in candidates:
        if not root:
            continue
        nvcc = Path(root) / "bin" / "nvcc.exe"
        if not nvcc.is_file():
            continue
        text = run([str(nvcc), "--version"]).stdout or ""
        found = re.search(r"release (\d+\.\d+)", text)
        if found and found.group(1) == version:
            return Path(root)
    return None


def cuda_cicc(root: Path) -> Path | None:
    """The CUDA compiler's back end: nvvm\\bin\\cicc.exe (13.x and 12.9) or bin\\cicc.exe (older 12.x)."""
    for candidate in (root / "nvvm" / "bin" / "cicc.exe", root / "bin" / "cicc.exe"):
        if candidate.is_file():
            return candidate
    return None


def check_cuda(version: str) -> Finding:
    name = "CUDA %s" % version
    root = cuda_root(version)
    if root is None:
        others = sorted(p.name for p in cuda_default_root(version).parent.glob("v*") if p.is_dir())
        seen = ", ".join(others) or "none"
        return Finding(name, False, "no toolkit whose nvcc reports release %s (installed here: %s)" % (version, seen),
                       "install it: py -3 packaging\\toolchain_windows.py --install  (the installer from --installers), "
                       "or set CUDA_PATH_V%s" % version.replace(".", "_"), install="cuda:" + version)
    cicc = cuda_cicc(root)
    if cicc is None:
        if int(version.split(".")[0]) >= 13:
            why = ("CUDA 13 ships the back end as the separate nvvm_%s subpackage, and the nvcc_%s subpackage alone "
                   "does not carry it" % (version, version))
        else:
            why = "in CUDA 12 the back end comes with nvcc_%s, so the component list that installed this one left it out" % version
        return Finding(name, False, "%s has nvcc but no cicc: the toolkit was installed without its back end" % root,
                       "%s: install CUDA %s in full, or run --install" % (why, version), install="cuda:" + version)
    return Finding(name, True, "%s, %s, cicc %s" % (root, nvcc_release(root / "bin" / "nvcc.exe"),
                                                    cicc.relative_to(root)))


# ----------------------------------------------------------------------------------------------- CMake and Ninja
def tool_roots(tools: list[Path]) -> list[Path]:
    """Where a portable CMake/Ninja may live: --tools, then the environment, then the user's local app data."""
    roots = [Path(item) for item in tools]
    if os.environ.get(TOOLCHAIN_ENV):
        roots.append(Path(os.environ[TOOLCHAIN_ENV]))
    if os.environ.get("LOCALAPPDATA"):
        roots.append(Path(os.environ["LOCALAPPDATA"]) / "Nostroma" / "toolchain")
    return roots


def find_tool(names: tuple[str, ...], tools: list[Path]) -> Path | None:
    """On PATH first, then the portable folders: `cmake-*/bin/cmake.exe`, `cmake/bin/cmake.exe`, `bin/cmake.exe`."""
    for name in names:
        hit = shutil.which(name)
        if hit:
            return Path(hit)
    for root in tool_roots(tools):
        if not root.is_dir():
            continue
        for name in names:
            for folder in (root, root / "bin", root / name.split(".")[0]):
                candidate = folder / name
                if candidate.is_file():
                    return candidate
            for candidate in sorted(root.glob("*/bin/" + name)) + sorted(root.glob("*/" + name)):
                if candidate.is_file():
                    return candidate
    return None


def check_cmake(tools: list[Path]) -> Finding:
    name = "CMake %d.%d or newer" % CMAKE_MIN
    path = find_tool(("cmake.exe", "cmake"), tools)
    fix = ("put CMake on PATH or unpack cmake*.zip into %s (--install does it), or pass --tools <folder>"
           % (tool_roots(tools)[-1] if tool_roots(tools) else r"%LOCALAPPDATA%\Nostroma\toolchain"))
    if path is None:
        return Finding(name, False, "not found on PATH or in the portable folders", fix, install="cmake")
    found = version_tuple(exe_version(path))
    if found and found[:2] < CMAKE_MIN:
        return Finding(name, False, "%s is %d.%d, older than 3.24" % (path, found[0], found[1]), fix, install="cmake")
    return Finding(name, True, "%s (%s)" % (path, exe_version(path)))


def check_ninja(tools: list[Path]) -> Finding:
    path = find_tool(("ninja.exe", "ninja"), tools)
    fix = "put Ninja on PATH or unpack ninja*.zip into %s (--install does it)" % (
        tool_roots(tools)[-1] if tool_roots(tools) else r"%LOCALAPPDATA%\Nostroma\toolchain")
    if path is None:
        return Finding("Ninja", False, "not found on PATH or in the portable folders", fix, install="ninja")
    return Finding("Ninja", True, "%s (%s)" % (path, exe_version(path)))


# ----------------------------------------------------------------------------------------------- the checks together
def check_all(cuda_versions: tuple[str, ...], tools: list[Path], require_2022: bool) -> list[Finding]:
    findings = [check_visual_studio(require_2022)]
    findings += [check_cuda(version) for version in cuda_versions]
    findings += [check_cmake(tools), check_ninja(tools)]
    return findings


def report(findings: list[Finding], as_json: bool) -> None:
    if as_json:
        print(json.dumps([{"name": f.name, "ok": f.ok, "detail": f.detail, "fix": f.fix, "note": f.note}
                          for f in findings], indent=1))
        return
    mark = {True: "ok  ", False: "FAIL"}
    for finding in findings:
        print("%s %s: %s" % (mark[finding.ok], finding.name, finding.detail))
        if finding.note:
            print("     note: " + finding.note)
        if not finding.ok and finding.fix:
            print("     fix:  " + finding.fix)
    missing = [f for f in findings if not f.ok]
    print("")
    if missing:
        print("%d of %d missing: %s" % (len(missing), len(findings), ", ".join(f.name for f in missing)))
    else:
        print("all %d checks pass" % len(findings))


# ----------------------------------------------------------------------------------------------- --install
def installers_for(folder: Path, pattern: str) -> list[Path]:
    if not folder.is_dir():
        return []
    return sorted(path for path in folder.glob(pattern) if path.is_file())


def install_visual_studio(folder: Path) -> tuple[bool, str]:
    installer = next(iter(installers_for(folder, "vs_BuildTools*.exe") + installers_for(folder, "vs_buildtools*.exe")), None)
    if installer is None:
        return False, "no vs_BuildTools.exe in %s" % folder
    cmd = [str(installer), "--quiet", "--wait", "--norestart", "--nocache",
           "--add", "Microsoft.VisualStudio.Workload.VCTools", "--includeRecommended"]
    print("+ " + subprocess.list2cmdline(cmd))
    result = run(cmd)
    return result.returncode == 0, "vs_BuildTools.exe exit %d" % result.returncode


def cuda_install_args(version: str) -> list[str]:
    """The arguments that installed this version here: 13.x in full, 12.x from a list without Display.Driver."""
    if int(version.split(".")[0]) >= 13:
        return ["-s"]                              # CUDA 13 bundles no display driver; full adds nvvm, which a list missed
    return ["-s", *["%s_%s" % (component, version) for component in CUDA_12_COMPONENTS], "-n"]


def seven_zip() -> Path | None:
    for candidate in (shutil.which("7z"), shutil.which("7z.exe"),
                      Path(os.environ.get("ProgramFiles", r"C:\Program Files")) / "7-Zip" / "7z.exe"):
        if candidate and Path(candidate).is_file():
            return Path(candidate)
    return None


def cuda_installer_pattern(version: str) -> str:
    """The installer's file name for a version: `cuda_13.0.0_windows.exe` for 13.0.

    Not escaped: `installers_for` hands this to `Path.glob`, and `re.escape("13.0")` gives `13\\.0`, which no file is
    named. The version has three parts in CUDA_PATH and four in the file name, so the rest is a wildcard.
    """
    return "cuda_%s*_windows.exe" % version


def install_cuda(folder: Path, version: str) -> tuple[bool, str]:
    pattern = cuda_installer_pattern(version)
    installer = next(iter(installers_for(folder, pattern)), None)
    if installer is None:
        return False, "no %s installer in %s" % (pattern, folder)
    args = cuda_install_args(version)
    print("+ " + subprocess.list2cmdline([str(installer), *args]))
    result = run([str(installer), *args])
    if result.returncode == 0:
        return True, "exit 0"
    first = "exit %d" % result.returncode
    unpacker = seven_zip()
    if unpacker is None:
        return False, first + " (no 7-Zip to fall back to the inner setup.exe)"
    staging = Path(tempfile.mkdtemp(prefix="cuda-%s-" % version))
    try:
        print("  %s: extracting the bundle with 7-Zip and running its setup.exe instead" % first)
        extract = run([str(unpacker), "x", "-y", "-o" + str(staging), str(installer)])
        inner = staging / "setup.exe"
        if extract.returncode != 0 or not inner.is_file():
            return False, first + "; 7-Zip could not extract setup.exe"
        print("+ " + subprocess.list2cmdline([str(inner), *args]))
        second = run([str(inner), *args])
        return second.returncode == 0, "%s, then the extracted setup.exe exit %d" % (first, second.returncode)
    finally:
        shutil.rmtree(staging, ignore_errors=True)


def install_zip_tool(folder: Path, pattern: str, tools: list[Path], want: str) -> tuple[bool, str]:
    """Unpack cmake*.zip / ninja*.zip into the portable folder and say where the program landed."""
    archive = next(iter(installers_for(folder, pattern)), None)
    if archive is None:
        return False, "no %s in %s" % (pattern, folder)
    target = tool_roots(tools)[-1] if tool_roots(tools) else Path(os.environ.get("LOCALAPPDATA", ".")) / "Nostroma" / "toolchain"
    target.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(archive) as bundle:
        bundle.extractall(target)
    print("  unpacked %s into %s" % (archive.name, target))
    found = find_tool((want, want.replace(".exe", "")), [target])
    if found is None:
        return False, "the archive has no %s" % want
    return True, "%s (%s)" % (found, exe_version(found))


def install_one(finding: Finding, installers: Path, tools: list[Path]) -> tuple[bool, str]:
    if not finding.install:
        return False, "nothing this script can install for %s" % finding.name
    if finding.install == "cmake":
        return install_zip_tool(installers, "cmake*.zip", tools, "cmake.exe")
    if finding.install == "ninja":
        return install_zip_tool(installers, "ninja*.zip", tools, "ninja.exe")
    if not is_admin():
        return False, "needs administrator: run this script from an elevated prompt"
    if finding.install == "vs":
        return install_visual_studio(installers)
    if finding.install.startswith("cuda:"):
        return install_cuda(installers, finding.install.split(":", 1)[1])
    return False, "unknown installer %r" % finding.install


# ----------------------------------------------------------------------------------------------- entry point
def safe_console() -> None:
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(errors="replace")
        except (AttributeError, ValueError):
            pass


def main(argv: list[str] | None = None) -> int:
    safe_console()
    if os.name != "nt":
        fail("this checks the Windows toolchain; on Linux and macOS use setup.sh or docs/MAC.md")
    defaults = default_cuda_versions()
    parser = argparse.ArgumentParser(description="Check (and install) the Windows toolchain the engine build needs.")
    parser.add_argument("--check", action="store_true", help="check and exit 1 when something is missing (the default)")
    parser.add_argument("--install", action="store_true", help="install what is missing, from --installers, then check again")
    parser.add_argument("--cuda", default=",".join(defaults), metavar="VERSIONS",
                        help="CUDA versions to check, comma separated (default: %s, from build_cuda_windows.py)"
                             % ",".join(defaults))
    parser.add_argument("--tools", action="append", default=[], metavar="DIR",
                        help="a folder holding a portable CMake/Ninja (repeatable; the %s folder and"
                             " LOCALAPPDATA\\Nostroma\\toolchain are read too)" % TOOLCHAIN_ENV)
    parser.add_argument("--installers", default="", metavar="DIR",
                        help="where --install looks for vs_BuildTools.exe, cuda_*_windows.exe, cmake*.zip and ninja*.zip")
    parser.add_argument("--require-2022", action="store_true", help="fail when the only usable Visual Studio is not 2022")
    parser.add_argument("--output", choices=["text", "json"], default="text")
    args = parser.parse_args(argv)
    if args.install and not args.installers:
        fail("--install needs --installers <folder> with the installers to run")
    versions = tuple(item.strip() for item in args.cuda.split(",") if item.strip())
    if not versions:
        fail("--cuda is empty")
    tools = [Path(item) for item in args.tools]
    as_json = args.output == "json"

    findings = check_all(versions, tools, args.require_2022)
    if not args.install:
        report(findings, as_json)
        return 0 if all(finding.ok for finding in findings) else 1

    missing = [finding for finding in findings if not finding.ok]
    if not missing:
        if not as_json:
            report(findings, False)
            print("nothing to install")
        return 0
    results = []
    for finding in missing:
        print("installing %s" % finding.name)
        worked, detail = install_one(finding, Path(args.installers), tools)
        print("  %s: %s" % ("ok" if worked else "not installed", detail))
        results.append((finding.name, worked, detail))
    print("")
    findings = check_all(versions, tools, args.require_2022)
    report(findings, as_json)
    if all(finding.ok for finding in findings):
        return 0
    if any(not worked and "administrator" in detail for _name, worked, detail in results) and not is_admin():
        return 4
    return 3


if __name__ == "__main__":
    sys.exit(main())
