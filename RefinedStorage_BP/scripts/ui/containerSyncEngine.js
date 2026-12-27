/**
 * Real-Time Container Entity Sync Engine for Refined Storage Bedrock.
 *
 * Backs Grid, Crafting Grid, Fluid Grid, and Disk Drive blocks with invisible
 * native Bedrock container entities (`rs:grid_ui` 54-slot, `rs:disk_drive_ui` 9-slot)
 * so players get:
 *   - ZERO screen reloads on click
 *   - Real native drag-and-drop & shift-click
 *   - Real live 36-slot player inventory
 *   - Automatic native 3D/2D rendering & tooltips for ALL vanilla & modded items
 *   - Live 3x3 crafting inside the Crafting Grid with auto-refill from RS storage
 *   - Live 8-bay Disk Drive drag-and-drop insertion & ejection
 */

import { RS_BLOCKS, parsePosKey, prettyId } from "../config.js";
import {
  DISK_ID_PROP,
  getDiskSpec,
  isAnyDiskType,
  isFluidDiskType,
  isItemDiskType,
} from "../storage/diskManager.js";
import {
  deserializeItem,
  getItemSignature,
  serializeItem,
} from "../storage/itemSerializer.js";
import { discoverNetwork } from "../network/networkGraph.js";
import { matchCraftingGrid } from "../crafting/craftingMatcher.js";

export const RS_GRID_ENTITY = "rs:grid_ui";
export const RS_DRIVE_ENTITY = "rs:disk_drive_ui";
export const RS_CONTAINER_TITLE_PREFIX = "§r§s§r";

export const UI_ITEMS = {
  SEARCH: "rs:ui_search",
  SORT_MODE: "rs:ui_sort_mode",
  SORT_DIR: "rs:ui_sort_dir",
  LIST_TYPE: "rs:ui_list_type",
  REDSTONE: "rs:ui_redstone",
  DEPOSIT_ALL: "rs:ui_deposit_all",
  TAB_SWITCH: "rs:ui_tab_switch",
  SCROLL_UP: "rs:ui_scroll_up",
  SCROLL_DOWN: "rs:ui_scroll_down",
  CLEAR_CRAFT: "rs:ui_clear_craft",
  CRAFT_ARROW: "rs:ui_craft_arrow",
  FILLER: "rs:ui_filler",
  DRIVE_INFO: "rs:ui_drive_info",
};

const ALL_UI_ITEM_IDS = new Set(Object.values(UI_ITEMS));

export const CRAFT_MATRIX_SLOTS = [28, 29, 30, 37, 38, 39, 46, 47, 48];
export const CRAFT_CLEAR_SLOT = 31;
export const CRAFT_ARROW_SLOT = 41;
export const CRAFT_OUTPUT_SLOT = 43;
export const CRAFT_FILLER_SLOTS = [
  27, 32, 33, 34, 35,
  36, 40, 42, 44,
  45, 49, 50, 51, 52, 53,
];

const RS_LORE_PREFIX = "§7RS Stored: ";

export function isUiControlItem(typeId) {
  return typeof typeId === "string" && (ALL_UI_ITEM_IDS.has(typeId) || typeId.startsWith("rs:ui_"));
}

export function isContainerBlock(blockTypeId) {
  return (
    blockTypeId === RS_BLOCKS.GRID ||
    blockTypeId === RS_BLOCKS.CRAFTING_GRID ||
    blockTypeId === RS_BLOCKS.FLUID_GRID ||
    blockTypeId === RS_BLOCKS.DISK_DRIVE
  );
}

function titleForMode(mode) {
  if (mode === "crafting_grid") return `${RS_CONTAINER_TITLE_PREFIX}Crafting Grid`;
  if (mode === "fluid_grid") return `${RS_CONTAINER_TITLE_PREFIX}Fluid Grid`;
  if (mode === "disk_drive") return `${RS_CONTAINER_TITLE_PREFIX}Disk Drive`;
  return `${RS_CONTAINER_TITLE_PREFIX}Grid`;
}

function defaultModeForBlock(blockTypeId) {
  if (blockTypeId === RS_BLOCKS.CRAFTING_GRID) return "crafting_grid";
  if (blockTypeId === RS_BLOCKS.FLUID_GRID) return "fluid_grid";
  if (blockTypeId === RS_BLOCKS.DISK_DRIVE) return "disk_drive";
  return "grid";
}

function stripRsStoredLore(item) {
  if (!item || typeof item.getLore !== "function" || typeof item.setLore !== "function") return item;
  const lore = item.getLore() || [];
  const cleaned = lore.filter((line) => !line.startsWith(RS_LORE_PREFIX));
  if (cleaned.length !== lore.length) {
    const clone = typeof item.clone === "function" ? item.clone() : item;
    clone.setLore(cleaned);
    return clone;
  }
  return item;
}

export class ContainerSyncEngine {
  constructor(deps) {
    this.store = deps.store;
    this.networkManager = deps.networkManager;
    this.diskManager = deps.diskManager;
    this.fluidRegistry = deps.fluidRegistry;
    this.ItemStack = deps.ItemStack;
    this.EnchantmentTypes = deps.EnchantmentTypes || null;
    this.openSearchModalFn = deps.openSearchModalFn || null;
    this.entityStates = new Map();
    this.pendingSearchPlayers = new Set();
  }

