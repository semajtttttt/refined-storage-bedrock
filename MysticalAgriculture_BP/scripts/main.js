/**
 * Mystical Agriculture Bedrock — passive growth accelerators.
 * Accelerators are placed blocks (tracked via a dynamic property); every
 * second each one gives crops in its 9x9 field a tier-scaled growth bump.
 */
import { system, world, ItemStack } from "@minecraft/server";

const RATES = {
  "ma:growth_accelerator_1": 0.04,
  "ma:growth_accelerator_2": 0.10,
  "ma:growth_accelerator_3": 0.20,
};
const KEY = "ma:accelerators";

/** Read the persisted growth-accelerator block list. */
function getAccels() {
  try { return JSON.parse(world.getDynamicProperty(KEY) || "[]"); } catch { return []; }
}
/** Persist the accelerator list. */
function setAccels(list) {
  try { world.setDynamicProperty(KEY, JSON.stringify(list.slice(0, 256))); } catch (e) {}
}
const samePos = (a, dimId, loc) => a.d === dimId && a.x === loc.x && a.y === loc.y && a.z === loc.z;

world.afterEvents.playerPlaceBlock.subscribe((e) => {
  if (!RATES[e.block.typeId]) return;
  const list = getAccels();
  list.push({ d: e.block.dimension.id, ...e.block.location, t: e.block.typeId });
  setAccels(list);
});

world.afterEvents.playerBreakBlock.subscribe((e) => {
  if (!RATES[e.brokenBlockPermutation.type.id]) return;
  setAccels(getAccels().filter((a) => !samePos(a, e.block.dimension.id, e.block.location)));
});

// Lazily register accelerators placed before this pack loaded (or restored
// from older worlds): periodically scan a small radius around each player.
system.runInterval(() => {
  const list = getAccels();
  let dirty = false;
  for (const player of world.getAllPlayers()) {
    const l = player.location;
    const dim = player.dimension;
    for (let dx = -10; dx <= 10; dx++) {
      for (let dy = -4; dy <= 4; dy++) {
        for (let dz = -10; dz <= 10; dz++) {
          let b = null;
          try { b = dim.getBlock({ x: l.x + dx, y: l.y + dy, z: l.z + dz }); } catch (e) { continue; }
          if (!b || !RATES[b.typeId]) continue;
          if (!list.some((a) => samePos(a, dim.id, b.location))) {
            list.push({ d: dim.id, x: b.location.x, y: b.location.y, z: b.location.z, t: b.typeId });
            dirty = true;
          }
        }
      }
    }
  }
  if (dirty) setAccels(list);
}, 200);

system.runInterval(() => {
  const list = getAccels();
  const stale = [];
  for (const a of list) {
    let dim = null;
    try { dim = world.getDimension(a.d); } catch (e) {}
    if (!dim) continue;
    let block = null;
    try { block = dim.getBlock({ x: a.x, y: a.y, z: a.z }); } catch (e) { continue; }
    if (!block || block.typeId !== a.t) { stale.push(a); unhydrate(dim, a); continue; }
    hydrate(dim, a, block);
    tickAccel(dim, a, RATES[a.t]);
  }
  if (stale.length) setAccels(list.filter((a) => !stale.includes(a)));
}, 20);

// Water-source behavior: farmland only hydrates from real minecraft:water in
// the scan band (±4 horizontal, same level to +1). The reliable trick: keep a
// WATERLOGGED vanilla block directly above the accelerator — the water stays
// sealed inside that block (no flooding) and sits inside the hydration band.
// We also attempt to waterlog the accelerator itself in case the engine
// supports it on custom blocks.
const CAP_BLOCKS = new Set(["minecraft:iron_bars", "minecraft:mangrove_roots"]);

/** Mark an accelerator column active (water/root cap above). */
function hydrate(dim, loc, accelBlock) {
  try { if (!accelBlock.isWaterlogged) accelBlock.setWaterlogged(true); } catch (e) {}
  let cap = null;
  try { cap = dim.getBlock({ x: loc.x, y: loc.y + 1, z: loc.z }); } catch (e) { return; }
  if (!cap) return;
  if (cap.isAir) {
    try { cap.setType("minecraft:iron_bars"); } catch (e) { return; }
    try { cap = dim.getBlock({ x: loc.x, y: loc.y + 1, z: loc.z }); } catch (e) { return; }
  }
  if (!cap || !CAP_BLOCKS.has(cap.typeId)) return;
  try { cap.setWaterlogged(true); } catch (e) {}
  let ok = false;
  try { ok = dim.getBlock({ x: loc.x, y: loc.y + 1, z: loc.z }).isWaterlogged; } catch (e) {}
  if (!ok && cap.typeId === "minecraft:iron_bars") {
    try {
      cap.setType("minecraft:mangrove_roots");
      cap = dim.getBlock({ x: loc.x, y: loc.y + 1, z: loc.z });
      cap.setWaterlogged(true);
    } catch (e) {}
  }
}

/** Clear a column's hydration state. */
function unhydrate(dim, loc) {
  try {
    const cap = dim.getBlock({ x: loc.x, y: loc.y + 1, z: loc.z });
    if (cap && CAP_BLOCKS.has(cap.typeId)) cap.setType("minecraft:air");
  } catch (e) {}
}

// Blocks that grow by extending a column rather than an age state — the
// generic bump can't reach them (no numeric growth/age state). cap = max
// column height; dir = growth direction; medium = what the new segment must
// be placed into.
const COLUMN_CROPS = {
  "minecraft:reeds": { cap: 3, dir: 1, medium: "air" },
  "minecraft:cactus": { cap: 3, dir: 1, medium: "air" },
  "minecraft:bamboo": { cap: 15, dir: 1, medium: "air" },
  "minecraft:kelp": { cap: 25, dir: 1, medium: "minecraft:water" },
  "minecraft:cave_vines": { cap: 26, dir: -1, medium: "air" },
  "minecraft:weeping_vines": { cap: 26, dir: -1, medium: "air" },
  "minecraft:twisting_vines": { cap: 26, dir: -1, medium: "air" },
};

