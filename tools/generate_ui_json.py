#!/usr/bin/env python3
"""Generate Java-accurate Bedrock JSON UI files (rs_grid_ui.json & server_form.json)."""

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
UI_DIR = ROOT / "RefinedStorage_RP" / "ui"
UI_DIR.mkdir(parents=True, exist_ok=True)


def write_json(path: Path, data):
    """Write a JSON file with indent + trailing newline."""
    path.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")


def fixed_slot(name: str, index: int, x: int, y: int, template: str = "rs_ui.rs_fixed_slot_button"):
    """Emit a fixed-slot control: name, inventory index, pixel pos."""
    """Place a single form_buttons slot at exact (x, y) bound to collection_index."""
    return {
        f"{name}@{template}": {
            "anchor_from": "top_left",
            "anchor_to": "top_left",
            "offset": [x, y],
            "collection_index": index,
            "$slot_index": index,
        }
    }


def make_player_inventory_controls(main_start_idx: int, hotbar_start_idx: int, y_label: int):
    """Emit the player-inventory + hotbar grid controls."""
    """Build 'Inventory' label + 9x3 main inventory + 4px gap + 9x1 hotbar controls."""
    controls = [
        {
            "inv_label": {
                "type": "label",
                "text": "Inventory",
                "color": [0.25, 0.25, 0.25],
                "shadow": false_val(),
                "font_scale_factor": 0.85,
                "anchor_from": "top_left",
                "anchor_to": "top_left",
                "offset": [8, y_label],
                "layer": 3,
            }
        }
    ]
    y_main = y_label + 10
    for row in range(3):
        for col in range(9):
            idx = main_start_idx + row * 9 + col
            controls.append(fixed_slot(f"inv_{row}_{col}", idx, 7 + col * 18, y_main + row * 18))

    y_hotbar = y_main + 3 * 18 + 4
    for col in range(9):
        idx = hotbar_start_idx + col
        controls.append(fixed_slot(f"hotbar_{col}", idx, 7 + col * 18, y_hotbar))

    return controls


def false_val():
    """Constant-false binding used to hide optional cells."""
    return False


def make_sidebar_and_tabs_controls(sidebar_start: int, tabs_start: int, panel_x: int, panel_w: int):
    """Emit sidebar buttons + tab-strip controls."""
    """Build 6 Java RS left sidebar buttons + 3 right-side view tabs."""
    controls = []
    # 6 Left Sidebar buttons attached to left edge of main panel
    for i in range(6):
        controls.append(
            fixed_slot(
                f"sidebar_{i}",
                sidebar_start + i,
                panel_x - 20,
                14 + i * 20,
                "rs_ui.rs_sidebar_slot_button",
            )
        )
    # 3 Right View Tabs attached to right edge of main panel
    for i in range(3):
        controls.append(
            fixed_slot(
                f"rtab_{i}",
                tabs_start + i,
                panel_x + panel_w + 1,
                14 + i * 20,
                "rs_ui.rs_sidebar_slot_button",
            )
        )
    return controls


