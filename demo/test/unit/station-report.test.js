import { test } from "node:test";
import assert from "node:assert/strict";
import { build, load } from "gtfs-pathways-router";
import { buildStationReport } from "../../web/src/station-report.js";

function session() {
  const stops = [
    { stop_id: "STATION", stop_name: "Test Station", location_type: "1" },
    {
      stop_id: "ENTRANCE",
      stop_name: "North Entrance",
      location_type: "2",
      parent_station: "STATION",
    },
    {
      stop_id: "PLATFORM_A",
      stop_name: "Platform A",
      location_type: "0",
      parent_station: "STATION",
    },
    {
      stop_id: "BOARDING_A",
      stop_name: "Platform A Boarding",
      location_type: "4",
      parent_station: "PLATFORM_A",
    },
    {
      stop_id: "PLATFORM_B",
      stop_name: "Platform B",
      location_type: "0",
      parent_station: "STATION",
    },
  ];
  const pathways = [
    {
      pathway_id: "TO_BOARDING",
      from_stop_id: "ENTRANCE",
      to_stop_id: "BOARDING_A",
      pathway_mode: "1",
      is_bidirectional: "1",
      traversal_time: "30",
      length: "40",
    },
  ];
  const feed = load({ stops, pathways, levels: [] }).feed;
  return { graph: build(feed).graph, rows: { stops, pathways, levels: [] } };
}

test("station report groups every platform route beneath its entrance", () => {
  const report = buildStationReport(session(), "STATION");

  assert.deepEqual(report.station, { id: "STATION", name: "Test Station" });
  assert.equal(report.entranceCount, 1);
  assert.equal(report.platformCount, 2);
  assert.equal(report.routeCount, 2);
  assert.equal(report.reachableRouteCount, 1);
  assert.equal(report.stepFreeRouteCount, 1);

  const [entrance] = report.entrances;
  assert.equal(entrance.name, "North Entrance");
  assert.equal(entrance.platformRoutes.length, 2);

  const reachable = entrance.platformRoutes.find(
    (route) => route.platform.id === "PLATFORM_A",
  );
  assert.equal(reachable.status, "reachable");
  assert.equal(reachable.itinerary.arrivalStopId, "BOARDING_A");
  assert.equal(reachable.itinerary.durationSeconds, 30);
  assert.equal(reachable.itinerary.distanceMeters, 40);
  assert.ok(reachable.stepFreeItinerary);
  assert.ok(reachable.itinerary.steps.length > 0);

  const noPath = entrance.platformRoutes.find(
    (route) => route.platform.id === "PLATFORM_B",
  );
  assert.equal(noPath.status, "no_path");
  assert.equal(noPath.itinerary, null);
  assert.equal(noPath.stepFreeItinerary, null);
});

test("station report rejects an unknown or non-top-level station", () => {
  assert.throws(
    () => buildStationReport(session(), "ENTRANCE"),
    (err) => err.code === "station_unknown",
  );
});
