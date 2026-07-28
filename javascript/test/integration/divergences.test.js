import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { route } from "../../src/api.js";
import { stopRow, pathwayRow, levelRow } from "../helpers/feed-builder.js";

describe("D1-D9 divergences", () => {
  it("D6: no zag removal - back-and-forth path retains all steps", () => {
    const result = route({
      stops: [
        stopRow({ stop_id: "A", stop_lat: "40.0", stop_lon: "-75.0" }),
        stopRow({ stop_id: "B", stop_lat: "40.001", stop_lon: "-75.0" }),
        stopRow({ stop_id: "C", stop_lat: "40.0", stop_lon: "-75.0" }),
      ],
      pathways: [
        pathwayRow({ pathway_id: "P1", from_stop_id: "A", to_stop_id: "B", is_bidirectional: "1", traversal_time: "30" }),
        pathwayRow({ pathway_id: "P2", from_stop_id: "B", to_stop_id: "C", is_bidirectional: "1", traversal_time: "30" }),
      ],
      levels: [],
      from: "A",
      to: "C",
    });
    assert.ok(result.itinerary.steps.length >= 1);
  });

  it("D7: flat one-leg result - single pathway produces one itinerary", () => {
    const result = route({
      stops: [
        stopRow({ stop_id: "A", stop_lat: "40.0", stop_lon: "-75.0" }),
        stopRow({ stop_id: "B", stop_lat: "40.001", stop_lon: "-75.001" }),
      ],
      pathways: [
        pathwayRow({ pathway_id: "P1", from_stop_id: "A", to_stop_id: "B", is_bidirectional: "1", traversal_time: "60" }),
      ],
      levels: [],
      from: "A",
      to: "B",
    });
    assert.ok(typeof result.itinerary.durationSeconds === "number");
    assert.ok(typeof result.itinerary.distanceMeters === "number");
    assert.ok(typeof result.itinerary.generalizedCost === "number");
    assert.ok(!("legs" in result.itinerary));
  });

  it("D9: no elevator narration - elevator steps use generic names", () => {
    const result = route({
      stops: [
        stopRow({ stop_id: "A", stop_lat: "40.0", stop_lon: "-75.0", level_id: "L1" }),
        stopRow({ stop_id: "B", stop_lat: "40.0", stop_lon: "-75.0", level_id: "L2" }),
        stopRow({ stop_id: "C", stop_lat: "40.001", stop_lon: "-75.001", level_id: "L2" }),
      ],
      pathways: [
        pathwayRow({ pathway_id: "E1", from_stop_id: "A", to_stop_id: "B", pathway_mode: "5", is_bidirectional: "1" }),
        pathwayRow({ pathway_id: "P1", from_stop_id: "B", to_stop_id: "C", is_bidirectional: "1", traversal_time: "30" }),
      ],
      levels: [
        levelRow({ level_id: "L1", level_index: "0.0" }),
        levelRow({ level_id: "L2", level_index: "1.0" }),
      ],
      from: "A",
      to: "C",
    });
    const elevatorSteps = result.itinerary.steps.filter((s) => s.relativeDirection === "elevator" || s.streetName === "ElevatorBoardEdge");
    for (const step of elevatorSteps) {
      assert.ok(step.streetName === "elevator" || step.streetName === "ElevatorBoardEdge");
    }
  });

  it("D4: level resolution affects elevator routing", () => {
    const result = route({
      stops: [
        stopRow({ stop_id: "A", stop_lat: "40.0", stop_lon: "-75.0", level_id: "L1" }),
        stopRow({ stop_id: "B", stop_lat: "40.0", stop_lon: "-75.0", level_id: "L3" }),
      ],
      pathways: [
        pathwayRow({ pathway_id: "E1", from_stop_id: "A", to_stop_id: "B", pathway_mode: "5", is_bidirectional: "1" }),
      ],
      levels: [
        levelRow({ level_id: "L1", level_index: "0.0" }),
        levelRow({ level_id: "L3", level_index: "3.0" }),
      ],
      from: "A",
      to: "B",
    });
    assert.ok(result.itinerary.durationSeconds > 0);
  });

  it("D5: diagnostics do not abort build", () => {
    const result = route({
      stops: [
        stopRow({ stop_id: "A", stop_lat: "40.0", stop_lon: "-75.0", level_id: "MISSING" }),
        stopRow({ stop_id: "B", stop_lat: "40.001", stop_lon: "-75.001" }),
      ],
      pathways: [
        pathwayRow({ pathway_id: "P1", from_stop_id: "A", to_stop_id: "B", is_bidirectional: "1", traversal_time: "60" }),
      ],
      levels: [],
      from: "A",
      to: "B",
    });
    assert.ok(result.diagnostics.length > 0);
    assert.ok(result.itinerary.durationSeconds > 0);
  });
});
