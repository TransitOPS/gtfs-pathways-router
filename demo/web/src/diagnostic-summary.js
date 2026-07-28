/**
 * @param {string} stopId
 * @param {Map<string, Record<string, string>>} stopsById
 * @param {Set<string>} stationIds
 * @returns {string | null}
 */
function stationForStop(stopId, stopsById, stationIds) {
  let current = stopsById.get(stopId);
  const visited = new Set();

  while (current) {
    if (visited.has(current.stop_id)) return null;
    visited.add(current.stop_id);
    if (!current.parent_station) {
      return stationIds.has(current.stop_id) ? current.stop_id : null;
    }
    current = stopsById.get(current.parent_station);
  }

  return null;
}

/**
 * Groups load/build diagnostics beneath the pathway stations they affect.
 * Diagnostics whose entity cannot be resolved to one pathway station remain
 * feed-level so they are never misattributed.
 *
 * @param {ReadonlyArray<Record<string, string>>} stops
 * @param {ReadonlyArray<Record<string, string>>} pathways
 * @param {ReadonlyArray<import("./contracts.js").StationInfo>} stations
 * @param {ReadonlyArray<import("./contracts.js").Diagnostic>} diagnostics
 * @returns {import("./contracts.js").DiagnosticSummary}
 */
export function summarizeDiagnostics(stops, pathways, stations, diagnostics) {
  const stopsById = new Map(
    stops.filter((stop) => stop.stop_id).map((stop) => [stop.stop_id, stop]),
  );
  const pathwaysById = new Map(
    pathways
      .filter((pathway) => pathway.pathway_id)
      .map((pathway) => [pathway.pathway_id, pathway]),
  );
  const stationIds = new Set(stations.map((station) => station.id));
  /** @type {Map<string, import("./contracts.js").Diagnostic[]>} */
  const diagnosticsByStation = new Map(
    stations.map((station) => [station.id, []]),
  );
  /** @type {import("./contracts.js").Diagnostic[]} */
  const unassignedDiagnostics = [];

  for (const diagnostic of diagnostics) {
    let stationId = null;
    if (diagnostic.entityType === "stops" && diagnostic.entityId) {
      stationId = stationForStop(diagnostic.entityId, stopsById, stationIds);
    } else if (diagnostic.entityType === "pathways" && diagnostic.entityId) {
      const pathway = pathwaysById.get(diagnostic.entityId);
      if (pathway) {
        const endpointStations = new Set(
          [pathway.from_stop_id, pathway.to_stop_id]
            .map((stopId) => stationForStop(stopId, stopsById, stationIds))
            .filter(Boolean),
        );
        if (endpointStations.size === 1) stationId = [...endpointStations][0];
      }
    }

    if (stationId) diagnosticsByStation.get(stationId)?.push(diagnostic);
    else unassignedDiagnostics.push(diagnostic);
  }

  const stationSummaries = stations.map((station) => {
    const stationDiagnostics = diagnosticsByStation.get(station.id) ?? [];
    const errorCount = stationDiagnostics.filter(
      (diagnostic) => diagnostic.severity === "error",
    ).length;
    const warningCount = stationDiagnostics.length - errorCount;
    return Object.freeze({
      ...station,
      errorCount,
      warningCount,
      diagnostics: Object.freeze(stationDiagnostics),
    });
  });
  const cleanStationCount = stationSummaries.filter(
    (station) => station.errorCount === 0 && station.warningCount === 0,
  ).length;
  const errorStationCount = stationSummaries.filter(
    (station) => station.errorCount > 0,
  ).length;
  const warningStationCount = stationSummaries.filter(
    (station) => station.errorCount === 0 && station.warningCount > 0,
  ).length;
  const unassignedErrorCount = unassignedDiagnostics.filter(
    (diagnostic) => diagnostic.severity === "error",
  ).length;

  return Object.freeze({
    stationCount: stations.length,
    cleanStationCount,
    warningStationCount,
    errorStationCount,
    unassignedErrorCount,
    unassignedWarningCount: unassignedDiagnostics.length - unassignedErrorCount,
    stations: Object.freeze(stationSummaries),
    unassignedDiagnostics: Object.freeze(unassignedDiagnostics),
  });
}
