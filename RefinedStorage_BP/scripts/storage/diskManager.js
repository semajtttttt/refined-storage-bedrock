/**
 * Storage Disk Manager for both Item Storage Disks and Fluid Storage Disks.
 * Each disk has a persistent UUID stored on the ItemStack so disks can be freely
 * moved between Disk Drives, chests, and players while retaining all stored contents.
 */

import { world } from "@minecraft/server";
import {
  FLUID_DISK_CAPACITIES,
  ITEM_DISK_CAPACITIES,
  formatNumber,
  generateId,
} from "../config.js";
import { getItemSignature } from "./itemSerializer.js";

export const DISK_ID_PROP = "rs:disk_id";

/** True for item storage disk typeIds (1k-64k, creative, storage blocks). */
export function isItemDiskType(typeId) {
  return Object.prototype.hasOwnProperty.call(ITEM_DISK_CAPACITIES, typeId);
}

/** True for fluid storage disk typeIds. */
export function isFluidDiskType(typeId) {
  return Object.prototype.hasOwnProperty.call(FLUID_DISK_CAPACITIES, typeId);
}

/** Any disk — item or fluid. */
export function isAnyDiskType(typeId) {
  return isItemDiskType(typeId) || isFluidDiskType(typeId);
}

/** Capacity/kind metadata for a disk typeId (entries, mB, creative). */
export function getDiskSpec(typeId) {
  if (isItemDiskType(typeId)) {
    return {
      kind: "item",
      typeId,
      capacity: ITEM_DISK_CAPACITIES[typeId],
      creative: typeId === "rs:creative_storage_disk",
    };
  }
  if (isFluidDiskType(typeId)) {
    return {
      kind: "fluid",
      typeId,
      capacity: FLUID_DISK_CAPACITIES[typeId],
      creative: typeId === "rs:creative_fluid_storage_disk",
    };
  }
  return null;
}

export class DiskManager {
  /**
   * @param {import("./persistence.js").ChunkedStore} store
   */
  constructor(store) {
    this.store = store;
  }

  /** Store key for a disk's contents. */
  _diskKey(diskId) {
    return `rs:disk:${diskId}`;
  }

  /**
   * Ensure a disk ItemStack has a unique diskId dynamic property and return its metadata.
   */
  /** Every physical disk carries a unique diskId in its dynamic
            properties — mint one when missing so contents survive the item. */
  ensureDiskIdentity(itemStack) {
    const spec = getDiskSpec(itemStack.typeId);
    if (!spec) return null;

    let diskId = itemStack.getDynamicProperty(DISK_ID_PROP);
    if (typeof diskId !== "string" || diskId.length === 0) {
      diskId = generateId(spec.kind === "fluid" ? "fd" : "id");
      itemStack.setDynamicProperty(DISK_ID_PROP, diskId);
    }

    // Initialize backing store record if absent
    if (!this.store.get(this._diskKey(diskId))) {
      this.store.set(this._diskKey(diskId), {
        id: diskId,
        kind: spec.kind,
        typeId: spec.typeId,
        entries: {}, // item: { [sig]: { item, count } }, fluid: { [fluidId]: amountMb }
      });
    }

    this.refreshDiskLore(itemStack, diskId, spec);
    return { diskId, ...spec };
  }

  /** Load a disk's content table ({entries: sig -> {item, count}}). */
  getDiskData(diskId, fallbackKind = "item", fallbackTypeId = "rs:1k_storage_disk") {
    let data = this.store.get(this._diskKey(diskId));
    if (data && data.entries && typeof data.entries === "object") {
      // Purge corrupt entries (missing item ref / non-positive count) so they
      // neither render as phantoms nor silently consume capacity.
      let dirty = false;
      for (const [sig, e] of Object.entries(data.entries)) {
        const bad =
          data.kind === "fluid"
            ? !(typeof e === "number" && e > 0)
            : !(e && typeof e === "object" && e.item && e.count > 0);
        if (bad) {
          delete data.entries[sig];
          dirty = true;
        }
      }
      if (dirty) this.saveDiskData(diskId, data);
    }
    if (!data) {
      data = { id: diskId, kind: fallbackKind, typeId: fallbackTypeId, entries: {} };
      this.store.set(this._diskKey(diskId), data);
    }
    return data;
  }

  /** Persist a disk's content table. */
  saveDiskData(diskId, data) {
    this.store.set(this._diskKey(diskId), data);
  }

