#!/usr/bin/env python3
"""Dark-mode remap of the vendored RS2 GUI textures.

The Refined Storage BE art is Java light-grey. This remaps every near-grey
pixel through a piecewise curve so the structure (bevels, wells, borders)
survives but the whole GUI reads dark gunmetal:

   255 -> 150   (highlight bevel, stays brightest)
   198 ->  62   (panel fill)
   139 ->  45   (well/cell interior)
    85 ->  34   (mid border)
    55 ->  24   (dark border)
     0 ->   0

Colored pixels (icons, warning stripes) are left untouched.
"""
import os
import glob
from PIL import Image

HERE = os.path.dirname(__file__)
DIRS = [
    os.path.join(HERE, "..", "RefinedStorage_RP", "textures", "refinedstorage", "gui"),
    os.path.join(HERE, "..", "RefinedStorage_RP", "textures", "ui"),
]

# piecewise-linear anchors (grey value -> dark value)
PTS = [(0, 0), (55, 24), (85, 34), (139, 45), (198, 62), (255, 150)]


def dark(v):
    for i in range(len(PTS) - 1):
        x0, y0 = PTS[i]
        x1, y1 = PTS[i + 1]
        if x0 <= v <= x1:
            return y0 + (v - x0) * (y1 - y0) / max(1, (x1 - x0))
    return v


def remap(path):
    im = Image.open(path).convert("RGBA")
    px = im.load()
    w, h = im.size
    changed = False
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if a == 0:
                continue
            if max(r, g, b) - min(r, g, b) > 28:
                continue  # keep colored art (icons/stripes)
            nv = int(round(dark(r)))
            nv2 = (max(0, min(255, nv)), max(0, min(255, nv)), max(0, min(255, nv + 4)), a)
            if nv2 != (r, g, b, a):
                px[x, y] = nv2
                changed = True
    if changed:
        im.save(path)
        return True
    return False


def main():
    n = 0
    for d in DIRS:
        for f in glob.glob(os.path.join(d, "rs_*.png")) + glob.glob(os.path.join(d, "*.png")):
            if os.path.basename(f) in ("progress_bar.png",):
                continue
            if remap(f):
                n += 1
    print(f"darkened {n} textures")


if __name__ == "__main__":
    main()
