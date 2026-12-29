/**
 * 3x3 Crafting Grid recipe matcher for Refined Storage Bedrock.
 * Matches shaped (position-normalized) and shapeless recipes for Refined Storage,
 * vanilla Minecraft items (generated table), and player-encoded custom/modded recipes.
 */

import { VANILLA_SHAPED, VANILLA_SHAPELESS } from "./vanillaRecipes.js";
import { PACK_SHAPED, PACK_SHAPELESS } from "./packRecipes.js";

const SHAPED_RECIPES = [
  // Refined Storage
  { pattern: ["II", "IQ"], key: { I: "minecraft:iron_ingot", Q: "minecraft:quartz" }, out: "rs:quartz_enriched_iron", count: 4 },
  { pattern: ["STS"], key: { S: "minecraft:string", T: "minecraft:slime_ball" }, out: "rs:processor_binding", count: 8 },
  { pattern: ["QQQ", "QSQ", "QQQ"], key: { Q: "rs:quartz_enriched_iron", S: "minecraft:stone" }, out: "rs:machine_casing", count: 1 },
  { pattern: ["QQQ", "GRG", "QQQ"], key: { Q: "rs:quartz_enriched_iron", G: "minecraft:glass", R: "minecraft:redstone" }, out: "rs:cable", count: 12 },
  { pattern: ["QSQ", "SMS", "QAQ"], key: { Q: "rs:quartz_enriched_iron", S: "rs:silicon", M: "rs:machine_casing", A: "rs:advanced_processor" }, out: "rs:controller", count: 1 },
  { pattern: ["QCQ", "QMQ", "QAQ"], key: { Q: "rs:quartz_enriched_iron", C: "minecraft:chest", M: "rs:machine_casing", A: "rs:advanced_processor" }, out: "rs:disk_drive", count: 1 },
  { pattern: ["GRG", "R R", "QQQ"], key: { G: "minecraft:glass", R: "minecraft:redstone", Q: "rs:quartz_enriched_iron" }, out: "rs:storage_housing", count: 1 },
  { pattern: ["SQS", "GRG", "SGS"], key: { S: "rs:silicon", Q: "rs:quartz_enriched_iron", G: "minecraft:glass", R: "minecraft:redstone" }, out: "rs:1k_storage_part", count: 1 },
  { pattern: ["PQP", "RSR", "PRP"], key: { P: "rs:basic_processor", Q: "rs:quartz_enriched_iron", R: "rs:1k_storage_part", S: "minecraft:redstone" }, out: "rs:4k_storage_part", count: 1 },
  { pattern: ["PQP", "RSR", "PRP"], key: { P: "rs:improved_processor", Q: "rs:quartz_enriched_iron", R: "rs:4k_storage_part", S: "minecraft:redstone" }, out: "rs:16k_storage_part", count: 1 },
  { pattern: ["PQP", "RSR", "PRP"], key: { P: "rs:advanced_processor", Q: "rs:quartz_enriched_iron", R: "rs:16k_storage_part", S: "minecraft:redstone" }, out: "rs:64k_storage_part", count: 1 },
  { pattern: ["Q Q", "QPQ", " Q "], key: { Q: "rs:quartz_enriched_iron", P: "rs:basic_processor" }, out: "rs:wrench", count: 1 },
  // Mystical Agriculture — dye essence: arrangement picks the color.
  { pattern: ["#"],              key: { "#": "ma:dye_essence" }, out: "minecraft:white_dye",      count: 4 },
  { pattern: ["##"],             key: { "#": "ma:dye_essence" }, out: "minecraft:light_gray_dye", count: 4 },
  { pattern: ["#", "#"],         key: { "#": "ma:dye_essence" }, out: "minecraft:gray_dye",       count: 4 },
  { pattern: ["# ", " #"],       key: { "#": "ma:dye_essence" }, out: "minecraft:black_dye",      count: 4 },
  { pattern: ["###", " # "],     key: { "#": "ma:dye_essence" }, out: "minecraft:brown_dye",      count: 4 },
  { pattern: ["## ", " ##"],     key: { "#": "ma:dye_essence" }, out: "minecraft:red_dye",        count: 4 },
  { pattern: ["##", " #"],       key: { "#": "ma:dye_essence" }, out: "minecraft:orange_dye",     count: 4 },
  { pattern: ["# #", " # ", "# #"], key: { "#": "ma:dye_essence" }, out: "minecraft:yellow_dye",  count: 4 },
  { pattern: [" #", "##"],       key: { "#": "ma:dye_essence" }, out: "minecraft:lime_dye",       count: 4 },
  { pattern: ["###"],            key: { "#": "ma:dye_essence" }, out: "minecraft:green_dye",      count: 4 },
  { pattern: ["#", "#", "#"],    key: { "#": "ma:dye_essence" }, out: "minecraft:cyan_dye",       count: 4 },
  { pattern: [" # ", "###", " # "], key: { "#": "ma:dye_essence" }, out: "minecraft:light_blue_dye", count: 4 },
  { pattern: ["  #", " # ", "#  "], key: { "#": "ma:dye_essence" }, out: "minecraft:blue_dye",    count: 4 },
  { pattern: ["##", "##"],       key: { "#": "ma:dye_essence" }, out: "minecraft:purple_dye",     count: 4 },
  { pattern: ["# #", "# #"],     key: { "#": "ma:dye_essence" }, out: "minecraft:magenta_dye",    count: 4 },
  { pattern: ["# #", " # "],     key: { "#": "ma:dye_essence" }, out: "minecraft:pink_dye",       count: 4 },
  // Kept in sync with MysticalAgriculture_BP/recipes/*.json (shapeless).
  // Core Vanilla
  { pattern: ["PP", "PP"], key: { P: "minecraft:oak_planks" }, out: "minecraft:crafting_table", count: 1 },
  { pattern: ["PPP", "P P", "PPP"], key: { P: "minecraft:oak_planks" }, out: "minecraft:chest", count: 1 },
  { pattern: ["CCC", "C C", "CCC"], key: { C: "minecraft:cobblestone" }, out: "minecraft:furnace", count: 1 },
  { pattern: ["P", "P"], key: { P: "minecraft:oak_planks" }, out: "minecraft:stick", count: 4 },
  { pattern: ["C", "S"], key: { C: "minecraft:coal", S: "minecraft:stick" }, out: "minecraft:torch", count: 4 },
  { pattern: ["I I", " I "], key: { I: "minecraft:iron_ingot" }, out: "minecraft:bucket", count: 1 },
  { pattern: ["I I", "ICI", " I "], key: { I: "minecraft:iron_ingot", C: "minecraft:chest" }, out: "minecraft:hopper", count: 1 },
  { pattern: ["III", "III", "III"], key: { I: "minecraft:iron_ingot" }, out: "minecraft:iron_block", count: 1 },
  { pattern: ["GGG", "GGG", "GGG"], key: { G: "minecraft:gold_ingot" }, out: "minecraft:gold_block", count: 1 },
  { pattern: ["DDD", "DDD", "DDD"], key: { D: "minecraft:diamond" }, out: "minecraft:diamond_block", count: 1 },
  { pattern: ["RRR", "RRR", "RRR"], key: { R: "minecraft:redstone" }, out: "minecraft:redstone_block", count: 1 },
  { pattern: ["CCC", "CCC", "CCC"], key: { C: "minecraft:coal" }, out: "minecraft:coal_block", count: 1 },
];

