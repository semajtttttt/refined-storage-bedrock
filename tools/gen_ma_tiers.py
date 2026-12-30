"""Generate the Mystical Agriculture tier content:

  - Prosperity Shard item + prosperity/inferium ore blocks (with deepslate
    variants), loot tables, and underground ore features
  - Tier essences: prudentium/tertium/imperium/supremium
  - Tiered inferium seeds + crops (T2..T5) with scaled essence drops
  - Tiered farmland blocks (inferium..supremium) that boost crop yield
  - Shapeless recipes: 4 essence + 1 prosperity shard -> 4 next-tier essence;
    1 seeds + 4 next-tier essence -> next-tier seeds
  - Textures: hue-shifted inferium sprites for tiers, recolored silicon-ore
    art for ores, procedural dirt+tinted-top farmland faces
  - Registration: terrain_texture.json, item_texture.json, en_US.lang

Run:  python3 tools/gen_ma_tiers.py
"""

import json, os
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BP = os.path.join(ROOT, "MysticalAgriculture_BP")
RP = os.path.join(ROOT, "MysticalAgriculture_RP")

# MA-flavored tier colors (approximate the Java mod's palette).
TIERS = [
    ("inferium",    "#A8D96F"),
    ("prudentium",  "#4CAF50"),
    ("tertium",     "#F0A32E"),
    ("imperium",    "#4FC3F7"),
    ("supremium",   "#E8607A"),
]
TIER_NAMES = [t[0] for t in TIERS]
TIER_ESSENCE = {t: f"ma:{t}_essence" for t in TIER_NAMES}
PROSPERITY = "#EDE3F5"


def _hex(c):
    """Parse '#RRGGBB' into an (r,g,b) tuple."""
    return tuple(int(c[i:i + 2], 16) for i in (1, 3, 5))


def _lum(rgb):
    """Rec.601 luminance of an RGB tuple."""
    return 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]


def tint_green(img, target):
    """Recolor green-dominant pixels to `target` hue, preserving luminance
    ratio against the target's mid color. Transparent/other hues untouched."""
    tr, tg, tb = _hex(target)
    tl = _lum((tr, tg, tb)) or 1
    out = img.copy()
    px = out.load()
    for y in range(out.height):
        for x in range(out.width):
            r, g, b, a = px[x, y]
            if a == 0 or not (g > r and g >= b):
                continue
            k = _lum((r, g, b)) / 160.0  # inferium mid-green ~ (118,178,30)
            px[x, y] = (
                min(255, int(tr * k)),
                min(255, int(tg * k)),
                min(255, int(tb * k)),
                a,
            )
    return out


def tint_bright(img, target):
    """Recolor bright/high-luminance pixels (the crystal/gem flecks on the
    silicon ore sprite) to `target`; dark stone body untouched."""
    tr, tg, tb = _hex(target)
    out = img.copy()
    px = out.load()
    for y in range(out.height):
        for x in range(out.width):
            r, g, b, a = px[x, y]
            if a == 0 or _lum((r, g, b)) < 150:
                continue
            k = _lum((r, g, b)) / 230.0
            px[x, y] = (
                min(255, int(tr * k)),
                min(255, int(tg * k)),
                min(255, int(tb * k)),
                a,
            )
    return out


def write_json(path, obj):
    """Write a JSON file with indent + trailing newline."""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w") as f:
        json.dump(obj, f, indent=2)
        f.write("\n")


def item_json(item_id, icon):
    """Standard MA item JSON: icon + display name + stack of 64."""
    return {
        "format_version": "1.21.50",
        "minecraft:item": {
            "description": {"identifier": item_id, "menu_category": {"category": "items"}},
            "components": {
                "minecraft:icon": icon,
                "minecraft:display_name": {"value": f"item.{item_id}.name"},
                "minecraft:max_stack_size": 64,
            },
        },
    }


def seed_json(seed_id, crop_id, icon):
    """Seed item JSON: item + block_placer onto its crop block."""
    d = item_json(seed_id, icon)
    d["minecraft:item"]["components"]["minecraft:block_placer"] = {"block": crop_id}
    return d


