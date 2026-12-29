"""Regenerate Mystical Agriculture crop art from hand-drawn reference sheets.

Reads 5 sheet images from tools/art_src/ (each = 4 growth stages side by side on
dirt cubes, gray background), extracts each plant, and writes:

  blocks/ma_crop_<name>_<0..3>.png   32x32 growth-stage sprites (all 64 crops)
  items/ma_<name>_seeds.png         16x16 seedling icon from stage 0
  items/ma_<name>_essence.png       16x16 crystal-bud icon from stage 1 top
  blocks/ma_bonsai_ma_<name>.png    16x16 bonsai atlas with leafy canopy tile

Base selection per crop:
  - "flower" style: nature (native colors), dye (tinted magenta)
  - native sheet:   saturated crop color within MATCH_DIST of a sheet signature
  - otherwise:      silver gem sheet, luminance-tinted (dark colors lifted)

Run:  python3 tools/gen_plant_art.py
"""
import os, sys
from collections import deque
from PIL import Image

sys.path.insert(0, os.path.dirname(__file__))
from gen_art import MA_COLORS

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "tools", "art_src")
RP = os.path.join(ROOT, "MysticalAgriculture_RP", "textures")
SIZE = 32
MATCH_DIST = 70
MIN_LUM = 95           # lift tint colors darker than this
MIN_SAT = 45           # native match requires this much channel spread

SHEET_SIG = {
    "cyan": (80, 200, 220), "gold": (230, 180, 50),
    "green": (60, 180, 60), "silver": (205, 208, 218),
}
FLOWER_STYLE = {"nature": None, "dye": (205, 80, 205)}
SOUL_COL = (222, 214, 190)


def is_gray(p):
    """Pixel is near-grayscale (background/edge artifact)."""
    r, g, b, a = p
    return a > 0 and max(r, g, b) - min(r, g, b) < 28 and r > 120


def is_dirt(p):
    """Pixel matches the dirt-brown palette."""
    r, g, b, a = p
    return a > 0 and r > g > b and r - g > 8 and g - b > 3 and 18 < r < 205


def extract_stage(im, col):
    """Crop one growth-stage cell out of the source sheet."""
    """Cut one growth-stage plant: strip gray bg + dirt cube, keep connected mass."""
    W, H = im.size
    px = im.load()
    w = W // 4
    l0, r0 = col * w, (col + 1) * w
    y = H - 1
    while y > 0 and sum(1 for x in range(l0, r0) if is_dirt(px[x, y])) < w * 0.35:
        y -= 1
    while y > 0 and sum(1 for x in range(l0, r0) if is_dirt(px[x, y])) >= w * 0.35:
        y -= 1
    dirt_top = y + 1
    bl, br = max(0, l0 - 40), min(W, r0 + 40)
    Ww, Hw = br - bl, dirt_top
    mask = [[False] * Hw for _ in range(Ww)]
    for yy in range(Hw):
        for xx in range(Ww):
            p = px[bl + xx, yy]
            if p[3] > 0 and not is_gray(p) and not (yy > dirt_top - 14 and is_dirt(p)):
                mask[xx][yy] = True
    comp = [[-1] * Hw for _ in range(Ww)]
    sizes = []
    for xx in range(Ww):
        for yy in range(Hw):
            if mask[xx][yy] and comp[xx][yy] < 0:
                cid = len(sizes)
                n = 0
                q = deque([(xx, yy)])
                comp[xx][yy] = cid
                while q:
                    cx, cy = q.popleft()
                    n += 1
                    for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                        nx, ny = cx + dx, cy + dy
                        if 0 <= nx < Ww and 0 <= ny < Hw and mask[nx][ny] and comp[nx][ny] < 0:
                            comp[nx][ny] = cid
                            q.append((nx, ny))
                sizes.append(n)
    keep = set()
    if sizes:
        keep.add(max(range(len(sizes)), key=lambda i: sizes[i]))
    keep.update(i for i, s in enumerate(sizes) if s < 50)
    xs, ys = [], []
    for xx in range(Ww):
        for yy in range(Hw):
            if comp[xx][yy] in keep:
                xs.append(xx)
                ys.append(yy)
    if not xs:
        return None
    xl, xr = max(0, min(xs) - 2), min(Ww, max(xs) + 3)
    yt, yb = max(0, min(ys) - 2), min(Hw, max(ys) + 1)
    out = Image.new("RGBA", (xr - xl, yb - yt), (0, 0, 0, 0))
    op = out.load()
    for yy in range(yt, yb):
        for xx in range(xl, xr):
            if comp[xx][yy] in keep:
                op[xx - xl, yy - yt] = px[bl + xx, yy]
    # strip dirt: rows that are mostly dirt lose them; flood-fill catches the rest
    ow, oh = out.size
    for y in range(oh):
        solid = [op[x, y] for x in range(ow) if op[x, y][3] > 0]
        if solid and sum(1 for p in solid if is_dirt(p)) > len(solid) * 0.6:
            for x in range(ow):
                if is_dirt(op[x, y]):
                    op[x, y] = (0, 0, 0, 0)
    seen = [[False] * oh for _ in range(ow)]
    q = deque()
    for x in range(ow):
        for y in range(oh - 1, max(oh - 5, -1), -1):
            if is_dirt(op[x, y]) and not seen[x][y]:
                seen[x][y] = True
                q.append((x, y))
    while q:
        x, y = q.popleft()
        op[x, y] = (0, 0, 0, 0)
        for dx, dy in ((1, 0), (-1, 0), (0, -1), (0, 1)):
            nx, ny = x + dx, y + dy
            if 0 <= nx < ow and 0 <= ny < oh and not seen[nx][ny] and is_dirt(op[nx][ny]):
                seen[nx][ny] = True
                q.append((nx, ny))
    return out