  _makeControlStack(typeId, name, lore = []) {
    const stack = new this.ItemStack(typeId, 1);
    stack.nameTag = name;
    if (lore.length > 0 && typeof stack.setLore === "function") {
      stack.setLore(lore);
    }
    return stack;
  }

  _makeDisplayStack(entry, desiredAmount) {
    const cleanSerialized = {
      ...entry.item,
      lore: (entry.item.lore || []).filter((line) => !line.startsWith(RS_LORE_PREFIX)),
    };
    let safeAmount = Math.max(1, desiredAmount);
    try {
      const probe = new this.ItemStack(cleanSerialized.typeId, 1);
      const maxAmt = Math.max(1, probe.maxAmount || 64);
      safeAmount = Math.min(safeAmount, maxAmt);
    } catch {
      return null;
    }
    const stack = deserializeItem(cleanSerialized, safeAmount, this.ItemStack, this.EnchantmentTypes);
    if (!stack) return null;
    if (typeof stack.setLore === "function") {
      stack.setLore([...cleanSerialized.lore, `${RS_LORE_PREFIX}§f${entry.count.toLocaleString()}`]);
    }
    return stack;
  }

  _safeMaxAmount(typeId) {
    try {
      const probe = new this.ItemStack(typeId, 1);
      return Math.max(1, probe.maxAmount || 64);
    } catch {
      return 64;
    }
  }

  _insertOrReturn(net, dim, pos, player, item) {
    if (!item || isUiControlItem(item.typeId)) return;
    const clean = stripRsStoredLore(item);
    const serialized = serializeItem(clean);
    const { inserted, remaining } = this.networkManager.insertSerializedItem(
      net,
      dim,
      serialized,
      clean.amount,
      this.ItemStack,
      this.EnchantmentTypes,
    );
    if (remaining > 0) {
      const remStack = deserializeItem(serialized, remaining, this.ItemStack, this.EnchantmentTypes);
      this._giveOrDrop(dim, pos, player, remStack);
      if (player && typeof player.sendMessage === "function") {
        if (inserted === 0) {
          player.sendMessage("§c[RS] No free Item Storage Disk in network — item returned to your inventory.");
        } else {
          player.sendMessage(`§e[RS] Storage full — stored ${inserted}, returned ${remaining}.`);
        }
      }
    }
  }

  _makeDiskStack(typeId, diskId) {
    const stack = new this.ItemStack(typeId, 1);
    if (typeof stack.setDynamicProperty === "function") {
      stack.setDynamicProperty(DISK_ID_PROP, diskId);
    }
    this.diskManager.refreshDiskLore(stack, diskId);
    return stack;
  }

  _getCustomRecipes() {
    const recipes = this.store?.get("recipes", []);
    return Array.isArray(recipes) ? recipes : [];
  }

  /**
   * Ensure an invisible RS container entity exists inside the given RS block.
   */
  ensureEntityForBlock(dimension, pos, blockTypeId, blockKey) {
    if (!isContainerBlock(blockTypeId)) return null;
    const entityType = blockTypeId === RS_BLOCKS.DISK_DRIVE ? RS_DRIVE_ENTITY : RS_GRID_ENTITY;
    const center = { x: pos.x + 0.5, y: pos.y + 0.01, z: pos.z + 0.5 };

    const existing = this.findEntityAt(dimension, center, entityType);
    if (existing) {
      if (typeof existing.setDynamicProperty === "function") {
        existing.setDynamicProperty("rs:block_key", blockKey);
      }
      return existing;
    }

    try {
      const entity = dimension.spawnEntity(entityType, center);
      const mode = defaultModeForBlock(blockTypeId);
      entity.nameTag = titleForMode(mode);
      if (typeof entity.setDynamicProperty === "function") {
        entity.setDynamicProperty("rs:block_key", blockKey);
        entity.setDynamicProperty("rs:ui_mode", mode);
      }
      return entity;
    } catch {
      return null;
    }
  }

  findEntityAt(dimension, center, entityType) {
    try {
      const found = dimension.getEntities({
        type: entityType,
        location: center,
        maxDistance: 0.65,
      });
      return found && found.length > 0 ? found[0] : null;
    } catch {
      return null;
    }
  }

  removeEntityAt(dimension, pos) {
    const center = { x: pos.x + 0.5, y: pos.y + 0.01, z: pos.z + 0.5 };
    for (const type of [RS_GRID_ENTITY, RS_DRIVE_ENTITY]) {
      const entity = this.findEntityAt(dimension, center, type);
      if (entity) this._clearAndRemoveEntity(entity);
    }
  }

  _clearAndRemoveEntity(entity) {
    try {
      const container = entity.getComponent("minecraft:inventory")?.container;
      if (container) {
        for (let i = 0; i < container.size; i++) {
          container.setItem(i, undefined);
        }
      }
    } catch {
      // ignore
    }
    this.entityStates.delete(entity.id);
    try {
      entity.remove();
    } catch {
      // ignore
    }
  }

