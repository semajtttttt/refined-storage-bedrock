#!/usr/bin/env python3
"""Generate shaded pixel-art textures for all packs.

Style: Minecraft-like 16x16 — beveled casing frame, inset dark panel,
outlined emblem glyphs (ASCII masks), 5-tone color ramps, light noise.
"""
import json, os, random
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
random.seed(7)

# ---------- palette helpers ----------
def shade(c, f):
    """Scale an RGB tuple by factor f (clamped 0-255)."""
    return tuple(max(0, min(255, int(v * f))) for v in c)

def ramp(c):
    """8-step shade ramp from a base color, darkest to lightest."""
    return {
        "dd": shade(c, 0.45), "d": shade(c, 0.70), "b": c,
        "l": shade(c, 1.25), "ll": shade(c, 1.5),
    }

def sprite():
    """New transparent 16x16 RGBA canvas."""
    return Image.new("RGBA", (16, 16), (0, 0, 0, 0))

def px(im, x, y, c):
    """Set one pixel if the coordinate is inside the image."""
    if 0 <= x < 16 and 0 <= y < 16:
        im.putpixel((x, y), c + (255,) if len(c) == 3 else c)

def rect(im, x0, y0, x1, y1, c):
    """Fill an inclusive pixel rectangle with a color."""
    for y in range(y0, y1):
        for x in range(x0, x1):
            px(im, x, y, c)

def mask(im, art, x0, y0, pal):
    """Stamp an ASCII-art glyph: each non-space char maps to a palette color."""
    """Draw ASCII glyph. pal maps char -> rgb; '.'/' ' = transparent."""
    for y, row in enumerate(art):
        for x, ch in enumerate(row):
            c = pal.get(ch)
            if c is not None:
                px(im, x0 + x, y0 + y, c)

def outline(im, color):
    """Add a 1px dark outline around every opaque pixel."""
    """Add a 1px dark outline around all opaque pixels."""
    src = im.copy().load()
    for y in range(16):
        for x in range(16):
            if src[x, y][3] == 0:
                for dx, dy in ((1,0),(-1,0),(0,1),(0,-1)):
                    nx, ny = x + dx, y + dy
                    if 0 <= nx < 16 and 0 <= ny < 16 and src[nx, ny][3] > 0:
                        px(im, x, y, color)
                        break

def noise(im, cols, chance=0.06):
    """Scatter darker/lighter flecks for texture grain."""
    for y in range(16):
        for x in range(16):
            if random.random() < chance:
                px(im, x, y, random.choice(cols))

# ---------- base textures ----------
def casing(path, base=(52, 55, 62)):
    """Machine casing tile: dark metal body + beveled edges."""
    """Beveled machine casing: dark frame, lit top-left, bolts, noise."""
    im = sprite()
    p = ramp(base)
    rect(im, 0, 0, 16, 16, p["d"])                 # outer frame
    rect(im, 1, 1, 15, 15, p["dd"])                # dark lip
    rect(im, 2, 2, 14, 14, p["b"])                 # face
    for y in range(2, 14):                          # subtle vertical gradient
        f = 1.0 + (y - 8) * 0.012
        for x in range(2, 14):
            px(im, x, y, shade(p["b"], f))
    for x, y in [(1,1),(14,1),(1,14),(14,14)]:      # corner bolts
        px(im, x, y, p["l"])
    for x in range(2, 14):                          # top edge light
        px(im, x, 2, p["l"])
    for y in range(2, 14): px(im, 2, y, p["l"])
    for x in range(2, 14): px(im, x, 13, p["dd"])   # bottom shadow
    noise(im, [p["d"], p["l"]], 0.04)
    im.save(path)

def face_panel(im, tone=(30, 32, 38)):
    """Inset front-face panel rectangle on a machine tile."""
    """Dark inset panel inside a casing frame."""
    p = ramp(tone)
    rect(im, 3, 3, 13, 13, p["d"])
    rect(im, 4, 4, 12, 12, p["b"])
    for x in range(4, 12): px(im, x, 4, p["dd"])
    for x in range(4, 12): px(im, x, 11, p["l"])

