"""Writes the monitor layout fixture previews to docs/terminal-previews/*.png.

    python tests/terminal/monitor_previews.py

They show the current monitor renderer (nostroma_cli.render.render_view) at 110 x 30 and 80 x 24 with
illustrative values, the window title the Terminal sets and the monitor's own dark and light themes. They are
layout fixtures, not hardware runs or benchmark results. A fixed clock and fixed fixture data make two runs
write byte-identical files.
"""

from __future__ import annotations

import re
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from PIL import Image, ImageDraw, ImageFont  # noqa: E402

from nostroma_cli import render  # noqa: E402
from nostroma_cli.render import render_view  # noqa: E402

OUT = ROOT / "docs" / "terminal-previews"
FIXED = 1_790_000_000.0
GIB = 2**30

FONTS = (
    "C:/Windows/Fonts/CascadiaMono.ttf",
    "C:/Windows/Fonts/consola.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationMono-Regular.ttf",
    "/System/Library/Fonts/Menlo.ttc",
)
THEMES = {
    "dark": {"bg": "#0e1113", "fg": "#eef1f3", "mute": "#8e979f", "accent": "#34d399"},
    "light": {"bg": "#f9fafb", "fg": "#221e1f", "mute": "#6f6f6f", "accent": "#0c8a60"},
}
HIGHLIGHT = re.compile(r"(\[LIVE\]|\[\d+ [A-Za-z]+\]|GPU \d+)")


def font(size: int) -> ImageFont.FreeTypeFont:
    for candidate in FONTS:
        if Path(candidate).is_file():
            return ImageFont.truetype(candidate, size)
    raise SystemExit("No monospace font found for the monitor previews")


def devices() -> list[dict]:
    return [{"index": i, "name": f"GPU-{i}", "mem_used": 12 * GIB, "mem_total": 24 * GIB,
             "util": 50 + i, "temp": 60 + i, "power": 200 + i} for i in range(4)]


def slots() -> list[dict]:
    rows = []
    for i in range(8):
        rows.append({
            "slot": i, "group": i // 2, "state": "decoding" if i < 6 else "idle",
            "request_id": f"batch-req-{i + 1:02d}", "prompt_tokens": 405 if i == 5 else 400 + i,
            "prompt_read": None, "generated": 50 if i == 5 else i * 10,
            "held_tokens": 128 if i == 5 else 0, "elapsed_s": 4.2 if i == 5 else 0.0,
            "tok_s": 72.5 if i == 5 else None,
        })
    return rows


def serving_requests(now: float, queued: int = 2) -> list[dict]:
    rows = [{"id": f"req-{8 + i:02d}", "state": "queued", "slot": None, "group": None,
             "prompt_tokens": 900 + i * 50, "queued_at": now - 2.5}
            for i in range(queued)]
    for i in range(6):
        rows.append({
            "id": f"req-{i + 1:02d}", "state": "reading" if i == 5 else "decoding",
            "slot": i, "group": i // 2, "prompt_tokens": 1200 + i * 40,
            "generated": 0 if i == 5 else i * 10, "prompt_read": 512 if i == 5 else None,
            "queued_at": now - 2.5, "admitted_at": now,
        })
    return rows


def stages() -> dict:
    return {"mode": "layer split (engine reported)", "resolved": True, "source": "engine_start_log",
            "stages": [{"stage": i, "layer_start": i * 12, "layer_end": i * 12 + 11,
                        "engine_ordinal": i, "device_index": i} for i in range(4)]}


