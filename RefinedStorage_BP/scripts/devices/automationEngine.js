/**
 * Automation Engine for Refined Storage Bedrock devices.
 *
 * Handles:
 *  - Importer (pulls vanilla & modded items from block OR entity-backed machine inventories)
 *  - Exporter (pushes filtered items into vanilla & modded block/entity machines)
 *  - Fluid Importer (pumps world fluid blocks + drains vanilla & modded *_bucket items)
 *  - Fluid Exporter (places world fluid blocks + fills empty buckets in adjacent machines)
 *  - Interface (bidirectional buffer for hoppers, pipes, and other add-ons' machines)
 */

import { system, world } from "@minecraft/server";
import {
  MB_PER_BUCKET,
  RS_BLOCKS,
  UPGRADE_ITEMS,
  addVec,
  generateId,
  getDeviceTargetOffset,
  parsePosKey,
  posKey,
  prettyId,
  substitutePool,
  POWER,
} from "../config.js";
import { discoverNetwork } from "../network/networkGraph.js";
import { DEVICE_TICK_INTERVAL } from "../config.js";
import { AUTOMATION_DEVICE_TYPES } from "./deviceRegistry.js";
import { buildItemStacks, deserializeItem, serializeItem } from "../storage/itemSerializer.js";
import { matchesFilter } from "./inventoryAdapter.js";
import { findRecipeByOutput } from "../crafting/craftingMatcher.js";
import {
  SMELT_RECIPES,
  FUEL_BURN_TICKS,
  SMELT_TICKS,
  SMITHING_RECIPES,
  SMITH_TICKS,
  REPAIR_MATERIALS,
  REPAIR_TICKS,
  ENCHANT_LAPIS_COST,
  ENCHANT_TICKS,
  rollEnchants,
  enchantPoolFor,
} from "./workstationRecipes.js";

const CUSTOM_RECIPES_KEY = "rs:custom_recipes";

// Autocrafting pace: one craft per CRAFT_BASE_TICKS game ticks. Each speed
// upgrade shaves CRAFT_SPEED_TICKS off the interval (min 4 ticks ≈ 5/s).
// Craft jobs route through the crafter that owns the pattern, so a step's
// rate is always the rate of the crafter it runs on.
const CRAFT_BASE_TICKS = 60;
const CRAFT_SPEED_TICKS = 12;

// Ended jobs stay in _jobs this long so monitors/UIs can show their final
// state (done/failed/cancelled) instead of the row blinking out of existence.
const JOB_RETENTION_MS = 60000;

// Pickaxe-style drop overrides for the Block Breaker: mining the block yields
// the material item, not the ore block itself. Value: [dropTypeId, count].
/** Tiered MA farmland: block id -> essence bonus added per harvest roll.
      Tier 1 (inferium farmland) gives +1, tier 5 (supremium) +5. */
const TIERED_FARMLANDS = Object.freeze({
  "ma:inferium_farmland": 1,
  "ma:prudentium_farmland": 2,
  "ma:tertium_farmland": 3,
  "ma:imperium_farmland": 4,
  "ma:supremium_farmland": 5,
});

/** A crop whose spec says "farmland" also accepts any tiered MA farmland. */
function farmlandHosts(typeId) {
  return typeId === "minecraft:farmland" || Object.hasOwn(TIERED_FARMLANDS, typeId);
}

/** Crop specs for the auto farmer: growth state, host block, seed, drop table. */
const FARM_CROPS = Object.freeze({
  "minecraft:wheat":       { seed: "minecraft:wheat_seeds",    state: "growth", mature: 7, host: "minecraft:farmland",
    drops: [["minecraft:wheat", 1, 1], ["minecraft:wheat_seeds", 0, 3]] },
  "minecraft:carrots":     { seed: "minecraft:carrot",         state: "growth", mature: 7, host: "minecraft:farmland",
    drops: [["minecraft:carrot", 1, 4]] },
  "minecraft:potatoes":    { seed: "minecraft:potato",         state: "growth", mature: 7, host: "minecraft:farmland",
    drops: [["minecraft:potato", 1, 4], ["minecraft:poisonous_potato", 0, 1]] },
  "minecraft:beetroot":    { seed: "minecraft:beetroot_seeds", state: "growth", mature: 7, host: "minecraft:farmland",
    drops: [["minecraft:beetroot", 1, 1], ["minecraft:beetroot_seeds", 0, 3]] },
  "minecraft:nether_wart": { seed: "minecraft:nether_wart",    state: "age",    mature: 3, host: "minecraft:soul_sand",
    drops: [["minecraft:nether_wart", 2, 4]] },
  // Mystical Agriculture–style essence crops. They only mature under a
  // farmer's care (natural growth chance below) or bonemeal feed.
  "ma:inferium_crop": { seed: "ma:inferium_seeds", state: "ma:growth", mature: 7, host: "minecraft:farmland",  drops: [["ma:inferium_essence", 1, 2]] },
  "ma:nature_crop":   { seed: "ma:nature_seeds",   state: "ma:growth", mature: 7, host: "minecraft:farmland",  drops: [["ma:nature_essence", 1, 2]] },
  "ma:coal_crop":     { seed: "ma:coal_seeds",     state: "ma:growth", mature: 7, host: "minecraft:farmland",  drops: [["ma:coal_essence", 1, 2]] },
  "ma:iron_crop":     { seed: "ma:iron_seeds",     state: "ma:growth", mature: 7, host: "minecraft:farmland",  drops: [["ma:iron_essence", 1, 2]] },
  "ma:gold_crop":     { seed: "ma:gold_seeds",     state: "ma:growth", mature: 7, host: "minecraft:farmland",  drops: [["ma:gold_essence", 1, 2]] },
  "ma:copper_crop":   { seed: "ma:copper_seeds",   state: "ma:growth", mature: 7, host: "minecraft:farmland",  drops: [["ma:copper_essence", 1, 2]] },
  "ma:quartz_crop":   { seed: "ma:quartz_seeds",   state: "ma:growth", mature: 7, host: "minecraft:farmland",  drops: [["ma:quartz_essence", 1, 2]] },
  "ma:diamond_crop":  { seed: "ma:diamond_seeds",  state: "ma:growth", mature: 7, host: "minecraft:farmland",  drops: [["ma:diamond_essence", 1, 2]] },
  "ma:stone_crop":    { seed: "ma:stone_seeds",    state: "ma:growth", mature: 7, host: "minecraft:farmland",  drops: [["ma:stone_essence", 1, 2]] },
  "ma:redstone_crop": { seed: "ma:redstone_seeds", state: "ma:growth", mature: 7, host: "minecraft:farmland",  drops: [["ma:redstone_essence", 1, 2]] },
  "ma:emerald_crop":  { seed: "ma:emerald_seeds",  state: "ma:growth", mature: 7, host: "minecraft:farmland",  drops: [["ma:emerald_essence", 1, 2]] },
  "ma:lapis_crop":    { seed: "ma:lapis_seeds",    state: "ma:growth", mature: 7, host: "minecraft:farmland",  drops: [["ma:lapis_essence", 1, 2]] },
  "ma:ocean_crop":    { seed: "ma:ocean_seeds",    state: "ma:growth", mature: 7, host: "minecraft:farmland",  drops: [["ma:ocean_essence", 1, 2]] },
  "ma:glowstone_crop":{ seed: "ma:glowstone_seeds",state: "ma:growth", mature: 7, host: "minecraft:farmland",  drops: [["ma:glowstone_essence", 1, 2]] },
  "ma:bone_crop":     { seed: "ma:bone_seeds",     state: "ma:growth", mature: 7, host: "minecraft:farmland",  drops: [["ma:bone_essence", 1, 2]] },
  "ma:dye_crop":      { seed: "ma:dye_seeds",      state: "ma:growth", mature: 7, host: "minecraft:farmland",  drops: [["ma:dye_essence", 1, 2]] },
  "ma:dirt_crop":     { seed: "ma:dirt_seeds",     state: "ma:growth", mature: 7, host: "minecraft:farmland",  drops: [["ma:dirt_essence", 1, 2]] },
  "ma:sand_crop":     { seed: "ma:sand_seeds",     state: "ma:growth", mature: 7, host: "minecraft:farmland",  drops: [["ma:sand_essence", 1, 2]] },
  "ma:fire_crop":     { seed: "ma:fire_seeds",     state: "ma:growth", mature: 7, host: "minecraft:farmland",  drops: [["ma:fire_essence", 1, 2]] },
  "ma:water_crop":     { seed: "ma:water_seeds",     state: "ma:growth", mature: 7, host: "minecraft:farmland",  drops: [["ma:water_essence", 1, 2]] },
  "ma:wood_crop":      { seed: "ma:wood_seeds",      state: "ma:growth", mature: 7, host: "minecraft:farmland",  drops: [["ma:wood_essence", 1, 2]] },
  "ma:amethyst_crop": { seed: "ma:amethyst_seeds", state: "ma:growth", mature: 7, host: "minecraft:farmland",  drops: [["ma:amethyst_essence", 1, 2]] },
  "ma:experience_crop": { seed: "ma:experience_seeds", state: "ma:growth", mature: 7, host: "minecraft:farmland",  drops: [["ma:experience_essence", 1, 2]] },
  "ma:silicon_crop": { seed: "ma:silicon_seeds", state: "ma:growth", mature: 7, host: "minecraft:farmland",  drops: [["ma:silicon_essence", 1, 2]] },
  // Tiered inferium crops — more essence per harvest than T1 (1-2).
  "ma:inferium_crop_t2": { seed: "ma:inferium_seeds_t2", state: "ma:growth", mature: 7, host: "minecraft:farmland", drops: [["ma:inferium_essence", 2, 3]] },
  "ma:inferium_crop_t3": { seed: "ma:inferium_seeds_t3", state: "ma:growth", mature: 7, host: "minecraft:farmland", drops: [["ma:inferium_essence", 3, 4]] },
  "ma:inferium_crop_t4": { seed: "ma:inferium_seeds_t4", state: "ma:growth", mature: 7, host: "minecraft:farmland", drops: [["ma:inferium_essence", 4, 6]] },
  "ma:inferium_crop_t5": { seed: "ma:inferium_seeds_t5", state: "ma:growth", mature: 7, host: "minecraft:farmland", drops: [["ma:inferium_essence", 5, 7]] },
  "ma:netherite_crop":{ seed: "ma:netherite_seeds",state: "ma:growth", mature: 7, host: "minecraft:soul_sand", drops: [["ma:netherite_essence", 1, 2]] },
  "ma:witch_crop":             { seed: "ma:witch_seeds",         state: "ma:growth", mature: 7, host: "minecraft:farmland",       drops: [["ma:witch_essence", 1, 2]] },
  "ma:drowned_crop":           { seed: "ma:drowned_seeds",       state: "ma:growth", mature: 7, host: "minecraft:farmland",       drops: [["ma:drowned_essence", 1, 2]] },
  "ma:husk_crop":              { seed: "ma:husk_seeds",          state: "ma:growth", mature: 7, host: "minecraft:farmland",       drops: [["ma:husk_essence", 1, 2]] },
  "ma:stray_crop":             { seed: "ma:stray_seeds",         state: "ma:growth", mature: 7, host: "minecraft:farmland",       drops: [["ma:stray_essence", 1, 2]] },
  "ma:wither_skeleton_crop":   { seed: "ma:wither_skeleton_seeds",state: "ma:growth", mature: 7, host: "minecraft:soul_sand",      drops: [["ma:wither_skeleton_essence", 1, 2]] },
  "ma:magma_cube_crop":        { seed: "ma:magma_cube_seeds",    state: "ma:growth", mature: 7, host: "minecraft:soul_sand",      drops: [["ma:magma_cube_essence", 1, 2]] },
  "ma:phantom_crop":           { seed: "ma:phantom_seeds",       state: "ma:growth", mature: 7, host: "minecraft:farmland",       drops: [["ma:phantom_essence", 1, 2]] },
  "ma:shulker_crop":           { seed: "ma:shulker_seeds",       state: "ma:growth", mature: 7, host: "minecraft:end_stone",      drops: [["ma:shulker_essence", 1, 2]] },
  "ma:guardian_crop":          { seed: "ma:guardian_seeds",      state: "ma:growth", mature: 7, host: "minecraft:farmland",       drops: [["ma:guardian_essence", 1, 2]] },
  "ma:breeze_crop":            { seed: "ma:breeze_seeds",        state: "ma:growth", mature: 7, host: "minecraft:farmland",       drops: [["ma:breeze_essence", 1, 2]] },
  "ma:bogged_crop":            { seed: "ma:bogged_seeds",        state: "ma:growth", mature: 7, host: "minecraft:farmland",       drops: [["ma:bogged_essence", 1, 2]] },
  "ma:warden_crop":            { seed: "ma:warden_seeds",        state: "ma:growth", mature: 7, host: "minecraft:sculk",          drops: [["ma:warden_essence", 1, 2]] },
  "ma:hoglin_crop":            { seed: "ma:hoglin_seeds",        state: "ma:growth", mature: 7, host: "minecraft:soul_sand",      drops: [["ma:hoglin_essence", 1, 2]] },
  "ma:zombified_piglin_crop":  { seed: "ma:zombified_piglin_seeds",state: "ma:growth", mature: 7, host: "minecraft:soul_sand",      drops: [["ma:zombified_piglin_essence", 1, 2]] },
  "ma:wither_crop":            { seed: "ma:wither_seeds",        state: "ma:growth", mature: 7, host: "minecraft:soul_sand",      drops: [["ma:wither_essence", 1, 2]] },
  "ma:ender_dragon_crop":      { seed: "ma:ender_dragon_seeds",  state: "ma:growth", mature: 7, host: "minecraft:end_stone",      drops: [["ma:ender_dragon_essence", 1, 2]] },
  "ma:cow_crop":               { seed: "ma:cow_seeds",           state: "ma:growth", mature: 7, host: "minecraft:farmland",       drops: [["ma:cow_essence", 1, 2]] },
  "ma:pig_crop":               { seed: "ma:pig_seeds",           state: "ma:growth", mature: 7, host: "minecraft:farmland",       drops: [["ma:pig_essence", 1, 2]] },
  "ma:sheep_crop":             { seed: "ma:sheep_seeds",         state: "ma:growth", mature: 7, host: "minecraft:farmland",       drops: [["ma:sheep_essence", 1, 2]] },
  "ma:chicken_crop":           { seed: "ma:chicken_seeds",       state: "ma:growth", mature: 7, host: "minecraft:farmland",       drops: [["ma:chicken_essence", 1, 2]] },
  "ma:rabbit_crop":            { seed: "ma:rabbit_seeds",        state: "ma:growth", mature: 7, host: "minecraft:farmland",       drops: [["ma:rabbit_essence", 1, 2]] },
  "ma:squid_crop":             { seed: "ma:squid_seeds",         state: "ma:growth", mature: 7, host: "minecraft:farmland",       drops: [["ma:squid_essence", 1, 2]] },
  "ma:glow_squid_crop":        { seed: "ma:glow_squid_seeds",    state: "ma:growth", mature: 7, host: "minecraft:farmland",       drops: [["ma:glow_squid_essence", 1, 2]] },
  "ma:turtle_crop":            { seed: "ma:turtle_seeds",        state: "ma:growth", mature: 7, host: "minecraft:farmland",       drops: [["ma:turtle_essence", 1, 2]] },
  "ma:bee_crop":               { seed: "ma:bee_seeds",           state: "ma:growth", mature: 7, host: "minecraft:farmland",       drops: [["ma:bee_essence", 1, 2]] },
  "ma:frog_crop":              { seed: "ma:frog_seeds",          state: "ma:growth", mature: 7, host: "minecraft:farmland",       drops: [["ma:frog_essence", 1, 2]] },
  "ma:panda_crop":             { seed: "ma:panda_seeds",         state: "ma:growth", mature: 7, host: "minecraft:farmland",       drops: [["ma:panda_essence", 1, 2]] },
  "ma:polar_bear_crop":        { seed: "ma:polar_bear_seeds",    state: "ma:growth", mature: 7, host: "minecraft:farmland",       drops: [["ma:polar_bear_essence", 1, 2]] },
  "ma:iron_golem_crop":        { seed: "ma:iron_golem_seeds",    state: "ma:growth", mature: 7, host: "minecraft:farmland",       drops: [["ma:iron_golem_essence", 1, 2]] },
  "ma:snow_golem_crop":        { seed: "ma:snow_golem_seeds",    state: "ma:growth", mature: 7, host: "minecraft:farmland",       drops: [["ma:snow_golem_essence", 1, 2]] },
  "ma:sniffer_crop":           { seed: "ma:sniffer_seeds",       state: "ma:growth", mature: 7, host: "minecraft:farmland",       drops: [["ma:sniffer_essence", 1, 2]] },
  "ma:armadillo_crop":         { seed: "ma:armadillo_seeds",     state: "ma:growth", mature: 7, host: "minecraft:farmland",       drops: [["ma:armadillo_essence", 1, 2]] },
  "ma:strider_crop":           { seed: "ma:strider_seeds",       state: "ma:growth", mature: 7, host: "minecraft:soul_sand",      drops: [["ma:strider_essence", 1, 2]] },
  "ma:mooshroom_crop":         { seed: "ma:mooshroom_seeds",     state: "ma:growth", mature: 7, host: "minecraft:farmland",       drops: [["ma:mooshroom_essence", 1, 2]] },
  "ma:vindicator_crop":        { seed: "ma:vindicator_seeds",    state: "ma:growth", mature: 7, host: "minecraft:farmland",       drops: [["ma:vindicator_essence", 1, 2]] },
  "ma:evoker_crop":            { seed: "ma:evoker_seeds",        state: "ma:growth", mature: 7, host: "minecraft:farmland",       drops: [["ma:evoker_essence", 1, 2]] },
  "ma:pillager_crop":          { seed: "ma:pillager_seeds",      state: "ma:growth", mature: 7, host: "minecraft:farmland",       drops: [["ma:pillager_essence", 1, 2]] },
  "ma:nether_crop":   { seed: "ma:nether_seeds",   state: "ma:growth", mature: 7, host: "minecraft:soul_sand", drops: [["ma:nether_essence", 1, 2]] },
  "ma:end_crop":      { seed: "ma:end_seeds",      state: "ma:growth", mature: 7, host: "minecraft:end_stone", drops: [["ma:end_essence", 1, 2]] },
  // Mob-drop essence crops (soul essence seeds).
  "ma:zombie_crop":   { seed: "ma:zombie_seeds",   state: "ma:growth", mature: 7, host: "minecraft:farmland",  drops: [["ma:zombie_essence", 1, 2]] },
  "ma:skeleton_crop": { seed: "ma:skeleton_seeds", state: "ma:growth", mature: 7, host: "minecraft:farmland",  drops: [["ma:skeleton_essence", 1, 2]] },
  "ma:spider_crop":   { seed: "ma:spider_seeds",   state: "ma:growth", mature: 7, host: "minecraft:farmland",  drops: [["ma:spider_essence", 1, 2]] },
  "ma:creeper_crop":  { seed: "ma:creeper_seeds",  state: "ma:growth", mature: 7, host: "minecraft:farmland",  drops: [["ma:creeper_essence", 1, 2]] },
  "ma:slime_crop":    { seed: "ma:slime_seeds",    state: "ma:growth", mature: 7, host: "minecraft:farmland",  drops: [["ma:slime_essence", 1, 2]] },
  "ma:enderman_crop": { seed: "ma:enderman_seeds", state: "ma:growth", mature: 7, host: "minecraft:farmland",  drops: [["ma:enderman_essence", 1, 2]] },
  "ma:blaze_crop":    { seed: "ma:blaze_seeds",    state: "ma:growth", mature: 7, host: "minecraft:soul_sand", drops: [["ma:blaze_essence", 1, 2]] },
  "ma:ghast_crop":    { seed: "ma:ghast_seeds",    state: "ma:growth", mature: 7, host: "minecraft:soul_sand", drops: [["ma:ghast_essence", 1, 2]] },
});

