#!/usr/bin/env python3
"""Generate rs_device_uis.json — chest screens for every RS device block,
mirroring tatuto's RS2 panel textures/geometry with our proven primitives
(rs.slot collection items, dmg_img durability states, hover labels).

Screens emitted (title routed in chest_screen.json):
  dev_gf_screen    generic_filter        210x137 (9 slots + 4 upgrades + sides)
  dev_gfs_screen   generic_filter_small  176x137 (9 slots + sides)
  dev_controller_screen  controller      176x189 (power bar + info + side)
  dev_storage_screen     storage         176x223 (9 slots + bar + sides)
  dev_security_screen    security_manager 197x154 (18 cards + card slot + side)
  dev_interface_screen   interface        210x182 (9 export + 9 buffer + upg)
  dev_disk_interface_screen disk_interface 210x211 (9 filter + 3in/3out + upg)
  dev_detector_screen    amount_with_inventory 176x188 (+- btns + item slot)
  dev_monitor_screen     storage_monitor  176x137 (tracked item + sides)
  dev_wireless_screen    wireless_transmitter 211x137 (upg + distance)
  dev_nettrans_screen    network_transmitter 176x137 (card slot + status)

Slot indices are OUR scheme — engine layout constants in
liveContainerEngine.js must agree.
"""

import json
import os

OUT = os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
    "RefinedStorage_RP", "ui", "rs_device_uis.json",
)
G = "textures/refinedstorage/gui/"

STRIP = "(#raw - '§o' - '§f' - '§e' - '§d' - '§b' - '§6' - '§c' - '§7' - '§8' - '§a' - '§9' - '§r')"


def collection_binding(name, override):
    return {
        "binding_type": "collection",
        "binding_collection_name": "container_items",
        "binding_name": name,
        "binding_name_override": override,
        "binding_condition": "always",
    }


def img(tex, w, h, x=0, y=0, layer=1, tiled=False, keep_ratio=True):
    d = {"type": "image", "texture": tex, "size": [w, h],
         "anchor_from": "top_left", "anchor_to": "top_left",
         "offset": [x, y], "layer": layer}
    if tiled:
        d["tiled"] = tiled
    if not keep_ratio:
        d["keep_ratio"] = False
    return d


def dmg_img(idx, tex, w, h, cur_values, x=0, y=0, layer=1, tiled=False):
    """Image shown when bound item's #item_durability_current_amount is in
    cur_values."""
    cond = " or ".join(f"(#cur = {v})" for v in cur_values)
    return {
        "type": "image", "texture": tex, "size": [w, h],
        "anchor_from": "top_left", "anchor_to": "top_left",
        "offset": [x, y], "layer": layer, "keep_ratio": False,
        "bindings": [
            collection_binding("#item_durability_current_amount", "#cur"),
            {"binding_type": "view", "source_property_name": f"({cond})",
             "target_property_name": "#visible"},
        ],
    }


def hover_label(idx, x, y, w, h, scale=0.7, color=(0.9, 0.9, 0.9), shadow=False, layer=8):
    """Label showing the bound item's nameTag (#hover_text, codes stripped)."""
    lbl = {
        "type": "label",
        "size": [w, h],
        "text": "#text",
        "shadow": shadow,
        "color": list(color),
        "localize": False,
        "font_scale_factor": scale,
        "layer": layer,
        "bindings": [
            collection_binding("#hover_text", "#raw"),
            {"binding_type": "view", "source_property_name": STRIP,
             "target_property_name": "#text"},
        ],
    }
    return {f"lbl{idx}_{x}_{y}": {
        "type": "stack_panel", "size": [w, h], "offset": [x, y],
        "anchor_from": "top_left", "anchor_to": "top_left",
        "collection_name": "container_items", "layer": layer,
        "controls": [{"cell": {"type": "panel", "size": [w, h],
                               "collection_index": idx, "controls": [{"t": lbl}]}}]}}


