import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { DEFAULT_PREFERENCES, createPreferences } from "../../src/preferences.js";
import { contract } from "../helpers/contract.js";

contract(["C95", "C97", "C98", "C99", "C100", "C101", "C102", "C103", "C104", "C105"], "preferences.test.js");

describe("DEFAULT_PREFERENCES", () => {
  it("contains exact raw literals", () => {
    assert.equal(DEFAULT_PREFERENCES.walk.speed, 1.33);
    assert.equal(DEFAULT_PREFERENCES.walk.reluctance, 2.0);
    assert.equal(DEFAULT_PREFERENCES.walk.stairsReluctance, 2.0);
    assert.equal(DEFAULT_PREFERENCES.wheelchair.inaccessibleStreetReluctance, 25.0);
    assert.equal(DEFAULT_PREFERENCES.wheelchair.maxSlope, 0.083);
    assert.equal(DEFAULT_PREFERENCES.wheelchair.slopeExceededReluctance, 1.0);
    assert.equal(DEFAULT_PREFERENCES.wheelchair.stairsReluctance, 100.0);
    assert.equal(DEFAULT_PREFERENCES.wheelchair.elevator.onlyConsiderAccessible, false);
    assert.equal(DEFAULT_PREFERENCES.wheelchair.elevator.unknownCost, 20);
    assert.equal(DEFAULT_PREFERENCES.wheelchair.elevator.inaccessibleCost, 3600);
    assert.equal(DEFAULT_PREFERENCES.elevator.boardCostSeconds, 15);
    assert.equal(DEFAULT_PREFERENCES.elevator.boardSlackSeconds, 90);
    assert.equal(DEFAULT_PREFERENCES.elevator.hopTimeSeconds, 20);
    assert.equal(DEFAULT_PREFERENCES.elevator.reluctance, 2.0);
  });

  it("is recursively frozen", () => {
    assert.ok(Object.isFrozen(DEFAULT_PREFERENCES));
    assert.ok(Object.isFrozen(DEFAULT_PREFERENCES.walk));
    assert.ok(Object.isFrozen(DEFAULT_PREFERENCES.wheelchair));
    assert.ok(Object.isFrozen(DEFAULT_PREFERENCES.wheelchair.elevator));
    assert.ok(Object.isFrozen(DEFAULT_PREFERENCES.elevator));
  });

  it("does not contain inert OTP fields", () => {
    const defaults = /** @type {any} */ (DEFAULT_PREFERENCES);
    assert.equal(defaults.walk.board_cost, undefined);
    assert.equal(defaults.walk.stairs_time_factor, undefined);
    assert.equal(defaults.walk.safety_factor, undefined);
    assert.equal(defaults.wheelchair.trip, undefined);
    assert.equal(defaults.wheelchair.stop, undefined);
    assert.equal(defaults.street, undefined);
  });
});

