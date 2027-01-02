/**
 * Live Container Engine v3 for Refined Storage Bedrock.
 *
 * Backs Grid / Crafting Grid / Fluid Grid / Disk Drive blocks with invisible
 * native container entities, rendered through the custom chest screens in
 * RefinedStorage_RP/ui/rs_screens.json (title-routed by entity nameTag).
 *
 * Interaction model (mirrors the proven ASN/AE2 approach):
 *   - Storage view slots hold FAKE display stacks: a real ItemStack marked
 *     with a hidden lore marker plus a "N in network" lore line. They are
 *     never real withdrawals — taking one just signals "withdraw stackSize".
 *   - A divergence between a display slot's expected and physical content is
 *     the player's click: missing/changed => take; real item present =>
 *     deposit (absorbed into the network immediately, slot cleared).
 *   - The view is only rebuilt when contents actually change (or on a slow
 *     periodic reconciliation), so nothing churns while the screen is open.
 *   - The crafting matrix holds REAL items that physically live inside the
 *     grid. The output slot is a display stack: taking it performs the craft.
 *   - Stray UI/display items are stripped from players' cursor + inventory.
 */

import { parsePosKey, posKey, prettyId, UPGRADE_ITEMS, DEVICE_UPGRADE_SLOTS , substitutePool, getDeviceTargetOffset, ALL_DIRECTIONS, STORAGE_BLOCK_SPECS, STORAGE_BLOCK_DISK_PROXY } from "../config.js";
import { getDiskSpec, isAnyDiskType } from "../storage/diskManager.js";
import { defaultDeviceConfig } from "../devices/deviceRegistry.js";
import {
  buildItemStacks,
  deserializeItem,
  getItemSignature,
  serializeItem,
} from "../storage/itemSerializer.js";
import { discoverNetwork } from "../network/networkGraph.js";
import { matchCraftingGrid, listCraftableRecipes, findRecipeByOutput } from "../crafting/craftingMatcher.js";
import { machineForProcessing, smeltInputFor, SMITHING_RECIPES } from "../devices/workstationRecipes.js";
import { STONECUTTER } from "./patternTables.js";

export const RS_GRID_ENTITY = "rs:grid_ui";
export const RS_DRIVE_ENTITY = "rs:disk_drive_ui";
export const RS_PATTERN_ENTITY = "rs:pattern_ui";
export const RS_CRAFTER_ENTITY = "rs:crafter_ui";
export const RS_IO_ENTITY = "rs:io_ui";
export const RS_FURNACE_ENTITY = "rs:furnace_ui";
export const RS_SMITHING_ENTITY = "rs:smithing_ui";
export const RS_ANVIL_ENTITY = "rs:anvil_ui";
export const RS_ENCHANTING_ENTITY = "rs:enchanting_ui";
export const RS_MANAGER_ENTITY = "rs:manager_ui";
export const RS_MONITOR_ENTITY = "rs:monitor_ui";
export const RS_DEVICE_ENTITY = "rs:device_ui";

/** Map a placed device block id to the UI entity type that renders its
    screen, or null for blocks with no screen. */
export function entityTypeForBlock(blockTypeId) {
  if (blockTypeId === "rs:crafting_grid") return "rs:crafting_grid_ui";
  if (blockTypeId === "rs:fluid_grid") return "rs:fluid_grid_ui";
  if (blockTypeId === "rs:disk_drive") return RS_DRIVE_ENTITY;
  if (blockTypeId === "rs:pattern_terminal") return RS_PATTERN_ENTITY;
  if (blockTypeId === "rs:crafter") return RS_CRAFTER_ENTITY;
  if (blockTypeId === "rs:autocrafter_manager") return RS_MANAGER_ENTITY;
  if (blockTypeId === "rs:autocrafting_monitor") return RS_MONITOR_ENTITY;
  if (blockTypeId === "rs:furnace") return RS_FURNACE_ENTITY;
  if (blockTypeId === "rs:smithing_table") return RS_SMITHING_ENTITY;
  if (blockTypeId === "rs:anvil") return RS_ANVIL_ENTITY;
  if (blockTypeId === "rs:enchanting_table") return RS_ENCHANTING_ENTITY;
  if (
    blockTypeId === "rs:importer" ||
    blockTypeId === "rs:exporter" ||
    blockTypeId === "rs:external_storage" ||
    blockTypeId === "rs:fluid_importer" ||
    blockTypeId === "rs:fluid_exporter"
  ) {
    return RS_IO_ENTITY;
  }
  if (DEVICE_SCREEN_BLOCKS.has(blockTypeId)) return RS_DEVICE_ENTITY;
  return RS_GRID_ENTITY;
}

const GRID_ENTITY_TYPES = [
  "rs:grid_ui",
  "rs:crafting_grid_ui",
  "rs:fluid_grid_ui",
  RS_PATTERN_ENTITY,
  RS_CRAFTER_ENTITY,
  RS_IO_ENTITY,
  RS_FURNACE_ENTITY,
  RS_SMITHING_ENTITY,
  RS_ANVIL_ENTITY,
  RS_ENCHANTING_ENTITY,
  RS_MANAGER_ENTITY,
  RS_MONITOR_ENTITY,
  RS_DEVICE_ENTITY,
];

// Grid-type screens get per-player instances (each viewer gets their own
// entity tagged rs:owner, so view/scroll/confirm/matrix state is private).
// Device screens keep a single shared instance — their slots hold real
// config items (patterns, upgrades, disks) that must not be duplicated.
const PLAYER_SCREEN_ENTITY_TYPES = new Set([
  "rs:grid_ui",
  "rs:crafting_grid_ui",
  "rs:fluid_grid_ui",
  RS_PATTERN_ENTITY,
  RS_MANAGER_ENTITY,
  RS_MONITOR_ENTITY,
]);

export const UI_ITEMS = {
  SCROLL_UP: "rs:ui_scroll_up",
  SCROLL_DOWN: "rs:ui_scroll_down",
  SORT_MODE: "rs:ui_sort_mode",
  SORT_DIR: "rs:ui_sort_dir",
  DEPOSIT_ALL: "rs:ui_deposit_all",
  CLEAR_CRAFT: "rs:ui_clear_craft",
  CRAFT_ARROW: "rs:ui_craft_arrow",
  FILLER: "rs:ui_filler",
  DRIVE_INFO: "rs:ui_drive_info",
  TAKE_AMOUNT: "rs:ui_list_type",
  SEARCH: "rs:ui_search",
  RECIPE_BOOK: "rs:ui_tab_switch",
  REDSTONE: "rs:ui_redstone",
  MODE: "rs:ui_sort_mode",
  POWER: "rs:ui_power",
  FLAME: "rs:ui_flame",
  LOCK: "rs:ui_lock",
  ENCODE: "rs:ui_encode",
};

// rs:gui_* marker items — tatuto-style invisible carriers. Damage encodes
// state (button enable, row state, tint, thumb position); nameTag/lore feeds
// collection-bound labels.
const GUI_ITEMS = {
  HIDE: "rs:gui_hide",       // max_durability 977 — hides a cell
  CELL: "rs:gui_cell",       // max_durability 2 — enable/select flag
  LABEL: "rs:gui_label",     // text carrier
  MON_CELL: "rs:gui_mon_cell", // max_durability 8 — cell state tint
  THUMB: "rs:gui_thumb",     // max_durability 9 — scroll position
  PAGE_PREV: "rs:gui_page_prev",
  PAGE_NEXT: "rs:gui_page_next",
  SEARCH: "rs:gui_search",
  SEARCH_CLEAR: "rs:gui_search_clear",
  MVIEW: { visible: "rs:gui_mview_visible", not_full: "rs:gui_mview_not_full", all: "rs:gui_mview_all" },
  MSEARCH: { all: "rs:gui_msearch_all", pattern_inputs: "rs:gui_msearch_pattern_inputs", pattern_outputs: "rs:gui_msearch_pattern_outputs", autocrafter_names: "rs:gui_msearch_autocrafter_names" },
  REDSTONE: { ignore: "rs:gui_redstone_ignore", high: "rs:gui_redstone_high", low: "rs:gui_redstone_low" },
};

// ---------- generic device screens (rs:device_ui, 64 slots) ----------
// Slot scheme follows tatuto's panel geometry (see ui/rs_device_uis.json):
//   generic_filter      (210x137): filters 0-8, upgrades 9-12, side ctl 13-17
//   generic_filter_small(176x137): filters 0-8, side ctl 13-18
//   controller          (176x189): side 0, progress bar 1, info 2
//   security_manager    (197x154): cards 0-18, edit 19, sides 20-24
//   interface           (210x182): filters 0-8, buffer 9-17, sides 18-19, upg 20
//   disk_interface      (210x211): disks 0-5, filters 6-14, upg 15-18, sides 19-22
//   detector            (176x188): item 22, ctl 23-28, label 30
//   storage_monitor     (176x137): item 0, sides 13/15, label 14
//   wireless_transmitter(211x137): upgrades 9-12, side 13, label 20
//   network_transmitter (176x137): card 9, side 13, label 20
//   storage_block       (176x223): filters 0-8, sides 15-19, bar 20, label 21
//   vending_machine     (176x137): price 0, sell 1, sides 13-14
const DEV_GF_FILTERS = storageRange(0, 8);   // 9-slot filter row
const DEV_GF_UPGRADES = storageRange(9, 12); // upgrade column

function DEV_LAYOUT(over) {
  return Object.assign(
    { device: "custom", storage: null, patterns: [], filters: [],
      upgrades: [], matrix: null, output: null, clear: null, arrow: null,
      controls: {}, managed: [], post: null },
    over || {}
  );
}

const DEVICE_SCREEN_LAYOUTS = {
  // generic_filter row machines
  "rs:block_placer":   DEV_LAYOUT({ filters: DEV_GF_FILTERS, upgrades: DEV_GF_UPGRADES, controls: { filterMode: 13, direction: 14, enabled: 15, redstone: 16, info: 17 } }),
  "rs:block_breaker":  DEV_LAYOUT({ filters: DEV_GF_FILTERS, upgrades: DEV_GF_UPGRADES, controls: { filterMode: 13, direction: 14, enabled: 15, redstone: 16, info: 17 } }),
  "rs:farmer":         DEV_LAYOUT({ filters: DEV_GF_FILTERS, upgrades: DEV_GF_UPGRADES, controls: { till: 13, fertilize: 14, enabled: 15, redstone: 16, info: 17 } }),
  "rs:rancher":        DEV_LAYOUT({ filters: DEV_GF_FILTERS, upgrades: DEV_GF_UPGRADES, controls: { milk: 13, shear: 14, enabled: 15, redstone: 16, info: 17 } }),
  "rs:mob_grinder":    DEV_LAYOUT({ filters: DEV_GF_FILTERS, upgrades: DEV_GF_UPGRADES, controls: { filterMode: 13, enabled: 14, redstone: 15, info: 16 } }),
  "rs:quarry":         DEV_LAYOUT({ filters: DEV_GF_FILTERS, upgrades: DEV_GF_UPGRADES, controls: { filterMode: 13, resetCursor: 14, enabled: 15, redstone: 16, info: 17 } }),
  "rs:tree_planter":   DEV_LAYOUT({ filters: DEV_GF_FILTERS, upgrades: DEV_GF_UPGRADES, controls: { filterMode: 13, enabled: 14, redstone: 15, info: 16 } }),
  "rs:absorber":       DEV_LAYOUT({ filters: DEV_GF_FILTERS, upgrades: DEV_GF_UPGRADES, controls: { filterMode: 13, enabled: 14, redstone: 15, info: 16 } }),
  "rs:xp_shower":      DEV_LAYOUT({ filters: DEV_GF_FILTERS, upgrades: DEV_GF_UPGRADES, controls: { enabled: 13, redstone: 14, info: 15 } }),
  "rs:fan":            DEV_LAYOUT({ filters: DEV_GF_FILTERS, upgrades: DEV_GF_UPGRADES, controls: { filterMode: 13, enabled: 14, redstone: 15, info: 16 } }),
  "rs:fluid_placer":   DEV_LAYOUT({ device: "fluid_io", filters: [0], controls: { enabled: 13, redstone: 14, info: 15 } }),
  "rs:fluid_absorber": DEV_LAYOUT({ device: "fluid_io", filters: [0], controls: { enabled: 13, redstone: 14, info: 15 } }),
  // generic_filter_small machines
  "rs:recycler":       DEV_LAYOUT({ filters: DEV_GF_FILTERS, controls: { enabled: 13, redstone: 14, info: 15 } }),
  "rs:relay":          DEV_LAYOUT({ controls: { passThrough: 13, passStorage: 14, passAutocrafting: 15, enabled: 16, redstone: 17, info: 18 } }),
  "rs:network_receiver": DEV_LAYOUT({ controls: { enabled: 13, redstone: 14, info: 15 } }),
  "rs:xp_drain":       DEV_LAYOUT({ controls: { enabled: 13, redstone: 14, info: 15 } }),
  "rs:elevator":       DEV_LAYOUT({ controls: { enabled: 13, info: 14 } }),
  // dedicated layouts
  "rs:controller":          DEV_LAYOUT({ controls: { info: 0 }, managed: [1, 2], post: "postController" }),
  "rs:creative_controller": DEV_LAYOUT({ controls: { info: 0 }, managed: [1, 2], post: "postController" }),
  "rs:security_manager":    DEV_LAYOUT({ controls: { info: 19 }, managed: storageRange(0, 18), post: "postSecurity" }),
  "rs:interface":           DEV_LAYOUT({ filters: DEV_GF_FILTERS, upgrades: [20], controls: { enabled: 18, redstone: 19 }, managed: storageRange(9, 17), post: "postInterface" }),
  "rs:disk_interface":      DEV_LAYOUT({ filters: storageRange(6, 14), upgrades: storageRange(15, 18), controls: { mode: 19, enabled: 20, redstone: 21, info: 22 }, managed: storageRange(0, 5), post: "postDiskInterface" }),
  "rs:detector":            DEV_LAYOUT({ controls: { detPlus1: 23, detPlus10: 24, detPlus64: 25, detMinus1: 26, detMinus10: 27, detMinus64: 28, detMode: 15, detFuzzy: 33 }, managed: [22, 30], post: "postDetector" }),
  "rs:storage_monitor":     DEV_LAYOUT({ controls: { direction: 13, info: 15 }, managed: [0, 14], post: "postStorageMonitor" }),
  "rs:stock_board":         DEV_LAYOUT({ controls: { info: 13 }, managed: [0, 14], post: "postStockBoard" }),
  "rs:wireless_transmitter": DEV_LAYOUT({ upgrades: DEV_GF_UPGRADES, controls: { enabled: 13 }, managed: [20], post: "postWireless" }),
  "rs:network_transmitter":  DEV_LAYOUT({ controls: { enabled: 13 }, managed: [9, 20], post: "postNettrans" }),
  "rs:vending_machine":      DEV_LAYOUT({ controls: { info: 13 }, managed: [0, 1], post: "postVending" }),
};

for (const blk of Object.keys(STORAGE_BLOCK_SPECS)) {
  DEVICE_SCREEN_LAYOUTS[blk] = DEV_LAYOUT({
    filters: DEV_GF_FILTERS,
    controls: { filterMode: 13, info: 15 },
    managed: [20, 21],
    post: "postStorageBlock",
  });
}

const DEVICE_SCREEN_BLOCKS = new Set(Object.keys(DEVICE_SCREEN_LAYOUTS));

/** Declarative side-button controls for "custom" device screens.
    name(cfg, eng) renders the label; click=true cycles via
    _cycleDeviceControl. */
const DEVICE_CONTROLS = {
  enabled:    { item: UI_ITEMS.POWER, click: true, name: (cfg) => (cfg.enabled !== false ? "§aEnabled" : "§cDisabled") },
  redstone:   { item: UI_ITEMS.REDSTONE, click: true, name: (cfg) => `§cRedstone: ${prettyId(cfg.redstoneMode || "ignore")}` },
  filterMode: { item: UI_ITEMS.TAKE_AMOUNT, click: true, name: (cfg) => `§e${cfg.filterMode === "blacklist" ? "Blacklist" : "Whitelist"}` },
  mode:       { item: UI_ITEMS.MODE, click: true, name: (cfg) => `§eMode: ${prettyId(cfg.mode || "both")}` },
  direction:  { item: UI_ITEMS.SORT_DIR, click: true, name: (cfg) => `§eFacing: ${prettyId(cfg.direction || "north")}` },
  till:       { item: UI_ITEMS.MODE, click: true, name: (cfg) => `§eTill soil: ${cfg.till === false ? "§coff" : "§aon"}` },
  fertilize:  { item: UI_ITEMS.MODE, click: true, name: (cfg) => `§eFertilize: ${cfg.fertilize === false ? "§coff" : "§aon"}` },
  milk:       { item: UI_ITEMS.MODE, click: true, name: (cfg) => `§eMilk: ${cfg.milk === false ? "§coff" : "§aon"}` },
  shear:      { item: UI_ITEMS.MODE, click: true, name: (cfg) => `§eShear: ${cfg.shear === false ? "§coff" : "§aon"}` },
  passThrough:      { item: UI_ITEMS.MODE, click: true, name: (cfg) => `§ePass items: ${cfg.passThrough === false ? "§coff" : "§aon"}` },
  passStorage:      { item: UI_ITEMS.MODE, click: true, name: (cfg) => `§ePass storage: ${cfg.passStorage === false ? "§coff" : "§aon"}` },
  passAutocrafting: { item: UI_ITEMS.MODE, click: true, name: (cfg) => `§ePass autocrafting: ${cfg.passAutocrafting === false ? "§coff" : "§aon"}` },
  resetCursor:{ item: UI_ITEMS.CLEAR_CRAFT, click: true, name: () => "§eReset quarry cursor" },
  detMode:    { item: UI_ITEMS.MODE, click: true, name: (cfg) => `§eTrigger: ${prettyId(cfg.mode || "above")}` },
  detFuzzy:   { item: UI_ITEMS.MODE, click: true, name: (cfg) => `§eMatch: ${cfg.fuzzy ? "§aFuzzy" : "§fExact"}` },
  detMinus64: { item: GUI_ITEMS.HIDE, dmg: 975, click: true, name: () => " " },
  detMinus10: { item: GUI_ITEMS.HIDE, dmg: 975, click: true, name: () => " " },
  detMinus1:  { item: GUI_ITEMS.HIDE, dmg: 975, click: true, name: () => " " },
  detPlus1:   { item: GUI_ITEMS.HIDE, dmg: 975, click: true, name: () => " " },
  detPlus10:  { item: GUI_ITEMS.HIDE, dmg: 975, click: true, name: () => " " },
  detPlus64:  { item: GUI_ITEMS.HIDE, dmg: 975, click: true, name: () => " " },
  info:       { item: UI_ITEMS.DRIVE_INFO, click: false, name: (cfg) => (cfg.infoNote || "§6Device status") },
};

// Detector mode order for _cycleDeviceControl ("detMode").
const DETECTOR_MODES = ["above", "equal", "under"];

// Manager / monitor slot-index scheme inside the 255-slot UI entities —
// matches tools/gen_manager_monitor_ui.py (tatuto's layout).
const MGR_LINES = 6;
const MGR = {
  cells: 54,            // pattern cells 0-53 (6 rows x 9)
  rowStates: 180,       // 180-185: 1 = name header row, 0 = pattern row
  names: 200,           // 200-205: name label carriers
  redstone: 220,
  viewType: 221,
  searchMode: 222,
  prev: 223,
  next: 224,
  search: 225,
  query: 226,
  inactive: 227,
  searchClear: 228,
};
const MGR_VIEWS = ["visible", "not_full", "all"];
const MGR_SEARCHES = ["all", "pattern_inputs", "pattern_outputs", "autocrafter_names"];
const MO = {
  tasks: 7,
  taskIcons: 0,         // 0-6
  taskPress: 7,         // 7-13 (whole-row press zone)
  taskNames: 14,        // 14-20
  taskPercents: 21,     // 21-27 (also drives selected/normal button art)
  taskAmounts: 28,      // 28-34
  cells: 18,
  cellIcons: 35,        // 35-52
  cellLines: 53,        // 53-124 (4 labels per cell)
  cellStates: 125,      // 125-142 (damage -> cur = colour + err*4)
  cancel: 143,
  cancelAll: 144,
  redstone: 145,
  prev: 146,
  next: 147,
  tasksUp: 148,
  tasksDown: 149,
  thumb: 150,
  thumbSteps: 8,
};

const ALL_UI_ITEM_IDS = new Set(Object.values(UI_ITEMS));

// Hidden marker placed as the first lore line of every display stack. The
// format codes render no visible text, but we can read it back via getLore().
const DISPLAY_MARKER = "§r§s§r";
const GHOST_MARKER = "§r§g§r";

// tatuto's amount_label encoding: amt padStart(6,'a') + '~' + flag + '§r'.
const LABEL_RE = /^[a-zA-Z0-9.]{6}~[ncxy]§r/;
const ENGINE_LORE_PREFIX = "§8RS: ";
const CUSTOM_RECIPES_KEY = "rs:custom_recipes";
const STATE_PREFIX = "rs:uistate:";
const SCAN_INTERVAL = 3;
const NETWORK_CACHE_TTL = 20;
const REVISION_INTERVAL = 4; // scans between network-content polls (~0.6s)
const STACK_SIZES = [1, 8, 64];

// ---------------------------------------------------------------------------
// Layouts — slot indices inside the 64-slot entity inventory, matching
// RefinedStorage_RP/ui/rs_screens.json.
// ---------------------------------------------------------------------------

function storageRange(start, end) {
  const out = [];
  for (let i = start; i <= end; i++) out.push(i);
  return out;
}

// Controls live at the TOP of the 64-slot container so the storage view can
// grow to a full 9x6 page (slots 0-53) without reindexing the matrix/output
// region that crafting & pattern screens share at 27-40.
const CTRL = {
  prev: 234,
  next: 235,
  sortMode: 236,
  sortDir: 237,
  depositAll: 238,
  takeAmount: 239,
  search: 240,
  recipeBook: 241,
  craftRequests: 242,
};

const GRID_LAYOUT = {
  crafting: false,
  fluid: false,
  storage: storageRange(0, 233), // 26x9 scroll content (9-row viewport)
  matrix: [],
  output: -1,
  clear: -1,
  arrow: -1,
  controls: CTRL,
  pageSize: 234,
};

const FLUID_LAYOUT = { ...GRID_LAYOUT, fluid: true };

// The crafting screen's control block sits above the 234-slot scroll
// content: matrix (234-242) + output/clear (243-244) + controls (245-253).
const CTRL_CRAFT = {
  prev: 245,
  next: 246,
  sortMode: 247,
  sortDir: 248,
  depositAll: 249,
  takeAmount: 250,
  search: 251,
  recipeBook: 252,
  craftRequests: 253,
};

const CRAFTING_LAYOUT = {
  crafting: true,
  fluid: false,
  storage: storageRange(0, 233), // 26x9 scroll content
  matrix: storageRange(234, 242),
  output: 243,
  clear: 244,
  arrow: -1,
  controls: CTRL_CRAFT,
  pageSize: 81,
};

// Pattern Grid — tatuto's pattern_grid_screen_6 slot map (255-slot entity):
//   storage view   0-71   grid_scroll6_8 (6 visible rows over 8 scrollable)
//   editor inputs  72-149 crafting matrix 72-80 / smithing 72-74 / stone input 72
//   editor outputs 150-227 crafting result 150 (display) / proc outs / stone list 150-189
//   stoneSelected  230     rs:gui_marker damage = selected cell index
//   patternIn 234 / patternOut 235 / create 236 / clear 237 / fuzzy 238
//   type buttons   239 crafting, 240 processing, 228 stonecutter, 229 smithing
//   side column    241 viewType, 243 deposit, 244 redstone, 245 sortDir,
//                  246 sortType, 247 search, 248 prev, 249 next, 250 takeMode,
//                  251 settings, 252 searchClear
//   markers        253 mode (gui_marker dmg = type idx), 254 screen (dmg 0/2)
const PATTERN_LAYOUT = {
  crafting: true,
  fluid: false,
  patternUi: true,
  storage: storageRange(0, 71),
  matrix: storageRange(72, 80),
  procIn: storageRange(72, 149),
  procOut: storageRange(150, 227),
  smithIn: [72, 73, 74],
  stoneOut: storageRange(150, 189),
  stoneSel: 230,
  output: 150,
  clear: 237,
  arrow: -1,
  patternIn: 234,
  patternOut: 235,
  modeMarker: 253,
  screenMarker: 254,
  controls: {
    create: 236, fuzzy: 238,
    typeCrafting: 239, typeProcessing: 240, typeStonecutter: 228, typeSmithing: 229,
    recipeBook: 241, depositAll: 243, redstone: 244, sortDir: 245, sortMode: 246,
    search: 247, prev: 248, next: 249, takeAmount: 250, craftRequests: 251,
    searchClear: 252,
  },
  pageSize: 72,
};

// Pattern-terminal editor types — index order matches the marker encoding
// (rs:gui_marker damage = index -> durability_current 731/730/729/728).
const PATTERN_TYPES = ["crafting", "processing", "stonecutter", "smithing_table"];
const PATTERN_MODES = PATTERN_TYPES;
// GUI tab icons mirror tatuto's pack: the vanilla workstation block, ghost-
// lored so a press (drop_one) gets swept instead of becoming a real item.
const PTYPE_ITEMS = {
  crafting: "minecraft:crafting_table",
  processing: "minecraft:furnace",
  stonecutter: "minecraft:stonecutter_block",
  smithing_table: "minecraft:smithing_table",
};

// Device screens: real slots, no storage view. Patterns/upgrades/filters are
// physical items living in the entity inventory, mirrored into the device
// config every scan so the tick logic keeps working unchanged.
const CRAFTER_DEV_LAYOUT = {
  device: "crafter",
  crafting: false,
  fluid: false,
  storage: [],
  matrix: [],
  patterns: storageRange(0, 8),
  upgrades: storageRange(9, 12),
  filters: [],
  output: -1,
  clear: -1,
  arrow: -1,
  controls: { enabled: 13, lockMode: 14, redstone: 15, info: 16 },
  pageSize: 0,
};

const IO_DEV_LAYOUT = {
  device: "io",
  crafting: false,
  fluid: false,
  storage: [],
  matrix: [],
  patterns: [],
  upgrades: storageRange(9, 12),
  filters: storageRange(0, 8),
  output: -1,
  clear: -1,
  arrow: -1,
  controls: { filterMode: 13, mode: 14, enabled: 15, redstone: 16, info: 17 },
  pageSize: 0,
};

const FLUID_IO_DEV_LAYOUT = {
  device: "fluid_io",
  crafting: false,
  fluid: false,
  storage: [],
  matrix: [],
  patterns: [],
  upgrades: storageRange(1, 4),
  filters: [0],
  output: -1,
  clear: -1,
  arrow: -1,
  controls: { enabled: 5, redstone: 6, info: 7 },
  pageSize: 0,
};

// Network workstations: real work slots fed by the automation engine from the
// network; upgrade column on the right; progress rendered as control icons.
const FURNACE_DEV_LAYOUT = {
  device: "furnace",
  crafting: false,
  fluid: false,
  storage: [],
  matrix: [],
  work: [0, 1, 2], // input, fuel, output
  patterns: [],
  upgrades: storageRange(8, 11),
  filters: storageRange(13, 16),
  output: -1,
  clear: -1,
  arrow: -1,
  controls: { flame: 3, progress: 4, enabled: 5, redstone: 6, info: 7, filterMode: 12 },
  pageSize: 0,
  depositStrays: true,
};

const SMITHING_DEV_LAYOUT = {
  device: "smithing",
  crafting: false,
  fluid: false,
  storage: [],
  matrix: [],
  work: [0, 1, 2, 3], // template, base, addition, result
  patterns: [],
  upgrades: storageRange(8, 11),
  filters: [],
  output: -1,
  clear: -1,
  arrow: -1,
  controls: { progress: 4, enabled: 5, redstone: 6, info: 7 },
  pageSize: 0,
  depositStrays: true,
};

const ANVIL_DEV_LAYOUT = {
  device: "anvil",
  crafting: false,
  fluid: false,
  storage: [],
  matrix: [],
  work: [0, 1, 2], // item, material, result
  patterns: [],
  upgrades: storageRange(7, 10),
  filters: [],
  output: -1,
  clear: -1,
  arrow: -1,
  controls: { progress: 3, enabled: 4, redstone: 5, info: 6 },
  pageSize: 0,
  depositStrays: true,
};

const ENCHANTING_DEV_LAYOUT = {
  device: "enchanting",
  crafting: false,
  fluid: false,
  storage: [],
  matrix: [],
  work: [0, 1, 2], // item, lapis, result
  patterns: [],
  upgrades: storageRange(7, 10),
  filters: [],
  output: -1,
  clear: -1,
  arrow: -1,
  controls: { progress: 3, enabled: 4, redstone: 5, info: 6 },
  pageSize: 0,
  depositStrays: true,
};

const WORKSTATION_LAYOUTS = {
  furnace: FURNACE_DEV_LAYOUT,
  smithing: SMITHING_DEV_LAYOUT,
  anvil: ANVIL_DEV_LAYOUT,
  enchanting: ENCHANTING_DEV_LAYOUT,
};

/** Pick the slot layout (storage range, controls, crafting matrix) that a
    given device block's screen should use. */
function layoutForBlock(blockTypeId) {
  if (blockTypeId === "rs:crafting_grid") return CRAFTING_LAYOUT;
  if (blockTypeId === "rs:fluid_grid") return FLUID_LAYOUT;
  if (blockTypeId === "rs:pattern_terminal") return PATTERN_LAYOUT;
  if (blockTypeId === "rs:crafter") return CRAFTER_DEV_LAYOUT;
  if (blockTypeId === "rs:furnace") return FURNACE_DEV_LAYOUT;
  if (blockTypeId === "rs:smithing_table") return SMITHING_DEV_LAYOUT;
  if (blockTypeId === "rs:anvil") return ANVIL_DEV_LAYOUT;
  if (blockTypeId === "rs:enchanting_table") return ENCHANTING_DEV_LAYOUT;
  if (blockTypeId === "rs:fluid_importer" || blockTypeId === "rs:fluid_exporter") {
    return FLUID_IO_DEV_LAYOUT;
  }
  if (
    blockTypeId === "rs:importer" ||
    blockTypeId === "rs:exporter" ||
    blockTypeId === "rs:external_storage"
  ) {
    return IO_DEV_LAYOUT;
  }
  if (DEVICE_SCREEN_LAYOUTS[blockTypeId]) return DEVICE_SCREEN_LAYOUTS[blockTypeId];
  return GRID_LAYOUT;
}

/** Human-readable screen title for a device block — becomes the entity
    nameTag, which chest_screen.json shows as the container title. */
function titleForBlock(blockTypeId) {
  // The entity nameTag IS the container title; chest_screen.json routes on it.
  // Pretty display names — also what the player sees as the floating entity name.
  switch (blockTypeId) {
    case "rs:grid":
      return "Grid";
    case "rs:crafting_grid":
      return "Crafting Grid";
    case "rs:fluid_grid":
      return "Fluid Grid";
    case "rs:disk_drive":
      return "Disk Drive";
    case "rs:pattern_terminal":
      return "Pattern Grid";
    case "rs:crafter":
      return "Crafter";
    case "rs:importer":
      return "Importer";
    case "rs:exporter":
      return "Exporter";
    case "rs:external_storage":
      return "External Storage";
    case "rs:fluid_importer":
      return "Fluid Importer";
    case "rs:fluid_exporter":
      return "Fluid Exporter";
    case "rs:furnace":
      return "RS Furnace";
    case "rs:smithing_table":
      return "RS Smithing Table";
    case "rs:anvil":
      return "RS Anvil";
    case "rs:enchanting_table":
      return "RS Enchanting Table";
    case "rs:autocrafter_manager":
      return "Autocrafter Manager";
    case "rs:autocrafting_monitor":
      return "Autocrafting Monitor";
    case "rs:controller":
      return "Controller";
    case "rs:creative_controller":
      return "Creative Controller";
    case "rs:block_placer":
      return "Block Placer";
    case "rs:block_breaker":
      return "Block Breaker";
    case "rs:farmer":
      return "Farmer";
    case "rs:rancher":
      return "Rancher";
    case "rs:mob_grinder":
      return "Mob Grinder";
    case "rs:quarry":
      return "Quarry";
    case "rs:tree_planter":
      return "Tree Planter";
    case "rs:absorber":
      return "Absorber";
    case "rs:xp_shower":
      return "XP Shower";
    case "rs:fan":
      return "Fan";
    case "rs:recycler":
      return "Recycler";
    case "rs:fluid_placer":
      return "Fluid Placer";
    case "rs:fluid_absorber":
      return "Fluid Absorber";
    case "rs:relay":
      return "Relay";
    case "rs:network_receiver":
      return "Network Receiver";
    case "rs:xp_drain":
      return "XP Drain";
    case "rs:vending_machine":
      return "Vending Machine";
    case "rs:elevator":
      return "Elevator";
    case "rs:security_manager":
      return "Security Manager";
    case "rs:interface":
      return "Interface";
    case "rs:disk_interface":
      return "Disk Interface";
    case "rs:detector":
      return "Detector";
    case "rs:storage_monitor":
      return "Storage Monitor";
    case "rs:stock_board":
      return "Stock Board";
    case "rs:wireless_transmitter":
      return "Wireless Transmitter";
    case "rs:network_transmitter":
      return "Network Transmitter";
    default:
      if (STORAGE_BLOCK_SPECS[blockTypeId]) {
        const spec = STORAGE_BLOCK_SPECS[blockTypeId];
        const sz = blockTypeId.match(/^rs:(\d+k|creative)_/);
        return `${spec.creative ? "Creative " : (sz ? sz[1] + " " : "")}${spec.kind === "fluid" ? "Fluid " : ""}Storage Block`;
      }
      return null;
  }
}

/** True for rs:ui_* marker items — they render controls/labels and are never
    treated as real inventory contents. */
function isUiItem(typeId) {
  return typeof typeId === "string" && (ALL_UI_ITEM_IDS.has(typeId) || typeId.startsWith("rs:ui_") || typeId.startsWith("rs:gui_"));
}

/** Format an item count compactly for lore lines (e.g. 12500 -> "12.5k"). */
function compactCount(n) {
  if (n >= 1000000) return `${(n / 1000000).toFixed(1)}M`;
  if (n >= 10000) return `${Math.round(n / 1000)}k`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return `${n}`;
}

export class LiveContainerEngine {
  /**
   * @param {object} deps Injected services: the dynamic-property store,
   *   networkManager (insert/extract/list), diskManager (disk contents),
   *   fluidRegistry, deviceRegistry (device configs), iconResolver,
   *   plus the real ItemStack/EnchantmentTypes bindings from main.js.
   */
  constructor(deps) {
    this.store = deps.store;
    this.networkManager = deps.networkManager;
    this.diskManager = deps.diskManager;
    this.fluidRegistry = deps.fluidRegistry;
    this.deviceRegistry = deps.deviceRegistry || null;
    this.iconResolver = deps.iconResolver || null;
    this.ItemStack = deps.ItemStack;
    this.EnchantmentTypes = deps.EnchantmentTypes || null;
    this.runtime = new Map();
    this._system = null;
  }

