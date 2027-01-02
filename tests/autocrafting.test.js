import test from "node:test";
import assert from "node:assert/strict";

import { ChunkedStore } from "../RefinedStorage_BP/scripts/storage/persistence.js";
import { DiskManager } from "../RefinedStorage_BP/scripts/storage/diskManager.js";
import { FluidRegistry } from "../RefinedStorage_BP/scripts/storage/fluidManager.js";
import { discoverNetwork } from "../RefinedStorage_BP/scripts/network/networkGraph.js";
import { NetworkManager } from "../RefinedStorage_BP/scripts/network/networkManager.js";
import { InventoryAdapter } from "../RefinedStorage_BP/scripts/devices/inventoryAdapter.js";
import { DeviceRegistry } from "../RefinedStorage_BP/scripts/devices/deviceRegistry.js";
import { AutomationEngine } from "../RefinedStorage_BP/scripts/devices/automationEngine.js";
import { LiveContainerEngine } from "../RefinedStorage_BP/scripts/ui/liveContainerEngine.js";
import { RS_BLOCKS, posKey } from "../RefinedStorage_BP/scripts/config.js";
import {
  MockContainer,
  MockDimension,
  MockEntity,
  MockItemStack,
  MockWorldBackend,
} from "./mockMinecraft.js";

// Linear network: controller | disk drive | crafter A | crafter B | grid.
const POS = {
  controller: { x: 0, y: 64, z: 0 },
  drive: { x: 1, y: 64, z: 0 },
  crafterA: { x: 2, y: 64, z: 0 },
  crafterB: { x: 3, y: 64, z: 0 },
  grid: { x: 4, y: 64, z: 0 },
};

function createEnv() {
  const backend = new MockWorldBackend();
  const store = new ChunkedStore(backend, 128);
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
  const planner = new LiveContainerEngine({
    store,
    networkManager,
    diskManager,
    fluidRegistry,
    ItemStack: MockItemStack,
    EnchantmentTypes: null,
  });
  const dim = new MockDimension("minecraft:overworld");
  dim.setBlock(POS.controller, RS_BLOCKS.CONTROLLER);
  dim.setBlock(POS.drive, RS_BLOCKS.DISK_DRIVE);
  dim.setBlock(POS.crafterA, RS_BLOCKS.CRAFTER);
  dim.setBlock(POS.crafterB, RS_BLOCKS.CRAFTER);
  dim.setBlock(POS.grid, RS_BLOCKS.GRID);

  const diskItem = new MockItemStack("rs:64k_storage_disk", 1);
  const identity = diskManager.ensureDiskIdentity(diskItem);
  const driveKey = posKey(dim.id, POS.drive);
  const slots = networkManager.getDriveSlots(driveKey);
  slots[slots.findIndex((s) => s === null)] = { diskId: identity.diskId, typeId: identity.typeId };
  networkManager.saveDriveSlots(driveKey, slots);

  const getDimension = (id) => (id === dim.id ? dim : null);
  return { store, dim, networkManager, deviceRegistry, automation, planner, getDimension };
}

function net(env) {
  const n = discoverNetwork(env.dim, POS.grid);
  assert.equal(n.active, true);
  return n;
}

function stock(env, typeId, count) {
  env.networkManager.insertItemStack(net(env), env.dim, new MockItemStack(typeId, count), count, MockItemStack);
}

function countOf(env, typeId) {
  return (env.networkManager.listItems(net(env), env.dim) || [])
    .filter((e) => e.item && e.item.typeId === typeId)
    .reduce((a, e) => a + (e.count || 0), 0);
}

function setCrafter(env, pos, { patterns = [], speedUpgrades = 0 }) {
  env.deviceRegistry.saveConfig(posKey(env.dim.id, pos), {
    typeId: RS_BLOCKS.CRAFTER,
    enabled: true,
    direction: null,
    filterMode: "blacklist",
    filters: [],
    fluidFilter: "",
    transferRate: 8,
    mode: "both",
    patterns,
    upgrades: speedUpgrades > 0 ? { "rs:speed_upgrade": speedUpgrades } : {},
    redstoneMode: "ignore",
  });
}

