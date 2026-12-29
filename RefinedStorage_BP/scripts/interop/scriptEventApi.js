/**
 * Cross-Addon ScriptEvent Interop API (`rs:*`).
 *
 * Allows any other Bedrock add-on (or player via `/scriptevent`) to:
 *  - Register custom fluids (`rs:register_fluid`)
 *  - Push/pull items into/from an RS network (`rs:device_push_item`, `rs:device_pull_item`)
 *  - Push/pull fluids (in mB) into/from an RS network (`rs:device_push_fluid`, `rs:device_pull_fluid`)
 *  - Query network stats & storage contents (`rs:query_network`)
 */

import { discoverNetwork } from "../network/networkGraph.js";

export class ScriptEventInterop {
  /**
   * @param {object} deps
   * @param {import("../network/networkManager.js").NetworkManager} deps.networkManager
   * @param {import("../storage/fluidManager.js").FluidRegistry} deps.fluidRegistry
   * @param {(dimId: string) => object|null} deps.getDimension
   * @param {(eventId: string, message: string) => void} deps.sendScriptEvent
   */
  constructor(deps) {
    this.networkManager = deps.networkManager;
    this.fluidRegistry = deps.fluidRegistry;
    this.iconResolver = deps.iconResolver || null;
    this.getDimension = deps.getDimension;
    this.sendScriptEvent = deps.sendScriptEvent;
  }

  /** Send a response back over the requested reply ScriptEvent channel. */
  _reply(replyEvent, payload) {
    if (replyEvent && typeof replyEvent === "string" && replyEvent.includes(":")) {
      this.sendScriptEvent(replyEvent, JSON.stringify(payload));
    }
  }

  /**
   * Handle an incoming ScriptEvent `{ id, message }`.
   * Returns a structured result object (also sent via `replyEvent` if requested).
   */
  handleEvent(id, message) {
    let data;
    try {
      data = message ? JSON.parse(message) : {};
    } catch {
      return { ok: false, error: "Invalid JSON payload" };
    }

    if (id === "rs:register_item_icon") {
      if (!data.typeId || !data.texture) {
        const result = { ok: false, error: "Requires typeId and texture path" };
        this._reply(data.replyEvent, result);
        return result;
      }
      this.iconResolver?.registerIcon(data.typeId, data.texture);
      const result = { ok: true, typeId: data.typeId, texture: data.texture };
      this._reply(data.replyEvent, result);
      return result;
    }

    if (id === "rs:register_fluid") {
      try {
        const registered = this.fluidRegistry.registerFluid(data);
        const result = { ok: true, fluid: registered };
        this._reply(data.replyEvent, result);
        return result;
      } catch (err) {
        const result = { ok: false, error: String(err.message || err) };
        this._reply(data.replyEvent, result);
        return result;
      }
    }

    // All remaining endpoints target an RS network at (dim, x, y, z)
    const dim = this.getDimension(data.dim || "minecraft:overworld");
    if (!dim || typeof data.x !== "number" || typeof data.y !== "number" || typeof data.z !== "number") {
      const result = { ok: false, error: "Missing dim/x/y/z coordinates of an RS network node" };
      this._reply(data.replyEvent, result);
      return result;
    }

    const network = discoverNetwork(dim, { x: data.x, y: data.y, z: data.z });
    if (!network.active) {
      const result = { ok: false, error: network.conflict ? "Multiple controllers on network" : "No active RS Controller found" };
      this._reply(data.replyEvent, result);
      return result;
    }

    let result;
    switch (id) {
      case "rs:device_push_item": {
        const item = data.item || { typeId: data.typeId };
        const amount = Math.max(0, Math.floor(Number(data.amount) || 0));
        if (!item?.typeId || amount <= 0) {
          result = { ok: false, error: "Requires item.typeId and positive amount" };
          break;
        }
        const res = this.networkManager.insertSerializedItem(network, dim, item, amount);
        result = { ok: true, ...res };
        break;
      }
      case "rs:device_pull_item": {
        const amount = Math.max(0, Math.floor(Number(data.amount) || 0));
        if (!data.typeId || amount <= 0) {
          result = { ok: false, error: "Requires typeId and positive amount" };
          break;
        }
        const res = this.networkManager.extractByTypeId(network, dim, data.typeId, amount);
        result = { ok: true, ...res };
        break;
      }
      case "rs:device_push_fluid": {
        const amountMb = Math.max(0, Math.floor(Number(data.amountMb) || 0));
        if (!data.fluidId || amountMb <= 0) {
          result = { ok: false, error: "Requires fluidId and positive amountMb" };
          break;
        }
        const res = this.networkManager.insertFluid(network, data.fluidId, amountMb);
        result = { ok: true, ...res };
        break;
      }
      case "rs:device_pull_fluid": {
        const amountMb = Math.max(0, Math.floor(Number(data.amountMb) || 0));
        if (!data.fluidId || amountMb <= 0) {
          result = { ok: false, error: "Requires fluidId and positive amountMb" };
          break;
        }
        const res = this.networkManager.extractFluid(network, data.fluidId, amountMb);
        result = { ok: true, ...res };
        break;
      }
      case "rs:query_network": {
        result = {
          ok: true,
          stats: this.networkManager.getStats(network),
          items: this.networkManager.listItems(network, dim),
          fluids: this.networkManager.listFluids(network),
        };
        break;
      }
      default:
        result = { ok: false, error: `Unknown event id: ${id}` };
    }

    this._reply(data.replyEvent, result);
    return result;
  }
}
