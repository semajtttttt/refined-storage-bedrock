/**
 * Persistent registry of active Refined Storage automation devices and their configurations.
 */

import { RS_BLOCKS } from "../config.js";

const INDEX_KEY = "rs:device_index";
const CONFIG_PREFIX = "rs:devcfg:";

export const AUTOMATION_DEVICE_TYPES = new Set([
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
  RS_BLOCKS.DETECTOR,
  RS_BLOCKS.RELAY,
  RS_BLOCKS.WIRELESS_TRANSMITTER,
  RS_BLOCKS.STORAGE_MONITOR,
  RS_BLOCKS.DISK_INTERFACE,
  RS_BLOCKS.AUTOCRAFTING_MONITOR,
  RS_BLOCKS.AUTOCRAFTER_MANAGER,
  RS_BLOCKS.SECURITY_MANAGER,
  RS_BLOCKS.NETWORK_TRANSMITTER,
  RS_BLOCKS.NETWORK_RECEIVER,
  RS_BLOCKS.FURNACE,
  RS_BLOCKS.SMITHING_TABLE,
  RS_BLOCKS.ANVIL,
  RS_BLOCKS.ENCHANTING_TABLE,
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

/** Fresh config for a device type — filters, rates, upgrade slots,
      * pattern slots, redstone mode. The saveConfig shape everywhere. */
export function defaultDeviceConfig(typeId) {
  const base = {
    typeId,
    enabled: true,
    direction: null, // null = follow block's cardinal_direction
    filterMode:
      typeId === RS_BLOCKS.EXPORTER ||
      typeId === RS_BLOCKS.BLOCK_PLACER ||
      typeId === RS_BLOCKS.BLOCK_BREAKER ||
      typeId === RS_BLOCKS.STORAGE_MONITOR
        ? "whitelist"
        : "blacklist",
    filters: [],
    fluidFilter: "",
    transferRate: 8,
    mode: "both", // External Storage: "both" | "insert_only" | "extract_only"
    // Crafter: [{ out: "minecraft:oak_door", target: 3000, produced: 0 }]
    patterns: [],
    craftsPerTick: 64,
    // Installed upgrades: { "rs:speed_upgrade": 2, ... }
    upgrades: {},
    // Redstone requirement: "ignore" | "high" (needs signal) | "low" (needs none)
    redstoneMode: "ignore",
  };
  switch (typeId) {
    case RS_BLOCKS.DETECTOR:
      return {
        ...base,
        resource: "", // item typeId or fluid id; empty = unset
        isFluidResource: false,
        amount: 0,
        mode: "above", // "equal" | "above" | "under"
        fuzzy: false,
      };
    case RS_BLOCKS.RELAY:
      return {
        ...base,
        passThrough: true,
        passStorage: false,
        passAutocrafting: false,
      };
    case RS_BLOCKS.STORAGE_MONITOR:
      return {
        ...base,
        monitored: "", // item typeId or fluid id shown on the face
        monitoredIsFluid: false,
      };
    case RS_BLOCKS.DISK_INTERFACE:
      return {
        ...base,
        mode: "into_network", // "into_network" | "from_network"
      };
    case RS_BLOCKS.CRAFTER:
      return {
        ...base,
        lockMode: "never", // never|redstone_pulse|machine_empty|outputs_received|high|low
        priority: 0,
        name: "",
        visibleInManager: true,
        locked: false,
      };
    case RS_BLOCKS.SECURITY_MANAGER:
      return {
        ...base,
        cards: [], // [{ playerName, insert, extract, autocrafting, open, build, security }]
        fallback: null, // same shape minus playerName, applies to unlisted players
      };
    case RS_BLOCKS.NETWORK_TRANSMITTER:
      return {
        ...base,
        receiverKey: "", // posKey of the linked Network Receiver
      };
    default:
      return base;
  }
}

export class DeviceRegistry {
  /**
   * @param {import("../storage/persistence.js").ChunkedStore} store
   */
  constructor(store) {
    this.store = store;
  }

  /** posKey -> typeId index of every registered automation device. */
  getAllDeviceKeys() {
    return this.store.get(INDEX_KEY, {});
  }

  /** Put a device in the index (placement or lazy-adopt). */
  register(key, typeId, initialConfig = null) {
    if (!AUTOMATION_DEVICE_TYPES.has(typeId)) return;
    const index = { ...this.getAllDeviceKeys() };
    index[key] = typeId;
    this.store.set(INDEX_KEY, index);

    if (!this.store.get(`${CONFIG_PREFIX}${key}`)) {
      this.store.set(`${CONFIG_PREFIX}${key}`, {
        ...defaultDeviceConfig(typeId),
        ...(initialConfig || {}),
      });
    }
  }

  /** Drop a device (block broken or externally removed). */
  unregister(key) {
    const index = { ...this.getAllDeviceKeys() };
    if (key in index) {
      delete index[key];
      this.store.set(INDEX_KEY, index);
    }
    // NOTE: config is intentionally preserved — a transient block-read
    // mismatch (or a break-and-replace at the same spot) must not wipe the
    // device's settings/upgrades. The break handler clears cfg.upgrades
    // itself after dropping the upgrade items.
  }

  /** Device config, materializing defaults on first read. */
  getConfig(key, fallbackTypeId = RS_BLOCKS.IMPORTER) {
    const existing = this.store.get(`${CONFIG_PREFIX}${key}`);
    if (existing) return existing;
    return defaultDeviceConfig(fallbackTypeId);
  }

  /** Persist a device config. */
  saveConfig(key, config) {
    this.store.set(`${CONFIG_PREFIX}${key}`, config);
  }
}