  purgeUiItemsFromPlayers(players) {
    for (const player of players) {
      const inv = player.getComponent("minecraft:inventory")?.container;
      if (!inv) continue;
      for (let i = 0; i < inv.size; i++) {
        const item = inv.getItem(i);
        if (item && isUiControlItem(item.typeId)) {
          inv.setItem(i, undefined);
        }
      }
    }
  }

  tick(getDimension, getAllPlayers) {
    try {
      this.purgeUiItemsFromPlayers(getAllPlayers());
    } catch {
      // ignore
    }

    for (const dimId of ["minecraft:overworld", "minecraft:nether", "minecraft:the_end"]) {
      const dim = getDimension(dimId);
      if (!dim) continue;
      this._syncDimensionEntities(dim, RS_DRIVE_ENTITY);
      this._syncDimensionEntities(dim, RS_GRID_ENTITY);
    }
  }

  _syncDimensionEntities(dim, entityType) {
    let entities = [];
    try {
      entities = dim.getEntities({ type: entityType }) || [];
    } catch {
      return;
    }

    for (const entity of entities) {
      const blockKey = typeof entity.getDynamicProperty === "function"
        ? entity.getDynamicProperty("rs:block_key")
        : null;
      if (!blockKey) continue;

      const { location } = parsePosKey(blockKey);
      let block;
      try {
        block = dim.getBlock(location);
      } catch {
        continue;
      }
      if (!block || !isContainerBlock(block.typeId)) {
        this._clearAndRemoveEntity(entity);
        continue;
      }

      try {
        if (entityType === RS_DRIVE_ENTITY) {
          this.syncDiskDrive(entity, blockKey, dim);
        } else {
          this.syncGrid(entity, blockKey, dim, block.typeId);
        }
      } catch (err) {
        console.warn(`[RS] Sync error on ${entityType} at ${blockKey}: ${err?.message || err}`);
      }
    }
  }

  _getNearestPlayer(dim, pos, maxDist = 8) {
    try {
      if (typeof dim.getPlayers === "function") {
        const players = dim.getPlayers({
          location: { x: pos.x + 0.5, y: pos.y + 0.5, z: pos.z + 0.5 },
          maxDistance: maxDist,
          closest: 1,
        });
        return players && players.length > 0 ? players[0] : null;
      }
    } catch {
      // ignore
    }
    return null;
  }

  _giveOrDrop(dim, pos, player, item) {
    if (!item) return;
    if (player) {
      const inv = player.getComponent("minecraft:inventory")?.container;
      if (inv) {
        const rem = inv.addItem(item);
        if (!rem) return;
        item = rem;
      }
    }
    // Drop right next to the player (or slightly above the block) so items never get stuck inside a ceiling block
    const dropPos = player?.location
      ? { x: player.location.x, y: player.location.y + 0.5, z: player.location.z }
      : { x: pos.x + 0.5, y: pos.y + 1.15, z: pos.z + 0.5 };
    try {
      dim.spawnItem(item, dropPos);
    } catch {
      // ignore
    }
  }

  // ==================== REAL-TIME DISK DRIVE SYNC ====================

  syncDiskDrive(entity, blockKey, dim) {
    const container = entity.getComponent("minecraft:inventory")?.container;
    if (!container) return;

    let state = this.entityStates.get(entity.id);
    if (!state) {
      state = { initialized: false };
      this.entityStates.set(entity.id, state);
    }

    const { location: pos } = parsePosKey(blockKey);
    const slots = this.networkManager.getDriveSlots(blockKey);

    if (!state.initialized) {
      for (let i = 0; i < 8; i++) {
        const entry = slots[i];
        container.setItem(i, entry ? this._makeDiskStack(entry.typeId, entry.diskId) : undefined);
      }
      state.initialized = true;
    } else {
      let changed = false;
      const nearestPlayer = this._getNearestPlayer(dim, pos, 8);
      for (let i = 0; i < 8; i++) {
        const current = container.getItem(i);
        if (!current) {
          if (slots[i] !== null) {
            slots[i] = null;
            changed = true;
          }
          continue;
        }
        if (isUiControlItem(current.typeId)) {
          container.setItem(i, undefined);
          continue;
        }
        if (!isAnyDiskType(current.typeId)) {
          container.setItem(i, undefined);
          this._giveOrDrop(dim, pos, nearestPlayer, current);
          if (nearestPlayer && typeof nearestPlayer.sendMessage === "function") {
            nearestPlayer.sendMessage("§e[RS] Only RS Storage Disks fit in Disk Drive bays.");
          }
          if (slots[i] !== null) {
            slots[i] = null;
            changed = true;
          }
          continue;
        }

        const identity = this.diskManager.ensureDiskIdentity(current);
        if (identity) {
          const prev = slots[i];
          if (!prev || prev.diskId !== identity.diskId || prev.typeId !== identity.typeId) {
            slots[i] = { diskId: identity.diskId, typeId: identity.typeId };
            changed = true;
          }
          const fresh = this._makeDiskStack(identity.typeId, identity.diskId);
          const curLore = typeof current.getLore === "function" ? (current.getLore() || []).join("|") : "";
          const freshLore = typeof fresh.getLore === "function" ? (fresh.getLore() || []).join("|") : "";
          if (curLore !== freshLore) {
            container.setItem(i, fresh);
          }
        }
      }
      if (changed) {
        this.networkManager.saveDriveSlots(blockKey, slots);
      }
    }

    // Slot 8: live Disk Drive status indicator
    const usedBays = slots.filter(Boolean).length;
    let totalItems = 0;
    let capItems = 0;
    let totalFluids = 0;
    let capFluids = 0;
    for (const s of slots) {
      if (!s) continue;
      const spec = getDiskSpec(s.typeId);
      const used = this.diskManager.getUsedAmount(s.diskId);
      if (isItemDiskType(s.typeId)) {
        totalItems += used;
        capItems += spec?.capacity || 0;
      } else if (isFluidDiskType(s.typeId)) {
        totalFluids += used;
        capFluids += spec?.capacity || 0;
      }
    }

    const infoStack = this._makeControlStack(
      UI_ITEMS.DRIVE_INFO,
      `§bDisk Drive §7(${usedBays}/8 bays)`,
      [
        `§7Items: §f${totalItems.toLocaleString()} / ${capItems === Infinity ? "∞" : capItems.toLocaleString()}`,
        `§7Fluids: §f${totalFluids.toLocaleString()} / ${capFluids === Infinity ? "∞" : capFluids.toLocaleString()} mB`,
        "§aDrag disks into Bays 1-8!",
      ],
    );
    const curInfo = container.getItem(8);
    if (!curInfo || curInfo.typeId !== UI_ITEMS.DRIVE_INFO || curInfo.nameTag !== infoStack.nameTag) {
      container.setItem(8, infoStack);
    }
  }

