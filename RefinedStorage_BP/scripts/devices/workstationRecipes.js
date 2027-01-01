/**
 * Data tables for the RS workstations (furnace, smithing table, anvil,
 * enchanting table). All timings are in automation-engine ticks (1 second).
 */

/** Furnace: input typeId -> output typeId (count 1 unless noted). */
export const SMELT_RECIPES = {
  // Ores & raw metals
  "minecraft:raw_iron": "minecraft:iron_ingot",
  "minecraft:iron_ore": "minecraft:iron_ingot",
  "minecraft:deepslate_iron_ore": "minecraft:iron_ingot",
  "minecraft:raw_gold": "minecraft:gold_ingot",
  "minecraft:gold_ore": "minecraft:gold_ingot",
  "minecraft:deepslate_gold_ore": "minecraft:gold_ingot",
  "minecraft:raw_copper": "minecraft:copper_ingot",
  "minecraft:copper_ore": "minecraft:copper_ingot",
  "minecraft:deepslate_copper_ore": "minecraft:copper_ingot",
  "minecraft:coal_ore": "minecraft:coal",
  "minecraft:deepslate_coal_ore": "minecraft:coal",
  "minecraft:redstone_ore": "minecraft:redstone",
  "minecraft:deepslate_redstone_ore": "minecraft:redstone",
  "minecraft:lapis_ore": "minecraft:lapis_lazuli",
  "minecraft:deepslate_lapis_ore": "minecraft:lapis_lazuli",
  "minecraft:diamond_ore": "minecraft:diamond",
  "minecraft:deepslate_diamond_ore": "minecraft:diamond",
  "minecraft:emerald_ore": "minecraft:emerald",
  "minecraft:deepslate_emerald_ore": "minecraft:emerald",
  "minecraft:quartz_ore": "minecraft:quartz",
  "minecraft:nether_gold_ore": "minecraft:gold_nugget",
  "minecraft:ancient_debris": "minecraft:netherite_scrap",
  "rs:silicon_ore": "rs:silicon",
  "rs:deepslate_silicon_ore": "rs:silicon",
  // Stone family
  "minecraft:cobblestone": "minecraft:stone",
  "minecraft:stone": "minecraft:smooth_stone",
  "minecraft:cobbled_deepslate": "minecraft:deepslate",
  "minecraft:stone_bricks": "minecraft:cracked_stone_bricks",
  "minecraft:deepslate_bricks": "minecraft:cracked_deepslate_bricks",
  "minecraft:deepslate_tiles": "minecraft:cracked_deepslate_tiles",
  "minecraft:nether_bricks": "minecraft:cracked_nether_bricks",
  "minecraft:polished_blackstone_bricks": "minecraft:cracked_polished_blackstone_bricks",
  "minecraft:sandstone": "minecraft:smooth_sandstone",
  "minecraft:red_sandstone": "minecraft:smooth_red_sandstone",
  "minecraft:quartz_block": "minecraft:smooth_quartz",
  "minecraft:basalt": "minecraft:smooth_basalt",
  "minecraft:netherrack": "minecraft:nether_brick",
  // Glass & clay
  "minecraft:sand": "minecraft:glass",
  "minecraft:red_sand": "minecraft:glass",
  "minecraft:clay_ball": "minecraft:brick",
  "minecraft:clay": "minecraft:terracotta",
  "minecraft:wet_sponge": "minecraft:sponge",
  // Logs -> charcoal
  "minecraft:oak_log": "minecraft:charcoal",
  "minecraft:spruce_log": "minecraft:charcoal",
  "minecraft:birch_log": "minecraft:charcoal",
  "minecraft:jungle_log": "minecraft:charcoal",
  "minecraft:acacia_log": "minecraft:charcoal",
  "minecraft:dark_oak_log": "minecraft:charcoal",
  "minecraft:mangrove_log": "minecraft:charcoal",
  "minecraft:cherry_log": "minecraft:charcoal",
  "minecraft:pale_oak_log": "minecraft:charcoal",
  "minecraft:stripped_oak_log": "minecraft:charcoal",
  "minecraft:stripped_spruce_log": "minecraft:charcoal",
  "minecraft:stripped_birch_log": "minecraft:charcoal",
  "minecraft:stripped_jungle_log": "minecraft:charcoal",
  "minecraft:stripped_acacia_log": "minecraft:charcoal",
  "minecraft:stripped_dark_oak_log": "minecraft:charcoal",
  "minecraft:stripped_mangrove_log": "minecraft:charcoal",
  "minecraft:stripped_cherry_log": "minecraft:charcoal",
  "minecraft:stripped_pale_oak_log": "minecraft:charcoal",
  // Food
  "minecraft:porkchop": "minecraft:cooked_porkchop",
  "minecraft:beef": "minecraft:cooked_beef",
  "minecraft:chicken": "minecraft:cooked_chicken",
  "minecraft:mutton": "minecraft:cooked_mutton",
  "minecraft:rabbit": "minecraft:cooked_rabbit",
  "minecraft:cod": "minecraft:cooked_cod",
  "minecraft:salmon": "minecraft:cooked_salmon",
  "minecraft:potato": "minecraft:baked_potato",
  "minecraft:kelp": "minecraft:dried_kelp",
  "minecraft:chorus_fruit": "minecraft:popped_chorus_fruit",
  // Misc recycling / dyes
  "minecraft:cactus": "minecraft:green_dye",
  "minecraft:sea_pickle": "minecraft:lime_dye",
  "minecraft:chainmail_helmet": "minecraft:iron_nugget",
  "minecraft:chainmail_chestplate": "minecraft:iron_nugget",
  "minecraft:chainmail_leggings": "minecraft:iron_nugget",
  "minecraft:chainmail_boots": "minecraft:iron_nugget",
};

