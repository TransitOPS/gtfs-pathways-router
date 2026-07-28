import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Worker } from "node:worker_threads";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { packAndInstallRouter } from "../helpers/packed-router.js";
import { makeGtfsZip, makeZip } from "../helpers/make-zip.js";

const demoDir = resolve(import.meta.dirname, "../..");
const adapterPath = resolve(
  import.meta.dirname,
  "../helpers/worker-adapter.js",
);

let router;

before(async () => {
  router = packAndInstallRouter();
  execFileSync("npm", ["install", "--no-save", router.tarballPath], {
    cwd: demoDir,
    stdio: "pipe",
  });
});

after(() => {
  if (router) router.cleanup();
});

function spawnWorker() {
  return new Worker(adapterPath);
}

function collectUntilTerminal(worker, requestId) {
  return new Promise((resolvePromise, rejectPromise) => {
    const messages = [];
    const onError = (err) => {
      worker.off("message", onMessage);
      rejectPromise(err);
    };
    const onMessage = (msg) => {
      messages.push(msg);
      if (msg.id === requestId && !msg.event) {
        worker.off("message", onMessage);
        worker.off("error", onError);
        resolvePromise(messages);
      }
    };
    worker.on("message", onMessage);
    worker.on("error", onError);
  });
}

test("load produces ordered progress then one ok response with PipelineSummary", async () => {
  const worker = spawnWorker();
  const file = await makeGtfsZip("bidirectional");

  const collected = collectUntilTerminal(worker, 1);
  worker.postMessage({ id: 1, type: "load", file });
  const messages = await collected;

  const progressMsgs = messages.filter((m) => m.event === "progress");
  const terminal = messages.find((m) => !m.event);

  const expectedStages = [
    "reading-directory",
    "validating",
    "decompressing",
    "parsing",
    "loading",
    "building",
  ];

  assert.equal(progressMsgs.length, 6);
  for (let i = 0; i < expectedStages.length; i++) {
    assert.equal(progressMsgs[i].stage, expectedStages[i]);
    assert.equal(progressMsgs[i].done, i + 1);
    assert.equal(progressMsgs[i].total, 6);
    assert.equal(progressMsgs[i].id, 1);
  }

  assert.equal(terminal.ok, true);
  assert.equal(terminal.id, 1);
  const summary = terminal.result;
  assert.ok(summary.sessionId);
  assert.equal(typeof summary.archiveBytes, "number");
  assert.ok(Array.isArray(summary.members));
  assert.equal(summary.rowCounts.stops, 2);
  assert.equal(summary.rowCounts.pathways, 1);
  assert.ok(summary.diagnostics !== undefined);
  assert.ok(summary.timings !== undefined);
  assert.ok(summary.bytes !== undefined);

  worker.postMessage({ id: 2, type: "release", sessionId: summary.sessionId });
  await collectUntilTerminal(worker, 2);
  await worker.terminate();
});

test("cancel for an in-flight load produces pipeline_cancelled on the load response", async () => {
  const worker = spawnWorker();

  const stops =
    "stop_id,stop_name,stop_lat,stop_lon,location_type\n" +
    Array.from({ length: 5000 }, (_, i) => `S${i},Stop ${i},40.0,-75.0,0`).join(
      "\n",
    ) +
    "\n";
  const pathways =
    "pathway_id,from_stop_id,to_stop_id,pathway_mode,is_bidirectional\n" +
    Array.from({ length: 2000 }, (_, i) => `PW${i},S${i},S${i + 1},1,0`).join(
      "\n",
    ) +
    "\n";

  const file = await makeZip([
    { name: "stops.txt", data: stops, method: 8 },
    { name: "pathways.txt", data: pathways, method: 8 },
  ]);

  const loadMessages = [];
  const cancelMessages = [];
  let loadDone = null;
  let cancelDone = null;
  const loadPromise = new Promise((r) => {
    loadDone = r;
  });
  const cancelPromise = new Promise((r) => {
    cancelDone = r;
  });

  worker.on("message", (msg) => {
    if (msg.id === 1) {
      loadMessages.push(msg);
      if (!msg.event) loadDone(msg);
    }
    if (msg.id === 2) {
      cancelMessages.push(msg);
      if (!msg.event) cancelDone(msg);
    }
  });

  worker.postMessage({ id: 1, type: "load", file });
  worker.postMessage({ id: 2, type: "cancel", sessionId: "" });

  const loadTerminal = await loadPromise;
  const cancelTerminal = await cancelPromise;

  assert.equal(loadTerminal.ok, false);
  assert.equal(loadTerminal.error.code, "pipeline_cancelled");
  assert.ok(!loadTerminal.error.message.includes("    at "));
  assert.equal(cancelTerminal.ok, true);

  await worker.terminate();
});

