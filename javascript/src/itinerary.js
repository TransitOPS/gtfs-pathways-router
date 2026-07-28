// @ts-check

import { deepCopyAndFreeze } from "./immutable.js";
import { generalizedCost, durationFromElapsedMs, safeToNumber } from "./java-numbers.js";
import { buildSteps } from "./steps.js";

/**
 * @param {Array<{vertex: object, edge: object | null, weight: number, elapsedMs: bigint}>} states
 * @param {readonly object[]} diagnostics
 * @returns {Readonly<{duration: number, distance: number, generalizedCost: number, steps: ReadonlyArray<object>, diagnostics: readonly object[]}>}
 */
export function buildItinerary(states, diagnostics) {
  const lastState = states[states.length - 1];
  const elapsedMs = /** @type {bigint} */ (lastState.elapsedMs);
  const lastWeight = /** @type {number} */ (lastState.weight);

  const durationBig = durationFromElapsedMs(elapsedMs);
  const duration = safeToNumber("duration", durationBig);

  let totalDistance = 0;
  for (let i = 0; i < states.length; i++) {
    const edge = states[i].edge;
    if (edge === null) continue;
    if (/** @type {string} */ (edge.kind) === "pathway") {
      totalDistance += /** @type {number} */ (edge.distance);
    }
  }

  const costBig = generalizedCost(lastWeight);
  const cost = safeToNumber("generalizedCost", costBig);

  const steps = buildSteps(states);

  const frozenDiagnostics = /** @type {readonly object[]} */ (deepCopyAndFreeze([...diagnostics]));

  return /** @type {any} */ (Object.freeze({
    duration,
    distance: totalDistance,
    generalizedCost: cost,
    steps,
    diagnostics: frozenDiagnostics,
  }));
}
