import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  javaDoubleToLong,
  javaDoubleToInt,
  javaMathRound,
  checkedElapsedAdd,
  bigintCeilDiv,
  safeToNumber,
  traversalTimeToMs,
  generalizedCost,
  durationFromElapsedMs,
} from "../../src/java-numbers.js";

import { NumericOverflowError, UnsafeIntegerError } from "../../src/errors.js";
import { contract } from "../helpers/contract.js";

contract(["C88", "C106", "C107", "C108"], "java-numbers.test.js");

describe("javaDoubleToLong", () => {
  it("returns 0n for NaN", () => {
    assert.equal(javaDoubleToLong(NaN), 0n);
  });

  it("saturates at Long.MAX_VALUE for values >= 2**63", () => {
    assert.equal(javaDoubleToLong(2 ** 63), 9223372036854775807n);
    assert.equal(javaDoubleToLong(Infinity), 9223372036854775807n);
    assert.equal(javaDoubleToLong(Number.MAX_VALUE), 9223372036854775807n);
  });

  it("saturates at Long.MIN_VALUE for values <= -(2**63)", () => {
    assert.equal(javaDoubleToLong(-(2 ** 63)), -9223372036854775808n);
    assert.equal(javaDoubleToLong(-Infinity), -9223372036854775808n);
    assert.equal(javaDoubleToLong(-Number.MAX_VALUE), -9223372036854775808n);
  });

  it("truncates toward zero for finite in-range values", () => {
    assert.equal(javaDoubleToLong(1.9), 1n);
    assert.equal(javaDoubleToLong(-1.9), -1n);
    assert.equal(javaDoubleToLong(0.5), 0n);
    assert.equal(javaDoubleToLong(-0.5), 0n);
    assert.equal(javaDoubleToLong(42.0), 42n);
    assert.equal(javaDoubleToLong(-42.0), -42n);
  });

  it("handles signed zero", () => {
    assert.equal(javaDoubleToLong(0), 0n);
    assert.equal(javaDoubleToLong(-0), 0n);
  });

  it("is exact above 2**53", () => {
    const val = 2 ** 53 + 1024;
    assert.equal(javaDoubleToLong(val), BigInt(val));
  });

  it("handles values just below saturation thresholds", () => {
    const below = 2 ** 63 - 1024;
    assert.equal(javaDoubleToLong(below), BigInt(below));
    const aboveNeg = -(2 ** 63) + 1024;
    assert.equal(javaDoubleToLong(aboveNeg), BigInt(aboveNeg));
  });
});

describe("javaDoubleToInt", () => {
  it("returns 0 for NaN", () => {
    assert.equal(javaDoubleToInt(NaN), 0);
  });

  it("saturates at Integer.MAX_VALUE for values >= 2**31", () => {
    assert.equal(javaDoubleToInt(2 ** 31), 2147483647);
    assert.equal(javaDoubleToInt(Infinity), 2147483647);
    assert.equal(javaDoubleToInt(Number.MAX_VALUE), 2147483647);
  });

  it("saturates at Integer.MIN_VALUE for values <= -(2**31)", () => {
    assert.equal(javaDoubleToInt(-(2 ** 31)), -2147483648);
    assert.equal(javaDoubleToInt(-Infinity), -2147483648);
    assert.equal(javaDoubleToInt(-Number.MAX_VALUE), -2147483648);
  });

  it("truncates toward zero for finite in-range values", () => {
    assert.equal(javaDoubleToInt(1.9), 1);
    assert.equal(javaDoubleToInt(-1.9), -1);
    assert.equal(javaDoubleToInt(0.5), 0);
    assert.equal(javaDoubleToInt(-0.5), 0);
    assert.equal(javaDoubleToInt(2147483646.9), 2147483646);
  });

  it("handles signed zero", () => {
    assert.equal(javaDoubleToInt(0), 0);
    assert.equal(javaDoubleToInt(-0), 0);
  });

  it("handles exact int32 boundaries", () => {
    assert.equal(javaDoubleToInt(2147483647), 2147483647);
    assert.equal(javaDoubleToInt(-2147483648), -2147483648);
  });
});