  // ---------- helpers ----------

  /** Engine logger. `warn` promotes to console.warn so it raises the in-game
      content-log toast; routine diagnostics stay info-level (on-disk only). */
  _log(msg, warn = false) {
    // console.warn raises the in-game content-log toast; routine diagnostics
    // stay at info level so they only appear in the on-disk log.
    (warn ? console.warn : console.log)(`[RS-LiveUI] ${msg}`);
  }

  /** Same as _log but prefixes the entity's block position tag (rt.posTag). */
  _logAt(rt, msg, warn = false) {
    (warn ? console.warn : console.log)(`[RS-LiveUI] ${rt.posTag || "?"} ${msg}`);
  }

  /** Dynamic-property key for one screen's persisted UI state. */
  _stateKey(key) {
    return `${STATE_PREFIX}${key}`;
  }

  /** Load persisted UI state for `key` ("dim:x,y,z" or "...|owner:id").
      NOTE: returns a fresh copy — the authoritative in-session state lives on
      rt.state (see scanEntity) so mid-scan mutations aren't discarded. */
  getState(key) {
    const def = { scroll: 0, sortMode: "count", sortDir: "desc", stackSize: 64, query: "", view: "storage" };
    const raw = this.store.get(this._stateKey(key));
    if (raw && typeof raw === "object") {
      // `confirm` carries a live plan object (Maps) that can't survive
      // serialization — it's memory-only state; never revive it.
      delete raw.confirm;
      return { ...def, ...raw };
    }
    return { ...def };
  }

  /** Persist per-entity UI state (scroll/view/search) into the dynamic
      property store. `confirm` is stripped — it holds live Map objects that
      can't survive serialization. */
  saveState(key, state) {
    // Strip `confirm` — its plan holds Maps which serialize to {} and would
    // crash the confirm view on the next read. It stays on the in-memory
    // (rt-cached) state object only.
    const { confirm, ...persist } = state || {};
    this.store.set(this._stateKey(key), persist);
  }

  /** Drop a screen's persisted UI state (block broken / entity removed). */
  deleteState(key) {
    this.store.delete(this._stateKey(key));
  }

  /** Per-entity scan runtime: last-rendered slot map, network cache, cursor
      take bookkeeping, tick counter, and the session-cached `state` object
      that survives between scans (view/scroll/confirm all mutate it). */
  _runtimeFor(entityId) {
    let rt = this.runtime.get(entityId);
    if (!rt) {
      rt = {
        view: new Map(), // slot -> { sig }
        entries: [], // last rendered display list
        output: null,
        network: null,
        networkTick: -999,
        revTick: -999,
        revHash: "",
        tick: 0,
        controlsReady: false,
        forceRefresh: true,
        busy: false,
        posTag: "?",
      };
      this.runtime.set(entityId, rt);
    }
    return rt;
  }

  /** Build a labeled control icon (a real rs:ui_* item with a display name). */
  _controlStack(typeId, name, amount = 1, ghost = false) {
    const stack = new this.ItemStack(typeId, 1);
    stack.nameTag = name;
    if (amount > 1) {
      try {
        stack.amount = amount;
      } catch (e) {}
    }
    if (ghost) {
      try {
        stack.setLore([GHOST_MARKER]);
      } catch (e) {}
    }
    return stack;
  }

  // Strip the hidden display marker + engine lore lines before serialization.
  _stripDisplayLore(item) {
    if (!item || typeof item.getLore !== "function") return item;
    const lore = item.getLore() || [];
    if (!lore.length) return item;
    const kept = lore.filter(
      (l) =>
        typeof l === "string" &&
        !l.startsWith(DISPLAY_MARKER) &&
        !l.startsWith(ENGINE_LORE_PREFIX)
    );
    if (kept.length === lore.length) return item;
    const clone = item.clone();
    clone.setLore(kept);
    return clone;
  }

  /** True when the stack carries the hidden DISPLAY_MARKER lore line —
      i.e. it's a fake network-contents entry, not a player-owned item. */
  _isDisplayItem(item) {
    if (!item || typeof item.getLore !== "function") return false;
    const lore = item.getLore() || [];
    return lore.length > 0 && typeof lore[0] === "string" && lore[0].startsWith(DISPLAY_MARKER);
  }

  /** True when the stack is an engine-rendered preview ghost (GHOST_MARKER
      lore) — never real, never persisted; deleted wherever found outside
      its owning cell. */
  _isGhostItem(item) {
    if (!item || typeof item.getLore !== "function") return false;
    const lore = item.getLore() || [];
    return lore.length > 0 && lore[0] === GHOST_MARKER;
  }

  /** Invisible-cell ghost: a 1..n-count stack the player can see and press
      but that carries no real value — used for editor previews and the
      stonecutter recipe list (which are flat_item cells whose press drops
      one; the dropped ghost is swept by _confiscateUiItems). */
  _ghostStack(typeId, amount = 1, name = null) {
    try {
      const it = new this.ItemStack(typeId, Math.max(1, amount));
      if (name) it.nameTag = name;
      it.setLore([GHOST_MARKER]);
      return it;
    } catch (e) {
      return null;
    }
  }

  /** rs:gui_marker write: an invisible marker whose DAMAGE the UI reads as
      #item_durability_current_amount (731 - damage). */
  _writeMarker(container, slot, damage) {
    if (slot == null || slot < 0) return;
    const cur = container.getItem(slot);
    if (cur && cur.typeId === "rs:gui_marker") {
      try {
        const d = cur.getComponent("minecraft:durability");
        if (d && d.damage === damage) return;
        d.damage = damage;
        container.setItem(slot, cur);
      } catch (e) {}
      return;
    }
    try {
      const m = new this.ItemStack("rs:gui_marker", 1);
      m.nameTag = " ";
      const d = m.getComponent("minecraft:durability");
      if (d) d.damage = damage;
      container.setItem(slot, m);
    } catch (e) {}
  }

  /** tatuto's nameTag label protocol — a 6-char pad + '~'+flag prefix that
      the vendored cell bindings strip before rendering. '~n' = plain text. */
  _padLabel(text) {
    return `aaaaaa~n§r${text}`;
  }

  /** Serialize an item for network storage, without any UI-only lore.
      Also strips the amount_label nameTag prefix (LABEL_RE) — the encoding is
      display-only and must never persist onto stored or taken items. */
  _serializeClean(item) {
    let it = this._stripDisplayLore(item);
    if (it && typeof it.nameTag === "string" && LABEL_RE.test(it.nameTag)) {
      if (it === item) it = it.clone();
      // Flag 'n' remainder is just the pretty name — drop the whole tag;
      // 'c'/'x'/'y' keep the remainder (the item's real custom name).
      const rest = it.nameTag.replace(LABEL_RE, "");
      it.nameTag = it.nameTag.charAt(7) === "n" ? undefined : rest;
    }
    return serializeItem(it);
  }

  /** Stable identity sig of the stack's stored form (null if it can't be
      serialized — e.g. an air slot). */
  _sigOf(item) {
    if (!item) return null;
    try {
      return getItemSignature(this._serializeClean(item));
    } catch (e) {
      return null;
    }
  }

  /** The sig a display item's marker line embeds — equals the sig recorded at
      render time (computed before the marker+hint lore exists, so _sigOf on
      the physical stack won't match it). */
  _markerSig(item) {
    if (!item) return null;
    try {
      const lore = item.getLore() || [];
      return typeof lore[0] === "string" && lore[0].startsWith(DISPLAY_MARKER)
        ? lore[0].slice(DISPLAY_MARKER.length)
        : null;
    } catch (e) {
      return null;
    }
  }

  /** Entity of `entityType` physically inside the block at `center`
      (0.55-block radius keeps it strictly inside this block). */
  findEntityAt(dimension, center, entityType) {
    try {
      // 0.55 keeps the lookup inside this block — adjacent device entities
      // (1 block apart) must not satisfy the check.
      const found = dimension.getEntities({
        type: entityType,
        location: center,
        maxDistance: 0.55,
      });
      return found && found.length > 0 ? found[0] : null;
    } catch (e) {
      return null;
    }
  }

  /** The entity that OWNS this block: an entity tagged rs:home for this
      block's key, or a legacy untagged entity physically inside the block
      (adopted on sight). Never another device's entity — adjacent blocks get
      their own entity no matter how close they are.
      ownerId: undefined = any entity, null = only unowned, id = that owner. */
  findEntityFor(dimension, blockPos, entityType, ownerId) {
    const center = { x: blockPos.x + 0.5, y: blockPos.y + 0.5, z: blockPos.z + 0.5 };
    const key = posKey(dimension.id, blockPos);
    let found = [];
    try {
      found = dimension.getEntities({ type: entityType, location: center, maxDistance: 1.6 }) || [];
    } catch (e) {
      return null;
    }
    const owned = found.find((e) => {
      try {
        if (e.getDynamicProperty("rs:home") !== key) return false;
        if (ownerId === undefined) return true;
        return (e.getDynamicProperty("rs:owner") || null) === ownerId;
      } catch (e) {
        return false;
      }
    });
    if (owned) return owned;
    const stray = found.find((e) => {
      try {
        if (e.getDynamicProperty("rs:home")) return false;
        const l = e.location;
        const dx = l.x - center.x, dy = l.y - center.y, dz = l.z - center.z;
        return dx * dx + dy * dy + dz * dz < 0.55 * 0.55;
      } catch (e) {
        return false;
      }
    });
    if (stray) {
      try {
        stray.setDynamicProperty("rs:home", key);
      } catch (e) {}
      return stray;
    }
    return null;
  }

  /** Per-player instance: find (or adopt an unowned, or spawn) the UI entity
      owned by `player` for this block, then nudge it toward them so their
      interaction raycast prefers their own screen over a neighbor's. */
  ensureEntityFor(dimension, blockPos, entityType, blockTypeId, player) {
    const center = { x: blockPos.x + 0.5, y: blockPos.y + 0.5, z: blockPos.z + 0.5 };
    const homeKey = posKey(dimension.id, blockPos);
    let entity = this.findEntityFor(dimension, blockPos, entityType, player.id);
    if (!entity) {
      // Adopt the shared unowned instance — keeps the first click instant.
      const unowned = this.findEntityFor(dimension, blockPos, entityType, null);
      if (unowned) entity = unowned;
    }
    if (!entity) {
      try {
        entity = dimension.spawnEntity(entityType, {
          x: center.x,
          y: blockPos.y,
          z: center.z,
        });
        entity.nameTag = titleForBlock(blockTypeId);
        this._log(`spawned ${entityType} at ${blockPos.x},${blockPos.y},${blockPos.z} for ${player.name || player.id}`);
      } catch (e) {
        return null;
      }
    }
    try {
      entity.setDynamicProperty("rs:home", homeKey);
      entity.setDynamicProperty("rs:owner", player.id);
    } catch (e) {}
    this._biasEntityToward(entity, blockPos, player.location);
    return entity;
  }

  /** Sit the entity on the owner-facing edge of its block so each player's
      click raycast prefers their own instance when several share a block. */
  _biasEntityToward(entity, blockPos, ownerLoc) {
    const cx = blockPos.x + 0.5, cz = blockPos.z + 0.5;
    const dx = ownerLoc.x - cx, dz = ownerLoc.z - cz;
    const len = Math.hypot(dx, dz);
    const want = len > 0.05
      ? { x: cx + (dx / len) * 0.24, y: blockPos.y, z: cz + (dz / len) * 0.24 }
      : { x: cx, y: blockPos.y, z: cz };
    const l = entity.location;
    const mx = l.x - want.x, my = l.y - want.y, mz = l.z - want.z;
    if (mx * mx + my * my + mz * mz > 0.0016) {
      try {
        entity.teleport(want);
      } catch (e) {}
    }
  }

  /** Find-or-spawn the SHARED UI entity for a block (device screens and the
      unowned placeholder placed alongside a new block). Player-facing grid
      screens go through ensureEntityFor instead. Also rebuilds persisted
      contents (drive disks, crafter patterns/upgrades) into fresh entities. */
  ensureEntity(dimension, blockPos, entityType, blockTypeId) {
    const center = { x: blockPos.x + 0.5, y: blockPos.y + 0.5, z: blockPos.z + 0.5 };
    const homeKey = posKey(dimension.id, blockPos);
    const existing = this.findEntityFor(dimension, blockPos, entityType);
    if (existing) return existing;
    try {
      // Spawn at the block's bottom-center (like ASN) so the collision box
      // sits inside the block rather than floating half a block above it.
      const entity = dimension.spawnEntity(entityType, {
        x: center.x,
        y: blockPos.y,
        z: center.z,
      });
      entity.nameTag = titleForBlock(blockTypeId);
      try {
        entity.setDynamicProperty("rs:home", homeKey);
      } catch (e) {}
      this._log(`spawned ${entityType} at ${blockPos.x},${blockPos.y},${blockPos.z}`);
      // A fresh drive entity has an empty container but the drive's slots are
      // persisted in world storage — rebuild the disk items so a recreated
      // entity doesn't lose its disks.
      if (entityType === RS_DRIVE_ENTITY && this.networkManager && this.ItemStack) {
        try {
          const key = posKey(dimension.id, blockPos);
          const saved = this.networkManager.getDriveSlots(key);
          const inv = entity.getComponent("minecraft:inventory")?.container;
          if (inv && Array.isArray(saved) && saved.some(Boolean)) {
            let restored = 0;
            for (let i = 0; i < 8 && i < saved.length; i++) {
              const rec = saved[i];
              if (!rec || !rec.typeId) continue;
              try {
                const it = new this.ItemStack(rec.typeId, 1);
                if (rec.diskId) it.setDynamicProperty("rs:disk_id", rec.diskId);
                inv.setItem(i, it);
                restored += 1;
              } catch (e) {}
            }
            if (restored) this._log(`drive ${key}: restored ${restored} disk(s) into fresh entity`);
          }
        } catch (e) {}
      }
      // A fresh crafter entity has an empty container but its patterns and
      // upgrades are persisted in the device config — rebuild the physical
      // items so a recreated entity doesn't lose them.
      if (entityType === RS_CRAFTER_ENTITY && this.deviceRegistry && this.ItemStack) {
        try {
          const key = posKey(dimension.id, blockPos);
          const cfg = this.deviceRegistry.getConfig(key, "rs:crafter");
          const inv = entity.getComponent("minecraft:inventory")?.container;
          if (inv) {
            let restored = 0;
            const pats = Array.isArray(cfg.patterns) ? cfg.patterns : [];
            for (let i = 0; i < pats.length && i < 9; i++) {
              const p = pats[i];
              if (!p || !p.out) continue;
              try {
                const count = Math.max(1, p.count || 1);
                const amt = Math.max(1, Math.min(64, Math.round((p.target || count) / count) || 1));
                const it = new this.ItemStack("rs:pattern", amt);
                const counts = new Map();
                for (const t of p.inputs || []) {
                  if (t) counts.set(t, (counts.get(t) || 0) + 1);
                }
                const inputs = [...counts.entries()].map(([typeId, c]) => ({ typeId, count: c }));
                const data = { out: p.out, count, inputs };
                if (p.processing) data.processing = true;
                it.setDynamicProperty("rs:pattern_data", JSON.stringify(data));
                it.nameTag = `§bPattern: ${prettyId(p.out)}`;
                inv.setItem(i, it);
                restored += 1;
              } catch (e) {}
            }
            let slot = 9;
            for (const [typeId, count] of Object.entries(cfg.upgrades || {})) {
              if (slot > 12) break;
              try {
                inv.setItem(slot, new this.ItemStack(typeId, Math.max(1, Math.min(64, count || 1))));
                slot += 1;
              } catch (e) {}
            }
            if (restored || slot > 9) {
              this._log(`crafter ${key}: restored ${restored} pattern(s), ${slot - 9} upgrade stack(s)`);
            }
          }
        } catch (e) {}
      }
      return entity;
    } catch (e) {
      this._log(`spawn failed for ${entityType}: ${e?.message || e}`, true);
      return null;
    }
  }

  /** discoverNetwork() cached per entity for NETWORK_CACHE_TTL ticks — a BFS
      per entity per scan would compound badly on dense networks. */
  _getNetwork(dim, pos, rt, currentTick) {
    if (rt.network && currentTick - rt.networkTick < NETWORK_CACHE_TTL) return rt.network;
    try {
      rt.network = discoverNetwork(dim, pos);
    } catch (e) {
      rt.network = null;
    }
    rt.networkTick = currentTick;
    return rt.network;
  }

  /** Best-guess "who clicked": closest player near the block, falling back to
      a wider bound so click feedback (chat messages) never silently drops. */
  _nearestPlayer(dim, blockPos, maxDistance = 8) {
    try {
      const center = { x: blockPos.x + 0.5, y: blockPos.y + 0.5, z: blockPos.z + 0.5 };
      const players = dim.getPlayers({ location: center, maxDistance, closest: 1 });
      if (players && players.length) return players[0];
      // Fallback: whoever clicked sits just outside the tight query radius —
      // take the closest player in the dimension within a wider bound so
      // click feedback still reaches them instead of going silent.
      const all = dim.getPlayers() || [];
      const farLimit = Math.max(32, maxDistance * 4);
      let best = null, bestD = farLimit;
      for (const p of all) {
        const dx = p.location.x - center.x;
        const dy = p.location.y - center.y;
        const dz = p.location.z - center.z;
        const d = dx * dx + dy * dy + dz * dz;
        if (d < bestD * bestD) {
          bestD = Math.sqrt(d);
          best = p;
        }
      }
      return best;
    } catch (e) {
      return null;
    }
  }

  /** All players near a block — multiplayer-safe cursor checks. */
  _nearbyPlayers(dim, loc, maxDistance = 8) {
    try {
      return (
        dim.getPlayers({
          location: { x: loc.x + 0.5, y: loc.y + 0.5, z: loc.z + 0.5 },
          maxDistance,
        }) || []
      );
    } catch (e) {
      return [];
    }
  }

  // ---------- main tick ----------

  /** Wire the engine into the live world: the per-SCAN_INTERVAL tick loop
      plus the cursor/icon safety net (UI items that leak into a player
      inventory are stripped or demoted to their real counterpart). */
  start(system, world) {
    this._system = system;
    this._world = world;
    system.runInterval(() => {
      this.tick(world);
    }, SCAN_INTERVAL);

    // Immediately strip UI items that leak into player inventories. Display
    // items landing here are legitimate takes — strip the hidden marker lore
    // so the stack the player grabbed becomes a normal item.
    try {
      world.afterEvents.playerInventoryItemChange.subscribe((e) => {
        const item = e.itemStack;
        if (!item) return;
        const pc = e.player.getComponent("minecraft:inventory")?.container;
        if (!pc) return;
        if (isUiItem(item.typeId)) {
          try {
            pc.setItem(e.slot, undefined);
          } catch (err) {}
        } else if (this._isDisplayItem(item)) {
          try {
            pc.setItem(e.slot, this._stripDisplayLore(item));
          } catch (err) {}
        }
      });
    } catch (e) {}

    // drop_one presses eject control icons as real item entities — delete them
    // on spawn (tatuto's pattern). A dropped display stack is a legitimate
    // take: respawn it as a clean real item (marker + label prefix stripped).
    try {
      world.afterEvents.entitySpawn.subscribe((ev) => {
        const entity = ev.entity;
        if (!entity || entity.typeId !== "minecraft:item") return;
        system.run(() => {
          try {
            if (!entity.isValid) return;
            const stack = entity.getComponent("minecraft:item")?.itemStack;
            if (!stack) return;
            if (isUiItem(stack.typeId) || this._isGhostItem(stack)) {
              entity.remove();
              return;
            }
            if (this._isDisplayItem(stack)) {
              const clean = this._stripDisplayLore(stack.clone());
              if (typeof clean.nameTag === "string" && LABEL_RE.test(clean.nameTag)) {
                clean.nameTag = clean.nameTag.charAt(7) === "n" ? undefined : clean.nameTag.replace(LABEL_RE, "");
              }
              const loc = entity.location, d = entity.dimension;
              entity.remove();
              try {
                d.spawnItem(clean, loc);
              } catch (e) {}
            }
          } catch (e) {}
        });
      });
    } catch (e) {}
  }

  /** One engine pass over every RS UI entity in all three dimensions:
      1. O(N) per-block dedup (groups by rs:home + rs:owner — per-player
         instances group separately so they never eat each other),
      2. scanEntity() per survivor (render + interaction detection),
      3. slow-tick/dedup telemetry to the content log. */
  tick(world) {
    const t0 = Date.now();
    let scanned = 0, deduped = 0;
    for (const dimId of ["overworld", "nether", "the_end"]) {
      let dim;
      try {
        dim = world.getDimension(dimId);
      } catch (e) {
        continue;
      }
      for (const entityType of [...GRID_ENTITY_TYPES, RS_DRIVE_ENTITY]) {
        let entities;
        try {
          entities = dim.getEntities({ type: entityType });
        } catch (e) {
          continue;
        }
        // One O(N) pass: group entities by owning block key (rs:home tag, or
        // floor location for untagged strays) and remove all but one per
        // block. Tagged entities are preferred as keepers. This replaces the
        // old per-entity getEntities dedup, which made the scan O(N^2) and
        // could hang the tick when stale duplicate entities accumulated.
        if (entities.length > 1) {
          const groups = new Map();
          for (const entity of entities) {
            let home = null;
            try {
              const h = entity.getDynamicProperty("rs:home");
              if (typeof h === "string" && h) home = h;
            } catch (e) {}
            // Per-player instances legitimately share an rs:home — group them
            // separately so dedup doesn't kill each other's screens.
            let owner = "";
            try {
              owner = entity.getDynamicProperty("rs:owner") || "";
            } catch (e) {}
            let key;
            if (home) {
              key = `h|${home}|${owner}`;
            } else {
              const l = entity.location;
              key = `p|${dim.id}|${Math.floor(l.x)},${Math.floor(l.y)},${Math.floor(l.z)}|${owner}`;
            }
            const g = groups.get(key);
            if (g) g.push(entity);
            else groups.set(key, [entity]);
          }
          for (const group of groups.values()) {
            if (group.length <= 1) continue;
            group.sort((a, b) => {
              const aTagged = (() => { try { return !!a.getDynamicProperty("rs:home"); } catch (e) { return false; } })();
              const bTagged = (() => { try { return !!b.getDynamicProperty("rs:home"); } catch (e) { return false; } })();
              if (aTagged !== bTagged) return aTagged ? -1 : 1;
              return a.id < b.id ? -1 : 1;
            });
            const keeper = group[0];
            for (let i = 1; i < group.length; i++) {
              const dupe = group[i];
              try {
                const inv = dupe.getComponent("minecraft:inventory");
                const container = inv && inv.container;
                if (container) {
                  this._drainRealItemsToKeeperOrWorld(dupe, container, keeper, dim, keeper.location);
                }
              } catch (e) {}
              try { dupe.remove(); } catch (e) {}
              this.runtime.delete(dupe.id);
              deduped++;
            }
          }
        }
        for (const entity of entities) {
          try {
            if (!entity.isValid) continue;
          } catch (e) { continue; }
          try {
            this.scanEntity(entity, dim);
            scanned++;
          } catch (e) {
            this._log(`scan error ${entityType}: ${e?.message || e}`, true);
          }
        }
      }
    }
    const ms = Date.now() - t0;
    if (ms > 150 || deduped > 0) {
      this._log(`tick: ${ms}ms, scanned=${scanned} deduped=${deduped}`, true);
    }
  }

  /** The whole per-entity screen loop for one scan (~every 150ms):
      - resolve the owning block via rs:home (self-healing teleports),
      - per-player owner check (despawn + drain when the viewer leaves),
      - device screens -> disk drive / generic device handlers,
      - grid screens -> control repair, click detection, view dispatch
        (storage / item-detail / recipes / requests / confirm / search). */
  scanEntity(entity, dim) {
    // While a modal form is in flight the entity is temporarily teleported
    // away; skip all processing so the moved entity is not mistaken for
    // "block gone" and removed.
    const existingRt = this.runtime.get(entity.id);
    if (existingRt && existingRt.busy) return;

    // Wireless terminals: player-follow entities anchored to a bound
    // controller rather than to a block under their feet.
    try {
      if (entity.getDynamicProperty("rs:wireless")) {
        this.scanWirelessEntity(entity, dim);
        return;
      }
    } catch (e) {}

    const loc = entity.location;
    // Ownership is by rs:home tag, not position — a displaced entity still
    // belongs to its own block and can never be claimed by a neighbor's.
    let blockPos;
    const home = (() => {
      try {
        return entity.getDynamicProperty("rs:home");
      } catch (e) {
        return null;
      }
    })();
    if (typeof home === "string" && home) {
      const parsed = parsePosKey(home);
      blockPos = parsed ? parsed.location : { x: Math.floor(loc.x), y: Math.floor(loc.y), z: Math.floor(loc.z) };
      // Self-heal: a non-wireless UI entity belongs inside its block. If it
      // ended up displaced (returned teleport, knockback edge cases), snap
      // it back so interaction and the dedup check keep working.
      const cx = blockPos.x + 0.5, cz = blockPos.z + 0.5;
      const dx = loc.x - cx, dy = loc.y - blockPos.y, dz = loc.z - cz;
      if (dx * dx + dy * dy + dz * dz > 1.5 * 1.5) {
        try {
          entity.teleport({ x: cx, y: blockPos.y, z: cz });
        } catch (e) {}
      }
    } else {
      blockPos = { x: Math.floor(loc.x), y: Math.floor(loc.y), z: Math.floor(loc.z) };
      try {
        entity.setDynamicProperty("rs:home", posKey(dim.id, blockPos));
      } catch (e) {}
    }
    let key = posKey(dim.id, blockPos);
    let block;
    try {
      block = dim.getBlock(blockPos);
    } catch (e) {
      return;
    }
    if (!block || !block.typeId || !block.typeId.startsWith("rs:")) {
      try {
        entity.remove();
      } catch (e) {}
      this.runtime.delete(entity.id);
      return;
    }

    const inv = entity.getComponent("minecraft:inventory");
    const container = inv && inv.container;
    if (!container) return;

    // Persisted grid entities spawned before the 255-slot scroll rework are
    // undersized: drain (display items are skipped) and remove — the next
    // interact respawns them at the new size.
    if (
      (entity.typeId === "rs:grid_ui" ||
        entity.typeId === "rs:fluid_grid_ui" ||
        entity.typeId === "rs:crafting_grid_ui" ||
        entity.typeId === "rs:pattern_ui") &&
      container.size < 250
    ) {
      this._drainEntityToNetwork(entity, container, blockPos, dim);
      try {
        entity.remove();
      } catch (e) {}
      this.runtime.delete(entity.id);
      this._log(`${entity.typeId} @ ${blockPos.x},${blockPos.y},${blockPos.z}: undersized container, rebuilt on next open`);
      return;
    }

    // Per-player instance: the entity belongs to one viewer. If the owner is
    // gone (offline or out of range) drain real contents and remove it; while
    // they stay, keep it biased toward them and give them private UI state.
    const ownerId = (() => {
      try {
        return entity.getDynamicProperty("rs:owner") || null;
      } catch (e) {
        return null;
      }
    })();
    if (ownerId) {
      let owner = null;
      try {
        owner = (dim.getPlayers({
          location: { x: blockPos.x + 0.5, y: blockPos.y + 0.5, z: blockPos.z + 0.5 },
          maxDistance: 14,
        }) || []).find((p) => p.id === ownerId) || null;
      } catch (e) {}
      if (!owner) {
        this._drainEntityToNetwork(entity, container, blockPos, dim);
        try {
          entity.remove();
        } catch (e) {}
        this.runtime.delete(entity.id);
        this._log(`${entity.typeId} @ ${blockPos.x},${blockPos.y},${blockPos.z}: owner gone, removed`);
        return;
      }
      key = `${key}|owner:${ownerId}`;
      this._biasEntityToward(entity, blockPos, owner.location);
    }

    // Ensure the nameTag (=> container title => custom screen) is set.
    const wantedTitle = titleForBlock(block.typeId);
    try {
      if (entity.nameTag !== wantedTitle) entity.nameTag = wantedTitle;
    } catch (e) {}

    const rt = existingRt || this._runtimeFor(entity.id);
    rt.tick += 1;
    rt.posTag = `${blockPos.x},${blockPos.y},${blockPos.z}`;

    // Dedup lives in tick(): one O(N) pass groups entities by owning block and
    // removes extras before scanning, so no per-entity getEntities query runs
    // here.

    if (block.typeId === "rs:disk_drive") {
      this.scanDiskDrive(entity, container, blockPos, key, dim);
      return;
    }
    if (block.typeId === "rs:autocrafter_manager") {
      this.scanManager(entity, container, blockPos, key, dim, rt);
      return;
    }
    if (block.typeId === "rs:autocrafting_monitor") {
      this.scanMonitor(entity, container, blockPos, key, dim, rt);
      return;
    }

    const layout = layoutForBlock(block.typeId);
    if (layout.device) {
      this._scanDeviceEntity(entity, container, layout, blockPos, key, dim, rt, block.typeId, block);
      return;
    }

    if (
      block.typeId !== "rs:grid" &&
      block.typeId !== "rs:crafting_grid" &&
      block.typeId !== "rs:fluid_grid" &&
      block.typeId !== "rs:pattern_terminal"
    ) {
      return;
    }
    // Session state lives on the entity runtime: _selectEntry mutates it
    // mid-scan (view switches, confirm plans) and a fresh getState() per scan
    // would discard those mutations — the confirm view would flash for one
    // tick and revert. saveState still persists for durability.
    const state = rt.state || (rt.state = this.getState(key));
    const network = this._getNetwork(dim, blockPos, rt, rt.tick * SCAN_INTERVAL);
    const active = network && network.active;
    const dropPos = { x: blockPos.x + 0.5, y: blockPos.y + 1, z: blockPos.z + 0.5 };

    let handled = false;

    // 1. Repair control slots; a missing/foreign control = a click.
    const clicks = this._repairControls(container, layout, rt, dim, dropPos, active, network, entity);
    for (const click of clicks) {
      handled = true;
      if (click === "prev") {
        state.scroll = Math.max(0, state.scroll - layout.pageSize);
      } else if (click === "next") {
        state.scroll += layout.pageSize;
      } else if (click === "sortMode") {
        state.sortMode = state.sortMode === "count" ? "name" : state.sortMode === "name" ? "id" : "count";
      } else if (click === "sortDir") {
        state.sortDir = state.sortDir === "desc" ? "asc" : "desc";
      } else if (click === "depositAll") {
        this._depositAll(dim, blockPos, network);
      } else if (click === "takeAmount") {
        const i = STACK_SIZES.indexOf(state.stackSize);
        state.stackSize = STACK_SIZES[(i + 1) % STACK_SIZES.length];
      } else if (click === "search") {
        this._openSearch(entity, dim, blockPos, key, state, network);
        return;
      } else if (click === "clearMatrix" && layout.crafting) {
        this._clearMatrix(container, layout, network, dim, blockPos);
      } else if (click === "clearEditor" && layout.patternUi) {
        this._clearPatternEditor(container, layout, network, dim, blockPos, state);
      } else if (click === "fuzzy" && layout.patternUi) {
        state.patternFuzzy = !state.patternFuzzy;
        rt.forceRefresh = true;
      } else if (click === "searchClear" && layout.patternUi) {
        state.query = null;
        rt.forceRefresh = true;
      } else if (click === "create" && layout.patternUi) {
        const mode = state.patternMode || "crafting";
        if (mode === "crafting") {
          this._encodeFromMatrix(container, layout, network, dim, entity, blockPos, state);
        } else if (mode === "stonecutter") {
          this._encodeStonecutter(container, layout, network, dim, entity, blockPos, state);
        } else {
          this._encodeProcessing(container, layout, network, dim, blockPos, state);
        }
      } else if (click && click.startsWith("type:") && layout.patternUi) {
        const mode = click.slice(5);
        if (PATTERN_TYPES.indexOf(mode) >= 0 && (state.patternMode || "crafting") !== mode) {
          state.patternMode = mode;
          this._purgePatternEditor(container, layout, rt, network, dim, blockPos, state);
          rt.forceRefresh = true;
        }
      } else if (click === "recipeBook" && layout.crafting) {
        if (state.view === "confirm") state.confirm = null;
        state.view = state.view === "recipes" ? "storage" : "recipes";
        state.scroll = 0;
        handled = true;
        rt.forceRefresh = true;
      } else if (click === "craftRequests") {
        const next = state.view === "requests" ? "storage" : "requests";
        if (next === "requests" && this.permissionCheck) {
          const player = this._nearestPlayer(dim, blockPos, 8);
          if (player && !this.permissionCheck(player, "autocrafting", network)) {
            try {
              player.sendMessage("§c[RS] You don't have permission to autocraft on this network.");
            } catch (e) {}
            continue;
          }
        }
        if (next !== "confirm") state.confirm = null;
        state.view = next;
        state.scroll = 0;
        handled = true;
        rt.forceRefresh = true;
      }
    }
    if (clicks.length) this.saveState(key, state);

    // 2. Storage/fluid view: detect player interaction by divergence.
    if (state.view === "recipes" || state.view === "requests" || state.view === "confirm") {
      handled = this._scanSelectView(entity, container, layout, network, dim, state, rt, dropPos) || handled;
    } else if (layout.fluid) {
      handled = this._scanFluidView(entity, container, layout, network, dim, state, rt, dropPos) || handled;
    } else {
      handled = this._scanItemView(entity, container, layout, network, dim, state, rt, dropPos) || handled;
    }
    if (handled) this.saveState(key, state);

    // 2b. Stray sweep: real items in unrendered indices (not display, matrix,
    //     output, clear or control slots) are absorbed too — shift-click can
    //     land items in slots the custom screen doesn't show.
    if (!rt.handledSlots || rt.handledSlotsBlock !== block.typeId) {
      const s = new Set(layout.storage);
      for (const v of Object.values(layout.controls)) s.add(v);
      for (const v of layout.matrix) s.add(v);
      for (const v of [layout.output, layout.clear, layout.arrow, layout.patternIn, layout.patternOut, layout.modeMarker, layout.screenMarker, layout.stoneSel]) if (v != null && v >= 0) s.add(v);
      for (const v of [...(layout.procIn || []), ...(layout.procOut || []), ...(layout.smithIn || []), ...(layout.stoneOut || [])]) s.add(v);
      rt.handledSlots = s;
      rt.handledSlotsBlock = block.typeId;
    }
    for (let slot = 0; slot < container.size; slot++) {
      if (rt.handledSlots.has(slot)) continue;
      const phys = container.getItem(slot);
      if (!phys) continue;
      if (isUiItem(phys.typeId)) {
        try {
          container.setItem(slot, undefined);
        } catch (e) {}
        continue;
      }
      if (this._isDisplayItem(phys)) {
        if (this._returnDisplay(container, slot, phys, network, dim, entity, active, rt)) handled = true;
        continue;
      }
      if (this._depositStack(container, slot, phys, network, dim, entity, active)) handled = true;
    }

    // 3. Crafting matrix + output (real slots).
    if (layout.crafting) {
      if (this._scanCrafting(container, layout, network, dim, rt, dropPos)) handled = true;
    }
    if (layout.patternUi) {
      this._refreshPatternEditor(entity, container, layout, network, dim, state, rt, active);
    }

    // 3b. Pattern-in slot: only rs:pattern blanks may sit there.
    if (layout.patternIn != null) {
      const patItem = container.getItem(layout.patternIn);
      if (patItem && patItem.typeId !== "rs:pattern" && !isUiItem(patItem.typeId) && !this._isDisplayItem(patItem)) {
        this._depositStack(container, layout.patternIn, patItem, network, dim, entity, active);
      } else if (patItem && isUiItem(patItem.typeId)) {
        try {
          container.setItem(layout.patternIn, undefined);
        } catch (e) {}
      } else if (patItem && this._isDisplayItem(patItem)) {
        this._returnDisplay(container, layout.patternIn, patItem, network, dim, entity, active, rt);
      }
    }

    // 4. Rebuild the display if an interaction happened, on a content poll
    //    whose result changed, or on the first scan after spawn.
    const doPoll = rt.tick % REVISION_INTERVAL === 0;
    if (rt.forceRefresh || handled || doPoll) {
      if (state.view === "recipes" || state.view === "requests" || state.view === "confirm") {
        this._refreshSelectView(entity, container, layout, network, dim, state, rt, active);
      } else if (layout.fluid) {
        rt.forceRefresh = false;
        if (active) this._refreshFluidDisplay(entity, container, layout, network, dim, state, rt);
      } else {
        this._refreshDisplay(entity, container, layout, network, dim, state, rt, active);
      }
    }

    // 5. Periodically strip stray UI/display items from nearby players.
    if (rt.tick % 4 === 0) this._confiscateUiItems(dim, blockPos);
  }

