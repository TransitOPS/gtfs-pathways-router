// @ts-check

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
 * @returns {{ relativeDirection: string, streetName: string, distanceMeters: number, nameDerived: boolean } | null}
 */
function dispatchEdge(edge) {
  const kind = /** @type {string} */ (edge.kind);

  if (kind === "elevator_hop") {
    return null;
  }

  if (kind === "elevator_alight") {
    return { relativeDirection: "elevator", streetName: "elevator", distanceMeters: 0, nameDerived: false };
  }

  if (kind === "elevator_board") {
    return { relativeDirection: "ElevatorBoardEdge", streetName: "ElevatorBoardEdge", distanceMeters: 0, nameDerived: true };
  }

  const signpostedAs = /** @type {string | null} */ (edge.signpostedAs);
  if (signpostedAs !== null && signpostedAs !== "") {
    return { relativeDirection: "follow_signs", streetName: signpostedAs, distanceMeters: /** @type {number} */ (edge.distance), nameDerived: false };
  }

  return { relativeDirection: "pathway", streetName: "pathway", distanceMeters: /** @type {number} */ (edge.distance), nameDerived: true };
}

/**
 * @param {Array<{vertex: object, edge: object | null, weight: number, elapsedMs: bigint}>} states
 * @returns {ReadonlyArray<Readonly<{relativeDirection: string, streetName: string, distanceMeters: number, nameDerived: boolean}>>}
 */
export function buildSteps(states) {
  /** @type {Array<{relativeDirection: string, streetName: string, distanceMeters: number, nameDerived: boolean}>} */
  const steps = [];
  let lastAngle = null;

  for (let i = 0; i < states.length; i++) {
    const edge = states[i].edge;
    if (edge === null) continue;

    const dispatched = dispatchEdge(edge);
    if (dispatched === null) continue;

    let direction;
    if (!dispatched.nameDerived) {
      direction = dispatched.relativeDirection;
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
      if (prev.nameDerived && prev.streetName === dispatched.streetName) {
        prev.distanceMeters += dispatched.distanceMeters;
        if (kind === "pathway" || (kind !== "elevator_alight" && kind !== "elevator_hop")) {
          lastAngle = /** @type {number} */ (edge.angle);
        }
        continue;
      }
    }

    steps.push({
      relativeDirection: direction,
      streetName: dispatched.streetName,
      distanceMeters: dispatched.distanceMeters,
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
