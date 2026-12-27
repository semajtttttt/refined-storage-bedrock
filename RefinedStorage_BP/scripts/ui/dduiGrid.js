/**
 * Refined Storage Bedrock — Data-Driven UI (DDUI) terminals.
 *
 * Uses the modern @minecraft/server-ui 2.x CustomForm API: reactive
 * Observable values update the open form in real time (no close/reopen),
 * buttons fire inline callbacks, the search field filters as you type,
 * and item icons are rendered from resource pack textures.
 */

import {
  CustomForm,
  ObservableBoolean,
  ObservableString,
} from "@minecraft/server-ui";
import { system } from "@minecraft/server";
import { posKey } from "../config.js";
import { serializeItem, deserializeItem, getItemSignature } from "../storage/itemSerializer.js";
import { isAnyDiskType, getDiskSpec } from "../storage/diskManager.js";
import { matchCraftingGrid } from "../crafting/craftingMatcher.js";
import { discoverNetwork } from "../network/networkGraph.js";

const VANILLA_PACK_ID = "0575c61f-a5da-4b7f-9961-ffda2908861e";
const RS_PACK_ID = "a1b2c3d4-7e8f-4a1b-9c2d-010203040510";
const CUSTOM_RECIPES_KEY = "rs:custom_recipes";
const MATRIX_KEY_PREFIX = "rs:craftmat:";

const STORAGE_ROWS = 15; // 15 rows x 3 = 45 visible storage slots
const INV_ROWS = 12; // 12 rows x 3 = 36 player inventory slots
const REFRESH_TICKS = 10; // live refresh twice per second
const MAX_UI_COUNT = 9999;

function compactCount(n) {
  if (n >= 1000000) return `${Math.floor(n / 100000) / 10}M`;
  if (n >= 10000) return `${Math.floor(n / 100) / 10}k`;
  return String(n);
}

function shortName(typeId) {
  const base = String(typeId).split(":")[1] || String(typeId);
  const pretty = base.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  return pretty.length > 14 ? `${pretty.slice(0, 13)}…` : pretty;
}