// Glazed terracotta: every dyed terracotta smelts to its glazed variant.
const TERRACOTTA_COLORS = [
  "white", "light_gray", "gray", "black", "brown", "red", "orange", "yellow",
  "lime", "green", "cyan", "light_blue", "blue", "purple", "magenta", "pink",
];
for (const c of TERRACOTTA_COLORS) {
  SMELT_RECIPES[`minecraft:${c}_terracotta`] = `minecraft:${c}_glazed_terracotta`;
}
// Iron & gold gear smelts down to nuggets.
for (const piece of ["sword", "pickaxe", "axe", "shovel", "hoe", "helmet", "chestplate", "leggings", "boots", "horse_armor"]) {
  SMELT_RECIPES[`minecraft:iron_${piece}`] = "minecraft:iron_nugget";
  SMELT_RECIPES[`minecraft:golden_${piece}`] = "minecraft:gold_nugget";
}
Object.freeze(SMELT_RECIPES);

/** Furnace: fuel typeId -> burn time in engine ticks (seconds). */
export const FUEL_BURN_TICKS = Object.freeze({
  "minecraft:lava_bucket": 1000,
  "minecraft:coal_block": 800,
  "minecraft:dried_kelp_block": 200,
  "minecraft:blaze_rod": 120,
  "minecraft:coal": 80,
  "minecraft:charcoal": 80,
  "minecraft:oak_boat": 60,
  "minecraft:spruce_boat": 60,
  "minecraft:birch_boat": 60,
  "minecraft:jungle_boat": 60,
  "minecraft:acacia_boat": 60,
  "minecraft:dark_oak_boat": 60,
  "minecraft:mangrove_boat": 60,
  "minecraft:cherry_boat": 60,
  "minecraft:pale_oak_boat": 60,
  "minecraft:bamboo_raft": 60,
  "minecraft:bookshelf": 15,
  "minecraft:chest": 15,
  "minecraft:crafting_table": 15,
  "minecraft:jukebox": 15,
  "minecraft:noteblock": 15,
  "minecraft:oak_log": 15,
  "minecraft:spruce_log": 15,
  "minecraft:birch_log": 15,
  "minecraft:jungle_log": 15,
  "minecraft:acacia_log": 15,
  "minecraft:dark_oak_log": 15,
  "minecraft:mangrove_log": 15,
  "minecraft:cherry_log": 15,
  "minecraft:pale_oak_log": 15,
  "minecraft:oak_planks": 15,
  "minecraft:spruce_planks": 15,
  "minecraft:birch_planks": 15,
  "minecraft:jungle_planks": 15,
  "minecraft:acacia_planks": 15,
  "minecraft:dark_oak_planks": 15,
  "minecraft:mangrove_planks": 15,
  "minecraft:cherry_planks": 15,
  "minecraft:pale_oak_planks": 15,
  "minecraft:bamboo_planks": 15,
  "minecraft:crimson_planks": 15,
  "minecraft:warped_planks": 15,
  "minecraft:bow": 15,
  "minecraft:fishing_rod": 15,
  "minecraft:ladder": 15,
  "minecraft:sign": 10,
  "minecraft:wooden_sword": 10,
  "minecraft:wooden_pickaxe": 10,
  "minecraft:wooden_axe": 10,
  "minecraft:wooden_shovel": 10,
  "minecraft:wooden_hoe": 10,
  "minecraft:stick": 5,
  "minecraft:sapling": 5,
  "minecraft:bowl": 5,
});