// Vanilla trees have no age state either — growth is a structure swap. We
// generate a modest trunk + canopy. h = [min,max] trunk height; quad = needs
// a 2x2 sapling base (dark oak) and gets a 2x2 trunk.
const TREES = {
  "minecraft:oak_sapling": { log: "minecraft:oak_log", leaves: "minecraft:oak_leaves", h: [4, 6] },
  "minecraft:birch_sapling": { log: "minecraft:birch_log", leaves: "minecraft:birch_leaves", h: [5, 7] },
  "minecraft:spruce_sapling": { log: "minecraft:spruce_log", leaves: "minecraft:spruce_leaves", h: [6, 9] },
  "minecraft:jungle_sapling": { log: "minecraft:jungle_log", leaves: "minecraft:jungle_leaves", h: [7, 10] },
  "minecraft:acacia_sapling": { log: "minecraft:acacia_log", leaves: "minecraft:acacia_leaves", h: [5, 7] },
  "minecraft:dark_oak_sapling": { log: "minecraft:dark_oak_log", leaves: "minecraft:dark_oak_leaves", h: [6, 8], quad: true },
  "minecraft:cherry_sapling": { log: "minecraft:cherry_log", leaves: "minecraft:cherry_leaves", h: [5, 7] },
  "minecraft:pale_oak_sapling": { log: "minecraft:pale_oak_log", leaves: "minecraft:pale_oak_leaves", h: [6, 8] },
  "minecraft:mangrove_propagule": { log: "minecraft:mangrove_log", leaves: "minecraft:mangrove_leaves", h: [5, 7] },
  "minecraft:azalea": { log: "minecraft:oak_log", leaves: "minecraft:azalea_leaves", h: [4, 6] },
  "minecraft:flowering_azalea": { log: "minecraft:oak_log", leaves: "minecraft:azalea_leaves_flowered", h: [4, 6] },
};

const TREE_GROW_CHANCE = 0.45; // ~bonemeal

/** dim.getBlock with a load guard. */
function getB(dim, x, y, z) {
  try {
    return dim.getBlock({ x, y, z });
  } catch (e) {
    return null;
  }
}

/** Advance one crop block in a column toward mature. */
function columnGrow(dim, b, spec) {
  const tid = b.typeId;
  const { x, z } = b.location;
  let lo = b.location.y;
  let hi = b.location.y;
  while (getB(dim, x, lo - 1, z)?.typeId === tid) lo--;
  while (getB(dim, x, hi + 1, z)?.typeId === tid) hi++;
  if (hi - lo + 1 >= spec.cap) return;
  const tipY = spec.dir > 0 ? hi : lo;
  const next = getB(dim, x, tipY + spec.dir, z);
  if (!next) return;
  const ok = spec.medium === "air" ? next.isAir : next.typeId === spec.medium;
  if (!ok) return;
  try {
    next.setType(tid);
  } catch (e) {
    return;
  }
  if (spec.medium === "minecraft:water") {
    try {
      next.setWaterlogged(true);
    } catch (e) {}
  }
  if (tid === "minecraft:bamboo") {
    // Leaf progression: tip=large, one below=small, deeper=none.
    setStateSafe(next, "bamboo_leaf_size", "large_leaves");
    setStateSafe(getB(dim, x, tipY, z), "bamboo_leaf_size", "small_leaves");
    setStateSafe(getB(dim, x, tipY - spec.dir, z), "bamboo_leaf_size", "no_leaves");
  }
}

/** Set a growth state value without throwing on missing states. */
function setStateSafe(b, key, val) {
  if (!b) return;
  try {
    b.setPermutation(b.permutation.withState(key, val));
  } catch (e) {}
}

/** Grow a placed resource sapling into its tree. */
function growTree(dim, b, spec) {
  const p = b.location;
  // Trunk base: 1x1, or find the 2x2 quad this sapling belongs to.
  let trunks = [[p.x, p.z]];
  if (spec.quad) {
    trunks = [];
    for (const ox of [-1, 0]) {
      for (const oz of [-1, 0]) {
        const cells = [
          [p.x + ox, p.z + oz],
          [p.x + ox + 1, p.z + oz],
          [p.x + ox, p.z + oz + 1],
          [p.x + ox + 1, p.z + oz + 1],
        ];
        if (cells.every(([cx, cz]) => getB(dim, cx, p.y, cz)?.typeId === b.typeId)) {
          trunks = cells;
          break;
        }
      }
      if (trunks.length) break;
    }
    if (!trunks.length) return; // a lone dark-oak sapling never grows
  }
  const h = spec.h[0] + Math.floor(Math.random() * (spec.h[1] - spec.h[0] + 1));
  const writable = (t, allowSapling) =>
    t && (t.isAir || t.typeId.includes("_leaves") || (allowSapling && t.typeId === b.typeId));
  // Trunk columns need clear space (air, leaves, or the saplings themselves).
  for (const [tx, tz] of trunks) {
    for (let y = 0; y < h; y++) {
      if (!writable(getB(dim, tx, p.y + y, tz), y === 0)) return;
    }
  }
  for (const [tx, tz] of trunks) {
    for (let y = 0; y < h; y++) {
      const t = getB(dim, tx, p.y + y, tz);
      if (t && writable(t, true)) {
        try {
          t.setType(spec.log);
        } catch (e) {}
      }
    }
  }
  // Canopy: squircle layers under/around the trunk top — corners trimmed.
  const minX = Math.min(...trunks.map(([tx]) => tx));
  const minZ = Math.min(...trunks.map(([, tz]) => tz));
  const spanX = Math.max(...trunks.map(([tx]) => tx)) - minX;
  const spanZ = Math.max(...trunks.map(([, tz]) => tz)) - minZ;
  const layers = spec.quad
    ? [[-2, 2], [-1, 3], [0, 3], [1, 2], [2, 1]]
    : [[-2, 2], [-1, 2], [0, 1], [1, 1]];
  for (const [dy, r] of layers) {
    const ly = p.y + h + dy;
    for (let dx = -r; dx <= r + spanX; dx++) {
      for (let dz = -r; dz <= r + spanZ; dz++) {
        const corner = (dx === -r || dx === r + spanX) && (dz === -r || dz === r + spanZ);
        if (r > 1 && corner) continue;
        const t = getB(dim, minX + dx, ly, minZ + dz);
        if (writable(t, false)) {
          try {
            t.setType(spec.leaves);
          } catch (e) {}
        }
      }
    }
  }
}

