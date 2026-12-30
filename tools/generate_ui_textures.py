#!/usr/bin/env python3
"""Generate pixel-accurate Java Edition Refined Storage UI textures for Bedrock JSON UI."""

import json
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
UI_DIR = ROOT / "RefinedStorage_RP" / "textures" / "ui"
UI_DIR.mkdir(parents=True, exist_ok=True)

# Gunmetal-dark container GUI palette (replaces the classic Java light-grey GUI)
BLACK = (0, 0, 0, 255)
WHITE = (150, 160, 172, 255)          # steel bevel highlight #96A0AC
PANEL_BG = (56, 60, 68, 255)          # gunmetal base #383C44
PANEL_SHADOW = (24, 26, 30, 255)      # #181A1E
SLOT_BG = (34, 38, 44, 255)           # inset slot #22262C
SLOT_DARK = (14, 16, 19, 255)         # darkest bevel #0E1013
SLOT_HOVER = (78, 90, 104, 255)       # #4E5A68
BTN_BG = (68, 74, 84, 255)            # raised button #444A54
BTN_HOVER = (90, 98, 112, 255)        # #5A6270
DARK_GRAY = (200, 206, 214, 255)      # icon ink — light on dark #C8CED6
MID_GRAY = (110, 118, 130, 255)       # secondary ink/grooves #6E7682
CYAN = (0, 200, 245, 255)
BLUE = (45, 130, 245, 255)
BLUE_LIGHT = (120, 200, 255, 255)
GREEN = (55, 195, 95, 255)
PURPLE = (175, 85, 240, 255)
AMBER = (235, 165, 45, 255)
RED = (220, 50, 50, 255)
TRANSPARENT = (0, 0, 0, 0)


def save_nineslice(name: str, img: Image.Image, border: int):
    """Paint the nineslice UI sprite."""
    img.save(UI_DIR / f"{name}.png")
    meta = {"nineslice_size": border, "base_size": [img.width, img.height]}
    (UI_DIR / f"{name}.json").write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")


def make_panel_bg():
    """16x16 9-slice Java Minecraft beveled dialog panel."""
    img = Image.new("RGBA", (16, 16), PANEL_BG)
    d = ImageDraw.Draw(img)
    d.rectangle([1, 0, 14, 0], fill=BLACK)
    d.rectangle([1, 15, 14, 15], fill=BLACK)
    d.rectangle([0, 1, 0, 14], fill=BLACK)
    d.rectangle([15, 1, 15, 14], fill=BLACK)
    for cx, cy in [(0, 0), (15, 0), (0, 15), (15, 15)]:
        img.putpixel((cx, cy), TRANSPARENT)
    d.rectangle([1, 1, 13, 2], fill=WHITE)
    d.rectangle([1, 1, 2, 13], fill=WHITE)
    d.rectangle([2, 13, 14, 14], fill=PANEL_SHADOW)
    d.rectangle([13, 2, 14, 14], fill=PANEL_SHADOW)
    img.putpixel((13, 2), PANEL_BG)
    img.putpixel((2, 13), PANEL_BG)
    img.putpixel((14, 1), PANEL_BG)
    img.putpixel((1, 14), PANEL_BG)
    save_nineslice("rs_panel_bg", img, 4)


def make_search_bar(hover=False):
    """Inset dark-gray Java RS search box (9-slice)."""
    img = Image.new("RGBA", (16, 12), (40, 46, 54, 255) if hover else (30, 35, 42, 255))
    d = ImageDraw.Draw(img)
    d.line([(0, 0), (14, 0)], fill=SLOT_DARK)
    d.line([(0, 0), (0, 10)], fill=SLOT_DARK)
    d.line([(1, 11), (15, 11)], fill=WHITE)
    d.line([(15, 1), (15, 11)], fill=WHITE)
    img.putpixel((15, 0), SLOT_BG)
    img.putpixel((0, 11), SLOT_BG)
    save_nineslice("rs_search_bar_hover" if hover else "rs_search_bar", img, 2)


def make_slot(size=18, hover=False):
    """Classic Java Minecraft inset inventory slot (18x18 or 26x26 output slot)."""
    img = Image.new("RGBA", (size, size), SLOT_HOVER if hover else SLOT_BG)
    d = ImageDraw.Draw(img)
    d.line([(0, 0), (size - 2, 0)], fill=SLOT_DARK)
    d.line([(0, 0), (0, size - 2)], fill=SLOT_DARK)
    d.line([(1, size - 1), (size - 1, size - 1)], fill=WHITE)
    d.line([(size - 1, 1), (size - 1, size - 1)], fill=WHITE)
    img.putpixel((size - 1, 0), SLOT_BG)
    img.putpixel((0, size - 1), SLOT_BG)
    return img


