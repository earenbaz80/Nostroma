# CUDA 12 and CUDA 13 pair measurement

This is the exact procedure for item 3 of [ROADMAP.md](ROADMAP.md). It measures one model and one configuration with
the two CUDA engine packages: on Linux, with both built shared (`NOSTROMA_CUDA_RUNTIME_SHARED=1`), which is the
measurement the item's criterion reads; on one RTX 5060 Ti with 16 GB the same steps can only rank the two shipped
Windows packages, because the CUDA 13 engine carries the runtime inside and the CUDA 12 one loads `cudart64_12.dll`.
The Windows commands are below, and the Linux copy is in "The same pair on Linux" at the end. It is not the standard
benchmark in [BENCHMARK_PROTOCOL.md](BENCHMARK_PROTOCOL.md), and its numbers are not a standard submission.

**Status: Phase 1 failed in `cicc.exe`, and the protocol has not been run.** No engine was started, no prompt was
sent, and no TTFT, decode speed or total time was measured. Nothing in this file is a measurement, a comparison or a
validation.

The CUDA 12.9 package of the fixed commit exists now and carries its own `cudart64_12.dll`; the CUDA 13 package is
still 13.0 and its recipe is the static one (the CMake default: `packaging/build_cuda_windows.py` gives `cuda13` no
`-DNOSTROMA_EXPERIMENTAL_SM60`, and only `cuda12` has it), so the check below reads the two packages differently:
no cudart import and no cudart module on CUDA 13 (the table and the modules cannot tell static from hybrid), and its
own `cudart64_12.dll` on CUDA 12, instead of stopping the CUDA 13 one. CUDA 13.5 is installed on this machine, but
no build or package here was built with that toolkit. None of it is a validation.

The run answers two questions only:

- does the CUDA 12 package have an `sm_120` build of its own, and does it load its own CUDA 12 runtime;
- with the same prompt, the same drafted window and the same warm cache, what are TTFT, decode speed and total time
  for each package?

It does not answer whether CUDA 12 is stable on long prompts, whether another card behaves the same way, or whether
one package is faster in general.

## Status on this machine

This is the state on 2026-12-05, on the Windows machine with the RTX 5060 Ti and driver 621.24. It is not part of
the measurement.

Phase 1 failed for CUDA 13: the stock toolchain on this machine could not compile
`src/kernels/cuda/native_mmvq.cu`:

- CUDA 13.0 and CUDA 13.5 with Visual Studio 2022 failed in `cicc.exe` with status `0xC0000028`.
- CUDA 13.5 with Visual Studio 18 stopped before compiling with `nvcc fatal: Host compiler targets unsupported OS`.
- CUDA 12.9 compiled it in a build that used the same `C:\Temp` stubs: `EXIT:0` in 2 h 24 min (05:55:57 to
  08:20:15 on 2026-12-05), `ARCHS="60;61;70;75;80;86;89;120"`, `NOSTROMA_EXPERIMENTAL_SM60=ON`, `BUILD_JOBS=2`,
  `TMP`/`TEMP` on `G:\Temp`. Its package is `out-engine-win-cuda12-sm120/0.1.62-windows-x86_64-cuda-cuda12`:
  `BUILD.json` names the eight archs, `ptx: true` and CUDA `12.9`; it carries `cudart64_12.dll` (580,608 B), and
  both of its executables import it. `--verify` passes (6 files, manifest sha256 `ce677c12…`) and
  `packaging/binary_deps.py` finds every imported library bundled. It was not measured: no engine was started and no prompt
  was sent.

A local workaround did compile the CUDA 13.0 reference, so one CUDA 13.0 build exists (the CUDA 12.9 build above
used the same stubs). It is not the stock toolchain, it was not run under this protocol, and it is not proof that the
stock toolchain works:

- Visual Studio 2022 BuildTools, MSVC 14.44.35207 / `cl` 19.44.35230.
- CUDA 13.0.48, `ARCHS=120` only, `BUILD_JOBS=4`, with a `PATH` that contains only the CUDA 13.0 folders.
- Empty `C:\Temp\VC\Auxiliary\Build\vcvarsall.bat` and `vcvars64.bat`, and a junction from
  `C:\Temp\nostroma-vs2022-bin` to the MSVC x64 bin. `nvcc` looks for those files in a parent folder of `cl.exe`;
  without them it reports `Host compiler targets unsupported OS`.