/** What a seed plants and where it can go. Order = planting preference. */
const FARM_SEEDS = Object.freeze([
  ["minecraft:wheat_seeds",    "minecraft:wheat"],
  ["minecraft:carrot",         "minecraft:carrots"],
  ["minecraft:potato",         "minecraft:potatoes"],
  ["minecraft:beetroot_seeds", "minecraft:beetroot"],
  ["minecraft:nether_wart",    "minecraft:nether_wart"],
  ["minecraft:melon_seeds",    "minecraft:melon_stem"],
  ["minecraft:pumpkin_seeds",  "minecraft:pumpkin_stem"],
  ["ma:inferium_seeds", "ma:inferium_crop"],
  ["ma:inferium_seeds_t2", "ma:inferium_crop_t2"],
  ["ma:inferium_seeds_t3", "ma:inferium_crop_t3"],
  ["ma:inferium_seeds_t4", "ma:inferium_crop_t4"],
  ["ma:inferium_seeds_t5", "ma:inferium_crop_t5"],
  ["ma:nature_seeds",   "ma:nature_crop"],
  ["ma:coal_seeds",     "ma:coal_crop"],
  ["ma:iron_seeds",     "ma:iron_crop"],
  ["ma:gold_seeds",     "ma:gold_crop"],
  ["ma:copper_seeds",   "ma:copper_crop"],
  ["ma:quartz_seeds",   "ma:quartz_crop"],
  ["ma:diamond_seeds",  "ma:diamond_crop"],
  ["ma:stone_seeds",    "ma:stone_crop"],
  ["ma:redstone_seeds", "ma:redstone_crop"],
  ["ma:emerald_seeds",  "ma:emerald_crop"],
  ["ma:lapis_seeds",    "ma:lapis_crop"],
  ["ma:ocean_seeds",    "ma:ocean_crop"],
  ["ma:glowstone_seeds","ma:glowstone_crop"],
  ["ma:bone_seeds",     "ma:bone_crop"],
  ["ma:dye_seeds",      "ma:dye_crop"],
  ["ma:netherite_seeds","ma:netherite_crop"],
  ["ma:witch_seeds",             "ma:witch_crop"],
  ["ma:drowned_seeds",           "ma:drowned_crop"],
  ["ma:husk_seeds",              "ma:husk_crop"],
  ["ma:stray_seeds",             "ma:stray_crop"],
  ["ma:wither_skeleton_seeds",   "ma:wither_skeleton_crop"],
  ["ma:magma_cube_seeds",        "ma:magma_cube_crop"],
  ["ma:phantom_seeds",           "ma:phantom_crop"],
  ["ma:shulker_seeds",           "ma:shulker_crop"],
  ["ma:guardian_seeds",          "ma:guardian_crop"],
  ["ma:breeze_seeds",            "ma:breeze_crop"],
  ["ma:bogged_seeds",            "ma:bogged_crop"],
  ["ma:warden_seeds",            "ma:warden_crop"],
  ["ma:hoglin_seeds",            "ma:hoglin_crop"],
  ["ma:zombified_piglin_seeds",  "ma:zombified_piglin_crop"],
  ["ma:wither_seeds",            "ma:wither_crop"],
  ["ma:ender_dragon_seeds",      "ma:ender_dragon_crop"],
  ["ma:cow_seeds",               "ma:cow_crop"],
  ["ma:pig_seeds",               "ma:pig_crop"],
  ["ma:sheep_seeds",             "ma:sheep_crop"],
  ["ma:chicken_seeds",           "ma:chicken_crop"],
  ["ma:rabbit_seeds",            "ma:rabbit_crop"],
  ["ma:squid_seeds",             "ma:squid_crop"],
  ["ma:glow_squid_seeds",        "ma:glow_squid_crop"],
  ["ma:turtle_seeds",            "ma:turtle_crop"],
  ["ma:bee_seeds",               "ma:bee_crop"],
  ["ma:frog_seeds",              "ma:frog_crop"],
  ["ma:panda_seeds",             "ma:panda_crop"],
  ["ma:polar_bear_seeds",        "ma:polar_bear_crop"],
  ["ma:iron_golem_seeds",        "ma:iron_golem_crop"],
  ["ma:snow_golem_seeds",        "ma:snow_golem_crop"],
  ["ma:sniffer_seeds",           "ma:sniffer_crop"],
  ["ma:armadillo_seeds",         "ma:armadillo_crop"],
  ["ma:strider_seeds",           "ma:strider_crop"],
  ["ma:mooshroom_seeds",         "ma:mooshroom_crop"],
  ["ma:vindicator_seeds",        "ma:vindicator_crop"],
  ["ma:evoker_seeds",            "ma:evoker_crop"],
  ["ma:pillager_seeds",          "ma:pillager_crop"],
  ["ma:nether_seeds",   "ma:nether_crop"],
  ["ma:end_seeds",      "ma:end_crop"],
  ["ma:zombie_seeds",   "ma:zombie_crop"],
  ["ma:skeleton_seeds", "ma:skeleton_crop"],
  ["ma:spider_seeds",   "ma:spider_crop"],
  ["ma:creeper_seeds",  "ma:creeper_crop"],
  ["ma:slime_seeds",    "ma:slime_crop"],
  ["ma:enderman_seeds", "ma:enderman_crop"],
  ["ma:blaze_seeds",    "ma:blaze_crop"],
  ["ma:ghast_seeds",    "ma:ghast_crop"],
]);

/** Field fruits — broken when grown; stems stay and regrow. */
const FARM_FRUITS = Object.freeze({
  "minecraft:melon":   [["minecraft:melon_slice", 3, 7]],
  "minecraft:pumpkin": [["minecraft:pumpkin", 1, 1]],
});

const TILLABLE = Object.freeze(["minecraft:dirt", "minecraft:grass_block", "minecraft:dirt_path", "minecraft:coarse_dirt"]);

const SAPLING_PLANTS = Object.freeze([
  ["minecraft:oak_sapling", "minecraft:oak_sapling"], ["minecraft:birch_sapling", "minecraft:birch_sapling"],
  ["minecraft:spruce_sapling", "minecraft:spruce_sapling"], ["minecraft:jungle_sapling", "minecraft:jungle_sapling"],
  ["minecraft:acacia_sapling", "minecraft:acacia_sapling"], ["minecraft:dark_oak_sapling", "minecraft:dark_oak_sapling"],
  ["minecraft:cherry_sapling", "minecraft:cherry_sapling"], ["minecraft:pale_oak_sapling", "minecraft:pale_oak_sapling"],
  ["minecraft:mangrove_propagule", "minecraft:mangrove_propagule"], ["minecraft:azalea", "minecraft:azalea"],
  // Orchard resource trees — the sapling item is the seed (crafted or a
  // rare leaf drop); acorns are crafting material only.
  ["orchard:coal_sapling", "orchard:coal_sapling"], ["orchard:iron_sapling", "orchard:iron_sapling"],
  ["orchard:gold_sapling", "orchard:gold_sapling"], ["orchard:copper_sapling", "orchard:copper_sapling"],
  ["orchard:quartz_sapling", "orchard:quartz_sapling"], ["orchard:diamond_sapling", "orchard:diamond_sapling"],
  ["orchard:dirt_sapling", "orchard:dirt_sapling"], ["orchard:petrified_sapling", "orchard:petrified_sapling"],
  ["orchard:clay_sapling", "orchard:clay_sapling"], ["orchard:gravel_sapling", "orchard:gravel_sapling"],
  ["orchard:sand_sapling", "orchard:sand_sapling"], ["orchard:cottonwood_sapling", "orchard:cottonwood_sapling"],
  ["orchard:redstone_sapling", "orchard:redstone_sapling"], ["orchard:lapis_sapling", "orchard:lapis_sapling"],
  ["orchard:emerald_sapling", "orchard:emerald_sapling"], ["orchard:netherrack_sapling", "orchard:netherrack_sapling"],
  ["orchard:glowstone_sapling", "orchard:glowstone_sapling"], ["orchard:obsidian_sapling", "orchard:obsidian_sapling"],
  ["orchard:prosperity_sapling", "orchard:prosperity_sapling"], ["orchard:donut_sapling", "orchard:donut_sapling"],
  ["orchard:cookie_sapling", "orchard:cookie_sapling"],
]);
// Sapling/propagule blocks — grown by the planter, never "harvested" by the
// farmer's generic crop path. The regex catches other add-ons' saplings too.
const SAPLING_BLOCKS = new Set(SAPLING_PLANTS.map(([, s]) => s));
const NOT_A_CROP = /sapling|propagule|_stem$|fire$|bamboo$/i;

const SAPLING_SOIL = Object.freeze([
  "minecraft:dirt", "minecraft:grass_block", "minecraft:podzol", "minecraft:dirt_path",
  "minecraft:coarse_dirt", "minecraft:dirt_with_roots", "minecraft:moss_block", "minecraft:mud",
  "minecraft:muddy_mangrove_roots", "minecraft:farmland",
]);

/** Orchard: sapling block → its leaf block id (used when a planted orchard
 * sapling matures into a tree — leaves are what drop resin/acorns). */
const ORCHARD_SAPLINGS = Object.freeze(Object.fromEntries(
  [
    "dirt", "petrified", "clay", "gravel", "sand", "coal", "cottonwood",
    "iron", "copper", "gold", "redstone", "lapis", "diamond", "emerald",
    "quartz", "netherrack", "glowstone", "obsidian", "prosperity",
    "donut", "cookie",
  ].map(t => [`orchard:${t}_sapling`, `orchard:${t}_leaves`])
));

/** Block-breaker leaf drops: resin + acorn per orchard leaf type. */
const ORCHARD_LEAF_DROPS = Object.freeze(Object.fromEntries(
  Object.keys(ORCHARD_SAPLINGS).map(s => {
    const t = s.slice(8, -8); // strip orchard: / _sapling
    return [`orchard:${t}_leaves`, [[`orchard:${t}_resin`, 1, 2], [`orchard:${t}_acorn`, 0, 2]]];
  })
));

/** Rancher species tables. */
const RANCH_MILK = Object.freeze({ "minecraft:cow": true, "minecraft:mooshroom": true, "minecraft:goat": true });
const RANCH_SHEAR = Object.freeze({ "minecraft:sheep": true });
const RANCH_FOOD = Object.freeze({
  "minecraft:cow": "minecraft:wheat",
  "minecraft:mooshroom": "minecraft:wheat",
  "minecraft:sheep": "minecraft:wheat",
  "minecraft:goat": "minecraft:wheat",
  "minecraft:pig": "minecraft:carrot",
  "minecraft:rabbit": "minecraft:carrot",
  "minecraft:chicken": "minecraft:wheat_seeds",
});

const ORE_DROPS = {
  "minecraft:coal_ore": ["minecraft:coal", 1],
  "minecraft:deepslate_coal_ore": ["minecraft:coal", 1],
  "minecraft:iron_ore": ["minecraft:raw_iron", 1],
  "minecraft:deepslate_iron_ore": ["minecraft:raw_iron", 1],
  "minecraft:copper_ore": ["minecraft:raw_copper", 3],
  "minecraft:deepslate_copper_ore": ["minecraft:raw_copper", 3],
  "minecraft:gold_ore": ["minecraft:raw_gold", 1],
  "minecraft:deepslate_gold_ore": ["minecraft:raw_gold", 1],
  "minecraft:redstone_ore": ["minecraft:redstone", 4],
  "minecraft:deepslate_redstone_ore": ["minecraft:redstone", 4],
  "minecraft:lapis_ore": ["minecraft:lapis_lazuli", 6],
  "minecraft:deepslate_lapis_ore": ["minecraft:lapis_lazuli", 6],
  "minecraft:diamond_ore": ["minecraft:diamond", 1],
  "minecraft:deepslate_diamond_ore": ["minecraft:diamond", 1],
  "minecraft:emerald_ore": ["minecraft:emerald", 1],
  "minecraft:deepslate_emerald_ore": ["minecraft:emerald", 1],
  "minecraft:quartz_ore": ["minecraft:quartz", 1],
  "minecraft:nether_gold_ore": ["minecraft:gold_nugget", 4],
  "minecraft:glowstone": ["minecraft:glowstone_dust", 3],
  "minecraft:amethyst_cluster": ["minecraft:amethyst_shard", 4],
  "rs:silicon_ore": ["rs:silicon", 2],
  "rs:deepslate_silicon_ore": ["rs:silicon", 2],
};

// Blocks the Block Breaker must never touch.
const UNBREAKABLE = new Set([
  "minecraft:air",
  "minecraft:bedrock",
  "minecraft:barrier",
  "minecraft:command_block",
  "minecraft:chain_command_block",
  "minecraft:repeating_command_block",
  "minecraft:structure_block",
  "minecraft:structure_void",
  "minecraft:jigsaw",
  "minecraft:end_portal",
  "minecraft:end_portal_frame",
  "minecraft:end_gateway",
  "minecraft:moving_block",
  "minecraft:invisible_bedrock",
]);

export class AutomationEngine {
  /**
   * @param {object} deps
   * @param {import("../network/networkManager.js").NetworkManager} deps.networkManager
   * @param {import("./deviceRegistry.js").DeviceRegistry} deps.deviceRegistry
   * @param {import("./inventoryAdapter.js").InventoryAdapter} deps.inventoryAdapter
   * @param {import("../storage/fluidManager.js").FluidRegistry} deps.fluidRegistry
   * @param {Function} deps.ItemStack
   * @param {object} [deps.EnchantmentTypes]
   */
  constructor(deps) {
    this.networkManager = deps.networkManager;
    this.deviceRegistry = deps.deviceRegistry;
    this.inventoryAdapter = deps.inventoryAdapter;
    this.fluidRegistry = deps.fluidRegistry;
    this.ItemStack = deps.ItemStack;
    this.EnchantmentTypes = deps.EnchantmentTypes || null;
    this.store = deps.store || null;
    this._tick = 0;
    this._absorbAt = new Map();
    this._skyCache = new Map();
    this._elevatorCd = new Map();
    this._ranchCd = new Map(); // device key -> engine tick of last absorb
    this._jobs = []; // chained craft requests, see _tickJobs
    try {
      this.fluidRegistry.registerFluid({
        id: "rs:xp", name: "Liquid XP",
        bucketItemId: "minecraft:experience_bottle",
        emptyContainerId: "minecraft:glass_bottle",
      });
    } catch (e) {}
    // Self-healing device index: any automation block found near a player that
    // isn't registered gets adopted. Covers devices whose index entry was lost
    // on world reload or placed before the pack loaded.
    system.runInterval(() => this._lazyRescan(), 300);
  }

  /** Self-heal for missing device registrations: sweep stored device-config
      positions plus the spatial index and re-register anything dropped. */
  _lazyRescan() {
    const rescanT0 = Date.now();
    const known = this.deviceRegistry.getAllDeviceKeys();
    // Pass 1: re-register at every stored device-config position. Configs
    // survive index loss, so a device that got unregistered self-heals
    // anywhere in the world — no player proximity needed.
    try {
      for (const id of world.getDynamicPropertyIds()) {
        const m = /^rs:devcfg:(.+):len$/.exec(id);
        if (!m || m[1] in known) continue;
        const key = m[1];
        let parsed;
        try { parsed = parsePosKey(key); } catch (e) { continue; }
        let b = null;
        try { b = world.getDimension(parsed.dimensionId).getBlock(parsed.location); } catch (e) { continue; }
        if (!b || !AUTOMATION_DEVICE_TYPES.has(b.typeId)) continue;
        this.deviceRegistry.register(key, b.typeId);
        known[key] = b.typeId;
      }
    } catch (e) {}
    // Pass 2: blocks near players — covers devices that never got a config.
    for (const player of world.getAllPlayers()) {
      const dim = player.dimension;
      const l = player.location;
      for (let dx = -10; dx <= 10; dx++) {
        for (let dy = -4; dy <= 8; dy++) {
          for (let dz = -10; dz <= 10; dz++) {
            let b = null;
            try { b = dim.getBlock({ x: l.x + dx, y: l.y + dy, z: l.z + dz }); } catch (e) { continue; }
            if (!b || !AUTOMATION_DEVICE_TYPES.has(b.typeId)) continue;
            const key = posKey(dim.id, b.location);
            if (!(key in known)) {
              this.deviceRegistry.register(key, b.typeId);
              known[key] = b.typeId;
            }
          }
        }
      }
    }
    const rescanMs = Date.now() - rescanT0;
    if (rescanMs > 100) {
      console.warn(`[RS-Auto] slow _lazyRescan: ${rescanMs}ms devices=${Object.keys(known).length}`);
    }
  }

  /**
   * Tick all registered automation devices across loaded dimensions.
   * @param {(dimId: string) => object|null} getDimension
   */
  // ---------- power ----------

  /** Dynamic-property key prefix for a device's stored energy buffer. */
  _powerKey(network) {
    const c = (network.controllers || [])[0];
    return c ? `rs:power:${c.key}` : null;
  }

  /** Stored-energy capacity for a device — passive reserves buffer solar/lunar/wind output. */
  _energyCap(network) {
    const c = (network.controllers || [])[0];
    if (!c) return 0;
    return c.typeId === RS_BLOCKS.CREATIVE_CONTROLLER ? POWER.CREATIVE_CAPACITY : POWER.CONTROLLER_CAPACITY;
  }

  /** Current stored energy of a device (0 when unknown). */
  energyOf(network) {
    const key = this._powerKey(network);
    const stored = key ? Number(this.store.get(key, 0)) || 0 : 0;
    return { stored, cap: this._energyCap(network) };
  }

  /** Add generated power to a device's buffer, clamped to capacity. */
  _addPower(network, n) {
    const key = this._powerKey(network);
    if (!key || n <= 0) return;
    const cap = this._energyCap(network);
    const stored = Number(this.store.get(key, 0)) || 0;
    if (stored >= cap) return;
    this.store.set(key, Math.min(cap, stored + n));
  }

  /** Try to draw `amount` from a device's buffer; returns true when affordable. */
  _spendPower(network, n) {
    if (!n) return true;
    const key = this._powerKey(network);
    if (!key) return true; // no controller → passive (shouldn't happen on active nets)
    if (this._energyCap(network) >= POWER.CREATIVE_CAPACITY) return true;
    const stored = Number(this.store.get(key, 0)) || 0;
    if (stored < n) return false;
    this.store.set(key, stored - n);
    return true;
  }

  /** Cheap sky check — cached ~40 ticks per generator position. */
  _skyExposed(key, dim, loc) {
    const c = this._skyCache.get(key);
    if (c && this._tick - c.at < 40) return c.yes;
    let yes = true;
    for (let dy = 1; dy <= 20; dy++) {
      let b = null;
      try { b = dim.getBlock({ x: loc.x, y: loc.y + dy, z: loc.z }); } catch (e) { yes = false; break; }
      if (!b) break;
      if (!b.isAir && !b.isLiquid) { yes = false; break; }
    }
    this._skyCache.set(key, { at: this._tick, yes });
    return yes;
  }

  /** Sun factor: 0 at night, 1 at noon. */
  _sunFactor(dim) {
    try {
      const t = dim.getTimeOfDay() % 24000;
      if (t < 0 || t > 12300) return 0;
      return Math.max(0, Math.sin(Math.PI * (t / 12300)));
    } catch (e) { return 0.5; }
  }

  /** Moon factor: 0 by day, peaked ~midnight, scaled by phase (0=full). */
  _moonFactor(dim) {
    try {
      const t = dim.getTimeOfDay() % 24000;
      if (t < 13000 || t > 23400) return 0;
      const elev = Math.max(0, Math.sin(Math.PI * ((t - 13000) / 10400)));
      const day = Math.floor((dim.getAbsoluteTime() || 0) / 24000);
      const brightness = [1.0, 0.75, 0.5, 0.25, 0.1, 0.25, 0.5, 0.75][day % 8] ?? 0.5;
      return elev * brightness;
    } catch (e) { return 0.5; }
  }

