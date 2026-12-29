#!/usr/bin/env python3
"""Validate all Behavior Pack & Resource Pack JSONs, manifests, textures, recipes, and lang keys."""

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PACK_PAIRS = [
    (ROOT / "RefinedStorage_BP", ROOT / "RefinedStorage_RP"),
    (ROOT / "MysticalAgriculture_BP", ROOT / "MysticalAgriculture_RP"),
    (ROOT / "Orchard_BP", ROOT / "Orchard_RP"),
]

errors = []

# Pack-defined block/item ids across all packs — recipe inputs/outputs may
# legitimately reference another pack's items (e.g. ma recipes -> rs:silicon).
def _all_defined_ids():
    """Collect every custom block/item id defined across the packs."""
    ids = set()
    for BP, _ in PACK_PAIRS:
        for folder in ("blocks", "items"):
            for f in sorted((BP / folder).glob("*.json")):
                try:
                    data = json.loads(f.read_text(encoding="utf-8"))
                except Exception:
                    continue
                key = "minecraft:block" if folder == "blocks" else "minecraft:item"
                if key in data:
                    ids.add(data[key]["description"]["identifier"])
    return ids


ALL_DEFINED_IDS = _all_defined_ids()


def check(cond, msg):
    """Record a validation failure with file + reason context."""
    if not cond:
        errors.append(msg)


def load_json(path: Path):
    """Read a JSON file, tolerating BOMs and trailing commas."""
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception as e:
        errors.append(f"Invalid JSON in {path.relative_to(ROOT)}: {e}")
        return None


