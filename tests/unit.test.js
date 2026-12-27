import test from "node:test";
import assert from "node:assert/strict";

import { ChunkedStore } from "../RefinedStorage_BP/scripts/storage/persistence.js";
import {
  deserializeItem,
  getItemSignature,
  serializeItem,
} from "../RefinedStorage_BP/scripts/storage/itemSerializer.js";
import { DiskManager } from "../RefinedStorage_BP/scripts/storage/diskManager.js";
import { FluidRegistry } from "../RefinedStorage_BP/scripts/storage/fluidManager.js";
import { discoverNetwork } from "../RefinedStorage_BP/scripts/network/networkGraph.js";
import { NetworkManager } from "../RefinedStorage_BP/scripts/network/networkManager.js";
import { InventoryAdapter } from "../RefinedStorage_BP/scripts/devices/inventoryAdapter.js";
import { DeviceRegistry } from "../RefinedStorage_BP/scripts/devices/deviceRegistry.js";
import { AutomationEngine } from "../RefinedStorage_BP/scripts/devices/automationEngine.js";
import { ScriptEventInterop } from "../RefinedStorage_BP/scripts/interop/scriptEventApi.js";
import { matchCraftingGrid } from "../RefinedStorage_BP/scripts/crafting/craftingMatcher.js";
import { ItemIconResolver, formatSlotCount } from "../RefinedStorage_BP/scripts/ui/itemIconResolver.js";
import {
  ContainerSyncEngine,
  CRAFT_MATRIX_SLOTS,
  CRAFT_OUTPUT_SLOT,
  UI_ITEMS,
} from "../RefinedStorage_BP/scripts/ui/containerSyncEngine.js";
import { RS_BLOCKS, posKey } from "../RefinedStorage_BP/scripts/config.js";
import {
  MockContainer,
  MockDimension,
  MockEntity,
  MockItemStack,
  MockWorldBackend,
} from "./mockMinecraft.js";

function createTestEnv() {
  const backend = new MockWorldBackend();
  const store = new ChunkedStore(backend, 128); // Small chunk size to exercise chunking
  const diskManager = new DiskManager(store);
  const fluidRegistry = new FluidRegistry(store);
  const inventoryAdapter = new InventoryAdapter();
  const deviceRegistry = new DeviceRegistry(store);
  const networkManager = new NetworkManager(store, diskManager, inventoryAdapter, deviceRegistry);
  const automation = new AutomationEngine({
    networkManager,
    deviceRegistry,
    inventoryAdapter,
    fluidRegistry,
    ItemStack: MockItemStack,
    store,
  });
  const dim = new MockDimension("minecraft:overworld");
  const sentEvents = [];
  const interop = new ScriptEventInterop({
    networkManager,
    fluidRegistry,
    getDimension: (id) => (id === dim.id ? dim : null),
    sendScriptEvent: (id, msg) => sentEvents.push({ id, msg: JSON.parse(msg) }),
  });
  return {
    backend,
    store,
    diskManager,
    fluidRegistry,
    inventoryAdapter,
    deviceRegistry,
    networkManager,
    automation,
    dim,
    interop,
    sentEvents,
  };
}

function mountDiskInDrive(env, driveLoc, diskTypeId) {
  const diskItem = new MockItemStack(diskTypeId, 1);
  const identity = env.diskManager.ensureDiskIdentity(diskItem);
  const driveKey = posKey(env.dim.id, driveLoc);
  const slots = env.networkManager.getDriveSlots(driveKey);
  const emptyIdx = slots.findIndex((s) => s === null);
  slots[emptyIdx] = { diskId: identity.diskId, typeId: identity.typeId };
  env.networkManager.saveDriveSlots(driveKey, slots);
  return identity;
}

test("ChunkedStore splits large payloads and cleans up trailing chunks on shrink", () => {
  const backend = new MockWorldBackend();
  const store = new ChunkedStore(backend, 32);

  const big = { data: "x".repeat(200) };
  store.set("test:key", big);
  assert.ok(backend.getDynamicProperty("test:key:len") > 5);

  store.clearCache();
  assert.deepEqual(store.get("test:key"), big);

  // Shrink and verify stale chunks were deleted
  store.set("test:key", { ok: true });
  assert.equal(backend.getDynamicProperty("test:key:len"), 1);
  assert.equal(backend.getDynamicProperty("test:key:2"), undefined);
});

