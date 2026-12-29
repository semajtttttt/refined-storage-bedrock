/**
 * Universal Inventory Adapter for vanilla AND cross-addon blocks/machines.
 *
 * Supports two Bedrock container patterns transparently:
 *  1. Native block inventories (`block.getComponent("minecraft:inventory")`) — chests, barrels,
 *     hoppers, furnaces, shulker boxes, and custom blocks with inventory components.
 *  2. Entity-backed custom machines (`dimension.getEntitiesAtBlockLocation(loc)` with
 *     `minecraft:inventory`) — the standard pattern used by Bedrock tech/machinery add-ons.
 */

import { getItemSignature, serializeItem } from "../storage/itemSerializer.js";

// Matches dynamic-property ids that plausibly hold a backing count for a
// drawer-style facade slot (item-level or owner-entity-level props).
const COUNT_PROP_RE = /count|amount|stored|quantity|total/i;

const IGNORED_ENTITY_TYPES = new Set([
  "minecraft:player",
  "minecraft:item",
  "minecraft:xp_orb",
  "minecraft:arrow",
]);

export class InventoryAdapter {
  /**
   * Locate an inventory container at `location` in `dimension`.
   * Returns `{ kind: "block"|"entity", container, owner }` or `null`.
   */
  /** The container interface at a position — works for vanilla block
            chests AND entity-backed modded machines. */
  getInventoryAt(dimension, location) {
    // 1. Check native block inventory first
    try {
      const block = dimension.getBlock(location);
      const inv = block?.getComponent?.("minecraft:inventory");
      if (inv?.container) {
        return { kind: "block", container: inv.container, owner: block };
      }
    } catch {
      // Unloaded chunk or unsupported block
    }

    // 2. Fallback: check for entity-backed custom machine inventories at this block position
    try {
      const entities = dimension.getEntitiesAtBlockLocation?.(location) || [];
      for (const entity of entities) {
        if (!entity || IGNORED_ENTITY_TYPES.has(entity.typeId)) continue;
        // Never treat OUR live-UI entities as storage — their inventories are
        // screen contents (display stacks / control icons), not real storage.
        if (typeof entity.typeId === "string" && entity.typeId.startsWith("rs:")) continue;
        const inv = entity.getComponent?.("minecraft:inventory");
        if (inv?.container) {
          return { kind: "entity", container: inv.container, owner: entity };
        }
      }
    } catch {
      // Ignore if chunk unloaded
    }

    return null;
  }

  /**
   * Prop-backed slot detection — drawer-style add-ons often expose a 1-item
   * "facade" stack while the true count lives in a dynamic property on the
   * item itself or on the owner entity keyed by slot index. Returns a
   * { get, set, propId } accessor when such a backing prop is found.
   */
  /** Read/write wrapper that reports 'how many items' for a container. */
  _countAccessor(handle, slot, stack) {
    const { container, owner } = handle;
    try {
      for (const id of stack?.getDynamicPropertyIds?.() || []) {
        if (!COUNT_PROP_RE.test(id)) continue;
        const v = stack.getDynamicProperty(id);
        if (typeof v !== "number" || v <= 0) continue;
        return {
          propId: id,
          get: () => {
            const s = container.getItem(slot);
            const n = s?.getDynamicProperty(id);
            return typeof n === "number" ? n : 0;
          },
          set: (n) => {
            const s = container.getItem(slot);
            if (!s) return;
            s.setDynamicProperty(id, n);
            container.setItem(slot, s);
          },
        };
      }
    } catch (e) {}
    try {
      const slotIdx = new RegExp(`(^|[^0-9])${slot}([^0-9]|$)`);
      const singleSlot = (container?.size || 0) <= 1;
      for (const id of owner?.getDynamicPropertyIds?.() || []) {
        const indexed = slotIdx.test(id);
        // Accept a prop keyed to this slot index, or a bare count-word prop
        // when the owner only exposes a single slot anyway.
        if (!indexed && !(COUNT_PROP_RE.test(id) && singleSlot)) continue;
        const v = owner.getDynamicProperty(id);
        if (typeof v !== "number" || v <= 0) continue;
        return {
          propId: id,
          get: () => {
            const n = owner.getDynamicProperty(id);
            return typeof n === "number" ? n : 0;
          },
          set: (n) => owner.setDynamicProperty(id, n),
        };
      }
    } catch (e) {}
    return null;
  }

  /** Serialize a stack, dropping prop ids that encode a backing count. */
  /** Serialize minus UI lore — what gets stored for modded containers. */
  _stripSerialize(stack, dropPropIds = null) {
    const s = serializeItem(stack);
    if (dropPropIds?.length && s.dynamicProperties) {
      for (const id of dropPropIds) delete s.dynamicProperties[id];
      if (!Object.keys(s.dynamicProperties).length) delete s.dynamicProperties;
    }
    return s;
  }

