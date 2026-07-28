import { PipelineError } from "./contracts.js";
import { runPipeline, getSession, releaseSession } from "./pipeline.js";
import { buildStationReport } from "./station-report.js";

/** @type {Map<number, AbortController>} */
const activeControllers = new Map();
/** @type {Set<string>} */
const knownSessions = new Set();

/**
 * @param {unknown} err
 * @returns {import("./contracts.js").PipelineErrorPayload}
 */
function toErrorPayload(err) {
  if (err instanceof PipelineError) {
    return err.toPayload();
  }
  return {
    code: "internal_error",
    message: err instanceof Error ? err.constructor.name : "Error",
    detail: null,
  };
}

/** @param {{ id: number, file: Blob }} request */
async function handleLoad(request) {
  const controller = new AbortController();
  activeControllers.set(request.id, controller);

  try {
    const summary = await runPipeline(request.file, {
      onProgress(stage, done, total) {
        self.postMessage({
          id: request.id,
          event: "progress",
          stage,
          done,
          total,
        });
      },
      signal: controller.signal,
    });
    knownSessions.add(summary.sessionId);
    self.postMessage({ id: request.id, ok: true, result: summary });
  } catch (err) {
    self.postMessage({ id: request.id, ok: false, error: toErrorPayload(err) });
  } finally {
    activeControllers.delete(request.id);
  }
}

/** @param {{ id: number, sessionId: string }} request */
function handleCancel(request) {
  if (activeControllers.size > 0) {
    for (const controller of activeControllers.values()) {
      controller.abort();
    }
    self.postMessage({ id: request.id, ok: true, result: null });
  } else if (knownSessions.has(request.sessionId)) {
    self.postMessage({ id: request.id, ok: true, result: null });
  } else {
    self.postMessage({
      id: request.id,
      ok: false,
      error: {
        code: "session_unknown",
        message: "Unknown session",
        detail: null,
      },
    });
  }
}

/** @param {{ id: number, sessionId: string }} request */
function handleRelease(request) {
  const released = releaseSession(request.sessionId);
  if (released) {
    knownSessions.delete(request.sessionId);
    self.postMessage({ id: request.id, ok: true, result: null });
  } else {
    self.postMessage({
      id: request.id,
      ok: false,
      error: {
        code: "session_unknown",
        message: "Unknown session",
        detail: null,
      },
    });
  }
}

/** @param {{ id: number, sessionId: string, stationId: string }} request */
function handleStationReport(request) {
  const session = getSession(request.sessionId);
  if (!session) {
    self.postMessage({
      id: request.id,
      ok: false,
      error: {
        code: "session_unknown",
        message: "Unknown session",
        detail: null,
      },
    });
    return;
  }

  try {
    const report = buildStationReport(session, request.stationId);
    self.postMessage({ id: request.id, ok: true, result: report });
  } catch (err) {
    self.postMessage({ id: request.id, ok: false, error: toErrorPayload(err) });
  }
}

/** @param {{ id: number }} request */
function handleCapabilities(request) {
  let deflateRaw;
  try {
    new DecompressionStream("deflate-raw");
    deflateRaw = true;
  } catch {
    deflateRaw = false;
  }
  self.postMessage({ id: request.id, ok: true, result: { deflateRaw } });
}

self.onmessage = (/** @type {MessageEvent} */ event) => {
  const request = event.data;

  switch (request.type) {
    case "load":
      handleLoad(request);
      break;
    case "cancel":
      handleCancel(request);
      break;
    case "release":
      handleRelease(request);
      break;
    case "station-report":
      handleStationReport(request);
      break;
    case "capabilities":
      handleCapabilities(request);
      break;
    default:
      self.postMessage({
        id: request.id,
        ok: false,
        error: {
          code: "worker_unknown_request",
          message: `Unknown request type: ${request.type}`,
          detail: null,
        },
      });
      break;
  }
};