def crop_block_json(crop_id, texture_base):
    """Crop block matching the existing ma crop model: 8 growth stages on a
    cross geometry, breakable instantly, plantable on any farmland."""
    farm_hosts = ["minecraft:farmland"] + [f"ma:{t}_farmland" for t in TIER_NAMES]
    perms = [
        {
            "condition": f"q.block_state('ma:growth') == {i}",
            "components": {
                "minecraft:geometry": "geometry.ma_crop_cross",
                "minecraft:material_instances": {"*": {"texture": f"{texture_base}_{i}", "render_method": "alpha_test"}},
            },
        }
        for i in range(8)
    ]
    return {
        "format_version": "1.21.50",
        "minecraft:block": {
            "description": {
                "identifier": crop_id,
                "menu_category": {"category": "none"},
                "states": {"ma:growth": list(range(8))},
            },
            "components": {
                "minecraft:display_name": f"tile.{crop_id}.name",
                "minecraft:geometry": "geometry.ma_crop_cross",
                "minecraft:material_instances": {"*": {"texture": f"{texture_base}_0", "render_method": "alpha_test"}},
                "minecraft:collision_box": False,
                "minecraft:selection_box": {"origin": [-6, 0, -6], "size": [12, 14, 12]},
                "minecraft:destructible_by_mining": {"seconds_to_destroy": 0.05},
                "minecraft:loot": f"loot_tables/blocks/{crop_id.split(':')[1]}.json",
                "minecraft:placement_filter": {"conditions": [{"allowed_faces": ["up"], "block_filter": farm_hosts}]},
                "minecraft:destructible_by_explosion": {"explosion_resistance": 3600.0},
            },
            "permutations": perms,
        },
    }


def farmland_json(farm_id, tex):
    """Tiered farmland: 15/16-height block (matches vanilla farmland),
    striped top face + dirt sides, ma:moist hydration state like vanilla
    dry/wet farmland."""
    return {
        "format_version": "1.21.50",
        "minecraft:block": {
            "description": {
                "identifier": farm_id,
                "menu_category": {"category": "construction"},
                "states": {"ma:moist": [0, 1]},
            },
            "components": {
                "minecraft:display_name": f"tile.{farm_id}.name",
                "minecraft:geometry": "geometry.ma_farmland",
                "minecraft:material_instances": {
                    "up": {"texture": f"{tex}_top", "render_method": "alpha_test"},
                    "*": {"texture": f"{tex}_side", "render_method": "alpha_test",
                          "ambient_occlusion": False, "face_dimming": False},
                },
                "ma:farmland": {},
                "minecraft:tick": {"looping": True, "interval_range": [80, 140]},
                "minecraft:collision_box": {"origin": [-8, 0, -8], "size": [16, 15, 16]},
                "minecraft:selection_box": {"origin": [-8, 0, -8], "size": [16, 15, 16]},
                "minecraft:destructible_by_mining": {"seconds_to_destroy": 0.6},
                "minecraft:destructible_by_explosion": {"explosion_resistance": 0.6},
            },
            # moist=1 swaps the top face for the darker hydrated texture
            "permutations": [
                {
                    "condition": "q.block_state('ma:moist') == 1",
                    "components": {
                        "minecraft:material_instances": {
                            "up": {"texture": f"{tex}_top_moist", "render_method": "alpha_test"},
                            "*": {"texture": f"{tex}_side", "render_method": "alpha_test",
                                  "ambient_occlusion": False, "face_dimming": False},
                        },
                    },
                },
            ],
        },
    }


def ore_block_json(block_id, tex):
    """Ore block JSON: mining loot + ore texture."""
    return {
        "format_version": "1.21.50",
        "minecraft:block": {
            "description": {"identifier": block_id, "menu_category": {"category": "nature"}},
            "components": {
                "minecraft:display_name": f"tile.{block_id}.name",
                "minecraft:geometry": "minecraft:geometry.full_block",
                "minecraft:material_instances": {"*": {"texture": tex, "render_method": "opaque"}},
                "minecraft:destructible_by_mining": {"seconds_to_destroy": 1.4},
                "minecraft:destructible_by_explosion": {"explosion_resistance": 3.0},
                "minecraft:loot": f"loot_tables/blocks/{block_id.split(':')[1]}.json",
            },
        },
    }


def ore_loot(item_id, lo, hi):
    """Ore loot table: 1-3 of the shard/essence item."""
    return {
        "pools": [
            {
                "rolls": 1,
                "entries": [
                    {
                        "type": "item",
                        "name": item_id,
                        "weight": 1,
                        "functions": [{"function": "set_count", "count": {"min": lo, "max": hi}}],
                    }
                ],
            }
        ]
    }