def front(path, glyph_art, accent, tone=(30, 32, 38), glyph_off=(3, 3)):
    """Compose a machine-front texture: casing + panel + glyph + accent."""
    """Machine front: casing + inset panel + outlined emblem."""
    im = sprite()
    casing_img = Image.new("RGBA", (16, 16), (0,0,0,0))
    p = ramp((52, 55, 62))
    rect(casing_img, 0, 0, 16, 16, p["d"])
    rect(casing_img, 1, 1, 15, 15, p["dd"])
    rect(casing_img, 2, 2, 14, 14, p["b"])
    for x, y in [(1,1),(14,1),(1,14),(14,14)]:
        px(casing_img, x, y, p["l"])
    im = casing_img
    face_panel(im, tone)
    # drop shadow then glyph
    a = ramp(accent)
    pal = {"#": a["b"], "o": a["d"], "*": a["l"], "+": a["dd"], ".": None, " ": None}
    gx, gy = glyph_off
    shadow = sprite()
    mask(shadow, glyph_art, gx + 1, gy + 1, {"#": (15, 16, 20), "o": (15,16,20), "*": (15,16,20), "+": (15,16,20)})
    im.paste(shadow, (0, 0), shadow)
    mask(im, glyph_art, gx, gy, pal)
    im.save(path)

B = "RefinedStorage_RP/textures/blocks"
I = "RefinedStorage_RP/textures/items"
M = "MysticalAgriculture_RP/textures"
O = "Orchard_RP/textures"

# ---------- machine front glyphs (10x10 ASCII) ----------
ARROW_IN = ["          ", "    ##    ", "    ##    ", "    ##    ", " ## ## ## ",
            "  #####   ", "   ###    ", "    #     ", "          ", "          "]
ARROW_OUT = ["          ", "    #     ", "   ###    ", "  #####   ", " ## ## ## ",
             "    ##    ", "    ##    ", "    ##    ", "          ", "          "]
CHEST = ["          ", " ######## ", " ##  ##  #", " ######## ", " #   #    #",
         " #   #    #", " ######## ", "          ", "          ", "          "]
DROPLETS_UP = ["   #      ", "   #      ", "  ###     ", "   #      ", " #  #  #  ",
               "          ", "  #  #    ", " #    #   ", "          ", "          "]
DROPLET = ["          ", "    ##    ", "   ####   ", "   ####   ", "  ######  ",
           "  ######  ", "   ####   ", "    ##    ", "          ", "          "]
DROP_ARROW_IN = ["    ##    ", "   ####   ", "  ######  ", "  ######  ", "   ####   ",
                 "    ##    ", "   ###    ", "    #     ", "          ", "          "]
DROP_ARROW_OUT = ["    #     ", "   ###    ", "  #####   ", "    ##    ", "   ####   ",
                  "  ######  ", "  ######  ", "   ####   ", "          ", "          "]
SOLAR_GLYPH = [" #  ##  # ", " ######## ", " ######## ", " ######## ", " ######## ",
               " ######## ", " #  ##  # ", "    ##    ", "   ####   ", "          "]
MOON = ["    ####  ", "   ###    ", "  ###     ", "  ###  *  ", "  ###     ",
        "   ###  * ", "    ####  ", "       *  ", "   *      ", "          "]
WINDMILL_GLYPH = ["    ##    ", "    ##    ", "    ##    ", " ## ## ## ", "   ###   ",
                  " ## ## ## ", "    ##    ", "    ##    ", "          ", "          "]
FAN_GLYPH = ["   ##     ", "   ###    ", "    ###   ", "#### ## ##", "#### #### ",
             "   ###    ", "  ###  #  ", " ###      ", " ##       ", "          "]
BLADES = [" #      # ", " ##    ## ", "  ##  ##  ", "   ####   ", "   ####   ",
          "  ##  ##  ", " ##    ## ", " #      # ", "          ", "          "]
ARROWS_BELT = ["          ", " #   #   #", " ## ### ##", " #########", " #   #   #",
               " ## ### ##", " #########", "          ", "          ", "          "]
MAGNET = [" ##    ## ", " ##    ## ", " ##    ## ", " ##    ## ", " ###  ### ",
          "  ######  ", "    ##    ", "    ##    ", "   ####   ", "          "]