  /**
   * Read all non-empty slots from an inventory handle.
   * `count` is the EFFECTIVE stored amount (prop-backed counts included);
   * `dropPropIds` lists dynamic props to strip when serializing for storage.
   * @returns {Array<{ slot: number, stack: object, count: number, dropPropIds: string[] }>}
   */
  /** Every non-empty slot -> [{signature, item, count}] aggregate. */
  readAllItems(handle) {
    const results = [];
    const { container } = handle;
    if (!container) return results;
    for (let i = 0; i < container.size; i++) {
      const stack = container.getItem(i);
      if (!stack || stack.amount <= 0) continue;
      const acc = this._countAccessor(handle, i, stack);
      const count = acc ? Math.max(acc.get(), stack.amount) : stack.amount;
      results.push({ slot: i, stack, count, dropPropIds: acc ? [acc.propId] : [] });
    }
    return results;
  }

  /**
   * Insert as much of `itemStack` as possible into `handle.container`.
   * Prop-backed matching slots are topped up via their count accessor first.
   * Returns the actual number of items inserted.
   */
  /** Insert a live stack into a foreign container (merge then empty). */
  insertStack(handle, itemStack) {
    const { container } = handle;
    if (!container || !itemStack || itemStack.amount <= 0) return 0;

    const wantSig = getItemSignature(this._stripSerialize(itemStack));
    for (let i = 0; i < container.size; i++) {
      const stack = container.getItem(i);
      if (!stack || stack.amount <= 0) continue;
      const acc = this._countAccessor(handle, i, stack);
      if (!acc) continue;
      const sig = getItemSignature(this._stripSerialize(stack, [acc.propId]));
      if (sig !== wantSig) continue;
      acc.set(Math.max(acc.get(), stack.amount) + itemStack.amount);
      return itemStack.amount;
    }

    const initialAmount = itemStack.amount;
    const leftover = container.addItem(itemStack);
    if (!leftover) {
      return initialAmount;
    }
    return Math.max(0, initialAmount - leftover.amount);
  }

  /**
   * Extract up to `amount` items matching `signature` from `handle.container`.
   * Optional `typeFilter(typeId)` further restricts which stacks may leave.
   * @returns {{ extracted: number, item: object|null }}
   */
  /** Pull matching items out of a foreign container. */
  extractBySignature(handle, signature, amount, typeFilter = null) {
    const { container } = handle;
    if (!container || amount <= 0) return { extracted: 0, item: null };

    let extracted = 0;
    let descriptor = null;

    for (let i = 0; i < container.size && extracted < amount; i++) {
      const stack = container.getItem(i);
      if (!stack || stack.amount <= 0) continue;
      if (typeFilter && !typeFilter(stack.typeId)) continue;
      const acc = this._countAccessor(handle, i, stack);
      const serialized = this._stripSerialize(stack, acc ? [acc.propId] : null);
      if (getItemSignature(serialized) !== signature) continue;

      const available = acc ? Math.max(acc.get(), stack.amount) : stack.amount;
      const take = Math.min(available, amount - extracted);
      descriptor = descriptor || serialized;
      if (acc) {
        // Prop-backed slot: drain the count prop, keep the facade item until
        // it hits zero so the mod's display stays in sync.
        const nv = available - take;
        if (nv <= 0) {
          container.setItem(i, undefined);
        } else {
          acc.set(nv);
        }
      } else if (take >= stack.amount) {
        container.setItem(i, undefined);
      } else {
        stack.amount -= take;
        container.setItem(i, stack);
      }
      extracted += take;
    }

    return { extracted, item: descriptor };
  }

  /**
   * Remove `amount` items from a specific slot in `handle.container`.
   */
  /** Take N items out of one slot. */
  consumeFromSlot(handle, slot, amount) {
    const { container } = handle;
    const stack = container.getItem(slot);
    if (!stack || stack.amount <= 0) return 0;
    const take = Math.min(stack.amount, amount);
    if (take >= stack.amount) {
      container.setItem(slot, undefined);
    } else {
      stack.amount -= take;
      container.setItem(slot, stack);
    }
    return take;
  }
}

/**
 * Evaluate whether `typeId` passes a device's whitelist/blacklist filter.
 */
/** Device filter predicate: whitelist/blacklist vs item id. *  * (Exported — used by every tick* handler.) */
export function matchesFilter(typeId, filterMode = "blacklist", filters = []) {
  const list = Array.isArray(filters) ? filters : [];
  if (list.length === 0) {
    return filterMode === "blacklist";
  }
  const hit = list.includes(typeId);
  return filterMode === "whitelist" ? hit : !hit;
}