/** One accelerator tick: walks its crop column, applies the growth
      * chance per covered block. */
function tickAccel(dim, loc, chance) {
  // Same level through +3: the accelerator usually sits under or beside the
  // field, so the plants are always at or above it.
  for (let dx = -4; dx <= 4; dx++) {
    for (let dz = -4; dz <= 4; dz++) {
      for (let dy = 0; dy <= 3; dy++) {
        if (Math.random() >= chance) continue;
        let b = null;
        try { b = dim.getBlock({ x: loc.x + dx, y: loc.y + dy, z: loc.z + dz }); } catch (e) { continue; }
        if (!b || b.isAir || RATES[b.typeId]) continue;
        const col = COLUMN_CROPS[b.typeId];
        if (col) {
          columnGrow(dim, b, col);
          continue;
        }
        const tree = TREES[b.typeId];
        if (tree) {
          if (Math.random() < TREE_GROW_CHANCE) growTree(dim, b, tree);
          continue;
        }
        // Orchard saplings age via orchard:growth (0-3) — the generic bump
        // matures them; at max they become a tree.
        if (b.typeId.startsWith("orchard:") && b.typeId.endsWith("_sapling")) {
          let g = 0;
          try {
            g = b.permutation.getState("orchard:growth") || 0;
          } catch (e) {}
          if (g >= 3) {
            if (Math.random() < TREE_GROW_CHANCE) {
              growTree(dim, b, {
                log: "minecraft:oak_log",
                leaves: b.typeId.replace(/_sapling$/, "_leaves"),
                h: [5, 7],
              });
            }
            continue;
          }
          // Not mature — fall through to the generic numeric bump.
        }
        // Any numeric growth/age state counts — vanilla crops, ma:/orchard:
        // crops, and anything another add-on grows.
        const states = b.permutation.getAllStates();
        for (const k in states) {
          if (typeof states[k] !== "number" || !/growth|age/i.test(k)) continue;
          // Guard against engine wrap/clamp: only apply if the new state
          // actually equals v+1 — otherwise mature crops would roll back to
          // stage 0 ("phantom harvest", no drops).
          try {
            const next = b.permutation.withState(k, states[k] + 1);
            if (next.getState(k) === states[k] + 1) b.setPermutation(next);
          } catch (e) {}
          break;
        }
      }
    }
  }
}

