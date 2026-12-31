/**
 * Refined Storage Bedrock — Main Entry Point.
 * Wires up block interactions, Wireless Grid, RS Wrench, automation ticks,
 * disk-safe block breaking, and the cross-addon ScriptEvent API.
 */

import {
  EnchantmentTypes,
  ItemLockMode,
  ItemStack,
  system,
  world,
} from "@minecraft/server";
import {
  DEVICE_TICK_INTERVAL,
  DEVICE_UPGRADE_SLOTS,
  NETWORK_NODE_IDS,
  RS_BLOCKS,
  UPGRADE_ITEMS,
  WIRELESS_BASE_RANGE,
  WIRELESS_RANGE_PER_UPGRADE,
  STORAGE_BLOCK_DISK_PROXY,
  POWER,
  parsePosKey,
  posKey,
  prettyId,
} from "./config.js";
import { ChunkedStore } from "./storage/persistence.js";
import { buildItemStacks } from "./storage/itemSerializer.js";
import { DiskManager, isAnyDiskType } from "./storage/diskManager.js";
import { FluidRegistry } from "./storage/fluidManager.js";
import { InventoryAdapter } from "./devices/inventoryAdapter.js";
import { AUTOMATION_DEVICE_TYPES, DeviceRegistry } from "./devices/deviceRegistry.js";
import { AutomationEngine } from "./devices/automationEngine.js";
import { configureNetworkGraph, discoverNetwork } from "./network/networkGraph.js";
import { hasPermission, canOpenSecurityManager, createSecurityCard } from "./network/security.js";
import { NetworkManager } from "./network/networkManager.js";
import { ScriptEventInterop } from "./interop/scriptEventApi.js";
import { ItemIconResolver } from "./ui/itemIconResolver.js";
import { RSMenus } from "./ui/menus.js";
import { LiveContainerEngine } from "./ui/liveContainerEngine.js";

// --- Cable visuals: connection arms driven by rs:conn_* block states ---
const CABLE_CONN_DIRS = [
  ["rs:conn_n", 0, 0, -1, "n"],
  ["rs:conn_s", 0, 0, 1, "s"],
  ["rs:conn_e", 1, 0, 0, "e"],
  ["rs:conn_w", -1, 0, 0, "w"],
  ["rs:conn_u", 0, 1, 0, "u"],
  ["rs:conn_d", 0, -1, 0, "d"],
];

// minecraft:facing_direction is an int enum: 0=down 1=up 2=north 3=south 4=west 5=east
const FACING_INT_TO_SUFFIX = ["d", "u", "n", "s", "w", "e"];

// Dye item -> rs:color state value (a colored segment is its own network).
const DYE_COLORS = Object.freeze({
  "minecraft:white_dye": "white", "minecraft:orange_dye": "orange",
  "minecraft:magenta_dye": "magenta", "minecraft:light_blue_dye": "light_blue",
  "minecraft:yellow_dye": "yellow", "minecraft:lime_dye": "lime",
  "minecraft:pink_dye": "pink", "minecraft:gray_dye": "gray",
  "minecraft:light_gray_dye": "light_gray", "minecraft:cyan_dye": "cyan",
  "minecraft:purple_dye": "purple", "minecraft:blue_dye": "blue",
  "minecraft:brown_dye": "brown", "minecraft:green_dye": "green",
  "minecraft:red_dye": "red", "minecraft:black_dye": "black",
  "minecraft:brush": "default", // wash the dye back off
});
const DYE_COLOR_CODES = Object.freeze({
  white: "§f", orange: "§6", magenta: "§d", light_blue: "§b", yellow: "§e",
  lime: "§a", pink: "§d", gray: "§8", light_gray: "§7", cyan: "§3",
  purple: "§5", blue: "§9", brown: "§6", green: "§2", red: "§4", black: "§0",
});

/** Recompute a cable block's connection states from its six neighbors *  * (connects to conductors/devices of the same dye color). */
/** Recompute a cable block's connection states from its six neighbors
      * (connects to conductors/devices of the same dye color). */
function updateCableConnections(block) {
  if (!block || !block.isValid) return;
  let perm = block.permutation;
  let changed = false;
  // io-style blocks also point an arm + tip plate at their target (facing) side.
  let facingSuffix = null;
  try {
    const f = perm.getState("minecraft:facing_direction");
    if (typeof f === "number") facingSuffix = FACING_INT_TO_SUFFIX[f] || null;
    else if (typeof f === "string") facingSuffix = { north: "n", south: "s", east: "e", west: "w", up: "u", down: "d" }[f] || null;
  } catch {}
  let myColor = "default";
  try { myColor = perm.getState("rs:dyed") ? perm.getState("rs:color") : "default"; } catch {}
  for (const [state, dx, dy, dz, sfx] of CABLE_CONN_DIRS) {
    let nb = null;
    try {
      nb = block.dimension.getBlock({
        x: block.location.x + dx,
        y: block.location.y + dy,
        z: block.location.z + dz,
      });
    } catch {}
    // Arm shows toward SAME-COLOR network neighbors AND toward the facing
    // side (it has to reach the tip plate whether or not a cable sits there).
    let nbColor = null;
    if (nb && nb.isValid && NETWORK_NODE_IDS.has(nb.typeId)) {
      try { nbColor = nb.permutation.getState("rs:dyed") ? nb.permutation.getState("rs:color") : "default"; } catch { nbColor = "default"; }
    }
    const want = Boolean(nb && nb.isValid && NETWORK_NODE_IDS.has(nb.typeId) && nbColor === myColor) || facingSuffix === sfx;
    let has = false;
    try {
      has = perm.getState(state);
    } catch {}
    if (has !== want) {
      perm = perm.withState(state, want);
      changed = true;
    }
  }
  if (changed) {
    try {
      block.setPermutation(perm);
    } catch {}
  }
}

// Custom block components register at startup (@minecraft/server 2.x:
// system.beforeEvents.startup — the old worldInitialize beta event is gone).
if (system.beforeEvents && system.beforeEvents.startup) {
  system.beforeEvents.startup.subscribe((event) => {
    try {
      event.blockComponentRegistry.registerCustomComponent("rs:cable_connections", {
        onPlace: (ev) => updateCableConnections(ev.block),
        onNeighborChanged: (ev) => updateCableConnections(ev.block),
      });
    } catch (e) {}
  });
} else if (world.beforeEvents && world.beforeEvents.worldInitialize) {
  world.beforeEvents.worldInitialize.subscribe((event) => {
    try {
      event.blockComponentRegistry.registerCustomComponent("rs:cable_connections", {
        onPlace: (ev) => updateCableConnections(ev.block),
        onNeighborChanged: (ev) => updateCableConnections(ev.block),
      });
    } catch (e) {}
  });
}