def build_rs_grid_ui():
    """Assemble the full rs_grid screen json-ui tree."""
    button_mappings = [
        {
            "from_button_id": "button.menu_select",
            "to_button_id": "button.form_button_click",
            "mapping_type": "pressed",
        },
        {
            "from_button_id": "button.menu_ok",
            "to_button_id": "button.form_button_click",
            "mapping_type": "focused",
        },
    ]

    collection_details_binding = [
        {
            "binding_type": "collection_details",
            "binding_collection_name": "form_buttons",
        }
    ]

    def icon_bindings():
        """Bindings mapping entity inventory slots to slot icons."""
        return [
            {
                "binding_name": "#form_button_texture",
                "binding_name_override": "#texture",
                "binding_type": "collection",
                "binding_collection_name": "form_buttons",
            },
            {
                "binding_name": "#form_button_texture_file_system",
                "binding_name_override": "#texture_file_system",
                "binding_type": "collection",
                "binding_collection_name": "form_buttons",
            },
            {
                "binding_type": "view",
                "source_property_name": "(not ((#texture = '') or (#texture = 'not_found')))",
                "target_property_name": "#visible",
            },
        ]

    def text_bindings():
        """Bindings mapping slots to count/label text."""
        return [
            {
                "binding_name": "#form_button_text",
                "binding_type": "collection",
                "binding_collection_name": "form_buttons",
            }
        ]

    # --- Crafting Grid Dialog (234x264 total with sidebars, 192x264 main panel) ---
    cg_panel_x = 21
    cg_panel_w = 192
    cg_panel_h = 264

    cg_main_controls = [
        {
            "background": {
                "type": "image",
                "texture": "textures/ui/rs_panel_bg",
                "size": ["100%", "100%"],
                "layer": 1,
            }
        },
        {
            "title_label": {
                "type": "label",
                "text": "#title_text",
                "color": [0.25, 0.25, 0.25],
                "shadow": False,
                "font_scale_factor": 0.85,
                "anchor_from": "top_left",
                "anchor_to": "top_left",
                "offset": [8, 6],
                "size": [78, 10],
                "layer": 3,
                "bindings": [{"binding_name": "#title_text"}],
            }
        },
        # Top Search Bar (index 96)
        fixed_slot("search_bar", 96, 86, 4, "rs_ui.rs_search_bar_button"),
        {
            "close_btn@common.close_button": {
                "anchor_from": "top_right",
                "anchor_to": "top_right",
                "offset": [-3, 3],
                "size": [12, 12],
                "layer": 5,
            }
        },
        # Scrollable 9x10 RS Storage Window (5 rows visible = 90px tall, indices 0..89)
        {
            "rs_scroll_window@common.scrolling_panel": {
                "anchor_from": "top_left",
                "anchor_to": "top_left",
                "offset": [7, 19],
                "size": [178, 90],
                "layer": 3,
                "$scrolling_content": "rs_ui.rs_storage_scroll_grid",
                "$scroll_size": [12, "100%"],
                "$scroll_bar_left_padding_size": [3, 0],
                "$scroll_bar_right_padding_size": [0, 0],
                "$scroll_box_image_control": "rs_ui.rs_scroll_thumb_img",
                "$scroll_track_image_control": "rs_ui.rs_scroll_track_img",
                "$show_background": False,
                "$always_handle_scrolling": True,
            }
        },
        # Craft arrow between 3x3 grid and output slot
        {
            "craft_arrow": {
                "type": "image",
                "texture": "textures/ui/rs_craft_arrow",
                "size": [22, 15],
                "anchor_from": "top_left",
                "anchor_to": "top_left",
                "offset": [95, 132],
                "layer": 3,
            }
        },
        # Clear [x] button (index 109)
        fixed_slot("craft_clear", 109, 81, 113, "rs_ui.rs_clear_x_button"),
        # Output 26x26 slot (index 110)
        fixed_slot("craft_output", 110, 124, 127, "rs_ui.rs_large_slot_button"),
    ]
    # 3x3 Crafting Grid slots (indices 100..108)
    for r in range(3):
        for c in range(3):
            cg_main_controls.append(fixed_slot(f"craft_{r}_{c}", 100 + r * 3 + c, 25 + c * 18, 113 + r * 18))
    # Full 36-slot Player Inventory (indices 111..137 main, 138..146 hotbar)
    cg_main_controls.extend(make_player_inventory_controls(111, 138, 171))

    # --- Storage Grid & Fluid Grid Dialog (192x206 main panel, no 3x3 crafting section) ---
    sg_panel_h = 206
    sg_main_controls = [
        {
            "background": {
                "type": "image",
                "texture": "textures/ui/rs_panel_bg",
                "size": ["100%", "100%"],
                "layer": 1,
            }
        },
        {
            "title_label": {
                "type": "label",
                "text": "#title_text",
                "color": [0.25, 0.25, 0.25],
                "shadow": False,
                "font_scale_factor": 0.85,
                "anchor_from": "top_left",
                "anchor_to": "top_left",
                "offset": [8, 6],
                "size": [78, 10],
                "layer": 3,
                "bindings": [{"binding_name": "#title_text"}],
            }
        },
        fixed_slot("search_bar", 96, 86, 4, "rs_ui.rs_search_bar_button"),
        {
            "close_btn@common.close_button": {
                "anchor_from": "top_right",
                "anchor_to": "top_right",
                "offset": [-3, 3],
                "size": [12, 12],
                "layer": 5,
            }
        },
        {
            "rs_scroll_window@common.scrolling_panel": {
                "anchor_from": "top_left",
                "anchor_to": "top_left",
                "offset": [7, 19],
                "size": [178, 90],
                "layer": 3,
                "$scrolling_content": "rs_ui.rs_storage_scroll_grid",
                "$scroll_size": [12, "100%"],
                "$scroll_bar_left_padding_size": [3, 0],
                "$scroll_bar_right_padding_size": [0, 0],
                "$scroll_box_image_control": "rs_ui.rs_scroll_thumb_img",
                "$scroll_track_image_control": "rs_ui.rs_scroll_track_img",
                "$show_background": False,
                "$always_handle_scrolling": True,
            }
        },
    ]
    sg_main_controls.extend(make_player_inventory_controls(100, 127, 113))

    # --- Disk Drive Dialog (176x188: 2x4 Disk Bays + Full 36-slot Player Inventory) ---
    dd_controls = [
        {
            "background": {
                "type": "image",
                "texture": "textures/ui/rs_panel_bg",
                "size": ["100%", "100%"],
                "layer": 1,
            }
        },
        {
            "title_label": {
                "type": "label",
                "text": "#title_text",
                "color": [0.25, 0.25, 0.25],
                "shadow": False,
                "font_scale_factor": 0.85,
                "anchor_from": "top_left",
                "anchor_to": "top_left",
                "offset": [8, 6],
                "size": [140, 10],
                "layer": 3,
                "bindings": [{"binding_name": "#title_text"}],
            }
        },
        {
            "subtitle_label": {
                "type": "label",
                "text": "#form_text",
                "color": [0.35, 0.35, 0.35],
                "shadow": False,
                "font_scale_factor": 0.65,
                "anchor_from": "top_left",
                "anchor_to": "top_left",
                "offset": [8, 18],
                "size": [160, 10],
                "layer": 3,
                "bindings": [{"binding_name": "#form_text"}],
            }
        },
        {
            "close_btn@common.close_button": {
                "anchor_from": "top_right",
                "anchor_to": "top_right",
                "offset": [-3, 3],
                "size": [12, 12],
                "layer": 5,
            }
        },
    ]
    # 8 Disk Bays (2 columns x 4 rows centered, matching Java RS Disk Drive!)
    for r in range(4):
        for c in range(2):
            idx = r * 2 + c
            dd_controls.append(fixed_slot(f"bay_{idx}", idx, 70 + c * 18, 28 + r * 18))
    dd_controls.extend(make_player_inventory_controls(8, 35, 104))

    rs_grid_ui = {
        "namespace": "rs_ui",

        "rs_scroll_track_img": {
            "type": "image",
            "texture": "textures/ui/rs_scroll_track",
            "size": [12, "100%"],
        },
        "rs_scroll_thumb_img": {
            "type": "image",
            "texture": "textures/ui/rs_scroll_thumb",
            "size": [12, 15],
        },

        "rs_slot_bg": {"type": "image", "texture": "textures/ui/rs_slot", "size": [18, 18], "layer": 1},
        "rs_slot_bg_hover": {"type": "image", "texture": "textures/ui/rs_slot_hover", "size": [18, 18], "layer": 1},
        "rs_large_bg": {"type": "image", "texture": "textures/ui/rs_slot_large", "size": [26, 26], "layer": 1},
        "rs_large_bg_hover": {"type": "image", "texture": "textures/ui/rs_slot_large_hover", "size": [26, 26], "layer": 1},
        "rs_sidebar_bg": {"type": "image", "texture": "textures/ui/rs_sidebar_btn", "size": [18, 18], "layer": 1},
        "rs_sidebar_bg_hover": {"type": "image", "texture": "textures/ui/rs_sidebar_btn_hover", "size": [18, 18], "layer": 1},
        "rs_clear_bg": {"type": "image", "texture": "textures/ui/rs_clear_x", "size": [10, 10], "layer": 1},
        "rs_clear_bg_hover": {"type": "image", "texture": "textures/ui/rs_clear_x_hover", "size": [10, 10], "layer": 1},
        "rs_search_bg": {"type": "image", "texture": "textures/ui/rs_search_bar", "size": ["100%", "100%"], "layer": 1},
        "rs_search_bg_hover": {"type": "image", "texture": "textures/ui/rs_search_bar_hover", "size": ["100%", "100%"], "layer": 1},

        "rs_slot_icon": {
            "type": "image",
            "size": [16, 16],
            "anchor_from": "center",
            "anchor_to": "center",
            "layer": 3,
            "bilinear": False,
            "bindings": icon_bindings(),
        },

        "rs_slot_count": {
            "type": "label",
            "text": "#form_button_text",
            "color": [1.0, 1.0, 1.0],
            "shadow": True,
            "font_scale_factor": 0.55,
            "anchor_from": "bottom_right",
            "anchor_to": "bottom_right",
            "offset": [-1, 0],
            "layer": 5,
            "bindings": text_bindings(),
        },

        # Slot button used inside the scrollable 9x10 RS Storage Grid
        "rs_grid_slot_button": {
            "type": "button",
            "size": [18, 18],
            "default_control": "default",
            "hover_control": "hover",
            "pressed_control": "pressed",
            "focus_enabled": True,
            "sound_name": "random.click",
            "sound_volume": 0.5,
            "sound_pitch": 1.0,
            "button_mappings": button_mappings,
            "bindings": collection_details_binding,
            "controls": [
                {"default@rs_ui.rs_slot_bg": {}},
                {"hover@rs_ui.rs_slot_bg_hover": {}},
                {"pressed@rs_ui.rs_slot_bg_hover": {}},
                {"icon@rs_ui.rs_slot_icon": {}},
                {"count@rs_ui.rs_slot_count": {}},
            ],
        },

        "rs_grid_slot_item": {
            "type": "panel",
            "size": [18, 18],
            "controls": [{"btn@rs_ui.rs_grid_slot_button": {}}],
        },

        # Scrollable 9-column x 10-row RS storage grid (indices 0..89)
        "rs_storage_scroll_grid": {
            "type": "grid",
            "collection_name": "form_buttons",
            "grid_item_template": "rs_ui.rs_grid_slot_item",
            "grid_dimensions": [9, 10],
            "size": [162, 180],
        },

        # Fixed-index 18x18 slot button (Crafting 3x3, Player Inventory, Hotbar, Disk Bays)
        "rs_fixed_slot_button": {
            "type": "button",
            "size": [18, 18],
            "default_control": "default",
            "hover_control": "hover",
            "pressed_control": "pressed",
            "focus_enabled": True,
            "sound_name": "random.click",
            "sound_volume": 0.5,
            "sound_pitch": 1.0,
            "button_mappings": button_mappings,
            "bindings": collection_details_binding,
            "controls": [
                {"default@rs_ui.rs_slot_bg": {}},
                {"hover@rs_ui.rs_slot_bg_hover": {}},
                {"pressed@rs_ui.rs_slot_bg_hover": {}},
                {"icon@rs_ui.rs_slot_icon": {}},
                {"count@rs_ui.rs_slot_count": {}},
            ],
        },

        # Fixed-index 26x26 large Crafting Output slot
        "rs_large_slot_button": {
            "type": "button",
            "size": [26, 26],
            "default_control": "default",
            "hover_control": "hover",
            "pressed_control": "pressed",
            "focus_enabled": True,
            "sound_name": "random.click",
            "sound_volume": 0.5,
            "sound_pitch": 1.0,
            "button_mappings": button_mappings,
            "bindings": collection_details_binding,
            "controls": [
                {"default@rs_ui.rs_large_bg": {}},
                {"hover@rs_ui.rs_large_bg_hover": {}},
                {"pressed@rs_ui.rs_large_bg_hover": {}},
                {"icon@rs_ui.rs_slot_icon": {}},
                {"count@rs_ui.rs_slot_count": {"offset": [-3, -2]}},
            ],
        },

        # Fixed-index 18x18 Left Sidebar & Right Tab button
        "rs_sidebar_slot_button": {
            "type": "button",
            "size": [18, 18],
            "default_control": "default",
            "hover_control": "hover",
            "pressed_control": "pressed",
            "focus_enabled": True,
            "sound_name": "random.click",
            "sound_volume": 0.5,
            "sound_pitch": 1.0,
            "button_mappings": button_mappings,
            "bindings": collection_details_binding,
            "controls": [
                {"default@rs_ui.rs_sidebar_bg": {}},
                {"hover@rs_ui.rs_sidebar_bg_hover": {}},
                {"pressed@rs_ui.rs_sidebar_bg_hover": {}},
                {"icon@rs_ui.rs_slot_icon": {}},
            ],
        },

        # Fixed-index 10x10 Clear [x] button
        "rs_clear_x_button": {
            "type": "button",
            "size": [10, 10],
            "default_control": "default",
            "hover_control": "hover",
            "pressed_control": "pressed",
            "focus_enabled": True,
            "sound_name": "random.click",
            "sound_volume": 0.5,
            "sound_pitch": 1.0,
            "button_mappings": button_mappings,
            "bindings": collection_details_binding,
            "controls": [
                {"default@rs_ui.rs_clear_bg": {}},
                {"hover@rs_ui.rs_clear_bg_hover": {}},
                {"pressed@rs_ui.rs_clear_bg_hover": {}},
            ],
        },

        # Fixed-index Top Search Bar button (88x12 inset box showing search text)
        "rs_search_bar_button": {
            "type": "button",
            "size": [86, 12],
            "default_control": "default",
            "hover_control": "hover",
            "pressed_control": "pressed",
            "focus_enabled": True,
            "sound_name": "random.click",
            "sound_volume": 0.4,
            "sound_pitch": 1.0,
            "button_mappings": button_mappings,
            "bindings": collection_details_binding,
            "controls": [
                {"default@rs_ui.rs_search_bg": {}},
                {"hover@rs_ui.rs_search_bg_hover": {}},
                {"pressed@rs_ui.rs_search_bg_hover": {}},
                {
                    "search_label": {
                        "type": "label",
                        "text": "#form_button_text",
                        "color": [0.95, 0.95, 0.95],
                        "shadow": False,
                        "font_scale_factor": 0.65,
                        "anchor_from": "left_middle",
                        "anchor_to": "left_middle",
                        "offset": [3, 0],
                        "size": [80, 10],
                        "layer": 4,
                        "bindings": text_bindings(),
                    }
                },
            ],
        },

        # === 1. CRAFTING GRID DIALOG ===
        "rs_crafting_grid_dialog": {
            "type": "collection_panel",
            "collection_name": "form_buttons",
            "size": [cg_panel_w + 42, cg_panel_h],
            "anchor_from": "center",
            "anchor_to": "center",
            "controls": [
                *make_sidebar_and_tabs_controls(90, 97, cg_panel_x, cg_panel_w),
                {
                    "main_panel": {
                        "type": "collection_panel",
                        "collection_name": "form_buttons",
                        "size": [cg_panel_w, cg_panel_h],
                        "anchor_from": "top_left",
                        "anchor_to": "top_left",
                        "offset": [cg_panel_x, 0],
                        "controls": cg_main_controls,
                    }
                },
            ],
        },

        # === 2. STORAGE GRID & FLUID GRID DIALOG ===
        "rs_storage_grid_dialog": {
            "type": "collection_panel",
            "collection_name": "form_buttons",
            "size": [cg_panel_w + 42, sg_panel_h],
            "anchor_from": "center",
            "anchor_to": "center",
            "controls": [
                *make_sidebar_and_tabs_controls(90, 97, cg_panel_x, cg_panel_w),
                {
                    "main_panel": {
                        "type": "collection_panel",
                        "collection_name": "form_buttons",
                        "size": [cg_panel_w, sg_panel_h],
                        "anchor_from": "top_left",
                        "anchor_to": "top_left",
                        "offset": [cg_panel_x, 0],
                        "controls": sg_main_controls,
                    }
                },
            ],
        },

        # === 3. DISK DRIVE DIALOG ===
        "rs_disk_drive_dialog": {
            "type": "collection_panel",
            "collection_name": "form_buttons",
            "size": [176, 197],
            "anchor_from": "center",
            "anchor_to": "center",
            "controls": dd_controls,
        },
    }

    write_json(UI_DIR / "rs_grid_ui.json", rs_grid_ui)

    # server_form.json dispatcher: routes §r§s§c§r (Crafting Grid), §r§s§g§r (Grid/Fluid), §r§s§d§r (Disk Drive), else vanilla!
    server_form = {
        "namespace": "server_form",
        "long_form": {
            "type": "panel",
            "size": ["100%", "100%"],
            "controls": [
                {
                    "vanilla_long_form@common_dialogs.main_panel_no_buttons": {
                        "$title_panel": "common_dialogs.standard_title_label",
                        "$title_size": ["100% - 14px", 10],
                        "size": ["225px", "200px"],
                        "$text_name": "#title_text",
                        "$title_text_binding_type": "none",
                        "$child_control": "server_form.long_form_panel",
                        "layer": 2,
                        "bindings": [
                            {"binding_name": "#title_text"},
                            {
                                "binding_type": "view",
                                "source_property_name": "(((#title_text - '§r§s§c§r') = #title_text) and ((#title_text - '§r§s§g§r') = #title_text) and ((#title_text - '§r§s§d§r') = #title_text))",
                                "target_property_name": "#visible",
                            },
                        ],
                    }
                },
                {
                    "rs_crafting_grid@rs_ui.rs_crafting_grid_dialog": {
                        "layer": 2,
                        "bindings": [
                            {"binding_name": "#title_text"},
                            {
                                "binding_type": "view",
                                "source_property_name": "(not ((#title_text - '§r§s§c§r') = #title_text))",
                                "target_property_name": "#visible",
                            },
                        ],
                    }
                },
                {
                    "rs_storage_grid@rs_ui.rs_storage_grid_dialog": {
                        "layer": 2,
                        "bindings": [
                            {"binding_name": "#title_text"},
                            {
                                "binding_type": "view",
                                "source_property_name": "(not ((#title_text - '§r§s§g§r') = #title_text))",
                                "target_property_name": "#visible",
                            },
                        ],
                    }
                },
                {
                    "rs_disk_drive@rs_ui.rs_disk_drive_dialog": {
                        "layer": 2,
                        "bindings": [
                            {"binding_name": "#title_text"},
                            {
                                "binding_type": "view",
                                "source_property_name": "(not ((#title_text - '§r§s§d§r') = #title_text))",
                                "target_property_name": "#visible",
                            },
                        ],
                    }
                },
            ],
        },
    }

    write_json(UI_DIR / "server_form.json", server_form)

    # Custom container screens for the live container entities. The entity
    # nameTag is the container title; each RS terminal type routes to its
    # screen in ui/rs_screens.json (same technique as ASN/AE2 addons).
    chest_screen = {
        "small_chest_screen": {
            "$new_container_title|default": "$container_title",
            "modifications": [
                {
                    "array_name": "variables",
                    "operation": "insert_back",
                    "value": [
                        {
                            "requires": "($new_container_title = 'Grid')",
                            "$screen_content": "rs.grid_screen",
                            "$screen_bg_content": "common.screen_background",
                        },
                        {
                            "requires": "($new_container_title = 'Crafting Grid')",
                            "$screen_content": "rs.crafting_screen",
                            "$screen_bg_content": "common.screen_background",
                        },
                        {
                            "requires": "($new_container_title = 'Fluid Grid')",
                            "$screen_content": "rs.fluid_screen",
                            "$screen_bg_content": "common.screen_background",
                        },
                        {
                            "requires": "($new_container_title = 'Disk Drive')",
                            "$screen_content": "rs.drive_screen",
                            "$screen_bg_content": "common.screen_background",
                        },
                        {
                            "requires": "($new_container_title = 'Pattern Grid')",
                            "$screen_content": "rs.pattern_screen",
                            "$screen_bg_content": "common.screen_background",
                        },
                        {
                            "requires": "($new_container_title = 'Crafter')",
                            "$screen_content": "rs.crafter_screen",
                            "$screen_bg_content": "common.screen_background",
                        },
                        {
                            "requires": "($new_container_title = 'Importer')",
                            "$screen_content": "rs.importer_screen",
                            "$screen_bg_content": "common.screen_background",
                        },
                        {
                            "requires": "($new_container_title = 'Exporter')",
                            "$screen_content": "rs.exporter_screen",
                            "$screen_bg_content": "common.screen_background",
                        },
                        {
                            "requires": "($new_container_title = 'External Storage')",
                            "$screen_content": "rs.storage_screen",
                            "$screen_bg_content": "common.screen_background",
                        },
                        {
                            "requires": "($new_container_title = 'Fluid Importer')",
                            "$screen_content": "rs.fluid_io_screen",
                            "$screen_bg_content": "common.screen_background",
                        },
                        {
                            "requires": "($new_container_title = 'Fluid Exporter')",
                            "$screen_content": "rs.fluid_io_screen",
                            "$screen_bg_content": "common.screen_background",
                        },
                    ],
                }
            ],
        },
    }

    write_json(UI_DIR / "chest_screen.json", chest_screen)
    print("Generated Java-accurate rs_grid_ui.json, server_form.json, and chest_screen.json.")


if __name__ == "__main__":
    build_rs_grid_ui()
