/**
 * Shared constants, block/item definitions, and utility helpers for Refined Storage Bedrock.
 */

export const RS_BLOCKS = Object.freeze({
  MACHINE_CASING: "rs:machine_casing",
  CONTROLLER: "rs:controller",
  CABLE: "rs:cable",
  DISK_DRIVE: "rs:disk_drive",
  GRID: "rs:grid",
  CRAFTING_GRID: "rs:crafting_grid",
  FLUID_GRID: "rs:fluid_grid",
  IMPORTER: "rs:importer",
  EXPORTER: "rs:exporter",
  EXTERNAL_STORAGE: "rs:external_storage",
  FLUID_IMPORTER: "rs:fluid_importer",
  FLUID_EXPORTER: "rs:fluid_exporter",
  INTERFACE: "rs:interface",
  CRAFTER: "rs:crafter",
  BLOCK_PLACER: "rs:block_placer",
  FLUID_PLACER: "rs:fluid_placer",
  FLUID_ABSORBER: "rs:fluid_absorber",
  BLOCK_BREAKER: "rs:block_breaker",
  PATTERN_TERMINAL: "rs:pattern_terminal",
  DETECTOR: "rs:detector",
  RELAY: "rs:relay",
  WIRELESS_TRANSMITTER: "rs:wireless_transmitter",
  STORAGE_MONITOR: "rs:storage_monitor",
  DISK_INTERFACE: "rs:disk_interface",
  AUTOCRAFTING_MONITOR: "rs:autocrafting_monitor",
  AUTOCRAFTER_MANAGER: "rs:autocrafter_manager",
  SECURITY_MANAGER: "rs:security_manager",
  NETWORK_TRANSMITTER: "rs:network_transmitter",
  NETWORK_RECEIVER: "rs:network_receiver",
  CREATIVE_CONTROLLER: "rs:creative_controller",
  // Network workstations: process items pulled from the network.
  FURNACE: "rs:furnace",
  SMITHING_TABLE: "rs:smithing_table",
  ANVIL: "rs:anvil",
  ENCHANTING_TABLE: "rs:enchanting_table",
  // Power: free-energy generators in three tiers.
  SOLAR_PANEL: "rs:solar_panel",
  SOLAR_PANEL_2: "rs:solar_panel_2",
  SOLAR_PANEL_3: "rs:solar_panel_3",
  LUNAR_PANEL: "rs:lunar_panel",
  LUNAR_PANEL_2: "rs:lunar_panel_2",
  LUNAR_PANEL_3: "rs:lunar_panel_3",
  WINDMILL: "rs:windmill",
  WINDMILL_2: "rs:windmill_2",
  WINDMILL_3: "rs:windmill_3",
  // Mob-farm & logistics suite.
  ABSORBER: "rs:absorber",
  XP_DRAIN: "rs:xp_drain",
  XP_SHOWER: "rs:xp_shower",
  FAN: "rs:fan",
  CONVEYOR: "rs:conveyor",
  STOCK_BOARD: "rs:stock_board",
  ELEVATOR: "rs:elevator",
  MOB_GRINDER: "rs:mob_grinder",
  QUARRY: "rs:quarry",
  VENDING_MACHINE: "rs:vending_machine",
  RECYCLER: "rs:recycler",
  FARMER: "rs:farmer",
  TREE_PLANTER: "rs:tree_planter",
  RANCHER: "rs:rancher",
  // Storage blocks: placeable disks (item + fluid)
  STORAGE_BLOCK_1K: "rs:1k_storage_block",
  STORAGE_BLOCK_4K: "rs:4k_storage_block",
  STORAGE_BLOCK_16K: "rs:16k_storage_block",
  STORAGE_BLOCK_64K: "rs:64k_storage_block",
  STORAGE_BLOCK_CREATIVE: "rs:creative_storage_block",
  FLUID_STORAGE_BLOCK_64K: "rs:64k_fluid_storage_block",
  FLUID_STORAGE_BLOCK_256K: "rs:256k_fluid_storage_block",
  FLUID_STORAGE_BLOCK_1024K: "rs:1024k_fluid_storage_block",
  FLUID_STORAGE_BLOCK_4096K: "rs:4096k_fluid_storage_block",
  FLUID_STORAGE_BLOCK_CREATIVE: "rs:creative_fluid_storage_block",
});

