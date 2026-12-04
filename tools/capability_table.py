#!/usr/bin/env python3
"""The capability table: what each model family runs on, per kind of hardware.

    python tools/capability_table.py --check     fail when a page or the table disagrees with the data
    python tools/capability_table.py --write     rebuild docs/CAPABILITIES.md and the summaries in the other pages

Inputs: docs/data/capabilities.json (what the docs commit to) and docs/data/release.json (the packages in the release).  The
"packaged" column is read from the release's package names, never typed.  Checks:
  * a family marked "yes" or "untested" on some hardware has a package for it in the release, and one marked "no" has none;
  * every package of a family lands in a column of the table;
  * docs/CAPABILITIES.md and every `<!-- cap:... -->` block in AI_SETUP and AI_REFERENCE are what the
    generator would write (so a page cannot keep a sentence the table contradicts).
Block syntax in a page:  <!-- cap:summary:FAMILY -->text<!-- /cap -->   <!-- cap:cell:FAMILY:COLUMN -->text<!-- /cap -->
Standard library only.
"""
import argparse
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import doc_pages  # noqa: E402

ROOT = doc_pages.ROOT
DATA = os.path.join(ROOT, "docs", "data", "capabilities.json")
RELEASE = os.path.join(ROOT, "docs", "data", "release.json")
OUT = "docs/CAPABILITIES.md"
PAGES = ["docs/AI_SETUP.md", "docs/AI_REFERENCE.md"]

ASSET_RE = re.compile(r"^nostroma-(engine|dsv41)-(\d+(?:\.\d+)*)-(windows|linux|macos)-(x86_64|aarch64|arm64)-(cuda|hip|sycl|metal)(?:-(.+?))?\.(?:tar\.gz|zip)$")
COLUMN_OF = {("windows", "cuda"): "nvidia_win", ("linux", "cuda", "x86_64"): "nvidia_linux", ("linux", "cuda", "aarch64"): "nvidia_spark",
             ("windows", "hip"): "amd_win", ("linux", "hip"): "amd_linux", ("linux", "sycl"): "intel_linux", ("macos", "metal"): "mac"}
PKG_RE = re.compile(r"^nostroma-(control|dsv41|engine)-(\d+(?:\.\d+)*)-(.+?)\.(?:tar\.gz|zip)$")
KIND_WORDS = {"control": "Control", "dsv41": "DeepSeek engines", "engine": "engines"}
MARK_RE = re.compile(r"<!-- cap:(\S+?) -->(.*?)<!-- /cap -->", re.S)
STATUS_WORD = {"yes": "supported", "untested": "package present, untested", "no": "does not run"}
FIT_HEADING = "## What fits on the card in front of you"
MEM_MARK_RE = re.compile(r"<!-- mem:(\S+?) -->(.*?)<!-- /mem -->", re.S)
MEM_PAGES = ["docs/MODELS.md"]


