import { plan } from "gtfs-pathways-router";
import { PipelineError } from "./contracts.js";

/** @param {Record<string, string>} stop */
function stopName(stop) {
  return stop.stop_name || stop.stop_id;
}

/** @param {Record<string, string>} left @param {Record<string, string>} right */
function compareStops(left, right) {
  return stopName(left).localeCompare(stopName(right)) ||
    left.stop_id.localeCompare(right.stop_id);
}

/** @param {Record<string, string>} stop */
function locationType(stop) {
  return String(stop.location_type ?? "");
}

/**
 * @param {string} stopId
 * @param {Map<string, Record<string, string>>} stopsById
 * @returns {Record<string, string> | null}
 */
function topLevelStation(stopId, stopsById) {
  let current = stopsById.get(stopId);
  const visited = new Set();

  while (current) {
    if (visited.has(current.stop_id)) return null;
    visited.add(current.stop_id);
    if (!current.parent_station) return current;
    current = stopsById.get(current.parent_station);
  }

  return null;
}

/**
 * @param {Record<string, string>} stop
 * @param {string} ancestorId
 * @param {Map<string, Record<string, string>>} stopsById
 */
function descendsFrom(stop, ancestorId, stopsById) {
  let current = stop;
  const visited = new Set();
  while (current.parent_station) {
    if (visited.has(current.stop_id)) return false;
    visited.add(current.stop_id);
    if (current.parent_station === ancestorId) return true;
    const parent = stopsById.get(current.parent_station);
    if (!parent) return false;
    current = parent;
  }
  return false;
}

/**
 * @param {unknown} graph
 * @param {string} from
 * @param {ReadonlyArray<string>} targets
 * @param {boolean} wheelchair
 */
function leastCostPlan(graph, from, targets, wheelchair) {
  /** @type {{ targetStopId: string, itinerary: ReturnType<typeof plan> } | null} */
  let winner = null;

  for (const targetStopId of targets) {
    try {
      const itinerary = plan(graph, { from, to: targetStopId, wheelchair });
      if (
        !winner ||
        itinerary.generalizedCost < winner.itinerary.generalizedCost ||
        (itinerary.generalizedCost === winner.itinerary.generalizedCost &&
          targetStopId.localeCompare(winner.targetStopId) < 0)
      ) {
        winner = { targetStopId, itinerary };
      }
    } catch {
      // A candidate boarding area may not be graph-connected. Try the next
      // valid representation of the same platform before reporting no route.
    }
  }

  return winner;
}

/**
 * @param {{ targetStopId: string, itinerary: ReturnType<typeof plan> }} result
 */
function reportItinerary(result) {
  const { itinerary } = result;
  return Object.freeze({
    arrivalStopId: result.targetStopId,
    durationSeconds: itinerary.durationSeconds,
    distanceMeters: itinerary.distanceMeters,
    generalizedCost: itinerary.generalizedCost,
    steps: Object.freeze(
      itinerary.steps.map((step) => Object.freeze({ ...step })),
    ),
  });
}

/**
 * Builds the entrance-to-platform connectivity report for one station.
 *
 * The report uses GTFS location types 2 (entrance/exit) and 0 (platform).
 * Boarding areas below a platform are treated as alternate arrival targets so
 * that a route ending at a boarding area represents the platform it serves.
 *
 * @param {{ graph: unknown, rows: { stops: ReadonlyArray<Record<string, string>> } }} session
 * @param {string} stationId
 * @returns {import("./contracts.js").StationReport}
 */
export function buildStationReport(session, stationId) {
  const { graph, rows } = session;
  const stopsById = new Map(
    rows.stops.filter((stop) => stop.stop_id).map((stop) => [stop.stop_id, stop]),
  );
  const station = stopsById.get(stationId);
  if (!station || station.parent_station) {
    throw new PipelineError("station_unknown", "Unknown top-level station");
  }

  const stationStops = rows.stops.filter(
    (stop) => topLevelStation(stop.stop_id, stopsById)?.stop_id === stationId,
  );
  const entrances = stationStops
    .filter((stop) => locationType(stop) === "2")
    .sort(compareStops);
  const platforms = stationStops
    .filter((stop) => locationType(stop) === "0")
    .sort(compareStops);

  const entranceReports = entrances.map((entrance) => {
    const platformRoutes = platforms.map((platform) => {
      const targetIds = [
        platform.stop_id,
        ...stationStops
          .filter(
            (stop) =>
              locationType(stop) === "4" &&
              descendsFrom(stop, platform.stop_id, stopsById),
          )
          .map((stop) => stop.stop_id),
      ].sort();
      const standard = leastCostPlan(graph, entrance.stop_id, targetIds, false);

      if (!standard) {
        return Object.freeze({
          platform: Object.freeze({ id: platform.stop_id, name: stopName(platform) }),
          status: "no_path",
          itinerary: null,
          stepFreeItinerary: null,
        });
      }

      const stepFree = leastCostPlan(graph, entrance.stop_id, targetIds, true);
      return Object.freeze({
        platform: Object.freeze({ id: platform.stop_id, name: stopName(platform) }),
        status: "reachable",
        itinerary: reportItinerary(standard),
        stepFreeItinerary: stepFree ? reportItinerary(stepFree) : null,
      });
    });

    return Object.freeze({
      id: entrance.stop_id,
      name: stopName(entrance),
      platformRoutes: Object.freeze(platformRoutes),
    });
  });

  const routeCount = entrances.length * platforms.length;
  const reachableRouteCount = entranceReports.reduce(
    (count, entrance) =>
      count +
      entrance.platformRoutes.filter((route) => route.status === "reachable")
        .length,
    0,
  );
  const stepFreeRouteCount = entranceReports.reduce(
    (count, entrance) =>
      count + entrance.platformRoutes.filter((route) => route.stepFreeItinerary)
        .length,
    0,
  );

  return Object.freeze({
    station: Object.freeze({ id: station.stop_id, name: stopName(station) }),
    entrances: Object.freeze(entranceReports),
    entranceCount: entrances.length,
    platformCount: platforms.length,
    routeCount,
    reachableRouteCount,
    stepFreeRouteCount,
  });
}
