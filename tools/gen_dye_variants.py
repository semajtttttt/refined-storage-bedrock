#!/usr/bin/env python3
"""Generate 16 dye-color texture variants for every dyeable network block and
append per-color material_instances permutations to its block JSON.

Same mechanism rs:cable / io blocks already use:
  condition: q.block_state('rs:dyed') && q.block_state('rs:color') == '<c>'
  override:  every face in material_instances swapped to <texture>_<c>

Textures are colorized (dye color modulated by original luminance) so shading,
emblem glyphs and panel shading survive the tint. Re-runnable.
"""
import json
import os
import sys
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
BP_BLOCKS = ROOT / "RefinedStorage_BP" / "blocks"
RP_TEX = ROOT / "RefinedStorage_RP" / "textures"
TERRAIN_JSON = RP_TEX / "terrain_texture.json"
FLIPBOOK_JSON = RP_TEX / "flipbook_textures.json"
BLOCK_TEX_DIR = RP_TEX / "blocks"

# Standard Bedrock dye RGBs (item_texture palette).
DYE = {
    "white": (249, 255, 254), "light_gray": (157, 157, 151), "gray": (71, 79, 82),
    "black": (29, 29, 33), "brown": (131, 84, 50), "red": (176, 46, 38),
    "orange": (249, 128, 29), "yellow": (254, 216, 61), "lime": (128, 199, 31),
    "green": (94, 124, 22), "cyan": (22, 156, 156), "light_blue": (58, 179, 218),
    "blue": (60, 68, 170), "purple": (137, 50, 184), "magenta": (199, 78, 189),
    "pink": (243, 139, 170),
}


def colorize(img: Image.Image, dye) -> Image.Image:
    """Re-hue a grayscale sprite to a dye color."""
    """Tint `img` toward dye color, modulated by per-pixel luminance.
    Shadows stay dark-dyed, midtones land near the dye color, highlights
    reach full dye — shading/detail survive."""
    src = img.convert("RGBA")
    out = Image.new("RGBA", src.size)
    sp, dp = src.load(), out.load()
    for y in range(src.height):
        for x in range(src.width):
            r, g, b, a = sp[x, y]
            if a == 0:
                dp[x, y] = (0, 0, 0, 0)
                continue
            lum = (r * 299 + g * 587 + b * 114) // 1000
            t = min(255, lum + 90)  # lift shadows so tint is readable
            dp[x, y] = (dye[0] * t // 255, dye[1] * t // 255, dye[2] * t // 255, a)
    return out


def main() -> None:
    """Generate all dye-color item/block texture variants."""
    terrain = json.loads(TERRAIN_JSON.read_text())
    flipbook = json.loads(FLIPBOOK_JSON.read_text()) if FLIPBOOK_JSON.exists() else []
    flip_tiles = {f.get("atlas_tile") for f in flipbook}

    blocks_done, variants = 0, 0
    anim_variants = 0
    missing = set()

    for path in sorted(BP_BLOCKS.glob("*.json")):
        doc = json.loads(path.read_text())
        block = doc["minecraft:block"]
        desc = block.get("description", {})
        states = desc.get("states", {})
        if "rs:color" not in states or "rs:dyed" not in states:
            continue
        perms = block.setdefault("permutations", [])
        if any("rs:color" in p.get("condition", "") for p in perms):
            continue  # already dyeable (cable, io blocks)

        base_mi = block.get("components", {}).get("minecraft:material_instances")
        if not base_mi:
            print(f"  ! {desc.get('identifier')}: no material_instances, skipped")
            continue

        # Unique textures this block references.
        tex_names = {v.get("texture") for v in base_mi.values() if v.get("texture")}

        # Generate tinted PNGs for any texture that doesn't have them yet.
        for tex in tex_names:
            src_png = BLOCK_TEX_DIR / f"{tex}.png"
            if not src_png.exists():
                missing.add(tex)
                continue
            src_img = Image.open(src_png)
            src_anim = BLOCK_TEX_DIR / f"{tex}_anim.png"
            anim_img = Image.open(src_anim) if src_anim.exists() else None
            ticks = next((f.get("ticks_per_frame", 12) for f in flipbook if f.get("atlas_tile") == tex), 12)
            for cname, dye in DYE.items():
                vname = f"{tex}_{cname}"
                v_png = BLOCK_TEX_DIR / f"{vname}.png"
                if not v_png.exists():
                    colorize(src_img, dye).save(v_png)
                    variants += 1
                if vname not in terrain["texture_data"]:
                    terrain["texture_data"][vname] = {"textures": f"textures/blocks/{vname}"}
                if anim_img is not None:
                    va_png = BLOCK_TEX_DIR / f"{vname}_anim.png"
                    if not va_png.exists():
                        colorize(anim_img, dye).save(va_png)
                        anim_variants += 1
                    if vname not in flip_tiles:
                        flipbook.append({
                            "flipbook_texture": f"textures/blocks/{vname}_anim",
                            "atlas_tile": vname,
                            "ticks_per_frame": ticks,
                        })
                        flip_tiles.add(vname)

        # Append 16 color permutations: same face map, tinted textures.
        for cname in DYE:
            mi = {}
            for face, inst in base_mi.items():
                inst2 = dict(inst)
                base_tex = inst.get("texture", "")
                vname = f"{base_tex}_{cname}"
                inst2["texture"] = vname if vname in terrain["texture_data"] else base_tex
                mi[face] = inst2
            perms.append({
                "condition": f"(q.block_state('rs:dyed') && q.block_state('rs:color') == '{cname}')",
                "components": {"minecraft:material_instances": mi},
            })

        path.write_text(json.dumps(doc, indent=1) + "\n")
        blocks_done += 1

    TERRAIN_JSON.write_text(json.dumps(terrain, indent=1) + "\n")
    if flipbook:
        FLIPBOOK_JSON.write_text(json.dumps(flipbook, indent=1) + "\n")

    print(f"Dyed variants wired into {blocks_done} blocks; "
          f"{variants} textures + {anim_variants} anim strips generated.")
    if missing:
        print("  Missing source textures (faces left untinted):")
        for t in sorted(missing):
            print(f"    {t}")


if __name__ == "__main__":
    sys.exit(main())
