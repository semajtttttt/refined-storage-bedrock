#!/usr/bin/env python3
"""Generate 16x16 pixel-art textures and pack icons for Refined Storage Bedrock."""

from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
RP = ROOT / "RefinedStorage_RP"
BP = ROOT / "RefinedStorage_BP"
BLOCK_TEX_DIR = RP / "textures" / "blocks"
ITEM_TEX_DIR = RP / "textures" / "items"

BLOCK_TEX_DIR.mkdir(parents=True, exist_ok=True)
ITEM_TEX_DIR.mkdir(parents=True, exist_ok=True)

# Classic Refined Storage palette
BG_DARK = (38, 42, 48, 255)
FRAME_OUTER = (64, 70, 80, 255)
FRAME_INNER = (92, 100, 112, 255)
PANEL = (48, 53, 61, 255)
BOLT = (130, 138, 150, 255)
CYAN = (0, 215, 255, 255)
CYAN_DIM = (0, 130, 165, 255)
BLUE = (40, 135, 255, 255)
BLUE_LIGHT = (110, 195, 255, 255)
GREEN = (60, 220, 110, 255)
AMBER = (245, 165, 45, 255)
PURPLE = (185, 85, 245, 255)
GOLD = (250, 210, 55, 255)
RED = (235, 65, 65, 255)
WHITE = (235, 242, 248, 255)
TRANSPARENT = (0, 0, 0, 0)


def new_tile(bg=PANEL):
    """Paint the tile texture (16x16)."""
    return Image.new("RGBA", (16, 16), bg)


def draw_casing_base(img):
    """Draw the shared metallic Refined Storage machine casing frame."""
    d = ImageDraw.Draw(img)
    d.rectangle([0, 0, 15, 15], fill=FRAME_OUTER)
    d.rectangle([1, 1, 14, 14], fill=FRAME_INNER)
    d.rectangle([2, 2, 13, 13], fill=PANEL)
    # Corner rivets
    for x, y in [(1, 1), (14, 1), (1, 14), (14, 14)]:
        img.putpixel((x, y), BOLT)
    return img


def make_machine_casing():
    """Paint the machine casing texture (16x16)."""
    img = draw_casing_base(new_tile())
    d = ImageDraw.Draw(img)
    d.rectangle([4, 4, 11, 11], outline=BG_DARK)
    return img


def make_controller_front():
    """Paint the controller front texture (16x16)."""
    img = draw_casing_base(new_tile())
    d = ImageDraw.Draw(img)
    d.rectangle([3, 3, 12, 12], fill=BG_DARK)
    # Glowing cyan circuit cross + diamond core
    d.line([(7, 3), (7, 12)], fill=CYAN_DIM)
    d.line([(8, 3), (8, 12)], fill=CYAN_DIM)
    d.line([(3, 7), (12, 7)], fill=CYAN_DIM)
    d.line([(3, 8), (12, 8)], fill=CYAN_DIM)
    d.rectangle([6, 6, 9, 9], fill=CYAN)
    d.rectangle([7, 7, 8, 8], fill=WHITE)
    return img


def make_controller_side():
    """Paint the controller side texture (16x16)."""
    img = draw_casing_base(new_tile())
    d = ImageDraw.Draw(img)
    d.rectangle([3, 6, 12, 9], fill=BG_DARK)
    d.line([(4, 7), (11, 7)], fill=CYAN)
    d.line([(4, 8), (11, 8)], fill=CYAN_DIM)
    return img


def make_cable():
    """Paint the cable texture (16x16)."""
    img = new_tile(BG_DARK)
    d = ImageDraw.Draw(img)
    d.rectangle([0, 0, 15, 15], outline=FRAME_OUTER)
    d.rectangle([4, 4, 11, 11], fill=FRAME_INNER)
    d.rectangle([6, 0, 9, 15], fill=FRAME_INNER)
    d.rectangle([0, 6, 15, 9], fill=FRAME_INNER)
    d.line([(7, 0), (7, 15)], fill=CYAN)
    d.line([(0, 7), (15, 7)], fill=CYAN)
    d.rectangle([6, 6, 9, 9], fill=CYAN_DIM)
    d.rectangle([7, 7, 8, 8], fill=WHITE)
    return img