def make_sidebar_btn(hover=False):
    """18x18 raised dark-bevel sidebar button matching Java RS left column."""
    img = Image.new("RGBA", (18, 18), BTN_HOVER if hover else BTN_BG)
    d = ImageDraw.Draw(img)
    d.rectangle([0, 0, 17, 17], outline=SLOT_DARK)
    d.line([(1, 1), (15, 1)], fill=WHITE)
    d.line([(1, 1), (1, 15)], fill=WHITE)
    d.line([(2, 16), (16, 16)], fill=PANEL_SHADOW)
    d.line([(16, 2), (16, 16)], fill=PANEL_SHADOW)
    return img


def make_scroll_track():
    """Vertical scrollbar track matching Java RS right scroll gutter."""
    img = Image.new("RGBA", (12, 16), (32, 36, 42, 255))
    d = ImageDraw.Draw(img)
    d.line([(0, 0), (10, 0)], fill=SLOT_DARK)
    d.line([(0, 0), (0, 14)], fill=SLOT_DARK)
    d.line([(1, 15), (11, 15)], fill=WHITE)
    d.line([(11, 1), (11, 15)], fill=WHITE)
    save_nineslice("rs_scroll_track", img, 2)


def make_scroll_thumb():
    """Grooved gray vertical scrollbar thumb matching Java RS."""
    img = Image.new("RGBA", (12, 15), PANEL_BG)
    d = ImageDraw.Draw(img)
    d.rectangle([0, 0, 11, 14], outline=SLOT_DARK)
    d.line([(1, 1), (9, 1)], fill=WHITE)
    d.line([(1, 1), (1, 12)], fill=WHITE)
    d.line([(2, 13), (10, 13)], fill=PANEL_SHADOW)
    d.line([(10, 2), (10, 13)], fill=PANEL_SHADOW)
    # Iconic horizontal grip grooves
    for y in (4, 6, 8, 10):
        d.line([(3, y), (8, y)], fill=MID_GRAY)
    save_nineslice("rs_scroll_thumb", img, 3)


def make_craft_arrow():
    """22x15 Java Edition crafting table arrow."""
    img = Image.new("RGBA", (22, 15), TRANSPARENT)
    d = ImageDraw.Draw(img)
    d.rectangle([0, 5, 14, 9], fill=SLOT_BG)
    d.polygon([(14, 1), (21, 7), (14, 13)], fill=SLOT_BG)
    return img


def make_clear_x(hover=False):
    """10x10 tiny [x] crafting grid clear button matching Java RS."""
    img = Image.new("RGBA", (10, 10), BTN_HOVER if hover else PANEL_BG)
    d = ImageDraw.Draw(img)
    d.rectangle([0, 0, 9, 9], outline=SLOT_DARK)
    d.line([(1, 1), (7, 1)], fill=WHITE)
    d.line([(1, 1), (1, 7)], fill=WHITE)
    d.line([(2, 8), (8, 8)], fill=PANEL_SHADOW)
    d.line([(8, 2), (8, 8)], fill=PANEL_SHADOW)
    # Crisp dark X
    d.line([(3, 3), (6, 6)], fill=DARK_GRAY)
    d.line([(6, 3), (3, 6)], fill=DARK_GRAY)
    return img


def new_icon():
    """Paint the icon UI sprite."""
    return Image.new("RGBA", (16, 16), TRANSPARENT)


def icon_redstone():
    """Paint the redstone UI sprite."""
    img = new_icon()
    d = ImageDraw.Draw(img)
    d.rectangle([7, 7, 8, 13], fill=(110, 75, 45, 255))
    d.rectangle([6, 3, 9, 6], fill=RED)
    d.rectangle([7, 4, 8, 5], fill=(255, 175, 140, 255))
    return img


def icon_list_type():
    """Paint the list type UI sprite."""
    img = new_icon()
    d = ImageDraw.Draw(img)
    for y in (3, 7, 11):
        d.rectangle([2, y, 4, y + 1], fill=DARK_GRAY)
        d.rectangle([6, y, 13, y + 1], fill=DARK_GRAY)
    return img


def icon_search_mode():
    """Paint the search mode UI sprite."""
    img = new_icon()
    d = ImageDraw.Draw(img)
    d.rectangle([2, 4, 13, 11], fill=WHITE, outline=DARK_GRAY)
    d.line([(4, 6), (4, 9)], fill=DARK_GRAY)
    d.line([(6, 8), (11, 8)], fill=MID_GRAY)
    return img


def icon_sort_count():
    """Paint the sort count UI sprite."""
    img = new_icon()
    d = ImageDraw.Draw(img)
    d.line([(5, 2), (5, 13)], fill=DARK_GRAY, width=2)
    d.line([(10, 2), (10, 13)], fill=DARK_GRAY, width=2)
    d.line([(2, 5), (13, 5)], fill=DARK_GRAY, width=2)
    d.line([(2, 10), (13, 10)], fill=DARK_GRAY, width=2)
    return img


def icon_sort_name():
    """Paint the sort name UI sprite."""
    img = new_icon()
    d = ImageDraw.Draw(img)
    d.line([(2, 12), (4, 3)], fill=DARK_GRAY)
    d.line([(6, 12), (4, 3)], fill=DARK_GRAY)
    d.line([(3, 8), (5, 8)], fill=DARK_GRAY)
    d.line([(9, 3), (13, 3)], fill=BLUE)
    d.line([(13, 3), (9, 12)], fill=BLUE)
    d.line([(9, 12), (13, 12)], fill=BLUE)
    return img