  /**
   * Find an orphaned disk record — a stored record whose diskId isn't backed
   * by a live disk item's rs:disk_id — matching `typeId` and holding items.
   * Used to recover contents after a disk lost its persisted id.
   * @returns {string|null} diskId of an orphan with contents
   */
  /** Recover a diskId whose item was lost — matches on stored typeId
            + content signature. */
  findOrphanedDiskId(typeId, mountedIds = null) {
    let best = null;
    let bestUsed = 0;
    try {
      for (const propId of world.getDynamicPropertyIds()) {
        if (typeof propId !== "string" || !propId.startsWith("rs:disk:") || !propId.endsWith(":len")) continue;
        const diskId = propId.slice("rs:disk:".length, -":len".length);
        if (mountedIds && mountedIds.has(diskId)) continue;
        const data = this.getDiskData(diskId);
        if (!data || data.typeId !== typeId) continue;
        const used = this.getUsedAmount(diskId);
        if (used > bestUsed) {
          bestUsed = used;
          best = diskId;
        }
      }
    } catch (e) {}
    return best;
  }

  /**
   * List orphaned disk records — stored data whose diskId isn't currently
   * mounted anywhere (lost/broken disk, stale identity, etc).
   * @returns {Array<{diskId: string, typeId: string, kind: string, used: number}>}
   */
  /** All diskIds with stored data but no mounted home. */
  listOrphanedDisks(mountedIds = null) {
    const out = [];
    try {
      for (const propId of world.getDynamicPropertyIds()) {
        if (typeof propId !== "string" || !propId.startsWith("rs:disk:") || !propId.endsWith(":len")) continue;
        const diskId = propId.slice("rs:disk:".length, -":len".length);
        if (mountedIds && mountedIds.has(diskId)) continue;
        const data = this.getDiskData(diskId);
        if (!data) continue;
        const used = this.getUsedAmount(diskId);
        if (used <= 0) {
          // Empty leftover record from a lost disk — purge it outright.
          try {
            this.store.delete(this._diskKey(diskId));
          } catch (e) {}
          continue;
        }
        out.push({ diskId, typeId: data.typeId || "?", kind: data.kind || "item", used });
      }
    } catch (e) {}
    return out;
  }

  /**
   * Move every entry from one disk record into another (disk manipulator).
   * The source can be an ORPHANED record — records live in world data, so a
   * lost disk's contents can always be recovered into a live disk.
   * Kinds must match: item records only into item disks, fluid into fluid.
   * @returns {{ moved: number, complete: boolean, error?: string }}
   */
  /** Move all contents disk-to-disk (drive upgrade path). */
  transferDiskContents(srcDiskId, dstDiskId, dstTypeId) {
    const src = this.store.get(this._diskKey(srcDiskId));
    const dstSpec = getDiskSpec(dstTypeId);
    if (!src || !src.entries || !dstSpec) return { moved: 0, complete: false, error: "missing data" };
    const dst = this.getDiskData(dstDiskId, dstSpec.kind, dstTypeId);
    if (src.kind !== dst.kind) {
      return { moved: 0, complete: false, error: src.kind === "fluid" ? "fluid records need a fluid disk" : "item records need an item disk" };
    }

    let moved = 0;
    if (src.kind === "fluid") {
      for (const [fluidId, mb] of Object.entries(src.entries)) {
        if (typeof mb !== "number" || mb <= 0) continue;
        const r = this.insertFluid(dstDiskId, dstTypeId, fluidId, mb);
        moved += r.inserted;
        src.entries[fluidId] = mb - r.inserted;
        if (src.entries[fluidId] <= 0) delete src.entries[fluidId];
        if (r.remaining > 0) break;
      }
    } else {
      for (const [sig, entry] of Object.entries(src.entries)) {
        if (!entry || !entry.item || !entry.item.typeId || entry.count <= 0) {
          delete src.entries[sig];
          continue;
        }
        const r = this.insertItem(dstDiskId, dstTypeId, entry.item, entry.count);
        moved += r.inserted;
        entry.count -= r.inserted;
        if (entry.count <= 0) delete src.entries[sig];
        if (r.remaining > 0) break;
      }
    }

    const complete = Object.keys(src.entries).length === 0;
    if (complete) {
      this.store.delete(this._diskKey(srcDiskId));
    } else {
      this.saveDiskData(srcDiskId, src);
    }
    return { moved, complete };
  }

  /**
   * Identity for a disk item being mounted: if it has no persisted rs:disk_id,
   * first try to adopt an orphaned record of the same disk type so contents
   * aren't lost when a disk loses its id, then fall back to a fresh identity.
   */
  /** Mint a fresh identity for a newly crafted disk. */
  identityForNewDisk(itemStack, mountedIds = null) {
    if (typeof itemStack.getDynamicProperty(DISK_ID_PROP) !== "string") {
      const orphan = this.findOrphanedDiskId(itemStack.typeId, mountedIds);
      if (orphan) {
        try {
          itemStack.setDynamicProperty(DISK_ID_PROP, orphan);
        } catch (e) {}
      }
    }
    return this.ensureDiskIdentity(itemStack);
  }

