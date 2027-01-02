/**
 * Interactive @minecraft/server-ui menus for Refined Storage Bedrock.
 *
 * Crafting Grid (§r§s§c§r), Storage/Fluid Grid (§r§s§g§r), and Disk Drive (§r§s§d§r)
 * render in Java Edition Refined Storage layouts via RefinedStorage_RP/ui/rs_grid_ui.json.
 */

import { world } from "@minecraft/server";
import { ActionFormData, ModalFormData, MessageFormData } from "@minecraft/server-ui";
import {
  ALL_DIRECTIONS,
  DRIVE_SLOT_COUNT,
  MB_PER_BUCKET,
  RS_BLOCKS,
  STORAGE_BLOCK_DISK_PROXY,
  formatNumber,
  prettyId,
} from "../config.js";
import { matchCraftingGrid, listCraftableRecipes, listAllRecipes } from "../crafting/craftingMatcher.js";
import { probeVanillaRecipe } from "../crafting/vanillaProbe.js";
import { getDiskSpec, isAnyDiskType } from "../storage/diskManager.js";
import { buildItemStacks } from "../storage/itemSerializer.js";
import {
  ItemIconResolver,
  RS_CRAFTING_PREFIX,
  RS_DRIVE_PREFIX,
  RS_GRID_PREFIX,
  formatSlotCount,
} from "./itemIconResolver.js";

const CUSTOM_RECIPES_KEY = "rs:custom_recipes";
const SCROLL_SLOTS = 90; // 9 columns x 10 scrollable rows (5 visible at once)

/** Per-player in-memory 3x3 crafting matrix (`Array(9)` of `{ item, signature } | null`). */
const playerCraftMatrices = new Map();

/** Read the crafting-grid entity's 9 matrix slots. */
function getCraftMatrix(playerId) {
  let mat = playerCraftMatrices.get(playerId);
  if (!mat || mat.length !== 9) {
    mat = Array(9).fill(null);
    playerCraftMatrices.set(playerId, mat);
  }
  return mat;
}

/** Hand item stacks to a player (inventory first, drop leftovers). */
function giveStacksToPlayer(player, stacks) {
  const inv = player.getComponent("minecraft:inventory")?.container;
  if (!inv) return stacks.reduce((s, st) => s + st.amount, 0);

  let unadded = 0;
  for (const st of stacks) {
    const leftover = inv.addItem(st);
    if (leftover) {
      unadded += leftover.amount;
    }
  }
  return unadded;
}

/** The item in the player's selected hotbar slot. */
function getHeldItem(player) {
  const inv = player.getComponent("minecraft:inventory")?.container;
  if (!inv) return { inv: null, slot: 0, item: null };
  const slot = player.selectedSlotIndex ?? 0;
  return { inv, slot, item: inv.getItem(slot) || null };
}

/**
 * Append all 36 player inventory buttons (27 main slots 9..35, then 9 hotbar slots 0..8)
 * onto an ActionFormData matching the Java-style JSON UI layout.
 */
/** ModalForm helper: one button per filled inventory slot. */
function appendPlayerInventoryButtons(form, inv, iconResolver) {
  // 27 Main Inventory slots (Bedrock indices 9..35)
  for (let i = 9; i < 36; i++) {
    const st = inv?.getItem(i);
    if (!st || st.amount <= 0) {
      form.button("", "textures/ui/rs_btn_empty");
    } else {
      form.button(st.amount > 1 ? formatSlotCount(st.amount) : "", iconResolver.resolve(st.typeId));
    }
  }
  // 9 Hotbar slots (Bedrock indices 0..8)
  for (let i = 0; i < 9; i++) {
    const st = inv?.getItem(i);
    if (!st || st.amount <= 0) {
      form.button("", "textures/ui/rs_btn_empty");
    } else {
      form.button(st.amount > 1 ? formatSlotCount(st.amount) : "", iconResolver.resolve(st.typeId));
    }
  }
}

/**
 * Map a 0..35 UI player inventory index (0..26 main, 27..35 hotbar) back to Bedrock container slot.
 */
/** Inventory-UI row order -> real slot index. */
function uiInvIdxToBedrockSlot(uiIdx) {
  return uiIdx < 27 ? uiIdx + 9 : uiIdx - 27;
}

export class RSMenus {
  /** All form-based (ActionFormData/ModalFormData) RS screens. `deps` wires
      the engine services the menus read/mutate. */
  constructor(deps) {
    this.store = deps.store;
    this.diskManager = deps.diskManager;
    this.fluidRegistry = deps.fluidRegistry;
    this.networkManager = deps.networkManager;
    this.deviceRegistry = deps.deviceRegistry;
    this.iconResolver = deps.iconResolver || new ItemIconResolver(deps.store);
    this.ItemStack = deps.ItemStack;
    this.EnchantmentTypes = deps.EnchantmentTypes || null;
    this.automation = deps.automation || null;
  }

  // --- Controller Diagnostics ---

  /** Controller screen: network health, capacity stats, disk mounts,
             energy. Read-only dashboard. */
  async openController(player, network) {
    const stats = this.networkManager.getStats(network);
    const status = stats.conflict
      ? "§cCONFLICT (Multiple Controllers!)"
      : stats.active
        ? "§aONLINE"
        : "§cOFFLINE";

    const body = [
      `Status: ${status}`,
      `§7Connected Nodes: §f${stats.nodeCount}`,
      `§7Disk Drives: §f${stats.driveCount} §7(Item Disks: §b${stats.itemDiskCount}§7, Fluid Disks: §9${stats.fluidDiskCount}§7)`,
      `§7Item Storage: §b${formatNumber(stats.itemUsed)} §7/ §f${formatNumber(stats.itemCapacity)}`,
      `§7Fluid Storage: §9${formatNumber(stats.fluidUsed)} mB §7/ §f${formatNumber(stats.fluidCapacity)} mB`,
      `§7Devices: §f${stats.importerCount} Imp | ${stats.exporterCount} Exp | ${stats.externalStorageCount} Ext | ${stats.fluidImporterCount} F-Imp | ${stats.fluidExporterCount} F-Exp`,
      "",
      "§8Tip: Sneak + Use with a Wireless Grid on this Controller to bind it.",
    ].join("\n");

    const form = new ActionFormData()
      .title("Refined Storage Controller")
      .body(body)
      .button("§9Storage Details")
      .button("Close");

    const res = await form.show(player);
    if (res.selection === 0) return this._openStorageDetails(player, network);
  }

  /**
   * Diagnostic view: every disk record the network can see (drive slots +
   * storage blocks + disk interface slots) plus orphaned records whose
   * diskId is no longer mounted anywhere — that's where "lost" items live.
   */
  /** Capacity drill-down for one storage kind. */
  async _openStorageDetails(player, network) {
    const seen = new Set();
    const lines = [];

    const describe = (diskId, typeId, where) => {
      seen.add(diskId);
      const data = this.diskManager.getDiskData(diskId);
      const used = this.diskManager.getUsedAmount(diskId);
      const spec = getDiskSpec(typeId);
      const cap = spec ? (spec.creative ? "∞" : formatNumber(spec.capacity)) : "?";
      const kinds = data.entries ? Object.keys(data.entries).length : 0;
      lines.push(`§f${prettyId(typeId)} §8(${where})§r\n  §7used §b${formatNumber(used)}§7/§f${cap}§7, ${kinds} item type(s), id §8${String(diskId).slice(0, 14)}`);
    };

    for (const drive of network.diskDrives || []) {
      for (const entry of this.networkManager.getDriveSlots(drive.key)) {
        if (entry) describe(entry.diskId, entry.typeId, `drive ${drive.location.x},${drive.location.y},${drive.location.z}`);
      }
    }
    for (const sblk of network.storageBlocks || []) {
      const proxy = STORAGE_BLOCK_DISK_PROXY[sblk.typeId];
      if (proxy) describe(`rs:sblk:${sblk.key}`, proxy, `block ${sblk.location.x},${sblk.location.y},${sblk.location.z}`);
    }
    for (const di of network.diskInterfaces || []) {
      for (const entry of this.networkManager.getDriveSlots(di.key)) {
        if (entry) describe(entry.diskId, entry.typeId, `interface ${di.location.x},${di.location.y},${di.location.z}`);
      }
    }

    // Orphaned disk records — data not mounted in any slot.
    try {
      const ids = world.getDynamicPropertyIds().filter(
        (id) => typeof id === "string" && id.startsWith("rs:disk:") && id.endsWith(":len")
      );
      for (const propId of ids) {
        const diskId = propId.slice("rs:disk:".length, -":len".length);
        if (seen.has(diskId)) continue;
        const data = this.diskManager.getDiskData(diskId);
        const used = this.diskManager.getUsedAmount(diskId);
        if (used <= 0) continue;
        const kinds = data.entries ? Object.keys(data.entries).length : 0;
        lines.push(`§eORPHAN §7${data.typeId || "?"}: §b${formatNumber(used)} stored, ${kinds} type(s), id §8${String(diskId).slice(0, 14)}`);
      }
    } catch (e) {}

    const body = lines.length
      ? lines.join("\n") + "\n\n§8Orphaned records hold items whose disk was removed. Re-insert that disk (or contact me if a block ate them)."
      : "No mounted disks found.";
    await new ActionFormData().title("Storage Details").body(body).button("Close").show(player);
  }

  // --- Disk Drive (2x4 Java Disk Bays + Full 36-Slot Player Inventory) ---

  /** Drive screen: the 8 bays + per-disk content summary + eject. */
  async openDiskDrive(player, driveKey) {
    const slots = this.networkManager.getDriveSlots(driveKey);
    const inv = player.getComponent("minecraft:inventory")?.container;
    const occupied = slots.filter(Boolean).length;

    const form = new ActionFormData()
      .title(`${RS_DRIVE_PREFIX}Disk Drive`)
      .body(`Disks: ${occupied}/8  —  Click bay to eject, click disk below to insert`);

    // 0..7: 8 Disk Bays (2x4)
    for (let i = 0; i < DRIVE_SLOT_COUNT; i++) {
      const entry = slots[i];
      if (!entry) {
        form.button("", "textures/ui/rs_btn_empty");
      } else {
        const used = this.diskManager.getUsedAmount(entry.diskId);
        form.button(formatSlotCount(used), this.iconResolver.resolve(entry.typeId));
      }
    }

    // 8..43: Full 36-slot Player Inventory
    appendPlayerInventoryButtons(form, inv, this.iconResolver);

    const res = await form.show(player);
    if (res.canceled || res.selection === undefined) return;

    const sel = res.selection;

    // Clicked one of the 8 disk bays (0..7)
    if (sel < DRIVE_SLOT_COUNT) {
      const current = slots[sel];
      if (!current) {
        const { slot: heldSlot, item: held } = getHeldItem(player);
        if (held && isAnyDiskType(held.typeId) && inv) {
          const identity = this.diskManager.identityForNewDisk(held, this._mountedIds());
          if (identity) {
            slots[sel] = { diskId: identity.diskId, typeId: identity.typeId };
            this.networkManager.saveDriveSlots(driveKey, slots);
            inv.setItem(heldSlot, undefined);
            player.sendMessage(`§a[RS] Inserted ${prettyId(identity.typeId)} into Bay ${sel + 1}.`);
          }
        }
        return this.openDiskDrive(player, driveKey);
      }

      const diskStack = new this.ItemStack(current.typeId, 1);
      diskStack.setDynamicProperty("rs:disk_id", current.diskId);
      this.diskManager.refreshDiskLore(diskStack, current.diskId);
      const unadded = giveStacksToPlayer(player, [diskStack]);
      if (unadded > 0) {
        player.sendMessage("§c[RS] Your inventory is full! Clear a slot before ejecting.");
        return;
      }
      slots[sel] = null;
      this.networkManager.saveDriveSlots(driveKey, slots);
      player.sendMessage(`§a[RS] Ejected ${prettyId(current.typeId)} from Bay ${sel + 1}.`);
      return this.openDiskDrive(player, driveKey);
    }

    // Clicked any of the 36 player inventory slots (8..43) -> insert if it's a Storage Disk!
    if (sel >= 8 && sel < 44 && inv) {
      const bedrockSlot = uiInvIdxToBedrockSlot(sel - 8);
      const st = inv.getItem(bedrockSlot);
      if (st && isAnyDiskType(st.typeId)) {
        const emptyBay = slots.findIndex((s) => s === null);
        if (emptyBay === -1) {
          player.sendMessage("§c[RS] All 8 drive bays are full!");
        } else {
          const identity = this.diskManager.identityForNewDisk(st, this._mountedIds());
          if (identity) {
            slots[emptyBay] = { diskId: identity.diskId, typeId: identity.typeId };
            this.networkManager.saveDriveSlots(driveKey, slots);
            inv.setItem(bedrockSlot, undefined);
            player.sendMessage(`§a[RS] Inserted ${prettyId(identity.typeId)} into Bay ${emptyBay + 1}.`);
          }
        }
      }
      return this.openDiskDrive(player, driveKey);
    }
  }