/** Furnace: engine ticks to smelt one batch. */
export const SMELT_TICKS = 10;

/** Smithing: template + base + addition -> output (netherite upgrades). */
export const SMITHING_RECIPES = Object.freeze([
  ...["helmet", "chestplate", "leggings", "boots", "sword", "pickaxe", "axe", "shovel", "hoe", "horse_armor", "nautilus_armor", "spear"].map((p) => ({
    template: "minecraft:netherite_upgrade_smithing_template",
    base: `minecraft:diamond_${p}`,
    addition: "minecraft:netherite_ingot",
    out: `minecraft:netherite_${p}`,
  })),
]);

/** Engine ticks per smithing operation. */
export const SMITH_TICKS = 10;

/**
 * Anvil: repairable item typeId -> material typeId. Each material unit
 * restores 25% of max durability (vanilla anvil semantics).
 */
export const REPAIR_MATERIALS = Object.freeze({
  // wooden gear
  "minecraft:wooden_sword": "minecraft:oak_planks",
  "minecraft:wooden_pickaxe": "minecraft:oak_planks",
  "minecraft:wooden_axe": "minecraft:oak_planks",
  "minecraft:wooden_shovel": "minecraft:oak_planks",
  "minecraft:wooden_hoe": "minecraft:oak_planks",
  "minecraft:shield": "minecraft:oak_planks",
  // stone gear
  "minecraft:stone_sword": "minecraft:cobblestone",
  "minecraft:stone_pickaxe": "minecraft:cobblestone",
  "minecraft:stone_axe": "minecraft:cobblestone",
  "minecraft:stone_shovel": "minecraft:cobblestone",
  "minecraft:stone_hoe": "minecraft:cobblestone",
  // iron gear
  "minecraft:iron_sword": "minecraft:iron_ingot",
  "minecraft:iron_pickaxe": "minecraft:iron_ingot",
  "minecraft:iron_axe": "minecraft:iron_ingot",
  "minecraft:iron_shovel": "minecraft:iron_ingot",
  "minecraft:iron_hoe": "minecraft:iron_ingot",
  "minecraft:iron_helmet": "minecraft:iron_ingot",
  "minecraft:iron_chestplate": "minecraft:iron_ingot",
  "minecraft:iron_leggings": "minecraft:iron_ingot",
  "minecraft:iron_boots": "minecraft:iron_ingot",
  "minecraft:iron_horse_armor": "minecraft:iron_ingot",
  "minecraft:chainmail_helmet": "minecraft:iron_ingot",
  "minecraft:chainmail_chestplate": "minecraft:iron_ingot",
  "minecraft:chainmail_leggings": "minecraft:iron_ingot",
  "minecraft:chainmail_boots": "minecraft:iron_ingot",
  "minecraft:shears": "minecraft:iron_ingot",
  "minecraft:flint_and_steel": "minecraft:iron_ingot",
  // gold gear
  "minecraft:golden_sword": "minecraft:gold_ingot",
  "minecraft:golden_pickaxe": "minecraft:gold_ingot",
  "minecraft:golden_axe": "minecraft:gold_ingot",
  "minecraft:golden_shovel": "minecraft:gold_ingot",
  "minecraft:golden_hoe": "minecraft:gold_ingot",
  "minecraft:golden_helmet": "minecraft:gold_ingot",
  "minecraft:golden_chestplate": "minecraft:gold_ingot",
  "minecraft:golden_leggings": "minecraft:gold_ingot",
  "minecraft:golden_boots": "minecraft:gold_ingot",
  "minecraft:golden_horse_armor": "minecraft:gold_ingot",
  // diamond gear
  "minecraft:diamond_sword": "minecraft:diamond",
  "minecraft:diamond_pickaxe": "minecraft:diamond",
  "minecraft:diamond_axe": "minecraft:diamond",
  "minecraft:diamond_shovel": "minecraft:diamond",
  "minecraft:diamond_hoe": "minecraft:diamond",
  "minecraft:diamond_helmet": "minecraft:diamond",
  "minecraft:diamond_chestplate": "minecraft:diamond",
  "minecraft:diamond_leggings": "minecraft:diamond",
  "minecraft:diamond_boots": "minecraft:diamond",
  "minecraft:diamond_horse_armor": "minecraft:diamond",
  // netherite gear
  "minecraft:netherite_sword": "minecraft:netherite_ingot",
  "minecraft:netherite_pickaxe": "minecraft:netherite_ingot",
  "minecraft:netherite_axe": "minecraft:netherite_ingot",
  "minecraft:netherite_shovel": "minecraft:netherite_ingot",
  "minecraft:netherite_hoe": "minecraft:netherite_ingot",
  "minecraft:netherite_helmet": "minecraft:netherite_ingot",
  "minecraft:netherite_chestplate": "minecraft:netherite_ingot",
  "minecraft:netherite_leggings": "minecraft:netherite_ingot",
  "minecraft:netherite_boots": "minecraft:netherite_ingot",
  // misc
  "minecraft:turtle_helmet": "minecraft:scute",
  "minecraft:elytra": "minecraft:phantom_membrane",
  "minecraft:leather_helmet": "minecraft:leather",
  "minecraft:leather_chestplate": "minecraft:leather",
  "minecraft:leather_leggings": "minecraft:leather",
  "minecraft:leather_boots": "minecraft:leather",
});