def crop_loot(seed_id, essence_id, lo, hi):
    """Crop loot table: seeds back + tier-scaled essence drop."""
    return {
        "pools": [
            {"rolls": 1, "entries": [{"type": "item", "name": seed_id, "weight": 1}]},
            {
                "rolls": 1,
                "entries": [
                    {
                        "type": "item",
                        "name": essence_id,
                        "weight": 1,
                        "functions": [{"function": "set_count", "count": {"min": lo, "max": hi}}],
                    }
                ],
            },
        ]
    }


def shapeless_recipe(name, ingredients, result_id, count=1, unlock_item=None):
    """Shapeless recipe JSON with dirt unlock (always shown)."""
    return {
        "format_version": "1.21.50",
        "minecraft:recipe_shapeless": {
            "description": {"identifier": f"ma:{name}"},
            "tags": ["crafting_table"],
            "ingredients": [{"item": i} for i in ingredients],
            "result": {"item": result_id, "count": count},
            # 1.20+ recipes require unlock context, else they never show.
            "unlock": [{"item": unlock_item or ingredients[0]}],
        },
    }


def ore_feature(feat_id, ore, deep_ore):
    """minecraft:ore_feature replacing stone/deepslate hosts."""
    return {
        "format_version": "1.13.0",
        "minecraft:ore_feature": {
            "description": {"identifier": feat_id},
            "count": 6,
            "replace_rules": [
                {
                    "places_block": ore,
                    "may_replace": [
                        {"name": "minecraft:stone"},
                        {"name": "minecraft:granite"},
                        {"name": "minecraft:diorite"},
                        {"name": "minecraft:andesite"},
                    ],
                },
                {
                    "places_block": deep_ore,
                    "may_replace": [{"name": "minecraft:deepslate"}, {"name": "minecraft:tuff"}],
                },
            ],
        },
    }


def feature_rule(rule_id, feat_id, iterations, y_lo, y_hi):
    """Underground ore placement rule: overworld, uniform y range."""
    return {
        "format_version": "1.13.0",
        "minecraft:feature_rules": {
            "description": {"identifier": rule_id, "places_feature": feat_id},
            "conditions": {
                "placement_pass": "underground_pass",
                "minecraft:biome_filter": [
                    {"any_of": [
                        {"test": "has_biome_tag", "operator": "==", "value": "overworld"},
                        {"test": "has_biome_tag", "operator": "==", "value": "overworld_generation"},
                    ]}
                ],
            },
            "distribution": {
                "iterations": iterations,
                "coordinate_eval_order": "zyx",
                "x": {"distribution": "uniform", "extent": [0, 16]},
                "y": {"distribution": "uniform", "extent": [y_lo, y_hi]},
                "z": {"distribution": "uniform", "extent": [0, 16]},
            },
        },
    }


def _stripe_top(tr, tg, tb, moist, seed=0):
    """Java-MA-style tiered farmland top: diagonal two-tone stripes in the
    tier color. `moist` darkens everything like hydrated vanilla soil."""
    import random
    rnd = random.Random(seed)
    damp = 0.6 if moist else 1.0
    img = Image.new("RGBA", (16, 16))
    px = img.load()
    for y in range(16):
        for x in range(16):
            f = 0.62 if ((x + y) % 8) < 3 else 1.0
            f *= 1.0 + rnd.uniform(-0.05, 0.05)
            px[x, y] = (min(255, int(tr * f * damp)),
                        min(255, int(tg * f * damp)),
                        min(255, int(tb * f * damp)), 255)
    return img


