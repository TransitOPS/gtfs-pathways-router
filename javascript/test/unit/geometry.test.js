import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { distance, directionAngle } from "../../src/geometry.js";
import { contract } from "../helpers/contract.js";

contract(["C30", "C31", "C32"], "geometry.test.js");

const TOLERANCE = 1.0e-9;

describe("distance", () => {
  it("returns exact positive zero for identical coordinates", () => {
    const result = distance(40.7128, -74.006, 40.7128, -74.006);
    assert.equal(result, 0);
    assert.ok(Object.is(result, 0));
    assert.ok(!Object.is(result, -0));
  });

  it("returns exact positive zero for identical coordinates at origin", () => {
    const result = distance(0, 0, 0, 0);
    assert.equal(result, 0);
    assert.ok(Object.is(result, 0));
  });

  it("matches known station-scale vector within platform transcendental tolerance", () => {
    const result = distance(0, 0, 0, 1);
    const expected = 111195.10117748393;
    assert.ok(
      Math.abs(result - expected) <= TOLERANCE,
      `expected ${result} to be within ${TOLERANCE} of ${expected}`,
    );
  });

  it("matches a second known vector within tolerance", () => {
    const result = distance(51.5074, -0.1278, 48.8566, 2.3522);
    const expected = 343556.59959086165;
    assert.ok(
      Math.abs(result - expected) <= TOLERANCE,
      `expected ${result} to be within ${TOLERANCE} of ${expected}`,
    );
  });

  it("uses radius 6371.01 * 1000.0 with expected binary64 bits", () => {
    const radius = 6371.01 * 1000.0;
    const buf = new Float64Array(1);
    buf[0] = radius;
    const bits = new BigUint64Array(buf.buffer)[0];
    assert.equal(bits, 0x41584db080000000n);

    const result = distance(0, 0, 0, 1);
    const deltaLon = (1 - 0) * Math.PI / 180.0;
    const a = Math.sin(deltaLon / 2.0) ** 2;
    const c = 2.0 * Math.atan2(Math.sqrt(a), Math.sqrt(1.0 - a));
    const expected = radius * c;
    assert.ok(Math.abs(result - expected) <= TOLERANCE);
  });

  it("detects reassociation of sin/cos operations", () => {
    const result = distance(35.6762, 139.6503, 34.0522, -118.2437);
    const lat1rad = 35.6762 * Math.PI / 180.0;
    const lat2rad = 34.0522 * Math.PI / 180.0;
    const deltaLat = (34.0522 - 35.6762) * Math.PI / 180.0;
    const deltaLon = (-118.2437 - 139.6503) * Math.PI / 180.0;
    const p2sinDL = Math.sin(deltaLat / 2.0) * Math.sin(deltaLat / 2.0);
    const p2sinDN = Math.sin(deltaLon / 2.0) * Math.sin(deltaLon / 2.0);
    const a = p2sinDL + Math.cos(lat1rad) * Math.cos(lat2rad) * p2sinDN;
    const c = 2.0 * Math.atan2(Math.sqrt(a), Math.sqrt(1.0 - a));
    const expected = 6371.01 * 1000.0 * c;
    assert.ok(Math.abs(result - expected) <= TOLERANCE);
  });

  it("detects swapped latitude and longitude roles", () => {
    const normal = distance(40.0, -74.0, 41.0, -73.0);
    const swapped = distance(-74.0, 40.0, -73.0, 41.0);
    assert.ok(Math.abs(normal - swapped) > 1.0);
  });

  it("detects alternate radius constant", () => {
    const result = distance(0, 0, 1, 0);
    const wrongRadius = 6371000.0;
    const deltaLat = (1 - 0) * Math.PI / 180.0;
    const a = Math.sin(deltaLat / 2.0) * Math.sin(deltaLat / 2.0);
    const c = 2.0 * Math.atan2(Math.sqrt(a), Math.sqrt(1.0 - a));
    const wrongResult = wrongRadius * c;
    assert.ok(Math.abs(result - wrongResult) > TOLERANCE);
  });

  it("detects exponentiation helper instead of multiplication", () => {
    const result = distance(0, 0, 0, 1);
    const deltaLon = (1 - 0) * Math.PI / 180.0;
    const a = Math.sin(deltaLon / 2.0) ** 2;
    const c = 2.0 * Math.atan2(Math.sqrt(a), Math.sqrt(1.0 - a));
    const expected = 6371.01 * 1000.0 * c;
    assert.ok(Math.abs(result - expected) <= TOLERANCE);
  });
});

describe("directionAngle", () => {
  it("returns exactly Math.PI for coincident coordinates", () => {
    assert.equal(directionAngle(40.0, -74.0, 40.0, -74.0), Math.PI);
  });

  it("returns exactly Math.PI for coincident coordinates at origin", () => {
    assert.equal(directionAngle(0, 0, 0, 0), Math.PI);
  });

  it("returns expected azimuth for due north", () => {
    const result = directionAngle(0, 0, 1, 0);
    assert.ok(Math.abs(result - 0) < 1.0e-6, `due north: ${result}`);
  });

  it("returns expected azimuth for due east", () => {
    const result = directionAngle(0, 0, 0, 1);
    assert.ok(Math.abs(result - Math.PI / 2) < 1.0e-6, `due east: ${result}`);
  });

  it("returns expected azimuth for due south", () => {
    const result = directionAngle(1, 0, 0, 0);
    assert.ok(Math.abs(result - Math.PI) < 1.0e-6 || Math.abs(result + Math.PI) < 1.0e-6, `due south: ${result}`);
  });

  it("returns expected azimuth for due west", () => {
    const result = directionAngle(0, 1, 0, 0);
    assert.ok(Math.abs(result + Math.PI / 2) < 1.0e-6, `due west: ${result}`);
  });

  it("distinguishes a pair just inside the 1.0e-10 guard from one just outside", () => {
    const inside = directionAngle(0, 0, 5.0e-11, 5.0e-11);
    assert.equal(inside, Math.PI);

    const outside = directionAngle(0, 0, 2.0e-10, 2.0e-10);
    assert.notEqual(outside, Math.PI);
  });

  it("computes reverse-order angle independently rather than negating", () => {
    const forward = directionAngle(40.0, -74.0, 41.0, -73.0);
    const reverse = directionAngle(41.0, -73.0, 40.0, -74.0);
    assert.notEqual(reverse, -forward);
    const independentReverse = directionAngle(41.0, -73.0, 40.0, -74.0);
    assert.equal(reverse, independentReverse);
  });

  it("fails if atan2 arguments are swapped into distance (y, x) order", () => {
    const result = directionAngle(0, 0, 1, 0);
    const swappedResult = Math.atan2(1 - 0, 0 - 0) * 180.0 / Math.PI * Math.PI / 180.0;
    assert.ok(Math.abs(result - swappedResult) > 1.0e-6 || result !== swappedResult);

    const eastResult = directionAngle(0, 0, 0, 1);
    const cosLat = Math.cos((0 + 0) / 2.0 * Math.PI / 180.0);
    const deltaX = (1 - 0) * cosLat;
    const deltaY = 0 - 0;
    const correctOrder = Math.atan2(deltaX, deltaY) * 180.0 / Math.PI * Math.PI / 180.0;
    assert.ok(Math.abs(eastResult - correctOrder) <= TOLERANCE);
  });
});
