/**
 * BFS Network Graph discovery for Refined Storage Bedrock.
 * Discovers all connected RS blocks across 6 orthogonal directions starting from any node.
 *
 * Relay gating: a Relay with pass-through disabled (or blocked by its redstone
 * mode) is recorded as a node but does not expand the search — this splits the
 * network exactly like the Java mod.
 *
 * Network Transmitter links: a transmitter holding a bound receiver position
 * extends the search to that receiver's location (possibly another dimension),
 * which effectively merges both cable graphs into one network.
 */

import {
  ALL_DIRECTIONS,
  CARDINAL_OFFSETS,
  MAX_NETWORK_NODES,
  NETWORK_NODE_IDS,
  RS_BLOCKS,
  addVec,
  posKey,
} from "../config.js";

// Lazily wired by main.js (avoids a module dependency cycle).
let _getDimension = null;
let _getDeviceConfig = null;

/**
 * @param {{getDimension?: Function, getDeviceConfig?: Function}} deps
 *   getDimension(dimId) -> Dimension|null
 *   getDeviceConfig(posKey) -> device config object|null
 */
/** Inject the RS_BLOCKS table + device registry handle used by the *  * BFS (avoids an import cycle with config.js). */
export function configureNetworkGraph(deps) {
  _getDimension = deps.getDimension || null;
  _getDeviceConfig = deps.getDeviceConfig || null;
}

/**
 * Whether a relay (or any gated conductor) currently lets the signal pass.
 */
/** A cable/device conducts the network unless dyed-cut, disabled, or *  * gated by relay/redstone state. */
function isConductorOpen(key, block) {
  const cfg = _getDeviceConfig ? _getDeviceConfig(key) : null;
  if (!cfg) return true;
  if (cfg.passThrough === false) return false;
  const mode = cfg.redstoneMode || "ignore";
  if (mode === "ignore") return true;
  let power = 0;
  try {
    power = block.getRedstonePower ? block.getRedstonePower() || 0 : 0;
  } catch {
    power = 0;
  }
  if (mode === "high") return power > 0;
  if (mode === "low") return power === 0;
  return true;
}

/**
 * Traverse connected RS network nodes starting at `startLocation` in `dimension`.
 */