UPDOWN = ["    ##    ", "   ####   ", "  ######  ", "    ##    ", "    ##    ",
          "  ######  ", "   ####   ", "    ##    ", "          ", "          "]
PICKAXE = ["   #####  ", "  ##   ## ", " ##     # ", "  #   #   ", "    #  #   ",
           "     # #  ", "      ##  ", "      ##  ", "      #   ", "          "]
COIN = ["  ######  ", " ######## ", " ##  ##  #", " ##  ##  #", " ######## ",
        " ######## ", "  ######  ", "          ", "          ", "          "]
RECYCLE = ["   ###    ", "  ##  #   ", " ##    ## ", " ##   ##  ", "   ###    ",
           "  ## ##   ", " #   ##   ", "   ##     ", "          ", "          "]
BARS = ["          ", "        # ", "     #  # ", "  #  #  # ", "  #  #  # ",
        "  #  #  # ", " #########", "          ", "          ", "          "]
WHEAT = ["    ##    ", "   #  #   ", "    ##    ", "   #  #   ", "    ##    ",
         "    ##    ", "   #  #   ", "    ##    ", "    ##    ", "          "]
SAPLING_GLYPH = ["    ##    ", "   ####   ", "  ######  ", "   ####   ", "    ##    ",
                 "    ##    ", "    ##    ", "   ####   ", "          ", "          "]
ANIMAL = [" ##    ## ", " ###  ### ", " ######## ", "  ######  ", "  # ## #  ",
          "  ######  ", "   ####   ", "          ", "          ", "          "]
SKULL = ["  ######  ", " ## ## ## ", " ######## ", " #  ##  # ", "  ######  ",
         "   ####   ", "   #  #   ", "          ", "          ", "          "]
XP_ORB_DOWN = ["   ####   ", "  #  #  # ", "   ####   ", "          ", "    ##    ",
               "  ######  ", "   ####   ", "    ##    ", "          ", "          "]
XP_ORB_UP = ["    ##    ", "   ####   ", "  ######  ", "    ##    ", "          ",
             "   ####   ", "  #  #  # ", "   ####   ", "          ", "          "]
GRID3 = [" ### ###  ", " # # # #  ", " ### ###  ", "          ", " ### ###  ",
         " # # # #  ", " ### ###  ", "          ", "          ", "          "]
SCREEN = [" ######## ", " #      # ", " #  ##  # ", " #      # ", " ######## ",
          "    ##    ", "   ####   ", "          ", "          ", "          "]
DISK_SLOT = [" ######## ", " #      # ", " #  #   # ", " ######## ", " ######## ",
             "        # ", " ######## ", "          ", "          ", "          "]
FLAME = ["    ##    ", "   ###    ", "   ####   ", "  ## ###  ", " ## ###   ",
         "  #####   ", "   ###    ", "   ##     ", "          ", "          "]
ANVIL_GLYPH = [" #########", "  ######  ", "    ##    ", "    ##    ", "  ######  ",
               " ######## ", "          ", "          ", "          ", "          "]
SPARKLE = ["    #     ", "   ###    ", " ######## ", "   ###    ", "    #     ",
           "      #   ", "     #    ", "          ", "          ", "          "]
LOCK = ["   ####   ", "  ##  ##  ", "  ##  ##  ", " ######## ", " ##  ##  #",
        " ##  ##  #", " ######## ", "          ", "          ", "          "]
WAVES = ["    #     ", "   # #    ", "  # # #   ", " # # # #  ", "  # # #   ",
         "   # #    ", "    #     ", "          ", "          ", "          "]
ANTENNA = ["    ##    ", "    ##    ", "   ####   ", "    ##    ", " #  ##  # ",
           "    ##    ", " ######## ", "          ", "          ", "          "]
EYE = ["   ####   ", " ## ## ## ", " # #  # # ", " ## ## ## ", "   ####   ",
       "          ", "          ", "          ", "          ", "          "]
SWAP = [" ##     ##", " ###  ####", " #########", " ###  ####", " ##     ##",
        " ##     ##", " ###  ####", " #########", " ###  ####", "          "]
