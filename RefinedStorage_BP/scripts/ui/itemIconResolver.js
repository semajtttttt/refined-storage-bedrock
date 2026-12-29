/**
 * Resolves Minecraft vanilla, Refined Storage, and cross-addon item/block IDs
 * to valid Bedrock Resource Pack texture paths for the Java-style RS Grid UI.
 */

export const RS_CRAFTING_PREFIX = "§r§s§c§r";
export const RS_GRID_PREFIX = "§r§s§g§r";
export const RS_DRIVE_PREFIX = "§r§s§d§r";

const CUSTOM_ICONS_KEY = "rs:custom_item_icons";

const RS_BLOCK_TEXTURES = Object.freeze({
  "rs:machine_casing": "textures/blocks/rs_machine_casing",
  "rs:controller": "textures/blocks/rs_controller_front",
  "rs:cable": "textures/blocks/rs_cable",
  "rs:disk_drive": "textures/blocks/rs_disk_drive_front",
  "rs:grid": "textures/blocks/rs_grid_front",
  "rs:crafting_grid": "textures/blocks/rs_crafting_grid_front",
  "rs:fluid_grid": "textures/blocks/rs_fluid_grid_front",
  "rs:importer": "textures/blocks/rs_importer_front",
  "rs:exporter": "textures/blocks/rs_exporter_front",
  "rs:external_storage": "textures/blocks/rs_external_storage_front",
  "rs:fluid_importer": "textures/blocks/rs_fluid_importer_front",
  "rs:fluid_exporter": "textures/blocks/rs_fluid_exporter_front",
  "rs:interface": "textures/blocks/rs_interface_front",
  "rs:silicon_ore": "textures/blocks/rs_silicon_ore",
  "rs:deepslate_silicon_ore": "textures/blocks/rs_deepslate_silicon_ore",
});

/** Exact Bedrock vanilla texture aliases where item/block names differ from texture filenames. */
const VANILLA_ALIASES = Object.freeze({
  "minecraft:redstone": "textures/items/redstone_dust",
  "minecraft:lapis_lazuli": "textures/items/dye_powder_blue",
  "minecraft:bone_meal": "textures/items/dye_powder_white",
  "minecraft:ink_sac": "textures/items/dye_powder_black",
  "minecraft:slime_ball": "textures/items/slimeball",
  "minecraft:ender_pearl": "textures/items/ender_pearl",
  "minecraft:blaze_rod": "textures/items/blaze_rod",
  "minecraft:gunpowder": "textures/items/gunpowder",
  "minecraft:sugar_cane": "textures/items/reeds",
  "minecraft:wheat_seeds": "textures/items/seeds_wheat",
  "minecraft:water_bucket": "textures/items/bucket_water",
  "minecraft:lava_bucket": "textures/items/bucket_lava",
  "minecraft:milk_bucket": "textures/items/bucket_milk",
  "minecraft:bucket": "textures/items/bucket_empty",
  "minecraft:powder_snow_bucket": "textures/items/bucket_powder_snow",
  "minecraft:diamond_sword": "textures/items/diamond_sword",
  "minecraft:diamond_pickaxe": "textures/items/diamond_pickaxe",
  "minecraft:diamond_axe": "textures/items/diamond_axe",
  "minecraft:diamond_shovel": "textures/items/diamond_shovel",
  "minecraft:netherite_pickaxe": "textures/items/netherite_pickaxe",
  "minecraft:netherite_sword": "textures/items/netherite_sword",
  "minecraft:iron_pickaxe": "textures/items/iron_pickaxe",
  "minecraft:iron_sword": "textures/items/iron_sword",
  "minecraft:oak_planks": "textures/blocks/planks_oak",
  "minecraft:spruce_planks": "textures/blocks/planks_spruce",
  "minecraft:birch_planks": "textures/blocks/planks_birch",
  "minecraft:jungle_planks": "textures/blocks/planks_jungle",
  "minecraft:acacia_planks": "textures/blocks/planks_acacia",
  "minecraft:dark_oak_planks": "textures/blocks/planks_big_oak",
  "minecraft:oak_log": "textures/blocks/log_oak",
  "minecraft:spruce_log": "textures/blocks/log_spruce",
  "minecraft:birch_log": "textures/blocks/log_birch",
  "minecraft:dark_oak_log": "textures/blocks/log_big_oak",
  "minecraft:chest": "textures/blocks/chest_front",
  "minecraft:crafting_table": "textures/blocks/crafting_table_front",
  "minecraft:furnace": "textures/blocks/furnace_front_off",
  "minecraft:blast_furnace": "textures/blocks/blast_furnace_front_off",
  "minecraft:barrel": "textures/blocks/barrel_side",
  "minecraft:hopper": "textures/items/hopper",
  "minecraft:stone": "textures/blocks/stone",
  "minecraft:cobblestone": "textures/blocks/cobblestone",
  "minecraft:dirt": "textures/blocks/dirt",
  "minecraft:grass_block": "textures/blocks/grass_side_carried",
  "minecraft:sand": "textures/blocks/sand",
  "minecraft:gravel": "textures/blocks/gravel",
  "minecraft:glass": "textures/blocks/glass",
  "minecraft:obsidian": "textures/blocks/obsidian",
  "minecraft:deepslate": "textures/blocks/deepslate/deepslate",
  "minecraft:cobbled_deepslate": "textures/blocks/deepslate/cobbled_deepslate",
  "minecraft:netherrack": "textures/blocks/netherrack",
  "minecraft:quartz_block": "textures/blocks/quartz_block_side",
  "minecraft:glowstone": "textures/blocks/glowstone",
  "minecraft:iron_block": "textures/blocks/iron_block",
  "minecraft:gold_block": "textures/blocks/gold_block",
  "minecraft:diamond_block": "textures/blocks/diamond_block",
  "minecraft:emerald_block": "textures/blocks/emerald_block",
  "minecraft:copper_block": "textures/blocks/copper_block",
  "minecraft:redstone_block": "textures/blocks/redstone_block",
  "minecraft:coal_block": "textures/blocks/coal_block",
  "minecraft:torch": "textures/blocks/torch_on",
  "minecraft:tnt": "textures/blocks/tnt_side",
  "minecraft:bookshelf": "textures/blocks/bookshelf",
  "minecraft:wool": "textures/blocks/wool_colored_white",
  "minecraft:white_wool": "textures/blocks/wool_colored_white",
});

