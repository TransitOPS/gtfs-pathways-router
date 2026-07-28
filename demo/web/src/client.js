import { PipelineError } from "./contracts.js";

/**
 * @typedef {{
 *   postMessage(message: Record<string, unknown>): void,
 *   terminate(): void,
 *   onmessage: ((event: MessageEvent) => void) | null,
 *   onerror: ((event: ErrorEvent) => void) | null,
 * }} WorkerLike
 *
 * @typedef {Readonly<{
 *   resolve(value: unknown): void,
 *   reject(reason: unknown): void,
 *   onProgress?: (stage: string, done: number, total: number | null) => void,
 * }>} PendingRequest
 */

/**
 * @param {string} workerUrl
 * @param {(url: string) => WorkerLike} [createWorker]
 */
export function createPipelineClient(workerUrl, createWorker) {
  let nextId = 1;
  let terminated = false;

  /** @type {Map<number, PendingRequest>} */
  const pending = new Map();

  /** @type {WorkerLike | null} */
  let worker = null;
  /** @type {PipelineError | null} */
  let workerError = null;

  try {
    worker = createWorker
      ? createWorker(workerUrl)
      : new Worker(workerUrl, { type: "module" });
  } catch (err) {
    workerError = new PipelineError(
      "worker_unavailable",
      `Failed to construct worker: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (worker) {
    worker.onmessage = (/** @type {MessageEvent} */ event) => {
      const msg = event.data;
      const entry = pending.get(msg.id);
      if (!entry) return;

      if (msg.event === "progress") {
        if (entry.onProgress) {
          entry.onProgress(msg.stage, msg.done, msg.total);
        }
        return;
      }

      pending.delete(msg.id);
      if (msg.ok) {
        entry.resolve(msg.result);
      } else {
        entry.reject(
          new PipelineError(
            msg.error.code,
            msg.error.message,
            msg.error.detail ?? undefined,
          ),
        );
      }
    };

    worker.onerror = () => {
      rejectAll(
        new PipelineError(
          "worker_terminated",
          "Worker terminated unexpectedly",
        ),
      );
    };
  }

  /** @param {unknown} err */
  function rejectAll(err) {
    for (const entry of pending.values()) {
      entry.reject(err);
    }
    pending.clear();
  }

  function guardOrReject() {
    if (terminated) {
      return Promise.reject(
        new PipelineError("worker_terminated", "Client has been terminated"),
      );
    }
    if (workerError) {
      return Promise.reject(workerError);
    }
    return null;
  }

  /**
   * @param {Record<string, unknown>} message
   * @param {(stage: string, done: number, total: number | null) => void} [onProgress]
   * @returns {Promise<unknown>}
   */
  function post(message, onProgress) {
    const rejected = guardOrReject();
    if (rejected) return rejected;

    const id = nextId++;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject, onProgress });
      if (worker) worker.postMessage({ ...message, id });
    });
  }

  return {
    /**
     * @param {File | Blob} file
     * @param {(stage: string, done: number, total: number | null) => void} [onProgress]
     * @returns {Promise<import("./contracts.js").PipelineSummary>}
     */
    load(file, onProgress) {
      return /** @type {Promise<import("./contracts.js").PipelineSummary>} */ (
        post({ type: "load", file }, onProgress)
      );
    },

    /** @param {string} sessionId @returns {Promise<void>} */
    cancel(sessionId) {
      return /** @type {Promise<void>} */ (post({ type: "cancel", sessionId }));
    },

    /** @param {string} sessionId @returns {Promise<void>} */
    release(sessionId) {
      return /** @type {Promise<void>} */ (
        post({ type: "release", sessionId })
      );
    },

    /**
     * @param {string} sessionId
     * @param {string} stationId
     * @returns {Promise<import("./contracts.js").StationReport>}
     */
    stationReport(sessionId, stationId) {
      return /** @type {Promise<import("./contracts.js").StationReport>} */ (
        post({ type: "station-report", sessionId, stationId })
      );
    },

    /** @returns {Promise<{ deflateRaw: boolean }>} */
    capabilities() {
      return /** @type {Promise<{ deflateRaw: boolean }>} */ (
        post({ type: "capabilities" })
      );
    },

    terminate() {
      if (terminated) return;
      terminated = true;
      if (worker) {
        worker.terminate();
      }
      rejectAll(new PipelineError("worker_terminated", "Client terminated"));
    },
  };
}
