#!/usr/bin/env python3
"""Generate rs_manager_monitor.json — Autocrafter Manager + Autocrafting
Monitor chest screens, mirroring tatuto's RS2 layouts (autocrafter_manager_6,
autocrafting_monitor) with his slot-index scheme:

  manager: pattern slots 0-179 (6 rows x 9), rowStates 180-199, names 200-219,
           side buttons 220-224, search 225, query 226, inactive 227,
           searchClear 228.
  monitor: taskIcons 0-6, taskPress 7-13, taskNames 14-20, taskPercents 21-27,
           taskAmounts 28-34, cellIcons 35-52, cellLines 53-124,
           cellStates 125-142, cancel 143, cancelAll 144, redstone 145,
           prev 146, next 147, tasksUp 148, tasksDown 149, thumb 150.

Output: RefinedStorage_RP/ui/rs_manager_monitor.json
"""

import json
import os

OUT = os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
    "RefinedStorage_RP", "ui", "rs_manager_monitor.json",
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


def aux_vis(cell_children, extra_bindings=None):
    """Panel visible when the bound item exists (aux != -1)."""
    return {
        "type": "panel",
        "size": ["100%", "100%"],
        "bindings": [
            collection_binding("#item_id_aux", "#aux"),
            {"binding_type": "view",
             "source_property_name": "(not (#aux = -1))",
             "target_property_name": "#visible"},
        ] + (extra_bindings or []),
        "controls": cell_children,
    }


def stack_cell(idx, children, w=None, h=None, layer=None):
    """stack_panel carrying the collection context -> cell panel bound to idx."""
    cell = {
        "type": "panel",
        "size": ["100%", "100%"],
        "collection_index": idx,
        "controls": children,
    }
    sp = {"type": "stack_panel", "collection_name": "container_items",
          "controls": [cell]}
    if w and h:
        sp["size"] = [w, h]
        cell["size"] = [w, h]
    if layer:
        sp["layer"] = layer
    return sp


def hover_label(idx, x, y, w, h, scale=0.7, color=(1, 1, 1), shadow=True, layer=8):
    """Label showing the bound item's #hover_text (formatting stripped)."""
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


def dmg_img(idx, tex, w, h, cur_values, x=0, y=0, layer=1, tiled=False):
    """Image visible when bound item's #item_durability_current_amount is in
    cur_values."""
    cond = " or ".join(f"(#cur = {v})" for v in cur_values)
    img = {
        "type": "image", "texture": tex, "size": [w, h],
        "anchor_from": "top_left", "anchor_to": "top_left",
        "offset": [x, y], "layer": layer, "keep_ratio": False,
        "bindings": [
            collection_binding("#item_durability_current_amount", "#cur"),
            {"binding_type": "view", "source_property_name": f"({cond})",
             "target_property_name": "#visible"},
        ],
    }
    if tiled:
        img["tiled"] = True
    return img


def img(tex, w, h, x=0, y=0, layer=1, tiled=False, keep_ratio=True):
    d = {"type": "image", "texture": tex, "size": [w, h],
         "anchor_from": "top_left", "anchor_to": "top_left",
         "offset": [x, y], "layer": layer}
    if tiled:
        d["tiled"] = tiled
    if not keep_ratio:
        d["keep_ratio"] = False
    return d


def icon_cell(idx, x, y, layer=4):
    """Non-interactive item render (display only — cannot be taken)."""
    return {f"icon{idx}_{x}_{y}": {
        "type": "stack_panel", "size": [18, 18], "offset": [x, y],
        "anchor_from": "top_left", "anchor_to": "top_left",
        "collection_name": "container_items", "layer": layer,
        "controls": [{"cell@rs.icon16": {"$index": idx}}]}}


