import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { traverseEdge as traverseEdgeImpl } from "../../src/traversal.js";
import { createPreferences, DEFAULT_PREFERENCES } from "../../src/preferences.js";
import { NumericOverflowError } from "../../src/errors.js";
import { contract } from "../helpers/contract.js";

contract(["C58", "C60", "C62", "C63", "C65", "C66", "C67", "C68", "C69", "C71", "C73", "C74", "C75", "C76", "C77", "C78", "C79", "C81", "C82", "C84", "C87", "C88"], "traversal.test.js");

const traverseEdge =
  /** @type {(...args: Parameters<typeof traverseEdgeImpl>) => any} */ (
    traverseEdgeImpl
  );

/** @param {number} [weight] @param {bigint} [elapsedMs] */
function makeState(weight = 0.0, elapsedMs = 0n) {
  return { weight, elapsedMs };
}

/** @param {Record<string, any>} [overrides] */
function pathwayEdge(overrides = {}) {
  return Object.freeze({
    kind: "pathway",
    from: Object.freeze({ kind: "stop", id: "s1" }),
    to: Object.freeze({ kind: "stop", id: "s2" }),
    pathwayId: "pw-1",
    sortBytes: new Uint8Array(0),
    toVertexKey: "aabb",
    angle: Math.PI,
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
    ...overrides,
  });
}

/** @param {Record<string, any>} [overrides] */
function elevatorBoardEdge(overrides = {}) {
  return Object.freeze({
    kind: "elevator_board",
    from: Object.freeze({ kind: "stop", id: "s1" }),
    to: Object.freeze({ kind: "stop", id: "s1" }),
    pathwayId: null,
    sortBytes: new Uint8Array(0),
    toVertexKey: "aabb",
    angle: Math.PI,
    accessibility: null,
    distance: 0,
    pathwayMode: 5,
    isBidirectional: 1,
    traversalTime: null,
    length: null,
    stairCount: null,
    maxSlope: null,
    signpostedAs: null,
    reversedSignpostedAs: null,
    levelDelta: 1,
    ...overrides,
  });
}

/** @param {Record<string, any>} [overrides] */
function elevatorHopEdge(overrides = {}) {
  return Object.freeze({
    kind: "elevator_hop",
    from: Object.freeze({ kind: "stop", id: "s1" }),
    to: Object.freeze({ kind: "stop", id: "s2" }),
    pathwayId: null,
    sortBytes: new Uint8Array(0),
    toVertexKey: "aabb",
    angle: 0,
    accessibility: "possible",
    distance: 0,
    pathwayMode: 5,
    isBidirectional: 1,
    traversalTime: null,
    length: null,
    stairCount: null,
    maxSlope: null,
    signpostedAs: null,
    reversedSignpostedAs: null,
    levelDelta: 1,
    ...overrides,
  });
}

/** @param {Record<string, any>} [overrides] */
function elevatorAlightEdge(overrides = {}) {
  return Object.freeze({
    kind: "elevator_alight",
    from: Object.freeze({ kind: "stop", id: "s2" }),
    to: Object.freeze({ kind: "stop", id: "s2" }),
    pathwayId: null,
    sortBytes: new Uint8Array(0),
    toVertexKey: "aabb",
    angle: 0,
    accessibility: null,
    distance: 0,
    pathwayMode: 5,
    isBidirectional: 1,
    traversalTime: null,
    length: null,
    stairCount: null,
    maxSlope: null,
    signpostedAs: null,
    reversedSignpostedAs: null,
    levelDelta: 1,
    ...overrides,
  });
}

const WALK = { wheelchair: false, inaccessible: false };
const WHEELCHAIR = { wheelchair: true, inaccessible: false };
const WHEELCHAIR_INACCESSIBLE = { wheelchair: true, inaccessible: true };