def make_cable_geo_tex():
    """UV sheet for geometry.rs_cable: [0,0] shaft 4x4, [4,0] end-cap 4x4."""
    img = new_tile(TRANSPARENT)
    d = ImageDraw.Draw(img)
    d.rectangle([0, 0, 3, 3], fill=PANEL)
    d.line([(1, 0), (1, 3)], fill=CYAN_DIM)
    d.line([(2, 0), (2, 3)], fill=FRAME_INNER)
    d.rectangle([4, 0, 7, 3], fill=FRAME_INNER)
    d.rectangle([5, 1, 6, 2], fill=BG_DARK)
    return img


def make_io_geo_tex(front_img):
    """UV sheet for geometry.rs_io: shaft + caps + a 10x10 plate face at [6,0]."""
    img = make_cable_geo_tex()
    plate = front_img.resize((10, 10), Image.NEAREST) if front_img else Image.new("RGBA", (10, 10), PANEL)
    img.paste(plate, (6, 0))
    return img


def make_disk_drive_front():
    """Paint the disk drive front texture (16x16)."""
    img = draw_casing_base(new_tile())
    d = ImageDraw.Draw(img)
    d.rectangle([3, 2, 12, 13], fill=BG_DARK)
    # 8 drive slots (2 columns x 4 rows) with cyan/green LEDs
    for row in range(4):
        y = 3 + row * 3
        for col in range(2):
            x = 4 + col * 5
            d.rectangle([x, y, x + 3, y + 1], fill=FRAME_OUTER)
            img.putpixel((x + 3, y), GREEN if (row + col) % 2 == 0 else CYAN)
    return img


def make_grid_front(accent=CYAN, crafting=False, fluid=False):
    """Paint the grid front texture (16x16)."""
    img = draw_casing_base(new_tile())
    d = ImageDraw.Draw(img)
    d.rectangle([3, 3, 12, 12], fill=(16, 26, 36, 255))
    d.rectangle([3, 3, 12, 4], fill=accent)
    if crafting:
        # 3x3 crafting matrix in lower-left + arrow
        for r in range(3):
            for c in range(3):
                img.putpixel((4 + c * 2, 6 + r * 2), WHITE)
        d.rectangle([10, 8, 11, 9], fill=AMBER)
    elif fluid:
        # Fluid wave bars
        d.rectangle([4, 9, 11, 11], fill=BLUE)
        d.rectangle([4, 7, 11, 8], fill=BLUE_LIGHT)
        img.putpixel((7, 6), WHITE)
        img.putpixel((8, 6), WHITE)
    else:
        # Storage item grid rows
        for r in range(3):
            for c in range(4):
                color = CYAN if (r + c) % 2 == 0 else WHITE
                img.putpixel((4 + c * 2, 6 + r * 2), color)
    return img


def make_io_front(ring_color, center_color, droplet=False):
    """Paint the io front texture (16x16)."""
    img = draw_casing_base(new_tile())
    d = ImageDraw.Draw(img)
    d.rectangle([3, 3, 12, 12], fill=BG_DARK)
    d.rectangle([4, 4, 11, 11], outline=ring_color)
    d.rectangle([5, 5, 10, 10], outline=ring_color)
    d.rectangle([6, 6, 9, 9], fill=center_color)
    if droplet:
        img.putpixel((7, 5), BLUE_LIGHT)
        img.putpixel((8, 5), BLUE_LIGHT)
    return img