const SHAPELESS_RECIPES = [
  // Refined Storage
  { inputs: ["rs:processor_binding", "minecraft:iron_ingot", "rs:silicon", "minecraft:redstone"], out: "rs:basic_processor", count: 1 },
  { inputs: ["rs:processor_binding", "minecraft:gold_ingot", "rs:silicon", "minecraft:redstone"], out: "rs:improved_processor", count: 1 },
  { inputs: ["rs:processor_binding", "minecraft:diamond", "rs:silicon", "minecraft:redstone"], out: "rs:advanced_processor", count: 1 },
  { inputs: ["rs:basic_processor", "minecraft:glowstone_dust"], out: "rs:construction_core", count: 1 },
  { inputs: ["rs:basic_processor", "minecraft:quartz"], out: "rs:destruction_core", count: 1 },
  { inputs: ["rs:grid", "minecraft:crafting_table", "rs:advanced_processor"], out: "rs:crafting_grid", count: 1 },
  { inputs: ["rs:grid", "minecraft:bucket", "rs:advanced_processor"], out: "rs:fluid_grid", count: 1 },
  { inputs: ["rs:machine_casing", "minecraft:furnace", "rs:advanced_processor"], out: "rs:furnace", count: 1 },
  { inputs: ["rs:machine_casing", "minecraft:smithing_table", "rs:advanced_processor"], out: "rs:smithing_table", count: 1 },
  { inputs: ["rs:machine_casing", "minecraft:anvil", "rs:advanced_processor"], out: "rs:anvil", count: 1 },
  { inputs: ["rs:machine_casing", "minecraft:enchanting_table", "rs:advanced_processor"], out: "rs:enchanting_table", count: 1 },
  { inputs: ["rs:storage_housing", "rs:1k_storage_part"], out: "rs:1k_storage_disk", count: 1 },
  { inputs: ["rs:storage_housing", "rs:4k_storage_part"], out: "rs:4k_storage_disk", count: 1 },
  { inputs: ["rs:storage_housing", "rs:16k_storage_part"], out: "rs:16k_storage_disk", count: 1 },
  { inputs: ["rs:storage_housing", "rs:64k_storage_part"], out: "rs:64k_storage_disk", count: 1 },
  { inputs: ["rs:storage_housing", "rs:64k_fluid_storage_part"], out: "rs:64k_fluid_storage_disk", count: 1 },
  { inputs: ["rs:storage_housing", "rs:256k_fluid_storage_part"], out: "rs:256k_fluid_storage_disk", count: 1 },
  { inputs: ["rs:storage_housing", "rs:1024k_fluid_storage_part"], out: "rs:1024k_fluid_storage_disk", count: 1 },
  { inputs: ["rs:storage_housing", "rs:4096k_fluid_storage_part"], out: "rs:4096k_fluid_storage_disk", count: 1 },
  // Mystical Agriculture — essence -> drops, seed crafting, accelerator tiers.
  // Kept in sync with MysticalAgriculture_BP/recipes/*.json (shapeless).
  { inputs: ["ma:blaze_essence", "ma:blaze_essence", "ma:blaze_essence"], out: "minecraft:blaze_rod", count: 2 },
  { inputs: ["ma:coal_essence", "ma:coal_essence", "ma:coal_essence"], out: "minecraft:coal", count: 4 },
  { inputs: ["ma:copper_essence", "ma:copper_essence", "ma:copper_essence"], out: "minecraft:copper_ingot", count: 3 },
  { inputs: ["ma:creeper_essence", "ma:creeper_essence", "ma:creeper_essence"], out: "minecraft:gunpowder", count: 4 },
  { inputs: ["ma:diamond_essence", "ma:diamond_essence", "ma:diamond_essence"], out: "minecraft:diamond", count: 1 },
  { inputs: ["ma:end_essence", "ma:end_essence", "ma:end_essence"], out: "minecraft:ender_pearl", count: 1 },
  { inputs: ["ma:enderman_essence", "ma:enderman_essence", "ma:enderman_essence"], out: "minecraft:ender_pearl", count: 2 },
  { inputs: ["ma:ghast_essence", "ma:ghast_essence", "ma:ghast_essence"], out: "minecraft:ghast_tear", count: 1 },
  { inputs: ["ma:gold_essence", "ma:gold_essence", "ma:gold_essence"], out: "minecraft:gold_ingot", count: 2 },
  { inputs: ["ma:iron_essence", "ma:iron_essence", "ma:iron_essence"], out: "minecraft:iron_ingot", count: 2 },
  { inputs: ["ma:nature_essence", "ma:nature_essence", "ma:nature_essence"], out: "minecraft:bone_meal", count: 6 },
  { inputs: ["ma:nether_essence", "ma:nether_essence", "ma:nether_essence"], out: "minecraft:nether_wart", count: 4 },
  { inputs: ["ma:quartz_essence", "ma:quartz_essence", "ma:quartz_essence"], out: "minecraft:quartz", count: 4 },
  { inputs: ["ma:skeleton_essence", "ma:skeleton_essence", "ma:skeleton_essence"], out: "minecraft:bone", count: 4 },
  { inputs: ["ma:slime_essence", "ma:slime_essence", "ma:slime_essence"], out: "minecraft:slime_ball", count: 4 },
  { inputs: ["ma:spider_essence", "ma:spider_essence", "ma:spider_essence"], out: "minecraft:string", count: 4 },
  { inputs: ["ma:zombie_essence", "ma:zombie_essence", "ma:zombie_essence"], out: "minecraft:rotten_flesh", count: 4 },
  { inputs: ["minecraft:wheat_seeds", "minecraft:bone_meal", "minecraft:bone_meal", "minecraft:bone_meal", "minecraft:bone_meal"], out: "ma:inferium_seeds", count: 1 },
  { inputs: ["minecraft:wheat_seeds", "ma:inferium_essence", "ma:inferium_essence", "minecraft:coal", "minecraft:coal", "minecraft:coal", "minecraft:coal"], out: "ma:coal_seeds", count: 1 },
  { inputs: ["minecraft:wheat_seeds", "ma:inferium_essence", "ma:inferium_essence", "minecraft:copper_ingot", "minecraft:copper_ingot", "minecraft:copper_ingot", "minecraft:copper_ingot"], out: "ma:copper_seeds", count: 1 },
  { inputs: ["minecraft:wheat_seeds", "ma:inferium_essence", "ma:inferium_essence", "minecraft:diamond", "minecraft:diamond", "minecraft:diamond", "minecraft:diamond"], out: "ma:diamond_seeds", count: 1 },
  { inputs: ["minecraft:wheat_seeds", "ma:inferium_essence", "ma:inferium_essence", "minecraft:end_stone", "minecraft:end_stone", "minecraft:end_stone", "minecraft:end_stone"], out: "ma:end_seeds", count: 1 },
  { inputs: ["minecraft:wheat_seeds", "ma:inferium_essence", "ma:inferium_essence", "minecraft:gold_ingot", "minecraft:gold_ingot", "minecraft:gold_ingot", "minecraft:gold_ingot"], out: "ma:gold_seeds", count: 1 },
  { inputs: ["minecraft:wheat_seeds", "ma:inferium_essence", "ma:inferium_essence", "minecraft:grass_block", "minecraft:grass_block", "minecraft:grass_block", "minecraft:grass_block"], out: "ma:nature_seeds", count: 1 },
  { inputs: ["minecraft:wheat_seeds", "ma:inferium_essence", "ma:inferium_essence", "minecraft:iron_ingot", "minecraft:iron_ingot", "minecraft:iron_ingot", "minecraft:iron_ingot"], out: "ma:iron_seeds", count: 1 },
  { inputs: ["minecraft:wheat_seeds", "ma:inferium_essence", "ma:inferium_essence", "minecraft:netherrack", "minecraft:netherrack", "minecraft:netherrack", "minecraft:netherrack"], out: "ma:nether_seeds", count: 1 },
  { inputs: ["minecraft:wheat_seeds", "ma:inferium_essence", "ma:inferium_essence", "minecraft:quartz", "minecraft:quartz", "minecraft:quartz", "minecraft:quartz"], out: "ma:quartz_seeds", count: 1 },
  { inputs: ["minecraft:wheat_seeds", "ma:soul_essence", "ma:soul_essence", "minecraft:blaze_rod", "minecraft:blaze_rod", "minecraft:blaze_rod", "minecraft:blaze_rod"], out: "ma:blaze_seeds", count: 1 },
  { inputs: ["minecraft:wheat_seeds", "ma:soul_essence", "ma:soul_essence", "minecraft:bone", "minecraft:bone", "minecraft:bone", "minecraft:bone"], out: "ma:skeleton_seeds", count: 1 },
  { inputs: ["minecraft:wheat_seeds", "ma:soul_essence", "ma:soul_essence", "minecraft:ender_pearl", "minecraft:ender_pearl", "minecraft:ender_pearl", "minecraft:ender_pearl"], out: "ma:enderman_seeds", count: 1 },
  { inputs: ["minecraft:wheat_seeds", "ma:soul_essence", "ma:soul_essence", "minecraft:ghast_tear", "minecraft:ghast_tear", "minecraft:ghast_tear", "minecraft:ghast_tear"], out: "ma:ghast_seeds", count: 1 },
  { inputs: ["minecraft:wheat_seeds", "ma:soul_essence", "ma:soul_essence", "minecraft:gunpowder", "minecraft:gunpowder", "minecraft:gunpowder", "minecraft:gunpowder"], out: "ma:creeper_seeds", count: 1 },
  { inputs: ["minecraft:wheat_seeds", "ma:soul_essence", "ma:soul_essence", "minecraft:rotten_flesh", "minecraft:rotten_flesh", "minecraft:rotten_flesh", "minecraft:rotten_flesh"], out: "ma:zombie_seeds", count: 1 },
  { inputs: ["minecraft:wheat_seeds", "ma:soul_essence", "ma:soul_essence", "minecraft:slime_ball", "minecraft:slime_ball", "minecraft:slime_ball", "minecraft:slime_ball"], out: "ma:slime_seeds", count: 1 },
  { inputs: ["minecraft:wheat_seeds", "ma:soul_essence", "ma:soul_essence", "minecraft:string", "minecraft:string", "minecraft:string", "minecraft:string"], out: "ma:spider_seeds", count: 1 },
  { inputs: ["ma:growth_accelerator_1", "ma:inferium_essence", "ma:inferium_essence", "ma:inferium_essence", "ma:inferium_essence"], out: "ma:growth_accelerator_2", count: 1 },
  { inputs: ["ma:growth_accelerator_2", "ma:inferium_essence", "ma:inferium_essence", "ma:inferium_essence", "ma:inferium_essence"], out: "ma:growth_accelerator_3", count: 1 },
  { inputs: ["ma:emerald_essence", "ma:emerald_essence", "ma:emerald_essence"], out: "minecraft:emerald", count: 1 },
  { inputs: ["minecraft:wheat_seeds", "ma:inferium_essence", "ma:inferium_essence", "minecraft:emerald", "minecraft:emerald", "minecraft:emerald", "minecraft:emerald"], out: "ma:emerald_seeds", count: 1 },
  { inputs: ["ma:lapis_essence", "ma:lapis_essence", "ma:lapis_essence"], out: "minecraft:lapis_lazuli", count: 8 },
  { inputs: ["minecraft:wheat_seeds", "ma:inferium_essence", "ma:inferium_essence", "minecraft:lapis_lazuli", "minecraft:lapis_lazuli", "minecraft:lapis_lazuli", "minecraft:lapis_lazuli"], out: "ma:lapis_seeds", count: 1 },
  { inputs: ["ma:ocean_essence", "ma:ocean_essence", "ma:ocean_essence", "ma:nature_essence", "ma:soul_essence"], out: "minecraft:cod", count: 4 },
  { inputs: ["ma:ocean_essence", "ma:ocean_essence", "ma:ocean_essence", "ma:nature_essence"], out: "minecraft:ink_sac", count: 4 },
  { inputs: ["ma:ocean_essence", "ma:ocean_essence"], out: "minecraft:kelp", count: 8 },
  { inputs: ["ma:ocean_essence", "ma:ocean_essence", "ma:ocean_essence", "ma:coal_essence"], out: "minecraft:nautilus_shell", count: 1 },
  { inputs: ["ma:ocean_essence", "ma:ocean_essence", "ma:ocean_essence", "ma:quartz_essence"], out: "minecraft:prismarine_crystals", count: 6 },
  { inputs: ["ma:ocean_essence", "ma:ocean_essence", "ma:ocean_essence"], out: "minecraft:prismarine_shard", count: 8 },
  { inputs: ["ma:ocean_essence", "ma:ocean_essence", "ma:ocean_essence", "ma:quartz_essence", "ma:quartz_essence"], out: "minecraft:sea_lantern", count: 1 },
  { inputs: ["ma:ocean_essence", "ma:ocean_essence", "ma:ocean_essence", "ma:nature_essence", "ma:nature_essence"], out: "minecraft:sponge", count: 1 },
  { inputs: ["minecraft:wheat_seeds", "ma:inferium_essence", "ma:inferium_essence", "minecraft:prismarine_shard", "minecraft:prismarine_shard", "minecraft:prismarine_shard", "minecraft:prismarine_shard"], out: "ma:ocean_seeds", count: 1 },
  { inputs: ["ma:redstone_essence", "ma:redstone_essence", "ma:redstone_essence"], out: "minecraft:redstone", count: 8 },
  { inputs: ["minecraft:wheat_seeds", "ma:inferium_essence", "ma:inferium_essence", "minecraft:redstone", "minecraft:redstone", "minecraft:redstone", "minecraft:redstone"], out: "ma:redstone_seeds", count: 1 },
  { inputs: ["ma:stone_essence", "ma:stone_essence", "ma:stone_essence", "ma:coal_essence"], out: "minecraft:andesite", count: 8 },
  { inputs: ["ma:stone_essence", "ma:stone_essence", "ma:stone_essence", "minecraft:bone_meal", "minecraft:bone_meal"], out: "minecraft:calcite", count: 8 },
  { inputs: ["ma:stone_essence", "ma:stone_essence"], out: "minecraft:cobblestone", count: 16 },
  { inputs: ["ma:stone_essence", "ma:stone_essence", "ma:stone_essence", "ma:coal_essence", "ma:coal_essence"], out: "minecraft:deepslate", count: 8 },
  { inputs: ["ma:stone_essence", "ma:stone_essence", "ma:stone_essence", "ma:quartz_essence", "ma:nature_essence"], out: "minecraft:diorite", count: 8 },
  { inputs: ["ma:stone_essence", "ma:stone_essence", "ma:stone_essence", "ma:quartz_essence"], out: "minecraft:granite", count: 8 },
  { inputs: ["ma:stone_essence", "ma:stone_essence", "ma:stone_essence", "ma:nature_essence"], out: "minecraft:mossy_cobblestone", count: 8 },
  { inputs: ["ma:stone_essence", "ma:stone_essence", "ma:stone_essence", "ma:nature_essence", "ma:nature_essence"], out: "minecraft:mossy_stone_bricks", count: 8 },
  { inputs: ["ma:stone_essence", "ma:stone_essence", "ma:stone_essence"], out: "minecraft:stone", count: 16 },
  { inputs: ["ma:stone_essence", "ma:stone_essence", "ma:stone_essence", "ma:stone_essence"], out: "minecraft:stone_bricks", count: 16 },
  { inputs: ["ma:stone_essence", "ma:stone_essence", "ma:stone_essence", "ma:coal_essence", "ma:quartz_essence"], out: "minecraft:tuff", count: 8 },
  { inputs: ["minecraft:wheat_seeds", "ma:inferium_essence", "ma:inferium_essence", "minecraft:stone", "minecraft:stone", "minecraft:stone", "minecraft:stone"], out: "ma:stone_seeds", count: 1 },
  { inputs: ["ma:glowstone_essence", "ma:glowstone_essence", "ma:glowstone_essence"], out: "minecraft:glowstone_dust", count: 6 },
  { inputs: ["minecraft:wheat_seeds", "ma:inferium_essence", "ma:inferium_essence", "minecraft:glowstone_dust", "minecraft:glowstone_dust", "minecraft:glowstone_dust", "minecraft:glowstone_dust"], out: "ma:glowstone_seeds", count: 1 },
  { inputs: ["ma:bone_essence", "ma:bone_essence", "ma:bone_essence"], out: "minecraft:bone", count: 4 },
  { inputs: ["ma:bone_essence", "ma:bone_essence"], out: "minecraft:bone_meal", count: 8 },
  { inputs: ["minecraft:wheat_seeds", "ma:inferium_essence", "ma:inferium_essence", "minecraft:bone", "minecraft:bone", "minecraft:bone", "minecraft:bone"], out: "ma:bone_seeds", count: 1 },
  { inputs: ["minecraft:wheat_seeds", "ma:inferium_essence", "ma:inferium_essence", "minecraft:red_dye", "minecraft:yellow_dye", "minecraft:blue_dye", "minecraft:green_dye"], out: "ma:dye_seeds", count: 1 },
  { inputs: ["ma:netherite_essence", "ma:netherite_essence", "ma:netherite_essence"], out: "minecraft:netherite_scrap", count: 1 },
  { inputs: ["minecraft:wheat_seeds", "ma:soul_essence", "ma:soul_essence", "minecraft:ancient_debris", "minecraft:ancient_debris", "minecraft:ancient_debris", "minecraft:ancient_debris"], out: "ma:netherite_seeds", count: 1 },
  { inputs: ["minecraft:wheat_seeds", "ma:soul_essence", "ma:soul_essence", "minecraft:glass_bottle", "minecraft:glass_bottle", "minecraft:glass_bottle", "minecraft:glass_bottle"], out: "ma:witch_seeds", count: 1 },
  { inputs: ["ma:witch_essence", "ma:witch_essence", "ma:witch_essence"], out: "minecraft:glass_bottle", count: 4 },
  { inputs: ["ma:witch_essence", "ma:witch_essence", "ma:nature_essence"], out: "minecraft:sugar", count: 4 },
  { inputs: ["ma:witch_essence", "ma:witch_essence", "ma:quartz_essence"], out: "minecraft:glowstone_dust", count: 4 },
  { inputs: ["ma:witch_essence", "ma:witch_essence", "ma:coal_essence"], out: "minecraft:gunpowder", count: 4 },
  { inputs: ["ma:witch_essence", "ma:witch_essence", "ma:blaze_essence"], out: "minecraft:spider_eye", count: 2 },
  { inputs: ["minecraft:wheat_seeds", "ma:soul_essence", "ma:soul_essence", "minecraft:rotten_flesh", "minecraft:rotten_flesh", "minecraft:rotten_flesh", "minecraft:copper_ingot"], out: "ma:drowned_seeds", count: 1 },
  { inputs: ["ma:drowned_essence", "ma:drowned_essence", "ma:drowned_essence"], out: "minecraft:rotten_flesh", count: 4 },
  { inputs: ["ma:drowned_essence", "ma:drowned_essence", "ma:coal_essence", "ma:copper_essence"], out: "minecraft:copper_ingot", count: 2 },
  { inputs: ["minecraft:wheat_seeds", "ma:soul_essence", "ma:soul_essence", "minecraft:rotten_flesh", "minecraft:rotten_flesh", "minecraft:rotten_flesh", "minecraft:sand"], out: "ma:husk_seeds", count: 1 },
  { inputs: ["ma:husk_essence", "ma:husk_essence", "ma:husk_essence"], out: "minecraft:rotten_flesh", count: 4 },
  { inputs: ["ma:husk_essence", "ma:husk_essence", "ma:nature_essence"], out: "minecraft:potato", count: 2 },
  { inputs: ["ma:husk_essence", "ma:husk_essence", "ma:iron_essence"], out: "minecraft:iron_ingot", count: 2 },
  { inputs: ["minecraft:wheat_seeds", "ma:soul_essence", "ma:soul_essence", "minecraft:bone", "minecraft:bone", "minecraft:bone", "minecraft:ice"], out: "ma:stray_seeds", count: 1 },
  { inputs: ["ma:stray_essence", "ma:stray_essence", "ma:stray_essence"], out: "minecraft:bone", count: 4 },
  { inputs: ["ma:stray_essence", "ma:stray_essence", "ma:nature_essence"], out: "minecraft:arrow", count: 8 },
  { inputs: ["minecraft:wheat_seeds", "ma:soul_essence", "ma:soul_essence", "minecraft:coal", "minecraft:coal", "minecraft:coal", "minecraft:coal"], out: "ma:wither_skeleton_seeds", count: 1 },
  { inputs: ["ma:wither_skeleton_essence", "ma:wither_skeleton_essence", "ma:wither_skeleton_essence"], out: "minecraft:coal", count: 4 },
  { inputs: ["ma:wither_skeleton_essence", "ma:wither_skeleton_essence", "ma:nature_essence"], out: "minecraft:wither_rose", count: 2 },
  { inputs: ["ma:wither_skeleton_essence", "ma:wither_skeleton_essence", "ma:soul_essence"], out: "minecraft:wither_skeleton_skull", count: 1 },
  { inputs: ["minecraft:wheat_seeds", "ma:soul_essence", "ma:soul_essence", "minecraft:magma_cream", "minecraft:magma_cream", "minecraft:magma_cream", "minecraft:magma_cream"], out: "ma:magma_cube_seeds", count: 1 },
  { inputs: ["ma:magma_cube_essence", "ma:magma_cube_essence", "ma:magma_cube_essence"], out: "minecraft:magma_cream", count: 4 },
  { inputs: ["minecraft:wheat_seeds", "ma:soul_essence", "ma:soul_essence", "minecraft:phantom_membrane", "minecraft:phantom_membrane", "minecraft:phantom_membrane", "minecraft:phantom_membrane"], out: "ma:phantom_seeds", count: 1 },
  { inputs: ["ma:phantom_essence", "ma:phantom_essence", "ma:phantom_essence"], out: "minecraft:phantom_membrane", count: 2 },
  { inputs: ["minecraft:wheat_seeds", "ma:soul_essence", "ma:soul_essence", "minecraft:shulker_shell", "minecraft:shulker_shell", "minecraft:shulker_shell", "minecraft:shulker_shell"], out: "ma:shulker_seeds", count: 1 },
  { inputs: ["ma:shulker_essence", "ma:shulker_essence", "ma:shulker_essence"], out: "minecraft:shulker_shell", count: 1 },
  { inputs: ["minecraft:wheat_seeds", "ma:soul_essence", "ma:soul_essence", "minecraft:prismarine_shard", "minecraft:prismarine_shard", "minecraft:prismarine_shard", "minecraft:prismarine_shard"], out: "ma:guardian_seeds", count: 1 },
  { inputs: ["ma:guardian_essence", "ma:guardian_essence", "ma:guardian_essence"], out: "minecraft:prismarine_shard", count: 4 },
  { inputs: ["ma:guardian_essence", "ma:guardian_essence", "ma:quartz_essence"], out: "minecraft:prismarine_crystals", count: 4 },
  { inputs: ["ma:guardian_essence", "ma:guardian_essence", "ma:nature_essence"], out: "minecraft:cod", count: 4 },
  { inputs: ["minecraft:wheat_seeds", "ma:soul_essence", "ma:soul_essence", "minecraft:breeze_rod", "minecraft:breeze_rod", "minecraft:breeze_rod", "minecraft:breeze_rod"], out: "ma:breeze_seeds", count: 1 },
  { inputs: ["ma:breeze_essence", "ma:breeze_essence", "ma:breeze_essence"], out: "minecraft:breeze_rod", count: 2 },
  { inputs: ["minecraft:wheat_seeds", "ma:soul_essence", "ma:soul_essence", "minecraft:bone", "minecraft:bone", "minecraft:bone", "minecraft:brown_mushroom"], out: "ma:bogged_seeds", count: 1 },
  { inputs: ["ma:bogged_essence", "ma:bogged_essence", "ma:bogged_essence"], out: "minecraft:bone", count: 4 },
  { inputs: ["ma:bogged_essence", "ma:bogged_essence", "ma:nature_essence"], out: "minecraft:brown_mushroom", count: 2 },
  { inputs: ["ma:bogged_essence", "ma:bogged_essence", "ma:coal_essence"], out: "minecraft:arrow", count: 8 },
  { inputs: ["minecraft:wheat_seeds", "ma:soul_essence", "ma:soul_essence", "minecraft:echo_shard", "minecraft:echo_shard", "minecraft:echo_shard", "minecraft:echo_shard"], out: "ma:warden_seeds", count: 1 },
  { inputs: ["ma:warden_essence", "ma:warden_essence", "ma:warden_essence"], out: "minecraft:sculk_catalyst", count: 1 },
  { inputs: ["minecraft:wheat_seeds", "ma:soul_essence", "ma:soul_essence", "minecraft:porkchop", "minecraft:porkchop", "minecraft:porkchop", "minecraft:crimson_fungus"], out: "ma:hoglin_seeds", count: 1 },
  { inputs: ["ma:hoglin_essence", "ma:hoglin_essence", "ma:hoglin_essence"], out: "minecraft:porkchop", count: 4 },
  { inputs: ["ma:hoglin_essence", "ma:hoglin_essence", "ma:nature_essence"], out: "minecraft:leather", count: 2 },
  { inputs: ["minecraft:wheat_seeds", "ma:soul_essence", "ma:soul_essence", "minecraft:gold_nugget", "minecraft:gold_nugget", "minecraft:gold_nugget", "minecraft:gold_nugget"], out: "ma:zombified_piglin_seeds", count: 1 },
  { inputs: ["ma:zombified_piglin_essence", "ma:zombified_piglin_essence", "ma:zombified_piglin_essence"], out: "minecraft:gold_nugget", count: 6 },
  { inputs: ["ma:zombified_piglin_essence", "ma:zombified_piglin_essence", "ma:nature_essence"], out: "minecraft:rotten_flesh", count: 4 },
  { inputs: ["minecraft:wheat_seeds", "ma:soul_essence", "ma:soul_essence", "minecraft:wither_skeleton_skull", "minecraft:wither_skeleton_skull", "minecraft:wither_skeleton_skull", "minecraft:wither_skeleton_skull"], out: "ma:wither_seeds", count: 1 },
  { inputs: ["ma:wither_essence", "ma:wither_essence", "ma:wither_essence", "ma:wither_essence"], out: "minecraft:nether_star", count: 1 },
  { inputs: ["minecraft:wheat_seeds", "ma:soul_essence", "ma:soul_essence", "minecraft:dragon_breath", "minecraft:dragon_breath", "minecraft:dragon_breath", "minecraft:dragon_breath"], out: "ma:ender_dragon_seeds", count: 1 },
  { inputs: ["ma:ender_dragon_essence", "ma:ender_dragon_essence", "ma:ender_dragon_essence"], out: "minecraft:dragon_breath", count: 4 },
  { inputs: ["minecraft:wheat_seeds", "ma:soul_essence", "ma:soul_essence", "minecraft:beef", "minecraft:beef", "minecraft:beef", "minecraft:beef"], out: "ma:cow_seeds", count: 1 },
  { inputs: ["ma:cow_essence", "ma:cow_essence", "ma:cow_essence"], out: "minecraft:beef", count: 4 },
  { inputs: ["ma:cow_essence", "ma:cow_essence", "ma:nature_essence"], out: "minecraft:leather", count: 2 },
  { inputs: ["minecraft:wheat_seeds", "ma:soul_essence", "ma:soul_essence", "minecraft:porkchop", "minecraft:porkchop", "minecraft:porkchop", "minecraft:porkchop"], out: "ma:pig_seeds", count: 1 },
  { inputs: ["ma:pig_essence", "ma:pig_essence", "ma:pig_essence"], out: "minecraft:porkchop", count: 4 },
  { inputs: ["minecraft:wheat_seeds", "ma:soul_essence", "ma:soul_essence", "minecraft:mutton", "minecraft:mutton", "minecraft:mutton", "minecraft:mutton"], out: "ma:sheep_seeds", count: 1 },
  { inputs: ["ma:sheep_essence", "ma:sheep_essence", "ma:sheep_essence"], out: "minecraft:mutton", count: 4 },
  { inputs: ["ma:sheep_essence", "ma:sheep_essence", "ma:nature_essence"], out: "minecraft:wool", count: 4 },
  { inputs: ["minecraft:wheat_seeds", "ma:soul_essence", "ma:soul_essence", "minecraft:feather", "minecraft:feather", "minecraft:feather", "minecraft:feather"], out: "ma:chicken_seeds", count: 1 },
  { inputs: ["ma:chicken_essence", "ma:chicken_essence", "ma:chicken_essence"], out: "minecraft:feather", count: 6 },
  { inputs: ["ma:chicken_essence", "ma:chicken_essence", "ma:nature_essence"], out: "minecraft:egg", count: 6 },
  { inputs: ["minecraft:wheat_seeds", "ma:soul_essence", "ma:soul_essence", "minecraft:rabbit", "minecraft:rabbit", "minecraft:rabbit", "minecraft:rabbit"], out: "ma:rabbit_seeds", count: 1 },
  { inputs: ["ma:rabbit_essence", "ma:rabbit_essence", "ma:rabbit_essence"], out: "minecraft:rabbit", count: 4 },
  { inputs: ["ma:rabbit_essence", "ma:rabbit_essence", "ma:nature_essence"], out: "minecraft:rabbit_hide", count: 2 },
  { inputs: ["ma:rabbit_essence", "ma:rabbit_essence", "ma:soul_essence"], out: "minecraft:rabbit_foot", count: 1 },
  { inputs: ["minecraft:wheat_seeds", "ma:soul_essence", "ma:soul_essence", "minecraft:ink_sac", "minecraft:ink_sac", "minecraft:ink_sac", "minecraft:ink_sac"], out: "ma:squid_seeds", count: 1 },
  { inputs: ["ma:squid_essence", "ma:squid_essence", "ma:squid_essence"], out: "minecraft:ink_sac", count: 6 },
  { inputs: ["minecraft:wheat_seeds", "ma:soul_essence", "ma:soul_essence", "minecraft:glow_ink_sac", "minecraft:glow_ink_sac", "minecraft:glow_ink_sac", "minecraft:glow_ink_sac"], out: "ma:glow_squid_seeds", count: 1 },
  { inputs: ["ma:glow_squid_essence", "ma:glow_squid_essence", "ma:glow_squid_essence"], out: "minecraft:glow_ink_sac", count: 6 },
  { inputs: ["minecraft:wheat_seeds", "ma:soul_essence", "ma:soul_essence", "minecraft:turtle_scute", "minecraft:turtle_scute", "minecraft:turtle_scute", "minecraft:turtle_scute"], out: "ma:turtle_seeds", count: 1 },
  { inputs: ["ma:turtle_essence", "ma:turtle_essence", "ma:turtle_essence"], out: "minecraft:turtle_scute", count: 2 },
  { inputs: ["minecraft:wheat_seeds", "ma:soul_essence", "ma:soul_essence", "minecraft:honeycomb", "minecraft:honeycomb", "minecraft:honeycomb", "minecraft:honeycomb"], out: "ma:bee_seeds", count: 1 },
  { inputs: ["ma:bee_essence", "ma:bee_essence", "ma:bee_essence"], out: "minecraft:honeycomb", count: 4 },
  { inputs: ["ma:bee_essence", "ma:bee_essence", "ma:nature_essence"], out: "minecraft:honey_bottle", count: 4 },
  { inputs: ["minecraft:wheat_seeds", "ma:soul_essence", "ma:soul_essence", "minecraft:magma_cream", "minecraft:magma_cream", "minecraft:magma_cream", "minecraft:slime_ball"], out: "ma:frog_seeds", count: 1 },
  { inputs: ["ma:frog_essence", "ma:frog_essence", "ma:frog_essence"], out: "minecraft:ochre_froglight", count: 1 },
  { inputs: ["minecraft:wheat_seeds", "ma:soul_essence", "ma:soul_essence", "minecraft:bamboo", "minecraft:bamboo", "minecraft:bamboo", "minecraft:bamboo"], out: "ma:panda_seeds", count: 1 },
  { inputs: ["ma:panda_essence", "ma:panda_essence", "ma:panda_essence"], out: "minecraft:bamboo", count: 8 },
  { inputs: ["minecraft:wheat_seeds", "ma:soul_essence", "ma:soul_essence", "minecraft:salmon", "minecraft:salmon", "minecraft:salmon", "minecraft:salmon"], out: "ma:polar_bear_seeds", count: 1 },
  { inputs: ["ma:polar_bear_essence", "ma:polar_bear_essence", "ma:polar_bear_essence"], out: "minecraft:salmon", count: 4 },
  { inputs: ["minecraft:wheat_seeds", "ma:soul_essence", "ma:soul_essence", "minecraft:iron_ingot", "minecraft:iron_ingot", "minecraft:iron_ingot", "minecraft:iron_ingot"], out: "ma:iron_golem_seeds", count: 1 },
  { inputs: ["ma:iron_golem_essence", "ma:iron_golem_essence", "ma:iron_golem_essence"], out: "minecraft:iron_ingot", count: 4 },
  { inputs: ["ma:iron_golem_essence", "ma:iron_golem_essence", "ma:nature_essence"], out: "minecraft:poppy", count: 2 },
  { inputs: ["minecraft:wheat_seeds", "ma:soul_essence", "ma:soul_essence", "minecraft:snowball", "minecraft:snowball", "minecraft:snowball", "minecraft:snowball"], out: "ma:snow_golem_seeds", count: 1 },
  { inputs: ["ma:snow_golem_essence", "ma:snow_golem_essence", "ma:snow_golem_essence"], out: "minecraft:snowball", count: 8 },
  { inputs: ["ma:snow_golem_essence", "ma:snow_golem_essence", "ma:nature_essence"], out: "minecraft:snow", count: 2 },
  { inputs: ["minecraft:wheat_seeds", "ma:soul_essence", "ma:soul_essence", "minecraft:torchflower_seeds", "minecraft:torchflower_seeds", "minecraft:torchflower_seeds", "minecraft:torchflower_seeds"], out: "ma:sniffer_seeds", count: 1 },
  { inputs: ["ma:sniffer_essence", "ma:sniffer_essence", "ma:sniffer_essence"], out: "minecraft:torchflower_seeds", count: 2 },
  { inputs: ["ma:sniffer_essence", "ma:sniffer_essence", "ma:nature_essence"], out: "minecraft:pitcher_pod", count: 1 },
  { inputs: ["minecraft:wheat_seeds", "ma:soul_essence", "ma:soul_essence", "minecraft:armadillo_scute", "minecraft:armadillo_scute", "minecraft:armadillo_scute", "minecraft:armadillo_scute"], out: "ma:armadillo_seeds", count: 1 },
  { inputs: ["ma:armadillo_essence", "ma:armadillo_essence", "ma:armadillo_essence"], out: "minecraft:armadillo_scute", count: 4 },
  { inputs: ["minecraft:wheat_seeds", "ma:soul_essence", "ma:soul_essence", "minecraft:string", "minecraft:string", "minecraft:string", "minecraft:warped_fungus"], out: "ma:strider_seeds", count: 1 },
  { inputs: ["ma:strider_essence", "ma:strider_essence", "ma:strider_essence"], out: "minecraft:string", count: 4 },
  { inputs: ["minecraft:wheat_seeds", "ma:soul_essence", "ma:soul_essence", "minecraft:red_mushroom", "minecraft:red_mushroom", "minecraft:red_mushroom", "minecraft:red_mushroom"], out: "ma:mooshroom_seeds", count: 1 },
  { inputs: ["ma:mooshroom_essence", "ma:mooshroom_essence", "ma:mooshroom_essence"], out: "minecraft:red_mushroom", count: 4 },
  { inputs: ["ma:mooshroom_essence", "ma:mooshroom_essence", "ma:nature_essence"], out: "minecraft:beef", count: 2 },
  { inputs: ["minecraft:wheat_seeds", "ma:soul_essence", "ma:soul_essence", "minecraft:emerald", "minecraft:emerald", "minecraft:emerald", "minecraft:emerald"], out: "ma:vindicator_seeds", count: 1 },
  { inputs: ["ma:vindicator_essence", "ma:vindicator_essence", "ma:vindicator_essence"], out: "minecraft:emerald", count: 2 },
  { inputs: ["minecraft:wheat_seeds", "ma:soul_essence", "ma:soul_essence", "minecraft:totem_of_undying", "minecraft:totem_of_undying", "minecraft:totem_of_undying", "minecraft:totem_of_undying"], out: "ma:evoker_seeds", count: 1 },
  { inputs: ["ma:evoker_essence", "ma:evoker_essence", "ma:soul_essence"], out: "minecraft:totem_of_undying", count: 1 },
  { inputs: ["minecraft:wheat_seeds", "ma:soul_essence", "ma:soul_essence", "minecraft:arrow", "minecraft:arrow", "minecraft:arrow", "minecraft:arrow"], out: "ma:pillager_seeds", count: 1 },
  { inputs: ["ma:pillager_essence", "ma:pillager_essence", "ma:pillager_essence"], out: "minecraft:arrow", count: 6 },
  { inputs: ["ma:pillager_essence", "ma:pillager_essence", "ma:iron_essence"], out: "minecraft:crossbow", count: 1 },
  { inputs: ["minecraft:flower_pot", "minecraft:dirt", "minecraft:bone_meal"], out: "ma:bonsai_pot", count: 1 },
  { inputs: ["ma:bonsai_pot", "minecraft:hopper"], out: "ma:bonsai_hopper", count: 1 },
  // Core Vanilla
  { inputs: ["minecraft:oak_log"], out: "minecraft:oak_planks", count: 4 },
  { inputs: ["minecraft:spruce_log"], out: "minecraft:spruce_planks", count: 4 },
  { inputs: ["minecraft:birch_log"], out: "minecraft:birch_planks", count: 4 },
  { inputs: ["minecraft:iron_block"], out: "minecraft:iron_ingot", count: 9 },
  { inputs: ["minecraft:gold_block"], out: "minecraft:gold_ingot", count: 9 },
  { inputs: ["minecraft:diamond_block"], out: "minecraft:diamond", count: 9 },
  { inputs: ["minecraft:redstone_block"], out: "minecraft:redstone", count: 9 },
  { inputs: ["minecraft:coal_block"], out: "minecraft:coal", count: 9 },
];