function pattern(out, outCount, inputs) {
  return { out, count: outCount, inputs, target: 0, produced: 0 };
}

function request(env, out, wanted) {
  const plan = env.planner._planCraft(out, wanted, net(env), env.dim);
  if (plan.steps.length) {
    env.automation.enqueueJob({
      playerName: "",
      dimId: env.dim.id,
      anchor: POS.grid,
      out,
      outCount: wanted,
      steps: plan.steps,
    });
  }
  return plan;
}

function runJobs(env, n) {
  for (let i = 0; i < n; i++) env.automation._tickJobs(env.getDimension);
}

function runUntilDone(env, maxTicks = 20000) {
  for (let i = 0; i < maxTicks; i++) {
    env.automation._tickJobs(env.getDimension);
    if (!env.automation._jobs.some((j) => j.status === "running")) return;
  }
  assert.fail("job did not finish within tick budget");
}

// Leaf materials for the full 64k-disk chain (silicon stocked so no
// furnace/process steps appear in the plan).
function stockLeaves(env, mult = 1) {
  for (const [t, n] of [
    ["minecraft:iron_ingot", 400],
    ["minecraft:quartz", 300],
    ["minecraft:gold_ingot", 200],
    ["minecraft:diamond", 100],
    ["minecraft:redstone", 600],
    ["minecraft:glass", 200],
    ["rs:silicon", 400],
    ["minecraft:string", 200],
    ["minecraft:slime_ball", 200],
  ]) stock(env, t, n * mult);
}

test("autocraft: single-step job (no sub crafts) is paced and delivers", () => {
  const env = createEnv();
  stock(env, "rs:quartz_enriched_iron", 8);
  stock(env, "minecraft:stone", 1);
  setCrafter(env, POS.crafterA, {
    patterns: [pattern("rs:machine_casing", 1, [
      { typeId: "rs:quartz_enriched_iron", count: 8 },
      { typeId: "minecraft:stone", count: 1 },
    ])],
  });

  const plan = request(env, "rs:machine_casing", 1);
  assert.equal(plan.steps.length, 1, "one craft step, no sub crafts");
  assert.equal(plan.missing.size, 0);

  const job = env.automation._jobs[0];
  // Crafter A has no speed upgrades: one craft per 60 ticks = 3 engine
  // ticks at 20 ticks each. It must NOT complete instantly.
  runJobs(env, 2);
  assert.equal(job.status, "running");
  assert.equal(countOf(env, "rs:machine_casing"), 0, "paced — nothing crafted yet");
  assert.equal(job.crafterKey, posKey(env.dim.id, POS.crafterA), "bound to the crafter holding the pattern");

  runUntilDone(env);
  assert.equal(countOf(env, "rs:machine_casing"), 1);
  assert.equal(countOf(env, "rs:quartz_enriched_iron"), 0);
  assert.equal(countOf(env, "minecraft:stone"), 0);
});

