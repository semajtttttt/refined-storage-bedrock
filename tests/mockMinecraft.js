/**
 * Lightweight, faithful mock of Minecraft Bedrock @minecraft/server primitives
 * for automated unit testing under Node.js.
 */

export class MockItemStack {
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

  getLore() {
    return [...this._lore];
  }
  setLore(lines) {
    this._lore = [...lines];
  }
  getCanPlaceOn() {
    return [...this._canPlaceOn];
  }
  setCanPlaceOn(list) {
    this._canPlaceOn = [...list];
  }
  getCanDestroy() {
    return [...this._canDestroy];
  }
  setCanDestroy(list) {
    this._canDestroy = [...list];
  }
  getDynamicPropertyIds() {
    return Array.from(this._props.keys());
  }
  getDynamicProperty(id) {
    return this._props.get(id);
  }
  setDynamicProperty(id, val) {
    if (val === undefined) this._props.delete(id);
    else this._props.set(id, val);
  }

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
  constructor(size = 27) {
    this.size = size;
    this.slots = Array(size).fill(null);
  }

  getItem(slot) {
    return this.slots[slot] || undefined;
  }

  setItem(slot, item) {
    this.slots[slot] = item || null;
  }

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

  setType(newTypeId) {
    this.typeId = newTypeId;
    this._container = null;
  }

  hasTag(tag) {
    return this._tags.has(tag);
  }

  getComponent(id) {
    if (id === "minecraft:inventory" && this._container) {
      return { container: this._container };
    }
    return undefined;
  }
}

let nextEntityId = 1;

export class MockEntity {
  constructor(typeId, location, container = null) {
    this.id = `entity_${nextEntityId++}`;
    this.typeId = typeId;
    this.location = { ...location };
    this._container = container;
    this.nameTag = "";
    this._props = new Map();
    this._removed = false;
  }

  getDynamicProperty(id) {
    return this._props.get(id);
  }

  setDynamicProperty(id, val) {
    if (val === undefined) this._props.delete(id);
    else this._props.set(id, val);
  }

  remove() {
    this._removed = true;
  }

  teleport(loc) {
    this.location = { x: loc.x, y: loc.y, z: loc.z };
  }

  getComponent(id) {
    if (id === "minecraft:inventory" && this._container) {
      return { container: this._container };
    }
    return undefined;
  }
}

export class MockPlayer extends MockEntity {
  constructor(location, container = null) {
    super("minecraft:player", location, container || new MockContainer(36));
    this.messages = [];
    this.cursorInventory = {
      item: undefined,
      clear() { this.item = undefined; },
    };
  }
  sendMessage(msg) {
    this.messages.push(msg);
  }
}

export class MockDimension {
  constructor(id = "minecraft:overworld") {
    this.id = id;
    this.blocks = new Map();
    this.entities = [];
    this.droppedItems = [];
  }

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

  _key(loc) {
    return `${Math.floor(loc.x)},${Math.floor(loc.y)},${Math.floor(loc.z)}`;
  }

  setBlock(loc, typeId, opts = {}) {
    const b = new MockBlock(typeId, loc, opts);
    this.blocks.set(this._key(loc), b);
    return b;
  }

  getBlock(loc) {
    return this.blocks.get(this._key(loc)) || new MockBlock("minecraft:air", loc);
  }

  spawnEntity(entityOrType, loc = null) {
    if (typeof entityOrType === "string") {
      const size = entityOrType === "rs:disk_drive_ui" ? 9 : 54;
      const e = new MockEntity(entityOrType, loc || { x: 0, y: 0, z: 0 }, new MockContainer(size));
      this.entities.push(e);
      return e;
    }
    this.entities.push(entityOrType);
    return entityOrType;
  }

  spawnItem(item, loc) {
    this.droppedItems.push({ item, loc });
  }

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

  getEntitiesAtBlockLocation(loc) {
    const k = this._key(loc);
    return this.entities.filter((e) => !e._removed && this._key(e.location) === k);
  }
}

export class MockWorldBackend {
  constructor() {
    this.props = new Map();
  }
  getDynamicProperty(id) {
    return this.props.get(id);
  }
  setDynamicProperty(id, val) {
    if (val === undefined) this.props.delete(id);
    else this.props.set(id, val);
  }
}
