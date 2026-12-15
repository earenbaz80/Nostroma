"""docs/media/make_figures.py - the README's "How does it work?" figures.

The figures are paper instruments, not screenshots: amber graph paper, a thin
frame, numbered notes, the N mark and IBM Plex Mono (embedded, SIL OFL 1.1).
Light and dark follow the reader's system setting.

    python docs/media/make_figures.py        # writes docs/media/how-it-works.svg and docs/media/guess-and-check.svg
"""
import base64
import random
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "docs" / "media"
FONT_400 = base64.b64encode((ROOT / "serve" / "web" / "fonts" / "IBMPlexMono-latin-400.woff2").read_bytes()).decode()
FONT_600 = base64.b64encode((ROOT / "serve" / "web" / "fonts" / "IBMPlexMono-latin-600.woff2").read_bytes()).decode()

CSS = """
@font-face{font-family:"IBM Plex Mono";src:url(data:font/woff2;base64,%s) format("woff2");font-weight:400}
@font-face{font-family:"IBM Plex Mono";src:url(data:font/woff2;base64,%s) format("woff2");font-weight:600}
text{font-family:"IBM Plex Mono",ui-monospace,"SF Mono",Consolas,monospace;fill:#2b1e0a}
.bg{fill:#f3e8d2}.grid-fill{fill:url(#paper-grid)}.grid-line{stroke:#e6d7b4;stroke-width:1}
.frame{fill:none;stroke:#2b1e0a;stroke-width:1}.hair{fill:none;stroke:#d7c39b;stroke-width:1}.rule{fill:none;stroke:#2b1e0a;stroke-width:1}
.ink{fill:#2b1e0a}.muted{fill:#6b5228}.quiet{fill:#7a5a2d}
.acc{fill:#8f5200;stroke:#8f5200}.acc-t{fill:#7a4400}.info{fill:#0a5b6b;stroke:#0a5b6b}.warn{fill:#7a5200;stroke:#7a5200}
.dan{fill:#9c2230;stroke:#9c2230}.on-acc{fill:#fff6e2}
.mark-ink{fill:#2b1e0a}.mark-accent{fill:#8f5200}
.dot{fill:#d7c39b}.dot-acc{fill:#8f5200}.node{fill:#8f5200}
.bar{fill:#e6d7b4}.bar-acc{fill:#8f5200}.bar-info{fill:#0a5b6b}.bar-warn{fill:#7a5200}
.code{fill:#14100a}.code-line{stroke:#3d2f19;fill:none}.code-ink{fill:#ffcf8f}.code-dim{fill:#d4ad72}
.code-acc{fill:#ffb000;stroke:#ffb000}.code-danger{fill:#ff8a98;stroke:#ff8a98}
.stamp{fill:none;stroke:#8f5200;stroke-width:2}
@media (prefers-color-scheme:dark){
text,.ink{fill:#ffe7c2}.bg{fill:#0b0803}.grid-line{stroke:#261e12}.frame{stroke:#ffe7c2}
.hair{stroke:#3d2f19}.rule{stroke:#ffe7c2}.muted{fill:#bf9555}.quiet{fill:#d0a45f}
.acc{fill:#ffb000;stroke:#ffb000}.acc-t{fill:#ffc34d}.info{fill:#5ad7ff;stroke:#5ad7ff}.warn{fill:#ffe14d;stroke:#ffe14d}
.dan{fill:#ff5a5a;stroke:#ff5a5a}.on-acc{fill:#1a1200}
.mark-ink{fill:#ffe7c2}.mark-accent{fill:#ffb000}
.dot{fill:#3d2f19}.dot-acc{fill:#ffb000}.node{fill:#ffb000}
.bar{fill:#3d2f19}.bar-acc{fill:#ffb000}.bar-info{fill:#5ad7ff}.bar-warn{fill:#ffe14d}
.code{fill:#060402}.code-line{stroke:#3d2f19}.stamp{stroke:#ffb000}
}
""" % (FONT_400, FONT_600)


def text(x, y, s, size=14, weight=400, cls="ink", anchor="start", spacing=None):
    extra = f' letter-spacing="{spacing}"' if spacing else ""
    return (f'<text x="{x}" y="{y}" font-size="{size}" font-weight="{weight}" class="{cls}" '
            f'text-anchor="{anchor}"{extra}>{s}</text>')


def rect(x, y, w, h, r=0, cls="hair"):
    return f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" class="{cls}"/>'


def line(x1, y1, x2, y2, cls="hair", width=1):
    return f'<line x1="{x1}" y1="{y1}" x2="{x2}" y2="{y2}" class="{cls}" stroke-width="{width}"/>'


def path(d, cls="hair", width=1):
    return f'<path d="{d}" class="{cls}" stroke-width="{width}" fill="none"/>'