/** Common vanilla items whose texture path is directly `textures/items/<raw>`. */
const DIRECT_VANILLA_ITEMS = new Set([
  "iron_ingot", "gold_ingot", "copper_ingot", "netherite_ingot", "netherite_scrap",
  "diamond", "emerald", "coal", "charcoal", "quartz", "amethyst_shard", "prismarine_shard",
  "prismarine_crystals", "glowstone_dust", "iron_nugget", "gold_nugget", "raw_iron",
  "raw_gold", "raw_copper", "stick", "string", "feather", "flint", "bone", "arrow",
  "leather", "paper", "book", "brick", "netherbrick", "clay_ball", "snowball", "egg",
  "apple", "bread", "wheat", "carrot", "potato", "baked_potato", "beef", "cooked_beef",
  "porkchop", "cooked_porkchop", "chicken", "cooked_chicken", "rotten_flesh", "spider_eye",
  "sugar", "cookie", "melon_slice", "pumpkin_pie", "golden_apple", "golden_carrot",
  "ender_eye", "ghast_tear", "magma_cream", "nether_star", "experience_bottle",
  "glass_bottle", "shears", "flint_and_steel", "compass", "clock", "spyglass", "name_tag",
  "saddle", "lead", "minecart", "boat", "bow", "crossbow", "trident", "shield",
  "fishing_rod", "totem_of_undying", "elytra", "firework_rocket", "shulker_shell",
  "phantom_membrane", "nautilus_shell", "heart_of_the_sea", "honeycomb", "honey_bottle",
  "echo_shard", "disc_fragment_5", "breeze_rod", "heavy_core",
]);

export class ItemIconResolver {
  /**
   * @param {import("../storage/persistence.js").ChunkedStore} [store]
   */
  constructor(store = null) {
    this.store = store;
    this.customIcons = store ? store.get(CUSTOM_ICONS_KEY, {}) : {};
  }

  /** Register a display icon for a typeId (custom renders). */
  registerIcon(typeId, texturePath) {
    if (!typeId || !texturePath) return;
    this.customIcons[typeId] = texturePath;
    if (this.store) {
      this.store.set(CUSTOM_ICONS_KEY, this.customIcons);
    }
  }

  /** typeId -> ItemStack to show in a UI slot (vanilla item,
        * custom item, or a generic stand-in). */
  resolve(typeId) {
    if (!typeId) return "textures/ui/rs_btn_empty";

    // 1. Explicitly registered custom icon (e.g. from another add-on)
    if (this.customIcons[typeId]) {
      return this.customIcons[typeId];
    }

    // 2. Refined Storage blocks & items
    if (RS_BLOCK_TEXTURES[typeId]) {
      return RS_BLOCK_TEXTURES[typeId];
    }
    if (typeId.startsWith("rs:")) {
      return `textures/items/rs_${typeId.slice(3)}`;
    }

    // 3. Vanilla aliases & known direct textures
    if (VANILLA_ALIASES[typeId]) {
      return VANILLA_ALIASES[typeId];
    }
    if (typeId.startsWith("minecraft:")) {
      const raw = typeId.slice("minecraft:".length);
      if (DIRECT_VANILLA_ITEMS.has(raw)) {
        return `textures/items/${raw}`;
      }
      if (raw.endsWith("_ore") || raw.endsWith("_block") || raw.endsWith("_bricks") || raw.endsWith("_wool")) {
        return `textures/blocks/${raw}`;
      }
      // Best-effort vanilla item path
      return `textures/items/${raw}`;
    }

    // 4. Custom add-on items: crisp purple/cyan cube emblem (never missing-texture checkerboard)
    return "textures/ui/rs_modded_item";
  }

  /** fluidId -> representative icon (its bucket). */
  resolveFluid(fluidId) {
    if (fluidId === "minecraft:water") return "textures/items/bucket_water";
    if (fluidId === "minecraft:lava") return "textures/items/bucket_lava";
    if (fluidId === "minecraft:milk") return "textures/items/bucket_milk";
    if (fluidId === "minecraft:powder_snow") return "textures/items/bucket_powder_snow";
    return "textures/ui/rs_btn_fluid";
  }
}

/**
 * Compact Java Refined Storage stack count formatter (e.g. 1600 -> "1.6K", 941 -> "941").
 */
/** Java-style slot count text (64, 32k, 1.2M). */
export function formatSlotCount(n) {
  if (n <= 0) return "";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, "")}K`;
  return String(n);
}
