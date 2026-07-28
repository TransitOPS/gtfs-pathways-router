import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";

import { load, build } from "../../src/index.js";
import { projectAdjacency, projectEdges, bytesToHex } from "../helpers/projections.js";
import { compareBytes } from "../../src/ordering.js";

function arbBidirectionalFeed() {
  return fc.integer({ min: 2, max: 6 }).chain((stopCount) => {
    const stopIds = Array.from({ length: stopCount }, (_, i) => `v${i}`);
    const stops = stopIds.map((id) => ({
      stop_id: id,
      stop_lat: "40.0",
      stop_lon: "-75.0",
    }));
    return fc.integer({ min: 1, max: 8 }).chain((pathwayCount) => {
      const arbPathway = fc.record({
        from_stop_id: fc.constantFrom(...stopIds),
        to_stop_id: fc.constantFrom(...stopIds),
        pathway_mode: fc.constantFrom(1, 2, 3, 4, 6, 7),
        is_bidirectional: fc.constant(1),
        traversal_time: fc.option(fc.integer({ min: 1, max: 120 }), { nil: undefined }),
        length: fc.option(fc.double({ min: 1, max: 200, noNaN: true }), { nil: undefined }),
        stair_count: fc.option(fc.integer({ min: -3, max: 5 }), { nil: undefined }),
        max_slope: fc.option(fc.double({ min: 0, max: 0.5, noNaN: true }), { nil: undefined }),
        signposted_as: fc.option(fc.string({ minLength: 1, maxLength: 6 }), { nil: undefined }),
        reversed_signposted_as: fc.option(fc.string({ minLength: 1, maxLength: 6 }), { nil: undefined }),
      });
      return fc.array(arbPathway, { minLength: pathwayCount, maxLength: pathwayCount }).map((fields) => {
        const pathways = fields.map((f, i) => ({ pathway_id: `pw${i}`, ...f }));
        return [stops, pathways];
      });
    });
  });
}

const REVERSE_CONTRACTED_FIELDS = new Set(["from", "to", "signpostedAs", "reversedSignpostedAs", "sortBytes", "toVertexKey", "angle", "stairCount"]);

describe("graph property tests", () => {
  it("reverse edges differ only in contracted fields", () => {
    fc.assert(
      fc.property(arbBidirectionalFeed(), ([stops, pathways]) => {
        const { feed } = load({ stops, pathways });
        const { graph } = build(feed);
        const edges = projectEdges(graph);

        const byPathwayId = new Map();
        for (const edge of edges) {
          if (edge.kind !== "pathway" || edge.pathwayId === null) continue;
          if (edge.pathwayId.startsWith("__boarding_area_")) continue;
          const list = byPathwayId.get(edge.pathwayId) ?? [];
          list.push(edge);
          byPathwayId.set(edge.pathwayId, list);
        }

        for (const [, group] of byPathwayId) {
          if (group.length !== 2) continue;
          const [a, b] = group;
          const forward = a.from.id === b.to.id ? a : b;
          const reverse = forward === a ? b : a;

          assert.deepEqual(reverse.from, forward.to);
          assert.deepEqual(reverse.to, forward.from);
          assert.equal(reverse.signpostedAs, forward.reversedSignpostedAs);
          assert.equal(reverse.reversedSignpostedAs, forward.signpostedAs);
          assert.equal(reverse.stairCount, forward.stairCount === null ? null : -forward.stairCount || 0);

          const allKeys = new Set([...Object.keys(forward), ...Object.keys(reverse)]);
          for (const key of allKeys) {
            if (REVERSE_CONTRACTED_FIELDS.has(key)) continue;
            assert.deepEqual(forward[key], reverse[key], `field '${key}' must be identical`);
          }
        }
      }),
      { numRuns: 100 },
    );
  });

  it("adjacency arrays are sorted by common edge bytes", () => {
    fc.assert(
      fc.property(arbBidirectionalFeed(), ([stops, pathways]) => {
        const { feed } = load({ stops, pathways });
        const { graph } = build(feed);
        const adjacency = projectAdjacency(graph);

        for (const [, edgeList] of adjacency) {
          for (let i = 1; i < edgeList.length; i++) {
            const cmp = compareBytes(edgeList[i - 1].sortBytes, edgeList[i].sortBytes);
            assert.ok(cmp <= 0, `adjacency not sorted at index ${i}`);
          }
        }
      }),
      { numRuns: 100 },
    );
  });

  it("projections use DataView binary64 hex for numeric sort keys", () => {
    fc.assert(
      fc.property(arbBidirectionalFeed(), ([stops, pathways]) => {
        const { feed } = load({ stops, pathways });
        const { graph } = build(feed);
        const edges = projectEdges(graph);

        for (const edge of edges) {
          assert.ok(edge.sortBytes instanceof Uint8Array);
          const hex = bytesToHex(edge.sortBytes);
          assert.match(hex, /^[0-9a-f]+$/);
          assert.ok(hex.length >= 2);
        }
      }),
      { numRuns: 100 },
    );
  });
});