PISTON = [" ######## ", " # #  # # ", " ######## ", " ######## ", "   ####   ",
          "   ####   ", " ######## ", "          ", "          ", "          "]
DRILL = ["     ##   ", "    ###   ", "   ####   ", "  ## ##   ", " ## ## #  ",
         "  # ##    ", "   ##     ", "  ##      ", "          ", "          "]
CPU = [" #  ##  # ", " ######## ", " # ## # # ", " #  ##  # ", " # ## # # ",
        " ######## ", " #  ##  # ", "          ", "          ", "          "]

FRONTS = {
    "rs_absorber_front": (MAGNET, (90, 210, 230)),
    "rs_fluid_absorber_front": (MAGNET, (60, 130, 220)),
    "rs_fan_front": (FAN_GLYPH, (150, 210, 235)),
    "rs_conveyor_front": (ARROWS_BELT, (200, 200, 205)),
    "rs_grinder_front": (BLADES, (230, 80, 70)),
    "rs_elevator_front": (UPDOWN, (235, 235, 240)),
    "rs_quarry_front": (PICKAXE, (235, 160, 60)),
    "rs_vending_front": (COIN, (250, 210, 80)),
    "rs_recycler_front": (RECYCLE, (110, 200, 110)),
    "rs_stockboard_front": (BARS, (120, 220, 120)),
    "rs_farmer_front": (WHEAT, (120, 200, 90)),
    "rs_planter_front": (SAPLING_GLYPH, (120, 200, 90)),
    "rs_rancher_front": (ANIMAL, (220, 190, 150)),
    "rs_solar_front": (SOLAR_GLYPH, (60, 110, 200)),
    "rs_solar2_front": (SOLAR_GLYPH, (80, 140, 220)),
    "rs_solar3_front": (SOLAR_GLYPH, (110, 170, 245)),
    "rs_lunar_front": (MOON, (200, 200, 220)),
    "rs_lunar2_front": (MOON, (220, 220, 240)),
    "rs_lunar3_front": (MOON, (240, 240, 250)),
    "rs_windmill_front": (WINDMILL_GLYPH, (215, 215, 220)),
    "rs_windmill2_front": (WINDMILL_GLYPH, (230, 230, 235)),
    "rs_windmill3_front": (WINDMILL_GLYPH, (245, 245, 250)),
    "rs_xpdrain_front": (XP_ORB_DOWN, (110, 230, 120)),
    "rs_xpshower_front": (XP_ORB_UP, (110, 230, 120)),
    "rs_importer_front": (ARROW_IN, (235, 160, 50)),
    "rs_exporter_front": (ARROW_OUT, (235, 160, 50)),
    "rs_fluid_importer_front": (DROP_ARROW_IN, (60, 130, 220)),
    "rs_fluid_exporter_front": (DROP_ARROW_OUT, (60, 130, 220)),
    "rs_fluid_placer_front": (DROPLET, (60, 130, 220)),
    "rs_external_storage_front": (CHEST, (200, 150, 80)),
    "rs_grid_front": (SCREEN, (90, 200, 220)),
    "rs_crafting_grid_front": (GRID3, (235, 160, 60)),
    "rs_fluid_grid_front": (GRID3, (60, 130, 220)),
    "rs_pattern_terminal_front": (GRID3, (170, 110, 230)),
    "rs_disk_drive_front": (DISK_SLOT, (200, 200, 205)),
    "rs_disk_interface_front": (SWAP, (120, 220, 120)),
    "rs_detector_front": (EYE, (230, 90, 80)),
    "rs_crafter_front": (GRID3, (230, 140, 60)),
    "rs_interface_front": (SWAP, (90, 210, 200)),
    "rs_autocrafter_manager_front": (CPU, (235, 160, 60)),
    "rs_autocrafting_monitor_front": (SCREEN, (90, 200, 220)),
    "rs_security_manager_front": (LOCK, (240, 210, 90)),
    "rs_storage_monitor_front": (SCREEN, (90, 200, 220)),
    "rs_block_placer_front": (PISTON, (200, 200, 205)),
    "rs_block_breaker_front": (DRILL, (200, 200, 205)),
    "rs_furnace_front": (FLAME, (235, 130, 40)),
    "rs_smithing_front": (ANVIL_GLYPH, (190, 195, 205)),
    "rs_anvil_front": (ANVIL_GLYPH, (190, 195, 205)),
    "rs_enchanting_front": (SPARKLE, (200, 110, 235)),
    "rs_network_transmitter": (WAVES, (90, 160, 240)),
    "rs_network_receiver": (WAVES, (120, 220, 120)),
    "rs_wireless_transmitter": (ANTENNA, (90, 200, 220)),
    "rs_controller_side": (SCREEN, (90, 200, 220)),
}

