#!/usr/bin/env python3
"""Draw the Android and iOS launcher icons from the same N monogram as make-icons.mjs.

    python apps/desktop/scripts/make-mobile-icons.py

The desktop icons in src-tauri/icons/icon.png and the PWA icons are the N on the CRT tile. These are the
Android and iOS copies of that drawing, with the Android adaptive foreground on a transparent canvas so the
launcher can mask it over the dark tile colour in values/ic_launcher_background.xml.
"""

from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageDraw

ICONS = Path(__file__).resolve().parent.parent / "src-tauri" / "icons"
TILE = (11, 8, 3, 255)          # #0b0803
BAR = (255, 176, 0, 255)        # #ffb000
DIAGONAL = (255, 231, 194, 255) # #ffe7c2
SUPERSAMPLE = 4

IOS = {
    "AppIcon-20x20@1x.png": 20,
    "AppIcon-20x20@2x.png": 40,
    "AppIcon-20x20@2x-1.png": 40,
    "AppIcon-20x20@3x.png": 60,
    "AppIcon-29x29@1x.png": 29,
    "AppIcon-29x29@2x.png": 58,
    "AppIcon-29x29@2x-1.png": 58,
    "AppIcon-29x29@3x.png": 87,
    "AppIcon-40x40@1x.png": 40,
    "AppIcon-40x40@2x.png": 80,
    "AppIcon-40x40@2x-1.png": 80,
    "AppIcon-40x40@3x.png": 120,
    "AppIcon-60x60@2x.png": 120,
    "AppIcon-60x60@3x.png": 180,
    "AppIcon-76x76@1x.png": 76,
    "AppIcon-76x76@2x.png": 152,
    "AppIcon-83.5x83.5@2x.png": 167,
    "AppIcon-512@2x.png": 1024,
}
ANDROID = {
    "mdpi": (48, 108),
    "hdpi": (72, 162),
    "xhdpi": (96, 216),
    "xxhdpi": (144, 324),
    "xxxhdpi": (192, 432),
}


def mark(big: int, pad: float) -> Image.Image:
    """The N monogram on a transparent square, using the favicon geometry of make-icons.mjs."""
    image = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)
    off = big * pad / 100
    k = big * (1 - 2 * pad / 100) / 48
    for x in (4, 34):
        draw.rectangle((off + x * k, off + 6 * k, off + (x + 10) * k, off + 42 * k), fill=BAR)
    draw.polygon([(off + 14 * k, off + 6 * k), (off + 22 * k, off + 6 * k),
                  (off + 34 * k, off + 42 * k), (off + 26 * k, off + 42 * k)], fill=DIAGONAL)
    return image


def draw_icon(size: int, *, pad: float, shape: str = "square", tile: bool = True,
              opaque: bool = True) -> Image.Image:
    big = size * SUPERSAMPLE
    canvas = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    draw = ImageDraw.Draw(canvas)
    if tile:
        if shape == "rounded":
            draw.rounded_rectangle((0, 0, big - 1, big - 1), radius=big * 0.22, fill=TILE)
        elif shape == "circle":
            draw.ellipse((0, 0, big - 1, big - 1), fill=TILE)
        else:
            draw.rectangle((0, 0, big, big), fill=TILE)
    canvas.alpha_composite(mark(big, pad))
    image = canvas.resize((size, size), Image.LANCZOS)
    return image.convert("RGB") if opaque else image


def main() -> None:
    ios_dir = ICONS / "ios"
    android_dir = ICONS / "android"
    for name, size in IOS.items():
        path = ios_dir / name
        if not path.is_file():
            raise SystemExit(f"missing icon: {path}")
        pad = 10 if size <= 32 else 12
        draw_icon(size, pad=pad, shape="square", opaque=True).save(path, optimize=True)
    for density, (size, foreground) in ANDROID.items():
        folder = android_dir / f"mipmap-{density}"
        legacy = folder / "ic_launcher.png"
        round_icon = folder / "ic_launcher_round.png"
        fg = folder / "ic_launcher_foreground.png"
        if not legacy.is_file() or not round_icon.is_file() or not fg.is_file():
            raise SystemExit(f"missing Android icons in {folder}")
        draw_icon(size, pad=12, shape="rounded", opaque=False).save(legacy, optimize=True)
        draw_icon(size, pad=12, shape="circle", opaque=False).save(round_icon, optimize=True)
        draw_icon(foreground, pad=19, tile=False, opaque=False).save(fg, optimize=True)
    print(f"wrote {len(IOS)} iOS and {len(ANDROID) * 3} Android icons in {ICONS}")


if __name__ == "__main__":
    main()
