"""Generate 3D crop geometry + per-crop texture atlases from the Blockbench model.

Reads tools/art_src/ma_crop_plant.geo.json (the mature-stage voxel plant built in
Blockbench) and writes:

  MysticalAgriculture_RP/models/blocks/ma_crop_stages.geo.json
      4 geometries: ma_crop_s0..s3 (sprout -> mature), per-face UVs mapped into
      a 16x16 material atlas (leaf/stem/gem/soil/sparkle 4x4 regions)

  MysticalAgriculture_RP/textures/blocks/ma_crop3d_<crop>.png
      per-crop tinted atlas (leaf/stem/gem tinted, soil/sparkle constant)

Also rewrites every *_crop.json permutation: geometry -> ma_crop_s{0-3},
material_instances texture -> ma_crop3d_<crop>, and registers the new
atlas names in terrain_texture.json.

Run:  python3 tools/gen_crop_geo.py
"""
import glob, json, os, re, sys
sys.path.insert(0, os.path.dirname(__file__))
from PIL import Image
from gen_art import MA_COLORS

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC_GEO = os.path.join(ROOT, "tools", "art_src", "ma_crop_cubes.json")
RP = os.path.join(ROOT, "MysticalAgriculture_RP")
BP = os.path.join(ROOT, "MysticalAgriculture_BP")

# 16x16 atlas: each material gets a solid 4x4 block
REGIONS = {
    "leaf": (0, 0), "stem": (4, 0), "gem": (8, 0), "soil": (12, 0),
    "sparkle": (0, 4),
}

def material_of(name):
    """Map a texture shortname to its material_instance descriptor."""
    if name.startswith("leaf") or name.startswith("stem_ridge"):
        return "leaf"
    if name.startswith("stem") or name.startswith("root"):
        return "stem"
    if name.startswith(("crystal", "bud", "side_crystals")):
        return "gem"
    if name.startswith("soil"):
        return "soil"
    if name.startswith("dew"):
        return "sparkle"
    return "stem"

# stage: scale, dropped-name-prefixes
STAGES = {
    0: (0.42, {"crystal", "bud", "side_crystals", "stem_ridge",
               "leaf_pair_mid", "leaf_pair_high", "dew"}),
    1: (0.66, {"crystal", "bud", "side_crystals", "dew"}),
    2: (0.85, {"bud_crown", "dew"}),
    3: (1.0, set()),
}

def to_bedrock(c, f):
    """Convert an [u0,v0,u1,v1] region to Bedrock uv+uv_size form."""
    """Blockbench element -> bedrock cube, scaled by f about the base point."""
    out = {
        "origin": [round(v * f, 3) for v in c["from"]],
        "size": [round((c["to"][i] - c["from"][i]) * f, 3) for i in range(3)],
        "uv": face_uv(material_of(c["name"])),
    }
    if any(abs(r) > 0.01 for r in c["rotation"]):
        out["pivot"] = [round(v * f, 3) for v in c["origin"]]
        out["rotation"] = c["rotation"]
    if c.get("inflate"):
        out["inflate"] = c["inflate"]
    return out


def face_uv(mat):
    """Per-face UV table for the crop-cross geometry."""
    u, v = REGIONS[mat]
    return {f: {"uv": [u, v], "uv_size": [4, 4]}
            for f in ("north", "east", "south", "west", "up", "down")}


def build_geo():
    """Emit the crop cross geometry: two intersecting textured planes."""
    cubes = json.load(open(SRC_GEO))
    out = {"format_version": "1.21.40", "minecraft:geometry": []}
    for stage, (scale, drop) in STAGES.items():
        bones = [to_bedrock(c, scale) for c in cubes
                 if not any(c["name"].startswith(p) for p in drop)]
        out["minecraft:geometry"].append({
            "description": {"identifier": f"geometry.ma_crop_s{stage}",
                            "texture_width": 16, "texture_height": 16},
            "bones": [{"name": "plant", "pivot": [0, 0, 0], "cubes": bones}],
        })
    p = os.path.join(RP, "models", "blocks", "ma_crop_stages.geo.json")
    json.dump(out, open(p, "w"), indent=1)
    print("wrote", p)

def shade(c, f):
    """Scale an RGB tuple by factor f (clamped 0-255)."""
    return tuple(min(255, max(0, int(v * f))) for v in c)

def gen_atlases():
    """Stitch per-crop growth-stage sprites into texture atlases."""
    for crop, col in MA_COLORS.items():
        leaf = col
        stem = shade(col, 0.55)
        gem = tuple(min(255, int(v * 1.25 + 30)) for v in col)
        im = Image.new("RGBA", (16, 16), (0, 0, 0, 0))
        px = im.load()
        mats = {"leaf": leaf, "stem": stem, "gem": gem,
                "soil": (96, 66, 40), "sparkle": (240, 250, 255)}
        for m, (u, v) in REGIONS.items():
            base = mats[m]
            for y in range(v, v + 4):
                for x in range(u, u + 4):
                    px[x, y] = (*shade(base, 1.0 + ((x + y) % 3 - 1) * 0.06), 255)
        im.save(os.path.join(RP, "textures", "blocks", f"ma_crop3d_{crop}.png"))
    print("wrote", len(MA_COLORS), "atlases")

def update_blocks_and_terrain():
    """Register generated textures into block JSONs + terrain_texture.json."""
    tt_path = os.path.join(RP, "textures", "terrain_texture.json")
    tt = json.load(open(tt_path))
    for crop in MA_COLORS:
        tt["texture_data"][f"ma_crop3d_{crop}"] = {
            "textures": f"textures/blocks/ma_crop3d_{crop}"}
    json.dump(tt, open(tt_path, "w"), indent=2)

    stage_of = {0: 0, 1: 0, 2: 0, 3: 1, 4: 1, 5: 2, 6: 2, 7: 3}
    n = 0
    for path in glob.glob(os.path.join(BP, "blocks", "*_crop.json")):
        b = json.load(open(path))
        blk = b["minecraft:block"]
        crop = os.path.basename(path).replace("_crop.json", "")
        for perm in blk["permutations"]:
            m = re.search(r"ma:growth'\) >= (\d+)", perm["condition"])
            if not m:
                continue
            s = stage_of[int(m.group(1))]
            perm["components"]["minecraft:geometry"] = f"geometry.ma_crop_s{s}"
            perm["components"]["minecraft:material_instances"]["*"]["texture"] = \
                f"ma_crop3d_{crop}"
        json.dump(b, open(path, "w"), indent=2)
        n += 1
    print("updated", n, "crop blocks + terrain_texture")

if __name__ == "__main__":
    build_geo()
    gen_atlases()
    update_blocks_and_terrain()
