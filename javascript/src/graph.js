// @ts-check

import { createTokenStorage, deepCopyAndFreeze } from "./immutable.js";
import { createDiagnostic } from "./diagnostics.js";
import { InvalidHandleError } from "./errors.js";
import { encodeVertexKey, encodeEdgeKey, compareBytes } from "./ordering.js";
import { distance, directionAngle } from "./geometry.js";

/**
 * @typedef {Readonly<{
 *   severity: "error" | "warning";
 *   code: string;
 *   entityType: string;
 *   entityId: string | null;
 *   message: string;
 *   detail: Readonly<Record<string, unknown>> | null;
 * }>} PublicDiagnostic
 */

const { token, store, retrieve } = createTokenStorage();

const LOCATION_TYPE_KINDS = new Map([
  [0, "stop"],
  [1, "stop"],
  [2, "entrance"],
  [3, "pathway_node"],
  [4, "boarding_area"],
]);

export class Graph {
  /** @type {undefined} */
  #brand;
  /** @param {unknown} t */
  constructor(t) {
    if (t !== token) {
      throw new InvalidHandleError("Graph");
    }
    Object.freeze(this);
  }
}

/**
 * @param {unknown} handle
 * @returns {Record<string, any>}
 */
export function unwrapGraph(handle) {
  if (!(handle instanceof Graph)) {
    throw new InvalidHandleError("Graph");
  }
  const record = retrieve(token, handle);
  if (record === undefined) {
    throw new InvalidHandleError("Graph");
  }
  return /** @type {Record<string, any>} */ (record);
}

/**
 * @param {Record<string, any>} record
 * @returns {Graph}
 */
export function createGraph(record) {
  const handle = new Graph(token);
  store(token, handle, record);
  return handle;
}

/**
 * @param {unknown} key
 * @returns {Readonly<{ kind: string, id: string | null, element: object | null, pathwayId: string | null, sortBytes: Uint8Array }>}
 */
export function createVertexRecord(key) {
  const sortBytes = encodeVertexKey(key);
  const value = /** @type {Record<string, any>} */ (key);

  /** @type {Record<string, unknown>} */
  const record = {
    kind: value.kind,
    id: value.kind === "elevator_hop" ? null : value.id,
    element: value.kind === "elevator_hop" ? Object.freeze({ ...value.element }) : null,
    pathwayId: value.kind === "elevator_hop" ? value.pathway_id : null,
    sortBytes,
  };

  return /** @type {any} */ (Object.freeze(record));
}

/**
 * @param {unknown} key
 * @returns {Readonly<{ kind: string, from: object, to: object, pathwayId: string | null, sortBytes: Uint8Array }>}
 */
export function createEdgeRecord(key) {
  const sortBytes = encodeEdgeKey(key);
  const value = /** @type {Record<string, any>} */ (key);

  /** @type {Record<string, unknown>} */
  const record = {
    kind: value.kind,
    from: Object.freeze({ ...value.from }),
    to: Object.freeze({ ...value.to }),
    pathwayId: value.kind === "pathway" ? value.pathway_id : null,
    sortBytes,
  };

  return /** @type {any} */ (Object.freeze(record));
}

/**
 * @param {Map<string, ReadonlyArray<Record<string, any>>>} edgeMap
 * @returns {Map<string, ReadonlyArray<Record<string, any>>>}
 */
export function buildAdjacency(edgeMap) {
  const result = new Map();
  for (const [vertexKey, edges] of edgeMap) {
    const sorted = edges.slice().sort((a, b) => compareBytes(a.sortBytes, b.sortBytes));
    const frozen = Object.freeze(sorted.map((e) => Object.isFrozen(e) ? e : Object.freeze({ ...e })));
    result.set(vertexKey, frozen);
  }
  return result;
}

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

/**
 * @param {Record<string, any>} feedRecord
 * @returns {{ graph: Graph, diagnostics: readonly PublicDiagnostic[] }}
 */
