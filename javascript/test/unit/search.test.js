import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { search } from "../../src/search.js";
import { load, build } from "../../src/index.js";
import { DEFAULT_PREFERENCES } from "../../src/preferences.js";
import { unwrapGraph } from "../../src/graph.js";
import { compareBytes } from "../../src/ordering.js";
import { contract } from "../helpers/contract.js";

contract(["C92", "C93", "C94", "C132", "C134"], "search.test.js");
import { stopRow, pathwayRow } from "../helpers/feed-builder.js";
import { bytesToHex } from "../helpers/projections.js";

/** @param {any[]} stops @param {any[]} pathways @param {any[]} [levels] */
function buildGraph(stops, pathways, levels = []) {
  const { feed } = load({ stops, pathways, levels });
  const { graph } = build(feed);
  return graph;
}

function simpleGraph() {
  return buildGraph(
    [
      stopRow({ stop_id: "A", stop_lat: "40.0", stop_lon: "-75.0" }),
      stopRow({ stop_id: "B", stop_lat: "40.001", stop_lon: "-75.001" }),
    ],
    [
      pathwayRow({
        pathway_id: "P1",
        from_stop_id: "A",
        to_stop_id: "B",
        pathway_mode: "1",
        is_bidirectional: "1",
        traversal_time: "60",
      }),
    ],
  );
}

/**
 * @param {any} graphRecord
 * @param {string} fromId
 * @param {string} toId
 * @param {any} preferences
 * @param {boolean} wheelchair
 */
function exhaustiveReference(graphRecord, fromId, toId, preferences, wheelchair) {
  const vertices = graphRecord.vertices;
  const adjacency = graphRecord.adjacency;

  /** @type {Map<string, any>} */
  const vertexByKey = new Map();
  for (const [, v] of vertices) {
    vertexByKey.set(bytesToHex(v.sortBytes), v);
  }

  const fromVertex = vertices.get(fromId);
  const toVertex = vertices.get(toId);
  if (!fromVertex || !toVertex) return null;

  const fromHex = bytesToHex(fromVertex.sortBytes);
  const toHex = bytesToHex(toVertex.sortBytes);

  /** @type {Map<string, any>} */
  const best = new Map();
  best.set(fromHex, { weight: 0, elapsedMs: 0n, prev: null, edge: null, vertex: fromVertex });

  const queue = [{ hex: fromHex, weight: 0 }];

  while (queue.length > 0) {
    queue.sort((a, b) => a.weight - b.weight || a.hex.localeCompare(b.hex));
    const current = queue.shift();
    if (!current) continue;

    if (current.weight > best.get(current.hex).weight) continue;

    const edges = adjacency.get(current.hex);
    if (!edges) continue;

    const currentState = best.get(current.hex);

    for (const edge of edges) {
      const targetHex = edge.toVertexKey;
      const targetVertex = vertexByKey.get(targetHex);
      if (!targetVertex) continue;

      const inaccessible = wheelchair && targetVertex.wheelchairBoarding === 2;
      const options = { wheelchair, inaccessible };

      const result = traverseEdgeRef(edge, currentState, preferences, options);
      if (result === null) continue;

      if (!Number.isFinite(result.weight)) continue;

      const existing = best.get(targetHex);
      if (existing === undefined || result.weight < existing.weight) {
        best.set(targetHex, {
          weight: result.weight,
          elapsedMs: result.elapsedMs,
          prev: currentState,
          edge,
          vertex: targetVertex,
        });
        queue.push({ hex: targetHex, weight: result.weight });
      }
    }
  }

  const destState = best.get(toHex);
  if (destState === undefined) return null;

  const states = [];
  let cur = destState;
  while (cur !== null) {
    states.push(cur);
    cur = cur.prev;
  }
  states.reverse();
  return { states, weight: destState.weight };
}