function otpTestPrefs() {
  return createPreferences({
    walk: { speed: 10.0 },
    wheelchair: {
      inaccessibleStreetReluctance: 25.0,
      maxSlope: 0.08,
      slopeExceededReluctance: 1.0,
      stairsReluctance: 25.0,
    },
  });
}

describe("C57 branch order", () => {
  it("branch 1: traversalTime takes precedence over distance and stairs", () => {
    const edge = pathwayEdge({ traversalTime: 60, distance: 1000, stairCount: 5 });
    const prefs = otpTestPrefs();
    const result = traverseEdge(edge, makeState(), prefs, WALK);

    assert.equal(result.elapsedMs, 60000n);
    assert.equal(result.weight, 60.0 * 2.0 * 2.0);
  });

  it("branch 1: explicit traversalTime does not read speed", () => {
    const edge = pathwayEdge({ traversalTime: 30, distance: 100 });
    const prefs = createPreferences({ walk: { speed: NaN } });
    const result = traverseEdge(edge, makeState(), prefs, WALK);

    assert.equal(result.elapsedMs, 30000n);
    assert.equal(result.weight, 60.0);
  });

  it("branch 2: distance > 0 when traversalTime is null", () => {
    const edge = pathwayEdge({ distance: 13.3 });
    const result = traverseEdge(edge, makeState(), DEFAULT_PREFERENCES, WALK);

    assert.equal(result.elapsedMs, 10000n);
  });

  it("branch 2: NaN speed narrows positive distance time to 0n, weight-1 outcome", () => {
    const edge = pathwayEdge({ distance: 60.0 });
    const prefs = createPreferences({ walk: { speed: NaN } });
    const result = traverseEdge(edge, makeState(), prefs, WALK);

    assert.equal(result.elapsedMs, 0n);
    assert.equal(result.weight, 1.0);
  });

  it("branch 3: stairCount > 0 when traversalTime null and distance 0", () => {
    const edge = pathwayEdge({ stairCount: 10 });
    const result = traverseEdge(edge, makeState(), DEFAULT_PREFERENCES, WALK);

    const expected = BigInt(Math.trunc((1000.0 * 0.4 * 10) / 1.33));
    assert.equal(result.elapsedMs, expected);
  });

  it("branch 4: empty pathway adds weight 1, zero time", () => {
    const edge = pathwayEdge({});
    const result = traverseEdge(edge, makeState(), DEFAULT_PREFERENCES, WALK);

    assert.equal(result.elapsedMs, 0n);
    assert.equal(result.weight, 1.0);
  });

  it("negative stairCount does not trigger stairs branch", () => {
    const edge = pathwayEdge({ stairCount: -7 });
    const result = traverseEdge(edge, makeState(), DEFAULT_PREFERENCES, WALK);

    assert.equal(result.elapsedMs, 0n);
    assert.equal(result.weight, 1.0);
  });

  it("negative stairCount with traversalTime: no stairs reluctance", () => {
    const edge = pathwayEdge({ traversalTime: 60, stairCount: -3 });
    const result = traverseEdge(edge, makeState(), DEFAULT_PREFERENCES, WALK);

    assert.equal(result.weight, 60.0 * 2.0);
  });
});

describe("C57 stairs reluctance", () => {
  it("non-wheelchair ascending stairs: walk.reluctance * walk.stairsReluctance", () => {
    const edge = pathwayEdge({ traversalTime: 60, stairCount: 5 });
    const result = traverseEdge(edge, makeState(), DEFAULT_PREFERENCES, WALK);

    assert.equal(result.weight, 60.0 * 2.0 * 2.0);
  });

  it("wheelchair ascending stairs: wheelchair.stairsReluctance", () => {
    const edge = pathwayEdge({ traversalTime: 60, stairCount: 5 });
    const prefs = otpTestPrefs();
    const result = traverseEdge(edge, makeState(), prefs, WHEELCHAIR);

    const expected = 60.0 * (1.0 * 2.0 * 25.0);
    assert.equal(result.weight, expected);
  });

  it("descending stairs (stairCount < 0) with distance: no stairs penalty", () => {
    const edge = pathwayEdge({ distance: 60.0, stairCount: -5 });
    const prefs = otpTestPrefs();
    const result = traverseEdge(edge, makeState(), prefs, WALK);

    const timeMs = BigInt(Math.trunc((1000.0 * 60.0) / 10.0));
    const timeSeconds = Number(timeMs) / 1000.0;
    assert.equal(result.weight, timeSeconds * 2.0);
  });
});

