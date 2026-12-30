#!/usr/bin/env python3
"""Regenerate textures/ui/rs_* sprites in the Java RS2 look.

Palette + art taken from tatuto's Refined Storage BE textures
(vendored in RefinedStorage_RP/textures/refinedstorage/gui/):
  panel fill (198,198,198), slot fill (139,139,139),
  borders dark (55,55,55) / (85,85,85), bevel white (255,255,255).
"""
from PIL import Image
import os

RP = os.path.join(os.path.dirname(__file__), "..", "RefinedStorage_RP")
GUI = os.path.join(RP, "textures/refinedstorage/gui")
OUT = os.path.join(RP, "textures/ui")

# Dark-gunmetal palette matching tools/darken_gui.py's remap curve
# (Java 255/198/139/85/55 -> dark 150/62/45/34/24).
BLACK = (0, 0, 0, 255)
WHITE = (150, 150, 154, 255)
DARK = (24, 24, 28, 255)
MID = (34, 34, 38, 255)
FILL = (62, 62, 66, 255)
CELL = (45, 45, 49, 255)
T = (0, 0, 0, 0)


def save(im, name):
    im.save(os.path.join(OUT, name))


def java_slot():
    """18x18 MC slot well: dark TL border, white BR highlight, 139 fill."""
    im = Image.new("RGBA", (18, 18), CELL)
    px = im.load()
    for i in range(18):
        px[i, 0] = DARK
        px[0, i] = DARK
        px[i, 17] = WHITE
        px[17, i] = WHITE
    return im


def java_slot_hover():
    im = java_slot()
    px = im.load()
    for i in range(18):
        px[i, 0] = WHITE
        px[0, i] = WHITE
    return im


def java_large_slot(hover=False):
    """26x26 well cropped straight out of crafting_grid_9's result cell."""
    src = Image.open(os.path.join(GUI, "crafting_grid_9.png")).convert("RGBA")
    im = src.crop((129, 199, 155, 225))
    if hover:
        px = im.load()
        for i in range(26):
            px[i, 0] = WHITE
            px[0, i] = WHITE
    return im


def java_panel():
    """16x16 nineslice (size 4): 1px black frame, white TL / 85 BR bevel."""
    w = h = 16
    im = Image.new("RGBA", (w, h), FILL)
    px = im.load()
    for i in range(w):
        px[i, 0] = BLACK
        px[i, h - 1] = BLACK
        px[0, i] = BLACK
        px[w - 1, i] = BLACK
    for i in range(1, w - 1):
        px[i, 1] = WHITE
        px[1, i] = WHITE
        px[i, h - 2] = MID
        px[w - 2, i] = MID
    px[w - 2, 1] = WHITE
    px[1, h - 2] = MID
    return im


def java_search_bar():
    """16x12 inset field (nineslice 2): dark TL, white BR, 139 interior."""
    w, h = 16, 12
    im = Image.new("RGBA", (w, h), CELL)
    px = im.load()
    for i in range(w):
        px[i, 0] = DARK
        px[i, h - 1] = WHITE
    for i in range(h):
        px[0, i] = DARK
        px[w - 1, i] = WHITE
    for i in range(1, w - 1):
        px[i, 1] = DARK
    for i in range(1, h - 1):
        px[1, i] = DARK
    return im


def java_scroll_track():
    """12x16 track: scrollbar_top + scrollbar_mid tiled + scrollbar_bottom."""
    top = Image.open(os.path.join(GUI, "scrollbar_top.png")).convert("RGBA")
    mid = Image.open(os.path.join(GUI, "scrollbar_mid.png")).convert("RGBA")
    bot = Image.open(os.path.join(GUI, "scrollbar_bottom.png")).convert("RGBA")
    im = Image.new("RGBA", (12, 16), T)
    im.paste(top, (0, 0))
    im.paste(top, (0, 1))
    for y in range(2, 14, 2):
        im.paste(mid, (0, y))
    im.paste(bot, (0, 14))
    im.paste(bot, (0, 15))
    return im


def java_clear_x(hover=False):
    im = Image.new("RGBA", (10, 10), T)
    px = im.load()
    c = (255, 160, 160, 255) if hover else (200, 200, 200, 255)
    for i in range(2, 8):
        px[i, i] = c
        px[i + 1, i] = c
        px[i, i + 1] = c
        px[9 - i, i] = c
        px[8 - i, i] = c
        px[9 - i, i + 1] = c
    return im


def main():
    side = Image.open(os.path.join(GUI, "side_button.png")).convert("RGBA")
    side_h = Image.open(os.path.join(GUI, "side_button_hovered.png")).convert("RGBA")
    thumb = Image.open(os.path.join(GUI, "scrollbar_thumb.png")).convert("RGBA")
    slot = java_slot()
    slot16 = slot.resize((16, 16), Image.LANCZOS)

    save(slot, "rs_slot.png")
    save(java_slot_hover(), "rs_slot_hover.png")
    save(slot, "rs_slot_toolbar.png")
    save(java_slot_hover(), "rs_slot_toolbar_hover.png")
    save(java_large_slot(), "rs_slot_large.png")
    save(java_large_slot(True), "rs_slot_large_hover.png")
    save(side, "rs_sidebar_btn.png")
    save(side_h, "rs_sidebar_btn_hover.png")
    save(java_panel(), "rs_panel_bg.png")
    save(java_search_bar(), "rs_search_bar.png")
    save(java_search_bar(), "rs_search_bar_hover.png")
    save(java_scroll_track(), "rs_scroll_track.png")
    save(thumb, "rs_scroll_thumb.png")
    save(java_clear_x(), "rs_clear_x.png")
    save(java_clear_x(True), "rs_clear_x_hover.png")
    save(slot16, "rs_btn_empty.png")
    print("regenerated rs_* sprites -> Java RS2 palette")


if __name__ == "__main__":
    main()