// Pack recipe JSONs are the source of truth — they lead each merge so a stale
// hand-written entry can't shadow the real recipe. Deduped on the full recipe
// signature (different recipes sharing an output are kept).
const _dedupe = (recipes, sig) => {
  const seen = new Set();
  return recipes.filter((r) => {
    const k = sig(r);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
};
const ALL_SHAPED = _dedupe(
  [...PACK_SHAPED, ...SHAPED_RECIPES, ...VANILLA_SHAPED],
  (r) => `${r.out}|${r.count}|${r.pattern.join(",")}|${JSON.stringify(r.key)}`
);
const ALL_SHAPELESS = _dedupe(
  [...PACK_SHAPELESS, ...SHAPELESS_RECIPES, ...VANILLA_SHAPELESS],
  (r) => `${r.out}|${r.count}|${[...r.inputs].sort().join(",")}`
);

/**
 * Trim empty border rows/columns from a 3x3 array of typeIds.
 */
/** Trim a 3x3 matrix to its bounding box (shaped recipes translate). */
function normalizeGrid(grid9) {
  let minR = 3, maxR = -1, minC = 3, maxC = -1;
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      if (grid9[r * 3 + c]) {
        if (r < minR) minR = r;
        if (r > maxR) maxR = r;
        if (c < minC) minC = c;
        if (c > maxC) maxC = c;
      }
    }
  }
  if (maxR < minR) return [];
  const rows = [];
  for (let r = minR; r <= maxR; r++) {
    const row = [];
    for (let c = minC; c <= maxC; c++) {
      row.push(grid9[r * 3 + c] || null);
    }
    rows.push(row);
  }
  return rows;
}