def slot(idx, x, y, layer=5):
    """Interactive item slot (rs.slot = stack_panel + rs.item18)."""
    return {f"slot{idx}_{x}_{y}": {
        "type": "stack_panel", "size": [18, 18], "offset": [x, y],
        "anchor_from": "top_left", "anchor_to": "top_left",
        "collection_name": "container_items", "layer": layer,
        "controls": [{"cell@rs.slot": {"$index": idx}}]}}


def icon_cell(idx, x, y, layer=4):
    """Non-interactive 16px item render."""
    return {f"icon{idx}_{x}_{y}": {
        "type": "stack_panel", "size": [18, 18], "offset": [x, y],
        "anchor_from": "top_left", "anchor_to": "top_left",
        "collection_name": "container_items", "layer": layer,
        "controls": [{"cell@rs.icon16": {"$index": idx}}]}}


def side_btn(idx, y):
    """Left-edge side button: drawn side_button tile + 18px slot."""
    return {f"side{idx}": {
        "type": "panel", "size": [18, 18], "offset": [-20, y],
        "anchor_from": "top_left", "anchor_to": "top_left", "layer": 6,
        "controls": [
            {"bg": img(G + "side_button", 18, 18)},
            {"cell@rs.slot": {"$index": idx}},
        ]}}


def right_btn(idx, x, y):
    """Right-edge side button (monitor screens)."""
    return {f"side{idx}": {
        "type": "panel", "size": [18, 18], "offset": [x, y],
        "anchor_from": "top_left", "anchor_to": "top_left", "layer": 6,
        "controls": [
            {"bg": img(G + "side_button", 18, 18)},
            {"cell@rs.slot": {"$index": idx}},
        ]}}


def btn_tile(idx, x, y, w, h, label=None, scale=0.8):
    """small_button whose enabled art comes from item damage (cur 2 on / 1 off)."""
    controls = [
        {"bg_on": dmg_img(idx, G + "small_button", w, h, [2])},
        {"bg_off": dmg_img(idx, G + "small_button_disabled", w, h, [1])},
    ]
    if label:
        controls.append({"txt": {
            "type": "label", "size": [w, h], "text": label,
            "anchor_from": "center", "anchor_to": "center",
            "shadow": True, "color": [1, 1, 1],
            "font_scale_factor": scale, "layer": 3}})
    controls.append({"i@rs.item18": {"collection_index": idx, "size": [w, h]}})
    return {f"btn{idx}": {
        "type": "stack_panel", "size": [w, h], "offset": [x, y],
        "anchor_from": "top_left", "anchor_to": "top_left",
        "collection_name": "container_items", "layer": 6,
        "controls": [{"cell": {"type": "panel", "size": [w, h],
                               "collection_index": idx, "controls": controls}}]}}


def clipped_bar(idx, x, y, w=16, h=70, layer=6):
    """progress_bar image clipped by #item_durability_current_amount (fill up)."""
    return {f"bar{idx}": {
        "type": "stack_panel", "size": [w, h], "offset": [x, y],
        "anchor_from": "top_left", "anchor_to": "top_left",
        "collection_name": "container_items", "layer": layer,
        "controls": [{"cell": {
            "type": "panel", "size": [w, h], "collection_index": idx,
            "controls": [{"img": {
                "type": "image", "texture": G + "progress_bar",
                "size": [w, h], "clip_direction": "down",
                "clip_pixelperfect": True, "layer": layer,
                "bindings": [
                    collection_binding("#item_durability_current_amount", "#cur"),
                    {"binding_type": "view",
                     "source_property_name": "((70 - #cur) / 70)",
                     "target_property_name": "#clip_ratio"}]}}]}}]}}


def title_label(x=8, y=6):
    return {"title": {
        "type": "label", "offset": [x, y], "text": "#container_title",
        "color": [0.85, 0.85, 0.85], "layer": 3, "localize": False,
        "bindings": [{"binding_name": "#container_title"}]}}


