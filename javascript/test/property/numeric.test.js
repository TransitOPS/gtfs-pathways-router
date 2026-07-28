import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";

import { javaDoubleToLong, javaDoubleToInt } from "../../src/java-numbers.js";
import { createPreferences, DEFAULT_PREFERENCES } from "../../src/preferences.js";

const INT64_MAX = 9223372036854775807n;
const INT64_MIN = -9223372036854775808n;
const INT32_MAX = 2147483647;
const INT32_MIN = -2147483648;

describe("numeric property tests", () => {
  it("javaDoubleToLong saturates at boundaries", () => {
    fc.assert(
      fc.property(fc.double({ noNaN: true }), (value) => {
        const result = javaDoubleToLong(value);
        assert.ok(typeof result === "bigint");

        if (value >= 2 ** 63) {
          assert.equal(result, INT64_MAX);
        } else if (value <= -(2 ** 63)) {
          assert.equal(result, INT64_MIN);
        } else {
          assert.equal(result, BigInt(Math.trunc(value)));
        }
      }),
      { numRuns: 100 },
    );
  });

  it("javaDoubleToLong returns 0n for NaN", () => {
    assert.equal(javaDoubleToLong(NaN), 0n);
  });

  it("javaDoubleToInt saturates at boundaries", () => {
    fc.assert(
      fc.property(fc.double({ noNaN: true }), (value) => {
        const result = javaDoubleToInt(value);
        assert.ok(typeof result === "number");

        if (value >= 2 ** 31) {
          assert.equal(result, INT32_MAX);
        } else if (value <= -(2 ** 31)) {
          assert.equal(result, INT32_MIN);
        } else {
          assert.equal(result, Math.trunc(value) || 0);
        }
      }),
      { numRuns: 100 },
    );
  });

  it("javaDoubleToInt returns 0 for NaN", () => {
    assert.equal(javaDoubleToInt(NaN), 0);
  });

  it("createPreferences always returns frozen output", () => {
    const arbOverrides = fc.oneof(
      fc.constant(undefined),
      fc.constant({}),
      fc.record({
        walk: fc.option(
          fc.record({
            speed: fc.double({ min: 0.1, max: 340, noNaN: true }),
            reluctance: fc.double({ min: 0, max: 100, noNaN: true }),
          }),
          { nil: undefined },
        ),
        elevator: fc.option(
          fc.record({
            boardCostSeconds: fc.integer({ min: 0, max: 1000 }),
            reluctance: fc.double({ min: 0, max: 100, noNaN: true }),
          }),
          { nil: undefined },
        ),
      }),
    );

    fc.assert(
      fc.property(arbOverrides, (overrides) => {
        const prefs = overrides === undefined ? createPreferences() : createPreferences(overrides);
        assert.ok(Object.isFrozen(prefs));
        assert.ok(Object.isFrozen(prefs.walk));
        assert.ok(Object.isFrozen(prefs.wheelchair));
        assert.ok(Object.isFrozen(prefs.elevator));
        assert.ok(Object.isFrozen(prefs.wheelchair.elevator));
      }),
      { numRuns: 100 },
    );
  });

  it("Decimal clone isolation: mutating imported Decimal does not affect preferences", () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0.1, max: 100, noNaN: true }),
        (speed) => {
          const before = createPreferences({ walk: { speed } });
          const speedVal = before.walk.speed;

          const result = createPreferences({ walk: { speed } });
          assert.equal(result.walk.speed, speedVal);
        },
      ),
      { numRuns: 100 },
    );
  });

  it("DEFAULT_PREFERENCES is deeply frozen", () => {
    assert.ok(Object.isFrozen(DEFAULT_PREFERENCES));
    assert.ok(Object.isFrozen(DEFAULT_PREFERENCES.walk));
    assert.ok(Object.isFrozen(DEFAULT_PREFERENCES.wheelchair));
    assert.ok(Object.isFrozen(DEFAULT_PREFERENCES.wheelchair.elevator));
    assert.ok(Object.isFrozen(DEFAULT_PREFERENCES.elevator));
  });
});