test("autocraft: chained job (64k disk) expands 3+ sub crafts and completes", () => {
  const env = createEnv();
  stockLeaves(env);
  // Housing pattern lives on slow crafter A; everything else on fast B.
  setCrafter(env, POS.crafterA, {
    patterns: [pattern("rs:storage_housing", 1, [
      { typeId: "minecraft:glass", count: 2 },
      { typeId: "minecraft:redstone", count: 4 },
      { typeId: "rs:quartz_enriched_iron", count: 3 },
    ])],
  });
  setCrafter(env, POS.crafterB, {
    speedUpgrades: 4,
    patterns: [
      pattern("rs:64k_storage_disk", 1, [
        { typeId: "rs:storage_housing", count: 1 },
        { typeId: "rs:64k_storage_part", count: 1 },
      ]),
    ],
  });

  const plan = request(env, "rs:64k_storage_disk", 1);
  assert.ok(plan.steps.length >= 4, `expected a chain of sub crafts, got ${plan.steps.length}`);
  assert.equal(plan.steps[plan.steps.length - 1].out, "rs:64k_storage_disk", "root step runs last");
  assert.equal(plan.missing.size, 0);

  const job = env.automation._jobs[0];
  // crafterKey is bound and consumed inside a single _jobCraftStep call for
  // fast steps — capture it where the engine reads it back via getConfig.
  const bindings = new Map(); // step.out -> crafterKey used
  const origGet = env.deviceRegistry.getConfig.bind(env.deviceRegistry);
  env.deviceRegistry.getConfig = (key, fb) => {
    const r = origGet(key, fb);
    if (job && job.crafterKey === key) bindings.set(job.steps[job.idx]?.out, key);
    return r;
  };
  const origStep = env.automation._jobCraftStep.bind(env.automation);
  env.automation._jobCraftStep = (j, s, n, d) => {
    const r = origStep(j, s, n, d);
    if (j.crafterKey) bindings.set(s.out, j.crafterKey);
    return r;
  };
  const seenDescriptions = [];
  for (let i = 0; i < 4000 && job.status === "running"; i++) {
    env.automation._tickJobs(env.getDimension);
    if (i % 7 === 0) seenDescriptions.push(env.automation.describeJob(job));
  }
  assert.equal(job.status !== "running", true);
  assert.equal(countOf(env, "rs:64k_storage_disk"), 1);
  // The housing step ran on crafter A; the disk step on crafter B; steps
  // with no pattern anywhere fall back to "none" at base pace.
  assert.equal(bindings.get("rs:storage_housing"), posKey(env.dim.id, POS.crafterA));
  assert.equal(bindings.get("rs:64k_storage_disk"), posKey(env.dim.id, POS.crafterB));
  assert.equal(bindings.get("rs:basic_processor"), "none");
  assert.ok(
    seenDescriptions.some((d) => /Step \d+\/\d+/.test(d)),
    "describeJob reported step progress for the monitor"
  );
  // Materials really moved through the network.
  assert.equal(countOf(env, "minecraft:diamond"), 100 - 4, "4 diamonds consumed by advanced processors");
});

test("autocraft: large job (4x 64k disks) needs 60+ crafts and completes", () => {
  const env = createEnv();
  stockLeaves(env, 6);
  setCrafter(env, POS.crafterB, {
    speedUpgrades: 4,
    patterns: [
      pattern("rs:64k_storage_disk", 1, [
        { typeId: "rs:storage_housing", count: 1 },
        { typeId: "rs:64k_storage_part", count: 1 },
      ]),
      pattern("rs:64k_storage_part", 1, [
        { typeId: "rs:advanced_processor", count: 4 },
        { typeId: "rs:quartz_enriched_iron", count: 1 },
        { typeId: "rs:16k_storage_part", count: 4 },
        { typeId: "minecraft:redstone", count: 1 },
      ]),
      pattern("rs:16k_storage_part", 1, [
        { typeId: "rs:improved_processor", count: 4 },
        { typeId: "rs:quartz_enriched_iron", count: 1 },
        { typeId: "rs:4k_storage_part", count: 4 },
        { typeId: "minecraft:redstone", count: 1 },
      ]),
      pattern("rs:4k_storage_part", 1, [
        { typeId: "rs:basic_processor", count: 4 },
        { typeId: "rs:quartz_enriched_iron", count: 1 },
        { typeId: "rs:1k_storage_part", count: 4 },
        { typeId: "minecraft:redstone", count: 1 },
      ]),
      pattern("rs:1k_storage_part", 1, [
        { typeId: "rs:silicon", count: 1 },
        { typeId: "rs:quartz_enriched_iron", count: 1 },
        { typeId: "minecraft:glass", count: 1 },
        { typeId: "minecraft:redstone", count: 1 },
      ]),
      pattern("rs:storage_housing", 1, [
        { typeId: "minecraft:glass", count: 2 },
        { typeId: "minecraft:redstone", count: 4 },
        { typeId: "rs:quartz_enriched_iron", count: 3 },
      ]),
      pattern("rs:advanced_processor", 1, [
        { typeId: "rs:processor_binding", count: 1 },
        { typeId: "minecraft:diamond", count: 1 },
        { typeId: "rs:silicon", count: 1 },
        { typeId: "minecraft:redstone", count: 1 },
      ]),
      pattern("rs:improved_processor", 1, [
        { typeId: "rs:processor_binding", count: 1 },
        { typeId: "minecraft:gold_ingot", count: 1 },
        { typeId: "rs:silicon", count: 1 },
        { typeId: "minecraft:redstone", count: 1 },
      ]),
      pattern("rs:basic_processor", 1, [
        { typeId: "rs:processor_binding", count: 1 },
        { typeId: "minecraft:iron_ingot", count: 1 },
        { typeId: "rs:silicon", count: 1 },
        { typeId: "minecraft:redstone", count: 1 },
      ]),
      pattern("rs:quartz_enriched_iron", 4, [
        { typeId: "minecraft:iron_ingot", count: 1 },
        { typeId: "minecraft:quartz", count: 1 },
      ]),
      pattern("rs:processor_binding", 8, [
        { typeId: "minecraft:string", count: 1 },
        { typeId: "minecraft:slime_ball", count: 1 },
      ]),
    ],
  });

  const plan = request(env, "rs:64k_storage_disk", 4);
  const totalCrafts = plan.steps.reduce((a, s) => a + s.crafts, 0);
  assert.ok(totalCrafts >= 60, `expected 60+ sub crafts, got ${totalCrafts} across ${plan.steps.length} steps`);

  runUntilDone(env, 60000);
  assert.equal(countOf(env, "rs:64k_storage_disk"), 4);
});