  /** Windmill: higher Y → more. */
  _windFactor(loc) {
    const f = Math.max(0, Math.min(1, (loc.y + 64) / 384));
    return 0.2 + 0.8 * f;
  }

  /** Flip a device's rs:active block state to match its working status. */
  _setActive(block, on) {
    try {
      if (block.permutation.getState("rs:active") === on) return;
      block.setPermutation(block.permutation.withState("rs:active", on));
    } catch {
      // Block has no rs:active state — nothing to flip
    }
  }

  /** The 20-tick device loop: walks every registered device, skips passive/
            form-only types, unregisters vanished blocks, honors enabled/redstone
            gates, then dispatches to the per-type tick* handlers. Crafters run
            first, highest priority value first (RS priority semantics). */
  tickAll(getDimension) {
    const tickT0 = Date.now();
    this._getDimension = getDimension;
    this._tick += 1;
    const index = this.deviceRegistry.getAllDeviceKeys();
    // Crafters run highest-priority first (RS priority semantics).
    const entries = Object.entries(index).sort((a, b) => {
      const aCrafter = a[1] === RS_BLOCKS.CRAFTER;
      const bCrafter = b[1] === RS_BLOCKS.CRAFTER;
      if (aCrafter === bCrafter) return 0;
      return aCrafter ? -1 : 1;
    });
    entries.sort((a, b) => {
      if (a[1] !== RS_BLOCKS.CRAFTER || b[1] !== RS_BLOCKS.CRAFTER) return 0;
      const pa = Number(this.deviceRegistry.getConfig(a[0]).priority) || 0;
      const pb = Number(this.deviceRegistry.getConfig(b[0]).priority) || 0;
      return pb - pa;
    });

    for (const [key, typeId] of entries) {
      if (typeId === RS_BLOCKS.EXTERNAL_STORAGE) continue; // Passive mount, no tick needed
      if (typeId === RS_BLOCKS.RELAY) continue; // Passive gate in the network graph
      if (typeId === RS_BLOCKS.WIRELESS_TRANSMITTER) continue; // Passive beacon
      if (typeId === RS_BLOCKS.NETWORK_TRANSMITTER) continue; // Passive link
      if (typeId === RS_BLOCKS.NETWORK_RECEIVER) continue; // Passive endpoint
      if (typeId === RS_BLOCKS.AUTOCRAFTER_MANAGER) continue; // Form UI only
      if (typeId === RS_BLOCKS.AUTOCRAFTING_MONITOR) continue; // Form UI only
      if (typeId === RS_BLOCKS.SECURITY_MANAGER) continue; // Permission store

      const { dimensionId, location } = parsePosKey(key);
      const dimension = getDimension(dimensionId);
      if (!dimension) continue;

      let block;
      try {
        block = dimension.getBlock(location);
      } catch {
        continue; // Unloaded chunk
      }
      if (!block || block.typeId !== typeId) {
        // Block was removed externally (explosion, setblock, etc.)
        this.deviceRegistry.unregister(key);
        continue;
      }

      const cfg = this.deviceRegistry.getConfig(key, typeId);
      if (cfg.enabled === false) { this._setGate(key, cfg, "disabled"); this._setActive(block, false); continue; }
      if (!this._allowedByRedstone(block, cfg)) { this._setGate(key, cfg, "redstone"); this._setActive(block, false); continue; }

      let network;
      try {
        network = discoverNetwork(dimension, location);
      } catch (e) {
        this._setGate(key, cfg, `net-err:${String(e && e.message || e).slice(0, 40)}`);
        this._setActive(block, false);
        continue;
      }
      if (!network.active) { this._setGate(key, cfg, "no-network"); this._setActive(block, false); continue; }

      const offset = getDeviceTargetOffset(block, cfg.direction);
      const targetLoc = addVec(location, offset);

      const powerCost = POWER.COSTS[typeId] || 0;
      const genRate = POWER.GEN_RATES[typeId] || 0;

      // Starved for even one op → flag it instead of silently skipping.
      if (powerCost && this._energyCap(network) < POWER.CREATIVE_CAPACITY && this.energyOf(network).stored < powerCost) {
        this._setGate(key, cfg, "no-power");
        this._setActive(block, false);
        continue;
      }
      this._setGate(key, cfg, "ok");
      this._setActive(block, true);

      try {
      const devT0 = Date.now();
      switch (typeId) {
        case RS_BLOCKS.SOLAR_PANEL:
        case RS_BLOCKS.SOLAR_PANEL_2:
        case RS_BLOCKS.SOLAR_PANEL_3:
          if (this._skyExposed(key, dimension, location)) {
            this._addPower(network, Math.round(genRate * this._sunFactor(dimension)));
          }
          break;
        case RS_BLOCKS.LUNAR_PANEL:
        case RS_BLOCKS.LUNAR_PANEL_2:
        case RS_BLOCKS.LUNAR_PANEL_3:
          if (this._skyExposed(key, dimension, location)) {
            this._addPower(network, Math.round(genRate * this._moonFactor(dimension)));
          }
          break;
        case RS_BLOCKS.WINDMILL:
        case RS_BLOCKS.WINDMILL_2:
        case RS_BLOCKS.WINDMILL_3:
          this._addPower(network, Math.round(genRate * this._windFactor(location)));
          break;
        case RS_BLOCKS.ABSORBER:
          this.tickAbsorber(network, dimension, location, cfg);
          break;
        case RS_BLOCKS.STOCK_BOARD:
          this.tickStockBoard(network, dimension, key, location, cfg);
          break;
        case RS_BLOCKS.MOB_GRINDER:
          this.tickMobGrinder(network, dimension, location, block, cfg);
          break;
        case RS_BLOCKS.QUARRY:
          this.tickQuarry(network, dimension, key, location, cfg);
          break;
        case RS_BLOCKS.RECYCLER:
          this.tickRecycler(network, dimension, targetLoc, cfg);
          break;
        case RS_BLOCKS.FARMER:
          this.tickFarmer(network, dimension, key, location, block, cfg);
          break;
        case RS_BLOCKS.TREE_PLANTER:
          this.tickTreePlanter(network, dimension, key, location, block, cfg);
          break;
        case RS_BLOCKS.RANCHER:
          this.tickRancher(network, dimension, key, location, cfg);
          break;
        case RS_BLOCKS.XP_DRAIN:
          this.tickXpDrain(network, dimension, location, cfg);
          break;
        case RS_BLOCKS.XP_SHOWER:
          this.tickXpShower(network, dimension, location, cfg);
          break;
        case RS_BLOCKS.FAN:
        case RS_BLOCKS.CONVEYOR:
        case RS_BLOCKS.ELEVATOR:
          break; // fast-loop devices — handled by tickFast()
        case RS_BLOCKS.IMPORTER: {
          const ops = this._opsPerTick(cfg, 9);
          for (let i = 0; i < ops; i++) { if (powerCost && !this._spendPower(network, powerCost)) break; this.tickImporter(network, dimension, targetLoc, cfg); }
          break;
        }
        case RS_BLOCKS.EXPORTER: {
          const ops = this._opsPerTick(cfg, 9);
          for (let i = 0; i < ops; i++) { if (powerCost && !this._spendPower(network, powerCost)) break; this.tickExporter(network, dimension, targetLoc, cfg); }
          break;
        }
        case RS_BLOCKS.FLUID_IMPORTER:
          if (!powerCost || this._spendPower(network, powerCost)) this.tickFluidImporter(network, dimension, targetLoc, cfg);
          break;
        case RS_BLOCKS.FLUID_EXPORTER:
          if (!powerCost || this._spendPower(network, powerCost)) this.tickFluidExporter(network, dimension, targetLoc, cfg);
          break;
        case RS_BLOCKS.INTERFACE:
          if (!powerCost || this._spendPower(network, powerCost)) this.tickInterface(network, dimension, targetLoc, cfg);
          break;
        case RS_BLOCKS.CRAFTER:
          if (!powerCost || this._spendPower(network, powerCost)) this.tickCrafter(network, dimension, key, location, block, cfg);
          break;
        case RS_BLOCKS.BLOCK_PLACER: {
          const ops = this._opsPerTick(cfg, 20);
          for (let i = 0; i < ops; i++) { if (powerCost && !this._spendPower(network, powerCost)) break; this.tickBlockPlacer(network, dimension, targetLoc, cfg); }
          break;
        }
        case RS_BLOCKS.FLUID_PLACER:
          if (!powerCost || this._spendPower(network, powerCost)) this.tickFluidPlacer(network, dimension, targetLoc, cfg);
          break;
        case RS_BLOCKS.FLUID_ABSORBER: {
          // Absorbing from an infinite source every tick = a setType + vanilla
          // water-flow recalculation every second forever — the churn lags the
          // game. Cool the rate down; speed upgrades shorten the interval.
          const interval = Math.max(1, 4 - this._upCount(cfg, "rs:speed_upgrade"));
          const last = this._absorbAt.get(key) || -Infinity;
          if (this._tick - last >= interval) {
            const did = (!powerCost || this._spendPower(network, powerCost)) ? this.tickFluidAbsorber(network, dimension, targetLoc, cfg) : 0;
            if (did) this._absorbAt.set(key, this._tick);
          }
          break;
        }
        case RS_BLOCKS.BLOCK_BREAKER: {
          const ops = this._opsPerTick(cfg, 20);
          for (let i = 0; i < ops; i++) { if (powerCost && !this._spendPower(network, powerCost)) break; this.tickBlockBreaker(network, dimension, targetLoc, cfg); }
          break;
        }
        case RS_BLOCKS.DETECTOR:
          if (!powerCost || this._spendPower(network, powerCost)) this.tickDetector(network, dimension, key, block, cfg);
          break;
        case RS_BLOCKS.STORAGE_MONITOR:
          if (!powerCost || this._spendPower(network, powerCost)) this.tickStorageMonitor(network, dimension, key, block, cfg);
          break;
        case RS_BLOCKS.DISK_INTERFACE: {
          const ops = this._opsPerTick(cfg, 9);
          for (let i = 0; i < ops; i++) { if (powerCost && !this._spendPower(network, powerCost)) break; this.tickDiskInterface(network, dimension, key, cfg); }
          break;
        }
        case RS_BLOCKS.FURNACE:
          if (!powerCost || this._spendPower(network, powerCost)) this.tickFurnace(network, dimension, key, location, cfg);
          break;
        case RS_BLOCKS.SMITHING_TABLE:
          if (!powerCost || this._spendPower(network, powerCost)) this.tickSmithing(network, dimension, key, location, cfg);
          break;
        case RS_BLOCKS.ANVIL:
          if (!powerCost || this._spendPower(network, powerCost)) this.tickAnvil(network, dimension, key, location, cfg);
          break;
        case RS_BLOCKS.ENCHANTING_TABLE:
          if (!powerCost || this._spendPower(network, powerCost)) this.tickEnchanting(network, dimension, key, location, cfg);
          break;
      }
      const devMs = Date.now() - devT0;
      if (devMs > 50) {
        console.warn(`[RS-Auto] slow device ${typeId} ${key}: ${devMs}ms`);
      }
      } catch (e) {
        this._setGate(key, cfg, `err:${String(e && e.message || e).slice(0, 60)}`);
      }
    }

    this._tickJobs(getDimension);
    this._tickKeepStock(getDimension);
    const tickMs = Date.now() - tickT0;
    if (tickMs > 200) {
      console.warn(
        `[RS-Auto] slow tickAll: ${tickMs}ms devices=${entries.length} jobs=${this._jobs.length}`
      );
    }
  }

  /** Number of times a device performs its op per engine tick, given speed upgrades. */
  _opsPerTick(cfg, baseTickInterval) {
    const speed = this._upCount(cfg, "rs:speed_upgrade");
    const interval = Math.max(1, baseTickInterval - speed * 2);
    return Math.ceil(20 / interval);
  }

  /** How many copies of an upgrade a device has installed. */
  _upCount(cfg, upgradeTypeId) {
    const ups = cfg && cfg.upgrades;
    if (!ups || typeof ups !== "object") return 0;
    const max = UPGRADE_ITEMS[upgradeTypeId] ? UPGRADE_ITEMS[upgradeTypeId].max : 0;
    return Math.min(max, Math.max(0, Number(ups[upgradeTypeId]) || 0));
  }

  /**
   * Per-op transfer quota for a device: base `transferRate` items, ×8 with a
   * stack upgrade (Java: 1→64 per op; ours defaults at 8).
   */
  _transferQuota(cfg) {
    const base = Math.max(1, Number(cfg.transferRate) || 8);
    return this._upCount(cfg, "rs:stack_upgrade") ? base * 8 : base;
  }

  /**
   * Redstone-mode gate shared by every powered device:
   * "ignore" always works; "high" needs a signal; "low" needs no signal.
   */
  /** Persist the last gate a device failed (or "ok") for wrench diagnostics. */
  _setGate(key, cfg, gate) {
    if (cfg.gate === gate) return;
    cfg.gate = gate;
    try { this.deviceRegistry.saveConfig(key, cfg); } catch (e) {}
  }

  /** Redstone-mode gate: cfg.redstoneMode (ignore/high/low/pulse) vs the
            block's current power. Gate state is surfaced via _setGate. */
  _allowedByRedstone(block, cfg) {
    const mode = cfg && cfg.redstoneMode;
    if (!mode || mode === "ignore") return true;
    let power = 0;
    try {
      power = block.getRedstonePower ? block.getRedstonePower() || 0 : 0;
    } catch {
      power = 0;
    }
    if (mode === "high") return power > 0;
    if (mode === "low") return power === 0;
    return true;
  }

  /**
   * Detector: compares the configured resource's network amount against the
   * threshold and drives the block's rs:powered state (redstone output).
   */
  tickDetector(network, dimension, key, block, cfg) {
    const resource = (cfg.resource || "").trim();
    if (!resource) {
      this._setDetectorPowered(block, false);
      return;
    }

    let current = 0;
    if (cfg.isFluidResource) {
      for (const f of this.networkManager.listFluids(network)) {
        if (f.fluidId === resource) current += f.amountMb;
      }
    } else {
      for (const e of this.networkManager.listItems(network, dimension)) {
        if (e.item && e.item.typeId === resource) current += e.count;
      }
    }

    const amount = Math.max(0, Number(cfg.amount) || 0);
    const mode = cfg.mode || "above";
    const active =
      mode === "equal" ? current === amount :
      mode === "under" ? current < amount :
      current > amount;
    this._setDetectorPowered(block, active);
  }

  /** Write the detector's powered state back to its block permutation. */
  _setDetectorPowered(block, powered) {
    try {
      const cur = block.permutation.getState("rs:powered");
      if (cur === powered) return;
      block.setPermutation(block.permutation.withState("rs:powered", powered));
    } catch {
      // Permutation/state unsupported — nothing to do
    }
  }

  /**
   * Storage Monitor: keeps a display entity (armor stand) in front of the
   * block showing the monitored resource + live amount.
   */
  tickStorageMonitor(network, dimension, key, block, cfg) {
    const monitored = (cfg.monitored || "").trim();
    const offset = getDeviceTargetOffset(block, cfg.direction);
    const pos = {
      x: block.location.x + 0.5 + offset.x * 0.7,
      y: block.location.y + 0.2 + offset.y * 0.7,
      z: block.location.z + 0.5 + offset.z * 0.7,
    };

    // Find or spawn the display armor stand.
    let disp = null;
    try {
      const found = dimension.getEntities({
        type: "minecraft:armor_stand",
        location: block.location,
        maxDistance: 3,
      });
      disp = found.find((e) => e.getDynamicProperty("rs:monitor_key") === key) || null;
    } catch {}
    if (!disp && monitored) {
      try {
        disp = dimension.spawnEntity("minecraft:armor_stand", pos);
        disp.setDynamicProperty("rs:monitor_key", key);
      } catch {}
    }
    if (!disp) return;

    let count = 0;
    if (cfg.monitoredIsFluid) {
      for (const f of this.networkManager.listFluids(network)) {
        if (f.fluidId === monitored) count += f.amountMb;
      }
    } else {
      for (const e of this.networkManager.listItems(network, dimension)) {
        if (e.item && e.item.typeId === monitored) count += e.count;
      }
    }

    const label = monitored
      ? `${count.toLocaleString("en-US")}${cfg.monitoredIsFluid ? " mB" : ""}`
      : "§7(unset)";
    if (disp.nameTag !== label) {
      try { disp.nameTag = label; } catch {}
    }

    // Equip the monitored item so it renders on the block face.
    if (monitored && !cfg.monitoredIsFluid && this.ItemStack) {
      try {
        const eq = disp.getComponent("minecraft:equippable");
        const held = eq?.getEquipment("Mainhand");
        if (held?.typeId !== monitored) {
          eq.setEquipment("Mainhand", new this.ItemStack(monitored, 1));
        }
      } catch {}
    }
  }

  /**
   * Disk Interface: transfers resources between its own disk slots and the
   * network, honoring direction mode + filter.
   */
  tickDiskInterface(network, dimension, key, cfg) {
    const slots = this.networkManager.getDriveSlots(key);
    const mode = cfg.mode || "into_network";
    const quota = this._transferQuota(cfg);
    let moved = 0;

    for (const entry of slots) {
      if (moved >= quota) break;
      if (!entry || !entry.diskId) continue;
      const diskData = this.networkManager.diskManager.getDiskData(entry.diskId, "item", entry.typeId);
      const kind = diskData.kind || "item";

      if (mode === "into_network") {
        // Move disk contents into the network.
        if (kind === "item") {
          for (const [sig, rec] of Object.entries(diskData.entries)) {
            if (moved >= quota) break;
            if (!rec || !rec.item || !(rec.count > 0)) continue;
            if (!matchesFilter(rec.item.typeId, cfg.filterMode || "blacklist", cfg.filters || [])) continue;
            const want = Math.min(rec.count, quota - moved);
            const pulled = this.networkManager.diskManager.extractItem(entry.diskId, entry.typeId, sig, want);
            if (pulled.extracted <= 0) continue;
            const ins = this.networkManager.insertSerializedItem(
              network, dimension, pulled.item, pulled.extracted, this.ItemStack, this.EnchantmentTypes
            );
            const leftover = pulled.extracted - ins.inserted;
            if (leftover > 0) {
              this.networkManager.diskManager.insertItem(entry.diskId, entry.typeId, pulled.item, leftover);
            }
            moved += ins.inserted;
          }
        } else {
          for (const [fluidId, amountMb] of Object.entries(diskData.entries)) {
            if (!(amountMb > 0)) continue;
            if (cfg.fluidFilter && cfg.fluidFilter !== fluidId) continue;
            const want = Math.min(amountMb, Math.max(1, quota) * MB_PER_BUCKET);
            const pulled = this.networkManager.diskManager.extractFluid(entry.diskId, entry.typeId, fluidId, want);
            if (pulled.extracted <= 0) continue;
            const ins = this.networkManager.insertFluid(network, fluidId, pulled.extracted);
            const leftover = pulled.extracted - ins.inserted;
            if (leftover > 0) {
              this.networkManager.diskManager.insertFluid(entry.diskId, entry.typeId, fluidId, leftover);
            }
            moved += Math.ceil(ins.inserted / MB_PER_BUCKET);
          }
        }
      } else {
        // "from_network": pull network contents into the interface's disks.
        if (kind === "item") {
          const listed = this.networkManager.listItems(network, dimension);
          for (const e of listed) {
            if (moved >= quota) break;
            if (!e.item || !(e.count > 0)) continue;
            if (!matchesFilter(e.item.typeId, cfg.filterMode || "blacklist", cfg.filters || [])) continue;
            const want = Math.min(e.count, quota - moved);
            const pulled = this.networkManager.extractBySignature(network, dimension, e.signature, want);
            if (pulled.extracted <= 0 || !pulled.item) continue;
            const ins = this.networkManager.diskManager.insertItem(entry.diskId, entry.typeId, pulled.item, pulled.extracted);
            const leftover = pulled.extracted - ins.inserted;
            if (leftover > 0) {
              this.networkManager.insertSerializedItem(
                network, dimension, pulled.item, leftover, this.ItemStack, this.EnchantmentTypes
              );
            }
            moved += ins.inserted;
          }
        } else {
          const listed = this.networkManager.listFluids(network);
          for (const f of listed) {
            if (!(f.amountMb > 0)) continue;
            if (cfg.fluidFilter && cfg.fluidFilter !== f.fluidId) continue;
            const want = Math.min(f.amountMb, Math.max(1, quota) * MB_PER_BUCKET);
            const pulled = this.networkManager.extractFluid(network, f.fluidId, want);
            if (pulled.extracted <= 0) continue;
            const ins = this.networkManager.diskManager.insertFluid(entry.diskId, entry.typeId, f.fluidId, pulled.extracted);
            const leftover = pulled.extracted - ins.inserted;
            if (leftover > 0) {
              this.networkManager.insertFluid(network, f.fluidId, leftover);
            }
            moved += Math.ceil(ins.inserted / MB_PER_BUCKET);
          }
        }
      }
    }
    return moved;
  }

