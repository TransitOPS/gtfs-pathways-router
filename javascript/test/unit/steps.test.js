import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { buildSteps } from "../../src/steps.js";
import { contract } from "../helpers/contract.js";

contract(["C136", "C137", "C138", "C139", "C140", "C143", "C144"], "steps.test.js");

function makeEdge(kind, overrides = {}) {
  return {
    kind,
    angle: Math.PI,
    distance: 10,
    signpostedAs: null,
    ...overrides,
  };
}

function makeState(edge) {
  return { vertex: {}, edge, weight: 0, elapsedMs: 0n };
}

function originState() {
  return { vertex: {}, edge: null, weight: 0, elapsedMs: 0n };
}

describe("C140 step dispatch", () => {
  it("elevator hop produces no step (null geometry C84)", () => {
    const states = [originState(), makeState(makeEdge("elevator_hop"))];
    const steps = buildSteps(states);
    assert.equal(steps.length, 0);
  });

  it("elevator alight produces elevator/elevator step with distance 0, nameDerived false", () => {
    const states = [originState(), makeState(makeEdge("elevator_alight"))];
    const steps = buildSteps(states);
    assert.equal(steps.length, 1);
    assert.equal(steps[0].type, "elevator");
    assert.equal(steps[0].name, "elevator");
    assert.equal(steps[0].distance, 0);
    assert.equal(steps[0].nameDerived, false);
  });

  it("elevator board produces derived generic step named ElevatorBoardEdge, distance 0, nameDerived true", () => {
    const states = [originState(), makeState(makeEdge("elevator_board"))];
    const steps = buildSteps(states);
    assert.equal(steps.length, 1);
    assert.equal(steps[0].type, "ElevatorBoardEdge");
    assert.equal(steps[0].name, "ElevatorBoardEdge");
    assert.equal(steps[0].distance, 0);
    assert.equal(steps[0].nameDerived, true);
  });

  it("signposted pathway produces follow_signs with signpost name, nameDerived false", () => {
    const states = [originState(), makeState(makeEdge("pathway", { signpostedAs: "Exit A", distance: 25 }))];
    const steps = buildSteps(states);
    assert.equal(steps.length, 1);
    assert.equal(steps[0].type, "follow_signs");
    assert.equal(steps[0].name, "Exit A");
    assert.equal(steps[0].distance, 25);
    assert.equal(steps[0].nameDerived, false);
  });

  it("unsignposted pathway produces derived generic step named pathway, nameDerived true", () => {
    const states = [originState(), makeState(makeEdge("pathway", { distance: 15 }))];
    const steps = buildSteps(states);
    assert.equal(steps.length, 1);
    assert.equal(steps[0].type, "pathway");
    assert.equal(steps[0].name, "pathway");
    assert.equal(steps[0].distance, 15);
    assert.equal(steps[0].nameDerived, true);
  });
});

describe("relative-turn cascade", () => {
  function signpostedThenGeneric(signpostedAngle, genericAngle) {
    return [
      originState(),
      makeState(makeEdge("pathway", { signpostedAs: "Exit", angle: signpostedAngle, distance: 10 })),
      makeState(makeEdge("pathway", { angle: genericAngle, distance: 10 })),
    ];
  }

  it("first generic step direction is depart", () => {
    const steps = buildSteps([
      originState(),
      makeState(makeEdge("pathway", { angle: 0, distance: 10 })),
    ]);
    assert.equal(steps[0].direction, "depart");
  });

  it("continue when clockwise < 0.3", () => {
    const steps = buildSteps(signpostedThenGeneric(0, 0.2));
    assert.equal(steps.length, 2);
    assert.equal(steps[1].direction, "continue");
  });

  it("continue when counterclockwise < 0.3", () => {
    const steps = buildSteps(signpostedThenGeneric(0, -0.2 + 2 * Math.PI));
    assert.equal(steps.length, 2);
    assert.equal(steps[1].direction, "continue");
  });

  it("slightly_right at threshold 0.3", () => {
    const steps = buildSteps(signpostedThenGeneric(0, 0.3));
    assert.equal(steps.length, 2);
    assert.equal(steps[1].direction, "slightly_right");
  });

  it("slightly_right below 0.7", () => {
    const steps = buildSteps(signpostedThenGeneric(0, 0.5));
    assert.equal(steps.length, 2);
    assert.equal(steps[1].direction, "slightly_right");
  });

  it("slightly_left just above threshold 0.3", () => {
    const steps = buildSteps(signpostedThenGeneric(0, 2 * Math.PI - 0.31));
    assert.equal(steps.length, 2);
    assert.equal(steps[1].direction, "slightly_left");
  });

  it("slightly_left below 0.7", () => {
    const steps = buildSteps(signpostedThenGeneric(0, 2 * Math.PI - 0.5));
    assert.equal(steps.length, 2);
    assert.equal(steps[1].direction, "slightly_left");
  });

  it("right at threshold 0.7", () => {
    const steps = buildSteps(signpostedThenGeneric(0, 0.7));
    assert.equal(steps.length, 2);
    assert.equal(steps[1].direction, "right");
  });

  it("right below 2.0", () => {
    const steps = buildSteps(signpostedThenGeneric(0, 1.5));
    assert.equal(steps.length, 2);
    assert.equal(steps[1].direction, "right");
  });

  it("left at threshold 0.7", () => {
    const steps = buildSteps(signpostedThenGeneric(0, 2 * Math.PI - 0.7));
    assert.equal(steps.length, 2);
    assert.equal(steps[1].direction, "left");
  });

  it("left below 2.0", () => {
    const steps = buildSteps(signpostedThenGeneric(0, 2 * Math.PI - 1.5));
    assert.equal(steps.length, 2);
    assert.equal(steps[1].direction, "left");
  });

  it("hard_right at threshold 2.0", () => {
    const steps = buildSteps(signpostedThenGeneric(0, 2.0));
    assert.equal(steps.length, 2);
    assert.equal(steps[1].direction, "hard_right");
  });

  it("hard_right below PI", () => {
    const steps = buildSteps(signpostedThenGeneric(0, 3.0));
    assert.equal(steps.length, 2);
    assert.equal(steps[1].direction, "hard_right");
  });

  it("hard_left at threshold PI", () => {
    const steps = buildSteps(signpostedThenGeneric(0, Math.PI));
    assert.equal(steps.length, 2);
    assert.equal(steps[1].direction, "hard_left");
  });

  it("hard_left above PI", () => {
    const steps = buildSteps(signpostedThenGeneric(0, 4.0));
    assert.equal(steps.length, 2);
    assert.equal(steps[1].direction, "hard_left");
  });
});

