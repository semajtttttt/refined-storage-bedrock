/**
 * Chunked JSON persistence layer backed by Minecraft Bedrock World Dynamic Properties.
 * Transparently splits large payloads across multiple properties to stay under the 32KB limit.
 */

import { CHUNK_SIZE } from "../config.js";

export class ChunkedStore {
  /**
   * @param {object} backend Object exposing getDynamicProperty(id) and setDynamicProperty(id, value)
   * @param {number} [chunkSize]
   */
  constructor(backend, chunkSize = CHUNK_SIZE) {
    this.backend = backend;
    this.chunkSize = chunkSize;
    this.cache = new Map();
  }

  /**
   * Load and parse a JSON value by key, returning defaultValue if missing or corrupted.
   */
  /** Read a stored value (auto-reassembles `key#len`-chunked payloads). */
  get(key, defaultValue = null) {
    if (this.cache.has(key)) {
      return this.cache.get(key);
    }

    const meta = this.backend.getDynamicProperty(`${key}:len`);
    if (typeof meta !== "number" || meta <= 0) {
      return defaultValue;
    }

    const parts = [];
    for (let i = 0; i < meta; i++) {
      const part = this.backend.getDynamicProperty(`${key}:${i}`);
      if (typeof part !== "string") {
        return defaultValue;
      }
      parts.push(part);
    }

    try {
      const parsed = JSON.parse(parts.join(""));
      this.cache.set(key, parsed);
      return parsed;
    } catch {
      return defaultValue;
    }
  }

  /**
   * Serialize and persist a JSON value across chunks, removing any leftover chunks from prior writes.
   */
  /** Write a value, splitting into sub-32k chunks when needed and
             clearing stale trailing chunks on shrink. */
  set(key, value) {
    this.cache.set(key, value);
    const json = JSON.stringify(value);
    const prevLen = this.backend.getDynamicProperty(`${key}:len`);
    const prevCount = typeof prevLen === "number" ? prevLen : 0;

    const chunkCount = Math.max(1, Math.ceil(json.length / this.chunkSize));
    for (let i = 0; i < chunkCount; i++) {
      const slice = json.slice(i * this.chunkSize, (i + 1) * this.chunkSize);
      this.backend.setDynamicProperty(`${key}:${i}`, slice);
    }
    this.backend.setDynamicProperty(`${key}:len`, chunkCount);

    // Clean up obsolete trailing chunks if the payload shrank
    for (let i = chunkCount; i < prevCount; i++) {
      this.backend.setDynamicProperty(`${key}:${i}`, undefined);
    }
  }

  /**
   * Delete all chunks associated with key.
   */
  /** Drop a key and any chunk siblings. */
  delete(key) {
    this.cache.delete(key);
    const prevLen = this.backend.getDynamicProperty(`${key}:len`);
    const prevCount = typeof prevLen === "number" ? prevLen : 0;
    for (let i = 0; i < prevCount; i++) {
      this.backend.setDynamicProperty(`${key}:${i}`, undefined);
    }
    this.backend.setDynamicProperty(`${key}:len`, undefined);
  }

  /** Drop the in-memory read cache (tests / world reload). */
  clearCache() {
    this.cache.clear();
  }
}