  /**
   * Walk the crafter chain: a Crafter facing into another Crafter forwards
   * its processing patterns to the chain's root — the last crafter in the
   * line — whose faced machine the whole chain shares (RS2 Autocrafter
   * chaining). Cycle-safe; a crafter facing anything else is its own root.
   */
  _crafterChainRoot(block, cfg) {
    let cur = block;
    let curCfg = cfg;
    const seen = new Set([posKey(block.dimension.id, block.location)]);
    for (let i = 0; i < 16; i++) {
      const off = getDeviceTargetOffset(cur, curCfg?.direction);
      let next;
      try {
        next = cur.dimension.getBlock(addVec(cur.location, off));
      } catch {
        break;
      }
      if (!next || next.typeId !== RS_BLOCKS.CRAFTER) break;
      const nk = posKey(next.dimension.id, next.location);
      if (seen.has(nk)) break;
      seen.add(nk);
      cur = next;
      curCfg = this.deviceRegistry.getConfig(nk);
    }
    return { root: cur, rootCfg: curCfg };
  }

  /**
   * Whether the crafter's lock mode currently permits work.
   * Lock modes mirror the Autocrafter in Java RS2.
   */
  _crafterUnlocked(block, cfg) {
    const mode = cfg.lockMode || "never";
    if (mode === "never") return true;
    let power = 0;
    try {
      power = block.getRedstonePower ? block.getRedstonePower() || 0 : 0;
    } catch {
      power = 0;
    }
    switch (mode) {
      case "high":
        return power > 0;
      case "low":
        return power === 0;
      case "redstone_pulse": {
        // Unlock once per rising edge; the tick consumes the unlock.
        const rising = power > 0 && !cfg._lastPowerHigh;
        cfg._lastPowerHigh = power > 0;
        this.deviceRegistry.saveConfig(
          posKey(block.dimension.id, block.location), cfg
        );
        if (!rising) return false;
        return true;
      }
      case "machine_empty":
      case "outputs_received": {
        // Blocking mode: only work while the facing machine is empty.
        try {
          const { root, rootCfg } = this._crafterChainRoot(block, cfg);
          const offset = getDeviceTargetOffset(root, rootCfg?.direction);
          const targetLoc = addVec(root.location, offset);
          const handle = this.inventoryAdapter.getInventoryAt(block.dimension, targetLoc);
          if (!handle) return true;
          return this.inventoryAdapter.readAllItems(handle).length === 0;
        } catch {
          return true;
        }
      }
      default:
        return true;
    }
  }

  /**
   * Autocrafting upgrade hook: nudge the first network crafter that has a
   * pattern for `typeId` into producing more (bump its deficit by one).
   */
  _requestAutocraft(network, dimension, typeId, amount) {
    for (const crafter of network.crafters || []) {
      const ccfg = this.deviceRegistry.getConfig(crafter.key);
      const patterns = Array.isArray(ccfg.patterns) ? ccfg.patterns : [];
      const p = patterns.find((x) => x.out === typeId && !x.processing);
      if (!p) continue;
      p.produced = Math.max(0, (Number(p.produced) || 0) - Math.max(1, amount));
      this.deviceRegistry.saveConfig(crafter.key, ccfg);
      return true;
    }
    return false;
  }

  /**
   * Crafter: keeps crafting registered patterns until each pattern's target
   * count is produced. Ingredients are pulled from the network; results are
   * inserted back. The crafter's speed upgrades set its pace (see above).
   *
   * Patterns flagged `processing: true` push their ingredients into the
   * machine the crafter faces instead of crafting in place — matching the
   * Java mod's processing-pattern behavior (an Importer must collect the
   * machine's output).
   */
  /** Crafter tick: for each encoded pattern, pull inputs from the network,
            produce the output (crafting recipe or processing machine job) at
            craftsPerTick cadence, insert result back. Upgrade slots scale rate. */
  tickCrafter(network, dimension, key, location, block, cfg) {
    const patterns = Array.isArray(cfg.patterns) ? cfg.patterns : [];
    if (!patterns.length) return 0;
    if (!this._crafterUnlocked(block, cfg)) return 0;

    const speed = this._upCount(cfg, "rs:speed_upgrade");
    // One craft per interval, shared across this crafter's pattern slots —
    // the crafter's own speed upgrades set the rate.
    const interval = Math.max(4, CRAFT_BASE_TICKS - speed * CRAFT_SPEED_TICKS);
    let acc = (Number(cfg.craftAcc) || 0) + DEVICE_TICK_INTERVAL;
    let crafted = 0;
    let changed = false;
    const dropPos = { x: location.x + 0.5, y: location.y + 1, z: location.z + 0.5 };

    let customRecipes = [];
    try {
      customRecipes = this.store?.get(CUSTOM_RECIPES_KEY) || [];
    } catch {
      // Store unavailable
    }

    for (const p of patterns) {
      if (acc < interval) break;
      if (!p || !p.out) continue;
      const target = Math.max(0, Number(p.target) || 0);
      p.produced = Math.max(0, Number(p.produced) || 0);
      if (p.produced >= target) continue;

      // The pattern record may carry its own inputs (encoded patterns store
      // them); fall back to recipe lookup for older records.
      const recipe = Array.isArray(p.inputs) && p.inputs.length
        ? { outputTypeId: p.out, outputCount: p.count || 1, inputs: p.inputs }
        : findRecipeByOutput(p.out, customRecipes);
      if (!recipe) {
        p.error = "unknown recipe";
        changed = true;
        continue;
      }
      if (p.error) {
        delete p.error;
        changed = true;
      }

      // Processing pattern: push ingredient sets into the chain root's
      // faced machine — mid-chain crafters forward to the last crafter.
      if (p.processing) {
        const { root, rootCfg } = this._crafterChainRoot(block, cfg);
        const offset = getDeviceTargetOffset(root, rootCfg?.direction);
        const targetLoc = addVec(root.location, offset);
        const handle = this.inventoryAdapter.getInventoryAt(dimension, targetLoc);
        if (!handle) {
          p.error = "no machine";
          changed = true;
          continue;
        }
        while (acc >= interval && p.produced < target) {
          const pulled = [];
          let ok = true;
          for (const ing of recipe.inputs) {
            const alts = Array.isArray(ing) ? ing : [ing];
            let got = null;
            for (const alt of alts) {
              const pull = this.networkManager.extractByTypeId(network, dimension, alt, 1);
              if (pull.extracted > 0) {
                got = pull.items[0]?.item || { typeId: alt };
                break;
              }
            }
            if (!got) {
              ok = false;
              break;
            }
            pulled.push(got);
          }
          if (!ok) {
            for (const item of pulled) {
              this.networkManager.insertSerializedItem(
                network, dimension, item, 1, this.ItemStack, this.EnchantmentTypes
              );
            }
            break;
          }
          // Insert the ingredient set into the machine; refund on rejection.
          let allIn = true;
          let insertedCount = 0;
          for (const item of pulled) {
            const stacks = buildItemStacks(item, 1, this.ItemStack, this.EnchantmentTypes);
            const ins = stacks.length ? this.inventoryAdapter.insertStack(handle, stacks[0]) : 0;
            if (ins < 1) {
              allIn = false;
              break;
            }
            insertedCount++;
          }
          if (!allIn) {
            // Refund only the inputs that never reached the machine.
            for (const item of pulled.slice(insertedCount)) {
              this.networkManager.insertSerializedItem(
                network, dimension, item, 1, this.ItemStack, this.EnchantmentTypes
              );
            }
            break;
          }
          p.produced += recipe.outputCount || 1;
          acc -= interval;
          changed = true;
        }
        continue;
      }

      while (acc >= interval && p.produced < target) {
        // Pull every ingredient; an input may be an array of alternatives.
        const pulled = [];
        let ok = true;
        for (const ing of recipe.inputs) {
          const alts = Array.isArray(ing) ? ing : [ing];
          let got = null;
          for (const alt of alts) {
            const pull = this.networkManager.extractByTypeId(network, dimension, alt, 1);
            if (pull.extracted > 0) {
              got = pull.items[0]?.item || { typeId: alt };
              break;
            }
          }
          if (!got) {
            ok = false;
            break;
          }
          pulled.push(got);
        }
        if (!ok) {
          // Refund what we already pulled, then give up on this pattern.
          for (const item of pulled) {
            this.networkManager.insertSerializedItem(
              network, dimension, item, 1, this.ItemStack, this.EnchantmentTypes
            );
          }
          break;
        }

        const ins = this.networkManager.insertSerializedItem(
          network, dimension, { typeId: recipe.outputTypeId }, recipe.outputCount,
          this.ItemStack, this.EnchantmentTypes
        );
        if (ins.remaining > 0) {
          // Network storage is full — drop the overflow rather than void it.
          try {
            const stack = new this.ItemStack(recipe.outputTypeId, ins.remaining);
            dimension.spawnItem(stack, dropPos);
          } catch {
            // Item has no spawnable form — nothing more we can do
          }
        }
        p.produced += ins.inserted;
        changed = true;
        crafted += ins.inserted;
        acc -= interval;
        if (ins.remaining > 0) break;
      }
    }

    cfg.craftAcc = acc;
    this.deviceRegistry.saveConfig(key, cfg);
    return crafted;
  }

  /**
   * Block Placer: keeps the block in front filled with the first filtered
   * item that exists in the network and is placeable as a block.
   */
  tickBlockPlacer(network, dimension, targetLoc, cfg) {
    const filters = Array.isArray(cfg.filters) ? cfg.filters : [];
    if (!filters.length) return 0;

    let block;
    try {
      block = dimension.getBlock(targetLoc);
    } catch {
      return 0;
    }
    if (!block || !block.isAir) return 0;

    for (const typeId of filters) {
      const pull = this.networkManager.extractByTypeId(network, dimension, typeId, 1);
      if (pull.extracted <= 0) continue;
      try {
        block.setType(typeId);
        return 1;
      } catch {
        // Not a placeable block item — put it back and try the next filter
        for (const entry of pull.items) {
          this.networkManager.insertSerializedItem(
            network, dimension, entry.item, entry.count, this.ItemStack, this.EnchantmentTypes
          );
        }
      }
    }
    return 0;
  }

  /**
   * Fluid Placer: places one source block of the filtered fluid in front of
   * the device, draining a bucket's worth from the network.
   */
  tickFluidPlacer(network, dimension, targetLoc, cfg) {
    const fluidId = (cfg.fluidFilter || "").trim();
    if (!fluidId) return 0;

    const fluidDef = this.fluidRegistry.getFluidById(fluidId);
    if (!fluidDef.blockId) return 0;

    let block;
    try {
      block = dimension.getBlock(targetLoc);
    } catch {
      return 0;
    }
    if (!block || !block.isAir) return 0;

    const amountMb = fluidDef.mbPerBucket || MB_PER_BUCKET;
    const pull = this.networkManager.extractFluid(network, fluidId, amountMb);
    if (pull.extracted === amountMb) {
      try {
        block.setType(fluidDef.blockId);
        return amountMb;
      } catch {
        this.networkManager.insertFluid(network, fluidId, pull.extracted);
        return 0;
      }
    }
    if (pull.extracted > 0) {
      this.networkManager.insertFluid(network, fluidId, pull.extracted);
    }
    return 0;
  }

  /**
   * Fluid Absorber: sucks the fluid source block in front of the device into
   * the network's fluid storage.
   */
  tickFluidAbsorber(network, dimension, targetLoc, cfg) {
    const fluidFilter = (cfg.fluidFilter || "").trim();
    try {
      const targetBlock = dimension.getBlock(targetLoc);
      const fluidDef = this.fluidRegistry.resolveFluidBlock(targetBlock);
      if (fluidDef && (!fluidFilter || fluidFilter === fluidDef.id)) {
        const amountMb = fluidDef.mbPerBucket || MB_PER_BUCKET;
        const res = this.networkManager.insertFluid(network, fluidDef.id, amountMb);
        if (res.inserted === amountMb) {
          targetBlock.setType("minecraft:air");
          return amountMb;
        }
        if (res.inserted > 0) {
          this.networkManager.extractFluid(network, fluidDef.id, res.inserted);
        }
      }
    } catch {
      // Ignore unloaded / read-only block
    }
    return 0;
  }

  /**
   * Block Breaker: breaks the filtered block in front as if mined with a
   * netherite pickaxe and routes the item form into the network.
   */
  tickBlockBreaker(network, dimension, targetLoc, cfg) {
    let block;
    try {
      block = dimension.getBlock(targetLoc);
    } catch {
      return 0;
    }
    if (!block || block.isAir || block.isLiquid) return 0;

    const typeId = block.typeId;
    if (typeId.startsWith("rs:")) return 0;
    if (UNBREAKABLE.has(typeId)) return 0;
    if (!matchesFilter(typeId, cfg.filterMode || "blacklist", cfg.filters || [])) return 0;

    // Resolve the block's item form. Ores drop their material (pickaxe
    // behavior); everything else uses the block's own item form.
    const silkTouch = this._upCount(cfg, "rs:silk_touch_upgrade") > 0;
    const fortune = Math.min(3, this._upCount(cfg, "rs:fortune_upgrade"));
    const leafDrops = silkTouch ? null : ORCHARD_LEAF_DROPS[typeId];
    if (leafDrops) {
      let moved = 0;
      for (const [id, lo, hi] of leafDrops) {
        const n = lo + Math.floor(Math.random() * (hi - lo + 1)) + (fortune > 0 ? Math.floor(Math.random() * (fortune + 1)) : 0);
        if (n > 0) {
          const res = this.networkManager.insertItemStack(network, dimension, new this.ItemStack(id, n), n, this.ItemStack, this.EnchantmentTypes);
          moved += res.inserted || 0;
        }
      }
      if (moved > 0) { try { block.setType("minecraft:air"); } catch {} }
      return moved;
    }
    let drop = null;
    const oreDrop = silkTouch ? null : ORE_DROPS[typeId];
    if (oreDrop) {
      // Fortune bonus: random extra drops scaled by fortune level.
      const bonus = fortune > 0 ? Math.floor(Math.random() * (fortune + 1)) : 0;
      try {
        drop = new this.ItemStack(oreDrop[0], oreDrop[1] + bonus);
      } catch {
        drop = null;
      }
    }
    if (!drop) {
      try {
        drop = block.getItemStack(1);
      } catch {
        drop = null;
      }
    }
    if (!drop) return 0;

    const res = this.networkManager.insertItemStack(
      network, dimension, drop, drop.amount, this.ItemStack, this.EnchantmentTypes
    );
    if (res.inserted <= 0) return 0;

    try {
      block.setType("minecraft:air");
    } catch {
      return 0;
    }
    return res.inserted;
  }

  /** Importer tick: pull items matching the filter out of the facing
            container into the network, rate-limited by transferRate/upgrades. */
  tickImporter(network, dimension, targetLoc, cfg) {
    const handle = this.inventoryAdapter.getInventoryAt(dimension, targetLoc);
    if (!handle) return 0;

    let remainingBudget = this._transferQuota(cfg);
    let totalMoved = 0;

    // Regulator upgrade: only extract amounts above the regulated level.
    const regulated = this._upCount(cfg, "rs:regulator_upgrade") > 0
      ? (cfg.regulatorAmounts || {})
      : null;

    const items = this.inventoryAdapter.readAllItems(handle);
    const targetCounts = new Map();
    if (regulated) {
      for (const { stack } of items) {
        targetCounts.set(stack.typeId, (targetCounts.get(stack.typeId) || 0) + stack.amount);
      }
    }

    for (const { slot, stack } of items) {
      if (remainingBudget <= 0) break;
      if (!matchesFilter(stack.typeId, cfg.filterMode, cfg.filters)) continue;

      let toMove = Math.min(stack.amount, remainingBudget);
      if (regulated) {
        const desired = Number(regulated[stack.typeId]) || 0;
        const excess = (targetCounts.get(stack.typeId) || 0) - desired;
        if (excess <= 0) continue;
        toMove = Math.min(toMove, excess);
      }

      const res = this.networkManager.insertItemStack(
        network,
        dimension,
        stack,
        toMove,
        this.ItemStack,
        this.EnchantmentTypes
      );
      if (res.inserted > 0) {
        this.inventoryAdapter.consumeFromSlot(handle, slot, res.inserted);
        remainingBudget -= res.inserted;
        totalMoved += res.inserted;
        if (regulated) targetCounts.set(stack.typeId, (targetCounts.get(stack.typeId) || 0) - res.inserted);
      }
    }

    return totalMoved;
  }

  /** Exporter tick: push filtered network items into the facing container;
            with an autocrafting upgrade, missing items trigger _requestAutocraft. */
  tickExporter(network, dimension, targetLoc, cfg) {
    const filters = Array.isArray(cfg.filters) ? cfg.filters : [];
    if (filters.length === 0) return 0;

    const handle = this.inventoryAdapter.getInventoryAt(dimension, targetLoc);
    if (!handle) return 0;

    let remainingBudget = this._transferQuota(cfg);
    let totalMoved = 0;

    // Regulator upgrade: cap the target inventory at the regulated amount.
    const regulated = this._upCount(cfg, "rs:regulator_upgrade") > 0
      ? (cfg.regulatorAmounts || {})
      : null;
    const targetCounts = new Map();
    if (regulated) {
      for (const { stack } of this.inventoryAdapter.readAllItems(handle)) {
        targetCounts.set(stack.typeId, (targetCounts.get(stack.typeId) || 0) + stack.amount);
      }
    }

    for (const typeId of filters) {
      if (remainingBudget <= 0) break;
      let want = remainingBudget;
      if (regulated && regulated[typeId] !== undefined) {
        want = Math.min(want, Math.max(0, (Number(regulated[typeId]) || 0) - (targetCounts.get(typeId) || 0)));
        if (want <= 0) continue;
      }
      const pull = this.networkManager.extractByTypeId(network, dimension, typeId, want);
      if (pull.extracted <= 0) {
        // Autocrafting upgrade: request a craft task when the network is out.
        if (this._upCount(cfg, "rs:autocrafting_upgrade") > 0) {
          this._requestAutocraft(network, dimension, typeId, want);
        }
        continue;
      }

      for (const entry of pull.items) {
        const stacks = buildItemStacks(entry.item, entry.count, this.ItemStack, this.EnchantmentTypes);
        for (const st of stacks) {
          const original = st.amount;
          const inserted = this.inventoryAdapter.insertStack(handle, st);
          totalMoved += inserted;
          remainingBudget -= inserted;

          // Return any overflow that didn't fit in the target machine back to the network
          const leftover = original - inserted;
          if (leftover > 0) {
            this.networkManager.insertSerializedItem(network, dimension, entry.item, leftover);
          }
        }
      }
    }

    return totalMoved;
  }

