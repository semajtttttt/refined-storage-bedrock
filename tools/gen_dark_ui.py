#!/usr/bin/env python3
"""Generate gunmetal-grey reskins of the vanilla container-UI textures.

Vanilla chest/container screens draw textures/ui/dialog_background_opaque.png
(the panel), dialog_background_hollow_*.png (framed sections) and
cell_image.png (item slots) — all light grey. We rewrite them dark, keeping
the nineslice bevel structure, then `ui/common.json` rebinds the vanilla
`common.*` elements to our files (same trick every dark-UI pack uses).
"""
import os
from PIL import Image

VANILLA_UI = (
    "/var/home/jtaylor91/Games/mcpelauncher/data/mcpelauncher/versions/"
    "1.26.44.3/assets/assets/resource_packs/vanilla/textures/ui"
)
OUT = "RefinedStorage_RP/textures/ui"

# target luminance anchors (gunmetal)
def darken(src, dst, base, span=55.0, lum0=0.52):
    """Map source luminance onto a gunmetal shade centered at `base`, keeping
    the nineslice's relative shading: out = base + (lum - lum0) * span."""
    im = Image.open(src).convert("RGBA")
    out = []
    for r, g, b, a in im.getdata():
        if a == 0:
            out.append((r, g, b, a)); continue
        lum = (r * 0.299 + g * 0.587 + b * 0.114) / 255.0
        d = (lum - lum0) * span
        out.append((
            int(max(0, min(255, base[0] + d))),
            int(max(0, min(255, base[1] + d))),
            int(max(0, min(255, base[2] + d))),
            a,
        ))
    o = Image.new("RGBA", im.size); o.putdata(out); o.save(dst)

JOBS = [
    ("dialog_background_opaque.png", "rs_vpanel_opaque.png", (54, 59, 66)),
    ("dialog_background_hollow_1.png", "rs_vhollow_1.png", (54, 59, 66)),
    ("dialog_background_hollow_2.png", "rs_vhollow_2.png", (54, 59, 66)),
    ("dialog_background_hollow_3.png", "rs_vhollow_3.png", (54, 59, 66)),
    ("dialog_background_hollow_4.png", "rs_vhollow_4.png", (54, 59, 66)),
    ("dialog_background_hollow_5.png", "rs_vhollow_5.png", (54, 59, 66)),
    ("cell_image.png", "rs_vcell.png", (40, 44, 50)),
]
for src, dst, base in JOBS:
    darken(os.path.join(VANILLA_UI, src), os.path.join(OUT, dst), base)
    print("wrote", dst)