def read_json(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def column_for(os_name, arch, backend):
    return COLUMN_OF.get((os_name, backend, arch)) or COLUMN_OF.get((os_name, backend))


def packages(release, family):
    """column id -> sorted list of 'variant' strings for the family's packages in the release."""
    found = {}
    wanted = family.get("backends")
    for name in release["assets"]:
        if not name.startswith(family["asset_prefix"]):
            continue
        m = ASSET_RE.match(name)
        if not m:
            continue
        kind, ver, os_name, arch, backend, variant = m.groups()
        if wanted and backend not in wanted:
            continue
        col = column_for(os_name, arch, backend)
        found.setdefault(col, []).append((backend + ("-" + variant if variant else ""), ver))
    return {c: sorted(v) for c, v in found.items()}


def validate(cap, release):
    problems = []
    ids = [c["id"] for c in cap["columns"]]
    problems += validate_memory(cap)
    for fam in cap["families"]:
        pk = packages(release, fam)
        for col in pk:
            if col not in ids:
                problems.append("%s: a package lands in column %r, which the table does not have" % (fam["id"], col))
        for col in ids:
            cell = fam["cells"].get(col)
            if cell is None:
                problems.append("%s: no cell for %s" % (fam["id"], col))
                continue
            has = bool(pk.get(col))
            if cell["supported"] in ("yes", "untested") and not has:
                problems.append("%s on %s is marked %s but the release has no package for it" % (fam["id"], col, cell["supported"]))
            if cell["supported"] == "no" and has:
                problems.append("%s on %s is marked 'no' but the release has a package for it (%s)" % (fam["id"], col, ", ".join(v for v, _ in pk[col])))
            if cell["supported"] not in STATUS_WORD:
                problems.append("%s on %s: unknown status %r" % (fam["id"], col, cell["supported"]))
    return problems


def validate_memory(cap):
    """The published model sizes behind the card table: every family, once, with a positive figure."""
    problems = []
    memory = cap.get("memory")
    if not isinstance(memory, dict):
        return ["the capability data has no memory section for the card table"]
    if not memory.get("source"):
        problems.append("the card table has no published source")
    headroom = memory.get("os_headroom_gb")
    if not isinstance(headroom, (int, float)) or headroom <= 0:
        problems.append("the card table needs a positive OS headroom in GB")
    for key in ("card_memory_gb", "system_memory_gb"):
        tiers = memory.get(key)
        if not isinstance(tiers, list) or not tiers:
            problems.append("the card table has no %s" % key)
        elif any(not isinstance(v, (int, float)) or v <= 0 for v in tiers):
            problems.append("the card table has a non-positive %s" % key)
    families = memory.get("families") if isinstance(memory.get("families"), dict) else {}
    known = {f["id"] for f in cap["families"]}
    for extra in sorted(set(families) - known):
        problems.append("the card table names %r, which is not a model family" % extra)
    for fam in cap["families"]:
        detail = families.get(fam["id"])
        if not isinstance(detail, dict):
            problems.append("the card table has no sizes for %s" % fam["id"])
            continue
        if detail.get("kind") not in ("model-plus-os", "planned-ram"):
            problems.append("%s: the card table has an unknown memory kind %r" % (fam["id"], detail.get("kind")))
        if not detail.get("source"):
            problems.append("%s: the card table has no published source" % fam["id"])
        sizes = detail.get("sizes")
        if not isinstance(sizes, list) or not sizes:
            problems.append("%s: the card table has no sizes" % fam["id"])
            continue
        names = [s.get("name") for s in sizes]
        if any(not n for n in names):
            problems.append("%s: a card table size has no name" % fam["id"])
        if len(set(names)) != len(names):
            problems.append("%s: a card table size is named twice" % fam["id"])
        for size in sizes:
            if not isinstance(size.get("memory_gb"), (int, float)) or size["memory_gb"] <= 0:
                problems.append("%s: %s needs a positive memory figure" % (fam["id"], size.get("name") or "a size"))
            if detail["kind"] == "model-plus-os" and not (size.get("speed") and size.get("quality")):
                problems.append("%s: %s needs a speed and a quality word" % (fam["id"], size.get("name") or "a size"))
            if detail["kind"] == "planned-ram":
                if not isinstance(size.get("file_gb"), (int, float)) or size["file_gb"] <= 0:
                    problems.append("%s: %s needs a positive file size" % (fam["id"], size.get("name") or "a size"))
                if not size.get("plain"):
                    problems.append("%s: %s needs a plain description" % (fam["id"], size.get("name") or "a size"))
    return problems


def fit_sizes(cap, family_id, card_gb, system_gb):
    """The published sizes that fit when the card and the system memory together cover the model."""
    memory = cap["memory"]
    detail = memory["families"][family_id]
    available = card_gb + system_gb
    out = []
    for size in detail["sizes"]:
        needed = size["memory_gb"]
        if detail["kind"] == "model-plus-os":
            needed += memory["os_headroom_gb"]
        if available >= needed:
            out.append(size["name"])
    return out


def fit_cell(cap, family_id, card_gb, system_gb):
    sizes = fit_sizes(cap, family_id, card_gb, system_gb)
    if len(sizes) == len(cap["memory"]["families"][family_id]["sizes"]):
        return "all"
    return ", ".join(sizes) or "none"


def fit_table(cap):
    memory = cap["memory"]
    families = {f["id"]: f for f in cap["families"]}
    out = [FIT_HEADING, "",
           "The rows are the graphics card's memory. A cell lists the sizes that fit when the card and the system memory "
           "together hold at least the model's published figure plus %g GB for the OS (for a family published as RAM setup "
           "plans, that figure is the plan itself). These are estimates from the published numbers, not a new measurement: "
           "a context and buffers may still not fit. Source: [MODELS.md](%s)." %
           (memory["os_headroom_gb"], memory["source"]), ""]
    for system in memory["system_memory_gb"]:
        out += ["### With %g GB of system memory" % system, "",
                "| Card memory | " + " | ".join(families[fid]["name"] for fid in ("qwen38", "qwen36")) + " |",
                "| ---: | --- | --- |"]
        for card in memory["card_memory_gb"]:
            out.append("| %g GB | %s | %s |" % (card, fit_cell(cap, "qwen38", card, system),
                                               fit_cell(cap, "qwen36", card, system)))
        out.append("")
    return "\n".join(out)


def mem_table(cap, key):
    """The two tables in MODELS.md, written from the same size data as the card table."""
    detail = cap["memory"]["families"][key]
    if detail["kind"] == "model-plus-os":
        out = ["| Size | RAM + VRAM for the model | Speed | Quality |",
               "| --- | ---: | --- | --- |"]
        for size in detail["sizes"]:
            out.append("| %s | %g GB | %s | %s |" % (size["name"], size["memory_gb"], size["speed"], size["quality"]))
        return "\n".join(out)
    out = ["| Size | File | RAM setup plans for | In plain words |",
           "| --- | ---: | ---: | --- |"]
    for size in detail["sizes"]:
        out.append("| **%s** | %g GB | %g GB | %s |" %
                   (size["name"], size["file_gb"], size["memory_gb"], size["plain"]))
    return "\n".join(out)


def mem_block(cap, key):
    parts = key.split(":")
    if parts[0] == "table" and parts[1] in cap["memory"]["families"]:
        return mem_table(cap, parts[1])
    raise KeyError(key)


def render_memory(cap, text):
    newline = "\r\n" if "\r\n" in text else "\n"

    def block(match):
        body = mem_block(cap, match.group(1)).replace("\n", newline)
        return "<!-- mem:%s -->%s<!-- /mem -->" % (match.group(1), body)

    return MEM_MARK_RE.sub(block, text)


def carried(release):
    """version -> kind -> platforms of the packages in the asset list that are not at the release's Control / engine version
    (a package carried over from an earlier release unchanged)."""
    out = {}
    for name in release["assets"]:
        m = PKG_RE.match(name)
        if m and m.group(2) != release["control_version" if m.group(1) == "control" else "engine_version"]:
            out.setdefault(m.group(2), {}).setdefault(m.group(1), []).append(m.group(3))
    return out


def versions_line(release):
    c, e = release["control_version"], release["engine_version"]
    if c == e or c.startswith(e + "."):                     # one version (a Control-only hotfix part counts as the same build)
        s = "App and Terminal %s, Control and engines %s" % (release["product_version"], e)
    else:                                                   # 0.2.15: Control 0.1.61 with the 0.1.60 engines of v0.2.14
        s = "App and Terminal %s, Control %s, engines %s" % (release["product_version"], c, e)
    for ver, kinds in sorted(carried(release).items()):
        s += "; these packages stay at %s: %s" % (ver, "; ".join("%s %s" % (KIND_WORDS[k], ", ".join(sorted(p)))
                                                                for k, p in sorted(kinds.items())))
    return s + ". App, Control and engine versions differ on purpose."


def label(cap, col):
    return next(c["label"] for c in cap["columns"] if c["id"] == col)


def cell_text(cap, fam, col):
    c = fam["cells"][col]
    if c["supported"] == "yes":
        return "runs" + (" (%s)" % c["hardware"] if c["hardware"] else "")
    if c["supported"] == "untested":
        return "package present, not tested"
    return "does not run"


def summary(cap, fam):
    yes = ["%s%s" % (label(cap, c["id"]), " (%s)" % fam["cells"][c["id"]]["hardware"] if fam["cells"][c["id"]]["hardware"] else "")
           for c in cap["columns"] if fam["cells"][c["id"]]["supported"] == "yes"]
    untested = [label(cap, c["id"]) for c in cap["columns"] if fam["cells"][c["id"]]["supported"] == "untested"]
    no = [label(cap, c["id"]) for c in cap["columns"] if fam["cells"][c["id"]]["supported"] == "no"]
    s = "%s runs in the desktop app and in the Terminal. Hardware: %s." % (fam["name"], "; ".join(yes))
    if untested:
        s += " Package present but not tested: %s." % ", ".join(untested)
    if no:
        s += " Does not run on: %s." % ", ".join(no)
    return s + " Per-hardware limits and measurements: [CAPABILITIES.md](CAPABILITIES.md#%s)." % fam["id"]


def block(cap, release, key):
    parts = key.split(":")
    fams = {f["id"]: f for f in cap["families"]}
    if parts[0] == "summary":
        return summary(cap, fams[parts[1]])
    if parts[0] == "cell":
        return cell_text(cap, fams[parts[1]], parts[2])
    raise KeyError(key)


def page(cap, release):
    cols = cap["columns"]
    out = ["# Which model runs on which hardware", "",
           "This page is built by `tools/capability_table.py` from [docs/data/capabilities.json](data/capabilities.json) and the package names of release %s ([docs/data/release.json](data/release.json)). Do not edit it by hand." % release["tag"],
           "",
           "- **Packaged**: the engine packages in the release for that hardware. Read from the release's file names.",
           "- **Supported**: what these docs commit to. *untested* means a package exists and nothing is claimed.",
           "- **Measured**: where numbers for that combination are published. Empty means none are published; it does not mean the combination fails.",
           "",
           versions_line(release),
           "", "## At a glance", "",
           "| Model | " + " | ".join(c["label"] for c in cols) + " |",
           "| --- |" + " --- |" * len(cols)]
    for fam in cap["families"]:
        out.append("| [%s](#%s) | %s |" % (fam["name"], fam["id"], " | ".join(
            {"yes": "yes", "untested": "untested", "no": "no"}[fam["cells"][c["id"]]["supported"]] for c in cols)))
    out += ["", fit_table(cap)]
    for fam in cap["families"]:
        pk = packages(release, fam)
        out += ["", '<a id="%s"></a>' % fam["id"], "", "## " + fam["name"], "", "Model guide: [%s](%s)." % (fam["guide"].split("#")[0], fam["guide"]), "",
                "| Hardware | Packaged | Supported | Limits | Measured |", "| --- | --- | --- | --- | --- |"]
        for c in cols:
            cell = fam["cells"][c["id"]]
            packed = ", ".join("`%s`" % v for v, _ in pk.get(c["id"], [])) or "none"
            what = STATUS_WORD[cell["supported"]]
            if cell["hardware"]:
                what += ": " + cell["hardware"]
            out.append("| %s | %s | %s | %s | %s |" % (c["label"], packed, what, cell["limits"] or "-", cell["measured"] or "-"))
    return "\n".join(out) + "\n"


def read(rel_path):
    with open(os.path.join(ROOT, rel_path), encoding="utf-8", newline="") as f:
        return f.read()


def write_file(rel_path, text):
    with open(os.path.join(ROOT, rel_path), "w", encoding="utf-8", newline="") as f:
        f.write(text)


def render(cap, release, text):
    return MARK_RE.sub(lambda m: "<!-- cap:%s -->%s<!-- /cap -->" % (m.group(1), block(cap, release, m.group(1))), text)


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    g = ap.add_mutually_exclusive_group(required=True)
    g.add_argument("--check", action="store_true")
    g.add_argument("--write", action="store_true")
    args = ap.parse_args(argv)
    cap, release = read_json(DATA), read_json(RELEASE)
    problems = validate(cap, release)
    if args.write and not problems:
        write_file(OUT, page(cap, release))
        for p in PAGES:
            text = read(p)
            new = render(cap, release, text)
            if new != text:
                write_file(p, new)
        for p in MEM_PAGES:
            text = read(p)
            new = render_memory(cap, text)
            if new != text:
                write_file(p, new)
    if not problems:
        want = page(cap, release)
        if not os.path.exists(os.path.join(ROOT, OUT)) or read(OUT).replace("\r\n", "\n") != want:
            problems.append("%s is not what tools/capability_table.py would write (run --write)" % OUT)
        for p in PAGES:
            text = read(p)
            if not MARK_RE.search(text):
                problems.append("%s has no <!-- cap:... --> block" % p)
            elif render(cap, release, text) != text:
                problems.append("%s: a <!-- cap:... --> block is out of date (run --write)" % p)
        for p in MEM_PAGES:
            text = read(p)
            if not MEM_MARK_RE.search(text):
                problems.append("%s has no <!-- mem:... --> block" % p)
            elif render_memory(cap, text) != text:
                problems.append("%s: a <!-- mem:... --> block is out of date (run --write)" % p)
    for p in problems:
        print("FAIL " + p)
    print("capability table: %s" % ("%d problem(s)" % len(problems) if problems else "ok"))
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
