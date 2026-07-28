import { route } from "gtfs-pathways-router";

const result = route({
  stops: [
    { stop_id: "A", stop_name: "Stop A", stop_lat: "40.0", stop_lon: "-75.0" },
    { stop_id: "B", stop_name: "Stop B", stop_lat: "40.001", stop_lon: "-75.001" },
  ],
  pathways: [
    { pathway_id: "P1", from_stop_id: "A", to_stop_id: "B", pathway_mode: "1", is_bidirectional: "1", traversal_time: "60" },
  ],
  levels: [],
  from: "A",
  to: "B",
});

window.__ROUTE_RESULT__ = {
  duration: result.itinerary.durationSeconds,
  distance: result.itinerary.distanceMeters,
  generalizedCost: result.itinerary.generalizedCost,
  stepsLength: result.itinerary.steps.length,
};

window.__GLOBALS_CHECK__ = {
  hasProcess: "process" in globalThis,
  hasRequire: "require" in globalThis,
  hasBuffer: "Buffer" in globalThis,
};

window.__DONE__ = true;