  /** Fluid importer: drain a fluid source/container in the facing position
            into the fluid registry, honoring filters. */
  tickFluidImporter(network, dimension, targetLoc, cfg) {
    const fluidFilter = (cfg.fluidFilter || "").trim();

    // 1. Check if target block is a pumpable world fluid block (vanilla or modded)
    try {
      const targetBlock = dimension.getBlock(targetLoc);
      const fluidDef = this.fluidRegistry.resolveFluidBlock(targetBlock);
      if (fluidDef && (!fluidFilter || fluidFilter === fluidDef.id)) {
        const amountMb = fluidDef.mbPerBucket || MB_PER_BUCKET;
        const res = this.networkManager.insertFluid(network, fluidDef.id, amountMb);
        if (res.inserted === amountMb) {
          targetBlock.setType("minecraft:air");
          return amountMb;
        }
        // Roll back partial insert if disk couldn't fit a full source block
        if (res.inserted > 0) {
          this.networkManager.extractFluid(network, fluidDef.id, res.inserted);
        }
      }
    } catch {
      // Ignore unloaded / read-only block
    }

    // 2. Otherwise check if target is a container/modded machine holding filled fluid buckets
    const handle = this.inventoryAdapter.getInventoryAt(dimension, targetLoc);
    if (!handle) return 0;

    for (const { slot, stack } of this.inventoryAdapter.readAllItems(handle)) {
      const fluidDef = this.fluidRegistry.resolveBucketItem(stack.typeId);
      if (!fluidDef) continue;
      if (fluidFilter && fluidFilter !== fluidDef.id) continue;

      const amountMb = fluidDef.mbPerBucket || MB_PER_BUCKET;
      const res = this.networkManager.insertFluid(network, fluidDef.id, amountMb);
      if (res.inserted === amountMb) {
        this.inventoryAdapter.consumeFromSlot(handle, slot, 1);
        const emptyBucket = new this.ItemStack(fluidDef.emptyContainerId || "minecraft:bucket", 1);
        const insertedEmpty = this.inventoryAdapter.insertStack(handle, emptyBucket);
        if (insertedEmpty === 0) {
          // Store empty bucket in RS network if target container has no room
          this.networkManager.insertItemStack(network, dimension, emptyBucket, 1);
        }
        return amountMb;
      }
      if (res.inserted > 0) {
        this.networkManager.extractFluid(network, fluidDef.id, res.inserted);
      }
    }

    return 0;
  }

  /** Fluid exporter: place/pour stored fluids matching the filter at the
            facing position. */
  tickFluidExporter(network, dimension, targetLoc, cfg) {
    const fluidId = (cfg.fluidFilter || "").trim();
    if (!fluidId) return 0;

    const fluidDef = this.fluidRegistry.getFluidById(fluidId);
    const amountMb = fluidDef.mbPerBucket || MB_PER_BUCKET;

    // 1. Check if target container/modded machine has an empty bucket to fill
    const handle = this.inventoryAdapter.getInventoryAt(dimension, targetLoc);
    if (handle) {
      const emptyId = fluidDef.emptyContainerId || "minecraft:bucket";
      for (const { slot, stack } of this.inventoryAdapter.readAllItems(handle)) {
        if (stack.typeId !== emptyId) continue;

        const pull = this.networkManager.extractFluid(network, fluidId, amountMb);
        if (pull.extracted < amountMb) {
          if (pull.extracted > 0) {
            this.networkManager.insertFluid(network, fluidId, pull.extracted);
          }
          return 0;
        }

        let filled;
        try {
          filled = new this.ItemStack(fluidDef.bucketItemId, 1);
        } catch {
          this.networkManager.insertFluid(network, fluidId, amountMb);
          return 0;
        }

        this.inventoryAdapter.consumeFromSlot(handle, slot, 1);
        const placed = this.inventoryAdapter.insertStack(handle, filled);
        if (placed === 0) {
          // Revert if container rejected the filled bucket
          this.inventoryAdapter.insertStack(handle, new this.ItemStack(emptyId, 1));
          this.networkManager.insertFluid(network, fluidId, amountMb);
          return 0;
        }
        return amountMb;
      }
      return 0;
    }

    // 2. Otherwise if target block is air and fluid has a world blockId, place it
    if (fluidDef.blockId) {
      try {
        const targetBlock = dimension.getBlock(targetLoc);
        if (targetBlock && targetBlock.typeId === "minecraft:air") {
          const pull = this.networkManager.extractFluid(network, fluidId, amountMb);
          if (pull.extracted === amountMb) {
            targetBlock.setType(fluidDef.blockId);
            return amountMb;
          }
          if (pull.extracted > 0) {
            this.networkManager.insertFluid(network, fluidId, pull.extracted);
          }
        }
      } catch {
        // Ignore if fluid block ID is not registered in this world
      }
    }

    return 0;
  }

  /**
   * Interface acts as a bidirectional bridge: imports non-filtered items from the adjacent
   * container into the RS network, and keeps filtered items stocked in the adjacent container
   * for other add-ons' hoppers/pipes/machines to pull from.
   */
  /** Interface tick: keeps its internal buffer stocked with the configured
            keep-items, and exports buffered items to the network. */
  tickInterface(network, dimension, targetLoc, cfg) {
    const handle = this.inventoryAdapter.getInventoryAt(dimension, targetLoc);
    if (!handle) return 0;

    const stockList = Array.isArray(cfg.filters) ? cfg.filters : [];
    const stockSet = new Set(stockList);
    let moved = 0;

    // Import anything NOT in the export stock list
    for (const { slot, stack } of this.inventoryAdapter.readAllItems(handle)) {
      if (stockSet.has(stack.typeId)) continue;
      const toMove = Math.min(stack.amount, Math.max(1, Number(cfg.transferRate) || 8));
      const res = this.networkManager.insertItemStack(network, dimension, stack, toMove);
      if (res.inserted > 0) {
        this.inventoryAdapter.consumeFromSlot(handle, slot, res.inserted);
        moved += res.inserted;
      }
    }

    // Maintain up to 64 of each stocked item in the adjacent container
    if (stockList.length > 0) {
      const counts = new Map();
      for (const { stack } of this.inventoryAdapter.readAllItems(handle)) {
        counts.set(stack.typeId, (counts.get(stack.typeId) || 0) + stack.amount);
      }

      for (const typeId of stockList) {
        const current = counts.get(typeId) || 0;
        const needed = Math.min(Math.max(1, Number(cfg.transferRate) || 8), 64 - current);
        if (needed <= 0) continue;

        const pull = this.networkManager.extractByTypeId(network, dimension, typeId, needed);
        for (const entry of pull.items) {
          const stacks = buildItemStacks(entry.item, entry.count, this.ItemStack, this.EnchantmentTypes);
          for (const st of stacks) {
            const orig = st.amount;
            const ins = this.inventoryAdapter.insertStack(handle, st);
            moved += ins;
            if (orig - ins > 0) {
              this.networkManager.insertSerializedItem(network, dimension, entry.item, orig - ins);
            }
          }
        }
      }
    }

    return moved;
  }

  // ------------------------------------------------------------------
  // Network workstations (furnace / smithing / anvil / enchanting)
  // ------------------------------------------------------------------

  /** Find the live container of a workstation's UI entity at `location`. */
  _workContainer(dimension, location, entityType) {
    const center = { x: location.x + 0.5, y: location.y + 0.5, z: location.z + 0.5 };
    try {
      const found = dimension.getEntities({ type: entityType, location: center, maxDistance: 0.55 });
      const e = found && found[0];
      const inv = e && e.getComponent("minecraft:inventory");
      return inv && inv.container ? { entity: e, container: inv.container } : null;
    } catch {
      return null;
    }
  }

  /** Extract `want` of the first network entry matching `predicate`. */
  _pullSerialized(network, dimension, predicate, want) {
    for (const e of this.networkManager.listItems(network, dimension) || []) {
      if (!e.item || !e.signature || !(e.count > 0)) continue;
      if (!predicate(e.item)) continue;
      const res = this.networkManager.extractBySignature(network, dimension, e.signature, want);
      if (res.extracted > 0 && res.item) return res;
    }
    return null;
  }

  /** Deserialize pulled items into a container slot. */
  _putSerializedInSlot(serialized, amount, container, slot) {
    try {
      const stack = deserializeItem(serialized, amount, this.ItemStack, this.EnchantmentTypes);
      container.setItem(slot, stack);
      return true;
    } catch {
      return false;
    }
  }

  /** Push a slot's contents into the network; returns leftover amount. */
  _drainSlotToNetwork(network, dimension, container, slot) {
    const item = container.getItem(slot);
    if (!item) return 0;
    try {
      const res = this.networkManager.insertItemStack(
        network, dimension, item, item.amount, this.ItemStack, this.EnchantmentTypes
      );
      if (res.remaining <= 0) {
        container.setItem(slot, undefined);
        return 0;
      }
      const rem = item.clone();
      rem.amount = res.remaining;
      container.setItem(slot, rem);
      return res.remaining;
    } catch {
      return item.amount;
    }
  }

  /** Find the active crafting job working on `out` (output typeId), if any. */
  _jobOf(cfg) {
    if (!cfg.job || typeof cfg.job !== "object") cfg.job = {};
    return cfg.job;
  }

  /** Furnace: pull smeltable + fuel from the network, smelt, push output. */
  tickFurnace(network, dimension, key, location, cfg) {
    const w = this._workContainer(dimension, location, "rs:furnace_ui");
    if (!w) return;
    const c = w.container;
    const job = this._jobOf(cfg);
    const speed = this._upCount(cfg, "rs:speed_upgrade");
    const batch = this._upCount(cfg, "rs:stack_upgrade") ? 64 : 1;
    const fortune = this._upCount(cfg, "rs:fortune_upgrade");

    // Output drains to the network every tick.
    this._drainSlotToNetwork(network, dimension, c, 2);

    // Input slot: fill from network when empty; eject unsmeltable junk.
    // Skipped while a craft job owns this station (it injects directly).
    const reserved = Boolean(job.reservedBy);
    const smeltOk = (id) =>
      Boolean(SMELT_RECIPES[id]) && matchesFilter(id, cfg.filterMode || "blacklist", cfg.filters || []);
    let input = c.getItem(0);
    if (!reserved) {
      if (input && !smeltOk(input.typeId)) {
        this._drainSlotToNetwork(network, dimension, c, 0);
        input = c.getItem(0);
      }
      if (!input) {
        const pull = this._pullSerialized(network, dimension, (it) => smeltOk(it.typeId), 64);
        if (pull) this._putSerializedInSlot(pull.item, pull.extracted, c, 0);
        input = c.getItem(0);
      }
    }

    // Fuel slot: same handling.
    let fuel = c.getItem(1);
    if (fuel && !FUEL_BURN_TICKS[fuel.typeId]) {
      this._drainSlotToNetwork(network, dimension, c, 1);
      fuel = c.getItem(1);
    }
    if (!fuel) {
      const pull = this._pullSerialized(network, dimension, (it) => Boolean(FUEL_BURN_TICKS[it.typeId]), 64);
      if (pull) this._putSerializedInSlot(pull.item, pull.extracted, c, 1);
      fuel = c.getItem(1);
    }

    let progress = Number(job.progress) || 0;
    let fuelTicks = Number(job.fuelTicks) || 0;
    let dirty = false;

    const smeltOut = input ? SMELT_RECIPES[input.typeId] : null;
    job.input = input ? input.typeId : null;

    if (smeltOut) {
      // Ignite fuel only when there is work to do.
      if (fuelTicks <= 0 && fuel && FUEL_BURN_TICKS[fuel.typeId]) {
        const burn = FUEL_BURN_TICKS[fuel.typeId];
        if (fuel.typeId === "minecraft:lava_bucket") {
          // Bucket survives the burn.
          this.networkManager.insertSerializedItem(
            network, dimension, { typeId: "minecraft:bucket" }, 1, this.ItemStack, this.EnchantmentTypes
          );
        }
        if (fuel.amount <= 1) c.setItem(1, undefined);
        else {
          fuel.amount -= 1;
          c.setItem(1, fuel);
        }
        fuelTicks += burn;
        dirty = true;
      }
      if (fuelTicks > 0) {
        const step = 1 + speed; // speed upgrades burn fuel faster too
        progress += step;
        fuelTicks = Math.max(0, fuelTicks - step);
        dirty = true;
        if (progress >= SMELT_TICKS) {
          const n = Math.max(1, Math.min(batch, input.amount));
          let count = n;
          if (fortune > 0) {
            for (let i = 0; i < n; i++) if (Math.random() < fortune * 0.15) count += 1;
          }
          if (input.amount <= n) c.setItem(0, undefined);
          else {
            input.amount -= n;
            c.setItem(0, input);
          }
          const outStack = new this.ItemStack(smeltOut, Math.min(64, count));
          const slot2 = c.getItem(2);
          if (slot2 && slot2.typeId === smeltOut && slot2.amount + count <= slot2.maxAmount) {
            slot2.amount += count;
            c.setItem(2, slot2);
          } else if (!slot2) {
            c.setItem(2, outStack);
            if (count > 64) {
              this.networkManager.insertSerializedItem(network, dimension, { typeId: smeltOut }, count - 64, this.ItemStack, this.EnchantmentTypes);
            }
          } else {
            this.networkManager.insertSerializedItem(network, dimension, { typeId: smeltOut }, count, this.ItemStack, this.EnchantmentTypes);
          }
          progress = 0;
        }
      }
    } else {
      if (progress !== 0) dirty = true;
      progress = 0;
    }

    job.progress = progress;
    job.fuelTicks = fuelTicks;
    job.progressPct = smeltOut ? progress / SMELT_TICKS : 0;
    if (dirty) this.deviceRegistry.saveConfig(key, cfg);
  }

  /** Smithing: template + base + addition -> upgraded result. */
  tickSmithing(network, dimension, key, location, cfg) {
    const w = this._workContainer(dimension, location, "rs:smithing_ui");
    if (!w) return;
    const c = w.container;
    const job = this._jobOf(cfg);
    const speed = this._upCount(cfg, "rs:speed_upgrade");

    this._drainSlotToNetwork(network, dimension, c, 3);

    const t = c.getItem(0), b = c.getItem(1), a = c.getItem(2);
    // Auto-pull a complete recipe set only when the player left all three empty.
    // Skipped while a craft job owns this station (it injects directly).
    if (!t && !b && !a && !(job && job.reservedBy)) {
      for (const r of SMITHING_RECIPES) {
        const pulled = [];
        let ok = true;
        for (const [slot, typeId] of [[0, r.template], [1, r.base], [2, r.addition]]) {
          const res = this._pullSerialized(network, dimension, (it) => it.typeId === typeId && !(it.damage > 0), 1);
          if (!res) { ok = false; break; }
          pulled.push([slot, res]);
        }
        if (ok) {
          for (const [slot, res] of pulled) this._putSerializedInSlot(res.item, res.extracted, c, slot);
          break;
        }
        // Not all parts available — return what we pulled.
        for (const [, res] of pulled) {
          this.networkManager.insertSerializedItem(network, dimension, res.item, res.extracted, this.ItemStack, this.EnchantmentTypes);
        }
      }
    }

    const ti = c.getItem(0), bi = c.getItem(1), ai = c.getItem(2);
    const recipe = ti && bi && ai
      ? SMITHING_RECIPES.find((r) => r.template === ti.typeId && r.base === bi.typeId && r.addition === ai.typeId)
      : null;

    job.input = bi ? bi.typeId : null;
    let progress = Number(job.progress) || 0;
    if (recipe && !c.getItem(3)) {
      progress += 1 + speed;
      if (progress >= SMITH_TICKS) {
        // Output keeps the base item's name/enchantments/damage.
        const outSerialized = serializeItem(bi);
        outSerialized.typeId = recipe.out;
        outSerialized.damage = 0;
        if (ti.amount > 1) { ti.amount -= 1; c.setItem(0, ti); } else c.setItem(0, undefined);
        if (bi.amount > 1) { bi.amount -= 1; c.setItem(1, bi); } else c.setItem(1, undefined);
        if (ai.amount > 1) { ai.amount -= 1; c.setItem(2, ai); } else c.setItem(2, undefined);
        this._putSerializedInSlot(outSerialized, 1, c, 3);
        progress = 0;
      }
    } else {
      progress = 0;
    }
    job.progress = progress;
    job.progressPct = recipe ? progress / SMITH_TICKS : 0;
    this.deviceRegistry.saveConfig(key, cfg);
  }

  /** Anvil: damaged item + material -> repaired item (25% max durability each). */
  tickAnvil(network, dimension, key, location, cfg) {
    const w = this._workContainer(dimension, location, "rs:anvil_ui");
    if (!w) return;
    const c = w.container;
    const job = this._jobOf(cfg);
    const speed = this._upCount(cfg, "rs:speed_upgrade");

    this._drainSlotToNetwork(network, dimension, c, 2);

    const reserved = Boolean(job.reservedBy);
    let item = c.getItem(0);
    if (!reserved && item && !REPAIR_MATERIALS[item.typeId]) {
      this._drainSlotToNetwork(network, dimension, c, 0);
      item = c.getItem(0);
    }

    const dur = item ? item.getComponent("minecraft:durability") : null;
    const damaged = dur && dur.damage > 0;
    if (item && dur && !damaged) {
      // Fully repaired — route to result.
      if (!c.getItem(2)) {
        c.setItem(2, item);
        c.setItem(0, undefined);
        item = null;
      }
    }

    if (!item && !reserved) {
      const pull = this._pullSerialized(
        network, dimension,
        (it) => Boolean(REPAIR_MATERIALS[it.typeId]) && (it.damage > 0),
        1
      );
      if (pull) this._putSerializedInSlot(pull.item, pull.extracted, c, 0);
      item = c.getItem(0);
    }

    const needMat = item && REPAIR_MATERIALS[item.typeId];
    let mat = c.getItem(1);
    if (mat && needMat && mat.typeId !== needMat) {
      this._drainSlotToNetwork(network, dimension, c, 1);
      mat = c.getItem(1);
    }
    if (!mat && needMat && !reserved) {
      const pull = this._pullSerialized(network, dimension, (it) => it.typeId === needMat, 64);
      if (pull) this._putSerializedInSlot(pull.item, pull.extracted, c, 1);
      mat = c.getItem(1);
    }

    job.input = item ? item.typeId : null;
    let progress = Number(job.progress) || 0;
    const d = item ? item.getComponent("minecraft:durability") : null;
    if (item && d && d.damage > 0 && mat && mat.typeId === needMat) {
      progress += 1 + speed;
      if (progress >= REPAIR_TICKS) {
        const heal = Math.ceil((d.maxDurability || 1) * 0.25);
        d.damage = Math.max(0, d.damage - heal);
        c.setItem(0, item);
        if (mat.amount <= 1) c.setItem(1, undefined);
        else {
          mat.amount -= 1;
          c.setItem(1, mat);
        }
        progress = 0;
      }
    } else {
      progress = 0;
    }
    job.progress = progress;
    job.progressPct = item && d && d.damage > 0 ? progress / REPAIR_TICKS : 0;
    this.deviceRegistry.saveConfig(key, cfg);
  }