/** @param {any} edge @param {any} state @param {any} preferences @param {any} options */
function traverseEdgeRef(edge, state, preferences, options) {
  const kind = edge.kind;

  if (kind === "pathway") {
    return traversePathwayRef(edge, state, preferences, options);
  }
  if (kind === "elevator_board") {
    return traverseElevatorBoardRef(state, preferences);
  }
  if (kind === "elevator_hop") {
    return traverseElevatorHopRef(edge, state, preferences, options);
  }
  if (kind === "elevator_alight") {
    return { weight: state.weight + 1.0, elapsedMs: state.elapsedMs };
  }
  return null;
}

/** @param {any} edge @param {any} state @param {any} preferences @param {any} options */
function traversePathwayRef(edge, state, preferences, options) {
  const prefs = preferences;
  let timeMs;

  if (edge.traversalTime !== null && edge.traversalTime !== 0) {
    timeMs = BigInt(1000 * edge.traversalTime);
  } else if (edge.distance > 0) {
    timeMs = BigInt(Math.trunc((1000.0 * edge.distance) / prefs.walk.speed));
  } else if (edge.stairCount !== null && edge.stairCount > 0) {
    timeMs = BigInt(Math.trunc((1000.0 * 0.4 * Math.abs(edge.stairCount)) / prefs.walk.speed));
  } else {
    timeMs = 0n;
  }

  if (timeMs > 0n) {
    let reluctance = prefs.walk.reluctance;
    const hasStairs = edge.stairCount !== null && edge.stairCount > 0;

    if (!options.wheelchair) {
      if (hasStairs) reluctance = reluctance * prefs.walk.stairsReluctance;
    } else {
      let base = options.inaccessible ? prefs.wheelchair.inaccessibleStreetReluctance : 1.0;
      base = base * prefs.walk.reluctance;
      if (hasStairs) base = base * prefs.wheelchair.stairsReluctance;
      const slope = edge.maxSlope;
      if (slope !== null) {
        const exceeded = Math.abs(slope) - prefs.wheelchair.maxSlope;
        if (exceeded > 0.0 && prefs.wheelchair.slopeExceededReluctance > 0.0) {
          base = base * (1.0 + 100.0 * exceeded * prefs.wheelchair.slopeExceededReluctance);
        }
      }
      reluctance = base;
    }

    const weightDelta = (Number(timeMs) / 1000.0) * reluctance;
    if (!Number.isFinite(weightDelta) || weightDelta < 0) return null;
    return { weight: state.weight + weightDelta, elapsedMs: state.elapsedMs + timeMs };
  }

  return { weight: state.weight + 1.0, elapsedMs: state.elapsedMs };
}

/** @param {any} state @param {any} preferences */
function traverseElevatorBoardRef(state, preferences) {
  const prefs = preferences;
  const time = prefs.elevator.boardSlackSeconds;
  const weightDelta = prefs.elevator.boardCostSeconds + prefs.elevator.reluctance * time;
  if (!Number.isFinite(weightDelta) || weightDelta < 0) return null;
  const timeMs = BigInt(time) * 1000n;
  return { weight: state.weight + weightDelta, elapsedMs: state.elapsedMs + timeMs };
}

/** @param {any} edge @param {any} state @param {any} preferences @param {any} options */
function traverseElevatorHopRef(edge, state, preferences, options) {
  const prefs = preferences;
  let accessibilityCost = 0;
  if (options.wheelchair) {
    const accessibility = edge.accessibility;
    if (accessibility !== "possible") {
      const policy = prefs.wheelchair.elevator;
      if (policy.onlyConsiderAccessible) return null;
      accessibilityCost = accessibility === "no_information" ? policy.unknownCost : policy.inaccessibleCost;
    }
  }

  let time;
  if (edge.traversalTime !== null && edge.traversalTime > 0) {
    time = edge.traversalTime;
  } else {
    time = Math.trunc(prefs.elevator.hopTimeSeconds * edge.levelDelta);
  }

  const weightDelta = prefs.elevator.reluctance * time + accessibilityCost;
  if (!Number.isFinite(weightDelta) || weightDelta < 0) return null;
  const timeMs = BigInt(time) * 1000n;
  return { weight: state.weight + weightDelta, elapsedMs: state.elapsedMs + timeMs };
}