/** Grid matches a shaped pattern (translated, exact slots). */
function matchesShaped(normRows, recipe) {
  const h = recipe.pattern.length;
  const w = Math.max(...recipe.pattern.map((row) => row.length));
  if (normRows.length !== h || normRows[0].length !== w) return false;
  for (let r = 0; r < h; r++) {
    for (let c = 0; c < w; c++) {
      const ch = recipe.pattern[r][c] || " ";
      const expected = ch === " " ? null : recipe.key[ch] || null;
      const actual = normRows[r][c];
      if (Array.isArray(expected)) {
        if (actual === null || !expected.includes(actual)) return false;
      } else if (actual !== expected) return false;
    }
  }
  return true;
}

/** Grid matches a shapeless multiset (any arrangement). */
function matchesShapeless(presentIds, requiredIds) {
  if (presentIds.length !== requiredIds.length) return false;
  // Backtracking assignment: each required entry is an item id or an array
  // of acceptable ids (item tag). Matrix has at most 9 slots.
  const used = new Array(presentIds.length).fill(false);
  const order = requiredIds
    .map((req, i) => [Array.isArray(req) ? req.length : 1, i])
    .sort((a, b) => a[0] - b[0])
    .map(([, i]) => i);
  /** Recursive matcher: assign required ingredient `order[k]` to an unused
      matrix position, backtracking on conflict. Returns true if all reqs fit. */
  function place(k) {
    if (k === order.length) return true;
    const req = requiredIds[order[k]];
    for (let p = 0; p < presentIds.length; p++) {
      if (used[p]) continue;
      const ok = Array.isArray(req) ? req.includes(presentIds[p]) : presentIds[p] === req;
      if (!ok) continue;
      used[p] = true;
      if (place(k + 1)) return true;
      used[p] = false;
    }
    return false;
  }
  return place(0);
}

