#!/usr/bin/env python3
"""Re-tint generated block textures from real vanilla sprites.

Takes the actual vanilla art, desaturates it to grey/white luminance, then
applies each pack type's color:

  - Orchard leaves  : vanilla `leaves_oak.tga` (its alpha holes are kept, so
                      `alpha_test` leaves stay see-through) -> per-tree tint
  - MA farmland tops: vanilla `farmland_dry.png` -> per-tier tint
  - MA farmland sides: vanilla `dirt.png` -> ~45% tier tint (still reads as
                      soil, but the tier is visible from the side)

Vanilla textures come from the mcpelauncher-extracted vanilla resource pack;
override the directory with VANILLA_BLOCKS env var. Only PNGs are rewritten —
JSONs, loot, recipes and lang are untouched.
"""

import os
import sys
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

VANILLA = os.environ.get(
    "VANILLA_BLOCKS",
    "/var/home/jtaylor91/Games/mcpelauncher/data/mcpelauncher/versions/"
    "1.26.44.3/assets/assets/resource_packs/vanilla/textures/blocks",
)

ORCHARD_BLOCKS = os.path.join(ROOT, "Orchard_RP", "textures", "blocks")
MA_BLOCKS = os.path.join(ROOT, "MysticalAgriculture_RP", "textures", "blocks")

# Orchard tree tints — must match TREES in tools/gen_orchard.py.
TREE_TINTS = {
    "dirt": "#7A5230", "petrified": "#6E6E6E", "clay": "#9FA4B1",
    "gravel": "#8A857C", "sand": "#D9CD9E", "coal": "#26262B",
    "cottonwood": "#A3C585", "iron": "#C1B4A6", "copper": "#C77B4A",
    "gold": "#F5CE3E", "redstone": "#E62E2E", "lapis": "#3B5FB4",
    "diamond": "#4FE0D0", "emerald": "#41D96B", "quartz": "#EFE5DB",
    "netherrack": "#5E2B2B", "glowstone": "#E8B93F", "obsidian": "#2E2044",
    "prosperity": "#9B7ED9", "donut": "#F5A6C0", "cookie": "#B5793F",
}

# MA farmland tier tints — must match TIERS in tools/gen_ma_tiers.py.
TIER_TINTS = {
    "inferium": "#A8D96F", "prudentium": "#4CAF50", "tertium": "#F0A32E",
    "imperium": "#4FC3F7", "supremium": "#E8607A",
}


def _hex(c):
    """Parse '#RRGGBB' into an (r,g,b) tuple."""
    return tuple(int(c[i:i + 2], 16) for i in (1, 3, 5))


def _lum(rgb):
    """Rec.601 luminance of an RGB tuple."""
    return 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]


def desat_tint(img, target, strength=1.0):
    """Desaturate to luminance, then multiply-tint toward `target`.

    strength<1 blends between plain grey and the tinted color — used for the
    farmland side face so it still reads as dirt. Transparent pixels keep
    their alpha untouched (the vanilla leaf holes stay open)."""
    tr, tg, tb = _hex(target)
    out = img.copy().convert("RGBA")
    px = out.load()
    for y in range(out.height):
        for x in range(out.width):
            r, g, b, a = px[x, y]
            if a == 0:
                continue
            k = _lum((r, g, b)) / 170.0
            tint = (
                min(255, int(tr * k + 12)),
                min(255, int(tg * k + 12)),
                min(255, int(tb * k + 12)),
            )
            if strength >= 1.0:
                nr, ng, nb = tint
            else:
                nr = int(r * (1 - strength) + tint[0] * strength)
                ng = int(g * (1 - strength) + tint[1] * strength)
                nb = int(b * (1 - strength) + tint[2] * strength)
            px[x, y] = (nr, ng, nb, a)
    return out


def multiply_tint(img, target, gain=220):
    """Desaturate to luminance, then multiply each channel by the target
    color / gain — keeps the soil dark and dirt-like (the Java MA look),
    preserving specks and furrow contrast instead of flattening to a
    bright wash."""
    tr, tg, tb = _hex(target)
    out = img.copy().convert("RGBA")
    px = out.load()
    for y in range(out.height):
        for x in range(out.width):
            r, g, b, a = px[x, y]
            if a == 0:
                continue
            l = _lum((r, g, b))
            px[x, y] = (
                min(255, int(l * tr / gain)),
                min(255, int(l * tg / gain)),
                min(255, int(l * tb / gain)),
                a,
            )
    return out


def main():
    leaves = os.path.join(VANILLA, "leaves_oak.tga")
    dry = os.path.join(VANILLA, "farmland_dry.png")
    dirt = os.path.join(VANILLA, "dirt.png")
    for p in (leaves, dry, dirt):
        if not os.path.exists(p):
            sys.exit(f"missing vanilla texture: {p} (set VANILLA_BLOCKS)")

    oak = Image.open(leaves).convert("RGBA")
    for t, color in TREE_TINTS.items():
        desat_tint(oak, color).save(os.path.join(ORCHARD_BLOCKS, f"orchard_leaves_{t}.png"))
    print(f"retinted {len(TREE_TINTS)} orchard leaves from leaves_oak.tga")

    dry_im = Image.open(dry).convert("RGBA")
    dirt_im = Image.open(dirt).convert("RGBA")
    for t, color in TIER_TINTS.items():
        multiply_tint(dry_im, color).save(os.path.join(MA_BLOCKS, f"ma_{t}_farmland_top.png"))
        desat_tint(dirt_im, color, strength=0.45).save(os.path.join(MA_BLOCKS, f"ma_{t}_farmland_side.png"))
    print(f"retinted {len(TIER_TINTS)} farmland tops+sides from farmland_dry/dirt")


if __name__ == "__main__":
    main()