// ===================== Bonsai pots =====================
// ma:bonsai_pot / ma:bonsai_hopper. Right-click with a seed/sapling to plant;
// the pot ticks it through growth stages; right-click a mature plant with an
// axe to harvest (pot: items pop out; hopper: pushed into the container
// below), then it regrows. Sneak + empty hand uproots and returns the seed.
// Plant identity is stored in two composite int states (enum states cap at
// 16 values): ma:plant_a * 8 + ma:plant_b = index into BONSAI_KEYS.
const BONSAI_PLANTS = {
  "wheat": { s: ["minecraft:wheat_seeds"], d: [["minecraft:wheat",1,2], ["minecraft:wheat_seeds",1,2]] },
  "carrot": { s: ["minecraft:carrot"], d: [["minecraft:carrot",2,4]] },
  "potato": { s: ["minecraft:potato"], d: [["minecraft:potato",2,4], ["minecraft:poisonous_potato",0,1]] },
  "beetroot": { s: ["minecraft:beetroot_seeds"], d: [["minecraft:beetroot",1,2], ["minecraft:beetroot_seeds",1,2]] },
  "pumpkin": { s: ["minecraft:pumpkin_seeds"], d: [["minecraft:pumpkin",1,1]] },
  "melon": { s: ["minecraft:melon_seeds"], d: [["minecraft:melon_slice",3,6]] },
  "oak": { s: ["minecraft:oak_sapling"], d: [["minecraft:oak_log",2,4], ["minecraft:oak_sapling",0,1], ["minecraft:apple",0,1]] },
  "birch": { s: ["minecraft:birch_sapling"], d: [["minecraft:birch_log",2,4], ["minecraft:birch_sapling",0,1]] },
  "spruce": { s: ["minecraft:spruce_sapling"], d: [["minecraft:spruce_log",2,4], ["minecraft:spruce_sapling",0,1]] },
  "jungle": { s: ["minecraft:jungle_sapling"], d: [["minecraft:jungle_log",2,4], ["minecraft:jungle_sapling",0,1]] },
  "acacia": { s: ["minecraft:acacia_sapling"], d: [["minecraft:acacia_log",2,4], ["minecraft:acacia_sapling",0,1]] },
  "dark_oak": { s: ["minecraft:dark_oak_sapling"], d: [["minecraft:dark_oak_log",2,4], ["minecraft:dark_oak_sapling",0,1]] },
  "cherry": { s: ["minecraft:cherry_sapling"], d: [["minecraft:cherry_log",2,4], ["minecraft:cherry_sapling",0,1]] },
  "pale_oak": { s: ["minecraft:pale_oak_sapling"], d: [["minecraft:pale_oak_log",2,4], ["minecraft:pale_oak_sapling",0,1]] },
  "mangrove": { s: ["minecraft:mangrove_propagule"], d: [["minecraft:mangrove_log",2,4], ["minecraft:mangrove_propagule",0,1]] },
  "azalea": { s: ["minecraft:azalea"], d: [["minecraft:oak_log",2,4], ["minecraft:azalea_leaves",0,1]] },
  "flowering_azalea": { s: ["minecraft:flowering_azalea"], d: [["minecraft:oak_log",2,4], ["minecraft:flowering_azalea_leaves",0,1]] },
  "orchard_coal": { s: ["orchard:coal_sapling"], d: [["orchard:coal_acorn",1,2], ["orchard:coal_resin",1,2], ["orchard:coal_sapling",0,1]] },
  "orchard_iron": { s: ["orchard:iron_sapling"], d: [["orchard:iron_acorn",1,2], ["orchard:iron_resin",1,2], ["orchard:iron_sapling",0,1]] },
  "orchard_gold": { s: ["orchard:gold_sapling"], d: [["orchard:gold_acorn",1,2], ["orchard:gold_resin",1,2], ["orchard:gold_sapling",0,1]] },
  "orchard_copper": { s: ["orchard:copper_sapling"], d: [["orchard:copper_acorn",1,2], ["orchard:copper_resin",1,2], ["orchard:copper_sapling",0,1]] },
  "orchard_quartz": { s: ["orchard:quartz_sapling"], d: [["orchard:quartz_acorn",1,2], ["orchard:quartz_resin",1,2], ["orchard:quartz_sapling",0,1]] },
  "orchard_diamond": { s: ["orchard:diamond_sapling"], d: [["orchard:diamond_acorn",1,2], ["orchard:diamond_resin",1,2], ["orchard:diamond_sapling",0,1]] },
  "orchard_dirt": { s: ["orchard:dirt_sapling"], d: [["orchard:dirt_acorn",1,2], ["orchard:dirt_resin",1,2], ["orchard:dirt_sapling",0,1]] },
  "orchard_petrified": { s: ["orchard:petrified_sapling"], d: [["orchard:petrified_acorn",1,2], ["orchard:petrified_resin",1,2], ["orchard:petrified_sapling",0,1]] },
  "orchard_clay": { s: ["orchard:clay_sapling"], d: [["orchard:clay_acorn",1,2], ["orchard:clay_resin",1,2], ["orchard:clay_sapling",0,1]] },
  "orchard_gravel": { s: ["orchard:gravel_sapling"], d: [["orchard:gravel_acorn",1,2], ["orchard:gravel_resin",1,2], ["orchard:gravel_sapling",0,1]] },
  "orchard_sand": { s: ["orchard:sand_sapling"], d: [["orchard:sand_acorn",1,2], ["orchard:sand_resin",1,2], ["orchard:sand_sapling",0,1]] },
  "orchard_cottonwood": { s: ["orchard:cottonwood_sapling"], d: [["orchard:cottonwood_acorn",1,2], ["orchard:cottonwood_resin",1,2], ["orchard:cottonwood_sapling",0,1]] },
  "orchard_redstone": { s: ["orchard:redstone_sapling"], d: [["orchard:redstone_acorn",1,2], ["orchard:redstone_resin",1,2], ["orchard:redstone_sapling",0,1]] },
  "orchard_lapis": { s: ["orchard:lapis_sapling"], d: [["orchard:lapis_acorn",1,2], ["orchard:lapis_resin",1,2], ["orchard:lapis_sapling",0,1]] },
  "orchard_emerald": { s: ["orchard:emerald_sapling"], d: [["orchard:emerald_acorn",1,2], ["orchard:emerald_resin",1,2], ["orchard:emerald_sapling",0,1]] },
  "orchard_netherrack": { s: ["orchard:netherrack_sapling"], d: [["orchard:netherrack_acorn",1,2], ["orchard:netherrack_resin",1,2], ["orchard:netherrack_sapling",0,1]] },
  "orchard_glowstone": { s: ["orchard:glowstone_sapling"], d: [["orchard:glowstone_acorn",1,2], ["orchard:glowstone_resin",1,2], ["orchard:glowstone_sapling",0,1]] },
  "orchard_obsidian": { s: ["orchard:obsidian_sapling"], d: [["orchard:obsidian_acorn",1,2], ["orchard:obsidian_resin",1,2], ["orchard:obsidian_sapling",0,1]] },
  "orchard_prosperity": { s: ["orchard:prosperity_sapling"], d: [["orchard:prosperity_acorn",1,2], ["orchard:prosperity_resin",1,2], ["orchard:prosperity_sapling",0,1]] },
  "orchard_donut": { s: ["orchard:donut_sapling"], d: [["orchard:donut_acorn",1,2], ["orchard:donut_resin",1,2], ["orchard:donut_sapling",0,1]] },
  "orchard_cookie": { s: ["orchard:cookie_sapling"], d: [["orchard:cookie_acorn",1,2], ["orchard:cookie_resin",1,2], ["orchard:cookie_sapling",0,1]] },
  "ma_armadillo": { s: ["ma:armadillo_seeds"], d: [["ma:armadillo_essence",1,2], ["ma:armadillo_seeds",0,1]] },
  "ma_bee": { s: ["ma:bee_seeds"], d: [["ma:bee_essence",1,2], ["ma:bee_seeds",0,1]] },
  "ma_blaze": { s: ["ma:blaze_seeds"], d: [["ma:blaze_essence",1,2], ["ma:blaze_seeds",0,1]] },
  "ma_bogged": { s: ["ma:bogged_seeds"], d: [["ma:bogged_essence",1,2], ["ma:bogged_seeds",0,1]] },
  "ma_bone": { s: ["ma:bone_seeds"], d: [["ma:bone_essence",1,2], ["ma:bone_seeds",0,1]] },
  "ma_breeze": { s: ["ma:breeze_seeds"], d: [["ma:breeze_essence",1,2], ["ma:breeze_seeds",0,1]] },
  "ma_chicken": { s: ["ma:chicken_seeds"], d: [["ma:chicken_essence",1,2], ["ma:chicken_seeds",0,1]] },
  "ma_coal": { s: ["ma:coal_seeds"], d: [["ma:coal_essence",1,2], ["ma:coal_seeds",0,1]] },
  "ma_copper": { s: ["ma:copper_seeds"], d: [["ma:copper_essence",1,2], ["ma:copper_seeds",0,1]] },
  "ma_cow": { s: ["ma:cow_seeds"], d: [["ma:cow_essence",1,2], ["ma:cow_seeds",0,1]] },
  "ma_creeper": { s: ["ma:creeper_seeds"], d: [["ma:creeper_essence",1,2], ["ma:creeper_seeds",0,1]] },
  "ma_diamond": { s: ["ma:diamond_seeds"], d: [["ma:diamond_essence",1,2], ["ma:diamond_seeds",0,1]] },
  "ma_drowned": { s: ["ma:drowned_seeds"], d: [["ma:drowned_essence",1,2], ["ma:drowned_seeds",0,1]] },
  "ma_dye": { s: ["ma:dye_seeds"], d: [["ma:dye_essence",1,2], ["ma:dye_seeds",0,1]] },
  "ma_emerald": { s: ["ma:emerald_seeds"], d: [["ma:emerald_essence",1,2], ["ma:emerald_seeds",0,1]] },
  "ma_end": { s: ["ma:end_seeds"], d: [["ma:end_essence",1,2], ["ma:end_seeds",0,1]] },
  "ma_ender_dragon": { s: ["ma:ender_dragon_seeds"], d: [["ma:ender_dragon_essence",1,2], ["ma:ender_dragon_seeds",0,1]] },
  "ma_enderman": { s: ["ma:enderman_seeds"], d: [["ma:enderman_essence",1,2], ["ma:enderman_seeds",0,1]] },
  "ma_evoker": { s: ["ma:evoker_seeds"], d: [["ma:evoker_essence",1,2], ["ma:evoker_seeds",0,1]] },
  "ma_frog": { s: ["ma:frog_seeds"], d: [["ma:frog_essence",1,2], ["ma:frog_seeds",0,1]] },
  "ma_ghast": { s: ["ma:ghast_seeds"], d: [["ma:ghast_essence",1,2], ["ma:ghast_seeds",0,1]] },
  "ma_glow_squid": { s: ["ma:glow_squid_seeds"], d: [["ma:glow_squid_essence",1,2], ["ma:glow_squid_seeds",0,1]] },
  "ma_glowstone": { s: ["ma:glowstone_seeds"], d: [["ma:glowstone_essence",1,2], ["ma:glowstone_seeds",0,1]] },
  "ma_gold": { s: ["ma:gold_seeds"], d: [["ma:gold_essence",1,2], ["ma:gold_seeds",0,1]] },
  "ma_guardian": { s: ["ma:guardian_seeds"], d: [["ma:guardian_essence",1,2], ["ma:guardian_seeds",0,1]] },
  "ma_hoglin": { s: ["ma:hoglin_seeds"], d: [["ma:hoglin_essence",1,2], ["ma:hoglin_seeds",0,1]] },
  "ma_husk": { s: ["ma:husk_seeds"], d: [["ma:husk_essence",1,2], ["ma:husk_seeds",0,1]] },
  "ma_inferium": { s: ["ma:inferium_seeds"], d: [["ma:inferium_essence",1,2], ["ma:inferium_seeds",0,1]] },
  "ma_iron": { s: ["ma:iron_seeds"], d: [["ma:iron_essence",1,2], ["ma:iron_seeds",0,1]] },
  "ma_iron_golem": { s: ["ma:iron_golem_seeds"], d: [["ma:iron_golem_essence",1,2], ["ma:iron_golem_seeds",0,1]] },
  "ma_lapis": { s: ["ma:lapis_seeds"], d: [["ma:lapis_essence",1,2], ["ma:lapis_seeds",0,1]] },
  "ma_magma_cube": { s: ["ma:magma_cube_seeds"], d: [["ma:magma_cube_essence",1,2], ["ma:magma_cube_seeds",0,1]] },
  "ma_mooshroom": { s: ["ma:mooshroom_seeds"], d: [["ma:mooshroom_essence",1,2], ["ma:mooshroom_seeds",0,1]] },
  "ma_nature": { s: ["ma:nature_seeds"], d: [["ma:nature_essence",1,2], ["ma:nature_seeds",0,1]] },
  "ma_nether": { s: ["ma:nether_seeds"], d: [["ma:nether_essence",1,2], ["ma:nether_seeds",0,1]] },
  "ma_netherite": { s: ["ma:netherite_seeds"], d: [["ma:netherite_essence",1,2], ["ma:netherite_seeds",0,1]] },
  "ma_ocean": { s: ["ma:ocean_seeds"], d: [["ma:ocean_essence",1,2], ["ma:ocean_seeds",0,1]] },
  "ma_panda": { s: ["ma:panda_seeds"], d: [["ma:panda_essence",1,2], ["ma:panda_seeds",0,1]] },
  "ma_phantom": { s: ["ma:phantom_seeds"], d: [["ma:phantom_essence",1,2], ["ma:phantom_seeds",0,1]] },
  "ma_pig": { s: ["ma:pig_seeds"], d: [["ma:pig_essence",1,2], ["ma:pig_seeds",0,1]] },
  "ma_pillager": { s: ["ma:pillager_seeds"], d: [["ma:pillager_essence",1,2], ["ma:pillager_seeds",0,1]] },
  "ma_polar_bear": { s: ["ma:polar_bear_seeds"], d: [["ma:polar_bear_essence",1,2], ["ma:polar_bear_seeds",0,1]] },
  "ma_quartz": { s: ["ma:quartz_seeds"], d: [["ma:quartz_essence",1,2], ["ma:quartz_seeds",0,1]] },
  "ma_rabbit": { s: ["ma:rabbit_seeds"], d: [["ma:rabbit_essence",1,2], ["ma:rabbit_seeds",0,1]] },
  "ma_redstone": { s: ["ma:redstone_seeds"], d: [["ma:redstone_essence",1,2], ["ma:redstone_seeds",0,1]] },
  "ma_sheep": { s: ["ma:sheep_seeds"], d: [["ma:sheep_essence",1,2], ["ma:sheep_seeds",0,1]] },
  "ma_shulker": { s: ["ma:shulker_seeds"], d: [["ma:shulker_essence",1,2], ["ma:shulker_seeds",0,1]] },
  "ma_skeleton": { s: ["ma:skeleton_seeds"], d: [["ma:skeleton_essence",1,2], ["ma:skeleton_seeds",0,1]] },
  "ma_slime": { s: ["ma:slime_seeds"], d: [["ma:slime_essence",1,2], ["ma:slime_seeds",0,1]] },
  "ma_sniffer": { s: ["ma:sniffer_seeds"], d: [["ma:sniffer_essence",1,2], ["ma:sniffer_seeds",0,1]] },
  "ma_snow_golem": { s: ["ma:snow_golem_seeds"], d: [["ma:snow_golem_essence",1,2], ["ma:snow_golem_seeds",0,1]] },
  "ma_spider": { s: ["ma:spider_seeds"], d: [["ma:spider_essence",1,2], ["ma:spider_seeds",0,1]] },
  "ma_squid": { s: ["ma:squid_seeds"], d: [["ma:squid_essence",1,2], ["ma:squid_seeds",0,1]] },
  "ma_stone": { s: ["ma:stone_seeds"], d: [["ma:stone_essence",1,2], ["ma:stone_seeds",0,1]] },
  "ma_stray": { s: ["ma:stray_seeds"], d: [["ma:stray_essence",1,2], ["ma:stray_seeds",0,1]] },
  "ma_strider": { s: ["ma:strider_seeds"], d: [["ma:strider_essence",1,2], ["ma:strider_seeds",0,1]] },
  "ma_turtle": { s: ["ma:turtle_seeds"], d: [["ma:turtle_essence",1,2], ["ma:turtle_seeds",0,1]] },
  "ma_vindicator": { s: ["ma:vindicator_seeds"], d: [["ma:vindicator_essence",1,2], ["ma:vindicator_seeds",0,1]] },
  "ma_warden": { s: ["ma:warden_seeds"], d: [["ma:warden_essence",1,2], ["ma:warden_seeds",0,1]] },
  "ma_witch": { s: ["ma:witch_seeds"], d: [["ma:witch_essence",1,2], ["ma:witch_seeds",0,1]] },
  "ma_wither": { s: ["ma:wither_seeds"], d: [["ma:wither_essence",1,2], ["ma:wither_seeds",0,1]] },
  "ma_wither_skeleton": { s: ["ma:wither_skeleton_seeds"], d: [["ma:wither_skeleton_essence",1,2], ["ma:wither_skeleton_seeds",0,1]] },
  "ma_zombie": { s: ["ma:zombie_seeds"], d: [["ma:zombie_essence",1,2], ["ma:zombie_seeds",0,1]] },
  "ma_zombified_piglin": { s: ["ma:zombified_piglin_seeds"], d: [["ma:zombified_piglin_essence",1,2], ["ma:zombified_piglin_seeds",0,1]] },
  "ma_dirt": { s: ["ma:dirt_seeds"], d: [["ma:dirt_essence",1,2], ["ma:dirt_seeds",0,1]] },
  "ma_sand": { s: ["ma:sand_seeds"], d: [["ma:sand_essence",1,2], ["ma:sand_seeds",0,1]] },
  "ma_fire": { s: ["ma:fire_seeds"], d: [["ma:fire_essence",1,2], ["ma:fire_seeds",0,1]] },
  "ma_water": { s: ["ma:water_seeds"], d: [["ma:water_essence",1,2], ["ma:water_seeds",0,1]] },
  "ma_wood": { s: ["ma:wood_seeds"], d: [["ma:wood_essence",1,2], ["ma:wood_seeds",0,1]] },
  "ma_amethyst": { s: ["ma:amethyst_seeds"], d: [["ma:amethyst_essence",1,2], ["ma:amethyst_seeds",0,1]] },
  "ma_experience": { s: ["ma:experience_seeds"], d: [["ma:experience_essence",1,2], ["ma:experience_seeds",0,1]] },
  "ma_silicon": { s: ["ma:silicon_seeds"], d: [["ma:silicon_essence",1,2], ["ma:silicon_seeds",0,1]] },
  // Tiered inferium bonsai — scaled essence yield like the field crops.
  "ma_inferium_t2": { s: ["ma:inferium_seeds_t2"], d: [["ma:inferium_essence",2,3], ["ma:inferium_seeds_t2",0,1]] },
  "ma_inferium_t3": { s: ["ma:inferium_seeds_t3"], d: [["ma:inferium_essence",3,4], ["ma:inferium_seeds_t3",0,1]] },
  "ma_inferium_t4": { s: ["ma:inferium_seeds_t4"], d: [["ma:inferium_essence",4,6], ["ma:inferium_seeds_t4",0,1]] },
  "ma_inferium_t5": { s: ["ma:inferium_seeds_t5"], d: [["ma:inferium_essence",5,7], ["ma:inferium_seeds_t5",0,1]] },
};
const BONSAI_KEYS = ["none", "wheat", "carrot", "potato", "beetroot", "pumpkin", "melon", "oak", "birch", "spruce", "jungle", "acacia", "dark_oak", "cherry", "pale_oak", "mangrove", "azalea", "flowering_azalea", "orchard_coal", "orchard_iron", "orchard_gold", "orchard_copper", "orchard_quartz", "orchard_diamond", "ma_armadillo", "ma_bee", "ma_blaze", "ma_bogged", "ma_bone", "ma_breeze", "ma_chicken", "ma_coal", "ma_copper", "ma_cow", "ma_creeper", "ma_diamond", "ma_drowned", "ma_dye", "ma_emerald", "ma_end", "ma_ender_dragon", "ma_enderman", "ma_evoker", "ma_frog", "ma_ghast", "ma_glow_squid", "ma_glowstone", "ma_gold", "ma_guardian", "ma_hoglin", "ma_husk", "ma_inferium", "ma_iron", "ma_iron_golem", "ma_lapis", "ma_magma_cube", "ma_mooshroom", "ma_nature", "ma_nether", "ma_netherite", "ma_ocean", "ma_panda", "ma_phantom", "ma_pig", "ma_pillager", "ma_polar_bear", "ma_quartz", "ma_rabbit", "ma_redstone", "ma_sheep", "ma_shulker", "ma_skeleton", "ma_slime", "ma_sniffer", "ma_snow_golem", "ma_spider", "ma_squid", "ma_stone", "ma_stray", "ma_strider", "ma_turtle", "ma_vindicator", "ma_warden", "ma_witch", "ma_wither", "ma_wither_skeleton", "ma_zombie", "ma_zombified_piglin", "ma_dirt", "ma_sand", "ma_fire", "ma_water", "ma_wood", "ma_amethyst", "ma_experience", "ma_silicon", "ma_inferium_t2", "ma_inferium_t3", "ma_inferium_t4", "ma_inferium_t5", "orchard_dirt", "orchard_petrified", "orchard_clay", "orchard_gravel", "orchard_sand", "orchard_cottonwood", "orchard_redstone", "orchard_lapis", "orchard_emerald", "orchard_netherrack", "orchard_glowstone", "orchard_obsidian", "orchard_prosperity", "orchard_donut", "orchard_cookie"];

