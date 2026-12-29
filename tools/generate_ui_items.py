#!/usr/bin/env python3
"""Generate non-craftable RS UI toolbar control items (rs:ui_*) and textures."""

import json
import shutil
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
BP_ITEMS = ROOT / "RefinedStorage_BP" / "items"
RP_UI_TEX = ROOT / "RefinedStorage_RP" / "textures" / "ui"
RP_ITEM_TEX = ROOT / "RefinedStorage_RP" / "textures" / "items"
RP_ITEM_TEX_JSON = ROOT / "RefinedStorage_RP" / "textures" / "item_texture.json"
RP_LANG = ROOT / "RefinedStorage_RP" / "texts" / "en_US.lang"

UI_ITEMS = [
    ("ui_search", "Search RS Storage", "rs_ui_search"),
    ("ui_sort_mode", "Sort Mode", "rs_ui_sort_mode"),
    ("ui_sort_dir", "Sort Direction", "rs_ui_sort_dir"),
    ("ui_list_type", "Filter Type", "rs_ui_list_type"),
    ("ui_redstone", "Redstone Mode", "rs_ui_redstone"),
    ("ui_deposit_all", "Deposit Inventory", "rs_ui_deposit_all"),
    ("ui_tab_switch", "Switch View", "rs_ui_tab_switch"),
    ("ui_scroll_up", "Scroll Up", "rs_ui_scroll_up"),
    ("ui_scroll_down", "Scroll Down", "rs_ui_scroll_down"),
    ("ui_clear_craft", "Clear Crafting Grid", "rs_ui_clear_craft"),
    ("ui_craft_arrow", "Crafting Output", "rs_ui_craft_arrow"),
    ("ui_filler", " ", "rs_ui_filler"),
    ("ui_drive_info", "Disk Drive Status", "rs_ui_drive_info"),
    ("ui_encode", "Encode Pattern", "rs_ui_encode"),
    ("ui_power", "Enabled", "rs_ui_power"),
    ("ui_lock", "Lock Mode", "rs_ui_lock"),
]


def save_icon(img: Image.Image, name: str):
    """Write a 16x16 icon PNG into the ui item texture set."""
    img.save(RP_ITEM_TEX / f"{name}.png")