def to_sprite(img, size=SIZE, center=False):
    """Fit a crop region into a 16x16 sprite (optionally centered)."""
    img = img.copy()
    img.thumbnail((size, size), Image.LANCZOS)
    cv = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    oy = (size - img.height) // 2 if center else size - img.height
    cv.paste(img, ((size - img.width) // 2, oy), img)
    return cv


def lum(c):
    """Luminance of an RGB tuple."""
    return 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]


def lift(col):
    """Lighten a color for highlight pixels."""
    """Raise a dark tint color to MIN_LUM perceived luminance, hue preserved."""
    L = lum(col)
    if L >= MIN_LUM:
        return col
    f = MIN_LUM / max(L, 1)
    return tuple(min(255, int(c * f)) for c in col)


def luminance_tint(img, col):
    """Re-hue sprite pixels toward a color by luminance."""
    px = img.load()
    lums = [0.299 * px[x, y][0] + 0.587 * px[x, y][1] + 0.114 * px[x, y][2]
            for y in range(img.height) for x in range(img.width) if px[x, y][3] > 0]
    if not lums:
        return img
    avg = sum(lums) / len(lums) or 1
    for y in range(img.height):
        for x in range(img.width):
            r, g, b, a = px[x, y]
            if a == 0:
                continue
            L = 0.299 * r + 0.587 * g + 0.114 * b
            f = L / avg
            px[x, y] = (min(255, int(col[0] * f)),
                        min(255, int(col[1] * f)),
                        min(255, int(col[2] * f)), a)
    return img


def pick_style(col):
    """Choose the plant silhouette style for a color name."""
    """-> (base_name, tint_color or None)."""
    if max(col) - min(col) >= MIN_SAT:
        near = min(SHEET_SIG, key=lambda k: sum(
            (SHEET_SIG[k][i] - col[i]) ** 2 for i in range(3)))
        if sum((SHEET_SIG[near][i] - col[i]) ** 2 for i in range(3)) ** 0.5 < MATCH_DIST:
            return near, None
    return "silver", lift(col)


def tight_crop(img):
    """Trim transparent margins and recenter the sprite."""
    px = img.load()
    xs, ys = [], []
    for y in range(img.height):
        for x in range(img.width):
            if px[x, y][3] > 10:
                xs.append(x); ys.append(y)
    if not xs:
        return img
    return img.crop((min(xs), min(ys), max(xs) + 1, max(ys) + 1))


def essence_bud(stage1):
    """Draw the essence bud onto a stage sprite."""
    """The crystal bud = top ~40% of the plant mass (below the sparkles)."""
    px = stage1.load()
    top = min((y for y in range(stage1.height)
               for x in range(stage1.width)
               if px[x, y][3] > 10 and sum(
                   1 for dx in range(-3, 4)
                   if 0 <= x + dx < stage1.width and px[x + dx, y][3] > 10) >= 3),
              default=0)
    band = stage1.crop((0, top, stage1.width, top + int(stage1.height * 0.42)))
    return tight_crop(band)


def leaf_patch(stage3, tile=16):
    """Fill a region with overlapping leaf tiles for canopy texture."""
    """Densest square window of the stage-3 foliage -> canopy tile."""
    w, h = stage3.size
    best, best_n = None, -1
    for oy in range(0, max(h - tile, 1), 2):
        for ox in range(0, max(w - tile, 1), 2):
            n = sum(1 for y in range(oy, oy + tile)
                    for x in range(ox, ox + tile)
                    if stage3.load()[x, y][3] > 40)
            if n > best_n:
                best_n, best = n, (ox, oy)
    if not best:
        return stage3.resize((tile, tile), Image.LANCZOS)
    return stage3.crop((best[0], best[1], best[0] + tile, best[1] + tile))


def gen_bonsai_canopy(path, leaf_img, tint):
    """Generate a bonsai canopy texture for a crop."""
    """Replace the canopy quadrant (bottom-right 8x8) of the bonsai atlas."""
    atlas = Image.open(path).convert("RGBA")
    tile = leaf_patch(leaf_img, 8)
    if tint:
        tile = luminance_tint(tile.copy(), tint)
    atlas.paste(tile, (8, 8), tile)
    atlas.save(path)


def main():
    """Generate all plant sprites from the art_src sheets."""
    # extract the 4 stages of each sheet, downscaled to sprite size
    bases = {}
    for name in list(SHEET_SIG) + ["flower"]:
        sheet = Image.open(os.path.join(SRC, f"crop_{name}.png")).convert("RGBA")
        bases[name] = [to_sprite(extract_stage(sheet, s)) for s in range(4)]

    blocks_dir = os.path.join(RP, "blocks")
    items_dir = os.path.join(RP, "items")
    n = 0
    for crop, col in MA_COLORS.items():
        if crop in FLOWER_STYLE:
            base, tint = "flower", FLOWER_STYLE[crop]
        else:
            base, tint = pick_style(col)
        sprites = bases[base]

        for s in range(4):
            img = sprites[s].copy()
            if tint:
                img = luminance_tint(img, tint)
            img.save(os.path.join(blocks_dir, f"ma_crop_{crop}_{s}.png"))

        seed = tight_crop(sprites[0].copy())
        ess = essence_bud(sprites[1]).copy()
        if tint:
            seed = luminance_tint(seed, tint)
            ess = luminance_tint(ess, tint)
        to_sprite(seed, 16, center=True).save(os.path.join(items_dir, f"ma_{crop}_seeds.png"))
        to_sprite(ess, 16, center=True).save(os.path.join(items_dir, f"ma_{crop}_essence.png"))

        bonsai_path = os.path.join(blocks_dir, f"ma_bonsai_ma_{crop}.png")
        if os.path.exists(bonsai_path):
            gen_bonsai_canopy(bonsai_path, sprites[3], tint)
        n += 1

    # soul essence uses the silver bud too
    ess = essence_bud(bases["silver"][1])
    ess = luminance_tint(ess.copy(), SOUL_COL)
    to_sprite(ess, 16, center=True).save(os.path.join(items_dir, "ma_soul_essence.png"))

    # orchard trees: sapling = tinted sprout, leaves = tinted leaf patch
    odir = os.path.join(ROOT, "Orchard_RP", "textures", "blocks")
    for name in ["coal", "iron", "gold", "copper", "quartz", "diamond"]:
        col = MA_COLORS[name]
        base, tint = pick_style(col)
        sap = tight_crop(bases[base][0].copy())
        leaves = leaf_patch(bases[base][3], 16)
        if tint:
            sap = luminance_tint(sap, tint)
            leaves = luminance_tint(leaves, tint)
        to_sprite(sap, 16).save(os.path.join(odir, f"orchard_sapling_{name}.png"))
        leaves.save(os.path.join(odir, f"orchard_leaves_{name}.png"))

    print(f"generated art for {n} crops + 6 orchard trees")


if __name__ == "__main__":
    main()