  /** Enchanting: item + lapis -> randomly enchanted item. */
  tickEnchanting(network, dimension, key, location, cfg) {
    const w = this._workContainer(dimension, location, "rs:enchanting_ui");
    if (!w) return;
    const c = w.container;
    const job = this._jobOf(cfg);
    const speed = this._upCount(cfg, "rs:speed_upgrade");
    const fortune = this._upCount(cfg, "rs:fortune_upgrade");

    this._drainSlotToNetwork(network, dimension, c, 2);

    const reserved = Boolean(job.reservedBy);
    let item = c.getItem(0);
    if (!reserved) {
      if (item && !enchantPoolFor(item.typeId)) {
        this._drainSlotToNetwork(network, dimension, c, 0);
        item = c.getItem(0);
      }
      if (!item) {
        const pull = this._pullSerialized(network, dimension, (it) => Boolean(enchantPoolFor(it.typeId)), 1);
        if (pull) this._putSerializedInSlot(pull.item, pull.extracted, c, 0);
        item = c.getItem(0);
      }
    }

    let lapis = c.getItem(1);
    if (lapis && lapis.typeId !== "minecraft:lapis_lazuli") {
      this._drainSlotToNetwork(network, dimension, c, 1);
      lapis = c.getItem(1);
    }
    if (!lapis || lapis.amount < ENCHANT_LAPIS_COST) {
      const pull = this._pullSerialized(network, dimension, (it) => it.typeId === "minecraft:lapis_lazuli", 64);
      if (pull) this._putSerializedInSlot(pull.item, pull.extracted, c, 1);
      lapis = c.getItem(1);
    }

    job.input = item ? item.typeId : null;
    let progress = Number(job.progress) || 0;
    if (item && lapis && lapis.amount >= ENCHANT_LAPIS_COST) {
      progress += 1 + speed;
      if (progress >= ENCHANT_TICKS) {
        const fixed = Array.isArray(job.enchants) && job.enchants.length ? job.enchants : null;
        // Enchanting a book: the result is an enchanted_book, not a book.
        if (item.typeId === "minecraft:book") {
          try {
            const nb = new this.ItemStack("minecraft:enchanted_book", 1);
            const nbe = nb.getComponent("minecraft:enchantable");
            for (const r of fixed || rollEnchants("minecraft:book", [])) {
              const typeObj = this.EnchantmentTypes ? this.EnchantmentTypes.get(r.id) : r.id;
              if (nbe && typeObj) nbe.addEnchantment({ type: typeObj, level: r.level });
            }
            item = nb;
          } catch (e) {}
        }
        const ench = item.getComponent("minecraft:enchantable");
        const existing = ench ? (ench.getEnchantments() || []).map((e) => (e.type && e.type.id) || String(e.type)) : [];
        // A job pattern can pin the enchants; otherwise roll from the pool.
        const rolls = fixed || rollEnchants(item.typeId, existing);
        if (ench && rolls.length) {
          for (const r of rolls) {
            const lvl = Math.min(5, r.level + (!fixed && fortune > 0 && Math.random() < fortune * 0.2 ? 1 : 0));
            try {
              const typeObj = this.EnchantmentTypes ? this.EnchantmentTypes.get(r.id) : r.id;
              if (typeObj) ench.addEnchantment({ type: typeObj, level: lvl });
            } catch (e) {}
          }
        }
        if (lapis.amount <= ENCHANT_LAPIS_COST) c.setItem(1, undefined);
        else {
          lapis.amount -= ENCHANT_LAPIS_COST;
          c.setItem(1, lapis);
        }
        if (!c.getItem(2)) {
          c.setItem(2, item);
          c.setItem(0, undefined);
        } else {
          // Result slot blocked — push straight into the network.
          this.networkManager.insertItemStack(network, dimension, item, 1, this.ItemStack, this.EnchantmentTypes);
          c.setItem(0, undefined);
        }
        progress = 0;
      }
    } else {
      progress = 0;
    }
    job.progress = progress;
    job.progressPct = item ? progress / ENCHANT_TICKS : 0;
    this.deviceRegistry.saveConfig(key, cfg);
  }

  // ------------------------------------------------------------------
  // Chained craft jobs — a request resolves into ordered steps; normal
  // steps craft instantly, processing steps inject into network
  // workstations and wait for their slots to clear.
  // ------------------------------------------------------------------

  /**
   * Enqueue a planned craft job.
   * job = { playerName, dimId, anchor {x,y,z}, out, outCount, steps:[
   *   { kind:"craft"|"process", machine?, out, outCount, crafts,
   *     inputs:[{typeId,count}] }
   * ]}
   */
  /** Queue a chained autocraft job (plan + batches + player). Capped at 64
            — each running job costs a network BFS per tick. */
  enqueueJob(spec) {
    // Hard cap on queued jobs — a runaway producer must never let the list
    // grow without bound (each running job costs a network BFS per tick).
    const running = this._jobs.reduce((n, j) => n + (j.status === "running" ? 1 : 0), 0);
    if (running >= 64) {
      console.warn(`[RS-Auto] job queue full (${running}) — dropping enqueue for ${spec && spec.out}`);
      return null;
    }
    const job = {
      id: generateId("job"),
      status: "running",
      idx: 0,
      stall: 0,
      stationKey: null,
      injected: null,
      priority: 0, // boosted by the player, -1 for background keep-stock
      ...spec,
    };
    this._jobs.push(job);
    console.warn(`[RS-Auto] job ${job.id} queued: ${job.outCount}x ${job.out} (${(job.steps || []).length} steps)`);
    return job.id;
  }

  /** Keep-in-stock: recipes flagged from the grid confirm view auto-restock. */
  _tickKeepStock(getDimension) {
    let recipes = null;
    try { recipes = this.store.get(CUSTOM_RECIPES_KEY) || []; } catch (e) { return; }
    for (const r of recipes) {
      if (!r.keepStock || !r.keepStockPos) continue;
      if (this._jobs.some((j) => j.status === "running" && j.keepStockFor === r.outputTypeId)) continue;
      let dim = null;
      try { dim = getDimension(r.keepStockPos.dimId); } catch (e) {}
      if (!dim) continue;
      const network = discoverNetwork(dim, r.keepStockPos.pos);
      if (!network || !network.active) continue;
      let stock = 0;
      try {
        for (const e of this.networkManager.listItems(network, dim) || [])
          if (e.item && e.item.typeId === r.outputTypeId) stock += e.count || 0;
      } catch (e) {}
      const target = (r.keepStock || 1) * (r.outputCount || 1);
      if (stock >= target) continue;
      this.enqueueJob({
        playerName: "",
        dimId: r.keepStockPos.dimId,
        anchor: r.keepStockPos.pos,
        out: r.outputTypeId,
        outCount: r.outputCount || 1,
        steps: [{
          kind: "craft",
          out: r.outputTypeId,
          outCount: r.outputCount || 1,
          crafts: r.keepStock || 1,
          inputs: r.inputs || [],
        }],
        keepStockFor: r.outputTypeId,
        priority: -1, // background restock yields to player-requested crafts
        note: "auto-restock",
      });
    }
  }

  /** Human-readable job progress for the monitor: current step, what it's
      consuming right now, and which crafter it's running on. */
  describeJob(job) {
    const step = job.steps[job.idx];
    const lines = [];
    if (job.status && job.status !== "running") {
      lines.push(
        job.status === "done"
          ? "§aDone"
          : `§c${job.status}${job.note ? ` — ${job.note}` : ""}`
      );
    }
    lines.push(`§7Step ${Math.min(job.idx + 1, job.steps.length)}/${job.steps.length}`);
    if (step) {
      const remaining = Math.max(0, (step.crafts || 1) - (step.done || 0));
      const uses = (step.inputs || [])
        .map((i) => `${(i.count || 1) * remaining}x ${prettyId(i.typeId)}`)
        .join(", ");
      lines.push(
        `§f${step.outCount * remaining}x ${prettyId(step.out)} ` +
          `§7(${step.kind === "process" ? `${step.machine} processing` : "craft"})`
      );
      if (uses) lines.push(`§8using: ${uses}`);
      if (job.crafterKey && job.crafterKey !== "none") lines.push(`§8via ${job.crafterKey}`);
    }
    if (job.note) lines.push(`§8${job.note}`);
    return lines.join("\n");
  }

  /** Cancel a running job; releases any workstation reservation. */
  cancelJob(id, dim) {
    const j = this._jobs.find((x) => x.id === id);
    if (!j || j.status !== "running") return false;
    j.status = "cancelled";
    j.endedAt = Date.now();
    console.warn(`[RS-Auto] job ${j.id} cancelled (${j.outCount}x ${j.out}, step ${j.idx + 1}/${j.steps.length})`);
    if (j.stationKey) {
      this._releaseStation(j, (dimId) => {
        try {
          return world.getDimension(dimId);
        } catch (e) {
          return null;
        }
      });
    }
    return true;
  }

  /** Compact status list for UIs/monitors. */
  listJobs() {
    return this._jobs.map((j) => ({
      id: j.id,
      out: j.out,
      outCount: j.outCount,
      step: j.idx + 1,
      steps: j.steps.length,
      status: j.status,
      note: j.note || "",
    }));
  }

  /** Advance every queued job one step: craft steps debit inputs and run
            through crafters; processing steps lease a workstation. Also ticks
            keep-in-stock tasks. */
  _tickJobs(getDimension) {
    // Higher-priority jobs consume network inputs and station leases first.
    // Stable sort — equal priorities keep enqueue order.
    const ordered = this._jobs.slice().sort((a, b) => (b.priority || 0) - (a.priority || 0));
    for (const job of ordered) {
      if (job.status !== "running") continue;
      let dim = null;
      try {
        dim = getDimension(job.dimId);
      } catch (e) {}
      if (!dim) continue;
      const network = discoverNetwork(dim, job.anchor);
      if (!network || !network.active) {
        job.stall = (job.stall || 0) + 1;
        if (job.stall > 120) this._failJob(job, dim, "network offline");
        continue;
      }
      const step = job.steps[job.idx];
      if (!step) {
        this._finishJob(job, dim);
        continue;
      }
      const progressed =
        step.kind === "process"
          ? this._jobProcessStep(job, step, network, dim, getDimension)
          : this._jobCraftStep(job, step, network, dim);
      job.age = (job.age || 0) + 1;
      // "wait" (paced) is neutral — only real progress resets the stall
      // counter and only a blocked attempt grows it.
      if (progressed === true) job.stall = 0;
      else if (progressed === false) job.stall = (job.stall || 0) + 1;
      if (job.stall > 120) this._failJob(job, dim, "timed out waiting for materials or a free machine");
      else if (job.age > 900) this._failJob(job, dim, "timed out");
    }
    // Prune finished jobs + release stale workstation reservations. Ended
    // jobs linger briefly so the crafting monitor can show what happened —
    // a job that fails two seconds after it started otherwise vanishes
    // before the player ever sees it.
    const now = Date.now();
    this._jobs = this._jobs.filter((j) => {
      if (j.status === "running") return true;
      if (j.stationKey) this._releaseStation(j, getDimension);
      return now - (j.endedAt || 0) < JOB_RETENTION_MS;
    });
  }

  /** Abort a job: refund held inputs to the network, release station lease,
            notify the player. */
  _failJob(job, dim, why) {
    job.status = "failed";
    job.note = why;
    job.endedAt = Date.now();
    console.warn(`[RS-Auto] job ${job.id} failed: ${why} (${job.outCount}x ${job.out}, step ${job.idx + 1}/${job.steps.length})`);
    this._messagePlayer(job, dim, `§c[RS] Craft of ${job.outCount}x ${prettyId(job.out)} failed: ${why}.`);
  }

  /** Complete a job: insert the produced output, release the station,
            notify, run any queued next-batch. */
  _finishJob(job, dim) {
    job.status = "done";
    job.endedAt = Date.now();
    console.warn(`[RS-Auto] job ${job.id} done: ${job.outCount}x ${job.out}`);
    this._messagePlayer(job, dim, `§a[RS] ${job.outCount}x ${prettyId(job.out)} delivered to network storage.`);
  }

  /** Send a status line to the job's player by name (best-effort). */
  _messagePlayer(job, dim, text) {
    if (!job.playerName || !dim) return;
    try {
      for (const p of dim.getPlayers()) {
        if (p.name === job.playerName) {
          try { p.sendMessage(text); } catch (e) {}
          return;
        }
      }
    } catch (e) {}
  }

  /**
   * Crafter-paced craft step: the job routes through the network crafter that
   * holds the pattern for this output, and each craft takes as long as that
   * crafter's speed allows. One craft per interval pulls one set of inputs
   * and deposits one batch of output, so materials drain as the job goes.
   */
  /** Advance one crafting-table step of a job: reserve/debit inputs,
            request the craft through the owning crafter, credit output on success. */
  _jobCraftStep(job, step, network, dim) {
    // Bind the step to the crafter that owns its pattern (once per job-step).
    if (job.crafterKey === undefined || job.crafterKey === null) {
      job.crafterKey = "none";
      for (const node of network.crafters || []) {
        const ccfg = this.deviceRegistry.getConfig(node.key);
        if ((ccfg.patterns || []).some((p) => p && p.out === step.out && !p.processing)) {
          job.crafterKey = node.key;
          break;
        }
      }
    }
    let interval = CRAFT_BASE_TICKS;
    if (job.crafterKey !== "none") {
      const ccfg = this.deviceRegistry.getConfig(job.crafterKey);
      interval = Math.max(4, CRAFT_BASE_TICKS - this._upCount(ccfg, "rs:speed_upgrade") * CRAFT_SPEED_TICKS);
    }

    step.tickAcc = (step.tickAcc || 0) + DEVICE_TICK_INTERVAL;
    if (step.tickAcc < interval) return "wait"; // paced — neither progress nor stall
    step.tickAcc = 0;

    // One craft's worth of inputs (ing.count is per-craft).
    const pulled = [];
    let ok = true;
    for (const ing of step.inputs || []) {
      let need = Math.max(1, ing.count || 1);
      for (const alt of substitutePool(ing.typeId)) {
        if (need <= 0) break;
        const pull = this.networkManager.extractByTypeId(network, dim, alt, need);
        for (const e of pull.items || []) pulled.push(e);
        need -= pull.extracted;
      }
      if (need > 0) { ok = false; break; }
    }
    if (!ok) {
      for (const e of pulled) {
        try { this.networkManager.insertSerializedItem(network, dim, e.item, e.count, this.ItemStack, this.EnchantmentTypes); } catch (e2) {}
      }
      return false; // blocked — upstream may still be producing the input
    }
    try {
      this.networkManager.insertSerializedItem(
        network, dim, { typeId: step.out }, step.outCount, this.ItemStack, this.EnchantmentTypes
      );
    } catch (e) {}
    step.done = (step.done || 0) + 1;
    if (step.done >= (step.crafts || 1)) {
      job.idx += 1;
      job.crafterKey = null; // rebind on the next step
    }
    return true;
  }

  /** Machine specs: which slots accept which inputs per workstation kind. */
  _wsSpec(machine) {
    switch (machine) {
      case "furnace":
        return { block: RS_BLOCKS.FURNACE, entity: "rs:furnace_ui", inSlots: [0], outSlots: [2], auxTypeIds: new Set() };
      case "smithing":
        return { block: RS_BLOCKS.SMITHING_TABLE, entity: "rs:smithing_ui", inSlots: [0, 1, 2], outSlots: [3], auxTypeIds: new Set() };
      case "enchanting":
        // Lapis (slot 1) is station-managed — the machine pulls it itself.
        return { block: RS_BLOCKS.ENCHANTING_TABLE, entity: "rs:enchanting_ui", inSlots: [0], outSlots: [2], auxTypeIds: new Set(["minecraft:lapis_lazuli"]) };
    }
    return null;
  }

  /** Claim a free compatible workstation block for a processing step. */
  _stationFree(spec, container) {
    for (const s of [...spec.inSlots, ...spec.outSlots]) {
      if (container.getItem(s)) return false;
    }
    return true;
  }

  /** Release a job's reservation on its workstation. */
  _releaseStation(job, getDimension) {
    try {
      const { dimensionId, location } = parsePosKey(job.stationKey);
      const dim = getDimension(dimensionId);
      if (!dim) return;
      const cfg = this.deviceRegistry.getConfig(job.stationKey);
      if (cfg.job && cfg.job.reservedBy === job.id) {
        cfg.job.reservedBy = null;
        cfg.job.enchants = null;
        this.deviceRegistry.saveConfig(job.stationKey, cfg);
      }
    } catch (e) {}
  }

  /**
   * Processing step: inject the step's inputs into a free workstation of the
   * matching kind, then wait for its work slots to empty (output drains into
   * the network on its own tick).
   */
  /** Advance one processing (furnace/smithing/anvil/enchant) step: feed
            inputs to the leased station, collect output when done. */
  _jobProcessStep(job, step, network, dim, getDimension) {
    const spec = this._wsSpec(step.machine);
    // Machines without an RS workstation (stonecutter, other add-ons) run
    // through the faced-machine route used by crafter processing patterns.
    if (!spec) return this._jobExternalStep(job, step, network, dim, getDimension);

    // Validate the claimed station still exists and is ours.
    let w = null;
    let cfg = null;
    if (job.stationKey) {
      try {
        const { dimensionId, location } = parsePosKey(job.stationKey);
        const dim2 = dimensionId === job.dimId ? dim : getDimension(dimensionId);
        if (dim2) w = this._workContainer(dim2, location, spec.entity);
        if (w) cfg = this.deviceRegistry.getConfig(job.stationKey);
      } catch (e) {}
      if (!w) {
        job.stationKey = null;
        job.injected = null;
      }
    }

    // Claim a free station.
    if (!w) {
      for (const n of network.nodes || []) {
        if (n.typeId !== spec.block) continue;
        const dim2 = n.dimensionId === job.dimId ? dim : getDimension(n.dimensionId);
        if (!dim2) continue;
        const cand = this._workContainer(dim2, n.location, spec.entity);
        if (!cand) continue;
        const ccfg = this.deviceRegistry.getConfig(n.key);
        const res = ccfg.job && ccfg.job.reservedBy;
        if (res && res !== job.id) continue; // another job owns it
        if (!res && !this._stationFree(spec, cand.container)) continue; // manual work in progress
        w = cand;
        cfg = ccfg;
        job.stationKey = n.key;
        cfg.job = cfg.job || {};
        cfg.job.enchants = step.enchants || null;
        break;
      }
      if (!w) return false; // blocked — no free station
    }

    const c = w.container;

    // Inject remaining inputs in batches (slot capacity-bound). Inputs the
    // machine supplies itself (lapis for the enchanter) are excluded.
    if (!job.injected) {
      job.injected = step.inputs
        .filter((i) => !spec.auxTypeIds.has(i.typeId))
        .map((i) => ({ typeId: i.typeId, count: Math.max(1, i.count || 1) * step.crafts }));
    }
    const anyEmpty = spec.inSlots.every((s) => !c.getItem(s));
    const outClear = spec.outSlots.every((s) => !c.getItem(s));
    if (!anyEmpty || !outClear) return true; // station is working — progress

    const remaining = job.injected.filter((i) => i.count > 0);
    if (!remaining.length) {
      // All batches processed — step complete.
      cfg.job = cfg.job || {};
      cfg.job.reservedBy = null;
      this.deviceRegistry.saveConfig(job.stationKey, cfg);
      job.stationKey = null;
      job.injected = null;
      job.idx += 1;
      return true;
    }

    // Build the next batch: per-slot role assignment.
    const batch = this._wsBatch(step, job.injected, spec);
    if (!batch) return false;
    let injectedAny = false;
    for (const [slot, typeId, want] of batch) {
      const pull = this.networkManager.extractByTypeId(network, dim, typeId, want);
      if (pull.extracted <= 0) continue;
      for (const e of pull.items || []) {
        const stack = deserializeItem(e.item, e.count, this.ItemStack, this.EnchantmentTypes);
        try {
          c.setItem(slot, stack);
          const entry = job.injected.find((i) => i.typeId === typeId);
          if (entry) entry.count -= e.count;
          injectedAny = true;
        } catch (ex) {
          this.networkManager.insertSerializedItem(network, dim, e.item, e.count, this.ItemStack, this.EnchantmentTypes);
        }
      }
    }
    if (!injectedAny) return false; // blocked — inputs not yet produced
    cfg.job = cfg.job || {};
    cfg.job.reservedBy = job.id;
    cfg.job.enchants = step.enchants || null;
    this.deviceRegistry.saveConfig(job.stationKey, cfg);
    return true;
  }

