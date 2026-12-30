#!/usr/bin/env python3
"""Wire rs:dyed/rs:color states into per-color material_instances permutations.

For every BP block carrying the rs:dyed + rs:color states, add one permutation
per dye color that swaps any texture reference having a `_<color>` variant in
terrain_texture.json (e.g. rs_cable_geo -> rs_cable_geo_red). Undyed blocks keep
the base component, so no default-fallback permutation is needed.
"""
import json, glob, os

BP = "RefinedStorage_BP/blocks"
TERRAIN = "RefinedStorage_RP/textures/terrain_texture.json"
COLORS = ["white","orange","magenta","light_blue","yellow","lime","pink","gray",
          "light_gray","cyan","purple","blue","brown","green","red","black"]

tex_keys = set(json.load(open(TERRAIN))["texture_data"].keys())

changed = []
for path in sorted(glob.glob(f"{BP}/*.json")):
    doc = json.load(open(path))
    blk = doc["minecraft:block"]
    desc = blk["description"]
    states = desc.get("states", {})
    if "rs:dyed" not in states or "rs:color" not in states:
        continue
    mats = blk.get("components", {}).get("minecraft:material_instances")
    if not mats:
        continue

    perms = desc.setdefault("permutations", [])
    # Drop previously generated color perms so the tool is idempotent.
    perms[:] = [p for p in perms if "rs:color" not in p.get("condition", "")]
    added = 0
    for color in COLORS:
        col_mats = {}
        for face, inst in mats.items():
            inst = dict(inst)
            t = inst.get("texture")
            if t and f"{t}_{color}" in tex_keys:
                inst["texture"] = f"{t}_{color}"
            col_mats[face] = inst
        if col_mats == mats:
            continue  # no colorable texture on this block
        perms.append({
            "condition": f"q.block_state('rs:dyed') && q.block_state('rs:color') == '{color}'",
            "components": {"minecraft:material_instances": col_mats},
        })
        added += 1
    if added:
        json.dump(doc, open(path, "w"), indent=2)
        changed.append((os.path.basename(path), added))

print(f"{len(changed)} blocks got color permutations")
for name, n in changed: print(f"  {name}: +{n}")
