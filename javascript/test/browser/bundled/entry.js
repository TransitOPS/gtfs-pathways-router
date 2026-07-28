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
const itinerary = /** @type {any} */ (result.itinerary);

const browserWindow = /** @type {any} */ (window);

browserWindow.__ROUTE_RESULT__ = {
  duration: itinerary.durationSeconds,
  distance: itinerary.distanceMeters,
  generalizedCost: itinerary.generalizedCost,
  stepsLength: itinerary.steps.length,
};

browserWindow.__GLOBALS_CHECK__ = {
  hasProcess: "process" in globalThis,
  hasRequire: "require" in globalThis,
  hasBuffer: "Buffer" in globalThis,
};

browserWindow.__DONE__ = true;
