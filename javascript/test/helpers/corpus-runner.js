import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "csv-parse/sync";

import { load, build, plan } from "../../src/api.js";
import { createPreferences } from "../../src/preferences.js";
import {
  NoPathError,
  SameOriginAndDestinationError,
  UnknownElementError,
} from "../../src/errors.js";
import { mapPreferences } from "./shared-inputs.js";

/**
 * @param {string} filePath
 * @returns {Record<string, any>[]}
 */
function parseCsvFile(filePath) {
  const text = readFileSync(filePath, "utf8");
  return /** @type {Record<string, any>[]} */ (
    parse(text, { columns: true, skip_empty_lines: true, trim: false })
  );
}

/**
 * @param {string} feedDir
 * @returns {{
 *   stops: Record<string, any>[],
 *   pathways: Record<string, any>[],
 *   levels: Record<string, any>[],
 * }}
 */
function loadFeedFromDir(feedDir) {
  const stops = parseCsvFile(join(feedDir, "stops.txt"));
  const pathways = parseCsvFile(join(feedDir, "pathways.txt"));
  /** @type {Record<string, any>[]} */
  let levels = [];
  try {
    levels = parseCsvFile(join(feedDir, "levels.txt"));
  } catch (error) {
    if (
      error === null ||
      typeof error !== "object" ||
      /** @type {{code?: string}} */ (error).code !== "ENOENT"
    ) {
      throw error;
    }
  }
  return { stops, pathways, levels };
}

/**
 * @param {string} feedDir
 * @param {any} query
 * @returns {{itinerary: any | null, error: string | undefined | null}}
 */
export function executeCorpusQuery(feedDir, query) {
  const { feed } = load(loadFeedFromDir(feedDir));
  const { graph } = build(feed);

  const preferences = mapPreferences(query.request.preferences);
  const request = {
    from: query.request.from,
    to: query.request.to,
    wheelchair: query.request.wheelchair === true,
    preferences:
      preferences !== undefined ? createPreferences(preferences) : undefined,
  };

  try {
    return { itinerary: plan(graph, request), error: null };
  } catch (error) {
    if (
      error instanceof NoPathError ||
      error instanceof SameOriginAndDestinationError ||
      error instanceof UnknownElementError
    ) {
      return { itinerary: null, error: error.code };
    }
    throw error;
  }
}

/**
 * @param {any} actual
 * @param {any} expected
 * @param {number} tolerance
 */
export function assertCorpusItinerary(actual, expected, tolerance) {
  assert.ok(actual, "expected an itinerary");
  assert.equal(
    actual.durationSeconds,
    expected.duration_seconds,
    `duration: expected ${expected.duration_seconds}, got ${actual.durationSeconds}`,
  );
  assert.ok(
    Math.abs(actual.distanceMeters - expected.distance_meters) <= tolerance,
    `distance: expected ${expected.distance_meters} (±${tolerance}), got ${actual.distanceMeters}`,
  );
  assert.equal(
    actual.generalizedCost,
    expected.generalized_cost,
    `generalized_cost: expected ${expected.generalized_cost}, got ${actual.generalizedCost}`,
  );

  if (expected.steps) {
    assert.equal(
      actual.steps.length,
      expected.steps.length,
      `step count: expected ${expected.steps.length}, got ${actual.steps.length}`,
    );
    for (let index = 0; index < expected.steps.length; index++) {
      const expectedStep = expected.steps[index];
      const actualStep = actual.steps[index];
      assert.equal(
        actualStep.relativeDirection,
        expectedStep.relative_direction,
        `step[${index}].relative_direction: expected ${expectedStep.relative_direction}, got ${actualStep.relativeDirection}`,
      );
      assert.equal(
        actualStep.streetName,
        expectedStep.street_name,
        `step[${index}].street_name: expected ${expectedStep.street_name}, got ${actualStep.streetName}`,
      );
      assert.ok(
        Math.abs(actualStep.distanceMeters - expectedStep.distance_meters) <=
          tolerance,
        `step[${index}].distance_meters: expected ${expectedStep.distance_meters} (±${tolerance}), got ${actualStep.distanceMeters}`,
      );
    }
  }
}

/**
 * @param {string} feedDir
 * @param {any} query
 */
export function assertCorpusQuery(feedDir, query) {
  const { itinerary, error } = executeCorpusQuery(feedDir, query);

  if (query.expected.error !== null && query.expected.error !== undefined) {
    assert.equal(
      error,
      query.expected.error,
      `expected error code ${query.expected.error}, got ${error}`,
    );
    return;
  }

  assert.equal(error, null, `unexpected error: ${error}`);
  assertCorpusItinerary(
    itinerary,
    query.expected.itinerary,
    query.expected.distance_tolerance_meters,
  );
}
