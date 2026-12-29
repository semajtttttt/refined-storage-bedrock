import test from "node:test";
import assert from "node:assert/strict";

import { ChunkedStore } from "../RefinedStorage_BP/scripts/storage/persistence.js";
import { DiskManager } from "../RefinedStorage_BP/scripts/storage/diskManager.js";
import { FluidRegistry } from "../RefinedStorage_BP/scripts/storage/fluidManager.js";
import { discoverNetwork } from "../RefinedStorage_BP/scripts/network/networkGraph.js";
import { NetworkManager } from "../RefinedStorage_BP/scripts/network/networkManager.js";
import { InventoryAdapter } from "../RefinedStorage_BP/scripts/devices/inventoryAdapter.js";
import { DeviceRegistry } from "../RefinedStorage_BP/scripts/devices/deviceRegistry.js";
import { LiveContainerEngine } from "../RefinedStorage_BP/scripts/ui/liveContainerEngine.js";
import { RS_BLOCKS, posKey } from "../RefinedStorage_BP/scripts/config.js";
import {
  MockContainer,
  MockDimension,
  MockEntity,
  MockItemStack,
  MockPlayer,
  MockWorldBackend,
} from "./mockMinecraft.js";

function createEnv() {
  const backend = new MockWorldBackend();
  const store = new ChunkedStore(backend, 128);
  const diskManager = new DiskManager(store);
  const fluidRegistry = new FluidRegistry(store);
  const inventoryAdapter = new InventoryAdapter();
  const deviceRegistry = new DeviceRegistry(store);
  const networkManager = new NetworkManager(store, diskManager, inventoryAdapter, deviceRegistry);
  const dim = new MockDimension("minecraft:overworld");
  return { store, diskManager, fluidRegistry, networkManager, deviceRegistry, dim };
}

function mountDisk(env, driveLoc, diskTypeId) {
  const diskItem = new MockItemStack(diskTypeId, 1);
  const identity = env.diskManager.ensureDiskIdentity(diskItem);
  const driveKey = posKey(env.dim.id, driveLoc);
  const slots = env.networkManager.getDriveSlots(driveKey);
  const emptyIdx = slots.findIndex((s) => s === null);
  slots[emptyIdx] = { diskId: identity.diskId, typeId: identity.typeId };
  env.networkManager.saveDriveSlots(driveKey, slots);
}

function makeEngine(env) {
  return new LiveContainerEngine({
    store: env.store,
    networkManager: env.networkManager,
    diskManager: env.diskManager,
    fluidRegistry: env.fluidRegistry,
    ItemStack: MockItemStack,
    EnchantmentTypes: null,
  });
}

function makeTerminal(dim, pos, entityType) {
  const size = entityType === "rs:crafting_grid_ui" || entityType === "rs:pattern_terminal_ui" ? 104 : 64;
  const e = new MockEntity(entityType, { x: pos.x + 0.5, y: pos.y + 0.5, z: pos.z + 0.5 }, new MockContainer(size));
  dim.entities.push(e);
  return e;
}

const inv = (e) => e.getComponent("minecraft:inventory").container;