describe("javaMathRound", () => {
  it("returns 0n for NaN", () => {
    assert.equal(javaMathRound(NaN), 0n);
  });

  it("rounds half up for positive values", () => {
    assert.equal(javaMathRound(0.5), 1n);
    assert.equal(javaMathRound(1.5), 2n);
    assert.equal(javaMathRound(2.5), 3n);
    assert.equal(javaMathRound(0.4), 0n);
    assert.equal(javaMathRound(0.6), 1n);
  });

  it("rounds toward zero for negative half values (Java semantics)", () => {
    assert.equal(javaMathRound(-0.5), 0n);
    assert.equal(javaMathRound(-1.5), -1n);
    assert.equal(javaMathRound(-2.5), -2n);
  });

  it("saturates at int64 bounds", () => {
    assert.equal(javaMathRound(Infinity), 9223372036854775807n);
    assert.equal(javaMathRound(-Infinity), -9223372036854775808n);
    assert.equal(javaMathRound(Number.MAX_VALUE), 9223372036854775807n);
    assert.equal(javaMathRound(-Number.MAX_VALUE), -9223372036854775808n);
  });

  it("is exact above 2**53 where Math.round loses precision", () => {
    const val = 2 ** 53 + 0.5;
    const expected = javaDoubleToLong(Math.floor(val + 0.5));
    assert.equal(javaMathRound(val), expected);
  });

  it("handles large finite values", () => {
    assert.equal(javaMathRound(1e15), 1000000000000000n);
    assert.equal(javaMathRound(-1e15), -1000000000000000n);
  });
});

describe("checkedElapsedAdd", () => {
  const MAX = 9223372036854775807n;

  it("adds within range", () => {
    assert.equal(checkedElapsedAdd(100n, 200n), 300n);
    assert.equal(checkedElapsedAdd(0n, 0n), 0n);
  });

  it("throws NumericOverflowError on overflow", () => {
    assert.throws(() => checkedElapsedAdd(MAX, 1n), (err) => {
      assert.ok(err instanceof NumericOverflowError);
      assert.equal(err.field, "elapsedMs");
      return true;
    });
  });

  it("throws on negative result", () => {
    assert.throws(() => checkedElapsedAdd(0n, -1n), NumericOverflowError);
  });

  it("allows exact MAX", () => {
    assert.equal(checkedElapsedAdd(MAX, 0n), MAX);
  });
});

describe("bigintCeilDiv", () => {
  it("divides evenly", () => {
    assert.equal(bigintCeilDiv(1000n, 1000n), 1n);
    assert.equal(bigintCeilDiv(0n, 1000n), 0n);
  });

  it("rounds up", () => {
    assert.equal(bigintCeilDiv(1n, 1000n), 1n);
    assert.equal(bigintCeilDiv(999n, 1000n), 1n);
    assert.equal(bigintCeilDiv(1001n, 1000n), 2n);
  });
});

describe("safeToNumber", () => {
  it("converts safe integers", () => {
    assert.equal(safeToNumber("cost", 42n), 42);
    assert.equal(safeToNumber("cost", 0n), 0);
    // @ts-expect-error Runtime validation must reject non-bigint values.
    assert.equal(safeToNumber("cost", Number.MAX_SAFE_INTEGER), Number.MAX_SAFE_INTEGER);
  });

  it("throws UnsafeIntegerError for unsafe values", () => {
    const unsafe = BigInt(Number.MAX_SAFE_INTEGER) + 1n;
    assert.throws(() => safeToNumber("elapsedMs", unsafe), (err) => {
      assert.ok(err instanceof UnsafeIntegerError);
      assert.equal(err.field, "elapsedMs");
      assert.equal(err.value, unsafe.toString());
      return true;
    });
  });
});

describe("traversalTimeToMs", () => {
  it("converts int32 seconds to milliseconds", () => {
    assert.equal(traversalTimeToMs(20), 20000n);
    assert.equal(traversalTimeToMs(0), 0n);
    assert.equal(traversalTimeToMs(3600), 3600000n);
  });
});

describe("generalizedCost", () => {
  it("computes centiseconds then integer division", () => {
    assert.equal(generalizedCost(0), 0n);
    assert.equal(generalizedCost(1.0), 1n);
    assert.equal(generalizedCost(0.5), 1n);
    assert.equal(generalizedCost(0.49), 0n);
    assert.equal(generalizedCost(1.5), 2n);
    assert.equal(generalizedCost(2.0), 2n);
  });

  it("handles large weights", () => {
    assert.equal(generalizedCost(1000.0), 1000n);
  });
});

describe("durationFromElapsedMs", () => {
  it("computes ceiling division by 1000", () => {
    assert.equal(durationFromElapsedMs(0n), 0n);
    assert.equal(durationFromElapsedMs(1n), 1n);
    assert.equal(durationFromElapsedMs(999n), 1n);
    assert.equal(durationFromElapsedMs(1000n), 1n);
    assert.equal(durationFromElapsedMs(1001n), 2n);
  });
});
