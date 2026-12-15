#!/usr/bin/env python3
"""Write the measured speed tables from the saved benchmark runs.

    python tools/speed_tables.py           write README.md and docs/DETAILS.md
    python tools/speed_tables.py --check   fail when a page and the runs disagree

The values come from the engines' own matrix.json files, never from a typed table:
the current 0.1.26 run for 1K-128K, the 0.1.22 and 0.1.14 runs for the 262K column
that was not measured again, and the Coder run for its 262K values.  A page carries a
managed block between two markers; the generator replaces only that block.  Standard
library only.
"""
import argparse
from decimal import Decimal, ROUND_HALF_UP
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

CURRENT = "bench/results/2026-09-29-speed-0126/matrix.json"
PROMPT_262K = {
    "Q2_0": {"path": "bench/results/2026-09-29-speed-0122/matrix.json", "mark": "\u2020"},
    "IQ2_XS": {"path": "bench/results/2026-09-29-speed-0122/matrix.json", "mark": "*\u2020"},
    "Coder": {"path": "bench/results/2026-09-28-coder/matrix.json", "mark": "**"},
}
OUTPUT_262K = {
    "Q2_0": {"path": "bench/results/2026-09-28-speed-0114/matrix.json", "mark": "\u2020"},
    "IQ2_XS": {"path": "bench/results/2026-09-28-speed-0114/matrix.json", "mark": "\u2020"},
    "Coder": {"path": "bench/results/2026-09-28-coder/matrix.json", "mark": "\u2020"},
}

MODELS = ("Q2_0", "IQ2_XS", "IQ3_XXS", "IQ3_S", "Coder")
TIERS = ("1k", "4k", "32k", "64k", "128k", "262k")
CURRENT_TIERS = TIERS[:-1]
DISPLAY = {"Q2_0": "Q2_0", "IQ2_XS": "IQ2_XS", "IQ3_XXS": "IQ3_XXS", "IQ3_S": "IQ3_S", "Coder": "Coder"}

MARKERS = {
    "prompt": ("<!-- speed:prompt:begin -->", "<!-- speed:prompt:end -->"),
    "output": ("<!-- speed:output:begin -->", "<!-- speed:output:end -->"),
    "readme": ("<!-- speed:readme:begin -->", "<!-- speed:readme:end -->"),
}

PAGES = {
    "prompt": "docs/DETAILS.md",
    "output": "docs/DETAILS.md",
    "readme": "README.md",
}


def model_key(name):
    """CODER and Coder are the same row; every other name is kept."""
    return "Coder" if str(name).strip().lower() == "coder" else str(name).strip()


def load_matrix(path):
    """Rows by (model, tier); a failed run is not a measurement and is refused."""
    try:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
    except FileNotFoundError:
        raise SystemExit("speed tables: %s is missing" % path)
    except (OSError, ValueError) as e:
        raise SystemExit("speed tables: could not read %s: %s" % (path, e))
    if not isinstance(data, list) or not data:
        raise SystemExit("speed tables: %s holds no runs" % path)
    rows = {}
    for row in data:
        if not isinstance(row, dict):
            continue
        if row.get("exit") not in (0, None):
            continue
        model, tier = model_key(row.get("model")), str(row.get("tier", "")).lower()
        if model not in MODELS or tier not in TIERS:
            continue
        prefill, decode = row.get("prefill_tok_s"), row.get("decode_tok_s")
        if not isinstance(prefill, (int, float)) or not isinstance(decode, (int, float)):
            continue
        rows[(model, tier)] = (float(prefill), float(decode))
    if not rows:
        raise SystemExit("speed tables: %s holds no usable run" % path)
    return rows


def load_current(root):
    path = os.path.join(root, CURRENT)
    rows = load_matrix(path)
    for model in MODELS:
        for tier in CURRENT_TIERS:
            if (model, tier) not in rows:
                raise SystemExit("speed tables: %s has no %s %s run" % (CURRENT, model, tier))
    return rows


def history_rows(root, history, tier):
    rows = {}
    for model, source in history.items():
        measured = load_matrix(os.path.join(root, source["path"]))
        key = (model, tier)
        if key not in measured:
            raise SystemExit("speed tables: %s has no %s %s run" % (source["path"], model, tier))
        rows[key] = measured[key]
    return rows


def whole(value):
    return format(int(Decimal(str(value)).quantize(Decimal("1"), rounding=ROUND_HALF_UP)), ",")


def tenth(value):
    return format(Decimal(str(value)).quantize(Decimal("0.1"), rounding=ROUND_HALF_UP), "f")


def cell(value, mark=""):
    return "-" if value is None else whole(value) + mark


def decimal_cell(value, mark=""):
    return "-" if value is None else tenth(value) + mark


def table_prompt(rows, history):
    lines = ["| Model | 1K | 4K | 32K | 64K | 128K | 262K |",
             "| --- | ---: | ---: | ---: | ---: | ---: | ---: |"]
    marks = {model: source.get("mark", "") for model, source in history.items()}
    for model in MODELS:
        cells = [cell(rows.get((model, tier), (None, None))[0]) for tier in CURRENT_TIERS]
        cells.append(cell(rows.get((model, "262k"), (None, None))[0], marks.get(model, "")))
        lines.append("| **%s** | %s |" % (DISPLAY[model], " | ".join(cells)))
    lines += ["",
              "\u2020 not measured again since 0.1.22. \\* measured with images on (the image encoder's VRAM reserve leaves fewer experts",
              "cached). \\*\\* not measured again since 0.1.14."]
    return "\n".join(lines)


