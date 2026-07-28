import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { load, build, plan, route } from "../../src/api.js";
import { NoPathError, SameOriginAndDestinationError, UnknownElementError } from "../../src/errors.js";
import { DEFAULT_PREFERENCES } from "../../src/preferences.js";
import { stopRow, pathwayRow, levelRow } from "../helpers/feed-builder.js";

function simpleGraph() {
  const { feed } = load({
    stops: [
      stopRow({ stop_id: "A", stop_lat: "40.0", stop_lon: "-75.0" }),
      stopRow({ stop_id: "B", stop_lat: "40.001", stop_lon: "-75.001" }),
    ],
    pathways: [
      pathwayRow({ pathway_id: "P1", from_stop_id: "A", to_stop_id: "B", is_bidirectional: "1", traversal_time: "60" }),
    ],
    levels: [],
  });
  const { graph } = build(feed);
  return graph;
}

describe("plan", () => {
  it("resolves stop IDs and returns itinerary", () => {
    const graph = simpleGraph();
    const result = plan(graph, { from: "A", to: "B" });
    assert.equal(result.durationSeconds, 60);
    assert.equal(result.distanceMeters, 140.07120687832747);
    assert.equal(result.generalizedCost, 120);
    assert.equal(Array.isArray(result.steps), true);
    assert.equal(Object.isFrozen(result.steps), true);
    assert.deepEqual(result.steps, [{
      relativeDirection: "depart",
      streetName: "pathway",
      distanceMeters: 140.07120687832747,
      nameDerived: true,
    }]);
    assert.equal("diagnostics" in result, false);
  });

  it("resolves entrance IDs (location_type 2)", () => {
    const { feed } = load({
      stops: [
        stopRow({ stop_id: "E1", location_type: "2", stop_lat: "40.0", stop_lon: "-75.0" }),
        stopRow({ stop_id: "S1", location_type: "0", stop_lat: "40.001", stop_lon: "-75.001" }),
      ],
      pathways: [
        pathwayRow({ pathway_id: "P1", from_stop_id: "E1", to_stop_id: "S1", is_bidirectional: "1", traversal_time: "30" }),
      ],
      levels: [],
    });
    const { graph } = build(feed);
    const result = plan(graph, { from: "E1", to: "S1" });
    assert.ok(result.durationSeconds >= 0);
  });

  it("resolves pathway_node IDs (location_type 3)", () => {
    const { feed } = load({
      stops: [
        stopRow({ stop_id: "N1", location_type: "3", stop_lat: "40.0", stop_lon: "-75.0" }),
        stopRow({ stop_id: "S1", location_type: "0", stop_lat: "40.001", stop_lon: "-75.001" }),
      ],
      pathways: [
        pathwayRow({ pathway_id: "P1", from_stop_id: "N1", to_stop_id: "S1", is_bidirectional: "1", traversal_time: "30" }),
      ],
      levels: [],
    });
    const { graph } = build(feed);
    const result = plan(graph, { from: "N1", to: "S1" });
    assert.ok(result.durationSeconds >= 0);
  });

  it("resolves boarding_area IDs (location_type 4)", () => {
    const { feed } = load({
      stops: [
        stopRow({ stop_id: "BA1", location_type: "4", stop_lat: "40.0", stop_lon: "-75.0", parent_station: "S1" }),
        stopRow({ stop_id: "S1", location_type: "1", stop_lat: "40.001", stop_lon: "-75.001" }),
      ],
      pathways: [],
      levels: [],
    });
    const { graph } = build(feed);
    const result = plan(graph, { from: "BA1", to: "S1" });
    assert.ok(result.durationSeconds >= 0);
  });

  it("reuses one Graph instance", () => {
    const graph = simpleGraph();
    const r1 = plan(graph, { from: "A", to: "B" });
    const r2 = plan(graph, { from: "B", to: "A" });
    assert.ok(r1.durationSeconds >= 0);
    assert.ok(r2.durationSeconds >= 0);
  });

  it("same origin and destination throws SameOriginAndDestinationError with empty diagnostics", () => {
    const graph = simpleGraph();
    assert.throws(
      () => plan(graph, { from: "A", to: "A" }),
      (err) => {
        assert.ok(err instanceof SameOriginAndDestinationError);
        assert.equal(err.elementId, "A");
        assert.equal(err.diagnostics.length, 0);
        return true;
      },
    );
  });

  it("unknown origin throws UnknownElementError with empty diagnostics", () => {
    const graph = simpleGraph();
    assert.throws(
      () => plan(graph, { from: "NOPE", to: "B" }),
      (err) => {
        assert.ok(err instanceof UnknownElementError);
        assert.equal(err.elementId, "NOPE");
        assert.equal(err.role, "origin");
        assert.equal(err.diagnostics.length, 0);
        return true;
      },
    );
  });

  it("unknown destination throws UnknownElementError with empty diagnostics", () => {
    const graph = simpleGraph();
    assert.throws(
      () => plan(graph, { from: "A", to: "NOPE" }),
      (err) => {
        assert.ok(err instanceof UnknownElementError);
        assert.equal(err.elementId, "NOPE");
        assert.equal(err.role, "destination");
        assert.equal(err.diagnostics.length, 0);
        return true;
      },
    );
  });

  it("no path throws NoPathError with empty diagnostics", () => {
    const { feed } = load({
      stops: [
        stopRow({ stop_id: "A", stop_lat: "40.0", stop_lon: "-75.0" }),
        stopRow({ stop_id: "B", stop_lat: "40.001", stop_lon: "-75.001" }),
      ],
      pathways: [],
      levels: [],
    });
    const { graph } = build(feed);
    assert.throws(
      () => plan(graph, { from: "A", to: "B" }),
      (err) => {
        assert.ok(err instanceof NoPathError);
        assert.equal(err.from, "A");
        assert.equal(err.to, "B");
        assert.equal(err.diagnostics.length, 0);
        return true;
      },
    );
  });
});

