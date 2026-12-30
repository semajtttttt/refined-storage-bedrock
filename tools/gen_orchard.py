"""Generate the Orchard (Sky Orchards port) content:

  - Resource trees: <type>_sapling (grows oak_log + <type>_leaves) whose
    leaves drop <type>_resin + <type>_acorn + saplings
  - Economy (Sky Orchards canon): 1 acorn + 1 resin -> 1 amber;
    amber smelts in a furnace into the real resource
  - Sapling bootstrap: oak sapling + 8x raw resource; replication:
    oak sapling + 8x <type>_acorn (the SF4 "surround" recipes)
  - Textures: luminance-tinted from the existing iron orchard sprites
  - Registration: terrain_texture.json, item_texture.json, en_US.lang

Mob-drop trees (bone/slime/bacon) and modded-metal trees (tin/lead/nickel/
silver/osmium/cobalt/ardite) are intentionally absent.

Run:  python3 tools/gen_orchard.py
"""

import json, os
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BP = os.path.join(ROOT, "Orchard_BP")
RP = os.path.join(ROOT, "Orchard_RP")
MA_RP = os.path.join(ROOT, "MysticalAgriculture_RP")

# type: (resource item, tint, display name)
TREES = {
    "dirt":       ("minecraft:dirt",          "#7A5230", "Dirt"),
    "petrified":  ("minecraft:cobblestone",   "#6E6E6E", "Petrified"),
    "clay":       ("minecraft:clay_ball",     "#9FA4B1", "Clay"),
    "gravel":     ("minecraft:gravel",        "#8A857C", "Gravel"),
    "sand":       ("minecraft:sand",          "#D9CD9E", "Sand"),
    "coal":       ("minecraft:coal",          "#26262B", "Coal"),
    "cottonwood": ("minecraft:oak_log",       "#A3C585", "Cottonwood"),
    "iron":       ("minecraft:iron_ingot",    "#C1B4A6", "Iron"),
    "copper":     ("minecraft:copper_ingot",  "#C77B4A", "Copper"),
    "gold":       ("minecraft:gold_ingot",    "#F5CE3E", "Gold"),
    "redstone":   ("minecraft:redstone",      "#E62E2E", "Redstone"),
    "lapis":      ("minecraft:lapis_lazuli",  "#3B5FB4", "Lapis"),
    "diamond":    ("minecraft:diamond",       "#4FE0D0", "Diamond"),
    "emerald":    ("minecraft:emerald",       "#41D96B", "Emerald"),
    "quartz":     ("minecraft:quartz",        "#EFE5DB", "Quartz"),
    "netherrack": ("minecraft:netherrack",    "#5E2B2B", "Netherrack"),
    "glowstone":  ("minecraft:glowstone_dust","#E8B93F", "Glowstone"),
    "obsidian":   ("minecraft:obsidian",      "#2E2044", "Obsidian"),
    "prosperity": ("ma:prosperity_shard",     "#9B7ED9", "Prosperity"),
    "donut":      ("minecraft:bread",         "#F5A6C0", "Donut"),
    "cookie":     ("minecraft:cookie",        "#B5793F", "Cookie"),
}

# Trees already in the pack (regenerated here for consistency).
EXISTING = ["coal", "copper", "diamond", "gold", "iron", "quartz"]

SAPLING_HOSTS = [
    "minecraft:dirt", "minecraft:grass_block", "minecraft:podzol",
    "minecraft:mud", "minecraft:muddy_mangrove_roots", "minecraft:farmland",
    "minecraft:coarse_dirt", "minecraft:moss_block", "minecraft:mycelium",
    "minecraft:dirt_with_roots",
]


def _hex(c):
    """Parse '#RRGGBB' into an (r,g,b) tuple."""
    return tuple(int(c[i:i + 2], 16) for i in (1, 3, 5))


def _lum(rgb):
    """Rec.601 luminance of an RGB tuple."""
    return 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]