describe("merging", () => {
  it("merges consecutive generic steps with same derived name", () => {
    const states = [
      originState(),
      makeState(makeEdge("pathway", { angle: 0, distance: 10 })),
      makeState(makeEdge("pathway", { angle: 0.1, distance: 5 })),
    ];
    const steps = buildSteps(states);
    assert.equal(steps.length, 1);
    assert.equal(steps[0].distance, 15);
  });

  it("does not merge steps with different derived names", () => {
    const states = [
      originState(),
      makeState(makeEdge("elevator_board", { angle: 0, distance: 0 })),
      makeState(makeEdge("pathway", { angle: 0.1, distance: 5 })),
    ];
    const steps = buildSteps(states);
    assert.equal(steps.length, 2);
    assert.equal(steps[0].name, "ElevatorBoardEdge");
    assert.equal(steps[1].name, "pathway");
  });

  it("does not merge generic into signposted", () => {
    const states = [
      originState(),
      makeState(makeEdge("pathway", { signpostedAs: "Exit", angle: 0, distance: 10 })),
      makeState(makeEdge("pathway", { angle: 0.1, distance: 5 })),
    ];
    const steps = buildSteps(states);
    assert.equal(steps.length, 2);
  });
});

describe("previous-angle advancement", () => {
  it("advances on signposted pathway", () => {
    const states = [
      originState(),
      makeState(makeEdge("pathway", { signpostedAs: "A", angle: 1.0, distance: 10 })),
      makeState(makeEdge("pathway", { angle: 1.2, distance: 10 })),
    ];
    const steps = buildSteps(states);
    assert.equal(steps.length, 2);
    assert.equal(steps[1].direction, "continue");
  });

  it("advances on generic step", () => {
    const states = [
      originState(),
      makeState(makeEdge("pathway", { angle: 1.0, distance: 10 })),
      makeState(makeEdge("pathway", { signpostedAs: "B", angle: 1.2, distance: 10 })),
      makeState(makeEdge("pathway", { angle: 1.4, distance: 10 })),
    ];
    const steps = buildSteps(states);
    assert.equal(steps[2].direction, "continue");
  });

  it("does not advance on elevator alight", () => {
    const states = [
      originState(),
      makeState(makeEdge("pathway", { angle: 1.0, distance: 10 })),
      makeState(makeEdge("elevator_alight", { angle: 5.0 })),
      makeState(makeEdge("pathway", { angle: 1.2, distance: 10 })),
    ];
    const steps = buildSteps(states);
    const lastStep = steps[steps.length - 1];
    assert.equal(lastStep.direction, "continue");
  });

  it("does not advance on elevator hop", () => {
    const states = [
      originState(),
      makeState(makeEdge("pathway", { signpostedAs: "A", angle: 1.0, distance: 10 })),
      makeState(makeEdge("elevator_hop", { angle: 5.0 })),
      makeState(makeEdge("pathway", { angle: 1.2, distance: 10 })),
    ];
    const steps = buildSteps(states);
    const lastStep = steps[steps.length - 1];
    assert.equal(lastStep.direction, "continue");
  });
});

describe("immutability", () => {
  it("returns frozen steps", () => {
    const states = [originState(), makeState(makeEdge("pathway", { distance: 10 }))];
    const steps = buildSteps(states);
    assert.ok(Object.isFrozen(steps));
    assert.ok(Object.isFrozen(steps[0]));
  });
});
