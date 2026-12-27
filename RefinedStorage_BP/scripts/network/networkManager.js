/**
 * Unified Refined Storage Network Manager.
 * Coordinates Disk Drives, External Storage (including modded block & entity inventories),
 * Item/Fluid storage operations, and network diagnostics.
 */

import { world } from "@minecraft/server";
import { DRIVE_SLOT_COUNT, STORAGE_BLOCK_DISK_PROXY, STORAGE_BLOCK_SPECS, getDeviceTargetOffset, addVec } from "../config.js";
import { getDiskSpec } from "../storage/diskManager.js";
import { getItemSignature, serializeItem, buildItemStacks } from "../storage/itemSerializer.js";
import { matchesFilter } from "../devices/inventoryAdapter.js";

const DRIVE_DATA_PREFIX = "rs:drive:";

export class NetworkManager {
  /**
   * @param {import("../storage/persistence.js").ChunkedStore} store
   * @param {import("../storage/diskManager.js").DiskManager} diskManager
   * @param {import("../devices/inventoryAdapter.js").InventoryAdapter} inventoryAdapter
   * @param {import("../devices/deviceRegistry.js").DeviceRegistry} deviceRegistry
   */
  constructor(store, diskManager, inventoryAdapter, deviceRegistry) {
    this.store = store;
    this.diskManager = diskManager;
    this.inventoryAdapter = inventoryAdapter;
    this.deviceRegistry = deviceRegistry;
  }

  // --- Disk Drive Slot Storage ---

  getDriveSlots(driveKey) {
    const raw = this.store.get(`${DRIVE_DATA_PREFIX}${driveKey}`);
    if (Array.isArray(raw) && raw.length === DRIVE_SLOT_COUNT) {
      return raw.map((entry) => {
        if (entry && typeof entry.diskId === "object" && entry.diskId !== null) {
          // Legacy bug: the whole identity object was stored. Unwrap it.
          return { typeId: entry.typeId, diskId: entry.diskId.diskId };
        }
        return entry;
      });
    }
    return Array(DRIVE_SLOT_COUNT).fill(null);
  }

  saveDriveSlots(driveKey, slots) {
    this.store.set(`${DRIVE_DATA_PREFIX}${driveKey}`, slots);
    this._syncMountMarkers(driveKey, slots);
  }

  /**
   * Per-record mount markers: `rs:mnt:<diskId>` exists while some device slot
   * (or storage block) owns that record. Orphan recovery uses this to never
   * hand a live record to a fresh disk.
   */
  _syncMountMarkers(deviceKey, slots) {
    const listKey = `rs:mnt_by:${deviceKey}`;
    let prev = this.store.get(listKey);
    if (!Array.isArray(prev)) prev = [];
    const next = (slots || [])
      .filter((e) => e && typeof e.diskId === "string")
      .map((e) => e.diskId);
    const nextSet = new Set(next);
    for (const id of prev) {
      if (!nextSet.has(id)) this.store.delete(`rs:mnt:${id}`);
    }
    for (const id of next) {
      this.store.set(`rs:mnt:${id}`, 1);
    }
    if (next.length) this.store.set(listKey, next);
    else this.store.delete(listKey);
  }

  markMounted(diskId) {
    if (typeof diskId === "string" && diskId) this.store.set(`rs:mnt:${diskId}`, 1);
  }

  unmarkMounted(diskId) {
    if (typeof diskId === "string" && diskId) this.store.delete(`rs:mnt:${diskId}`);
  }

  /** All diskIds currently mounted (drive bays, interfaces, storage blocks). */
  getMountedDiskIds() {
    const mounted = new Set();
    try {
      for (const id of world.getDynamicPropertyIds()) {
        if (typeof id === "string" && id.startsWith("rs:mnt:") && id.endsWith(":len")) {
          mounted.add(id.slice("rs:mnt:".length, -":len".length));
        }
      }
    } catch (e) {}
    return mounted;
  }

  deleteDriveData(driveKey) {
    this.store.delete(`${DRIVE_DATA_PREFIX}${driveKey}`);
    this._syncMountMarkers(driveKey, null);
  }

