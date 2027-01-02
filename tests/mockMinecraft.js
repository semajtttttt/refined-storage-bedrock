/**
 * Lightweight, faithful mock of Minecraft Bedrock @minecraft/server primitives
 * for automated unit testing under Node.js.
 */

export class MockItemStack {
  /** Item stack: typeId + amount; disks/buckets/tools stack to 1. */
  constructor(typeId, amount = 1, maxAmount = 64) {
    this.typeId = typeId;
    this.amount = amount;
    this.maxAmount = typeId.includes("disk") || typeId.includes("bucket") || typeId === "rs:wrench" ? 1 : maxAmount;
    this.nameTag = undefined;
    this.lockMode = "none";
    this.keepOnDeath = false;
    this._lore = [];
    this._canPlaceOn = [];
    this._canDestroy = [];
    this._props = new Map();
    this._durability = { damage: 0, maxDurability: 500 };
    this._enchants = [];
  }

  /** Copy of the stack's lore lines. */
  getLore() {
    return [...this._lore];
  }
  /** Replace the lore line list. */
  setLore(lines) {
    this._lore = [...lines];
  }
  /** Adventure-mode placement whitelist. */
  getCanPlaceOn() {
    return [...this._canPlaceOn];
  }
  /** Set the placement whitelist. */
  setCanPlaceOn(list) {
    this._canPlaceOn = [...list];
  }
  /** Adventure-mode break whitelist. */
  getCanDestroy() {
    return [...this._canDestroy];
  }
  /** Set the break whitelist. */
  setCanDestroy(list) {
    this._canDestroy = [...list];
  }
  /** All dynamic-property keys on the stack. */
  getDynamicPropertyIds() {
    return Array.from(this._props.keys());
  }
  /** Read a dynamic property (undefined if unset). */
  getDynamicProperty(id) {
    return this._props.get(id);
  }
  /** Write a dynamic property; undefined deletes it. */
  setDynamicProperty(id, val) {
    if (val === undefined) this._props.delete(id);
    else this._props.set(id, val);
  }

  /** durability + enchantable components; undefined otherwise. */
  getComponent(id) {
    if (id === "minecraft:durability") return this._durability;
    if (id === "minecraft:enchantable") {
      return {
        getEnchantments: () => this._enchants.map((e) => ({ ...e })),
        addEnchantment: (e) => {
          this._enchants.push({ type: typeof e.type === "string" ? { id: e.type } : e.type, level: e.level });
        },
      };
    }
    return undefined;
  }

  /** Deep copy preserving props/lore/enchants/durability. */
  clone() {
    const c = new MockItemStack(this.typeId, this.amount, this.maxAmount);
    c.nameTag = this.nameTag;
    c.lockMode = this.lockMode;
    c.keepOnDeath = this.keepOnDeath;
    c._lore = [...this._lore];
    c._canPlaceOn = [...this._canPlaceOn];
    c._canDestroy = [...this._canDestroy];
    c._props = new Map(this._props);
    c._durability = { ...this._durability };
    c._enchants = this._enchants.map((e) => ({ ...e }));
    return c;
  }
}

export class MockContainer {
  /** Fixed-size slot container, all slots empty. */
  constructor(size = 27) {
    this.size = size;
    this.slots = Array(size).fill(null);
  }

  /** ItemStack at `slot`, or undefined when empty. */
  getItem(slot) {
    return this.slots[slot] || undefined;
  }

  /** Write/clear a slot (undefined clears). */
  setItem(slot, item) {
    this.slots[slot] = item || null;
  }

  /** Merge into matching stacks then empty slots; returns leftover. */
  addItem(stack) {
    let remaining = stack.amount;
    // Try stacking with identical typeId & no differing props
    for (let i = 0; i < this.size && remaining > 0; i++) {
      const cur = this.slots[i];
      if (cur && cur.typeId === stack.typeId && cur.amount < cur.maxAmount && cur.nameTag === stack.nameTag) {
        const add = Math.min(remaining, cur.maxAmount - cur.amount);
        cur.amount += add;
        remaining -= add;
      }
    }
    // Empty slots
    for (let i = 0; i < this.size && remaining > 0; i++) {
      if (!this.slots[i]) {
        const put = Math.min(remaining, stack.maxAmount);
        const clone = stack.clone();
        clone.amount = put;
        this.slots[i] = clone;
        remaining -= put;
      }
    }
    if (remaining <= 0) return undefined;
    const leftover = stack.clone();
    leftover.amount = remaining;
    return leftover;
  }
}

export class MockBlock {
  /** World block: typeId, block states, tags, optional container. */
  constructor(typeId, location, opts = {}) {
    this.typeId = typeId;
    this.location = { ...location };
    this._states = { ...(opts.states || {}) };
    this._tags = new Set(opts.tags || []);
    this._container = opts.container || null;
    this.permutation = {
      getState: (name) => this._states[name],
    };
  }

  /** Replace the block type; drops any container. */
  setType(newTypeId) {
    this.typeId = newTypeId;
    this._container = null;
  }

  /** True if the block carries this tag. */
  hasTag(tag) {
    return this._tags.has(tag);
  }

