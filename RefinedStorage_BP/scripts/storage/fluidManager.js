/**
 * Cross-addon Fluid Registry & Bucket/Block Mapper.
 *
 * Handles vanilla fluids out of the box, automatically recognizes custom add-on
 * `*_bucket` items and custom fluid blocks, and allows other add-ons (or players)
 * to register arbitrary fluid definitions via ScriptEvents.
 */

import { MB_PER_BUCKET, prettyId } from "../config.js";

const REGISTRY_KEY = "rs:fluid_registry";

const BUILTIN_FLUIDS = [
  {
    id: "minecraft:water",
    name: "Water",
    blockId: "minecraft:water",
    bucketItemId: "minecraft:water_bucket",
    emptyContainerId: "minecraft:bucket",
    mbPerBucket: MB_PER_BUCKET,
  },
  {
    id: "minecraft:lava",
    name: "Lava",
    blockId: "minecraft:lava",
    bucketItemId: "minecraft:lava_bucket",
    emptyContainerId: "minecraft:bucket",
    mbPerBucket: MB_PER_BUCKET,
  },
  {
    id: "minecraft:milk",
    name: "Milk",
    blockId: null,
    bucketItemId: "minecraft:milk_bucket",
    emptyContainerId: "minecraft:bucket",
    mbPerBucket: MB_PER_BUCKET,
  },
  {
    id: "minecraft:powder_snow",
    name: "Powder Snow",
    blockId: "minecraft:powder_snow",
    bucketItemId: "minecraft:powder_snow_bucket",
    emptyContainerId: "minecraft:bucket",
    mbPerBucket: MB_PER_BUCKET,
  },
];

export class FluidRegistry {
  /**
   * @param {import("./persistence.js").ChunkedStore} store
   */
  constructor(store) {
    this.store = store;
    this.customFluids = this.store.get(REGISTRY_KEY, {});
  }

  /**
   * Register or update a custom fluid (e.g. from another Bedrock add-on).
   */
  /** Register a fluid definition (id, name, bucket item, containers). */
  registerFluid(def) {
    if (!def || typeof def.id !== "string" || !def.id.includes(":")) {
      throw new Error("Fluid definition requires a namespaced 'id' (e.g. 'myaddon:oil').");
    }
    const normalized = {
      id: def.id,
      name: def.name || prettyId(def.id),
      blockId: def.blockId ?? null,
      bucketItemId: def.bucketItemId ?? `${def.id}_bucket`,
      emptyContainerId: def.emptyContainerId ?? "minecraft:bucket",
      mbPerBucket: Number(def.mbPerBucket) > 0 ? Number(def.mbPerBucket) : MB_PER_BUCKET,
    };
    this.customFluids[normalized.id] = normalized;
    this.store.set(REGISTRY_KEY, this.customFluids);
    return normalized;
  }

  /** Every registered fluid definition. */
  getAllDefinitions() {
    const map = new Map();
    for (const def of BUILTIN_FLUIDS) {
      map.set(def.id, def);
    }
    for (const [id, def] of Object.entries(this.customFluids)) {
      map.set(id, def);
    }
    return map;
  }

  /** One fluid definition by id. */
  getFluidById(fluidId) {
    const all = this.getAllDefinitions();
    if (all.has(fluidId)) return all.get(fluidId);

    // Fallback descriptor for auto-discovered modded fluids
    return {
      id: fluidId,
      name: prettyId(fluidId),
      blockId: fluidId,
      bucketItemId: `${fluidId}_bucket`,
      emptyContainerId: "minecraft:bucket",
      mbPerBucket: MB_PER_BUCKET,
    };
  }

  /**
   * Resolve a bucket/container item ID to its fluid definition.
   * Automatically supports ANY add-on's `<ns>:<fluid>_bucket` item without prior registration!
   */
  /** Item id -> fluid id + mB (vanilla buckets AND custom *_bucket items). */
  resolveBucketItem(itemTypeId) {
    if (!itemTypeId || itemTypeId === "minecraft:bucket") return null;

    for (const def of this.getAllDefinitions().values()) {
      if (def.bucketItemId === itemTypeId) {
        return def;
      }
    }

    // Automatic cross-addon detection for *_bucket items (excluding vanilla mob buckets)
    if (itemTypeId.endsWith("_bucket")) {
      const vanillaMobBuckets = new Set([
        "minecraft:cod_bucket",
        "minecraft:salmon_bucket",
        "minecraft:pufferfish_bucket",
        "minecraft:tropical_fish_bucket",
        "minecraft:axolotl_bucket",
        "minecraft:tadpole_bucket",
      ]);
      if (vanillaMobBuckets.has(itemTypeId)) return null;

      const fluidId = itemTypeId.slice(0, -"_bucket".length);
      return {
        id: fluidId,
        name: prettyId(fluidId),
        blockId: fluidId,
        bucketItemId: itemTypeId,
        emptyContainerId: "minecraft:bucket",
        mbPerBucket: MB_PER_BUCKET,
      };
    }

    return null;
  }

  /**
   * Resolve a world block ID to a pumpable fluid definition.
   * Matches vanilla fluids, explicitly registered custom fluid blocks, and blocks
   * tagged with `fluid` or `rs:fluid`.
   */
  /** World fluid block -> fluid id (sources and flowing). */
  resolveFluidBlock(block) {
    if (!block) return null;
    const typeId = block.typeId;

    // Handle flowing_water / flowing_lava aliases
    const normalizedId =
      typeId === "minecraft:flowing_water"
        ? "minecraft:water"
        : typeId === "minecraft:flowing_lava"
          ? "minecraft:lava"
          : typeId;

    for (const def of this.getAllDefinitions().values()) {
      if (def.blockId && def.blockId === normalizedId) {
        // For vanilla water/lava, only pump full source blocks (liquid_depth === 0)
        if (normalizedId === "minecraft:water" || normalizedId === "minecraft:lava") {
          try {
            const depth = block.permutation?.getState("liquid_depth");
            if (typeof depth === "number" && depth !== 0) return null;
          } catch {
            // If state absent, allow
          }
        }
        return def;
      }
    }

    // Support custom add-on fluid blocks tagged with `fluid` or `rs:fluid`
    try {
      if (block.hasTag?.("fluid") || block.hasTag?.("rs:fluid")) {
        return {
          id: typeId,
          name: prettyId(typeId),
          blockId: typeId,
          bucketItemId: `${typeId}_bucket`,
          emptyContainerId: "minecraft:bucket",
          mbPerBucket: MB_PER_BUCKET,
        };
      }
    } catch {
      // Ignore tag lookup failures
    }

    return null;
  }
}
