#!/usr/bin/env python3
"""Generate vanillaRecipes.js from the installed Minecraft Bedrock assets.

Extracts every vanilla*/__brarchive/recipes.brarchive from the mcpelauncher
version assets, merges recipe packs in version order (newest pack wins per
recipe identifier), resolves item tags through a small map, and emits a JS
module consumed by craftingMatcher.js.

Only crafting-table recipes (recipe_shaped / recipe_shapeless tagged
"crafting_table" or untagged) whose ingredients/results use plain flattened
item ids are emitted. Recipes still expressed with legacy `data` values are
skipped (they are superseded by modern re-declarations in later packs).
"""

import glob
import json
import os
import re
import struct
from collections import OrderedDict

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_JS = os.path.join(ROOT, "RefinedStorage_BP", "scripts", "crafting", "vanillaRecipes.js")

VERSIONS_GLOB = os.path.expanduser(
    "~/Games/mcpelauncher/data/mcpelauncher/versions/*/assets/assets/behavior_packs"
)
EXTRACT_DIR = "/tmp/rs_vanilla_recipes"

# Vanilla item tags -> member item ids. Covers every tag used by vanilla
# crafting-table recipes in 1.26.
WOODS = [
    "oak", "spruce", "birch", "jungle", "acacia", "dark_oak",
    "mangrove", "cherry", "bamboo", "pale_oak", "crimson", "warped",
]
TAG_MAP = {
    "minecraft:planks": [f"minecraft:{w}_planks" for w in WOODS],
    "minecraft:wooden_slabs": [f"minecraft:{w}_slab" for w in WOODS],
    "minecraft:logs": [
        f"minecraft:{w}_log" for w in WOODS if w not in ("crimson", "warped", "bamboo")
    ] + ["minecraft:crimson_stem", "minecraft:warped_stem", "minecraft:bamboo_block"],
    "minecraft:logs_that_burn": [
        f"minecraft:{w}_log" for w in WOODS if w not in ("crimson", "warped")
    ],
    "minecraft:coals": ["minecraft:coal", "minecraft:charcoal"],
    "minecraft:stone_tool_materials": [
        "minecraft:cobblestone", "minecraft:blackstone", "minecraft:cobbled_deepslate",
    ],
    "minecraft:stone_crafting_materials": [
        "minecraft:cobblestone", "minecraft:blackstone", "minecraft:cobbled_deepslate",
    ],
    "minecraft:mushrooms_for_stew": [
        "minecraft:red_mushroom", "minecraft:brown_mushroom",
    ],
    "minecraft:egg": ["minecraft:egg", "minecraft:blue_egg", "minecraft:brown_egg"],
    "minecraft:soul_fire_base_blocks": ["minecraft:soul_sand", "minecraft:soul_soil"],
    "minecraft:wool": [
        f"minecraft:{c}_wool"
        for c in [
            "white", "orange", "magenta", "light_blue", "yellow", "lime", "pink",
            "gray", "light_gray", "cyan", "purple", "blue", "brown", "green",
            "red", "black",
        ]
    ],
    "minecraft:metal_nuggets": ["minecraft:iron_nugget", "minecraft:gold_nugget"],
}

_COLORS = [
    "white", "orange", "magenta", "light_blue", "yellow", "lime", "pink",
    "gray", "light_gray", "cyan", "purple", "blue", "brown", "green",
    "red", "black",
]
_DYES = [
    "ink_sac", "red_dye", "green_dye", "cocoa_beans", "lapis_lazuli",
    "purple_dye", "cyan_dye", "light_gray_dye", "gray_dye", "pink_dye",
    "lime_dye", "yellow_dye", "light_blue_dye", "magenta_dye", "orange_dye",
    "bone_meal", "black_dye", "brown_dye", "blue_dye", "white_dye",
]
_WOODS6 = ["oak", "spruce", "birch", "jungle", "acacia", "dark_oak"]