describe("wheelchair reluctance order", () => {
  it("accessible edge: base 1.0 * walk.reluctance", () => {
    const edge = pathwayEdge({ distance: 60.0 });
    const prefs = otpTestPrefs();
    const result = traverseEdge(edge, makeState(), prefs, WHEELCHAIR);

    const timeMs = BigInt(Math.trunc((1000.0 * 60.0) / 10.0));
    const timeSeconds = Number(timeMs) / 1000.0;
    assert.equal(result.weight, timeSeconds * (1.0 * 2.0));
  });

  it("inaccessible edge: inaccessibleStreetReluctance * walk.reluctance", () => {
    const edge = pathwayEdge({ distance: 60.0 });
    const prefs = otpTestPrefs();
    const result = traverseEdge(edge, makeState(), prefs, WHEELCHAIR_INACCESSIBLE);

    const timeMs = BigInt(Math.trunc((1000.0 * 60.0) / 10.0));
    const timeSeconds = Number(timeMs) / 1000.0;
    assert.equal(result.weight, timeSeconds * (25.0 * 2.0));
  });

  it("inaccessible pathway is never blocked", () => {
    const edge = pathwayEdge({ distance: 60.0 });
    const prefs = otpTestPrefs();
    const result = traverseEdge(edge, makeState(), prefs, WHEELCHAIR_INACCESSIBLE);

    assert.notEqual(result, null);
  });
});

describe("C106 slope penalty table", () => {
  const slopes = [
    [0.07, 120],
    [0.08, 120],
    [0.09, 239],
    [0.091, 251],
    [0.0915, 257],
    [0.11, 480],
  ];

  for (const [slope, expectedWeight] of slopes) {
    it(`slope ${slope} → truncated weight ${expectedWeight}`, () => {
      const edge = pathwayEdge({ traversalTime: 60, distance: 100.0, maxSlope: slope });
      const prefs = otpTestPrefs();
      const result = traverseEdge(edge, makeState(), prefs, WHEELCHAIR);

      assert.equal(result.elapsedMs, 60000n);
      assert.equal(Math.trunc(result.weight), expectedWeight);
    });
  }

  it("reverse slope symmetry: negated slope penalised identically", () => {
    const fwd = pathwayEdge({ traversalTime: 60, distance: 100.0, maxSlope: 0.09 });
    const rev = pathwayEdge({ traversalTime: 60, distance: 100.0, maxSlope: -0.09 });
    const prefs = otpTestPrefs();

    const sFwd = traverseEdge(fwd, makeState(), prefs, WHEELCHAIR);
    const sRev = traverseEdge(rev, makeState(), prefs, WHEELCHAIR);

    assert.equal(sFwd.weight, sRev.weight);
  });

  it("slopeExceededReluctance == 0 disables slope term", () => {
    const edge = pathwayEdge({ traversalTime: 60, distance: 100.0, maxSlope: 0.11 });
    const prefs = createPreferences({
      walk: { speed: 10.0 },
      wheelchair: {
        inaccessibleStreetReluctance: 25.0,
        maxSlope: 0.08,
        slopeExceededReluctance: 0.0,
        stairsReluctance: 25.0,
      },
    });
    const result = traverseEdge(edge, makeState(), prefs, WHEELCHAIR);

    assert.equal(Math.trunc(result.weight), 120);
  });

  it("slope penalty does not apply in non-wheelchair mode", () => {
    const edge = pathwayEdge({ traversalTime: 60, distance: 100.0, maxSlope: 0.11 });
    const prefs = otpTestPrefs();
    const result = traverseEdge(edge, makeState(), prefs, WALK);

    assert.equal(result.weight, 120.0);
  });
});