const BONSAI_BY_SEED = {};
for (const k in BONSAI_PLANTS) for (const s of BONSAI_PLANTS[k].s) BONSAI_BY_SEED[s] = k;
/** Which BONSAI_KEYS entry a pot currently grows. */
function bonsaiKey(perm) {
  const a = perm.getState("ma:plant_a") || 0, b = perm.getState("ma:plant_b") || 0;
  return BONSAI_KEYS[a * 8 + b] || "none";
}
/** Assign the pot's plant key (writes block state). */
function bonsaiSetPlant(b, key) {
  const i = Math.max(0, BONSAI_KEYS.indexOf(key));
  const perm = b.permutation.withState("ma:plant_a", i >> 3).withState("ma:plant_b", i & 7).withState("ma:growth", 0);
  // Guard: enum indexing must produce the requested states.
  if (perm.getState("ma:plant_a") === i >> 3 && perm.getState("ma:plant_b") === (i & 7)) b.setPermutation(perm);
}

/** Yield table for a bonsai plant key. */
function bonsaiStacks(plant) {
  const out = [];
  for (const [id, min, max] of plant.d) {
    const n = min + Math.floor(Math.random() * (max - min + 1));
    if (n > 0) { try { out.push(new ItemStack(id, n)); } catch (e) {} }
  }
  return out;
}