describe("route", () => {
  it("composes load-build-plan and returns itinerary with diagnostics", () => {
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
    assert.ok(result.itinerary.durationSeconds >= 0);
    assert.equal("diagnostics" in result.itinerary, false);
    assert.ok(Object.isFrozen(result.diagnostics));
  });

  it("routing errors carry accumulated diagnostics from load and build", () => {
    assert.throws(
      () => route({
        stops: [
          stopRow({ stop_id: "A", stop_lat: "40.0", stop_lon: "-75.0", level_id: "MISSING" }),
          stopRow({ stop_id: "B", stop_lat: "40.001", stop_lon: "-75.001" }),
        ],
        pathways: [],
        levels: [],
        from: "A",
        to: "B",
      }),
      (err) => {
        assert.ok(err instanceof NoPathError);
        assert.ok(err.diagnostics.length > 0);
        return true;
      },
    );
  });

  it("same origin/destination error carries accumulated diagnostics", () => {
    assert.throws(
      () => route({
        stops: [
          stopRow({ stop_id: "A", stop_lat: "40.0", stop_lon: "-75.0", level_id: "MISSING" }),
        ],
        pathways: [],
        levels: [],
        from: "A",
        to: "A",
      }),
      (err) => {
        assert.ok(err instanceof SameOriginAndDestinationError);
        assert.ok(err.diagnostics.length > 0);
        return true;
      },
    );
  });

  it("unknown element error carries accumulated diagnostics", () => {
    assert.throws(
      () => route({
        stops: [
          stopRow({ stop_id: "A", stop_lat: "40.0", stop_lon: "-75.0", level_id: "MISSING" }),
        ],
        pathways: [],
        levels: [],
        from: "A",
        to: "NOPE",
      }),
      (err) => {
        assert.ok(err instanceof UnknownElementError);
        assert.ok(err.diagnostics.length > 0);
        return true;
      },
    );
  });

  it("returns exact immutable itinerary values", () => {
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
    assert.ok(Object.isFrozen(result));
    assert.ok(Object.isFrozen(result.itinerary));
    assert.ok(Object.isFrozen(result.itinerary.steps));
    assert.ok(Object.isFrozen(result.diagnostics));
    assert.equal("diagnostics" in result.itinerary, false);
  });
});
