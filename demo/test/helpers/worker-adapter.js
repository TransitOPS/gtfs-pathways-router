import { parentPort } from "node:worker_threads";

if (parentPort === null)
  throw new Error("worker adapter requires a parent port");

/** @typedef {{ data: unknown }} WorkerMessageEvent */
/** @typedef {{ onmessage: ((event: WorkerMessageEvent) => void) | null, postMessage(message: unknown): void }} WorkerHost */

/** @type {typeof DecompressionStream | undefined} */
let originalDecompressionStream;

/** @type {WorkerHost} */
const self = {
  onmessage: null,
  /** @param {unknown} msg */
  postMessage(msg) {
    parentPort.postMessage(msg);
  },
};

Object.defineProperty(globalThis, "self", { value: self, configurable: true });

/** @param {unknown} msg */
parentPort.on("message", (msg) => {
  if (
    typeof msg === "object" &&
    msg !== null &&
    "__stub" in msg &&
    msg.__stub === "no-deflate"
  ) {
    originalDecompressionStream = globalThis.DecompressionStream;
    Object.defineProperty(globalThis, "DecompressionStream", {
      value: class {
        /** @param {CompressionFormat} format */
        constructor(format) {
          if (format === "deflate-raw") throw new Error("not supported");
          if (originalDecompressionStream === undefined)
            throw new Error("decompression stream unavailable");
          return new originalDecompressionStream(format);
        }
      },
      configurable: true,
    });
    return;
  }
  if (
    typeof msg === "object" &&
    msg !== null &&
    "__stub" in msg &&
    msg.__stub === "restore-deflate"
  ) {
    if (originalDecompressionStream !== undefined) {
      Object.defineProperty(globalThis, "DecompressionStream", {
        value: originalDecompressionStream,
        configurable: true,
      });
      originalDecompressionStream = undefined;
    }
    return;
  }
  if (self.onmessage) {
    setTimeout(() => self.onmessage({ data: msg }), 0);
  }
});

await import("../../web/src/worker.js");