describe("C86 default elevator totals", () => {
  it("board + hop + alight = 110s, weight 236", () => {
    const prefs = DEFAULT_PREFERENCES;

    const board = elevatorBoardEdge();
    const hop = elevatorHopEdge({ levelDelta: 1 });
    const alight = elevatorAlightEdge();

    const s1 = traverseEdge(board, makeState(), prefs, WALK);
    assert.equal(s1.elapsedMs, 90000n);
    assert.equal(s1.weight, 195.0);

    const s2 = traverseEdge(hop, s1, prefs, WALK);
    assert.equal(s2.elapsedMs, 110000n);
    assert.equal(s2.weight, 235.0);

    const s3 = traverseEdge(alight, s2, prefs, WALK);
    assert.equal(s3.elapsedMs, 110000n);
    assert.equal(s3.weight, 236.0);
  });
});

describe("elevator board edge", () => {
  it("uses boardSlackSeconds time and boardCostSeconds + reluctance * time weight", () => {
    const prefs = DEFAULT_PREFERENCES;
    const edge = elevatorBoardEdge();
    const result = traverseEdge(edge, makeState(), prefs, WALK);

    assert.equal(result.elapsedMs, 90000n);
    assert.equal(result.weight, 15.0 + 2.0 * 90.0);
  });

  it("NaN elevator.reluctance blocks board edge", () => {
    const prefs = createPreferences({ elevator: { reluctance: NaN } });
    const edge = elevatorBoardEdge();
    const result = traverseEdge(edge, makeState(), prefs, WALK);

    assert.equal(result, null);
  });
});

describe("elevator hop edge", () => {
  it("travelTime > 0 takes precedence over hopTime * levels", () => {
    const edge = elevatorHopEdge({ traversalTime: 25, levelDelta: 5 });
    const prefs = createPreferences({ elevator: { hopTimeSeconds: 20, reluctance: 3.0 } });
    const result = traverseEdge(edge, makeState(), prefs, WALK);

    assert.equal(result.elapsedMs, 25000n);
    assert.equal(result.weight, 75.0);
  });

  it("travelTime null falls back to trunc(hopTimeSeconds * levels)", () => {
    const edge = elevatorHopEdge({ traversalTime: null, levelDelta: 5 });
    const prefs = createPreferences({ elevator: { hopTimeSeconds: 30, reluctance: 1.0 } });
    const result = traverseEdge(edge, makeState(), prefs, WALK);

    assert.equal(result.elapsedMs, 150000n);
    assert.equal(result.weight, 150.0);
  });

  it("travelTime 0 falls back to hopTime * levels", () => {
    const edge = elevatorHopEdge({ traversalTime: 0, levelDelta: 2 });
    const prefs = createPreferences({ elevator: { hopTimeSeconds: 20, reluctance: 2.0 } });
    const result = traverseEdge(edge, makeState(), prefs, WALK);

    assert.equal(result.elapsedMs, 40000n);
    assert.equal(result.weight, 80.0);
  });

  it("NaN elevator.reluctance blocks hop edge", () => {
    const prefs = createPreferences({ elevator: { reluctance: NaN } });
    const edge = elevatorHopEdge();
    const result = traverseEdge(edge, makeState(), prefs, WALK);

    assert.equal(result, null);
  });
});

describe("elevator alight edge", () => {
  it("adds weight 1, no time", () => {
    const edge = elevatorAlightEdge();
    const result = traverseEdge(edge, makeState(), DEFAULT_PREFERENCES, WALK);

    assert.equal(result.elapsedMs, 0n);
    assert.equal(result.weight, 1.0);
  });

  it("does not read elevator.reluctance", () => {
    const prefs = createPreferences({ elevator: { reluctance: NaN } });
    const edge = elevatorAlightEdge();
    const result = traverseEdge(edge, makeState(), prefs, WALK);

    assert.notEqual(result, null);
    assert.equal(result.weight, 1.0);
  });
});