  /** Push real items out of a despawning entity's container into the network;
      whatever doesn't fit drops at the block. */
  _drainEntityToNetwork(entity, container, blockPos, dim) {
    const center = { x: blockPos.x + 0.5, y: blockPos.y + 0.6, z: blockPos.z + 0.5 };
    let network = null;
    try {
      network = discoverNetwork(dim, blockPos);
    } catch (e) {}
    for (let i = 0; i < container.size; i++) {
      const it = container.getItem(i);
      if (!it || isUiItem(it.typeId) || this._isDisplayItem(it)) continue;
      let remaining = it.amount;
      if (network && network.active) {
        try {
          const res = this.networkManager.insertSerializedItem(
            network, dim, this._serializeClean(it), it.amount, this.ItemStack, this.EnchantmentTypes
          );
          remaining = res.remaining;
        } catch (e) {}
      }
      if (remaining > 0) {
        try {
          const leftover = deserializeItem(this._serializeClean(it), remaining, this.ItemStack, this.EnchantmentTypes);
          dim.spawnItem(leftover, center);
        } catch (e) {}
      }
    }
  }

  /** Move real (non-UI, non-display) items out of a culled duplicate entity —
      into the surviving keeper's container when it has room, else dropped at
      the block. Keeps dedup from destroying items. */
  _drainRealItemsToKeeperOrWorld(entity, container, keeper, dim, center) {
    try {
      const kc = keeper.getComponent("minecraft:inventory")?.container;
      // Drive keepers: slot 8 is the info control — a disk landing there is
      // stomped by the control refresh. Only merge into the 8 disk bays.
      const keeperLimit = keeper.typeId === RS_DRIVE_ENTITY ? 8 : kc ? kc.size : 0;
      for (let i = 0; i < container.size; i++) {
        const it = container.getItem(i);
        if (!it || isUiItem(it.typeId) || this._isDisplayItem(it)) continue;
        let placed = false;
        if (kc) {
          for (let j = 0; j < keeperLimit; j++) {
            if (!kc.getItem(j)) {
              kc.setItem(j, it);
              placed = true;
              break;
            }
          }
        }
        if (!placed) dim.spawnItem(this._stripDisplayLore(it), center);
      }
    } catch (e) {}
  }

  // ---------- controls ----------

  /** Reconcile the control slots (prev/next/sort/deposit/search/requests
      buttons) against what the player actually sees. A control slot that's
      missing its icon or holds a foreign stack = the player took it = a
      click. Returns the list of clicked control names for dispatch, and
      rewrites any icons that were disturbed. */
  _repairControls(container, layout, rt, dim, dropPos, active, network, entity) {
    if (layout.patternUi) {
      return this._repairPatternControls(container, layout, rt, dim, dropPos, active, network, entity);
    }
    const clicks = [];
    const c = layout.controls;

    // Sweep stale UI icons left in slots that used to be controls (e.g. after a
    // layout reindex) — otherwise they render as ghost items in the grid/matrix.
    // Display-marked items are select-view icons the engine rendered on
    // purpose; only unmarked stale UI items get purged.
    const uiSlots = new Set(Object.values(c).filter((s) => typeof s === "number" && s >= 0));
    if (layout.clear >= 0) uiSlots.add(layout.clear);
    for (let slot = 0; slot < container.size; slot++) {
      if (uiSlots.has(slot)) continue;
      const item = container.getItem(slot);
      if (item && isUiItem(item.typeId) && !this._isDisplayItem(item)) {
        try {
          container.setItem(slot, undefined);
        } catch (e) {}
      }
    }

    // A press only counts when the icon was actually rendered last scan —
    // otherwise a gated button re-appearing reads as a phantom click and the
    // page flips back and forth forever.
    const wasShown = rt.shownCtl || new Set();
    rt.shownCtl = new Set();
    const setIfMissing = (slot, typeId, name, clickName, amount = 1) => {
      if (slot == null || slot < 0) return;
      const item = container.getItem(slot);
      const wantAmount = amount;
      if (!item) {
        if (clickName && rt.controlsReady && wasShown.has(slot)) clicks.push(clickName);
        try {
          container.setItem(slot, this._controlStack(typeId, name, wantAmount));
        } catch (e) {}
      } else {
        // 'shown' = icon physically present last scan — a press only counts
        // when it was really there; a client-eaten rewrite silently retries.
        if (item.typeId === typeId) rt.shownCtl.add(slot);
      }
      if (item && (item.typeId !== typeId || (wantAmount > 1 && item.amount !== wantAmount))) {
        // Foreign item (or stale amount) in a control slot.
        if (!isUiItem(item.typeId) && !this._isDisplayItem(item)) {
          try {
            dim.spawnItem(this._stripDisplayLore(item), dropPos);
          } catch (e) {}
        } else if (this._isDisplayItem(item) && network && entity) {
          // A put-back of a taken stack lands as a display item even in a
          // control slot — re-credit it before the control is rewritten.
          this._returnDisplay(container, slot, item, network, dim, entity, active, rt);
        }
        try {
          container.setItem(slot, this._controlStack(typeId, name, wantAmount));
        } catch (e) {}
      }
    };

    const st = rt.state || {};
    // Both arrows whenever more than one page exists (tatuto's behavior).
    // The nameTag carries the live page label — _setPageLabels writes the
    // same text, so the two never fight over the slot.
    const pcShared = Math.max(1, rt.pageCount || 1);
    const cpShared = Math.floor((st.scroll || 0) / Math.max(1, layout.pageSize)) + 1;
    if (pcShared > 1) {
      setIfMissing(c.prev, UI_ITEMS.SCROLL_UP, `§b◀ Page ${cpShared}/${pcShared}`, "prev");
      setIfMissing(c.next, UI_ITEMS.SCROLL_DOWN, `§bPage ${cpShared}/${pcShared} ▶`, "next");
    } else {
      for (const s of [c.prev, c.next]) {
        const it = container.getItem(s);
        if (it && isUiItem(it.typeId)) {
          try {
            container.setItem(s, undefined);
          } catch (e) {}
        }
      }
    }
    setIfMissing(c.sortMode, UI_ITEMS.SORT_MODE, "§eSort Mode", "sortMode");
    setIfMissing(c.sortDir, UI_ITEMS.SORT_DIR, "§eSort Direction", "sortDir");
    setIfMissing(c.depositAll, UI_ITEMS.DEPOSIT_ALL, "§aDeposit Inventory", "depositAll");
    setIfMissing(c.takeAmount, UI_ITEMS.FILLER, " ", null);
    setIfMissing(c.search, UI_ITEMS.SEARCH, "§bSearch", "search");

    if (layout.crafting) {
      setIfMissing(c.recipeBook, UI_ITEMS.RECIPE_BOOK, "§dRecipe Book", "recipeBook");
      setIfMissing(c.craftRequests, UI_ITEMS.CRAFT_ARROW, "§6Request Craft", "craftRequests");
      setIfMissing(layout.clear, UI_ITEMS.CLEAR_CRAFT, "§cClear Crafting Grid", "clearMatrix");

    } else if (layout.fluid) {
      setIfMissing(c.recipeBook, UI_ITEMS.FILLER, " ", null);
      setIfMissing(c.craftRequests, UI_ITEMS.FILLER, " ", null);
    } else {
      setIfMissing(c.recipeBook, UI_ITEMS.FILLER, " ", null);
      setIfMissing(c.craftRequests, UI_ITEMS.CRAFT_ARROW, "§6Request Craft", "craftRequests");
    }

    rt.controlsReady = true;
    return clicks;
  }

  /** Update the prev/next control nametags with the live page indicator. */
  _setPageLabels(container, layout, curPage, pageCount) {
    const c = layout.controls;
    const relabel = (slot, name) => {
      if (slot == null || slot < 0) return;
      const item = container.getItem(slot);
      if (!item || !isUiItem(item.typeId)) return;
      if (item.nameTag !== name) {
        try {
          item.nameTag = name;
          container.setItem(slot, item);
        } catch (e) {}
      }
    };
    relabel(c.prev, `§b◀ Page ${curPage}/${pageCount}`);
    relabel(c.next, `§bPage ${curPage}/${pageCount} ▶`);
  }

  /** The item the player is carrying on their cursor (cursorInventory), or
      null. Bedrock exposes it as { item, clear() } — empty slot yields
      undefined item. */
  _cursorOf(player) {
    try {
      if (player.cursorInventory) return player.cursorInventory;
    } catch (e) {}
    try {
      return (
        player.getComponent("cursor_inventory") ||
        player.getComponent("minecraft:cursor_inventory") ||
        null
      );
    } catch (e) {
      return null;
    }
  }

  /** Periodically sweep players near the block: any rs:ui_* control icon in
      a real inventory slot is confiscated (UI items must never leave the
      screen). Runs every ~4 ticks from scanEntity. */
  _confiscateUiItems(dim, blockPos) {
    let players = [];
    try {
      players = dim.getPlayers({
        location: { x: blockPos.x + 0.5, y: blockPos.y + 0.5, z: blockPos.z + 0.5 },
        maxDistance: 8,
      });
    } catch (e) {
      return;
    }
    for (const player of players) {
      try {
        const cursor = this._cursorOf(player);
        // Only UI control icons are confiscated — a display item on the cursor
        // is a legitimate take the player is holding.
        if (cursor && cursor.item && (isUiItem(cursor.item.typeId) || this._isGhostItem(cursor.item))) {
          cursor.clear();
        }
      } catch (e) {}
      try {
        const pc = player.getComponent("minecraft:inventory")?.container;
        if (!pc) continue;
        for (let i = 0; i < pc.size; i++) {
          const item = pc.getItem(i);
          if (!item) continue;
          if (isUiItem(item.typeId) || this._isGhostItem(item)) {
            pc.setItem(i, undefined);
          } else if (this._isDisplayItem(item)) {
            // Stray display item in the inventory: unmark it (real items just
            // lose their hidden lore) — the inventory-change event usually
            // beats this pass, this is the backstop.
            try {
              pc.setItem(i, this._stripDisplayLore(item));
            } catch (e) {}
          }
        }
      } catch (e) {}
    }
  }

  // ---------- item view ----------

  /** The display list for the storage view: network contents filtered by the
      player's search query and ordered by their sort mode/direction
      (count/name/mod, asc/desc). */
  _sortedFilteredEntries(network, dim, state) {
    let entries = this.networkManager.listItems(network, dim) || [];
    if (state.query) {
      const q = state.query.toLowerCase();
      entries = entries.filter((e) => {
        const name = (e.item.nameTag || e.item.typeId || "").toLowerCase();
        return name.includes(q);
      });
    }
    const dir = state.sortDir === "asc" ? 1 : -1;
    const sorted = [...entries];
    if (state.sortMode === "count") {
      sorted.sort((a, b) => (a.count - b.count) * dir);
    } else if (state.sortMode === "name") {
      sorted.sort((a, b) => (a.item.typeId || "").localeCompare(b.item.typeId || "") * dir);
    } else {
      sorted.sort((a, b) => (a.signature || "").localeCompare(b.signature || "") * dir);
    }
    return sorted;
  }

  /**
   * Scan display slots for divergence. Returns true if a player interaction
   * (take or deposit) was handled.
   */
  // A grabbed display stack is debited the moment the client empties the slot,
  // but the item on the cursor still carries the display lore marker. If the
  // player puts it back anywhere in the UI it must be RE-CREDITED — otherwise
  // the take stands and the returned stack is purged as a phantom. We record
  // each take (sig) so a reappearing display item can be told apart from a
  // stale display ghost (which is still purged).
  // Take bookkeeping. `entry` is the rt.view record the take saw — once the
  // engine re-renders that slot the entry object is replaced, and a same-sig
  // display stack there is the RENDER, not a return.
  /** Note that the player just took a display stack for `sig` — the follow-up
      "did they put it back / move it to the cursor" bookkeeping so a take is
      only debited once and can be refunded on a quick put-back. */
  _recordTake(rt, sig, slot, entry) {
    if (!sig) return;
    if (!rt.takes) rt.takes = [];
    rt.takes.push({ sig, slot, entry });
    if (rt.takes.length > 32) rt.takes.shift();
  }

  /** Peek at a pending take record for `sig` without consuming it. */
  _takePending(rt, sig) {
    return Boolean(sig && rt.takes && rt.takes.some((t) => t.sig === sig));
  }

  /** Fetch and clear a pending take record — called once the withdrawal has
      been fully accounted for (debited or refunded). */
  _consumeTake(rt, sig) {
    if (!sig || !rt.takes) return false;
    const i = rt.takes.findIndex((t) => t.sig === sig);
    if (i < 0) return false;
    rt.takes.splice(i, 1);
    return true;
  }

  /** After a take, strip the display marker off the grabbed cursor stack so it
      becomes an ordinary item — put-backs then land as real deposits. Checks
      EVERY nearby player: with several players at the grid the grabber may not
      be the nearest. */
  _cleanCursorTake(dim, entity) {
    try {
      for (const player of this._nearbyPlayers(dim, entity.location, 10)) {
        const cursor = this._cursorOf(player);
        const it = cursor && cursor.item;
        if (!it || !this._isDisplayItem(it)) continue;
        const clean = deserializeItem(this._serializeClean(it), it.amount, this.ItemStack, this.EnchantmentTypes);
        if (clean) cursor.item = clean;
      }
    } catch (e) {}
  }

  /** Select-view icons are virtual — a grabbed icon must never stay on the
      cursor as a usable item. Clears display-marked cursor stacks matching the
      entry that was just selected; a legit held take has a different sig (or
      no marker) and is untouched. */
  _clearCursorIcons(dim, entity, sig) {
    try {
      for (const player of this._nearbyPlayers(dim, entity.location, 10)) {
        const cursor = this._cursorOf(player);
        const it = cursor && cursor.item;
        if (!it || !this._isDisplayItem(it)) continue;
        if (sig) {
          // The marker line itself embeds the entry sig — _sigOf() includes
          // trailing hint lore, so compare the marker instead.
          let lore = [];
          try {
            lore = it.getLore() || [];
          } catch (e) {}
          if (lore[0] !== `${DISPLAY_MARKER}${sig}`) continue;
        }
        try {
          if (typeof cursor.clear === "function") cursor.clear();
          else cursor.item = undefined;
        } catch (e) {}
      }
    } catch (e) {}
  }

  /** Sigs of display items on any nearby player's cursor. While a taken stack
      is still being held, a matching display item in its slot is the ENGINE's
      re-render — not a put-back. */
  _heldDisplaySigs(dim, entity) {
    const sigs = new Set();
    try {
      for (const player of this._nearbyPlayers(dim, entity.location, 10)) {
        const it = this._cursorOf(player)?.item;
        if (it && this._isDisplayItem(it)) {
          const s = this._sigOf(it);
          if (s) sigs.add(s);
        }
      }
    } catch (e) {}
    return sigs;
  }

  /** A display-marked item in a slot the engine didn't write: if it matches a
      recorded take it's a put-back — deposit it as a real item. Otherwise it's
      a stale ghost; purge it. */
  _returnDisplay(container, slot, phys, network, dim, entity, active, rt) {
    if (this._consumeTake(rt, this._sigOf(phys))) {
      return this._depositStack(container, slot, phys, network, dim, entity, active);
    }
    try {
      container.setItem(slot, undefined);
    } catch (e) {}
    return false;
  }

  /** Scan loop for the item-detail view (a single network entry enlarged):
      detects the take amount picked (x1/x16/stack), debits from the network,
      and returns to the storage view on Back. */
  _scanItemView(entity, container, layout, network, dim, state, rt, dropPos) {
    const active = network && network.active;
    let handled = false;

    for (const slot of layout.storage) {
      const phys = container.getItem(slot);
      const expected = rt.view.get(slot) || null;

      if (!expected) {
        // Slot should be empty: anything real here is a player deposit.
        if (phys && !isUiItem(phys.typeId) && !this._isDisplayItem(phys) && !this._isGhostItem(phys)) {
          if (this._depositStack(container, slot, phys, network, dim, entity, active)) handled = true;
        } else if (phys && isUiItem(phys.typeId)) {
          try {
            container.setItem(slot, undefined);
          } catch (e) {}
        } else if (phys) {
          // Display item placed by the player — a take return, or a ghost.
          if (this._returnDisplay(container, slot, phys, network, dim, entity, active, rt)) handled = true;
        }
        continue;
      }

      // Slot expects a display stack.
      if (!phys) {
        // The client put the whole display stack on the cursor — that grab IS
        // the take. Debit the network for exactly what was grabbed, strip the
        // display marker off the cursor stack (so putting it back lands as a
        // real item), and record the take as a fallback credit path.
        this._debitTake(expected, expected.amount, network, dim, entity, blockPosOf(entity));
        this._recordTake(rt, expected.sig, slot, expected);
        this._cleanCursorTake(dim, entity);
        handled = true;
        continue;
      }

      const physIsDisplay = this._isDisplayItem(phys);
      if (physIsDisplay) {
        const physSig = this._sigOf(phys);
        if (physSig === expected.sig) {
          if (phys.amount === expected.amount) {
            // Ambiguous: untouched engine render vs. whole-stack put-back.
            // Credit only when this slot's display entry is still the object
            // the take saw (never re-rendered) AND nobody nearby is still
            // holding that sig — otherwise we'd deposit our own re-render.
            const ti = (rt.takes || []).findIndex((t) => t.sig === physSig && t.entry === expected);
            if (ti >= 0 && !this._heldDisplaySigs(dim, entity).has(physSig)) {
              rt.takes.splice(ti, 1);
              if (this._depositStack(container, slot, phys, network, dim, entity, active)) handled = true;
            }
            continue;
          }
          if (this._takePending(rt, physSig) && !this._heldDisplaySigs(dim, entity).has(physSig)) {
            // The slot was emptied by a take, so a changed display stack can
            // only be a player put-back (whole or part of what was taken).
            this._consumeTake(rt, physSig);
            if (this._depositStack(container, slot, phys, network, dim, entity, active)) handled = true;
            continue;
          }
          if (phys.amount < expected.amount) {
            // Partial grab (right-click took half): debit the difference.
            this._debitTake(expected, expected.amount - phys.amount, network, dim, entity, blockPosOf(entity));
            this._cleanCursorTake(dim, entity);
            handled = true;
            continue;
          }
          // phys.amount > expected.amount — real items merged onto the display
          // stack: deposit only the excess; the base is still display-only.
          if (this._depositStack(container, slot, phys, network, dim, entity, active, phys.amount - expected.amount)) handled = true;
          continue;
        }
        // Foreign display item in an expected slot: the engine never writes
        // one, so if a take of this sig is pending it's a player put-back.
        if (this._takePending(rt, physSig)) {
          this._consumeTake(rt, physSig);
          if (this._depositStack(container, slot, phys, network, dim, entity, active)) handled = true;
        }
        // Otherwise stale content, will be fixed on refresh.
        continue;
      }

      if (isUiItem(phys.typeId)) {
        try {
          container.setItem(slot, undefined);
        } catch (e) {}
        continue;
      }

      // A real item sitting on a display slot: deposit it.
      if (this._depositStack(container, slot, phys, network, dim, entity, active)) handled = true;
    }

    return handled;
  }

  /** Player dropped a real item into a display slot: insert it into the
      network, refund the remainder back to the slot, and mark the render
      dirty. Returns true when anything was handled. */
  _depositStack(container, slot, phys, network, dim, entity, active, depositAmount = phys.amount) {
    // Clear the slot in the same scan so nothing else re-reads the stack.
    try {
      container.setItem(slot, undefined);
    } catch (e) {}
    if (this.permissionCheck && active) {
      const player = this._nearestPlayer(dim, entity.location, 8);
      if (player && !this.permissionCheck(player, "insert", network)) {
        try {
          dim.spawnItem(this._stripDisplayLore(phys), {
            x: entity.location.x,
            y: entity.location.y + 1,
            z: entity.location.z,
          });
        } catch (e) {}
        return false;
      }
    }
    if (!active) {
      // No active network: bounce the item back to the player/nearby.
      try {
        dim.spawnItem(this._stripDisplayLore(phys), {
          x: entity.location.x,
          y: entity.location.y + 1,
          z: entity.location.z,
        });
      } catch (e) {}
      return false;
    }
    const serialized = this._serializeClean(phys);
    let res;
    try {
      res = this.networkManager.insertSerializedItem(
        network, dim, serialized, depositAmount, this.ItemStack, this.EnchantmentTypes
      );
    } catch (e) {
      // Never silently destroy a deposit — give it back instead.
      this._log(`deposit threw: ${e?.message || e}`, true);
      try {
        dim.spawnItem(this._stripDisplayLore(phys), {
          x: entity.location.x,
          y: entity.location.y + 1,
          z: entity.location.z,
        });
      } catch (e2) {}
      return false;
    }
    this._log(`deposit ${phys.typeId}x${phys.amount} -> inserted ${res.inserted} remaining ${res.remaining}`);
    if (res.remaining > 0) {
      try {
        const leftover = deserializeItem(serialized, res.remaining, this.ItemStack, this.EnchantmentTypes);
        dim.spawnItem(leftover, { x: entity.location.x, y: entity.location.y + 1, z: entity.location.z });
      } catch (e) {}
      const player = this._nearestPlayer(dim, entity.location, 8);
      if (player) {
        try {
          player.sendMessage(
            `§e[RS] Storage full — ${res.remaining}x ${phys.typeId.replace("minecraft:", "")} returned. Add more disks or storage blocks.`
          );
        } catch (e) {}
      }
    }
    return true;
  }

  /** Debit a take against the network: the player grabbed `grabbed` (the
      physical stack they now hold) whose declared value was `expected`.
      Extracts the real items so the grab can't be duplicated. */
  _debitTake(expected, grabbed, network, dim, entity, blockPos) {
    const active = network && network.active;
    const player = this._nearestPlayer(dim, blockPos, 8);
    // No player in range → the missing/reduced stack is a render desync, not a
    // take. Debiting here would destroy items nobody grabbed.
    if (!active || !player || grabbed <= 0) return;
    if (this.permissionCheck && !this.permissionCheck(player, "extract", network)) return;
    const ext = this.networkManager.extractBySignature(network, dim, expected.sig, grabbed);
    this._log(`take ${expected.sig} grabbed ${grabbed} (extracted ${ext.extracted || 0})`);
  }

  // ---------- in-container recipe book / craft requests ----------

  /** Whether an output id can actually be materialized as an ItemStack —
      recipes for items from unloaded packs (or ids that don't exist in this
      version) are uncraftable, so the book must not offer them. Probed once
      per typeId and cached. */
  _itemTypeKnown(typeId) {
    if (!this._typeOk) this._typeOk = new Map();
    let ok = this._typeOk.get(typeId);
    if (ok === undefined) {
      try {
        new this.ItemStack(typeId, 1);
        ok = true;
      } catch (e) {
        ok = false;
      }
      this._typeOk.set(typeId, ok);
    }
    return ok;
  }

  /**
   * Entries for the select views: recipes = craftable recipes from network
   * contents; requests = encoded patterns.
   */
  _selectViewEntries(state, container, layout, network, dim) {
    let customRecipes = [];
    try {
      customRecipes = this.store.get(CUSTOM_RECIPES_KEY) || [];
    } catch (e) {}
    if (state.view === "recipes") {
      const avail = this._networkItemCounts(network, dim);
      // Items already in the matrix count as available — filling returns them.
      for (const slot of layout.matrix) {
        const it = container.getItem(slot);
        if (it && !isUiItem(it.typeId) && !this._isDisplayItem(it)) {
          avail.set(it.typeId, (avail.get(it.typeId) || 0) + it.amount);
        }
      }
      return listCraftableRecipes(avail, customRecipes)
        .filter((r) => this._itemTypeKnown(r.outputTypeId))
        .map((r) => ({ kind: "recipe", recipe: r }));
    }
    if (state.view === "confirm") {
      const c = state.confirm;
      if (!c || !c.plan) return [{ kind: "cancel" }];
      const avail = this._networkItemCounts(network, dim);
      const ents = [];
      // Plan summary: what the system supplies, what gets crafted, what's short.
      const fromStock = [...c.plan.materials.entries()].reduce(
        (a, [t, n]) => a + Math.min(n, avail.get(t) || 0), 0
      );
      const toCraft = (c.plan.steps || []).reduce((a, s) => a + s.outCount * s.crafts, 0);
      const short = [...c.plan.missing.values()].reduce((a, b) => a + b, 0);
      // Action row FIRST — Start/Cancel/batch controls must sit at the top of
      // the grid where they're always visible; the informational entries
      // (steps, materials) can spill below.
      ents.push({ kind: "start" });
      ents.push({ kind: "cancel" });
      ents.push({ kind: "adj", delta: -1 }, { kind: "adj", delta: 1 }, { kind: "adj", delta: 8 });
      ents.push({ kind: "keep" });
      ents.push({ kind: "output", recipe: { outputTypeId: c.out, outputCount: Math.min(64, c.outCount) }, count: c.outCount });
      ents.push({
        kind: "summary",
        text:
          `§a${fromStock} from storage §7· §e${toCraft} to craft §7· ` +
          (short > 0 ? `§c${short} missing` : "§anothing missing"),
      });
      // Ordered step list — what the job will actually run, leaf to root.
      (c.plan.steps || []).forEach((st, i) => {
        ents.push({
          kind: "step",
          recipe: { outputTypeId: st.out, outputCount: Math.min(64, st.outCount * st.crafts) },
          text: `${i + 1}. ${st.kind === "process" ? st.machine : "craft"} → ${st.outCount * st.crafts}x ${prettyId(st.out)}`,
        });
      });
      for (const [t, n] of c.plan.materials) {
        ents.push({
          kind: "material",
          recipe: { outputTypeId: t, outputCount: Math.min(64, n) },
          count: n,
          have: avail.get(t) || 0,
          missing: c.plan.missing.get(t) || 0,
        });
      }
      return ents;
    }
    // requests: craftable patterns first, then the rest by name.
    const avail = this._networkItemCounts(network, dim);
    const craftable = (r) =>
      (r.inputs || []).every((ing) =>
        substitutePool(ing.typeId).reduce((n, alt) => n + (avail.get(alt) || 0), 0) >= (ing.count || 1));
    return customRecipes
      .slice()
      .sort(
        (a, b) =>
          Number(craftable(b)) - Number(craftable(a)) ||
          String(a.outputTypeId).localeCompare(String(b.outputTypeId))
      )
      .map((r) => ({ kind: "pattern", recipe: r, craftable: craftable(r) }));
  }

  /** Render the select view's entries into the storage grid slots. */
  _refreshSelectView(entity, container, layout, network, dim, state, rt, active) {
    rt.forceRefresh = false;
    if (!active) {
      rt.entries = [];
      return;
    }
    const entries = this._selectViewEntries(state, container, layout, network, dim);
    rt.selectEntries = entries;
    // The control gating reads rt.entries — it must track the CURRENT view,
    // not the last storage render, or page buttons hide mid-book.
    rt.entries = entries;

    const pageCount = Math.max(1, Math.ceil(entries.length / Math.max(1, layout.pageSize)));
    rt.pageCount = pageCount;
    const lastPage = (pageCount - 1) * layout.pageSize;
    if (state.scroll > lastPage) state.scroll = lastPage;
    const curPage = Math.floor(state.scroll / Math.max(1, layout.pageSize)) + 1;
    this._setPageLabels(container, layout, curPage, pageCount);
    const windowEntries = entries.slice(state.scroll, state.scroll + layout.storage.length);

    let rendered = 0, skipped = 0;
    for (let i = 0; i < layout.storage.length; i++) {
      const slot = layout.storage[i];
      const entry = windowEntries[i] || null;
      const expected = rt.view.get(slot) || null;
      const phys = container.getItem(slot);

      if (!entry) {
        if (phys && (isUiItem(phys.typeId) || this._isDisplayItem(phys))) {
          try {
            container.setItem(slot, undefined);
          } catch (e) {}
        }
        rt.view.delete(slot);
        continue;
      }

      const c = state.confirm;
      const r = entry.recipe || {};
      const iconType =
        entry.kind === "summary" ? "rs:ui_list_type"
        : entry.kind === "start" ? "rs:ui_craft_arrow"
        : entry.kind === "cancel" ? "rs:ui_clear_craft"
        : entry.kind === "adj" ? (entry.delta < 0 ? "rs:ui_scroll_down" : entry.delta > 1 ? "rs:ui_list_type" : "rs:ui_scroll_up")
        : entry.kind === "keep" ? "rs:ui_lock"
        : r.outputTypeId;
      let stack = null;
      try {
        stack = new this.ItemStack(iconType, Math.min(r.outputCount || 1, 64));
      } catch (e) {
        // Output can't be materialized as an ItemStack (no item form etc.) —
        // fall back to a generic icon so the entry stays clickable. The real
        // output still lands in the matrix when the recipe is filled/crafted.
        try {
          stack = new this.ItemStack("rs:ui_craft_arrow", 1);
          stack.nameTag = r.outputTypeId ? `§f${r.outputCount || 1}x ${prettyId(r.outputTypeId)}` : "§faction";
          stack.nameTag = this._padLabel(stack.nameTag);
        } catch (e2) {
          try {
            container.setItem(slot, undefined);
          } catch (e3) {}
          rt.view.delete(slot);
          continue;
        }
      }
      if (entry.kind === "summary") stack.nameTag = entry.text;
      else if (entry.kind === "start") stack.nameTag = `§aStart Craft x${c ? c.batches || 1 : 1}`;
      else if (entry.kind === "cancel") stack.nameTag = "§cCancel";
      else if (entry.kind === "step") stack.nameTag = `§e${entry.text}`;
      else if (entry.kind === "adj") stack.nameTag = `§b${entry.delta > 0 ? "+" : ""}${entry.delta} batch — §fnow x${c ? c.batches || 1 : 1}`;
      else if (entry.kind === "keep") {
        const ks = c && c.recipe && c.recipe.keepStock ? c.recipe.keepStock : 0;
        stack.nameTag = ks ? `§bKeep in stock: §f${ks} batch(es)` : "§7Keep in stock: off";
      }
      else if (entry.kind === "material") stack.nameTag = `§e${prettyId(iconType)}`;
      else if (entry.kind === "output") stack.nameTag = `§6${prettyId(iconType)}`;
      // Entries with no nameTag (recipe-book + craft-request rows) render
      // through the vendored hover decode, which strips the first 8 chars of
      // the §-free text — without the padded label the name is truncated.
      if (stack.nameTag) stack.nameTag = this._padLabel(stack.nameTag);
      else stack.nameTag = this._padLabel(`§f${prettyId(iconType)}`);
      const targetSig = this._sigOf(stack);
      const already =
        expected &&
        expected.sig === targetSig &&
        expected.selIndex === state.scroll + i &&
        phys &&
        this._isDisplayItem(phys) &&
        this._markerSig(phys) === targetSig &&
        phys.amount === expected.amount;
      if (already) {
        rendered += 1;
        continue;
      }

      const targetAmount = stack.amount;
      const hint =
        entry.kind === "summary"
          ? "§8what this craft will do"
          : entry.kind === "recipe"
          ? "§7click: fill matrix"
          : entry.kind === "material"
            ? `§7uses ${entry.count} | have ${entry.have}` + (entry.missing ? ` §c| missing ${entry.missing}` : "")
            : entry.kind === "output"
              ? `§6crafts into ${entry.count}x`
              : entry.kind === "start"
                ? (state.confirm && state.confirm.plan && state.confirm.plan.missing.size ? "§7missing items — will stall" : "§7click to start")
                : entry.kind === "step"
                  ? "§8job step"
                  : entry.kind === "adj"
                    ? "§7click to change batch count"
                    : entry.kind === "keep"
                      ? "§7toggle auto-restock for this pattern"
                      : entry.kind === "cancel"
                  ? "§7click to go back"
                  : entry.craftable
                    ? "§7click: craft 1 | right: craft 8"
                    : "§8missing items";
      try {
        const baseLore = typeof stack.getLore === "function" ? stack.getLore() || [] : [];
        // Entries without a recipe (start/cancel/adj/keep/summary) have no
        // outputTypeId — prettyId(undefined) throws and would skip the icon.
        const loreLabel = r.outputTypeId
          ? `${r.outputCount || 1}x ${prettyId(r.outputTypeId)}`
          : (stack.nameTag || "action");
        stack.setLore([
          `${DISPLAY_MARKER}${targetSig}`,
          `${ENGINE_LORE_PREFIX}${loreLabel}`,
          hint,
          ...baseLore,
        ]);
        container.setItem(slot, stack);
        rt.view.set(slot, { sig: targetSig, amount: targetAmount, selIndex: state.scroll + i });
        rendered += 1;
      } catch (e) {
        // Clear the slot physically too — a stale icon left behind would be
        // purged as a stray on the next scan ("there for a moment, then gone").
        try {
          container.setItem(slot, undefined);
        } catch (e2) {}
        rt.view.delete(slot);
        skipped += 1;
        this._log(`renderSelect: skipped ${entry.kind} ${r.outputTypeId || ""} @${slot}: ${e?.message || e}`, true);
      }
    }
    if (skipped > 0 || state.view === "confirm") {
      this._log(`renderSelect: view=${state.view} entries=${entries.length} rendered=${rendered} skipped=${skipped}`);
    }
  }