def snapshot(now: float, *, queued: int = 2, topology: dict | None = None, batch: bool = False,
             in_flight: bool = False, requests: list[dict] | None = None,
             live_requests: list[dict] | None = None, recent: list[dict] | None = None) -> dict:
    work = {
        "slots_requested": 8, "slots_effective": 8, "active": 6, "occupied_slots": 6,
        "queued": 5, "waiting": 2, "outside_slots": None, "groups": 4,
        "admission_reserved": 12, "admission_limit": 24, "max_queue": 16, "admission_rejected": 2,
        "queue_timeouts": 1, "queue_timeout_s": 15.0, "oldest_queue_s": 2.0, "client_disconnect_cancels": None,
        "effective_rows_window": 6.0 if batch else None,
        "batch_active_rows_window": 4.0 if batch else None,
        "batch_sample_windows": 80 if batch else None,
        "batch_sample_span_s": 1.2 if batch else None,
        "batch_sample_age_s": 0.4 if batch else None,
        "stage_in_flight": ([{"stage": 0, "percent": 80}, {"stage": 1, "percent": 70},
                             {"stage": 2, "percent": 60}, {"stage": 3, "percent": 50}]
                            if in_flight else []),
        "stage_sample_span_s": 1.0 if in_flight else None,
        "stage_sample_age_s": 0.2 if in_flight else None,
        "slots": slots(),
        "requests": serving_requests(now, queued) if requests is None else requests,
    }
    if live_requests is not None:
        work["requests"] = live_requests
    return {
        "schema_version": 1, "source": "layout fixture", "sampled_at": now,
        "instance": {"boot_time": int(now - 3600), "server": "nostroma"},
        "model": {"id": "test-model", "loaded": True, "context": 32768},
        "work": work,
        "rates": {"answer_tok_s": 26.4, "answer_window_s": 5.0, "prefill_tok_s": 412.0,
                  "aggregate_output_tok_s": None, "aggregate_window_s": None},
        "topology": topology or {"mode": None, "stages": []},
        "devices": devices(),
        "ram": {"used": None, "total": None},
        "recent": recent or [{"id": "done-01", "finish": "stop", "prompt_tokens": 1024, "reused": 640,
                              "output_tokens": 128, "duration_s": 4.2, "prompt_ms": 210.0,
                              "decode_ms": 3800.0, "first_engine_token_s": 0.72}],
        "totals": {"requests": 128, "output_tokens": 8192},
        "quality": {"telemetry": "available"},
    }


def requests_fixture(now: float) -> dict:
    live = [
        {"id": "live-01", "state": "reading", "slot": 2, "group": 1, "prompt_tokens": 1800,
         "prompt_read": 740, "queued_at": now - 0.9, "admitted_at": now},
        {"id": "queue-02", "state": "queued", "slot": None, "group": None, "prompt_tokens": 950,
         "queued_at": now - 2.0},
    ]
    recent = [
        {"id": "done-01", "finish": "stop", "prompt_tokens": 1024, "reused": 640, "output_tokens": 128,
         "duration_s": 4.2, "prompt_ms": 210.0, "decode_ms": 3800.0, "first_engine_token_s": 0.72},
        {"id": "done-02", "finish": "length", "prompt_tokens": 2048, "reused": 128, "output_tokens": 256,
         "duration_s": 8.4, "prompt_ms": 300.0, "decode_ms": 8100.0, "first_engine_token_s": 0.90},
    ]
    return snapshot(now, live_requests=live, recent=recent)


def style_line(line: str, theme: dict) -> list[tuple[str, str]]:
    """Split a rendered line into (text, colour) runs using the monitor's own accent."""
    muted = line.startswith(("Sample age", "1-6 views", "Read only", "Sample age"))
    accent_line = line.startswith(("NOSTROMA", "REQUEST FLOW", "GPU SENSORS", "Occupied slots by group",
                                   "Engine stage layers", "Batch rows/window", "Stage in-flight"))
    base = theme["accent"] if accent_line else theme["mute"] if muted else theme["fg"]
    runs: list[tuple[str, str]] = []
    pos = 0
    for match in HIGHLIGHT.finditer(line):
        if match.start() > pos:
            runs.append((line[pos:match.start()], base))
        runs.append((match.group(0), theme["accent"]))
        pos = match.end()
    if pos < len(line):
        runs.append((line[pos:], base))
    return runs or [("", base)]