def icon_sort_mod():
    """Paint the sort mod UI sprite."""
    img = new_icon()
    d = ImageDraw.Draw(img)
    d.rectangle([3, 3, 12, 12], fill=PURPLE, outline=DARK_GRAY)
    d.rectangle([6, 6, 9, 9], fill=WHITE)
    return img


def icon_arrow(direction):
    """Paint the arrow UI sprite."""
    img = new_icon()
    d = ImageDraw.Draw(img)
    if direction == "down":
        d.rectangle([6, 2, 9, 9], fill=WHITE)
        d.polygon([(3, 8), (12, 8), (7, 13)], fill=WHITE)
    else:
        d.rectangle([6, 6, 9, 13], fill=WHITE)
        d.polygon([(3, 7), (12, 7), (7, 2)], fill=WHITE)
    return img


def icon_deposit():
    """Paint the deposit UI sprite."""
    img = new_icon()
    d = ImageDraw.Draw(img)
    d.rectangle([3, 8, 12, 13], fill=AMBER, outline=DARK_GRAY)
    d.rectangle([6, 2, 9, 6], fill=GREEN)
    d.polygon([(4, 6), (11, 6), (7, 10)], fill=GREEN)
    return img


def icon_craft():
    """Paint the craft UI sprite."""
    img = new_icon()
    d = ImageDraw.Draw(img)
    for r in range(3):
        for c in range(3):
            x = 2 + c * 4
            y = 2 + r * 4
            d.rectangle([x, y, x + 2, y + 2], fill=DARK_GRAY)
            img.putpixel((x + 1, y + 1), WHITE)
    return img


def icon_fluid():
    """Paint the fluid UI sprite."""
    img = new_icon()
    d = ImageDraw.Draw(img)
    d.polygon([(8, 2), (12, 9), (10, 13), (6, 13), (4, 9)], fill=BLUE)
    d.polygon([(8, 5), (10, 9), (8, 11), (6, 9)], fill=BLUE_LIGHT)
    return img


def icon_modded_item():
    """Paint the modded item UI sprite."""
    img = new_icon()
    d = ImageDraw.Draw(img)
    d.polygon([(8, 2), (14, 5), (14, 11), (8, 14), (2, 11), (2, 5)], fill=PURPLE, outline=DARK_GRAY)
    d.polygon([(8, 2), (14, 5), (8, 8), (2, 5)], fill=CYAN)
    return img


def icon_grid_tab():
    """Paint the grid tab UI sprite."""
    img = new_icon()
    d = ImageDraw.Draw(img)
    d.rectangle([2, 2, 13, 13], fill=DARK_GRAY)
    for r in range(3):
        for c in range(3):
            img.putpixel((4 + c * 3, 4 + r * 3), CYAN if (r + c) % 2 == 0 else WHITE)
    return img


def main():
    """Paint the main UI sprite."""
    make_panel_bg()
    make_search_bar(hover=False)
    make_search_bar(hover=True)
    make_scroll_track()
    make_scroll_thumb()
    make_slot(18, hover=False).save(UI_DIR / "rs_slot.png")
    make_slot(18, hover=True).save(UI_DIR / "rs_slot_hover.png")
    make_slot(26, hover=False).save(UI_DIR / "rs_slot_large.png")
    make_slot(26, hover=True).save(UI_DIR / "rs_slot_large_hover.png")
    make_sidebar_btn(hover=False).save(UI_DIR / "rs_sidebar_btn.png")
    make_sidebar_btn(hover=True).save(UI_DIR / "rs_sidebar_btn_hover.png")
    make_craft_arrow().save(UI_DIR / "rs_craft_arrow.png")
    make_clear_x(hover=False).save(UI_DIR / "rs_clear_x.png")
    make_clear_x(hover=True).save(UI_DIR / "rs_clear_x_hover.png")

    icons = {
        "rs_btn_redstone": icon_redstone(),
        "rs_btn_list": icon_list_type(),
        "rs_btn_search_mode": icon_search_mode(),
        "rs_btn_sort_count": icon_sort_count(),
        "rs_btn_sort_name": icon_sort_name(),
        "rs_btn_sort_mod": icon_sort_mod(),
        "rs_btn_dir_desc": icon_arrow("down"),
        "rs_btn_dir_asc": icon_arrow("up"),
        "rs_btn_deposit": icon_deposit(),
        "rs_btn_craft": icon_craft(),
        "rs_btn_fluid": icon_fluid(),
        "rs_btn_grid_tab": icon_grid_tab(),
        "rs_modded_item": icon_modded_item(),
        "rs_btn_empty": Image.new("RGBA", (16, 16), TRANSPARENT),
    }
    for name, img in icons.items():
        img.save(UI_DIR / f"{name}.png")

    print(f"Generated Java-accurate RS UI textures and {len(icons)} icons.")


if __name__ == "__main__":
    main()