  // --- Java-Accurate Scrollable Crafting Grid & Storage Grid ---

  /** Fallback grid flow (item take/put via forms) — used when a live
             container isn't available. */
  async openGrid(player, network, dimension, options = {}) {
    if (!network.active) {
      player.sendMessage(
        network.conflict
          ? "§c[RS] Network offline: multiple Controllers detected!"
          : "§c[RS] Network offline: connect a Controller."
      );
      return;
    }

    const search = (options.search || "").trim().toLowerCase();
    const sortBy = options.sortBy || "count";
    const sortDir = options.sortDir || "desc";
    const listMode = options.listMode || "all";
    const redstoneMode = options.redstoneMode || "ignore";
    const isCrafting = Boolean(options.crafting);

    let items = this.networkManager.listItems(network, dimension);
    if (search) {
      items = items.filter((entry) => {
        const name = (entry.item.nameTag || prettyId(entry.item.typeId)).toLowerCase();
        return name.includes(search) || entry.item.typeId.toLowerCase().includes(search);
      });
    }

    const dirMul = sortDir === "asc" ? 1 : -1;
    items.sort((a, b) => {
      if (sortBy === "name") return dirMul * prettyId(a.item.typeId).localeCompare(prettyId(b.item.typeId));
      if (sortBy === "mod") return dirMul * a.item.typeId.localeCompare(b.item.typeId);
      return dirMul * (a.count - b.count);
    });

    const sortIcon =
      sortBy === "name"
        ? "textures/ui/rs_btn_sort_name"
        : sortBy === "mod"
          ? "textures/ui/rs_btn_sort_mod"
          : "textures/ui/rs_btn_sort_count";

    const prefix = isCrafting ? RS_CRAFTING_PREFIX : RS_GRID_PREFIX;
    const form = new ActionFormData()
      .title(`${prefix}${isCrafting ? "Crafting Grid" : "Grid"}`)
      .body("");

    // 0..89: 90 Scrollable RS Storage Slots (9x10 inside scrolling_panel)
    const visibleItems = items.slice(0, SCROLL_SLOTS);
    for (let i = 0; i < SCROLL_SLOTS; i++) {
      const entry = visibleItems[i];
      if (!entry) {
        form.button("", "textures/ui/rs_btn_empty");
      } else {
        form.button(formatSlotCount(entry.count), this.iconResolver.resolve(entry.item.typeId));
      }
    }

    // 90..95: 6 Left Sidebar Buttons (Redstone, Sort Dir, List Type, Sort #, Search Mode, Deposit All)
    form.button("", "textures/ui/rs_btn_redstone"); // 90
    form.button("", sortDir === "asc" ? "textures/ui/rs_btn_dir_asc" : "textures/ui/rs_btn_dir_desc"); // 91
    form.button("", "textures/ui/rs_btn_list"); // 92
    form.button("", sortIcon); // 93
    form.button("", "textures/ui/rs_btn_search_mode"); // 94
    form.button("", "textures/ui/rs_btn_deposit"); // 95

    // 96: Top Search Bar
    form.button(search ? search : "Search...", "textures/ui/rs_btn_empty");

    // 97..99: 3 Right View Tabs (Grid, Fluid Grid, Encoded Patterns Table)
    form.button("", "textures/ui/rs_btn_grid_tab"); // 97
    form.button("", "textures/ui/rs_btn_fluid"); // 98
    form.button("", "textures/ui/rs_btn_craft"); // 99

    // Crafting Grid extra slots (100..110)
    const craftMatrix = isCrafting ? getCraftMatrix(player.id) : null;
    const customRecipes = isCrafting ? this.store.get(CUSTOM_RECIPES_KEY, []) : [];
    let craftMatch = isCrafting
      ? matchCraftingGrid(
          craftMatrix.map((c) => c?.item?.typeId || null),
          customRecipes
        )
      : null;
    // Our tables missed — ask a real vanilla crafter (covers every recipe
    // Mojang adds, no table updates needed). Cached per matrix.
    if (isCrafting && !craftMatch && craftMatrix.some(Boolean)) {
      const anchor = options.block?.location ?? player.location;
      const probed = await probeVanillaRecipe(
        dimension,
        anchor,
        craftMatrix.map((c) => c?.item?.typeId || null)
      );
      if (probed) {
        craftMatch = probed;
        const inputs = {};
        for (const c of craftMatrix) {
          if (!c) continue;
          inputs[c.item.typeId] = (inputs[c.item.typeId] || 0) + 1;
        }
        this._registerCustomRecipe({
          outputTypeId: probed.outputTypeId,
          outputCount: probed.outputCount,
          inputs: Object.entries(inputs).map(([typeId, count]) => ({ typeId, count })),
        });
      }
    }

    if (isCrafting) {
      // 100..108: 3x3 Crafting Matrix
      for (let i = 0; i < 9; i++) {
        const cell = craftMatrix[i];
        if (!cell) {
          form.button("", "textures/ui/rs_btn_empty");
        } else {
          form.button("", this.iconResolver.resolve(cell.item.typeId));
        }
      }
      // 109: Clear [x] button
      form.button("", "textures/ui/rs_btn_empty");
      // 110: 26x26 Output slot
      if (craftMatch) {
        form.button(
          craftMatch.outputCount > 1 ? formatSlotCount(craftMatch.outputCount) : "",
          this.iconResolver.resolve(craftMatch.outputTypeId)
        );
      } else {
        form.button("", "textures/ui/rs_btn_empty");
      }
    }

    // Player 36-slot Inventory (111..146 on Crafting Grid, 100..135 on Storage Grid)
    const inv = player.getComponent("minecraft:inventory")?.container;
    appendPlayerInventoryButtons(form, inv, this.iconResolver);

    const res = await form.show(player);
    if (res.canceled || res.selection === undefined) return;

    const sel = res.selection;

    // --- 0..89: Clicked an RS Storage Slot -> Withdraw ---
    if (sel < SCROLL_SLOTS) {
      const entry = visibleItems[sel];
      if (entry) {
        await this._openWithdrawMenu(player, network, dimension, entry);
      }
      return this.openGrid(player, network, dimension, options);
    }

    // --- 90..95: Left Sidebar Controls ---
    if (sel === 90) {
      const modes = ["ignore", "high", "low"];
      const next = modes[(modes.indexOf(redstoneMode) + 1) % modes.length];
      player.sendMessage(`§7[RS] Redstone Mode: §f${next}`);
      return this.openGrid(player, network, dimension, { ...options, redstoneMode: next });
    }
    if (sel === 91) {
      return this.openGrid(player, network, dimension, {
        ...options,
        sortDir: sortDir === "desc" ? "asc" : "desc",
      });
    }
    if (sel === 92) {
      const modes = ["all", "items", "craftables"];
      const next = modes[(modes.indexOf(listMode) + 1) % modes.length];
      player.sendMessage(`§7[RS] View Mode: §f${next}`);
      return this.openGrid(player, network, dimension, { ...options, listMode: next });
    }
    if (sel === 93) {
      const order = ["count", "name", "mod"];
      const nextSort = order[(order.indexOf(sortBy) + 1) % order.length];
      return this.openGrid(player, network, dimension, { ...options, sortBy: nextSort });
    }
    if (sel === 94 || sel === 96) {
      const nextOpts = await this._openSearchModal(player, { search, sortBy });
      return this.openGrid(player, network, dimension, { ...options, ...nextOpts });
    }
    if (sel === 95) {
      // Deposit entire main inventory (slots 9..35, keeping hotbar intact)
      if (inv) {
        let total = 0;
        for (let i = 9; i < 36; i++) {
          const st = inv.getItem(i);
          if (!st || st.amount <= 0) continue;
          const r = this.networkManager.insertItemStack(network, dimension, st, st.amount, this.ItemStack, this.EnchantmentTypes);
          if (r.inserted > 0) {
            total += r.inserted;
            if (r.remaining <= 0) inv.setItem(i, undefined);
            else {
              st.amount = r.remaining;
              inv.setItem(i, st);
            }
          }
        }
        player.sendMessage(`§a[RS] Deposited ${total} items into the network.`);
      }
      return this.openGrid(player, network, dimension, options);
    }

    // --- 97..99: Right View Tabs ---
    if (sel === 97) {
      return this.openGrid(player, network, dimension, { ...options, crafting: isCrafting });
    }
    if (sel === 98) {
      return this.openFluidGrid(player, network, dimension, { ...options, returnCrafting: isCrafting });
    }
    if (sel === 99) {
      await this._openNetworkCrafter(player, network, dimension);
      return this.openGrid(player, network, dimension, options);
    }

    // --- 100..110: Crafting Grid 3x3, Clear, and Output ---
    if (isCrafting && sel >= 100 && sel <= 110) {
      // 100..108: 3x3 Crafting slot clicked
      if (sel >= 100 && sel <= 108) {
        const slotIdx = sel - 100;
        const cur = craftMatrix[slotIdx];
        if (cur) {
          // Return item to RS network
          this.networkManager.insertSerializedItem(network, dimension, cur.item, 1);
          craftMatrix[slotIdx] = null;
        } else {
          // Prompt quick ingredient pick from network items
          await this._pickIngredientForCraftSlot(player, network, dimension, craftMatrix, slotIdx);
        }
        return this.openGrid(player, network, dimension, options);
      }

      // 109: Clear [x] button -> return all 9 crafting slots to RS network
      if (sel === 109) {
        for (let i = 0; i < 9; i++) {
          if (craftMatrix[i]) {
            this.networkManager.insertSerializedItem(network, dimension, craftMatrix[i].item, 1);
            craftMatrix[i] = null;
          }
        }
        return this.openGrid(player, network, dimension, options);
      }

      // 110: Output Slot -> craft & auto-refill from RS network!
      if (sel === 110 && craftMatch) {
        let outStacks;
        try {
          outStacks = buildItemStacks(
            { typeId: craftMatch.outputTypeId },
            craftMatch.outputCount,
            this.ItemStack,
            this.EnchantmentTypes
          );
        } catch {
          player.sendMessage(`§c[RS] Unknown output item: ${craftMatch.outputTypeId}`);
          return this.openGrid(player, network, dimension, options);
        }

        const unadded = giveStacksToPlayer(player, outStacks);
        if (unadded > 0) {
          this.networkManager.insertSerializedItem(network, dimension, { typeId: craftMatch.outputTypeId }, unadded);
        }

        // Consume 3x3 ingredients and immediately auto-refill each slot from the RS network
        for (let i = 0; i < 9; i++) {
          const cell = craftMatrix[i];
          if (!cell) continue;
          const refill = this.networkManager.extractBySignature(network, dimension, cell.signature, 1);
          if (refill.extracted < 1) {
            craftMatrix[i] = null;
          }
        }
        player.sendMessage(`§a[RS] Crafted ${craftMatch.outputCount}x ${prettyId(craftMatch.outputTypeId)}!`);
        return this.openGrid(player, network, dimension, options);
      }
      return this.openGrid(player, network, dimension, options);
    }

    // --- Player 36-Slot Inventory click -> One-click Deposit into RS Network ---
    const invStart = isCrafting ? 111 : 100;
    if (sel >= invStart && sel < invStart + 36 && inv) {
      const bedrockSlot = uiInvIdxToBedrockSlot(sel - invStart);
      const st = inv.getItem(bedrockSlot);
      if (st && st.amount > 0) {
        const r = this.networkManager.insertItemStack(
          network,
          dimension,
          st,
          st.amount,
          this.ItemStack,
          this.EnchantmentTypes
        );
        if (r.inserted > 0) {
          if (r.remaining <= 0) inv.setItem(bedrockSlot, undefined);
          else {
            st.amount = r.remaining;
            inv.setItem(bedrockSlot, st);
          }
          player.sendMessage(`§a[RS] Deposited ${r.inserted}x ${prettyId(st.typeId)}.`);
        } else {
          player.sendMessage("§c[RS] Network storage is full!");
        }
      }
      return this.openGrid(player, network, dimension, options);
    }
  }

  /** Prompt choosing which stocked item fills a matrix slot. */
  async _pickIngredientForCraftSlot(player, network, dimension, craftMatrix, slotIdx) {
    const items = this.networkManager.listItems(network, dimension).sort((a, b) => b.count - a.count).slice(0, 40);
    if (items.length === 0) {
      player.sendMessage("§e[RS] Network has no items to place in the crafting grid.");
      return;
    }

    const form = new ActionFormData()
      .title(`Place Ingredient (Slot ${slotIdx + 1})`)
      .body("Choose an item from your RS network to place in this crafting slot:");

    for (const e of items) {
      form.button(`${prettyId(e.item.typeId)} §7(x${formatNumber(e.count)})`, this.iconResolver.resolve(e.item.typeId));
    }

    const res = await form.show(player);
    if (res.canceled || res.selection === undefined) return;

    const chosen = items[res.selection];
    if (!chosen) return;
    const pull = this.networkManager.extractBySignature(network, dimension, chosen.signature, 1);
    if (pull.extracted === 1 && pull.item) {
      craftMatrix[slotIdx] = { item: pull.item, signature: chosen.signature };
    }
  }