/** Storage block (placeable disk) specs: kind + capacity like disk items. */
export const STORAGE_BLOCK_SPECS = Object.freeze({
  "rs:1k_storage_block": { kind: "item", capacity: 1000, creative: false },
  "rs:4k_storage_block": { kind: "item", capacity: 4000, creative: false },
  "rs:16k_storage_block": { kind: "item", capacity: 16000, creative: false },
  "rs:64k_storage_block": { kind: "item", capacity: 64000, creative: false },
  "rs:creative_storage_block": { kind: "item", capacity: Number.MAX_SAFE_INTEGER, creative: true },
  "rs:64k_fluid_storage_block": { kind: "fluid", capacity: 64000, creative: false },
  "rs:256k_fluid_storage_block": { kind: "fluid", capacity: 256000, creative: false },
  "rs:1024k_fluid_storage_block": { kind: "fluid", capacity: 1024000, creative: false },
  "rs:4096k_fluid_storage_block": { kind: "fluid", capacity: 4096000, creative: false },
  "rs:creative_fluid_storage_block": { kind: "fluid", capacity: Number.MAX_SAFE_INTEGER, creative: true },
});

/** Storage block → equivalent disk item typeId (for DiskManager spec lookups). */
export const STORAGE_BLOCK_DISK_PROXY = Object.freeze({
  "rs:1k_storage_block": "rs:1k_storage_disk",
  "rs:4k_storage_block": "rs:4k_storage_disk",
  "rs:16k_storage_block": "rs:16k_storage_disk",
  "rs:64k_storage_block": "rs:64k_storage_disk",
  "rs:creative_storage_block": "rs:creative_storage_disk",
  "rs:64k_fluid_storage_block": "rs:64k_fluid_storage_disk",
  "rs:256k_fluid_storage_block": "rs:256k_fluid_storage_disk",
  "rs:1024k_fluid_storage_block": "rs:1024k_fluid_storage_disk",
  "rs:4096k_fluid_storage_block": "rs:4096k_fluid_storage_disk",
  "rs:creative_fluid_storage_block": "rs:creative_fluid_storage_disk",
});

/** Upgrade item ids and their per-device install limits. */
export const UPGRADE_ITEMS = Object.freeze({
  "rs:upgrade": { name: "Upgrade", max: 99 }, // crafting component, inert when installed
  "rs:speed_upgrade": { name: "Speed Upgrade", max: 4 },
  "rs:stack_upgrade": { name: "Stack Upgrade", max: 1 },
  "rs:range_upgrade": { name: "Range Upgrade", max: 4 },
  "rs:creative_range_upgrade": { name: "Creative Range Upgrade", max: 1 },
  "rs:autocrafting_upgrade": { name: "Autocrafting Upgrade", max: 1 },
  "rs:regulator_upgrade": { name: "Regulator Upgrade", max: 4 },
  "rs:fortune_upgrade": { name: "Fortune Upgrade", max: 3 },
  "rs:silk_touch_upgrade": { name: "Silk Touch Upgrade", max: 1 },
  "rs:beheading_upgrade": { name: "Beheading Upgrade", max: 3 },
  "rs:burning_upgrade": { name: "Burning Upgrade", max: 3 },
  "rs:player_kill_upgrade": { name: "Player Kill Upgrade", max: 1 },
});

