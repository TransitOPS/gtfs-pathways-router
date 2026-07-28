import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { javaDoubleToLong, javaDoubleToInt, javaMathRound } from "../../src/java-numbers.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const fixture = JSON.parse(
  readFileSync(join(__dirname, "../vectors/java-numeric-v1.json"), "utf8"),
);

/** @param {string} hex */
function bitsToDouble(hex) {
  const buf = new ArrayBuffer(8);
  const view = new DataView(buf);
  view.setBigUint64(0, BigInt(hex), false);
  return view.getFloat64(0, false);
}

/** @param {number} value */
function doubleToBits(value) {
  const buf = new ArrayBuffer(8);
  const view = new DataView(buf);
  view.setFloat64(0, value, false);
  return "0x" + view.getBigUint64(0, false).toString(16).padStart(16, "0");
}

describe("java-numeric-v1 fixture", () => {
  it("has version 1", () => {
    assert.equal(fixture.version, 1);
  });

  it("has helper identity", () => {
    assert.ok(fixture.helper.source.includes("NumericOracle.java"));
    assert.ok(fixture.helper.sha256.length === 64);
    assert.ok(fixture.helper.runtime.length > 0);
  });

  it("has vectors array", () => {
    assert.ok(Array.isArray(fixture.vectors));
    assert.ok(fixture.vectors.length > 0);
  });

  it("covers all required categories", () => {
    const categories = new Set(fixture.vectors.map((/** @type {any} */ v) => v.category));
    assert.ok(categories.has("special"));
    assert.ok(categories.has("boundary"));
    assert.ok(categories.has("half-up-tie"));
    assert.ok(categories.has("shortest-string"));
    assert.ok(categories.has("cast-threshold"));
    assert.ok(categories.has("fraction"));
    assert.ok(categories.has("out-of-range"));
  });

  it("includes both signed zeros", () => {
    const zeros = fixture.vectors.filter((/** @type {any} */ v) => v.id.includes("zero"));
    const bits = zeros.map((/** @type {any} */ v) => v.input_bits);
    assert.ok(bits.includes("0x0000000000000000"));
    assert.ok(bits.includes("0x8000000000000000"));
  });

  it("includes subnormals, min normal, max finite, infinities, NaN", () => {
    const bits = fixture.vectors.map((/** @type {any} */ v) => v.input_bits);
    assert.ok(bits.includes("0x0000000000000001"));
    assert.ok(bits.includes("0x000fffffffffffff"));
    assert.ok(bits.includes("0x0010000000000000"));
    assert.ok(bits.includes("0x7fefffffffffffff"));
    assert.ok(bits.includes("0x7ff0000000000000"));
    assert.ok(bits.includes("0xfff0000000000000"));
    assert.ok(bits.includes("0x7ff8000000000000"));
  });
});

describe("vector: javaDoubleToLong", () => {
  const vectors = fixture.vectors.filter((/** @type {any} */ v) => v.operations.toLong);

  it("has toLong vectors", () => {
    assert.ok(vectors.length > 0);
  });

  for (const v of vectors) {
    it(`toLong(${v.id}): ${v.input_bits}`, () => {
      const input = bitsToDouble(v.input_bits);
      const expected = BigInt(v.operations.toLong.result);
      assert.equal(javaDoubleToLong(input), expected);
    });
  }
});

describe("vector: javaDoubleToInt", () => {
  const vectors = fixture.vectors.filter((/** @type {any} */ v) => v.operations.toInt);

  it("has toInt vectors", () => {
    assert.ok(vectors.length > 0);
  });

  for (const v of vectors) {
    it(`toInt(${v.id}): ${v.input_bits}`, () => {
      const input = bitsToDouble(v.input_bits);
      const expected = Number(v.operations.toInt.result);
      assert.equal(javaDoubleToInt(input), expected);
    });
  }
});

describe("vector: javaMathRound", () => {
  const vectors = fixture.vectors.filter((/** @type {any} */ v) => v.operations.mathRound);

  it("has mathRound vectors", () => {
    assert.ok(vectors.length > 0);
  });

  for (const v of vectors) {
    it(`mathRound(${v.id}): ${v.input_bits}`, () => {
      const input = bitsToDouble(v.input_bits);
      const expected = BigInt(v.operations.mathRound.result);
      assert.equal(javaMathRound(input), expected);
    });
  }
});

describe("vector: input bits round-trip", () => {
  for (const v of fixture.vectors) {
    it(`round-trip ${v.id}`, () => {
      const value = bitsToDouble(v.input_bits);
      const roundTrip = doubleToBits(value);
      assert.equal(roundTrip, v.input_bits);
    });
  }
});