def item_cell(idx, x, y, w=18, h=18, layer=5, hide_by_total=None):
    """An interactive item slot (rs.item18) inside a collection cell."""
    cell_children = []
    if hide_by_total:
        return {f"item{idx}_{x}_{y}": {
            "type": "stack_panel", "size": [w, h], "offset": [x, y],
            "anchor_from": "top_left", "anchor_to": "top_left",
            "collection_name": "container_items", "layer": layer,
            "controls": [{
                "cell": {
                    "type": "panel", "size": [w, h], "collection_index": idx,
                    "bindings": [
                        collection_binding("#item_durability_total_amount", "#hide"),
                        {"binding_type": "view",
                         "source_property_name": f"(not (#hide = {hide_by_total}))",
                         "target_property_name": "#visible"},
                    ],
                    "controls": [{"i@rs.item18": {"collection_index": idx}}],
                }}]}}
    return {f"item{idx}_{x}_{y}": {
        "type": "stack_panel", "size": [w, h], "offset": [x, y],
        "anchor_from": "top_left", "anchor_to": "top_left",
        "collection_name": "container_items", "layer": layer,
        "controls": [{"cell": {"type": "panel", "size": [w, h],
                               "collection_index": idx,
                               "controls": [{"i@rs.item18": {"collection_index": idx}}]}}]}}


def side_btn(idx, x, y):
    return {f"side{idx}": {
        "type": "panel", "size": [18, 18], "offset": [x, y],
        "anchor_from": "top_left", "anchor_to": "top_left", "layer": 6,
        "controls": [
            {"bg": img(G + "side_button", 18, 18)},
            {"cell@rs.slot": {"$index": idx}},
        ]}}


def btn_tile(idx, x, y, w, h, label=None, scale=0.8):
    """70x20-style small_button whose enabled state comes from damage
    (cur==2 enabled, cur==1 disabled)."""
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


# ----------------------------------------------------------------------
# MANAGER — autocrafter_manager_6 (193x226), 6 visible rows, paged.
# ----------------------------------------------------------------------
def manager_defs():
    controls = []
    controls.append({"title_clip": {
        "type": "panel", "size": [70, 9], "offset": [8, 6],
        "clips_children": True, "layer": 3,
        "controls": [{"text": {
            "type": "label", "offset": [0, 1], "text": "#container_title",
            "color": [0.9, 0.9, 0.9], "font_scale_factor": 0.7,
            "bindings": [{"binding_type": "global",
                          "binding_name": "#container_title"}]}}]}})

    # offline overlay (index 227 carries a marker only when no network)
    controls.append({"inactive": {
        "type": "stack_panel", "size": [16, 16], "offset": [7, 19],
        "anchor_from": "top_left", "anchor_to": "top_left",
        "collection_name": "container_items", "layer": 8,
        "controls": [{"cell": {
            "type": "panel", "size": [16, 16], "collection_index": 227,
            "bindings": [
                collection_binding("#item_id_aux", "#aux"),
                {"binding_type": "view",
                 "source_property_name": "(not (#aux = -1))",
                 "target_property_name": "#visible"}],
            "controls": [{"img": img(G + "inactive", 16, 16, layer=8)}]}}]}})

    # search row: icon (225), drawn field, query text (226), clear (228)
    controls.append(item_cell(225, 79, 5, 12, 12, layer=6))
    controls.append({"search_img": img(G + "search", 12, 12, x=79, y=5, layer=3)})
    controls.append({"search_field": img(G + "search_field", 68, 14, x=93, y=5, layer=2, keep_ratio=False)})
    controls.append(hover_label(226, 95, 7, 64, 9, scale=0.7, color=(0.9, 0.9, 0.9), shadow=False))
    controls.append(item_cell(228, 161, 7, 7, 7, layer=6))
    controls.append({"clear_img": img(G + "search_clear", 7, 7, x=161, y=7, layer=3)})

    # 6 list rows at (7,19+18r): header tile / name label / 9 pattern cells.
    # The stack_panel wrapper supplies the collection context that the line
    # panels' collection_index requires.
    line_controls = []
    for r in range(6):
        line_controls.append({f"line{r}": {
            "type": "panel", "size": [162, 18],
            "collection_index": 180 + r, "layer": 1,
            "bindings": [
                collection_binding("#item_id_aux", "#aux"),
                {"binding_type": "view",
                 "source_property_name": "(not (#aux = -1))",
                 "target_property_name": "#visible"}],
            "controls": [
                stack_cell(180 + r, [
                    dmg_img(180 + r, G + "manager_name", 162, 18, [1]),
                ], w=162, h=18, layer=1),
                hover_label(200 + r, 4, 6, 154, 9, scale=0.7,
                            color=(0.92, 0.92, 0.92), shadow=False)[f"lbl{200 + r}_4_6"],
            ] + [
                list(item_cell(r * 9 + c, 18 * c, 0, 18, 18, layer=2,
                               hide_by_total=977).values())[0] for c in range(9)
            ] + [
                {f"slotbg{r}_{c}": img(G + "slot", 18, 18, x=18 * c, y=0, layer=0)}
                for c in range(9)
            ]}})
    controls.append({"lines": {
        "type": "stack_panel", "orientation": "vertical",
        "size": [162, 108], "offset": [7, 19],
        "anchor_from": "top_left", "anchor_to": "top_left",
        "collection_name": "container_items", "layer": 1,
        "controls": line_controls}})

    # side buttons: redstone 220, viewType 221, searchMode 222, prev 223, next 224
    for i, idx in enumerate(range(220, 225)):
        controls.append(side_btn(idx, -20, 6 + 20 * i))

    controls.append({"inv_label@rs.inv_label": {"offset": [8, 131]}})
    controls.append({"inv_grid@rs.inv_grid": {"offset": [7, 143]}})
    controls.append({"hotbar_grid@rs.hotbar_grid": {"offset": [7, 201]}})
    controls.append({"take_progress@common.inventory_take_progress_icon_button": {}})
    return controls