# (legacy item id, data/aux value) -> modern flattened item id.
LEGACY_MAP = {}
LEGACY_MAP.update({("minecraft:dye", i): f"minecraft:{n}" for i, n in enumerate(_DYES)})
LEGACY_MAP.update({("minecraft:skull", i): f"minecraft:{n}" for i, n in enumerate(
    ["skeleton_skull", "wither_skeleton_skull", "zombie_head", "player_head",
     "creeper_head", "dragon_head"])})
LEGACY_MAP.update({("minecraft:banner_pattern", i): f"minecraft:{n}" for i, n in enumerate(
    ["creeper_banner_pattern", "skull_banner_pattern", "flower_banner_pattern",
     "mojang_banner_pattern", "field_masoned_banner_pattern",
     "bordure_indented_banner_pattern"])})
LEGACY_MAP.update({("minecraft:log", i): f"minecraft:{n}_log" for i, n in enumerate(_WOODS6[:4])})
LEGACY_MAP.update({("minecraft:log2", i): f"minecraft:{n}_log" for i, n in enumerate(_WOODS6[4:])})
LEGACY_MAP.update({("minecraft:planks", i): f"minecraft:{n}_planks" for i, n in enumerate(_WOODS6)})
LEGACY_MAP.update({("minecraft:sapling", i): f"minecraft:{n}_sapling" for i, n in enumerate(_WOODS6)})
LEGACY_MAP.update({("minecraft:wooden_slab", i): f"minecraft:{n}_slab" for i, n in enumerate(_WOODS6)})
LEGACY_MAP.update({("minecraft:wool", i): f"minecraft:{c}_wool" for i, c in enumerate(_COLORS)})
LEGACY_MAP.update({("minecraft:carpet", i): f"minecraft:{c}_carpet" for i, c in enumerate(_COLORS)})
LEGACY_MAP.update({("minecraft:stained_glass", i): f"minecraft:{c}_stained_glass" for i, c in enumerate(_COLORS)})
LEGACY_MAP.update({("minecraft:stained_glass_pane", i): f"minecraft:{c}_stained_glass_pane" for i, c in enumerate(_COLORS)})
LEGACY_MAP.update({("minecraft:stained_hardened_clay", i): f"minecraft:{c}_terracotta" for i, c in enumerate(_COLORS)})
LEGACY_MAP.update({("minecraft:concrete", i): f"minecraft:{c}_concrete" for i, c in enumerate(_COLORS)})
LEGACY_MAP.update({("minecraft:concrete_powder", i): f"minecraft:{c}_concrete_powder" for i, c in enumerate(_COLORS)})
LEGACY_MAP.update({("minecraft:shulker_box", i): f"minecraft:{c}_shulker_box" for i, c in enumerate(_COLORS)})
LEGACY_MAP.update({("minecraft:bed", i): f"minecraft:{c}_bed" for i, c in enumerate(_COLORS)})
LEGACY_MAP.update({
    ("minecraft:bucket", 1): "minecraft:milk_bucket",
    ("minecraft:stone", 1): "minecraft:granite",
    ("minecraft:stone", 2): "minecraft:polished_granite",
    ("minecraft:stone", 3): "minecraft:diorite",
    ("minecraft:stone", 4): "minecraft:polished_diorite",
    ("minecraft:stone", 5): "minecraft:andesite",
    ("minecraft:stone", 6): "minecraft:polished_andesite",
    ("minecraft:dirt", 1): "minecraft:coarse_dirt",
    ("minecraft:sand", 1): "minecraft:red_sand",
    ("minecraft:sandstone", 1): "minecraft:chiseled_sandstone",
    ("minecraft:sandstone", 2): "minecraft:cut_sandstone",
    ("minecraft:sandstone", 3): "minecraft:smooth_sandstone",
    ("minecraft:red_sandstone", 1): "minecraft:chiseled_red_sandstone",
    ("minecraft:red_sandstone", 2): "minecraft:cut_red_sandstone",
    ("minecraft:red_sandstone", 3): "minecraft:smooth_red_sandstone",
    ("minecraft:stonebrick", 0): "minecraft:stone_bricks",
    ("minecraft:stonebrick", 1): "minecraft:mossy_stone_bricks",
    ("minecraft:stonebrick", 2): "minecraft:cracked_stone_bricks",
    ("minecraft:stonebrick", 3): "minecraft:chiseled_stone_bricks",
    ("minecraft:prismarine", 1): "minecraft:dark_prismarine",
    ("minecraft:prismarine", 2): "minecraft:prismarine_bricks",
    ("minecraft:sponge", 1): "minecraft:wet_sponge",
    ("minecraft:quartz_block", 1): "minecraft:chiseled_quartz_block",
    ("minecraft:quartz_block", 2): "minecraft:quartz_pillar",
    ("minecraft:quartz_block", 3): "minecraft:smooth_quartz",
    ("minecraft:cobblestone_wall", 1): "minecraft:mossy_cobblestone_wall",
    ("minecraft:purpur_block", 2): "minecraft:purpur_pillar",
    ("minecraft:coal", 1): "minecraft:charcoal",
    ("minecraft:chest_boat", 0): "minecraft:oak_chest_boat",
    ("minecraft:chest_boat", 1): "minecraft:spruce_chest_boat",
    ("minecraft:chest_boat", 2): "minecraft:birch_chest_boat",
    ("minecraft:chest_boat", 3): "minecraft:jungle_chest_boat",
    ("minecraft:chest_boat", 4): "minecraft:acacia_chest_boat",
    ("minecraft:chest_boat", 5): "minecraft:dark_oak_chest_boat",
    ("minecraft:chest_boat", 6): "minecraft:mangrove_chest_boat",
    ("minecraft:chest_boat", 7): "minecraft:bamboo_chest_raft",
    ("minecraft:boat", 0): "minecraft:oak_boat",
    ("minecraft:boat", 1): "minecraft:spruce_boat",
    ("minecraft:boat", 2): "minecraft:birch_boat",
    ("minecraft:boat", 3): "minecraft:jungle_boat",
    ("minecraft:boat", 4): "minecraft:acacia_boat",
    ("minecraft:boat", 5): "minecraft:dark_oak_boat",
    ("minecraft:boat", 6): "minecraft:mangrove_boat",
    ("minecraft:boat", 7): "minecraft:bamboo_raft",
    ("minecraft:golden_apple", 1): "minecraft:enchanted_golden_apple",
    ("minecraft:coral", 0): "minecraft:tube_coral",
    ("minecraft:coral", 1): "minecraft:brain_coral",
    ("minecraft:coral", 2): "minecraft:bubble_coral",
    ("minecraft:coral", 3): "minecraft:fire_coral",
    ("minecraft:coral", 4): "minecraft:horn_coral",
    ("minecraft:coral_block", 0): "minecraft:tube_coral_block",
    ("minecraft:coral_block", 1): "minecraft:brain_coral_block",
    ("minecraft:coral_block", 2): "minecraft:bubble_coral_block",
    ("minecraft:coral_block", 3): "minecraft:fire_coral_block",
    ("minecraft:coral_block", 4): "minecraft:horn_coral_block",
    ("minecraft:coral_fan", 0): "minecraft:tube_coral_fan",
    ("minecraft:coral_fan", 1): "minecraft:brain_coral_fan",
    ("minecraft:coral_fan", 2): "minecraft:bubble_coral_fan",
    ("minecraft:coral_fan", 3): "minecraft:fire_coral_fan",
    ("minecraft:coral_fan", 4): "minecraft:horn_coral_fan",
})

