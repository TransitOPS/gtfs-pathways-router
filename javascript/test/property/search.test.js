import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";

import { load, build } from "../../src/index.js";
import { search } from "../../src/search.js";
import { DEFAULT_PREFERENCES } from "../../src/preferences.js";
import { unwrapGraph } from "../../src/graph.js";
import { traverseEdge } from "../../src/traversal.js";
import { bytesToHex } from "../helpers/projections.js";

function arbSmallGraph() {
  return fc.integer({ min: 3, max: 8 }).chain((vertexCount) => {
    const ids = Array.from({ length: vertexCount }, (_, i) => `v${i}`);
    const stops = ids.map((id) => ({
      stop_id: id,
      stop_lat: "40.0",
      stop_lon: "-75.0",
    }));
    const arbEdge = fc.record({
      from: fc.integer({ min: 0, max: vertexCount - 1 }),
      to: fc.integer({ min: 0, max: vertexCount - 1 }),
      time: fc.integer({ min: 1, max: 300 }),
      bidir: fc.constantFrom(0, 1),
    });
    return fc.tuple(
      fc.constant(ids),
      fc.constant(stops),
      fc.array(arbEdge, { minLength: 2, maxLength: 10 }),
    );
  });
}

/** @param {any[]} stops @param {any[]} edges */
function buildTestGraph(stops, edges) {
  const pathways = edges.map((e, i) => ({
    pathway_id: `p${i}`,
    from_stop_id: e.from,
    to_stop_id: e.to,
    pathway_mode: 1,
    is_bidirectional: e.bidir,
    traversal_time: e.time,
  }));
  const { feed } = load({ stops, pathways });
  const { graph } = build(feed);
  return graph;
}

/**
 * @param {any} graphRecord
 * @param {string} fromId
 * @param {string} toId
 * @param {any} preferences
 */
function exhaustiveMinCost(graphRecord, fromId, toId, preferences) {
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
  if (fromHex === toHex) return { weight: 0, path: [fromId], tieCount: 0 };

  let bestWeight = Infinity;
  let bestPath = null;
  let tieCount = 0;

  const dist = new Map();
  dist.set(fromHex, 0);

  const stack = [{ hex: fromHex, weight: 0, path: [fromId], visited: new Set([fromHex]) }];

  while (stack.length > 0) {
    const current = stack.pop();
    if (!current) continue;

    if (current.weight > bestWeight) continue;

    if (current.hex === toHex) {
      if (current.weight < bestWeight) {
        bestWeight = current.weight;
        bestPath = current.path;
        tieCount = 0;
      } else if (current.weight === bestWeight) {
        tieCount++;
      }
      continue;
    }

    const edges = adjacency.get(current.hex);
    if (!edges) continue;

    const state = { weight: current.weight, elapsedMs: 0n };

    for (const edge of edges) {
      const targetHex = edge.toVertexKey;
      if (current.visited.has(targetHex)) continue;
      const targetVertex = vertexByKey.get(targetHex);
      if (!targetVertex) continue;

      const result = traverseEdge(edge, state, preferences, { wheelchair: false, inaccessible: false });
      if (result === null || !Number.isFinite(result.weight)) continue;

      const newVisited = new Set(current.visited);
      newVisited.add(targetHex);

      stack.push({
        hex: targetHex,
        weight: result.weight,
        path: [...current.path, targetVertex.id ?? bytesToHex(targetVertex.sortBytes)],
        visited: newVisited,
      });
    }
  }

  if (bestPath === null) return null;
  return { weight: bestWeight, path: bestPath, tieCount };
}

describe("search property tests", () => {
  it("Dijkstra matches exhaustive minimum-cost reference", () => {
    fc.assert(
      fc.property(arbSmallGraph(), ([ids, stops, edges]) => {
        const validEdges = edges.filter((e) => e.from !== e.to);
        if (validEdges.length < 2) return;

        const graph = buildTestGraph(
          stops,
          validEdges.map((e) => ({ ...e, from: ids[e.from], to: ids[e.to] })),
        );
        const record = unwrapGraph(graph);

        const fromId = ids[0];
        const toId = ids[ids.length - 1];

        const dijkstra = search(graph, fromId, toId, DEFAULT_PREFERENCES, false);
        const reference = exhaustiveMinCost(record, fromId, toId, DEFAULT_PREFERENCES);

        if (reference === null) {
          assert.equal(dijkstra, null);
          return;
        }

        assert.ok(dijkstra);
        const dijkstraWeight = dijkstra.states[dijkstra.states.length - 1].weight;
        assert.ok(
          Math.abs(dijkstraWeight - reference.weight) < 1e-9,
          `weight mismatch: dijkstra=${dijkstraWeight} reference=${reference.weight}`,
        );
      }),
      { numRuns: 100 },
    );
  });

  it("Dijkstra path is valid and reaches destination", () => {
    fc.assert(
      fc.property(arbSmallGraph(), ([ids, stops, edges]) => {
        const validEdges = edges.filter((e) => e.from !== e.to);
        if (validEdges.length < 2) return;

        const graph = buildTestGraph(
          stops,
          validEdges.map((e) => ({ ...e, from: ids[e.from], to: ids[e.to] })),
        );
        const record = unwrapGraph(graph);

        const fromId = ids[0];
        const toId = ids[ids.length - 1];

        const dijkstra = search(graph, fromId, toId, DEFAULT_PREFERENCES, false);
        const reference = exhaustiveMinCost(record, fromId, toId, DEFAULT_PREFERENCES);

        if (reference === null) {
          assert.equal(dijkstra, null);
          return;
        }

        assert.ok(dijkstra);
        assert.ok(dijkstra.states.length >= 2);
        assert.equal(dijkstra.states[0].vertex.id, fromId);
        assert.equal(dijkstra.states[dijkstra.states.length - 1].vertex.id, toId);
        assert.ok(dijkstra.tieCount >= 0);
      }),
      { numRuns: 100 },
    );
  });
});