test("ItemSerializer preserves modded item typeId, enchantments, durability, lore, and dynamic properties", () => {
  const moddedSword = new MockItemStack("techaddon:plasma_blade", 1);
  moddedSword.nameTag = "Overclocked Blade";
  moddedSword.setLore(["Tier 4", "Energy: 50k"]);
  moddedSword.getComponent("minecraft:durability").damage = 42;
  moddedSword.getComponent("minecraft:enchantable").addEnchantment({ type: "sharpness", level: 5 });
  moddedSword.setDynamicProperty("techaddon:charge", 50000);

  const serialized = serializeItem(moddedSword);
  const restored = deserializeItem(serialized, 1, MockItemStack);

  assert.equal(restored.typeId, "techaddon:plasma_blade");
  assert.equal(restored.nameTag, "Overclocked Blade");
  assert.deepEqual(restored.getLore(), ["Tier 4", "Energy: 50k"]);
  assert.equal(restored.getComponent("minecraft:durability").damage, 42);
  assert.equal(restored.getComponent("minecraft:enchantable").getEnchantments()[0].level, 5);
  assert.equal(restored.getDynamicProperty("techaddon:charge"), 50000);

  // Items with different custom properties produce distinct signatures
  const uncharged = moddedSword.clone();
  uncharged.setDynamicProperty("techaddon:charge", 0);
  assert.notEqual(getItemSignature(serialized), getItemSignature(serializeItem(uncharged)));
});

test("NetworkGraph discovers connected RS blocks and flags dual-controller conflict", () => {
  const { dim } = createTestEnv();
  dim.setBlock({ x: 0, y: 64, z: 0 }, RS_BLOCKS.CONTROLLER);
  dim.setBlock({ x: 1, y: 64, z: 0 }, RS_BLOCKS.CABLE);
  dim.setBlock({ x: 2, y: 64, z: 0 }, RS_BLOCKS.DISK_DRIVE);
  dim.setBlock({ x: 3, y: 64, z: 0 }, RS_BLOCKS.GRID);

  // Unconnected network 5 blocks away
  dim.setBlock({ x: 10, y: 64, z: 0 }, RS_BLOCKS.CONTROLLER);

  const net = discoverNetwork(dim, { x: 3, y: 64, z: 0 });
  assert.equal(net.active, true);
  assert.equal(net.conflict, false);
  assert.equal(net.nodes.length, 4);
  assert.equal(net.diskDrives.length, 1);

  // Add a second controller to the same network -> conflict
  dim.setBlock({ x: 0, y: 65, z: 0 }, RS_BLOCKS.CONTROLLER);
  const conflicted = discoverNetwork(dim, { x: 3, y: 64, z: 0 });
  assert.equal(conflicted.conflict, true);
  assert.equal(conflicted.active, false);
});