// ---------- Tiered farmland ----------

// Essence-on-soil upgrade path (mirrors Java MA): click farmland while
// holding 4 of the NEXT tier's essence to convert it one tier up.
const FARMLAND_TIER_OF = {
  "ma:inferium_farmland": 1,
  "ma:prudentium_farmland": 2,
  "ma:tertium_farmland": 3,
  "ma:imperium_farmland": 4,
  "ma:supremium_farmland": 5,
};
const TIER_ESSENCE = [
  null, "ma:inferium_essence", "ma:prudentium_essence",
  "ma:tertium_essence", "ma:imperium_essence", "ma:supremium_essence",
];
const TIER_FARMLAND = [
  null, "ma:inferium_farmland", "ma:prudentium_farmland",
  "ma:tertium_farmland", "ma:imperium_farmland", "ma:supremium_farmland",
];
const TIER_NAMES = ["", "Inferium", "Prudentium", "Tertium", "Imperium", "Supremium"];

world.beforeEvents.playerInteractWithBlock.subscribe((e) => {
  const held = e.itemStack;
  if (!held) return;
  const b = e.block;
  // Bone meal on a resource sapling: ~55% chance to advance a growth stage
  // (or finish the tree at stage 3). Consumes 1 bone meal.
  if (held.typeId === "minecraft:bone_meal") {
    if (!(b.typeId.startsWith("orchard:") && b.typeId.endsWith("_sapling"))) return;
    e.cancel = true;
    system.run(() => {
      try {
        const inv = e.player.getComponent("minecraft:inventory")?.container;
        const slot = e.player.selectedSlotIndex ?? 0;
        const stack = inv?.getItem(slot);
        if (!stack || stack.typeId !== "minecraft:bone_meal") return;
        if (stack.amount === 1) inv.setItem(slot, undefined);
        else { stack.amount -= 1; inv.setItem(slot, stack); }
        if (Math.random() > 0.55) return;
        let g = -1;
        try { g = Number(b.permutation.getState("orchard:growth")); } catch (err) {}
        if (g >= 3 || g < 0) {
          growTree(b.dimension, b, {
            log: "minecraft:oak_log",
            leaves: b.typeId.replace(/_sapling$/, "_leaves"),
            h: [5, 7],
          });
        } else {
          const perm = b.permutation.withState("orchard:growth", g + 1);
          if (perm.getState("orchard:growth") === g + 1) b.setPermutation(perm);
        }
      } catch (err) {}
    });
    return;
  }
  const heldTier = TIER_ESSENCE.indexOf(held.typeId);
  if (heldTier < 0) return;
  const curTier = b.typeId === "minecraft:farmland" ? 0 : FARMLAND_TIER_OF[b.typeId];
  if (curTier === undefined) return;
  if (heldTier !== curTier + 1) {
    // Wrong essence for this soil's next step — say what it actually needs.
    e.cancel = true;
    system.run(() => {
      try {
        const cur = TIER_NAMES[curTier] || "Normal";
        if (curTier >= 5) e.player.sendMessage(`§e[MA] This soil is already ${cur} Farmland — fully upgraded.`);
        else if (heldTier <= curTier) e.player.sendMessage(`§e[MA] This soil is already ${cur} Farmland — use ${TIER_NAMES[curTier + 1]} Essence (x4) to upgrade.`);
        else e.player.sendMessage(`§e[MA] Soil upgrades one tier at a time — this soil needs 4 ${TIER_NAMES[curTier + 1]} Essence first.`);
      } catch (err) {}
    });
    return;
  }
  e.cancel = true;
  system.run(() => {
    try {
      const inv = e.player.getComponent("minecraft:inventory")?.container;
      const slot = e.player.selectedSlotIndex ?? 0;
      const stack = inv?.getItem(slot);
      if (!stack || stack.typeId !== held.typeId || stack.amount < 4) {
        e.player.sendMessage(`§c[MA] Upgrading to ${TIER_NAMES[heldTier]} Farmland takes 4 ${TIER_NAMES[heldTier]} Essence.`);
        return;
      }
      b.setType(TIER_FARMLAND[heldTier]);
      if (stack.amount === 4) inv.setItem(slot, undefined);
      else {
        stack.amount -= 4;
        inv.setItem(slot, stack);
      }
      e.player.sendMessage(`§a[MA] Soil upgraded to ${TIER_NAMES[heldTier]} Farmland — essence crops yield +${heldTier}.`);
    } catch {}
  });
});