test("type stations and plan produce worker_unknown_request", async () => {
  const worker = spawnWorker();

  const stationsResult = collectUntilTerminal(worker, 1);
  worker.postMessage({ id: 1, type: "stations" });
  const stationsMsgs = await stationsResult;
  const stationsTerminal = stationsMsgs.find((m) => !m.event);
  assert.equal(stationsTerminal.ok, false);
  assert.equal(stationsTerminal.error.code, "worker_unknown_request");

  const planResult = collectUntilTerminal(worker, 2);
  worker.postMessage({ id: 2, type: "plan" });
  const planMsgs = await planResult;
  const planTerminal = planMsgs.find((m) => !m.event);
  assert.equal(planTerminal.ok, false);
  assert.equal(planTerminal.error.code, "worker_unknown_request");

  await worker.terminate();
});

test("release for an unknown sessionId produces session_unknown", async () => {
  const worker = spawnWorker();

  const result = collectUntilTerminal(worker, 1);
  worker.postMessage({ id: 1, type: "release", sessionId: "nonexistent-id" });
  const messages = await result;
  const terminal = messages.find((m) => !m.event);

  assert.equal(terminal.ok, false);
  assert.equal(terminal.error.code, "session_unknown");

  await worker.terminate();
});

test("PipelineError arrives with original code and no stack trace", async () => {
  const worker = spawnWorker();
  const garbage = new Blob([new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7])]);

  const result = collectUntilTerminal(worker, 1);
  worker.postMessage({ id: 1, type: "load", file: garbage });
  const messages = await result;
  const terminal = messages.find((m) => !m.event);

  assert.equal(terminal.ok, false);
  assert.equal(terminal.error.code, "zip_bad_eocd");
  assert.ok(!terminal.error.message.includes("    at "));
  assert.ok(typeof terminal.error.message === "string");
  assert.ok(terminal.error.message.length > 0);

  await worker.terminate();
});

test("non-PipelineError throw arrives as internal_error with detail null", async () => {
  const worker = spawnWorker();

  const result = collectUntilTerminal(worker, 1);
  worker.postMessage({ id: 1, type: "load", file: null });
  const messages = await result;
  const terminal = messages.find((m) => !m.event);

  assert.equal(terminal.ok, false);
  assert.equal(terminal.error.code, "internal_error");
  assert.equal(terminal.error.detail, null);
  assert.ok(!terminal.error.message.includes("    at "));

  await worker.terminate();
});

test("capabilities answers deflateRaw false when DecompressionStream is stubbed", async () => {
  const worker = spawnWorker();

  worker.postMessage({ __stub: "no-deflate" });

  await new Promise((r) => setTimeout(r, 50));

  const result = collectUntilTerminal(worker, 1);
  worker.postMessage({ id: 1, type: "capabilities" });
  const messages = await result;
  const terminal = messages.find((m) => !m.event);

  assert.equal(terminal.ok, true);
  assert.deepEqual(terminal.result, { deflateRaw: false });

  worker.postMessage({ __stub: "restore-deflate" });
  await new Promise((r) => setTimeout(r, 50));

  const result2 = collectUntilTerminal(worker, 2);
  worker.postMessage({ id: 2, type: "capabilities" });
  const messages2 = await result2;
  const terminal2 = messages2.find((m) => !m.event);

  assert.equal(terminal2.ok, true);
  assert.deepEqual(terminal2.result, { deflateRaw: true });

  await worker.terminate();
});

test("cancel after release yields session_unknown", async () => {
  const worker = spawnWorker();
  const file = await makeGtfsZip("bidirectional");

  const loadResult = collectUntilTerminal(worker, 1);
  worker.postMessage({ id: 1, type: "load", file });
  const loadMessages = await loadResult;
  const loadTerminal = loadMessages.find((m) => !m.event);
  assert.equal(loadTerminal.ok, true);
  const sessionId = loadTerminal.result.sessionId;

  const releaseResult = collectUntilTerminal(worker, 2);
  worker.postMessage({ id: 2, type: "release", sessionId });
  const releaseMessages = await releaseResult;
  const releaseTerminal = releaseMessages.find((m) => !m.event);
  assert.equal(releaseTerminal.ok, true);

  const cancelResult = collectUntilTerminal(worker, 3);
  worker.postMessage({ id: 3, type: "cancel", sessionId });
  const cancelMessages = await cancelResult;
  const cancelTerminal = cancelMessages.find((m) => !m.event);
  assert.equal(cancelTerminal.ok, false);
  assert.equal(cancelTerminal.error.code, "session_unknown");

  const release2Result = collectUntilTerminal(worker, 4);
  worker.postMessage({ id: 4, type: "release", sessionId });
  const release2Messages = await release2Result;
  const release2Terminal = release2Messages.find((m) => !m.event);
  assert.equal(release2Terminal.ok, false);
  assert.equal(release2Terminal.error.code, "session_unknown");

  await worker.terminate();
});