  /** A take on a select-view slot = choosing that entry, not withdrawing. */
  _scanSelectView(entity, container, layout, network, dim, state, rt, dropPos) {
    const active = network && network.active;
    let handled = false;

    for (const slot of layout.storage) {
      const phys = container.getItem(slot);
      const expected = rt.view.get(slot) || null;

      if (!expected) {
        if (phys && !isUiItem(phys.typeId) && !this._isDisplayItem(phys)) {
          if (this._depositStack(container, slot, phys, network, dim, entity, active)) handled = true;
        } else if (phys && this._isDisplayItem(phys)) {
          if (this._returnDisplay(container, slot, phys, network, dim, entity, active, rt)) handled = true;
        } else if (phys && isUiItem(phys.typeId)) {
          try {
            container.setItem(slot, undefined);
          } catch (e) {}
        }
        continue;
      }

      if (!phys) {
        this._selectEntry(expected, false, entity, container, layout, network, dim, state, rt, dropPos);
        this._clearCursorIcons(dim, entity, expected.sig);
        handled = true;
        continue;
      }

      const physIsDisplay = this._isDisplayItem(phys);
      if (physIsDisplay) {
        const physSig = this._markerSig(phys);
        if (physSig === expected.sig && phys.amount === expected.amount) continue;
        if (physSig === expected.sig && phys.amount < expected.amount) {
          // Partial grab = right-click: bulk select.
          this._selectEntry(expected, true, entity, container, layout, network, dim, state, rt, dropPos);
          this._clearCursorIcons(dim, entity, expected.sig);
          handled = true;
          continue;
        }
        if (physSig === expected.sig && phys.amount > expected.amount) {
          if (this._depositStack(container, slot, phys, network, dim, entity, active, phys.amount - expected.amount)) handled = true;
          continue;
        }
        if (this._returnDisplay(container, slot, phys, network, dim, entity, active, rt)) handled = true;
        continue;
      }

      if (isUiItem(phys.typeId)) {
        try {
          container.setItem(slot, undefined);
        } catch (e) {}
        continue;
      }
      if (this._depositStack(container, slot, phys, network, dim, entity, active)) handled = true;
    }

    return handled;
  }

  /** Handle a click on a select-view entry (recipes / requests / confirm /
      search views): takes an entry's icon, then dispatches on entry.kind —
      pattern → plan + confirm view, recipe → fill matrix, start/cancel/adj/
      keep → confirm actions, material/step entries → informational only.
      Every silent path logs `selectEntry:` so a dead click is traceable. */
  _selectEntry(expected, bulk, entity, container, layout, network, dim, state, rt, dropPos) {
    const entries = rt.selectEntries || [];
    const entry = entries[expected.selIndex];
    if (!entry) {
      this._log(`selectEntry: no entry at selIndex=${expected.selIndex} (view=${state.view}, entries=${entries.length})`, true);
      return;
    }
    this._log(`selectEntry: kind=${entry.kind} out=${entry.recipe?.outputTypeId || entry.recipe?.out || "-"} bulk=${bulk} view=${state.view}`);
    const blockPos = blockPosOf(entity);
    if (entry.kind === "recipe") {
      const placed = this._fillMatrixFromRecipe(container, layout, network, dim, blockPos, entry.recipe, rt);
      if (placed > 0) {
        // "Bring it back": filling the matrix returns to the storage view.
        state.view = "storage";
        state.scroll = 0;
      } else {
        const player = this._nearestPlayer(dim, blockPos, 8);
        if (player) {
          try {
            player.sendMessage("§c[RS] Could not pull ingredients from the network.");
          } catch (e) {}
        }
      }
    } else if (entry.kind === "summary" || entry.kind === "material" || entry.kind === "output" || entry.kind === "step") {
      // Preview rows are informational — no action.
    } else if (entry.kind === "adj") {
      const c = state.confirm;
      if (c && c.recipe) {
        const batches = Math.max(1, Math.min(64, (c.batches || 1) + entry.delta));
        if (batches !== c.batches) {
          c.batches = batches;
          const wanted = (entry.recipeOutCount || c.recipe.outputCount || 1) * batches;
          c.outCount = wanted;
          c.plan = this._planCraft(c.out, wanted, network, dim);
        }
      }
    } else if (entry.kind === "keep") {
      const c = state.confirm;
      if (c && c.recipe) {
        // Toggle auto-restock on the stored recipe record itself.
        try {
          const recipes = this.store.get(CUSTOM_RECIPES_KEY) || [];
          const rec = recipes.find((r) => r.outputTypeId === c.out);
          if (rec) {
            rec.keepStock = rec.keepStock ? 0 : (c.batches || 1);
            rec.keepStockPos = rec.keepStock ? { dimId: dim.id, pos: blockPos } : undefined;
            this.store.set(CUSTOM_RECIPES_KEY, recipes);
            c.recipe.keepStock = rec.keepStock;
            const player = this._nearestPlayer(dim, blockPos, 8);
            if (player) player.sendMessage(rec.keepStock ? `§a[RS] Will keep ${rec.keepStock * (rec.outputCount || 1)}x ${prettyId(c.out)} in stock.` : `§e[RS] Restock off for ${prettyId(c.out)}.`);
          }
        } catch (e) {}
      }
    } else if (entry.kind === "cancel") {
      state.confirm = null;
      state.view = "requests";
      state.scroll = 0;
    } else if (entry.kind === "start") {
      const c = state.confirm;
      const player = this._nearestPlayer(dim, blockPos, 8);
      if (c && c.plan && this.automation) {
        this._log(`start: enqueue ${c.outCount}x ${c.out} steps=${c.plan.steps.length} player=${player ? player.name : "?"}`);
        this.automation.enqueueJob({
          playerName: player ? player.name : "",
          dimId: dim.id,
          anchor: blockPos,
          out: c.out,
          outCount: c.outCount,
          steps: c.plan.steps,
        });
        if (player) {
          try {
            const avail2 = this._networkItemCounts(network, dim);
            const fromStock = [...c.plan.materials.entries()].reduce(
              (a, [t, n]) => a + Math.min(n, avail2.get(t) || 0), 0
            );
            const toCraft = c.plan.steps.reduce((a, s) => a + s.outCount * s.crafts, 0);
            const missCount = [...c.plan.missing.values()].reduce((a, b) => a + b, 0);
            player.sendMessage(
              `§a[RS] Craft started — ${fromStock} item(s) from storage, ` +
                `${toCraft} to craft across ${c.plan.steps.length} step(s)` +
                (missCount > 0 ? ` — §c${missCount} missing, job may stall.` : `.`)
            );
          } catch (e) {}
        }
      } else if (player) {
        try {
          player.sendMessage("§c[RS] Crafting engine unavailable.");
        } catch (e) {}
      }
      state.confirm = null;
      state.view = "requests";
      state.scroll = 0;
    } else {
      const player = this._nearestPlayer(dim, blockPos, 8);
      if (!player) return;
      if (this.permissionCheck && !this.permissionCheck(player, "autocrafting", network)) {
        try {
          player.sendMessage("§c[RS] You don't have permission to autocraft on this network.");
        } catch (e) {}
        return;
      }
      const batches = bulk ? 8 : 1;
      const wanted = (entry.recipe.outputCount || 1) * batches;
      let plan;
      try {
        plan = this._planCraft(entry.recipe.outputTypeId, wanted, network, dim);
      } catch (e) {
        this._log(`selectEntry: _planCraft threw for ${entry.recipe.outputTypeId}: ${e?.message || e}`, true);
        throw e;
      }
      this._log(`selectEntry: plan ${entry.recipe.outputTypeId} steps=${plan.steps.length} missing=${plan.missing.size}`);
      if (!plan.steps.length) {
        // Everything needed is already in stock — pull the output directly.
        const pull = this.networkManager.extractByTypeId(network, dim, entry.recipe.outputTypeId, wanted);
        if (pull.extracted > 0) {
          const stacks = [];
          for (const e of pull.items || []) {
            stacks.push(...buildItemStacks(e.item, e.count, this.ItemStack, this.EnchantmentTypes));
          }
          const given = this._giveToPlayer(player, stacks, dim);
          if (given > 0) {
            try { player.sendMessage(`§a[RS] Took ${given}x ${prettyId(entry.recipe.outputTypeId)} from storage.`); } catch (e) {}
          }
        } else {
          try {
            player.sendMessage(`§e[RS] ${prettyId(entry.recipe.outputTypeId)} is not in stock and no crafter knows how to make it — encode its pattern first.`);
          } catch (e) {}
        }
      } else {
        state.confirm = { out: entry.recipe.outputTypeId, outCount: wanted, plan, recipe: entry.recipe, batches };
        state.view = "confirm";
        state.scroll = 0;
      }
    }
    rt.forceRefresh = true;
  }

  /**
   * Resolve a requested item into ordered job steps (chained autocrafting).
   * Missing-but-craftable inputs expand into earlier steps — smelting
   * resolves implicitly through the RS Furnace table, workstation patterns
   * through machineForProcessing. Returns {steps, materials, missing}.
   */
  _planCraft(outTypeId, wanted, network, dim) {
    let customRecipes = [];
    try {
      customRecipes = this.store.get(CUSTOM_RECIPES_KEY) || [];
    } catch (e) {}
    const stock = this._networkItemCounts(network, dim);
    const used = new Map();
    const steps = [];
    const materials = new Map();
    const missing = new Map();
    const visiting = new Set();

    const avail = (t) => Math.max(0, (stock.get(t) || 0) - (used.get(t) || 0));
    // Substitution groups: a recipe slot asking for oak planks can be filled by
    // any planks in stock — the exact type is preferred, alternates after.
    const poolAvail = (t) => substitutePool(t).reduce((n, alt) => n + avail(alt), 0);
    const poolConsume = (t, n) => {
      for (const alt of substitutePool(t)) {
        if (n <= 0) break;
        const take = Math.min(avail(alt), n);
        if (take > 0) { used.set(alt, (used.get(alt) || 0) + take); n -= take; }
      }
      return n; // leftover still needed
    };
    const bump = (m, t, n) => m.set(t, (m.get(t) || 0) + n);

    const recipeFor = (t) => {
      // Encoded patterns first — a processing pattern binds a workstation.
      for (const r of customRecipes) {
        if (r.outputTypeId !== t) continue;
        if (r.processing) {
          const machine = machineForProcessing(r);
          if (!machine) continue; // faced-container patterns can't run as jobs
          return { inputs: (r.inputs || []).map((i) => ({ typeId: i.typeId, count: i.count || 1 })), outputCount: r.outputCount || 1, machine, enchants: r.enchants || null };
        }
        return { inputs: (r.inputs || []).map((i) => ({ typeId: i.typeId, count: i.count || 1 })), outputCount: r.outputCount || 1 };
      }
      const rec = findRecipeByOutput(t, customRecipes);
      if (rec) {
        const groups = new Map();
        for (const i of rec.inputs) groups.set(i, (groups.get(i) || 0) + 1);
        return { inputs: [...groups].map(([typeId, count]) => ({ typeId, count })), outputCount: rec.outputCount || 1 };
      }
      const sm = smeltInputFor(t);
      if (sm) return { inputs: [{ typeId: sm, count: 1 }], outputCount: 1, machine: "furnace" };
      return null;
    };

    // Returns "ok" | "missing" | a typeId — a returned typeId means a
    // descendant recipe needed that still-visiting item (a compress-style
    // recipe cycle); the ancestor that owns it converts it to missing.
    const expand = (t, need, record) => {
      if (record) bump(materials, t, need);
      const have = poolAvail(t);
      const use = Math.min(have, need);
      if (use > 0) poolConsume(t, use);
      const short = need - use;
      if (short <= 0) return "ok";
      if (visiting.has(t)) return t;
      const rec = recipeFor(t);
      if (!rec) {
        bump(missing, t, short);
        return "missing";
      }
      const crafts = Math.ceil(short / rec.outputCount);
      // Tentatively expand the recipe — if any input leads back to a
      // visiting item the recipe is cyclic and useless: roll everything
      // back and let that item report itself missing instead.
      const stepIndex = steps.length;
      const snap = (m) => new Map(m);
      const usedSnap = snap(used), stockSnap = snap(stock), matSnap = snap(materials), missSnap = snap(missing);
      visiting.add(t);
      let cyclic = null;
      for (const ing of rec.inputs) {
        const r = expand(ing.typeId, (ing.count || 1) * crafts, true);
        if (r !== "ok" && r !== "missing") cyclic = cyclic || r;
      }
      visiting.delete(t);
      if (cyclic) {
        steps.length = stepIndex;
        used.clear(); for (const [k, v] of usedSnap) used.set(k, v);
        stock.clear(); for (const [k, v] of stockSnap) stock.set(k, v);
        materials.clear(); for (const [k, v] of matSnap) materials.set(k, v);
        missing.clear(); for (const [k, v] of missSnap) missing.set(k, v);
        if (cyclic === t) {
          bump(missing, t, short);
          return "missing";
        }
        return cyclic;
      }
      steps.push({
        kind: rec.machine ? "process" : "craft",
        machine: rec.machine || null,
        out: t,
        outCount: rec.outputCount,
        crafts,
        inputs: rec.inputs,
        enchants: rec.enchants || null,
      });
      // Surplus production becomes virtual stock for later siblings —
      // minus what this step itself consumes (short), or later expands
      // will over-count availability and under-plan.
      stock.set(t, (stock.get(t) || 0) + crafts * rec.outputCount - short);
      return "ok";
    };

    expand(outTypeId, wanted, false);
    return { steps, materials, missing };
  }

  /**
   * Rebuild the display slots from network contents. Only writes slots whose
   * content actually changed.
   */
  _refreshDisplay(entity, container, layout, network, dim, state, rt, active) {
    rt.forceRefresh = false;
    if (!active) {
      rt.entries = [];
      return;
    }

    const entries = this._sortedFilteredEntries(network, dim, state);
    rt.entries = entries;

    // Page-aligned scrolling: clamp to the last PAGE boundary, not the last
    // slot offset — otherwise the final window overlaps the previous page and
    // looks like scrolling stopped early.
    const pageCount = Math.max(1, Math.ceil(entries.length / Math.max(1, layout.pageSize)));
    rt.pageCount = pageCount;
    const lastPage = (pageCount - 1) * layout.pageSize;
    if (state.scroll > lastPage) state.scroll = lastPage;
    const curPage = Math.floor(state.scroll / Math.max(1, layout.pageSize)) + 1;
    this._setPageLabels(container, layout, curPage, pageCount);
    const windowEntries = entries.slice(state.scroll, state.scroll + layout.storage.length);

    for (let i = 0; i < layout.storage.length; i++) {
      const slot = layout.storage[i];
      const entry = windowEntries[i] || null;
      const expected = rt.view.get(slot) || null;
      const phys = container.getItem(slot);

      if (!entry) {
        if (phys && (isUiItem(phys.typeId) || this._isDisplayItem(phys))) {
          try {
            container.setItem(slot, undefined);
          } catch (e) {}
        }
        rt.view.delete(slot);
        continue;
      }

      const targetSig = entry.signature;
      const already =
        expected &&
        expected.sig === targetSig &&
        expected.count === entry.count &&
        phys &&
        this._isDisplayItem(phys) &&
        this._sigOf(phys) === targetSig &&
        phys.amount === expected.amount;
      if (already) continue;

      // Oversized stacks get clamped by the container runtime — the scan then
      // reads phys < expected as a "partial take" and withdraws every tick.
      // Always render at the item's real stack cap; exact count stays in lore.
      let probeMax = 64;
      try {
        probeMax = deserializeItem(entry.item, 1, this.ItemStack, this.EnchantmentTypes).maxAmount || 64;
      } catch (e) {}
      let stack = null;
      try {
        stack = deserializeItem(entry.item, Math.min(probeMax, entry.count), this.ItemStack, this.EnchantmentTypes);
      } catch (e) {
        this._log(`display build fail ${targetSig}: ${e?.message || e}`, true);
        rt.view.delete(slot);
        continue;
      }
      const targetAmount = stack.amount;
      try {
        // Encode the real total into the nameTag for the UI amount_label
        // overlay — tatuto's protocol: amt padStart(6,'a') + '~' + flag +
        // '§r' + name (flag 'c' preserves a stored custom name).
        if (entry.count > 1) {
          const flag = stack.nameTag ? "c" : "n";
          const nm = stack.nameTag || prettyId(stack.typeId);
          stack.nameTag = `${compactCount(entry.count).padStart(6, "a")}~${flag}§r${nm}`;
        }
        const baseLore = typeof stack.getLore === "function" ? stack.getLore() || [] : [];
        stack.setLore([
          `${DISPLAY_MARKER}${targetSig}`,
          `${ENGINE_LORE_PREFIX}${compactCount(entry.count)} in network`,
          ...baseLore,
        ]);
        container.setItem(slot, stack);
        rt.view.set(slot, { sig: targetSig, amount: targetAmount, count: entry.count });
      } catch (e) {
        this._log(`display build fail ${targetSig}: ${e?.message || e}`, true);
        rt.view.delete(slot);
      }
    }
  }

  // ---------- fluid view ----------

  /** Fluid-grid variant of the storage scan: entries are fluids/buckets
      rather than item stacks — take/put detection works on the container's
      displayed bucket rows. */
  _scanFluidView(entity, container, layout, network, dim, state, rt, dropPos) {
    const active = network && network.active;
    const MB = 1000;
    let handled = false;

    for (const slot of layout.storage) {
      const phys = container.getItem(slot);
      const expected = rt.view.get(slot) || null;

      if (!phys) {
        if (expected) {
          // Player took a fluid display bucket: extract 1 bucket for real.
          if (this.permissionCheck) {
            const player = this._nearestPlayer(dim, blockPosOf(entity), 8);
            if (player && !this.permissionCheck(player, "extract", network)) continue;
          }
          const ext = this.networkManager.extractFluid(network, expected.fluidId, MB);
          if (ext.extracted >= MB) {
            const def = this.fluidRegistry.getFluidById(expected.fluidId);
            if (def && def.bucketItemId) {
              try {
                const stack = new this.ItemStack(def.bucketItemId, 1);
                const player = this._nearestPlayer(dim, blockPosOf(entity), 8);
                if (player) dim.spawnItem(stack, player.location);
                else dim.spawnItem(stack, { x: entity.location.x, y: entity.location.y + 1, z: entity.location.z });
              } catch (e) {}
            }
          }
          handled = true;
        }
        continue;
      }

      const physIsDisplay = this._isDisplayItem(phys);
      if (expected && physIsDisplay && phys.typeId === expected.bucketTypeId && phys.amount === 1) {
        continue; // unchanged
      }

      if (isUiItem(phys.typeId)) {
        try {
          container.setItem(slot, undefined);
        } catch (e) {}
        continue;
      }

      // Real item: filled bucket deposit or junk to bounce.
      const fluidDef = this.fluidRegistry.resolveBucketItem(phys.typeId);
      try {
        container.setItem(slot, undefined);
      } catch (e) {}
      if (fluidDef && active) {
        if (this.permissionCheck) {
          const player = this._nearestPlayer(dim, blockPosOf(entity), 8);
          if (player && !this.permissionCheck(player, "insert", network)) {
            try {
              dim.spawnItem(phys.clone(), { x: entity.location.x, y: entity.location.y + 1, z: entity.location.z });
            } catch (e) {}
            handled = true;
            continue;
          }
        }
        const res = this.networkManager.insertFluid(network, fluidDef.id, MB);
        if (res.inserted > 0 && fluidDef.emptyContainerId) {
          try {
            const empty = new this.ItemStack(fluidDef.emptyContainerId, 1);
            const player = this._nearestPlayer(dim, blockPosOf(entity), 8);
            if (player) dim.spawnItem(empty, player.location);
            else dim.spawnItem(empty, { x: entity.location.x, y: entity.location.y + 1, z: entity.location.z });
          } catch (e) {}
        }
        if (res.remaining > 0) {
          try {
            dim.spawnItem(phys.clone(), { x: entity.location.x, y: entity.location.y + 1, z: entity.location.z });
          } catch (e) {}
        }
      } else {
        try {
          dim.spawnItem(this._stripDisplayLore(phys.clone()), { x: entity.location.x, y: entity.location.y + 1, z: entity.location.z });
        } catch (e) {}
      }
      handled = true;
    }

    return handled;
  }

  /** Render the fluid-grid storage view: tanks sorted by fill, paged by
      state.scroll, each slot showing a fluid icon + amount lore. */
  _refreshFluidDisplay(entity, container, layout, network, dim, state, rt) {
    const MB = 1000;
    const fluids = this.networkManager.listFluids(network) || [];
    fluids.sort((a, b) => (b.amountMb - a.amountMb) * (state.sortDir === "asc" ? -1 : 1));
    const pageCount = Math.max(1, Math.ceil(fluids.length / Math.max(1, layout.pageSize)));
    const lastPage = (pageCount - 1) * layout.pageSize;
    if (state.scroll > lastPage) state.scroll = lastPage;
    const curPage = Math.floor(state.scroll / Math.max(1, layout.pageSize)) + 1;
    this._setPageLabels(container, layout, curPage, pageCount);
    const windowFluids = fluids.slice(state.scroll, state.scroll + layout.storage.length);

    for (let i = 0; i < layout.storage.length; i++) {
      const slot = layout.storage[i];
      const entry = windowFluids[i] || null;
      const phys = container.getItem(slot);

      if (!entry) {
        if (phys && (isUiItem(phys.typeId) || this._isDisplayItem(phys))) {
          try {
            container.setItem(slot, undefined);
          } catch (e) {}
        }
        rt.view.delete(slot);
        continue;
      }

      const def = this.fluidRegistry.getFluidById(entry.fluidId);
      if (!def || !def.bucketItemId || entry.amountMb <= 0) {
        rt.view.delete(slot);
        continue;
      }

      const expected = rt.view.get(slot);
      if (
        expected &&
        expected.fluidId === entry.fluidId &&
        expected.amountMb === entry.amountMb &&
        phys &&
        this._isDisplayItem(phys) &&
        phys.typeId === def.bucketItemId
      ) {
        continue;
      }

      try {
        const stack = new this.ItemStack(def.bucketItemId, 1);
        if (entry.amountMb > 1000) {
          stack.nameTag = `${compactCount(entry.amountMb).padStart(6, "a")}~n§r${def.name || prettyId(def.bucketItemId)}`;
        }
        stack.setLore([
          `${DISPLAY_MARKER}${entry.fluidId}`,
          `${ENGINE_LORE_PREFIX}${compactCount(entry.amountMb)} mB in network`,
        ]);
        container.setItem(slot, stack);
        rt.view.set(slot, { fluidId: entry.fluidId, bucketTypeId: def.bucketItemId, amountMb: entry.amountMb });
      } catch (e) {
        rt.view.delete(slot);
      }
    }
  }

  // ---------- crafting ----------

  _scanCrafting(container, layout, network, dim, rt, dropPos) {
    // Shift/ctrl-click from the player inventory lands whole stacks in the
    // first empty slots — which are the matrix slots on these screens.
    // Cursor placement is the only legitimate way items should arrive here:
    // a stack appearing while no nearby player held one on the cursor is a
    // shift-click, so deposit it into the network instead.
    const player = this._nearestPlayer(dim, dropPos, 10);
    const cursorBusy = Boolean(player && this._cursorOf(player)?.item);
    const prevMatrix = rt.prevMatrix || [];
    const nextMatrix = new Array(layout.matrix.length);
    const pseudoEntity = { location: dropPos };
    for (let i = 0; i < layout.matrix.length; i++) {
      const slot = layout.matrix[i];
      const it = container.getItem(slot);
      nextMatrix[i] = Boolean(it);
      if (it && !prevMatrix[i] && !rt.cursorBusy && !isUiItem(it.typeId) && !this._isDisplayItem(it)) {
        this._depositStack(container, slot, it, network, dim, pseudoEntity, Boolean(network && network.active));
      }
    }
    rt.prevMatrix = nextMatrix;
    rt.cursorBusy = cursorBusy;

    const matrixItems = layout.matrix.map((s) => container.getItem(s) || null);
    const grid9 = matrixItems.map((it) => (it ? it.typeId : null));
    let customRecipes = [];
    try {
      customRecipes = this.store.get(CUSTOM_RECIPES_KEY) || [];
    } catch (e) {}
    // Recipe matching is expensive — only re-run when the matrix changes.
    const gridSig = grid9.join(",") + "|" + customRecipes.length;
    if (rt._craftSig !== gridSig) {
      rt._craftSig = gridSig;
      rt._craftMatch = matchCraftingGrid(grid9, customRecipes);
    }
    const match = rt._craftMatch;
    const outSlot = layout.output;
    const outPhys = container.getItem(outSlot);

    if (!match) {
      if (outPhys) {
        if (rt.output && outPhys.typeId === rt.output.typeId) {
          try {
            container.setItem(outSlot, undefined);
          } catch (e) {}
        } else if (!isUiItem(outPhys.typeId)) {
          // Pattern Grid: a real item in the output slot while no recipe
          // matches is a processing-output declaration — leave it for the
          // Encode Processing button. Other layouts bounce it as usual.
          if (layout.controls.encodeProc == null) {
            this._returnToNetworkOrDrop(outPhys, network, dim, container, outSlot, dropPos);
          }
        }
      }
      rt.output = null;
      return false;
    }

    const outType = match.outputTypeId;
    const outCount = match.outputCount || 1;

    // The output slot displays outCount x maxCrafts (capped so a whole stack
    // always represents an integer number of crafts, and never exceeds the
    // item's own stack limit). Taking it — one click or a shift-click sweep —
    // consumes that many crafts and the matrix is refilled from the network
    // by the same amount.
    const renderOut = () => {
      const mi = layout.matrix.map((s) => container.getItem(s) || null);
      const m2 = matchCraftingGrid(mi.map((it) => (it ? it.typeId : null)), customRecipes);
      if (!m2) {
        try { container.setItem(outSlot, undefined); } catch (e) {}
        rt.output = null;
        return;
      }
      const { amt, oc } = this._craftableDisplay(mi, m2);
      try {
        container.setItem(outSlot, new this.ItemStack(m2.outputTypeId, amt));
        rt.output = { typeId: m2.outputTypeId, count: amt, outCount: oc };
      } catch (e) {
        rt.output = null;
      }
    };

    if (!outPhys) {
      if (rt.output && rt.output.count) {
        this._consumeMatrix(container, layout, network, dim, Math.ceil(rt.output.count / (rt.output.outCount || 1)));
      }
      renderOut();
      return true;
    }

    if (outPhys.typeId !== outType || (rt.output && outPhys.amount > rt.output.count)) {
      if (!isUiItem(outPhys.typeId) && !this._isDisplayItem(outPhys)) {
        this._returnToNetworkOrDrop(outPhys, network, dim, container, outSlot, dropPos);
      } else {
        try {
          container.setItem(outSlot, undefined);
        } catch (e) {}
      }
      renderOut();
      return true;
    }

    const expected = rt.output && rt.output.count ? rt.output.count : 0;
    if (outPhys.amount < expected) {
      // Partial take (right-click) or full take — consume that many crafts.
      this._consumeMatrix(container, layout, network, dim, Math.ceil((expected - outPhys.amount) / outCount));
      renderOut();
      return true;
    }
    if (outPhys.amount !== this._craftableDisplay(matrixItems, match).amt) {
      renderOut();
      return true;
    }
    rt.output = { typeId: outType, count: outPhys.amount, outCount };
    return false;
  }

  /** Output-slot display amount: outCount x the crafts the matrix can sustain,
   *  capped to the item's stack limit so it's always an integer craft count. */
  _craftableDisplay(mi, m2) {
    const oc = m2.outputCount || 1;
    const filled = mi.filter(Boolean);
    let cap = 64;
    try { cap = Math.min(64, new this.ItemStack(m2.outputTypeId, 1).maxAmount || 64); } catch (e) {}
    const dispCrafts = Math.min(Math.min(...filled.map((it) => it.amount)), Math.max(1, Math.floor(cap / oc)));
    return { amt: oc * dispCrafts, oc };
  }

  /** Consume the crafting matrix's inputs for `crafts` batches: counts each
      matrix stack against the recipe requirement, then deletes what was
      used. Anything left over stays for the next craft. */
  _consumeMatrix(container, layout, network, dim, crafts) {
    for (const slot of layout.matrix) {
      const item = container.getItem(slot);
      if (!item) continue;
      const typeId = item.typeId;
      try {
        if (item.amount <= crafts) {
          container.setItem(slot, undefined);
        } else {
          const next = item.clone();
          next.amount = item.amount - crafts;
          container.setItem(slot, next);
        }
      } catch (e) {}
      // Auto-refill this slot from the network by the same amount.
      if (network && network.active && crafts > 0) {
        const ext = this.networkManager.extractByTypeId(network, dim, typeId, crafts);
        for (const ent of ext.items || []) {
          try {
            const refill = deserializeItem(ent.item, ent.count, this.ItemStack, this.EnchantmentTypes);
            const cur = container.getItem(slot);
            const refillSig = getItemSignature(ent.item);
            const curSig = cur ? this._sigOf(cur) : null;
            if (!cur) {
              container.setItem(slot, refill);
            } else if (cur.typeId === typeId && curSig === refillSig && cur.amount + refill.amount <= (cur.maxAmount || 64)) {
              const merged = cur.clone();
              merged.amount = cur.amount + refill.amount;
              container.setItem(slot, merged);
            } else {
              this.networkManager.insertSerializedItem(network, dim, ent.item, ent.count, this.ItemStack, this.EnchantmentTypes);
            }
          } catch (e) {}
        }
      }
    }
  }

  /** Return every item in the crafting matrix to the network (dropping at the
      block if the network can't take it). Used before refilling a recipe. */
  _clearMatrix(container, layout, network, dim, blockPos) {
    for (const slot of layout.matrix) {
      const item = container.getItem(slot);
      if (!item) continue;
      try {
        container.setItem(slot, undefined);
      } catch (e) {}
      if (isUiItem(item.typeId) || this._isDisplayItem(item)) continue;
      if (network && network.active) {
        const res = this.networkManager.insertSerializedItem(
          network, dim, this._serializeClean(item), item.amount, this.ItemStack, this.EnchantmentTypes
        );
        if (res.remaining > 0) {
          try {
            const leftover = deserializeItem(this._serializeClean(item), res.remaining, this.ItemStack, this.EnchantmentTypes);
            dim.spawnItem(leftover, { x: blockPos.x + 0.5, y: blockPos.y + 1, z: blockPos.z + 0.5 });
          } catch (e) {}
        }
      } else {
        try {
          dim.spawnItem(this._stripDisplayLore(item.clone()), { x: blockPos.x + 0.5, y: blockPos.y + 1, z: blockPos.z + 0.5 });
        } catch (e) {}
      }
    }
  }

  /** Remove `item` from `slot` and push it into the network; anything that
      won't fit is spawned as a world drop at `dropPos` so it's never voided. */
  _returnToNetworkOrDrop(item, network, dim, container, slot, dropPos) {
    if (!item) return;
    try {
      container.setItem(slot, undefined);
    } catch (e) {}
    if (network && network.active) {
      const res = this.networkManager.insertSerializedItem(
        network, dim, this._serializeClean(item), item.amount, this.ItemStack, this.EnchantmentTypes
      );
      if (res.remaining > 0 && dropPos) {
        try {
          const leftover = deserializeItem(this._serializeClean(item), res.remaining, this.ItemStack, this.EnchantmentTypes);
          dim.spawnItem(leftover, dropPos);
        } catch (e) {}
      }
    } else if (dropPos) {
      try {
        dim.spawnItem(this._stripDisplayLore(item.clone()), dropPos);
      } catch (e) {}
    }
  }

  // ---------- search ----------

  _openSearch(entity, dim, blockPos, key, state, network) {
    const rt = this._runtimeFor(entity.id);
    const player = this._nearestPlayer(dim, blockPos, 8);
    if (!player) return;
    rt.busy = true;
    (async () => {
      try {
        // Lazy import keeps this module loadable under the Node test harness
        // (engine modules never import @minecraft/* directly).
        const { ModalFormData } = await import("@minecraft/server-ui");
        await this._forceCloseScreen(entity);
        const form = new ModalFormData()
          .title("Search Network")
          .textField("Item name or id (empty = show all)", state.query || "", { defaultValue: state.query || "" });
        const res = await form.show(player);
        if (!res.canceled) {
          state.query = (res.formValues && res.formValues[0]) || "";
          state.scroll = 0;
          this.saveState(key, state);
        }
      } catch (e) {
        this._log(`search form failed: ${e?.message || e}`, true);
      } finally {
        rt.busy = false;
        rt.forceRefresh = true;
      }
    })();
  }

  /** Close the open container screen bound to this entity by teleporting it
      far away for a few ticks, then back. Returns a promise that resolves
      once the entity is home again (call before opening a UI form). */
  _forceCloseScreen(entity) {
    // Teleporting the entity far away for a few ticks closes any open
    // container screen bound to it (same trick ASN uses for its search form).
    const og = { x: entity.location.x, y: entity.location.y, z: entity.location.z };
    try {
      entity.teleport({ x: og.x, y: og.y + 99, z: og.z });
    } catch (e) {}
    return new Promise((resolve) => {
      // Re-teleport back after ~4 ticks via system.runTimeout wired in start().
      this._afterTicks(entity.dimension, 4, () => {
        try {
          entity.teleport(og);
        } catch (e) {}
        resolve();
      });
    });
  }

  /** Run `fn` after `ticks` server ticks — wraps the captured system handle
      (runTimeout) with a scan-loop fallback when it isn't wired yet. */
  _afterTicks(dim, ticks, fn) {
    // Lazily captured in start() — the engine owns the only runInterval.
    if (this._system) {
      this._system.runTimeout(fn, ticks);
    } else {
      // Fallback: no system handle; run on the next scan via timeout chain.
      fn();
    }
  }

  // ---------- recipe book ----------