  /** Text-entry search that filters the grid view. */
  async _openSearchModal(player, current) {
    const sortOptions = ["count", "name", "mod"];
    const curIdx = Math.max(0, sortOptions.indexOf(current.sortBy || "count"));
    const modal = new ModalFormData()
      .title("Search & Sort Grid")
      .textField("Search (item name or mod namespace, blank to clear)", "e.g. diamond or myaddon:", { defaultValue: current.search || "" })
      .dropdown("Sort Order", ["Count", "Name (A-Z)", "Mod Namespace"], { defaultValueIndex: curIdx });

    const res = await modal.show(player);
    if (res.canceled || !res.formValues) return {};
    return {
      search: String(res.formValues[0] || ""),
      sortBy: sortOptions[Number(res.formValues[1]) || 0],
    };
  }

  /** Withdrawal amounts (x1/x16/x64/custom) for a chosen entry. */
  async _openWithdrawMenu(player, network, dimension, entry) {
    const title = entry.item.nameTag
      ? `${entry.item.nameTag} (${prettyId(entry.item.typeId)})`
      : prettyId(entry.item.typeId);
    const details = [`Available: §b${formatNumber(entry.count)}`, `ID: §7${entry.item.typeId}`];
    if (entry.item.enchantments?.length) {
      details.push(`Enchants: §d${entry.item.enchantments.map((e) => `${e.id} ${e.level}`).join(", ")}`);
    }
    if (entry.item.lore?.length) {
      details.push(`Lore: §7${entry.item.lore.join(" | ")}`);
    }

    const form = new ActionFormData()
      .title(title)
      .body(details.join("\n"))
      .button("Take 1")
      .button("Take 16")
      .button("Take 64")
      .button("Custom Amount...");

    const res = await form.show(player);
    if (res.canceled || res.selection === undefined) return;

    let amount = [1, 16, 64][res.selection];
    if (res.selection === 3) {
      // "Custom Amount..." — a modal for arbitrary counts.
      const modal = new ModalFormData()
        .title("Custom Withdraw Amount")
        .textField(`Amount (max ${entry.count})`, "64", { defaultValue: "64" });
      const mRes = await modal.show(player);
      if (mRes.canceled || !mRes.formValues) return;
      amount = Math.max(1, Math.min(entry.count, Math.floor(Number(mRes.formValues[0]) || 0)));
    }

    if (!amount || amount <= 0) return;

    // Take the stack out of the network by signature (exact match incl. NBT).
    const pull = this.networkManager.extractBySignature(network, dimension, entry.signature, amount);
    if (pull.extracted <= 0 || !pull.item) {
      player.sendMessage("§c[RS] Item no longer available.");
      return;
    }

    // Give what fits; push the overflow back into the network.
    const stacks = buildItemStacks(pull.item, pull.extracted, this.ItemStack, this.EnchantmentTypes);
    const unadded = giveStacksToPlayer(player, stacks);
    if (unadded > 0) {
      this.networkManager.insertSerializedItem(network, dimension, pull.item, unadded);
      player.sendMessage(`§e[RS] Inventory full — withdrew ${pull.extracted - unadded}, returned ${unadded} to network.`);
    } else {
      player.sendMessage(`§a[RS] Withdrew ${pull.extracted}x ${prettyId(pull.item.typeId)}.`);
    }
  }

  // --- Encoded Patterns / Network Crafter Table ---