export function buildGraph(feedRecord) {
  const stops = /** @type {Map<string, Record<string, unknown>>} */ (feedRecord.stops);
  const pathways = /** @type {Map<string, Record<string, unknown>>} */ (feedRecord.pathways);
  const levels = /** @type {Map<string, Record<string, unknown>>} */ (feedRecord.levels);

  /** @type {PublicDiagnostic[]} */
  const diagnostics = [];

  const levelIndex = new Map();
  for (const [id, rec] of levels) {
    levelIndex.set(id, /** @type {number} */ (rec.levelIndex));
  }

  /** @type {Map<string, Record<string, any>>} */
  const vertices = new Map();
  /** @type {Map<string, string>} */
  const vertexKeys = new Map();

  for (const [id, stop] of stops) {
    const locationType = /** @type {number} */ (stop.locationType);
    const kind = LOCATION_TYPE_KINDS.get(locationType);
    if (kind === undefined) continue;

    const rawLevelId = stop.levelId;
    let resolvedLevel = 0;
    if (rawLevelId !== null) {
      const li = levelIndex.get(rawLevelId);
      if (li !== undefined) {
        resolvedLevel = li;
      } else {
        diagnostics.push(createDiagnostic({
          severity: "warning",
          code: "unresolvable_level",
          entityType: "stops",
          entityId: id,
          message: `stop '${id}' references unknown level '${rawLevelId}'`,
          detail: null,
        }));
      }
    }

    const vertexKeyObj = { space: "v", kind, id };
    const sortBytes = encodeVertexKey(vertexKeyObj);
    const hexKey = bytesToHex(sortBytes);

    const vertexRecord = Object.freeze({
      kind,
      id,
      element: null,
      pathwayId: null,
      sortBytes,
      stopLat: stop.stopLat,
      stopLon: stop.stopLon,
      wheelchairBoarding: /** @type {number} */ (stop.wheelchairBoarding),
      levelIndex: resolvedLevel,
    });

    vertices.set(id, vertexRecord);
    vertexKeys.set(id, hexKey);
  }

  /** @type {Map<string, Record<string, any>[]>} */
  const adjacencyBuilder = new Map();

  /**
   * @param {string} vertexId
   * @param {Record<string, any>} edge
   */
  function addEdge(vertexId, edge) {
    const key = vertexKeys.get(vertexId);
    if (key === undefined) return;
    let list = adjacencyBuilder.get(key);
    if (list === undefined) {
      list = [];
      adjacencyBuilder.set(key, list);
    }
    list.push(edge);
  }

  for (const [, pathway] of pathways) {
    const fromId = /** @type {string} */ (pathway.fromStopId);
    const toId = /** @type {string} */ (pathway.toStopId);
    const fromVertex = vertices.get(fromId);
    const toVertex = vertices.get(toId);
    if (fromVertex === undefined || toVertex === undefined) continue;

    const mode = /** @type {number} */ (pathway.pathwayMode);

    if (mode === 5) {
      buildElevatorEdges(pathway, fromId, toId, fromVertex, toVertex, vertices, vertexKeys, adjacencyBuilder);
      continue;
    }

    const declaredLength = /** @type {number | null} */ (pathway.length);
    const fromStop = /** @type {Record<string, unknown>} */ (stops.get(fromId));
    const toStop = /** @type {Record<string, unknown>} */ (stops.get(toId));
    const fromLat = /** @type {number | null} */ (fromStop.stopLat);
    const fromLon = /** @type {number | null} */ (fromStop.stopLon);
    const toLat = /** @type {number | null} */ (toStop.stopLat);
    const toLon = /** @type {number | null} */ (toStop.stopLon);

    let edgeDistance;
    if (declaredLength !== null && declaredLength > 0) {
      edgeDistance = declaredLength;
    } else if (fromLat !== null && fromLon !== null && toLat !== null && toLon !== null) {
      edgeDistance = distance(fromLat, fromLon, toLat, toLon);
    } else {
      edgeDistance = 0;
    }

    const fromKind = /** @type {string} */ (fromVertex.kind);
    const toKind = /** @type {string} */ (toVertex.kind);

    let forwardAngle;
    let reverseAngle;
    if (fromLat !== null && fromLon !== null && toLat !== null && toLon !== null) {
      forwardAngle = directionAngle(fromLat, fromLon, toLat, toLon);
      reverseAngle = directionAngle(toLat, toLon, fromLat, fromLon);
    } else {
      forwardAngle = Math.PI;
      reverseAngle = Math.PI;
    }

    const forwardKey = {
      space: "e",
      kind: "pathway",
      from: { kind: fromKind, id: fromId },
      to: { kind: toKind, id: toId },
      pathway_id: /** @type {string} */ (pathway.pathwayId),
    };

    const forwardEdge = Object.freeze({
      kind: "pathway",
      from: Object.freeze({ kind: fromKind, id: fromId }),
      to: Object.freeze({ kind: toKind, id: toId }),
      pathwayId: /** @type {string} */ (pathway.pathwayId),
      sortBytes: encodeEdgeKey(forwardKey),
      toVertexKey: vertexKeys.get(toId),
      angle: forwardAngle,
      accessibility: null,
      distance: edgeDistance,
      pathwayMode: mode,
      isBidirectional: /** @type {number} */ (pathway.isBidirectional),
      traversalTime: /** @type {number | null} */ (pathway.traversalTime),
      length: declaredLength,
      stairCount: /** @type {number | null} */ (pathway.stairCount),
      maxSlope: /** @type {number | null} */ (pathway.maxSlope),
      signpostedAs: /** @type {string | null} */ (pathway.signpostedAs),
      reversedSignpostedAs: /** @type {string | null} */ (pathway.reversedSignpostedAs),
      levelDelta: null,
    });

    addEdge(fromId, forwardEdge);

    if (/** @type {number} */ (pathway.isBidirectional) === 1) {
      const reverseKey = {
        space: "e",
        kind: "pathway",
        from: { kind: toKind, id: toId },
        to: { kind: fromKind, id: fromId },
        pathway_id: /** @type {string} */ (pathway.pathwayId),
      };

      const reverseEdge = Object.freeze({
        kind: "pathway",
        from: Object.freeze({ kind: toKind, id: toId }),
        to: Object.freeze({ kind: fromKind, id: fromId }),
        pathwayId: /** @type {string} */ (pathway.pathwayId),
        sortBytes: encodeEdgeKey(reverseKey),
        toVertexKey: vertexKeys.get(fromId),
        angle: reverseAngle,
        accessibility: null,
        distance: edgeDistance,
        pathwayMode: mode,
        isBidirectional: /** @type {number} */ (pathway.isBidirectional),
        traversalTime: /** @type {number | null} */ (pathway.traversalTime),
        length: declaredLength,
        stairCount: /** @type {number | null} */ (pathway.stairCount) !== null
          ? -(/** @type {number} */ (pathway.stairCount)) || 0
          : null,
        maxSlope: /** @type {number | null} */ (pathway.maxSlope),
        signpostedAs: /** @type {string | null} */ (pathway.reversedSignpostedAs),
        reversedSignpostedAs: /** @type {string | null} */ (pathway.signpostedAs),
        levelDelta: null,
      });

      addEdge(toId, reverseEdge);
    }
  }

  for (const [id, stop] of stops) {
    const locationType = /** @type {number} */ (stop.locationType);
    if (locationType !== 4) continue;
    if (!vertices.has(id)) continue;

    const parentStation = /** @type {string | null} */ (stop.parentStation);
    if (parentStation === null) continue;

    const parentStop = stops.get(parentStation);
    if (parentStop === undefined) {
      continue;
    }

    if (!vertices.has(parentStation)) continue;

    const baKind = /** @type {string} */ (vertices.get(id)?.kind);
    const parentKind = "stop";
    const boardingLat = /** @type {number | null} */ (stop.stopLat);
    const boardingLon = /** @type {number | null} */ (stop.stopLon);
    const parentLat = /** @type {number | null} */ (parentStop.stopLat);
    const parentLon = /** @type {number | null} */ (parentStop.stopLon);
    const toParentAngle =
      boardingLat !== null &&
      boardingLon !== null &&
      parentLat !== null &&
      parentLon !== null
        ? directionAngle(boardingLat, boardingLon, parentLat, parentLon)
        : Math.PI;
    const fromParentAngle =
      boardingLat !== null &&
      boardingLon !== null &&
      parentLat !== null &&
      parentLon !== null
        ? directionAngle(parentLat, parentLon, boardingLat, boardingLon)
        : Math.PI;

    const toParentKey = {
      space: "e",
      kind: "pathway",
      from: { kind: baKind, id },
      to: { kind: parentKind, id: parentStation },
      pathway_id: `__boarding_area_${id}_to_parent`,
    };

    const toParentEdge = Object.freeze({
      kind: "pathway",
      from: Object.freeze({ kind: baKind, id }),
      to: Object.freeze({ kind: parentKind, id: parentStation }),
      pathwayId: `__boarding_area_${id}_to_parent`,
      sortBytes: encodeEdgeKey(toParentKey),
      toVertexKey: vertexKeys.get(parentStation),
      angle: toParentAngle,
      accessibility: null,
      distance: 0,
      pathwayMode: 1,
      isBidirectional: 1,
      traversalTime: null,
      length: null,
      stairCount: null,
      maxSlope: null,
      signpostedAs: null,
      reversedSignpostedAs: null,
      levelDelta: null,
    });

    const fromParentKey = {
      space: "e",
      kind: "pathway",
      from: { kind: parentKind, id: parentStation },
      to: { kind: baKind, id },
      pathway_id: `__boarding_area_${id}_from_parent`,
    };

    const fromParentEdge = Object.freeze({
      kind: "pathway",
      from: Object.freeze({ kind: parentKind, id: parentStation }),
      to: Object.freeze({ kind: baKind, id }),
      pathwayId: `__boarding_area_${id}_from_parent`,
      sortBytes: encodeEdgeKey(fromParentKey),
      toVertexKey: vertexKeys.get(id),
      angle: fromParentAngle,
      accessibility: null,
      distance: 0,
      pathwayMode: 1,
      isBidirectional: 1,
      traversalTime: null,
      length: null,
      stairCount: null,
      maxSlope: null,
      signpostedAs: null,
      reversedSignpostedAs: null,
      levelDelta: null,
    });

    addEdge(id, toParentEdge);
    addEdge(parentStation, fromParentEdge);
  }

  const adjacency = buildAdjacency(adjacencyBuilder);

  const graphRecord = Object.freeze({
    vertices,
    adjacency,
  });

  const graph = createGraph(graphRecord);
  const frozenDiagnostics = /** @type {readonly PublicDiagnostic[]} */ (
    deepCopyAndFreeze(diagnostics)
  );

  return { graph, diagnostics: frozenDiagnostics };
}