def make_disk_item(tier_color, fluid=False):
    """Paint the disk item texture (16x16)."""
    img = new_tile(TRANSPARENT)
    d = ImageDraw.Draw(img)
    # Cartridge silhouette
    d.rectangle([3, 2, 12, 13], fill=FRAME_OUTER)
    d.rectangle([4, 3, 11, 12], fill=PANEL)
    # Top label stripe
    d.rectangle([4, 3, 11, 5], fill=tier_color)
    # Center emblem
    if fluid:
        d.rectangle([6, 8, 9, 11], fill=BLUE)
        d.rectangle([7, 7, 8, 10], fill=BLUE_LIGHT)
    else:
        d.rectangle([5, 7, 10, 10], fill=BG_DARK)
        d.rectangle([6, 8, 9, 9], fill=tier_color)
    # Gold contact pins at bottom
    for x in (5, 7, 9, 11):
        img.putpixel((x, 13), GOLD)
    return img


def make_part_item(tier_color, fluid=False):
    """Paint the part item texture (16x16)."""
    img = new_tile(TRANSPARENT)
    d = ImageDraw.Draw(img)
    d.rectangle([4, 4, 11, 11], fill=FRAME_OUTER)
    d.rectangle([5, 5, 10, 10], fill=tier_color)
    d.rectangle([6, 6, 9, 9], fill=BLUE_LIGHT if fluid else WHITE)
    for x in (5, 7, 9):
        img.putpixel((x, 3), GOLD)
        img.putpixel((x, 12), GOLD)
    return img


def make_ingot_item(base_color, shine_color):
    """Paint the ingot item texture (16x16)."""
    img = new_tile(TRANSPARENT)
    d = ImageDraw.Draw(img)
    d.polygon([(3, 10), (6, 5), (12, 5), (13, 8), (10, 11), (4, 11)], fill=base_color)
    d.line([(6, 6), (11, 6)], fill=shine_color)
    d.line([(5, 9), (9, 9)], fill=FRAME_INNER)
    return img


def make_processor_item(core_color):
    """Paint the processor item texture (16x16)."""
    img = new_tile(TRANSPARENT)
    d = ImageDraw.Draw(img)
    d.rectangle([3, 3, 12, 12], fill=(40, 95, 55, 255))
    d.rectangle([5, 5, 10, 10], fill=core_color)
    d.rectangle([6, 6, 9, 9], fill=BG_DARK)
    for i in (4, 7, 10):
        img.putpixel((i, 2), GOLD)
        img.putpixel((i, 13), GOLD)
        img.putpixel((2, i), GOLD)
        img.putpixel((13, i), GOLD)
    return img


def make_core_item(color):
    """Paint the core item texture (16x16)."""
    img = new_tile(TRANSPARENT)
    d = ImageDraw.Draw(img)
    d.polygon([(8, 2), (13, 8), (8, 13), (3, 8)], fill=color)
    d.polygon([(8, 4), (11, 8), (8, 11), (5, 8)], fill=WHITE)
    return img


def make_wrench_item():
    """Paint the wrench item texture (16x16)."""
    img = new_tile(TRANSPARENT)
    d = ImageDraw.Draw(img)
    for i in range(6):
        d.rectangle([3 + i, 12 - i, 4 + i, 13 - i], fill=FRAME_INNER)
    d.rectangle([8, 3, 13, 7], fill=CYAN)
    d.rectangle([10, 4, 12, 5], fill=TRANSPARENT)
    return img


def make_wireless_grid_item(screen=CYAN, crafting=False):
    """Paint the wireless grid item texture (16x16)."""
    img = new_tile(TRANSPARENT)
    d = ImageDraw.Draw(img)
    d.rectangle([3, 2, 12, 14], fill=FRAME_OUTER)
    d.rectangle([4, 3, 11, 10], fill=(16, 26, 36, 255))
    d.rectangle([5, 4, 10, 5], fill=screen)
    if crafting:
        # 3x3 crafting dots + amber output
        for r in range(2):
            for c in range(3):
                img.putpixel((5 + c * 2, 7 + r * 2), WHITE)
        img.putpixel((10, 9), AMBER)
    else:
        d.rectangle([5, 7, 7, 9], fill=WHITE)
        d.rectangle([8, 7, 10, 9], fill=CYAN_DIM)
    # Antenna
    d.line([(10, 0), (10, 2)], fill=screen)
    img.putpixel((10, 0), WHITE)
    # Bottom buttons
    img.putpixel((5, 12), GREEN)
    img.putpixel((8, 12), CYAN)
    img.putpixel((10, 12), AMBER)
    return img