/**
 * Match a 9-slot crafting matrix (`Array<string|null>`) against built-in and custom encoded recipes.
 * @param {Array<string|null>} grid9
 * @param {Array<{ outputTypeId: string, outputCount: number, inputs: Array<{ typeId: string, count: number }> }>} [customRecipes]
 * @returns {{ outputTypeId: string, outputCount: number } | null}
 */
/** Matrix -> matched recipe: vanilla, pack-registered, and custom
      * (encoded patterns) sources; handles substitution pools. */
export function matchCraftingGrid(grid9, customRecipes = []) {
  const norm = normalizeGrid(grid9);
  if (norm.length === 0) return null;

  for (const r of ALL_SHAPED) {
    if (matchesShaped(norm, r)) {
      return { outputTypeId: r.out, outputCount: r.count };
    }
  }

  const present = grid9.filter(Boolean);
  for (const r of ALL_SHAPELESS) {
    if (matchesShapeless(present, r.inputs)) {
      return { outputTypeId: r.out, outputCount: r.count };
    }
  }

  // Also match any custom encoded recipes (from vanilla or other add-ons!)
  for (const r of customRecipes) {
    const expanded = [];
    for (const ing of r.inputs || []) {
      for (let i = 0; i < (ing.count || 1); i++) {
        expanded.push(ing.typeId);
      }
    }
    if (expanded.length <= 9 && matchesShapeless(present, expanded)) {
      return { outputTypeId: r.outputTypeId, outputCount: r.outputCount || 1 };
    }
  }

  return null;
}

