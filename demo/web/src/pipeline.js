import { PipelineError } from "./contracts.js";
import { createBudget } from "./limits.js";
import { readDirectory } from "./zip.js";
import { selectMembers } from "./members.js";
import { decodeUtf8Strict, parseCsv } from "./csv.js";
import { load, build } from "gtfs-pathways-router";

const STAGES = [
  "reading-directory",
  "validating",
  "decompressing",
  "parsing",
  "loading",
  "building",
];

/** @type {Map<string, { feed: unknown, graph: unknown, rows: unknown }>} */
const sessions = new Map();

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
    diagnostics,
    timings: Object.freeze(timings),
    bytes: Object.freeze(budget.snapshot()),
  });
}

/**
 * @param {string} sessionId
 * @returns {{ feed: unknown, graph: unknown, rows: unknown } | undefined}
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