def make_farmland_texture(name, top_hex):
    """Farmland faces: brown dirt side + tier-tinted top."""
    """16x16 dirt face: brown noise; top face gets the tier color seeded in
    like moisture-darkened, tinted soil."""
    tr0, tg0, tb0 = _hex(top_hex)
    # Prefer real vanilla art when available: farmland_dry.png desaturated +
    # tier-tinted for the top, dirt.png lightly tinted for the side — same
    # treatment as tools/gen_vanilla_tints.py.
    vanilla = os.path.join(
        os.environ.get(
            "VANILLA_BLOCKS",
            "/var/home/jtaylor91/Games/mcpelauncher/data/mcpelauncher/versions/"
            "1.26.44.3/assets/assets/resource_packs/vanilla/textures/blocks",
        ),
    )
    dry_p, dirt_p = os.path.join(vanilla, "farmland_dry.png"), os.path.join(vanilla, "dirt.png")
    if os.path.exists(dry_p) and os.path.exists(dirt_p):
        tr, tg, tb = _hex(top_hex)

        def desat_tint(img, strength):
            out = img.convert("RGBA")
            px = out.load()
            for y in range(out.height):
                for x in range(out.width):
                    r, g, b, a = px[x, y]
                    if a == 0:
                        continue
                    k = _lum((r, g, b)) / 170.0
                    tint = (min(255, int(tr * k + 12)),
                            min(255, int(tg * k + 12)),
                            min(255, int(tb * k + 12)))
                    px[x, y] = (
                        int(r * (1 - strength) + tint[0] * strength),
                        int(g * (1 - strength) + tint[1] * strength),
                        int(b * (1 - strength) + tint[2] * strength), a)
            return out

        def multiply_tint(img, gain=200):
            out = img.convert("RGBA")
            px = out.load()
            for y in range(out.height):
                for x in range(out.width):
                    r, g, b, a = px[x, y]
                    if a == 0:
                        continue
                    px[x, y] = (min(255, int(r * tr / gain)),
                                min(255, int(g * tg / gain)),
                                min(255, int(b * tb / gain)), a)
            return out

        side = desat_tint(Image.open(dirt_p), 0.45)
        return side, _stripe_top(tr, tg, tb, False), _stripe_top(tr, tg, tb, True)
    import random
    rnd = random.Random(name)
    side = Image.new("RGBA", (16, 16))
    sp = side.load()
    for y in range(16):
        for x in range(16):
            v = rnd.randint(-18, 18)
            sp[x, y] = (max(0, 134 + v), max(0, 96 + v), max(0, 67 + v), 255)
    top = Image.new("RGBA", (16, 16))
    tp = top.load()
    tr, tg, tb = _hex(top_hex)
    for y in range(16):
        for x in range(16):
            v = rnd.randint(-16, 16)
            # tinted soil: blend tier color over darker dirt
            f = 0.55 + v / 90.0
            tp[x, y] = (
                min(255, int((tr * 0.55 + 80 * 0.45) * f + 30)),
                min(255, int((tg * 0.55 + 56 * 0.45) * f + 26)),
                min(255, int((tb * 0.55 + 38 * 0.45) * f + 18)),
                255,
            )
    moist = top.point(lambda v: int(v * 0.6)) if hasattr(top, "point") else top
    return side, top, _stripe_top(tr, tg, tb, True)


def make_shard_texture():
    """Prosperity shard sprite: pale-violet crystal."""
    """Prosperity shard: pale-violet crystal on transparent 16x16."""
    tr, tg, tb = _hex(PROSPERITY)
    img = Image.new("RGBA", (16, 16), (0, 0, 0, 0))
    px = img.load()
    pts = [(8, 2), (7, 3), (9, 3), (6, 4), (10, 4), (7, 5), (9, 5), (6, 6), (10, 6),
           (7, 7), (9, 7), (5, 8), (11, 8), (6, 9), (10, 9), (7, 10), (9, 10),
           (8, 11), (7, 12), (9, 12), (8, 13)]
    for x, y in pts:
        px[x, y] = (tr, tg, tb, 255)
    for x, y in [(8, 3), (7, 4), (8, 4), (8, 5), (7, 6), (8, 6), (8, 7), (7, 8), (8, 8), (8, 9), (8, 10), (7, 11)]:
        px[x, y] = (max(0, tr - 70), max(0, tg - 70), max(0, tb - 55), 255)
    return img