/**
 * Look up a recipe by its output item id (for the Crafter's patterns).
 * Searches RS recipes first, then vanilla, then custom encoded recipes.
 * @returns {{ outputTypeId: string, outputCount: number, inputs: Array<string|string[]> } | null}
 *   Each input is an item id, or an array of acceptable ids (item tag).
 */
/** typeId -> recipe producing it (autocraft planning, pattern encoding). */
export function findRecipeByOutput(outputTypeId, customRecipes = []) {
  for (const r of ALL_SHAPED) {
    if (r.out !== outputTypeId) continue;
    const inputs = [];
    for (const row of r.pattern) {
      for (const ch of row) {
        if (ch === " ") continue;
        const item = r.key[ch];
        if (item !== undefined && item !== null) inputs.push(item);
      }
    }
    if (inputs.length > 0 && inputs.length <= 9) {
      return { outputTypeId: r.out, outputCount: r.count, inputs };
    }
  }
  for (const r of VANILLA_SHAPED) {
    if (r.out !== outputTypeId) continue;
    const inputs = [];
    for (const row of r.pattern) {
      for (const ch of row) {
        if (ch === " ") continue;
        const item = r.key[ch];
        if (item !== undefined && item !== null) inputs.push(item);
      }
    }
    if (inputs.length > 0 && inputs.length <= 9) {
      return { outputTypeId: r.out, outputCount: r.count, inputs };
    }
  }
  for (const r of ALL_SHAPELESS) {
    if (r.out === outputTypeId) {
      return { outputTypeId: r.out, outputCount: r.count, inputs: r.inputs.slice() };
    }
  }
  for (const r of customRecipes) {
    if (r.outputTypeId !== outputTypeId) continue;
    const inputs = [];
    for (const ing of r.inputs || []) {
      for (let i = 0; i < (ing.count || 1); i++) {
        inputs.push(ing.typeId);
      }
    }
    if (inputs.length > 0 && inputs.length <= 9) {
      return { outputTypeId: r.outputTypeId, outputCount: r.outputCount || 1, inputs };
    }
  }
  return null;
}