// In @minecraft/server 2.x, world data (e.g. dynamic properties) cannot be accessed
// during early module execution. All service construction and event wiring is therefore
// deferred to the first tick, which still runs before any player action is possible.
system.run(() => {
  const WIRELESS_BIND_PROP = "rs:bound_controller";

  // Entity types that carry per-player screens — grid-type terminals only.
  // Device screens share a single instance (their slots hold real config).
  const PLAYER_SCREEN_TYPES = new Set([
    "rs:grid_ui",
    "rs:crafting_grid_ui",
    "rs:fluid_grid_ui",
    "rs:pattern_ui",
    "rs:manager_ui",
    "rs:monitor_ui",
  ]);

  // Initialize singleton services
  const store = new ChunkedStore(world);
  const diskManager = new DiskManager(store);
  const fluidRegistry = new FluidRegistry(store);
  const iconResolver = new ItemIconResolver(store);
  const inventoryAdapter = new InventoryAdapter();
  const deviceRegistry = new DeviceRegistry(store);
  const networkManager = new NetworkManager(store, diskManager, inventoryAdapter, deviceRegistry);

  const getDimension = (dimId) => {
    try {
      return world.getDimension(dimId);
    } catch {
      return null;
    }
  };

  configureNetworkGraph({
    getDimension,
    getDeviceConfig: (key) => deviceRegistry.getConfig(key),
  });

  const automation = new AutomationEngine({
    networkManager,
    deviceRegistry,
    inventoryAdapter,
    fluidRegistry,
    ItemStack,
    EnchantmentTypes,
    store,
  });

  const menus = new RSMenus({
    store,
    diskManager,
    fluidRegistry,
    networkManager,
    deviceRegistry,
    iconResolver,
    ItemStack,
    EnchantmentTypes,
    automation,
  });

  // Shared dependencies for the live container terminals & wireless fallback
  const dduiDeps = {
    store,
    networkManager,
    diskManager,
    fluidRegistry,
    iconResolver,
    ItemStack,
    EnchantmentTypes,
  };

  const liveContainers = new LiveContainerEngine({
    store,
    networkManager,
    diskManager,
    fluidRegistry,
    deviceRegistry,
    iconResolver,
    ItemStack,
    EnchantmentTypes,
  });
  liveContainers.permissionCheck = (player, perm, network) =>
    hasPermission(player, network, perm, deviceRegistry);
  liveContainers.automation = automation;
  automation.planCraft = (out, wanted, network, dim) => liveContainers._planCraft(out, wanted, network, dim);
  liveContainers.start(system, world);

  const interop = new ScriptEventInterop({
    networkManager,
    fluidRegistry,
    iconResolver,
    getDimension: (dimId) => {
      try {
        return world.getDimension(dimId);
      } catch {
        return null;
      }
    },
    sendScriptEvent: (eventId, msg) => {
      try {
        world.getDimension("minecraft:overworld").runCommand(`scriptevent ${eventId} ${msg}`);
      } catch {
        // Ignore if overworld unavailable
      }
    },
  });

  // Blocks backed by a persistent invisible container entity (real chest UI).
  const CONTAINER_UI_BLOCKS = new Set([
    RS_BLOCKS.GRID,
    RS_BLOCKS.CRAFTING_GRID,
    RS_BLOCKS.FLUID_GRID,
    RS_BLOCKS.DISK_DRIVE,
    RS_BLOCKS.PATTERN_TERMINAL,
    RS_BLOCKS.CRAFTER,
    RS_BLOCKS.IMPORTER,
    RS_BLOCKS.EXPORTER,
    RS_BLOCKS.EXTERNAL_STORAGE,
    RS_BLOCKS.FLUID_IMPORTER,
    RS_BLOCKS.FLUID_EXPORTER,
    RS_BLOCKS.FURNACE,
    RS_BLOCKS.SMITHING_TABLE,
    RS_BLOCKS.ANVIL,
    RS_BLOCKS.ENCHANTING_TABLE,
    RS_BLOCKS.AUTOCRAFTER_MANAGER,
    RS_BLOCKS.AUTOCRAFTING_MONITOR,
    RS_BLOCKS.CONTROLLER,
    RS_BLOCKS.CREATIVE_CONTROLLER,
    RS_BLOCKS.BLOCK_PLACER,
    RS_BLOCKS.BLOCK_BREAKER,
    RS_BLOCKS.FARMER,
    RS_BLOCKS.RANCHER,
    RS_BLOCKS.MOB_GRINDER,
    RS_BLOCKS.QUARRY,
    RS_BLOCKS.TREE_PLANTER,
    RS_BLOCKS.ABSORBER,
    RS_BLOCKS.XP_SHOWER,
    RS_BLOCKS.FAN,
    RS_BLOCKS.RECYCLER,
    RS_BLOCKS.FLUID_PLACER,
    RS_BLOCKS.FLUID_ABSORBER,
    RS_BLOCKS.RELAY,
    RS_BLOCKS.NETWORK_RECEIVER,
    RS_BLOCKS.XP_DRAIN,
    RS_BLOCKS.VENDING_MACHINE,
    RS_BLOCKS.ELEVATOR,
    RS_BLOCKS.SECURITY_MANAGER,
    RS_BLOCKS.INTERFACE,
    RS_BLOCKS.DISK_INTERFACE,
    RS_BLOCKS.DETECTOR,
    RS_BLOCKS.STORAGE_MONITOR,
    RS_BLOCKS.STOCK_BOARD,
    RS_BLOCKS.WIRELESS_TRANSMITTER,
    RS_BLOCKS.NETWORK_TRANSMITTER,
    RS_BLOCKS.STORAGE_BLOCK_1K,
    RS_BLOCKS.STORAGE_BLOCK_4K,
    RS_BLOCKS.STORAGE_BLOCK_16K,
    RS_BLOCKS.STORAGE_BLOCK_64K,
    RS_BLOCKS.STORAGE_BLOCK_CREATIVE,
    RS_BLOCKS.FLUID_STORAGE_BLOCK_64K,
    RS_BLOCKS.FLUID_STORAGE_BLOCK_256K,
    RS_BLOCKS.FLUID_STORAGE_BLOCK_1024K,
    RS_BLOCKS.FLUID_STORAGE_BLOCK_4096K,
    RS_BLOCKS.FLUID_STORAGE_BLOCK_CREATIVE,
  ]);

  const INTERACTIVE_RS_BLOCKS = new Set([
    RS_BLOCKS.CONTROLLER,
    RS_BLOCKS.DISK_DRIVE,
    RS_BLOCKS.GRID,
    RS_BLOCKS.CRAFTING_GRID,
    RS_BLOCKS.FLUID_GRID,
    RS_BLOCKS.IMPORTER,
    RS_BLOCKS.EXPORTER,
    RS_BLOCKS.EXTERNAL_STORAGE,
    RS_BLOCKS.FLUID_IMPORTER,
    RS_BLOCKS.FLUID_EXPORTER,
    RS_BLOCKS.INTERFACE,
    RS_BLOCKS.CRAFTER,
    RS_BLOCKS.BLOCK_PLACER,
    RS_BLOCKS.FLUID_PLACER,
    RS_BLOCKS.FLUID_ABSORBER,
    RS_BLOCKS.BLOCK_BREAKER,
    RS_BLOCKS.PATTERN_TERMINAL,
    RS_BLOCKS.DETECTOR,
    RS_BLOCKS.RELAY,
    RS_BLOCKS.WIRELESS_TRANSMITTER,
    RS_BLOCKS.STORAGE_MONITOR,
    RS_BLOCKS.DISK_INTERFACE,
    RS_BLOCKS.FURNACE,
    RS_BLOCKS.SMITHING_TABLE,
    RS_BLOCKS.ANVIL,
    RS_BLOCKS.ENCHANTING_TABLE,
    RS_BLOCKS.AUTOCRAFTING_MONITOR,
    RS_BLOCKS.AUTOCRAFTER_MANAGER,
    RS_BLOCKS.SECURITY_MANAGER,
    RS_BLOCKS.NETWORK_TRANSMITTER,
    RS_BLOCKS.NETWORK_RECEIVER,
    RS_BLOCKS.CREATIVE_CONTROLLER,
    RS_BLOCKS.SOLAR_PANEL,
    RS_BLOCKS.SOLAR_PANEL_2,
    RS_BLOCKS.SOLAR_PANEL_3,
    RS_BLOCKS.LUNAR_PANEL,
    RS_BLOCKS.LUNAR_PANEL_2,
    RS_BLOCKS.LUNAR_PANEL_3,
    RS_BLOCKS.WINDMILL,
    RS_BLOCKS.WINDMILL_2,
    RS_BLOCKS.WINDMILL_3,
    RS_BLOCKS.ABSORBER,
    RS_BLOCKS.XP_DRAIN,
    RS_BLOCKS.XP_SHOWER,
    RS_BLOCKS.FAN,
    RS_BLOCKS.CONVEYOR,
    RS_BLOCKS.STOCK_BOARD,
    RS_BLOCKS.ELEVATOR,
    RS_BLOCKS.MOB_GRINDER,
    RS_BLOCKS.QUARRY,
    RS_BLOCKS.VENDING_MACHINE,
    RS_BLOCKS.RECYCLER,
    RS_BLOCKS.FARMER,
    RS_BLOCKS.TREE_PLANTER,
    RS_BLOCKS.RANCHER,
  ]);

  // --- Block Placement & Removal ---

  if (world.beforeEvents.playerPlaceBlock) world.beforeEvents.playerPlaceBlock.subscribe((event) => {
    const { player, block } = event;
    if (!block || !NETWORK_NODE_IDS.has(block.typeId)) return;
    // The block may not be placed yet — discover from an adjacent RS node.
    for (const off of [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]]) {
      const l = { x: block.location.x + off[0], y: block.location.y + off[1], z: block.location.z + off[2] };
      try {
        const nb = block.dimension.getBlock(l);
        if (!nb || !NETWORK_NODE_IDS.has(nb.typeId)) continue;
        const network = discoverNetwork(block.dimension, l);
        if (!hasPermission(player, network, "build", deviceRegistry)) {
          event.cancel = true;
          player.sendMessage("§c[RS] You don't have permission to build on this network.");
          return;
        }
      } catch {}
    }
  });

  if (world.beforeEvents.playerBreakBlock) world.beforeEvents.playerBreakBlock.subscribe((event) => {
    const { player, block } = event;
    if (!block || !NETWORK_NODE_IDS.has(block.typeId)) return;
    const network = discoverNetwork(block.dimension, block.location);
    if (!hasPermission(player, network, "build", deviceRegistry)) {
      event.cancel = true;
      player.sendMessage("§c[RS] You don't have permission to modify this network.");
    }
  });

  // Extract-on-hit for Storage Monitors (left-click = stack, sneak = 1).
  if (world.afterEvents.entityHitBlock) world.afterEvents.entityHitBlock.subscribe((event) => {
    const block = event.hitBlock;
    if (!block || block.typeId !== RS_BLOCKS.STORAGE_MONITOR) return;
    const player = event.damagingEntity;
    if (!player || player.typeId !== "minecraft:player") return;
    const key = posKey(block.dimension.id, block.location);
    const cfg = deviceRegistry.getConfig(key, RS_BLOCKS.STORAGE_MONITOR);
    const monitored = (cfg.monitored || "").trim();
    if (!monitored || cfg.monitoredIsFluid) return;
    const network = discoverNetwork(block.dimension, block.location);
    if (!network.active) return;
    if (!hasPermission(player, network, "extract", deviceRegistry)) {
      player.sendMessage("§c[RS] You don't have permission to extract from this network.");
      return;
    }
    const amount = player.isSneaking ? 1 : 64;
    const pull = networkManager.extractByTypeId(network, block.dimension, monitored, amount);
    if (pull.extracted <= 0) return;
    const stacks = [];
    for (const e of pull.items) {
      try {
        stacks.push(new ItemStack(e.item.typeId, Math.min(64, e.count)));
        let rest = e.count - stacks[stacks.length - 1].amount;
        while (rest > 0) {
          const n = Math.min(64, rest);
          stacks.push(new ItemStack(e.item.typeId, n));
          rest -= n;
        }
      } catch {}
    }
    const inv = player.getComponent("minecraft:inventory")?.container;
    let given = 0;
    for (const st of stacks) {
      const leftover = inv ? inv.addItem(st) : st;
      if (leftover) {
        try { block.dimension.spawnItem(leftover, player.location); } catch {}
      }
      given += st.amount - (leftover ? leftover.amount : 0);
    }
    const back = pull.extracted - given;
    if (back > 0) {
      for (const e of pull.items) {
        networkManager.insertSerializedItem(network, block.dimension, e.item, back, ItemStack, EnchantmentTypes);
        break;
      }
    }
  });

  world.afterEvents.playerPlaceBlock.subscribe((event) => {
    const { player, block } = event;
    const key = posKey(block.dimension.id, block.location);
    if (AUTOMATION_DEVICE_TYPES.has(block.typeId)) {
      const initial = block.typeId === RS_BLOCKS.SECURITY_MANAGER
        ? { owner: player.name }
        : null;
      deviceRegistry.register(key, block.typeId, initial);
    }
    if (CONTAINER_UI_BLOCKS.has(block.typeId)) {
      liveContainers.onBlockPlaced(block.dimension, block.location, block.typeId);
    }
  });

  /** Spawn a drive's disk items into the world on break. */
  function dropDiskDriveContents(dimension, location, key) {
    const slots = networkManager.getDriveSlots(key);
    for (const entry of slots) {
      if (!entry) continue;
      const diskStack = new ItemStack(entry.typeId, 1);
      diskStack.setDynamicProperty("rs:disk_id", entry.diskId);
      diskManager.refreshDiskLore(diskStack, entry.diskId);
      dimension.spawnItem(diskStack, {
        x: location.x + 0.5,
        y: location.y + 0.5,
        z: location.z + 0.5,
      });
    }
    networkManager.deleteDriveData(key);
  }

  world.afterEvents.playerBreakBlock.subscribe((event) => {
    const { block, brokenBlockPermutation } = event;
    const brokenId = brokenBlockPermutation.type.id;
    const key = posKey(block.dimension.id, block.location);

    if (brokenId === RS_BLOCKS.STOCK_BOARD) {
      try {
        for (const e of block.dimension.getEntities({ location: { x: block.location.x + 0.5, y: block.location.y + 1, z: block.location.z + 0.5 }, maxDistance: 1.5 })) {
          if (e.hasTag && e.hasTag("rs:stock")) e.remove();
        }
      } catch (e) {}
    }

    if (AUTOMATION_DEVICE_TYPES.has(brokenId)) {
      // Drop installed upgrades (like the Java mod) before the config is gone.
      try {
        const cfg = deviceRegistry.getConfig(key, brokenId);
        const ups = cfg.upgrades || {};
        const dropAt = {
          x: block.location.x + 0.5,
          y: block.location.y + 0.5,
          z: block.location.z + 0.5,
        };
        for (const [upId, count] of Object.entries(ups)) {
          for (let i = 0; i < count; i++) {
            try {
              block.dimension.spawnItem(new ItemStack(upId, 1), dropAt);
            } catch {}
          }
        }
        // Upgrades left the config as item drops — clear them so a re-placed
        // device at this spot doesn't double up.
        if (Object.keys(ups).length) {
          cfg.upgrades = {};
          deviceRegistry.saveConfig(key, cfg);
        }
        // Disk Interface: its bays hold physical items in the UI entity —
        // liveContainers.onBlockBreak drops them; just clear the slot table.
        if (brokenId === RS_BLOCKS.DISK_INTERFACE) {
          networkManager.deleteDriveData(key);
        }
      } catch {}
      deviceRegistry.unregister(key);
    }

    // Storage block removed: its virtual disk is no longer mounted.
    if (STORAGE_BLOCK_DISK_PROXY[brokenId]) {
      try {
        networkManager.unmarkMounted(`rs:sblk:${key}`);
      } catch {}
    }

    // Live container cleanup (reabsorbs view items, drops disks/matrix, kills entity)
    if (CONTAINER_UI_BLOCKS.has(brokenId)) {
      liveContainers.onBlockBreak(block.dimension, block.location, brokenId);
    }
  });

  // --- Block Interaction (Open UIs, Bind Wireless Grid, Wrench Inspect/Rotate) ---

  const interactCooldown = new Map();

  world.beforeEvents.playerInteractWithBlock.subscribe((event) => {
    const { player, block, itemStack } = event;
    if (!INTERACTIVE_RS_BLOCKS.has(block.typeId)) return;

    // Dye-click recolors a network node — dyed segments only connect to
    // same-color nodes, so distinct colors are distinct networks.
    if (itemStack && DYE_COLORS[itemStack.typeId]) {
      event.cancel = true;
      const color = DYE_COLORS[itemStack.typeId];
      system.run(() => {
        try {
          if (!block.isValid) return;
          const perm = color === "default"
            ? block.permutation.withState("rs:dyed", false)
            : block.permutation.withState("rs:dyed", true).withState("rs:color", color);
          block.setPermutation(perm);
          updateCableConnections(block);
          for (const [, dx, dy, dz] of CABLE_CONN_DIRS) {
            try {
              updateCableConnections(block.dimension.getBlock({
                x: block.location.x + dx, y: block.location.y + dy, z: block.location.z + dz,
              }));
            } catch {}
          }
          player.sendMessage(`§b[RS] ${prettyId(block.typeId)} §7dyed ${DYE_COLOR_CODES[color] || "§f"}${color.replace(/_/g, " ")}§7 — ${color === "default" ? "connects to uncolored nodes." : "connects only to " + color.replace(/_/g, " ") + " nodes."}`);
        } catch (e) {}
      });
      return;
    }

    // Allow sneaking with non-tool items to place blocks against RS machines
    const holdingWrench = itemStack?.typeId === "rs:wrench";
    const holdingWireless =
      itemStack &&
      (WIRELESS_ITEMS.has(itemStack.typeId) || WIRELESS_FORM_ITEMS.has(itemStack.typeId));
    if (player.isSneaking && !holdingWrench && !holdingWireless) {
      return;
    }

    const isTerminalBlock = CONTAINER_UI_BLOCKS.has(block.typeId);

    // Right-click flows that must still win over the chest screen: card binds/
    // inserts, vending purchases, and stock-board tap-to-track use the held
    // item — empty hand (or wrench) opens the screen instead.
    const bypassesScreen =
      (itemStack?.typeId === "rs:network_card" &&
        (block.typeId === RS_BLOCKS.NETWORK_RECEIVER || block.typeId === RS_BLOCKS.NETWORK_TRANSMITTER)) ||
      (itemStack?.typeId === "rs:security_card" && block.typeId === RS_BLOCKS.SECURITY_MANAGER) ||
      (block.typeId === RS_BLOCKS.VENDING_MACHINE && itemStack) ||
      (block.typeId === RS_BLOCKS.STOCK_BOARD && itemStack);

    // Terminal blocks open their real container entity natively: never cancel
    // the interaction, just lazily heal the entity if it is missing.
    if (isTerminalBlock && !holdingWrench && !bypassesScreen) {
      if (block.typeId === RS_BLOCKS.SECURITY_MANAGER) {
        const scfg = deviceRegistry.getConfig(posKey(block.dimension.id, block.location), block.typeId);
        if (!canOpenSecurityManager(player, scfg, scfg.owner)) {
          player.sendMessage("§c[RS] You don't have permission to manage security here.");
          return;
        }
      }
      system.run(() => {
        liveContainers.onTerminalInteract(block.dimension, block.location, block.typeId, player);
      });
      return;
    }

    // Debounce rapid double-triggers on Bedrock interact events
    const now = system.currentTick;
    if (interactCooldown.get(player.id) === now) {
      event.cancel = true;
      return;
    }
    interactCooldown.set(player.id, now);
    event.cancel = true;

    const key = posKey(block.dimension.id, block.location);

    system.run(() => {
      // Bind Wireless terminals when sneaking + interacting with a Controller
      if (holdingWireless && block.typeId === RS_BLOCKS.CONTROLLER) {
        const inv = player.getComponent("minecraft:inventory")?.container;
        const slot = player.selectedSlotIndex ?? 0;
        const held = inv?.getItem(slot);
        if (held && (WIRELESS_ITEMS.has(held.typeId) || WIRELESS_FORM_ITEMS.has(held.typeId))) {
          held.setDynamicProperty(WIRELESS_BIND_PROP, key);
          held.setLore([`§7Bound to: §b${block.location.x}, ${block.location.y}, ${block.location.z}`]);
          inv.setItem(slot, held);
          player.sendMessage("§a[RS] Wireless device bound to this Controller!");
        }
        return;
      }

      // Wrench: quick inspect network — sneak+wrench opens the full device
      // config form (io devices otherwise never reach it: normal right-click
      // goes straight to their container screen).
      if (holdingWrench) {
        const network = discoverNetwork(block.dimension, block.location);
        if (player.isSneaking && AUTOMATION_DEVICE_TYPES.has(block.typeId)) {
          menus.openDeviceConfig(player, key, block.typeId, network, block.dimension);
          return;
        }
        const stats = networkManager.getStats(network);
        const col = network.color && network.color !== "default" ? ` §7| Color: ${DYE_COLOR_CODES[network.color] || "§f"}${network.color.replace(/_/g, " ")}` : "";
        const en = automation.energyOf(network);
        const pow = en.cap > 0 ? ` §7| Power: ${en.cap >= POWER.CREATIVE_CAPACITY ? "§d∞" : `§e${en.stored.toLocaleString()}§7/§e${en.cap.toLocaleString()}§f RF`}` : "";
        player.sendMessage(
          `§b[RS Wrench] §f${prettyId(block.typeId)} §7| Net: ${stats.active ? "§aON" : "§cOFF"}${col}${pow} §7| Nodes: §f${stats.nodeCount} §7| Items: §b${stats.itemUsed} §7| Fluids: §9${stats.fluidUsed} mB`
        );
        // Second line: live device settings so every machine is inspectable.
        if (AUTOMATION_DEVICE_TYPES.has(block.typeId)) {
          const cfg = deviceRegistry.getConfig(key, block.typeId);
          const bits = [cfg.enabled === false ? "§cdisabled" : "§aenabled"];
          if (cfg.direction) bits.push(`§7face §f${cfg.direction}`);
          if (cfg.redstoneMode && cfg.redstoneMode !== "ignore") bits.push(`§7redstone §f${cfg.redstoneMode}`);
          const ups = menus._upgradeSummary(cfg);
          if (ups) bits.push(`§7up ${ups}`);
          const filts = (cfg.filters || []).length;
          if (filts) bits.push(`§7${cfg.filterMode || "blacklist"} §f${filts}`);
          if (cfg.fluidFilter) bits.push(`§7fluid §9${prettyId(cfg.fluidFilter)}`);
          if (cfg.transferRate) bits.push(`§7rate §f${cfg.transferRate}/t`);
          if (cfg.mode) bits.push(`§7mode §f${cfg.mode}`);
          if (cfg.tracked) bits.push(`§7tracks §f${prettyId(cfg.tracked)}`);
          if (cfg.vend?.price || cfg.vend?.product) bits.push(`§7vend §f${cfg.vend?.price || "?"} §7→ §a${cfg.vend?.product || "?"}`);
          const toggles = [];
          for (const [k, label] of [["till","till"],["fertilize","fert"],["milk","milk"],["shear","shear"],["breed","breed"]]) {
            if (k in cfg) toggles.push(`${cfg[k] !== false ? "§a" : "§c"}${label}`);
          }
          if (toggles.length) bits.push(toggles.join("§7,"));
          if (cfg.priority) bits.push(`§7prio §f${cfg.priority}`);
          if (Number(cfg.farmCursor) > 0 || Number(cfg.mineCursor) > 0) bits.push(`§7cursor §f${cfg.farmCursor || cfg.mineCursor}`);
          if (cfg.farmLast) bits.push(`§7last §f${cfg.farmLast}`);
          const gateColor = cfg.gate === "ok" ? "§a" : "§c";
          if (cfg.gate) bits.push(`§7tick ${gateColor}${cfg.gate}`);
          player.sendMessage(`§b[RS Wrench] §f${prettyId(block.typeId)} §7settings: ${bits.join(" §7| ")}`);
        }
        return;
      }

      const network = discoverNetwork(block.dimension, block.location);

      // Security: GUI-open permission for everything except security managers
      // (which have their own open rule) and terminals (checked by the engine).
      if (
        block.typeId !== RS_BLOCKS.SECURITY_MANAGER &&
        !isTerminalBlock &&
        !hasPermission(player, network, "open", deviceRegistry)
      ) {
        player.sendMessage("§c[RS] You don't have permission to open devices on this network.");
        return;
      }

      // Holding an upgrade item + right-clicking a compatible device installs it.
      // (Container-screen devices manage upgrades through their screen slots —
      //  writing cfg.upgrades here would be wiped by the next screen scan.)
      if (
        !CONTAINER_UI_BLOCKS.has(block.typeId) &&
        itemStack &&
        UPGRADE_ITEMS[itemStack.typeId] &&
        DEVICE_UPGRADE_SLOTS[block.typeId]?.includes(itemStack.typeId)
      ) {
        const cfg = deviceRegistry.getConfig(key, block.typeId);
        const ups = { ...(cfg.upgrades || {}) };
        const max = UPGRADE_ITEMS[itemStack.typeId].max;
        const cur = Number(ups[itemStack.typeId]) || 0;
        if (cur >= max) {
          player.sendMessage(`§c[RS] ${UPGRADE_ITEMS[itemStack.typeId].name} is already maxed out (max ${max}).`);
          return;
        }
        ups[itemStack.typeId] = cur + 1;
        cfg.upgrades = ups;
        deviceRegistry.saveConfig(key, cfg);
        const inv = player.getComponent("minecraft:inventory")?.container;
        const slot = player.selectedSlotIndex ?? 0;
        try {
          if (itemStack.amount > 1) {
            itemStack.amount -= 1;
            inv.setItem(slot, itemStack);
          } else {
            inv.setItem(slot, undefined);
          }
        } catch (e) {}
        player.sendMessage(`§a[RS] Installed ${UPGRADE_ITEMS[itemStack.typeId].name} (${cur + 1}/${max}).`);
        return;
      }

      // Network Card: bind to a Network Receiver / insert into a Transmitter.
      if (itemStack?.typeId === "rs:network_card") {
        if (block.typeId === RS_BLOCKS.NETWORK_RECEIVER) {
          const inv = player.getComponent("minecraft:inventory")?.container;
          const slot = player.selectedSlotIndex ?? 0;
          itemStack.setDynamicProperty("rs:receiver", key);
          itemStack.setLore([`§7Bound receiver: §f${block.location.x}, ${block.location.y}, ${block.location.z} (${block.dimension.id.split(":")[1]})`]);
          inv.setItem(slot, itemStack);
          player.sendMessage("§a[RS] Network Card bound to this receiver.");
          return;
        }
        if (block.typeId === RS_BLOCKS.NETWORK_TRANSMITTER) {
          const bound = itemStack.getDynamicProperty("rs:receiver");
          if (typeof bound !== "string" || !bound.includes("|")) {
            player.sendMessage("§e[RS] Unbound card — right-click a Network Receiver with it first.");
            return;
          }
          const cfg = deviceRegistry.getConfig(key, block.typeId);
          cfg.receiverKey = bound;
          deviceRegistry.saveConfig(key, cfg);
          const inv = player.getComponent("minecraft:inventory")?.container;
          const slot = player.selectedSlotIndex ?? 0;
          try {
            if (itemStack.amount > 1) {
              itemStack.amount -= 1;
              inv.setItem(slot, itemStack);
            } else {
              inv.setItem(slot, undefined);
            }
          } catch (e) {}
          player.sendMessage("§a[RS] Network Card inserted — transmitter linked.");
          return;
        }
      }

      // Security Card: insert a player-bound card into a Security Manager.
      if (itemStack?.typeId === "rs:security_card" && block.typeId === RS_BLOCKS.SECURITY_MANAGER) {
        const owner = itemStack.getDynamicProperty("rs:card_owner") || player.name;
        const cfg = deviceRegistry.getConfig(key, block.typeId);
        if (!canOpenSecurityManager(player, cfg, cfg.owner)) {
          player.sendMessage("§c[RS] You don't have permission to manage security here.");
          return;
        }
        const cards = (cfg.cards || []).filter((c) => c.playerName !== owner);
        cards.push(createSecurityCard(owner));
        cfg.cards = cards;
        deviceRegistry.saveConfig(key, cfg);
        const inv = player.getComponent("minecraft:inventory")?.container;
        const slot = player.selectedSlotIndex ?? 0;
        try {
          if (itemStack.amount > 1) {
            itemStack.amount -= 1;
            inv.setItem(slot, itemStack);
          } else {
            inv.setItem(slot, undefined);
          }
        } catch (e) {}
        player.sendMessage(`§a[RS] Security Card for §b${owner}§a inserted — open the manager to edit permissions.`);
        return;
      }

      // Configuration Card: right-click a device to copy its config, then
      // right-click a same-type device to apply it.
      if (itemStack?.typeId === "rs:configuration_card" && AUTOMATION_DEVICE_TYPES.has(block.typeId)) {
        const inv = player.getComponent("minecraft:inventory")?.container;
        const slot = player.selectedSlotIndex ?? 0;
        const saved = itemStack.getDynamicProperty("rs:cfg_copy");
        if (typeof saved === "string" && saved.startsWith(block.typeId + "|")) {
          try {
            const cfg = JSON.parse(saved.slice(block.typeId.length + 1));
            deviceRegistry.saveConfig(key, cfg);
            player.sendMessage(`§a[RS] Configuration applied to ${prettyId(block.typeId)}.`);
          } catch {
            player.sendMessage("§c[RS] Stored configuration is unreadable.");
          }
        } else {
          const cfg = deviceRegistry.getConfig(key, block.typeId);
          try {
            itemStack.setDynamicProperty("rs:cfg_copy", `${block.typeId}|${JSON.stringify(cfg)}`);
            itemStack.setLore([`§7Copied from: §f${prettyId(block.typeId)}`]);
            inv.setItem(slot, itemStack);
            player.sendMessage(`§a[RS] Configuration copied from ${prettyId(block.typeId)} — use on another ${prettyId(block.typeId)} to apply.`);
          } catch {
            player.sendMessage("§c[RS] Could not store the configuration on the card.");
          }
        }
        return;
      }

      // Disk Interface: holding a disk inserts it into the next free slot.
      if (itemStack && isAnyDiskType(itemStack.typeId) && block.typeId === RS_BLOCKS.DISK_INTERFACE) {
        const inv = player.getComponent("minecraft:inventory")?.container;
        const slot = player.selectedSlotIndex ?? 0;
        menus.insertDiskIntoInterface(player, key, itemStack, slot);
        return;
      }

      // Storage Monitor: right-click inserts the held stack; sneak opens config.
      if (block.typeId === RS_BLOCKS.STORAGE_MONITOR && itemStack && itemStack.typeId !== "rs:wrench") {
        if (!hasPermission(player, network, "insert", deviceRegistry)) {
          player.sendMessage("§c[RS] You don't have permission to insert into this network.");
          return;
        }
        const res = networkManager.insertItemStack(network, block.dimension, itemStack, itemStack.amount, ItemStack, EnchantmentTypes);
        if (res.inserted > 0) {
          const inv = player.getComponent("minecraft:inventory")?.container;
          const slot = player.selectedSlotIndex ?? 0;
          try {
            if (itemStack.amount - res.inserted > 0) {
              itemStack.amount -= res.inserted;
              inv.setItem(slot, itemStack);
            } else {
              inv.setItem(slot, undefined);
            }
          } catch (e) {}
          player.sendMessage(`§a[RS] Stored ${res.inserted}x ${prettyId(itemStack.typeId)}.`);
        } else {
          player.sendMessage("§c[RS] Network has no free storage.");
        }
        return;
      }

      switch (block.typeId) {
        case RS_BLOCKS.CONTROLLER:
        case RS_BLOCKS.CREATIVE_CONTROLLER:
          menus.openController(player, network);
          break;
        case RS_BLOCKS.DISK_DRIVE:
        case RS_BLOCKS.GRID:
        case RS_BLOCKS.CRAFTING_GRID:
        case RS_BLOCKS.FLUID_GRID:
          // Terminals open natively via their container entity (handled above).
          break;
        case RS_BLOCKS.PATTERN_TERMINAL:
        case RS_BLOCKS.CRAFTER:
        case RS_BLOCKS.IMPORTER:
        case RS_BLOCKS.EXPORTER:
        case RS_BLOCKS.EXTERNAL_STORAGE:
        case RS_BLOCKS.FLUID_IMPORTER:
        case RS_BLOCKS.FLUID_EXPORTER:
          // Container-UI blocks open natively via their entity (handled above).
          break;
        case RS_BLOCKS.DETECTOR:
          menus.openDetectorConfig(player, key, network);
          break;
        case RS_BLOCKS.RELAY:
          menus.openRelayConfig(player, key);
          break;
        case RS_BLOCKS.WIRELESS_TRANSMITTER:
          menus.openWirelessTransmitterConfig(player, key);
          break;
        case RS_BLOCKS.STORAGE_MONITOR:
          menus.openStorageMonitorConfig(player, key);
          break;
        case RS_BLOCKS.DISK_INTERFACE:
          menus.openDiskInterface(player, key, network, block.dimension);
          break;
        case RS_BLOCKS.AUTOCRAFTING_MONITOR:
          menus.openAutocraftingMonitor(player, network, block.dimension);
          break;
        case RS_BLOCKS.AUTOCRAFTER_MANAGER:
          menus.openAutocrafterManager(player, network, block.dimension);
          break;
        case RS_BLOCKS.SECURITY_MANAGER: {
          const cfg = deviceRegistry.getConfig(key, block.typeId);
          if (!canOpenSecurityManager(player, cfg, cfg.owner)) {
            player.sendMessage("§c[RS] You don't have permission to manage security here.");
            return;
          }
          menus.openSecurityManager(player, key, network);
          break;
        }
        case RS_BLOCKS.NETWORK_TRANSMITTER:
          menus.openNetworkTransmitterConfig(player, key);
          break;
        case RS_BLOCKS.NETWORK_RECEIVER:
          player.sendMessage("§b[RS] Network Receiver — bind a Network Card by right-clicking with it.");
          break;
        case RS_BLOCKS.STOCK_BOARD: {
          deviceRegistry.register(key, block.typeId);
          const cfg = deviceRegistry.getConfig(key, block.typeId);
          if (itemStack) {
            cfg.tracked = itemStack.typeId;
            deviceRegistry.saveConfig(key, cfg);
            player.sendMessage(`§b[RS] Stock Board now tracking §f${prettyId(itemStack.typeId)}§b.`);
          } else {
            player.sendMessage("§b[RS] Stock Board — tap with an item to track its network count.");
          }
          break;
        }
        case RS_BLOCKS.VENDING_MACHINE: {
          deviceRegistry.register(key, block.typeId);
          const cfg = deviceRegistry.getConfig(key, block.typeId);
          const vend = cfg.vend || {};
          const parseOffer = (txt) => {
            const m = String(txt || "").match(/^(.+?)\s*=\s*(\d+)$/);
            return m ? { id: m[1].trim(), n: Math.max(1, Number(m[2])) } : null;
          };
          const price = parseOffer(vend.price), product = parseOffer(vend.product);
          if (!price || !product) {
            player.sendMessage("§b[RS] Vending Machine not configured — §fsneak+wrench§b to set price and product.");
            break;
          }
          if (!itemStack || itemStack.typeId !== price.id || itemStack.amount < price.n) {
            player.sendMessage(`§b[RS] Vending Machine: pay §f${price.n}x ${prettyId(price.id)}§b for §a${product.n}x ${prettyId(product.id)}§b.`);
            break;
          }
          const pull = networkManager.extractByTypeId(network, block.dimension, product.id, product.n);
          if (!pull || (pull.extracted || 0) < product.n) {
            if (pull && pull.item) networkManager.insertSerializedItem(network, block.dimension, pull.item, pull.extracted || 0, ItemStack, null);
            player.sendMessage("§c[RS] Out of stock.");
            break;
          }
          const inv = player.getComponent("minecraft:inventory").container;
          const slot = player.selectedSlotIndex ?? 0;
          try {
            if (itemStack.amount > price.n) { itemStack.amount -= price.n; inv.setItem(slot, itemStack); }
            else inv.setItem(slot, undefined);
            networkManager.insertItemStack(network, block.dimension, new ItemStack(price.id, price.n));
            const stacks = buildItemStacks(pull.item, product.n, ItemStack, null);
            for (const st of stacks) {
              const left = inv.addItem(st);
              if (left) block.dimension.spawnItem(left, player.location);
            }
            player.sendMessage(`§a[RS] Traded ${price.n}x ${prettyId(price.id)} for ${product.n}x ${prettyId(product.id)}.`);
          } catch (e) {
            // Roll back the extraction if giving the product failed.
            if (pull.item) networkManager.insertSerializedItem(network, block.dimension, pull.item, pull.extracted || 0, ItemStack, null);
            player.sendMessage("§c[RS] Trade failed — nothing was taken.");
          }
          break;
        }
        case RS_BLOCKS.ELEVATOR:
          deviceRegistry.register(key, block.typeId);
          player.sendMessage("§b[RS] Elevator — jump to go up, sneak to go down.");
          break;
        default:
          if (AUTOMATION_DEVICE_TYPES.has(block.typeId)) {
            deviceRegistry.register(key, block.typeId);
            if (block.typeId === RS_BLOCKS.CRAFTER && itemStack?.typeId === "rs:pattern") {
              menus.bindCrafterPattern(player, key);
            } else {
              menus.openDeviceConfig(player, key, block.typeId, network, block.dimension);
            }
          }
          break;
      }
    });
  });

  // --- Wireless Terminals (Grid & Crafting Grid) ---

  // A held wireless terminal keeps an invisible container entity hovering at
  // the player's head; right-clicking it opens the real chest screen exactly
  // like the block terminals do (the ASN approach).
  const WIRELESS_ITEMS = new Map([
    ["rs:wireless_grid", { entityType: "rs:grid_ui", title: "Grid" }],
    ["rs:creative_wireless_grid", { entityType: "rs:grid_ui", title: "Grid" }],
    ["rs:wireless_crafting_grid", { entityType: "rs:crafting_grid_ui", title: "Crafting Grid" }],
    ["rs:creative_wireless_crafting_grid", { entityType: "rs:crafting_grid_ui", title: "Crafting Grid" }],
  ]);
  // Form-driven wireless tools (no chest entity needed).
  const WIRELESS_FORM_ITEMS = new Map([
    ["rs:wireless_autocrafting_monitor", "autocrafting_monitor"],
    ["rs:creative_wireless_autocrafting_monitor", "autocrafting_monitor"],
  ]);
  const wirelessEntities = new Map(); // player.id -> Entity

  /**
   * Range check against the network's Wireless Transmitters:
   * base 16 blocks, +8 per Range Upgrade, infinite with a Creative Range
   * Upgrade. At least one powered transmitter must be in range.
   */
  /** Whether a bound wireless terminal still reaches its controller
          * (distance vs network's wireless-transmitter coverage). */
  function wirelessInRange(player, network) {
    const transmitters = network.wirelessTransmitters || [];
    if (!transmitters.length) {
      return { ok: false, reason: "no Wireless Transmitter on the network" };
    }
    for (const t of transmitters) {
      const cfg = deviceRegistry.getConfig(t.key);
      if (cfg.enabled === false) continue;
      const ups = cfg.upgrades || {};
      if ((ups["rs:creative_range_upgrade"] || 0) > 0) return { ok: true };
      const rangeUps = Math.min(4, Number(ups["rs:range_upgrade"]) || 0);
      const range = WIRELESS_BASE_RANGE + WIRELESS_RANGE_PER_UPGRADE * rangeUps;
      if (t.dimensionId !== player.dimension.id) continue;
      const dx = player.location.x - (t.location.x + 0.5);
      const dy = player.location.y - (t.location.y + 0.5);
      const dz = player.location.z - (t.location.z + 0.5);
      if (dx * dx + dy * dy + dz * dz <= range * range) return { ok: true };
    }
    return { ok: false, reason: "out of Wireless Transmitter range" };
  }

  /** Remove a player's follow-entity (unbound/out-of-range terminal). */
  function dropWirelessEntity(playerId) {
    const ent = wirelessEntities.get(playerId);
    if (!ent) return;
    wirelessEntities.delete(playerId);
    try {
      liveContainers.removeWireless(ent);
    } catch {
      try {
        ent.remove();
      } catch {}
    }
  }

  system.runInterval(() => {
    for (const player of world.getAllPlayers()) {
      const inv = player.getComponent("minecraft:inventory")?.container;
      const slot = player.selectedSlotIndex ?? 0;
      const held = inv?.getItem(slot);
      const spec = held ? WIRELESS_ITEMS.get(held.typeId) : null;
      const boundKey = spec ? held.getDynamicProperty(WIRELESS_BIND_PROP) : null;

      // Unlock any wireless terminal item that is not currently selected.
      if (inv) {
        for (let i = 0; i < inv.size; i++) {
          if (i === slot) continue;
          try {
            const s = inv.getSlot(i);
            if (s.hasItem() && WIRELESS_ITEMS.has(s.typeId) && s.lockMode !== ItemLockMode.none) {
              s.lockMode = ItemLockMode.none;
            }
          } catch {}
        }
      }

      if (!spec || typeof boundKey !== "string" || !boundKey.includes("|")) {
        dropWirelessEntity(player.id);
        continue;
      }

      let ent = wirelessEntities.get(player.id);
      if (!ent || !ent.isValid || ent.typeId !== spec.entityType) {
        // Adopt a surviving entity (e.g. after a world reload) before spawning.
        try {
          const found = player.dimension.getEntities({
            type: spec.entityType,
            location: player.location,
            maxDistance: 16,
          });
          ent = found.find(
            (e) => e.getDynamicProperty("rs:owner") === player.id
          ) || null;
        } catch {
          ent = null;
        }
        if (!ent) {
          try {
            ent = player.dimension.spawnEntity(spec.entityType, player.location);
          } catch {
            continue;
          }
        }
        ent.nameTag = spec.title;
        ent.setDynamicProperty("rs:owner", player.id);
        wirelessEntities.set(player.id, ent);
      }
      if (ent.getDynamicProperty("rs:wireless") !== boundKey) {
        ent.setDynamicProperty("rs:wireless", boundKey);
      }
      try {
        ent.teleport({
          x: player.location.x,
          y: player.location.y + 1,
          z: player.location.z,
        });
      } catch {}
    }
  }, 3);

  // Per-player screens: if a click lands on a screen owned by someone else
  // (the client's raycast picks whichever entity is in front), make sure the
  // clicker has their own instance and tell them once — their next click hits
  // the entity biased toward them.
  const misrouteHintAt = new Map();
  world.afterEvents.playerInteractWithEntity.subscribe((event) => {
    const ent = event.target;
    if (!PLAYER_SCREEN_TYPES.has(ent.typeId)) return;
    const ownerId = ent.getDynamicProperty("rs:owner");
    const anchorKey = ent.getDynamicProperty("rs:wireless");
    const player = event.player;

    if (!anchorKey) {
      // Block-anchored screen owned by someone else => misrouted click.
      if (!ownerId || ownerId === player.id) return;
      const home = ent.getDynamicProperty("rs:home");
      if (!home) return;
      try {
        const parsed = parsePosKey(home);
        const dim = world.getDimension(parsed.dimensionId);
        const blk = dim.getBlock(parsed.location);
        if (blk && blk.typeId && blk.typeId.startsWith("rs:")) {
          liveContainers.ensureEntityFor(dim, parsed.location, ent.typeId, blk.typeId, player);
        }
      } catch {}
      const now = Date.now();
      if (now - (misrouteHintAt.get(player.id) || 0) > 4000) {
        misrouteHintAt.set(player.id, now);
        player.sendMessage("§7[RS] That screen is another player's — yours is ready; click the block again.");
      }
      return;
    }

    // Wireless terminals: player-follow entities anchored to a bound
    // controller rather than to a block under their feet.
    if (!ownerId) return;
    if (player.id !== ownerId) return;

    const inv = player.getComponent("minecraft:inventory")?.container;
    const slot = player.selectedSlotIndex ?? 0;
    const held = inv?.getItem(slot);
    const spec = held ? WIRELESS_ITEMS.get(held.typeId) : null;

    if (!spec || held.getDynamicProperty(WIRELESS_BIND_PROP) !== anchorKey) {
      dropWirelessEntity(ownerId);
      return;
    }

    // Confirm the bound network is reachable before the screen opens.
    try {
      const { dimensionId, location } = parsePosKey(anchorKey);
      const dim = world.getDimension(dimensionId);
      const network = discoverNetwork(dim, location);
      if (!network.active) {
        player.sendMessage("§c[RS] Bound Controller is offline or in an unloaded chunk.");
        dropWirelessEntity(ownerId);
        return;
      }
      if (!hasPermission(player, network, "open", deviceRegistry)) {
        player.sendMessage("§c[RS] You don't have permission to open this network.");
        dropWirelessEntity(ownerId);
        return;
      }
      const range = wirelessInRange(player, network);
      if (!range.ok) {
        player.sendMessage(`§c[RS] ${range.reason}.`);
        dropWirelessEntity(ownerId);
        return;
      }
    } catch {
      player.sendMessage("§c[RS] Bound dimension is unavailable.");
      dropWirelessEntity(ownerId);
      return;
    }

    // Lock the held slot so the terminal can't be stored inside itself.
    try {
      inv.getSlot(slot).lockMode = ItemLockMode.slot;
    } catch {}
  });

  // Scroll-wheel paging: the wheel moves the hotbar selection even while a
  // chest-style screen is open, and that arrives server-side as a slot change.
  // Map it to page turns on the player's own screen instance.
  world.afterEvents.playerHotbarSelectedSlotChange.subscribe((event) => {
    try {
      const oldSlot = event.previousSlot ?? event.oldSlot;
      const newSlot = event.newSlot ?? event.selectedSlotIndex;
      liveContainers.onHotbarScroll(event.player, oldSlot, newSlot);
    } catch (e) {}
  });

  world.afterEvents.itemUse.subscribe((event) => {
    const { source: player, itemStack } = event;
    if (!itemStack) return;

    // Blank Pattern: sneak + use wipes an encoded pattern back to blank.
    if (itemStack.typeId === "rs:pattern" && player.isSneaking) {
      if (!itemStack.getDynamicProperty("rs:pattern_data")) {
        player.sendMessage("§7[RS] Pattern is already blank.");
        return;
      }
      const inv = player.getComponent("minecraft:inventory")?.container;
      const slot = player.selectedSlotIndex ?? 0;
      try {
        itemStack.setDynamicProperty("rs:pattern_data", undefined);
        itemStack.nameTag = undefined;
        itemStack.setLore([]);
        inv.setItem(slot, itemStack);
      } catch {}
      player.sendMessage("§a[RS] Pattern cleared — ready to encode again.");
      return;
    }

    // Security Card: right-click in air binds it to yourself.
    if (itemStack.typeId === "rs:security_card") {
      const inv = player.getComponent("minecraft:inventory")?.container;
      const slot = player.selectedSlotIndex ?? 0;
      try {
        itemStack.setDynamicProperty("rs:card_owner", player.name);
        itemStack.setLore([`§7Bound to: §f${player.name}`]);
        inv.setItem(slot, itemStack);
      } catch {}
      player.sendMessage(`§a[RS] Security Card bound to §b${player.name}§a — insert it into a Security Manager.`);
      return;
    }

    // Wireless Autocrafting Monitor — bound form-based wireless device.
    const formKind = WIRELESS_FORM_ITEMS.get(itemStack.typeId);
    if (formKind) {
      const boundKey = itemStack.getDynamicProperty(WIRELESS_BIND_PROP);
      if (typeof boundKey !== "string" || !boundKey.includes("|")) {
        player.sendMessage("§e[RS] Wireless monitor is unbound. Sneak + Use on a Controller to bind it.");
        return;
      }
      const parsed = parsePosKey(boundKey);
      if (!parsed) return;
      const dim = getDimension(parsed.dimensionId);
      if (!dim) return;
      const network = discoverNetwork(dim, parsed.location);
      if (!network.active) {
        player.sendMessage("§c[RS] Bound Controller is offline or in an unloaded chunk.");
        return;
      }
      if (!hasPermission(player, network, "autocrafting", deviceRegistry)) {
        player.sendMessage("§c[RS] You don't have autocrafting permission on this network.");
        return;
      }
      const range = wirelessInRange(player, network);
      if (!range.ok) {
        player.sendMessage(`§c[RS] ${range.reason}.`);
        return;
      }
      if (formKind === "autocrafting_monitor") {
        menus.openAutocraftingMonitor(player, network, player.dimension);
      }
      return;
    }

    if (!WIRELESS_ITEMS.has(itemStack.typeId)) return;
    const boundKey = itemStack.getDynamicProperty(WIRELESS_BIND_PROP);
    if (typeof boundKey !== "string" || !boundKey.includes("|")) {
      player.sendMessage(
        "§e[RS] Wireless terminal is unbound. Sneak + Use on a Controller to bind it."
      );
    }
  });

  // --- Automation Tick Loop ---

  system.runInterval(() => {
    automation.tickAll((dimId) => {
      try {
        return world.getDimension(dimId);
      } catch {
        return null;
      }
    });
  }, DEVICE_TICK_INTERVAL);

  // Fast devices (fan push, conveyor slide, elevator teleport) need sub-second
  // response — 5 ticks vs the 20-tick automation loop.
  system.runInterval(() => {
    for (const dimId of ["overworld", "nether", "the_end"]) {
      try {
        const dim = world.getDimension(dimId);
        if (dim) automation.tickFast(dim);
      } catch (e) {}
    }
  }, 5);

  // --- Cross-Addon ScriptEvent Interop Bus (`rs:*`) ---

  system.afterEvents.scriptEventReceive.subscribe(
    (event) => {
      interop.handleEvent(event.id, event.message);
    },
    { namespaces: ["rs"] }
  );

});