def run():
    """Generate all block/machine-face textures."""
    casing(os.path.join(ROOT, B, "rs_machine_casing.png"))
    casing(os.path.join(ROOT, M, "blocks", "ma_machine_casing.png"), (46, 58, 44))
    for name, (art, accent) in FRONTS.items():
        front(os.path.join(ROOT, B, name + ".png"), art, accent)
    # growth accelerator faces: droplet + tier pips
    for i, acc in [(1, (70, 140, 235)), (2, (90, 170, 245)), (3, (120, 200, 255))]:
        art = ["          ", "    ##    ", "   ####   ", "   ####   ",
               "  ######  ", "  ######  ", "   ####   ", "    ##    ",
               " " + "#" * i + " " * (8 - i) + " ", "          "]
        front(os.path.join(ROOT, M, "blocks", f"ma_accel{i}_front.png"), art, acc)
    print("casing +", len(FRONTS), "fronts + 3 accel faces done")



# ================= ITEMS & FARM SPRITES =================
GREEN = (74, 148, 60)
GREEN_D = (52, 110, 45)
GREEN_L = (98, 185, 78)

MA_COLORS = {
    "inferium": (61, 200, 160), "nature": (95, 200, 70), "coal": (42, 42, 48),
    "iron": (202, 192, 178), "gold": (250, 205, 65), "copper": (205, 115, 65),
    "quartz": (230, 225, 215), "diamond": (80, 200, 220), "nether": (168, 48, 58),
    "end": (148, 98, 198), "zombie": (85, 152, 95), "skeleton": (215, 215, 205),
    "spider": (58, 48, 68), "creeper": (85, 185, 85), "slime": (125, 215, 115),
    "enderman": (42, 32, 58), "blaze": (250, 165, 45), "ghast": (235, 225, 215),
    "stone": (140, 140, 148), "redstone": (228, 48, 36), "emerald": (52, 205, 98),
    "lapis": (45, 90, 215), "ocean": (32, 105, 180),
    "glowstone": (245, 208, 95), "bone": (228, 224, 205),
    "dye": (205, 80, 205), "netherite": (92, 72, 66),
    "witch": (90, 60, 120), "drowned": (60, 140, 130), "husk": (190, 160, 105),
    "stray": (170, 190, 200), "wither_skeleton": (55, 55, 60), "magma_cube": (60, 20, 18),
    "phantom": (160, 175, 200), "shulker": (150, 100, 160), "guardian": (230, 140, 70),
    "breeze": (170, 215, 230), "bogged": (150, 120, 90), "warden": (20, 60, 65),
    "hoglin": (140, 95, 70), "zombified_piglin": (190, 140, 120), "wither": (35, 35, 40),
    "ender_dragon": (55, 35, 70), "cow": (150, 105, 75), "pig": (240, 165, 175),
    "sheep": (225, 225, 220), "chicken": (240, 225, 185), "rabbit": (185, 150, 110),
    "squid": (40, 50, 90), "glow_squid": (60, 210, 215), "turtle": (55, 130, 75),
    "bee": (215, 170, 50), "frog": (95, 165, 60), "panda": (90, 90, 95),
    "polar_bear": (200, 225, 235), "iron_golem": (190, 175, 150), "snow_golem": (235, 235, 240),
    "sniffer": (165, 80, 65), "armadillo": (175, 140, 95), "strider": (185, 70, 80),
    "mooshroom": (200, 60, 55), "vindicator": (120, 120, 130), "evoker": (85, 75, 95),
    "pillager": (105, 110, 120),
}
ORCHARD = ["coal", "iron", "gold", "copper", "quartz", "diamond"]


