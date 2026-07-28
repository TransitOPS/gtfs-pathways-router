import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { route } from "../../src/api.js";
import { stopRow, pathwayRow } from "../helpers/feed-builder.js";

/** @template T @param {T[]} arr @param {() => number} rng @returns {T[]} */
function shuffled(arr, rng) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/** @param {number} seed */
function mulberry32(seed) {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const STOPS = [
  stopRow({ stop_id: "A", stop_lat: "40.0", stop_lon: "-75.0" }),
  stopRow({ stop_id: "B", stop_lat: "40.001", stop_lon: "-75.001" }),
  stopRow({ stop_id: "C", stop_lat: "40.002", stop_lon: "-75.002" }),
  stopRow({ stop_id: "D", stop_lat: "40.003", stop_lon: "-75.003" }),
];

const PATHWAYS = [
  pathwayRow({ pathway_id: "P1", from_stop_id: "A", to_stop_id: "B", is_bidirectional: "1", traversal_time: "60" }),
  pathwayRow({ pathway_id: "P2", from_stop_id: "B", to_stop_id: "C", is_bidirectional: "1", traversal_time: "60" }),
  pathwayRow({ pathway_id: "P3", from_stop_id: "C", to_stop_id: "D", is_bidirectional: "1", traversal_time: "60" }),
  pathwayRow({ pathway_id: "P4", from_stop_id: "A", to_stop_id: "D", is_bidirectional: "1", traversal_time: "200" }),
];

describe("row order independence", () => {
  it("100 row permutations produce identical itinerary projections", () => {
    const rng = mulberry32(42);

    const baseline = route({
      stops: STOPS,
      pathways: PATHWAYS,
      levels: [],
      from: "A",
      to: "D",
    });

    const ref = {
      durationSeconds: baseline.itinerary.durationSeconds,
      distanceMeters: baseline.itinerary.distanceMeters,
      generalizedCost: baseline.itinerary.generalizedCost,
      stepsLength: baseline.itinerary.steps.length,
    };

    for (let i = 0; i < 100; i++) {
      const permStops = shuffled(STOPS, rng);
      const permPathways = shuffled(PATHWAYS, rng);

      const result = route({
        stops: permStops,
        pathways: permPathways,
        levels: [],
        from: "A",
        to: "D",
      });

      assert.equal(result.itinerary.durationSeconds, ref.durationSeconds, `permutation ${i}: duration mismatch`);
      assert.equal(result.itinerary.distanceMeters, ref.distanceMeters, `permutation ${i}: distance mismatch`);
      assert.equal(result.itinerary.generalizedCost, ref.generalizedCost, `permutation ${i}: generalizedCost mismatch`);
      assert.equal(result.itinerary.steps.length, ref.stepsLength, `permutation ${i}: steps length mismatch`);
    }
  });
});
