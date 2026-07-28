// @ts-check

import { unwrapGraph } from "./graph.js";
import { encodeQueueKey, compareBytes } from "./ordering.js";
import { traverseEdge } from "./traversal.js";

/**
 * @param {Uint8Array} bytes
 * @returns {string}
 */
function bytesToHex(bytes) {
  let hex = "";
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex;
}

class MinHeap {
  constructor() {
    /** @type {Array<{queueKey: Uint8Array, weight: number, vertexHex: string, state: object}>} */
    this.entries = [];
  }

  get size() {
    return this.entries.length;
  }

  /**
   * @param {{queueKey: Uint8Array, weight: number, vertexHex: string, state: object}} entry
   */
  push(entry) {
    this.entries.push(entry);
    this.bubbleUp(this.entries.length - 1);
  }

  /**
   * @returns {{queueKey: Uint8Array, weight: number, vertexHex: string, state: object} | undefined}
   */
  pop() {
    const entries = this.entries;
    if (entries.length === 0) return undefined;
    const top = entries[0];
    const last = entries.pop();
    if (entries.length > 0 && last !== undefined) {
      entries[0] = last;
      this.sinkDown(0);
    }
    return top;
  }

  /**
   * @param {number} i
   */
  bubbleUp(i) {
    const entries = this.entries;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (compareBytes(entries[i].queueKey, entries[parent].queueKey) >= 0) break;
      const tmp = entries[i];
      entries[i] = entries[parent];
      entries[parent] = tmp;
      i = parent;
    }
  }

  /**
   * @param {number} i
   */
  sinkDown(i) {
    const entries = this.entries;
    const length = entries.length;
    while (true) {
      let smallest = i;
      const left = 2 * i + 1;
      const right = 2 * i + 2;

      if (left < length && compareBytes(entries[left].queueKey, entries[smallest].queueKey) < 0) {
        smallest = left;
      }
      if (right < length && compareBytes(entries[right].queueKey, entries[smallest].queueKey) < 0) {
        smallest = right;
      }
      if (smallest === i) break;

      const tmp = entries[i];
      entries[i] = entries[smallest];
      entries[smallest] = tmp;
      i = smallest;
    }
  }
}

/**
 * @param {import("./graph.js").Graph} graph
 * @param {string} fromId
 * @param {string} toId
 * @param {object} preferences
 * @param {boolean} wheelchair
 * @returns {{states: Array<{vertex: any, edge: any | null, weight: number, elapsedMs: bigint}>, tieCount: number} | null}
 */
export function search(graph, fromId, toId, preferences, wheelchair) {
  const record = /** @type {Record<string, any>} */ (unwrapGraph(graph));
  const vertices = /** @type {Map<string, any>} */ (record.vertices);
  const adjacency = /** @type {Map<string, ReadonlyArray<any>>} */ (record.adjacency);

  const fromVertex = vertices.get(fromId);
  const toVertex = vertices.get(toId);
  if (fromVertex === undefined || toVertex === undefined) return null;

  const fromHex = bytesToHex(fromVertex.sortBytes);
  const toHex = bytesToHex(toVertex.sortBytes);

  if (fromHex === toHex) {
    return {
      states: [{ vertex: fromVertex, edge: null, weight: 0, elapsedMs: 0n }],
      tieCount: 0,
    };
  }

  /** @type {Map<string, object>} */
  const vertexByKey = new Map();
  for (const [, v] of vertices) {
    vertexByKey.set(bytesToHex(/** @type {any} */ (v).sortBytes), v);
  }

  const originState = Object.freeze({ weight: 0, elapsedMs: 0n, prev: null, edge: null, vertex: fromVertex });

  /** @type {Map<string, {weight: number, state: object}>} */
  const best = new Map();
  best.set(fromHex, { weight: 0, state: originState });

  /** @type {Set<string>} */
  const settled = new Set();

  let tieCount = 0;

  const heap = new MinHeap();
  const originQueueKey = encodeQueueKey(0, fromVertex.sortBytes);
  heap.push({ queueKey: originQueueKey, weight: 0, vertexHex: fromHex, state: originState });

  while (heap.size > 0) {
    const entry = heap.pop();
    if (entry === undefined) break;

    const { vertexHex, weight, state } = entry;

    if (settled.has(vertexHex)) continue;

    const incumbent = best.get(vertexHex);
    if (incumbent === undefined || weight > incumbent.weight) continue;

    settled.add(vertexHex);

    if (vertexHex === toHex) {
      const states = reconstructChain(state);
      return { states, tieCount };
    }

    const edges = adjacency.get(vertexHex);
    if (edges === undefined) continue;

    for (let i = 0; i < edges.length; i++) {
      const edge = edges[i];
      const targetHex = /** @type {string} */ (edge.toVertexKey);

      if (settled.has(targetHex)) continue;

      const targetVertex = vertexByKey.get(targetHex);
      if (targetVertex === undefined) continue;

      const inaccessible = wheelchair && /** @type {any} */ (targetVertex).wheelchairBoarding === 2;
      const options = { wheelchair, inaccessible };

      const result = traverseEdge(edge, /** @type {any} */ (state), preferences, options);
      if (result === null) continue;

      if (!Number.isFinite(result.weight)) continue;

      const existing = best.get(targetHex);

      if (existing === undefined || result.weight < existing.weight) {
        const newState = Object.freeze({
          weight: result.weight,
          elapsedMs: result.elapsedMs,
          prev: state,
          edge,
          vertex: targetVertex,
        });
        best.set(targetHex, { weight: result.weight, state: newState });
        const queueKey = encodeQueueKey(result.weight, /** @type {any} */ (targetVertex).sortBytes);
        heap.push({ queueKey, weight: result.weight, vertexHex: targetHex, state: newState });
      } else if (result.weight === existing.weight) {
        tieCount++;
      }
    }
  }

  return null;
}

/**
 * @param {any} state
 * @returns {Array<{vertex: object, edge: object | null, weight: number, elapsedMs: bigint}>}
 */
function reconstructChain(state) {
  const chain = [];
  let cur = state;
  while (cur !== null) {
    chain.push({ vertex: cur.vertex, edge: cur.edge, weight: cur.weight, elapsedMs: cur.elapsedMs });
    cur = cur.prev;
  }
  chain.reverse();
  return chain;
}