/** BFS from a position over conductors -> {active, blocks, controllers, *  * devices, securityManagers}. Flags dual-controller conflict as inactive. */
export function discoverNetwork(dimension, startLocation, maxNodes = MAX_NETWORK_NODES) {
  const dimensionId = dimension.id;
  const visited = new Set();
  const queue = [
    {
      dimensionId,
      loc: {
        x: Math.floor(startLocation.x),
        y: Math.floor(startLocation.y),
        z: Math.floor(startLocation.z),
      },
    },
  ];

  const network = {
    dimensionId,
    nodes: [],
    controllers: [],
    diskDrives: [],
    grids: [],
    importers: [],
    exporters: [],
    externalStorages: [],
    fluidImporters: [],
    fluidExporters: [],
    interfaces: [],
    cables: [],
    crafters: [],
    detectors: [],
    relays: [],
    wirelessTransmitters: [],
    storageMonitors: [],
    diskInterfaces: [],
    autocraftingMonitors: [],
    autocrafterManagers: [],
    securityManagers: [],
    networkTransmitters: [],
    networkReceivers: [],
    patternTerminals: [],
    storageBlocks: [],
    active: false,
    conflict: false,
  };
  let netColor = null;

  while (queue.length > 0 && visited.size < maxNodes) {
    const { dimensionId: dimId, loc } = queue.shift();
    const key = posKey(dimId, loc);
    if (visited.has(key)) continue;

    let dim = dimId === dimensionId ? dimension : null;
    if (!dim && _getDimension) {
      try {
        dim = _getDimension(dimId);
      } catch {
        dim = null;
      }
    }
    if (!dim) continue;

    let block;
    try {
      block = dim.getBlock(loc);
    } catch {
      continue;
    }
    if (!block || !NETWORK_NODE_IDS.has(block.typeId)) continue;

    // Dyed networks: the seed node's rs:color defines the network's color;
    // blocks of another dye color are adjacent but NOT connected. Uncolored
    // ("default") nodes form their own network — dye to bridge.
    let nodeColor = "default";
    try {
      nodeColor = block.permutation.getState("rs:dyed")
        ? block.permutation.getState("rs:color")
        : "default";
    } catch {}
    if (netColor === null) netColor = nodeColor;
    if (nodeColor !== netColor) continue;

    visited.add(key);
    const node = { key, dimensionId: dimId, location: loc, typeId: block.typeId, block };
    network.nodes.push(node);

    switch (block.typeId) {
      case RS_BLOCKS.CONTROLLER:
      case RS_BLOCKS.CREATIVE_CONTROLLER:
        network.controllers.push(node);
        break;
      case RS_BLOCKS.DISK_DRIVE:
        network.diskDrives.push(node);
        break;
      case RS_BLOCKS.GRID:
      case RS_BLOCKS.CRAFTING_GRID:
      case RS_BLOCKS.FLUID_GRID:
        network.grids.push(node);
        break;
      case RS_BLOCKS.IMPORTER:
        network.importers.push(node);
        break;
      case RS_BLOCKS.EXPORTER:
        network.exporters.push(node);
        break;
      case RS_BLOCKS.EXTERNAL_STORAGE:
        network.externalStorages.push(node);
        break;
      case RS_BLOCKS.FLUID_IMPORTER:
        network.fluidImporters.push(node);
        break;
      case RS_BLOCKS.FLUID_EXPORTER:
        network.fluidExporters.push(node);
        break;
      case RS_BLOCKS.INTERFACE:
        network.interfaces.push(node);
        break;
      case RS_BLOCKS.CABLE:
        network.cables.push(node);
        break;
      case RS_BLOCKS.CRAFTER:
        network.crafters.push(node);
        break;
      case RS_BLOCKS.DETECTOR:
        network.detectors.push(node);
        break;
      case RS_BLOCKS.RELAY:
        network.relays.push(node);
        break;
      case RS_BLOCKS.WIRELESS_TRANSMITTER:
        network.wirelessTransmitters.push(node);
        break;
      case RS_BLOCKS.STORAGE_MONITOR:
        network.storageMonitors.push(node);
        break;
      case RS_BLOCKS.DISK_INTERFACE:
        network.diskInterfaces.push(node);
        break;
      case RS_BLOCKS.AUTOCRAFTING_MONITOR:
        network.autocraftingMonitors.push(node);
        break;
      case RS_BLOCKS.AUTOCRAFTER_MANAGER:
        network.autocrafterManagers.push(node);
        break;
      case RS_BLOCKS.SECURITY_MANAGER:
        network.securityManagers.push(node);
        break;
      case RS_BLOCKS.NETWORK_TRANSMITTER:
        network.networkTransmitters.push(node);
        break;
      case RS_BLOCKS.NETWORK_RECEIVER:
        network.networkReceivers.push(node);
        break;
      case RS_BLOCKS.PATTERN_TERMINAL:
        network.patternTerminals.push(node);
        break;
      default:
        if (block.typeId.includes("storage_block")) {
          network.storageBlocks.push(node);
        }
        break;
    }

    // A closed relay stops signal propagation beyond itself.
    if (block.typeId === RS_BLOCKS.RELAY && !isConductorOpen(key, block)) {
      continue;
    }

    // A network transmitter linked to a receiver bridges to the remote end.
    if (block.typeId === RS_BLOCKS.NETWORK_TRANSMITTER && _getDeviceConfig) {
      const cfg = _getDeviceConfig(key);
      const receiverKey = cfg && cfg.receiverKey;
      if (typeof receiverKey === "string" && receiverKey.includes("|") && !visited.has(receiverKey)) {
        const rDim = receiverKey.split("|")[0];
        const parts = receiverKey.split("|")[1].split(",").map(Number);
        if (parts.length === 3 && parts.every((n) => Number.isFinite(n))) {
          queue.push({ dimensionId: rDim, loc: { x: parts[0], y: parts[1], z: parts[2] } });
        }
      }
    }

    for (const dir of ALL_DIRECTIONS) {
      const next = addVec(loc, CARDINAL_OFFSETS[dir]);
      const nextKey = posKey(dimId, next);
      if (!visited.has(nextKey)) {
        queue.push({ dimensionId: dimId, loc: next });
      }
    }
  }

  network.conflict = network.controllers.length > 1;
  network.active = network.controllers.length === 1;
  network.color = netColor || "default";
  return network;
}
