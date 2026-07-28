import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "csv-parse/sync";

import { load, build, plan } from "../../src/api.js";
import { createPreferences } from "../../src/preferences.js";
import { NoPathError, SameOriginAndDestinationError, UnknownElementError } from "../../src/errors.js";
import {
  SHARED_MODE,
  assertCanonicalPathsExist,
  loadOtpPin,
  loadCorpusCases,
  mapPreferences,
} from "../helpers/shared-inputs.js";

function parseCsvFile(filePath) {
  const text = readFileSync(filePath, "utf8");
  const records = parse(text, { columns: true, skip_empty_lines: true, trim: false });
  return records;
}

function loadFeedFromDir(feedDir) {
  const stops = parseCsvFile(join(feedDir, "stops.txt"));
  const pathways = parseCsvFile(join(feedDir, "pathways.txt"));
  let levels = [];
  try {
    levels = parseCsvFile(join(feedDir, "levels.txt"));
  } catch (err) {
    if (err === null || typeof err !== "object" || err.code !== "ENOENT") {
      throw err;
    }
  }
  return { stops, pathways, levels };
}

function executeQuery(feedDir, query) {
  const feedInput = loadFeedFromDir(feedDir);
  const { feed } = load(feedInput);
  const { graph } = build(feed);

  const prefs = mapPreferences(query.request.preferences);
  const request = {
    from: query.request.from,
    to: query.request.to,
    wheelchair: query.request.wheelchair === true,
    preferences: prefs !== undefined ? createPreferences(prefs) : undefined,
  };

  try {
    const result = plan(graph, request);
    return { itinerary: result, error: null };
  } catch (err) {
    if (err instanceof NoPathError || err instanceof SameOriginAndDestinationError || err instanceof UnknownElementError) {
      return { itinerary: null, error: err.code };
    }
    throw err;
  }
}

function assertItinerary(actual, expected, tolerance) {
  assert.equal(actual.durationSeconds, expected.duration_seconds,
    `duration: expected ${expected.duration_seconds}, got ${actual.durationSeconds}`);
  assert.ok(
    Math.abs(actual.distanceMeters - expected.distance_meters) <= tolerance,
    `distance: expected ${expected.distance_meters} (±${tolerance}), got ${actual.distanceMeters}`,
  );
  assert.equal(actual.generalizedCost, expected.generalized_cost,
    `generalized_cost: expected ${expected.generalized_cost}, got ${actual.generalizedCost}`);

  if (expected.steps) {
    assert.equal(actual.steps.length, expected.steps.length,
      `step count: expected ${expected.steps.length}, got ${actual.steps.length}`);
    for (let i = 0; i < expected.steps.length; i++) {
      const es = expected.steps[i];
      const as = actual.steps[i];
      assert.equal(as.relativeDirection, es.relative_direction,
        `step[${i}].relative_direction: expected ${es.relative_direction}, got ${as.relativeDirection}`);
      assert.equal(as.streetName, es.street_name,
        `step[${i}].street_name: expected ${es.street_name}, got ${as.streetName}`);
      assert.ok(
        Math.abs(as.distanceMeters - es.distance_meters) <= tolerance,
        `step[${i}].distance_meters: expected ${es.distance_meters} (±${tolerance}), got ${as.distanceMeters}`,
      );
    }
  }
}

if (SHARED_MODE === "repository") {
  assertCanonicalPathsExist();
  loadOtpPin();
  const cases = loadCorpusCases();

  describe("corpus cases (repository)", () => {
    for (const corpusCase of cases) {
      if (corpusCase.tier === "external") continue;

      describe(corpusCase.meta.id, () => {
        for (const query of corpusCase.queries) {
          if (query.execution === "reference-only") {
            it(`${query.id} [reference-only]`, () => {
              assert.equal(query.expected.error, "no_route");
            });
            continue;
          }

          it(query.id, () => {
            const { itinerary, error } = executeQuery(corpusCase.feedDir, query);

            if (query.expected.error !== null && query.expected.error !== undefined) {
              assert.equal(error, query.expected.error,
                `expected error code ${query.expected.error}, got ${error}`);
              return;
            }

            assert.equal(error, null, `unexpected error: ${error}`);
            assertItinerary(itinerary, query.expected.itinerary, query.expected.distance_tolerance_meters);
          });
        }
      });
    }
  });
}