def table_output(rows):
    lines = ["| Model | 1K | 4K | 32K | 64K | 128K | 262K |",
             "| --- | ---: | ---: | ---: | ---: | ---: | ---: |"]
    marks = {model: source.get("mark", "") for model, source in OUTPUT_262K.items()}
    for model in MODELS:
        cells = [decimal_cell(rows.get((model, tier), (None, None))[1]) for tier in CURRENT_TIERS]
        cells.append(decimal_cell(rows.get((model, "262k"), (None, None))[1], marks.get(model, "")))
        lines.append("| **%s** | %s |" % (DISPLAY[model], " | ".join(cells)))
    lines += ["",
              "\u2020 not measured again since 0.1.14. Raw data: `bench/results/2026-09-29-speed-0126`.",
              "Tables built by `python tools/speed_tables.py`; `--check` fails when a page and these runs disagree."]
    return "\n".join(lines)


def table_readme(rows):
    lines = ["| Size | Reads a 32K prompt (tokens/s) | Reads a 128K prompt (tokens/s) | Writes a short answer (tokens/s) | Writes at 128K (tokens/s) |",
             "| --- | ---: | ---: | ---: | ---: |"]
    for model in MODELS:
        prefill_32 = rows.get((model, "32k"), (None, None))[0]
        prefill_128 = rows.get((model, "128k"), (None, None))[0]
        decode_short = rows.get((model, "1k"), (None, None))[1]
        decode_128 = rows.get((model, "128k"), (None, None))[1]
        lines.append("| %s | %s | %s | %s | %s |" % (
            DISPLAY[model], cell(prefill_32), cell(prefill_128), decimal_cell(decode_short), decimal_cell(decode_128)))
    return "\n".join(lines)


def tables(root):
    current = load_current(root)
    prompt_262 = history_rows(root, PROMPT_262K, "262k")
    output_262 = history_rows(root, OUTPUT_262K, "262k")
    prompt_rows = dict(current)
    prompt_rows.update(prompt_262)
    output_rows = dict(current)
    output_rows.update(output_262)
    return {
        "prompt": table_prompt(prompt_rows, PROMPT_262K),
        "output": table_output(output_rows),
        "readme": table_readme(current),
    }


def read_page(path):
    with open(path, encoding="utf-8", newline="") as f:
        return f.read()


def newline_of(text):
    return "\r\n" if "\r\n" in text else "\n"


def block_of(text, kind):
    begin, end = MARKERS[kind]
    if text.count(begin) != 1 or text.count(end) != 1:
        return None
    start = text.index(begin) + len(begin)
    stop = text.index(end)
    if stop < start:
        return None
    return text[start:stop].replace("\r\n", "\n").strip("\n")


def replace_block(text, kind, content):
    begin, end = MARKERS[kind]
    if text.count(begin) != 1 or text.count(end) != 1:
        raise ValueError("%s markers are missing or repeated" % kind)
    start = text.index(begin) + len(begin)
    stop = text.index(end)
    if stop < start:
        raise ValueError("%s markers are in the wrong order" % kind)
    newline = newline_of(text)
    body = content.replace("\r\n", "\n").replace("\n", newline).rstrip("\r\n")
    return text[:start] + newline + body + newline + text[stop:]


def check_pages(root=ROOT):
    """A list of what disagrees; empty when every page matches the runs."""
    try:
        want = tables(root)
    except SystemExit as e:
        return [str(e)]
    problems = []
    for kind, rel in PAGES.items():
        path = os.path.join(root, rel)
        try:
            text = read_page(path)
        except FileNotFoundError:
            problems.append("%s is missing" % rel)
            continue
        except OSError as e:
            problems.append("%s could not be read: %s" % (rel, e))
            continue
        got = block_of(text, kind)
        if got is None:
            problems.append("%s: the %s block markers are missing or repeated" % (rel, kind))
        elif got != want[kind].strip("\r\n"):
            problems.append("%s: the %s speed block is out of date" % (rel, kind))
    return problems


def write_pages(root=ROOT):
    want = tables(root)
    for kind, rel in PAGES.items():
        path = os.path.join(root, rel)
        text = read_page(path)
        try:
            next_text = replace_block(text, kind, want[kind])
        except ValueError as e:
            raise SystemExit("speed tables: %s: %s" % (rel, e))
        with open(path, "w", encoding="utf-8", newline="") as f:
            f.write(next_text)
        print("wrote %s (%s)" % (rel, kind))


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--check", action="store_true", help="fail when a page and the saved runs disagree")
    ap.add_argument("--root", default=ROOT, help=argparse.SUPPRESS)
    args = ap.parse_args(argv)
    if args.check:
        problems = check_pages(args.root)
        if problems:
            for problem in problems:
                print("FAIL " + problem)
            print("speed tables: run python tools/speed_tables.py")
            return 1
        print("speed tables: ok")
        return 0
    write_pages(args.root)
    return 0


if __name__ == "__main__":
    sys.exit(main())
