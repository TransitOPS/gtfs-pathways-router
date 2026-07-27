// @ts-check

import { createTokenStorage } from "./immutable.js";
import { InvalidHandleError } from "./errors.js";
import { encodeVertexKey, encodeEdgeKey } from "./ordering.js";

const { token, store, retrieve } = createTokenStorage();

export class Graph {
  constructor(t) {
    if (t !== token) {
      throw new InvalidHandleError("Graph");
    }
    Object.freeze(this);
  }
}

/**
 * @param {unknown} handle
 * @returns {object}
 */
export function unwrapGraph(handle) {
  if (!(handle instanceof Graph)) {
    throw new InvalidHandleError("Graph");
  }
  const record = retrieve(token, handle);
  if (record === undefined) {
    throw new InvalidHandleError("Graph");
  }
  return /** @type {object} */ (record);
}

/**
 * @param {object} record
 * @returns {Graph}
 */
export function createGraph(record) {
  const handle = new Graph(token);
  store(token, handle, record);
  return handle;
}

/**
 * @param {object} key
 * @returns {Readonly<{ kind: string, id: string | null, element: object | null, pathwayId: string | null, sortBytes: Uint8Array }>}
 */
export function createVertexRecord(key) {
  const sortBytes = encodeVertexKey(key);

  /** @type {Record<string, unknown>} */
  const record = {
    kind: key.kind,
    id: key.kind === "elevator_hop" ? null : key.id,
    element: key.kind === "elevator_hop" ? Object.freeze({ ...key.element }) : null,
    pathwayId: key.kind === "elevator_hop" ? key.pathway_id : null,
    sortBytes,
  };

  return /** @type {any} */ (Object.freeze(record));
}

/**
 * @param {object} key
 * @returns {Readonly<{ kind: string, from: object, to: object, pathwayId: string | null, sortBytes: Uint8Array }>}
 */
export function createEdgeRecord(key) {
  const sortBytes = encodeEdgeKey(key);

  /** @type {Record<string, unknown>} */
  const record = {
    kind: key.kind,
    from: Object.freeze({ ...key.from }),
    to: Object.freeze({ ...key.to }),
    pathwayId: key.kind === "pathway" ? key.pathway_id : null,
    sortBytes,
  };

  return /** @type {any} */ (Object.freeze(record));
}

/**
 * @param {Map<string, ReadonlyArray<object>>} edgeMap
 * @returns {Map<string, ReadonlyArray<object>>}
 */
export function buildAdjacency(edgeMap) {
  const result = new Map();
  for (const [vertexKey, edges] of edgeMap) {
    const frozen = Object.freeze(edges.map((e) => Object.isFrozen(e) ? e : Object.freeze({ ...e })));
    result.set(vertexKey, frozen);
  }
  return result;
}