/** Engine ticks per anvil material unit consumed. */
export const REPAIR_TICKS = 10;

/** Enchanting: lapis cost per enchant cycle. */
export const ENCHANT_LAPIS_COST = 3;
/** Engine ticks per enchant cycle. */
export const ENCHANT_TICKS = 15;

/**
 * Enchant pools keyed by gear family. Each entry: [enchantId, maxLevel].
 * Matched against the item typeId by the ENCHANTABLE matcher below.
 */
const ENCH_ARMOR_COMMON = [
  ["protection", 4], ["fire_protection", 4], ["blast_protection", 4],
  ["projectile_protection", 4], ["unbreaking", 3], ["thorns", 3],
];
export const ENCHANT_POOLS = Object.freeze({
  sword: [
    ["sharpness", 5], ["smite", 5], ["bane_of_arthropods", 5],
    ["knockback", 2], ["fire_aspect", 2], ["looting", 3], ["unbreaking", 3],
  ],
  tool: [
    ["efficiency", 5], ["unbreaking", 3], ["fortune", 3], ["silk_touch", 1],
  ],
  helmet: [
    ...ENCH_ARMOR_COMMON, ["respiration", 3], ["aqua_affinity", 1],
  ],
  chestplate: ENCH_ARMOR_COMMON,
  leggings: ENCH_ARMOR_COMMON,
  boots: [
    ...ENCH_ARMOR_COMMON, ["feather_falling", 4], ["depth_strider", 3], ["soul_speed", 3],
  ],
  bow: [["power", 5], ["punch", 2], ["flame", 1], ["infinity", 1], ["unbreaking", 3]],
  crossbow: [["quick_charge", 3], ["multishot", 1], ["piercing", 4], ["unbreaking", 3]],
  fishing_rod: [["luck_of_the_sea", 3], ["lure", 3], ["unbreaking", 3]],
  trident: [["loyalty", 3], ["channeling", 1], ["riptide", 3], ["impaling", 5], ["unbreaking", 3]],
  misc: [["efficiency", 5], ["unbreaking", 3], ["silk_touch", 1]],
  book: [
    ["protection", 4], ["sharpness", 5], ["efficiency", 5], ["unbreaking", 3],
    ["fortune", 3], ["power", 5], ["looting", 3], ["feather_falling", 4],
  ],
});

/** Mutually exclusive enchant pairs — never applied together. */
const ENCHANT_EXCLUSIVE = Object.freeze({
  fortune: new Set(["silk_touch"]),
  silk_touch: new Set(["fortune"]),
  protection: new Set(["fire_protection", "blast_protection", "projectile_protection"]),
  fire_protection: new Set(["protection", "blast_protection", "projectile_protection"]),
  blast_protection: new Set(["protection", "fire_protection", "projectile_protection"]),
  projectile_protection: new Set(["protection", "fire_protection", "blast_protection"]),
  sharpness: new Set(["smite", "bane_of_arthropods"]),
  smite: new Set(["sharpness", "bane_of_arthropods"]),
  bane_of_arthropods: new Set(["sharpness", "smite"]),
  depth_strider: new Set(["frost_walker"]),
  multishot: new Set(["piercing"]),
  piercing: new Set(["multishot"]),
  loyalty: new Set(["riptide"]),
  channeling: new Set(["riptide"]),
  riptide: new Set(["loyalty", "channeling"]),
  infinity: new Set(["mending"]),
});