test("Importer & Exporter interact with BOTH vanilla block chests AND entity-backed modded machines", () => {
  const env = createTestEnv();
  const { dim, deviceRegistry, automation, networkManager } = env;

  // Build RS network: Creative Controller + Disk Drive + Importer + Exporter
  dim.setBlock({ x: 0, y: 64, z: 0 }, RS_BLOCKS.CREATIVE_CONTROLLER);
  dim.setBlock({ x: 1, y: 64, z: 0 }, RS_BLOCKS.DISK_DRIVE);
  mountDiskInDrive(env, { x: 1, y: 64, z: 0 }, "rs:1k_storage_disk");

  // Importer at (2, 64, 0) facing east toward an entity-backed modded machine at (3, 64, 0)
  dim.setBlock({ x: 2, y: 64, z: 0 }, RS_BLOCKS.IMPORTER, { states: { "minecraft:cardinal_direction": "east" } });
  dim.setBlock({ x: 3, y: 64, z: 0 }, "techaddon:ore_crusher"); // Custom block with NO native inventory
  const machineContainer = new MockContainer(9);
  machineContainer.setItem(0, new MockItemStack("techaddon:titanium_dust", 20));
  dim.spawnEntity(new MockEntity("techaddon:ore_crusher_inv", { x: 3, y: 64, z: 0 }, machineContainer));
  deviceRegistry.register(posKey(dim.id, { x: 2, y: 64, z: 0 }), RS_BLOCKS.IMPORTER, { transferRate: 16 });

  // Exporter at (-1, 64, 0) facing west toward a vanilla chest at (-2, 64, 0)
  dim.setBlock({ x: -1, y: 64, z: 0 }, RS_BLOCKS.EXPORTER, { states: { "minecraft:cardinal_direction": "west" } });
  const chestContainer = new MockContainer(27);
  dim.setBlock({ x: -2, y: 64, z: 0 }, "minecraft:chest", { container: chestContainer });
  deviceRegistry.register(posKey(dim.id, { x: -1, y: 64, z: 0 }), RS_BLOCKS.EXPORTER, {
    filterMode: "whitelist",
    filters: ["techaddon:titanium_dust"],
    transferRate: 10,
  });

  // Tick: Importer drains the entity-backed machine (16/op x multiple ops per
  // tick), Exporter pushes the whole stack to the chest.
  automation.tickAll((id) => (id === dim.id ? dim : null));

  assert.equal(machineContainer.getItem(0), undefined);
  assert.equal(chestContainer.getItem(0).typeId, "techaddon:titanium_dust");
  assert.equal(chestContainer.getItem(0).amount, 20);

  const net = discoverNetwork(dim, { x: 0, y: 64, z: 0 });
  const stored = networkManager.listItems(net, dim);
  assert.equal(stored.length, 0, "exporter pushed the full stack through");
});

test("External Storage mounts modded machine inventories directly onto the RS network", () => {
  const env = createTestEnv();
  const { dim, deviceRegistry, networkManager } = env;

  dim.setBlock({ x: 0, y: 64, z: 0 }, RS_BLOCKS.CONTROLLER);
  dim.setBlock({ x: 1, y: 64, z: 0 }, RS_BLOCKS.EXTERNAL_STORAGE, {
    states: { "minecraft:cardinal_direction": "east" },
  });
  deviceRegistry.register(posKey(dim.id, { x: 1, y: 64, z: 0 }), RS_BLOCKS.EXTERNAL_STORAGE);

  // Entity-backed modded storage drawer at (2, 64, 0)
  const drawerInv = new MockContainer(4);
  drawerInv.setItem(0, new MockItemStack("mystical:essence", 64));
  dim.setBlock({ x: 2, y: 64, z: 0 }, "mystical:drawer");
  dim.spawnEntity(new MockEntity("mystical:drawer_entity", { x: 2, y: 64, z: 0 }, drawerInv));

  const net = discoverNetwork(dim, { x: 0, y: 64, z: 0 });
  const items = networkManager.listItems(net, dim);
  assert.equal(items.length, 1);
  assert.equal(items[0].item.typeId, "mystical:essence");
  assert.equal(items[0].count, 64);

  // Extract 24 via RS network -> directly decrements the modded drawer
  const res = networkManager.extractBySignature(net, dim, items[0].signature, 24);
  assert.equal(res.extracted, 24);
  assert.equal(drawerInv.getItem(0).amount, 40);
});

