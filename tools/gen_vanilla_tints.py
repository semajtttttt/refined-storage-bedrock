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


def make_farmland_stripe(hex_color, moist=False, seed=0):
    """Java-MA-style tiered farmland top: diagonal two-tone stripes in the
    tier color, not tinted till rows. `moist` darkens the whole face like
    vanilla hydrated farmland. Returns a 16x16 RGBA image."""
    import random
    rnd = random.Random(seed)
    tr, tg, tb = _hex(hex_color)
    damp = 0.6 if moist else 1.0
    img = Image.new("RGBA", (16, 16))
    px = img.load()
    for y in range(16):
        for x in range(16):
            # 45-degree diagonal bands, 8px period, 3px wide
            stripe = ((x + y) % 8) < 3
            f = 0.62 if stripe else 1.0
            f *= 1.0 + rnd.uniform(-0.05, 0.05)
            px[x, y] = (
                min(255, int(tr * f * damp)),
                min(255, int(tg * f * damp)),
                min(255, int(tb * f * damp)),
                255,
            )
    return img


def multiply_tint(img, target, gain=200):
    """Multiply every ORIGINAL pixel by the target color / gain — the brown
    soil base survives so the block reads as vanilla farmland dyed a tier
    color (Java MA look), not a flat recolor."""
    tr, tg, tb = _hex(target)
    out = img.copy().convert("RGBA")
    px = out.load()
    for y in range(out.height):
        for x in range(out.width):
            r, g, b, a = px[x, y]
            if a == 0:
                continue
            px[x, y] = (
                min(255, int(r * tr / gain)),
                min(255, int(g * tg / gain)),
                min(255, int(b * tb / gain)),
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

    # Farmland faces are vendored from the unofficial MA port (MIT, see
    # tools/vendor/farmland/LICENSE.txt): {tier}_dirt = side,
    # {tier}_farmland_{dry,wet} = tops. Falls back to generated stripes if
    # the vendor dir is missing.
    import shutil
    dirt_im = Image.open(dirt).convert("RGBA")
    vendor = os.path.join(ROOT, "tools", "vendor", "farmland")
    for t, color in TIER_TINTS.items():
        vendored = [
            (f"{t}_dirt.png", f"ma_{t}_farmland_side.png"),
            (f"{t}_farmland_dry.png", f"ma_{t}_farmland_top.png"),
            (f"{t}_farmland_wet.png", f"ma_{t}_farmland_top_moist.png"),
        ]
        if os.path.isdir(vendor):
            for src, dst in vendored:
                shutil.copyfile(os.path.join(vendor, src), os.path.join(MA_BLOCKS, dst))
        else:
            make_farmland_stripe(color).save(os.path.join(MA_BLOCKS, f"ma_{t}_farmland_top.png"))
            make_farmland_stripe(color, moist=True).save(os.path.join(MA_BLOCKS, f"ma_{t}_farmland_top_moist.png"))
            desat_tint(dirt_im, color, strength=0.45).save(os.path.join(MA_BLOCKS, f"ma_{t}_farmland_side.png"))
    print(f"farmland faces: vendored={os.path.isdir(vendor)}")


if __name__ == "__main__":
    main()