test("LiveContainerEngine: deposits absorb, display is fake, takes withdraw real items", () => {
  const env = createEnv();
  const { dim, networkManager } = env;
  dim.setBlock({ x: 0, y: 64, z: 0 }, RS_BLOCKS.CONTROLLER);
  dim.setBlock({ x: 1, y: 64, z: 0 }, RS_BLOCKS.DISK_DRIVE);
  mountDisk(env, { x: 1, y: 64, z: 0 }, "rs:64k_storage_disk");
  const gridPos = { x: 2, y: 64, z: 0 };
  dim.setBlock(gridPos, RS_BLOCKS.GRID);

  const net = discoverNetwork(dim, gridPos);
  assert.equal(net.active, true);
  networkManager.insertItemStack(net, dim, new MockItemStack("minecraft:iron_ingot", 20), 20, MockItemStack);

  const engine = makeEngine(env);
  const entity = makeTerminal(dim, gridPos, "rs:grid_ui");
  const c = inv(entity);
  const player = new MockPlayer({ x: 2.5, y: 64.5, z: 2.5 });
  dim.entities.push(player);

  // Scan 1: display stack materializes as a marked fake.
  engine.scanEntity(entity, dim);
  const disp = c.getItem(0);
  assert.equal(disp?.typeId, "minecraft:iron_ingot");
  assert.equal(disp.amount, 20);
  assert.ok(engine._isDisplayItem(disp), "display stack must carry the hidden marker");

  // Deposit: a real item placed in an empty display slot is absorbed.
  c.setItem(5, new MockItemStack("minecraft:cobblestone", 12));
  engine.scanEntity(entity, dim);
  assert.equal(c.getItem(5), undefined, "deposit cleared from slot");
  const stored = networkManager.listItems(net, dim);
  assert.equal(stored.find((e) => e.item.typeId === "minecraft:cobblestone")?.count, 12);

  // Deposit re-rendered as a display stack.
  assert.equal(c.getItem(1)?.typeId, "minecraft:cobblestone");
  assert.ok(engine._isDisplayItem(c.getItem(1)));

  // Take: the client grabs the display stack onto the cursor.
  player.cursorInventory.item = c.getItem(0);
  c.setItem(0, undefined);
  engine.scanEntity(entity, dim);
  const ironLeft = networkManager.listItems(net, dim).find((e) => e.item.typeId === "minecraft:iron_ingot");
  assert.equal(ironLeft, undefined, "all 20 iron withdrawn (stackSize 64 > 20)");
  // The cursor stack was stripped of its display marker -> real item.
  assert.equal(player.cursorInventory.item?.typeId, "minecraft:iron_ingot");
  assert.equal(player.cursorInventory.item?.amount, 20);
  assert.equal(engine._isDisplayItem(player.cursorInventory.item), false);

  // Put-back: the stack is returned to a grid slot -> re-credited, not eaten.
  c.setItem(0, player.cursorInventory.item);
  player.cursorInventory.clear();
  engine.scanEntity(entity, dim);
  const ironBack = networkManager.listItems(net, dim).find((e) => e.item.typeId === "minecraft:iron_ingot");
  assert.equal(ironBack?.count, 20, "put-back must re-credit the network");

  // Fallback path: a still-display-marked stack lands in a slot. With a
  // pending take recorded it must be deposited, not purged as a ghost.
  player.cursorInventory.item = c.getItem(0);
  const markedCopy = player.cursorInventory.item.clone();
  c.setItem(0, undefined);
  engine.scanEntity(entity, dim);
  assert.equal(networkManager.listItems(net, dim).find((e) => e.item.typeId === "minecraft:iron_ingot"), undefined);
  c.setItem(5, markedCopy); // still display-marked: cursor-strip-failed path
  engine.scanEntity(entity, dim);
  const ironBack2 = networkManager.listItems(net, dim).find((e) => e.item.typeId === "minecraft:iron_ingot");
  assert.equal(ironBack2?.count, 20, "display-marked put-back must be credited");
});

test("LiveContainerEngine: multiplayer take/put-back and no phantom re-credit", () => {
  const env = createEnv();
  const { dim, networkManager } = env;
  dim.setBlock({ x: 0, y: 64, z: 0 }, RS_BLOCKS.CONTROLLER);
  dim.setBlock({ x: 1, y: 64, z: 0 }, RS_BLOCKS.DISK_DRIVE);
  mountDisk(env, { x: 1, y: 64, z: 0 }, "rs:64k_storage_disk");
  const gridPos = { x: 2, y: 64, z: 0 };
  dim.setBlock(gridPos, RS_BLOCKS.GRID);

  const net = discoverNetwork(dim, gridPos);
  networkManager.insertItemStack(net, dim, new MockItemStack("minecraft:diamond", 30), 30, MockItemStack);

  const engine = makeEngine(env);
  const entity = makeTerminal(dim, gridPos, "rs:grid_ui");
  const c = inv(entity);
  // The bystander is CLOSER than the grabber — cleaning must find both.
  const bystander = new MockPlayer({ x: 2.5, y: 64.5, z: 0.6 });
  const grabber = new MockPlayer({ x: 2.5, y: 64.5, z: 5.5 });
  dim.entities.push(bystander, grabber);

  engine.scanEntity(entity, dim);
  const disp = c.getItem(0);
  assert.ok(engine._isDisplayItem(disp));

  // Grabber (not nearest) takes the stack — their cursor must still be cleaned.
  grabber.cursorInventory.item = disp;
  c.setItem(0, undefined);
  engine.scanEntity(entity, dim);
  assert.equal(engine._isDisplayItem(grabber.cursorInventory.item), false);
  assert.equal(grabber.cursorInventory.item?.amount, 30);

  // Grabber moves it to their inventory — cursor empty. Further scans must NOT
  // credit the engine's re-rendered display as a phantom "return" (dupe).
  grabber.cursorInventory.clear();
  engine.scanEntity(entity, dim);
  engine.scanEntity(entity, dim);
  const diamond = () =>
    networkManager.listItems(net, dim).find((e) => e.item.typeId === "minecraft:diamond")?.count || 0;
  assert.equal(diamond(), 0, "re-rendered display must not be credited");

  // A still-marked put-back into a DIFFERENT slot re-credits exactly once.
  const markedCopy = disp.clone();
  c.setItem(9, markedCopy);
  engine.scanEntity(entity, dim);
  assert.equal(diamond(), 30, "marked put-back must credit once");
});