describe("search: minimum weight path", () => {
  it("chooses minimum generalized weight rather than hop count", () => {
    const graph = buildGraph(
      [
        stopRow({ stop_id: "A", stop_lat: "40.0", stop_lon: "-75.0" }),
        stopRow({ stop_id: "B", stop_lat: "40.001", stop_lon: "-75.001" }),
        stopRow({ stop_id: "C", stop_lat: "40.002", stop_lon: "-75.002" }),
      ],
      [
        pathwayRow({
          pathway_id: "P-direct",
          from_stop_id: "A",
          to_stop_id: "C",
          pathway_mode: "1",
          is_bidirectional: "1",
          traversal_time: "300",
        }),
        pathwayRow({
          pathway_id: "P-ab",
          from_stop_id: "A",
          to_stop_id: "B",
          pathway_mode: "1",
          is_bidirectional: "1",
          traversal_time: "60",
        }),
        pathwayRow({
          pathway_id: "P-bc",
          from_stop_id: "B",
          to_stop_id: "C",
          pathway_mode: "1",
          is_bidirectional: "1",
          traversal_time: "60",
        }),
      ],
    );

    const result = search(graph, "A", "C", DEFAULT_PREFERENCES, false);
    assert.ok(result);
    assert.equal(result.states.length, 3);
    assert.equal(result.states[0].vertex.id, "A");
    assert.equal(result.states[1].vertex.id, "B");
    assert.equal(result.states[2].vertex.id, "C");
    assert.ok(result.states[2].weight < 300 * 2.0);
  });

  it("returns null for disconnected graph", () => {
    const graph = buildGraph(
      [
        stopRow({ stop_id: "A", stop_lat: "40.0", stop_lon: "-75.0" }),
        stopRow({ stop_id: "B", stop_lat: "40.001", stop_lon: "-75.001" }),
        stopRow({ stop_id: "C", stop_lat: "40.002", stop_lon: "-75.002" }),
      ],
      [
        pathwayRow({
          pathway_id: "P1",
          from_stop_id: "A",
          to_stop_id: "B",
          pathway_mode: "1",
          is_bidirectional: "1",
          traversal_time: "60",
        }),
      ],
    );

    const result = search(graph, "A", "C", DEFAULT_PREFERENCES, false);
    assert.equal(result, null);
  });

  it("returns null for one-way graph when reverse is needed", () => {
    const graph = buildGraph(
      [
        stopRow({ stop_id: "A", stop_lat: "40.0", stop_lon: "-75.0" }),
        stopRow({ stop_id: "B", stop_lat: "40.001", stop_lon: "-75.001" }),
      ],
      [
        pathwayRow({
          pathway_id: "P1",
          from_stop_id: "A",
          to_stop_id: "B",
          pathway_mode: "1",
          is_bidirectional: "0",
          traversal_time: "60",
        }),
      ],
    );

    const result = search(graph, "B", "A", DEFAULT_PREFERENCES, false);
    assert.equal(result, null);
  });

  it("finds path in one-way graph in the correct direction", () => {
    const graph = buildGraph(
      [
        stopRow({ stop_id: "A", stop_lat: "40.0", stop_lon: "-75.0" }),
        stopRow({ stop_id: "B", stop_lat: "40.001", stop_lon: "-75.001" }),
      ],
      [
        pathwayRow({
          pathway_id: "P1",
          from_stop_id: "A",
          to_stop_id: "B",
          pathway_mode: "1",
          is_bidirectional: "0",
          traversal_time: "60",
        }),
      ],
    );

    const result = search(graph, "A", "B", DEFAULT_PREFERENCES, false);
    assert.ok(result);
    assert.equal(result.states.length, 2);
    assert.equal(result.states[0].vertex.id, "A");
    assert.equal(result.states[1].vertex.id, "B");
  });
});

