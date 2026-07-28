// @ts-check

import { generalizedCost, durationFromElapsedMs, safeToNumber } from "./java-numbers.js";
import { buildSteps } from "./steps.js";

/**
 * @typedef {Readonly<{
 *   durationSeconds: number;
 *   distanceMeters: number;
 *   generalizedCost: number;
 *   steps: ReadonlyArray<import("./steps.js").Step>;
 * }>} Itinerary
 */

/**
 * @param {Array<{vertex: object, edge: Record<string, any> | null, weight: number, elapsedMs: bigint}>} states
 * @returns {Itinerary}
 */
export function buildItinerary(states) {
  const lastState = states[states.length - 1];
  const elapsedMs = /** @type {bigint} */ (lastState.elapsedMs);
  const lastWeight = /** @type {number} */ (lastState.weight);

  const durationBig = durationFromElapsedMs(elapsedMs);
  const durationSeconds = safeToNumber("durationSeconds", durationBig);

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

  return /** @type {any} */ (Object.freeze({
    durationSeconds,
    distanceMeters: totalDistance,
    generalizedCost: cost,
    steps,
  }));
}