describe("C82 wheelchair gate", () => {
  it("possible + wheelchair: no extra cost", () => {
    const edge = elevatorHopEdge({ accessibility: "possible" });
    const result = traverseEdge(edge, makeState(), DEFAULT_PREFERENCES, WHEELCHAIR);

    assert.notEqual(result, null);
    assert.equal(result.weight, 40.0);
  });

  it("no_information + wheelchair + !onlyConsiderAccessible: adds unknownCost", () => {
    const edge = elevatorHopEdge({ accessibility: "no_information" });
    const result = traverseEdge(edge, makeState(), DEFAULT_PREFERENCES, WHEELCHAIR);

    assert.notEqual(result, null);
    assert.equal(result.weight, 40.0 + 20);
  });

  it("not_possible + wheelchair + !onlyConsiderAccessible: adds inaccessibleCost", () => {
    const edge = elevatorHopEdge({ accessibility: "not_possible" });
    const result = traverseEdge(edge, makeState(), DEFAULT_PREFERENCES, WHEELCHAIR);

    assert.notEqual(result, null);
    assert.equal(result.weight, 40.0 + 3600);
  });

  it("no_information + wheelchair + onlyConsiderAccessible: blocked", () => {
    const edge = elevatorHopEdge({ accessibility: "no_information" });
    const prefs = createPreferences({
      wheelchair: { elevator: { onlyConsiderAccessible: true } },
    });
    const result = traverseEdge(edge, makeState(), prefs, WHEELCHAIR);

    assert.equal(result, null);
  });

  it("not_possible + wheelchair + onlyConsiderAccessible: blocked", () => {
    const edge = elevatorHopEdge({ accessibility: "not_possible" });
    const prefs = createPreferences({
      wheelchair: { elevator: { onlyConsiderAccessible: true } },
    });
    const result = traverseEdge(edge, makeState(), prefs, WHEELCHAIR);

    assert.equal(result, null);
  });

  it("possible + wheelchair + onlyConsiderAccessible: not blocked", () => {
    const edge = elevatorHopEdge({ accessibility: "possible" });
    const prefs = createPreferences({
      wheelchair: { elevator: { onlyConsiderAccessible: true } },
    });
    const result = traverseEdge(edge, makeState(), prefs, WHEELCHAIR);

    assert.notEqual(result, null);
    assert.equal(result.weight, 40.0);
  });

  it("non-wheelchair mode: accessibility has no effect", () => {
    const edge = elevatorHopEdge({ accessibility: "not_possible" });
    const prefs = createPreferences({
      wheelchair: { elevator: { onlyConsiderAccessible: true } },
    });
    const result = traverseEdge(edge, makeState(), prefs, WALK);

    assert.notEqual(result, null);
    assert.equal(result.weight, 40.0);
  });
});