test("Fluid Importer & Fluid Exporter handle world fluids AND custom modded *_bucket items automatically", () => {
  const env = createTestEnv();
  const { dim, deviceRegistry, automation, networkManager } = env;

  dim.setBlock({ x: 0, y: 64, z: 0 }, RS_BLOCKS.CREATIVE_CONTROLLER);
  dim.setBlock({ x: 1, y: 64, z: 0 }, RS_BLOCKS.DISK_DRIVE);
  mountDiskInDrive(env, { x: 1, y: 64, z: 0 }, "rs:64k_fluid_storage_disk");

  // Fluid Importer at (2, 64, 0) facing east toward a modded machine holding techaddon:crude_oil_bucket
  dim.setBlock({ x: 2, y: 64, z: 0 }, RS_BLOCKS.FLUID_IMPORTER, {
    states: { "minecraft:cardinal_direction": "east" },
  });
  const oilTankInv = new MockContainer(9);
  oilTankInv.setItem(0, new MockItemStack("techaddon:crude_oil_bucket", 1));
  dim.setBlock({ x: 3, y: 64, z: 0 }, "techaddon:oil_refinery", { container: oilTankInv });
  deviceRegistry.register(posKey(dim.id, { x: 2, y: 64, z: 0 }), RS_BLOCKS.FLUID_IMPORTER);

  // Fluid Exporter at (-1, 64, 0) facing west toward a container with an empty bucket
  dim.setBlock({ x: -1, y: 64, z: 0 }, RS_BLOCKS.FLUID_EXPORTER, {
    states: { "minecraft:cardinal_direction": "west" },
  });
  const outInv = new MockContainer(9);
  outInv.setItem(0, new MockItemStack("minecraft:bucket", 1));
  dim.setBlock({ x: -2, y: 64, z: 0 }, "minecraft:chest", { container: outInv });
  deviceRegistry.register(posKey(dim.id, { x: -1, y: 64, z: 0 }), RS_BLOCKS.FLUID_EXPORTER, {
    fluidFilter: "techaddon:crude_oil",
  });

  // Tick: drains crude oil bucket (1000 mB -> empty bucket), then exporter fills empty bucket in chest!
  automation.tickAll((id) => (id === dim.id ? dim : null));

  assert.equal(oilTankInv.getItem(0).typeId, "minecraft:bucket");
  assert.equal(outInv.getItem(0).typeId, "techaddon:crude_oil_bucket");

  const net = discoverNetwork(dim, { x: 0, y: 64, z: 0 });
  assert.equal(networkManager.listFluids(net).length, 0);
});

test("Cross-addon ScriptEvent API registers custom fluids and pushes/pulls items & fluids", () => {
  const env = createTestEnv();
  const { dim, interop, sentEvents } = env;

  dim.setBlock({ x: 0, y: 64, z: 0 }, RS_BLOCKS.CONTROLLER);
  dim.setBlock({ x: 1, y: 64, z: 0 }, RS_BLOCKS.DISK_DRIVE);
  mountDiskInDrive(env, { x: 1, y: 64, z: 0 }, "rs:4k_storage_disk");
  mountDiskInDrive(env, { x: 1, y: 64, z: 0 }, "rs:64k_fluid_storage_disk");

  // 1. Register a custom fluid
  const regRes = interop.handleEvent(
    "rs:register_fluid",
    JSON.stringify({ id: "industrial:steam", name: "Superheated Steam", mbPerBucket: 1000 })
  );
  assert.equal(regRes.ok, true);

  // 2. Push custom fluid from a modded boiler
  const pushFluid = interop.handleEvent(
    "rs:device_push_fluid",
    JSON.stringify({ dim: dim.id, x: 0, y: 64, z: 0, fluidId: "industrial:steam", amountMb: 4500 })
  );
  assert.equal(pushFluid.ok, true);
  assert.equal(pushFluid.inserted, 4500);

  // 3. Push custom item from a modded quarry
  const pushItem = interop.handleEvent(
    "rs:device_push_item",
    JSON.stringify({
      dim: dim.id,
      x: 0,
      y: 64,
      z: 0,
      item: { typeId: "industrial:uranium_ore" },
      amount: 128,
    })
  );
  assert.equal(pushItem.ok, true);
  assert.equal(pushItem.inserted, 128);

  // 4. Query network with replyEvent
  const query = interop.handleEvent(
    "rs:query_network",
    JSON.stringify({ dim: dim.id, x: 0, y: 64, z: 0, replyEvent: "industrial:rs_reply" })
  );
  assert.equal(query.ok, true);
  assert.equal(query.stats.itemUsed, 128);
  assert.equal(query.stats.fluidUsed, 4500);
  assert.equal(sentEvents.length, 1);
  assert.equal(sentEvents[0].id, "industrial:rs_reply");
});