// Manual harvest bonus: breaking a MATURE essence crop standing on tiered
// farmland drops +tier bonus essence (auto-farmers get the same bonus inside
// automationEngine.tickFarmer).
world.afterEvents.playerBreakBlock.subscribe((e) => {
  const id = e.brokenBlockPermutation?.type?.id;
  if (!id || !/^ma:.*_crop(_t\d)?$/.test(id)) return;
  let grown = -1;
  try {
    grown = e.brokenBlockPermutation.getState("ma:growth");
  } catch {}
  if (grown < 7) return;
  let below = null;
  try {
    below = e.block.dimension.getBlock({ x: e.block.location.x, y: e.block.location.y - 1, z: e.block.location.z });
  } catch {}
  const tier = FARMLAND_TIER_OF[below?.typeId] || 0;
  if (!tier) return;
  // Crop id -> essence id via the bonsai drop tables (first drop = essence).
  const plantKey = "ma_" + id.slice(3).replace(/_crop(_t\d)?$/, "");
  const ess = BONSAI_PLANTS[plantKey]?.d?.[0]?.[0];
  if (!ess) return;
  try {
    e.block.dimension.spawnItem(new ItemStack(ess, tier), e.block.location);
  } catch {}
});

const BONSAI_COMPONENT = {
  /** Slow-grow the potted plant one stage per tick until it matures. */
  onTick(e) {
    const b = e.block;
    try {
      const key = bonsaiKey(b.permutation);
      const g = b.permutation.getState("ma:growth");
      if (key !== "none" && typeof g === "number" && g < 7)
        b.setPermutation(b.permutation.withState("ma:growth", g + 1));
    } catch (err) {}
  },
  /** Pot interaction: held seed plants it, axe on a mature plant harvests
      (drops pop out, or a hopper pot pushes into the container below),
      sneak + empty hand uproots and returns the seed. */
  onPlayerInteract(e) {
    const b = e.block, p = e.player, dim = e.dimension;
    if (!p) return;
    try {
      const key = bonsaiKey(b.permutation);
      const g = b.permutation.getState("ma:growth") || 0;
      const cont = p.getComponent("minecraft:inventory").container;
      const held = cont.getItem(p.selectedSlotIndex);
      const heldId = held ? held.typeId : "";
      const dropAt = { x: b.location.x + 0.5, y: b.location.y + 0.9, z: b.location.z + 0.5 };

      if (key !== "none" && heldId.endsWith("_axe") && g >= 7) {
        const stacks = bonsaiStacks(BONSAI_PLANTS[key]);
        let box = null;
        if (b.typeId === "ma:bonsai_hopper") {
          const below = dim.getBlock({ x: b.location.x, y: b.location.y - 1, z: b.location.z });
          box = below ? below.getComponent("minecraft:inventory") : null;
          box = box ? box.container : null;
        }
        for (const st of stacks) {
          const left = box ? box.addItem(st) : st;
          if (left) { try { dim.spawnItem(left, dropAt); } catch (e) {} }
        }
        b.setPermutation(b.permutation.withState("ma:growth", 0));
        try { dim.playSound("random.break", b.center()); } catch (e) {}
        return;
      }

      if (key !== "none" && p.isSneaking && !held) {
        try { dim.spawnItem(new ItemStack(BONSAI_PLANTS[key].s[0], 1), dropAt); } catch (e) {}
        bonsaiSetPlant(b, "none");
        return;
      }

      if (key === "none" && BONSAI_BY_SEED[heldId]) {
        bonsaiSetPlant(b, BONSAI_BY_SEED[heldId]);
        if (p.getGameMode() !== "creative") {
          if (held.amount > 1) { held.amount -= 1; cont.setItem(p.selectedSlotIndex, held); }
          else cont.setItem(p.selectedSlotIndex, undefined);
        }
        try { dim.playSound("dig.grass", b.center()); } catch (e) {}
      }
    } catch (err) {}
  },
};