  /**
   * Return all mounted disk descriptors ({ driveKey, slot, diskId, typeId, kind, capacity, creative })
   * across every Disk Drive in the network.
   */
  getNetworkDisks(network, kindFilter = null) {
    this._sweepPhantomDiskRecord(network);
    const disks = [];
    for (const drive of network.diskDrives) {
      const slots = this.getDriveSlots(drive.key);
      for (let i = 0; i < slots.length; i++) {
        const entry = slots[i];
        if (!entry) continue;
        const spec = getDiskSpec(entry.typeId);
        if (!spec) continue;
        if (kindFilter && spec.kind !== kindFilter) continue;
        disks.push({
          driveKey: drive.key,
          slot: i,
          diskId: entry.diskId,
          ...spec,
        });
      }
    }
    // Storage Blocks contribute capacity like disks (one virtual disk each).
    for (const sblk of network.storageBlocks || []) {
      const spec = STORAGE_BLOCK_SPECS[sblk.typeId];
      const proxyTypeId = STORAGE_BLOCK_DISK_PROXY[sblk.typeId];
      if (!spec || !proxyTypeId) continue;
      if (kindFilter && spec.kind !== kindFilter) continue;
      this.markMounted(`rs:sblk:${sblk.key}`);
      disks.push({
        driveKey: sblk.key,
        slot: "block",
        diskId: `rs:sblk:${sblk.key}`,
        typeId: proxyTypeId,
        kind: spec.kind,
        capacity: spec.capacity,
        creative: spec.creative,
      });
    }
    return disks;
  }

  /**
   * One-time migration: older builds stored the entire disk identity object as
   * the slot diskId, so every disk read/wrote a shared record keyed
   * "rs:disk:[object Object]". Redistribute its entries into the real
   * per-disk records, then clear it.
   */
  _sweepPhantomDiskRecord(network) {
    if (this._phantomSwept) return;
    this._phantomSwept = true;
    const phantomKey = "rs:disk:[object Object]";
    const phantom = this.store.get(phantomKey);
    if (!phantom || !phantom.entries || typeof phantom.entries !== "object") return;

    const leftovers = {};
    for (const [sig, entry] of Object.entries(phantom.entries)) {
      const isItem = entry && typeof entry === "object" && entry.item && entry.count > 0;
      const isFluid = typeof entry === "number" && entry > 0;
      if (!isItem && !isFluid) continue;
      let remaining = isItem ? entry.count : entry;
      for (const disk of this.getNetworkDisks(network, isItem ? "item" : "fluid")) {
        if (remaining <= 0) break;
        const res = isItem
          ? this.diskManager.insertItem(disk.diskId, disk.typeId, entry.item, remaining)
          : this.diskManager.insertFluid(disk.diskId, disk.typeId, sig, remaining);
        remaining = res.remaining;
      }
      if (remaining > 0) {
        leftovers[sig] = isItem ? { item: entry.item, count: remaining } : remaining;
      }
    }

    if (Object.keys(leftovers).length) {
      this.store.set(phantomKey, { ...phantom, entries: leftovers });
    } else {
      this.store.delete(phantomKey);
    }
  }

  /**
   * Resolve adjacent external storage containers mounted onto the network.
   */
  getExternalContainers(network, dimension) {
    const containers = [];
    for (const ext of network.externalStorages) {
      const cfg = this.deviceRegistry.getConfig(ext.key);
      if (cfg.enabled === false) continue;
      const offset = getDeviceTargetOffset(ext.block, cfg.direction);
      const targetLoc = addVec(ext.location, offset);
      const handle = this.inventoryAdapter.getInventoryAt(dimension, targetLoc);
      if (handle) {
        containers.push({ node: ext, config: cfg, targetLoc, handle });
        if (!this._extLogSeen) this._extLogSeen = new Set();
        if (!this._extLogSeen.has(ext.key)) {
          this._extLogSeen.add(ext.key);
          try {
            const slots = this.inventoryAdapter.readAllItems(handle)
              .slice(0, 6)
              .map((s) => {
                const ip = s.stack.getDynamicPropertyIds?.().join("+") || "";
                return `${s.slot}:${s.stack.typeId}x${s.stack.amount}->${s.count}${ip ? "|" + ip : ""}`;
              })
              .join(", ");
            const props = (handle.owner?.getDynamicPropertyIds?.() || []).join(",");
            console.log(`[RS] ext-storage ${ext.key} -> ${handle.kind}:${handle.owner?.typeId || "?"} size=${handle.container.size} slots=[${slots}] props=[${props}]`);
          } catch (e) {}
        }
      } else {
        if (!this._extLogSeen) this._extLogSeen = new Set();
        const missKey = `miss:${ext.key}`;
        if (!this._extLogSeen.has(missKey)) {
          this._extLogSeen.add(missKey);
          console.log(`[RS] ext-storage ${ext.key} -> NO inventory at ${targetLoc.x},${targetLoc.y},${targetLoc.z}`);
        }
      }
    }
    return containers;
  }

  // --- Item Network Operations ---