# ----------------------------------------------------------------------
# MONITOR — autocrafting_monitor (341x231). No player inventory.
# ----------------------------------------------------------------------
def monitor_defs():
    controls = []
    controls.append({"title@rs.title_label": {"offset": [95, 6]}})

    # 7 task rows at (8,8+24i)
    for i in range(7):
        y = 8 + 24 * i
        controls.append({f"task{i}": {
            "type": "stack_panel", "size": [64, 24], "offset": [8, y],
            "anchor_from": "top_left", "anchor_to": "top_left",
            "collection_name": "container_items", "layer": 2,
            "controls": [{"cell": {
                "type": "panel", "size": [64, 24], "collection_index": 21 + i,
                "bindings": [
                    collection_binding("#item_id_aux", "#aux"),
                    {"binding_type": "view",
                     "source_property_name": "(not (#aux = -1))",
                     "target_property_name": "#visible"}],
                "controls": [
                    dmg_img(21 + i, G + "small_button", 64, 24, [2], layer=1),
                    dmg_img(21 + i, G + "task_hover", 64, 24, [1], layer=1),
                ]}}]}})
        controls.append(icon_cell(i, 10, y + 3, layer=4))
        controls.append(hover_label(28 + i, 10, y + 3, 18, 18, scale=0.7,
                                    color=(1, 1, 1))[f"lbl{28 + i}_10_{y + 3}"])
        controls.append(hover_label(14 + i, 30, y + 5, 40, 7, scale=0.7)[f"lbl{14 + i}_30_{y + 5}"])
        controls.append(hover_label(21 + i, 30, y + 12, 40, 7, scale=0.7)[f"lbl{21 + i}_30_{y + 12}"])
        # invisible press zone on top — taking the marker selects the task
        controls.append(item_cell(7 + i, 8, y, 64, 24, layer=9))

    # row backgrounds + 18 detail cells (3 cols x 6 rows)
    for r in range(6):
        controls.append({f"rowbg{r}": img(G + "monitor_row", 221, 30,
                                          x=95, y=20 + 30 * r, layer=1)})
        for c in range(3):
            idx = r * 3 + c
            x = 95 + 74 * c
            y = 20 + 30 * r
            controls.append({f"state{idx}": {
                "type": "stack_panel", "size": [73, 29], "offset": [x, y],
                "anchor_from": "top_left", "anchor_to": "top_left",
                "collection_name": "container_items", "layer": 2,
                "controls": [{"cell": {
                    "type": "panel", "size": [73, 29], "collection_index": 125 + idx,
                    "controls": [
                        dmg_img(125 + idx, G + "monitor_processing", 73, 29, [2, 6], layer=1),
                        dmg_img(125 + idx, G + "monitor_scheduled", 73, 29, [3, 7], layer=1),
                        dmg_img(125 + idx, G + "monitor_crafting", 73, 29, [4, 8], layer=1),
                        dmg_img(125 + idx, G + "icon_error", 12, 12, [5, 6, 7, 8], x=58, y=14, layer=3),
                    ]}}]}})
            controls.append(icon_cell(35 + idx, x + 1, y + 6, layer=4))
            for l in range(4):
                controls.append(hover_label(53 + idx * 4 + l, x + 21, y + 1 + 7 * l,
                                            50, 7, scale=0.7)[f"lbl{53 + idx * 4 + l}_{x + 21}_{y + 1 + 7 * l}"])

    # scroll thumb: base track + 8 damage-selected positions (idx 150)
    controls.append({f"thumb": {
        "type": "stack_panel", "size": [12, 179], "offset": [322, 20],
        "anchor_from": "top_left", "anchor_to": "top_left",
        "collection_name": "container_items", "layer": 3,
        "controls": [{"cell": {
            "type": "panel", "size": [12, 179], "collection_index": 150,
            "controls": [
                dmg_img(150, G + "scrollbar_disabled", 12, 179, [1], layer=1, tiled=True),
            ] + [
                dmg_img(150, G + "scrollbar_thumb", 12, 15, [i + 2],
                        y=round(i * (179 - 15) / 7), layer=2)
                for i in range(8)
            ]}}]}})

    # task page arrows + cancel buttons + right-edge side buttons
    controls.append(btn_tile(148, 76, 8, 7, 7))
    controls.append({f"up_img": img(G + "move_up", 7, 7, x=76, y=8, layer=7)})
    controls.append(btn_tile(149, 76, 169, 7, 7))
    controls.append({f"down_img": img(G + "move_down", 7, 7, x=76, y=169, layer=7)})
    controls.append(btn_tile(143, 94, 204, 70, 20, label="Cancel"))
    controls.append(btn_tile(144, 168, 204, 70, 20, label="Cancel All"))
    for i, idx in enumerate([145, 146, 147]):
        controls.append(side_btn(idx, 343, 6 + 20 * i))

    controls.append({"take_progress@common.inventory_take_progress_icon_button": {}})
    return controls


def main():
    ui = {
        "namespace": "rs",
        "manager_screen@rs.screen_base": {
            "$content_ref": "rs.manager_content",
            "$panel_size": [193, 226],
            "$bg_texture": G + "autocrafter_manager_6",
        },
        "manager_content": {"type": "panel", "size": ["100%", "100%"],
                            "controls": manager_defs()},
        "monitor_screen@rs.screen_base": {
            "$content_ref": "rs.monitor_content",
            "$panel_size": [341, 231],
            "$bg_texture": G + "autocrafting_monitor",
        },
        "monitor_content": {"type": "panel", "size": ["100%", "100%"],
                            "controls": monitor_defs()},
    }
    with open(OUT, "w") as f:
        f.write("// AUTO-GENERATED by tools/gen_manager_monitor_ui.py — do not edit.\n")
        json.dump(ui, f, indent=2)
    print("wrote", OUT)


if __name__ == "__main__":
    main()