/** Which upgrades each device type accepts. */
export const DEVICE_UPGRADE_SLOTS = Object.freeze({
  "rs:importer": ["rs:speed_upgrade", "rs:stack_upgrade", "rs:regulator_upgrade", "rs:autocrafting_upgrade"],
  "rs:exporter": ["rs:speed_upgrade", "rs:stack_upgrade", "rs:regulator_upgrade", "rs:autocrafting_upgrade"],
  "rs:block_placer": ["rs:speed_upgrade", "rs:stack_upgrade"],
  "rs:block_breaker": ["rs:speed_upgrade", "rs:fortune_upgrade", "rs:silk_touch_upgrade"],
  "rs:disk_interface": ["rs:speed_upgrade", "rs:stack_upgrade"],
  "rs:crafter": ["rs:speed_upgrade"],
  "rs:external_storage": ["rs:speed_upgrade", "rs:stack_upgrade"],
  "rs:fluid_importer": ["rs:speed_upgrade", "rs:stack_upgrade"],
  "rs:fluid_exporter": ["rs:speed_upgrade", "rs:stack_upgrade"],
  "rs:wireless_transmitter": ["rs:range_upgrade", "rs:creative_range_upgrade"],
  "rs:furnace": ["rs:speed_upgrade", "rs:stack_upgrade", "rs:fortune_upgrade"],
  "rs:smithing_table": ["rs:speed_upgrade"],
  "rs:anvil": ["rs:speed_upgrade"],
  "rs:enchanting_table": ["rs:speed_upgrade", "rs:fortune_upgrade"],
  "rs:mob_grinder": ["rs:speed_upgrade", "rs:range_upgrade", "rs:beheading_upgrade", "rs:burning_upgrade", "rs:player_kill_upgrade"],
  "rs:fan": ["rs:speed_upgrade", "rs:range_upgrade"],
  "rs:conveyor": ["rs:speed_upgrade"],
  "rs:absorber": ["rs:speed_upgrade", "rs:range_upgrade"],
  "rs:xp_shower": ["rs:speed_upgrade", "rs:range_upgrade"],
  "rs:quarry": ["rs:speed_upgrade", "rs:range_upgrade", "rs:fortune_upgrade", "rs:silk_touch_upgrade"],
  "rs:recycler": ["rs:speed_upgrade"],
  "rs:farmer": ["rs:speed_upgrade", "rs:range_upgrade", "rs:fortune_upgrade"],
  "rs:tree_planter": ["rs:speed_upgrade", "rs:range_upgrade"],
  "rs:rancher": ["rs:speed_upgrade", "rs:range_upgrade"],
});

/** Wireless transmitter range model (matches RS2: base 16, +8 per range upgrade). */
export const WIRELESS_BASE_RANGE = 16;
export const WIRELESS_RANGE_PER_UPGRADE = 8;

/** Blocks that conduct Refined Storage network connectivity. */
export const NETWORK_NODE_IDS = new Set([
  RS_BLOCKS.CONTROLLER,
  RS_BLOCKS.CABLE,
  RS_BLOCKS.DISK_DRIVE,
  RS_BLOCKS.GRID,
  RS_BLOCKS.CRAFTING_GRID,
  RS_BLOCKS.FLUID_GRID,
  RS_BLOCKS.IMPORTER,
  RS_BLOCKS.EXPORTER,
  RS_BLOCKS.EXTERNAL_STORAGE,
  RS_BLOCKS.FLUID_IMPORTER,
  RS_BLOCKS.FLUID_EXPORTER,
  RS_BLOCKS.INTERFACE,
  RS_BLOCKS.CRAFTER,
  RS_BLOCKS.BLOCK_PLACER,
  RS_BLOCKS.FLUID_PLACER,
  RS_BLOCKS.FLUID_ABSORBER,
  RS_BLOCKS.BLOCK_BREAKER,
  RS_BLOCKS.PATTERN_TERMINAL,
  RS_BLOCKS.DETECTOR,
  RS_BLOCKS.RELAY,
  RS_BLOCKS.WIRELESS_TRANSMITTER,
  RS_BLOCKS.STORAGE_MONITOR,
  RS_BLOCKS.DISK_INTERFACE,
  RS_BLOCKS.AUTOCRAFTING_MONITOR,
  RS_BLOCKS.AUTOCRAFTER_MANAGER,
  RS_BLOCKS.SECURITY_MANAGER,
  RS_BLOCKS.NETWORK_TRANSMITTER,
  RS_BLOCKS.NETWORK_RECEIVER,
  RS_BLOCKS.CREATIVE_CONTROLLER,
  RS_BLOCKS.FURNACE,
  RS_BLOCKS.SMITHING_TABLE,
  RS_BLOCKS.ANVIL,
  RS_BLOCKS.ENCHANTING_TABLE,
  RS_BLOCKS.SOLAR_PANEL,
  RS_BLOCKS.SOLAR_PANEL_2,
  RS_BLOCKS.SOLAR_PANEL_3,
  RS_BLOCKS.LUNAR_PANEL,
  RS_BLOCKS.LUNAR_PANEL_2,
  RS_BLOCKS.LUNAR_PANEL_3,
  RS_BLOCKS.WINDMILL,
  RS_BLOCKS.WINDMILL_2,
  RS_BLOCKS.WINDMILL_3,
  RS_BLOCKS.ABSORBER,
  RS_BLOCKS.XP_DRAIN,
  RS_BLOCKS.XP_SHOWER,
  RS_BLOCKS.FAN,
  RS_BLOCKS.CONVEYOR,
  RS_BLOCKS.STOCK_BOARD,
  RS_BLOCKS.ELEVATOR,
  RS_BLOCKS.MOB_GRINDER,
  RS_BLOCKS.QUARRY,
  RS_BLOCKS.VENDING_MACHINE,
  RS_BLOCKS.RECYCLER,
  RS_BLOCKS.FARMER,
  RS_BLOCKS.TREE_PLANTER,
  RS_BLOCKS.RANCHER,
  RS_BLOCKS.STORAGE_BLOCK_1K,
  RS_BLOCKS.STORAGE_BLOCK_4K,
  RS_BLOCKS.STORAGE_BLOCK_16K,
  RS_BLOCKS.STORAGE_BLOCK_64K,
  RS_BLOCKS.STORAGE_BLOCK_CREATIVE,
  RS_BLOCKS.FLUID_STORAGE_BLOCK_64K,
  RS_BLOCKS.FLUID_STORAGE_BLOCK_256K,
  RS_BLOCKS.FLUID_STORAGE_BLOCK_1024K,
  RS_BLOCKS.FLUID_STORAGE_BLOCK_4096K,
  RS_BLOCKS.FLUID_STORAGE_BLOCK_CREATIVE,
]);