test("autocraft: missing items are reported in the plan and the job stalls out", () => {
  const env = createEnv();
  stockLeaves(env);
  // Remove the diamonds the advanced processors need.
  env.networkManager.extractByTypeId(net(env), env.dim, "minecraft:diamond", 999);
  assert.equal(countOf(env, "minecraft:diamond"), 0);
  setCrafter(env, POS.crafterB, {
    speedUpgrades: 4,
    patterns: [pattern("rs:64k_storage_disk", 1, [
      { typeId: "rs:storage_housing", count: 1 },
      { typeId: "rs:64k_storage_part", count: 1 },
    ])],
  });

  const plan = env.planner._planCraft("rs:64k_storage_disk", 1, net(env), env.dim);
  assert.ok(plan.missing.size > 0, "plan must report missing items");
  assert.ok(plan.missing.has("minecraft:diamond"), "diamond flagged missing");
  assert.equal(plan.missing.get("minecraft:diamond"), 4, "4 diamonds short");
  // No dead compress-cycle steps (diamond_block <-> diamond) in the plan.
  assert.ok(!plan.steps.some((s) => s.out === "minecraft:diamond_block"), "no cyclic steps");

  // The player can still start it — upstream steps run, then the job
  // stalls on the missing diamond and fails after the stall limit.
  env.automation.enqueueJob({
    playerName: "",
    dimId: env.dim.id,
    anchor: POS.grid,
    out: "rs:64k_storage_disk",
    outCount: 1,
    steps: plan.steps,
  });
  const job = env.automation._jobs[0];
  runJobs(env, 500);
  assert.equal(job.status, "failed", "job times out waiting for materials");
  assert.match(job.note, /materials|machine/);
  // describeJob stayed callable through the stall (monitor path).
  const desc = env.automation.describeJob(job);
  assert.match(desc, /Step \d+\/\d+/);
  // Partial progress stays in the network — nothing was voided.
  assert.ok(countOf(env, "rs:storage_housing") + countOf(env, "rs:64k_storage_disk") > 0);
});