def make_crafter_front():
    """Paint the crafter front texture (16x16)."""
    img = draw_casing_base(new_tile())
    d = ImageDraw.Draw(img)
    d.rectangle([3, 3, 12, 12], fill=(16, 26, 36, 255))
    d.rectangle([3, 3, 12, 4], fill=GREEN)
    # 3x3 pattern dots on the left + amber arrow to an output cell
    for r in range(3):
        for c in range(3):
            img.putpixel((4 + c * 2, 6 + r * 2), WHITE)
    d.line([(10, 8), (11, 8)], fill=AMBER)
    img.putpixel((11, 7), AMBER)
    img.putpixel((11, 9), AMBER)
    return img


def make_pattern_terminal_front():
    """Paint the pattern terminal front texture (16x16)."""
    img = draw_casing_base(new_tile())
    d = ImageDraw.Draw(img)
    d.rectangle([3, 3, 12, 12], fill=(16, 26, 36, 255))
    d.rectangle([3, 3, 12, 4], fill=PURPLE)
    # Paper sheet with a 2x2 mini crafting grid
    d.rectangle([5, 6, 10, 12], fill=WHITE)
    for r in range(2):
        for c in range(2):
            img.putpixel((6 + c * 2, 8 + r * 2), (16, 26, 36, 255))
    d.rectangle([4, 13, 11, 13], fill=AMBER)
    return img


def make_pattern_item():
    """Paint the pattern item texture (16x16)."""
    img = Image.new("RGBA", (16, 16), TRANSPARENT)
    d = ImageDraw.Draw(img)
    d.rectangle([3, 1, 12, 14], fill=(235, 235, 215, 255))
    d.rectangle([3, 1, 12, 1], fill=(205, 205, 185, 255))
    d.rectangle([12, 1, 12, 14], fill=(205, 205, 185, 255))
    for r in range(3):
        for c in range(3):
            img.putpixel((5 + c * 2, 4 + r * 3), (90, 100, 140, 255))
    return img


def make_placer_front(ring_color, arrow_color):
    """Paint the placer front texture (16x16)."""
    img = draw_casing_base(new_tile())
    d = ImageDraw.Draw(img)
    d.rectangle([3, 3, 12, 12], fill=BG_DARK)
    d.rectangle([4, 4, 11, 11], outline=ring_color)
    # Right-pointing arrow = "push block out of this face"
    d.rectangle([5, 7, 8, 8], fill=arrow_color)
    d.polygon([(9, 5), (11, 7), (11, 8), (9, 10)], fill=arrow_color)
    return img


def make_breaker_front():
    """Paint the breaker front texture (16x16)."""
    img = draw_casing_base(new_tile())
    d = ImageDraw.Draw(img)
    d.rectangle([3, 3, 12, 12], fill=BG_DARK)
    d.rectangle([4, 4, 11, 11], outline=RED)
    # Stylized pickaxe: diagonal handle + head bar
    d.line([(6, 11), (10, 5)], fill=FRAME_INNER)
    d.line([(5, 5), (10, 8)], fill=RED)
    img.putpixel((6, 4), RED)
    img.putpixel((11, 9), RED)
    return img


def make_absorber_front():
    """Paint the absorber front texture (16x16)."""
    img = draw_casing_base(new_tile())
    d = ImageDraw.Draw(img)
    d.rectangle([3, 3, 12, 12], fill=BG_DARK)
    d.rectangle([4, 4, 11, 11], outline=BLUE)
    # Inward-funnel shape drinking a droplet
    d.polygon([(5, 5), (10, 5), (8, 8), (8, 10), (7, 10), (7, 8)], fill=BLUE_LIGHT)
    img.putpixel((7, 4), WHITE)
    img.putpixel((8, 4), WHITE)
    return img