def tint_lum(img, target):
    """Recolor every opaque pixel to `target` hue scaled by its own
    luminance — keeps shading/outline contrast, changes the hue."""
    tr, tg, tb = _hex(target)
    out = img.copy()
    px = out.load()
    for y in range(out.height):
        for x in range(out.width):
            r, g, b, a = px[x, y]
            if a == 0:
                continue
            k = _lum((r, g, b)) / 170.0
            px[x, y] = (
                min(255, int(tr * k + 12)),
                min(255, int(tg * k + 12)),
                min(255, int(tb * k + 12)),
                a,
            )
    return out


def make_amber(color):
    """Simple faceted amber gem sprite on transparent 16x16."""
    tr, tg, tb = _hex(color)
    img = Image.new("RGBA", (16, 16), (0, 0, 0, 0))
    px = img.load()
    # octagon blob
    for y in range(16):
        for x in range(16):
            dx, dy = abs(x - 7.5), abs(y - 7.5)
            if dx + dy <= 8.6:
                v = 1.0 - (dx + dy) / 12.0
                px[x, y] = (
                    min(255, int(tr * v + 40)),
                    min(255, int(tg * v + 40)),
                    min(255, int(tb * v + 40)),
                    235,
                )
    # highlight fleck
    for x, y in [(5, 5), (6, 5), (5, 6), (6, 6), (4, 6)]:
        px[x, y] = (min(255, tr + 90), min(255, tg + 90), min(255, tb + 90), 245)
    return img


def make_sapling(color, seed=0):
    """Proper sapling sprite: brown stem at bottom, rounded tinted foliage
    cluster on top with shade variation + a couple of see-through flecks
    (like the vanilla oak sapling silhouette)."""
    import random
    rnd = random.Random("sap" + str(seed) + color)
    tr, tg, tb = _hex(color)
    img = Image.new("RGBA", (16, 16), (0, 0, 0, 0))
    px = img.load()
    # foliage blob: ellipse centered (8, 6), rx ~5, ry ~5
    for y in range(2, 12):
        for x in range(16):
            d = ((x - 7.5) / 5.2) ** 2 + ((y - 6.0) / 5.0) ** 2
            if d > 1.0:
                continue
            v = 0.62 + (1.0 - d) * 0.38 + rnd.uniform(-0.08, 0.08)
            if rnd.random() < 0.10:  # see-through flecks
                continue
            px[x, y] = (
                min(255, int(tr * v)),
                min(255, int(tg * v)),
                min(255, int(tb * v)),
                255,
            )
    # stem: 2px wide, rows 12-15, dark brown
    for y in range(11, 16):
        for x in (7, 8):
            px[x, y] = (74 + rnd.randint(-10, 10), 52 + rnd.randint(-8, 8), 30, 255)
    return img


def punch_holes(img, frac, seed):
    """Knock out `frac` of opaque pixels to alpha 0 — leaf cutout gaps so the
    block sees through like vanilla leaves."""
    import random
    rnd = random.Random(seed)
    out = img.copy()
    px = out.load()
    for y in range(out.height):
        for x in range(out.width):
            if px[x, y][3] > 0 and rnd.random() < frac:
                px[x, y] = (0, 0, 0, 0)
    return out


def write_json(path, obj):
    """Write a JSON file with indent + trailing newline."""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w") as f:
        json.dump(obj, f, indent=2)
        f.write("\n")


def item_json(item_id, icon, food=False):
    """Orchard item JSON: icon + display name + stack 64 (acorns edible)."""
    comps = {
        "minecraft:icon": icon,
        "minecraft:display_name": {"value": f"item.{item_id}.name"},
        "minecraft:max_stack_size": 64,
    }
    if food:
        # SF4 acorns are edible (poor food, eaten fast).
        comps["minecraft:food"] = {"nutrition": 1, "saturation_modifier": 0.3, "can_always_eat": True}
        comps["minecraft:use_animation"] = "eat"
        comps["minecraft:use_modifiers"] = {"use_duration": 1.0}
    return {
        "format_version": "1.21.50",
        "minecraft:item": {
            "description": {"identifier": item_id, "menu_category": {"category": "items"}},
            "components": comps,
        },
    }