The fixed-commit packages are CUDA 13.0 and CUDA 12.9. The CUDA 13.0 one,
`out-engine-win-cuda13-sm120-vs2022-cleanpath5/0.1.62-windows-x86_64-cuda-cuda13`, holds `sm_120` machine code and
`compute_120` PTX, build id `e1ade95d21f9+cuda13.0`, from commit `e1ade95d21f987691e0a9b3621430a0d269471d1`. No
build or package in this checkout was built with the installed CUDA 13.5 toolkit. The build log has
`[152/157] Building CUDA object ... native_mmvq.cu.obj`, the file that failed before.
`packaging/package_engine.py --verify` passes (manifest
`7aa94500fe2d23f213a4d2ed5580db86e52020b124b27a062c4cf11421dd89e6`), and `packaging/binary_deps.py` finds every
imported library bundled or from the OS / GPU driver. It carries `cublas64_13.dll` and `cublasLt64_13.dll`, but no
`cudart64_13.dll`, and its engine's import table names only `cublas64_13.dll`, `KERNEL32.dll` and `ADVAPI32.dll`
([ROADMAP.md](ROADMAP.md), item 3): the check below reads no cudart import and no cudart module loaded, which both a
static and a hybrid engine satisfy, so the recipe decides it (the `cuda13` track passes no
`-DNOSTROMA_EXPERIMENTAL_SM60`). The engine was never started under the check, so no loaded module was seen.

The CUDA 12.9 package is the one from the status above: it carries `cudart64_12.dll`, and `packaging/package_engine.py --verify`
passes on it too. So the check has what it needs on both sides: a package-local `cudart64_12.dll` on CUDA 12, and no
cudart import on CUDA 13. The build of that package used the same `C:\Temp` stubs, which is not the stock toolchain.

The runtime check no longer stops the pair: the CUDA 13 package links the runtime statically, the CMake default, and
its engine imports no cudart, and the CUDA 12 package carries its own `cudart64_12.dll`. Do not compare the CUDA 12.9
workaround package on its own, and do not report its build as proof that the stock toolchain works. No rebuild will add
a `cudart64_13.dll`: CUDA 13.0 and 13.5 on Windows ship no `cudart*.dll` in `bin/`, and `-cudart=shared` is
deprecated there ("Use 'hybrid' instead"). The CUDA 12.9 package has eight archs (`ARCHS` names 60 to 120) and two
jobs, not the `ARCHS=120` and `BUILD_JOBS=4` this file first asked for; keep that difference in mind.

## Fixed request

Use this prompt for the prefill and for all three measured requests. Do not change it between packages.

```text
Write a Python function that returns all prime numbers up to n. Then explain its time complexity step by step, with examples and edge cases.
```

Use these request fields for every measured request:

```json
{
  "model": "nostroma",
  "messages": [{"role": "user", "content": "<the fixed prompt>"}],
  "stream": true,
  "stream_options": {"include_usage": true},
  "max_tokens": 128,
  "temperature": 0,
  "seed": 1
}
```

Do not send tools, a system prompt, a reasoning budget or a stop string. Keep the same `--spec 4` and
`--spec-min-p 0.5` that the run config already has. Keep the same `--mtp` path, `--max-context 32768`, `--kv int8`
and `--vram-reserve-mib 2048`. Only the `exe` path and the CUDA runtime may differ between the two packages.

## The three cache states

Each package goes through the same three states, in this order.

| State | Prompt | `max_tokens` | Measured |
| --- | --- | ---: | --- |
| Warm-up | `Reply with OK.` | 1 | No |
| Prefill | the fixed prompt | 1 | No |
| Three repetitions | the fixed prompt | 128 | Yes |

- **Warm-up.** Send the warm-up prompt with `max_tokens: 1` and discard the answer. This loads the model and reads
  the engine's files. Do not use this request in any number.
- **Prefill.** Send the fixed prompt with `max_tokens: 1` and discard the answer. This processes the prompt and fills
  the prompt cache for the fixed prompt. Do not use this request in any number.
- **Three repetitions.** Send the fixed prompt with `max_tokens: 128` three times. Measure these three requests only.

Both packages repeat all three states. The comparison is a warm comparison: warm file cache, warm prompt cache and
the engine's normal warm expert cache. No cold-start number is published here. A cold run is a different procedure.

The three measured requests must reuse the prefix that the prefill wrote. For each one, read
`usage.prompt_tokens_details.cached_tokens`; if that field is absent, read `timings.cache_n`. The value must be
greater than zero and identical across the three requests in one package. It must also be identical between the two
packages. `input_tokens` must be identical across all six measured requests. If either value differs, the two packages
did not see the same cache and the run is invalid. Restart both packages from their warm-up.

`finish_reason` must be `length` in all six measured requests. If a request stops before 128 tokens, the fixed prompt
did not fill the window; the run is invalid. Do not measure a different prompt only for one package.

## Before the first package

Both packages must come from the same source commit, carry the same model, pack, tokenizer, expert profile and run
config, and the check below reads each one's runtime: no cudart import and no cudart module on CUDA 13, whose recipe is
the static one (the import table cannot tell it from hybrid), and its own `cudart64_12.dll` on CUDA 12. Set
these values once:

