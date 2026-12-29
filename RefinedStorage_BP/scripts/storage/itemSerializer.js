/**
 * Cross-addon ItemStack serializer & deserializer.
 * Preserves vanilla AND custom add-on item metadata: typeId, nameTag, lore,
 * durability, enchantments, lockMode, keepOnDeath, canPlaceOn, canDestroy,
 * and arbitrary item dynamic properties.
 */

/** Run fn() tolerating API calls that throw on some stack kinds. */
function safeCall(fn, fallback = undefined) {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

/**
 * Extract a plain JSON-serializable descriptor from a Bedrock ItemStack (excluding stack amount).
 */
/** ItemStack -> plain-data descriptor {typeId, amount, nameTag, lore, *  * dynamicProps, enchantments, durability} safe for dynamic-property storage. */
export function serializeItem(itemStack) {
  const data = {
    typeId: itemStack.typeId,
  };

  if (itemStack.nameTag) {
    data.nameTag = itemStack.nameTag;
  }

  const lore = safeCall(() => itemStack.getLore(), []);
  if (Array.isArray(lore) && lore.length > 0) {
    data.lore = lore;
  }

  const durabilityComp = safeCall(() => itemStack.getComponent("minecraft:durability"));
  if (durabilityComp && typeof durabilityComp.damage === "number" && durabilityComp.damage > 0) {
    data.damage = durabilityComp.damage;
  }

  const enchantComp = safeCall(() => itemStack.getComponent("minecraft:enchantable"));
  if (enchantComp) {
    const enchants = safeCall(() => enchantComp.getEnchantments(), []);
    if (Array.isArray(enchants) && enchants.length > 0) {
      data.enchantments = enchants
        .map((e) => ({
          id: typeof e.type === "string" ? e.type : e.type?.id,
          level: e.level,
        }))
        .filter((e) => e.id)
        .sort((a, b) => a.id.localeCompare(b.id));
    }
  }

  if (itemStack.lockMode && itemStack.lockMode !== "none") {
    data.lockMode = itemStack.lockMode;
  }
  if (itemStack.keepOnDeath) {
    data.keepOnDeath = true;
  }

  const canPlaceOn = safeCall(() => itemStack.getCanPlaceOn(), []);
  if (Array.isArray(canPlaceOn) && canPlaceOn.length > 0) {
    data.canPlaceOn = [...canPlaceOn].sort();
  }

  const canDestroy = safeCall(() => itemStack.getCanDestroy(), []);
  if (Array.isArray(canDestroy) && canDestroy.length > 0) {
    data.canDestroy = [...canDestroy].sort();
  }

  // Preserve custom add-on item dynamic properties
  const propIds = safeCall(() => itemStack.getDynamicPropertyIds(), []);
  if (Array.isArray(propIds) && propIds.length > 0) {
    const props = {};
    for (const pid of [...propIds].sort()) {
      const val = safeCall(() => itemStack.getDynamicProperty(pid));
      if (val !== undefined) {
        props[pid] = val;
      }
    }
    if (Object.keys(props).length > 0) {
      data.dynamicProperties = props;
    }
  }

  return data;
}

/**
 * Deterministic signature key for stacking identical items inside Refined Storage disks.
 */
/** Stable identity string for matching — same item+enchant+lore+props *  * = same sig, regardless of amount. Drives dedup in listItems. */
export function getItemSignature(serialized) {
  return JSON.stringify(serialized);
}

/**
 * Reconstruct a Bedrock ItemStack from a serialized descriptor and desired stack count.
 * @param {object} serialized
 * @param {number} amount
 * @param {Function} ItemStackCtor Bedrock ItemStack constructor
 * @param {object} [EnchantmentTypesObj] Optional EnchantmentTypes registry
 */
/** Descriptor -> live ItemStack (with graceful fallbacks). */
export function deserializeItem(serialized, amount, ItemStackCtor, EnchantmentTypesObj = null) {
  const stack = new ItemStackCtor(serialized.typeId, amount);

  if (serialized.nameTag) {
    stack.nameTag = serialized.nameTag;
  }
  if (Array.isArray(serialized.lore) && serialized.lore.length > 0) {
    safeCall(() => stack.setLore(serialized.lore));
  }
  if (typeof serialized.damage === "number" && serialized.damage > 0) {
    const dur = safeCall(() => stack.getComponent("minecraft:durability"));
    if (dur) {
      safeCall(() => {
        dur.damage = Math.min(serialized.damage, dur.maxDurability ?? serialized.damage);
      });
    }
  }
  if (Array.isArray(serialized.enchantments) && serialized.enchantments.length > 0) {
    const ench = safeCall(() => stack.getComponent("minecraft:enchantable"));
    if (ench) {
      for (const e of serialized.enchantments) {
        const typeObj = EnchantmentTypesObj ? EnchantmentTypesObj.get(e.id) : e.id;
        if (typeObj) {
          safeCall(() => ench.addEnchantment({ type: typeObj, level: e.level }));
        }
      }
    }
  }
  if (serialized.lockMode) {
    safeCall(() => {
      stack.lockMode = serialized.lockMode;
    });
  }
  if (serialized.keepOnDeath) {
    safeCall(() => {
      stack.keepOnDeath = true;
    });
  }
  if (Array.isArray(serialized.canPlaceOn)) {
    safeCall(() => stack.setCanPlaceOn(serialized.canPlaceOn));
  }
  if (Array.isArray(serialized.canDestroy)) {
    safeCall(() => stack.setCanDestroy(serialized.canDestroy));
  }
  if (serialized.dynamicProperties) {
    for (const [k, v] of Object.entries(serialized.dynamicProperties)) {
      safeCall(() => stack.setDynamicProperty(k, v));
    }
  }

  return stack;
}

/**
 * Split a total quantity into valid ItemStacks respecting stack.maxAmount.
 */
/** Materialize an {item, count} table into stacked ItemStacks. */
export function buildItemStacks(serialized, totalAmount, ItemStackCtor, EnchantmentTypesObj = null) {
  if (totalAmount <= 0) return [];
  const probe = deserializeItem(serialized, 1, ItemStackCtor, EnchantmentTypesObj);
  const maxStack = Math.max(1, probe.maxAmount || 64);

  const stacks = [];
  let remaining = totalAmount;
  while (remaining > 0) {
    const take = Math.min(remaining, maxStack);
    stacks.push(
      take === 1 && stacks.length === 0
        ? probe
        : deserializeItem(serialized, take, ItemStackCtor, EnchantmentTypesObj)
    );
    remaining -= take;
  }
  return stacks;
}