def mark(x, y, height=44):
    """The Nostroma N: two solid bars and the amber diagonal."""
    scale = height / 36
    return (f'<g transform="translate({x} {y}) scale({scale:.4f})">'
            '<rect class="mark-ink" x="0" y="0" width="10" height="36"/>'
            '<rect class="mark-ink" x="30" y="0" width="10" height="36"/>'
            '<polygon class="mark-accent" points="10,0 18,0 30,36 22,36"/></g>')


def dots(x, y, cols, rows, step, lit, seed=1, radius=1.9):
    """A field of dots with a few lit experts."""
    rnd = random.Random(seed)
    on = set(rnd.sample(range(cols * rows), min(lit, cols * rows)))
    out = []
    for i in range(cols * rows):
        cx, cy = x + (i % cols) * step, y + (i // cols) * step
        out.append(f'<circle cx="{cx:.1f}" cy="{cy:.1f}" r="{radius}" class="{"dot-acc" if i in on else "dot"}"/>')
    return "".join(out)


def svg(w, h, body, title):
    defs = ('<defs><pattern id="paper-grid" width="32" height="32" patternUnits="userSpaceOnUse">'
            '<path class="grid-line" d="M 32 0 L 0 0 0 32" fill="none"/></pattern></defs>')
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}" role="img" '
            f'aria-label="{title}"><title>{title}</title><style>{CSS}</style>{defs}'
            f'{rect(0, 0, w, h, 0, "bg")}{rect(0, 0, w, h, 0, "grid-fill")}{body}</svg>')


def tier(y, number, name, capacity, description, note, tone, bars, label, x=440):
    b = [text(x, y + 18, number, 24, 600, tone),
         text(x + 44, y + 17, name, 14, 600),
         text(916, y + 17, capacity, 13, 500, "muted", "end"),
         line(x, y + 28, 916, y + 28, "hair"),
         text(x + 44, y + 51, description, 13, 400),
         text(916, y + 51, note, 13, 400, "muted", "end"),
         bars,
         text(x + 44, y + 100, label, 13, 500, "quiet")]
    return b


def how_it_works():
    W, H = 960, 620
    b = [rect(20, 20, W - 40, H - 40, 0, "frame")]
    # header
    b.append(mark(44, 38, 44))
    b.append(text(112, 56, "NOSTROMA", 18, 600, spacing="1.2"))
    b.append(text(112, 76, "ENGINE NOTE / 01", 13, 500, "muted", spacing="1.2"))
    b.append(text(916, 56, "MEMORY ROUTE", 13, 600, "muted", "end", spacing="1.2"))
    b.append(text(916, 76, "QWEN3.8-FLASH-NEXT", 13, 500, "muted", "end", spacing="0.7"))
    b.append(line(44, 98, 916, 98, "rule"))
    b.append(text(44, 134, "24,576 experts. 10 per word.", 32, 600))
    b.append(text(44, 160, "The hot ones stay close. The rest wait in RAM or on the SSD.", 16, 400, "muted"))
    b.append(line(44, 176, 916, 176, "hair"))

    # expert field
    b.append(text(44, 208, "EXPERT FIELD", 13, 600, "acc", spacing="1.4"))
    b.append(rect(44, 220, 300, 166, 0, "hair"))
    b.append(dots(54, 230, 30, 16, 9.2, 10, seed=11))
    b.append(text(44, 408, "24,576 total", 13, 500, "muted"))
    b.append(text(344, 408, "10 active", 13, 600, "acc", "end"))
    b.append(text(44, 446, "One token", 13, 500, "quiet", spacing="1.2"))
    b.append(text(44, 470, "10 / 24,576", 20, 600, "acc"))
    b.append(text(44, 490, "experts work on each word.", 12, 400, "muted"))

    # route from the field to the three memory tiers
    b.append(path("M 344 303 H 404 V 270 H 428 M 404 374 H 428 M 404 478 H 428", "hair", 1.4))
    for cy in (270, 374, 478):
        b.append(f'<circle cx="428" cy="{cy}" r="3" class="node"/>')
    b.append(text(398, 252, "ROUTE", 12, 600, "quiet", "middle", spacing="1.4"))

    # three tiers, as rails rather than cards
    b.extend(tier(216, "01", "GPU / FAST CACHE", "12-24 GB VRAM",
                  "~4,000 hot experts", "first stop for every token", "acc",
                  "".join(rect(484 + i * 15, 288, 10, 8, 0, "bar-acc") for i in range(12)),
                  "the hot set"))
    b.extend(tier(320, "02", "RAM / FULL ARENA", "32-64 GB",
                  "all 24,576 experts", "CPU fills the misses in place", "info",
                  "".join(rect(484 + i * 13, 392, 9, 8, 0, "bar-info") for i in range(24)),
                  "the whole set"))
    b.extend(tier(424, "03", "SSD / COLD TABLE", "29 GB",
                  "a lookup table", "read only when a word needs it", "warn",
                  "".join(rect(484 + i * 7, 500 + i * 4, 118, 4, 0, "bar-warn") for i in range(3)),
                  "a few rows per word"))

    # footer
    b.append(line(44, 568, 916, 568, "hair"))
    b.append(text(44, 590, "A 37.6 GB model on one normal PC.", 14, 600))
    b.append(text(916, 590, "NOSTROMA / MEMORY ROUTE", 12, 500, "muted", "end", spacing="1.2"))
    return svg(W, H, "".join(b),
               "How Nostroma routes 24,576 experts through the graphics card, RAM and SSD")