// Orchard resource saplings carry `minecraft:tick` (12-24s) + this component:
// each tick has a 60% chance to age orchard:growth; at stage 3 a ~45% chance
// grows the full tree (oak log trunk + that type's tinted leaves).
const ORCHARD_SAPLING_COMPONENT = {
  onTick(e) {
    try {
      const b = e.block;
      let g = -1;
      try { g = Number(b.permutation.getState("orchard:growth")); } catch (err) {}
      if (g < 0) return;
      if (g < 3) {
        if (Math.random() > 0.6) return;
        const perm = b.permutation.withState("orchard:growth", g + 1);
        if (perm.getState("orchard:growth") === g + 1) b.setPermutation(perm);
        return;
      }
      if (Math.random() < 0.45) growTree(b.dimension, b, {
        log: "minecraft:oak_log",
        leaves: b.typeId.replace(/_sapling$/, "_leaves"),
        h: [5, 7],
      });
    } catch (err) {}
  },
};

// Tiered farmland hydration: on random ticks, the block is "moist" when any
// water sits within 4 blocks horizontally at the same level or one above —
// the same rule vanilla farmland uses. Toggles the ma:moist permutation
// (dry striped top <-> dark hydrated top).
const FARMLAND_COMPONENT = {
  onRandomTick(e) {
    try {
      const b = e.block, p = b.location, dim = b.dimension;
      let wet = false;
      outer:
      for (let dx = -4; dx <= 4; dx++) {
        for (let dz = -4; dz <= 4; dz++) {
          for (let dy = 0; dy <= 1; dy++) {
            const t = getB(dim, p.x + dx, p.y + dy, p.z + dz);
            if (t && (t.typeId === "minecraft:water" || t.typeId === "minecraft:flowing_water")) { wet = true; break outer; }
          }
        }
      }
      const cur = Number(b.permutation.getState("ma:moist")) || 0;
      const want = wet ? 1 : 0;
      if (cur !== want) {
        const perm = b.permutation.withState("ma:moist", want);
        if (perm.getState("ma:moist") === want) b.setPermutation(perm);
      }
    } catch (err) {}
  },
};

// Custom block components register at startup (@minecraft/server 2.x).
if (system.beforeEvents && system.beforeEvents.startup) {
  system.beforeEvents.startup.subscribe((event) => {
    try { event.blockComponentRegistry.registerCustomComponent("ma:bonsai", BONSAI_COMPONENT); } catch (e) {}
    try { event.blockComponentRegistry.registerCustomComponent("ma:orchard_sapling", ORCHARD_SAPLING_COMPONENT); } catch (e) {}
    try { event.blockComponentRegistry.registerCustomComponent("ma:farmland", FARMLAND_COMPONENT); } catch (e) {}
  });
} else if (world.beforeEvents && world.beforeEvents.worldInitialize) {
  world.beforeEvents.worldInitialize.subscribe((event) => {
    try { event.blockComponentRegistry.registerCustomComponent("ma:bonsai", BONSAI_COMPONENT); } catch (e) {}
    try { event.blockComponentRegistry.registerCustomComponent("ma:orchard_sapling", ORCHARD_SAPLING_COMPONENT); } catch (e) {}
    try { event.blockComponentRegistry.registerCustomComponent("ma:farmland", FARMLAND_COMPONENT); } catch (e) {}
  });
}