def seed_pod(im, x0, y0, r):
    """Draw a small rounded seed pod at the given origin."""
    """One teardrop seed ~4x5px."""
    px(im, x0+1, y0+0, r["d"]); px(im, x0+2, y0+0, r["d"])
    px(im, x0+0, y0+1, r["d"]); px(im, x0+1, y0+1, r["l"]); px(im, x0+2, y0+1, r["b"]); px(im, x0+3, y0+1, r["d"])
    px(im, x0+0, y0+2, r["d"]); px(im, x0+1, y0+2, r["b"]); px(im, x0+2, y0+2, r["b"]); px(im, x0+3, y0+2, r["d"])
    px(im, x0+1, y0+3, r["d"]); px(im, x0+2, y0+3, r["d"]); px(im, x0+1, y0+4, r["dd"])


def seeds_item(path, col):
    """Seeds item sprite: pods + sprout tinted to `col`."""
    """Cluster of 3 shaded seed pods (vanilla-scatter layout)."""
    im = sprite()
    r = ramp(col)
    seed_pod(im, 6, 3, r)
    seed_pod(im, 3, 8, r)
    seed_pod(im, 9, 9, r)
    outline(im, shade(col, 0.35))
    im.save(path)


def essence_item(path, col):
    """Essence item sprite: faceted shard tinted to `col`."""
    """Faceted essence gem: hexagonal cut, facet lines, sparkle."""
    im = sprite()
    r = ramp(col)
    art = [
        "   o###o    ",
        "  o#llb#do  ",
        " o#lb####do ",
        " o#b#####do ",
        " o#b##d##do ",
        " o#b####ddo ",
        "  o#b##ddo  ",
        "   o#dddo   ",
        "    ooo     ",
    ]
    mask(im, art, 3, 3, {"o": r["dd"], "#": r["b"], "l": r["ll"], "b": r["l"], "d": r["d"]})
    px(im, 6, 4, (255, 255, 255)); px(im, 7, 5, (255, 255, 255))
    px(im, 10, 11, r["l"])
    im.save(path)


def soul_essence_item(path):
    """Soul essence sprite: two-tone wisp."""
    im = sprite()
    art = [
        "    ##      ",
        "   ####     ",
        "  #o##o#    ",
        "  #l##l#    ",
        "  #l####    ",
        "   ####     ",
        "    ##      ",
        "     # #    ",
        "    #  #    ",
        "      #     ",
    ]
    mask(im, art, 3, 3, {"o": (60, 140, 160), "#": (180, 230, 240), "l": (255, 255, 255)})
    im.save(path)


def stalk(im, x, top, h, bud=None, bud_r=None):
    """Draw a crop stalk; optional colored bud on top."""
    """One crop stalk: stem + angled leaf pairs, optional colored head."""
    for y in range(top, top + h):
        px(im, x, y, GREEN_D if (x + y) % 3 else GREEN)
    for ly in range(top + 1, top + h - 1, 3):
        px(im, x - 1, ly + 1, GREEN_L)
        px(im, x + 1, ly, GREEN)
    if bud and bud_r:
        for dx in (-1, 0, 1):
            px(im, x + dx, top - 2, bud_r["d"])
        px(im, x - 1, top - 1, bud_r["b"]); px(im, x, top - 1, bud_r["l"]); px(im, x + 1, top - 1, bud_r["b"])
        px(im, x, top - 3, bud_r["l"])
        px(im, x - 1, top, bud_r["d"]); px(im, x + 1, top, bud_r["d"])


def crop_stage(path, col, stage):
    """Render one crop growth-stage sprite tinted to `col`."""
    im = sprite()
    r = ramp(col)
    stalks = [(4, None), (8, None), (12, None)]
    if stage == 0:
        for x, _ in stalks:
            for y in range(14, 16): px(im, x, y, GREEN)
            px(im, x - 1, 15, GREEN_L); px(im, x + 1, 14, GREEN_L)
    elif stage == 1:
        for x, _ in stalks: stalk(im, x, 10, 6)
    elif stage == 2:
        for x, _ in stalks: stalk(im, x, 6, 10)
        for x, _ in stalks: px(im, x, 5, r["b"])
    else:
        for x, _ in stalks: stalk(im, x, 4, 12, bud=True, bud_r=r)
        for dx in range(-2, 3):  # extra head mass on center stalk
            px(im, 8 + dx, 2, r["b"])
        px(im, 7, 1, r["l"]); px(im, 8, 1, r["ll"]); px(im, 9, 1, r["l"])
    im.save(path)