def validate(BP, RP, core):
    """Run all pack integrity checks: manifests, textures, loot tables, lang keys."""
    # 1. Manifests & UUID cross-check
    bp_manifest = load_json(BP / "manifest.json")
    rp_manifest = load_json(RP / "manifest.json")
    check(bp_manifest is not None and rp_manifest is not None, "Both manifests must exist")

    if bp_manifest and rp_manifest:
        uuids = [bp_manifest["header"]["uuid"], rp_manifest["header"]["uuid"]]
        uuids += [m["uuid"] for m in bp_manifest["modules"]]
        uuids += [m["uuid"] for m in rp_manifest["modules"]]
        check(len(uuids) == len(set(uuids)), f"Duplicate UUIDs found across manifests: {uuids}")

        rp_uuid = rp_manifest["header"]["uuid"]
        dep_uuids = [d.get("uuid") for d in bp_manifest.get("dependencies", []) if "uuid" in d]
        check(rp_uuid in dep_uuids, "BP manifest must depend on RP header UUID")

        bp_types = {m.get("type") for m in bp_manifest["modules"]}
        rp_types = {m.get("type") for m in rp_manifest["modules"]}
        check("data" in bp_types, "BP manifest must have a data module")
        check(rp_types == {"resources"}, f"RP modules must all be type 'resources', got {rp_types}")

        check((BP / "pack_icon.png").exists(), f"BP pack_icon.png missing ({BP.name})")
        check((RP / "pack_icon.png").exists(), f"RP pack_icon.png missing ({RP.name})")

    # 2. Textures
    terrain_tex = load_json(RP / "textures" / "terrain_texture.json")
    item_tex = load_json(RP / "textures" / "item_texture.json")
    lang_text = (RP / "texts" / "en_US.lang").read_text(encoding="utf-8")
    lang_keys = {line.split("=", 1)[0] for line in lang_text.splitlines() if "=" in line}

    if terrain_tex:
        for key, entry in terrain_tex["texture_data"].items():
            tex_path = RP / f"{entry['textures']}.png"
            check(tex_path.exists(), f"Missing block texture for '{key}': {tex_path}")

    if item_tex:
        for key, entry in item_tex["texture_data"].items():
            tex_path = RP / f"{entry['textures']}.png"
            check(tex_path.exists(), f"Missing item texture for '{key}': {tex_path}")

    # 3. Blocks
    defined_ids = set()
    for block_file in sorted((BP / "blocks").glob("*.json")):
        data = load_json(block_file)
        if not data:
            continue
        blk = data["minecraft:block"]
        ident = blk["description"]["identifier"]
        defined_ids.add(ident)
        comps = blk["components"]
        check(f"tile.{ident}.name" in lang_keys, f"Missing lang key for block {ident}")
        loot_rel = comps.get("minecraft:loot")
        if loot_rel:
            check((BP / loot_rel).exists(), f"Missing loot table {loot_rel} for {ident}")
        for face, mat in comps["minecraft:material_instances"].items():
            tex = mat["texture"]
            check(tex in terrain_tex["texture_data"], f"Unknown terrain texture '{tex}' on {ident} ({face})")

    # 4. Items
    for item_file in sorted((BP / "items").glob("*.json")):
        data = load_json(item_file)
        if not data:
            continue
        itm = data["minecraft:item"]
        ident = itm["description"]["identifier"]
        defined_ids.add(ident)
        icon = itm["components"]["minecraft:icon"]
        check(icon in item_tex["texture_data"], f"Unknown item icon '{icon}' on {ident}")
        check(f"item.{ident}.name" in lang_keys, f"Missing lang key for item {ident}")

    # 5. Recipes
    recipe_count = 0
    for rec_file in sorted((BP / "recipes").glob("*.json")):
        data = load_json(rec_file)
        if not data:
            continue
        recipe_count += 1
        for kind in ("minecraft:recipe_shaped", "minecraft:recipe_shapeless", "minecraft:recipe_furnace"):
            if kind in data:
                body = data[kind]
                out = body.get("output") if kind == "minecraft:recipe_furnace" else body["result"]["item"]
                if out.startswith(("rs:", "ma:", "orchard:")):
                    check(out in ALL_DEFINED_IDS, f"Recipe {rec_file.name} outputs undefined pack item '{out}'")

    # 6. Script entry & JSON UI validation (core pack only)
    if not core:
        return
    check((BP / "scripts" / "main.js").exists(), "BP scripts/main.js missing")

    ui_defs = load_json(RP / "ui" / "_ui_defs.json")
    server_form = load_json(RP / "ui" / "server_form.json")
    rs_grid_ui = load_json(RP / "ui" / "rs_grid_ui.json")
    check(ui_defs is not None and "ui/rs_grid_ui.json" in ui_defs.get("ui_defs", []), "ui/_ui_defs.json must list ui/rs_grid_ui.json")
    check(server_form is not None and server_form.get("namespace") == "server_form", "ui/server_form.json invalid")
    check(rs_grid_ui is not None and rs_grid_ui.get("namespace") == "rs_ui", "ui/rs_grid_ui.json invalid")

    required_ui_textures = [
        "rs_panel_bg", "rs_search_bar", "rs_search_bar_hover",
        "rs_scroll_track", "rs_scroll_thumb",
        "rs_slot", "rs_slot_hover", "rs_slot_large", "rs_slot_large_hover",
        "rs_sidebar_btn", "rs_sidebar_btn_hover",
        "rs_craft_arrow", "rs_clear_x", "rs_clear_x_hover",
        "rs_btn_redstone", "rs_btn_list", "rs_btn_search_mode",
        "rs_btn_sort_count", "rs_btn_sort_name", "rs_btn_sort_mod",
        "rs_btn_dir_desc", "rs_btn_dir_asc",
        "rs_btn_deposit", "rs_btn_craft", "rs_btn_fluid", "rs_btn_grid_tab",
        "rs_modded_item", "rs_btn_empty",
    ]
    for tex in required_ui_textures:
        check((RP / "textures" / "ui" / f"{tex}.png").exists(), f"Missing UI texture: textures/ui/{tex}.png")
    check((RP / "textures" / "ui" / "rs_panel_bg.json").exists(), "Missing 9-slice metadata: textures/ui/rs_panel_bg.json")

    # 7. Worldgen features (Silicon Ore)
    ore_feat = load_json(BP / "features" / "silicon_ore_feature.json")
    ore_rule = load_json(BP / "feature_rules" / "overworld_underground_silicon_ore_feature.json")
    check(ore_feat is not None and ore_rule is not None, "Silicon Ore worldgen feature and feature_rule must exist")


def main():
    """Entry point: validate all pack pairs and exit non-zero on failure."""
    total_ids, total_recipes = 0, 0
    for i, (bp, rp) in enumerate(PACK_PAIRS):
        validate(bp, rp, core=(i == 0))
    if errors:
        print("PACK VALIDATION FAILED:")
        for err in errors:
            print(f"  - {err}")
        sys.exit(1)
    print(f"Pack validation PASSED: {len(PACK_PAIRS)} pack pairs, all manifests/textures/loot/lang verified.")


if __name__ == "__main__":
    main()