  /**
   * Aggregate all items across Disk Drives and External Storage containers.
   * Returns an array of `{ signature, item, count, sources }`.
   */
  listItems(network, dimension) {
    const aggregated = new Map();

    // 1. Disk Drives
    for (const disk of this.getNetworkDisks(network, "item")) {
      const data = this.diskManager.getDiskData(disk.diskId, "item", disk.typeId);
      for (const [sig, entry] of Object.entries(data.entries)) {
        if (!entry || typeof entry !== "object" || !entry.item || !(entry.count > 0)) continue;
        const existing = aggregated.get(sig);
        if (existing) {
          existing.count += entry.count;
        } else {
          aggregated.set(sig, { signature: sig, item: entry.item, count: entry.count });
        }
      }
    }

    // 2. External Storage (vanilla + modded blocks & entity-backed machines)
    for (const ext of this.getExternalContainers(network, dimension)) {
      const items = this.inventoryAdapter.readAllItems(ext.handle);
      for (const { stack, count, dropPropIds } of items) {
        if (!matchesFilter(stack.typeId, ext.config.filterMode || "blacklist", ext.config.filters || [])) continue;
        const serialized = serializeItem(stack);
        if (dropPropIds?.length && serialized.dynamicProperties) {
          for (const pid of dropPropIds) delete serialized.dynamicProperties[pid];
          if (!Object.keys(serialized.dynamicProperties).length) delete serialized.dynamicProperties;
        }
        const sig = getItemSignature(serialized);
        const existing = aggregated.get(sig);
        if (existing) {
          existing.count += count;
        } else {
          aggregated.set(sig, { signature: sig, item: serialized, count });
        }
      }
    }

    return Array.from(aggregated.values());
  }

  /**
   * Insert a serialized item (and count) into the network.
   * Prefers disks already storing that item, then remaining disks, then External Storage.
   * @returns {{ inserted: number, remaining: number }}
   */
  insertSerializedItem(network, dimension, serializedItem, amount, ItemStackCtor = null, EnchantmentTypesObj = null) {
    if (!network.active || amount <= 0) {
      return { inserted: 0, remaining: amount };
    }

    let remaining = amount;
    const sig = getItemSignature(serializedItem);
    const disks = this.getNetworkDisks(network, "item");

    // Pass 1: disks already containing this item signature
    const prioritized = [...disks].sort((a, b) => {
      const aHas = Boolean(this.diskManager.getDiskData(a.diskId, "item", a.typeId).entries[sig]);
      const bHas = Boolean(this.diskManager.getDiskData(b.diskId, "item", b.typeId).entries[sig]);
      return Number(bHas) - Number(aHas);
    });

    for (const disk of prioritized) {
      if (remaining <= 0) break;
      const res = this.diskManager.insertItem(disk.diskId, disk.typeId, serializedItem, remaining);
      remaining = res.remaining;
    }

    // Pass 2: External Storage fallback if ItemStackCtor is provided
    if (remaining > 0 && ItemStackCtor) {
      for (const ext of this.getExternalContainers(network, dimension)) {
        if (remaining <= 0) break;
        if (ext.config.mode === "extract_only") continue;
        if (!matchesFilter(serializedItem.typeId, ext.config.filterMode || "blacklist", ext.config.filters || [])) continue;
        const stacks = buildItemStacks(serializedItem, remaining, ItemStackCtor, EnchantmentTypesObj);
        for (const st of stacks) {
          const inserted = this.inventoryAdapter.insertStack(ext.handle, st);
          remaining -= inserted;
          if (remaining <= 0) break;
        }
      }
    }

    return { inserted: amount - remaining, remaining };
  }

  /**
   * Convenience helper to insert a live Bedrock ItemStack into the network.
   */
  insertItemStack(network, dimension, itemStack, amount = itemStack.amount, ItemStackCtor = null, EnchantmentTypesObj = null) {
    const serialized = serializeItem(itemStack);
    return this.insertSerializedItem(network, dimension, serialized, amount, ItemStackCtor, EnchantmentTypesObj);
  }

  /**
   * Extract up to `amount` items matching `signature` from Disk Drives (and then External Storage).
   * @returns {{ extracted: number, item: object|null }}
   */
  extractBySignature(network, dimension, signature, amount) {
    if (!network.active || amount <= 0) {
      return { extracted: 0, item: null };
    }

    let extracted = 0;
    let itemDescriptor = null;

    // 1. Extract from Disk Drives
    for (const disk of this.getNetworkDisks(network, "item")) {
      if (extracted >= amount) break;
      const res = this.diskManager.extractItem(disk.diskId, disk.typeId, signature, amount - extracted);
      if (res.extracted > 0) {
        extracted += res.extracted;
        itemDescriptor = res.item;
      }
    }

    // 2. Extract from External Storage if more needed
    if (extracted < amount) {
      for (const ext of this.getExternalContainers(network, dimension)) {
        if (extracted >= amount) break;
        if (ext.config.mode === "insert_only") continue;
        const typeFilter = (typeId) => matchesFilter(typeId, ext.config.filterMode || "blacklist", ext.config.filters || []);
        const res = this.inventoryAdapter.extractBySignature(ext.handle, signature, amount - extracted, typeFilter);
        if (res.extracted > 0) {
          extracted += res.extracted;
          itemDescriptor = itemDescriptor || res.item;
        }
      }
    }

    return { extracted, item: itemDescriptor };
  }

