import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";

import { load, build } from "../../src/index.js";
import { projectGraph } from "../helpers/projections.js";

function arbFeedInput() {
  return fc.integer({ min: 2, max: 8 }).chain((stopCount) => {
    const stopIds = Array.from({ length: stopCount }, (_, i) => `s${i}`);
    const arbStop = fc.record({
      stop_name: fc.option(fc.string({ minLength: 1, maxLength: 10 }), { nil: undefined }),
      stop_lat: fc.option(fc.double({ min: -90, max: 90, noNaN: true }), { nil: undefined }),
      stop_lon: fc.option(fc.double({ min: -180, max: 180, noNaN: true }), { nil: undefined }),
      location_type: fc.option(fc.constantFrom(0, 2, 3, 4), { nil: undefined }),
      wheelchair_boarding: fc.option(fc.constantFrom(0, 1, 2), { nil: undefined }),
    });
    return fc.tuple(
      fc.array(arbStop, { minLength: stopCount, maxLength: stopCount }),
      fc.integer({ min: 1, max: 10 }),
    ).chain(([stopFields, pathwayCount]) => {
      const stops = stopFields.map((fields, i) => ({ stop_id: stopIds[i], ...fields }));
      const arbPathway = fc.record({
        from_stop_id: fc.constantFrom(...stopIds),
        to_stop_id: fc.constantFrom(...stopIds),
        pathway_mode: fc.constantFrom(1, 2, 3, 4, 6, 7),
        is_bidirectional: fc.constantFrom(0, 1),
        traversal_time: fc.option(fc.integer({ min: 1, max: 300 }), { nil: undefined }),
        length: fc.option(fc.double({ min: 0.1, max: 500, noNaN: true }), { nil: undefined }),
        stair_count: fc.option(fc.integer({ min: -5, max: 10 }), { nil: undefined }),
        signposted_as: fc.option(fc.string({ minLength: 1, maxLength: 8 }), { nil: undefined }),
        reversed_signposted_as: fc.option(fc.string({ minLength: 1, maxLength: 8 }), { nil: undefined }),
      });
      return fc.array(arbPathway, { minLength: pathwayCount, maxLength: pathwayCount }).map((pathwayFields) => {
        const pathways = pathwayFields.map((fields, i) => ({ pathway_id: `p${i}`, ...fields }));
        return [stops, pathways];
      });
    });
  });
}

/** @param {any} obj @returns {any} */
function jsonClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

describe("feed property tests", () => {
  it("input rows are not mutated by load/build", () => {
    fc.assert(
      fc.property(arbFeedInput(), ([stops, pathways]) => {
        const input = { stops, pathways };
        const snapshot = jsonClone(input);

        const { feed } = load(input);
        build(feed);

        assert.deepEqual(jsonClone(input), snapshot);
      }),
      { numRuns: 100 },
    );
  });

  it("row permutation preserves identical graph projections", () => {
    fc.assert(
      fc.property(
        arbFeedInput().chain(([stops, pathways]) =>
          fc.tuple(
            fc.constant(stops),
            fc.constant(pathways),
            fc.shuffledSubarray(/** @type {any[]} */ (stops), {
              minLength: stops.length,
              maxLength: stops.length,
            }),
            fc.shuffledSubarray(/** @type {any[]} */ (pathways), {
              minLength: pathways.length,
              maxLength: pathways.length,
            }),
          ),
        ),
        ([stops, pathways, shuffledStops, shuffledPathways]) => {
          const { feed: feed1 } = load({ stops, pathways });
          const { graph: graph1 } = build(feed1);
          const proj1 = projectGraph(graph1);

          const { feed: feed2 } = load({
            stops: /** @type {any[]} */ (shuffledStops),
            pathways: /** @type {any[]} */ (shuffledPathways),
          });
          const { graph: graph2 } = build(feed2);
          const proj2 = projectGraph(graph2);

          const vertices1 = [...proj1.vertices.entries()].sort((a, b) => a[0].localeCompare(b[0]));
          const vertices2 = [...proj2.vertices.entries()].sort((a, b) => a[0].localeCompare(b[0]));
          assert.equal(vertices1.length, vertices2.length);
          for (let i = 0; i < vertices1.length; i++) {
            assert.equal(vertices1[i][0], vertices2[i][0]);
            assert.deepEqual(vertices1[i][1], vertices2[i][1]);
          }

          const adj1 = [...proj1.adjacency.entries()].sort((a, b) => a[0].localeCompare(b[0]));
          const adj2 = [...proj2.adjacency.entries()].sort((a, b) => a[0].localeCompare(b[0]));
          assert.equal(adj1.length, adj2.length);
          for (let i = 0; i < adj1.length; i++) {
            assert.equal(adj1[i][0], adj2[i][0]);
            assert.deepEqual(adj1[i][1], adj2[i][1]);
          }
        },
      ),
      { numRuns: 100 },
    );
  });
});
