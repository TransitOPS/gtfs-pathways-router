import { test } from "node:test";
import assert from "node:assert/strict";
import { summarizeDiagnostics } from "../../web/src/diagnostic-summary.js";

test("diagnostics are grouped by their pathway station without misattributing feed-level findings", () => {
  const summary = summarizeDiagnostics(
    [
      { stop_id: "S1", stop_name: "Station One" },
      { stop_id: "N1", stop_name: "Node One", parent_station: "S1" },
      { stop_id: "S2", stop_name: "Station Two" },
    ],
    [
      { pathway_id: "P1", from_stop_id: "N1", to_stop_id: "S1" },
    ],
    [
      { id: "S1", name: "Station One", pathwayCount: 1 },
      { id: "S2", name: "Station Two", pathwayCount: 1 },
    ],
    [
      {
        severity: "warning",
        code: "missing_coordinate",
        entityType: "stops",
        entityId: "N1",
        message: "Node One is missing coordinates",
        detail: null,
      },
      {
        severity: "error",
        code: "bad_pathway",
        entityType: "pathways",
        entityId: "P1",
        message: "Pathway is invalid",
        detail: null,
      },
      {
        severity: "warning",
        code: "feed_note",
        entityType: "feed",
        entityId: null,
        message: "Feed-level warning",
        detail: null,
      },
    ],
  );

  assert.equal(summary.stationCount, 2);
  assert.equal(summary.cleanStationCount, 1);
  assert.equal(summary.warningStationCount, 0);
  assert.equal(summary.errorStationCount, 1);
  assert.equal(summary.unassignedErrorCount, 0);
  assert.equal(summary.unassignedWarningCount, 1);
  assert.deepEqual(summary.stations[0].diagnostics.map((item) => item.code), [
    "missing_coordinate",
    "bad_pathway",
  ]);
  assert.deepEqual(summary.stations[1].diagnostics, []);
  assert.deepEqual(summary.unassignedDiagnostics.map((item) => item.code), [
    "feed_note",
  ]);
});