test("LiveContainerEngine: crafting grid crafts and auto-refills from network", () => {
  const env = createEnv();
  const { dim, networkManager } = env;
  dim.setBlock({ x: 0, y: 64, z: 0 }, RS_BLOCKS.CONTROLLER);
  dim.setBlock({ x: 1, y: 64, z: 0 }, RS_BLOCKS.DISK_DRIVE);
  mountDisk(env, { x: 1, y: 64, z: 0 }, "rs:64k_storage_disk");
  const gridPos = { x: 2, y: 64, z: 0 };
  dim.setBlock(gridPos, RS_BLOCKS.CRAFTING_GRID);

  const net = discoverNetwork(dim, gridPos);
  // machine_casing recipe: ring of 8 quartz_enriched_iron + stone center
  networkManager.insertItemStack(net, dim, new MockItemStack("rs:quartz_enriched_iron", 20), 20, MockItemStack);
  networkManager.insertItemStack(net, dim, new MockItemStack("minecraft:stone", 5), 5, MockItemStack);

  const engine = makeEngine(env);
  const entity = makeTerminal(dim, gridPos, "rs:crafting_grid_ui");
  const c = inv(entity);
  const player = new MockPlayer({ x: 2.5, y: 64.5, z: 2.5 });
  dim.entities.push(player);

  // The shift-click guard reads the PREVIOUS scan's cursor state, so the
  // cursor must already be busy during the scan before items appear.
  player.cursorInventory.item = new MockItemStack("minecraft:stick", 1);
  engine.scanEntity(entity, dim);
  // matrix slots are 81..89, output 90
  const ring = [0, 1, 2, 3, 5, 6, 7, 8];
  for (const i of ring) c.setItem(81 + i, new MockItemStack("rs:quartz_enriched_iron", 1));
  c.setItem(85, new MockItemStack("minecraft:stone", 1));
  engine.scanEntity(entity, dim);
  player.cursorInventory.clear();
  assert.equal(c.getItem(90)?.typeId, "rs:machine_casing");

  // Take output -> consume + auto-refill from network
  player.cursorInventory.item = c.getItem(90);
  c.setItem(90, undefined);
  engine.scanEntity(entity, dim);
  assert.equal(c.getItem(90)?.typeId, "rs:machine_casing");
  const iron = networkManager.listItems(net, dim).find((e) => e.item.typeId === "rs:quartz_enriched_iron");
  assert.equal(iron?.count, 12);
});

test("LiveContainerEngine: stray items in hidden slots are absorbed", () => {
  const env = createEnv();
  const { dim, networkManager } = env;
  dim.setBlock({ x: 0, y: 64, z: 0 }, RS_BLOCKS.CONTROLLER);
  dim.setBlock({ x: 1, y: 64, z: 0 }, RS_BLOCKS.DISK_DRIVE);
  mountDisk(env, { x: 1, y: 64, z: 0 }, "rs:64k_storage_disk");
  const gridPos = { x: 2, y: 64, z: 0 };
  dim.setBlock(gridPos, RS_BLOCKS.GRID);

  const engine = makeEngine(env);
  const entity = makeTerminal(dim, gridPos, "rs:grid_ui");
  const c = inv(entity);
  engine.scanEntity(entity, dim);

  // Hidden index 60 (unrendered) gets a real item -> absorbed into network.
  c.setItem(60, new MockItemStack("minecraft:diamond", 3));
  engine.scanEntity(entity, dim);
  assert.equal(c.getItem(60), undefined);
  const stored = networkManager.listItems(discoverNetwork(dim, gridPos), dim);
  assert.equal(stored.find((e) => e.item.typeId === "minecraft:diamond")?.count, 3);
});