```powershell
$repo = 'G:\Proyectos AI\Nostroma_Ai'
$baseConfig = Join-Path $repo 'nostroma-iq3_s.json'
$c12 = Join-Path $repo 'out-engine-win-cuda12-sm120\0.1.62-windows-x86_64-cuda-cuda12'
$c13 = Join-Path $repo 'out-engine-win-cuda13-sm120-vs2022-cleanpath5\0.1.62-windows-x86_64-cuda-cuda13'
$cfg12 = Join-Path $env:TEMP 'nostroma-pair-cuda12.json'
$cfg13 = Join-Path $env:TEMP 'nostroma-pair-cuda13.json'
$result12 = Join-Path $env:TEMP 'nostroma-pair-cuda12-result.json'
$result13 = Join-Path $env:TEMP 'nostroma-pair-cuda13-result.json'
$engine12 = Join-Path $c12 'nostroma.exe'
$engine13 = Join-Path $c13 'nostroma.exe'
$cudart12 = Join-Path $c12 'cudart64_12.dll'
$cuobjdump = 'C:\Program Files\NVIDIA GPU Computing Toolkit\CUDA\v13.0\bin\cuobjdump.exe'
$vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
```

The CUDA 13 path is the existing reference package. The CUDA 12 path is the 12.9 package above. Change only those
two paths when the packages are somewhere else.

Run these checks before creating a temporary config:

```powershell
if (-not (Test-Path $vswhere)) { throw "missing: $vswhere" }
$dumpbin = @(& $vswhere -latest -products * -find 'VC\Tools\MSVC\*\bin\Hostx64\x64\dumpbin.exe') |
    Select-Object -First 1
if (-not $dumpbin) { throw 'vswhere found no dumpbin.exe' }
foreach ($p in @($engine12, $engine13, $cudart12, $baseConfig, $cuobjdump)) {
    if (-not (Test-Path $p)) { throw "missing: $p" }
}

$b12 = Get-Content (Join-Path $c12 'BUILD.json') -Raw | ConvertFrom-Json
$b13 = Get-Content (Join-Path $c13 'BUILD.json') -Raw | ConvertFrom-Json
$e12 = Get-Content (Join-Path $c12 'engine-component.json') -Raw | ConvertFrom-Json
$e13 = Get-Content (Join-Path $c13 'engine-component.json') -Raw | ConvertFrom-Json

if ($b12.commit -ne $b13.commit) {
    throw "different source commits: $($b12.commit) and $($b13.commit)"
}
if ($b12.cuda -ne '12.9') { throw "CUDA 12 package says $($b12.cuda)" }
if ($b13.cuda -ne '13.0') { throw "CUDA 13 package says $($b13.cuda)" }
if (-not ($b12.archs -contains 120)) { throw "CUDA 12 package has no 120 arch: $($b12.archs -join ',')" }
if (-not ($b13.archs -contains 120)) { throw "CUDA 13 package has no 120 arch: $($b13.archs -join ',')" }
if (-not ($e12.archs -contains 'sm_120')) { throw "CUDA 12 package has no sm_120: $($e12.archs -join ',')" }
if (-not ($e13.archs -contains 'sm_120')) { throw "CUDA 13 package has no sm_120: $($e13.archs -join ',')" }

$elf = & $cuobjdump --list-elf $engine12
if ($LASTEXITCODE -ne 0) { throw "cuobjdump failed on $engine12" }
if (-not ($elf | Select-String -SimpleMatch 'sm_120')) {
    throw "CUDA 12 package has no sm_120 ELF code; a compute_120 PTX line is not enough"
}
```

Then create one temporary copy of the base config per package. Only `exe` and `log` change; `lib_dirs` is removed:

```powershell
function New-PairConfig($exe, $logPath, $path) {
    $c = Get-Content $baseConfig -Raw | ConvertFrom-Json
    $c.exe = $exe
    $c.log = $logPath
    $c.PSObject.Properties.Remove('lib_dirs')
    $json = $c | ConvertTo-Json -Depth 20
    [IO.File]::WriteAllText($path, $json, [Text.UTF8Encoding]::new($false))
}

New-PairConfig $engine12 (Join-Path $env:TEMP 'nostroma-pair-cuda12.log') $cfg12
New-PairConfig $engine13 (Join-Path $env:TEMP 'nostroma-pair-cuda13.log') $cfg13
```

Then require that the two temporary configs differ only in `exe` and `log`, and check the fixed arguments:

```powershell
$t12 = Get-Content $cfg12 -Raw | ConvertFrom-Json
$t13 = Get-Content $cfg13 -Raw | ConvertFrom-Json

foreach ($t in @($t12, $t13)) {
    if ($t.PSObject.Properties.Name -contains 'lib_dirs') {
        throw 'lib_dirs is still present in a temporary config'
    }
}
if ([IO.Path]::GetFullPath($t12.exe) -ne [IO.Path]::GetFullPath($engine12)) {
    throw "CUDA 12 config points at $($t12.exe)"
}
if ([IO.Path]::GetFullPath($t13.exe) -ne [IO.Path]::GetFullPath($engine13)) {
    throw "CUDA 13 config points at $($t13.exe)"
}

$left = $t12 | Select-Object * -ExcludeProperty exe,log | ConvertTo-Json -Depth 20 -Compress
$right = $t13 | Select-Object * -ExcludeProperty exe,log | ConvertTo-Json -Depth 20 -Compress
if ($left -ne $right) {
    throw 'the temporary configs differ in a field other than exe or log'
}

function Assert-ArgValue($argv, $flag, $value) {
    $i = [Array]::IndexOf([object[]]$argv, $flag)
    if ($i -lt 0 -or $i + 1 -ge $argv.Count) { throw "missing $flag" }
    if ([string]$argv[$i + 1] -ne $value) { throw "$flag is $($argv[$i + 1]), expected $value" }
}

foreach ($t in @($t12, $t13)) {
    Assert-ArgValue $t.args '--spec' '4'
    Assert-ArgValue $t.args '--spec-min-p' '0.5'
    Assert-ArgValue $t.args '--prefill' 'auto'
    Assert-ArgValue $t.args '--expert-cache' 'auto'
    Assert-ArgValue $t.args '--kv' 'int8'
    Assert-ArgValue $t.args '--max-context' '32768'
    Assert-ArgValue $t.args '--vram-reserve-mib' '2048'
    foreach ($flag in @('--pack', '--native', '--ple-gguf', '--expert-profile', '--mtp')) {
        if (-not ([object[]]$t.args -contains $flag)) { throw "missing $flag" }
    }
}
```

If any check throws, stop. Do not build or patch a package, and do not change a config, to make it pass.

## Start, measure and check

Do this once per package. Close other GPU programs first. Use one engine on `127.0.0.1:8080`. Run CUDA 13 first, then
CUDA 12. Set `$tag` to the package you are about to run; change only that line for the second package:

```powershell
$tag = 'cuda13'
# $mode is the recipe's track, not a reading of the binary: cuda13 passes no -DNOSTROMA_EXPERIMENTAL_SM60, so it is
# the static one; the import table and the modules cannot tell static from hybrid, and Assert-Runtime checks their
# consequence (no cudart import, no cudart module).
switch ($tag) {
    'cuda13' { $pkg = $c13; $cfg = $cfg13; $result = $result13; $mode = 'static' }
    'cuda12' { $pkg = $c12; $cfg = $cfg12; $result = $result12; $mode = 'shared' }
    default { throw "unknown tag: $tag" }
}
```

Check that no engine is already running, record the GPU state, start the server in the background, wait for health,
run the client, check the loaded modules and imports, and stop the server. Run this whole block:

```powershell
function Get-ImportNames($engine) {
    $out = & $dumpbin /imports $engine
    if ($LASTEXITCODE -ne 0) { throw "dumpbin failed on $engine" }
    @($out | ForEach-Object { if ($_ -match '^\s+([A-Za-z0-9_.-]+\.dll)\s*$') { $matches[1] } })
}

function Assert-Runtime($package, $mode) {
    $engine = Join-Path $package 'nostroma.exe'
    $procs = @(Get-Process nostroma -ErrorAction Stop)
    if ($procs.Count -ne 1) { throw "expected one engine process, found $($procs.Count)" }
    if ([IO.Path]::GetFullPath($procs[0].Path) -ne [IO.Path]::GetFullPath($engine)) {
        throw "the engine is $($procs[0].Path), not $engine"
    }
    $mods = @($procs[0].Modules | Where-Object { $_.ModuleName -like 'cudart*' })
    $imports = @(Get-ImportNames $engine | Where-Object { $_ -like 'cudart*' })
    $runtime = [ordered]@{
        tag = $tag
        mode = $mode
        engine = [IO.Path]::GetFullPath($procs[0].Path)
        package = [IO.Path]::GetFullPath($package)
        imports = $imports
        modules = @($mods | ForEach-Object {
            [ordered]@{ name = $_.ModuleName; file = [IO.Path]::GetFullPath($_.FileName) }
        })
        module = $null
        file = $null
        checked_at = (Get-Date).ToString('o')
    }
    if ($mode -eq 'static') {
        if ($imports.Count -ne 0) { throw "expected no cudart import, found $($imports -join ', ')" }
        foreach ($m in $runtime.modules) {
            if ($m.file.StartsWith($runtime.package, [StringComparison]::OrdinalIgnoreCase)) {
                throw "a cudart module is loaded from the package: $($m.file)"
            }
        }
    } elseif ($mode -eq 'shared') {
        $wanted = 'cudart64_12.dll'
        $expected = Join-Path $package $wanted
        if ($mods.Count -ne 1) { throw "expected one loaded cudart, found $($mods.Count)" }
        if ([IO.Path]::GetFullPath($mods[0].FileName) -ne [IO.Path]::GetFullPath($expected)) {
            throw "loaded $($mods[0].FileName), expected $expected"
        }
        if ($imports -notcontains $wanted) { throw "the engine does not import $wanted" }
        if (@($mods | Where-Object { $_.ModuleName -eq 'cudart64_13.dll' }).Count -ne 0) {
            throw 'cudart64_13.dll is loaded beside cudart64_12.dll'
        }
        $runtime.module = $mods[0].ModuleName
        $runtime.file = [IO.Path]::GetFullPath($mods[0].FileName)
    } else {
        throw "unknown runtime mode: $mode"
    }
    $runtimePath = Join-Path $env:TEMP "nostroma-pair-$tag-cudart.json"
    [IO.File]::WriteAllText($runtimePath, ($runtime | ConvertTo-Json), [Text.UTF8Encoding]::new($false))
    $procs[0].Modules | Format-Table ModuleName, FileName -AutoSize
}

$other = @(Get-Process nostroma -ErrorAction SilentlyContinue)
if ($other.Count -ne 0) { throw "close the engine that is already running: $($other.Path -join ', ')" }

foreach ($p in @($result, (Join-Path $env:TEMP "nostroma-pair-$tag-cudart.json"))) {
    Remove-Item $p -Force -ErrorAction SilentlyContinue
}

$gpuApps = & nvidia-smi --query-compute-apps=pid,process_name,used_memory --format=csv,noheader
if ($LASTEXITCODE -ne 0) { throw 'nvidia-smi could not list compute apps' }
if ($gpuApps) { throw "other GPU processes are running: $gpuApps" }
$gpu = & nvidia-smi --query-gpu=clocks.sm,temperature.gpu,power.draw --format=csv,noheader
if ($LASTEXITCODE -ne 0) { throw 'nvidia-smi could not read the GPU state' }
Write-Host "GPU before ${tag}: $gpu"

$serverOut = Join-Path $env:TEMP "nostroma-pair-$tag-server.out.log"
$serverErr = Join-Path $env:TEMP "nostroma-pair-$tag-server.err.log"
$serverArgs = '"{0}" --engine nostroma --config "{1}" --port 8080' -f (Join-Path $repo 'serve\server.py'), $cfg
$server = Start-Process -FilePath (Join-Path $repo '.venv\Scripts\python.exe') -ArgumentList $serverArgs -WorkingDirectory $repo -PassThru -RedirectStandardOutput $serverOut -RedirectStandardError $serverErr

try {
    $deadline = (Get-Date).AddMinutes(10)
    $healthy = $false
    while ((Get-Date) -lt $deadline) {
        try {
            Invoke-RestMethod 'http://127.0.0.1:8080/health' -TimeoutSec 3 | Out-Null
            $healthy = $true
            break
        } catch {
            Start-Sleep -Seconds 2
        }
    }
    if (-not $healthy) {
        Get-Content $serverOut -Tail 80 -ErrorAction SilentlyContinue
        Get-Content $serverErr -Tail 80 -ErrorAction SilentlyContinue
        throw 'the server did not answer /health within 10 minutes'
    }

    & (Join-Path $repo '.venv\Scripts\python.exe') (Join-Path $env:TEMP 'nostroma_pair.py') $tag
    if ($LASTEXITCODE -ne 0) { throw "the client failed for $tag" }
    if (-not (Test-Path $result)) { throw "the client did not write $result" }

    Assert-Runtime $pkg $mode
} finally {
    if ($server -and -not $server.HasExited) { Stop-Process -Id $server.Id -Force }
    Start-Sleep -Seconds 2
    Get-Process nostroma -ErrorAction SilentlyContinue | Stop-Process -Force
}
```

The `finally` block stops the server even when a check fails. If it leaves an engine behind, stop that engine before
running the block again. Record the GPU clock, temperature and power before each package. If SM clock differs by more
than 5%, or temperature by more than 5 °C, do not compare the two packages; report both states and stop.

## Client

Save this as `%TEMP%\nostroma_pair.py` and run it once per package:

