#!/usr/bin/env python3
"""Add the rs:active powered/working state to automation devices.

For each automation block: adds `rs:active: [false,true]` to states and one
permutation keyed on it. The perm lights the block (light_emission 6) and
swaps every non-color texture reference to a generated `<tex>_active` variant
(brighter + cool blue lift). Appended AFTER the color permutations so a dyed
device keeps its dye look (first matching permutation wins).
"""
import json, os
from PIL import Image

BP = "RefinedStorage_BP/blocks"
TERRAIN_PATH = "RefinedStorage_RP/textures/terrain_texture.json"
TEXDIR = "RefinedStorage_RP/textures/blocks"
COLORS = {"white","orange","magenta","light_blue","yellow","lime","pink","gray",
          "light_gray","cyan","purple","blue","brown","green","red","black"}

# Automation devices (mirrors AUTOMATION_DEVICE_TYPES in deviceRegistry.js)
ACTIVE = """importer exporter external_storage fluid_importer fluid_exporter interface
crafter block_placer fluid_placer fluid_absorber block_breaker detector relay
wireless_transmitter storage_monitor disk_interface autocrafting_monitor
autocrafter_manager security_manager network_transmitter network_receiver
furnace smithing_table anvil enchanting_table solar_panel solar_panel_2
solar_panel_3 lunar_panel lunar_panel_2 lunar_panel_3 windmill windmill_2
windmill_3 absorber xp_drain xp_shower fan conveyor stock_board elevator
mob_grinder quarry vending_machine recycler farmer tree_planter rancher""".split()

terrain = json.load(open(TERRAIN_PATH))
tex_keys = terrain["texture_data"]

def is_colored(key):
    tail = key.rsplit("_", 1)[-1]
    return tail in COLORS or key.endswith("_anim")

def make_active(key):
    """Generate <key>_active texture + terrain entry; returns the key."""
    ak = f"{key}_active"
    if ak in tex_keys:
        return ak
    src_rel = tex_keys[key]["textures"]
    src = os.path.join("RefinedStorage_RP", src_rel + ".png")
    if not os.path.exists(src):
        return key  # texture file missing — keep base
    im = Image.open(src).convert("RGBA")
    px = []
    for r, g, b, a in im.get_flattened_data() if hasattr(im,'get_flattened_data') else im.getdata():
        if a == 0:
            px.append((r, g, b, a)); continue
        r = min(255, int(r * 1.2 + 120 * 0.15))
        g = min(255, int(g * 1.2 + 190 * 0.15))
        b = min(255, int(b * 1.2 + 255 * 0.15))
        px.append((r, g, b, a))
    out = Image.new("RGBA", im.size); out.putdata(px)
    dst_rel = src_rel.rsplit(".png",1)[0] + "_active"
    out.save(os.path.join("RefinedStorage_RP", dst_rel + ".png"))
    tex_keys[ak] = {"textures": dst_rel}
    return ak

changed = []
for name in ACTIVE:
    path = f"{BP}/{name}.json"
    if not os.path.exists(path):
        print(f"  !! missing {path}"); continue
    doc = json.load(open(path))
    blk = doc["minecraft:block"]; desc = blk["description"]
    states = desc.setdefault("states", {})
    if "rs:active" in states:
        continue
    states["rs:active"] = [False, True]
    mats = blk.get("components", {}).get("minecraft:material_instances")
    perms = desc.setdefault("permutations", [])
    perms[:] = [p for p in perms if "rs:active" not in p.get("condition", "")]
    comp = {"minecraft:light_emission": {"emission": 6}}
    if mats:
        am = {}
        for face, inst in mats.items():
            inst = dict(inst)
            t = inst.get("texture")
            if t and t in tex_keys and not is_colored(t):
                inst["texture"] = make_active(t)
            am[face] = inst
        comp["minecraft:material_instances"] = am
    perms.append({"condition": "q.block_state('rs:active')", "components": comp})
    json.dump(doc, open(path, "w"), indent=2)
    changed.append(name)

json.dump(terrain, open(TERRAIN_PATH, "w"), indent=2)
print(f"{len(changed)} blocks got rs:active")
