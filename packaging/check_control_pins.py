"""Check that a packaged Control carries the drafter pins the working tree ships (release tool, not shipped).

    python packaging/check_control_pins.py RELEASE/control/nostroma-control-0.1.62-windows-x86_64.zip
    python packaging/check_control_pins.py RELEASE/control/nostroma-control-0.1.62-linux-x86_64.tar.gz ...

A Control built before 10ce359c has the old pins (4df2e5ab / 34ca17fe); the feed then lists the new packs, the
client refuses them and setup falls back to the stock drafter without a word. Exit 1 on any archive that does not
carry both current pins. `drafting.py` is read as text and parsed, never imported or run from the archive.
"""
import argparse
import ast
import sys
import tarfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from nostroma_control import drafting  # noqa: E402

MEMBER = "nostroma_control/drafting.py"
WANT = {"TUNED_SHA256": drafting.TUNED_SHA256, "TUNED_BF16_SHA256": drafting.TUNED_BF16_SHA256}


def source(path: Path) -> str:
    if path.suffix.lower() == ".zip":
        with zipfile.ZipFile(path) as archive:
            return archive.read(MEMBER).decode("utf-8")
    with tarfile.open(path) as archive:
        stream = archive.extractfile(MEMBER)
        if stream is None:
            raise KeyError(f"{MEMBER} is not in the archive")
        return stream.read().decode("utf-8")


def pins(text: str) -> dict[str, str]:
    found = {}
    for node in ast.parse(text).body:
        if (isinstance(node, ast.Assign) and len(node.targets) == 1 and isinstance(node.targets[0], ast.Name)
                and node.targets[0].id in WANT):
            found[node.targets[0].id] = ast.literal_eval(node.value)
    return found


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("archives", nargs="+", type=Path, help="packaged Control .zip or .tar.gz")
    args = ap.parse_args()

    fails = 0
    for path in args.archives:
        try:
            found = pins(source(path))
        except Exception as exc:  # noqa: BLE001 - an unreadable archive is the answer
            print(f"FAIL {path}: {exc}")
            fails += 1
            continue
        for key, want in WANT.items():
            got = found.get(key)
            ok = got == want
            print(("PASS " if ok else "FAIL ") + f"{path.name}: {key} = {str(got)[:16]}")
            fails += 0 if ok else 1

    print(f"\n{len(args.archives)} archive(s): {'all pins are current' if not fails else f'{fails} FAIL'}")
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(main())