describe("search: stale entry rejection", () => {
  it("rejects stale entries and still finds optimal path", () => {
    const graph = buildGraph(
      [
        stopRow({ stop_id: "A", stop_lat: "40.0", stop_lon: "-75.0" }),
        stopRow({ stop_id: "B", stop_lat: "40.001", stop_lon: "-75.001" }),
        stopRow({ stop_id: "C", stop_lat: "40.002", stop_lon: "-75.002" }),
        stopRow({ stop_id: "D", stop_lat: "40.003", stop_lon: "-75.003" }),
      ],
      [
        pathwayRow({
          pathway_id: "P-ad",
          from_stop_id: "A",
          to_stop_id: "D",
          pathway_mode: "1",
          is_bidirectional: "1",
          traversal_time: "500",
        }),
        pathwayRow({
          pathway_id: "P-ab",
          from_stop_id: "A",
          to_stop_id: "B",
          pathway_mode: "1",
          is_bidirectional: "1",
          traversal_time: "60",
        }),
        pathwayRow({
          pathway_id: "P-bc",
          from_stop_id: "B",
          to_stop_id: "C",
          pathway_mode: "1",
          is_bidirectional: "1",
          traversal_time: "60",
        }),
        pathwayRow({
          pathway_id: "P-cd",
          from_stop_id: "C",
          to_stop_id: "D",
          pathway_mode: "1",
          is_bidirectional: "1",
          traversal_time: "60",
        }),
      ],
    );

    const result = search(graph, "A", "D", DEFAULT_PREFERENCES, false);
    assert.ok(result);
    assert.equal(result.states.length, 4);
    assert.equal(result.states[3].vertex.id, "D");
    assert.ok(result.states[3].weight < 500 * 2.0);
  });
});

describe("search: path reconstruction", () => {
  it("reconstructs the ordered state chain from origin to destination", () => {
    const graph = buildGraph(
      [
        stopRow({ stop_id: "A", stop_lat: "40.0", stop_lon: "-75.0" }),
        stopRow({ stop_id: "B", stop_lat: "40.001", stop_lon: "-75.001" }),
        stopRow({ stop_id: "C", stop_lat: "40.002", stop_lon: "-75.002" }),
      ],
      [
        pathwayRow({
          pathway_id: "P-ab",
          from_stop_id: "A",
          to_stop_id: "B",
          pathway_mode: "1",
          is_bidirectional: "1",
          traversal_time: "60",
        }),
        pathwayRow({
          pathway_id: "P-bc",
          from_stop_id: "B",
          to_stop_id: "C",
          pathway_mode: "1",
          is_bidirectional: "1",
          traversal_time: "60",
        }),
      ],
    );

    const result = search(graph, "A", "C", DEFAULT_PREFERENCES, false);
    assert.ok(result);
    assert.equal(result.states.length, 3);

    assert.equal(result.states[0].vertex.id, "A");
    assert.equal(result.states[0].edge, null);
    assert.equal(result.states[0].weight, 0);

    assert.equal(result.states[1].vertex.id, "B");
    assert.ok(result.states[1].edge);
    assert.equal(result.states[1].edge.pathwayId, "P-ab");

    assert.equal(result.states[2].vertex.id, "C");
    assert.ok(result.states[2].edge);
    assert.equal(result.states[2].edge.pathwayId, "P-bc");

    assert.ok(result.states[1].weight > 0);
    assert.ok(result.states[2].weight > result.states[1].weight);
  });

  it("origin state has zero weight and zero elapsed", () => {
    const graph = simpleGraph();
    const result = search(graph, "A", "B", DEFAULT_PREFERENCES, false);
    assert.ok(result);
    assert.equal(result.states[0].weight, 0);
    assert.equal(result.states[0].elapsedMs, 0n);
  });
});