def build_ui_item_textures():
    """Compose every rs:ui_* icon sprite (arrows, tabs, toggles)."""
    # Reuse existing crisp Java RS icons where available
    copy_map = {
        "rs_ui_search": "rs_btn_search.png",
        "rs_ui_sort_mode": "rs_btn_sort_count.png",
        "rs_ui_sort_dir": "rs_btn_dir_desc.png",
        "rs_ui_list_type": "rs_btn_list.png",
        "rs_ui_redstone": "rs_btn_redstone.png",
        "rs_ui_deposit_all": "rs_btn_deposit.png",
        "rs_ui_tab_switch": "rs_btn_craft.png",
    }
    for dest, src in copy_map.items():
        shutil.copyfile(RP_UI_TEX / src, RP_ITEM_TEX / f"{dest}.png")

    # Scroll Up (16x16 crisp Java triangle)
    img = Image.new("RGBA", (16, 16), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.polygon([(8, 3), (3, 11), (13, 11)], fill=(65, 65, 65, 255))
    d.polygon([(8, 5), (5, 10), (11, 10)], fill=(40, 145, 210, 255))
    save_icon(img, "rs_ui_scroll_up")

    # Scroll Down (16x16 crisp Java triangle)
    img = Image.new("RGBA", (16, 16), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.polygon([(8, 12), (3, 4), (13, 4)], fill=(65, 65, 65, 255))
    d.polygon([(8, 10), (5, 5), (11, 5)], fill=(40, 145, 210, 255))
    save_icon(img, "rs_ui_scroll_down")

    # Clear Crafting Grid [x] (16x16)
    img = Image.new("RGBA", (16, 16), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rectangle([2, 2, 13, 13], fill=(198, 198, 198, 255), outline=(55, 55, 55, 255))
    d.line([5, 5, 10, 10], fill=(195, 45, 45, 255), width=2)
    d.line([10, 5, 5, 10], fill=(195, 45, 45, 255), width=2)
    save_icon(img, "rs_ui_clear_craft")

    # Crafting Arrow -> (16x16)
    img = Image.new("RGBA", (16, 16), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rectangle([1, 6, 9, 9], fill=(110, 110, 110, 255))
    d.polygon([(9, 3), (14, 7), (14, 8), (9, 12)], fill=(110, 110, 110, 255))
    save_icon(img, "rs_ui_craft_arrow")

    # Subtle Java panel filler (#C6C6C6)
    img = Image.new("RGBA", (16, 16), (198, 198, 198, 255))
    save_icon(img, "rs_ui_filler")

    # Disk Drive status icon (8 LEDs)
    img = Image.new("RGBA", (16, 16), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rectangle([2, 1, 13, 14], fill=(45, 48, 56, 255), outline=(25, 27, 32, 255))
    for r in range(4):
        for c in range(2):
            x = 4 + c * 5
            y = 3 + r * 3
            col = (50, 220, 120, 255) if (r + c) % 2 == 0 else (45, 180, 240, 255)
            d.rectangle([x, y, x + 2, y + 1], fill=col)
    save_icon(img, "rs_ui_drive_info")

    # Encode Pattern (green down-arrow into a card)
    img = Image.new("RGBA", (16, 16), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rectangle([3, 5, 12, 13], fill=(70, 74, 84, 255), outline=(30, 32, 38, 255))
    d.rectangle([5, 7, 10, 8], fill=(160, 90, 200, 255))
    d.line([(7, 1), (7, 4)], fill=(80, 200, 90, 255), width=2)
    d.polygon([(4, 4), (10, 4), (7, 8)], fill=(80, 200, 90, 255))
    save_icon(img, "rs_ui_encode")

    # Power toggle (green ring + vertical bar)
    img = Image.new("RGBA", (16, 16), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.ellipse([3, 4, 12, 13], outline=(80, 200, 90, 255), width=2)
    d.line([(7, 1), (7, 7)], fill=(80, 200, 90, 255), width=2)
    save_icon(img, "rs_ui_power")

    # Lock Mode (amber padlock)
    img = Image.new("RGBA", (16, 16), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.arc([5, 1, 10, 8], 180, 360, fill=(220, 165, 60, 255), width=2)
    d.rectangle([3, 5, 12, 13], fill=(150, 110, 40, 255), outline=(80, 60, 20, 255))
    d.rectangle([7, 8, 8, 10], fill=(35, 28, 15, 255))
    save_icon(img, "rs_ui_lock")


def write_ui_item_definitions():
    """Emit item JSONs for all rs:ui_* marker items."""
    # Load existing item_texture.json
    tex_data = json.loads(RP_ITEM_TEX_JSON.read_text(encoding="utf-8"))
    lang_lines = RP_LANG.read_text(encoding="utf-8").splitlines()
    existing_keys = {line.split("=", 1)[0] for line in lang_lines if "=" in line}

    for suffix, display_name, tex_key in UI_ITEMS:
        item_def = {
            "format_version": "1.21.50",
            "minecraft:item": {
                "description": {
                    "identifier": f"rs:{suffix}",
                    "menu_category": {
                        "category": "none",
                    },
                },
                "components": {
                    "minecraft:icon": tex_key,
                    "minecraft:display_name": {"value": display_name},
                    "minecraft:max_stack_size": 1,
                },
            },
        }
        (BP_ITEMS / f"{suffix}.json").write_text(
            json.dumps(item_def, indent=2) + "\n", encoding="utf-8"
        )
        tex_data["texture_data"][tex_key] = {"textures": f"textures/items/{tex_key}"}
        lang_key = f"item.rs:{suffix}.name"
        if lang_key not in existing_keys:
            lang_lines.append(f"{lang_key}={display_name}")

    RP_ITEM_TEX_JSON.write_text(json.dumps(tex_data, indent=2) + "\n", encoding="utf-8")
    RP_LANG.write_text("\n".join(lang_lines) + "\n", encoding="utf-8")
    print(f"Generated {len(UI_ITEMS)} RS UI control items and textures.")


if __name__ == "__main__":
    build_ui_item_textures()
    write_ui_item_definitions()