def make_ore_texture(deepslate=False):
    """Paint the ore texture texture (16x16)."""
    base = (78, 80, 86, 255) if deepslate else (126, 126, 126, 255)
    noise_dark = (62, 64, 70, 255) if deepslate else (106, 106, 106, 255)
    noise_light = (95, 97, 104, 255) if deepslate else (144, 144, 144, 255)
    img = new_tile(base)
    # Deterministic stone/deepslate speckle
    for y in range(16):
        for x in range(16):
            h = (x * 37 + y * 17) % 11
            if h in (0, 1):
                img.putpixel((x, y), noise_dark)
            elif h == 2:
                img.putpixel((x, y), noise_light)
    # Silvery-dark crystalline silicon flecks
    flecks = [
        (3, 3), (4, 3), (4, 4),
        (10, 2), (11, 2), (11, 3), (12, 3),
        (2, 10), (3, 10), (3, 11),
        (8, 8), (9, 8), (9, 9), (8, 9),
        (12, 11), (13, 11), (12, 12),
        (6, 13), (7, 13),
    ]
    for fx, fy in flecks:
        img.putpixel((fx, fy), (42, 46, 56, 255))
        if fx + 1 < 16 and (fx + fy) % 2 == 0:
            img.putpixel((fx + 1, fy), (185, 200, 215, 255))
    return img


def make_detector_front():
    """Paint the detector front texture (16x16)."""
    img = draw_casing_base(new_tile())
    d = ImageDraw.Draw(img)
    d.rectangle([4, 4, 11, 11], fill=BG_DARK)
    # Red comparator "eye" — lights when powered
    d.rectangle([6, 6, 9, 9], fill=RED)
    d.rectangle([7, 7, 8, 8], fill=WHITE)
    return img


def make_relay_front():
    """Paint the relay front texture (16x16)."""
    img = draw_casing_base(new_tile())
    d = ImageDraw.Draw(img)
    # Two arrows pointing at each other = pass-through
    d.line([(3, 7), (6, 7)], fill=CYAN)
    d.point([(7, 6)], fill=CYAN)
    d.point([(7, 8)], fill=CYAN)
    d.line([(9, 8), (12, 8)], fill=AMBER)
    d.point([(8, 7)], fill=AMBER)
    d.point([(8, 9)], fill=AMBER)
    return img


def make_wireless_transmitter():
    """Paint the wireless transmitter texture (16x16)."""
    img = draw_casing_base(new_tile())
    d = ImageDraw.Draw(img)
    # Antenna mast + broadcast arcs
    d.line([(8, 8), (8, 13)], fill=BOLT, width=1)
    d.point([(8, 7)], fill=CYAN)
    for r in (2, 4):
        d.arc([8 - r, 7 - r, 8 + r, 7 + r], 200, 340, fill=CYAN)
    return img


def make_storage_monitor_front():
    """Paint the storage monitor front texture (16x16)."""
    img = draw_casing_base(new_tile())
    d = ImageDraw.Draw(img)
    d.rectangle([3, 3, 12, 10], fill=BG_DARK)
    # Screen with a level bar
    d.rectangle([4, 8, 11, 9], fill=GREEN)
    d.rectangle([4, 4, 11, 6], outline=CYAN_DIM)
    return img


def make_disk_interface_front():
    """Paint the disk interface front texture (16x16)."""
    img = draw_casing_base(new_tile())
    d = ImageDraw.Draw(img)
    # Two rows of disk slots
    d.rectangle([3, 4, 12, 6], fill=BG_DARK)
    d.rectangle([3, 9, 12, 11], fill=BG_DARK)
    for x in (4, 7, 10):
        d.point([(x, 5)], fill=CYAN_DIM)
        d.point([(x, 10)], fill=AMBER)
    return img