def inv_block(label_y, inv_y, hotbar_y):
    return [
        {"inv_label@rs.inv_label": {"offset": [8, label_y]}},
        {"inv_grid@rs.inv_grid": {"offset": [7, inv_y]}},
        {"hotbar_grid@rs.hotbar_grid": {"offset": [7, hotbar_y]}},
    ]


def screen(name, w, h, tex, controls):
    return (f"{name}@rs.screen_base", {
        "$content_ref": f"rs.{name.replace('dev_', 'dev_')}c",
        "$panel_size": [w, h],
        "$bg_texture": G + tex,
    }), (f"{name.replace('dev_', 'dev_')}c", {
        "type": "panel", "size": ["100%", "100%"], "controls": controls})


# ----------------------------------------------------------------------
# Builders
# ----------------------------------------------------------------------

def gf_controls(sides=4, upgrades=True):
    """generic_filter row-of-9 + optional upgrade column + side buttons."""
    c = [title_label()]
    for i in range(9):
        c.append(slot(i, 7 + 18 * i, 19))
    if upgrades:
        for i in range(4):
            c.append(slot(9 + i, 186, 5 + 18 * i))
    for i in range(sides):
        c.append(side_btn(13 + i, 6 + 20 * i))
    c += inv_block(42, 54, 112)
    return c


def controller_controls():
    """Power bar (durability item in slot 1), hover info (slot 2), side 0."""
    return [
        title_label(8, 7),
        clipped_bar(1, 80, 20),
        hover_label(2, 30, 44, 116, 40, scale=0.7, layer=8),
        icon_cell(2, 9, 24, layer=4),
        side_btn(0, 6),
    ] + inv_block(94, 106, 164)


def storage_controls():
    """storage 176x223: 9 filter slots, bar (slot 20), 6 side slots."""
    c = [title_label()]
    for i in range(9):
        c.append(slot(i, 7 + 18 * i, 19))
    c.append(clipped_bar(20, 80, 54))
    c.append(hover_label(21, 8, 40, 160, 10, scale=0.7))
    for i, s in enumerate([13, 14, 15, 16, 17, 19]):
        c.append(side_btn(s, 6 + 20 * i))
    c += inv_block(129, 140, 198)
    return c


def security_controls():
    """197x154: 18 card slots (2 rows), card-craft slot 18, side 19."""
    c = [title_label()]
    for i in range(9):
        c.append(slot(i, 7 + 18 * i, 19))
        c.append(slot(9 + i, 7 + 18 * i, 37))
    c.append(slot(18, 173, 19))
    c.append(side_btn(19, 6))
    c += inv_block(59, 71, 129)
    return c


def interface_controls():
    """210x182: 9 export slots row1 + 9 buffer slots row2 + upgrade 20."""
    c = [title_label()]
    for i in range(9):
        c.append(slot(i, 7 + 18 * i, 19))
        c.append(icon_cell(9 + i, 7 + 18 * i, 65))
    c.append(slot(20, 186, 5))
    c.append(side_btn(18, 6))
    c.append(side_btn(19, 26))
    c += inv_block(88, 99, 157)
    return c


def disk_interface_controls():
    """210x211: 9 filters + 3 in + 3 out disks + 4 upgrades + 4 sides."""
    c = [title_label()]
    for i in range(9):
        c.append(slot(6 + i, 7 + 18 * i, 19))
    for i in range(3):
        c.append(slot(i, 43, 56 + 18 * i))
        c.append(slot(3 + i, 115, 56 + 18 * i))
    c.append({"in_label": {"type": "label", "offset": [43, 45], "text": "Disks in",
                           "color": [0.7, 0.7, 0.7], "layer": 3, "localize": False,
                           "font_scale_factor": 0.7}})
    c.append({"out_label": {"type": "label", "offset": [115, 45], "text": "Disks out",
                            "color": [0.7, 0.7, 0.7], "layer": 3, "localize": False,
                            "font_scale_factor": 0.7}})
    for i in range(4):
        c.append(slot(15 + i, 186, 5 + 18 * i))
    for i in range(4):
        c.append(side_btn(19 + i, 6 + 20 * i))
    c += inv_block(117, 128, 186)
    return c