describe("createPreferences", () => {
  it("returns defaults when called with no arguments", () => {
    const prefs = createPreferences();
    assert.equal(prefs.walk.speed, 1.33);
    assert.equal(prefs.elevator.hopTimeSeconds, 20);
  });

  it("returns a fresh recursively frozen object each call", () => {
    const a = createPreferences();
    const b = createPreferences();
    assert.notEqual(a, b);
    assert.ok(Object.isFrozen(a));
    assert.ok(Object.isFrozen(a.walk));
    assert.ok(Object.isFrozen(a.wheelchair.elevator));
    assert.ok(Object.isFrozen(a.elevator));
  });

  it("applies numeric overrides with normalization", () => {
    const prefs = createPreferences({ walk: { speed: 1.5 } });
    assert.equal(prefs.walk.speed, 1.5);
    assert.equal(prefs.walk.reluctance, 2.0);
  });

  it("normalizes reluctance with band-based rounding", () => {
    const prefs = createPreferences({ walk: { reluctance: 1.555 } });
    assert.equal(prefs.walk.reluctance, 1.56);
  });

  it("normalizes speed with clamping and band-based rounding", () => {
    const prefs = createPreferences({ walk: { speed: 0.05 } });
    assert.equal(prefs.walk.speed, 0.1);
  });

  it("normalizes ratio (maxSlope) to 3dp then range checks", () => {
    const prefs = createPreferences({ wheelchair: { maxSlope: 0.0835 } });
    assert.equal(prefs.wheelchair.maxSlope, 0.084);
  });

  it("rejects ratio out of [0,1] after rounding", () => {
    assert.throws(() => createPreferences({ wheelchair: { maxSlope: 1.5 } }), RangeError);
  });

  it("rejects negative reluctance", () => {
    assert.throws(() => createPreferences({ walk: { reluctance: -1 } }), RangeError);
  });

  it("rejects speed above 340", () => {
    assert.throws(
      () => createPreferences({ walk: { speed: 341 } }),
      { name: "RangeError", message: "walk.speed out of range" },
    );
  });

  it("allows NaN for numeric fields", () => {
    const prefs = createPreferences({ walk: { speed: NaN } });
    assert.ok(Number.isNaN(prefs.walk.speed));
  });

  it("rejects infinity for numeric fields", () => {
    assert.throws(() => createPreferences({ walk: { speed: Infinity } }), RangeError);
    assert.throws(() => createPreferences({ walk: { reluctance: -Infinity } }), RangeError);
  });

  it("canonicalizes -0 reluctance to +0", () => {
    const prefs = createPreferences({ walk: { reluctance: -0 } });
    assert.ok(Object.is(prefs.walk.reluctance, 0));
  });

  it("canonicalizes -0 speed to 0.1", () => {
    const prefs = createPreferences({ walk: { speed: -0 } });
    assert.equal(prefs.walk.speed, 0.1);
  });

  it("canonicalizes -0 ratio to +0", () => {
    const prefs = createPreferences({ wheelchair: { maxSlope: -0 } });
    assert.ok(Object.is(prefs.wheelchair.maxSlope, 0));
  });

  describe("elevator duration fields", () => {
    it("requires non-negative safe integers", () => {
      const prefs = createPreferences({ elevator: { boardCostSeconds: 30 } });
      assert.equal(prefs.elevator.boardCostSeconds, 30);
    });

    it("rejects NaN", () => {
      assert.throws(() => createPreferences({ elevator: { boardCostSeconds: NaN } }), TypeError);
    });

    it("rejects infinity", () => {
      assert.throws(() => createPreferences({ elevator: { boardCostSeconds: Infinity } }), TypeError);
    });

    it("rejects -0", () => {
      assert.throws(() => createPreferences({ elevator: { boardCostSeconds: -0 } }), TypeError);
    });

    it("rejects fractions", () => {
      assert.throws(() => createPreferences({ elevator: { boardCostSeconds: 1.5 } }), TypeError);
    });

    it("rejects strings", () => {
      assert.throws(() => createPreferences({ elevator: { boardCostSeconds: "15" } }), TypeError);
    });

    it("rejects booleans", () => {
      assert.throws(() => createPreferences({ elevator: { boardCostSeconds: true } }), TypeError);
    });

    it("rejects boxed numbers", () => {
      assert.throws(
        () => createPreferences({ elevator: { boardCostSeconds: new Number(15) } }),
        TypeError,
      );
    });

    it("rejects bigints", () => {
      assert.throws(() => createPreferences({ elevator: { boardCostSeconds: 15n } }), TypeError);
    });

    it("rejects negative values", () => {
      assert.throws(() => createPreferences({ elevator: { boardCostSeconds: -1 } }), TypeError);
    });
  });

  describe("wheelchair.elevator", () => {
    it("carries the three C82 gate values with pinned defaults", () => {
      const prefs = createPreferences();
      assert.equal(prefs.wheelchair.elevator.onlyConsiderAccessible, false);
      assert.equal(prefs.wheelchair.elevator.unknownCost, 20);
      assert.equal(prefs.wheelchair.elevator.inaccessibleCost, 3600);
    });

    it("onlyConsiderAccessible requires primitive boolean", () => {
      const prefs = createPreferences({
        wheelchair: { elevator: { onlyConsiderAccessible: true } },
      });
      assert.equal(prefs.wheelchair.elevator.onlyConsiderAccessible, true);
    });

    it("onlyConsiderAccessible rejects 0", () => {
      assert.throws(
        () => createPreferences({ wheelchair: { elevator: { onlyConsiderAccessible: 0 } } }),
        TypeError,
      );
    });

    it("onlyConsiderAccessible rejects 1", () => {
      assert.throws(
        () => createPreferences({ wheelchair: { elevator: { onlyConsiderAccessible: 1 } } }),
        TypeError,
      );
    });

    it("onlyConsiderAccessible rejects boxed Boolean", () => {
      assert.throws(
        () =>
          createPreferences({
            wheelchair: { elevator: { onlyConsiderAccessible: new Boolean(true) } },
          }),
        TypeError,
      );
    });

    it("unknownCost and inaccessibleCost bypass decimal normalization", () => {
      const prefs = createPreferences({
        wheelchair: { elevator: { unknownCost: 99, inaccessibleCost: 7200 } },
      });
      assert.equal(prefs.wheelchair.elevator.unknownCost, 99);
      assert.equal(prefs.wheelchair.elevator.inaccessibleCost, 7200);
    });

    it("unknownCost rejects non-integer", () => {
      assert.throws(
        () => createPreferences({ wheelchair: { elevator: { unknownCost: 1.5 } } }),
        TypeError,
      );
    });

    it("unknownCost rejects negative", () => {
      assert.throws(
        () => createPreferences({ wheelchair: { elevator: { unknownCost: -1 } } }),
        TypeError,
      );
    });

    it("unknownCost rejects values outside int32 range", () => {
      assert.throws(
        () => createPreferences({ wheelchair: { elevator: { unknownCost: 2147483648 } } }),
        TypeError,
      );
    });
  });

  describe("immutability", () => {
    it("does not mutate the input overrides object", () => {
      const overrides = { walk: { speed: 2.0 } };
      createPreferences(overrides);
      assert.equal(overrides.walk.speed, 2.0);
    });

    it("is not affected by later mutation of the overrides object", () => {
      const overrides = { walk: { speed: 2.0 } };
      const prefs = createPreferences(overrides);
      overrides.walk.speed = 999;
      assert.equal(prefs.walk.speed, 2.0);
    });

    it("rejects non-object overrides", () => {
      // @ts-expect-error Runtime validation must reject null.
      assert.throws(() => createPreferences(null), TypeError);
      // @ts-expect-error Runtime validation must reject primitives.
      assert.throws(() => createPreferences("bad"), TypeError);
      // @ts-expect-error Runtime validation must reject primitives.
      assert.throws(() => createPreferences(42), TypeError);
    });

    it("rejects non-object nested overrides", () => {
      assert.throws(() => createPreferences({ walk: "bad" }), TypeError);
      assert.throws(() => createPreferences({ walk: null }), TypeError);
    });
  });

  describe("decimal clone isolation", () => {
    it("remains unchanged by hostile imported Decimal reconfiguration", async () => {
      const { default: DecimalImport } = await import("decimal.js");
      const Decimal = /** @type {any} */ (DecimalImport);
      const originalPrecision = Decimal.precision;
      Decimal.set({ precision: 1 });
      try {
        const prefs = createPreferences({ walk: { reluctance: 1.555 } });
        assert.equal(prefs.walk.reluctance, 1.56);
      } finally {
        Decimal.set({ precision: originalPrecision });
      }
    });
  });
});
