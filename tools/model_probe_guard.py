#!/usr/bin/env python3
"""A model probe may start only when no Nostroma engine is alive and the memory is free.

  python tools/model_probe_guard.py --vram-gib 15 --ram-gib 8
  python tools/model_probe_guard.py --vram-gib 15 --wait 300 --json

A live `nostroma.exe` (or a split/vision engine) is an immediate abort: a second engine changes every number and can
hang the machine.  The engine list is checked again at every memory poll, because one can start during the wait.  Low
RAM or VRAM is waited for, up to `--wait` seconds; then the check aborts.  Exit 0 only when a probe may start.

`--vram-gib` is per graphics card.  `--gpu` selects the cards (nvidia-smi numbers, comma separated; default: all
cards).  The tool is read-only: it never ends a process and never frees memory by itself.
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Iterable

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))


@dataclass(frozen=True)
class Engine:
    pid: int
    name: str
    command: str


@dataclass(frozen=True)
class Card:
    index: int
    name: str
    free_mib: int | None


@dataclass(frozen=True)
class Memory:
    ram_free_mib: int | None
    cards: tuple[Card, ...] = ()
    error: str = ""


def _is_engine_name(name: str) -> bool:
    """The engine executables a model probe must not share the machine with (the app's helpers included)."""
    n = (name or "").lower()
    return n in ("nostroma", "nostroma.exe") or n.startswith(("nostroma-split", "nostroma-vision"))


def _command(pid: int) -> str:
    try:
        import psutil
        return " ".join(psutil.Process(pid).cmdline())[:180]
    except Exception:  # noqa: BLE001 - the name and PID still make the abort useful
        return ""


def read_engines() -> list[Engine]:
    """Every live Nostroma engine, from psutil, else from tasklist/ps.  Raised errors are the caller's abort."""
    try:
        import psutil
    except ImportError:
        return _read_engines_os()
    found: list[Engine] = []
    for p in psutil.process_iter(["pid", "name"]):
        try:
            name = p.info.get("name") or ""
            if _is_engine_name(name):
                found.append(Engine(p.info["pid"], name, _command(p.info["pid"])))
        except (psutil.Error, OSError):
            continue
    return sorted(found, key=lambda e: e.pid)


def _read_engines_os() -> list[Engine]:
    """The fallback when psutil is not installed: tasklist on Windows, ps elsewhere."""
    found: list[Engine] = []
    try:
        if os.name == "nt":
            text = subprocess.run(["tasklist", "/FO", "CSV", "/NH"], capture_output=True, text=True,
                                  errors="replace", timeout=15).stdout
            for line in text.splitlines():
                parts = [p.strip('"') for p in line.split('","')]
                if len(parts) >= 2 and _is_engine_name(parts[0]) and parts[1].isdigit():
                    found.append(Engine(int(parts[1]), parts[0], _command(int(parts[1]))))
        else:
            text = subprocess.run(["ps", "-eo", "pid=,comm=,args="], capture_output=True, text=True,
                                  errors="replace", timeout=15).stdout
            for line in text.splitlines():
                pid, _, rest = line.strip().partition(" ")
                comm, _, args = rest.strip().partition(" ")
                if pid.isdigit() and _is_engine_name(comm):
                    found.append(Engine(int(pid), comm, args[:180]))
    except (OSError, subprocess.SubprocessError):
        pass
    return sorted(found, key=lambda e: e.pid)


def read_memory(gpu_indexes: Iterable[int] = ()) -> Memory:
    """Available RAM and free VRAM per selected card.  None means the number could not be read."""
    from nostroma_control import tune_machine
    wanted = sorted(set(gpu_indexes))
    mem = tune_machine.memory()
    ram = mem.get("available_mib")
    cards: list[Card] = []
    for raw in tune_machine.gpus():
        try:
            index = int(raw["index"])
            total, used = raw.get("vram_total_mib"), raw.get("vram_used_mib")
            free = None if total is None or used is None else max(0, int(total) - int(used))
            if wanted and index not in wanted:
                continue
            cards.append(Card(index, str(raw.get("name") or f"GPU {index}"), free))
        except (KeyError, TypeError, ValueError):
            continue
    if wanted:
        missing = [i for i in wanted if all(c.index != i for c in cards)]
        if missing:
            return Memory(ram, tuple(cards), "graphics card(s) not found: " + ", ".join(map(str, missing)))
    return Memory(ram, tuple(cards))


def engine_issues(engines: list[Engine]) -> list[str]:
    """The plain lines for a live engine, in the same words the first check uses."""
    return [f"Nostroma engine alive: pid {e.pid} {e.name}" + (f" — {e.command}" if e.command else "")
            for e in engines]


def memory_issues(memory: Memory, ram_min_mib: int, vram_min_mib: int) -> list[str]:
    """Everything that keeps a probe from starting now: low RAM, low VRAM, or a number this PC will not give."""
    out: list[str] = []
    if memory.error:
        out.append(memory.error)
    if ram_min_mib > 0:
        if memory.ram_free_mib is None:
            out.append("RAM: available memory could not be read")
        elif memory.ram_free_mib < ram_min_mib:
            out.append(f"RAM: {memory.ram_free_mib / 1024:.1f} GiB free < {ram_min_mib / 1024:.1f} GiB needed")
    if vram_min_mib > 0:
        if not memory.cards:
            out.append("VRAM: no readable graphics card")
        for card in memory.cards:
            if card.free_mib is None:
                out.append(f"GPU {card.index} ({card.name}): free VRAM could not be read")
            elif card.free_mib < vram_min_mib:
                out.append(f"GPU {card.index} ({card.name}): {card.free_mib / 1024:.1f} GiB free < "
                           f"{vram_min_mib / 1024:.1f} GiB needed")
    return out


def _describe(memory: Memory) -> str:
    parts = [f"RAM {memory.ram_free_mib / 1024:.1f} GiB free" if memory.ram_free_mib is not None else "RAM unknown"]
    for card in memory.cards:
        parts.append(f"GPU {card.index} {card.free_mib / 1024:.1f} GiB free" if card.free_mib is not None
                     else f"GPU {card.index} VRAM unknown")
    return "; ".join(parts)


def wait_for_memory(read: Callable[[], Memory], ram_min_mib: int, vram_min_mib: int, wait_s: float,
                    poll_s: float = 2.0, say: Callable[[str], None] = print, clock: Callable[[], float] = time.monotonic,
                    sleep: Callable[[float], None] = time.sleep,
                    read_engines: Callable[[], list[Engine]] | None = None) -> tuple[Memory, list[str], float, list[Engine]]:
    """Wait until the memory is enough or `wait_s` passes.  Each poll reads the memory and then checks for a live engine, so
    an OK is always after a process check.  Returns (last reading, problems, seconds waited, engines seen)."""
    started = clock()
    deadline = started + max(0.0, wait_s)
    last: list[str] = []
    said: list[str] | None = None
    memory = Memory(None)
    while True:
        memory = read()
        last = memory_issues(memory, ram_min_mib, vram_min_mib)
        if read_engines is not None:
            try:
                engines = read_engines()
            except Exception as e:  # noqa: BLE001 - an unknown process list is not a safe start
                return memory, [f"the process list could not be read: {e}"], clock() - started, []
            if engines:
                return memory, engine_issues(engines), clock() - started, engines
        if not last:
            return memory, [], clock() - started, []
        now = clock()
        if now >= deadline:
            return memory, last, now - started, []
        if last != said:
            say("[guard] waiting: " + "; ".join(last) + f" — {_describe(memory)}")
            said = last
        sleep(min(max(0.05, poll_s), max(0.05, deadline - now)))
    return memory, last, clock() - started, []


def run(*, ram_gib: float = 8.0, vram_gib: float = 4.0, gpu_indexes: Iterable[int] = (), wait_s: float = 120.0,
        poll_s: float = 2.0, read_engines_fn: Callable[[], list[Engine]] = read_engines,
        read_memory_fn: Callable[[Iterable[int]], Memory] = read_memory, say: Callable[[str], None] = print,
        clock: Callable[[], float] = time.monotonic, sleep: Callable[[float], None] = time.sleep,
        as_json: bool = False) -> int:
    ram_min = max(0, int(round(ram_gib * 1024)))
    vram_min = max(0, int(round(vram_gib * 1024)))
    engines: list[Engine] = []
    read_error = ""
    try:
        engines = read_engines_fn()
    except Exception as e:  # noqa: BLE001 - an unknown process list is not a safe start
        read_error = f"the process list could not be read: {e}"
    if engines or read_error:
        issues = engine_issues(engines) if engines else [read_error]
        if as_json:
            print(json.dumps({"ok": False, "engines": [e.__dict__ for e in engines], "issues": issues}, ensure_ascii=False))
        else:
            say("[guard] ABORT: a Nostroma engine is alive; stop it before a model probe" if engines else "[guard] ABORT")
            for issue in issues:
                say("[guard]   " + issue)
        return 1
    try:
        memory, issues, waited, engines = wait_for_memory(lambda: read_memory_fn(gpu_indexes), ram_min, vram_min, wait_s,
                                                          poll_s, say, clock, sleep, read_engines_fn)
    except Exception as e:  # noqa: BLE001 - an unreadable memory reading never lets a probe start
        memory, issues, waited, engines = Memory(None), [f"the memory could not be read: {e}"], 0.0, []
    if as_json:
        print(json.dumps({"ok": not issues, "engines": [e.__dict__ for e in engines], "ram_free_mib": memory.ram_free_mib,
                          "cards": [c.__dict__ for c in memory.cards], "issues": issues,
                          "waited_s": round(waited, 1)}, ensure_ascii=False))
    elif issues:
        say(f"[guard] ABORT after {waited:.0f} s: " + "; ".join(issues))
    else:
        say(f"[guard] OK after {waited:.0f} s: no Nostroma engine; " + _describe(memory))
    return 1 if issues else 0


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--ram-gib", type=float, default=8.0, help="available system RAM needed (default: 8)")
    ap.add_argument("--vram-gib", type=float, default=4.0,
                    help="free VRAM needed on each selected card (default: 4; use the model's need, e.g. 15)")
    ap.add_argument("--gpu", default="", help="nvidia-smi card numbers, comma separated (default: every card)")
    ap.add_argument("--wait", type=float, default=120.0, help="seconds to wait for the memory (default: 120)")
    ap.add_argument("--poll", type=float, default=2.0, help="seconds between readings (default: 2)")
    ap.add_argument("--json", action="store_true", help="one JSON line instead of the lines")
    a = ap.parse_args(argv)
    try:
        gpus = [int(x) for x in a.gpu.replace(" ", "").split(",") if x]
    except ValueError:
        ap.error("--gpu takes card numbers, e.g. 0 or 0,1")
    return run(ram_gib=a.ram_gib, vram_gib=a.vram_gib, gpu_indexes=gpus, wait_s=a.wait, poll_s=a.poll,
               as_json=a.json)


if __name__ == "__main__":
    sys.exit(main())
