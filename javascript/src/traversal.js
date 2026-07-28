// @ts-check

import { NumericOverflowError } from "./errors.js";
import { javaDoubleToLong, javaDoubleToInt, checkedElapsedAdd } from "./java-numbers.js";

const INT64_MAX = 9223372036854775807n;

/**
 * @param {object} edge
 * @param {{ weight: number, elapsedMs: bigint }} state
 * @param {object} preferences
 * @param {{ wheelchair: boolean, inaccessible: boolean }} options
 * @returns {{ weight: number, elapsedMs: bigint } | null}
 */
export function traverseEdge(edge, state, preferences, options) {
  const kind = /** @type {string} */ (edge.kind);

  if (kind === "pathway") {
    return traversePathway(edge, state, preferences, options);
  }
  if (kind === "elevator_board") {
    return traverseElevatorBoard(edge, state, preferences);
  }
  if (kind === "elevator_hop") {
    return traverseElevatorHop(edge, state, preferences, options);
  }
  if (kind === "elevator_alight") {
    return traverseElevatorAlight(state);
  }
  return null;
}

/**
 * @param {object} edge
 * @param {{ weight: number, elapsedMs: bigint }} state
 * @param {object} preferences
 * @param {{ wheelchair: boolean, inaccessible: boolean }} options
 * @returns {{ weight: number, elapsedMs: bigint } | null}
 */
function traversePathway(edge, state, preferences, options) {
  const prefs = /** @type {Record<string, any>} */ (preferences);
  const e = /** @type {Record<string, any>} */ (edge);

  const timeMs = pathwayTimeMs(e, prefs);

  if (timeMs > 0n) {
    const reluctance = pathwayReluctance(e, prefs, options);
    const weightDelta = Number(timeMs) / 1000.0 * reluctance;

    if (!Number.isFinite(weightDelta) || weightDelta < 0) {
      return null;
    }

    const newElapsed = checkedElapsedAdd(state.elapsedMs, timeMs);
    return { weight: state.weight + weightDelta, elapsedMs: newElapsed };
  }

  return { weight: state.weight + 1.0, elapsedMs: state.elapsedMs };
}

/**
 * @param {Record<string, any>} edge
 * @param {Record<string, any>} prefs
 * @returns {bigint}
 */
function pathwayTimeMs(edge, prefs) {
  const traversalTime = edge.traversalTime;
  if (traversalTime !== null && traversalTime !== 0) {
    return 1000n * BigInt(traversalTime);
  }

  const dist = /** @type {number} */ (edge.distance);
  if (dist > 0) {
    const speed = /** @type {number} */ (prefs.walk.speed);
    return javaDoubleToLong((1000.0 * dist) / speed);
  }

  const steps = edge.stairCount;
  if (steps !== null && steps > 0) {
    const speed = /** @type {number} */ (prefs.walk.speed);
    return javaDoubleToLong((1000.0 * 0.4 * Math.abs(steps)) / speed);
  }

  return 0n;
}

/**
 * @param {Record<string, any>} edge
 * @param {Record<string, any>} prefs
 * @param {{ wheelchair: boolean, inaccessible: boolean }} options
 * @returns {number}
 */
function pathwayReluctance(edge, prefs, options) {
  const steps = edge.stairCount;
  const hasStairs = steps !== null && steps > 0;

  if (!options.wheelchair) {
    let reluctance = /** @type {number} */ (prefs.walk.reluctance);
    if (hasStairs) {
      reluctance = reluctance * /** @type {number} */ (prefs.walk.stairsReluctance);
    }
    return reluctance;
  }

  let reluctance = options.inaccessible
    ? /** @type {number} */ (prefs.wheelchair.inaccessibleStreetReluctance)
    : 1.0;

  reluctance = reluctance * /** @type {number} */ (prefs.walk.reluctance);

  if (hasStairs) {
    reluctance = reluctance * /** @type {number} */ (prefs.wheelchair.stairsReluctance);
  }

  const slope = edge.maxSlope;
  if (slope !== null) {
    const slopeExceededBy = Math.abs(/** @type {number} */ (slope)) - /** @type {number} */ (prefs.wheelchair.maxSlope);
    const slopeReluctance = /** @type {number} */ (prefs.wheelchair.slopeExceededReluctance);
    if (slopeExceededBy > 0.0 && slopeReluctance > 0.0) {
      reluctance = reluctance * (1.0 + 100.0 * slopeExceededBy * slopeReluctance);
    }
  }

  return reluctance;
}