def acorn_item(path, col):
    """Acorn sprite: cap + nut body tinted to `col`."""
    im = sprite()
    r = ramp(col)
    cap, capd = (122, 82, 46), (80, 52, 30)
    art = [
        "   o####o   ",
        "  o#cccc#o  ",
        " o#ccbccb#o ",
        " o#ccccc#o  ",
        "  o#nnn#o   ",
        "  o#nln#o   ",
        " o#nnnnn#o  ",
        " o#nnnnn#o  ",
        "  o#nnn#o   ",
        "    o#o     ",
    ]
    mask(im, art, 3, 3, {"o": capd, "#": capd, "c": cap, "b": (140, 98, 58),
                         "n": r["b"], "l": r["l"]})
    # nut body uses resource color inside its own outline
    for y in range(16):
        for x in range(16):
            p = im.getpixel((x, y))
            if p[:3] == capd and (x < 7 or x > 10 or y > 5):
                pass
    im.save(path)


def resin_item(path, col):
    """Resin sprite: glossy droplet tinted to `col`."""
    im = sprite()
    r = ramp(col)
    art = [
        "    oo      ",
        "   o##o     ",
        "  o#ll#o    ",
        "  o#lb#o    ",
        " o######o   ",
        " o#####o    ",
        "  o###o     ",
        "   oo       ",
    ]
    mask(im, art, 4, 4, {"o": r["dd"], "#": r["b"], "l": (255, 255, 255), "b": r["l"]})
    im.save(path)


