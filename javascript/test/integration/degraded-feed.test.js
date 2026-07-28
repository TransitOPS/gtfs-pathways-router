import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { route } from "../../src/api.js";
import { NoPathError } from "../../src/errors.js";
import { stopRow, pathwayRow } from "../helpers/feed-builder.js";

describe("degraded feed", () => {
  it("unresolvable level produces diagnostic but does not abort", () => {
    const result = route({
      stops: [
        stopRow({ stop_id: "A", stop_lat: "40.0", stop_lon: "-75.0", level_id: "GHOST" }),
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
    assert.equal(result.diagnostics[0].code, "unresolvable_level");
    assert.ok(result.itinerary.durationSeconds >= 0);
  });

  it("multiple diagnostics accumulate in order", () => {
    const result = route({
      stops: [
        stopRow({ stop_id: "A", stop_lat: "40.0", stop_lon: "-75.0", level_id: "GHOST1" }),
        stopRow({ stop_id: "B", stop_lat: "40.001", stop_lon: "-75.001", level_id: "GHOST2" }),
      ],
      pathways: [
        pathwayRow({ pathway_id: "P1", from_stop_id: "A", to_stop_id: "B", is_bidirectional: "1", traversal_time: "60" }),
      ],
      levels: [],
      from: "A",
      to: "B",
    });
    assert.ok(result.diagnostics.length >= 2);
  });

  it("no path with degraded feed still throws NoPathError with diagnostics", () => {
    assert.throws(
      () => route({
        stops: [
          stopRow({ stop_id: "A", stop_lat: "40.0", stop_lon: "-75.0", level_id: "GHOST" }),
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
        assert.equal(/** @type {any} */ (err.diagnostics[0]).code, "unresolvable_level");
        return true;
      },
    );
  });

  it("diagnostics are frozen", () => {
    const result = route({
      stops: [
        stopRow({ stop_id: "A", stop_lat: "40.0", stop_lon: "-75.0", level_id: "GHOST" }),
        stopRow({ stop_id: "B", stop_lat: "40.001", stop_lon: "-75.001" }),
      ],
      pathways: [
        pathwayRow({ pathway_id: "P1", from_stop_id: "A", to_stop_id: "B", is_bidirectional: "1", traversal_time: "60" }),
      ],
      levels: [],
      from: "A",
      to: "B",
    });
    assert.ok(Object.isFrozen(result.diagnostics));
  });
});