# Results whose aux value is decorative/directional rather than a distinct
# item: keep the base item id.
AUX_RESULT_BASE = {
    "minecraft:banner", "minecraft:suspicious_stew", "minecraft:emptymap",
    "minecraft:piston", "minecraft:sticky_piston", "minecraft:dispenser",
    "minecraft:dropper", "minecraft:filled_map", "minecraft:firework_rocket",
    "piston", "sticky_piston", "dispenser", "dropper",
}

# Renamed legacy ids seen without data.
LEGACY_NAME = {
    "minecraft:brick_block": "minecraft:bricks",
    "minecraft:appleenchanted": "minecraft:enchanted_golden_apple",
    "minecraft:netherbrick": "minecraft:nether_brick",
    "minecraft:quartz_ore": "minecraft:quartz_ore",
    "minecraft:end_bricks": "minecraft:end_stone_bricks",
    "minecraft:grass": "minecraft:grass_block",
    "minecraft:stone_slab": "minecraft:smooth_stone_slab",
    "minecraft:lit_pumpkin": "minecraft:carved_pumpkin",
    "minecraft:snow_layer": "minecraft:snow_layer",
    "minecraft:log": "minecraft:oak_log",
    "minecraft:log2": "minecraft:acacia_log",
    "minecraft:planks": "minecraft:oak_planks",
}