def main():
    """Generate all tier content and register textures + lang."""
    tex_dir = os.path.join(RP, "textures")
    item_dir = os.path.join(RP, "textures", "items")
    blk_dir = os.path.join(RP, "textures", "blocks")
    os.makedirs(item_dir, exist_ok=True)
    os.makedirs(blk_dir, exist_ok=True)

    terrain = {}
    items_tex = {}
    lang = {}

    def load(p):
        """Open an image as RGBA."""
        return Image.open(p).convert("RGBA")

    # ---------- ores ----------
    write_json(os.path.join(BP, "items", "prosperity_shard.json"), item_json("ma:prosperity_shard", "ma_prosperity_shard"))
    make_shard_texture().save(os.path.join(item_dir, "ma_prosperity_shard.png"))
    items_tex["ma_prosperity_shard"] = {"textures": "textures/items/ma_prosperity_shard"}
    lang["item.ma:prosperity_shard.name"] = "Prosperity Shard"

    silicon = load(os.path.join(ROOT, "RefinedStorage_RP", "textures", "blocks", "rs_silicon_ore.png"))
    d_silicon = load(os.path.join(ROOT, "RefinedStorage_RP", "textures", "blocks", "rs_deepslate_silicon_ore.png"))
    for ore, deep, item, name, color in [
        ("prosperity_ore", "deepslate_prosperity_ore", "ma:prosperity_shard", "Prosperity Ore", "#8B6BC4"),
        ("inferium_ore", "deepslate_inferium_ore", "ma:inferium_essence", "Inferium Ore", "#7FCB45"),
    ]:
        write_json(os.path.join(BP, "blocks", f"{ore}.json"), ore_block_json(f"ma:{ore}", f"ma_{ore}"))
        write_json(os.path.join(BP, "blocks", f"{deep}.json"), ore_block_json(f"ma:{deep}", f"ma_{deep}"))
        write_json(os.path.join(BP, "loot_tables", "blocks", f"{ore}.json"), ore_loot(item, 1, 3))
        write_json(os.path.join(BP, "loot_tables", "blocks", f"{deep}.json"), ore_loot(item, 1, 3))
        tint_bright(silicon, color).save(os.path.join(blk_dir, f"ma_{ore}.png"))
        tint_bright(d_silicon, color).save(os.path.join(blk_dir, f"ma_{deep}.png"))
        terrain[f"ma_{ore}"] = {"textures": f"textures/blocks/ma_{ore}"}
        terrain[f"ma_{deep}"] = {"textures": f"textures/blocks/ma_{deep}"}
        lang[f"tile.ma:{ore}.name"] = name
        lang[f"tile.ma:{deep}.name"] = f"Deepslate {name}"

    write_json(os.path.join(BP, "features", "prosperity_ore_feature.json"),
               ore_feature("ma:prosperity_ore_feature", "ma:prosperity_ore", "ma:deepslate_prosperity_ore"))
    write_json(os.path.join(BP, "feature_rules", "overworld_underground_prosperity_ore_feature.json"),
               feature_rule("ma:overworld_underground_prosperity_ore_feature", "ma:prosperity_ore_feature", 8, -32, 48))
    write_json(os.path.join(BP, "features", "inferium_ore_feature.json"),
               ore_feature("ma:inferium_ore_feature", "ma:inferium_ore", "ma:deepslate_inferium_ore"))
    write_json(os.path.join(BP, "feature_rules", "overworld_underground_inferium_ore_feature.json"),
               feature_rule("ma:overworld_underground_inferium_ore_feature", "ma:inferium_ore_feature", 7, -16, 56))

    # ---------- tier essences + farmland ----------
    inf_ess = load(os.path.join(item_dir, "ma_inferium_essence.png"))
    for tier, color in TIERS[1:]:
        write_json(os.path.join(BP, "items", f"{tier}_essence.json"), item_json(f"ma:{tier}_essence", f"ma_{tier}_essence"))
        tint_green(inf_ess, color).save(os.path.join(item_dir, f"ma_{tier}_essence.png"))
        items_tex[f"ma_{tier}_essence"] = {"textures": f"textures/items/ma_{tier}_essence"}
        lang[f"item.ma:{tier}_essence.name"] = f"{tier.capitalize()} Essence"

    for tier, color in TIERS:
        write_json(os.path.join(BP, "blocks", f"{tier}_farmland.json"), farmland_json(f"ma:{tier}_farmland", f"ma_{tier}_farmland"))
        side, top, top_moist = make_farmland_texture(f"ma_{tier}_farmland", color)
        side.save(os.path.join(blk_dir, f"ma_{tier}_farmland_side.png"))
        top.save(os.path.join(blk_dir, f"ma_{tier}_farmland_top.png"))
        top_moist.save(os.path.join(blk_dir, f"ma_{tier}_farmland_top_moist.png"))
        terrain[f"ma_{tier}_farmland_side"] = {"textures": f"textures/blocks/ma_{tier}_farmland_side"}
        terrain[f"ma_{tier}_farmland_top"] = {"textures": f"textures/blocks/ma_{tier}_farmland_top"}
        terrain[f"ma_{tier}_farmland_top_moist"] = {"textures": f"textures/blocks/ma_{tier}_farmland_top_moist"}
        lang[f"tile.ma:{tier}_farmland.name"] = f"{tier.capitalize()} Farmland"

    # ---------- tiered inferium seeds + crops ----------
    inf_seed = load(os.path.join(item_dir, "ma_inferium_seeds.png"))
    drops_by_tier = {2: (2, 3), 3: (3, 4), 4: (4, 6), 5: (5, 7)}
    for n in range(2, 6):
        tier, color = TIERS[n - 1]
        seed_id = f"ma:inferium_seeds_t{n}"
        crop_id = f"ma:inferium_crop_t{n}"
        tex = f"ma_inferium_seeds_t{n}"
        write_json(os.path.join(BP, "items", f"inferium_seeds_t{n}.json"), seed_json(seed_id, crop_id, tex))
        tint_green(inf_seed, color).save(os.path.join(item_dir, f"{tex}.png"))
        items_tex[tex] = {"textures": f"textures/items/{tex}"}
        lang[f"item.{seed_id}.name"] = f"Inferium Seeds (Tier {n})"

        write_json(os.path.join(BP, "blocks", f"inferium_crop_t{n}.json"), crop_block_json(crop_id, f"ma_crop_inferium_t{n}"))
        lo, hi = drops_by_tier[n]
        write_json(os.path.join(BP, "loot_tables", "blocks", f"inferium_crop_t{n}.json"), crop_loot(seed_id, "ma:inferium_essence", lo, hi))
        for stage in range(8):
            src = load(os.path.join(blk_dir, f"ma_crop_inferium_{stage}.png"))
            tint_green(src, color).save(os.path.join(blk_dir, f"ma_crop_inferium_t{n}_{stage}.png"))
            terrain[f"ma_crop_inferium_t{n}_{stage}"] = {"textures": f"textures/blocks/ma_crop_inferium_t{n}_{stage}"}
        c3d = os.path.join(blk_dir, "ma_crop3d_inferium.png")
        if os.path.exists(c3d):
            tint_green(load(c3d), color).save(os.path.join(blk_dir, f"ma_crop3d_inferium_t{n}.png"))
            terrain[f"ma_crop3d_inferium_t{n}"] = {"textures": f"textures/blocks/ma_crop3d_inferium_t{n}"}
        bs = os.path.join(blk_dir, "ma_bonsai_ma_inferium.png")
        if os.path.exists(bs):
            tint_green(load(bs), color).save(os.path.join(blk_dir, f"ma_bonsai_ma_inferium_t{n}.png"))
            terrain[f"ma_bonsai_ma_inferium_t{n}"] = {"textures": f"textures/blocks/ma_bonsai_ma_inferium_t{n}"}
        lang[f"tile.{crop_id}.name"] = f"Inferium Crop (Tier {n})"

    # ---------- recipes ----------
    # 4 tierN essence + 1 prosperity shard -> 4 tierN+1 essence
    for a, b in zip(TIER_NAMES, TIER_NAMES[1:]):
        write_json(
            os.path.join(BP, "recipes", f"{a}_to_{b}_essence.json"),
            shapeless_recipe(
                f"{a}_to_{b}_essence",
                ["ma:prosperity_shard"] + [f"ma:{a}_essence"] * 4,
                f"ma:{b}_essence", 4,
                unlock_item=f"ma:{a}_essence",
            ),
        )
    # 1 seeds_tN + 4 essence_tN+1 -> seeds_tN+1
    for n in range(2, 6):
        prev = "ma:inferium_seeds" if n == 2 else f"ma:inferium_seeds_t{n - 1}"
        write_json(
            os.path.join(BP, "recipes", f"inferium_seeds_t{n}.json"),
            shapeless_recipe(
                f"inferium_seeds_t{n}",
                [prev] + [TIER_ESSENCE[TIER_NAMES[n - 1]]] * 4,
                f"ma:inferium_seeds_t{n}", 1,
                unlock_item=prev,
            ),
        )

    # ---------- registration ----------
    tt_path = os.path.join(tex_dir, "terrain_texture.json")
    tt = json.load(open(tt_path))
    tt.setdefault("texture_data", {}).update(terrain)
    write_json(tt_path, tt)

    it_path = os.path.join(tex_dir, "item_texture.json")
    it = json.load(open(it_path))
    it.setdefault("texture_data", {}).update(items_tex)
    write_json(it_path, it)

    lang_path = os.path.join(RP, "texts", "en_US.lang")
    with open(lang_path, "a") as f:
        f.write("\n## Tier content (ores, essences, tiered inferium, farmland)\n")
        for k, v in lang.items():
            f.write(f"{k}={v}\n")

    print(f"ma tiers: wrote {len(terrain)} terrain, {len(items_tex)} item textures, {len(lang)} lang entries")


if __name__ == "__main__":
    main()
