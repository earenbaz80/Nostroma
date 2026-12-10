"""Turn text into the id files the engine's tap run needs (--tokens / --spec-oracle / --spec-follow).

    python tools/dflash2/train/mk_ids.py <out-dir> <tokens> <file-or-folder> [<file-or-folder> ...]

Writes `<out-dir>/first.ids` (one id: the run's prompt), `<out-dir>/rest.ids` (the text after it, comma separated) and
`<out-dir>/text.txt` (what went in, for the record). The tokenizer is the model pack's own (`tokenizer/` beside the pack),
the same one the server uses. The corpus is cut at `tokens` ids on a file boundary, never inside a file.
"""
import json
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(REPO / "tools"))
import nostroma_tokenizer as ST  # noqa: E402

TEXT_SUFFIXES = (".md", ".py", ".mjs", ".ts", ".tsx", ".js", ".cpp", ".hpp", ".h", ".cu", ".json", ".txt", ".jinja", ".sh", ".ps1")


def load_tokenizer(pack: Path) -> "ST.Tokenizer":
    tok_dir = pack / "tokenizer"
    vocab = json.loads((tok_dir / "vocab.json").read_text(encoding="utf-8"))
    tokens = [None] * len(vocab)
    for t, i in vocab.items():
        tokens[i] = t
    merges = (tok_dir / "merges.txt").read_text(encoding="utf-8").split("\n")
    types = json.loads((tok_dir / "token_type.json").read_text(encoding="utf-8"))
    return ST.Tokenizer(tokens, merges, types)


def collect(paths, min_bytes=2000, max_file_bytes=120_000):
    """Every text file under the given paths, in a stable order: docs first, then code."""
    found = []
    for p in paths:
        p = Path(p)
        files = [p] if p.is_file() else [q for q in p.rglob("*") if q.is_file()]
        for q in sorted(files, key=lambda x: str(x).lower()):
            if q.suffix.lower() not in TEXT_SUFFIXES:
                continue
            try:
                size = q.stat().st_size
            except OSError:
                continue
            if size < min_bytes or size > max_file_bytes:
                continue
            found.append(q)
    return found


def main():
    if len(sys.argv) < 4:
        sys.exit(__doc__)
    out, want = Path(sys.argv[1]), int(sys.argv[2])
    pack = Path(sys.argv[3])
    if not (pack / "tokenizer").is_dir():
        pack = pack.parent
    if not (pack / "tokenizer").is_dir():
        sys.exit("%s has no tokenizer folder" % pack)
    tok = load_tokenizer(pack)
    files = collect(sys.argv[4:] or [REPO / "docs", REPO / "packaging"])
    ids, used = [], []
    for q in files:
        try:
            text = q.read_text(encoding="utf-8", errors="ignore")
        except OSError:
            continue
        piece = tok.encode(text, parse_special=False)
        if len(ids) + len(piece) > want:
            piece = piece[: want - len(ids)]
        ids.extend(piece)
        used.append(q)
        if len(ids) >= want:
            break
    if len(ids) < want:
        sys.stderr.write("only %d ids from %d files\n" % (len(ids), len(used)))
    if len(ids) < 8:
        sys.exit("not enough text")
    out.mkdir(parents=True, exist_ok=True)
    (out / "first.ids").write_text(str(ids[0]), encoding="utf-8")
    (out / "rest.ids").write_text(",".join(str(i) for i in ids[1:]), encoding="utf-8")
    (out / "text.txt").write_text("\n".join(str(q) for q in used), encoding="utf-8")
    print("%s: %d ids from %d files (first %d, rest %d)" % (out, len(ids), len(used), 1, len(ids) - 1))


if __name__ == "__main__":
    main()