def sapling_json(t):
    """Resource sapling block: 4 growth stages, dirt-family hosts."""
    return {
        "format_version": "1.21.50",
        "minecraft:block": {
            "description": {
                "identifier": f"orchard:{t}_sapling",
                "menu_category": {"category": "nature"},
                "states": {"orchard:growth": [0, 1, 2, 3]},
            },
            "components": {
                "minecraft:display_name": f"tile.orchard:{t}_sapling.name",
                "minecraft:geometry": "geometry.orchard_crop_cross",
                "minecraft:material_instances": {
                    "*": {"texture": f"orchard_sapling_{t}", "render_method": "alpha_test"}
                },
                "minecraft:collision_box": False,
                "minecraft:selection_box": {"origin": [-4, 0, -4], "size": [8, 12, 8]},
                "minecraft:destructible_by_mining": {"seconds_to_destroy": 0.05},
                "minecraft:loot": f"loot_tables/blocks/{t}_sapling.json",
                "ma:orchard_sapling": {},
                "minecraft:tick": {"looping": True, "interval_range": [240, 480]},
                "minecraft:placement_filter": {
                    "conditions": [{"allowed_faces": ["up"], "block_filter": SAPLING_HOSTS}]
                },
                "minecraft:destructible_by_explosion": {"explosion_resistance": 3600.0},
            },
        },
    }


def leaves_json(t):
    """Resource leaves block: opaque tinted tile + leaf loot."""
    return {
        "format_version": "1.21.50",
        "minecraft:block": {
            "description": {
                "identifier": f"orchard:{t}_leaves",
                "menu_category": {"category": "nature"},
            },
            "components": {
                "minecraft:display_name": f"tile.orchard:{t}_leaves.name",
                "minecraft:geometry": "minecraft:geometry.full_block",
                "minecraft:material_instances": {
                    "*": {"texture": f"orchard_leaves_{t}", "render_method": "alpha_test"}
                },
                "minecraft:destructible_by_mining": {"seconds_to_destroy": 0.3},
                "minecraft:loot": f"loot_tables/blocks/{t}_leaves.json",
                "minecraft:destructible_by_explosion": {"explosion_resistance": 3600.0},
            },
        },
    }


def leaves_loot(t):
    """Leaf drops: resin 1-2, acorn 0-1, sapling ~8%."""
    return {
        "pools": [
            {"rolls": 1, "entries": [{"type": "item", "name": f"orchard:{t}_resin", "weight": 1,
                                      "functions": [{"function": "set_count", "count": {"min": 1, "max": 2}}]}]},
            {"rolls": 1, "entries": [{"type": "item", "name": f"orchard:{t}_acorn", "weight": 1,
                                      "functions": [{"function": "set_count", "count": {"min": 0, "max": 1}}]}]},
            {"rolls": 1, "entries": [{"type": "item", "name": f"orchard:{t}_sapling", "weight": 1,
                                      "conditions": [{"condition": "random_chance", "chance": 0.08}]}]},
        ]
    }


def sapling_loot(t):
    """Sapling drops itself."""
    return {"pools": [{"rolls": 1, "entries": [{"type": "item", "name": f"orchard:{t}_sapling", "weight": 1}]}]}


def shapeless(name, ingredients, result_id, count=1):
    """Shapeless recipe JSON with dirt unlock (always shown)."""
    # unlock context on dirt -> effectively always shown in the recipe book.
    return {
        "format_version": "1.20.10",
        "minecraft:recipe_shapeless": {
            "description": {"identifier": f"orchard:{name}"},
            "tags": ["crafting_table"],
            "ingredients": [{"item": i} for i in ingredients],
            "result": {"item": result_id, "count": count},
            "unlock": [{"item": "minecraft:dirt"}],
        },
    }


