import { PipelineError } from "./contracts.js";
import { createBudget } from "./limits.js";
import { readDirectory } from "./zip.js";
import { selectMembers } from "./members.js";
import { decodeUtf8Strict, parseCsv } from "./csv.js";
import { summarizeDiagnostics } from "./diagnostic-summary.js";
import { load, build } from "gtfs-pathways-router";

const STAGES = [
  "reading-directory",
  "validating",
  "decompressing",
  "parsing",
  "loading",
  "building",
];

/**
 * @typedef {{
 *   feed: unknown,
 *   graph: unknown,
 *   rows: {
 *     stops: ReadonlyArray<Record<string, string>>,
 *     pathways: ReadonlyArray<Record<string, string>>,
 *     levels: ReadonlyArray<Record<string, string>>,
 *   },
 * }} PipelineSession
 */

/** @type {Map<string, PipelineSession>} */
const sessions = new Map();

/**
 * Returns each top-level station that has a pathway endpoint in its stop tree.
 *
 * @param {ReadonlyArray<Record<string, string>>} stops
 * @param {ReadonlyArray<Record<string, string>>} pathways
 * @returns {ReadonlyArray<import("./contracts.js").StationInfo>}
 */
export function collectStationsWithPathways(stops, pathways) {
  const stopsById = new Map(
    stops.filter((stop) => stop.stop_id).map((stop) => [stop.stop_id, stop]),
  );

  /** @param {string} stopId */
  function stationForStop(stopId) {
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

  /** @type {Map<string, Set<string>>} */
  const pathwayIdsByStation = new Map();
  for (const pathway of pathways) {
    for (const stopId of [pathway.from_stop_id, pathway.to_stop_id]) {
      if (!stopId) continue;
      const station = stationForStop(stopId);
      if (!station) continue;
      const pathwayIds = pathwayIdsByStation.get(station.stop_id) ?? new Set();
      pathwayIds.add(pathway.pathway_id);
      pathwayIdsByStation.set(station.stop_id, pathwayIds);
    }
  }

  return Object.freeze(
    [...pathwayIdsByStation].map(([id, pathwayIds]) => {
      const station = stopsById.get(id);
      return Object.freeze({
        id,
        name: station?.stop_name || id,
        pathwayCount: pathwayIds.size,
      });
    }).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)),
  );
}

/**
 * @param {Blob} file
 * @param {{ onProgress?: (stage: string, done: number, total: number) => void, signal?: AbortSignal }} [options]
 * @returns {Promise<import("./contracts.js").PipelineSummary>}
 */
export async function runPipeline(file, options = {}) {
  const { onProgress, signal } = options;
  const budget = createBudget();
  /** @type {Record<string, number>} */
  const timings = {};
  const totalStart = performance.now();

  function checkAbort() {
    if (signal?.aborted) {
      throw new PipelineError("pipeline_cancelled", "Pipeline was cancelled");
    }
  }

  checkAbort();
  if (onProgress) onProgress(STAGES[0], 1, STAGES.length);
  let t0 = performance.now();
  const directory = await readDirectory(file, budget, signal);
  timings[STAGES[0]] = performance.now() - t0;

  checkAbort();
  if (onProgress) onProgress(STAGES[1], 2, STAGES.length);
  t0 = performance.now();
  const { members, bytes } = await selectMembers(
    file,
    directory,
    budget,
    0,
    signal,
  );
  timings[STAGES[1]] = performance.now() - t0;

  checkAbort();
  if (onProgress) onProgress(STAGES[2], 3, STAGES.length);
  t0 = performance.now();
  timings[STAGES[2]] = performance.now() - t0;

  checkAbort();
  if (onProgress) onProgress(STAGES[3], 4, STAGES.length);
  t0 = performance.now();
  const stops = bytes.stops
    ? parseCsv(decodeUtf8Strict(bytes.stops), "stops.txt")
    : [];
  const pathways = bytes.pathways
    ? parseCsv(decodeUtf8Strict(bytes.pathways), "pathways.txt")
    : [];
  const levels = bytes.levels
    ? parseCsv(decodeUtf8Strict(bytes.levels), "levels.txt")
    : [];
  timings[STAGES[3]] = performance.now() - t0;

  checkAbort();
  if (onProgress) onProgress(STAGES[4], 5, STAGES.length);
  t0 = performance.now();
  const loadResult = load({ stops, pathways, levels });
  timings[STAGES[4]] = performance.now() - t0;

  checkAbort();
  if (onProgress) onProgress(STAGES[5], 6, STAGES.length);
  t0 = performance.now();
  const buildResult = build(loadResult.feed);
  timings[STAGES[5]] = performance.now() - t0;

  timings.total = performance.now() - totalStart;

  const diagnostics = [...loadResult.diagnostics, ...buildResult.diagnostics];
  const sessionId = crypto.randomUUID();
  const stations = collectStationsWithPathways(stops, pathways);
  const diagnosticSummary = summarizeDiagnostics(
    stops,
    pathways,
    stations,
    diagnostics,
  );

  sessions.set(sessionId, {
    feed: loadResult.feed,
    graph: buildResult.graph,
    rows: { stops, pathways, levels },
  });

  return Object.freeze({
    sessionId,
    archiveBytes: file.size,
    members,
    rowCounts: Object.freeze({
      stops: stops.length,
      pathways: pathways.length,
      levels: levels.length,
    }),
    stations,
    diagnosticSummary,
    diagnostics,
    timings: Object.freeze(timings),
    bytes: Object.freeze(budget.snapshot()),
  });
}

/**
 * @param {string} sessionId
 * @returns {PipelineSession | undefined}
 */
export function getSession(sessionId) {
  return sessions.get(sessionId);
}

/**
 * @param {string} sessionId
 * @returns {boolean}
 */
export function releaseSession(sessionId) {
  return sessions.delete(sessionId);
}