  /**
   * External-machine processing step (stonecutter, other add-on machines):
   * no RS workstation knows the machine, so drive the crafter that owns the
   * pattern's faced machine — pull one ingredient set per pace interval and
   * push it in, then wait for the output to land back in network storage
   * (an Importer on the machine returns it, same as a manual processing
   * craft). Returns "wait"/true/false like the other step handlers.
   */
  _jobExternalStep(job, step, network, dim, getDimension) {
    // Bind the step to the crafter that owns its processing pattern (once).
    if (job.crafterKey === undefined || job.crafterKey === null) {
      job.crafterKey = "none";
      for (const node of network.crafters || []) {
        const ccfg = this.deviceRegistry.getConfig(node.key);
        if ((ccfg.patterns || []).some((p) => p && p.out === step.out && p.processing)) {
          job.crafterKey = node.key;
          break;
        }
      }
    }
    if (job.crafterKey === "none") {
      job.note = `no crafter knows the ${step.machine || "external"} pattern`;
      return false;
    }

    const ccfg = this.deviceRegistry.getConfig(job.crafterKey);
    const { dimensionId, location } = parsePosKey(job.crafterKey);
    const cDim = dimensionId === job.dimId ? dim : getDimension(dimensionId);
    let cBlock = null;
    try { cBlock = cDim && cDim.getBlock(location); } catch (e) {}
    if (!cBlock) return false;
    const { root, rootCfg } = this._crafterChainRoot(cBlock, ccfg);
    const targetLoc = addVec(root.location, getDeviceTargetOffset(root, rootCfg?.direction));
    const handle = this.inventoryAdapter.getInventoryAt(root.dimension || cDim, targetLoc);
    if (!handle) {
      job.note = `no ${step.machine || "machine"} in front of crafter`;
      return false;
    }

    const interval = Math.max(4, CRAFT_BASE_TICKS - this._upCount(ccfg, "rs:speed_upgrade") * CRAFT_SPEED_TICKS);

    // Baseline output stock: the step completes once this much more output
    // has been returned to the network.
    const countOut = () => {
      let n = 0;
      try {
        for (const e of this.networkManager.listItems(network, dim) || [])
          if (e.item && e.item.typeId === step.out) n += e.count || 0;
      } catch (e) {}
      return n;
    };
    if (job.extBaseline === undefined || job.extBaseline === null) {
      job.extBaseline = countOut();
      job.extInjected = 0;
    }

    // Feed the machine one ingredient set per pace interval.
    if ((job.extInjected || 0) < (step.crafts || 1)) {
      step.tickAcc = (step.tickAcc || 0) + DEVICE_TICK_INTERVAL;
      if (step.tickAcc < interval) return "wait";
      step.tickAcc = 0;
      const pulled = [];
      let ok = true;
      for (const ing of step.inputs || []) {
        let need = Math.max(1, ing.count || 1);
        for (const alt of substitutePool(ing.typeId)) {
          if (need <= 0) break;
          const pull = this.networkManager.extractByTypeId(network, dim, alt, need);
          for (const e of pull.items || []) pulled.push(e);
          need -= pull.extracted;
        }
        if (need > 0) { ok = false; break; }
      }
      if (!ok) {
        for (const e of pulled) {
          try { this.networkManager.insertSerializedItem(network, dim, e.item, e.count, this.ItemStack, this.EnchantmentTypes); } catch (e2) {}
        }
        return false; // blocked — upstream may still be producing the input
      }
      let allIn = true;
      for (const e of pulled) {
        const stacks = buildItemStacks(e.item, e.count, this.ItemStack, this.EnchantmentTypes);
        let left = e.count;
        for (const s of stacks) {
          left -= this.inventoryAdapter.insertStack(handle, s);
        }
        if (left > 0) {
          // Whatever the machine rejected goes back to the network.
          try { this.networkManager.insertSerializedItem(network, dim, e.item, left, this.ItemStack, this.EnchantmentTypes); } catch (e2) {}
          allIn = false;
        }
      }
      if (!allIn) return false; // machine full — retry next pace tick
      job.extInjected = (job.extInjected || 0) + 1;
      return true;
    }

    // All sets fed — wait for the machine's output to return to storage.
    const want = (job.extBaseline || 0) + (step.crafts || 1) * (step.outCount || 1);
    if (countOut() >= want) {
      job.idx += 1;
      job.crafterKey = null;
      job.extBaseline = null;
      job.extInjected = 0;
      job.note = null;
      return true;
    }
    job.note = `waiting on ${step.machine || "machine"} output — needs an Importer`;
    return false;
  }

  /**
   * Map a step's remaining inputs onto machine slots for one batch.
   * Returns [[slot, typeId, want]] or null.
   */
  _wsBatch(step, remaining, spec) {
    const rem = remaining.filter((i) => i.count > 0);
    if (!rem.length) return null;
    if (step.machine === "furnace") {
      const first = rem[0];
      return [[0, first.typeId, Math.min(64, first.count)]];
    }
    if (step.machine === "enchanting") {
      const item = rem.find((i) => i.typeId !== "minecraft:lapis_lazuli");
      return item ? [[0, item.typeId, 1]] : null;
    }
    if (step.machine === "smithing") {
      // One set per batch — map each input to its role slot via the recipe.
      const recipe = SMITHING_RECIPES.find((r) => r.out === step.out);
      if (!recipe) return null;
      const roles = [recipe.template, recipe.base, recipe.addition];
      const batch = [];
      for (let i = 0; i < 3; i++) {
        const entry = rem.find((r) => r.typeId === roles[i]);
        if (!entry) return null; // can't complete a set yet — wait for upstream
        batch.push([i, roles[i], 1]);
      }
      return batch;
    }
    return null;
  }

  // ---------- mob farm / logistics suite ----------

  /** Absorber: pull item entities → network, xp orbs → rs:xp fluid. */
  tickAbsorber(network, dim, loc, cfg) {
    const radius = 4 + this._upCount(cfg, "rs:range_upgrade") * 2;
    const center = { x: loc.x + 0.5, y: loc.y + 0.5, z: loc.z + 0.5 };
    let items = [], orbs = [];
    try {
      items = dim.getEntities({ location: center, maxDistance: radius, type: "minecraft:item" });
      orbs = dim.getEntities({ location: center, maxDistance: radius, type: "minecraft:xp_orb" });
    } catch (e) { return; }
    for (const e of items) {
      try {
        const comp = e.getComponent("minecraft:item");
        const stack = comp ? comp.itemStack : null;
        if (!stack || !matchesFilter(stack.typeId, cfg.filterMode || "blacklist", cfg.filters || [])) continue;
        if (this._spendPower(network, 2)) {
          this.networkManager.insertItemStack(network, dim, stack, stack.amount, this.ItemStack, this.EnchantmentTypes);
          e.remove();
        }
      } catch (err) {}
    }
    for (const e of orbs) {
      try {
        const res = this.networkManager.insertFluid(network, "rs:xp", 20);
        if ((res.inserted || res) > 0) e.remove();
      } catch (err) {}
    }
  }

  /** Stock Board: floating text at the block showing a tracked item's count. */
  tickStockBoard(network, dim, key, loc, cfg) {
    const spot = { x: loc.x + 0.5, y: loc.y + 1.3, z: loc.z + 0.5 };
    let stand = null;
    try {
      stand = dim.getEntities({ location: { x: loc.x + 0.5, y: loc.y + 1, z: loc.z + 0.5 }, maxDistance: 1.2 })
        .find((e) => e.typeId === "minecraft:armor_stand" && e.hasTag("rs:stock"));
    } catch (e) { return; }
    if (!stand) {
      try {
        stand = dim.spawnEntity("minecraft:armor_stand", spot);
        stand.addTag("rs:stock");
        stand.addTag("rs:stock:" + key);
        stand.addEffect("invisibility", 2000000, { showParticles: false });
      } catch (e) { return; }
    }
    const tracked = cfg.tracked;
    let label;
    if (!tracked) {
      label = "§8(stock board — tap with an item)";
    } else {
      let n = 0;
      try {
        for (const e of this.networkManager.listItems(network, dim) || []) {
          if (e.item && e.item.typeId === tracked) n += e.count || 0;
        }
      } catch (e) {}
      label = `§b${prettyId(tracked)} §f${n.toLocaleString()}`;
    }
    if (stand.nameTag !== label) { try { stand.nameTag = label; } catch (e) {} }
  }

  /** Mob Grinder: damage entities in a zone in front, upgrades modify effects. */
  tickMobGrinder(network, dim, loc, block, cfg) {
    const speed = 1 + this._upCount(cfg, "rs:speed_upgrade");
    const dmg = Math.min(100, 2 * speed * (1 + this._upCount(cfg, "rs:player_kill_upgrade")));
    // Square kill-plane in front of the grinder: half-extent = range upgrades
    // → 0:1x1, 1:3x3, 2:5x5, 3:7x7, 4:9x9.
    const half = this._upCount(cfg, "rs:range_upgrade");
    const off = getDeviceTargetOffset(block, cfg.direction);
    const cx = loc.x + off.x, cy = loc.y + off.y, cz = loc.z + off.z;
    const burnLv = this._upCount(cfg, "rs:burning_upgrade");
    const beheadLv = this._upCount(cfg, "rs:beheading_upgrade");
    const seen = new Set();
    for (let dx = -half; dx <= half; dx++) {
      for (let dz = -half; dz <= half; dz++) {
        const cell = { x: cx + dx, y: cy, z: cz + dz };
        let ents = [];
        try { ents = dim.getEntities({ location: { x: cell.x + 0.5, y: cell.y + 0.5, z: cell.z + 0.5 }, maxDistance: 0.7 }); } catch (e) {}
        for (const e of ents) {
          if (!e.isValid || seen.has(e.id) || e.typeId === "minecraft:item" || e.typeId === "minecraft:xp_orb" ||
              e.typeId === "minecraft:player" || e.typeId === "minecraft:armor_stand" ||
              e.typeId.startsWith("rs:")) continue;
          seen.add(e.id);
          if (!this._spendPower(network, POWER.GRINDER_HIT || 8)) continue;
          try {
            const hp = e.getComponent("minecraft:health");
            const willDie = hp && hp.currentValue <= dmg;
            if (burnLv) { try { e.setOnFire(2 + burnLv * 2); } catch (e2) {} }
            e.applyDamage(dmg);
            if (willDie) {
              if (beheadLv) this._dropHead(network, dim, e, beheadLv);
              if (Math.random() < 0.15) {
                try { this._insertOrDrop(network, dim, new this.ItemStack("ma:soul_essence", 1), cell); } catch (e2) {}
              }
              if (this._upCount(cfg, "rs:player_kill_upgrade")) {
                try { dim.spawnEntity("minecraft:xp_orb", { x: cell.x + 0.5, y: cell.y + 0.5, z: cell.z + 0.5 }); } catch (e2) {}
              }
            }
          } catch (err) {}
        }
      }
    }
  }

  /** Mob grinder: rare head drop per kill, scaled by looting level. */
  _dropHead(network, dim, entity, lvl) {
    const heads = {
      "minecraft:zombie": "minecraft:zombie_head",
      "minecraft:skeleton": "minecraft:skeleton_skull",
      "minecraft:wither_skeleton": "minecraft:wither_skeleton_skull",
      "minecraft:creeper": "minecraft:creeper_head",
      "minecraft:piglin": "minecraft:piglin_head",
      "minecraft:ender_dragon": "minecraft:dragon_head",
    };
    const head = heads[entity.typeId];
    if (!head || Math.random() >= 0.05 * lvl) return;
    try { this._insertOrDrop(network, dim, new this.ItemStack(head, 1), entity.location); } catch (e) {}
  }

  /** Quarry: serpentine N×N shaft downward, drops → network. */
  tickQuarry(network, dim, key, loc, cfg) {
    if (cfg.qDone) return;
    const radius = 2 + this._upCount(cfg, "rs:range_upgrade");
    const width = radius * 2 + 1;
    // Dig down to one block above the world floor — bedrock itself is
    // skipped as unbreakable, so the natural floor stays.
    const minY = (() => { try { const m = dim.heightRange && dim.heightRange.min; return Number.isFinite(m) ? m : -64; } catch (e) { return -64; } })();
    const maxDepth = Math.max(1, loc.y - (minY + 1));
    const qc = cfg.qc || { i: 0, depth: 1 };
    if (!Number.isFinite(qc.i) || !Number.isFinite(qc.depth)) { qc.i = 0; qc.depth = 1; }
    // mine one cell per tick (speed upgrades → more cells)
    const ops = 1 + this._upCount(cfg, "rs:speed_upgrade");
    for (let o = 0; o < ops; o++) {
      if (qc.depth > maxDepth) { cfg.qDone = true; break; }
      // serpentine: x sweeps, z advances on row end
      const row = Math.floor(qc.i / width);
      const col = (row % 2 === 0) ? (qc.i % width) : (width - 1 - (qc.i % width));
      const bl = { x: loc.x - radius + col, y: loc.y - qc.depth, z: loc.z - radius + row };
      let b = null;
      try { b = dim.getBlock(bl); } catch (e) {}
      if (b && !b.isAir && !b.isLiquid && !this._isUnbreakable(b)) {
        if (!this._spendPower(network, POWER.QUARRY_BLOCK || 30)) break;
        this._harvestQuarryBlock(network, dim, b, cfg);
      }
      qc.i++;
      if (qc.i >= width * width) { qc.i = 0; qc.depth++; }
    }
    cfg.qc = qc;
  }

  /** Blocks the quarry must never mine — bedrock/portal-type and all RS
      blocks (a quarry shaft should never eat the network). */
  _isUnbreakable(block) {
    const t = block.typeId;
    return t === "minecraft:bedrock" || t === "minecraft:barrier" || t === "minecraft:command_block" ||
           t === "minecraft:end_portal_frame" || t === "minecraft:end_portal" || t.startsWith("rs:");
  }

  /** Mine one quarry cell: resolve its drop (ore table, silk touch, fortune)
      and insert into the network, falling back to the block's loot. */
  _harvestQuarryBlock(network, dim, block, cfg) {
    const drop = ORE_DROPS[block.typeId];
    const silk = this._upCount(cfg, "rs:silk_touch_upgrade") > 0;
    const fort = this._upCount(cfg, "rs:fortune_upgrade");
    if (!silk && drop) {
      let amt = drop[1] || 1;
      if (fort > 0) amt += Math.floor(Math.random() * (fort + 1));
      try { this._insertOrDrop(network, dim, new this.ItemStack(drop[0], amt), block.location); } catch (e) {}
    } else {
      try { this._insertOrDrop(network, dim, new this.ItemStack(block.typeId, 1), block.location); } catch (e) {}
    }
    try { block.setType("minecraft:air"); } catch (e) {}
  }

  /** Recycler: consume junk from target inventory → chance of rs:scrap + rare rolls. */
  tickRecycler(network, dim, targetLoc, cfg) {
    const handle = this.inventoryAdapter.getInventoryAt(dim, targetLoc);
    if (!handle) return;
    const ops = this._opsPerTick(cfg, 9);
    for (let o = 0; o < ops; o++) {
      let slot = -1, stack = null;
      for (const e of this.inventoryAdapter.readAllItems(handle)) {
        if (e.stack && matchesFilter(e.stack.typeId, cfg.filterMode || "blacklist", cfg.filters || [])) { slot = e.slot; stack = e.stack; break; }
      }
      if (slot < 0) return;
      if (!this._spendPower(network, 10)) return;
      this.inventoryAdapter.consumeFromSlot(handle, slot, 1);
      const roll = Math.random();
      if (roll < 0.05) {
        try { this._insertOrDrop(network, dim, new this.ItemStack("rs:scrap", 1), targetLoc); } catch (e) {}
      } else if (roll < 0.051) {
        const rare = ["minecraft:diamond", "minecraft:emerald", "minecraft:iron_ingot", "minecraft:gold_nugget"][Math.floor(Math.random() * 4)];
        try { this._insertLive(network, dim, new this.ItemStack(rare, 1)); } catch (e) {}
      }
    }
  }

  /** XP Drain: players standing on it lose a level → rs:xp fluid. */
  tickXpDrain(network, dim, loc, cfg) {
    let players = [];
    try {
      players = dim.getEntities({ location: { x: loc.x + 0.5, y: loc.y + 1.0, z: loc.z + 0.5 }, maxDistance: 0.8, type: "minecraft:player" });
    } catch (e) { return; }
    for (const p of players) {
      try {
        const lvl = p.level;
        if (lvl <= 0) continue;
        const res = this.networkManager.insertFluid(network, "rs:xp", 100);
        if ((res.inserted ?? res ?? 0) <= 0) continue;
        p.resetLevel();
        p.addLevels(lvl - 1);
      } catch (e) {}
    }
  }

  /** XP Shower: players within radius gain XP from rs:xp fluid. */
  tickXpShower(network, dim, loc, cfg) {
    const radius = 3 + this._upCount(cfg, "rs:range_upgrade") * 2;
    let players = [];
    try {
      players = dim.getEntities({ location: { x: loc.x + 0.5, y: loc.y + 1.5, z: loc.z + 0.5 }, maxDistance: radius, type: "minecraft:player" });
    } catch (e) { return; }
    if (!players.length) return;
    const per = Math.min(40, Math.floor(40 / players.length));
    for (const p of players) {
      try {
        const res = this.networkManager.extractFluid(network, "rs:xp", per);
        const got = res.extracted ?? res ?? 0;
        if (got > 0) p.addExperience(got);
      } catch (e) {}
    }
  }