def extract_brarchive(path, outdir):
    """Unpack a vanilla recipe archive into outdir."""
    """Unpack a .brarchive (8B magic, u32 count, u32 ver, N x 256B index
    records [namelen:u8][name:251B][size:u32le], then concatenated blobs)."""
    d = open(path, "rb").read()
    count = struct.unpack("<I", d[8:12])[0]
    pos = 16
    recs = []
    for _ in range(count):
        nl = d[pos]
        name = d[pos + 1: pos + 1 + nl].decode()
        size = struct.unpack("<I", d[pos + 252: pos + 256])[0]
        recs.append((name, size))
        pos += 256
    os.makedirs(outdir, exist_ok=True)
    off = pos
    for name, size in recs:
        with open(os.path.join(outdir, name), "wb") as f:
            f.write(d[off: off + size])
        off += size


def extract_all():
    """Extract every bundled vanilla data archive."""
    for bp in glob.glob(VERSIONS_GLOB):
        for arc in glob.glob(os.path.join(bp, "vanilla*/__brarchive/recipes.brarchive")):
            pack = arc.split("/behavior_packs/")[1].split("/")[0]
            extract_brarchive(arc, os.path.join(EXTRACT_DIR, pack))


def ver_key(name):
    """Sort key for versioned filenames."""
    if name == "vanilla":
        return (0,)
    m = re.match(r"vanilla_(\d+)\.(\d+)\.(\d+)", name)
    return tuple(int(x) for x in m.groups()) if m else (0,)


def norm_id(item):
    """Normalize a vanilla item identifier."""
    if ":" not in item:
        return "minecraft:" + item
    return item


UNMAPPED = set()


def resolve_ingredient(ing):
    """Map a recipe ingredient entry to an item id."""
    """-> list[str] of acceptable item ids, or None if unresolvable."""
    if isinstance(ing, str):
        return [norm_id(ing)]
    if not isinstance(ing, dict):
        return None
    if "tag" in ing:
        return TAG_MAP.get(ing["tag"])
    item = ing.get("item")
    if not item:
        return None
    rid = resolve_item_data(item, ing.get("data", 0))
    return [rid] if rid else None


def resolve_item_data(item, data):
    """Resolve item_data values into concrete item ids."""
    """Map a legacy item+data pair to a modern flattened id. Returns None
    (and records it) when the pair is unknown."""
    item = norm_id(item)
    data = data or 0
    if (item, data) in LEGACY_MAP:
        return LEGACY_MAP[(item, data)]
    if item in AUX_RESULT_BASE:
        return item
    if data == 0:
        return LEGACY_NAME.get(item, item)
    UNMAPPED.add(f"{item}:{data}")
    return None