/** Item storage disk capacities (total item count). Infinity for creative. */
export const ITEM_DISK_CAPACITIES = Object.freeze({
  "rs:1k_storage_disk": 1000,
  "rs:4k_storage_disk": 4000,
  "rs:16k_storage_disk": 16000,
  "rs:64k_storage_disk": 64000,
  "rs:creative_storage_disk": Number.MAX_SAFE_INTEGER,
});

/** Fluid storage disk capacities in millibuckets (mB). */
export const FLUID_DISK_CAPACITIES = Object.freeze({
  "rs:64k_fluid_storage_disk": 64000,
  "rs:256k_fluid_storage_disk": 256000,
  "rs:1024k_fluid_storage_disk": 1024000,
  "rs:4096k_fluid_storage_disk": 4096000,
  "rs:creative_fluid_storage_disk": Number.MAX_SAFE_INTEGER,
});

export const DRIVE_SLOT_COUNT = 8;
export const MAX_NETWORK_NODES = 512;
export const DEVICE_TICK_INTERVAL = 20; // 1 second
export const CHUNK_SIZE = 28000; // Safe margin below Bedrock's 32767-char dynamic property limit
export const MB_PER_BUCKET = 1000;

export const CARDINAL_OFFSETS = Object.freeze({
  north: { x: 0, y: 0, z: -1 },
  south: { x: 0, y: 0, z: 1 },
  east: { x: 1, y: 0, z: 0 },
  west: { x: -1, y: 0, z: 0 },
  up: { x: 0, y: 1, z: 0 },
  down: { x: 0, y: -1, z: 0 },
});

/**
 * Ingredient substitution groups — any member can fill a recipe slot asking
 * for another member (autocrafting pulls whichever is in stock). Keep this
 * to groups where vanilla recipes genuinely accept the whole family.
 */
export const SUBSTITUTION_GROUPS = Object.freeze([
  Object.freeze([
    "minecraft:oak_planks", "minecraft:spruce_planks", "minecraft:birch_planks",
    "minecraft:jungle_planks", "minecraft:acacia_planks", "minecraft:dark_oak_planks",
    "minecraft:mangrove_planks", "minecraft:cherry_planks", "minecraft:pale_oak_planks",
    "minecraft:bamboo_planks", "minecraft:crimson_planks", "minecraft:warped_planks",
    "minecraft:planks", // legacy unified id, if a recipe still names it
  ]),
  Object.freeze(["minecraft:cobblestone", "minecraft:blackstone", "minecraft:cobbled_deepslate"]),
  Object.freeze(["minecraft:sand", "minecraft:red_sand"]),
  Object.freeze(["minecraft:coal", "minecraft:charcoal"]),
]);

const _SUB_POOL = new Map();
for (const g of SUBSTITUTION_GROUPS) for (const t of g) _SUB_POOL.set(t, g);

/** All typeIds that can fill an ingredient slot asking for `typeId` (itself first). */
/** All typeIds an ingredient can substitute for
      * (e.g. any wood log for 'minecraft:oak_log' recipes). */
export function substitutePool(typeId) {
  const g = _SUB_POOL.get(typeId);
  if (!g) return [typeId];
  return [typeId, ...g.filter((t) => t !== typeId)];
}

export const ALL_DIRECTIONS = Object.freeze([
  "north",
  "south",
  "east",
  "west",
  "up",
  "down",
]);