  _openRecipeBook(entity, dim, blockPos, key, state, network, container, layout) {
    const rt = this._runtimeFor(entity.id);
    const player = this._nearestPlayer(dim, blockPos, 8);
    if (!player) return;
    rt.busy = true;
    (async () => {
      try {
        const { ActionFormData } = await import("@minecraft/server-ui");
        await this._forceCloseScreen(entity);

        const avail = this._networkItemCounts(network, dim);
        // Items already sitting in the matrix count as available — filling
        // deposits them back into the network first anyway.
        for (const slot of layout.matrix) {
          const it = container.getItem(slot);
          if (it && !isUiItem(it.typeId) && !this._isDisplayItem(it)) {
            avail.set(it.typeId, (avail.get(it.typeId) || 0) + it.amount);
          }
        }

        let customRecipes = [];
        try {
          customRecipes = this.store.get(CUSTOM_RECIPES_KEY) || [];
        } catch (e) {}
        const recipes = listCraftableRecipes(avail, customRecipes).filter((r) =>
          this._itemTypeKnown(r.outputTypeId)
        );

        if (!recipes.length) {
          try {
            player.sendMessage("§e[RS] No craftable recipes from current network contents.");
          } catch (e) {}
          return;
        }

        const shown = recipes.slice(0, 60);
        const form = new ActionFormData()
          .title("Recipe Book")
          .body(
            `§7${recipes.length} recipe(s) craftable from network items.` +
              (recipes.length > shown.length ? `\n§8Showing first ${shown.length}.` : "\nPick one to fill the crafting grid.")
          );
        for (const r of shown) {
          form.button(
            `${r.outputCount}x ${prettyId(r.outputTypeId)}`,
            this.iconResolver ? this.iconResolver.resolve(r.outputTypeId) : undefined
          );
        }
        const res = await form.show(player);
        if (res.canceled || res.selection === undefined) return;
        const recipe = shown[res.selection];
        if (!recipe) return;

        const placed = this._fillMatrixFromRecipe(container, layout, network, dim, blockPos, recipe, rt);
        if (placed === 0) {
          try {
            player.sendMessage("§c[RS] Could not pull ingredients from the network.");
          } catch (e) {}
        }
      } catch (e) {
        this._log(`recipe book failed: ${e?.message || e}`, true);
      } finally {
        rt.busy = false;
        rt.forceRefresh = true;
      }
    })();
  }

  /** Snapshot of total item counts on the network, keyed by typeId — used to
      mark which encoded patterns are currently craftable. */
  _networkItemCounts(network, dim) {
    const avail = new Map();
    if (network && network.active) {
      try {
        for (const e of this.networkManager.listItems(network, dim) || []) {
          if (e.item && e.item.typeId) {
            avail.set(e.item.typeId, (avail.get(e.item.typeId) || 0) + (e.count || 0));
          }
        }
      } catch (e) {}
    }
    return avail;
  }

  /** Pull a recipe's inputs out of the network and place them into the
      crafting matrix slots (JEM "fill" behavior). Clears the matrix first;
      returns how many cells got filled. */
  _fillMatrixFromRecipe(container, layout, network, dim, blockPos, recipe, rt) {
    if (!network || !network.active || !recipe || !recipe.grid) return 0;
    // Return whatever is in the matrix to the network, then fill the recipe.
    this._clearMatrix(container, layout, network, dim, blockPos);
    let placed = 0;
    for (let i = 0; i < layout.matrix.length && i < recipe.grid.length; i++) {
      const typeId = recipe.grid[i];
      if (!typeId) continue;
      const pull = this.networkManager.extractByTypeId(network, dim, typeId, 1);
      if (pull.extracted <= 0 || !pull.items.length) continue;
      try {
        const stack = deserializeItem(pull.items[0].item, 1, this.ItemStack, this.EnchantmentTypes);
        container.setItem(layout.matrix[i], stack);
        placed++;
      } catch (e) {
        // Couldn't materialize the item — put it back.
        try {
          this.networkManager.insertSerializedItem(network, dim, pull.items[0].item, 1, this.ItemStack, this.EnchantmentTypes);
        } catch (e2) {}
      }
    }
    // Sync the matrix snapshot so the shift-click guard doesn't sweep the
    // programmatic fill back into the network on the next scan.
    if (rt) {
      rt.prevMatrix = layout.matrix.map((s) => Boolean(container.getItem(s)));
    }
    return placed;
  }

  // ---------- craft requests (encoded patterns) ----------

  _openCraftRequests(entity, dim, blockPos, network) {
    const rt = this._runtimeFor(entity.id);
    const player = this._nearestPlayer(dim, blockPos, 8);
    if (!player) return;
    if (this.permissionCheck && !this.permissionCheck(player, "autocrafting", network)) {
      try {
        player.sendMessage("§c[RS] You don't have permission to autocraft on this network.");
      } catch (e) {}
      return;
    }
    rt.busy = true;
    (async () => {
      try {
        const { ActionFormData, ModalFormData } = await import("@minecraft/server-ui");
        await this._forceCloseScreen(entity);

        let patterns = [];
        try {
          patterns = this.store.get(CUSTOM_RECIPES_KEY) || [];
        } catch (e) {}
        if (!patterns.length) {
          try {
            player.sendMessage("§e[RS] No encoded patterns — use a Pattern Terminal to encode recipes.");
          } catch (e) {}
          return;
        }

        const avail = this._networkItemCounts(network, dim);
        const craftable = (r) => {
          for (const ing of r.inputs || []) {
            if ((avail.get(ing.typeId) || 0) < (ing.count || 1)) return false;
          }
          return true;
        };
        const sorted = [...patterns].sort((a, b) =>
          Number(craftable(b)) - Number(craftable(a)) ||
          String(a.outputTypeId).localeCompare(String(b.outputTypeId))
        );

        const form = new ActionFormData()
          .title("Request Craft")
          .body("§7Encoded patterns. §aGreen§7 = craftable now, §8gray§7 = missing ingredients.");
        for (const r of sorted) {
          const ok = craftable(r);
          form.button(
            `${ok ? "§a" : "§8"}${r.outputCount || 1}x ${prettyId(r.outputTypeId)}`,
            this.iconResolver ? this.iconResolver.resolve(r.outputTypeId) : undefined
          );
        }
        const res = await form.show(player);
        if (res.canceled || res.selection === undefined) return;
        const recipe = sorted[res.selection];
        if (!recipe) return;

        const amt = new ModalFormData()
          .title(`Craft: ${prettyId(recipe.outputTypeId)}`)
          .textField("How many to craft?", "e.g. 1", { defaultValue: String(recipe.outputCount || 1) });
        const aRes = await amt.show(player);
        if (aRes.canceled || !aRes.formValues) return;
        const wanted = Math.max(1, Math.floor(Number(aRes.formValues[0]) || 1));

        this._craftFromPattern(player, network, dim, recipe, wanted);
      } catch (e) {
        this._log(`craft request failed: ${e?.message || e}`, true);
      } finally {
        rt.busy = false;
        rt.forceRefresh = true;
      }
    })();
  }

  /** Instant-craft an encoded pattern straight from network storage into the
      player's inventory: validates ingredients, extracts them, then gives
      `wanted` batches of the output. */
  _craftFromPattern(player, network, dim, recipe, wanted) {
    if (!network || !network.active) {
      player.sendMessage("§c[RS] Network is offline.");
      return;
    }
    const outCount = Math.max(1, Number(recipe.outputCount) || 1);
    const crafts = Math.min(64, Math.ceil(wanted / outCount));

    // Pull every ingredient for `crafts` crafts; roll back on any shortfall.
    const pulled = [];
    let ok = true;
    for (const ing of recipe.inputs || []) {
      const need = Math.max(1, Number(ing.count) || 1) * crafts;
      const pull = this.networkManager.extractByTypeId(network, dim, ing.typeId, need);
      if (pull.extracted < need) {
        ok = false;
      }
      for (const e of pull.items || []) pulled.push(e);
      if (!ok) break;
    }

    if (!ok) {
      for (const e of pulled) {
        try {
          this.networkManager.insertSerializedItem(network, dim, e.item, e.count, this.ItemStack, this.EnchantmentTypes);
        } catch (e2) {}
      }
      player.sendMessage(`§c[RS] Not enough ingredients for ${wanted}x ${prettyId(recipe.outputTypeId)}.`);
      return;
    }

    let produced = 0;
    try {
      const stacks = buildItemStacks({ typeId: recipe.outputTypeId }, crafts * outCount, this.ItemStack, this.EnchantmentTypes);
      produced = this._giveToPlayer(player, stacks, dim);
    } catch (e) {
      // Output item can't be materialized — refund the ingredients.
      for (const e of pulled) {
        try {
          this.networkManager.insertSerializedItem(network, dim, e.item, e.count, this.ItemStack, this.EnchantmentTypes);
        } catch (e2) {}
      }
      player.sendMessage(`§c[RS] Could not create ${prettyId(recipe.outputTypeId)}.`);
      return;
    }

    const unmade = crafts * outCount - produced;
    if (unmade > 0) {
      // Player inventory full: return the excess ingredients for unmade crafts.
      const excessCrafts = Math.floor(unmade / outCount);
      if (excessCrafts > 0) {
        for (const ing of recipe.inputs || []) {
          const give = (Math.max(1, Number(ing.count) || 1)) * excessCrafts;
          try {
            this.networkManager.insertSerializedItem(network, dim, { typeId: ing.typeId }, give, this.ItemStack, this.EnchantmentTypes);
          } catch (e) {}
        }
      }
      player.sendMessage(`§e[RS] Inventory full — crafted ${produced}x, ingredients for the rest returned.`);
    } else {
      player.sendMessage(`§a[RS] Crafted ${produced}x ${prettyId(recipe.outputTypeId)}.`);
    }
  }

  /** Give item stacks to a player — fills their inventory, drops overflow at
      their feet. Returns how many items were delivered. */
  _giveToPlayer(player, stacks, dim) {
    let given = 0;
    const inv = player.getComponent("minecraft:inventory")?.container;
    for (const st of stacks) {
      const amt = st.amount;
      if (inv) {
        try {
          const rem = inv.addItem(st);
          given += amt - (rem ? rem.amount : 0);
          if (rem) {
            try {
              dim.spawnItem(rem, { x: player.location.x, y: player.location.y + 0.5, z: player.location.z });
            } catch (e) {}
          }
          continue;
        } catch (e) {}
      }
      try {
        dim.spawnItem(st, { x: player.location.x, y: player.location.y + 0.5, z: player.location.z });
        given += amt;
      } catch (e) {}
    }
    return given;
  }

  // ---------- deposit all ----------

  _depositAll(dim, blockPos, network) {
    if (!network || !network.active) return;
    let players = [];
    try {
      players = dim.getPlayers({
        location: { x: blockPos.x + 0.5, y: blockPos.y + 0.5, z: blockPos.z + 0.5 },
        maxDistance: 6,
      });
    } catch (e) {
      return;
    }
    for (const player of players) {
      try {
        const inv = player.getComponent("minecraft:inventory");
        const pc = inv && inv.container;
        if (!pc) continue;
        for (let i = 0; i < pc.size; i++) {
          const item = pc.getItem(i);
          if (!item || isUiItem(item.typeId) || this._isDisplayItem(item)) continue;
          const serialized = this._serializeClean(item);
          const res = this.networkManager.insertSerializedItem(
            network, dim, serialized, item.amount, this.ItemStack, this.EnchantmentTypes
          );
          if (res.inserted >= item.amount) {
            pc.setItem(i, undefined);
          } else if (res.inserted > 0) {
            const leftover = item.clone();
            leftover.amount = res.remaining;
            pc.setItem(i, leftover);
          }
        }
      } catch (e) {}
    }
  }

  // ---------- wireless terminals ----------

  /**
   * Wireless Grid / Wireless Crafting Grid: the entity follows the owning
   * player instead of sitting inside a terminal block. Its `rs:wireless`
   * dynamic property holds the bound controller's posKey; `rs:owner` holds
   * the owning player's id. Everything else (views, controls, crafting) is
   * identical to a block-anchored terminal.
   */
  scanWirelessEntity(entity, dim) {
    const ownerId = entity.getDynamicProperty("rs:owner") || "";
    const anchorKey = entity.getDynamicProperty("rs:wireless") || "";
    const layout = entity.typeId === "rs:crafting_grid_ui" ? CRAFTING_LAYOUT : GRID_LAYOUT;
    const loc = entity.location;
    const blockPos = {
      x: Math.floor(loc.x),
      y: Math.floor(loc.y),
      z: Math.floor(loc.z),
    };
    const key = `wireless:${ownerId || entity.id}`;

    // Owner must exist nearby and still hold a bound item — otherwise the
    // terminal is orphaned: reabsorb real contents and remove it.
    let owner = null;
    try {
      const players = dim.getPlayers({ location: loc, maxDistance: 24 });
      owner = (players || []).find((p) => p.id === ownerId) || null;
    } catch (e) {}
    if (!owner || !anchorKey.includes("|")) {
      this._drainWirelessContents(entity, dim, loc, owner);
      try {
        entity.remove();
      } catch (e) {}
      this.runtime.delete(entity.id);
      this.deleteState(key);
      return;
    }

    const inv = entity.getComponent("minecraft:inventory");
    const container = inv && inv.container;
    if (!container) return;

    const wantedTitle = layout.crafting ? "Crafting Grid" : "Grid";
    try {
      if (entity.nameTag !== wantedTitle) entity.nameTag = wantedTitle;
    } catch (e) {}

    const rt = this._runtimeFor(entity.id);
    rt.tick += 1;
    rt.posTag = `wireless:${owner.name || ownerId}`;

    // Network resolves through the bound controller anchor. The player and
    // the controller may be in different dimensions — discover there.
    let network = null;
    try {
      const anchor = parsePosKey(anchorKey);
      let anchorDim = anchor.dimensionId === dim.id ? dim : null;
      if (!anchorDim && this._world) {
        try {
          anchorDim = this._world.getDimension(anchor.dimensionId);
        } catch (e) {
          anchorDim = null;
        }
      }
      if (anchorDim) {
        network = this._getNetwork(anchorDim, anchor.location, rt, rt.tick * SCAN_INTERVAL);
      }
    } catch (e) {
      network = null;
    }
    const active = network && network.active;
    const state = rt.state || (rt.state = this.getState(key));
    const dropPos = { x: loc.x, y: loc.y + 0.4, z: loc.z };

    let handled = false;

    const clicks = this._repairControls(container, layout, rt, dim, dropPos, active, network, entity);
    for (const click of clicks) {
      handled = true;
      if (click === "prev") {
        state.scroll = Math.max(0, state.scroll - layout.pageSize);
      } else if (click === "next") {
        state.scroll += layout.pageSize;
      } else if (click === "sortMode") {
        state.sortMode = state.sortMode === "count" ? "name" : state.sortMode === "name" ? "id" : "count";
      } else if (click === "sortDir") {
        state.sortDir = state.sortDir === "desc" ? "asc" : "desc";
      } else if (click === "depositAll") {
        this._depositAll(dim, blockPos, network);
      } else if (click === "takeAmount") {
        const i = STACK_SIZES.indexOf(state.stackSize);
        state.stackSize = STACK_SIZES[(i + 1) % STACK_SIZES.length];
      } else if (click === "search") {
        this._openSearch(entity, dim, blockPos, key, state, network);
        return;
      } else if (click === "clearMatrix" && layout.crafting) {
        this._clearMatrix(container, layout, network, dim, blockPos);
      } else if (click === "clearEditor" && layout.patternUi) {
        this._clearPatternEditor(container, layout, network, dim, blockPos, state);
      } else if (click === "fuzzy" && layout.patternUi) {
        state.patternFuzzy = !state.patternFuzzy;
        rt.forceRefresh = true;
      } else if (click === "searchClear" && layout.patternUi) {
        state.query = null;
        rt.forceRefresh = true;
      } else if (click === "create" && layout.patternUi) {
        const mode = state.patternMode || "crafting";
        if (mode === "crafting") {
          this._encodeFromMatrix(container, layout, network, dim, entity, blockPos, state);
        } else if (mode === "stonecutter") {
          this._encodeStonecutter(container, layout, network, dim, entity, blockPos, state);
        } else {
          this._encodeProcessing(container, layout, network, dim, blockPos, state);
        }
      } else if (click && click.startsWith("type:") && layout.patternUi) {
        const mode = click.slice(5);
        if (PATTERN_TYPES.indexOf(mode) >= 0 && (state.patternMode || "crafting") !== mode) {
          state.patternMode = mode;
          this._purgePatternEditor(container, layout, rt, network, dim, blockPos, state);
          rt.forceRefresh = true;
        }
      } else if (click === "recipeBook" && layout.crafting) {
        if (state.view === "confirm") state.confirm = null;
        state.view = state.view === "recipes" ? "storage" : "recipes";
        state.scroll = 0;
        handled = true;
        rt.forceRefresh = true;
      } else if (click === "craftRequests") {
        const next = state.view === "requests" ? "storage" : "requests";
        if (next === "requests" && this.permissionCheck) {
          const player = this._nearestPlayer(dim, blockPos, 8);
          if (player && !this.permissionCheck(player, "autocrafting", network)) {
            try {
              player.sendMessage("§c[RS] You don't have permission to autocraft on this network.");
            } catch (e) {}
            continue;
          }
        }
        if (next !== "confirm") state.confirm = null;
        state.view = next;
        state.scroll = 0;
        handled = true;
        rt.forceRefresh = true;
      }
    }
    if (clicks.length) this.saveState(key, state);

    if (state.view === "recipes" || state.view === "requests" || state.view === "confirm") {
      handled = this._scanSelectView(entity, container, layout, network, dim, state, rt, dropPos) || handled;
    } else {
      handled = this._scanItemView(entity, container, layout, network, dim, state, rt, dropPos) || handled;
    }
    if (handled) this.saveState(key, state);

    if (!rt.handledSlots || rt.handledSlotsBlock !== "wireless") {
      const s = new Set(layout.storage);
      for (const v of Object.values(layout.controls)) s.add(v);
      for (const v of layout.matrix) s.add(v);
      for (const v of [layout.output, layout.clear, layout.arrow]) if (v >= 0) s.add(v);
      rt.handledSlots = s;
      rt.handledSlotsBlock = "wireless";
    }
    for (let slot = 0; slot < container.size; slot++) {
      if (rt.handledSlots.has(slot)) continue;
      const phys = container.getItem(slot);
      if (!phys) continue;
      if (isUiItem(phys.typeId)) {
        try {
          container.setItem(slot, undefined);
        } catch (e) {}
        continue;
      }
      if (this._isDisplayItem(phys)) {
        if (this._returnDisplay(container, slot, phys, network, dim, entity, active, rt)) handled = true;
        continue;
      }
      if (this._depositStack(container, slot, phys, network, dim, entity, active)) handled = true;
    }

    if (layout.crafting) {
      if (this._scanCrafting(container, layout, network, dim, rt, dropPos)) handled = true;
    }

    const doPoll = rt.tick % REVISION_INTERVAL === 0;
    if (rt.forceRefresh || handled || doPoll) {
      if (state.view === "recipes" || state.view === "requests" || state.view === "confirm") {
        this._refreshSelectView(entity, container, layout, network, dim, state, rt, active);
      } else {
        this._refreshDisplay(entity, container, layout, network, dim, state, rt, active);
      }
    }

    if (rt.tick % 4 === 0) this._confiscateUiItems(dim, blockPos);
  }

  /**
   * Reabsorb every real item in a wireless entity's container into its bound
   * network; leftovers go to the owner or drop at the entity.
   */
  _drainWirelessContents(entity, dim, loc, owner) {
    const inv = entity.getComponent("minecraft:inventory");
    const container = inv && inv.container;
    if (!container) return;
    const anchorKey = (() => {
      try {
        return entity.getDynamicProperty("rs:wireless") || "";
      } catch (e) {
        return "";
      }
    })();
    let network = null;
    try {
      const anchor = parsePosKey(anchorKey);
      const anchorDim = anchor.dimensionId === dim.id
        ? dim
        : this._world ? this._world.getDimension(anchor.dimensionId) : null;
      if (anchorDim) network = discoverNetwork(anchorDim, anchor.location);
    } catch (e) {
      network = null;
    }
    const active = network && network.active;
    const dropPos = owner
      ? { x: owner.location.x, y: owner.location.y + 0.5, z: owner.location.z }
      : { x: loc.x, y: loc.y + 0.5, z: loc.z };
    for (let i = 0; i < container.size; i++) {
      const item = container.getItem(i);
      if (!item || isUiItem(item.typeId) || this._isDisplayItem(item)) continue;
      let remaining = item.amount;
      if (active) {
        const res = this.networkManager.insertSerializedItem(
          network, dim, this._serializeClean(item), item.amount, this.ItemStack, this.EnchantmentTypes
        );
        remaining = res.remaining;
      }
      if (remaining > 0) {
        try {
          const leftover = deserializeItem(
            this._serializeClean(item), remaining, this.ItemStack, this.EnchantmentTypes
          );
          dim.spawnItem(leftover, dropPos);
        } catch (e) {}
      }
      try {
        container.setItem(i, undefined);
      } catch (e) {}
    }
  }

  /** Public: remove a wireless terminal entity, draining real contents first. */
  removeWireless(entity) {
    if (!entity) return;
    try {
      const loc = entity.location;
      const ownerId = entity.getDynamicProperty("rs:owner") || "";
      let owner = null;
      try {
        owner = entity.dimension.getPlayers({ location: loc, maxDistance: 24 })
          .find((p) => p.id === ownerId) || null;
      } catch (e) {}
      this._drainWirelessContents(entity, entity.dimension, loc, owner);
      entity.remove();
      this.runtime.delete(entity.id);
      this.deleteState(`wireless:${ownerId || entity.id}`);
    } catch (e) {}
  }

  // ---------- disk drive ----------

  /** Disk Drive scan: the 8 bays hold REAL disk items (not display fakes) —
      watches for inserts/removals and mirrors them into the persisted drive
      slot table so networkManager always sees live contents. */
  scanDiskDrive(entity, container, blockPos, key, dim) {
    // The drive remembers which record owned each slot (saved every scan). A
    // disk whose rs:disk_id was stripped (entity-inventory round-trip, chunk
    // reload) gets its own record re-stamped instead of gambling on orphan
    // recovery picking the right record.
    let prevSlots = null;
    try {
      prevSlots = this.networkManager.getDriveSlots(key);
    } catch (e) {}
    const slots = [];
    for (let i = 0; i < 8; i++) {
      const item = container.getItem(i);
      if (!item) {
        slots.push(null);
        continue;
      }
      if (!isAnyDiskType(item.typeId)) {
        if (!isUiItem(item.typeId) && !this._isDisplayItem(item)) {
          try {
            dim.spawnItem(this._stripDisplayLore(item.clone()), { x: blockPos.x + 0.5, y: blockPos.y + 1, z: blockPos.z + 0.5 });
          } catch (e) {}
          const p = this._nearestPlayer(dim, blockPos, 10);
          if (p) {
            try { p.sendMessage(`§e[RS] Ejected ${item.typeId} from drive — only storage disk items (rs:*_storage_disk) fit in bays.`); } catch (e) {}
          }
        }
        try {
          container.setItem(i, undefined);
        } catch (e) {}
        slots.push(null);
        continue;
      }
      const hadId = typeof item.getDynamicProperty("rs:disk_id") === "string";
      if (!hadId && prevSlots && prevSlots[i]
        && prevSlots[i].typeId === item.typeId && typeof prevSlots[i].diskId === "string") {
        const remembered = prevSlots[i].diskId;
        const claimedElsewhere = prevSlots.some((p, j) => j !== i && p && p.diskId === remembered);
        if (!claimedElsewhere) {
          try {
            item.setDynamicProperty("rs:disk_id", remembered);
            this._log(`drive ${key}: re-linked slot ${i} disk to ${remembered}`);
          } catch (e) {}
        }
      }
      // The id lives on a getItem() copy — without writing it back, every scan
      // mints a new diskId and deposits scatter into orphan records.
      const mounted = this.networkManager.getMountedDiskIds
        ? this.networkManager.getMountedDiskIds()
        : null;
      // Capture the stored lore BEFORE identityForNewDisk refreshes this
      // copy's lore in place (getItem returns a copy — lore updates there are
      // no-ops unless we write the item back).
      let loreBefore = [];
      try { loreBefore = item.getLore() || []; } catch (e) {}
      const identity = this.diskManager.identityForNewDisk(item, mounted);
      if (identity && !hadId) {
        try {
          container.setItem(i, item);
        } catch (e) {}
      }
      if (identity) {
        let loreNow = [];
        try { loreNow = item.getLore() || []; } catch (e) {}
        if (loreNow[0] !== loreBefore[0] || loreNow[1] !== loreBefore[1]) {
          try { container.setItem(i, item); } catch (e) {}
        }
      }
      slots.push(identity ? { typeId: item.typeId, diskId: identity.diskId } : null);
    }
    try {
      this.networkManager.saveDriveSlots(key, slots);
    } catch (e) {}

    let totalUsed = 0;
    let totalCap = 0;
    let count = 0;
    for (const entry of slots) {
      if (!entry) continue;
      const spec = getDiskSpec(entry.typeId);
      if (!spec) continue;
      count += 1;
      totalUsed += this.diskManager.getUsedAmount(entry.diskId);
      totalCap += spec.creative ? 0 : spec.capacity;
    }
    const info = container.getItem(8);
    const wanted = `§6${count}/8 disks — ${compactCount(totalUsed)} used`;
    if (!info || info.typeId !== UI_ITEMS.DRIVE_INFO || info.nameTag !== wanted) {
      try {
        const stack = this._controlStack(UI_ITEMS.DRIVE_INFO, wanted);
        container.setItem(8, stack);
      } catch (e) {}
    }
    // Slot 23 backs the clipped capacity bar in drive_content: durability
    // current_amount = fill * 70, so damage = 70 - fill*70.
    const fill = totalCap > 0 ? Math.min(1, totalUsed / totalCap) : count > 0 ? 1 : 0;
    const wantDamage = Math.max(0, Math.min(70, Math.round(70 - fill * 70)));
    const bar = container.getItem(23);
    let barDamage = -1;
    try {
      const dur = bar && bar.getComponent("minecraft:durability");
      if (dur) barDamage = dur.damage;
    } catch (e) {}
    if (!bar || bar.typeId !== UI_ITEMS.DRIVE_INFO || bar.nameTag !== wanted || barDamage !== wantDamage) {
      try {
        const stack = this._controlStack(UI_ITEMS.DRIVE_INFO, wanted);
        const dur = stack.getComponent("minecraft:durability");
        if (dur) dur.damage = wantDamage;
        container.setItem(23, stack);
      } catch (e) {}
    }
  }

  // ---------- autocrafter manager / autocrafting monitor ----------
  // Ports of tatuto's manager/monitor screens: collection-slot encoding —
  // invisible rs:gui_* marker items carry state in nameTag/lore/durability,
  // a missing expected control item means "clicked".

  /** Pad a nameTag to a fixed byte length (his padBytes) — normalizes
      #hover_text width so bound labels don't wrap. */
  _padBytes(s, n) {
    s = String(s);
    return s.length >= n ? s.slice(0, n) : s + " ".repeat(n - s.length);
  }

  /** Build an rs:gui_* marker item: optional nameTag (=> label text),
      lore (=> hover tooltip), and damage (=> state encoding). */
  _guiStack(typeId, nameTag, damage = 0, lore = null) {
    const it = new this.ItemStack(typeId, 1);
    if (nameTag != null) {
      try { it.nameTag = nameTag; } catch (e) {}
    }
    if (lore && lore.length) {
      try { it.setLore(lore); } catch (e) {}
    }
    if (damage > 0) {
      try {
        const d = it.getComponent("minecraft:durability");
        if (d) d.damage = damage;
      } catch (e) {}
    }
    return it;
  }

  _mgrPref(player, prop, options) {
    let v = null;
    try { v = player ? player.getDynamicProperty(prop) : null; } catch (e) {}
    return options.includes(v) ? v : options[0];
  }

  _setMgrPref(player, prop, value) {
    try { if (player) player.setDynamicProperty(prop, value); } catch (e) {}
  }

  /** Live container of a crafter's UI entity (spawned lazily — the entity is
      the crafter's real pattern storage, mirrored into cfg by its scan). */
  _crafterContainer(dim, crafterLoc) {
    const k = posKey(dim.id, crafterLoc);
    const cache = this._crafterContCache ?? (this._crafterContCache = new Map());
    const hit = cache.get(k);
    if (hit) {
      try {
        if (hit.cont && hit.cont.size >= 9 && hit.ent.isValid) return hit.cont;
      } catch (e) {}
      cache.delete(k);
    }
    const ent = this.ensureEntity(dim, crafterLoc, RS_CRAFTER_ENTITY, "rs:crafter");
    const inv = ent && ent.getComponent("minecraft:inventory")?.container;
    if (inv) cache.set(k, { ent, cont: inv });
    return inv || null;
  }

  /** Name shown for a manager crafter group: the machine the crafter faces
      (chained crafters resolve through the chain root). */
  _autocrafterName(dim, block, cfg) {
    try {
      const off = getDeviceTargetOffset(block, cfg.direction);
      if (!off) return "Autocrafter";
      const m = dim.getBlock({ x: block.location.x + off.x, y: block.location.y + off.y, z: block.location.z + off.z });
      if (m && m.typeId && m.typeId !== "rs:crafter" && m.typeId !== "minecraft:air") {
        return prettyId(m.typeId.replace(/^minecraft:lit_/, "minecraft:"));
      }
    } catch (e) {}
    return "Autocrafter";
  }