describe("NaN preference matrix", () => {
  it("walk.speed NaN: positive distance narrows time to 0n, weight-1", () => {
    const edge = pathwayEdge({ distance: 60.0 });
    const prefs = createPreferences({ walk: { speed: NaN } });
    const result = traverseEdge(edge, makeState(), prefs, WALK);

    assert.equal(result.elapsedMs, 0n);
    assert.equal(result.weight, 1.0);
  });

  it("walk.speed NaN: explicit traversalTime does not read speed", () => {
    const edge = pathwayEdge({ traversalTime: 60 });
    const prefs = createPreferences({ walk: { speed: NaN } });
    const result = traverseEdge(edge, makeState(), prefs, WALK);

    assert.equal(result.elapsedMs, 60000n);
    assert.equal(result.weight, 120.0);
  });

  it("walk.reluctance NaN: blocks positive-time pathway", () => {
    const edge = pathwayEdge({ traversalTime: 60 });
    const prefs = createPreferences({ walk: { reluctance: NaN } });
    const result = traverseEdge(edge, makeState(), prefs, WALK);

    assert.equal(result, null);
  });

  it("walk.reluctance NaN: empty pathway (zero time) not blocked", () => {
    const edge = pathwayEdge({});
    const prefs = createPreferences({ walk: { reluctance: NaN } });
    const result = traverseEdge(edge, makeState(), prefs, WALK);

    assert.notEqual(result, null);
    assert.equal(result.weight, 1.0);
  });

  it("walk.stairsReluctance NaN: blocks non-wheelchair ascending-stairs edge", () => {
    const edge = pathwayEdge({ traversalTime: 60, stairCount: 5 });
    const prefs = createPreferences({ walk: { stairsReluctance: NaN } });
    const result = traverseEdge(edge, makeState(), prefs, WALK);

    assert.equal(result, null);
  });

  it("walk.stairsReluctance NaN: non-stairs edge not blocked", () => {
    const edge = pathwayEdge({ traversalTime: 60, stairCount: null });
    const prefs = createPreferences({ walk: { stairsReluctance: NaN } });
    const result = traverseEdge(edge, makeState(), prefs, WALK);

    assert.notEqual(result, null);
    assert.equal(result.weight, 120.0);
  });

  it("wheelchair.inaccessibleStreetReluctance NaN: blocks inaccessible edge in wheelchair mode", () => {
    const edge = pathwayEdge({ traversalTime: 60 });
    const prefs = createPreferences({ wheelchair: { inaccessibleStreetReluctance: NaN } });
    const result = traverseEdge(edge, makeState(), prefs, WHEELCHAIR_INACCESSIBLE);

    assert.equal(result, null);
  });

  it("wheelchair.inaccessibleStreetReluctance NaN: accessible edge not blocked", () => {
    const edge = pathwayEdge({ traversalTime: 60 });
    const prefs = createPreferences({ wheelchair: { inaccessibleStreetReluctance: NaN } });
    const result = traverseEdge(edge, makeState(), prefs, WHEELCHAIR);

    assert.notEqual(result, null);
  });

  it("wheelchair.maxSlope NaN: disables slope penalty only", () => {
    const edge = pathwayEdge({ traversalTime: 60, distance: 100.0, maxSlope: 0.11 });
    const prefs = createPreferences({
      walk: { speed: 10.0 },
      wheelchair: { maxSlope: NaN, slopeExceededReluctance: 1.0 },
    });
    const result = traverseEdge(edge, makeState(), prefs, WHEELCHAIR);

    assert.notEqual(result, null);
    assert.equal(Math.trunc(result.weight), 120);
  });

  it("wheelchair.slopeExceededReluctance NaN: disables slope penalty only", () => {
    const edge = pathwayEdge({ traversalTime: 60, distance: 100.0, maxSlope: 0.11 });
    const prefs = createPreferences({
      walk: { speed: 10.0 },
      wheelchair: { maxSlope: 0.08, slopeExceededReluctance: NaN },
    });
    const result = traverseEdge(edge, makeState(), prefs, WHEELCHAIR);

    assert.notEqual(result, null);
    assert.equal(Math.trunc(result.weight), 120);
  });

  it("wheelchair.stairsReluctance NaN: blocks ascending-stairs in wheelchair mode", () => {
    const edge = pathwayEdge({ traversalTime: 60, stairCount: 5 });
    const prefs = createPreferences({ wheelchair: { stairsReluctance: NaN } });
    const result = traverseEdge(edge, makeState(), prefs, WHEELCHAIR);

    assert.equal(result, null);
  });

  it("wheelchair.stairsReluctance NaN: non-stairs wheelchair edge not blocked", () => {
    const edge = pathwayEdge({ traversalTime: 60 });
    const prefs = createPreferences({ wheelchair: { stairsReluctance: NaN } });
    const result = traverseEdge(edge, makeState(), prefs, WHEELCHAIR);

    assert.notEqual(result, null);
  });

  it("elevator.reluctance NaN: blocks board and hop; alight not blocked", () => {
    const prefs = createPreferences({ elevator: { reluctance: NaN } });

    const board = traverseEdge(elevatorBoardEdge(), makeState(), prefs, WALK);
    assert.equal(board, null);

    const hop = traverseEdge(elevatorHopEdge(), makeState(), prefs, WALK);
    assert.equal(hop, null);

    const alight = traverseEdge(elevatorAlightEdge(), makeState(), prefs, WALK);
    assert.notEqual(alight, null);
    assert.equal(alight.weight, 1.0);
  });
});