  /**
   * Extract by item typeId (ignoring signature differences; useful for Exporters & Crafting).
   */
  extractByTypeId(network, dimension, typeId, amount) {
    if (!network.active || amount <= 0) {
      return { extracted: 0, items: [] };
    }

    const all = this.listItems(network, dimension).filter((e) => e.item && e.item.typeId === typeId);
    let remaining = amount;
    const results = [];

    for (const entry of all) {
      if (remaining <= 0) break;
      const res = this.extractBySignature(network, dimension, entry.signature, remaining);
      if (res.extracted > 0 && res.item) {
        results.push({ item: res.item, count: res.extracted });
        remaining -= res.extracted;
      }
    }

    return { extracted: amount - remaining, items: results };
  }

  // --- Fluid Network Operations ---

  listFluids(network) {
    const fluids = new Map();
    for (const disk of this.getNetworkDisks(network, "fluid")) {
      const data = this.diskManager.getDiskData(disk.diskId, "fluid", disk.typeId);
      for (const [fluidId, amountMb] of Object.entries(data.entries)) {
        if (typeof amountMb !== "number" || amountMb <= 0) continue;
        fluids.set(fluidId, (fluids.get(fluidId) || 0) + amountMb);
      }
    }
    return Array.from(fluids.entries()).map(([fluidId, amountMb]) => ({ fluidId, amountMb }));
  }

  insertFluid(network, fluidId, amountMb) {
    if (!network.active || amountMb <= 0) {
      return { inserted: 0, remaining: amountMb };
    }
    let remaining = amountMb;
    const disks = this.getNetworkDisks(network, "fluid");

    // Prefer disks already holding this fluid
    const prioritized = [...disks].sort((a, b) => {
      const aHas = Boolean(this.diskManager.getDiskData(a.diskId, "fluid", a.typeId).entries[fluidId]);
      const bHas = Boolean(this.diskManager.getDiskData(b.diskId, "fluid", b.typeId).entries[fluidId]);
      return Number(bHas) - Number(aHas);
    });

    for (const disk of prioritized) {
      if (remaining <= 0) break;
      const res = this.diskManager.insertFluid(disk.diskId, disk.typeId, fluidId, remaining);
      remaining = res.remaining;
    }

    return { inserted: amountMb - remaining, remaining };
  }

  extractFluid(network, fluidId, amountMb) {
    if (!network.active || amountMb <= 0) {
      return { extracted: 0 };
    }
    let extracted = 0;
    for (const disk of this.getNetworkDisks(network, "fluid")) {
      if (extracted >= amountMb) break;
      const res = this.diskManager.extractFluid(disk.diskId, disk.typeId, fluidId, amountMb - extracted);
      extracted += res.extracted;
    }
    return { extracted };
  }

  // --- Diagnostics ---

  getStats(network) {
    const itemDisks = this.getNetworkDisks(network, "item");
    const fluidDisks = this.getNetworkDisks(network, "fluid");

    let itemUsed = 0;
    let itemCapacity = 0;
    let itemCreative = false;
    for (const d of itemDisks) {
      itemUsed += this.diskManager.getUsedAmount(d.diskId);
      if (d.creative) itemCreative = true;
      else itemCapacity += d.capacity;
    }

    let fluidUsed = 0;
    let fluidCapacity = 0;
    let fluidCreative = false;
    for (const d of fluidDisks) {
      fluidUsed += this.diskManager.getUsedAmount(d.diskId);
      if (d.creative) fluidCreative = true;
      else fluidCapacity += d.capacity;
    }

    return {
      active: network.active,
      conflict: network.conflict,
      nodeCount: network.nodes.length,
      driveCount: network.diskDrives.length,
      itemDiskCount: itemDisks.length,
      fluidDiskCount: fluidDisks.length,
      itemUsed,
      itemCapacity: itemCreative ? Number.MAX_SAFE_INTEGER : itemCapacity,
      fluidUsed,
      fluidCapacity: fluidCreative ? Number.MAX_SAFE_INTEGER : fluidCapacity,
      importerCount: network.importers.length,
      exporterCount: network.exporters.length,
      externalStorageCount: network.externalStorages.length,
      fluidImporterCount: network.fluidImporters.length,
      fluidExporterCount: network.fluidExporters.length,
    };
  }
}