def draw_window(text: str, target: Path, *, cols: int, rows: int, theme_name: str) -> None:
    theme = THEMES[theme_name]
    body = font(28)
    title_font = font(20)
    caption_font = font(13)
    cell = body.getlength("M")
    ascent, descent = body.getmetrics()
    line_height = round((ascent + descent) * 1.10)
    margin, top_pad, bottom_pad = 32, 20, 16
    title_h, caption_h = 54, 30
    lines = text.splitlines()
    if len(lines) > rows:
        lines = lines[:rows]
    width = int(round(cols * cell + margin * 2))
    height = int(title_h + top_pad + len(lines) * line_height + caption_h + bottom_pad)
    radius = 16
    window_mask = Image.new("L", (width, height), 0)
    ImageDraw.Draw(window_mask).rounded_rectangle((0, 0, width - 1, height - 1), radius=radius, fill=255)
    inner = Image.new("RGBA", (width, height), theme["bg"])
    draw = ImageDraw.Draw(inner)
    draw.rectangle((0, 0, width, title_h), fill="#292929")
    inner = Image.alpha_composite(Image.new("RGBA", (width, height), (0, 0, 0, 0)), inner)
    image = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    image.paste(inner, (0, 0), window_mask)
    draw = ImageDraw.Draw(image)
    draw.rounded_rectangle((0, 0, width - 1, height - 1), radius=radius, outline="#3a3a3a", width=2)
    for i, colour in enumerate(("#ff5f57", "#febc2e", "#28c840")):
        cx = 26 + i * 22
        draw.ellipse((cx - 7, title_h // 2 - 7, cx + 7, title_h // 2 + 7), fill=colour)
    title = "Nostroma Monitor"
    tw = title_font.getlength(title)
    draw.text(((width - tw) / 2, (title_h - title_font.size) / 2 - 2), title, font=title_font, fill="#eef1f3")
    y = title_h + top_pad
    for line in lines:
        x = float(margin)
        for chunk, colour in style_line(line, theme):
            draw.text((x, y), chunk, font=body, fill=colour)
            x += body.getlength(chunk)
        y += line_height
    caption = "ILLUSTRATIVE LAYOUT FIXTURE · VALUES ARE NOT HARDWARE RESULTS"
    draw.text((margin, height - bottom_pad - caption_font.size - 6), caption, font=caption_font, fill=theme["mute"])
    image.convert("RGB").save(target, format="PNG", optimize=True)
    print("wrote", target.relative_to(ROOT).as_posix(), f"{width}x{height}")


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    original_time = render.time.time
    render.time.time = lambda: FIXED
    try:
        wide_stages = snapshot(FIXED, topology=stages())
        previews = [
            ("serving-110-color.png", render_view(snapshot(FIXED, queued=5), "serving", 110, 30,
                                                   connection="http://127.0.0.1:8095"),
             110, 30, "dark"),
            ("serving-80-light.png", render_view(snapshot(FIXED), "serving", 80, 24,
                                                 connection="http://127.0.0.1:8095"),
             80, 24, "light"),
            ("requests-80-detail.png", render_view(requests_fixture(FIXED), "requests", 80, 24,
                                                   connection="http://127.0.0.1:8095", selected=2, detail=True),
             80, 24, "dark"),
            ("serving-80-slot-detail.png", render_view(snapshot(FIXED), "serving", 80, 24,
                                                       connection="http://127.0.0.1:8095",
                                                       serving_pane="groups", selected=5, detail=True),
             80, 24, "dark"),
            ("serving-110-stages.png", render_view(wide_stages, "serving", 110, 30,
                                                   connection="http://127.0.0.1:8095"),
             110, 30, "dark"),
            ("serving-110-batch-sample.png", render_view(snapshot(FIXED, topology=stages(), batch=True),
                                                         "serving", 110, 30, connection="http://127.0.0.1:8095"),
             110, 30, "dark"),
            ("serving-110-stage-inflight.png", render_view(snapshot(FIXED, topology=stages(), batch=True,
                                                                    in_flight=True),
                                                           "serving", 110, 30, connection="http://127.0.0.1:8095"),
             110, 30, "dark"),
        ]
    finally:
        render.time.time = original_time
    for name, text, cols, rows, theme in previews:
        if "Strata" in text:
            raise SystemExit(f"{name} still renders the retired name")
        if "NOSTROMA" not in text:
            raise SystemExit(f"{name} does not carry the Nostroma header")
        draw_window(text, OUT / name, cols=cols, rows=rows, theme_name=theme)


if __name__ == "__main__":
    main()