def make_autocrafting_monitor_front():
    """Paint the autocrafting monitor front texture (16x16)."""
    img = make_grid_front(PURPLE, crafting=True)
    return img


def make_autocrafter_manager_front():
    """Paint the autocrafter manager front texture (16x16)."""
    img = draw_casing_base(new_tile())
    d = ImageDraw.Draw(img)
    d.rectangle([3, 3, 12, 12], fill=BG_DARK)
    # Grid of 4 cells = rows of crafters
    for ox, oy in [(4, 4), (8, 4), (4, 8), (8, 8)]:
        d.rectangle([ox, oy, ox + 3, oy + 3], outline=CYAN_DIM)
        d.point([(ox + 1, oy + 1)], fill=GREEN)
    return img


def make_security_manager_front():
    """Paint the security manager front texture (16x16)."""
    img = draw_casing_base(new_tile())
    d = ImageDraw.Draw(img)
    # Padlock icon
    d.rectangle([6, 8, 10, 12], fill=GOLD)
    d.arc([6, 4, 10, 9], 180, 360, fill=BOLT)
    d.point([(8, 10)], fill=BG_DARK)
    return img


def make_network_transmitter():
    """Paint the network transmitter texture (16x16)."""
    img = draw_casing_base(new_tile())
    d = ImageDraw.Draw(img)
    # Outgoing signal waves (purple)
    for r in (2, 4, 6):
        d.arc([8 - r, 8 - r, 8 + r, 8 + r], 200, 340, fill=PURPLE)
    d.point([(8, 8)], fill=WHITE)
    return img


def make_network_receiver():
    """Paint the network receiver texture (16x16)."""
    img = draw_casing_base(new_tile())
    d = ImageDraw.Draw(img)
    # Incoming signal waves (cyan)
    for r in (2, 4, 6):
        d.arc([8 - r, 8 - r, 8 + r, 8 + r], 20, 160, fill=CYAN)
    d.point([(8, 8)], fill=WHITE)
    return img


def make_storage_block(tier_color, fluid=False):
    """Paint the storage block texture (16x16)."""
    img = draw_casing_base(new_tile())
    d = ImageDraw.Draw(img)
    # Big colored capacity square like a placed disk
    d.rectangle([4, 4, 11, 11], fill=BG_DARK)
    d.rectangle([5, 5, 10, 10], fill=tier_color)
    if fluid:
        d.point([(7, 6), (8, 7), (7, 8), (8, 9)], fill=WHITE)
        d.point([(8, 6), (7, 7), (8, 8), (7, 9)], fill=BLUE_LIGHT)
    return img


def make_upgrade_item(stripe_color):
    """Paint the upgrade item texture (16x16)."""
    img = new_tile(TRANSPARENT)
    d = ImageDraw.Draw(img)
    # Microchip body
    d.rectangle([4, 3, 11, 12], fill=(70, 78, 90, 255))
    d.rectangle([5, 4, 10, 11], fill=(46, 51, 60, 255))
    # Pin legs
    for y in (4, 6, 8, 10):
        d.point([(3, y)], fill=BOLT)
        d.point([(12, y)], fill=BOLT)
    # Colored identification stripe
    d.rectangle([5, 9, 10, 11], fill=stripe_color)
    return img


def make_card_item(stripe_color):
    """Paint the card item texture (16x16)."""
    img = new_tile(TRANSPARENT)
    d = ImageDraw.Draw(img)
    # Card body
    d.rectangle([3, 5, 12, 12], fill=(222, 226, 232, 255))
    d.rectangle([3, 5, 12, 7], fill=stripe_color)
    d.rectangle([4, 9, 8, 10], fill=(160, 168, 178, 255))
    return img


def make_pack_icon():
    """Paint the pack icon texture (16x16)."""
    base = make_controller_front()
    return base.resize((128, 128), Image.Resampling.NEAREST)