function fullName(typeId) {
  const base = String(typeId).split(":")[1] || String(typeId);
  return base.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

/** One reactive slot: every visual aspect can update live while the form is open. */
class ReactiveSlot {
  constructor() {
    this.label = new ObservableString(" ");
    this.iconSrc = new ObservableString("textures/ui/rs_slot.png");
    this.iconPack = new ObservableString(RS_PACK_ID);
    this.tooltip = new ObservableString(" ");
    this.disabled = new ObservableBoolean(true);
  }

  buttonData(onClick) {
    return {
      label: this.label,
      onClick,
      options: {
        visible: true,
        tooltip: this.tooltip,
        disabled: this.disabled,
        imageDetails: { imagePackId: this.iconPack, imageSrc: this.iconSrc },
      },
    };
  }

  showEmpty() {
    this.disabled.setData(true);
    if (this.label.getData() !== " ") this.label.setData(" ");
    if (this.iconSrc.getData() !== "textures/items/rs_ui_filler.png") {
      this.iconSrc.setData("textures/items/rs_ui_filler.png");
      this.iconPack.setData(RS_PACK_ID);
    }
    if (this.tooltip.getData() !== " ") this.tooltip.setData(" ");
  }

  showItem(icon, labelText, tooltipText, disabled) {
    if (this.iconSrc.getData() !== icon.src) this.iconSrc.setData(icon.src);
    if (this.iconPack.getData() !== icon.pack) this.iconPack.setData(icon.pack);
    if (this.label.getData() !== labelText) this.label.setData(labelText);
    if (this.tooltip.getData() !== tooltipText) this.tooltip.setData(tooltipText);
    if (this.disabled.getData() !== disabled) this.disabled.setData(disabled);
  }
}

export class RsTerminalSession {
  /**
   * @param {object} opts
   *  player, dim, pos ({x,y,z}|null), blockType ("rs:grid"|"rs:crafting_grid"|"rs:fluid_grid"),
   *  deps { store, networkManager, diskManager, fluidRegistry, iconResolver, ItemStack, EnchantmentTypes },
   *  networkOverride (optional pre-discovered network for wireless access)
   */
  constructor(opts) {
    this.player = opts.player;
    this.dim = opts.dim;
    this.pos = opts.pos;
    this.blockType = opts.blockType;
    this.deps = deps0(opts.deps);
    this.networkOverride = opts.networkOverride || null;
    this.key = this.pos ? posKey(this.dim.id, this.pos) : "wireless";
    this.isCrafting = opts.blockType === "rs:crafting_grid";
    this.mode = opts.blockType === "rs:fluid_grid" ? "fluids" : "items";
    this.sortBy = "count";
    this.sortDir = "desc";
    this.craftArm = false;
    this.netCache = { net: null, tick: -999 };
    this.closed = false;
    this.refreshing = false;

    this.search = new ObservableString("", { clientWritable: true });

    this.storageSlots = [];
    this.storageEntries = [];
    for (let i = 0; i < STORAGE_ROWS * 3; i++) this.storageSlots.push(new ReactiveSlot());

    this.invSlots = [];
    for (let i = 0; i < INV_ROWS * 3; i++) this.invSlots.push(new ReactiveSlot());

    this.matrixSlots = [];
    for (let i = 0; i < 9; i++) this.matrixSlots.push(new ReactiveSlot());
    this.outputSlot = new ReactiveSlot();

    this.overflowLabel = new ObservableString(" ");
    this.storageHeader = new ObservableString("Network Storage");
    this.craftModeLabel = new ObservableString("Crafting Mode: OFF");
    this.sortLabel = new ObservableString("Sort: Count");
    this.dirLabel = new ObservableString("Dir: Desc");
    this.viewLabel = new ObservableString(this.mode === "fluids" ? "View: Fluids" : "View: Items");
    this.craftHeaderVisible = new ObservableBoolean(this.isCrafting);
  }

  iconFor(typeId) {
    const texPath = this.deps.iconResolver.resolve(typeId);
    if (!texPath) {
      return { pack: RS_PACK_ID, src: "textures/items/rs_ui_filler.png" };
    }
    const src = texPath.endsWith(".png") ? texPath : `${texPath}.png`;
    const pack = /textures\/(blocks|items|ui)\/rs_/.test(texPath) ? RS_PACK_ID : VANILLA_PACK_ID;
    return { pack, src };
  }

  getNetwork() {
    const now = system.currentTick;
    if (now - this.netCache.tick < REFRESH_TICKS && this.netCache.net) return this.netCache.net;
    let net = this.networkOverride;
    if (!net && this.pos) {
      try {
        net = discoverNetwork(this.dim, this.pos);
      } catch {
        net = null;
      }
    }
    this.netCache = { net, tick: now };
    return net;
  }

  invContainer() {
    try {
      return this.player.getComponent("minecraft:inventory")?.container || null;
    } catch {
      return null;
    }
  }

  // ---- persistence of the crafting matrix ----
  loadMatrix() {
    const arr = this.deps.store.get(MATRIX_KEY_PREFIX + this.key, null);
    if (Array.isArray(arr) && arr.length === 9) return arr.map((e) => (e && e.serialized ? e : null));
    return new Array(9).fill(null);
  }

  saveMatrix(matrix) {
    this.deps.store.set(MATRIX_KEY_PREFIX + this.key, matrix);
  }

  // ---- open the form ----
  open() {
    const titleByType = {
      "rs:grid": "Grid",
      "rs:crafting_grid": "Crafting Grid",
      "rs:fluid_grid": "Fluid Grid",
    };
    const form = new CustomForm(this.player, titleByType[this.blockType] || "RS Grid");
    this.form = form;

    form.textField("Search", this.search, { description: "Filter items as you type" });

    form.multiButtonRow([
      {
        label: this.sortLabel,
        onClick: () => {
          this.sortBy = this.sortBy === "count" ? "name" : "count";
          this.sortLabel.setData(this.sortBy === "count" ? "Sort: Count" : "Sort: Name");
          this.recompute();
        },
        options: { tooltip: "Change sort mode" },
      },
      {
        label: this.dirLabel,
        onClick: () => {
          this.sortDir = this.sortDir === "desc" ? "asc" : "desc";
          this.dirLabel.setData(this.sortDir === "desc" ? "Dir: Desc" : "Dir: Asc");
          this.recompute();
        },
        options: { tooltip: "Change sort direction" },
      },
      {
        label: this.viewLabel,
        onClick: () => {
          this.mode = this.mode === "items" ? "fluids" : "items";
          this.viewLabel.setData(this.mode === "fluids" ? "View: Fluids" : "View: Items");
          this.recompute();
        },
        options: { tooltip: "Switch between item and fluid view" },
      },
    ]);

    const toolButtons = [
      {
        label: "Deposit All",
        onClick: () => this.depositAll(),
        options: {
          tooltip: "Insert your whole inventory into the network",
          imageDetails: { imagePackId: RS_PACK_ID, imageSrc: "textures/items/rs_ui_deposit_all.png" },
        },
      },
    ];
    if (this.isCrafting) {
      toolButtons.push({
        label: this.craftModeLabel,
        onClick: () => {
          this.craftArm = !this.craftArm;
          this.craftModeLabel.setData(this.craftArm ? "Crafting Mode: ON" : "Crafting Mode: OFF");
          this.recompute();
        },
        options: { tooltip: "When ON, clicking an inventory item places it into the crafting matrix" },
      });
      toolButtons.push({
        label: "Clear Matrix",
        onClick: () => this.clearMatrix(),
        options: {
          tooltip: "Return all crafting matrix items to your inventory",
          imageDetails: { imagePackId: RS_PACK_ID, imageSrc: "textures/items/rs_ui_clear_craft.png" },
        },
      });
    }
    form.multiButtonRow(toolButtons.slice(0, 3));

    form.divider();
    form.header(this.storageHeader);

    for (let row = 0; row < STORAGE_ROWS; row++) {
      const slots = [0, 1, 2].map((c) => {
        const idx = row * 3 + c;
        return this.storageSlots[idx].buttonData(() => this.onStorageSlotClick(idx));
      });
      form.multiButtonRow(slots);
    }
    form.label(this.overflowLabel);
    form.divider();

    if (this.isCrafting) {
      form.header("Crafting");
      for (let row = 0; row < 3; row++) {
        const slots = [0, 1, 2].map((c) => {
          const idx = row * 3 + c;
          return this.matrixSlots[idx].buttonData(() => this.onMatrixSlotClick(idx));
        });
        form.multiButtonRow(slots);
      }
      form.multiButtonRow([
        {
          label: "Clear",
          onClick: () => this.clearMatrix(),
          options: {
            tooltip: "Return matrix items to your inventory",
            imageDetails: { imagePackId: RS_PACK_ID, imageSrc: "textures/items/rs_ui_clear_craft.png" },
          },
        },
        {
          label: "→",
          onClick: () => {},
          options: {
            disabled: true,
            imageDetails: { imagePackId: RS_PACK_ID, imageSrc: "textures/items/rs_ui_craft_arrow.png" },
          },
        },
        this.outputSlot.buttonData(() => this.onOutputClick()),
      ]);
      form.divider();
    }

    form.header("Inventory");
    for (let row = 0; row < INV_ROWS; row++) {
      const slots = [0, 1, 2].map((c) => {
        const idx = row * 3 + c;
        return this.invSlots[idx].buttonData(() => this.onInventorySlotClick(idx));
      });
      form.multiButtonRow(slots);
    }

    form.closeButton();

    this.search.subscribe(() => this.recompute());

    this.refreshRun = system.runInterval(() => {
      if (this.closed) return;
      this.recompute();
    }, REFRESH_TICKS);

    this.recompute();

    form
      .show()
      .then(() => this.cleanup())
      .catch(() => this.cleanup());
    return form;
  }

  cleanup() {
    this.closed = true;
    if (this.refreshRun !== undefined) {
      try {
        system.clearRun(this.refreshRun);
      } catch {
        // ignore
      }
    }
  }

  // ---- rendering ----
  recompute() {
    if (this.closed || this.refreshing) return;
    this.refreshing = true;
    try {
      const net = this.getNetwork();
      const active = Boolean(net && net.active);
      this.storageHeader.setData(
        active
          ? this.mode === "fluids"
            ? "Network Fluids"
            : "Network Storage"
          : "Network Offline — insert a powered Controller & disks"
      );

      if (this.mode === "fluids") {
        this.renderFluidSlots(net, active);
      } else {
        this.renderItemSlots(net, active);
      }
      this.renderInventorySlots();
      if (this.isCrafting) this.renderCrafting(net, active);
    } catch (err) {
      try {
        console.warn(`[RS] DDUI recompute error: ${err?.message || err}`);
      } catch {
        // ignore
      }
    } finally {
      this.refreshing = false;
    }
  }

  applySearch(list, nameOf) {
    const q = (this.search.getData() || "").trim().toLowerCase();
    if (!q) return list;
    if (q.startsWith("@")) {
      const ns = q.slice(1);
      return list.filter((e) => nameOf(e).toLowerCase().includes(q) || String(e.typeId || e.fluidId || "").toLowerCase().startsWith(ns));
    }
    return list.filter((e) => nameOf(e).toLowerCase().includes(q) || String(e.typeId || e.fluidId || "").toLowerCase().includes(q));
  }

  sortEntries(entries) {
    const dir = this.sortDir === "desc" ? -1 : 1;
    const arr = [...entries];
    if (this.sortBy === "count") {
      arr.sort((a, b) => ((a.count ?? a.amountMb ?? 0) - (b.count ?? b.amountMb ?? 0)) * dir);
    } else {
      arr.sort((a, b) => fullName(a.item?.typeId || a.fluidId || "").localeCompare(fullName(b.item?.typeId || b.fluidId || "")) * dir);
    }
    return arr;
  }

  renderItemSlots(net, active) {
    let entries = [];
    if (active) {
      try {
        entries = this.deps.networkManager.listItems(net, this.dim) || [];
      } catch {
        entries = [];
      }
    }
    entries = entries.map((e) => ({ ...e, typeId: e.item?.typeId }));
    entries = this.applySearch(entries, (e) => fullName(e.typeId));
    entries = this.sortEntries(entries);

    const cap = this.storageSlots.length;
    const shown = entries.slice(0, cap);
    this.storageEntries = shown;
    for (let i = 0; i < cap; i++) {
      const slot = this.storageSlots[i];
      const entry = shown[i];
      if (!entry) {
        slot.showEmpty();
        continue;
      }
      const typeId = entry.item.typeId;
      const count = Math.min(entry.count, MAX_UI_COUNT * 1000);
      const icon = this.iconFor(typeId);
      slot.showItem(
        icon,
        `${shortName(typeId)} ×${compactCount(entry.count)}`,
        `${fullName(typeId)}\nStored: ${entry.count.toLocaleString()}\nClick to withdraw a stack`,
        false
      );
    }
    const leftover = entries.length - shown.length;
    this.overflowLabel.setData(leftover > 0 ? `…and ${leftover} more type(s) — use Search to filter` : " ");
  }

  renderFluidSlots(net, active) {
    let entries = [];
    if (active) {
      try {
        entries = this.deps.networkManager.listFluids(net) || [];
      } catch {
        entries = [];
      }
    }
    entries = entries.map((e) => ({ ...e, typeId: e.fluidId }));
    entries = this.applySearch(entries, (e) => fullName(e.fluidId));
    entries = this.sortEntries(entries);

    const cap = this.storageSlots.length;
    const shown = entries.slice(0, cap);
    this.storageEntries = shown;
    for (let i = 0; i < cap; i++) {
      const slot = this.storageSlots[i];
      const entry = shown[i];
      if (!entry) {
        slot.showEmpty();
        continue;
      }
      const def = this.deps.fluidRegistry.getFluidById(entry.fluidId) || {};
      const bucketId = def.bucketItemId || "minecraft:bucket";
      const icon = this.iconFor(bucketId);
      slot.showItem(
        icon,
        `${shortName(entry.fluidId)} ×${compactCount(entry.amountMb)}mB`,
        `${def.name || fullName(entry.fluidId)}\nStored: ${entry.amountMb.toLocaleString()} mB\nClick to fill a bucket (1,000 mB)`,
        false
      );
    }
    const leftover = entries.length - shown.length;
    this.overflowLabel.setData(leftover > 0 ? `…and ${leftover} more fluid(s) — use Search to filter` : " ");
  }

  renderInventorySlots() {
    const inv = this.invContainer();
    for (let i = 0; i < this.invSlots.length; i++) {
      const slot = this.invSlots[i];
      let item = null;
      try {
        item = inv && i < inv.size ? inv.getItem(i) : null;
      } catch {
        item = null;
      }
      if (!item) {
        slot.showEmpty();
        continue;
      }
      const icon = this.iconFor(item.typeId);
      const fluid = this.deps.fluidRegistry.resolveBucketItem(item.typeId);
      const modeHint = this.mode === "fluids" && fluid ? "insert fluid" : this.isCrafting && this.craftArm ? "place in matrix" : "deposit";
      slot.showItem(
        icon,
        `${shortName(item.typeId)} ×${item.amount}`,
        `${item.nameTag || fullName(item.typeId)}\nClick to ${modeHint}`,
        false
      );
    }
  }

  renderCrafting(net, active) {
    const matrix = this.loadMatrix();
    for (let i = 0; i < 9; i++) {
      const slot = this.matrixSlots[i];
      const cell = matrix[i];
      if (!cell) {
        slot.showItem(
          { pack: RS_PACK_ID, src: "textures/items/rs_ui_filler.png" },
          " ",
          "Empty — enable Crafting Mode above, then click an inventory item",
          false
        );
      } else {
        const icon = this.iconFor(cell.serialized.typeId);
        slot.showItem(
          icon,
          `${shortName(cell.serialized.typeId)} ×${cell.count}`,
          `${fullName(cell.serialized.typeId)}\nClick to return to your inventory`,
          false
        );
      }
    }

    const grid9 = matrix.map((cell) => (cell ? cell.serialized.typeId : null));
    const customRecipes = this.deps.store.get(CUSTOM_RECIPES_KEY, []) || [];
    const matched = matchCraftingGrid(grid9, customRecipes);
    if (matched) {
      const icon = this.iconFor(matched.outputTypeId);
      this.outputSlot.showItem(
        icon,
        `${shortName(matched.outputTypeId)} ×${matched.outputCount}`,
        `${fullName(matched.outputTypeId)}\nClick to craft`,
        false
      );
    } else {
      this.outputSlot.showItem(
        { pack: RS_PACK_ID, src: "textures/items/rs_ui_filler.png" },
        " ",
        "No matching recipe",
        true
      );
    }
  }

  // ---- interactions ----
  onStorageSlotClick(i) {
    const net = this.getNetwork();
    if (!net || !net.active) return;
    const entry = this.storageEntries[i];
    if (!entry) return;

    if (this.mode === "fluids") {
      this.withdrawFluid(entry);
      return;
    }

    const typeId = entry.item.typeId;
    let stackMax = 64;
    try {
      stackMax = Math.max(1, new this.deps.ItemStack(typeId, 1).maxAmount || 64);
    } catch {
      stackMax = 64;
    }
    const amount = Math.min(stackMax, entry.count);
    const sig = entry.signature || getItemSignature(entry.item);
    const res = this.deps.networkManager.extractBySignature(net, this.dim, sig, amount);
    const got = res?.extracted || 0;
    if (got <= 0) {
      this.recompute();
      return;
    }
    const stack = deserializeItem(entry.item, got, this.deps.ItemStack, this.deps.EnchantmentTypes);
    if (stack) this.giveOrDrop(stack);
    this.recompute();
  }

  withdrawFluid(entry) {
    const net = this.getNetwork();
    const def = this.deps.fluidRegistry.getFluidById(entry.fluidId) || {};
    const bucketId = def.bucketItemId;
    if (!bucketId) {
      this.player.sendMessage(`§c[RS] ${def.name || entry.fluidId} has no bucket item.`);
      return;
    }
    if ((entry.amountMb || 0) < 1000) {
      this.player.sendMessage(`§c[RS] Not enough ${def.name || entry.fluidId} for a full bucket.`);
      return;
    }
    const inv = this.invContainer();
    if (!inv) return;
    const res = this.deps.networkManager.extractFluid(net, entry.fluidId, 1000);
    if ((res?.extracted || 0) < 1000) {
      this.recompute();
      return;
    }
    try {
      const bucket = new this.deps.ItemStack(bucketId, 1);
      this.giveOrDrop(bucket);
    } catch {
      this.player.sendMessage(`§c[RS] Could not create bucket item ${bucketId}.`);
    }
    this.recompute();
  }

  onInventorySlotClick(i) {
    const inv = this.invContainer();
    if (!inv || i >= inv.size) return;
    const item = inv.getItem(i);
    if (!item) return;

    // Crafting arm mode: move one unit into the matrix instead of depositing
    if (this.isCrafting && this.craftArm) {
      this.placeInMatrix(inv, i, item);
      return;
    }

    // Fluid view + bucket: insert fluid
    const fluid = this.deps.fluidRegistry.resolveBucketItem(item.typeId);
    if (this.mode === "fluids" && fluid) {
      this.depositBucketFluid(inv, i, item, fluid);
      return;
    }

    this.depositItem(inv, i, item);
  }

  depositItem(inv, slotIndex, item) {
    const net = this.getNetwork();
    if (!net || !net.active) {
      this.player.sendMessage("§c[RS] Network is offline — nothing was deposited.");
      return;
    }
    const serialized = serializeItem(item);
    const amount = item.amount;
    const { inserted, remaining } = this.deps.networkManager.insertSerializedItem(
      net,
      this.dim,
      serialized,
      amount,
      this.deps.ItemStack,
      this.deps.EnchantmentTypes
    );
    if (inserted <= 0) {
      this.player.sendMessage("§c[RS] No free Item Storage Disk space in this network.");
      this.recompute();
      return;
    }
    this.consumeInventoryItems(inv, slotIndex, inserted);
    if (remaining > 0) {
      this.player.sendMessage(`§e[RS] Storage full — stored ${inserted}, kept ${remaining}.`);
    }
    this.recompute();
  }

  consumeInventoryItems(inv, slotIndex, count) {
    try {
      const cur = inv.getItem(slotIndex);
      if (!cur) return;
      if (count >= cur.amount) {
        inv.setItem(slotIndex, undefined);
      } else {
        const clone = cur.clone ? cur.clone() : cur;
        clone.amount = cur.amount - count;
        inv.setItem(slotIndex, clone);
      }
    } catch (err) {
      console.warn(`[RS] consumeInventoryItems error: ${err?.message || err}`);
    }
  }

  depositBucketFluid(inv, slotIndex, item, fluid) {
    const net = this.getNetwork();
    if (!net || !net.active) {
      this.player.sendMessage("§c[RS] Network is offline.");
      return;
    }
    const res = this.deps.networkManager.insertFluid(net, fluid.id, 1000);
    if ((res?.inserted || 0) < 1000) {
      this.player.sendMessage("§c[RS] No free Fluid Storage Disk space (need 1,000 mB free).");
      this.recompute();
      return;
    }
    this.consumeInventoryItems(inv, slotIndex, 1);
    try {
      const empty = new this.deps.ItemStack("minecraft:bucket", 1);
      this.giveOrDrop(empty);
    } catch {
      // ignore
    }
    this.recompute();
  }

  placeInMatrix(inv, slotIndex, item) {
    const matrix = this.loadMatrix();
    const typeId = item.typeId;
    let target = -1;
    for (let i = 0; i < 9; i++) {
      if (matrix[i] && matrix[i].serialized.typeId === typeId && matrix[i].count < 64) {
        target = i;
        break;
      }
    }
    if (target === -1) {
      for (let i = 0; i < 9; i++) {
        if (!matrix[i]) {
          target = i;
          break;
        }
      }
    }
    if (target === -1) {
      this.player.sendMessage("§c[RS] Crafting matrix is full.");
      return;
    }
    const serialized = serializeItem(item);
    if (matrix[target]) {
      matrix[target].count += 1;
    } else {
      matrix[target] = { serialized, count: 1 };
    }
    this.saveMatrix(matrix);
    this.consumeInventoryItems(inv, slotIndex, 1);
    this.recompute();
  }

  onMatrixSlotClick(i) {
    const matrix = this.loadMatrix();
    const cell = matrix[i];
    if (!cell) return;
    const stack = deserializeItem(cell.serialized, cell.count, this.deps.ItemStack, this.deps.EnchantmentTypes);
    if (stack) this.giveOrDrop(stack);
    matrix[i] = null;
    this.saveMatrix(matrix);
    this.recompute();
  }

  clearMatrix() {
    const matrix = this.loadMatrix();
    for (let i = 0; i < 9; i++) {
      const cell = matrix[i];
      if (!cell) continue;
      const stack = deserializeItem(cell.serialized, cell.count, this.deps.ItemStack, this.deps.EnchantmentTypes);
      if (stack) this.giveOrDrop(stack);
      matrix[i] = null;
    }
    this.saveMatrix(matrix);
    this.recompute();
  }

  onOutputClick() {
    const net = this.getNetwork();
    const matrix = this.loadMatrix();
    const grid9 = matrix.map((cell) => (cell ? cell.serialized.typeId : null));
    const customRecipes = this.deps.store.get(CUSTOM_RECIPES_KEY, []) || [];
    const matched = matchCraftingGrid(grid9, customRecipes);
    if (!matched) return;

    // consume one of each non-empty matrix slot
    const before = matrix.map((cell) => (cell ? { typeId: cell.serialized.typeId, count: cell.count } : null));
    for (let i = 0; i < 9; i++) {
      if (matrix[i]) {
        matrix[i].count -= 1;
        if (matrix[i].count <= 0) matrix[i] = null;
      }
    }

    // auto-refill consumed slots from the network (like Java RS)
    if (net && net.active) {
      for (let i = 0; i < 9; i++) {
        if (!before[i] || matrix[i]) continue;
        const typeId = before[i].typeId;
        const res = this.deps.networkManager.extractByTypeId(net, this.dim, typeId, 1);
        if ((res?.extracted || 0) > 0) {
          const entryList = this.deps.networkManager.listItems(net, this.dim).filter((e) => e.item.typeId === typeId);
          const serialized = entryList[0]?.item || { typeId };
          matrix[i] = { serialized, count: 1 };
        }
      }
    }

    this.saveMatrix(matrix);

    try {
      const out = new this.deps.ItemStack(matched.outputTypeId, matched.outputCount);
      this.giveOrDrop(out);
    } catch {
      this.player.sendMessage(`§c[RS] Could not create output ${matched.outputTypeId}.`);
    }
    this.recompute();
  }

  depositAll() {
    const inv = this.invContainer();
    const net = this.getNetwork();
    if (!inv || !net || !net.active) {
      this.player.sendMessage("§c[RS] Network is offline — nothing was deposited.");
      return;
    }
    let total = 0;
    for (let i = 0; i < inv.size; i++) {
      const item = inv.getItem(i);
      if (!item) continue;
      const serialized = serializeItem(item);
      const { inserted } = this.deps.networkManager.insertSerializedItem(
        net,
        this.dim,
        serialized,
        item.amount,
        this.deps.ItemStack,
        this.deps.EnchantmentTypes
      );
      if (inserted > 0) {
        this.consumeInventoryItems(inv, i, inserted);
        total += inserted;
      }
    }
    this.player.sendMessage(total > 0 ? `§a[RS] Deposited ${total} item(s).` : "§e[RS] Nothing to deposit (or storage full).");
    this.recompute();
  }

  giveOrDrop(stack) {
    const inv = this.invContainer();
    if (!stack) return;
    if (inv) {
      try {
        const remainder = inv.addItem(stack);
        if (!remainder) return;
        this.dropAtPlayer(remainder);
        return;
      } catch {
        // fall through to drop
      }
    }
    this.dropAtPlayer(stack);
  }

  dropAtPlayer(stack) {
    try {
      this.dim.spawnItem(stack, {
        x: this.player.location.x,
        y: this.player.location.y + 0.5,
        z: this.player.location.z,
      });
    } catch (err) {
      console.warn(`[RS] dropAtPlayer error: ${err?.message || err}`);
    }
  }
}

/** Disk Drive terminal: live bay view + click-to-insert/eject via the player's inventory. */
export class RsDiskDriveSession {
  constructor(opts) {
    this.player = opts.player;
    this.dim = opts.dim;
    this.pos = opts.pos;
    this.deps = deps0(opts.deps);
    this.key = posKey(this.dim.id, this.pos);
    this.closed = false;

    this.bayLabels = [];
    this.bayVisible = [];
    for (let i = 0; i < 8; i++) {
      this.bayLabels.push(new ObservableString(`Bay ${i + 1}: Empty`));
      this.bayVisible.push(new ObservableBoolean(true));
    }
    this.statusLabel = new ObservableString(" ");
    this.invSlots = [];
    for (let i = 0; i < INV_ROWS * 3; i++) this.invSlots.push(new ReactiveSlot());
  }

  iconFor(typeId) {
    const texPath = this.deps.iconResolver.resolve(typeId);
    if (!texPath) return { pack: RS_PACK_ID, src: "textures/items/rs_ui_filler.png" };
    const src = texPath.endsWith(".png") ? texPath : `${texPath}.png`;
    const pack = /textures\/(blocks|items|ui)\/rs_/.test(texPath) ? RS_PACK_ID : VANILLA_PACK_ID;
    return { pack, src };
  }

  invContainer() {
    try {
      return this.player.getComponent("minecraft:inventory")?.container || null;
    } catch {
      return null;
    }
  }

  open() {
    const form = new CustomForm(this.player, "Disk Drive");
    this.form = form;
    form.label(this.statusLabel);
    form.divider();

    for (let bay = 0; bay < 8; bay++) {
      form.button(this.bayLabels[bay], () => this.ejectBay(bay), {
        tooltip: "Click to eject this disk into your inventory",
        visible: this.bayVisible[bay],
        imageDetails: { imagePackId: RS_PACK_ID, imageSrc: "textures/items/rs_1k_storage_disk.png" },
      });
    }

    form.divider();
    form.header("Inventory — click a Storage Disk to insert");
    for (let row = 0; row < INV_ROWS; row++) {
      const slots = [0, 1, 2].map((c) => {
        const idx = row * 3 + c;
        return this.invSlots[idx].buttonData(() => this.onInventoryClick(idx));
      });
      form.multiButtonRow(slots);
    }
    form.closeButton();

    this.refreshRun = system.runInterval(() => {
      if (!this.closed) this.recompute();
    }, REFRESH_TICKS);

    this.recompute();
    form
      .show()
      .then(() => this.cleanup())
      .catch(() => this.cleanup());
    return form;
  }

  cleanup() {
    this.closed = true;
    if (this.refreshRun !== undefined) {
      try {
        system.clearRun(this.refreshRun);
      } catch {
        // ignore
      }
    }
  }

  recompute() {
    if (this.closed) return;
    const slots = this.deps.networkManager.getDriveSlots(this.key) || [];
    let usedTotal = 0;
    let capTotal = 0;
    for (let bay = 0; bay < 8; bay++) {
      const entry = slots[bay];
      if (!entry) {
        this.bayLabels[bay].setData(`Bay ${bay + 1}: Empty`);
        continue;
      }
      const spec = getDiskSpec(entry.typeId) || {};
      const used = this.deps.diskManager.getUsedAmount(entry.diskId) || 0;
      const cap = spec.capacity || 0;
      usedTotal += used;
      capTotal += cap;
      const capText = cap >= 1000000000 ? "∞" : cap.toLocaleString();
      this.bayLabels[bay].setData(
        `Bay ${bay + 1}: ${shortName(entry.typeId)} — ${used.toLocaleString()}/${capText}`
      );
    }
    this.statusLabel.setData(
      capTotal > 0 ? `Total: ${usedTotal.toLocaleString()} / ${capTotal.toLocaleString()} stored` : "Insert Storage Disks into the 8 bays"
    );

    const inv = this.invContainer();
    for (let i = 0; i < this.invSlots.length; i++) {
      const slot = this.invSlots[i];
      let item = null;
      try {
        item = inv && i < inv.size ? inv.getItem(i) : null;
      } catch {
        item = null;
      }
      if (!item) {
        slot.showEmpty();
        continue;
      }
      const icon = this.iconFor(item.typeId);
      const isDisk = isAnyDiskType(item.typeId);
      slot.showItem(
        icon,
        `${shortName(item.typeId)} ×${item.amount}`,
        isDisk ? `${fullName(item.typeId)}\nClick to insert into a free bay` : `${fullName(item.typeId)}\n(not a storage disk)`,
        !isDisk
      );
    }
  }

  ejectBay(bay) {
    const slots = this.deps.networkManager.getDriveSlots(this.key) || [];
    const entry = slots[bay];
    if (!entry) return;
    try {
      const diskStack = new this.deps.ItemStack(entry.typeId, 1);
      diskStack.setDynamicProperty("rs:disk_id", entry.diskId);
      this.deps.diskManager.refreshDiskLore(diskStack, entry.diskId);
      const inv = this.invContainer();
      if (inv) {
        const remainder = inv.addItem(diskStack);
        if (remainder) {
          this.dim.spawnItem(remainder, {
            x: this.pos.x + 0.5,
            y: this.pos.y + 0.5,
            z: this.pos.z + 0.5,
          });
        }
      }
      slots[bay] = null;
      this.deps.networkManager.saveDriveSlots(this.key, slots);
    } catch (err) {
      console.warn(`[RS] ejectBay error: ${err?.message || err}`);
    }
    this.recompute();
  }

  onInventoryClick(i) {
    const inv = this.invContainer();
    if (!inv || i >= inv.size) return;
    const item = inv.getItem(i);
    if (!item) return;
    if (!isAnyDiskType(item.typeId)) {
      this.player.sendMessage("§c[RS] Only Storage Disks can be inserted into the Disk Drive.");
      return;
    }
    const slots = this.deps.networkManager.getDriveSlots(this.key) || new Array(8).fill(null);
    let freeBay = -1;
    for (let b = 0; b < 8; b++) {
      if (!slots[b]) {
        freeBay = b;
        break;
      }
    }
    if (freeBay === -1) {
      this.player.sendMessage("§c[RS] All 8 bays are full — eject a disk first.");
      return;
    }
    const mounted = this.deps.networkManager.getMountedDiskIds
      ? this.deps.networkManager.getMountedDiskIds()
      : null;
    const identity = this.deps.diskManager.identityForNewDisk(item, mounted);
    slots[freeBay] = identity ? { typeId: item.typeId, diskId: identity.diskId } : null;
    this.deps.networkManager.saveDriveSlots(this.key, slots);

    try {
      if (item.amount > 1) {
        const clone = item.clone ? item.clone() : item;
        clone.amount = item.amount - 1;
        inv.setItem(i, clone);
      } else {
        inv.setItem(i, undefined);
      }
    } catch (err) {
      console.warn(`[RS] disk insert consume error: ${err?.message || err}`);
    }
    this.player.sendMessage(`§a[RS] Inserted ${shortName(item.typeId)} into Bay ${freeBay + 1}.`);
    this.recompute();
  }
}

function deps0(d) {
  return d || {};
}

/** Open the right DDUI terminal for an RS block. Returns true if handled. */
export function openRsTerminalDDUI(opts) {
  const session = new RsTerminalSession(opts);
  session.open();
  return session;
}

export function openRsDiskDriveDDUI(opts) {
  const session = new RsDiskDriveSession(opts);
  session.open();
  return session;
}