/**
 * Resolve a recipe input spec (item id, or array of acceptable ids / item tag)
 * to one concrete item id, preferring ids actually available in `avail`.
 */
/** Does an ingredient spec accept this item (substitutions included)? */
function resolveInput(input, avail) {
  if (Array.isArray(input)) {
    for (const id of input) {
      if ((avail.get(id) || 0) > 0) return id;
    }
    return input[0] || null;
  }
  return input;
}

/**
 * List every recipe whose inputs are fully satisfiable from `avail`
 * (Map typeId -> available count). Each result includes `grid`, a resolved
 * `Array(9)` of typeId|null suitable for placing directly into a 3x3 matrix.
 * @returns {Array<{ outputTypeId: string, outputCount: number, grid: Array<string|null> }>}
 */
/** Recipes whose inputs are fully satisfiable from a sig->count
      * stock map — feeds the 'craftable now' recipe book. */
export function listCraftableRecipes(avail, customRecipes = []) {
  const fits = (ids) => {
    const want = new Map();
    for (const id of ids) want.set(id, (want.get(id) || 0) + 1);
    for (const [id, n] of want) {
      if ((avail.get(id) || 0) < n) return false;
    }
    return true;
  };

  const out = [];
  for (const r of ALL_SHAPED) {
    const grid = Array(9).fill(null);
    const ids = [];
    for (let row = 0; row < r.pattern.length && row < 3; row++) {
      const line = r.pattern[row];
      for (let col = 0; col < 3; col++) {
        const ch = line[col] || " ";
        if (ch === " ") continue;
        const spec = r.key[ch];
        if (spec === undefined || spec === null) continue;
        const id = resolveInput(spec, avail);
        if (id) {
          grid[row * 3 + col] = id;
          ids.push(id);
        }
      }
    }
    if (ids.length === 0 || ids.length > 9 || !fits(ids)) continue;
    out.push({ outputTypeId: r.out, outputCount: r.count, grid });
  }

  const shapeless = ALL_SHAPELESS.map((r) => ({
    out: r.out,
    count: r.count,
    inputs: r.inputs,
  }));
  for (const r of customRecipes) {
    const inputs = [];
    for (const ing of r.inputs || []) {
      for (let i = 0; i < (ing.count || 1); i++) inputs.push(ing.typeId);
    }
    shapeless.push({ out: r.outputTypeId, count: r.outputCount || 1, inputs });
  }
  for (const r of shapeless) {
    if (!r.inputs || r.inputs.length === 0 || r.inputs.length > 9) continue;
    const grid = Array(9).fill(null);
    const ids = [];
    for (let i = 0; i < r.inputs.length; i++) {
      const id = resolveInput(r.inputs[i], avail);
      if (id) {
        grid[i] = id;
        ids.push(id);
      }
    }
    if (ids.length === 0 || !fits(ids)) continue;
    out.push({ outputTypeId: r.out, outputCount: r.count, grid });
  }

  out.sort((a, b) => a.outputTypeId.localeCompare(b.outputTypeId));
  return out;
}