  // ==================== REAL-TIME GRID / CRAFTING GRID / FLUID GRID SYNC ====================

  syncGrid(entity, blockKey, dim, blockTypeId) {
    const container = entity.getComponent("minecraft:inventory")?.container;
    if (!container) return;

    const { location: pos } = parsePosKey(blockKey);
    let state = this.entityStates.get(entity.id);
    if (!state) {
      const savedMode = typeof entity.getDynamicProperty === "function"
        ? entity.getDynamicProperty("rs:ui_mode")
        : null;
      const initialMode = savedMode || defaultModeForBlock(blockTypeId);
      state = {
        mode: initialMode,
        search: "",
        sortBy: "count",
        sortDir: "desc",
        listType: "all",
        redstoneMode: "ignore",
        scrollRow: 0,
        lastShown: new Map(),
        lastCraftOutput: null,
        toolbarReady: false,
      };
      entity.nameTag = titleForMode(initialMode);
      this.entityStates.set(entity.id, state);
      console.log(`[RS] Initialized ${blockTypeId} container entity at ${blockKey} (mode=${initialMode})`);
    }

    const nearestPlayer = this._getNearestPlayer(dim, pos, 8);
    const network = discoverNetwork(dim, pos);
    const activeNet = network?.active ? network : null;

    if (state.toolbarReady) {
      this._handleToolbarClicks(container, state, activeNet, dim, pos, nearestPlayer, entity);
    }

    if (!activeNet) {
      this._renderToolbar(container, state, null, 0);
      if (state.mode === "crafting_grid") {
        // Still show the 3x3 crafting frame even when offline so the Crafting Grid is unmistakable
        for (const fSlot of CRAFT_FILLER_SLOTS) {
          const cur = container.getItem(fSlot);
          if (!cur || cur.typeId !== UI_ITEMS.FILLER) {
            container.setItem(fSlot, this._makeControlStack(UI_ITEMS.FILLER, " "));
          }
        }
        const curClear = container.getItem(CRAFT_CLEAR_SLOT);
        if (!curClear || curClear.typeId !== UI_ITEMS.CLEAR_CRAFT) {
          container.setItem(CRAFT_CLEAR_SLOT, this._makeControlStack(UI_ITEMS.CLEAR_CRAFT, "§cClear Crafting Grid"));
        }
        const curArrow = container.getItem(CRAFT_ARROW_SLOT);
        if (!curArrow || curArrow.typeId !== UI_ITEMS.CRAFT_ARROW) {
          container.setItem(CRAFT_ARROW_SLOT, this._makeControlStack(UI_ITEMS.CRAFT_ARROW, "§7Crafting Output →"));
        }
      }
      state.toolbarReady = true;
      return;
    }

    if (state.mode === "fluid_grid") {
      this._syncFluidGridSlots(container, state, activeNet, dim, pos, nearestPlayer);
    } else {
      const storageSlotCount = state.mode === "crafting_grid" ? 18 : 45;
      this._syncItemStorageSlots(container, state, activeNet, dim, pos, nearestPlayer, storageSlotCount);
      if (state.mode === "crafting_grid") {
        this._syncCraftingArea(container, state, activeNet, dim, pos, nearestPlayer);
      }
    }

    state.toolbarReady = true;
  }