def furnace(name, input_id, output_id):
    """Furnace recipe JSON (amber -> resource), dirt unlock."""
    return {
        "format_version": "1.20.10",
        "minecraft:recipe_furnace": {
            "description": {"identifier": f"orchard:{name}"},
            "tags": ["furnace", "blast_furnace", "smoker"],
            "input": input_id,
            "output": output_id,
            "unlock": [{"item": "minecraft:dirt"}],
        },
    }


def main():
    """Generate all orchard content and register textures + lang."""
    tex_dir = os.path.join(RP, "textures")
    item_dir = os.path.join(tex_dir, "items")
    blk_dir = os.path.join(tex_dir, "blocks")
    ma_blk_dir = os.path.join(MA_RP, "textures", "blocks")
    os.makedirs(item_dir, exist_ok=True)
    os.makedirs(blk_dir, exist_ok=True)

    load = lambda p: Image.open(p).convert("RGBA")
    base_sapling = load(os.path.join(blk_dir, "orchard_sapling_iron.png"))
    # Leaf art prefers the real vanilla oak texture (desaturated + tinted per
    # tree, alpha holes kept) — see tools/gen_vanilla_tints.py. Falls back to
    # the procedural iron-leaf base + punched holes when vanilla assets are
    # absent.
    vanilla_oak = os.path.join(
        os.environ.get(
            "VANILLA_BLOCKS",
            "/var/home/jtaylor91/Games/mcpelauncher/data/mcpelauncher/versions/"
            "1.26.44.3/assets/assets/resource_packs/vanilla/textures/blocks",
        ),
        "leaves_oak.tga",
    )
    vanilla_leaves = load(vanilla_oak) if os.path.exists(vanilla_oak) else None
    base_leaves = load(os.path.join(blk_dir, "orchard_leaves_iron.png"))
    base_acorn = load(os.path.join(item_dir, "orchard_iron_acorn.png"))
    base_resin = load(os.path.join(item_dir, "orchard_iron_resin.png"))
    base_bonsai = load(os.path.join(ma_blk_dir, "ma_bonsai_orchard_iron.png"))

    terrain, items_tex, lang = {}, {}, {}

    for t, (res, color, name) in TREES.items():
        # blocks
        write_json(os.path.join(BP, "blocks", f"{t}_sapling.json"), sapling_json(t))
        write_json(os.path.join(BP, "blocks", f"{t}_leaves.json"), leaves_json(t))
        # items
        write_json(os.path.join(BP, "items", f"{t}_acorn.json"), item_json(f"orchard:{t}_acorn", f"orchard_{t}_acorn", food=True))
        write_json(os.path.join(BP, "items", f"{t}_resin.json"), item_json(f"orchard:{t}_resin", f"orchard_{t}_resin"))
        write_json(os.path.join(BP, "items", f"{t}_amber.json"), item_json(f"orchard:{t}_amber", f"orchard_{t}_amber"))
        # loot
        write_json(os.path.join(BP, "loot_tables", "blocks", f"{t}_leaves.json"), leaves_loot(t))
        write_json(os.path.join(BP, "loot_tables", "blocks", f"{t}_sapling.json"), sapling_loot(t))
        # recipes
        write_json(os.path.join(BP, "recipes", f"{t}_amber.json"),
                   shapeless(f"{t}_amber", [f"orchard:{t}_acorn", f"orchard:{t}_resin"], f"orchard:{t}_amber"))
        write_json(os.path.join(BP, "recipes", f"{t}_amber_smelt.json"),
                   furnace(f"{t}_amber_smelt", f"orchard:{t}_amber", res))
        write_json(os.path.join(BP, "recipes", f"{t}_sapling_craft.json"),
                   shapeless(f"{t}_sapling_craft", ["minecraft:oak_sapling"] + [res] * 8, f"orchard:{t}_sapling"))
        write_json(os.path.join(BP, "recipes", f"{t}_sapling_acorn.json"),
                   shapeless(f"{t}_sapling_acorn", ["minecraft:oak_sapling"] + [f"orchard:{t}_acorn"] * 8, f"orchard:{t}_sapling"))
        # textures
        make_sapling(color, seed=t).save(os.path.join(blk_dir, f"orchard_sapling_{t}.png"))
        leaves_img = tint_lum(vanilla_leaves, color) if vanilla_leaves is not None else punch_holes(tint_lum(base_leaves, color), 0.42, t)
        leaves_img.save(os.path.join(blk_dir, f"orchard_leaves_{t}.png"))
        tint_lum(base_acorn, color).save(os.path.join(item_dir, f"orchard_{t}_acorn.png"))
        tint_lum(base_resin, color).save(os.path.join(item_dir, f"orchard_{t}_resin.png"))
        make_amber(color).save(os.path.join(item_dir, f"orchard_{t}_amber.png"))
        tint_lum(base_bonsai, color).save(os.path.join(ma_blk_dir, f"ma_bonsai_orchard_{t}.png"))
        terrain[f"orchard_sapling_{t}"] = {"textures": f"textures/blocks/orchard_sapling_{t}"}
        terrain[f"orchard_leaves_{t}"] = {"textures": f"textures/blocks/orchard_leaves_{t}"}
        items_tex[f"orchard_{t}_acorn"] = {"textures": f"textures/items/orchard_{t}_acorn"}
        items_tex[f"orchard_{t}_resin"] = {"textures": f"textures/items/orchard_{t}_resin"}
        items_tex[f"orchard_{t}_amber"] = {"textures": f"textures/items/orchard_{t}_amber"}
        lang[f"tile.orchard:{t}_sapling.name"] = f"{name} Sapling"
        lang[f"tile.orchard:{t}_leaves.name"] = f"{name} Leaves"
        lang[f"item.orchard:{t}_acorn.name"] = f"{name} Acorn"
        lang[f"item.orchard:{t}_resin.name"] = f"{name} Resin"
        lang[f"item.orchard:{t}_amber.name"] = f"{name} Amber"

    # SF4's documented "alternative" amber (resin-mix bootstrap).
    write_json(os.path.join(BP, "recipes", "iron_amber_alt.json"),
               shapeless("iron_amber_alt",
                         ["orchard:coal_resin", "orchard:sand_resin",
                          "orchard:clay_resin", "orchard:gravel_resin"],
                         "orchard:iron_amber"))

    # remove the pre-amber direct-conversion recipes
    for t, (res, _, _) in TREES.items():
        short = res.split(":")[1]
        for old in (f"{t}_acorn_to_{short}.json", f"{t}_resin_to_{short}.json"):
            p = os.path.join(BP, "recipes", old)
            if os.path.exists(p):
                os.remove(p)
                print("removed", old)

    # registration
    tt_path = os.path.join(tex_dir, "terrain_texture.json")
    tt = json.load(open(tt_path))
    tt.setdefault("texture_data", {}).update(terrain)
    write_json(tt_path, tt)

    it_path = os.path.join(tex_dir, "item_texture.json")
    it = json.load(open(it_path))
    it.setdefault("texture_data", {}).update(items_tex)
    write_json(it_path, it)

    # lang: rewrite orchard entries wholesale (strip old, append new)
    lang_path = os.path.join(RP, "texts", "en_US.lang")
    lines = [l for l in open(lang_path).read().splitlines() if not l.startswith(("tile.orchard:", "item.orchard:"))]
    lines.append("\n## Orchard trees (resin/acorn/amber)")
    for k, v in lang.items():
        lines.append(f"{k}={v}")
    with open(lang_path, "w") as f:
        f.write("\n".join(lines) + "\n")

    print(f"orchard: {len(TREES)} tree types, {len(terrain)} terrain + {len(items_tex)} item textures, {len(lang)} lang entries")


if __name__ == "__main__":
    main()