  /** Total stored entries on a disk (capacity bar). */
  getUsedAmount(diskId) {
    const data = this.store.get(this._diskKey(diskId));
    if (!data || !data.entries) return 0;
    if (data.kind === "fluid") {
      return Object.values(data.entries).reduce((sum, mb) => sum + (typeof mb === "number" ? mb : 0), 0);
    }
    return Object.values(data.entries).reduce((sum, e) => sum + (e && typeof e === "object" ? e.count || 0 : 0), 0);
  }

  /** Rewrite the disk item's tooltip lore (used/capacity). */
  refreshDiskLore(itemStack, diskId, spec = getDiskSpec(itemStack.typeId)) {
    if (!spec) return;
    const used = this.getUsedAmount(diskId);
    const unit = spec.kind === "fluid" ? " mB" : " items";
    const capStr = spec.creative ? "Infinite" : formatNumber(spec.capacity);
    itemStack.setLore([
      `§7Stored: §b${formatNumber(used)}§7 / §f${capStr}${unit}`,
      `§8ID: ${diskId}`,
    ]);
  }

  /**
   * Insert serialized items into a single item disk.
   * @returns {{ inserted: number, remaining: number }}
   */
  /** Write `amount` of a serialized item onto a disk.
            Returns {inserted, remaining}. */
  insertItem(diskId, typeId, serializedItem, amount) {
    const spec = getDiskSpec(typeId);
    if (!spec || spec.kind !== "item" || amount <= 0 || !serializedItem || !serializedItem.typeId) {
      return { inserted: 0, remaining: amount };
    }

    const data = this.getDiskData(diskId, "item", typeId);
    const used = Object.values(data.entries).reduce((s, e) => s + e.count, 0);
    const free = spec.creative ? amount : Math.max(0, spec.capacity - used);
    const toInsert = Math.min(amount, free);

    if (toInsert <= 0) {
      return { inserted: 0, remaining: amount };
    }

    const sig = getItemSignature(serializedItem);
    if (!data.entries[sig]) {
      data.entries[sig] = { item: serializedItem, count: 0 };
    }
    data.entries[sig].count += toInsert;
    this.saveDiskData(diskId, data);

    return { inserted: toInsert, remaining: amount - toInsert };
  }

  /**
   * Extract items matching signature from a single item disk.
   * @returns {{ extracted: number, item: object|null }}
   */
  /** Remove `amount` of a signature from a disk.
            Returns {extracted, item}. */
  extractItem(diskId, typeId, signature, amount) {
    const spec = getDiskSpec(typeId);
    if (!spec || spec.kind !== "item" || amount <= 0) {
      return { extracted: 0, item: null };
    }

    const data = this.getDiskData(diskId, "item", typeId);
    const entry = data.entries[signature];
    if (!entry || entry.count <= 0) {
      return { extracted: 0, item: null };
    }

    const toExtract = Math.min(amount, entry.count);
    const itemCopy = entry.item;

    // Creative = unbounded capacity, not infinite supply — counts still drop.
    entry.count -= toExtract;
    if (entry.count <= 0) {
      delete data.entries[signature];
    }
    this.saveDiskData(diskId, data);

    return { extracted: toExtract, item: itemCopy };
  }

  /**
   * Insert fluid (in mB) into a single fluid disk.
   * @returns {{ inserted: number, remaining: number }}
   */
  /** Write fluid mB onto a fluid disk. */
  insertFluid(diskId, typeId, fluidId, amountMb) {
    const spec = getDiskSpec(typeId);
    if (!spec || spec.kind !== "fluid" || amountMb <= 0) {
      return { inserted: 0, remaining: amountMb };
    }

    const data = this.getDiskData(diskId, "fluid", typeId);
    const used = Object.values(data.entries).reduce((s, v) => s + v, 0);
    const free = spec.creative ? amountMb : Math.max(0, spec.capacity - used);
    const toInsert = Math.min(amountMb, free);

    if (toInsert <= 0) {
      return { inserted: 0, remaining: amountMb };
    }

    data.entries[fluidId] = (data.entries[fluidId] || 0) + toInsert;
    this.saveDiskData(diskId, data);

    return { inserted: toInsert, remaining: amountMb - toInsert };
  }

  /**
   * Extract fluid (in mB) from a single fluid disk.
   * @returns {{ extracted: number }}
   */
  /** Remove fluid mB from a fluid disk. */
  extractFluid(diskId, typeId, fluidId, amountMb) {
    const spec = getDiskSpec(typeId);
    if (!spec || spec.kind !== "fluid" || amountMb <= 0) {
      return { extracted: 0 };
    }

    const data = this.getDiskData(diskId, "fluid", typeId);
    const available = data.entries[fluidId] || 0;
    if (available <= 0) {
      return { extracted: 0 };
    }

    const toExtract = Math.min(amountMb, available);
    data.entries[fluidId] = available - toExtract;
    if (data.entries[fluidId] <= 0) {
      delete data.entries[fluidId];
    }
    this.saveDiskData(diskId, data);

    return { extracted: toExtract };
  }
}