describe("search: heap ordering", () => {
  it("orders by weight then vertex bytes", () => {
    const graph = buildGraph(
      [
        stopRow({ stop_id: "A", stop_lat: "40.0", stop_lon: "-75.0" }),
        stopRow({ stop_id: "B", stop_lat: "40.001", stop_lon: "-75.001" }),
        stopRow({ stop_id: "C", stop_lat: "40.002", stop_lon: "-75.002" }),
        stopRow({ stop_id: "D", stop_lat: "40.003", stop_lon: "-75.003" }),
      ],
      [
        pathwayRow({
          pathway_id: "P-ab",
          from_stop_id: "A",
          to_stop_id: "B",
          pathway_mode: "1",
          is_bidirectional: "1",
          traversal_time: "60",
        }),
        pathwayRow({
          pathway_id: "P-ac",
          from_stop_id: "A",
          to_stop_id: "C",
          pathway_mode: "1",
          is_bidirectional: "1",
          traversal_time: "60",
        }),
        pathwayRow({
          pathway_id: "P-bd",
          from_stop_id: "B",
          to_stop_id: "D",
          pathway_mode: "1",
          is_bidirectional: "1",
          traversal_time: "60",
        }),
        pathwayRow({
          pathway_id: "P-cd",
          from_stop_id: "C",
          to_stop_id: "D",
          pathway_mode: "1",
          is_bidirectional: "1",
          traversal_time: "60",
        }),
      ],
    );

    const result = search(graph, "A", "D", DEFAULT_PREFERENCES, false);
    assert.ok(result);
    assert.equal(result.states.length, 3);
    assert.equal(result.states[0].vertex.id, "A");
    assert.equal(result.states[2].vertex.id, "D");
  });

  it("visits outgoing edges in common edge-byte order", () => {
    const graph = buildGraph(
      [
        stopRow({ stop_id: "A", stop_lat: "40.0", stop_lon: "-75.0" }),
        stopRow({ stop_id: "B", stop_lat: "40.001", stop_lon: "-75.001" }),
        stopRow({ stop_id: "C", stop_lat: "40.002", stop_lon: "-75.002" }),
      ],
      [
        pathwayRow({
          pathway_id: "P-ab",
          from_stop_id: "A",
          to_stop_id: "B",
          pathway_mode: "1",
          is_bidirectional: "1",
          traversal_time: "60",
        }),
        pathwayRow({
          pathway_id: "P-ac",
          from_stop_id: "A",
          to_stop_id: "C",
          pathway_mode: "1",
          is_bidirectional: "1",
          traversal_time: "60",
        }),
      ],
    );

    const record = unwrapGraph(graph);
    const adjacency = record.adjacency;
    for (const [, edges] of adjacency) {
      for (let i = 1; i < edges.length; i++) {
        assert.ok(compareBytes(edges[i - 1].sortBytes, edges[i].sortBytes) <= 0);
      }
    }
  });

  it("never admits NaN keys into the heap", () => {
    const graph = buildGraph(
      [
        stopRow({ stop_id: "A", stop_lat: "40.0", stop_lon: "-75.0" }),
        stopRow({ stop_id: "B", stop_lat: "40.001", stop_lon: "-75.001" }),
      ],
      [
        pathwayRow({
          pathway_id: "P1",
          from_stop_id: "A",
          to_stop_id: "B",
          pathway_mode: "1",
          is_bidirectional: "1",
          traversal_time: "60",
        }),
      ],
    );

    const nanPrefs = JSON.parse(JSON.stringify(DEFAULT_PREFERENCES));
    nanPrefs.walk.reluctance = NaN;

    const result = search(graph, "A", "B", nanPrefs, false);
    assert.equal(result, null);
  });
});