  /** Component lookup: inventory/durability/enchantable where supported. */
  getComponent(id) {
    if (id === "minecraft:inventory" && this._container) {
      return { container: this._container };
    }
    return undefined;
  }
}

let nextEntityId = 1;

export class MockEntity {
  /** World entity: id, typeId, location, optional inventory. */
  constructor(typeId, location, container = null) {
    this.id = `entity_${nextEntityId++}`;
    this.typeId = typeId;
    this.location = { ...location };
    this._container = container;
    this.nameTag = "";
    this._props = new Map();
    this._removed = false;
  }

  /** Read a dynamic property (undefined if unset). */
  getDynamicProperty(id) {
    return this._props.get(id);
  }

  /** Write a dynamic property; undefined deletes it. */
  setDynamicProperty(id, val) {
    if (val === undefined) this._props.delete(id);
    else this._props.set(id, val);
  }

  /** Despawn flag — queries filter removed entities. */
  remove() {
    this._removed = true;
  }

  /** Move the entity to a new location. */
  teleport(loc) {
    this.location = { x: loc.x, y: loc.y, z: loc.z };
  }

  /** Component lookup: inventory/durability/enchantable where supported. */
  getComponent(id) {
    if (id === "minecraft:inventory" && this._container) {
      return { container: this._container };
    }
    return undefined;
  }
}

export class MockPlayer extends MockEntity {
  /** Player: 36-slot inventory, message log, cursor slot. */
  constructor(location, container = null) {
    super("minecraft:player", location, container || new MockContainer(36));
    this.messages = [];
    this.cursorInventory = {
      item: undefined,
      clear() { this.item = undefined; },
    };
  }
  /** Record a chat message for assertions. */
  sendMessage(msg) {
    this.messages.push(msg);
  }
}

export class MockDimension {
  /** Dimension: block map + entity list + dropped-item sink. */
  constructor(id = "minecraft:overworld") {
    this.id = id;
    this.blocks = new Map();
    this.entities = [];
    this.droppedItems = [];
  }

  /** Live players, optionally within maxDistance of a location. */
  getPlayers(opts = {}) {
    return this.entities.filter((e) => {
      if (e._removed || e.typeId !== "minecraft:player") return false;
      if (opts.location && typeof opts.maxDistance === "number") {
        const dx = e.location.x - opts.location.x;
        const dy = e.location.y - opts.location.y;
        const dz = e.location.z - opts.location.z;
        if (Math.hypot(dx, dy, dz) > opts.maxDistance) return false;
      }
      return true;
    });
  }

  /** 'x,y,z' block-position key for the block map. */
  _key(loc) {
    return `${Math.floor(loc.x)},${Math.floor(loc.y)},${Math.floor(loc.z)}`;
  }

  /** Place a block (creating the MockBlock) and return it. */
  setBlock(loc, typeId, opts = {}) {
    const b = new MockBlock(typeId, loc, opts);
    b.dimension = this;
    this.blocks.set(this._key(loc), b);
    return b;
  }

  /** Block at loc; air block when nothing was placed. */
  getBlock(loc) {
    const b = this.blocks.get(this._key(loc)) || new MockBlock("minecraft:air", loc);
    b.dimension = this;
    return b;
  }

  /** Spawn by type id (auto container) or adopt a prebuilt entity. */
  spawnEntity(entityOrType, loc = null) {
    if (typeof entityOrType === "string") {
      const size =
        entityOrType === "rs:grid_ui" ||
        entityOrType === "rs:fluid_grid_ui" ||
        entityOrType === "rs:crafting_grid_ui" ||
        entityOrType === "rs:manager_ui" ||
        entityOrType === "rs:monitor_ui"
          ? 255
          : entityOrType === "rs:disk_drive_ui"
            ? 9
            : 54;
      const e = new MockEntity(entityOrType, loc || { x: 0, y: 0, z: 0 }, new MockContainer(size));
      this.entities.push(e);
      return e;
    }
    this.entities.push(entityOrType);
    return entityOrType;
  }

  /** Record a dropped item at loc. */
  spawnItem(item, loc) {
    this.droppedItems.push({ item, loc });
  }

  /** Live entities filtered by type and/or distance. */
  getEntities(opts = {}) {
    return this.entities.filter((e) => {
      if (e._removed) return false;
      if (opts.type && e.typeId !== opts.type) return false;
      if (opts.location && typeof opts.maxDistance === "number") {
        const dx = e.location.x - opts.location.x;
        const dy = e.location.y - opts.location.y;
        const dz = e.location.z - opts.location.z;
        if (Math.hypot(dx, dy, dz) > opts.maxDistance) return false;
      }
      return true;
    });
  }

  /** Live entities whose block position equals loc. */
  getEntitiesAtBlockLocation(loc) {
    const k = this._key(loc);
    return this.entities.filter((e) => !e._removed && this._key(e.location) === k);
  }
}

export class MockWorldBackend {
  /** World dynamic-property backend (Map). */
  constructor() {
    this.props = new Map();
  }
  /** Read a dynamic property (undefined if unset). */
  getDynamicProperty(id) {
    return this.props.get(id);
  }
  /** Write a dynamic property; undefined deletes it. */
  setDynamicProperty(id, val) {
    if (val === undefined) this.props.delete(id);
    else this.props.set(id, val);
  }
}
