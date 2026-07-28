import { describe, it } from "node:test";
import assert from "node:assert/strict";
import os from "node:os";

import { load, build } from "../../src/index.js";

const ELEMENT_COUNT = 1001;
const PATHWAY_COUNT = 1000;
const WARMUP_ITERATIONS = 3;
const MEASURED_ITERATIONS = 10;
const ADVISORY_MS = 250;
const CEILING_MS = 5000;

function generateFeed() {
  const stops = [];
  for (let i = 0; i < ELEMENT_COUNT; i++) {
    stops.push({
      stop_id: `S${i}`,
      stop_name: `Stop ${i}`,
      stop_lat: (40.0 + i * 0.001).toFixed(6),
      stop_lon: (-75.0 + i * 0.001).toFixed(6),
    });
  }

  const pathways = [];
  for (let i = 0; i < PATHWAY_COUNT; i++) {
    pathways.push({
      pathway_id: `P${i}`,
      from_stop_id: `S${i}`,
      to_stop_id: `S${i + 1}`,
      pathway_mode: "1",
      is_bidirectional: "1",
      traversal_time: "60",
    });
  }

  return { stops, pathways };
}

/** @param {number[]} values */
function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) {
    return (sorted[mid - 1] + sorted[mid]) / 2;
  }
  return sorted[mid];
}

describe("build performance benchmark", () => {
  const input = generateFeed();

  it("fixture has exactly 1001 stops and 1000 pathways", () => {
    assert.equal(input.stops.length, ELEMENT_COUNT);
    assert.equal(input.pathways.length, PATHWAY_COUNT);
    assert.equal(input.pathways.length, input.stops.length - 1);
  });

  it("median build time is under the absolute ceiling", () => {
    const { feed } = load(input);

    for (let i = 0; i < WARMUP_ITERATIONS; i++) {
      build(feed);
    }

    const times = [];
    for (let i = 0; i < MEASURED_ITERATIONS; i++) {
      const start = performance.now();
      build(feed);
      times.push(performance.now() - start);
    }

    const med = median(times);
    const advisoryPass = med <= ADVISORY_MS;

    console.log(`  median: ${med.toFixed(2)} ms`);
    console.log(`  advisory ${ADVISORY_MS} ms: ${advisoryPass ? "PASS" : "FAIL"}`);
    console.log(`  node: ${process.version}`);
    console.log(`  v8: ${process.versions.v8}`);
    console.log(`  os: ${os.type()} ${os.release()} (${os.arch()})`);
    console.log(`  cpu: ${os.cpus()[0].model}`);
    console.log(`  memory: ${Math.round(os.totalmem() / 1024 / 1024)} MB total`);

    assert.ok(
      med < CEILING_MS,
      `median ${med.toFixed(2)} ms exceeds ceiling ${CEILING_MS} ms — possible quadratic regression`,
    );
  });
});