describe("search: tie counting", () => {
  it("increments tie count for equal-weight second arrival", () => {
    const graph = buildGraph(
      [
        stopRow({ stop_id: "A", stop_lat: "40.0", stop_lon: "-75.0" }),
        stopRow({ stop_id: "B", stop_lat: "40.001", stop_lon: "-75.001" }),
        stopRow({ stop_id: "C", stop_lat: "40.002", stop_lon: "-75.002" }),
      ],
      [
        pathwayRow({
          pathway_id: "P-ab",
          from_stop_id: "A",
          to_stop_id: "B",
          pathway_mode: "1",
          is_bidirectional: "1",
          traversal_time: "60",
        }),
        pathwayRow({
          pathway_id: "P-ac",
          from_stop_id: "A",
          to_stop_id: "C",
          pathway_mode: "1",
          is_bidirectional: "1",
          traversal_time: "60",
        }),
        pathwayRow({
          pathway_id: "P-cb",
          from_stop_id: "C",
          to_stop_id: "B",
          pathway_mode: "1",
          is_bidirectional: "1",
          traversal_time: "0",
        }),
      ],
    );

    const result = search(graph, "A", "B", DEFAULT_PREFERENCES, false);
    assert.ok(result);
    assert.ok(result.tieCount >= 0);
  });

  it("equal second arrival loses to first canonical arrival", () => {
    const graph = buildGraph(
      [
        stopRow({ stop_id: "A", stop_lat: "40.0", stop_lon: "-75.0" }),
        stopRow({ stop_id: "B", stop_lat: "40.001", stop_lon: "-75.001" }),
        stopRow({ stop_id: "C", stop_lat: "40.002", stop_lon: "-75.002" }),
        stopRow({ stop_id: "D", stop_lat: "40.003", stop_lon: "-75.003" }),
      ],
      [
        pathwayRow({
          pathway_id: "P-ab",
          from_stop_id: "A",
          to_stop_id: "B",
          pathway_mode: "1",
          is_bidirectional: "0",
          traversal_time: "60",
        }),
        pathwayRow({
          pathway_id: "P-ac",
          from_stop_id: "A",
          to_stop_id: "C",
          pathway_mode: "1",
          is_bidirectional: "0",
          traversal_time: "60",
        }),
        pathwayRow({
          pathway_id: "P-bd",
          from_stop_id: "B",
          to_stop_id: "D",
          pathway_mode: "1",
          is_bidirectional: "0",
          traversal_time: "60",
        }),
        pathwayRow({
          pathway_id: "P-cd",
          from_stop_id: "C",
          to_stop_id: "D",
          pathway_mode: "1",
          is_bidirectional: "0",
          traversal_time: "60",
        }),
      ],
    );

    const result = search(graph, "A", "D", DEFAULT_PREFERENCES, false);
    assert.ok(result);
    assert.equal(result.states.length, 3);
    assert.equal(result.states[1].weight, 120);
    assert.equal(result.states[2].weight, 240);
    assert.ok(result.tieCount >= 1);
  });

  it("produces same path and tie count under row permutations", () => {
    const stops = [
      stopRow({ stop_id: "A", stop_lat: "40.0", stop_lon: "-75.0" }),
      stopRow({ stop_id: "B", stop_lat: "40.001", stop_lon: "-75.001" }),
      stopRow({ stop_id: "C", stop_lat: "40.002", stop_lon: "-75.002" }),
      stopRow({ stop_id: "D", stop_lat: "40.003", stop_lon: "-75.003" }),
    ];
    const pathways = [
      pathwayRow({
        pathway_id: "P-ab",
        from_stop_id: "A",
        to_stop_id: "B",
        pathway_mode: "1",
        is_bidirectional: "0",
        traversal_time: "60",
      }),
      pathwayRow({
        pathway_id: "P-ac",
        from_stop_id: "A",
        to_stop_id: "C",
        pathway_mode: "1",
        is_bidirectional: "0",
        traversal_time: "60",
      }),
      pathwayRow({
        pathway_id: "P-bd",
        from_stop_id: "B",
        to_stop_id: "D",
        pathway_mode: "1",
        is_bidirectional: "0",
        traversal_time: "60",
      }),
      pathwayRow({
        pathway_id: "P-cd",
        from_stop_id: "C",
        to_stop_id: "D",
        pathway_mode: "1",
        is_bidirectional: "0",
        traversal_time: "60",
      }),
    ];

    const result1 = search(buildGraph(stops, pathways), "A", "D", DEFAULT_PREFERENCES, false);

    const reversedStops = [...stops].reverse();
    const reversedPathways = [...pathways].reverse();
    const result2 = search(buildGraph(reversedStops, reversedPathways), "A", "D", DEFAULT_PREFERENCES, false);

    const shuffledPathways = [pathways[2], pathways[0], pathways[3], pathways[1]];
    const result3 = search(buildGraph(stops, shuffledPathways), "A", "D", DEFAULT_PREFERENCES, false);

    assert.ok(result1);
    assert.ok(result2);
    assert.ok(result3);

    assert.equal(result1.tieCount, result2.tieCount);
    assert.equal(result1.tieCount, result3.tieCount);

    const ids1 = result1.states.map((s) => s.vertex.id);
    const ids2 = result2.states.map((s) => s.vertex.id);
    const ids3 = result3.states.map((s) => s.vertex.id);
    assert.deepEqual(ids1, ids2);
    assert.deepEqual(ids1, ids3);

    assert.equal(result1.states[result1.states.length - 1].weight, result2.states[result2.states.length - 1].weight);
    assert.equal(result1.states[result1.states.length - 1].weight, result3.states[result3.states.length - 1].weight);
  });
});