/**
 * @param {object} edge
 * @param {{ weight: number, elapsedMs: bigint }} state
 * @param {object} preferences
 * @returns {{ weight: number, elapsedMs: bigint } | null}
 */
function traverseElevatorBoard(edge, state, preferences) {
  const prefs = /** @type {Record<string, any>} */ (preferences);
  const time = /** @type {number} */ (prefs.elevator.boardSlackSeconds);
  const weightDelta =
    /** @type {number} */ (prefs.elevator.boardCostSeconds) +
    /** @type {number} */ (prefs.elevator.reluctance) * time;

  if (!Number.isFinite(weightDelta) || weightDelta < 0) {
    return null;
  }

  const timeMs = BigInt(time) * 1000n;
  const newElapsed = checkedElapsedAdd(state.elapsedMs, timeMs);
  return { weight: state.weight + weightDelta, elapsedMs: newElapsed };
}

/**
 * @param {object} edge
 * @param {{ weight: number, elapsedMs: bigint }} state
 * @param {object} preferences
 * @param {{ wheelchair: boolean, inaccessible: boolean }} options
 * @returns {{ weight: number, elapsedMs: bigint } | null}
 */
function traverseElevatorHop(edge, state, preferences, options) {
  const prefs = /** @type {Record<string, any>} */ (preferences);
  const e = /** @type {Record<string, any>} */ (edge);

  const accessibilityCost = elevatorAccessibilityCost(e, prefs, options.wheelchair);
  if (accessibilityCost === null) {
    return null;
  }

  const travelTime = e.traversalTime;
  let time;
  if (travelTime !== null && travelTime > 0) {
    time = travelTime;
  } else {
    const hopTime = /** @type {number} */ (prefs.elevator.hopTimeSeconds);
    const levels = Math.max(1, Math.abs(/** @type {number} */ (e.levelDelta)));
    time = javaDoubleToInt(hopTime * levels);
  }

  const reluctance = /** @type {number} */ (prefs.elevator.reluctance);
  const weightDelta = reluctance * time + accessibilityCost;

  if (!Number.isFinite(weightDelta) || weightDelta < 0) {
    return null;
  }

  const timeMs = BigInt(time) * 1000n;
  const newElapsed = checkedElapsedAdd(state.elapsedMs, timeMs);
  return { weight: state.weight + weightDelta, elapsedMs: newElapsed };
}

/**
 * @param {Record<string, any>} edge
 * @param {Record<string, any>} prefs
 * @param {boolean} wheelchair
 * @returns {number | null}
 */
function elevatorAccessibilityCost(edge, prefs, wheelchair) {
  if (!wheelchair) return 0;

  const accessibility = /** @type {string} */ (edge.accessibility);
  if (accessibility === "possible") return 0;

  const policy = prefs.wheelchair.elevator;
  if (/** @type {boolean} */ (policy.onlyConsiderAccessible)) {
    return null;
  }

  if (accessibility === "no_information") {
    return /** @type {number} */ (policy.unknownCost);
  }
  return /** @type {number} */ (policy.inaccessibleCost);
}

/**
 * @param {{ weight: number, elapsedMs: bigint }} state
 * @returns {{ weight: number, elapsedMs: bigint }}
 */
function traverseElevatorAlight(state) {
  return { weight: state.weight + 1.0, elapsedMs: state.elapsedMs };
}