def sapling_item(path, col):
    """Sapling sprite: stem + leaf cluster tinted to `col`."""
    """Oak-sapling silhouette: thin diagonal stem, sparse leaf tufts —
    same shape as vanilla oak sapling, tinted to the resource color."""
    im = sprite()
    r = ramp(col)
    trunk = (96, 66, 38)
    # Vanilla oak sapling shape: stem rises diagonally lower-left to top,
    # leaf clusters hang off the upper half.
    leaf = [
        "      ##    ",
        "     ####   ",
        "    ##D###  ",
        "   ###D#### ",
        "   #######  ",
        "  ##o###D#  ",
        "  #######   ",
        "   #####    ",
        "    ###     ",
    ]
    mask(im, leaf, 2, 1, {"#": r["b"], "D": r["d"], "o": r["l"]})
    # stem
    for i, y in enumerate(range(10, 16)):
        px(im, 8 - i // 2, y, trunk)
    px(im, 8, 9, trunk); px(im, 9, 9, r["d"])
    # leaf highlights
    px(im, 6, 2, r["ll"]); px(im, 7, 2, r["l"]); px(im, 5, 4, r["l"])
    im.save(path)


def leaves_block(path, col):
    """Leaves tile: dense noisy fill tinted to `col`."""
    """Dense leaf tile with veins + speckles."""
    im = sprite()
    r = ramp(col)
    rect(im, 0, 0, 16, 16, r["b"])
    for y in range(16):
        for x in range(16):
            if (x + y * 2) % 7 == 0: px(im, x, y, r["d"])
            elif (x * 3 + y) % 11 == 0: px(im, x, y, r["l"])
    for i in range(16):  # central vein
        px(im, i, i // 2, r["dd"])
        px(im, i, 15 - i // 2, r["dd"])
    noise(im, [r["d"], r["l"], r["dd"]], 0.09)
    im.save(path)


def upgrade_item(path, art, accent):
    """Machine upgrade icon: glyph + accent stripe."""
    """Upgrade item: base plate + accent glyph."""
    im = sprite()
    base = ramp((150, 152, 160))
    rect(im, 3, 4, 13, 12, base["d"])
    rect(im, 4, 5, 12, 11, base["b"])
    for x in range(4, 12): px(im, x, 5, base["l"])
    r = ramp(accent)
    mask(im, art, 4, 3, {"#": r["b"], "*": r["l"], "o": r["dd"]})
    outline(im, shade(accent, 0.35))
    im.save(path)


UPG_ARROW = ["  ##   ", " ####  ", "###### ", "  ##   ", "  ##   ", "  ##   ", "       "]
UPG_RANGE = ["#  #  #", "## ## #", "       ", "# ## ##", "#  #  #", "       ", "       "]
UPG_STAR = ["   #   ", " # ### ", "  ###  ", " ## ## ", "  # #  ", "       ", "       "]
UPG_SILK = ["  #### ", " #    #", "  # #  ", "   #   ", "       ", "       ", "       "]
UPG_SWORD = ["     ##", "    ## ", "## ##  ", " ###   ", "  #    ", "       ", "       "]
UPG_FLAME = ["   ##  ", "  ###  ", "  #### ", " ## ###", "  ###  ", "   #   ", "       "]
UPG_HEAD = ["  #### ", " # ## #", " ######", "  #### ", "  #  # ", "       ", "       "]
UPG_SCRAP = ["  ##   ", " ## #  ", " # ##  ", "  #  # ", "    ## ", "       ", "       "]
UPG_STACK = ["  #### ", " #### #", "#### ##", "# ###  ", "       ", "       ", "       "]
UPG_CRAFT = [" # #   ", "#####  ", " # #   ", "  ###  ", "   #   ", "       ", "       "]
UPG_REG = ["##  ## ", " #  #  ", "###### ", " #  #  ", "##  ## ", "       ", "       "]

UPGRADES = {
    "rs_speed_upgrade": (UPG_ARROW, (235, 200, 60)),
    "rs_range_upgrade": (UPG_RANGE, (90, 200, 220)),
    "rs_fortune_upgrade": (UPG_STAR, (240, 220, 90)),
    "rs_silk_touch_upgrade": (UPG_SILK, (200, 230, 235)),
    "rs_beheading_upgrade": (UPG_SWORD, (230, 90, 80)),
    "rs_burning_upgrade": (UPG_FLAME, (235, 120, 40)),
    "rs_player_kill_upgrade": (UPG_HEAD, (170, 110, 230)),
    "rs_stack_upgrade": (UPG_STACK, (150, 170, 235)),
    "rs_autocrafting_upgrade": (UPG_CRAFT, (230, 140, 60)),
    "rs_regulator_upgrade": (UPG_REG, (200, 200, 80)),
    "rs_scrap": (UPG_SCRAP, (160, 160, 170)),
    "rs_upgrade": (UPG_ARROW, (150, 170, 235)),
    "rs_creative_range_upgrade": (UPG_RANGE, (220, 130, 235)),
}


def run_items():
    """Generate every MA + orchard item/block sprite."""
    for name, col in MA_COLORS.items():
        seeds_item(os.path.join(ROOT, M, "items", f"ma_{name}_seeds.png"), col)
        essence_item(os.path.join(ROOT, M, "items", f"ma_{name}_essence.png"), col)
        for s in range(4):
            crop_stage(os.path.join(ROOT, M, "blocks", f"ma_crop_{name}_{s}.png"), col, s)
    soul_essence_item(os.path.join(ROOT, M, "items", "ma_soul_essence.png"))
    for name in ORCHARD:
        col = MA_COLORS[name]
        acorn_item(os.path.join(ROOT, O, "items", f"orchard_{name}_acorn.png"), col)
        resin_item(os.path.join(ROOT, O, "items", f"orchard_{name}_resin.png"), col)
        sapling_item(os.path.join(ROOT, O, "blocks", f"orchard_sapling_{name}.png"), col)
        leaves_block(os.path.join(ROOT, O, "blocks", f"orchard_leaves_{name}.png"), col)
    for name, (art, col) in UPGRADES.items():
        upgrade_item(os.path.join(ROOT, I, name + ".png"), art, col)
    print("items: seeds/essences/crops/acorns/resins/saplings/leaves/upgrades done")

if __name__ == "__main__":
    run()
    run_items()