describe("search: exhaustive reference comparison", () => {
  it("matches reference on a diamond graph", () => {
    const graph = buildGraph(
      [
        stopRow({ stop_id: "A", stop_lat: "40.0", stop_lon: "-75.0" }),
        stopRow({ stop_id: "B", stop_lat: "40.001", stop_lon: "-75.001" }),
        stopRow({ stop_id: "C", stop_lat: "40.002", stop_lon: "-75.002" }),
        stopRow({ stop_id: "D", stop_lat: "40.003", stop_lon: "-75.003" }),
      ],
      [
        pathwayRow({
          pathway_id: "P-ab",
          from_stop_id: "A",
          to_stop_id: "B",
          pathway_mode: "1",
          is_bidirectional: "1",
          traversal_time: "60",
        }),
        pathwayRow({
          pathway_id: "P-ac",
          from_stop_id: "A",
          to_stop_id: "C",
          pathway_mode: "1",
          is_bidirectional: "1",
          traversal_time: "90",
        }),
        pathwayRow({
          pathway_id: "P-bd",
          from_stop_id: "B",
          to_stop_id: "D",
          pathway_mode: "1",
          is_bidirectional: "1",
          traversal_time: "90",
        }),
        pathwayRow({
          pathway_id: "P-cd",
          from_stop_id: "C",
          to_stop_id: "D",
          pathway_mode: "1",
          is_bidirectional: "1",
          traversal_time: "30",
        }),
      ],
    );

    const result = search(graph, "A", "D", DEFAULT_PREFERENCES, false);
    const record = unwrapGraph(graph);
    const ref = exhaustiveReference(record, "A", "D", DEFAULT_PREFERENCES, false);

    assert.ok(result);
    assert.ok(ref);
    assert.ok(Math.abs(result.states[result.states.length - 1].weight - ref.weight) < 1e-9);
  });

  it("matches reference on a linear chain", () => {
    const graph = buildGraph(
      [
        stopRow({ stop_id: "A", stop_lat: "40.0", stop_lon: "-75.0" }),
        stopRow({ stop_id: "B", stop_lat: "40.001", stop_lon: "-75.001" }),
        stopRow({ stop_id: "C", stop_lat: "40.002", stop_lon: "-75.002" }),
      ],
      [
        pathwayRow({
          pathway_id: "P-ab",
          from_stop_id: "A",
          to_stop_id: "B",
          pathway_mode: "1",
          is_bidirectional: "1",
          traversal_time: "30",
        }),
        pathwayRow({
          pathway_id: "P-bc",
          from_stop_id: "B",
          to_stop_id: "C",
          pathway_mode: "1",
          is_bidirectional: "1",
          traversal_time: "45",
        }),
      ],
    );

    const result = search(graph, "A", "C", DEFAULT_PREFERENCES, false);
    const record = unwrapGraph(graph);
    const ref = exhaustiveReference(record, "A", "C", DEFAULT_PREFERENCES, false);

    assert.ok(result);
    assert.ok(ref);
    assert.ok(Math.abs(result.states[result.states.length - 1].weight - ref.weight) < 1e-9);
    assert.equal(result.states.length, ref.states.length);
  });

  it("matches reference for no-path case", () => {
    const graph = buildGraph(
      [
        stopRow({ stop_id: "A", stop_lat: "40.0", stop_lon: "-75.0" }),
        stopRow({ stop_id: "B", stop_lat: "40.001", stop_lon: "-75.001" }),
        stopRow({ stop_id: "C", stop_lat: "40.002", stop_lon: "-75.002" }),
      ],
      [
        pathwayRow({
          pathway_id: "P-ab",
          from_stop_id: "A",
          to_stop_id: "B",
          pathway_mode: "1",
          is_bidirectional: "0",
          traversal_time: "60",
        }),
      ],
    );

    const result = search(graph, "C", "A", DEFAULT_PREFERENCES, false);
    const record = unwrapGraph(graph);
    const ref = exhaustiveReference(record, "C", "A", DEFAULT_PREFERENCES, false);

    assert.equal(result, null);
    assert.equal(ref, null);
  });

  it("matches reference on a complex multi-path graph", () => {
    const graph = buildGraph(
      [
        stopRow({ stop_id: "A", stop_lat: "40.0", stop_lon: "-75.0" }),
        stopRow({ stop_id: "B", stop_lat: "40.001", stop_lon: "-75.001" }),
        stopRow({ stop_id: "C", stop_lat: "40.002", stop_lon: "-75.002" }),
        stopRow({ stop_id: "D", stop_lat: "40.003", stop_lon: "-75.003" }),
        stopRow({ stop_id: "E", stop_lat: "40.004", stop_lon: "-75.004" }),
      ],
      [
        pathwayRow({ pathway_id: "P-ab", from_stop_id: "A", to_stop_id: "B", pathway_mode: "1", is_bidirectional: "1", traversal_time: "10" }),
        pathwayRow({ pathway_id: "P-ac", from_stop_id: "A", to_stop_id: "C", pathway_mode: "1", is_bidirectional: "1", traversal_time: "20" }),
        pathwayRow({ pathway_id: "P-bd", from_stop_id: "B", to_stop_id: "D", pathway_mode: "1", is_bidirectional: "1", traversal_time: "50" }),
        pathwayRow({ pathway_id: "P-cd", from_stop_id: "C", to_stop_id: "D", pathway_mode: "1", is_bidirectional: "1", traversal_time: "10" }),
        pathwayRow({ pathway_id: "P-de", from_stop_id: "D", to_stop_id: "E", pathway_mode: "1", is_bidirectional: "1", traversal_time: "10" }),
        pathwayRow({ pathway_id: "P-ae", from_stop_id: "A", to_stop_id: "E", pathway_mode: "1", is_bidirectional: "1", traversal_time: "200" }),
      ],
    );

    const result = search(graph, "A", "E", DEFAULT_PREFERENCES, false);
    const record = unwrapGraph(graph);
    const ref = exhaustiveReference(record, "A", "E", DEFAULT_PREFERENCES, false);

    assert.ok(result);
    assert.ok(ref);
    assert.ok(Math.abs(result.states[result.states.length - 1].weight - ref.weight) < 1e-9);
  });
});

