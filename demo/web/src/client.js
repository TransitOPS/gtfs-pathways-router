import { PipelineError } from "./contracts.js";

/**
 * @param {string} workerUrl
 * @param {(url: string) => Worker} [createWorker]
 */
export function createPipelineClient(workerUrl, createWorker) {
  let nextId = 1;
  let terminated = false;

  /** @type {Map<number, { resolve: Function, reject: Function, onProgress?: Function }>} */
  const pending = new Map();

  /** @type {Worker | null} */
  let worker = null;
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
          new PipelineError(msg.error.code, msg.error.message, msg.error.detail ?? undefined),
        );
      }
    };

    worker.onerror = () => {
      rejectAll(new PipelineError("worker_terminated", "Worker terminated unexpectedly"));
    };
  }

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

  function post(message, onProgress) {
    const rejected = guardOrReject();
    if (rejected) return rejected;

    const id = nextId++;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject, onProgress });
      worker.postMessage({ ...message, id });
    });
  }

  return {
    /**
     * @param {File | Blob} file
     * @param {(stage: string, done: number, total: number | null) => void} [onProgress]
     * @returns {Promise<import("./contracts.js").PipelineSummary>}
     */
    load(file, onProgress) {
      return post({ type: "load", file }, onProgress);
    },

    /** @param {string} sessionId @returns {Promise<void>} */
    cancel(sessionId) {
      return post({ type: "cancel", sessionId });
    },

    /** @param {string} sessionId @returns {Promise<void>} */
    release(sessionId) {
      return post({ type: "release", sessionId });
    },

    /** @returns {Promise<{ deflateRaw: boolean }>} */
    capabilities() {
      return post({ type: "capabilities" });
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