def main():
    """Paint the main texture (16x16)."""
    block_textures = {
        "rs_machine_casing": make_machine_casing(),
        "rs_controller_front": make_controller_front(),
        "rs_controller_side": make_controller_side(),
        "rs_cable": make_cable(),
        "rs_cable_geo": make_cable_geo_tex(),
        "rs_importer_geo": make_io_geo_tex(make_io_front(AMBER, BG_DARK)),
        "rs_exporter_geo": make_io_geo_tex(make_io_front(GREEN, CYAN_DIM)),
        "rs_fluid_importer_geo": make_io_geo_tex(make_io_front(BLUE, BG_DARK, droplet=True)),
        "rs_fluid_exporter_geo": make_io_geo_tex(make_io_front(BLUE_LIGHT, BLUE, droplet=True)),
        "rs_external_storage_geo": make_io_geo_tex(make_io_front(PURPLE, WHITE)),
        "rs_disk_drive_front": make_disk_drive_front(),
        "rs_grid_front": make_grid_front(CYAN),
        "rs_crafting_grid_front": make_grid_front(GREEN, crafting=True),
        "rs_fluid_grid_front": make_grid_front(BLUE_LIGHT, fluid=True),
        "rs_importer_front": make_io_front(AMBER, BG_DARK),
        "rs_exporter_front": make_io_front(GREEN, CYAN_DIM),
        "rs_external_storage_front": make_io_front(PURPLE, WHITE),
        "rs_fluid_importer_front": make_io_front(BLUE, BG_DARK, droplet=True),
        "rs_fluid_exporter_front": make_io_front(BLUE_LIGHT, BLUE, droplet=True),
        "rs_interface_front": make_io_front(CYAN, AMBER),
        "rs_crafter_front": make_crafter_front(),
        "rs_block_placer_front": make_placer_front(GREEN, WHITE),
        "rs_fluid_placer_front": make_placer_front(BLUE, BLUE_LIGHT),
        "rs_fluid_absorber_front": make_absorber_front(),
        "rs_block_breaker_front": make_breaker_front(),
        "rs_pattern_terminal_front": make_pattern_terminal_front(),
        "rs_detector_front": make_detector_front(),
        "rs_relay_front": make_relay_front(),
        "rs_wireless_transmitter": make_wireless_transmitter(),
        "rs_storage_monitor_front": make_storage_monitor_front(),
        "rs_disk_interface_front": make_disk_interface_front(),
        "rs_autocrafting_monitor_front": make_autocrafting_monitor_front(),
        "rs_autocrafter_manager_front": make_autocrafter_manager_front(),
        "rs_security_manager_front": make_security_manager_front(),
        "rs_network_transmitter": make_network_transmitter(),
        "rs_network_receiver": make_network_receiver(),
        "rs_storage_block_1k": make_storage_block(GREEN),
        "rs_storage_block_4k": make_storage_block(BLUE),
        "rs_storage_block_16k": make_storage_block(PURPLE),
        "rs_storage_block_64k": make_storage_block(GOLD),
        "rs_storage_block_creative": make_storage_block(CYAN),
        "rs_fluid_storage_block_64k": make_storage_block(GREEN, fluid=True),
        "rs_fluid_storage_block_256k": make_storage_block(BLUE, fluid=True),
        "rs_fluid_storage_block_1024k": make_storage_block(PURPLE, fluid=True),
        "rs_fluid_storage_block_4096k": make_storage_block(AMBER, fluid=True),
        "rs_fluid_storage_block_creative": make_storage_block(BLUE_LIGHT, fluid=True),
        "rs_silicon_ore": make_ore_texture(deepslate=False),
        "rs_deepslate_silicon_ore": make_ore_texture(deepslate=True),
    }

    for name, img in block_textures.items():
        img.save(BLOCK_TEX_DIR / f"{name}.png")

    item_textures = {
        "rs_1k_storage_disk": make_disk_item(GREEN),
        "rs_4k_storage_disk": make_disk_item(BLUE),
        "rs_16k_storage_disk": make_disk_item(PURPLE),
        "rs_64k_storage_disk": make_disk_item(GOLD),
        "rs_creative_storage_disk": make_disk_item(CYAN),
        "rs_64k_fluid_storage_disk": make_disk_item(GREEN, fluid=True),
        "rs_256k_fluid_storage_disk": make_disk_item(BLUE, fluid=True),
        "rs_1024k_fluid_storage_disk": make_disk_item(PURPLE, fluid=True),
        "rs_4096k_fluid_storage_disk": make_disk_item(AMBER, fluid=True),
        "rs_creative_fluid_storage_disk": make_disk_item(BLUE_LIGHT, fluid=True),
        "rs_1k_storage_part": make_part_item(GREEN),
        "rs_4k_storage_part": make_part_item(BLUE),
        "rs_16k_storage_part": make_part_item(PURPLE),
        "rs_64k_storage_part": make_part_item(GOLD),
        "rs_64k_fluid_storage_part": make_part_item(GREEN, fluid=True),
        "rs_256k_fluid_storage_part": make_part_item(BLUE, fluid=True),
        "rs_1024k_fluid_storage_part": make_part_item(PURPLE, fluid=True),
        "rs_4096k_fluid_storage_part": make_part_item(AMBER, fluid=True),
        "rs_quartz_enriched_iron": make_ingot_item((205, 212, 222, 255), WHITE),
        "rs_silicon": make_ingot_item((72, 76, 86, 255), (120, 128, 142, 255)),
        "rs_processor_binding": make_core_item((130, 195, 130, 255)),
        "rs_basic_processor": make_processor_item((200, 205, 215, 255)),
        "rs_improved_processor": make_processor_item(GOLD),
        "rs_advanced_processor": make_processor_item(CYAN),
        "rs_construction_core": make_core_item(GREEN),
        "rs_destruction_core": make_core_item(RED),
        "rs_storage_housing": make_disk_item(FRAME_INNER),
        "rs_wrench": make_wrench_item(),
        "rs_wireless_grid": make_wireless_grid_item(),
        "rs_wireless_crafting_grid": make_wireless_grid_item(GREEN, crafting=True),
        "rs_wireless_autocrafting_monitor": make_wireless_grid_item(PURPLE),
        "rs_creative_wireless_grid": make_wireless_grid_item(GOLD),
        "rs_creative_wireless_crafting_grid": make_wireless_grid_item(GOLD, crafting=True),
        "rs_creative_wireless_autocrafting_monitor": make_wireless_grid_item(GOLD),
        "rs_pattern": make_pattern_item(),
        # Upgrades — color-coded chips
        "rs_upgrade": make_upgrade_item(FRAME_INNER),
        "rs_speed_upgrade": make_upgrade_item(AMBER),
        "rs_stack_upgrade": make_upgrade_item(BLUE),
        "rs_range_upgrade": make_upgrade_item(CYAN),
        "rs_creative_range_upgrade": make_upgrade_item(GOLD),
        "rs_autocrafting_upgrade": make_upgrade_item(PURPLE),
        "rs_regulator_upgrade": make_upgrade_item(RED),
        "rs_fortune_upgrade": make_upgrade_item(CYAN),
        "rs_silk_touch_upgrade": make_upgrade_item(WHITE),
        # Cards
        "rs_network_card": make_card_item(CYAN),
        "rs_security_card": make_card_item(RED),
        "rs_fallback_security_card": make_card_item(AMBER),
        "rs_configuration_card": make_card_item(GREEN),
    }

    for name, img in item_textures.items():
        img.save(ITEM_TEX_DIR / f"{name}.png")

    icon = make_pack_icon()
    icon.save(BP / "pack_icon.png")
    icon.save(RP / "pack_icon.png")

    print(f"Generated {len(block_textures)} block textures, {len(item_textures)} item textures, and pack icons.")


if __name__ == "__main__":
    main()