/** Classify an item typeId into an enchant pool name, or null. */
/** Legal enchant rolls for an enchanting-table job. */
export function enchantPoolFor(typeId) {
  const id = typeId.includes(":") ? typeId.split(":")[1] : typeId;
  if (id === "book" || id === "enchanted_book") return "book";
  if (id === "bow") return "bow";
  if (id === "crossbow") return "crossbow";
  if (id === "fishing_rod") return "fishing_rod";
  if (id === "trident") return "trident";
  if (id.endsWith("_sword") || id === "mace") return "sword";
  if (id.endsWith("_helmet") || id === "turtle_helmet") return "helmet";
  if (id.endsWith("_chestplate") || id === "elytra") return "chestplate";
  if (id.endsWith("_leggings")) return "leggings";
  if (id.endsWith("_boots")) return "boots";
  if (id.endsWith("_pickaxe") || id.endsWith("_axe") || id.endsWith("_shovel") || id.endsWith("_hoe")) return "tool";
  if (id === "shears" || id === "flint_and_steel" || id === "shield" || id === "brush" || id === "carrot_on_a_stick" || id === "warped_fungus_on_a_stick") return "misc";
  return null;
}

/**
 * Which workstation can satisfy a processing pattern? Returns the machine
 * kind ("furnace" | "smithing" | "enchanting") or null when the pattern's
 * input/output shape doesn't match any workstation recipe. The anvil is
 * deliberately excluded (repair targets can't be requested by output).
 */
/** Pick the workstation kind a processing recipe needs
      * (furnace/smithing/anvil/enchanting). */
export function machineForProcessing(recipe) {
  if (!recipe || !recipe.outputTypeId) return null;
  if (recipe.machine) return recipe.machine; // explicitly encoded (e.g. enchanted_book output)
  const inputs = Array.isArray(recipe.inputs) ? recipe.inputs : [];
  const ids = inputs.map((i) => i.typeId);
  // Smithing: exactly the recipe's three roles, output matches.
  for (const r of SMITHING_RECIPES) {
    if (
      recipe.outputTypeId === r.out &&
      ids.includes(r.template) &&
      ids.includes(r.base) &&
      ids.includes(r.addition)
    ) {
      return "smithing";
    }
  }
  // Enchanting: one lapis + one enchantable item, output is that same item.
  const nonLapis = inputs.filter((i) => i.typeId !== "minecraft:lapis_lazuli");
  const hasLapis = inputs.some((i) => i.typeId === "minecraft:lapis_lazuli");
  if (
    hasLapis &&
    nonLapis.length === 1 &&
    recipe.outputTypeId === nonLapis[0].typeId &&
    enchantPoolFor(nonLapis[0].typeId)
  ) {
    return "enchanting";
  }
  // Furnace: one distinct input that smelts to the output.
  if (ids.length === 1 && SMELT_RECIPES[ids[0]] === recipe.outputTypeId) {
    return "furnace";
  }
  return null;
}

/**
 * Reverse smelt lookup for chained planning: pick the first input typeId
 * (in table order) that smelts to `typeId`.
 */
/** furnace output -> input (reverse lookup for jobs). */
export function smeltInputFor(typeId) {
  for (const k of Object.keys(SMELT_RECIPES)) {
    if (SMELT_RECIPES[k] === typeId) return k;
  }
  return null;
}

/**
 * Roll 1-2 enchants for an item from its pool. Returns
 * [{id, level}] honoring exclusivity vs. existing enchant ids.
 */
/** Randomized enchant set for a job result. */
export function rollEnchants(typeId, existingIds = [], random = Math.random) {
  const pool = ENCHANT_POOLS[enchantPoolFor(typeId)] || [];
  const have = new Set(existingIds);
  const banned = new Set();
  for (const id of have) {
    const ex = ENCHANT_EXCLUSIVE[id];
    if (ex) for (const e of ex) banned.add(e);
  }
  const picks = [];
  const count = random() < 0.35 ? 2 : 1;
  for (let i = 0; i < count && picks.length < 2; i++) {
    const candidates = pool.filter(([id]) => !have.has(id) && !banned.has(id) && !picks.some((p) => p.id === id));
    if (!candidates.length) break;
    const [id, maxLvl] = candidates[Math.floor(random() * candidates.length)];
    const level = 1 + Math.floor(random() * maxLvl);
    picks.push({ id, level });
    have.add(id);
    const ex = ENCHANT_EXCLUSIVE[id];
    if (ex) for (const e of ex) banned.add(e);
  }
  return picks;
}