  /** Crafter pattern-list management (add/remove patterns). */
  async _openNetworkCrafter(player, network, dimension) {
    const recipes = this.store.get(CUSTOM_RECIPES_KEY, []);
    const form = new ActionFormData()
      .title("RS Patterns & Crafter")
      .body("Craft vanilla or modded recipes directly using ingredients from your RS network.")
      .button("§a+ Encode New Recipe");

    for (const r of recipes) {
      const ingSummary = r.inputs.map((i) => `${i.count}x ${prettyId(i.typeId)}`).join(", ");
      form.button(
        `§b${r.outputCount}x ${prettyId(r.outputTypeId)}\n§7${ingSummary}`,
        this.iconResolver.resolve(r.outputTypeId)
      );
    }

    const res = await form.show(player);
    if (res.canceled || res.selection === undefined) return;

    if (res.selection === 0) {
      // "Encode New Recipe" — free-form modal: output id/count + inputs as
      // "id*count" tokens. Saved into the shared CUSTOM_RECIPES_KEY store the
      // grids' request view and crafters both read.
      const modal = new ModalFormData()
        .title("Encode Network Recipe")
        .textField("Output Item ID (vanilla or modded)", "e.g. minecraft:chest or myaddon:gear")
        .textField("Output Count", "1", { defaultValue: "1" })
        .textField("Inputs (comma-separated: item_id*count)", "e.g. minecraft:oak_planks*8");

      const mRes = await modal.show(player);
      if (mRes.canceled || !mRes.formValues) return;

      const outputTypeId = String(mRes.formValues[0] || "").trim();
      const outputCount = Math.max(1, Math.floor(Number(mRes.formValues[1]) || 1));
      const rawInputs = String(mRes.formValues[2] || "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);

      // Parse "id*count" tokens; entries without a namespace are dropped.
      const inputs = [];
      for (const token of rawInputs) {
        const [id, cntStr] = token.split("*");
        if (!id || !id.includes(":")) continue;
        inputs.push({ typeId: id.trim(), count: Math.max(1, Math.floor(Number(cntStr) || 1)) });
      }

      if (!outputTypeId.includes(":") || inputs.length === 0) {
        player.sendMessage("§c[RS] Invalid recipe. Use namespaced IDs like 'minecraft:oak_planks*8'.");
        return;
      }

      recipes.push({ outputTypeId, outputCount, inputs });
      this.store.set(CUSTOM_RECIPES_KEY, recipes);
      player.sendMessage(`§a[RS] Encoded recipe for ${outputCount}x ${prettyId(outputTypeId)}.`);
      return this._openNetworkCrafter(player, network, dimension);
    }

    const recipe = recipes[res.selection - 1];
    if (!recipe) return;

    const craftForm = new ActionFormData()
      .title(`Craft ${prettyId(recipe.outputTypeId)}`)
      .body(
        `Output: §b${recipe.outputCount}x ${prettyId(recipe.outputTypeId)}\n` +
          `Inputs:\n` +
          recipe.inputs.map((i) => ` - ${i.count}x ${prettyId(i.typeId)}`).join("\n")
      )
      .button("Craft 1x")
      .button("Craft 16x")
      .button("§cDelete Recipe");

    const cRes = await craftForm.show(player);
    if (cRes.canceled || cRes.selection === undefined) return;

    if (cRes.selection === 2) {
      recipes.splice(res.selection - 1, 1);
      this.store.set(CUSTOM_RECIPES_KEY, recipes);
      player.sendMessage("§e[RS] Recipe deleted.");
      return this._openNetworkCrafter(player, network, dimension);
    }

    const times = cRes.selection === 0 ? 1 : 16;
    const allItems = this.networkManager.listItems(network, dimension);
    const countsById = new Map();
    for (const e of allItems) {
      countsById.set(e.item.typeId, (countsById.get(e.item.typeId) || 0) + e.count);
    }

    for (const ing of recipe.inputs) {
      const have = countsById.get(ing.typeId) || 0;
      if (have < ing.count * times) {
        player.sendMessage(`§c[RS] Missing ${ing.count * times - have}x ${prettyId(ing.typeId)}.`);
        return;
      }
    }

    let outStacks;
    try {
      outStacks = buildItemStacks(
        { typeId: recipe.outputTypeId },
        recipe.outputCount * times,
        this.ItemStack,
        this.EnchantmentTypes
      );
    } catch {
      player.sendMessage(`§c[RS] Unknown output item ID: ${recipe.outputTypeId}`);
      return;
    }

    for (const ing of recipe.inputs) {
      this.networkManager.extractByTypeId(network, dimension, ing.typeId, ing.count * times);
    }

    const unadded = giveStacksToPlayer(player, outStacks);
    if (unadded > 0) {
      this.networkManager.insertSerializedItem(network, dimension, { typeId: recipe.outputTypeId }, unadded);
    }
    player.sendMessage(`§a[RS] Crafted ${recipe.outputCount * times}x ${prettyId(recipe.outputTypeId)}!`);
  }

  // --- Java-Style Scrollable Fluid Grid (§r§s§g§r, 136 buttons) ---

  /** Fluid-grid fallback: bucket deposit/withdrawal via forms. */
  async openFluidGrid(player, network, dimension = null, options = {}) {
    if (!network.active) {
      player.sendMessage("§c[RS] Network offline: connect a Controller.");
      return;
    }

    const search = (options.search || "").trim().toLowerCase();
    let fluids = this.networkManager.listFluids(network).sort((a, b) => b.amountMb - a.amountMb);
    if (search) {
      fluids = fluids.filter((f) => f.fluidId.toLowerCase().includes(search));
    }

    const form = new ActionFormData()
      .title(`${RS_GRID_PREFIX}Fluid Grid`)
      .body("");

    // 0..89: 90 Scrollable Fluid Slots
    const visible = fluids.slice(0, SCROLL_SLOTS);
    for (let i = 0; i < SCROLL_SLOTS; i++) {
      const f = visible[i];
      if (!f) {
        form.button("", "textures/ui/rs_btn_empty");
      } else {
        form.button(formatSlotCount(f.amountMb), this.iconResolver.resolveFluid(f.fluidId));
      }
    }

    // 90..95: 6 Left Sidebar buttons (95 = Register Custom Fluid)
    form.button("", "textures/ui/rs_btn_redstone"); // 90
    form.button("", "textures/ui/rs_btn_dir_desc"); // 91
    form.button("", "textures/ui/rs_btn_list"); // 92
    form.button("", "textures/ui/rs_btn_sort_count"); // 93
    form.button("", "textures/ui/rs_btn_search_mode"); // 94
    form.button("", "textures/ui/rs_btn_deposit"); // 95: Register Custom Fluid

    // 96: Search Bar
    form.button(search ? search : "Search...", "textures/ui/rs_btn_empty");

    // 97..99: 3 Right View Tabs
    form.button("", "textures/ui/rs_btn_grid_tab"); // 97: Back to Item/Crafting Grid
    form.button("", "textures/ui/rs_btn_fluid"); // 98: Fluid Grid
    form.button("", "textures/ui/rs_btn_craft"); // 99: Patterns

    // 100..135: Full 36-slot Player Inventory (click any vanilla/modded *_bucket to deposit!)
    const inv = player.getComponent("minecraft:inventory")?.container;
    appendPlayerInventoryButtons(form, inv, this.iconResolver);

    const res = await form.show(player);
    if (res.canceled || res.selection === undefined) return;

    const sel = res.selection;

    if (sel === 94 || sel === 96) {
      const nextOpts = await this._openSearchModal(player, { search });
      return this.openFluidGrid(player, network, dimension, { ...options, ...nextOpts });
    }
    if (sel === 95) {
      const modal = new ModalFormData()
        .title("Register Custom Fluid")
        .textField("Fluid ID (namespaced)", "e.g. myaddon:oil")
        .textField("Display Name", "e.g. Crude Oil")
        .textField("Bucket Item ID", "e.g. myaddon:oil_bucket")
        .textField("World Block ID (optional)", "e.g. myaddon:oil");

      const mRes = await modal.show(player);
      if (!mRes.canceled && mRes.formValues) {
        try {
          const reg = this.fluidRegistry.registerFluid({
            id: String(mRes.formValues[0] || "").trim(),
            name: String(mRes.formValues[1] || "").trim() || undefined,
            bucketItemId: String(mRes.formValues[2] || "").trim() || undefined,
            blockId: String(mRes.formValues[3] || "").trim() || null,
          });
          player.sendMessage(`§a[RS] Registered custom fluid: ${reg.name} (${reg.id}).`);
        } catch (err) {
          player.sendMessage(`§c[RS] ${err.message}`);
        }
      }
      return this.openFluidGrid(player, network, dimension, options);
    }
    if (sel === 97 && dimension) {
      return this.openGrid(player, network, dimension, { crafting: Boolean(options.returnCrafting) });
    }
    if (sel === 99 && dimension) {
      await this._openNetworkCrafter(player, network, dimension);
      return this.openFluidGrid(player, network, dimension, options);
    }

    // Clicked a fluid slot (0..89) -> withdraw 1 bucket into held empty bucket
    if (sel < SCROLL_SLOTS) {
      const selected = visible[sel];
      if (!selected) return this.openFluidGrid(player, network, dimension, options);
      const def = this.fluidRegistry.getFluidById(selected.fluidId);
      const mb = def.mbPerBucket || MB_PER_BUCKET;
      const { slot, item } = getHeldItem(player);
      const emptyId = def.emptyContainerId || "minecraft:bucket";

      if (!item || !inv || item.typeId !== emptyId) {
        player.sendMessage(`§e[RS] Hold an empty ${prettyId(emptyId)} to withdraw ${def.name} (${formatNumber(selected.amountMb)} mB stored).`);
        return this.openFluidGrid(player, network, dimension, options);
      }
      if (selected.amountMb < mb) {
        player.sendMessage(`§c[RS] Need at least ${mb} mB to fill a bucket.`);
        return this.openFluidGrid(player, network, dimension, options);
      }

      let filledStack;
      try {
        filledStack = new this.ItemStack(def.bucketItemId, 1);
      } catch {
        player.sendMessage(`§c[RS] Bucket item '${def.bucketItemId}' does not exist in this world.`);
        return this.openFluidGrid(player, network, dimension, options);
      }

      const pull = this.networkManager.extractFluid(network, selected.fluidId, mb);
      if (pull.extracted < mb) {
        if (pull.extracted > 0) this.networkManager.insertFluid(network, selected.fluidId, pull.extracted);
        player.sendMessage("§c[RS] Could not withdraw fluid.");
        return this.openFluidGrid(player, network, dimension, options);
      }

      if (item.amount > 1) {
        item.amount -= 1;
        inv.setItem(slot, item);
        giveStacksToPlayer(player, [filledStack]);
      } else {
        inv.setItem(slot, filledStack);
      }
      player.sendMessage(`§a[RS] Withdrew ${mb} mB of ${def.name}.`);
      return this.openFluidGrid(player, network, dimension, options);
    }

    // Clicked a player inventory slot (100..135) -> if it's a filled fluid bucket, store its fluid!
    if (sel >= 100 && sel < 136 && inv) {
      const bedrockSlot = uiInvIdxToBedrockSlot(sel - 100);
      const st = inv.getItem(bedrockSlot);
      if (st) {
        const def = this.fluidRegistry.resolveBucketItem(st.typeId);
        if (def) {
          const mb = def.mbPerBucket || MB_PER_BUCKET;
          const ins = this.networkManager.insertFluid(network, def.id, mb);
          if (ins.inserted === mb) {
            const empty = new this.ItemStack(def.emptyContainerId || "minecraft:bucket", 1);
            if (st.amount > 1) {
              st.amount -= 1;
              inv.setItem(bedrockSlot, st);
              giveStacksToPlayer(player, [empty]);
            } else {
              inv.setItem(bedrockSlot, empty);
            }
            player.sendMessage(`§a[RS] Stored ${mb} mB of ${def.name}.`);
          } else {
            if (ins.inserted > 0) this.networkManager.extractFluid(network, def.id, ins.inserted);
            player.sendMessage("§c[RS] Not enough Fluid Disk space!");
          }
        }
      }
      return this.openFluidGrid(player, network, dimension, options);
    }
  }

  // --- Automation Device Config ---

  /** Generic device config sheet — shared by importers/exporters/
             machines: filters, rates, redstone mode, upgrades. */
  async openDeviceConfig(player, deviceKey, typeId, network = null, dimension = null) {
    const cfg = this.deviceRegistry.getConfig(deviceKey, typeId);
    const isFluid =
      typeId === RS_BLOCKS.FLUID_IMPORTER ||
      typeId === RS_BLOCKS.FLUID_EXPORTER ||
      typeId === RS_BLOCKS.FLUID_PLACER ||
      typeId === RS_BLOCKS.FLUID_ABSORBER;
    const isExt = typeId === RS_BLOCKS.EXTERNAL_STORAGE;
    const isCrafter = typeId === RS_BLOCKS.CRAFTER;
    const isDiskInterface = typeId === RS_BLOCKS.DISK_INTERFACE;
    const isVending = typeId === RS_BLOCKS.VENDING_MACHINE;
    const isQuarry = typeId === RS_BLOCKS.QUARRY;
    const isStockBoard = typeId === RS_BLOCKS.STOCK_BOARD;
    const isFarmer = typeId === RS_BLOCKS.FARMER;
    const isRancher = typeId === RS_BLOCKS.RANCHER;

    const dirOptions = ["auto (block facing)", ...ALL_DIRECTIONS];
    const dirIdx = cfg.direction ? Math.max(0, dirOptions.indexOf(cfg.direction)) : 0;
    const rsModes = ["ignore", "high", "low"];
    const rsIdx = Math.max(0, rsModes.indexOf(cfg.redstoneMode || "ignore"));
    const upSummary = this._upgradeSummary(cfg);

    const modal = new ModalFormData()
      .title(`Configure ${prettyId(typeId)}${upSummary}`)
      .toggle("Enabled", { defaultValue: cfg.enabled !== false })
      .dropdown("Target Face (Adjacent Machine/Block)", dirOptions, { defaultValueIndex: dirIdx });

    let fluidIds = null;
    if (isFluid) {
      const defs = [...this.fluidRegistry.getAllDefinitions().values()];
      const labels = ["Any Fluid", ...defs.map((d) => `${d.name} (${d.id})`)];
      fluidIds = [null, ...defs.map((d) => d.id)];
      if (cfg.fluidFilter && !fluidIds.includes(cfg.fluidFilter)) {
        fluidIds.push(cfg.fluidFilter);
        labels.push(`${prettyId(cfg.fluidFilter)} (${cfg.fluidFilter})`);
      }
      fluidIds.push("__held__");
      labels.push("Set from Held Bucket");
      const curIdx = Math.max(0, fluidIds.indexOf(cfg.fluidFilter || null));
      modal.dropdown("Fluid Filter", labels, { defaultValueIndex: curIdx });
    } else if (isExt) {
      const modes = ["both", "insert_only", "extract_only"];
      modal.dropdown("Access Mode", ["Read & Write", "Insert Only", "Extract Only"], { defaultValueIndex: Math.max(0, modes.indexOf(cfg.mode || "both")) });
    } else if (isCrafter) {
      const lockModes = ["never", "redstone_pulse", "machine_empty", "outputs_received", "high", "low"];
      modal
        .dropdown("Lock Mode", ["Never (always run)", "Lock until redstone pulse", "Lock until machine empty", "Lock until outputs received", "Lock until high redstone", "Lock until low redstone"], { defaultValueIndex: Math.max(0, lockModes.indexOf(cfg.lockMode || "never")) })
        .slider("Priority (higher crafts first)", -10, 10, { valueStep: 1, defaultValue: Math.max(-10, Math.min(10, Number(cfg.priority) || 0)) })
        .textField("Autocrafter Name (shown in Autocrafter Manager)", "e.g. Furnace Array", { defaultValue: cfg.name || "" })
        .toggle("Visible in Autocrafter Manager", { defaultValue: cfg.visibleInManager !== false })
        .toggle("Reset progress on save", { defaultValue: false });
    } else if (isDiskInterface) {
      const diModes = ["into_network", "from_network"];
      const fModes = ["blacklist", "whitelist"];
      modal
        .dropdown("Transfer Direction", ["Insert into Network (disks → network)", "Extract from Network (network → disks)"], { defaultValueIndex: Math.max(0, diModes.indexOf(cfg.mode || "into_network")) })
        .dropdown("Filter Mode", ["Blacklist", "Whitelist"], { defaultValueIndex: Math.max(0, fModes.indexOf(cfg.filterMode || "blacklist")) })
        .textField("Filter Item IDs (comma-separated, or 'held')", "e.g. minecraft:iron_ingot", { defaultValue: (cfg.filters || []).join(", ") })
        .slider("Items Per Tick Cycle", 1, 64, { valueStep: 1, defaultValue: Math.min(64, Math.max(1, Number(cfg.transferRate) || 8)) });
    } else if (isVending) {
      const vend = cfg.vend || {};
      modal
        .textField("Price: item=count", "e.g. minecraft:diamond=5", { defaultValue: vend.price || "" })
        .textField("Product: item=count", "e.g. minecraft:netherite_ingot=1", { defaultValue: vend.product || "" });
    } else if (isQuarry) {
      modal.toggle("Reset mining cursor (start a fresh shaft)", { defaultValue: false });
    } else if (isStockBoard) {
      modal.textField("Tracked item id", "e.g. minecraft:iron_ingot", { defaultValue: cfg.tracked || "" });
    } else if (isFarmer) {
      modal
        .toggle("Till bare dirt/grass into farmland", { defaultValue: cfg.till !== false })
        .toggle("Fertilize crops with network bonemeal", { defaultValue: cfg.fertilize !== false });
    } else if (isRancher) {
      modal
        .toggle("Milk cows/goats/mooshrooms", { defaultValue: cfg.milk !== false })
        .toggle("Shear sheep", { defaultValue: cfg.shear !== false })
        .toggle("Breed animals (needs food in network)", { defaultValue: cfg.breed !== false });
    } else {
      const fModes = ["blacklist", "whitelist"];
      modal
        .dropdown("Filter Mode", ["Blacklist", "Whitelist"], { defaultValueIndex: Math.max(0, fModes.indexOf(cfg.filterMode || "blacklist")) })
        .textField("Filter Item IDs (comma-separated, or 'held')", "e.g. minecraft:iron_ingot, myaddon:copper_dust", { defaultValue: (cfg.filters || []).join(", ") })
        .dropdown("Quick Set Filter", ["Keep text field above", "Use held item", "Clear all filters"], { defaultValueIndex: 0 })
        .slider("Items Per Tick Cycle", 1, 64, { valueStep: 1, defaultValue: Math.min(64, Math.max(1, Number(cfg.transferRate) || 8)) });
    }

    // Universal device options.
    const regHint = typeId === RS_BLOCKS.IMPORTER
      ? "Regulator: keep at most this many in target (id=amount,...)"
      : "Regulator: keep exactly this many in target (id=amount,...)";
    modal
      .dropdown("Redstone Mode", ["Ignore redstone", "Only when powered (high)", "Only when unpowered (low)"], { defaultValueIndex: rsIdx })
      .textField(regHint, "e.g. minecraft:iron_ingot=64", { defaultValue: this._regulatorText(cfg) })
      .toggle("Eject all installed upgrades on save", { defaultValue: false });

    const res = await modal.show(player);
    if (res.canceled || !res.formValues) {
      player.sendMessage("§e[RS] Config closed without saving — press §aSubmit§e to apply changes.");
      return;
    }

    const enabled = Boolean(res.formValues[0]);
    const chosenDirIdx = Number(res.formValues[1]) || 0;
    const direction = chosenDirIdx === 0 ? null : dirOptions[chosenDirIdx];

    const updated = { ...cfg, typeId, enabled, direction };
    let idx = 2;

    if (isFluid) {
      const pick = fluidIds[Number(res.formValues[idx]) || 0];
      if (pick === "__held__") {
        const { item } = getHeldItem(player);
        const def = item ? this.fluidRegistry.resolveBucketItem(item.typeId) : null;
        if (def) {
          updated.fluidFilter = def.id;
        } else {
          updated.fluidFilter = cfg.fluidFilter || "";
          player.sendMessage("§e[RS] No filled bucket in hand — kept previous fluid filter.");
        }
      } else {
        updated.fluidFilter = pick || "";
      }
      idx += 1;
    } else if (isExt) {
      const modes = ["both", "insert_only", "extract_only"];
      updated.mode = modes[Number(res.formValues[idx]) || 0];
      idx += 1;
    } else if (isCrafter) {
      const lockModes = ["never", "redstone_pulse", "machine_empty", "outputs_received", "high", "low"];
      updated.patterns = await this._manageCrafterPatterns(player, network, dimension, cfg);
      updated.lockMode = lockModes[Number(res.formValues[idx]) || 0];
      updated.priority = Number(res.formValues[idx + 1]) || 0;
      updated.name = String(res.formValues[idx + 2] || "").trim();
      updated.visibleInManager = Boolean(res.formValues[idx + 3]);
      if (res.formValues[idx + 4]) {
        for (const p of updated.patterns) p.produced = 0;
      }
      idx += 5;
    } else if (isDiskInterface) {
      const diModes = ["into_network", "from_network"];
      updated.mode = diModes[Number(res.formValues[idx]) || 0];
      const fModes = ["blacklist", "whitelist"];
      updated.filterMode = fModes[Number(res.formValues[idx + 1]) || 0];
      updated.filters = String(res.formValues[idx + 2] || "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      updated.transferRate = Math.max(1, Math.min(64, Number(res.formValues[idx + 3]) || 8));
      idx += 4;
    } else if (isVending) {
      updated.vend = {
        price: String(res.formValues[idx] || "").trim(),
        product: String(res.formValues[idx + 1] || "").trim(),
      };
      idx += 2;
    } else if (isQuarry) {
      if (res.formValues[idx]) { updated.qc = { i: 0, depth: 1 }; updated.qDone = false; }
      idx += 1;
    } else if (isStockBoard) {
      updated.tracked = String(res.formValues[idx] || "").trim();
      idx += 1;
    } else if (isFarmer) {
      updated.till = Boolean(res.formValues[idx]);
      updated.fertilize = Boolean(res.formValues[idx + 1]);
      idx += 2;
    } else if (isRancher) {
      updated.milk = Boolean(res.formValues[idx]);
      updated.shear = Boolean(res.formValues[idx + 1]);
      updated.breed = Boolean(res.formValues[idx + 2]);
      idx += 3;
    } else {
      const fModes = ["blacklist", "whitelist"];
      updated.filterMode = fModes[Number(res.formValues[idx]) || 0];
      const quickSet = Number(res.formValues[idx + 2]) || 0;
      if (quickSet === 1) {
        const { item } = getHeldItem(player);
        if (item) {
          updated.filters = [item.typeId];
        } else {
          updated.filters = cfg.filters || [];
          player.sendMessage("§e[RS] Empty hand — kept previous filters.");
        }
      } else if (quickSet === 2) {
        updated.filters = [];
      } else {
        const raw = String(res.formValues[idx + 1] || "").trim();
        if (raw.toLowerCase() === "held") {
          const { item } = getHeldItem(player);
          updated.filters = item ? [item.typeId] : [];
        } else {
          updated.filters = raw
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean);
        }
      }
      updated.transferRate = Math.max(1, Math.min(64, Number(res.formValues[idx + 3]) || 8));
      idx += 4;
    }

    // Universal options (appended after device-specific fields).
    updated.redstoneMode = rsModes[Number(res.formValues[idx]) || 0] || "ignore";
    updated.regulatorAmounts = this._parseRegulatorText(res.formValues[idx + 1]);
    const ejectUpgrades = Boolean(res.formValues[idx + 2]);

    this.deviceRegistry.register(deviceKey, typeId, updated);
    this.deviceRegistry.saveConfig(deviceKey, updated);
    player.sendMessage(`§a[RS] Saved configuration for ${prettyId(typeId)}.`);

    if (ejectUpgrades) {
      this._ejectUpgrades(player, deviceKey);
    }
  }

  /** Which diskIds are mounted where (UI labels). */
  _mountedIds() {
    return this.networkManager.getMountedDiskIds ? this.networkManager.getMountedDiskIds() : null;
  }

  /** Installed upgrades -> one-line status text. */
  _upgradeSummary(cfg) {
    const ups = cfg && cfg.upgrades;
    if (!ups) return "";
    const parts = [];
    const short = {
      "rs:speed_upgrade": "⚡",
      "rs:stack_upgrade": "▤",
      "rs:range_upgrade": "📶",
      "rs:creative_range_upgrade": "∞",
      "rs:autocrafting_upgrade": "🏗",
      "rs:regulator_upgrade": "⚖",
      "rs:fortune_upgrade": "💎",
      "rs:silk_touch_upgrade": "✋",
    };
    for (const [id, n] of Object.entries(ups)) {
      if (n > 0) parts.push(`${short[id] || id.split(":")[1]}${n}`);
    }
    return parts.length ? ` §8[${parts.join(" ")}]` : "";
  }

  /** Regulator upgrade's keep-count label. */
  _regulatorText(cfg) {
    const reg = cfg && cfg.regulatorAmounts;
    if (!reg || typeof reg !== "object") return "";
    return Object.entries(reg).map(([k, v]) => `${k}=${v}`).join(", ");
  }

  /** Parse the regulator keep-count back out of a form. */
  _parseRegulatorText(raw) {
    const out = {};
    for (const part of String(raw || "").split(",")) {
      const [id, amt] = part.split("=").map((s) => (s || "").trim());
      if (!id) continue;
      const n = Math.max(0, Math.floor(Number(amt) || 0));
      if (n > 0) out[id] = n;
    }
    return out;
  }

  /** Pop all upgrades out of a device into the player's hands. */
  _ejectUpgrades(player, deviceKey) {
    const cfg = this.deviceRegistry.getConfig(deviceKey);
    const ups = cfg.upgrades || {};
    const stacks = [];
    for (const [id, n] of Object.entries(ups)) {
      for (let i = 0; i < n; i++) {
        try {
          stacks.push(new this.ItemStack(id, 1));
        } catch {}
      }
    }
    if (stacks.length) {
      const unadded = giveStacksToPlayer(player, stacks);
      cfg.upgrades = {};
      this.deviceRegistry.saveConfig(deviceKey, cfg);
      player.sendMessage(
        unadded > 0
          ? "§e[RS] Ejected upgrades — some dropped at your feet (inventory full)."
          : "§a[RS] Ejected all installed upgrades."
      );
    }
  }

  // --- Pattern Terminal ---

  /**
   * Physical rs:pattern item carrying an encoded recipe in a dynamic property.
   */
  /** Write an encoded rs:pattern item from a recipe. */
  _makePatternItem(recipe) {
    const stack = new this.ItemStack("rs:pattern", 1);
    stack.setDynamicProperty(
      "rs:pattern_data",
      JSON.stringify({
        out: recipe.outputTypeId,
        count: recipe.outputCount || 1,
        inputs: recipe.inputs || [],
      })
    );
    stack.nameTag = `§bPattern: ${prettyId(recipe.outputTypeId)}`;
    stack.setLore([
      `§7Creates §f${recipe.outputCount || 1}x ${prettyId(recipe.outputTypeId)}`,
      `§7From: §8${(recipe.inputs || []).map((i) => `${i.count}x ${prettyId(i.typeId)}`).join(", ")}`,
      "§8Insert into a Crafter to autocraft.",
    ]);
    return stack;
  }

  /** Persist a player-encoded recipe into CUSTOM_RECIPES_KEY so the
             crafter + recipe book can see it. */
  _registerCustomRecipe(recipe) {
    const recipes = this.store.get(CUSTOM_RECIPES_KEY) || [];
    const idx = recipes.findIndex((r) => r.outputTypeId === recipe.outputTypeId);
    const entry = {
      outputTypeId: recipe.outputTypeId,
      outputCount: recipe.outputCount || 1,
      inputs: recipe.inputs || [],
    };
    if (idx >= 0) recipes[idx] = entry;
    else recipes.push(entry);
    this.store.set(CUSTOM_RECIPES_KEY, recipes);
  }

  /**
   * Pattern Terminal UI: encode recipes into the network's pattern library
   * and produce physical rs:pattern items for loading into Crafters.
   */
  /** Pattern grid: matrix -> encode to blank pattern. */
  async openPatternTerminal(player, network, dimension, deviceKey) {
    for (;;) {
      const recipes = this.store.get(CUSTOM_RECIPES_KEY) || [];
      const menu = new ActionFormData()
        .title("Pattern Terminal")
        .body(
          recipes.length
            ? `${recipes.length} encoded pattern(s). Tap one to get the pattern item or delete it.`
            : "No patterns encoded yet. Encode a recipe to get started."
        );
      menu.button("§a+ Encode New Pattern");
      for (const r of recipes) {
        menu.button(`${r.outputCount || 1}x ${prettyId(r.outputTypeId)}`, this.iconResolver.resolve(r.outputTypeId));
      }

      const res = await menu.show(player);
      if (res.canceled || res.selection === undefined) return;
      if (res.selection === 0) {
        await this._encodePatternFlow(player);
        continue;
      }
      await this._patternEntryMenu(player, recipes[res.selection - 1], res.selection - 1);
    }
  }

  /** Actions on one encoded pattern. */
  async _patternEntryMenu(player, recipe, index) {
    const sub = new ActionFormData()
      .title(`Pattern: ${prettyId(recipe.outputTypeId)}`)
      .body(
        `§7Creates §f${recipe.outputCount || 1}x ${prettyId(recipe.outputTypeId)}\n` +
          `§7From: §f${(recipe.inputs || []).map((i) => `${i.count}x ${prettyId(i.typeId)}`).join(", ")}`
      )
      .button("§aGet Pattern Item")
      .button("§cDelete Pattern");
    const res = await sub.show(player);
    if (res.canceled || res.selection === undefined) return;
    if (res.selection === 0) {
      try {
        const unadded = giveStacksToPlayer(player, [this._makePatternItem(recipe)]);
        if (unadded > 0) player.sendMessage("§c[RS] Inventory full — dropped the pattern at your feet.");
        else player.sendMessage(`§a[RS] Pattern item created: ${prettyId(recipe.outputTypeId)}.`);
      } catch (e) {
        player.sendMessage("§c[RS] Could not create the pattern item.");
      }
      return;
    }
    const recipes = this.store.get(CUSTOM_RECIPES_KEY) || [];
    if (recipes[index] && recipes[index].outputTypeId === recipe.outputTypeId) {
      recipes.splice(index, 1);
      this.store.set(CUSTOM_RECIPES_KEY, recipes);
      player.sendMessage(`§e[RS] Deleted pattern for ${prettyId(recipe.outputTypeId)}.`);
    }
  }

  /** Matrix -> recipe match -> write pattern -> register recipe. */
  async _encodePatternFlow(player) {
    // Search first — ~1300 recipes can't fit on one form.
    const search = new ModalFormData()
      .title("Encode Pattern — Search")
      .textField("Item to craft (name or id):", "e.g. oak door, chest, piston", { defaultValue: "" });
    const sres = await search.show(player);
    if (sres.canceled || !sres.formValues) return;
    const query = String(sres.formValues[0] || "").trim().toLowerCase();

    let recipes = listAllRecipes();
    if (query) {
      recipes = recipes.filter(
        (r) =>
          r.outputTypeId.toLowerCase().includes(query) ||
          prettyId(r.outputTypeId).toLowerCase().includes(query)
      );
    }
    if (!recipes.length) {
      player.sendMessage(`§e[RS] No recipe matches "${query}".`);
      return;
    }
    // Cap what we render — form buttons beyond this are unusable anyway.
    const shown = recipes.slice(0, 60);

    const pick = new ActionFormData()
      .title("Encode Pattern")
      .body(
        `§7${recipes.length} match${recipes.length === 1 ? "" : "es"}` +
          (recipes.length > shown.length ? ` §8(showing first ${shown.length} — refine your search)` : "")
      );
    for (const r of shown) {
      pick.button(`${r.outputCount}x ${prettyId(r.outputTypeId)}`, this.iconResolver.resolve(r.outputTypeId));
    }
    const res = await pick.show(player);
    if (res.canceled || res.selection === undefined) return;
    const recipe = shown[res.selection];
    if (!recipe) return;

    this._registerCustomRecipe(recipe);
    try {
      const unadded = giveStacksToPlayer(player, [this._makePatternItem(recipe)]);
      if (unadded > 0) player.sendMessage("§c[RS] Inventory full — dropped the pattern at your feet.");
    } catch (e) {}
    player.sendMessage(`§a[RS] Encoded pattern: ${prettyId(recipe.outputTypeId)}.`);
  }

  /**
   * Insert a held rs:pattern item into a Crafter's pattern list, prompting
   * for the keep-stocked target amount.
   */
  /** Attach an encoded pattern to a specific crafter slot. */
  async bindCrafterPattern(player, deviceKey) {
    // Called when a player uses an encoded pattern item on a crafter: loads
    // the pattern into the crafter's keep-stocked list and registers the
    // recipe so it appears in request views.
    const inv = player.getComponent("minecraft:inventory")?.container;
    const slot = player.selectedSlotIndex ?? 0;
    const held = inv?.getItem(slot);
    if (!held || held.typeId !== "rs:pattern") return;

    let data = null;
    try {
      const raw = held.getDynamicProperty("rs:pattern_data");
      data = raw ? JSON.parse(raw) : null;
    } catch (e) {}
    if (!data || !data.out) {
      player.sendMessage("§e[RS] Blank pattern — encode it in a Pattern Terminal first.");
      return;
    }

    const amt = new ModalFormData()
      .title(`Keep Stocked: ${prettyId(data.out)}`)
      .textField("Craft until the network holds this many:", "e.g. 64", { defaultValue: "64" });
    const res = await amt.show(player);
    if (res.canceled || !res.formValues) return;
    const target = Math.max(1, Math.floor(Number(res.formValues[0]) || 1));

    // Upsert the pattern into the crafter config (keyed on output typeId).
    const cfg = this.deviceRegistry.getConfig(deviceKey, RS_BLOCKS.CRAFTER);
    const patterns = (cfg.patterns || []).map((p) => ({ ...p }));
    const existing = patterns.findIndex((p) => p.out === data.out);
    if (existing >= 0) patterns[existing].target = target;
    else patterns.push({ out: data.out, target, produced: 0 });
    cfg.patterns = patterns;
    this.deviceRegistry.saveConfig(deviceKey, cfg);

    this._registerCustomRecipe({
      outputTypeId: data.out,
      outputCount: data.count || 1,
      inputs: data.inputs || [],
    });

    try {
      if (held.amount > 1) {
        held.amount -= 1;
        inv.setItem(slot, held);
      } else {
        inv.setItem(slot, undefined);
      }
    } catch (e) {}
    player.sendMessage(`§a[RS] Pattern loaded into Crafter: keep ${target}x ${prettyId(data.out)} stocked.`);
  }

  /** sig -> count map of the whole network (book filtering). */
  _networkItemCounts(network, dimension) {
    const avail = new Map();
    if (network && network.active && dimension) {
      try {
        for (const e of this.networkManager.listItems(network, dimension) || []) {
          if (e.item && e.item.typeId) {
            avail.set(e.item.typeId, (avail.get(e.item.typeId) || 0) + (e.count || 0));
          }
        }
      } catch (e) {}
    }
    return avail;
  }

  /**
   * Interactive pattern manager for the Crafter: lists current patterns
   * (tap to remove) and lets the player add a recipe picked from what the
   * network can currently craft, with a target amount.
   * @returns {Promise<Array<{out: string, target: number, produced: number}>>}
   */
  /** Add/remove/view patterns on a crafter. */
  async _manageCrafterPatterns(player, network, dimension, cfg) {
    const patterns = (cfg.patterns || []).map((p) => ({ ...p }));
    for (;;) {
      const menu = new ActionFormData()
        .title("Crafter Patterns")
        .body(
          patterns.length
            ? "Tap a pattern to remove it, or add a new recipe below."
            : "No patterns yet. Add a recipe your network can craft."
        );
      menu.button("§a+ Add Recipe from Network");
      for (const p of patterns) {
        menu.button(
          `§b${p.target}x ${prettyId(p.out)}\n§7produced ${p.produced || 0}/${p.target}${p.error ? `  §c[${p.error}]` : ""}`,
          this.iconResolver.resolve(p.out)
        );
      }
      menu.button("§8Done");

      const res = await menu.show(player);
      if (res.canceled || res.selection === undefined || res.selection === patterns.length + 1) break;

      if (res.selection === 0) {
        // "Add Recipe": list only recipes whose inputs the network can cover
        // right now (vanilla + pack + custom recipes).
        const avail = this._networkItemCounts(network, dimension);
        let customRecipes = [];
        try {
          customRecipes = this.store.get(CUSTOM_RECIPES_KEY) || [];
        } catch (e) {}
        const recipes = listCraftableRecipes(avail, customRecipes);
        if (!recipes.length) {
          player.sendMessage("§e[RS] Nothing craftable from current network contents.");
          continue;
        }
        const pick = new ActionFormData()
          .title("Craftable Recipes")
          .body(`§7${recipes.length} recipe(s) your network can craft right now:`);
        for (const r of recipes) {
          pick.button(`${r.outputCount}x ${prettyId(r.outputTypeId)}`, this.iconResolver.resolve(r.outputTypeId));
        }
        const pRes = await pick.show(player);
        if (pRes.canceled || pRes.selection === undefined) continue;
        const recipe = recipes[pRes.selection];
        if (!recipe) continue;

        const amt = new ModalFormData()
          .title(`Keep Stocked: ${prettyId(recipe.outputTypeId)}`)
          .textField("Craft until the network holds this many:", "e.g. 1000", { defaultValue: "64" });
        const aRes = await amt.show(player);
        if (aRes.canceled || !aRes.formValues) continue;
        const target = Math.max(1, Math.floor(Number(aRes.formValues[0]) || 1));
        // Upsert: same output updates its target, new output appends.
        const existing = patterns.findIndex((p) => p.out === recipe.outputTypeId);
        if (existing >= 0) {
          patterns[existing].target = target;
        } else {
          patterns.push({ out: recipe.outputTypeId, target, produced: 0 });
        }
        continue;
      }

      // Any other selection = tap on a pattern row -> remove it.
      patterns.splice(res.selection - 1, 1);
    }
    return patterns;
  }

  // --- Detector ---

  /** Detector threshold + redstone-mode form. */
  async openDetectorConfig(player, deviceKey, network = null) {
    const cfg = this.deviceRegistry.getConfig(deviceKey, RS_BLOCKS.DETECTOR);
    const modes = ["equal", "above", "under"];

    const modal = new ModalFormData()
      .title("Configure Detector")
      .toggle("Enabled", { defaultValue: cfg.enabled !== false })
      .textField("Resource ID (item or fluid id, or 'held')", "e.g. minecraft:iron_ingot or water", { defaultValue: cfg.resource || "" })
      .toggle("Resource is a fluid", { defaultValue: Boolean(cfg.isFluidResource) })
      .textField("Threshold amount (items, or mB for fluids)", "e.g. 64", { defaultValue: String(cfg.amount || 0) })
      .dropdown("Emit signal when amount is…", ["Equal to threshold", "Above threshold", "Below threshold"], { defaultValueIndex: Math.max(0, modes.indexOf(cfg.mode || "above")) });

    const res = await modal.show(player);
    if (res.canceled || !res.formValues) {
      player.sendMessage("§e[RS] Config closed without saving — press §aSubmit§e to apply changes.");
      return;
    }

    const updated = { ...cfg, typeId: RS_BLOCKS.DETECTOR };
    updated.enabled = Boolean(res.formValues[0]);
    let resource = String(res.formValues[1] || "").trim();
    let isFluid = Boolean(res.formValues[2]);
    if (resource.toLowerCase() === "held") {
      // "held" resolves the currently held item (or its fluid for buckets).
      const { item } = getHeldItem(player);
      const def = item ? this.fluidRegistry.resolveBucketItem(item.typeId) : null;
      if (def) {
        resource = def.id;
        isFluid = true;
      } else if (item) {
        resource = item.typeId;
        isFluid = false;
      } else {
        player.sendMessage("§e[RS] Empty hand — kept previous resource.");
        resource = cfg.resource || "";
        isFluid = Boolean(cfg.isFluidResource);
      }
    }
    updated.resource = resource;
    updated.isFluidResource = isFluid;
    updated.amount = Math.max(0, Math.floor(Number(res.formValues[3]) || 0));
    updated.mode = modes[Number(res.formValues[4]) || 0] || "above";
    updated.redstoneMode = cfg.redstoneMode || "ignore";

    this.deviceRegistry.saveConfig(deviceKey, updated);
    player.sendMessage(
      `§a[RS] Detector set: ${prettyId(resource) || "(unset)"} ${updated.mode} ${updated.amount}${isFluid ? " mB" : ""}.`
    );
  }

  // --- Relay ---

  /** Relay on/off gate form. */
  async openRelayConfig(player, deviceKey) {
    const cfg = this.deviceRegistry.getConfig(deviceKey, RS_BLOCKS.RELAY);
    const modal = new ModalFormData()
      .title("Configure Relay")
      .toggle("Pass-through (relay network signal)", { defaultValue: cfg.passThrough !== false })
      .dropdown("Redstone Mode", ["Ignore redstone", "Only when powered (high)", "Only when unpowered (low)"], {
        defaultValueIndex: Math.max(0, ["ignore", "high", "low"].indexOf(cfg.redstoneMode || "ignore")),
      });

    const res = await modal.show(player);
    if (res.canceled || !res.formValues) return;

    const updated = { ...cfg, typeId: RS_BLOCKS.RELAY };
    updated.passThrough = Boolean(res.formValues[0]);
    updated.redstoneMode = ["ignore", "high", "low"][Number(res.formValues[1]) || 0];
    this.deviceRegistry.saveConfig(deviceKey, updated);
    player.sendMessage(
      `§a[RS] Relay ${updated.passThrough ? "passing signal" : "§cBLOCKING signal§a"} (${updated.redstoneMode}).`
    );
  }

  // --- Wireless Transmitter ---

  /** Wireless transmitter range card slots. */
  async openWirelessTransmitterConfig(player, deviceKey) {
    const cfg = this.deviceRegistry.getConfig(deviceKey, RS_BLOCKS.WIRELESS_TRANSMITTER);
    const rangeUps = Number((cfg.upgrades || {})["rs:range_upgrade"]) || 0;
    const creative = Number((cfg.upgrades || {})["rs:creative_range_upgrade"]) || 0;
    const range = creative ? "infinite" : String(16 + 8 * Math.min(4, rangeUps));
    const modal = new ModalFormData()
      .title("Wireless Transmitter")
      .toggle("Enabled", { defaultValue: cfg.enabled !== false })
      .toggle("Eject all installed upgrades on save", { defaultValue: false });

    const res = await modal.show(player);
    if (res.canceled || !res.formValues) return;
    const updated = { ...cfg, typeId: RS_BLOCKS.WIRELESS_TRANSMITTER, enabled: Boolean(res.formValues[0]) };
    this.deviceRegistry.saveConfig(deviceKey, updated);
    player.sendMessage(`§a[RS] Wireless Transmitter range: §b${range} blocks§a. Add Range Upgrades (hold + right-click) to extend.`);
    if (res.formValues[1]) this._ejectUpgrades(player, deviceKey);
  }

  // --- Storage Monitor ---

  /** Which item/fluid the monitor tracks + amount mode. */
  async openStorageMonitorConfig(player, deviceKey) {
    const cfg = this.deviceRegistry.getConfig(deviceKey, RS_BLOCKS.STORAGE_MONITOR);
    const modal = new ModalFormData()
      .title("Configure Storage Monitor")
      .toggle("Enabled", { defaultValue: cfg.enabled !== false })
      .textField("Monitored resource ('held' for held item/bucket)", "e.g. minecraft:iron_ingot", { defaultValue: cfg.monitored || "" })
      .toggle("Resource is a fluid", { defaultValue: Boolean(cfg.monitoredIsFluid) });

    const res = await modal.show(player);
    if (res.canceled || !res.formValues) return;

    const updated = { ...cfg, typeId: RS_BLOCKS.STORAGE_MONITOR };
    updated.enabled = Boolean(res.formValues[0]);
    let monitored = String(res.formValues[1] || "").trim();
    let isFluid = Boolean(res.formValues[2]);
    if (monitored.toLowerCase() === "held") {
      // "held" resolves the currently held item (or its fluid for buckets).
      const { item } = getHeldItem(player);
      const def = item ? this.fluidRegistry.resolveBucketItem(item.typeId) : null;
      if (def) {
        monitored = def.id;
        isFluid = true;
      } else if (item) {
        monitored = item.typeId;
        isFluid = false;
      } else {
        monitored = cfg.monitored || "";
        isFluid = Boolean(cfg.monitoredIsFluid);
      }
    }
    updated.monitored = monitored;
    updated.monitoredIsFluid = isFluid;
    this.deviceRegistry.saveConfig(deviceKey, updated);
    player.sendMessage(
      monitored
        ? `§a[RS] Storage Monitor now tracks §b${prettyId(monitored)}§a. Right-click to insert, hit (left-click) to extract.`
        : "§e[RS] Storage Monitor cleared."
    );
  }

  // --- Disk Interface ---

  /**
   * Disk slot manager for the Disk Interface: shows its 6 slots, lets the
   * player eject disks, then opens the device config.
   */
  /** Disk-in/disk-out juggling screen (import/export/copy). */
  async openDiskInterface(player, deviceKey, network, dimension) {
    const slots = this.networkManager.getDriveSlots(deviceKey);
    const menu = new ActionFormData().title("Disk Interface");
    const lines = slots.map((s, i) => {
      if (!s) return `§8Slot ${i + 1}: empty`;
      const used = this.diskManager.getUsedAmount(s.diskId);
      return `§fSlot ${i + 1}: §b${prettyId(s.typeId)} §7(${formatNumber(used)} stored)`;
    });
    menu.body(
      "Hold a disk and right-click the block to insert it.\n" +
      "Tap a slot to eject its disk.\n\n" + lines.join("\n")
    );
    for (const s of slots) {
      menu.button(s ? `§cEject: ${prettyId(s.typeId)}` : "§8(empty)", s ? this.iconResolver.resolve(s.typeId) : undefined);
    }
    menu.button("§2Move Contents");
    menu.button("§9Device Settings");

    const res = await menu.show(player);
    if (res.canceled || res.selection === undefined) return;
    // Trailing buttons: "Move Contents" then "Device Settings".
    if (res.selection === slots.length) {
      await this._moveDiskContents(player, slots);
      return this.openDiskInterface(player, deviceKey, network, dimension);
    }
    if (res.selection === slots.length + 1) {
      return this.openDeviceConfig(player, deviceKey, RS_BLOCKS.DISK_INTERFACE, network, dimension);
    }
    // Slot button tapped -> eject that disk back to the player as an item.
    const entry = slots[res.selection];
    if (!entry) return;
    slots[res.selection] = null;
    this.networkManager.saveDriveSlots(deviceKey, slots);
    try {
      const disk = new this.ItemStack(entry.typeId, 1);
      disk.setDynamicProperty("rs:disk_id", entry.diskId);
      this.diskManager.refreshDiskLore(disk, entry.diskId);
      const unadded = giveStacksToPlayer(player, [disk]);
      if (unadded > 0) player.sendMessage("§c[RS] Inventory full — disk dropped at your feet.");
      else player.sendMessage(`§a[RS] Ejected ${prettyId(entry.typeId)}.`);
    } catch (e) {}
    return this.openDiskInterface(player, deviceKey, network, dimension);
  }

  /**
   * Insert a held disk into the first free Disk Interface slot.
   * @returns {boolean} handled
   */
  /** Move a disk between the player's hands and a disk interface. */
  insertDiskIntoInterface(player, deviceKey, itemStack, slotIndex) {
    const slots = this.networkManager.getDriveSlots(deviceKey);
    const free = slots.findIndex((s) => !s);
    if (free < 0) {
      player.sendMessage("§c[RS] Disk Interface is full.");
      return true;
    }
    const inv = player.getComponent("minecraft:inventory")?.container;
    const identity = this.diskManager.identityForNewDisk(itemStack, this._mountedIds());
    slots[free] = { typeId: itemStack.typeId, diskId: identity.diskId };
    this.networkManager.saveDriveSlots(deviceKey, slots);
    try {
      if (itemStack.amount > 1) {
        itemStack.amount -= 1;
        inv.setItem(slotIndex, itemStack);
      } else {
        inv.setItem(slotIndex, undefined);
      }
    } catch (e) {}
    player.sendMessage(`§a[RS] Inserted ${prettyId(itemStack.typeId)} into slot ${free + 1}.`);
    return true;
  }

  /**
   * Disk manipulator: move the ENTIRE contents of a source disk (a slotted
   * disk OR an orphaned record from a lost disk) into a slotted destination
   * disk. Item records only fit item disks, fluid only fluid.
   */
  /** Copy/move a disk's stored data onto another disk. */
  async _moveDiskContents(player, slots) {
    // Source candidates: mounted slots + every orphaned record on the world.
    const mounted = this._mountedIds();
    const orphans = this.diskManager.listOrphanedDisks(mounted);
    const sources = [];
    for (let i = 0; i < slots.length; i++) {
      const s = slots[i];
      if (!s) continue;
      const used = this.diskManager.getUsedAmount(s.diskId);
      if (used <= 0) continue;
      sources.push({ diskId: s.diskId, typeId: s.typeId, used, label: `Slot ${i + 1}` });
    }
    for (const o of orphans) {
      sources.push({ diskId: o.diskId, typeId: o.typeId, used: o.used, label: `§cORPHAN`, orphan: true });
    }

    if (!sources.length) {
      player.sendMessage("§e[RS] Nothing to move — no filled disks or orphaned records.");
      return;
    }

    const srcMenu = new ActionFormData()
      .title("Move Contents: From")
      .body("Choose the disk whose contents to move.\n§8ORPHAN entries are data from disks no longer in any bay — moving them recovers the items.");
    for (const s of sources) {
      const unit = this.diskManager.getDiskData(s.diskId)?.kind === "fluid" ? " mB" : "";
      srcMenu.button(`${s.label}: ${prettyId(s.typeId)} §7(${formatNumber(s.used)}${unit})`);
    }
    const srcRes = await srcMenu.show(player);
    if (srcRes.canceled || srcRes.selection === undefined) return;
    const src = sources[srcRes.selection];

    // Destination: slotted disks of the same kind (not the source slot).
    const srcKind = this.diskManager.getDiskData(src.diskId)?.kind || "item";
    const targets = [];
    for (let i = 0; i < slots.length; i++) {
      const s = slots[i];
      if (!s || s.diskId === src.diskId) continue;
      const spec = getDiskSpec(s.typeId);
      if (!spec || spec.kind !== srcKind) continue;
      targets.push({ diskId: s.diskId, typeId: s.typeId, used: this.diskManager.getUsedAmount(s.diskId), label: `Slot ${i + 1}` });
    }
    if (!targets.length) {
      player.sendMessage(`§e[RS] No ${srcKind} disk in the interface to receive the contents — insert one first.`);
      return;
    }

    const dstMenu = new ActionFormData()
      .title("Move Contents: To")
      .body(`Move §f${formatNumber(src.used)}§r from ${prettyId(src.typeId)} into:`);
    for (const t of targets) {
      dstMenu.button(`${t.label}: ${prettyId(t.typeId)} §7(${formatNumber(t.used)} stored)`);
    }
    const dstRes = await dstMenu.show(player);
    if (dstRes.canceled || dstRes.selection === undefined) return;
    const dst = targets[dstRes.selection];

    const r = this.diskManager.transferDiskContents(src.diskId, dst.diskId, dst.typeId);
    if (r.error) {
      player.sendMessage(`§c[RS] Can't move: ${r.error}.`);
      return;
    }
    if (r.complete) {
      player.sendMessage(`§a[RS] Moved ${formatNumber(r.moved)} — source record cleared${src.orphan ? " (orphan recovered)" : ""}.`);
    } else {
      player.sendMessage(`§e[RS] Moved ${formatNumber(r.moved)} — destination is full, ${formatNumber(src.used - r.moved)} left in source.`);
    }
  }

  // --- Security Manager ---

  /** Security card list + per-action permission editing. */
  async openSecurityManager(player, deviceKey, network) {
    for (;;) {
      const cfg = this.deviceRegistry.getConfig(deviceKey, RS_BLOCKS.SECURITY_MANAGER);
      const cards = Array.isArray(cfg.cards) ? cfg.cards : [];
      const menu = new ActionFormData()
        .title("Security Manager")
        .body(
          `§7Network is §cLOCKED§7 for anyone without a Security Card.\n` +
          `§7Hold a bound Security Card and right-click to insert it.\n\n` +
          `§f${cards.length} card(s) installed.${cfg.fallback ? " §aFallback card active." : ""}`
        );
      menu.button("§9Fallback Permissions");
      for (const c of cards) {
        menu.button(`§b${c.playerName}`, undefined);
      }
      menu.button("§8Done");

      const res = await menu.show(player);
      if (res.canceled || res.selection === undefined || res.selection === cards.length + 1) return;
      if (res.selection === 0) {
        await this._editFallbackCard(player, deviceKey, cfg);
        continue;
      }
      const card = cards[res.selection - 1];
      await this._editSecurityCard(player, deviceKey, card);
    }
  }

  /** Toggle actions on one player's card. */
  async _editSecurityCard(player, deviceKey, card) {
    const modal = new ModalFormData()
      .title(`Card: ${card.playerName}`)
      .toggle("Insert items", { defaultValue: Boolean(card.insert) })
      .toggle("Extract items", { defaultValue: Boolean(card.extract) })
      .toggle("Autocrafting", { defaultValue: Boolean(card.autocrafting) })
      .toggle("Open GUIs", { defaultValue: Boolean(card.open) })
      .toggle("Build/Remove devices", { defaultValue: Boolean(card.build) })
      .toggle("Manage security", { defaultValue: Boolean(card.security) })
      .toggle("Remove this card", { defaultValue: false });
    const res = await modal.show(player);
    if (res.canceled || !res.formValues) return;
    const cfg = this.deviceRegistry.getConfig(deviceKey, RS_BLOCKS.SECURITY_MANAGER);
    const cards = (cfg.cards || []).map((c) => ({ ...c }));
    const idx = cards.findIndex((c) => c.playerName === card.playerName);
    if (idx < 0) return;
    if (res.formValues[6]) {
      cards.splice(idx, 1);
      player.sendMessage(`§e[RS] Removed ${card.playerName}'s Security Card.`);
    } else {
      cards[idx] = {
        playerName: card.playerName,
        insert: Boolean(res.formValues[0]),
        extract: Boolean(res.formValues[1]),
        autocrafting: Boolean(res.formValues[2]),
        open: Boolean(res.formValues[3]),
        build: Boolean(res.formValues[4]),
        security: Boolean(res.formValues[5]),
      };
      player.sendMessage(`§a[RS] Updated ${card.playerName}'s permissions.`);
    }
    cfg.cards = cards;
    this.deviceRegistry.saveConfig(deviceKey, cfg);
  }

  /** Toggle actions on the fallback card. */
  async _editFallbackCard(player, deviceKey, cfg) {
    const fb = cfg.fallback || { insert: false, extract: false, autocrafting: false, open: false, build: false, security: false };
    const modal = new ModalFormData()
      .title("Fallback Permissions (players without a card)")
      .toggle("Insert items", { defaultValue: Boolean(fb.insert) })
      .toggle("Extract items", { defaultValue: Boolean(fb.extract) })
      .toggle("Autocrafting", { defaultValue: Boolean(fb.autocrafting) })
      .toggle("Open GUIs", { defaultValue: Boolean(fb.open) })
      .toggle("Build/Remove devices", { defaultValue: Boolean(fb.build) })
      .toggle("Manage security", { defaultValue: Boolean(fb.security) })
      .toggle("Remove fallback card", { defaultValue: false });
    const res = await modal.show(player);
    if (res.canceled || !res.formValues) return;
    const updated = { ...cfg, typeId: RS_BLOCKS.SECURITY_MANAGER };
    if (res.formValues[6]) {
      updated.fallback = null;
    } else {
      updated.fallback = {
        insert: Boolean(res.formValues[0]),
        extract: Boolean(res.formValues[1]),
        autocrafting: Boolean(res.formValues[2]),
        open: Boolean(res.formValues[3]),
        build: Boolean(res.formValues[4]),
        security: Boolean(res.formValues[5]),
      };
    }
    this.deviceRegistry.saveConfig(deviceKey, updated);
    player.sendMessage("§a[RS] Fallback permissions updated.");
  }

  // --- Autocrafter Manager ---

  /** Crafter fleet overview -> per-crafter detail -> pattern ops,
             including 'Request Craft' (plan -> confirm -> enqueue). */
  async openAutocrafterManager(player, network, dimension, viewType = "visible", searchMode = "all", query = "") {
    const crafters = (network.crafters || [])
      .map((node) => ({ node, cfg: this.deviceRegistry.getConfig(node.key) }))
      .filter((c) => {
        if (viewType === "all") return true;
        if (viewType === "notfull") return (c.cfg.patterns || []).length < 9;
        return c.cfg.visibleInManager !== false;
      });

    // RS2 manager searches: query applies to pattern outputs, pattern
    // inputs, autocrafter names, or everything at once.
    const q = query.trim().toLowerCase();
    const patternInputs = (p) =>
      (p.inputs || []).map((t) => (Array.isArray(t) ? t[0] : t)).filter(Boolean);
    const matches = (name, p) => {
      if (!q) return true;
      const outHit = p.out.toLowerCase().includes(q) || prettyId(p.out).toLowerCase().includes(q);
      const inHit = patternInputs(p).some(
        (t) => t.toLowerCase().includes(q) || prettyId(t).toLowerCase().includes(q)
      );
      const nameHit = name.toLowerCase().includes(q);
      if (searchMode === "outputs") return outHit;
      if (searchMode === "inputs") return inHit;
      if (searchMode === "names") return nameHit;
      return outHit || inHit || nameHit;
    };

    const menu = new ActionFormData()
      .title("Autocrafter Manager")
      .body(
        `§7${crafters.length} autocrafter(s) on this network.\n` +
        `§7View: ${viewType} | Tap a pattern for details.` +
        (q ? `\n§7Search (${searchMode}): §f${query}` : "")
      );
    menu.button("§9View: " + (viewType === "visible" ? "Visible only" : viewType === "all" ? "All" : "Not full"));
    menu.button("§9Search: " + { all: "Everything", outputs: "Pattern outputs", inputs: "Pattern inputs", names: "Autocrafter names" }[searchMode]);
    menu.button("§eFind…" + (q ? ` §7(${query})` : ""));

    const entries = [];
    for (const { node, cfg } of crafters) {
      const name = cfg.name || `Autocrafter @ ${node.location.x},${node.location.y},${node.location.z}`;
      for (const p of cfg.patterns || []) {
        if (!matches(name, p)) continue;
        entries.push({ crafterKey: node.key, name, pattern: p });
        menu.button(
          `§b${p.target}x ${prettyId(p.out)}\n§7${name}${p.processing ? " §d[processing]" : ""} §8${p.produced || 0}/${p.target}`,
          this.iconResolver.resolve(p.out)
        );
      }
    }

    const res = await menu.show(player);
    if (res.canceled || res.selection === undefined) return;
    if (res.selection === 0) {
      const next = viewType === "visible" ? "all" : viewType === "all" ? "notfull" : "visible";
      return this.openAutocrafterManager(player, network, dimension, next, searchMode, query);
    }
    if (res.selection === 1) {
      const order = ["all", "outputs", "inputs", "names"];
      const next = order[(order.indexOf(searchMode) + 1) % order.length];
      return this.openAutocrafterManager(player, network, dimension, viewType, next, query);
    }
    if (res.selection === 2) {
      const ask = new ModalFormData()
        .title("Autocrafter Manager — Search")
        .textField(`Search ${searchMode} (blank clears):`, "e.g. iron, furnace", { defaultValue: query });
      const ans = await ask.show(player);
      if (ans.canceled || !ans.formValues) return this.openAutocrafterManager(player, network, dimension, viewType, searchMode, query);
      return this.openAutocrafterManager(player, network, dimension, viewType, searchMode, String(ans.formValues[0] || ""));
    }
    const entry = entries[res.selection - 3];
    if (!entry) return;
    const p = entry.pattern;
    // Recipe inputs, grouped — what one batch consumes.
    const counts = new Map();
    for (const t of p.inputs || []) {
      const tid = Array.isArray(t) ? t[0] : t;
      if (tid) counts.set(tid, (counts.get(tid) || 0) + 1);
    }
    const inputLine = [...counts.entries()]
      .map(([t, n]) => `${n}x ${prettyId(t)}`)
      .join(", ");
    // A running job producing this output reports its live step here.
    let jobLine = "";
    const job = (this.automation && Array.isArray(this.automation._jobs))
      ? this.automation._jobs.find(
          (j) =>
            j.status === "running" &&
            ((j.out === p.out) ||
              (j.steps || []).some((s) => s.out === p.out))
        )
      : null;
    if (job) {
      const s = job.steps[job.idx];
      jobLine =
        `§eJob in progress §7(step ${Math.min(job.idx + 1, job.steps.length)}/${job.steps.length}` +
        (s ? ` — ${prettyId(s.out)} ${(s.done || 0)}/${s.crafts}` : "") +
        (job.crafterKey && job.crafterKey !== "none" ? ` via ${job.crafterKey.split("|")[1]}` : "") +
        `)\n`;
    }
    const detail = new ActionFormData()
      .title(`${prettyId(p.out)}`)
      .body(
        `§7Target: §f${p.target}\n§7Produced: §f${p.produced || 0}\n` +
        `§7Type: §f${p.processing ? "Processing" : "Crafting"}\n` +
        (inputLine ? `§7Makes §f${p.count || 1}x §7using: §f${inputLine}\n` : "") +
        jobLine +
        (p.error ? `§cError: ${p.error}` : "")
      )
      .button("§aRequest Craft")
      .button("§cRemove Pattern")
      .button("§8Back");
    const dRes = await detail.show(player);
    if (!dRes.canceled && dRes.selection === 0) {
      return this._requestCraftFromManager(player, network, dimension, p, entry, viewType, searchMode, query);
    }
    if (!dRes.canceled && dRes.selection === 1) {
      const ccfg = this.deviceRegistry.getConfig(entry.crafterKey);
      ccfg.patterns = (ccfg.patterns || []).filter((x) => !(x.out === p.out && x.processing === p.processing));
      this.deviceRegistry.saveConfig(entry.crafterKey, ccfg);
      player.sendMessage(`§e[RS] Removed pattern ${prettyId(p.out)} from ${entry.name}.`);
    }
    return this.openAutocrafterManager(player, network, dimension, viewType, searchMode, query);
  }

  /**
   * Manager-side craft request: plan the chain, show a confirm dialog with
   * the storage/craft/missing totals + step list, then enqueue the job.
   * Mirrors the chest UI's confirm view for players who start crafts from
   * the Autocrafter Manager instead of a grid's request screen.
   */
  /** Request Craft flow for one pattern: planCraft ->
             MessageFormData confirm -> enqueueJob. */
  async _requestCraftFromManager(player, network, dimension, p, entry, viewType, searchMode, query = "") {
    const reopen = () => this.openAutocrafterManager(player, network, dimension, viewType, searchMode, query);
    const wanted = Math.max(1, p.count || 1);
    let plan = null;
    try {
      plan = this.automation && this.automation.planCraft
        ? this.automation.planCraft(p.out, wanted, network, dimension)
        : null;
    } catch (e) {
      plan = null;
    }
    if (!plan) {
      player.sendMessage("§c[RS] Crafting engine unavailable.");
      return reopen();
    }
    if (!plan.steps.length) {
      // No steps = item is already in stock (or unknown) — take it directly.
      const pull = this.networkManager.extractByTypeId(network, dimension, p.out, wanted);
      if (pull.extracted > 0) {
        const stacks = [];
        for (const e of pull.items || []) {
          stacks.push(...buildItemStacks(e.item, e.count, this.ItemStack, this.EnchantmentTypes));
        }
        const given = giveStacksToPlayer(player, stacks);
        if (given > 0) {
          player.sendMessage(`§a[RS] Took ${given}x ${prettyId(p.out)} from storage.`);
        }
      } else {
        player.sendMessage(`§e[RS] ${prettyId(p.out)} is not in stock and no crafter knows how to make it.`);
      }
      return reopen();
    }
    // Build the confirm dialog: stock coverage, craft totals, missing count.
    const avail = new Map();
    for (const it of this.networkManager.listItems(network, dimension) || []) {
      if (it && it.item && it.item.typeId) {
        avail.set(it.item.typeId, (avail.get(it.item.typeId) || 0) + it.count);
      }
    }
    const fromStock = [...plan.materials.entries()].reduce(
      (a, [t, n]) => a + Math.min(n, avail.get(t) || 0), 0
    );
    const toCraft = plan.steps.reduce((a, s) => a + s.outCount * s.crafts, 0);
    const miss = [...plan.missing.values()].reduce((a, b) => a + b, 0);
    const stepLines = plan.steps.slice(0, 14)
      .map((s, i) => `§7${i + 1}. ${s.kind === "process" ? s.machine : "craft"} → ${s.outCount * s.crafts}x ${prettyId(s.out)}`)
      .join("\n");
    const confirm = new MessageFormData()
      .title(`Craft ${wanted}x ${prettyId(p.out)}?`)
      .body(
        `§a${fromStock} from storage §7· §e${toCraft} to craft §7· ` +
        (miss > 0 ? `§c${miss} missing — job may stall` : "§anothing missing") +
        `\n\n${stepLines}` +
        (plan.steps.length > 14 ? `\n§7… +${plan.steps.length - 14} more step(s)` : "")
      )
      .button1("§aStart Craft")
      .button2("§8Cancel");
    const cRes = await confirm.show(player);
    if (!cRes.canceled && cRes.selection === 0) {
      // Confirmed — queue the job; the automation engine works the steps.
      this.automation.enqueueJob({
        playerName: player.name,
        dimId: dimension.id,
        anchor: entry.node.location,
        out: p.out,
        outCount: wanted,
        steps: plan.steps,
      });
      player.sendMessage(
        `§a[RS] Craft started — ${fromStock} item(s) from storage, ` +
        `${toCraft} to craft across ${plan.steps.length} step(s)` +
        (miss > 0 ? ` — §c${miss} missing, job may stall.` : `.`)
      );
    }
    return reopen();
  }

  // --- Autocrafting Monitor ---

  /**
   * Lists every active keep-stocked pattern across the network's crafters
   * (produced < target = running task) and lets the player cancel it.
   */
  /** Live job list: outputs, step progress, inputs consumed,
             cancel-job actions, keep-stock tasks. */
  async openAutocraftingMonitor(player, network, dimension) {
    for (;;) {
      // Live chained-craft jobs (automationEngine job queue) + recently
      // ended ones — the engine retains them ~60s so the outcome is visible.
      const jobs = (this.automation && Array.isArray(this.automation._jobs))
        ? this.automation._jobs.filter((j) =>
            (j.status === "running" || (j.endedAt && Date.now() - j.endedAt < 60000)) &&
            (j.dimId === dimension?.id || !j.dimId))
        : [];

      // Legacy crafter task model (pattern produced/target counters).
      const tasks = [];
      for (const node of network.crafters || []) {
        const cfg = this.deviceRegistry.getConfig(node.key);
        for (const p of cfg.patterns || []) {
          if ((p.produced || 0) < (p.target || 0)) {
            tasks.push({ crafterKey: node.key, cfg, pattern: p, name: cfg.name || `Autocrafter @ ${node.location.x},${node.location.y},${node.location.z}` });
          }
        }
      }

      const menu = new ActionFormData()
        .title("Autocrafting Monitor")
        .body(
          jobs.length || tasks.length
            ? `§7${jobs.length} running job(s), ${tasks.length} crafter task(s).`
            : "§7No autocrafting tasks running."
        );
      for (const j of jobs) {
        const pri = (j.priority || 0) > 0 ? "§6★ " : "";
        menu.button(
          `§eJOB ${j.id} ${pri}§f${j.outCount}x ${prettyId(j.out)}\n${this.automation.describeJob(j)}`,
          this.iconResolver.resolve(j.out)
        );
      }
      for (const t of tasks) {
        const pct = t.pattern.target > 0 ? Math.round(100 * (t.pattern.produced || 0) / t.pattern.target) : 0;
        menu.button(
          `§b${t.pattern.produced || 0}/${t.pattern.target}x ${prettyId(t.pattern.out)} §7(${pct}%)\n§8${t.name}`,
          this.iconResolver.resolve(t.pattern.out)
        );
      }
      if (jobs.length || tasks.length) menu.button("§cCancel All");
      menu.button("§8Close");

      const res = await menu.show(player);
      const cancelAllIdx = jobs.length + tasks.length;
      const closeIdx = (jobs.length || tasks.length) ? cancelAllIdx + 1 : 0;
      if (res.canceled || res.selection === undefined || res.selection === closeIdx) return;
      if (res.selection === cancelAllIdx && (jobs.length || tasks.length)) {
        for (const j of jobs) this.automation.cancelJob(j.id, dimension);
        for (const t of tasks) {
          const ccfg = this.deviceRegistry.getConfig(t.crafterKey);
          const p = (ccfg.patterns || []).find((x) => x.out === t.pattern.out);
          if (p) p.produced = p.target;
          this.deviceRegistry.saveConfig(t.crafterKey, ccfg);
        }
        player.sendMessage("§e[RS] All autocrafting tasks cancelled.");
        continue;
      }
      if (res.selection < jobs.length) {
        // Job detail: cancel or toggle priority (boosted jobs run first).
        const j = jobs[res.selection];
        const boosted = (j.priority || 0) > 0;
        const conf = new ActionFormData()
          .title(`${prettyId(j.out)} — job detail`)
          .body(this.automation.describeJob(j) + "\n\n§7Cancel it below, or go back to keep it running.")
          .button(boosted ? "§7Lower priority" : "§6★ Boost priority")
          .button("§cCancel this job")
          .button("§8Back");
        const cr = await conf.show(player);
        if (!cr.canceled && cr.selection === 0) {
          j.priority = boosted ? 0 : 1;
          player.sendMessage(boosted ? `§7[RS] Job ${j.id} back to normal priority.` : `§6[RS] Job ${j.id} boosted — it runs ahead of normal jobs.`);
        }
        if (!cr.canceled && cr.selection === 1) this.automation.cancelJob(j.id, dimension);
        continue;
      }
      const task = tasks[res.selection - jobs.length];
      if (!task) continue;
      task.pattern.produced = task.pattern.target;
      this.deviceRegistry.saveConfig(task.crafterKey, task.cfg);
      player.sendMessage(`§e[RS] Cancelled ${prettyId(task.pattern.out)} task.`);
    }
  }

  // --- Network Transmitter ---

  /** Transmitter/receiver pairing form (cross-network bridging). */
  async openNetworkTransmitterConfig(player, deviceKey) {
    const cfg = this.deviceRegistry.getConfig(deviceKey, RS_BLOCKS.NETWORK_TRANSMITTER);
    const bound = cfg.receiverKey || "";
    const menu = new ActionFormData()
      .title("Network Transmitter")
      .body(
        bound
          ? `§aLinked to receiver:\n§8${bound}`
          : "§7No Network Card inserted.\n§7Bind a Network Card to a Network Receiver (right-click it), then hold the card and right-click this Transmitter."
      );
    if (bound) menu.button("§cEject Network Card");
    menu.button("§8Close");
    const res = await menu.show(player);
    if (res.canceled || res.selection === undefined) return;
    if (bound && res.selection === 0) {
      const updated = { ...cfg, typeId: RS_BLOCKS.NETWORK_TRANSMITTER, receiverKey: "" };
      this.deviceRegistry.saveConfig(deviceKey, updated);
      try {
        const card = new this.ItemStack("rs:network_card", 1);
        card.setDynamicProperty("rs:receiver", bound);
        card.setLore([`§7Bound receiver: §8${bound}`]);
        giveStacksToPlayer(player, [card]);
      } catch (e) {}
      player.sendMessage("§e[RS] Network Card ejected — link severed.");
    }
  }
}