/**
 * Enumerate every known recipe (RS built-ins + generated vanilla table) with
 * per-craft ingredient counts. Tag inputs resolve to their first acceptable id.
 * Used by the Pattern Terminal's encode picker.
 * @returns {Array<{ outputTypeId: string, outputCount: number, inputs: Array<{typeId:string,count:number}> }>}
 */
/** Every known recipe (recipe book 'all' view + tests). */
export function listAllRecipes() {
  const seen = new Set();
  const out = [];
  const push = (typeId, count, inputs) => {
    const key = `${typeId}|${count}|${inputs.map((i) => `${i.typeId}x${i.count}`).join(",")}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ outputTypeId: typeId, outputCount: count, inputs });
  };

  for (const r of ALL_SHAPED) {
    const counts = new Map();
    for (const row of r.pattern) {
      for (const ch of row) {
        if (ch === " ") continue;
        const spec = r.key[ch];
        if (spec === undefined || spec === null) continue;
        const id = Array.isArray(spec) ? spec[0] : spec;
        if (!id) continue;
        counts.set(id, (counts.get(id) || 0) + 1);
      }
    }
    const inputs = [...counts.entries()].map(([typeId, count]) => ({ typeId, count }));
    if (inputs.length && inputs.length <= 9) push(r.out, r.count, inputs);
  }

  for (const r of ALL_SHAPELESS) {
    const counts = new Map();
    for (const spec of r.inputs || []) {
      const id = Array.isArray(spec) ? spec[0] : spec;
      if (!id) continue;
      counts.set(id, (counts.get(id) || 0) + 1);
    }
    const inputs = [...counts.entries()].map(([typeId, count]) => ({ typeId, count }));
    if (inputs.length && inputs.length <= 9) push(r.out, r.count, inputs);
  }

  out.sort((a, b) => a.outputTypeId.localeCompare(b.outputTypeId));
  return out;
}
