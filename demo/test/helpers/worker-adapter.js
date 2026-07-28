import { parentPort } from "node:worker_threads";

const self = {
  onmessage: null,
  postMessage(msg) {
    parentPort.postMessage(msg);
  },
};

globalThis.self = self;

parentPort.on("message", (msg) => {
  if (msg && msg.__stub === "no-deflate") {
    globalThis.__OrigDecompressionStream = globalThis.DecompressionStream;
    globalThis.DecompressionStream = class {
      constructor(format) {
        if (format === "deflate-raw") throw new Error("not supported");
        return new globalThis.__OrigDecompressionStream(format);
      }
    };
    return;
  }
  if (msg && msg.__stub === "restore-deflate") {
    if (globalThis.__OrigDecompressionStream) {
      globalThis.DecompressionStream = globalThis.__OrigDecompressionStream;
      delete globalThis.__OrigDecompressionStream;
    }
    return;
  }
  if (self.onmessage) {
    setTimeout(() => self.onmessage({ data: msg }), 0);
  }
});

await import("../../web/src/worker.js");