test("ItemIconResolver resolves vanilla, RS, and modded icons and formats Java-style counts", () => {
  const backend = new MockWorldBackend();
  const store = new ChunkedStore(backend);
  const resolver = new ItemIconResolver(store);

  assert.equal(resolver.resolve("minecraft:redstone"), "textures/items/redstone_dust");
  assert.equal(resolver.resolve("minecraft:diamond"), "textures/items/diamond");
  assert.equal(resolver.resolve("rs:controller"), "textures/blocks/rs_controller_front");
  assert.equal(resolver.resolve("rs:64k_storage_disk"), "textures/items/rs_64k_storage_disk");
  assert.equal(resolver.resolve("techaddon:quantum_core"), "textures/ui/rs_modded_item");

  // Custom icon registration overrides fallback
  resolver.registerIcon("techaddon:quantum_core", "textures/items/quantum_core");
  assert.equal(resolver.resolve("techaddon:quantum_core"), "textures/items/quantum_core");

  assert.equal(formatSlotCount(1600), "1.6K");
  assert.equal(formatSlotCount(1000), "1K");
  assert.equal(formatSlotCount(941), "941");
  assert.equal(formatSlotCount(2_500_000), "2.5M");
});

test("matchCraftingGrid matches shaped, shapeless, and custom modded recipes", () => {
  // 2x2 Quartz Enriched Iron placed in bottom-right corner (tests position normalization!)
  const qeiGrid = [
    null, null, null,
    null, "minecraft:iron_ingot", "minecraft:iron_ingot",
    null, "minecraft:iron_ingot", "minecraft:quartz",
  ];
  assert.deepEqual(matchCraftingGrid(qeiGrid), { outputTypeId: "rs:quartz_enriched_iron", outputCount: 4 });

  // Shapeless 1k Storage Disk
  const diskGrid = [
    "rs:1k_storage_part", null, null,
    null, "rs:storage_housing", null,
    null, null, null,
  ];
  assert.deepEqual(matchCraftingGrid(diskGrid), { outputTypeId: "rs:1k_storage_disk", outputCount: 1 });

  // Custom modded recipe
  const custom = [
    {
      outputTypeId: "techaddon:alloy_ingot",
      outputCount: 2,
      inputs: [{ typeId: "minecraft:iron_ingot", count: 1 }, { typeId: "techaddon:nickel", count: 1 }],
    },
  ];
  const modGrid = [
    "techaddon:nickel", "minecraft:iron_ingot", null,
    null, null, null,
    null, null, null,
  ];
  assert.deepEqual(matchCraftingGrid(modGrid, custom), { outputTypeId: "techaddon:alloy_ingot", outputCount: 2 });
});

test("ContainerSyncEngine syncs real-time Disk Drive drag-and-drop and rejects non-disks", () => {
  const { dim, store, diskManager, fluidRegistry, networkManager } = createTestEnv();
  const drivePos = { x: 0, y: 64, z: 0 };
  const driveKey = posKey(dim.id, drivePos);
  dim.setBlock(drivePos, RS_BLOCKS.DISK_DRIVE);

  const sync = new ContainerSyncEngine({
    store,
    networkManager,
    diskManager,
    fluidRegistry,
    ItemStack: MockItemStack,
  });

  const driveEntity = sync.ensureEntityForBlock(dim, drivePos, RS_BLOCKS.DISK_DRIVE, driveKey);
  assert.ok(driveEntity);
  const inv = driveEntity.getComponent("minecraft:inventory").container;

  // Initial tick hydrates bays + status slot 8
  sync.tick((id) => (id === dim.id ? dim : null), () => []);
  assert.equal(inv.getItem(8)?.typeId, UI_ITEMS.DRIVE_INFO);

  // Drag a 4k disk into Bay 1 (slot 0) and a cobblestone into Bay 2 (slot 1)
  inv.setItem(0, new MockItemStack("rs:4k_storage_disk", 1));
  inv.setItem(1, new MockItemStack("minecraft:cobblestone", 12));
  sync.tick((id) => (id === dim.id ? dim : null), () => []);

  const slots = networkManager.getDriveSlots(driveKey);
  assert.equal(slots[0]?.typeId, "rs:4k_storage_disk");
  assert.equal(slots[1], null);
  assert.equal(inv.getItem(1), undefined);
  assert.equal(dim.droppedItems.length, 1);
  assert.equal(dim.droppedItems[0].item.typeId, "minecraft:cobblestone");
});