  _handleToolbarClicks(container, state, net, dim, pos, player, entity) {
    const expected = [
      UI_ITEMS.SEARCH,
      UI_ITEMS.SORT_MODE,
      UI_ITEMS.SORT_DIR,
      UI_ITEMS.LIST_TYPE,
      UI_ITEMS.REDSTONE,
      UI_ITEMS.DEPOSIT_ALL,
      UI_ITEMS.TAB_SWITCH,
      UI_ITEMS.SCROLL_UP,
      UI_ITEMS.SCROLL_DOWN,
    ];

    for (let slot = 0; slot < expected.length; slot++) {
      const cur = container.getItem(slot);
      if (cur && cur.typeId === expected[slot]) continue;

      // If player dropped a real item onto a toolbar slot, absorb into RS network so nothing is lost
      if (cur && !isUiControlItem(cur.typeId)) {
        if (net) {
          const clean = stripRsStoredLore(cur);
          const { remaining } = this.networkManager.insertItemStack(
            net,
            dim,
            clean,
            clean.amount,
            this.ItemStack,
            this.EnchantmentTypes,
          );
          if (remaining > 0) {
            const remStack = deserializeItem(serializeItem(clean), remaining, this.ItemStack, this.EnchantmentTypes);
            this._giveOrDrop(dim, pos, player, remStack);
          }
        } else {
          this._giveOrDrop(dim, pos, player, cur);
        }
        container.setItem(slot, undefined);
        continue;
      }

      switch (slot) {
        case 0: // Search
          if (player && this.openSearchModalFn && !this.pendingSearchPlayers.has(player.id)) {
            this.pendingSearchPlayers.add(player.id);
            this.openSearchModalFn(player, state.search, (newQuery) => {
              this.pendingSearchPlayers.delete(player.id);
              if (typeof newQuery === "string") {
                state.search = newQuery.trim();
                state.scrollRow = 0;
              }
            });
          }
          break;
        case 1: {
          const modes = ["count", "name", "mod"];
          state.sortBy = modes[(modes.indexOf(state.sortBy) + 1) % modes.length];
          break;
        }
        case 2:
          state.sortDir = state.sortDir === "desc" ? "asc" : "desc";
          break;
        case 3: {
          const types = ["all", "items", "blocks"];
          state.listType = types[(types.indexOf(state.listType) + 1) % types.length];
          state.scrollRow = 0;
          break;
        }
        case 4: {
          const modes = ["ignore", "high", "low"];
          state.redstoneMode = modes[(modes.indexOf(state.redstoneMode) + 1) % modes.length];
          break;
        }
        case 5:
          if (net && player) {
            this._depositPlayerMainInventory(net, dim, player);
          }
          break;
        case 6: {
          if (state.mode === "crafting_grid" && net) {
            this._returnCraftingMatrixToNetwork(container, state, net, dim, pos, player);
          }
          const views = ["crafting_grid", "grid", "fluid_grid"];
          state.mode = views[(views.indexOf(state.mode) + 1) % views.length];
          state.scrollRow = 0;
          state.lastShown.clear();
          state.lastCraftOutput = null;
          for (let s = 9; s < 54; s++) {
            container.setItem(s, undefined);
          }
          entity.nameTag = titleForMode(state.mode);
          if (typeof entity.setDynamicProperty === "function") {
            entity.setDynamicProperty("rs:ui_mode", state.mode);
          }
          break;
        }
        case 7:
          state.scrollRow = Math.max(0, state.scrollRow - 1);
          break;
        case 8:
          state.scrollRow = state.scrollRow + 1;
          break;
      }
    }
  }

  _depositPlayerMainInventory(net, dim, player) {
    const inv = player.getComponent("minecraft:inventory")?.container;
    if (!inv) return;
    let moved = 0;
    for (let i = 9; i < inv.size; i++) {
      const item = inv.getItem(i);
      if (!item || isUiControlItem(item.typeId)) continue;
      const clean = stripRsStoredLore(item);
      const { inserted, remaining } = this.networkManager.insertItemStack(
        net,
        dim,
        clean,
        clean.amount,
        this.ItemStack,
        this.EnchantmentTypes,
      );
      if (inserted > 0) {
        moved += inserted;
        if (remaining <= 0) {
          inv.setItem(i, undefined);
        } else {
          const left = deserializeItem(serializeItem(clean), remaining, this.ItemStack, this.EnchantmentTypes);
          inv.setItem(i, left);
        }
      }
    }
    if (moved > 0 && typeof player.sendMessage === "function") {
      player.sendMessage(`§a[RS] Deposited ${moved} items into RS storage.`);
    }
  }