test("LiveContainerEngine: recipe-book icons fill the matrix and never reach the cursor", () => {
  const env = createEnv();
  const { dim, networkManager } = env;
  dim.setBlock({ x: 0, y: 64, z: 0 }, RS_BLOCKS.CONTROLLER);
  dim.setBlock({ x: 1, y: 64, z: 0 }, RS_BLOCKS.DISK_DRIVE);
  mountDisk(env, { x: 1, y: 64, z: 0 }, "rs:64k_storage_disk");
  const gridPos = { x: 2, y: 64, z: 0 };
  dim.setBlock(gridPos, RS_BLOCKS.CRAFTING_GRID);

  const net = discoverNetwork(dim, gridPos);
  networkManager.insertItemStack(net, dim, new MockItemStack("rs:quartz_enriched_iron", 20), 20, MockItemStack);
  networkManager.insertItemStack(net, dim, new MockItemStack("minecraft:stone", 5), 5, MockItemStack);

  const engine = makeEngine(env);
  const entity = makeTerminal(dim, gridPos, "rs:crafting_grid_ui");
  const c = inv(entity);
  const player = new MockPlayer({ x: 2.5, y: 64.5, z: 2.5 });
  dim.entities.push(player);

  engine.scanEntity(entity, dim); // first scan: controls populate
  // View switches go through the session state object (rt.state) — that's
  // what the real control-click path mutates.
  const rt = engine.runtime.get(entity.id);
  rt.state.view = "recipes";
  rt.forceRefresh = true;
  engine.scanEntity(entity, dim);

  let iconSlot = -1;
  for (let s = 0; s < 81; s++) {
    if (c.getItem(s)?.typeId === "rs:machine_casing") { iconSlot = s; break; }
  }
  assert.ok(iconSlot >= 0, "recipe book should offer machine_casing from network items");

  // Icons must survive subsequent scans — a rendered icon is not a stray.
  engine.scanEntity(entity, dim);
  assert.equal(c.getItem(iconSlot)?.typeId, "rs:machine_casing", "icon must not be purged on rescan");

  // Grab the icon: matrix fills, and the icon must NOT stay on the cursor.
  player.cursorInventory.item = c.getItem(iconSlot);
  c.setItem(iconSlot, undefined);
  engine.scanEntity(entity, dim);
  assert.equal(player.cursorInventory.item, undefined, "recipe icon must be cleared from cursor");
  assert.equal(c.getItem(85)?.typeId, "minecraft:stone", "matrix center filled from recipe");
  assert.equal(c.getItem(81)?.typeId, "rs:quartz_enriched_iron", "matrix ring filled from recipe");
});

test("LiveContainerEngine: unmaterializable recipe outputs are hidden from the book", () => {
  const env = createEnv();
  const { dim, networkManager } = env;
  dim.setBlock({ x: 0, y: 64, z: 0 }, RS_BLOCKS.CONTROLLER);
  dim.setBlock({ x: 1, y: 64, z: 0 }, RS_BLOCKS.DISK_DRIVE);
  mountDisk(env, { x: 1, y: 64, z: 0 }, "rs:64k_storage_disk");
  const gridPos = { x: 2, y: 64, z: 0 };
  dim.setBlock(gridPos, RS_BLOCKS.CRAFTING_GRID);

  const net = discoverNetwork(dim, gridPos);
  networkManager.insertItemStack(net, dim, new MockItemStack("rs:quartz_enriched_iron", 20), 20, MockItemStack);
  networkManager.insertItemStack(net, dim, new MockItemStack("minecraft:stone", 5), 5, MockItemStack);

  // ItemStack that refuses to construct for one output type.
  class FlakyStack extends MockItemStack {
    constructor(t, a) {
      if (t === "rs:machine_casing") throw new Error("no item form");
      super(t, a);
    }
  }
  const engine = new LiveContainerEngine({
    store: env.store,
    networkManager: env.networkManager,
    diskManager: env.diskManager,
    fluidRegistry: env.fluidRegistry,
    ItemStack: FlakyStack,
    EnchantmentTypes: null,
  });
  const entity = makeTerminal(dim, gridPos, "rs:crafting_grid_ui");
  const c = inv(entity);
  const player = new MockPlayer({ x: 2.5, y: 64.5, z: 2.5 });
  dim.entities.push(player);

  engine.scanEntity(entity, dim);
  // View switches go through the session state object (rt.state) — that's
  // what the real control-click path mutates.
  const rt = engine.runtime.get(entity.id);
  rt.state.view = "recipes";
  rt.forceRefresh = true;
  engine.scanEntity(entity, dim);

  // machine_casing can't be materialized -> hidden from the book entirely,
  // and nothing is left behind to get purged as a stray icon.
  assert.ok(
    !(rt.selectEntries || []).some((e) => e.recipe?.outputTypeId === "rs:machine_casing"),
    "unmaterializable recipe must not be listed"
  );
  for (let s = 0; s < 81; s++) {
    assert.ok(
      c.getItem(s)?.typeId !== "rs:machine_casing" && c.getItem(s)?.typeId !== "rs:ui_craft_arrow",
      `slot ${s} should not hold a dead icon`
    );
  }
  // Other craftable recipes still list (stone bricks/button/etc).
  assert.ok((rt.selectEntries || []).length > 0, "craftable recipes still listed");
});