def guess_and_check():
    W, H = 960, 450
    b = [rect(20, 20, W - 40, H - 40, 0, "frame")]
    # header
    b.append(mark(44, 38, 40))
    b.append(text(100, 56, "NOSTROMA", 18, 600, spacing="1.2"))
    b.append(text(100, 76, "DECODE NOTE / 02", 13, 500, "muted", spacing="1.2"))
    b.append(text(916, 56, "SPECULATIVE DECODE", 13, 600, "muted", "end", spacing="1.2"))
    b.append(text(916, 78, "1.6-1.8x sooner", 20, 600, "acc", "end"))
    b.append(line(44, 98, 916, 98, "rule"))
    b.append(text(44, 134, "Four words. One check.", 32, 600))
    b.append(text(44, 160, "A small drafter proposes. The big model verifies the batch.", 16, 400, "muted"))
    b.append(line(44, 176, 916, 176, "hair"))

    # terminal transcript
    b.append(rect(44, 190, 872, 200, 0, "code"))
    b.append(rect(44, 190, 872, 200, 0, "code-line"))
    b.append(text(60, 214, "$ nostroma decode / draft=4", 13, 400, "code-dim"))
    b.append(text(916, 214, "PASS 01", 12, 500, "code-dim", "end"))
    b.append(line(60, 226, 900, 226, "code-line"))
    b.append(text(60, 254, "def reverse(items):", 24, 600, "code-ink"))

    # draft track
    b.append(text(60, 292, "DRAFT", 13, 600, "code-dim", spacing="1.2"))
    draft = [("def", 150, 35), ("reverse", 230, 83), ("(items", 320, 72), ("):", 410, 28)]
    for token, x, width in draft:
        b.append(text(x, 292, token, 18, 500, "code-ink"))
        b.append(line(x, 298, x + width, 298, "code-line", 1.4))

    # check track
    b.append(text(60, 332, "CHECK", 13, 600, "code-dim", spacing="1.2"))
    for token, x, width in draft[:3]:
        b.append(text(x, 332, token, 18, 500, "code-ink"))
        b.append(line(x, 338, x + width, 338, "code-acc", 1.4))
    wrong_x = draft[3][1]
    wrong_w = draft[3][2]
    b.append(text(wrong_x, 332, "):", 18, 500, "code-danger"))
    b.append(line(wrong_x, 326, wrong_x + wrong_w, 326, "code-danger", 2))
    b.append(text(wrong_x + wrong_w + 18, 332, "→", 18, 500, "code-dim"))
    b.append(text(wrong_x + wrong_w + 48, 332, ", key):", 18, 600, "code-acc"))

    # emit track
    b.append(text(60, 374, "EMIT", 13, 600, "code-dim", spacing="1.2"))
    b.append(text(150, 374, "def reverse(items, key):", 18, 600, "code-acc"))
    b.append(line(150, 380, 398, 380, "code-acc", 1.4))

    # result stamp
    b.append(rect(720, 238, 176, 136, 0, "stamp"))
    b.append(text(740, 280, "4", 44, 600, "acc"))
    b.append(text(790, 262, "WORDS", 12, 600, "acc"))
    b.append(text(790, 278, "DRAFTED", 12, 400, "muted"))
    b.append(line(740, 296, 876, 296, "hair"))
    b.append(text(740, 322, "3", 26, 600, "ink"))
    b.append(text(776, 322, "KEPT", 12, 600, "ink"))
    b.append(text(740, 346, "1", 26, 600, "warn"))
    b.append(text(776, 346, "FIXED", 12, 600, "warn"))
    b.append(text(740, 366, "1 verify pass", 12, 400, "muted"))

    # footer
    b.append(line(44, 404, 916, 404, "hair"))
    b.append(text(44, 426, "The big model picks every word. The draft only saves time.", 13, 400, "muted"))
    b.append(text(916, 426, "NOSTROMA / ONE PASS", 12, 600, "muted", "end", spacing="1.2"))
    return svg(W, H, "".join(b),
               "Speculative decoding: a drafter proposes four words, the big model checks them in one pass")


if __name__ == "__main__":
    (OUT / "how-it-works.svg").write_text(how_it_works(), encoding="utf-8")
    (OUT / "guess-and-check.svg").write_text(guess_and_check(), encoding="utf-8")
    for f in ("how-it-works.svg", "guess-and-check.svg"):
        print(f, (OUT / f).stat().st_size, "bytes")