  _renderToolbar(container, state, net, maxScrollRow) {
    const sortLabel = state.sortBy === "count" ? "Count (#)" : state.sortBy === "name" ? "Name (A-Z)" : "Mod (@)";
    const dirLabel = state.sortDir === "desc" ? "Descending ↓" : "Ascending ↑";
    const viewLabel = state.mode === "crafting_grid" ? "Crafting Grid" : state.mode === "fluid_grid" ? "Fluid Grid" : "Storage Grid";

    const buttons = [
      this._makeControlStack(
        UI_ITEMS.SEARCH,
        net ? (state.search ? `§eSearch: §f${state.search}` : "§bSearch RS Storage") : "§cNo RS Controller Connected",
        ["§7Click to filter items or @mod"],
      ),
      this._makeControlStack(UI_ITEMS.SORT_MODE, `§fSort: §b${sortLabel}`, ["§7Click to cycle sort mode"]),
      this._makeControlStack(UI_ITEMS.SORT_DIR, `§fOrder: §b${dirLabel}`, ["§7Click to flip order"]),
      this._makeControlStack(UI_ITEMS.LIST_TYPE, `§fFilter: §b${state.listType.toUpperCase()}`, ["§7Click to cycle All / Items / Blocks"]),
      this._makeControlStack(UI_ITEMS.REDSTONE, `§fRedstone: §c${state.redstoneMode.toUpperCase()}`, ["§7Click to cycle Redstone mode"]),
      this._makeControlStack(UI_ITEMS.DEPOSIT_ALL, "§aDeposit Inventory", ["§7Click to deposit main inventory"]),
      this._makeControlStack(UI_ITEMS.TAB_SWITCH, `§dView: §f${viewLabel}`, ["§7Click to switch Grid / Crafting / Fluid"]),
      this._makeControlStack(UI_ITEMS.SCROLL_UP, `§bScroll Up ▲ §7(Row ${state.scrollRow + 1}/${maxScrollRow + 1})`, ["§7Click to scroll up"]),
      this._makeControlStack(UI_ITEMS.SCROLL_DOWN, `§bScroll Down ▼ §7(Row ${state.scrollRow + 1}/${maxScrollRow + 1})`, ["§7Click to scroll down"]),
    ];

    for (let i = 0; i < buttons.length; i++) {
      const cur = container.getItem(i);
      if (!cur || cur.typeId !== buttons[i].typeId || cur.nameTag !== buttons[i].nameTag) {
        container.setItem(i, buttons[i]);
      }
    }
  }

  _syncItemStorageSlots(container, state, net, dim, pos, player, storageSlotCount) {
    const startSlot = 9;
    const endSlot = startSlot + storageSlotCount;

    // Step 1: Diff current container slots against state.lastShown for live deposits/withdrawals
    for (let s = startSlot; s < endSlot; s++) {
      const cur = container.getItem(s);
      const prev = state.lastShown.get(s);

      if (cur && isUiControlItem(cur.typeId)) {
        container.setItem(s, undefined);
        continue;
      }

      if (prev && !cur) {
        this.networkManager.extractBySignature(net, dim, prev.signature, prev.count);
      } else if (prev && cur) {
        const cleanCur = stripRsStoredLore(cur);
        const curSerialized = serializeItem(cleanCur);
        const curSig = getItemSignature(curSerialized);
        if (curSig === prev.signature) {
          const delta = cur.amount - prev.count;
          if (delta < 0) {
            this.networkManager.extractBySignature(net, dim, prev.signature, -delta);
          } else if (delta > 0) {
            const { remaining } = this.networkManager.insertSerializedItem(
              net,
              dim,
              curSerialized,
              delta,
              this.ItemStack,
              this.EnchantmentTypes,
            );
            if (remaining > 0) {
              const remStack = deserializeItem(curSerialized, remaining, this.ItemStack, this.EnchantmentTypes);
              this._giveOrDrop(dim, pos, player, remStack);
            }
          }
        } else {
          // Player swapped a different item into this slot
          this.networkManager.extractBySignature(net, dim, prev.signature, prev.count);
          const { remaining } = this.networkManager.insertSerializedItem(
            net,
            dim,
            curSerialized,
            cur.amount,
            this.ItemStack,
            this.EnchantmentTypes,
          );
          if (remaining > 0) {
            const remStack = deserializeItem(curSerialized, remaining, this.ItemStack, this.EnchantmentTypes);
            this._giveOrDrop(dim, pos, player, remStack);
          }
        }
      } else if (!prev && cur) {
        // Player deposited a new item into an empty RS slot
        this._insertOrReturn(net, dim, pos, player, cur);
      }
    }

    // Step 2: Query updated RS items, filter & sort
    let items = this.networkManager.listItems(net, dim);
    if (state.listType === "blocks") {
      items = items.filter((e) => !e.item.typeId.includes("_ingot") && !e.item.typeId.includes("_disk") && !e.item.typeId.includes("_part"));
    } else if (state.listType === "items") {
      items = items.filter((e) => e.item.typeId.includes("_ingot") || e.item.typeId.includes("_disk") || e.item.typeId.includes("_part") || e.item.typeId.includes("bucket"));
    }
    if (state.search) {
      const q = state.search.toLowerCase();
      if (q.startsWith("@")) {
        const ns = q.slice(1);
        items = items.filter((e) => e.item.typeId.toLowerCase().startsWith(`${ns}:`) || e.item.typeId.toLowerCase().includes(ns));
      } else {
        items = items.filter((e) =>
          e.item.typeId.toLowerCase().includes(q) ||
          prettyId(e.item.typeId).toLowerCase().includes(q),
        );
      }
    }

    const dir = state.sortDir === "asc" ? 1 : -1;
    items.sort((a, b) => {
      if (state.sortBy === "name") return a.item.typeId.localeCompare(b.item.typeId) * dir;
      if (state.sortBy === "mod") {
        const nsA = a.item.typeId.split(":")[0];
        const nsB = b.item.typeId.split(":")[0];
        return (nsA.localeCompare(nsB) || a.item.typeId.localeCompare(b.item.typeId)) * dir;
      }
      return (a.count - b.count) * dir;
    });

    const visibleRows = Math.floor(storageSlotCount / 9);
    const totalRows = Math.max(visibleRows, Math.ceil(items.length / 9));
    const maxScrollRow = Math.max(0, totalRows - visibleRows);
    if (state.scrollRow > maxScrollRow) state.scrollRow = maxScrollRow;

    const offset = state.scrollRow * 9;

    // Step 3: Re-render visible slots in place (only touching changed slots)
    const nextShown = new Map();
    for (let i = 0; i < storageSlotCount; i++) {
      const slot = startSlot + i;
      const entry = items[offset + i];
      if (!entry) {
        if (container.getItem(slot)) {
          container.setItem(slot, undefined);
        }
        continue;
      }
      const maxAmt = this._safeMaxAmount(entry.item.typeId);
      const displayAmount = Math.min(entry.count, maxAmt);
      const prev = state.lastShown.get(slot);
      const cur = container.getItem(slot);
      const unchanged =
        prev &&
        cur &&
        prev.signature === entry.signature &&
        prev.count === displayAmount &&
        prev.totalCount === entry.count &&
        cur.typeId === entry.item.typeId &&
        cur.amount === displayAmount;

      if (!unchanged) {
        const stack = this._makeDisplayStack(entry, displayAmount);
        if (stack) container.setItem(slot, stack);
      }
      nextShown.set(slot, {
        signature: entry.signature,
        typeId: entry.item.typeId,
        count: displayAmount,
        totalCount: entry.count,
      });
    }
    state.lastShown = nextShown;

    this._renderToolbar(container, state, net, maxScrollRow);
  }