```python
import json
import os
import sys
import time
import urllib.request

BASE = "http://127.0.0.1:8080"
TAG = sys.argv[1]
if TAG not in ("cuda12", "cuda13"):
    raise SystemExit("usage: nostroma_pair.py cuda12|cuda13")
WARM = "Reply with OK."
PROMPT = (
    "Write a Python function that returns all prime numbers up to n. "
    "Then explain its time complexity step by step, with examples and edge cases."
)


def send(prompt, max_tokens):
    body = {
        "model": "nostroma",
        "messages": [{"role": "user", "content": prompt}],
        "stream": True,
        "stream_options": {"include_usage": True},
        "max_tokens": max_tokens,
        "temperature": 0,
        "seed": 1,
    }
    req = urllib.request.Request(
        BASE + "/v1/chat/completions",
        data=json.dumps(body).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    t0 = time.monotonic_ns()
    first = None
    usage = None
    timings = None
    finish = None
    with urllib.request.urlopen(req, timeout=600) as res:
        for raw in res:
            line = raw.decode("utf-8", "replace").strip()
            if not line.startswith("data: "):
                continue
            data = line[6:]
            if data == "[DONE]":
                break
            event = json.loads(data)
            if event.get("usage"):
                usage = event["usage"]
            if event.get("timings"):
                timings = event["timings"]
            for choice in event.get("choices", []):
                delta = choice.get("delta") or {}
                if first is None and any(
                    delta.get(k) for k in ("content", "reasoning_content")
                ):
                    first = time.monotonic_ns()
                finish = choice.get("finish_reason") or finish
    end = time.monotonic_ns()

    details = (usage or {}).get("prompt_tokens_details") or {}
    cached = details.get("cached_tokens")
    if cached is None:
        cached = (timings or {}).get("cache_n")

    out = {
        "max_tokens": max_tokens,
        "ttft_s": None if first is None else round((first - t0) / 1e9, 4),
        "total_s": round((end - t0) / 1e9, 4),
        "finish_reason": finish,
        "input_tokens": (usage or {}).get("prompt_tokens"),
        "cached_tokens": cached,
        "output_tokens": (usage or {}).get("completion_tokens"),
        "decode_tps": None,
        "timings": timings,
    }
    if timings and timings.get("predicted_n") and timings.get("predicted_ms"):
        out["decode_tps"] = round(
            timings["predicted_n"] / (timings["predicted_ms"] / 1000), 2
        )
    return out


def main():
    result = {
        "warmup": send(WARM, 1),
        "prefill": send(PROMPT, 1),
        "measured": [],
    }
    result["measured"] = [send(PROMPT, 128) for _ in range(3)]

    measured = result["measured"]
    inputs = {r["input_tokens"] for r in measured}
    cached = {r["cached_tokens"] for r in measured}
    if None in inputs or len(inputs) != 1:
        raise SystemExit(f"input_tokens differ or are missing: {inputs!r}")
    if None in cached or len(cached) != 1 or 0 in cached:
        raise SystemExit(f"cached_tokens differ, are missing or are zero: {cached!r}")
    if any(r["finish_reason"] != "length" for r in measured):
        raise SystemExit("a measured request did not reach max_tokens=128")
    if any(r["ttft_s"] is None or r["decode_tps"] is None for r in measured):
        raise SystemExit("a measured request has no TTFT or engine timings")
    if result["prefill"]["finish_reason"] != "length":
        raise SystemExit("the prefill did not reach max_tokens=1")
    if result["prefill"]["input_tokens"] != measured[0]["input_tokens"]:
        raise SystemExit("the prefill and measured requests did not use the same prompt")

    path = os.path.join(os.environ["TEMP"], f"nostroma-pair-{TAG}-result.json")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(result, f, indent=2)
    print(path)


if __name__ == "__main__":
    main()
```

The start block runs it as `nostroma_pair.py cuda13` and `nostroma_pair.py cuda12`. It writes
`%TEMP%\nostroma-pair-cuda13-result.json` or `%TEMP%\nostroma-pair-cuda12-result.json`. The script fails instead of
writing a result when a check fails.

## The runtime check is part of the start block