/**
 * @param {Record<string, unknown>} pathway
 * @param {string} fromId
 * @param {string} toId
 * @param {Record<string, unknown>} fromVertex
 * @param {Record<string, unknown>} toVertex
 * @param {Map<string, Record<string, any>>} vertices
 * @param {Map<string, string>} vertexKeys
 * @param {Map<string, Record<string, any>[]>} adjacencyBuilder
 */
function buildElevatorEdges(pathway, fromId, toId, fromVertex, toVertex, vertices, vertexKeys, adjacencyBuilder) {
  const pathwayId = /** @type {string} */ (pathway.pathwayId);
  const fromKind = /** @type {string} */ (fromVertex.kind);
  const toKind = /** @type {string} */ (toVertex.kind);
  const fromVertexKey = /** @type {string} */ (vertexKeys.get(fromId));
  const toVertexKey = /** @type {string} */ (vertexKeys.get(toId));

  const fromLevel = /** @type {number} */ (fromVertex.levelIndex);
  const toLevel = /** @type {number} */ (toVertex.levelIndex);
  const levelDelta = Math.abs(toLevel - fromLevel);
  const traversalTime = /** @type {number | null} */ (pathway.traversalTime);

  const hop1Key = { space: "v", kind: "elevator_hop", element: { kind: fromKind, id: fromId }, pathway_id: pathwayId };
  const hop2Key = { space: "v", kind: "elevator_hop", element: { kind: toKind, id: toId }, pathway_id: pathwayId };

  const hop1Bytes = encodeVertexKey(hop1Key);
  const hop2Bytes = encodeVertexKey(hop2Key);
  const hop1Hex = bytesToHex(hop1Bytes);
  const hop2Hex = bytesToHex(hop2Bytes);

  const hop1Record = Object.freeze({
    kind: "elevator_hop",
    id: null,
    element: Object.freeze({ kind: fromKind, id: fromId }),
    pathwayId,
    sortBytes: hop1Bytes,
    stopLat: fromVertex.stopLat,
    stopLon: fromVertex.stopLon,
    wheelchairBoarding: 0,
    levelIndex: fromLevel,
  });

  const hop2Record = Object.freeze({
    kind: "elevator_hop",
    id: null,
    element: Object.freeze({ kind: toKind, id: toId }),
    pathwayId,
    sortBytes: hop2Bytes,
    stopLat: toVertex.stopLat,
    stopLon: toVertex.stopLon,
    wheelchairBoarding: 0,
    levelIndex: toLevel,
  });

  vertices.set(`${pathwayId}__hop1`, hop1Record);
  vertices.set(`${pathwayId}__hop2`, hop2Record);

  const boardFwdKey = {
    space: "e",
    kind: "elevator_board",
    from: { kind: fromKind, id: fromId },
    to: { kind: fromKind, id: fromId },
  };

  const boardFwdEdge = Object.freeze({
    kind: "elevator_board",
    from: Object.freeze({ kind: fromKind, id: fromId }),
    to: Object.freeze({ kind: fromKind, id: fromId }),
    pathwayId: null,
    sortBytes: encodeEdgeKey(boardFwdKey),
    toVertexKey: hop1Hex,
    angle: Math.PI,
    accessibility: null,
    distance: 0,
    pathwayMode: 5,
    isBidirectional: /** @type {number} */ (pathway.isBidirectional),
    traversalTime: null,
    length: null,
    stairCount: null,
    maxSlope: null,
    signpostedAs: null,
    reversedSignpostedAs: null,
    levelDelta,
  });

  const hopFwdKey = {
    space: "e",
    kind: "elevator_hop",
    from: { kind: fromKind, id: fromId },
    to: { kind: toKind, id: toId },
  };

  const hopFwdEdge = Object.freeze({
    kind: "elevator_hop",
    from: Object.freeze({ kind: fromKind, id: fromId }),
    to: Object.freeze({ kind: toKind, id: toId }),
    pathwayId: null,
    sortBytes: encodeEdgeKey(hopFwdKey),
    toVertexKey: hop2Hex,
    angle: 0,
    accessibility: "possible",
    distance: 0,
    pathwayMode: 5,
    isBidirectional: /** @type {number} */ (pathway.isBidirectional),
    traversalTime,
    length: null,
    stairCount: null,
    maxSlope: null,
    signpostedAs: null,
    reversedSignpostedAs: null,
    levelDelta,
  });

  const alightFwdKey = {
    space: "e",
    kind: "elevator_alight",
    from: { kind: toKind, id: toId },
    to: { kind: toKind, id: toId },
  };

  const alightFwdEdge = Object.freeze({
    kind: "elevator_alight",
    from: Object.freeze({ kind: toKind, id: toId }),
    to: Object.freeze({ kind: toKind, id: toId }),
    pathwayId: null,
    sortBytes: encodeEdgeKey(alightFwdKey),
    toVertexKey: toVertexKey,
    angle: 0,
    accessibility: null,
    distance: 0,
    pathwayMode: 5,
    isBidirectional: /** @type {number} */ (pathway.isBidirectional),
    traversalTime: null,
    length: null,
    stairCount: null,
    maxSlope: null,
    signpostedAs: null,
    reversedSignpostedAs: null,
    levelDelta,
  });

  let list = adjacencyBuilder.get(fromVertexKey);
  if (list === undefined) {
    list = [];
    adjacencyBuilder.set(fromVertexKey, list);
  }
  list.push(boardFwdEdge);

  let hop1List = adjacencyBuilder.get(hop1Hex);
  if (hop1List === undefined) {
    hop1List = [];
    adjacencyBuilder.set(hop1Hex, hop1List);
  }
  hop1List.push(hopFwdEdge);

  let hop2List = adjacencyBuilder.get(hop2Hex);
  if (hop2List === undefined) {
    hop2List = [];
    adjacencyBuilder.set(hop2Hex, hop2List);
  }
  hop2List.push(alightFwdEdge);

  if (/** @type {number} */ (pathway.isBidirectional) === 1) {
    const boardRevKey = {
      space: "e",
      kind: "elevator_board",
      from: { kind: toKind, id: toId },
      to: { kind: toKind, id: toId },
    };

    const boardRevEdge = Object.freeze({
      kind: "elevator_board",
      from: Object.freeze({ kind: toKind, id: toId }),
      to: Object.freeze({ kind: toKind, id: toId }),
      pathwayId: null,
      sortBytes: encodeEdgeKey(boardRevKey),
      toVertexKey: hop2Hex,
      angle: Math.PI,
      accessibility: null,
      distance: 0,
      pathwayMode: 5,
      isBidirectional: /** @type {number} */ (pathway.isBidirectional),
      traversalTime: null,
      length: null,
      stairCount: null,
      maxSlope: null,
      signpostedAs: null,
      reversedSignpostedAs: null,
      levelDelta,
    });

    const hopRevKey = {
      space: "e",
      kind: "elevator_hop",
      from: { kind: toKind, id: toId },
      to: { kind: fromKind, id: fromId },
    };

    const hopRevEdge = Object.freeze({
      kind: "elevator_hop",
      from: Object.freeze({ kind: toKind, id: toId }),
      to: Object.freeze({ kind: fromKind, id: fromId }),
      pathwayId: null,
      sortBytes: encodeEdgeKey(hopRevKey),
      toVertexKey: hop1Hex,
      angle: 0,
      accessibility: "possible",
      distance: 0,
      pathwayMode: 5,
      isBidirectional: /** @type {number} */ (pathway.isBidirectional),
      traversalTime,
      length: null,
      stairCount: null,
      maxSlope: null,
      signpostedAs: null,
      reversedSignpostedAs: null,
      levelDelta,
    });

    const alightRevKey = {
      space: "e",
      kind: "elevator_alight",
      from: { kind: fromKind, id: fromId },
      to: { kind: fromKind, id: fromId },
    };

    const alightRevEdge = Object.freeze({
      kind: "elevator_alight",
      from: Object.freeze({ kind: fromKind, id: fromId }),
      to: Object.freeze({ kind: fromKind, id: fromId }),
      pathwayId: null,
      sortBytes: encodeEdgeKey(alightRevKey),
      toVertexKey: fromVertexKey,
      angle: 0,
      accessibility: null,
      distance: 0,
      pathwayMode: 5,
      isBidirectional: /** @type {number} */ (pathway.isBidirectional),
      traversalTime: null,
      length: null,
      stairCount: null,
      maxSlope: null,
      signpostedAs: null,
      reversedSignpostedAs: null,
      levelDelta,
    });

    let toList = adjacencyBuilder.get(toVertexKey);
    if (toList === undefined) {
      toList = [];
      adjacencyBuilder.set(toVertexKey, toList);
    }
    toList.push(boardRevEdge);

    hop2List.push(hopRevEdge);
    hop1List.push(alightRevEdge);
  }
}