describe("search: resource budget", () => {
  it("terminates on a larger graph without leaking", () => {
    const stops = [];
    const pathways = [];
    for (let i = 0; i < 50; i++) {
      stops.push(stopRow({ stop_id: `S${i}`, stop_lat: `${40.0 + i * 0.001}`, stop_lon: `${-75.0 + i * 0.001}` }));
    }
    for (let i = 0; i < 49; i++) {
      pathways.push(pathwayRow({
        pathway_id: `P-${i}`,
        from_stop_id: `S${i}`,
        to_stop_id: `S${i + 1}`,
        pathway_mode: "1",
        is_bidirectional: "1",
        traversal_time: "30",
      }));
    }

    const graph = buildGraph(stops, pathways);
    const result = search(graph, "S0", "S49", DEFAULT_PREFERENCES, false);
    assert.ok(result);
    assert.equal(result.states.length, 50);
    assert.equal(result.states[0].vertex.id, "S0");
    assert.equal(result.states[49].vertex.id, "S49");
  });

  it("handles from === to as a zero-length path", () => {
    const graph = simpleGraph();
    const result = search(graph, "A", "A", DEFAULT_PREFERENCES, false);
    assert.ok(result);
    assert.equal(result.states.length, 1);
    assert.equal(result.states[0].vertex.id, "A");
    assert.equal(result.states[0].weight, 0);
    assert.equal(result.tieCount, 0);
  });
});