def detector_controls():
    """176x188: +-1/10/64 buttons, amount label, item slot, 2 sides."""
    c = [title_label()]
    for i, (idx, lbl, x) in enumerate([(23, "+1", 40), (24, "+10", 73), (25, "+64", 106)]):
        c.append(btn_tile(idx, x, 20, 30, 20, label=lbl))
    for i, (idx, lbl, x) in enumerate([(26, "-1", 40), (27, "-10", 73), (28, "-64", 106)]):
        c.append(btn_tile(idx, x, 70, 30, 20, label=lbl))
    c.append(hover_label(30, 44, 50, 66, 9, scale=0.8, color=(0.95, 0.95, 0.95)))
    c.append(slot(22, 115, 46))
    c.append(side_btn(15, 6))
    c.append(side_btn(33, 26))
    c += inv_block(94, 105, 163)
    return c


def monitor_controls():
    """storage_monitor 176x137: tracked item slot + 2 sides."""
    c = [title_label()]
    c.append(slot(0, 79, 19))
    c.append(hover_label(14, 8, 30, 70, 40, scale=0.7, layer=8))
    c.append(side_btn(13, 6))
    c.append(side_btn(15, 26))
    c += inv_block(43, 54, 112)
    return c


def wireless_controls():
    """wireless_transmitter 211x137: 4 upgrades + distance label + side."""
    c = [title_label()]
    c.append({"icon": img(G + "transmitting", 16, 16, x=7, y=22, layer=3)})
    for i in range(4):
        c.append(slot(9 + i, 186, 5 + 18 * i))
    c.append(hover_label(20, 31, 25, 100, 40, scale=0.7, layer=8))
    c.append(side_btn(13, 6))
    c += inv_block(43, 54, 112)
    return c


def nettrans_controls():
    """network_transmitter 176x137: card slot + status label + side."""
    c = [title_label()]
    c.append(slot(9, 7, 19))
    c.append({"icon": img(G + "transmitting", 16, 16, x=29, y=22, layer=3)})
    c.append(hover_label(20, 53, 25, 110, 40, scale=0.7, layer=8))
    c.append(side_btn(13, 6))
    c += inv_block(42, 54, 112)
    return c


def main():
    ui = {"namespace": "rs"}
    screens = [
        ("dev_gf_screen", 210, 137, "generic_filter", gf_controls(sides=5, upgrades=True)),
        ("dev_gfs_screen", 176, 137, "generic_filter_small", gf_controls(sides=6, upgrades=False)),
        ("dev_controller_screen", 176, 189, "controller", controller_controls()),
        ("dev_storage_screen", 176, 223, "storage", storage_controls()),
        ("dev_security_screen", 197, 154, "security_manager", security_controls()),
        ("dev_interface_screen", 210, 182, "interface", interface_controls()),
        ("dev_disk_interface_screen", 210, 211, "disk_interface", disk_interface_controls()),
        ("dev_detector_screen", 176, 188, "amount_with_inventory", detector_controls()),
        ("dev_monitor_screen", 176, 137, "storage_monitor", monitor_controls()),
        ("dev_wireless_screen", 211, 137, "wireless_transmitter", wireless_controls()),
        ("dev_nettrans_screen", 176, 137, "network_transmitter", nettrans_controls()),
    ]
    for name, w, h, tex, controls in screens:
        s, c = screen(name, w, h, tex, controls)
        ui[s[0]] = s[1]
        ui[c[0]] = c[1]
    with open(OUT, "w") as f:
        f.write("// AUTO-GENERATED by tools/gen_device_uis.py — do not edit.\n")
        json.dump(ui, f, indent=2)
    print("wrote", OUT)


if __name__ == "__main__":
    main()