  // ==================== LIVE 3x3 CRAFTING INSIDE CONTAINER ====================

  _returnCraftingMatrixToNetwork(container, state, net, dim, pos, player) {
    for (const slot of CRAFT_MATRIX_SLOTS) {
      const item = container.getItem(slot);
      if (!item || isUiControlItem(item.typeId)) continue;
      const clean = stripRsStoredLore(item);
      const { remaining } = this.networkManager.insertItemStack(
        net,
        dim,
        clean,
        clean.amount,
        this.ItemStack,
        this.EnchantmentTypes,
      );
      if (remaining > 0) {
        const remStack = deserializeItem(serializeItem(clean), remaining, this.ItemStack, this.EnchantmentTypes);
        this._giveOrDrop(dim, pos, player, remStack);
      }
      container.setItem(slot, undefined);
    }
    container.setItem(CRAFT_OUTPUT_SLOT, undefined);
    state.lastCraftOutput = null;
  }

  _syncCraftingArea(container, state, net, dim, pos, player) {
    // 1. Keep filler slots clean (if player dropped an item onto a filler slot, deposit into RS)
    for (const fSlot of CRAFT_FILLER_SLOTS) {
      const cur = container.getItem(fSlot);
      if (cur && cur.typeId === UI_ITEMS.FILLER) continue;
      if (cur && !isUiControlItem(cur.typeId)) {
        const clean = stripRsStoredLore(cur);
        const { remaining } = this.networkManager.insertItemStack(
          net,
          dim,
          clean,
          clean.amount,
          this.ItemStack,
          this.EnchantmentTypes,
        );
        if (remaining > 0) {
          const remStack = deserializeItem(serializeItem(clean), remaining, this.ItemStack, this.EnchantmentTypes);
          this._giveOrDrop(dim, pos, player, remStack);
        }
      }
      container.setItem(fSlot, this._makeControlStack(UI_ITEMS.FILLER, " "));
    }

    // 2. Check Clear [x] button (slot 31)
    const clearItem = container.getItem(CRAFT_CLEAR_SLOT);
    if (!clearItem || clearItem.typeId !== UI_ITEMS.CLEAR_CRAFT) {
      if (clearItem && !isUiControlItem(clearItem.typeId)) {
        this._insertOrReturn(net, dim, pos, player, clearItem);
      }
      this._returnCraftingMatrixToNetwork(container, state, net, dim, pos, player);
      container.setItem(
        CRAFT_CLEAR_SLOT,
        this._makeControlStack(UI_ITEMS.CLEAR_CRAFT, "§cClear Crafting Grid", ["§7Returns ingredients to RS"]),
      );
    }

    // 3. Keep Crafting Arrow (slot 41) in place
    const arrowItem = container.getItem(CRAFT_ARROW_SLOT);
    if (!arrowItem || arrowItem.typeId !== UI_ITEMS.CRAFT_ARROW) {
      if (arrowItem && !isUiControlItem(arrowItem.typeId)) {
        this._insertOrReturn(net, dim, pos, player, arrowItem);
      }
      container.setItem(CRAFT_ARROW_SLOT, this._makeControlStack(UI_ITEMS.CRAFT_ARROW, "§7Crafting Output →"));
    }

    // 4. Detect if player just took the crafted output from slot 43
    const curOut = container.getItem(CRAFT_OUTPUT_SLOT);
    if (state.lastCraftOutput) {
      const taken = !curOut || curOut.typeId !== state.lastCraftOutput.outputTypeId || curOut.amount < state.lastCraftOutput.outputCount;
      if (taken) {
        for (const mSlot of CRAFT_MATRIX_SLOTS) {
          const mItem = container.getItem(mSlot);
          if (!mItem || isUiControlItem(mItem.typeId)) continue;
          const mType = mItem.typeId;
          if (mItem.amount > 1) {
            const next = deserializeItem(serializeItem(stripRsStoredLore(mItem)), mItem.amount - 1, this.ItemStack, this.EnchantmentTypes);
            container.setItem(mSlot, next);
          } else {
            const ex = this.networkManager.extractByTypeId(net, dim, mType, 1);
            if (ex.extracted > 0 && ex.items.length > 0) {
              const refilled = deserializeItem(ex.items[0].item, 1, this.ItemStack, this.EnchantmentTypes);
              container.setItem(mSlot, refilled || undefined);
            } else {
              container.setItem(mSlot, undefined);
            }
          }
        }
      }
    }

    // 5. Evaluate live 3x3 recipe match and update slot 43
    const grid9 = CRAFT_MATRIX_SLOTS.map((mSlot) => {
      const mItem = container.getItem(mSlot);
      return mItem && !isUiControlItem(mItem.typeId) ? mItem.typeId : null;
    });
    const matched = matchCraftingGrid(grid9, this._getCustomRecipes());
    if (matched) {
      const needUpdate =
        !curOut ||
        curOut.typeId !== matched.outputTypeId ||
        curOut.amount !== matched.outputCount;
      if (needUpdate) {
        try {
          container.setItem(CRAFT_OUTPUT_SLOT, new this.ItemStack(matched.outputTypeId, matched.outputCount));
        } catch {
          container.setItem(CRAFT_OUTPUT_SLOT, undefined);
          state.lastCraftOutput = null;
          return;
        }
      }
      state.lastCraftOutput = {
        outputTypeId: matched.outputTypeId,
        outputCount: matched.outputCount,
      };
    } else {
      if (curOut && !isUiControlItem(curOut.typeId)) {
        this._insertOrReturn(net, dim, pos, player, curOut);
      }
      if (curOut) container.setItem(CRAFT_OUTPUT_SLOT, undefined);
      state.lastCraftOutput = null;
    }
  }