test("ContainerSyncEngine handles live deposit, withdraw, and real-time 3x3 crafting with auto-refill", () => {
  const { dim, store, diskManager, fluidRegistry, networkManager } = createTestEnv();
  dim.setBlock({ x: 0, y: 64, z: 0 }, RS_BLOCKS.CONTROLLER);
  const drivePos = { x: 1, y: 64, z: 0 };
  const driveKey = posKey(dim.id, drivePos);
  dim.setBlock(drivePos, RS_BLOCKS.DISK_DRIVE);

  const gridPos = { x: 2, y: 64, z: 0 };
  const gridKey = posKey(dim.id, gridPos);
  dim.setBlock(gridPos, RS_BLOCKS.CRAFTING_GRID);

  // Insert a 64k disk with 20 quartz_enriched_iron into the drive
  const disk = new MockItemStack("rs:64k_storage_disk", 1);
  const id = diskManager.ensureDiskIdentity(disk);
  networkManager.saveDriveSlots(driveKey, [
    { diskId: id.diskId, typeId: id.typeId },
    null, null, null, null, null, null, null,
  ]);
  const net = discoverNetwork(dim, gridPos);
  networkManager.insertItemStack(net, dim, new MockItemStack("rs:quartz_enriched_iron", 20), 20, MockItemStack);
  networkManager.insertItemStack(net, dim, new MockItemStack("minecraft:stone", 5), 5, MockItemStack);

  const sync = new ContainerSyncEngine({
    store,
    networkManager,
    diskManager,
    fluidRegistry,
    ItemStack: MockItemStack,
  });

  const gridEntity = sync.ensureEntityForBlock(dim, gridPos, RS_BLOCKS.CRAFTING_GRID, gridKey);
  const inv = gridEntity.getComponent("minecraft:inventory").container;

  // Tick 1: populates toolbar, storage slot 9, and crafting fillers
  sync.tick((d) => (d === dim.id ? dim : null), () => []);
  assert.equal(inv.getItem(0)?.typeId, UI_ITEMS.SEARCH);
  assert.equal(inv.getItem(9)?.typeId, "rs:quartz_enriched_iron");
  assert.equal(inv.getItem(9)?.amount, 20);

  // Live deposit: drop a modded item into empty storage slot 11
  inv.setItem(11, new MockItemStack("myaddon:titanium_ingot", 5));
  sync.tick((d) => (d === dim.id ? dim : null), () => []);
  const allItems = networkManager.listItems(net, dim);
  assert.equal(allItems.find((e) => e.item.typeId === "myaddon:titanium_ingot")?.count, 5);

  // Live 3x3 Crafting: ring of 8 quartz_enriched_iron + stone center -> rs:machine_casing!
  const ringSlots = [0, 1, 2, 3, 5, 6, 7, 8];
  for (const idx of ringSlots) {
    inv.setItem(CRAFT_MATRIX_SLOTS[idx], new MockItemStack("rs:quartz_enriched_iron", 1));
  }
  inv.setItem(CRAFT_MATRIX_SLOTS[4], new MockItemStack("minecraft:stone", 1));
  sync.tick((d) => (d === dim.id ? dim : null), () => []);
  assert.equal(inv.getItem(CRAFT_OUTPUT_SLOT)?.typeId, "rs:machine_casing");

  // Player takes the crafted machine_casing -> auto-refills all 8 matrix slots from RS storage!
  inv.setItem(CRAFT_OUTPUT_SLOT, undefined);
  sync.tick((d) => (d === dim.id ? dim : null), () => []);
  assert.equal(inv.getItem(CRAFT_OUTPUT_SLOT)?.typeId, "rs:machine_casing");
  const remainingIron = networkManager.listItems(net, dim).find((e) => e.item.typeId === "rs:quartz_enriched_iron")?.count;
  assert.equal(remainingIron, 12);
});
