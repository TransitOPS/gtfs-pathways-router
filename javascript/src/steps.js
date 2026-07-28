// @ts-check

import { unwrapGraph } from "./graph.js";

const TWO_PI = 2 * Math.PI;

/**
 * @param {number} angle
 * @returns {number}
 */
function normalize(angle) {
  return angle < 0 ? angle + TWO_PI : angle;
}

/**
 * @param {number} clockwise
 * @param {number} counterclockwise
 * @returns {string}
 */
function relativeTurn(clockwise, counterclockwise) {
  if (clockwise < 0.3 || counterclockwise < 0.3) return "continue";
  if (clockwise < 0.7) return "slightly_right";
  if (counterclockwise < 0.7) return "slightly_left";
  if (clockwise < 2.0) return "right";
  if (counterclockwise < 2.0) return "left";
  if (clockwise < Math.PI) return "hard_right";
  return "hard_left";
}

/**
 * @param {object} edge
 * @returns {{ type: string, name: string, distance: number, nameDerived: boolean } | null}
 */
function dispatchEdge(edge) {
  const kind = /** @type {string} */ (edge.kind);

  if (kind === "elevator_hop") {
    return null;
  }

  if (kind === "elevator_alight") {
    return { type: "elevator", name: "elevator", distance: 0, nameDerived: false };
  }

  if (kind === "elevator_board") {
    return { type: "ElevatorBoardEdge", name: "ElevatorBoardEdge", distance: 0, nameDerived: true };
  }

  const signpostedAs = /** @type {string | null} */ (edge.signpostedAs);
  if (signpostedAs !== null && signpostedAs !== "") {
    return { type: "follow_signs", name: signpostedAs, distance: /** @type {number} */ (edge.distance), nameDerived: false };
  }

  return { type: "pathway", name: "pathway", distance: /** @type {number} */ (edge.distance), nameDerived: true };
}

/**
 * @param {boolean} nameDerived
 * @returns {boolean}
 */
function advancesAngle(nameDerived) {
  return nameDerived;
}

/**
 * @param {Array<{vertex: object, edge: object | null, weight: number, elapsedMs: bigint}>} states
 * @returns {ReadonlyArray<Readonly<{type: string, name: string, distance: number, direction: string, nameDerived: boolean}>>}
 */
export function buildSteps(states) {
  /** @type {Array<{type: string, name: string, distance: number, direction: string, nameDerived: boolean}>} */
  const steps = [];
  let lastAngle = null;

  for (let i = 0; i < states.length; i++) {
    const edge = states[i].edge;
    if (edge === null) continue;

    const dispatched = dispatchEdge(edge);
    if (dispatched === null) continue;

    let direction;
    if (!dispatched.nameDerived) {
      direction = dispatched.type;
    } else if (lastAngle !== null) {
      const thisAngle = /** @type {number} */ (edge.angle);
      const clockwise = normalize(thisAngle - lastAngle);
      const counterclockwise = TWO_PI - clockwise;
      direction = relativeTurn(clockwise, counterclockwise);
    } else {
      direction = "depart";
    }

    const kind = /** @type {string} */ (edge.kind);

    if (dispatched.nameDerived && steps.length > 0) {
      const prev = steps[steps.length - 1];
      if (prev.nameDerived && prev.name === dispatched.name) {
        prev.distance += dispatched.distance;
        if (kind === "pathway" || (kind !== "elevator_alight" && kind !== "elevator_hop")) {
          lastAngle = /** @type {number} */ (edge.angle);
        }
        continue;
      }
    }

    steps.push({
      type: dispatched.type,
      name: dispatched.name,
      distance: dispatched.distance,
      direction,
      nameDerived: dispatched.nameDerived,
    });

    if (kind === "elevator_alight" || kind === "elevator_hop") {
      // do not advance angle
    } else {
      lastAngle = /** @type {number} */ (edge.angle);
    }
  }

  return Object.freeze(steps.map((s) => Object.freeze(s)));
}