describe("weight increment blocking", () => {
  it("negative weight increment is blocked", () => {
    const edge = pathwayEdge({ traversalTime: 60 });
    const prefs = {
      walk: { speed: 1.33, reluctance: -1.0, stairsReluctance: 2.0 },
      wheelchair: {
        inaccessibleStreetReluctance: 25.0,
        maxSlope: 0.083,
        slopeExceededReluctance: 1.0,
        stairsReluctance: 100.0,
        elevator: { onlyConsiderAccessible: false, unknownCost: 20, inaccessibleCost: 3600 },
      },
      elevator: { boardCostSeconds: 15, boardSlackSeconds: 90, hopTimeSeconds: 20, reluctance: 2.0 },
    };
    const result = traverseEdge(edge, makeState(), prefs, WALK);

    assert.equal(result, null);
  });

  it("infinite weight increment is blocked", () => {
    const edge = pathwayEdge({ traversalTime: 60, stairCount: 5 });
    const prefs = {
      walk: { speed: 1.33, reluctance: 2.0, stairsReluctance: Infinity },
      wheelchair: {
        inaccessibleStreetReluctance: 25.0,
        maxSlope: 0.083,
        slopeExceededReluctance: 1.0,
        stairsReluctance: 100.0,
        elevator: { onlyConsiderAccessible: false, unknownCost: 20, inaccessibleCost: 3600 },
      },
      elevator: { boardCostSeconds: 15, boardSlackSeconds: 90, hopTimeSeconds: 20, reluctance: 2.0 },
    };
    const result = traverseEdge(edge, makeState(), prefs, WALK);

    assert.equal(result, null);
  });
});

describe("checked signed-64 overflow", () => {
  it("elapsed overflow throws NumericOverflowError", () => {
    const edge = pathwayEdge({ traversalTime: 2147483647 });
    const state = makeState(0.0, 9223372036854775807n - 1000n);

    assert.throws(
      () => traverseEdge(edge, state, DEFAULT_PREFERENCES, WALK),
      (err) => {
        assert.ok(err instanceof NumericOverflowError);
        assert.equal(err.field, "elapsedMs");
        return true;
      },
    );
  });

  it("valid large elapsed does not throw", () => {
    const edge = pathwayEdge({ traversalTime: 1 });
    const state = makeState(0.0, 9223372036854775807n - 1000n);
    const result = traverseEdge(edge, state, DEFAULT_PREFERENCES, WALK);

    assert.equal(result.elapsedMs, 9223372036854775807n);
  });

  it("elevator board overflow throws NumericOverflowError", () => {
    const edge = elevatorBoardEdge();
    const state = makeState(0.0, 9223372036854775807n - 89000n);

    assert.throws(
      () => traverseEdge(edge, state, DEFAULT_PREFERENCES, WALK),
      (err) => {
        assert.ok(err instanceof NumericOverflowError);
        return true;
      },
    );
  });
});

describe("weight accumulation", () => {
  it("accumulates from prior state", () => {
    const edge = pathwayEdge({ traversalTime: 60 });
    const state = makeState(10.0, 5000n);
    const result = traverseEdge(edge, state, DEFAULT_PREFERENCES, WALK);

    assert.equal(result.elapsedMs, 65000n);
    assert.equal(result.weight, 130.0);
  });
});