def build():
    """Build the vanilla recipe table consumed by the matcher."""
    extract_all()
    packs = sorted(os.listdir(EXTRACT_DIR), key=ver_key)
    recipes = OrderedDict()
    for pack in packs:
        pdir = os.path.join(EXTRACT_DIR, pack)
        for fn in sorted(os.listdir(pdir)):
            try:
                d = json.load(open(os.path.join(pdir, fn)))
            except Exception:
                continue
            for key, v in d.items():
                if not key.startswith("minecraft:recipe_"):
                    continue
                typ = key.split("recipe_")[1]
                if typ not in ("shaped", "shapeless"):
                    continue
                ident = v.get("description", {}).get("identifier")
                if ident:
                    recipes[ident] = (ver_key(pack), typ, v)

    shaped, shapeless, skipped = [], [], 0
    for ident, (ver, typ, v) in recipes.items():
        tags = v.get("tags") or []
        if tags and "crafting_table" not in tags:
            skipped += 1
            continue
        result = v.get("result")
        if isinstance(result, list):
            result = result[0] if result else None
        if not isinstance(result, dict) or "item" not in result:
            skipped += 1
            continue
        out = resolve_item_data(result["item"], result.get("data", 0))
        if not out:
            skipped += 1
            continue
        count = result.get("count", 1)

        if typ == "shaped":
            pattern = v.get("pattern")
            key = v.get("key", {})
            if not pattern or not key:
                skipped += 1
                continue
            rkey = {}
            bad = False
            for ch, ing in key.items():
                ids = resolve_ingredient(ing)
                if not ids:
                    bad = True
                    break
                rkey[ch] = ids[0] if len(ids) == 1 else ids
            if bad:
                skipped += 1
                continue
            shaped.append({"pattern": pattern, "key": rkey, "out": out, "count": count})
        else:
            inputs = []
            bad = False
            for ing in v.get("ingredients", []):
                ids = resolve_ingredient(ing)
                if not ids:
                    bad = True
                    break
                n = 1
                if isinstance(ing, dict):
                    n = ing.get("count", 1) or 1
                val = ids[0] if len(ids) == 1 else ids
                for _ in range(n):
                    inputs.append(val)
            if bad or not inputs or len(inputs) > 9:
                skipped += 1
                continue
            shapeless.append({"inputs": inputs, "out": out, "count": count})

    return shaped, shapeless, skipped


def js_value(v, ind=0):
    """Serialize a Python value as a JS literal."""
    pad = "  " * ind
    if isinstance(v, dict):
        parts = []
        for k, x in v.items():
            parts.append(f'{pad}  {json.dumps(k)}: {js_value(x, ind + 1)}')
        return "{\n" + ",\n".join(parts) + "\n" + pad + "}"
    return json.dumps(v)


def main():
    """Extract vanilla recipes and emit vanillaRecipes.js."""
    shaped, shapeless, skipped = build()
    lines = [
        "// GENERATED by tools/generate_vanilla_recipes.py — do not edit.",
        "// Vanilla crafting-table recipes extracted from installed Bedrock",
        "// assets. Array values mean \"any of these item ids\" (item tags).",
        "",
        "export const VANILLA_SHAPED = [",
    ]
    for r in shaped:
        key = ", ".join(f"{json.dumps(k)}: {json.dumps(v)}" for k, v in r["key"].items())
        lines.append(
            "  { pattern: %s, key: { %s }, out: %s, count: %s },"
            % (json.dumps(r["pattern"]), key, json.dumps(r["out"]), r["count"])
        )
    lines += ["];", "", "export const VANILLA_SHAPELESS = ["]
    for r in shapeless:
        lines.append(
            "  { inputs: %s, out: %s, count: %s },"
            % (json.dumps(r["inputs"]), json.dumps(r["out"]), r["count"])
        )
    lines += ["];", ""]
    with open(OUT_JS, "w") as f:
        f.write("\n".join(lines))
    print(f"Wrote {OUT_JS}: {len(shaped)} shaped, {len(shapeless)} shapeless "
          f"({skipped} skipped: legacy data/furnace/non-table)")
    if UNMAPPED:
        print(f"Unmapped legacy item:data pairs ({len(UNMAPPED)}), recipes skipped:")
        for u in sorted(UNMAPPED):
            print("  ", u)


if __name__ == "__main__":
    main()