  /** Build the manager's line list (his managerLines): group network
      crafters by faced-machine name -> name header rows + 9-cell pattern
      rows, filtered by view mode + search query. */
  _managerLines(network, player, dim) {
    const view = this._mgrPref(player, "rs:am_view", MGR_VIEWS);
    const mode = this._mgrPref(player, "rs:am_search", MGR_SEARCHES);
    let query = "";
    try { query = String((player && player.getDynamicProperty("rs:am_query")) || "").trim().toLowerCase(); } catch (e) {}
    const found = [];
    for (const node of network.crafters || []) {
      const cfg = this.deviceRegistry ? this.deviceRegistry.getConfig(node.key, "rs:crafter") : { patterns: [] };
      const cont = this._crafterContainer(dim, node.location);
      found.push({
        key: node.key,
        name: this._autocrafterName(dim, node.block, cfg),
        loc: node.location,
        cfg,
        cont,
        hidden: cfg.hidden === true,
      });
    }
    const byPos = (a, b) => a.loc.x - b.loc.x || a.loc.y - b.loc.y || a.loc.z - b.loc.z;
    const groups = new Map();
    for (const f of found.sort(byPos)) {
      const g = groups.get(f.name);
      if (g) g.push(f); else groups.set(f.name, [f]);
    }
    const hit = (typeId) => typeId && (String(typeId).toLowerCase().includes(query) || prettyId(typeId).toLowerCase().includes(query));
    const lines = [];
    for (const name of [...groups.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
      const slots = [];
      const nameHit = name.toLowerCase().includes(query);
      for (const f of groups.get(name)) {
        let full = true;
        try {
          for (let i = 0; i < 9; i++) if (!f.cont || !f.cont.getItem(i)) { full = false; break; }
        } catch (e) { full = false; }
        if (view === "visible" ? f.hidden : view === "not_full" ? full : false) continue;
        for (let i = 0; i < 9; i++) {
          if (query) {
            let p = null;
            try {
              const it = f.cont && f.cont.getItem(i);
              p = it ? JSON.parse(it.getDynamicProperty("rs:pattern_data") || "null") : null;
            } catch (e) {}
            const inOk = p && (p.inputs || []).some((ing) => hit(ing.typeId || ing));
            const outOk = p && hit(p.out);
            const ok = mode === "all" ? (nameHit || inOk || outOk)
              : mode === "pattern_inputs" ? !!inOk
              : mode === "pattern_outputs" ? !!outOk
              : nameHit;
            if (!ok) continue;
          }
          slots.push({ key: f.key, loc: f.loc, slot: i, cont: f.cont });
        }
      }
      if (!slots.length) continue;
      lines.push({ name });
      for (let i = 0; i < slots.length; i += 9) lines.push({ slots: slots.slice(i, i + 9) });
    }
    return lines;
  }

  /** Write one pattern-cell item into the crafter's entity container (the
      entity container is the real store; the crafter scan mirrors cfg). */
  _crafterSetPattern(dim, crafterLoc, slotIdx, item) {
    const cont = this._crafterContainer(dim, crafterLoc);
    if (!cont) return;
    try { cont.setItem(slotIdx, item); } catch (e) {}
  }

  _isValidPatternItem(item) {
    if (!item || item.typeId !== "rs:pattern") return false;
    try { return !!JSON.parse(item.getDynamicProperty("rs:pattern_data") || "null")?.out; } catch (e) { return false; }
  }

  _managerClick(slot, entity, container, blockPos, key, dim, rt, player) {
    const m = rt.mgr;
    const cfg = this.deviceRegistry ? this.deviceRegistry.getConfig(key, "rs:autocrafter_manager") : {};
    switch (slot) {
      case MGR.prev: m.page--; return;
      case MGR.next: m.page++; return;
      case MGR.searchClear:
        this._setMgrPref(player, "rs:am_query", "");
        m.page = 0;
        return;
      case MGR.redstone: {
        const order = ["ignore", "high", "low"];
        cfg.redstoneMode = order[(order.indexOf(cfg.redstoneMode) + 1) % order.length];
        if (this.deviceRegistry) this.deviceRegistry.saveConfig(key, cfg);
        return;
      }
      case MGR.viewType:
        this._setMgrPref(player, "rs:am_view",
          MGR_VIEWS[(MGR_VIEWS.indexOf(this._mgrPref(player, "rs:am_view", MGR_VIEWS)) + 1) % MGR_VIEWS.length]);
        return;
      case MGR.searchMode:
        this._setMgrPref(player, "rs:am_search",
          MGR_SEARCHES[(MGR_SEARCHES.indexOf(this._mgrPref(player, "rs:am_search", MGR_SEARCHES)) + 1) % MGR_SEARCHES.length]);
        return;
      case MGR.search:
        this._openManagerSearch(entity, dim, blockPos, rt, player);
        return;
    }
  }

  /** Search prompt — same close-screen + ModalFormData dance as _openSearch. */
  _openManagerSearch(entity, dim, blockPos, rt, player) {
    if (!player) return;
    rt.busy = true;
    (async () => {
      try {
        const { ModalFormData } = await import("@minecraft/server-ui");
        await this._forceCloseScreen(entity);
        let cur = "";
        try { cur = String(player.getDynamicProperty("rs:am_query") || ""); } catch (e) {}
        const res = await new ModalFormData()
          .title("Search Autocrafters")
          .textField("Pattern / machine name (empty = show all)", "", { defaultValue: cur })
          .show(player);
        if (!res.canceled && res.formValues) {
          this._setMgrPref(player, "rs:am_query", String(res.formValues[0] || "").slice(0, 40));
          if (rt.mgr) rt.mgr.page = 0;
        }
      } catch (e) {
        this._log(`manager search failed: ${e?.message || e}`, true);
      } finally {
        rt.busy = false;
        rt.forceRefresh = true;
      }
    })();
  }

  /** Manager scan: live pattern view/edit over every crafter on the
      network (his renderManager + pollManager). */
  scanManager(entity, container, blockPos, key, dim, rt) {
    const m = rt.mgr ?? (rt.mgr = { page: 0, map: new Map() });
    const ready = rt.devReady === true;
    // Per-player instance: the OWNER's prefs drive this screen, not whoever
    // happens to stand nearest.
    let player = null;
    try {
      const ownerId = entity.getDynamicProperty("rs:owner");
      if (ownerId) player = this._world.getAllPlayers().find((p) => p.id === ownerId) || null;
    } catch (e) {}
    if (!player) player = this._nearestPlayer(dim, blockPos, 8);
    const network = this._getNetwork(dim, blockPos, rt, rt.tick * SCAN_INTERVAL);
    key = key.split("|owner:")[0];
    const cfg = this.deviceRegistry ? this.deviceRegistry.getConfig(key, "rs:autocrafter_manager") : {};
    const view = this._mgrPref(player, "rs:am_view", MGR_VIEWS);
    const mode = this._mgrPref(player, "rs:am_search", MGR_SEARCHES);
    const query = (() => {
      try { return String((player && player.getDynamicProperty("rs:am_query")) || ""); } catch (e) { return ""; }
    })();

    // --- pattern-cell edits: took the item => remove from crafter; placed a
    //     valid pattern => insert into that crafter's slot ---
    for (const [i, e] of m.map) {
      const cur = container.getItem(i);
      const expected = e.item;
      const sameItem = (a, b) => !!a && !!b && a.typeId === b.typeId && a.amount === b.amount
        && (a.getDynamicProperty("rs:pattern_data") || null) === (b.getDynamicProperty("rs:pattern_data") || null);
      if (expected) {
        if (!sameItem(cur, expected)) {
          if (cur && cur.typeId === "rs:pattern" && this._isValidPatternItem(cur)) {
            this._crafterSetPattern(dim, e.loc, e.slot, cur.clone());
          } else {
            this._crafterSetPattern(dim, e.loc, e.slot, undefined);
            if (cur && !isUiItem(cur.typeId)) {
              try { dim.spawnItem(cur.clone(), { x: blockPos.x + 0.5, y: blockPos.y + 1, z: blockPos.z + 0.5 }); } catch (err) {}
            }
          }
        }
      } else if (cur) {
        if (cur.typeId === "rs:pattern") {
          let ok = false;
          try { ok = !!JSON.parse(cur.getDynamicProperty("rs:pattern_data") || "null")?.out; } catch (err) {}
          if (ok) {
            this._crafterSetPattern(dim, e.loc, e.slot, cur.clone());
            continue;
          }
        }
        try { dim.spawnItem(cur.clone(), { x: blockPos.x + 0.5, y: blockPos.y + 1, z: blockPos.z + 0.5 }); } catch (err) {}
      }
    }

    // --- rebuild lines (post-edit) and write display state ---
    const lines = network ? this._managerLines(network, player, dim) : [];
    const pages = Math.max(1, Math.ceil(lines.length / MGR_LINES));
    m.page = Math.min(Math.max(0, m.page), pages - 1);
    m.map.clear();

    const sameDmg = (a, b) => this._dmgOf(a) === this._dmgOf(b);
    const setCell = (slot, want) => {
      try {
        const cur = container.getItem(slot);
        if ((cur ? cur.typeId : null) !== (want ? want.typeId : null)
          || (cur && want && (cur.nameTag !== want.nameTag || cur.amount !== want.amount || !sameDmg(cur, want)))) {
          if (cur && !want && !isUiItem(cur.typeId)) {
            try { dim.spawnItem(cur.clone(), { x: blockPos.x + 0.5, y: blockPos.y + 1, z: blockPos.z + 0.5 }); } catch (e) {}
          }
          container.setItem(slot, want || undefined);
        }
      } catch (e) {}
    };

    for (let r = 0; r < MGR_LINES; r++) {
      const line = lines[m.page * MGR_LINES + r];
      setCell(MGR.rowStates + r, line ? this._guiStack(GUI_ITEMS.CELL, " ", "name" in line ? 1 : 0) : null);
      setCell(MGR.names + r, line && "name" in line ? this._guiStack(GUI_ITEMS.LABEL, this._padBytes(line.name, 60)) : null);
      for (let c = 0; c < 9; c++) {
        const i = r * 9 + c;
        const e = line && "slots" in line ? line.slots[c] : undefined;
        if (!e) { setCell(i, this._guiStack(GUI_ITEMS.HIDE)); continue; }
        m.map.set(i, e);
        let it = null;
        try { it = e.cont.getItem(e.slot) || null; } catch (err) {}
        e.item = it;
        const cur = container.getItem(i);
        const sameItem = (a, b) => !!a && !!b && a.typeId === b.typeId && a.amount === b.amount
          && (a.getDynamicProperty("rs:pattern_data") || null) === (b.getDynamicProperty("rs:pattern_data") || null);
        if (!sameItem(cur, it) && (!cur || !isUiItem(cur.typeId) || it)) {
          if (cur && !it && !isUiItem(cur.typeId)) {
            try { dim.spawnItem(cur.clone(), { x: blockPos.x + 0.5, y: blockPos.y + 1, z: blockPos.z + 0.5 }); } catch (err) {}
          }
          try { container.setItem(i, it || undefined); } catch (err) {}
        }
      }
    }

    const btn = (slot, want) => {
      const cur = container.getItem(slot);
      if (!want) {
        if (cur) { try { container.setItem(slot, undefined); } catch (e) {} }
        return;
      }
      if (!cur) {
        if (ready) this._managerClick(slot, entity, container, blockPos, key, dim, rt, player);
        try { container.setItem(slot, want); } catch (e) {}
        return;
      }
      if (cur.typeId !== want.typeId || cur.nameTag !== want.nameTag) {
        if (!isUiItem(cur.typeId)) {
          try { dim.spawnItem(cur.clone(), { x: blockPos.x + 0.5, y: blockPos.y + 1, z: blockPos.z + 0.5 }); } catch (e) {}
        }
        try { container.setItem(slot, want); } catch (e) {}
      }
    };

    btn(MGR.redstone, this._guiStack(GUI_ITEMS.REDSTONE[cfg.redstoneMode] || GUI_ITEMS.REDSTONE.ignore,
      `§cRedstone: ${prettyId(cfg.redstoneMode || "ignore")}`));
    const viewNames = { visible: "Visible crafters", not_full: "Crafters not full", all: "All crafters" };
    btn(MGR.viewType, this._guiStack(GUI_ITEMS.MVIEW[view] || GUI_ITEMS.MVIEW.visible,
      `§bView: ${viewNames[view] || view}`, 0, [`§7Show: ${viewNames[view]}`]));
    const modeNames = { all: "Everything", pattern_inputs: "Pattern inputs", pattern_outputs: "Pattern outputs", autocrafter_names: "Autocrafter names" };
    btn(MGR.searchMode, this._guiStack(GUI_ITEMS.MSEARCH[mode] || GUI_ITEMS.MSEARCH.all,
      `§bSearch: ${modeNames[mode] || mode}`, 0, [`§7Search matches ${modeNames[mode]}`]));
    const pageLore = [`§7Page ${m.page + 1} of ${pages}`];
    btn(MGR.prev, pages > 1 ? this._guiStack(GUI_ITEMS.PAGE_PREV, "§7Prev page", 0, pageLore) : null);
    btn(MGR.next, pages > 1 ? this._guiStack(GUI_ITEMS.PAGE_NEXT, "§7Next page", 0, pageLore) : null);
    btn(MGR.search, this._guiStack(GUI_ITEMS.SEARCH, "§bSearch", 0, ["§7Type a query to filter"]));
    btn(MGR.query, this._guiStack(GUI_ITEMS.LABEL, this._padBytes(query, 40)));
    btn(MGR.inactive, network ? null : this._guiStack(GUI_ITEMS.HIDE));
    btn(MGR.searchClear, query ? this._guiStack(GUI_ITEMS.SEARCH_CLEAR, "§7Clear search") : null);

    rt.devReady = true;
  }

  // ---------- autocrafting monitor ----------

  /** Tasks = running chained-craft jobs + legacy crafter keep-target tasks. */
  _monitorTasks(network, dim) {
    const tasks = [];
    try {
      for (const j of (this.automation && Array.isArray(this.automation._jobs) ? this.automation._jobs : [])) {
        // Running jobs + recently-ended ones (the engine keeps them ~60s so
        // the monitor can show the outcome instead of the row vanishing).
        const running = j.status === "running";
        if (!running && !(j.endedAt && Date.now() - j.endedAt < 60000)) continue;
        if (dim && j.dimId && j.dimId !== dim.id) continue;
        tasks.push({ kind: "job", id: j.id, resource: j.out, amount: j.outCount, job: j, start: Date.now() - (j.age || 0) * 50 });
      }
    } catch (e) {}
    for (const node of (network && network.crafters) || []) {
      const cfg = this.deviceRegistry ? this.deviceRegistry.getConfig(node.key, "rs:crafter") : null;
      for (const [i, p] of (cfg && cfg.patterns || []).entries()) {
        if (!p || (p.produced || 0) >= (p.target || 0)) continue;
        tasks.push({ kind: "pattern", id: `pat:${node.key}:${i}`, resource: p.out, amount: p.target, pattern: p, crafterKey: node.key, start: Date.now() });
      }
    }
    return tasks;
  }

  /** Per-step item breakdown of a task for the detail grid (his taskStatus). */
  _monitorTaskItems(task) {
    const items = [];
    if (task.kind === "job") {
      const j = task.job;
      const stalled = (j.stall || 0) > 60 || (j.status && j.status !== "running" && j.status !== "done");
      for (let s = j.idx; s < (j.steps || []).length; s++) {
        const step = j.steps[s];
        const remaining = Math.max(0, (step.crafts || 1) - (step.done || 0));
        if (remaining <= 0) continue;
        const outN = remaining * Math.max(1, step.outCount || 1);
        const rec = { key: step.out, type: stalled ? "error" : "normal" };
        if (s === j.idx) {
          if (step.kind === "process") { rec.processing = outN; rec.machine = step.machine; }
          else rec.crafting = outN;
        } else rec.scheduled = outN;
        items.push(rec);
        for (const inp of step.inputs || []) {
          const rec2 = items.find((x) => x.key === inp.typeId && x !== rec);
          const need = (inp.count || 1) * remaining;
          if (rec2) rec2.extracting = (rec2.extracting || 0) + need;
          else items.push({ key: inp.typeId, extracting: need, type: stalled ? "error" : "normal" });
        }
      }
    } else {
      const p = task.pattern;
      items.push({ key: p.out, crafting: Math.max(0, (p.target || 1) - (p.produced || 0)), type: "normal" });
    }
    return items;
  }

  _monitorClick(slot, entity, container, blockPos, key, dim, rt, player, tasks) {
    const m = rt.mon;
    const cfg = this.deviceRegistry ? this.deviceRegistry.getConfig(key, "rs:autocrafting_monitor") : {};
    if (slot >= MO.taskPress && slot < MO.taskPress + MO.tasks) {
      const e = tasks[m.taskPage * MO.tasks + (slot - MO.taskPress)];
      if (e && e.id !== m.selected) { m.selected = e.id; m.itemPage = 0; }
      return;
    }
    switch (slot) {
      case MO.prev: m.itemPage--; return;
      case MO.next: m.itemPage++; return;
      case MO.tasksUp: m.taskPage--; return;
      case MO.tasksDown: m.taskPage++; return;
      case MO.redstone: {
        const order = ["ignore", "high", "low"];
        cfg.redstoneMode = order[(order.indexOf(cfg.redstoneMode) + 1) % order.length];
        if (this.deviceRegistry) this.deviceRegistry.saveConfig(key, cfg);
        return;
      }
      case MO.cancel:
      case MO.cancelAll: {
        for (const t of tasks) {
          if (slot === MO.cancelAll || t.id === m.selected) this._monitorCancel(t, dim);
        }
        return;
      }
    }
  }

  _monitorCancel(t, dim) {
    if (t.kind === "job") {
      try { this.automation.cancelJob(t.id, dim); } catch (e) {}
    } else {
      const cfg = this.deviceRegistry.getConfig(t.crafterKey, "rs:crafter");
      const p = (cfg.patterns || []).find((x) => x.out === t.pattern.out);
      if (p) p.produced = p.target;
      this.deviceRegistry.saveConfig(t.crafterKey, cfg);
    }
  }

  /** Monitor scan: task column + detail cell grid (his renderMonitor). */
  scanMonitor(entity, container, blockPos, key, dim, rt) {
    const m = rt.mon ?? (rt.mon = { taskPage: 0, itemPage: 0, selected: null });
    const ready = rt.devReady === true;
    const network = this._getNetwork(dim, blockPos, rt, rt.tick * SCAN_INTERVAL);
    key = key.split("|owner:")[0];
    const cfg = this.deviceRegistry ? this.deviceRegistry.getConfig(key, "rs:autocrafting_monitor") : {};
    const tasks = this._monitorTasks(network, dim);
    if (!tasks.some((t) => t.id === m.selected)) {
      m.selected = tasks[0] ? tasks[0].id : null;
      m.itemPage = 0;
    }
    const taskPages = Math.max(1, Math.ceil(tasks.length / MO.tasks));
    m.taskPage = Math.min(Math.max(0, m.taskPage), taskPages - 1);

    const setCell = (slot, want) => {
      try {
        const cur = container.getItem(slot);
        if ((cur ? cur.typeId : null) !== (want ? want.typeId : null)
          || (cur && want && (cur.nameTag !== want.nameTag || this._dmgOf(cur) !== this._dmgOf(want)))) {
          if (cur && !want && !isUiItem(cur.typeId) && !this._isDisplayItem(cur)) {
            try { dim.spawnItem(cur.clone(), { x: blockPos.x + 0.5, y: blockPos.y + 1, z: blockPos.z + 0.5 }); } catch (e) {}
          }
          container.setItem(slot, want || undefined);
        }
      } catch (e) {}
    };
    const btn = (slot, want, click) => {
      const cur = container.getItem(slot);
      if (!want) {
        if (cur) { try { container.setItem(slot, undefined); } catch (e) {} }
        return;
      }
      if (!cur) {
        if (ready) click();
        try { container.setItem(slot, want); } catch (e) {}
        return;
      }
      if (cur.typeId !== want.typeId || cur.nameTag !== want.nameTag || this._dmgOf(cur) !== this._dmgOf(want)) {
        if (!isUiItem(cur.typeId) && !this._isDisplayItem(cur)) {
          try { dim.spawnItem(cur.clone(), { x: blockPos.x + 0.5, y: blockPos.y + 1, z: blockPos.z + 0.5 }); } catch (e) {}
        }
        try { container.setItem(slot, want); } catch (e) {}
      }
    };

    // --- task column (7/page) ---
    for (let i = 0; i < MO.tasks; i++) {
      const e = tasks[m.taskPage * MO.tasks + i];
      if (!e) {
        for (const s of [MO.taskIcons + i, MO.taskPress + i, MO.taskNames + i, MO.taskPercents + i, MO.taskAmounts + i]) setCell(s, null);
        continue;
      }
      const pct = e.kind === "job"
        ? this._jobPercent(e.job)
        : (e.pattern.target > 0 ? Math.round(100 * (e.pattern.produced || 0) / e.pattern.target) : 0);
      setCell(MO.taskIcons + i, this._displayStack(e.resource, 1));
      btn(MO.taskPress + i, this._guiStack(GUI_ITEMS.LABEL, " ", 0, [
        `§7Running: ${this._runningTime(e.start)}`,
        `§7State: ${e.kind === "job" ? this._jobStateLabel(e.job) : "§arunning"}`,
      ]), () => this._monitorClick(MO.taskPress + i, entity, container, blockPos, key, dim, rt, null, tasks));
      setCell(MO.taskNames + i, this._guiStack(GUI_ITEMS.LABEL, this._padBytes(prettyId(e.resource), 30)));
      setCell(MO.taskPercents + i, this._guiStack(GUI_ITEMS.CELL, this._padBytes(`${pct}%`, 6), e.id === m.selected ? 0 : 1));
      setCell(MO.taskAmounts + i, e.amount > 1 ? this._guiStack(GUI_ITEMS.LABEL, `x${compactCount(e.amount)}`) : null);
    }

    // --- detail grid (18 cells/page) ---
    const sel = tasks.find((t) => t.id === m.selected);
    const items = sel ? this._monitorTaskItems(sel) : [];
    const pages = Math.max(1, Math.ceil(items.length / MO.cells));
    m.itemPage = Math.min(Math.max(0, m.itemPage), pages - 1);
    for (let i = 0; i < MO.cells; i++) {
      const it = items[m.itemPage * MO.cells + i];
      if (!it) {
        setCell(MO.cellIcons + i, null);
        setCell(MO.cellStates + i, null);
        for (let l = 0; l < 4; l++) setCell(MO.cellLines + i * 4 + l, null);
        continue;
      }
      const lines = [];
      if (it.extracting) lines.push(`Extracting ${compactCount(it.extracting)}`);
      if (it.processing) lines.push(`Processing ${compactCount(it.processing)}`);
      if (it.scheduled) lines.push(`Scheduled ${compactCount(it.scheduled)}`);
      if (it.crafting) lines.push(`Crafting ${compactCount(it.crafting)}`);
      if (it.machine) lines.push(`@ ${prettyId(it.machine)}`);
      if (it.type === "error") lines.push("§cstalled — waiting");
      const colour = it.processing > 0 ? 2 : it.scheduled > 0 ? 3 : it.crafting > 0 ? 4 : 1;
      const lore = [];
      if (it.type === "error") lore.push("§cStalled — waiting for materials or a machine");
      if (it.machine) lore.push(`§7${prettyId(it.machine)}`);
      setCell(MO.cellIcons + i, this._displayStack(it.key, 1, lore));
      for (let l = 0; l < 4; l++) {
        setCell(MO.cellLines + i * 4 + l, lines[l] !== undefined ? this._guiStack(GUI_ITEMS.LABEL, this._padBytes(lines[l], 30)) : null);
      }
      setCell(MO.cellStates + i, this._guiStack(GUI_ITEMS.MON_CELL, " ", 8 - (colour + (it.type !== "normal" ? 4 : 0))));
    }

    // scroll thumb (damage position 1..8)
    const thumbDmg = pages > 1 ? 9 - (2 + Math.round((MO.thumbSteps - 1) * m.itemPage / (pages - 1))) : 9 - 1;
    setCell(MO.thumb, this._guiStack(GUI_ITEMS.THUMB, " ", thumbDmg));

    // buttons
    btn(MO.cancel, this._guiStack(GUI_ITEMS.CELL, " ", sel ? 0 : 1), () => this._monitorClick(MO.cancel, entity, container, blockPos, key, dim, rt, null, tasks));
    btn(MO.cancelAll, this._guiStack(GUI_ITEMS.CELL, " ", tasks.length ? 0 : 1), () => this._monitorClick(MO.cancelAll, entity, container, blockPos, key, dim, rt, null, tasks));
    btn(MO.redstone, this._guiStack(GUI_ITEMS.REDSTONE[cfg.redstoneMode] || GUI_ITEMS.REDSTONE.ignore,
      `§cRedstone: ${prettyId(cfg.redstoneMode || "ignore")}`), () => this._monitorClick(MO.redstone, entity, container, blockPos, key, dim, rt, null, tasks));
    const pageLore = [`§7Page ${m.itemPage + 1} of ${pages}`];
    btn(MO.prev, pages > 1 ? this._guiStack(GUI_ITEMS.PAGE_PREV, "§7Prev page", 0, pageLore) : null, () => this._monitorClick(MO.prev, entity, container, blockPos, key, dim, rt, null, tasks));
    btn(MO.next, pages > 1 ? this._guiStack(GUI_ITEMS.PAGE_NEXT, "§7Next page", 0, pageLore) : null, () => this._monitorClick(MO.next, entity, container, blockPos, key, dim, rt, null, tasks));
    const taskLore = [`§7Tasks page ${m.taskPage + 1} of ${taskPages}`];
    btn(MO.tasksUp, taskPages > 1 ? this._guiStack(GUI_ITEMS.PAGE_PREV, "§7Tasks up", 0, taskLore) : null, () => this._monitorClick(MO.tasksUp, entity, container, blockPos, key, dim, rt, null, tasks));
    btn(MO.tasksDown, taskPages > 1 ? this._guiStack(GUI_ITEMS.PAGE_NEXT, "§7Tasks down", 0, taskLore) : null, () => this._monitorClick(MO.tasksDown, entity, container, blockPos, key, dim, rt, null, tasks));

    rt.devReady = true;
  }

  _dmgOf(item) {
    try { const d = item && item.getComponent("minecraft:durability"); return d ? d.damage : 0; } catch (e) { return 0; }
  }

  _jobPercent(job) {
    if (job.status === "done") return 100;
    const total = (job.steps || []).reduce((a, s) => a + Math.max(1, s.crafts || 1), 0);
    const done = (job.steps || []).reduce((a, s) => a + Math.min(Math.max(1, s.crafts || 1), s.done || 0), 0);
    return total > 0 ? Math.round(100 * done / total) : 0;
  }

  _jobStateLabel(j) {
    if (!j) return "§arunning";
    if (j.status === "running") return (j.stall || 0) > 60 ? "§cstalled" : "§arunning";
    if (j.status === "done") return "§adone";
    return `§c${j.status}${j.note ? `: ${j.note}` : ""}`;
  }

  _runningTime(start) {
    const secs = Math.max(0, Math.floor((Date.now() - (start || Date.now())) / 1000));
    const h = Math.floor(secs / 3600), m = Math.floor((secs % 3600) / 60), s = secs % 60;
    const two = (n) => String(n).padStart(2, "0");
    return h > 0 ? `${two(h)}:${two(m)}:${two(s)}` : `${two(m)}:${two(s)}`;
  }

  /** Display-only stack (marked with DISPLAY_MARKER lore so a stray return
      is never credited as real network content). */
  _displayStack(typeId, count = 1, extraLore = null) {
    try {
      const it = new this.ItemStack(typeId, 1);
      const lore = [`${DISPLAY_MARKER}monitor:${typeId}`];
      if (extraLore) lore.push(...extraLore);
      try { it.setLore(lore); } catch (e) {}
      if (count > 1) { try { it.amount = Math.min(64, count); } catch (e) {} }
      return it;
    } catch (e) {
      return this._guiStack(GUI_ITEMS.LABEL, `§f${prettyId(typeId)}`);
    }
  }

  // ---------- device screens (crafter / importer / exporter / storage / io) ----------

  _cycleDeviceControl(click, cfg) {
    switch (click) {
      case "enabled":
        cfg.enabled = cfg.enabled === false;
        break;
      case "filterMode":
        cfg.filterMode = cfg.filterMode === "whitelist" ? "blacklist" : "whitelist";
        break;
      case "mode": {
        const order = ["both", "insert_only", "extract_only"];
        cfg.mode = order[(order.indexOf(cfg.mode) + 1) % order.length];
        break;
      }
      case "redstone": {
        const order = ["ignore", "high", "low"];
        cfg.redstoneMode = order[(order.indexOf(cfg.redstoneMode) + 1) % order.length];
        break;
      }
      case "lockMode": {
        const order = ["never", "redstone_pulse", "machine_empty", "outputs_received", "high", "low"];
        cfg.lockMode = order[(order.indexOf(cfg.lockMode) + 1) % order.length];
        break;
      }
      case "direction": {
        const i = ALL_DIRECTIONS.indexOf(cfg.direction);
        cfg.direction = ALL_DIRECTIONS[(i + 1) % ALL_DIRECTIONS.length];
        break;
      }
      case "till":
      case "fertilize":
      case "milk":
      case "shear":
      case "passThrough":
      case "passStorage":
      case "passAutocrafting":
        cfg[click] = cfg[click] === false;
        break;
      case "resetCursor":
        cfg.qc = null;
        cfg.qDone = false;
        break;
      case "detMode": {
        const i = DETECTOR_MODES.indexOf(cfg.mode);
        cfg.mode = DETECTOR_MODES[(i + 1) % DETECTOR_MODES.length];
        break;
      }
      case "detFuzzy":
        cfg.fuzzy = !cfg.fuzzy;
        break;
      case "detMinus64": cfg.amount = Math.max(0, (Number(cfg.amount) || 0) - 64); break;
      case "detMinus10": cfg.amount = Math.max(0, (Number(cfg.amount) || 0) - 10); break;
      case "detMinus1":  cfg.amount = Math.max(0, (Number(cfg.amount) || 0) - 1);  break;
      case "detPlus1":   cfg.amount = (Number(cfg.amount) || 0) + 1;  break;
      case "detPlus10":  cfg.amount = (Number(cfg.amount) || 0) + 10; break;
      case "detPlus64":  cfg.amount = (Number(cfg.amount) || 0) + 64; break;
    }
  }

  // ---------- dedicated device screens (post hooks) ----------

  /** Write a bar item into a slot — durability encodes fill (dmg_img cell). */
  _barCell(container, slot, fill, nameTag) {
    const wantDmg = Math.max(0, Math.min(70, Math.round(70 - Math.max(0, Math.min(1, fill)) * 70)));
    const cur = container.getItem(slot);
    let curDmg = -1;
    try { curDmg = cur ? cur.getComponent("minecraft:durability").damage : -1; } catch (e) {}
    if (!cur || cur.typeId !== UI_ITEMS.DRIVE_INFO || curDmg !== wantDmg) {
      const it = this._controlStack(UI_ITEMS.DRIVE_INFO, nameTag || " ");
      try { it.getComponent("minecraft:durability").damage = wantDmg; } catch (e) {}
      try { container.setItem(slot, it); } catch (e) {}
    }
  }

  /** Write a text cell (rs:gui_label nameTag → on-screen label). */
  _labelCell(container, slot, text) {
    const cur = container.getItem(slot);
    if (!cur || cur.typeId !== GUI_ITEMS.LABEL || cur.nameTag !== text) {
      try { container.setItem(slot, this._guiStack(GUI_ITEMS.LABEL, text)); } catch (e) {}
    }
  }

  /** Ghost-slot read: {typeId} display ghost present, {real} player item,
      null empty (ui junk is wiped and reported empty). */
  _readGhostSlot(container, slot) {
    const item = container.getItem(slot);
    if (!item) return null;
    if (this._isDisplayItem(item)) return { typeId: item.typeId };
    if (isUiItem(item.typeId)) {
      try { container.setItem(slot, undefined); } catch (e) {}
      return null;
    }
    return { real: item };
  }

  /** Ghost-slot write: display-marked copy of a real item. */
  _putGhost(container, slot, typeId, note) {
    try {
      const g = new this.ItemStack(typeId, 1);
      g.setLore([`${DISPLAY_MARKER}${typeId}`, `${ENGINE_LORE_PREFIX}${note || "filter"}`]);
      container.setItem(slot, g);
    } catch (e) {}
  }

  /** Live network amount for an item/fluid ghost slot's resource. */
  _networkAmount(resource, isFluid, dim, blockPos, rt) {
    if (!resource) return 0;
    const network = this._getNetwork(dim, blockPos, rt, rt.tick * SCAN_INTERVAL);
    if (!network) return 0;
    let n = 0;
    try {
      if (isFluid) {
        for (const f of this.networkManager.listFluids(network) || []) {
          if (f.fluidId === resource) n += f.amountMb || 0;
        }
      } else {
        for (const e of this.networkManager.listItems(network, dim) || []) {
          if (e.item && e.item.typeId === resource) n += e.count || 0;
        }
      }
    } catch (e) {}
    return n;
  }

  /** Controller: durability energy bar (slot 1) + status text (slot 2). */
  postController(ctx) {
    const { container, cfg, blockTypeId, dim, blockPos, rt } = ctx;
    const creative = blockTypeId === "rs:creative_controller";
    let stored = 0, cap = 0;
    if (this.automation) {
      const network = this._getNetwork(dim, blockPos, rt, rt.tick * SCAN_INTERVAL);
      if (network) {
        const e = this.automation.energyOf(network) || {};
        stored = e.stored || 0;
        cap = e.cap || 0;
      }
    }
    const fill = creative ? 1 : cap > 0 ? Math.max(0, Math.min(1, stored / cap)) : 0;
    this._barCell(container, 1, fill, creative ? "§d∞" : `§6${Math.round(fill * 100)}%`);
    // Slot 2 backs both the icon cell (item render) and the label (nameTag)
    // — use a visible item so the power glyph draws.
    const status = creative
      ? "§dCreative Controller\n§7Unlimited energy"
      : `§f${compactCount(stored)} / ${compactCount(cap)} FE\n§7${Math.round(fill * 100)}% charged`;
    const cur2 = container.getItem(2);
    if (!cur2 || cur2.typeId !== UI_ITEMS.POWER || cur2.nameTag !== status) {
      try { container.setItem(2, this._controlStack(UI_ITEMS.POWER, status)); } catch (e) {}
    }
    const note = creative ? "§dCreative Controller" : `§6${compactCount(stored)} FE`;
    if (cfg.infoNote !== note) { cfg.infoNote = note; return true; }
    return false;
  }

  /** Storage block: filter row is generic; this adds the capacity bar (20)
      + usage label (21) off the virtual disk record. */
  postStorageBlock(ctx) {
    const { container, cfg, blockTypeId, key } = ctx;
    const spec = STORAGE_BLOCK_SPECS[blockTypeId];
    if (!spec) return false;
    const diskId = `rs:sblk:${key}`;
    const used = this.diskManager ? this.diskManager.getUsedAmount(diskId) : 0;
    const cap = spec.capacity;
    const fill = spec.creative ? (used > 0 ? 1 : 0) : cap > 0 ? Math.max(0, Math.min(1, used / cap)) : 0;
    this._barCell(container, 20, fill, " ");
    this._labelCell(container, 21, spec.creative
      ? `§d${compactCount(used)} stored`
      : `§f${compactCount(used)} / ${compactCount(cap)} ${spec.kind === "fluid" ? "mB" : "items"}`);
    const note = spec.creative
      ? `§6${compactCount(used)} stored (creative)`
      : `§6${compactCount(used)} / ${compactCount(cap)}`;
    if (cfg.infoNote !== note) { cfg.infoNote = note; return true; }
    return false;
  }

  /** Security Manager: 20 real card slots (0-18) mirrored into cfg.cards —
      inserting a card consumes it into the registry; taking a card ghost
      ejects a fresh card item and drops the record. Slot 19 = fallback. */
  postSecurity(ctx) {
    const { container, cfg, dim, blockPos, rt } = ctx;
    let dirty = false;
    const dropPos = { x: blockPos.x + 0.5, y: blockPos.y + 1, z: blockPos.z + 0.5 };
    const cards = Array.isArray(cfg.cards) ? cfg.cards.slice() : [];

    // Inserts: real security_card items become card records (slot 18 is
    // the dedicated insert well, but any card slot accepts them).
    for (let i = 0; i < 19; i++) {
      const item = container.getItem(i);
      if (!item || this._isDisplayItem(item) || isUiItem(item.typeId)) continue;
      if (item.typeId === "rs:security_card") {
        let owner = "Unknown";
        try { owner = item.getDynamicProperty("rs:card_owner") || item.nameTag || "Unknown"; } catch (e) {}
        for (let j = cards.length - 1; j >= 0; j--) {
          if (cards[j] && cards[j].playerName === owner) cards.splice(j, 1);
        }
        cards.push({ playerName: owner, insert: true, extract: true, autocrafting: true, security: false, crossdim: false });
        try { container.setItem(i, undefined); } catch (e) {}
        dirty = true;
      } else {
        try { dim.spawnItem(this._stripDisplayLore(item.clone()), dropPos); } catch (e) {}
        try { container.setItem(i, undefined); } catch (e) {}
      }
    }

    // Removed ghosts → eject a bound card + drop the record.
    const prev = Array.isArray(rt.devPrevCards) ? rt.devPrevCards : [];
    for (let i = 0; i < 18; i++) {
      const prevName = prev[i] || null;
      if (!prevName) continue;
      if (container.getItem(i)) continue;
      const idx = cards.findIndex((c) => c && c.playerName === prevName);
      if (idx >= 0) { cards.splice(idx, 1); dirty = true; }
      try {
        const back = new this.ItemStack("rs:security_card", 1);
        back.nameTag = prevName;
        try { back.setDynamicProperty("rs:card_owner", prevName); } catch (e) {}
        dim.spawnItem(back, dropPos);
      } catch (e) {}
    }

    // Render ghost cards.
    const ghosted = [];
    for (let i = 0; i < 18; i++) {
      const c = cards[i];
      if (!c) { ghosted.push(null); continue; }
      const nm = `§f${c.playerName || "?"}`;
      const cur = container.getItem(i);
      if (!cur || cur.typeId !== "rs:security_card" || cur.nameTag !== nm || !this._isDisplayItem(cur)) {
        try {
          const g = new this.ItemStack("rs:security_card", 1);
          g.nameTag = nm;
          const perms = Object.keys(c).filter((k) => k !== "playerName" && c[k] === true);
          g.setLore([`${DISPLAY_MARKER}card:${c.playerName || ""}`, `${ENGINE_LORE_PREFIX}${perms.join(", ") || "no perms"}`]);
          container.setItem(i, g);
        } catch (e) {}
      }
      ghosted.push(c.playerName || null);
    }
    rt.devPrevCards = ghosted;
    if (dirty) cfg.cards = cards;

    const fb = cfg.fallback && typeof cfg.fallback === "object" ? "fallback active" : "no fallback";
    const note = `§6${cards.filter(Boolean).length} card(s) — ${fb}`;
    if (cfg.infoNote !== note) { cfg.infoNote = note; dirty = true; }
    return dirty;
  }

  /** Interface: buffer row 9-17 mirrors the attached container's contents
      (read-only display ghosts); filters 0-8 are the stock list. */
  postInterface(ctx) {
    const { container, cfg, dim, blockPos, block } = ctx;
    const off = block ? getDeviceTargetOffset(block, cfg.direction) : { x: 0, y: 0, z: 0 };
    const target = { x: blockPos.x + off.x, y: blockPos.y + off.y, z: blockPos.z + off.z };
    const adapter = this.automation && this.automation.inventoryAdapter;
    const handle = adapter ? adapter.getInventoryAt(dim, target) : null;
    const seen = [];
    if (handle) {
      try {
        for (const { stack } of adapter.readAllItems(handle)) {
          if (!stack) continue;
          seen.push(stack);
          if (seen.length >= 9) break;
        }
      } catch (e) {}
    }
    for (let i = 0; i < 9; i++) {
      const slot = 9 + i;
      const want = seen[i] || null;
      const cur = container.getItem(slot);
      if (!want) {
        if (cur) { try { container.setItem(slot, undefined); } catch (e) {} }
        continue;
      }
      if (!cur || cur.typeId !== want.typeId || !this._isDisplayItem(cur)) {
        try { container.setItem(slot, this._displayStack(want.typeId, want.amount || 1)); } catch (e) {}
      }
    }
    const note = handle ? "§6Attached container linked" : "§cNo container on facing side";
    if (cfg.infoNote !== note) { cfg.infoNote = note; return true; }
    return false;
  }

  /** Disk Interface: bays 0-5 hold REAL disks, mirrored into the shared
      drive-slot table (tickDiskInterface moves their contents). */
  postDiskInterface(ctx) {
    const { container, cfg, key, dim, blockPos } = ctx;
    const dropPos = { x: blockPos.x + 0.5, y: blockPos.y + 1, z: blockPos.z + 0.5 };
    let prev = null;
    try { prev = this.networkManager.getDriveSlots(key); } catch (e) {}
    const slots = [];
    for (let i = 0; i < 6; i++) {
      const item = container.getItem(i);
      if (!item) { slots.push(null); continue; }
      if (!isAnyDiskType(item.typeId)) {
        if (!isUiItem(item.typeId) && !this._isDisplayItem(item)) {
          try { dim.spawnItem(this._stripDisplayLore(item.clone()), dropPos); } catch (e) {}
        }
        try { container.setItem(i, undefined); } catch (e) {}
        slots.push(null);
        continue;
      }
      const hadId = typeof item.getDynamicProperty("rs:disk_id") === "string";
      if (!hadId && prev && prev[i] && prev[i].typeId === item.typeId && typeof prev[i].diskId === "string") {
        const remembered = prev[i].diskId;
        if (!prev.some((q, j) => j !== i && q && q.diskId === remembered)) {
          try { item.setDynamicProperty("rs:disk_id", remembered); } catch (e) {}
        }
      }
      const mounted = this.networkManager.getMountedDiskIds ? this.networkManager.getMountedDiskIds() : null;
      const identity = this.diskManager.identityForNewDisk(item, mounted);
      if (identity && !hadId) {
        try { container.setItem(i, item); } catch (e) {}
      }
      slots.push(identity ? { typeId: item.typeId, diskId: identity.diskId } : null);
    }
    try { this.networkManager.saveDriveSlots(key, slots); } catch (e) {}
    let used = 0, cap = 0, n = 0;
    for (const e of slots) {
      if (!e) continue;
      const spec = getDiskSpec(e.typeId);
      if (!spec) continue;
      n++;
      used += this.diskManager.getUsedAmount(e.diskId);
      if (!spec.creative) cap += spec.capacity;
    }
    const note = `§6${n}/6 disks — ${compactCount(used)}${cap > 0 ? " / " + compactCount(cap) : ""} used`;
    if (cfg.infoNote !== note) { cfg.infoNote = note; return true; }
    return false;
  }

  /** Detector: ghost resource slot (22), live status label (30); the ±
      buttons + mode/fuzzy are declarative controls. */
  postDetector(ctx) {
    const { container, cfg, dim, blockPos, rt } = ctx;
    let dirty = false;
    const g = this._readGhostSlot(container, 22);
    if (g && g.real) {
      const t = g.real.typeId;
      const def = this.fluidRegistry ? this.fluidRegistry.resolveBucketItem(t) : null;
      const resource = def ? def.id : t;
      const isFluid = Boolean(def);
      if (cfg.resource !== resource || cfg.isFluidResource !== isFluid) {
        cfg.resource = resource;
        cfg.isFluidResource = isFluid;
        dirty = true;
      }
      this._putGhost(container, 22, t, "detected resource");
    } else if (!g) {
      if (cfg.resource) { cfg.resource = ""; cfg.isFluidResource = false; dirty = true; }
    }
    const resource = (cfg.resource || "").trim();
    const current = this._networkAmount(resource, cfg.isFluidResource, dim, blockPos, rt);
    const amount = Math.max(0, Number(cfg.amount) || 0);
    const mode = cfg.mode || "above";
    const active = resource
      ? (mode === "equal" ? current === amount : mode === "under" ? current < amount : current > amount)
      : false;
    this._labelCell(container, 30, resource
      ? `§f${prettyId(resource)} §7${compactCount(current)} ${mode} ${compactCount(amount)} ${active ? "§a● ON" : "§8○ off"}`
      : "§8Place an item to detect");
    return dirty;
  }

  /** Storage Monitor: ghost item slot (0) ↔ cfg.monitored; label (14) shows
      the live network count. */
  postStorageMonitor(ctx) {
    const { container, cfg, dim, blockPos, rt } = ctx;
    let dirty = false;
    const g = this._readGhostSlot(container, 0);
    if (g && g.real) {
      const t = g.real.typeId;
      const def = this.fluidRegistry ? this.fluidRegistry.resolveBucketItem(t) : null;
      const monitored = def ? def.id : t;
      const isFluid = Boolean(def);
      if (cfg.monitored !== monitored || cfg.monitoredIsFluid !== isFluid) {
        cfg.monitored = monitored;
        cfg.monitoredIsFluid = isFluid;
        dirty = true;
      }
      this._putGhost(container, 0, t, "monitored resource");
    } else if (!g) {
      if (cfg.monitored) { cfg.monitored = ""; cfg.monitoredIsFluid = false; dirty = true; }
    } else if (!cfg.monitored) {
      // ghost exists but cfg lost its resource — clear the stale ghost
      try { container.setItem(0, undefined); } catch (e) {}
    }
    const n = this._networkAmount((cfg.monitored || "").trim(), cfg.monitoredIsFluid, dim, blockPos, rt);
    this._labelCell(container, 14, cfg.monitored
      ? `§f${prettyId(cfg.monitored)}: §a${compactCount(n)}${cfg.monitoredIsFluid ? " mB" : ""}`
      : "§8No resource monitored");
    return dirty;
  }

  /** Stock Board: ghost item slot (0) ↔ cfg.tracked; label (14) = count. */
  postStockBoard(ctx) {
    const { container, cfg, dim, blockPos, rt } = ctx;
    let dirty = false;
    const g = this._readGhostSlot(container, 0);
    if (g && g.real) {
      if (cfg.tracked !== g.real.typeId) { cfg.tracked = g.real.typeId; dirty = true; }
      this._putGhost(container, 0, g.real.typeId, "tracked item");
    } else if (!g) {
      if (cfg.tracked) { cfg.tracked = ""; dirty = true; }
    } else if (!cfg.tracked) {
      try { container.setItem(0, undefined); } catch (e) {}
    }
    const n = this._networkAmount((cfg.tracked || "").trim(), false, dim, blockPos, rt);
    this._labelCell(container, 14, cfg.tracked
      ? `§b${prettyId(cfg.tracked)} §f${compactCount(n)}`
      : "§8Track an item");
    return dirty;
  }

  /** Wireless Transmitter: label (20) shows link status + range upgrades. */
  postWireless(ctx) {
    const { container, cfg, dim, blockPos, rt } = ctx;
    const network = this._getNetwork(dim, blockPos, rt, rt.tick * SCAN_INTERVAL);
    const range = (cfg.upgrades || {})["rs:range_upgrade"] || 0;
    this._labelCell(container, 20, network
      ? `§aNetwork linked${range > 0 ? ` §7— range +${range}` : ""}`
      : "§cNo network found");
    return false;
  }

  /** Network Transmitter: card slot (9) — a bound rs:network_card inserts
      → cfg.receiverKey; taking the ghost unlinks + ejects a bound card. */
  postNettrans(ctx) {
    const { container, cfg, dim, blockPos, rt } = ctx;
    let dirty = false;
    const dropPos = { x: blockPos.x + 0.5, y: blockPos.y + 1, z: blockPos.z + 0.5 };
    const item = container.getItem(9);
    if (item && !this._isDisplayItem(item) && !isUiItem(item.typeId)) {
      if (item.typeId === "rs:network_card") {
        let bound = null;
        try { bound = item.getDynamicProperty("rs:receiver"); } catch (e) {}
        if (typeof bound === "string" && bound.includes("|")) {
          if (cfg.receiverKey !== bound) { cfg.receiverKey = bound; dirty = true; }
          try { container.setItem(9, undefined); } catch (e) {}
        } else {
          try { dim.spawnItem(item.clone(), dropPos); } catch (e) {}
          try { container.setItem(9, undefined); } catch (e) {}
          const p = this._nearestPlayer(dim, blockPos, 10);
          if (p) { try { p.sendMessage("§e[RS] Unbound card — right-click a Network Receiver with it first."); } catch (e) {} }
        }
      } else {
        try { dim.spawnItem(item.clone(), dropPos); } catch (e) {}
        try { container.setItem(9, undefined); } catch (e) {}
      }
    }
    // Taking the ghost card unlinks + hands the bound card back.
    const prev = rt.devCardKey || null;
    if (prev && cfg.receiverKey === prev && !container.getItem(9)) {
      cfg.receiverKey = null;
      dirty = true;
      try {
        const back = new this.ItemStack("rs:network_card", 1);
        back.setDynamicProperty("rs:receiver", prev);
        back.setLore(["§7Bound receiver"]);
        dim.spawnItem(back, dropPos);
      } catch (e) {}
    }
    rt.devCardKey = cfg.receiverKey || null;
    if (cfg.receiverKey && !container.getItem(9)) {
      try {
        const g = new this.ItemStack("rs:network_card", 1);
        g.nameTag = "§fLinked receiver";
        g.setLore([`${DISPLAY_MARKER}netcard`, `${ENGINE_LORE_PREFIX}${cfg.receiverKey}`]);
        container.setItem(9, g);
      } catch (e) {}
    }
    this._labelCell(container, 20, cfg.receiverKey ? "§aLinked — transmitting" : "§8Insert a bound Network Card");
    return dirty;
  }

  /** Vending Machine: ghost slots 0/1 = price/product ("id = count"). */
  postVending(ctx) {
    const { container, cfg } = ctx;
    let dirty = false;
    const vend = cfg.vend && typeof cfg.vend === "object" ? { ...cfg.vend } : {};
    const sync = (slot, keyName, note) => {
      const g = this._readGhostSlot(container, slot);
      if (g && g.real) {
        const amt = Math.max(1, Math.min(64, g.real.amount || 1));
        vend[keyName] = `${g.real.typeId} = ${amt}`;
        this._putGhost(container, slot, g.real.typeId, `${note} ${amt}x`);
        return true;
      }
      if (!g && vend[keyName]) { delete vend[keyName]; return true; }
      return false;
    };
    dirty = sync(0, "price", "price:") || dirty;
    dirty = sync(1, "product", "sells:") || dirty;
    if (dirty) cfg.vend = vend;
    const note = vend.price && vend.product ? `§6${vend.price} §7→ §a${vend.product}` : "§6No trade set";
    if (cfg.infoNote !== note) { cfg.infoNote = note; dirty = true; }
    return dirty;
  }

  /**
   * Scan a device screen (crafter/io). Patterns, upgrades and filters are real
   * items in the entity inventory, mirrored into the device config so the
   * automation tick keeps working unchanged. Control slots cycle config
   * values when taken.
   */
  /** Persisted device contents (patterns / upgrades / filters) live in cfg;
      the physical slots only MIRROR it. A recreated or adopted entity has
      empty slots, and the mirrors below would then write that emptiness back
      over the saved config — the same class of loss as the crafter's
      patterns. Whenever cfg disagrees with an all-empty row, rebuild the row
      from cfg before the mirrors run. */
  _restoreDeviceContents(container, layout, cfg, key) {
    if (!this.ItemStack) return;
    if (layout.patterns?.length && Array.isArray(cfg.patterns) && cfg.patterns.length &&
        layout.patterns.every((s) => !container.getItem(s))) {
      for (let i = 0; i < layout.patterns.length && i < cfg.patterns.length; i++) {
        const p = cfg.patterns[i];
        if (!p || !p.out) continue;
        try {
          const count = Math.max(1, p.count || 1);
          const amt = Math.max(1, Math.min(64, Math.round((p.target || count) / count) || 1));
          const it = new this.ItemStack("rs:pattern", amt);
          const counts = new Map();
          for (const t of p.inputs || []) {
            if (t) counts.set(t, (counts.get(t) || 0) + 1);
          }
          const inputs = [...counts.entries()].map(([typeId, c]) => ({ typeId, count: c }));
          const data = { out: p.out, count, inputs };
          if (p.processing) data.processing = true;
          it.setDynamicProperty("rs:pattern_data", JSON.stringify(data));
          it.nameTag = `§bPattern: ${prettyId(p.out)}`;
          container.setItem(layout.patterns[i], it);
        } catch (e) {}
      }
    }
    if (layout.upgrades?.length && Object.keys(cfg.upgrades || {}).length &&
        layout.upgrades.every((s) => !container.getItem(s))) {
      let i = 0;
      for (const [typeId, count] of Object.entries(cfg.upgrades)) {
        if (i >= layout.upgrades.length) break;
        try {
          container.setItem(layout.upgrades[i], new this.ItemStack(typeId, Math.max(1, Math.min(64, count || 1))));
          i += 1;
        } catch (e) {}
      }
    }
    if (layout.post === "postDiskInterface" && this.networkManager && key) {
      let saved = null;
      try { saved = this.networkManager.getDriveSlots(key); } catch (e) {}
      const bays = (layout.managed || []).slice(0, 6);
      if (Array.isArray(saved) && saved.some(Boolean) && bays.every((s) => !container.getItem(s))) {
        for (let i = 0; i < bays.length && i < saved.length; i++) {
          const rec = saved[i];
          if (!rec || !rec.typeId) continue;
          try {
            const it = new this.ItemStack(rec.typeId, 1);
            if (rec.diskId) it.setDynamicProperty("rs:disk_id", rec.diskId);
            container.setItem(bays[i], it);
          } catch (e) {}
        }
      }
    }
    if (layout.filters?.length && layout.filters.every((s) => !container.getItem(s))) {
      if (Array.isArray(cfg.filters) && cfg.filters.length) {
        cfg.filters.slice(0, layout.filters.length).forEach((typeId, i) => {
          try {
            const g = new this.ItemStack(typeId, 1);
            g.setLore([`${DISPLAY_MARKER}${typeId}`, `${ENGINE_LORE_PREFIX}filter`]);
            container.setItem(layout.filters[i], g);
          } catch (e) {}
        });
      } else if (cfg.fluidFilter && this.fluidRegistry) {
        const def = this.fluidRegistry.getFluidById
          ? this.fluidRegistry.getFluidById(cfg.fluidFilter)
          : null;
        if (def) {
          try {
            const g = new this.ItemStack(def.emptyContainerId || "minecraft:bucket", 1);
            g.nameTag = `§9${def.name}`;
            g.setLore([`${DISPLAY_MARKER}fluid:${def.id}`, `${ENGINE_LORE_PREFIX}fluid filter`]);
            container.setItem(layout.filters[0], g);
          } catch (e) {}
        }
      }
    }
  }

  _scanDeviceEntity(entity, container, layout, blockPos, key, dim, rt, blockTypeId, block) {
    const dropPos = { x: blockPos.x + 0.5, y: blockPos.y + 1, z: blockPos.z + 0.5 };

    const cfg = this.deviceRegistry
      ? this.deviceRegistry.getConfig(key, blockTypeId)
      : defaultDeviceConfig(blockTypeId);
    this._restoreDeviceContents(container, layout, cfg, key);
    let dirty = false;
    const ready = rt.devReady === true;

    // --- control buttons: a missing control item = a click (cycled AFTER) ---
    const c = layout.controls;
    const ctl = (slot, typeId, nameFn, click, dmg) => {
      if (slot == null || slot < 0) return;
      const item = container.getItem(slot);
      const stamp = () => {
        try {
          const st = this._controlStack(typeId, nameFn());
          if (dmg != null) {
            try { st.getComponent("minecraft:durability").damage = dmg; } catch (e) {}
          }
          container.setItem(slot, st);
        } catch (e) {}
      };
      if (!item) {
        if (ready && click) {
          this._cycleDeviceControl(click, cfg);
          dirty = true;
        }
        stamp();
        return;
      }
      const name = nameFn();
      let itemDmg = -1;
      if (dmg != null) {
        try { itemDmg = item.getComponent("minecraft:durability").damage; } catch (e) {}
      }
      if (item.typeId !== typeId || item.nameTag !== name || (dmg != null && itemDmg !== dmg)) {
        if (!isUiItem(item.typeId) && !this._isDisplayItem(item)) {
          try {
            dim.spawnItem(this._stripDisplayLore(item.clone()), dropPos);
          } catch (e) {}
        }
        stamp();
      }
    };

    const isCrafter = layout.device === "crafter";
    const isFluid = layout.device === "fluid_io";
    const isStorage = blockTypeId === "rs:external_storage";
    const isWorkstation = Boolean(layout.device && WORKSTATION_LAYOUTS[layout.device]);

    if (isWorkstation) {
      const job = cfg.job || {};
      const pct = Math.max(0, Math.min(100, Math.round((Number(job.progressPct) || 0) * 100)));
      if (c.flame != null) {
        const fuel = Number(job.fuelTicks) || 0;
        ctl(c.flame, UI_ITEMS.FLAME, () => (fuel > 0 ? `§6Fuel: ${Math.ceil(fuel)}s` : "§7No fuel"), null);
      }
      if (c.progress != null) {
        ctl(c.progress, UI_ITEMS.CRAFT_ARROW, () => (pct > 0 ? `§eProgress: ${pct}%` : "§7Idle"), null);
      }
      ctl(c.enabled, UI_ITEMS.POWER, () => (cfg.enabled !== false ? "§aEnabled" : "§cDisabled"), "enabled");
      ctl(c.redstone, UI_ITEMS.REDSTONE, () => `§cRedstone: ${prettyId(cfg.redstoneMode || "ignore")}`, "redstone");
      ctl(c.filterMode, UI_ITEMS.TAKE_AMOUNT, () => `§e${cfg.filterMode === "whitelist" ? "Whitelist" : "Blacklist"}`, "filterMode");
      ctl(c.info, UI_ITEMS.DRIVE_INFO, () => {
        const parts = [];
        if (job.input) parts.push(`§f${prettyId(job.input)}`);
        if (job.note) parts.push(`§8${job.note}`);
        return parts.length ? parts.join("\n") : "§6Waiting for work";
      }, null);
    } else if (isCrafter) {
      ctl(c.enabled, UI_ITEMS.POWER, () => (cfg.enabled !== false ? "§aEnabled" : "§cDisabled"), "enabled");
      ctl(c.lockMode, UI_ITEMS.LOCK, () => `§eLock: ${prettyId(cfg.lockMode || "never")}`, "lockMode");
      ctl(c.redstone, UI_ITEMS.REDSTONE, () => `§cRedstone: ${prettyId(cfg.redstoneMode || "ignore")}`, "redstone");
      ctl(c.info, UI_ITEMS.DRIVE_INFO, () => `§6${(cfg.patterns || []).length} pattern(s)`, null);
    } else if (isFluid) {
      ctl(c.enabled, UI_ITEMS.POWER, () => (cfg.enabled !== false ? "§aEnabled" : "§cDisabled"), "enabled");
      ctl(c.redstone, UI_ITEMS.REDSTONE, () => `§cRedstone: ${prettyId(cfg.redstoneMode || "ignore")}`, "redstone");
      ctl(c.info, UI_ITEMS.DRIVE_INFO, () => `§6Filter: ${cfg.fluidFilter ? prettyId(cfg.fluidFilter) : "§7any"}`, null);
    } else if (layout.device === "custom") {
      for (const name of Object.keys(c)) {
        const def = DEVICE_CONTROLS[name];
        if (!def) continue;
        ctl(c[name], def.item, () => def.name(cfg, this), def.click ? name : null, def.dmg);
      }
    } else {
      ctl(c.filterMode, UI_ITEMS.TAKE_AMOUNT, () => `§e${cfg.filterMode === "whitelist" ? "Whitelist" : "Blacklist"}`, "filterMode");
      if (isStorage) {
        const modeNames = { both: "Both", insert_only: "Insert Only", extract_only: "Extract Only" };
        ctl(c.mode, UI_ITEMS.MODE, () => `§eMode: ${modeNames[cfg.mode] || "Both"}`, "mode");
      } else {
        ctl(c.mode, UI_ITEMS.FILLER, () => " ", null);
      }
      ctl(c.enabled, UI_ITEMS.POWER, () => (cfg.enabled !== false ? "§aEnabled" : "§cDisabled"), "enabled");
      ctl(c.redstone, UI_ITEMS.REDSTONE, () => `§cRedstone: ${prettyId(cfg.redstoneMode || "ignore")}`, "redstone");
      ctl(c.info, UI_ITEMS.DRIVE_INFO, () => `§6${(cfg.filters || []).filter(Boolean).length} filter(s)`, null);
    }

    // --- patterns (crafter): only encoded rs:pattern items allowed ---
    if (layout.patterns && layout.patterns.length) {
      const patterns = [];
      for (const slot of layout.patterns) {
        const item = container.getItem(slot);
        if (!item) continue;
        let data = null;
        if (item.typeId === "rs:pattern") {
          try {
            data = JSON.parse(item.getDynamicProperty("rs:pattern_data") || "null");
          } catch (e) {}
        }
        if (!data || !data.out) {
          if (!isUiItem(item.typeId) && !this._isDisplayItem(item)) {
            try {
              dim.spawnItem(this._stripDisplayLore(item.clone()), dropPos);
            } catch (e) {}
          }
          try {
            container.setItem(slot, undefined);
          } catch (e) {}
          continue;
        }
        // Stack size = how many crafts to keep stocked.
        const rec = {
          out: data.out,
          count: Math.max(1, data.count || 1),
          target: Math.max(1, data.count || 1) * Math.max(1, item.amount),
          produced: 0,
        };
        if (data.processing) rec.processing = true;
        if (Array.isArray(data.inputs) && data.inputs.length) {
          const flat = [];
          for (const ing of data.inputs) {
            if (typeof ing === "string") flat.push(ing);
            else if (Array.isArray(ing)) flat.push(ing);
            else if (ing && typeof ing === "object") {
              for (let i = 0; i < (ing.count || 1); i++) flat.push(ing.typeId);
            }
          }
          if (flat.length && flat.length <= 9) rec.inputs = flat;
        }
        patterns.push(rec);
      }
      if (JSON.stringify(cfg.patterns || []) !== JSON.stringify(patterns)) {
        const old = Array.isArray(cfg.patterns) ? cfg.patterns : [];
        for (const p of patterns) {
          const prev = old.find((x) => x.out === p.out && !!x.processing === !!p.processing);
          if (prev) p.produced = Math.max(0, Number(prev.produced) || 0);
        }
        cfg.patterns = patterns;
        dirty = true;
      }
    }

    // --- upgrades: only upgrades this device type accepts ---
    if (layout.upgrades && layout.upgrades.length) {
      const allowed = DEVICE_UPGRADE_SLOTS[blockTypeId] || [];
      const ups = {};
      for (const slot of layout.upgrades) {
        const item = container.getItem(slot);
        if (!item) continue;
        if (!UPGRADE_ITEMS[item.typeId] || !allowed.includes(item.typeId)) {
          if (!isUiItem(item.typeId) && !this._isDisplayItem(item)) {
            try {
              dim.spawnItem(this._stripDisplayLore(item.clone()), dropPos);
            } catch (e) {}
          }
          try {
            container.setItem(slot, undefined);
          } catch (e) {}
          continue;
        }
        ups[item.typeId] = (ups[item.typeId] || 0) + Math.max(1, item.amount);
      }
      if (JSON.stringify(cfg.upgrades || {}) !== JSON.stringify(ups)) {
        cfg.upgrades = ups;
        dirty = true;
      }
    }

    // --- filters: ghost slots. A real item placed = set filter + mark ghost;
    //     the ghost (display-marked) can't leave the UI; taking it clears. ---
    if (layout.filters && layout.filters.length) {
      const filters = [];
      for (const slot of layout.filters) {
        const item = container.getItem(slot);
        if (!item) {
          filters.push(null);
          continue;
        }
        if (this._isDisplayItem(item)) {
          filters.push(item.typeId);
          continue;
        }
        if (isUiItem(item.typeId)) {
          try {
            container.setItem(slot, undefined);
          } catch (e) {}
          filters.push(null);
          continue;
        }
        if (isFluid) {
          const def = this.fluidRegistry ? this.fluidRegistry.resolveBucketItem(item.typeId) : null;
          if (!def) {
            try {
              dim.spawnItem(this._stripDisplayLore(item.clone()), dropPos);
            } catch (e) {}
            try {
              container.setItem(slot, undefined);
            } catch (e) {}
            filters.push(null);
            continue;
          }
          filters.push(def.id);
          // Ghost marker: an empty bucket stands in for the fluid.
          try {
            const ghost = new this.ItemStack(def.emptyContainerId || "minecraft:bucket", 1);
            ghost.nameTag = `§9${def.name}`;
            ghost.setLore([`${DISPLAY_MARKER}fluid:${def.id}`, `${ENGINE_LORE_PREFIX}fluid filter`]);
            container.setItem(slot, ghost);
          } catch (e) {}
          continue;
        }
        filters.push(item.typeId);
        try {
          const ghost = new this.ItemStack(item.typeId, 1);
          ghost.setLore([`${DISPLAY_MARKER}${item.typeId}`, `${ENGINE_LORE_PREFIX}filter`]);
          container.setItem(slot, ghost);
        } catch (e) {}
      }
      if (isFluid) {
        const fluidFilter = filters.find(Boolean) || "";
        if (cfg.fluidFilter !== fluidFilter) {
          cfg.fluidFilter = fluidFilter;
          dirty = true;
        }
      } else {
        const next = filters.filter(Boolean);
        if (JSON.stringify(cfg.filters || []) !== JSON.stringify(next)) {
          cfg.filters = next;
          dirty = true;
        }
      }
    }

    // --- post hook: dedicated screens add bars/labels/buffer cells here ---
    if (layout.post && typeof this[layout.post] === "function") {
      try {
        if (this[layout.post]({ entity, container, cfg, key, dim, rt, blockTypeId, blockPos, block, ready })) dirty = true;
      } catch (e) {
        this._log(`${blockTypeId} post ${layout.post}: ${e}`);
      }
    }

    // --- stray sweep: anything not in a handled slot bounces (or, on
    //     workstation screens, deposits into the network) ---
    if (!rt.devHandled || rt.devHandledBlock !== blockTypeId) {
      const s = new Set();
      for (const v of [...(layout.work || []), ...(layout.patterns || []), ...(layout.upgrades || []), ...(layout.filters || []), ...(layout.managed || [])]) s.add(v);
      for (const v of Object.values(layout.controls)) s.add(v);
      rt.devHandled = s;
      rt.devHandledBlock = blockTypeId;
    }
    for (let slot = 0; slot < container.size; slot++) {
      if (rt.devHandled.has(slot)) continue;
      const item = container.getItem(slot);
      if (!item) continue;
      if (isUiItem(item.typeId) || this._isDisplayItem(item)) {
        try {
          container.setItem(slot, undefined);
        } catch (e) {}
      } else if (layout.depositStrays) {
        try {
          const network = discoverNetwork(dim, blockPos);
          const res = this.networkManager.insertItemStack(
            network, dim, item, item.amount, this.ItemStack, this.EnchantmentTypes
          );
          if (res && res.remaining > 0) {
            const rem = item.clone();
            rem.amount = res.remaining;
            container.setItem(slot, rem);
          } else {
            container.setItem(slot, undefined);
          }
        } catch (e) {
          try {
            dim.spawnItem(this._stripDisplayLore(item.clone()), dropPos);
            container.setItem(slot, undefined);
          } catch (e2) {}
        }
      } else {
        try {
          dim.spawnItem(this._stripDisplayLore(item.clone()), dropPos);
          container.setItem(slot, undefined);
        } catch (e) {}
      }
    }

    rt.devReady = true;
    if (dirty && this.deviceRegistry) {
      try {
        this.deviceRegistry.saveConfig(key, cfg);
      } catch (e) {}
    }
  }

  /**
   * Pattern Grid encode: read the matrix, match a recipe, write it onto a
   * blank rs:pattern item from the player's inventory, and register it in the
   * network's custom-recipe library.
   */
  // ---------- pattern terminal (tatuto slot scheme) ----------

  /** Control-slot repair for the pattern terminal's 255-slot layout. Every
      button is a drop_one press cell — the click registers when the expected
      stack disappears (amount 1) or shrinks (state buttons carry amount 4/8). */
  _repairPatternControls(container, layout, rt, dim, dropPos, active, network, entity) {
    const clicks = [];
    const c = layout.controls;
    const state = rt.state || {};
    const mode = state.patternMode || "crafting";

    // Slots that legitimately hold rs:gui_* carriers — controls, markers,
    // stonecutter row-hides (gui_hide inside stoneOut cells).
    const uiSlots = new Set(Object.values(c).filter((v) => typeof v === "number" && v >= 0));
    for (const v of [layout.clear, layout.modeMarker, layout.screenMarker, layout.stoneSel]) uiSlots.add(v);
    for (const v of layout.stoneOut) uiSlots.add(v);
    for (let slot = 0; slot < container.size; slot++) {
      if (uiSlots.has(slot)) continue;
      const item = container.getItem(slot);
      if (!item) continue;
      if (this._isGhostItem(item)) {
        try {
          container.setItem(slot, undefined);
        } catch (e) {}
        continue;
      }
      if (isUiItem(item.typeId) && !this._isDisplayItem(item)) {
        try {
          container.setItem(slot, undefined);
        } catch (e) {}
      }
    }

    const wasShown = rt.shownCtl || new Set();
    rt.shownCtl = new Set();
    const setCtl = (slot, typeId, name, clickName, amount = 1, ghost = false) => {
      if (slot == null || slot < 0) return;
      const item = container.getItem(slot);
      // Clamp by the item's real stack cap — asking for more than maxAmount
      // silently writes a smaller stack, which would read back as a press.
      const capOf = (it) => {
        try {
          return it.maxAmount || 1;
        } catch (e) {
          return 1;
        }
      };
      if (!item) {
        if (clickName && rt.controlsReady && wasShown.has(slot)) clicks.push(clickName);
        try {
          container.setItem(slot, this._controlStack(typeId, name, amount, ghost));
        } catch (e) {}
        return;
      }
      const want = Math.min(amount, capOf(item));
      if (item.typeId === typeId) {
        // 'shown' = icon physically present last scan — a press only counts
        // when it was really there; a client-eaten rewrite silently retries.
        rt.shownCtl.add(slot);
        if (item.amount === want - 1 && this._isGhostItem(item) === ghost) {
          if (clickName) clicks.push(clickName); // drop_one press
          try {
            container.setItem(slot, this._controlStack(typeId, name, amount));
          } catch (e) {}
        } else if (item.amount !== want || this._isGhostItem(item) !== ghost) {
          try {
            container.setItem(slot, this._controlStack(typeId, name, amount, ghost));
          } catch (e) {}
        } else if (name != null && item.nameTag !== name) {
          try {
            item.nameTag = name;
            container.setItem(slot, item);
          } catch (e) {}
        }
        return;
      }
      // Foreign stack in a control cell — hand it back, rewrite the icon.
      if (!isUiItem(item.typeId) && !this._isDisplayItem(item)) {
        try {
          dim.spawnItem(this._stripDisplayLore(item), dropPos);
        } catch (e) {}
      }
      try {
        container.setItem(slot, this._controlStack(typeId, name, amount, ghost));
      } catch (e) {}
    };

    const clearIfUi = (slot) => {
      if (slot == null || slot < 0) return;
      const item = container.getItem(slot);
      if (item && isUiItem(item.typeId)) {
        try {
          container.setItem(slot, undefined);
        } catch (e) {}
      }
    };

    // Editor action row: create (8 = enabled art, 4 = disabled), clear, fuzzy.
    // matchCraftingGrid is expensive — cache the result on an editor signature.
    let encSig = "";
    for (const slot of layout.procIn) {
      const it = container.getItem(slot);
      encSig += it ? `${it.typeId}:${it.amount};` : ".";
    }
    for (const slot of [layout.patternIn, layout.output]) {
      const it = container.getItem(slot);
      encSig += it ? `${it.typeId}:${it.amount};` : ".";
    }
    const sigKey = `${mode}|${state.patternFuzzy ? 1 : 0}|${rt.stoneSel || 0}|${encSig}`;
    if (rt._encSig !== sigKey) {
      rt._encSig = sigKey;
      rt.encodeOk = !!this._patternCanEncode(container, layout, mode);
    }
    setCtl(c.create, "rs:gui_create_pattern", "§dEncode Pattern", "create", rt.encodeOk ? 8 : 4);
    setCtl(layout.clear, "rs:gui_pattern_clear", "§cClear Editor", "clearEditor");
    setCtl(c.fuzzy, "rs:gui_pattern_fuzzy", "§eFuzzy mode", "fuzzy", state.patternFuzzy ? 4 : 8);

    // Pattern-type tabs: one flat icon per type, press selects directly.
    const types = [
      [c.typeCrafting, "crafting"],
      [c.typeProcessing, "processing"],
      [c.typeStonecutter, "stonecutter"],
      [c.typeSmithing, "smithing_table"],
    ];
    for (const [slot, m] of types) {
      setCtl(slot, PTYPE_ITEMS[m], `§fPattern: ${m === "smithing_table" ? "Smithing" : m[0].toUpperCase() + m.slice(1)}`, `type:${m}`, 4, true);
    }

    // Left side column: view / deposit / (redstone hidden) / sort dir /
    // sort type / take mode / requests / prev / next.
    setCtl(c.recipeBook, UI_ITEMS.RECIPE_BOOK, "§dRecipe Book", "recipeBook");
    setCtl(c.depositAll, UI_ITEMS.DEPOSIT_ALL, "§aDeposit Inventory", "depositAll");
    // 244 redstone: hidden (no redstone function on a terminal).
    const rd = container.getItem(c.redstone);
    if (!rd || rd.typeId !== "rs:gui_hide") {
      try {
        container.setItem(c.redstone, this._controlStack("rs:gui_hide", " ", 1));
      } catch (e) {}
    }
    setCtl(c.sortDir, UI_ITEMS.SORT_DIR, "§eSort Direction", "sortDir");
    setCtl(c.sortMode, UI_ITEMS.SORT_MODE, "§eSort Mode", "sortMode");
    setCtl(c.takeAmount, UI_ITEMS.TAKE_AMOUNT, " ", "takeAmount");
    setCtl(c.craftRequests, UI_ITEMS.CRAFT_ARROW, "§6Request Craft", "craftRequests");
    rt.pageCount = Math.max(1, Math.ceil((rt.entries || []).length / Math.max(1, layout.pageSize)));
    // Tatuto shows both arrows whenever more than one page exists — paging
    // past an end just clamps, the buttons never hide directionally. The
    // nameTag carries the live page label (same text _setPageLabels writes).
    const cp = Math.floor((state.scroll || 0) / Math.max(1, layout.pageSize)) + 1;
    if (rt.pageCount > 1) {
      setCtl(c.prev, UI_ITEMS.SCROLL_UP, `§b◀ Page ${cp}/${rt.pageCount}`, "prev");
      setCtl(c.next, UI_ITEMS.SCROLL_DOWN, `§bPage ${cp}/${rt.pageCount} ▶`, "next");
    } else {
      clearIfUi(c.prev);
      clearIfUi(c.next);
    }

    // Search icon: amount 4 lights the net-search field (typed box filters
    // client-side when the icon carries a larger count).
    setCtl(c.search, UI_ITEMS.SEARCH, state.query ? `§b${state.query}` : "§bSearch", "search", state.query ? 4 : 8);
    if (state.query) {
      setCtl(c.searchClear, GUI_ITEMS.SEARCH_CLEAR, "§7Clear Search", "searchClear");
    } else {
      clearIfUi(c.searchClear);
    }

    // Markers: 253 = pattern type (dmg = index), 254 = screen state.
    this._writeMarker(container, layout.modeMarker, Math.max(0, PATTERN_TYPES.indexOf(mode)));
    this._writeMarker(container, layout.screenMarker, active ? 0 : 2);

    rt.controlsReady = true;
    return clicks;
  }

  /** Ghost/control refresh for the pattern editor, run after _refreshDisplay:
      per-mode output ghosts, the stonecutter recipe list + selection, and
      cross-mode ghost cleanup. */
  _refreshPatternEditor(entity, container, layout, network, dim, state, rt, active) {
    const mode = state.patternMode || "crafting";

    if (mode === "stonecutter") {
      this._refreshStonecutterEditor(container, layout, rt, state, dim, entity);
      return;
    }
    rt.stoneList = null;

    // Sweep stale row-hides left in stoneOut cells by an earlier stonecutter
    // session — under the other editors those slots are real item cells.
    for (const slot of layout.stoneOut) {
      const it = container.getItem(slot);
      if (it && it.typeId === "rs:gui_hide") {
        try {
          container.setItem(slot, undefined);
        } catch (e) {}
      }
    }

    // stoneSelected marker is only meaningful in the stonecutter editor —
    // reset so a stale damage value can't light a row later.
    this._writeMarker(container, layout.stoneSel, 0);

    if (mode === "smithing_table") {
      const ids = layout.smithIn.map((sl) => {
        const it = container.getItem(sl);
        return it && !isUiItem(it.typeId) && !this._isGhostItem(it) ? it.typeId : null;
      });
      const rec = SMITHING_RECIPES.find(
        (r) => r.template === ids[0] && r.base === ids[1] && r.addition === ids[2]
      );
      this._writeEditorGhost(container, layout.output, rec ? { typeId: rec.out, amount: 1 } : null, rt, "smith");
    } else if (mode !== "crafting") {
      this._writeEditorGhost(container, layout.output, null, rt, "smith");
    }
  }

  /** Write (or clear) a display-only result ghost at an editor slot. `key`
      namespaces rt bookkeeping so different ghosts don't alias. */
  _writeEditorGhost(container, slot, want, rt, key) {
    const k = `ghost_${key}`;
    const cur = container.getItem(slot);
    if (!want) {
      if (cur && this._isGhostItem(cur)) {
        try {
          container.setItem(slot, undefined);
        } catch (e) {}
      }
      rt[k] = null;
      return;
    }
    if (rt[k] === want.typeId && cur && this._isGhostItem(cur) && cur.typeId === want.typeId) return;
    if (cur && !this._isGhostItem(cur) && !isUiItem(cur.typeId)) return; // real item occupies it
    const g = this._ghostStack(want.typeId, Math.min(64, want.amount || 1), `§f${prettyId(want.typeId)}`);
    if (!g) return;
    try {
      container.setItem(slot, g);
      rt[k] = want.typeId;
    } catch (e) {}
  }

  /** Stonecutter editor: input at 72, up to 40 ghost outputs at 150-189,
      selection marker at 230. Pressing an output cell drops one ghost —
      the missing stack marks the row as selected. */
  _refreshStonecutterEditor(container, layout, rt, state, dim, entity) {
    const inItem = container.getItem(layout.matrix[0]); // slot 72
    const inType =
      inItem && !isUiItem(inItem.typeId) && !this._isGhostItem(inItem) && !this._isDisplayItem(inItem)
        ? inItem.typeId
        : null;
    const list = inType ? STONECUTTER[inType] || [] : [];
    if (rt.stoneInput !== inType) {
      rt.stoneInput = inType;
      rt.stoneSel = 0;
      rt.stoneList = null;
    }
    const prevList = rt.stoneList || [];
    rt.stoneList = list;
    rt.stoneSel = Math.min(rt.stoneSel || 0, Math.max(0, list.length - 1));

    for (let i = 0; i < layout.stoneOut.length; i++) {
      const slot = layout.stoneOut[i];
      const phys = container.getItem(slot);
      const want = list[i] || null;

      // Click select: the ghost that was rendered last scan is gone (dropped
      // by the flat_item press) or its stack shrank.
      const prev = prevList[i] || null;
      if (prev) {
        const gone = !phys || (this._isGhostItem(phys) && phys.amount < Math.min(64, prev[1]));
        if (gone && (!phys || this._isGhostItem(phys))) rt.stoneSel = i;
      }

      if (want) {
        const ok = phys && this._isGhostItem(phys) && phys.typeId === want[0] && phys.amount === Math.min(64, want[1]);
        if (!ok) {
          const g = this._ghostStack(want[0], Math.min(64, want[1]), `§f${prettyId(want[0])}`);
          if (g) {
            try {
              container.setItem(slot, g);
            } catch (e) {}
          }
        }
      } else {
        // Beyond the recipe list: a ghost stays selected-flagged? clear to hide.
        if (phys && this._isGhostItem(phys)) {
          try {
            container.setItem(slot, this._controlStack("rs:gui_hide", " ", 1));
          } catch (e) {}
        } else if (!phys || phys.typeId !== "rs:gui_hide") {
          // Real item left over from another editor — bounce it out.
          if (phys && !isUiItem(phys.typeId) && !this._isDisplayItem(phys)) {
            try {
              const p0 = blockPosOf(entity);
              dim.spawnItem(this._stripDisplayLore(phys.clone ? phys.clone() : phys), { x: p0.x + 0.5, y: p0.y + 1, z: p0.z + 0.5 });
            } catch (e) {}
          }
          try {
            container.setItem(slot, this._controlStack("rs:gui_hide", " ", 1));
          } catch (e) {}
        }
      }
    }

    // Selection marker: damage = cell index -> #cur = 731 - i.
    this._writeMarker(container, layout.stoneSel, rt.stoneSel || 0);
  }

  /** Mode-switch cleanup: delete every ghost-marked stack in the editor
      band and bounce real items out of the 150-227 output band (the new
      editor may render over it). Shared input cells 72-149 keep their
      contents — all four editors read them. */
  _purgePatternEditor(container, layout, rt, network, dim, blockPos, state) {
    rt.output = null;
    rt.ghost_smith = null;
    rt.stoneList = null;
    rt.stoneInput = null;
    rt.stoneSel = 0;
    const player = this._nearestPlayer(dim, blockPos, 10);
    const inv = player ? player.getComponent("minecraft:inventory")?.container : null;
    const mode = state.patternMode || "crafting";
    for (let slot = 72; slot <= 227; slot++) {
      const it = container.getItem(slot);
      if (!it) continue;
      if (this._isGhostItem(it) || isUiItem(it.typeId)) {
        try {
          container.setItem(slot, undefined);
        } catch (e) {}
        continue;
      }
      if (this._isDisplayItem(it)) {
        try {
          container.setItem(slot, undefined);
        } catch (e) {}
        continue;
      }
      // Real items in the output band are only valid for the processing
      // editor — eject them into the player's hands on other tabs.
      if (slot >= 150 && mode !== "processing") {
        try {
          container.setItem(slot, undefined);
        } catch (e) {}
        let leftover = it;
        if (inv) {
          try {
            leftover = inv.addItem(this._stripDisplayLore(it.clone ? it.clone() : it));
          } catch (e) {}
        }
        if (leftover) {
          try {
            dim.spawnItem(this._stripDisplayLore(it.clone ? it.clone() : it), { x: blockPos.x + 0.5, y: blockPos.y + 1, z: blockPos.z + 0.5 });
          } catch (e) {}
        }
      }
    }
  }

  /** Clear Editor button: hand the current mode's input cells back. */
  _clearPatternEditor(container, layout, network, dim, blockPos, state) {
    const mode = state.patternMode || "crafting";
    const ranges =
      mode === "processing"
        ? [layout.procIn, layout.procOut]
        : mode === "smithing_table"
        ? [layout.smithIn]
        : mode === "stonecutter"
        ? [[layout.matrix[0]]]
        : [layout.matrix];
    for (const range of ranges) {
      for (const slot of range) {
        const it = container.getItem(slot);
        if (!it || isUiItem(it.typeId) || this._isDisplayItem(it) || this._isGhostItem(it)) continue;
        try {
          container.setItem(slot, undefined);
        } catch (e) {}
        if (network && network.active) {
          try {
            const res = this.networkManager.insertSerializedItem(
              network, dim, this._serializeClean(it), it.amount, this.ItemStack, this.EnchantmentTypes
            );
            if (res.remaining > 0) {
              const left = deserializeItem(this._serializeClean(it), res.remaining, this.ItemStack, this.EnchantmentTypes);
              dim.spawnItem(left, { x: blockPos.x + 0.5, y: blockPos.y + 1, z: blockPos.z + 0.5 });
            }
          } catch (e) {}
        } else {
          try {
            dim.spawnItem(this._stripDisplayLore(it.clone ? it.clone() : it), { x: blockPos.x + 0.5, y: blockPos.y + 1, z: blockPos.z + 0.5 });
          } catch (e) {}
        }
      }
    }
  }

  /** Whether the Create button can encode for the current mode. */
  _patternCanEncode(container, layout, mode) {
    try {
      if (mode === "crafting") {
        const grid9 = layout.matrix.map((sl) => {
          const it = container.getItem(sl);
          return it && !isUiItem(it.typeId) && !this._isGhostItem(it) ? it.typeId : null;
        });
        let customRecipes = [];
        try {
          customRecipes = this.store.get(CUSTOM_RECIPES_KEY) || [];
        } catch (e) {}
        return Boolean(matchCraftingGrid(grid9, customRecipes));
      }
      if (mode === "smithing_table") {
        const ids = layout.smithIn.map((sl) => {
          const it = container.getItem(sl);
          return it ? it.typeId : null;
        });
        return Boolean(SMITHING_RECIPES.find((r) => r.template === ids[0] && r.base === ids[1] && r.addition === ids[2]));
      }
      if (mode === "stonecutter") {
        const it = container.getItem(layout.matrix[0]);
        return Boolean(it && STONECUTTER[it.typeId] && STONECUTTER[it.typeId].length);
      }
      // processing: any input + any output item
      const hasIn = layout.procIn.some((sl) => {
        const it = container.getItem(sl);
        return it && !isUiItem(it.typeId) && !this._isGhostItem(it);
      });
      const hasOut = layout.procOut.some((sl) => {
        const it = container.getItem(sl);
        return it && !isUiItem(it.typeId) && !this._isGhostItem(it) && !this._isDisplayItem(it);
      });
      return hasIn && hasOut;
    } catch (e) {
      return false;
    }
  }

  /** Consume one blank rs:pattern (pattern-in slot first, player inventory
      second) and emit the encoded stack into pattern-out, player inventory,
      or the world. Returns true on success. */
  /** tatuto's pattern tooltip: §9Outputs / §9Inputs summed lists (max 8
      lines each, then "… +N"), plus the fuzzy-mode line when set. `tail`
      appends a trailing hint line (e.g. where the pattern gets used). */
  _patternLore(pdata, tail) {
    const lore = [];
    if (pdata.fuzzy) lore.push("§eFuzzy Mode");
    const emit = (head, list) => {
      lore.push(`§9${head}`);
      const sums = new Map();
      for (const e of list || []) {
        if (!e) continue;
        const t = e.typeId || e.out, n = e.count || e.amount || 1;
        if (t) sums.set(t, (sums.get(t) || 0) + n);
      }
      const arr = [...sums];
      for (const [typeId, n] of arr.slice(0, 8)) lore.push(`§7 ${n} x ${prettyId(typeId)}`);
      if (arr.length > 8) lore.push(`§7 ... +${arr.length - 8}`);
    };
    emit("Outputs", [{ typeId: pdata.out, count: pdata.count || 1 }]);
    emit("Inputs", pdata.inputs);
    if (pdata.machine) lore.push(`§9Machine: §7${prettyId(pdata.machine === "smithing" ? "minecraft:smithing_table" : `minecraft:${pdata.machine}_block`)}`);
    if (tail) lore.push(tail);
    return lore;
  }

  _emitPattern(container, layout, player, dim, pdata, nameTag, lore) {
    const inv = player.getComponent("minecraft:inventory")?.container;
    const blankIn = (() => {
      const it = container.getItem(layout.patternIn);
      return it && it.typeId === "rs:pattern" && !it.getDynamicProperty("rs:pattern_data");
    })();
    let patSlot = -1;
    if (!blankIn && inv) {
      for (let i = 0; i < inv.size; i++) {
        const it = inv.getItem(i);
        if (it && it.typeId === "rs:pattern" && !it.getDynamicProperty("rs:pattern_data")) {
          patSlot = i;
          break;
        }
      }
    }
    if (!blankIn && patSlot < 0) {
      try {
        player.sendMessage("§c[RS] Put a §bBlank Pattern§c in the pattern slot (or carry one) to encode.");
      } catch (e) {}
      return false;
    }

    let stack;
    try {
      stack = new this.ItemStack("rs:pattern", 1);
      stack.setDynamicProperty("rs:pattern_data", JSON.stringify(pdata));
      stack.nameTag = nameTag;
      stack.setLore(lore);
    } catch (e) {
      return false;
    }

    // Consume one blank.
    try {
      if (blankIn) {
        const held = container.getItem(layout.patternIn);
        if (held.amount > 1) {
          held.amount -= 1;
          container.setItem(layout.patternIn, held);
        } else {
          container.setItem(layout.patternIn, undefined);
        }
      } else {
        const held = inv.getItem(patSlot);
        if (held.amount > 1) {
          held.amount -= 1;
          inv.setItem(patSlot, held);
        } else {
          inv.setItem(patSlot, undefined);
        }
      }
    } catch (e) {
      return false;
    }

    // Emit: pattern-out first, then the player's inventory, then the world.
    try {
      const out = container.getItem(layout.patternOut);
      if (!out) {
        container.setItem(layout.patternOut, stack);
        return true;
      }
    } catch (e) {}
    try {
      const leftover = inv ? inv.addItem(stack) : stack;
      if (leftover) {
        dim.spawnItem(leftover, { x: player.location.x, y: player.location.y + 0.5, z: player.location.z });
      }
    } catch (e) {}
    return true;
  }

  /** Stonecutter encode: input item + selected output from the ghost list. */
  _encodeStonecutter(container, layout, network, dim, entity, blockPos, state) {
    const player = this._nearestPlayer(dim, blockPos, 8);
    if (!player) return;
    const rt = this.runtime.get(entity.id) || {};
    const rt_sel = rt.stoneSel;
    const inItem = container.getItem(layout.matrix[0]);
    const inType = inItem && !isUiItem(inItem.typeId) && !this._isGhostItem(inItem) ? inItem.typeId : null;
    const list = inType ? STONECUTTER[inType] || [] : [];
    if (!inType || !list.length) {
      try {
        player.sendMessage("§c[RS] Place a stonecuttable block in the input slot first.");
      } catch (e) {}
      return;
    }
    const sel = Math.min(rt_sel || 0, list.length - 1);
    const [out, count] = list[Math.max(0, sel)];
    const pdata = {
      out,
      count,
      inputs: [{ typeId: inType, count: 1 }],
      processing: true,
      machine: "stonecutter",
    };
    const ok = this._emitPattern(
      container, layout, player, dim, pdata, `§5Stonecutter: ${prettyId(out)}`,
      this._patternLore(pdata, "§8Insert into a Crafter — processed by a network stonecutter.")
    );
    if (ok) {
      try {
        player.sendMessage(`§a[RS] Encoded pattern: ${count}x ${prettyId(out)}`);
      } catch (e) {}
    }
  }

  _encodeFromMatrix(container, layout, network, dim, entity, blockPos, state) {
    const player = this._nearestPlayer(dim, blockPos, 8);
    if (!player) {
      this._log("encode: no player within 8 blocks");
      return;
    }
    const grid9 = layout.matrix.map((s) => {
      const it = container.getItem(s);
      return it ? it.typeId : null;
    });
    let customRecipes = [];
    try {
      customRecipes = this.store.get(CUSTOM_RECIPES_KEY) || [];
    } catch (e) {}
    const match = matchCraftingGrid(grid9, customRecipes);
    this._log(`encode: grid=[${grid9.map((t) => t || "-").join(",")}] match=${match ? match.outputTypeId : "none"}`);
    if (!match) {
      try {
        player.sendMessage("§c[RS] No recipe matches that arrangement.");
      } catch (e) {}
      return;
    }

    // Inputs for the pattern item, collapsed to {typeId, count}.
    const counts = new Map();
    for (const t of grid9) {
      if (t) counts.set(t, (counts.get(t) || 0) + 1);
    }
    const inputs = [...counts.entries()].map(([typeId, count]) => ({ typeId, count }));
    const recipe = {
      outputTypeId: match.outputTypeId,
      outputCount: match.outputCount || 1,
      inputs,
      fuzzy: !!(state && state.patternFuzzy),
    };

    // Consume one blank rs:pattern — the pattern slot first, then inventory.
    const inv = player.getComponent("minecraft:inventory")?.container;
    const useSlot = layout.patternIn != null
      && (() => {
        const it = container.getItem(layout.patternIn);
        return it && it.typeId === "rs:pattern" && !it.getDynamicProperty("rs:pattern_data");
      })();
    let patSlot = -1;
    if (!useSlot && inv) {
      for (let i = 0; i < inv.size; i++) {
        const it = inv.getItem(i);
        if (it && it.typeId === "rs:pattern" && !it.getDynamicProperty("rs:pattern_data")) {
          patSlot = i;
          break;
        }
      }
    }
    if (!useSlot && patSlot < 0) {
      this._log("encode: no blank pattern found (slot+inventory)");
      try {
        player.sendMessage("§c[RS] Put a §bBlank Pattern§c in the pattern slot (or carry one) to encode.");
      } catch (e) {}
      return;
    }

    let stack;
    try {
      stack = new this.ItemStack("rs:pattern", 1);
      stack.setDynamicProperty(
        "rs:pattern_data",
        JSON.stringify({ out: recipe.outputTypeId, count: recipe.outputCount, inputs: recipe.inputs, fuzzy: recipe.fuzzy || undefined })
      );
      stack.nameTag = `§bPattern: ${prettyId(recipe.outputTypeId)}`;
      stack.setLore(
        this._patternLore(
          { out: recipe.outputTypeId, count: recipe.outputCount, inputs: recipe.inputs, fuzzy: recipe.fuzzy },
          "§8Insert into a Crafter to autocraft."
        )
      );
    } catch (e) {
      this._log(`encode: pattern item build failed: ${e?.message || e}`);
      return;
    }

    try {
      if (useSlot) {
        const held = container.getItem(layout.patternIn);
        if (held.amount > 1) {
          held.amount -= 1;
          container.setItem(layout.patternIn, held);
        } else {
          container.setItem(layout.patternIn, undefined);
        }
      } else {
        const held = inv.getItem(patSlot);
        if (held.amount > 1) {
          held.amount -= 1;
          inv.setItem(patSlot, held);
        } else {
          inv.setItem(patSlot, undefined);
        }
      }
      // pattern-out slot first, then the player's hands, then the world.
      const out = layout.patternOut != null ? container.getItem(layout.patternOut) : null;
      if (layout.patternOut != null && !out) {
        container.setItem(layout.patternOut, stack);
        stack = null;
      }
      if (stack) {
        const leftover = inv ? inv.addItem(stack) : stack;
        if (leftover) {
          dim.spawnItem(leftover, { x: player.location.x, y: player.location.y + 0.5, z: player.location.z });
        }
      }
    } catch (e) {
      return;
    }

    // Register in the network's recipe library (same store the Request Craft
    // list and the crafting matcher read).
    try {
      const recipes = this.store.get(CUSTOM_RECIPES_KEY) || [];
      const idx = recipes.findIndex((r) => r.outputTypeId === recipe.outputTypeId);
      if (idx >= 0) recipes[idx] = recipe;
      else recipes.push(recipe);
      this.store.set(CUSTOM_RECIPES_KEY, recipes);
    } catch (e) {}

    this._log(`encode: wrote pattern ${recipe.outputTypeId}x${recipe.outputCount}`);
    try {
      player.sendMessage(`§a[RS] Encoded pattern: ${recipe.outputCount}x ${prettyId(recipe.outputTypeId)}`);
    } catch (e) {}
  }

  /**
   * Processing-pattern encode: the matrix declares the inputs the crafter
   * pushes into its faced container; the REAL item sitting in the output
   * slot declares what the processing should produce (no recipe needed —
   * e.g. push raw ore into a furnace, expect ingots back via an Importer).
   */
  _encodeProcessing(container, layout, network, dim, blockPos, state = null) {
    const player = this._nearestPlayer(dim, blockPos, 8);
    if (!player) {
      this._log("encodeProc: no player within 8 blocks");
      return;
    }

    const mode = state && state.patternMode ? state.patternMode : "processing";
    const smith = (mode === "smithing" || mode === "smithing_table") && layout.smithIn;
    const inSlots = smith ? layout.smithIn : (layout.procIn || layout.matrix);

    // Smithing output comes from the recipe table (its result cell is a
    // display ghost); processing output is the player's declared item in the
    // right-hand panel.
    let outType = null;
    let outCount = 1;
    let outItem = null;
    if (smith) {
      const ids = layout.smithIn.map((sl) => {
        const it = container.getItem(sl);
        return it ? it.typeId : null;
      });
      const rec = SMITHING_RECIPES.find(
        (r) => r.template === ids[0] && r.base === ids[1] && r.addition === ids[2]
      );
      if (!rec) {
        try {
          player.sendMessage("§c[RS] That template/base/addition set has no smithing result.");
        } catch (e) {}
        return;
      }
      outType = rec.out;
    } else {
      const outSlot = layout.procOut
        ? layout.procOut.find((s) => {
            const it = container.getItem(s);
            return it && !isUiItem(it.typeId) && !this._isDisplayItem(it) && !this._isGhostItem(it);
          }) ?? layout.procOut[0]
        : layout.output;
      outItem = container.getItem(outSlot);
      if (!outItem || isUiItem(outItem.typeId) || this._isDisplayItem(outItem) || this._isGhostItem(outItem)) {
        try {
          player.sendMessage("§c[RS] Place the item to produce in the output panel, then Create.");
        } catch (e) {}
        return;
      }
      outType = outItem.typeId;
      outCount = Math.max(1, outItem.amount);
    }

    const counts = new Map();
    for (const s of inSlots) {
      const it = container.getItem(s);
      if (it && !this._isGhostItem(it)) counts.set(it.typeId, (counts.get(it.typeId) || 0) + (it.amount || 1));
    }
    if (counts.size === 0) {
      try {
        player.sendMessage(smith
          ? "§c[RS] Put template, base and addition in the smithing row first."
          : "§c[RS] Put input ingredients in the left panel first.");
      } catch (e) {}
      return;
    }
    const inputs = [...counts.entries()].map(([typeId, count]) => ({ typeId, count }));
    const recipe = {
      outputTypeId: outType,
      outputCount: outCount,
      inputs,
      processing: true,
    };
    if (smith) recipe.machine = "smithing";
    // Chosen-enchant encoding: an enchanted item in the output slot fixes the
    // pattern's enchants; an enchanted_book output (book+lapis inputs) forces
    // the enchanting machine even though out != input.
    let enchants = [];
    try {
      const ench = outItem && outItem.getComponent && outItem.getComponent("minecraft:enchantable");
      for (const e of (ench ? ench.getEnchantments() || [] : [])) {
        enchants.push({ id: (e.type && e.type.id) || String(e.type), level: e.level || 1 });
      }
    } catch (e) {}
    const hasLapisInput = inputs.some((i) => i.typeId === "minecraft:lapis_lazuli");
    if (enchants.length) {
      recipe.machine = "enchanting";
      recipe.enchants = enchants;
    } else if (outType === "minecraft:enchanted_book" && hasLapisInput) {
      recipe.machine = "enchanting";
    }

    const inv = player.getComponent("minecraft:inventory")?.container;
    const useSlot = layout.patternIn != null
      && (() => {
        const it = container.getItem(layout.patternIn);
        return it && it.typeId === "rs:pattern" && !it.getDynamicProperty("rs:pattern_data");
      })();
    let patSlot = -1;
    if (!useSlot && inv) {
      for (let i = 0; i < inv.size; i++) {
        const it = inv.getItem(i);
        if (it && it.typeId === "rs:pattern" && !it.getDynamicProperty("rs:pattern_data")) {
          patSlot = i;
          break;
        }
      }
    }
    if (!useSlot && patSlot < 0) {
      this._log("encode: no blank pattern found (slot+inventory)");
      try {
        player.sendMessage("§c[RS] Put a §bBlank Pattern§c in the pattern slot (or carry one) to encode.");
      } catch (e) {}
      return;
    }

    let stack;
    try {
      stack = new this.ItemStack("rs:pattern", 1);
      const pdata = { out: recipe.outputTypeId, count: recipe.outputCount, inputs: recipe.inputs, processing: true };
      if (recipe.machine) pdata.machine = recipe.machine;
      if (recipe.enchants) pdata.enchants = recipe.enchants;
      stack.setDynamicProperty("rs:pattern_data", JSON.stringify(pdata));
      stack.nameTag = recipe.machine === "smithing" ? `§5Smithing: ${prettyId(recipe.outputTypeId)}` : `§5Processing: ${prettyId(recipe.outputTypeId)}`;
      const procLore = this._patternLore(
        { out: recipe.outputTypeId, count: recipe.outputCount, inputs: recipe.inputs, machine: recipe.machine },
        recipe.machine === "enchanting"
          ? "§8Insert into a Crafter — the network Enchanting Table applies the named enchant."
          : "§8Insert into a Crafter — processed by a network workstation."
      );
      if (recipe.enchants) {
        procLore.push(`§dEnchants: §f${recipe.enchants.map((e) => `${prettyId(e.id)} ${e.level}`).join(", ")}`);
      }
      stack.setLore(procLore);
    } catch (e) {
      return;
    }

    try {
      if (useSlot) {
        const held = container.getItem(layout.patternIn);
        if (held.amount > 1) {
          held.amount -= 1;
          container.setItem(layout.patternIn, held);
        } else {
          container.setItem(layout.patternIn, undefined);
        }
      } else {
        const held = inv.getItem(patSlot);
        if (held.amount > 1) {
          held.amount -= 1;
          inv.setItem(patSlot, held);
        } else {
          inv.setItem(patSlot, undefined);
        }
      }
      // pattern-out slot first, then the player's hands, then the world.
      const out = layout.patternOut != null ? container.getItem(layout.patternOut) : null;
      if (layout.patternOut != null && !out) {
        container.setItem(layout.patternOut, stack);
        stack = null;
      }
      if (stack) {
        const leftover = inv ? inv.addItem(stack) : stack;
        if (leftover) {
          dim.spawnItem(leftover, { x: player.location.x, y: player.location.y + 0.5, z: player.location.z });
        }
      }
    } catch (e) {
      return;
    }

    // The declared output stays in the editor — it IS the pattern's data.

    // Register so findRecipeByOutput resolves the push-inputs for the crafter.
    try {
      const recipes = this.store.get(CUSTOM_RECIPES_KEY) || [];
      const idx = recipes.findIndex((r) => r.outputTypeId === recipe.outputTypeId && r.processing === true);
      if (idx >= 0) recipes[idx] = recipe;
      else recipes.push(recipe);
      this.store.set(CUSTOM_RECIPES_KEY, recipes);
    } catch (e) {}

    try {
      player.sendMessage(`§a[RS] Encoded processing pattern: ${recipe.outputCount}x ${prettyId(recipe.outputTypeId)}`);
    } catch (e) {}
  }

  // ---------- lifecycle ----------

  /** A terminal block was placed: make sure it has a UI entity. The unowned
      instance doubles as the first-click fast path — the first player to
      open it adopts it via ensureEntityFor. */
  onBlockPlaced(dim, blockPos, blockTypeId) {
    this.ensureEntity(dim, blockPos, entityTypeForBlock(blockTypeId), blockTypeId);
  }

  /** Block-interact entry point: ensure the right screen entity exists for
      this device — a per-player instance for grid-type screens (keyed to the
      clicking player) or the shared device screen otherwise. */
  onTerminalInteract(dim, blockPos, blockTypeId, player) {
    const entityType = entityTypeForBlock(blockTypeId);
    if (player && PLAYER_SCREEN_ENTITY_TYPES.has(entityType)) {
      this.ensureEntityFor(dim, blockPos, entityType, blockTypeId, player);
      return;
    }
    this.onBlockPlaced(dim, blockPos, blockTypeId);
  }

  /** Scroll-wheel paging: the wheel changes the hotbar selection even while a
      chest-style screen is open (server-side it arrives as a hotbar slot
      change). Map it to the same page/batch controls the on-screen buttons
      drive — down = next page / +batch, up = prev page / -batch. Only applies
      to the player's own per-player instance, so scrolling never disturbs
      someone else's view. */
  onHotbarScroll(player, oldSlot, newSlot) {
    if (typeof oldSlot !== "number" || typeof newSlot !== "number" || oldSlot === newSlot) return;
    // Hotbar is 0..8 and wraps — a scroll off an end lands on the other side.
    let delta = newSlot - oldSlot;
    if (delta > 4) delta -= 9;
    else if (delta < -4) delta += 9;
    if (!delta) return;
    const dim = player.dimension;
    let near = [];
    try {
      near = dim.getEntities({ location: player.location, maxDistance: 8 }) || [];
    } catch (e) {
      return;
    }
    const entity = near.find((e) => {
      try {
        return PLAYER_SCREEN_ENTITY_TYPES.has(e.typeId) &&
          e.getDynamicProperty("rs:owner") === player.id;
      } catch (err) {
        return false;
      }
    });
    if (!entity) return;
    const rt = this.runtime.get(entity.id);
    const state = rt && rt.state;
    if (!state) return;

    const home = (() => {
      try {
        return entity.getDynamicProperty("rs:home") || null;
      } catch (e) {
        return null;
      }
    })();
    const key = home ? `${home}|owner:${player.id}` : null;

    if (state.view === "confirm" && state.confirm) {
      const c = state.confirm;
      c.batches = Math.max(1, Math.min(64, (c.batches || 1) + (delta > 0 ? 1 : -1)));
    } else {
      let pageSize = 81;
      if (home) {
        try {
          const { location } = parsePosKey(home);
          const layout = layoutForBlock(dim.getBlock(location)?.typeId);
          if (layout && layout.pageSize) pageSize = layout.pageSize;
        } catch (e) {}
      }
      state.scroll = Math.max(0, (state.scroll || 0) + (delta > 0 ? pageSize : -pageSize));
    }
    rt.forceRefresh = true;
    if (key) {
      try {
        this.saveState(key, state);
      } catch (e) {}
    }
  }

  /** Clean up when a device block is broken: drain real items from every
      screen instance anchored here (including per-player instances) back
      into the network, remove the entities, and delete their state keys. */
  onBlockBreak(dim, blockPos, blockTypeId) {
    const entityType = entityTypeForBlock(blockTypeId);
    const center = { x: blockPos.x + 0.5, y: blockPos.y + 0.5, z: blockPos.z + 0.5 };
    const key = posKey(dim.id, blockPos);
    // Every instance anchored here — tagged to this block, or an untagged
    // stray physically inside it. Per-player instances die with the block.
    let entities = [];
    try {
      entities = (dim.getEntities({ type: entityType, location: center, maxDistance: 1.6 }) || [])
        .filter((e) => {
          try {
            const h = e.getDynamicProperty("rs:home");
            if (h) return h === key;
            const l = e.location;
            const dx = l.x - center.x, dy = l.y - center.y, dz = l.z - center.z;
            return dx * dx + dy * dy + dz * dz < 0.55 * 0.55;
          } catch (err) {
            return false;
          }
        });
    } catch (e) {}
    if (!entities.length) {
      this.deleteState(key);
      return;
    }
    const network = (() => {
      try {
        return discoverNetwork(dim, blockPos);
      } catch (e) {
        return null;
      }
    })();

    for (const entity of entities) {
      const inv = entity.getComponent("minecraft:inventory");
      const container = inv && inv.container;

      if (container) {
      if (blockTypeId === "rs:disk_drive") {
        for (let i = 0; i < 8; i++) {
          const item = container.getItem(i);
          if (item && !isUiItem(item.typeId) && !this._isDisplayItem(item)) {
            try {
              dim.spawnItem(item.clone(), { x: center.x, y: center.y + 0.6, z: center.z });
            } catch (e) {}
          }
        }
        try {
          this.networkManager.deleteDriveData(key);
        } catch (e) {}
      } else {
        const layout = layoutForBlock(blockTypeId);
        if (layout.device) {
          // Patterns/upgrades in a device screen are physical config items —
          // drop them like the Java mod does on break.
          for (let slot = 0; slot < container.size; slot++) {
            const item = container.getItem(slot);
            if (!item || isUiItem(item.typeId) || this._isDisplayItem(item)) continue;
            try {
              dim.spawnItem(this._stripDisplayLore(item.clone()), { x: center.x, y: center.y + 0.6, z: center.z });
            } catch (e) {}
          }
          this.runtime.delete(entity.id);
          try {
            entity.remove();
          } catch (e) {}
          return;
        }
        // Matrix contents are real — drop them.
        for (const slot of layout.matrix) {
          const item = container.getItem(slot);
          if (item && !isUiItem(item.typeId) && !this._isDisplayItem(item)) {
            try {
              dim.spawnItem(this._stripDisplayLore(item.clone()), { x: center.x, y: center.y + 0.6, z: center.z });
            } catch (e) {}
          }
        }
        // Storage slots hold fake display items in v3, but real items can
        // linger here (strays, or materialized leftovers from the old v2
        // entity model). Reabsorb anything real so nothing is lost on break.
        for (let slot = 0; slot < container.size; slot++) {
          if (layout.matrix.includes(slot)) continue;
          const item = container.getItem(slot);
          if (!item || isUiItem(item.typeId) || this._isDisplayItem(item)) continue;
          if (network && network.active) {
            const res = this.networkManager.insertSerializedItem(
              network, dim, this._serializeClean(item), item.amount, this.ItemStack, this.EnchantmentTypes
            );
            if (res.remaining > 0) {
              try {
                const leftover = deserializeItem(this._serializeClean(item), res.remaining, this.ItemStack, this.EnchantmentTypes);
                dim.spawnItem(leftover, { x: center.x, y: center.y + 0.6, z: center.z });
              } catch (e) {}
            }
          } else {
            try {
              dim.spawnItem(this._stripDisplayLore(item.clone()), { x: center.x, y: center.y + 0.6, z: center.z });
            } catch (e) {}
          }
        }
      }
    }

      try {
        entity.remove();
      } catch (e) {}
      this.runtime.delete(entity.id);
      const ownerId = (() => {
        try {
          return entity.getDynamicProperty("rs:owner") || null;
        } catch (e) {
          return null;
        }
      })();
      this.deleteState(ownerId ? `${key}|owner:${ownerId}` : key);
    }
    this.deleteState(key);
  }
}

/** Integer block position of an entity's location. */
function blockPosOf(entity) {
  const loc = entity.location;
  return { x: Math.floor(loc.x), y: Math.floor(loc.y), z: Math.floor(loc.z) };
}