  /** Farmer: scans the field in front — harvest mature crops, replant, till, fertilize. */
  tickFarmer(network, dim, key, loc, block, cfg) {
    const dir = getDeviceTargetOffset(block, cfg.direction);
    if (!dir.x && !dir.z) return; // needs a horizontal facing
    const perp = { x: -dir.z, z: dir.x };
    const range = this._upCount(cfg, "rs:range_upgrade");
    const half = 1 + range;              // width: 3 → 9
    const depth = 3 + range * 2;         // depth: 3 → 11
    const fortune = Math.min(3, this._upCount(cfg, "rs:fortune_upgrade"));
    const cellsPerTick = 4 + this._upCount(cfg, "rs:speed_upgrade") * 8;
    const total = depth * (half * 2 + 1);
    let cur = Number(cfg.farmCursor) || 0;

    for (let o = 0; o < cellsPerTick; o++) {
      const i = cur % total;
      cur++;
      const d = 1 + Math.floor(i / (half * 2 + 1));
      const w = (i % (half * 2 + 1)) - half;
      const cell = { x: loc.x + dir.x * d + perp.x * w, y: loc.y, z: loc.z + dir.z * d + perp.z * w };
      let cb = null;
      try { cb = dim.getBlock(cell); } catch (e) { continue; }
      if (!cb) continue;
      const below = (() => { try { return dim.getBlock({ x: cell.x, y: cell.y - 1, z: cell.z }); } catch (e) { return null; } })();
      const cropId = cb.typeId;
      const spec = FARM_CROPS[cropId];

      // 1) mature crop → harvest + auto-replant
      if (spec && spec.host !== "__ground__") {
        let age = -1;
        try { age = cb.permutation.getState(spec.state); } catch (e) {}
        if (age >= spec.mature) {
          if (!this._spendPower(network, 8)) break;
          const got = [];
          let dropped = 0;
          // Tiered MA farmland: +tier essence per harvest roll.
          const farmBonus = TIERED_FARMLANDS[below && below.typeId] || 0;
          for (const [id, lo, hi] of spec.drops) {
            let n = lo + Math.floor(Math.random() * (hi - lo + 1));
            if (fortune > 0 && Math.random() < 0.5) n += fortune;
            if (farmBonus > 0 && id.includes("essence")) n += farmBonus;
            if (n > 0) {
              const r = this._insertOrDrop(network, dim, new this.ItemStack(id, Math.min(64, n)), cell);
              if (r) dropped += r.dropped;
              got.push(`${n} ${prettyId(id)}`);
            }
          }
          // gentle harvest: reset the growth state to 0 — the plant is never
          // broken and no seed is consumed.
          try { cb.setPermutation(cb.permutation.withState(spec.state, 0)); } catch (e) { continue; }
          cfg.farmLast = `${cropId.split(":")[1]}: ${got.join(", ")}${dropped ? ` (${dropped} dropped)` : ""}`;
          continue;
        }
        // immature RS crop: slow natural maturation under the farmer's care
        if (age >= 0 && !cropId.startsWith("minecraft:") && Math.random() < 0.18) {
          try { cb.setPermutation(cb.permutation.withState(spec.state, age + 1)); } catch (e) {}
          continue;
        }
        // immature crop → bonemeal
        if (age >= 0 && cfg.fertilize !== false) {
          const pull = this.networkManager.extractByTypeId(network, dim, "minecraft:bone_meal", 1);
          if (pull && pull.extracted > 0 && this._spendPower(network, 4)) {
            const bump = Math.min(spec.mature, age + 2 + Math.floor(Math.random() * 3));
            try { cb.setPermutation(cb.permutation.withState(spec.state, bump)); } catch (e) {}
          } else if (pull && pull.item && pull.extracted > 0) {
            this.networkManager.insertSerializedItem(network, dim, pull.item, pull.extracted, this.ItemStack, this.EnchantmentTypes);
          }
          continue;
        }
        continue;
      }

      // 2) grown fruit → break (stem regrows)
      const fruit = FARM_FRUITS[cb.typeId];
      if (fruit) {
        if (!this._spendPower(network, 8)) break;
        for (const [id, lo, hi] of fruit) {
          const n = lo + Math.floor(Math.random() * (hi - lo + 1)) + fortune;
          if (n > 0) this._insertOrDrop(network, dim, new this.ItemStack(id, Math.min(64, n)), cell);
        }
        try { cb.setType("minecraft:air"); } catch (e) {}
        continue;
      }

      // 2b) Any other growable plant (other add-ons, sweet berries, cocoa,
      //     kelp, chorus, ...): generic numeric growth/age state. Harvest at
      //     max via the block's own loot table, replant as a fresh block.
      if (!spec && !SAPLING_BLOCKS.has(cropId) && !NOT_A_CROP.test(cropId)) {
        const gstate = this._growthStateName(cb);
        if (gstate) {
          if (this._stateAtMax(cb, gstate)) {
            if (!this._spendPower(network, 8)) break;
            this._harvestGenericCrop(network, dim, cb, cell, gstate, cfg);
          } else {
            let bumped = false;
            if (cfg.fertilize !== false) {
              const pull = this.networkManager.extractByTypeId(network, dim, "minecraft:bone_meal", 1);
              if (pull && pull.extracted > 0 && this._spendPower(network, 4)) {
                bumped = true;
                let v = 0;
                try { v = Number(cb.permutation.getState(gstate)) || 0; } catch (e) {}
                if (!this._bumpState(cb, gstate, v, 2)) this._bumpState(cb, gstate, v, 1);
              } else if (pull && pull.item && pull.extracted > 0) {
                this.networkManager.insertSerializedItem(network, dim, pull.item, pull.extracted, this.ItemStack, this.EnchantmentTypes);
              }
            }
            if (!bumped && Math.random() < 0.18) {
              const v = (() => { try { return Number(cb.permutation.getState(gstate)) || 0; } catch (e) { return 0; } })();
              this._bumpState(cb, gstate, v, 1);
            }
          }
          continue;
        }
      }

      // 3) empty cell over farmland/soul sand → plant from network
      if (cb.isAir && below && (farmlandHosts(below.typeId) || below.typeId === "minecraft:soul_sand" || below.typeId === "minecraft:end_stone")) {
        for (const [seed, crop] of FARM_SEEDS) {
          const cropHost = FARM_CROPS[crop] ? FARM_CROPS[crop].host : "minecraft:farmland";
          if (cropHost !== below.typeId && !(cropHost === "minecraft:farmland" && farmlandHosts(below.typeId))) continue;
          const pull = this.networkManager.extractByTypeId(network, dim, seed, 1);
          if (pull && pull.extracted > 0 && this._spendPower(network, 4)) {
            try { cb.setType(crop); } catch (e) {}
            break;
          } else if (pull && pull.item && pull.extracted === 0) {
            continue;
          }
        }
        continue;
      }

      // 4) tillable ground → farmland
      if (cb.isAir && below && cfg.till !== false && TILLABLE.includes(below.typeId)) {
        if (!this._spendPower(network, 8)) break;
        try { below.setType("minecraft:farmland"); } catch (e) {}
      }
    }
    cfg.farmCursor = cur;
  }

  /** Tree Planter: plants saplings from network stock on soil cells in front. */
  tickTreePlanter(network, dim, key, loc, block, cfg) {
    const dir = getDeviceTargetOffset(block, cfg.direction);
    if (!dir.x && !dir.z) return;
    const perp = { x: -dir.z, z: dir.x };
    const range = this._upCount(cfg, "rs:range_upgrade");
    const half = 1 + range;
    const depth = 3 + range * 2;
    const cellsPerTick = 2 + this._upCount(cfg, "rs:speed_upgrade") * 6;
    const total = depth * (half * 2 + 1);
    let cur = Number(cfg.plantCursor) || 0;

    for (let o = 0; o < cellsPerTick; o++) {
      const i = cur % total;
      cur++;
      const d = 1 + Math.floor(i / (half * 2 + 1));
      const w = (i % (half * 2 + 1)) - half;
      const cell = { x: loc.x + dir.x * d + perp.x * w, y: loc.y, z: loc.z + dir.z * d + perp.z * w };
      let cb = null;
      try { cb = dim.getBlock(cell); } catch (e) { continue; }
      if (!cb) continue;
      // Orchard sapling growth: tends itself — mature stage → full mini tree.
      if (ORCHARD_SAPLINGS[cb.typeId]) {
        const leaf = ORCHARD_SAPLINGS[cb.typeId];
        let g = 0;
        try { g = cb.permutation.getState("orchard:growth") || 0; } catch (e) { continue; }
        if (g < 3) {
          if (Math.random() < 0.30 && this._spendPower(network, 4)) {
            try { cb.setPermutation(cb.permutation.withState("orchard:growth", g + 1)); } catch (e) {}
          }
          continue;
        }
        if (!this._spendPower(network, 12)) { cfg.plantCursor = cur; return; }
        this._growResourceTree(dim, cell, leaf);
        continue;
      }
      if (!cb.isAir) continue;
      let below = null;
      try { below = dim.getBlock({ x: cell.x, y: cell.y - 1, z: cell.z }); } catch (e) {}
      if (!below || !SAPLING_SOIL.includes(below.typeId)) continue;
      for (const [seedItem, sapling] of SAPLING_PLANTS) {
        if (!matchesFilter(seedItem, cfg.filterMode || "blacklist", cfg.filters || [])) continue;
        const pull = this.networkManager.extractByTypeId(network, dim, seedItem, 1);
        if (!pull || pull.extracted <= 0) continue;
        if (!this._spendPower(network, 4)) { cfg.plantCursor = cur; return; }
        try { cb.setType(sapling); } catch (e) {}
        break;
      }
    }
    cfg.plantCursor = cur;
  }

  /** Build the mini resource tree: 3-log trunk + typed leaf canopy. */
  _growResourceTree(dim, cell, leafId) {
    const put = (x, y, z, id, onlyAir = true) => {
      try {
        const b = dim.getBlock({ x, y, z });
        if (b && (!onlyAir || b.isAir)) b.setType(id);
      } catch (e) {}
    };
    put(cell.x, cell.y, cell.z, "minecraft:oak_log", false);
    put(cell.x, cell.y + 1, cell.z, "minecraft:oak_log", false);
    put(cell.x, cell.y + 2, cell.z, "minecraft:oak_log", false);
    for (const dy of [2, 3])
      for (let dx = -1; dx <= 1; dx++)
        for (let dz = -1; dz <= 1; dz++)
          if (!(dx === 0 && dz === 0 && dy === 2)) put(cell.x + dx, cell.y + dy, cell.z + dz, leafId);
    for (const [dx, dz] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]])
      put(cell.x + dx, cell.y + 4, cell.z + dz, leafId);
  }

  /** Rancher: milks / shears / breeds animals in a radius; produce → network. */
  tickRancher(network, dim, key, loc, cfg) {
    const radius = 3 + this._upCount(cfg, "rs:range_upgrade") * 2;
    const center = { x: loc.x + 0.5, y: loc.y + 0.5, z: loc.z + 0.5 };
    let ents = [];
    try { ents = dim.getEntities({ location: center, maxDistance: radius }); } catch (e) { return; }
    if (!ents.length) return;

    const milk = cfg.milk !== false, shear = cfg.shear !== false, breed = cfg.breed !== false;
    const adults = new Map(); // species -> count
    for (const e of ents) {
      if (!e.isValid || !RANCH_FOOD[e.typeId]) continue;
      const baby = e.getComponent("minecraft:is_baby");
      if (baby && baby.value) continue;
      adults.set(e.typeId, (adults.get(e.typeId) || 0) + 1);

      const cd = this._ranchCd.get(e.id) || 0;
      if (this._tick >= cd) {
        if (milk && RANCH_MILK[e.typeId]) {
          if (this._spendPower(network, 8)) {
            this._insertOrDrop(network, dim, new this.ItemStack("minecraft:milk_bucket", 1), e.location);
            this._ranchCd.set(e.id, this._tick + 60);
          }
        } else if (shear && RANCH_SHEAR[e.typeId]) {
          if (this._spendPower(network, 8)) {
            const n = 1 + Math.floor(Math.random() * 3);
            this._insertOrDrop(network, dim, new this.ItemStack("minecraft:wool", n), e.location);
            this._ranchCd.set(e.id, this._tick + 120);
          }
        }
      }
    }

    // Breed: two+ adults of a species + 2 of its food → a baby pops out.
    if (breed && (this._ranchCd.get("breed:" + key) || 0) <= this._tick) {
      for (const [species, n] of adults) {
        if (n < 2) continue;
        const food = RANCH_FOOD[species];
        const pull = this.networkManager.extractByTypeId(network, dim, food, 2);
        if (!pull || pull.extracted < 2) {
          if (pull && pull.item && pull.extracted > 0)
            this.networkManager.insertSerializedItem(network, dim, pull.item, pull.extracted, this.ItemStack, this.EnchantmentTypes);
          continue;
        }
        if (!this._spendPower(network, 20)) {
          this.networkManager.insertSerializedItem(network, dim, pull.item, pull.extracted, this.ItemStack, this.EnchantmentTypes);
          return;
        }
        const parent = ents.find((e) => e.isValid && e.typeId === species && !(e.getComponent("minecraft:is_baby")?.value));
        try {
          const baby = dim.spawnEntity(species, { x: parent.location.x, y: parent.location.y, z: parent.location.z });
          try { baby.triggerEvent("minecraft:entity_born"); } catch (e2) {}
        } catch (e) {}
        this._ranchCd.set("breed:" + key, this._tick + 120);
        break;
      }
    }
  }

  /** Insert a live ItemStack into the network (serialize-clean path). */
  _insertLive(network, dim, stack) {
    return this.networkManager.insertItemStack(network, dim, stack, stack.amount, this.ItemStack, this.EnchantmentTypes);
  }

  // Insert into the network; whatever doesn't fit drops at `pos` as an item
  // entity instead of being voided.
  _insertOrDrop(network, dim, stack, pos) {
    let inserted = 0;
    try {
      const res = this._insertLive(network, dim, stack);
      inserted = Number(res && res.inserted) || 0;
    } catch (e) {}
    const left = stack.amount - inserted;
    if (left > 0) {
      try {
        dim.spawnItem(new this.ItemStack(stack.typeId, left), { x: pos.x + 0.5, y: pos.y + 0.5, z: pos.z + 0.5 });
      } catch (e) {}
    }
    return { inserted, dropped: left };
  }

  // ---------- generic crop detection ----------
  // First numeric growth/age-style block state (skipping binary *_bit flags so
  // saplings' age_bit doesn't qualify). Lets the farmer handle ANY crop —
  // vanilla, ma:/orchard:, or another add-on's — without a per-crop table.
  _growthStateName(block) {
    let states = null;
    try { states = block.permutation.getAllStates(); } catch (e) { return null; }
    if (!states) return null;
    for (const k in states) {
      if (typeof states[k] === "number" && /growth|age/i.test(k) && !/_bit$/i.test(k)) return k;
    }
    return null;
  }

  /** True when a growing-state block reached its max (crop fully grown). */
  _stateAtMax(block, name) {
    let v;
    try { v = block.permutation.getState(name); } catch (e) { return true; }
    // withState can throw, clamp, or WRAP above the max — only a resulting
    // value of exactly v+1 proves the crop isn't mature. Wraps would let a
    // bump reset a mature crop to stage 0 (looks like a phantom harvest).
    try { return block.permutation.withState(name, v + 1).getState(name) !== v + 1; } catch (e) { return true; }
  }

  /** Apply a growth-state bump only if the engine accepts it cleanly. */
  _bumpState(block, name, v, delta) {
    try {
      const next = block.permutation.withState(name, v + delta);
      if (next.getState(name) === v + delta) { block.setPermutation(next); return true; }
    } catch (e) {}
    return false;
  }

  // Harvest a mature crop we have no drop table for: ask the world for the
  // block's own loot (`loot ... mine`), collect the spawned items into the
  // network, then reset the block to its default permutation (age-0 replant).
  _harvestGenericCrop(network, dim, block, cell, gstate, cfg) {
    const cropId = block.typeId;
    const cx = cell.x + 0.5, cy = cell.y + 0.5, cz = cell.z + 0.5;
    const cmd = `loot spawn ${cx} ${cy} ${cz} mine ${cell.x} ${cell.y} ${cell.z}`;
    let queued = false;
    try {
      const p = dim.runCommandAsync(cmd);
      if (p && p.catch) p.catch(() => {});
      queued = true;
    } catch (e) {
      try { dim.runCommand(cmd); queued = true; } catch (e2) {}
    }
    const finish = () => {
      let got = 0, dropped = 0;
      if (queued) {
        let items = [];
        try { items = dim.getEntities({ location: { x: cx, y: cy, z: cz }, maxDistance: 1.5, type: "minecraft:item" }); } catch (e) {}
        for (const it of items) {
          try {
            const comp = it.getComponent("minecraft:item") || it.getComponent("item");
            const st = comp && comp.itemStack;
            if (st && st.amount > 0) {
              const r = this._insertOrDrop(network, dim, st, cell);
              got += r.inserted; dropped += r.dropped;
            }
            try { it.remove(); } catch (e) { try { it.kill(); } catch (e2) {} }
          } catch (e) {}
        }
      }
      let b = null;
      try { b = dim.getBlock(cell); } catch (e) {}
      if (b && b.typeId === cropId) {
        // gentle harvest: reset the growth state to 0, plant stays in place
        try { b.setPermutation(b.permutation.withState(gstate, 0)); }
        catch (e) { try { b.setType(cropId); } catch (e2) {} }
      }
      if (cfg) cfg.farmLast = `${cropId.split(":")[1]}: +${got}${dropped ? ` (${dropped} dropped)` : ""}`;
    };
    try { system.runTimeout(finish, 2); } catch (e) { finish(); }
  }

  // ---------- fast loop (fan / conveyor / elevator) — every 5 ticks ----------

  tickFast(dim) {
    const t0 = Date.now();
    this._fastTick = (this._fastTick || 0) + 1;
    const index = this.deviceRegistry.getAllDeviceKeys();
    for (const [key, typeId] of Object.entries(index)) {
      if (typeId !== RS_BLOCKS.FAN && typeId !== RS_BLOCKS.CONVEYOR && typeId !== RS_BLOCKS.ELEVATOR) continue;
      const { dimensionId, location } = parsePosKey(key);
      if (dimensionId !== dim.id) continue;
      const cfg = this.deviceRegistry.getConfig(key, typeId);
      if (cfg.enabled === false) continue;
      let block = null;
      try { block = dim.getBlock(location); } catch (e) { continue; }
      if (!block || !this._allowedByRedstone(block, cfg)) continue;
      try {
        if (typeId === RS_BLOCKS.FAN) this._tickFan(dim, location, block, cfg);
        else if (typeId === RS_BLOCKS.CONVEYOR) this._tickConveyor(dim, location, block, cfg);
        else this._tickElevator(dim, key, location, cfg);
      } catch (e) {}
    }
    const ms = Date.now() - t0;
    if (ms > 100) console.warn(`[RS-Auto] slow tickFast(${dim.id}): ${ms}ms`);
  }

  /** Cardinal facing of a device block -> unit offset of the acted-on position. */
  _facingDir(block, cfg) {
    return getDeviceTargetOffset(block, cfg && cfg.direction);
  }

  /** Fan tick: pushes entities in front of it in the facing direction. */
  _tickFan(dim, loc, block, cfg) {
    const dir = this._facingDir(block, cfg);
    const range = 3 + this._upCount(cfg, "rs:range_upgrade") * 2;
    const speed = 0.10 + this._upCount(cfg, "rs:speed_upgrade") * 0.04;
    for (let d = 1; d <= range; d++) {
      const cell = { x: loc.x + dir.x * d + 0.5, y: loc.y + 0.5, z: loc.z + dir.z * d + 0.5 };
      let ents = [];
      try { ents = dim.getEntities({ location: cell, maxDistance: 0.8 }); } catch (e) {}
      for (const e of ents) {
        if (!e.isValid || e.typeId === "minecraft:armor_stand" || e.typeId.startsWith("rs:")) continue;
        try {
          if (e.typeId === "minecraft:player") e.teleport({ x: e.location.x + dir.x * 0.15, y: e.location.y, z: e.location.z + dir.z * 0.15 });
          else e.applyImpulse({ x: dir.x * speed, y: 0.01, z: dir.z * speed });
        } catch (e2) {}
      }
    }
  }

  /** Conveyor tick: slides item entities standing on it one step. */
  _tickConveyor(dim, loc, block, cfg) {
    const dir = this._facingDir(block, cfg);
    let ents = [];
    try { ents = dim.getEntities({ location: { x: loc.x + 0.5, y: loc.y + 1.0, z: loc.z + 0.5 }, maxDistance: 0.8 }); } catch (e) { return; }
    const speed = 0.12 + this._upCount(cfg, "rs:speed_upgrade") * 0.05;
    for (const e of ents) {
      if (!e.isValid || e.typeId === "minecraft:armor_stand" || e.typeId.startsWith("rs:")) continue;
      try {
        if (e.typeId === "minecraft:player") e.teleport({ x: e.location.x + dir.x * 0.12, y: e.location.y, z: e.location.z + dir.z * 0.12 });
        else e.applyImpulse({ x: dir.x * speed, y: 0, z: dir.z * speed });
      } catch (e2) {}
    }
  }

  /** Elevator tick: teleport player up/down between stacked elevator blocks. */
  _tickElevator(dim, key, loc, cfg) {
    let players = [];
    try {
      players = dim.getEntities({ location: { x: loc.x + 0.5, y: loc.y + 1.0, z: loc.z + 0.5 }, maxDistance: 0.7, type: "minecraft:player" });
    } catch (e) { return; }
    for (const p of players) {
      const cd = this._elevatorCd.get(p.id) || 0;
      if (this._fastTick < cd) continue;
      const sneaking = !!p.isSneaking;
      const vel = p.getVelocity ? p.getVelocity() : { y: 0 };
      const jumping = (typeof p.isJumping === "boolean" && p.isJumping) || vel.y > 0.15;
      if (!sneaking && !jumping) continue;
      // find next pad up (jump) or down (sneak) within 16
      for (let dy = 1; dy <= 16; dy++) {
        const bl = { x: loc.x, y: loc.y + (jumping ? dy : -dy), z: loc.z };
        let b = null;
        try { b = dim.getBlock(bl); } catch (e2) { break; }
        if (!b) break;
        if (b.typeId === RS_BLOCKS.ELEVATOR) {
          p.teleport({ x: bl.x + 0.5, y: bl.y + 1.0, z: bl.z + 0.5 });
          this._elevatorCd.set(p.id, this._fastTick + 8); // ~2s cooldown
          break;
        }
        if (!b.isAir && !b.isLiquid && dy > 1) break; // wall in the shaft
      }
    }
  }
}
