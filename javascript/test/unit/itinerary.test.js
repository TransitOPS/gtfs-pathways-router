import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { buildItinerary } from "../../src/itinerary.js";
import { contract } from "../helpers/contract.js";

contract(["C89", "C136"], "itinerary.test.js");

function makeState(edge, weight, elapsedMs) {
  return { vertex: {}, edge, weight, elapsedMs };
}

function originState() {
  return { vertex: {}, edge: null, weight: 0, elapsedMs: 0n };
}

describe("duration ceiling", () => {
  it("0ms yields duration 0", () => {
    const states = [originState(), makeState({ kind: "pathway", distance: 10, angle: 0, signpostedAs: null }, 1.0, 0n)];
    const result = buildItinerary(states, []);
    assert.equal(result.duration, 0);
  });

  it("1ms yields duration 1 (ceiling)", () => {
    const states = [originState(), makeState({ kind: "pathway", distance: 10, angle: 0, signpostedAs: null }, 1.0, 1n)];
    const result = buildItinerary(states, []);
    assert.equal(result.duration, 1);
  });

  it("999ms yields duration 1", () => {
    const states = [originState(), makeState({ kind: "pathway", distance: 10, angle: 0, signpostedAs: null }, 1.0, 999n)];
    const result = buildItinerary(states, []);
    assert.equal(result.duration, 1);
  });

  it("1000ms yields duration 1", () => {
    const states = [originState(), makeState({ kind: "pathway", distance: 10, angle: 0, signpostedAs: null }, 1.0, 1000n)];
    const result = buildItinerary(states, []);
    assert.equal(result.duration, 1);
  });

  it("1001ms yields duration 2", () => {
    const states = [originState(), makeState({ kind: "pathway", distance: 10, angle: 0, signpostedAs: null }, 1.0, 1001n)];
    const result = buildItinerary(states, []);
    assert.equal(result.duration, 2);
  });

  it("60000ms yields duration 60", () => {
    const states = [originState(), makeState({ kind: "pathway", distance: 10, angle: 0, signpostedAs: null }, 1.0, 60000n)];
    const result = buildItinerary(states, []);
    assert.equal(result.duration, 60);
  });
});

describe("pathway-only distance", () => {
  it("sums only pathway edge distances", () => {
    const states = [
      originState(),
      makeState({ kind: "pathway", distance: 10, angle: 0, signpostedAs: null }, 1.0, 1000n),
      makeState({ kind: "elevator_board", distance: 0, angle: 0, signpostedAs: null }, 2.0, 2000n),
      makeState({ kind: "elevator_hop", distance: 0, angle: 0, signpostedAs: null }, 3.0, 3000n),
      makeState({ kind: "elevator_alight", distance: 0, angle: 0, signpostedAs: null }, 4.0, 4000n),
      makeState({ kind: "pathway", distance: 20, angle: 0, signpostedAs: null }, 5.0, 5000n),
    ];
    const result = buildItinerary(states, []);
    assert.equal(result.distance, 30);
  });

  it("elevator edges contribute 0 distance (C137)", () => {
    const states = [
      originState(),
      makeState({ kind: "elevator_board", distance: 0, angle: 0, signpostedAs: null }, 1.0, 1000n),
      makeState({ kind: "elevator_hop", distance: 0, angle: 0, signpostedAs: null }, 2.0, 2000n),
      makeState({ kind: "elevator_alight", distance: 0, angle: 0, signpostedAs: null }, 3.0, 3000n),
    ];
    const result = buildItinerary(states, []);
    assert.equal(result.distance, 0);
  });
});

describe("corrected C108 generalized cost", () => {
  it("computes (javaMathRound(weight*100) + 50) / 100", () => {
    const states = [originState(), makeState({ kind: "pathway", distance: 10, angle: 0, signpostedAs: null }, 1.5, 1000n)];
    const result = buildItinerary(states, []);
    assert.equal(result.generalizedCost, 2);
  });

  it("rounds correctly for 1.004", () => {
    const states = [originState(), makeState({ kind: "pathway", distance: 10, angle: 0, signpostedAs: null }, 1.004, 1000n)];
    const result = buildItinerary(states, []);
    assert.equal(result.generalizedCost, 1);
  });

  it("rounds correctly for 1.005", () => {
    const states = [originState(), makeState({ kind: "pathway", distance: 10, angle: 0, signpostedAs: null }, 1.005, 1000n)];
    const result = buildItinerary(states, []);
    assert.equal(result.generalizedCost, 1);
  });

  it("zero weight yields zero cost", () => {
    const states = [originState()];
    const result = buildItinerary(states, []);
    assert.equal(result.generalizedCost, 0);
  });
});

describe("diagnostics", () => {
  it("attaches diagnostics array", () => {
    const diag = { severity: "warning", code: "test", message: "hello" };
    const states = [originState(), makeState({ kind: "pathway", distance: 10, angle: 0, signpostedAs: null }, 1.0, 1000n)];
    const result = buildItinerary(states, [diag]);
    assert.equal(result.diagnostics.length, 1);
    assert.equal(result.diagnostics[0].message, "hello");
  });

  it("empty diagnostics when none provided", () => {
    const states = [originState(), makeState({ kind: "pathway", distance: 10, angle: 0, signpostedAs: null }, 1.0, 1000n)];
    const result = buildItinerary(states, []);
    assert.equal(result.diagnostics.length, 0);
  });
});

describe("immutability", () => {
  it("result is recursively frozen", () => {
    const states = [originState(), makeState({ kind: "pathway", distance: 10, angle: 0, signpostedAs: null }, 1.0, 1000n)];
    const result = buildItinerary(states, []);
    assert.ok(Object.isFrozen(result));
    assert.ok(Object.isFrozen(result.steps));
    assert.ok(Object.isFrozen(result.diagnostics));
  });
});
