import { unwrapGraph } from "../../src/graph.js";

/** @param {unknown} graphHandle */
export function projectGraph(graphHandle) {
  return unwrapGraph(graphHandle);
}

/** @param {unknown} graphHandle */
export function projectVertices(graphHandle) {
  const record = /** @type {Record<string, any>} */ (unwrapGraph(graphHandle));
  return record.vertices;
}

/** @param {unknown} graphHandle */
export function projectAdjacency(graphHandle) {
  const record = /** @type {Record<string, any>} */ (unwrapGraph(graphHandle));
  return record.adjacency;
}

/** @param {unknown} graphHandle */
export function projectEdges(graphHandle) {
  const record = /** @type {Record<string, any>} */ (unwrapGraph(graphHandle));
  /** @type {any[]} */
  const edges = [];
  for (const list of record.adjacency.values()) {
    for (const edge of list) {
      edges.push(edge);
    }
  }
  return edges;
}

/** @param {Uint8Array} bytes */
export function bytesToHex(bytes) {
  let hex = "";
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex;
}