test("autocraft: all items in stock needs no job at all", () => {
  const env = createEnv();
  stock(env, "rs:machine_casing", 5);
  const plan = env.planner._planCraft("rs:machine_casing", 5, net(env), env.dim);
  assert.equal(plan.steps.length, 0, "fully stocked output — no steps");
  assert.equal(plan.missing.size, 0);
  // And a craft whose inputs are all present completes in one paced step.
  stock(env, "minecraft:iron_ingot", 3);
  stock(env, "minecraft:quartz", 1);
  const plan2 = request(env, "rs:quartz_enriched_iron", 1);
  assert.equal(plan2.steps.length, 1);
  assert.equal(plan2.missing.size, 0);
  runUntilDone(env);
  assert.equal(countOf(env, "rs:quartz_enriched_iron"), 4);
});

test("autocraft: cancelJob releases the job and monitor lists it", () => {
  const env = createEnv();
  stockLeaves(env);
  const plan = request(env, "rs:64k_storage_disk", 1);
  assert.ok(plan.steps.length >= 3);
  const job = env.automation._jobs[0];
  runJobs(env, 1);
  assert.ok(env.automation.listJobs().some((j) => j.id === job.id));
  assert.equal(env.automation.cancelJob(job.id, env.dim), true);
  runJobs(env, 1);
  assert.ok(job.endedAt > 0, "cancel stamped the end time");
  // Cancelled jobs are retained ~60s so the monitor can show the outcome.
  assert.ok(env.automation._jobs.includes(job), "cancelled job lingers for the monitor");
});

test("autocraft: finished job lingers for the monitor instead of vanishing", () => {
  const env = createEnv();
  env.planner.automation = env.automation;
  stockLeaves(env);
  const plan = request(env, "rs:64k_storage_disk", 1);
  assert.ok(plan.steps.length >= 3);
  const job = env.automation._jobs[0];
  runUntilDone(env);
  assert.equal(job.status, "done");
  assert.ok(job.endedAt > 0, "end timestamp recorded");
  assert.ok(env.automation._jobs.includes(job), "ended job retained for the monitor");
  const tasks = env.planner._monitorTasks(net(env), env.dim);
  assert.ok(tasks.some((t) => t.id === job.id), "monitor still lists the finished job");
  assert.match(env.planner._jobStateLabel(job), /done/);
});

test("autocraft: non-workstation machine step feeds the crafter's faced machine and waits for output", () => {
  const env = createEnv();
  env.planner.automation = env.automation;
  stock(env, "minecraft:stone", 64);
  // Crafter B faces a container block standing in for the stonecutter —
  // it has no direction state so the faced slot is north (z-1).
  const machinePos = { x: POS.crafterB.x, y: POS.crafterB.y, z: POS.crafterB.z - 1 };
  env.dim.setBlock(machinePos, "minecraft:stonecutter_block", { container: new MockContainer(4) });
  setCrafter(env, POS.crafterB, {
    patterns: [{
      out: "minecraft:stone_bricks", count: 1,
      inputs: [{ typeId: "minecraft:stone", count: 1 }],
      processing: true, machine: "stonecutter", target: 0, produced: 0,
    }],
  });

  env.automation.enqueueJob({
    playerName: "",
    dimId: env.dim.id,
    anchor: POS.grid,
    out: "minecraft:stone_bricks",
    outCount: 2,
    steps: [{
      kind: "process", machine: "stonecutter", out: "minecraft:stone_bricks",
      outCount: 1, crafts: 2, inputs: [{ typeId: "minecraft:stone", count: 1 }],
    }],
  });
  const job = env.automation._jobs[0];
  runJobs(env, 20);
  assert.equal(job.status, "running", "external machine step must not instant-fail");

  const inv = env.dim.getBlock(machinePos).getComponent("minecraft:inventory").container;
  let inMachine = 0;
  for (let i = 0; i < inv.size; i++) {
    const it = inv.getItem(i);
    if (it && it.typeId === "minecraft:stone") inMachine += it.amount;
  }
  assert.ok(inMachine >= 1, "ingredient sets were pushed into the faced machine");

  // Simulate the machine + importer returning the output to the network.
  stock(env, "minecraft:stone_bricks", 2);
  runJobs(env, 5);
  assert.equal(job.status, "done");
});