`Assert-Runtime` runs while the server is still running. It requires exactly one `nostroma` process, at the package's
own `nostroma.exe`, and reads that process's loaded modules and the engine's import table. The import table is read
with `dumpbin.exe` from the Visual Studio install that compiles the packages, found through `vswhere.exe`. The import
table and the loaded modules cannot tell a static engine from a hybrid one (both carry the runtime inside and load no
cudart DLL), so the recipe decides it: `packaging/build_cuda_windows.py` gives `cuda13` no
`-DNOSTROMA_EXPERIMENTAL_SM60`, so `cmake/backends/cuda.cmake` (#585) keeps CMake's `Static` default, and only the
`cuda12` track sets `Shared`. CUDA 13.0 and 13.5 on Windows ship no `cudart*.dll` in `bin/`, so a package built with
either toolkit is read the same way:

- **CUDA 13** must not import cudart and must not load a `cudart*` module: the runtime is inside the engine, and the
  system has no cudart DLL to load.
- **CUDA 12** must load exactly one `cudart*` module, at the package's own `cudart64_12.dll`, with that name in its
  import table, and `cudart64_13.dll` must not be loaded beside it.

A cudart import, or a `cudart*` module loaded, fails the CUDA 13 check. If it throws, the pair is invalid; do not
report the numbers.

## Checks after both packages

Save this as `%TEMP%\nostroma_pair_verify.py`. It reads both result files and stops on any failure:

```python
import json
import os
import statistics

NAMES = ("cuda13", "cuda12")
results = {}
for name in NAMES:
    path = os.path.join(os.environ["TEMP"], f"nostroma-pair-{name}-result.json")
    with open(path, encoding="utf-8") as f:
        results[name] = json.load(f)

    runtime_path = os.path.join(os.environ["TEMP"], f"nostroma-pair-{name}-cudart.json")
    with open(runtime_path, encoding="utf-8") as f:
        runtime = json.load(f)
    # the recipe's track: the import table cannot tell static from hybrid
    mode = "static" if name == "cuda13" else "shared"
    imports = [os.path.basename(str(i)) for i in runtime.get("imports") or []]
    modules = runtime.get("modules") or []
    if runtime.get("tag") != name:
        raise SystemExit(f"{name}: runtime record is for {runtime.get('tag')!r}")
    if os.path.basename(str(runtime.get("engine", ""))) != "nostroma.exe":
        raise SystemExit(f"{name}: runtime engine is {runtime.get('engine')!r}")
    if runtime.get("mode") != mode:
        raise SystemExit(f"{name}: runtime mode is {runtime.get('mode')!r}, expected {mode}")
    if mode == "static":
        if any(i.lower().startswith("cudart") for i in imports):
            raise SystemExit(f"{name}: the engine lists a cudart import: {imports}")
        if modules:
            raise SystemExit(f"{name}: a cudart module is loaded: {modules}")
        print(f"{name}: no cudart import and no cudart module loaded (the recipe is static)")
    else:
        if os.path.basename(str(runtime.get("module", ""))) != "cudart64_12.dll":
            raise SystemExit(f"{name}: loaded module is {runtime.get('module')!r}")
        if os.path.basename(str(runtime.get("file", ""))) != "cudart64_12.dll":
            raise SystemExit(f"{name}: loaded file is {runtime.get('file')!r}")
        if "cudart64_12.dll" not in imports:
            raise SystemExit(f"{name}: the engine does not import cudart64_12.dll: {imports}")
        print(f"{name}: cudart64_12.dll from {runtime['file']}")

flat = []
for name in NAMES:
    measured = results[name]["measured"]
    prefill = results[name]["prefill"]
    if len(measured) != 3:
        raise SystemExit(f"{name}: expected 3 measured requests, found {len(measured)}")
    if prefill["finish_reason"] != "length":
        raise SystemExit(f"{name}: the prefill did not reach max_tokens=1")
    if prefill["input_tokens"] != measured[0]["input_tokens"]:
        raise SystemExit(f"{name}: the prefill and measured requests used different prompts")
    flat.extend(measured)

if len(flat) != 6:
    raise SystemExit(f"expected 6 measured requests, found {len(flat)}")

inputs = {r["input_tokens"] for r in flat}
if None in inputs or 0 in inputs or len(inputs) != 1:
    raise SystemExit(f"input_tokens differ or are missing: {inputs!r}")

cached = {r["cached_tokens"] for r in flat}
if None in cached or 0 in cached or len(cached) != 1:
    raise SystemExit(f"cached_tokens differ, are missing or are zero: {cached!r}")

if any(r["max_tokens"] != 128 for r in flat):
    raise SystemExit("a measured request did not ask for max_tokens=128")
if any(r["finish_reason"] != "length" for r in flat):
    raise SystemExit("a measured request did not reach max_tokens=128")
if any(r["ttft_s"] is None or r["ttft_s"] <= 0 for r in flat):
    raise SystemExit("a measured request has no TTFT")
if any(r["decode_tps"] is None or r["decode_tps"] <= 0 for r in flat):
    raise SystemExit("a measured request has no decode speed")
if any(r["total_s"] is None or r["total_s"] <= 0 for r in flat):
    raise SystemExit("a measured request has no total time")

print(f"input_tokens={next(iter(inputs))}, cached_tokens={next(iter(cached))}")
for name in NAMES:
    measured = results[name]["measured"]
    for key, unit in (("ttft_s", "s"), ("decode_tps", "tok/s"), ("total_s", "s")):
        values = [r[key] for r in measured]
        print(f"{name} {key}: median {statistics.median(values):.4f} {unit} [{min(values):.4f}, {max(values):.4f}]")
print("pair checks ok")
```

Run it once after both packages:

```powershell
& "$repo\.venv\Scripts\python.exe" "$env:TEMP\nostroma_pair_verify.py"
```

It must print `pair checks ok`. If it raises, the pair is invalid. Do not drop a repetition, do not edit a result
file, and do not compare a cold run with a warm one.

## What to report

Run the verifier and use the medians and ranges it prints. Do not fill the table if it did not print
`pair checks ok`. TTFT is the time from request dispatch to the first nonempty `reasoning_content` or `content` delta.
Decode speed is
`timings.predicted_n / (timings.predicted_ms / 1000)`. Total time is dispatch to the end of the stream.

| Package | Runtime | Input tokens | Cached tokens | TTFT (s) | Decode (tok/s) | Total (s) | Finish |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| CUDA 13, `sm_120` | static (recipe), no cudart import | | | | | | `length` |
| CUDA 12, `sm_120` | `cudart64_12.dll` | | | | | | `length` |

Write the same input and cached counts in both rows. If they are not the same, write that the run is invalid and do
not fill in a comparison.

The result is a warm comparison on this one card. It says nothing about cold starts, long prompts or other hardware.
A CUDA 12 run that compiles and passes this short check but has not been tried on a long prompt is reported exactly
that way; the repository's warning about CUDA 12.8 on long prompts still stands.

## The same pair on Linux

The Linux packages go through the same warm-up, prefill and three-repetition steps, the same fixed request and the
same `cached_tokens` checks; only the runtime check and the commands change. The Linux engine links the CUDA runtime
statically by default, the CMake default, so its `DT_NEEDED` names no cudart and the package carries no `libcudart`
file: that is the recipe's default build. `packaging/build_cuda_linux.sh` links it shared only with
`NOSTROMA_CUDA_RUNTIME_SHARED=1`, and then `DT_NEEDED` names `libcudart.so.13` (13.0) or `libcudart.so.12` (12.9)
and `packaging/collect_libs.py` copies that library with the others. The engine is `nostroma`, not `nostroma.exe`, and
it finds its libraries through the package's `RUNPATH` `$ORIGIN`.

```bash
repo=$HOME/Nostroma_Ai
base=$repo/nostroma-iq3_s.json
p12=$repo/out-engine-cuda12/0.1.62-linux-x86_64-cuda-cuda12
p13=$repo/out-engine-cuda13/0.1.62-linux-x86_64-cuda-cuda13
engine12=$p12/nostroma
engine13=$p13/nostroma
lib12=$p12/libcudart.so.12
lib13=$p13/libcudart.so.13
cuobjdump=/usr/local/cuda/bin/cuobjdump
for p in "$engine12" "$engine13" "$lib12" "$lib13" "$base" "$cuobjdump"; do
    [ -e "$p" ] || { echo "missing: $p" >&2; exit 2; }
done
```

`libcudart.so.13` and `libcudart.so.12` are named here only for the shared variant: the check reads the engine's
`DT_NEEDED` and the process's own maps. A package built with the default (static) names no cudart and fails that loop,
which is the point; build it with `NOSTROMA_CUDA_RUNTIME_SHARED=1` when the question is the shared runtime.

Run one package at a time, with the same server, client and temporary config as on Windows, `.venv/bin/python` and
`serve/server.py`, then check the runtime while the server still runs:

```bash
tag=cuda13
case $tag in
    cuda13) pkg=$p13; wanted=libcudart.so.13; other=libcudart.so.12 ;;
    cuda12) pkg=$p12; wanted=libcudart.so.12; other=libcudart.so.13 ;;
    *) echo "unknown tag: $tag" >&2; exit 2 ;;
esac
[ -z "$(pgrep -x nostroma)" ] || { echo "close the engine that is already running" >&2; exit 2; }

assert_runtime() {
    package=$1
    wanted=$2
    other=$3
    engine=$package/nostroma
    pids=$(pgrep -x nostroma)
    [ "$(printf '%s\n' "$pids" | grep -c .)" -eq 1 ] || { echo "expected one engine: $pids" >&2; return 1; }
    pid=$pids
    [ "$(readlink -f "/proc/$pid/exe")" = "$(readlink -f "$engine")" ] ||
        { echo "engine is /proc/$pid/exe" >&2; return 1; }
    readelf -d "$engine" | grep NEEDED | grep -q "$wanted" || { echo "$engine lacks $wanted" >&2; return 1; }
    loaded=$(grep "$wanted" "/proc/$pid/maps" | awk '{print $NF}' | head -1)
    [ -n "$loaded" ] || { echo "$wanted is not loaded" >&2; return 1; }
    case $loaded in
        "$package"/*) ;;
        *) echo "$wanted is loaded from outside the package: $loaded" >&2; return 1 ;;
    esac
    if grep -q "$other" "/proc/$pid/maps"; then
        echo "$other is loaded beside $wanted" >&2
        return 1
    fi
    printf '{"tag":"%s","mode":"shared","wanted":"%s","file":"%s","import":"%s"}\n' \
        "$tag" "$wanted" "$loaded" "$wanted" > "${TMPDIR:-/tmp}/nostroma-pair-$tag-cudart.json"
}
assert_runtime "$pkg" "$wanted" "$other"
```

The request checks are the same `nostroma_pair_verify.py`, except its runtime lines: on Linux read the record this
block wrote, which has `mode`, `wanted`, `file` and `import`. The block below reads only the shared variant, so build
both packages with `NOSTROMA_CUDA_RUNTIME_SHARED=1` for it; without that variable the loop above stops on the missing
`libcudart`, which is the default (static):

```bash
python3 - <<'PY'
import json, os, sys
for name in ("cuda13", "cuda12"):
    path = os.path.join(os.environ.get("TMPDIR", "/tmp"), f"nostroma-pair-{name}-cudart.json")
    with open(path, encoding="utf-8") as f:
        r = json.load(f)
    wanted = "libcudart.so.13" if name == "cuda13" else "libcudart.so.12"
    if r.get("tag") != name or r.get("mode") != "shared" or r.get("wanted") != wanted:
        sys.exit(f"{name}: record is {r!r}")
    if os.path.basename(str(r.get("file", ""))) != wanted:
        sys.exit(f"{name}: loaded file is {r.get('file')!r}")
    if r.get("import") != wanted:
        sys.exit(f"{name}: the import is {r.get('import')!r}")
    print(f"{name}: {wanted} loaded and imported")
PY
```

The same `--spec 4`, `--kv int8` and the same warm-up, prefill and three repetitions apply, and the numbers go in
the same table, with `libcudart.so.13` and `libcudart.so.12` in the runtime column for the shared variant, and `static`
for the default one. No Linux package was built or measured here, so this file still carries no Linux number.