  // ==================== REAL-TIME FLUID GRID SYNC ====================

  _syncFluidGridSlots(container, state, net, dim, pos, player) {
    const startSlot = 9;
    const slotCount = 45;
    const endSlot = startSlot + slotCount;

    for (let s = startSlot; s < endSlot; s++) {
      const cur = container.getItem(s);
      const prev = state.lastShown.get(s);

      if (cur && isUiControlItem(cur.typeId)) {
        container.setItem(s, undefined);
        continue;
      }

      if (prev && !cur) {
        this.networkManager.extractFluid(net, prev.fluidId, 1000);
      } else if (!prev && cur) {
        const fluidDef = this.fluidRegistry.resolveBucketItem(cur.typeId);
        if (fluidDef) {
          const { inserted } = this.networkManager.insertFluid(net, fluidDef.id, fluidDef.bucketAmount || 1000);
          if (inserted >= (fluidDef.bucketAmount || 1000)) {
            this._giveOrDrop(dim, pos, player, new this.ItemStack("minecraft:bucket", 1));
          } else {
            this._giveOrDrop(dim, pos, player, cur);
          }
        } else {
          this._giveOrDrop(dim, pos, player, cur);
        }
        container.setItem(s, undefined);
      }
    }

    let fluids = this.networkManager.listFluids(net);
    if (state.search) {
      const q = state.search.toLowerCase();
      fluids = fluids.filter((f) => f.fluidId.toLowerCase().includes(q));
    }

    const totalRows = Math.max(5, Math.ceil(fluids.length / 9));
    const maxScrollRow = Math.max(0, totalRows - 5);
    if (state.scrollRow > maxScrollRow) state.scrollRow = maxScrollRow;
    const offset = state.scrollRow * 9;

    const nextShown = new Map();
    for (let i = 0; i < slotCount; i++) {
      const slot = startSlot + i;
      const entry = fluids[offset + i];
      if (!entry) {
        if (container.getItem(slot)) container.setItem(slot, undefined);
        continue;
      }
      const def = this.fluidRegistry.getFluidById(entry.fluidId);
      const bucketId = def?.bucketItem || "minecraft:water_bucket";
      const displayName = `§b${def?.displayName || prettyId(entry.fluidId)} §7— §f${entry.amount.toLocaleString()} mB`;

      const prev = state.lastShown.get(slot);
      const cur = container.getItem(slot);
      if (!prev || !cur || prev.fluidId !== entry.fluidId || prev.amount !== entry.amount) {
        try {
          const bStack = new this.ItemStack(bucketId, 1);
          bStack.nameTag = displayName;
          container.setItem(slot, bStack);
        } catch {
          const bStack = new this.ItemStack("minecraft:water_bucket", 1);
          bStack.nameTag = displayName;
          container.setItem(slot, bStack);
        }
      }
      nextShown.set(slot, { fluidId: entry.fluidId, amount: entry.amount });
    }
    state.lastShown = nextShown;

    this._renderToolbar(container, state, net, maxScrollRow);
  }
}