/** Canonical 'dim|x,y,z' key for block-anchored world objects. */
export function posKey(dimensionId, loc) {
  return `${dimensionId}|${Math.floor(loc.x)},${Math.floor(loc.y)},${Math.floor(loc.z)}`;
}

/** Inverse of posKey. */
export function parsePosKey(key) {
  const [dimensionId, coords] = key.split("|");
  const [x, y, z] = coords.split(",").map(Number);
  return { dimensionId, location: { x, y, z } };
}

/** Vector add. */
export function addVec(loc, offset) {
  return {
    x: Math.floor(loc.x) + offset.x,
    y: Math.floor(loc.y) + offset.y,
    z: Math.floor(loc.z) + offset.z,
  };
}

/**
 * Resolve the target direction for a directional RS device.
 * Prefers explicit saved config direction, falling back to block's cardinal_direction state.
 */
/** Which neighbor cell a device acts on (facing or override). */
export function getDeviceTargetOffset(block, savedDirection) {
  if (savedDirection && CARDINAL_OFFSETS[savedDirection]) {
    return CARDINAL_OFFSETS[savedDirection];
  }
  try {
    const perm = block?.permutation;
    const dir =
      perm?.getState("minecraft:facing_direction") ??
      perm?.getState("minecraft:cardinal_direction");
    // facing_direction is an int enum (0=down,1=up,2=north,3=south,4=west,5=east)
    const FACING_NAMES = ["down", "up", "north", "south", "west", "east"];
    const dirName = typeof dir === "number" ? FACING_NAMES[dir] : dir;
    if (dirName && CARDINAL_OFFSETS[dirName]) {
      return CARDINAL_OFFSETS[dirName];
    }
  } catch {
    // Ignore if block has no direction state
  }
  return CARDINAL_OFFSETS.north;
}

/** 1_234_567 -> '1.2M' style display. */
export function formatNumber(n) {
  if (n >= Number.MAX_SAFE_INTEGER / 2) return "Infinite";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

/** "minecraft:iron_ingot" -> "Iron Ingot"; non-vanilla ids get a [ns] tag. */
export function prettyId(typeId) {
  const [ns, raw] = typeId.includes(":") ? typeId.split(":") : ["minecraft", typeId];
  const name = raw
    .split("_")
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
  return ns === "minecraft" ? name : `${name} [${ns}]`;
}

/** Unique-ish runtime id: prefix + timestamp + random, base36. */
export function generateId(prefix = "d") {
  const rand = Math.floor(Math.random() * 1e9).toString(36);
  const ts = Date.now().toString(36);
  return `${prefix}_${ts}_${rand}`;
}

/**
 * Power system: energy stored per-network on the controller's config key.
 * Generators add GEN_RATES/tick scaled by sun/moon/elevation factors;
 * consumers pay COSTS per tick (per-op devices pay per operation).
 */
export const POWER = Object.freeze({
  CONTROLLER_CAPACITY: 100000,
  CREATIVE_CAPACITY: Number.MAX_SAFE_INTEGER,
  GEN_RATES: Object.freeze({
    "rs:solar_panel": 20, "rs:solar_panel_2": 80, "rs:solar_panel_3": 320,
    "rs:lunar_panel": 8,  "rs:lunar_panel_2": 32,  "rs:lunar_panel_3": 128,
    "rs:windmill": 12,    "rs:windmill_2": 48,     "rs:windmill_3": 192,
  }),
  COSTS: Object.freeze({
    "rs:importer": 4, "rs:exporter": 4,
    "rs:fluid_importer": 4, "rs:fluid_exporter": 4,
    "rs:block_placer": 8, "rs:block_breaker": 8,
    "rs:fluid_placer": 8, "rs:fluid_absorber": 8,
    "rs:interface": 2, "rs:disk_interface": 4,
    "rs:crafter": 10, "rs:detector": 1, "rs:storage_monitor": 1,
    "rs:furnace": 8, "rs:smithing_table": 8, "rs:anvil": 8, "rs:enchanting_table": 8,
    "rs:absorber": 2, "rs:stock_board": 1, "rs:mob_grinder": 10,
    "rs:quarry": 30, "rs:recycler": 6, "rs:xp_drain": 2, "rs:xp_shower": 2,
    "rs:fan": 4, "rs:conveyor": 2, "rs:elevator": 1, "rs:farmer": 8, "rs:tree_planter": 4, "rs:rancher": 8,
  }),
  GRINDER_HIT: 8,
  QUARRY_BLOCK: 30,
});
