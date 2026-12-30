/**
 * Vanilla-crafter recipe probe — fallback resolver for crafting matrices our
 * own recipe tables don't know. Briefly places a real minecraft:crafter below
 * the world, fills its container with the matrix, pulses it, and reads the
 * item entity it ejects. Inspired by GamingWithVisi's RS port (MIT).
 */
import { system, ItemStack } from "@minecraft/server";

// Resolved matrix -> { outputTypeId, outputCount } | null. Misses are cached
// too — a failed probe is 40 ticks of world edits, never run twice per matrix.
const CACHE = new Map();
let busy = false;

function blockAt(dimension, pos) {
  try {
    const b = dimension.getBlock(pos);
    return b && b.isValid ? b : null;
  } catch {
    return null;
  }
}

/**
 * Probe a real vanilla crafter for the recipe matching a 9-slot matrix.
 * @param {import("@minecraft/server").Dimension} dimension
 * @param {{x:number,y:number,z:number}} anchor any location — used for x/z
 * @param {Array<string|null>} matrix9
 * @returns {Promise<{outputTypeId:string,outputCount:number}|null>}
 */
export async function probeVanillaRecipe(dimension, anchor, matrix9) {
  if (!matrix9.some(Boolean)) return null;
  const key = matrix9.map((s) => s || "-").join("|");
  if (CACHE.has(key)) return CACHE.get(key);
  if (busy) return null;
  busy = true;

  const dim = dimension;
  const y = dim.id === "minecraft:overworld" ? -63 : 4;
  const x = Math.floor(anchor.x);
  const z = Math.floor(anchor.z);
  const spots = [
    { x, y, z },
    { x: x + 1, y, z },
    { x, y: y + 1, z },
  ];
  const originals = spots.map((p) => blockAt(dim, p)?.typeId ?? "minecraft:air");
  let result = null;

  try {
    const spot = blockAt(dim, spots[0]);
    if (!spot) return null;
    spot.setType("minecraft:crafter");
    try {
      spot.setPermutation(spot.permutation.withState("orientation", "up_east"));
    } catch {
      // Orientation state names vary by version — default still fires upward
    }
    blockAt(dim, spots[1])?.setType("minecraft:air");
    blockAt(dim, spots[2])?.setType("minecraft:air");

    const container = spot.getComponent("inventory")?.container;
    if (!container) return null;
    for (let i = 0; i < 9; i++) {
      const id = matrix9[i];
      if (!id) continue;
      try {
        container.setItem(i, new ItemStack(id, 1));
      } catch {
        // Item id the engine can't instantiate — matrix can't resolve
        return null;
      }
    }

    // Rising redstone edge fires the crafter; it ejects the output above.
    for (let t = 0; t < 40 && !result; t++) {
      blockAt(dim, spots[1])?.setType(t % 2 === 0 ? "minecraft:redstone_block" : "minecraft:air");
      await new Promise((r) => system.runTimeout(r, 1));
      let ejected;
      try {
        [ejected] = dim.getEntities({
          type: "minecraft:item",
          location: { x: x + 0.5, y: y + 1, z: z + 0.5 },
          maxDistance: 2,
        });
      } catch {
        continue;
      }
      if (ejected?.isValid) {
        const stack = ejected.getComponent("item")?.itemStack;
        ejected.remove();
        if (stack) result = { outputTypeId: stack.typeId, outputCount: stack.amount };
      }
    }
  } finally {
    spots.forEach((p, i) => {
      const b = blockAt(dim, p);
      if (b && b.typeId !== originals[i]) {
        try {
          b.setType(originals[i]);
        } catch {
          // Chunk unloaded mid-probe — best effort
        }
      }
    });
    busy = false;
  }

  CACHE.set(key, result);
  return result;
}
